import { describe, expect, it } from "vitest";
import { cmykToHex, cmykToRgb, rgbToCmyk } from "./cmyk-to-rgb";

describe("cmyk-to-rgb preview conversions", () => {
  it("converts CMYK boundary values to RGB", () => {
    expect(cmykToRgb(0, 0, 0, 0)).toEqual([255, 255, 255]);
    expect(cmykToRgb(0, 0, 0, 255)).toEqual([0, 0, 0]);
    expect(cmykToRgb(255, 0, 0, 0)).toEqual([0, 255, 255]);
    expect(cmykToRgb(0, 255, 255, 0)).toEqual([255, 0, 0]);
    expect(cmykToRgb(0, 0, 0, 100)).toEqual([155, 155, 155]);
  });

  it("clamps out-of-range CMYK channels", () => {
    expect(cmykToRgb(300, -20, 500, 0)).toEqual([0, 255, 0]);
    expect(cmykToRgb(300, -20, 500, 300)).toEqual([0, 0, 0]);
  });

  it("converts RGB boundary values to CMYK", () => {
    expect(rgbToCmyk(255, 255, 255)).toEqual({ c: 0, m: 0, y: 0, k: 0 });
    expect(rgbToCmyk(0, 0, 0)).toEqual({ c: 0, m: 0, y: 0, k: 255 });
    expect(rgbToCmyk(0, 255, 255)).toEqual({ c: 255, m: 0, y: 0, k: 0 });
    expect(rgbToCmyk(255, 0, 0)).toEqual({ c: 0, m: 255, y: 255, k: 0 });
  });

  it("returns CSS hex previews for boundary and clamped values", () => {
    expect(cmykToHex(0, 0, 0, 0)).toBe("#ffffff");
    expect(cmykToHex(0, 0, 0, 255)).toBe("#000000");
    expect(cmykToHex(255, 0, 0, 0)).toBe("#00ffff");
    expect(cmykToHex(300, -20, 500, 0)).toBe("#00ff00");
  });
});

describe("rgbToCmyk out-of-range clamping", () => {
  it("clamps RGB channels to 0..255 before conversion", () => {
    expect(rgbToCmyk(300, 300, 300)).toEqual({ c: 0, m: 0, y: 0, k: 0 });
    expect(rgbToCmyk(-20, -10, -5)).toEqual({ c: 0, m: 0, y: 0, k: 255 });
    expect(rgbToCmyk(300, -50, 0)).toEqual({ c: 0, m: 255, y: 255, k: 0 });
    expect(rgbToCmyk(-50, 0, 300)).toEqual({ c: 255, m: 255, y: 0, k: 0 });
  });
});
