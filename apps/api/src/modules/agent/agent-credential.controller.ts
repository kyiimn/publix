import { NextFunction, Request, Response } from "express";
import { LogAction, LogModule } from "@publix/db";
import {
  agentCredentialListQuerySchema,
  agentCredentialUidParamSchema,
  createAgentCredentialSchema,
  updateAgentCredentialSchema,
} from "@publix/dto";
import { requireUser } from "@/lib/request-guards";
import { logService } from "@/modules/log/log.service";
import { extractActor } from "@/modules/log/log-context";
import { AgentCredentialService } from "./agent-credential.service";

/**
 * HTTP adapter for agent credential CRUD, exposed on the user-management surface
 * (`/admin/agent-credential`, D-26).
 */
export class AgentCredentialController {
  constructor(private readonly _service: AgentCredentialService) {}

  /**
   * Lists credentials in the caller's company.
   *
   * @param req - Query may include `userUid`.
   * @param res - Responds `{ ok, data: AgentCredentialResponse[] }`.
   * @param next - Forwards errors.
   * @returns Promise resolved after the response is sent.
   */
  list = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const query = agentCredentialListQuerySchema.parse(req.query);
      res.status(200).json({ ok: true, data: await this._service.list(companyUid, query) });
    } catch (error) {
      next(error);
    }
  };

  /**
   * Issues a credential and returns the one-time plaintext secret.
   *
   * @param req - Body validated by `createAgentCredentialSchema`.
   * @param res - Responds 201 `{ ok, data: IssuedAgentCredentialResponse }`.
   * @param next - Forwards errors.
   * @returns Promise resolved after the response is sent.
   */
  create = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const dto = createAgentCredentialSchema.parse(req.body);
      const issued = await this._service.create(user.companyUid, dto);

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
   * Updates credential metadata.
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
      const updated = await this._service.update(user.companyUid, param, dto);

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
   * Deletes a credential.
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
      await this._service.remove(user.companyUid, param);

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
