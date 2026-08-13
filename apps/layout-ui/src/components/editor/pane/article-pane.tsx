import * as React from 'react';
import type { ColumnDef, OnChangeFn, SortingState } from '@tanstack/react-table';
import { Plus } from 'lucide-react';
import { createLogger } from '@paper-gen/core';
import type {
  ArticleListResponse,
  ArticleResponse,
  DeptListResponse,
  DeptResponse,
  EditionListResponse,
  EditionResponse,
  RegionListResponse,
  RegionResponse,
  SectionListResponse,
  SectionResponse,
} from '@paper-gen/dto';
import { DataTable } from '@/components/data-table/data-table';
import { DataTableColumnHeader } from '@/components/data-table/data-table-column-header';
import { ArticleEditor, type ArticleFormData } from '@/components/article/article-editor';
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
import { DatePicker } from '@/components/ui/date-picker';
import { Input } from '@/components/ui/input';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

import { fetchApi, ApiError, buildQueryString, getErrorMessage } from '@/lib/api';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger,
  renderContextMenuItems,
  type ContextMenuItemDescriptor,
} from '@/components/editor/context-menu';
import { addArticleToPlaceGun } from '@/components/editor/place-gun-helpers';
import { useEditManagerContext } from '@/contexts/edit-manager-context';

const logger = createLogger('EditorArticlePane');

const articlePaneColumns: ColumnDef<ArticleResponse>[] = [
  {
    accessorKey: 'title',
    header: ({ column }) => <DataTableColumnHeader column={column} title="제목" />,
    meta: { className: 'w-full' },
  },
  {
    accessorKey: 'page',
    header: ({ column }) => <DataTableColumnHeader column={column} title="면" />,
    meta: { className: 'w-12' },
  },
  {
    accessorKey: 'editionName',
    enableSorting: false,
    header: ({ column }) => <DataTableColumnHeader column={column} title="판" />,
    meta: { className: 'w-14' },
  },
  {
    accessorKey: 'charCount',
    enableSorting: false,
    header: ({ column }) => <DataTableColumnHeader column={column} title="자수" />,
    meta: { className: 'w-16' },
  },
  {
    accessorKey: 'manuscriptPages',
    enableSorting: false,
    header: ({ column }) => <DataTableColumnHeader column={column} title="매수" />,
    meta: { className: 'w-16' },
  },
];

const SORTABLE_FIELDS: readonly string[] = ['title', 'page'] as const;

const isSortableField = (value: string): boolean => SORTABLE_FIELDS.includes(value);

const LIST_LIMIT = 100;

const today = (): string => {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
};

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

export type ArticlePaneFilters = {
  pubDate: string;
  pageNumber: number | '';
  editionUid: string;
  regionUid: string;
  isFixed: 'unfixed' | 'fixed';
};

type ArticlePaneProps = {
  mediaUid: string | undefined;
  filters: ArticlePaneFilters;
  onFiltersChange: (filters: ArticlePaneFilters) => void;
  listRatio: number;
  onListRatioChange: (ratio: number) => void;
  onArticleDoubleClick?: (article: ArticleResponse) => void;
};

const updateFilters = (
  prev: ArticlePaneFilters,
  patch: Partial<ArticlePaneFilters>,
): ArticlePaneFilters => ({ ...prev, ...patch });

