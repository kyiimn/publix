import { createFileRoute, useNavigate } from '@tanstack/react-router';
import * as React from 'react';
import type { OnChangeFn, SortingState } from '@tanstack/react-table';
import { z } from 'zod';
import { columns } from '@/components/media/columns';
import { MediaDialog, type MediaFormData } from '@/components/media/media-dialog';
import { MediaAiDialog } from '@/components/media/media-ai-dialog';
import { upsertMediaAiSchema } from '@paper-gen/dto';
import type { AiModelsResponse, MediaAiResponse, MediaResponse, MediaListResponse } from '@paper-gen/dto';
import { fetchApi, ApiError, buildQueryString, getErrorMessage } from '@/lib/api';
import { DataTable } from '@/components/data-table/data-table';
import { Input } from '@/components/ui/input';
import { useDebouncedSearch } from '@/hooks/use-debounced-search';
import { Button } from '@/components/ui/button';
import { Plus } from 'lucide-react';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from '@/components/ui/context-menu';
import { useSaveRouteSearch } from '@/contexts/route-search-memory-context';
import { useWorkspace } from '@/contexts/workspace-context';

type IsUseFilter = 'all' | 'active' | 'inactive';

const mediaSearchSchema = z.object({
  search: z.string().default('').catch(''),
  page: z.coerce.number().int().min(1).default(1).catch(1),
  limit: z.coerce.number().int().min(1).max(100).default(20).catch(20),
  isUse: z.enum(['all', 'active', 'inactive']).default('all').catch('all'),
});

export const Route = createFileRoute('/admin/media/')({
  validateSearch: mediaSearchSchema,
  component: MediaPage,
});


