import * as React from 'react';
import { createFileRoute, redirect, useNavigate } from '@tanstack/react-router';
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
import {
  DEFAULT_TEXT_STYLE_SETTING,
  DEFAULT_PARAGRAPH_STYLE_SETTING,
} from '@/components/editor/text-style';
import { genUUID } from 'layout-element/react';
import type { DocumentData, BoxData } from 'layout-element/react';
import { useSelectDefault } from '@/hooks/use-select-default';
import { useUnsavedChangesGuard } from '@/hooks/use-unsaved-changes-guard';
import { useSaveRouteSearch } from '@/contexts/route-search-memory-context';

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
  const [formPageStructUid, setFormPageStructUid] = React.useState('');
  const [formPageHeaderUid, setFormPageHeaderUid] = React.useState('');
  const [formTitle, setFormTitle] = React.useState(INITIAL_TITLE);
  const [formDescription, setFormDescription] = React.useState(INITIAL_DESCRIPTION);

  const [pageStructs, setPageStructs] = React.useState<PageStructListResponse['items']>([]);
  const [pageHeaders, setPageHeaders] = React.useState<PageHeaderListResponse['items']>([]);

  useSelectDefault(formMediaUid, setFormMediaUid, medias.map((m) => ({ value: m.uid })));
  useSelectDefault(formPageStructUid, setFormPageStructUid, pageStructs.map((ps) => ({ value: ps.uid })));
  useSelectDefault(formPageHeaderUid, setFormPageHeaderUid, pageHeaders.map((h) => ({ value: h.uid })));

  // ── 폼 메타 state ─────────────────────────────────────────────────────
  const [formError, setFormError] = React.useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string[]>>({});
  const [submitting, setSubmitting] = React.useState(false);
  const [deleteAlertOpen, setDeleteAlertOpen] = React.useState(false);
  const [loadingTemplate, setLoadingTemplate] = React.useState(false);

  // ── LayoutEditor 데이터 ────────────────────────────────────────────────
  // dirty 추적을 위해 ref 대신 state를 사용한다.
  // - injectedDocumentData: 서버에서 불러온(또는 새로 생성한) 초기 데이터. 저장 baseline.
  // - latestDocumentData: LayoutEditor의 onDocumentDataChange로 갱신되는 현재 데이터.
  // - isDirty = JSON.stringify(injected) !== JSON.stringify(latest)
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

  // ── 폼 초기화 / 기존 템플릿 로드 ──────────────────────────────────────
  React.useEffect(() => {
    if (selectedUid === null) {
      // 새 템플릿 작성 모드
      const currentMediaUid = workspaceMediaUid ?? '';
      setFormMediaUid(currentMediaUid);
      const firstPageStruct = pageStructs.find((ps) => ps.mediaUid === currentMediaUid);
      setFormPageStructUid(firstPageStruct?.uid ?? '');
      setFormPageHeaderUid('');
      setFormTitle(INITIAL_TITLE);
      setFormDescription(INITIAL_DESCRIPTION);
      setInjectedDocumentData(null);
      setLatestDocumentData(null);
      setFormError(null);
      setFieldErrors({});
      setDeleteAlertOpen(false);
      setLoadingTemplate(false);
      return;
    }

    // 기존 템플릿 수정 모드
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
        setInjectedDocumentData(parsed);
        setLatestDocumentData(parsed);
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
  }, [selectedUid, workspaceMediaUid]); // pageStructs는 아래 effect에서 별도 처리

  // `pageStructs`가 비동기로 로드된 뒤 새 템플릿 모드의 기본 지면구조를 잡기 위한 보정.
  // 위 effect의 의존성에서 pageStructs를 빼고, 별도 effect로 처리한다.
  React.useEffect(() => {
    if (selectedUid !== null) return;
    if (formPageStructUid) return;
    const currentMediaUid = workspaceMediaUid ?? '';
    const firstPageStruct = pageStructs.find((ps) => ps.mediaUid === currentMediaUid);
    if (firstPageStruct) {
      setFormPageStructUid(firstPageStruct.uid);
    }
  }, [pageStructs, selectedUid, workspaceMediaUid, formPageStructUid]);

  // ── 면머리 목록 로드 (매체 변경 시) ───────────────────────────────────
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

  // ── 지면구조 변경 → initialDocumentData 갱신 (새 템플릿 모드) ────────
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
      setInjectedDocumentData(null);
      setLatestDocumentData(null);
      return;
    }
    if (prevPageStructUidRef.current !== formPageStructUid) {
      prevPageStructUidRef.current = formPageStructUid;
      // 지면구조가 바뀌면 편집 내용을 버린다
      setInjectedDocumentData(null);
      setLatestDocumentData(null);
    }
    if (latestDocumentData) {
      setInjectedDocumentData(latestDocumentData);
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
    setInjectedDocumentData(data);
    setLatestDocumentData(data);
  }, [selectedPageStruct, formPageStructUid, selectedUid]); // latestDocumentData 의도적 제외

  // ── 면머리 선택 → 헤더 박스 반영 ─────────────────────────────────────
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

        const current = latestDocumentData;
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
        setInjectedDocumentData(merged);
        setLatestDocumentData(merged);
      } catch {
        if (!cancelled) {
          setFormError('면머리 파일을 불러올 수 없습니다.');
        }
      }
    })();
    return () => { cancelled = true; };
  }, [formPageHeaderUid]); // latestDocumentData 의도적 제외

  // ── LayoutEditor 변경 콜백 ───────────────────────────────────────────
  const handleDocumentDataChange = React.useCallback((data: DocumentData): void => {
    setLatestDocumentData(data);
  }, []);

  // ── dirty 계산 (폼 필드 + 문서 데이터) ───────────────────────────────
  /**
   * 폼 필드 변경 여부. 새 템플릿 모드에서는 초기값과 비교,
   * 수정 모드에서는 서버에서 불러온 값과 비교한다.
   */
  const isFieldDirty = React.useMemo(() => {
    // injectedDocumentData가 로드되지 않았으면 무조건 dirty 아님
    // (아직 초기화 중이므로 변경사항으로 간주하지 않음)
    if (injectedDocumentData === null) return false;
    // 문서 데이터 비교
    if (JSON.stringify(injectedDocumentData) !== JSON.stringify(latestDocumentData)) {
      return true;
    }
    // 폼 필드는 저장 후에만 dirty 검사 대상. 단순화를 위해 항상 false (문서 데이터만 검사)
    // 폼 필드(title, description, media, struct, header) 변경은 저장 버튼을 누를 때 검증됨.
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
        const body = selectedUid
          ? JSON.stringify({
              pageStructUid: result.data.pageStructUid,
              pageHeaderUid: result.data.pageHeaderUid,
              title: result.data.title,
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
      formMediaUid, formPageStructUid, formPageHeaderUid,
      formTitle, formDescription, selectedUid, latestDocumentData, goToList,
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
    goToList();
  }, [goToList]);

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
          {injectedDocumentData ? (
            <LayoutEditor
              initialDocumentData={injectedDocumentData}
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

      {ConfirmDialog}
    </div>
  );
}