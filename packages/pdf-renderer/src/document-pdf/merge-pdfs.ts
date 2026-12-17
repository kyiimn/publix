import { copyFile, open, readFile } from 'node:fs/promises';
import { createLogger } from '@publix/core';
import {
  findNameAfterName,
  findNumAfterName,
  findRefAfterName,
  findRefArrayAfterName,
  parseObjectHeader,
  patchObjectDictRefs,
  tokenizePdfObjectBody,
} from './xref-tokenizer.js';

const logger = createLogger('MergePdfs');

export type MergePdfsOptions = {
  /** 오름차순 페이지 순서로 병합할 청크 PDF 경로들. */
  inputPaths: string[];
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
};

/**
 * 공백을 건너뛴 위치를 반환한다.
 *
 * @param bytes - 대상 바이트
 * @param pos - 시작 위치
 * @returns 공백이 아닌 첫 위치
 */
const skipWhitespace = (bytes: Buffer, pos: number): number => {
  let i = pos;
  while (i < bytes.length) {
    const code = bytes[i];
    if (code === undefined
      || (code !== 0x00 && code !== 0x09 && code !== 0x0a && code !== 0x0c && code !== 0x0d && code !== 0x20)) {
      break;
    }
    i++;
  }
  return i;
};

/**
 * 현재 위치에서 10진수 런(run)을 읽는다.
 *
 * @param bytes - 대상 바이트
 * @param pos - 시작 위치 (공백은 사전에 건너뛴 것으로 가정)
 * @returns 파싱된 정수와 다음 위치
 * @throws 숫자가 없으면 Error
 */
