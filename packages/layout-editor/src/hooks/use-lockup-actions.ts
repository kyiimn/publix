import * as React from 'react';
import type { EditManager, LayoutElement } from 'layout-element/react';
import { deriveLockupActionState } from '../lib/lockup-actions';

export type LockupActions = {
  /** 현재 선택이 정확히 한 lockup의 전체 멤버일 때 그 lockup. */
  lockup: { uid: string; memberIds: string[] } | null;
  /** §6.1 검증을 통과해 묶음 만들기가 가능한지. */
  canCreate: boolean;
  /** 선택 집합에 lockup 멤버가 1개라도 포함되는지 (부분/혼합 선택 포함). */
  hasLockupMember: boolean;
  /** 선택된 프레임으로 lockup을 생성한다. */
  create: () => void;
  /** 현재 lockup을 해제한다. */
  disband: () => void;
};

/**
 * 선택 상태에서 lockup 액션(생성/해제/활성 조건)을 파생한다.
 *
 * @param editManagerRef - EditManager ref
 * @param selectedLayouts - 현재 선택된 레이아웃 요소
 * @returns lockup 상태와 액션 핸들러
 * @throws 없음
 * @example
 * ```tsx
 * const lockup = useLockupActions(editManagerRef, selectedLayouts);
 * <button disabled={!lockup.canCreate} onClick={lockup.create}>묶음</button>
 * ```
 */
export const useLockupActions = (
  editManagerRef: React.RefObject<EditManager | null>,
  selectedLayouts: readonly LayoutElement[],
): LockupActions => {
  const { manager, lockup, memberIds, canCreate, hasLockupMember } = deriveLockupActionState(editManagerRef, selectedLayouts);

  const create = React.useCallback((): void => {
    if (!canCreate) return;
    manager?.createLockup?.(memberIds);
  }, [canCreate, manager, memberIds]);

  const disband = React.useCallback((): void => {
    if (!lockup) return;
    manager?.disbandLockup?.(lockup.uid);
  }, [lockup, manager]);

  return { lockup, canCreate, hasLockupMember, create, disband };
};
