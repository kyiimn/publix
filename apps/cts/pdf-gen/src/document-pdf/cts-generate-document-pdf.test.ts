import { describe, expect, it, vi, beforeEach } from 'vitest';
import type { DocumentData } from 'layout-element/engine';
import type { Pdfx1aOptions, Pdfx4Options } from '@publix/pdf-renderer';

const mockProviderInstance = { provider: true };
const mockGenerateCore = vi.fn();
const mockCreateProvider = vi.fn(() => mockProviderInstance);

vi.mock('@publix/pdf-renderer', () => ({
  generateDocumentPdf: mockGenerateCore,
}));

vi.mock('./cts-pdf-resource-provider.js', () => ({
  createCtsPdfResourceProvider: mockCreateProvider,
}));

const { generateDocumentPdf } = await import('./cts-generate-document-pdf.js');

const fakePageData = { width: 210, height: 297, columns: 1, gap: 0, pages: [] } as unknown as DocumentData;
const pdfxOptions: Pdfx4Options = {
  outputIntent: {
    outputConditionIdentifier: 'FOGRA39',
    registryName: 'http://www.color.org',
    iccProfile: new Uint8Array([1, 2, 3]),
  },
  documentTitle: 'job-1',
  documentKey: 'job-1@2',
};

const pdfx1aOptions: Pdfx1aOptions = {
  outputIntent: {
    outputConditionIdentifier: 'FOGRA39',
    iccProfile: new Uint8Array([1, 2, 3]),
  },
  documentTitle: 'job-1',
  documentKey: 'job-1@2',
  flatten: { dpi: 300, quality: 100 },
};

beforeEach(() => {
  vi.clearAllMocks();
  mockGenerateCore.mockResolvedValue({ pdfPath: '/tmp/out.pdf', pageCount: 3 });
});

describe('cts-generate-document-pdf wrapper', () => {
  it('passes printMarks and pdfx options to the core renderer', async () => {
    const result = await generateDocumentPdf({
      companyUid: 'comp-1',
      pageData: fakePageData,
      printMarks: { cropMarks: true },
      pdfx: pdfxOptions,
    });
    expect(result.pdfPath).toBe('/tmp/out.pdf');
    expect(result.pageCount).toBe(3);
    expect(mockCreateProvider).toHaveBeenCalledWith('comp-1');
    expect(mockGenerateCore).toHaveBeenCalledWith(expect.objectContaining({
      pageData: fakePageData,
      provider: mockProviderInstance,
      printMarks: { cropMarks: true },
      pdfx: pdfxOptions,
    }));
  });

  it('omits pdfx for normal output', async () => {
    await generateDocumentPdf({ companyUid: 'comp-1', pageData: fakePageData });
    const arg = mockGenerateCore.mock.calls[0]?.[0] as Record<string, unknown>;
    expect('pdfx' in arg).toBe(false);
  });

  it('passes pdfx1a options to the core renderer', async () => {
    await generateDocumentPdf({
      companyUid: 'comp-1',
      pageData: fakePageData,
      pdfx1a: pdfx1aOptions,
    });
    expect(mockGenerateCore).toHaveBeenCalledWith(expect.objectContaining({
      pageData: fakePageData,
      provider: mockProviderInstance,
      pdfx1a: pdfx1aOptions,
    }));
  });

  it('omits pdfx1a when not provided', async () => {
    await generateDocumentPdf({ companyUid: 'comp-1', pageData: fakePageData });
    const arg = mockGenerateCore.mock.calls[0]?.[0] as Record<string, unknown>;
    expect('pdfx1a' in arg).toBe(false);
  });
});
