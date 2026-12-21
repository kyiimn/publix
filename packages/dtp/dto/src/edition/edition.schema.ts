import { z } from "zod";
import { publicationTypeSchema } from "../title/title.enum.js";
import { paginationSchema } from "../shared/pagination.schema.js";
import {
  bindingTypeSchema,
  editionStatusSchema,
} from "./edition.enum.js";

export const isbn13Schema = z.string().regex(/^\d{13}$/);

type EditionTypeFields = {
  editionNo?: number | null | undefined;
  printingNo?: number | null | undefined;
  isbn13?: string | null | undefined;
  volumeNo?: number | null | undefined;
  issueNo?: number | null | undefined;
  coverDate?: Date | null | undefined;
};

/**
 * Validates publication-type-specific required and forbidden edition fields.
 *
 * Shared by `createEditionSchema` and `initializeEditionSchema` so the BOOK vs
 * MAGAZINE field rules stay a single source of truth.
 *
 * @param publicationType - The title's publication type.
 * @param fields - Edition fields to validate.
 * @param ctx - Zod refinement context receiving validation issues.
 * @param pathPrefix - Optional prefix prepended to reported issue paths (e.g. `["edition"]`).
 * @returns Nothing; issues are added to `ctx`.
 * @throws This function does not throw.
 */
export const refineEditionFieldsForType = (
  publicationType: "BOOK" | "MAGAZINE",
  fields: EditionTypeFields,
  ctx: z.RefinementCtx,
  pathPrefix: readonly string[] = [],
): void => {
  const isSet = (value: unknown): boolean => value !== undefined && value !== null;
  if (publicationType === "BOOK") {
    if (!isSet(fields.printingNo)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "도서 발행단위는 printingNo가 필요합니다",
        path: [...pathPrefix, "printingNo"],
      });
    }
    if (isSet(fields.volumeNo)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "도서 발행단위에는 volumeNo를 지정할 수 없습니다",
        path: [...pathPrefix, "volumeNo"],
      });
    }
    if (isSet(fields.issueNo)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "도서 발행단위에는 issueNo를 지정할 수 없습니다",
        path: [...pathPrefix, "issueNo"],
      });
    }
    if (isSet(fields.coverDate)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "도서 발행단위에는 coverDate를 지정할 수 없습니다",
        path: [...pathPrefix, "coverDate"],
      });
    }
    return;
  }

  if (!isSet(fields.issueNo)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "잡지 발행단위는 issueNo가 필요합니다",
      path: [...pathPrefix, "issueNo"],
    });
  }
  if (isSet(fields.editionNo)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "잡지 발행단위에는 editionNo를 지정할 수 없습니다",
      path: [...pathPrefix, "editionNo"],
    });
  }
  if (isSet(fields.printingNo)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "잡지 발행단위에는 printingNo를 지정할 수 없습니다",
      path: [...pathPrefix, "printingNo"],
    });
  }
  if (isSet(fields.isbn13)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "잡지 발행단위에는 isbn13을 지정할 수 없습니다",
      path: [...pathPrefix, "isbn13"],
    });
  }
};

const editionCreateBaseSchema = z.object({
  titleUid: z.string().uuid(),
  publicationType: publicationTypeSchema,
  name: z.string().min(1).max(200),
  dueDate: z.coerce.date().optional(),
  printRun: z.number().int().min(0).optional(),
  outputPresetUid: z.string().uuid().optional(),
  editionNo: z.number().int().min(1).optional(),
  printingNo: z.number().int().min(1).optional(),
  isbn13: isbn13Schema.optional(),
  volumeNo: z.number().int().min(1).optional(),
  issueNo: z.number().int().min(1).optional(),
  coverDate: z.coerce.date().optional(),
  trimWidthMm: z.number().min(0).optional(),
  trimHeightMm: z.number().min(0).optional(),
  bindingType: bindingTypeSchema.optional(),
  paperThicknessMm: z.number().min(0).optional(),
  boardThicknessMm: z.number().min(0).optional(),
});

/**
 * Schema for creating an edition.
 * `publicationType` selects BOOK vs MAGAZINE field validation via `superRefine`.
 */
export const createEditionSchema = editionCreateBaseSchema.superRefine(
  (data, ctx) => {
    refineEditionFieldsForType(data.publicationType, data, ctx);
  },
);

/** Schema for updating edition metadata and print/binding specs. */
export const updateEditionSchema = z.object({
  name: z.string().min(1).max(200).optional(),
  dueDate: z.coerce.date().optional(),
  printRun: z.number().int().min(0).optional(),
  outputPresetUid: z.string().uuid().optional(),
  editionNo: z.number().int().min(1).optional(),
  printingNo: z.number().int().min(1).optional(),
  isbn13: isbn13Schema.optional(),
  volumeNo: z.number().int().min(1).optional(),
  issueNo: z.number().int().min(1).optional(),
  coverDate: z.coerce.date().optional(),
  trimWidthMm: z.number().min(0).optional(),
  trimHeightMm: z.number().min(0).optional(),
  bindingType: bindingTypeSchema.optional(),
  paperThicknessMm: z.number().min(0).optional(),
  boardThicknessMm: z.number().min(0).optional(),
});

/** Schema for changing an edition's lifecycle status. */
export const editionStatusChangeSchema = z.object({
  to: editionStatusSchema,
});

/** Schema for forking an edition (NEW is server-internal for initial creation). */
export const forkEditionSchema = z.object({
  forkReason: z.enum(["REPRINT", "REVISION"]),
  name: z.string().min(1).max(200),
  editionNo: z.number().int().min(1).optional(),
  printingNo: z.number().int().min(1).optional(),
  isbn13: isbn13Schema.optional(),
  volumeNo: z.number().int().min(1).optional(),
  issueNo: z.number().int().min(1).optional(),
  coverDate: z.coerce.date().optional(),
});

/** Schema for listing editions (optionally scoped to a title). */
export const editionListQuerySchema = paginationSchema.extend({
  titleUid: z.string().uuid().optional(),
});

export type EditionListQuery = z.infer<typeof editionListQuerySchema>;

export type CreateEditionRequest = z.infer<typeof createEditionSchema>;
export type UpdateEditionRequest = z.infer<typeof updateEditionSchema>;
export type EditionStatusChangeRequest = z.infer<
  typeof editionStatusChangeSchema
>;
export type ForkEditionRequest = z.infer<typeof forkEditionSchema>;
