import { createLogger, getTempDir } from '@paper-gen/core';
import { buildStoragePath, buildStorageDir } from '@paper-gen/storage';
import { readFile, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { exec } from 'node:child_process';
import { promisify } from 'node:util';
import { tiffToGrayRaw, getTiffDimensions, trapPlates, cleanupTrappedPlates, type TrapConfig } from '@paper-gen/imaging';
import { fetchPrintControl, type PrintControlTarget } from '../lib/print-control.js';
import { storage } from '../lib/storage.js';
import { parseOutputTarget, buildFilename, updateStatus, updateStatusWithError, sleep } from '../lib/output-target.js';

const logger = createLogger('Tiff');
const execAsync = promisify(exec);

const TIFF_DPI = 1200;
const TIFF_LPI = 100;
const ICC_PROFILE_CMYK = 'WAN-IFRAnewspaper26v5.icc';
const ICC_PROFILE_GRAY = 'WAN-IFRAnewspaper26v5_gr.icc';

/**
 * 스크리닝 모드.
 *
 * - **fixed**: 고정 각도 + 단일 주파수(`TIFF_LPI`). 전통적 AM 스크리닝.
 *   Ghostscript가 무리수 탄젠트 각도(15°/75°)를 가장 가까운 유리 분수로 반올림하여
 *   최대 3.4° 오차 발생, 로제트 패턴 불안정 → 모아레 가시성 증가.
 * - **rational-tangent**: 유리 탄젠트 정확 각도 + 판별 최적화 주파수.
 *   atan(h/w)로 디지털 격자에서 반올림 없이 정확히 구현 가능한 각도 사용.
 *   Yellow 주파수 +8% 오프셋으로 Yellow 모아레 억제.
 *   ISO 12647-3 신문 스크리닝 권장 방식.
 *
 * 기본값은 `rational-tangent`. 고정 각도로 되돌리려면 `SCREENING_MODE = 'fixed'`로 변경.
 */
type ScreeningMode = 'fixed' | 'rational-tangent';
const SCREENING_MODE: ScreeningMode = 'rational-tangent';

/**
 * Captrap 트래핑 오프셋 (픽셀 단위, 1200 DPI 기준).
 *
 * 웹 오프셋 신문용 100 LPI 표준 트랩 폭 0.15mm를 목표로,
 * 1200 DPI에서 0.15mm ≈ 7.1px. Captrap의 TrapX/TrapY는 트랩 폭의 절반에 해당하므로
 * 4px 지정 시 실제 트랩 폭 ≈ 0.17mm (약간 보수적).
 *
 * 신문 용지의 26% 도트 게인이 작은 갭을 자체 보완하므로 과도한 트랩은 불필요.
 * BlackText/KPreserve/Overprint로 K 판 경계는 이미 보호되어 있어 C/M/Y 경계 보완용.
 */
const TRAP_X_PIXELS = 4;
const TRAP_Y_PIXELS = 4;

/** Post-separation trap radius (ImageMagick Diamond:N). N=3 ≈ 7px at 1200 DPI (0.15mm). */
const TRAP_RADIUS = 3;

/**
 * CMYK 잉크 처리 순서 (어두운 색 → 밝은 색).
 *
 * Captrap은 이 순서대로 각 채널을 처리하며, 밝은 색이 어두운 색 방향으로 퍼지도록
 * 트랩을 생성한다. 인덱스: 0=C, 1=M, 2=Y, 3=K.
 * `[3 1 0 2]` = K → M → C → Y 순서 (K가 가장 어둡고 Y가 가장 밝음).
 */
const CMYK_TRAP_ORDER = '[3 1 0 2]';

const DOT_SHAPE = '{ abs exch abs 2 copy add 1 gt { 1 sub dup mul exch 1 sub dup mul add 1 sub } { dup mul exch dup mul add 1 exch sub } ifelse }';

type Plate = {
  name: string;
  short: string;
  /** fixed 모드에서 사용할 고정 각도 (도 단위). */
  angle: number;
  /** rational-tangent 모드에서 사용할 정확 각도 (도 단위). atan(h/w)로 계산. */
  rtAngle: number;
  /** rational-tangent 모드에서 사용할 주파수 (LPI). 셀 크기 = DPI / 주파수. */
  rtFrequency: number;
};

const CMYK_PLATES: Plate[] = [
  // fixed 모드: C=75, M=45, Y=0, K=15 (Euclidean dot)
  // rational-tangent 모드: 1200 DPI 기준
  //   C: atan(11/3)=74.74°, 셀 11×3, 주파수=1200/sqrt(121+9)=105.2 LPI
  //   M: 45° 정확 (atan 1/1), 8×8 셀, 주파수=1200/(8√2)=106.07 LPI
  //   Y: 0° 정확, 주파수 +8% 오프셋=108 LPI (Yellow 모아레 억제)
  //   K: atan(3/11)=15.26°, 셀 11×3, 주파수=105.2 LPI
  { name: 'Cyan', short: 'C', angle: 75, rtAngle: 74.74, rtFrequency: 105.2 },
  { name: 'Magenta', short: 'M', angle: 45, rtAngle: 45.0, rtFrequency: 106.07 },
  { name: 'Yellow', short: 'Y', angle: 0, rtAngle: 0.0, rtFrequency: 108.0 },
  { name: 'Black', short: 'K', angle: 15, rtAngle: 15.26, rtFrequency: 105.2 },
];

/* C: 75, M: 45, Y: 0, K: 15, Dot Shape: 'Euclidean' */

const GRAY_PLATES: Plate[] = [
  { name: 'Black', short: 'B', angle: 15, rtAngle: 15.26, rtFrequency: 105.2 },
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
  /** Captrap 잉크 처리 순서 (PostScript 배열 리터럴 문자열). undefined 시 트래핑 비활성. */
  trapOrder: string | null;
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
    // TrapX/TrapY disabled: tiffsep does not support in-RIP trapping.
    // These parameters only work with downscaler-based devices (tiffscaled*),
    // not tiffsep. Enabling them causes blank (white) TIFF output at 1200 DPI.
    // See: packages/imaging trap strategy research (2026-08).
    //    `-dTrapX=${TRAP_X_PIXELS}`,
    //    `-dTrapY=${TRAP_Y_PIXELS}`,
  ],
  trapOrder: CMYK_TRAP_ORDER,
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
  // TrapX/TrapY/TrapOrder: 단일 판이므로 트래핑 대상 없음.
  extraSepArgs: [
    '-dBlackText=true',
  ],
  trapOrder: null,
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
 * 지정된 각도(angle)와 LPI(frequency)로 망점화한 뒤 `tiffg4` 압축 TIFF로 출력한다.
 *
 * @param colorName    - 판 이름 (예: `Cyan`, `Black`)
 * @param angle        - 망점 각도 (도 단위)
 * @param frequency    - 망점 주파수 (LPI). fixed 모드는 `TIFF_LPI`, rational-tangent 모드는 판별 최적화 값.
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
    ...(mode.trapOrder !== null
      ? ['-c', `"<< /TrapOrder ${mode.trapOrder} >> setpagedevice"`]
      : []),
    '-f', `"${inputPdfPath}"`,
  ].join(' ');

  await execAsync(gsSepCmd);

  // --- Step 1.5: Post-separation trapping (CMYK only) ---
  let trappedPlatePaths: { Cyan: string; Magenta: string; Yellow: string; Black: string } | null = null;
  let originalPlatePaths: { Cyan: string; Magenta: string; Yellow: string; Black: string } | null = null;

  if (mode === CMYK_MODE) {
    logger.log('Step 1.5: Post-separation trapping', { uid: target.uid, trapRadius: TRAP_RADIUS });

    const cyanSrc = CMYK_MODE.getPlateSrc(workDir, CMYK_PLATES[0]!);
    const magentaSrc = CMYK_MODE.getPlateSrc(workDir, CMYK_PLATES[1]!);
    const yellowSrc = CMYK_MODE.getPlateSrc(workDir, CMYK_PLATES[2]!);
    const blackSrc = CMYK_MODE.getPlateSrc(workDir, CMYK_PLATES[3]!);

    originalPlatePaths = { Cyan: cyanSrc, Magenta: magentaSrc, Yellow: yellowSrc, Black: blackSrc };

    const trapConfig: TrapConfig = {
      cmykPlates: { Cyan: cyanSrc, Magenta: magentaSrc, Yellow: yellowSrc, Black: blackSrc },
      trapRadius: TRAP_RADIUS,
      workDir,
    };

    trappedPlatePaths = await trapPlates(trapConfig);
  }

  logger.log('Step 2: RAW extraction (ImageMagick)', { uid: target.uid });
  for (const plate of mode.plates) {
    const src = (trappedPlatePaths && mode === CMYK_MODE)
      ? trappedPlatePaths[plate.short === 'C' ? 'Cyan' : plate.short === 'M' ? 'Magenta' : plate.short === 'Y' ? 'Yellow' : 'Black']
      : mode.getPlateSrc(workDir, plate);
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

  logger.log('Step 3: Halftoning (screening)', { uid: target.uid, screeningMode: SCREENING_MODE });
  const { width, height } = await getTiffDimensions(join(workDir, 'temp_plate.tif'));

  const tempOutputPrefix = join(tempDir, `tiff_out_${target.uid}`);

  await Promise.all(
    mode.plates.map((p) => {
      const angle = SCREENING_MODE === 'rational-tangent' ? p.rtAngle : p.angle;
      const frequency = SCREENING_MODE === 'rational-tangent' ? p.rtFrequency : TIFF_LPI;
      return processPlate(p.name, angle, frequency, workDir, width, height, tempOutputPrefix);
    }),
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

  if (trappedPlatePaths && originalPlatePaths) {
    await cleanupTrappedPlates(trappedPlatePaths, originalPlatePaths);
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