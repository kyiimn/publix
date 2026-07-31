import { exec } from 'child_process';
import fs, { constants as fsConstants } from 'fs';
import * as path from 'path';
import * as os from 'os';
import { promisify } from 'util';
import { isFileValid, quietUnlink } from './utils';

const execAsync = promisify(exec);

/**
 * [함수 1] EPS 파일에서 '패스(Path)'를 추출하여 임시 SVG 파일로 저장합니다.
 * - 우선순위 1: ImageMagick을 사용해 Photoshop Clipping Path(8BIM) 추출
 * - 우선순위 2: 실패 시 Inkscape를 사용해 벡터 전체 변환
 * * @param sourceFilePath 입력 EPS 파일 경로
 * @returns 생성된 임시 SVG 파일의 경로 (실패 시 null). *사용 후 삭제 권장*
 */
export async function extractClippingPathToSvg(sourceFilePath: string): Promise<string | null> {
  // 임시 파일 경로 생성
  const tempFileName = `clipping_path_${Date.now()}_${Math.random().toString(36).substring(7)}.svg`;
  const destSvgPath = path.join(os.tmpdir(), tempFileName);

  try {
    fs.accessSync(sourceFilePath, fsConstants.F_OK);

    // ---------------------------------------------------------
    // 1단계: ImageMagick (Photoshop Clipping Path)
    // ---------------------------------------------------------
    const magickCommand = `magick identify -quiet -format "%[8BIM:1999,2998]" "${sourceFilePath}" > "${destSvgPath}"`;

    try {
      await execAsync(magickCommand);
    } catch (e) { /* Magick 에러 무시하고 2단계로 진행 */ }

    // 파일이 생성되었고 내용이 유효하면 바로 리턴
    if (isFileValid(destSvgPath)) {
      // Magick 결과는 이미 깔끔하므로 바로 경로 반환
      return destSvgPath;
    }

    // ---------------------------------------------------------
    // 2단계: Inkscape (Vector Conversion Fallback)
    // ---------------------------------------------------------
    // 확장자 확인 (대소문자 무시)
    const ext = path.extname(sourceFilePath).toLowerCase();
    const vectorExtensions = ['.eps', '.ai', '.pdf', '.svg'];

    // TIFF, JPG 등은 여기서 멈춰야 함 (안 그러면 사진이 들어간 SVG가 나옴)
    if (!vectorExtensions.includes(ext)) {
      // console.log(`[Info] ${ext} 파일은 벡터 변환 대상이 아니므로 패스 추출을 종료합니다.`);
      quietUnlink(destSvgPath);
      return null;
    }

    // 1단계 실패 시(빈 파일이거나 생성 안됨), Inkscape 시도
    const inkscapeCommand = `inkscape "${sourceFilePath}" --export-type=svg --export-plain-svg --export-filename="${destSvgPath}"`;

    try {
      await execAsync(inkscapeCommand);
    } catch (error) {
      console.error('Inkscape conversion failed:', error);
      // 찌꺼기 파일이 있을 수 있으므로 삭제 시도 후 null 리턴
      quietUnlink(destSvgPath);
      return null;
    }

    // ---------------------------------------------------------
    // [수정됨] Inkscape 결과물 유효성 검사 (투명/패스 존재 여부)
    // ---------------------------------------------------------
    if (isFileValid(destSvgPath)) {
      const rawSvg = fs.readFileSync(destSvgPath, 'utf-8');

      // [핵심 로직]
      // Inkscape는 래스터 이미지가 포함된 EPS를 변환할 때 <path> 대신 <image> 태그를 생성하거나
      // 캔버스 전체를 덮는 <rect>만 생성할 수 있습니다.
      // 따라서 <path> 태그가 없다면, 투명 배경(누끼)용 마스크로는 쓸모가 없다고 판단하여 null을 리턴합니다.
      // (단, 복잡한 도형은 <polygon>이나 <polyline>일 수도 있으므로 함께 체크)
      const hasVectorPath = rawSvg.includes('<path') || rawSvg.includes('<polygon') || rawSvg.includes('<polyline');

      if (!hasVectorPath) {
        // console.log('[Info] SVG generated but no vector paths found (likely a raster wrapper).');
        quietUnlink(destSvgPath);
        return null;
      }

      // 유효한 패스가 있다면 불필요한 스타일 제거 후 리턴
      const cleanSvg = rawSvg
        .replace(/style="[^"]*"/g, '')
        .replace(/fill="[^"]*"/g, '')
        .replace(/stroke="[^"]*"/g, '');

      fs.writeFileSync(destSvgPath, cleanSvg);
      return destSvgPath;
    }

    // 모든 시도 실패 시
    quietUnlink(destSvgPath);
    return null;

  } catch (error) {
    console.error('extractEpsPathToSvg Error:', error);
    quietUnlink(destSvgPath);
    return null;
  }
}

