import { describe, expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import { emitFillColorOps, emitStrokeColorOps, toPdfCmyk, toPdfTargetColor } from "./pdf-units.js";
import { createPdfColorSpaceRegistry } from "./spot-color-space.js";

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

  it("throws RangeError on non-finite CMYK, clamps out-of-range finite values, and quantizes tiny tints (WU-P19-06)", async () => {
    expect(() => toPdfCmyk({ c: Number.NaN, m: 0, y: 0, k: 0 })).toThrow(RangeError);
    expect(() => toPdfTargetColor({ c: 0, m: Number.POSITIVE_INFINITY, y: 0, k: 0 }, "CMYK")).toThrow(RangeError);
    const clamped = toPdfCmyk({ c: 300, m: -10, y: 0, k: 255 });
    expect(clamped).toEqual(toPdfCmyk({ c: 255, m: 0, y: 0, k: 255 }));

    const page = (await PDFDocument.create()).addPage([100, 100]);
    const registry = createPdfColorSpaceRegistry(page);
    const ops = emitFillColorOps(
      page,
      {
        kind: "separation",
        spotName: "SpotTiny",
        tint: 1e-10,
        alternate: { model: "cmyk", cmyk: { c: 0, m: 255, y: 255, k: 0 } },
      },
      registry,
    );
    expect(ops).not.toBeNull();
    const serialized = (ops ?? []).map((op) => op.toString()).join(" ");
    expect(serialized).toContain("0 scn");
  });
});
