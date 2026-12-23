import { Request, Response, NextFunction } from "express";
import { AuthService } from "./auth.service";
import { loginSchema, refreshSchema, changePasswordSchema } from "@publix/dtp-dto";
import type { AuthUserResponse } from "@publix/dtp-dto";
import { ErrorCode } from "@publix/core";
import { REFRESH_COOKIE_OPTIONS, ACCESS_COOKIE_OPTIONS } from "./cookie-options";
import { requireUser } from "@/lib/request-guards";
import { logService } from "@/modules/log/log.service";
import { extractActor, type ActorContext } from "@/modules/log/log-context";
import { LogAction, LogModule } from "@publix/dtp-db";
import type { AuthUserEntity } from "./auth.types";

const toAuthUserResponse = (user: AuthUserEntity): AuthUserResponse => ({
  uid: user.uid,
  loginId: user.loginId,
  name: user.name,
  email: user.email,
  companyUid: user.companyUid,
  companyName: user.companyName,
  deptName: user.deptName,
  companyRole: user.companyRole,
  mcpLimit: user.mcpLimit,
});

const logReleasedLocks = async (
  actor: ActorContext,
  userUid: string,
  locks: { entityType: string; entityUid: string }[],
): Promise<void> => {
  if (locks.length === 0) return;
  await logService.logMany(
    actor,
    locks.map((lock) => ({
      action: LogAction.UNLOCK,
      module: LogModule.AUTH,
      entityType: lock.entityType,
      entityUid: lock.entityUid,
      before: { isLock: true, lockUserUid: userUid },
      after: { isLock: false, lockUserUid: null },
    })),
  );
};

export class AuthController {
  constructor(private readonly _service: AuthService) {}

  login = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const dto = loginSchema.parse(req.body);
      const tokens = await this._service.login(dto);
      const user = await this._service.verifyAccessToken(tokens.accessToken);

      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.LOGIN,
        module: LogModule.AUTH,
        entityType: "User",
        entityUid: user.uid,
        after: { loginId: dto.loginId, loginAt: new Date().toISOString() },
      });

      res.cookie("access_token", tokens.accessToken, ACCESS_COOKIE_OPTIONS);
      res.cookie("refresh_token", tokens.refreshToken, REFRESH_COOKIE_OPTIONS);
      res.status(200).json({ ok: true, data: null });
    } catch (error) {
      next(error);
    }
  };

  refresh = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const cookieToken = req.cookies?.refresh_token as string | undefined;
      const bodyToken =
        req.body && typeof req.body === "object" && "refreshToken" in req.body
          ? refreshSchema.parse(req.body).refreshToken
          : undefined;
      const refreshToken = cookieToken ?? bodyToken;
      if (!refreshToken) {
        res.status(401).json({
          ok: false,
          message: "Refresh token required",
          code: ErrorCode.UNAUTHORIZED,
        });
        return;
      }

      const tokens = await this._service.refresh(refreshToken);
      res.cookie("access_token", tokens.accessToken, ACCESS_COOKIE_OPTIONS);
      res.cookie("refresh_token", tokens.refreshToken, REFRESH_COOKIE_OPTIONS);
      res.status(200).json({ ok: true, data: null });
    } catch (error) {
      next(error);
    }
  };

  logout = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const refreshToken = req.cookies?.refresh_token as string | undefined;
      const releasedLocks = await this._service.logout(refreshToken, user.uid);

      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.LOGOUT,
        module: LogModule.AUTH,
        entityType: "User",
        entityUid: user.uid,
        before: { sessionEnd: true },
      });
      await logReleasedLocks(actor, user.uid, releasedLocks);

      res.clearCookie("access_token", { path: "/" });
      res.clearCookie("refresh_token", { path: "/" });
      res.status(204).send();
    } catch (error) {
      next(error);
    }
  };

  me = (req: Request, res: Response): void => {
    if (!req.user) {
      res.status(401).json({ ok: false, message: "Unauthorized", code: ErrorCode.UNAUTHORIZED });
      return;
    }
    res.status(200).json({ ok: true, data: toAuthUserResponse(req.user) });
  };

  changePassword = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const dto = changePasswordSchema.parse(req.body);
      const user = requireUser(req);
      const releasedLocks = await this._service.changePassword(user.uid, dto);

      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.UPDATE,
        module: LogModule.AUTH,
        entityType: "User",
        entityUid: user.uid,
      });
      await logReleasedLocks(actor, user.uid, releasedLocks);

      res.clearCookie("access_token", { path: "/" });
      res.clearCookie("refresh_token", { path: "/" });
      res.status(204).send();
    } catch (error) {
      next(error);
    }
  };
}
