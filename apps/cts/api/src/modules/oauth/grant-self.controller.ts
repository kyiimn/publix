import { NextFunction, Request, Response } from "express";
import { LogAction, LogModule } from "@publix/cts-db";
import { agentGrantUidParamSchema } from "@publix/cts-dto";
import { requireUser } from "@/lib/request-guards";
import { extractActor } from "@/modules/log/log-context";
import { logService } from "@/modules/log/log.service";
import { AgentGrantService } from "./grant.service";

/**
 * HTTP adapter for self-service connection management.
 *
 * A user sees and revokes only their own grants: `userUid` always comes from the
 * authenticated identity and is passed to the service as an owner scope.
 */
export class AgentGrantSelfController {
  /**
   * @param _service - Grant service bound to the database.
   */
  constructor(private readonly _service: AgentGrantService) {}

  /**
   * Lists the caller's connected AI services.
   *
   * @param req - Authenticated request; `req.user.uid` scopes the result.
   * @param res - Responds `{ ok, data: AgentGrantResponse[] }`.
   * @param next - Forwards errors.
   * @returns Promise resolved after the response is sent.
   */
  list = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      res.status(200).json({
        ok: true,
        data: await this._service.list(user.companyUid, { userUid: user.uid }),
      });
    } catch (error) {
      next(error);
    }
  };

  /**
   * Revokes one of the caller's connections.
   *
   * @param req - `:uid` path parameter.
   * @param res - Responds 204 with an empty body.
   * @param next - Forwards errors.
   * @returns Promise resolved after the response is sent.
   */
  remove = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const param = agentGrantUidParamSchema.parse(req.params);
      await this._service.remove(user.companyUid, param, "user", user.uid);

      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.AI_OAUTH_REVOKE,
        module: LogModule.AGENT,
        entityType: "AgentGrant",
        entityUid: param.uid,
        metadata: { agentGrantUid: param.uid, reason: "user" },
      });

      res.status(204).end();
    } catch (error) {
      next(error);
    }
  };
}
