import { exec } from 'node:child_process';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import { extractAlphaMaskToSvg, extractClippingPathToSvg } from './extract-svg.js';
import { isFileValid, quietUnlink } from './utils.js';

const execAsync = promisify(exec);

export const imageToMaskedPng = async (inputPath: string, targetPath?: string): Promise<string> => {
  const outputPngPath = targetPath
    ? targetPath
    : `masked_${randomUUID()}.png`;

  let svgPathFile: string | null = null;

  try {
    svgPathFile = await extractClippingPathToSvg(inputPath);
    if (!svgPathFile) {
      svgPathFile = await extractAlphaMaskToSvg(inputPath);
    }

    let magickCmd: string;

    if (svgPathFile) {
      magickCmd = [
        `magick`,
        `"${inputPath}[0]"`,
        `\\( "${svgPathFile}" -negate \\)`,
        `-alpha off`,
        `-compose CopyOpacity`,
        `-composite`,
        `-define png:compression-filter=5`,
        `-define png:compression-level=9`,
        `-define png:compression-strategy=1`,
        `"${outputPngPath}"`,
      ].join(' ');
    } else {
      magickCmd = `magick "${inputPath}[0]" "${outputPngPath}"`;
    }

    await execAsync(magickCmd);

    if (!isFileValid(outputPngPath)) {
      throw new Error('PNG generation failed.');
    }

    return outputPngPath;
  } catch (error) {
    if (!targetPath) quietUnlink(outputPngPath);
    throw error;
  } finally {
    if (svgPathFile) quietUnlink(svgPathFile);
  }
};