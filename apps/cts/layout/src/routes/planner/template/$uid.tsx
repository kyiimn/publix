import * as React from 'react';
import { createFileRoute, redirect, useNavigate } from '@tanstack/react-router';
import { z } from 'zod';

import type {
  PageTemplateResponse,
  PageHeaderListResponse,
} from '@publix/cts-dto';
import { useWorkspace } from '@/contexts/workspace-context';
import { fetchApi, fetchBlob, ApiError, buildQueryString } from '@publix/core';
import {
  Button,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Label,
  Input,
  Textarea,
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  useSaveRouteSearch,
  useSelectDefault,
} from '@publix/ui';
import { LayoutEditor, type LayoutEditorHandle } from '@publix/layout-editor';
import { CTS_LAYOUT_FEATURES } from '@/lib/cts-layout-features';
import {
  buildEditorPanels,
  buildDefaultSidebarTab,
  PageInfoProvider,
  savePagePatternForMedia,
  type PageInfo,
} from '@/components/panels';
import type { DocumentData } from 'layout-element/react';
import { useUnsavedChangesGuard } from '@/hooks/use-unsaved-changes-guard';

const pageTemplateFormSchema = z.object({
  mediaUid: z.string().uuid('매체를 선택하세요'),
  pageHeaderUid: z.string().uuid('면머리를 선택하세요'),
  title: z.string().min(1, '이름을 입력하세요').max(128, '이름은 128자 이하여야 합니다'),
  description: z.string().max(4096, '설명은 4096자 이하여야 합니다').optional(),
});

type PageTemplateFormData = z.infer<typeof pageTemplateFormSchema>;

const INITIAL_TITLE = '';
const INITIAL_DESCRIPTION = '';

/**
 * `/planner/template/$uid` 라우트 params 검증.
 *
 * `uid`는 `new` 또는 UUID 형식이어야 한다. `new`는 새 템플릿 작성 모드,
 * UUID는 기존 템플릿 수정 모드로 동작한다.
 */
const templateUidParamsSchema = z.object({
  uid: z.union([
    z.literal('new'),
    z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, 'Invalid UUID'),
  ]),
});

export const Route = createFileRoute('/planner/template/$uid')({
  params: {
    parse: (params) => {
      const parsed = templateUidParamsSchema.safeParse(params);
      if (!parsed.success) return false;
      return parsed.data;
    },
    stringify: ({ uid }) => ({ uid }),
  },
  beforeLoad: ({ context }) => {
    if (context.auth.isLoading) return;
    const { isAdmin, isPlanner } = context.auth.user ?? {};
    if (isAdmin !== true && isPlanner !== true) {
      throw redirect({ to: '/' });
    }
  },
  component: TemplateFormPage,
});

