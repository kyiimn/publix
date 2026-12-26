import { ErrorCode, HttpError } from "@publix/core";
import { describe, expect, it } from "vitest";
import type { OutputPresetResponse } from "../resource/resource.response.js";
import {
  assertPresetFieldConflicts,
  findUnsupportedPresetFields,
  resolveOutputPresetOptions,
} from "./preset-resolution.js";
import {
  createDocumentExportSchema,
  exportPdfOptionsSchema,
} from "./output-job.schema.js";

const makePreset = (
  overrides: Partial<OutputPresetResponse> = {},
): OutputPresetResponse => ({
  uid: "11111111-1111-4111-8111-111111111111",
  companyUid: "22222222-2222-4222-8222-222222222222",
  name: "기본 프리셋",
  enablePdf: false,
  enablePressPdf: true,
  enableTiff: false,
  enableCropMarks: false,
  enableBleedMarks: false,
  pdfTarget: null,
  pressPdfTarget: { type: "LOCAL", filename: "press.pdf", ftp_port: 21 },
  tiffTarget: null,
  pdfStandard: "NONE",
  pdfx4OutputIntent: null,
  spotColorPolicy: "convert-to-process",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  ...overrides,
});

describe("resolveOutputPresetOptions", () => {
  it("maps both crop and bleed marks from the preset", () => {
    const preset = makePreset({ enableCropMarks: true, enableBleedMarks: true });
    expect(resolveOutputPresetOptions(preset)).toEqual({
      printMarks: { cropMarks: true, bleedMarks: true },
      resolvedFromPresetUid: preset.uid,
    });
  });

  it("maps a single mark and omits disabled marks", () => {
    const preset = makePreset({ enableCropMarks: true, enableBleedMarks: false });
    expect(resolveOutputPresetOptions(preset)).toEqual({
      printMarks: { cropMarks: true },
      resolvedFromPresetUid: preset.uid,
    });
  });

  it("omits printMarks when both preset mark flags are false", () => {
    const preset = makePreset({ enableCropMarks: false, enableBleedMarks: false });
    const resolved = resolveOutputPresetOptions(preset);
    expect(resolved).toEqual({ resolvedFromPresetUid: preset.uid });
    expect("printMarks" in resolved).toBe(false);
  });

  it("prefers explicit request printMarks over preset marks", () => {
    const preset = makePreset({ enableCropMarks: true, enableBleedMarks: true });
    const resolved = resolveOutputPresetOptions(preset, {
      printMarks: { cropMarks: false, bleedMarks: true },
      outputMode: "spreads",
    });
    expect(resolved).toEqual({
      printMarks: { cropMarks: false, bleedMarks: true },
      outputMode: "spreads",
      resolvedFromPresetUid: preset.uid,
    });
  });

  it("inherits PDF/X-4 default options from a PDFX4 preset", () => {
    const preset = makePreset({
      pdfStandard: "PDFX4",
      pdfx4OutputIntent: "fogra39",
      spotColorPolicy: "preserve",
    });
    const resolved = resolveOutputPresetOptions(preset, { outputMode: "pages" });
    expect(resolved).toEqual({
      outputMode: "pages",
      pdfx4: { outputIntent: "fogra39", spotColorPolicy: "preserve" },
      resolvedFromPresetUid: preset.uid,
    });
  });

  it("prefers explicit request pdfx4 over the preset default and keeps partial options", () => {
    const preset = makePreset({
      pdfStandard: "PDFX4",
      pdfx4OutputIntent: "fogra39",
      spotColorPolicy: "preserve",
    });
    const resolved = resolveOutputPresetOptions(preset, {
      pdfx4: { outputIntent: "japan-color-2001-coated" },
      documentUids: ["44444444-4444-4444-8444-444444444444"],
    });
    expect(resolved.pdfx4).toEqual({
      outputIntent: "japan-color-2001-coated",
      spotColorPolicy: "preserve",
    });
    expect(resolved.documentUids).toEqual(["44444444-4444-4444-8444-444444444444"]);
    expect(resolved.resolvedFromPresetUid).toBe(preset.uid);

    const explicitPolicy = resolveOutputPresetOptions(preset, {
      pdfx4: { outputIntent: "fogra39", spotColorPolicy: "convert-to-process" },
    });
    expect(explicitPolicy.pdfx4).toEqual({
      outputIntent: "fogra39",
      spotColorPolicy: "convert-to-process",
    });
  });

  it("throws 422 PRESET_OPTION_CONFLICT for a PDFX4 preset with null or invalid output intent", () => {
    const nullIntent = makePreset({ pdfStandard: "PDFX4", pdfx4OutputIntent: null });
    expect(() => resolveOutputPresetOptions(nullIntent)).toThrow(HttpError);
    try {
      resolveOutputPresetOptions(nullIntent);
    } catch (error) {
      expect(error).toBeInstanceOf(HttpError);
      if (error instanceof HttpError) {
        expect(error.status).toBe(422);
        expect(error.code).toBe(ErrorCode.PRESET_OPTION_CONFLICT);
      }
    }

    const badIntent = makePreset({
      pdfStandard: "PDFX4",
      pdfx4OutputIntent: "unknown-preset",
    });
    try {
      resolveOutputPresetOptions(badIntent);
      expect.unreachable("expected HttpError");
    } catch (error) {
      expect(error).toBeInstanceOf(HttpError);
      if (error instanceof HttpError) {
        expect(error.status).toBe(422);
        expect(error.code).toBe(ErrorCode.PRESET_OPTION_CONFLICT);
      }
    }
  });

  it("keeps explicit pdfx4 without spotColorPolicy on a NONE preset", () => {
    const nonePreset = makePreset({
      pdfStandard: "NONE",
      pdfx4OutputIntent: null,
      spotColorPolicy: "preserve",
    });
    const resolved = resolveOutputPresetOptions(nonePreset, {
      pdfx4: { outputIntent: "fogra39" },
    });
    expect(resolved).toEqual({
      pdfx4: { outputIntent: "fogra39" },
      resolvedFromPresetUid: nonePreset.uid,
    });
    expect("spotColorPolicy" in (resolved.pdfx4 ?? {})).toBe(false);
  });

  it("passes outputMode through from the request only", () => {
    const preset = makePreset({ enableCropMarks: true });
    expect(resolveOutputPresetOptions(preset, { outputMode: "pages" })).toEqual({
      printMarks: { cropMarks: true },
      outputMode: "pages",
      resolvedFromPresetUid: preset.uid,
    });
  });

  it("allows explicit request pdfx4 override even when stored preset spotColorPolicy is corrupt", () => {
    const corrupt = makePreset({
      pdfStandard: "PDFX4",
      pdfx4OutputIntent: "fogra39",
      spotColorPolicy: "invalid-policy" as OutputPresetResponse["spotColorPolicy"],
    });
    expect(
      resolveOutputPresetOptions(corrupt, {
        pdfx4: { outputIntent: "japan-color-2001-coated", spotColorPolicy: "convert-to-process" },
      }),
    ).toEqual({
      pdfx4: { outputIntent: "japan-color-2001-coated", spotColorPolicy: "convert-to-process" },
      resolvedFromPresetUid: corrupt.uid,
    });
    expect(() => resolveOutputPresetOptions(corrupt)).toThrow(HttpError);
  });

  it("throws 422 PRESET_OPTION_CONFLICT when inheriting PDFX4 from preset with enablePressPdf=false or enableTiff=true", () => {
    const pressDisabled = makePreset({
      enablePressPdf: false,
      enableTiff: false,
      pdfStandard: "PDFX4",
      pdfx4OutputIntent: "fogra39",
    });
    try {
      resolveOutputPresetOptions(pressDisabled);
      expect.unreachable("expected HttpError");
    } catch (error) {
      expect(error).toBeInstanceOf(HttpError);
      if (error instanceof HttpError) {
        expect(error.status).toBe(422);
        expect(error.code).toBe(ErrorCode.PRESET_OPTION_CONFLICT);
      }
    }

    const withTiff = makePreset({
      enablePressPdf: true,
      enableTiff: true,
      pdfStandard: "PDFX4",
      pdfx4OutputIntent: "fogra39",
    });
    try {
      resolveOutputPresetOptions(withTiff);
      expect.unreachable("expected HttpError");
    } catch (error) {
      expect(error).toBeInstanceOf(HttpError);
      if (error instanceof HttpError) {
        expect(error.status).toBe(422);
        expect(error.code).toBe(ErrorCode.PRESET_OPTION_CONFLICT);
      }
    }
  });
});