function MediaPage(): React.ReactElement {
  useSaveRouteSearch();
  const { search, page, limit, isUse } = Route.useSearch();
  const navigate = useNavigate();
  const { refreshMedias } = useWorkspace();

  const [data, setData] = React.useState<MediaListResponse>({
    items: [],
    total: 0,
    page: 1,
    limit: 20,
  });
  const [error, setError] = React.useState<string | null>(null);
  const [sorting, setSorting] = React.useState<SortingState>([{ id: 'mediaId', desc: false }]);
  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [editMedia, setEditMedia] = React.useState<MediaResponse | undefined>(undefined);
  const [aiDialogOpen, setAiDialogOpen] = React.useState(false);
  const [aiMedia, setAiMedia] = React.useState<MediaResponse | undefined>(undefined);
  const [contextMenuRow, setContextMenuRow] = React.useState<MediaResponse | null>(null);

  const { inputValue, setInputValue } = useDebouncedSearch({
    value: search,
    onDebouncedChange: (debouncedValue) => {
      void navigate({
        to: '/admin/media',
        search: { search: debouncedValue, page: 1, limit, isUse },
      });
    },
  });

  const isUseApiParam = isUse === 'all' ? undefined : isUse === 'active';

  const refreshData = React.useCallback(async (): Promise<void> => {
    try {
      setError(null);
      const sortBy = sorting[0]?.id;
      const sortOrder = sorting[0]?.desc ? 'desc' : sorting[0] ? 'asc' : undefined;
      const qs = buildQueryString({
        page,
        limit,
        sortBy,
        sortOrder,
        search: search || undefined,
        isUse: isUseApiParam,
      });
      const result = await fetchApi<MediaListResponse>(`/admin/media${qs}`);
      if (result) {
        setData(result);
      }
    } catch (err) {
      const message =
        err instanceof ApiError
          ? `매체 목록을 불러올 수 없습니다. (HTTP ${err.status})`
          : '매체 목록을 불러올 수 없습니다.';
      setError(message);
    }
  }, [page, limit, sorting, search, isUseApiParam]);

  React.useEffect(() => {
    void refreshData();
  }, [refreshData]);

  const pageCount = Math.ceil(data.total / limit);

  const handlePageIndexChange = React.useCallback((updater: number | ((old: number) => number)) => {
    const next = typeof updater === 'function' ? updater(page - 1) : updater;
    void navigate({
      to: '/admin/media',
      search: { search, page: next + 1, limit, isUse },
    });
  }, [page, search, limit, isUse, navigate]);

  const handlePageSizeChange: OnChangeFn<number> = React.useCallback((updater) => {
    const next = typeof updater === 'function' ? updater(limit) : updater;
    void navigate({
      to: '/admin/media',
      search: { search, page: 1, limit: next, isUse },
    });
  }, [search, limit, isUse, navigate]);

  const handleIsUseChange = React.useCallback((value: IsUseFilter) => {
    void navigate({
      to: '/admin/media',
      search: { search, page: 1, limit, isUse: value },
    });
  }, [search, limit, navigate]);

  const handleContextEdit = React.useCallback((row: MediaResponse): void => {
    setEditMedia(row);
    setDialogOpen(true);
  }, []);

  const handleContextAiSettings = React.useCallback((row: MediaResponse): void => {
    setAiMedia(row);
    setAiDialogOpen(true);
  }, []);

  const handleContextDelete = React.useCallback(async (row: MediaResponse): Promise<void> => {
    try {
      await fetchApi(`/admin/media/${row.uid}`, { method: 'DELETE' });
      await Promise.all([refreshData(), refreshMedias()]);
    } catch (err) {
      setError(getErrorMessage(err, '매체 삭제에 실패했습니다.'));
    }
  }, [refreshData, refreshMedias]);

  const handleRowContextMenu = React.useCallback((row: MediaResponse): void => {
    setContextMenuRow(row);
  }, []);

  return (
    <div className="space-y-4 flex-1 flex flex-col overflow-hidden">
      <h1 className="text-2xl font-bold">매체 관리</h1>
      {error && (
        <div className="rounded-md border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {error}
        </div>
      )}
      <ContextMenu>
        <ContextMenuTrigger className="flex flex-col flex-1 overflow-hidden">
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
            onRowDoubleClick={(media) => { setEditMedia(media); setDialogOpen(true); }}
            onRowContextMenu={handleRowContextMenu}
            toolbar={() => (
              <div className="flex items-center gap-2">
                <Input
                  placeholder="매체명으로 검색..."
                  value={inputValue}
                  onChange={(event) => {
                    setInputValue(event.target.value);
                  }}
                  className="max-w-40"
                />
                <Tabs value={isUse} onValueChange={(value) => handleIsUseChange(value as IsUseFilter)}>
                  <TabsList>
                    <TabsTrigger value="all">전체</TabsTrigger>
                    <TabsTrigger value="active">활성</TabsTrigger>
                    <TabsTrigger value="inactive">비활성</TabsTrigger>
                  </TabsList>
                </Tabs>
                <Button className="ml-auto" onClick={() => { setEditMedia(undefined); setDialogOpen(true); }}>
                  <Plus />
                  매체 추가
                </Button>
              </div>
            )}
          />
        </ContextMenuTrigger>
        <ContextMenuContent>
          <ContextMenuItem onClick={() => { if (contextMenuRow) handleContextEdit(contextMenuRow); }}>
            편집
          </ContextMenuItem>
          <ContextMenuItem onClick={() => { if (contextMenuRow) handleContextAiSettings(contextMenuRow); }}>
            AI 설정
          </ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem variant="destructive" onClick={() => { if (contextMenuRow) { void handleContextDelete(contextMenuRow); } }}>
            삭제
          </ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>
      <MediaDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        onSaved={async () => {
          await Promise.all([refreshData(), refreshMedias()]);
        }}
        media={editMedia}
        onLoadData={async (uid) => {
          const result = await fetchApi<MediaResponse>(`/admin/media/${uid}`);
          if (!result) throw new Error('매체를 불러올 수 없습니다.');
          return result;
        }}
        onSubmit={async (data: MediaFormData, isEdit: boolean, mediaUid?: string) => {
          const payload = {
            ...data,
            serverJobTime: data.serverJobTime ?? null,
          };
          if (isEdit && mediaUid) {
            await fetchApi<MediaResponse>(`/admin/media/${mediaUid}`, {
              method: 'PATCH',
              body: JSON.stringify(payload),
            });
          } else {
            await fetchApi<MediaResponse>('/admin/media', {
              method: 'POST',
              body: JSON.stringify(payload),
            });
          }
        }}
        onDelete={async (mediaUid: string) => {
          await fetchApi(`/admin/media/${mediaUid}`, { method: 'DELETE' });
        }}
      />
      <MediaAiDialog
        open={aiDialogOpen}
        onOpenChange={setAiDialogOpen}
        media={aiMedia}
        onLoadData={async (mediaUid: string) => {
          const result = await fetchApi<MediaAiResponse>(`/admin/media/${mediaUid}/ai`);
          if (!result) throw new Error('AI 설정을 불러올 수 없습니다.');
          return result;
        }}
        onSubmit={async (data, mediaUid: string) => {
          const payload = upsertMediaAiSchema.parse({
            type: data.type,
            apiKey: data.type === 'NONE' ? null : data.apiKey ?? null,
            apiUrl: data.type === 'NONE' ? null : data.apiUrl ?? null,
            apiModel: data.type === 'NONE' ? null : data.apiModel ?? null,
            isUse: data.isUse,
          });
          try {
            await fetchApi<MediaAiResponse>(`/admin/media/${mediaUid}/ai`, {
              method: 'PUT',
              body: JSON.stringify(payload),
            });
            await Promise.all([refreshData(), refreshMedias()]);
          } catch (err) {
            if (err instanceof ApiError && err.status === 422 && Object.keys(err.fieldErrors).length > 0) {
              const message = Object.values(err.fieldErrors).flat().join(', ') || '입력값을 확인해주세요.';
              throw new Error(message);
            }
            throw new Error(err instanceof ApiError ? `AI 설정 저장에 실패했습니다. (HTTP ${err.status})` : 'AI 설정 저장에 실패했습니다.');
          }
        }}
        onLoadModels={async (mediaUid: string, query: { type: string; apiKey: string; apiUrl?: string }) => {
          const qs = buildQueryString({ type: query.type, apiKey: query.apiKey, ...(query.apiUrl && { apiUrl: query.apiUrl }) });
          const result = await fetchApi<AiModelsResponse>(`/admin/media/${mediaUid}/ai/models${qs}`);
          if (!result) throw new Error('모델 목록을 불러올 수 없습니다.');
          return result;
        }}
      />
    </div>
  );
}
