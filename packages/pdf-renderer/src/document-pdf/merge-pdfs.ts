/**
 * Streaming pure-Node.js xref-level PDF chunk merger.
 *
 * Combines flat classic-xref chunk PDFs saved with `useObjectStreams: false`
 * without buffering full chunk contents in memory.
 *
 * @module document-pdf/merge-pdfs
 */

import { open } from 'node:fs/promises';
import type { FileHandle } from 'node:fs/promises';
import { createLogger } from '@publix/core';
import {
  patchObjectDictRefs,
  tokenizePdfObjectBody,
} from './xref-tokenizer.js';
import {
  assertFileUnchanged,
  copyFileRange,
  copyObjectRemainder,
  createOffsetWriter,
  ensureTrailingPdfWhitespace,
  formatClassicXrefTable,
  getObjectExtentEnd,
  isSameFile,
  parseClassicXrefFromBuffer,
  readClassicXrefStreaming,
  readObjectPrefix,
  toFileStatSnapshot,
  writeAtomically,
  type ClassicXrefInfo,
  type FileStatSnapshot,
} from './classic-xref-reader.js';
import { getDictEntry, parseTokensToObject, type PdfValue } from './pdf-object-tree.js';

const logger = createLogger('MergePdfs');

/** Reserved object numbers in the merged output PDF. */
const CATALOG_OBJ_NUM = 1;
const ROOT_PAGES_OBJ_NUM = 2;
const FIRST_CHUNK_OBJ_NUM = 3;

/** Options accepted by {@link mergePdfs}. */
export type MergePdfsOptions = {
  /** 오름차순 페이지 순서로 병합할 청크 PDF 경로들. */
  inputPaths: string[];
  /** 병합된 최종 PDF 출력 경로 (입력 경로와 달라야 한다). */
  outputPath: string;
};

/** 청크 하나의 파싱 상태 — 작은 맵/번호들만 유지하고 원본 바이트는 유지하지 않는다. */
type ChunkInfo = {
  /** 객체 번호 → 청크 파일 내 바이트 오프셋 (사용 중 객체만). */
  offsets: Map<number, number>;
  /** 오프셋 오름차순 목록 — 객체 extent(다음 객체 시작 직전까지) 계산용. */
  sortedOffsets: number[];
  /** 클래식 `xref` 테이블 시작 오프셋. */
  xrefStart: number;
  /** 트레일러 `/Root` — 청크 카탈로그 객체 번호 (결합 시 폐기). */
  rootNum: number;
  /** 트레일러 `/Info` — 청크 Info 객체 번호 (결합 시 폐기, 없으면 undefined). */
  infoNum: number | undefined;
  /** 기존 객체 번호 → 전역 새 객체 번호 (카탈로그·Info 제외한 전체). */
  refMap: Map<number, number>;
  /** 청크 페이지 트리 루트(중간 노드로 유지)의 새 객체 번호. */
  pagesRootNewNum: number;
  /** 청크 면 수. */
  pageCount: number;
  /** 1단계에서 관측한 파일 메타데이터 스냅샷 (2단계 변경 감지용). */
  stat: FileStatSnapshot;
};

/**
 * 클래식 xref 테이블과 트레일러를 파싱해 청크의 객체 오프셋 맵을 만든다.
 *
 * 결합기 계약: 청크는 pdf-lib `save({ useObjectStreams: false })` 산출물이어야
 * 한다 — 클래식 xref 테이블(단일 섹션, `/Prev`·`/XRefStm` 없음), 전 객체
 * 최상위, gen 0 참조. 객체 스트림/xref 스트림 PDF는 거부한다.
 *
 * @param bytes - 청크 PDF 전체 바이트
 * @returns 오프셋 맵·xref 시작 위치·트레일러 루트/Info
 * @throws {Error} PDF 헤더·`startxref`·`xref` 키워드·서브섹션 파싱 실패 시 Error
 */
export const parseChunkXref = (
  bytes: Buffer,
): { offsets: Map<number, number>; sortedOffsets: number[]; xrefStart: number; rootNum: number; infoNum: number | undefined } => {
  const { offsets, sortedOffsets, xrefStart, rootNum, infoNum } = parseClassicXrefFromBuffer(bytes);
  return { offsets, sortedOffsets, xrefStart, rootNum, infoNum };
};

