/**
 * 용지 규격 프리셋 단일 소스.
 *
 * 지면구조 다이얼로그와 페이지 사양 다이얼로그가 공유하는 용지 규격
 * 프리셋 목록과, 폭/높이를 프리셋 이름으로 역탐색하는 헬퍼를 제공한다.
 * 프리셋 값은 [이름, 폭(mm), 높이(mm)] 튜플의 읽기 전용 배열이다.
 */

/**
 * 용지 규격 프리셋 목록 — `[이름, 폭(mm), 높이(mm)]` 튜플 배열.
 *
 * 값·순서는 `page-struct-dialog.tsx`에서 추출한 원본 그대로 보존한다.
 * "사용자 정의" 선택은 {@link CUSTOM_PRESET_VALUE}로 표현된다.
 */
export const PAPER_SIZE_PRESETS = [
  ['Broadsheet', 391, 545],
  ['Berliner', 323, 470],
  ['Tabloid', 254, 374],
  ['Letter', 216, 279],
  ['Legal', 216, 356],
  ['A0', 841, 1189],
  ['A1', 594, 841],
  ['A2', 420, 594],
  ['A3', 297, 420],
  ['A4', 210, 297],
  ['B0', 1030, 1456],
  ['B1', 729, 1030],
  ['B2', 515, 729],
  ['B3', 364, 515],
  ['B4', 258, 364],
] as const;

/**
 * "사용자 정의" 프리셋 선택 값.
 *
 * {@link PAPER_SIZE_PRESETS}에 없는 폭/높이 조합을 나타내는 sentinel로,
 * {@link findPresetName}의 미일치 반환값이자 다이얼로그의 선택 옵션이다.
 */
export const CUSTOM_PRESET_VALUE = '__custom__';

/**
 * 폭/높이에 일치하는 프리셋 이름을 찾는다.
 *
 * {@link PAPER_SIZE_PRESETS}를 순회하며 폭(mm)·높이(mm)가 모두 일치하는
 * 첫 프리셋의 이름을 반환한다. 일치하는 프리셋이 없으면
 * {@link CUSTOM_PRESET_VALUE}를 반환한다.
 *
 * @param width - 폭(mm)
 * @param height - 높이(mm)
 * @returns 프리셋 이름 또는 {@link CUSTOM_PRESET_VALUE}
 * @throws 이 함수는 예외를 발생시키지 않는다.
 *
 * @example
 * findPresetName(210, 297); // 'A4'
 * findPresetName(100, 100); // '__custom__'
 */
export const findPresetName = (width: number, height: number): string => {
  const match = PAPER_SIZE_PRESETS.find(([, w, h]) => w === width && h === height);
  return match ? match[0] : CUSTOM_PRESET_VALUE;
};
