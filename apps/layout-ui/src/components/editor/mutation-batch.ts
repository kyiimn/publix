/**
 * 프레임 속성 배치 적용 중 `framePropertyChange` 스냅샷을 억제하는 로컬 배치 카운터.
 *
 * `applyPopoverFrameStyle`이 zIndex/role/priority setter를 반복 호출하면 각 setter가
 * `framePropertyChange`를 동기 발화하고, 호스트 리스너가 중간 상태 스냅샷을 push한다.
 * 배치 구간에서는 리스너가 스냅샷을 건너뛰고, 배치 종료 후 호출부가 최종 상태를
 * 단일 스냅샷으로 push한다.
 *
 * @file src/components/editor/mutation-batch.ts
 */

let depth = 0;

/**
 * 배치 구간을 시작한다.
 *
 * @returns void
 * @throws 없음
 */
export const beginMutationBatch = (): void => {
  depth += 1;
};

/**
 * 배치 구간을 종료한다.
 *
 * @returns void
 * @throws 없음
 */
export const endMutationBatch = (): void => {
  if (depth > 0) depth -= 1;
};

/**
 * 배치 구간인지 판정한다.
 *
 * @returns 배치 중이면 true
 * @throws 없음
 */
export const isMutationBatching = (): boolean => depth > 0;
