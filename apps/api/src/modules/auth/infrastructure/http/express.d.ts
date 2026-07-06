import { AuthUserEntity } from "../../domain/auth.repository.interface";

declare global {
  namespace Express {
    interface Request {
      user?: AuthUserEntity;
    }
  }
}