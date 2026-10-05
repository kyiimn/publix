import * as React from 'react';
import { createFileRoute, redirect, useNavigate } from '@tanstack/react-router';
import type { OnChangeFn, SortingState } from '@tanstack/react-table';
import { z } from 'zod';
import { Plus } from 'lucide-react';
import { createLogger } from '@publix/core';
import type {
  ArticleListResponse,
  ArticleResponse,
  EditionListResponse,
  SectionListResponse,
  RegionListResponse,
  DeptListResponse,
  EditionResponse,
  SectionResponse,
  RegionResponse,
  DeptResponse,
} from '@publix/dto';
import { articleColumns, isSortableColumn } from '@/components/article/columns';
import { ArticleEditor, type ArticleFormData } from '@/components/article/article-editor';
import { DataTable } from '@publix/ui';
import { DatePicker } from '@publix/ui';
import { Input } from '@publix/ui';
import { Button } from '@publix/ui';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@publix/ui';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@publix/ui';
import { useWorkspace } from '@/contexts/workspace-context';
import { fetchApi, ApiError, buildQueryString, getErrorMessage } from '@/lib/api';
import { useDebouncedSearch } from '@publix/ui';
import { useCrudRowMenu } from '@/hooks/use-crud-row-menu';
import { cn } from '@/lib/utils';
import { Tabs, TabsList, TabsTrigger } from '@publix/ui';
import { useSaveRouteSearch } from '@/contexts/route-search-memory-context';

const logger = createLogger('DeskArticle');

const today = () => {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
};

const articleSearchSchema = z.object({
  pubDate: z.string().length(8).catch(today()),
  pageNumber: z.coerce.number().int().optional().catch(undefined),
  editionUid: z.string().uuid().optional().catch(undefined),
  sectionUid: z.string().uuid().optional().catch(undefined),
  isFixed: z.enum(['unfixed', 'fixed']).default('unfixed').catch('unfixed'),
  search: z.string().default('').catch(''),
  page: z.coerce.number().int().min(1).default(1).catch(1),
  limit: z.coerce.number().int().min(1).max(100).default(20).catch(20),
});

type EditorMode = 'create' | 'edit';

type ArticleFormState = ArticleFormData & {
  uid?: string;
  isLock: boolean;
  version: number;
};

const EMPTY_FORM: ArticleFormState = {
  pubDate: '',
  editionUid: '',
  sectionUid: '',
  regionUid: '',
  deptUid: '',
  page: 1,
  title: '',
  byline: '',
  content: '',
  isFixed: false,
  isLock: false,
  version: 1,
};

export const Route = createFileRoute('/desk/article/')({
  validateSearch: articleSearchSchema,
  beforeLoad: ({ context }) => {
    if (context.auth.isLoading) return;
    if (context.auth.isAuthenticated !== true) {
      throw redirect({ to: '/' });
    }
  },
  component: ArticlePage,
});


