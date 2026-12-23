import * as React from 'react';
import { createFileRoute, redirect, useNavigate } from '@tanstack/react-router';
import { z } from 'zod';
import { createLogger, fetchApi, ApiError, buildQueryString, getErrorMessage } from '@publix/core';
import type {
  ImageListResponse,
  ImageResponse,
  EditionListResponse,
  SectionListResponse,
  RegionListResponse,
  EditionResponse,
  SectionResponse,
  RegionResponse,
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
import { MediaThumbnailCard, imageToMediaItem } from '@/components/media';
import { ImageSearchToolbar, ImageDetailSidebar, ImageUploadDialog, type ImageFormData } from '@/components/image';

const logger = createLogger('DeskImage');

const today = () => {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
};

const imageSearchSchema = z.object({
  pubDate: z.string().length(8).catch(today()),
  pageNumber: z.coerce.number().int().optional().catch(undefined),
  editionUid: z.string().uuid().optional().catch(undefined),
  sectionUid: z.string().uuid().optional().catch(undefined),
  imageType: z.enum(['CUT', 'IMAGE', 'GRAPHIC']).optional().catch(undefined),
  isFixed: z.enum(['unfixed', 'fixed']).default('unfixed').catch('unfixed'),
  search: z.string().default('').catch(''),
  page: z.coerce.number().int().min(1).default(1).catch(1),
  limit: z.coerce.number().int().min(1).max(100).default(40).catch(40),
});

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

export const Route = createFileRoute('/desk/image/')({
  validateSearch: imageSearchSchema,
  beforeLoad: ({ context }) => {
    if (context.auth.isLoading) return;
    if (context.auth.isAuthenticated !== true) {
      throw redirect({ to: '/' });
    }
  },
  component: ImagePage,
});

function ImagePage(): React.ReactElement {
  const { pubDate, pageNumber, editionUid, sectionUid, imageType, isFixed, search, page, limit } = Route.useSearch();
  const { mediaUid } = useWorkspace();
  const navigate = useNavigate();

  const [data, setData] = React.useState<ImageListResponse>({ items: [], total: 0 });
  const [listError, setListError] = React.useState<string | null>(null);
  const [optionsLoading, setOptionsLoading] = React.useState(false);

  const [editions, setEditions] = React.useState<EditionResponse[]>([]);
  const [sections, setSections] = React.useState<SectionResponse[]>([]);
  const [regions, setRegions] = React.useState<RegionResponse[]>([]);

  const [selectedImageUid, setSelectedImageUid] = React.useState<string | null>(null);
  const sidebarImage = React.useMemo(
    () => data.items.find((item) => item.uid === selectedImageUid) ?? null,
    [data.items, selectedImageUid],
  );

  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [mode, setMode] = React.useState<'create' | 'edit'>('create');
  const [selectedImage, setSelectedImage] = React.useState<ImageResponse | null>(null);
  const [imageForm, setImageForm] = React.useState<ImageFormData>(EMPTY_IMAGE_FORM);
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
        imageType: imageType || undefined,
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
        sortBy: 'pubDate',
        sortOrder: 'desc',
        search: search || undefined,
      });
      const result = await fetchApi<ImageListResponse>(`/desk/image${qs}`);
      if (result) setData(result);
    } catch (err) {
      const message = err instanceof ApiError
        ? `이미지 목록을 불러올 수 없습니다. (${getErrorMessage(err)})`
        : '이미지 목록을 불러올 수 없습니다.';
      setListError(message);
      logger.error('Failed to load images', { err });
    }
  }, [mediaUid, isFixed, imageType, pubDate, pageNumber, editionUid, sectionUid, page, limit, search]);

  React.useEffect(() => { void refreshData(); }, [refreshData]);

  const loadOptions = React.useCallback(async (): Promise<void> => {
    if (!mediaUid) {
      setEditions([]);
      setSections([]);
      setRegions([]);
      return;
    }
    setOptionsLoading(true);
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
    } finally {
      setOptionsLoading(false);
    }
  }, [mediaUid]);

  React.useEffect(() => { void loadOptions(); }, [loadOptions]);

  function navigateSearch(changes: Record<string, unknown>): void {
    void navigate({
      to: '/desk/image',
      search: {
        pubDate,
        pageNumber,
        editionUid,
        sectionUid,
        imageType,
        isFixed,
        search,
        page,
        limit,
        ...changes,
      },
    });
  }

  const pageCount = Math.max(1, Math.ceil(data.total / limit));

  const paginationColumns = React.useMemo<ColumnDef<ImageResponse>[]>(
    () => [{ id: 'uid', accessorKey: 'uid' }],
    [],
  );

  const pagination = React.useMemo<PaginationState>(
    () => ({ pageIndex: page - 1, pageSize: limit }),
    [page, limit],
  );

  const table = useReactTable<ImageResponse>({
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
    if (mode === 'edit' && selectedImage) {
      try {
        await fetchApi(`/desk/image/${selectedImage.uid}/unlock`, { method: 'POST' });
      } catch {
        // ignore
      }
    }
    setDialogOpen(false);
    setSelectedImage(null);
    setImageForm(EMPTY_IMAGE_FORM);
    setFieldErrors({});
    setFormError(null);
    setDeleteAlertOpen(false);
  }, [mode, selectedImage]);

  const startCreate = React.useCallback((): void => {
    setMode('create');
    setSelectedImage(null);
    setImageForm({
      ...EMPTY_IMAGE_FORM,
      pubDate,
      editionUid: editions[0]?.uid ?? '',
      sectionUid: sections[0]?.uid ?? '',
    });
    setFieldErrors({});
    setFormError(null);
    setDialogOpen(true);
  }, [pubDate, editions, sections]);

  const startEdit = React.useCallback(
    async (image: ImageResponse): Promise<void> => {
      try {
        await fetchApi(`/desk/image/${image.uid}/lock`, { method: 'POST' });
      } catch (err) {
        setListError(getErrorMessage(err, '이미지를 열 수 없습니다.'));
        return;
      }
      setSelectedImage(image);
      setMode('edit');
      setImageForm({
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
      setDialogOpen(true);
    },
    [],
  );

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
        } else if (mode === 'edit' && selectedImage) {
          const body: Record<string, unknown> = {};
          if (formData.pubDate !== selectedImage.pubDate) body.pubDate = formData.pubDate;
          if (formData.editionUid !== selectedImage.editionUid) body.editionUid = formData.editionUid;
          if (formData.sectionUid !== selectedImage.sectionUid) body.sectionUid = formData.sectionUid;
          if (formData.regionUid !== (selectedImage.regionUid ?? '')) body.regionUid = formData.regionUid || null;
          if (formData.page !== selectedImage.page) body.page = formData.page;
          if (formData.baseCode !== selectedImage.baseCode) body.baseCode = formData.baseCode;
          if (formData.title !== selectedImage.title) body.title = formData.title;
          if (formData.description !== (selectedImage.description ?? '')) body.description = formData.description;
          if (formData.imageType !== selectedImage.imageType) body.imageType = formData.imageType;
          if (formData.isFixed !== selectedImage.isFixed) body.isFixed = formData.isFixed;
          if (formData.skipPathExtraction !== selectedImage.skipPathExtraction) body.skipPathExtraction = formData.skipPathExtraction;

          await fetchApi<ImageResponse>(`/desk/image/${selectedImage.uid}`, {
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
    [mode, mediaUid, selectedImage, refreshData, closeDialog],
  );

  const handleDelete = React.useCallback(async (): Promise<void> => {
    if (!selectedImage) return;
    setSubmitting(true);
    try {
      await fetchApi(`/desk/image/${selectedImage.uid}`, { method: 'DELETE' });
      await refreshData();
      await closeDialog();
    } catch (err) {
      setFormError(getErrorMessage(err));
    } finally {
      setSubmitting(false);
      setDeleteAlertOpen(false);
    }
  }, [selectedImage, refreshData, closeDialog]);

  return (
    <div className="flex h-full min-h-0 gap-4 p-4">
      <div className="flex flex-1 flex-col overflow-hidden">
        {listError && (
          <Alert variant="destructive" className="mb-2">
            <AlertDescription>{listError}</AlertDescription>
          </Alert>
        )}
        <ImageSearchToolbar
          pubDate={pubDate}
          pageNumber={pageNumber}
          editionUid={editionUid}
          sectionUid={sectionUid}
          imageType={imageType}
          isFixed={isFixed}
          inputValue={inputValue}
          onInputChange={setInputValue}
          onNavigate={navigateSearch}
          onToggleFixed={(next) => navigateSearch({ isFixed: next, page: 1 })}
          editions={editions}
          sections={sections}
          optionsLoading={optionsLoading}
          mediaUid={mediaUid ?? null}
          onCreate={startCreate}
        />
        <div className="flex flex-1 flex-wrap content-start gap-3 overflow-auto">
          {data.items.length === 0 ? (
            <div className="flex h-32 w-full items-center justify-center text-muted-foreground">
              이미지가 없습니다.
            </div>
          ) : (
            data.items.map((image) => (
              <MediaThumbnailCard
                key={image.uid}
                media={imageToMediaItem(image)}
                mediaType="image"
                selected={image.uid === selectedImageUid}
                onClick={() => setSelectedImageUid(image.uid)}
                onDoubleClick={() => { void startEdit(image); }}
                onEdit={() => { void startEdit(image); }}
                onDelete={() => { setSelectedImage(image); setDeleteAlertOpen(true); }}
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

      {sidebarImage && <ImageDetailSidebar image={sidebarImage} />}

      <ImageUploadDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        mode={mode}
        mediaUid={mediaUid ?? ''}
        editions={editions}
        sections={sections}
        regions={regions}
        image={selectedImage}
        form={imageForm}
        setForm={setImageForm}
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
            <AlertDialogTitle>이미지 삭제</AlertDialogTitle>
            <AlertDialogDescription>
              &quot;{selectedImage?.title}&quot; 이미지를 삭제하시겠습니까? 이 작업은 되돌릴 수 없습니다.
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
