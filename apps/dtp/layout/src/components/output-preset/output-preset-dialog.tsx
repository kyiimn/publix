import * as React from 'react';
import type {
  CreateOutputPresetRequest,
  OutputPresetResponse,
  OutputTarget,
  UpdateOutputPresetRequest,
} from '@publix/dtp-dto';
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
  Checkbox,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  UnitInput,
  toast,
} from '@publix/ui';

type TargetForm = {
  enabled: boolean;
  type: 'LOCAL' | 'FTP';
  filename: string;
  ftp_host: string;
  ftp_port: string;
  ftp_user: string;
  ftp_passwd: string;
};

export type OutputPresetForm = {
  name: string;
  enablePdf: boolean;
  enablePressPdf: boolean;
  enableTiff: boolean;
  enableCropMarks: boolean;
  enableBleedMarks: boolean;
  pdfTarget: TargetForm;
  pressPdfTarget: TargetForm;
  tiffTarget: TargetForm;
};

const OUTPUT_TARGET_TYPE_ITEMS: ReadonlyArray<{ value: TargetForm['type']; label: string }> = [
  { value: 'LOCAL', label: '로컬' },
  { value: 'FTP', label: 'FTP' },
];

const emptyTarget = (): TargetForm => ({
  enabled: false,
  type: 'LOCAL',
  filename: '',
  ftp_host: '',
  ftp_port: '21',
  ftp_user: '',
  ftp_passwd: '',
});

const emptyForm = (): OutputPresetForm => ({
  name: '',
  enablePdf: false,
  enablePressPdf: false,
  enableTiff: false,
  enableCropMarks: false,
  enableBleedMarks: false,
  pdfTarget: emptyTarget(),
  pressPdfTarget: emptyTarget(),
  tiffTarget: emptyTarget(),
});

const targetToForm = (target: OutputTarget | null): TargetForm =>
  target === null
    ? emptyTarget()
    : {
        enabled: true,
        type: target.type,
        filename: target.filename,
        ftp_host: target.ftp_host ?? '',
        ftp_port: String(target.ftp_port),
        ftp_user: target.ftp_user ?? '',
        ftp_passwd: target.ftp_passwd ?? '',
      };

const buildTarget = (form: TargetForm): OutputTarget | null =>
  form.enabled
    ? {
        type: form.type,
        filename: form.filename.trim(),
        ftp_port: form.ftp_port.trim() === '' ? 21 : Number(form.ftp_port),
        ...(form.type === 'FTP' && form.ftp_host.trim() !== '' && { ftp_host: form.ftp_host.trim() }),
        ...(form.type === 'FTP' && form.ftp_user.trim() !== '' && { ftp_user: form.ftp_user.trim() }),
        ...(form.type === 'FTP' && form.ftp_passwd !== '' && { ftp_passwd: form.ftp_passwd }),
      }
    : null;

type PresetPayloadResult =
  | { ok: true; payload: CreateOutputPresetRequest & UpdateOutputPresetRequest }
  | { ok: false; message: string };

/**
 * Validates an output preset form and builds the create/update request payload.
 *
 * @param form - Output preset form value.
 * @returns Validated payload or an error message.
 * @throws This function does not throw.
 *
 * @example
 * ```ts
 * buildOutputPresetPayload({ ...emptyForm(), name: '기본', enablePressPdf: true });
 * ```
 */
