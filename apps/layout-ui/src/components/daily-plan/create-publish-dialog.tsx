import * as React from 'react';
import { z } from 'zod';
import type { MediaResponse, NextPubDateResponse, GenerateDailyResponse } from '@paper-gen/dto';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { fetchApi, buildQueryString } from '@/lib/api';

const createPublishFormSchema = z.object({
  mediaUid: z.string().uuid('매체를 선택하세요'),
  pubDate: z.string().regex(/^\d{8}$/, '게재일은 YYYYMMDD 형식이어야 합니다'),
  pressNum: z.number().int().min(1, '1 이상의 정수를 입력하세요'),
});

export type CreatePublishFormData = z.infer<typeof createPublishFormSchema>;

interface CreatePublishDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (pubDate: string) => void;
  media: MediaResponse | undefined;
}

/**
 * Format a YYYYMMDD string into YYYY-MM-DD for display.
 *
 * @param pubDate - 8-digit date string (e.g. "20260727")
 * @returns Formatted date string (e.g. "2026-07-27"), or the original string if the format is unexpected
 *
 * @example
 * formatPubDate("20260727") // "2026-07-27"
 */
const formatPubDate = (pubDate: string): string => {
  if (pubDate.length !== 8 || !/^\d{8}$/.test(pubDate)) return pubDate;
  return `${pubDate.slice(0, 4)}-${pubDate.slice(4, 6)}-${pubDate.slice(6, 8)}`;
};

/**
 * Parse a YYYY-MM-DD display string back into YYYYMMDD.
 *
 * @param display - Display string (e.g. "2026-07-27")
 * @returns YYYYMMDD string (e.g. "20260727"), or the original input if it doesn't match the expected format
 *
 * @example
 * parsePubDateDisplay("2026-07-27") // "20260727"
 */
const parsePubDateDisplay = (display: string): string => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(display);
  if (!match) return display;
  return `${match[1]}${match[2]}${match[3]}`;
};

export function CreatePublishDialog({
  open,
  onOpenChange,
  onCreated,
  media,
}: CreatePublishDialogProps): React.ReactElement {
  const [form, setForm] = React.useState<CreatePublishFormData>({
    mediaUid: '',
    pubDate: '',
    pressNum: 1,
  });
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string[]>>({});
  const [error, setError] = React.useState<string | null>(null);
  const [submitting, setSubmitting] = React.useState(false);
  const [loadingDefaults, setLoadingDefaults] = React.useState(false);

  React.useEffect(() => {
    if (!open) return;
    setFieldErrors({});
    setError(null);
    setSubmitting(false);
    if (!media) {
      setForm({ mediaUid: '', pubDate: '', pressNum: 1 });
      return;
    }
    setForm({ mediaUid: media.uid, pubDate: '', pressNum: media.pressNum + 1 });
    setLoadingDefaults(true);
    void (async () => {
      try {
        const result = await fetchApi<NextPubDateResponse>(
          `/planner/daily-plan/next-pub-date${buildQueryString({ mediaUid: media.uid })}`,
        );
        if (result) {
          setForm((prev) => ({ ...prev, pubDate: result.pubDate, pressNum: result.pressNum }));
        }
      } catch {
        // Keep media-based defaults if the next-pub-date lookup fails
      } finally {
        setLoadingDefaults(false);
      }
    })();
  }, [open, media]);

  const handleSubmit = React.useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      const parsed = createPublishFormSchema.safeParse(form);
      if (!parsed.success) {
        setFieldErrors(parsed.error.flatten().fieldErrors as Record<string, string[]>);
        return;
      }
      setFieldErrors({});
      setError(null);
      setSubmitting(true);
      try {
        const result = await fetchApi<GenerateDailyResponse>('/planner/daily-plan/generate-daily', {
          method: 'POST',
          body: JSON.stringify(parsed.data),
        });
        if (!result) throw new Error('일일 계획을 생성할 수 없습니다.');
        onOpenChange(false);
        onCreated(result.publish.pubDate);
      } catch (err) {
        const message = err instanceof Error ? err.message : (String(err) || '요청을 처리할 수 없습니다.');
        setError(message);
      } finally {
        setSubmitting(false);
      }
    },
    [form, onCreated, onOpenChange],
  );

  return (
    <Dialog open={open} onOpenChange={(v, eventDetails) => {
      if (v || eventDetails.reason === 'close-press') {
        onOpenChange(v);
      }
    }} disablePointerDismissal>
      <DialogContent className="sm:max-w-md" disablePointerDismissal showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>일일 계획 생성</DialogTitle>
          <DialogDescription>
            게재일을 생성하고 주간계획에서 해당 요일의 데이터를 복사하여 일일계획을 만듭니다.
          </DialogDescription>
        </DialogHeader>
        {error && (
          <div className="rounded-md border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive">
            {error}
          </div>
        )}
        <form id="create-publish-form" onSubmit={handleSubmit} className="flex flex-col gap-4 py-2">
          <div className="grid gap-2">
            <Label htmlFor="mediaName">매체</Label>
            <Input id="mediaName" value={media?.name ?? ''} disabled />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="pubDate">게재일 <span className="text-destructive">*</span></Label>
            <Input
              id="pubDate"
              type="date"
              value={form.pubDate ? formatPubDate(form.pubDate) : ''}
              onChange={(e) => setForm((prev) => ({ ...prev, pubDate: parsePubDateDisplay(e.target.value) }))}
              disabled={loadingDefaults}
              placeholder={loadingDefaults ? '다음 게재일 계산 중...' : undefined}
            />
            {fieldErrors.pubDate && (
              <p className="text-sm text-destructive">{fieldErrors.pubDate.join(', ')}</p>
            )}
          </div>
          <div className="grid gap-2">
            <Label htmlFor="pressNum">제호 <span className="text-destructive">*</span></Label>
            <Input
              id="pressNum"
              type="number"
              min={1}
              value={form.pressNum}
              onChange={(e) => setForm((prev) => ({ ...prev, pressNum: Number(e.target.value) }))}
            />
            {fieldErrors.pressNum && (
              <p className="text-sm text-destructive">{fieldErrors.pressNum.join(', ')}</p>
            )}
          </div>
        </form>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>취소</DialogClose>
          <Button type="submit" form="create-publish-form" disabled={submitting || loadingDefaults}>
            {submitting ? '생성 중...' : '생성'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}