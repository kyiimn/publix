import { describe, expect, it, vi, beforeEach } from 'vitest';

const mockFindMany = vi.fn();
const mockCount = vi.fn();
const mockFindUnique = vi.fn();
const mockCreate = vi.fn();
const mockUpdate = vi.fn();
const mockDelete = vi.fn();

vi.mock('@publix/dtp-db', () => ({
  Prisma: { DbNull: Symbol('DbNull') },
  isPrismaError: (error: unknown): boolean =>
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    typeof (error as { code: unknown }).code === 'string',
  prisma: {
    outputPreset: {
      findMany: mockFindMany,
      count: mockCount,
      findUnique: mockFindUnique,
      create: mockCreate,
      update: mockUpdate,
      delete: mockDelete,
    },
  },
}));

const { OutputPresetService, formatOutputPreset } = await import('./output-preset.service.js');

const baseRow = {
  uid: 'preset-1',
  companyUid: 'comp-1',
  name: '인쇄 프리셋',
  enablePdf: false,
  enablePressPdf: true,
  enableTiff: false,
  enableCropMarks: true,
  enableBleedMarks: false,
  pdfTarget: null,
  pressPdfTarget: { type: 'LOCAL', filename: 'press.pdf' },
  tiffTarget: null,
  pdfStandard: null,
  pdfx4OutputIntent: null,
  spotColorPolicy: null,
  pdfx1aVersion: null,
  pdfx1aFlattenDpi: null,
  pdfx1aFlattenQuality: null,
  createdAt: new Date('2026-12-24T00:00:00.000Z'),
  updatedAt: new Date('2026-12-24T00:00:00.000Z'),
};

