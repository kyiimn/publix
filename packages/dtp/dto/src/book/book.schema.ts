import {
  BookOpDocumentNumberingOverrideSchema,
  BookOpNumberingOptionsSchema,
  BookOpSyncOptionsSchema,
} from "@publix/dto";
import { z } from "zod";
import { contentPutSchema } from "../document/document.schema.js";
import {
  BookDocumentUidsSchema,
  exportPdfRequestOptionsSchema,
} from "../output-job/output-job.schema.js";

/** Schema for book-level numbering options (single source in `@publix/dto`). */
export const BookNumberingOptionsSchema = BookOpNumberingOptionsSchema;

/** Schema for a document's numbering override inside a book (single source in `@publix/dto`). */
export const BookDocumentNumberingOverrideSchema =
  BookOpDocumentNumberingOverrideSchema;

/** Schema for style synchronization options (single source in `@publix/dto`). */
export const BookSyncOptionsSchema = BookOpSyncOptionsSchema;

/** Schema for a cached page-range summary on a book document entry. */
export const BookCachedPageRangeSchema = z.object({
  startPageLabel: z.string().max(50),
  endPageLabel: z.string().max(50),
  pageCount: z.number().int().min(0),
  chapterLabel: z.string().max(50),
  blankPageInserted: z.boolean().optional(),
});

/** Schema for a single named-list counter state cached across a book. */
export const ListCounterStateDtoSchema = z.object({
  counters: z.array(z.number().int().min(0)),
  levelTypes: z.array(
    z.enum(["decimal", "lower-alpha", "upper-alpha", "lower-roman", "upper-roman"]),
  ),
  prevLevel: z.number().int().min(-1),
});

/** Schema for the cached named-list seeds map on a book document entry. */
export const BookListSeedsSchema = z.record(z.string(), ListCounterStateDtoSchema);

/** Schema for cached footnote/endnote next numbers on a book document entry. */
export const BookNoteSeedsSchema = z.object({
  footnote: z.number().int().min(1).optional(),
  endnote: z.number().int().min(1).optional(),
});

/** Schema for creating a book inside an edition. */
export const CreateBookSchema = z.object({
  editionUid: z.string().uuid(),
  name: z.string().min(1).max(200),
  description: z.string().max(4096).optional(),
});

/** Schema for updating a book manifest with optimistic version check. */
export const UpdateBookSchema = z.object({
  name: z.string().min(1).max(200).optional(),
  description: z.string().max(4096).nullable().optional(),
  styleSourceDocUid: z.string().uuid().nullable().optional(),
  numberingOptions: BookNumberingOptionsSchema.nullable().optional(),
  syncOptions: BookSyncOptionsSchema.nullable().optional(),
  version: z.number().int().min(1),
});

/** Schema for adding a document to a book (new Document or existing documentUid). */
export const AddBookDocumentSchema = z
  .object({
    documentUid: z.string().uuid().optional(),
    title: z.string().min(1).max(200).optional(),
    documentTemplateUid: z.string().uuid().optional(),
    numberingOverride: BookDocumentNumberingOverrideSchema.optional(),
    expectedPages: z.number().int().min(1).nullable().optional(),
  })
  .refine(
    (data) =>
      data.documentUid !== undefined ||
      (data.title !== undefined && data.documentTemplateUid !== undefined),
    {
      message: "documentUid 또는 title+documentTemplateUid 조합이 필요합니다",
    },
  );

/** Schema for reordering all book documents. */
export const ReorderBookDocumentsSchema = z.object({
  orderedDocUids: z
    .array(z.string().uuid())
    .min(1)
    .refine((uids) => new Set(uids).size === uids.length, {
      message: "orderedDocUids에 중복된 문서 UID가 있습니다",
    }),
});

/** Schema for marking book documents as numbering-refreshed at the versions that were actually read. */
export const MarkNumberingRefreshedSchema = z.object({
  documents: z
    .array(
      z.object({
        documentUid: z.string().uuid(),
        version: z.number().int().min(1),
      }),
    )
    .min(1)
    .refine(
      (docs) => new Set(docs.map((doc) => doc.documentUid)).size === docs.length,
      { message: "documents에 중복된 문서 UID가 있습니다" },
    ),
});

