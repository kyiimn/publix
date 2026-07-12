import * as React from 'react';
import { z } from 'zod';
import type { PageTemplateResponse, PageStructListResponse } from '@paper-gen/dto';
import { usePlannerMedia } from '@/contexts/planner-media-context';
import { cn } from '@/lib/utils';
import { fetchApi, ApiError } from '@/lib/api';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Label } from '@/components/ui/label';
import { PageTemplateInfoDialog } from '@/components/page-template/page-template-info-dialog';
import { LayoutDocument } from 'layout-element/react';
import type { DocumentData } from 'layout-element/react';
import { ColorRegistry, FontLoader } from 'layout-element';

const pageTemplateFormSchema = z.object({
  mediaUid: z.string().uuid('매체를 선택하세요'),
  pageStructUid: z.string().uuid('지면구조를 선택하세요'),
  title: z.string().min(1, '이름을 입력하세요').max(128, '이름은 128자 이하여야 합니다'),
  description: z.string().max(4096, '설명은 4096자 이하여야 합니다').optional(),
});

type PageTemplateFormData = z.infer<typeof pageTemplateFormSchema>;

const INITIAL_TITLE = '';
const INITIAL_DESCRIPTION = '';

type PageTemplateEditProps = {
  /** null = adding new, string = editing existing */
  selectedUid: string | null;
  pageStructs: PageStructListResponse['items'];
  onCancel: () => void;
  /** Called after successful save or delete, to refresh the list */
  onSaved: () => Promise<void>;
};

