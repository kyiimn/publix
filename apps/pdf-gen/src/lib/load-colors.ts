import { createLogger } from '@paper-gen/core';
import { prisma } from '@paper-gen/db';

const logger = createLogger('LoadColors');

/**
 * CMYK color set — maps color names to CMYK values (0-255 range).
 * Matches `layout-element`'s `CMYKColorSet` type.
 */
export type ColorSet = Record<string, { c: number; m: number; y: number; k: number }>;

/**
 * Load all active colors for a company from the database.
 *
 * Queries `ColorInfo` rows where `isUse = true` for the given company
 * and returns them as a `{ name: { c, m, y, k } }` dictionary
 * with values in 0-255 range (matching `layout-element`'s `CMYKColor` type).
 *
 * @param companyUid - Company UID to load colors for.
 * @returns A {@link ColorSet} dictionary.
 *
 * @example
 * ```ts
 * const colors = await loadColors('company-001');
 * // → { black: { c: 0, m: 0, y: 0, k: 255 }, red: { c: 0, m: 255, y: 255, k: 0 } }
 * ```
 */
export const loadColors = async (companyUid: string): Promise<ColorSet> => {
  const colorInfos = await prisma.colorInfo.findMany({
    where: { companyUid, isUse: true },
    orderBy: { sort: 'asc' },
    select: {
      name: true,
      cyan: true,
      magenta: true,
      yellow: true,
      black: true,
    },
  });

  logger.log('Loading colors', { count: colorInfos.length, companyUid });

  const colorSet: ColorSet = {};

  for (const color of colorInfos) {
    colorSet[color.name] = {
      c: color.cyan,
      m: color.magenta,
      y: color.yellow,
      k: color.black,
    };
  }

  return colorSet;
};