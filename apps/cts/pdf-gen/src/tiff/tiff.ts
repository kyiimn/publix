import { createLogger, getTempDir, quietUnlinkAsync } from '@publix/core';
import { buildStoragePath, buildStorageDir } from '@publix/cts-storage';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { tiffToGrayRaw, getTiffDimensions } from '@publix/imaging';
import { fetchPrintControl, type PrintControlTarget } from '../lib/print-control.js';
import { storage } from '../lib/storage.js';
import { parseOutputTarget, buildFilename, updateStatus, updateStatusWithError, sleep } from '../lib/output-target.js';
import { resolveTiffIccPaths } from '../lib/tiff-icc.js';
import { resolveExecLimits } from '../lib/exec-limits.js';

const logger = createLogger('Tiff');
const execFileAsync = promisify(execFile);

/** Ghostscript/ImageMagick 실행 타임아웃 기본값 (ms). */
const DEFAULT_TIFF_EXEC_TIMEOUT_MS = 5 * 60 * 1000;
/** Ghostscript/ImageMagick 출력 버퍼 기본 상한 (bytes). */
const DEFAULT_TIFF_EXEC_MAX_BUFFER_BYTES = 16 * 1024 * 1024;
const TIFF_EXEC_TIMEOUT_ENV = 'TIFF_EXEC_TIMEOUT_MS';
const TIFF_EXEC_MAX_BUFFER_ENV = 'TIFF_EXEC_MAX_BUFFER_BYTES';

const getTiffExecOptions = () => resolveExecLimits({
  timeoutEnv: TIFF_EXEC_TIMEOUT_ENV,
  maxBufferEnv: TIFF_EXEC_MAX_BUFFER_ENV,
  defaultTimeoutMs: DEFAULT_TIFF_EXEC_TIMEOUT_MS,
  defaultMaxBufferBytes: DEFAULT_TIFF_EXEC_MAX_BUFFER_BYTES,
  logger,
});

/**
 * Escapes a path for use inside a PostScript literal string.
 *
 * @param value - Raw filesystem path.
 * @returns PostScript-safe string contents (without surrounding parentheses).
 * @throws {Error} When the path contains a NUL byte.
 */
const escapePostScriptString = (value: string): string => {
  if (value.includes('\0')) {
    throw new Error('Unsafe PostScript path containing NUL byte');
  }
  return value
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)')
    .replace(/\r/g, '\\r')
    .replace(/\n/g, '\\n');
};

/**
 * 출력 해상도 (DPI).
 *
 * 1200 DPI = 신문 웹 오프셋 표준 (SNAP 권장).
 * 셀 크기 = DPI / LPI. 1200/100 = 12px/cell → 144 톤 레벨.
 * 1500 DPI 로 올리면 15px/cell → 225 레벨 (톤 손실 감소).
 */
const TIFF_DPI = 1200;

/**
 * 망점 주파수 (LPI).
 *
 * 100 LPI = ISO 12647-3 신문 표준.
 * 85 LPI = SNAP 권장 (셀 14px → 196 레벨, 모아레 위험 감소).
 * 값을 변경하면 fixed 모드의 모든 판 주파수가 이 값으로 설정된다.
 * rational-tangent 모드는 판별 최적화 주파수를 사용하므로 이 값은 참조용이다.
 */
const TIFF_LPI = 100;

/**
 * 스크리닝 모드.
 *
 * - **fixed**: 고정 각도 + 단일 주파수(`TIFF_LPI`). 전통적 AM 스크리닝.
 *   Ghostscript가 무리수 탄젠트 각도(15°/75°)를 가장 가까운 유리 분수로 반올림하여
 *   최대 3.4° 오차 발생, 로제트 패턴 불안정 → 모아레 가시성 증가.
 * - **rational-tangent**: 유리 탄젠트 정확 각도 + 판별 최적화 주파수.
 *   atan(h/w)로 디지털 격자에서 반올림 없이 정확히 구현 가능한 각도 사용.
 *   Yellow 주파수 +14% 오프셋으로 Yellow 모아레 억제.
 *   ISO 12647-3 신문 스크리닝 권장 방식.
 *
 * 기본값은 `rational-tangent`. 고정 각도로 되돌리려면 `SCREENING_MODE = 'fixed'`로 변경.
 */
type ScreeningMode = 'fixed' | 'rational-tangent';
const SCREENING_MODE: ScreeningMode = 'rational-tangent';

