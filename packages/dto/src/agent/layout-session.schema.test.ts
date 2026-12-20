import { describe, expect, it } from "vitest";
import {
  BookApplyArgsSchema,
  LAYOUT_SESSION_OPS,
  ReqMessageSchema,
} from "./layout-session.schema.js";
import { BookOpSchema } from "./book-op.schema.js";

const BOOK_UID = "11111111-1111-4111-8111-111111111111";

describe("book.apply session op schema", () => {
  it("accepts book.apply in the session op enum", () => {
    expect(LAYOUT_SESSION_OPS).toContain("book.apply");
    const parsed = ReqMessageSchema.parse({
      t: "req",
      id: "req-1",
      op: "book.apply",
      args: {
        sessionKey: "sk",
        intent: "update the book",
        bookUid: BOOK_UID,
        ops: [{ op: "book.updateAll" }],
        baseRevision: 1,
        idempotencyKey: "idem-1",
      },
      deadlineMs: 30000,
    });
    expect(parsed.op).toBe("book.apply");
  });

  it("round-trips every BookOp variant inside BookApplyArgsSchema", () => {
    const ops = [
      {
        op: "book.addDocument" as const,
        document: {
          id: "d1",
          title: "1장",
          sourceRef: "d1",
          numbering: { pageMode: "start-at" as const, startPageNumber: 2 },
        },
        index: 0,
      },
      { op: "book.removeDocument" as const, documentId: "d1" },
      { op: "book.reorderDocuments" as const, orderedDocumentIds: ["d2", "d1"] },
      { op: "book.setStyleSource" as const, documentId: "d1" },
      {
        op: "book.setNumberingOptions" as const,
        numberingOptions: { pageOrder: "continue-on-next-odd" as const, insertBlankPage: true },
      },
      { op: "book.synchronize" as const, options: { colors: true }, targetDocumentIds: ["d2"] },
      { op: "book.updateAll" as const },
    ];
    for (const op of ops) {
      expect(BookOpSchema.parse(op).op).toBe(op.op);
    }
    const parsed = BookApplyArgsSchema.parse({
      sessionKey: "sk",
      intent: "apply book operations",
      bookUid: BOOK_UID,
      ops,
      baseRevision: 2,
      idempotencyKey: "idem-2",
    });
    expect(parsed.ops).toHaveLength(ops.length);
  });

  it("rejects empty ops, missing intent, invalid bookUid and malformed ops", () => {
    expect(
      BookApplyArgsSchema.safeParse({
        sessionKey: "sk",
        intent: "x",
        bookUid: BOOK_UID,
        ops: [],
        baseRevision: 1,
        idempotencyKey: "idem",
      }).success,
    ).toBe(false);
    expect(
      BookApplyArgsSchema.safeParse({
        sessionKey: "sk",
        intent: "",
        bookUid: BOOK_UID,
        ops: [{ op: "book.updateAll" }],
        baseRevision: 1,
        idempotencyKey: "idem",
      }).success,
    ).toBe(false);
    expect(
      BookApplyArgsSchema.safeParse({
        sessionKey: "sk",
        bookUid: BOOK_UID,
        ops: [{ op: "book.updateAll" }],
        baseRevision: 1,
        idempotencyKey: "idem",
      }).success,
    ).toBe(false);
    expect(
      BookApplyArgsSchema.safeParse({
        sessionKey: "sk",
        intent: "x",
        bookUid: "not-a-uuid",
        ops: [{ op: "book.updateAll" }],
        baseRevision: 1,
        idempotencyKey: "idem",
      }).success,
    ).toBe(false);
    expect(
      BookApplyArgsSchema.safeParse({
        sessionKey: "sk",
        intent: "x",
        bookUid: BOOK_UID,
        ops: [{ op: "unknown.op" }],
        baseRevision: 1,
        idempotencyKey: "idem",
      }).success,
    ).toBe(false);
    expect(
      BookApplyArgsSchema.safeParse({
        sessionKey: "sk",
        intent: "x",
        bookUid: BOOK_UID,
        ops: [{ op: "book.updateAll" }],
        baseRevision: 0,
        idempotencyKey: "idem",
      }).success,
    ).toBe(false);
  });
});
