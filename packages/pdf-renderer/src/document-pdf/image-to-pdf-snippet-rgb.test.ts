import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { PDFDocument, PDFName, StandardFonts, cmyk } from 'pdf-lib';
import { getIccProfileId } from '@publix/imaging';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ICC_BYTES = new Uint8Array(readFileSync(resolve(__dirname, '../../../../apps/cts/pdf-gen/icc/ISOcoated_v2_eci.icc')));

const mocks = vi.hoisted(() => ({
  probeCalls: [] as Array<{ inputPath: string; outputPath: string }>,
  convertCalls: [] as Array<{ inputPath: string; outputPath: string; options?: unknown }>,
  probeWriter: null as null | ((outputPath: string) => Promise<void>),
  convertWriter: null as null | ((outputPath: string) => Promise<void>),
  getImageMetaCalls: 0,
  warnCalls: [] as unknown[][],
}));

vi.mock('@publix/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@publix/core')>();
  return {
    ...actual,
    createLogger: () => ({
      debug: vi.fn(),
      log: vi.fn(),
      warn: vi.fn((...args: unknown[]) => {
        mocks.warnCalls.push(args);
      }),
      error: vi.fn(),
    }),
  };
});

vi.mock('@publix/imaging', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@publix/imaging')>();
  return {
    ...actual,
    getImageMeta: vi.fn(async () => {
      mocks.getImageMetaCalls++;
      return { width: 100, height: 100, dpi: 72 };
    }),
    convertArtworkToProbePdf: vi.fn(async (inputPath: string, outputPath: string) => {
      mocks.probeCalls.push({ inputPath, outputPath });
      if (mocks.probeWriter !== null) await mocks.probeWriter(outputPath);
    }),
    convertImageToPdf: vi.fn(async (inputPath: string, outputPath: string, _dpi?: number, options?: unknown) => {
      mocks.convertCalls.push({ inputPath, outputPath, ...(options !== undefined && { options }) });
      if (mocks.convertWriter !== null) await mocks.convertWriter(outputPath);
    }),
    extractClipPathAsSvg: vi.fn(async () => null),
    extractMaskChannelAsSvg: vi.fn(async () => null),
  };
});

const { imageToPdfSnippet } = await import('./image-to-pdf-snippet.js');

const tempDirs: string[] = [];
afterAll(async () => {
  await Promise.all(tempDirs.map((dir) => rm(dir, { recursive: true, force: true })));
});
const tempDir = async (): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), 'snippet-rgb-'));
  tempDirs.push(dir);
  return dir;
};

const rgbPdfBytes = async (): Promise<Uint8Array> => {
  const doc = await PDFDocument.create();
  const page = doc.addPage([100, 100]);
  const stream = doc.context.stream(Buffer.from('1 0 0 rg 0 0 10 10 re f', 'latin1'));
  page.node.set(PDFName.of('Contents'), doc.context.register(stream));
  return doc.save({ useObjectStreams: false });
};

const cleanPdfBytes = async (): Promise<Uint8Array> => {
  const doc = await PDFDocument.create();
  const page = doc.addPage([100, 100]);
  page.drawRectangle({ x: 0, y: 0, width: 10, height: 10, color: cmyk(0, 0, 0, 1) });
  return doc.save({ useObjectStreams: false });
};

