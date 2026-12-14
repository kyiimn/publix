import * as React from 'react';
import { normalizeBorderRadius } from 'layout-element/react';
import { areStructuredValuesEqual } from 'layout-element/engine';
import {
  buildCategoryResetPatch,
  clampZIndex,
  type FrameStyleCategoryId,
  type PartialFrameStyle,
} from './frame-style';

export type FrameDimensionPatch = Partial<Record<'x' | 'y' | 'w' | 'h', number>>;

export type UseFrameDraftStateOptions = {
  initialFrameStyle: PartialFrameStyle | undefined;
  open: boolean;
  selectionKey: string;
  isMasterEditing?: boolean;
};

export type UseFrameDraftStateResult = {
  draft: PartialFrameStyle;
  dimensionPatch: FrameDimensionPatch;
  patchFrameStyle: (patch: PartialFrameStyle) => void;
  patchDimension: (field: 'x' | 'y' | 'w' | 'h', value: number) => void;
  resetCategory: (category: FrameStyleCategoryId) => void;
  buildConfirmPatch: () => PartialFrameStyle;
  reset: (next?: PartialFrameStyle) => void;
};

const NUMERIC_SIDE_KEYS: readonly (
  | 'paddingTop'
  | 'paddingRight'
  | 'paddingBottom'
  | 'paddingLeft'
  | 'borderTopWidth'
  | 'borderRightWidth'
  | 'borderBottomWidth'
  | 'borderLeftWidth'
)[] = [
  'paddingTop',
  'paddingRight',
  'paddingBottom',
  'paddingLeft',
  'borderTopWidth',
  'borderRightWidth',
  'borderBottomWidth',
  'borderLeftWidth',
];

/**
 * FrameStyleDialog 등 모달 편집기에서 사용하는 버퍼 드래프트 상태 훅.
 * `open` / `selectionKey` / `initialFrameStyle` 변경 시 상태를 동기화하고,
 * 확인 시 원본 대비 변경된 필드만 최소 `PartialFrameStyle` 델타로 생성한다.
 */
