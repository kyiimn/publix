import type { AuthUserEntity } from "./auth.types";

type MediaInfoWithCompany = import("@paper-gen/db").MediaInfo & {
  company: { name: string };
};

declare global {
  namespace Express {
    interface Request {
      user?: AuthUserEntity;
      /** Company scope entity, set by validateCompanyScope middleware (admin routes). */
      scopeCompany?: import("@paper-gen/db").CompanyInfo;
      /** Media scope entity with company relation, set by validateMediaScope middleware. */
      scopeMedia?: MediaInfoWithCompany;
    }
  }
}