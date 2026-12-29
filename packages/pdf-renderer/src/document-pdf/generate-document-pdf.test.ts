import { describe, it, expect, vi } from 'vitest';
import { resolveColorSet } from './resolve-color-set.js';
import type { ColorSet } from './types.js';

/** K 채널만 지정한 CMYK 색 팩토리. */
const k = (value: number): ColorSet[string] => ({ c: 0, m: 0, y: 0, k: value });

describe('resolveColorSet — 색 우선순위 (S5·S6, §8.1)', () => {
  it('S5: 문서 임베드 colors가 최우선 (input.colorSet·DB 무시, 시점 고정)', async () => {
    const loadFromDb = vi.fn(async () => ({ DB: k(1) }) as ColorSet);
    const result = await resolveColorSet(
      { DOC: k(255) },
      { INPUT: k(2) },
      loadFromDb,
    );
    expect(result).toEqual({ DOC: k(255) });
    expect(loadFromDb).not.toHaveBeenCalled();
  });

  it('S6: 문서 colors 없으면 사전 로드 input.colorSet 폴백', async () => {
    const loadFromDb = vi.fn(async () => ({ DB: k(1) }) as ColorSet);
    const result = await resolveColorSet(
      undefined,
      { INPUT: k(2) },
      loadFromDb,
    );
    expect(result).toEqual({ INPUT: k(2) });
    expect(loadFromDb).not.toHaveBeenCalled();
  });

  it('S6: 둘 다 없으면 DB 로드 (레거시 문서 폴백)', async () => {
    const loadFromDb = vi.fn(async () => ({ DB: k(1) }) as ColorSet);
    const result = await resolveColorSet(undefined, undefined, loadFromDb);
    expect(result).toEqual({ DB: k(1) });
    expect(loadFromDb).toHaveBeenCalledTimes(1);
  });
});

import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { DocumentData } from 'layout-element/engine';
import type { PdfResourceProvider } from '../adapters/book-data-source.adapter.js';
import { generateDocumentPdf } from './generate-document-pdf.js';
import type { FontEntry } from './types.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const FONT_ENTRY: FontEntry = {
  family: 'Myoungjo',
  base64Data: readFileSync(
    resolve(__dirname, '../../../../packages/layout-element/examples/fonts/KMIBMyoungjo.ttf'),
  ).toString('base64'),
};
const K100_COLORS = { K100: { c: 0, m: 0, y: 0, k: 255 } };
const OVERPRINT_PROVIDER: PdfResourceProvider = {
  loadFonts: async () => [FONT_ENTRY],
  loadColors: async () => K100_COLORS,
  resolveWorkImage: async () => null,
  resolveOriginalImage: async () => null,
};

const makeK100TextDoc = (textStyle?: { colorOverprint?: boolean }): DocumentData => ({
  id: 'doc-overprint',
  width: 100,
  height: 100,
  columns: 1,
  gap: 0,
  paragraphStyle: { lineGap: 1.25 },
  textStyle: { fontFamily: 'Myoungjo', fontSize: 4, color: 'K100' },
  colors: K100_COLORS,
  pages: [{
    id: 'p1',
    width: 100,
    height: 100,
    columns: 1,
    gap: 0,
    paragraphStyle: { lineGap: 1.25 },
    textStyle: { fontFamily: 'Myoungjo', fontSize: 4, color: 'K100' },
    children: [{
      id: 'f1',
      type: 'frame',
      position: 'absolute',
      left: 10,
      top: 10,
      width: 80,
      height: 30,
      children: {
        id: 'tf1',
        type: 'text-frame',
        content: 'K',
        ...(textStyle !== undefined && { textStyle }),
      },
    }],
  }],
});

describe('generateDocumentPdf — Ink Manager merge before extraction', () => {
  it('applies input overprintBlack100=false before extractPostData', async () => {
    const base = await generateDocumentPdf({
      pageData: makeK100TextDoc(),
      provider: OVERPRINT_PROVIDER,
    });
    expect(readFileSync(base.pdfPath).toString('latin1')).toContain('/op true');

    const disabled = await generateDocumentPdf({
      pageData: makeK100TextDoc(),
      provider: OVERPRINT_PROVIDER,
      inkManager: { overprintBlack100: false },
    });
    const text = readFileSync(disabled.pdfPath).toString('latin1');
    expect(text).not.toContain('/op true');
  });

  it('applies input defaultOverprintMode=0 before extractPostData', async () => {
    const result = await generateDocumentPdf({
      pageData: makeK100TextDoc(),
      provider: OVERPRINT_PROVIDER,
      inkManager: { defaultOverprintMode: 0 },
    });
    expect(readFileSync(result.pdfPath).toString('latin1')).toContain('/OPM 0');
  });

  it('preserves explicit element overprint while applying defaultOverprintMode', async () => {
    const result = await generateDocumentPdf({
      pageData: makeK100TextDoc({ colorOverprint: true }),
      provider: OVERPRINT_PROVIDER,
      inkManager: { overprintBlack100: false, defaultOverprintMode: 0 },
    });
    const text = readFileSync(result.pdfPath).toString('latin1');
    expect(text).toContain('/op true');
    expect(text).toContain('/OPM 0');
  });
});

describe('generateDocumentPdf — pdfx/pdfx1a mutual exclusivity (WU-P8-16)', () => {
  it('rejects specifying both pdfx and pdfx1a before loading resources', async () => {
    const input = {
      pageData: makeK100TextDoc(),
      provider: OVERPRINT_PROVIDER,
      pdfx: {},
      pdfx1a: {},
    } as unknown as Parameters<typeof generateDocumentPdf>[0];
    await expect(generateDocumentPdf(input)).rejects.toThrow(
      'Cannot specify both pdfx and pdfx1a options',
    );
  });
});
