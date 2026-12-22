import * as React from 'react';
import { z } from 'zod';
import type { SystemCompanyResponse } from '@publix/dtp-dto';
import { formatBytesAsGb } from '@/lib';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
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
  Separator,
  UnitInput,
} from '@publix/ui';

const DEFAULT_COMPANY_FORM: CompanyFormData = {
  name: '',
  maxTitles: '10',
  maxUsers: '0',
  storageGb: '10',
  maxConcurrentOutputs: '1',
  mcpLimit: '0',
};

const integerText = (message: string): z.ZodString =>
  z.string().trim().regex(/^\d+$/, message);

const companyFormSchema = z.object({
  name: z.string().min(1, '업체명을 입력하세요').max(128, '업체명은 128자 이하여야 합니다'),
  maxTitles: integerText('0 이상의 정수를 입력하세요'),
  maxUsers: integerText('0 이상의 정수를 입력하세요'),
  storageGb: z
    .string()
    .trim()
    .regex(/^\d+(?:\.\d{1,9})?$/, '0 이상의 숫자를 입력하세요'),
  maxConcurrentOutputs: integerText('0 이상의 정수를 입력하세요'),
  mcpLimit: z
    .string()
    .trim()
    .regex(/^-?\d+$/, '-1 이상의 정수를 입력하세요')
    .refine((value) => Number(value) >= -1, '-1 이상의 정수를 입력하세요'),
});

export type CompanyFormData = z.infer<typeof companyFormSchema>;

type CompanyDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
  onCreated?: (created: SystemCompanyResponse) => void;
  company?: SystemCompanyResponse | undefined;
  onLoadData: (uid: string) => Promise<SystemCompanyResponse>;
  onSubmit: (
    data: CompanyFormData,
    isEdit: boolean,
    companyUid?: string,
  ) => Promise<SystemCompanyResponse | void>;
  onDelete: (companyUid: string) => Promise<void>;
};

/**
 * Renders the create/edit dialog for a DTP company, including its bootstrap limits.
 *
 * In edit mode only the company name is editable because `PATCH /system/companies/:uid`
 * accepts the name alone; limits are created together with the company.
 *
 * @param props - Dialog open state, target company, and submit/delete handlers.
 * @returns The dialog element (and a delete confirmation dialog in edit mode).
 * @throws This component does not throw; submit errors are rendered inline.
 *
 * @example
 * ```tsx
 * <CompanyDialog open={open} onOpenChange={setOpen} onSaved={refresh} company={editing}
 *   onLoadData={loadCompany} onSubmit={saveCompany} onDelete={deleteCompany} />
 * ```
 */
