import { readFileSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';
import { afterAll, describe, expect, it } from 'vitest';
import { PDFArray, PDFDocument, PDFRawStream } from 'pdf-lib';
import type { DocumentData } from 'layout-element/engine';
import { extractPostData } from './extract-post-data.js';
import type { ExtractedSpreadRecord, PagePostData } from './extract-post-data.js';
import { renderPdf } from './render-pdf.js';
import type { FontEntry } from './types.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const FONT_TTF_PATH = resolve(
  __dirname,
  '../../../../packages/layout-element/examples/fonts/KMIBMyoungjo.ttf',
);
const FONT_FAMILY = 'Myoungjo';
const MM_TO_PT = 72 / 25.4;
const FONT_ENTRY: FontEntry = {
  family: FONT_FAMILY,
  base64Data: readFileSync(FONT_TTF_PATH).toString('base64'),
};

const outputDirs: string[] = [];
afterAll(async () => {
  await Promise.all(outputDirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

const makeOutputDir = async (): Promise<string> => {
  const dir = await mkdtemp(join('/tmp/opencode', 'bleed-spread-'));
  outputDirs.push(dir);
  return dir;
};

const PAGE_STYLE = {
  paragraphStyle: { lineGap: 1.2 },
  textStyle: { fontSize: 4, fontFamily: FONT_FAMILY },
};

/** 단일 bleed 면 문서 (pages 모드 기본). */
const buildBleedPageDocument = (bleed: { bleedLeft?: number; bleedTop?: number; bleedRight?: number; bleedBottom?: number }): DocumentData => ({
  width: 257,
  height: 370,
  columns: 6,
  gap: 3,
  ...PAGE_STYLE,
  pages: [{
    width: 257, height: 370, columns: 6, gap: 3,
    ...PAGE_STYLE,
    ...bleed,
    children: [{
      type: 'frame', id: 'f1', position: 'absolute', left: 10, top: 10, width: 100, height: 40, zIndex: 1,
      children: { type: 'text-frame', id: 't1', content: '본문' },
    }],
  }],
});

/** 2면 스프레드 + 걸침 프레임 문서 (spreads 모드). */
const buildSpreadDocument = (): DocumentData => ({
  width: 190, height: 260, columns: 6, gap: 3,
  slotMode: 'positional', spreadPages: 2,
  outputMode: 'spreads',
  ...PAGE_STYLE,
  pages: [
    {
      width: 190, height: 260, columns: 6, gap: 3,
      ...PAGE_STYLE,
      bleedLeft: 3, bleedTop: 3, bleedBottom: 3,
      children: [{
        type: 'frame', id: 'span', position: 'absolute', left: 40, top: 20, width: 300, height: 60, zIndex: 5,
        crossPage: { direction: 'next', destCount: 1, destWidthMm: 60 },
        children: { type: 'text-frame', id: 'span-text', content: '걸침' },
      }],
    },
    {
      width: 190, height: 260, columns: 6, gap: 3,
      ...PAGE_STYLE,
      bleedRight: 3, bleedTop: 3, bleedBottom: 3,
      children: [{
        type: 'frame', id: 'neighbor', position: 'absolute', left: 0, top: 20, width: 100, height: 60, zIndex: 9,
        children: { type: 'text-frame', id: 'neighbor-text', content: '고-z 이웃' },
      }],
    },
  ],
});

const renderToPdfPath = async (doc: DocumentData): Promise<string> => {
  const outputDir = await makeOutputDir();
  const { pages } = await extractPostData({ documentData: doc, fonts: [FONT_ENTRY], colorSet: {} });
  const result = await renderPdf({ pages, fonts: [FONT_ENTRY], realImages: new Map(), outputDir });
  return result.finalPdfPath;
};

const collectSpreadRecords = async (doc: DocumentData): Promise<ExtractedSpreadRecord[]> => {
  const { pages } = await extractPostData({ documentData: doc, fonts: [FONT_ENTRY], colorSet: {} });
  const records: ExtractedSpreadRecord[] = [];
  for await (const page of pages) {
    if ('kind' in page) records.push(page);
  }
  return records;
};

/**
 * PDF 면의 원시 콘텐츠 스트림을 디코드해 문자열로 반환한다 (Flate 우선, 실패 시 원본).
 *
 * pdf-lib가 저장한 콘텐츠 스트림은 FlateDecode로 압축되어 있어 `inflateSync`로
 * 풀어야 draw 연산자(`cm` 등)를 판독할 수 있다.
 *
 * @param pdfDoc - 로드된 PDFDocument
 * @param pageIndex - 면 인덱스
 * @returns 디코드된 콘텐츠 스트림 문자열
 */
const decodePageContent = (pdfDoc: PDFDocument, pageIndex: number): string => {
  const contents = pdfDoc.getPage(pageIndex).node.Contents();
  if (contents === undefined) return '';
  const streams: Uint8Array[] = [];
  if (contents instanceof PDFRawStream) {
    streams.push(contents.contents);
  } else if (contents instanceof PDFArray) {
    for (let i = 0; i < contents.size(); i++) {
      const part = contents.lookup(i);
      if (part instanceof PDFRawStream) streams.push(part.contents);
    }
  }
  const raw = Buffer.concat(streams);
  try {
    return inflateSync(raw).toString('latin1');
  } catch {
    return raw.toString('latin1');
  }
};

/**
 * 콘텐츠 스트림에서 순수 평행이동 `cm` 연산자(`1 0 0 1 x y cm`)의 (x, y)를 수집한다.
 *
 * @param content - 디코드된 콘텐츠 스트림
 * @returns 평행이동 벡터 목록
 */
const collectTranslateMatrices = (content: string): Array<{ x: number; y: number }> => {
  const tokens = content.split(/\s+/).filter((t) => t.length > 0);
  const out: Array<{ x: number; y: number }> = [];
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i] !== 'cm' || i < 6) continue;
    const nums = tokens.slice(i - 6, i).map(Number);
    const a = nums[0];
    const b = nums[1];
    const c = nums[2];
    const d = nums[3];
    const e = nums[4];
    const f = nums[5];
    if (a === undefined || b === undefined || c === undefined || d === undefined || e === undefined || f === undefined) continue;
    if (Math.abs(a - 1) < 1e-6 && Math.abs(b) < 1e-6 && Math.abs(c) < 1e-6 && Math.abs(d - 1) < 1e-6) {
      out.push({ x: e, y: f });
    }
  }
  return out;
};

