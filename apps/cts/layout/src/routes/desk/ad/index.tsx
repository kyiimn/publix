import * as React from 'react';
import { createFileRoute, redirect, useNavigate } from '@tanstack/react-router';
import { z } from 'zod';
import { createLogger, fetchApi, ApiError, buildQueryString, getErrorMessage } from '@publix/core';
import type {
  AdListResponse,
  AdResponse,
  EditionListResponse,
  SectionListResponse,
  AdRegionListResponse,
  EditionResponse,
  SectionResponse,
  AdRegionResponse,
} from '@publix/cts-dto';
import { useWorkspace } from '@/contexts/workspace-context';
import {
  Alert,
  AlertDescription,
  useDebouncedSearch,
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  DataTablePagination,
} from '@publix/ui';
import { getCoreRowModel, useReactTable, type ColumnDef, type PaginationState } from '@tanstack/react-table';
import { MediaThumbnailCard, adToMediaItem } from '@/components/media';
import { AdSearchToolbar, AdDetailSidebar, AdUploadDialog, type AdFormData } from '@/components/ad';

const logger = createLogger('DeskAd');

const today = () => {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
};

const adSearchSchema = z.object({
  pubDate: z.string().length(8).catch(today()),
  pageNumber: z.coerce.number().int().optional().catch(undefined),
  editionUid: z.string().uuid().optional().catch(undefined),
  sectionUid: z.string().uuid().optional().catch(undefined),
  adRegionUid: z.string().uuid().optional().catch(undefined),
  isFixed: z.enum(['unfixed', 'fixed']).default('unfixed').catch('unfixed'),
  search: z.string().default('').catch(''),
  page: z.coerce.number().int().min(1).default(1).catch(1),
  limit: z.coerce.number().int().min(1).max(100).default(40).catch(40),
});

const EMPTY_AD_FORM: AdFormData = {
  pubDate: '',
  editionUid: '',
  sectionUid: '',
  regionUid: '',
  page: 1,
  baseCode: 1,
  title: '',
  description: '',
  isFixed: false,
};

export const Route = createFileRoute('/desk/ad/')({
  validateSearch: adSearchSchema,
  beforeLoad: ({ context }) => {
    if (context.auth.isLoading) return;
    if (context.auth.isAuthenticated !== true) {
      throw redirect({ to: '/' });
    }
  },
  component: AdPage,
});

