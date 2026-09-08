import { Request, Response, NextFunction } from "express";
import { UnitInfoService } from "./unit-info.service";
import { updateUnitInfoSchema } from "@paper-gen/dto";
import { requireUser } from "@/lib/request-guards";
import { logService } from "@/modules/log/log.service";
import { extractActor } from "@/modules/log/log-context";
import { LogAction, LogModule } from "@paper-gen/db";
import type { UpdateUnitInfoRequest } from "@paper-gen/dto";

/**
 * Admin-scoped UnitInfo controller.
 * 업체당 단일 설정이므로 uid 경로 없이 companyUid(JWT) 스코프의 GET/PUT만 제공한다.
 */
export class UnitInfoController {
  constructor(private readonly _service: UnitInfoService) {}

  /**
   * GET /admin/unit-info — Get the company's unit setting.
   * 설정 행이 없으면 404를 반환한다 — 클라이언트는 404를 기본값(mm/%/%)으로 해석한다.
   * @param req - Express request (companyUid from JWT)
   * @param res - Express response
   * @param next - Express next middleware
   */
  get = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const unitInfo = await this._service.get(companyUid);
      res.status(200).json({ ok: true, data: unitInfo });
    } catch (error) {
      next(error);
    }
  };

  /**
   * PUT /admin/unit-info — Create or update the company's unit setting (upsert).
   *
   * 감사 로그에 before/after 스냅샷을 남긴다. 이 설정은 기존 지면구조·면머리·
   * 템플릿·기존 지면의 단위 해석에 영향을 주는 전역 값이므로, 행간 변경 등은
   * before 값과 함께 추적 가능해야 한다.
   *
   * @param req - Express request with partial unit setting body
   * @param res - Express response
   * @param next - Express next middleware
   */
  save = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const dto = updateUnitInfoSchema.parse(req.body);
      const { created, before, unitInfo } = await this._service.save(user.companyUid, dto as UpdateUnitInfoRequest);

      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: created ? LogAction.CREATE : LogAction.UPDATE,
        module: LogModule.ADMIN,
        entityType: "UnitInfo",
        entityUid: unitInfo.uid || undefined,
        before: created ? undefined : before,
        after: unitInfo,
      });

      res.status(200).json({ ok: true, data: unitInfo });
    } catch (error) {
      next(error);
    }
  };
}