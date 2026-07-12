import * as React from 'react';
import { z } from 'zod';
import type { PageHeaderResponse, PageStructResponse, MediaResponse } from '@paper-gen/dto';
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
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';

const pageHeaderFormSchema = z.object({
  mediaUid: z.string().uuid('매체를 선택하세요'),
  pageStructUid: z.string().uuid().optional(),
  name: z.string().min(1, '이름을 입력하세요').max(128, '이름은 128자 이하여야 합니다'),
  description: z.string().max(4096, '설명은 4096자 이하여야 합니다').optional(),
  height: z.number().int().positive('1 이상의 정수를 입력하세요'),
});

export type PageHeaderFormData = z.infer<typeof pageHeaderFormSchema>;

interface PageHeaderDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
  pageHeader?: PageHeaderResponse | undefined;
  mediaUid?: string | undefined;
  onLoadData: (uid: string) => Promise<PageHeaderResponse>;
  onLoadMediaList: () => Promise<MediaResponse[]>;
  onLoadPageStructList: (mediaUid: string) => Promise<PageStructResponse[]>;
  onSubmit: (data: PageHeaderFormData, isEdit: boolean, pageHeaderUid?: string) => Promise<void>;
  onDelete: (pageHeaderUid: string) => Promise<void>;
}

export function PageHeaderDialog({
  open,
  onOpenChange,
  onSaved,
  pageHeader,
  mediaUid: defaultMediaUid,
  onLoadData,
  onLoadMediaList,
  onLoadPageStructList,
  onSubmit,
  onDelete,
}: PageHeaderDialogProps): React.ReactElement {
  const isEdit = pageHeader !== undefined;

  const [form, setForm] = React.useState<PageHeaderFormData>({
    mediaUid: '',
    pageStructUid: undefined,
    name: '',
    description: '',
    height: 0,
  });
  const [medias, setMedias] = React.useState<MediaResponse[]>([]);
  const [pageStructs, setPageStructs] = React.useState<PageStructResponse[]>([]);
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
    if (!form.mediaUid) {
      setPageStructs([]);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const items = await onLoadPageStructList(form.mediaUid);
        if (!cancelled) {
          setPageStructs(items);
        }
      } catch {
        setPageStructs([]);
      }
    })();
    return () => { cancelled = true; };
  }, [open, form.mediaUid, onLoadPageStructList]);

  React.useEffect(() => {
    if (!open) return;
    if (pageHeader) {
      setLoading(true);
      void (async () => {
        try {
          const fresh = await onLoadData(pageHeader.uid);
          setForm({
            mediaUid: fresh.mediaUid,
            pageStructUid: fresh.pageStructUid ?? undefined,
            name: fresh.name,
            description: fresh.description ?? '',
            height: fresh.height,
          });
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
        pageStructUid: undefined,
        name: '',
        description: '',
        height: 0,
      });
    }
    setFieldErrors({});
    setError(null);
    setSubmitting(false);
  }, [open, pageHeader, defaultMediaUid, onLoadData]);

  const handleSubmit = React.useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      const result = pageHeaderFormSchema.safeParse(form);
      if (!result.success) {
        setFieldErrors(result.error.flatten().fieldErrors as Record<string, string[]>);
        return;
      }
      setFieldErrors({});
      setError(null);
      setSubmitting(true);
      try {
        await onSubmit(result.data, isEdit, pageHeader?.uid);
        onOpenChange(false);
        onSaved();
      } catch (err) {
        const message = err instanceof Error ? err.message : (String(err) || '요청을 처리할 수 없습니다.');
        setError(message);
      } finally {
        setSubmitting(false);
      }
    },
    [form, isEdit, pageHeader, onSaved, onOpenChange, onSubmit],
  );

  const handleDelete = React.useCallback(async () => {
    if (!pageHeader) return;

    setSubmitting(true);
    try {
      await onDelete(pageHeader.uid);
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
  }, [pageHeader, onOpenChange, onSaved, onDelete]);

  return (
    <>
      <Dialog open={open} onOpenChange={(v, eventDetails) => {
        if (v || eventDetails.reason === 'close-press') {
          onOpenChange(v);
        }
      }} disablePointerDismissal>
        <DialogContent className="sm:max-w-md" disablePointerDismissal showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>{isEdit ? '템플릿 수정' : '템플릿 추가'}</DialogTitle>
            <DialogDescription>
              {isEdit ? '템플릿 정보를 수정합니다.' : '새로운 템플릿을 생성합니다.'}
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
            <form id="page-header-form" onSubmit={handleSubmit} className="flex flex-col gap-4 py-2">
              {isEdit && pageHeader && (
                <div className="grid gap-2">
                  <Label htmlFor="uid">UID</Label>
                  <Input id="uid" value={pageHeader.uid} disabled />
                </div>
              )}
              <div className="grid gap-2">
                <Label htmlFor="mediaUid">매체 <span className="text-destructive">*</span></Label>
                <Select
                  value={form.mediaUid}
                  onValueChange={(val) => setForm((prev) => ({ ...prev, mediaUid: val ?? '', pageStructUid: undefined }))}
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
                <Label htmlFor="pageStructUid">지면구조</Label>
                <Select
                  value={form.pageStructUid ?? ''}
                  onValueChange={(val) => setForm((prev) => ({ ...prev, pageStructUid: val || undefined }))}
                  disabled={!form.mediaUid || isEdit}
                >
                  <SelectTrigger id="pageStructUid" className="w-full">
                    <SelectValue placeholder="지면구조를 선택하세요">
                      {form.pageStructUid
                        ? (pageStructs.find((ps) => ps.uid === form.pageStructUid)?.name ?? '지면구조를 선택하세요')
                        : '지면구조를 선택하세요'}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="">선택 안 함</SelectItem>
                    {pageStructs.map((pageStruct) => (
                      <SelectItem key={pageStruct.uid} value={pageStruct.uid}>
                        {pageStruct.name} ({pageStruct.width}×{pageStruct.height})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {isEdit && (
                  <p className="text-xs text-muted-foreground">지면구조는 생성 후 변경할 수 없습니다</p>
                )}
                {fieldErrors.pageStructUid && (
                  <p className="text-sm text-destructive">{fieldErrors.pageStructUid.join(', ')}</p>
                )}
              </div>
              <div className="grid gap-2">
                <Label htmlFor="name">이름 <span className="text-destructive">*</span></Label>
                <Input
                  id="name"
                  value={form.name}
                  onChange={(e) => setForm((prev) => ({ ...prev, name: e.target.value }))}
                  placeholder="템플릿 이름을 입력하세요"
                  disabled={isEdit}
                />
                {isEdit && (
                  <p className="text-xs text-muted-foreground">이름은 생성 후 변경할 수 없습니다</p>
                )}
                {fieldErrors.name && (
                  <p className="text-sm text-destructive">{fieldErrors.name.join(', ')}</p>
                )}
              </div>
              <div className="grid gap-2">
                <Label htmlFor="description">설명</Label>
                <Textarea
                  id="description"
                  value={form.description}
                  onChange={(e) => setForm((prev) => ({ ...prev, description: e.target.value }))}
                  placeholder="설명을 입력하세요"
                  rows={3}
                />
                {fieldErrors.description && (
                  <p className="text-sm text-destructive">{fieldErrors.description.join(', ')}</p>
                )}
              </div>
              <div className="grid gap-2">
                <Label htmlFor="height">높이(mm) <span className="text-destructive">*</span></Label>
                <Input
                  id="height"
                  type="number"
                  min={1}
                  value={form.height}
                  onChange={(e) => setForm((prev) => ({ ...prev, height: Number(e.target.value) }))}
                  placeholder="1"
                />
                {fieldErrors.height && (
                  <p className="text-sm text-destructive">{fieldErrors.height.join(', ')}</p>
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
            <Button type="submit" form="page-header-form" disabled={submitting}>
              {submitting ? '저장 중...' : '저장'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {isEdit && pageHeader && (
        <AlertDialog open={deleteAlertOpen} onOpenChange={setDeleteAlertOpen}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>템플릿 삭제</AlertDialogTitle>
              <AlertDialogDescription>
                &quot;{pageHeader.name}&quot; 템플릿을 삭제하시겠습니까? 이 작업은 되돌릴 수 없습니다.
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
