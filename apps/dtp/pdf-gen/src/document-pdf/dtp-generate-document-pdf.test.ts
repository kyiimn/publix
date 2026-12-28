import { describe, expect, it, vi, beforeEach } from 'vitest';
import type { DocumentData } from 'layout-element/engine';
import type { Pdfx1aOptions, Pdfx4Options } from '@publix/pdf-renderer';

const mockProviderInstance = { companyUid: 'comp-1', titleUid: 'title-1' };
const mockGenerateCore = vi.fn();
const mockProvider = vi.fn();

vi.mock('@publix/pdf-renderer', () => ({
  generateDocumentPdf: mockGenerateCore,
}));
vi.mock('./dtp-pdf-resource.provider.js', () => ({
  DtpPdfResourceProvider: function DtpPdfResourceProvider(companyUid: string, titleUid: string | null) {
    mockProvider(companyUid, titleUid);
    return mockProviderInstance;
  },
}));

const { generateDtpDocumentPdf } = await import('./dtp-generate-document-pdf.js');

const pageData = { width: 210, height: 297, columns: 1, gap: 0, pages: [] } as unknown as DocumentData;
const pdfx: Pdfx4Options = {
  outputIntent: {
    outputConditionIdentifier: 'FOGRA39',
    registryName: 'http://www.color.org',
    iccProfile: new Uint8Array([1]),
  },
  documentTitle: 'job-1',
  documentKey: 'job-1',
};

const pdfx1a: Pdfx1aOptions = {
  outputIntent: {
    outputConditionIdentifier: 'FOGRA39',
    iccProfile: new Uint8Array([1]),
  },
  documentTitle: 'job-1',
  documentKey: 'job-1',
  flatten: { dpi: 300, quality: 100 },
};

beforeEach(() => {
  vi.clearAllMocks();
  mockGenerateCore.mockResolvedValue({ pdfPath: '/tmp/out.pdf', pageCount: 3 });
});

describe('dtp-generate-document-pdf wrapper', () => {
  it('forwards printMarks and pdfx options to the core renderer', async () => {
    const result = await generateDtpDocumentPdf({
      companyUid: 'comp-1',
      titleUid: 'title-1',
      pageData,
      printMarks: { cropMarks: true },
      pdfx,
    });
    expect(result.pdfPath).toBe('/tmp/out.pdf');
    expect(result.pageCount).toBe(3);
    expect(mockProvider).toHaveBeenCalledWith('comp-1', 'title-1');
    expect(mockGenerateCore).toHaveBeenCalledWith(expect.objectContaining({
      pageData,
      provider: mockProviderInstance,
      printMarks: { cropMarks: true },
      pdfx,
    }));
  });

  it('omits pdfx when not configured', async () => {
    await generateDtpDocumentPdf({ companyUid: 'comp-1', pageData });
    const arg = mockGenerateCore.mock.calls[0]?.[0] as Record<string, unknown>;
    expect('pdfx' in arg).toBe(false);
  });

  it('forwards pdfx1a options to the core renderer', async () => {
    await generateDtpDocumentPdf({
      companyUid: 'comp-1',
      titleUid: 'title-1',
      pageData,
      pdfx1a,
    });
    expect(mockGenerateCore).toHaveBeenCalledWith(expect.objectContaining({
      pageData,
      provider: mockProviderInstance,
      pdfx1a,
    }));
  });

  it('omits pdfx1a when not configured', async () => {
    await generateDtpDocumentPdf({ companyUid: 'comp-1', pageData });
    const arg = mockGenerateCore.mock.calls[0]?.[0] as Record<string, unknown>;
    expect('pdfx1a' in arg).toBe(false);
  });

  it('forwards enableExternalArtworkSpots, inkManagerConfig, and useRegistrationMarks', async () => {
    const inkManagerConfig = { inks: { SpotA: { aliasTo: 'SpotB' } } };
    await generateDtpDocumentPdf({
      companyUid: 'comp-1',
      pageData,
      printMarks: { cropMarks: true },
      inkManagerConfig,
      useRegistrationMarks: true,
    });
    expect(mockGenerateCore).toHaveBeenCalledWith(expect.objectContaining({
      pageData,
      provider: mockProviderInstance,
      enableExternalArtworkSpots: true,
      inkManager: inkManagerConfig,
      printMarks: { cropMarks: true, useRegistrationColorSpace: true },
    }));
  });

  it('maps useRegistrationMarks to printMarks.useRegistrationColorSpace without existing printMarks', async () => {
    await generateDtpDocumentPdf({
      companyUid: 'comp-1',
      pageData,
      useRegistrationMarks: true,
    });
    expect(mockGenerateCore).toHaveBeenCalledWith(expect.objectContaining({
      printMarks: { useRegistrationColorSpace: true },
    }));
  });

  it('forwards explicit useRegistrationMarks: false to printMarks.useRegistrationColorSpace', async () => {
    await generateDtpDocumentPdf({
      companyUid: 'comp-1',
      pageData,
      printMarks: { cropMarks: true, useRegistrationColorSpace: true },
      useRegistrationMarks: false,
    });
    expect(mockGenerateCore).toHaveBeenCalledWith(expect.objectContaining({
      printMarks: { cropMarks: true, useRegistrationColorSpace: false },
    }));
  });

  it('preserves input printMarks unchanged when useRegistrationMarks is undefined', async () => {
    const printMarks = { cropMarks: true, useRegistrationColorSpace: true };
    await generateDtpDocumentPdf({
      companyUid: 'comp-1',
      pageData,
      printMarks,
    });
    expect(mockGenerateCore).toHaveBeenCalledWith(expect.objectContaining({
      printMarks,
    }));
  });

  it('merges spotColorPolicy into pdfx when not already set', async () => {
    await generateDtpDocumentPdf({
      companyUid: 'comp-1',
      pageData,
      pdfx,
      spotColorPolicy: 'preserve',
    });
    expect(mockGenerateCore).toHaveBeenCalledWith(expect.objectContaining({
      pdfx: { ...pdfx, spotColorPolicy: 'preserve' },
    }));
  });

  it('does not override an existing pdfx spotColorPolicy', async () => {
    const pdfxWithPolicy = { ...pdfx, spotColorPolicy: 'convert-to-process' as const };
    await generateDtpDocumentPdf({
      companyUid: 'comp-1',
      pageData,
      pdfx: pdfxWithPolicy,
      spotColorPolicy: 'preserve',
    });
    expect(mockGenerateCore).toHaveBeenCalledWith(expect.objectContaining({
      pdfx: pdfxWithPolicy,
    }));
  });

  it('merges spotColorPolicy into pdfx1a when not already set', async () => {
    await generateDtpDocumentPdf({
      companyUid: 'comp-1',
      pageData,
      pdfx1a,
      spotColorPolicy: 'preserve',
    });
    expect(mockGenerateCore).toHaveBeenCalledWith(expect.objectContaining({
      pdfx1a: { ...pdfx1a, spotColorPolicy: 'preserve' },
    }));
  });

  it('omits spotColorPolicy/inkManagerConfig when not configured', async () => {
    await generateDtpDocumentPdf({ companyUid: 'comp-1', pageData });
    const arg = mockGenerateCore.mock.calls[0]?.[0] as Record<string, unknown>;
    expect('spotColorPolicy' in arg).toBe(false);
    expect('inkManager' in arg).toBe(false);
    expect(arg.enableExternalArtworkSpots).toBe(true);
  });
});
