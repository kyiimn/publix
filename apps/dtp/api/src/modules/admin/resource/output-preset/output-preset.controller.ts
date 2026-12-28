import { Request, Response, NextFunction } from "express";
import { ErrorCode, HttpError } from "@publix/core";
import { PRESS_TIFF_CONFLICT_MESSAGE } from "@publix/dto";
import { OutputPresetService } from "./output-preset.service";
import {
  createOutputPresetSchema,
  outputPresetListQuerySchema,
  uidParamSchema,
  updateOutputPresetSchema,
} from "@publix/dtp-dto";
import { requireUser } from "@/lib/request-guards";
import { logService } from "@/modules/log/log.service";
import { extractActor } from "@/modules/log/log-context";
import { LogAction, LogModule } from "@publix/dtp-db";
import type { z } from "zod";

/**
 * Validates unknown request input with a Zod schema and throws HTTP 400 on failure.
 *
 * @param schema - Zod schema to validate against.
 * @param input - Raw request input (params, query, or body).
 * @param label - Localized label used as fallback error context.
 * @returns Parsed and typed value matching the schema.
 * @throws {HttpError} 400 `VALIDATION_ERROR` when schema validation fails.
 */
const parseOrThrow = <T>(schema: z.ZodType<T>, input: unknown, label: string): T => {
  const result = schema.safeParse(input);
  if (!result.success) {
    const pressTiffConflict = result.error.issues.find(
      (issue) =>
        issue.code === "custom" &&
        issue.path.length === 1 &&
        issue.path[0] === "enableTiff" &&
        issue.message === PRESS_TIFF_CONFLICT_MESSAGE,
    );
    if (pressTiffConflict !== undefined) {
      throw new HttpError(
        422,
        PRESS_TIFF_CONFLICT_MESSAGE,
        ErrorCode.PRESET_OPTION_CONFLICT,
      );
    }
    const detail = result.error.issues
      .map((issue) => (issue.path.length > 0 ? `${issue.path.join(".")}: ${issue.message}` : issue.message))
      .join(", ");
    throw new HttpError(400, detail || `${label} 입력값이 올바르지 않습니다.`, ErrorCode.VALIDATION_ERROR);
  }
  return result.data;
};

export class OutputPresetController {
  constructor(private readonly _service: OutputPresetService) {}

  /**
   * Lists company-scoped output presets with optional pagination and search.
   *
   * @param req - Authenticated Express request with optional list query parameters.
   * @param res - Express response returning `{ ok: true, data: { items, total, page?, limit? } }`.
   * @param next - Express error forwarding callback.
   * @returns Resolves after sending the response or forwarding an error.
   * @throws Forwards `HttpError` (400/401/500) and Prisma errors via `next`.
   */
  getAll = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const query = parseOrThrow(outputPresetListQuerySchema, req.query, "목록 조회");
      const { items, total, page, limit } = await this._service.getAll(companyUid, query);
      res.status(200).json({ ok: true, data: { items, total, ...(page !== undefined && { page, limit }) } });
    } catch (error) {
      next(error);
    }
  };

  /**
   * Retrieves a single company-scoped output preset by UID.
   *
   * @param req - Authenticated Express request with `:uid` route parameter.
   * @param res - Express response returning `{ ok: true, data: OutputPresetResponse }`.
   * @param next - Express error forwarding callback.
   * @returns Resolves after sending the response or forwarding an error.
   * @throws Forwards `HttpError` (400/401/404/500) via `next`.
   */
  getByUid = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      const { uid } = parseOrThrow(uidParamSchema, req.params, "UID");
      res.status(200).json({ ok: true, data: await this._service.getByUid(companyUid, uid) });
    } catch (error) {
      next(error);
    }
  };

  /**
   * Creates a company-scoped output preset and writes an audit log entry.
   *
   * @param req - Authenticated Express request containing `CreateOutputPresetRequest` body.
   * @param res - Express response returning HTTP 201 with the created preset.
   * @param next - Express error forwarding callback.
   * @returns Resolves after sending the response or forwarding an error.
   * @throws Forwards `HttpError` (400/401/422) via `next`.
   */
  create = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const dto = parseOrThrow(createOutputPresetSchema, req.body, "출력 프리셋 생성");
      const preset = await this._service.create(user.companyUid, dto);
      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.CREATE,
        module: LogModule.ADMIN,
        entityType: "OutputPreset",
        entityUid: preset.uid,
        after: {
          name: preset.name,
          enablePressPdf: preset.enablePressPdf,
          enableTiff: preset.enableTiff,
          pdfStandard: preset.pdfStandard,
          pdfx4OutputIntent: preset.pdfx4OutputIntent,
          spotColorPolicy: preset.spotColorPolicy,
          pdfx1aVersion: preset.pdfx1aVersion,
          pdfx1aFlattenDpi: preset.pdfx1aFlattenDpi,
          pdfx1aFlattenQuality: preset.pdfx1aFlattenQuality,
        },
      });
      res.status(201).json({ ok: true, data: preset });
    } catch (error) {
      next(error);
    }
  };

  /**
   * Updates a company-scoped output preset and writes an audit log entry.
   *
   * @param req - Authenticated Express request with `:uid` param and `UpdateOutputPresetRequest` body.
   * @param res - Express response returning HTTP 200 with the updated preset.
   * @param next - Express error forwarding callback.
   * @returns Resolves after sending the response or forwarding an error.
   * @throws Forwards `HttpError` (400/401/404/409/422/500) via `next`.
   */
  update = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const { uid } = parseOrThrow(uidParamSchema, req.params, "UID");
      const dto = parseOrThrow(updateOutputPresetSchema, req.body, "출력 프리셋 수정");
      const preset = await this._service.update(user.companyUid, uid, dto);
      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.UPDATE,
        module: LogModule.ADMIN,
        entityType: "OutputPreset",
        entityUid: uid,
        after: {
          name: preset.name,
          enablePressPdf: preset.enablePressPdf,
          enableTiff: preset.enableTiff,
          pdfStandard: preset.pdfStandard,
          pdfx4OutputIntent: preset.pdfx4OutputIntent,
          spotColorPolicy: preset.spotColorPolicy,
          pdfx1aVersion: preset.pdfx1aVersion,
          pdfx1aFlattenDpi: preset.pdfx1aFlattenDpi,
          pdfx1aFlattenQuality: preset.pdfx1aFlattenQuality,
        },
      });
      res.status(200).json({ ok: true, data: preset });
    } catch (error) {
      next(error);
    }
  };

  /**
   * Deletes a company-scoped output preset and writes an audit log entry.
   *
   * @param req - Authenticated Express request with `:uid` route parameter.
   * @param res - Express response returning HTTP 204 with no body.
   * @param next - Express error forwarding callback.
   * @returns Resolves after sending the response or forwarding an error.
   * @throws Forwards `HttpError` (400/401/404) via `next`.
   */
  delete = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const { uid } = parseOrThrow(uidParamSchema, req.params, "UID");
      await this._service.delete(user.companyUid, uid);
      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.DELETE,
        module: LogModule.ADMIN,
        entityType: "OutputPreset",
        entityUid: uid,
      });
      res.status(204).send();
    } catch (error) {
      next(error);
    }
  };
}
