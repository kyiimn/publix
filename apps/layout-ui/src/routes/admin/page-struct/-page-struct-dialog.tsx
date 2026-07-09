import * as React from 'react';
import { z } from 'zod';
import type { PageStructResponse, MediaResponse, MediaListResponse } from '@paper-gen/dto';
import { fetchAdminApi, ApiError, getErrorMessage } from '@/lib/admin-api';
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
import { PaddingVisualizer } from '@/components/ui/padding-visualizer';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

const PAPER_SIZE_PRESETS = [
  ['Broadsheet', 391, 545],
  ['Berliner', 323, 470],
  ['Tabloid', 254, 374],
  ['Letter', 216, 279],
  ['Legal', 216, 356],
  ['A0', 841, 1189],
  ['A1', 594, 841],
  ['A2', 420, 594],
  ['A3', 297, 420],
  ['A4', 210, 297],
  ['B0', 1030, 1456],
  ['B1', 729, 1030],
  ['B2', 515, 729],
  ['B3', 364, 515],
  ['B4', 258, 364],
] as const;

const CUSTOM_PRESET_VALUE = '__custom__';

/**
 * 폭/높이에 일치하는 프리셋 이름을 찾습니다.
 * 일치하는 프리셋이 없으면 {@link CUSTOM_PRESET_VALUE}를 반환합니다.
 *
 * @param width - 폭(mm)
 * @param height - 높이(mm)
 * @returns 프리셋 이름 또는 {@link CUSTOM_PRESET_VALUE}
 * @throws 이 함수는 예외를 발생시키지 않습니다.
 *
 * @example
 * findPresetName(210, 297); // 'A4'
 * findPresetName(100, 100); // '__custom__'
 */
function findPresetName(width: number, height: number): string {
  const match = PAPER_SIZE_PRESETS.find(([, w, h]) => w === width && h === height);
  return match ? match[0] : CUSTOM_PRESET_VALUE;
}

const pageStructFormSchema = z.object({
  mediaUid: z.string().uuid('매체를 선택하세요'),
  name: z.string().min(1, '지면구조명을 입력하세요').max(128, '지면구조명은 128자 이하여야 합니다'),
  paddingTop: z.number().int().min(0, '0 이상의 정수를 입력하세요'),
  paddingBottom: z.number().int().min(0, '0 이상의 정수를 입력하세요'),
  paddingLeft: z.number().int().min(0, '0 이상의 정수를 입력하세요'),
  paddingRight: z.number().int().min(0, '0 이상의 정수를 입력하세요'),
  height: z.number().int().positive('1 이상의 정수를 입력하세요'),
  width: z.number().int().positive('1 이상의 정수를 입력하세요'),
  sort: z.number().int().min(0, '0 이상의 정수를 입력하세요'),
  isUse: z.boolean(),
});

type PageStructForm = z.infer<typeof pageStructFormSchema>;

interface PageStructDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
  pageStruct?: PageStructResponse | undefined;
  mediaUid?: string | undefined;
}

