import * as React from 'react';
import { z } from 'zod';
import type {
  DailyPlanResponse,
  PublishResponse,
  SectionResponse,
  RegionResponse,
  PageStructResponse,
  PageHeaderResponse,
  PageTemplateResponse,
  UserResponse,
  AdInfoResponse,
  PageListResponse,
} from '@paper-gen/dto';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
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
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import { Check, ChevronsUpDown } from 'lucide-react';
import { cn } from '@/lib/utils';

const colorTypeItems = [
  { value: 'CMYK', label: '컬러' },
  { value: 'GRAY', label: '흑백' },
] as const;

/**
 * Composite value prefix for the merged 템플릿 select.
 * Format: `header:{uid}` or `template:{uid}`.
 */
const HEADER_PREFIX = 'header:' as const;
const TEMPLATE_PREFIX = 'template:' as const;
type CompositeValue = `${typeof HEADER_PREFIX}${string}` | `${typeof TEMPLATE_PREFIX}${string}` | '';

/**
 * Parse a composite value back into separate Uid fields.
 *
 * @param value - Composite select value like `header:uid` or `template:uid`
 * @returns Object with `pageHeaderUid` and `pageTemplateUid` (both may be undefined)
 *
 * @example
 * parseCompositeValue('header:abc') // { pageHeaderUid: 'abc', pageTemplateUid: undefined }
 * parseCompositeValue('template:xyz') // { pageHeaderUid: undefined, pageTemplateUid: 'xyz' }
 * parseCompositeValue('') // { pageHeaderUid: undefined, pageTemplateUid: undefined }
 */
const parseCompositeValue = (value: CompositeValue): { pageHeaderUid: string | undefined; pageTemplateUid: string | undefined } => {
  if (!value) return { pageHeaderUid: undefined, pageTemplateUid: undefined };
  if (value.startsWith(HEADER_PREFIX)) return { pageHeaderUid: value.slice(HEADER_PREFIX.length), pageTemplateUid: undefined };
  if (value.startsWith(TEMPLATE_PREFIX)) return { pageHeaderUid: undefined, pageTemplateUid: value.slice(TEMPLATE_PREFIX.length) };
  return { pageHeaderUid: undefined, pageTemplateUid: undefined };
};

/**
 * Build a composite value from separate Uid fields for the merged select.
 *
 * @param pageHeaderUid - The 면머리 Uid, or undefined
 * @param pageTemplateUid - The 템플릿 Uid, or undefined
 * @returns Composite select value
 *
 * @example
 * buildCompositeValue('abc', undefined) // 'header:abc'
 * buildCompositeValue(undefined, 'xyz') // 'template:xyz'
 * buildCompositeValue(undefined, undefined) // ''
 */
const buildCompositeValue = (pageHeaderUid: string | undefined, pageTemplateUid: string | undefined): CompositeValue => {
  if (pageHeaderUid) return `${HEADER_PREFIX}${pageHeaderUid}`;
  if (pageTemplateUid) return `${TEMPLATE_PREFIX}${pageTemplateUid}`;
  return '';
};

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
 * Form data for the DailyPlan dialog.
 * `pageHeaderUid` and `pageTemplateUid` are stored as `undefined` when unset.
 * Either `pageHeaderUid` or `pageTemplateUid` is required — enforced by `.refine()`.
 */
const dailyPlanFormSchema = z
  .object({
    mediaUid: z.string().uuid('매체를 선택하세요'),
    publishUid: z.string().uuid('게재일을 선택하세요'),
    sectionUid: z.string().uuid('지면을 선택하세요'),
    regionUid: z.string().uuid('지역을 선택하세요'),
    pageStructUid: z.string().uuid('페이지 구조를 선택하세요'),
    pageName: z.string().min(1, '면명을 입력하세요').max(128, '면명은 128자 이하여야 합니다'),
    page: z.number().int().min(1, '1 이상의 정수를 입력하세요'),
    sectionPage: z.number().int().min(1, '1 이상의 정수를 입력하세요'),
    colorType: z.enum(['CMYK', 'GRAY', 'RGB']),
    adInfoUid: z.string().uuid().optional(),
    workerUserUid: z.string().uuid().optional(),
    pageHeaderUid: z.string().uuid().optional(),
    pageTemplateUid: z.string().uuid().optional(),
  })
  .refine(
    (data) => (data.pageHeaderUid !== undefined) !== (data.pageTemplateUid !== undefined),
    {
      message: '템플릿을 선택하세요.',
      path: ['pageTemplateUid'],
    },
  );