/**
 * Captrap 트랩 폭 (픽셀 단위).
 *
 * 웹 오프셋 신문용 100 LPI 표준 트랩 폭 0.15mm를 목표로,
 * 1200 DPI에서 0.15mm ≈ 7.1px. Captrap의 TrapX/TrapY는 트랩 폭에 해당.
 *
 * 신문 용지의 26% 도트 게인이 작은 갭을 자체 보완하므로 과도한 트랩은 불필요.
 * BlackText/KPreserve/Overprint로 K 판 경계는 이미 보호되어 있어 C/M/Y 경계 보완용.
 */
const TRAP_X_PIXELS = 7;
const TRAP_Y_PIXELS = 7;

/**
 * CMYK 잉크 처리 순서 (어두운 색 → 밝은 색).
 *
 * Captrap은 이 순서대로 각 채널을 처리하며, 밝은 색이 어두운 색 방향으로 퍼지도록
 * 트랩을 생성한다. 인덱스: 0=C, 1=M, 2=Y, 3=K.
 * `[3 1 0 2]` = K → M → C → Y 순서 (K가 가장 어둡고 Y가 가장 밝음).
 */
const CMYK_TRAP_ORDER = '[3 1 0 2]';

/**
 * 망점 형태 (SpotFunction).
 *
 * Elliptical dot: 50%에서 도트가 십자가가 아닌 타원형으로 연결되어
 * 모아레 발생 시점을 지연시키고 중간톤의 부드러움이 향상됨.
 * 신문 웹 오프셋에서 상용 RIP이 권장하는 dot shape.
 *
 * 수식: abs(x)와 abs(y) 중 큰 값에 가중치(0.8)를 적용하여
 * 십자가 연결을 지연시킨다.
 */
const DOT_SHAPE = '{ abs exch abs 2 copy add 1 gt { 1 sub dup mul exch 1 sub dup mul 0.8 mul add 1 sub } { dup mul exch dup mul 0.8 mul add 1 exch sub } ifelse }';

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
  // fixed 모드: C=75, M=45, Y=0, K=15
  // rational-tangent 모드: 1200 DPI 기준
  //   C: atan(11/3)=74.74°, 셀 11×3, 주파수=1200/sqrt(121+9)=105.2 LPI
  //   M: 45° 정확 (atan 1/1), 8×8 셀, 주파수=1200/(8√2)=106.07 LPI
  //   Y: 0° 정확, 주파수 120 LPI (+14% 오프셋, Yellow 모아레 억제)
  //   K: atan(3/11)=15.26°, 셀 11×3, 주파수=105.2 LPI
  { name: 'Cyan', short: 'C', angle: 75, rtAngle: 74.74, rtFrequency: 105.2 },
  { name: 'Magenta', short: 'M', angle: 45, rtAngle: 45.0, rtFrequency: 106.07 },
  { name: 'Yellow', short: 'Y', angle: 0, rtAngle: 0.0, rtFrequency: 120.0 },
  { name: 'Black', short: 'K', angle: 15, rtAngle: 15.26, rtFrequency: 105.2 },
];

const GRAY_PLATES: Plate[] = [
  { name: 'Black', short: 'B', angle: 15, rtAngle: 15.26, rtFrequency: 105.2 },
];

/**
 * TIFF 분판의 색상 모드 설정.
 *
 * - **CMYK**: `tiffscaled32` 장치로 CMYK composite 렌더링 + CapTrap 트래핑 후
 *   ImageMagick으로 채널 분리하여 4판(C/M/Y/K) 8-bit grayscale TIFF 생성.
 * - **GRAY**: `tiffgray` 장치로 단일 흑백판(B) 변환, GRAY ICC 프로파일 적용.
 *
 * @property plates            - 출력할 판 목록 (CMYK는 4판, GRAY는 1판).
 * @property outputIccProfile  - 출력 장치의 ICC 프로파일 파일명.
 * @property inputCmykIccProfile - 입력 PDF의 CMYK 데이터를 해석하기 위한 ICC 프로파일 파일명.
 * @property device            - Step 1에서 사용할 Ghostscript 장치.
 * @property extraSepArgs      - Step 1에서 색상 모드별로 추가할 Ghostscript 인자.
 * @property trapOrder         - Captrap 잉크 처리 순서 (PostScript 배열). null 시 트래핑 비활성.
 * @property getPlateSrc       - Step 2에서 각 판의 원본 TIFF 경로를 반환하는 함수.
 * @property deleteSrcAfterExtract - Step 2 추출 후 원본 TIFF 삭제 여부.
 */
type ColorMode = {
  plates: Plate[];
  device: string;
  extraSepArgs: string[];
  /** Captrap 잉크 처리 순서 (PostScript 배열 리터럴 문자열). null 시 트래핑 비활성. */
  trapOrder: string | null;
  getPlateSrc: (workDir: string, plate: Plate) => string;
  deleteSrcAfterExtract: boolean;
};

