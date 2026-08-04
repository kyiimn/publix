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
const ICC_PROFILE_CMYK = 'WAN-IFRAnewspaper26v5.icc';
const ICC_PROFILE_GRAY = 'WAN-IFRAnewspaper26v5_gr.icc';

const DOT_SHAPE = '{ abs exch abs 2 copy add 1 gt { 1 sub dup mul exch 1 sub dup mul add 1 sub } { dup mul exch dup mul add 1 exch sub } ifelse }';

type Plate = { name: string; short: string; angle: number };

const CMYK_PLATES: Plate[] = [
  { name: 'Cyan', short: 'C', angle: 15 },
  { name: 'Magenta', short: 'M', angle: 75 },
  { name: 'Yellow', short: 'Y', angle: 0 },
  { name: 'Black', short: 'K', angle: 45 },
];

/* C: 75, M: 45, Y: 0, K: 15, Dot Shape: 'Euclidean' */

const GRAY_PLATES: Plate[] = [
  { name: 'Black', short: 'B', angle: 45 },
];

/**
 * TIFF 분판의 색상 모드 설정.
 *
 * - **CMYK**: `tiffsep` 장치로 4판(C/M/Y/K) 분리, CMYK ICC 프로파일 적용.
 * - **GRAY**: `tiffgray` 장치로 단일 흑백판(B) 변환, GRAY ICC 프로파일 적용.
 *
 * @property plates            - 출력할 판 목록 (CMYK는 4판, GRAY는 1판).
 * @property outputIccProfile  - 출력 장치의 ICC 프로파일 파일명.
 * @property inputCmykIccProfile - 입력 PDF의 CMYK 데이터를 해석하기 위한 ICC 프로파일 파일명.
 * @property device            - Step 1에서 사용할 Ghostscript 장치 (`tiffsep` 또는 `tiffgray`).
 * @property extraSepArgs      - Step 1에서 색상 모드별로 추가할 Ghostscript 인자.
 * @property getPlateSrc       - Step 2에서 각 판의 원본 TIFF 경로를 반환하는 함수.
 * @property deleteSrcAfterExtract - Step 2 추출 후 원본 TIFF 삭제 여부.
 */
type ColorMode = {
  plates: Plate[];
  outputIccProfile: string;
  inputCmykIccProfile: string;
  device: string;
  extraSepArgs: string[];
  getPlateSrc: (workDir: string, plate: Plate) => string;
  deleteSrcAfterExtract: boolean;
};

const CMYK_MODE: ColorMode = {
  plates: CMYK_PLATES,
  outputIccProfile: ICC_PROFILE_CMYK,
  inputCmykIccProfile: ICC_PROFILE_CMYK,
  device: 'tiffsep',
  extraSepArgs: [
    '-dBlackText=true',
    '-dKPreserve=2',
    '-dOverprint=/enable',
    '-dOPM=1',
  ],
  getPlateSrc: (workDir, plate) => join(workDir, `temp_plate(${plate.name}).tif`),
  deleteSrcAfterExtract: true,
};

const GRAY_MODE: ColorMode = {
  plates: GRAY_PLATES,
  outputIccProfile: ICC_PROFILE_GRAY,
  inputCmykIccProfile: ICC_PROFILE_CMYK,
  device: 'tiffgray',
  // BlackText: 검은 글자를 ICC 변환하지 않고 순흑(255)으로 렌더 — GRAY에서도 필수.
  // KPreserve/Overprint/OPM: CMYK 4판 분리에만 의미 있으므로 제외.
  extraSepArgs: [
    '-dBlackText=true',
  ],
  getPlateSrc: (workDir) => join(workDir, 'temp_plate.tif'),
  deleteSrcAfterExtract: false,
};

/**
 * `colorType`에 따라 TIFF 분판 색상 모드를 선택한다.
 *
 * `GRAY`인 경우에만 흑백 단일 판 모드를 사용하고,
 * 그 외(`CMYK`, `RGB`)는 기존 CMYK 4판 분리를 유지한다.
 *
 * @param colorType - PrintControl의 `colorType` 필드
 * @returns 해당 색상 모드의 {@link ColorMode} 설정
 *
 * @example
 * ```ts
 * const mode = selectColorMode('GRAY');  // → GRAY_MODE (단일 B 판)
 * const mode = selectColorMode('CMYK');  // → CMYK_MODE (C/M/Y/K 4판)
 * ```
 */
const selectColorMode = (colorType: PrintControlTarget['colorType']): ColorMode =>
  colorType === 'GRAY' ? GRAY_MODE : CMYK_MODE;

