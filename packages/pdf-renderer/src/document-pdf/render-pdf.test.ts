import { readFileSync, writeFileSync } from 'node:fs';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';
import { afterAll, describe, expect, it } from 'vitest';
import { PDFDocument, PDFArray, PDFContentStream, PDFStream, type PDFPage } from 'pdf-lib';
import type { DocumentData } from 'layout-element/engine';
import { extractPostData } from './extract-post-data.js';
import { renderPdf } from './render-pdf.js';
import { MM_TO_PT } from './print-marks.js';
import { mergePdfs } from './merge-pdfs.js';
import { overlayImageOnPdf } from './overlay-image.js';
import type { FontEntry } from './types.js';

const execFileAsync = promisify(execFile);

const __dirname = dirname(fileURLToPath(import.meta.url));

/** 임시 출력 루트. */
const TEMP_BASE = tmpdir();

const FONT_TTF_PATH = resolve(
  __dirname,
  '../../../../packages/layout-element/examples/fonts/KMIBMyoungjo.ttf',
);

const FONT_FAMILY = 'Myoungjo';
const PAGE_WIDTH_MM = 257;
const PAGE_HEIGHT_MM = 370;
const PAGE_COUNT = 3;
/** 각 면을 식별 가능하게 하는 고유 접미사 — 병합 순서·내용 검증용. */
const PAGE_TEXT_BASE = '가나다라마바사아자차카타파하'.repeat(10);

const PAGE_PARAGRAPH_STYLE = { lineGap: 1.2 };
const PAGE_TEXT_STYLE = { fontSize: 4, fontFamily: FONT_FAMILY };

const FONT_ENTRY: FontEntry = {
  family: FONT_FAMILY,
  base64Data: readFileSync(FONT_TTF_PATH).toString('base64'),
};

const outputDirs: string[] = [];

