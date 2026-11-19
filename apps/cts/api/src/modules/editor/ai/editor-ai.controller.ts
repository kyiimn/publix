import { Request, Response, NextFunction } from "express";
import { EditorAiService } from "./editor-ai.service";
import { fitTextRequestSchema, aiStatusQuerySchema } from "@publix/cts-dto";
import { requireUser } from "@/lib/request-guards";
import { logService } from "@/modules/log/log.service";
import { extractActor } from "@/modules/log/log-context";
import { LogAction, LogModule } from "@publix/cts-db";

export class EditorAiController {
  constructor(private readonly _service: EditorAiService) {}

  /**
   * GET /editor/ai/status?mediaUid=...
   *
   * 매체에 AI 설정이 활성화되어 있는지 확인한다.
   *
   * @param req - Express request. query: { mediaUid }
   * @param res - Express response. data: AiStatusResponse (enabled)
   * @param next - Express next middleware
   */
  getStatus = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const query = aiStatusQuerySchema.parse(req.query);
      const result = await this._service.getAiStatus(companyUid, query.mediaUid);
      res.status(200).json({ ok: true, data: result });
    } catch (error) {
      next(error);
    }
  };

  /**
   * POST /editor/ai/fit-text
   *
   * 오버플로우가 발생한 단락의 원문과 렌더링 통계를 받아 AI로 압축 텍스트를
   * 생성하여 반환한다.
   *
   * @param req - Express request. body: FitTextRequest (mediaUid, originalText, stats)
   * @param res - Express response. data: FitTextResponse (content, model, usage)
   * @param next - Express next middleware
   */
  fitText = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const dto = fitTextRequestSchema.parse(req.body);
      const result = await this._service.fitText(user.companyUid, dto);

      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.AI_FIT_TEXT,
        module: LogModule.EDITOR,
        entityType: "AIRequest",
        entityUid: undefined,
        after: { model: result.model, usage: result.usage },
        metadata: { mediaUid: dto.mediaUid },
      });

      res.status(200).json({ ok: true, data: result });
    } catch (error) {
      next(error);
    }
  };
}