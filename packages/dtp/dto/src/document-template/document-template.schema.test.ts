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
});
