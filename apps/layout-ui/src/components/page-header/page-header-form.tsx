import * as React from 'react';
import { z } from 'zod';
import type { PageHeaderResponse, PageStructListResponse } from '@paper-gen/dto';
import { useWorkspace } from '@/contexts/workspace-context';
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
import { UnitInput } from '@/components/ui/unit-input';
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
import type { DocumentData } from 'layout-element/react';
import { useSelectDefault } from '@/hooks/use-select-default';

const pageHeaderFormSchema = z.object({
  mediaUid: z.string().uuid('매체를 선택하세요'),
  pageStructUid: z.string().uuid('지면구조를 선택하세요'),
  name: z.string().min(1, '이름을 입력하세요').max(128, '이름은 128자 이하여야 합니다'),
  description: z.string().max(4096, '설명은 4096자 이하여야 합니다').optional(),
  height: z.number().int().positive('높이는 양의 정수여야 합니다'),
});

type PageHeaderFormData = z.infer<typeof pageHeaderFormSchema>;

const INITIAL_NAME = '';
const INITIAL_DESCRIPTION = '';
const INITIAL_HEIGHT = 10;

type PageHeaderFormProps = {
  /** null = adding new, string = editing existing */
  selectedUid: string | null;
  pageStructs: PageStructListResponse['items'];
  onCancel: () => void;
  /** Called after successful save or delete, to refresh the list */
  onSaved: () => Promise<void>;
};

