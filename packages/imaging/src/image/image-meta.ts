import { exec } from 'node:child_process';
import { promisify } from 'node:util';

const execAsync = promisify(exec);

/**
 * 이미지 메타데이터 (픽셀 크기 + DPI).
 */
export type ImageMeta = {
  width: number;
  height: number;
  dpi: number;
};

/**
 * ImageMagick `identify`로 이미지 메타데이터를 조회한다.
 *
 * 첫 번째 프레임(`[0]`)의 너비, 높이, 가로 해상도(DPI)를 반환한다.
 * 해상도가 centimeter 단위면 DPI로 변환한다(`× 2.54`).
 * 조회 실패 시 `{ width: 0, height: 0, dpi: 72 }`를 반환한다.
 *
 * @param inputPath - 이미지 파일 절대 경로
 * @returns {@link ImageMeta}
 *
 * @example
 * ```ts
 * const meta = await getImageMeta('/data/photo.eps');
 * // { width: 847, height: 448, dpi: 300 }
 * ```
 */
export async function getImageMeta(inputPath: string): Promise<ImageMeta> {
  try {
    const { stdout } = await execAsync(
      `magick identify -format "%w|%h|%x" "${inputPath}[0]"`,
    );

    const [wStr, hStr, dpiStr] = stdout.trim().split('|');

    const width = parseInt(wStr ?? '0', 10);
    const height = parseInt(hStr ?? '0', 10);
    let dpi = parseFloat(dpiStr ?? '72');

    if (dpiStr?.toLowerCase().includes('centimeter')) {
      dpi = Math.round(dpi * 2.54);
    }

    if (!dpi || dpi <= 0) dpi = 72;

    return { width, height, dpi };
  } catch {
    return { width: 0, height: 0, dpi: 72 };
  }
}