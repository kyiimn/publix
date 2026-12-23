import * as React from 'react';
import { z } from 'zod';
import type { DeptResponse } from '@publix/dtp-dto';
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
  toast,
} from '@publix/ui';

/** How the `sort` field is stored and validated: `number` (layout) or `string` (system). */
export type DeptSortMode = 'number' | 'string';

const deptNumberFormSchema = z.object({
  name: z.string().min(1, '부서명을 입력하세요').max(128, '부서명은 128자 이하여야 합니다'),
  sort: z.number().int().min(0, '0 이상의 정수를 입력하세요'),
});

const deptStringFormSchema = z.object({
  name: z.string().min(1, '부서명을 입력하세요').max(128, '부서명은 128자 이하여야 합니다'),
  sort: z.string().trim().regex(/^\d+$/, '정렬 순서는 0 이상의 정수를 입력하세요'),
});

/**
 * Department create/edit form data. `sort` is a number (layout) or a string (system),
 * selected at runtime by {@link DeptSortMode}; the two validation schemas above enforce
 * the per-mode constraints.
 */
export type DeptFormData = {
  name: string;
  sort: number | string;
};

/**
 * Builds an empty department form for the given sort mode.
 *
 * @param sortMode - Whether the `sort` field holds a number or a string.
 * @returns The empty form value.
 */
const createEmptyDeptForm = (sortMode: DeptSortMode): DeptFormData =>
  sortMode === 'number' ? { name: '', sort: 0 } : { name: '', sort: '0' };

type DeptDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
  /** Company name shown as a read-only field (system console only). */
  companyName?: string;
  /** `id`/`htmlFor` of the name input. Layout uses `name`, system uses `dept-name`. */
  nameFieldId?: string;
  /** Suffix of the delete-confirmation warning after the shared question prefix. */
  deleteWarning: string;
  /** How `sort` is stored/validated: `number` (layout) vs `string` (system). */
  sortMode: DeptSortMode;
  dept?: DeptResponse | undefined;
  onLoadData: (uid: string) => Promise<DeptResponse>;
  onSubmit: (data: DeptFormData, isEdit: boolean, deptUid?: string) => Promise<void>;
  onDelete: (deptUid: string) => Promise<void>;
};

/**
 * Renders the create/edit dialog for a department.
 *
 * The two consumers differ in `companyName` (system shows a read-only company field),
 * `sortMode` (layout stores a number, system a string), the name field id, and the
 * delete-confirmation copy — each is parameterized here so each app keeps its behavior.
 *
 * @param props - Dialog state, company context, target department, and submit/delete handlers.
 * @returns The dialog element (and a delete confirmation dialog in edit mode).
 * @throws This component does not throw; submit errors are rendered inline.
 *
 * @example
 * ```tsx
 * <DeptDialog open={open} onOpenChange={setOpen} onSaved={refresh} sortMode="number"
 *   deleteWarning="소속 사용자 또는 역할 부여가 있으면 삭제할 수 없습니다."
 *   onLoadData={loadDept} onSubmit={saveDept} onDelete={deleteDept} />
 * ```
 */
