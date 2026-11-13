import type { EditManager, LayoutElement } from 'layout-element/react';

/**
 * 새 lockup API를 포함한 EditManager의 구조적 확장.
 *
 * 호스트는 패키지의 빌드된 타입을 사용하므로, 패키지 재빌드 전까지 신규
 * 메서드가 타입에 없다. 런타임 계약은 유지하고 호스트에서만 구조적으로 넓힌다.
 */
export type LockupCapableManager = EditManager & {
  getLockupState?: () => { uid: string; memberIds: string[] } | null;
  validateLockupCreation?: (memberIds: readonly string[]) => { ok: boolean };
  createLockup?: (memberIds: readonly string[]) => string | null;
  disbandLockup?: (uid: string) => boolean;
};

export type LockupActionState = {
  /** lockup API를 지원하는 EditManager (없으면 null). */
  manager: LockupCapableManager | null;
  /** 현재 선택이 한 lockup 전체일 때 그 lockup. */
  lockup: { uid: string; memberIds: string[] } | null;
  /** 선택된 프레임 id 목록. */
  memberIds: string[];
  /** §6.1 검증을 통과해 묶음 만들기가 가능한지. */
  canCreate: boolean;
  /** 선택 집합에 lockup 멤버가 1개라도 포함되는지 (부분/혼합 선택 포함). */
  hasLockupMember: boolean;
};

/**
 * 선택 상태에서 lockup 액션 상태를 파생한다.
 *
 * context menu / keyboard / ribbon 훅이 같은 계산을 중복하지 않도록 단일
 * 함수로 모은다.
 *
 * @param managerRef - EditManager ref
 * @param selectedLayouts - 현재 선택된 레이아웃 요소
 * @returns lockup 상태와 액션 활성 조건
 * @throws 없음
 * @example
 * ```ts
 * const state = deriveLockupActionState(editManagerRef, selectedLayouts);
 * if (state.canCreate) state.manager?.createLockup?.(state.memberIds);
 * ```
 */
export const deriveLockupActionState = (
  managerRef: { current: EditManager | null },
  selectedLayouts: readonly LayoutElement[],
): LockupActionState => {
  const manager = managerRef.current as LockupCapableManager | null;
  const memberIds = selectedLayouts
    .filter(layout => layout.localName === 'x-layout-frame')
    .map(layout => layout.id)
    .filter((id): id is string => id.length > 0);
  const lockup = selectedLayouts.length > 0 ? manager?.getLockupState?.() ?? null : null;
  const canCreate = !lockup
    && memberIds.length >= 2
    && manager?.validateLockupCreation?.(memberIds).ok === true;
  const hasLockupMember = selectedLayouts.some(layout => {
    const lockupId = (layout as LayoutElement & { lockupId?: string }).lockupId;
    return typeof lockupId === 'string' && lockupId.length > 0;
  });
  return { manager, lockup, memberIds, canCreate, hasLockupMember };
};
