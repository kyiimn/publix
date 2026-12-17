/**
 * TIFF 분판 파이프라인 — tiff2 모드 (자체 composite 트래핑 엔진).
 *
 * tiff.ts (CapTrap 모드)와 병렬로 존재하는 대체 파이프라인.
 * Ghostscript CapTrap 대신 자체 트래핑 엔진을 사용하여:
 *
 * - **Step limit**: ND 차이가 임계값 이하인 경계는 트래핑 생략
 * - **Centerline trap**: ND가 유사한 경계는 양쪽 반씩 spread
 * - **K keepaway**: K ≥ 90% 영역에서 CMY support 색상 choke
 *
 * 파이프라인:
 *   Step 1: tiffscaled32 (TrapX=0, CapTrap 비활성) → CMYK composite TIFF
 *   Step 1.5: trapCompositeCmyk (자체 트래핑 엔진) → 4× 8-bit grayscale TIFF
 *   Step 2: tiffToGrayRaw → raw 8-bit
 *   Step 3: Ghostscript halftone → 1-bit TIFF
 *
 * `tiff` 모드(CapTrap)와 `tiff2` 모드(자체 엔진)는 CLI 인자로 선택한다.
 */

import { createLogger, getTempDir } from '@publix/core';
import { buildStoragePath, buildStorageDir } from '@publix/cts-storage';
import { readFile, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { exec } from 'node:child_process';
import { promisify } from 'node:util';
import { tiffToGrayRaw, getTiffDimensions, trapCompositeCmyk } from '@publix/imaging';
import { fetchPrintControl, type PrintControlTarget } from '../lib/print-control.js';
import { storage } from '../lib/storage.js';
import { parseOutputTarget, buildFilename, updateStatus, updateStatusWithError, sleep } from '../lib/output-target.js';

const logger = createLogger('Tiff2');
const execAsync = promisify(exec);

/**
 * 출력 해상도 (DPI). tiff.ts 와 동일 값.
 * 1200 DPI = 신문 웹 오프셋 표준 (SNAP 권장).
 */
const TIFF_DPI = 1200;

/**
 * 망점 주파수 (LPI). tiff.ts 와 동일 값.
 * 100 LPI = ISO 12647-3 신문 표준.
 */
const TIFF_LPI = 100;

const ICC_PROFILE_CMYK = 'WAN-IFRAnewspaper26v5.icc';
const ICC_PROFILE_GRAY = 'WAN-IFRAnewspaper26v5_gr.icc';

/**
 * 스크리닝 모드. tiff.ts 와 동일.
 */
type ScreeningMode = 'fixed' | 'rational-tangent';
const SCREENING_MODE: ScreeningMode = 'rational-tangent';

/**
 * 자체 트래핑 엔진의 트랩 폭 (픽셀).
 * 7px ≈ 0.15mm at 1200 DPI.
 */
const TRAP_WIDTH = 7;

/**
 * 망점 형태 (Elliptical). tiff.ts 와 동일.
 */
const DOT_SHAPE = '{ abs exch abs 2 copy add 1 gt { 1 sub dup mul exch 1 sub dup mul 0.8 mul add 1 sub } { dup mul exch dup mul 0.8 mul add 1 exch sub } ifelse }';

type Plate = {
  name: string;
  short: string;
  angle: number;
  rtAngle: number;
  rtFrequency: number;
};

const CMYK_PLATES: Plate[] = [
  { name: 'Cyan', short: 'C', angle: 75, rtAngle: 74.74, rtFrequency: 105.2 },
  { name: 'Magenta', short: 'M', angle: 45, rtAngle: 45.0, rtFrequency: 106.07 },
  { name: 'Yellow', short: 'Y', angle: 0, rtAngle: 0.0, rtFrequency: 120.0 },
  { name: 'Black', short: 'K', angle: 15, rtAngle: 15.26, rtFrequency: 105.2 },
];

const GRAY_PLATES: Plate[] = [
  { name: 'Black', short: 'B', angle: 15, rtAngle: 15.26, rtFrequency: 105.2 },
];

type ColorMode = {
  plates: Plate[];
  outputIccProfile: string;
  inputCmykIccProfile: string;
  device: string;
  extraSepArgs: string[];
  getPlateSrc: (workDir: string, plate: Plate) => string;
  deleteSrcAfterExtract: boolean;
};

/**
 * CMYK 모드: tiffscaled32 (CapTrap 비활성) + 자체 트래핑 엔진.
 *
 * TrapX/TrapY=0 으로 CapTrap을 끄고, Step 1.5에서 trapCompositeCmyk 가
 * ND 기반 트래핑을 수행한다.
 */
const CMYK_MODE: ColorMode = {
  plates: CMYK_PLATES,
  outputIccProfile: ICC_PROFILE_CMYK,
  inputCmykIccProfile: ICC_PROFILE_CMYK,
  device: 'tiffscaled32',
  extraSepArgs: [
    '-dBlackText=true',
    '-dKPreserve=2',
    '-dOverprint=/enable',
    '-dOPM=1',
    '-dDownScaleFactor=1',
  ],
  getPlateSrc: (workDir, plate) => join(workDir, `temp_plate_${plate.name}.tif`),
  deleteSrcAfterExtract: true,
};

const GRAY_MODE: ColorMode = {
  plates: GRAY_PLATES,
  outputIccProfile: ICC_PROFILE_GRAY,
  inputCmykIccProfile: ICC_PROFILE_CMYK,
  device: 'tiffgray',
  extraSepArgs: [
    '-dBlackText=true',
  ],
  getPlateSrc: (workDir) => join(workDir, 'temp_plate.tif'),
  deleteSrcAfterExtract: false,
};

const selectColorMode = (colorType: PrintControlTarget['colorType']): ColorMode =>
  colorType === 'GRAY' ? GRAY_MODE : CMYK_MODE;

/**
 * 단일 판에 대해 1-bit halftoned TIFF를 생성한다.
 *
 * tiff.ts 의 processPlate 와 동일 로직.
 */
const processPlate = async (
  colorName: string,
  angle: number,
  frequency: number,
  workDir: string,
  width: number,
  height: number,
  outputPrefix: string,
): Promise<void> => {
  const inFile = join(workDir, `temp_plate_${colorName}.gray`);
  const outFile = `${outputPrefix}_${colorName}.tif`;

  const psCode = `
    <</HalftoneType 1 /Frequency ${frequency} /Angle ${angle} /SpotFunction ${DOT_SHAPE} >> sethalftone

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
 * press-PDF를 받아 자체 트래핑 엔진으로 분판 TIFF를 생성한다.
 *
 * CMYK 모드: tiffscaled32 (CapTrap 비활성) → composite 트래핑 → 4판 1-bit TIFF.
 * GRAY 모드: tiffgray → 1판 1-bit TIFF.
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
  const workDir = join(tempDir, `tiff2_work_${target.uid}`);
  await execAsync(`mkdir -p "${workDir}"`);
  await execAsync(`rm -f "${workDir}"/*`);

  const outputIccPath = join(process.cwd(), 'icc', mode.outputIccProfile);
  const inputCmykIccPath = join(process.cwd(), 'icc', mode.inputCmykIccProfile);

  logger.log('Step 1: Contone rendering (no CapTrap)', {
    uid: target.uid,
    device: mode.device,
    colorType: target.colorType,
  });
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
    `-sOutputFile="${join(workDir, 'temp_composite.tif')}"`,
    '-f', `"${inputPdfPath}"`,
  ].join(' ');

  await execAsync(gsSepCmd);

  // --- Step 1.5: Composite trapping (CMYK only) ---
  let platePaths: { C: string; M: string; Y: string; K: string } | null = null;

  if (mode === CMYK_MODE) {
    logger.log('Step 1.5: Composite trapping (custom engine)', {
      uid: target.uid,
      trapWidth: TRAP_WIDTH,
    });

    platePaths = await trapCompositeCmyk({
      compositePath: join(workDir, 'temp_composite.tif'),
      workDir,
      trapWidth: TRAP_WIDTH,
    });

    // Remove composite after trapping
    await unlink(join(workDir, 'temp_composite.tif')).catch(() => {});
  }

  // --- Step 2: RAW extraction ---
  logger.log('Step 2: RAW extraction (ImageMagick)', { uid: target.uid });

  if (mode === CMYK_MODE && platePaths) {
    const channelToPlate: Record<string, string> = {
      C: platePaths.C,
      M: platePaths.M,
      Y: platePaths.Y,
      K: platePaths.K,
    };
    for (const plate of mode.plates) {
      const src = channelToPlate[plate.short] ?? mode.getPlateSrc(workDir, plate);
      const dst = join(workDir, `temp_plate_${plate.name}.gray`);
      try {
        await tiffToGrayRaw(src, dst);
        if (mode.deleteSrcAfterExtract) {
          await unlink(src).catch(() => {});
        }
      } catch {
        await execAsync(`touch "${dst}"`);
      }
    }
  } else {
    for (const plate of mode.plates) {
      const src = mode.getPlateSrc(workDir, plate);
      const dst = join(workDir, `temp_plate_${plate.name}.gray`);
      try {
        await tiffToGrayRaw(src, dst);
        if (mode.deleteSrcAfterExtract) {
          await unlink(src).catch(() => {});
        }
      } catch {
        await execAsync(`touch "${dst}"`);
      }
    }
  }

  // --- Step 3: Halftoning ---
  logger.log('Step 3: Halftoning (screening)', { uid: target.uid, screeningMode: SCREENING_MODE });
  const firstCmykPlate = CMYK_PLATES[0];
  const dimPath = mode === CMYK_MODE && firstCmykPlate !== undefined
    ? join(workDir, `temp_plate_${firstCmykPlate.name}.tif`)
    : join(workDir, 'temp_plate.tif');
  const { width, height } = await getTiffDimensions(dimPath);

  const tempOutputPrefix = join(tempDir, `tiff2_out_${target.uid}`);

  await Promise.all(
    mode.plates.map((p) => {
      const angle = SCREENING_MODE === 'rational-tangent' ? p.rtAngle : p.angle;
      const frequency = SCREENING_MODE === 'rational-tangent' ? p.rtFrequency : TIFF_LPI;
      return processPlate(p.name, angle, frequency, workDir, width, height, tempOutputPrefix);
    }),
  );

  await execAsync(`rm -rf "${workDir}"`);

  // --- Step 4: Output ---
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
  logger.log('TIFF generation complete (tiff2)', { uid: target.uid, colorType: target.colorType });
};

export const runTiff2 = async (): Promise<void> => {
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