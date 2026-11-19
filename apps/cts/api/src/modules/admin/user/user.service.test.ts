import { describe, expect, it, vi } from "vitest";
import type { CreateUserRequest } from "@publix/cts-dto";

const mocks = vi.hoisted(() => ({
  deptFindUnique: vi.fn(),
  transaction: vi.fn(),
  hash: vi.fn(),
  tx: {
    $executeRaw: vi.fn(),
    companyRole: { findUnique: vi.fn() },
    userInfo: { count: vi.fn(), create: vi.fn() },
    userRole: { create: vi.fn() },
  },
}));

vi.mock("@publix/cts-db", () => ({
  prisma: {
    deptInfo: { findUnique: mocks.deptFindUnique },
    $transaction: mocks.transaction,
  },
  isPrismaError: () => false,
}));

vi.mock("bcrypt", () => ({
  hash: mocks.hash,
  compare: vi.fn(),
}));

const { UserService } = await import("./user.service");

const COMPANY_UID = "11111111-1111-4111-8111-111111111111";
const DEPT_UID = "22222222-2222-4222-8222-222222222222";

const dto: CreateUserRequest = {
  deptUid: DEPT_UID,
  loginId: "tester",
  password: "password123",
  name: "테스터",
  isAdmin: false,
  isPlanner: false,
  isEditor: true,
  isAd: false,
  isPrintControl: false,
  isUse: true,
};

describe("UserService 한도 적용", () => {
  it("userLimit 초과면 422를 전파하고 사용자를 생성하지 않는다", async () => {
    mocks.deptFindUnique.mockResolvedValue({
      uid: DEPT_UID,
      companyUid: COMPANY_UID,
      name: "편집부",
      company: { name: "테스트" },
    });
    mocks.hash.mockResolvedValue("hashed-password");
    mocks.transaction.mockImplementation(async (fn: (tx: typeof mocks.tx) => Promise<unknown>) => fn(mocks.tx));
    mocks.tx.companyRole.findUnique.mockResolvedValue({ userLimit: 1, mediaLimit: 0, pageLimit: 0, storageLimit: 0 });
    mocks.tx.userInfo.count.mockResolvedValue(1);

    await expect(new UserService().create(COMPANY_UID, dto)).rejects.toMatchObject({
      status: 422,
      code: "USER_LIMIT_EXCEEDED",
    });
    expect(mocks.tx.userInfo.create).not.toHaveBeenCalled();
    expect(mocks.tx.userRole.create).not.toHaveBeenCalled();
  });
});
