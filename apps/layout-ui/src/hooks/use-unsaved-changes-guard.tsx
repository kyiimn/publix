import * as React from 'react';
import { useBlocker } from '@tanstack/react-router';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';

/**
 * `useUnsavedChangesGuard` 옵션.
 */
type UseUnsavedChangesGuardOptions = {
  /**
   * 저장되지 않은 변경사항 존재 여부.
   * `true`인 동안에만 in-app navigation과 `beforeunload`를 차단한다.
   */
  isDirty: boolean;
  /**
   * 명시적 닫기/이탈 시 차단을 우회하기 위한 ref.
   * `current === true`인 동안에는 `shouldBlockFn`이 항상 `false`를 반환한다.
   * 취소 버튼·삭제·저장 후 이동 등 "의도된 이탈" 직전에 `true`로 설정한다.
   */
  isClosingRef: React.RefObject<boolean>;
  /**
   * confirm 다이얼로그 제목. 기본값 제공.
   */
  title?: string;
  /**
   * confirm 다이얼로그 본문. 기본값 제공.
   */
  description?: string;
  /**
   * "이동" 버튼 라벨. 기본값 제공.
   */
  proceedLabel?: string;
  /**
   * "취소" 버튼 라벨. 기본값 제공.
   */
  cancelLabel?: string;
};

/**
 * 저장되지 않은 변경사항이 있을 때 in-app navigation과 브라우저 탈출을 차단하고,
 * confirm 다이얼로그를 띄우는 공용 훅.
 *
 * `editor/$uid`와 `ad-editor/$uid` 라우트에서 사용하던 `useBlocker` + `AlertDialog`
 * 패턴을 캡슐화했다. planner 템플릿/면머리 form 라우트에서 동일한 패턴을 재사용한다.
 *
 * @param options - 가드 옵션
 * @returns `ConfirmDialog` — `blocker.status === 'blocked'`일 때만 렌더하면 된다.
 *
 * @example
 * ```tsx
 * const isClosingRef = React.useRef(false);
 * const isDirty = React.useMemo(
 *   () => JSON.stringify(initialData) !== JSON.stringify(latestData),
 *   [initialData, latestData],
 * );
 * const ConfirmDialog = useUnsavedChangesGuard({ isDirty, isClosingRef });
 *
 * return (
 *   <>
 *     {/* ... editor ... *\/}
 *     {ConfirmDialog}
 *   </>
 * );
 * ```
 */
export function useUnsavedChangesGuard(
  options: UseUnsavedChangesGuardOptions,
): React.ReactElement | null {
  const {
    isDirty,
    isClosingRef,
    title = '저장하지 않은 변경사항이 있습니다',
    description = '저장하지 않고 이동하면 변경사항이 손실됩니다.',
    proceedLabel = '이동',
    cancelLabel = '취소',
  } = options;

  const blocker = useBlocker({
    shouldBlockFn: () => {
      if (isClosingRef.current) return false;
      return isDirty;
    },
    enableBeforeUnload: () => isDirty,
    withResolver: true,
  });

  if (blocker.status !== 'blocked') return null;

  return (
    <AlertDialog open>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel onClick={() => blocker.reset?.()}>
            {cancelLabel}
          </AlertDialogCancel>
          <AlertDialogAction onClick={() => blocker.proceed?.()}>
            {proceedLabel}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}