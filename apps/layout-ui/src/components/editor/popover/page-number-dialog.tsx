/**
 * 면 번호 일괄 편집 다이얼로그 (ARCHITECTURE.md "Page Management").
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
  pages: ReadonlyArray<PageNumberDialogPage>;
  /** 확인 시 변경된 행의 배정 목록을 전달한다. */
  onConfirm: (assignments: PageNumberEdit[]) => void;
};

/** 면 번호 편집 다이얼로그가 표시·편집하는 한 페이지의 상태. */
type PageNumberDialogPage = {
  /** 페이지 id. */
  id: string;
  /** 현재 유효 면 번호 (auto/explicit 공통 표시값). */
  pageNumber: number;
  /** 현재 explicit 번호 보유 여부 (false = auto). */
  explicit: boolean;
  /** 페이지 너비(mm) — 셀 종횡비 표시. */
  width: number;
  /** 페이지 높이(mm) — 셀 종횡비 표시. */
  height: number;
};

/**
 * 사용자가 편집한 행만으로 면 번호 배정 목록을 만든다.
 *
 * 편집되지 않은 행(미편집 auto 포함)은 배정에서 제외해 불필요한 auto→explicit
 * 전환·번호 하락을 막는다. 편집된 행은 빈 값이면 auto 전환, 숫자면 explicit
 * 지정으로 해석한다. 기존 explicit 값을 그대로 재입력한 경우는 배정에서
 * 제외한다(변경 없음).
 *
 * @param pages - 다이얼로그 페이지 목록
 * @param values - id → 입력 문자열 맵
 * @param editedIds - 사용자가 실제로 편집한 행의 id 집합
 * @returns 변경된 행의 배정 목록 (순서는 pages 순서 유지)
 * @throws 없음 — 입력이 비어 있으면 빈 배열
 *
 * @example
 * buildPageNumberAssignments(
 *   [{ id: 'p1', pageNumber: 1, explicit: true }, { id: 'p2', pageNumber: 2, explicit: false }],
 *   { p1: '2', p2: '2' },
 *   new Set(['p1']),
 * ); // → [{ id: 'p1', pageNumber: 2 }] — 미편집 auto p2는 제외
 */
export const buildPageNumberAssignments = (
  pages: ReadonlyArray<{ id: string; pageNumber: number; explicit: boolean }>,
  values: Readonly<Record<string, string>>,
  editedIds: ReadonlySet<string>,
): PageNumberEdit[] => {
  const assignments: PageNumberEdit[] = [];
  for (const page of pages) {
    if (!editedIds.has(page.id)) continue;
    const raw = (values[page.id] ?? String(page.pageNumber)).trim();
    if (raw === '') {
      if (page.explicit) assignments.push({ id: page.id });
    } else {
      const value = Number(raw);
      if (!page.explicit || value !== page.pageNumber) {
        assignments.push({ id: page.id, pageNumber: value });
      }
    }
  }
  return assignments;
};

/**
 * 면 번호 일괄 편집 다이얼로그.
 *
 * @param props - {@link PageNumberDialogProps}
 * @returns Dialog React 요소
 * @throws 이 컴포넌트는 렌더링 중 예외를 던지지 않는다.
 */
export const PageNumberDialog = ({
  open,
  onOpenChange,
  pages,
  onConfirm,
}: PageNumberDialogProps): React.ReactElement => {
  const [values, setValues] = React.useState<Record<string, string>>({});
  const [editedIds, setEditedIds] = React.useState<ReadonlySet<string>>(new Set());
  const pagesRef = React.useRef(pages);
  pagesRef.current = pages;

  React.useEffect(() => {
    if (!open) return;
    const next: Record<string, string> = {};
    for (const page of pagesRef.current) {
      next[page.id] = String(page.pageNumber);
    }
    setValues(next);
    setEditedIds(new Set());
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
    const assignments = buildPageNumberAssignments(pages, values, editedIds);
    if (assignments.length > 0) {
      onConfirm(assignments);
    }
    onOpenChange(false);
  }, [hasError, pages, values, editedIds, onConfirm, onOpenChange]);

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
                      setEditedIds((prev) => {
                        if (prev.has(page.id)) return prev;
                        const nextSet = new Set(prev);
                        nextSet.add(page.id);
                        return nextSet;
                      });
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
};
