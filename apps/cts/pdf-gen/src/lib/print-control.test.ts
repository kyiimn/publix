import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockFindFirst = vi.fn();

vi.mock('@publix/cts-db', () => ({
  prisma: {
    printControl: {
      findFirst: mockFindFirst,
    },
  },
}));

const { fetchPrintControl } = await import('./print-control.js');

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

  it('uses the provided status parameter in the query', async () => {
    mockFindFirst.mockResolvedValue(null);

    await fetchPrintControl('PDF');

    const call = mockFindFirst.mock.calls[0]![0] as {
      where: { status: string };
      orderBy: { pressedAt: string };
    };
    expect(call.where.status).toBe('PDF');
    expect(call.orderBy.pressedAt).toBe('asc');
  });
});