const CMYK_MODE: ColorMode = {
  plates: CMYK_PLATES,
  device: 'tiffscaled32',
  extraSepArgs: [
    '-dBlackText=true',
    '-dKPreserve=2',
    '-dOverprint=/enable',
    '-dOPM=1',
    `-dTrapX=${TRAP_X_PIXELS}`,
    `-dTrapY=${TRAP_Y_PIXELS}`,
    '-dDownScaleFactor=1',
  ],
  trapOrder: CMYK_TRAP_ORDER,
  getPlateSrc: (workDir, plate) => join(workDir, `temp_plate_${plate.name}.tif`),
  deleteSrcAfterExtract: true,
};

const GRAY_MODE: ColorMode = {
  plates: GRAY_PLATES,
  device: 'tiffgray',
  // BlackText: 검은 글자를 ICC 변환하지 않고 순흑(255)으로 렌더 — GRAY에서도 필수.
  // KPreserve/Overprint/OPM/TrapX/TrapY: CMYK 4판 분리에만 의미 있으므로 제외.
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

  const gsArgs = [
    '-dSAFER',
    '-sDEVICE=tiffg4',
    `-sOutputFile=${outFile}`,
    '-dNOPAUSE',
    '-dBATCH',
    `--permit-file-read=${inFile}`,
    `-r${TIFF_DPI}`,
    `-g${width}x${height}`,
    '-c', psCode,
    '-c', `(${escapePostScriptString(inFile)}) ViewImage`,
  ];

  await execFileAsync('gs', gsArgs, getTiffExecOptions());
};

/**
 * CMYK composite TIFF에서 각 채널을 분리하여 8-bit grayscale TIFF로 저장한다.
 *
 * `tiffscaled32` 장치는 CMYK 4채널을 하나의 TIFF로 출력하므로,
 * ImageMagick `-channel` 옵션으로 각 채널을 개별 파일로 분리한다.
 *
 * @param compositePath - CMYK composite TIFF 경로.
 * @param workDir       - 작업 디렉토리.
 * @param plates        - 분리할 판 목록.
 * @throws ImageMagick 실행 실패 시 예외.
 */
const separateChannels = async (
  compositePath: string,
  workDir: string,
  plates: Plate[],
): Promise<void> => {
  const channelMap: Record<string, string> = {
    Cyan: 'C',
    Magenta: 'M',
    Yellow: 'Y',
    Black: 'K',
  };

  for (const plate of plates) {
    const ch = channelMap[plate.name] ?? 'C';
    const outPath = join(workDir, `temp_plate_${plate.name}.tif`);
    await execFileAsync(
      'magick',
      [compositePath, '-channel', ch, '-separate', '+channel', outPath],
      getTiffExecOptions(),
    );
  }
};

/**
 * press-PDF를 받아 색상 모드에 따라 분판 TIFF를 생성한다.
 *
 * CMYK 모드: `tiffscaled32` 장치로 CMYK composite 렌더링 + CapTrap 트래핑 후
 * ImageMagick 채널 분리 → 4판(C/M/Y/K) 1-bit TIFF 생성.
 * GRAY 모드: `tiffgray` 장치로 단일 흑백판(B) 1-bit TIFF 생성.
 *
 * @param target - PrintControl 작업 대상
 * @returns {Promise<void>}
 * @throws 각 단계에서 Ghostscript/ImageMagick 실행 실패 시 예외 발생
 */