function TemplateFormPage(): React.ReactElement {
  useSaveRouteSearch();
  const { uid } = Route.useParams();
  const navigate = useNavigate();
  const { mediaUid: workspaceMediaUid, medias } = useWorkspace();

  // `new` → 새 템플릿 작성, 그 외 UUID → 기존 템플릿 수정
  const selectedUid: string | null = uid === 'new' ? null : uid;

  // ── 폼 필드 state ──────────────────────────────────────────────────────
  const [formMediaUid, setFormMediaUid] = React.useState('');
  const [formPageHeaderUid, setFormPageHeaderUid] = React.useState('');
  const [formTitle, setFormTitle] = React.useState(INITIAL_TITLE);
  const [formDescription, setFormDescription] = React.useState(INITIAL_DESCRIPTION);

  const [pageHeaders, setPageHeaders] = React.useState<PageHeaderListResponse['items']>([]);

  useSelectDefault(formMediaUid, setFormMediaUid, medias.map((m) => ({ value: m.uid })));
  useSelectDefault(formPageHeaderUid, setFormPageHeaderUid, pageHeaders.map((ph) => ({ value: ph.uid })));

  // ── 폼 메타 state ─────────────────────────────────────────────────────
  const [formError, setFormError] = React.useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string[]>>({});
  const [submitting, setSubmitting] = React.useState(false);
  const [deleteAlertOpen, setDeleteAlertOpen] = React.useState(false);
  const [loadingTemplate, setLoadingTemplate] = React.useState(false);

  const editorRef = React.useRef<LayoutEditorHandle>(null);

  // ── LayoutEditor 데이터 ────────────────────────────────────────────────
  // - injectedPageData: 서버에서 불러온(또는 면머리에서 생성한) 초기 데이터. 저장 baseline.
  // - isDirty: LayoutEditor의 onDirtyChange로 갱신되는 dirty flag.
  const [injectedPageData, setInjectedPageData] =
    React.useState<DocumentData | null>(null);
  const [isDirty, setIsDirty] = React.useState(false);

  // ── 면머리 목록 로드 ──────────────────────────────────────────────────
  // 편집 모드에서는 레코드의 매체를 기준으로 조회한다 — 작업공간 매체 전환이
  // 목록을 교체해 selectedPageHeader가 사라지면 편집 내용이 지워진다.
  const headerMediaUid = selectedUid === null ? (workspaceMediaUid ?? '') : formMediaUid;
  React.useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const qs = buildQueryString({
          ...(headerMediaUid ? { mediaUid: headerMediaUid } : {}),
        });
        const result = await fetchApi<PageHeaderListResponse>(`/code/page-header${qs}`);
        if (!cancelled && result) {
          setPageHeaders(result.items);
        }
      } catch {
        if (!cancelled) setPageHeaders([]);
      }
    })();
    return () => { cancelled = true; };
  }, [headerMediaUid]);

  // ── 새 템플릿 기본값 — 작업공간 매체 전환 시 재설정 ──────────────────
  React.useEffect(() => {
    if (selectedUid !== null) return;
    const currentMediaUid = workspaceMediaUid ?? '';
    setFormMediaUid(currentMediaUid);
    setFormPageHeaderUid('');
    setFormTitle(INITIAL_TITLE);
    setFormDescription(INITIAL_DESCRIPTION);
    setInjectedPageData(null);
    setIsDirty(false);
    setFormError(null);
    setFieldErrors({});
    setDeleteAlertOpen(false);
    setLoadingTemplate(false);
  }, [selectedUid, workspaceMediaUid]);

  // ── 기존 템플릿 로드 — selectedUid에만 의존한다 ────────────────────────
  // 매체 전환까지 dep에 넣으면 로드가 재실행되어 편집 내용을 조용히 덮어쓴다.
  React.useEffect(() => {
    if (selectedUid === null) return;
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
        setFormPageHeaderUid(result.pageHeaderUid);
        setFormTitle(result.title);
        setFormDescription(result.description ?? '');

        const storedData = await fetchBlob(`/storage/template/${selectedUid}`);
        if (cancelled) return;
        const parsed = JSON.parse(new TextDecoder().decode(storedData)) as DocumentData;
        setInjectedPageData(parsed);
        setIsDirty(false);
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
  }, [selectedUid]);

  // ── 새 템플릿의 초기 지면 데이터 ──────────────────────────────────────
  // 선택한 면머리의 storage 파일이 지면구조 기하정보 + role="header" 프레임을
  // 모두 담고 있으므로, 이를 그대로 템플릿 편집의 baseline으로 사용한다.
  // header 프레임은 `role="template"` 모드에서 보호되어 잠긴다.
  React.useEffect(() => {
    if (selectedUid !== null) return;
    if (!formPageHeaderUid) {
      setInjectedPageData(null);
      setIsDirty(false);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const buf = await fetchBlob(`/storage/header/${formPageHeaderUid}`);
        if (cancelled) return;
        const parsed = JSON.parse(new TextDecoder().decode(buf)) as DocumentData;
        setInjectedPageData(parsed);
        setIsDirty(false);
      } catch (err) {
        if (!cancelled) {
          const message =
            err instanceof ApiError
              ? `면머리를 불러올 수 없습니다. (HTTP ${err.status})`
              : '면머리를 불러올 수 없습니다.';
          setFormError(message);
          setInjectedPageData(null);
        }
      }
    })();
    return () => { cancelled = true; };
  }, [selectedUid, formPageHeaderUid]);

  const handleDirtyChange = React.useCallback((): void => {
    setIsDirty(true);
  }, []);

  // ── confirm on leave ─────────────────────────────────────────────────
  const isClosingRef = React.useRef(false);
  const ConfirmDialog = useUnsavedChangesGuard({
    isDirty: isDirty,
    isClosingRef,
    title: '저장하지 않은 변경사항이 있습니다',
    description: '저장하지 않고 이동하면 변경사항이 손실됩니다.',
  });

  // ── 저장 / 삭제 후 list로 이동 ────────────────────────────────────────
  const goToList = React.useCallback((): void => {
    isClosingRef.current = true;
    void navigate({ to: '/planner/template' });
  }, [navigate]);

  // ── 저장 ──────────────────────────────────────────────────────────────
  const handleSubmit = React.useCallback(
    async (event?: React.FormEvent): Promise<void> => {
      if (event) {
        event.preventDefault();
      }
      setFormError(null);
      setFieldErrors({});

      const payload: PageTemplateFormData = {
        mediaUid: formMediaUid,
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
        const pageData = editorRef.current?.getPageData() ?? {};
        const body = selectedUid
          ? JSON.stringify({
            pageHeaderUid: result.data.pageHeaderUid,
            title: result.data.title,
            ...(result.data.description !== undefined && result.data.description !== ''
              ? { description: result.data.description }
              : { description: null }),
            pageData: pageData,
          })
          : JSON.stringify({
            ...result.data,
            pageData: pageData,
          });

        if (selectedUid) {
          await fetchApi<PageTemplateResponse>(`/planner/page-template/${selectedUid}`, {
            method: 'PATCH',
            body,
          });
        } else {
          await fetchApi<PageTemplateResponse>('/planner/page-template', {
            method: 'POST',
            body,
          });
        }
        goToList();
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
    [
      formMediaUid, formPageHeaderUid, formTitle, formDescription,
      selectedUid, goToList,
    ],
  );

  // ── 삭제 ──────────────────────────────────────────────────────────────
  const handleDelete = React.useCallback(async (): Promise<void> => {
    if (!selectedUid) return;

    setSubmitting(true);
    try {
      await fetchApi(`/planner/page-template/${selectedUid}`, { method: 'DELETE' });
      goToList();
    } catch (err) {
      const message =
        err instanceof ApiError
          ? err.message || `삭제 중 오류가 발생했습니다. (HTTP ${err.status})`
          : '삭제 중 오류가 발생했습니다.';
      setFormError(message);
    } finally {
      setSubmitting(false);
    }
  }, [selectedUid, goToList]);

  // ── 취소 (명시적 이탈) ───────────────────────────────────────────────
  const cancelEdit = React.useCallback((): void => {
    if (isDirty) {
      void navigate({ to: '/planner/template' });
    } else {
      goToList();
    }
  }, [isDirty, navigate, goToList]);

  const templatePageInfo = React.useMemo<PageInfo>(
    () => (formMediaUid ? { mediaUid: formMediaUid } : {}),
    [formMediaUid],
  );

  return (
    <div className="flex flex-col gap-4 w-full flex-1 min-h-0">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold">
          {selectedUid ? '템플릿 수정' : '템플릿 추가'}
        </h2>
      </div>

      {formError && (
        <div className="border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {formError}
        </div>
      )}

      {loadingTemplate ? (
        <div className="flex flex-1 items-center justify-center text-muted-foreground">
          불러오는 중...
        </div>
      ) : (
        <div className="flex flex-row gap-4 flex-1 min-h-0">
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
              <Label htmlFor="pageHeaderUid">
                면머리 <span className="text-destructive">*</span>
              </Label>
              <Select
                value={formPageHeaderUid}
                onValueChange={(value) => setFormPageHeaderUid(value ?? '')}
                disabled={!formMediaUid || selectedUid !== null}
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

          {injectedPageData ? (
            <PageInfoProvider value={templatePageInfo}>
              <LayoutEditor
                ref={editorRef}
                initialPageData={injectedPageData}
                onDirtyChange={handleDirtyChange}
                role="template"
                onSavePattern={(req): Promise<void> => savePagePatternForMedia(formMediaUid || undefined, req)}
                className="flex-1"
                panels={buildEditorPanels('template')}
                defaultSidebarTab={buildDefaultSidebarTab('template')}
                features={CTS_LAYOUT_FEATURES}
              />
            </PageInfoProvider>
          ) : (
            <div className="flex flex-1 items-center justify-center min-w-0 border border-dashed bg-muted/50">
              <span className="text-muted-foreground">면머리를 선택하면 편집 영역이 표시됩니다</span>
            </div>
          )}
        </div>
      )}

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

      {ConfirmDialog}
    </div>
  );
}
