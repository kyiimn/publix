import { Request, Response, NextFunction } from "express";
import { AuthService } from "./auth.service";
import { loginSchema, refreshSchema } from "@paper-gen/dto";
import { AUTH_CODES } from "./auth-codes";
import { REFRESH_COOKIE_OPTIONS, ACCESS_COOKIE_OPTIONS } from "./cookie-options";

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

      if (refreshToken) {
        await this._service.logout(refreshToken);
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
}