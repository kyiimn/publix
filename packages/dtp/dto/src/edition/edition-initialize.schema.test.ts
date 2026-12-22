import { describe, expect, it } from "vitest";
import { initializeEditionSchema } from "./edition-initialize.schema.js";

const TEMPLATE_UID = "11111111-1111-4111-8111-111111111111";
const TITLE_UID = "22222222-2222-4222-8222-222222222222";

const baseItem = { documentTemplateUid: TEMPLATE_UID, documentName: "1장" };

describe("initializeEditionSchema", () => {
  it("rejects when both titleUid and newTitle are missing or both are present", () => {
    expect(
      initializeEditionSchema.safeParse({
        edition: { name: "발행", printingNo: 1 },
        items: [baseItem],
      }).success,
    ).toBe(false);

    expect(
      initializeEditionSchema.safeParse({
        titleUid: TITLE_UID,
        newTitle: { name: "새 출판물", publicationType: "BOOK" },
        edition: { name: "발행", printingNo: 1 },
        items: [baseItem],
      }).success,
    ).toBe(false);
  });

  it("applies BOOK/MAGAZINE field validation when creating a new title", () => {
    const missingPrintingNo = initializeEditionSchema.safeParse({
      newTitle: { name: "새 도서", publicationType: "BOOK" },
      edition: { name: "초판" },
      items: [baseItem],
    });
    expect(missingPrintingNo.success).toBe(false);
    if (!missingPrintingNo.success) {
      expect(missingPrintingNo.error.issues[0]?.path).toEqual(["edition", "printingNo"]);
    }

    expect(
      initializeEditionSchema.safeParse({
        newTitle: { name: "새 도서", publicationType: "BOOK" },
        edition: { name: "초판", printingNo: 1 },
        items: [baseItem],
      }).success,
    ).toBe(true);

    expect(
      initializeEditionSchema.safeParse({
        newTitle: { name: "새 잡지", publicationType: "MAGAZINE" },
        edition: { name: "1호", printingNo: 1, issueNo: 1 },
        items: [baseItem],
      }).success,
    ).toBe(false);

    expect(
      initializeEditionSchema.safeParse({
        newTitle: { name: "새 잡지", publicationType: "MAGAZINE" },
        edition: { name: "1호", issueNo: 1 },
        items: [baseItem],
      }).success,
    ).toBe(true);
  });

  it("skips type-specific validation on the existing-title path", () => {
    const result = initializeEditionSchema.safeParse({
      titleUid: TITLE_UID,
      edition: { name: "발행", trimWidthMm: 152, trimHeightMm: 225 },
      items: [baseItem],
    });
    expect(result.success).toBe(true);
  });

  it("rejects an empty items list", () => {
    expect(
      initializeEditionSchema.safeParse({
        titleUid: TITLE_UID,
        edition: { name: "발행" },
        items: [],
      }).success,
    ).toBe(false);
  });

  it("rejects more than one style source item and accepts source fields", () => {
    const dualStyle = initializeEditionSchema.safeParse({
      titleUid: TITLE_UID,
      edition: { name: "발행", printingNo: 1 },
      items: [
        { ...baseItem, documentName: "1장", isStyleSource: true },
        { ...baseItem, documentName: "2장", isStyleSource: true },
      ],
    });
    expect(dualStyle.success).toBe(false);
    if (!dualStyle.success) {
      expect(dualStyle.error.issues[0]?.message).toBe("스타일 소스 슬롯은 최대 1개");
      expect(dualStyle.error.issues[0]?.path).toEqual(["items"]);
    }

    const valid = initializeEditionSchema.safeParse({
      titleUid: TITLE_UID,
      edition: { name: "발행", printingNo: 1 },
      bookCompositionUid: "33333333-3333-4333-8333-333333333333",
      items: [
        {
          ...baseItem,
          sourceSlotUid: "44444444-4444-4444-8444-444444444444",
          isStyleSource: true,
        },
      ],
    });
    expect(valid.success).toBe(true);
  });
});
