import * as React from 'react';
import { z } from 'zod';
import type { MediaResponse, NextPubDateResponse, GenerateDailyResponse, WeekPlanListResponse } from '@paper-gen/dto';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { DatePicker } from '@/components/ui/date-picker';
import { fetchApi, buildQueryString } from '@/lib/api';

const DAY_OPTIONS = [
  { value: '0', label: '일요일' },
  { value: '1', label: '월요일' },
  { value: '2', label: '화요일' },
  { value: '3', label: '수요일' },
  { value: '4', label: '목요일' },
  { value: '5', label: '금요일' },
  { value: '6', label: '토요일' },
] as const;

/**
 * Derive the JavaScript Day-of-Week (0=Sun … 6=Sat) from a YYYYMMDD string.
 *
 * @param pubDate - 8-digit date string (e.g. "20260812")
 * @returns Day-of-week number (0–6), or `null` if the input is not a valid 8-digit date
 *
 * @example
 * getDayOfWeekFromPubDate("20260812") // 3 (Wednesday)
 * getDayOfWeekFromPubDate("20260809") // 0 (Sunday)
 * getDayOfWeekFromPubDate("")         // null
 */
const getDayOfWeekFromPubDate = (pubDate: string): number | null => {
  if (pubDate.length !== 8 || !/^\d{8}$/.test(pubDate)) return null;
  const y = Number(pubDate.slice(0, 4));
  const m = Number(pubDate.slice(4, 6)) - 1;
  const d = Number(pubDate.slice(6, 8));
  return new Date(y, m, d).getDay();
};

const createPublishFormSchema = z.object({
  mediaUid: z.string().uuid('매체를 선택하세요'),
  pubDate: z.string().regex(/^\d{8}$/, '게재일은 YYYYMMDD 형식이어야 합니다'),
  pressNum: z.number().int().min(1, '1 이상의 정수를 입력하세요'),
  day: z.number().int().min(0).max(6),
});

export type CreatePublishFormData = z.infer<typeof createPublishFormSchema>;

interface CreatePublishDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (pubDate: string) => void;
  media: MediaResponse | undefined;
}

/**
 * Minimal shape of a week-plan item for the preview table.
 * Mirrors the columns shown in the 주간계획 page list.
 */
type WeekPlanPreviewItem = {
  page: number;
  sectionName: string;
  sectionPage: number;
  regionName: string;
  pageName: string;
  colorType: string;
  adInfoName: string | null;
  pageHeaderName: string | null;
  pageTemplateName: string | null;
};

const COLOR_TYPE_LABELS: Record<string, string> = {
  CMYK: '컬러',
  GRAY: '흑백',
  RGB: 'RGB',
};

/**
 * Dialog for creating a daily plan (publish).
 *
 * Layout:
 * ```
 * 매체 | 게재일
 * 제호
 * ─────────────────
 * 요일 (기본값은 게재일의 요일)
 * 목록 (선택된 요일의 주간계획 미리보기)
 * ─────────────────
 * 취소 | 생성
 * ```
 *
 * When the user changes the date, the day selector defaults to that date's weekday.
 * The user can override the day to copy week-plan data from a different weekday.
 * The preview list shows the week-plan entries for the selected day so the user
 * can verify before submitting.
 */
