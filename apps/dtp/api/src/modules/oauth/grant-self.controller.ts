import { NextFunction, Request, Response } from "express";
import { LogAction, LogModule } from "@publix/dtp-db";
import { agentGrantUidParamSchema } from "@publix/dtp-dto";
import { requireUser } from "@/lib/request-guards";
import { extractActor } from "@/modules/log/log-context";
import { logService } from "@/modules/log/log.service";
import { AgentGrantService } from "./grant.service";

export class AgentGrantSelfController {
  constructor(private readonly _service: AgentGrantService) {}

  list = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      res.status(200).json({
        ok: true,
        data: await this._service.list(user.companyUid, user.uid),
      });
    } catch (error) {
      next(error);
    }
  };

  remove = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const param = agentGrantUidParamSchema.parse(req.params);
      await this._service.remove(user.companyUid, param, user.uid);

      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.UPDATE,
        module: LogModule.OAUTH,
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
