import * as React from 'react';
import { z } from 'zod';
import type { MediaResponse, PublicHolidayItemResponse } from '@paper-gen/dto';
import { CalendarDays } from 'lucide-react';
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
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useSelectDefault } from '@/hooks/use-select-default';

const publicFormSchema = z.object({
  mediaUid: z.string().uuid('매체를 선택하세요'),
  year: z.number().int().min(2000).max(2100),
  holidays: z.array(z.string()).min(1, '최소 하나의 공휴일을 선택하세요'),
});

export type HolidayPublicFormData = z.infer<typeof publicFormSchema>;

interface HolidayPublicDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
  mediaUid?: string | undefined;
  onLoadMediaList: () => Promise<MediaResponse[]>;
  onLoadPublicHolidays: (year: number) => Promise<PublicHolidayItemResponse[]>;
  onBatchCreate: (data: { mediaUid: string; year: number; holidays: string[] }) => Promise<{ created: number; skipped: number }>;
}

const KOREAN_DAY_NAMES = ['일', '월', '화', '수', '목', '금', '토'] as const;

const formatDayOfWeek = (year: number, month: number, day: number): string => {
  return KOREAN_DAY_NAMES[new Date(year, month - 1, day).getDay()] ?? '';
};

const formatDate = (month: number, day: number): string => `${month}/${day}`;

