import { describe, expect, it, vi } from "vitest";
import type { CreatePagePlanRequest, GenerateDailyRequest } from "@publix/cts-dto";
import { HttpError } from "@/lib/http-error";

const mocks = vi.hoisted(() => ({
  publishFindFirst: vi.fn(),
  mediaInfoFindUnique: vi.fn(),
  pagePlanCreate: vi.fn(),
  assertPageLimitAvailable: vi.fn(),
  createInitialPageLayout: vi.fn(),
  createInitialPageLayoutsForPublish: vi.fn(),
  transaction: vi.fn(),
  tx: {
    $executeRaw: vi.fn(),
    companyRole: { findUnique: vi.fn() },
    publish: { create: vi.fn() },
    mediaInfo: { update: vi.fn() },
    weekPlan: { findMany: vi.fn() },
    pagePlan: { createMany: vi.fn(), count: vi.fn() },
  },
}));

vi.mock("@publix/cts-db", () => ({
  prisma: {
    publish: { findFirst: mocks.publishFindFirst },
    mediaInfo: { findUnique: mocks.mediaInfoFindUnique },
    pagePlan: { create: mocks.pagePlanCreate },
    $transaction: mocks.transaction,
  },
  isPrismaError: () => false,
}));

vi.mock("@/lib/scope-assertions", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/scope-assertions")>();
  return {
    ...actual,
    withCompanyQuotaLock: (_companyUid: string, run: (tx: unknown) => Promise<unknown>) => run({}),
    assertPageLimitAvailable: mocks.assertPageLimitAvailable,
  };
});

vi.mock("@/modules/editor/page-layout/page-layout-creator", () => ({
  createInitialPageLayout: mocks.createInitialPageLayout,
  createInitialPageLayoutsForPublish: mocks.createInitialPageLayoutsForPublish,
}));

const { PagePlanService } = await import("./daily-plan.service");

const COMPANY_UID = "11111111-1111-4111-8111-111111111111";
const MEDIA_UID = "22222222-2222-4222-8222-222222222222";
const PUBLISH_UID = "33333333-3333-4333-8333-333333333333";
const USER_UID = "44444444-4444-4444-8444-444444444444";

const createDto: CreatePagePlanRequest = {
  mediaUid: MEDIA_UID,
  pubDate: "20260101",
  sectionUid: "55555555-5555-4555-8555-555555555555",
  regionUid: "66666666-6666-4666-8666-666666666666",
  pageStructUid: "77777777-7777-4777-8777-777777777777",
  pageName: "종합",
  page: 1,
  sectionPage: 1,
  colorType: "CMYK",
};

const generateDto: GenerateDailyRequest = { mediaUid: MEDIA_UID, pubDate: "20260101", pressNum: 2 };

const pageLimitError = new HttpError(422, "해당 게재일의 면 수 한도를 초과했습니다.", "PAGE_LIMIT_EXCEEDED");

describe("PagePlanService 한도 적용", () => {
  it("단건 지면 추가 시 한도 초과면 422를 전파하고 아무것도 생성하지 않는다", async () => {
    mocks.publishFindFirst.mockResolvedValue({ uid: PUBLISH_UID });
    mocks.assertPageLimitAvailable.mockRejectedValue(pageLimitError);

    await expect(new PagePlanService().create(COMPANY_UID, createDto, USER_UID)).rejects.toMatchObject({
      status: 422,
      code: "PAGE_LIMIT_EXCEEDED",
    });
    expect(mocks.pagePlanCreate).not.toHaveBeenCalled();
    expect(mocks.createInitialPageLayout).not.toHaveBeenCalled();
  });

  it("일일계획 일괄 생성 시 한도 초과면 트랜잭션을 중단하고 레이아웃을 만들지 않는다", async () => {
    mocks.mediaInfoFindUnique.mockResolvedValue({ uid: MEDIA_UID, pressNum: 1, company: { uid: COMPANY_UID } });
    mocks.transaction.mockImplementation(async (fn: (tx: typeof mocks.tx) => Promise<unknown>) => fn(mocks.tx));
    mocks.tx.companyRole.findUnique.mockResolvedValue({ userLimit: 0, mediaLimit: 0, pageLimit: 1, storageLimit: 0 });
    mocks.tx.publish.create.mockResolvedValue({ uid: PUBLISH_UID, mediaUid: MEDIA_UID, pubDate: "20260101", pressNum: 2 });
    mocks.tx.weekPlan.findMany.mockResolvedValue([
      {
        sectionUid: createDto.sectionUid,
        regionUid: createDto.regionUid,
        pageStructUid: createDto.pageStructUid,
        pageName: createDto.pageName,
        page: createDto.page,
        sectionPage: createDto.sectionPage,
        colorType: createDto.colorType,
        adInfoUid: null,
        workerUserUid: null,
        pageHeaderUid: null,
        pageTemplateUid: null,
      },
    ]);
    mocks.tx.pagePlan.count.mockResolvedValue(2);

    await expect(new PagePlanService().generateDaily(COMPANY_UID, generateDto, USER_UID)).rejects.toMatchObject({
      status: 422,
      code: "PAGE_LIMIT_EXCEEDED",
    });
    expect(mocks.createInitialPageLayoutsForPublish).not.toHaveBeenCalled();
  });
});
