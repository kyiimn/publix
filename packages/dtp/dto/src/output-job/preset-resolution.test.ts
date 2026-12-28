import { ErrorCode, HttpError } from "@publix/core";
import {
  PDFX1A_FLATTEN_DPI_RANGE_MESSAGE,
  PDFX1A_FLATTEN_QUALITY_RANGE_MESSAGE,
} from "@publix/dto";
import { describe, expect, it } from "vitest";
import type { OutputPresetResponse } from "../resource/resource.response.js";
import {
  DTP_PDFX1A_VERSION_INVALID_MESSAGE,
  type DtpPdfx1aVersion,
} from "../resource/resource.schema.js";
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
  pdfx1aVersion: null,
  pdfx1aFlattenDpi: null,
  pdfx1aFlattenQuality: null,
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

  it("shallow-merges explicit request printMarks over enabled preset marks", () => {
    const preset = makePreset({ enableCropMarks: true, enableBleedMarks: true });
    const partialOverride = resolveOutputPresetOptions(preset, {
      printMarks: { cropMarks: false },
    });
    expect(partialOverride.printMarks).toEqual({
      cropMarks: false,
      bleedMarks: true,
    });
    const registrationOnly = resolveOutputPresetOptions(preset, {
      printMarks: { useRegistrationMarks: true },
    });
    expect(registrationOnly.printMarks).toEqual({
      cropMarks: true,
      bleedMarks: true,
      useRegistrationMarks: true,
    });
  });

  it("omits undefined request printMarks fields and omits all-false merged marks", () => {
    const presetCropOnly = makePreset({ enableCropMarks: true, enableBleedMarks: false });
    const disabled = resolveOutputPresetOptions(presetCropOnly, {
      printMarks: { cropMarks: false },
    });
    expect("printMarks" in disabled).toBe(false);
    expect(disabled.printMarks).toBeUndefined();

    const presetBoth = makePreset({ enableCropMarks: true, enableBleedMarks: true });
    const undefinedRequest = resolveOutputPresetOptions(presetBoth, {
      printMarks: { cropMarks: undefined } as unknown as {
        cropMarks?: boolean;
      },
    });
    expect(undefinedRequest.printMarks).toEqual({
      cropMarks: true,
      bleedMarks: true,
    });

    const partialFalse = resolveOutputPresetOptions(presetBoth, {
      printMarks: { cropMarks: false },
    });
    expect(partialFalse.printMarks).toEqual({
      cropMarks: false,
      bleedMarks: true,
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

  it("inherits PDF/X-1a default options from a PDFX1A preset including flatten fields", () => {
    const preset = makePreset({
      pdfStandard: "PDFX1A",
      pdfx4OutputIntent: "fogra39",
      spotColorPolicy: "preserve",
      pdfx1aFlattenDpi: 150,
      pdfx1aFlattenQuality: 90,
    });
    const resolved = resolveOutputPresetOptions(preset, { outputMode: "pages" });
    expect(resolved).toEqual({
      outputMode: "pages",
      pdfx1a: {
        outputIntent: "fogra39",
        spotColorPolicy: "preserve",
        flattenDpi: 150,
        flattenQuality: 90,
      },
      resolvedFromPresetUid: preset.uid,
    });
  });

  it("prefers explicit request pdfx1a over preset defaults and inherits omitted flatten fields", () => {
    const preset = makePreset({
      pdfStandard: "PDFX1A",
      pdfx4OutputIntent: "fogra39",
      spotColorPolicy: "preserve",
      pdfx1aFlattenDpi: 150,
      pdfx1aFlattenQuality: 90,
    });
    const resolved = resolveOutputPresetOptions(preset, {
      pdfx1a: { outputIntent: "japan-color-2001-coated", flattenDpi: 600 },
    });
    expect(resolved.pdfx1a).toEqual({
      outputIntent: "japan-color-2001-coated",
      spotColorPolicy: "preserve",
      flattenDpi: 600,
      flattenQuality: 90,
    });
  });

  it("X1A-F02: preserves assumeSrgbForUntaggedRgb and rejectLegacyAi from request pdfx1a", () => {
    const preset = makePreset({ pdfStandard: "NONE" });
    const resolved = resolveOutputPresetOptions(preset, {
      pdfx1a: {
        outputIntent: "fogra39",
        assumeSrgbForUntaggedRgb: false,
        rejectLegacyAi: true,
      },
    });
    expect(resolved.pdfx1a).toEqual({
      outputIntent: "fogra39",
      assumeSrgbForUntaggedRgb: false,
      rejectLegacyAi: true,
    });
    expect("assumeSrgbForUntaggedRgb" in (resolved.pdfx1a ?? {})).toBe(true);
    expect("rejectLegacyAi" in (resolved.pdfx1a ?? {})).toBe(true);
  });

  it("keeps flatten fields omitted when a PDFX1A preset stores null and request omits them", () => {
    const preset = makePreset({
      pdfStandard: "PDFX1A",
      pdfx4OutputIntent: "fogra39",
      spotColorPolicy: "preserve",
      pdfx1aFlattenDpi: null,
      pdfx1aFlattenQuality: null,
    });
    const resolved = resolveOutputPresetOptions(preset, {
      pdfx1a: { outputIntent: "japan-color-2001-coated" },
    });
    expect(resolved.pdfx1a).toEqual({
      outputIntent: "japan-color-2001-coated",
      spotColorPolicy: "preserve",
    });
    expect("flattenDpi" in (resolved.pdfx1a ?? {})).toBe(false);
    expect("flattenQuality" in (resolved.pdfx1a ?? {})).toBe(false);
  });

  it("throws 422 PRESET_OPTION_CONFLICT when partial pdfx1a inherits out-of-range stored flatten values", () => {
    const badDpiPreset = makePreset({
      pdfStandard: "PDFX1A",
      pdfx4OutputIntent: "fogra39",
      pdfx1aFlattenDpi: 71,
      pdfx1aFlattenQuality: 90,
    });
    try {
      resolveOutputPresetOptions(badDpiPreset, {
        pdfx1a: { outputIntent: "fogra39" },
      });
      expect.unreachable("expected HttpError");
    } catch (error) {
      expect(error).toBeInstanceOf(HttpError);
      if (error instanceof HttpError) {
        expect(error.status).toBe(422);
        expect(error.code).toBe(ErrorCode.PRESET_OPTION_CONFLICT);
        expect(error.message).toBe(PDFX1A_FLATTEN_DPI_RANGE_MESSAGE);
      }
    }

    const badQualityPreset = makePreset({
      pdfStandard: "PDFX1A",
      pdfx4OutputIntent: "fogra39",
      pdfx1aFlattenDpi: 300,
      pdfx1aFlattenQuality: 101,
    });
    try {
      resolveOutputPresetOptions(badQualityPreset, {
        pdfx1a: { outputIntent: "fogra39" },
      });
      expect.unreachable("expected HttpError");
    } catch (error) {
      expect(error).toBeInstanceOf(HttpError);
      if (error instanceof HttpError) {
        expect(error.status).toBe(422);
        expect(error.code).toBe(ErrorCode.PRESET_OPTION_CONFLICT);
        expect(error.message).toBe(PDFX1A_FLATTEN_QUALITY_RANGE_MESSAGE);
      }
    }
  });

  it("keeps explicit pdfx1a without spotColorPolicy or flatten on a NONE preset", () => {
    const nonePreset = makePreset({
      pdfStandard: "NONE",
      pdfx4OutputIntent: null,
      spotColorPolicy: "preserve",
    });
    const resolved = resolveOutputPresetOptions(nonePreset, {
      pdfx1a: { outputIntent: "fogra39" },
    });
    expect(resolved).toEqual({
      pdfx1a: { outputIntent: "fogra39" },
      resolvedFromPresetUid: nonePreset.uid,
    });
    expect("spotColorPolicy" in (resolved.pdfx1a ?? {})).toBe(false);
    expect("flattenDpi" in (resolved.pdfx1a ?? {})).toBe(false);
  });

  it("inherits pdfx1a.version from a PDFX1A preset and lets an explicit request version override it", () => {
    const preset = makePreset({
      pdfStandard: "PDFX1A",
      pdfx4OutputIntent: "fogra39",
      spotColorPolicy: "preserve",
      pdfx1aVersion: "2003",
    });
    const inherited = resolveOutputPresetOptions(preset);
    expect(inherited.pdfx1a?.version).toBe("2003");

    const override = resolveOutputPresetOptions(preset, {
      pdfx1a: { outputIntent: "fogra39", version: "2001" },
    });
    expect(override.pdfx1a?.version).toBe("2001");

    const partial = resolveOutputPresetOptions(preset, {
      pdfx1a: { outputIntent: "fogra39" },
    });
    expect(partial.pdfx1a).toEqual({
      outputIntent: "fogra39",
      version: "2003",
      spotColorPolicy: "preserve",
    });
  });

  it("omits pdfx1a.version when a PDFX1A preset stores null and the request omits it", () => {
    const preset = makePreset({
      pdfStandard: "PDFX1A",
      pdfx4OutputIntent: "fogra39",
      spotColorPolicy: "preserve",
      pdfx1aVersion: null,
    });
    const inherited = resolveOutputPresetOptions(preset);
    expect("version" in (inherited.pdfx1a ?? {})).toBe(false);

    const partial = resolveOutputPresetOptions(preset, {
      pdfx1a: { outputIntent: "japan-color-2001-coated" },
    });
    expect(partial.pdfx1a).toEqual({
      outputIntent: "japan-color-2001-coated",
      spotColorPolicy: "preserve",
    });
    expect("version" in (partial.pdfx1a ?? {})).toBe(false);
  });

  it("does not inherit pdfx1aVersion from NONE or PDFX4 presets for an explicit pdfx1a request", () => {
    for (const standard of ["NONE", "PDFX4"] as const) {
      const preset = makePreset({
        pdfStandard: standard,
        pdfx4OutputIntent: standard === "PDFX4" ? "fogra39" : null,
        pdfx1aVersion: "2003",
      });
      const resolved = resolveOutputPresetOptions(preset, {
        pdfx1a: { outputIntent: "fogra39" },
      });
      expect(resolved.pdfx1a).toEqual({ outputIntent: "fogra39" });
      expect("version" in (resolved.pdfx1a ?? {})).toBe(false);
    }
  });

  it("throws 422 PRESET_OPTION_CONFLICT when inheriting a corrupt pdfx1aVersion", () => {
    const corrupt = makePreset({
      pdfStandard: "PDFX1A",
      pdfx4OutputIntent: "fogra39",
      spotColorPolicy: "preserve",
      pdfx1aVersion: "2005" as unknown as DtpPdfx1aVersion,
    });
    for (const options of [
      undefined,
      { pdfx1a: { outputIntent: "fogra39" } },
    ] as const) {
      try {
        resolveOutputPresetOptions(
          corrupt,
          options as Parameters<typeof resolveOutputPresetOptions>[1],
        );
        expect.unreachable("expected HttpError");
      } catch (error) {
        expect(error).toBeInstanceOf(HttpError);
        if (error instanceof HttpError) {
          expect(error.status).toBe(422);
          expect(error.code).toBe(ErrorCode.PRESET_OPTION_CONFLICT);
          expect(error.message).toBe(DTP_PDFX1A_VERSION_INVALID_MESSAGE);
        }
      }
    }

    const overridden = resolveOutputPresetOptions(corrupt, {
      pdfx1a: { outputIntent: "fogra39", version: "2001" },
    });
    expect(overridden.pdfx1a?.version).toBe("2001");
  });

  it("X1A-F03: rejects Gray/RGB OutputIntent presets for PDFX1A preset resolution", () => {
    for (const nonCmykIntent of ["wan-ifra-newspaper26v5-gray", "srgb-iec61966-2-1"]) {
      const preset = makePreset({
        pdfStandard: "PDFX1A",
        pdfx4OutputIntent: nonCmykIntent,
      });
      try {
        resolveOutputPresetOptions(preset);
        expect.unreachable("expected HttpError");
      } catch (error) {
        expect(error).toBeInstanceOf(HttpError);
        if (error instanceof HttpError) {
          expect(error.status).toBe(422);
          expect(error.code).toBe(ErrorCode.PRESET_OPTION_CONFLICT);
          expect(error.message).toBe("PDF/X-1a:2001 프리셋에 알려진 ICC 프로파일이 없습니다.");
        }
      }
    }
  });

  it("throws 422 PRESET_OPTION_CONFLICT for a PDFX1A preset with null or invalid output intent", () => {
    const nullIntent = makePreset({ pdfStandard: "PDFX1A", pdfx4OutputIntent: null });
    try {
      resolveOutputPresetOptions(nullIntent);
      expect.unreachable("expected HttpError");
    } catch (error) {
      expect(error).toBeInstanceOf(HttpError);
      if (error instanceof HttpError) {
        expect(error.status).toBe(422);
        expect(error.code).toBe(ErrorCode.PRESET_OPTION_CONFLICT);
        expect(error.message).toBe("PDF/X-1a:2001 프리셋에 알려진 ICC 프로파일이 없습니다.");
      }
    }

    const badIntent = makePreset({
      pdfStandard: "PDFX1A",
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
        expect(error.message).toBe("PDF/X-1a:2001 프리셋에 알려진 ICC 프로파일이 없습니다.");
      }
    }
  });

  it("rejects supplying both pdfx4 and pdfx1a in the request", () => {
    const preset = makePreset({ pdfStandard: "NONE" });
    try {
      resolveOutputPresetOptions(preset, {
        pdfx4: { outputIntent: "fogra39" },
        pdfx1a: { outputIntent: "fogra39" },
      });
      expect.unreachable("expected HttpError");
    } catch (error) {
      expect(error).toBeInstanceOf(HttpError);
      if (error instanceof HttpError) {
        expect(error.status).toBe(422);
        expect(error.code).toBe(ErrorCode.PRESET_OPTION_CONFLICT);
      }
    }
  });

  it("lets an explicit pdfx4 request win over a PDFX1A preset", () => {
    const preset = makePreset({
      pdfStandard: "PDFX1A",
      pdfx4OutputIntent: "fogra39",
      spotColorPolicy: "preserve",
      pdfx1aFlattenDpi: 150,
    });
    const resolved = resolveOutputPresetOptions(preset, {
      pdfx4: { outputIntent: "japan-color-2001-coated" },
    });
    expect(resolved.pdfx4).toEqual({ outputIntent: "japan-color-2001-coated" });
    expect(resolved.pdfx1a).toBeUndefined();
  });

  it("lets an explicit pdfx1a request win over a PDFX4 preset and ignores corrupt X-4 preset fields", () => {
    const preset = makePreset({
      pdfStandard: "PDFX4",
      pdfx4OutputIntent: null,
      spotColorPolicy: "invalid-policy" as OutputPresetResponse["spotColorPolicy"],
    });
    const resolved = resolveOutputPresetOptions(preset, {
      pdfx1a: { outputIntent: "japan-color-2001-coated" },
    });
    expect(resolved).toEqual({
      pdfx1a: { outputIntent: "japan-color-2001-coated" },
      resolvedFromPresetUid: preset.uid,
    });
    expect(resolved.pdfx4).toBeUndefined();
    expect("spotColorPolicy" in (resolved.pdfx1a ?? {})).toBe(false);
  });

  it("allows explicit pdfx4 request on a PDFX1A preset with corrupt spotColorPolicy", () => {
    const corrupt = makePreset({
      pdfStandard: "PDFX1A",
      pdfx4OutputIntent: null,
      spotColorPolicy: "invalid-policy" as OutputPresetResponse["spotColorPolicy"],
    });
    const resolved = resolveOutputPresetOptions(corrupt, {
      pdfx4: { outputIntent: "fogra39" },
    });
    expect(resolved).toEqual({
      pdfx4: { outputIntent: "fogra39" },
      resolvedFromPresetUid: corrupt.uid,
    });
    expect(resolved.pdfx1a).toBeUndefined();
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

  it("validates pdfx1a schema strictly and rejects pdfx4 + pdfx1a together", () => {
    expect(exportPdfOptionsSchema.parse({
      pdfx1a: { outputIntent: "fogra39", spotColorPolicy: "preserve", flattenDpi: 600, flattenQuality: 90 },
    }).pdfx1a).toEqual({ outputIntent: "fogra39", spotColorPolicy: "preserve", flattenDpi: 600, flattenQuality: 90 });
    expect(exportPdfOptionsSchema.safeParse({ pdfx1a: { outputIntent: "unknown" } }).success).toBe(false);
    expect(exportPdfOptionsSchema.safeParse({ pdfx1a: { outputIntent: "wan-ifra-newspaper26v5-gray" } }).success).toBe(false);
    expect(exportPdfOptionsSchema.safeParse({ pdfx1a: { outputIntent: "srgb-iec61966-2-1" } }).success).toBe(false);
    expect(exportPdfOptionsSchema.safeParse({ pdfx1a: { outputIntent: "fogra39", extra: true } }).success).toBe(false);
    expect(exportPdfOptionsSchema.safeParse({ pdfx1a: { outputIntent: "fogra39", flattenDpi: 50 } }).success).toBe(false);
    expect(
      exportPdfOptionsSchema.safeParse({
        pdfx4: { outputIntent: "fogra39" },
        pdfx1a: { outputIntent: "fogra39" },
      }).success,
    ).toBe(false);
  });

  it("validates pdfx1a.version as 2001 or 2003", () => {
    expect(
      exportPdfOptionsSchema.parse({
        pdfx1a: { outputIntent: "fogra39", version: "2003" },
      }).pdfx1a,
    ).toEqual({ outputIntent: "fogra39", version: "2003" });
    expect(
      exportPdfOptionsSchema.safeParse({
        pdfx1a: { outputIntent: "fogra39", version: "2005" },
      }).success,
    ).toBe(false);
  });

  it("emits Korean range error messages for invalid flatten fields in exportPdfx1aSchema", () => {
    for (const invalidDpi of [Number.NaN, "300", 71, 2401, 300.5]) {
      const result = exportPdfOptionsSchema.safeParse({
        pdfx1a: { outputIntent: "fogra39", flattenDpi: invalidDpi },
      });
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.issues[0]?.message).toBe(PDFX1A_FLATTEN_DPI_RANGE_MESSAGE);
      }
    }
    for (const invalidQuality of [Number.NaN, "100", -1, 101, 50.5]) {
      const result = exportPdfOptionsSchema.safeParse({
        pdfx1a: { outputIntent: "fogra39", flattenQuality: invalidQuality },
      });
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.issues[0]?.message).toBe(PDFX1A_FLATTEN_QUALITY_RANGE_MESSAGE);
      }
    }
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

    const pdfx1aPreset = makePreset({
      pdfStandard: "PDFX1A",
      pdfx4OutputIntent: "fogra39",
      pdfx1aVersion: "2003",
      pdfx1aFlattenDpi: 300,
      pdfx1aFlattenQuality: 100,
    });
    const pdfx1aResolved = resolveOutputPresetOptions(pdfx1aPreset);
    expect(exportPdfOptionsSchema.parse(pdfx1aResolved)).toEqual(pdfx1aResolved);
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

describe('WP-16: export PDF/X artwork flags schema', () => {
  it('accepts assumeSrgbForUntaggedRgb and rejectLegacyAi in pdfx4 and pdfx1a', () => {
    expect(exportPdfOptionsSchema.safeParse({
      pdfx4: {
        outputIntent: 'fogra39',
        assumeSrgbForUntaggedRgb: false,
        rejectLegacyAi: true,
      },
    }).success).toBe(true);
    expect(exportPdfOptionsSchema.safeParse({
      pdfx1a: {
        outputIntent: 'fogra39',
        assumeSrgbForUntaggedRgb: true,
        rejectLegacyAi: false,
      },
    }).success).toBe(true);
    expect(exportPdfOptionsSchema.safeParse({
      pdfx4: { outputIntent: 'fogra39', rejectLegacyAi: 'yes' },
    }).success).toBe(false);
  });

  it('EX-15: accepts jpxPolicy/conformance/externalProfileRef and requires externalProfileRef for PDF/X-4p', () => {
    const externalProfileRef = {
      profileName: 'ISO Coated v2 (ECI)',
      profileCs: 'CMYK' as const,
      checkSumHex: 'a'.repeat(32),
      iccVersionHex: '02100000',
      urls: ['https://example.com/profile.icc'],
    };
    expect(exportPdfOptionsSchema.safeParse({
      pdfx4: {
        outputIntent: 'fogra39',
        jpxPolicy: 'preserve',
        conformance: 'PDF/X-4p',
        externalProfileRef,
      },
    }).success).toBe(true);
    expect(exportPdfOptionsSchema.safeParse({
      pdfx4: { outputIntent: 'fogra39', conformance: 'PDF/X-4p' },
    }).success).toBe(false);
    expect(exportPdfOptionsSchema.safeParse({
      pdfx4: { outputIntent: 'fogra39', jpxPolicy: 'invalid' },
    }).success).toBe(false);
    expect(exportPdfOptionsSchema.safeParse({
      pdfx4: {
        outputIntent: 'fogra39',
        externalProfileRef: { ...externalProfileRef, urls: ['ftp://example.com/a.icc'] },
      },
    }).success).toBe(false);

    const preset = makePreset({ pdfStandard: 'NONE' });
    const resolved = resolveOutputPresetOptions(preset, {
      pdfx4: {
        outputIntent: 'fogra39',
        jpxPolicy: 'preserve',
        conformance: 'PDF/X-4p',
        externalProfileRef,
      },
    });
    expect(resolved.pdfx4).toEqual({
      outputIntent: 'fogra39',
      jpxPolicy: 'preserve',
      conformance: 'PDF/X-4p',
      externalProfileRef,
    });
  });

  it('EX-F10: enforces ICC version major 1..4 and rejects externalProfileRef outside PDF/X-4p', () => {
    const externalProfileRef = {
      profileName: 'ISO Coated v2 (ECI)',
      profileCs: 'CMYK' as const,
      checkSumHex: 'a'.repeat(32),
      iccVersionHex: '02100000',
      urls: ['https://example.com/profile.icc'],
    };
    expect(exportPdfOptionsSchema.safeParse({
      pdfx4: {
        outputIntent: 'fogra39',
        conformance: 'PDF/X-4p',
        externalProfileRef: { ...externalProfileRef, iccVersionHex: '00100000' },
      },
    }).success).toBe(false);
    expect(exportPdfOptionsSchema.safeParse({
      pdfx4: {
        outputIntent: 'fogra39',
        conformance: 'PDF/X-4p',
        externalProfileRef: { ...externalProfileRef, iccVersionHex: '05000000' },
      },
    }).success).toBe(false);
    expect(exportPdfOptionsSchema.safeParse({
      pdfx4: {
        outputIntent: 'fogra39',
        conformance: 'PDF/X-4',
        externalProfileRef,
      },
    }).success).toBe(false);
    expect(exportPdfOptionsSchema.safeParse({
      pdfx4: {
        outputIntent: 'fogra39',
        externalProfileRef,
      },
    }).success).toBe(false);
    expect(exportPdfOptionsSchema.safeParse({
      pdfx4: {
        outputIntent: 'fogra39',
        conformance: 'PDF/X-4p',
        externalProfileRef: { ...externalProfileRef, iccVersionHex: '04100000' },
      },
    }).success).toBe(true);
    for (const invalidUrl of ['https://x', 'https://', 'https://example.com/a b.icc', 'ftp://example.com/a.icc']) {
      expect(exportPdfOptionsSchema.safeParse({
        pdfx4: {
          outputIntent: 'fogra39',
          conformance: 'PDF/X-4p',
          externalProfileRef: { ...externalProfileRef, urls: [invalidUrl] },
        },
      }).success).toBe(false);
    }
    for (const validUrl of ['https://example.com/profile.icc', 'http://localhost:3000/profile.icc']) {
      expect(exportPdfOptionsSchema.safeParse({
        pdfx4: {
          outputIntent: 'fogra39',
          conformance: 'PDF/X-4p',
          externalProfileRef: { ...externalProfileRef, urls: [validUrl] },
        },
      }).success).toBe(true);
    }
  });
});

describe('WU-XP-18: output-job registration marks and ink manager options', () => {
  it('accepts useRegistrationMarks and valid inkManager config', () => {
    const parsed = exportPdfOptionsSchema.parse({
      printMarks: { cropMarks: true, bleedMarks: false, useRegistrationMarks: true },
      inkManager: {
        allSpotsToProcess: false,
        useStandardLabValues: true,
        overprintBlack100: true,
        defaultOverprintMode: 1,
        inks: {
          SpotA: {
            convertToProcess: true,
            aliasTo: 'SpotB',
            printingOrder: 2,
            inkType: 'opaque',
            solidity: 0.8,
          },
        },
      },
    });
    expect(parsed).toEqual({
      printMarks: { cropMarks: true, bleedMarks: false, useRegistrationMarks: true },
      inkManager: {
        allSpotsToProcess: false,
        useStandardLabValues: true,
        overprintBlack100: true,
        defaultOverprintMode: 1,
        inks: {
          SpotA: {
            convertToProcess: true,
            aliasTo: 'SpotB',
            printingOrder: 2,
            inkType: 'opaque',
            solidity: 0.8,
          },
        },
      },
    });
  });

  it('rejects unknown keys and invalid printMark/inkManager fields', () => {
    const invalidInputs: unknown[] = [
      { printMarks: { useRegistrationMarks: 'yes' } },
      { printMarks: { unknownMark: true } },
      { inkManager: { unknown: true } },
      { inkManager: { inks: { SpotA: { unknownKey: true } } } },
      { inkManager: { inks: { SpotA: { solidity: 1.1 } } } },
      { inkManager: { inks: { SpotA: { solidity: -0.1 } } } },
      { inkManager: { inks: { SpotA: { inkType: 'glow' } } } },
      { inkManager: { inks: { SpotA: { aliasTo: '' } } } },
      { inkManager: { defaultOverprintMode: 2 } },
      { inkManager: { inks: { SpotA: { printingOrder: 1.5 } } } },
    ];
    for (const input of invalidInputs) {
      expect(exportPdfOptionsSchema.safeParse(input).success).toBe(false);
    }
  });

  it('preserves explicit printMarks.useRegistrationMarks and inkManager through preset resolution', () => {
    const preset = makePreset({ enableCropMarks: true });
    const inkManager = {
      allSpotsToProcess: true,
      inks: { SpotA: { aliasTo: 'SpotB', solidity: 0.75 } },
    };
    const resolved = resolveOutputPresetOptions(preset, {
      printMarks: { useRegistrationMarks: true, cropMarks: false },
      inkManager,
    });
    expect(resolved).toEqual({
      printMarks: { useRegistrationMarks: true, cropMarks: false },
      inkManager,
      resolvedFromPresetUid: preset.uid,
    });
    const created = createDocumentExportSchema.parse({
      options: {
        printMarks: { useRegistrationMarks: true },
        inkManager: { allSpotsToProcess: true },
      },
    });
    expect(created.options).toEqual({
      printMarks: { useRegistrationMarks: true },
      inkManager: { allSpotsToProcess: true },
    });
  });
});
