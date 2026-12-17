import { describe, expect, it } from "vitest";
import {
  applyColorOverride,
  applyFontPolicy,
  type EffectiveColor,
  type EffectiveFont,
} from "./resolve-effective-resources.js";

const createFont = (
  uid: string,
  name: string,
  sort: number,
): EffectiveFont => ({
  uid,
  name,
  fileName: `${name}.ttf`,
  extension: "ttf",
  fileSize: 1000,
  sort,
});

const createColor = (
  name: string,
  c: number,
  m: number,
  y: number,
  k: number,
): EffectiveColor => ({ name, c, m, y, k });

describe("applyFontPolicy", () => {
  it("INHERIT_ALL returns only company fonts", () => {
    const companyFonts = [
      createFont("f1", "Company 1", 0),
      createFont("f2", "Company 2", 1),
    ];
    const titleFonts = [createFont("t1", "Title 1", 2)];

    const result = applyFontPolicy(
      companyFonts,
      titleFonts,
      "INHERIT_ALL",
      new Map([["t1", 0]]),
    );

    expect(result.map((font) => font.uid)).toEqual(["f1", "f2"]);
  });

  it("ALLOWLIST returns only mapped company/title fonts in policy sort order", () => {
    const companyFonts = [
      createFont("f1", "Company 1", 0),
      createFont("f2", "Company 2", 1),
      createFont("f3", "Company 3", 2),
    ];
    const titleFonts = [createFont("t1", "Title 1", 3)];

    const result = applyFontPolicy(
      companyFonts,
      titleFonts,
      "ALLOWLIST",
      new Map([
        ["f1", 30],
        ["t1", 10],
        ["f3", 20],
      ]),
    );

    expect(result.map((font) => font.uid)).toEqual(["t1", "f3", "f1"]);
  });

  it("EXTEND returns company fonts followed by title-specific fonts", () => {
    const companyFonts = [
      createFont("f1", "Company 1", 0),
      createFont("f2", "Company 2", 1),
    ];
    const titleFonts = [createFont("t1", "Title 1", 2)];

    const result = applyFontPolicy(
      companyFonts,
      titleFonts,
      "EXTEND",
      new Map(),
    );

    expect(result.map((font) => font.uid)).toEqual(["f1", "f2", "t1"]);
  });
});

describe("applyColorOverride", () => {
  it("OVERRIDE replaces CMYK for the matching swatch and keeps others", () => {
    const companyColors = [
      createColor("Red", 0, 100, 100, 0),
      createColor("Blue", 100, 0, 0, 0),
    ];

    const result = applyColorOverride(companyColors, [
      {
        swatchKey: "Red",
        operation: "OVERRIDE",
        c: 0,
        m: 90,
        y: 80,
        k: 10,
        sort: 0,
      },
      {
        swatchKey: "Missing",
        operation: "OVERRIDE",
        c: 1,
        m: 2,
        y: 3,
        k: 4,
        sort: 1,
      },
    ]);

    expect(result).toEqual([
      createColor("Red", 0, 90, 80, 10),
      createColor("Blue", 100, 0, 0, 0),
    ]);
  });

  it("EXTEND appends a new swatch with exact CMYK values", () => {
    const companyColors = [createColor("Red", 0, 100, 100, 0)];

    const result = applyColorOverride(companyColors, [
      {
        swatchKey: "Brand Red",
        operation: "EXTEND",
        c: 0,
        m: 92,
        y: 85,
        k: 0,
        sort: 0,
      },
    ]);

    expect(result).toEqual([
      createColor("Red", 0, 100, 100, 0),
      createColor("Brand Red", 0, 92, 85, 0),
    ]);
  });

  it("EXTEND does not replace an existing company swatch", () => {
    const companyColors = [createColor("Red", 0, 100, 100, 0)];

    const result = applyColorOverride(companyColors, [
      {
        swatchKey: "Red",
        operation: "EXTEND",
        c: 0,
        m: 92,
        y: 85,
        k: 0,
        sort: 0,
      },
    ]);

    expect(result).toEqual([createColor("Red", 0, 100, 100, 0)]);
  });

  it("HIDE removes the matching swatch and keeps the rest", () => {
    const companyColors = [
      createColor("Red", 0, 100, 100, 0),
      createColor("Blue", 100, 0, 0, 0),
    ];

    const result = applyColorOverride(companyColors, [
      {
        swatchKey: "Blue",
        operation: "HIDE",
        c: null,
        m: null,
        y: null,
        k: null,
        sort: 0,
      },
    ]);

    expect(result).toEqual([createColor("Red", 0, 100, 100, 0)]);
  });

  it("HIDE wins over OVERRIDE for the same key regardless of item order", () => {
    const companyColors = [
      createColor("Red", 0, 100, 100, 0),
      createColor("Blue", 100, 0, 0, 0),
    ];
    const hideRed = {
      swatchKey: "Red",
      operation: "HIDE" as const,
      c: null,
      m: null,
      y: null,
      k: null,
      sort: 0,
    };
    const overrideRed = {
      swatchKey: "Red",
      operation: "OVERRIDE" as const,
      c: 0,
      m: 90,
      y: 80,
      k: 10,
      sort: 1,
    };
    const overrideBlue = {
      swatchKey: "Blue",
      operation: "OVERRIDE" as const,
      c: 90,
      m: 0,
      y: 0,
      k: 10,
      sort: 2,
    };

    const hiddenThenOverride = applyColorOverride(companyColors, [
      hideRed,
      overrideRed,
      overrideBlue,
    ]);
    const overrideThenHidden = applyColorOverride(companyColors, [
      overrideBlue,
      overrideRed,
      hideRed,
    ]);

    expect(hiddenThenOverride).toEqual([createColor("Blue", 90, 0, 0, 10)]);
    expect(overrideThenHidden).toEqual(hiddenThenOverride);
  });
});
