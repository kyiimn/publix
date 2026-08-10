import { promises as fs } from 'node:fs';

/**
 * SVG path 추출 결과 + 좌표계 메타데이터.
 *
 * `d` 속성값과 함께 SVG 루트 요소의 `viewBox`/`width`/`height` 를 반환하여
 * 호출자가 좌표계 변환 없이 올바른 스케일링을 적용할 수 있도록 한다.
 */
export type SvgPathDataEx = {
  d: string;
  viewBoxWidth: number;
  viewBoxHeight: number;
};

/**
 * SVG 파일에서 `<path>` 요소의 `d` 속성값을 추출한다.
 *
 * 정규식으로 `<path d="...">` 패턴을 찾고, 못 찾으면 일반 `d="..."` 패턴으로
 * 폴백한다. 파일 읽기 실패 또는 매칭 실패 시 `null`을 반환한다.
 *
 * @param svgFilePath - SVG 파일 절대 경로
 * @returns `d` 속성값 문자열, 또는 `null`
 *
 * @example
 * ```ts
 * const d = await extractSvgPathData('/tmp/clipping_path_123.svg');
 * if (d) {
 *   const ops = transformSvgPathToPdfOps(d, transX, transY);
 * }
 * ```
 */
export async function extractSvgPathData(svgFilePath: string): Promise<string | null> {
  try {
    const content = await fs.readFile(svgFilePath, 'utf-8');

    let match = content.match(/<path[^>]*\bd\s*=\s*["']([^"']+)["']/i);

    if (!match) {
      match = content.match(/\bd\s*=\s*["']([^"']+)["']/);
    }

    return match?.[1] ?? null;
  } catch {
    return null;
  }
}

/**
 * SVG 파일의 모든 `<path>` 요소의 `d` 속성값을 합성하여 반환한다.
 *
 * Inkscape 가 EPS 를 SVG 로 변환할 때 하나의 클립 경로가 아니라
 * 수천 개의 도면 path 를 생성하는 경우를 대비한 함수다.
 * SVG 의 `viewBox` 또는 `width`/`height` 를 함께 반환하여
 * 호출자가 path 좌표를 페이지 좌표계로 정확히 스케일링할 수 있도록 한다.
 *
 * 추출 로직:
 * 1. SVG 루트의 `viewBox="x y w h"` 또는 `width="w" height="h"` 파싱
 * 2. 모든 `<path d="...">` 의 `d` 값을 순서대로 이어 붙임
 *    (PDF clip 은 복수 path 의 union 으로 동작)
 *
 * @param svgFilePath - SVG 파일 절대 경로
 * @returns `{ d, viewBoxWidth, viewBoxHeight }` 또는 `null`
 *
 * @example
 * ```ts
 * const result = await extractSvgPathDataEx('/tmp/inkscape_export.svg');
 * if (result) {
 *   const scaleX = pageWidthPt / result.viewBoxWidth;
 *   const ops = transformSvgPathToPdfOps(result.d, transX, transY);
 * }
 * ```
 */
export async function extractSvgPathDataEx(
  svgFilePath: string,
): Promise<SvgPathDataEx | null> {
  try {
    const content = await fs.readFile(svgFilePath, 'utf-8');

    const viewBoxMatch = content.match(/viewBox="([^"]+)"/);
    const widthMatch = content.match(/\swidth="([^"]+)"/);
    const heightMatch = content.match(/\sheight="([^"]+)"/);

    let viewBoxWidth = 0;
    let viewBoxHeight = 0;

    if (viewBoxMatch) {
      const parts = viewBoxMatch[1]!.split(/[\s,]+/);
      viewBoxWidth = parseFloat(parts[2] ?? '0');
      viewBoxHeight = parseFloat(parts[3] ?? '0');
    }

    if (viewBoxWidth <= 0 && widthMatch) {
      viewBoxWidth = parseFloat(widthMatch[1] ?? '0');
    }
    if (viewBoxHeight <= 0 && heightMatch) {
      viewBoxHeight = parseFloat(heightMatch[1] ?? '0');
    }

    const dMatches = [...content.matchAll(/<path[^>]*\bd\s*=\s*["']([^"']+)["']/gi)];
    if (dMatches.length === 0) {
      return null;
    }

    const combinedD = dMatches.map((m) => m[1] ?? '').join(' ');

    return {
      d: combinedD,
      viewBoxWidth,
      viewBoxHeight,
    };
  } catch {
    return null;
  }
}