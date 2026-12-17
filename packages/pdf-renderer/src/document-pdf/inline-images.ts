import { createLogger } from '@publix/core';
import { normalizeDocumentData, type FrameData, type DocumentData, type ImageData, type PageData } from 'layout-element/engine';
import type { PdfResourceProvider } from '../adapters/book-data-source.adapter.js';
import type { RealImageInfo } from './types.js';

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

/** Image resource resolver — the subset of {@link PdfResourceProvider} used inlining needs. */
export type ImageResourceResolver = Pick<PdfResourceProvider, 'resolveWorkImage' | 'resolveOriginalImage'>;

/**
 * Check if a child element is an image node.
 *
 * @param child - Candidate child element.
 * @returns True when the element is an image node.
 */
const isImageData = (child: ChildElement): child is InlineImageData => {
  return child.type === 'image';
};

/**
 * Check if a child element is a frame node.
 *
 * @param child - Candidate child element.
 * @returns True when the element is a frame node.
 */
const isFrameData = (child: ChildElement): child is FrameData => {
  return child.type === 'frame';
};

/**
 * Recursively traverse `PageData` children, find all `ImageData` nodes, ask the
 * injected provider for each work-proxy image as base64, and set `base64Data` for
 * inline browser rendering.
 *
 * Also collects print-quality original image info for post-process overlay.
 *
 * Mutates the `PageData` in place.
 *
 * @param pageData - The document data to process (mutated in place).
 * @param provider - Image resource resolver (DB/storage or local file).
 * @returns The same `PageData` with inline URLs populated, and a map of real image infos keyed by original URL.
 * @throws 없음 — provider 오류는 상위로 전파된다.
 *
 * @example
 * ```ts
 * const { pageData: doc, realImages } = await inlineImages(pageData, ctsResourceProvider);
 * ```
 */
export const inlineImages = async (
  pageData: DocumentData,
  provider: ImageResourceResolver,
): Promise<{ pageData: DocumentData; realImages: Map<string, RealImageInfo> }> => {
  const realImages = new Map<string, RealImageInfo>();

  const normalized = normalizeDocumentData(pageData);
  const pages = normalized.pages ?? [];
  for (const page of pages) {
    for (const image of collectPageImageNodes(page)) {
      await processImageData(image, provider, realImages);
    }
  }
  for (const master of normalized.masters ?? []) {
    for (const slot of master.pages) {
      for (const image of collectPageImageNodes(slot)) {
        await processImageData(image, provider, realImages);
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

/**
 * Rewrites one image node's URL with the work-proxy data URI and records the
 * print-quality original image for overlay.
 *
 * @param image - Image node to process (mutated in place).
 * @param provider - Image resource resolver.
 * @param realImages - Accumulator keyed by original URL.
 * @returns Promise resolved after both lookups.
 * @throws 없음 — provider 오류는 상위로 전파된다.
 */
const processImageData = async (
  image: InlineImageData,
  provider: ImageResourceResolver,
  realImages: Map<string, RealImageInfo>,
): Promise<void> => {
  if (image.url === undefined) return;

  const originalUrl = image.url;

  const base64Data = await provider.resolveWorkImage(originalUrl);
  if (base64Data !== null) {
    image.id = originalUrl;
    image.url = `data:image/png;base64,${base64Data}`;
    logger.debug('Work image URL replaced with data URI', { originalUrl });
  }

  const realInfo = await provider.resolveOriginalImage(originalUrl);
  if (realInfo !== null) {
    realImages.set(originalUrl, realInfo);
  }
};
