import { describe, expect, it, vi } from "vitest";
import type { CreateMediaRequest } from "@publix/cts-dto";

const mocks = vi.hoisted(() => ({
  transaction: vi.fn(),
  tx: {
    $executeRaw: vi.fn(),
    companyRole: { findUnique: vi.fn() },
    mediaInfo: { count: vi.fn(), create: vi.fn() },
  },
}));

vi.mock("@publix/cts-db", () => ({
  prisma: { $transaction: mocks.transaction },
  isPrismaError: () => false,
}));

const { MediaService } = await import("./media.service");

const COMPANY_UID = "11111111-1111-4111-8111-111111111111";

const dto: CreateMediaRequest = {
  mediaId: 1,
  name: "테스트 매체",
  pressNum: 0,
  publishDays: [0, 1, 2, 3, 4, 5, 6],
  isUse: true,
};

describe("MediaService 한도 적용", () => {
  it("mediaLimit 초과면 422를 전파하고 매체를 생성하지 않는다", async () => {
    mocks.transaction.mockImplementation(async (fn: (tx: typeof mocks.tx) => Promise<unknown>) => fn(mocks.tx));
    mocks.tx.companyRole.findUnique.mockResolvedValue({ userLimit: 0, mediaLimit: 1, pageLimit: 0, storageLimit: 0 });
    mocks.tx.mediaInfo.count.mockResolvedValue(1);

    await expect(new MediaService().create(COMPANY_UID, dto)).rejects.toMatchObject({
      status: 422,
      code: "MEDIA_LIMIT_EXCEEDED",
    });
    expect(mocks.tx.mediaInfo.create).not.toHaveBeenCalled();
  });
});
