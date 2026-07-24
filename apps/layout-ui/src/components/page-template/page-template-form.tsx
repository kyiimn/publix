import * as React from 'react';
import { z } from 'zod';
import type { PageTemplateResponse, PageStructListResponse } from '@paper-gen/dto';
import { usePlannerMedia } from '@/contexts/planner-media-context';
import { fetchApi, fetchBlob, ApiError } from '@/lib/api';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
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
import { PageTemplateEditor } from '@/components/page-template/page-template-editor';
import { DEFAULT_COLUMN_SETTING } from '@/components/editor/column-setting-dialog';
import type { ColumnSetting } from '@/components/editor/column-setting-dialog';
import { DEFAULT_TEXT_STYLE_SETTING, DEFAULT_PARAGRAPH_STYLE_SETTING } from '@/components/editor/text-style-dialog';
import type { TextStyleSetting, ParagraphStyleSetting } from '@/components/editor/text-style-dialog';
import type { DocumentData } from 'layout-element/react';

const pageTemplateFormSchema = z.object({
  mediaUid: z.string().uuid('매체를 선택하세요'),
  pageStructUid: z.string().uuid('지면구조를 선택하세요'),
  title: z.string().min(1, '이름을 입력하세요').max(128, '이름은 128자 이하여야 합니다'),
  description: z.string().max(4096, '설명은 4096자 이하여야 합니다').optional(),
});

type PageTemplateFormData = z.infer<typeof pageTemplateFormSchema>;

const INITIAL_TITLE = '';
const INITIAL_DESCRIPTION = '';

type PageTemplateFormProps = {
  /** null = adding new, string = editing existing */
  selectedUid: string | null;
  pageStructs: PageStructListResponse['items'];
  onCancel: () => void;
  /** Called after successful save or delete, to refresh the list */
  onSaved: () => Promise<void>;
};