const readNumber = (bytes: Buffer, pos: number): { value: number; next: number } => {
  let i = pos;
  while (i < bytes.length) {
    const code = bytes[i];
    if (code === undefined || code < 0x30 || code > 0x39) break;
    i++;
  }
  if (i === pos) throw new Error(`mergePdfs: expected a number at byte ${pos}`);
  return { value: Number(bytes.toString('latin1', pos, i)), next: i };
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
 * @throws PDF 헤더·`startxref`·`xref` 키워드·서브섹션 파싱 실패 시 Error
 */
const parseChunkXref = (
  bytes: Buffer,
): { offsets: Map<number, number>; sortedOffsets: number[]; xrefStart: number; rootNum: number; infoNum: number | undefined } => {
  if (bytes.subarray(0, 5).toString('latin1') !== '%PDF-') {
    throw new Error('mergePdfs: input is not a PDF (missing %PDF- header)');
  }
  const startxrefIdx = bytes.lastIndexOf('startxref');
  if (startxrefIdx < 0) throw new Error('mergePdfs: missing startxref');
  const offsetCursor = skipWhitespace(bytes, startxrefIdx + 'startxref'.length);
  const { value: xrefStart, next: afterXrefOffset } = readNumber(bytes, offsetCursor);
  if (bytes.subarray(xrefStart, xrefStart + 4).toString('latin1') !== 'xref') {
    throw new Error(
      'mergePdfs: chunk uses a cross-reference/object stream — save chunks with pdf-lib save({ useObjectStreams: false })',
    );
  }

  const offsets = new Map<number, number>();
  let i = xrefStart + 4;
  for (;;) {
    i = skipWhitespace(bytes, i);
    if (bytes.subarray(i, i + 7).toString('latin1') === 'trailer') break;
    const { value: firstNum, next: afterFirst } = readNumber(bytes, i);
    i = skipWhitespace(bytes, afterFirst);
    const { value: entryCount, next: afterCount } = readNumber(bytes, i);
    i = skipWhitespace(bytes, afterCount);
    for (let entry = 0; entry < entryCount; entry++) {
      i = skipWhitespace(bytes, i);
      const { value: objOffset, next: afterObjOffset } = readNumber(bytes, i);
      i = skipWhitespace(bytes, afterObjOffset);
      const { value: _gen, next: afterGen } = readNumber(bytes, i);
      i = skipWhitespace(bytes, afterGen);
      const entryType = bytes[i];
      i++;
      if (entryType === 0x6e /* 'n' */) {
        offsets.set(firstNum + entry, objOffset);
      } else if (entryType === 0x66 /* 'f' */) {
        // free 엔트리 — 객체 없음
      } else {
        throw new Error(`mergePdfs: malformed xref entry type "${String.fromCharCode(entryType ?? 0x3f)}" at byte ${i - 1}`);
      }
    }
  }

  // 트레일러 사전
  const trailerBody = bytes.subarray(i + 'trailer'.length, startxrefIdx);
  const { tokens: trailerTokens } = tokenizePdfObjectBody(trailerBody);
  const root = findRefAfterName(trailerTokens, 'Root');
  if (root === undefined) throw new Error('mergePdfs: trailer has no /Root');
  if (root.gen !== 0) throw new Error('mergePdfs: trailer /Root generation must be 0');
  for (const unsupported of ['XRefStm', 'Prev', 'Encrypt']) {
    if (trailerTokens.some((token) => token.kind === 'name' && token.text === unsupported)) {
      throw new Error(`mergePdfs: unsupported trailer entry /${unsupported} — chunk must be single-section classic xref`);
    }
  }
  const info = findRefAfterName(trailerTokens, 'Info');

  const sortedOffsets = [...offsets.values()].sort((a, b) => a - b);
  return { offsets, sortedOffsets, xrefStart, rootNum: root.target, infoNum: info?.target };
};

/** 객체 extent 계산에 필요한 청크 xref 상태. */
type ChunkExtentSource = {
  offsets: Map<number, number>;
  sortedOffsets: number[];
  xrefStart: number;
};

/**
 * 청크에서 객체 하나의 바이트(extent: 다음 객체 시작 직전, 마지막 객체는
 * xref 테이블 시작 직전까지)를 잘라낸다.
 *
 * @param source - 청크 xref 상태
 * @param bytes - 청크 PDF 바이트
 * @param objNum - 객체 번호
 * @returns 객체 바이트(헤더 포함)
 * @throws xref에 없는 객체 번호면 Error
 */
const readObjectBytes = (source: ChunkExtentSource, bytes: Buffer, objNum: number): Buffer => {
  const offset = source.offsets.get(objNum);
  if (offset === undefined) throw new Error(`mergePdfs: object ${objNum} not present in chunk xref`);
  let end = source.xrefStart;
  for (const candidate of source.sortedOffsets) {
    if (candidate > offset) {
      end = candidate;
      break;
    }
  }
  return bytes.subarray(offset, end);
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
 * @throws 닫는 `>>`가 없으면 Error
 */
const injectParentReference = (dict: Buffer, parentNum: number): Buffer => {
  const close = dict.lastIndexOf('>>');
  if (close < 0) throw new Error('mergePdfs: pages tree node has no closing >> dictionary delimiter');
  const prefix = dict.subarray(0, close);
  const suffix = dict.subarray(close);
  return Buffer.concat([
    prefix,
    Buffer.from(`/Parent ${parentNum} 0 R\n`, 'latin1'),
    suffix,
  ]);
};

/**
 * 청크 하나를 파싱해 전역 번호를 배정한다 — 카탈로그와 `/Info`는 폐기하고
 * (결합문서가 새 카탈로그를 갖는다), 청크의 페이지 트리 루트는 새 루트의
 * 중간 노드로 유지된다(페이지의 `/Parent` 참조가 그대로 유효하기 위해).
 *
 * @param bytes - 청크 PDF 전체 바이트
 * @param nextObjNum - 이 청크에 배정할 다음 전역 객체 번호 (3부터 시작)
 * @returns 청크 파싱 상태와 갱신된 다음 번호
 * @throws 구조가 계약(평면 페이지 트리·gen 0·/Count 일치)을 위반하면 Error
 */
const buildChunkInfo = (
  bytes: Buffer,
  nextObjNum: number,
): { info: ChunkInfo; nextObjNum: number } => {
  const { offsets, sortedOffsets, xrefStart, rootNum, infoNum } = parseChunkXref(bytes);
  const extentSource: ChunkExtentSource = { offsets, sortedOffsets, xrefStart };

  const getObjectTokens = (objNum: number) => {
    const objBytes = readObjectBytes(extentSource, bytes, objNum);
    const { bodyStart } = parseObjectHeader(objBytes);
    return tokenizePdfObjectBody(objBytes.subarray(bodyStart)).tokens;
  };

  // 카탈로그 → 페이지 트리 루트
  const catalogTokens = getObjectTokens(rootNum);
  if (findNameAfterName(catalogTokens, 'Type') !== 'Catalog') {
    throw new Error('mergePdfs: chunk /Root does not reference a /Catalog object');
  }
  const pagesRef = findRefAfterName(catalogTokens, 'Pages');
  if (pagesRef === undefined || pagesRef.gen !== 0) {
    throw new Error('mergePdfs: chunk catalog has no gen-0 /Pages reference');
  }
  const pagesRootNum = pagesRef.target;

  // 페이지 트리 루트 — Kids는 전부 직접 /Page여야 한다 (중간 노드 미지원).
  const pagesTokens = getObjectTokens(pagesRootNum);
  if (findNameAfterName(pagesTokens, 'Type') !== 'Pages') {
    throw new Error('mergePdfs: catalog /Pages does not reference a /Pages object');
  }
  const kids = findRefArrayAfterName(pagesTokens, 'Kids');
  if (kids === undefined) throw new Error('mergePdfs: chunk /Pages has no /Kids array');
  const count = findNumAfterName(pagesTokens, 'Count');
  if (count === undefined) throw new Error('mergePdfs: chunk /Pages has no /Count');
  if (count !== kids.length) {
    throw new Error(`mergePdfs: chunk /Count ${count} does not match /Kids length ${kids.length}`);
  }
  for (const kid of kids) {
    if (kid.gen !== 0) throw new Error('mergePdfs: page /Kids entries must be gen-0 references');
    const kidTokens = getObjectTokens(kid.target);
    if (findNameAfterName(kidTokens, 'Type') !== 'Page') {
      throw new Error('mergePdfs: nested page tree nodes are not supported (chunk must have a flat /Page tree)');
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
    ...extentSource,
    rootNum,
    infoNum,
    refMap,
    pagesRootNewNum: mappedPagesRoot,
    pageCount: count,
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
 * 1. 각 청크의 클래식 xref/트레일러를 파싱해 객체 오프셋 맵을 만든다.
 * 2. 카탈로그·`/Info`는 폐기하고, 전 객체에 전역 번호를 배정한다 —
 *    청크의 페이지 트리 루트는 새 루트의 중간 노드로 유지되므로 페이지의
 *    `/Parent` 참조가 그대로 유효하다.
 * 3. 객체를 새 번호 헤더 + 패치된 사전 + **원시 스트림 바이트**(무가공)로
 *    출력 파일에 순차 기록한다. 한 번에 청크 1개만 메모리에 올라간다.
 * 4. 마지막에 새 카탈로그(1)·새 루트 Pages(2)·클래식 xref 테이블·트레일러를
 *    기록한다.
 *
 * **충실도 계약**: 모든 스트림(텍스트·ToUnicode CMap·이미지·ExtGState)이
 * 바이트 그대로 보존되므로 병합 산출물은 단일 문서 렌더링과 면별 콘텐츠
 * 스트림·텍스트 추출·래스터 픽셀까지 완전 일치한다 — gs 재조판(pdfwrite)과
 * 달리 ToUnicode 재생성·재힌팅이 원천적으로 없다. 청크별 폰트 서브셋은
 * 통합되지 않아 파일이 다소 커진다 (중복 임베드 비용).
 *
 * @param options - {@link MergePdfsOptions}
 * @returns 없음 — `outputPath`에 병합 파일이 생성된다
 * @throws 입력이 비어 있거나, 청크가 계약(클래식 xref·평면 페이지 트리·
 *         gen 0)을 위반하거나, 파일 읽기/쓰기가 실패하면 Error
 *
 * @example
 * ```ts
 * // 다중 청크 결합 — render-pdf.ts가 PDF_RENDER_CHUNK_PAGES마다
 * // useObjectStreams:false로 저장한 청크들
 * await mergePdfs({ inputPaths: chunkPaths, outputPath: 'step4-final-lib.pdf' });
 * ```
 */
export const mergePdfs = async (options: MergePdfsOptions): Promise<void> => {
  const { inputPaths, outputPath } = options;
  if (inputPaths.length === 0) {
    throw new Error('mergePdfs requires at least one input PDF');
  }
  const [singleInput] = inputPaths;
  if (inputPaths.length === 1 && singleInput !== undefined) {
    await copyFile(singleInput, outputPath);
    return;
  }

  // 1단계 — 청크별 구조 파싱 + 전역 번호 배정 (원본 바이트는 버린다)
  const chunkInfos: ChunkInfo[] = [];
  let nextObjNum = 3; // 1=새 카탈로그, 2=새 루트 Pages
  for (const inputPath of inputPaths) {
    const bytes = await readFile(inputPath);
    const built = buildChunkInfo(bytes, nextObjNum);
    chunkInfos.push(built.info);
    nextObjNum = built.nextObjNum;
  }
  const maxObjNum = nextObjNum - 1;
  const totalPageCount = chunkInfos.reduce((sum, info) => sum + info.pageCount, 0);

  // 2단계 — 출력 스트리밍 기록 (청크 1개씩 재독기, 객체 순차 복사)
  const handle = await open(outputPath, 'w');
  const objOffsets = new Map<number, number>();
  let outPos = 0;

  /**
   * 버퍼를 출력 파일 끝에 기록하고 위치를 전진시킨다.
   *
   * @param buf - 기록할 버퍼
   * @returns 없음
   * @throws 파일 쓰기 실패 시 그대로 전파된다
   */
  const writeBuf = async (buf: Buffer): Promise<void> => {
    const { bytesWritten } = await handle.write(buf);
    outPos += bytesWritten;
  };

  try {
    for (const [chunkIndex, info] of chunkInfos.entries()) {
      const inputPath = inputPaths[chunkIndex];
      if (inputPath === undefined) throw new Error('mergePdfs: missing chunk path');
      const bytes = await readFile(inputPath);

      if (chunkIndex === 0) {
        // 헤더 — 첫 청크의 %PDF-x.y + 바이너리 마커를 그대로 쓴다.
        const firstObjectOffset = info.sortedOffsets[0];
        if (firstObjectOffset === undefined) throw new Error('mergePdfs: chunk has no objects');
        await writeBuf(bytes.subarray(0, firstObjectOffset));
      }

      for (const objNum of [...info.offsets.keys()].sort((a, b) => a - b)) {
        if (objNum === info.rootNum || objNum === info.infoNum) continue;
        const newNum = info.refMap.get(objNum);
        if (newNum === undefined) throw new Error(`mergePdfs: object ${objNum} was not assigned a global number`);
        const objBytes = readObjectBytes(info, bytes, objNum);
        const { bodyStart } = parseObjectHeader(objBytes);
        const body = objBytes.subarray(bodyStart);
        let { dict, streamStart } = patchObjectDictRefs(body, info.refMap);
        if (newNum === info.pagesRootNewNum) {
          // 중간 Pages 노드 준수 — /Parent(루트) 주입 (ISO 32000-1 Table 31)
          dict = injectParentReference(dict, 2);
        }

        objOffsets.set(newNum, outPos);
        await writeBuf(Buffer.from(`${newNum} 0 obj`, 'latin1'));
        await writeBuf(dict);
        if (streamStart !== undefined) {
          await writeBuf(body.subarray(streamStart));
        }
      }
    }

    // 새 카탈로그(1) + 새 루트 Pages(2) — 객체 번호 순서와 바이트 순서는 무관하다
    objOffsets.set(1, outPos);
    await writeBuf(Buffer.from('1 0 obj\n<<\n/Type /Catalog\n/Pages 2 0 R\n>>\nendobj\n', 'latin1'));
    objOffsets.set(2, outPos);
    const kids = chunkInfos.map((info) => `${info.pagesRootNewNum} 0 R`).join(' ');
    await writeBuf(Buffer.from(
      `2 0 obj\n<<\n/Type /Pages\n/Kids [ ${kids} ]\n/Count ${totalPageCount}\n>>\nendobj\n`,
      'latin1',
    ));

    // 클래식 xref 테이블 + 트레일러
    const xrefStart = outPos;
    await writeBuf(Buffer.from(`xref\n0 ${maxObjNum + 1}\n`, 'latin1'));
    await writeBuf(Buffer.from('0000000000 65535 f \n', 'latin1'));
    for (let objNum = 1; objNum <= maxObjNum; objNum++) {
      const offset = objOffsets.get(objNum);
      if (offset === undefined) throw new Error(`mergePdfs: object ${objNum} was not emitted`);
      await writeBuf(Buffer.from(`${String(offset).padStart(10, '0')} 00000 n \n`, 'latin1'));
    }
    await writeBuf(Buffer.from(
      `trailer\n<<\n/Size ${maxObjNum + 1}\n/Root 1 0 R\n>>\nstartxref\n${xrefStart}\n%%EOF\n`,
      'latin1',
    ));
  } finally {
    await handle.close();
  }

  logger.log('Merged PDF chunks via in-process xref merge', {
    chunks: inputPaths.length,
    pages: totalPageCount,
    objects: maxObjNum,
    outputPath,
  });
};