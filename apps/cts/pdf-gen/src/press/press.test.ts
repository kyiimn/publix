import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { PrintControlTarget } from '../lib/print-control.js';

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

  it('PDF/X-4 press+PC: 독립 입력으로 두 번 렌더링하고 일반 PDF는 press-pdf, X-4는 press 납품에 쓴다', async () => {
    mockParseOutputTarget.mockReturnValueOnce({ type: 'LOCAL', filename: 'press' });
    mockLoadPdfx4OutputIntent.mockResolvedValue({ outputConditionIdentifier: 'FOGRA39', iccProfile: new Uint8Array([1]) });
    const renderInputs: Array<Record<string, unknown>> = [];
    mockGenerateDocumentPdf.mockImplementation(async (input: Record<string, unknown>) => {
      renderInputs.push(input);
      return { pdfPath: input.pdfx !== undefined ? '/tmp/x4.pdf' : '/tmp/general.pdf', pageCount: 1 };
    });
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
      },
    });
    expect(renderInputs).toHaveLength(2);
    expect(renderInputs[0]?.pageData).not.toBe(renderInputs[1]?.pageData);
    expect(renderInputs[0]?.pageData).not.toBe(fakePageData);
    expect(renderInputs[0]?.pdfx).toBeUndefined();
    expect(renderInputs[1]?.pdfx).toEqual({
      outputIntent: { outputConditionIdentifier: 'FOGRA39', iccProfile: new Uint8Array([1]) },
      documentTitle: 'pc-1',
      documentKey: 'pc-1@1',
    });
    // press-pdf 저장은 PC 변환용 일반 PDF
    expect(mockCopyRaw.mock.calls[0]?.[1]).toBe('/tmp/general.pdf');
    // press 납품은 검증된 PDF/X-4
    expect(mockCopyRaw.mock.calls[1]?.[1]).toBe('/tmp/x4.pdf');
    expect(mockUpdateStatus).toHaveBeenLastCalledWith('pc-1', 'PDF', 1);
  });

  it('PDF/X-4 렌더 실패 시 완료 전이·납품 복사 없이 실패한다', async () => {
    mockParseOutputTarget.mockReturnValue({ type: 'LOCAL', filename: 'press' });
    mockLoadPdfx4OutputIntent.mockResolvedValue({ outputConditionIdentifier: 'FOGRA39', iccProfile: new Uint8Array([1]) });
    mockGenerateDocumentPdf.mockResolvedValueOnce({ pdfPath: '/tmp/general.pdf', pageCount: 1 }).mockRejectedValueOnce(new Error('x4 fail'));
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
      },
    })).rejects.toThrow('PDF/X-4 output requires pdfx4OutputIntent (uid=pc-1)');
    expect(mockGenerateDocumentPdf).not.toHaveBeenCalled();
    expect(mockCopyRaw).not.toHaveBeenCalled();
  });

  it('납품 복사 실패 시 이미 저장된 press-pdf를 롤백 삭제하고 이후 재시도가 성공한다', async () => {
    mockParseOutputTarget.mockReturnValue({ type: 'LOCAL', filename: 'press' });
    mockLoadPdfx4OutputIntent.mockResolvedValue({ outputConditionIdentifier: 'FOGRA39', iccProfile: new Uint8Array([1]) });
    mockGenerateDocumentPdf
      .mockResolvedValueOnce({ pdfPath: '/tmp/general-1.pdf', pageCount: 1 })
      .mockResolvedValueOnce({ pdfPath: '/tmp/x4-1.pdf', pageCount: 1 });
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
    mockGenerateDocumentPdf
      .mockResolvedValueOnce({ pdfPath: '/tmp/general-2.pdf', pageCount: 1 })
      .mockResolvedValueOnce({ pdfPath: '/tmp/x4-2.pdf', pageCount: 1 });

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
      },
    });
    expect(mockCopyRaw).toHaveBeenCalledTimes(1);
    expect(mockUpdateStatus).toHaveBeenLastCalledWith('pc-1', 'COMPLETE', 1);
  });

  it('성공 및 실패 시 실제 임시 PDF 파일을 정리한다', async () => {
    const generalTmp = join(tmpdir(), `press-test-general-${randomUUID()}.pdf`);
    const x4Tmp = join(tmpdir(), `press-test-x4-${randomUUID()}.pdf`);
    const failTmp = join(tmpdir(), `press-test-fail-${randomUUID()}.pdf`);
    try {
      await writeFile(generalTmp, 'general');
      await writeFile(x4Tmp, 'x4');
      mockParseOutputTarget.mockReturnValue({ type: 'LOCAL', filename: 'press' });
      mockLoadPdfx4OutputIntent.mockResolvedValue({ outputConditionIdentifier: 'FOGRA39', iccProfile: new Uint8Array([1]) });
      mockGenerateDocumentPdf
        .mockResolvedValueOnce({ pdfPath: generalTmp, pageCount: 1 })
        .mockResolvedValueOnce({ pdfPath: x4Tmp, pageCount: 1 });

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
        },
      });
      expect(mockParseOutputTarget).toHaveBeenCalledWith({ type: 'LOCAL', filename: 'press' });
      expect(existsSync(generalTmp)).toBe(false);
      expect(existsSync(x4Tmp)).toBe(false);

      await writeFile(failTmp, 'fail');
      mockGenerateDocumentPdf.mockResolvedValueOnce({ pdfPath: failTmp, pageCount: 1 });
      mockCopyRaw.mockRejectedValueOnce(new Error('copy failed'));
      await expect(generatePressPdf(baseTarget)).rejects.toThrow('copy failed');
      expect(existsSync(failTmp)).toBe(false);
    } finally {
      await Promise.all([generalTmp, x4Tmp, failTmp].map((p) => unlink(p).catch(() => undefined)));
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

  it('커스텀 PDFX4_ICC_DIR 환경변수를 사용하고, pressPdfTarget=null/FTP·printMarks 복제 독립성을 보장한다', async () => {
    const previous = process.env.PDFX4_ICC_DIR;
    process.env.PDFX4_ICC_DIR = '/custom/icc';
    mockLoadPdfx4OutputIntent.mockResolvedValue({ outputConditionIdentifier: 'FOGRA39', iccProfile: new Uint8Array([1]) });
    try {
      // PDFX4 + enablePdf=true + pressPdfTarget=null -> throws
      mockParseOutputTarget.mockReturnValueOnce(null);
      await expect(generatePressPdf({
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
        },
      })).rejects.toThrow(/pressPdfTarget/);
      expect(mockLoadPdfx4OutputIntent).toHaveBeenCalledWith({
        presetId: 'fogra39',
        iccDir: '/custom/icc',
      });

      // PDFX4 + enablePdf=true + FTP -> renders both and skips local delivery copy
      mockParseOutputTarget.mockReturnValueOnce({ type: 'FTP', filename: 'press' });
      const renderInputs: Array<Record<string, unknown>> = [];
      mockGenerateDocumentPdf.mockImplementation(async (input: Record<string, unknown>) => {
        renderInputs.push(input);
        return { pdfPath: input.pdfx !== undefined ? '/tmp/x4.pdf' : '/tmp/general.pdf', pageCount: 1 };
      });
      await generatePressPdf({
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
        },
      });
      expect(renderInputs).toHaveLength(2);
      expect(renderInputs[0]?.printMarks).not.toBe(renderInputs[1]?.printMarks);
      expect(renderInputs[0]?.printMarks).toEqual({ cropMarks: true, bleedMarks: false });
      expect(renderInputs[1]?.printMarks).toEqual({ cropMarks: true, bleedMarks: false });
      expect(mockCopyRaw).toHaveBeenCalledTimes(2);
      expect(mockCopyRaw).toHaveBeenNthCalledWith(
        1,
        'press-pdf/comp-1/2026/11/29/pc-1.pdf',
        '/tmp/general.pdf',
      );
      expect(mockCopyRaw).toHaveBeenNthCalledWith(
        2,
        'press-pdf/comp-1/2026/11/29/pc-1-pdfx4.pdf',
        '/tmp/x4.pdf',
      );
      expect(mockUpdateStatus).toHaveBeenLastCalledWith('pc-1', 'PDF', 1);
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
