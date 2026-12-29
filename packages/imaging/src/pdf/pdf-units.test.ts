import { describe, expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import { emitFillColorOps, emitStrokeColorOps, toPdfTargetColor } from "./pdf-units.js";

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

describe("emitFillColorOps / emitStrokeColorOps unprofiled fallback default (WU-12-08)", () => {
  const black = { c: 0, m: 0, y: 0, k: 255 };
  const color = { kind: "cmyk" as const, cmyk: black };

  it("rejects Gray/RGB by default for fill and stroke", async () => {
    const page = (await PDFDocument.create()).addPage([100, 100]);
    expect(() =>
      emitFillColorOps(page, color, undefined, { targetColorSpace: "Gray" }),
    ).toThrow(/not allowed for PDF\/X/);
    expect(() =>
      emitStrokeColorOps(page, color, undefined, { targetColorSpace: "RGB" }),
    ).toThrow(/not allowed for PDF\/X/);
  });

  it("keeps CMYK emission available and allows explicit non-PDF/X opt-in", async () => {
    const page = (await PDFDocument.create()).addPage([100, 100]);
    expect(emitFillColorOps(page, color, undefined, { targetColorSpace: "CMYK" })).not.toBeNull();
    expect(emitStrokeColorOps(page, color, undefined, { targetColorSpace: "CMYK" })).not.toBeNull();
    expect(emitFillColorOps(page, color, undefined, { targetColorSpace: "Gray", allowUnprofiledFallback: true })).not.toBeNull();
    expect(emitStrokeColorOps(page, color, undefined, { targetColorSpace: "RGB", allowUnprofiledFallback: true })).not.toBeNull();
  });
});