/** Schema for updating a book document entry metadata. */
export const UpdateBookDocumentSchema = z.object({
  title: z.string().min(1).max(200).optional(),
  numberingOverride: BookDocumentNumberingOverrideSchema.nullable().optional(),
  expectedPages: z.number().int().min(1).nullable().optional(),
  cachedPageRange: BookCachedPageRangeSchema.nullable().optional(),
  cachedListSeeds: BookListSeedsSchema.nullable().optional(),
  cachedNoteSeeds: BookNoteSeedsSchema.nullable().optional(),
});

/** Schema for saving one document's content (optimistic version check). */
export const SaveDocumentContentSchema = contentPutSchema;

/** Schema for atomically batch-saving multiple book documents. */
export const BatchUpdateBookDocumentsSchema = z.object({
  documents: z
    .array(
      SaveDocumentContentSchema.extend({
        documentUid: z.string().uuid(),
      }),
    )
    .min(1)
    .refine(
      (docs) =>
        new Set(docs.map((doc) => doc.documentUid)).size === docs.length,
      {
        message: "documents에 중복된 문서 UID가 있습니다",
      },
    ),
});

/** Schema for enqueueing a book PDF export (optional document subset). */
export const EnqueueBookPdfSchema = z.object({
  outputPresetUid: z.string().uuid().optional(),
  options: exportPdfRequestOptionsSchema.optional(),
  documentUids: BookDocumentUidsSchema.optional(),
});

/** Schema for requesting a book handoff package job (optional document subset). */
export const PackageBookSchema = z.object({
  documentUids: BookDocumentUidsSchema.optional(),
});

/** Schema for listing books. */
export const BookListQuerySchema = z.object({
  editionUid: z.string().uuid().optional(),
  documentUid: z.string().uuid().optional(),
});

/** Schema for book-document route params. */
export const BookDocumentParamSchema = z.object({
  uid: z.string().uuid(),
  docUid: z.string().uuid(),
});

export type BookNumberingOptionsDto = z.infer<typeof BookNumberingOptionsSchema>;
export type BookDocumentNumberingOverrideDto = z.infer<
  typeof BookDocumentNumberingOverrideSchema
>;
export type BookSyncOptionsDto = z.infer<typeof BookSyncOptionsSchema>;
export type BookCachedPageRangeDto = z.infer<typeof BookCachedPageRangeSchema>;
export type ListCounterStateDto = z.infer<typeof ListCounterStateDtoSchema>;
export type BookListSeedsDto = z.infer<typeof BookListSeedsSchema>;
export type BookNoteSeedsDto = z.infer<typeof BookNoteSeedsSchema>;
export type CreateBookRequest = z.infer<typeof CreateBookSchema>;
export type UpdateBookRequest = z.infer<typeof UpdateBookSchema>;
export type AddBookDocumentRequest = z.infer<typeof AddBookDocumentSchema>;
export type ReorderBookDocumentsRequest = z.infer<typeof ReorderBookDocumentsSchema>;
export type MarkNumberingRefreshedRequest = z.infer<typeof MarkNumberingRefreshedSchema>;
export type UpdateBookDocumentRequest = z.infer<typeof UpdateBookDocumentSchema>;
export type SaveDocumentContentRequest = z.infer<typeof SaveDocumentContentSchema>;
export type BatchUpdateBookDocumentsRequest = z.infer<
  typeof BatchUpdateBookDocumentsSchema
>;
export type EnqueueBookPdfRequest = z.infer<typeof EnqueueBookPdfSchema>;
export type PackageBookRequest = z.infer<typeof PackageBookSchema>;
export type BookListQuery = z.infer<typeof BookListQuerySchema>;
export type BookDocumentParam = z.infer<typeof BookDocumentParamSchema>;
