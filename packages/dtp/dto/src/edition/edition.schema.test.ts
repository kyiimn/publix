import { describe, expect, it } from "vitest";
import {
  createEditionSchema,
  forkEditionSchema,
} from "./edition.schema.js";

const TITLE_UID = "11111111-1111-4111-8111-111111111111";

describe("createEditionSchema", () => {
  it("accepts a valid BOOK edition", () => {
    const result = createEditionSchema.safeParse({
      titleUid: TITLE_UID,
      publicationType: "BOOK",
      name: "제1판 1쇄",
      editionNo: 1,
      printingNo: 1,
      isbn13: "9781234567890",
    });
    expect(result.success).toBe(true);
  });

  it("rejects magazine fields on a BOOK edition", () => {
    const result = createEditionSchema.safeParse({
      titleUid: TITLE_UID,
      publicationType: "BOOK",
      name: "제1판 1쇄",
      printingNo: 1,
      issueNo: 3,
    });
    expect(result.success).toBe(false);
  });

  it("accepts a valid MAGAZINE edition", () => {
    const result = createEditionSchema.safeParse({
      titleUid: TITLE_UID,
      publicationType: "MAGAZINE",
      name: "2026년 1월호",
      volumeNo: 12,
      issueNo: 3,
      coverDate: "2026-01-01T00:00:00.000Z",
    });
    expect(result.success).toBe(true);
  });

  it("rejects book fields on a MAGAZINE edition", () => {
    const result = createEditionSchema.safeParse({
      titleUid: TITLE_UID,
      publicationType: "MAGAZINE",
      name: "2026년 1월호",
      issueNo: 3,
      editionNo: 1,
    });
    expect(result.success).toBe(false);
  });

  it("rejects printingNo 0", () => {
    const result = createEditionSchema.safeParse({
      titleUid: TITLE_UID,
      publicationType: "BOOK",
      name: "제1판 1쇄",
      printingNo: 0,
    });
    expect(result.success).toBe(false);
  });

  it("rejects isbn13 with 12 digits", () => {
    const result = createEditionSchema.safeParse({
      titleUid: TITLE_UID,
      publicationType: "BOOK",
      name: "제1판 1쇄",
      printingNo: 1,
      isbn13: "978123456789",
    });
    expect(result.success).toBe(false);
  });
});

describe("forkEditionSchema", () => {
  it("rejects NEW as a fork reason", () => {
    const result = forkEditionSchema.safeParse({
      forkReason: "NEW",
      name: "제2판",
    });
    expect(result.success).toBe(false);
  });

  it("accepts REPRINT and REVISION fork reasons", () => {
    expect(
      forkEditionSchema.safeParse({ forkReason: "REPRINT", name: "2쇄" })
        .success,
    ).toBe(true);
    expect(
      forkEditionSchema.safeParse({ forkReason: "REVISION", name: "개정판" })
        .success,
    ).toBe(true);
  });
});
