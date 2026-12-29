import { readFileSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';
import { afterAll, describe, expect, it } from 'vitest';
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFRawStream } from 'pdf-lib';
import { createPdfColorSpaceRegistry } from '@publix/imaging';
import type { DocumentData } from 'layout-element/engine';
import { extractPostData } from './extract-post-data.js';
import { renderPdf } from './render-pdf.js';
import {
  PRINT_MARK_MARGIN_PT,
  PRINT_MARK_OFFSET_PT,
  PRINT_MARK_LENGTH_PT,
  drawPrintMarks,
  type PrintMarksOptions,
} from './print-marks.js';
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
  const dir = await mkdtemp(join('/tmp', 'print-marks-'));
  outputDirs.push(dir);
  return dir;
};

const PAGE_STYLE = {
  paragraphStyle: { lineGap: 1.2 },
  textStyle: { fontSize: 4, fontFamily: FONT_FAMILY },
};

const buildPageDoc = (
  bleed: { bleedLeft?: number; bleedTop?: number; bleedRight?: number; bleedBottom?: number } = {},
): DocumentData => ({
  width: 257,
  height: 370,
  columns: 6,
  gap: 3,
  ...PAGE_STYLE,
  pages: [{
    width: 257,
    height: 370,
    columns: 6,
    gap: 3,
    ...PAGE_STYLE,
    ...bleed,
    children: [{
      type: 'frame',
      id: 'f1',
      position: 'absolute',
      left: 10,
      top: 10,
      width: 100,
      height: 40,
      zIndex: 1,
      children: { type: 'text-frame', id: 't1', content: '본문' },
    }],
  }],
});

const buildSpreadDoc = (): DocumentData => ({
  width: 190,
  height: 260,
  columns: 6,
  gap: 3,
  slotMode: 'positional',
  spreadPages: 2,
  outputMode: 'spreads',
  ...PAGE_STYLE,
  pages: [
    {
      width: 190,
      height: 260,
      columns: 6,
      gap: 3,
      ...PAGE_STYLE,
      bleedLeft: 3,
      bleedTop: 3,
      bleedBottom: 3,
      children: [{
        type: 'frame',
        id: 'p1-f',
        position: 'absolute',
        left: 10,
        top: 10,
        width: 80,
        height: 30,
        zIndex: 1,
        children: { type: 'text-frame', id: 'p1-t', content: '좌면' },
      }],
    },
    {
      width: 190,
      height: 260,
      columns: 6,
      gap: 3,
      ...PAGE_STYLE,
      bleedRight: 3,
      bleedTop: 3,
      bleedBottom: 3,
      children: [{
        type: 'frame',
        id: 'p2-f',
        position: 'absolute',
        left: 10,
        top: 10,
        width: 80,
        height: 30,
        zIndex: 1,
        children: { type: 'text-frame', id: 'p2-t', content: '우면' },
      }],
    },
  ],
});

const renderToPdf = async (doc: DocumentData, printMarks?: PrintMarksOptions): Promise<{ pdfDoc: PDFDocument; pdfPath: string }> => {
  const outputDir = await makeOutputDir();
  const { pages } = await extractPostData({ documentData: doc, fonts: [FONT_ENTRY], colorSet: {} });
  const result = await renderPdf({
    pages,
    fonts: [FONT_ENTRY],
    realImages: new Map(),
    outputDir,
    ...(printMarks !== undefined && { printMarks }),
  });
  const bytes = await readFile(result.finalPdfPath);
  const pdfDoc = await PDFDocument.load(bytes);
  return { pdfDoc, pdfPath: result.finalPdfPath };
};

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

type Segment = { x1: number; y1: number; x2: number; y2: number };

const extractRegistrationMarkSegments = (content: string): Segment[] => {
  const idx = content.indexOf('1 1 1 1 K');
  if (idx === -1) return [];
  const sub = content.slice(idx);
  const endIdx = sub.indexOf('S');
  const block = endIdx === -1 ? sub : sub.slice(0, endIdx);
  const tokens = block.split(/\s+/).filter((t) => t.length > 0);
  const segments: Segment[] = [];
  let curX = 0;
  let curY = 0;
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i] === 'm' && i >= 2) {
      curX = Number(tokens[i - 2]);
      curY = Number(tokens[i - 1]);
    } else if (tokens[i] === 'l' && i >= 2) {
      const x2 = Number(tokens[i - 2]);
      const y2 = Number(tokens[i - 1]);
      segments.push({ x1: curX, y1: curY, x2, y2 });
    }
  }
  return segments;
};

