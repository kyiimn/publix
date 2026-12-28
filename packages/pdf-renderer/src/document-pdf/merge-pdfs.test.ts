import { existsSync, readFileSync } from 'node:fs';
import { link, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it, vi } from 'vitest';
import type { FsWriteFaultState } from './__test__/fs-write-fault.js';

const fsWriteFault = vi.hoisted((): FsWriteFaultState => ({ failAfterWrites: null }));

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  const { createFaultInjectingOpen } = await import('./__test__/fs-write-fault.js');
  return {
    ...actual,
    open: createFaultInjectingOpen(actual.open, fsWriteFault),
  };
});
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFRawStream } from 'pdf-lib';
import { pdfLibFontkit } from './fontkit-adapter.js';
import { mergePdfs, parseChunkXref } from './merge-pdfs.js';
import { formatClassicXrefEntry, FREE_XREF_ENTRY, parseClassicXrefFromBuffer } from './classic-xref-reader.js';
import { getDictEntry, parseTokensToObject } from './pdf-object-tree.js';
import { parseObjectHeader, tokenizePdfObjectBody } from './xref-tokenizer.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

const FONT_TTF_PATH = resolve(
  __dirname,
  '../../../../packages/layout-element/examples/fonts/KMIBMyoungjo.ttf',
);

const FONT_BYTES = readFileSync(FONT_TTF_PATH);

const outputDirs: string[] = [];

afterAll(async () => {
  await Promise.all(outputDirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

const createTempDir = async (): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), 'merge-unit-'));
  outputDirs.push(dir);
  return dir;
};

/**
 * 청크 PDF 하나를 만든다 — 결합기 계약과 동일한 `useObjectStreams: false`
 * 저장, TTF 서브셋 폰트 + 한글 텍스트 + 사각형(폰트·콘텐츠 스트림·그래픽
 * 상태 객체를 모두 포함하는 실제적인 객체 그래프).
 *
 * @param pageWidths - 면별 페이지 폭(pt) — 병합 순서 검증용으로 면마다 다르게
 * @returns 저장된 청크 파일 경로
 * @throws {Error} pdf-lib 폰트 임베딩 실패 시 그대로 전파된다
 */
const createChunkPdf = async (pageWidths: number[]): Promise<string> => {
  const pdfDoc = await PDFDocument.create();
  pdfDoc.registerFontkit(pdfLibFontkit);
  const font = await pdfDoc.embedFont(FONT_BYTES, { subset: true });
  pageWidths.forEach((width, index) => {
    const page = pdfDoc.addPage([width, 100]);
    page.drawText(`가나다${String(index + 1)}`, { x: 10, y: 50, font, size: 12 });
    page.drawRectangle({ x: 5, y: 5, width: 10, height: 10 });
  });
  const bytes = await pdfDoc.save({ useObjectStreams: false });
  const dir = await createTempDir();
  const chunkPath = join(dir, `chunk-${pageWidths.join('-')}.pdf`);
  await writeFile(chunkPath, bytes);
  return chunkPath;
};

const buildRawChunk = (catalog: string, pages: string, extraObjects: string[]): string => {
  const objects = [catalog, pages, ...extraObjects];
  let text = '%PDF-1.6\n%\xE2\xE3\xCF\xD3\n';
  const offsets: number[] = [];
  objects.forEach((obj, idx) => {
    offsets.push(Buffer.byteLength(text, 'latin1'));
    text += `${idx + 1} 0 obj\n${obj}\nendobj\n`;
  });
  const xrefStart = Buffer.byteLength(text, 'latin1');
  text += `xref\n0 ${objects.length + 1}\n${FREE_XREF_ENTRY}`;
  for (const offset of offsets) text += formatClassicXrefEntry(offset);
  text += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
  return text;
};

/**
 * PDF 한 면의 원시 콘텐츠 스트림 바이트를 반환한다 (아직 Flate 인코딩 상태).
 *
 * @param doc - 로드된 PDFDocument
 * @param pageIndex - 면 인덱스
 * @returns 콘텐츠 스트림 바이트
 * @throws {Error} /Contents 형태가 예상과 다르면 Error
 */
