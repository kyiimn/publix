import { z } from "zod";
import { createTitleSchema } from "../title/title.schema.js";
import { bindingTypeSchema } from "./edition.enum.js";
import { isbn13Schema, refineEditionFieldsForType } from "./edition.schema.js";

const MAX_NAME_LENGTH = 200;

const initializeEditionItemSchema = z.object({
  documentTemplateUid: z.string().uuid(),
  documentName: z.string().trim().min(1).max(MAX_NAME_LENGTH),
  assigneeUserUid: z.string().uuid().optional(),
  sourceSlotUid: z.string().uuid().optional(),
  isStyleSource: z.boolean().optional(),
});

const initializeEditionFieldsSchema = z.object({
  name: z.string().trim().min(1).max(MAX_NAME_LENGTH),
  dueDate: z.coerce.date().optional(),
  printRun: z.number().int().min(0).optional(),
  outputPresetUid: z.string().uuid().nullable().optional(),
  editionNo: z.number().int().min(1).nullable().optional(),
  printingNo: z.number().int().min(1).nullable().optional(),
  isbn13: isbn13Schema.nullable().optional(),
  volumeNo: z.number().int().min(1).nullable().optional(),
  issueNo: z.number().int().min(1).nullable().optional(),
  coverDate: z.coerce.date().nullable().optional(),
  trimWidthMm: z.number().positive().nullable().optional(),
  trimHeightMm: z.number().positive().nullable().optional(),
  bindingType: bindingTypeSchema.nullable().optional(),
  paperThicknessMm: z.number().positive().nullable().optional(),
  boardThicknessMm: z.number().positive().nullable().optional(),
});

/** Schema for POST /editions/initialize (deep initialization in one transaction). */
export const initializeEditionSchema = z
  .object({
    titleUid: z.string().uuid().optional(),
    newTitle: createTitleSchema.optional(),
    edition: initializeEditionFieldsSchema,
    bookName: z.string().trim().min(1).max(MAX_NAME_LENGTH).optional(),
    bookCompositionUid: z.string().uuid().optional(),
    items: z.array(initializeEditionItemSchema).min(1),
  })
  .superRefine((data, ctx) => {
    if (data.items.filter((item) => item.isStyleSource === true).length > 1) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "스타일 소스 슬롯은 최대 1개",
        path: ["items"],
      });
    }
    const hasTitleUid = data.titleUid !== undefined;
    const hasNewTitle = data.newTitle !== undefined;
    if (hasTitleUid === hasNewTitle) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "titleUid와 newTitle 중 정확히 하나를 지정해야 합니다",
        path: ["titleUid", "newTitle"],
      });
      return;
    }
    if (hasNewTitle && data.newTitle !== undefined) {
      refineEditionFieldsForType(data.newTitle.publicationType, data.edition, ctx, [
        "edition",
      ]);
    }
  });

export type InitializeEditionItemRequest = z.infer<typeof initializeEditionItemSchema>;
export type InitializeEditionFieldsRequest = z.infer<typeof initializeEditionFieldsSchema>;
export type InitializeEditionRequest = z.infer<typeof initializeEditionSchema>;