/**
 * 중간 Pages 노드 사전의 닫는 `>>` 직전에 `/Parent <n> 0 R`을 주입한다.
 *
 * 결합 시 청크의 페이지 트리 루트는 새 루트의 **중간 노드**가 되는데, ISO
 * 32000-1 §7.7.3.2 Table 31은 중간 노드의 `/Parent`를 "root 외 필수"로
 * 규정한다. 이를 누락하면 엄격한 준수 검사기나 `/Parent` 체인으로 상속
 * 속성을 수집하는 구식 RIP가 거부/오동작할 수 있다. 사전의 기존 항목은
 * 전부 보존하고 `/Parent`만 추가한다.
 *
 * @param dict - 참조가 패치된 사전 바이트 (스트림 없는 객체 전체 본문)
 * @param parentNum - 부모 Pages 노드의 객체 번호 (결합문서 루트 = 2)
 * @returns `/Parent`가 주입된 사전 바이트
 * @throws {Error} 이미 `/Parent`가 있거나 사전이 잘못되었거나 닫는 `>>`가 없으면 Error
 */
const injectParentReference = (dict: Buffer, parentNum: number): Buffer => {
  const { tokens } = tokenizePdfObjectBody(dict);
  const parsed = parseTokensToObject(tokens, dict, 0);
  if (parsed === null || parsed.value.kind !== 'dict') {
    throw new Error('mergePdfs: pages tree node is not a valid dictionary');
  }
  if (parsed.value.entries.has('Parent')) {
    throw new Error('mergePdfs: chunk root /Pages node already contains a /Parent entry');
  }
  const closingToken = tokens[parsed.nextIndex - 1];
  if (closingToken === undefined || closingToken.kind !== 'punct' || closingToken.text !== '>>') {
    throw new Error('mergePdfs: pages tree node has no closing >> dictionary delimiter');
  }
  const close = closingToken.start;
  const prefix = dict.subarray(0, close);
  const suffix = dict.subarray(close);
  return Buffer.concat([
    prefix,
    Buffer.from(`\n/Parent ${parentNum} 0 R\n`, 'latin1'),
    suffix,
  ]);
};

/**
 * 청크의 비스트림 간접 객체를 중첩 {@link PdfValue} 사전으로 파싱한다.
 *
 * @param handle - 열려 있는 청크 파일 핸들
 * @param xref - 클래식 xref 메타데이터
 * @param objNum - 파싱할 객체 번호
 * @returns 파싱된 사전 객체
 * @throws {Error} 객체가 없거나 스트림이거나 사전으로 파싱되지 않으면 Error
 */
const parseChunkObjectDict = async (
  handle: FileHandle,
  xref: ClassicXrefInfo,
  objNum: number,
): Promise<PdfValue> => {
  const prefix = await readObjectPrefix(handle, xref, objNum);
  if (prefix.streamStart !== undefined) {
    throw new Error(`mergePdfs: object ${objNum} must not be a stream`);
  }
  const body = prefix.buf.subarray(prefix.bodyStart);
  const parsed = parseTokensToObject(prefix.tokens, body, 0);
  if (parsed === null || parsed.value.kind !== 'dict') {
    throw new Error(`mergePdfs: object ${objNum} is not a valid dictionary`);
  }
  return parsed.value;
};

/**
 * 청크 하나를 스트리밍으로 파싱해 전역 번호를 배정한다 — 카탈로그와 `/Info`는
 * 폐기하고 (결합문서가 새 카탈로그를 갖는다), 청크의 페이지 트리 루트는 새
 * 루트의 중간 노드로 유지된다(페이지의 `/Parent` 참조가 그대로 유효하기 위해).
 *
 * @param handle - 열려 있는 청크 파일 핸들
 * @param nextObjNum - 이 청크에 배정할 다음 전역 객체 번호 (3부터 시작)
 * @returns 청크 파싱 상태와 갱신된 다음 번호
 * @throws {Error} 구조가 계약(평면 페이지 트리·gen 0·/Count 일치·중복 없는 /Kids)을 위반하면 Error
 */
