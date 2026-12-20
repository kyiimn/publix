import type { LogAction, LogModule } from "@publix/dtp-db";
import type { AuthUserEntity } from "@/modules/auth/auth.types";

export type LogEntryInput = {
  action: LogAction;
  module: LogModule;
  entityType: string;
  entityUid?: string;
  before?: unknown;
  after?: unknown;
  metadata?: unknown;
};

export type ActorContext = {
  companyUid: string;
  userUid?: string;
  userLoginId?: string;
  userName?: string;
  userRoles?: { companyRole: string };
  method?: string;
  route?: string;
  clientSource?: string;
  requestId?: string;
  ipAddress?: string;
};

export type RequestLike = {
  method?: string;
  path?: string;
  baseUrl?: string;
  originalUrl?: string;
  ip?: string;
  route?: { path?: string };
};

const resolveRequestPath = (req: RequestLike): string => {
  if (req.originalUrl !== undefined && req.originalUrl.length > 0) {
    return req.originalUrl.split("?")[0] ?? req.originalUrl;
  }
  return `${req.baseUrl ?? ""}${req.path ?? ""}`;
};

export const deriveClientSource = (path: string): string => {
  if (path.startsWith("/system")) return "system";
  if (path.startsWith("/mcp")) return "mcp";
  return "dtp";
};

export const extractActor = (user: AuthUserEntity, req: RequestLike): ActorContext => ({
  companyUid: user.companyUid,
  userUid: user.uid,
  userLoginId: user.loginId,
  userName: user.name,
  userRoles: { companyRole: user.companyRole },
  method: req.method,
  route: req.route?.path ?? req.path,
  clientSource: deriveClientSource(resolveRequestPath(req)),
  ipAddress: req.ip,
});

export const extractSystemActor = (companyUid: string, req: RequestLike): ActorContext => ({
  companyUid,
  method: req.method,
  route: req.route?.path ?? req.path,
  clientSource: deriveClientSource(resolveRequestPath(req)),
  ipAddress: req.ip,
});
