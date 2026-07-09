import * as React from 'react';
import { z } from 'zod';
import type { ColorInfoResponse } from '@paper-gen/dto';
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
import { Textarea } from '@/components/ui/textarea';
import { CmykColorPicker } from '@/components/ui/cmyk-color-picker';
import { cmykToHex } from '@/lib/cmyk-to-rgb';

const colorInfoFormSchema = z.object({
  name: z.string().min(1, '색상명을 입력하세요').max(128, '색상명은 128자 이하여야 합니다'),
  description: z.string().max(4096, '설명은 4096자 이하여야 합니다').optional().default(''),
  cyan: z.number().int().min(0, '0 이상이어야 합니다').max(255, '255 이하여야 합니다'),
  magenta: z.number().int().min(0, '0 이상이어야 합니다').max(255, '255 이하여야 합니다'),
  yellow: z.number().int().min(0, '0 이상이어야 합니다').max(255, '255 이하여야 합니다'),
  black: z.number().int().min(0, '0 이상이어야 합니다').max(255, '255 이하여야 합니다'),
  sort: z.number().int().min(0, '0 이상의 정수를 입력하세요'),
  isUse: z.boolean(),
});

type ColorInfoForm = z.infer<typeof colorInfoFormSchema>;

interface ColorInfoDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
  colorInfo?: ColorInfoResponse | undefined;
}