describe("findUnsupportedPresetFields", () => {
  it("returns an empty list for a supported press preset", () => {
    expect(findUnsupportedPresetFields(makePreset())).toEqual([]);
  });

  it("lists enableTiff and enablePdf when active", () => {
    expect(
      findUnsupportedPresetFields(
        makePreset({ enableTiff: true, enablePdf: true }),
      ),
    ).toEqual(["enableTiff", "enablePdf"]);
  });

  it("lists ftpDelivery when any target uses FTP", () => {
    const preset = makePreset({
      pdfTarget: { type: "FTP", filename: "a.pdf", ftp_port: 21 },
      pressPdfTarget: null,
    });
    expect(findUnsupportedPresetFields(preset)).toEqual(["ftpDelivery"]);
  });

  it("does not duplicate ftpDelivery when multiple targets use FTP", () => {
    const ftpTarget = { type: "FTP" as const, filename: "a.pdf", ftp_port: 21 };
    const preset = makePreset({
      pdfTarget: ftpTarget,
      pressPdfTarget: ftpTarget,
      tiffTarget: ftpTarget,
    });
    expect(findUnsupportedPresetFields(preset)).toEqual(["ftpDelivery"]);
  });
});

describe("assertPresetFieldConflicts", () => {
  it("throws PRESET_OPTION_CONFLICT when press PDF and TIFF are both enabled", () => {
    let caught: unknown;
    try {
      assertPresetFieldConflicts(
        makePreset({ enablePressPdf: true, enableTiff: true }),
      );
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(HttpError);
    if (caught instanceof HttpError) {
      expect(caught.status).toBe(422);
      expect(caught.code).toBe(ErrorCode.PRESET_OPTION_CONFLICT);
    }
  });

  it("does not throw when only one of press PDF / TIFF is enabled", () => {
    expect(() =>
      assertPresetFieldConflicts(makePreset({ enablePressPdf: true, enableTiff: false })),
    ).not.toThrow();
    expect(() =>
      assertPresetFieldConflicts(makePreset({ enablePressPdf: false, enableTiff: true })),
    ).not.toThrow();
  });
});

describe("exportPdfOptionsSchema", () => {
  it("validates pdfx4 schema strictly", () => {
    expect(exportPdfOptionsSchema.parse({
      pdfx4: { outputIntent: "fogra39", spotColorPolicy: "preserve" },
    }).pdfx4).toEqual({ outputIntent: "fogra39", spotColorPolicy: "preserve" });
    expect(exportPdfOptionsSchema.safeParse({ pdfx4: { outputIntent: "unknown" } }).success).toBe(false);
    expect(exportPdfOptionsSchema.safeParse({ pdfx4: { outputIntent: "fogra39", extra: true } }).success).toBe(false);
  });

  it("accepts resolvedFromPresetUid and rejects unknown keys", () => {
    const uid = "33333333-3333-4333-8333-333333333333";
    expect(
      exportPdfOptionsSchema.parse({
        printMarks: { cropMarks: true },
        resolvedFromPresetUid: uid,
      }),
    ).toEqual({ printMarks: { cropMarks: true }, resolvedFromPresetUid: uid });
    expect(
      exportPdfOptionsSchema.safeParse({ unknownKey: true }).success,
    ).toBe(false);
  });

  it("round-trips resolved options through the strict schema", () => {
    const preset = makePreset({ enableCropMarks: true });
    const resolved = resolveOutputPresetOptions(preset);
    const parsed = exportPdfOptionsSchema.parse(resolved);
    expect(parsed).toEqual(resolved);

    const pdfxPreset = makePreset({ pdfStandard: "PDFX4", pdfx4OutputIntent: "fogra39" });
    const pdfxResolved = resolveOutputPresetOptions(pdfxPreset);
    expect(exportPdfOptionsSchema.parse(pdfxResolved)).toEqual(pdfxResolved);
  });

  it("createDocumentExportSchema rejects forged resolvedFromPresetUid and documentUids", () => {
    const uid = "33333333-3333-4333-8333-333333333333";
    expect(
      createDocumentExportSchema.safeParse({
        options: { printMarks: { cropMarks: true }, outputMode: "pages" },
      }).success,
    ).toBe(true);
    expect(
      createDocumentExportSchema.safeParse({
        options: { resolvedFromPresetUid: uid },
      }).success,
    ).toBe(false);
    expect(
      createDocumentExportSchema.safeParse({
        options: { documentUids: [uid] },
      }).success,
    ).toBe(false);
  });
});
