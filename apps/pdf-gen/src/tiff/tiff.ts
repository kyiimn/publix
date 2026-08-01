import { createLogger, getTempDir } from '@paper-gen/core';
import { buildStoragePath, buildStorageDir } from '@paper-gen/storage';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { exec } from 'node:child_process';
import { promisify } from 'node:util';
import { fetchPrintControl, type PrintControlTarget } from '../lib/print-control.js';
import { storage } from '../lib/storage.js';
import { parseOutputTarget, buildFilename, updateStatus, updateStatusWithError, sleep } from '../lib/output-target.js';

const logger = createLogger('Tiff');
const execAsync = promisify(exec);

const TIFF_DPI = 1200;
const TIFF_LPI = 100;
const ICC_PROFILE = 'WAN-IFRAnewspaper26v5.icc';

const DOT_SHAPE = '{ abs exch abs 2 copy add 1 gt { 1 sub dup mul exch 1 sub dup mul add 1 sub } { dup mul exch dup mul add 1 exch sub } ifelse }';

const PLATES: Array<{ name: string; short: string; angle: number }> = [
  { name: 'Cyan', short: 'C', angle: 15 },
  { name: 'Magenta', short: 'M', angle: 75 },
  { name: 'Yellow', short: 'Y', angle: 0 },
  { name: 'Black', short: 'K', angle: 45 },
];

const processPlate = async (
  colorName: string,
  angle: number,
  workDir: string,
  width: number,
  height: number,
  outputPrefix: string,
): Promise<void> => {
  const inFile = join(workDir, `temp_plate_${colorName}.gray`);
  const outFile = `${outputPrefix}_${colorName}.tif`;

  const psCode = `
    <</HalftoneType 1 /Frequency ${TIFF_LPI} /Angle ${angle} /SpotFunction ${DOT_SHAPE} >> sethalftone

    /ViewImage {
       /f exch (r) file def
       /imgWidth ${width} def
       /imgHeight ${height} def

       currentpagedevice /PageSize get aload pop scale

       10 dict begin
         /ImageType 1 def
         /Width imgWidth def
         /Height imgHeight def
         /BitsPerComponent 8 def

         /Decode [0 1] def

         /ImageMatrix [ imgWidth 0 0 imgHeight neg 0 imgHeight ] def

         /DataSource f def
         currentdict
       end

       image
       f closefile
       showpage
    } def
  `;

  const gsCmd = [
    'gs',
    '-sDEVICE=tiffg4',
    `-sOutputFile="${outFile}"`,
    '-dNOPAUSE -dBATCH -dNOSAFER',
    `-r${TIFF_DPI}`,
    `-g${width}x${height}`,
    '-c', `"${psCode}"`,
    '-c', `"(${inFile}) ViewImage"`,
  ].join(' ');

  await execAsync(gsCmd);
};

const generateTiffPlates = async (target: PrintControlTarget): Promise<void> => {
  await updateStatus(target.uid, 'TIFF_GEN', target.version);

  const pressPdfPath = buildStoragePath('press-pdf', target.companyUid, target.uid, 'pdf', { pubDate: target.pubDate });
  const inputPdfPath = storage.getPath(pressPdfPath);

  const tempDir = await getTempDir();
  const workDir = join(tempDir, `tiff_work_${target.uid}`);
  await execAsync(`mkdir -p "${workDir}"`);
  await execAsync(`rm -f "${workDir}"/*`);

  const iccPath = join(process.cwd(), 'icc', ICC_PROFILE);

  logger.log('Step 1: Contone separation (tiffsep)', { uid: target.uid });
  const gsSepCmd = [
    'gs',
    '-sDEVICE=tiffsep',
    '-dNOPAUSE -dBATCH -dNOSAFER',
    `-r${TIFF_DPI}`,
    '-dTextAlphaBits=1',
    '-dGraphicsAlphaBits=1',
    '-sCompression=lzw',
    `-sDefaultCMYKProfile="${iccPath}"`,
    `-sOutputICCProfile="${iccPath}"`,
    '-dRenderIntent=1',
    '-dBlackText=true',
    '-dKPreserve=2',
    '-dOverprint=/enable',
    '-dOPM=1',
    '-dUseCIEColor=true',
    `-sOutputFile="${join(workDir, 'temp_plate.tif')}"`,
    '-f', `"${inputPdfPath}"`,
  ].join(' ');

  await execAsync(gsSepCmd);

  logger.log('Step 2: RAW extraction (ImageMagick)', { uid: target.uid });
  for (const plate of PLATES) {
    const src = join(workDir, `temp_plate(${plate.name}).tif`);
    const dst = join(workDir, `temp_plate_${plate.name}.gray`);
    try {
      await execAsync(`magick "${src}" -depth 8 gray:"${dst}"`);
      await execAsync(`rm -f "${src}"`);
    } catch {
      await execAsync(`touch "${dst}"`);
    }
  }

  logger.log('Step 3: Halftoning (screening)', { uid: target.uid });
  const { stdout: dimStdout } = await execAsync(`magick identify -format "%w %h" "${join(workDir, 'temp_plate.tif')}"`);
  const [widthStr, heightStr] = dimStdout.trim().split(' ');
  const width = parseInt(widthStr ?? '0', 10);
  const height = parseInt(heightStr ?? '0', 10);

  if (width === 0 || height === 0) {
    throw new Error('Failed to get image dimensions');
  }

  const tempOutputPrefix = join(tempDir, `tiff_out_${target.uid}`);

  await Promise.all(
    PLATES.map((p) => processPlate(p.name, p.angle, workDir, width, height, tempOutputPrefix)),
  );

  await execAsync(`rm -rf "${workDir}"`);

  if (target.output?.enableTiff === true) {
    const parsed = parseOutputTarget(target.output.tiffTarget);
    if (parsed !== null && parsed.type === 'LOCAL') {
      const baseFilename = buildFilename(target, parsed.filename);
      for (const plate of PLATES) {
        const plateFile = `${tempOutputPrefix}_${plate.name}.tif`;
        const tiffBuffer = await readFile(plateFile);
        const filename = `${baseFilename}_${plate.short}.tif`;
        const outputPath = join(buildStorageDir('output', target.companyUid), 'tiff', filename);
        await storage.writeRaw(outputPath, tiffBuffer);
        logger.log('TIFF saved to output', { path: outputPath, filename });
      }
    } else if (parsed !== null && parsed.type === 'FTP') {
      logger.log('FTP target not yet implemented, skipping', { uid: target.uid });
    }
  }

  for (const plate of PLATES) {
    const plateFile = `${tempOutputPrefix}_${plate.name}.tif`;
    try {
      await execAsync(`rm -f "${plateFile}"`);
    } catch { /* ignore */ }
  }

  await updateStatus(target.uid, 'COMPLETE', target.version, { psAt: new Date() });
  logger.log('TIFF generation complete', { uid: target.uid });
};

export const runTiff = async (): Promise<void> => {
  for (;;) {
    const target = await fetchPrintControl('TIFF');
    if (target === null) {
      logger.log('No pending TIFF work. Waiting 30s...');
      await sleep(30_000);
      continue;
    }

    try {
      await generateTiffPlates(target);
    } catch (error) {
      logger.error('TIFF generation failed', { uid: target.uid, error });
      await updateStatusWithError(target.uid, target.version);
    }
  }
};