const collectTranslateMatrices = (content: string): Array<{ x: number; y: number }> => {
  const tokens = content.split(/\s+/).filter((t) => t.length > 0);
  const out: Array<{ x: number; y: number }> = [];
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i] !== 'cm' || i < 6) continue;
    const nums = tokens.slice(i - 6, i).map(Number);
    const [a, b, c, d, e, f] = nums;
    if (
      a !== undefined && b !== undefined && c !== undefined && d !== undefined && e !== undefined && f !== undefined
      && Math.abs(a - 1) < 1e-6 && Math.abs(b) < 1e-6 && Math.abs(c) < 1e-6 && Math.abs(d - 1) < 1e-6
    ) {
      out.push({ x: e, y: f });
    }
  }
  return out;
};

describe('인쇄 재단선(Crop Marks) 및 도련선(Bleed Marks)', () => {
  it('PM-1 — printMarks 미지정과 모두 false는 콘텐츠 스트림 및 박스 메타데이터가 동일하다', async () => {
    for (const doc of [buildPageDoc(), buildPageDoc({ bleedLeft: 3, bleedTop: 3, bleedRight: 3, bleedBottom: 3 })]) {
      const { pdfDoc: omitted } = await renderToPdf(doc);
      const { pdfDoc: disabled } = await renderToPdf(doc, { cropMarks: false, bleedMarks: false });

      expect(disabled.getPage(0).getMediaBox()).toEqual(omitted.getPage(0).getMediaBox());
      expect(disabled.getPage(0).getBleedBox()).toEqual(omitted.getPage(0).getBleedBox());
      expect(disabled.getPage(0).getTrimBox()).toEqual(omitted.getPage(0).getTrimBox());

      const c1 = decodePageContent(omitted, 0);
      const c2 = decodePageContent(disabled, 0);
      expect(c2).toBe(c1);
      expect(c2).not.toContain('1 1 1 1 K');
      expect(c2).not.toContain('0.25 w');
    }
  });

  it('PM-2 — pages 모드 + bleed=0 + cropMarks=true: 박스 확장 및 8개 재단선 검증', async () => {
    const { pdfDoc } = await renderToPdf(buildPageDoc(), { cropMarks: true, bleedMarks: false });
    const page = pdfDoc.getPage(0);
    const trimW = 257 * MM_TO_PT;
    const trimH = 370 * MM_TO_PT;

    const media = page.getMediaBox();
    const bleed = page.getBleedBox();
    const trim = page.getTrimBox();

    expect(media.width).toBeCloseTo(trimW + 2 * PRINT_MARK_MARGIN_PT, 3);
    expect(media.height).toBeCloseTo(trimH + 2 * PRINT_MARK_MARGIN_PT, 3);
    expect(bleed.x).toBeCloseTo(PRINT_MARK_MARGIN_PT, 3);
    expect(bleed.y).toBeCloseTo(PRINT_MARK_MARGIN_PT, 3);
    expect(bleed.width).toBeCloseTo(trimW, 3);
    expect(bleed.height).toBeCloseTo(trimH, 3);
    expect(trim.x).toBeCloseTo(PRINT_MARK_MARGIN_PT, 3);
    expect(trim.y).toBeCloseTo(PRINT_MARK_MARGIN_PT, 3);
    expect(trim.width).toBeCloseTo(trimW, 3);
    expect(trim.height).toBeCloseTo(trimH, 3);

    const content = decodePageContent(pdfDoc, 0);
    expect(content).toContain('0.25 w');
    expect(content).toContain('1 1 1 1 K');

    const segs = extractRegistrationMarkSegments(content);
    expect(segs).toHaveLength(8);

    const leftOuter = PRINT_MARK_MARGIN_PT - PRINT_MARK_OFFSET_PT - PRINT_MARK_LENGTH_PT;
    const leftInner = PRINT_MARK_MARGIN_PT - PRINT_MARK_OFFSET_PT;
    const rightInner = PRINT_MARK_MARGIN_PT + trimW + PRINT_MARK_OFFSET_PT;
    const rightOuter = rightInner + PRINT_MARK_LENGTH_PT;

    const horiz = segs.filter((s) => Math.abs(s.y1 - s.y2) < 1e-4);
    const vert = segs.filter((s) => Math.abs(s.x1 - s.x2) < 1e-4);
    expect(horiz).toHaveLength(4);
    expect(vert).toHaveLength(4);
    expect(horiz.some((s) => Math.abs(s.x1 - leftOuter) < 1e-3 && Math.abs(s.x2 - leftInner) < 1e-3)).toBe(true);
    expect(horiz.some((s) => Math.abs(s.x1 - rightInner) < 1e-3 && Math.abs(s.x2 - rightOuter) < 1e-3)).toBe(true);
  });

  it('PM-3 — pages 모드 + 비대칭 bleed + cropMarks=true: 박스·평행이동·TrimBox 정렬 검증', async () => {
    const doc = buildPageDoc({ bleedLeft: 3, bleedTop: 3, bleedRight: 4, bleedBottom: 5 });
    const { pdfDoc } = await renderToPdf(doc, { cropMarks: true, bleedMarks: false });
    const page = pdfDoc.getPage(0);

    const trimW = 257 * MM_TO_PT;
    const trimH = 370 * MM_TO_PT;
    const bleedBoxW = (257 + 3 + 4) * MM_TO_PT;
    const bleedBoxH = (370 + 3 + 5) * MM_TO_PT;

    expect(page.getMediaBox().width).toBeCloseTo(bleedBoxW + 2 * PRINT_MARK_MARGIN_PT, 3);
    expect(page.getMediaBox().height).toBeCloseTo(bleedBoxH + 2 * PRINT_MARK_MARGIN_PT, 3);
    expect(page.getBleedBox().x).toBeCloseTo(PRINT_MARK_MARGIN_PT, 3);
    expect(page.getBleedBox().y).toBeCloseTo(PRINT_MARK_MARGIN_PT, 3);
    expect(page.getBleedBox().width).toBeCloseTo(bleedBoxW, 3);
    expect(page.getBleedBox().height).toBeCloseTo(bleedBoxH, 3);

    const trimLeftX = PRINT_MARK_MARGIN_PT + 3 * MM_TO_PT;
    const trimBottomY = PRINT_MARK_MARGIN_PT + 5 * MM_TO_PT;
    expect(page.getTrimBox().x).toBeCloseTo(trimLeftX, 3);
    expect(page.getTrimBox().y).toBeCloseTo(trimBottomY, 3);
    expect(page.getTrimBox().width).toBeCloseTo(trimW, 3);
    expect(page.getTrimBox().height).toBeCloseTo(trimH, 3);

    const content = decodePageContent(pdfDoc, 0);
    const translates = collectTranslateMatrices(content);
    expect(
      translates.some(
        (t) =>
          Math.abs(t.x - (PRINT_MARK_MARGIN_PT + 3 * MM_TO_PT)) < 1e-3
          && Math.abs(t.y + (PRINT_MARK_MARGIN_PT + 3 * MM_TO_PT)) < 1e-3,
      ),
    ).toBe(true);

    const segs = extractRegistrationMarkSegments(content);
    expect(segs).toHaveLength(8);
    const vert = segs.filter((s) => Math.abs(s.x1 - s.x2) < 1e-4);
    expect(vert.filter((s) => Math.abs(s.x1 - trimLeftX) < 1e-3)).toHaveLength(2);
    expect(vert.filter((s) => Math.abs(s.x1 - (trimLeftX + trimW)) < 1e-3)).toHaveLength(2);
  });

  it('PM-4 — pages 모드 + bleed=3mm + bleedMarks=true 단독: BleedBox 기준 8개 도련선만 생성', async () => {
    const doc = buildPageDoc({ bleedLeft: 3, bleedTop: 3, bleedRight: 3, bleedBottom: 3 });
    const { pdfDoc } = await renderToPdf(doc, { cropMarks: false, bleedMarks: true });
    const content = decodePageContent(pdfDoc, 0);
    const segs = extractRegistrationMarkSegments(content);
    expect(segs).toHaveLength(8);

    const bleedBoxW = (257 + 6) * MM_TO_PT;
    const bleedBoxH = (370 + 6) * MM_TO_PT;
    const trimLeftX = PRINT_MARK_MARGIN_PT + 3 * MM_TO_PT;

    const vert = segs.filter((s) => Math.abs(s.x1 - s.x2) < 1e-4);
    const horiz = segs.filter((s) => Math.abs(s.y1 - s.y2) < 1e-4);
    expect(vert.filter((s) => Math.abs(s.x1 - PRINT_MARK_MARGIN_PT) < 1e-3)).toHaveLength(2);
    expect(vert.filter((s) => Math.abs(s.x1 - (PRINT_MARK_MARGIN_PT + bleedBoxW)) < 1e-3)).toHaveLength(2);
    expect(vert.some((s) => Math.abs(s.x1 - trimLeftX) < 1e-3)).toBe(false);
    expect(horiz.filter((s) => Math.abs(s.y1 - PRINT_MARK_MARGIN_PT) < 1e-3)).toHaveLength(2);
    expect(horiz.filter((s) => Math.abs(s.y1 - (PRINT_MARK_MARGIN_PT + bleedBoxH)) < 1e-3)).toHaveLength(2);
  });

  it('PM-5 — pages 모드 + bleed=3mm + cropMarks=true, bleedMarks=true: 16개 선분 분리 생성', async () => {
    const doc = buildPageDoc({ bleedLeft: 3, bleedTop: 3, bleedRight: 3, bleedBottom: 3 });
    const { pdfDoc } = await renderToPdf(doc, { cropMarks: true, bleedMarks: true });
    const segs = extractRegistrationMarkSegments(decodePageContent(pdfDoc, 0));
    expect(segs).toHaveLength(16);
  });

  it('PM-6 — 겹침 방지 및 bleed=0 변 도련선 생략 검증', async () => {
    // 케이스 A: bleed=0 전체 + bleedMarks=true 단독 → 여백 확장 및 마크 없음
    const { pdfDoc: docA } = await renderToPdf(buildPageDoc(), { cropMarks: false, bleedMarks: true });
    expect(docA.getPage(0).getMediaBox().width).toBeCloseTo(257 * MM_TO_PT, 3);
    expect(extractRegistrationMarkSegments(decodePageContent(docA, 0))).toHaveLength(0);

    // 케이스 B: bleed=0 전체 + 둘 다 true → 재단선 8개만 생성 (중복 없음)
    const { pdfDoc: docB } = await renderToPdf(buildPageDoc(), { cropMarks: true, bleedMarks: true });
    expect(extractRegistrationMarkSegments(decodePageContent(docB, 0))).toHaveLength(8);

    // 케이스 C: 좌측만 bleed=3mm + 둘 다 true → 재단선 8개 + 좌측 수직 도련선 2개 = 10개
    const { pdfDoc: docC } = await renderToPdf(
      buildPageDoc({ bleedLeft: 3 }),
      { cropMarks: true, bleedMarks: true },
    );
    expect(extractRegistrationMarkSegments(decodePageContent(docC, 0))).toHaveLength(10);
  });

  it('PM-7 — spreads 모드: 외곽 재단선 8 + 내부 경계 마크 2 + 도련선 8 = 총 18개 선분 검증', async () => {
    const { pdfDoc } = await renderToPdf(buildSpreadDoc(), { cropMarks: true, bleedMarks: true });
    const page = pdfDoc.getPage(0);

    const trimW = 380 * MM_TO_PT;
    const trimH = 260 * MM_TO_PT;
    const bleedBoxW = (380 + 3 + 3) * MM_TO_PT;
    const bleedBoxH = (260 + 3 + 3) * MM_TO_PT;

    expect(page.getMediaBox().width).toBeCloseTo(bleedBoxW + 2 * PRINT_MARK_MARGIN_PT, 3);
    expect(page.getMediaBox().height).toBeCloseTo(bleedBoxH + 2 * PRINT_MARK_MARGIN_PT, 3);
    expect(page.getBleedBox().x).toBeCloseTo(PRINT_MARK_MARGIN_PT, 3);
    expect(page.getBleedBox().y).toBeCloseTo(PRINT_MARK_MARGIN_PT, 3);
    expect(page.getTrimBox().x).toBeCloseTo(PRINT_MARK_MARGIN_PT + 3 * MM_TO_PT, 3);
    expect(page.getTrimBox().y).toBeCloseTo(PRINT_MARK_MARGIN_PT + 3 * MM_TO_PT, 3);
    expect(page.getTrimBox().width).toBeCloseTo(trimW, 3);
    expect(page.getTrimBox().height).toBeCloseTo(trimH, 3);

    const segs = extractRegistrationMarkSegments(decodePageContent(pdfDoc, 0));
    expect(segs).toHaveLength(18);

    const seamX = PRINT_MARK_MARGIN_PT + (3 + 190) * MM_TO_PT;
    const seamMarks = segs.filter((s) => Math.abs(s.x1 - s.x2) < 1e-4 && Math.abs(s.x1 - seamX) < 1e-3);
    expect(seamMarks).toHaveLength(2);
  });

  it('PM-8 — BleedBox 콘텐츠 클리핑이 마크 블록 이전에 적용·해제된다', async () => {
    const { pdfDoc } = await renderToPdf(buildPageDoc({ bleedLeft: 3, bleedTop: 3, bleedRight: 3, bleedBottom: 3 }), {
      cropMarks: true,
      bleedMarks: false,
    });
    const content = decodePageContent(pdfDoc, 0);
    const clipIdx = content.indexOf('24 24 m');
    const clipOpIdx = content.indexOf('W\nn', clipIdx);
    const markIdx = content.indexOf('1 1 1 1 K');
    expect(clipIdx).toBeGreaterThan(-1);
    expect(clipOpIdx).toBeGreaterThan(clipIdx);
    expect(markIdx).toBeGreaterThan(clipOpIdx);
  });
});


