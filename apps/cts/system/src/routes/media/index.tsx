import { createFileRoute, useNavigate } from '@tanstack/react-router';
import * as React from 'react';
import type { OnChangeFn, SortingState } from '@tanstack/react-table';
import { z } from 'zod';
import { columns, MediaDialog, MediaAiDialog, type MediaFormData } from '@/components/media';
import {
  upsertMediaAiSchema,
  type AiModelsResponse,
  type MediaAiResponse,
  type MediaResponse,
  type MediaListResponse,
  type CompanyResponse,
  type CompanyListResponse,
} from '@publix/cts-dto';
import { fetchApi, ApiError, buildQueryString, getErrorMessage } from '@publix/core';
import {
  DataTable,
  Input,
  useDebouncedSearch,
  Button,
  Tabs,
  TabsList,
  TabsTrigger,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Alert,
  AlertDescription,
  ContextMenuItem,
  useSaveRouteSearch,
  useCrudRowMenu,
} from '@publix/ui';
import { Plus, Settings2 } from 'lucide-react';

type IsUseFilter = 'all' | 'active' | 'inactive';

const mediaSearchSchema = z.object({
  companyUid: z.string().default('').catch(''),
  search: z.string().default('').catch(''),
  page: z.coerce.number().int().min(1).default(1).catch(1),
  limit: z.coerce.number().int().min(1).max(100).default(20).catch(20),
  isUse: z.enum(['all', 'active', 'inactive']).default('all').catch('all'),
});

export const Route = createFileRoute('/media/')({
  validateSearch: mediaSearchSchema,
  component: MediaPage,
});

