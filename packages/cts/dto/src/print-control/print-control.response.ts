import type { PageStatusValue } from "../page-layout/page-layout.schema.js";

export const PRINT_STATUS_VALUES = [
  "INIT",
  "PRESS_PDF_GEN",
  "PDF",
  "PDF_GEN",
  "TIFF",
  "TIFF_GEN",
  "COMPLETE",
  "ERROR",
] as const;
export type PrintStatusValue = (typeof PRINT_STATUS_VALUES)[number];

export const PRINT_STATUS_LABELS: Record<PrintStatusValue, string> = {
  INIT: "대기",
  PRESS_PDF_GEN: "인쇄PDF 생성",
  PDF: "PDF 대기",
  PDF_GEN: "PDF 생성",
  TIFF: "TIFF 대기",
  TIFF_GEN: "TIFF 생성",
  COMPLETE: "완료",
  ERROR: "오류",
};

export type PrintControlRow = {
  uid: string; // pageLayoutUid (used as row identifier)
  pagePlanUid: string;
  publishUid: string;
  mediaUid: string;
  pubDate: string;
  editionUid: string; // input editionUid
  sectionUid: string;
  sectionName: string;
  regionUid: string;
  regionName: string;
  pageName: string;
  page: number;
  sectionPage: number;
  colorType: "CMYK" | "GRAY" | "RGB";
  workerUserUid: string | null;
  workerUserName: string | null;
  adInfoUid: string | null;
  adInfoName: string | null;
  adRegionUid: string | null;
  adRegionName: string | null;
  pageHeaderName: string | null;
  pageLayoutUid: string | null;
  pageEditionUid: string | null;
  pageStatus: PageStatusValue | null;
  pagePressedCount: number | null;
  pagePressedAt: string | null; // ISO 8601 or null
  pageCreatedAt: string | null; // ISO 8601 or null
  pageUpdatedAt: string | null; // ISO 8601 or null
  pageLayoutAdUid: string | null;
  adEditionUid: string | null;
  adStatus: PageStatusValue | null;
  adPressedCount: number | null;
  adPressedAt: string | null; // ISO 8601 or null
  adCreatedAt: string | null; // ISO 8601 or null
  adUpdatedAt: string | null; // ISO 8601 or null
  adAt: string | null; // placeholder — always null in this iteration
  pdfAt: string | null; // placeholder — always null in this iteration
  psAt: string | null; // placeholder — always null in this iteration
  sent: boolean | null; // placeholder — always null in this iteration
  printable: boolean; // true when page (and ad, if present) are both in PRESS status
  outputInfoUid: string | null; // assigned output target uid
  outputInfoName: string | null; // assigned output target name
  printControlVersion: number | null; // PrintControl version (null if no PrintControl row)
  printStatus: PrintStatusValue | null; // PrintControl status (null if no PrintControl row)
  highlight: boolean; // true when output is up-to-date (PrintControl.updatedAt >= page/ad pressedAt)
};

export type PrintControlListResponse = {
  items: PrintControlRow[];
};