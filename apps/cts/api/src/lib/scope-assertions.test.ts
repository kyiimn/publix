/**
 * `assertPageLimitAvailable` / `assertStorageAvailable` 단위 테스트.
 *
 * CompanyRole 한도(`pageLimit`: 게재일당 지면 수, `storageLimit`: 이미지/광고 데이터 GB)가
 * 0=무제한 및 초과 차단 규칙대로 동작하는지 검증한다.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  companyRoleFindUnique: vi.fn(),
  pagePlanCount: vi.fn(),
  imageAggregate: vi.fn(),
  adAggregate: vi.fn(),
  transaction: vi.fn(),
  executeRaw: vi.fn(),
  agentGrantCount: vi.fn(),
}));

vi.mock("@publix/cts-db", () => ({
  prisma: {
    companyRole: { findUnique: mocks.companyRoleFindUnique },
    pagePlan: { count: mocks.pagePlanCount },
    image: { aggregate: mocks.imageAggregate },
    ad: { aggregate: mocks.adAggregate },
    agentGrant: { count: mocks.agentGrantCount },
    $transaction: mocks.transaction,
  },
}));

const {
  assertPageLimitAvailable,
  assertStorageAvailable,
  getCompanyStorageUsage,
  withCompanyQuotaLock,
  countValidMcpGrants,
  getCompanyLimits,
} = await import("./scope-assertions");

const COMPANY_UID = "11111111-1111-4111-8111-111111111111";
const PUBLISH_UID = "22222222-2222-4222-8222-222222222222";
const GIGABYTE = 1024 ** 3;

type Limits = {
  userLimit: number;
  mediaLimit: number;
  pageLimit: number;
  storageLimit: number;
  mcpLimit: number;
};

const limits = (overrides: Partial<Limits> = {}): Limits => ({
  userLimit: 0,
  mediaLimit: 0,
  pageLimit: 0,
  storageLimit: 0,
  mcpLimit: 0,
  ...overrides,
});

const usage = (imageBytes: number | null, adBytes: number | null): void => {
  mocks.imageAggregate.mockResolvedValue({ _sum: { fileSize: imageBytes } });
  mocks.adAggregate.mockResolvedValue({ _sum: { fileSize: adBytes } });
};

describe("assertPageLimitAvailable", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("pageLimit이 0이면 무제한으로 통과하고 지면 수를 세지 않는다", async () => {
    mocks.companyRoleFindUnique.mockResolvedValue(limits());

    await expect(assertPageLimitAvailable(COMPANY_UID, PUBLISH_UID)).resolves.toBeUndefined();
    expect(mocks.pagePlanCount).not.toHaveBeenCalled();
  });

  it("CompanyRole이 없으면 무제한으로 간주한다", async () => {
    mocks.companyRoleFindUnique.mockResolvedValue(null);

    await expect(assertPageLimitAvailable(COMPANY_UID, PUBLISH_UID)).resolves.toBeUndefined();
    expect(mocks.pagePlanCount).not.toHaveBeenCalled();
  });

  it("현재 지면 수가 한도 미만이면 통과한다", async () => {
    mocks.companyRoleFindUnique.mockResolvedValue(limits({ pageLimit: 3 }));
    mocks.pagePlanCount.mockResolvedValue(2);

    await expect(assertPageLimitAvailable(COMPANY_UID, PUBLISH_UID)).resolves.toBeUndefined();
    expect(mocks.pagePlanCount).toHaveBeenCalledWith({ where: { publishUid: PUBLISH_UID } });
  });

  it("현재 지면 수가 한도에 도달하면 422 PAGE_LIMIT_EXCEEDED를 던진다", async () => {
    mocks.companyRoleFindUnique.mockResolvedValue(limits({ pageLimit: 3 }));
    mocks.pagePlanCount.mockResolvedValue(3);

    await expect(assertPageLimitAvailable(COMPANY_UID, PUBLISH_UID)).rejects.toMatchObject({
      status: 422,
      code: "PAGE_LIMIT_EXCEEDED",
    });
  });
});

describe("getCompanyStorageUsage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("이미지와 광고 원본 크기를 합산한다", async () => {
    usage(1_000, 2_500);

    await expect(getCompanyStorageUsage(COMPANY_UID)).resolves.toBe(3_500);
  });

  it("집계 값이 null이면 0으로 처리한다", async () => {
    usage(null, null);

    await expect(getCompanyStorageUsage(COMPANY_UID)).resolves.toBe(0);
  });
});

describe("assertStorageAvailable", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("storageLimit이 0이면 무제한으로 통과하고 사용량을 조회하지 않는다", async () => {
    mocks.companyRoleFindUnique.mockResolvedValue(limits());

    await expect(assertStorageAvailable(COMPANY_UID, 10 * GIGABYTE)).resolves.toBeUndefined();
    expect(mocks.imageAggregate).not.toHaveBeenCalled();
    expect(mocks.adAggregate).not.toHaveBeenCalled();
  });

  it("CompanyRole이 없으면 무제한으로 간주한다", async () => {
    mocks.companyRoleFindUnique.mockResolvedValue(null);

    await expect(assertStorageAvailable(COMPANY_UID, GIGABYTE)).resolves.toBeUndefined();
    expect(mocks.imageAggregate).not.toHaveBeenCalled();
  });

  it("추가 후 사용량이 한도 이하이면 통과한다", async () => {
    mocks.companyRoleFindUnique.mockResolvedValue(limits({ storageLimit: 1 }));
    usage(GIGABYTE - 500, 0);

    await expect(assertStorageAvailable(COMPANY_UID, 400)).resolves.toBeUndefined();
  });

  it("추가 후 사용량이 한도를 넘으면 422 STORAGE_LIMIT_EXCEEDED를 던진다", async () => {
    mocks.companyRoleFindUnique.mockResolvedValue(limits({ storageLimit: 1 }));
    usage(GIGABYTE - 100, 0);

    await expect(assertStorageAvailable(COMPANY_UID, 200)).rejects.toMatchObject({
      status: 422,
      code: "STORAGE_LIMIT_EXCEEDED",
    });
  });
});

describe("withCompanyQuotaLock", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("advisory lock을 획득한 뒤 작업을 실행하고 결과를 반환한다", async () => {
    const tx = { $executeRaw: mocks.executeRaw };
    mocks.transaction.mockImplementation(async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx));
    const run = vi.fn(async () => "done");

    await expect(withCompanyQuotaLock(COMPANY_UID, run)).resolves.toBe("done");
    expect(mocks.executeRaw).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith(tx);
  });
});

describe("getCompanyLimits", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("CompanyRole의 다섯 한도를 모두 반환한다", async () => {
    mocks.companyRoleFindUnique.mockResolvedValue(
      limits({ userLimit: 1, mediaLimit: 2, pageLimit: 3, storageLimit: 4, mcpLimit: -1 }),
    );

    await expect(getCompanyLimits(COMPANY_UID)).resolves.toEqual({
      userLimit: 1,
      mediaLimit: 2,
      pageLimit: 3,
      storageLimit: 4,
      mcpLimit: -1,
    });
  });

  it("CompanyRole이 없으면 각 한도를 0(무제한)으로 간주한다", async () => {
    mocks.companyRoleFindUnique.mockResolvedValue(null);

    await expect(getCompanyLimits(COMPANY_UID)).resolves.toEqual({
      userLimit: 0,
      mediaLimit: 0,
      pageLimit: 0,
      storageLimit: 0,
      mcpLimit: 0,
    });
  });
});

describe("countValidMcpGrants", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("유효 grant 수를 반환한다", async () => {
    mocks.agentGrantCount.mockResolvedValue(2);

    await expect(countValidMcpGrants(COMPANY_UID)).resolves.toBe(2);
    expect(mocks.agentGrantCount).toHaveBeenCalledWith({
      where: {
        companyUid: COMPANY_UID,
        isUse: true,
        revokedAt: null,
        OR: [{ expiresAt: null }, { expiresAt: { gt: expect.any(Date) } }],
      },
    });
  });

  it("커스텀 db stub을 사용한다", async () => {
    const customCount = vi.fn().mockResolvedValue(5);

    await expect(
      countValidMcpGrants(
        COMPANY_UID,
        { agentGrant: { count: customCount } } as unknown as Parameters<
          typeof countValidMcpGrants
        >[1],
      ),
    ).resolves.toBe(5);
    expect(customCount).toHaveBeenCalledTimes(1);
    expect(mocks.agentGrantCount).not.toHaveBeenCalled();
  });
});
