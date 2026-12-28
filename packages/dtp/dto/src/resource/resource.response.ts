import type { PdfOutputIntentPresetId, PdfStandard, SpotColorPolicySetting } from "@publix/dto";
import type { DtpPdfx1aVersion, OutputTarget } from "./resource.schema.js";

export type FontResponse = {
  uid: string;
  companyUid: string;
  titleUid: string | null;
  name: string;
  description: string | null;
  fileName: string;
  fileSize: number;
  extension: string;
  sort: number;
  isUse: boolean;
  createdAt: string;
  updatedAt: string;
};

export type ColorResponse = {
  uid: string;
  companyUid: string;
  name: string;
  description: string | null;
  c: number;
  m: number;
  y: number;
  k: number;
  sort: number;
  isUse: boolean;
  createdAt: string;
  updatedAt: string;
};

export type UnitResponse = {
  uid: string;
  companyUid: string;
  fontSize: string;
  lineGap: string;
  letterSpacing: string;
};

export type OutputPresetResponse = {
  uid: string;
  companyUid: string;
  name: string;
  enablePdf: boolean;
  enablePressPdf: boolean;
  enableTiff: boolean;
  enableCropMarks: boolean;
  enableBleedMarks: boolean;
  pdfTarget: OutputTarget | null;
  pressPdfTarget: OutputTarget | null;
  tiffTarget: OutputTarget | null;
  pdfStandard: PdfStandard;
  /** Validated preset ID, or raw legacy DB value preserved for UI warning display. */
  pdfx4OutputIntent: PdfOutputIntentPresetId | (string & {}) | null;
  spotColorPolicy: SpotColorPolicySetting;
  /** PDF/X-1a edition (`'2001'` or `'2003'`), or `null` to use the default (`'2001'`). */
  pdfx1aVersion: DtpPdfx1aVersion | null;
  /** PDF/X-1a flatten resolution (DPI), or `null` to use the default (300). */
  pdfx1aFlattenDpi: number | null;
  /** PDF/X-1a flatten quality (0~100), or `null` to use the default (100). */
  pdfx1aFlattenQuality: number | null;
  createdAt: string;
  updatedAt: string;
};

export type EffectiveFontResponse = {
  uid: string;
  name: string;
  fileName: string;
  extension: string;
  fileSize: number;
  sort: number;
};

export type EffectiveColorResponse = {
  name: string;
  c: number;
  m: number;
  y: number;
  k: number;
};

/** Response for GET /resources?titleUid= (editor bootstrap). */
export type ResourceBundleResponse = {
  fonts: EffectiveFontResponse[];
  colors: EffectiveColorResponse[];
  units: UnitResponse | null;
  outputPresets: OutputPresetResponse[];
};
