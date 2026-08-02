import * as React from 'react';
import { z } from 'zod';
import type {
  PageTemplateResponse,
  PageStructListResponse,
  PageHeaderListResponse,
} from '@paper-gen/dto';
import { useWorkspace } from '@/contexts/workspace-context';
import { fetchApi, fetchBlob, ApiError, buildQueryString } from '@/lib/api';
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
import { LayoutEditor } from '@/components/editor/layout-editor';
import { DEFAULT_TEXT_STYLE_SETTING, DEFAULT_PARAGRAPH_STYLE_SETTING } from '@/components/editor/text-style';
import { genUUID } from 'layout-element/react';
import type { DocumentData, BoxData } from 'layout-element/react';
import { useSelectDefault } from '@/hooks/use-select-default';

const pageTemplateFormSchema = z.object({
  mediaUid: z.string().uuid('매체를 선택하세요'),
  pageStructUid: z.string().uuid('지면구조를 선택하세요'),
  pageHeaderUid: z.string().uuid('면머리를 선택하세요'),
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
  const { mediaUid, medias } = useWorkspace();

  const [formMediaUid, setFormMediaUid] = React.useState('');
  const [formPageStructUid, setFormPageStructUid] = React.useState('');
  const [formPageHeaderUid, setFormPageHeaderUid] = React.useState('');
  const [formTitle, setFormTitle] = React.useState(INITIAL_TITLE);
  const [formDescription, setFormDescription] = React.useState(INITIAL_DESCRIPTION);

  const [pageHeaders, setPageHeaders] = React.useState<PageHeaderListResponse['items']>([]);
  useSelectDefault(formMediaUid, setFormMediaUid, medias.map((m) => ({ value: m.uid })));
  useSelectDefault(formPageStructUid, setFormPageStructUid, pageStructs.map((ps) => ({ value: ps.uid })));
  useSelectDefault(formPageHeaderUid, setFormPageHeaderUid, pageHeaders.map((h) => ({ value: h.uid })));

  const [formError, setFormError] = React.useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string[]>>({});
  const [submitting, setSubmitting] = React.useState(false);
  const [deleteAlertOpen, setDeleteAlertOpen] = React.useState(false);
  const [loadingTemplate, setLoadingTemplate] = React.useState(false);
  /**
   * LayoutEditor에서 편집 결과를 동기화하는 ref.
   * onDocumentDataChange 콜백으로 업데이트되며, 리렌더를 트리거하지 않는다.
   * 저장 시점에 current 값을 읽어서 사용한다.
   */
  const documentDataRef = React.useRef<DocumentData | null>(null);
  /**
   * LayoutEditor에 주입하는 초기 데이터 (state).
   * 서버에서 불러온 데이터를 그대로 주입하거나, 새 템플릿 추가 시 생성한 데이터를 주입한다.
   * LayoutEditor는 initialDocumentData가 변경되면 내부 상태를 갱신한다.
   */
  const [initialDocumentData, setInitialDocumentData] = React.useState<DocumentData | null>(null);

  React.useEffect(() => {
    if (selectedUid === null) {
      const currentMediaUid = mediaUid ?? '';
      setFormMediaUid(currentMediaUid);
      const firstPageStruct = pageStructs.find((ps) => ps.mediaUid === currentMediaUid);
      setFormPageStructUid(firstPageStruct?.uid ?? '');
      setFormPageHeaderUid('');
      setFormTitle(INITIAL_TITLE);
      setFormDescription(INITIAL_DESCRIPTION);
      documentDataRef.current = null;
      setInitialDocumentData(null);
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
        setFormPageHeaderUid(result.pageHeaderUid ?? '');
        setFormTitle(result.title);
        setFormDescription(result.description ?? '');

        const storedData = await fetchBlob(`/storage/template/${selectedUid}`);
        if (cancelled) return;
        const parsed = JSON.parse(new TextDecoder().decode(storedData)) as DocumentData;
        documentDataRef.current = parsed;
        setInitialDocumentData(parsed);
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
    if (!formMediaUid) {
      setPageHeaders([]);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const qs = buildQueryString({ mediaUid: formMediaUid });
        const result = await fetchApi<PageHeaderListResponse>(`/planner/page-header${qs}`);
        if (!cancelled && result) {
          setPageHeaders(result.items);
        }
      } catch {
        if (!cancelled) setPageHeaders([]);
      }
    })();
    return () => { cancelled = true; };
  }, [formMediaUid]);

  const selectedPageStruct = React.useMemo(() => {
    return pageStructs.find((ps) => ps.uid === formPageStructUid) ?? null;
  }, [pageStructs, formPageStructUid]);

  /**
   * 지면구조가 변경되면 새 템플릿 추가 모드에서 initialDocumentData를 갱신한다.
   * 지면구조 uid가 변경된 경우에만 기존 편집 내용을 버리고 완전히 새로 생성한다.
   * 객체 참조만 바뀐 경우(pageStructs 리프레시 등)에는 기존 편집 내용을 보존한다.
   * 기존 템플릿 편집 모드에서는 서버에서 불러온 데이터를 그대로 사용한다.
   */
  const prevPageStructUidRef = React.useRef(formPageStructUid);
  React.useEffect(() => {
    if (selectedUid !== null) return;
    if (!selectedPageStruct) {
      documentDataRef.current = null;
      setInitialDocumentData(null);
      return;
    }
    if (prevPageStructUidRef.current !== formPageStructUid) {
      prevPageStructUidRef.current = formPageStructUid;
      documentDataRef.current = null;
    }
    if (documentDataRef.current) {
      setInitialDocumentData(documentDataRef.current);
      return;
    }
    const data: DocumentData = {
      width: selectedPageStruct.data.width,
      height: selectedPageStruct.data.height,
      paddingTop: selectedPageStruct.data.paddingTop,
      paddingBottom: selectedPageStruct.data.paddingBottom,
      paddingLeft: selectedPageStruct.data.paddingLeft,
      paddingRight: selectedPageStruct.data.paddingRight,
      columns: selectedPageStruct.data.columns,
      gap: selectedPageStruct.data.gap,
      paragraphStyle: DEFAULT_PARAGRAPH_STYLE_SETTING,
      textStyle: DEFAULT_TEXT_STYLE_SETTING,
      children: [],
    };
    documentDataRef.current = data;
    setInitialDocumentData(data);
  }, [selectedPageStruct, formPageStructUid, selectedUid]);

  /**
   * 면머리가 선택되면 해당 면머리 파일을 불러와 템플릿에 반영한다.
   * 면머리 documentData의 children 중 role이 'header'인 항목을 추출하고,
   * 템플릿 documentData의 children에서 기존 role==='header' 항목을 제거한 뒤
   * 추출한 header를 새 id로 붙여넣어 Editor에 적용한다.
   *
   * @example
   * // 면머리 선택 → 헤더 박스 로딩 → 템플릿 children 교체
   * // 기존: [headerBox, articleBox, ...] → [articleBox, ...]
   * // 교체 후: [articleBox, ..., newHeaderBox]
   */
  React.useEffect(() => {
    if (!formPageHeaderUid) return;
    let cancelled = false;
    void (async () => {
      try {
        const storedData = await fetchBlob(`/storage/header/${formPageHeaderUid}`);
        if (cancelled) return;
        const parsed = JSON.parse(new TextDecoder().decode(storedData)) as DocumentData;
        const headerBoxes = (parsed.children ?? []).filter(
          (child): child is BoxData => child.type === 'box' && child.role === 'header',
        );
        if (headerBoxes.length === 0) return;

        const current = documentDataRef.current;
        if (!current) return;

        const remainingChildren = (current.children ?? []).filter(
          (child) => !(child.type === 'box' && child.role === 'header'),
        );
        const newHeaderBoxes: BoxData[] = headerBoxes.map((box) => ({
          ...box,
          id: genUUID(),
        }));
        const merged: DocumentData = {
          ...current,
          children: [...remainingChildren, ...newHeaderBoxes],
        };
        documentDataRef.current = merged;
        setInitialDocumentData(merged);
      } catch {
        if (!cancelled) {
          setFormError('면머리 파일을 불러올 수 없습니다.');
        }
      }
    })();
    return () => { cancelled = true; };
  }, [formPageHeaderUid]);

  /**
   * LayoutEditor에서 문서 데이터가 변경될 때 호출되는 콜백.
   * 편집 결과를 ref에 동기화한다. 리렌더를 트리거하지 않으며, 저장 시점에 ref.current를 읽어서 사용한다.
   *
   * @param data - LayoutEditor에서 emit된 변경된 DocumentData
   */
  const handleDocumentDataChange = React.useCallback((data: DocumentData): void => {
    documentDataRef.current = data;
  }, []);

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
        pageHeaderUid: formPageHeaderUid,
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
              pageHeaderUid: result.data.pageHeaderUid,
              title: result.data.title,
              ...(result.data.description !== undefined && result.data.description !== ''
                ? { description: result.data.description }
                : { description: null }),
              documentData: documentDataRef.current ?? {},
            }),
          });
        } else {
          await fetchApi<PageTemplateResponse>('/planner/page-template', {
            method: 'POST',
            body: JSON.stringify({
              ...result.data,
              documentData: documentDataRef.current ?? {},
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
    [formMediaUid, formPageStructUid, formPageHeaderUid, formTitle, formDescription, selectedUid, onSaved, onCancel],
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
                  setFormPageHeaderUid('');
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
              <Label htmlFor="pageHeaderUid">
                면머리 <span className="text-destructive">*</span>
              </Label>
              <Select
                value={formPageHeaderUid}
                onValueChange={(value) => setFormPageHeaderUid(value ?? '')}
                disabled={!formMediaUid}
              >
                <SelectTrigger id="pageHeaderUid" className="w-full">
                  <SelectValue placeholder="면머리를 선택하세요">
                    {formPageHeaderUid
                      ? (pageHeaders.find((ph) => ph.uid === formPageHeaderUid)?.name ?? '면머리를 선택하세요')
                      : '면머리를 선택하세요'}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {pageHeaders.map((pageHeader) => (
                    <SelectItem key={pageHeader.uid} value={pageHeader.uid}>
                      {pageHeader.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {fieldErrors.pageHeaderUid && (
                <p className="text-sm text-destructive">{fieldErrors.pageHeaderUid.join(', ')}</p>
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
          {initialDocumentData ? (
            <LayoutEditor
              initialDocumentData={initialDocumentData}
              onDocumentDataChange={handleDocumentDataChange}
              role="template"
              pageInfo={{ mediaUid: formMediaUid || undefined }}
              className="flex-1"
            />
          ) : (
            <div className="flex flex-1 items-center justify-center min-w-0 rounded-lg border border-dashed bg-muted/50">
              <span className="text-muted-foreground">지면구조를 선택하면 편집 영역이 표시됩니다</span>
            </div>
          )}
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
