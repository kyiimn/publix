import { createFileRoute, useNavigate, redirect } from '@tanstack/react-router';
import * as React from 'react';
import type { OnChangeFn, SortingState } from '@tanstack/react-table';
import { z } from 'zod';
import { columns } from '@/components/page-template/columns';
import type {
  PageTemplateResponse,
  PageTemplateListResponse,
  PageStructListResponse,
  MediaListResponse,
} from '@paper-gen/dto';
import { usePlannerMedia } from '@/contexts/planner-media-context';
import { fetchApi, ApiError, buildQueryString } from '@/lib/api';
import { DataTable } from '@/components/data-table/data-table';
import { Input } from '@/components/ui/input';
import { useDebouncedSearch } from '@/hooks/use-debounced-search';
import { Button } from '@/components/ui/button';
import { Plus } from 'lucide-react';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';

const templateSearchSchema = z.object({
  search: z.string().default('').catch(''),
  pageStructUid: z.string().default('').catch(''),
  page: z.coerce.number().int().min(1).default(1).catch(1),
  limit: z.coerce.number().int().min(1).max(100).default(20).catch(20),
});

const pageTemplateFormSchema = z.object({
  mediaUid: z.string().uuid('매체를 선택하세요'),
  pageStructUid: z.string().uuid('지면구조를 선택하세요'),
  title: z.string().min(1, '이름을 입력하세요').max(128, '이름은 128자 이하여야 합니다'),
  description: z.string().max(4096, '설명은 4096자 이하여야 합니다').optional(),
});

type PageTemplateFormData = z.infer<typeof pageTemplateFormSchema>;

const INITIAL_PAGE_STRUCT_UID = '';
const INITIAL_TITLE = '';
const INITIAL_DESCRIPTION = '';
const PREVIEW_PADDING = 32;
const PREVIEW_MIN_SCALE = 0.01;

export const Route = createFileRoute('/planner/template/')({
  beforeLoad: ({ context }) => {
    if (context.auth.isLoading) return;
    const { isAdmin, isPlanner } = context.auth.user ?? {};
    if (isAdmin !== true && isPlanner !== true) {
      throw redirect({ to: '/' });
    }
  },
  validateSearch: templateSearchSchema,
  component: TemplatePage,
});

