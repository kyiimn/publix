/**
 * 단일 페이지 면 번호 수정 다이얼로그.
 *
 * 우클릭 컨텍스트 메뉴 "페이지 번호 수정"에서 열리며, **해당 페이지 하나의
 * 번호만** 수정한다. 확인 시 {@link PageNumberSingleDialogProps.onSubmit}으로
 * (pageId, 새 번호)를 전달하고, 실제 순번 규칙 태움·커밋은 호스트가 수행한다.
 * 앞쪽 번호(최소 허용 번호 미만)와 양의 정수 위반은 다이얼로그가 사전 차단한다.
 */
import * as React from 'react';
import {
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
} from '@publix/ui';

/** 다이얼로그가 수정하는 한 페이지의 상태. */
export type PageNumberSingleTarget = {
  /** 대상 페이지 id. */
  id: string;
  /** 현재 유효 면 번호(표시용). */
  pageNumber: number;
  /** 허용 최소 번호(이전 페이지 유효 번호 + 1) — 미만이면 앞쪽 번호 오류. */
  minNumber: number;
};

type PageNumberSingleDialogProps = {
  /** 다이얼로그 열림 상태. */
  open: boolean;
  /** 열림/닫힘 상태 변경 콜백. */
  onOpenChange: (open: boolean) => void;
  /** 수정 대상 페이지 (닫힘/미선택 시 null). */
  target: PageNumberSingleTarget | null;
  /** 확인 시 새 번호 전달 (실제 규칙 태움·커밋은 호스트가 수행). */
  onSubmit: (pageId: string, pageNumber: number) => void;
};

/**
 * 단일 페이지 면 번호 수정 다이얼로그.
 *
 * @param props - {@link PageNumberSingleDialogProps}
 * @returns Dialog React 요소
 * @throws 이 컴포넌트는 렌더링 중 예외를 던지지 않는다.
 */
export const PageNumberSingleDialog = ({
  open,
  onOpenChange,
  target,
  onSubmit,
}: PageNumberSingleDialogProps): React.ReactElement => {
  const [value, setValue] = React.useState('');
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open || target === null) return;
    setValue(String(target.pageNumber));
    setError(null);
  }, [open, target]);

  const handleConfirm = React.useCallback(() => {
    if (target === null) return;
    const raw = value.trim();
    if (raw === '') {
      setError('면번호를 입력해 주세요.');
      return;
    }
    const parsed = Number(raw);
    if (!Number.isSafeInteger(parsed) || parsed <= 0) {
      setError('면번호는 양의 정수여야 합니다.');
      return;
    }
    if (parsed < target.minNumber) {
      setError('앞쪽 번호는 사용할 수 없습니다. 뒷쪽 번호를 입력해 주세요.');
      return;
    }
    onSubmit(target.id, parsed);
    onOpenChange(false);
  }, [target, value, onSubmit, onOpenChange]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>페이지 번호 수정</DialogTitle>
          <DialogDescription>
            {target !== null
              ? `현재 ${target.pageNumber}면 — 새 번호를 입력하면 이 페이지부터 뒤의 번호가 순서대로 재배열됩니다.`
              : ''}
          </DialogDescription>
        </DialogHeader>

        <div className="flex items-center gap-3">
          <Label htmlFor="page-number-single" className="shrink-0">
            면번호
          </Label>
          <Input
            id="page-number-single"
            type="number"
            inputMode="numeric"
            min={target?.minNumber ?? 1}
            step={1}
            value={value}
            autoFocus
            onChange={(event) => {
              setValue(event.target.value);
              setError(null);
            }}
            className={error !== null ? 'border-destructive' : undefined}
          />
        </div>

        {error !== null && <p className="text-sm text-destructive">{error}</p>}

        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>취소</DialogClose>
          <Button type="button" onClick={handleConfirm}>
            확인
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
