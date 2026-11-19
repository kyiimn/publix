import { NextFunction, Request, Response } from "express";
import { LogAction, LogModule } from "@publix/cts-db";
import {
  agentGrantListQuerySchema,
  agentGrantUidParamSchema,
  updateAgentGrantSchema,
} from "@publix/cts-dto";
import { requireUser } from "@/lib/request-guards";
import { extractActor } from "@/modules/log/log-context";
import { logService } from "@/modules/log/log.service";
import { AgentGrantService } from "./grant.service";

/**
 * HTTP adapter for administrator grant management.
 *
 * Company isolation comes from `requireUser(req).companyUid`; the service layer
 * additionally re-scopes every lookup, so a forged uid cannot cross tenants.
 */
export class AgentGrantController {
  /**
   * @param _service - Grant service bound to the database.
   */
  constructor(private readonly _service: AgentGrantService) {}

  /**
   * Lists grants in the caller's company.
   *
   * @param req - Query may narrow to one delegating user.
   * @param res - Responds `{ ok, data: AgentGrantResponse[] }`.
   * @param next - Forwards errors.
   * @returns Promise resolved after the response is sent.
   */
  listGrants = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const query = agentGrantListQuerySchema.parse(req.query);
      res.status(200).json({ ok: true, data: await this._service.list(user.companyUid, query) });
    } catch (error) {
      next(error);
    }
  };

  /**
   * Updates one grant.
   *
   * @param req - `:uid` plus a validated body.
   * @param res - Responds `{ ok, data: AgentGrantResponse }`.
   * @param next - Forwards errors.
   * @returns Promise resolved after the response is sent.
   */
  updateGrant = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const param = agentGrantUidParamSchema.parse(req.params);
      const dto = updateAgentGrantSchema.parse(req.body);
      const updated = await this._service.update(user.companyUid, param, dto);

      await this.audit(req, {
        action: LogAction.UPDATE,
        entityType: "AgentGrant",
        entityUid: updated.uid,
        after: {
          isUse: updated.isUse,
          scopes: updated.scopes,
          expiresAt: updated.expiresAt,
        },
        metadata: { agentGrantUid: updated.uid, oauthClientId: updated.clientId },
      });

      res.status(200).json({ ok: true, data: updated });
    } catch (error) {
      next(error);
    }
  };

  /**
   * Revokes one grant and its live tokens.
   *
   * @param req - `:uid` path parameter.
   * @param res - Responds 204 with an empty body.
   * @param next - Forwards errors.
   * @returns Promise resolved after the response is sent.
   */
  removeGrant = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const param = agentGrantUidParamSchema.parse(req.params);
      await this._service.remove(user.companyUid, param, "admin");

      await this.audit(req, {
        action: LogAction.AI_OAUTH_REVOKE,
        entityType: "AgentGrant",
        entityUid: param.uid,
        metadata: { agentGrantUid: param.uid, reason: "admin" },
      });

      res.status(204).end();
    } catch (error) {
      next(error);
    }
  };

  /**
   * Writes one AGENT audit entry for an administrative action.
   *
   * @param req - Authenticated request supplying the actor context.
   * @param entry - Log action, entity, and snapshots.
   * @returns Promise resolved after the best-effort write.
   */
  private audit = async (
    req: Request,
    entry: {
      action: LogAction;
      entityType: string;
      entityUid: string;
      after?: unknown;
      metadata?: unknown;
    },
  ): Promise<void> => {
    const user = requireUser(req);
    const actor = extractActor(user, req);
    actor.requestId = req.requestId;
    await logService.log(actor, { module: LogModule.AGENT, ...entry });
  };
}
