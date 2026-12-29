import { describe, expect, it } from "vitest";
import { toPdfTargetColor } from "./pdf-units.js";

describe("toPdfTargetColor unprofiled Gray/RGB guard (WU-11-12)", () => {
  const black = { c: 0, m: 0, y: 0, k: 255 };

  it("keeps CMYK byte-identical conversion available", () => {
    expect(toPdfTargetColor(black, 'CMYK')).toBeDefined();
  });

  it("rejects unprofiled Gray/RGB by default and allows explicit debug opt-in", () => {
    expect(() => toPdfTargetColor(black, 'Gray')).toThrow(/not allowed for PDF\/X/);
    expect(() => toPdfTargetColor(black, 'RGB')).toThrow(/not allowed for PDF\/X/);
    expect(toPdfTargetColor(black, 'Gray', { allowUnprofiledFallback: true })).toBeDefined();
    expect(toPdfTargetColor(black, 'RGB', { allowUnprofiledFallback: true })).toBeDefined();
  });
});
