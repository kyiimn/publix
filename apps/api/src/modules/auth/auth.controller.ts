import { Request, Response, NextFunction } from "express";
import { AuthService } from "./auth.service";
import { loginSchema, refreshSchema } from "@paper-gen/dto";

export class AuthController {
  constructor(private readonly _service: AuthService) {}

  login = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const dto = loginSchema.parse(req.body);
      const tokens = await this._service.login(dto);
      res.status(200).json({ ok: true, data: tokens });
    } catch (error) {
      next(error);
    }
  };

  refresh = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { refreshToken } = refreshSchema.parse(req.body);
      const result = await this._service.refresh(refreshToken);
      res.status(200).json({ ok: true, data: result });
    } catch (error) {
      next(error);
    }
  };

  logout = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { refreshToken } = refreshSchema.parse(req.body);
      await this._service.logout(refreshToken);
      res.status(204).send();
    } catch (error) {
      next(error);
    }
  };

  me = (req: Request, res: Response): void => {
    if (!req.user) {
      res.status(401).json({ ok: false, message: "Unauthorized" });
      return;
    }
    res.status(200).json({ ok: true, data: req.user });
  };
}