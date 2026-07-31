import { createLogger } from '@paper-gen/core';
import { prisma } from '@paper-gen/db';
import { buildStoragePath } from '@paper-gen/storage';
import { storage } from './storage.js';

const logger = createLogger('LoadFonts');

/**
 * Font entry for browser rendering — matches `layout-element`'s `Font` type.
 *
 * @property family     - Font family name (e.g. "Pretendard", "Myoungjo")
 * @property weight     - Font weight (400, 700, etc.)
 * @property style      - Font style ("normal" | "italic")
 * @property base64Data - Base64-encoded font file data for inline loading
 */
export type FontEntry = {
  family: string;
  weight: number;
  style: 'normal' | 'italic';
  base64Data: string;
};

/**
 * Load all active fonts for a company from the database and storage.
 *
 * Queries `FontInfo` rows where `isUse = true` for the given company,
 * reads each font file from storage, and returns base64-encoded entries
 * ready for Playwright browser injection.
 *
 * @param companyUid - Company UID to load fonts for.
 * @returns Array of {@link FontEntry} with base64-encoded font data.
 *
 * @example
 * ```ts
 * const fonts = await loadFonts('company-001');
 * // → [{ family: 'Pretendard', weight: 400, style: 'normal', base64Data: 'AA...' }]
 * ```
 */
export const loadFonts = async (companyUid: string): Promise<FontEntry[]> => {
  const fontInfos = await prisma.fontInfo.findMany({
    where: { companyUid, isUse: true },
    orderBy: { sort: 'asc' },
    select: {
      uid: true,
      name: true,
      fileName: true,
      extension: true,
    },
  });

  logger.log('Loading fonts', { count: fontInfos.length, companyUid });

  const fonts: FontEntry[] = [];

  for (const fontInfo of fontInfos) {
    const relativePath = buildStoragePath('font', companyUid, fontInfo.uid, fontInfo.extension);

    try {
      const buffer = await storage.read(relativePath);
      const base64Data = buffer.toString('base64');

      fonts.push({
        family: fontInfo.name,
        weight: 400,
        style: 'normal',
        base64Data,
      });

      logger.debug('Font loaded', { name: fontInfo.name, size: buffer.length });
    } catch (error) {
      logger.warn('Failed to load font, skipping', { name: fontInfo.name, error });
    }
  }

  return fonts;
};