describe('drawPrintMarks — registration fallback registry profile', () => {
  it('PM-9 — fallback registration registry accepts pdfx1a and pdfx4 profiles', async () => {
    for (const profile of ['pdfx1a', 'pdfx4'] as const) {
      const pdfDoc = await PDFDocument.create();
      const page = pdfDoc.addPage([200, 200]);
      drawPrintMarks({
        page,
        widthMm: 50,
        heightMm: 50,
        bleedMm: { left: 0, top: 0, right: 0, bottom: 0 },
        markMarginPt: 10,
        cropMarks: true,
        bleedMarks: false,
        useRegistrationColorSpace: true,
        targetColorSpace: 'CMYK',
        profile,
      });
      const cs = page.node.Resources()?.lookup(PDFName.of('ColorSpace'), PDFDict);
      expect(cs).toBeInstanceOf(PDFDict);
      const entries = cs ? Array.from(cs.entries()) : [];
      expect(entries).toHaveLength(1);
      const sepRef = entries[0]?.[1];
      expect(sepRef).toBeDefined();
      const sepArray = pdfDoc.context.lookup(sepRef!, PDFArray);
      expect(sepArray.lookup(0, PDFName).decodeText()).toBe('Separation');
      expect(sepArray.lookup(1, PDFName).decodeText()).toBe('All');
    }
  });
});

