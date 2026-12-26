import fs from 'node:fs';
import { createLogger, hasErrnoCode, quietUnlinkAsync } from '@publix/core';

const logger = createLogger('DocumentPdfUtils');

/** Angular tolerance in degrees when deciding whether to emit a PDF rotation operator. */
export const ROTATION_EPSILON_DEG = 1e-9;

/**
 * `PDF_RENDER_CHUNK_PAGES` 환경변수를 읽어 렌더링 청크 크기를 결정한다.
 * 유효한 양수가 아니면 undefined를 반환해 renderPdf의 기본 청크 크기를 쓰게 한다.
 *
 * @returns 파싱된 청크 크기 (환경변수가 없거나 유효하지 않으면 undefined)
 * @throws This function does not throw.
 */
export const parseRenderChunkPages = (): number | undefined => {
  const raw = process.env.PDF_RENDER_CHUNK_PAGES;
  if (raw === undefined) return undefined;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return undefined;
  const parsed = Number.parseInt(trimmed, 10);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : undefined;
};

/**
 * Check if a file exists and is non-empty (ImageMagick can produce 0-byte files on failure).
 *
 * @param filePath - Absolute path to check.
 * @returns True when the file exists and has non-zero size.
 * @throws This function does not throw.
 */
export const isFileValid = (filePath: string): boolean => {
  try {
    const stats = fs.statSync(filePath);
    return stats.size > 0;
  } catch (err) {
    if (hasErrnoCode(err) && err.code === 'ENOENT') return false;
    logger.warn('Failed to stat PDF file', {
      filePath,
      error: err instanceof Error ? err.message : String(err),
    });
    return false;
  }
};

/**
 * Delete a file silently — ignores `ENOENT` and warns on other errors.
 *
 * @param filePath - Absolute path to remove.
 * @returns Nothing.
 * @throws This function does not throw.
 */
export const quietUnlink = (filePath: string): void => {
  try {
    fs.unlinkSync(filePath);
  } catch (err) {
    if (hasErrnoCode(err) && err.code === 'ENOENT') return;
    logger.warn('Failed to remove PDF temporary file', {
      filePath,
      error: err instanceof Error ? err.message : String(err),
    });
  }
};

export { quietUnlinkAsync };
