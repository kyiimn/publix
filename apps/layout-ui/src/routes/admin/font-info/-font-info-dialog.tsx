import * as React from 'react';
import { z } from 'zod';
import opentype from 'opentype.js';
import type { FontInfoResponse } from '@paper-gen/dto';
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

const MAX_FONT_FILE_SIZE = 50 * 1024 * 1024; // 50 MB (matches server multer limit)

const ALLOWED_FONT_EXTENSIONS = new Set(['.ttf', '.otf']);

const fontInfoFormSchema = z.object({
  name: z.string().min(1, '글꼴명을 입력하세요').max(128, '글꼴명은 128자 이하여야 합니다'),
  description: z.string().max(4096, '설명은 4096자 이하여야 합니다').optional().default(''),
  fileName: z.string().min(1, '파일명을 입력하세요').max(256, '파일명은 256자 이하여야 합니다'),
  sort: z.number().int().min(0, '0 이상의 정수를 입력하세요'),
  isUse: z.boolean(),
});

type FontInfoForm = z.infer<typeof fontInfoFormSchema>;

/** Format bytes to human-readable string. */
const formatFileSize = (bytes: number): string => {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

interface FontInfoDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
  fontInfo?: FontInfoResponse | undefined;
}

export function FontInfoDialog({
  open,
  onOpenChange,
  onSaved,
  fontInfo,
}: FontInfoDialogProps): React.ReactElement {
  const isEdit = fontInfo !== undefined;

  const [form, setForm] = React.useState<FontInfoForm>({
    name: '',
    description: '',
    fileName: '',
    sort: 0,
    isUse: true,
  });
  const [selectedFile, setSelectedFile] = React.useState<File | null>(null);
  const [serverFileSize, setServerFileSize] = React.useState<number>(0);
  const [serverExtension, setServerExtension] = React.useState<string>('');
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string[]>>({});
  const [error, setError] = React.useState<string | null>(null);
  const [submitting, setSubmitting] = React.useState(false);
  const [deleteAlertOpen, setDeleteAlertOpen] = React.useState(false);
  const [loading, setLoading] = React.useState(false);

  const fileInputRef = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    if (!open) return;
    if (fontInfo) {
      setLoading(true);
      void (async () => {
        try {
          const fresh = await fetchAdminApi<FontInfoResponse>(`/font-info/${fontInfo.uid}`);
          if (fresh) {
            setForm({
              name: fresh.name,
              description: fresh.description ?? '',
              fileName: fresh.fileName,
              sort: fresh.sort,
              isUse: fresh.isUse,
            });
            setServerFileSize(fresh.fileSize);
            setServerExtension(fresh.extension);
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
        fileName: '',
        sort: 0,
        isUse: true,
      });
      setServerFileSize(0);
      setServerExtension('');
      setSelectedFile(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
    setFieldErrors({});
    setError(null);
    setSubmitting(false);
  }, [open, fontInfo]);

  const handleFileChange = React.useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file) {
        setSelectedFile(null);
        return;
      }

      const ext = `.${file.name.split('.').pop()?.toLowerCase() ?? ''}`;
      if (!ALLOWED_FONT_EXTENSIONS.has(ext)) {
        setError('지원하지 않는 글꼴 형식입니다. (.ttf, .otf만 가능)');
        e.target.value = '';
        setSelectedFile(null);
        return;
      }

      if (file.size > MAX_FONT_FILE_SIZE) {
        setError(`파일 크기가 50MB를 초과합니다. (현재: ${formatFileSize(file.size)})`);
        e.target.value = '';
        setSelectedFile(null);
        return;
      }

      file.arrayBuffer().then((buffer) => {
        let parsed: opentype.Font;
        try {
          parsed = opentype.parse(buffer);
        } catch {
          setError('유효하지 않은 글꼴 파일입니다. 파일이 손상되었을 수 있습니다.');
          e.target.value = '';
          setSelectedFile(null);
          return;
        }

        const familyName =
          parsed.names.fontFamily?.en ??
          parsed.names.fontFamily?.['ko'] ??
          '';

        setError(null);
        setSelectedFile(file);
        setForm((prev) => ({
          ...prev,
          fileName: file.name,
          ...(prev.name.trim() === '' && familyName ? { name: familyName } : {}),
        }));
      }).catch(() => {
        setError('글꼴 파일을 읽을 수 없습니다.');
        e.target.value = '';
        setSelectedFile(null);
      });
    },
    [],
  );

  const handleSubmit = React.useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();

      if (!isEdit && !selectedFile) {
        setError('글꼴 파일을 선택하세요.');
        return;
      }

      const result = fontInfoFormSchema.safeParse(form);
      if (!result.success) {
        setFieldErrors(result.error.flatten().fieldErrors as Record<string, string[]>);
        return;
      }
      setFieldErrors({});
      setError(null);
      setSubmitting(true);
      try {
        if (isEdit && fontInfo) {
          await fetchAdminApi<FontInfoResponse>(`/font-info/${fontInfo.uid}`, {
            method: 'PATCH',
            body: JSON.stringify({
              ...result.data,
              description: result.data.description || undefined,
            }),
          });
        } else {
          const formData = new FormData();
          formData.append('name', result.data.name);
          if (result.data.description) formData.append('description', result.data.description);
          formData.append('fileName', result.data.fileName);
          formData.append('sort', String(result.data.sort));
          formData.append('isUse', String(result.data.isUse));
          if (selectedFile) formData.append('file', selectedFile);

          await fetchAdminApi<FontInfoResponse>('/font-info', {
            method: 'POST',
            body: formData,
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
    [form, isEdit, fontInfo, selectedFile, onSaved, onOpenChange],
  );

  const handleDelete = React.useCallback(async () => {
    if (!fontInfo) return;

    setSubmitting(true);
    try {
      await fetchAdminApi(`/font-info/${fontInfo.uid}`, { method: 'DELETE' });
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
  }, [fontInfo, onOpenChange, onSaved]);

  return (
    <>
      <Dialog open={open} onOpenChange={(v, eventDetails) => {
        if (v || eventDetails.reason === 'close-press') {
          onOpenChange(v);
        }
      }} disablePointerDismissal>
        <DialogContent className="sm:max-w-md" disablePointerDismissal showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>{isEdit ? '글꼴 수정' : '글꼴 추가'}</DialogTitle>
            <DialogDescription>
              {isEdit ? '글꼴 정보를 수정합니다. 글꼴 파일은 변경할 수 없습니다.' : '새로운 글꼴을 등록합니다. 글꼴 파일(.ttf, .otf)을 선택하세요.'}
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
            <form id="font-info-form" onSubmit={handleSubmit} className="flex flex-col gap-4 py-2">
              {isEdit && fontInfo && (
                <div className="grid gap-2">
                  <Label htmlFor="uid">UID</Label>
                  <Input id="uid" value={fontInfo.uid} disabled />
                </div>
              )}
              <div className="grid gap-2">
                <Label htmlFor="name">글꼴명 <span className="text-destructive">*</span></Label>
                <Input
                  id="name"
                  value={form.name}
                  onChange={(e) => setForm((prev) => ({ ...prev, name: e.target.value }))}
                  placeholder="글꼴명을 입력하세요"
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
                  placeholder="글꼴 설명 (선택)"
                />
                {fieldErrors.description && (
                  <p className="text-sm text-destructive">{fieldErrors.description.join(', ')}</p>
                )}
              </div>

              {!isEdit ? (
                <div className="grid gap-2">
                  <Label>글꼴 파일 <span className="text-destructive">*</span></Label>
                  <Input
                    ref={fileInputRef}
                    id="fontFile"
                    type="file"
                    accept=".ttf,.otf"
                    onChange={handleFileChange}
                  />
                  {selectedFile && (
                    <p className="text-xs text-muted-foreground">
                      {selectedFile.name} ({formatFileSize(selectedFile.size)})
                    </p>
                  )}
                </div>
              ) : (
                <div className="grid gap-2">
                  <Label>글꼴 파일</Label>
                  <div className="flex items-center gap-2 rounded-md border bg-muted/50 px-3 py-2 text-sm">
                    <span className="flex-1 truncate">{form.fileName}</span>
                    <span className="rounded bg-muted px-1.5 py-0.5 text-xs font-mono text-muted-foreground">.{serverExtension}</span>
                    <span className="text-muted-foreground">{formatFileSize(serverFileSize)}</span>
                  </div>
                  <p className="text-xs text-muted-foreground">등록된 글꼴 파일은 변경할 수 없습니다.</p>
                </div>
              )}

              <div className="grid gap-2">
                <Label htmlFor="fileName">
                  파일명
                  {isEdit && <span className="text-destructive"> *</span>}
                  {!isEdit && <span className="text-xs text-muted-foreground"> (자동 입력)</span>}
                </Label>
                <Input
                  id="fileName"
                  value={form.fileName}
                  onChange={(e) => setForm((prev) => ({ ...prev, fileName: e.target.value }))}
                  placeholder={isEdit ? '파일명을 입력하세요' : '파일 선택 시 자동 입력됩니다'}
                  readOnly={!isEdit}
                />
                {fieldErrors.fileName && (
                  <p className="text-sm text-destructive">{fieldErrors.fileName.join(', ')}</p>
                )}
              </div>

              {isEdit && (
                <div className="grid gap-2">
                  <Label>파일 크기</Label>
                  <Input
                    id="fileSize"
                    value={formatFileSize(serverFileSize)}
                    disabled
                  />
                </div>
              )}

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
            </form>
          )}
          <DialogFooter>
            {isEdit && (
              <Button type="button" variant="destructive" onClick={() => setDeleteAlertOpen(true)} disabled={submitting} className="mr-auto">
                삭제
              </Button>
            )}
            <DialogClose render={<Button variant="outline" />}>취소</DialogClose>
            <Button type="submit" form="font-info-form" disabled={submitting}>
              {submitting ? '저장 중...' : '저장'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {isEdit && fontInfo && (
        <AlertDialog open={deleteAlertOpen} onOpenChange={setDeleteAlertOpen}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>글꼴 삭제</AlertDialogTitle>
              <AlertDialogDescription>
                &quot;{fontInfo.name}&quot; 글꼴을 삭제하시겠습니까? 이 작업은 되돌릴 수 없습니다.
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