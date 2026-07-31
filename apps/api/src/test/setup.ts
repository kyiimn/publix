import { beforeAll, afterAll } from "vitest";
import { prisma } from "@paper-gen/db";

beforeAll(async () => {
  await prisma.$connect();
});
afterAll(async () => {
  await prisma.$disconnect();
});

export async function cleanAllTables(): Promise<void> {
  // e.g. await prisma.userToken.deleteMany({});
  //      await prisma.user.deleteMany({});
}

export { prisma };