export function CompanyDialog({
  open,
  onOpenChange,
  onSaved,
  onCreated,
  company,
  onLoadData,
  onSubmit,
  onDelete,
}: CompanyDialogProps): React.ReactElement {
  const isEdit = company !== undefined;

  const [form, setForm] = React.useState<CompanyFormData>(DEFAULT_COMPANY_FORM);
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string[]>>({});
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
          const limit = fresh.limit;
          setForm({
            name: fresh.name,
            maxTitles: String(limit?.maxTitles ?? DEFAULT_COMPANY_FORM.maxTitles),
            maxUsers: String(limit?.maxUsers ?? DEFAULT_COMPANY_FORM.maxUsers),
            storageGb: limit
              ? formatBytesAsGb(limit.storageBytes)
              : DEFAULT_COMPANY_FORM.storageGb,
            maxConcurrentOutputs: String(
              limit?.maxConcurrentOutputs ?? DEFAULT_COMPANY_FORM.maxConcurrentOutputs,
            ),
            mcpLimit: String(limit?.mcpLimit ?? DEFAULT_COMPANY_FORM.mcpLimit),
          });
        } catch (err) {
          const message = err instanceof Error ? err.message : '요청을 처리할 수 없습니다.';
          setError(message);
        } finally {
          setLoading(false);
        }
      })();
    } else {
      setForm(DEFAULT_COMPANY_FORM);
    }
    setFieldErrors({});
    setError(null);
    setSubmitting(false);
  }, [open, company, onLoadData]);

  const handleSubmit = React.useCallback(
    async (event: React.FormEvent): Promise<void> => {
      event.preventDefault();
      const result = companyFormSchema.safeParse(form);
      if (!result.success) {
        setFieldErrors(result.error.flatten().fieldErrors as Record<string, string[]>);
        return;
      }
      setFieldErrors({});
      setError(null);
      setSubmitting(true);
      try {
        const created = await onSubmit(result.data, isEdit, company?.uid);
        onOpenChange(false);
        if (!isEdit && created !== undefined) {
          onCreated?.(created);
        } else {
          onSaved();
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : '요청을 처리할 수 없습니다.';
        setError(message);
      } finally {
        setSubmitting(false);
      }
    },
    [form, isEdit, company, onCreated, onOpenChange, onSaved, onSubmit],
  );

  const handleDelete = React.useCallback(async (): Promise<void> => {
    if (!company) return;
    setSubmitting(true);
    try {
      await onDelete(company.uid);
      setDeleteAlertOpen(false);
      onOpenChange(false);
      onSaved();
    } catch (err) {
      setDeleteAlertOpen(false);
      const message = err instanceof Error ? err.message : '요청을 처리할 수 없습니다.';
      setError(message);
    } finally {
      setSubmitting(false);
    }
  }, [company, onDelete, onOpenChange, onSaved]);

  return (
    <>
      <Dialog
        open={open}
        onOpenChange={(nextOpen, eventDetails) => {
          if (nextOpen || eventDetails.reason === 'close-press') {
            onOpenChange(nextOpen);
          }
        }}
        disablePointerDismissal
      >
        <DialogContent className="sm:max-w-md" disablePointerDismissal showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>{isEdit ? '업체 수정' : '업체 추가'}</DialogTitle>
            <DialogDescription>
              {isEdit
                ? '업체명을 수정합니다. 한도는 생성 시 함께 설정됩니다.'
                : '새 업체와 기본 한도를 생성합니다. 생성 후 기본 계정 생성으로 이동합니다.'}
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
            <form id="company-form" onSubmit={handleSubmit} className="grid gap-4 py-2">
              {isEdit && company && (
                <div className="grid gap-2">
                  <Label htmlFor="uid">UID</Label>
                  <Input id="uid" value={company.uid} disabled />
                </div>
              )}
              <div className="grid gap-2">
                <Label htmlFor="name">
                  업체명 <span className="text-destructive">*</span>
                </Label>
                <Input
                  id="name"
                  value={form.name}
                  onChange={(event) => setForm((prev) => ({ ...prev, name: event.target.value }))}
                  placeholder="업체명을 입력하세요"
                />
                {fieldErrors.name && (
                  <p className="text-sm text-destructive">{fieldErrors.name.join(', ')}</p>
                )}
              </div>

              <Separator />

              <div className="grid gap-2">
                <Label htmlFor="maxTitles">출판물 한도</Label>
                <UnitInput
                  id="maxTitles"
                  min={0}
                  step={1}
                  showStepButtons2
                  value={form.maxTitles === '' ? null : Number(form.maxTitles)}
                  disabled={isEdit}
                  onChange={(event) =>
                    setForm((prev) => ({ ...prev, maxTitles: event.target.value }))
                  }
                  placeholder="10"
                />
                <p className="text-xs text-muted-foreground">0 = 무제한</p>
                {fieldErrors.maxTitles && (
                  <p className="text-sm text-destructive">{fieldErrors.maxTitles.join(', ')}</p>
                )}
              </div>
              <div className="grid gap-2">
                <Label htmlFor="maxUsers">사용자 한도</Label>
                <UnitInput
                  id="maxUsers"
                  min={0}
                  step={1}
                  showStepButtons2
                  value={form.maxUsers === '' ? null : Number(form.maxUsers)}
                  disabled={isEdit}
                  onChange={(event) =>
                    setForm((prev) => ({ ...prev, maxUsers: event.target.value }))
                  }
                  placeholder="0"
                />
                <p className="text-xs text-muted-foreground">0 = 무제한</p>
                {fieldErrors.maxUsers && (
                  <p className="text-sm text-destructive">{fieldErrors.maxUsers.join(', ')}</p>
                )}
              </div>
              <div className="grid gap-2">
                <Label htmlFor="storageGb">저장 용량 한도</Label>
                <UnitInput
                  id="storageGb"
                  min={0}
                  step={0.1}
                  unit="GB"
                  showStepButtons2
                  value={form.storageGb === '' ? null : Number(form.storageGb)}
                  disabled={isEdit}
                  onChange={(event) =>
                    setForm((prev) => ({ ...prev, storageGb: event.target.value }))
                  }
                  placeholder="10"
                />
                <p className="text-xs text-muted-foreground">0 = 무제한</p>
                {fieldErrors.storageGb && (
                  <p className="text-sm text-destructive">{fieldErrors.storageGb.join(', ')}</p>
                )}
              </div>
              <div className="grid gap-2">
                <Label htmlFor="maxConcurrentOutputs">동시 출력 한도</Label>
                <UnitInput
                  id="maxConcurrentOutputs"
                  min={0}
                  step={1}
                  showStepButtons2
                  value={form.maxConcurrentOutputs === '' ? null : Number(form.maxConcurrentOutputs)}
                  disabled={isEdit}
                  onChange={(event) =>
                    setForm((prev) => ({ ...prev, maxConcurrentOutputs: event.target.value }))
                  }
                  placeholder="1"
                />
                <p className="text-xs text-muted-foreground">동시에 실행 가능한 출력 작업 수</p>
                {fieldErrors.maxConcurrentOutputs && (
                  <p className="text-sm text-destructive">
                    {fieldErrors.maxConcurrentOutputs.join(', ')}
                  </p>
                )}
              </div>
              <div className="grid gap-2">
                <Label htmlFor="mcpLimit">MCP 제한</Label>
                <UnitInput
                  id="mcpLimit"
                  min={-1}
                  step={1}
                  showStepButtons2
                  value={form.mcpLimit === '' ? null : Number(form.mcpLimit)}
                  disabled={isEdit}
                  onChange={(event) =>
                    setForm((prev) => ({ ...prev, mcpLimit: event.target.value }))
                  }
                  placeholder="0"
                />
                <p className="text-xs text-muted-foreground">-1 = 사용 불가 · 0 = 무제한</p>
                {fieldErrors.mcpLimit && (
                  <p className="text-sm text-destructive">{fieldErrors.mcpLimit.join(', ')}</p>
                )}
              </div>
            </form>
          )}
          <DialogFooter>
            {isEdit && (
              <Button
                type="button"
                variant="destructive"
                onClick={() => setDeleteAlertOpen(true)}
                disabled={submitting}
                className="mr-auto"
              >
                삭제
              </Button>
            )}
            <DialogClose render={<Button variant="outline" />}>취소</DialogClose>
            <Button type="submit" form="company-form" disabled={submitting || loading}>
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
                &quot;{company.name}&quot; 업체를 삭제하시겠습니까? 이 작업은 되돌릴 수 없습니다.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>취소</AlertDialogCancel>
              <AlertDialogAction
                variant="destructive"
                onClick={() => void handleDelete()}
                disabled={submitting}
              >
                {submitting ? '삭제 중...' : '삭제'}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </>
  );
}
