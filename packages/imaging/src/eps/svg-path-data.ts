import { promises as fs } from 'node:fs';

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