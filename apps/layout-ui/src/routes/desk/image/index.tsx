import * as React from 'react';
import { createFileRoute, redirect, useNavigate } from '@tanstack/react-router';
import { z } from 'zod';
import { createLogger } from '@paper-gen/core';
import type {
  ImageListResponse,
  ImageResponse,
  EditionListResponse,
  SectionListResponse,
  RegionListResponse,
  EditionResponse,
  SectionResponse,
  RegionResponse,
} from '@paper-gen/dto';
import { usePlannerMedia } from '@/contexts/planner-media-context';
import { fetchApi, ApiError, buildQueryString, getErrorMessage } from '@/lib/api';
import { useDebouncedSearch } from '@/hooks/use-debounced-search';
import {
  MediaThumbnailCard,
  MediaDetailSidebar,
  MediaUploadDialog,
  MediaSearchToolbar,
  imageToMediaItem,
  type MediaItem,
  type MediaFormData,
  type MediaSelectOption,
} from '@/components/media';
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

const EMPTY_IMAGE_FORM: MediaFormData = {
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
  const { mediaUid } = usePlannerMedia();
  const navigate = useNavigate();
  const isFixedMode = isFixed === 'fixed';

  const [data, setData] = React.useState<ImageListResponse>({
    items: [],
    total: 0,
  });
  const [listError, setListError] = React.useState<string | null>(null);
  const [optionsLoading, setOptionsLoading] = React.useState(false);

  const [editions, setEditions] = React.useState<EditionResponse[]>([]);
  const [sections, setSections] = React.useState<SectionResponse[]>([]);
  const [regions, setRegions] = React.useState<RegionResponse[]>([]);

  const [selectedImageUid, setSelectedImageUid] = React.useState<string | null>(null);
  const mediaItems = React.useMemo(
    () => data.items.map((item) => imageToMediaItem(item)),
    [data.items],
  );
  const sidebarMedia = React.useMemo(
    () => mediaItems.find((item) => item.uid === selectedImageUid) ?? null,
    [mediaItems, selectedImageUid],
  );

  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [mode, setMode] = React.useState<'create' | 'edit'>('create');
  const [selectedImage, setSelectedImage] = React.useState<ImageResponse | null>(null);
  const [imageForm, setImageForm] = React.useState<MediaFormData>(EMPTY_IMAGE_FORM);
  const [submitting, setSubmitting] = React.useState(false);
  const [formError, setFormError] = React.useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string[]>>({});
  const [deleteAlertOpen, setDeleteAlertOpen] = React.useState(false);

  const { inputValue, setInputValue } = useDebouncedSearch({
    value: search,
    onDebouncedChange: (debouncedValue) => {
      void navigate({
        to: '/desk/image',
        search: {
          pubDate,
          pageNumber,
          editionUid,
          sectionUid,
          imageType,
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
  }, [mediaUid, isFixedMode, imageType, pubDate, pageNumber, editionUid, sectionUid, page, limit, search]);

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

  React.useEffect(() => {
    void loadOptions();
  }, [loadOptions]);

  const navigateSearch = React.useCallback(
    (changes: Record<string, unknown>) => {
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
    },
    [navigate, pubDate, pageNumber, editionUid, sectionUid, imageType, isFixed, search, page, limit],
  );

  const pageCount = Math.max(1, Math.ceil(data.total / limit));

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
    async (media: MediaItem): Promise<void> => {
      const image = data.items.find((item) => item.uid === media.uid) ?? null;
      if (!image) return;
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
      });
      setFieldErrors({});
      setFormError(null);
      setDialogOpen(true);
    },
    [data.items],
  );

  const handleSubmit = React.useCallback(
    async (formData: MediaFormData, file: File | null): Promise<void> => {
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
          fd.append('imageType', formData.imageType ?? 'IMAGE');
          fd.append('title', formData.title);
          fd.append('isFixed', String(formData.isFixed));
          fd.append('isLock', 'false');
          fd.append('version', '1');
          if (formData.regionUid) fd.append('regionUid', formData.regionUid);
          if (formData.description) fd.append('description', formData.description);

          await fetchApi<ImageResponse>('/desk/image', {
            method: 'POST',
            body: fd,
          });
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

          await fetchApi<ImageResponse>(`/desk/image/${selectedImage.uid}`, {
            method: 'PATCH',
            body: JSON.stringify(body),
          });
        }
        await refreshData();
        await closeDialog();
      } catch (err) {
        if (err instanceof ApiError && err.status === 422) {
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

  const toSelectOption = (item: { uid: string; name: string }): MediaSelectOption => item;

  return (
    <div className="flex h-full min-h-0 gap-4 p-4">
      <div className="flex flex-1 flex-col overflow-hidden">
        {listError && (
          <div className="mb-2 rounded-md border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive">
            {listError}
          </div>
        )}
        <MediaSearchToolbar
          mediaType="image"
          pubDate={pubDate}
          pageNumber={pageNumber}
          editionUid={editionUid}
          sectionUid={sectionUid}
          regionUid={undefined}
          imageType={imageType}
          isFixed={isFixed}
          search={search}
          inputValue={inputValue}
          onInputChange={setInputValue}
          onNavigate={navigateSearch}
          onToggleFixed={(next) => navigateSearch({ isFixed: next, page: 1 })}
          editions={editions.map(toSelectOption)}
          sections={sections.map(toSelectOption)}
          regions={regions.map(toSelectOption)}
          isFixedMode={isFixedMode}
          optionsLoading={optionsLoading}
          mediaUid={mediaUid ?? null}
          page={page}
          pageCount={pageCount}
          total={data.total}
          onPrevPage={() => navigateSearch({ page: page - 1 })}
          onNextPage={() => navigateSearch({ page: page + 1 })}
          onCreate={startCreate}
          title="이미지 관리"
          createLabel="이미지 추가"
          emptyMessage="이미지가 없습니다."
        />
        <div className="flex flex-1 flex-wrap content-start gap-3 overflow-auto">
          {mediaItems.length === 0 ? (
            <div className="flex h-32 w-full items-center justify-center text-muted-foreground">
              이미지가 없습니다.
            </div>
          ) : (
            mediaItems.map((media) => (
              <MediaThumbnailCard
                key={media.uid}
                media={media}
                mediaType="image"
                selected={media.uid === selectedImageUid}
                onClick={() => setSelectedImageUid(media.uid)}
                onDoubleClick={() => { void startEdit(media); }}
              />
            ))
          )}
        </div>
      </div>

      {sidebarMedia && (
        <MediaDetailSidebar media={sidebarMedia} mediaType="image" />
      )}

      <MediaUploadDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        mode={mode}
        mediaType="image"
        mediaUid={mediaUid ?? ''}
        editions={editions.map(toSelectOption)}
        sections={sections.map(toSelectOption)}
        regions={regions.map(toSelectOption)}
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