export type DailyPlanFormData = z.infer<typeof dailyPlanFormSchema>;

interface DailyPlanDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
  dailyPlan?: DailyPlanResponse | undefined;
  mediaUid?: string | undefined;
  defaultPublishUid?: string | undefined;
  onLoadData: (uid: string) => Promise<DailyPlanResponse>;
  onSubmit: (data: DailyPlanFormData, isEdit: boolean, uid?: string) => Promise<void>;
  onDelete: (uid: string) => Promise<void>;
  onLoadPublishes: () => Promise<PublishResponse[]>;
  onLoadSections: () => Promise<SectionResponse[]>;
  onLoadRegions: () => Promise<RegionResponse[]>;
  onLoadPageStructs: () => Promise<PageStructResponse[]>;
  onLoadPageHeaders: () => Promise<PageHeaderResponse[]>;
  onLoadPageTemplates: () => Promise<PageTemplateResponse[]>;
  onLoadWorkers: () => Promise<UserResponse[]>;
  onLoadAdInfos: () => Promise<AdInfoResponse[]>;
  onLoadPageNames: () => Promise<string[]>;
}

/** Build an optional Uid field spread — returns `{}` when value is null. */
const buildOptionalUid = (key: 'adInfoUid' | 'workerUserUid' | 'pageHeaderUid' | 'pageTemplateUid', value: string | null): Record<string, string | undefined> => {
  return value ? { [key]: value } : {};
};

