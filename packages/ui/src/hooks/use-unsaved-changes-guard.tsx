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
} from '../components/ui/alert-dialog';

/**
 * `useUnsavedChangesGuard` 옵션.
 */
export type UseUnsavedChangesGuardOptions = {
  /**
   * 저장되지 않은 변경사항 존재 여부.
   * `true`인 동안에만 in-app navigation과 `beforeunload`를 차단한다.
   */
  isDirty: boolean;
  /**
   * 명시적 닫기/이탈 시 차단을 우회하기 위한 선택적 ref.
   * `current === true`인 동안에는 `shouldBlockFn`과 `enableBeforeUnload` 모두
   * 차단을 우회한다. 취소 버튼·삭제·저장 후 이동 등 "의도된 이탈" 직전에 `true`로 설정한다.
   */
  isClosingRef?: React.RefObject<boolean>;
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
 * `useBlocker`는 라우터 링크·뒤로가기·`navigate` 호출을 가로채고,
 * `enableBeforeUnload`는 새로고침·탭 닫기·외부 URL 이동을 차단한다.
 * Escape 키 등 외부 닫기 동작에서도 `onOpenChange`를 통해 `blocker.reset()`을 호출해
 * 다이얼로그가 고착되지 않도록 처리한다.
 *
 * @param options - 가드 옵션
 * @returns `ConfirmDialog` — `blocker.status === 'blocked'`일 때만 렌더된다.
 *
 * @example
 * ```tsx
 * const [isDirty, setIsDirty] = React.useState(false);
 * const ConfirmLeaveDialog = useUnsavedChangesGuard({ isDirty });
 *
 * return (
 *   <>
 *     <LayoutEditor onDirtyChange={() => setIsDirty(true)} />
 *     {ConfirmLeaveDialog}
 *   </>
 * );
 * ```
 */
export const useUnsavedChangesGuard = (
  options: UseUnsavedChangesGuardOptions,
): React.ReactElement | null => {
  const {
    isDirty,
    isClosingRef,
    title = '저장하지 않은 변경사항이 있습니다',
    description = '저장하지 않고 이동하면 변경사항이 손실됩니다.',
    proceedLabel = '이동',
    cancelLabel = '취소',
  } = options;

  const proceededRef = React.useRef(false);

  const shouldBlock = (): boolean => {
    if (isClosingRef?.current === true) return false;
    return isDirty;
  };

  const blocker = useBlocker({
    shouldBlockFn: shouldBlock,
    enableBeforeUnload: shouldBlock,
    withResolver: true,
  });

  if (blocker.status !== 'blocked') {
    proceededRef.current = false;
    return null;
  }

  return (
    <AlertDialog
      open
      onOpenChange={(open) => {
        if (!open && !proceededRef.current) blocker.reset?.();
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{cancelLabel}</AlertDialogCancel>
          <AlertDialogAction
            onClick={() => {
              proceededRef.current = true;
              blocker.proceed?.();
            }}
          >
            {proceedLabel}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
};