const baseDto = {
  name: '인쇄 프리셋',
  enablePdf: false,
  enablePressPdf: true,
  enableTiff: false,
  enableCropMarks: true,
  enableBleedMarks: false,
  pressPdfTarget: { type: 'LOCAL' as const, filename: 'press.pdf', ftp_port: 21 },
  pdfStandard: 'NONE' as const,
  spotColorPolicy: 'convert-to-process' as const,
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe('OutputPresetService — PDF/X-4 프리셋 필드', () => {
  it('기존 null 값을 NONE / convert-to-process로 정규화한다', () => {
    const formatted = formatOutputPreset(baseRow);
    expect(formatted.pdfStandard).toBe('NONE');
    expect(formatted.pdfx4OutputIntent).toBeNull();
    expect(formatted.spotColorPolicy).toBe('convert-to-process');
  });

  it('PDFX4에서 저장된 알 수 없는 pdfx4OutputIntent 문자열을 보존하고 NONE에서는 null로 정규화한다', () => {
    const preserved = formatOutputPreset({
      ...baseRow,
      pdfStandard: 'PDFX4',
      pdfx4OutputIntent: 'legacy-unknown',
    });
    expect(preserved.pdfStandard).toBe('PDFX4');
    expect(preserved.pdfx4OutputIntent).toBe('legacy-unknown');

    const cleared = formatOutputPreset({
      ...baseRow,
      pdfStandard: 'NONE',
      pdfx4OutputIntent: 'legacy-unknown',
    });
    expect(cleared.pdfStandard).toBe('NONE');
    expect(cleared.pdfx4OutputIntent).toBeNull();
  });

  it('PDF/X-4 프리셋을 생성하고 저장 필드를 검증한다', async () => {
    const service = new OutputPresetService();
    const createdRow = {
      ...baseRow,
      pdfStandard: 'PDFX4',
      pdfx4OutputIntent: 'fogra39',
      spotColorPolicy: 'preserve',
    };
    mockCreate.mockResolvedValue(createdRow);
    const result = await service.create('comp-1', {
      ...baseDto,
      pdfStandard: 'PDFX4',
      pdfx4OutputIntent: 'fogra39',
      spotColorPolicy: 'preserve',
    });
    expect(result.pdfStandard).toBe('PDFX4');
    expect(result.pdfx4OutputIntent).toBe('fogra39');
    expect(result.spotColorPolicy).toBe('preserve');
    expect(mockCreate).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        pdfStandard: 'PDFX4',
        pdfx4OutputIntent: 'fogra39',
        spotColorPolicy: 'preserve',
      }),
    }));
  });

  it('PDF/X-4 유효 상태 위반과 TIFF 비호환을 거부한다', async () => {
    const service = new OutputPresetService();
    await expect(service.create('comp-1', {
      ...baseDto,
      enablePressPdf: false,
      pdfStandard: 'PDFX4',
      pdfx4OutputIntent: 'fogra39',
    })).rejects.toMatchObject({ status: 400 });
    await expect(service.create('comp-1', {
      ...baseDto,
      pdfStandard: 'PDFX4',
      pdfx4OutputIntent: 'unknown' as Parameters<typeof service.create>[1]['pdfx4OutputIntent'],
    })).rejects.toMatchObject({ status: 400 });
    await expect(service.create('comp-1', {
      ...baseDto,
      enableTiff: true,
      pdfStandard: 'PDFX4',
      pdfx4OutputIntent: 'fogra39',
    })).rejects.toMatchObject({ status: 422 });
  });

  it('PATCH는 생략과 명시적 null을 구분하고 NONE 전환 시 의도를 지운다', async () => {
    const service = new OutputPresetService();
    const pdfx4Row = {
      ...baseRow,
      pdfStandard: 'PDFX4',
      pdfx4OutputIntent: 'fogra39',
      spotColorPolicy: 'preserve',
    };
    mockFindUnique.mockResolvedValueOnce(pdfx4Row);
    mockUpdate.mockResolvedValueOnce({ ...pdfx4Row, name: 'renamed' });
    const renamed = await service.update('comp-1', 'preset-1', { name: 'renamed' });
    const call = mockUpdate.mock.calls[0]?.[0] as { data: Record<string, unknown> };
    expect(call.data).toEqual({ name: 'renamed' });
    expect(renamed.pdfStandard).toBe('PDFX4');
    expect(renamed.pdfx4OutputIntent).toBe('fogra39');
    expect(renamed.spotColorPolicy).toBe('preserve');

    mockFindUnique.mockResolvedValueOnce(pdfx4Row);
    await expect(service.update('comp-1', 'preset-1', { pdfx4OutputIntent: null })).rejects.toMatchObject({ status: 400 });
    mockFindUnique.mockResolvedValueOnce(pdfx4Row);
    await expect(service.update('comp-1', 'preset-1', { enablePressPdf: false })).rejects.toMatchObject({ status: 400 });

    mockFindUnique.mockResolvedValueOnce(pdfx4Row);
    mockUpdate.mockResolvedValueOnce({ ...pdfx4Row, pdfStandard: 'NONE', pdfx4OutputIntent: null, spotColorPolicy: 'convert-to-process' });
    const switched = await service.update('comp-1', 'preset-1', { pdfStandard: 'NONE' });
    const switchCall = mockUpdate.mock.calls[1]?.[0] as { where: Record<string, unknown>; data: Record<string, unknown> };
    expect(switchCall.where).toMatchObject({
      uid: 'preset-1',
      companyUid: 'comp-1',
      name: '인쇄 프리셋',
      enablePdf: false,
      enablePressPdf: true,
      enableTiff: false,
      enableCropMarks: true,
      enableBleedMarks: false,
      pdfStandard: 'PDFX4',
      pdfx4OutputIntent: 'fogra39',
      spotColorPolicy: 'preserve',
      updatedAt: pdfx4Row.updatedAt,
    });
    expect(switchCall.data).toMatchObject({
      pdfStandard: 'NONE',
      pdfx4OutputIntent: null,
      spotColorPolicy: 'convert-to-process',
    });
    expect(switched.pdfStandard).toBe('NONE');
    expect(switched.pdfx4OutputIntent).toBeNull();
    expect(switched.spotColorPolicy).toBe('convert-to-process');

    // enablePressPdf=false + enableTiff=true + PDFX4 → 400
    await expect(service.create('comp-1', {
      ...baseDto,
      enablePressPdf: false,
      enableTiff: true,
      pdfStandard: 'PDFX4',
      pdfx4OutputIntent: 'fogra39',
    })).rejects.toMatchObject({ status: 400 });
  });

  it('스팟 컬러 정책만 수정할 수 있다 (PDFX4 상태 유지, NONE 상태에서는 convert-to-process로 정규화)', async () => {
    const service = new OutputPresetService();
    const pdfx4Row = {
      ...baseRow,
      pdfStandard: 'PDFX4',
      pdfx4OutputIntent: 'fogra39',
      spotColorPolicy: 'convert-to-process',
    };
    mockFindUnique.mockResolvedValueOnce(pdfx4Row);
    mockUpdate.mockResolvedValueOnce({ ...pdfx4Row, spotColorPolicy: 'preserve' });
    const result = await service.update('comp-1', 'preset-1', { spotColorPolicy: 'preserve' });
    expect(result.spotColorPolicy).toBe('preserve');
    expect((mockUpdate.mock.calls[0]?.[0] as { data: Record<string, unknown> }).data).toMatchObject({
      pdfStandard: 'PDFX4',
      pdfx4OutputIntent: 'fogra39',
      spotColorPolicy: 'preserve',
    });

    mockFindUnique.mockResolvedValueOnce(baseRow);
    mockUpdate.mockResolvedValueOnce({ ...baseRow, pdfStandard: 'NONE', pdfx4OutputIntent: null, spotColorPolicy: 'convert-to-process' });
    const noneResult = await service.update('comp-1', 'preset-1', { spotColorPolicy: 'preserve' });
    expect(noneResult.spotColorPolicy).toBe('convert-to-process');
    expect((mockUpdate.mock.calls[1]?.[0] as { data: Record<string, unknown> }).data).toMatchObject({
      pdfStandard: 'NONE',
      pdfx4OutputIntent: null,
      spotColorPolicy: 'convert-to-process',
    });
  });

  it('동시 변경 시 조건부 갱신 실패(P2025) 후 재검증하고 계속 충돌하면 409 VERSION_CONFLICT를 반환한다', async () => {
    const service = new OutputPresetService();
    const pdfx4Row = {
      ...baseRow,
      pdfStandard: 'PDFX4',
      pdfx4OutputIntent: 'fogra39',
      spotColorPolicy: 'preserve',
    };
    const changedRow = {
      ...baseRow,
      pdfStandard: 'NONE',
      pdfx4OutputIntent: null,
      spotColorPolicy: 'convert-to-process',
    };
    const conflict = Object.assign(new Error('conflict'), { code: 'P2025' });
    mockFindUnique.mockResolvedValueOnce(pdfx4Row).mockResolvedValueOnce(changedRow);
    mockUpdate.mockRejectedValueOnce(conflict).mockResolvedValueOnce({ ...changedRow, name: 'renamed' });
    const retried = await service.update('comp-1', 'preset-1', { name: 'renamed' });
    expect(mockUpdate).toHaveBeenCalledTimes(2);
    expect(retried.pdfStandard).toBe('NONE');
    expect(retried.pdfx4OutputIntent).toBeNull();

    mockFindUnique.mockResolvedValue(pdfx4Row);
    mockUpdate.mockRejectedValue(conflict);
    await expect(service.update('comp-1', 'preset-1', { name: 'again' })).rejects.toMatchObject({
      status: 409,
      code: 'VERSION_CONFLICT',
    });
  });

  it('rejects unknown non-null pdfStandard and spotColorPolicy DB values with 500, cross-company with 404, and invalid combined transitions', async () => {
    const service = new OutputPresetService();
    mockFindUnique.mockResolvedValueOnce({ ...baseRow, pdfStandard: 'PDFX3' });
    await expect(service.getByUid('comp-1', 'preset-1')).rejects.toMatchObject({ status: 500 });

    mockFindUnique.mockResolvedValueOnce({
      ...baseRow,
      pdfStandard: 'PDFX4',
      pdfx4OutputIntent: 'fogra39',
      spotColorPolicy: 'invalid-policy',
    });
    await expect(service.getByUid('comp-1', 'preset-1')).rejects.toMatchObject({
      status: 500,
      code: 'INTERNAL_ERROR',
    });
    expect(() =>
      formatOutputPreset({ ...baseRow, spotColorPolicy: 'invalid-policy' }),
    ).toThrow(/spotColorPolicy/);

    mockFindUnique.mockResolvedValueOnce({ ...baseRow, companyUid: 'other-comp' });
    await expect(service.getByUid('comp-1', 'preset-1')).rejects.toMatchObject({ status: 404 });

    const pdfx4Row = {
      ...baseRow,
      pdfStandard: 'PDFX4',
      pdfx4OutputIntent: 'fogra39',
      spotColorPolicy: 'preserve',
    };
    mockFindUnique.mockResolvedValueOnce(pdfx4Row);
    await expect(service.update('comp-1', 'preset-1', { enableTiff: true })).rejects.toMatchObject({
      status: 422,
    });

    mockFindUnique.mockResolvedValueOnce(pdfx4Row);
    await expect(
      service.update('comp-1', 'preset-1', { pdfStandard: 'NONE', enableTiff: true }),
    ).rejects.toMatchObject({ status: 422 });

    mockFindUnique.mockResolvedValueOnce(pdfx4Row);
    mockUpdate.mockResolvedValueOnce({
      ...pdfx4Row,
      enablePressPdf: false,
      pdfStandard: 'NONE',
      pdfx4OutputIntent: null,
      spotColorPolicy: 'convert-to-process',
    });
    const turnedOff = await service.update('comp-1', 'preset-1', {
      pdfStandard: 'NONE',
      enablePressPdf: false,
    });
    expect(turnedOff.enablePressPdf).toBe(false);
    expect(turnedOff.pdfStandard).toBe('NONE');
    expect(turnedOff.pdfx4OutputIntent).toBeNull();
  });

  it('rejects renaming a PDFX4 row with legacy unknown pdfx4OutputIntent (400) and returns 404 when deleted during retry', async () => {
    const service = new OutputPresetService();
    mockFindUnique.mockResolvedValueOnce({
      ...baseRow,
      pdfStandard: 'PDFX4',
      pdfx4OutputIntent: 'legacy-unknown',
      spotColorPolicy: 'convert-to-process',
    });
    await expect(service.update('comp-1', 'preset-1', { name: 'renamed' })).rejects.toMatchObject({
      status: 400,
    });
    expect(mockUpdate).not.toHaveBeenCalled();

    // Corrupt pdfStandard row can be recovered with PATCH { pdfStandard: 'NONE' },
    // while omitting pdfStandard still rejects with HTTP 500.
    const corruptRow = {
      ...baseRow,
      pdfStandard: 'PDFX3',
      pdfx4OutputIntent: 'fogra39',
      spotColorPolicy: 'preserve',
    };
    mockFindUnique.mockResolvedValueOnce(corruptRow);
    await expect(service.update('comp-1', 'preset-1', { name: 'renamed' })).rejects.toMatchObject({
      status: 500,
    });
    mockFindUnique.mockResolvedValueOnce(corruptRow);
    mockUpdate.mockResolvedValueOnce({
      ...corruptRow,
      pdfStandard: 'NONE',
      pdfx4OutputIntent: null,
      spotColorPolicy: 'convert-to-process',
    });
    const recovered = await service.update('comp-1', 'preset-1', { pdfStandard: 'NONE' });
    expect(recovered.pdfStandard).toBe('NONE');
    expect(recovered.pdfx4OutputIntent).toBeNull();
    expect(recovered.spotColorPolicy).toBe('convert-to-process');

    const conflict = Object.assign(new Error('not found'), { code: 'P2025' });
    mockFindUnique
      .mockResolvedValueOnce({
        ...baseRow,
        pdfStandard: 'PDFX4',
        pdfx4OutputIntent: 'fogra39',
        spotColorPolicy: 'preserve',
      })
      .mockResolvedValueOnce(null);
    mockUpdate.mockRejectedValueOnce(conflict);
    await expect(service.update('comp-1', 'preset-1', { name: 'after-delete' })).rejects.toMatchObject({
      status: 404,
    });
    expect(mockUpdate).toHaveBeenCalledTimes(2);
    expect(mockFindUnique).toHaveBeenCalledTimes(5);

    // Corrupt spotColorPolicy on a NONE row must reject BEFORE committing an unrelated rename update.
    mockUpdate.mockClear();
    mockFindUnique.mockResolvedValueOnce({
      ...baseRow,
      pdfStandard: 'NONE',
      pdfx4OutputIntent: null,
      spotColorPolicy: 'BOGUS',
    });
    await expect(service.update('comp-1', 'preset-1', { name: 'renamed-no-commit' })).rejects.toMatchObject({
      status: 500,
      code: 'INTERNAL_ERROR',
    });
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it('returns null instead of casting when malformed target JSON is not a plain object or is a malformed plain object', () => {
    const formatted = formatOutputPreset({
      ...baseRow,
      pdfTarget: 'corrupt',
      pressPdfTarget: [1, 2, 3],
      tiffTarget: 42,
    });
    expect(formatted.pdfTarget).toBeNull();
    expect(formatted.pressPdfTarget).toBeNull();
    expect(formatted.tiffTarget).toBeNull();

    const malformedPlain = formatOutputPreset({
      ...baseRow,
      pdfTarget: { type: 'LOCAL', filename: '   ' },
      pressPdfTarget: { foo: 'bar' },
      tiffTarget: { type: 'FTP', filename: 'out.pdf' },
    });
    expect(malformedPlain.pdfTarget).toBeNull();
    expect(malformedPlain.pressPdfTarget).toBeNull();
    expect(malformedPlain.tiffTarget).toBeNull();
  });

  it('lists presets via getAll() with and without pagination/search', async () => {
    const service = new OutputPresetService();
    mockFindMany.mockResolvedValueOnce([baseRow]);
    mockCount.mockResolvedValueOnce(1);

    const paginated = await service.getAll('comp-1', {
      page: 2,
      limit: 10,
      sortBy: 'name',
      sortOrder: 'asc',
      search: '인쇄',
    });
    expect(mockFindMany).toHaveBeenCalledWith({
      where: {
        companyUid: 'comp-1',
        name: { contains: '인쇄', mode: 'insensitive' },
      },
      orderBy: { name: 'asc' },
      skip: 10,
      take: 10,
    });
    expect(paginated).toMatchObject({
      total: 1,
      page: 2,
      limit: 10,
    });
    expect(paginated.items[0]?.pdfStandard).toBe('NONE');

    mockFindMany.mockResolvedValueOnce([baseRow]);
    mockCount.mockResolvedValueOnce(1);
    const unpaginated = await service.getAll('comp-1', {
      sortBy: 'createdAt',
      sortOrder: 'desc',
    });
    expect(unpaginated.page).toBeUndefined();
    expect(unpaginated.limit).toBeUndefined();
    expect(unpaginated.items).toHaveLength(1);
  });

  it('deletes presets including corrupt rows and returns 404 for cross-company or P2025', async () => {
    const service = new OutputPresetService();

    // Happy path (even with corrupt pdfStandard / spotColorPolicy — does NOT call formatOutputPreset)
    mockFindUnique.mockResolvedValueOnce({ uid: 'preset-1', companyUid: 'comp-1' });
    mockDelete.mockResolvedValueOnce({
      ...baseRow,
      pdfStandard: 'PDFX3',
      spotColorPolicy: 'bad-policy',
    });
    await expect(service.delete('comp-1', 'preset-1')).resolves.toBeUndefined();
    expect(mockFindUnique).toHaveBeenCalledWith({
      where: { uid: 'preset-1' },
      select: { uid: true, companyUid: true },
    });
    expect(mockDelete).toHaveBeenCalledWith({ where: { uid: 'preset-1', companyUid: 'comp-1' } });

    // Cross-company delete → 404 without calling delete
    mockDelete.mockClear();
    mockFindUnique.mockResolvedValueOnce({ uid: 'preset-1', companyUid: 'other-comp' });
    await expect(service.delete('comp-1', 'preset-1')).rejects.toMatchObject({ status: 404 });
    expect(mockDelete).not.toHaveBeenCalled();

    // Missing row → 404 without calling delete
    mockFindUnique.mockResolvedValueOnce(null);
    await expect(service.delete('comp-1', 'preset-1')).rejects.toMatchObject({ status: 404 });
    expect(mockDelete).not.toHaveBeenCalled();

    // Concurrent deletion (P2025) → 404
    mockFindUnique.mockResolvedValueOnce({ uid: 'preset-1', companyUid: 'comp-1' });
    mockDelete.mockRejectedValueOnce(Object.assign(new Error('not found'), { code: 'P2025' }));
    await expect(service.delete('comp-1', 'preset-1')).rejects.toMatchObject({ status: 404 });
  });
});

