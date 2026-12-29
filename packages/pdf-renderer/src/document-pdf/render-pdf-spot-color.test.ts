import { readFileSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { PDFArray, PDFBool, PDFDict, PDFDocument, PDFName, PDFNumber, PDFRef } from 'pdf-lib';
import type { BaseColorSwatch, MixedInkColorSwatch } from '@publix/core';
import type { DocumentData, FrameData, PrintColorSpec, PrintPostData, TableCellData, TableData, TextFrameData } from 'layout-element/engine';
import { generateDocumentPdf } from './generate-document-pdf.js';
import { renderPdf } from './render-pdf.js';
import { loadPdfx4OutputIntent } from './pdfx4/output-intent-presets.js';
import { validatePdfx4 } from './pdfx4/validate-pdfx4.js';
import { readPageContentText } from './__test__/stream-text.js';
import type { PdfResourceProvider } from '../adapters/book-data-source.adapter.js';
import type { FontEntry } from './types.js';
import type { Pdfx4Options } from './pdfx4/types.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const FONT_PATH = resolve(__dirname, '../../../../packages/layout-element/examples/fonts/KMIBMyoungjo.ttf');
const ICC_DIR = resolve(__dirname, '../../../../apps/cts/pdf-gen/icc');

const FONT_ENTRY: FontEntry = {
  family: 'Myoungjo',
  base64Data: readFileSync(FONT_PATH).toString('base64'),
};

const ZERO_BLEED = { left: 0, top: 0, right: 0, bottom: 0 };

const outputDirs: string[] = [];
afterAll(async () => {
  await Promise.all(outputDirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

const makeOutputDir = async (prefix: string): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  outputDirs.push(dir);
  return dir;
};

/** Enumerates every `/Separation` array in the document, returning its encoded spot name. */
const collectSeparationNames = (doc: PDFDocument): string[] => {
  const names: string[] = [];
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (obj instanceof PDFArray && obj.size() >= 2 && obj.lookup(0) === PDFName.of('Separation')) {
      const name = obj.lookup(1);
      if (name instanceof PDFName) names.push(name.decodeText());
    }
  }
  return names;
};

/** Returns the page-local `/Resources /ColorSpace` dictionary, or `undefined`. */
const pageColorSpaceDict = (doc: PDFDocument, pageIndex = 0): PDFDict | undefined =>
  doc.getPage(pageIndex).node.Resources()?.lookup(PDFName.of('ColorSpace'), PDFDict);

/** Returns the page-local `/Resources /ExtGState` dictionary, or `undefined`. */
const pageExtGStateDict = (doc: PDFDocument, pageIndex = 0): PDFDict | undefined =>
  doc.getPage(pageIndex).node.Resources()?.lookup(PDFName.of('ExtGState'), PDFDict);

const makeTextChar = (
  char: string,
  x: number,
  overrides: Partial<NonNullable<PrintPostData<TextFrameData>['chars']>[number]> = {},
) => ({
  char,
  fontFamily: 'Myoungjo',
  fontSize: 5,
  fontWeight: 400,
  fontStyle: 'normal' as const,
  widthRatio: 1,
  letterSpacing: 0,
  spaceRatio: 1,
  outline: 0,
  outlineColor: { c: 0, m: 0, y: 0, k: 255 },
  color: { c: 0, m: 0, y: 0, k: 255 },
  rect: { x, y: 15, width: 5, height: 5 },
  ...overrides,
});

describe('renderPdf — 별색(Spot Color) 원시 오퍼레이터 출력', () => {
  it('별색 텍스트 fill + outline이 cs/scn/CS/SCN와 /Separation 리소스로 방출되고 PDF/X-4 검증을 통과한다', async () => {
    const intent = await loadPdfx4OutputIntent({ presetId: 'fogra39', iccDir: ICC_DIR });
    const outputDir = await makeOutputDir('spot-text-');
    const spotA: PrintColorSpec = {
      kind: 'spot',
      spotName: 'SpotA',
      tint: 100,
      alternate: { model: 'cmyk', cmyk: { c: 0, m: 91, y: 76, k: 0 } },
    };
    const spotB: PrintColorSpec = {
      kind: 'spot',
      spotName: 'SpotB',
      tint: 60,
      alternate: { model: 'cmyk', cmyk: { c: 0, m: 20, y: 90, k: 5 } },
      overprint: true,
    };
    const postData: PrintPostData<TextFrameData>[] = [{
      rect: { x: 0, y: 0, width: 100, height: 50 },
      data: { type: 'text-frame', id: 'tf-spot' },
      chars: [
        makeTextChar('가', 10, {
          color: { c: 0, m: 91, y: 76, k: 0 },
          colorSpec: spotA,
          outline: 0.1,
          outlineColor: { c: 0, m: 20, y: 90, k: 5 },
          outlineColorSpec: spotB,
        }),
        makeTextChar('나', 20, {
          color: { c: 0, m: 91, y: 76, k: 0 },
          colorSpec: spotA,
          outline: 0.1,
          outlineColor: { c: 0, m: 20, y: 90, k: 5 },
          outlineColorSpec: spotB,
        }),
        makeTextChar('다', 30, {
          color: { c: 0, m: 91, y: 76, k: 0 },
          colorSpec: spotA,
          outline: 0.1,
          outlineColor: { c: 0, m: 20, y: 90, k: 5 },
          outlineColorSpec: spotB,
        }),
      ],
    }];
    const result = await renderPdf({
      outputDir,
      fonts: [FONT_ENTRY],
      realImages: new Map(),
      pdfx: { outputIntent: intent, documentTitle: 'spot-text', spotColorPolicy: 'preserve' },
      pages: (async function* () {
        yield { widthMm: 100, heightMm: 50, bleedMm: ZERO_BLEED, postData };
      })(),
    });
    const pdf = await PDFDocument.load(await readFile(result.finalPdfPath));
    const content = readPageContentText(pdf, 0);
    expect(content).toContain('cs');
    expect(content).toContain('scn');
    expect(content).toContain('CS');
    expect(content).toContain('SCN');

    const names = collectSeparationNames(pdf);
    expect(names).toContain('SpotA');
    expect(names).toContain('SpotB');
    expect(pageColorSpaceDict(pdf)).toBeInstanceOf(PDFDict);

    const report = await validatePdfx4(result.finalPdfPath, { spotColorPolicy: 'preserve' });
    expect(report.violations).toEqual([]);
    expect(report.passed).toBe(true);
  });

  it('인쇄 마크 useRegistrationColorSpace=true는 /Separation /All + CS/SCN 1로, false는 /All 없이 기존 경로를 유지한다', async () => {
    const registrationDir = await makeOutputDir('spot-regmark-');
    const registration = await renderPdf({
      outputDir: registrationDir,
      fonts: [FONT_ENTRY],
      realImages: new Map(),
      printMarks: { cropMarks: true, useRegistrationColorSpace: true },
      pages: (async function* () {
        yield { widthMm: 100, heightMm: 100, bleedMm: ZERO_BLEED, postData: [] };
      })(),
    });
    const regBytes = await readFile(registration.finalPdfPath);
    const regText = regBytes.toString('latin1');
    expect(regText).toContain('/All');
    const regPdf = await PDFDocument.load(regBytes);
    const regContent = readPageContentText(regPdf, 0);
    expect(regContent).toContain('CS');
    expect(regContent).toContain('SCN');
    expect(collectSeparationNames(regPdf)).toContain('All');

    const legacyDir = await makeOutputDir('spot-regmark-legacy-');
    const legacy = await renderPdf({
      outputDir: legacyDir,
      fonts: [FONT_ENTRY],
      realImages: new Map(),
      printMarks: { cropMarks: true },
      pages: (async function* () {
        yield { widthMm: 100, heightMm: 100, bleedMm: ZERO_BLEED, postData: [] };
      })(),
    });
    const legacyText = (await readFile(legacy.finalPdfPath)).toString('latin1');
    expect(legacyText).not.toContain('/All');
  });

  it('합성 bold 별색 텍스트(외곽선 없음)가 /ExtGState에 /op true와 /OP true를 모두 기록한다', async () => {
    const outputDir = await makeOutputDir('spot-bold-overprint-');
    const spotSpec: PrintColorSpec = {
      kind: 'spot',
      spotName: 'SpotBold',
      tint: 100,
      alternate: { model: 'cmyk', cmyk: { c: 0, m: 91, y: 76, k: 0 } },
      overprint: true,
    };
    const postData: PrintPostData<TextFrameData>[] = [{
      rect: { x: 0, y: 0, width: 100, height: 50 },
      data: { type: 'text-frame', id: 'tf-bold' },
      chars: [
        makeTextChar('가', 10, {
          fontWeight: 700,
          colorSpec: spotSpec,
          color: { c: 0, m: 91, y: 76, k: 0 },
        }),
      ],
    }];
    const result = await renderPdf({
      outputDir,
      fonts: [FONT_ENTRY],
      realImages: new Map(),
      pages: (async function* () {
        yield { widthMm: 100, heightMm: 50, bleedMm: ZERO_BLEED, postData };
      })(),
    });
    const pdf = await PDFDocument.load(await readFile(result.finalPdfPath));
    const extGState = pageExtGStateDict(pdf, 0);
    expect(extGState).toBeInstanceOf(PDFDict);
    let foundBoth = false;
    for (const [, value] of extGState?.entries() ?? []) {
      const dict = value instanceof PDFDict ? value : pdf.context.lookup(value);
      if (!(dict instanceof PDFDict)) continue;
      const op = dict.lookup(PDFName.of('op'));
      const OP = dict.lookup(PDFName.of('OP'));
      if (op?.toString() === 'true' && OP?.toString() === 'true') {
        foundBoth = true;
        break;
      }
    }
    expect(foundBoth).toBe(true);
  });

  it('2페이지 문서에서 /Separation /All 및 /PANTONE 185 C 간접 객체가 페이지 간 단일 PDFRef로 공유된다', async () => {
    const outputDir = await makeOutputDir('spot-shared-refs-');
    const spotSpec: PrintColorSpec = {
      kind: 'spot',
      spotName: 'PANTONE 185 C',
      tint: 100,
      alternate: { model: 'cmyk', cmyk: { c: 0, m: 91, y: 76, k: 0 } },
    };
    const makePagePost = (pageIndex: number): PrintPostData<TextFrameData>[] => [{
      rect: { x: 0, y: 0, width: 100, height: 50 },
      data: { type: 'text-frame', id: `tf-shared-${pageIndex}` },
      chars: [
        makeTextChar('가', 10 + pageIndex * 10, {
          color: { c: 0, m: 91, y: 76, k: 0 },
          colorSpec: spotSpec,
        }),
      ],
    }];
    const result = await renderPdf({
      outputDir,
      fonts: [FONT_ENTRY],
      realImages: new Map(),
      printMarks: { cropMarks: true, useRegistrationColorSpace: true },
      pages: (async function* () {
        yield { widthMm: 100, heightMm: 50, bleedMm: ZERO_BLEED, postData: makePagePost(0) };
        yield { widthMm: 100, heightMm: 50, bleedMm: ZERO_BLEED, postData: makePagePost(1) };
      })(),
    });
    const pdf = await PDFDocument.load(await readFile(result.finalPdfPath));
    const findRef = (pageIndex: number, targetBytes: string): string | undefined => {
      const cs = pageColorSpaceDict(pdf, pageIndex);
      if (cs === undefined) return undefined;
      for (const [, value] of cs.entries()) {
        if (!(value instanceof PDFRef)) continue;
        const array = pdf.context.lookup(value, PDFArray);
        if (array.lookup(0) !== PDFName.of('Separation')) continue;
        const spotName = array.lookup(1);
        if (spotName instanceof PDFName
          && Buffer.from(spotName.asBytes()).equals(Buffer.from(targetBytes, 'utf8'))) {
          return value.toString();
        }
      }
      return undefined;
    };
    const spotRef0 = findRef(0, 'PANTONE 185 C');
    const spotRef1 = findRef(1, 'PANTONE 185 C');
    const allRef0 = findRef(0, 'All');
    const allRef1 = findRef(1, 'All');
    expect(spotRef0).toBeDefined();
    expect(spotRef0).toBe(spotRef1);
    expect(allRef0).toBeDefined();
    expect(allRef0).toBe(allRef1);
  });

  it('순수 CMYK colorSpec과 colorSpec 없는 legacy 출력이 콘텐츠 스트림에서 byte-identical하다', async () => {
    const magenta = { c: 0, m: 255, y: 255, k: 0 };
    const processSpec: PrintColorSpec = { kind: 'process', cmyk: magenta };
    const makePost = (withSpec: boolean): PrintPostData<TextFrameData>[] => [{
      rect: { x: 0, y: 0, width: 100, height: 50 },
      data: { type: 'text-frame', id: 'tf-proc' },
      chars: [
        makeTextChar('가', 10, {
          color: magenta,
          ...(withSpec ? { colorSpec: processSpec } : {}),
        }),
        makeTextChar('나', 20, {
          color: magenta,
          ...(withSpec ? { colorSpec: processSpec } : {}),
        }),
      ],
    }];

    const legacyDir = await makeOutputDir('spot-proc-legacy-');
    const legacy = await renderPdf({
      outputDir: legacyDir,
      fonts: [FONT_ENTRY],
      realImages: new Map(),
      pages: (async function* () {
        yield { widthMm: 100, heightMm: 50, bleedMm: ZERO_BLEED, postData: makePost(false) };
      })(),
    });
    const specDir = await makeOutputDir('spot-proc-spec-');
    const spec = await renderPdf({
      outputDir: specDir,
      fonts: [FONT_ENTRY],
      realImages: new Map(),
      pages: (async function* () {
        yield { widthMm: 100, heightMm: 50, bleedMm: ZERO_BLEED, postData: makePost(true) };
      })(),
    });
    const legacyPdf = await PDFDocument.load(await readFile(legacy.finalPdfPath));
    const specPdf = await PDFDocument.load(await readFile(spec.finalPdfPath));
    expect(readPageContentText(specPdf, 0)).toBe(readPageContentText(legacyPdf, 0));
  });

  it('별색·Mixed Ink 배경/테두리·표 테두리·대각선·구분선·장식선이 원시 오퍼레이터로 방출되고 [None] 배경은 생략된다', async () => {
    const intent = await loadPdfx4OutputIntent({ presetId: 'fogra39', iccDir: ICC_DIR });
    const outputDir = await makeOutputDir('spot-draw-wiring-');
    const spotSpec: PrintColorSpec = {
      kind: 'spot',
      spotName: 'SpotGold',
      tint: 100,
      alternate: { model: 'cmyk', cmyk: { c: 0, m: 20, y: 90, k: 5 } },
    };
    const noneSpec: PrintColorSpec = { kind: 'none' };
    const gold = { c: 0, m: 20, y: 90, k: 5 };

    const framePost: PrintPostData<FrameData> = {
      rect: { x: 5, y: 5, width: 40, height: 30 },
      color: gold,
      colorSpec: spotSpec,
      backgroundColor: gold,
      backgroundColorSpec: spotSpec,
      data: {
        type: 'frame',
        id: 'f-gold',
        left: 5,
        top: 5,
        width: 40,
        height: 30,
        borderTopWidth: 0.5,
        borderRightWidth: 0.5,
        borderBottomWidth: 0.5,
        borderLeftWidth: 0.5,
        borderStyle: 'solid',
      },
    };
    const noneFramePost: PrintPostData<FrameData> = {
      rect: { x: 50, y: 5, width: 30, height: 30 },
      backgroundColor: gold,
      backgroundColorSpec: noneSpec,
      data: { type: 'frame', id: 'f-none', left: 50, top: 5, width: 30, height: 30 },
    };
    const tablePost: PrintPostData<TableData> = {
      rect: { x: 5, y: 40, width: 60, height: 20 },
      borderEdges: [
        { direction: 'horizontal', x: 5, y: 40, length: 60, width: 0.3, color: gold, style: 'solid', lineIndex: 0, colorSpec: spotSpec },
      ],
      tableRowCount: 1,
      tableColCount: 1,
      data: { type: 'table', id: 't-gold' },
    };
    const tdPost: PrintPostData<TableCellData> = {
      rect: { x: 5, y: 65, width: 40, height: 20 },
      diagonals: [
        { direction: 'tl-br', x1: 5, y1: 65, x2: 45, y2: 85, width: 0.3, color: gold, colorSpec: spotSpec },
      ],
      data: { type: 'td', id: 'td-gold', children: [] },
    };
    const textPost: PrintPostData<TextFrameData> = {
      rect: { x: 5, y: 90, width: 80, height: 20 },
      decorations: [
        { kind: 'underline', x: 5, y: 90, width: 30, height: 0.2, color: gold, colorSpec: spotSpec },
      ],
      columnRules: [
        { x: 5, y1: 90, y2: 110, width: 0.2, color: gold, style: 'solid', colorSpec: spotSpec },
      ],
      data: { type: 'text-frame', id: 'tf-gold' },
    };

    const postData: PrintPostData[] = [framePost, noneFramePost, tablePost, tdPost, textPost];
    const result = await renderPdf({
      outputDir,
      fonts: [FONT_ENTRY],
      realImages: new Map(),
      pdfx: { outputIntent: intent, documentTitle: 'spot-wiring', spotColorPolicy: 'preserve' },
      pages: (async function* () {
        yield { widthMm: 100, heightMm: 120, bleedMm: ZERO_BLEED, postData };
      })(),
    });
    const pdf = await PDFDocument.load(await readFile(result.finalPdfPath));
    const content = readPageContentText(pdf, 0);
    expect(content).toContain('cs');
    expect(content).toContain('scn');
    expect(collectSeparationNames(pdf)).toContain('SpotGold');
    const report = await validatePdfx4(result.finalPdfPath, { spotColorPolicy: 'preserve' });
    expect(report.violations).toEqual([]);
    expect(report.passed).toBe(true);
  });

  it('backgroundColorSpec 단독(레거시 backgroundColor 없음) 프레임·표 셀 배경을 /Separation으로 그린다', async () => {
    const intent = await loadPdfx4OutputIntent({ presetId: 'fogra39', iccDir: ICC_DIR });
    const outputDir = await makeOutputDir('spot-bg-spec-only-');
    const bgSpec: PrintColorSpec = {
      kind: 'spot',
      spotName: 'BgSpot',
      tint: 100,
      alternate: { model: 'cmyk', cmyk: { c: 0, m: 50, y: 90, k: 5 } },
    };
    const framePost: PrintPostData<FrameData> = {
      rect: { x: 5, y: 5, width: 40, height: 30 },
      backgroundColorSpec: bgSpec,
      data: { type: 'frame', id: 'f-bg-spec', left: 5, top: 5, width: 40, height: 30 },
    };
    const tdPost: PrintPostData<TableCellData> = {
      rect: { x: 50, y: 5, width: 40, height: 30 },
      backgroundColorSpec: bgSpec,
      data: { type: 'td', id: 'td-bg-spec', children: [] },
    };
    const result = await renderPdf({
      outputDir,
      fonts: [FONT_ENTRY],
      realImages: new Map(),
      pdfx: { outputIntent: intent, documentTitle: 'bg-spec-only', spotColorPolicy: 'preserve' },
      pages: (async function* () {
        yield { widthMm: 100, heightMm: 50, bleedMm: ZERO_BLEED, postData: [framePost, tdPost] };
      })(),
    });
    const pdf = await PDFDocument.load(await readFile(result.finalPdfPath));
    const content = readPageContentText(pdf, 0);
    expect(content).toContain('cs');
    expect(content).toContain('scn');
    expect(collectSeparationNames(pdf)).toContain('BgSpot');
    const report = await validatePdfx4(result.finalPdfPath, { spotColorPolicy: 'preserve' });
    expect(report.violations).toEqual([]);
    expect(report.passed).toBe(true);
  });
});

describe('generateDocumentPdf — 60페이지 다중 청크 별색 출력', () => {
  it('별색 배경/테두리 + Mixed Ink + 오버프린트 + 등록색 마크가 /Separation /DeviceN /ExtGState로 방출되고 검증을 통과한다', async () => {
    const previous = process.env.PDF_RENDER_CHUNK_PAGES;
    process.env.PDF_RENDER_CHUNK_PAGES = '10';
    const intent = await loadPdfx4OutputIntent({ presetId: 'fogra39', iccDir: ICC_DIR });
    try {
      const spotGold: BaseColorSwatch = {
        kind: 'base',
        colorType: 'spot',
        colorModel: 'cmyk',
        cmyk: { c: 0, m: 20, y: 90, k: 5 },
        spotName: 'SpotGold',
      };
      const mixedA: MixedInkColorSwatch = {
        kind: 'mixed-ink',
        components: [
          { name: 'SpotGold', type: 'spot', tint: 60 },
          { name: 'Cyan', type: 'process', tint: 40 },
        ],
      };
      const doc: DocumentData = {
        width: 210,
        height: 297,
        columns: 1,
        gap: 0,
        paragraphStyle: { lineGap: 1.2 },
        textStyle: { fontSize: 4, fontFamily: 'Myoungjo' },
        colors: { SpotGold: spotGold, MixedA: mixedA },
        pages: Array.from({ length: 60 }, (_, i) => ({
          width: 210,
          height: 297,
          columns: 1,
          gap: 0,
          paragraphStyle: { lineGap: 1.2 },
          textStyle: { fontSize: 4, fontFamily: 'Myoungjo' },
          children: [{
            type: 'frame',
            id: `f-${i}`,
            position: 'absolute',
            left: 10,
            top: 10,
            width: 80,
            height: 40,
            backgroundColor: 'SpotGold',
            borderColor: 'SpotGold',
            borderOverprint: true,
            borderTopWidth: 0.5,
            borderRightWidth: 0.5,
            borderBottomWidth: 0.5,
            borderLeftWidth: 0.5,
            children: {
              type: 'text-frame',
              id: `tf-${i}`,
              content: '가',
              textStyle: { color: 'MixedA', colorOverprint: true },
            },
          }],
        })),
      };
      const provider: PdfResourceProvider = {
        loadFonts: async () => [FONT_ENTRY],
        loadColors: async () => ({}),
        resolveWorkImage: async () => null,
        resolveOriginalImage: async () => null,
      };
      const pdfx: Pdfx4Options = {
        outputIntent: intent,
        documentTitle: 'spot-60',
        documentKey: 'spot-60@1',
        spotColorPolicy: 'preserve',
      };
      const result = await generateDocumentPdf({
        pageData: doc,
        provider,
        printMarks: { cropMarks: true, useRegistrationColorSpace: true },
        pdfx,
      });
      expect(result.pageCount).toBe(60);

      const bytes = await readFile(result.pdfPath);
      const text = bytes.toString('latin1');
      expect(text).toContain('/Separation');
      expect(text).toContain('/DeviceN');
      expect(text).toContain('/op true');
      expect(text).toContain('/OP true');
      expect(text).toContain('/OPM 1');
      expect(text).toContain('/All');

      const pdf = await PDFDocument.load(bytes);
      expect(pdf.getPageCount()).toBe(60);
      const extGState = pageExtGStateDict(pdf, 0);
      expect(extGState).toBeInstanceOf(PDFDict);
      expect(collectSeparationNames(pdf)).toContain('SpotGold');
      expect(collectSeparationNames(pdf)).toContain('All');

      const report = await validatePdfx4(result.pdfPath, { spotColorPolicy: 'preserve' });
      expect(report.violations).toEqual([]);
      expect(report.passed).toBe(true);
    } finally {
      if (previous === undefined) {
        delete process.env.PDF_RENDER_CHUNK_PAGES;
      } else {
        process.env.PDF_RENDER_CHUNK_PAGES = previous;
      }
    }
  });
});

describe('renderPdf — spot-only line/border and outline/fill OPM isolation (WU-P8-12)', () => {
  it('draws spot-only line and frame border when legacy color is omitted', async () => {
    const intent = await loadPdfx4OutputIntent({ presetId: 'fogra39', iccDir: ICC_DIR });
    const outputDir = await makeOutputDir('spot-only-line-border-');
    const lineSpec: PrintColorSpec = {
      kind: 'spot',
      spotName: 'SpotLine',
      tint: 100,
      alternate: { model: 'cmyk', cmyk: { c: 0, m: 20, y: 90, k: 5 } },
    };
    const borderSpec: PrintColorSpec = {
      kind: 'spot',
      spotName: 'SpotBorder',
      tint: 100,
      alternate: { model: 'cmyk', cmyk: { c: 0, m: 60, y: 80, k: 10 } },
    };
    const linePost: PrintPostData<FrameData> = {
      rect: { x: 5, y: 5, width: 40, height: 1 },
      colorSpec: lineSpec,
      data: { type: 'frame', id: 'line-spot', left: 5, top: 5, width: 40, height: 1, shape: 'line' },
    };
    const borderPost: PrintPostData<FrameData> = {
      rect: { x: 50, y: 5, width: 30, height: 30 },
      colorSpec: borderSpec,
      data: {
        type: 'frame',
        id: 'border-spot',
        left: 50,
        top: 5,
        width: 30,
        height: 30,
        borderTopWidth: 1,
        borderRightWidth: 1,
        borderBottomWidth: 1,
        borderLeftWidth: 1,
        borderStyle: 'solid',
      },
    };
    const result = await renderPdf({
      outputDir,
      fonts: [FONT_ENTRY],
      realImages: new Map(),
      pdfx: { outputIntent: intent, documentTitle: 'spot-line-border', spotColorPolicy: 'preserve' },
      pages: (async function* () {
        yield { widthMm: 100, heightMm: 50, bleedMm: ZERO_BLEED, postData: [linePost, borderPost] };
      })(),
    });
    const pdf = await PDFDocument.load(await readFile(result.finalPdfPath));
    const content = readPageContentText(pdf, 0);
    expect(content).toContain('SCN');
    const names = collectSeparationNames(pdf);
    expect(names).toContain('SpotLine');
    expect(names).toContain('SpotBorder');
    const report = await validatePdfx4(result.finalPdfPath, { spotColorPolicy: 'preserve' });
    expect(report.violations).toEqual([]);
    expect(report.passed).toBe(true);
  });

  it('emits separate ExtGState entries for fill OPM 1 and outline OPM 0', async () => {
    const outputDir = await makeOutputDir('spot-outline-opm-split-');
    const fillSpec: PrintColorSpec = {
      kind: 'spot',
      spotName: 'SpotFill',
      tint: 100,
      alternate: { model: 'cmyk', cmyk: { c: 0, m: 20, y: 90, k: 5 } },
      overprint: true,
      overprintMode: 1,
    };
    const outlineSpec: PrintColorSpec = {
      kind: 'spot',
      spotName: 'SpotOutline',
      tint: 100,
      alternate: { model: 'cmyk', cmyk: { c: 0, m: 60, y: 80, k: 10 } },
      overprint: true,
      overprintMode: 0,
    };
    const postData: PrintPostData<TextFrameData>[] = [{
      rect: { x: 0, y: 0, width: 100, height: 50 },
      data: { type: 'text-frame', id: 'tf-outline-opm' },
      chars: [
        makeTextChar('가', 10, {
          color: { c: 0, m: 20, y: 90, k: 5 },
          colorSpec: fillSpec,
          outline: 0.1,
          outlineColor: { c: 0, m: 60, y: 80, k: 10 },
          outlineColorSpec: outlineSpec,
        }),
      ],
    }];
    const result = await renderPdf({
      outputDir,
      fonts: [FONT_ENTRY],
      realImages: new Map(),
      pages: (async function* () {
        yield { widthMm: 100, heightMm: 50, bleedMm: ZERO_BLEED, postData };
      })(),
    });
    const pdf = await PDFDocument.load(await readFile(result.finalPdfPath));
    const extGState = pageExtGStateDict(pdf, 0);
    expect(extGState).toBeInstanceOf(PDFDict);
    const states: Array<{ op?: boolean; OP?: boolean; OPM?: number }> = [];
    for (const [, value] of extGState?.entries() ?? []) {
      const dict = value instanceof PDFDict ? value : pdf.context.lookup(value);
      if (!(dict instanceof PDFDict)) continue;
      const op = dict.lookup(PDFName.of('op'));
      const OP = dict.lookup(PDFName.of('OP'));
      const OPM = dict.lookup(PDFName.of('OPM'));
      states.push({
        ...(op instanceof PDFBool ? { op: op.asBoolean() } : {}),
        ...(OP instanceof PDFBool ? { OP: OP.asBoolean() } : {}),
        ...(OPM instanceof PDFNumber ? { OPM: OPM.asNumber() } : {}),
      });
    }
    expect(states).toContainEqual({ op: true, OPM: 1 });
    expect(states).toContainEqual({ OP: true, OPM: 0 });
  });
});