/**
 * 단일 판에 대해 1-bit halftoned TIFF를 생성한다.
 *
 * `workDir` 내의 `temp_plate_{colorName}.gray` 원시 데이터를 읽어
 * 지정된 각도(angle)와 LPI로 망점화한 뒤 `tiffg4` 압축 TIFF로 출력한다.
 *
 * @param colorName    - 판 이름 (예: `Cyan`, `Black`)
 * @param angle        - 망점 각도 (도 단위)
 * @param workDir      - 임시 작업 디렉토리
 * @param width        - 출력 픽셀 너비
 * @param height       - 출력 픽셀 높이
 * @param outputPrefix - 출력 파일 접두사 (`{prefix}_{colorName}.tif` 형식으로 저장)
 * @returns {Promise<void>}
 * @throws Ghostscript 실행 실패 시 예외 발생
 */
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

/**
 * press-PDF를 받아 색상 모드에 따라 분판 TIFF를 생성한다.
 *
 * CMYK 모드: 4판(C/M/Y/K) 1-bit TIFF 생성, CMYK ICC 프로파일 적용.
 * GRAY 모드: 1판(B) 1-bit TIFF 생성, GRAY ICC 프로파일 적용.
 *
 * @param target - PrintControl 작업 대상
 * @returns {Promise<void>}
 * @throws 각 단계에서 Ghostscript/ImageMagick 실행 실패 시 예외 발생
 */
const generateTiffPlates = async (target: PrintControlTarget): Promise<void> => {
  await updateStatus(target.uid, 'TIFF_GEN', target.version);

  const mode = selectColorMode(target.colorType);

  const pressPdfPath = buildStoragePath('press-pdf', target.companyUid, target.uid, 'pdf', { pubDate: target.pubDate });
  const inputPdfPath = storage.getPath(pressPdfPath);

  const tempDir = await getTempDir();
  const workDir = join(tempDir, `tiff_work_${target.uid}`);
  await execAsync(`mkdir -p "${workDir}"`);
  await execAsync(`rm -f "${workDir}"/*`);

  const outputIccPath = join(process.cwd(), 'icc', mode.outputIccProfile);
  const inputCmykIccPath = join(process.cwd(), 'icc', mode.inputCmykIccProfile);

  logger.log('Step 1: Contone separation', { uid: target.uid, device: mode.device, colorType: target.colorType });
  const gsSepCmd = [
    'gs',
    `-sDEVICE=${mode.device}`,
    '-dNOPAUSE -dBATCH -dNOSAFER',
    `-r${TIFF_DPI}`,
    '-dTextAlphaBits=1',
    '-dGraphicsAlphaBits=1',
    '-sCompression=lzw',
    `-sDefaultCMYKProfile="${inputCmykIccPath}"`,
    `-sOutputICCProfile="${outputIccPath}"`,
    '-dRenderIntent=1',
    '-dUseCIEColor=true',
    ...mode.extraSepArgs,
    `-sOutputFile="${join(workDir, 'temp_plate.tif')}"`,
    '-f', `"${inputPdfPath}"`,
  ].join(' ');

  await execAsync(gsSepCmd);

  logger.log('Step 2: RAW extraction (ImageMagick)', { uid: target.uid });
  for (const plate of mode.plates) {
    const src = mode.getPlateSrc(workDir, plate);
    const dst = join(workDir, `temp_plate_${plate.name}.gray`);
    try {
      await execAsync(`magick "${src}" -depth 8 gray:"${dst}"`);
      if (mode.deleteSrcAfterExtract) {
        await execAsync(`rm -f "${src}"`);
      }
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
    mode.plates.map((p) => processPlate(p.name, p.angle, workDir, width, height, tempOutputPrefix)),
  );

  await execAsync(`rm -rf "${workDir}"`);

  if (target.output?.enableTiff === true) {
    const parsed = parseOutputTarget(target.output.tiffTarget);
    if (parsed !== null && parsed.type === 'LOCAL') {
      const baseFilename = buildFilename(target, parsed.filename);
      for (const plate of mode.plates) {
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

  for (const plate of mode.plates) {
    const plateFile = `${tempOutputPrefix}_${plate.name}.tif`;
    try {
      await execAsync(`rm -f "${plateFile}"`);
    } catch { /* ignore */ }
  }

  await updateStatus(target.uid, 'COMPLETE', target.version, { psAt: new Date() });
  logger.log('TIFF generation complete', { uid: target.uid, colorType: target.colorType });
};

export const runTiff = async (): Promise<void> => {
  for (; ;) {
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