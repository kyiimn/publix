import { AuthUserEntity } from "./auth.types";

declare global {
  namespace Express {
    interface Request {
      user?: AuthUserEntity;
    }
  }
}