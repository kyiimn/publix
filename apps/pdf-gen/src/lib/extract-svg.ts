import { exec } from 'node:child_process';
import fs, { constants as fsConstants } from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { promisify } from 'node:util';
import { isFileValid, quietUnlink } from './utils.js';

const execAsync = promisify(exec);

/**
 * Extract a clipping path from an EPS/PDF file and save it as a temporary SVG.
 *
 * Priority 1: ImageMagick 8BIM clipping path extraction.
 * Priority 2: Inkscape full-vector fallback (EPS/AI/PDF/SVG only).
 *
 * @param sourceFilePath - Input EPS/PDF/AI/SVG file path.
 * @returns Path to the temporary SVG, or `null` if no vector path was found.
 *          Caller should delete the file when done.
 */
export async function extractClippingPathToSvg(sourceFilePath: string): Promise<string | null> {
  const tempFileName = `clipping_path_${Date.now()}_${Math.random().toString(36).substring(7)}.svg`;
  const destSvgPath = path.join(os.tmpdir(), tempFileName);

  try {
    fs.accessSync(sourceFilePath, fsConstants.F_OK);

    // Stage 1: ImageMagick (Photoshop Clipping Path)
    const magickCommand = `magick identify -quiet -format "%[8BIM:1999,2998]" "${sourceFilePath}" > "${destSvgPath}"`;

    try {
      await execAsync(magickCommand);
    } catch {
      /* Magick error — proceed to stage 2 */
    }

    if (isFileValid(destSvgPath)) {
      return destSvgPath;
    }

    // Stage 2: Inkscape (vector conversion fallback)
    const ext = path.extname(sourceFilePath).toLowerCase();
    const vectorExtensions = ['.eps', '.ai', '.pdf', '.svg'];

    if (!vectorExtensions.includes(ext)) {
      quietUnlink(destSvgPath);
      return null;
    }

    const inkscapeCommand = `inkscape "${sourceFilePath}" --export-type=svg --export-plain-svg --export-filename="${destSvgPath}"`;

    try {
      await execAsync(inkscapeCommand);
    } catch (error) {
      quietUnlink(destSvgPath);
      return null;
    }

    if (isFileValid(destSvgPath)) {
      const rawSvg = fs.readFileSync(destSvgPath, 'utf-8');

      const hasVectorPath = rawSvg.includes('<path') || rawSvg.includes('<polygon') || rawSvg.includes('<polyline');

      if (!hasVectorPath) {
        quietUnlink(destSvgPath);
        return null;
      }

      const cleanSvg = rawSvg
        .replace(/style="[^"]*"/g, '')
        .replace(/fill="[^"]*"/g, '')
        .replace(/stroke="[^"]*"/g, '');

      fs.writeFileSync(destSvgPath, cleanSvg);
      return destSvgPath;
    }

    quietUnlink(destSvgPath);
    return null;
  } catch (error) {
    quietUnlink(destSvgPath);
    return null;
  }
}

/**
 * Separate image channels and, if a meta/alpha channel exists beyond the
 * standard channels, convert it to a vector-mask SVG via Potrace.
 *
 * CMYK: expects 5+ channels (4 standard + meta).
 * RGB:  expects 4+ channels (3 standard + alpha).
 * Grayscale: expects 2+ channels.
 *
 * @param sourceFilePath - Input image file path.
 * @returns Path to the temporary SVG mask, or `null` if no extra channel.
 */
export async function extractAlphaMaskToSvg(sourceFilePath: string): Promise<string | null> {
  const uniqueId = `${Date.now()}_${Math.random().toString(36).substring(7)}`;
  const tempDir = path.join(os.tmpdir(), `channels_${uniqueId}`);
  const destSvgPath = path.join(os.tmpdir(), `clipping_path_${uniqueId}.svg`);

  try {
    fs.accessSync(sourceFilePath, fsConstants.F_OK);
    fs.mkdirSync(tempDir, { recursive: true });

    // Stage 1: Identify colorspace
    let colorspace = 'RGB';
    try {
      const { stdout } = await execAsync(`magick identify -format "%[colorspace]" "${sourceFilePath}[0]"`);
      colorspace = stdout.trim().toUpperCase();
    } catch {
      return null;
    }

    // Stage 2: Separate channels
    const splitCommand = `magick "${sourceFilePath}[0]" -separate "${path.join(tempDir, 'ch_%d.pbm')}"`;
    try {
      await execAsync(splitCommand);
    } catch {
      return null;
    }

    // Stage 3: Count channels and check for meta channel
    const files = fs.readdirSync(tempDir);
    const channelFiles = files
      .filter((f: string) => f.startsWith('ch_') && f.endsWith('.pbm'))
      .sort((a: string, b: string) => {
        const numA = parseInt(a.match(/(\d+)/)?.[0] ?? '0', 10);
        const numB = parseInt(b.match(/(\d+)/)?.[0] ?? '0', 10);
        return numA - numB;
      });

    const totalChannels = channelFiles.length;

    let standardChannelCount = 3; // Default: RGB
    if (colorspace.includes('CMYK')) {
      standardChannelCount = 4;
    } else if (colorspace.includes('GRAY')) {
      standardChannelCount = 1;
    }

    if (totalChannels <= standardChannelCount) {
      return null;
    }

    // Stage 4: Use the last channel (meta/alpha) as mask
    const lastChannelFile = channelFiles[channelFiles.length - 1];
    if (lastChannelFile === undefined) return null;
    const lastChannelPath = path.join(tempDir, lastChannelFile);

    const processedPbmPath = path.join(tempDir, 'processed_mask.pbm');
    const prepCommand = `magick "${lastChannelPath}" -threshold 50% -negate "${processedPbmPath}"`;

    await execAsync(prepCommand);

    const potraceCommand = `potrace "${processedPbmPath}" -s -o "${destSvgPath}"`;
    await execAsync(potraceCommand);

    if (isFileValid(destSvgPath)) return destSvgPath;

    return null;
  } catch {
    return null;
  } finally {
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      /* Ignore cleanup errors */
    }

    if (!isFileValid(destSvgPath)) quietUnlink(destSvgPath);
  }
}