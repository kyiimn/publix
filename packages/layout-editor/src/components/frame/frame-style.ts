import * as React from 'react';
import {
  Z_INDEX_MAX_LAYOUT,
  normalizeBorderRadius,
  unpackBorderRadius,
  type FrameBorderRadius,
  type FrameBorderStyle,
  type FramePosition,
  type FrameRole,
  type FrameShape,
  type LineArrowhead,
  type LineCap,
  type LineStrokeStyle,
} from 'layout-element/react';
import {
  ArrowDownToLine,
  ArrowLeftToLine,
  ArrowRightToLine,
  ArrowUpToLine,
} from 'lucide-react';
import {
  BorderBottomIcon,
  BorderLeftIcon,
  BorderRightIcon,
  BorderStyleDashDotIcon,
  BorderStyleDashedIcon,
  BorderStyleDottedIcon,
  BorderStyleDoubleIcon,
  BorderStyleSolidIcon,
  BorderTopIcon,
} from '../../icons';

/**
 * 프레임 테두리/배경/여백/직선/배치 스타일 집합.
 * `position`/`zIndex`/`role`/`priority`는 프레임 메타데이터 성격이라 함께 포함한다.
 */
export type FrameStyle = {
  paddingTop: number;
  paddingRight: number;
  paddingBottom: number;
  paddingLeft: number;
  borderTopWidth: number;
  borderRightWidth: number;
  borderBottomWidth: number;
  borderLeftWidth: number;
  borderStyle: FrameBorderStyle;
  borderColor: string;
  /** 모서리 둥글기 (단위: mm) — 단일 숫자(일괄) 또는 모서리별 객체. */
  borderRadius?: FrameBorderRadius;
  /** 외곽 경계 형태 (`'rect'` 기본 / `'ellipse'` 타원·원 / `'line'` 직선). */
  shape?: FrameShape;
  /** 직선(`shape === 'line'`) 전용 굵기 (mm). */
  lineStrokeWidth?: number;
  /** 직선 전용 색상 (`ColorRegistry` CMYK 키). */
  lineStrokeColor?: string;
  /** 직선 전용 모양. */
  lineStrokeStyle?: LineStrokeStyle;
  /** 직선 끝 처리. */
  lineCap?: LineCap;
  /** 직선 시작 화살표. */
  lineStartArrow?: LineArrowhead;
  /** 직선 끝 화살표. */
  lineEndArrow?: LineArrowhead;
  /** 직선 화살표 크기 배율. */
  lineArrowScale?: number;
  backgroundColor: string;
  backgroundOpacity: number;
  /** 객체 전체 불투명도 (0~1, 기본 1). */
  opacity: number;
  position: FramePosition;
  zIndex: number;
  role: FrameRole;
  priority: number;
  rotation: number;
  /** 마스터 프레임 스태킹 레이어 (`'underlay'` 기본값 / `'overlay'` 전면). */
  masterLayer?: 'underlay' | 'overlay';
  /** 일반 페이지에서 마스터 항목 잠금 해제(Override) 허용 여부 (기본 `true`). */
  allowMasterOverride?: boolean;
  /** 기본 텍스트/이미지 프레임 지정 (`'text' | 'image' | undefined`). */
  primaryFlow?: 'text' | 'image';
};

/** 다중 선택 시 충돌 필드는 `undefined`로 표기되는 부분 프레임 스타일. */
export type PartialFrameStyle = {
  [K in keyof FrameStyle]?: FrameStyle[K];
};

export type FrameStyleCategoryId =
  | 'transform'
  | 'padding'
  | 'border'
  | 'line'
  | 'fill'
  | 'meta';

export const BOX_BORDER_STYLE_OPTIONS: ReadonlyArray<{ value: FrameBorderStyle; label: string }> = [
  { value: 'solid', label: '실선' },
  { value: 'dotted', label: '점선' },
  { value: 'dashed', label: '파선' },
];

export const STYLE_ICON_MAP: Record<FrameBorderStyle, React.FC<React.SVGProps<SVGSVGElement>>> = {
  solid: BorderStyleSolidIcon,
  dotted: BorderStyleDottedIcon,
  dashed: BorderStyleDashedIcon,
};

export const LINE_STROKE_STYLE_OPTIONS: ReadonlyArray<{ value: LineStrokeStyle; label: string }> = [
  { value: 'solid', label: '실선' },
  { value: 'dotted', label: '점선' },
  { value: 'dashed', label: '파선' },
  { value: 'dash-dot', label: '일점쇄선' },
  { value: 'double', label: '이중선' },
];

