import { z } from "zod";
import { BookNumberingOptionsSchema } from "../book/book.schema.js";
import { paginationSchema } from "../shared/pagination.schema.js";

const MAX_NAME_LENGTH = 200;
const MAX_DESCRIPTION_LENGTH = 4096;

const bookCompositionItemSchema = z.object({
  documentTemplateUid: z.string().uuid(),
  documentName: z.string().trim().min(1).max(MAX_NAME_LENGTH),
  assigneeUserUid: z.string().uuid().nullable().optional(),
  isStyleSource: z.boolean().optional(),
  expectedPages: z.number().int().min(1).nullable().optional(),
});

type BookCompositionItemInput = z.infer<typeof bookCompositionItemSchema>;

/**
 * Adds a validation issue when more than one slot is marked as the style source.
 *
 * @param items - Book composition item inputs to inspect.
 * @param ctx - Zod refinement context receiving the issue.
 * @returns Nothing.
 * @throws This function does not throw.
 *
 * @example
 * ```ts
 * createBookCompositionSchema.superRefine((value, ctx) => {
 *   addStyleSourceLimitIssue(value.items, ctx);
 * });
 * ```
 */
const addStyleSourceLimitIssue = (
  items: readonly BookCompositionItemInput[],
  ctx: z.RefinementCtx,
): void => {
  const styleSourceCount = items.filter((item) => item.isStyleSource === true).length;
  if (styleSourceCount > 1) {
    ctx.addIssue({
      code: "custom",
      message: "스타일 소스 슬롯은 최대 1개",
      path: ["items"],
    });
  }
};

/** Schema for creating a book composition template. */
export const createBookCompositionSchema = z
  .object({
    name: z.string().trim().min(1).max(MAX_NAME_LENGTH),
    titleUid: z.string().uuid().nullable().optional(),
    description: z.string().max(MAX_DESCRIPTION_LENGTH).optional(),
    numberingOptions: BookNumberingOptionsSchema.nullable().optional(),
    items: z.array(bookCompositionItemSchema).min(1),
  })
  .superRefine((value, ctx) => {
    addStyleSourceLimitIssue(value.items, ctx);
  });

/** Schema for updating book composition template metadata. */
export const updateBookCompositionSchema = z.object({
  name: z.string().trim().min(1).max(MAX_NAME_LENGTH).optional(),
  description: z.string().max(MAX_DESCRIPTION_LENGTH).nullable().optional(),
  numberingOptions: BookNumberingOptionsSchema.nullable().optional(),
  sort: z.number().int().optional(),
  isUse: z.boolean().optional(),
});

/** Schema for replacing the full item list of a book composition template. */
export const replaceBookCompositionItemsSchema = z
  .object({
    items: z.array(bookCompositionItemSchema).min(1),
  })
  .superRefine((value, ctx) => {
    addStyleSourceLimitIssue(value.items, ctx);
  });

/** Schema for listing book composition templates. */
export const bookCompositionListQuerySchema = paginationSchema.extend({
  titleUid: z.string().uuid().optional(),
  search: z.string().optional(),
});

export type BookCompositionItemRequest = z.infer<typeof bookCompositionItemSchema>;
export type CreateBookCompositionRequest = z.infer<
  typeof createBookCompositionSchema
>;
export type UpdateBookCompositionRequest = z.infer<
  typeof updateBookCompositionSchema
>;
export type ReplaceBookCompositionItemsRequest = z.infer<
  typeof replaceBookCompositionItemsSchema
>;
export type BookCompositionListQuery = z.infer<
  typeof bookCompositionListQuerySchema
>;
