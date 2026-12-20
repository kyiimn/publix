import { createFileRoute, useNavigate } from '@tanstack/react-router';
import * as React from 'react';
import { z } from 'zod';
import {
  EditionDialog,
  EditionStatusDialog,
  ForkDialog,
  createColumns,
} from '@/components/edition';
import type {
  CreateEditionRequest,
  EditionListResponse,
  EditionResponse,
  EditionStatus,
  ForkEditionRequest,
  OutputPresetResponse,
  TitleResponse,
  UpdateEditionRequest,
} from '@publix/dtp-dto';
import { fetchApi, ApiError, buildQueryString } from '@publix/core';
import {
  DataTable,
  type OnChangeFn,
  type SortingState,
  Button,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  useSaveRouteSearch,
} from '@publix/ui';
import { Plus } from 'lucide-react';
import { resolveSubmitError } from '@/lib/resolve-submit-error';
import type { OutputPresetListResponse, TitleListResponse } from '@/lib/list-responses';

const editionSearchSchema = z.object({
  titleUid: z.string().default('').catch(''),
  page: z.coerce.number().int().min(1).default(1).catch(1),
  limit: z.coerce.number().int().min(1).max(100).default(20).catch(20),
});

export const Route = createFileRoute('/admin/edition/')({
  validateSearch: editionSearchSchema,
  component: EditionPage,
});

/**
 * Renders the edition management page (`/editions`).
 *
 * @returns The edition management page element.
 * @throws This component does not throw; fetch errors are rendered inline.
 *
 * @example
 * ```tsx
 * <Route component={EditionPage} />
 * ```
 */
