/**
 * SVG path `d` 속성 파싱 공용 헬퍼.
 *
 * `eps/svg-path-data.ts`(SVG 직렬화)와 `pdf/svg-to-pdf-ops.ts`(PDF 연산자
 * 변환)가 동일한 전처리 규칙으로 `d` 문자열을 파싱하도록 한 곳에 모은다.
 *
 * @module lib/svg-parse
 */
import { parseSVG, makeAbsolute } from 'svg-path-parser';
import type { CommandMadeAbsolute } from 'svg-path-parser';

/**
 * `d` 문자열을 절대 좌표 커맨드 목록으로 파싱한다.
 *
 * 개행을 공백으로 정규화하고, 첫 커맨드가 M/m인지 검사하며, `makeAbsolute`
 * 로 절대 좌표화한다. 빈 문자열·비정상 형식·파서 오류는 모두 `null`로
 * 수렴한다 — 호출자는 실패 시 해당 path를 조용히 건너뛴다(기존 계약).
 *
 * @param d - SVG path `d` 속성값
 * @returns 절대 좌표 커맨드 배열, 파싱 실패 시 `null`
 * @throws 이 함수는 예외를 발생시키지 않습니다.
 *
 * @example
 * parseSvgPathCommands('M 10 10 L 30 10'); // CommandMadeAbsolute[]
 * parseSvgPathCommands(''); // null
 */
export const parseSvgPathCommands = (d: string): CommandMadeAbsolute[] | null => {
  const cleanD = d.replace(/[\n\r]+/g, ' ').trim();
  if (!cleanD || !/^[Mm]/.test(cleanD)) return null;
  try {
    return makeAbsolute(parseSVG(cleanD));
  } catch {
    return null;
  }
};