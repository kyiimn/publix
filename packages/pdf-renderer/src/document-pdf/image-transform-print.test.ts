import { readFileSync, unlinkSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { PDFDocument, cmyk } from 'pdf-lib';
import { readPageContentText } from './__test__/stream-text.js';

const mocks = vi.hoisted(() => ({
  convertCalls: [] as Array<{ inputPath: string; options: unknown }>,
}));

vi.mock('@publix/imaging', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@publix/imaging')>();
  return {
    ...actual,
    getImageMeta: vi.fn(async () => ({ width: 100, height: 50, dpi: 72 })),
    convertArtworkToProbePdf: vi.fn(async (_inputPath: string, outPath: string) => {
      const doc = await PDFDocument.create();
      const p = doc.addPage([100, 50]);
      p.drawRectangle({ x: 0, y: 0, width: 100, height: 50, color: cmyk(0, 0, 0, 1) });
      await writeFile(outPath, await doc.save({ useObjectStreams: false }));
    }),
    convertImageToPdf: vi.fn(async (inputPath: string, outPath: string, _dpi: number, options?: unknown) => {
      mocks.convertCalls.push({ inputPath, options });
      const doc = await PDFDocument.create();
      const p = doc.addPage([100, 50]);
      p.drawRectangle({ x: 0, y: 0, width: 100, height: 50, color: cmyk(0, 0, 0, 1) });
      const bytes = await doc.save({ useObjectStreams: false });
      await writeFile(outPath, bytes);
    }),
    extractClipPathAsSvg: vi.fn(async () => null),
    extractMaskChannelAsSvg: vi.fn(async () => null),
    extractSvgPathDataEx: vi.fn(async () => ({ d: 'M 0 0 L 50 0 L 50 50 L 0 50 Z', viewBoxWidth: 100, viewBoxHeight: 50 })),
  };
});

import { getIccProfileId } from '@publix/imaging';
import { imageToPdfSnippet } from './image-to-pdf-snippet.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ICC_BYTES = new Uint8Array(readFileSync(resolve(__dirname, '../../../../apps/cts/pdf-gen/icc/ISOcoated_v2_eci.icc')));
const ARTWORK = {
  pdfx4: {
    outputIntentProfileId: getIccProfileId(ICC_BYTES),
    outputIntentIccProfile: ICC_BYTES,
  },
};