const buildChunkInfoStreaming = async (
  handle: FileHandle,
  nextObjNum: number,
): Promise<{ info: ChunkInfo; nextObjNum: number }> => {
  const st = await handle.stat();
  const statSnapshot = toFileStatSnapshot(st);
  const xref = await readClassicXrefStreaming(handle);
  const { offsets, sortedOffsets, xrefStart, rootNum, infoNum } = xref;

  // 카탈로그 → 페이지 트리 루트
  const catalog = await parseChunkObjectDict(handle, xref, rootNum);
  const catalogType = getDictEntry(catalog, 'Type');
  if (catalogType?.kind !== 'name' || catalogType.value !== 'Catalog') {
    throw new Error('mergePdfs: chunk /Root does not reference a /Catalog object');
  }
  const pagesRef = getDictEntry(catalog, 'Pages');
  if (pagesRef === undefined || pagesRef.kind !== 'ref' || pagesRef.gen !== 0) {
    throw new Error('mergePdfs: chunk catalog has no gen-0 /Pages reference');
  }
  const pagesRootNum = pagesRef.target;

  // 페이지 트리 루트 — Kids는 전부 직접 /Page여야 한다 (중간 노드 미지원).
  const pages = await parseChunkObjectDict(handle, xref, pagesRootNum);
  const pagesType = getDictEntry(pages, 'Type');
  if (pagesType?.kind !== 'name' || pagesType.value !== 'Pages') {
    throw new Error('mergePdfs: catalog /Pages does not reference a /Pages object');
  }
  if (getDictEntry(pages, 'Parent') !== undefined) {
    throw new Error('mergePdfs: chunk root /Pages node already contains a /Parent entry');
  }
  const kidsNode = getDictEntry(pages, 'Kids');
  if (kidsNode === undefined || kidsNode.kind !== 'array') {
    throw new Error('mergePdfs: chunk /Pages has no /Kids array');
  }
  const countNode = getDictEntry(pages, 'Count');
  if (countNode === undefined || countNode.kind !== 'num' || !Number.isInteger(countNode.value) || countNode.value < 0) {
    throw new Error('mergePdfs: chunk /Pages has no valid /Count');
  }
  const count = countNode.value;
  if (count !== kidsNode.items.length) {
    throw new Error(`mergePdfs: chunk /Count ${count} does not match /Kids length ${kidsNode.items.length}`);
  }
  const seenKids = new Set<number>();
  for (const kid of kidsNode.items) {
    if (kid.kind !== 'ref' || kid.gen !== 0) {
      throw new Error('mergePdfs: page /Kids entries must be gen-0 references');
    }
    if (seenKids.has(kid.target)) {
      throw new Error(`mergePdfs: duplicate /Page object ${kid.target} in chunk /Kids array`);
    }
    seenKids.add(kid.target);
    const kidDict = await parseChunkObjectDict(handle, xref, kid.target);
    const kidType = getDictEntry(kidDict, 'Type');
    if (kidType?.kind !== 'name' || kidType.value !== 'Page') {
      throw new Error('mergePdfs: nested page tree nodes are not supported (chunk must have a flat /Page tree)');
    }
    const kidParent = getDictEntry(kidDict, 'Parent');
    if (kidParent === undefined || kidParent.kind !== 'ref' || kidParent.gen !== 0 || kidParent.target !== pagesRootNum) {
      throw new Error(
        `mergePdfs: /Page object ${kid.target} /Parent must reference chunk pages root ${pagesRootNum} 0 R`,
      );
    }
  }

  // 전역 번호 배정 — 카탈로그·Info 폐기, 나머지 전부 순차 재번호
  const refMap = new Map<number, number>();
  let numCursor = nextObjNum;
  for (const objNum of [...offsets.keys()].sort((a, b) => a - b)) {
    if (objNum === rootNum || objNum === infoNum) continue;
    refMap.set(objNum, numCursor);
    numCursor++;
  }
  const mappedPagesRoot = refMap.get(pagesRootNum);
  if (mappedPagesRoot === undefined) {
    throw new Error(`mergePdfs: pages root object ${pagesRootNum} missing from chunk xref`);
  }

  const info: ChunkInfo = {
    offsets,
    sortedOffsets,
    xrefStart,
    rootNum,
    infoNum,
    refMap,
    pagesRootNewNum: mappedPagesRoot,
    pageCount: count,
    stat: statSnapshot,
  };
  return { info, nextObjNum: numCursor };
};

