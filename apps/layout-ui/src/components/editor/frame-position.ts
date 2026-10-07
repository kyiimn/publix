import type { FramePosition } from 'layout-element/react';

/**
 * 프레임 배치 모드(`FramePosition`)의 표시 옵션.
 *
 * 편집 UI(드롭다운, 컨텍스트 메뉴, 패턴 패널 등) 전반에서 일관된 라벨을
 * 제공하기 위한 단일 소스입니다.
 */
export const BOX_POSITION_OPTIONS = [
  { value: 'static', label: '정적 (컬럼 기반)' },
  { value: 'absolute', label: '절대 (mm 좌표)' },
] as const satisfies ReadonlyArray<{ value: FramePosition; label: string }>;

/**
 * `FramePosition` 값 → 한국어 라벨 매핑.
 *
 * 드롭다운 옵션이 필요 없는 읽기 전용 표시(예: 패턴 패널)에서 사용한다.
 */
export const BOX_POSITION_LABELS: Readonly<Record<FramePosition, string>> =
  Object.fromEntries(BOX_POSITION_OPTIONS.map((o) => [o.value, o.label])) as Readonly<
    Record<FramePosition, string>
  >;