const getPageContentStream = (doc: PDFDocument, pageIndex: number): Uint8Array => {
  const contents = doc.getPage(pageIndex).node.Contents();
  if (contents === undefined) return new Uint8Array();
  if (contents instanceof PDFRawStream) return contents.contents;
  if (contents instanceof PDFArray) {
    const parts: Uint8Array[] = [];
    for (let i = 0; i < contents.size(); i++) {
      const stream = contents.lookup(i);
      if (stream instanceof PDFRawStream) {
        parts.push(stream.contents);
        continue;
      }
      throw new Error(`unexpected content stream part: ${stream?.constructor.name ?? 'undefined'}`);
    }
    return Buffer.concat(parts);
  }
  throw new Error(`unexpected /Contents type: ${contents.constructor.name}`);
};

describe('mergePdfs — 순수 Node xref 결합', () => {
  it('입력이 없으면 즉시 throw한다', async () => {
    const dir = await createTempDir();
    await expect(
      mergePdfs({ inputPaths: [], outputPath: join(dir, 'x.pdf') }),
    ).rejects.toThrow('at least one input PDF');
  });

  it('입력이 1개면 바이트 동일한 사본을 만든다', async () => {
    const dir = await createTempDir();
    const chunkPath = await createChunkPdf([200]);
    const outputPath = join(dir, 'single.pdf');
    await mergePdfs({ inputPaths: [chunkPath], outputPath });
    const [chunkBytes, outputBytes] = await Promise.all([readFile(chunkPath), readFile(outputPath)]);
    expect(outputBytes.equals(chunkBytes)).toBe(true);
  });

  it('객체 스트림 청크(useObjectStreams 기본 저장)는 계약 위반으로 거부한다', async () => {
    const pdfDoc = await PDFDocument.create();
    const page = pdfDoc.addPage([100, 100]);
    page.drawRectangle({ x: 1, y: 1, width: 5, height: 5 });
    const bytes = await pdfDoc.save();
    const dir = await createTempDir();
    const chunkPath = join(dir, 'objstm.pdf');
    await writeFile(chunkPath, bytes);
    await expect(
      mergePdfs({ inputPaths: [chunkPath, chunkPath], outputPath: join(dir, 'x.pdf') }),
    ).rejects.toThrow('useObjectStreams: false');
  });

  it('중간 Pages 노드가 /Parent를 갖고 리터럴/주석 내 >> 에도 정확히 주입한다', async () => {
    const dir = await createTempDir();
    const chunk1 = join(dir, 'c1.pdf');
    const chunk2 = join(dir, 'c2.pdf');
    const raw1 = buildRawChunk(
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Note (a >> b) % >>\n/Kids [3 0 R] /Count 1 >>',
      ['<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 100] >>'],
    );
    const raw2 = buildRawChunk(
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      ['<< /Type /Page /Parent 2 0 R /MediaBox [0 0 210 100] >>'],
    );
    await writeFile(chunk1, raw1, 'latin1');
    await writeFile(chunk2, raw2, 'latin1');
    const outputPath = join(dir, 'parent.pdf');
    await mergePdfs({ inputPaths: [chunk1, chunk2], outputPath });

    const mergedBytes = await readFile(outputPath);
    const mergedText = mergedBytes.toString('latin1');
    const mergedDoc = await PDFDocument.load(mergedBytes);
    expect(mergedDoc.getPageCount()).toBe(2);
    const mergedXref = parseClassicXrefFromBuffer(mergedBytes);
    const nonRootPages: number[] = [];
    for (const [objNum, offset] of mergedXref.offsets) {
      if (objNum === 2) continue;
      const slice = mergedBytes.subarray(offset, mergedXref.xrefStart);
      const { bodyStart } = parseObjectHeader(slice);
      const body = slice.subarray(bodyStart);
      const { tokens } = tokenizePdfObjectBody(body);
      const parsed = parseTokensToObject(tokens, body, 0);
      if (parsed === null || parsed.value.kind !== 'dict') continue;
      const type = getDictEntry(parsed.value, 'Type');
      if (type?.kind === 'name' && type.value === 'Pages') {
        nonRootPages.push(objNum);
        expect(getDictEntry(parsed.value, 'Parent')).toEqual({ kind: 'ref', target: 2, gen: 0 });
      }
    }
    expect(nonRootPages).toHaveLength(2);
    expect(mergedText).toContain('/Parent 2 0 R');
  });

  it('다중 청크(3개+) 결합: 면 순서·치수·콘텐츠 스트림 바이트·폰트 리소스가 보존된다', async () => {
    const chunk1 = await createChunkPdf([200, 210]);
    const chunk2 = await createChunkPdf([220]);
    const chunk3 = await createChunkPdf([230, 240]);
    const dir = await createTempDir();
    const outputPath = join(dir, 'merged.pdf');

    await mergePdfs({ inputPaths: [chunk1, chunk2, chunk3], outputPath });

    const mergedBytes = await readFile(outputPath);
    expect(mergedBytes.toString('latin1')).toContain('\nxref\n');
    expect(mergedBytes.toString('latin1')).not.toContain('/ObjStm');

    const merged = await PDFDocument.load(mergedBytes);
    expect(merged.getPageCount()).toBe(5);
    const expectedWidths = [200, 210, 220, 230, 240];
    for (let i = 0; i < expectedWidths.length; i++) {
      expect(merged.getPage(i).getSize().width).toBe(expectedWidths[i]);
    }

    const chunkDocs = await Promise.all([
      PDFDocument.load(await readFile(chunk1)),
      PDFDocument.load(await readFile(chunk2)),
      PDFDocument.load(await readFile(chunk3)),
    ]);
    const sources: Array<[PDFDocument, number]> = [
      [chunkDocs[0], 0],
      [chunkDocs[0], 1],
      [chunkDocs[1], 0],
      [chunkDocs[2], 0],
      [chunkDocs[2], 1],
    ];
    for (let i = 0; i < sources.length; i++) {
      const source = sources[i];
      if (source === undefined) throw new Error(`missing source at index ${i}`);
      const [sourceDoc, pageIdx] = source;
      const sourceStream = getPageContentStream(sourceDoc, pageIdx);
      const mergedStream = getPageContentStream(merged, i);
      expect(Buffer.from(mergedStream).equals(Buffer.from(sourceStream))).toBe(true);
      const resources = merged.getPage(i).node.lookup(PDFName.of('Resources'));
      expect(resources).toBeInstanceOf(PDFDict);
      if (!(resources instanceof PDFDict)) throw new Error('expected PDFDict resources');
      const fonts = resources.lookup(PDFName.of('Font'));
      expect(fonts).toBeInstanceOf(PDFDict);
      if (!(fonts instanceof PDFDict)) throw new Error('expected PDFDict /Font resources');
      const fontEntries = [...fonts.entries()];
      expect(fontEntries.length).toBeGreaterThan(0);
      const hasEmbeddedFont = fontEntries.some(([, ref]) => {
        const fontObj = merged.context.lookup(ref);
        if (!(fontObj instanceof PDFDict)) return false;
        const subtype = fontObj.lookup(PDFName.of('Subtype'));
        return subtype instanceof PDFName && subtype.decodeText() === 'Type0';
      });
      expect(hasEmbeddedFont).toBe(true);
    }
  });

  it('계약 위반 청크(/Count 불일치·gen 0 위반·중첩 트리·중복 /Kids·기존 /Parent)와 실패 시 정리를 검증한다', async () => {
    const dir = await createTempDir();
    const validChunk = await createChunkPdf([200]);

    const countMismatch = buildRawChunk(
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 2 >>',
      ['<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] >>'],
    );
    const countMismatchPath = join(dir, 'count.pdf');
    await writeFile(countMismatchPath, countMismatch, 'latin1');
    const out1 = join(dir, 'x1.pdf');
    await expect(mergePdfs({ inputPaths: [validChunk, countMismatchPath], outputPath: out1 })).rejects.toThrow('does not match /Kids length');
    expect(existsSync(out1)).toBe(false);

    const genViolation = buildRawChunk(
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 1 R] /Count 1 >>',
      ['<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] >>'],
    );
    const genPath = join(dir, 'gen.pdf');
    await writeFile(genPath, genViolation, 'latin1');
    await expect(mergePdfs({ inputPaths: [validChunk, genPath], outputPath: join(dir, 'x2.pdf') })).rejects.toThrow('gen-0 references');

    const nestedTree = buildRawChunk(
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      ['<< /Type /Pages /Kids [] /Count 0 >>'],
    );
    const nestedPath = join(dir, 'nested.pdf');
    await writeFile(nestedPath, nestedTree, 'latin1');
    await expect(mergePdfs({ inputPaths: [validChunk, nestedPath], outputPath: join(dir, 'x3.pdf') })).rejects.toThrow('nested page tree');

    const duplicateKids = buildRawChunk(
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R 3 0 R] /Count 2 >>',
      ['<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] >>'],
    );
    const dupKidsPath = join(dir, 'dup-kids.pdf');
    await writeFile(dupKidsPath, duplicateKids, 'latin1');
    await expect(mergePdfs({ inputPaths: [validChunk, dupKidsPath], outputPath: join(dir, 'x4.pdf') })).rejects.toThrow('duplicate /Page');

    const existingParent = buildRawChunk(
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Parent 2 0 R /Kids [3 0 R] /Count 1 >>',
      ['<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] >>'],
    );
    const parentPath = join(dir, 'existing-parent.pdf');
    await writeFile(parentPath, existingParent, 'latin1');
    const out5 = join(dir, 'x5.pdf');
    await expect(mergePdfs({ inputPaths: [validChunk, parentPath], outputPath: out5 })).rejects.toThrow('already contains a /Parent');
    expect(existsSync(out5)).toBe(false);

    // parseChunkXref rejects startxref outside buffer length
    const badStartxref = Buffer.from('%PDF-1.6\nstartxref\n999999\n%%EOF\n', 'latin1');
    expect(() => parseChunkXref(badStartxref)).toThrow('outside');

    // parseChunkXref rejects missing/invalid /Size and objNum >= /Size
    const buildWithTrailer = (objects: string[], trailer: string): Buffer => {
      let text = '%PDF-1.6\n%\xE2\xE3\xCF\xD3\n';
      const offsets: number[] = [];
      objects.forEach((obj, idx) => {
        offsets.push(Buffer.byteLength(text, 'latin1'));
        text += `${idx + 1} 0 obj\n${obj}\nendobj\n`;
      });
      const xrefStart = Buffer.byteLength(text, 'latin1');
      text += `xref\n0 ${objects.length + 1}\n${FREE_XREF_ENTRY}`;
      for (const offset of offsets) text += formatClassicXrefEntry(offset);
      text += `trailer\n${trailer}\nstartxref\n${xrefStart}\n%%EOF\n`;
      return Buffer.from(text, 'latin1');
    };
    expect(() => parseChunkXref(buildWithTrailer(['<< /Type /Catalog /Pages 2 0 R >>'], '<< /Root 1 0 R >>')))
      .toThrow('no valid /Size');
    expect(() => parseChunkXref(buildWithTrailer(['<< /Type /Catalog /Pages 2 0 R >>'], '<< /Size 0 /Root 1 0 R >>')))
      .toThrow('no valid /Size');
    expect(() => parseChunkXref(buildWithTrailer(
      ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [] /Count 0 >>'],
      '<< /Size 2 /Root 1 0 R >>',
    ))).toThrow('not below trailer /Size');

    // Discarded /Info still referenced by a kept object fails patchObjectDictRefs
    const infoReferencedRaw = buildWithTrailer(
      [
        '<< /Type /Catalog /Pages 2 0 R >>',
        '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
        '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] /Note 4 0 R >>',
        '<< /Producer (old) >>',
      ],
      '<< /Size 5 /Root 1 0 R /Info 4 0 R >>',
    );
    const infoRefPath = join(dir, 'info-ref.pdf');
    await writeFile(infoRefPath, infoReferencedRaw);
    await expect(
      mergePdfs({ inputPaths: [validChunk, infoRefPath], outputPath: join(dir, 'info-ref-out.pdf') }),
    ).rejects.toThrow('unknown object reference 4 0 R');

    // Stream payload containing "N 0 R" is copied verbatim without patching
    const streamPayload = '1 0 R 2 0 R 99 0 R';
    const streamChunk1 = buildRawChunk(
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      [
        '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] /Contents 4 0 R >>',
        `<< /Length ${streamPayload.length} >>\nstream\n${streamPayload}\nendstream`,
      ],
    );
    const streamChunkPath1 = join(dir, 'stream-c1.pdf');
    const streamChunkPath2 = join(dir, 'stream-c2.pdf');
    const streamOutPath = join(dir, 'stream-merged.pdf');
    await writeFile(streamChunkPath1, streamChunk1, 'latin1');
    await writeFile(streamChunkPath2, streamChunk1, 'latin1');
    await mergePdfs({ inputPaths: [streamChunkPath1, streamChunkPath2], outputPath: streamOutPath });
    const streamMergedText = (await readFile(streamOutPath)).toString('latin1');
    expect(streamMergedText.split(streamPayload).length - 1).toBe(2);

    // Invalid single-input PDF is rejected
    const invalidSinglePath = join(dir, 'invalid-single.pdf');
    await writeFile(invalidSinglePath, Buffer.from('not a pdf', 'latin1'));
    await expect(
      mergePdfs({ inputPaths: [invalidSinglePath], outputPath: join(dir, 'invalid-out.pdf') }),
    ).rejects.toThrow('missing %PDF- header');

    // Symlink/hardlink aliasing rejected (including single-input fast path)
    const symPath = join(dir, 'sym.pdf');
    await symlink(validChunk, symPath);
    await expect(mergePdfs({ inputPaths: [validChunk], outputPath: symPath })).rejects.toThrow('must differ');
    const hardPath = join(dir, 'hard.pdf');
    await link(validChunk, hardPath);
    await expect(mergePdfs({ inputPaths: [validChunk, validChunk], outputPath: hardPath })).rejects.toThrow('must differ');

    // Write failure: writing to a directory path fails explicitly with EISDIR
    await expect(
      mergePdfs({ inputPaths: [validChunk, validChunk], outputPath: dir }),
    ).rejects.toMatchObject({ code: 'EISDIR' });

    // Mid-write failure unlinks the partially written output file
    const midFailOut = join(dir, 'mid-fail.pdf');
    fsWriteFault.failAfterWrites = 1;
    try {
      await expect(
        mergePdfs({ inputPaths: [validChunk, validChunk], outputPath: midFailOut }),
      ).rejects.toThrow('Simulated mid-write disk error');
    } finally {
      fsWriteFault.failAfterWrites = null;
    }
    expect(existsSync(midFailOut)).toBe(false);

    // Missing /Parent mismatch on a /Page object is rejected
    const badPageParent = buildRawChunk(
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      ['<< /Type /Page /Parent 99 0 R /MediaBox [0 0 100 100] >>'],
    );
    const badPageParentPath = join(dir, 'bad-page-parent.pdf');
    await writeFile(badPageParentPath, badPageParent, 'latin1');
    const out6 = join(dir, 'x6.pdf');
    await expect(mergePdfs({ inputPaths: [validChunk, badPageParentPath], outputPath: out6 })).rejects.toThrow('/Parent must reference');
    expect(existsSync(out6)).toBe(false);

    // M-2: Stream object used as /Pages node is rejected
    const streamPagesChunk = buildRawChunk(
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 1 /Length 2 >>\nstream\nhi\nendstream',
      ['<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] >>'],
    );
    const streamPagesPath = join(dir, 'stream-pages.pdf');
    await writeFile(streamPagesPath, streamPagesChunk, 'latin1');
    await expect(
      mergePdfs({ inputPaths: [validChunk, streamPagesPath], outputPath: join(dir, 'stream-pages-out.pdf') }),
    ).rejects.toThrow('must not be a stream');

    // M-7: Single-input fast path enforces the same dangling/gen-0 ref validation as multi-input
    const danglingSingle = buildRawChunk(
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      ['<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] /Contents 99 0 R >>'],
    );
    const danglingSinglePath = join(dir, 'dangling-single.pdf');
    await writeFile(danglingSinglePath, danglingSingle, 'latin1');
    await expect(
      mergePdfs({ inputPaths: [danglingSinglePath], outputPath: join(dir, 'dangling-single-out.pdf') }),
    ).rejects.toThrow('unknown object reference 99 0 R');

    // Pre-existing outputPath is preserved untouched when Pass 2 fails (write fault or TOCTOU)
    const preserveDir = await createTempDir();
    const existingOut = join(preserveDir, 'existing.pdf');
    const sentinel = Buffer.from('%PDF-1.6\n%SENTINEL-DO-NOT-CLOBBER\n', 'latin1');
    await writeFile(existingOut, sentinel);
    fsWriteFault.failAfterWrites = 1;
    try {
      await expect(
        mergePdfs({ inputPaths: [validChunk, validChunk], outputPath: existingOut }),
      ).rejects.toThrow('Simulated mid-write disk error');
    } finally {
      fsWriteFault.failAfterWrites = null;
    }
    expect((await readFile(existingOut)).equals(sentinel)).toBe(true);
    expect(await readdir(preserveDir)).toEqual(['existing.pdf']);
  });
});

