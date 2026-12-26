import { prisma, type PrintStatus } from '@publix/cts-db';
import { createLogger } from '@publix/core';
import {
  assertSafeFilenameTemplate,
  parseStoredOutputTarget,
  sanitizeFilenameSegment,
  type SharedOutputTargetType,
} from '@publix/dto';
import type { PrintControlTarget } from './print-control.js';

const logger = createLogger('OutputTarget');

type ParsedOutputTarget = {
  type: SharedOutputTargetType;
  filename: string;
};

const TEMPLATE_TOKEN_PATTERN = /%YYYY|%MM|%DD|%M|%P|%A|%R|%E|%S/g;
const PUB_DATE_PATTERN = /^\d{8}$/;

/**
 * Parses a raw JSON output target column value into a validated `{ type, filename }` pair.
 *
 * Delegates schema validation to `parseStoredOutputTarget` from `@publix/dto` so FTP host,
 * port range, and filename length constraints match API/UI validation.
 *
 * @param raw - Unknown value read from `OutputInfo` target JSON columns.
 * @returns Parsed target when valid against `sharedOutputTargetSchema`; otherwise `null`.
 * @throws This function does not throw.
 */
export const parseOutputTarget = (raw: unknown): ParsedOutputTarget | null => {
  const result = parseStoredOutputTarget(raw);
  if (result.target === null) {
    if (result.invalid) {
      logger.warn('Ignoring invalid stored output target', { issues: result.issues });
    }
    return null;
  }
  return { type: result.target.type, filename: result.target.filename };
};

/**
 * Zero-pads a numeric or string value to at least two characters.
 *
 * @param n - Value to pad.
 * @returns Left-padded string of length at least 2.
 * @throws This function does not throw.
 */
const pad2 = (n: number | string): string => String(n).padStart(2, '0');

/**
 * Expands filename template substitution keys using {@link PrintControlTarget} metadata
 * in a single pass (preventing double-expansion) and sanitizes substituted segments.
 *
 * @param target - PrintControl metadata providing date, media, edition, section, region, and page values.
 * @param template - Filename template containing substitution tokens (e.g. `%YYYY%MM%DD_%P`).
 * @returns Expanded and sanitized filename without extension.
 * @throws {Error} When the template is unsafe, `pubDate` is malformed, or expansion yields an empty basename.
 */
export const buildFilename = (target: PrintControlTarget, template: string): string => {
  assertSafeFilenameTemplate(template);
  if (!PUB_DATE_PATTERN.test(target.pubDate)) {
    throw new Error(`Invalid pubDate format (expected YYYYMMDD): ${target.pubDate}`);
  }

  const tokens: Readonly<Record<string, string>> = {
    '%YYYY': sanitizeFilenameSegment(target.pubDate.slice(0, 4)),
    '%MM': sanitizeFilenameSegment(target.pubDate.slice(4, 6)),
    '%DD': sanitizeFilenameSegment(target.pubDate.slice(6, 8)),
    '%M': sanitizeFilenameSegment(pad2(target.mediaId)),
    '%P': sanitizeFilenameSegment(pad2(target.page)),
    '%A': sanitizeFilenameSegment(target.adRegionCode ?? '__'),
    '%R': sanitizeFilenameSegment(target.regionCode),
    '%E': sanitizeFilenameSegment(pad2(target.editionId)),
    '%S': sanitizeFilenameSegment(target.sectionCode),
  };

  const expanded = template.replace(TEMPLATE_TOKEN_PATTERN, (token) => tokens[token] ?? token);
  const basename = expanded.split('/').pop() ?? '';
  if (expanded.trim() === '' || basename.trim() === '') {
    throw new Error(`Expanded filename is empty for template: ${template}`);
  }
  return expanded;
};

/**
 * Updates a `PrintControl` row status using optimistic locking on `(uid, version)`.
 *
 * @param uid - PrintControl row UID.
 * @param status - Target {@link PrintStatus} value.
 * @param version - Expected optimistic-lock version.
 * @param extra - Optional timestamp columns (`pdfAt`, `psAt`) to persist alongside status.
 * @returns Nothing when the update succeeds.
 * @throws Propagates Prisma errors (including `P2025` on version mismatch).
 */
export const updateStatus = async (
  uid: string,
  status: PrintStatus,
  version: number,
  extra?: { pdfAt?: Date; psAt?: Date },
): Promise<void> => {
  await prisma.printControl.update({
    where: { uid, version },
    data: {
      status,
      ...(extra?.pdfAt !== undefined && { pdfAt: extra.pdfAt }),
      ...(extra?.psAt !== undefined && { psAt: extra.psAt }),
    },
  });
};

/**
 * Best-effort transition of a `PrintControl` row to `ERROR` status using `(uid, version)`.
 * Failures are logged and swallowed so worker loops continue processing subsequent jobs.
 *
 * @param uid - PrintControl row UID.
 * @param version - Expected optimistic-lock version.
 * @returns Nothing.
 * @throws This function does not throw.
 */
export const updateStatusWithError = async (uid: string, version: number): Promise<void> => {
  try {
    await prisma.printControl.update({
      where: { uid, version },
      data: { status: 'ERROR' },
    });
  } catch (err) {
    logger.error('Failed to set ERROR status', { uid, error: err });
  }
};

/**
 * Pauses execution for the given duration in milliseconds.
 *
 * @param ms - Delay duration in milliseconds.
 * @returns Promise that resolves after `ms` milliseconds.
 * @throws This function does not throw.
 */
export const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
