/**
 * 페이지 제거 확인 다이얼로그 (ARCHITECTURE.md "Page Management").
 *
 * 일반 확인 문구와 함께, 선택한 면이 다중 면 걸침 프레임의 소유 면이거나
 * 걸침 대상이면 §6 경고 문구를 추가로 표시한다. 확인은 파괴적(destructive)
 * 스타일이며, 실제 제거는 부모의 `onConfirm`이 수행한다.
 */
import * as React from 'react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@publix/ui';

type PageRemoveConfirmProps = {
  /** 다이얼로그 열림 상태. */
  open: boolean;
  /** 열림/닫힘 상태 변경 콜백. */
  onOpenChange: (open: boolean) => void;
  /** 제거 대상 페이지의 유효 면 번호 목록. */
  pageNumbers: number[];
  /** 선택한 면 중 걸침 소유/대상이 하나라도 있는지 여부. */
  hasCrossPage: boolean;
  /** 삭제 확정 시 호출된다. */
  onConfirm: () => void;
};

/**
 * 페이지 제거 확인 다이얼로그.
 *
 * @param props - {@link PageRemoveConfirmProps}
 * @returns AlertDialog React 요소
 * @throws 이 컴포넌트는 렌더링 중 예외를 던지지 않는다.
 */
export const PageRemoveConfirm = ({
  open,
  onOpenChange,
  pageNumbers,
  hasCrossPage,
  onConfirm,
}: PageRemoveConfirmProps): React.ReactElement => {
  const pageLabel = pageNumbers.length > 0 ? `${pageNumbers.join('·')}면` : '선택한 면';

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>페이지 삭제</AlertDialogTitle>
          <AlertDialogDescription>
            {pageLabel}을 삭제하시겠습니까? 이 작업은 되돌릴 수 없습니다.
            {hasCrossPage && (
              <span className="mt-2 block text-destructive">
                선택한 면은 다중 면 걸침 프레임을 포함하거나 걸침 대상입니다.
                이동/삭제하면 걸침 구성이 해제될 수 있습니다. 계속하시겠습니까?
              </span>
            )}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>취소</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={onConfirm}>
            삭제
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
};
