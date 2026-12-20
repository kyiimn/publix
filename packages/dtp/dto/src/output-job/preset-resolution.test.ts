import { ErrorCode, HttpError } from "@publix/core";
import { describe, expect, it } from "vitest";
import type { OutputPresetResponse } from "../resource/resource.response.js";
import {
  assertPresetFieldConflicts,
  findUnsupportedPresetFields,
  resolveOutputPresetOptions,
} from "./preset-resolution.js";
import { exportPdfOptionsSchema } from "./output-job.schema.js";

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

  it("passes outputMode through from the request only", () => {
    const preset = makePreset({ enableCropMarks: true });
    expect(resolveOutputPresetOptions(preset, { outputMode: "pages" })).toEqual({
      printMarks: { cropMarks: true },
      outputMode: "pages",
      resolvedFromPresetUid: preset.uid,
    });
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
  });
});
