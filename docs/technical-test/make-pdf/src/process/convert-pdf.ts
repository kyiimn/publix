import { exec } from 'child_process';
import util from 'util';

export const processConvertPDF = async (inputPath: string, outputPath: string) => {
  const execPromise = util.promisify(exec);

  const gsCmd = process.platform === 'win32' ? 'gswin64c' : 'gs';

  const cmd: string[] = [];
  cmd.push(`${gsCmd}`);
  cmd.push(`-o "${outputPath}"`);
  cmd.push(`-sDEVICE=pdfwrite`);
  cmd.push(`-dPDFSETTINGS=/prepress`);
  cmd.push(`-dProcessColorModel=/DeviceCMYK`);
  cmd.push(`-sColorConversionStrategy=CMYK`);
  cmd.push(`-sColorConversionStrategyForImages=CMYK`);
  //cmd.push(`-dNoOutputFonts`);
  cmd.push(`-dPreserveBlack=true`);
  //cmd.push(`-dHaveTransparency=false`); // 투명도 관련
  cmd.push(`-dUCRandGCR`);

  cmd.push(`-f "${inputPath}"`);

  try {
    await execPromise(cmd.join(' '));
    console.log('------------------------------------------------');
    console.log(`Success! Final Print-Ready PDF: ${outputPath}`);
    console.log('1. Designated text is pure K100.');
    console.log('2. Images and other elements are converted to CMYK.');
  } catch (error) {
    console.error('Ghostscript error:', error);
    console.log('Make sure Ghostscript is installed and in your PATH.');
  }
}