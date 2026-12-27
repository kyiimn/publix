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

  it('PDF/X-1a 생성·조회 시 ICC와 평탄화 두 값을 저장·반환한다', async () => {
    const service = new OutputInfoService();
    const pdfx1aRow = {
      ...baseRow,
      pdfStandard: 'PDFX1A',
      pdfx4OutputIntent: 'fogra39',
      pdfx1aFlattenDpi: 300,
      pdfx1aFlattenQuality: 100,
      enableTiff: false,
    };
    mockCreate.mockResolvedValue(pdfx1aRow);
    const created = await service.create('comp-1', {
      name: 'PDFX1A',
      enablePdf: false,
      enablePressPdf: true,
      enableTiff: false,
      enableCropMarks: false,
      enableBleedMarks: false,
      pdfStandard: 'PDFX1A',
      pdfx4OutputIntent: 'fogra39',
      pdfx1aFlattenDpi: 300,
      pdfx1aFlattenQuality: 100,
    });
    expect(created.pdfStandard).toBe('PDFX1A');
    expect(created.pdfx4OutputIntent).toBe('fogra39');
    expect(created.pdfx1aFlattenDpi).toBe(300);
    expect(created.pdfx1aFlattenQuality).toBe(100);
    expect(mockCreate).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        pdfStandard: 'PDFX1A',
        pdfx4OutputIntent: 'fogra39',
        pdfx1aFlattenDpi: 300,
        pdfx1aFlattenQuality: 100,
      }),
    }));

    mockFindUnique.mockResolvedValue(pdfx1aRow);
    const fetched = await service.getByUid('comp-1', 'out-1');
    expect(fetched.pdfStandard).toBe('PDFX1A');
    expect(fetched.pdfx4OutputIntent).toBe('fogra39');
    expect(fetched.pdfx1aFlattenDpi).toBe(300);
    expect(fetched.pdfx1aFlattenQuality).toBe(100);
  });

  it('PDF/X-4는 평탄화 값을, NONE은 ICC·평탄화 값을 null로 정규화한다', async () => {
    const service = new OutputInfoService();

    mockCreate.mockResolvedValue({ ...baseRow, pdfStandard: 'PDFX4', pdfx4OutputIntent: 'fogra39' });
    await service.create('comp-1', {
      name: 'x', enablePdf: false, enablePressPdf: true, enableTiff: false,
      enableCropMarks: false, enableBleedMarks: false,
      pdfStandard: 'PDFX4', pdfx4OutputIntent: 'fogra39',
      pdfx1aFlattenDpi: 300, pdfx1aFlattenQuality: 100,
    });
    const pdfx4Data = (mockCreate.mock.calls[0]?.[0] as { data: Record<string, unknown> }).data;
    expect(pdfx4Data.pdfx4OutputIntent).toBe('fogra39');
    expect(pdfx4Data.pdfx1aFlattenDpi).toBeNull();
    expect(pdfx4Data.pdfx1aFlattenQuality).toBeNull();

    mockCreate.mockClear();
    mockCreate.mockResolvedValue({ ...baseRow, pdfStandard: 'NONE', pdfx4OutputIntent: null });
    await service.create('comp-1', {
      name: 'x', enablePdf: false, enablePressPdf: false, enableTiff: false,
      enableCropMarks: false, enableBleedMarks: false,
      pdfStandard: 'NONE', pdfx4OutputIntent: 'fogra39',
      pdfx1aFlattenDpi: 300, pdfx1aFlattenQuality: 100,
    });
    const noneData = (mockCreate.mock.calls[0]?.[0] as { data: Record<string, unknown> }).data;
    expect(noneData.pdfx4OutputIntent).toBeNull();
    expect(noneData.pdfx1aFlattenDpi).toBeNull();
    expect(noneData.pdfx1aFlattenQuality).toBeNull();
  });

  it('PDF/X-1a 범위 밖 평탄화 값은 400을 반환한다', async () => {
    const service = new OutputInfoService();
    await expect(service.create('comp-1', {
      name: 'x', enablePdf: false, enablePressPdf: true, enableTiff: false,
      enableCropMarks: false, enableBleedMarks: false,
      pdfStandard: 'PDFX1A', pdfx4OutputIntent: 'fogra39', pdfx1aFlattenDpi: 5000,
    })).rejects.toMatchObject({ status: 400 });

    await expect(service.create('comp-1', {
      name: 'x', enablePdf: false, enablePressPdf: true, enableTiff: false,
      enableCropMarks: false, enableBleedMarks: false,
      pdfStandard: 'PDFX1A', pdfx4OutputIntent: 'fogra39', pdfx1aFlattenQuality: 101,
    })).rejects.toMatchObject({ status: 400 });
  });

  it('PDF/X-1a PATCH는 생략과 명시적 null을 구분한다', async () => {
    const service = new OutputInfoService();
    const pdfx1aRow = {
      ...baseRow,
      pdfStandard: 'PDFX1A',
      pdfx4OutputIntent: 'fogra39',
      pdfx1aFlattenDpi: 300,
      pdfx1aFlattenQuality: 100,
    };

    mockFindUnique.mockResolvedValue(pdfx1aRow);
    mockUpdate.mockResolvedValue({ ...pdfx1aRow, name: 'renamed' });
    const renamed = await service.update('comp-1', 'out-1', { name: 'renamed' });
    const omitCall = mockUpdate.mock.calls.at(-1)?.[0] as { data: Record<string, unknown> };
    expect(omitCall.data).toEqual({ name: 'renamed' });
    expect(renamed.pdfx1aFlattenDpi).toBe(300);

    mockFindUnique.mockResolvedValue(pdfx1aRow);
    mockUpdate.mockResolvedValue({ ...pdfx1aRow, pdfx1aFlattenDpi: null });
    const cleared = await service.update('comp-1', 'out-1', { pdfx1aFlattenDpi: null });
    const nullCall = mockUpdate.mock.calls.at(-1)?.[0] as { data: Record<string, unknown> };
    expect(nullCall.data.pdfStandard).toBe('PDFX1A');
    expect(nullCall.data.pdfx4OutputIntent).toBe('fogra39');
    expect(nullCall.data.pdfx1aFlattenDpi).toBeNull();
    expect(cleared.pdfx1aFlattenDpi).toBeNull();
    expect(cleared.pdfx1aFlattenQuality).toBe(100);
  });

  it('PDF/X-1a 동시 수정 조건부 갱신 where에 평탄화 두 컬럼을 포함하고 P2025 재시도 시 새 값으로 갱신한다', async () => {
    const service = new OutputInfoService();
    const pdfx1aRow = {
      ...baseRow,
      pdfStandard: 'PDFX1A',
      pdfx4OutputIntent: 'fogra39',
      pdfx1aFlattenDpi: 300,
      pdfx1aFlattenQuality: 100,
    };
    const changedRow = {
      ...pdfx1aRow,
      pdfx1aFlattenDpi: 150,
      pdfx1aFlattenQuality: 85,
    };
    const conflict = Object.assign(new Error('conflict'), { code: 'P2025' });
    mockFindUnique.mockResolvedValueOnce(pdfx1aRow).mockResolvedValueOnce(changedRow);
    mockUpdate.mockRejectedValueOnce(conflict).mockResolvedValueOnce({ ...changedRow, name: 'renamed' });
    const retried = await service.update('comp-1', 'out-1', { name: 'renamed' });
    expect(mockUpdate).toHaveBeenCalledTimes(2);
    const firstWhere = (mockUpdate.mock.calls[0]?.[0] as { where: Record<string, unknown> }).where;
    expect(firstWhere).toMatchObject({
      pdfStandard: 'PDFX1A',
      pdfx4OutputIntent: 'fogra39',
      pdfx1aFlattenDpi: 300,
      pdfx1aFlattenQuality: 100,
    });
    const secondWhere = (mockUpdate.mock.calls[1]?.[0] as { where: Record<string, unknown> }).where;
    expect(secondWhere).toMatchObject({
      pdfStandard: 'PDFX1A',
      pdfx4OutputIntent: 'fogra39',
      pdfx1aFlattenDpi: 150,
      pdfx1aFlattenQuality: 85,
    });
    expect(retried.pdfx1aFlattenDpi).toBe(150);
    expect(retried.pdfx1aFlattenQuality).toBe(85);
  });

  it('PDFX1A 전환(PDFX4/NONE), 불변식 위반, 저장된 범위 밖 flatten 값 및 하한/비정수 경계를 검증한다', async () => {
    const service = new OutputInfoService();
    const pdfx1aRow = {
      ...baseRow,
      pdfStandard: 'PDFX1A',
      pdfx4OutputIntent: 'fogra39',
      pdfx1aFlattenDpi: 600,
      pdfx1aFlattenQuality: 90,
    };

    // PDFX1A -> PDFX4 clears dpi/quality while keeping intent
    mockFindUnique.mockResolvedValueOnce(pdfx1aRow);
    mockUpdate.mockResolvedValueOnce({
      ...pdfx1aRow,
      pdfStandard: 'PDFX4',
      pdfx1aFlattenDpi: null,
      pdfx1aFlattenQuality: null,
    });
    const toX4 = await service.update('comp-1', 'out-1', { pdfStandard: 'PDFX4' });
    const toX4Data = (mockUpdate.mock.calls[0]?.[0] as { data: Record<string, unknown> }).data;
    expect(toX4Data).toMatchObject({
      pdfStandard: 'PDFX4',
      pdfx4OutputIntent: 'fogra39',
      pdfx1aFlattenDpi: null,
      pdfx1aFlattenQuality: null,
    });
    expect(toX4.pdfx4OutputIntent).toBe('fogra39');
    expect(toX4.pdfx1aFlattenDpi).toBeNull();
    expect(toX4.pdfx1aFlattenQuality).toBeNull();

    // PDFX1A -> NONE clears all 3 fields
    mockFindUnique.mockResolvedValueOnce(pdfx1aRow);
    mockUpdate.mockResolvedValueOnce({
      ...pdfx1aRow,
      pdfStandard: 'NONE',
      pdfx4OutputIntent: null,
      pdfx1aFlattenDpi: null,
      pdfx1aFlattenQuality: null,
    });
    const toNone = await service.update('comp-1', 'out-1', { pdfStandard: 'NONE' });
    const toNoneData = (mockUpdate.mock.calls[1]?.[0] as { data: Record<string, unknown> }).data;
    expect(toNoneData).toMatchObject({
      pdfStandard: 'NONE',
      pdfx4OutputIntent: null,
      pdfx1aFlattenDpi: null,
      pdfx1aFlattenQuality: null,
    });
    expect(toNone.pdfx4OutputIntent).toBeNull();
    expect(toNone.pdfx1aFlattenDpi).toBeNull();
    expect(toNone.pdfx1aFlattenQuality).toBeNull();

    // PDFX1A PATCH { pdfx4OutputIntent: null } -> 400
    mockFindUnique.mockResolvedValueOnce(pdfx1aRow);
    await expect(service.update('comp-1', 'out-1', { pdfx4OutputIntent: null })).rejects.toMatchObject({
      status: 400,
    });

    // PDFX1A PATCH { enablePressPdf: false } -> 400
    mockFindUnique.mockResolvedValueOnce(pdfx1aRow);
    await expect(service.update('comp-1', 'out-1', { enablePressPdf: false })).rejects.toMatchObject({
      status: 400,
    });

    // PDFX1A PATCH { enableTiff: true } -> 400
    mockFindUnique.mockResolvedValueOnce(pdfx1aRow);
    await expect(service.update('comp-1', 'out-1', { enableTiff: true })).rejects.toMatchObject({
      status: 400,
    });

    // PDFX1A PATCH { enablePressPdf: false, pdfStandard: 'NONE' } -> 200
    mockFindUnique.mockResolvedValueOnce(pdfx1aRow);
    mockUpdate.mockResolvedValueOnce({
      ...pdfx1aRow,
      enablePressPdf: false,
      pdfStandard: 'NONE',
      pdfx4OutputIntent: null,
      pdfx1aFlattenDpi: null,
      pdfx1aFlattenQuality: null,
    });
    const turnedOff = await service.update('comp-1', 'out-1', {
      enablePressPdf: false,
      pdfStandard: 'NONE',
    });
    expect(turnedOff.enablePressPdf).toBe(false);
    expect(turnedOff.pdfStandard).toBe('NONE');
    expect(turnedOff.pdfx4OutputIntent).toBeNull();
    expect(turnedOff.pdfx1aFlattenDpi).toBeNull();
    expect(turnedOff.pdfx1aFlattenQuality).toBeNull();

    // Stored out-of-range pdfx1aFlattenDpi rejected with 400 on unrelated PATCH
    mockUpdate.mockClear();
    mockFindUnique.mockResolvedValueOnce({ ...pdfx1aRow, pdfx1aFlattenDpi: 5000 });
    await expect(service.update('comp-1', 'out-1', { name: 'renamed' })).rejects.toMatchObject({
      status: 400,
    });
    expect(mockUpdate).not.toHaveBeenCalled();

    // Lower boundary (dpi: 71), negative quality (-1), and non-integer values -> 400
    const baseCreate = {
      name: 'boundary',
      enablePdf: false,
      enablePressPdf: true,
      enableTiff: false,
      enableCropMarks: false,
      enableBleedMarks: false,
      pdfStandard: 'PDFX1A' as const,
      pdfx4OutputIntent: 'fogra39' as const,
    };
    await expect(service.create('comp-1', { ...baseCreate, pdfx1aFlattenDpi: 71 })).rejects.toMatchObject({
      status: 400,
    });
    await expect(service.create('comp-1', { ...baseCreate, pdfx1aFlattenQuality: -1 })).rejects.toMatchObject({
      status: 400,
    });
    await expect(service.create('comp-1', { ...baseCreate, pdfx1aFlattenDpi: 300.5 })).rejects.toMatchObject({
      status: 400,
    });
    await expect(service.create('comp-1', { ...baseCreate, pdfx1aFlattenQuality: 85.5 })).rejects.toMatchObject({
      status: 400,
    });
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