function MediaPage(): React.ReactElement {
  useSaveRouteSearch();
  const { companyUid, search, page, limit, isUse } = Route.useSearch();
  const navigate = useNavigate();

  const [companies, setCompanies] = React.useState<CompanyResponse[]>([]);
  const [companiesLoaded, setCompaniesLoaded] = React.useState(false);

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

  // Fetch companies for selector
  React.useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const result = await fetchApi<CompanyListResponse>('/system/company?sortBy=name&sortOrder=asc');
        if (!cancelled && result) {
          setCompanies(result.items);
        }
      } catch {
        // Companies list fetch failure is non-critical for page load
      } finally {
        if (!cancelled) {
          setCompaniesLoaded(true);
        }
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const { inputValue, setInputValue } = useDebouncedSearch({
    value: search,
    onDebouncedChange: (debouncedValue) => {
      void navigate({
        to: '/media',
        search: { companyUid, search: debouncedValue, page: 1, limit, isUse },
      });
    },
  });

  const isUseApiParam = isUse === 'all' ? undefined : isUse === 'active';

  const refreshData = React.useCallback(async (): Promise<void> => {
    if (!companyUid) return;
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
      const result = await fetchApi<MediaListResponse>(`/system/company/${companyUid}/media${qs}`);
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
  }, [companyUid, page, limit, sorting, search, isUseApiParam]);

  React.useEffect(() => {
    if (companyUid) {
      void refreshData();
    }
  }, [refreshData, companyUid]);

  const pageCount = Math.ceil(data.total / limit);

  const handlePageIndexChange = React.useCallback((updater: number | ((old: number) => number)) => {
    const next = typeof updater === 'function' ? updater(page - 1) : updater;
    void navigate({
      to: '/media',
      search: { companyUid, search, page: next + 1, limit, isUse },
    });
  }, [page, companyUid, search, limit, isUse, navigate]);

  const handlePageSizeChange: OnChangeFn<number> = React.useCallback((updater) => {
    const next = typeof updater === 'function' ? updater(limit) : updater;
    void navigate({
      to: '/media',
      search: { companyUid, search, page: 1, limit: next, isUse },
    });
  }, [companyUid, search, limit, isUse, navigate]);

  const handleIsUseChange = React.useCallback((value: IsUseFilter) => {
    void navigate({
      to: '/media',
      search: { companyUid, search, page: 1, limit, isUse: value },
    });
  }, [companyUid, search, limit, navigate]);

  const handleCompanyChange = React.useCallback((value: string | null) => {
    if (!value) return;
    void navigate({
      to: '/media',
      search: { companyUid: value, search: '', page: 1, limit, isUse: 'all' },
    });
  }, [limit, navigate]);

  const handleContextEdit = React.useCallback((row: MediaResponse): void => {
    setEditMedia(row);
    setDialogOpen(true);
  }, []);

  const handleContextAiSettings = React.useCallback((row: MediaResponse): void => {
    setAiMedia(row);
    setAiDialogOpen(true);
  }, []);

  const noCompanySelected = !companyUid;

  const { contextMenuWrapper, deleteConfirmDialog } = useCrudRowMenu<MediaResponse>({
    subject: '매체',
    triggerClassName: 'flex flex-col gap-4 flex-1 min-w-0 overflow-hidden',
    onEdit: handleContextEdit,
    onDelete: async (row) => {
      if (!companyUid) return;
      await fetchApi(`/system/company/${companyUid}/media/${row.uid}`, { method: 'DELETE' });
      await refreshData();
    },
    extraItems: (row) => (
      <ContextMenuItem onClick={() => handleContextAiSettings(row)}>
        <Settings2 className="mr-2 h-4 w-4" />
        AI 설정
      </ContextMenuItem>
    ),
  });

  return (
    <div className="space-y-4 flex-1 flex flex-col overflow-hidden">
      <h1 className="text-2xl font-bold">매체 관리</h1>
      {noCompanySelected && companiesLoaded && (
        <Alert variant="destructive">
          <AlertDescription>업체를 선택하세요.</AlertDescription>
        </Alert>
      )}
      {error && !noCompanySelected && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {contextMenuWrapper((onRowContextMenu) => (
        <DataTable
          columns={columns}
          data={noCompanySelected ? [] : data.items}
          serverSide
          total={noCompanySelected ? 0 : data.total}
          pageCount={noCompanySelected ? 0 : pageCount}
          sorting={sorting}
          onSortingChange={setSorting}
          pageIndex={page - 1}
          onPageIndexChange={handlePageIndexChange}
          pageSize={limit}
          onPageSizeChange={handlePageSizeChange}
          onRowDoubleClick={noCompanySelected ? () => { } : (media) => { setEditMedia(media); setDialogOpen(true); }}
          onRowContextMenu={onRowContextMenu}
          toolbar={() => (
            <div className="flex items-center gap-2">
              <Select value={companyUid} onValueChange={handleCompanyChange}>
                <SelectTrigger className="w-40">
                  <SelectValue placeholder="업체를 선택하세요">
                    {companies.find((c) => c.uid === companyUid)?.name ?? '업체를 선택하세요'}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {companies.map((company) => (
                    <SelectItem key={company.uid} value={company.uid}>
                      {company.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Input
                placeholder="매체명으로 검색..."
                value={inputValue}
                onChange={(event) => {
                  setInputValue(event.target.value);
                }}
                className="max-w-40"
                disabled={noCompanySelected}
              />
              <Tabs value={isUse} onValueChange={(value) => handleIsUseChange(value as IsUseFilter)}>
                <TabsList>
                  <TabsTrigger value="all">전체</TabsTrigger>
                  <TabsTrigger value="active">활성</TabsTrigger>
                  <TabsTrigger value="inactive">비활성</TabsTrigger>
                </TabsList>
              </Tabs>
              <Button className="ml-auto" onClick={() => { setEditMedia(undefined); setDialogOpen(true); }} disabled={noCompanySelected}>
                <Plus />
                매체 추가
              </Button>
            </div>
          )}
        />
      ))}
      {deleteConfirmDialog}
      <MediaDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        onSaved={refreshData}
        companyUid={companyUid}
        companyName={companies.find((c) => c.uid === companyUid)?.name ?? ''}
        media={editMedia}
        onLoadData={async (uid) => {
          const result = await fetchApi<MediaResponse>(`/system/company/${companyUid}/media/${uid}`);
          if (!result) throw new Error('매체를 불러올 수 없습니다.');
          return result;
        }}
        onSubmit={async (data: MediaFormData, isEdit: boolean, mediaUid?: string) => {
          const payload = {
            ...data,
            serverJobTime: data.serverJobTime ?? null,
          };
          try {
            if (isEdit && mediaUid) {
              await fetchApi<MediaResponse>(`/system/company/${companyUid}/media/${mediaUid}`, {
                method: 'PATCH',
                body: JSON.stringify(payload),
              });
            } else {
              await fetchApi<MediaResponse>(`/system/company/${companyUid}/media`, {
                method: 'POST',
                body: JSON.stringify(payload),
              });
            }
          } catch (err) {
            if (err instanceof ApiError && err.status === 422 && Object.keys(err.fieldErrors).length > 0) {
              throw new Error(Object.values(err.fieldErrors).flat().join(', ') || '입력값을 확인해주세요.');
            }
            throw new Error(getErrorMessage(err, `매체 ${isEdit ? '수정' : '생성'}에 실패했습니다.`));
          }
        }}
        onDelete={async (mediaUid: string) => {
          await fetchApi(`/system/company/${companyUid}/media/${mediaUid}`, { method: 'DELETE' });
        }}
      />
      <MediaAiDialog
        open={aiDialogOpen}
        onOpenChange={setAiDialogOpen}
        media={aiMedia}
        onLoadData={async (mediaUid: string) => {
          const result = await fetchApi<MediaAiResponse>(`/system/company/${companyUid}/media/${mediaUid}/ai`);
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
            await fetchApi<MediaAiResponse>(`/system/company/${companyUid}/media/${mediaUid}/ai`, {
              method: 'PUT',
              body: JSON.stringify(payload),
            });
            await refreshData();
          } catch (err) {
            if (err instanceof ApiError && err.status === 422 && Object.keys(err.fieldErrors).length > 0) {
              throw new Error(Object.values(err.fieldErrors).flat().join(', ') || '입력값을 확인해주세요.');
            }
            throw new Error(getErrorMessage(err, 'AI 설정 저장에 실패했습니다.'));
          }
        }}
        onLoadModels={async (mediaUid: string, query: { type: string; apiKey: string; apiUrl?: string }) => {
          const qs = buildQueryString({ type: query.type, apiKey: query.apiKey, ...(query.apiUrl && { apiUrl: query.apiUrl }) });
          const result = await fetchApi<AiModelsResponse>(`/system/company/${companyUid}/media/${mediaUid}/ai/models${qs}`);
          if (!result) throw new Error('모델 목록을 불러올 수 없습니다.');
          return result;
        }}
      />
    </div>
  );
}