function TemplatePage(): React.ReactElement {
  const { search, pageStructUid, page, limit } = Route.useSearch();
  const { mediaUid, medias } = usePlannerMedia();
  const navigate = useNavigate();

  const [pageStructs, setPageStructs] = React.useState<PageStructListResponse['items']>([]);
  const [data, setData] = React.useState<PageTemplateListResponse>({
    items: [],
    total: 0,
    page: 1,
    limit: 20,
  });
  const [listError, setListError] = React.useState<string | null>(null);
  const [sorting, setSorting] = React.useState<SortingState>([{ id: 'title', desc: false }]);

  const [selectedUid, setSelectedUid] = React.useState<string | null>(null);
  const [editMode, setEditMode] = React.useState(false);

  const [formMediaUid, setFormMediaUid] = React.useState('');
  const [formPageStructUid, setFormPageStructUid] = React.useState(INITIAL_PAGE_STRUCT_UID);
  const [formTitle, setFormTitle] = React.useState(INITIAL_TITLE);
  const [formDescription, setFormDescription] = React.useState(INITIAL_DESCRIPTION);

  const [formError, setFormError] = React.useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string[]>>({});
  const [submitting, setSubmitting] = React.useState(false);
  const [deleteConfirm, setDeleteConfirm] = React.useState(false);
  const [loadingTemplate, setLoadingTemplate] = React.useState(false);

  const [previewContainerSize, setPreviewContainerSize] = React.useState({ width: 0, height: 0 });
  const previewRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const qs = buildQueryString({
          ...(mediaUid ? { mediaUid } : {}),
        });
        const result = await fetchApi<PageStructListResponse>(`/code/page-struct${qs}`);
        if (!cancelled && result) {
          setPageStructs(result.items);
        }
      } catch {
        setPageStructs([]);
      }
    })();
    return () => { cancelled = true; };
  }, [mediaUid]);

  const { inputValue, setInputValue } = useDebouncedSearch({
    value: search,
    onDebouncedChange: (debouncedValue) => {
      void navigate({
        to: '/planner/template',
        search: { search: debouncedValue, pageStructUid, page: 1, limit },
      });
    },
  });

  const refreshData = React.useCallback(async (): Promise<void> => {
    try {
      setListError(null);
      const sortBy = sorting[0]?.id;
      const sortOrder = sorting[0]?.desc ? 'desc' : sorting[0] ? 'asc' : undefined;
      const qs = buildQueryString({
        page,
        limit,
        sortBy,
        sortOrder,
        search: search || undefined,
        ...(mediaUid ? { mediaUid } : {}),
        ...(pageStructUid ? { pageStructUid } : {}),
      });
      const result = await fetchApi<PageTemplateListResponse>(`/planner/page-template${qs}`);
      if (result) {
        setData(result);
      }
    } catch (err) {
      const message =
        err instanceof ApiError
          ? `템플릿 목록을 불러올 수 없습니다. (HTTP ${err.status})`
          : '템플릿 목록을 불러올 수 없습니다.';
      setListError(message);
    }
  }, [page, limit, sorting, search, mediaUid, pageStructUid]);

  React.useEffect(() => {
    void refreshData();
  }, [refreshData]);

  React.useEffect(() => {
    if (!editMode) return;

    if (selectedUid === null) {
      setFormMediaUid(mediaUid ?? '');
      setFormPageStructUid(INITIAL_PAGE_STRUCT_UID);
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
        setFormPageStructUid(result.pageStructUid ?? INITIAL_PAGE_STRUCT_UID);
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
  }, [editMode, selectedUid, mediaUid]);

  React.useEffect(() => {
    if (!editMode) return;

    const element = previewRef.current;
    if (!element) return;

    const updateSize = (): void => {
      const rect = element.getBoundingClientRect();
      setPreviewContainerSize({ width: rect.width, height: rect.height });
    };

    updateSize();
    window.addEventListener('resize', updateSize);
    return () => { window.removeEventListener('resize', updateSize); };
  }, [editMode]);

  const pageCount = Math.ceil(data.total / limit);

  const handlePageIndexChange = React.useCallback((updater: number | ((old: number) => number)) => {
    const next = typeof updater === 'function' ? updater(page - 1) : updater;
    void navigate({
      to: '/planner/template',
      search: { search, pageStructUid, page: next + 1, limit },
    });
  }, [page, search, pageStructUid, limit, navigate]);

  const handlePageSizeChange: OnChangeFn<number> = React.useCallback((updater) => {
    const next = typeof updater === 'function' ? updater(limit) : updater;
    void navigate({
      to: '/planner/template',
      search: { search, pageStructUid, page: 1, limit: next },
    });
  }, [search, pageStructUid, limit, navigate]);

  const handlePageStructChange = React.useCallback((value: string | null) => {
    void navigate({
      to: '/planner/template',
      search: { search, pageStructUid: value ?? '', page: 1, limit },
    });
  }, [search, limit, navigate]);

  const startAdd = React.useCallback((): void => {
    setSelectedUid(null);
    setEditMode(true);
  }, []);

  const startEdit = React.useCallback((pt: PageTemplateResponse): void => {
    setSelectedUid(pt.uid);
    setEditMode(true);
  }, []);

  const cancelEdit = React.useCallback((): void => {
    setEditMode(false);
    setSelectedUid(null);
    setFormError(null);
    setFieldErrors({});
    setDeleteConfirm(false);
  }, []);

  const selectedPageStruct = React.useMemo(() => {
    return pageStructs.find((ps) => ps.uid === formPageStructUid) ?? null;
  }, [pageStructs, formPageStructUid]);

  const previewStyle = React.useMemo(() => {
    const struct = selectedPageStruct;
    if (!struct || previewContainerSize.width === 0 || previewContainerSize.height === 0) {
      return null;
    }

    const maxPreviewWidth = previewContainerSize.width - PREVIEW_PADDING * 2;
    const maxPreviewHeight = previewContainerSize.height - PREVIEW_PADDING * 2;
    const scale = Math.max(
      PREVIEW_MIN_SCALE,
      Math.min(maxPreviewWidth / struct.width, maxPreviewHeight / struct.height),
    );

    return {
      outerWidth: struct.width * scale,
      outerHeight: struct.height * scale,
      innerTop: struct.paddingTop * scale,
      innerLeft: struct.paddingLeft * scale,
      innerWidth: (struct.width - struct.paddingLeft - struct.paddingRight) * scale,
      innerHeight: (struct.height - struct.paddingTop - struct.paddingBottom) * scale,
      scale,
    };
  }, [selectedPageStruct, previewContainerSize]);

  const handleSubmit = React.useCallback(
    async (event: React.FormEvent): Promise<void> => {
      event.preventDefault();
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
        setFieldErrors(result.error.flatten().fieldErrors as Record<string, string[]>);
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
        await refreshData();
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
    [formMediaUid, formPageStructUid, formTitle, formDescription, selectedUid, refreshData],
  );

  const handleDelete = React.useCallback(async (): Promise<void> => {
    if (!selectedUid) return;

    setSubmitting(true);
    try {
      await fetchApi(`/planner/page-template/${selectedUid}`, { method: 'DELETE' });
      setEditMode(false);
      setSelectedUid(null);
      await refreshData();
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
  }, [selectedUid, refreshData]);

  React.useEffect(() => {
    if (!deleteConfirm) return;
    const timer = window.setTimeout(() => setDeleteConfirm(false), 3000);
    return () => { window.clearTimeout(timer); };
  }, [deleteConfirm]);

  return (
    <>
      {editMode ? (
        <div className="flex flex-col gap-4 w-full h-full rounded-lg border bg-card p-6 overflow-y-auto">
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
                      setFormMediaUid(value ?? '');
                      setFormPageStructUid(INITIAL_PAGE_STRUCT_UID);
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
                    onValueChange={(value) => setFormPageStructUid(value ?? INITIAL_PAGE_STRUCT_UID)}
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
                      <SelectItem value="">선택 안 함</SelectItem>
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

              <div className="grid gap-2">
                <Label htmlFor="title">
                  이름 <span className="text-destructive">*</span>
                </Label>
                <Input
                  id="title"
                  value={formTitle}
                  onChange={(event) => setFormTitle(event.target.value)}
                  placeholder="템플릿 이름을 입력하세요"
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
                  onChange={(event) => setFormDescription(event.target.value)}
                  placeholder="설명을 입력하세요"
                  rows={3}
                />
                {fieldErrors.description && (
                  <p className="text-sm text-destructive">{fieldErrors.description.join(', ')}</p>
                )}
              </div>

              <div className="grid gap-2 flex-1 min-h-0">
                <Label>지면구조 미리보기</Label>
                <div
                  ref={previewRef}
                  className="relative flex-1 min-h-0 rounded-lg border bg-muted/50 overflow-hidden"
                >
                  {previewStyle && selectedPageStruct ? (
                    <div className="absolute inset-0 flex items-center justify-center">
                      <div
                        className="relative bg-muted/30"
                        style={{
                          width: previewStyle.outerWidth,
                          height: previewStyle.outerHeight,
                        }}
                      >
                        <div
                          className="absolute bg-background border border-border"
                          style={{
                            top: previewStyle.innerTop,
                            left: previewStyle.innerLeft,
                            width: previewStyle.innerWidth,
                            height: previewStyle.innerHeight,
                          }}
                        />
                        <div className="absolute -top-5 left-0 text-xs text-muted-foreground">
                          {selectedPageStruct.width}×{selectedPageStruct.height}mm
                        </div>
                        <div className="absolute -bottom-5 left-0 text-xs text-muted-foreground">
                          여백: 상 {selectedPageStruct.paddingTop} / 하 {selectedPageStruct.paddingBottom} / 좌 {selectedPageStruct.paddingLeft} / 우 {selectedPageStruct.paddingRight}
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="absolute inset-0 flex items-center justify-center text-sm text-muted-foreground">
                      지면구조를 선택하면 미리보기가 표시됩니다
                    </div>
                  )}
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
                <Button type="button" variant="outline" onClick={cancelEdit} disabled={submitting} className="ml-auto">
                  취소
                </Button>
                <Button type="submit" form="page-template-form" disabled={submitting}>
                  {submitting ? '저장 중...' : '저장'}
                </Button>
              </div>
            </form>
          )}
        </div>
      ) : (
        <div className="flex flex-row gap-4 h-full">
          <div className="flex flex-col gap-4 flex-1 min-w-0">
            {listError && (
              <div className="rounded-md border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive">
                {listError}
              </div>
            )}
            <DataTable
              columns={columns}
              data={data.items}
              serverSide
              total={data.total}
              pageCount={pageCount}
              sorting={sorting}
              onSortingChange={setSorting}
              pageIndex={page - 1}
              onPageIndexChange={handlePageIndexChange}
              pageSize={limit}
              onPageSizeChange={handlePageSizeChange}
              onRowDoubleClick={startEdit}
              toolbar={() => (
                <div className="flex items-center gap-2">
                  <Select value={pageStructUid} onValueChange={handlePageStructChange}>
                    <SelectTrigger className="w-[160px]">
                      <SelectValue placeholder="전체 지면구조">
                        {pageStructUid
                          ? (pageStructs.find((ps) => ps.uid === pageStructUid)?.name ?? '전체 지면구조')
                          : '전체 지면구조'}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="">전체 지면구조</SelectItem>
                      {pageStructs.map((pageStruct) => (
                        <SelectItem key={pageStruct.uid} value={pageStruct.uid}>
                          {pageStruct.name} ({pageStruct.width}×{pageStruct.height})
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Input
                    placeholder="이름으로 검색..."
                    value={inputValue}
                    onChange={(event) => {
                      setInputValue(event.target.value);
                    }}
                    className="max-w-[160px]"
                  />
                  <Button className="ml-auto" onClick={startAdd}>
                    <Plus />
                    템플릿 추가
                  </Button>
                </div>
              )}
            />
          </div>

          <div className="flex flex-1 items-center justify-center min-w-0 rounded-lg border border-dashed bg-muted/50 p-6">
            <div className="flex flex-col items-center gap-2 text-muted-foreground">
              <span className="text-lg font-medium">템플릿을 선택하거나 추가하세요</span>
              <span className="text-sm">목록에서 항목을 더블클릭하거나 "템플릿 추가"를 눌러 수정하세요</span>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
