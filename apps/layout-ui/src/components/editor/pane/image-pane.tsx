import * as React from 'react';
import type { ColumnDef, OnChangeFn, SortingState } from '@tanstack/react-table';
import { FileIcon, Plus } from 'lucide-react';
import { createLogger } from '@paper-gen/core';
import type {
  EditionListResponse,
  EditionResponse,
  ImageListResponse,
  ImageResponse,
  RegionListResponse,
  RegionResponse,
  SectionListResponse,
  SectionResponse,
} from '@paper-gen/dto';
import { DataTable } from '@/components/data-table/data-table';
import { DataTableColumnHeader } from '@/components/data-table/data-table-column-header';
import { ImageUploadDialog } from '@/components/image/image-upload-dialog';
import type { ImageFormData } from '@/components/image/types';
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
import { addImageToPlaceGun } from '@/components/editor/place-gun-helpers';
import { useEditManagerContext } from '@/contexts/edit-manager-context';

const logger = createLogger('EditorImagePane');

const imagePaneColumns: ColumnDef<ImageResponse>[] = [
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
    accessorKey: 'imageType',
    enableSorting: false,
    header: ({ column }) => <DataTableColumnHeader column={column} title="구분" />,
    meta: { className: 'w-16' },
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

export type ImagePaneFilters = {
  pubDate: string;
  pageNumber: number | '';
  editionUid: string;
  regionUid: string;
  imageType: 'IMAGE' | 'CUT' | 'GRAPHIC';
  isFixed: 'unfixed' | 'fixed';
};

const EMPTY_IMAGE_FORM: ImageFormData = {
  pubDate: '',
  editionUid: '',
  sectionUid: '',
  regionUid: '',
  page: 1,
  baseCode: 1,
  title: '',
  description: '',
  imageType: 'IMAGE',
  isFixed: false,
  skipPathExtraction: false,
};

type ImagePaneProps = {
  mediaUid: string | undefined;
  filters: ImagePaneFilters;
  onFiltersChange: (filters: ImagePaneFilters) => void;
  listRatio: number;
  onListRatioChange: (ratio: number) => void;
  onImageDoubleClick?: (image: ImageResponse) => void;
};

const updateFilters = (
  prev: ImagePaneFilters,
  patch: Partial<ImagePaneFilters>,
): ImagePaneFilters => ({ ...prev, ...patch });

export function ImagePane({
  mediaUid,
  filters,
  onFiltersChange,
  listRatio,
  onListRatioChange,
  onImageDoubleClick,
}: ImagePaneProps): React.ReactElement {
  const editManager = useEditManagerContext();
  const { pubDate, pageNumber, editionUid, regionUid, imageType, isFixed } = filters;
  const isFixedMode = isFixed === 'fixed';

  const [sorting, setSorting] = React.useState<SortingState>([{ id: 'page', desc: false }]);
  const [data, setData] = React.useState<ImageListResponse>({ items: [], total: 0 });
  const [listError, setListError] = React.useState<string | null>(null);
  const [editions, setEditions] = React.useState<EditionResponse[]>([]);
  const [sections, setSections] = React.useState<SectionResponse[]>([]);
  const [regions, setRegions] = React.useState<RegionResponse[]>([]);
  const [selectedImage, setSelectedImage] = React.useState<ImageResponse | null>(null);

  const [editorOpen, setEditorOpen] = React.useState(false);
  const [editorImage, setEditorImage] = React.useState<ImageResponse | null>(null);
  const [mode, setMode] = React.useState<'create' | 'edit'>('create');
  const [form, setForm] = React.useState<ImageFormData>(EMPTY_IMAGE_FORM);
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
        imageType,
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
      const result = await fetchApi<ImageListResponse>(`/desk/image${qs}`);
      if (result) {
        setData(result);
      }
    } catch (err) {
      const message =
        err instanceof ApiError
          ? `이미지 목록을 불러올 수 없습니다. (${getErrorMessage(err)})`
          : '이미지 목록을 불러올 수 없습니다.';
      setListError(message);
      logger.error('Failed to load images', { err });
    }
  }, [mediaUid, isFixedMode, pubDate, pageNumber, editionUid, regionUid, imageType, sorting]);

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
    try {
      const [editionResult, sectionResult, regionResult] = await Promise.all([
        fetchApi<EditionListResponse>(`/code/edition${buildQueryString({ mediaUid })}`),
        fetchApi<SectionListResponse>(`/code/section${buildQueryString({ mediaUid })}`),
        fetchApi<RegionListResponse>(`/code/region${buildQueryString({ mediaUid })}`),
      ]);
      setEditions((editionResult?.items ?? []).filter((item) => item.isUse !== false));
      setSections((sectionResult?.items ?? []).filter((item) => item.isUse !== false));
      setRegions((regionResult?.items ?? []).filter((item) => item.isUse !== false));
    } catch (err) {
      logger.error('Failed to load select options', { err });
    }
  }, [mediaUid]);

  React.useEffect(() => {
    void loadOptions();
  }, [loadOptions]);

  const handleRowClick = React.useCallback((image: ImageResponse): void => {
    setSelectedImage(image);
  }, []);

  const startCreate = React.useCallback((): void => {
    setMode('create');
    setEditorImage(null);
    setForm({
      ...EMPTY_IMAGE_FORM,
      pubDate: pubDate || today(),
      editionUid: filters.editionUid || (editions[0]?.uid ?? ''),
      sectionUid: sections[0]?.uid ?? '',
      regionUid: filters.regionUid || '',
      page: filters.pageNumber || 1,
      imageType: filters.imageType,
    });
    setFieldErrors({});
    setFormError(null);
    setEditorOpen(true);
  }, [pubDate, filters, editions, sections]);

  const openEditor = React.useCallback(
    async (image: ImageResponse): Promise<void> => {
      try {
        await fetchApi(`/desk/image/${image.uid}/lock`, { method: 'POST' });
      } catch (err) {
        setFormError(getErrorMessage(err, '이미지를 열 수 없습니다.'));
        return;
      }
      setMode('edit');
      setEditorImage(image);
      setForm({
        pubDate: image.pubDate,
        editionUid: image.editionUid,
        sectionUid: image.sectionUid,
        regionUid: image.regionUid ?? '',
        page: image.page,
        baseCode: image.baseCode,
        title: image.title,
        description: image.description ?? '',
        imageType: image.imageType,
        isFixed: image.isFixed,
        skipPathExtraction: image.skipPathExtraction,
      });
      setFieldErrors({});
      setFormError(null);
      setEditorOpen(true);
    },
    [],
  );

  const handleRowDoubleClick = React.useCallback(
    (image: ImageResponse): void => {
      if (onImageDoubleClick) {
        onImageDoubleClick(image);
        return;
      }
      if (editManager) addImageToPlaceGun(editManager, image);
    },
    [onImageDoubleClick, editManager],
  );

  const handleRowContextMenu = React.useCallback(
    (image: ImageResponse): void => {
      setSelectedImage(image);
    },
    [],
  );

  const handleContextMenuDelete = React.useCallback((image: ImageResponse): void => {
    setEditorImage(image);
    setDeleteAlertOpen(true);
  }, []);

  const contextMenuItems = React.useMemo<ContextMenuItemDescriptor[]>((): ContextMenuItemDescriptor[] => {
    if (!selectedImage) {
      return [{ type: 'item', label: 'Place Gun에 추가', onSelect: (): void => { /* no-op */ }, disabled: true }];
    }
    return [
      { type: 'item', label: 'Place Gun에 추가', onSelect: (): void => { if (editManager) addImageToPlaceGun(editManager, selectedImage); } },
      { type: 'separator' },
      { type: 'item', label: '편집', onSelect: (): void => { void openEditor(selectedImage); } },
      { type: 'separator' },
      { type: 'item', label: '삭제', onSelect: (): void => { handleContextMenuDelete(selectedImage); }, destructive: true },
    ];
  }, [selectedImage, openEditor, handleContextMenuDelete, editManager]);

  const closeEditor = React.useCallback(async (): Promise<void> => {
    if (mode === 'edit' && editorImage) {
      try {
        await fetchApi(`/desk/image/${editorImage.uid}/unlock`, { method: 'POST' });
      } catch {
        // Silently ignore unlock errors
      }
    }
    setEditorOpen(false);
    setEditorImage(null);
    setForm(EMPTY_IMAGE_FORM);
    setFieldErrors({});
    setFormError(null);
    setDeleteAlertOpen(false);
  }, [mode, editorImage]);

  const handleSubmit = React.useCallback(
    async (formData: ImageFormData, file: File | null): Promise<void> => {
      if (!mediaUid) {
        setFormError('매체를 선택하세요.');
        return;
      }
      if (mode === 'create' && !file) {
        setFormError('파일을 선택하세요.');
        return;
      }
      if (mode === 'edit' && !editorImage) return;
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
          fd.append('page', String(formData.page));
          fd.append('baseCode', String(formData.baseCode));
          fd.append('imageType', formData.imageType);
          fd.append('title', formData.title);
          fd.append('isFixed', String(formData.isFixed));
          fd.append('isLock', 'false');
          fd.append('skipPathExtraction', String(formData.skipPathExtraction));
          fd.append('version', '1');
          if (formData.regionUid) fd.append('regionUid', formData.regionUid);
          if (formData.description) fd.append('description', formData.description);

          await fetchApi<ImageResponse>('/desk/image', { method: 'POST', body: fd });
        } else if (mode === 'edit' && editorImage) {
          const body: Record<string, unknown> = {};
          if (formData.pubDate !== editorImage.pubDate) body.pubDate = formData.pubDate;
          if (formData.editionUid !== editorImage.editionUid) body.editionUid = formData.editionUid;
          if (formData.sectionUid !== editorImage.sectionUid) body.sectionUid = formData.sectionUid;
          if (formData.regionUid !== (editorImage.regionUid ?? '')) body.regionUid = formData.regionUid || null;
          if (formData.page !== editorImage.page) body.page = formData.page;
          if (formData.baseCode !== editorImage.baseCode) body.baseCode = formData.baseCode;
          if (formData.title !== editorImage.title) body.title = formData.title;
          if (formData.description !== (editorImage.description ?? '')) body.description = formData.description;
          if (formData.imageType !== editorImage.imageType) body.imageType = formData.imageType;
          if (formData.isFixed !== editorImage.isFixed) body.isFixed = formData.isFixed;
          if (formData.skipPathExtraction !== editorImage.skipPathExtraction) body.skipPathExtraction = formData.skipPathExtraction;

          await fetchApi<ImageResponse>(`/desk/image/${editorImage.uid}`, {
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
          logger.error('Failed to save image', { err });
        }
      } finally {
        setSubmitting(false);
      }
    },
    [mode, mediaUid, editorImage, refreshData, closeEditor],
  );

  const handleDelete = React.useCallback(async (): Promise<void> => {
    const target = editorImage;
    if (!target) return;
    setSubmitting(true);
    try {
      await fetchApi(`/desk/image/${target.uid}`, { method: 'DELETE' });
      await refreshData();
      await closeEditor();
      setSelectedImage((prev) => (prev?.uid === target.uid ? null : prev));
    } catch (err) {
      setFormError(getErrorMessage(err));
      logger.error('Failed to delete image', { err });
    } finally {
      setSubmitting(false);
      setDeleteAlertOpen(false);
    }
  }, [editorImage, refreshData, closeEditor]);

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
          value={imageType}
          onValueChange={(v) => onFiltersChange(updateFilters(filters, { imageType: v as 'IMAGE' | 'CUT' | 'GRAPHIC' }))}
        >
          <TabsList className="h-8">
            <TabsTrigger value="IMAGE">이미지</TabsTrigger>
            <TabsTrigger value="CUT">컷</TabsTrigger>
            <TabsTrigger value="GRAPHIC">그래픽</TabsTrigger>
          </TabsList>
        </Tabs>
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
                columns={imagePaneColumns}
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
          {selectedImage ? (
            <ImagePreview image={selectedImage} />
          ) : (
            <div className="flex h-full items-center justify-center text-muted-foreground">
              이미지를 선택하면 미리보기가 표시됩니다.
            </div>
          )}
        </div>
      </div>

      <ImageUploadDialog
        open={editorOpen}
        onOpenChange={setEditorOpen}
        mode={mode}
        mediaUid={mediaUid ?? ''}
        editions={editions}
        sections={sections}
        regions={regions}
        image={editorImage}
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
            <AlertDialogTitle>이미지 삭제</AlertDialogTitle>
            <AlertDialogDescription>
              &quot;{editorImage?.title}&quot; 이미지를 삭제하시겠습니까? 이 작업은 되돌릴 수 없습니다.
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

