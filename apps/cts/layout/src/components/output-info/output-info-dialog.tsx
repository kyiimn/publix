import * as React from 'react';
import { z } from 'zod';
import type { OutputInfoResponse, OutputTarget, OutputTargetType } from '@publix/cts-dto';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogClose,
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  Input,
  Label,
  Checkbox,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@publix/ui';

const EMPTY_TARGET: OutputTarget = {
  type: 'LOCAL' as OutputTargetType,
  filename: '',
  ftp_port: 21,
};

const OUTPUT_TARGET_TYPE_ITEMS: ReadonlyArray<{ value: OutputTargetType; label: string }> = [
  { value: 'LOCAL', label: '로컬' },
  { value: 'FTP', label: 'FTP' },
];

const outputTargetSchema = z.object({
  type: z.enum(['LOCAL', 'FTP']),
  filename: z.string().min(1).max(512),
  ftp_host: z.string().max(255).optional(),
  ftp_port: z.number().int().min(1).max(65535).default(21),
  ftp_user: z.string().max(128).optional(),
  ftp_passwd: z.string().max(255).optional(),
});

const outputInfoFormSchema = z.object({
  name: z.string().min(1).max(128),
  enablePdf: z.boolean(),
  enablePressPdf: z.boolean(),
  enableTiff: z.boolean(),
  enableCropMarks: z.boolean(),
  enableBleedMarks: z.boolean(),
  pdfTarget: outputTargetSchema.optional().nullable(),
  pressPdfTarget: outputTargetSchema.optional().nullable(),
  tiffTarget: outputTargetSchema.optional().nullable(),
});

export type OutputInfoFormData = z.infer<typeof outputInfoFormSchema>;

const FILENAME_KEYS = [
  { key: '%M', label: '매체ID(2자리)' },
  { key: '%P', label: '면(2자리)' },
  { key: '%A', label: '광고지역CODE' },
  { key: '%R', label: '지역CODE' },
  { key: '%E', label: '판ID(2자리)' },
  { key: '%S', label: '섹션CODE' },
  { key: '%YYYY', label: '게재년 (4자리)' },
  { key: '%MM', label: '게재월 (2자리)' },
  { key: '%DD', label: '게재일 (2자리)' },
] as const;

interface TargetSectionProps {
  label: string;
  enabled: boolean;
  target: OutputTarget | null | undefined;
  onTargetChange: (target: OutputTarget | null | undefined) => void;
}

/**
 * Renders a target configuration section (type, filename, FTP fields).
 * Inputs are disabled when the parent enable checkbox is off,
 * but existing values are preserved (not cleared) so users can toggle freely.
 *
 * @param props - {@link TargetSectionProps}
 * @returns The rendered target section.
 */
