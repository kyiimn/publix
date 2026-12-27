import { createLogger } from '@publix/core';
import { prisma, type PrintStatus, type ColorType } from '@publix/cts-db';
import { buildStorageDir } from '@publix/cts-storage';
import { isValidDocumentData } from '@publix/pdf-renderer';
import { join } from 'node:path';
import type { DocumentData } from 'layout-element/engine';
import { storage } from './storage.js';

const logger = createLogger('PrintControl');

/**
 * Result of fetching a single PrintControl row matching a given status.
 *
 * @property uid          - PrintControl row UID.
 * @property version      - PrintControl optimistic-lock version.
 * @property companyUid   - Company UID (resolved via publish → media → company).
 * @property pubDate      - Publish date in `YYYYMMDD` format (resolved via publish).
 * @property output       - Output settings (null when outputUid is not set).
 * @property mediaId       - 매체 ID (2자리, via publish → media → mediaId).
 * @property editionId     - 판 ID (2자리, via edition → id).
 * @property sectionCode   - 섹션 코드 (via plan → section → code).
 * @property regionCode    - 지역 코드 (via plan → region → code).
 * @property adRegionCode  - 광고지역 코드 (null when adRegionUid is not set).
 * @property page          - 면 (2자리, via plan → page).
 * @property colorType     - 지면 색상 타입 (via plan → colorType). TIFF 분판 시 CMYK/GRAY 분기에 사용.
 */
export type PrintControlTarget = {
  uid: string;
  version: number;
  companyUid: string;
  pubDate: string;
  output: PrintControlOutput | null;
  mediaId: number;
  editionId: number;
  sectionCode: string;
  regionCode: string;
  adRegionCode: string | null;
  page: number;
  colorType: ColorType;
};

/**
 * Output configuration from `OutputInfo`, used to determine which
 * output formats to generate and where to deliver them.
 */
export type PrintControlOutput = {
  enablePdf: boolean;
  enablePressPdf: boolean;
  enableTiff: boolean;
  enableCropMarks: boolean;
  enableBleedMarks: boolean;
  pdfTarget: unknown;
  pressPdfTarget: unknown;
  tiffTarget: unknown;
  /**
   * Raw `pdf_standard` DB column value (`null` when unset).
   * Validated inside `generatePressPdf` so a corrupt row marks that job `ERROR`
   * instead of crash-looping `runPress` before per-job error handling runs.
   */
  pdfStandardRaw: string | null;
  /** Raw OutputIntent preset ID shared by PDF/X-4 and PDF/X-1a:2001 from DB (null when unset). */
  pdfx4OutputIntent: string | null;
  /** Raw `spot_color_policy` DB column value (`null` when unset; defaults to `'convert-to-process'`). */
  spotColorPolicy?: string | null;
  /** PDF/X-1a flatten raster resolution (DPI), null when unset (default). */
  pdfx1aFlattenDpi: number | null;
  /** PDF/X-1a flatten quality (0~100), null when unset (default). */
  pdfx1aFlattenQuality: number | null;
  /**
   * Optional runtime override (not yet backed by a DB column; defaults to
   * env/renderer policy) for untagged RGB sRGB ICC conversion.
   */
  assumeSrgbForUntaggedRgb?: boolean | null;
  /**
   * Optional runtime override (not yet backed by a DB column; defaults to
   * env/renderer policy) for legacy .ai rejection.
   */
  rejectLegacyAi?: boolean | null;
  /** Optional runtime override for JPXDecode artwork policy (`reencode` default or `preserve`). */
  jpxPolicy?: string | null;
};

/**
 * Fetch the oldest PrintControl row matching the given status, including
 * the data needed for processing: `uid`, `version`, `companyUid`
 * (via `publish → media → company`), `pubDate` (via `publish`), and
 * `output` (via `outputUid → OutputInfo`).
 *
 * Ordering: `pressedAt` ascending — the oldest pending job is processed first.
 * Limit: 1 row.
 *
 * @param status - The `PrintStatus` to filter by (e.g. `'INIT'`, `'PDF'`).
 * @returns The {@link PrintControlTarget} when a row exists, `null` when no row is found.
 *
 * @example
 * ```ts
 * const target = await fetchPrintControl('INIT');
 * if (target === null) {
 *   logger.log('No INIT PrintControl rows to process');
 *   return;
 * }
 * logger.log('Found print control target', { uid: target.uid, version: target.version });
 * ```
 */
