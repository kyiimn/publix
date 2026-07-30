import * as React from 'react';
import { z } from 'zod';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
  DialogClose,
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
import {
  type MediaResponse,
  type MediaAiResponse,
  type AIType,
  type AiModelsResponse,
  upsertMediaAiSchema,
} from '@paper-gen/dto';

const AI_TYPE_ITEMS: ReadonlyArray<{ value: AIType; label: string }> = [
  { value: 'NONE', label: '사용 안 함' },
  { value: 'OPENAI', label: 'OpenAI' },
  { value: 'CLAUDE', label: 'Claude' },
  { value: 'GEMINI', label: 'Gemini' },
  { value: 'CUSTOM', label: 'CUSTOM' },
];

const mediaAiFormSchema = upsertMediaAiSchema;

type MediaAiFormData = z.infer<typeof mediaAiFormSchema>;

interface MediaAiDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  media: MediaResponse | undefined;
  onLoadData: (mediaUid: string) => Promise<MediaAiResponse>;
  onSubmit: (data: MediaAiFormData, mediaUid: string) => Promise<void>;
  onLoadModels: (mediaUid: string, query: { type: AIType; apiKey: string; apiUrl?: string }) => Promise<AiModelsResponse>;
}

function buildInitialForm(): MediaAiFormData {
  return {
    type: 'NONE',
    apiKey: null,
    apiUrl: null,
    apiModel: null,
    isUse: true,
  };
}

