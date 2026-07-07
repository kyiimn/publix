import type { AuthUserEntity } from "./auth.types";

type MediaInfoWithCompany = import("@/generated/client").MediaInfo & {
  company: { name: string };
};

declare global {
  namespace Express {
    interface Request {
      user?: AuthUserEntity;
      /** Company scope entity, set by validateCompanyScope middleware (admin routes). */
      scopeCompany?: import("@/generated/client").CompanyInfo;
      /** Media scope entity with company relation, set by validateMediaScope middleware. */
      scopeMedia?: MediaInfoWithCompany;
    }
  }
}