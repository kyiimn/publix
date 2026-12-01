import {
  BoxesIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  EyeIcon,
  EyeOffIcon,
  ImageIcon,
  Link2Icon,
  LockIcon,
  LockOpenIcon,
  MinusIcon,
  RotateCwIcon,
  SquareDashedIcon,
  TableIcon,
  Trash2Icon,
  TypeIcon,
  type LucideIcon,
} from 'lucide-react';
import { Z_INDEX_ROLE_AD, Z_INDEX_ROLE_HEADER } from 'layout-element';
import type { FrameData, FrameRole } from 'layout-element/react';
import type { FrameTreeContentType } from './frame-tree-model';

/**
 * 프레임 트리 패널 상수 — 라벨·아이콘·renderZ 미러·드래그 판정.
 *
 * 모델(`frame-tree-model.ts`)과 컴포넌트(`frame-tree-row.tsx`)가 공유하는
 * 표시 전용 상수만 둔다. DOM 접근·상태 없음.
 *
 * @file src/components/pane/frame-tree-constants.ts
 */

/** 역할 미지정(`none`/`undefined`) 라벨 키. */
export const FRAME_TREE_FALLBACK_ROLE_LABEL = '프레임';

/** lockup 계층 노드 라벨. */
export const FRAME_TREE_LOCKUP_LABEL = '묶음';

/**
 * `FrameData.role` → 한국어 라벨.
 *
 * 편집기 역할 옵션 라벨(`frame-role.ts`)과 달리 트리는 짧은 표기를 쓴다
 * (InDesign Layers panel 관례 — 좁은 사이드바 폭).
 */
export const FRAME_ROLE_LABEL: Record<FrameRole, string> = {
  body: '본문',
  title: '제목',
  image: '화상',
  caption: '설명',
  'group-article': '기사묶음',
  'group-image': '화상묶음',
  header: '면머리',
  ad: '광고',
  none: FRAME_TREE_FALLBACK_ROLE_LABEL,
};

/**
 * 콘텐츠 종류 → 한국어 라벨.
 *
 * 걸침 유입 행(`span-inbound`)은 역할이 없으므로 이 라벨만 쓴다.
 */
export const CONTENT_TYPE_LABEL: Record<FrameTreeContentType, string> = {
  'text-frame': '텍스트',
  image: '화상',
  table: '표',
  container: FRAME_TREE_FALLBACK_ROLE_LABEL,
  empty: '빈 프레임',
  line: '선',
};

/** 행 타입 아이콘 (lucide). lockup 노드 헤더는 {@link FRAME_TREE_LOCKUP_ICON}을 쓴다. */
export const CONTENT_TYPE_ICON: Record<FrameTreeContentType, LucideIcon> = {
  'text-frame': TypeIcon,
  image: ImageIcon,
  table: TableIcon,
  container: BoxesIcon,
  empty: SquareDashedIcon,
  line: MinusIcon,
};

/** lockup 계층 노드 헤더 아이콘. */
export const FRAME_TREE_LOCKUP_ICON: LucideIcon = Link2Icon;
/** lock 프레임 배지 아이콘. */
export const FRAME_TREE_LOCK_ICON: LucideIcon = LockIcon;
/** 잠금 해제 상태 표시 아이콘 (사이드바 잠금 컬럼). */
export const FRAME_TREE_UNLOCK_ICON: LucideIcon = LockOpenIcon;
/** 회전 프레임 배지 아이콘. */
export const FRAME_TREE_ROTATION_ICON: LucideIcon = RotateCwIcon;
/** 행 호버 삭제 액션 아이콘. */
export const FRAME_TREE_DELETE_ICON: LucideIcon = Trash2Icon;
/** 펼친 노드 chevron. */
export const FRAME_TREE_CHEVRON_EXPANDED_ICON: LucideIcon = ChevronDownIcon;
/** 접힌 노드 chevron. */
export const FRAME_TREE_CHEVRON_COLLAPSED_ICON: LucideIcon = ChevronRightIcon;
/** 표시 프레임 — 눈 아이콘 (표시/숨김 토글). */
export const FRAME_TREE_EYE_ICON: LucideIcon = EyeIcon;
/** 숨김 프레임 — 눈 감은 아이콘 (표시/숨김 토글). */
export const FRAME_TREE_EYE_OFF_ICON: LucideIcon = EyeOffIcon;

