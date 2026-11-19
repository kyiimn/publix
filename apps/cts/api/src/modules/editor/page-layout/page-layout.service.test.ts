import { describe, expect, it, vi } from "vitest";
import type { CreateNewPageLayoutRequest } from "@publix/cts-dto";
import { HttpError } from "@/lib/http-error";

const mocks = vi.hoisted(() => ({
  publishFindFirst: vi.fn(),
  pagePlanCreate: vi.fn(),
  assertPageLimitAvailable: vi.fn(),
  createInitialPageLayout: vi.fn(),
}));

vi.mock("@publix/cts-db", () => ({
  prisma: {
    publish: { findFirst: mocks.publishFindFirst },
    pagePlan: { create: mocks.pagePlanCreate },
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

vi.mock("./page-layout-creator", () => ({
  createInitialPageLayout: mocks.createInitialPageLayout,
}));

const { PageLayoutService } = await import("./page-layout.service");

const COMPANY_UID = "11111111-1111-4111-8111-111111111111";
const MEDIA_UID = "22222222-2222-4222-8222-222222222222";
const USER_UID = "33333333-3333-4333-8333-333333333333";

const dto: CreateNewPageLayoutRequest = {
  mediaUid: MEDIA_UID,
  pubDate: "20260101",
  editionUid: "44444444-4444-4444-8444-444444444444",
  sectionUid: "55555555-5555-4555-8555-555555555555",
  regionUid: "66666666-6666-4666-8666-666666666666",
  pageStructUid: "77777777-7777-4777-8777-777777777777",
  pageName: "종합",
  page: 1,
  sectionPage: 1,
  colorType: "CMYK",
};

describe("PageLayoutService 한도 적용", () => {
  it("에디터 새 지면 추가가 한도를 넘으면 422를 전파하고 PagePlan/레이아웃을 만들지 않는다", async () => {
    mocks.publishFindFirst.mockResolvedValue({ uid: "88888888-8888-4888-8888-888888888888" });
    mocks.assertPageLimitAvailable.mockRejectedValue(
      new HttpError(422, "해당 게재일의 면 수 한도를 초과했습니다.", "PAGE_LIMIT_EXCEEDED"),
    );

    await expect(new PageLayoutService().createNewPage(COMPANY_UID, USER_UID, dto)).rejects.toMatchObject({
      status: 422,
      code: "PAGE_LIMIT_EXCEEDED",
    });
    expect(mocks.pagePlanCreate).not.toHaveBeenCalled();
    expect(mocks.createInitialPageLayout).not.toHaveBeenCalled();
  });
});
