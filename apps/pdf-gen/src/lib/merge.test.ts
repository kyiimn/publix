import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockFindFirst = vi.fn();

vi.mock('@paper-gen/db', () => ({
  prisma: {
    printControl: {
      findFirst: mockFindFirst,
    },
  },
}));

const { fetchMergeTarget } = await import('./merge.js');

beforeEach(() => {
  mockFindFirst.mockReset();
});

describe('fetchMergeTarget', () => {
  it('returns null when no INIT PrintControl rows exist', async () => {
    mockFindFirst.mockResolvedValue(null);

    const result = await fetchMergeTarget();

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
              },
            },
          },
        },
      },
      take: 1,
    });
  });

  it('returns MergeTarget with uid, version, companyUid, pubDate', async () => {
    mockFindFirst.mockResolvedValue({
      uid: 'pc-001',
      version: 3,
      publish: {
        pubDate: '20260731',
        media: {
          companyUid: 'company-001',
        },
      },
    });

    const result = await fetchMergeTarget();

    expect(result).toEqual({
      uid: 'pc-001',
      version: 3,
      companyUid: 'company-001',
      pubDate: '20260731',
    });
  });

  it('uses status INIT and orderBy pressedAt asc', async () => {
    mockFindFirst.mockResolvedValue(null);

    await fetchMergeTarget();

    const call = mockFindFirst.mock.calls[0]![0] as {
      where: { status: string };
      orderBy: { pressedAt: string };
    };
    expect(call.where.status).toBe('INIT');
    expect(call.orderBy.pressedAt).toBe('asc');
  });
});