export const buildOutputPresetPayload = (form: OutputPresetForm): PresetPayloadResult => {
  const name = form.name.trim();
  if (name === '') return { ok: false, message: '프리셋명을 입력하세요.' };
  if (form.enablePressPdf && form.enableTiff) {
    return { ok: false, message: '인쇄 PDF와 TIFF는 동시에 사용할 수 없습니다.' };
  }
  const targets: Array<[string, TargetForm]> = [
    ['PDF 대상', form.pdfTarget],
    ['인쇄 PDF 대상', form.pressPdfTarget],
    ['TIFF 대상', form.tiffTarget],
  ];
  for (const [label, target] of targets) {
    if (!target.enabled) continue;
    if (target.filename.trim() === '') {
      return { ok: false, message: `${label}: 파일명을 입력하세요.` };
    }
    if (target.type === 'FTP') {
      const port = Number(target.ftp_port);
      if (!/^\d+$/.test(target.ftp_port.trim()) || port < 1 || port > 65535) {
        return { ok: false, message: `${label}: FTP 포트는 1~65535 정수여야 합니다.` };
      }
    }
  }
  return {
    ok: true,
    payload: {
      name,
      enablePdf: form.enablePdf,
      enablePressPdf: form.enablePressPdf,
      enableTiff: form.enableTiff,
      enableCropMarks: form.enableCropMarks,
      enableBleedMarks: form.enableBleedMarks,
      pdfTarget: buildTarget(form.pdfTarget),
      pressPdfTarget: buildTarget(form.pressPdfTarget),
      tiffTarget: buildTarget(form.tiffTarget),
    },
  };
};

type TargetFieldsProps = {
  idPrefix: string;
  label: string;
  form: TargetForm;
  onChange: (patch: Partial<TargetForm>) => void;
};

/**
 * Renders one output target sub-form (enabled toggle + LOCAL/FTP fields).
 *
 * @param props - Field id prefix, label, target form state, and change handler.
 * @returns The target field group element.
 * @throws This component does not throw.
 *
 * @example
 * ```tsx
 * <TargetFields idPrefix="pdf" label="PDF 대상" form={form.pdfTarget} onChange={updatePdfTarget} />
 * ```
 */