export function CreatePublishDialog({
  open,
  onOpenChange,
  onCreated,
  media,
}: CreatePublishDialogProps): React.ReactElement {
  const [pubDate, setPubDate] = React.useState('');
  const [pressNum, setPressNum] = React.useState(1);
  const [day, setDay] = React.useState('0');
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string[]>>({});
  const [error, setError] = React.useState<string | null>(null);
  const [submitting, setSubmitting] = React.useState(false);
  const [loadingDefaults, setLoadingDefaults] = React.useState(false);

  // Week-plan preview state
  const [weekPlanPreview, setWeekPlanPreview] = React.useState<WeekPlanPreviewItem[]>([]);
  const [previewLoading, setPreviewLoading] = React.useState(false);

  const mediaUid = media?.uid ?? '';

  // When pubDate changes, default day to that date's weekday
  const handlePubDateChange = React.useCallback((val: string) => {
    setPubDate(val);
    const dow = getDayOfWeekFromPubDate(val);
    if (dow !== null) {
      setDay(String(dow));
    }
  }, []);

  // Fetch week-plan preview when day or mediaUid changes
  React.useEffect(() => {
    if (!open || !mediaUid || !day) {
      setWeekPlanPreview([]);
      return;
    }
    let cancelled = false;
    setPreviewLoading(true);
    void (async () => {
      try {
        const qs = buildQueryString({ mediaUid, day: Number(day) });
        const result = await fetchApi<WeekPlanListResponse>(`/planner/week-plan${qs}`);
        if (!cancelled && result) {
          setWeekPlanPreview(result.items.map((item) => ({
            page: item.page,
            sectionName: item.sectionName,
            sectionPage: item.sectionPage,
            regionName: item.regionName,
            pageName: item.pageName,
            colorType: item.colorType,
            adInfoName: item.adInfoName,
            pageHeaderName: item.pageHeaderName,
            pageTemplateName: item.pageTemplateName,
          })));
        }
      } catch {
        if (!cancelled) setWeekPlanPreview([]);
      } finally {
        if (!cancelled) setPreviewLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [open, mediaUid, day]);

  // Reset form when dialog opens
  React.useEffect(() => {
    if (!open) return;
    setFieldErrors({});
    setError(null);
    setSubmitting(false);
    if (!media) {
      setPubDate('');
      setPressNum(1);
      setDay('0');
      setWeekPlanPreview([]);
      return;
    }
    setPubDate('');
    setPressNum(media.pressNum + 1);
    setDay('0');
    setWeekPlanPreview([]);
    setLoadingDefaults(true);
    void (async () => {
      try {
        const result = await fetchApi<NextPubDateResponse>(
          `/planner/daily-plan/next-pub-date${buildQueryString({ mediaUid: media.uid })}`,
        );
        if (result) {
          setPressNum(result.pressNum);
          setPubDate(result.pubDate);
          const dow = getDayOfWeekFromPubDate(result.pubDate);
          if (dow !== null) {
            setDay(String(dow));
          }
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
      const parsed = createPublishFormSchema.safeParse({
        mediaUid,
        pubDate,
        pressNum,
        day: Number(day),
      });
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
    [mediaUid, pubDate, pressNum, day, onCreated, onOpenChange],
  );

  const selectedDayLabel = DAY_OPTIONS.find((d) => d.value === day)?.label ?? '';

  return (
    <Dialog open={open} onOpenChange={(v, eventDetails) => {
      if (v || eventDetails.reason === 'close-press') {
        onOpenChange(v);
      }
    }} disablePointerDismissal>
      <DialogContent className="sm:max-w-2xl" disablePointerDismissal showCloseButton={false}>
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
          {/* 매체 | 게재일 */}
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-2">
              <Label htmlFor="mediaName">매체</Label>
              <Input id="mediaName" value={media?.name ?? ''} disabled />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="pubDate">게재일 <span className="text-destructive">*</span></Label>
              <DatePicker
                id="pubDate"
                value={pubDate}
                onChange={handlePubDateChange}
                disabled={loadingDefaults}
                placeholder={loadingDefaults ? '다음 게재일 계산 중...' : '게재일을 선택하세요'}
                className="w-full"
              />
              {fieldErrors.pubDate && (
                <p className="text-sm text-destructive">{fieldErrors.pubDate.join(', ')}</p>
              )}
            </div>
          </div>
          {/* 제호 */}
          <div className="grid gap-2">
            <Label htmlFor="pressNum">제호 <span className="text-destructive">*</span></Label>
            <Input
              id="pressNum"
              type="number"
              min={1}
              value={pressNum}
              onChange={(e) => setPressNum(Number(e.target.value))}
            />
            {fieldErrors.pressNum && (
              <p className="text-sm text-destructive">{fieldErrors.pressNum.join(', ')}</p>
            )}
          </div>

          {/* ─── 구분선 ─── */}
          <div className="border-t" />

          {/* 요일 선택 */}
          <div className="grid gap-2">
            <Label htmlFor="day">요일 <span className="text-destructive">*</span></Label>
            <Select value={day} onValueChange={(val) => setDay(val ?? day)}>
              <SelectTrigger id="day" className="w-full">
                <SelectValue placeholder="요일을 선택하세요">
                  {selectedDayLabel || '요일을 선택하세요'}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {DAY_OPTIONS.map((d) => (
                  <SelectItem key={d.value} value={d.value}>
                    {d.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {fieldErrors.day && (
              <p className="text-sm text-destructive">{fieldErrors.day.join(', ')}</p>
            )}
          </div>

          {/* 주간계획 미리보기 목록 */}
          <div className="grid gap-2">
            <Label>{selectedDayLabel} 주간계획</Label>
            <div className="max-h-48 overflow-y-auto rounded-md border text-sm">
              {previewLoading ? (
                <div className="flex items-center justify-center py-6 text-muted-foreground">
                  불러오는 중...
                </div>
              ) : weekPlanPreview.length === 0 ? (
                <div className="flex items-center justify-center py-6 text-muted-foreground">
                  {selectedDayLabel}에 등록된 주간계획이 없습니다.
                </div>
              ) : (
                <table className="w-full">
                  <thead className="sticky top-0 bg-background">
                    <tr className="border-b text-left text-xs font-medium text-muted-foreground">
                      <th className="px-2 py-1.5 w-8">면</th>
                      <th className="px-2 py-1.5">섹션</th>
                      <th className="px-2 py-1.5">지역</th>
                      <th className="px-2 py-1.5">면명</th>
                      <th className="px-2 py-1.5 w-14">색상</th>
                      <th className="px-2 py-1.5">광고규격</th>
                      <th className="px-2 py-1.5">템플릿</th>
                    </tr>
                  </thead>
                  <tbody>
                    {weekPlanPreview.map((item, idx) => (
                      <tr key={idx} className="border-b last:border-b-0">
                        <td className="px-2 py-1.5 font-mono text-xs">{item.page}</td>
                        <td className="px-2 py-1.5 font-mono text-xs">{`${item.sectionName}${item.sectionPage}`}</td>
                        <td className="px-2 py-1.5 text-xs">{item.regionName}</td>
                        <td className="px-2 py-1.5 text-xs">{item.pageName}</td>
                        <td className="px-2 py-1.5 text-xs">{COLOR_TYPE_LABELS[item.colorType] ?? item.colorType}</td>
                        <td className="px-2 py-1.5 text-xs">{item.adInfoName ?? '-'}</td>
                        <td className="px-2 py-1.5 text-xs">
                          {item.pageHeaderName
                            ? `[면머리] ${item.pageHeaderName}`
                            : item.pageTemplateName
                              ? `[템플릿] ${item.pageTemplateName}`
                              : '-'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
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