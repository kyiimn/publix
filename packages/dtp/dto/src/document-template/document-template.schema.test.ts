import { describe, expect, it } from "vitest";
import {
  createDocumentTemplateSchema,
  documentTemplateListQuerySchema,
  updateDocumentTemplateSchema,
} from "./document-template.schema.js";

const TITLE_UID = "33333333-3333-4333-8333-333333333333";

describe("document-template schemas", () => {
  it("accepts a valid create payload with opaque data", () => {
    const result = createDocumentTemplateSchema.safeParse({
      name: "  A4 기본  ",
      data: { width: 210, height: 297, pages: [] },
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.name).toBe("A4 기본");
      expect(result.data.titleUid).toBeUndefined();
    }
  });

  it("rejects an empty name", () => {
    expect(
      createDocumentTemplateSchema.safeParse({ name: "   ", data: {} }).success,
    ).toBe(false);
  });

  it("rejects non-object data", () => {
    expect(
      createDocumentTemplateSchema.safeParse({ name: "Bad", data: "text" }).success,
    ).toBe(false);
    expect(
      createDocumentTemplateSchema.safeParse({ name: "Bad", data: [1, 2] }).success,
    ).toBe(false);
    expect(
      createDocumentTemplateSchema.safeParse({ name: "Bad", data: null }).success,
    ).toBe(false);
  });

  it("accepts a null titleUid for company-shared templates", () => {
    const result = createDocumentTemplateSchema.safeParse({
      name: "공용",
      titleUid: null,
      data: {},
    });
    expect(result.success).toBe(true);
  });

  it("parses list query with titleUid and search", () => {
    const result = documentTemplateListQuerySchema.parse({
      titleUid: TITLE_UID,
      search: "기본",
      page: "2",
      limit: "10",
    });
    expect(result).toEqual({
      titleUid: TITLE_UID,
      search: "기본",
      page: 2,
      limit: 10,
    });
  });

  it("accepts metadata updates without content", () => {
    expect(
      updateDocumentTemplateSchema.safeParse({ sort: 1, isUse: false }).success,
    ).toBe(true);
  });

  it("parses list query with scope=all and pagination/search", () => {
    const result = documentTemplateListQuerySchema.safeParse({
      scope: "all",
      search: "기본",
      page: "3",
      limit: "25",
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data).toEqual({
        scope: "all",
        search: "기본",
        page: 3,
        limit: 25,
      });
    }
  });

  it("rejects scope=all combined with titleUid", () => {
    const result = documentTemplateListQuerySchema.safeParse({
      scope: "all",
      titleUid: TITLE_UID,
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      const issue = result.error.issues.find(
        (candidate) =>
          candidate.message === "scope='all'과 titleUid는 동시에 지정할 수 없습니다",
      );
      expect(issue).toBeDefined();
      expect(issue?.path).toEqual(["scope", "titleUid"]);
    }
  });

  it("rejects an unknown scope value and keeps existing titleUid parsing", () => {
    expect(
      documentTemplateListQuerySchema.safeParse({ scope: "mine" }).success,
    ).toBe(false);
    const existing = documentTemplateListQuerySchema.safeParse({
      titleUid: TITLE_UID,
    });
    expect(existing.success).toBe(true);
    if (existing.success) {
      expect(existing.data).toEqual({ titleUid: TITLE_UID });
    }
  });
});
