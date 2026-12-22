import { describe, expect, it } from "vitest";
import {
  createBookCompositionSchema,
  replaceBookCompositionItemsSchema,
  updateBookCompositionSchema,
} from "./book-composition.schema.js";

const TEMPLATE_A = "11111111-1111-4111-8111-111111111111";
const TEMPLATE_B = "22222222-2222-4222-8222-222222222222";

describe("book-composition schemas", () => {
  it("rejects an empty items list", () => {
    expect(
      createBookCompositionSchema.safeParse({ name: "구성", items: [] }).success,
    ).toBe(false);
    expect(replaceBookCompositionItemsSchema.safeParse({ items: [] }).success).toBe(
      false,
    );
  });

  it("rejects an empty documentName", () => {
    expect(
      createBookCompositionSchema.safeParse({
        name: "구성",
        items: [{ documentTemplateUid: TEMPLATE_A, documentName: "   " }],
      }).success,
    ).toBe(false);
  });

  it("allows the same template to appear in multiple items", () => {
    const result = createBookCompositionSchema.safeParse({
      name: "구성",
      items: [
        { documentTemplateUid: TEMPLATE_A, documentName: "1장" },
        { documentTemplateUid: TEMPLATE_A, documentName: "2장" },
        { documentTemplateUid: TEMPLATE_B, documentName: "부록" },
      ],
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.items).toHaveLength(3);
    }
  });

  it("rejects more than one isStyleSource slot on create and replace", () => {
    const createResult = createBookCompositionSchema.safeParse({
      name: "구성",
      items: [
        { documentTemplateUid: TEMPLATE_A, documentName: "1장", isStyleSource: true },
        { documentTemplateUid: TEMPLATE_B, documentName: "2장", isStyleSource: true },
      ],
    });
    expect(createResult.success).toBe(false);
    if (!createResult.success) {
      expect(createResult.error.issues[0]?.message).toBe("스타일 소스 슬롯은 최대 1개");
      expect(createResult.error.issues[0]?.path).toEqual(["items"]);
    }

    const replaceResult = replaceBookCompositionItemsSchema.safeParse({
      items: [
        { documentTemplateUid: TEMPLATE_A, documentName: "1장", isStyleSource: true },
        { documentTemplateUid: TEMPLATE_B, documentName: "2장", isStyleSource: true },
      ],
    });
    expect(replaceResult.success).toBe(false);
    if (!replaceResult.success) {
      expect(replaceResult.error.issues[0]?.message).toBe("스타일 소스 슬롯은 최대 1개");
    }
  });

  it("accepts a single isStyleSource slot and valid expectedPages", () => {
    const result = createBookCompositionSchema.safeParse({
      name: "구성",
      items: [
        {
          documentTemplateUid: TEMPLATE_A,
          documentName: "1장",
          isStyleSource: true,
          expectedPages: 12,
        },
        { documentTemplateUid: TEMPLATE_B, documentName: "2장", expectedPages: null },
      ],
    });
    expect(result.success).toBe(true);
  });

  it("rejects invalid expectedPages (0 and non-integer)", () => {
    expect(
      createBookCompositionSchema.safeParse({
        name: "구성",
        items: [
          { documentTemplateUid: TEMPLATE_A, documentName: "1장", expectedPages: 0 },
        ],
      }).success,
    ).toBe(false);
    expect(
      createBookCompositionSchema.safeParse({
        name: "구성",
        items: [
          { documentTemplateUid: TEMPLATE_A, documentName: "1장", expectedPages: 1.5 },
        ],
      }).success,
    ).toBe(false);
  });

  it("accepts numberingOptions on create and update", () => {
    const createResult = createBookCompositionSchema.safeParse({
      name: "구성",
      numberingOptions: {
        pageOrder: "continue-from-previous",
        insertBlankPage: true,
        autoUpdatePageAndSectionNumbers: false,
        pageCountScope: "book",
      },
      items: [{ documentTemplateUid: TEMPLATE_A, documentName: "1장" }],
    });
    expect(createResult.success).toBe(true);

    expect(
      updateBookCompositionSchema.safeParse({ numberingOptions: null }).success,
    ).toBe(true);
    expect(
      updateBookCompositionSchema.safeParse({
        numberingOptions: { insertBlankPage: true, pageCountScope: "document" },
      }).success,
    ).toBe(true);
  });
});
