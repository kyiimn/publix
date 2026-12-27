import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { PrintControlTarget } from '../lib/print-control.js';

const mockLoggerWarn = vi.hoisted(() => vi.fn());
vi.mock('@publix/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@publix/core')>();
  return {
    ...actual,
    createLogger: () => ({
      debug: vi.fn(),
      log: vi.fn(),
      warn: mockLoggerWarn,
      error: vi.fn(),
    }),
  };
});

const mockFetchPrintControl = vi.fn();
const mockReadPrintControlFile = vi.fn();
const mockGenerateDocumentPdf = vi.fn();
const mockCopyRaw = vi.fn();
const mockDelete = vi.fn();
const mockUpdateStatus = vi.fn();
const mockUpdateStatusWithError = vi.fn();
const mockLoadPdfx4OutputIntent = vi.fn();
const mockResolvePdfx4IccDir = vi.fn(() => '/mock/icc');
const mockParseOutputTarget = vi.fn<(raw: unknown) => { type: 'LOCAL' | 'FTP'; filename: string } | null>(() => null);
const mockBuildFilename = vi.fn(() => 'out');

vi.mock('@publix/cts-db', () => ({
  prisma: {},
  isPrismaError: (error: unknown): boolean =>
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    typeof (error as { code: unknown }).code === 'string',
}));

vi.mock('../lib/print-control.js', () => ({
  fetchPrintControl: mockFetchPrintControl,
  readPrintControlFile: mockReadPrintControlFile,
}));

vi.mock('../document-pdf/index.js', () => ({
  generateDocumentPdf: mockGenerateDocumentPdf,
}));

vi.mock('@publix/pdf-renderer', () => ({
  loadPdfx4OutputIntent: mockLoadPdfx4OutputIntent,
  resolvePdfx4IccDir: mockResolvePdfx4IccDir,
}));

vi.mock('../lib/storage.js', () => ({
  storage: {
    copyRaw: mockCopyRaw,
    delete: mockDelete,
  },
}));

vi.mock('../lib/output-target.js', () => ({
  parseOutputTarget: mockParseOutputTarget,
  buildFilename: mockBuildFilename,
  updateStatus: mockUpdateStatus,
  updateStatusWithError: mockUpdateStatusWithError,
  sleep: vi.fn(),
}));

const { generatePressPdf, runPress } = await import('./press.js');

const baseTarget: PrintControlTarget = {
  uid: 'pc-1',
  version: 1,
  companyUid: 'comp-1',
  pubDate: '20261129',
  mediaId: 1,
  editionId: 1,
  sectionCode: 'A1',
  regionCode: 'S',
  adRegionCode: null,
  page: 1,
  colorType: 'CMYK',
  output: null,
};

const fakePageData = { width: 257, height: 370, columns: 6, gap: 3, pages: [] };

beforeEach(() => {
  vi.resetAllMocks();
  mockResolvePdfx4IccDir.mockReturnValue('/mock/icc');
  mockParseOutputTarget.mockReturnValue(null);
  mockBuildFilename.mockReturnValue('out');
  mockReadPrintControlFile.mockResolvedValue(fakePageData);
  mockGenerateDocumentPdf.mockResolvedValue({ pdfPath: '/tmp/out.pdf', pageCount: 1 });
  mockCopyRaw.mockResolvedValue(undefined);
  mockDelete.mockResolvedValue(undefined);
  mockUpdateStatus.mockResolvedValue(undefined);
});