export function PageHeaderForm({
  selectedUid,
  pageStructs,
  onCancel,
  onSaved,
}: PageHeaderFormProps): React.ReactElement {
  const { mediaUid, medias } = useWorkspace();

  const [formMediaUid, setFormMediaUid] = React.useState('');
  const [formPageStructUid, setFormPageStructUid] = React.useState('');
  const [formName, setFormName] = React.useState(INITIAL_NAME);
  const [formDescription, setFormDescription] = React.useState(INITIAL_DESCRIPTION);
  const [formHeight, setFormHeight] = React.useState(INITIAL_HEIGHT);
  useSelectDefault(formMediaUid, setFormMediaUid, medias.map((m) => ({ value: m.uid })));
  useSelectDefault(formPageStructUid, setFormPageStructUid, pageStructs.map((ps) => ({ value: ps.uid })));

  const [formError, setFormError] = React.useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string[]>>({});
  const [submitting, setSubmitting] = React.useState(false);
  const [deleteAlertOpen, setDeleteAlertOpen] = React.useState(false);
  const [loadingHeader, setLoadingHeader] = React.useState(false);
  /**
   * LayoutEditor에서 편집 결과를 동기화하는 ref.
   * onDocumentDataChange 콜백으로 업데이트되며, 리렌더를 트리거하지 않는다.
   * 저장 시점에 current 값을 읽어서 사용한다.
   */
  const documentDataRef = React.useRef<DocumentData | null>(null);
  /**
   * LayoutEditor에 주입하는 초기 데이터 (state).
   * form 입력 변경 시 기존 편집 내용(documentDataRef)을 머지한 새 객체를 생성하여
   * LayoutEditor가 이를 감지하고 내부 상태를 갱신하도록 한다.
   */
  const [initialDocumentData, setInitialDocumentData] = React.useState<DocumentData | null>(null);

  React.useEffect(() => {
    if (selectedUid === null) {
      const currentMediaUid = mediaUid ?? '';
      setFormMediaUid(currentMediaUid);
      const firstPageStruct = pageStructs.find((ps) => ps.mediaUid === currentMediaUid);
      setFormPageStructUid(firstPageStruct?.uid ?? '');
      setFormName(INITIAL_NAME);
      setFormDescription(INITIAL_DESCRIPTION);
      setFormHeight(INITIAL_HEIGHT);
      documentDataRef.current = null;
      setInitialDocumentData(null);
      setFormError(null);
      setFieldErrors({});
      setDeleteAlertOpen(false);
      setLoadingHeader(false);
      return;
    }

    let cancelled = false;
    setLoadingHeader(true);
    setFormError(null);
    setFieldErrors({});
    setDeleteAlertOpen(false);
    void (async () => {
      try {
        const result = await fetchApi<PageHeaderResponse>(`/planner/page-header/${selectedUid}`);
        if (cancelled || !result) return;
        setFormMediaUid(result.mediaUid);
        setFormPageStructUid(result.pageStructUid ?? '');
        setFormName(result.name);
        setFormDescription(result.description ?? '');
        setFormHeight(result.height);

        const storedData = await fetchBlob(`/storage/header/${selectedUid}`);
        if (cancelled) return;
        const parsed = JSON.parse(new TextDecoder().decode(storedData)) as DocumentData;
        documentDataRef.current = parsed;
        setInitialDocumentData(parsed);
      } catch (err) {
        if (!cancelled) {
          const message =
            err instanceof ApiError
              ? `면머리를 불러올 수 없습니다. (HTTP ${err.status})`
              : '면머리를 불러올 수 없습니다.';
          setFormError(message);
        }
      } finally {
        if (!cancelled) {
          setLoadingHeader(false);
        }
      }
    })();

    return () => { cancelled = true; };
  }, [selectedUid, mediaUid]);

  const selectedPageStruct = React.useMemo(() => {
    return pageStructs.find((ps) => ps.uid === formPageStructUid) ?? null;
  }, [pageStructs, formPageStructUid]);

  /**
   * 지면구조 또는 높이가 변경되면 initialDocumentData를 갱신한다.
   * - 새 면머리 추가 모드: 지면구조가 변경되면 기존 편집 내용을 버리고 완전히 새로 생성한다.
   * - 높이만 변경되면 기존 편집 내용을 보존하고 header box 높이만 갱신한다.
   * - 편집 모드: 높이 변경 시 기존 편집 내용을 보존하고 header box 높이만 갱신한다.
   *   지면구조/매체 변경은 편집 모드에서 비활성화되어 있으므로 발생하지 않는다.
   */
  const prevPageStructUidRef = React.useRef(formPageStructUid);
  React.useEffect(() => {
    if (!selectedPageStruct) {
      documentDataRef.current = null;
      setInitialDocumentData(null);
      return;
    }

    const isNew = selectedUid === null;

    if (isNew && prevPageStructUidRef.current !== formPageStructUid) {
      prevPageStructUidRef.current = formPageStructUid;
      documentDataRef.current = null;
    }

    const current = documentDataRef.current;
    if (current) {
      const children = Array.isArray(current.children)
        ? current.children.map((child) =>
          child.type === 'box' && child.role === 'header'
            ? { ...child, height: formHeight }
            : child,
        )
        : current.children;
      const merged = { ...current, children };
      documentDataRef.current = merged;
      setInitialDocumentData(merged);
    } else {
      const editableWidth = selectedPageStruct.data.width - selectedPageStruct.data.paddingLeft - selectedPageStruct.data.paddingRight;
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
        children: [{
          type: 'box',
          id: genUUID(),
          role: 'header',
          position: 'absolute',
          left: selectedPageStruct.data.paddingLeft,
          top: selectedPageStruct.data.paddingTop,
          width: editableWidth,
          height: formHeight,
        }],
      };
      documentDataRef.current = data;
      setInitialDocumentData(data);
    }
  }, [selectedPageStruct, formHeight, formPageStructUid, selectedUid]);

  /**
   * LayoutEditor에서 문서 데이터가 변경될 때 호출되는 콜백.
   * 편집 결과를 ref에 동기화한다. 저장 시점에 ref.current를 읽어서 사용한다.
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

      const payload: PageHeaderFormData = {
        mediaUid: formMediaUid,
        pageStructUid: formPageStructUid,
        name: formName,
        height: formHeight,
        ...(formDescription !== '' ? { description: formDescription } : {}),
      };

      const result = pageHeaderFormSchema.safeParse(payload);
      if (!result.success) {
        const errors = result.error.flatten().fieldErrors as Record<string, string[]>;
        setFieldErrors(errors);
        return;
      }

      setSubmitting(true);
      try {
        if (selectedUid) {
          await fetchApi<PageHeaderResponse>(`/planner/page-header/${selectedUid}`, {
            method: 'PATCH',
            body: JSON.stringify({
              pageStructUid: result.data.pageStructUid,
              name: result.data.name,
              height: result.data.height,
              ...(result.data.description !== undefined && result.data.description !== ''
                ? { description: result.data.description }
                : { description: null }),
              documentData: documentDataRef.current ?? {},
            }),
          });
        } else {
          await fetchApi<PageHeaderResponse>('/planner/page-header', {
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
    [formMediaUid, formPageStructUid, formName, formDescription, formHeight, selectedUid, onSaved, onCancel],
  );

  const handleDelete = React.useCallback(async (): Promise<void> => {
    if (!selectedUid) return;

    setSubmitting(true);
    try {
      await fetchApi(`/planner/page-header/${selectedUid}`, { method: 'DELETE' });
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
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold">
          {selectedUid ? '면머리 수정' : '면머리 추가'}
        </h2>
      </div>

      {formError && (
        <div className="rounded-md border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {formError}
        </div>
      )}

      {loadingHeader ? (
        <div className="flex flex-1 items-center justify-center text-muted-foreground">
          불러오는 중...
        </div>
      ) : (
        <div className="flex flex-row gap-4 flex-1 min-h-0">
          <form
            id="page-header-form"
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
              <Label htmlFor="name">
                이름 <span className="text-destructive">*</span>
              </Label>
              <Input
                id="name"
                value={formName}
                onChange={(e) => setFormName(e.target.value)}
                placeholder="면머리 이름을 입력하세요"
                aria-invalid={fieldErrors.name !== undefined ? 'true' : 'false'}
              />
              {fieldErrors.name && (
                <p className="text-sm text-destructive">{fieldErrors.name.join(', ')}</p>
              )}
            </div>

            <div className="grid gap-2">
              <Label htmlFor="height">
                높이 <span className="text-destructive">*</span>
              </Label>
              <UnitInput
                id="height"
                value={formHeight}
                onChange={(e) => setFormHeight(Number(e.target.value))}
                unit="mm"
                min={1}
              />
              {fieldErrors.height && (
                <p className="text-sm text-destructive">{fieldErrors.height.join(', ')}</p>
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

            <div className="mt-auto rounded-lg border bg-muted/30 p-4">
              <p className="mb-3 text-sm font-semibold text-foreground">치환 키</p>
              <div className="grid grid-cols-1 gap-x-4 gap-y-2">
                {[
                  ['$PG$', '면 번호'],
                  ['$SEC$', '섹션명'],
                  ['$SECPG$', '섹션면 번호'],
                  ['$EDT$', '판명'],
                  ['$TITLE$', '면명'],
                  ['$PNUM$', '제호'],
                  ['$PYY$', '게재년'],
                  ['$PMM$', '게재월'],
                  ['$PDD$', '게재일'],
                ].map(([key, label]) => (
                  <div key={key} className="flex items-center gap-2">
                    <kbd className="inline-flex min-w-[4.5rem] items-center justify-center rounded border border-border bg-background px-1.5 py-0.5 font-mono text-xs font-medium tracking-wide text-foreground shadow-sm">
                      {key}
                    </kbd>
                    <span className="text-sm text-muted-foreground">{label}</span>
                  </div>
                ))}
              </div>
              <p className="mt-3 text-xs text-muted-foreground">텍스트에 키를 입력하면 지면 생성 시 실제 값으로 치환됩니다.</p>
            </div>
          </form>

          {initialDocumentData ? (
            <LayoutEditor
              initialDocumentData={initialDocumentData}
              onDocumentDataChange={handleDocumentDataChange}
              role="header"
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

      {!loadingHeader && (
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
          <Button type="submit" form="page-header-form" disabled={submitting}>
            {submitting ? '저장 중...' : '저장'}
          </Button>
        </div>
      )}

      {selectedUid && (
        <AlertDialog open={deleteAlertOpen} onOpenChange={setDeleteAlertOpen}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>면머리 삭제</AlertDialogTitle>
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