import * as React from 'react';
import type { EditManager, LayoutElement } from 'layout-element/react';
import type { AlignCapability, AlignKind, AlignReference, DistributeKind } from 'layout-element';

/**
 * useAlignActions 훅 입력.
 */
export type UseAlignActionsOptions = {
  /** EditManager ref. */
  editManagerRef: React.RefObject<EditManager | null>;
  /** 현재 선택된 레이아웃 요소. */
  selectedLayouts: readonly LayoutElement[];
  /** alignChange / selectionChange / layoutChange 시 강제 재파생 버전. */
  alignRevision: number;
};

/**
 * useAlignActions 훅 결과.
 */
export type UseAlignActionsResult = {
  capability: AlignCapability;
  reference: AlignReference;
  setReference: (ref: AlignReference) => void;
  spacingEnabled: boolean;
  setSpacingEnabled: (enabled: boolean) => void;
  spacingMm: number;
  setSpacingMm: (mm: number) => void;
  align: (kind: AlignKind) => void;
  distribute: (kind: DistributeKind) => void;
  setKeyObject: (frameId: string | null) => void;
};

/**
 * 정렬·분배 액션을 EditManager API에 연결하는 훅.
 *
 * `reference`는 기본 `'auto'`이며, `'key-object'`로 전환 시 Key Object가 없으면
 * 선택된 첫 유닛을 자동 지정한다. 선택이 2개 미만으로 줄면 `'auto'`로 복귀한다.
 *
 * @param options - 훅 입력
 * @returns 정렬·분배 액션 파사드
 * @throws 없음
 * @example
 * ```ts
 * const actions = useAlignActions({ editManagerRef, selectedLayouts, alignRevision });
 * actions.align('left');
 * actions.distribute('space-x');
 * ```
 */
export const useAlignActions = (options: UseAlignActionsOptions): UseAlignActionsResult => {
  const { editManagerRef, selectedLayouts, alignRevision } = options;
  const [reference, setReferenceState] = React.useState<AlignReference>('auto');
  const [spacingEnabled, setSpacingEnabled] = React.useState(false);
  const [spacingMm, setSpacingMm] = React.useState(5);

  const manager = editManagerRef.current;
  const capability = React.useMemo<AlignCapability>(
    () => manager?.getAlignCapability()
      ?? { unitCount: 0, canAlign: false, canAlignToSelection: false, canAlignToSpread: false, canUseKeyObject: false, canDistribute: false, canDistributeSpacing: false, keyObjectId: null },
    [manager, selectedLayouts, alignRevision],
  );

  const setReference = React.useCallback((ref: AlignReference): void => {
    const current = editManagerRef.current;
    if (ref === 'key-object') {
      if (current && !current.alignKeyObjectId) {
        const targets = current.getTopLevelDragTargets();
        if (targets.length > 0) current.setAlignKeyObject(targets[0]!.id ?? null);
      }
    }
    setReferenceState(ref);
  }, [editManagerRef]);

  // 선택이 2개 미만으로 줄거나 Key Object가 해제되면 key-object 기준을 auto로 복귀시킨다.
  React.useEffect(() => {
    if (reference === 'key-object' && (capability.unitCount < 2 || capability.keyObjectId === null)) {
      setReferenceState('auto');
    }
  }, [reference, capability.unitCount, capability.keyObjectId]);

  const align = React.useCallback((kind: AlignKind): void => {
    editManagerRef.current?.alignSelectedLayouts(kind, { reference });
  }, [editManagerRef, reference]);

  const distribute = React.useCallback((kind: DistributeKind): void => {
    editManagerRef.current?.distributeSelectedLayouts(kind, {
      reference,
      ...(spacingEnabled && { spacingMm }),
    });
  }, [editManagerRef, reference, spacingEnabled, spacingMm]);

  const setKeyObject = React.useCallback((frameId: string | null): void => {
    editManagerRef.current?.setAlignKeyObject(frameId);
  }, [editManagerRef]);

  return {
    capability,
    reference,
    setReference,
    spacingEnabled,
    setSpacingEnabled,
    spacingMm,
    setSpacingMm,
    align,
    distribute,
    setKeyObject,
  };
};