/** 2면 스프레드 행 + 걸침 프레임 문서 (pages 모드 — outputMode 미지정, S4/S5). */
const buildSpanPagesDocument = (bleedInternal: number): DocumentData => ({
  width: 190, height: 260, columns: 6, gap: 3,
  slotMode: 'positional', spreadPages: 2,
  ...PAGE_STYLE,
  pages: [
    {
      width: 190, height: 260, columns: 6, gap: 3,
      ...PAGE_STYLE,
      ...(bleedInternal > 0 ? { bleedRight: bleedInternal } : {}),
      children: [{
        type: 'frame', id: 'span', position: 'absolute', left: 40, top: 20, width: 300, height: 60, zIndex: 5,
        crossPage: { direction: 'next', destCount: 1, destWidthMm: 60 },
        children: { type: 'text-frame', id: 'span-text', content: '걸침' },
      }],
    },
    {
      width: 190, height: 260, columns: 6, gap: 3,
      ...PAGE_STYLE,
      ...(bleedInternal > 0 ? { bleedLeft: bleedInternal } : {}),
      children: [],
    },
  ],
});

describe('bleed & spread 출력', () => {
  it('S3 — pages 모드 bleed 4면 PDF 박스 규격 (MediaBox=trim+bleed, TrimBox, BleedBox)', async () => {
    const pdfPath = await renderToPdfPath(buildBleedPageDocument({ bleedLeft: 3, bleedTop: 3, bleedRight: 4, bleedBottom: 5 }));
    const pdfDoc = await PDFDocument.load(await readFile(pdfPath));
    const page = pdfDoc.getPages()[0]!;

    const media = page.getMediaBox();
    const bleedBox = page.getBleedBox();
    const trim = page.getTrimBox();

    expect(media.width).toBeCloseTo((257 + 3 + 4) * MM_TO_PT, 3);
    expect(media.height).toBeCloseTo((370 + 3 + 5) * MM_TO_PT, 3);
    // BleedBox = MediaBox (마크 도입 시에만 분리)
    expect(bleedBox.x).toBe(0);
    expect(bleedBox.y).toBe(0);
    expect(bleedBox.width).toBeCloseTo(media.width, 3);
    expect(bleedBox.height).toBeCloseTo(media.height, 3);
    // TrimBox = trim — 좌하단 (bL, bB), 크기 (W, H)
    expect(trim.x).toBeCloseTo(3 * MM_TO_PT, 3);
    expect(trim.y).toBeCloseTo(5 * MM_TO_PT, 3);
    expect(trim.width).toBeCloseTo(257 * MM_TO_PT, 3);
    expect(trim.height).toBeCloseTo(370 * MM_TO_PT, 3);

    // 콘텐츠가 (bL, bT)만큼 이동해 그려졌는지 콘텐츠 스트림의 `cm` 연산자로 판독.
    // 메인 아이템은 `translate(bL, -bT)`(PDF y-up → y는 -bT)로 1회 평행이동된다.
    const translates = collectTranslateMatrices(decodePageContent(pdfDoc, 0));
    const hasBleedOffset = translates.some((t) =>
      Math.abs(t.x - 3 * MM_TO_PT) < 0.01 && Math.abs(t.y - (-3) * MM_TO_PT) < 0.01,
    );
    expect(hasBleedOffset).toBe(true);
  });

  it('T8 — bleed 없는 pages 모드는 박스 메타를 추가하지 않는다 (MediaBox=trim)', async () => {
    const pdfPath = await renderToPdfPath(buildBleedPageDocument({}));
    const pdfDoc = await PDFDocument.load(await readFile(pdfPath));
    const page = pdfDoc.getPages()[0]!;
    const media = page.getMediaBox();
    expect(media.width).toBeCloseTo(257 * MM_TO_PT, 3);
    expect(media.height).toBeCloseTo(370 * MM_TO_PT, 3);
  });

  it('S6 — spreads 모드: 행 1개 = PDF 페이지 1개, 내부 bleed 클램프, 스니펫 1회', async () => {
    const records = await collectSpreadRecords(buildSpreadDocument());
    expect(records).toHaveLength(1);
    const spread = records[0]!;

    // 행 trim 폭 = 190+190, 높이 = 260
    expect(spread.widthMm).toBeCloseTo(380, 3);
    expect(spread.heightMm).toBeCloseTo(260, 3);
    // 행 바깥 bleed: 좌=첫 페이지 left(3), 우=끝 페이지 right(3), 상/하=max(3)
    expect(spread.bleedMm).toEqual({ left: 3, top: 3, right: 3, bottom: 3 });
    // 내부 경계(인접)는 0 클램프 — 첫 페이지 right, 둘째 페이지 left
    expect(spread.pages[0]!.bleedMm.right).toBe(0);
    expect(spread.pages[1]!.bleedMm.left).toBe(0);
    // 스니펫은 소유 면 복사본 1개만
    expect(spread.crossPageSnippets).toHaveLength(1);

    // PDF 페이지 수 = 행 수 (1)
    const pdfPath = await renderToPdfPath(buildSpreadDocument());
    const pdfDoc = await PDFDocument.load(await readFile(pdfPath));
    expect(pdfDoc.getPageCount()).toBe(1);
  });

  it('S6/S7 — spreads 내부 무클립 + z 병합: 고-z 이웃이 스팬 위에 그려진다', async () => {
    const pdfPath = await renderToPdfPath(buildSpreadDocument());
    const pdfDoc = await PDFDocument.load(await readFile(pdfPath));
    const translates = collectTranslateMatrices(decodePageContent(pdfDoc, 0));

    // 스팬 스니펫(xOffsetMm=0) → translate(3*MM_TO_PT, -3*MM_TO_PT),
    // 고-z 이웃(originXMm=190) → translate(193*MM_TO_PT, -3*MM_TO_PT).
    const spanAt = (t: { x: number; y: number }): boolean =>
      Math.abs(t.x - 3 * MM_TO_PT) < 0.01 && Math.abs(t.y - (-3) * MM_TO_PT) < 0.01;
    const neighborAt = (t: { x: number; y: number }): boolean =>
      Math.abs(t.x - 193 * MM_TO_PT) < 0.01 && Math.abs(t.y - (-3) * MM_TO_PT) < 0.01;

    // S6(1회 배치): 스팬 translate가 정확히 3회(배경·이미지·테두리/텍스트 3패스 ×
    // 소유 면 복사본 1개)만 등장 — 6회면 스니펫 중복 배치.
    expect(translates.filter(spanAt)).toHaveLength(3);

    // S7(z 순서): 스팬 renderZIndex(6) < 이웃 renderZIndex(10) → 스팬 translate가
    // 이웃 translate보다 먼저 등장한다.
    const spanFirst = translates.findIndex(spanAt);
    const neighborFirst = translates.findIndex(neighborAt);
    expect(spanFirst).toBeGreaterThanOrEqual(0);
    expect(neighborFirst).toBeGreaterThanOrEqual(0);
    expect(spanFirst).toBeLessThan(neighborFirst);
  });

  it('S6/S7 — spreads 모드 박스 규격 (MediaBox=행 trim+바깥 bleed, TrimBox=행 trim)', async () => {
    const pdfPath = await renderToPdfPath(buildSpreadDocument());
    const pdfDoc = await PDFDocument.load(await readFile(pdfPath));
    const page = pdfDoc.getPages()[0]!;

    const media = page.getMediaBox();
    const bleedBox = page.getBleedBox();
    const trim = page.getTrimBox();

    // 행 trim = 380×260, 바깥 bleed = 좌3/우3/상3/하3.
    expect(media.width).toBeCloseTo((380 + 3 + 3) * MM_TO_PT, 3);
    expect(media.height).toBeCloseTo((260 + 3 + 3) * MM_TO_PT, 3);
    expect(bleedBox.x).toBe(0);
    expect(bleedBox.y).toBe(0);
    expect(bleedBox.width).toBeCloseTo(media.width, 3);
    expect(bleedBox.height).toBeCloseTo(media.height, 3);
    expect(trim.x).toBeCloseTo(3 * MM_TO_PT, 3);
    expect(trim.y).toBeCloseTo(3 * MM_TO_PT, 3);
    expect(trim.width).toBeCloseTo(380 * MM_TO_PT, 3);
    expect(trim.height).toBeCloseTo(260 * MM_TO_PT, 3);

    // 내부 경계는 자르지 않는다 — 행 콘텐츠에 클립(`W`) 연산자가 없어야 한다 (T6).
    const content = decodePageContent(pdfDoc, 0);
    expect(content).not.toContain(' W ');
  });

  it('S4 — 걸침 프레임 pages 모드(내부 bleed 0): 스니펫이 trim 경계에서 연속 분할된다', async () => {
    const { pages } = await extractPostData({
      documentData: buildSpanPagesDocument(0),
      fonts: [FONT_ENTRY],
      colorSet: {},
    });
    const collected: PagePostData[] = [];
    for await (const page of pages) {
      if (!('kind' in page)) collected.push(page);
    }

    expect(collected).toHaveLength(2);
    // 내부 bleed 0 → 두 면 모두 bleed 없음.
    expect(collected[0]!.bleedMm).toEqual({ left: 0, top: 0, right: 0, bottom: 0 });
    expect(collected[1]!.bleedMm).toEqual({ left: 0, top: 0, right: 0, bottom: 0 });

    // 소유 면(0) 스니펫 delta = 0, 건넌 면(1) 스니펫 delta = -소유면 폭 → 연속.
    const ownerSnippet = collected[0]!.crossPageSnippets?.find((s) => s.frameId === 'span');
    const targetSnippet = collected[1]!.crossPageSnippets?.find((s) => s.frameId === 'span');
    expect(ownerSnippet).toBeDefined();
    expect(targetSnippet).toBeDefined();
    expect(ownerSnippet!.deltaXMm).toBeCloseTo(0, 3);
    expect(targetSnippet!.deltaXMm).toBeCloseTo(-190, 3);

    // 렌더 결과: PDF 페이지 2개 (면 2개), 각각 trim 크기 박스.
    const pdfPath = await renderToPdfPath(buildSpanPagesDocument(0));
    const pdfDoc = await PDFDocument.load(await readFile(pdfPath));
    expect(pdfDoc.getPageCount()).toBe(2);
    expect(pdfDoc.getPage(0).getMediaBox().width).toBeCloseTo(190 * MM_TO_PT, 3);
    expect(pdfDoc.getPage(1).getMediaBox().width).toBeCloseTo(190 * MM_TO_PT, 3);
  });

  it('S5 — 제본 겹침: 내부 bleed 3mm 양측 → 두 면 PDF가 거터로 확장해 합집합에 빈틈 없음', async () => {
    const { pages } = await extractPostData({
      documentData: buildSpanPagesDocument(3),
      fonts: [FONT_ENTRY],
      colorSet: {},
    });
    const collected: PagePostData[] = [];
    for await (const page of pages) {
      if (!('kind' in page)) collected.push(page);
    }

    expect(collected).toHaveLength(2);
    // 면 0 우측 bleed, 면 1 좌측 bleed가 거터로 확장 (겹침 허용 — 제본이 은폐).
    expect(collected[0]!.bleedMm.right).toBe(3);
    expect(collected[1]!.bleedMm.left).toBe(3);

    const pdfPath = await renderToPdfPath(buildSpanPagesDocument(3));
    const pdfDoc = await PDFDocument.load(await readFile(pdfPath));
    // 각 면의 박스 폭 = trim(190) + 내부 bleed(3) + 바깥 bleed(0).
    expect(pdfDoc.getPage(0).getMediaBox().width).toBeCloseTo((190 + 3) * MM_TO_PT, 3);
    expect(pdfDoc.getPage(1).getMediaBox().width).toBeCloseTo((190 + 3) * MM_TO_PT, 3);
  });
});
