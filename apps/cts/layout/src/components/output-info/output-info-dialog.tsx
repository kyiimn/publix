import * as React from 'react';
import {
  createOutputInfoSchema,
  type CreateOutputInfoRequest,
  type OutputInfoResponse,
  type OutputTarget,
} from '@publix/cts-dto';
import {
  DEFAULT_FTP_PORT,
  OUTPUT_TARGET_TYPE_OPTIONS,
  PDFX1A_DEFAULT_FLATTEN_DPI,
  PDFX1A_DEFAULT_FLATTEN_QUALITY,
  PDFX1A_MAX_FLATTEN_DPI,
  PDFX1A_MAX_FLATTEN_QUALITY,
  PDFX1A_MIN_FLATTEN_DPI,
  PDFX1A_MIN_FLATTEN_QUALITY,
  PDF_OUTPUT_INTENT_PRESET_OPTIONS,
  PDF_STANDARD_OPTIONS,
  PDF_X1A_OUTPUT_INTENT_PRESET_OPTIONS,
  SPOT_COLOR_POLICY_OPTIONS,
  formatErrorMessage,
  isOutputTargetType,
  isPdfOutputIntentPresetId,
  isPdfStandard,
  isPdfx1aOutputIntentPresetId,
  isSpotColorPolicy,
  type PdfOutputIntentPresetId,
  type SpotColorPolicySetting,
} from '@publix/dto';
import {
  Alert,
  AlertDescription,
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
  type: 'LOCAL',
  filename: '',
  ftp_port: DEFAULT_FTP_PORT,
};

export type OutputInfoForm = Omit<
  CreateOutputInfoRequest,
  'pdfx1aFlattenDpi' | 'pdfx1aFlattenQuality'
> & {
  pdfx1aFlattenDpi: string;
  pdfx1aFlattenQuality: string;
};

const EMPTY_FORM: OutputInfoForm = {
  name: '',
  enablePdf: false,
  enablePressPdf: false,
  enableTiff: false,
  enableCropMarks: false,
  enableBleedMarks: false,
  pdfTarget: null,
  pressPdfTarget: null,
  tiffTarget: null,
  pdfStandard: 'NONE',
  pdfx4OutputIntent: null,
  spotColorPolicy: 'convert-to-process',
  pdfx1aFlattenDpi: '',
  pdfx1aFlattenQuality: '',
};

const UNKNOWN_INTENT_ERROR_PREFIX = '알 수 없는 ICC 프로파일';

/**
 * Parses a raw flatten field input as a non-negative integer, `null` when
 * blank (meaning "use the default"), or `Number.NaN` when invalid.
 *
 * @param raw - Raw text from the flatten input field.
 * @returns Parsed integer, `null`, or `Number.NaN`.
 * @throws This function does not throw.
 */
export const parseFlattenInt = (raw: string): number | null => {
  const trimmed = raw.trim();
  if (trimmed === '') return null;
  return /^\d+$/.test(trimmed) ? Number(trimmed) : Number.NaN;
};

/**
 * Trims string fields of an output target before schema validation/submission.
 *
 * @param target - Optional target object (or `null` / `undefined`).
 * @returns Trimmed target preserving `null` / `undefined`.
 * @throws This function does not throw.
 */
const trimTargetFields = (
  target: OutputTarget | null | undefined,
): OutputTarget | null | undefined => {
  if (target === null || target === undefined) return target;
  const trimmedHost = typeof target.ftp_host === 'string' ? target.ftp_host.trim() : undefined;
  const trimmedUser = typeof target.ftp_user === 'string' ? target.ftp_user.trim() : undefined;
  const filename = typeof target.filename === 'string' ? target.filename.trim() : '';
  return {
    type: target.type,
    filename,
    ftp_port: target.type === 'LOCAL' ? DEFAULT_FTP_PORT : target.ftp_port,
    ...(trimmedHost !== undefined && trimmedHost !== '' && { ftp_host: trimmedHost }),
    ...(trimmedUser !== undefined && trimmedUser !== '' && { ftp_user: trimmedUser }),
    ...(typeof target.ftp_passwd === 'string' && target.ftp_passwd !== '' && { ftp_passwd: target.ftp_passwd }),
  };
};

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

