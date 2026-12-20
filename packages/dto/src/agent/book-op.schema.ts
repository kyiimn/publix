import { z } from "zod";

/**
 * Product-neutral book operations for MCP/agent consumers.
 *
 * @example
 * ```typescript
 * import { BookOpSchema } from "@publix/dto";
 * const op = BookOpSchema.parse({ op: "book.setStyleSource", documentId: "d1" });
 * ```
 */

export const BOOK_PAGE_ORDER_POLICIES = [
  "continue-from-previous",
  "continue-on-next-odd",
  "continue-on-next-even",
] as const;

export const BookPageOrderPolicySchema = z.enum(BOOK_PAGE_ORDER_POLICIES);

export const BOOK_NUMBER_FORMATS = [
  "decimal",
  "decimal-zero",
  "lower-roman",
  "upper-roman",
  "lower-alpha",
  "upper-alpha",
] as const;

export const BookNumberFormatSchema = z.enum(BOOK_NUMBER_FORMATS);

export const BOOK_CHAPTER_MODES = ["continue", "same-as-previous", "start-at"] as const;

export const BookChapterModeSchema = z.enum(BOOK_CHAPTER_MODES);

/** Book-level numbering options. */
export const BookOpNumberingOptionsSchema = z.object({
  pageOrder: BookPageOrderPolicySchema.optional(),
  insertBlankPage: z.boolean().optional(),
  autoUpdatePageAndSectionNumbers: z.boolean().optional(),
  pageCountScope: z.enum(["book", "document"]).optional(),
});

/** Per-document numbering override. */
export const BookOpDocumentNumberingOverrideSchema = z.object({
  pageMode: z.enum(["auto", "start-at"]).optional(),
  startPageNumber: z.number().int().min(1).optional(),
  pageNumberFormat: BookNumberFormatSchema.optional(),
  pageNumberPrefix: z.string().max(50).optional(),
  includePrefixInPageNumbers: z.boolean().optional(),
  chapterMode: BookChapterModeSchema.optional(),
  startChapterNumber: z.number().int().min(1).optional(),
  chapterNumberFormat: BookNumberFormatSchema.optional(),
});

/** Style synchronization options. */
export const BookOpSyncOptionsSchema = z.object({
  paragraphStyles: z.boolean().optional(),
  characterStyles: z.boolean().optional(),
  colors: z.boolean().optional(),
  masters: z.boolean().optional(),
  tocStyles: z.boolean().optional(),
  crossReferenceFormats: z.boolean().optional(),
  lists: z.boolean().optional(),
  footnoteOptions: z.boolean().optional(),
  endnoteOptions: z.boolean().optional(),
});

/** Book document entry payload for `book.addDocument`. */
export const BookOpDocumentEntrySchema = z.object({
  id: z.string().min(1),
  title: z.string(),
  sourceRef: z.string(),
  numbering: BookOpDocumentNumberingOverrideSchema.optional(),
});

export const BookAddDocumentOpSchema = z
  .object({
    op: z.literal("book.addDocument"),
    document: BookOpDocumentEntrySchema,
    index: z.number().int().min(0).optional(),
  })
  .strict();

export const BookRemoveDocumentOpSchema = z
  .object({
    op: z.literal("book.removeDocument"),
    documentId: z.string().min(1),
  })
  .strict();

export const BookReorderDocumentsOpSchema = z
  .object({
    op: z.literal("book.reorderDocuments"),
    orderedDocumentIds: z.array(z.string().min(1)).min(1),
  })
  .strict();

export const BookSetStyleSourceOpSchema = z
  .object({
    op: z.literal("book.setStyleSource"),
    documentId: z.string().min(1),
  })
  .strict();

export const BookSetNumberingOptionsOpSchema = z
  .object({
    op: z.literal("book.setNumberingOptions"),
    numberingOptions: BookOpNumberingOptionsSchema,
  })
  .strict();

export const BookSynchronizeOpSchema = z
  .object({
    op: z.literal("book.synchronize"),
    options: BookOpSyncOptionsSchema.optional(),
    targetDocumentIds: z.array(z.string().min(1)).optional(),
  })
  .strict();

export const BookUpdateAllOpSchema = z
  .object({
    op: z.literal("book.updateAll"),
  })
  .strict();

/** Discriminated union of all book agent operations. */
export const BookOpSchema = z.discriminatedUnion("op", [
  BookAddDocumentOpSchema,
  BookRemoveDocumentOpSchema,
  BookReorderDocumentsOpSchema,
  BookSetStyleSourceOpSchema,
  BookSetNumberingOptionsOpSchema,
  BookSynchronizeOpSchema,
  BookUpdateAllOpSchema,
]);

export type BookOpNumberingOptions = z.infer<typeof BookOpNumberingOptionsSchema>;
export type BookOpDocumentNumberingOverride = z.infer<
  typeof BookOpDocumentNumberingOverrideSchema
>;
export type BookOpSyncOptions = z.infer<typeof BookOpSyncOptionsSchema>;
export type BookOpDocumentEntry = z.infer<typeof BookOpDocumentEntrySchema>;
export type BookOp = z.infer<typeof BookOpSchema>;
