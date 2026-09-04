import * as React from 'react';
import type { ColumnDef, OnChangeFn, SortingState } from '@tanstack/react-table';
import { FileIcon, Plus } from 'lucide-react';
import { createLogger } from '@paper-gen/core';
import type {
  AdListResponse,
  AdRegionListResponse,
  AdRegionResponse,
  AdResponse,
  EditionListResponse,
  EditionResponse,
  SectionListResponse,
  SectionResponse,
} from '@paper-gen/dto';
import { DataTable } from '@/components/data-table/data-table';
import { DataTableColumnHeader } from '@/components/data-table/data-table-column-header';
import { AdUploadDialog } from '@/components/ad/ad-upload-dialog';
import type { AdFormData } from '@/components/ad/types';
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

import { fetchApi, fetchBlob, arrayBufferToBase64, ApiError, buildQueryString, getErrorMessage } from '@/lib/api';
import { getMimeType } from '@/components/media';
import { pxToMm } from '@/lib/utils';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger,
  renderContextMenuItems,
  type ContextMenuItemDescriptor,
} from '@/components/editor/context-menu';
import { addAdToPlaceGun } from '@/components/editor/place-gun-helpers';
import { useEditManagerContext } from '@/contexts/edit-manager-context';

const logger = createLogger('EditorAdPane');