export const LINE_STYLE_ICON_MAP: Record<LineStrokeStyle, React.ComponentType<{ width?: number; height?: number }>> = {
  solid: BorderStyleSolidIcon,
  dotted: BorderStyleDottedIcon,
  dashed: BorderStyleDashedIcon,
  'dash-dot': BorderStyleDashDotIcon,
  double: BorderStyleDoubleIcon,
};

export const LINE_CAP_OPTIONS: ReadonlyArray<{ value: LineCap; label: string }> = [
  { value: 'butt', label: '평평' },
  { value: 'round', label: '둥글게' },
  { value: 'square', label: '사각' },
];

export const LINE_ARROWHEAD_OPTIONS: ReadonlyArray<{ value: LineArrowhead; label: string }> = [
  { value: 'none', label: '없음' },
  { value: 'triangle', label: '삼각형' },
  { value: 'triangle-open', label: '열린 화살표' },
  { value: 'stealth', label: '스텔스' },
  { value: 'circle', label: '채운 원' },
  { value: 'circle-open', label: '빈 원' },
  { value: 'diamond', label: '마름모' },
  { value: 'bar', label: '수직 막대' },
];

type SideIcon = React.ComponentType<{ className?: string }>;

export const PADDING_SIDES: ReadonlyArray<{
  key: 'paddingTop' | 'paddingBottom' | 'paddingLeft' | 'paddingRight';
  label: string;
  Icon: SideIcon;
}> = [
  { key: 'paddingTop', label: '상', Icon: ArrowUpToLine },
  { key: 'paddingBottom', label: '하', Icon: ArrowDownToLine },
  { key: 'paddingLeft', label: '좌', Icon: ArrowLeftToLine },
  { key: 'paddingRight', label: '우', Icon: ArrowRightToLine },
];

export const BORDER_SIDES: ReadonlyArray<{
  key: 'borderTopWidth' | 'borderBottomWidth' | 'borderLeftWidth' | 'borderRightWidth';
  label: string;
  Icon: SideIcon;
}> = [
  { key: 'borderTopWidth', label: '상', Icon: BorderTopIcon },
  { key: 'borderBottomWidth', label: '하', Icon: BorderBottomIcon },
  { key: 'borderLeftWidth', label: '좌', Icon: BorderLeftIcon },
  { key: 'borderRightWidth', label: '우', Icon: BorderRightIcon },
];

export const CORNER_RADIUS_FIELDS: ReadonlyArray<{ corner: 'tl' | 'tr' | 'bl' | 'br'; label: string }> = [
  { corner: 'tl', label: '좌상' },
  { corner: 'tr', label: '우상' },
  { corner: 'bl', label: '좌하' },
  { corner: 'br', label: '우하' },
];

export const FRAME_STYLE_CATEGORY_FIELDS: Record<FrameStyleCategoryId, readonly (keyof FrameStyle)[]> = {
  transform: ['position', 'rotation'],
  padding: ['paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft'],
  border: [
    'shape',
    'borderTopWidth',
    'borderRightWidth',
    'borderBottomWidth',
    'borderLeftWidth',
    'borderStyle',
    'borderColor',
    'borderRadius',
  ],
  line: [
    'lineStrokeWidth',
    'lineStrokeColor',
    'lineStrokeStyle',
    'lineCap',
    'lineStartArrow',
    'lineEndArrow',
    'lineArrowScale',
  ],
  fill: ['backgroundColor', 'backgroundOpacity', 'opacity'],
  meta: ['role', 'zIndex', 'priority', 'masterLayer', 'allowMasterOverride', 'primaryFlow'],
};

/**
 * 특정 모서리 반경을 변경한 모서리 둥글기 객체를 반환한다.
 */
export const setCornerRadius = (
  value: FrameBorderRadius | undefined,
  corner: 'tl' | 'tr' | 'br' | 'bl',
  next: number,
): FrameBorderRadius => {
  const obj = unpackBorderRadius(value);
  return {
    tl: corner === 'tl' ? next : (obj.tl ?? 0),
    tr: corner === 'tr' ? next : (obj.tr ?? 0),
    br: corner === 'br' ? next : (obj.br ?? 0),
    bl: corner === 'bl' ? next : (obj.bl ?? 0),
  };
};

/**
 * 모서리 둥글기 값을 일괄 입력 값으로 축약한다.
 */
export const toBulkRadius = (
  value: FrameBorderRadius | undefined,
): number | null => {
  const normalized = normalizeBorderRadius(value);
  return typeof normalized === 'number' ? normalized : null;
};