export const generateTiffPlates = async (target: PrintControlTarget): Promise<void> => {
  await updateStatus(target.uid, 'TIFF_GEN', target.version);

  const mode = selectColorMode(target.colorType);
  const parsedTiffTarget = target.output?.enableTiff === true
    ? parseOutputTarget(target.output.tiffTarget)
    : null;
  if (parsedTiffTarget !== null && parsedTiffTarget.type === 'FTP') {
    throw new Error(`FTP delivery target is not implemented for TIFF output (uid=${target.uid})`);
  }

  const pressPdfPath = buildStoragePath('press-pdf', target.companyUid, target.uid, 'pdf', { pubDate: target.pubDate });
  const inputPdfPath = storage.getPath(pressPdfPath);

  const tempDir = await getTempDir();
  const runId = randomUUID();
  const workDir = join(tempDir, `tiff_work_${target.uid}_${runId}`);
  const tempOutputPrefix = join(tempDir, `tiff_out_${target.uid}_${runId}`);
  const temporaryOutputFiles = mode.plates.map((plate) => `${tempOutputPrefix}_${plate.name}.tif`);
  await mkdir(workDir, { recursive: true });

  try {
    const { inputCmykIccPath, outputIccProfile: outputIccPath } = resolveTiffIccPaths(target, target.colorType);

    logger.log('Step 1: Contone rendering + in-RIP trapping', {
      uid: target.uid,
      device: mode.device,
      colorType: target.colorType,
      trapX: mode === CMYK_MODE ? TRAP_X_PIXELS : null,
      trapY: mode === CMYK_MODE ? TRAP_Y_PIXELS : null,
    });
    const gsSepArgs = [
      '-dSAFER',
      `--permit-file-read=${inputPdfPath}`,
      `--permit-file-read=${inputCmykIccPath}`,
      `--permit-file-read=${outputIccPath}`,
      `-sDEVICE=${mode.device}`,
      '-dNOPAUSE',
      '-dBATCH',
      `-r${TIFF_DPI}`,
      '-dTextAlphaBits=1',
      '-dGraphicsAlphaBits=1',
      '-sCompression=lzw',
      `-sDefaultCMYKProfile=${inputCmykIccPath}`,
      `-sOutputICCProfile=${outputIccPath}`,
      '-dRenderIntent=1',
      '-dUseCIEColor=true',
      ...mode.extraSepArgs,
      `-sOutputFile=${join(workDir, 'temp_composite.tif')}`,
      ...(mode.trapOrder !== null
        ? ['-c', `<< /TrapOrder ${mode.trapOrder} >> setpagedevice`]
        : []),
      '-f',
      inputPdfPath,
    ];

    await execFileAsync('gs', gsSepArgs, getTiffExecOptions());

    // --- Step 1.5: Channel separation (CMYK only) ---
    if (mode === CMYK_MODE) {
      logger.log('Step 1.5: Channel separation (ImageMagick)', { uid: target.uid });
      await separateChannels(join(workDir, 'temp_composite.tif'), workDir, CMYK_PLATES);
      await quietUnlinkAsync(join(workDir, 'temp_composite.tif'));
    }

    // --- Step 2: RAW extraction (ImageMagick) ---
    // Dimensions must be read before Step 2 deletes the CMYK plate sources.
    const firstPlate = mode.plates[0];
    if (firstPlate === undefined) {
      throw new Error(`TIFF color mode has no plates (uid=${target.uid})`);
    }
    const dimPath = mode.getPlateSrc(workDir, firstPlate);
    const { width, height } = await getTiffDimensions(dimPath);
    if (width <= 0 || height <= 0) {
      throw new Error(`Invalid TIFF dimensions for ${dimPath}: ${width}x${height} (uid=${target.uid})`);
    }

    logger.log('Step 2: RAW extraction (ImageMagick)', { uid: target.uid });
    for (const plate of mode.plates) {
      const src = mode.getPlateSrc(workDir, plate);
      const dst = join(workDir, `temp_plate_${plate.name}.gray`);
      try {
        await tiffToGrayRaw(src, dst);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        throw new Error(
          `Failed to extract TIFF plate ${plate.name} from ${src}: ${message} (uid=${target.uid})`,
          { cause: error },
        );
      }
      if (mode.deleteSrcAfterExtract) {
        await unlink(src).catch((error: unknown) => {
          logger.warn('Failed to remove extracted plate source', { src, error });
        });
      }
    }

    logger.log('Step 3: Halftoning (screening)', { uid: target.uid, screeningMode: SCREENING_MODE });

    await Promise.all(
      mode.plates.map((p) => {
        const angle = SCREENING_MODE === 'rational-tangent' ? p.rtAngle : p.angle;
        const frequency = SCREENING_MODE === 'rational-tangent' ? p.rtFrequency : TIFF_LPI;
        return processPlate(p.name, angle, frequency, workDir, width, height, tempOutputPrefix);
      }),
    );

    if (parsedTiffTarget !== null && parsedTiffTarget.type === 'LOCAL') {
      const baseFilename = buildFilename(target, parsedTiffTarget.filename);
      for (const plate of mode.plates) {
        const plateFile = `${tempOutputPrefix}_${plate.name}.tif`;
        const tiffBuffer = await readFile(plateFile);
        const filename = `${baseFilename}_${plate.short}.tif`;
        const outputPath = join(buildStorageDir('output', target.companyUid), 'tiff', filename);
        await storage.writeRaw(outputPath, tiffBuffer);
        logger.log('TIFF saved to output', { path: outputPath, filename });
      }
    }

    await updateStatus(target.uid, 'COMPLETE', target.version, { psAt: new Date() });
    logger.log('TIFF generation complete', { uid: target.uid, colorType: target.colorType });
  } finally {
    await Promise.all([
      rm(workDir, { recursive: true, force: true }).catch((error: unknown) => {
        logger.warn('Failed to clean TIFF work directory', { workDir, error });
      }),
      ...temporaryOutputFiles.map((plateFile) => quietUnlinkAsync(plateFile)),
    ]);
  }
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