import { describe, expect, it, vi } from "vitest";
import type { CreateImageRequest } from "@publix/cts-dto";
import { HttpError } from "@/lib/http-error";

const mocks = vi.hoisted(() => ({
  imageCreate: vi.fn(),
  assertStorageAvailable: vi.fn(),
}));

vi.mock("@publix/cts-db", () => ({
  prisma: { image: { create: mocks.imageCreate } },
  isPrismaError: () => false,
}));

vi.mock("@publix/imaging", () => ({
  renderMaskedPng: vi.fn(),
  getImageMetaExtended: vi.fn(),
  generateThumbnail: vi.fn(),
}));

vi.mock("@/lib/scope-assertions", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/scope-assertions")>();
  return {
    ...actual,
    assertMediaOwnership: vi.fn(async () => undefined),
    assertStorageAvailable: mocks.assertStorageAvailable,
    withCompanyQuotaLock: (_companyUid: string, run: (tx: unknown) => Promise<unknown>) => run({}),
  };
});

const { ImageService } = await import("./image.service");

const COMPANY_UID = "11111111-1111-4111-8111-111111111111";
const MEDIA_UID = "22222222-2222-4222-8222-222222222222";
const USER_UID = "33333333-3333-4333-8333-333333333333";

const dto: CreateImageRequest = {
  mediaUid: MEDIA_UID,
  pubDate: "20260101",
  editionUid: "44444444-4444-4444-8444-444444444444",
  sectionUid: "55555555-5555-4555-8555-555555555555",
  page: 1,
  baseCode: 1,
  imageType: "IMAGE",
  title: "테스트 이미지",
  fileSize: 1024,
  skipPathExtraction: false,
  isFixed: false,
  isLock: false,
  version: 1,
};

describe("ImageService 용량 한도", () => {
  it("storageLimit 초과면 422를 전파하고 이미지 레코드를 만들지 않는다", async () => {
    mocks.assertStorageAvailable.mockRejectedValue(
      new HttpError(422, "데이터 용량 한도를 초과했습니다.", "STORAGE_LIMIT_EXCEEDED"),
    );

    await expect(new ImageService().create(COMPANY_UID, dto, undefined, USER_UID)).rejects.toMatchObject({
      status: 422,
      code: "STORAGE_LIMIT_EXCEEDED",
    });
    expect(mocks.imageCreate).not.toHaveBeenCalled();
  });
});
