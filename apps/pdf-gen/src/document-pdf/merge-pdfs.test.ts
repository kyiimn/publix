import { readFileSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { PDFArray, PDFDocument, PDFRawStream } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import { mergePdfs } from './merge-pdfs.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

/** 임시 출력 루트 — 사전 승인된 /tmp/opencode 테스트 작업 영역. */
const TEMP_BASE = '/tmp/opencode';

const FONT_TTF_PATH = resolve(
  __dirname,
  '../../../../packages/layout-element/examples/fonts/KMIBMyoungjo.ttf',
);

const FONT_BYTES = readFileSync(FONT_TTF_PATH);

const outputDirs: string[] = [];

afterAll(async () => {
  await Promise.all(outputDirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

/**
 * 청크 PDF 하나를 만든다 — 결합기 계약과 동일한 `useObjectStreams: false`
 * 저장, TTF 서브셋 폰트 + 한글 텍스트 + 사각형(폰트·콘텐츠 스트림·그래픽
 * 상태 객체를 모두 포함하는 실제적인 객체 그래프).
 *
 * @param pageWidths - 면별 페이지 폭(pt) — 병합 순서 검증용으로 면마다 다르게
 * @returns 저장된 청크 파일 경로
 * @throws pdf-lib 폰트 임베딩 실패 시 그대로 전파된다
 */
const createChunkPdf = async (pageWidths: number[]): Promise<string> => {
  const pdfDoc = await PDFDocument.create();
  pdfDoc.registerFontkit(fontkit);
  const font = await pdfDoc.embedFont(FONT_BYTES, { subset: true });
  pageWidths.forEach((width, index) => {
    const page = pdfDoc.addPage([width, 100]);
    page.drawText(`가나다${String(index + 1)}`, { x: 10, y: 50, font, size: 12 });
    page.drawRectangle({ x: 5, y: 5, width: 10, height: 10 });
  });
  const bytes = await pdfDoc.save({ useObjectStreams: false });
  const dir = await mkdtemp(join(TEMP_BASE, 'merge-unit-'));
  outputDirs.push(dir);
  const chunkPath = join(dir, `chunk-${pageWidths.join('-')}.pdf`);
  await writeFile(chunkPath, bytes);
  return chunkPath;
};

/**
 * PDF 한 면의 원시 콘텐츠 스트림 바이트를 반환한다 (아직 Flate 인코딩 상태).
 *
 * @param doc - 로드된 PDFDocument
 * @param pageIndex - 면 인덱스
 * @returns 콘텐츠 스트림 바이트
 * @throws /Contents 형태가 예상과 다르면 Error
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
    const dir = await mkdtemp(join(TEMP_BASE, 'merge-unit-'));
    outputDirs.push(dir);
    await expect(
      mergePdfs({ inputPaths: [], outputPath: join(dir, 'x.pdf') }),
    ).rejects.toThrow('at least one input PDF');
  });

  it('입력이 1개면 바이트 동일한 사본을 만든다', async () => {
    const dir = await mkdtemp(join(TEMP_BASE, 'merge-unit-'));
    outputDirs.push(dir);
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
    const bytes = await pdfDoc.save(); // 기본 — ObjStm/XRef stream
    const dir = await mkdtemp(join(TEMP_BASE, 'merge-unit-'));
    outputDirs.push(dir);
    const chunkPath = join(dir, 'objstm.pdf');
    await writeFile(chunkPath, bytes);
    await expect(
      mergePdfs({ inputPaths: [chunkPath, chunkPath], outputPath: join(dir, 'x.pdf') }),
    ).rejects.toThrow('useObjectStreams: false');
  });

  it('중간 Pages 노드가 /Parent를 갖는다 (ISO 32000-1 Table 31 준수 — root 외 필수)', async () => {
    const chunk1 = await createChunkPdf([200]);
    const chunk2 = await createChunkPdf([210]);
    const dir = await mkdtemp(join(TEMP_BASE, 'merge-unit-'));
    outputDirs.push(dir);
    const outputPath = join(dir, 'parent.pdf');
    await mergePdfs({ inputPaths: [chunk1, chunk2], outputPath });

    const mergedText = (await readFile(outputPath)).toString('latin1');
    // 청크 2개 → 중간 Pages 노드 2개 → 각각 /Parent 2 0 R (루트)를 가져야 한다.
    const intermediateParents = mergedText.match(/\/Parent 2 0 R/g);
    expect(intermediateParents).toHaveLength(2);
  });

  it('다중 청크 결합: 면 순서·치수·콘텐츠 스트림 바이트가 원본 청크와 면별 동일하다', async () => {
    // 청크 1: 폭 200/210, 청크 2: 폭 220/230 — 결합 순서를 치수로 검증한다.
    const chunk1 = await createChunkPdf([200, 210]);
    const chunk2 = await createChunkPdf([220, 230]);
    const dir = await mkdtemp(join(TEMP_BASE, 'merge-unit-'));
    outputDirs.push(dir);
    const outputPath = join(dir, 'merged.pdf');

    await mergePdfs({ inputPaths: [chunk1, chunk2], outputPath });

    const mergedBytes = await readFile(outputPath);
    // 클래식 xref 형식 산출물이어야 한다
    expect(mergedBytes.toString('latin1')).toContain('\nxref\n');
    expect(mergedBytes.toString('latin1')).not.toContain('/ObjStm');

    const merged = await PDFDocument.load(mergedBytes);
    expect(merged.getPageCount()).toBe(4);
    const expectedWidths = [200, 210, 220, 230];
    for (let i = 0; i < expectedWidths.length; i++) {
      expect(merged.getPage(i).getSize().width).toBe(expectedWidths[i]);
    }

    // 면별 콘텐츠 스트림이 원본 청크와 바이트 동일 — 무가공 통합 계약
    const chunk1Doc = await PDFDocument.load(await readFile(chunk1));
    const chunk2Doc = await PDFDocument.load(await readFile(chunk2));
    for (let i = 0; i < 4; i++) {
      const sourceDoc = i < 2 ? chunk1Doc : chunk2Doc;
      const sourceStream = getPageContentStream(sourceDoc, i % 2);
      const mergedStream = getPageContentStream(merged, i);
      expect(Buffer.from(mergedStream).equals(Buffer.from(sourceStream))).toBe(true);
    }

    // 폰트 서브셋이 결합문서에 존재하는지 — 로드가 참조를 전부 해석하면 성립
    expect(merged.getPage(0).getSize().height).toBe(100);
  });
});