function TargetFields({ idPrefix, label, form, onChange }: TargetFieldsProps): React.ReactElement {
  return (
    <div className="flex flex-col gap-2 rounded border p-3">
      <div className="flex items-center gap-2">
        <Checkbox
          id={`${idPrefix}-enabled`}
          checked={form.enabled}
          onCheckedChange={(checked) => onChange({ enabled: checked === true })}
        />
        <Label htmlFor={`${idPrefix}-enabled`}>{label}</Label>
      </div>
      {form.enabled && (
        <>
          <div className="grid grid-cols-2 gap-2">
            <div className="grid gap-1">
              <Label htmlFor={`${idPrefix}-type`}>전송 방식</Label>
              <Select
                value={form.type}
                items={OUTPUT_TARGET_TYPE_ITEMS}
                onValueChange={(value) => {
                  if (value === 'LOCAL' || value === 'FTP') onChange({ type: value });
                }}
              >
                <SelectTrigger id={`${idPrefix}-type`} className="w-full">
                  <SelectValue placeholder="전송 방식" />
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
            <div className="grid gap-1">
              <Label htmlFor={`${idPrefix}-filename`}>파일명</Label>
              <Input
                id={`${idPrefix}-filename`}
                value={form.filename}
                onChange={(event) => onChange({ filename: event.target.value })}
              />
            </div>
          </div>
          {form.type === 'FTP' && (
            <div className="grid grid-cols-2 gap-2">
              <div className="grid gap-1">
                <Label htmlFor={`${idPrefix}-host`}>FTP 호스트</Label>
                <Input
                  id={`${idPrefix}-host`}
                  value={form.ftp_host}
                  onChange={(event) => onChange({ ftp_host: event.target.value })}
                />
              </div>
              <div className="grid gap-1">
                <Label htmlFor={`${idPrefix}-port`}>FTP 포트</Label>
                <UnitInput
                  id={`${idPrefix}-port`}
                  min={1}
                  max={65535}
                  step={1}
                  value={form.ftp_port === '' ? null : Number(form.ftp_port)}
                  onChange={(event) => onChange({ ftp_port: event.target.value })}
                  showStepButtons2
                />
              </div>
              <div className="grid gap-1">
                <Label htmlFor={`${idPrefix}-user`}>FTP 사용자</Label>
                <Input
                  id={`${idPrefix}-user`}
                  value={form.ftp_user}
                  onChange={(event) => onChange({ ftp_user: event.target.value })}
                />
              </div>
              <div className="grid gap-1">
                <Label htmlFor={`${idPrefix}-passwd`}>FTP 비밀번호</Label>
                <Input
                  id={`${idPrefix}-passwd`}
                  type="password"
                  value={form.ftp_passwd}
                  onChange={(event) => onChange({ ftp_passwd: event.target.value })}
                />
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

type OutputPresetDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
  preset?: OutputPresetResponse | undefined;
  onLoadData: (uid: string) => Promise<OutputPresetResponse>;
  onSubmit: (
    payload: CreateOutputPresetRequest & UpdateOutputPresetRequest,
    isEdit: boolean,
    presetUid?: string,
  ) => Promise<void>;
  onDelete: (presetUid: string) => Promise<void>;
};

/**
 * Renders the create/edit dialog for an output preset.
 *
 * @param props - Dialog state, target preset, and submit/delete handlers.
 * @returns The dialog element (plus a delete confirmation dialog in edit mode).
 * @throws This component does not throw; errors are rendered inline.
 *
 * @example
 * ```tsx
 * <OutputPresetDialog open={open} onOpenChange={setOpen} onSaved={refresh}
 *   preset={editing} onLoadData={loadPreset} onSubmit={savePreset} onDelete={deletePreset} />
 * ```
 */
export function OutputPresetDialog({
  open,
  onOpenChange,
  onSaved,
  preset,
  onLoadData,
  onSubmit,
  onDelete,
}: OutputPresetDialogProps): React.ReactElement {
  const isEdit = preset !== undefined;

  const [form, setForm] = React.useState<OutputPresetForm>(emptyForm);
  const [submitting, setSubmitting] = React.useState(false);
  const [deleteAlertOpen, setDeleteAlertOpen] = React.useState(false);
  const [loading, setLoading] = React.useState(false);

  React.useEffect(() => {
    if (!open) return;
    if (preset) {
      setLoading(true);
      void (async () => {
        try {
          const fresh = await onLoadData(preset.uid);
          setForm({
            name: fresh.name,
            enablePdf: fresh.enablePdf,
            enablePressPdf: fresh.enablePressPdf,
            enableTiff: fresh.enableTiff,
            enableCropMarks: fresh.enableCropMarks,
            enableBleedMarks: fresh.enableBleedMarks,
            pdfTarget: targetToForm(fresh.pdfTarget),
            pressPdfTarget: targetToForm(fresh.pressPdfTarget),
            tiffTarget: targetToForm(fresh.tiffTarget),
          });
        } catch (err) {
          const message = err instanceof Error ? err.message : '요청을 처리할 수 없습니다.';
          toast.add({ type: 'error', description: message });
        } finally {
          setLoading(false);
        }
      })();
    } else {
      setForm(emptyForm());
    }
    setSubmitting(false);
  }, [open, preset, onLoadData]);

  const handleSubmit = React.useCallback(
    async (event: React.FormEvent): Promise<void> => {
      event.preventDefault();
      const built = buildOutputPresetPayload(form);
      if (!built.ok) {
        toast.add({ type: 'error', description: built.message });
        return;
      }
      setSubmitting(true);
      try {
        await onSubmit(built.payload, isEdit, preset?.uid);
        onOpenChange(false);
        onSaved();
      } catch (err) {
        const message = err instanceof Error ? err.message : '요청을 처리할 수 없습니다.';
        toast.add({ type: 'error', description: message });
      } finally {
        setSubmitting(false);
      }
    },
    [form, isEdit, preset, onOpenChange, onSaved, onSubmit],
  );

  const handleDelete = React.useCallback(async (): Promise<void> => {
    if (!preset) return;
    setSubmitting(true);
    try {
      await onDelete(preset.uid);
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
  }, [preset, onDelete, onOpenChange, onSaved]);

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
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl" disablePointerDismissal showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>{isEdit ? '출력 프리셋 수정' : '출력 프리셋 추가'}</DialogTitle>
            <DialogDescription>
              PDF·인쇄 PDF·TIFF 출력 옵션과 전송 대상을 설정합니다.
            </DialogDescription>
          </DialogHeader>
          {loading ? (
            <div className="flex items-center justify-center py-8 text-muted-foreground">
              불러오는 중...
            </div>
          ) : (
            <form id="output-preset-form" onSubmit={handleSubmit} className="flex flex-col gap-4 py-2">
              <div className="grid gap-2">
                <Label htmlFor="preset-name">
                  프리셋명 <span className="text-destructive">*</span>
                </Label>
                <Input
                  id="preset-name"
                  value={form.name}
                  onChange={(event) => setForm((prev) => ({ ...prev, name: event.target.value }))}
                />
              </div>
              <div className="flex flex-wrap items-center gap-4">
                <div className="flex items-center gap-2">
                  <Checkbox
                    id="preset-enablePdf"
                    checked={form.enablePdf}
                    onCheckedChange={(checked) =>
                      setForm((prev) => ({ ...prev, enablePdf: checked === true }))
                    }
                  />
                  <Label htmlFor="preset-enablePdf">PDF</Label>
                </div>
                <div className="flex items-center gap-2">
                  <Checkbox
                    id="preset-enablePressPdf"
                    checked={form.enablePressPdf}
                    onCheckedChange={(checked) =>
                      setForm((prev) => ({ ...prev, enablePressPdf: checked === true }))
                    }
                  />
                  <Label htmlFor="preset-enablePressPdf">인쇄 PDF</Label>
                </div>
                <div className="flex items-center gap-2">
                  <Checkbox
                    id="preset-enableTiff"
                    checked={form.enableTiff}
                    onCheckedChange={(checked) =>
                      setForm((prev) => ({ ...prev, enableTiff: checked === true }))
                    }
                  />
                  <Label htmlFor="preset-enableTiff">TIFF</Label>
                </div>
                <div className="flex items-center gap-2">
                  <Checkbox
                    id="preset-enableCropMarks"
                    checked={form.enableCropMarks}
                    onCheckedChange={(checked) =>
                      setForm((prev) => ({ ...prev, enableCropMarks: checked === true }))
                    }
                  />
                  <Label htmlFor="preset-enableCropMarks">재단선</Label>
                </div>
                <div className="flex items-center gap-2">
                  <Checkbox
                    id="preset-enableBleedMarks"
                    checked={form.enableBleedMarks}
                    onCheckedChange={(checked) =>
                      setForm((prev) => ({ ...prev, enableBleedMarks: checked === true }))
                    }
                  />
                  <Label htmlFor="preset-enableBleedMarks">도련선</Label>
                </div>
              </div>
              <TargetFields
                idPrefix="preset-pdf"
                label="PDF 대상"
                form={form.pdfTarget}
                onChange={(patch) =>
                  setForm((prev) => ({ ...prev, pdfTarget: { ...prev.pdfTarget, ...patch } }))
                }
              />
              <TargetFields
                idPrefix="preset-press"
                label="인쇄 PDF 대상"
                form={form.pressPdfTarget}
                onChange={(patch) =>
                  setForm((prev) => ({
                    ...prev,
                    pressPdfTarget: { ...prev.pressPdfTarget, ...patch },
                  }))
                }
              />
              <TargetFields
                idPrefix="preset-tiff"
                label="TIFF 대상"
                form={form.tiffTarget}
                onChange={(patch) =>
                  setForm((prev) => ({ ...prev, tiffTarget: { ...prev.tiffTarget, ...patch } }))
                }
              />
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
            <Button type="submit" form="output-preset-form" disabled={submitting || loading}>
              {submitting ? '저장 중...' : '저장'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {isEdit && preset && (
        <AlertDialog open={deleteAlertOpen} onOpenChange={setDeleteAlertOpen}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>출력 프리셋 삭제</AlertDialogTitle>
              <AlertDialogDescription>
                &quot;{preset.name}&quot; 프리셋을 삭제하시겠습니까?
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