type ImagePreviewProps = {
  image: ImageResponse;
};

function ImagePreview({ image }: ImagePreviewProps): React.ReactElement {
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
        const buffer = await fetchBlob(`/storage/image/${image.uid}?variant=work`);
        if (cancelled) return;
        const base64 = arrayBufferToBase64(buffer);
        const mimeType = getMimeType(image.extension);
        setWorkSrc(`data:${mimeType};base64,${base64}`);
      } catch (err) {
        if (!cancelled) {
          setError(getErrorMessage(err, '이미지를 불러올 수 없습니다.'));
          logger.error('Failed to load work image', { err });
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [image.uid, image.extension, image.updatedAt]);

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
        <span className="text-xs">{error ?? '이미지를 표시할 수 없습니다.'}</span>
        <span className="text-xs uppercase">{image.extension}</span>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col gap-2">
      <div className="text-base font-semibold">{image.title}</div>
      <div className="text-xs text-muted-foreground">
        {pxToMm(image.width, image.resolution)}×{pxToMm(image.height, image.resolution)}mm ({image.width}×{image.height}px) · {image.resolution} DPI · {image.colorType}
      </div>
      <div className="flex flex-1 min-h-0 items-center justify-center overflow-auto bg-muted">
        <img src={workSrc} alt={image.title} className="max-h-full max-w-full object-contain border" />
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