const adPaneColumns: ColumnDef<AdResponse>[] = [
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
    accessorKey: 'colorType',
    enableSorting: false,
    header: ({ column }) => <DataTableColumnHeader column={column} title="색상" />,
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

export type AdPaneFilters = {
  pubDate: string;
  pageNumber: number | '';
  editionUid: string;
  adRegionUid: string;
  isFixed: 'unfixed' | 'fixed';
};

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

type AdPaneProps = {
  mediaUid: string | undefined;
  filters: AdPaneFilters;
  onFiltersChange: (filters: AdPaneFilters) => void;
  listRatio: number;
  onListRatioChange: (ratio: number) => void;
  onAdDoubleClick?: (ad: AdResponse) => void;
};

const updateFilters = (
  prev: AdPaneFilters,
  patch: Partial<AdPaneFilters>,
): AdPaneFilters => ({ ...prev, ...patch });

export function AdPane({
  mediaUid,
  filters,
  onFiltersChange,
  listRatio,
  onListRatioChange,
  onAdDoubleClick,
}: AdPaneProps): React.ReactElement {
  const editManager = useEditManagerContext();
  const { pubDate, pageNumber, editionUid, adRegionUid, isFixed } = filters;
  const isFixedMode = isFixed === 'fixed';

  const [sorting, setSorting] = React.useState<SortingState>([{ id: 'page', desc: false }]);
  const [data, setData] = React.useState<AdListResponse>({ items: [], total: 0 });
  const [listError, setListError] = React.useState<string | null>(null);
  const [editions, setEditions] = React.useState<EditionResponse[]>([]);
  const [sections, setSections] = React.useState<SectionResponse[]>([]);
  const [adRegions, setAdRegions] = React.useState<AdRegionResponse[]>([]);
  const [selectedAd, setSelectedAd] = React.useState<AdResponse | null>(null);

  const [editorOpen, setEditorOpen] = React.useState(false);
  const [editorAd, setEditorAd] = React.useState<AdResponse | null>(null);
  const [mode, setMode] = React.useState<'create' | 'edit'>('create');
  const [form, setForm] = React.useState<AdFormData>(EMPTY_AD_FORM);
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
      const sortBy = rawSortBy && isSortableField(rawSortBy) ? rawSortBy : 'pubDate';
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
            adRegionUid: adRegionUid || undefined,
          }),
        page: 1,
        limit: LIST_LIMIT,
        sortBy,
        sortOrder,
      });
      const result = await fetchApi<AdListResponse>(`/desk/ad${qs}`);
      if (result) {
        setData(result);
      }
    } catch (err) {
      const message =
        err instanceof ApiError
          ? `광고 목록을 불러올 수 없습니다. (${getErrorMessage(err)})`
          : '광고 목록을 불러올 수 없습니다.';
      setListError(message);
      logger.error('Failed to load ads', { err });
    }
  }, [mediaUid, isFixedMode, pubDate, pageNumber, editionUid, adRegionUid, sorting]);

  React.useEffect(() => {
    void refreshData();
  }, [refreshData]);

  const loadOptions = React.useCallback(async (): Promise<void> => {
    if (!mediaUid) {
      setEditions([]);
      setSections([]);
      setAdRegions([]);
      return;
    }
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
    }
  }, [mediaUid]);

  React.useEffect(() => {
    void loadOptions();
  }, [loadOptions]);

  const handleRowClick = React.useCallback((ad: AdResponse): void => {
    setSelectedAd(ad);
  }, []);

  const startCreate = React.useCallback((): void => {
    setMode('create');
    setEditorAd(null);
    setForm({
      ...EMPTY_AD_FORM,
      pubDate: pubDate || today(),
      editionUid: filters.editionUid || (editions[0]?.uid ?? ''),
      sectionUid: sections[0]?.uid ?? '',
      regionUid: filters.adRegionUid || '',
      page: filters.pageNumber || 1,
    });
    setFieldErrors({});
    setFormError(null);
    setEditorOpen(true);
  }, [pubDate, filters, editions, sections]);

  const openEditor = React.useCallback(
    async (ad: AdResponse): Promise<void> => {
      try {
        await fetchApi(`/desk/ad/${ad.uid}/lock`, { method: 'POST' });
      } catch (err) {
        setFormError(getErrorMessage(err, '광고를 열 수 없습니다.'));
        return;
      }
      setMode('edit');
      setEditorAd(ad);
      setForm({
        pubDate: ad.pubDate,
        editionUid: ad.editionUid,
        sectionUid: ad.sectionUid,
        regionUid: ad.adRegionUid,
        page: ad.page,
        baseCode: ad.baseCode,
        title: ad.title,
        description: ad.description ?? '',
        isFixed: ad.isFixed,
      });
      setFieldErrors({});
      setFormError(null);
      setEditorOpen(true);
    },
    [],
  );

  const handleRowDoubleClick = React.useCallback(
    (ad: AdResponse): void => {
      if (onAdDoubleClick) {
        onAdDoubleClick(ad);
        return;
      }
      if (editManager) addAdToPlaceGun(editManager, ad);
    },
    [onAdDoubleClick, editManager],
  );

  const handleRowContextMenu = React.useCallback(
    (ad: AdResponse): void => {
      setSelectedAd(ad);
    },
    [],
  );

  const handleContextMenuDelete = React.useCallback((ad: AdResponse): void => {
    setEditorAd(ad);
    setDeleteAlertOpen(true);
  }, []);

  const contextMenuItems = React.useMemo<ContextMenuItemDescriptor[]>((): ContextMenuItemDescriptor[] => {
    if (!selectedAd) {
      return [{ type: 'item', label: 'Place Gun에 추가', onSelect: (): void => { /* no-op */ }, disabled: true }];
    }
    return [
      { type: 'item', label: 'Place Gun에 추가', onSelect: (): void => { if (editManager) addAdToPlaceGun(editManager, selectedAd); } },
      { type: 'separator' },
      { type: 'item', label: '편집', onSelect: (): void => { void openEditor(selectedAd); } },
      { type: 'separator' },
      { type: 'item', label: '삭제', onSelect: (): void => { handleContextMenuDelete(selectedAd); }, destructive: true },
    ];
  }, [selectedAd, openEditor, handleContextMenuDelete, editManager]);

  const closeEditor = React.useCallback(async (): Promise<void> => {
    if (mode === 'edit' && editorAd) {
      try {
        await fetchApi(`/desk/ad/${editorAd.uid}/unlock`, { method: 'POST' });
      } catch {
        // Silently ignore unlock errors
      }
    }
    setEditorOpen(false);
    setEditorAd(null);
    setForm(EMPTY_AD_FORM);
    setFieldErrors({});
    setFormError(null);
    setDeleteAlertOpen(false);
  }, [mode, editorAd]);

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
      if (mode === 'edit' && !editorAd) return;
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
        } else if (mode === 'edit' && editorAd) {
          const body: Record<string, unknown> = {};
          if (formData.pubDate !== editorAd.pubDate) body.pubDate = formData.pubDate;
          if (formData.editionUid !== editorAd.editionUid) body.editionUid = formData.editionUid;
          if (formData.sectionUid !== editorAd.sectionUid) body.sectionUid = formData.sectionUid;
          if (formData.regionUid !== (editorAd.adRegionUid ?? '')) body.adRegionUid = formData.regionUid || null;
          if (formData.page !== editorAd.page) body.page = formData.page;
          if (formData.baseCode !== editorAd.baseCode) body.baseCode = formData.baseCode;
          if (formData.title !== editorAd.title) body.title = formData.title;
          if (formData.description !== (editorAd.description ?? '')) body.description = formData.description;
          if (formData.isFixed !== editorAd.isFixed) body.isFixed = formData.isFixed;

          await fetchApi<AdResponse>(`/desk/ad/${editorAd.uid}`, {
            method: 'PATCH',
            body: JSON.stringify(body),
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
          logger.error('Failed to save ad', { err });
        }
      } finally {
        setSubmitting(false);
      }
    },
    [mode, mediaUid, editorAd, refreshData, closeEditor],
  );

  const handleDelete = React.useCallback(async (): Promise<void> => {
    const target = editorAd;
    if (!target) return;
    setSubmitting(true);
    try {
      await fetchApi(`/desk/ad/${target.uid}`, { method: 'DELETE' });
      await refreshData();
      await closeEditor();
      setSelectedAd((prev) => (prev?.uid === target.uid ? null : prev));
    } catch (err) {
      setFormError(getErrorMessage(err));
      logger.error('Failed to delete ad', { err });
    } finally {
      setSubmitting(false);
      setDeleteAlertOpen(false);
    }
  }, [editorAd, refreshData, closeEditor]);

  const handleSortingChange: OnChangeFn<SortingState> = React.useCallback((updater) => {
    setSorting(updater);
  }, []);

  const containerRef = React.useRef<HTMLDivElement>(null);
  const [resizing, setResizing] = React.useState(false);

  const handleResize = React.useCallback(
    (clientY: number): void => {
      const container = containerRef.current;
      if (!container) return;
      const rect = container.getBoundingClientRect();
      const ratio = (clientY - rect.top) / rect.height;
      onListRatioChange(Math.max(0.1, Math.min(0.9, ratio)));
    },
    [onListRatioChange],
  );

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
          value={adRegionUid}
          onValueChange={(v) => onFiltersChange(updateFilters(filters, { adRegionUid: v ?? '' }))}
          disabled={isFixedMode}
        >
          <SelectTrigger className="w-24" disabled={isFixedMode}>
            <SelectValue placeholder="광고지역">
              {adRegionUid ? (adRegions.find((r) => r.uid === adRegionUid)?.name ?? '광고지역') : '광고지역'}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="">전체</SelectItem>
            {adRegions.map((region) => (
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
                columns={adPaneColumns}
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
          {selectedAd ? (
            <AdPreview ad={selectedAd} />
          ) : (
            <div className="flex h-full items-center justify-center text-muted-foreground">
              광고를 선택하면 미리보기가 표시됩니다.
            </div>
          )}
        </div>
      </div>

      <AdUploadDialog
        open={editorOpen}
        onOpenChange={setEditorOpen}
        mode={mode}
        mediaUid={mediaUid ?? ''}
        editions={editions}
        sections={sections}
        adRegions={adRegions}
        ad={editorAd}
        form={form}
        setForm={setForm}
        onSubmit={handleSubmit}
        onCancel={() => { void closeEditor(); }}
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
              &quot;{editorAd?.title}&quot; 광고를 삭제하시겠습니까? 이 작업은 되돌릴 수 없습니다.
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

type AdPreviewProps = {
  ad: AdResponse;
};

function AdPreview({ ad }: AdPreviewProps): React.ReactElement {
  const [workSrc, setWorkSrc] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    let cancelled = false;
    setWorkSrc(null);
    setLoading(true);
    setError(null);
    void (async () => {
      try {
        const buffer = await fetchBlob(`/storage/ad/${ad.uid}?variant=work`);
        if (cancelled) return;
        const base64 = arrayBufferToBase64(buffer);
        const mimeType = getMimeType(ad.extension);
        setWorkSrc(`data:${mimeType};base64,${base64}`);
      } catch (err) {
        if (!cancelled) {
          setError(getErrorMessage(err, '광고 이미지를 불러올 수 없습니다.'));
          logger.error('Failed to load work ad image', { err });
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [ad.uid, ad.extension, ad.updatedAt]);

  if (loading) {
    return (
      <div className="flex h-full items-center justify-center text-muted-foreground">
        로딩...
      </div>
    );
  }

  if (error || !workSrc) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 text-muted-foreground">
        <FileIcon className="h-12 w-12" />
        <span className="text-xs">{error ?? '광고 이미지를 표시할 수 없습니다.'}</span>
        <span className="text-xs uppercase">{ad.extension}</span>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col gap-2">
      <div className="text-base font-semibold">{ad.title}</div>
      <div className="text-xs text-muted-foreground">
        {ad.editionName} · {ad.page}면 · {ad.colorType}
      </div>
      <div className="text-xs text-muted-foreground">
        크기: {pxToMm(ad.width, ad.resolution)}×{pxToMm(ad.height, ad.resolution)}mm ({ad.width}×{ad.height}px) · {ad.resolution} DPI
      </div>
      <div className="flex flex-1 min-h-0 items-center justify-center overflow-auto">
        <img src={workSrc} alt={ad.title} className="max-h-full max-w-full object-contain" />
      </div>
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
      className={cn('shrink-0 cursor-row-resize py-1.5')}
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