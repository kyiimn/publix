import * as React from 'react';
import {
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
} from '@publix/ui';
import type { UseFindReplaceResult } from '../../hooks/use-find-replace';

export type FindReplaceDialogProps = {
  /** 다이얼로그 열림 상태. */
  open: boolean;
  /** 열림/닫힘 상태 변경 콜백 (Escape·배경 클릭 시 false). */
  onOpenChange: (open: boolean) => void;
  /** `useFindReplace` 결과 — 모든 상태와 액션을 표현형으로 주입받는다. */
  result: UseFindReplaceResult;
};

/**
 * 찾기/바꾸기 Dialog (제어형 표시 전용).
 *
 * 모든 상태·액션은 `result`(=`useFindReplace` 결과)에서 오며, 이 컴포넌트는
 * 렌더링과 키보드(Enter=다음, Shift+Enter=이전, Escape=닫기)만 담당한다.
 *
 * @param props - {@link FindReplaceDialogProps}
 * @returns 찾기/바꾸기 Dialog JSX
 * @throws 없음
 */
export const FindReplaceDialog = ({
  open,
  onOpenChange,
  result,
}: FindReplaceDialogProps): React.ReactElement => {
  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    if (event.shiftKey) result.findPrev();
    else result.findNext();
  };

  const statusLabel =
    result.status === 'no-result'
      ? '일치 항목 없음'
      : result.status === 'replaced-all'
        ? `${result.replacedCount}개 바꿈`
        : result.total > 0
          ? `${result.activeIndex + 1}/${result.total}`
          : '';

  return (
    <Dialog open={open} onOpenChange={onOpenChange} modal={false} disablePointerDismissal>
      <DialogContent
        showOverlay={false}
        className="shadow-lg sm:max-w-md"
        onKeyDown={handleKeyDown}
      >
        <DialogHeader>
          <DialogTitle>찾기/바꾸기</DialogTitle>
        </DialogHeader>
        <div className="flex flex-col gap-2">
          <div className="flex flex-col gap-1">
            <Label htmlFor="find-replace-query">찾기</Label>
            <Input
              id="find-replace-query"
              autoFocus
              type="text"
              value={result.query}
              onChange={(event) => result.setQuery(event.target.value)}
              placeholder="찾을 내용..."
            />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="find-replace-replacement">바꾸기</Label>
            <Input
              id="find-replace-replacement"
              type="text"
              value={result.replacement}
              onChange={(event) => result.setReplacement(event.target.value)}
              placeholder="바꿀 내용..."
            />
          </div>
          <div className="flex items-center gap-4">
            <div className="flex items-center gap-2">
              <Checkbox
                id="find-replace-match-case"
                checked={result.matchCase}
                onCheckedChange={(checked) => result.setMatchCase(checked)}
              />
              <Label htmlFor="find-replace-match-case">대소문자 구분</Label>
            </div>
            <div className="flex items-center gap-2">
              <Checkbox
                id="find-replace-whole-word"
                checked={result.wholeWord}
                onCheckedChange={(checked) => result.setWholeWord(checked)}
              />
              <Label htmlFor="find-replace-whole-word">전체 단어만</Label>
            </div>
          </div>
          <p
            className="min-h-4 text-xs text-muted-foreground"
            aria-live="polite"
            data-testid="find-replace-status"
          >
            {statusLabel}
          </p>
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={result.findPrev}>
            이전
          </Button>
          <Button type="button" variant="outline" onClick={result.findNext}>
            다음
          </Button>
          <Button type="button" onClick={result.replaceCurrent}>
            바꾸기
          </Button>
          <Button type="button" onClick={result.replaceAll}>
            모두 바꾸기
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