export const useFrameDraftState = ({
  initialFrameStyle,
  open,
  selectionKey,
  isMasterEditing = false,
}: UseFrameDraftStateOptions): UseFrameDraftStateResult => {
  const [draft, setDraft] = React.useState<PartialFrameStyle>(() => ({ ...(initialFrameStyle ?? {}) }));
  const [dimensionPatch, setDimensionPatch] = React.useState<FrameDimensionPatch>({});

  const prevOpenRef = React.useRef(open);
  const prevKeyRef = React.useRef(selectionKey);
  const prevInitialStyleRef = React.useRef<PartialFrameStyle | undefined>(initialFrameStyle);

  React.useEffect(() => {
    const openChanged = prevOpenRef.current !== open;
    const keyChanged = prevKeyRef.current !== selectionKey;
    const initialChanged = !areStructuredValuesEqual(prevInitialStyleRef.current ?? null, initialFrameStyle ?? null);
    if (!openChanged && !keyChanged && !initialChanged) return;
    prevOpenRef.current = open;
    prevKeyRef.current = selectionKey;
    prevInitialStyleRef.current = initialFrameStyle;
    setDraft({ ...(initialFrameStyle ?? {}) });
    setDimensionPatch({});
  }, [open, selectionKey, initialFrameStyle]);

  const patchFrameStyle = React.useCallback((patch: PartialFrameStyle): void => {
    setDraft((prev) => ({ ...prev, ...patch }));
  }, []);

  const patchDimension = React.useCallback((field: 'x' | 'y' | 'w' | 'h', value: number): void => {
    setDimensionPatch((prev) => ({ ...prev, [field]: value }));
  }, []);

  const resetCategory = React.useCallback((category: FrameStyleCategoryId): void => {
    const resetPatch = buildCategoryResetPatch(category);
    setDraft((prev) => ({ ...prev, ...resetPatch }));
  }, []);

  const reset = React.useCallback((next?: PartialFrameStyle): void => {
    setDraft({ ...(next ?? initialFrameStyle ?? {}) });
    setDimensionPatch({});
  }, [initialFrameStyle]);

  const buildConfirmPatch = React.useCallback((): PartialFrameStyle => {
    const patch: PartialFrameStyle = {};

    for (const key of NUMERIC_SIDE_KEYS) {
      const val = draft[key];
      if (val !== undefined && val !== initialFrameStyle?.[key]) {
        patch[key] = Math.max(0, val);
      }
    }

    const nextRadius = normalizeBorderRadius(draft.borderRadius);
    const prevRadius = normalizeBorderRadius(initialFrameStyle?.borderRadius);
    if (!areStructuredValuesEqual(nextRadius, prevRadius)) {
      patch.borderRadius = nextRadius ?? 0;
    }

    if (draft.zIndex !== undefined && draft.zIndex !== initialFrameStyle?.zIndex) {
      patch.zIndex = clampZIndex(draft.zIndex);
    }
    if (draft.priority !== undefined && draft.priority !== initialFrameStyle?.priority) {
      patch.priority = draft.priority;
    }
    if (draft.rotation !== undefined && draft.rotation !== initialFrameStyle?.rotation) {
      patch.rotation = draft.rotation;
    }

    if (draft.borderStyle !== undefined && draft.borderStyle !== initialFrameStyle?.borderStyle) {
      patch.borderStyle = draft.borderStyle;
    }
    if ('borderColor' in draft && draft.borderColor !== initialFrameStyle?.borderColor) {
      patch.borderColor = draft.borderColor || undefined;
    }
    if ('backgroundColor' in draft && draft.backgroundColor !== initialFrameStyle?.backgroundColor) {
      patch.backgroundColor = draft.backgroundColor || undefined;
    }
    if (draft.backgroundOpacity !== undefined && draft.backgroundOpacity !== initialFrameStyle?.backgroundOpacity) {
      patch.backgroundOpacity = draft.backgroundOpacity;
    }
    if (draft.opacity !== undefined && draft.opacity !== initialFrameStyle?.opacity) {
      patch.opacity = draft.opacity;
    }
    if (draft.position !== undefined && draft.position !== initialFrameStyle?.position) {
      patch.position = draft.position;
    }
    if (draft.role !== undefined && draft.role !== initialFrameStyle?.role) {
      patch.role = draft.role;
    }

    if (draft.shape !== undefined && draft.shape !== initialFrameStyle?.shape) {
      patch.shape = draft.shape;
    }

    const effectiveShape = draft.shape ?? initialFrameStyle?.shape ?? 'rect';
    if (effectiveShape === 'line') {
      if (draft.lineStrokeWidth !== undefined && draft.lineStrokeWidth !== initialFrameStyle?.lineStrokeWidth) {
        patch.lineStrokeWidth = draft.lineStrokeWidth;
      }
      if (draft.lineStrokeColor !== undefined && draft.lineStrokeColor !== initialFrameStyle?.lineStrokeColor) {
        patch.lineStrokeColor = draft.lineStrokeColor;
      }
      if (draft.lineStrokeStyle !== undefined && draft.lineStrokeStyle !== initialFrameStyle?.lineStrokeStyle) {
        patch.lineStrokeStyle = draft.lineStrokeStyle;
      }
      if (draft.lineCap !== undefined && draft.lineCap !== initialFrameStyle?.lineCap) {
        patch.lineCap = draft.lineCap;
      }
      if (draft.lineStartArrow !== undefined && draft.lineStartArrow !== initialFrameStyle?.lineStartArrow) {
        patch.lineStartArrow = draft.lineStartArrow;
      }
      if (draft.lineEndArrow !== undefined && draft.lineEndArrow !== initialFrameStyle?.lineEndArrow) {
        patch.lineEndArrow = draft.lineEndArrow;
      }
      if (draft.lineArrowScale !== undefined && draft.lineArrowScale !== initialFrameStyle?.lineArrowScale) {
        patch.lineArrowScale = draft.lineArrowScale;
      }
    }

    if (isMasterEditing) {
      if (draft.masterLayer !== undefined && draft.masterLayer !== initialFrameStyle?.masterLayer) {
        patch.masterLayer = draft.masterLayer;
      }
      if (draft.allowMasterOverride !== undefined && draft.allowMasterOverride !== initialFrameStyle?.allowMasterOverride) {
        patch.allowMasterOverride = draft.allowMasterOverride;
      }
      if ('primaryFlow' in draft && draft.primaryFlow !== initialFrameStyle?.primaryFlow) {
        patch.primaryFlow = draft.primaryFlow;
      }
    }

    return patch;
  }, [draft, initialFrameStyle, isMasterEditing]);

  return {
    draft,
    dimensionPatch,
    patchFrameStyle,
    patchDimension,
    resetCategory,
    buildConfirmPatch,
    reset,
  };
};