function TargetSection({ label, enabled, target, onTargetChange }: TargetSectionProps): React.ReactElement {
  const current = target ?? EMPTY_TARGET;
  const isFtp = current.type === 'FTP';

  const update = React.useCallback(
    (patch: Partial<OutputTarget>) => {
      onTargetChange({ ...current, ...patch });
    },
    [current, onTargetChange],
  );

  return (
    <div className={`space-y-3 border p-3 ${enabled ? 'opacity-100' : 'opacity-50 pointer-events-none'}`}>
      <div className="flex items-center gap-2 font-medium text-sm">{label} 설정</div>
      <div className="grid gap-2">
        <Label htmlFor={`${label}-type`}>전송 유형</Label>
        <Select
          value={current.type}
          items={OUTPUT_TARGET_TYPE_ITEMS}
          onValueChange={(val) => update({ type: val as OutputTargetType })}
        >
          <SelectTrigger id={`${label}-type`}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {OUTPUT_TARGET_TYPE_ITEMS.map((item) => (
              <SelectItem key={item.value} value={item.value}>
                {item.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="grid gap-2">
        <Label htmlFor={`${label}-filename`}>파일명 규칙 (확장자 제외) <span className="text-destructive">*</span></Label>
        <Input
          id={`${label}-filename`}
          value={current.filename}
          onChange={(e) => update({ filename: e.target.value })}
          placeholder="%M_%YYYY%MM%DD_%P"
        />
      </div>
      {isFtp && (
        <>
          <div className="grid grid-cols-3 gap-2">
            <div className="col-span-2 grid gap-2">
              <Label htmlFor={`${label}-ftp_host`}>FTP 호스트</Label>
              <Input
                id={`${label}-ftp_host`}
                value={current.ftp_host ?? ''}
                onChange={(e) => update({ ftp_host: e.target.value || undefined })}
                placeholder="ftp.server.com"
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor={`${label}-ftp_port`}>포트</Label>
              <Input
                id={`${label}-ftp_port`}
                type="number"
                value={current.ftp_port}
                onChange={(e) => update({ ftp_port: Number(e.target.value) || 21 })}
                placeholder="21"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div className="grid gap-2">
              <Label htmlFor={`${label}-ftp_user`}>FTP 사용자</Label>
              <Input
                id={`${label}-ftp_user`}
                value={current.ftp_user ?? ''}
                onChange={(e) => update({ ftp_user: e.target.value || undefined })}
                placeholder="user"
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor={`${label}-ftp_passwd`}>FTP 비밀번호</Label>
              <Input
                id={`${label}-ftp_passwd`}
                type="password"
                value={current.ftp_passwd ?? ''}
                onChange={(e) => update({ ftp_passwd: e.target.value || undefined })}
                placeholder="••••••"
              />
            </div>
          </div>
        </>
      )}
    </div>
  );
}

interface OutputInfoDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
  outputInfo?: OutputInfoResponse | undefined;
  onLoadData: (uid: string) => Promise<OutputInfoResponse>;
  onSubmit: (data: OutputInfoFormData, isEdit: boolean, uid?: string) => Promise<void>;
  onDelete: (uid: string) => Promise<void>;
}

/**
 * Dialog for creating and editing output info (transmission targets).
 * companyUid is auto-determined from the authenticated user's JWT.
 *
 * @param props - {@link OutputInfoDialogProps}
 * @returns The rendered dialog component.
 *
 * @example
 * ```tsx
 * <OutputInfoDialog
 *   open={dialogOpen}
 *   onOpenChange={setDialogOpen}
 *   onSaved={refreshData}
 *   outputInfo={editItem}
 *   onLoadData={(uid) => fetchApi(`/admin/output/${uid}`)}
 *   onSubmit={async (data, isEdit, uid) => { ... }}
 *   onDelete={async (uid) => { await fetchApi(`/admin/output/${uid}`, { method: 'DELETE' }); }}
 * />
 * ```
 */
export function OutputInfoDialog({
  open,
  onOpenChange,
  onSaved,
  outputInfo,
  onLoadData,
  onSubmit,
  onDelete,
}: OutputInfoDialogProps): React.ReactElement {
  const isEdit = outputInfo !== undefined;

  const [form, setForm] = React.useState<OutputInfoFormData>({
    name: '',
    enablePdf: false,
    enablePressPdf: false,
    enableTiff: false,
    enableCropMarks: false,
    enableBleedMarks: false,
    pdfTarget: null,
    pressPdfTarget: null,
    tiffTarget: null,
  });
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string[]>>({});
  const [error, setError] = React.useState<string | null>(null);
  const [submitting, setSubmitting] = React.useState(false);
  const [deleteAlertOpen, setDeleteAlertOpen] = React.useState(false);
  const [loading, setLoading] = React.useState(false);

  React.useEffect(() => {
    if (!open) return;
    if (outputInfo) {
      setLoading(true);
      void (async () => {
        try {
          const fresh = await onLoadData(outputInfo.uid);
          setForm({
            name: fresh.name,
            enablePdf: fresh.enablePdf,
            enablePressPdf: fresh.enablePressPdf,
            enableTiff: fresh.enableTiff,
            enableCropMarks: fresh.enableCropMarks,
            enableBleedMarks: fresh.enableBleedMarks,
            pdfTarget: fresh.pdfTarget,
            pressPdfTarget: fresh.pressPdfTarget,
            tiffTarget: fresh.tiffTarget,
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
        name: '',
        enablePdf: false,
        enablePressPdf: false,
        enableTiff: false,
        enableCropMarks: false,
        enableBleedMarks: false,
        pdfTarget: null,
        pressPdfTarget: null,
        tiffTarget: null,
      });
    }
    setFieldErrors({});
    setError(null);
    setSubmitting(false);
  }, [open, outputInfo, onLoadData]);

  const handleSubmit = React.useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      const result = outputInfoFormSchema.safeParse(form);
      if (!result.success) {
        setFieldErrors(result.error.flatten().fieldErrors as Record<string, string[]>);
        return;
      }
      setFieldErrors({});
      setError(null);
      setSubmitting(true);
      try {
        await onSubmit(result.data, isEdit, outputInfo?.uid);
        onOpenChange(false);
        onSaved();
      } catch (err) {
        const message = err instanceof Error ? err.message : (String(err) || '요청을 처리할 수 없습니다.');
        setError(message);
      } finally {
        setSubmitting(false);
      }
    },
    [form, isEdit, outputInfo, onSaved, onOpenChange, onSubmit],
  );

  const handleDelete = React.useCallback(async () => {
    if (!outputInfo) return;

    setSubmitting(true);
    try {
      await onDelete(outputInfo.uid);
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
  }, [outputInfo, onOpenChange, onSaved, onDelete]);

  return (
    <>
      <Dialog open={open} onOpenChange={(v, eventDetails) => {
        if (v || eventDetails.reason === 'close-press') {
          onOpenChange(v);
        }
      }} disablePointerDismissal>
        <DialogContent className="sm:max-w-lg" disablePointerDismissal showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>{isEdit ? '전송 수정' : '전송 추가'}</DialogTitle>
            <DialogDescription>
              {isEdit ? '전송 정보를 수정합니다.' : '새로운 전송 항목을 생성합니다.'}
            </DialogDescription>
          </DialogHeader>
          {error && (
            <div className="border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive">
              {error}
            </div>
          )}
          {loading ? (
            <div className="flex items-center justify-center py-8 text-muted-foreground">불러오는 중...</div>
          ) : (
            <form id="output-info-form" onSubmit={handleSubmit} className="flex flex-col gap-4 py-2 max-h-[70vh] overflow-y-auto">
              {isEdit && outputInfo && (
                <div className="grid gap-2">
                  <Label htmlFor="uid">고유 ID</Label>
                  <Input id="uid" value={outputInfo.uid} disabled />
                </div>
              )}
              <div className="grid gap-2">
                <Label htmlFor="name">이름 <span className="text-destructive">*</span></Label>
                <Input
                  id="name"
                  value={form.name}
                  onChange={(e) => setForm((prev) => ({ ...prev, name: e.target.value }))}
                  placeholder="이름을 입력하세요"
                />
                {fieldErrors.name && (
                  <p className="text-sm text-destructive">{fieldErrors.name.join(', ')}</p>
                )}
              </div>
              <div className="flex items-center gap-6">
                <div className="flex items-center gap-2">
                  <Checkbox
                    id="enablePdf"
                    checked={form.enablePdf}
                    onCheckedChange={(checked) => setForm((prev) => ({ ...prev, enablePdf: checked === true }))}
                  />
                  <Label htmlFor="enablePdf">PDF</Label>
                </div>
                <div className="flex items-center gap-2">
                  <Checkbox
                    id="enablePressPdf"
                    checked={form.enablePressPdf}
                    onCheckedChange={(checked) => {
                      const val = checked === true;
                      setForm((prev) => ({
                        ...prev,
                        enablePressPdf: val,
                        ...(val ? { enableTiff: false, tiffTarget: prev.tiffTarget } : {}),
                      }));
                    }}
                  />
                  <Label htmlFor="enablePressPdf">인쇄용 PDF</Label>
                </div>
                <div className="flex items-center gap-2">
                  <Checkbox
                    id="enableTiff"
                    checked={form.enableTiff}
                    onCheckedChange={(checked) => {
                      const val = checked === true;
                      setForm((prev) => ({
                        ...prev,
                        enableTiff: val,
                        ...(val ? { enablePressPdf: false, pressPdfTarget: prev.pressPdfTarget } : {}),
                      }));
                    }}
                  />
                  <Label htmlFor="enableTiff">TIFF</Label>
                </div>
              </div>
              <div className="grid gap-2">
                <Label className="text-xs text-muted-foreground">인쇄 마크 옵션</Label>
                <div className="flex items-center gap-6">
                  <div className="flex items-center gap-2">
                    <Checkbox
                      id="enableCropMarks"
                      checked={form.enableCropMarks}
                      onCheckedChange={(checked) =>
                        setForm((prev) => ({ ...prev, enableCropMarks: checked === true }))
                      }
                    />
                    <Label htmlFor="enableCropMarks">재단선</Label>
                  </div>
                  <div className="flex items-center gap-2">
                    <Checkbox
                      id="enableBleedMarks"
                      checked={form.enableBleedMarks}
                      onCheckedChange={(checked) =>
                        setForm((prev) => ({ ...prev, enableBleedMarks: checked === true }))
                      }
                    />
                    <Label htmlFor="enableBleedMarks">도련선</Label>
                  </div>
                </div>
              </div>

              {form.enablePdf && (
                <TargetSection
                  label="PDF"
                  enabled={form.enablePdf}
                  target={form.pdfTarget}
                  onTargetChange={(t) => setForm((prev) => ({ ...prev, pdfTarget: t }))}
                />
              )}
              {form.enablePressPdf && (
                <TargetSection
                  label="인쇄용 PDF"
                  enabled={form.enablePressPdf}
                  target={form.pressPdfTarget}
                  onTargetChange={(t) => setForm((prev) => ({ ...prev, pressPdfTarget: t }))}
                />
              )}
              {form.enableTiff && (
                <TargetSection
                  label="TIFF"
                  enabled={form.enableTiff}
                  target={form.tiffTarget}
                  onTargetChange={(t) => setForm((prev) => ({ ...prev, tiffTarget: t }))}
                />
              )}

              {(form.enablePdf || form.enablePressPdf || form.enableTiff) && (
                <div className="border border-dashed p-3 space-y-1">
                  <div className="text-xs font-medium text-muted-foreground">파일명 치환 키</div>
                  <div className="text-xs text-muted-foreground leading-relaxed">
                    {FILENAME_KEYS.map((k) => (
                      <span key={k.key} className="inline-block mr-3">
                        <code className="font-mono bg-muted px-1 rounded">{k.key}</code> {k.label}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </form>
          )}
          <DialogFooter>
            {isEdit && (
              <Button type="button" variant="destructive" onClick={() => setDeleteAlertOpen(true)} disabled={submitting} className="mr-auto">
                삭제
              </Button>
            )}
            <DialogClose render={<Button variant="outline" />}>취소</DialogClose>
            <Button type="submit" form="output-info-form" disabled={submitting}>
              {submitting ? '저장 중...' : '저장'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {isEdit && outputInfo && (
        <AlertDialog open={deleteAlertOpen} onOpenChange={setDeleteAlertOpen}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>전송 삭제</AlertDialogTitle>
              <AlertDialogDescription>
                &quot;{outputInfo.name}&quot; 전송 항목을 삭제하시겠습니까? 이 작업은 되돌릴 수 없습니다.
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