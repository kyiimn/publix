import { createLogger } from '@publix/core';
import { prisma } from '@publix/cts-db';
import { buildStoragePath } from '@publix/cts-storage';
import type { FontEntry } from '@publix/pdf-renderer';
import { storage } from '../lib/storage.js';

const logger = createLogger('LoadFonts');

/**
 * Load all active fonts for a company from the database and storage.
 *
 * Queries `FontInfo` rows where `isUse = true` for the given company,
 * reads each font file from storage, and returns base64-encoded entries
 * for PageEngine font loading.
 *
 * @param companyUid - Company UID to load fonts for.
 * @returns Array of {@link FontEntry} with base64-encoded font data.
 *
 * @example
 * ```ts
 * const fonts = await loadFonts('company-001');
 * // → [{ family: 'Pretendard', base64Data: 'AA...' }]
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
        base64Data,
      });

      logger.debug('Font loaded', { name: fontInfo.name, size: buffer.length });
    } catch (error) {
      logger.warn('Failed to load font, skipping', { name: fontInfo.name, error });
    }
  }

  return fonts;
};