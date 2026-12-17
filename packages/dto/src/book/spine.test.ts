import { describe, expect, it } from "vitest";
import {
  calcSpineWidthMm,
  isSaddleStitchPageCountCompliant,
} from "./spine.js";

const TOLERANCE = 1e-9;

describe("calcSpineWidthMm", () => {
  it("calculates a PERFECT-bound spine (300 pages, 0.095mm)", () => {
    const result = calcSpineWidthMm({
      totalPdfPages: 300,
      paperThicknessMm: 0.095,
      bindingType: "PERFECT",
    });
    expect(Math.abs(result - 14.25)).toBeLessThanOrEqual(TOLERANCE);
  });

  it("adds both board thicknesses for HARDCOVER", () => {
    const result = calcSpineWidthMm({
      totalPdfPages: 300,
      paperThicknessMm: 0.095,
      bindingType: "HARDCOVER",
      boardThicknessMm: 2,
    });
    expect(Math.abs(result - 18.25)).toBeLessThanOrEqual(TOLERANCE);
  });

  it("treats missing board thickness as 0 for HARDCOVER", () => {
    const result = calcSpineWidthMm({
      totalPdfPages: 300,
      paperThicknessMm: 0.095,
      bindingType: "HARDCOVER",
    });
    expect(Math.abs(result - 14.25)).toBeLessThanOrEqual(TOLERANCE);
  });
});

describe("isSaddleStitchPageCountCompliant", () => {
  it("accepts multiples of 4 and rejects the rest", () => {
    expect(isSaddleStitchPageCountCompliant(304)).toBe(true);
    expect(isSaddleStitchPageCountCompliant(303)).toBe(false);
  });
});
