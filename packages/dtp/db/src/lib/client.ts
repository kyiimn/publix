import "dotenv/config";
import { PrismaClient } from "../generated/client.js";
import { PrismaPg } from "@prisma/adapter-pg";
import pg from "pg";

const pool = new pg.Pool({ connectionString: process.env.DTP_DATABASE_URL });
const adapter = new PrismaPg(pool);

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
};

/**
 * Shared Prisma client singleton for the DTP database.
 *
 * Uses the `pg` Pool + `PrismaPg` adapter and deduplicates the instance on
 * `globalThis` outside production to survive dev-server module reloads.
 * Disconnects on `beforeExit`.
 *
 * @example
 * ```ts
 * import { prisma } from '@publix/dtp-db';
 * const titles = await prisma.title.findMany();
 * ```
 */
export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    adapter,
    log: process.env.NODE_ENV === "development" ? ["error", "warn"] : ["error"],
  });

if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = prisma;

process.on("beforeExit", async (): Promise<void> => {
  await prisma.$disconnect();
});