const badLintPdfBytes = async (): Promise<Uint8Array> => {
  const doc = await PDFDocument.create();
  const page = doc.addPage([100, 100]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  page.drawText('Hello', { x: 10, y: 10, font, size: 12, color: cmyk(0, 0, 0, 1) });
  return doc.save({ useObjectStreams: false });
};

const snippetInput = { pageWidthMm: 25.4, pageHeightMm: 25.4, imageX: 0, imageY: 0, imageWidth: 25.4, imageHeight: 25.4 };

beforeEach(() => {
  mocks.probeCalls.length = 0;
  mocks.convertCalls.length = 0;
  mocks.probeWriter = null;
  mocks.convertWriter = null;
  mocks.getImageMetaCalls = 0;
  mocks.warnCalls.length = 0;
});

describe('imageToPdfSnippet — AD-7 모든 출력의 RGB 실패', () => {
  it('.pdf와 .PDF에 RGB가 있으면 artwork 없이도 getImageMeta·probe·변환 전에 실패한다', async () => {
    const dir = await tempDir();
    const lower = join(dir, 'ad.pdf');
    const upper = join(dir, 'AD.PDF');
    await writeFile(lower, await rgbPdfBytes());
    await writeFile(upper, await rgbPdfBytes());

    await expect(imageToPdfSnippet(lower, snippetInput)).rejects.toThrow(/ArtworkRgb:.*R-RGB-SOURCE/);
    expect(mocks.getImageMetaCalls).toBe(0);
    expect(mocks.convertCalls).toHaveLength(0);
    expect(mocks.probeCalls).toHaveLength(0);

    await expect(imageToPdfSnippet(upper, snippetInput)).rejects.toThrow(/ArtworkRgb:.*R-RGB-SOURCE/);
    expect(mocks.getImageMetaCalls).toBe(0);
    expect(mocks.convertCalls).toHaveLength(0);
  });

  it('.eps와 .EPS에 RGB가 있으면 probe만 실행하고 변환을 호출하지 않으며 임시 파일을 남기지 않는다', async () => {
    const dir = await tempDir();
    const probeBytes = await rgbPdfBytes();
    mocks.probeWriter = async (outputPath) => {
      await writeFile(outputPath, probeBytes);
    };

    for (const filename of ['ad.eps', 'AD.EPS']) {
      mocks.probeCalls.length = 0;
      const eps = join(dir, filename);
      await writeFile(eps, 'dummy');
      await expect(imageToPdfSnippet(eps, snippetInput)).rejects.toThrow(/ArtworkRgb:.*R-RGB-SOURCE/);
      expect(mocks.probeCalls).toHaveLength(1);
      expect(mocks.getImageMetaCalls).toBe(0);
      expect(mocks.convertCalls).toHaveLength(0);
      const probePath = mocks.probeCalls[0]?.outputPath ?? '';
      expect(probePath.length).toBeGreaterThan(0);
      expect(existsSync(probePath)).toBe(false);
    }
  });

  it('probe가 판정 불가 PDF를 생성하면 R-ARTWORK-COLOR-UNDETERMINED로 실패하고 probe 임시 파일을 정리한다', async () => {
    const dir = await tempDir();
    const eps = join(dir, 'corrupt.eps');
    await writeFile(eps, 'dummy');
    mocks.probeWriter = async (outputPath) => {
      await writeFile(outputPath, 'not-a-pdf');
    };
    await expect(imageToPdfSnippet(eps, snippetInput)).rejects.toThrow('R-ARTWORK-COLOR-UNDETERMINED');
    const probePath = mocks.probeCalls[0]?.outputPath ?? '';
    expect(probePath.length).toBeGreaterThan(0);
    expect(existsSync(probePath)).toBe(false);
  });

  it('변환 또는 린트 실패 시 tempSrcPdf 임시 파일을 정리한다', async () => {
    const dir = await tempDir();
    const png = join(dir, 'photo.png');
    await writeFile(png, 'dummy');
    const badBytes = await badLintPdfBytes();
    mocks.convertWriter = async (outputPath) => {
      await writeFile(outputPath, badBytes);
    };
    await expect(
      imageToPdfSnippet(png, snippetInput, {
        artwork: {
          pdfx4: {
            outputIntentProfileId: getIccProfileId(ICC_BYTES),
            outputIntentIccProfile: new Uint8Array(132),
          },
        },
      }),
    ).rejects.toThrow('Pdfx4Artwork:');
    const tempSrcPdf = mocks.convertCalls[0]?.outputPath ?? '';
    expect(tempSrcPdf.length).toBeGreaterThan(0);
    expect(existsSync(tempSrcPdf)).toBe(false);
  });

  it('convertImageToPdf가 tempSrcPdf에 부분 바이트를 쓴 뒤 예외를 던져도 정리한다', async () => {
    const dir = await tempDir();
    const png = join(dir, 'partial.png');
    await writeFile(png, 'dummy');
    mocks.convertWriter = async (outputPath) => {
      await writeFile(outputPath, 'partial-pdf-bytes');
      throw new Error('convert crashed');
    };
    await expect(imageToPdfSnippet(png, snippetInput)).rejects.toThrow('convert crashed');
    const tempSrcPdf = mocks.convertCalls[0]?.outputPath ?? '';
    expect(tempSrcPdf.length).toBeGreaterThan(0);
    expect(existsSync(tempSrcPdf)).toBe(false);
  });

  it('.tif는 RGB 감지를 건너뛴다', async () => {
    const cleanBytes = await cleanPdfBytes();
    mocks.convertWriter = async (outputPath) => {
      await writeFile(outputPath, cleanBytes);
    };
    const snippetPath = await imageToPdfSnippet('photo.tif', snippetInput);
    expect(snippetPath.length).toBeGreaterThan(0);
    expect(mocks.convertCalls).toHaveLength(1);
    expect(mocks.probeCalls).toHaveLength(0);
    await rm(snippetPath, { force: true });
  });

  it('.ai 파일은 rejectLegacyAi=false에서 AD-7 RGB 우회 경고를 logger.warn으로 남긴다', async () => {
    const cleanBytes = await cleanPdfBytes();
    mocks.convertWriter = async (outputPath) => {
      await writeFile(outputPath, cleanBytes);
    };
    const snippetPath = await imageToPdfSnippet('vector.ai', snippetInput);
    try {
      const warning = mocks.warnCalls.find((args) =>
        (args[1] as Record<string, unknown> | undefined)?.code === 'R-ARTWORK-LEGACY-AI'
      );
      expect(warning).toBeDefined();
      expect(warning?.[0]).toBe('AD-7 RGB probe bypassed for non-PDF legacy .ai file (handled via ImageMagick)');
      expect((warning?.[1] as Record<string, unknown>).rejectLegacyAi).toBe(false);
      expect(mocks.probeCalls).toHaveLength(0);
    } finally {
      await rm(snippetPath, { force: true });
    }
  });

  it('rejectLegacyAi=true인 비-PDF 레거시 .ai는 거부 로그를 남기고 R-ARTWORK-LEGACY-AI로 즉시 실패한다', async () => {
    await expect(
      imageToPdfSnippet('vector-reject.ai', snippetInput, { rejectLegacyAi: true }),
    ).rejects.toThrow(/R-ARTWORK-LEGACY-AI/);
    const warning = mocks.warnCalls.find((args) =>
      (args[1] as Record<string, unknown> | undefined)?.code === 'R-ARTWORK-LEGACY-AI'
    );
    expect(warning).toBeDefined();
    expect(warning?.[0]).toBe('Rejecting non-PDF legacy .ai file in PDF/X-4 mode');
    expect((warning?.[1] as Record<string, unknown>).rejectLegacyAi).toBe(true);
    expect(mocks.getImageMetaCalls).toBe(0);
    expect(mocks.convertCalls).toHaveLength(0);
  });

  it('artwork.pdfx4.rejectLegacyAi=true만 넘겨도 getImageMeta 전에 경고·거부한다', async () => {
    await expect(
      imageToPdfSnippet('vector-artwork-reject.ai', snippetInput, {
        artwork: {
          pdfx4: {
            outputIntentProfileId: getIccProfileId(ICC_BYTES),
            outputIntentIccProfile: ICC_BYTES,
            rejectLegacyAi: true,
          },
        },
      }),
    ).rejects.toThrow(/R-ARTWORK-LEGACY-AI/);
    const warning = mocks.warnCalls.find((args) =>
      (args[1] as Record<string, unknown> | undefined)?.code === 'R-ARTWORK-LEGACY-AI'
    );
    expect(warning).toBeDefined();
    expect(warning?.[0]).toBe('Rejecting non-PDF legacy .ai file in PDF/X-4 mode');
    expect((warning?.[1] as Record<string, unknown>).rejectLegacyAi).toBe(true);
    expect(mocks.getImageMetaCalls).toBe(0);
    expect(mocks.convertCalls).toHaveLength(0);
  });
});

describe('WP-15: snippet artwork options propagation', () => {
  it('passes profile, assumeSrgbForUntaggedRgb, and rejectLegacyAi to convertImageToPdf', async () => {
    const dir = await tempDir();
    const inputPath = join(dir, 'photo.tif');
    await writeFile(inputPath, 'dummy');
    const cleanBytes = await cleanPdfBytes();
    mocks.convertWriter = async (outputPath) => {
      await writeFile(outputPath, cleanBytes);
    };
    const snippetPath = await imageToPdfSnippet(inputPath, snippetInput, {
      artwork: {
        pdfx4: {
          outputIntentProfileId: getIccProfileId(ICC_BYTES),
          outputIntentIccProfile: ICC_BYTES,
          profile: 'pdfx4',
          assumeSrgbForUntaggedRgb: false,
          rejectLegacyAi: true,
        },
      },
    });
    try {
      expect(mocks.convertCalls).toHaveLength(1);
      expect(mocks.convertCalls[0]?.options).toMatchObject({
        pdfx4: {
          profile: 'pdfx4',
          assumeSrgbForUntaggedRgb: false,
          rejectLegacyAi: true,
        },
      });
    } finally {
      await rm(snippetPath, { force: true });
    }
  });
});
