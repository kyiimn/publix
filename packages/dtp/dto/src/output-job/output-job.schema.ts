import { z } from "zod";
import { isValidHttpUrl, isValidSpotPlateName } from "@publix/core";
import {
  PDFX1A_FLATTEN_DPI_RANGE_MESSAGE,
  PDFX1A_FLATTEN_QUALITY_RANGE_MESSAGE,
  PDFX1A_MAX_FLATTEN_DPI,
  PDFX1A_MAX_FLATTEN_QUALITY,
  PDFX1A_MIN_FLATTEN_DPI,
  PDFX1A_MIN_FLATTEN_QUALITY,
  pdfOutputIntentPresetIdSchema,
  pdfx1aOutputIntentPresetIdSchema,
  spotColorPolicySchema,
} from "@publix/dto";
import { outputJobStatusSchema } from "../edition/edition.enum.js";
import { dtpPdfx1aVersionSchema } from "../resource/resource.schema.js";
import { paginationSchema } from "../shared/pagination.schema.js";

/** Print mark flags accepted by async PDF export endpoints. */
export const exportPrintMarksSchema = z
  .object({
    cropMarks: z.boolean().optional(),
    bleedMarks: z.boolean().optional(),
    useRegistrationMarks: z.boolean().optional(),
  })
  .strict();

/** Per-ink Ink Manager override accepted in async PDF export options. */
export const inkOverrideSchema = z
  .object({
    convertToProcess: z.boolean().exactOptional(),
    aliasTo: z
      .string()
      .min(1)
      .refine(isValidSpotPlateName, {
        message: "aliasTo target must be a valid, non-reserved spot plate name",
      })
      .exactOptional(),
    printingOrder: z.number().int().min(1).exactOptional(),
    inkType: z.enum(["normal", "opaque", "opaque-ignore", "transparent"]).exactOptional(),
    solidity: z.number().min(0).max(1).exactOptional(),
  })
  .strict();

/** Document/book-level Ink Manager configuration accepted in async PDF export options. */
export const inkManagerConfigSchema = z
  .object({
    allSpotsToProcess: z.boolean().exactOptional(),
    useStandardLabValues: z.boolean().exactOptional(),
    inks: z
      .record(
        z.string().refine(isValidSpotPlateName, {
          message: "Invalid ink name in inkManager.inks",
        }),
        inkOverrideSchema,
      )
      .exactOptional(),
    overprintBlack100: z.boolean().exactOptional(),
    defaultOverprintMode: z.union([z.literal(0), z.literal(1)]).exactOptional(),
  })
  .strict()
  .superRefine((cfg, ctx) => {
    if (!cfg.inks) return;
    for (const [inkName, override] of Object.entries(cfg.inks)) {
      if (override.aliasTo === inkName) {
        ctx.addIssue({
          code: "custom",
          path: ["inks", inkName, "aliasTo"],
          message: `Ink "${inkName}" cannot alias to itself`,
        });
        continue;
      }
      if (!override.aliasTo) continue;
      const visiting = new Set<string>([inkName]);
      let current: string | undefined = override.aliasTo;
      while (current !== undefined) {
        if (visiting.has(current)) {
          ctx.addIssue({
            code: "custom",
            path: ["inks", inkName, "aliasTo"],
            message: `Ink alias cycle detected starting at "${inkName}"`,
          });
          break;
        }
        visiting.add(current);
        const nextOverride: { aliasTo?: string | undefined } | undefined =
          Object.prototype.hasOwnProperty.call(cfg.inks, current)
            ? cfg.inks[current]
            : undefined;
        current = nextOverride?.aliasTo;
      }
    }
  });

/** Shared book document UID subset schema (non-empty, unique UUIDs). */
export const BookDocumentUidsSchema = z
  .array(z.string().uuid())
  .min(1)
  .refine((uids) => new Set(uids).size === uids.length, {
    message: "documentUids에 중복된 문서 UID가 있습니다",
  });

/** External OutputIntent ICC profile reference for PDF/X-4p (Annex A). */
export const externalOutputProfileRefSchema = z
  .object({
    profileName: z.string().trim().min(1),
    profileCs: z.enum(["GRAY", "RGB ", "CMYK"]),
    checkSumHex: z.string().regex(/^[0-9a-fA-F]{32}$/),
    iccVersionHex: z
      .string()
      .regex(/^[0-9a-fA-F]{8}$/)
      .refine((value) => {
        const major = Number.parseInt(value.slice(0, 2), 16);
        return major >= 1 && major <= 4;
      }, { message: "iccVersionHex major version must be 1..4." }),
    urls: z
      .array(z.string().refine(isValidHttpUrl, { message: "URL must be a valid http(s) URL." }))
      .min(1),
  })
  .strict();