function ArticlePage(): React.ReactElement {
  useSaveRouteSearch();
  const { pubDate, pageNumber, editionUid, sectionUid, isFixed, search, page, limit } = Route.useSearch();
  const { mediaUid } = useWorkspace();
  const navigate = useNavigate();
  const isFixedMode = isFixed === 'fixed';

  const [data, setData] = React.useState<ArticleListResponse>({
    items: [],
    total: 0,
  });
  const [listError, setListError] = React.useState<string | null>(null);
  const [sorting, setSorting] = React.useState<SortingState>([{ id: 'page', desc: false }]);
  const [editorOpen, setEditorOpen] = React.useState(false);
  const [mode, setMode] = React.useState<EditorMode>('create');
  const [selectedArticle, setSelectedArticle] = React.useState<ArticleResponse | null>(null);

  const [form, setForm] = React.useState<ArticleFormState>(EMPTY_FORM);
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string[]>>({});
  const [formError, setFormError] = React.useState<string | null>(null);
  const [submitting, setSubmitting] = React.useState(false);
  const [deleteAlertOpen, setDeleteAlertOpen] = React.useState(false);

  const [editions, setEditions] = React.useState<EditionResponse[]>([]);
  const [sections, setSections] = React.useState<SectionResponse[]>([]);
  const [regions, setRegions] = React.useState<RegionResponse[]>([]);
  const [depts, setDepts] = React.useState<DeptResponse[]>([]);
  const [optionsLoading, setOptionsLoading] = React.useState(false);

  const { inputValue, setInputValue } = useDebouncedSearch({
    value: search,
    onDebouncedChange: (debouncedValue) => {
      void navigate({
        to: '/desk/article',
        search: {
          pubDate,
          pageNumber,
          editionUid,
          sectionUid,
          isFixed,
          search: debouncedValue,
          page: 1,
          limit,
        },
      });
    },
  });

  const refreshData = React.useCallback(async (): Promise<void> => {
    if (!mediaUid) {
      setData({ items: [], total: 0 });
      return;
    }
    try {
      setListError(null);
      const rawSortBy = sorting[0]?.id;
      const sortBy = rawSortBy && isSortableColumn(rawSortBy) ? rawSortBy : 'page';
      const sortOrder = sorting[0]?.desc ? 'desc' : 'asc';
      const qs = buildQueryString({
        mediaUid,
        isFixed: isFixedMode,
        ...(isFixedMode
          ? {}
          : {
            pubDate: pubDate || undefined,
            pageNumber: pageNumber || undefined,
            editionUid: editionUid || undefined,
            sectionUid: sectionUid || undefined,
          }),
        page,
        limit,
        sortBy,
        sortOrder,
        search: search || undefined,
      });
      const result = await fetchApi<ArticleListResponse>(`/desk/article${qs}`);
      if (result) {
        setData(result);
      }
    } catch (err) {
      const message =
        err instanceof ApiError
          ? `기사 목록을 불러올 수 없습니다. (${getErrorMessage(err)})`
          : '기사 목록을 불러올 수 없습니다.';
      setListError(message);
      logger.error('Failed to load articles', { err });
    }
  }, [mediaUid, isFixedMode, pubDate, pageNumber, editionUid, sectionUid, page, limit, sorting, search]);

  React.useEffect(() => {
    void refreshData();
  }, [refreshData]);

  const loadOptions = React.useCallback(async (): Promise<void> => {
    if (!mediaUid) {
      setEditions([]);
      setSections([]);
      setRegions([]);
      return;
    }
    setOptionsLoading(true);
    try {
      const [editionResult, sectionResult, regionResult, deptResult] = await Promise.all([
        fetchApi<EditionListResponse>(`/code/edition${buildQueryString({ mediaUid })}`),
        fetchApi<SectionListResponse>(`/code/section${buildQueryString({ mediaUid })}`),
        fetchApi<RegionListResponse>(`/code/region${buildQueryString({ mediaUid })}`),
        fetchApi<DeptListResponse>('/code/dept'),
      ]);
      setEditions((editionResult?.items ?? []).filter((item) => item.isUse !== false));
      setSections((sectionResult?.items ?? []).filter((item) => item.isUse !== false));
      setRegions((regionResult?.items ?? []).filter((item) => item.isUse !== false));
      setDepts((deptResult?.items ?? []).filter((item) => item.isUse !== false));
    } catch (err) {
      logger.error('Failed to load select options', { err });
    } finally {
      setOptionsLoading(false);
    }
  }, [mediaUid]);

  React.useEffect(() => {
    void loadOptions();
  }, [loadOptions]);

  const pageCount = Math.ceil(data.total / limit);

  const handlePageIndexChange = React.useCallback(
    (updater: number | ((old: number) => number)) => {
      const next = typeof updater === 'function' ? updater(page - 1) : updater;
      void navigate({
        to: '/desk/article',
        search: {
          pubDate,
          pageNumber,
          editionUid,
          sectionUid,
          isFixed,
          search,
          page: next + 1,
          limit,
        },
      });
    },
    [pubDate, pageNumber, editionUid, sectionUid, isFixed, page, search, limit, navigate],
  );

  const handlePageSizeChange: OnChangeFn<number> = React.useCallback(
    (updater) => {
      const next = typeof updater === 'function' ? updater(limit) : updater;
      void navigate({
        to: '/desk/article',
        search: {
          pubDate,
          pageNumber,
          editionUid,
          sectionUid,
          isFixed,
          search,
          page: 1,
          limit: next,
        },
      });
    },
    [pubDate, pageNumber, editionUid, sectionUid, isFixed, search, limit, navigate],
  );

  const closeEditor = React.useCallback(async (): Promise<void> => {
    if (mode === 'edit' && form.uid) {
      try {
        await fetchApi(`/desk/article/${form.uid}/unlock`, { method: 'POST' });
      } catch {
        // Silently ignore unlock errors
      }
    }
    setEditorOpen(false);
    setSelectedArticle(null);
    setForm(EMPTY_FORM);
    setFieldErrors({});
    setFormError(null);
    setDeleteAlertOpen(false);
  }, [mode, form.uid]);

  const startCreate = React.useCallback((): void => {
    setMode('create');
    setSelectedArticle(null);
    setForm({
      ...EMPTY_FORM,
      editionUid: editions[0]?.uid ?? '',
      sectionUid: sections[0]?.uid ?? '',
      deptUid: depts[0]?.uid ?? '',
    });
    setFieldErrors({});
    setFormError(null);
    setEditorOpen(true);
  }, [editions, sections, depts]);

  const startEdit = React.useCallback(
    async (article: ArticleResponse): Promise<void> => {
      try {
        await fetchApi(`/desk/article/${article.uid}/lock`, { method: 'POST' });
      } catch (err) {
        setFormError(getErrorMessage(err, '기사를 열 수 없습니다.'));
        return;
      }
      setSelectedArticle(article);
      setMode('edit');
      setForm({
        uid: article.uid,
        pubDate: article.pubDate,
        editionUid: article.editionUid,
        sectionUid: article.sectionUid,
        regionUid: article.regionUid ?? '',
        deptUid: article.deptUid,
        page: article.page,
        title: article.title,
        byline: article.byline ?? '',
        content: article.content,
        isFixed: article.isFixed,
        isLock: true,
        version: article.version,
      });
      setFieldErrors({});
      setFormError(null);
      setEditorOpen(true);
    },
    [],
  );

  const buildCreateBody = (values: ArticleFormState): Record<string, unknown> => {
    const body: Record<string, unknown> = {
      mediaUid,
      deptUid: values.deptUid,
      pubDate: values.pubDate,
      editionUid: values.editionUid,
      sectionUid: values.sectionUid,
      page: values.page,
      title: values.title,
      content: values.content,
      isFixed: values.isFixed,
    };
    if (values.regionUid) {
      body.regionUid = values.regionUid;
    }
    if (values.byline) {
      body.byline = values.byline;
    }
    return body;
  };

  const buildUpdateBody = (values: ArticleFormState): Record<string, unknown> => {
    const body: Record<string, unknown> = {};
    if (selectedArticle && values.pubDate !== selectedArticle.pubDate) {
      body.pubDate = values.pubDate;
    }
    if (selectedArticle && values.editionUid !== selectedArticle.editionUid) {
      body.editionUid = values.editionUid;
    }
    if (selectedArticle && values.sectionUid !== selectedArticle.sectionUid) {
      body.sectionUid = values.sectionUid;
    }
    if (selectedArticle && values.regionUid !== (selectedArticle.regionUid ?? '')) {
      body.regionUid = values.regionUid || null;
    }
    if (selectedArticle && values.deptUid !== selectedArticle.deptUid) {
      body.deptUid = values.deptUid;
    }
    if (selectedArticle && values.page !== selectedArticle.page) {
      body.page = values.page;
    }
    if (selectedArticle && values.title !== selectedArticle.title) {
      body.title = values.title;
    }
    if (selectedArticle && values.byline !== (selectedArticle.byline ?? '')) {
      body.byline = values.byline || null;
    }
    if (selectedArticle && values.content !== selectedArticle.content) {
      body.content = values.content;
    }
    if (selectedArticle && values.isFixed !== selectedArticle.isFixed) {
      body.isFixed = values.isFixed;
    }
    return body;
  };

  const handleSubmit = React.useCallback(
    async (event: React.FormEvent): Promise<void> => {
      event.preventDefault();
      if (!mediaUid) {
        setFormError('매체를 선택하세요.');
        return;
      }
      setFieldErrors({});
      setFormError(null);
      setSubmitting(true);
      try {
        if (mode === 'create') {
          await fetchApi<ArticleResponse>('/desk/article', {
            method: 'POST',
            body: JSON.stringify(buildCreateBody(form)),
          });
        } else if (mode === 'edit' && form.uid) {
          const updateBody = buildUpdateBody(form);
          await fetchApi<ArticleResponse>(`/desk/article/${form.uid}`, {
            method: 'PATCH',
            body: JSON.stringify(updateBody),
          });
        }
        await refreshData();
        await closeEditor();
      } catch (err) {
        if (err instanceof ApiError && err.status === 422) {
          setFieldErrors(err.fieldErrors);
          setFormError('입력값을 확인해주세요.');
        } else {
          setFormError(getErrorMessage(err));
          logger.error('Failed to save article', { err });
        }
      } finally {
        setSubmitting(false);
      }
    },
    [form, mediaUid, mode, refreshData, closeEditor],
  );

  const handleDelete = React.useCallback(async (): Promise<void> => {
    if (!form.uid) return;
    setSubmitting(true);
    try {
      await fetchApi(`/desk/article/${form.uid}`, { method: 'DELETE' });
      await refreshData();
      await closeEditor();
    } catch (err) {
      setFormError(getErrorMessage(err));
      logger.error('Failed to delete article', { err });
    } finally {
      setSubmitting(false);
      setDeleteAlertOpen(false);
    }
  }, [form.uid, refreshData, closeEditor]);

  const { contextMenuWrapper, deleteConfirmDialog } = useCrudRowMenu<ArticleResponse>({
    subject: '기사',
    onEdit: (article) => { void startEdit(article); },
    onDelete: async (article) => {
      await fetchApi(`/desk/article/${article.uid}`, { method: 'DELETE' });
      await refreshData();
    },
  });

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 p-4">
      <div className="flex flex-1 flex-col overflow-hidden">
        <div className="mb-2 flex items-center justify-between">
          <h1 className="text-xl font-bold">기사데스크</h1>
          <Button onClick={startCreate} disabled={!mediaUid || optionsLoading}>
            <Plus />
            기사 추가
          </Button>
        </div>
        {listError && (
          <div className="mb-2 border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive">
            {listError}
          </div>
        )}
        {contextMenuWrapper((onRowContextMenu) => (
          <DataTable
            columns={articleColumns}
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
            onRowDoubleClick={(article) => { void startEdit(article); }}
            onRowContextMenu={onRowContextMenu}
            toolbar={() => (
              <div className="flex flex-wrap items-center gap-2">
                <div className={cn('w-40', isFixedMode && 'pointer-events-none opacity-50')}>
                  <DatePicker
                    value={pubDate}
                    disabled={isFixedMode}
                    onChange={(v) => {
                      void navigate({
                        to: '/desk/article',
                        search: {
                          pubDate: v,
                          pageNumber,
                          editionUid,
                          sectionUid,
                          isFixed,
                          search,
                          page: 1,
                          limit,
                        },
                      });
                    }}
                    placeholder="게재일"
                  />
                </div>
                <Input
                  type="number"
                  min={1}
                  placeholder="면"
                  disabled={isFixedMode}
                  value={pageNumber ?? ''}
                  onChange={(e) => {
                    const v = e.target.value;
                    void navigate({
                      to: '/desk/article',
                      search: {
                        pubDate,
                        pageNumber: v ? Number(v) : undefined,
                        editionUid,
                        sectionUid,
                        isFixed,
                        search,
                        page: 1,
                        limit,
                      },
                    });
                  }}
                  className="w-20"
                />
                <Select
                  value={editionUid ?? ''}
                  onValueChange={(v) => {
                    void navigate({
                      to: '/desk/article',
                      search: {
                        pubDate,
                        pageNumber,
                        editionUid: v || undefined,
                        sectionUid,
                        isFixed,
                        search,
                        page: 1,
                        limit,
                      },
                    });
                  }}
                  disabled={isFixedMode}
                >
                  <SelectTrigger className="w-24" disabled={isFixedMode}>
                    <SelectValue placeholder="판">
                      {editionUid ? (editions.find((e) => e.uid === editionUid)?.name ?? '판') : '판'}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="">전체</SelectItem>
                    {editions.map((edition) => (
                      <SelectItem key={edition.uid} value={edition.uid}>
                        {edition.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Select
                  value={sectionUid ?? ''}
                  onValueChange={(v) => {
                    void navigate({
                      to: '/desk/article',
                      search: {
                        pubDate,
                        pageNumber,
                        editionUid,
                        sectionUid: v || undefined,
                        isFixed,
                        search,
                        page: 1,
                        limit,
                      },
                    });
                  }}
                  disabled={isFixedMode}
                >
                  <SelectTrigger className="w-24" disabled={isFixedMode}>
                    <SelectValue placeholder="섹션">
                      {sectionUid ? (sections.find((s) => s.uid === sectionUid)?.name ?? '섹션') : '섹션'}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="">전체</SelectItem>
                    {sections.map((section) => (
                      <SelectItem key={section.uid} value={section.uid}>
                        {section.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Input
                  placeholder="제목으로 검색..."
                  value={inputValue}
                  onChange={(event) => setInputValue(event.target.value)}
                  className="max-w-50"
                />
                <Tabs
                  value={isFixed}
                  onValueChange={(v) => {
                    void navigate({
                      to: '/desk/article',
                      search: {
                        pubDate,
                        pageNumber,
                        editionUid,
                        sectionUid,
                        isFixed: v as 'unfixed' | 'fixed',
                        search,
                        page: 1,
                        limit,
                      },
                    });
                  }}
                >
                  <TabsList>
                    <TabsTrigger value="unfixed">비고정</TabsTrigger>
                    <TabsTrigger value="fixed">고정</TabsTrigger>
                  </TabsList>
                </Tabs>
              </div>
            )}
          />
        ))}
      </div>

      <ArticleEditor
        open={editorOpen}
        onOpenChange={setEditorOpen}
        mode={mode}
        article={selectedArticle}
        form={form}
        setForm={setForm as React.Dispatch<React.SetStateAction<ArticleFormData>>}
        editions={editions}
        sections={sections}
        regions={regions}
        depts={depts}
        optionsLoading={optionsLoading}
        submitting={submitting}
        fieldErrors={fieldErrors}
        formError={formError}
        onSubmit={handleSubmit}
        onCancel={() => { void closeEditor(); }}
        onDelete={() => setDeleteAlertOpen(true)}
      />

      <AlertDialog open={deleteAlertOpen} onOpenChange={setDeleteAlertOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>기사 삭제</AlertDialogTitle>
            <AlertDialogDescription>
              &quot;{selectedArticle?.title}&quot; 기사를 삭제하시겠습니까? 이 작업은 되돌릴 수 없습니다.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={submitting}>취소</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={handleDelete} disabled={submitting}>
              {submitting ? '삭제 중...' : '삭제'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {deleteConfirmDialog}
    </div>
  );
}