describe('drawPrintMarks — document colorRegistry reuse (WU-10-11)', () => {
  it('PM-10 — reuses the passed document colorRegistry for /All registration without duplicate entries', async () => {
    const pdfDoc = await PDFDocument.create();
    const page = pdfDoc.addPage([200, 200]);
    const registry = createPdfColorSpaceRegistry(page, { profile: 'pdfx4' });
    const params = {
      page,
      widthMm: 50,
      heightMm: 50,
      bleedMm: { left: 0, top: 0, right: 0, bottom: 0 },
      markMarginPt: 10,
      cropMarks: true,
      bleedMarks: false,
      useRegistrationColorSpace: true,
      targetColorSpace: 'CMYK' as const,
      colorRegistry: registry,
    };
    drawPrintMarks(params);
    const csAfterFirst = page.node.Resources()?.lookup(PDFName.of('ColorSpace'), PDFDict);
    expect(csAfterFirst).toBeInstanceOf(PDFDict);
    const entriesAfterFirst = Array.from(csAfterFirst?.entries() ?? []);
    expect(entriesAfterFirst).toHaveLength(1);
    const firstRef = entriesAfterFirst[0]?.[1];
    expect(firstRef).toBeDefined();

    drawPrintMarks(params);
    const csAfterSecond = page.node.Resources()?.lookup(PDFName.of('ColorSpace'), PDFDict);
    const entriesAfterSecond = Array.from(csAfterSecond?.entries() ?? []);
    expect(entriesAfterSecond).toHaveLength(1);
    expect(entriesAfterSecond[0]?.[1]).toBe(firstRef);
  });
});
