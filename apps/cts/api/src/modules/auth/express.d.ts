import type { AuthUserEntity } from "./auth.types";

type MediaInfoWithCompany = import("@publix/cts-db").MediaInfo & {
  company: { name: string };
};

declare global {
  namespace Express {
    interface Request {
      user?: AuthUserEntity;
      /** Company scope entity, set by validateCompanyScope middleware (admin routes). */
      scopeCompany?: import("@publix/cts-db").CompanyInfo;
      /** Media scope entity with company relation, set by validateMediaScope middleware. */
      scopeMedia?: MediaInfoWithCompany;
      /** Request ID for audit log correlation, set by requestIdMiddleware. */
      requestId?: string;
    }
  }
}