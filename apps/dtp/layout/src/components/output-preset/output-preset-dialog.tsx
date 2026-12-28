import * as React from 'react';
import {
  OUTPUT_TARGET_TYPE_OPTIONS,
  PDF_OUTPUT_INTENT_PRESET_OPTIONS,
  PDF_STANDARD_OPTIONS,
  PDF_X1A_OUTPUT_INTENT_PRESET_OPTIONS,
  PDFX1A_DEFAULT_FLATTEN_DPI,
  PDFX1A_DEFAULT_FLATTEN_QUALITY,
  PDFX1A_MAX_FLATTEN_DPI,
  PDFX1A_MAX_FLATTEN_QUALITY,
  PDFX1A_MIN_FLATTEN_DPI,
  PDFX1A_MIN_FLATTEN_QUALITY,
  SPOT_COLOR_POLICY_OPTIONS,
  formatErrorMessage,
  isOutputTargetType,
  isPdfOutputIntentPresetId,
  isPdfStandard,
  isPdfx1aOutputIntentPresetId,
  isSpotColorPolicy,
  type PdfOutputIntentPresetId,
  type PdfStandard,
  type SpotColorPolicySetting,
} from '@publix/dto';
import {
  DTP_DEFAULT_PDFX1A_VERSION,
  DTP_PDFX1A_VERSION_OPTIONS,
  createOutputPresetSchema,
  isDtpPdfx1aVersion,
  type CreateOutputPresetRequest,
  type DtpPdfx1aVersion,
  type OutputPresetResponse,
  type OutputTarget,
} from '@publix/dtp-dto';
import {
  Alert,
  AlertDescription,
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
  pdfStandard: PdfStandard;
  pdfx4OutputIntent: PdfOutputIntentPresetId | null;
  spotColorPolicy: SpotColorPolicySetting;
  pdfx1aVersion: DtpPdfx1aVersion;
  pdfx1aFlattenDpi: string;
  pdfx1aFlattenQuality: string;
};

/**
 * Creates a default disabled output target sub-form state.
 *
 * @returns Initial {@link TargetForm} value.
 * @throws This function does not throw.
 */
const emptyTarget = (): TargetForm => ({
  enabled: false,
  type: 'LOCAL',
  filename: '',
  ftp_host: '',
  ftp_port: '21',
  ftp_user: '',
  ftp_passwd: '',
});

/**
 * Creates a default empty output preset form state.
 *
 * @returns Initial {@link OutputPresetForm} value.
 * @throws This function does not throw.
 */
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
  pdfStandard: 'NONE',
  pdfx4OutputIntent: null,
  spotColorPolicy: 'convert-to-process',
  pdfx1aVersion: DTP_DEFAULT_PDFX1A_VERSION,
  pdfx1aFlattenDpi: '',
  pdfx1aFlattenQuality: '',
});

/**
 * Converts a persisted {@link OutputTarget} (or `null`) into editable form state.
 *
 * @param target - Stored target configuration or `null`.
 * @returns Editable {@link TargetForm} value.
 * @throws This function does not throw.
 */
const targetToForm = (target: OutputTarget | null): TargetForm =>
  target === null
    ? emptyTarget()
    : {
        enabled: true,
        type: isOutputTargetType(target.type) ? target.type : 'LOCAL',
        filename: typeof target.filename === 'string' ? target.filename : '',
        ftp_host: typeof target.ftp_host === 'string' ? target.ftp_host : '',
        ftp_port:
          target.ftp_port !== undefined && target.ftp_port !== null
            ? String(target.ftp_port)
            : '21',
        ftp_user: typeof target.ftp_user === 'string' ? target.ftp_user : '',
        ftp_passwd: typeof target.ftp_passwd === 'string' ? target.ftp_passwd : '',
      };

const UNKNOWN_INTENT_ERROR_PREFIX = '알 수 없는 ICC 프로파일';

/**
 * Parses a raw port input string as a non-negative integer, or `NaN` when invalid.
 *
 * @param raw - Raw port text from input field.
 * @returns Parsed integer port or `Number.NaN`.
 * @throws This function does not throw.
 */
const parsePortValue = (raw: string): number => {
  const trimmed = raw.trim();
  return /^\d+$/.test(trimmed) ? Number(trimmed) : Number.NaN;
};

/**
 * Parses a raw flatten field input as a non-negative integer, or `null` when
 * blank (meaning "use the default"), or `Number.NaN` when invalid.
 *
 * @param raw - Raw text from the flatten input field.
 * @returns Parsed integer, `null`, or `Number.NaN`.
 * @throws This function does not throw.
 */
const parseFlattenInt = (raw: string): number | null => {
  const trimmed = raw.trim();
  if (trimmed === '') return null;
  return /^\d+$/.test(trimmed) ? Number(trimmed) : Number.NaN;
};

/**
 * Builds a DTO {@link OutputTarget} (or `null` when disabled) from editable form state.
 *
 * @param form - Editable target sub-form state.
 * @returns Target DTO object or `null` when disabled.
 * @throws This function does not throw.
 */
const buildTarget = (form: TargetForm): OutputTarget | null =>
  form.enabled
    ? {
        type: form.type,
        filename: form.filename.trim(),
        ftp_port: form.type === 'FTP' ? parsePortValue(form.ftp_port) : 21,
        ...(form.type === 'FTP' && form.ftp_host.trim() !== '' && { ftp_host: form.ftp_host.trim() }),
        ...(form.type === 'FTP' && form.ftp_user.trim() !== '' && { ftp_user: form.ftp_user.trim() }),
        ...(form.type === 'FTP' && form.ftp_passwd !== '' && { ftp_passwd: form.ftp_passwd }),
      }
    : null;

