import type { AuthUserEntity } from "./auth.types";

declare global {
  namespace Express {
    interface Request {
      user?: AuthUserEntity;
      /** Company scope entity, set by validateCompanyScope middleware (admin routes). */
      scopeCompany?: import("@/generated/client").CompanyInfo;
      /** Media scope entity, set by validateMediaScope middleware (admin routes). */
      scopeMedia?: import("@/generated/client").MediaInfo;
    }
  }
}