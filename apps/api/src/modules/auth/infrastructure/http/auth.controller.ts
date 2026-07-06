import { Request, Response, NextFunction } from "express";
import { AuthService } from "../../application/auth.service";
import { loginSchema, refreshSchema } from "../../domain/auth.validation";

export class AuthController {
  constructor(private readonly service: AuthService) {}

  login = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const dto = loginSchema.parse(req.body);
      const tokens = await this.service.login(dto);
      res.status(200).json({ ok: true, data: tokens });
    } catch (error) {
      next(error);
    }
  };

  refresh = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { refreshToken } = refreshSchema.parse(req.body);
      const result = await this.service.refresh(refreshToken);
      res.status(200).json({ ok: true, data: result });
    } catch (error) {
      next(error);
    }
  };

  logout = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { refreshToken } = refreshSchema.parse(req.body);
      await this.service.logout(refreshToken);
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