/**
 * 청크 PDF들을 단일 PDF로 병합한다 — **순수 Node.js xref 수준 결합**.
 *
 * 외부 도구(qpdf·gs) 없이, pdf-lib `save({ useObjectStreams: false })`로
 * 저장된 청크들의 객체를 그대로 스트리밍 복사하며 사전의 간접 참조만 전역
 * 번호로 재매핑한다:
 *
 * 1. 각 청크의 클래식 xref/트레일러를 스트리밍 파싱해 객체 오프셋 맵과 파일
 *    메타데이터 스냅샷(`size`/`mtimeMs`/`ino`/`dev`)을 기록한다.
 * 2. 카탈로그·`/Info`는 폐기하고, 전 객체에 전역 번호를 배정한다 —
 *    청크의 페이지 트리 루트는 새 루트의 중간 노드로 유지되므로 페이지의
 *    `/Parent` 참조가 그대로 유효하다.
 * 3. 단일 입력 경로도 동일한 비-카탈로그·비-Info 간접 참조 검증(`patchObjectDictRefs`)을
 *    수행한 뒤 동일 핸들에서 바이트 그대로 스트리밍 복사한다.
 * 4. 다중 입력은 각 청크 파일의 스냅샷 불변을 확인한 뒤 객체를 새 번호 헤더 +
 *    패치된 사전 + **원시 스트림 바이트**(무가공)로 순차 기록하고, 마지막에
 *    새 카탈로그(1)·새 루트 Pages(2)·클래식 xref 테이블·트레일러를 기록한다.
 *
 * @param options - {@link MergePdfsOptions}
 * @returns 없음 — `outputPath`에 병합 파일이 생성된다
 * @throws {Error} 입력이 비어 있거나, 청크가 계약(클래식 xref·평면 페이지 트리·
 *         gen 0·참조 무결성)을 위반하거나, 1·2단계 사이에 파일이 변경되거나,
 *         파일 읽기/쓰기가 실패하면 Error
 *
 * @example
 * ```ts
 * await mergePdfs({ inputPaths: chunkPaths, outputPath: 'step4-final-lib.pdf' });
 * ```
 */