export function ArticlePane({
  mediaUid,
  filters,
  onFiltersChange,
  listRatio,
  onListRatioChange,
  onArticleDoubleClick,
}: ArticlePaneProps): React.ReactElement {
  const editManager = useEditManagerContext();
  const { pubDate, pageNumber, editionUid, regionUid, isFixed } = filters;
  const isFixedMode = isFixed === 'fixed';

  const [sorting, setSorting] = React.useState<SortingState>([{ id: 'page', desc: false }]);
  const [data, setData] = React.useState<ArticleListResponse>({ items: [], total: 0 });
  const [listError, setListError] = React.useState<string | null>(null);
  const [editions, setEditions] = React.useState<EditionResponse[]>([]);
  const [sections, setSections] = React.useState<SectionResponse[]>([]);
  const [regions, setRegions] = React.useState<RegionResponse[]>([]);
  const [depts, setDepts] = React.useState<DeptResponse[]>([]);
  const [selectedArticle, setSelectedArticle] = React.useState<ArticleResponse | null>(null);

  const [editorOpen, setEditorOpen] = React.useState(false);
  const [editorArticle, setEditorArticle] = React.useState<ArticleResponse | null>(null);
  const [mode, setMode] = React.useState<'create' | 'edit'>('create');
  const [form, setForm] = React.useState<ArticleFormState>(EMPTY_FORM);
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string[]>>({});
  const [formError, setFormError] = React.useState<string | null>(null);
  const [submitting, setSubmitting] = React.useState(false);
  const [deleteAlertOpen, setDeleteAlertOpen] = React.useState(false);

  const refreshData = React.useCallback(async (): Promise<void> => {
    if (!mediaUid) {
      setData({ items: [], total: 0 });
      return;
    }
    try {
      setListError(null);
      const rawSortBy = sorting[0]?.id;
      const sortBy = rawSortBy && isSortableField(rawSortBy) ? rawSortBy : 'page';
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
            regionUid: regionUid || undefined,
          }),
        page: 1,
        limit: LIST_LIMIT,
        sortBy,
        sortOrder,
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
  }, [mediaUid, isFixedMode, pubDate, pageNumber, editionUid, regionUid, sorting]);

  React.useEffect(() => {
    void refreshData();
  }, [refreshData]);

  const loadOptions = React.useCallback(async (): Promise<void> => {
    if (!mediaUid) {
      setEditions([]);
      setSections([]);
      setRegions([]);
      setDepts([]);
      return;
    }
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
    }
  }, [mediaUid]);

  React.useEffect(() => {
    void loadOptions();
  }, [loadOptions]);

  const handleRowClick = React.useCallback((article: ArticleResponse): void => {
    setSelectedArticle(article);
  }, []);

  const startCreate = React.useCallback((): void => {
    setMode('create');
    setEditorArticle(null);
    setForm({
      ...EMPTY_FORM,
      pubDate: filters.pubDate || today(),
      editionUid: filters.editionUid || (editions[0]?.uid ?? ''),
      sectionUid: sections[0]?.uid ?? '',
      regionUid: filters.regionUid || '',
      deptUid: depts[0]?.uid ?? '',
      page: filters.pageNumber || 1,
    });
    setFieldErrors({});
    setFormError(null);
    setEditorOpen(true);
  }, [filters, editions, sections, depts]);

  const openEditor = React.useCallback(
    async (article: ArticleResponse): Promise<void> => {
      try {
        await fetchApi(`/desk/article/${article.uid}/lock`, { method: 'POST' });
      } catch (err) {
        setFormError(getErrorMessage(err, '기사를 열 수 없습니다.'));
        return;
      }
      setMode('edit');
      setEditorArticle(article);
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

  const handleContextMenuDelete = React.useCallback((article: ArticleResponse): void => {
    setEditorArticle(article);
    setDeleteAlertOpen(true);
  }, []);

  const handleRowDoubleClick = React.useCallback(
    (article: ArticleResponse): void => {
      if (onArticleDoubleClick) {
        onArticleDoubleClick(article);
        return;
      }
      if (editManager) addArticleToPlaceGun(editManager, article);
    },
    [onArticleDoubleClick, editManager],
  );

  const handleRowContextMenu = React.useCallback(
    (article: ArticleResponse): void => {
      setSelectedArticle(article);
    },
    [],
  );

  const contextMenuItems = React.useMemo<ContextMenuItemDescriptor[]>((): ContextMenuItemDescriptor[] => {
    if (!selectedArticle) {
      return [{ type: 'item', label: 'Place Gun에 추가', onSelect: (): void => { /* no-op */ }, disabled: true }];
    }
    return [
      { type: 'item', label: 'Place Gun에 추가', onSelect: (): void => { if (editManager) addArticleToPlaceGun(editManager, selectedArticle); } },
      { type: 'separator' },
      { type: 'item', label: '편집', onSelect: (): void => { void openEditor(selectedArticle); } },
      { type: 'separator' },
      { type: 'item', label: '삭제', onSelect: (): void => { handleContextMenuDelete(selectedArticle); }, destructive: true },
    ];
  }, [selectedArticle, openEditor, handleContextMenuDelete, editManager]);

  const closeEditor = React.useCallback(async (): Promise<void> => {
    if (mode === 'edit' && form.uid) {
      try {
        await fetchApi(`/desk/article/${form.uid}/unlock`, { method: 'POST' });
      } catch {
        // Silently ignore unlock errors
      }
    }
    setEditorOpen(false);
    setEditorArticle(null);
    setForm(EMPTY_FORM);
    setFieldErrors({});
    setFormError(null);
    setDeleteAlertOpen(false);
  }, [mode, form.uid]);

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

  const buildUpdateBody = React.useCallback(
    (values: ArticleFormState): Record<string, unknown> => {
      const body: Record<string, unknown> = {};
      if (editorArticle && values.pubDate !== editorArticle.pubDate) body.pubDate = values.pubDate;
      if (editorArticle && values.editionUid !== editorArticle.editionUid) body.editionUid = values.editionUid;
      if (editorArticle && values.sectionUid !== editorArticle.sectionUid) body.sectionUid = values.sectionUid;
      if (editorArticle && values.regionUid !== (editorArticle.regionUid ?? '')) body.regionUid = values.regionUid || null;
      if (editorArticle && values.deptUid !== editorArticle.deptUid) body.deptUid = values.deptUid;
      if (editorArticle && values.page !== editorArticle.page) body.page = values.page;
      if (editorArticle && values.title !== editorArticle.title) body.title = values.title;
      if (editorArticle && values.byline !== (editorArticle.byline ?? '')) body.byline = values.byline || null;
      if (editorArticle && values.content !== editorArticle.content) body.content = values.content;
      if (editorArticle && values.isFixed !== editorArticle.isFixed) body.isFixed = values.isFixed;
      return body;
    },
    [editorArticle],
  );

  const handleSubmit = React.useCallback(
    async (event: React.FormEvent): Promise<void> => {
      event.preventDefault();
      if (!mediaUid) {
        setFormError('매체를 선택하세요.');
        return;
      }
      if (!form.uid) return;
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
    [form, mediaUid, mode, buildUpdateBody, refreshData, closeEditor],
  );

  const handleDelete = React.useCallback(async (): Promise<void> => {
    const target = editorArticle;
    if (!target) return;
    setSubmitting(true);
    try {
      await fetchApi(`/desk/article/${target.uid}`, { method: 'DELETE' });
      await refreshData();
      await closeEditor();
      setSelectedArticle((prev) => (prev?.uid === target.uid ? null : prev));
    } catch (err) {
      setFormError(getErrorMessage(err));
      logger.error('Failed to delete article', { err });
    } finally {
      setSubmitting(false);
      setDeleteAlertOpen(false);
    }
  }, [editorArticle, refreshData, closeEditor]);

  const handleSortingChange: OnChangeFn<SortingState> = React.useCallback((updater) => {
    setSorting(updater);
  }, []);

  const containerRef = React.useRef<HTMLDivElement>(null);
  const [resizing, setResizing] = React.useState(false);

  const handleResize = React.useCallback((clientY: number): void => {
    const container = containerRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    const ratio = (clientY - rect.top) / rect.height;
    onListRatioChange(Math.max(0.1, Math.min(0.9, ratio)));
  }, [onListRatioChange]);

  const handleResizeStart = React.useCallback((): void => {
    setResizing(true);
  }, []);

  const handleResizeEnd = React.useCallback((): void => {
    setResizing(false);
  }, []);

  return (
    <div className="flex h-full flex-col gap-2 p-2">
      <div className="flex flex-wrap items-center gap-1.5">
        <div className={cn('w-32', isFixedMode && 'pointer-events-none opacity-50')}>
          <DatePicker
            value={pubDate}
            onChange={(v) => onFiltersChange(updateFilters(filters, { pubDate: v }))}
            placeholder="게재일"
            disabled={isFixedMode}
          />
        </div>
        <Input
          type="number"
          min={1}
          placeholder="면"
          value={pageNumber}
          onChange={(e) => {
            const v = e.target.value;
            onFiltersChange(updateFilters(filters, { pageNumber: v ? Number(v) : '' }));
          }}
          className="h-8 w-16"
          disabled={isFixedMode}
        />
        <Select
          value={editionUid}
          onValueChange={(v) => onFiltersChange(updateFilters(filters, { editionUid: v ?? '' }))}
          disabled={isFixedMode}
        >
          <SelectTrigger className="w-20" disabled={isFixedMode}>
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
          value={regionUid}
          onValueChange={(v) => onFiltersChange(updateFilters(filters, { regionUid: v ?? '' }))}
          disabled={isFixedMode}
        >
          <SelectTrigger className="w-20" disabled={isFixedMode}>
            <SelectValue placeholder="지역">
              {regionUid ? (regions.find((r) => r.uid === regionUid)?.name ?? '지역') : '지역'}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="">전체</SelectItem>
            {regions.map((region) => (
              <SelectItem key={region.uid} value={region.uid}>
                {region.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Tabs
          value={isFixed}
          onValueChange={(v) => onFiltersChange(updateFilters(filters, { isFixed: v as 'unfixed' | 'fixed' }))}
        >
          <TabsList className="h-8">
            <TabsTrigger value="unfixed">비고정</TabsTrigger>
            <TabsTrigger value="fixed">고정</TabsTrigger>
          </TabsList>
        </Tabs>
        <div className="flex-1" />
        <Button
          type="button"
          size="sm"
          className="h-8"
          onClick={startCreate}
          disabled={!mediaUid}
        >
          <Plus className="size-4" />
          등록
        </Button>
      </div>
      {listError && (
        <div className="rounded-md border border-destructive/50 bg-destructive/10 px-3 py-2 text-xs text-destructive">
          {listError}
        </div>
      )}
      <div ref={containerRef} className="flex flex-1 min-h-0 flex-col">
        <div style={{ height: `${listRatio * 100}%` }} className="min-h-0 flex flex-col">
          <ContextMenu>
            <ContextMenuTrigger className="flex flex-col flex-1 overflow-hidden">
              <DataTable
                columns={articlePaneColumns}
                data={data.items}
                serverSide
                total={data.total}
                pageCount={1}
                sorting={sorting}
                onSortingChange={handleSortingChange}
                pageIndex={0}
                pageSize={LIST_LIMIT}
                hidePagination
                onRowClick={handleRowClick}
                onRowDoubleClick={handleRowDoubleClick}
                onRowContextMenu={handleRowContextMenu}
              />
            </ContextMenuTrigger>
            <ContextMenuContent>
              {renderContextMenuItems(contextMenuItems)}
            </ContextMenuContent>
          </ContextMenu>
        </div>
        <VerticalResizer
          onResizeStart={handleResizeStart}
          onResize={handleResize}
          onResizeEnd={handleResizeEnd}
          active={resizing}
        />
        <div style={{ height: `${(1 - listRatio) * 100}%` }} className="min-h-0 overflow-auto rounded-md border bg-muted/30 p-3 text-sm">
          {selectedArticle ? (
            <div className="flex h-full flex-col gap-2">
              <div className="text-base font-semibold">{selectedArticle.title}</div>
              <div className="text-xs text-muted-foreground">
                {selectedArticle.editionName} · {selectedArticle.page}면
                {selectedArticle.byline ? ` · ${selectedArticle.byline}` : ''}
              </div>
              <div className="flex-1 min-h-0 overflow-auto whitespace-pre-wrap leading-relaxed">
                {selectedArticle.content}
              </div>
            </div>
          ) : (
            <div className="flex h-full items-center justify-center text-muted-foreground">
              기사를 선택하면 미리보기가 표시됩니다.
            </div>
          )}
        </div>
      </div>

      <ArticleEditor
        open={editorOpen}
        onOpenChange={setEditorOpen}
        mode={mode}
        article={editorArticle}
        form={form}
        setForm={setForm as React.Dispatch<React.SetStateAction<ArticleFormData>>}
        editions={editions}
        sections={sections}
        regions={regions}
        depts={depts}
        optionsLoading={false}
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
              &quot;{editorArticle?.title}&quot; 기사를 삭제하시겠습니까? 이 작업은 되돌릴 수 없습니다.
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
    </div>
  );
}

type VerticalResizerProps = {
  onResizeStart: () => void;
  onResize: (clientY: number) => void;
  onResizeEnd: () => void;
  active: boolean;
};

function VerticalResizer({
  onResizeStart,
  onResize,
  onResizeEnd,
  active,
}: VerticalResizerProps): React.ReactElement {
  const [dragging, setDragging] = React.useState(false);

  const handlePointerDown = React.useCallback(
    (e: React.PointerEvent<HTMLDivElement>): void => {
      setDragging(true);
      onResizeStart();
      (e.target as HTMLDivElement).setPointerCapture(e.pointerId);
    },
    [onResizeStart],
  );

  const handlePointerMove = React.useCallback(
    (e: React.PointerEvent<HTMLDivElement>): void => {
      if (!dragging) return;
      onResize(e.clientY);
    },
    [dragging, onResize],
  );

  const handlePointerUp = React.useCallback(
    (e: React.PointerEvent<HTMLDivElement>): void => {
      setDragging(false);
      onResizeEnd();
      (e.target as HTMLDivElement).releasePointerCapture(e.pointerId);
    },
    [onResizeEnd],
  );

  return (
    <div
      role="separator"
      aria-orientation="horizontal"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      className={cn(
        'shrink-0 cursor-row-resize py-1.5',
      )}
    >
      <div
        className={cn(
          'bg-border transition-colors',
          dragging || active ? 'bg-primary' : 'hover:bg-primary/60',
        )}
        style={{ height: '4px' }}
      />
    </div>
  );
}