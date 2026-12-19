import type { AuthUserEntity } from "./auth.types";
import type { Company } from "@publix/dtp-db";

declare global {
  namespace Express {
    interface Request {
      user?: AuthUserEntity;
      scopeCompany?: Company;
      requestId?: string;
    }
  }
}
