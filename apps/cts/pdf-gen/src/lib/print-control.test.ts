import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockFindFirst = vi.fn();
const mockLoggerLog = vi.fn();
const mockStorageRead = vi.fn();

vi.mock('@publix/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@publix/core')>();
  return {
    ...actual,
    createLogger: () => ({
      debug: vi.fn(),
      log: mockLoggerLog,
      warn: vi.fn(),
      error: vi.fn(),
    }),
  };
});

vi.mock('@publix/cts-db', () => ({
  prisma: {
    printControl: {
      findFirst: mockFindFirst,
    },
  },
}));

vi.mock('./storage.js', () => ({
  storage: {
    read: mockStorageRead,
  },
}));

const { fetchPrintControl, readPrintControlFile } = await import('./print-control.js');

const mockRow = {
  uid: 'pc-001',
  version: 3,
  publish: {
    pubDate: '20260731',
    media: {
      companyUid: 'company-001',
      mediaId: 1,
    },
  },
  edition: {
    id: 1,
  },
  plan: {
    page: 1,
    colorType: 'CMYK' as const,
    section: {
      code: 'A1',
    },
    region: {
      code: 'S',
    },
  },
  adRegion: {
    code: 'AD',
  },
  output: {
    enablePdf: true,
    enablePressPdf: false,
    enableTiff: true,
    enableCropMarks: true,
    enableBleedMarks: false,
    pdfTarget: { type: 'LOCAL', filename: '%M_%YYYY%MM%DD_%P' },
    pressPdfTarget: null,
    tiffTarget: { type: 'LOCAL', filename: '%M_%YYYY%MM%DD_%P.tif' },
    pdfStandard: null,
    pdfx4OutputIntent: null,
    spotColorPolicy: null,
    pdfx1aFlattenDpi: null,
    pdfx1aFlattenQuality: null,
  },
};

const mockRowNoAdRegion = {
  ...mockRow,
  uid: 'pc-003',
  adRegion: null,
};

const mockRowNoOutput = {
  ...mockRow,
  uid: 'pc-002',
  version: 1,
  publish: {
    pubDate: '20260801',
    media: {
      companyUid: 'company-002',
      mediaId: 2,
    },
  },
  output: null,
};

beforeEach(() => {
  mockFindFirst.mockReset();
  mockLoggerLog.mockReset();
  mockStorageRead.mockReset();
});

