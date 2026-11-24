import { createLogger } from '@publix/core';
import { prisma } from '@publix/cts-db';
import { buildStorageDir } from '@publix/cts-storage';
import { join } from 'node:path';
import { normalizeDocumentData, type FrameData, type DocumentData, type ImageData, type PageData } from 'layout-element/engine';
import { storage } from '../lib/storage.js';

const logger = createLogger('InlineImages');

/**
 * Image data extended with `base64Data` for inline rendering.
 * `layout-element`'s `ImageData` type doesn't include `base64Data` in its
 * type definition, but the runtime component reads it when present.
 */
type InlineImageData = ImageData & { base64Data?: string };

/**
 * Union of all possible child types in `FrameData.children`.
 */
type ChildElement = FrameData | ImageData | { type: 'text-frame'; [key: string]: unknown } | { type: 'text'; [key: string]: unknown };

/**
 * Parsed image URL — either an `IMAGE/{uid}` or `AD/{uid}` reference.
 */
type ParsedImageUrl = {
  type: 'image' | 'ad';
  uid: string;
};

/**
 * Real image file info for post-process overlay.
 */
export type RealImageInfo = {
  uid: string;
  type: 'image' | 'ad';
  storagePath: string;
  skipPathExtraction: boolean;
};

/**
 * Check if a child element is an image node.
 */
const isImageData = (child: ChildElement): child is InlineImageData => {
  return child.type === 'image';
};

/**
 * Check if a child element is a frame node.
 */
const isFrameData = (child: ChildElement): child is FrameData => {
  return child.type === 'frame';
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
 * @param parsed     - The parsed image URL.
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
 * @param parsed     - The parsed image URL.
 * @param companyUid  - Company UID for storage path.
 * @returns The storage-relative path, or `null` if the record is not found.
 */
const resolveRealImagePath = async (
  parsed: ParsedImageUrl,
  companyUid: string,
): Promise<RealImageInfo | null> => {
  // Ads never require path extraction — always skip. Images follow the DB flag.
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
 * Recursively traverse `PageData` children, find all `ImageData` nodes,
 * read the work-variant PNG from storage, and set `base64Data` for inline browser rendering.
 *
 * Also collects real image paths for post-process overlay.
 *
 * Mutates the `PageData` in place.
 *
 * @param pageData - The document data to process (mutated in place).
 * @param companyUid   - Company UID for resolving storage paths.
 * @returns The same `PageData` with `base64Data` populated, and a map of real image infos keyed by URL.
 *
 * @example
 * ```ts
 * const { pageData: doc, realImages } = await inlineImages(pageData, companyUid);
 * ```
 */
export const inlineImages = async (
  pageData: DocumentData,
  companyUid: string,
): Promise<{ pageData: DocumentData; realImages: Map<string, RealImageInfo> }> => {
  const realImages = new Map<string, RealImageInfo>();

  const normalized = normalizeDocumentData(pageData);
  const pages = normalized.pages ?? [];
  for (const page of pages) {
    for (const image of collectPageImageNodes(page)) {
      await processImageData(image, companyUid, realImages);
    }
  }
  for (const master of normalized.masters ?? []) {
    for (const slot of master.pages) {
      for (const image of collectPageImageNodes(slot)) {
        await processImageData(image, companyUid, realImages);
      }
    }
  }

  return { pageData, realImages };
};

/**
 * Recursively collects image nodes under a frame in document order (nested
 * frames included, both array and single-object `children` shapes).
 *
 * 인라인 주입(본 모듈)과 base64 폐기(`extractPostData`)가 동일한 순회 형태를
 * 공유하는 단일 소스다.
 *
 * @param frame - Frame to traverse (a top-level page child)
 * @param out - Accumulator receiving the collected image nodes
 * @returns Nothing — results are pushed into `out`
 */
const collectFrameImageNodes = (frame: FrameData, out: ImageData[]): void => {
  if (frame.children === undefined) return;

  const children = Array.isArray(frame.children) ? frame.children : [frame.children];
  for (const child of children) {
    const element = child as ChildElement;
    if (isImageData(element)) {
      out.push(element);
    } else if (isFrameData(element)) {
      collectFrameImageNodes(element, out);
    }
  }
};

/**
 * Collects every image node of a page in document order (nested frames included).
 *
 * @param page - Page whose children are traversed
 * @returns Image nodes in document order (empty array when the page has no images)
 */
export const collectPageImageNodes = (page: PageData): ImageData[] => {
  const out: ImageData[] = [];
  for (const child of page.children ?? []) {
    collectFrameImageNodes(child, out);
  }
  return out;
};

const processImageData = async (
  image: InlineImageData,
  companyUid: string,
  realImages: Map<string, RealImageInfo>,
): Promise<void> => {
  if (image.url === undefined) return;

  const parsed = parseImageUrl(image.url);
  if (parsed === null) {
    logger.debug('Unrecognized image URL, skipping', { url: image.url });
    return;
  }

  const originalUrl = image.url;

  const base64Data = await loadWorkImageBase64(parsed, companyUid);
  if (base64Data !== null) {
    image.id = originalUrl;
    image.url = `data:image/png;base64,${base64Data}`;
    logger.debug('Work image URL replaced with data URI', { originalUrl });
  }

  const realInfo = await resolveRealImagePath(parsed, companyUid);
  if (realInfo !== null) {
    realImages.set(originalUrl, realInfo);
  }
};