describe('generatePressPdf', () => {
  it('passes printMarks { cropMarks: true, bleedMarks: false } when only enableCropMarks is true', async () => {
    await generatePressPdf({
      ...baseTarget,
      output: {
        enablePdf: false,
        enablePressPdf: true,
        enableTiff: false,
        enableCropMarks: true,
        enableBleedMarks: false,
        pdfTarget: null,
        pressPdfTarget: null,
        tiffTarget: null,
        pdfStandardRaw: 'NONE',
        pdfx4OutputIntent: null,
        pdfx1aFlattenDpi: null,
        pdfx1aFlattenQuality: null,
      },
    });

    expect(mockGenerateDocumentPdf).toHaveBeenCalledWith({
      companyUid: 'comp-1',
      pageData: fakePageData,
      printMarks: { cropMarks: true, bleedMarks: false },
    });
  });

  it('passes printMarks { cropMarks: false, bleedMarks: true } when only enableBleedMarks is true', async () => {
    await generatePressPdf({
      ...baseTarget,
      output: {
        enablePdf: false,
        enablePressPdf: true,
        enableTiff: false,
        enableCropMarks: false,
        enableBleedMarks: true,
        pdfTarget: null,
        pressPdfTarget: null,
        tiffTarget: null,
        pdfStandardRaw: 'NONE',
        pdfx4OutputIntent: null,
        pdfx1aFlattenDpi: null,
        pdfx1aFlattenQuality: null,
      },
    });

    expect(mockGenerateDocumentPdf).toHaveBeenCalledWith({
      companyUid: 'comp-1',
      pageData: fakePageData,
      printMarks: { cropMarks: false, bleedMarks: true },
    });
  });

  it('omits printMarks when both flags are false or output is null', async () => {
    await generatePressPdf(baseTarget);
    expect(mockGenerateDocumentPdf).toHaveBeenCalledWith({
      companyUid: 'comp-1',
      pageData: fakePageData,
    });
    const firstArg = mockGenerateDocumentPdf.mock.calls[0]?.[0] as Record<string, unknown>;
    expect('printMarks' in firstArg).toBe(false);

    mockGenerateDocumentPdf.mockClear();
    await generatePressPdf({
      ...baseTarget,
      output: {
        enablePdf: true,
        enablePressPdf: false,
        enableTiff: false,
        enableCropMarks: false,
        enableBleedMarks: false,
        pdfTarget: null,
        pressPdfTarget: null,
        tiffTarget: null,
        pdfStandardRaw: 'NONE',
        pdfx4OutputIntent: null,
        pdfx1aFlattenDpi: null,
        pdfx1aFlattenQuality: null,
      },
    });
    const secondArg = mockGenerateDocumentPdf.mock.calls[0]?.[0] as Record<string, unknown>;
    expect('printMarks' in secondArg).toBe(false);
  });

  it('PDF/X-4 단독: 검증된 X-4를 press-pdf 저장·납품에 사용하고 COMPLETE로 전이한다', async () => {
    mockParseOutputTarget.mockReturnValueOnce({ type: 'LOCAL', filename: 'press' });
    mockLoadPdfx4OutputIntent.mockResolvedValue({ outputConditionIdentifier: 'FOGRA39', iccProfile: new Uint8Array([1]) });
    mockGenerateDocumentPdf.mockResolvedValue({ pdfPath: '/tmp/pdfx4.pdf', pageCount: 1 });
    await generatePressPdf({
      ...baseTarget,
      output: {
        enablePdf: false,
        enablePressPdf: true,
        enableTiff: false,
        enableCropMarks: false,
        enableBleedMarks: false,
        pdfTarget: null,
        pressPdfTarget: { type: 'LOCAL', filename: 'press' },
        tiffTarget: null,
        pdfStandardRaw: 'PDFX4',
        pdfx4OutputIntent: 'fogra39',
        pdfx1aFlattenDpi: null,
        pdfx1aFlattenQuality: null,
      },
    });
    expect(mockLoadPdfx4OutputIntent).toHaveBeenCalledWith(expect.objectContaining({ presetId: 'fogra39' }));
    const renderArg = mockGenerateDocumentPdf.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(renderArg.pdfx).toEqual(expect.objectContaining({
      documentTitle: 'pc-1',
      documentKey: 'pc-1@1',
      outputIntent: expect.objectContaining({ outputConditionIdentifier: 'FOGRA39' }),
    }));
    expect(mockCopyRaw).toHaveBeenCalledTimes(2);
    expect(mockCopyRaw.mock.calls[0]?.[1]).toBe('/tmp/pdfx4.pdf');
    expect(mockCopyRaw.mock.calls[1]?.[1]).toBe('/tmp/pdfx4.pdf');
    expect(String(mockCopyRaw.mock.calls[1]?.[0])).toContain('out.pdf');
    expect(mockUpdateStatus).toHaveBeenLastCalledWith('pc-1', 'COMPLETE', 1);
  });

  it('PDF/X-4 press+PC: 검증된 PDF/X-4 하나를 press-pdf와 press 납품에 함께 사용한다', async () => {
    mockParseOutputTarget.mockReturnValueOnce({ type: 'LOCAL', filename: 'press' });
    mockLoadPdfx4OutputIntent.mockResolvedValue({ outputConditionIdentifier: 'FOGRA39', iccProfile: new Uint8Array([1]) });
    mockGenerateDocumentPdf.mockResolvedValueOnce({ pdfPath: '/tmp/x4.pdf', pageCount: 1 });
    await generatePressPdf({
      ...baseTarget,
      output: {
        enablePdf: true,
        enablePressPdf: true,
        enableTiff: false,
        enableCropMarks: false,
        enableBleedMarks: false,
        pdfTarget: null,
        pressPdfTarget: { type: 'LOCAL', filename: 'press' },
        tiffTarget: null,
        pdfStandardRaw: 'PDFX4',
        pdfx4OutputIntent: 'fogra39',
        pdfx1aFlattenDpi: null,
        pdfx1aFlattenQuality: null,
      },
    });
    expect(mockGenerateDocumentPdf).toHaveBeenCalledTimes(1);
    const renderArg = mockGenerateDocumentPdf.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(renderArg.pdfx).toEqual({
      outputIntent: { outputConditionIdentifier: 'FOGRA39', iccProfile: new Uint8Array([1]) },
      documentTitle: 'pc-1',
      documentKey: 'pc-1@1',
      spotColorPolicy: 'convert-to-process',
      assumeSrgbForUntaggedRgb: true,
      rejectLegacyAi: false,
      jpxPolicy: 'reencode',
      qpdfCheck: false,
    });
    expect(mockCopyRaw).toHaveBeenCalledTimes(2);
    expect(mockCopyRaw).toHaveBeenNthCalledWith(
      1,
      'press-pdf/comp-1/2026/11/29/pc-1.pdf',
      '/tmp/x4.pdf',
    );
    expect(mockCopyRaw.mock.calls[1]?.[1]).toBe('/tmp/x4.pdf');
    expect(String(mockCopyRaw.mock.calls[1]?.[0])).toContain('out.pdf');
    expect(mockUpdateStatus).toHaveBeenLastCalledWith('pc-1', 'PDF', 1);
  });

  it('PDF/X-4 렌더 실패 시 완료 전이·납품 복사 없이 실패한다', async () => {
    mockParseOutputTarget.mockReturnValue({ type: 'LOCAL', filename: 'press' });
    mockLoadPdfx4OutputIntent.mockResolvedValue({ outputConditionIdentifier: 'FOGRA39', iccProfile: new Uint8Array([1]) });
    mockGenerateDocumentPdf.mockRejectedValueOnce(new Error('x4 fail'));
    await expect(generatePressPdf({
      ...baseTarget,
      output: {
        enablePdf: true,
        enablePressPdf: true,
        enableTiff: false,
        enableCropMarks: false,
        enableBleedMarks: false,
        pdfTarget: null,
        pressPdfTarget: { type: 'LOCAL', filename: 'press' },
        tiffTarget: null,
        pdfStandardRaw: 'PDFX4',
        pdfx4OutputIntent: 'fogra39',
        pdfx1aFlattenDpi: null,
        pdfx1aFlattenQuality: null,
      },
    })).rejects.toThrow('x4 fail');
    expect(mockCopyRaw).not.toHaveBeenCalled();
    expect(mockUpdateStatus).toHaveBeenCalledTimes(1);
    expect(mockUpdateStatus).toHaveBeenCalledWith('pc-1', 'PRESS_PDF_GEN', 1);
  });

  it('ICC 로드 실패 시 렌더·복사·완료 없이 실패한다', async () => {
    mockLoadPdfx4OutputIntent.mockRejectedValue(new Error('missing icc'));
    await expect(generatePressPdf({
      ...baseTarget,
      output: {
        enablePdf: false,
        enablePressPdf: true,
        enableTiff: false,
        enableCropMarks: false,
        enableBleedMarks: false,
        pdfTarget: null,
        pressPdfTarget: { type: 'LOCAL', filename: 'press' },
        tiffTarget: null,
        pdfStandardRaw: 'PDFX4',
        pdfx4OutputIntent: 'fogra39',
        pdfx1aFlattenDpi: null,
        pdfx1aFlattenQuality: null,
      },
    })).rejects.toThrow('missing icc');
    expect(mockGenerateDocumentPdf).not.toHaveBeenCalled();
    expect(mockCopyRaw).not.toHaveBeenCalled();
    expect(mockUpdateStatus).toHaveBeenCalledTimes(1);
  });

  it('TIFF 경로는 일반 모드로 한 번 렌더링하고 TIFF로 전이한다', async () => {
    await generatePressPdf({
      ...baseTarget,
      output: {
        enablePdf: false,
        enablePressPdf: false,
        enableTiff: true,
        enableCropMarks: false,
        enableBleedMarks: false,
        pdfTarget: null,
        pressPdfTarget: null,
        tiffTarget: { type: 'LOCAL', filename: 'tiff' },
        pdfStandardRaw: 'NONE',
        pdfx4OutputIntent: null,
        pdfx1aFlattenDpi: null,
        pdfx1aFlattenQuality: null,
      },
    });
    expect(mockGenerateDocumentPdf).toHaveBeenCalledTimes(1);
    expect(mockGenerateDocumentPdf.mock.calls[0]?.[0]).not.toHaveProperty('pdfx');
    expect(mockCopyRaw).toHaveBeenCalledTimes(1);
    expect(mockUpdateStatus).toHaveBeenLastCalledWith('pc-1', 'TIFF', 1);
  });

  it('PDF/X-4 DB 비정상 조합(enableTiff=true, enablePressPdf=false, 공백 intent)을 거부한다', async () => {
    await expect(generatePressPdf({
      ...baseTarget,
      output: {
        enablePdf: false,
        enablePressPdf: true,
        enableTiff: true,
        enableCropMarks: false,
        enableBleedMarks: false,
        pdfTarget: null,
        pressPdfTarget: null,
        tiffTarget: { type: 'LOCAL', filename: 'tiff' },
        pdfStandardRaw: 'PDFX4',
        pdfx4OutputIntent: 'fogra39',
        pdfx1aFlattenDpi: null,
        pdfx1aFlattenQuality: null,
      },
    })).rejects.toThrow('PDF/X-4 output requires enablePressPdf=true and enableTiff=false (uid=pc-1)');
    await expect(generatePressPdf({
      ...baseTarget,
      output: {
        enablePdf: false,
        enablePressPdf: false,
        enableTiff: false,
        enableCropMarks: false,
        enableBleedMarks: false,
        pdfTarget: null,
        pressPdfTarget: null,
        tiffTarget: null,
        pdfStandardRaw: 'PDFX4',
        pdfx4OutputIntent: 'fogra39',
        pdfx1aFlattenDpi: null,
        pdfx1aFlattenQuality: null,
      },
    })).rejects.toThrow('PDF/X-4 output requires enablePressPdf=true and enableTiff=false (uid=pc-1)');
    await expect(generatePressPdf({
      ...baseTarget,
      output: {
        enablePdf: false,
        enablePressPdf: true,
        enableTiff: false,
        enableCropMarks: false,
        enableBleedMarks: false,
        pdfTarget: null,
        pressPdfTarget: null,
        tiffTarget: null,
        pdfStandardRaw: 'PDFX4',
        pdfx4OutputIntent: '   ',
        pdfx1aFlattenDpi: null,
        pdfx1aFlattenQuality: null,
      },
    })).rejects.toThrow('PDF/X-4 output requires pdfx4OutputIntent (uid=pc-1)');
    expect(mockGenerateDocumentPdf).not.toHaveBeenCalled();
    expect(mockCopyRaw).not.toHaveBeenCalled();
  });

  it('PDF/X-1a 단독: 기본 flatten(300/100)으로 한 번 렌더하고 press-pdf·납품에 같은 파일을 쓴다', async () => {
    const prevDpi = process.env.PDFX1A_FLATTEN_DPI;
    const prevQuality = process.env.PDFX1A_FLATTEN_QUALITY;
    delete process.env.PDFX1A_FLATTEN_DPI;
    delete process.env.PDFX1A_FLATTEN_QUALITY;
    try {
      mockParseOutputTarget.mockReturnValueOnce({ type: 'LOCAL', filename: 'press' });
      mockLoadPdfx4OutputIntent.mockResolvedValue({ outputConditionIdentifier: 'FOGRA39', iccProfile: new Uint8Array([1]) });
      mockGenerateDocumentPdf.mockResolvedValue({ pdfPath: '/tmp/pdfx1a.pdf', pageCount: 1 });
      await generatePressPdf({
        ...baseTarget,
        output: {
          enablePdf: false,
          enablePressPdf: true,
          enableTiff: false,
          enableCropMarks: false,
          enableBleedMarks: false,
          pdfTarget: null,
          pressPdfTarget: { type: 'LOCAL', filename: 'press' },
          tiffTarget: null,
          pdfStandardRaw: 'PDFX1A',
          pdfx4OutputIntent: 'fogra39',
          pdfx1aFlattenDpi: null,
          pdfx1aFlattenQuality: null,
        },
      });
      expect(mockLoadPdfx4OutputIntent).toHaveBeenCalledWith(expect.objectContaining({ presetId: 'fogra39' }));
      expect(mockGenerateDocumentPdf).toHaveBeenCalledTimes(1);
      const renderArg = mockGenerateDocumentPdf.mock.calls[0]?.[0] as Record<string, unknown>;
      expect(renderArg.pdfx1a).toEqual(expect.objectContaining({
        documentTitle: 'pc-1',
        documentKey: 'pc-1@1',
        outputIntent: expect.objectContaining({ outputConditionIdentifier: 'FOGRA39' }),
        flatten: { dpi: 300, quality: 100 },
      }));
      expect('pdfx' in renderArg).toBe(false);
      expect(mockCopyRaw).toHaveBeenCalledTimes(2);
      expect(mockCopyRaw.mock.calls[0]?.[1]).toBe('/tmp/pdfx1a.pdf');
      expect(mockCopyRaw.mock.calls[1]?.[1]).toBe('/tmp/pdfx1a.pdf');
      expect(mockUpdateStatus).toHaveBeenLastCalledWith('pc-1', 'COMPLETE', 1);
    } finally {
      if (prevDpi === undefined) delete process.env.PDFX1A_FLATTEN_DPI;
      else process.env.PDFX1A_FLATTEN_DPI = prevDpi;
      if (prevQuality === undefined) delete process.env.PDFX1A_FLATTEN_QUALITY;
      else process.env.PDFX1A_FLATTEN_QUALITY = prevQuality;
    }
  });

  it('PDF/X-1a 저장값(600/90)이 환경변수·기본값보다 우선한다', async () => {
    const prevDpi = process.env.PDFX1A_FLATTEN_DPI;
    const prevQuality = process.env.PDFX1A_FLATTEN_QUALITY;
    process.env.PDFX1A_FLATTEN_DPI = '150';
    process.env.PDFX1A_FLATTEN_QUALITY = '70';
    try {
      mockLoadPdfx4OutputIntent.mockResolvedValue({ outputConditionIdentifier: 'FOGRA39', iccProfile: new Uint8Array([1]) });
      mockGenerateDocumentPdf.mockResolvedValue({ pdfPath: '/tmp/pdfx1a.pdf', pageCount: 1 });
      await generatePressPdf({
        ...baseTarget,
        output: {
          enablePdf: false,
          enablePressPdf: true,
          enableTiff: false,
          enableCropMarks: false,
          enableBleedMarks: false,
          pdfTarget: null,
          pressPdfTarget: null,
          tiffTarget: null,
          pdfStandardRaw: 'PDFX1A',
          pdfx4OutputIntent: 'fogra39',
          pdfx1aFlattenDpi: 600,
          pdfx1aFlattenQuality: 90,
        },
      });
      const renderArg = mockGenerateDocumentPdf.mock.calls[0]?.[0] as Record<string, unknown>;
      expect(renderArg.pdfx1a).toEqual(expect.objectContaining({
        flatten: { dpi: 600, quality: 90 },
      }));
    } finally {
      if (prevDpi === undefined) delete process.env.PDFX1A_FLATTEN_DPI;
      else process.env.PDFX1A_FLATTEN_DPI = prevDpi;
      if (prevQuality === undefined) delete process.env.PDFX1A_FLATTEN_QUALITY;
      else process.env.PDFX1A_FLATTEN_QUALITY = prevQuality;
    }
  });

  it('PDF/X-1a 저장값이 없으면 환경변수가 기본값보다 우선한다', async () => {
    const prevDpi = process.env.PDFX1A_FLATTEN_DPI;
    const prevQuality = process.env.PDFX1A_FLATTEN_QUALITY;
    process.env.PDFX1A_FLATTEN_DPI = '180';
    process.env.PDFX1A_FLATTEN_QUALITY = '85';
    try {
      mockLoadPdfx4OutputIntent.mockResolvedValue({ outputConditionIdentifier: 'FOGRA39', iccProfile: new Uint8Array([1]) });
      mockGenerateDocumentPdf.mockResolvedValue({ pdfPath: '/tmp/pdfx1a.pdf', pageCount: 1 });
      await generatePressPdf({
        ...baseTarget,
        output: {
          enablePdf: false,
          enablePressPdf: true,
          enableTiff: false,
          enableCropMarks: false,
          enableBleedMarks: false,
          pdfTarget: null,
          pressPdfTarget: null,
          tiffTarget: null,
          pdfStandardRaw: 'PDFX1A',
          pdfx4OutputIntent: 'fogra39',
          pdfx1aFlattenDpi: null,
          pdfx1aFlattenQuality: null,
        },
      });
      const renderArg = mockGenerateDocumentPdf.mock.calls[0]?.[0] as Record<string, unknown>;
      expect(renderArg.pdfx1a).toEqual(expect.objectContaining({
        flatten: { dpi: 180, quality: 85 },
      }));
    } finally {
      if (prevDpi === undefined) delete process.env.PDFX1A_FLATTEN_DPI;
      else process.env.PDFX1A_FLATTEN_DPI = prevDpi;
      if (prevQuality === undefined) delete process.env.PDFX1A_FLATTEN_QUALITY;
      else process.env.PDFX1A_FLATTEN_QUALITY = prevQuality;
    }
  });

  it('PDF/X-1a DB 비정상 조합(enableTiff=true)을 렌더 전에 거부한다', async () => {
    await expect(generatePressPdf({
      ...baseTarget,
      output: {
        enablePdf: false,
        enablePressPdf: true,
        enableTiff: true,
        enableCropMarks: false,
        enableBleedMarks: false,
        pdfTarget: null,
        pressPdfTarget: null,
        tiffTarget: { type: 'LOCAL', filename: 'tiff' },
        pdfStandardRaw: 'PDFX1A',
        pdfx4OutputIntent: 'fogra39',
        pdfx1aFlattenDpi: null,
        pdfx1aFlattenQuality: null,
      },
    })).rejects.toThrow('PDF/X-1a:2001 output requires enablePressPdf=true and enableTiff=false (uid=pc-1)');
    expect(mockGenerateDocumentPdf).not.toHaveBeenCalled();
    expect(mockCopyRaw).not.toHaveBeenCalled();
  });

  it('PDF/X-1a 비정상 환경변수는 렌더 전에 실패한다', async () => {
    const prevDpi = process.env.PDFX1A_FLATTEN_DPI;
    const prevQuality = process.env.PDFX1A_FLATTEN_QUALITY;
    process.env.PDFX1A_FLATTEN_DPI = 'abc';
    process.env.PDFX1A_FLATTEN_QUALITY = '85';
    try {
      mockLoadPdfx4OutputIntent.mockResolvedValue({ outputConditionIdentifier: 'FOGRA39', iccProfile: new Uint8Array([1]) });
      await expect(generatePressPdf({
        ...baseTarget,
        output: {
          enablePdf: false,
          enablePressPdf: true,
          enableTiff: false,
          enableCropMarks: false,
          enableBleedMarks: false,
          pdfTarget: null,
          pressPdfTarget: null,
          tiffTarget: null,
          pdfStandardRaw: 'PDFX1A',
          pdfx4OutputIntent: 'fogra39',
          pdfx1aFlattenDpi: null,
          pdfx1aFlattenQuality: null,
        },
      })).rejects.toThrow(/평탄화 해상도/);
      expect(mockGenerateDocumentPdf).not.toHaveBeenCalled();
      expect(mockCopyRaw).not.toHaveBeenCalled();
    } finally {
      if (prevDpi === undefined) delete process.env.PDFX1A_FLATTEN_DPI;
      else process.env.PDFX1A_FLATTEN_DPI = prevDpi;
      if (prevQuality === undefined) delete process.env.PDFX1A_FLATTEN_QUALITY;
      else process.env.PDFX1A_FLATTEN_QUALITY = prevQuality;
    }
  });

  it('PDF/X-1a press+PC: 단일 렌더 후 press-pdf 저장·납품하고 PDF로 전이한다', async () => {
    mockParseOutputTarget.mockReturnValueOnce({ type: 'LOCAL', filename: 'press' });
    mockLoadPdfx4OutputIntent.mockResolvedValue({ outputConditionIdentifier: 'FOGRA39', iccProfile: new Uint8Array([1]) });
    mockGenerateDocumentPdf.mockResolvedValueOnce({ pdfPath: '/tmp/x1a.pdf', pageCount: 1 });
    await generatePressPdf({
      ...baseTarget,
      output: {
        enablePdf: true,
        enablePressPdf: true,
        enableTiff: false,
        enableCropMarks: false,
        enableBleedMarks: false,
        pdfTarget: null,
        pressPdfTarget: { type: 'LOCAL', filename: 'press' },
        tiffTarget: null,
        pdfStandardRaw: 'PDFX1A',
        pdfx4OutputIntent: 'fogra39',
        pdfx1aFlattenDpi: null,
        pdfx1aFlattenQuality: null,
      },
    });
    expect(mockGenerateDocumentPdf).toHaveBeenCalledTimes(1);
    const renderArg = mockGenerateDocumentPdf.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(renderArg.pdfx1a).toEqual(expect.objectContaining({
      documentTitle: 'pc-1',
      documentKey: 'pc-1@1',
      spotColorPolicy: 'convert-to-process',
      qpdfCheck: false,
    }));
    expect('pdfx' in renderArg).toBe(false);
    expect(mockCopyRaw).toHaveBeenCalledTimes(2);
    expect(mockCopyRaw).toHaveBeenNthCalledWith(1, 'press-pdf/comp-1/2026/11/29/pc-1.pdf', '/tmp/x1a.pdf');
    expect(mockCopyRaw.mock.calls[1]?.[1]).toBe('/tmp/x1a.pdf');
    expect(mockUpdateStatus).toHaveBeenLastCalledWith('pc-1', 'PDF', 1);
  });

  it('PDF/X-1a DB 비정상 조합(enablePressPdf=false, 공백 intent)을 렌더 전에 거부한다', async () => {
    await expect(generatePressPdf({
      ...baseTarget,
      output: {
        enablePdf: false,
        enablePressPdf: false,
        enableTiff: false,
        enableCropMarks: false,
        enableBleedMarks: false,
        pdfTarget: null,
        pressPdfTarget: null,
        tiffTarget: null,
        pdfStandardRaw: 'PDFX1A',
        pdfx4OutputIntent: 'fogra39',
        pdfx1aFlattenDpi: null,
        pdfx1aFlattenQuality: null,
      },
    })).rejects.toThrow('PDF/X-1a:2001 output requires enablePressPdf=true and enableTiff=false (uid=pc-1)');
    await expect(generatePressPdf({
      ...baseTarget,
      output: {
        enablePdf: false,
        enablePressPdf: true,
        enableTiff: false,
        enableCropMarks: false,
        enableBleedMarks: false,
        pdfTarget: null,
        pressPdfTarget: null,
        tiffTarget: null,
        pdfStandardRaw: 'PDFX1A',
        pdfx4OutputIntent: '   ',
        pdfx1aFlattenDpi: null,
        pdfx1aFlattenQuality: null,
      },
    })).rejects.toThrow('PDF/X-1a:2001 output requires pdfx4OutputIntent (uid=pc-1)');
    expect(mockGenerateDocumentPdf).not.toHaveBeenCalled();
    expect(mockCopyRaw).not.toHaveBeenCalled();
  });

  it('PDF/X-1a 필드별 혼합 우선순위(저장 dpi=600, quality=null + 환경변수 dpi=150, quality=85)를 적용한다', async () => {
    const prevDpi = process.env.PDFX1A_FLATTEN_DPI;
    const prevQuality = process.env.PDFX1A_FLATTEN_QUALITY;
    process.env.PDFX1A_FLATTEN_DPI = '150';
    process.env.PDFX1A_FLATTEN_QUALITY = '85';
    try {
      mockLoadPdfx4OutputIntent.mockResolvedValue({ outputConditionIdentifier: 'FOGRA39', iccProfile: new Uint8Array([1]) });
      mockGenerateDocumentPdf.mockResolvedValueOnce({ pdfPath: '/tmp/pdfx1a-mixed.pdf', pageCount: 1 });
      await generatePressPdf({
        ...baseTarget,
        output: {
          enablePdf: false,
          enablePressPdf: true,
          enableTiff: false,
          enableCropMarks: false,
          enableBleedMarks: false,
          pdfTarget: null,
          pressPdfTarget: null,
          tiffTarget: null,
          pdfStandardRaw: 'PDFX1A',
          pdfx4OutputIntent: 'fogra39',
          pdfx1aFlattenDpi: 600,
          pdfx1aFlattenQuality: null,
        },
      });
      const renderArg = mockGenerateDocumentPdf.mock.calls[0]?.[0] as Record<string, unknown>;
      expect(renderArg.pdfx1a).toEqual(expect.objectContaining({
        flatten: { dpi: 600, quality: 85 },
      }));
    } finally {
      if (prevDpi === undefined) delete process.env.PDFX1A_FLATTEN_DPI;
      else process.env.PDFX1A_FLATTEN_DPI = prevDpi;
      if (prevQuality === undefined) delete process.env.PDFX1A_FLATTEN_QUALITY;
      else process.env.PDFX1A_FLATTEN_QUALITY = prevQuality;
    }
  });

  it('PDFX1A_QPDF_CHECK 및 PDFX4_QPDF_CHECK는 정확히 true일 때만 qpdfCheck를 true로 명시 전달한다', async () => {
    const prevX1a = process.env.PDFX1A_QPDF_CHECK;
    const prevX4 = process.env.PDFX4_QPDF_CHECK;
    mockLoadPdfx4OutputIntent.mockResolvedValue({ outputConditionIdentifier: 'FOGRA39', iccProfile: new Uint8Array([1]) });
    try {
      process.env.PDFX1A_QPDF_CHECK = 'true';
      await generatePressPdf({
        ...baseTarget,
        output: {
          enablePdf: false,
          enablePressPdf: true,
          enableTiff: false,
          enableCropMarks: false,
          enableBleedMarks: false,
          pdfTarget: null,
          pressPdfTarget: null,
          tiffTarget: null,
          pdfStandardRaw: 'PDFX1A',
          pdfx4OutputIntent: 'fogra39',
          pdfx1aFlattenDpi: null,
          pdfx1aFlattenQuality: null,
        },
      });
      expect((mockGenerateDocumentPdf.mock.calls.at(-1)?.[0] as { pdfx1a: { qpdfCheck?: boolean } }).pdfx1a.qpdfCheck).toBe(true);

      process.env.PDFX1A_QPDF_CHECK = 'false';
      await generatePressPdf({
        ...baseTarget,
        output: {
          enablePdf: false,
          enablePressPdf: true,
          enableTiff: false,
          enableCropMarks: false,
          enableBleedMarks: false,
          pdfTarget: null,
          pressPdfTarget: null,
          tiffTarget: null,
          pdfStandardRaw: 'PDFX1A',
          pdfx4OutputIntent: 'fogra39',
          pdfx1aFlattenDpi: null,
          pdfx1aFlattenQuality: null,
        },
      });
      expect((mockGenerateDocumentPdf.mock.calls.at(-1)?.[0] as { pdfx1a: { qpdfCheck?: boolean } }).pdfx1a.qpdfCheck).toBe(false);

      process.env.PDFX1A_QPDF_CHECK = 'TRUE';
      await generatePressPdf({
        ...baseTarget,
        output: {
          enablePdf: false,
          enablePressPdf: true,
          enableTiff: false,
          enableCropMarks: false,
          enableBleedMarks: false,
          pdfTarget: null,
          pressPdfTarget: null,
          tiffTarget: null,
          pdfStandardRaw: 'PDFX1A',
          pdfx4OutputIntent: 'fogra39',
          pdfx1aFlattenDpi: null,
          pdfx1aFlattenQuality: null,
        },
      });
      expect((mockGenerateDocumentPdf.mock.calls.at(-1)?.[0] as { pdfx1a: { qpdfCheck?: boolean } }).pdfx1a.qpdfCheck).toBe(false);

      process.env.PDFX4_QPDF_CHECK = 'true';
      await generatePressPdf({
        ...baseTarget,
        output: {
          enablePdf: false,
          enablePressPdf: true,
          enableTiff: false,
          enableCropMarks: false,
          enableBleedMarks: false,
          pdfTarget: null,
          pressPdfTarget: null,
          tiffTarget: null,
          pdfStandardRaw: 'PDFX4',
          pdfx4OutputIntent: 'fogra39',
          pdfx1aFlattenDpi: null,
          pdfx1aFlattenQuality: null,
        },
      });
      expect((mockGenerateDocumentPdf.mock.calls.at(-1)?.[0] as { pdfx: { qpdfCheck?: boolean } }).pdfx.qpdfCheck).toBe(true);

      process.env.PDFX4_QPDF_CHECK = 'false';
      await generatePressPdf({
        ...baseTarget,
        output: {
          enablePdf: false,
          enablePressPdf: true,
          enableTiff: false,
          enableCropMarks: false,
          enableBleedMarks: false,
          pdfTarget: null,
          pressPdfTarget: null,
          tiffTarget: null,
          pdfStandardRaw: 'PDFX4',
          pdfx4OutputIntent: 'fogra39',
          pdfx1aFlattenDpi: null,
          pdfx1aFlattenQuality: null,
        },
      });
      expect((mockGenerateDocumentPdf.mock.calls.at(-1)?.[0] as { pdfx: { qpdfCheck?: boolean } }).pdfx.qpdfCheck).toBe(false);
    } finally {
      if (prevX1a === undefined) delete process.env.PDFX1A_QPDF_CHECK;
      else process.env.PDFX1A_QPDF_CHECK = prevX1a;
      if (prevX4 === undefined) delete process.env.PDFX4_QPDF_CHECK;
      else process.env.PDFX4_QPDF_CHECK = prevX4;
    }
  });

  it('PDF/X-1a ICC 로드 실패 시 렌더·복사 없이 실패한다', async () => {
    mockLoadPdfx4OutputIntent.mockRejectedValue(new Error('missing icc'));
    await expect(generatePressPdf({
      ...baseTarget,
      output: {
        enablePdf: false,
        enablePressPdf: true,
        enableTiff: false,
        enableCropMarks: false,
        enableBleedMarks: false,
        pdfTarget: null,
        pressPdfTarget: { type: 'LOCAL', filename: 'press' },
        tiffTarget: null,
        pdfStandardRaw: 'PDFX1A',
        pdfx4OutputIntent: 'fogra39',
        pdfx1aFlattenDpi: null,
        pdfx1aFlattenQuality: null,
      },
    })).rejects.toThrow('missing icc');
    expect(mockGenerateDocumentPdf).not.toHaveBeenCalled();
    expect(mockCopyRaw).not.toHaveBeenCalled();
    expect(mockUpdateStatus).toHaveBeenCalledTimes(1);
  });

  it('납품 복사 실패 시 이미 저장된 press-pdf를 롤백 삭제하고 이후 재시도가 성공한다', async () => {
    mockParseOutputTarget.mockReturnValue({ type: 'LOCAL', filename: 'press' });
    mockLoadPdfx4OutputIntent.mockResolvedValue({ outputConditionIdentifier: 'FOGRA39', iccProfile: new Uint8Array([1]) });
    mockGenerateDocumentPdf.mockResolvedValue({ pdfPath: '/tmp/x4.pdf', pageCount: 1 });
    mockCopyRaw
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('delivery disk full'));
    mockDelete.mockRejectedValueOnce(new Error('delete warn'));

    const target: PrintControlTarget = {
      ...baseTarget,
      output: {
        enablePdf: true,
        enablePressPdf: true,
        enableTiff: false,
        enableCropMarks: false,
        enableBleedMarks: false,
        pdfTarget: null,
        pressPdfTarget: { type: 'LOCAL', filename: 'press' },
        tiffTarget: null,
        pdfStandardRaw: 'PDFX4',
        pdfx4OutputIntent: 'fogra39',
        pdfx1aFlattenDpi: null,
        pdfx1aFlattenQuality: null,
      },
    };

    await expect(generatePressPdf(target)).rejects.toThrow('delivery disk full');
    expect(mockDelete).toHaveBeenCalledTimes(1);
    const savedPressPath = mockCopyRaw.mock.calls[0]?.[0] as string;
    expect(mockDelete).toHaveBeenCalledWith(savedPressPath);
    expect(mockUpdateStatus).toHaveBeenCalledTimes(1);

    mockCopyRaw.mockReset();
    mockCopyRaw.mockResolvedValue(undefined);
    mockUpdateStatus.mockReset();
    mockUpdateStatus.mockResolvedValue(undefined);

    await generatePressPdf(target);
    expect(mockCopyRaw).toHaveBeenCalledTimes(2);
    expect(mockUpdateStatus).toHaveBeenLastCalledWith('pc-1', 'PDF', 1);
  });

  it('FTP 대상은 납품 복사를 건너뛰고 COMPLETE로 전이한다', async () => {
    mockParseOutputTarget.mockReturnValue({ type: 'FTP', filename: 'press' });
    await generatePressPdf({
      ...baseTarget,
      output: {
        enablePdf: false,
        enablePressPdf: true,
        enableTiff: false,
        enableCropMarks: false,
        enableBleedMarks: false,
        pdfTarget: null,
        pressPdfTarget: { type: 'FTP', filename: 'press', ftp_host: 'ftp.example.com', ftp_port: 21 },
        tiffTarget: null,
        pdfStandardRaw: 'NONE',
        pdfx4OutputIntent: null,
        pdfx1aFlattenDpi: null,
        pdfx1aFlattenQuality: null,
      },
    });
    expect(mockCopyRaw).toHaveBeenCalledTimes(1);
    expect(mockUpdateStatus).toHaveBeenLastCalledWith('pc-1', 'COMPLETE', 1);
  });

  it('성공 및 실패 시 실제 임시 PDF 파일을 정리한다', async () => {
    const x4Tmp = join(tmpdir(), `press-test-x4-${randomUUID()}.pdf`);
    const failTmp = join(tmpdir(), `press-test-fail-${randomUUID()}.pdf`);
    try {
      await writeFile(x4Tmp, 'x4');
      mockParseOutputTarget.mockReturnValue({ type: 'LOCAL', filename: 'press' });
      mockLoadPdfx4OutputIntent.mockResolvedValue({ outputConditionIdentifier: 'FOGRA39', iccProfile: new Uint8Array([1]) });
      mockGenerateDocumentPdf.mockResolvedValueOnce({ pdfPath: x4Tmp, pageCount: 1 });

      await generatePressPdf({
        ...baseTarget,
        output: {
          enablePdf: true,
          enablePressPdf: true,
          enableTiff: false,
          enableCropMarks: false,
          enableBleedMarks: false,
          pdfTarget: null,
          pressPdfTarget: { type: 'LOCAL', filename: 'press' },
          tiffTarget: null,
          pdfStandardRaw: 'PDFX4',
          pdfx4OutputIntent: 'fogra39',
        pdfx1aFlattenDpi: null,
        pdfx1aFlattenQuality: null,
        },
      });
      expect(mockParseOutputTarget).toHaveBeenCalledWith({ type: 'LOCAL', filename: 'press' });
      expect(existsSync(x4Tmp)).toBe(false);

      await writeFile(failTmp, 'fail');
      mockGenerateDocumentPdf.mockResolvedValueOnce({ pdfPath: failTmp, pageCount: 1 });
      mockCopyRaw.mockRejectedValueOnce(new Error('copy failed'));
      await expect(generatePressPdf(baseTarget)).rejects.toThrow('copy failed');
      expect(existsSync(failTmp)).toBe(false);
    } finally {
      await Promise.all([x4Tmp, failTmp].map((p) => unlink(p).catch(() => undefined)));
    }
  });

  it('기본 ICC 디렉터리는 패키지 icc/ 디렉터리를 해석한다', async () => {
    const actual = await vi.importActual<typeof import('@publix/pdf-renderer')>('@publix/pdf-renderer');
    const dir = actual.resolvePdfx4IccDir({ packageName: '@publix/cts-pdf-gen', fromUrl: import.meta.url });
    expect(dir.endsWith('/icc')).toBe(true);
    expect(existsSync(join(dir, 'ISOcoated_v2_eci.icc'))).toBe(true);
  });

  it('updateStatus가 일반 오류로 실패하면 저장된 모든 아티팩트를 롤백 삭제한다', async () => {
    mockParseOutputTarget.mockReturnValue({ type: 'LOCAL', filename: 'press' });
    mockUpdateStatus
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('db write failed'));

    await expect(generatePressPdf({
      ...baseTarget,
      output: {
        enablePdf: false,
        enablePressPdf: true,
        enableTiff: false,
        enableCropMarks: false,
        enableBleedMarks: false,
        pdfTarget: null,
        pressPdfTarget: { type: 'LOCAL', filename: 'press' },
        tiffTarget: null,
        pdfStandardRaw: 'NONE',
        pdfx4OutputIntent: null,
        pdfx1aFlattenDpi: null,
        pdfx1aFlattenQuality: null,
      },
    })).rejects.toThrow('db write failed');

    expect(mockCopyRaw).toHaveBeenCalledTimes(2);
    const pressSavedPath = mockCopyRaw.mock.calls[0]?.[0] as string;
    const outputSavedPath = mockCopyRaw.mock.calls[1]?.[0] as string;
    expect(mockDelete).toHaveBeenCalledTimes(2);
    expect(mockDelete).toHaveBeenCalledWith(pressSavedPath);
    expect(mockDelete).toHaveBeenCalledWith(outputSavedPath);
  });

  it('updateStatus가 P2025로 실패하면 최신 버전 파일을 보호하기 위해 삭제하지 않는다', async () => {
    mockParseOutputTarget.mockReturnValue({ type: 'LOCAL', filename: 'press' });
    const notFoundError = Object.assign(new Error('record not found'), { code: 'P2025' });
    mockUpdateStatus
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(notFoundError);

    await expect(generatePressPdf({
      ...baseTarget,
      output: {
        enablePdf: false,
        enablePressPdf: true,
        enableTiff: false,
        enableCropMarks: false,
        enableBleedMarks: false,
        pdfTarget: null,
        pressPdfTarget: { type: 'LOCAL', filename: 'press' },
        tiffTarget: null,
        pdfStandardRaw: 'NONE',
        pdfx4OutputIntent: null,
        pdfx1aFlattenDpi: null,
        pdfx1aFlattenQuality: null,
      },
    })).rejects.toBe(notFoundError);

    expect(mockCopyRaw).toHaveBeenCalledTimes(2);
    expect(mockDelete).not.toHaveBeenCalled();
  });

  it('공백 PDFX4_ICC_DIR은 기본 resolvePdfx4IccDir 경로로 폴백한다', async () => {
    const previous = process.env.PDFX4_ICC_DIR;
    process.env.PDFX4_ICC_DIR = '   ';
    mockLoadPdfx4OutputIntent.mockResolvedValue({ outputConditionIdentifier: 'FOGRA39', iccProfile: new Uint8Array([1]) });
    try {
      await generatePressPdf({
        ...baseTarget,
        output: {
          enablePdf: false,
          enablePressPdf: true,
          enableTiff: false,
          enableCropMarks: false,
          enableBleedMarks: false,
          pdfTarget: null,
          pressPdfTarget: null,
          tiffTarget: null,
          pdfStandardRaw: 'PDFX4',
          pdfx4OutputIntent: 'fogra39',
        pdfx1aFlattenDpi: null,
        pdfx1aFlattenQuality: null,
        },
      });
    } finally {
      if (previous === undefined) delete process.env.PDFX4_ICC_DIR;
      else process.env.PDFX4_ICC_DIR = previous;
    }
    expect(mockResolvePdfx4IccDir).toHaveBeenCalledTimes(1);
    expect(mockLoadPdfx4OutputIntent).toHaveBeenCalledWith({
      presetId: 'fogra39',
      iccDir: '/mock/icc',
    });
  });

  it('커스텀 PDFX4_ICC_DIR 환경변수를 사용하고, pressPdfTarget=null은 저장·납품 복사 생략, FTP는 렌더링 전에 거부한다', async () => {
    const previous = process.env.PDFX4_ICC_DIR;
    process.env.PDFX4_ICC_DIR = '/custom/icc';
    mockLoadPdfx4OutputIntent.mockResolvedValue({ outputConditionIdentifier: 'FOGRA39', iccProfile: new Uint8Array([1]) });
    try {
      // PDFX4 + enablePdf=true + pressPdfTarget=null -> stores press-pdf, skips delivery copy
      mockParseOutputTarget.mockReturnValueOnce(null);
      mockGenerateDocumentPdf.mockResolvedValueOnce({ pdfPath: '/tmp/x4-null.pdf', pageCount: 1 });
      await generatePressPdf({
        ...baseTarget,
        output: {
          enablePdf: true,
          enablePressPdf: true,
          enableTiff: false,
          enableCropMarks: false,
          enableBleedMarks: false,
          pdfTarget: null,
          pressPdfTarget: null,
          tiffTarget: null,
          pdfStandardRaw: 'PDFX4',
          pdfx4OutputIntent: 'fogra39',
        pdfx1aFlattenDpi: null,
        pdfx1aFlattenQuality: null,
        },
      });
      expect(mockLoadPdfx4OutputIntent).toHaveBeenCalledWith({
        presetId: 'fogra39',
        iccDir: '/custom/icc',
      });
      expect(mockGenerateDocumentPdf).toHaveBeenCalledTimes(1);
      expect(mockCopyRaw).toHaveBeenCalledTimes(1);
      expect(mockCopyRaw).toHaveBeenNthCalledWith(
        1,
        'press-pdf/comp-1/2026/11/29/pc-1.pdf',
        '/tmp/x4-null.pdf',
      );
      expect(mockUpdateStatus).toHaveBeenLastCalledWith('pc-1', 'PDF', 1);

      // PDFX4 + FTP -> rejected fail-fast before rendering/storage copy/rollback.
      mockGenerateDocumentPdf.mockClear();
      mockCopyRaw.mockClear();
      mockUpdateStatus.mockClear();
      mockDelete.mockClear();
      mockParseOutputTarget.mockReturnValueOnce({ type: 'FTP', filename: 'press' });
      await expect(generatePressPdf({
        ...baseTarget,
        output: {
          enablePdf: true,
          enablePressPdf: true,
          enableTiff: false,
          enableCropMarks: true,
          enableBleedMarks: false,
          pdfTarget: null,
          pressPdfTarget: { type: 'FTP', filename: 'press' },
          tiffTarget: null,
          pdfStandardRaw: 'PDFX4',
          pdfx4OutputIntent: 'fogra39',
          pdfx1aFlattenDpi: null,
          pdfx1aFlattenQuality: null,
        },
      })).rejects.toThrow(/FTP delivery target is not implemented for PDFX4/);
      expect(mockGenerateDocumentPdf).not.toHaveBeenCalled();
      expect(mockCopyRaw).not.toHaveBeenCalled();
      expect(mockDelete).not.toHaveBeenCalled();
      expect(mockUpdateStatus).toHaveBeenLastCalledWith('pc-1', 'PRESS_PDF_GEN', 1);

      // PDFX1A + FTP -> also rejected fail-fast before rendering/storage copy/rollback.
      mockGenerateDocumentPdf.mockClear();
      mockCopyRaw.mockClear();
      mockUpdateStatus.mockClear();
      mockDelete.mockClear();
      mockParseOutputTarget.mockReturnValueOnce({ type: 'FTP', filename: 'press' });
      await expect(generatePressPdf({
        ...baseTarget,
        output: {
          enablePdf: true,
          enablePressPdf: true,
          enableTiff: false,
          enableCropMarks: false,
          enableBleedMarks: false,
          pdfTarget: null,
          pressPdfTarget: { type: 'FTP', filename: 'press' },
          tiffTarget: null,
          pdfStandardRaw: 'PDFX1A',
          pdfx4OutputIntent: 'fogra39',
          pdfx1aFlattenDpi: null,
          pdfx1aFlattenQuality: null,
        },
      })).rejects.toThrow(/FTP delivery target is not implemented for PDFX1A/);
      expect(mockGenerateDocumentPdf).not.toHaveBeenCalled();
      expect(mockCopyRaw).not.toHaveBeenCalled();
      expect(mockDelete).not.toHaveBeenCalled();
      expect(mockUpdateStatus).toHaveBeenLastCalledWith('pc-1', 'PRESS_PDF_GEN', 1);
    } finally {
      if (previous === undefined) delete process.env.PDFX4_ICC_DIR;
      else process.env.PDFX4_ICC_DIR = previous;
    }
  });

  it('throws when pressPdfTarget is non-null but unparseable', async () => {
    mockParseOutputTarget.mockReturnValueOnce(null);
    await expect(generatePressPdf({
      ...baseTarget,
      output: {
        enablePdf: false,
        enablePressPdf: true,
        enableTiff: false,
        enableCropMarks: false,
        enableBleedMarks: false,
        pdfTarget: null,
        pressPdfTarget: { type: 'INVALID' },
        tiffTarget: null,
        pdfStandardRaw: 'NONE',
        pdfx4OutputIntent: null,
        pdfx1aFlattenDpi: null,
        pdfx1aFlattenQuality: null,
      },
    })).rejects.toThrow(/Invalid pressPdfTarget configuration/);
  });

  it('rejects a delivery filename that escapes the press output directory', async () => {
    mockParseOutputTarget.mockReturnValueOnce({ type: 'LOCAL', filename: '../escape' });
    mockBuildFilename.mockReturnValueOnce('../escape');
    await expect(generatePressPdf({
      ...baseTarget,
      output: {
        enablePdf: false,
        enablePressPdf: true,
        enableTiff: false,
        enableCropMarks: false,
        enableBleedMarks: false,
        pdfTarget: null,
        pressPdfTarget: { type: 'LOCAL', filename: '../escape' },
        tiffTarget: null,
        pdfStandardRaw: 'NONE',
        pdfx4OutputIntent: null,
        pdfx1aFlattenDpi: null,
        pdfx1aFlattenQuality: null,
      },
    })).rejects.toThrow(/escapes output directory/);
  });

  it('parseOutputTarget rejects empty or whitespace-only filenames so press never writes .pdf', async () => {
    const actualOutputTarget = await vi.importActual<typeof import('../lib/output-target.js')>(
      '../lib/output-target.js',
    );
    expect(actualOutputTarget.parseOutputTarget({ type: 'LOCAL', filename: '' })).toBeNull();
    expect(actualOutputTarget.parseOutputTarget({ type: 'LOCAL', filename: '   ' })).toBeNull();
    expect(actualOutputTarget.parseOutputTarget({ type: 'FTP', filename: '\t\n' })).toBeNull();
    expect(actualOutputTarget.parseOutputTarget({ type: 'LOCAL', filename: '%M_%P' })).toEqual({
      type: 'LOCAL',
      filename: '%M_%P',
    });
    expect(actualOutputTarget.parseOutputTarget({ type: 'LOCAL', filename: '  %M_%P  ' })).toEqual({
      type: 'LOCAL',
      filename: '%M_%P',
    });

    mockParseOutputTarget.mockImplementationOnce(actualOutputTarget.parseOutputTarget);
    await expect(generatePressPdf({
      ...baseTarget,
      output: {
        enablePdf: false,
        enablePressPdf: true,
        enableTiff: false,
        enableCropMarks: false,
        enableBleedMarks: false,
        pdfTarget: null,
        pressPdfTarget: { type: 'LOCAL', filename: '   ' },
        tiffTarget: null,
        pdfStandardRaw: 'NONE',
        pdfx4OutputIntent: null,
        pdfx1aFlattenDpi: null,
        pdfx1aFlattenQuality: null,
      },
    })).rejects.toThrow(/Invalid pressPdfTarget configuration/);
  });

  it('marks a job with corrupt pdfStandardRaw as ERROR and continues runPress to the next job', async () => {
    const corruptTarget: PrintControlTarget = {
      ...baseTarget,
      uid: 'pc-corrupt',
      output: {
        enablePdf: false,
        enablePressPdf: true,
        enableTiff: false,
        enableCropMarks: false,
        enableBleedMarks: false,
        pdfTarget: null,
        pressPdfTarget: null,
        tiffTarget: null,
        pdfStandardRaw: 'PDFX3',
        pdfx4OutputIntent: null,
        pdfx1aFlattenDpi: null,
        pdfx1aFlattenQuality: null,
      },
    };
    const validTarget: PrintControlTarget = {
      ...baseTarget,
      uid: 'pc-valid',
      output: {
        enablePdf: false,
        enablePressPdf: true,
        enableTiff: false,
        enableCropMarks: false,
        enableBleedMarks: false,
        pdfTarget: null,
        pressPdfTarget: null,
        tiffTarget: null,
        pdfStandardRaw: 'NONE',
        pdfx4OutputIntent: null,
        pdfx1aFlattenDpi: null,
        pdfx1aFlattenQuality: null,
      },
    };
    const stopLoop = new Error('stop-loop');
    mockFetchPrintControl
      .mockResolvedValueOnce(corruptTarget)
      .mockResolvedValueOnce(validTarget)
      .mockRejectedValueOnce(stopLoop);

    await expect(runPress()).rejects.toBe(stopLoop);
    expect(mockUpdateStatusWithError).toHaveBeenCalledWith('pc-corrupt', 1);
    expect(mockUpdateStatus).toHaveBeenCalledWith('pc-valid', 'COMPLETE', 1);
  });

  it('allows filenames starting with double dots like ..edition while rejecting traversal', async () => {
    mockParseOutputTarget.mockReturnValueOnce({ type: 'LOCAL', filename: '..edition' });
    mockBuildFilename.mockReturnValueOnce('..edition');
    await generatePressPdf({
      ...baseTarget,
      output: {
        enablePdf: false,
        enablePressPdf: true,
        enableTiff: false,
        enableCropMarks: false,
        enableBleedMarks: false,
        pdfTarget: null,
        pressPdfTarget: { type: 'LOCAL', filename: '..edition' },
        tiffTarget: null,
        pdfStandardRaw: 'NONE',
        pdfx4OutputIntent: null,
        pdfx1aFlattenDpi: null,
        pdfx1aFlattenQuality: null,
      },
    });
    expect(String(mockCopyRaw.mock.calls[1]?.[0])).toContain('..edition.pdf');
  });

  it('buildFilename rejects unsafe templates/empty expansions and avoids double-expansion', async () => {
    const actualOutputTarget = await vi.importActual<typeof import('../lib/output-target.js')>(
      '../lib/output-target.js',
    );
    expect(() => actualOutputTarget.buildFilename(baseTarget, '../escape')).toThrow(/invalid path segment/);
    expect(() => actualOutputTarget.buildFilename(baseTarget, '/abs/file')).toThrow(/must not be absolute/);
    expect(() => actualOutputTarget.buildFilename(baseTarget, 'bad:name')).toThrow(/unsafe characters/);
    expect(() => actualOutputTarget.buildFilename(baseTarget, 'bad\x00name')).toThrow(/unsafe characters/);
    expect(() => actualOutputTarget.buildFilename({ ...baseTarget, adRegionCode: '' }, '%A')).toThrow(/empty/);
    expect(actualOutputTarget.buildFilename(baseTarget, '..edition_%YYYY')).toBe('..edition_2026');
    expect(
      actualOutputTarget.buildFilename({ ...baseTarget, adRegionCode: '%YYYY' }, '%A_%YYYY'),
    ).toBe('%YYYY_2026');
  });
});

