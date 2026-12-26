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
  isPrismaError: (error: unknown): boolean =>
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    typeof (error as { code: unknown }).code === 'string',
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
      pdfStandard: 'NONE',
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

  it('PDF/X-4 두 필드를 저장·조회하고 기존 NULL은 NONE으로 정규화한다', async () => {
    const service = new OutputInfoService();
    const pdfx4Row = {
      ...baseRow,
      pdfStandard: 'PDFX4',
      pdfx4OutputIntent: 'fogra39',
      enableTiff: false,
    };
    mockCreate.mockResolvedValue(pdfx4Row);
    const created = await service.create('comp-1', {
      name: 'PDFX4',
      enablePdf: false,
      enablePressPdf: true,
      enableTiff: false,
      enableCropMarks: false,
      enableBleedMarks: false,
      pdfStandard: 'PDFX4',
      pdfx4OutputIntent: 'fogra39',
    });
    expect(created.pdfStandard).toBe('PDFX4');
    expect(created.pdfx4OutputIntent).toBe('fogra39');
    expect(mockCreate).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ pdfStandard: 'PDFX4', pdfx4OutputIntent: 'fogra39' }),
    }));

    mockFindUnique.mockResolvedValue({ ...baseRow, pdfStandard: null, pdfx4OutputIntent: null });
    const fetched = await service.getByUid('comp-1', 'out-1');
    expect(fetched.pdfStandard).toBe('NONE');
    expect(fetched.pdfx4OutputIntent).toBeNull();
  });

  it('PDF/X-4 상태에서 이름만 갱신하면 두 필드를 유지하고 의도만 지우거나 press를 끄면 400이다', async () => {
    const service = new OutputInfoService();
    const pdfx4Row = { ...baseRow, pdfStandard: 'PDFX4', pdfx4OutputIntent: 'fogra39' };
    mockFindUnique.mockResolvedValue(pdfx4Row);
    mockUpdate.mockResolvedValue({ ...pdfx4Row, name: 'renamed' });
    const renamed = await service.update('comp-1', 'out-1', { name: 'renamed' });
    const call = mockUpdate.mock.calls[0]?.[0] as { data: Record<string, unknown> };
    expect(call.data).toEqual({ name: 'renamed' });
    expect(renamed.pdfStandard).toBe('PDFX4');
    expect(renamed.pdfx4OutputIntent).toBe('fogra39');

    await expect(service.update('comp-1', 'out-1', { pdfx4OutputIntent: null })).rejects.toMatchObject({ status: 400 });
    await expect(service.update('comp-1', 'out-1', { enablePressPdf: false })).rejects.toMatchObject({ status: 400 });
    await expect(service.update('comp-1', 'out-1', { enableTiff: true })).rejects.toMatchObject({ status: 400 });
  });

  it('NONE 전환과 PDF/X-4 생성·TIFF 비호환을 검증한다', async () => {
    const service = new OutputInfoService();
    const pdfx4Row = { ...baseRow, pdfStandard: 'PDFX4', pdfx4OutputIntent: 'fogra39' };
    mockFindUnique.mockResolvedValueOnce(pdfx4Row);
    mockUpdate.mockResolvedValueOnce({ ...pdfx4Row, pdfStandard: 'NONE', pdfx4OutputIntent: null });
    const switched = await service.update('comp-1', 'out-1', { pdfStandard: 'NONE' });
    const call = mockUpdate.mock.calls[0]?.[0] as { data: Record<string, unknown> };
    expect(call.data.pdfStandard).toBe('NONE');
    expect(call.data.pdfx4OutputIntent).toBeNull();
    expect(switched.pdfStandard).toBe('NONE');
    expect(switched.pdfx4OutputIntent).toBeNull();

    await expect(service.create('comp-1', {
      name: 'bad', enablePdf: false, enablePressPdf: false, enableTiff: false,
      enableCropMarks: false, enableBleedMarks: false,
      pdfStandard: 'PDFX4', pdfx4OutputIntent: 'fogra39',
    })).rejects.toMatchObject({ status: 400 });
    await expect(service.create('comp-1', {
      name: 'bad2', enablePdf: false, enablePressPdf: true, enableTiff: true,
      enableCropMarks: false, enableBleedMarks: false,
      pdfStandard: 'PDFX4', pdfx4OutputIntent: 'fogra39',
    })).rejects.toMatchObject({ status: 400 });
  });

  it('pdfStandard가 NONE이어도 enablePressPdf와 enableTiff 동시 활성화를 create/update 모두 400으로 거부한다', async () => {
    const service = new OutputInfoService();
    await expect(service.create('comp-1', {
      name: 'both-none', enablePdf: false, enablePressPdf: true, enableTiff: true,
      enableCropMarks: false, enableBleedMarks: false,
      pdfStandard: 'NONE', pdfx4OutputIntent: null,
    })).rejects.toMatchObject({ status: 400 });

    mockFindUnique.mockResolvedValueOnce({ ...baseRow, pdfStandard: 'NONE', pdfx4OutputIntent: null });
    await expect(service.update('comp-1', 'out-1', {
      enableTiff: true,
    })).rejects.toMatchObject({ status: 400 });
  });

  it('동시 변경 시 조건부 갱신 실패 후 재검증하고 계속 충돌하면 409를 반환한다', async () => {
    const service = new OutputInfoService();
    const pdfx4Row = { ...baseRow, pdfStandard: 'PDFX4', pdfx4OutputIntent: 'fogra39' };
    const changedRow = { ...baseRow, pdfStandard: 'NONE', pdfx4OutputIntent: null, enablePressPdf: false };
    mockFindUnique.mockResolvedValueOnce(pdfx4Row).mockResolvedValueOnce(changedRow);
    const conflict = Object.assign(new Error('conflict'), { code: 'P2025' });
    mockUpdate.mockRejectedValueOnce(conflict).mockResolvedValueOnce({ ...changedRow, name: 'renamed' });
    const renamed = await service.update('comp-1', 'out-1', { name: 'renamed' });
    expect(mockUpdate).toHaveBeenCalledTimes(2);
    const firstWhere = (mockUpdate.mock.calls[0]?.[0] as { where: Record<string, unknown> }).where;
    expect(firstWhere).toMatchObject({
      uid: 'out-1',
      companyUid: 'comp-1',
      name: '인쇄소 출력',
      enablePdf: false,
      enablePressPdf: true,
      enableTiff: false,
      enableCropMarks: true,
      enableBleedMarks: false,
      pdfStandard: 'PDFX4',
      pdfx4OutputIntent: 'fogra39',
      updatedAt: pdfx4Row.updatedAt,
    });
    const secondWhere = (mockUpdate.mock.calls[1]?.[0] as { where: Record<string, unknown> }).where;
    expect(secondWhere).toMatchObject({
      uid: 'out-1',
      companyUid: 'comp-1',
      name: '인쇄소 출력',
      enablePdf: false,
      enablePressPdf: false,
      enableTiff: false,
      enableCropMarks: true,
      enableBleedMarks: false,
      pdfStandard: 'NONE',
      pdfx4OutputIntent: null,
      updatedAt: changedRow.updatedAt,
    });
    expect(renamed.pdfStandard).toBe('NONE');
    expect(renamed.pdfx4OutputIntent).toBeNull();

    mockFindUnique.mockResolvedValue(pdfx4Row);
    mockUpdate.mockRejectedValue(conflict);
    await expect(service.update('comp-1', 'out-1', { name: 'again' })).rejects.toMatchObject({ status: 409 });
  });

  it('scopes delete to companyUid', async () => {
    const service = new OutputInfoService();
    mockFindUnique.mockResolvedValue(baseRow);
    mockDelete.mockResolvedValue(baseRow);

    await service.delete('comp-1', 'out-1');
    expect(mockDelete).toHaveBeenCalledWith({ where: { uid: 'out-1', companyUid: 'comp-1' } });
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

  it('rejects unknown non-null pdfStandard DB value with 500 instead of downgrading to NONE', async () => {
    const service = new OutputInfoService();
    mockFindUnique.mockResolvedValue({ ...baseRow, pdfStandard: 'PDFX3' });
    await expect(service.getByUid('comp-1', 'out-1')).rejects.toMatchObject({ status: 500 });
  });

  it('returns 404 when accessing or updating another company record', async () => {
    const service = new OutputInfoService();
    mockFindUnique.mockResolvedValue({ ...baseRow, companyUid: 'other-comp' });
    await expect(service.getByUid('comp-1', 'out-1')).rejects.toMatchObject({ status: 404 });
    await expect(service.update('comp-1', 'out-1', { name: 'hack' })).rejects.toMatchObject({ status: 404 });
  });

  it('handles combined NONE + enablePressPdf=false and NONE + enableTiff=true transitions', async () => {
    const service = new OutputInfoService();
    const pdfx4Row = { ...baseRow, pdfStandard: 'PDFX4', pdfx4OutputIntent: 'fogra39' };
    mockFindUnique.mockResolvedValueOnce(pdfx4Row);
    mockUpdate.mockResolvedValueOnce({
      ...pdfx4Row,
      enablePressPdf: false,
      pdfStandard: 'NONE',
      pdfx4OutputIntent: null,
    });
    const disabledPress = await service.update('comp-1', 'out-1', {
      pdfStandard: 'NONE',
      enablePressPdf: false,
    });
    expect(disabledPress.enablePressPdf).toBe(false);
    expect(disabledPress.pdfStandard).toBe('NONE');

    mockFindUnique.mockResolvedValueOnce(pdfx4Row);
    await expect(
      service.update('comp-1', 'out-1', { pdfStandard: 'NONE', enableTiff: true }),
    ).rejects.toMatchObject({ status: 400 });
  });

  it('returns 404 when record is concurrently deleted during update retry', async () => {
    const service = new OutputInfoService();
    const pdfx4Row = { ...baseRow, pdfStandard: 'PDFX4', pdfx4OutputIntent: 'fogra39' };
    const conflict = Object.assign(new Error('not found'), { code: 'P2025' });
    mockFindUnique.mockResolvedValueOnce(pdfx4Row).mockResolvedValueOnce(null);
    mockUpdate.mockRejectedValueOnce(conflict);

    await expect(service.update('comp-1', 'out-1', { name: 'after-delete' })).rejects.toMatchObject({
      status: 404,
    });
    expect(mockUpdate).toHaveBeenCalledTimes(1);
    expect(mockFindUnique).toHaveBeenCalledTimes(2);
  });

  it('rejects renaming a PDFX4 row that stores a legacy unknown pdfx4OutputIntent with 400', async () => {
    const service = new OutputInfoService();
    const legacyUnknown = { ...baseRow, pdfStandard: 'PDFX4', pdfx4OutputIntent: 'legacy-unknown' };
    mockFindUnique.mockResolvedValueOnce(legacyUnknown);

    await expect(service.update('comp-1', 'out-1', { name: 'renamed' })).rejects.toMatchObject({
      status: 400,
    });
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it('recovers a corrupt pdfStandard row via PATCH { pdfStandard: NONE } and still rejects omitting pdfStandard with 500', async () => {
    const service = new OutputInfoService();
    const corruptRow = { ...baseRow, pdfStandard: 'PDFX3', pdfx4OutputIntent: 'fogra39' };

    mockFindUnique.mockResolvedValueOnce(corruptRow);
    await expect(service.update('comp-1', 'out-1', { name: 'renamed' })).rejects.toMatchObject({
      status: 500,
    });
    expect(mockUpdate).not.toHaveBeenCalled();

    mockFindUnique.mockResolvedValueOnce(corruptRow);
    mockUpdate.mockResolvedValueOnce({ ...corruptRow, pdfStandard: 'NONE', pdfx4OutputIntent: null });
    const recovered = await service.update('comp-1', 'out-1', { pdfStandard: 'NONE' });
    expect(recovered.pdfStandard).toBe('NONE');
    expect(recovered.pdfx4OutputIntent).toBeNull();
    expect(mockUpdate).toHaveBeenCalledTimes(1);
  });

  it('returns null instead of casting when malformed target JSON is not a plain object or is a malformed plain object', async () => {
    const service = new OutputInfoService();
    mockFindUnique.mockResolvedValueOnce({
      ...baseRow,
      pdfTarget: 'not-an-object',
      pressPdfTarget: ['array-value'],
      tiffTarget: 123,
    });

    const fetched = await service.getByUid('comp-1', 'out-1');
    expect(fetched.pdfTarget).toBeNull();
    expect(fetched.pressPdfTarget).toBeNull();
    expect(fetched.tiffTarget).toBeNull();

    mockFindUnique.mockResolvedValueOnce({
      ...baseRow,
      pdfTarget: { type: 'LOCAL', filename: '   ' },
      pressPdfTarget: { foo: 'bar' },
      tiffTarget: { type: 'FTP', filename: '%M_%P' },
    });

    const malformedPlain = await service.getByUid('comp-1', 'out-1');
    expect(malformedPlain.pdfTarget).toBeNull();
    expect(malformedPlain.pressPdfTarget).toBeNull();
    expect(malformedPlain.tiffTarget).toBeNull();
  });

  it('deletes corrupt pdfStandard rows and returns 404 for cross-company or P2025 on delete', async () => {
    const service = new OutputInfoService();

    // Corrupt pdfStandard row can still be deleted without throwing 500
    mockFindUnique.mockResolvedValueOnce({ uid: 'out-1', companyUid: 'comp-1' });
    mockDelete.mockResolvedValueOnce({ ...baseRow, pdfStandard: 'PDFX3' });
    await expect(service.delete('comp-1', 'out-1')).resolves.toBeUndefined();
    expect(mockFindUnique).toHaveBeenCalledWith({
      where: { uid: 'out-1' },
      select: { uid: true, companyUid: true },
    });
    expect(mockDelete).toHaveBeenCalledWith({ where: { uid: 'out-1', companyUid: 'comp-1' } });

    // Cross-company delete returns 404 without calling delete
    mockDelete.mockClear();
    mockFindUnique.mockResolvedValueOnce({ uid: 'out-1', companyUid: 'other-comp' });
    await expect(service.delete('comp-1', 'out-1')).rejects.toMatchObject({ status: 404 });
    expect(mockDelete).not.toHaveBeenCalled();

    // Concurrent deletion (P2025) maps to 404
    mockFindUnique.mockResolvedValueOnce({ uid: 'out-1', companyUid: 'comp-1' });
    mockDelete.mockRejectedValueOnce(Object.assign(new Error('missing'), { code: 'P2025' }));
    await expect(service.delete('comp-1', 'out-1')).rejects.toMatchObject({ status: 404 });
  });
});
