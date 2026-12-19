import { z } from "zod";
import { publicationTypeSchema } from "../title/title.enum.js";
import { paginationSchema } from "../shared/pagination.schema.js";
import {
  bindingTypeSchema,
  editionStatusSchema,
} from "./edition.enum.js";

const isbn13Schema = z.string().regex(/^\d{13}$/);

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
    if (data.publicationType === "BOOK") {
      if (data.printingNo === undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "도서 발행단위는 printingNo가 필요합니다",
          path: ["printingNo"],
        });
      }
      if (data.volumeNo !== undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "도서 발행단위에는 volumeNo를 지정할 수 없습니다",
          path: ["volumeNo"],
        });
      }
      if (data.issueNo !== undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "도서 발행단위에는 issueNo를 지정할 수 없습니다",
          path: ["issueNo"],
        });
      }
      if (data.coverDate !== undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "도서 발행단위에는 coverDate를 지정할 수 없습니다",
          path: ["coverDate"],
        });
      }
      return;
    }

    if (data.issueNo === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "잡지 발행단위는 issueNo가 필요합니다",
        path: ["issueNo"],
      });
    }
    if (data.editionNo !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "잡지 발행단위에는 editionNo를 지정할 수 없습니다",
        path: ["editionNo"],
      });
    }
    if (data.printingNo !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "잡지 발행단위에는 printingNo를 지정할 수 없습니다",
        path: ["printingNo"],
      });
    }
    if (data.isbn13 !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "잡지 발행단위에는 isbn13을 지정할 수 없습니다",
        path: ["isbn13"],
      });
    }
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
