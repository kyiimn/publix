import { createLogger } from '@publix/core';
import { prisma } from '@publix/cts-db';
import { buildStorageDir } from '@publix/cts-storage';
import { join } from 'node:path';
import type { PdfResourceProvider, RealImageInfo } from '@publix/pdf-renderer';
import { loadFonts } from './load-fonts.js';
import { loadColors } from './load-colors.js';
import { storage } from '../lib/storage.js';

const logger = createLogger('CtsPdfResourceProvider');

/**
 * Parsed image URL — either an `IMAGE/{uid}` or `AD/{uid}` reference.
 */
type ParsedImageUrl = {
  type: 'image' | 'ad';
  uid: string;
};

/**
 * Parsed storage-relative image info (before resolving to an absolute path).
 */
type StoredImageInfo = {
  uid: string;
  type: 'image' | 'ad';
  storagePath: string;
  skipPathExtraction: boolean;
};

/**
 * Parse an image URL like `IMAGE/{uid}` or `AD/{uid}` into a typed reference.
 *
 * @param url - The image URL from `ImageData.url`.
 * @returns The parsed URL, or `null` if the format is unrecognized.
 *
 * @example
 * ```ts
 * parseImageUrl('IMAGE/abc-123') // → { type: 'image', uid: 'abc-123' }
 * parseImageUrl('AD/def-456')    // → { type: 'ad', uid: 'def-456' }
 * ```
 */
const parseImageUrl = (url: string): ParsedImageUrl | null => {
  if (url.startsWith('IMAGE/')) {
    return { type: 'image', uid: url.slice('IMAGE/'.length) };
  }
  if (url.startsWith('AD/')) {
    return { type: 'ad', uid: url.slice('AD/'.length) };
  }
  return null;
};

/**
 * Load a work-variant PNG image from storage as base64.
 *
 * Work variant filename: `{uid}.work.{version}.png`
 *
 * @param parsed - The parsed image URL.
 * @param companyUid - Company UID for storage path.
 * @returns Base64 string, or `null` if the file cannot be read.
 */
const loadWorkImageBase64 = async (
  parsed: ParsedImageUrl,
  companyUid: string,
): Promise<string | null> => {
  const entity = parsed.type === 'image'
    ? await prisma.image.findUnique({
      where: { uid: parsed.uid },
      select: { extension: true, createdAt: true, version: true, media: { select: { companyUid: true } } },
    })
    : await prisma.ad.findUnique({
      where: { uid: parsed.uid },
      select: { extension: true, createdAt: true, version: true, media: { select: { companyUid: true } } },
    });

  if (entity === null) {
    logger.warn('Image record not found in DB', { uid: parsed.uid, type: parsed.type });
    return null;
  }

  if (entity.media.companyUid !== companyUid) {
    logger.warn('Image does not belong to company', { uid: parsed.uid, type: parsed.type });
    return null;
  }

  const dir = buildStorageDir(parsed.type, companyUid, { createdAt: entity.createdAt });
  const fileName = `${parsed.uid}.work.${entity.version}.png`;
  const relativePath = join(dir, fileName);

  try {
    const buffer = await storage.read(relativePath);
    return buffer.toString('base64');
  } catch {
    logger.warn('Work image file not found in storage', { relativePath });
    return null;
  }
};

/**
 * Resolve the real (original) image storage path for post-process overlay.
 *
 * Original filename: `{uid}.{version}.{extension}`
 *
 * Ads never require path extraction — always skip. Images follow the DB flag.
 *
 * @param parsed - The parsed image URL.
 * @param companyUid - Company UID for storage path.
 * @returns The storage-relative image info, or `null` if the record is not found.
 */
