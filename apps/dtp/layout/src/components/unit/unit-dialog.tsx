import * as React from 'react';
import { useUnits } from '@publix/layout-editor';
import type { UnitResponse } from '@publix/dtp-dto';
import { fetchApi, getErrorMessage } from '@publix/core';
import {
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@publix/ui';
import { resolveSubmitError } from '@/lib/resolve-submit-error';
import { clearResourceBundleCache } from '@/lib/layout-loader';
import type { UnitListResponse } from '@/lib/list-responses';

const DEFAULTS = {
  fontSize: 'mm',
  lineGap: 'percent',
  letterSpacing: 'percent',
} as const;

type UnitForm = {
  fontSize: string;
  lineGap: string;
  letterSpacing: string;
};

const FONT_SIZE_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: 'Q', label: '급 (Q)' },
  { value: 'pt', label: '포인트 (pt)' },
  { value: 'mm', label: '밀리미터 (mm)' },
];

const LINE_GAP_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: 'H', label: '배 (H)' },
  { value: 'pt', label: '포인트 (pt)' },
  { value: 'mm', label: '밀리미터 (mm)' },
  { value: 'percent', label: '퍼센트 (%)' },
];

const LETTER_SPACING_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: 'U', label: 'U (1/32 em)' },
  { value: 'percent', label: '퍼센트 (%)' },
];

type UnitDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

/**
 * Renders the company unit settings dialog (font size / line gap / letter spacing
 * display units). Loads `GET /admin/units` on open, creates via `POST /admin/units`
 * when the company has no unit row yet, otherwise updates via `PATCH /admin/units/:uid`.
 * After a successful save the editor `UnitProvider` is reloaded.
 *
 * @param props - Dialog open state and change handler.
 * @returns The unit settings dialog element.
 * @throws This component does not throw; request errors are rendered inline.
 *
 * @example
 * ```tsx
 * <UnitDialog open={open} onOpenChange={setOpen} />
 * ```
 */
export function UnitDialog({ open, onOpenChange }: UnitDialogProps): React.ReactElement {
  const { reload } = useUnits();
  const [existingUid, setExistingUid] = React.useState<string | null>(null);
  const [form, setForm] = React.useState<UnitForm>(DEFAULTS);
  const [loading, setLoading] = React.useState(false);
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    void (async () => {
      try {
        const result = await fetchApi<UnitListResponse>('/admin/units');
        const unit = result?.items[0];
        if (cancelled) return;
        if (unit) {
          setExistingUid(unit.uid);
          setForm({
            fontSize: unit.fontSize,
            lineGap: unit.lineGap,
            letterSpacing: unit.letterSpacing,
          });
        } else {
          setExistingUid(null);
          setForm(DEFAULTS);
        }
      } catch (err) {
        if (!cancelled) setError(getErrorMessage(err, '단위 설정을 불러올 수 없습니다.'));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open]);

  const handleSubmit = React.useCallback(
    async (event: React.FormEvent): Promise<void> => {
      event.preventDefault();
      setError(null);
      setSubmitting(true);
      try {
        if (existingUid !== null) {
          await fetchApi<UnitResponse>(`/admin/units/${encodeURIComponent(existingUid)}`, {
            method: 'PATCH',
            body: JSON.stringify(form),
          });
        } else {
          const created = await fetchApi<UnitResponse>('/admin/units', {
            method: 'POST',
            body: JSON.stringify(form),
          });
          if (created !== undefined) setExistingUid(created.uid);
        }
        clearResourceBundleCache();
        await reload();
        onOpenChange(false);
      } catch (err) {
        setError(resolveSubmitError(err, '단위 설정 저장에 실패했습니다.'));
      } finally {
        setSubmitting(false);
      }
    },
    [existingUid, form, reload, onOpenChange],
  );

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen, eventDetails) => {
        if (nextOpen || eventDetails.reason === 'close-press') {
          onOpenChange(nextOpen);
        }
      }}
      disablePointerDismissal
    >
      <DialogContent className="sm:max-w-md" disablePointerDismissal showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>단위 설정</DialogTitle>
          <DialogDescription>
            조판 화면에서 글자크기·행간·자간을 표시할 단위를 설정합니다. 업체별로 하나의 값이 적용됩니다.
          </DialogDescription>
        </DialogHeader>
        {error !== null && (
          <div className="border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive">
            {error}
          </div>
        )}
        {loading ? (
          <div className="flex items-center justify-center py-8 text-muted-foreground">
            불러오는 중...
          </div>
        ) : (
          <form id="unit-form" onSubmit={handleSubmit} className="flex flex-col gap-4 py-2">
            <div className="grid gap-2">
              <Label htmlFor="fontSizeUnit">글자크기</Label>
              <Select
                value={form.fontSize}
                onValueChange={(value) => {
                  if (value !== null) setForm((prev) => ({ ...prev, fontSize: value }));
                }}
              >
                <SelectTrigger id="fontSizeUnit" className="w-full">
                  <SelectValue placeholder="단위를 선택하세요">
                    {FONT_SIZE_OPTIONS.find((opt) => opt.value === form.fontSize)?.label ?? form.fontSize}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {FONT_SIZE_OPTIONS.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="lineGapUnit">행간</Label>
              <Select
                value={form.lineGap}
                onValueChange={(value) => {
                  if (value !== null) setForm((prev) => ({ ...prev, lineGap: value }));
                }}
              >
                <SelectTrigger id="lineGapUnit" className="w-full">
                  <SelectValue placeholder="단위를 선택하세요">
                    {LINE_GAP_OPTIONS.find((opt) => opt.value === form.lineGap)?.label ?? form.lineGap}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {LINE_GAP_OPTIONS.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="letterSpacingUnit">자간</Label>
              <Select
                value={form.letterSpacing}
                onValueChange={(value) => {
                  if (value !== null) setForm((prev) => ({ ...prev, letterSpacing: value }));
                }}
              >
                <SelectTrigger id="letterSpacingUnit" className="w-full">
                  <SelectValue placeholder="단위를 선택하세요">
                    {LETTER_SPACING_OPTIONS.find((opt) => opt.value === form.letterSpacing)?.label ??
                      form.letterSpacing}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {LETTER_SPACING_OPTIONS.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </form>
        )}
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>취소</DialogClose>
          <Button type="submit" form="unit-form" disabled={submitting || loading}>
            {submitting ? '저장 중...' : '저장'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