/**
 * 프레임 트리 표의 열 키 — {@link FRAME_TREE_COLUMNS}의 배열 순서가 곧 표시 순서다.
 */
export type FrameTreeColumnKey = 'visible' | 'label' | 'lock' | 'delete';

/** 표 열 정의 — 머리글 라벨과 고정 트랙 폭(`null` = 남는 폭). */
export type FrameTreeColumn = {
  key: FrameTreeColumnKey;
  label: string;
  widthPx: number | null;
};

/**
 * 프레임 트리 표 열 구성 — InDesign 레이어 패널처럼 열을 고정 배치한다.
 *
 * 트리 전개·유형 아이콘·이름은 하나의 `label` 열 안에 두고, 깊이는 그 열의
 * 들여쓰기로 표현한다. 순서 변경은 이 배열만 고치면 머리글과 행이 함께 따라간다.
 */
export const FRAME_TREE_COLUMNS: readonly FrameTreeColumn[] = [
  { key: 'visible', label: '표시', widthPx: 32 },
  { key: 'lock', label: '잠금', widthPx: 30 },
  { key: 'label', label: '레이블', widthPx: null },
  { key: 'delete', label: '삭제', widthPx: 30 },
];

/** 머리글·행이 공유하는 그리드 트랙 문자열. {@link FRAME_TREE_COLUMNS}에서 파생한다. */
export const FRAME_TREE_GRID_TEMPLATE = FRAME_TREE_COLUMNS
  .map((column) => (column.widthPx === null ? 'minmax(0, 1fr)' : `${column.widthPx}px`))
  .join(' ');

/** 1단계 들여쓰기 폭(px) — 레이블 열 안쪽에만 적용한다. */
export const FRAME_TREE_INDENT_PX = 12;
/** 접힌 노드 하위 변경 플래시 지속 시간(ms) — CSS 애니메이션 600ms + 여유. */
export const FRAME_TREE_FLASH_MS = 700;
/** 텍스트 프레임 라벨 미리보기의 최대 글자 수. */
export const FRAME_TREE_TEXT_PREVIEW_MAX = 28;
/** 포인터 드래그 시작 임계값(px) — 편집기 클릭/드래그 판정 관례. */
export const FRAME_TREE_DRAG_THRESHOLD_PX = 3;
/** 걸침 유입 행의 정렬용 domIndex 오프셋 — 소유면 자식 뒤에 둔다. */
export const FRAME_TREE_INBOUND_DOM_INDEX_BASE = 10_000;

/**
 * 엔진 D-12 렌더 z 단일 규칙의 표시 전용 미러.
 *
 * 할당이 아니라 정렬 읽기이므로 z 정책 소유권(`RULES.md#z-index`)을 침범하지
 * 않는다. `ad`/`header`는 역할 예약 밴드, 그 외는 선언 z + 1(배경 z=0 위).
 *
 * @param frame - 역할과 선언 zIndex만 가진 프레임 부분형
 * @returns 정렬에 사용할 renderZ
 * @throws 없음
 *
 * @example
 * ```ts
 * computeRenderZ({ role: 'body', zIndex: 4 }); // 5
 * computeRenderZ({ role: 'header', zIndex: 0 }); // 91001
 * ```
 */
export const computeRenderZ = (frame: Pick<FrameData, 'role' | 'zIndex'>): number => {
  if (frame.role === 'ad') return Z_INDEX_ROLE_AD;
  if (frame.role === 'header') return Z_INDEX_ROLE_HEADER;
  return (frame.zIndex ?? 0) + 1;
};

/**
 * 역할 라벨을 반환한다 (미지정은 "프레임").
 *
 * @param role - 프레임 역할 (undefined 허용)
 * @returns 한국어 라벨
 * @throws 없음
 */
export const frameRoleLabel = (role: FrameRole | undefined): string =>
  role === undefined ? FRAME_TREE_FALLBACK_ROLE_LABEL : FRAME_ROLE_LABEL[role];
