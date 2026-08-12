import { createFileRoute, useNavigate, redirect } from '@tanstack/react-router';
import * as React from 'react';
import type { OnChangeFn, SortingState } from '@tanstack/react-table';
import { z } from 'zod';
import { columns } from '@/components/page-template/columns';
import type {
  PageTemplateResponse,
  PageTemplateListResponse,
  PageStructListResponse,
} from '@paper-gen/dto';
import { useWorkspace } from '@/contexts/workspace-context';
import { fetchApi, ApiError, buildQueryString, fetchBlob } from '@/lib/api';
import { DataTable } from '@/components/data-table/data-table';
import { RowContextMenu } from '@/components/data-table/row-context-menu';
import { useCrudRowMenu } from '@/hooks/use-crud-row-menu';
import { LayoutEditor } from '@/components/editor/layout-editor';
import type { DocumentData } from 'layout-element/react';
import { Input } from '@/components/ui/input';
import { useDebouncedSearch } from '@/hooks/use-debounced-search';
import { Button } from '@/components/ui/button';
import { Plus, Copy } from 'lucide-react';
import { ContextMenuItem } from '@/components/ui/context-menu';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useSaveRouteSearch } from '@/contexts/route-search-memory-context';
import { PageTemplateCopyDialog } from '@/components/page-template/page-template-copy-dialog';

const templateSearchSchema = z.object({
  search: z.string().default('').catch(''),
  pageStructUid: z.string().default('').catch(''),
  page: z.coerce.number().int().min(1).default(1).catch(1),
  limit: z.coerce.number().int().min(1).max(100).default(20).catch(20),
});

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
  useSaveRouteSearch();
  const { search, pageStructUid, page, limit } = Route.useSearch();
  const { mediaUid } = useWorkspace();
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

  const [previewTemplate, setPreviewTemplate] = React.useState<PageTemplateResponse | null>(null);
  const [previewDocumentData, setPreviewDocumentData] = React.useState<DocumentData | null>(null);
  const [previewLoading, setPreviewLoading] = React.useState(false);
  const [previewError, setPreviewError] = React.useState<string | null>(null);

  const [copySource, setCopySource] = React.useState<PageTemplateResponse | null>(null);
  const [copyDialogOpen, setCopyDialogOpen] = React.useState(false);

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

  const handleCopyTemplate = React.useCallback(async (sourceUid: string, title: string, description: string | null): Promise<void> => {
    await fetchApi(`/planner/page-template/${sourceUid}/copy`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title, description }),
    });
    await refreshData();
  }, [refreshData]);

  React.useEffect(() => {
    void refreshData();
  }, [refreshData]);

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
    void navigate({ to: '/planner/template/$uid', params: { uid: 'new' } });
  }, [navigate]);

  const startEdit = React.useCallback((pt: PageTemplateResponse): void => {
    void navigate({ to: '/planner/template/$uid', params: { uid: pt.uid } });
  }, [navigate]);

  const previewRequestIdRef = React.useRef(0);
  const handleRowClick = React.useCallback((pt: PageTemplateResponse): void => {
    if (previewTemplate?.uid === pt.uid && previewDocumentData !== null) return;
    const requestId = ++previewRequestIdRef.current;
    setPreviewTemplate(pt);
    setPreviewError(null);
    setPreviewLoading(true);
    void (async () => {
      try {
        const buf = await fetchBlob(`/storage/template/${pt.uid}`);
        if (requestId !== previewRequestIdRef.current) return;
        const text = new TextDecoder().decode(buf);
        const parsed = JSON.parse(text) as DocumentData;
        if (requestId !== previewRequestIdRef.current) return;
        setPreviewDocumentData(parsed);
      } catch (err) {
        if (requestId !== previewRequestIdRef.current) return;
        const message =
          err instanceof ApiError
            ? `미리보기를 불러올 수 없습니다. (HTTP ${err.status})`
            : '미리보기를 불러올 수 없습니다.';
        setPreviewError(message);
      } finally {
        if (requestId === previewRequestIdRef.current) setPreviewLoading(false);
      }
    })();
  }, [previewTemplate?.uid, previewDocumentData]);

  const { onRowContextMenu: handleRowContextMenu, items: contextMenuItems, deleteConfirmDialog } = useCrudRowMenu<PageTemplateResponse>({
    subject: '템플릿',
    onEdit: startEdit,
    onDelete: async (pt) => {
      await fetchApi(`/planner/page-template/${pt.uid}`, { method: 'DELETE' });
      await refreshData();
    },
    extraItems: (pt) => (
      <ContextMenuItem onClick={() => { setCopySource(pt); setCopyDialogOpen(true); }}>
        <Copy className="mr-2 h-4 w-4" />
        복사
      </ContextMenuItem>
    ),
  });

  return (
    <div className="flex flex-row gap-4 h-full">
      <div className="flex flex-col gap-4 flex-1 min-w-0">
        {listError && (
          <div className="rounded-md border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive">
            {listError}
          </div>
        )}
        <RowContextMenu<PageTemplateResponse>
          triggerClassName="flex flex-col gap-4 flex-1 min-w-0"
          items={contextMenuItems}
        >
          {(onRowContextMenu) => (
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
              onRowClick={handleRowClick}
              onRowContextMenu={onRowContextMenu}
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
                          {pageStruct.name} ({pageStruct.data.width}×{pageStruct.data.height})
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
          )}
        </RowContextMenu>
        {deleteConfirmDialog}

        <PageTemplateCopyDialog
          open={copyDialogOpen}
          onOpenChange={setCopyDialogOpen}
          source={copySource}
          onCopy={handleCopyTemplate}
        />
      </div>

      <div className="flex flex-col flex-1 min-w-0 gap-2">
        {previewTemplate && (
          <div className="flex items-baseline gap-2 shrink-0">
            <span className="text-sm font-medium truncate">{previewTemplate.title}</span>
            {previewTemplate.pageHeaderName && (
              <span className="text-xs text-muted-foreground truncate">
                {previewTemplate.pageHeaderName}
              </span>
            )}
            {previewTemplate.pageStructName && (
              <span className="text-xs text-muted-foreground truncate">
                · {previewTemplate.pageStructName}
              </span>
            )}
          </div>
        )}
        {previewError && (
          <div className="rounded-md border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive shrink-0">
            {previewError}
          </div>
        )}
        {previewDocumentData === null && !previewLoading ? (
          <div className="flex flex-1 items-center justify-center min-w-0 rounded-lg border border-dashed bg-muted/50">
            <div className="flex flex-col items-center gap-2 text-muted-foreground">
              <span className="text-lg font-medium">템플릿을 선택하거나 추가하세요</span>
              <span className="text-sm">목록에서 항목을 클릭해 미리보거나, 더블클릭으로 수정하세요</span>
            </div>
          </div>
        ) : (
          <div className="relative flex-1 min-w-0 rounded-lg border bg-muted/30 overflow-hidden">
            {previewDocumentData !== null && (
              <LayoutEditor
                initialDocumentData={previewDocumentData}
                role="viewer"
                className="h-full"
              />
            )}
            {previewLoading && (
              <div className="absolute inset-0 flex items-center justify-center bg-background/60 backdrop-blur-sm">
                <span className="text-muted-foreground">불러오는 중...</span>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
