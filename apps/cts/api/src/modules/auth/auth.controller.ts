import { Request, Response, NextFunction } from "express";
import { AuthService } from "./auth.service";
import { loginSchema, refreshSchema, changePasswordSchema } from "@publix/cts-dto";
import { AUTH_CODES } from "./auth-codes";
import { REFRESH_COOKIE_OPTIONS, ACCESS_COOKIE_OPTIONS } from "./cookie-options";
import { requireUser } from "@/lib/request-guards";
import { logService } from "@/modules/log/log.service";
import { extractActor, type LogEntryInput } from "@/modules/log/log-context";
import { LogAction, LogModule } from "@publix/cts-db";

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
        entityType: "UserInfo",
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

  logout = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const refreshToken = (req.cookies?.refresh_token as string | undefined)
        ?? refreshSchema.parse(req.body).refreshToken;

      let userUid: string | undefined;
      let user: Awaited<ReturnType<typeof this._service.verifyAccessToken>> | undefined;
      const accessToken = req.cookies?.access_token as string | undefined;
      if (accessToken) {
        try {
          user = await this._service.verifyAccessToken(accessToken);
          userUid = user.uid;
        } catch {
          // Token invalid — locks won't be released (acceptable fallback)
        }
      }

      let releasedLocks: { entityType: string; entityUid: string }[] = [];
      if (refreshToken) {
        releasedLocks = await this._service.logout(refreshToken, userUid);
      } else if (userUid) {
        releasedLocks = await this._service.releaseAllLocks(userUid);
      }

      if (user) {
        const actor = extractActor(user, req);
        actor.requestId = req.requestId;
        await logService.log(actor, {
          action: LogAction.LOGOUT,
          module: LogModule.AUTH,
          entityType: "UserInfo",
          entityUid: userUid,
          before: { sessionEnd: true },
        });

        if (releasedLocks.length > 0) {
          const entries: LogEntryInput[] = releasedLocks.map((lock) => ({
            action: LogAction.LOCK_RELEASE_ALL,
            module: LogModule.AUTH,
            entityType: lock.entityType,
            entityUid: lock.entityUid,
            before: { isLock: true, lockUserUid: userUid },
            after: { isLock: false, lockUserUid: null },
          }));
          await logService.logMany(actor, entries);
        }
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

      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.PASSWORD_CHANGE,
        module: LogModule.AUTH,
        entityType: "UserInfo",
        entityUid: user.uid,
      });

      res.status(204).send();
    } catch (error) {
      next(error);
    }
  };
}