export function DailyPlanDialog({
  open,
  onOpenChange,
  onSaved,
  dailyPlan,
  mediaUid: defaultMediaUid,
  defaultPublishUid,
  onLoadData,
  onSubmit,
  onDelete,
  onLoadPublishes,
  onLoadSections,
  onLoadRegions,
  onLoadPageStructs,
  onLoadPageHeaders,
  onLoadPageTemplates,
  onLoadWorkers,
  onLoadAdInfos,
  onLoadPageNames,
}: DailyPlanDialogProps): React.ReactElement {
  const isEdit = dailyPlan !== undefined;

  const [form, setForm] = React.useState<DailyPlanFormData>({
    mediaUid: '',
    publishUid: '',
    sectionUid: '',
    regionUid: '',
    pageStructUid: '',
    pageName: '',
    page: 1,
    sectionPage: 1,
    colorType: 'CMYK',
  });
  const [publishes, setPublishes] = React.useState<PublishResponse[]>([]);
  const [sections, setSections] = React.useState<SectionResponse[]>([]);
  const [regions, setRegions] = React.useState<RegionResponse[]>([]);
  const [pageStructs, setPageStructs] = React.useState<PageStructResponse[]>([]);
  const [pageHeaders, setPageHeaders] = React.useState<PageHeaderResponse[]>([]);
  const [pageTemplates, setPageTemplates] = React.useState<PageTemplateResponse[]>([]);
  const [workers, setWorkers] = React.useState<UserResponse[]>([]);
  const [ads, setAds] = React.useState<AdInfoResponse[]>([]);
  const [pageNames, setPageNames] = React.useState<string[]>([]);
  const [pageNameOpen, setPageNameOpen] = React.useState(false);
  const [pageNameSearch, setPageNameSearch] = React.useState('');
  const compositeValue = React.useMemo(
    () => buildCompositeValue(form.pageHeaderUid, form.pageTemplateUid),
    [form.pageHeaderUid, form.pageTemplateUid],
  );

  const handleCompositeChange = React.useCallback((val: CompositeValue | null) => {
    if (!val) return;
    const { pageHeaderUid, pageTemplateUid } = parseCompositeValue(val);
    setForm((prev) => ({ ...prev, pageHeaderUid, pageTemplateUid }));
  }, []);

  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string[]>>({});
  const [error, setError] = React.useState<string | null>(null);
  const [submitting, setSubmitting] = React.useState(false);
  const [deleteAlertOpen, setDeleteAlertOpen] = React.useState(false);
  const [loading, setLoading] = React.useState(false);

  React.useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void (async () => {
      try {
        const [p, s, r, ps, ph, pt, w, a, pn] = await Promise.all([
          onLoadPublishes(),
          onLoadSections(),
          onLoadRegions(),
          onLoadPageStructs(),
          onLoadPageHeaders(),
          onLoadPageTemplates(),
          onLoadWorkers(),
          onLoadAdInfos(),
          onLoadPageNames(),
        ]);
        if (!cancelled) {
          setPublishes(p);
          setSections(s);
          setRegions(r);
          setPageStructs(ps);
          setPageHeaders(ph);
          setPageTemplates(pt);
          setWorkers(w);
          setAds(a);
          setPageNames(pn);
        }
      } catch {
        // Silently fail — fields just won't have options
      }
    })();
    return () => { cancelled = true; };
  }, [open, onLoadPublishes, onLoadSections, onLoadRegions, onLoadPageStructs, onLoadPageHeaders, onLoadPageTemplates, onLoadWorkers, onLoadAdInfos, onLoadPageNames]);

  React.useEffect(() => {
    if (!open) return;
    if (dailyPlan) {
      setLoading(true);
      void (async () => {
        try {
          const fresh = await onLoadData(dailyPlan.uid);
          const next: DailyPlanFormData = {
            mediaUid: fresh.mediaUid,
            publishUid: fresh.publishUid,
            sectionUid: fresh.sectionUid,
            regionUid: fresh.regionUid,
            pageStructUid: fresh.pageStructUid,
            pageName: fresh.pageName,
            page: fresh.page,
            sectionPage: fresh.sectionPage,
            colorType: fresh.colorType,
            ...buildOptionalUid('adInfoUid', fresh.adInfoUid),
            ...buildOptionalUid('workerUserUid', fresh.workerUserUid),
            ...buildOptionalUid('pageHeaderUid', fresh.pageHeaderUid),
            ...buildOptionalUid('pageTemplateUid', fresh.pageTemplateUid),
          };
          setForm(next);
        } catch (err) {
          const message = err instanceof Error ? err.message : (String(err) || '요청을 처리할 수 없습니다.');
          setError(message);
        } finally {
          setLoading(false);
        }
      })();
    } else {
      setForm({
        mediaUid: defaultMediaUid ?? '',
        publishUid: defaultPublishUid ?? '',
        sectionUid: '',
        regionUid: '',
        pageStructUid: '',
        pageName: '',
        page: 1,
        sectionPage: 1,
        colorType: 'CMYK',
      });
    }
    setFieldErrors({});
    setError(null);
    setSubmitting(false);
  }, [open, dailyPlan, defaultMediaUid, defaultPublishUid, onLoadData]);

  const handleSubmit = React.useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      const result = dailyPlanFormSchema.safeParse(form);
      if (!result.success) {
        setFieldErrors(result.error.flatten().fieldErrors as Record<string, string[]>);
        return;
      }
      setFieldErrors({});
      setError(null);
      setSubmitting(true);
      try {
        await onSubmit(result.data, isEdit, dailyPlan?.uid);
        onOpenChange(false);
        onSaved();
      } catch (err) {
        const message = err instanceof Error ? err.message : (String(err) || '요청을 처리할 수 없습니다.');
        setError(message);
      } finally {
        setSubmitting(false);
      }
    },
    [form, isEdit, dailyPlan, onSaved, onOpenChange, onSubmit],
  );

  const handleDelete = React.useCallback(async () => {
    if (!dailyPlan) return;
    setSubmitting(true);
    try {
      await onDelete(dailyPlan.uid);
      setDeleteAlertOpen(false);
      onOpenChange(false);
      onSaved();
    } catch (err) {
      setDeleteAlertOpen(false);
      const message = err instanceof Error ? err.message : (String(err) || '요청을 처리할 수 없습니다.');
      setError(message);
    } finally {
      setSubmitting(false);
    }
  }, [dailyPlan, onOpenChange, onSaved, onDelete]);

  return (
    <>
      <Dialog open={open} onOpenChange={(v, eventDetails) => {
        if (v || eventDetails.reason === 'close-press') {
          onOpenChange(v);
        }
      }} disablePointerDismissal>
        <DialogContent className="sm:max-w-lg" disablePointerDismissal showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>{isEdit ? '지면 수정' : '지면 추가'}</DialogTitle>
            <DialogDescription>
              {isEdit ? '지면 항목을 수정합니다.' : '새로운 지면 항목을 생성합니다.'}
            </DialogDescription>
          </DialogHeader>
          {error && (
            <div className="rounded-md border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive">
              {error}
            </div>
          )}
          {loading ? (
            <div className="flex items-center justify-center py-8 text-muted-foreground">불러오는 중...</div>
          ) : (
            <form id="daily-plan-form" onSubmit={handleSubmit} className="flex flex-col gap-4 py-2 max-h-[70vh] overflow-y-auto pr-1">
              {isEdit && dailyPlan && (
                <div className="grid gap-2">
                  <Label htmlFor="uid">UID</Label>
                  <Input id="uid" value={dailyPlan.uid} disabled />
                </div>
              )}
              <div className="grid grid-cols-2 gap-3">
                <div className="grid gap-2">
                  <Label htmlFor="publishUid">게재일 <span className="text-destructive">*</span></Label>
                  <Select
                    value={form.publishUid}
                    onValueChange={(val) => setForm((prev) => ({ ...prev, publishUid: val ?? '' }))}
                    disabled={isEdit}
                  >
                    <SelectTrigger id="publishUid" className="w-full">
                      <SelectValue placeholder="게재일을 선택하세요">
                        {form.publishUid
                          ? (() => {
                            const pub = publishes.find((p) => p.uid === form.publishUid);
                            return pub ? `${formatPubDate(pub.pubDate)} (${pub.pressNum}판)` : '게재일을 선택하세요';
                          })()
                          : '게재일을 선택하세요'}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {publishes.map((p) => (
                        <SelectItem key={p.uid} value={p.uid}>{formatPubDate(p.pubDate)} ({p.pressNum}판)</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {fieldErrors.publishUid && (
                    <p className="text-sm text-destructive">{fieldErrors.publishUid.join(', ')}</p>
                  )}
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="page">면 <span className="text-destructive">*</span></Label>
                  <Input
                    id="page"
                    type="number"
                    min={1}
                    value={form.page}
                    onChange={(e) => setForm((prev) => ({ ...prev, page: Number(e.target.value) }))}
                    disabled={isEdit}
                  />
                  {fieldErrors.page && (
                    <p className="text-sm text-destructive">{fieldErrors.page.join(', ')}</p>
                  )}
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="grid gap-2">
                  <Label htmlFor="sectionUid">섹션 <span className="text-destructive">*</span></Label>
                  <Select
                    value={form.sectionUid}
                    onValueChange={(val) => setForm((prev) => ({ ...prev, sectionUid: val ?? '' }))}
                    disabled={isEdit}
                  >
                    <SelectTrigger id="sectionUid" className="w-full">
                      <SelectValue placeholder="섹션을 선택하세요">
                        {form.sectionUid ? (sections.find((s) => s.uid === form.sectionUid)?.name ?? '섹션을 선택하세요') : '섹션을 선택하세요'}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {sections.map((s) => (
                        <SelectItem key={s.uid} value={s.uid}>{s.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {fieldErrors.sectionUid && (
                    <p className="text-sm text-destructive">{fieldErrors.sectionUid.join(', ')}</p>
                  )}
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="sectionPage">섹션면 <span className="text-destructive">*</span></Label>
                  <Input
                    id="sectionPage"
                    type="number"
                    min={1}
                    value={form.sectionPage}
                    onChange={(e) => setForm((prev) => ({ ...prev, sectionPage: Number(e.target.value) }))}
                    disabled={isEdit}
                  />
                  {fieldErrors.sectionPage && (
                    <p className="text-sm text-destructive">{fieldErrors.sectionPage.join(', ')}</p>
                  )}
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="grid gap-2">
                  <Label htmlFor="regionUid">지역 <span className="text-destructive">*</span></Label>
                  <Select
                    value={form.regionUid}
                    onValueChange={(val) => setForm((prev) => ({ ...prev, regionUid: val ?? '' }))}
                    disabled={isEdit}
                  >
                    <SelectTrigger id="regionUid" className="w-full">
                      <SelectValue placeholder="지역을 선택하세요">
                        {form.regionUid ? (regions.find((r) => r.uid === form.regionUid)?.name ?? '지역을 선택하세요') : '지역을 선택하세요'}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {regions.map((r) => (
                        <SelectItem key={r.uid} value={r.uid}>{r.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {fieldErrors.regionUid && (
                    <p className="text-sm text-destructive">{fieldErrors.regionUid.join(', ')}</p>
                  )}
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="colorType">색상 <span className="text-destructive">*</span></Label>
                  <Select
                    value={form.colorType}
                    onValueChange={(val) => setForm((prev) => ({ ...prev, colorType: (val ?? 'CMYK') as DailyPlanFormData['colorType'] }))}
                    items={colorTypeItems}
                  >
                    <SelectTrigger id="colorType" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {colorTypeItems.map((item) => (
                        <SelectItem key={item.value} value={item.value}>
                          {item.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {fieldErrors.colorType && (
                    <p className="text-sm text-destructive">{fieldErrors.colorType.join(', ')}</p>
                  )}
                </div>
              </div>
              <div className="grid gap-2">
                <Label htmlFor="pageName">면명 <span className="text-destructive">*</span></Label>
                <div className="relative">
                  <Input
                    id="pageName"
                    value={form.pageName}
                    onChange={(e) => setForm((prev) => ({ ...prev, pageName: e.target.value }))}
                    placeholder="예: 종합"
                    className="pr-8"
                  />
                  {pageNames.length > 0 && (
                    <Popover open={pageNameOpen} onOpenChange={(open) => {
                      setPageNameOpen(open);
                      if (open) setPageNameSearch(form.pageName);
                    }}>
                      <PopoverTrigger
                        className="absolute right-0 top-0 flex h-full w-8 items-center justify-center rounded-r-md text-muted-foreground hover:text-foreground"
                        onClick={(e) => {
                          e.preventDefault();
                          setPageNameOpen((prev) => !prev);
                        }}
                      >
                        <ChevronsUpDown className="h-4 w-4" />
                      </PopoverTrigger>
                      <PopoverContent
                        className="w-[var(--popover-anchor-width)] p-0"
                        align="start"
                      >
                        <Command>
                          <CommandInput placeholder="면명 검색..." value={pageNameSearch} onValueChange={setPageNameSearch} />
                          <CommandList>
                            <CommandEmpty>검색 결과 없음</CommandEmpty>
                            <CommandGroup>
                              {pageNames
                                .filter((name) => name.toLowerCase().includes(pageNameSearch.toLowerCase()))
                                .map((name) => (
                                  <CommandItem
                                    key={name}
                                    value={name}
                                    onSelect={() => {
                                      setForm((prev) => ({ ...prev, pageName: name }));
                                      setPageNameOpen(false);
                                    }}
                                  >
                                    <Check
                                      className={cn(
                                        'mr-2 h-4 w-4',
                                        form.pageName === name ? 'opacity-100' : 'opacity-0',
                                      )}
                                    />
                                    {name}
                                  </CommandItem>
                                ))}
                            </CommandGroup>
                          </CommandList>
                        </Command>
                      </PopoverContent>
                    </Popover>
                  )}
                </div>
                {fieldErrors.pageName && (
                  <p className="text-sm text-destructive">{fieldErrors.pageName.join(', ')}</p>
                )}
              </div>
              <div className="grid gap-2">
                <Label htmlFor="pageStructUid">지면 구조 <span className="text-destructive">*</span></Label>
                <Select
                  value={form.pageStructUid}
                  onValueChange={(val) => setForm((prev) => ({ ...prev, pageStructUid: val ?? '' }))}
                  disabled={isEdit}
                >
                  <SelectTrigger id="pageStructUid" className="w-full">
                    <SelectValue placeholder="지면 구조를 선택하세요">
                      {form.pageStructUid ? (pageStructs.find((p) => p.uid === form.pageStructUid)?.name ?? '지면 구조를 선택하세요') : '지면 구조를 선택하세요'}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {pageStructs.map((p) => (
                      <SelectItem key={p.uid} value={p.uid}>{p.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {fieldErrors.pageStructUid && (
                  <p className="text-sm text-destructive">{fieldErrors.pageStructUid.join(', ')}</p>
                )}
              </div>
              <div className="grid gap-2">
                <Label htmlFor="pageComposite">템플릿 <span className="text-destructive">*</span></Label>
                <Select
                  value={compositeValue}
                  onValueChange={handleCompositeChange}
                >
                  <SelectTrigger id="pageComposite" className="w-full">
                    <SelectValue placeholder="템플릿을 선택하세요">
                      {compositeValue
                        ? (compositeValue.startsWith(HEADER_PREFIX)
                          ? `[면머리] ${pageHeaders.find((h) => h.uid === form.pageHeaderUid)?.name ?? ''}`
                          : `[템플릿] ${pageTemplates.find((t) => t.uid === form.pageTemplateUid)?.title ?? ''}`)
                        : '템플릿을 선택하세요'}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {pageHeaders.length > 0 && (
                      <SelectGroup>
                        <SelectLabel>면머리</SelectLabel>
                        {pageHeaders.map((h) => (
                          <SelectItem key={h.uid} value={`${HEADER_PREFIX}${h.uid}`}>
                            {h.name}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    )}
                    {pageTemplates.length > 0 && (
                      <SelectGroup>
                        <SelectLabel>템플릿</SelectLabel>
                        {pageTemplates.map((t) => (
                          <SelectItem key={t.uid} value={`${TEMPLATE_PREFIX}${t.uid}`}>
                            {t.title}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    )}
                  </SelectContent>
                </Select>
                {(fieldErrors.pageHeaderUid || fieldErrors.pageTemplateUid) && (
                  <p className="text-sm text-destructive">{[...(fieldErrors.pageHeaderUid ?? []), ...(fieldErrors.pageTemplateUid ?? [])].join(', ')}</p>
                )}
              </div>
              <div className="grid gap-2">
                <Label htmlFor="adInfoUid">광고규격</Label>
                <Select
                  value={form.adInfoUid ?? ''}
                  onValueChange={(val) => setForm((prev) => ({ ...prev, adInfoUid: val ? val : undefined }))}
                >
                  <SelectTrigger id="adInfoUid" className="w-full">
                    <SelectValue placeholder="선택 안 함">
                      {form.adInfoUid ? (ads.find((a) => a.uid === form.adInfoUid)?.name ?? '선택 안 함') : '선택 안 함'}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="">선택 안 함</SelectItem>
                    {ads.map((a) => (
                      <SelectItem key={a.uid} value={a.uid}>{a.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="grid gap-2">
                <Label htmlFor="workerUserUid">작업자</Label>
                <Select
                  value={form.workerUserUid ?? ''}
                  onValueChange={(val) => setForm((prev) => ({ ...prev, workerUserUid: val ? val : undefined }))}
                >
                  <SelectTrigger id="workerUserUid" className="w-full">
                    <SelectValue placeholder="선택 안 함">
                      {form.workerUserUid ? (workers.find((w) => w.uid === form.workerUserUid)?.name ?? '선택 안 함') : '선택 안 함'}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="">선택 안 함</SelectItem>
                    {workers.map((w) => (
                      <SelectItem key={w.uid} value={w.uid}>{w.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </form>
          )}
          <DialogFooter>
            {isEdit && (
              <Button type="button" variant="destructive" onClick={() => setDeleteAlertOpen(true)} disabled={submitting} className="mr-auto">
                삭제
              </Button>
            )}
            <DialogClose render={<Button variant="outline" />}>취소</DialogClose>
            <Button type="submit" form="daily-plan-form" disabled={submitting}>
              {submitting ? '저장 중...' : '저장'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {isEdit && dailyPlan && (
        <AlertDialog open={deleteAlertOpen} onOpenChange={setDeleteAlertOpen}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>일일계획 삭제</AlertDialogTitle>
              <AlertDialogDescription>
                &quot;{dailyPlan.pageName}&quot; 항목을 삭제하시겠습니까? 이 작업은 되돌릴 수 없습니다.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>취소</AlertDialogCancel>
              <AlertDialogAction variant="destructive" onClick={handleDelete} disabled={submitting}>
                {submitting ? '삭제 중...' : '삭제'}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </>
  );
}