/**
 * 네 면(여백 또는 테두리 두께) 값이 모두 동일하면 그 값을, 다르면 null을 반환한다.
 */
export const getUniformSideValue = (
  top: number | undefined,
  right: number | undefined,
  bottom: number | undefined,
  left: number | undefined,
): number | null => {
  if (top === undefined || right === undefined || bottom === undefined || left === undefined) {
    return null;
  }
  if (top === right && right === bottom && bottom === left) {
    return top;
  }
  return null;
};

/**
 * 카테고리 내 기본값과 다른(또는 의미 있게 설정된) 속성 개수를 반환한다.
 */
export const countFrameCategoryChanges = (
  style: PartialFrameStyle,
  category: FrameStyleCategoryId,
): number => {
  switch (category) {
    case 'transform': {
      let count = 0;
      if (style.position === 'absolute') count += 1;
      if (style.rotation !== undefined && style.rotation !== 0) count += 1;
      return count;
    }
    case 'padding': {
      let count = 0;
      if ((style.paddingTop ?? 0) > 0) count += 1;
      if ((style.paddingRight ?? 0) > 0) count += 1;
      if ((style.paddingBottom ?? 0) > 0) count += 1;
      if ((style.paddingLeft ?? 0) > 0) count += 1;
      return count;
    }
    case 'border': {
      let count = 0;
      if (style.shape && style.shape !== 'rect') count += 1;
      if ((style.borderTopWidth ?? 0) > 0) count += 1;
      if ((style.borderRightWidth ?? 0) > 0) count += 1;
      if ((style.borderBottomWidth ?? 0) > 0) count += 1;
      if ((style.borderLeftWidth ?? 0) > 0) count += 1;
      if (style.borderStyle && style.borderStyle !== 'solid') count += 1;
      if (style.borderColor) count += 1;
      if (normalizeBorderRadius(style.borderRadius) !== undefined) count += 1;
      return count;
    }
    case 'line': {
      let count = 0;
      if (style.lineStrokeWidth !== undefined && style.lineStrokeWidth !== 0.3) count += 1;
      if (style.lineStrokeColor !== undefined && style.lineStrokeColor !== 'black') count += 1;
      if (style.lineStrokeStyle && style.lineStrokeStyle !== 'solid') count += 1;
      if (style.lineCap && style.lineCap !== 'butt') count += 1;
      if (style.lineStartArrow && style.lineStartArrow !== 'none') count += 1;
      if (style.lineEndArrow && style.lineEndArrow !== 'none') count += 1;
      if (style.lineArrowScale !== undefined && style.lineArrowScale !== 1) count += 1;
      return count;
    }
    case 'fill': {
      let count = 0;
      if (style.backgroundColor) count += 1;
      if (style.backgroundOpacity !== undefined && style.backgroundOpacity < 1) count += 1;
      if (style.opacity !== undefined && style.opacity < 1) count += 1;
      return count;
    }
    case 'meta': {
      let count = 0;
      if ((style.shape ?? 'rect') !== 'line' && style.role && style.role !== 'none') count += 1;
      if (style.zIndex !== undefined && style.zIndex > 0) count += 1;
      if (style.priority !== undefined && style.priority !== 0) count += 1;
      if (style.masterLayer !== undefined) count += 1;
      if (style.allowMasterOverride !== undefined) count += 1;
      if (style.primaryFlow !== undefined) count += 1;
      return count;
    }
  }
};

/**
 * 카테고리 초기화 시 적용할 패치를 반환한다.
 */
export const buildCategoryResetPatch = (
  category: FrameStyleCategoryId,
): PartialFrameStyle => {
  switch (category) {
    case 'transform':
      return { rotation: 0 };
    case 'padding':
      return { paddingTop: 0, paddingRight: 0, paddingBottom: 0, paddingLeft: 0 };
    case 'border':
      return {
        borderTopWidth: 0,
        borderRightWidth: 0,
        borderBottomWidth: 0,
        borderLeftWidth: 0,
        borderStyle: 'solid',
        borderColor: undefined,
        borderRadius: 0,
      };
    case 'line':
      return {
        lineStrokeWidth: 0.3,
        lineStrokeStyle: 'solid',
        lineCap: 'butt',
        lineStartArrow: 'none',
        lineEndArrow: 'none',
        lineArrowScale: 1,
      };
    case 'fill':
      return {
        backgroundColor: undefined,
        backgroundOpacity: 1,
        opacity: 1,
      };
    case 'meta':
      return {
        zIndex: 0,
      };
  }
};

export const clampZIndex = (value: number): number =>
  Math.max(0, Math.min(value, Z_INDEX_MAX_LAYOUT));
