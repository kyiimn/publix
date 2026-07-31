import { createLogger } from '@paper-gen/core';
import { prisma } from '@paper-gen/db';
import { buildStorageDir } from '@paper-gen/storage';
import { join } from 'node:path';
import type { DocumentData } from 'layout-element';
import { storage } from './storage.js';

const logger = createLogger('Merge');

/**
 * Result of fetching a single INIT PrintControl row for merge processing.
 *
 * @property uid        - PrintControl row UID.
 * @property version    - PrintControl optimistic-lock version.
 * @property companyUid - Company UID (resolved via publish → media → company).
 * @property pubDate    - Publish date in `YYYYMMDD` format (resolved via publish).
 */
export type MergeTarget = {
  uid: string;
  version: number;
  companyUid: string;
  pubDate: string;
};

/**
 * Fetch the oldest `INIT` PrintControl row, including the data needed for merge processing:
 * `uid`, `version`, `companyUid` (via `publish → media → company`), and `pubDate` (via `publish`).
 *
 * Ordering: `pressedAt` ascending — the oldest pending job is processed first.
 * Limit: 1 row.
 *
 * @returns The {@link MergeTarget} when a row exists, `null` when no INIT row is found.
 *
 * @example
 * ```ts
 * const target = await fetchMergeTarget();
 * if (target === null) {
 *   logger.log('No INIT PrintControl rows to process');
 *   return;
 * }
 * logger.log('Found merge target', target);
 * ```
 */
export const fetchMergeTarget = async (): Promise<MergeTarget | null> => {
  const row = await prisma.printControl.findFirst({
    where: { status: 'INIT' },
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
            },
          },
        },
      },
    },
    take: 1,
  });

  if (row === null) {
    logger.log('No INIT PrintControl rows to process');
    return null;
  }

  const target: MergeTarget = {
    uid: row.uid,
    version: row.version,
    companyUid: row.publish.media.companyUid,
    pubDate: row.publish.pubDate,
  };

  logger.log('Found merge target', target);
  return target;
};

/**
 * Read the print-control JSON file from storage and parse it into {@link DocumentData}.
 *
 * Path: `print-control/{companyUid}/{yyyy}/{MM}/{dd}/{uid}.{version}.json`
 *
 * @param target - The {@link MergeTarget} from {@link fetchMergeTarget}.
 * @returns The parsed {@link DocumentData}.
 * @throws Error when the file does not exist or contains invalid JSON.
 *
 * @example
 * ```ts
 * const target = await fetchMergeTarget();
 * if (target) {
 *   const documentData = await readPrintControlFile(target);
 *   // documentData is ready for extractPostData()
 * }
 * ```
 */
export const readPrintControlFile = async (target: MergeTarget): Promise<DocumentData> => {
  const dir = buildStorageDir('print-control', target.companyUid, { pubDate: target.pubDate });
  const fileName = `${target.uid}.${target.version}.json`;
  const relativePath = join(dir, fileName);

  logger.debug('Reading print-control file', { relativePath });

  const buffer = await storage.read(relativePath);
  const content = buffer.toString('utf-8');

  logger.log('Print-control file loaded', { relativePath, size: buffer.length });

  return JSON.parse(content) as DocumentData;
};