const FIELD_LABELS: Readonly<Record<string, string>> = {
  name: '프리셋명',
  pdfStandard: 'PDF 표준',
  pdfx4OutputIntent: 'ICC 프로파일',
  spotColorPolicy: '특별색 정책',
  pdfx1aVersion: 'PDF/X-1a 버전',
  pdfx1aFlattenDpi: '평탄화 해상도(DPI)',
  pdfx1aFlattenQuality: '평탄화 품질(%)',
  enablePressPdf: '인쇄 PDF',
  enableTiff: 'TIFF',
  pdfTarget: 'PDF 대상',
  pressPdfTarget: '인쇄 PDF 대상',
  tiffTarget: 'TIFF 대상',
  filename: '파일명',
  ftp_host: 'FTP 호스트',
  ftp_port: 'FTP 포트',
  ftp_user: 'FTP 사용자',
  ftp_passwd: 'FTP 비밀번호',
};

/**
 * Formats a Zod issue path into localized Korean field labels joined by ` · `.
 *
 * @param path - Zod issue path segments.
 * @returns Human-readable localized field path string.
 * @throws This function does not throw.
 */
const formatIssuePath = (path: readonly PropertyKey[]): string =>
  path.map((segment) => FIELD_LABELS[String(segment)] ?? String(segment)).join(' · ');

type PresetPayloadResult =
  | { ok: true; payload: CreateOutputPresetRequest }
  | { ok: false; message: string; invalidFields: string[]; fieldErrors: Record<string, string[]> };

/**
 * Validates an output preset form and builds the create/update request payload.
 *
 * @param form - Output preset form value.
 * @returns Validated payload or an error message with invalid field keys.
 * @throws This function does not throw.
 *
 * @example
 * ```ts
 * buildOutputPresetPayload({ ...emptyForm(), name: '기본', enablePressPdf: true });
 * ```
 */
export const buildOutputPresetPayload = (form: OutputPresetForm): PresetPayloadResult => {
  const isPdfx = form.pdfStandard === 'PDFX4' || form.pdfStandard === 'PDFX1A';
  const candidate = {
    name: form.name.trim(),
    enablePdf: form.enablePdf,
    enablePressPdf: form.enablePressPdf,
    enableTiff: form.enableTiff,
    enableCropMarks: form.enableCropMarks,
    enableBleedMarks: form.enableBleedMarks,
    pdfTarget: buildTarget(form.pdfTarget),
    pressPdfTarget: buildTarget(form.pressPdfTarget),
    tiffTarget: buildTarget(form.tiffTarget),
    pdfStandard: form.pdfStandard,
    pdfx4OutputIntent: isPdfx ? form.pdfx4OutputIntent : null,
    spotColorPolicy: isPdfx ? form.spotColorPolicy : 'convert-to-process',
    ...(form.pdfStandard === 'PDFX1A' && {
      pdfx1aVersion: form.pdfx1aVersion,
      pdfx1aFlattenDpi: parseFlattenInt(form.pdfx1aFlattenDpi),
      pdfx1aFlattenQuality: parseFlattenInt(form.pdfx1aFlattenQuality),
    }),
  };
  const parsed = createOutputPresetSchema.safeParse(candidate);
  if (!parsed.success) {
    const invalidFields = parsed.error.issues
      .filter((issue) => issue.path.length > 0)
      .map((issue) => issue.path.map(String).join('.'));
    const fieldErrors: Record<string, string[]> = {};
    for (const issue of parsed.error.issues) {
      if (issue.path.length === 0) continue;
      const key = issue.path.map(String).join('.');
      const list = fieldErrors[key];
      if (list !== undefined) {
        if (!list.includes(issue.message)) list.push(issue.message);
      } else {
        fieldErrors[key] = [issue.message];
      }
    }
    const formattedIssues = Array.from(
      new Set(
        parsed.error.issues.map((issue) =>
          issue.path.length > 0
            ? `${formatIssuePath(issue.path)}: ${issue.message}`
            : issue.message,
        ),
      ),
    );
    const hiddenTargetLabels: string[] = [];
    if (!form.enablePdf && invalidFields.some((f) => f === 'pdfTarget' || f.startsWith('pdfTarget.'))) {
      hiddenTargetLabels.push('PDF 대상');
    }
    if (!form.enablePressPdf && invalidFields.some((f) => f === 'pressPdfTarget' || f.startsWith('pressPdfTarget.'))) {
      hiddenTargetLabels.push('인쇄 PDF 대상');
    }
    if (!form.enableTiff && invalidFields.some((f) => f === 'tiffTarget' || f.startsWith('tiffTarget.'))) {
      hiddenTargetLabels.push('TIFF 대상');
    }
    const baseMessage = formattedIssues.length > 0
      ? formattedIssues.join(' / ')
      : '입력 값을 확인해 주세요.';
    const message = hiddenTargetLabels.length > 0
      ? `비활성화된 전송 대상 설정에 오류가 있습니다 (${hiddenTargetLabels.join(', ')}). 해당 항목을 활성화해 수정하세요. — ${baseMessage}`
      : baseMessage;
    return { ok: false, message, invalidFields, fieldErrors };
  }
  return {
    ok: true,
    payload: parsed.data,
  };
};

type TargetFieldsProps = {
  idPrefix: string;
  fieldKey: 'pdfTarget' | 'pressPdfTarget' | 'tiffTarget';
  label: string;
  form: TargetForm;
  invalidFields: ReadonlySet<string>;
  fieldErrors: Readonly<Record<string, string[]>>;
  onChange: (patch: Partial<TargetForm>) => void;
};

