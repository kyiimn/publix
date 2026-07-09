import { Request, Response, NextFunction } from "express";
import { AuthService } from "./auth.service";
import { loginSchema, refreshSchema } from "@paper-gen/dto";
import { requireUser } from "@/lib/request-guards";
import { AUTH_CODES } from "./auth-codes";

const REFRESH_COOKIE_MAX_AGE = Number(process.env.JWT_REFRESH_EXPIRE ?? 1209600) * 1000;
const STORAGE_COOKIE_MAX_AGE = 7 * 24 * 60 * 60 * 1000;

const IS_PRODUCTION = process.env.NODE_ENV === "production";

const REFRESH_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: IS_PRODUCTION,
  sameSite: "lax" as const,
  path: "/auth",
  maxAge: REFRESH_COOKIE_MAX_AGE,
};

const STORAGE_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: IS_PRODUCTION,
  sameSite: "lax" as const,
  path: "/storage",
  maxAge: STORAGE_COOKIE_MAX_AGE,
};

export class AuthController {
  constructor(private readonly _service: AuthService) {}

  login = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const dto = loginSchema.parse(req.body);
      const tokens = await this._service.login(dto);

      res.cookie("refresh_token", tokens.refreshToken, REFRESH_COOKIE_OPTIONS);
      res.status(200).json({ ok: true, data: { accessToken: tokens.accessToken } });
    } catch (error) {
      next(error);
    }
  };

  refresh = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const refreshToken = (req.cookies?.refresh_token as string | undefined)
        ?? refreshSchema.parse(req.body).refreshToken;

      if (!refreshToken) {
        res.status(401).json({ ok: false, message: "Refresh token required", code: AUTH_CODES.REFRESH_TOKEN_REQUIRED });
        return;
      }

      const tokens = await this._service.refresh(refreshToken);

      res.cookie("refresh_token", tokens.refreshToken, REFRESH_COOKIE_OPTIONS);
      res.status(200).json({ ok: true, data: { accessToken: tokens.accessToken } });
    } catch (error) {
      res.clearCookie("refresh_token", { path: "/auth" });
      next(error);
    }
  };

  logout = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const refreshToken = (req.cookies?.refresh_token as string | undefined)
        ?? refreshSchema.parse(req.body).refreshToken;

      if (refreshToken) {
        await this._service.logout(refreshToken);
      }

      res.clearCookie("refresh_token", { path: "/auth" });
      res.status(204).send();
    } catch (error) {
      next(error);
    }
  };

  me = (req: Request, res: Response): void => {
    if (!req.user) {
      res.status(401).json({ ok: false, message: "Unauthorized", code: AUTH_CODES.UNAUTHORIZED });
      return;
    }
    res.status(200).json({ ok: true, data: req.user });
  };

  /**
   * Set an HttpOnly cookie that enables browser-based file access
   * (e.g. `@font-face` src) under `/storage/*`.
   *
   * The caller must already be authenticated via Bearer token.
   * The cookie is scoped to path `/storage` and expires after 7 days,
   * aligned with the access token refresh cycle.
   */
  storageCookie = (req: Request, res: Response): void => {
    requireUser(req);
    const header = req.headers.authorization;
    const accessToken = header?.startsWith("Bearer ") ? header.slice(7) : "";

    res.cookie("access_token", accessToken, STORAGE_COOKIE_OPTIONS);
    res.status(204).send();
  };
}