const resolveRealImagePath = async (
  parsed: ParsedImageUrl,
  companyUid: string,
): Promise<StoredImageInfo | null> => {
  if (parsed.type === 'ad') {
    const ad = await prisma.ad.findUnique({
      where: { uid: parsed.uid },
      select: { extension: true, createdAt: true, version: true, media: { select: { companyUid: true } } },
    });

    if (ad === null) {
      logger.warn('Ad record not found in DB', { uid: parsed.uid, type: parsed.type });
      return null;
    }
    if (ad.media.companyUid !== companyUid) {
      logger.warn('Ad does not belong to company', { uid: parsed.uid, type: parsed.type });
      return null;
    }

    const dir = buildStorageDir(parsed.type, companyUid, { createdAt: ad.createdAt });
    const relativePath = join(dir, `${parsed.uid}.${ad.version}.${ad.extension}`);

    return {
      uid: parsed.uid,
      type: parsed.type,
      storagePath: relativePath,
      skipPathExtraction: true,
    };
  }

  const entity = await prisma.image.findUnique({
    where: { uid: parsed.uid },
    select: { extension: true, createdAt: true, version: true, skipPathExtraction: true, media: { select: { companyUid: true } } },
  });

  if (entity === null) {
    logger.warn('Image record not found in DB', { uid: parsed.uid, type: parsed.type });
    return null;
  }

  if (entity.media.companyUid !== companyUid) {
    logger.warn('Image does not belong to company', { uid: parsed.uid, type: parsed.type });
    return null;
  }

  const dir = buildStorageDir(parsed.type, companyUid, { createdAt: entity.createdAt });
  const fileName = `${parsed.uid}.${entity.version}.${entity.extension}`;
  const relativePath = join(dir, fileName);

  return {
    uid: parsed.uid,
    type: parsed.type,
    storagePath: relativePath,
    skipPathExtraction: entity.skipPathExtraction,
  };
};

/**
 * CTS PDF resource provider — implements the domain-agnostic
 * `PdfResourceProvider` boundary using `@publix/cts-db` and
 * `@publix/cts-storage` (D7 / WU-10a).
 *
 * @example
 * ```ts
 * const provider = new CtsPdfResourceProvider(companyUid);
 * const fonts = await provider.loadFonts();
 * ```
 */
export class CtsPdfResourceProvider implements PdfResourceProvider {
  /**
   * @param _companyUid - Company UID whose fonts, colors, and images are resolved.
   */
  constructor(private readonly _companyUid: string) {}

  /**
   * Loads the active font catalog for the company.
   *
   * @returns Font entries with base64-encoded font files.
   * @throws {Error} When the DB query or storage read rejects.
   */
  loadFonts = (): Promise<Awaited<ReturnType<typeof loadFonts>>> => loadFonts(this._companyUid);

  /**
   * Loads the active CMYK color set for the company.
   *
   * @returns Color set keyed by registered color name.
   * @throws {Error} When the DB query rejects.
   */
  loadColors = (): Promise<Awaited<ReturnType<typeof loadColors>>> => loadColors(this._companyUid);

  /**
   * Resolves the work-proxy image for inline engine layout.
   *
   * @param imageUrl - Image URL as stored in `DocumentData` (`IMAGE/{uid}` / `AD/{uid}`).
   * @returns Base64 PNG data, or `null` when the URL is unrecognized or missing.
   */
  resolveWorkImage = async (imageUrl: string): Promise<string | null> => {
    const parsed = parseImageUrl(imageUrl);
    if (parsed === null) {
      logger.debug('Unrecognized image URL, skipping', { url: imageUrl });
      return null;
    }
    return loadWorkImageBase64(parsed, this._companyUid);
  };

  /**
   * Resolves the print-quality original image for post-process overlay.
   *
   * @param imageUrl - Image URL as stored in `DocumentData` (`IMAGE/{uid}` / `AD/{uid}`).
   * @returns The absolute path + extraction flag, or `null` when unavailable.
   */
  resolveOriginalImage = async (imageUrl: string): Promise<RealImageInfo | null> => {
    const parsed = parseImageUrl(imageUrl);
    if (parsed === null) return null;
    const info = await resolveRealImagePath(parsed, this._companyUid);
    if (info === null) return null;
    return {
      absolutePath: storage.getPath(info.storagePath),
      skipPathExtraction: info.skipPathExtraction,
    };
  };
}

/**
 * Creates a {@link CtsPdfResourceProvider} for a company.
 *
 * @param companyUid - Company UID whose resources are resolved.
 * @returns A provider bound to the company.
 *
 * @example
 * ```ts
 * const provider = createCtsPdfResourceProvider(companyUid);
 * ```
 */
export const createCtsPdfResourceProvider = (companyUid: string): PdfResourceProvider =>
  new CtsPdfResourceProvider(companyUid);