/** PDF/X-4 options accepted by async document/book PDF export endpoints. */
export const exportPdfx4Schema = z
  .object({
    outputIntent: pdfOutputIntentPresetIdSchema,
    spotColorPolicy: spotColorPolicySchema.optional(),
    assumeSrgbForUntaggedRgb: z.boolean().optional(),
    rejectLegacyAi: z.boolean().optional(),
    jpxPolicy: z.enum(["reencode", "preserve"]).optional(),
    conformance: z.enum(["PDF/X-4", "PDF/X-4p"]).optional(),
    externalProfileRef: externalOutputProfileRefSchema.optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.conformance === "PDF/X-4p" && value.externalProfileRef === undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["externalProfileRef"],
        message: "PDF/X-4p requires externalProfileRef.",
      });
    }
    if (value.conformance !== "PDF/X-4p" && value.externalProfileRef !== undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["externalProfileRef"],
        message: "externalProfileRef is only allowed when conformance is PDF/X-4p.",
      });
    }
  });

/** PDF/X-1a (2001 / 2003) options accepted by async document/book PDF export endpoints. */
export const exportPdfx1aSchema = z
  .object({
    outputIntent: pdfx1aOutputIntentPresetIdSchema,
    version: dtpPdfx1aVersionSchema.optional(),
    spotColorPolicy: spotColorPolicySchema.optional(),
    assumeSrgbForUntaggedRgb: z.boolean().optional(),
    rejectLegacyAi: z.boolean().optional(),
    flattenDpi: z
      .number({ error: PDFX1A_FLATTEN_DPI_RANGE_MESSAGE })
      .int({ error: PDFX1A_FLATTEN_DPI_RANGE_MESSAGE })
      .min(PDFX1A_MIN_FLATTEN_DPI, { error: PDFX1A_FLATTEN_DPI_RANGE_MESSAGE })
      .max(PDFX1A_MAX_FLATTEN_DPI, { error: PDFX1A_FLATTEN_DPI_RANGE_MESSAGE })
      .optional(),
    flattenQuality: z
      .number({ error: PDFX1A_FLATTEN_QUALITY_RANGE_MESSAGE })
      .int({ error: PDFX1A_FLATTEN_QUALITY_RANGE_MESSAGE })
      .min(PDFX1A_MIN_FLATTEN_QUALITY, { error: PDFX1A_FLATTEN_QUALITY_RANGE_MESSAGE })
      .max(PDFX1A_MAX_FLATTEN_QUALITY, { error: PDFX1A_FLATTEN_QUALITY_RANGE_MESSAGE })
      .optional(),
  })
  .strict();

/**
 * Client request output options accepted by async document/book PDF export endpoints.
 *
 * `pdfx4` and `pdfx1a` are mutually exclusive: supplying both is a schema error.
 * `pdfx1a` supports PDF/X-1a (2001 / 2003) editions.
 */
export const exportPdfRequestOptionsSchema = z
  .object({
    printMarks: exportPrintMarksSchema.optional(),
    outputMode: z.enum(["pages", "spreads"]).optional(),
    pdfx4: exportPdfx4Schema.optional(),
    pdfx1a: exportPdfx1aSchema.optional(),
    /** Explicit Ink Manager override applied to the export job. */
    inkManager: inkManagerConfigSchema.optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.pdfx4 !== undefined && value.pdfx1a !== undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["pdfx1a"],
        message: "PDF/X-4와 PDF/X-1a:2001는 함께 사용할 수 없습니다.",
      });
    }
  });

/** Persisted/worker output options stored in `OutputJob.options`. */
export const exportPdfOptionsSchema = exportPdfRequestOptionsSchema
  .extend({
    /** Preset UID the stored options were resolved from (server metadata). */
    resolvedFromPresetUid: z.string().uuid().optional(),
    /** Optional book document UID subset for subset rendering. */
    documentUids: BookDocumentUidsSchema.optional(),
  })
  .strict();

/** Schema for requesting an asynchronous document PDF export. */
export const createDocumentExportSchema = z.object({
  outputPresetUid: z.string().uuid().optional(),
  options: exportPdfRequestOptionsSchema.optional(),
});

/** Schema for listing output jobs. */
export const outputJobListQuerySchema = paginationSchema.extend({
  editionUid: z.string().uuid().optional(),
  status: outputJobStatusSchema.optional(),
});

export type ExportPrintMarksDto = z.infer<typeof exportPrintMarksSchema>;
export type InkOverrideDto = z.infer<typeof inkOverrideSchema>;
export type InkManagerConfigDto = z.infer<typeof inkManagerConfigSchema>;
export type ExportPdfx4Dto = z.infer<typeof exportPdfx4Schema>;
export type ExportPdfx1aDto = z.infer<typeof exportPdfx1aSchema>;
export type ExportPdfRequestOptionsDto = z.infer<
  typeof exportPdfRequestOptionsSchema
>;
export type ExportPdfOptionsDto = z.infer<typeof exportPdfOptionsSchema>;
export type CreateDocumentExportRequest = z.infer<
  typeof createDocumentExportSchema
>;
export type OutputJobListQuery = z.infer<typeof outputJobListQuerySchema>;
