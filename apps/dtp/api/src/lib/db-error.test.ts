import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  isPrismaError: vi.fn(),
}));

vi.mock("@publix/dtp-db", () => ({
  isPrismaError: mocks.isPrismaError,
}));

const { throwPrismaAsHttpError } = await import("./db-error");

const prismaError = (code: string, meta?: unknown): Error & { code: string; meta?: unknown } =>
  Object.assign(new Error("prisma"), { code, ...(meta !== undefined && { meta }) });

const captureError = (run: () => never): unknown => {
  try {
    run();
  } catch (error) {
    return error;
  }
  return undefined;
};

describe("throwPrismaAsHttpError", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("maps P2002 to 422 DUPLICATE", () => {
    mocks.isPrismaError.mockReturnValue(true);

    const caught = captureError(() =>
      throwPrismaAsHttpError(prismaError("P2002", { target: ["loginId"] })),
    );

    expect(caught).toMatchObject({ status: 422, code: "DUPLICATE" });
  });

  it("maps P2025 to 404 NOT_FOUND", () => {
    mocks.isPrismaError.mockReturnValue(true);

    const caught = captureError(() => throwPrismaAsHttpError(prismaError("P2025")));

    expect(caught).toMatchObject({ status: 404, code: "NOT_FOUND" });
  });

  it("rethrows non-Prisma errors unchanged", () => {
    mocks.isPrismaError.mockReturnValue(false);
    const error = new Error("plain");

    const caught = captureError(() => throwPrismaAsHttpError(error));

    expect(caught).toBe(error);
  });
});