export function PageTemplateForm({
  selectedUid,
  pageStructs,
  onCancel,
  onSaved,
}: PageTemplateFormProps): React.ReactElement {
  const { mediaUid, medias } = usePlannerMedia();

  const [formMediaUid, setFormMediaUid] = React.useState('');
  const [formPageStructUid, setFormPageStructUid] = React.useState('');
  const [formTitle, setFormTitle] = React.useState(INITIAL_TITLE);
  const [formDescription, setFormDescription] = React.useState(INITIAL_DESCRIPTION);

  const [formError, setFormError] = React.useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string[]>>({});
  const [submitting, setSubmitting] = React.useState(false);
  const [deleteAlertOpen, setDeleteAlertOpen] = React.useState(false);
  const [loadingTemplate, setLoadingTemplate] = React.useState(false);
  const [columnSetting, setColumnSetting] = React.useState<ColumnSetting>(DEFAULT_COLUMN_SETTING);
  const [textStyle, setTextStyle] = React.useState<TextStyleSetting>(DEFAULT_TEXT_STYLE_SETTING);
  const [paragraphStyle, setParagraphStyle] = React.useState<ParagraphStyleSetting>(DEFAULT_PARAGRAPH_STYLE_SETTING);

  React.useEffect(() => {
    if (selectedUid === null) {
      const currentMediaUid = mediaUid ?? '';
      setFormMediaUid(currentMediaUid);
      const firstPageStruct = pageStructs.find((ps) => ps.mediaUid === currentMediaUid);
      setFormPageStructUid(firstPageStruct?.uid ?? '');
      setFormTitle(INITIAL_TITLE);
      setFormDescription(INITIAL_DESCRIPTION);
      setColumnSetting(DEFAULT_COLUMN_SETTING);
      setFormError(null);
      setFieldErrors({});
      setDeleteAlertOpen(false);
      setLoadingTemplate(false);
      return;
    }

    let cancelled = false;
    setLoadingTemplate(true);
    setFormError(null);
    setFieldErrors({});
    setDeleteAlertOpen(false);
    void (async () => {
      try {
        const result = await fetchApi<PageTemplateResponse>(`/planner/page-template/${selectedUid}`);
        if (cancelled || !result) return;
        setFormMediaUid(result.mediaUid);
        setFormPageStructUid(result.pageStructUid ?? '');
        setFormTitle(result.title);
        setFormDescription(result.description ?? '');

        const storedData = await fetchBlob(`/storage/template/${selectedUid}`);
        if (cancelled) return;
        const parsed = JSON.parse(new TextDecoder().decode(storedData)) as DocumentData;

        if (typeof parsed.columns === 'number') {
          setColumnSetting({
            columnCount: parsed.columns,
            columnWidths: [],
            gap: Array.isArray(parsed.gap) ? parsed.gap[0] ?? 5 : parsed.gap,
          });
        } else {
          setColumnSetting({
            columnCount: parsed.columns.length,
            columnWidths: parsed.columns,
            gap: Array.isArray(parsed.gap) ? parsed.gap[0] ?? 5 : parsed.gap,
          });
        }

        if (parsed.textStyle) {
          setTextStyle({ ...DEFAULT_TEXT_STYLE_SETTING, ...parsed.textStyle });
        }
        if (parsed.paragraphStyle) {
          setParagraphStyle({ ...DEFAULT_PARAGRAPH_STYLE_SETTING, ...parsed.paragraphStyle });
        }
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

  const selectedPageStruct = React.useMemo(() => {
    return pageStructs.find((ps) => ps.uid === formPageStructUid) ?? null;
  }, [pageStructs, formPageStructUid]);

  React.useEffect(() => {
    if (!selectedPageStruct) {
      setColumnSetting(DEFAULT_COLUMN_SETTING);
      return;
    }
    if (selectedUid !== null) return;
    const columnCount = selectedPageStruct.data.columns.length;
    const columnWidths = selectedPageStruct.data.columns;
    const { gap } = selectedPageStruct.data;
    setColumnSetting({ columnCount, columnWidths, gap });
  }, [selectedPageStruct, selectedUid]);

  const documentData = React.useMemo((): DocumentData | null => {
    if (!selectedPageStruct) return null;
    const columns: number | number[] =
      columnSetting.columnWidths.length === columnSetting.columnCount
        ? columnSetting.columnWidths
        : columnSetting.columnCount;
    return {
      width: selectedPageStruct.data.width,
      height: selectedPageStruct.data.height,
      paddingTop: selectedPageStruct.data.paddingTop,
      paddingBottom: selectedPageStruct.data.paddingBottom,
      paddingLeft: selectedPageStruct.data.paddingLeft,
      paddingRight: selectedPageStruct.data.paddingRight,
      columns,
      gap: columnSetting.gap,
      paragraphStyle,
      textStyle,
      children: [],
    };
  }, [selectedPageStruct, columnSetting, textStyle, paragraphStyle]);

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
              documentData: documentData ?? {},
            }),
          });
        } else {
          await fetchApi<PageTemplateResponse>('/planner/page-template', {
            method: 'POST',
            body: JSON.stringify({
              ...result.data,
              documentData: documentData ?? {},
            }),
          });
        }
        await onSaved();
        onCancel();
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
    [formMediaUid, formPageStructUid, formTitle, formDescription, selectedUid, onSaved, onCancel, documentData],
  );

  const handleDelete = React.useCallback(async (): Promise<void> => {
    if (!selectedUid) return;

    setSubmitting(true);
    try {
      await fetchApi(`/planner/page-template/${selectedUid}`, { method: 'DELETE' });
      await onSaved();
      onCancel();
    } catch (err) {
      const message =
        err instanceof ApiError
          ? err.message || `삭제 중 오류가 발생했습니다. (HTTP ${err.status})`
          : '삭제 중 오류가 발생했습니다.';
      setFormError(message);
    } finally {
      setSubmitting(false);
    }
  }, [selectedUid, onSaved, onCancel]);

  const cancelEdit = React.useCallback((): void => {
    onCancel();
  }, [onCancel]);

  return (
    <div className="flex flex-col gap-4 w-full flex-1 min-h-0">
      {/* Top bar — title + error, full width */}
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

      {/* Middle — left form panel + right editor, fills remaining space */}
      {loadingTemplate ? (
        <div className="flex flex-1 items-center justify-center text-muted-foreground">
          불러오는 중...
        </div>
      ) : (
        <div className="flex flex-row gap-4 flex-1 min-h-0">
          {/* Left panel — form fields only */}
          <form
            id="page-template-form"
            onSubmit={handleSubmit}
            className="flex flex-col gap-4 w-72 shrink-0 overflow-y-auto"
          >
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
                        {pageStruct.name} ({pageStruct.data.width}×{pageStruct.data.height})
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
              {fieldErrors.pageStructUid && (
                <p className="text-sm text-destructive">{fieldErrors.pageStructUid.join(', ')}</p>
              )}
            </div>

            <div className="grid gap-2">
              <Label htmlFor="title">
                이름 <span className="text-destructive">*</span>
              </Label>
              <Input
                id="title"
                value={formTitle}
                onChange={(e) => setFormTitle(e.target.value)}
                placeholder="템플릿 이름을 입력하세요"
                aria-invalid={fieldErrors.title !== undefined ? 'true' : 'false'}
              />
              {fieldErrors.title && (
                <p className="text-sm text-destructive">{fieldErrors.title.join(', ')}</p>
              )}
            </div>

            <div className="grid gap-2">
              <Label htmlFor="description">설명</Label>
              <Textarea
                id="description"
                value={formDescription}
                onChange={(e) => setFormDescription(e.target.value)}
                placeholder="설명을 입력하세요"
                rows={3}
                aria-invalid={fieldErrors.description !== undefined ? 'true' : 'false'}
              />
              {fieldErrors.description && (
                <p className="text-sm text-destructive">{fieldErrors.description.join(', ')}</p>
              )}
            </div>
          </form>

          {/* Right panel — editor fills remaining space */}
          <PageTemplateEditor
            documentData={documentData}
            width={selectedPageStruct?.data.width}
            height={selectedPageStruct?.data.height}
            columnSetting={columnSetting}
            onColumnSettingChange={setColumnSetting}
            textStyle={textStyle}
            onTextStyleChange={setTextStyle}
            paragraphStyle={paragraphStyle}
            onParagraphStyleChange={setParagraphStyle}
            paddingTop={selectedPageStruct?.data.paddingTop}
            paddingBottom={selectedPageStruct?.data.paddingBottom}
            paddingLeft={selectedPageStruct?.data.paddingLeft}
            paddingRight={selectedPageStruct?.data.paddingRight}
            className="flex-1"
          />
        </div>
      )}

      {/* Bottom bar — action buttons, full width */}
      {!loadingTemplate && (
        <div className="flex items-center gap-2 pt-2">
          {selectedUid && (
            <Button
              type="button"
              variant="destructive"
              onClick={() => setDeleteAlertOpen(true)}
              disabled={submitting}
            >
              삭제
            </Button>
          )}
          <Button type="button" variant="outline" onClick={cancelEdit} disabled={submitting} className="ml-auto">
            취소
          </Button>
          <Button type="submit" form="page-template-form" disabled={submitting}>
            {submitting ? '저장 중...' : '저장'}
          </Button>
        </div>
      )}

      {selectedUid && (
        <AlertDialog open={deleteAlertOpen} onOpenChange={setDeleteAlertOpen}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>템플릿 삭제</AlertDialogTitle>
              <AlertDialogDescription>
                정말 삭제하시겠습니까?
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
    </div>
  );
}