const tempDirs: string[] = [];
afterAll(async () => {
  await Promise.all(tempDirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

beforeEach(() => {
  mocks.convertCalls.length = 0;
});

const countGraphicsStateOp = (ops: string, op: 'q' | 'Q'): number =>
  ops.trim().split(/\s+/).filter((token) => token === op).length;

const parseCmMatrices = (ops: string): number[][] =>
  [...ops.matchAll(/([+-]?(?:\d+\.?\d*|\.\d+))\s+([+-]?(?:\d+\.?\d*|\.\d+))\s+([+-]?(?:\d+\.?\d*|\.\d+))\s+([+-]?(?:\d+\.?\d*|\.\d+))\s+([+-]?(?:\d+\.?\d*|\.\d+))\s+([+-]?(?:\d+\.?\d*|\.\d+))\s+cm\b/g)]
    .map((m) => m.slice(1, 7).map(Number));

const hasMatrixCloseTo = (matrices: number[][], expected: readonly [number, number, number, number, number, number]): boolean =>
  matrices.some((mat) => expected.every((v, idx) => Math.abs((mat[idx] ?? Number.NaN) - v) < 1e-4));

describe('imageToPdfSnippet — flipX, flipY, & individual rotation CTM', () => {
  it('emits no extra cm transform operators when flipX/flipY/rotation are default', async () => {
    const out = await imageToPdfSnippet('dummy.png', {
      pageWidthMm: 25.4,
      pageHeightMm: 25.4,
      imageX: 0,
      imageY: 0,
      imageWidth: 25.4,
      imageHeight: 25.4,
    }, { skipPathExtraction: true });
    try {
      const doc = await PDFDocument.load(readFileSync(out));
      const ops = readPageContentText(doc);
      expect(ops).not.toMatch(/-1 0 0 1 0 0 cm/);
      expect(ops).not.toMatch(/1 0 0 -1 0 0 cm/);
      expect(countGraphicsStateOp(ops, 'q')).toBeGreaterThan(0);
      expect(countGraphicsStateOp(ops, 'q')).toBe(countGraphicsStateOp(ops, 'Q'));
    } finally {
      unlinkSync(out);
    }
  });

  it('emits center-anchored translate, rotateDegrees(-rotation), and scale(sx, sy) operators', async () => {
    const out = await imageToPdfSnippet('dummy.png', {
      pageWidthMm: 25.4,
      pageHeightMm: 25.4,
      imageX: 0,
      imageY: 0,
      imageWidth: 25.4,
      imageHeight: 25.4,
      flipX: true,
      flipY: false,
      rotation: 90,
    }, { skipPathExtraction: true });
    try {
      const doc = await PDFDocument.load(readFileSync(out));
      const ops = readPageContentText(doc);
      const matrices = parseCmMatrices(ops);
      expect(hasMatrixCloseTo(matrices, [1, 0, 0, 1, 36, 36])).toBe(true);
      expect(hasMatrixCloseTo(matrices, [0, -1, 1, 0, 0, 0])).toBe(true);
      expect(hasMatrixCloseTo(matrices, [-1, 0, 0, 1, 0, 0])).toBe(true);
      expect(hasMatrixCloseTo(matrices, [1, 0, 0, 1, -36, -36])).toBe(true);
      expect(countGraphicsStateOp(ops, 'q')).toBe(countGraphicsStateOp(ops, 'Q'));
    } finally {
      unlinkSync(out);
    }
  });

  it('pushes CTM before SVG clip path when skipPathExtraction is false', async () => {
    const imaging = await import('@publix/imaging');
    vi.mocked(imaging.extractClipPathAsSvg).mockResolvedValueOnce('dummy.svg');

    const out = await imageToPdfSnippet('dummy.png', {
      pageWidthMm: 25.4,
      pageHeightMm: 25.4,
      imageX: 0,
      imageY: 0,
      imageWidth: 25.4,
      imageHeight: 25.4,
      flipY: true,
      rotation: 45,
    }, { skipPathExtraction: false });
    try {
      const doc = await PDFDocument.load(readFileSync(out));
      const ops = readPageContentText(doc);
      const scaleIdx = ops.indexOf('1 0 0 -1 0 0 cm');
      const clipMatch = /W\s+n/.exec(ops);
      const clipIdx = clipMatch?.index ?? -1;
      expect(scaleIdx).toBeGreaterThan(-1);
      expect(clipIdx).toBeGreaterThan(scaleIdx);
      expect(countGraphicsStateOp(ops, 'q')).toBe(countGraphicsStateOp(ops, 'Q'));
    } finally {
      unlinkSync(out);
    }
  });

  it('artwork 옵션을 넘겨도 CTM 뒤에 vector clip(W n)이 유지되고 pdfx4가 convertImageToPdf에 전달된다', async () => {
    const imaging = await import('@publix/imaging');
    vi.mocked(imaging.extractClipPathAsSvg).mockResolvedValueOnce('dummy.svg');
    const clipped = await imageToPdfSnippet('dummy.png', {
      pageWidthMm: 25.4,
      pageHeightMm: 25.4,
      imageX: 0,
      imageY: 0,
      imageWidth: 25.4,
      imageHeight: 25.4,
      flipY: true,
      rotation: 45,
    }, { skipPathExtraction: false, artwork: ARTWORK });
    try {
      const callOptions = mocks.convertCalls[0]?.options as { pdfx4: Record<string, unknown> };
      expect(callOptions.pdfx4.outputIntentProfileId).toBe(ARTWORK.pdfx4.outputIntentProfileId);
      expect(callOptions.pdfx4.outputIntentIccProfile).toBe(ARTWORK.pdfx4.outputIntentIccProfile);
      expect(callOptions.pdfx4.profile).toBe('pdfx4');
      const doc = await PDFDocument.load(readFileSync(clipped));
      const ops = readPageContentText(doc);
      const scaleIdx = ops.indexOf('1 0 0 -1 0 0 cm');
      const clipMatch = /W\s+n/.exec(ops);
      const clipIdx = clipMatch?.index ?? -1;
      expect(scaleIdx).toBeGreaterThan(-1);
      expect(clipIdx).toBeGreaterThan(scaleIdx);
      expect(countGraphicsStateOp(ops, 'q')).toBe(countGraphicsStateOp(ops, 'Q'));
    } finally {
      unlinkSync(clipped);
    }

    const skipped = await imageToPdfSnippet('dummy.png', {
      pageWidthMm: 25.4,
      pageHeightMm: 25.4,
      imageX: 0,
      imageY: 0,
      imageWidth: 25.4,
      imageHeight: 25.4,
    }, { skipPathExtraction: true, artwork: ARTWORK });
    try {
      const doc = await PDFDocument.load(readFileSync(skipped));
      expect(readPageContentText(doc)).not.toMatch(/W\s+n/);
    } finally {
      unlinkSync(skipped);
    }
  });

  it('artwork 옵션으로 .eps/.pdf에도 pdfx4가 전달되고 클리핑 경로(W n)가 유지된다', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'img-transform-'));
    tempDirs.push(dir);
    const cleanPdf = await PDFDocument.create();
    const page = cleanPdf.addPage([100, 50]);
    page.drawRectangle({ x: 0, y: 0, width: 100, height: 50, color: cmyk(0, 0, 0, 1) });
    const pdfPath = join(dir, 'vector.pdf');
    await writeFile(pdfPath, await cleanPdf.save({ useObjectStreams: false }));
    const epsPath = join(dir, 'vector.eps');
    await writeFile(epsPath, '%!PS-Adobe-3.0 EPSF-3.0');

    const imaging = await import('@publix/imaging');
    for (const filePath of [epsPath, pdfPath]) {
      vi.mocked(imaging.extractClipPathAsSvg).mockResolvedValueOnce('dummy.svg');
      const out = await imageToPdfSnippet(filePath, {
        pageWidthMm: 25.4,
        pageHeightMm: 25.4,
        imageX: 0,
        imageY: 0,
        imageWidth: 25.4,
        imageHeight: 25.4,
      }, { skipPathExtraction: false, artwork: ARTWORK });
      try {
        const call = mocks.convertCalls.find((c) => c.inputPath === filePath);
        const callOptions = call?.options as { pdfx4: Record<string, unknown> };
        expect(callOptions.pdfx4.outputIntentProfileId).toBe(ARTWORK.pdfx4.outputIntentProfileId);
        expect(callOptions.pdfx4.outputIntentIccProfile).toBe(ARTWORK.pdfx4.outputIntentIccProfile);
        expect(callOptions.pdfx4.profile).toBe('pdfx4');
        const doc = await PDFDocument.load(readFileSync(out));
        const ops = readPageContentText(doc);
        expect(ops).toMatch(/W\s+n/);
        expect(countGraphicsStateOp(ops, 'q')).toBe(countGraphicsStateOp(ops, 'Q'));
      } finally {
        unlinkSync(out);
      }
    }
  });
});
