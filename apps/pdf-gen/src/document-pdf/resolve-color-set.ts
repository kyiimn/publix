import type { ColorSet } from './load-colors.js';

/**
 * PDF 색상셋 우선순위를 해석한다 (T6 시점 고정, §8.1).
 *
 * 1. 문서 임베드 색 스냅샷 (`pageData.colors`) — 저장 시점 값.
 * 2. 사전 로드 `input.colorSet` (배치 워커 재사용 편의).
 * 3. DB 로드 (`loadFromDb`) — 레거시 문서(`colors` 없음) 전용 폴백.
 *
 * 문서 스냅샷이 있으면 DB를 읽지 않는다(지연 로드) — 저장 후 DB 색이 바뀌어도
 * PDF는 저장 시점 값을 낸다. `input.colorSet`이 문서 색보다 우선하면 안 된다
 * (시점 고정이 배치 재사용 편의보다 우선 — DO NOT #9).
 *
 * DB 의존 없이 순수하게 우선순위만 해석하므로 단위 테스트가 DB 클라이언트
 * 초기화를 끌어오지 않는다.
 *
 * @param pageColors    - `pageData.colors` (문서 임베드, 없을 수 있음)
 * @param inputColorSet - `input.colorSet` (사전 로드, 없을 수 있음)
 * @param loadFromDb    - DB에서 로드하는 지연 함수 (둘 다 없을 때만 호출)
 * @returns 우선순위에 따라 해석된 색상셋
 * @throws 없음 — loadFromDb가 throw하면 그대로 전파
 */
export const resolveColorSet = (
  pageColors: ColorSet | undefined,
  inputColorSet: ColorSet | undefined,
  loadFromDb: () => Promise<ColorSet>,
): Promise<ColorSet> => {
  if (pageColors !== undefined) return Promise.resolve(pageColors);
  if (inputColorSet !== undefined) return Promise.resolve(inputColorSet);
  return loadFromDb();
};
