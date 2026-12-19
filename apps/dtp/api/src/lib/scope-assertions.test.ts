import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "@publix/dtp-db";
import { ErrorCode } from "@publix/core";
import { assertTitleOwnership } from "./scope-assertions";

const companyUids: string[] = [];

const createCompany = async (name: string): Promise<string> => {
  const company = await prisma.company.create({ data: { name: `${name}-${randomUUID()}` } });
  companyUids.push(company.uid);
  return company.uid;
};

afterAll(async () => {
  await prisma.company.deleteMany({ where: { uid: { in: companyUids } } });
});

describe("scope assertions", () => {
  it("returns 404 NOT_FOUND for a missing entity", async () => {
    const companyUid = await createCompany("scope-a");

    await expect(assertTitleOwnership(companyUid, randomUUID())).rejects.toMatchObject({
      status: 404,
      code: ErrorCode.NOT_FOUND,
    });
  });

  it("returns 403 SCOPE_MISMATCH for another company's entity", async () => {
    const companyA = await createCompany("scope-a");
    const companyB = await createCompany("scope-b");
    const titleB = await prisma.title.create({
      data: { companyUid: companyB, name: `B Title ${randomUUID()}` },
    });

    await expect(assertTitleOwnership(companyA, titleB.uid)).rejects.toMatchObject({
      status: 403,
      code: ErrorCode.SCOPE_MISMATCH,
    });
    await expect(assertTitleOwnership(companyB, titleB.uid)).resolves.toBeUndefined();
  });
});
