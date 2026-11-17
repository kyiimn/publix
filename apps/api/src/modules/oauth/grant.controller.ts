import { NextFunction, Request, Response } from "express";
import { LogAction, LogModule } from "@publix/db";
import {
  agentGrantListQuerySchema,
  agentGrantUidParamSchema,
  createMachineClientSchema,
  machineClientUidParamSchema,
  updateAgentGrantSchema,
  updateMachineClientSchema,
} from "@publix/dto";
import { requireUser } from "@/lib/request-guards";
import { extractActor } from "@/modules/log/log-context";
import { logService } from "@/modules/log/log.service";
import { AgentGrantService } from "./grant.service";

/**
 * HTTP adapter for administrator grant and machine-client management.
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
   * Lists machine clients delegating to this company.
   *
   * @param req - Authenticated request.
   * @param res - Responds `{ ok, data: MachineClientResponse[] }`.
   * @param next - Forwards errors.
   * @returns Promise resolved after the response is sent.
   */
  listClients = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      res.status(200).json({ ok: true, data: await this._service.listMachineClients(user.companyUid) });
    } catch (error) {
      next(error);
    }
  };

  /**
   * Issues a machine client and its delegating grant.
   *
   * @param req - Body validated by `createMachineClientSchema`.
   * @param res - Responds 201 `{ ok, data: IssuedMachineClientResponse }`.
   * @param next - Forwards errors.
   * @returns Promise resolved after the response is sent.
   */
  createClient = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const dto = createMachineClientSchema.parse(req.body);
      const issued = await this._service.createMachineClient(user.companyUid, dto, user.uid);

      await this.audit(req, {
        action: LogAction.AI_OAUTH_CONSENT,
        entityType: "AgentGrant",
        entityUid: issued.grantUid,
        after: { scopes: issued.scopes, userUid: issued.userUid },
        metadata: {
          agentGrantUid: issued.grantUid,
          oauthClientId: issued.clientId,
          scopes: issued.scopes,
          via: "machine",
        },
      });

      res.status(201).json({ ok: true, data: issued });
    } catch (error) {
      next(error);
    }
  };

  /**
   * Enables or disables one machine client.
   *
   * @param req - `:uid` plus `{ isUse }`.
   * @param res - Responds `{ ok, data: MachineClientResponse }`.
   * @param next - Forwards errors.
   * @returns Promise resolved after the response is sent.
   */
  updateClient = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const param = machineClientUidParamSchema.parse(req.params);
      const dto = updateMachineClientSchema.parse(req.body);
      const updated = await this._service.setMachineClientEnabled(user.companyUid, param, dto);

      await this.audit(req, {
        action: LogAction.UPDATE,
        entityType: "OAuthClient",
        entityUid: updated.uid,
        after: { isUse: updated.isUse },
        metadata: { oauthClientId: updated.clientId },
      });

      res.status(200).json({ ok: true, data: updated });
    } catch (error) {
      next(error);
    }
  };

  /**
   * Revokes a machine client, its grants, and its tokens.
   *
   * @param req - `:uid` path parameter.
   * @param res - Responds 204 with an empty body.
   * @param next - Forwards errors.
   * @returns Promise resolved after the response is sent.
   */
  removeClient = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const param = machineClientUidParamSchema.parse(req.params);
      const clientId = await this._service.removeMachineClient(user.companyUid, param);

      await this.audit(req, {
        action: LogAction.AI_OAUTH_REVOKE,
        entityType: "OAuthClient",
        entityUid: param.uid,
        metadata: { oauthClientId: clientId, reason: "client-deleted" },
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
