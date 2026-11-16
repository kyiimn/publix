import { NextFunction, Request, Response } from "express";
import { LogAction, LogModule } from "@publix/db";
import {
  agentCredentialUidParamSchema,
  createOwnAgentCredentialSchema,
  updateAgentCredentialSchema,
} from "@publix/dto";
import { requireUser } from "@/lib/request-guards";
import { logService } from "@/modules/log/log.service";
import { extractActor } from "@/modules/log/log-context";
import { AgentCredentialService } from "./agent-credential.service";

/**
 * HTTP adapter for self-service agent credential management (D-19).
 *
 * A non-admin user manages only their own credentials: `userUid` is always
 * derived from the authenticated identity, never from the request body.
 */
export class AgentCredentialSelfController {
  constructor(private readonly _service: AgentCredentialService) {}

  /**
   * Lists the caller's own credentials.
   *
   * @param req - Authenticated request; `req.user.uid` scopes the result.
   * @param res - Responds `{ ok, data: AgentCredentialResponse[] }`.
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
   * Issues a credential for the caller and returns the one-time plaintext secret.
   *
   * @param req - Body validated by `createOwnAgentCredentialSchema`; `userUid` is
   *   forced to the caller's identity.
   * @param res - Responds 201 `{ ok, data: IssuedAgentCredentialResponse }`.
   * @param next - Forwards errors.
   * @returns Promise resolved after the response is sent.
   */
  create = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const dto = createOwnAgentCredentialSchema.parse(req.body);
      const issued = await this._service.create(user.companyUid, { ...dto, userUid: user.uid });

      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.CREATE,
        module: LogModule.AGENT,
        entityType: "AgentCredential",
        entityUid: issued.uid,
        after: { name: issued.name, scopes: issued.scopes, userUid: issued.userUid },
      });

      res.status(201).json({ ok: true, data: issued });
    } catch (error) {
      next(error);
    }
  };

  /**
   * Updates one of the caller's own credentials.
   *
   * @param req - `:uid` plus body validated by `updateAgentCredentialSchema`.
   * @param res - Responds `{ ok, data: AgentCredentialResponse }`.
   * @param next - Forwards errors.
   * @returns Promise resolved after the response is sent.
   */
  update = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const param = agentCredentialUidParamSchema.parse(req.params);
      const dto = updateAgentCredentialSchema.parse(req.body);
      const updated = await this._service.update(user.companyUid, param, dto, user.uid);

      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.UPDATE,
        module: LogModule.AGENT,
        entityType: "AgentCredential",
        entityUid: updated.uid,
        after: { name: updated.name, scopes: updated.scopes, isUse: updated.isUse },
      });

      res.status(200).json({ ok: true, data: updated });
    } catch (error) {
      next(error);
    }
  };

  /**
   * Deletes one of the caller's own credentials.
   *
   * @param req - `:uid` path parameter.
   * @param res - Responds 204 with an empty body.
   * @param next - Forwards errors.
   * @returns Promise resolved after the response is sent.
   */
  remove = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const param = agentCredentialUidParamSchema.parse(req.params);
      await this._service.remove(user.companyUid, param, user.uid);

      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.DELETE,
        module: LogModule.AGENT,
        entityType: "AgentCredential",
        entityUid: param.uid,
      });

      res.status(204).end();
    } catch (error) {
      next(error);
    }
  };
}
