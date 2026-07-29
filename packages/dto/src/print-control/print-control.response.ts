import type { PageStatusValue } from "../page-layout/page-layout.schema.js";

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
  pageLayoutAdUid: string | null;
  adEditionUid: string | null;
  adStatus: PageStatusValue | null;
  adPressedCount: number | null;
  adPressedAt: string | null; // ISO 8601 or null
  adAt: string | null; // placeholder — always null in this iteration
  pdfAt: string | null; // placeholder — always null in this iteration
  psAt: string | null; // placeholder — always null in this iteration
  sent: boolean | null; // placeholder — always null in this iteration
  printable: boolean; // true when page (and ad, if present) are both in PRESS status
  outputInfoUid: string | null; // assigned output target uid
  outputInfoName: string | null; // assigned output target name
  printControlVersion: number | null; // PrintControl version (null if no PrintControl row)
  highlight: boolean; // true when output is up-to-date (PrintControl.updatedAt >= page/ad pressedAt)
};

export type PrintControlListResponse = {
  items: PrintControlRow[];
};