export function MediaAiDialog({
  open,
  onOpenChange,
  media,
  onLoadData,
  onSubmit,
  onLoadModels,
}: MediaAiDialogProps): React.ReactElement {
  const [form, setForm] = React.useState<MediaAiFormData>(buildInitialForm());
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string[]>>({});
  const [error, setError] = React.useState<string | null>(null);
  const [submitting, setSubmitting] = React.useState(false);
  const [loading, setLoading] = React.useState(false);
  const [modelList, setModelList] = React.useState<string[]>([]);
  const [modelsLoading, setModelsLoading] = React.useState(false);
  const [modelsError, setModelsError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!open) return;
    if (media) {
      setLoading(true);
      void (async () => {
        try {
          const fresh = await onLoadData(media.uid);
          setForm({
            type: fresh.type,
            apiKey: fresh.apiKey,
            apiUrl: fresh.apiUrl,
            apiModel: fresh.apiModel,
            isUse: fresh.isUse,
          });
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err) || '요청을 처리할 수 없습니다.';
          setError(message);
        } finally {
          setLoading(false);
        }
      })();
    } else {
      setForm(buildInitialForm());
    }
    setFieldErrors({});
    setError(null);
    setSubmitting(false);
    setModelList([]);
    setModelsError(null);
  }, [open, media, onLoadData]);

  const isNone = form.type === 'NONE';
  const isCustom = form.type === 'CUSTOM';
  const credentialsRequired = !isNone;
  const needsApiUrl = isCustom;

  React.useEffect(() => {
    if (!open || !media || isNone) {
      setModelList([]);
      setModelsError(null);
      return;
    }
    const apiUrl = (form.apiUrl ?? '').trim();
    const apiKey = (form.apiKey ?? '').trim();
    if (apiKey === '') {
      setModelList([]);
      setModelsError(null);
      return;
    }
    if (needsApiUrl && apiUrl === '') {
      setModelList([]);
      setModelsError(null);
      return;
    }
    const handle = setTimeout(() => {
      setModelsLoading(true);
      setModelsError(null);
      void (async () => {
        try {
          const result = await onLoadModels(media.uid, { type: form.type, apiKey, ...(needsApiUrl && { apiUrl }) });
          setModelList(result.models);
        } catch (err) {
          const message = err instanceof Error ? err.message : '모델 목록을 불러올 수 없습니다.';
          setModelsError(message);
          setModelList([]);
        } finally {
          setModelsLoading(false);
        }
      })();
    }, 500);
    return () => clearTimeout(handle);
  }, [open, media, isNone, needsApiUrl, form.type, form.apiUrl, form.apiKey, onLoadModels]);

  const handleTypeChange = (value: AIType) => {
    setForm((prev) => {
      const nextIsNone = value === 'NONE';
      return {
        ...prev,
        type: value,
        ...(nextIsNone && { apiKey: null, apiUrl: null, apiModel: null }),
        ...(!nextIsNone && { apiModel: null }),
      };
    });
    setFieldErrors((prev) => {
      const next = { ...prev };
      delete next.apiKey;
      delete next.apiUrl;
      delete next.apiModel;
      return next;
    });
  };

  const handleSubmit = React.useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      if (!media) return;
      const payload: MediaAiFormData = {
        type: form.type,
        apiKey: isNone ? null : form.apiKey || null,
        apiUrl: isNone ? null : form.apiUrl || null,
        apiModel: isNone ? null : form.apiModel || null,
        isUse: form.isUse,
      };
      const result = mediaAiFormSchema.safeParse(payload);
      if (!result.success) {
        setFieldErrors(result.error.flatten().fieldErrors as Record<string, string[]>);
        return;
      }
      setFieldErrors({});
      setError(null);
      setSubmitting(true);
      try {
        await onSubmit(result.data, media.uid);
        onOpenChange(false);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err) || '요청을 처리할 수 없습니다.';
        setError(message);
      } finally {
        setSubmitting(false);
      }
    },
    [form, isNone, media, onSubmit, onOpenChange],
  );

  return (
    <Dialog
      open={open}
      onOpenChange={(v, eventDetails) => {
        if (v || eventDetails.reason === 'close-press') {
          onOpenChange(v);
        }
      }}
      disablePointerDismissal
    >
      <DialogContent className="sm:max-w-md" disablePointerDismissal showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>AI 설정{media ? ` — ${media.name}` : ''}</DialogTitle>
          <DialogDescription>매체별 AI 사용을 위한 정보를 설정합니다.</DialogDescription>
        </DialogHeader>
        {error && (
          <div className="rounded-md border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive">
            {error}
          </div>
        )}
        {loading ? (
          <div className="flex items-center justify-center py-8 text-muted-foreground">불러오는 중...</div>
        ) : (
          <form id="media-ai-form" onSubmit={handleSubmit} className="flex flex-col gap-4 py-2">
            {media && (
              <div className="grid gap-2">
                <Label htmlFor="ai-media-name">매체</Label>
                <Input id="ai-media-name" value={media.name} disabled />
              </div>
            )}

            <div className="grid gap-2">
              <Label htmlFor="ai-type">AI 타입</Label>
              <Select value={form.type} onValueChange={(v) => handleTypeChange(v as AIType)} items={AI_TYPE_ITEMS}>
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {AI_TYPE_ITEMS.map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">
                CUSTOM 타입은 API URL이 필수입니다. NONE이 아닌 경우 API Key, API Model이 필수입니다.
              </p>
            </div>

            <div className="border-t" />

            <div className="grid gap-2">
              <Label htmlFor="ai-api-key">
                API Key {credentialsRequired && <span className="text-destructive">*</span>}
              </Label>
              <Input
                id="ai-api-key"
                type="password"
                value={form.apiKey ?? ''}
                onChange={(e) => setForm((prev) => ({ ...prev, apiKey: e.target.value || null }))}
                placeholder={credentialsRequired ? 'API Key 입력' : '사용 안 함'}
                disabled={isNone}
              />
              {fieldErrors.apiKey && (
                <p className="text-sm text-destructive">{fieldErrors.apiKey.join(', ')}</p>
              )}
            </div>

            <div className="grid gap-2">
              <Label htmlFor="ai-api-url">
                API URL {isCustom && <span className="text-destructive">*</span>}
              </Label>
              <Input
                id="ai-api-url"
                value={form.apiUrl ?? ''}
                onChange={(e) => setForm((prev) => ({ ...prev, apiUrl: e.target.value || null }))}
                placeholder={isCustom ? 'https://api.example.com/v1' : 'OPENAI/CLAUDE/GEMINI는 비워도 됩니다'}
                disabled={isNone}
              />
              {fieldErrors.apiUrl && (
                <p className="text-sm text-destructive">{fieldErrors.apiUrl.join(', ')}</p>
              )}
            </div>

            <div className="grid gap-2">
              <Label htmlFor="ai-api-model">
                API Model {credentialsRequired && <span className="text-destructive">*</span>}
              </Label>
              {isNone ? (
                <Input id="ai-api-model" value="" placeholder="사용 안 함" disabled />
              ) : (
                <Select
                  value={form.apiModel ?? ''}
                  onValueChange={(v) => setForm((prev) => ({ ...prev, apiModel: v }))}
                  items={modelList.map((m) => ({ value: m, label: m }))}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue placeholder={modelsLoading ? '불러오는 중...' : modelsError ? '불러오기 실패' : '모델 선택'} />
                  </SelectTrigger>
                  <SelectContent>
                    {modelList.map((m) => (
                      <SelectItem key={m} value={m}>
                        {m}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
              {isCustom && modelsError && (
                <p className="text-xs text-destructive">{modelsError}</p>
              )}
              {!isCustom && !isNone && modelsError && (
                <p className="text-xs text-destructive">{modelsError}</p>
              )}
              {!isNone && !modelsError && modelsLoading && (
                <p className="text-xs text-muted-foreground">모델 목록을 불러오는 중...</p>
              )}
              {!isNone && !modelsError && !modelsLoading && (form.apiKey ?? '').trim() === '' && (
                <p className="text-xs text-muted-foreground">API Key를 입력하면 모델 목록을 불러옵니다.</p>
              )}
              {isCustom && !modelsError && !modelsLoading && (form.apiUrl ?? '').trim() === '' && (form.apiKey ?? '').trim() !== '' && (
                <p className="text-xs text-muted-foreground">API URL을 입력하면 모델 목록을 불러옵니다.</p>
              )}
              {fieldErrors.apiModel && (
                <p className="text-sm text-destructive">{fieldErrors.apiModel.join(', ')}</p>
              )}
            </div>

            <div className="border-t" />

            <div className="flex items-center gap-2">
              <input
                id="ai-is-use"
                type="checkbox"
                checked={form.isUse}
                onChange={(e) => setForm((prev) => ({ ...prev, isUse: e.target.checked }))}
                className="size-4 rounded border border-input"
              />
              <Label htmlFor="ai-is-use">사용 여부</Label>
            </div>
          </form>
        )}
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>취소</DialogClose>
          <Button type="submit" form="media-ai-form" disabled={submitting || loading}>
            {submitting ? '저장 중...' : '저장'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}