/**
 * [함수 2] 이미지의 채널을 분리하여 '추가된 Meta Channel'이 있을 경우에만
 * 벡터 마스크용 SVG 파일로 저장합니다.
 * - CMYK인 경우 5번째 채널, RGB인 경우 4번째 채널이 있어야 함.
 * - 기본 채널만 있는 경우 null 반환.
 * @param sourceFilePath 입력 파일 경로
 * @returns 생성된 SVG 파일 경로 (Meta/Alpha 채널이 없으면 null)
 */
export async function extractAlphaMaskToSvg(sourceFilePath: string): Promise<string | null> {

  const uniqueId = `${Date.now()}_${Math.random().toString(36).substring(7)}`;
  const tempDir = path.join(os.tmpdir(), `channels_${uniqueId}`);
  const destSvgPath = path.join(os.tmpdir(), `clipping_path_${uniqueId}.svg`);

  try {
    fs.accessSync(sourceFilePath, fsConstants.F_OK);
    fs.mkdirSync(tempDir, { recursive: true });

    // ---------------------------------------------------------
    // 1단계: 색상 공간(Colorspace) 먼저 확인
    // ---------------------------------------------------------
    let colorspace = 'RGB';
    try {
      const { stdout } = await execAsync(`magick identify -format "%[colorspace]" "${sourceFilePath}[0]"`);
      colorspace = stdout.trim().toUpperCase();
    } catch (e) {
      console.warn('[Check] Colorspace identification failed.');
      return null;
    }

    // ---------------------------------------------------------
    // 2단계: 모든 채널 분리 (Split)
    // ---------------------------------------------------------
    // ch_0.pbm, ch_1.pbm ... 형태로 저장
    const splitCommand = `magick "${sourceFilePath}[0]" -separate "${path.join(tempDir, 'ch_%d.pbm')}"`;
    try {
      await execAsync(splitCommand);
    } catch (error) {
      console.error('[Error] Channel separation failed:', error);
      return null;
    }

    // ---------------------------------------------------------
    // 3단계: 채널 개수 확인 및 Meta 채널 존재 여부 판별 (핵심)
    // ---------------------------------------------------------
    const files = fs.readdirSync(tempDir);
    // pbm 파일만 골라내고 숫자 기준으로 정렬
    const channelFiles = files
      .filter(f => f.startsWith('ch_') && f.endsWith('.pbm'))
      .sort((a, b) => {
        const numA = parseInt(a.match(/(\d+)/)?.[0] || '0');
        const numB = parseInt(b.match(/(\d+)/)?.[0] || '0');
        return numA - numB; // 오름차순 (ch_0, ch_1 ...)
      });

    const totalChannels = channelFiles.length;

    // 색상 공간별 "기본 채널 수" 정의
    let standardChannelCount = 3; // Default RGB
    if (colorspace.includes('CMYK')) {
      standardChannelCount = 4;
    } else if (colorspace.includes('GRAY')) {
      standardChannelCount = 1;
    }

    console.log(`[Debug] Colorspace: ${colorspace}, Total Extracted: ${totalChannels}, Standard Need: ${standardChannelCount}`);

    // [중요] 실제 채널 수가 기본 채널 수보다 많아야만 Meta 채널이 있는 것임
    if (totalChannels <= standardChannelCount) {
      console.warn(`[Result] No Meta/Alpha channel found. (Image has ${totalChannels} channels, needed > ${standardChannelCount})`);
      return null; // 여기서 null 반환하여 검은 사각형 생성 방지
    }

    // ---------------------------------------------------------
    // 4단계: 마지막 채널(Meta) 선택 및 처리
    // ---------------------------------------------------------
    // 정렬된 배열의 맨 마지막 파일이 Meta Channel임
    const lastChannelFile = channelFiles[channelFiles.length - 1];
    const lastChannelPath = path.join(tempDir, lastChannelFile);

    console.log(`[Action] Using Meta Channel: ${lastChannelFile}`);

    // PBM(비트맵) -> SVG(벡터) 변환 준비
    // -threshold 50%: 반투명 제거
    // -negate: Potrace 반전 처리
    const processedPbmPath = path.join(tempDir, 'processed_mask.pbm');
    const prepCommand = `magick "${lastChannelPath}" -threshold 50% -negate "${processedPbmPath}"`;

    await execAsync(prepCommand);

    // Potrace 실행
    const potraceCommand = `potrace "${processedPbmPath}" -s -o "${destSvgPath}"`;
    await execAsync(potraceCommand);

    if (isFileValid(destSvgPath)) return destSvgPath;

    return null;

  } catch (error) {
    console.error('extractAlphaMaskToSvg Error:', error);
    return null;
  } finally {
    // Clean-up
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch (e) { /* Ignore */ }

    // 실패 시 SVG 파일 정리 (성공 시엔 리턴해야 하므로 유지)
    if (!(isFileValid(destSvgPath))) quietUnlink(destSvgPath);
  }
}