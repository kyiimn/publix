import fs from 'node:fs';
import { constants as fsConstants } from 'node:fs';

/** Check if a file exists and is non-empty (ImageMagick can produce 0-byte files on failure). */
export const isFileValid = (filePath: string): boolean => {
  try {
    const stats = fs.statSync(filePath);
    return stats.size > 0;
  } catch {
    return false;
  }
};

/** Delete a file silently — ignores errors if the file does not exist. */
export const quietUnlink = (filePath: string): void => {
  try {
    fs.unlinkSync(filePath);
  } catch {
    /* File does not exist — ignore */
  }
};