type TargetSectionProps = {
  idPrefix: string;
  label: string;
  target: OutputTarget | null | undefined;
  onTargetChange: (target: OutputTarget | null) => void;
  errors?: string[] | undefined;
};

/**
 * Renders a target configuration section (type, filename, FTP fields).
 *
 * @param props - {@link TargetSectionProps}
 * @returns The rendered target section.
 * @throws This component does not throw.
 */
const TargetSection = ({
  idPrefix,
  label,
  target,
  onTargetChange,
  errors,
}: TargetSectionProps): React.ReactElement => {
  const current = target ?? EMPTY_TARGET;
  const isFtp = current.type === 'FTP';
  const [portText, setPortText] = React.useState<string>(String(current.ftp_port));

  React.useEffect(() => {
    if (!Number.isNaN(current.ftp_port)) {
      setPortText(String(current.ftp_port));
    }
  }, [current.ftp_port]);

  const update = React.useCallback(
    (patch: Partial<OutputTarget>) => {
      onTargetChange({ ...current, ...patch });
    },
    [current, onTargetChange],
  );

  const updateOptionalString = React.useCallback(
    (key: 'ftp_host' | 'ftp_user' | 'ftp_passwd', rawValue: string) => {
      if (rawValue === '') {
        const { [key]: _removed, ...rest } = current;
        onTargetChange(rest);
        return;
      }
      onTargetChange({ ...current, [key]: rawValue });
    },
    [current, onTargetChange],
  );

  const hasErrors = errors !== undefined && errors.length > 0;
  const errorId = `${idPrefix}-target-error`;
  const hasFilenameError = errors?.some((msg) => msg.startsWith('filename:')) ?? false;
  const hasFtpHostError = errors?.some((msg) => msg.startsWith('ftp_host:')) ?? false;
  const hasPortError = errors?.some((msg) => msg.startsWith('ftp_port:')) ?? false;
  const hasFtpUserError = errors?.some((msg) => msg.startsWith('ftp_user:')) ?? false;
  const hasFtpPasswdError = errors?.some((msg) => msg.startsWith('ftp_passwd:')) ?? false;

  return (
    <fieldset className="space-y-3 rounded-sm border p-3">
      <legend className="px-1 font-medium">{label} 설정</legend>
      <div className="grid gap-2">
        <Label htmlFor={`${idPrefix}-type`}>전송 유형</Label>
        <Select
          value={current.type}
          items={OUTPUT_TARGET_TYPE_OPTIONS}
          onValueChange={(val) => {
            if (!isOutputTargetType(val)) return;
            if (val !== current.type && Number.isNaN(current.ftp_port)) {
              setPortText(String(DEFAULT_FTP_PORT));
              update({ type: val, ftp_port: DEFAULT_FTP_PORT });
              return;
            }
            update({ type: val });
          }}
        >
          <SelectTrigger id={`${idPrefix}-type`} className="w-full">
            <SelectValue />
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
        <Label htmlFor={`${idPrefix}-filename`}>파일명 규칙 (확장자 제외) <span className="text-destructive">*</span></Label>
        <Input
          id={`${idPrefix}-filename`}
          value={typeof current.filename === 'string' ? current.filename : ''}
          aria-invalid={hasFilenameError || undefined}
          aria-describedby={hasFilenameError && hasErrors ? errorId : undefined}
          onChange={(e) => update({ filename: e.target.value })}
          placeholder="%M_%YYYY%MM%DD_%P"
        />
      </div>
      {isFtp && (
        <>
          <div className="grid grid-cols-3 gap-2">
            <div className="col-span-2 grid gap-2">
              <Label htmlFor={`${idPrefix}-ftp_host`}>FTP 호스트</Label>
              <Input
                id={`${idPrefix}-ftp_host`}
                value={current.ftp_host ?? ''}
                aria-invalid={hasFtpHostError || undefined}
                aria-describedby={hasFtpHostError && hasErrors ? errorId : undefined}
                onChange={(e) => updateOptionalString('ftp_host', e.target.value)}
                placeholder="ftp.server.com"
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor={`${idPrefix}-ftp_port`}>포트</Label>
              <Input
                id={`${idPrefix}-ftp_port`}
                type="number"
                min={1}
                max={65535}
                step={1}
                value={portText}
                aria-invalid={hasPortError || undefined}
                aria-describedby={hasPortError && hasErrors ? errorId : undefined}
                onChange={(e) => {
                  const raw = e.target.value;
                  setPortText(raw);
                  if (/^\d+$/.test(raw.trim())) {
                    update({ ftp_port: Number(raw.trim()) });
                  } else {
                    update({ ftp_port: Number.NaN });
                  }
                }}
                placeholder={String(DEFAULT_FTP_PORT)}
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div className="grid gap-2">
              <Label htmlFor={`${idPrefix}-ftp_user`}>FTP 사용자</Label>
              <Input
                id={`${idPrefix}-ftp_user`}
                value={current.ftp_user ?? ''}
                aria-invalid={hasFtpUserError || undefined}
                aria-describedby={hasFtpUserError && hasErrors ? errorId : undefined}
                onChange={(e) => updateOptionalString('ftp_user', e.target.value)}
                placeholder="user"
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor={`${idPrefix}-ftp_passwd`}>FTP 비밀번호</Label>
              <Input
                id={`${idPrefix}-ftp_passwd`}
                type="password"
                autoComplete="new-password"
                value={current.ftp_passwd ?? ''}
                aria-invalid={hasFtpPasswdError || undefined}
                aria-describedby={hasFtpPasswdError && hasErrors ? errorId : undefined}
                onChange={(e) => updateOptionalString('ftp_passwd', e.target.value)}
                placeholder="••••••"
              />
            </div>
          </div>
        </>
      )}
      {hasErrors && (
        <p id={errorId} className="text-sm text-destructive">{errors.join(', ')}</p>
      )}
    </fieldset>
  );
};

type OutputInfoDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
  outputInfo?: OutputInfoResponse | undefined;
  onLoadData: (uid: string) => Promise<OutputInfoResponse>;
  onSubmit: (data: CreateOutputInfoRequest, isEdit: boolean, uid?: string) => Promise<void>;
  onDelete: (uid: string) => Promise<void>;
};

/**
 * Dialog for creating and editing output info (transmission targets).
 * companyUid is auto-determined from the authenticated user's JWT.
 *
 * @param props - {@link OutputInfoDialogProps}
 * @returns The rendered dialog component.
 * @throws This component does not throw; errors are rendered inline.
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
export const OutputInfoDialog = ({
  open,
  onOpenChange,
  onSaved,
  outputInfo,
  onLoadData,
  onSubmit,
  onDelete,
}: OutputInfoDialogProps): React.ReactElement => {
  const isEdit = outputInfo !== undefined;
  const outputInfoUid = outputInfo?.uid;
  const onLoadDataRef = React.useRef(onLoadData);
  React.useEffect(() => {
    onLoadDataRef.current = onLoadData;
  }, [onLoadData]);

  const [form, setForm] = React.useState<OutputInfoForm>(EMPTY_FORM);
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string[]>>({});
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
    setFieldErrors({});
    setUnknownIntentWarning(null);
    setError(null);
    setSubmitting(false);
    setLoadFailed(false);
    setForm(EMPTY_FORM);
    if (outputInfoUid !== undefined) {
      setLoading(true);
      void (async () => {
        try {
          const fresh = await onLoadDataRef.current(outputInfoUid);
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
            pdfTarget: fresh.pdfTarget,
            pressPdfTarget: fresh.pressPdfTarget,
            tiffTarget: fresh.tiffTarget,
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
            spotColorPolicy: isPdfx ? (fresh.spotColorPolicy ?? 'convert-to-process') : 'convert-to-process',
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
  }, [open, outputInfoUid]);

  const handleSubmit = React.useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      if (loadFailed) return;
      const pdfTarget = trimTargetFields(form.pdfTarget);
      const pressPdfTarget = trimTargetFields(form.pressPdfTarget);
      const tiffTarget = trimTargetFields(form.tiffTarget);
      const candidate: CreateOutputInfoRequest = {
        ...form,
        name: form.name.trim(),
        ...(pdfTarget !== undefined && { pdfTarget }),
        ...(pressPdfTarget !== undefined && { pressPdfTarget }),
        ...(tiffTarget !== undefined && { tiffTarget }),
        pdfx1aFlattenDpi:
          form.pdfStandard === 'PDFX1A' ? parseFlattenInt(form.pdfx1aFlattenDpi) : null,
        pdfx1aFlattenQuality:
          form.pdfStandard === 'PDFX1A' ? parseFlattenInt(form.pdfx1aFlattenQuality) : null,
      };
      const result = createOutputInfoSchema.safeParse(candidate);
      if (!result.success) {
        const nextFieldErrors: Record<string, string[]> = {};
        const formMessages: string[] = [];
        for (const issue of result.error.issues) {
          if (issue.path.length === 0) {
            formMessages.push(issue.message);
            continue;
          }
          const topKey = String(issue.path[0]);
          const subPath = issue.path.length > 1 ? `${issue.path.slice(1).join('.')}: ` : '';
          const message = `${subPath}${issue.message}`;
          const existing = nextFieldErrors[topKey] ?? [];
          nextFieldErrors[topKey] = [...existing, message];
        }
        setFieldErrors(nextFieldErrors);
        const targetMeta: Array<{
          key: 'pdfTarget' | 'pressPdfTarget' | 'tiffTarget';
          label: string;
          enabled: boolean;
        }> = [
          { key: 'pdfTarget', label: 'PDF', enabled: form.enablePdf },
          { key: 'pressPdfTarget', label: '인쇄용 PDF', enabled: form.enablePressPdf },
          { key: 'tiffTarget', label: 'TIFF', enabled: form.enableTiff },
        ];
        const disabledTargetDetails = targetMeta
          .filter((item) => !item.enabled && (nextFieldErrors[item.key]?.length ?? 0) > 0)
          .map((item) => `${item.label}: ${(nextFieldErrors[item.key] ?? []).join(', ')}`);
        const hasTargetErrors = targetMeta.some(
          (item) => (nextFieldErrors[item.key]?.length ?? 0) > 0,
        );
        const enableTiffErrors = nextFieldErrors.enableTiff ?? [];
        if (formMessages.length > 0 || enableTiffErrors.length > 0) {
          setError([...formMessages, ...enableTiffErrors].join(', '));
        } else if (disabledTargetDetails.length > 0) {
          setError(
            `비활성화된 전송 대상 설정에 오류가 있습니다 (${disabledTargetDetails.join(' / ')}). 해당 항목을 활성화해 수정하세요.`,
          );
        } else if (hasTargetErrors) {
          setError('전송 대상 설정에 오류가 있습니다. 입력 값을 확인해 주세요.');
        } else {
          setError(null);
        }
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
        setError(formatErrorMessage(err));
      } finally {
        setSubmitting(false);
      }
    },
    [form, isEdit, loadFailed, outputInfo, onSaved, onOpenChange, onSubmit],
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
      setError(formatErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  }, [outputInfo, onOpenChange, onSaved, onDelete]);

  const isPdfxUnavailable = !form.enablePressPdf || form.enableTiff;
  // Allow resetting a corrupt persisted PDFX4/PDFX1A row back to NONE even when enablePressPdf is off or enableTiff is on.
  const isPdfStandardDisabled =
    isPdfxUnavailable && form.pdfStandard !== 'PDFX4' && form.pdfStandard !== 'PDFX1A';
  const isIccDisabled =
    isPdfxUnavailable || (form.pdfStandard !== 'PDFX4' && form.pdfStandard !== 'PDFX1A');
  const intentOptions =
    form.pdfStandard === 'PDFX1A'
      ? PDF_X1A_OUTPUT_INTENT_PRESET_OPTIONS
      : PDF_OUTPUT_INTENT_PRESET_OPTIONS;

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
            <div className="flex items-center justify-center py-8 text-muted-foreground">불러오는 중...</div>
          ) : (
            <form id="output-info-form" noValidate onSubmit={handleSubmit} className="flex flex-col gap-4 py-2 max-h-[70vh] overflow-y-auto">
              <fieldset disabled={submitting || loadFailed} className="contents">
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
                  aria-invalid={Boolean(fieldErrors.name?.length) || undefined}
                  aria-describedby={fieldErrors.name ? 'name-error' : undefined}
                  onChange={(e) => {
                    setForm((prev) => ({ ...prev, name: e.target.value }));
                    if (fieldErrors.name) {
                      setFieldErrors((prev) => {
                        const next = { ...prev };
                        delete next.name;
                        return next;
                      });
                    }
                  }}
                  placeholder="이름을 입력하세요"
                />
                {fieldErrors.name && (
                  <p id="name-error" className="text-sm text-destructive">{fieldErrors.name.join(', ')}</p>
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
                      if (!val) setUnknownIntentWarning(null);
                      setFieldErrors((prev) => {
                        const next = { ...prev };
                        delete next.enablePressPdf;
                        delete next.enableTiff;
                        if (!val) {
                          delete next.pdfStandard;
                          delete next.pdfx4OutputIntent;
                          delete next.pdfx1aFlattenDpi;
                          delete next.pdfx1aFlattenQuality;
                        }
                        return next;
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
                              pdfx1aFlattenDpi: '',
                              pdfx1aFlattenQuality: '',
                            }),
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
                      if (val) setUnknownIntentWarning(null);
                      setFieldErrors((prev) => {
                        const next = { ...prev };
                        delete next.enableTiff;
                        if (val) {
                          delete next.enablePressPdf;
                          delete next.pdfStandard;
                          delete next.pdfx4OutputIntent;
                          delete next.pdfx1aFlattenDpi;
                          delete next.pdfx1aFlattenQuality;
                        }
                        return next;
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
                              pdfx1aFlattenDpi: '',
                              pdfx1aFlattenQuality: '',
                            }
                          : {}),
                      }));
                    }}
                  />
                  <Label htmlFor="enableTiff">TIFF</Label>
                </div>
              </div>
              {fieldErrors.enableTiff && (
                <p id="enableTiff-error" className="text-sm text-destructive">{fieldErrors.enableTiff.join(', ')}</p>
              )}
              <div className="grid grid-cols-2 gap-3">
                <div className="grid gap-2">
                  <Label htmlFor="pdfStandard">PDF 표준</Label>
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
                      setFieldErrors((prev) => {
                        const next = { ...prev };
                        delete next.pdfStandard;
                        if (val === 'NONE' || resetIntentForX1a) delete next.pdfx4OutputIntent;
                        if (val !== 'PDFX1A') {
                          delete next.pdfx1aFlattenDpi;
                          delete next.pdfx1aFlattenQuality;
                        }
                        return next;
                      });
                      setForm((prev) => ({
                        ...prev,
                        pdfStandard: val,
                        ...(val === 'NONE' ? { pdfx4OutputIntent: null, spotColorPolicy: 'convert-to-process' as const } : {}),
                        ...(resetIntentForX1a ? { pdfx4OutputIntent: null } : {}),
                        ...(val !== 'PDFX1A'
                          ? { pdfx1aFlattenDpi: '', pdfx1aFlattenQuality: '' }
                          : {}),
                      }));
                    }}
                  >
                    <SelectTrigger
                      id="pdfStandard"
                      className="w-full"
                      disabled={isPdfStandardDisabled}
                      aria-invalid={Boolean(fieldErrors.pdfStandard?.length) || undefined}
                      aria-describedby={fieldErrors.pdfStandard ? 'pdfStandard-error' : undefined}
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
                  {fieldErrors.pdfStandard && (
                    <p id="pdfStandard-error" className="text-sm text-destructive">{fieldErrors.pdfStandard.join(', ')}</p>
                  )}
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="pdfx4OutputIntent">ICC 프로파일</Label>
                  <Select
                    value={form.pdfx4OutputIntent ?? null}
                    items={intentOptions}
                    disabled={isIccDisabled}
                    onValueChange={(val) => {
                      const next: PdfOutputIntentPresetId | null =
                        val !== null &&
                        (form.pdfStandard === 'PDFX1A'
                          ? isPdfx1aOutputIntentPresetId(val)
                          : isPdfOutputIntentPresetId(val))
                          ? val
                          : null;
                      if (next !== null) setUnknownIntentWarning(null);
                      setFieldErrors((prev) => {
                        const copy = { ...prev };
                        delete copy.pdfx4OutputIntent;
                        return copy;
                      });
                      setForm((prev) => ({
                        ...prev,
                        pdfx4OutputIntent: next,
                      }));
                    }}
                  >
                    <SelectTrigger
                      id="pdfx4OutputIntent"
                      className="w-full"
                      disabled={isIccDisabled}
                      aria-invalid={Boolean(fieldErrors.pdfx4OutputIntent?.length) || undefined}
                      aria-describedby={fieldErrors.pdfx4OutputIntent ? 'pdfx4OutputIntent-error' : undefined}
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
                  {fieldErrors.pdfx4OutputIntent && (
                    <p id="pdfx4OutputIntent-error" className="text-sm text-destructive">{fieldErrors.pdfx4OutputIntent.join(', ')}</p>
                  )}
                </div>
              </div>
              {(form.pdfStandard === 'PDFX4' || form.pdfStandard === 'PDFX1A') && (
                <div className="grid gap-2">
                  <Label htmlFor="spotColorPolicy">별색 처리 정책</Label>
                  <Select
                    value={form.spotColorPolicy ?? 'convert-to-process'}
                    items={SPOT_COLOR_POLICY_OPTIONS}
                    disabled={isIccDisabled}
                    onValueChange={(val) => {
                      const next: SpotColorPolicySetting =
                        val !== null && isSpotColorPolicy(val) ? val : 'convert-to-process';
                      setForm((prev) => ({
                        ...prev,
                        spotColorPolicy: next,
                      }));
                    }}
                  >
                    <SelectTrigger id="spotColorPolicy" className="w-full" disabled={isIccDisabled}>
                      <SelectValue placeholder="별색 처리 정책을 선택하세요" />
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
              )}
              {form.pdfStandard === 'PDFX1A' && (
                <div className="grid grid-cols-2 gap-3">
                  <div className="grid gap-2">
                    <Label htmlFor="pdfx1aFlattenDpi">평탄화 해상도(DPI)</Label>
                    <Input
                      id="pdfx1aFlattenDpi"
                      type="number"
                      min={PDFX1A_MIN_FLATTEN_DPI}
                      max={PDFX1A_MAX_FLATTEN_DPI}
                      step={1}
                      value={form.pdfx1aFlattenDpi}
                      aria-invalid={Boolean(fieldErrors.pdfx1aFlattenDpi?.length) || undefined}
                      aria-describedby={fieldErrors.pdfx1aFlattenDpi ? 'pdfx1aFlattenDpi-error' : undefined}
                      onChange={(e) => {
                        setForm((prev) => ({
                          ...prev,
                          pdfx1aFlattenDpi: e.target.value,
                        }));
                        if (fieldErrors.pdfx1aFlattenDpi) {
                          setFieldErrors((prev) => {
                            const next = { ...prev };
                            delete next.pdfx1aFlattenDpi;
                            return next;
                          });
                        }
                      }}
                      placeholder={String(PDFX1A_DEFAULT_FLATTEN_DPI)}
                    />
                    <p className="text-xs text-muted-foreground">
                      비워 두면 기본값 {PDFX1A_DEFAULT_FLATTEN_DPI}을 사용합니다. {PDFX1A_MIN_FLATTEN_DPI}~{PDFX1A_MAX_FLATTEN_DPI}
                    </p>
                    {fieldErrors.pdfx1aFlattenDpi && (
                      <p id="pdfx1aFlattenDpi-error" className="text-xs text-destructive">{fieldErrors.pdfx1aFlattenDpi.join(', ')}</p>
                    )}
                  </div>
                  <div className="grid gap-2">
                    <Label htmlFor="pdfx1aFlattenQuality">평탄화 품질(%)</Label>
                    <Input
                      id="pdfx1aFlattenQuality"
                      type="number"
                      min={PDFX1A_MIN_FLATTEN_QUALITY}
                      max={PDFX1A_MAX_FLATTEN_QUALITY}
                      step={1}
                      value={form.pdfx1aFlattenQuality}
                      aria-invalid={Boolean(fieldErrors.pdfx1aFlattenQuality?.length) || undefined}
                      aria-describedby={fieldErrors.pdfx1aFlattenQuality ? 'pdfx1aFlattenQuality-error' : undefined}
                      onChange={(e) => {
                        setForm((prev) => ({
                          ...prev,
                          pdfx1aFlattenQuality: e.target.value,
                        }));
                        if (fieldErrors.pdfx1aFlattenQuality) {
                          setFieldErrors((prev) => {
                            const next = { ...prev };
                            delete next.pdfx1aFlattenQuality;
                            return next;
                          });
                        }
                      }}
                      placeholder={String(PDFX1A_DEFAULT_FLATTEN_QUALITY)}
                    />
                    <p className="text-xs text-muted-foreground">
                      {PDFX1A_DEFAULT_FLATTEN_QUALITY}이 벡터를 최대한 보존합니다. {PDFX1A_MIN_FLATTEN_QUALITY}~{PDFX1A_MAX_FLATTEN_QUALITY}
                    </p>
                    {fieldErrors.pdfx1aFlattenQuality && (
                      <p id="pdfx1aFlattenQuality-error" className="text-xs text-destructive">{fieldErrors.pdfx1aFlattenQuality.join(', ')}</p>
                    )}
                  </div>
                </div>
              )}
              <div className="grid gap-2">
                <Label className="text-muted-foreground">인쇄 마크 옵션</Label>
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
                  idPrefix="pdf"
                  label="PDF"
                  target={form.pdfTarget}
                  onTargetChange={(t) => {
                    setForm((prev) => ({ ...prev, pdfTarget: t }));
                    setFieldErrors((prev) => {
                      if (!prev.pdfTarget) return prev;
                      const { pdfTarget: _removed, ...rest } = prev;
                      return rest;
                    });
                  }}
                  errors={fieldErrors.pdfTarget}
                />
              )}
              {form.enablePressPdf && (
                <TargetSection
                  idPrefix="press-pdf"
                  label="인쇄용 PDF"
                  target={form.pressPdfTarget}
                  onTargetChange={(t) => {
                    setForm((prev) => ({ ...prev, pressPdfTarget: t }));
                    setFieldErrors((prev) => {
                      if (!prev.pressPdfTarget) return prev;
                      const { pressPdfTarget: _removed, ...rest } = prev;
                      return rest;
                    });
                  }}
                  errors={fieldErrors.pressPdfTarget}
                />
              )}
              {form.enableTiff && (
                <TargetSection
                  idPrefix="tiff"
                  label="TIFF"
                  target={form.tiffTarget}
                  onTargetChange={(t) => {
                    setForm((prev) => ({ ...prev, tiffTarget: t }));
                    setFieldErrors((prev) => {
                      if (!prev.tiffTarget) return prev;
                      const { tiffTarget: _removed, ...rest } = prev;
                      return rest;
                    });
                  }}
                  errors={fieldErrors.tiffTarget}
                />
              )}

              {(form.enablePdf || form.enablePressPdf || form.enableTiff) && (
                <div className="rounded-sm border border-dashed p-3 space-y-1">
                  <div className="text-xs font-medium text-muted-foreground">파일명 치환 키</div>
                  <div className="text-xs text-muted-foreground leading-relaxed">
                    {FILENAME_KEYS.map((k) => (
                      <span key={k.key} className="inline-block mr-3">
                        <code className="font-mono bg-muted px-1 rounded-sm">{k.key}</code> {k.label}
                      </span>
                    ))}
                  </div>
                </div>
              )}
              </fieldset>
            </form>
          )}
          <DialogFooter>
            {isEdit && (
              <Button type="button" variant="destructive" onClick={() => setDeleteAlertOpen(true)} disabled={submitting || loading || loadFailed} className="mr-auto">
                삭제
              </Button>
            )}
            <DialogClose render={<Button variant="outline" disabled={submitting} />}>취소</DialogClose>
            <Button type="submit" form="output-info-form" disabled={submitting || loading || loadFailed}>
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
              <AlertDialogCancel disabled={submitting}>취소</AlertDialogCancel>
              <AlertDialogAction variant="destructive" onClick={handleDelete} disabled={submitting}>
                {submitting ? '삭제 중...' : '삭제'}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </>
  );
};
