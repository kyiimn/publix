/**
 * 면 번호 일괄 편집 다이얼로그 (docs/page-manage.md §4.4).
 *
 * 전 페이지를 문서 순서대로 나열하고, 각 행의 번호를 직접 수정하게 한다.
 * 빈 값은 auto(미지정)를 의미하며, 변경된 행만 `PageNumberEdit[]`로 반환한다.
 * 중복 번호는 허용한다 — 실제 충돌 해소(밀기)는 부모가 담당한다.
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

/**
 * 한 페이지의 면 번호 편집 결과.
 *
 * `pageNumber`를 생략하면 auto로 전환한다. `exactOptionalPropertyTypes`
 * 규칙에 따라 auto는 `pageNumber: undefined`가 아니라 키 자체를 두지 않는다.
 */
export type PageNumberEdit = {
  /** 대상 페이지 id. */
  id: string;
  /** 새 explicit 면 번호(양의 정수). 키가 없으면 auto. */
  pageNumber?: number;
};

type PageNumberDialogProps = {
  /** 다이얼로그 열림 상태. */
  open: boolean;
  /** 열림/닫힘 상태 변경 콜백. */
  onOpenChange: (open: boolean) => void;
  /** 문서 순서(유효 번호 오름차순)의 페이지 목록. */
  pages: ReadonlyArray<{ id: string; pageNumber: number; width: number; height: number }>;
  /** 확인 시 변경된 행의 배정 목록을 전달한다. */
  onConfirm: (assignments: PageNumberEdit[]) => void;
};

/**
 * 면 번호 일괄 편집 다이얼로그.
 *
 * @param props - {@link PageNumberDialogProps}
 * @returns Dialog React 요소
 * @throws 이 컴포넌트는 렌더링 중 예외를 던지지 않는다.
 */
export function PageNumberDialog({
  open,
  onOpenChange,
  pages,
  onConfirm,
}: PageNumberDialogProps): React.ReactElement {
  const [values, setValues] = React.useState<Record<string, string>>({});
  const pagesRef = React.useRef(pages);
  pagesRef.current = pages;

  React.useEffect(() => {
    if (!open) return;
    const next: Record<string, string> = {};
    for (const page of pagesRef.current) {
      next[page.id] = String(page.pageNumber);
    }
    setValues(next);
  }, [open]);

  const invalidIds = React.useMemo((): Set<string> => {
    const invalid = new Set<string>();
    for (const page of pages) {
      const raw = (values[page.id] ?? String(page.pageNumber)).trim();
      if (raw === '') continue;
      const value = Number(raw);
      if (!Number.isSafeInteger(value) || value <= 0) invalid.add(page.id);
    }
    return invalid;
  }, [pages, values]);

  const hasError = invalidIds.size > 0;

  const handleConfirm = React.useCallback(() => {
    if (hasError) return;
    const assignments: PageNumberEdit[] = [];
    for (const page of pages) {
      const raw = (values[page.id] ?? String(page.pageNumber)).trim();
      if (raw === '') {
        assignments.push({ id: page.id });
        continue;
      }
      const value = Number(raw);
      if (value !== page.pageNumber) {
        assignments.push({ id: page.id, pageNumber: value });
      }
    }
    if (assignments.length > 0) {
      onConfirm(assignments);
    }
    onOpenChange(false);
  }, [hasError, pages, values, onConfirm, onOpenChange]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>면 번호 수정</DialogTitle>
          <DialogDescription>
            각 면의 번호를 수정합니다. 비우면 자동 번호가 부여됩니다. 중복 번호는 확인 후 뒤로 밀립니다.
          </DialogDescription>
        </DialogHeader>

        <div className="flex max-h-[60vh] flex-col gap-2 overflow-y-auto pr-1">
          {pages.map((page) => {
            const value = values[page.id] ?? String(page.pageNumber);
            const isInvalid = invalidIds.has(page.id);
            return (
              <div key={page.id} className="flex items-center gap-3">
                <div
                  className="flex h-11 items-center justify-center border bg-muted font-mono text-xs text-muted-foreground"
                  style={{ aspectRatio: `${page.width} / ${page.height}`, minWidth: '2rem' }}
                  aria-hidden
                >
                  {page.pageNumber}
                </div>
                <div className="flex flex-1 items-center gap-2">
                  <Label htmlFor={`page-number-${page.id}`} className="shrink-0">
                    면번호
                  </Label>
                  <Input
                    id={`page-number-${page.id}`}
                    type="number"
                    inputMode="numeric"
                    min={1}
                    step={1}
                    value={value}
                    onChange={(event) => {
                      const next = event.target.value;
                      setValues((prev) => ({ ...prev, [page.id]: next }));
                    }}
                    placeholder="자동"
                    className={isInvalid ? 'border-destructive' : undefined}
                  />
                </div>
              </div>
            );
          })}
        </div>

        {hasError && (
          <p className="text-sm text-destructive">면번호는 양의 정수여야 합니다.</p>
        )}

        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>취소</DialogClose>
          <Button type="button" onClick={handleConfirm} disabled={hasError}>
            확인
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
