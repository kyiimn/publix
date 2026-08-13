import type { LogAction, LogModule } from "@paper-gen/db";
import type { AuthUserEntity } from "@/modules/auth/auth.types";

/**
 * 컨트롤러에서 로깅 호출 시 전달하는 컨텍스트 데이터.
 * 서비스 메서드 결과에서 추출한 before/after 스냅샷과 엔티티 식별 정보를 담는다.
 *
 * @example
 * // 컨트롤러에서 사용
 * const article = await this._service.lock(companyUid, uid, userUid);
 * await logContext.log({
 *   action: LogAction.LOCK,
 *   module: LogModule.DESK,
 *   entityType: "Article",
 *   entityUid: uid,
 *   after: { isLock: true, lockUserUid: userUid },
 * });
 */
export interface LogEntryInput {
  /** 행동 종류 */
  action: LogAction;
  /** 기능 영역 */
  module: LogModule;
  /** 대상 엔티티 타입명 (예: "PageLayout", "Article", "UserInfo") */
  entityType: string;
  /** 대상 엔티티 UID (login 등은 userUid와 동일) */
  entityUid?: string;
  /** 변경 전 상태 (JSON) — null이면 신규 생성 */
  before?: unknown;
  /** 변경 후 상태 (JSON) — null이면 삭제 */
  after?: unknown;
  /** 추가 메타데이터 (버전 번호, 파일 정보, diff 요약 등) */
  metadata?: unknown;
}

/**
 * Express Request에서 추출 가능한 액터 컨텍스트.
 * 컨트롤러에서 req.user와 req를 통해 자동 수집된다.
 */
export interface ActorContext {
  companyUid: string;
  userUid?: string;
  userLoginId?: string;
  userName?: string;
  mediaUid?: string | null;
  userRoles?: {
    isAdmin: boolean;
    isPlanner: boolean;
    isEditor: boolean;
    isAd: boolean;
    isPrintControl: boolean;
  };
  method?: string;
  route?: string;
  clientSource?: string;
  requestId?: string;
  ipAddress?: string;
}

/**
 * AuthUserEntity에서 ActorContext를 추출한다.
 *
 * @param user - 인증된 사용자 엔티티 (req.user)
 * @param req - Express Request (IP, method, route 추출용)
 * @returns 액터 컨텍스트
 */
export const extractActor = (
  user: AuthUserEntity,
  req: { method?: string; path?: string; ip?: string; get?: (name: string) => string | undefined; route?: { path?: string } },
): ActorContext => {
  const clientSource = deriveClientSource(req.path ?? "");
  return {
    companyUid: user.companyUid,
    userUid: user.uid,
    userLoginId: user.loginId,
    userName: user.name,
    mediaUid: user.mediaUid,
    userRoles: {
      isAdmin: user.isAdmin,
      isPlanner: user.isPlanner,
      isEditor: user.isEditor,
      isAd: user.isAd,
      isPrintControl: user.isPrintControl,
    },
    method: req.method,
    route: req.route?.path ?? req.path,
    clientSource,
    ipAddress: req.ip,
  };
};

/**
 * 시스템 모듈용 액터 컨텍스트 (req.user 없이 IP 기반 식별).
 *
 * @param companyUid - URL 파라미터에서 추출한 회사 UID
 * @param req - Express Request
 * @returns 시스템 액터 컨텍스트 (userUid = null)
 */
export const extractSystemActor = (
  companyUid: string,
  req: { method?: string; path?: string; ip?: string; get?: (name: string) => string | undefined; route?: { path?: string } },
): ActorContext => {
  const clientSource = deriveClientSource(req.path ?? "");
  return {
    companyUid,
    method: req.method,
    route: req.route?.path ?? req.path,
    clientSource,
    ipAddress: req.ip,
  };
};

/**
 * 라우트 경로에서 클라이언트 소스를 파생한다.
 *
 * @param path - Express 라우트 경로 (예: "/editor/page-layout/:uid/open")
 * @returns 클라이언트 소스 문자열
 * @example
 * deriveClientSource("/editor/page-layout/abc/open") // → "layout-ui"
 * deriveClientSource("/system/company/comp-001/dept") // → "system-ui"
 */
export const deriveClientSource = (path: string): string => {
  if (path.startsWith("/system")) return "system-ui";
  return "layout-ui";
};