export const mergePdfs = async (options: MergePdfsOptions): Promise<void> => {
  const { inputPaths, outputPath } = options;
  if (inputPaths.length === 0) {
    throw new Error('mergePdfs requires at least one input PDF');
  }
  for (const inputPath of inputPaths) {
    if (await isSameFile(inputPath, outputPath)) {
      throw new Error('mergePdfs: inputPath and outputPath must differ');
    }
  }

  const [singleInput] = inputPaths;
  if (inputPaths.length === 1 && singleInput !== undefined) {
    const inHandle = await open(singleInput, 'r');
    try {
      const { info } = await buildChunkInfoStreaming(inHandle, FIRST_CHUNK_OBJ_NUM);
      // Single-input fast path copies the file verbatim (keeping both catalog and /Info),
      // so validate all object refs including catalog and live /Info references.
      const identityRefMap = new Map<number, number>();
      for (const objNum of info.offsets.keys()) {
        identityRefMap.set(objNum, objNum);
      }
      for (const objNum of [...info.offsets.keys()].sort((a, b) => a - b)) {
        const prefix = await readObjectPrefix(inHandle, info, objNum);
        patchObjectDictRefs(prefix.buf.subarray(prefix.bodyStart), identityRefMap);
      }
      await writeAtomically(outputPath, async (outHandle) => {
        const currentStat = await inHandle.stat();
        assertFileUnchanged('mergePdfs', singleInput, info.stat, toFileStatSnapshot(currentStat));
        await copyFileRange(inHandle, outHandle, 0, info.stat.size);
      });
      logger.log('Merged PDF chunks via single-input fast path', {
        chunks: 1,
        outputPath,
        size: info.stat.size,
      });
    } finally {
      await inHandle.close().catch((error: unknown) => {
        logger.warn('Failed to close single-input PDF handle', { inputPath: singleInput, error });
      });
    }
    return;
  }

  // 1단계 — 청크별 구조 파싱 + 전역 번호 배정 (원본 바이트는 메모리에 올리지 않는다)
  const chunkInfos: ChunkInfo[] = [];
  let nextObjNum = FIRST_CHUNK_OBJ_NUM;
  for (const inputPath of inputPaths) {
    const inHandle = await open(inputPath, 'r');
    try {
      const built = await buildChunkInfoStreaming(inHandle, nextObjNum);
      chunkInfos.push(built.info);
      nextObjNum = built.nextObjNum;
    } finally {
      await inHandle.close().catch((error: unknown) => {
        logger.warn('Failed to close chunk PDF input handle', { inputPath, error });
      });
    }
  }
  const maxObjNum = nextObjNum - 1;
  const totalPageCount = chunkInfos.reduce((sum, info) => sum + info.pageCount, 0);

  // 2단계 — 임시 파일에 출력 스트리밍 기록 후 원자적으로 rename (실패 시 기존 outputPath 보존)
  const objOffsets = new Map<number, number>();
  await writeAtomically(outputPath, async (handle) => {
    const { writeBuf, addPos, getPos } = createOffsetWriter(handle);

    for (const [chunkIndex, info] of chunkInfos.entries()) {
      const inputPath = inputPaths[chunkIndex];
      if (inputPath === undefined) throw new Error('mergePdfs: missing chunk path');
      const inHandle = await open(inputPath, 'r');
      try {
        const currentStat = await inHandle.stat();
        assertFileUnchanged('mergePdfs', inputPath, info.stat, toFileStatSnapshot(currentStat));

        if (chunkIndex === 0) {
          // 헤더 — 첫 청크의 %PDF-x.y + 바이너리 마커를 그대로 쓴다.
          const firstObjectOffset = info.sortedOffsets[0];
          if (firstObjectOffset === undefined) throw new Error('mergePdfs: chunk has no objects');
          await copyFileRange(inHandle, handle, 0, firstObjectOffset, addPos);
          await ensureTrailingPdfWhitespace(inHandle, 0, firstObjectOffset, writeBuf);
        }

        for (const objNum of [...info.offsets.keys()].sort((a, b) => a - b)) {
          if (objNum === info.rootNum || objNum === info.infoNum) continue;
          const newNum = info.refMap.get(objNum);
          if (newNum === undefined) throw new Error(`mergePdfs: object ${objNum} was not assigned a global number`);
          const prefix = await readObjectPrefix(inHandle, info, objNum);
          const extentEnd = getObjectExtentEnd(info, objNum);
          const body = prefix.buf.subarray(prefix.bodyStart);
          let { dict, streamStart } = patchObjectDictRefs(body, info.refMap);
          if (newNum === info.pagesRootNewNum) {
            // 중간 Pages 노드 준수 — /Parent(루트) 주입 (ISO 32000-1 Table 31)
            dict = injectParentReference(dict, ROOT_PAGES_OBJ_NUM);
          }

          objOffsets.set(newNum, getPos());
          await writeBuf(Buffer.from(`${newNum} 0 obj`, 'latin1'));
          await writeBuf(dict);
          const lastByte = dict[dict.length - 1];
          await copyObjectRemainder(inHandle, handle, prefix, extentEnd, streamStart, lastByte, writeBuf, addPos);
        }
      } finally {
        await inHandle.close().catch((error: unknown) => {
          logger.warn('Failed to close chunk PDF input handle', { inputPath, error });
        });
      }
    }

    // 새 카탈로그 + 새 루트 Pages — 객체 번호 순서와 바이트 순서는 무관하다
    objOffsets.set(CATALOG_OBJ_NUM, getPos());
    await writeBuf(Buffer.from(
      `${CATALOG_OBJ_NUM} 0 obj\n<<\n/Type /Catalog\n/Pages ${ROOT_PAGES_OBJ_NUM} 0 R\n>>\nendobj\n`,
      'latin1',
    ));
    objOffsets.set(ROOT_PAGES_OBJ_NUM, getPos());
    const kids = chunkInfos.map((info) => `${info.pagesRootNewNum} 0 R`).join(' ');
    await writeBuf(Buffer.from(
      `${ROOT_PAGES_OBJ_NUM} 0 obj\n<<\n/Type /Pages\n/Kids [ ${kids} ]\n/Count ${totalPageCount}\n>>\nendobj\n`,
      'latin1',
    ));

    // 클래식 xref 테이블 + 트레일러
    const xrefStart = getPos();
    for (let objNum = 1; objNum <= maxObjNum; objNum++) {
      if (!objOffsets.has(objNum)) throw new Error(`mergePdfs: object ${objNum} was not emitted`);
    }
    await writeBuf(formatClassicXrefTable(maxObjNum + 1, objOffsets));
    await writeBuf(Buffer.from(
      `trailer\n<<\n/Size ${maxObjNum + 1}\n/Root ${CATALOG_OBJ_NUM} 0 R\n>>\nstartxref\n${xrefStart}\n%%EOF\n`,
      'latin1',
    ));
  });

  logger.log('Merged PDF chunks via in-process xref merge', {
    chunks: inputPaths.length,
    pages: totalPageCount,
    objects: maxObjNum,
    outputPath,
  });
};

