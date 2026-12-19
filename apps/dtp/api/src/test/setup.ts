import { beforeAll, afterAll } from "vitest";
import { prisma } from "@publix/dtp-db";

beforeAll(async () => {
  await prisma.$connect();
});

afterAll(async () => {
  await prisma.$disconnect();
});
