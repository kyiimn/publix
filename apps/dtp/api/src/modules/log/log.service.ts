import { prisma, type Prisma } from "@publix/dtp-db";
import { createLogger } from "@publix/core";
import type { ActorContext, LogEntryInput } from "./log-context";

const logger = createLogger("LogService");

const toLogData = (
  actor: ActorContext,
  entry: LogEntryInput,
): Prisma.LogUncheckedCreateInput => ({
  companyUid: actor.companyUid,
  userUid: actor.userUid ?? null,
  userLoginId: actor.userLoginId ?? null,
  userName: actor.userName ?? null,
  userRoles: (actor.userRoles ?? null) as unknown as Prisma.InputJsonValue,
  module: entry.module,
  action: entry.action,
  entityType: entry.entityType,
  entityUid: entry.entityUid ?? null,
  method: actor.method ?? null,
  route: actor.route ?? null,
  clientSource: actor.clientSource ?? null,
  requestId: actor.requestId ?? null,
  ipAddress: actor.ipAddress ?? null,
  before: (entry.before ?? null) as unknown as Prisma.InputJsonValue,
  after: (entry.after ?? null) as unknown as Prisma.InputJsonValue,
  metadata: (entry.metadata ?? null) as unknown as Prisma.InputJsonValue,
});

export class LogService {
  log = async (actor: ActorContext, entry: LogEntryInput): Promise<void> => {
    try {
      await prisma.log.create({ data: toLogData(actor, entry) });
    } catch (error) {
      logger.error("Failed to write audit log", {
        action: entry.action,
        entityType: entry.entityType,
        entityUid: entry.entityUid,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  };

  logMany = async (actor: ActorContext, entries: LogEntryInput[]): Promise<void> => {
    if (entries.length === 0) return;
    try {
      await prisma.log.createMany({
        data: entries.map((entry) => toLogData(actor, entry)),
      });
    } catch (error) {
      logger.error("Failed to write bulk audit logs", {
        count: entries.length,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  };
}

export const logService = new LogService();