export function PageTemplateEdit({
  selectedUid,
  pageStructs,
  onCancel,
  onSaved,
}: PageTemplateEditProps): React.ReactElement {
  const { mediaUid, medias } = usePlannerMedia();

  const [formMediaUid, setFormMediaUid] = React.useState('');
  const [formPageStructUid, setFormPageStructUid] = React.useState('');
  const [formTitle, setFormTitle] = React.useState(INITIAL_TITLE);
  const [formDescription, setFormDescription] = React.useState(INITIAL_DESCRIPTION);

  const [formError, setFormError] = React.useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string[]>>({});
  const [submitting, setSubmitting] = React.useState(false);
  const [deleteConfirm, setDeleteConfirm] = React.useState(false);
  const [loadingTemplate, setLoadingTemplate] = React.useState(false);
  const [infoDialogOpen, setInfoDialogOpen] = React.useState(false);

  const [previewContainerSize, setPreviewContainerSize] = React.useState({ width: 0, height: 0 });
  const previewRef = React.useRef<HTMLDivElement>(null);

  const [zoomLevel, setZoomLevel] = React.useState<number | 'auto'>(1);

  React.useEffect(() => {
    const colorRegistry = ColorRegistry.getInstance();
    const fontLoader = FontLoader.getInstance();
    void (async () => {
      try {
        await colorRegistry.init();
        await fontLoader.init();
      } catch {
        // Managers may fail to load resources in dev; that's acceptable for now
      }
    })();
  }, []);

  React.useEffect(() => {
    if (selectedUid === null) {
      const currentMediaUid = mediaUid ?? '';
      setFormMediaUid(currentMediaUid);
      const firstPageStruct = pageStructs.find((ps) => ps.mediaUid === currentMediaUid);
      setFormPageStructUid(firstPageStruct?.uid ?? '');
      setFormTitle(INITIAL_TITLE);
      setFormDescription(INITIAL_DESCRIPTION);
      setFormError(null);
      setFieldErrors({});
      setDeleteConfirm(false);
      setLoadingTemplate(false);
      return;
    }

    let cancelled = false;
    setLoadingTemplate(true);
    setFormError(null);
    setFieldErrors({});
    setDeleteConfirm(false);
    void (async () => {
      try {
        const result = await fetchApi<PageTemplateResponse>(`/planner/page-template/${selectedUid}`);
        if (cancelled || !result) return;
        setFormMediaUid(result.mediaUid);
        setFormPageStructUid(result.pageStructUid ?? '');
        setFormTitle(result.title);
        setFormDescription(result.description ?? '');
      } catch (err) {
        if (!cancelled) {
          const message =
            err instanceof ApiError
              ? `템플릿을 불러올 수 없습니다. (HTTP ${err.status})`
              : '템플릿을 불러올 수 없습니다.';
          setFormError(message);
        }
      } finally {
        if (!cancelled) {
          setLoadingTemplate(false);
        }
      }
    })();

    return () => { cancelled = true; };
  }, [selectedUid, mediaUid]);

  React.useEffect(() => {
    const element = previewRef.current;
    if (!element) return;

    const updateSize = (): void => {
      const rect = element.getBoundingClientRect();
      setPreviewContainerSize({ width: rect.width, height: rect.height });
    };

    updateSize();
    window.addEventListener('resize', updateSize);
    return () => { window.removeEventListener('resize', updateSize); };
  }, []);

  const selectedPageStruct = React.useMemo(() => {
    return pageStructs.find((ps) => ps.uid === formPageStructUid) ?? null;
  }, [pageStructs, formPageStructUid]);

  const documentData = React.useMemo((): DocumentData | null => {
    if (!selectedPageStruct) return null;
    return {
      width: selectedPageStruct.width,
      height: selectedPageStruct.height,
      paddingTop: selectedPageStruct.paddingTop,
      paddingBottom: selectedPageStruct.paddingBottom,
      paddingLeft: selectedPageStruct.paddingLeft,
      paddingRight: selectedPageStruct.paddingRight,
      columns: 1,
      gap: 0,
      paragraphStyle: {},
      textStyle: {},
      children: [],
    };
  }, [selectedPageStruct]);

  const autoFitScale = React.useMemo(() => {
    if (!selectedPageStruct || previewContainerSize.width === 0 || previewContainerSize.height === 0) {
      return 1;
    }
    const PADDING = 32;
    const MM_TO_PX = 3.7795275591;
    const maxW = previewContainerSize.width - PADDING * 2;
    const maxH = previewContainerSize.height - PADDING * 2;
    const docPxW = selectedPageStruct.width * MM_TO_PX;
    const docPxH = selectedPageStruct.height * MM_TO_PX;
    const scaleX = maxW / docPxW;
    const scaleY = maxH / docPxH;
    return Math.max(0.05, Math.min(scaleX, scaleY));
  }, [selectedPageStruct, previewContainerSize]);

  const previewScale = zoomLevel === 'auto' ? autoFitScale : zoomLevel;

  const ZOOM_ITEMS = [
    { value: 'auto', label: '자동' },
    { value: '1', label: '100%' },
    { value: '0.9', label: '90%' },
    { value: '0.8', label: '80%' },
    { value: '0.7', label: '70%' },
    { value: '0.6', label: '60%' },
    { value: '0.5', label: '50%' },
    { value: '0.4', label: '40%' },
    { value: '0.3', label: '30%' },
  ];

  const handleSubmit = React.useCallback(
    async (event?: React.FormEvent): Promise<void> => {
      if (event) {
        event.preventDefault();
      }
      setFormError(null);
      setFieldErrors({});

      const payload: PageTemplateFormData = {
        mediaUid: formMediaUid,
        pageStructUid: formPageStructUid,
        title: formTitle,
        ...(formDescription !== '' ? { description: formDescription } : {}),
      };

      const result = pageTemplateFormSchema.safeParse(payload);
      if (!result.success) {
        const errors = result.error.flatten().fieldErrors as Record<string, string[]>;
        setFieldErrors(errors);
        if (errors.title !== undefined && errors.title.length > 0) {
          setInfoDialogOpen(true);
        }
        return;
      }

      setSubmitting(true);
      try {
        if (selectedUid) {
          await fetchApi<PageTemplateResponse>(`/planner/page-template/${selectedUid}`, {
            method: 'PATCH',
            body: JSON.stringify({
              pageStructUid: result.data.pageStructUid,
              title: result.data.title,
              ...(result.data.description !== undefined && result.data.description !== ''
                ? { description: result.data.description }
                : { description: null }),
            }),
          });
        } else {
          await fetchApi<PageTemplateResponse>('/planner/page-template', {
            method: 'POST',
            body: JSON.stringify(result.data),
          });
        }
        setInfoDialogOpen(false);
        await onSaved();
      } catch (err) {
        const message =
          err instanceof ApiError
            ? err.message || `저장 중 오류가 발생했습니다. (HTTP ${err.status})`
            : '저장 중 오류가 발생했습니다.';
        setFormError(message);
      } finally {
        setSubmitting(false);
      }
    },
    [formMediaUid, formPageStructUid, formTitle, formDescription, selectedUid, onSaved],
  );

  const handleDelete = React.useCallback(async (): Promise<void> => {
    if (!selectedUid) return;

    setSubmitting(true);
    try {
      await fetchApi(`/planner/page-template/${selectedUid}`, { method: 'DELETE' });
      await onSaved();
    } catch (err) {
      const message =
        err instanceof ApiError
          ? err.message || `삭제 중 오류가 발생했습니다. (HTTP ${err.status})`
          : '삭제 중 오류가 발생했습니다.';
      setFormError(message);
    } finally {
      setSubmitting(false);
      setDeleteConfirm(false);
    }
  }, [selectedUid, onSaved]);

  React.useEffect(() => {
    if (!deleteConfirm) return;
    const timer = window.setTimeout(() => setDeleteConfirm(false), 3000);
    return () => { window.clearTimeout(timer); };
  }, [deleteConfirm]);

  const cancelEdit = React.useCallback((): void => {
    onCancel();
  }, [onCancel]);

  return (
    <div className="flex flex-col gap-4 w-full flex-1 min-h-0">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold">
          {selectedUid ? '템플릿 수정' : '템플릿 추가'}
        </h2>
      </div>

      {formError && (
        <div className="rounded-md border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {formError}
        </div>
      )}

      {loadingTemplate ? (
        <div className="flex flex-1 items-center justify-center text-muted-foreground">
          불러오는 중...
        </div>
      ) : (
        <form id="page-template-form" onSubmit={handleSubmit} className="flex flex-col gap-4 flex-1 min-h-0">
          <div className="grid grid-cols-2 gap-4">
            <div className="grid gap-2">
              <Label htmlFor="mediaUid">
                매체 <span className="text-destructive">*</span>
              </Label>
              <Select
                value={formMediaUid}
                onValueChange={(value) => {
                  const newMediaUid = value ?? '';
                  setFormMediaUid(newMediaUid);
                  const firstPageStruct = pageStructs.find((ps) => ps.mediaUid === newMediaUid);
                  setFormPageStructUid(firstPageStruct?.uid ?? '');
                }}
                disabled={selectedUid !== null}
              >
                <SelectTrigger id="mediaUid" className="w-full">
                  <SelectValue placeholder="매체를 선택하세요">
                    {formMediaUid
                      ? (medias.find((m) => m.uid === formMediaUid)?.name ?? '매체를 선택하세요')
                      : '매체를 선택하세요'}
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
              <Label htmlFor="pageStructUid">
                지면구조 <span className="text-destructive">*</span>
              </Label>
              <Select
                value={formPageStructUid}
                onValueChange={(value) => setFormPageStructUid(value ?? '')}
                disabled={!formMediaUid}
              >
                <SelectTrigger id="pageStructUid" className="w-full">
                  <SelectValue placeholder="지면구조를 선택하세요">
                    {formPageStructUid
                      ? (pageStructs.find((ps) => ps.uid === formPageStructUid)?.name ?? '지면구조를 선택하세요')
                      : '지면구조를 선택하세요'}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {pageStructs
                    .filter((ps) => ps.mediaUid === formMediaUid)
                    .map((pageStruct) => (
                      <SelectItem key={pageStruct.uid} value={pageStruct.uid}>
                        {pageStruct.name} ({pageStruct.width}×{pageStruct.height})
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
              {fieldErrors.pageStructUid && (
                <p className="text-sm text-destructive">{fieldErrors.pageStructUid.join(', ')}</p>
              )}
            </div>
          </div>

          <div
            className={cn(
              'flex-1 flex flex-col min-h-0 rounded-lg border overflow-hidden',
            )}
          >
            <div ref={previewRef}
              className="relative flex-1 w-full overflow-auto bg-muted/90 p-4">{documentData ? (
                <div style={{
                  boxShadow: "0 0 1px #000000, 4px 4px 24px #00000040",
                  width: selectedPageStruct
                    ? `${selectedPageStruct.width * previewScale}mm`
                    : undefined,
                  height: selectedPageStruct
                    ? `${selectedPageStruct.height * previewScale}mm`
                    : undefined,
                  overflow: "hidden",
                }}
                >
                  <div
                    className="overflow-hidden"
                    style={{
                      width: selectedPageStruct
                        ? `${selectedPageStruct.width}mm`
                        : undefined,
                      height: selectedPageStruct
                        ? `${selectedPageStruct.height}mm`
                        : undefined,
                      transform: `scale(${previewScale})`,
                      transformOrigin: 'top left',
                    }}
                  >
                    <LayoutDocument data={documentData} />
                  </div>
                </div>
              ) : (
                <div className="absolute inset-0 flex items-center justify-center text-sm text-muted-foreground">
                  지면구조를 선택하면 편집 영역이 표시됩니다
                </div>
              )}
            </div>
            <div className="flex items-center gap-2 border-t bg-background/95 px-3 py-1.5 backdrop-blur-sm">
              <div className="flex-1" />
              <div className="flex items-center gap-2">
                <span className="text-xs font-medium text-muted-foreground">확대</span>
                <Select
                  value={zoomLevel === 'auto' ? 'auto' : String(zoomLevel)}
                  onValueChange={(value) => {
                    setZoomLevel(value === 'auto' ? 'auto' : Number(value));
                  }}
                  items={ZOOM_ITEMS}
                >
                  <SelectTrigger className="h-7 w-auto min-w-20 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {ZOOM_ITEMS.map((item) => (
                      <SelectItem key={item.value} value={item.value}>
                        {item.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 pt-2">
            {selectedUid && (
              <Button
                type="button"
                variant={deleteConfirm ? 'destructive' : 'outline'}
                onClick={() => {
                  if (deleteConfirm) {
                    void handleDelete();
                  } else {
                    setDeleteConfirm(true);
                  }
                }}
                disabled={submitting}
              >
                {deleteConfirm ? '확인?' : '삭제'}
              </Button>
            )}
            <Button type="button" variant="outline" onClick={() => setInfoDialogOpen(true)} disabled={submitting}>
              정보
            </Button>
            <Button type="button" variant="outline" onClick={cancelEdit} disabled={submitting} className="ml-auto">
              취소
            </Button>
            <Button type="submit" form="page-template-form" disabled={submitting}>
              {submitting ? '저장 중...' : '저장'}
            </Button>
          </div>
        </form>
      )}

      <PageTemplateInfoDialog
        open={infoDialogOpen}
        onOpenChange={setInfoDialogOpen}
        uid={selectedUid}
        title={formTitle}
        onTitleChange={setFormTitle}
        description={formDescription}
        onDescriptionChange={setFormDescription}
        fieldErrors={fieldErrors}
        submitting={submitting}
        canSave
        onSave={handleSubmit}
      />
    </div>
  );
}