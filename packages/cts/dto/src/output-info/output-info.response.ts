/**
 * Response types for the output-info domain.
 *
 * ### Data model
 *
 * Each OutputInfo represents a transmission target configuration scoped to
 * a single company (companyUid is auto-determined from the authenticated
 * user's JWT — it is never sent from the client).
 *
 * Three output formats are available, each with its own target configuration:
 *
 * - **PDF** (`enablePdf` / `pdfTarget`) — independent, can be enabled freely
 * - **인쇄용 PDF** (`enablePressPdf` / `pressPdfTarget`) — mutually exclusive with TIFF
 * - **TIFF** (`enableTiff` / `tiffTarget`) — mutually exclusive with 인쇄용 PDF
 * - **PDF 표준** (`pdfStandard`: `'NONE' | 'PDFX4' | 'PDFX1A'`) 및 **ICC 프로파일** (`pdfx4OutputIntent`, `PDFX4`·`PDFX1A` 공용)
 * - **PDF/X-1a 평탄화** (`pdfx1aFlattenDpi`: 72~2400, `pdfx1aFlattenQuality`: 0~100 — 둘 다 `null`이면 서버 기본값 사용)
 *
 * Disabling a format does NOT clear its target data. The configuration is
 * preserved so the user can re-enable the format without re-entering values.
 *
 * ### Target structure
 *
 * Each target (`pdfTarget`, `pressPdfTarget`, `tiffTarget`) follows the
 * `OutputTarget` type defined in `output-info.schema.ts`:
 *
 * ```
 * {
 *   type: 'LOCAL' | 'FTP',      // delivery method
 *   filename: string,           // naming rule with substitution keys
 *   ftp_host?: string,           // FTP server hostname (FTP only)
 *   ftp_port?: number,           // FTP port, default 21 (FTP only)
 *   ftp_user?: string,           // FTP login user (FTP only)
 *   ftp_passwd?: string,        // FTP login password (FTP only)
 * }
 * ```
 *
 * ### Filename substitution keys
 *
 * | Key      | Description              | Example          |
 * |----------|--------------------------|------------------|
 * | `%M`     | 매체ID (2자리)           | `01`             |
 * | `%P`     | 면 (2자리)               | `03`             |
 * | `%A`     | 광고지역CODE             | `SEOUL`          |
 * | `%R`     | 지역CODE                 | `GN`             |
 * | `%E`     | 판ID (2자리)             | `01`             |
 * | `%S`     | 섹션CODE                 | `A`              |
 * | `%YYYY`  | 게재년 (4자리)           | `2026`           |
 * | `%MM`    | 게재월 (2자리)           | `07`             |
 * | `%DD`    | 게재일 (2자리)           | `29`             |
 *
 * @module output-info/output-info.response
 */

import type { PdfOutputIntentPresetId, PdfStandard, SpotColorPolicySetting } from '@publix/dto';
import type { OutputTarget } from './output-info.schema.js';

/** Single output info item. */
export type OutputInfoResponse = {
  uid: string;
  companyUid: string;
  companyName?: string;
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
  /** Spot colour policy (`'convert-to-process'` by default when PDF standard is `'NONE'`). */
  spotColorPolicy: SpotColorPolicySetting;
  /** PDF/X-1a flatten resolution (DPI), or `null` for the server default (300). */
  pdfx1aFlattenDpi: number | null;
  /** PDF/X-1a flatten quality (0~100), or `null` for the server default (100). */
  pdfx1aFlattenQuality: number | null;
  createdAt: string; // ISO 8601
  updatedAt: string; // ISO 8601
};

/** List wrapper for GET / */
export type OutputInfoListResponse = {
  items: OutputInfoResponse[];
  total: number;
  page?: number;
  limit?: number;
};