export function DeptDialog({
  open,
  onOpenChange,
  onSaved,
  companyName,
  nameFieldId = 'name',
  deleteWarning,
  sortMode,
  dept,
  onLoadData,
  onSubmit,
  onDelete,
}: DeptDialogProps): React.ReactElement {
  const isEdit = dept !== undefined;

  const [form, setForm] = React.useState<DeptFormData>(() => createEmptyDeptForm(sortMode));
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string[]>>({});
  const [submitting, setSubmitting] = React.useState(false);
  const [deleteAlertOpen, setDeleteAlertOpen] = React.useState(false);
  const [loading, setLoading] = React.useState(false);

  React.useEffect(() => {
    if (!open) return;
    if (dept) {
      setLoading(true);
      void (async () => {
        try {
          const fresh = await onLoadData(dept.uid);
          setForm(
            sortMode === 'number'
              ? { name: fresh.name, sort: fresh.sort }
              : { name: fresh.name, sort: String(fresh.sort) },
          );
        } catch (err) {
          const message = err instanceof Error ? err.message : '요청을 처리할 수 없습니다.';
          toast.add({ type: 'error', description: message });
        } finally {
          setLoading(false);
        }
      })();
    } else {
      setForm(createEmptyDeptForm(sortMode));
    }
    setFieldErrors({});
    setSubmitting(false);
  }, [open, dept, onLoadData, sortMode]);

  const handleSubmit = React.useCallback(
    async (event: React.FormEvent): Promise<void> => {
      event.preventDefault();
      const result = (sortMode === 'number' ? deptNumberFormSchema : deptStringFormSchema).safeParse(
        form,
      );
      if (!result.success) {
        setFieldErrors(result.error.flatten().fieldErrors as Record<string, string[]>);
        return;
      }
      setFieldErrors({});
      setSubmitting(true);
      try {
        await onSubmit(result.data, isEdit, dept?.uid);
        onOpenChange(false);
        onSaved();
      } catch (err) {
        const message = err instanceof Error ? err.message : '요청을 처리할 수 없습니다.';
        toast.add({ type: 'error', description: message });
      } finally {
        setSubmitting(false);
      }
    },
    [form, isEdit, dept, onOpenChange, onSaved, onSubmit, sortMode],
  );

  const handleDelete = React.useCallback(async (): Promise<void> => {
    if (!dept) return;
    setSubmitting(true);
    try {
      await onDelete(dept.uid);
      setDeleteAlertOpen(false);
      onOpenChange(false);
      onSaved();
    } catch (err) {
      setDeleteAlertOpen(false);
      const message = err instanceof Error ? err.message : '요청을 처리할 수 없습니다.';
      toast.add({ type: 'error', description: message });
    } finally {
      setSubmitting(false);
    }
  }, [dept, onDelete, onOpenChange, onSaved]);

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
            <DialogTitle>{isEdit ? '부서 수정' : '부서 추가'}</DialogTitle>
            <DialogDescription>
              {isEdit ? '부서 정보를 수정합니다.' : '새 부서를 생성합니다.'}
            </DialogDescription>
          </DialogHeader>
          {loading ? (
            <div className="flex items-center justify-center py-8 text-muted-foreground">
              불러오는 중...
            </div>
          ) : (
            <form id="dept-form" onSubmit={handleSubmit} className="flex flex-col gap-4 py-2">
              {companyName !== undefined && (
                <>
                  <div className="grid gap-2">
                    <Label htmlFor="companyName">업체명</Label>
                    <Input id="companyName" value={companyName} disabled />
                  </div>

                  <Separator />
                </>
              )}

              {isEdit && dept && (
                <div className="grid gap-2">
                  <Label htmlFor="uid">고유 ID</Label>
                  <Input id="uid" value={dept.uid} disabled />
                </div>
              )}
              <div className="grid gap-2">
                <Label htmlFor={nameFieldId}>
                  부서명 <span className="text-destructive">*</span>
                </Label>
                <Input
                  id={nameFieldId}
                  value={form.name}
                  onChange={(event) => setForm((prev) => ({ ...prev, name: event.target.value }))}
                  placeholder="부서명을 입력하세요"
                />
                {fieldErrors.name && (
                  <p className="text-xs text-destructive">{fieldErrors.name.join(', ')}</p>
                )}
              </div>
              <div className="grid gap-2">
                <Label htmlFor="sort">정렬 순서</Label>
                <UnitInput
                  id="sort"
                  min={0}
                  step={1}
                  placeholder="0"
                  value={form.sort === '' ? null : Number(form.sort)}
                  onChange={(event) =>
                    setForm((prev) => ({
                      ...prev,
                      sort: sortMode === 'number' ? Number(event.target.value) || 0 : event.target.value,
                    }))
                  }
                  showStepButtons2
                />
                <p className="text-xs text-muted-foreground">0 이상의 정수를 입력하세요</p>
                {fieldErrors.sort && (
                  <p className="text-xs text-destructive">{fieldErrors.sort.join(', ')}</p>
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
            <Button type="submit" form="dept-form" disabled={submitting || loading}>
              {submitting ? '저장 중...' : '저장'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {isEdit && dept && (
        <AlertDialog open={deleteAlertOpen} onOpenChange={setDeleteAlertOpen}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>부서 삭제</AlertDialogTitle>
              <AlertDialogDescription>
                &quot;{dept.name}&quot; 부서를 삭제하시겠습니까? {deleteWarning}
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