export function ColorInfoDialog({
  open,
  onOpenChange,
  onSaved,
  colorInfo,
}: ColorInfoDialogProps): React.ReactElement {
  const isEdit = colorInfo !== undefined;

  const [form, setForm] = React.useState<ColorInfoForm>({
    name: '',
    description: '',
    cyan: 0,
    magenta: 0,
    yellow: 0,
    black: 0,
    sort: 0,
    isUse: true,
  });
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string[]>>({});
  const [error, setError] = React.useState<string | null>(null);
  const [submitting, setSubmitting] = React.useState(false);
  const [deleteAlertOpen, setDeleteAlertOpen] = React.useState(false);
  const [loading, setLoading] = React.useState(false);

  React.useEffect(() => {
    if (!open) return;
    if (colorInfo) {
      setLoading(true);
      void (async () => {
        try {
          const fresh = await fetchAdminApi<ColorInfoResponse>(`/color-info/${colorInfo.uid}`);
          if (fresh) {
            setForm({
              name: fresh.name,
              description: fresh.description ?? '',
              cyan: fresh.cyan,
              magenta: fresh.magenta,
              yellow: fresh.yellow,
              black: fresh.black,
              sort: fresh.sort,
              isUse: fresh.isUse,
            });
          }
        } catch (err) {
          setError(getErrorMessage(err));
        } finally {
          setLoading(false);
        }
      })();
    } else {
      setForm({
        name: '',
        description: '',
        cyan: 0,
        magenta: 0,
        yellow: 0,
        black: 0,
        sort: 0,
        isUse: true,
      });
    }
    setFieldErrors({});
    setError(null);
    setSubmitting(false);
  }, [open, colorInfo]);

  const handleSubmit = React.useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      const result = colorInfoFormSchema.safeParse(form);
      if (!result.success) {
        setFieldErrors(result.error.flatten().fieldErrors as Record<string, string[]>);
        return;
      }
      setFieldErrors({});
      setError(null);
      setSubmitting(true);
      try {
        const payload = {
          ...result.data,
          description: result.data.description || undefined,
        };

        if (isEdit && colorInfo) {
          await fetchAdminApi<ColorInfoResponse>(`/color-info/${colorInfo.uid}`, {
            method: 'PATCH',
            body: JSON.stringify(payload),
          });
        } else {
          await fetchAdminApi<ColorInfoResponse>('/color-info', {
            method: 'POST',
            body: JSON.stringify(payload),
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
    [form, isEdit, colorInfo, onSaved, onOpenChange],
  );

  const handleDelete = React.useCallback(async () => {
    if (!colorInfo) return;

    setSubmitting(true);
    try {
      await fetchAdminApi(`/color-info/${colorInfo.uid}`, { method: 'DELETE' });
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
  }, [colorInfo, onOpenChange, onSaved]);

  const hexPreview = cmykToHex(form.cyan, form.magenta, form.yellow, form.black);

  return (
    <>
      <Dialog open={open} onOpenChange={(v, eventDetails) => {
        if (v || eventDetails.reason === 'close-press') {
          onOpenChange(v);
        }
      }} disablePointerDismissal>
        <DialogContent className="sm:max-w-2xl" disablePointerDismissal showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>{isEdit ? '색상 수정' : '색상 추가'}</DialogTitle>
            <DialogDescription>
              {isEdit ? '색상 정보를 수정합니다.' : '새로운 색상을 생성합니다.'}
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
            <form id="color-info-form" onSubmit={handleSubmit} className="grid grid-cols-[1fr_220px] gap-6 py-2">
              {/* 왼쪽 열: 텍스트 필드 */}
              <div className="flex flex-col gap-4">
                {isEdit && colorInfo && (
                  <div className="grid gap-2">
                    <Label htmlFor="uid">UID</Label>
                    <Input id="uid" value={colorInfo.uid} disabled />
                  </div>
                )}
                <div className="grid gap-2">
                  <Label htmlFor="name">색상명 <span className="text-destructive">*</span></Label>
                  <Input
                    id="name"
                    value={form.name}
                    onChange={(e) => setForm((prev) => ({ ...prev, name: e.target.value }))}
                    placeholder="색상명을 입력하세요"
                  />
                  {fieldErrors.name && (
                    <p className="text-sm text-destructive">{fieldErrors.name.join(', ')}</p>
                  )}
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="description">설명</Label>
                  <Textarea
                    id="description"
                    value={form.description ?? ''}
                    onChange={(e) => setForm((prev) => ({ ...prev, description: e.target.value }))}
                    placeholder="색상 설명 (선택)"
                  />
                  {fieldErrors.description && (
                    <p className="text-sm text-destructive">{fieldErrors.description.join(', ')}</p>
                  )}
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

              {/* 오른쪽 열: 컬러피커 + CMYK */}
              <div className="flex flex-col gap-4">
                <CmykColorPicker
                  cyan={form.cyan}
                  magenta={form.magenta}
                  yellow={form.yellow}
                  black={form.black}
                  onChange={({ cyan: c, magenta: m, yellow: y, black: k }) =>
                    setForm((prev) => ({ ...prev, cyan: c, magenta: m, yellow: y, black: k }))
                  }
                />
                {/* 색상 미리보기 */}
                <div
                  className="h-6 w-full rounded-md border"
                  style={{ backgroundColor: hexPreview }}
                />
                <div className="grid grid-cols-2 gap-2">
                  <div className="grid gap-1">
                    <Label htmlFor="cyan" className="text-xs">C</Label>
                    <Input
                      id="cyan"
                      type="number"
                      min={0}
                      max={255}
                      value={form.cyan}
                      onChange={(e) => setForm((prev) => ({ ...prev, cyan: Number(e.target.value) }))}
                      className="h-8 text-center"
                    />
                  </div>
                  <div className="grid gap-1">
                    <Label htmlFor="magenta" className="text-xs">M</Label>
                    <Input
                      id="magenta"
                      type="number"
                      min={0}
                      max={255}
                      value={form.magenta}
                      onChange={(e) => setForm((prev) => ({ ...prev, magenta: Number(e.target.value) }))}
                      className="h-8 text-center"
                    />
                  </div>
                  <div className="grid gap-1">
                    <Label htmlFor="yellow" className="text-xs">Y</Label>
                    <Input
                      id="yellow"
                      type="number"
                      min={0}
                      max={255}
                      value={form.yellow}
                      onChange={(e) => setForm((prev) => ({ ...prev, yellow: Number(e.target.value) }))}
                      className="h-8 text-center"
                    />
                  </div>
                  <div className="grid gap-1">
                    <Label htmlFor="black" className="text-xs">K</Label>
                    <Input
                      id="black"
                      type="number"
                      min={0}
                      max={255}
                      value={form.black}
                      onChange={(e) => setForm((prev) => ({ ...prev, black: Number(e.target.value) }))}
                      className="h-8 text-center"
                    />
                  </div>
                </div>
                {(fieldErrors.cyan || fieldErrors.magenta || fieldErrors.yellow || fieldErrors.black) && (
                  <p className="text-sm text-destructive">
                    {[fieldErrors.cyan, fieldErrors.magenta, fieldErrors.yellow, fieldErrors.black]
                      .flat()
                      .filter(Boolean)
                      .join(', ')}
                  </p>
                )}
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
            <Button type="submit" form="color-info-form" disabled={submitting}>
              {submitting ? '저장 중...' : '저장'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {isEdit && colorInfo && (
        <AlertDialog open={deleteAlertOpen} onOpenChange={setDeleteAlertOpen}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>색상 삭제</AlertDialogTitle>
              <AlertDialogDescription>
                &quot;{colorInfo.name}&quot; 색상을 삭제하시겠습니까? 이 작업은 되돌릴 수 없습니다.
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