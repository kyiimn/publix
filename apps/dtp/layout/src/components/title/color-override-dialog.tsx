import * as React from 'react';
import type {
  ColorOverrideResponse,
  TitleColorOperation,
  TitleResponse,
} from '@publix/dtp-dto';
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
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  UnitInput,
} from '@publix/ui';
import { resolveSubmitError } from '@/lib/resolve-submit-error';

const COLOR_OPERATIONS = ['OVERRIDE', 'EXTEND', 'HIDE'] as const;

const OPERATION_LABELS: Record<TitleColorOperation, string> = {
  OVERRIDE: '덮어쓰기',
  EXTEND: '추가',
  HIDE: '숨김',
};

type OverrideRow = {
  swatchKey: string;
  operation: TitleColorOperation;
  c: string;
  m: string;
  y: string;
  k: string;
};

const emptyRow = (): OverrideRow => ({
  swatchKey: '',
  operation: 'OVERRIDE',
  c: '0',
  m: '0',
  y: '0',
  k: '0',
});

const isChannelText = (value: string): boolean => /^\d+$/.test(value.trim());

/**
 * Validates override rows and converts them into the PUT request payload.
 *
 * @param rows - Color override rows edited in the dialog.
 * @returns API payload when valid, or an error message.
 * @throws This function does not throw.
 *
 * @example
 * ```ts
 * buildColorOverridePayload([{ swatchKey: 'Body', operation: 'HIDE', c: '0', m: '0', y: '0', k: '0' }]);
 * // → { ok: true, items: [{ swatchKey: 'Body', operation: 'HIDE', sort: 0 }] }
 * ```
 */
export const buildColorOverridePayload = (
  rows: OverrideRow[],
): { ok: true; items: ColorOverrideResponse['items'] } | { ok: false; message: string } => {
  const keys = new Set<string>();
  const items: ColorOverrideResponse['items'] = [];
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index];
    if (!row) continue;
    const swatchKey = row.swatchKey.trim();
    if (swatchKey === '') {
      return { ok: false, message: `${index + 1}번째 행: 스와치 이름을 입력하세요.` };
    }
    if (keys.has(swatchKey)) {
      return { ok: false, message: `중복된 스와치 이름이 있습니다: ${swatchKey}` };
    }
    keys.add(swatchKey);
    if (row.operation === 'HIDE') {
      items.push({ swatchKey, operation: 'HIDE', c: null, m: null, y: null, k: null, sort: index });
      continue;
    }
    const channels = [row.c, row.m, row.y, row.k] as const;
    const numbers: number[] = [];
    for (const channel of channels) {
      if (!isChannelText(channel)) {
        return { ok: false, message: `${index + 1}번째 행: CMYK는 0~100 정수로 입력하세요.` };
      }
      const num = Number(channel.trim());
      if (num < 0 || num > 100) {
        return { ok: false, message: `${index + 1}번째 행: CMYK는 0~100 정수로 입력하세요.` };
      }
      numbers.push(num);
    }
    const [c, m, y, k] = numbers;
    items.push({
      swatchKey,
      operation: row.operation,
      c: c ?? 0,
      m: m ?? 0,
      y: y ?? 0,
      k: k ?? 0,
      sort: index,
    });
  }
  return { ok: true, items };
};

type ColorOverrideDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: TitleResponse | undefined;
};

/**
 * Renders the title-level color override dialog.
 *
 * Loads the current override via `GET /titles/:uid/color-override` and saves with
 * `PUT /titles/:uid/color-override`.
 *
 * @param props - Dialog state and the target title.
 * @returns The color override dialog element.
 * @throws This component does not throw; request errors are rendered inline.
 *
 * @example
 * ```tsx
 * <ColorOverrideDialog open={open} onOpenChange={setOpen} title={title} />
 * ```
 */
