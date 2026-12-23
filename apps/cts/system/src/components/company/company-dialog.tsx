import * as React from 'react';
import { z } from 'zod';
import { MCP_LIMIT_DISABLED, MCP_LIMIT_UNLIMITED } from '@publix/dto';
import type { CompanyResponse } from '@publix/cts-dto';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Button,
  Input,
  Label,
  Separator,
  Checkbox,
  Alert,
  AlertDescription,
  toast,
} from '@publix/ui';

const companyFormSchema = z.object({
  name: z.string().min(1, '업체명을 입력하세요').max(128, '업체명은 128자 이하여야 합니다'),
  mediaLimit: z.coerce.number().int().min(0, '0 이상의 정수를 입력하세요'),
  userLimit: z.coerce.number().int().min(0, '0 이상의 정수를 입력하세요'),
  pageLimit: z.coerce.number().int().min(0, '0 이상의 정수를 입력하세요'),
  retentionDays: z.coerce.number().int().min(0, '0 이상의 정수를 입력하세요'),
  storageLimit: z.coerce.number().int().min(0, '0 이상의 정수를 입력하세요'),
  mcpLimit: z.coerce.number().int().min(MCP_LIMIT_DISABLED, '-1 이상의 정수를 입력하세요'),
  isUse: z.boolean(),
});

export type CompanyFormData = z.infer<typeof companyFormSchema>;

const createEmptyForm = (): CompanyFormData => ({
  name: '',
  mediaLimit: 0,
  userLimit: 0,
  pageLimit: 0,
  retentionDays: 0,
  storageLimit: 0,
  mcpLimit: MCP_LIMIT_UNLIMITED,
  isUse: true,
});

interface CompanyDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
  company?: CompanyResponse | undefined;
  onLoadData: (uid: string) => Promise<CompanyResponse>;
  onSubmit: (data: CompanyFormData, isEdit: boolean, companyUid?: string) => Promise<void>;
  onDelete: (companyUid: string) => Promise<void>;
}

