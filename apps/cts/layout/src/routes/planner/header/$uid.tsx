import * as React from 'react';
import { createFileRoute, redirect, useNavigate } from '@tanstack/react-router';
import { z } from 'zod';

import type {
  PageHeaderResponse,
  PageStructListResponse,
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
  UnitInput,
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
} from '@publix/ui';
import { LayoutEditor, type LayoutEditorHandle } from '@publix/layout-editor';
import {
  buildEditorPanels,
  buildDefaultSidebarTab,
  PageInfoProvider,
  savePagePatternForMedia,
  type PageInfo,
} from '@/components/panels';
import { genUUID, type DocumentData } from 'layout-element/react';
import { useSelectDefault } from '@publix/ui';
import { useUnsavedChangesGuard } from '@/hooks/use-unsaved-changes-guard';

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

/**
 * `/planner/header/$uid` 라우트 params 검증.
 *
 * `uid`는 `new` 또는 UUID 형식이어야 한다. `new`는 새 면머리 작성 모드,
 * UUID는 기존 면머리 수정 모드로 동작한다.
 */
const headerUidParamsSchema = z.object({
  uid: z.union([
    z.literal('new'),
    z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, 'Invalid UUID'),
  ]),
});

export const Route = createFileRoute('/planner/header/$uid')({
  params: {
    parse: (params) => {
      const parsed = headerUidParamsSchema.safeParse(params);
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
  component: HeaderFormPage,
});

function HeaderFormPage(): React.ReactElement {
  useSaveRouteSearch();
  const { uid } = Route.useParams();
  const navigate = useNavigate();
  const { mediaUid: workspaceMediaUid, medias } = useWorkspace();

  // `new` → 새 면머리 작성, 그 외 UUID → 기존 면머리 수정
  const selectedUid: string | null = uid === 'new' ? null : uid;

  // ── 폼 필드 state ──────────────────────────────────────────────────────
  const [formMediaUid, setFormMediaUid] = React.useState('');
  const [formPageStructUid, setFormPageStructUid] = React.useState('');
  const [formName, setFormName] = React.useState(INITIAL_NAME);
  const [formDescription, setFormDescription] = React.useState(INITIAL_DESCRIPTION);
  const [formHeight, setFormHeight] = React.useState(INITIAL_HEIGHT);

  const [pageStructs, setPageStructs] = React.useState<PageStructListResponse['items']>([]);

  useSelectDefault(formMediaUid, setFormMediaUid, medias.map((m) => ({ value: m.uid })));
  useSelectDefault(formPageStructUid, setFormPageStructUid, pageStructs.map((ps) => ({ value: ps.uid })));

  // ── 폼 메타 state ─────────────────────────────────────────────────────
  const [formError, setFormError] = React.useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string[]>>({});
  const [submitting, setSubmitting] = React.useState(false);
  const [deleteAlertOpen, setDeleteAlertOpen] = React.useState(false);
  const [loadingHeader, setLoadingHeader] = React.useState(false);

  const editorRef = React.useRef<LayoutEditorHandle>(null);

  // ── LayoutEditor 데이터 ────────────────────────────────────────────────
  // - injectedPageData: 서버에서 불러온(또는 새로 생성한) 초기 데이터. 저장 baseline.
  // - isDirty: LayoutEditor의 onDirtyChange로 갱신되는 dirty flag.
  const [injectedPageData, setInjectedPageData] =
    React.useState<DocumentData | null>(null);
  const [isDirty, setIsDirty] = React.useState(false);

  // ── 페이지 구조 목록 로드 ────────────────────────────────────────────
  // 편집 모드에서는 레코드의 매체를 기준으로 조회한다 — 작업공간 매체 전환이
  // 목록을 교체해 selectedPageStruct가 사라지면 편집 내용이 지워진다.
  const structMediaUid = selectedUid === null ? (workspaceMediaUid ?? '') : formMediaUid;
  React.useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const qs = buildQueryString({
          ...(structMediaUid ? { mediaUid: structMediaUid } : {}),
        });
        const result = await fetchApi<PageStructListResponse>(`/code/page-struct${qs}`);
        if (!cancelled && result) {
          setPageStructs(result.items);
        }
      } catch {
        if (!cancelled) setPageStructs([]);
      }
    })();
    return () => { cancelled = true; };
  }, [structMediaUid]);

  // ── 새 면머리 기본값 — 작업공간 매체 전환 시 재설정 ──────────────────
  React.useEffect(() => {
    if (selectedUid !== null) return;
    const currentMediaUid = workspaceMediaUid ?? '';
    setFormMediaUid(currentMediaUid);
    const firstPageStruct = pageStructs.find((ps) => ps.mediaUid === currentMediaUid);
    setFormPageStructUid(firstPageStruct?.uid ?? '');
    setFormName(INITIAL_NAME);
    setFormDescription(INITIAL_DESCRIPTION);
    setFormHeight(INITIAL_HEIGHT);
    setInjectedPageData(null);
    setIsDirty(false);
    setFormError(null);
    setFieldErrors({});
    setDeleteAlertOpen(false);
    setLoadingHeader(false);
  }, [selectedUid, workspaceMediaUid]);

  // ── 기존 면머리 로드 — selectedUid에만 의존한다 ────────────────────────
  // 매체 전환까지 dep에 넣으면 로드가 재실행되어 편집 내용을 조용히 덮어쓴다.
  React.useEffect(() => {
    if (selectedUid === null) return;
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
        setInjectedPageData(parsed);
        setIsDirty(false);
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
  }, [selectedUid]);

  // `pageStructs`가 비동기로 로드된 뒤 새 면머리 모드의 기본 지면구조를 잡기 위한 보정.
  React.useEffect(() => {
    if (selectedUid !== null) return;
    if (formPageStructUid) return;
    const currentMediaUid = workspaceMediaUid ?? '';
    const firstPageStruct = pageStructs.find((ps) => ps.mediaUid === currentMediaUid);
    if (firstPageStruct) {
      setFormPageStructUid(firstPageStruct.uid);
    }
  }, [pageStructs, selectedUid, workspaceMediaUid, formPageStructUid]);

  const selectedPageStruct = React.useMemo(() => {
    return pageStructs.find((ps) => ps.uid === formPageStructUid) ?? null;
  }, [pageStructs, formPageStructUid]);

  // ── 지면구조/높이 변경 → initialPageData 갱신 ────────────────────
  /**
   * 지면구조 또는 높이가 변경되면 initialPageData를 갱신한다.
   * - 새 면머리 추가 모드: 지면구조가 변경되면 기존 편집 내용을 버리고 완전히 새로 생성한다.
   * - 높이만 변경되면 기존 편집 내용을 보존하고 header frame 높이만 갱신한다.
   * - 편집 모드: 높이 변경 시 기존 편집 내용을 보존하고 header frame 높이만 갱신한다.
   *   지면구조/매체 변경은 편집 모드에서 비활성화되어 있으므로 발생하지 않는다.
   */
  const prevPageStructUidRef = React.useRef(formPageStructUid);
  React.useEffect(() => {
    if (!selectedPageStruct) {
      setInjectedPageData(null);
      setIsDirty(false);
      return;
    }

    const isNew = selectedUid === null;

    if (isNew && prevPageStructUidRef.current !== formPageStructUid) {
      prevPageStructUidRef.current = formPageStructUid;
      setInjectedPageData(null);
      setIsDirty(false);
    }

    // 엔진은 리소스 주입 전까지 기본 빈 문서를 반환한다. 이 시점에 엔진
    // 데이터를 병합하면 로드된(또는 생성된) 내용을 빈 문서로 덮어쓴다 —
    // 주입 전에는 React 상태의 injectedPageData를 기존 내용으로 병합한다.
    const current = editorRef.current?.getPageData() ?? null;
    const hasContent = current !== null && (current.pages?.[0]?.children?.length ?? 0) > 0;
    const base = hasContent ? current : injectedPageData;

    if (base === null) {
      const editableWidth = selectedPageStruct.data.width - selectedPageStruct.data.paddingLeft - selectedPageStruct.data.paddingRight;
      const pageGeom = {
        width: selectedPageStruct.data.width,
        height: selectedPageStruct.data.height,
        paddingTop: selectedPageStruct.data.paddingTop,
        paddingBottom: selectedPageStruct.data.paddingBottom,
        paddingLeft: selectedPageStruct.data.paddingLeft,
        paddingRight: selectedPageStruct.data.paddingRight,
        columns: selectedPageStruct.data.columns,
        gap: selectedPageStruct.data.gap,
        paragraphStyle: selectedPageStruct.data.paragraphStyle,
        textStyle: selectedPageStruct.data.textStyle,
      };
      const data: DocumentData = {
        ...pageGeom,
        pageStart: 'right',
        spreadPages: 1,
        pages: [{
          ...pageGeom,
          children: [{
            type: 'frame',
            id: genUUID(),
            role: 'header',
            position: 'absolute',
            left: selectedPageStruct.data.paddingLeft,
            top: selectedPageStruct.data.paddingTop,
            width: editableWidth,
            height: formHeight,
          }],
        }],
      };
      setInjectedPageData(data);
      setIsDirty(false);
    } else {
      const editableWidth = selectedPageStruct.data.width - selectedPageStruct.data.paddingLeft - selectedPageStruct.data.paddingRight;
      const page = base.pages?.[0];
      const children = Array.isArray(page?.children)
        ? page.children.map((child) =>
          child.type === 'frame' && child.role === 'header'
            ? { ...child, left: selectedPageStruct.data.paddingLeft, width: editableWidth, height: formHeight }
            : child,
        )
        : (page?.children ?? []);
      const merged: DocumentData = {
        ...base,
        width: selectedPageStruct.data.width,
        height: selectedPageStruct.data.height,
        paddingTop: selectedPageStruct.data.paddingTop,
        paddingBottom: selectedPageStruct.data.paddingBottom,
        paddingLeft: selectedPageStruct.data.paddingLeft,
        paddingRight: selectedPageStruct.data.paddingRight,
        columns: selectedPageStruct.data.columns,
        gap: selectedPageStruct.data.gap,
        paragraphStyle: selectedPageStruct.data.paragraphStyle,
        textStyle: selectedPageStruct.data.textStyle,
        pages: [{
          ...(page ?? {}),
          width: selectedPageStruct.data.width,
          height: selectedPageStruct.data.height,
          paddingTop: selectedPageStruct.data.paddingTop,
          paddingBottom: selectedPageStruct.data.paddingBottom,
          paddingLeft: selectedPageStruct.data.paddingLeft,
          paddingRight: selectedPageStruct.data.paddingRight,
          columns: selectedPageStruct.data.columns,
          gap: selectedPageStruct.data.gap,
          paragraphStyle: selectedPageStruct.data.paragraphStyle,
          textStyle: selectedPageStruct.data.textStyle,
          children,
        }],
      };
      setInjectedPageData(merged);
      // 주의: 병합은 편집 내용을 보존하는 경로다 — dirty를 소거하면
      // 이후 이탈 시 변경사항이 확인 없이 소실된다. 소거하지 않는다.
    }
  }, [selectedPageStruct, formHeight, formPageStructUid, selectedUid]);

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
    void navigate({ to: '/planner/header' });
  }, [navigate]);

  // ── 저장 ──────────────────────────────────────────────────────────────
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
        const pageData = editorRef.current?.getPageData() ?? {};
        const body = selectedUid
          ? JSON.stringify({
            pageStructUid: result.data.pageStructUid,
            name: result.data.name,
            height: result.data.height,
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
          await fetchApi<PageHeaderResponse>(`/planner/page-header/${selectedUid}`, {
            method: 'PATCH',
            body,
          });
        } else {
          await fetchApi<PageHeaderResponse>('/planner/page-header', {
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
      formMediaUid, formPageStructUid, formName, formDescription, formHeight,
      selectedUid, goToList,
    ],
  );

  // ── 삭제 ──────────────────────────────────────────────────────────────
  const handleDelete = React.useCallback(async (): Promise<void> => {
    if (!selectedUid) return;

    setSubmitting(true);
    try {
      await fetchApi(`/planner/page-header/${selectedUid}`, { method: 'DELETE' });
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
      void navigate({ to: '/planner/header' });
    } else {
      goToList();
    }
  }, [isDirty, navigate, goToList]);

  const headerPageInfo = React.useMemo<PageInfo>(
    () => (formMediaUid ? { mediaUid: formMediaUid } : {}),
    [formMediaUid],
  );

  return (
    <div className="flex flex-col gap-4 w-full flex-1 min-h-0">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold">
          {selectedUid ? '면머리 수정' : '면머리 추가'}
        </h2>
      </div>

      {formError && (
        <div className="border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive">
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

            <div className="mt-auto border bg-muted/30 p-4">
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
                    <kbd className="inline-flex min-w-18 items-center justify-center rounded border border-border bg-background px-1.5 py-0.5 font-mono text-xs font-medium tracking-wide text-foreground shadow-sm">
                      {key}
                    </kbd>
                    <span className="text-sm text-muted-foreground">{label}</span>
                  </div>
                ))}
              </div>
              <p className="mt-3 text-xs text-muted-foreground">텍스트에 키를 입력하면 지면 생성 시 실제 값으로 치환됩니다.</p>
            </div>
          </form>

          {injectedPageData ? (
            <PageInfoProvider value={headerPageInfo}>
              <LayoutEditor
                ref={editorRef}
                initialPageData={injectedPageData}
                onDirtyChange={handleDirtyChange}
                role="header"
                onSavePattern={(req): Promise<void> => savePagePatternForMedia(formMediaUid || undefined, req)}
                className="flex-1"
                panels={buildEditorPanels('header')}
                defaultSidebarTab={buildDefaultSidebarTab('header')}
                features={{ styleAndColorEditing: process.env.NODE_ENV !== 'production' }}
              />
            </PageInfoProvider>
          ) : (
            <div className="flex flex-1 items-center justify-center min-w-0 border border-dashed bg-muted/50">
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

      {ConfirmDialog}
    </div>
  );
}