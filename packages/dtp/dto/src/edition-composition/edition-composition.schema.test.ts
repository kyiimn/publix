import { describe, expect, it } from "vitest";
import {
  createEditionCompositionSchema,
  replaceEditionCompositionItemsSchema,
} from "./edition-composition.schema.js";

const TEMPLATE_A = "11111111-1111-4111-8111-111111111111";
const TEMPLATE_B = "22222222-2222-4222-8222-222222222222";

describe("edition-composition schemas", () => {
  it("rejects an empty items list", () => {
    expect(
      createEditionCompositionSchema.safeParse({ name: "구성", items: [] }).success,
    ).toBe(false);
    expect(replaceEditionCompositionItemsSchema.safeParse({ items: [] }).success).toBe(
      false,
    );
  });

  it("rejects an empty documentName", () => {
    expect(
      createEditionCompositionSchema.safeParse({
        name: "구성",
        items: [{ documentTemplateUid: TEMPLATE_A, documentName: "   " }],
      }).success,
    ).toBe(false);
  });

  it("allows the same template to appear in multiple items", () => {
    const result = createEditionCompositionSchema.safeParse({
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
});
