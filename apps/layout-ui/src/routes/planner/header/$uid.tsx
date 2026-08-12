import * as React from 'react';
import { createFileRoute, redirect, useNavigate } from '@tanstack/react-router';
import { z } from 'zod';

import type {
  PageHeaderResponse,
  PageStructListResponse,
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
import { genUUID } from 'layout-element/react';
import type { DocumentData } from 'layout-element/react';
import { useSelectDefault } from '@/hooks/use-select-default';
import { useUnsavedChangesGuard } from '@/hooks/use-unsaved-changes-guard';
import { useSaveRouteSearch } from '@/contexts/route-search-memory-context';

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

  // ── LayoutEditor 데이터 ────────────────────────────────────────────────
  // dirty 추적을 위해 ref 대신 state를 사용한다.
  // - injectedDocumentData: 서버에서 불러온(또는 새로 생성한) 초기 데이터. 저장 baseline.
  // - latestDocumentData: LayoutEditor의 onDocumentDataChange로 갱신되는 현재 데이터.
  const [injectedDocumentData, setInjectedDocumentData] =
    React.useState<DocumentData | null>(null);
  const [latestDocumentData, setLatestDocumentData] =
    React.useState<DocumentData | null>(null);

  // ── 페이지 구조 목록 로드 ────────────────────────────────────────────
  React.useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const qs = buildQueryString({
          ...(workspaceMediaUid ? { mediaUid: workspaceMediaUid } : {}),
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
  }, [workspaceMediaUid]);

  // ── 폼 초기화 / 기존 면머리 로드 ──────────────────────────────────────
  React.useEffect(() => {
    if (selectedUid === null) {
      // 새 면머리 작성 모드
      const currentMediaUid = workspaceMediaUid ?? '';
      setFormMediaUid(currentMediaUid);
      const firstPageStruct = pageStructs.find((ps) => ps.mediaUid === currentMediaUid);
      setFormPageStructUid(firstPageStruct?.uid ?? '');
      setFormName(INITIAL_NAME);
      setFormDescription(INITIAL_DESCRIPTION);
      setFormHeight(INITIAL_HEIGHT);
      setInjectedDocumentData(null);
      setLatestDocumentData(null);
      setFormError(null);
      setFieldErrors({});
      setDeleteAlertOpen(false);
      setLoadingHeader(false);
      return;
    }

    // 기존 면머리 수정 모드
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
        setInjectedDocumentData(parsed);
        setLatestDocumentData(parsed);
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
  }, [selectedUid, workspaceMediaUid]);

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

  // ── 지면구조/높이 변경 → initialDocumentData 갱신 ────────────────────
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
      setInjectedDocumentData(null);
      setLatestDocumentData(null);
      return;
    }

    const isNew = selectedUid === null;

    if (isNew && prevPageStructUidRef.current !== formPageStructUid) {
      prevPageStructUidRef.current = formPageStructUid;
      setInjectedDocumentData(null);
      setLatestDocumentData(null);
    }

    const current = latestDocumentData;
    if (current) {
      const editableWidth = selectedPageStruct.data.width - selectedPageStruct.data.paddingLeft - selectedPageStruct.data.paddingRight;
      const children = Array.isArray(current.children)
        ? current.children.map((child) =>
          child.type === 'box' && child.role === 'header'
            ? { ...child, left: selectedPageStruct.data.paddingLeft, width: editableWidth, height: formHeight }
            : child,
        )
        : current.children;
      const merged: DocumentData = {
        ...current,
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
      };
      setInjectedDocumentData(merged);
      setLatestDocumentData(merged);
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
        paragraphStyle: selectedPageStruct.data.paragraphStyle,
        textStyle: selectedPageStruct.data.textStyle,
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
      setInjectedDocumentData(data);
      setLatestDocumentData(data);
    }
  }, [selectedPageStruct, formHeight, formPageStructUid, selectedUid]); // latestDocumentData 의도적 제외

  // ── LayoutEditor 변경 콜백 ───────────────────────────────────────────
  const handleDocumentDataChange = React.useCallback((data: DocumentData): void => {
    setLatestDocumentData(data);
  }, []);

  // ── dirty 계산 ───────────────────────────────────────────────────────
  const isFieldDirty = React.useMemo(() => {
    if (injectedDocumentData === null) return false;
    if (JSON.stringify(injectedDocumentData) !== JSON.stringify(latestDocumentData)) {
      return true;
    }
    return false;
  }, [injectedDocumentData, latestDocumentData]);

  // ── confirm on leave ─────────────────────────────────────────────────
  const isClosingRef = React.useRef(false);
  const ConfirmDialog = useUnsavedChangesGuard({
    isDirty: isFieldDirty,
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
        const body = selectedUid
          ? JSON.stringify({
              pageStructUid: result.data.pageStructUid,
              name: result.data.name,
              height: result.data.height,
              ...(result.data.description !== undefined && result.data.description !== ''
                ? { description: result.data.description }
                : { description: null }),
              documentData: latestDocumentData ?? {},
            })
          : JSON.stringify({
              ...result.data,
              documentData: latestDocumentData ?? {},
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
      selectedUid, latestDocumentData, goToList,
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
    goToList();
  }, [goToList]);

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

          {injectedDocumentData ? (
            <LayoutEditor
              initialDocumentData={injectedDocumentData}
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

      {ConfirmDialog}
    </div>
  );
}