export function PageStructDialog({
  open,
  onOpenChange,
  onSaved,
  pageStruct,
  mediaUid: defaultMediaUid,
}: PageStructDialogProps): React.ReactElement {
  const isEdit = pageStruct !== undefined;

  const [form, setForm] = React.useState<PageStructForm>({
    mediaUid: '',
    name: '',
    paddingTop: 0,
    paddingBottom: 0,
    paddingLeft: 0,
    paddingRight: 0,
    height: 545,
    width: 391,
    sort: 0,
    isUse: true,
  });
  const [preset, setPreset] = React.useState<string>('Broadsheet');
  const [medias, setMedias] = React.useState<MediaResponse[]>([]);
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
        const result = await fetchAdminApi<MediaListResponse>('/media?sortBy=mediaId&sortOrder=asc');
        if (!cancelled && result) {
          setMedias(result.items);
        }
      } catch {
        // Silently fail
      }
    })();
    return () => { cancelled = true; };
  }, [open]);

  React.useEffect(() => {
    if (!open) return;
    if (pageStruct) {
      setLoading(true);
      void (async () => {
        try {
          const fresh = await fetchAdminApi<PageStructResponse>(`/page-struct/${pageStruct.uid}`);
          if (fresh) {
            setForm({
              mediaUid: fresh.mediaUid,
              name: fresh.name,
              paddingTop: fresh.paddingTop,
              paddingBottom: fresh.paddingBottom,
              paddingLeft: fresh.paddingLeft,
              paddingRight: fresh.paddingRight,
              height: fresh.height,
              width: fresh.width,
              sort: fresh.sort,
              isUse: fresh.isUse,
            });
            setPreset(findPresetName(fresh.width, fresh.height));
          }
        } catch (err) {
          setError(getErrorMessage(err));
        } finally {
          setLoading(false);
        }
      })();
    } else {
      setForm({
        mediaUid: defaultMediaUid ?? '',
        name: '',
        paddingTop: 0,
        paddingBottom: 0,
        paddingLeft: 0,
        paddingRight: 0,
        height: 545,
        width: 391,
        sort: 0,
        isUse: true,
      });
      setPreset('Broadsheet');
    }
    setFieldErrors({});
    setError(null);
    setSubmitting(false);
  }, [open, pageStruct, defaultMediaUid]);

  const handleSubmit = React.useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      const result = pageStructFormSchema.safeParse(form);
      if (!result.success) {
        setFieldErrors(result.error.flatten().fieldErrors as Record<string, string[]>);
        return;
      }
      setFieldErrors({});
      setError(null);
      setSubmitting(true);
      try {
        if (isEdit && pageStruct) {
          // name is immutable, strip mediaUid and name for update
          const { mediaUid: _mediaUid, name: _name, ...updateData } = result.data;
          await fetchAdminApi<PageStructResponse>(`/page-struct/${pageStruct.uid}`, {
            method: 'PATCH',
            body: JSON.stringify(updateData),
          });
        } else {
          await fetchAdminApi<PageStructResponse>('/page-struct', {
            method: 'POST',
            body: JSON.stringify(result.data),
          });
        }
        onOpenChange(false);
        onSaved();
      } catch (err) {
        if (err instanceof ApiError && err.status === 422 && Object.keys(err.fieldErrors).length > 0) {
          setFieldErrors(err.fieldErrors);
          if (err.code === 'DUPLICATE') {
            setError(getErrorMessage(err));
          }
        } else {
          setError(getErrorMessage(err));
        }
      } finally {
        setSubmitting(false);
      }
    },
    [form, isEdit, pageStruct, onSaved, onOpenChange],
  );

  const handleDelete = React.useCallback(async () => {
    if (!pageStruct) return;

    setSubmitting(true);
    try {
      await fetchAdminApi(`/page-struct/${pageStruct.uid}`, { method: 'DELETE' });
      setDeleteAlertOpen(false);
      onOpenChange(false);
      onSaved();
    } catch (err) {
      setDeleteAlertOpen(false);
      if (err instanceof ApiError) {
        setError(getErrorMessage(err));
      } else {
        setError(getErrorMessage(err));
      }
    } finally {
      setSubmitting(false);
    }
  }, [pageStruct, onOpenChange, onSaved]);

  return (
    <>
      <Dialog open={open} onOpenChange={(v, eventDetails) => {
        if (v || eventDetails.reason === 'close-press') {
          onOpenChange(v);
        }
      }} disablePointerDismissal>
        <DialogContent className="sm:max-w-2xl" disablePointerDismissal showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>{isEdit ? '지면구조 수정' : '지면구조 추가'}</DialogTitle>
            <DialogDescription>
              {isEdit ? '지면구조 정보를 수정합니다.' : '새로운 지면구조를 생성합니다.'}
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
            <form id="page-struct-form" onSubmit={handleSubmit} className="grid grid-cols-[2fr_3fr] gap-6 py-2">
              {/* 왼쪽 열: 텍스트 필드 */}
              <div className="flex flex-col gap-4">
                {isEdit && pageStruct && (
                  <div className="grid gap-2">
                    <Label htmlFor="uid">UID</Label>
                    <Input id="uid" value={pageStruct.uid} disabled />
                  </div>
                )}
                <div className="grid gap-2">
                  <Label htmlFor="mediaUid">매체 <span className="text-destructive">*</span></Label>
                  <Select
                    value={form.mediaUid}
                    onValueChange={(val) => setForm((prev) => ({ ...prev, mediaUid: val ?? '' }))}
                    disabled={isEdit}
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
                  <Label htmlFor="name">규격명 <span className="text-destructive">*</span></Label>
                  <Input
                    id="name"
                    value={form.name}
                    onChange={(e) => setForm((prev) => ({ ...prev, name: e.target.value }))}
                    placeholder="지면구조명을 입력하세요"
                    disabled={isEdit}
                  />
                  {isEdit && (
                    <p className="text-xs text-muted-foreground">규격명은 생성 후 변경할 수 없습니다</p>
                  )}
                  {fieldErrors.name && (
                    <p className="text-sm text-destructive">{fieldErrors.name.join(', ')}</p>
                  )}
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="preset">용지 규격</Label>
                  <Select
                    value={preset}
                    onValueChange={(val) => {
                      const selected = val ?? CUSTOM_PRESET_VALUE;
                      setPreset(selected);
                      if (selected !== CUSTOM_PRESET_VALUE) {
                        const match = PAPER_SIZE_PRESETS.find(([name]) => name === selected);
                        if (match) {
                          const [, w, h] = match;
                          setForm((prev) => ({ ...prev, width: w, height: h }));
                        }
                      }
                    }}
                  >
                    <SelectTrigger id="preset" className="w-full">
                      <SelectValue placeholder="용지 규격을 선택하세요">
                        {preset === CUSTOM_PRESET_VALUE
                          ? '사용자 정의'
                          : (() => {
                              const match = PAPER_SIZE_PRESETS.find(([name]) => name === preset);
                              return match ? `${match[0]} (${match[1]}×${match[2]})` : '용지 규격을 선택하세요';
                            })()}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {PAPER_SIZE_PRESETS.map(([name, w, h]) => (
                        <SelectItem key={name} value={name}>
                          {name} ({w}×{h})
                        </SelectItem>
                      ))}
                      <SelectItem value={CUSTOM_PRESET_VALUE}>사용자 정의</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="grid grid-cols-2 gap-4">
                  <div className="grid gap-2">
                    <Label htmlFor="width">폭(mm) <span className="text-destructive">*</span></Label>
                    <Input
                      id="width"
                      type="number"
                      min={1}
                      value={form.width}
                      onChange={(e) => {
                        const w = Number(e.target.value);
                        setForm((prev) => {
                          setPreset(findPresetName(w, prev.height));
                          return { ...prev, width: w };
                        });
                      }}
                      placeholder="1"
                    />
                    {fieldErrors.width && (
                      <p className="text-sm text-destructive">{fieldErrors.width.join(', ')}</p>
                    )}
                  </div>
                  <div className="grid gap-2">
                    <Label htmlFor="height">높이(mm) <span className="text-destructive">*</span></Label>
                    <Input
                      id="height"
                      type="number"
                      min={1}
                      value={form.height}
                      onChange={(e) => {
                        const h = Number(e.target.value);
                        setForm((prev) => {
                          setPreset(findPresetName(prev.width, h));
                          return { ...prev, height: h };
                        });
                      }}
                      placeholder="1"
                    />
                    {fieldErrors.height && (
                      <p className="text-sm text-destructive">{fieldErrors.height.join(', ')}</p>
                    )}
                  </div>
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="sort">정렬 순서</Label>
                  <Input
                    id="sort"
                    type="number"
                    value={form.sort}
                    onChange={(e) => setForm((prev) => ({ ...prev, sort: Number(e.target.value) }))}
                    placeholder="0"
                  />
                  <p className="text-xs text-muted-foreground">0 이상의 정수를 입력하세요</p>
                  {fieldErrors.sort && (
                    <p className="text-sm text-destructive">{fieldErrors.sort.join(', ')}</p>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <input
                    id="isUse"
                    type="checkbox"
                    checked={form.isUse}
                    onChange={(e) => setForm((prev) => ({ ...prev, isUse: e.target.checked }))}
                    className="size-4 rounded border border-input"
                  />
                  <Label htmlFor="isUse">사용 여부</Label>
                </div>
              </div>

              {/* 오른쪽 열: 여백 비주얼 */}
              <div className="flex flex-col gap-2">
                <Label className="text-sm font-medium">여백(mm)</Label>
                <PaddingVisualizer
                  paddingTop={form.paddingTop}
                  paddingBottom={form.paddingBottom}
                  paddingLeft={form.paddingLeft}
                  paddingRight={form.paddingRight}
                  height={form.height}
                  width={form.width}
                  onChange={({ paddingTop: pt, paddingBottom: pb, paddingLeft: pl, paddingRight: pr }) =>
                    setForm((prev) => ({ ...prev, paddingTop: pt, paddingBottom: pb, paddingLeft: pl, paddingRight: pr }))
                  }
                  fieldErrors={fieldErrors}
                />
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
            <Button type="submit" form="page-struct-form" disabled={submitting}>
              {submitting ? '저장 중...' : '저장'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {isEdit && pageStruct && (
        <AlertDialog open={deleteAlertOpen} onOpenChange={setDeleteAlertOpen}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>지면구조 삭제</AlertDialogTitle>
              <AlertDialogDescription>
                &quot;{pageStruct.name}&quot; 지면구조를 삭제하시겠습니까? 이 작업은 되돌릴 수 없습니다.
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