import * as React from 'react';
import type { FontPolicyResponse, FontResponse, TitleResponse } from '@publix/dtp-dto';
import type { FontListResponse } from '@/lib/list-responses';
import { fetchApi, getErrorMessage } from '@publix/core';
import {
  Button,
  Checkbox,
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

const POLICY_MODES = ['INHERIT_ALL', 'ALLOWLIST', 'EXTEND'] as const;
type PolicyMode = (typeof POLICY_MODES)[number];

const POLICY_MODE_LABELS: Record<PolicyMode, string> = {
  INHERIT_ALL: '전체 상속 (업체 기본값)',
  ALLOWLIST: '허용 목록만 사용',
  EXTEND: '업체 기본값 + 추가 허용',
};

type FontPolicyDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: TitleResponse | undefined;
};

/**
 * Renders the title-level font policy dialog.
 *
 * Loads the current policy via `GET /titles/:uid/font-policy` and the company
 * font list via `GET /admin/fonts`, then saves with `PUT /titles/:uid/font-policy`.
 *
 * @param props - Dialog state and the target title.
 * @returns The font policy dialog element.
 * @throws This component does not throw; request errors are rendered inline.
 *
 * @example
 * ```tsx
 * <FontPolicyDialog open={open} onOpenChange={setOpen} title={title} />
 * ```
 */
export function FontPolicyDialog({
  open,
  onOpenChange,
  title,
}: FontPolicyDialogProps): React.ReactElement {
  const [fonts, setFonts] = React.useState<FontResponse[]>([]);
  const [policyMode, setPolicyMode] = React.useState<PolicyMode>('INHERIT_ALL');
  const [selected, setSelected] = React.useState<Set<string>>(new Set());
  const [loading, setLoading] = React.useState(false);
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open || !title) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    void (async () => {
      try {
        const [fontsRes, policy] = await Promise.all([
          fetchApi<FontListResponse>('/admin/fonts?sortBy=sort&sortOrder=asc'),
          fetchApi<FontPolicyResponse>(`/titles/${encodeURIComponent(title.uid)}/font-policy`),
        ]);
        if (cancelled) return;
        setFonts(fontsRes?.items ?? []);
        setPolicyMode(policy?.policyMode ?? 'INHERIT_ALL');
        setSelected(new Set((policy?.items ?? []).map((item) => item.fontUid)));
      } catch (err) {
        if (!cancelled) setError(getErrorMessage(err, '폰트 정책을 불러올 수 없습니다.'));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, title]);

  const toggleFont = React.useCallback((fontUid: string, checked: boolean): void => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (checked) next.add(fontUid);
      else next.delete(fontUid);
      return next;
    });
  }, []);

  const handleSubmit = React.useCallback(
    async (event: React.FormEvent): Promise<void> => {
      event.preventDefault();
      if (!title) return;
      setError(null);
      setSubmitting(true);
      try {
        const items = fonts
          .filter((font) => selected.has(font.uid))
          .map((font, index) => ({ fontUid: font.uid, sort: index }));
        await fetchApi<FontPolicyResponse>(
          `/titles/${encodeURIComponent(title.uid)}/font-policy`,
          { method: 'PUT', body: JSON.stringify({ policyMode, items }) },
        );
        onOpenChange(false);
      } catch (err) {
        setError(resolveSubmitError(err, '폰트 정책 저장에 실패했습니다.'));
      } finally {
        setSubmitting(false);
      }
    },
    [title, fonts, selected, policyMode, onOpenChange],
  );

  const showItems = policyMode !== 'INHERIT_ALL';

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
      <DialogContent className="sm:max-w-lg" disablePointerDismissal showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>출판물 폰트 정책</DialogTitle>
          <DialogDescription>
            {title ? `"${title.name}" 출판물에서 사용할 글꼴 정책을 설정합니다.` : ''}
          </DialogDescription>
        </DialogHeader>
        {error && (
          <div className="border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive">
            {error}
          </div>
        )}
        {loading ? (
          <div className="flex items-center justify-center py-8 text-muted-foreground">
            불러오는 중...
          </div>
        ) : (
          <form id="font-policy-form" onSubmit={handleSubmit} className="flex flex-col gap-4 py-2">
            <div className="grid gap-2">
              <Label htmlFor="policyMode">정책 모드</Label>
              <Select
                value={policyMode}
                onValueChange={(value) => {
                  if (value === 'INHERIT_ALL' || value === 'ALLOWLIST' || value === 'EXTEND') {
                    setPolicyMode(value);
                  }
                }}
              >
                <SelectTrigger id="policyMode" className="w-full">
                  <SelectValue placeholder="정책 모드">
                    {POLICY_MODE_LABELS[policyMode]}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {POLICY_MODES.map((mode) => (
                    <SelectItem key={mode} value={mode}>
                      {POLICY_MODE_LABELS[mode]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {showItems && (
              <div className="grid gap-2">
                <Label>글꼴 목록</Label>
                {fonts.length === 0 ? (
                  <p className="text-sm text-muted-foreground">등록된 글꼴이 없습니다.</p>
                ) : (
                  <ul className="max-h-64 divide-y overflow-auto rounded border">
                    {fonts.map((font) => (
                      <li key={font.uid} className="flex items-center gap-2 px-3 py-2">
                        <Checkbox
                          id={`font-policy-${font.uid}`}
                          checked={selected.has(font.uid)}
                          onCheckedChange={(checked) => toggleFont(font.uid, checked === true)}
                        />
                        <Label htmlFor={`font-policy-${font.uid}`} className="flex-1 text-sm">
                          {font.name}
                        </Label>
                        <span className="text-xs text-muted-foreground">{font.fileName}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </form>
        )}
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>취소</DialogClose>
          <Button type="submit" form="font-policy-form" disabled={submitting || loading}>
            {submitting ? '저장 중...' : '저장'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