export function HolidayPublicDialog({
  open,
  onOpenChange,
  onSaved,
  mediaUid: defaultMediaUid,
  onLoadMediaList,
  onLoadPublicHolidays,
  onBatchCreate,
}: HolidayPublicDialogProps): React.ReactElement {
  const currentYear = new Date().getFullYear();
  const yearOptions = React.useMemo(() => {
    const years: number[] = [];
    for (let y = currentYear - 2; y <= currentYear + 5; y++) {
      years.push(y);
    }
    return years;
  }, [currentYear]);

  const [form, setForm] = React.useState<HolidayPublicFormData>({
    mediaUid: '',
    year: currentYear,
    holidays: [],
  });
  const [medias, setMedias] = React.useState<MediaResponse[]>([]);
  const [rawPublicHolidays, setRawPublicHolidays] = React.useState<PublicHolidayItemResponse[]>([]);

  const publicHolidays = React.useMemo(
    () => [...rawPublicHolidays].sort((a, b) => a.month !== b.month ? a.month - b.month : a.day - b.day),
    [rawPublicHolidays],
  );
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string[]>>({});
  const [error, setError] = React.useState<string | null>(null);
  const [submitting, setSubmitting] = React.useState(false);
  const [successMessage, setSuccessMessage] = React.useState<string | null>(null);
  const setMediaUid = React.useCallback((value: React.SetStateAction<string>) => {
    setForm((prev) => ({ ...prev, mediaUid: typeof value === 'function' ? value(prev.mediaUid) : value }));
  }, []);
  useSelectDefault(form.mediaUid, setMediaUid, medias.map((m) => ({ value: m.uid })));

  React.useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void (async () => {
      try {
        const items = await onLoadMediaList();
        if (!cancelled) {
          setMedias(items);
        }
      } catch {
        // Silently fail
      }
    })();
    return () => { cancelled = true; };
  }, [open, onLoadMediaList]);

  React.useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void (async () => {
      try {
        const items = await onLoadPublicHolidays(form.year);
        if (!cancelled) {
          setRawPublicHolidays(items);
        }
      } catch {
        // Silently fail
      }
    })();
    return () => { cancelled = true; };
  }, [open, form.year, onLoadPublicHolidays]);

  React.useEffect(() => {
    if (!open) return;
    setForm({
      mediaUid: defaultMediaUid ?? '',
      year: currentYear,
      holidays: [],
    });
    setFieldErrors({});
    setError(null);
    setSubmitting(false);
    setSuccessMessage(null);
  }, [open, defaultMediaUid, currentYear]);

  const toggleHoliday = React.useCallback((name: string) => {
    setForm((prev) => {
      const next = prev.holidays.includes(name)
        ? prev.holidays.filter((h) => h !== name)
        : [...prev.holidays, name].sort();
      return { ...prev, holidays: next };
    });
    setFieldErrors((prev) => {
      const { holidays: _holidays, ...rest } = prev;
      return rest;
    });
  }, []);

  const allHolidayNames = React.useMemo(() => publicHolidays.map((h) => h.name), [publicHolidays]);
  const allChecked = allHolidayNames.length > 0 && allHolidayNames.every((name) => form.holidays.includes(name));

  const toggleAll = React.useCallback(() => {
    setForm((prev) => ({
      ...prev,
      holidays: allChecked ? [] : [...allHolidayNames].sort(),
    }));
    setFieldErrors((prev) => {
      const { holidays: _holidays, ...rest } = prev;
      return rest;
    });
  }, [allChecked, allHolidayNames]);

  const handleSubmit = React.useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      const result = publicFormSchema.safeParse(form);
      if (!result.success) {
        setFieldErrors(result.error.flatten().fieldErrors as Record<string, string[]>);
        return;
      }
      setFieldErrors({});
      setError(null);
      setSuccessMessage(null);
      setSubmitting(true);
      try {
        const response = await onBatchCreate(result.data);
        setSuccessMessage(`${response.created}개 생성, ${response.skipped}개 건너뜀`);
        onSaved();
        onOpenChange(false);
      } catch (err) {
        const message = err instanceof Error ? err.message : (String(err) || '요청을 처리할 수 없습니다.');
        setError(message);
      } finally {
        setSubmitting(false);
      }
    },
    [form, onSaved, onOpenChange, onBatchCreate],
  );

  return (
    <Dialog open={open} onOpenChange={(v, eventDetails) => {
      if (v || eventDetails.reason === 'close-press') {
        onOpenChange(v);
      }
    }} disablePointerDismissal>
      <DialogContent className="sm:max-w-lg" disablePointerDismissal showCloseButton={false}>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <CalendarDays className="h-5 w-5" />
            휴간일 자동 생성 (공휴일)
          </DialogTitle>
          <DialogDescription>선택한 년도의 공휴일을 일괄 생성합니다.</DialogDescription>
        </DialogHeader>
        {error && (
          <div className="rounded-md border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive">
            {error}
          </div>
        )}
        {successMessage && (
          <div className="rounded-md border border-emerald-500/50 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-600">
            {successMessage}
          </div>
        )}
        <form id="holiday-public-form" onSubmit={handleSubmit} className="flex flex-col gap-4 py-2">
          <div className="grid gap-2">
            <Label htmlFor="mediaUid">매체 <span className="text-destructive">*</span></Label>
            <Select
              value={form.mediaUid}
              onValueChange={(val) => setMediaUid(val ?? '')}
            >
              <SelectTrigger id="mediaUid" className="w-full">
                <SelectValue placeholder="매체를 선택하세요">
                  {form.mediaUid ? (medias.find((m) => m.uid === form.mediaUid)?.name ?? '매체를 선택하세요') : '매체를 선택하세요'}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {medias.map((media) => (
                  <SelectItem key={media.uid} value={media.uid}>
                    {media.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {fieldErrors.mediaUid && (
              <p className="text-sm text-destructive">{fieldErrors.mediaUid.join(', ')}</p>
            )}
          </div>
          <div className="grid gap-2">
            <Label htmlFor="year">년도 <span className="text-destructive">*</span></Label>
            <Select
              value={String(form.year)}
              onValueChange={(val) => setForm((prev) => ({ ...prev, year: Number(val) }))}
            >
              <SelectTrigger id="year" className="w-full">
                <SelectValue placeholder="년도를 선택하세요">
                  {String(form.year)}년
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {yearOptions.map((y) => (
                  <SelectItem key={y} value={String(y)}>
                    {y}년
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {fieldErrors.year && (
              <p className="text-sm text-destructive">{fieldErrors.year.join(', ')}</p>
            )}
          </div>
          <div className="grid gap-2">
            <Label>공휴일 <span className="text-destructive">*</span></Label>
            <div className="max-h-64 overflow-y-auto rounded-md border border-input">
              <table className="w-full text-sm">
                <thead className="sticky top-0 z-10 bg-background">
                  <tr className="border-b border-input">
                    <th className="w-10 bg-background px-2 py-1.5 text-left">
                      <Checkbox
                        aria-label="공휴일 전체 선택"
                        checked={allChecked}
                        onCheckedChange={toggleAll}
                      />
                    </th>
                    <th className="bg-background px-2 py-1.5 text-left font-medium">공휴일</th>
                    <th className="bg-background px-2 py-1.5 text-right font-medium">날짜</th>
                    <th className="w-10 bg-background px-2 py-1.5 text-center font-medium">요일</th>
                    <th className="w-14 bg-background px-2 py-1.5 text-center font-medium">구분</th>
                  </tr>
                </thead>
                <tbody>
                  {publicHolidays.map((holiday) => (
                    <tr
                      key={holiday.name}
                      className="cursor-pointer border-b border-input last:border-b-0 hover:bg-muted/50"
                      onClick={() => toggleHoliday(holiday.name)}
                    >
                      <td className="px-2 py-1.5">
                        <Checkbox
                          id={`holiday-${holiday.name}`}
                          checked={form.holidays.includes(holiday.name)}
                          onCheckedChange={() => toggleHoliday(holiday.name)}
                        />
                      </td>
                      <td className="px-2 py-1.5">
                        <label htmlFor={`holiday-${holiday.name}`} className="cursor-pointer">
                          {holiday.name}
                        </label>
                      </td>
                      <td className="px-2 py-1.5 text-right tabular-nums">
                        {formatDate(holiday.month, holiday.day)}
                      </td>
                      <td className="px-2 py-1.5 text-center">
                        {formatDayOfWeek(holiday.year, holiday.month, holiday.day)}
                      </td>
                      <td className="px-2 py-1.5 text-center">
                        {holiday.isLunar ? (
                          <span className="rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">음력</span>
                        ) : (
                          <span className="rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">양력</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {fieldErrors.holidays && (
              <p className="text-sm text-destructive">{fieldErrors.holidays.join(', ')}</p>
            )}
          </div>
        </form>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>취소</DialogClose>
          <Button type="submit" form="holiday-public-form" disabled={submitting}>
            {submitting ? '생성 중...' : '생성'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
