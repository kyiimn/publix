import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { PrintControlTarget } from '../lib/print-control.js';

const mockReadPrintControlFile = vi.fn();
const mockGenerateDocumentPdf = vi.fn();
const mockCopyRaw = vi.fn();
const mockUpdateStatus = vi.fn();

vi.mock('../lib/print-control.js', () => ({
  fetchPrintControl: vi.fn(),
  readPrintControlFile: mockReadPrintControlFile,
}));

vi.mock('../document-pdf/index.js', () => ({
  generateDocumentPdf: mockGenerateDocumentPdf,
}));

vi.mock('../lib/storage.js', () => ({
  storage: {
    copyRaw: mockCopyRaw,
  },
}));

vi.mock('../lib/output-target.js', () => ({
  parseOutputTarget: vi.fn(() => null),
  buildFilename: vi.fn(() => 'out'),
  updateStatus: mockUpdateStatus,
  updateStatusWithError: vi.fn(),
  sleep: vi.fn(),
}));

const { generatePressPdf } = await import('./press.js');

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
  vi.clearAllMocks();
  mockReadPrintControlFile.mockResolvedValue(fakePageData);
  mockGenerateDocumentPdf.mockResolvedValue({ pdfPath: '/tmp/out.pdf' });
  mockCopyRaw.mockResolvedValue(undefined);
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
      },
    });
    const secondArg = mockGenerateDocumentPdf.mock.calls[0]?.[0] as Record<string, unknown>;
    expect('printMarks' in secondArg).toBe(false);
  });
});