export function ColorOverrideDialog({
  open,
  onOpenChange,
  title,
}: ColorOverrideDialogProps): React.ReactElement {
  const [rows, setRows] = React.useState<OverrideRow[]>([]);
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
        const override = await fetchApi<ColorOverrideResponse>(
          `/titles/${encodeURIComponent(title.uid)}/color-override`,
        );
        if (cancelled) return;
        setRows(
          (override?.items ?? []).map((item) => ({
            swatchKey: item.swatchKey,
            operation: item.operation,
            c: String(item.c ?? 0),
            m: String(item.m ?? 0),
            y: String(item.y ?? 0),
            k: String(item.k ?? 0),
          })),
        );
      } catch (err) {
        if (!cancelled) setError(getErrorMessage(err, '색상 오버라이드를 불러올 수 없습니다.'));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, title]);

  const updateRow = React.useCallback(
    (index: number, patch: Partial<OverrideRow>): void => {
      setRows((prev) => prev.map((row, i) => (i === index ? { ...row, ...patch } : row)));
    },
    [],
  );

  const handleSubmit = React.useCallback(
    async (event: React.FormEvent): Promise<void> => {
      event.preventDefault();
      if (!title) return;
      const payload = buildColorOverridePayload(rows);
      if (!payload.ok) {
        setError(payload.message);
        return;
      }
      setError(null);
      setSubmitting(true);
      try {
        await fetchApi<ColorOverrideResponse>(
          `/titles/${encodeURIComponent(title.uid)}/color-override`,
          { method: 'PUT', body: JSON.stringify({ items: payload.items }) },
        );
        onOpenChange(false);
      } catch (err) {
        setError(resolveSubmitError(err, '색상 오버라이드 저장에 실패했습니다.'));
      } finally {
        setSubmitting(false);
      }
    },
    [title, rows, onOpenChange],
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
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl" disablePointerDismissal showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>출판물 색상 오버라이드</DialogTitle>
          <DialogDescription>
            {title ? `"${title.name}" 출판물의 CMYK 색상 스와치를 재정의·추가·숨김 처리합니다.` : ''}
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
          <form id="color-override-form" onSubmit={handleSubmit} className="flex flex-col gap-3 py-2">
            {rows.length === 0 && (
              <p className="text-sm text-muted-foreground">등록된 오버라이드 항목이 없습니다.</p>
            )}
            {rows.map((row, index) => (
              <div key={index} className="grid grid-cols-12 items-end gap-2 rounded border p-2">
                <div className="col-span-3 grid gap-1">
                  <Label htmlFor={`override-key-${index}`}>스와치 이름</Label>
                  <Input
                    id={`override-key-${index}`}
                    value={row.swatchKey}
                    onChange={(event) => updateRow(index, { swatchKey: event.target.value })}
                  />
                </div>
                <div className="col-span-3 grid gap-1">
                  <Label htmlFor={`override-op-${index}`}>작업</Label>
                  <Select
                    value={row.operation}
                    onValueChange={(value) => {
                      if (value === 'OVERRIDE' || value === 'EXTEND' || value === 'HIDE') {
                        updateRow(index, { operation: value });
                      }
                    }}
                  >
                    <SelectTrigger id={`override-op-${index}`} className="w-full">
                      <SelectValue placeholder="작업">{OPERATION_LABELS[row.operation]}</SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {COLOR_OPERATIONS.map((op) => (
                        <SelectItem key={op} value={op}>
                          {OPERATION_LABELS[op]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                {(['c', 'm', 'y', 'k'] as const).map((channel) => (
                  <div key={channel} className="col-span-1 grid gap-1">
                    <Label htmlFor={`override-${channel}-${index}`}>{channel.toUpperCase()}</Label>
                    <UnitInput
                      id={`override-${channel}-${index}`}
                      min={0}
                      max={100}
                      step={1}
                      value={row[channel] === '' ? null : Number(row[channel])}
                      disabled={row.operation === 'HIDE'}
                      onChange={(event) => updateRow(index, { [channel]: event.target.value })}
                      showStepButtons2
                    />
                  </div>
                ))}
                <div className="col-span-1 flex justify-end">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setRows((prev) => prev.filter((_, i) => i !== index))}
                  >
                    삭제
                  </Button>
                </div>
              </div>
            ))}
            <div>
              <Button type="button" size="sm" variant="outline" onClick={() => setRows((prev) => [...prev, emptyRow()])}>
                항목 추가
              </Button>
            </div>
          </form>
        )}
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>취소</DialogClose>
          <Button type="submit" form="color-override-form" disabled={submitting || loading}>
            {submitting ? '저장 중...' : '저장'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
