import {
  BOOK_CHAPTER_MODES,
  BOOK_NUMBER_FORMATS,
  BOOK_PAGE_ORDER_POLICIES,
} from "@publix/dto";
import { describe, expect, it } from "vitest";
import {
  AddBookDocumentSchema,
  BatchUpdateBookDocumentsSchema,
  CreateBookSchema,
  EnqueueBookPdfSchema,
  MarkNumberingRefreshedSchema,
  ReorderBookDocumentsSchema,
  SaveDocumentContentSchema,
  UpdateBookDocumentSchema,
  UpdateBookSchema,
} from "./book.schema.js";

const UUID_A = "11111111-1111-4111-8111-111111111111";
const UUID_B = "22222222-2222-4222-8222-222222222222";

describe("book DTO schemas", () => {
  it("reuses neutral book enum constants from @publix/dto", () => {
    expect(BOOK_PAGE_ORDER_POLICIES).toEqual([
      "continue-from-previous",
      "continue-on-next-odd",
      "continue-on-next-even",
    ]);
    expect(BOOK_NUMBER_FORMATS).toContain("lower-roman");
    expect(BOOK_CHAPTER_MODES).toEqual(["continue", "same-as-previous", "start-at"]);
  });

  it("validates CreateBookSchema", () => {
    expect(
      CreateBookSchema.safeParse({ editionUid: UUID_A, name: "북" }).success,
    ).toBe(true);
    expect(
      CreateBookSchema.safeParse({ editionUid: "bad", name: "북" }).success,
    ).toBe(false);
    expect(
      CreateBookSchema.safeParse({ editionUid: UUID_A, name: "" }).success,
    ).toBe(false);
  });

  it("requires optimistic version in UpdateBookSchema and accepts option objects", () => {
    expect(UpdateBookSchema.safeParse({ name: "새 북" }).success).toBe(false);
    expect(
      UpdateBookSchema.safeParse({
        name: "새 북",
        version: 1,
        numberingOptions: { pageOrder: "continue-on-next-odd", insertBlankPage: true },
        syncOptions: { paragraphStyles: false },
      }).success,
    ).toBe(true);
  });

  it("requires documentUid or title+documentTemplateUid in AddBookDocumentSchema", () => {
    expect(AddBookDocumentSchema.safeParse({}).success).toBe(false);
    expect(AddBookDocumentSchema.safeParse({ documentUid: UUID_A }).success).toBe(true);
    expect(AddBookDocumentSchema.safeParse({ title: "새 문서" }).success).toBe(false);
    expect(
      AddBookDocumentSchema.safeParse({ title: "새 문서", documentTemplateUid: UUID_B })
        .success,
    ).toBe(true);
    expect(
      AddBookDocumentSchema.safeParse({
        title: "새 문서",
        documentTemplateUid: UUID_B,
        numberingOverride: { pageMode: "start-at", startPageNumber: 1 },
        expectedPages: 12,
      }).success,
    ).toBe(true);
    expect(
      AddBookDocumentSchema.safeParse({ documentUid: UUID_A, expectedPages: 0 }).success,
    ).toBe(false);
  });

  it("validates reorder, duplicate rejection, update-document, content save, batch update and enqueue schemas", () => {
    expect(ReorderBookDocumentsSchema.safeParse({ orderedDocUids: [] }).success).toBe(false);
    expect(
      ReorderBookDocumentsSchema.safeParse({ orderedDocUids: [UUID_A, UUID_A] }).success,
    ).toBe(false);
    expect(
      ReorderBookDocumentsSchema.safeParse({ orderedDocUids: [UUID_A, UUID_B] }).success,
    ).toBe(true);
    expect(
      MarkNumberingRefreshedSchema.safeParse({
        documents: [
          { documentUid: UUID_A, version: 1 },
          { documentUid: UUID_B, version: 3 },
        ],
      }).success,
    ).toBe(true);
    expect(
      MarkNumberingRefreshedSchema.safeParse({
        documents: [
          { documentUid: UUID_A, version: 1 },
          { documentUid: UUID_A, version: 2 },
        ],
      }).success,
    ).toBe(false);
    expect(MarkNumberingRefreshedSchema.safeParse({ documents: [] }).success).toBe(false);
    expect(
      MarkNumberingRefreshedSchema.safeParse({
        documents: [{ documentUid: UUID_A }],
      }).success,
    ).toBe(false);
    expect(
      MarkNumberingRefreshedSchema.safeParse({
        documents: [{ documentUid: UUID_A, version: 0 }],
      }).success,
    ).toBe(false);
    expect(
      UpdateBookDocumentSchema.safeParse({ title: "제목", numberingOverride: { chapterMode: "start-at", startChapterNumber: 2 } }).success,
    ).toBe(true);
    expect(UpdateBookDocumentSchema.safeParse({ expectedPages: 20 }).success).toBe(true);
    expect(UpdateBookDocumentSchema.safeParse({ expectedPages: null }).success).toBe(true);
    expect(UpdateBookDocumentSchema.safeParse({ expectedPages: 1.5 }).success).toBe(false);
    expect(SaveDocumentContentSchema.safeParse({ data: {}, baseVersion: 1 }).success).toBe(true);
    expect(SaveDocumentContentSchema.safeParse({ data: {}, baseVersion: 0 }).success).toBe(false);
    expect(BatchUpdateBookDocumentsSchema.safeParse({ documents: [] }).success).toBe(false);
    expect(
      BatchUpdateBookDocumentsSchema.safeParse({
        documents: [
          { documentUid: UUID_A, data: { pages: [] }, baseVersion: 1 },
          { documentUid: UUID_A, data: { pages: [] }, baseVersion: 1 },
        ],
      }).success,
    ).toBe(false);
    expect(
      BatchUpdateBookDocumentsSchema.safeParse({
        documents: [{ documentUid: UUID_A, data: { pages: [] }, baseVersion: 2 }],
      }).success,
    ).toBe(true);
    expect(EnqueueBookPdfSchema.safeParse({}).success).toBe(true);
    expect(
      EnqueueBookPdfSchema.safeParse({
        options: { printMarks: { cropMarks: true }, outputMode: "spreads" },
      }).success,
    ).toBe(true);
    expect(
      EnqueueBookPdfSchema.safeParse({
        options: { outputMode: "invalid" },
      }).success,
    ).toBe(false);
    expect(
      EnqueueBookPdfSchema.safeParse({
        options: { unexpectedKey: true },
      }).success,
    ).toBe(false);
    expect(
      EnqueueBookPdfSchema.safeParse({
        options: { resolvedFromPresetUid: UUID_A },
      }).success,
    ).toBe(false);
    expect(
      EnqueueBookPdfSchema.safeParse({
        options: { documentUids: [UUID_A] },
      }).success,
    ).toBe(false);
  });

  it("validates cached list and note seeds and allows nullable PATCH clearing", () => {
    expect(
      UpdateBookDocumentSchema.safeParse({
        cachedListSeeds: {
          ol: { counters: [2, 1], levelTypes: ["decimal", "lower-alpha"], prevLevel: 1 },
        },
        cachedNoteSeeds: { footnote: 3, endnote: 1 },
      }).success,
    ).toBe(true);
    expect(
      UpdateBookDocumentSchema.safeParse({ cachedListSeeds: null, cachedNoteSeeds: null }).success,
    ).toBe(true);
    expect(
      UpdateBookDocumentSchema.safeParse({
        cachedListSeeds: {
          ol: { counters: [1], levelTypes: ["bullet"], prevLevel: 0 },
        },
      }).success,
    ).toBe(false);
    expect(
      UpdateBookDocumentSchema.safeParse({
        cachedListSeeds: {
          ol: { counters: [-1], levelTypes: ["decimal"], prevLevel: 0 },
        },
      }).success,
    ).toBe(false);
    expect(
      UpdateBookDocumentSchema.safeParse({
        cachedListSeeds: {
          ol: { counters: [1], levelTypes: ["decimal"], prevLevel: -2 },
        },
      }).success,
    ).toBe(false);
    expect(
      UpdateBookDocumentSchema.safeParse({
        cachedListSeeds: {
          ol: { counters: [0], levelTypes: ["decimal"], prevLevel: -1 },
        },
      }).success,
    ).toBe(true);
    expect(
      UpdateBookDocumentSchema.safeParse({
        cachedNoteSeeds: { footnote: 0 },
      }).success,
    ).toBe(false);
    expect(
      UpdateBookDocumentSchema.safeParse({
        cachedNoteSeeds: { endnote: -1 },
      }).success,
    ).toBe(false);
    expect(
      EnqueueBookPdfSchema.safeParse({ documentUids: [UUID_A] }).success,
    ).toBe(true);
    expect(EnqueueBookPdfSchema.safeParse({ documentUids: [] }).success).toBe(false);
    expect(
      EnqueueBookPdfSchema.safeParse({ documentUids: [UUID_A, UUID_A] }).success,
    ).toBe(false);
    const omitted = UpdateBookDocumentSchema.parse({ title: "제목" });
    expect("cachedListSeeds" in omitted).toBe(false);
    expect("cachedNoteSeeds" in omitted).toBe(false);
  });
});