export function CompanyDialog({
  open,
  onOpenChange,
  onSaved,
  company,
  onLoadData,
  onSubmit,
  onDelete,
}: CompanyDialogProps): React.ReactElement {
  const isEdit = company !== undefined;

  const [form, setForm] = React.useState<CompanyFormData>(createEmptyForm);
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string[]>>({});
  const [mcpLimitText, setMcpLimitText] = React.useState<string>(String(MCP_LIMIT_UNLIMITED));
  const [error, setError] = React.useState<string | null>(null);
  const [submitting, setSubmitting] = React.useState(false);
  const [deleteAlertOpen, setDeleteAlertOpen] = React.useState(false);
  const [loading, setLoading] = React.useState(false);

  React.useEffect(() => {
    if (!open) return;
    if (company) {
      setLoading(true);
      void (async () => {
        try {
          const fresh = await onLoadData(company.uid);
          setForm({
            name: fresh.name,
            userLimit: fresh.userLimit,
            mediaLimit: fresh.mediaLimit,
            pageLimit: fresh.pageLimit,
            retentionDays: fresh.retentionDays,
            storageLimit: fresh.storageLimit,
            mcpLimit: fresh.mcpLimit,
            isUse: fresh.isUse,
          });
          setMcpLimitText(String(fresh.mcpLimit));
        } catch (err) {
          const message = err instanceof Error ? err.message : (String(err) || '요청을 처리할 수 없습니다.');
          setError(message);
        } finally {
          setLoading(false);
        }
      })();
    } else {
      setForm(createEmptyForm());
      setMcpLimitText(String(MCP_LIMIT_UNLIMITED));
    }
    setFieldErrors({});
    setError(null);
    setSubmitting(false);
  }, [open, company, onLoadData]);

  const handleSubmit = React.useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      const result = companyFormSchema.safeParse({ ...form, mcpLimit: mcpLimitText });
      if (!result.success) {
        setFieldErrors(result.error.flatten().fieldErrors as Record<string, string[]>);
        return;
      }
      setFieldErrors({});
      setError(null);
      setSubmitting(true);
      try {
        await onSubmit(result.data, isEdit, company?.uid);
        onOpenChange(false);
        onSaved();
      } catch (err) {
        const message = err instanceof Error ? err.message : (String(err) || '요청을 처리할 수 없습니다.');
        setError(message);
        toast.add({ type: 'error', description: message });
      } finally {
        setSubmitting(false);
      }
    },
    [form, mcpLimitText, isEdit, company, onSaved, onOpenChange, onSubmit],
  );

  const handleDelete = React.useCallback(async () => {
    if (!company) return;

    setSubmitting(true);
    try {
      await onDelete(company.uid);
      setDeleteAlertOpen(false);
      onOpenChange(false);
      onSaved();
    } catch (err) {
      setDeleteAlertOpen(false);
      const message = err instanceof Error ? err.message : (String(err) || '요청을 처리할 수 없습니다.');
      setError(message);
      toast.add({ type: 'error', description: message });
    } finally {
      setSubmitting(false);
    }
  }, [company, onOpenChange, onSaved, onDelete]);

  return (
    <>
      <Dialog open={open} onOpenChange={(v, eventDetails) => {
        // Allow close only from explicit close button (close-press), not from backdrop/escape
        if (v || eventDetails.reason === 'close-press') {
          onOpenChange(v);
        }
      }} disablePointerDismissal>
        <DialogContent className="sm:max-w-md" disablePointerDismissal showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>{isEdit ? '업체 수정' : '업체 추가'}</DialogTitle>
            <DialogDescription>
              {isEdit ? '업체 정보를 수정합니다.' : '새로운 업체를 생성합니다.'}
            </DialogDescription>
          </DialogHeader>
          {error && (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          {loading ? (
            <div className="flex items-center justify-center py-8 text-muted-foreground">불러오는 중...</div>
          ) : (
            <form id="company-form" onSubmit={handleSubmit} className="grid gap-4 py-2">
              {isEdit && company && (
                <div className="grid gap-2">
                  <Label htmlFor="uid">고유 ID</Label>
                  <Input id="uid" value={company.uid} disabled />
                </div>
              )}
              <div className="grid gap-2">
                <Label htmlFor="name">업체명 <span className="text-destructive">*</span></Label>
                <Input
                  id="name"
                  value={form.name}
                  onChange={(e) => setForm((prev) => ({ ...prev, name: e.target.value }))}
                  placeholder="업체명을 입력하세요"
                />
                {fieldErrors.name && (
                  <p className="text-xs text-destructive">{fieldErrors.name.join(', ')}</p>
                )}
              </div>

              <Separator />

              <div className="grid gap-2">
                <Label htmlFor="mediaLimit">매체 제한</Label>
                <Input
                  id="mediaLimit"
                  type="number"
                  value={form.mediaLimit}
                  onChange={(e) => setForm((prev) => ({ ...prev, mediaLimit: Number(e.target.value) }))}
                  placeholder="0"
                />
                <p className="text-xs text-muted-foreground">0 이상의 정수를 입력하세요</p>
                {fieldErrors.mediaLimit && (
                  <p className="text-xs text-destructive">{fieldErrors.mediaLimit.join(', ')}</p>
                )}
              </div>
              <div className="grid gap-2">
                <Label htmlFor="userLimit">사용자 제한</Label>
                <Input
                  id="userLimit"
                  type="number"
                  value={form.userLimit}
                  onChange={(e) => setForm((prev) => ({ ...prev, userLimit: Number(e.target.value) }))}
                  placeholder="0"
                />
                <p className="text-xs text-muted-foreground">0 이상의 정수를 입력하세요</p>
                {fieldErrors.userLimit && (
                  <p className="text-xs text-destructive">{fieldErrors.userLimit.join(', ')}</p>
                )}
              </div>
              <div className="grid gap-2">
                <Label htmlFor="pageLimit">페이지 제한</Label>
                <Input
                  id="pageLimit"
                  type="number"
                  value={form.pageLimit}
                  onChange={(e) => setForm((prev) => ({ ...prev, pageLimit: Number(e.target.value) }))}
                  placeholder="0"
                />
                <p className="text-xs text-muted-foreground">0 이상의 정수를 입력하세요</p>
                {fieldErrors.pageLimit && (
                  <p className="text-xs text-destructive">{fieldErrors.pageLimit.join(', ')}</p>
                )}
              </div>
              <div className="grid gap-2">
                <Label htmlFor="retentionDays">데이터 보관일수 (일)</Label>
                <Input
                  id="retentionDays"
                  type="number"
                  value={form.retentionDays}
                  onChange={(e) => setForm((prev) => ({ ...prev, retentionDays: Number(e.target.value) }))}
                  placeholder="0"
                />
                <p className="text-xs text-muted-foreground">0 = 무제한</p>
                {fieldErrors.retentionDays && (
                  <p className="text-xs text-destructive">{fieldErrors.retentionDays.join(', ')}</p>
                )}
              </div>
              <div className="grid gap-2">
                <Label htmlFor="storageLimit">데이터용량 제한 (GB)</Label>
                <Input
                  id="storageLimit"
                  type="number"
                  value={form.storageLimit}
                  onChange={(e) => setForm((prev) => ({ ...prev, storageLimit: Number(e.target.value) }))}
                  placeholder="0"
                />
                <p className="text-xs text-muted-foreground">0 = 무제한</p>
                {fieldErrors.storageLimit && (
                  <p className="text-xs text-destructive">{fieldErrors.storageLimit.join(', ')}</p>
                )}
              </div>
              <div className="grid gap-2">
                <Label htmlFor="mcpLimit">MCP 제한</Label>
                <Input
                  id="mcpLimit"
                  type="text"
                  inputMode="numeric"
                  value={mcpLimitText}
                  onChange={(e) => setMcpLimitText(e.target.value)}
                  placeholder="0"
                />
                <p className="text-xs text-muted-foreground">-1 = 사용 불가 · 0 = 무제한</p>
                {fieldErrors.mcpLimit && (
                  <p className="text-xs text-destructive">{fieldErrors.mcpLimit.join(', ')}</p>
                )}
              </div>

              <div className="flex items-center gap-2">
                <Checkbox
                  id="isUse"
                  checked={form.isUse}
                  onCheckedChange={(checked) => setForm((prev) => ({ ...prev, isUse: checked === true }))}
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
            <Button type="submit" form="company-form" disabled={submitting}>
              {submitting ? '저장 중...' : '저장'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {isEdit && company && (
        <AlertDialog open={deleteAlertOpen} onOpenChange={setDeleteAlertOpen}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>업체 삭제</AlertDialogTitle>
              <AlertDialogDescription>
                "{company.name}" 업체를 삭제하시겠습니까? 이 작업은 되돌릴 수 없습니다.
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