afterAll(async () => {
  await Promise.all(outputDirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

/**
 * 면마다 고유한 텍스트 접미사를 가진 PAGE_COUNT면 문서를 만든다.
 * 접미사가 면별로 달라 결합 결과의 순서·내용을 콘텐츠 스트림으로 검증할 수 있다.
 *
 * @returns PAGE_COUNT면 DocumentData
 */
const buildMultiPageDocument = (): DocumentData => ({
  width: PAGE_WIDTH_MM,
  height: PAGE_HEIGHT_MM,
  columns: 6,
  gap: 3,
  paragraphStyle: PAGE_PARAGRAPH_STYLE,
  textStyle: PAGE_TEXT_STYLE,
  pages: Array.from({ length: PAGE_COUNT }, (_, index) => ({
    width: PAGE_WIDTH_MM,
    height: PAGE_HEIGHT_MM,
    columns: 6,
    gap: 3,
    paragraphStyle: PAGE_PARAGRAPH_STYLE,
    textStyle: PAGE_TEXT_STYLE,
    children: [{
      type: 'frame',
      id: `frame-${index}`,
      position: 'absolute',
      left: 10,
      top: 10,
      width: 237,
      height: 50,
      zIndex: 1,
      children: {
        id: `para-${index}`,
        type: 'text-frame',
        content: PAGE_TEXT_BASE + String(index + 1).repeat(20),
        column: 2,
        gap: 3,
        paragraphStyle: {},
        textStyle: {},
      },
    }],
  })),
});

/**
 * 문서를 추출·렌더링하고 최종 PDF 경로를 반환한다.
 *
 * @param doc - 렌더링할 DocumentData
 * @param chunkPages - 청크 크기 (생략 시 renderPdf 기본값)
 * @returns 최종 PDF 파일 경로
 * @throws 추출·렌더링 실패 시 그대로 전파된다
 */
const renderDocument = async (doc: DocumentData, chunkPages?: number): Promise<string> => {
  const outputDir = await mkdtemp(join(TEMP_BASE, 'render-test-'));
  outputDirs.push(outputDir);

  const { pages } = await extractPostData({
    documentData: doc,
    fonts: [FONT_ENTRY],
    colorSet: {},
  });
  const result = await renderPdf({
    pages,
    fonts: [FONT_ENTRY],
    realImages: new Map(),
    outputDir,
    ...(chunkPages !== undefined && { chunkPages }),
  });
  return result.finalPdfPath;
};

/**
 * PDF 파일을 로드해 면 수·치수를 검증한다.
 *
 * @param pdfPath - 검증할 PDF 경로
 * @returns 로드된 PDFDocument
 * @throws 면 수·치수 불일치 시 assertion 실패
 */
const loadAndAssertPages = async (pdfPath: string): Promise<PDFDocument> => {
  const bytes = await readFile(pdfPath);
  const loaded = await PDFDocument.load(bytes);
  expect(loaded.getPageCount()).toBe(PAGE_COUNT);
  for (let index = 0; index < PAGE_COUNT; index++) {
    const size = loaded.getPage(index).getSize();
    expect(Math.abs(size.width - PAGE_WIDTH_MM * MM_TO_PT)).toBeLessThan(0.5);
    expect(Math.abs(size.height - PAGE_HEIGHT_MM * MM_TO_PT)).toBeLessThan(0.5);
  }
  return loaded;
};

/**
 * gs txtwrite로 PDF에서 텍스트를 추출한다 (공백 정규화 — 렌더 좌표와 무관한
 * 글자 스트림 비교용). **테스트 오라클 전용** — pdf-gen의 gs 하드 의존
 * (contone/TIFF 변환)은 변함없으며, PDF 병합 파이프라인은 gs를 쓰지 않는다.
 *
 * @param pdfPath - 텍스트를 추출할 PDF 경로
 * @returns 공백이 제거된 텍스트 스트림
 * @throws gs 실행 실패 시 그대로 전파된다
 */
const GS_TEST_TIMEOUT_MS = 60_000;
const GS_TEST_MAX_BUFFER_BYTES = 16 * 1024 * 1024;

const extractTextViaGhostscript = async (pdfPath: string): Promise<string> => {
  const txtPath = `${pdfPath}.txt`;
  try {
    await execFileAsync(
      'gs',
      ['-q', '-dSAFER', '-dBATCH', '-dNOPAUSE', '-sDEVICE=txtwrite', '-o', txtPath, pdfPath],
      { timeout: GS_TEST_TIMEOUT_MS, maxBuffer: GS_TEST_MAX_BUFFER_BYTES },
    );
    const text = await readFile(txtPath, 'utf-8');
    return text.replace(/\s+/g, '');
  } finally {
    await rm(txtPath, { force: true });
  }
};

const decodeRawContent = (raw: Uint8Array): string => {
  try {
    return Buffer.from(inflateSync(raw)).toString('utf8');
  } catch {
    return Buffer.from(raw).toString('utf8');
  }
};

const readContentTokens = (page: PDFPage): string[] => {
  const contents = page.node.Contents();
  if (!contents) return [];
  const streams: PDFStream[] = [];
  if (contents instanceof PDFArray) {
    for (let i = 0; i < contents.size(); i += 1) {
      const el = contents.lookup(i);
      if (el instanceof PDFStream) streams.push(el);
    }
  } else if (contents instanceof PDFStream) {
    streams.push(contents);
  }
  return streams
    .flatMap((s) => {
      const text = s instanceof PDFContentStream
        ? s.getContentsString()
        : decodeRawContent(s.getContents());
      return text.split(/\s+/);
    })
    .filter(Boolean);
};

const PIXEL_PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

const buildRoundedFrameDocument = (rotation?: number): DocumentData => ({
  width: PAGE_WIDTH_MM,
  height: PAGE_HEIGHT_MM,
  columns: 6,
  gap: 3,
  paragraphStyle: PAGE_PARAGRAPH_STYLE,
  textStyle: PAGE_TEXT_STYLE,
  pages: [{
    width: PAGE_WIDTH_MM,
    height: PAGE_HEIGHT_MM,
    columns: 6,
    gap: 3,
    paragraphStyle: PAGE_PARAGRAPH_STYLE,
    textStyle: PAGE_TEXT_STYLE,
    children: [{
      type: 'frame',
      id: 'rounded-frame',
      position: 'absolute',
      left: 10,
      top: 10,
      width: 120,
      height: 60,
      zIndex: 1,
      borderColor: 'black',
      borderTopWidth: 1,
      borderRightWidth: 1,
      borderBottomWidth: 1,
      borderLeftWidth: 1,
      borderRadius: 10,
      ...(rotation !== undefined && { rotation }),
    }],
  }],
});

describe('renderPdf — 청크 렌더링 + 순수 Node xref 결합', () => {
  it('단일 청크: 기존과 동일한 통합 PDF로 저장된다 (면 수·치수)', async () => {
    const finalPdfPath = await renderDocument(buildMultiPageDocument());
    await loadAndAssertPages(finalPdfPath);
  });

  it('다중 청크: xref 결합으로 동일 면 수·치수의 단일 PDF가 되고 청크 파일은 정리된다', async () => {
    const doc = buildMultiPageDocument();
    const outputDir = await mkdtemp(join(TEMP_BASE, 'render-test-'));
    outputDirs.push(outputDir);

    const { pages } = await extractPostData({
      documentData: doc,
      fonts: [FONT_ENTRY],
      colorSet: {},
    });
    const result = await renderPdf({
      pages,
      fonts: [FONT_ENTRY],
      realImages: new Map(),
      outputDir,
      chunkPages: 2, // 3면 → 청크 [2, 1] → 결합 필요
    });

    await loadAndAssertPages(result.finalPdfPath);

    // 결합 후 청크 임시 파일(step4-chunk-<uuid>-<n>.pdf)이 정리됐는지 확인
    const entries = await readdir(outputDir);
    const leftoverChunks = entries.filter((name) => /^step4-chunk-.*\.pdf$/.test(name));
    expect(leftoverChunks).toEqual([]);
  });

  it('병합 무결성: 결합 산출물의 추출 텍스트가 단일 청크 산출물과 완전히 동일하다', async () => {
    const singlePdfPath = await renderDocument(buildMultiPageDocument());
    const mergedPdfPath = await renderDocument(buildMultiPageDocument(), 2);

    const singleText = await extractTextViaGhostscript(singlePdfPath);
    const mergedText = await extractTextViaGhostscript(mergedPdfPath);

    // 청크별 폰트 서브셋은 면 분배에 따라 글리프 CID가 달라질 수 있지만,
    // 순수 Node xref 결합은 청크의 ToUnicode CMap을 스트림 그대로 보존하므로
    // 추출 텍스트까지 완전 일치해야 한다 — gs 재조판과의 결정적 차이.
    // (결합기가 청크 스트림을 바이트 무가공 복사한다는 것 자체는
    // merge-pdfs.test.ts가 청크 대비 면별 바이트 동일로 증명한다.)
    expect(mergedText).toBe(singleText);
    expect(singleText).toContain('1'.repeat(20));
    expect(singleText).toContain('3'.repeat(20));
  });

  it('mergePdfs: 입력이 없으면 즉시 throw한다', async () => {
    const outputDir = await mkdtemp(join(TEMP_BASE, 'render-test-'));
    outputDirs.push(outputDir);

    await expect(
      mergePdfs({ inputPaths: [], outputPath: join(outputDir, 'x.pdf') }),
    ).rejects.toThrow('at least one input PDF');
  });

  it('둥근 모서리 프레임: 렌더된 PDF에 Cubic Bézier(c) 연산자가 포함된다', async () => {
    const finalPdfPath = await renderDocument(buildRoundedFrameDocument());
    const loaded = await PDFDocument.load(await readFile(finalPdfPath));
    const tokens = readContentTokens(loaded.getPage(0));
    expect(tokens).toContain('c');
  });

  it('둥근 모서리 이미지 클리핑: clip(W)+endPath(n) 연산자가 포함된다', async () => {
    const dir = await mkdtemp(join(TEMP_BASE, 'render-test-'));
    outputDirs.push(dir);
    const pngPath = join(dir, 'pixel.png');
    writeFileSync(pngPath, Buffer.from(PIXEL_PNG_BASE64, 'base64'));

    const doc = await PDFDocument.create();
    const page = doc.addPage([200, 200]);
    await overlayImageOnPdf({
      mainPdfDoc: doc,
      targetPage: page,
      imagePath: pngPath,
      rect: { x: 10, y: 10, width: 50, height: 30 },
      image: { x: 0, y: 0, width: 50, height: 30 },
      clipBorderRadius: { tl: 5, tr: 5, br: 5, bl: 5 },
      skipPathExtraction: true,
    });
    const tokens = readContentTokens(page);
    expect(tokens).toContain('W');
    expect(tokens).toContain('n');
  });

  it('회전된 둥근 모서리 이미지 클리핑: clip(W)+endPath(n) 연산자가 포함된다', async () => {
    const dir = await mkdtemp(join(TEMP_BASE, 'render-test-'));
    outputDirs.push(dir);
    const pngPath = join(dir, 'pixel.png');
    writeFileSync(pngPath, Buffer.from(PIXEL_PNG_BASE64, 'base64'));

    const doc = await PDFDocument.create();
    const page = doc.addPage([200, 200]);
    await overlayImageOnPdf({
      mainPdfDoc: doc,
      targetPage: page,
      imagePath: pngPath,
      rect: { x: 10, y: 10, width: 50, height: 30 },
      image: { x: 0, y: 0, width: 50, height: 30 },
      rotation: 45,
      clipBorderRadius: { tl: 5, tr: 5, br: 5, bl: 5 },
      skipPathExtraction: true,
    });
    const tokens = readContentTokens(page);
    const hasAdjacentClip = tokens.some((token, idx) => token === 'W' && tokens[idx + 1] === 'n');
    expect(hasAdjacentClip).toBe(true);
    expect(tokens).toContain('c');
    expect(tokens).toContain('cm');
  });

  it('회전된 둥근 모서리 프레임: 렌더된 PDF에 Cubic Bézier(c) 연산자가 포함된다', async () => {
    const finalPdfPath = await renderDocument(buildRoundedFrameDocument(30));
    const loaded = await PDFDocument.load(await readFile(finalPdfPath));
    const tokens = readContentTokens(loaded.getPage(0));
    expect(tokens.filter((token) => token === 'c').length).toBeGreaterThanOrEqual(4);
    expect(tokens).toContain('cm');
  });
});
