import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockFindMany = vi.fn();
const mockCount = vi.fn();
const mockFindUnique = vi.fn();
const mockCreate = vi.fn();
const mockUpdate = vi.fn();
const mockDelete = vi.fn();

vi.mock('@publix/cts-db', () => ({
  Prisma: {
    DbNull: Symbol('DbNull'),
  },
  prisma: {
    outputInfo: {
      findMany: mockFindMany,
      count: mockCount,
      findUnique: mockFindUnique,
      create: mockCreate,
      update: mockUpdate,
      delete: mockDelete,
    },
  },
}));

const { OutputInfoService } = await import('./output-info.service.js');

const baseRow = {
  uid: 'out-1',
  companyUid: 'comp-1',
  name: '인쇄소 출력',
  enablePdf: false,
  enablePressPdf: true,
  enableTiff: false,
  enableCropMarks: true,
  enableBleedMarks: false,
  pdfTarget: null,
  pressPdfTarget: { type: 'LOCAL', filename: '%M_%P' },
  tiffTarget: null,
  createdAt: new Date('2026-11-29T00:00:00.000Z'),
  updatedAt: new Date('2026-11-29T00:00:00.000Z'),
  company: { name: '테스트 매체' },
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe('OutputInfoService', () => {
  it('passes enableCropMarks and enableBleedMarks on create and returns them', async () => {
    const service = new OutputInfoService();
    mockCreate.mockResolvedValue(baseRow);

    const result = await service.create('comp-1', {
      name: '인쇄소 출력',
      enablePdf: false,
      enablePressPdf: true,
      enableTiff: false,
      enableCropMarks: true,
      enableBleedMarks: false,
      pressPdfTarget: { type: 'LOCAL', filename: '%M_%P', ftp_port: 21 },
    });

    expect(mockCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          companyUid: 'comp-1',
          enableCropMarks: true,
          enableBleedMarks: false,
        }),
      }),
    );
    expect(result.enableCropMarks).toBe(true);
    expect(result.enableBleedMarks).toBe(false);
  });

  it('updates only enableCropMarks when enableBleedMarks is undefined', async () => {
    const service = new OutputInfoService();
    mockFindUnique.mockResolvedValue(baseRow);
    mockUpdate.mockResolvedValue({ ...baseRow, enableCropMarks: false });

    const result = await service.update('comp-1', 'out-1', {
      enableCropMarks: false,
    });

    const updateCall = mockUpdate.mock.calls[0]?.[0] as { data: Record<string, unknown> };
    expect(updateCall.data).toEqual({ enableCropMarks: false });
    expect('enableBleedMarks' in updateCall.data).toBe(false);
    expect(result.enableCropMarks).toBe(false);
  });

  it('preserves enableCropMarks and enableBleedMarks in getAll and getByUid', async () => {
    const service = new OutputInfoService();
    const rowWithBoth = { ...baseRow, enableCropMarks: true, enableBleedMarks: true };
    mockFindMany.mockResolvedValue([rowWithBoth]);
    mockCount.mockResolvedValue(1);
    mockFindUnique.mockResolvedValue(rowWithBoth);

    const list = await service.getAll('comp-1', { sortBy: 'createdAt', sortOrder: 'desc' });
    expect(list.items[0]?.enableCropMarks).toBe(true);
    expect(list.items[0]?.enableBleedMarks).toBe(true);

    const item = await service.getByUid('comp-1', 'out-1');
    expect(item.enableCropMarks).toBe(true);
    expect(item.enableBleedMarks).toBe(true);
  });
});
