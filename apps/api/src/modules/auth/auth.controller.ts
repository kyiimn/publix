import { Request, Response, NextFunction } from "express";
import { AuthService } from "./auth.service";
import { loginSchema, refreshSchema, changePasswordSchema } from "@paper-gen/dto";
import { AUTH_CODES } from "./auth-codes";
import { REFRESH_COOKIE_OPTIONS, ACCESS_COOKIE_OPTIONS } from "./cookie-options";
import { requireUser } from "@/lib/request-guards";

export class AuthController {
  constructor(private readonly _service: AuthService) {}

  login = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const dto = loginSchema.parse(req.body);
      const tokens = await this._service.login(dto);

      res.cookie("access_token", tokens.accessToken, ACCESS_COOKIE_OPTIONS);
      res.cookie("refresh_token", tokens.refreshToken, REFRESH_COOKIE_OPTIONS);
      res.status(200).json({ ok: true, data: null });
    } catch (error) {
      next(error);
    }
  };

  logout = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const refreshToken = (req.cookies?.refresh_token as string | undefined)
        ?? refreshSchema.parse(req.body).refreshToken;

      // Best-effort: extract userUid from the access_token cookie so we can
      // release all content locks held by the logging-out user.
      let userUid: string | undefined;
      const accessToken = req.cookies?.access_token as string | undefined;
      if (accessToken) {
        try {
          const user = await this._service.verifyAccessToken(accessToken);
          userUid = user.uid;
        } catch {
          // Token invalid — locks won't be released (acceptable fallback)
        }
      }

      if (refreshToken) {
        await this._service.logout(refreshToken, userUid);
      } else if (userUid) {
        // No refresh token but we still have the user identity — release locks
        await this._service.releaseAllLocks(userUid);
      }

      res.clearCookie("access_token", { path: "/" });
      res.clearCookie("refresh_token", { path: "/" });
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
   * Change the authenticated user's own password.
   * Validates the request body with `changePasswordSchema` and delegates to
   * the service, which verifies the current password before updating.
   * @param req - Express request with `req.user` set by `authenticate`
   * @param res - Express response
   * @param next - Express error handler
   * @returns void (sends 204 on success)
   * @throws HttpError 401 if the current password is incorrect
   */
  changePassword = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const dto = changePasswordSchema.parse(req.body);
      const user = requireUser(req);
      await this._service.changePassword(user.uid, dto);
      res.status(204).send();
    } catch (error) {
      next(error);
    }
  };
}