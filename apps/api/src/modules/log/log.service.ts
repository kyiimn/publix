import { prisma } from "@paper-gen/db";
import type { LogAction, LogModule, Prisma } from "@paper-gen/db";
import { createLogger } from "@paper-gen/core";
import type { ActorContext, LogEntryInput } from "./log-context";

const logger = createLogger("LogService");

/**
 * 감사 로그 서비스 — 시스템 내 주요 이벤트를 `log` 테이블에 기록한다.
 *
 * 성공한 이벤트만 로깅한다 (실패는 로깅하지 않음).
 * 컨트롤러에서 서비스 호출 성공 후 `log()` 메서드를 호출하여 기록한다.
 *
 * @example
 * const logService = new LogService();
 *
 * // 로그인 성공 후
 * await logService.log(actorContext, {
 *   action: LogAction.LOGIN,
 *   module: LogModule.AUTH,
 *   entityType: "UserInfo",
 *   entityUid: userUid,
 *   after: { loginAt: new Date().toISOString() },
 * });
 *
 * // 게시글 잠금 후
 * await logService.log(actorContext, {
 *   action: LogAction.LOCK,
 *   module: LogModule.DESK,
 *   entityType: "Article",
 *   entityUid: articleUid,
 *   before: { isLock: false, lockUserUid: null },
 *   after: { isLock: true, lockUserUid: userUid },
 * });
 */
export class LogService {
  /**
   * 감사 로그를 기록한다. 실패 시 예외를 throw하지 않고 로그만 남긴다 (best-effort).
   *
   * @param actor - 액터 컨텍스트 (companyUid, userUid, IP 등)
   * @param entry - 로그 엔트리 (action, module, entityType, before/after 등)
   * @returns 생성된 Log 레코드 (실패 시 void)
   * @throws 없음 (best-effort — 실패해도 요청 흐름에 영향 X)
   */
  log = async (actor: ActorContext, entry: LogEntryInput): Promise<void> => {
    try {
      const data: Prisma.LogUncheckedCreateInput = {
        companyUid: actor.companyUid,
        userUid: actor.userUid ?? null,
        userLoginId: actor.userLoginId ?? null,
        userName: actor.userName ?? null,
        mediaUid: actor.mediaUid ?? null,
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
      };

      await prisma.log.create({ data });
    } catch (error) {
      // Best-effort: 로깅 실패가 비즈니스 로직에 영향을 주지 않도록 예외를 삼킨다.
      logger.error("Failed to write audit log", {
        action: entry.action,
        entityType: entry.entityType,
        entityUid: entry.entityUid,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  };

  /**
   * 여러 로그 엔트리를 한 번에 기록한다 (벌크 작업용 — 예: releaseAllLocks).
   *
   * @param actor - 액터 컨텍스트
   * @param entries - 로그 엔트리 배열
   * @returns 없음 (best-effort)
   */
  logMany = async (actor: ActorContext, entries: LogEntryInput[]): Promise<void> => {
    if (entries.length === 0) return;
    try {
      const data: Prisma.LogUncheckedCreateInput[] = entries.map((entry) => ({
        companyUid: actor.companyUid,
        userUid: actor.userUid ?? null,
        userLoginId: actor.userLoginId ?? null,
        userName: actor.userName ?? null,
        mediaUid: actor.mediaUid ?? null,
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
      }));

      await prisma.log.createMany({ data });
    } catch (error) {
      logger.error("Failed to write bulk audit logs", {
        count: entries.length,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  };
}

/**
 * 싱글톤 인스턴스 — 모든 컨트롤러에서 공유한다.
 */
export const logService = new LogService();