describe('WP-16: assumeSrgbForUntaggedRgb / rejectLegacyAi propagation', () => {
  const targetWithPdfx = (outputOverrides: Record<string, unknown> = {}) => ({
    ...baseTarget,
    output: {
      enablePdf: false,
      enablePressPdf: true,
      enableTiff: false,
      enableCropMarks: false,
      enableBleedMarks: false,
      pdfTarget: null,
      pressPdfTarget: { type: 'LOCAL', filename: 'press' },
      tiffTarget: null,
      pdfStandardRaw: 'PDFX4',
      pdfx4OutputIntent: 'fogra39',
      pdfx1aFlattenDpi: null,
      pdfx1aFlattenQuality: null,
      ...outputOverrides,
    },
  });

  it('defaults to assumeSrgbForUntaggedRgb=true and rejectLegacyAi=false, with env and output overrides', async () => {
    mockParseOutputTarget.mockReturnValue({ type: 'LOCAL', filename: 'press' });
    mockLoadPdfx4OutputIntent.mockResolvedValue({ outputConditionIdentifier: 'FOGRA39', iccProfile: new Uint8Array([1]) });
    mockGenerateDocumentPdf.mockResolvedValue({ pdfPath: '/tmp/x4-options.pdf', pageCount: 1 });
    const prevAssume = process.env.PDFX4_ASSUME_SRGB_FOR_UNTAGGED_RGB;
    const prevReject = process.env.PDFX4_REJECT_LEGACY_AI;
    try {
      delete process.env.PDFX4_ASSUME_SRGB_FOR_UNTAGGED_RGB;
      delete process.env.PDFX4_REJECT_LEGACY_AI;
      await generatePressPdf(targetWithPdfx());
      let renderArg = mockGenerateDocumentPdf.mock.calls[0]?.[0] as Record<string, unknown>;
      expect(renderArg.pdfx).toEqual(expect.objectContaining({
        assumeSrgbForUntaggedRgb: true,
        rejectLegacyAi: false,
      }));

      process.env.PDFX4_ASSUME_SRGB_FOR_UNTAGGED_RGB = 'false';
      process.env.PDFX4_REJECT_LEGACY_AI = 'true';
      mockGenerateDocumentPdf.mockClear();
      await generatePressPdf(targetWithPdfx());
      renderArg = mockGenerateDocumentPdf.mock.calls[0]?.[0] as Record<string, unknown>;
      expect(renderArg.pdfx).toEqual(expect.objectContaining({
        assumeSrgbForUntaggedRgb: false,
        rejectLegacyAi: true,
      }));

      process.env.PDFX4_ASSUME_SRGB_FOR_UNTAGGED_RGB = 'false';
      process.env.PDFX4_REJECT_LEGACY_AI = 'false';
      mockGenerateDocumentPdf.mockClear();
      await generatePressPdf(targetWithPdfx({
        assumeSrgbForUntaggedRgb: true,
        rejectLegacyAi: true,
      }));
      renderArg = mockGenerateDocumentPdf.mock.calls[0]?.[0] as Record<string, unknown>;
      expect(renderArg.pdfx).toEqual(expect.objectContaining({
        assumeSrgbForUntaggedRgb: true,
        rejectLegacyAi: true,
      }));
    } finally {
      if (prevAssume === undefined) delete process.env.PDFX4_ASSUME_SRGB_FOR_UNTAGGED_RGB;
      else process.env.PDFX4_ASSUME_SRGB_FOR_UNTAGGED_RGB = prevAssume;
      if (prevReject === undefined) delete process.env.PDFX4_REJECT_LEGACY_AI;
      else process.env.PDFX4_REJECT_LEGACY_AI = prevReject;
    }
  });

  it('X1A-F09: PDFX1A_* env vars take precedence over PDFX4_* fallbacks for PDF/X-1a targets', async () => {
    mockParseOutputTarget.mockReturnValue({ type: 'LOCAL', filename: 'press' });
    mockLoadPdfx4OutputIntent.mockResolvedValue({ outputConditionIdentifier: 'FOGRA39', iccProfile: new Uint8Array([1]) });
    mockGenerateDocumentPdf.mockResolvedValue({ pdfPath: '/tmp/x1a-env.pdf', pageCount: 1 });
    const keys = [
      'PDFX1A_ASSUME_SRGB_FOR_UNTAGGED_RGB',
      'PDFX4_ASSUME_SRGB_FOR_UNTAGGED_RGB',
      'PDFX1A_REJECT_LEGACY_AI',
      'PDFX4_REJECT_LEGACY_AI',
    ] as const;
    const previous = new Map<string, string | undefined>();
    for (const key of keys) previous.set(key, process.env[key]);
    try {
      for (const key of keys) delete process.env[key];
      process.env.PDFX4_ASSUME_SRGB_FOR_UNTAGGED_RGB = 'true';
      process.env.PDFX4_REJECT_LEGACY_AI = 'false';
      process.env.PDFX1A_ASSUME_SRGB_FOR_UNTAGGED_RGB = 'false';
      process.env.PDFX1A_REJECT_LEGACY_AI = 'true';

      await generatePressPdf(targetWithPdfx({ pdfStandardRaw: 'PDFX1A' }));
      let renderArg = mockGenerateDocumentPdf.mock.calls[0]?.[0] as { pdfx1a?: Record<string, unknown> };
      expect(renderArg.pdfx1a).toEqual(expect.objectContaining({
        assumeSrgbForUntaggedRgb: false,
        rejectLegacyAi: true,
      }));

      delete process.env.PDFX1A_ASSUME_SRGB_FOR_UNTAGGED_RGB;
      delete process.env.PDFX1A_REJECT_LEGACY_AI;
      mockGenerateDocumentPdf.mockClear();
      await generatePressPdf(targetWithPdfx({ pdfStandardRaw: 'PDFX1A' }));
      renderArg = mockGenerateDocumentPdf.mock.calls[0]?.[0] as { pdfx1a?: Record<string, unknown> };
      expect(renderArg.pdfx1a).toEqual(expect.objectContaining({
        assumeSrgbForUntaggedRgb: true,
        rejectLegacyAi: false,
      }));

      process.env.PDFX1A_ASSUME_SRGB_FOR_UNTAGGED_RGB = 'false';
      process.env.PDFX1A_REJECT_LEGACY_AI = 'true';
      mockGenerateDocumentPdf.mockClear();
      await generatePressPdf(targetWithPdfx({ pdfStandardRaw: 'PDFX4' }));
      const x4Arg = mockGenerateDocumentPdf.mock.calls[0]?.[0] as { pdfx?: Record<string, unknown> };
      expect(x4Arg.pdfx).toEqual(expect.objectContaining({
        assumeSrgbForUntaggedRgb: true,
        rejectLegacyAi: false,
      }));
    } finally {
      for (const key of keys) {
        const prev = previous.get(key);
        if (prev === undefined) delete process.env[key];
        else process.env[key] = prev;
      }
    }
  });

  it('EX-15: propagates jpxPolicy from output override/env and defaults to reencode', async () => {
    mockParseOutputTarget.mockReturnValue({ type: 'LOCAL', filename: 'press' });
    mockLoadPdfx4OutputIntent.mockResolvedValue({ outputConditionIdentifier: 'FOGRA39', iccProfile: new Uint8Array([1]) });
    mockGenerateDocumentPdf.mockResolvedValue({ pdfPath: '/tmp/x4-jpx.pdf', pageCount: 1 });
    const prevJpx = process.env.PDFX4_JPX_POLICY;
    try {
      delete process.env.PDFX4_JPX_POLICY;
      await generatePressPdf(targetWithPdfx());
      let renderArg = mockGenerateDocumentPdf.mock.calls[0]?.[0] as { pdfx?: Record<string, unknown> };
      expect(renderArg.pdfx?.jpxPolicy).toBe('reencode');

      process.env.PDFX4_JPX_POLICY = ' preserve ';
      mockGenerateDocumentPdf.mockClear();
      await generatePressPdf(targetWithPdfx());
      renderArg = mockGenerateDocumentPdf.mock.calls[0]?.[0] as { pdfx?: Record<string, unknown> };
      expect(renderArg.pdfx?.jpxPolicy).toBe('preserve');

      mockGenerateDocumentPdf.mockClear();
      await generatePressPdf(targetWithPdfx({ jpxPolicy: 'reencode' }));
      renderArg = mockGenerateDocumentPdf.mock.calls[0]?.[0] as { pdfx?: Record<string, unknown> };
      expect(renderArg.pdfx?.jpxPolicy).toBe('reencode');
    } finally {
      if (prevJpx === undefined) delete process.env.PDFX4_JPX_POLICY;
      else process.env.PDFX4_JPX_POLICY = prevJpx;
    }
  });

  it('FC-13: parses trimmed/case-insensitive boolean env values and warns on invalid values', async () => {
    mockParseOutputTarget.mockReturnValue({ type: 'LOCAL', filename: 'press' });
    mockLoadPdfx4OutputIntent.mockResolvedValue({ outputConditionIdentifier: 'FOGRA39', iccProfile: new Uint8Array([1]) });
    mockGenerateDocumentPdf.mockResolvedValue({ pdfPath: '/tmp/x4-bool.pdf', pageCount: 1 });
    const prevAssume = process.env.PDFX4_ASSUME_SRGB_FOR_UNTAGGED_RGB;
    const prevReject = process.env.PDFX4_REJECT_LEGACY_AI;
    try {
      delete process.env.PDFX4_REJECT_LEGACY_AI;
      const cases: Array<[string, boolean]> = [
        [' true ', true],
        ['TRUE', true],
        ['1', true],
        ['false', false],
        ['0', false],
        [' FAlSe ', false],
      ];
      for (const [rawValue, expected] of cases) {
        process.env.PDFX4_ASSUME_SRGB_FOR_UNTAGGED_RGB = rawValue;
        mockGenerateDocumentPdf.mockClear();
        await generatePressPdf(targetWithPdfx());
        const renderArg = mockGenerateDocumentPdf.mock.calls[0]?.[0] as { pdfx?: Record<string, unknown> };
        expect(renderArg.pdfx?.assumeSrgbForUntaggedRgb).toBe(expected);
      }

      process.env.PDFX4_ASSUME_SRGB_FOR_UNTAGGED_RGB = 'invalid';
      mockGenerateDocumentPdf.mockClear();
      await generatePressPdf(targetWithPdfx());
      const renderArg = mockGenerateDocumentPdf.mock.calls[0]?.[0] as { pdfx?: Record<string, unknown> };
      expect(renderArg.pdfx?.assumeSrgbForUntaggedRgb).toBe(true);
      expect(mockLoggerWarn).toHaveBeenCalledWith(
        'Invalid boolean environment variable; falling back to default',
        expect.objectContaining({
          envName: 'PDFX4_ASSUME_SRGB_FOR_UNTAGGED_RGB',
          value: 'invalid',
          defaultValue: true,
        }),
      );
    } finally {
      if (prevAssume === undefined) delete process.env.PDFX4_ASSUME_SRGB_FOR_UNTAGGED_RGB;
      else process.env.PDFX4_ASSUME_SRGB_FOR_UNTAGGED_RGB = prevAssume;
      if (prevReject === undefined) delete process.env.PDFX4_REJECT_LEGACY_AI;
      else process.env.PDFX4_REJECT_LEGACY_AI = prevReject;
    }
  });
});