describe('OutputPresetService — PDF/X-1a 프리셋 필드', () => {
  it('PDFX1A에서 flatten 값을 보존하고 PDFX4/NONE에서는 정리한다', () => {
    const pdfx1a = formatOutputPreset({
      ...baseRow,
      pdfStandard: 'PDFX1A',
      pdfx4OutputIntent: 'fogra39',
      spotColorPolicy: 'preserve',
      pdfx1aFlattenDpi: 600,
      pdfx1aFlattenQuality: 90,
    });
    expect(pdfx1a.pdfStandard).toBe('PDFX1A');
    expect(pdfx1a.pdfx4OutputIntent).toBe('fogra39');
    expect(pdfx1a.spotColorPolicy).toBe('preserve');
    expect(pdfx1a.pdfx1aFlattenDpi).toBe(600);
    expect(pdfx1a.pdfx1aFlattenQuality).toBe(90);

    const pdfx4 = formatOutputPreset({
      ...baseRow,
      pdfStandard: 'PDFX4',
      pdfx4OutputIntent: 'fogra39',
      pdfx1aFlattenDpi: 600,
      pdfx1aFlattenQuality: 90,
    });
    expect(pdfx4.pdfx1aFlattenDpi).toBeNull();
    expect(pdfx4.pdfx1aFlattenQuality).toBeNull();

    const none = formatOutputPreset({
      ...baseRow,
      pdfStandard: 'NONE',
      pdfx1aFlattenDpi: 600,
      pdfx1aFlattenQuality: 90,
    });
    expect(none.pdfx4OutputIntent).toBeNull();
    expect(none.pdfx1aFlattenDpi).toBeNull();
    expect(none.pdfx1aFlattenQuality).toBeNull();
  });

  it('PDF/X-1a 프리셋을 생성하고 flatten 필드를 저장한다', async () => {
    const service = new OutputPresetService();
    const createdRow = {
      ...baseRow,
      pdfStandard: 'PDFX1A',
      pdfx4OutputIntent: 'fogra39',
      spotColorPolicy: 'preserve',
      pdfx1aFlattenDpi: 600,
      pdfx1aFlattenQuality: 90,
    };
    mockCreate.mockResolvedValue(createdRow);
    const result = await service.create('comp-1', {
      ...baseDto,
      pdfStandard: 'PDFX1A',
      pdfx4OutputIntent: 'fogra39',
      spotColorPolicy: 'preserve',
      pdfx1aFlattenDpi: 600,
      pdfx1aFlattenQuality: 90,
    });
    expect(result.pdfStandard).toBe('PDFX1A');
    expect(result.pdfx1aFlattenDpi).toBe(600);
    expect(result.pdfx1aFlattenQuality).toBe(90);
    expect(mockCreate).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        pdfStandard: 'PDFX1A',
        pdfx4OutputIntent: 'fogra39',
        spotColorPolicy: 'preserve',
        pdfx1aFlattenDpi: 600,
        pdfx1aFlattenQuality: 90,
      }),
    }));
  });

  it('PDF/X-1a 범위 밖 flatten 값과 누락 ICC를 400으로 거부한다', async () => {
    const service = new OutputPresetService();
    await expect(service.create('comp-1', {
      ...baseDto,
      pdfStandard: 'PDFX1A',
      pdfx4OutputIntent: 'fogra39',
      pdfx1aFlattenDpi: 5000,
    })).rejects.toMatchObject({ status: 400 });
    await expect(service.create('comp-1', {
      ...baseDto,
      pdfStandard: 'PDFX1A',
    })).rejects.toMatchObject({ status: 400 });
  });

  it('PATCH에서 flatten 필드 생략/명시적 null을 구분하고 PDFX4 전환 시 정리한다', async () => {
    const service = new OutputPresetService();
    const pdfx1aRow = {
      ...baseRow,
      pdfStandard: 'PDFX1A',
      pdfx4OutputIntent: 'fogra39',
      spotColorPolicy: 'preserve',
      pdfx1aFlattenDpi: 600,
      pdfx1aFlattenQuality: 90,
    };
    mockFindUnique.mockResolvedValueOnce(pdfx1aRow);
    mockUpdate.mockResolvedValueOnce({ ...pdfx1aRow, name: 'renamed' });
    const renamed = await service.update('comp-1', 'preset-1', { name: 'renamed' });
    const call = mockUpdate.mock.calls[0]?.[0] as { where: Record<string, unknown>; data: Record<string, unknown> };
    expect(call.data).toEqual({ name: 'renamed' });
    expect(call.where).toMatchObject({
      pdfx1aFlattenDpi: 600,
      pdfx1aFlattenQuality: 90,
    });
    expect(renamed.pdfx1aFlattenDpi).toBe(600);
    expect(renamed.pdfx1aFlattenQuality).toBe(90);

    // Explicit null clears only the specified flatten field while preserving the other
    mockFindUnique.mockResolvedValueOnce(pdfx1aRow);
    mockUpdate.mockResolvedValueOnce({ ...pdfx1aRow, pdfx1aFlattenDpi: null });
    const clearedDpi = await service.update('comp-1', 'preset-1', { pdfx1aFlattenDpi: null });
    const clearedDpiCall = mockUpdate.mock.calls[1]?.[0] as { data: Record<string, unknown> };
    expect(clearedDpiCall.data).toMatchObject({
      pdfStandard: 'PDFX1A',
      pdfx4OutputIntent: 'fogra39',
      spotColorPolicy: 'preserve',
      pdfx1aFlattenDpi: null,
      pdfx1aFlattenQuality: 90,
    });
    expect(clearedDpi.pdfx1aFlattenDpi).toBeNull();
    expect(clearedDpi.pdfx1aFlattenQuality).toBe(90);

    mockFindUnique.mockResolvedValueOnce(pdfx1aRow);
    mockUpdate.mockResolvedValueOnce({ ...pdfx1aRow, pdfx1aFlattenQuality: null });
    const clearedQuality = await service.update('comp-1', 'preset-1', { pdfx1aFlattenQuality: null });
    const clearedQualityCall = mockUpdate.mock.calls[2]?.[0] as { data: Record<string, unknown> };
    expect(clearedQualityCall.data).toMatchObject({
      pdfStandard: 'PDFX1A',
      pdfx4OutputIntent: 'fogra39',
      spotColorPolicy: 'preserve',
      pdfx1aFlattenDpi: 600,
      pdfx1aFlattenQuality: null,
    });
    expect(clearedQuality.pdfx1aFlattenDpi).toBe(600);
    expect(clearedQuality.pdfx1aFlattenQuality).toBeNull();

    mockFindUnique.mockResolvedValueOnce(pdfx1aRow);
    mockUpdate.mockResolvedValueOnce({
      ...pdfx1aRow,
      pdfStandard: 'PDFX4',
      pdfx1aFlattenDpi: null,
      pdfx1aFlattenQuality: null,
    });
    const switched = await service.update('comp-1', 'preset-1', { pdfStandard: 'PDFX4' });
    const switchCall = mockUpdate.mock.calls[3]?.[0] as { data: Record<string, unknown> };
    expect(switchCall.data).toMatchObject({
      pdfStandard: 'PDFX4',
      pdfx4OutputIntent: 'fogra39',
      pdfx1aFlattenDpi: null,
      pdfx1aFlattenQuality: null,
    });
    expect(switched.pdfx1aFlattenDpi).toBeNull();
    expect(switched.pdfx1aFlattenQuality).toBeNull();
  });

  it('PDFX1A에서 NONE 전환, 불변식 위반, 저장된 범위 밖 flatten 값을 검증한다', async () => {
    const service = new OutputPresetService();
    const pdfx1aRow = {
      ...baseRow,
      pdfStandard: 'PDFX1A',
      pdfx4OutputIntent: 'fogra39',
      spotColorPolicy: 'preserve',
      pdfx1aFlattenDpi: 600,
      pdfx1aFlattenQuality: 90,
    };

    // PDFX1A -> NONE clears all 3 fields and resets spotColorPolicy
    mockFindUnique.mockResolvedValueOnce(pdfx1aRow);
    mockUpdate.mockResolvedValueOnce({
      ...pdfx1aRow,
      pdfStandard: 'NONE',
      pdfx4OutputIntent: null,
      spotColorPolicy: 'convert-to-process',
      pdfx1aFlattenDpi: null,
      pdfx1aFlattenQuality: null,
    });
    const toNone = await service.update('comp-1', 'preset-1', { pdfStandard: 'NONE' });
    const toNoneCall = mockUpdate.mock.calls[0]?.[0] as { data: Record<string, unknown> };
    expect(toNoneCall.data).toMatchObject({
      pdfStandard: 'NONE',
      pdfx4OutputIntent: null,
      spotColorPolicy: 'convert-to-process',
      pdfx1aFlattenDpi: null,
      pdfx1aFlattenQuality: null,
    });
    expect(toNone.pdfx4OutputIntent).toBeNull();
    expect(toNone.spotColorPolicy).toBe('convert-to-process');
    expect(toNone.pdfx1aFlattenDpi).toBeNull();
    expect(toNone.pdfx1aFlattenQuality).toBeNull();

    // PDFX1A PATCH { pdfx4OutputIntent: null } -> 400
    mockFindUnique.mockResolvedValueOnce(pdfx1aRow);
    await expect(service.update('comp-1', 'preset-1', { pdfx4OutputIntent: null })).rejects.toMatchObject({
      status: 400,
    });

    // PDFX1A PATCH { enablePressPdf: false } -> 400
    mockFindUnique.mockResolvedValueOnce(pdfx1aRow);
    await expect(service.update('comp-1', 'preset-1', { enablePressPdf: false })).rejects.toMatchObject({
      status: 400,
    });

    // PDFX1A PATCH { enableTiff: true } -> 422 (PRESET_OPTION_CONFLICT)
    mockFindUnique.mockResolvedValueOnce(pdfx1aRow);
    await expect(service.update('comp-1', 'preset-1', { enableTiff: true })).rejects.toMatchObject({
      status: 422,
    });

    // PDFX1A PATCH { enablePressPdf: false, pdfStandard: 'NONE' } -> 200
    mockFindUnique.mockResolvedValueOnce(pdfx1aRow);
    mockUpdate.mockResolvedValueOnce({
      ...pdfx1aRow,
      enablePressPdf: false,
      pdfStandard: 'NONE',
      pdfx4OutputIntent: null,
      spotColorPolicy: 'convert-to-process',
      pdfx1aFlattenDpi: null,
      pdfx1aFlattenQuality: null,
    });
    const turnedOff = await service.update('comp-1', 'preset-1', {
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
    mockFindUnique.mockResolvedValueOnce({
      ...pdfx1aRow,
      pdfx1aFlattenDpi: 5000,
    });
    await expect(service.update('comp-1', 'preset-1', { name: 'renamed' })).rejects.toMatchObject({
      status: 400,
    });
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it('충돌 재시도 시 조건부 갱신 where에 새 flatten 컬럼을 포함한다', async () => {
    const service = new OutputPresetService();
    const pdfx1aRow = {
      ...baseRow,
      pdfStandard: 'PDFX1A',
      pdfx4OutputIntent: 'fogra39',
      spotColorPolicy: 'convert-to-process',
      pdfx1aFlattenDpi: 300,
      pdfx1aFlattenQuality: 100,
    };
    const changedRow = {
      ...pdfx1aRow,
      pdfx1aFlattenDpi: 72,
    };
    const conflict = Object.assign(new Error('conflict'), { code: 'P2025' });
    mockFindUnique.mockResolvedValueOnce(pdfx1aRow).mockResolvedValueOnce(changedRow);
    mockUpdate.mockRejectedValueOnce(conflict).mockResolvedValueOnce({ ...changedRow, name: 'renamed' });
    const retried = await service.update('comp-1', 'preset-1', { name: 'renamed' });
    expect(mockUpdate).toHaveBeenCalledTimes(2);
    const secondWhere = (mockUpdate.mock.calls[1]?.[0] as { where: Record<string, unknown> }).where;
    expect(secondWhere).toMatchObject({
      pdfx1aFlattenDpi: 72,
      pdfx1aFlattenQuality: 100,
    });
    expect(retried.pdfx1aFlattenDpi).toBe(72);
  });
});

describe('OutputPresetService — PDF/X-1a 버전 필드', () => {
  it('formatOutputPreset: PDFX1A에서 pdfx1aVersion을 보존하고 PDFX4/NONE에서는 null로 정리하며 오염된 값을 500으로 거부한다', async () => {
    const pdfx1a = formatOutputPreset({
      ...baseRow,
      pdfStandard: 'PDFX1A',
      pdfx4OutputIntent: 'fogra39',
      spotColorPolicy: 'preserve',
      pdfx1aVersion: '2003',
    });
    expect(pdfx1a.pdfx1aVersion).toBe('2003');

    for (const standard of ['PDFX4', 'NONE'] as const) {
      const cleared = formatOutputPreset({
        ...baseRow,
        pdfStandard: standard,
        pdfx4OutputIntent: standard === 'PDFX4' ? 'fogra39' : null,
        pdfx1aVersion: '2003',
      });
      expect(cleared.pdfx1aVersion).toBeNull();
    }

    expect(() =>
      formatOutputPreset({
        ...baseRow,
        pdfStandard: 'PDFX1A',
        pdfx4OutputIntent: 'fogra39',
        pdfx1aVersion: '2005',
      }),
    ).toThrow(/pdfx1aVersion/);

    const service = new OutputPresetService();
    mockFindUnique.mockResolvedValueOnce({
      ...baseRow,
      pdfStandard: 'PDFX1A',
      pdfx4OutputIntent: 'fogra39',
      pdfx1aVersion: '2005',
    });
    await expect(service.getByUid('comp-1', 'preset-1')).rejects.toMatchObject({
      status: 500,
      code: 'INTERNAL_ERROR',
    });
  });

  it('create: PDFX1A에서 pdfx1aVersion을 저장하고 PDFX4/NONE에서는 null로 정리한다', async () => {
    const service = new OutputPresetService();
    const createdRow = {
      ...baseRow,
      pdfStandard: 'PDFX1A',
      pdfx4OutputIntent: 'fogra39',
      spotColorPolicy: 'preserve',
      pdfx1aVersion: '2003',
    };
    mockCreate.mockResolvedValueOnce(createdRow);
    const created = await service.create('comp-1', {
      ...baseDto,
      pdfStandard: 'PDFX1A',
      pdfx4OutputIntent: 'fogra39',
      spotColorPolicy: 'preserve',
      pdfx1aVersion: '2003',
    });
    expect(created.pdfx1aVersion).toBe('2003');
    expect(mockCreate.mock.calls[0]?.[0]).toMatchObject({
      data: expect.objectContaining({ pdfx1aVersion: '2003' }),
    });

    for (const standard of ['PDFX4', 'NONE'] as const) {
      mockCreate.mockResolvedValueOnce({
        ...baseRow,
        pdfStandard: standard,
        pdfx4OutputIntent: standard === 'PDFX4' ? 'fogra39' : null,
        spotColorPolicy: standard === 'PDFX4' ? 'preserve' : 'convert-to-process',
        pdfx1aVersion: null,
      });
      await service.create('comp-1', {
        ...baseDto,
        pdfStandard: standard,
        ...(standard === 'PDFX4'
          ? { pdfx4OutputIntent: 'fogra39' as const, spotColorPolicy: 'preserve' as const }
          : {}),
        pdfx1aVersion: '2003',
      });
      const call = mockCreate.mock.calls[mockCreate.mock.calls.length - 1]?.[0] as {
        data: Record<string, unknown>;
      };
      expect(call.data.pdfx1aVersion).toBeNull();
    }
  });

  it('update: 이름만 변경 시 pdfx1aVersion을 유지하고 명시적 null로 초기화한다', async () => {
    const service = new OutputPresetService();
    const pdfx1aRow = {
      ...baseRow,
      pdfStandard: 'PDFX1A',
      pdfx4OutputIntent: 'fogra39',
      spotColorPolicy: 'preserve',
      pdfx1aVersion: '2003',
    };
    mockFindUnique.mockResolvedValueOnce(pdfx1aRow);
    mockUpdate.mockResolvedValueOnce({ ...pdfx1aRow, name: 'renamed' });
    const renamed = await service.update('comp-1', 'preset-1', { name: 'renamed' });
    const renameCall = mockUpdate.mock.calls[0]?.[0] as {
      where: Record<string, unknown>;
      data: Record<string, unknown>;
    };
    expect(renameCall.where).toMatchObject({ pdfx1aVersion: '2003' });
    expect(renameCall.data).toEqual({ name: 'renamed' });
    expect(renamed.pdfx1aVersion).toBe('2003');

    mockFindUnique.mockResolvedValueOnce(pdfx1aRow);
    mockUpdate.mockResolvedValueOnce({ ...pdfx1aRow, pdfx1aVersion: null });
    const cleared = await service.update('comp-1', 'preset-1', { pdfx1aVersion: null });
    const clearedCall = mockUpdate.mock.calls[1]?.[0] as { data: Record<string, unknown> };
    expect(clearedCall.data).toMatchObject({
      pdfStandard: 'PDFX1A',
      pdfx4OutputIntent: 'fogra39',
      spotColorPolicy: 'preserve',
      pdfx1aVersion: null,
    });
    expect(cleared.pdfx1aVersion).toBeNull();
  });

  it('update: PDFX1A에서 PDFX4/NONE으로 전환하면 pdfx1aVersion을 null로 정리한다', async () => {
    const service = new OutputPresetService();
    const pdfx1aRow = {
      ...baseRow,
      pdfStandard: 'PDFX1A',
      pdfx4OutputIntent: 'fogra39',
      spotColorPolicy: 'preserve',
      pdfx1aVersion: '2003',
    };
    for (const [index, standard] of (['PDFX4', 'NONE'] as const).entries()) {
      mockFindUnique.mockResolvedValueOnce(pdfx1aRow);
      mockUpdate.mockResolvedValueOnce({
        ...pdfx1aRow,
        pdfStandard: standard,
        pdfx4OutputIntent: standard === 'PDFX4' ? 'fogra39' : null,
        spotColorPolicy: standard === 'PDFX4' ? 'preserve' : 'convert-to-process',
        pdfx1aVersion: null,
      });
      const switched = await service.update('comp-1', 'preset-1', { pdfStandard: standard });
      const call = mockUpdate.mock.calls[index]?.[0] as { data: Record<string, unknown> };
      expect(call.data).toMatchObject({ pdfStandard: standard, pdfx1aVersion: null });
      expect(switched.pdfx1aVersion).toBeNull();
    }
  });

  it('충돌 재시도 시 조건부 갱신 where에 pdfx1aVersion을 포함한다', async () => {
    const service = new OutputPresetService();
    const pdfx1aRow = {
      ...baseRow,
      pdfStandard: 'PDFX1A',
      pdfx4OutputIntent: 'fogra39',
      spotColorPolicy: 'preserve',
      pdfx1aVersion: '2003',
    };
    const changedRow = { ...pdfx1aRow, pdfx1aVersion: '2001' };
    const conflict = Object.assign(new Error('conflict'), { code: 'P2025' });
    mockFindUnique.mockResolvedValueOnce(pdfx1aRow).mockResolvedValueOnce(changedRow);
    mockUpdate.mockRejectedValueOnce(conflict).mockResolvedValueOnce({ ...changedRow, name: 'renamed' });
    const retried = await service.update('comp-1', 'preset-1', { name: 'renamed' });
    expect(mockUpdate).toHaveBeenCalledTimes(2);
    const firstWhere = (mockUpdate.mock.calls[0]?.[0] as { where: Record<string, unknown> }).where;
    const secondWhere = (mockUpdate.mock.calls[1]?.[0] as { where: Record<string, unknown> }).where;
    expect(firstWhere).toMatchObject({ pdfx1aVersion: '2003' });
    expect(secondWhere).toMatchObject({ pdfx1aVersion: '2001' });
    expect(retried.pdfx1aVersion).toBe('2001');
  });

  it('오염된 pdfx1aVersion 행을 PATCH { pdfx1aVersion } 또는 PATCH { pdfStandard: NONE }으로 복구한다', async () => {
    const service = new OutputPresetService();
    const corruptRow = {
      ...baseRow,
      pdfStandard: 'PDFX1A',
      pdfx4OutputIntent: 'fogra39',
      spotColorPolicy: 'preserve',
      pdfx1aVersion: '2005',
    };
    mockFindUnique.mockResolvedValueOnce(corruptRow);
    mockUpdate.mockResolvedValueOnce({ ...corruptRow, pdfx1aVersion: '2003' });
    const fixedVersion = await service.update('comp-1', 'preset-1', { pdfx1aVersion: '2003' });
    const fixCall = mockUpdate.mock.calls[0]?.[0] as {
      where: Record<string, unknown>;
      data: Record<string, unknown>;
    };
    expect(fixCall.where).toMatchObject({ pdfx1aVersion: '2005' });
    expect(fixCall.data).toMatchObject({ pdfx1aVersion: '2003' });
    expect(fixedVersion.pdfx1aVersion).toBe('2003');

    mockFindUnique.mockResolvedValueOnce(corruptRow);
    mockUpdate.mockResolvedValueOnce({
      ...corruptRow,
      pdfStandard: 'NONE',
      pdfx4OutputIntent: null,
      spotColorPolicy: 'convert-to-process',
      pdfx1aVersion: null,
    });
    const resetStandard = await service.update('comp-1', 'preset-1', { pdfStandard: 'NONE' });
    const resetCall = mockUpdate.mock.calls[1]?.[0] as { data: Record<string, unknown> };
    expect(resetCall.data).toMatchObject({ pdfStandard: 'NONE', pdfx1aVersion: null });
    expect(resetStandard.pdfx1aVersion).toBeNull();
  });
});