function EditionPage(): React.ReactElement {
  useSaveRouteSearch();
  const { titleUid, page, limit } = Route.useSearch();
  const navigate = useNavigate();

  const [data, setData] = React.useState<EditionListResponse>({
    items: [],
    total: 0,
    page: 1,
    limit: 20,
  });
  const [titles, setTitles] = React.useState<TitleResponse[]>([]);
  const [outputPresets, setOutputPresets] = React.useState<OutputPresetResponse[]>([]);
  const [error, setError] = React.useState<string | null>(null);
  const [sorting, setSorting] = React.useState<SortingState>([]);
  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [editEdition, setEditEdition] = React.useState<EditionResponse | undefined>(undefined);
  const [statusEdition, setStatusEdition] = React.useState<EditionResponse | undefined>(undefined);
  const [forkEdition, setForkEdition] = React.useState<EditionResponse | undefined>(undefined);

  React.useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const [titlesRes, presetsRes] = await Promise.all([
          fetchApi<TitleListResponse>('/titles'),
          fetchApi<OutputPresetListResponse>('/admin/output-presets?sortBy=name&sortOrder=asc'),
        ]);
        if (cancelled) return;
        setTitles(titlesRes?.items ?? []);
        setOutputPresets(presetsRes?.items ?? []);
      } catch {
        // Lookup list failure is non-critical for the list itself.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const refreshData = React.useCallback(async (): Promise<void> => {
    try {
      setError(null);
      const qs = buildQueryString({
        page,
        limit,
        titleUid: titleUid || undefined,
      });
      const result = await fetchApi<EditionListResponse>(`/editions${qs}`);
      if (result) setData(result);
    } catch (err) {
      const message =
        err instanceof ApiError
          ? `발행 단위 목록을 불러올 수 없습니다. (HTTP ${err.status})`
          : '발행 단위 목록을 불러올 수 없습니다.';
      setError(message);
    }
  }, [page, limit, titleUid]);

  React.useEffect(() => {
    void refreshData();
  }, [refreshData]);

  const columns = React.useMemo(
    () =>
      createColumns(
        {
          titleLabel: (uid) => titles.find((title) => title.uid === uid)?.name,
          presetLabel: (presetUid) =>
            presetUid === null
              ? undefined
              : outputPresets.find((preset) => preset.uid === presetUid)?.name,
        },
        {
          onStatusChange: (edition) => setStatusEdition(edition),
          onFork: (edition) => setForkEdition(edition),
        },
      ),
    [titles, outputPresets],
  );

  const pageCount = Math.ceil(data.total / limit);

  const handlePageIndexChange = React.useCallback(
    (updater: number | ((old: number) => number)): void => {
      const next = typeof updater === 'function' ? updater(page - 1) : updater;
      void navigate({
        to: '/admin/edition',
        search: { titleUid, page: next + 1, limit },
      });
    },
    [page, titleUid, limit, navigate],
  );

  const handlePageSizeChange: OnChangeFn<number> = React.useCallback(
    (updater) => {
      const next = typeof updater === 'function' ? updater(limit) : updater;
      void navigate({
        to: '/admin/edition',
        search: { titleUid, page: 1, limit: next },
      });
    },
    [titleUid, limit, navigate],
  );

  const handleTitleFilter = React.useCallback(
    (value: string | null): void => {
      if (value === null) return;
      void navigate({
        to: '/admin/edition',
        search: { titleUid: value === 'all' ? '' : value, page: 1, limit },
      });
    },
    [limit, navigate],
  );

  const handleLoadData = React.useCallback(async (uid: string): Promise<EditionResponse> => {
    const result = await fetchApi<EditionResponse>(`/editions/${encodeURIComponent(uid)}`);
    if (!result) throw new Error('발행 단위를 불러올 수 없습니다.');
    return result;
  }, []);

  const handleSubmit = React.useCallback(
    async (
      payload: { create: CreateEditionRequest; update: UpdateEditionRequest },
      isEdit: boolean,
      editionUid?: string,
    ): Promise<void> => {
      try {
        if (isEdit && editionUid) {
          await fetchApi<EditionResponse>(`/editions/${encodeURIComponent(editionUid)}`, {
            method: 'PATCH',
            body: JSON.stringify(payload.update),
          });
        } else {
          await fetchApi<EditionResponse>('/editions', {
            method: 'POST',
            body: JSON.stringify(payload.create),
          });
        }
      } catch (err) {
        throw new Error(
          resolveSubmitError(err, `발행 단위 ${isEdit ? '수정' : '생성'}에 실패했습니다.`),
        );
      }
    },
    [],
  );

  const handleStatusChange = React.useCallback(
    async (edition: EditionResponse, to: EditionStatus): Promise<void> => {
      try {
        await fetchApi<EditionResponse>(`/editions/${encodeURIComponent(edition.uid)}/status`, {
          method: 'PATCH',
          body: JSON.stringify({ to }),
        });
        await refreshData();
      } catch (err) {
        throw new Error(resolveSubmitError(err, '상태 변경에 실패했습니다.'));
      }
    },
    [refreshData],
  );

  const handleFork = React.useCallback(
    async (edition: EditionResponse, payload: ForkEditionRequest): Promise<void> => {
      try {
        await fetchApi<EditionResponse>(`/editions/${encodeURIComponent(edition.uid)}/fork`, {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        await refreshData();
      } catch (err) {
        throw new Error(resolveSubmitError(err, '복제(Fork)에 실패했습니다.'));
      }
    },
    [refreshData],
  );

  const handleDelete = React.useCallback(async (editionUid: string): Promise<void> => {
    await fetchApi(`/editions/${encodeURIComponent(editionUid)}`, { method: 'DELETE' });
  }, []);

  const forkPublicationType =
    titles.find((title) => title.uid === forkEdition?.titleUid)?.publicationType ?? 'BOOK';

  return (
    <div className="flex min-h-0 flex-1 flex-col space-y-4 overflow-hidden">
      <h1 className="text-2xl font-bold">발행 단위 관리</h1>
      {error && (
        <div
          role="alert"
          className="border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive"
        >
          {error}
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
        onRowDoubleClick={(edition) => {
          setEditEdition(edition);
          setDialogOpen(true);
        }}
        toolbar={() => (
          <div className="flex items-center gap-2">
            <Select value={titleUid || 'all'} onValueChange={handleTitleFilter}>
              <SelectTrigger className="w-48">
                <SelectValue placeholder="출판물">
                  {titleUid === ''
                    ? '모든 출판물'
                    : titles.find((title) => title.uid === titleUid)?.name ?? '모든 출판물'}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">모든 출판물</SelectItem>
                {titles.map((title) => (
                  <SelectItem key={title.uid} value={title.uid}>
                    {title.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button
              className="ml-auto"
              onClick={() => {
                setEditEdition(undefined);
                setDialogOpen(true);
              }}
            >
              <Plus />
              발행 단위 추가
            </Button>
          </div>
        )}
      />
      <EditionDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        onSaved={refreshData}
        edition={editEdition}
        titles={titles}
        outputPresets={outputPresets}
        onLoadData={handleLoadData}
        onSubmit={handleSubmit}
        onDelete={handleDelete}
      />
      <EditionStatusDialog
        open={statusEdition !== undefined}
        onOpenChange={(open) => {
          if (!open) setStatusEdition(undefined);
        }}
        edition={statusEdition}
        onSubmit={handleStatusChange}
      />
      <ForkDialog
        open={forkEdition !== undefined}
        onOpenChange={(open) => {
          if (!open) setForkEdition(undefined);
        }}
        edition={forkEdition}
        publicationType={forkPublicationType}
        onSubmit={handleFork}
      />
    </div>
  );
}
