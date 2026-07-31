import { exec } from 'node:child_process';
import { promisify } from 'node:util';
import { createLogger } from '@paper-gen/core';

const logger = createLogger('ConvertPdf');
const execPromise = promisify(exec);

export const processConvertPDF = async (inputPath: string, outputPath: string): Promise<void> => {
  const gsCmd = process.platform === 'win32' ? 'gswin64c' : 'gs';

  const cmd: string[] = [];
  cmd.push(`${gsCmd}`);
  cmd.push(`-o "${outputPath}"`);
  cmd.push(`-sDEVICE=pdfwrite`);
  cmd.push(`-dPDFSETTINGS=/prepress`);
  cmd.push(`-dProcessColorModel=/DeviceCMYK`);
  cmd.push(`-sColorConversionStrategy=CMYK`);
  cmd.push(`-sColorConversionStrategyForImages=CMYK`);
  cmd.push(`-dPreserveBlack=true`);
  cmd.push(`-dUCRandGCR`);
  cmd.push(`-f "${inputPath}"`);

  try {
    await execPromise(cmd.join(' '));
    logger.log(`Success! Final print-ready PDF: ${outputPath}`);
  } catch (error) {
    logger.error('Ghostscript error — make sure Ghostscript is installed and in your PATH.');
    throw error;
  }
};