/**
 * Renders an inline field validation message for accessibility (`aria-describedby`).
 *
 * @param id - HTML id referenced by the input's `aria-describedby`.
 * @param messages - Error messages for this field.
 * @returns Paragraph element or `null` when empty.
 * @throws This helper does not throw.
 */
const renderFieldError = (id: string, messages: readonly string[] | undefined): React.ReactElement | null =>
  messages !== undefined && messages.length > 0 ? (
    <p id={id} className="text-xs text-destructive">
      {messages.join(', ')}
    </p>
  ) : null;

/**
 * Renders one output target sub-form (LOCAL/FTP fields).
 *
 * @param props - Field id prefix, key, label, target form state, invalid keys, and change handler.
 * @returns The target field group element.
 * @throws This component does not throw.
 *
 * @example
 * ```tsx
 * <TargetFields idPrefix="pdf" fieldKey="pdfTarget" label="PDF 대상"
 *   form={form.pdfTarget} invalidFields={invalidFields} fieldErrors={fieldErrors}
 *   onChange={updatePdfTarget} />
 * ```
 */
const TargetFields = ({
  idPrefix,
  fieldKey,
  label,
  form,
  invalidFields,
  fieldErrors,
  onChange,
}: TargetFieldsProps): React.ReactElement => {
  const filenameErrors = fieldErrors[`${fieldKey}.filename`];
  const hostErrors = fieldErrors[`${fieldKey}.ftp_host`];
  const portErrors = fieldErrors[`${fieldKey}.ftp_port`];
  const userErrors = fieldErrors[`${fieldKey}.ftp_user`];
  const passwdErrors = fieldErrors[`${fieldKey}.ftp_passwd`];
  const filenameErrorId = `${idPrefix}-filename-error`;
  const hostErrorId = `${idPrefix}-host-error`;
  const portErrorId = `${idPrefix}-port-error`;
  const userErrorId = `${idPrefix}-user-error`;
  const passwdErrorId = `${idPrefix}-passwd-error`;
  return (
    <div className="flex flex-col gap-2 rounded-sm border p-3">
      <div className="font-medium">{label}</div>
      <div className="grid grid-cols-2 gap-2">
        <div className="grid gap-2">
          <Label htmlFor={`${idPrefix}-type`}>전송 방식</Label>
          <Select
            value={form.type}
            items={OUTPUT_TARGET_TYPE_OPTIONS}
            onValueChange={(value) => {
              if (!isOutputTargetType(value)) return;
              if (value !== form.type && Number.isNaN(parsePortValue(form.ftp_port))) {
                onChange({ type: value, ftp_port: '21' });
              } else {
                onChange({ type: value });
              }
            }}
          >
            <SelectTrigger id={`${idPrefix}-type`} className="w-full">
              <SelectValue placeholder="전송 방식" />
            </SelectTrigger>
            <SelectContent>
              {OUTPUT_TARGET_TYPE_OPTIONS.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="grid gap-2">
          <Label htmlFor={`${idPrefix}-filename`}>파일명</Label>
          <Input
            id={`${idPrefix}-filename`}
            value={form.filename}
            aria-invalid={invalidFields.has(`${fieldKey}.filename`) || undefined}
            aria-describedby={filenameErrors !== undefined && filenameErrors.length > 0 ? filenameErrorId : undefined}
            onChange={(event) => onChange({ filename: event.target.value })}
          />
          {renderFieldError(filenameErrorId, filenameErrors)}
        </div>
      </div>
      {form.type === 'FTP' && (
        <div className="grid grid-cols-2 gap-2">
          <div className="grid gap-2">
            <Label htmlFor={`${idPrefix}-host`}>FTP 호스트</Label>
            <Input
              id={`${idPrefix}-host`}
              value={form.ftp_host}
              aria-invalid={invalidFields.has(`${fieldKey}.ftp_host`) || undefined}
              aria-describedby={hostErrors !== undefined && hostErrors.length > 0 ? hostErrorId : undefined}
              onChange={(event) => onChange({ ftp_host: event.target.value })}
            />
            {renderFieldError(hostErrorId, hostErrors)}
          </div>
          <div className="grid gap-2">
            <Label htmlFor={`${idPrefix}-port`}>FTP 포트</Label>
            <Input
              id={`${idPrefix}-port`}
              type="number"
              min={1}
              max={65535}
              step={1}
              value={form.ftp_port}
              aria-invalid={invalidFields.has(`${fieldKey}.ftp_port`) || undefined}
              aria-describedby={portErrors !== undefined && portErrors.length > 0 ? portErrorId : undefined}
              onChange={(event) => onChange({ ftp_port: event.target.value })}
            />
            {renderFieldError(portErrorId, portErrors)}
          </div>
          <div className="grid gap-2">
            <Label htmlFor={`${idPrefix}-user`}>FTP 사용자</Label>
            <Input
              id={`${idPrefix}-user`}
              value={form.ftp_user}
              aria-invalid={invalidFields.has(`${fieldKey}.ftp_user`) || undefined}
              aria-describedby={userErrors !== undefined && userErrors.length > 0 ? userErrorId : undefined}
              onChange={(event) => onChange({ ftp_user: event.target.value })}
            />
            {renderFieldError(userErrorId, userErrors)}
          </div>
          <div className="grid gap-2">
            <Label htmlFor={`${idPrefix}-passwd`}>FTP 비밀번호</Label>
            <Input
              id={`${idPrefix}-passwd`}
              type="password"
              autoComplete="new-password"
              value={form.ftp_passwd}
              aria-invalid={invalidFields.has(`${fieldKey}.ftp_passwd`) || undefined}
              aria-describedby={passwdErrors !== undefined && passwdErrors.length > 0 ? passwdErrorId : undefined}
              onChange={(event) => onChange({ ftp_passwd: event.target.value })}
            />
            {renderFieldError(passwdErrorId, passwdErrors)}
          </div>
        </div>
      )}
    </div>
  );
};

type OutputPresetDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
  preset?: OutputPresetResponse | undefined;
  onLoadData: (uid: string) => Promise<OutputPresetResponse>;
  onSubmit: (
    payload: CreateOutputPresetRequest,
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
export const OutputPresetDialog = ({
  open,
  onOpenChange,
  onSaved,
  preset,
  onLoadData,
  onSubmit,
  onDelete,
}: OutputPresetDialogProps): React.ReactElement => {
  const isEdit = preset !== undefined;
  const presetUid = preset?.uid;
  const onLoadDataRef = React.useRef(onLoadData);
  React.useEffect(() => {
    onLoadDataRef.current = onLoadData;
  }, [onLoadData]);

  const [form, setForm] = React.useState<OutputPresetForm>(emptyForm);
  const [invalidFields, setInvalidFields] = React.useState<ReadonlySet<string>>(new Set());
  const [fieldErrors, setFieldErrors] = React.useState<Readonly<Record<string, string[]>>>({});
  const [unknownIntentWarning, setUnknownIntentWarning] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [submitting, setSubmitting] = React.useState(false);
  const [deleteAlertOpen, setDeleteAlertOpen] = React.useState(false);
  const [loading, setLoading] = React.useState(false);
  const [loadFailed, setLoadFailed] = React.useState(false);

  React.useEffect(() => {
    setDeleteAlertOpen(false);
    if (!open) return;
    let cancelled = false;
    setInvalidFields(new Set());
    setFieldErrors({});
    setUnknownIntentWarning(null);
    setError(null);
    setSubmitting(false);
    setLoadFailed(false);
    setForm(emptyForm());
    if (presetUid !== undefined) {
      setLoading(true);
      void (async () => {
        try {
          const fresh = await onLoadDataRef.current(presetUid);
          if (cancelled) return;
          const isPdfx = fresh.pdfStandard === 'PDFX4' || fresh.pdfStandard === 'PDFX1A';
          const isValidIntent =
            typeof fresh.pdfx4OutputIntent === 'string' &&
            (fresh.pdfStandard === 'PDFX1A'
              ? isPdfx1aOutputIntentPresetId(fresh.pdfx4OutputIntent)
              : isPdfOutputIntentPresetId(fresh.pdfx4OutputIntent));
          if (isPdfx && typeof fresh.pdfx4OutputIntent === 'string' && !isValidIntent) {
            setUnknownIntentWarning(
              `${UNKNOWN_INTENT_ERROR_PREFIX}("${fresh.pdfx4OutputIntent}")가 저장되어 있습니다. 다시 선택해 주세요.`,
            );
          }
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
            pdfStandard: fresh.pdfStandard,
            pdfx4OutputIntent:
              isPdfx && typeof fresh.pdfx4OutputIntent === 'string'
                ? fresh.pdfStandard === 'PDFX1A'
                  ? isPdfx1aOutputIntentPresetId(fresh.pdfx4OutputIntent)
                    ? fresh.pdfx4OutputIntent
                    : null
                  : isPdfOutputIntentPresetId(fresh.pdfx4OutputIntent)
                    ? fresh.pdfx4OutputIntent
                    : null
                : null,
            spotColorPolicy: isPdfx ? fresh.spotColorPolicy : 'convert-to-process',
            pdfx1aVersion:
              fresh.pdfStandard === 'PDFX1A' && isDtpPdfx1aVersion(fresh.pdfx1aVersion)
                ? fresh.pdfx1aVersion
                : DTP_DEFAULT_PDFX1A_VERSION,
            pdfx1aFlattenDpi:
              fresh.pdfStandard === 'PDFX1A' &&
              fresh.pdfx1aFlattenDpi !== null &&
              fresh.pdfx1aFlattenDpi !== undefined
                ? String(fresh.pdfx1aFlattenDpi)
                : '',
            pdfx1aFlattenQuality:
              fresh.pdfStandard === 'PDFX1A' &&
              fresh.pdfx1aFlattenQuality !== null &&
              fresh.pdfx1aFlattenQuality !== undefined
                ? String(fresh.pdfx1aFlattenQuality)
                : '',
          });
        } catch (err) {
          if (cancelled) return;
          setLoadFailed(true);
          setError(formatErrorMessage(err));
        } finally {
          if (!cancelled) setLoading(false);
        }
      })();
    } else {
      setLoading(false);
    }
    return () => {
      cancelled = true;
    };
  }, [open, presetUid]);

  const handleSubmit = React.useCallback(
    async (event: React.FormEvent): Promise<void> => {
      event.preventDefault();
      if (loadFailed) return;
      const built = buildOutputPresetPayload(form);
      if (!built.ok) {
        setInvalidFields(new Set(built.invalidFields));
        setFieldErrors(built.fieldErrors);
        setError(built.message);
        return;
      }
      setInvalidFields(new Set());
      setFieldErrors({});
      setError(null);
      setSubmitting(true);
      try {
        await onSubmit(built.payload, isEdit, preset?.uid);
        onOpenChange(false);
        onSaved();
      } catch (err) {
        setError(formatErrorMessage(err));
      } finally {
        setSubmitting(false);
      }
    },
    [form, isEdit, loadFailed, preset, onOpenChange, onSaved, onSubmit],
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
      setError(formatErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  }, [preset, onDelete, onOpenChange, onSaved]);

  const isPdfxUnavailable = !form.enablePressPdf || form.enableTiff;
  const isPdfxStandard = form.pdfStandard === 'PDFX4' || form.pdfStandard === 'PDFX1A';
  // Allow resetting a corrupt persisted PDF/X row back to NONE even when enablePressPdf is off or enableTiff is on.
  const isPdfStandardDisabled = isPdfxUnavailable && !isPdfxStandard;
  const isPdfxFieldDisabled = isPdfxUnavailable || !isPdfxStandard;
  const intentOptions =
    form.pdfStandard === 'PDFX1A'
      ? PDF_X1A_OUTPUT_INTENT_PRESET_OPTIONS
      : PDF_OUTPUT_INTENT_PRESET_OPTIONS;

  const handleTargetChange = React.useCallback(
    (fieldKey: 'pdfTarget' | 'pressPdfTarget' | 'tiffTarget', patch: Partial<TargetForm>): void => {
      const clearTargetErrors = (keys: string[], isTypeChange: boolean): string[] =>
        isTypeChange
          ? keys.filter((item) => item === fieldKey || item.startsWith(`${fieldKey}.`))
          : Object.keys(patch).map((k) => `${fieldKey}.${k}`);
      const isTypeChange = 'type' in patch;
      setInvalidFields((prev) => {
        const next = new Set(prev);
        for (const key of clearTargetErrors([...prev], isTypeChange)) next.delete(key);
        return next;
      });
      setFieldErrors((prev) => {
        const toDelete = clearTargetErrors(Object.keys(prev), isTypeChange);
        if (toDelete.length === 0) return prev;
        const next = { ...prev };
        for (const key of toDelete) delete next[key];
        return next;
      });
      setForm((prev) => ({
        ...prev,
        [fieldKey]: { ...prev[fieldKey], ...patch, enabled: true },
      }));
    },
    [],
  );

  const nameErrors = fieldErrors['name'];
  const pdfStandardErrors = fieldErrors['pdfStandard'];
  const intentErrors = fieldErrors['pdfx4OutputIntent'];
  const pdfx1aVersionErrors = fieldErrors['pdfx1aVersion'];
  const flattenDpiErrors = fieldErrors['pdfx1aFlattenDpi'];
  const flattenQualityErrors = fieldErrors['pdfx1aFlattenQuality'];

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
        <DialogContent className="sm:max-w-2xl" disablePointerDismissal showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>{isEdit ? '출력 프리셋 수정' : '출력 프리셋 추가'}</DialogTitle>
            <DialogDescription>
              PDF·인쇄 PDF·TIFF 출력 옵션과 전송 대상을 설정합니다.
            </DialogDescription>
          </DialogHeader>
          {unknownIntentWarning && (
            <Alert variant="warning">
              <AlertDescription>{unknownIntentWarning}</AlertDescription>
            </Alert>
          )}
          {error && (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          {loading ? (
            <div className="flex items-center justify-center py-8 text-muted-foreground">
              불러오는 중...
            </div>
          ) : (
            <form id="output-preset-form" noValidate onSubmit={handleSubmit} className="flex flex-col gap-4 py-2 max-h-[70vh] overflow-y-auto">
              <fieldset disabled={submitting || loadFailed} className="contents">
              <div className="grid gap-2">
                <Label htmlFor="preset-name">
                  프리셋명 <span className="text-destructive">*</span>
                </Label>
                <Input
                  id="preset-name"
                  value={form.name}
                  aria-invalid={invalidFields.has('name') || undefined}
                  aria-describedby={nameErrors !== undefined && nameErrors.length > 0 ? 'preset-name-error' : undefined}
                  onChange={(event) => {
                    setForm((prev) => ({ ...prev, name: event.target.value }));
                    if (invalidFields.has('name')) {
                      setInvalidFields((prev) => {
                        const next = new Set(prev);
                        next.delete('name');
                        return next;
                      });
                    }
                    if (fieldErrors['name'] !== undefined) {
                      setFieldErrors((prev) => {
                        const next = { ...prev };
                        delete next['name'];
                        return next;
                      });
                    }
                  }}
                />
                {renderFieldError('preset-name-error', nameErrors)}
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
                    onCheckedChange={(checked) => {
                      const val = checked === true;
                      if (!val) setUnknownIntentWarning(null);
                      setInvalidFields((prev) => {
                        const next = new Set(prev);
                        next.delete('enablePressPdf');
                        next.delete('enableTiff');
                        if (!val) {
                          next.delete('pdfStandard');
                          next.delete('pdfx4OutputIntent');
                          next.delete('spotColorPolicy');
                          next.delete('pdfx1aVersion');
                          next.delete('pdfx1aFlattenDpi');
                          next.delete('pdfx1aFlattenQuality');
                        }
                        return next;
                      });
                      setFieldErrors((prev) => {
                        const hasOwnError = prev['enablePressPdf'] !== undefined || prev['enableTiff'] !== undefined;
                        const hasPdfxError = !val && (
                          prev['pdfStandard'] !== undefined
                          || prev['pdfx4OutputIntent'] !== undefined
                          || prev['spotColorPolicy'] !== undefined
                          || prev['pdfx1aVersion'] !== undefined
                          || prev['pdfx1aFlattenDpi'] !== undefined
                          || prev['pdfx1aFlattenQuality'] !== undefined
                        );
                        if (!hasOwnError && !hasPdfxError) return prev;
                        const copy = { ...prev };
                        delete copy['enablePressPdf'];
                        delete copy['enableTiff'];
                        if (!val) {
                          delete copy['pdfStandard'];
                          delete copy['pdfx4OutputIntent'];
                          delete copy['spotColorPolicy'];
                          delete copy['pdfx1aVersion'];
                          delete copy['pdfx1aFlattenDpi'];
                          delete copy['pdfx1aFlattenQuality'];
                        }
                        return copy;
                      });
                      setForm((prev) => ({
                        ...prev,
                        enablePressPdf: val,
                        ...(val
                          ? { enableTiff: false }
                          : {
                              pdfStandard: 'NONE',
                              pdfx4OutputIntent: null,
                              spotColorPolicy: 'convert-to-process',
                              pdfx1aVersion: DTP_DEFAULT_PDFX1A_VERSION,
                              pdfx1aFlattenDpi: '',
                              pdfx1aFlattenQuality: '',
                            }),
                      }));
                    }}
                  />
                  <Label htmlFor="preset-enablePressPdf">인쇄 PDF</Label>
                </div>
                <div className="flex items-center gap-2">
                  <Checkbox
                    id="preset-enableTiff"
                    checked={form.enableTiff}
                    onCheckedChange={(checked) => {
                      const val = checked === true;
                      if (val) setUnknownIntentWarning(null);
                      setInvalidFields((prev) => {
                        const next = new Set(prev);
                        next.delete('enableTiff');
                        if (val) {
                          next.delete('enablePressPdf');
                          next.delete('pdfStandard');
                          next.delete('pdfx4OutputIntent');
                          next.delete('spotColorPolicy');
                          next.delete('pdfx1aVersion');
                          next.delete('pdfx1aFlattenDpi');
                          next.delete('pdfx1aFlattenQuality');
                        }
                        return next;
                      });
                      setFieldErrors((prev) => {
                        const hasOwnError = prev['enablePressPdf'] !== undefined || prev['enableTiff'] !== undefined;
                        const hasPdfxError = val && (
                          prev['pdfStandard'] !== undefined
                          || prev['pdfx4OutputIntent'] !== undefined
                          || prev['spotColorPolicy'] !== undefined
                          || prev['pdfx1aVersion'] !== undefined
                          || prev['pdfx1aFlattenDpi'] !== undefined
                          || prev['pdfx1aFlattenQuality'] !== undefined
                        );
                        if (!hasOwnError && !hasPdfxError) return prev;
                        const copy = { ...prev };
                        delete copy['enablePressPdf'];
                        delete copy['enableTiff'];
                        if (val) {
                          delete copy['pdfStandard'];
                          delete copy['pdfx4OutputIntent'];
                          delete copy['spotColorPolicy'];
                          delete copy['pdfx1aVersion'];
                          delete copy['pdfx1aFlattenDpi'];
                          delete copy['pdfx1aFlattenQuality'];
                        }
                        return copy;
                      });
                      setForm((prev) => ({
                        ...prev,
                        enableTiff: val,
                        ...(val
                          ? {
                              enablePressPdf: false,
                              pdfStandard: 'NONE',
                              pdfx4OutputIntent: null,
                              spotColorPolicy: 'convert-to-process',
                              pdfx1aVersion: DTP_DEFAULT_PDFX1A_VERSION,
                              pdfx1aFlattenDpi: '',
                              pdfx1aFlattenQuality: '',
                            }
                          : {}),
                      }));
                    }}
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
              <div className="grid grid-cols-3 gap-3">
                <div className="grid gap-2">
                  <Label htmlFor="preset-pdfStandard">PDF 표준</Label>
                  <Select
                    value={form.pdfStandard}
                    items={PDF_STANDARD_OPTIONS}
                    disabled={isPdfStandardDisabled}
                    onValueChange={(val) => {
                      if (!isPdfStandard(val)) return;
                      if (val === 'NONE') setUnknownIntentWarning(null);
                      const resetIntentForX1a =
                        val === 'PDFX1A' &&
                        form.pdfx4OutputIntent !== null &&
                        !isPdfx1aOutputIntentPresetId(form.pdfx4OutputIntent);
                      setInvalidFields((prev) => {
                        const next = new Set(prev);
                        next.delete('pdfStandard');
                        if (val === 'NONE' || resetIntentForX1a) {
                          next.delete('pdfx4OutputIntent');
                        }
                        if (val === 'NONE') {
                          next.delete('spotColorPolicy');
                        }
                        if (val !== 'PDFX1A') {
                          next.delete('pdfx1aVersion');
                          next.delete('pdfx1aFlattenDpi');
                          next.delete('pdfx1aFlattenQuality');
                        }
                        return next;
                      });
                      setFieldErrors((prev) => {
                        const clearPdfx = val === 'NONE' && (
                          prev['pdfx4OutputIntent'] !== undefined
                          || prev['spotColorPolicy'] !== undefined
                        );
                        const clearIntent = resetIntentForX1a && prev['pdfx4OutputIntent'] !== undefined;
                        const clearFlatten = val !== 'PDFX1A' && (
                          prev['pdfx1aVersion'] !== undefined
                          || prev['pdfx1aFlattenDpi'] !== undefined
                          || prev['pdfx1aFlattenQuality'] !== undefined
                        );
                        if (prev['pdfStandard'] === undefined && !clearPdfx && !clearIntent && !clearFlatten) {
                          return prev;
                        }
                        const copy = { ...prev };
                        delete copy['pdfStandard'];
                        if (val === 'NONE' || resetIntentForX1a) {
                          delete copy['pdfx4OutputIntent'];
                        }
                        if (val === 'NONE') {
                          delete copy['spotColorPolicy'];
                        }
                        if (val !== 'PDFX1A') {
                          delete copy['pdfx1aVersion'];
                          delete copy['pdfx1aFlattenDpi'];
                          delete copy['pdfx1aFlattenQuality'];
                        }
                        return copy;
                      });
                      setForm((prev) => ({
                        ...prev,
                        pdfStandard: val,
                        ...(val === 'NONE'
                          ? {
                              pdfx4OutputIntent: null,
                              spotColorPolicy: 'convert-to-process',
                            }
                          : {}),
                        ...(resetIntentForX1a ? { pdfx4OutputIntent: null } : {}),
                        ...(val !== 'PDFX1A'
                          ? {
                              pdfx1aVersion: DTP_DEFAULT_PDFX1A_VERSION,
                              pdfx1aFlattenDpi: '',
                              pdfx1aFlattenQuality: '',
                            }
                          : {}),
                      }));
                    }}
                  >
                    <SelectTrigger
                      id="preset-pdfStandard"
                      className="w-full"
                      disabled={isPdfStandardDisabled}
                      aria-invalid={invalidFields.has('pdfStandard') || undefined}
                      aria-describedby={pdfStandardErrors !== undefined && pdfStandardErrors.length > 0 ? 'preset-pdfStandard-error' : undefined}
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {PDF_STANDARD_OPTIONS.map((item) => (
                        <SelectItem
                          key={item.value}
                          value={item.value}
                          disabled={isPdfxUnavailable && (item.value === 'PDFX4' || item.value === 'PDFX1A')}
                        >
                          {item.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {renderFieldError('preset-pdfStandard-error', pdfStandardErrors)}
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="preset-pdfx4OutputIntent">ICC 프로파일</Label>
                  <Select
                    value={form.pdfx4OutputIntent}
                    items={intentOptions}
                    disabled={isPdfxFieldDisabled}
                    onValueChange={(val) => {
                      const next =
                        val !== null &&
                        (form.pdfStandard === 'PDFX1A'
                          ? isPdfx1aOutputIntentPresetId(val)
                          : isPdfOutputIntentPresetId(val))
                          ? val
                          : null;
                      if (next !== null) setUnknownIntentWarning(null);
                      setInvalidFields((prev) => {
                        const copy = new Set(prev);
                        copy.delete('pdfx4OutputIntent');
                        return copy;
                      });
                      setFieldErrors((prev) => {
                        if (prev['pdfx4OutputIntent'] === undefined) return prev;
                        const copy = { ...prev };
                        delete copy['pdfx4OutputIntent'];
                        return copy;
                      });
                      setForm((prev) => ({ ...prev, pdfx4OutputIntent: next }));
                    }}
                  >
                    <SelectTrigger
                      id="preset-pdfx4OutputIntent"
                      className="w-full"
                      disabled={isPdfxFieldDisabled}
                      aria-invalid={invalidFields.has('pdfx4OutputIntent') || undefined}
                      aria-describedby={intentErrors !== undefined && intentErrors.length > 0 ? 'preset-pdfx4OutputIntent-error' : undefined}
                    >
                      <SelectValue placeholder="ICC 프로파일을 선택하세요" />
                    </SelectTrigger>
                    <SelectContent>
                      {intentOptions.map((item) => (
                        <SelectItem key={item.value} value={item.value}>
                          {item.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {renderFieldError('preset-pdfx4OutputIntent-error', intentErrors)}
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="preset-spotColorPolicy">특별색 정책</Label>
                  <Select
                    value={form.spotColorPolicy}
                    items={SPOT_COLOR_POLICY_OPTIONS}
                    disabled={isPdfxFieldDisabled}
                    onValueChange={(val) => {
                      if (!isSpotColorPolicy(val)) return;
                      setInvalidFields((prev) => {
                        const next = new Set(prev);
                        next.delete('spotColorPolicy');
                        return next;
                      });
                      setFieldErrors((prev) => {
                        if (prev['spotColorPolicy'] === undefined) return prev;
                        const copy = { ...prev };
                        delete copy['spotColorPolicy'];
                        return copy;
                      });
                      setForm((prev) => ({ ...prev, spotColorPolicy: val }));
                    }}
                  >
                    <SelectTrigger
                      id="preset-spotColorPolicy"
                      className="w-full"
                      disabled={isPdfxFieldDisabled}
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {SPOT_COLOR_POLICY_OPTIONS.map((item) => (
                        <SelectItem key={item.value} value={item.value}>
                          {item.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
              {form.pdfStandard === 'PDFX1A' && (
                <div className="grid gap-3">
                  <div className="grid gap-2">
                    <Label htmlFor="preset-pdfx1aVersion">PDF/X-1a 버전</Label>
                    <Select
                      value={form.pdfx1aVersion}
                      items={DTP_PDFX1A_VERSION_OPTIONS}
                      onValueChange={(val) => {
                        if (!isDtpPdfx1aVersion(val)) return;
                        setForm((prev) => ({ ...prev, pdfx1aVersion: val }));
                        if (invalidFields.has('pdfx1aVersion')) {
                          setInvalidFields((prev) => {
                            const next = new Set(prev);
                            next.delete('pdfx1aVersion');
                            return next;
                          });
                        }
                        if (fieldErrors['pdfx1aVersion'] !== undefined) {
                          setFieldErrors((prev) => {
                            const next = { ...prev };
                            delete next['pdfx1aVersion'];
                            return next;
                          });
                        }
                      }}
                    >
                      <SelectTrigger
                        id="preset-pdfx1aVersion"
                        className="w-full"
                        aria-invalid={invalidFields.has('pdfx1aVersion') || undefined}
                        aria-describedby={
                          pdfx1aVersionErrors !== undefined && pdfx1aVersionErrors.length > 0
                            ? 'preset-pdfx1aVersion-error'
                            : undefined
                        }
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {DTP_PDFX1A_VERSION_OPTIONS.map((item) => (
                          <SelectItem key={item.value} value={item.value}>
                            {item.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    {renderFieldError('preset-pdfx1aVersion-error', pdfx1aVersionErrors)}
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div className="grid gap-2">
                      <Label htmlFor="preset-pdfx1aFlattenDpi">평탄화 해상도(DPI)</Label>
                      <Input
                        id="preset-pdfx1aFlattenDpi"
                        type="number"
                        min={PDFX1A_MIN_FLATTEN_DPI}
                        max={PDFX1A_MAX_FLATTEN_DPI}
                        step={1}
                        placeholder={String(PDFX1A_DEFAULT_FLATTEN_DPI)}
                        value={form.pdfx1aFlattenDpi}
                        aria-invalid={invalidFields.has('pdfx1aFlattenDpi') || undefined}
                        aria-describedby={flattenDpiErrors !== undefined && flattenDpiErrors.length > 0 ? 'preset-pdfx1aFlattenDpi-error' : undefined}
                        onChange={(event) => {
                          setForm((prev) => ({ ...prev, pdfx1aFlattenDpi: event.target.value }));
                          if (invalidFields.has('pdfx1aFlattenDpi')) {
                            setInvalidFields((prev) => {
                              const next = new Set(prev);
                              next.delete('pdfx1aFlattenDpi');
                              return next;
                            });
                          }
                          if (fieldErrors['pdfx1aFlattenDpi'] !== undefined) {
                            setFieldErrors((prev) => {
                              const next = { ...prev };
                              delete next['pdfx1aFlattenDpi'];
                              return next;
                            });
                          }
                        }}
                      />
                      {renderFieldError('preset-pdfx1aFlattenDpi-error', flattenDpiErrors)}
                      <p className="text-xs text-muted-foreground">
                        비워 두면 기본값 {PDFX1A_DEFAULT_FLATTEN_DPI}을 사용합니다. {PDFX1A_MIN_FLATTEN_DPI}~{PDFX1A_MAX_FLATTEN_DPI}
                      </p>
                    </div>
                    <div className="grid gap-2">
                      <Label htmlFor="preset-pdfx1aFlattenQuality">평탄화 품질(%)</Label>
                      <Input
                        id="preset-pdfx1aFlattenQuality"
                        type="number"
                        min={PDFX1A_MIN_FLATTEN_QUALITY}
                        max={PDFX1A_MAX_FLATTEN_QUALITY}
                        step={1}
                        placeholder={String(PDFX1A_DEFAULT_FLATTEN_QUALITY)}
                        value={form.pdfx1aFlattenQuality}
                        aria-invalid={invalidFields.has('pdfx1aFlattenQuality') || undefined}
                        aria-describedby={flattenQualityErrors !== undefined && flattenQualityErrors.length > 0 ? 'preset-pdfx1aFlattenQuality-error' : undefined}
                        onChange={(event) => {
                          setForm((prev) => ({ ...prev, pdfx1aFlattenQuality: event.target.value }));
                          if (invalidFields.has('pdfx1aFlattenQuality')) {
                            setInvalidFields((prev) => {
                              const next = new Set(prev);
                              next.delete('pdfx1aFlattenQuality');
                              return next;
                            });
                          }
                          if (fieldErrors['pdfx1aFlattenQuality'] !== undefined) {
                            setFieldErrors((prev) => {
                              const next = { ...prev };
                              delete next['pdfx1aFlattenQuality'];
                              return next;
                            });
                          }
                        }}
                      />
                      {renderFieldError('preset-pdfx1aFlattenQuality-error', flattenQualityErrors)}
                      <p className="text-xs text-muted-foreground">
                        {PDFX1A_DEFAULT_FLATTEN_QUALITY}이 벡터를 최대한 보존합니다. {PDFX1A_MIN_FLATTEN_QUALITY}~{PDFX1A_MAX_FLATTEN_QUALITY}
                      </p>
                    </div>
                  </div>
                </div>
              )}
              {form.enablePdf && (
                <TargetFields
                  idPrefix="preset-pdf"
                  fieldKey="pdfTarget"
                  label="PDF 대상"
                  form={form.pdfTarget}
                  invalidFields={invalidFields}
                  fieldErrors={fieldErrors}
                  onChange={(patch) => handleTargetChange('pdfTarget', patch)}
                />
              )}
              {form.enablePressPdf && (
                <TargetFields
                  idPrefix="preset-press"
                  fieldKey="pressPdfTarget"
                  label="인쇄 PDF 대상"
                  form={form.pressPdfTarget}
                  invalidFields={invalidFields}
                  fieldErrors={fieldErrors}
                  onChange={(patch) => handleTargetChange('pressPdfTarget', patch)}
                />
              )}
              {form.enableTiff && (
                <TargetFields
                  idPrefix="preset-tiff"
                  fieldKey="tiffTarget"
                  label="TIFF 대상"
                  form={form.tiffTarget}
                  invalidFields={invalidFields}
                  fieldErrors={fieldErrors}
                  onChange={(patch) => handleTargetChange('tiffTarget', patch)}
                />
              )}
              </fieldset>
            </form>
          )}
          <DialogFooter>
            {isEdit && (
              <Button
                type="button"
                variant="destructive"
                onClick={() => setDeleteAlertOpen(true)}
                disabled={submitting || loading || loadFailed}
                className="mr-auto"
              >
                삭제
              </Button>
            )}
            <DialogClose render={<Button variant="outline" disabled={submitting} />}>취소</DialogClose>
            <Button type="submit" form="output-preset-form" disabled={submitting || loading || loadFailed}>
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
              <AlertDialogCancel disabled={submitting}>취소</AlertDialogCancel>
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
};