describe('fetchPrintControl', () => {
  it('returns null when no matching PrintControl rows exist', async () => {
    mockFindFirst.mockResolvedValue(null);

    const result = await fetchPrintControl('INIT');

    expect(result).toBeNull();
    expect(mockFindFirst).toHaveBeenCalledOnce();
    expect(mockFindFirst).toHaveBeenCalledWith({
      where: { status: 'INIT' },
      orderBy: { pressedAt: 'asc' },
      select: {
        uid: true,
        version: true,
        publish: {
          select: {
            pubDate: true,
            media: {
              select: {
                companyUid: true,
                mediaId: true,
              },
            },
          },
        },
        edition: {
          select: {
            id: true,
          },
        },
        plan: {
          select: {
            page: true,
            colorType: true,
            section: {
              select: {
                code: true,
              },
            },
            region: {
              select: {
                code: true,
              },
            },
          },
        },
        adRegion: {
          select: {
            code: true,
          },
        },
        output: {
          select: {
            enablePdf: true,
            enablePressPdf: true,
            enableTiff: true,
            enableCropMarks: true,
            enableBleedMarks: true,
            pdfTarget: true,
            pressPdfTarget: true,
            tiffTarget: true,
            pdfStandard: true,
            pdfx4OutputIntent: true,
            spotColorPolicy: true,
            pdfx1aFlattenDpi: true,
            pdfx1aFlattenQuality: true,
          },
        },
      },
      take: 1,
    });
  });

  it('returns PrintControlTarget with all fields', async () => {
    mockFindFirst.mockResolvedValue(mockRow);

    const result = await fetchPrintControl('INIT');

    expect(result).toEqual({
      uid: 'pc-001',
      version: 3,
      companyUid: 'company-001',
      pubDate: '20260731',
      output: {
        enablePdf: true,
        enablePressPdf: false,
        enableTiff: true,
        enableCropMarks: true,
        enableBleedMarks: false,
        pdfTarget: { type: 'LOCAL', filename: '%M_%YYYY%MM%DD_%P' },
        pressPdfTarget: null,
        tiffTarget: { type: 'LOCAL', filename: '%M_%YYYY%MM%DD_%P.tif' },
        pdfStandardRaw: null,
        pdfx4OutputIntent: null,
        spotColorPolicy: null,
        pdfx1aFlattenDpi: null,
        pdfx1aFlattenQuality: null,
      },
      mediaId: 1,
      editionId: 1,
      sectionCode: 'A1',
      regionCode: 'S',
      adRegionCode: 'AD',
      page: 1,
      colorType: 'CMYK',
    });
  });

  it('returns PrintControlTarget with adRegionCode null when adRegionUid is not set', async () => {
    mockFindFirst.mockResolvedValue(mockRowNoAdRegion);

    const result = await fetchPrintControl('INIT');

    expect(result).toEqual({
      uid: 'pc-003',
      version: 3,
      companyUid: 'company-001',
      pubDate: '20260731',
      output: {
        enablePdf: true,
        enablePressPdf: false,
        enableTiff: true,
        enableCropMarks: true,
        enableBleedMarks: false,
        pdfTarget: { type: 'LOCAL', filename: '%M_%YYYY%MM%DD_%P' },
        pressPdfTarget: null,
        tiffTarget: { type: 'LOCAL', filename: '%M_%YYYY%MM%DD_%P.tif' },
        pdfStandardRaw: null,
        pdfx4OutputIntent: null,
        spotColorPolicy: null,
        pdfx1aFlattenDpi: null,
        pdfx1aFlattenQuality: null,
      },
      mediaId: 1,
      editionId: 1,
      sectionCode: 'A1',
      regionCode: 'S',
      adRegionCode: null,
      page: 1,
      colorType: 'CMYK',
    });
  });

  it('returns PrintControlTarget with output null when outputUid is not set', async () => {
    mockFindFirst.mockResolvedValue(mockRowNoOutput);

    const result = await fetchPrintControl('INIT');

    expect(result).toEqual({
      uid: 'pc-002',
      version: 1,
      companyUid: 'company-002',
      pubDate: '20260801',
      output: null,
      mediaId: 2,
      editionId: 1,
      sectionCode: 'A1',
      regionCode: 'S',
      adRegionCode: 'AD',
      page: 1,
      colorType: 'CMYK',
    });
  });

  it('returns PDF/X-4 fields for a PDFX4 output row', async () => {
    mockFindFirst.mockResolvedValue({
      ...mockRow,
      output: {
        ...mockRow.output,
        enablePdf: false,
        enablePressPdf: true,
        enableTiff: false,
        pdfStandard: 'PDFX4',
        pdfx4OutputIntent: 'fogra39',
      },
    });
    const result = await fetchPrintControl('INIT');
    expect(result?.output?.pdfStandardRaw).toBe('PDFX4');
    expect(result?.output?.pdfx4OutputIntent).toBe('fogra39');
  });

  it('selects and maps PDF/X-1a flatten fields null-safe', async () => {
    mockFindFirst.mockResolvedValue({
      ...mockRow,
      output: {
        ...mockRow.output,
        pdfStandard: 'PDFX1A',
        pdfx4OutputIntent: 'fogra39',
        pdfx1aFlattenDpi: 600,
        pdfx1aFlattenQuality: 90,
      },
    });
    const result = await fetchPrintControl('INIT');
    expect(result?.output?.pdfStandardRaw).toBe('PDFX1A');
    expect(result?.output?.pdfx1aFlattenDpi).toBe(600);
    expect(result?.output?.pdfx1aFlattenQuality).toBe(90);
  });

  it('maps absent PDF/X-1a flatten columns to null', async () => {
    mockFindFirst.mockResolvedValue({
      ...mockRow,
      output: {
        ...mockRow.output,
        pdfStandard: 'PDFX1A',
        pdfx4OutputIntent: 'fogra39',
        pdfx1aFlattenDpi: null,
        pdfx1aFlattenQuality: null,
      },
    });
    const result = await fetchPrintControl('INIT');
    expect(result?.output?.pdfx1aFlattenDpi).toBeNull();
    expect(result?.output?.pdfx1aFlattenQuality).toBeNull();
  });

  it('uses the provided status parameter in the query', async () => {
    mockFindFirst.mockResolvedValue(null);

    await fetchPrintControl('PDF');

    const call = mockFindFirst.mock.calls[0]?.[0] as {
      where: { status: string };
      orderBy: { pressedAt: string };
    } | undefined;
    expect(call?.where.status).toBe('PDF');
    expect(call?.orderBy.pressedAt).toBe('asc');
  });

  it('returns raw pdfStandardRaw for unsupported DB values so generatePressPdf handles them per job', async () => {
    mockFindFirst.mockResolvedValue({
      ...mockRow,
      output: { ...mockRow.output, pdfStandard: 'PDFX3' },
    });
    const result = await fetchPrintControl('INIT');
    expect(result?.output?.pdfStandardRaw).toBe('PDFX3');
  });

  it('preserves raw pdfStandardRaw and pdfx4OutputIntent values for validation in generatePressPdf', async () => {
    mockFindFirst.mockResolvedValueOnce({
      ...mockRow,
      output: { ...mockRow.output, pdfStandard: 'NONE', pdfx4OutputIntent: 'fogra39' },
    });
    const noneResult = await fetchPrintControl('INIT');
    expect(noneResult?.output?.pdfStandardRaw).toBe('NONE');
    expect(noneResult?.output?.pdfx4OutputIntent).toBe('fogra39');

    mockFindFirst.mockResolvedValueOnce({
      ...mockRow,
      output: { ...mockRow.output, pdfStandard: 'PDFX4', pdfx4OutputIntent: null },
    });
    const pdfx4Null = await fetchPrintControl('INIT');
    expect(pdfx4Null?.output?.pdfStandardRaw).toBe('PDFX4');
    expect(pdfx4Null?.output?.pdfx4OutputIntent).toBeNull();
  });

  it('does not log FTP credentials when logging a fetched PrintControl target', async () => {
    mockFindFirst.mockResolvedValue({
      ...mockRow,
      output: {
        ...mockRow.output,
        pdfStandard: 'PDFX4',
        pdfx4OutputIntent: 'fogra39',
        pdfTarget: {
          type: 'FTP',
          filename: '%M_%P',
          ftp_host: 'ftp.example.com',
          ftp_user: 'secret-user',
          ftp_passwd: 'super-secret-pass',
        },
      },
    });

    await fetchPrintControl('INIT');

    const serialized = JSON.stringify(mockLoggerLog.mock.calls);
    expect(serialized).not.toContain('secret-user');
    expect(serialized).not.toContain('super-secret-pass');
    expect(serialized).not.toContain('ftp_passwd');
    expect(mockLoggerLog).toHaveBeenCalledWith('Found print control target', {
      uid: 'pc-001',
      version: 3,
      companyUid: 'company-001',
      pubDate: '20260731',
      pdfStandardRaw: 'PDFX4',
      pdfx4OutputIntent: 'fogra39',
      spotColorPolicy: null,
      pdfx1aFlattenDpi: null,
      pdfx1aFlattenQuality: null,
      hasOutput: true,
    });
  });
});

describe('readPrintControlFile', () => {
  const sampleTarget = {
    uid: 'pc-001',
    version: 3,
    companyUid: 'company-001',
    pubDate: '20260731',
    output: null,
    mediaId: 1,
    editionId: 1,
    sectionCode: 'A1',
    regionCode: 'S',
    adRegionCode: null,
    page: 1,
    colorType: 'CMYK' as const,
  };

  it('returns parsed DocumentData when valid', async () => {
    const validDoc = {
      width: 257,
      height: 370,
      columns: 6,
      gap: 3,
      pages: [{ id: 'p-1', children: [] }],
    };
    mockStorageRead.mockResolvedValueOnce(Buffer.from(JSON.stringify(validDoc)));

    await expect(readPrintControlFile(sampleTarget)).resolves.toEqual(validDoc);
  });

  it('throws when JSON does not satisfy DocumentData shape', async () => {
    mockStorageRead.mockResolvedValueOnce(Buffer.from(JSON.stringify({ pages: [] })));
    await expect(readPrintControlFile(sampleTarget)).rejects.toThrow(/not valid DocumentData/);
  });
});