function AdPage(): React.ReactElement {
  const { pubDate, pageNumber, editionUid, sectionUid, adRegionUid, isFixed, search, page, limit } = Route.useSearch();
  const { mediaUid } = useWorkspace();
  const navigate = useNavigate();

  const [data, setData] = React.useState<AdListResponse>({ items: [], total: 0 });
  const [listError, setListError] = React.useState<string | null>(null);
  const [optionsLoading, setOptionsLoading] = React.useState(false);

  const [editions, setEditions] = React.useState<EditionResponse[]>([]);
  const [sections, setSections] = React.useState<SectionResponse[]>([]);
  const [adRegions, setAdRegions] = React.useState<AdRegionResponse[]>([]);

  const [selectedAdUid, setSelectedAdUid] = React.useState<string | null>(null);
  const sidebarAd = React.useMemo(
    () => data.items.find((item) => item.uid === selectedAdUid) ?? null,
    [data.items, selectedAdUid],
  );

  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [mode, setMode] = React.useState<'create' | 'edit'>('create');
  const [selectedAd, setSelectedAd] = React.useState<AdResponse | null>(null);
  const [adForm, setAdForm] = React.useState<AdFormData>(EMPTY_AD_FORM);
  const [submitting, setSubmitting] = React.useState(false);
  const [formError, setFormError] = React.useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string[]>>({});
  const [deleteAlertOpen, setDeleteAlertOpen] = React.useState(false);

  const { inputValue, setInputValue } = useDebouncedSearch({
    value: search,
    onDebouncedChange: (debouncedValue) => {
      void navigateSearch({ search: debouncedValue, page: 1 });
    },
  });

  const refreshData = React.useCallback(async (): Promise<void> => {
    if (!mediaUid) {
      setData({ items: [], total: 0 });
      return;
    }
    try {
      setListError(null);
      const isFixedMode = isFixed === 'fixed';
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
            adRegionUid: adRegionUid || undefined,
          }),
        page,
        limit,
        sortBy: 'pubDate',
        sortOrder: 'desc',
        search: search || undefined,
      });
      const result = await fetchApi<AdListResponse>(`/desk/ad${qs}`);
      if (result) setData(result);
    } catch (err) {
      const message = err instanceof ApiError
        ? `광고 목록을 불러올 수 없습니다. (${getErrorMessage(err)})`
        : '광고 목록을 불러올 수 없습니다.';
      setListError(message);
      logger.error('Failed to load ads', { err });
    }
  }, [mediaUid, isFixed, pubDate, pageNumber, editionUid, sectionUid, adRegionUid, page, limit, search]);

  React.useEffect(() => { void refreshData(); }, [refreshData]);

  const loadOptions = React.useCallback(async (): Promise<void> => {
    if (!mediaUid) {
      setEditions([]);
      setSections([]);
      setAdRegions([]);
      return;
    }
    setOptionsLoading(true);
    try {
      const [editionResult, sectionResult, adRegionResult] = await Promise.all([
        fetchApi<EditionListResponse>(`/code/edition${buildQueryString({ mediaUid })}`),
        fetchApi<SectionListResponse>(`/code/section${buildQueryString({ mediaUid })}`),
        fetchApi<AdRegionListResponse>(`/code/ad-region${buildQueryString({ mediaUid })}`),
      ]);
      setEditions((editionResult?.items ?? []).filter((item) => item.isUse !== false));
      setSections((sectionResult?.items ?? []).filter((item) => item.isUse !== false));
      setAdRegions((adRegionResult?.items ?? []).filter((item) => item.isUse !== false));
    } catch (err) {
      logger.error('Failed to load select options', { err });
    } finally {
      setOptionsLoading(false);
    }
  }, [mediaUid]);

  React.useEffect(() => { void loadOptions(); }, [loadOptions]);

  function navigateSearch(changes: Record<string, unknown>): void {
    void navigate({
      to: '/desk/ad',
      search: {
        pubDate,
        pageNumber,
        editionUid,
        sectionUid,
        adRegionUid,
        isFixed,
        search,
        page,
        limit,
        ...changes,
      },
    });
  }

  const pageCount = Math.max(1, Math.ceil(data.total / limit));

  const paginationColumns = React.useMemo<ColumnDef<AdResponse>[]>(
    () => [{ id: 'uid', accessorKey: 'uid' }],
    [],
  );

  const pagination = React.useMemo<PaginationState>(
    () => ({ pageIndex: page - 1, pageSize: limit }),
    [page, limit],
  );

  const table = useReactTable<AdResponse>({
    data: data.items,
    columns: paginationColumns,
    getCoreRowModel: getCoreRowModel(),
    manualPagination: true,
    pageCount,
    state: { pagination },
    onPaginationChange: (updater) => {
      const next = typeof updater === 'function' ? updater(pagination) : updater;
      if (next.pageSize !== limit) {
        navigateSearch({ limit: next.pageSize, page: 1 });
      } else if (next.pageIndex !== page - 1) {
        navigateSearch({ page: next.pageIndex + 1 });
      }
    },
  });

  const closeDialog = React.useCallback(async (): Promise<void> => {
    if (mode === 'edit' && selectedAd) {
      try {
        await fetchApi(`/desk/ad/${selectedAd.uid}/unlock`, { method: 'POST' });
      } catch {
        // ignore
      }
    }
    setDialogOpen(false);
    setSelectedAd(null);
    setAdForm(EMPTY_AD_FORM);
    setFieldErrors({});
    setFormError(null);
    setDeleteAlertOpen(false);
  }, [mode, selectedAd]);

  const startCreate = React.useCallback((): void => {
    setMode('create');
    setSelectedAd(null);
    setAdForm({
      ...EMPTY_AD_FORM,
      pubDate,
      editionUid: editions[0]?.uid ?? '',
      sectionUid: sections[0]?.uid ?? '',
    });
    setFieldErrors({});
    setFormError(null);
    setDialogOpen(true);
  }, [pubDate, editions, sections]);

  const startEdit = React.useCallback(
    async (ad: AdResponse): Promise<void> => {
      try {
        await fetchApi(`/desk/ad/${ad.uid}/lock`, { method: 'POST' });
      } catch (err) {
        setListError(getErrorMessage(err, '광고를 열 수 없습니다.'));
        return;
      }
      setSelectedAd(ad);
      setMode('edit');
      setAdForm({
        pubDate: ad.pubDate,
        editionUid: ad.editionUid,
        sectionUid: ad.sectionUid,
        regionUid: ad.adRegionUid ?? '',
        page: ad.page,
        baseCode: ad.baseCode,
        title: ad.title,
        description: ad.description ?? '',
        isFixed: ad.isFixed,
      });
      setFieldErrors({});
      setFormError(null);
      setDialogOpen(true);
    },
    [],
  );

  const handleSubmit = React.useCallback(
    async (formData: AdFormData, file: File | null): Promise<void> => {
      if (!mediaUid) {
        setFormError('매체를 선택하세요.');
        return;
      }
      if (mode === 'create' && !file) {
        setFormError('파일을 선택하세요.');
        return;
      }
      setFormError(null);
      setFieldErrors({});
      setSubmitting(true);
      try {
        if (mode === 'create' && file) {
          const fd = new FormData();
          fd.append('file', file);
          fd.append('mediaUid', mediaUid);
          fd.append('pubDate', formData.pubDate);
          fd.append('editionUid', formData.editionUid);
          fd.append('sectionUid', formData.sectionUid);
          fd.append('adRegionUid', formData.regionUid);
          fd.append('page', String(formData.page));
          fd.append('baseCode', String(formData.baseCode));
          fd.append('title', formData.title);
          fd.append('isFixed', String(formData.isFixed));
          fd.append('isLock', 'false');
          fd.append('version', '1');
          if (formData.description) fd.append('description', formData.description);

          await fetchApi<AdResponse>('/desk/ad', { method: 'POST', body: fd });
        } else if (mode === 'edit' && selectedAd) {
          const body: Record<string, unknown> = {};
          if (formData.pubDate !== selectedAd.pubDate) body.pubDate = formData.pubDate;
          if (formData.editionUid !== selectedAd.editionUid) body.editionUid = formData.editionUid;
          if (formData.sectionUid !== selectedAd.sectionUid) body.sectionUid = formData.sectionUid;
          if (formData.regionUid !== (selectedAd.adRegionUid ?? '')) body.adRegionUid = formData.regionUid || null;
          if (formData.page !== selectedAd.page) body.page = formData.page;
          if (formData.baseCode !== selectedAd.baseCode) body.baseCode = formData.baseCode;
          if (formData.title !== selectedAd.title) body.title = formData.title;
          if (formData.description !== (selectedAd.description ?? '')) body.description = formData.description;
          if (formData.isFixed !== selectedAd.isFixed) body.isFixed = formData.isFixed;

          await fetchApi<AdResponse>(`/desk/ad/${selectedAd.uid}`, {
            method: 'PATCH',
            body: JSON.stringify(body),
          });
        }
        await refreshData();
        await closeDialog();
      } catch (err) {
        if (err instanceof ApiError && err.status === 422 && Object.keys(err.fieldErrors).length > 0) {
          setFieldErrors(err.fieldErrors);
          setFormError('입력값을 확인해주세요.');
        } else {
          setFormError(getErrorMessage(err));
        }
      } finally {
        setSubmitting(false);
      }
    },
    [mode, mediaUid, selectedAd, refreshData, closeDialog],
  );

  const handleDelete = React.useCallback(async (): Promise<void> => {
    if (!selectedAd) return;
    setSubmitting(true);
    try {
      await fetchApi(`/desk/ad/${selectedAd.uid}`, { method: 'DELETE' });
      await refreshData();
      await closeDialog();
    } catch (err) {
      setFormError(getErrorMessage(err));
    } finally {
      setSubmitting(false);
      setDeleteAlertOpen(false);
    }
  }, [selectedAd, refreshData, closeDialog]);

  return (
    <div className="flex h-full min-h-0 gap-4 p-4">
      <div className="flex flex-1 flex-col overflow-hidden">
        {listError && (
          <Alert variant="destructive" className="mb-2">
            <AlertDescription>{listError}</AlertDescription>
          </Alert>
        )}
        <AdSearchToolbar
          pubDate={pubDate}
          pageNumber={pageNumber}
          editionUid={editionUid}
          sectionUid={sectionUid}
          adRegionUid={adRegionUid}
          isFixed={isFixed}
          inputValue={inputValue}
          onInputChange={setInputValue}
          onNavigate={navigateSearch}
          onToggleFixed={(next) => navigateSearch({ isFixed: next, page: 1 })}
          editions={editions}
          sections={sections}
          adRegions={adRegions}
          optionsLoading={optionsLoading}
          mediaUid={mediaUid ?? null}
          onCreate={startCreate}
        />
        <div className="flex flex-1 flex-wrap content-start gap-3 overflow-auto">
          {data.items.length === 0 ? (
            <div className="flex h-32 w-full items-center justify-center text-muted-foreground">
              광고가 없습니다.
            </div>
          ) : (
            data.items.map((ad) => (
              <MediaThumbnailCard
                key={ad.uid}
                media={adToMediaItem(ad)}
                mediaType="ad"
                selected={ad.uid === selectedAdUid}
                onClick={() => setSelectedAdUid(ad.uid)}
                onDoubleClick={() => { void startEdit(ad); }}
                onEdit={() => { void startEdit(ad); }}
                onDelete={() => { setSelectedAd(ad); setDeleteAlertOpen(true); }}
              />
            ))
          )}
        </div>
        <DataTablePagination
          table={table}
          serverSide
          total={data.total}
          pageCount={pageCount}
        />
      </div>

      {sidebarAd && <AdDetailSidebar ad={sidebarAd} />}

      <AdUploadDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        mode={mode}
        mediaUid={mediaUid ?? ''}
        editions={editions}
        sections={sections}
        adRegions={adRegions}
        ad={selectedAd}
        form={adForm}
        setForm={setAdForm}
        onSubmit={handleSubmit}
        onCancel={closeDialog}
        onDelete={() => setDeleteAlertOpen(true)}
        submitting={submitting}
        formError={formError}
        fieldErrors={fieldErrors}
      />

      <AlertDialog open={deleteAlertOpen} onOpenChange={setDeleteAlertOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>광고 삭제</AlertDialogTitle>
            <AlertDialogDescription>
              &quot;{selectedAd?.title}&quot; 광고를 삭제하시겠습니까? 이 작업은 되돌릴 수 없습니다.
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