export const fetchPrintControl = async (status: PrintStatus): Promise<PrintControlTarget | null> => {
  const row = await prisma.printControl.findFirst({
    where: { status },
    orderBy: { pressedAt: 'asc' },
    select: {
      uid: true,
      version: true,
      publish: {
        select: {
          pubDate: true,
          media: {
            select: {
              companyUid: true,
              mediaId: true,
            },
          },
        },
      },
      edition: {
        select: {
          id: true,
        },
      },
      plan: {
        select: {
          page: true,
          colorType: true,
          section: {
            select: {
              code: true,
            },
          },
          region: {
            select: {
              code: true,
            },
          },
        },
      },
      adRegion: {
        select: {
          code: true,
        },
      },
      output: {
        select: {
          enablePdf: true,
          enablePressPdf: true,
          enableTiff: true,
          enableCropMarks: true,
          enableBleedMarks: true,
          pdfTarget: true,
          pressPdfTarget: true,
          tiffTarget: true,
          pdfStandard: true,
          pdfx4OutputIntent: true,
          spotColorPolicy: true,
          pdfx1aFlattenDpi: true,
          pdfx1aFlattenQuality: true,
        },
      },
    },
    take: 1,
  });

  if (row === null) {
    logger.log('No PrintControl rows to process', { status });
    return null;
  }

  const target: PrintControlTarget = {
    uid: row.uid,
    version: row.version,
    companyUid: row.publish.media.companyUid,
    pubDate: row.publish.pubDate,
    output: row.output === null ? null : {
      enablePdf: row.output.enablePdf,
      enablePressPdf: row.output.enablePressPdf,
      enableTiff: row.output.enableTiff,
      enableCropMarks: row.output.enableCropMarks,
      enableBleedMarks: row.output.enableBleedMarks,
      pdfTarget: row.output.pdfTarget,
      pressPdfTarget: row.output.pressPdfTarget,
      tiffTarget: row.output.tiffTarget,
      pdfStandardRaw: row.output.pdfStandard ?? null,
      pdfx4OutputIntent: row.output.pdfx4OutputIntent ?? null,
      spotColorPolicy: row.output.spotColorPolicy ?? null,
      pdfx1aFlattenDpi: row.output.pdfx1aFlattenDpi ?? null,
      pdfx1aFlattenQuality: row.output.pdfx1aFlattenQuality ?? null,
    },
    mediaId: row.publish.media.mediaId,
    editionId: row.edition.id,
    sectionCode: row.plan.section.code,
    regionCode: row.plan.region.code,
    adRegionCode: row.adRegion?.code ?? null,
    page: row.plan.page,
    colorType: row.plan.colorType,
  };

  logger.log('Found print control target', {
    uid: target.uid,
    version: target.version,
    companyUid: target.companyUid,
    pubDate: target.pubDate,
    pdfStandardRaw: target.output?.pdfStandardRaw ?? null,
    pdfx4OutputIntent: target.output?.pdfx4OutputIntent ?? null,
    spotColorPolicy: target.output?.spotColorPolicy ?? null,
    pdfx1aFlattenDpi: target.output?.pdfx1aFlattenDpi ?? null,
    pdfx1aFlattenQuality: target.output?.pdfx1aFlattenQuality ?? null,
    hasOutput: target.output !== null,
  });
  return target;
};

/**
 * Read the print-control JSON file from storage and parse it into {@link DocumentData}.
 *
 * Path: `print-control/{companyUid}/{yyyy}/{MM}/{dd}/{uid}.{version}.json`
 *
 * @param target - The {@link PrintControlTarget} from {@link fetchPrintControl}.
 * @returns The parsed {@link DocumentData}.
 * @throws Error when the file does not exist or contains invalid JSON.
 *
 * @example
 * ```ts
 * const target = await fetchPrintControl('INIT');
 * if (target) {
 *   const pageData = await readPrintControlFile(target);
 *   // pageData is ready for extractPostData()
 * }
 * ```
 */
export const readPrintControlFile = async (target: PrintControlTarget): Promise<DocumentData> => {
  const dir = buildStorageDir('print-control', target.companyUid, { pubDate: target.pubDate });
  const fileName = `${target.uid}.${target.version}.json`;
  const relativePath = join(dir, fileName);

  logger.debug('Reading print-control file', { relativePath });

  const buffer = await storage.read(relativePath);
  const content = buffer.toString('utf-8');

  logger.log('Print-control file loaded', { relativePath, size: buffer.length });

  const parsed: unknown = JSON.parse(content);
  if (!isValidDocumentData(parsed, { requireNonEmptyPages: true })) {
    throw new Error(`Print-control file is not valid DocumentData (uid=${target.uid}, version=${target.version})`);
  }
  return parsed;
};
