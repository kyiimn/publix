import * as React from 'react';
import { createFileRoute, redirect, useNavigate } from '@tanstack/react-router';
import { z } from 'zod';
import { Plus, FileIcon, UploadIcon } from 'lucide-react';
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
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { DatePicker } from '@/components/ui/date-picker';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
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
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Checkbox } from '@/components/ui/checkbox';
import { usePlannerMedia } from '@/contexts/planner-media-context';
import { fetchApi, fetchBlob, arrayBufferToBase64, ApiError, buildQueryString, getErrorMessage } from '@/lib/api';
import { useDebouncedSearch } from '@/hooks/use-debounced-search';
import { cn } from '@/lib/utils';
import { Separator } from '@/components/ui/separator';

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

const IMAGE_TYPES: { value: ImageFormData['imageType']; label: string }[] = [
  { value: 'CUT', label: '컷' },
  { value: 'IMAGE', label: '이미지' },
  { value: 'GRAPHIC', label: '그래픽' },
];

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
  colorType: 'CMYK',
  isFixed: false,
};

type ImageDialogMode = 'create' | 'edit';

type ImageFormData = {
  pubDate: string;
  editionUid: string;
  sectionUid: string;
  regionUid: string;
  page: number;
  baseCode: number;
  title: string;
  description: string;
  imageType: 'CUT' | 'IMAGE' | 'GRAPHIC';
  colorType: 'CMYK' | 'GRAY' | 'RGB';
  isFixed: boolean;
};

type ImageUploadDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mode: ImageDialogMode;
  mediaUid: string;
  editions: EditionResponse[];
  sections: SectionResponse[];
  regions: RegionResponse[];
  image?: ImageResponse | null;
  form: ImageFormData;
  setForm: React.Dispatch<React.SetStateAction<ImageFormData>>;
  onSubmit: (data: ImageFormData, file: File | null) => Promise<void>;
  onDelete: () => void;
  submitting: boolean;
  formError: string | null;
  fieldErrors: Record<string, string[]>;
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
  const sidebarImage = React.useMemo(
    () => data.items.find((item) => item.uid === selectedImageUid) ?? null,
    [data.items, selectedImageUid],
  );

  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [mode, setMode] = React.useState<ImageDialogMode>('create');
  const [selectedImage, setSelectedImage] = React.useState<ImageResponse | null>(null);
  const [imageForm, setImageForm] = React.useState<ImageFormData>(EMPTY_IMAGE_FORM);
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

  const currentSearch = React.useMemo(
    () => ({
      pubDate,
      pageNumber,
      editionUid,
      sectionUid,
      imageType,
      isFixed,
      search,
      limit,
    }),
    [pubDate, pageNumber, editionUid, sectionUid, imageType, isFixed, search, limit],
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
        colorType: image.colorType,
        isFixed: image.isFixed,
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
          if (formData.colorType !== selectedImage.colorType) body.colorType = formData.colorType;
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

  return (
    <div className="flex h-full min-h-0 gap-4 p-4">
      <div className="flex flex-1 flex-col overflow-hidden">
        <div className="mb-2 flex items-center justify-between">
          <h1 className="text-xl font-bold">이미지 관리</h1>
          <Button onClick={startCreate} disabled={!mediaUid || optionsLoading}>
            <Plus />
            이미지 추가
          </Button>
        </div>
        {listError && (
          <div className="mb-2 rounded-md border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive">
            {listError}
          </div>
        )}
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <div className={cn('w-40', isFixedMode && 'pointer-events-none opacity-50')}>
            <DatePicker
              value={pubDate}
              disabled={isFixedMode}
              onChange={(v) => {
                void navigate({
                  to: '/desk/image',
                  search: {
                    pubDate: v,
                    pageNumber,
                    editionUid,
                    sectionUid,
                    imageType,
                    isFixed,
                    search,
                    page: 1,
                    limit,
                  },
                });
              }}
              placeholder="게재일"
            />
          </div>
          <Input
            type="number"
            min={1}
            placeholder="면"
            disabled={isFixedMode}
            value={pageNumber ?? ''}
            onChange={(e) => {
              const v = e.target.value;
              void navigate({
                to: '/desk/image',
                search: {
                  pubDate,
                  pageNumber: v ? Number(v) : undefined,
                  editionUid,
                  sectionUid,
                  isFixed,
                  search,
                  page: 1,
                  limit,
                },
              });
            }}
            className="w-20"
          />
          <Select
            value={editionUid ?? ''}
            onValueChange={(v) => {
              void navigate({
                to: '/desk/image',
                search: {
                  pubDate,
                  pageNumber,
                  editionUid: v || undefined,
                  sectionUid,
                  isFixed,
                  search,
                  page: 1,
                  limit,
                },
              });
            }}
            disabled={isFixedMode}
          >
            <SelectTrigger className="w-24" disabled={isFixedMode}>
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
            value={sectionUid ?? ''}
            onValueChange={(v) => {
              void navigate({
                to: '/desk/image',
                search: {
                  pubDate,
                  pageNumber,
                  editionUid,
                  sectionUid: v || undefined,
                  isFixed,
                  search,
                  page: 1,
                  limit,
                },
              });
            }}
            disabled={isFixedMode}
          >
            <SelectTrigger className="w-24" disabled={isFixedMode}>
              <SelectValue placeholder="섹션">
                {sectionUid ? (sections.find((s) => s.uid === sectionUid)?.name ?? '섹션') : '섹션'}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="">전체</SelectItem>
              {sections.map((section) => (
                <SelectItem key={section.uid} value={section.uid}>
                  {section.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select
            value={imageType ?? ''}
            onValueChange={(v) => {
              void navigate({
                to: '/desk/image',
                search: {
                  pubDate,
                  pageNumber,
                  editionUid,
                  sectionUid,
                  imageType: (v || undefined) as 'CUT' | 'IMAGE' | 'GRAPHIC' | undefined,
                  isFixed,
                  search,
                  page: 1,
                  limit,
                },
              });
            }}
          >
            <SelectTrigger className="w-24">
              <SelectValue placeholder="구분">
                {imageType ? (IMAGE_TYPES.find((item) => item.value === imageType)?.label ?? '구분') : '구분'}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="">전체</SelectItem>
              {IMAGE_TYPES.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Input
            placeholder="제목으로 검색..."
            value={inputValue}
            onChange={(event) => setInputValue(event.target.value)}
            className="max-w-[200px]"
          />
          <Tabs
            value={isFixed}
            onValueChange={(v) => {
              void navigate({
                to: '/desk/image',
                search: {
                  pubDate,
                  pageNumber,
                  editionUid,
                  sectionUid,
                  isFixed: v as 'unfixed' | 'fixed',
                  search,
                  page: 1,
                  limit,
                },
              });
            }}
          >
            <TabsList>
              <TabsTrigger value="unfixed">비고정</TabsTrigger>
              <TabsTrigger value="fixed">고정</TabsTrigger>
            </TabsList>
          </Tabs>
        </div>
        <div className="flex flex-1 flex-wrap content-start gap-3 overflow-auto">
          {data.items.length === 0 ? (
            <div className="flex h-32 w-full items-center justify-center text-muted-foreground">
              이미지가 없습니다.
            </div>
          ) : (
            data.items.map((image) => (
              <ImageThumbnailCard
                key={image.uid}
                image={image}
                selected={image.uid === selectedImageUid}
                onClick={() => setSelectedImageUid(image.uid)}
                onDoubleClick={() => { void startEdit(image); }}
              />
            ))
          )}
        </div>
        <div className="flex shrink-0 items-center justify-between border-t pt-2">
          <span className="text-sm text-muted-foreground">
            총 {data.total}건 | {page}/{pageCount}페이지
          </span>
          <div className="flex gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={page <= 1}
              onClick={() => void navigate({ to: '/desk/image', search: { ...currentSearch, page: page - 1 } })}
            >
              이전
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={page >= pageCount}
              onClick={() => void navigate({ to: '/desk/image', search: { ...currentSearch, page: page + 1 } })}
            >
              다음
            </Button>
          </div>
        </div>
      </div>

      {sidebarImage && (
        <ImageDetailSidebar image={sidebarImage} />
      )}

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

const getSelectLabel = <T extends { uid: string; name: string }>(
  items: T[],
  value: string,
  placeholder: string,
): string => {
  if (!value) return placeholder;
  return items.find((item) => item.uid === value)?.name ?? placeholder;
};

function ImageUploadDialog({
  open,
  onOpenChange,
  mode,
  editions,
  sections,
  regions,
  form: initialForm,
  setForm,
  onSubmit,
  onDelete,
  submitting,
  formError,
  fieldErrors,
}: ImageUploadDialogProps & {
  form: ImageFormData;
  setForm: React.Dispatch<React.SetStateAction<ImageFormData>>;
}): React.ReactElement {
  const isCreate = mode === 'create';
  const [selectedFile, setSelectedFile] = React.useState<File | null>(null);
  const [dragOver, setDragOver] = React.useState(false);
  const fileInputRef = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    if (!open) {
      setSelectedFile(null);
      setDragOver(false);
    }
  }, [open]);

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setSelectedFile(file);
    setForm((prev) => {
      if (prev.title.trim() === '') {
        return { ...prev, title: file.name };
      }
      return prev;
    });
    if (file.type.startsWith('image/')) {
      const img = new Image();
      img.onload = () => {
        URL.revokeObjectURL(img.src);
      };
      img.src = URL.createObjectURL(file);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      setSelectedFile(file);
      setForm((prev) => {
        if (prev.title.trim() === '') {
          return { ...prev, title: file.name };
        }
        return prev;
      });
    }
  };

  const renderFieldError = (key: keyof ImageFormData): React.ReactNode => {
    const errors = fieldErrors[key];
    if (!errors || errors.length === 0) return null;
    return <p className="text-sm text-destructive">{errors.join(', ')}</p>;
  };

  const onFormSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    void onSubmit(initialForm, selectedFile);
  };

  const handleCancel = () => {
    onOpenChange(false);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        onOpenChange(v);
        if (!v && !submitting) {
          handleCancel();
        }
      }}
    >
      <DialogContent
        className="flex max-h-[90vh] max-w-[calc(100%-2rem)] flex-col gap-2 p-4 sm:max-w-2xl"
        showCloseButton={false}
      >
        <DialogHeader className="shrink-0">
          <DialogTitle>{isCreate ? '이미지 추가' : '이미지 수정'}</DialogTitle>
          <DialogDescription className="sr-only">
            {isCreate ? '새 이미지를 업로드합니다.' : '이미지 메타데이터를 수정합니다.'}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={onFormSubmit} className="flex min-h-0 flex-1 flex-col overflow-hidden">
          {formError && (
            <div className="mb-2 shrink-0 rounded-md border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive">
              {formError}
            </div>
          )}

          {isCreate && (
            <div className="mb-3 shrink-0">
              <div
                className={cn(
                  'flex flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed p-6',
                  dragOver && 'border-primary bg-primary/5',
                )}
                onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
                onDragLeave={() => setDragOver(false)}
                onDrop={handleDrop}
              >
                {selectedFile ? (
                  <div className="flex items-center gap-2">
                    <FileIcon className="h-8 w-8" />
                    <span className="text-sm">{selectedFile.name}</span>
                    <Button type="button" variant="ghost" size="sm" onClick={() => setSelectedFile(null)}>
                      변경
                    </Button>
                  </div>
                ) : (
                  <>
                    <UploadIcon className="h-8 w-8 text-muted-foreground" />
                    <p className="text-sm text-muted-foreground">파일을 드래그하거나 클릭하여 선택</p>
                    <Button type="button" variant="outline" size="sm" onClick={() => fileInputRef.current?.click()}>
                      파일 선택
                    </Button>
                    <input
                      ref={fileInputRef}
                      type="file"
                      className="hidden"
                      accept=".jpg,.jpeg,.svg,.eps,.pdf,.ai"
                      onChange={handleFileSelect}
                    />
                  </>
                )}
              </div>
            </div>
          )}

          <div className="mb-2 grid shrink-0 grid-cols-2 gap-2">
            {/* 행 1: 게재일 | 분류(baseCode) */}
            <div className="grid gap-1">
              <div className="flex items-center gap-2">
                <Label htmlFor="pubDate" className="w-20 shrink-0 justify-end">
                  게재일 <span className="text-destructive">*</span>
                </Label>
                <div className="flex-1">
                  <DatePicker
                    id="pubDate"
                    value={initialForm.pubDate}
                    onChange={(v) => setForm((prev) => ({ ...prev, pubDate: v }))}
                    placeholder="게재일을 선택하세요"
                  />
                </div>
              </div>
              {renderFieldError('pubDate')}
            </div>

            <div className="grid gap-1">
              <div className="flex items-center gap-2">
                <Label htmlFor="baseCode" className="w-20 shrink-0 justify-end">
                  분류 <span className="text-destructive">*</span>
                </Label>
                <Input
                  id="baseCode"
                  type="number"
                  value={initialForm.baseCode}
                  onChange={(e) => setForm((prev) => ({ ...prev, baseCode: Number(e.target.value) }))}
                  className="flex-1"
                />
              </div>
              {renderFieldError('baseCode')}
            </div>

            {/* 행 2: 섹션 | 면 */}
            <div className="grid gap-1">
              <div className="flex items-center gap-2">
                <Label htmlFor="sectionUid" className="w-20 shrink-0 justify-end">
                  섹션 <span className="text-destructive">*</span>
                </Label>
                <Select
                  value={initialForm.sectionUid}
                  onValueChange={(v) => setForm((prev) => ({ ...prev, sectionUid: v ?? '' }))}
                >
                  <SelectTrigger id="sectionUid" className="flex-1">
                    <SelectValue placeholder="섹션을 선택하세요">
                      {getSelectLabel(sections, initialForm.sectionUid, '섹션을 선택하세요')}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {sections.map((section) => (
                      <SelectItem key={section.uid} value={section.uid}>
                        {section.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              {renderFieldError('sectionUid')}
            </div>

            <div className="grid gap-1">
              <div className="flex items-center gap-2">
                <Label htmlFor="page" className="w-20 shrink-0 justify-end">
                  면 <span className="text-destructive">*</span>
                </Label>
                <Input
                  id="page"
                  type="number"
                  min={1}
                  value={initialForm.page}
                  onChange={(e) => setForm((prev) => ({ ...prev, page: Number(e.target.value) }))}
                  className="flex-1"
                />
              </div>
              {renderFieldError('page')}
            </div>

            {/* 행 3: 판 | 지역 */}
            <div className="grid gap-1">
              <div className="flex items-center gap-2">
                <Label htmlFor="editionUid" className="w-20 shrink-0 justify-end">
                  판 <span className="text-destructive">*</span>
                </Label>
                <Select
                  value={initialForm.editionUid}
                  onValueChange={(v) => setForm((prev) => ({ ...prev, editionUid: v ?? '' }))}
                >
                  <SelectTrigger id="editionUid" className="flex-1">
                    <SelectValue placeholder="판을 선택하세요">
                      {getSelectLabel(editions, initialForm.editionUid, '판을 선택하세요')}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {editions.map((edition) => (
                      <SelectItem key={edition.uid} value={edition.uid}>
                        {edition.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              {renderFieldError('editionUid')}
            </div>

            <div className="grid gap-1">
              <div className="flex items-center gap-2">
                <Label htmlFor="regionUid" className="w-20 shrink-0 justify-end">
                  지역
                </Label>
                <Select
                  value={initialForm.regionUid}
                  onValueChange={(v) => setForm((prev) => ({ ...prev, regionUid: v ?? '' }))}
                >
                  <SelectTrigger id="regionUid" className="flex-1">
                    <SelectValue placeholder="지역을 선택하세요">
                      {initialForm.regionUid ? (regions.find((r) => r.uid === initialForm.regionUid)?.name ?? '지역을 선택하세요') : '지역을 선택하세요'}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="">선택 안 함</SelectItem>
                    {regions.map((region) => (
                      <SelectItem key={region.uid} value={region.uid}>
                        {region.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              {renderFieldError('regionUid')}
            </div>

            {/* 행 4: 구분 | 고정 */}
            <div className="grid gap-1">
              <div className="flex items-center gap-2">
                <Label htmlFor="imageType" className="w-20 shrink-0 justify-end">
                  구분 <span className="text-destructive">*</span>
                </Label>
                <Select
                  value={initialForm.imageType}
                  onValueChange={(v) => setForm((prev) => ({ ...prev, imageType: v as ImageFormData['imageType'] }))}
                >
                  <SelectTrigger id="imageType" className="flex-1">
                    <SelectValue placeholder="타입을 선택하세요">
                      {IMAGE_TYPES.find((item) => item.value === initialForm.imageType)?.label ?? '타입을 선택하세요'}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {IMAGE_TYPES.map((item) => (
                      <SelectItem key={item.value} value={item.value}>
                        {item.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              {renderFieldError('imageType')}
            </div>

            <div className="grid gap-1">
              <div className="flex items-center gap-2">
                <Label htmlFor="isFixed" className="w-20 shrink-0 justify-end">
                  고정
                </Label>
                <div className="flex flex-1 items-center gap-2">
                  <Checkbox
                    id="isFixed"
                    checked={initialForm.isFixed}
                    onCheckedChange={(checked) =>
                      setForm((prev) => ({ ...prev, isFixed: checked === true }))
                    }
                  />
                  <Label htmlFor="isFixed">고정</Label>
                </div>
              </div>
              {renderFieldError('isFixed')}
            </div>

            {/* 행 5: 제목 (전체 너비) */}
            <div className="col-span-2 grid gap-1">
              <div className="flex items-center gap-2">
                <Label htmlFor="title" className="w-20 shrink-0 justify-end">
                  제목 <span className="text-destructive">*</span>
                </Label>
                <Input
                  id="title"
                  value={initialForm.title}
                  onChange={(e) => setForm((prev) => ({ ...prev, title: e.target.value }))}
                  placeholder="제목을 입력하세요"
                  className="flex-1"
                />
              </div>
              {renderFieldError('title')}
            </div>

            {/* 행 6: 설명 (전체 너비) */}
            <div className="col-span-2 grid gap-1">
              <div className="flex items-start gap-2">
                <Label htmlFor="description" className="w-20 shrink-0 justify-end pt-2">
                  설명
                </Label>
                <Textarea
                  id="description"
                  value={initialForm.description}
                  onChange={(e) => setForm((prev) => ({ ...prev, description: e.target.value }))}
                  placeholder="설명을 입력하세요"
                  className="min-h-[120px] flex-1 resize-none"
                />
              </div>
              {renderFieldError('description')}
            </div>
          </div>

          <div className="mt-2 flex shrink-0 items-center gap-2">
            {!isCreate && (
              <Button type="button" variant="destructive" onClick={onDelete} disabled={submitting}>
                삭제
              </Button>
            )}
            <div className="flex-1" />
            <Button type="button" variant="outline" onClick={handleCancel} disabled={submitting}>
              취소
            </Button>
            <Button type="submit" disabled={submitting}>
              {submitting ? '저장 중...' : '저장'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

const getMimeType = (extension: string): string => {
  const map: Record<string, string> = {
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    svg: 'image/svg+xml',
    eps: 'application/postscript',
    pdf: 'application/pdf',
    ai: 'application/pdf',
  };
  return map[extension.toLowerCase()] ?? 'application/octet-stream';
};

type ImageThumbnailCardProps = {
  image: ImageResponse;
  selected: boolean;
  onClick: () => void;
  onDoubleClick: () => void;
};

function ImageThumbnailCard({ image, selected, onClick, onDoubleClick }: ImageThumbnailCardProps): React.ReactElement {
  const [thumbnail, setThumbnail] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(true);

  React.useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const buffer = await fetchBlob(`/storage/image/${image.uid}?variant=thumb`);
        if (!cancelled) {
          const base64 = arrayBufferToBase64(buffer);
          const mimeType = getMimeType(image.extension);
          setThumbnail(`data:${mimeType};base64,${base64}`);
        }
      } catch {
        // ignore — placeholder will show
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [image.uid, image.extension]);

  return (
    <div
      className={cn(
        'flex cursor-pointer flex-col gap-1 rounded-lg border p-2 hover:bg-accent',
        selected && 'border-primary ring-2 ring-primary/30',
      )}
      onClick={onClick}
      onDoubleClick={onDoubleClick}
    >
      <div className="flex h-36 w-36 items-center justify-center overflow-hidden rounded-md bg-muted">
        {loading ? (
          <div className="text-xs text-muted-foreground">로딩...</div>
        ) : thumbnail ? (
          <img src={thumbnail} alt={image.title} className="h-full w-full object-contain" />
        ) : (
          <div className="flex flex-col items-center gap-1 text-muted-foreground">
            <FileIcon className="h-8 w-8" />
            <span className="text-xs uppercase">{image.extension}</span>
          </div>
        )}
      </div>
      <div className="w-full overflow-hidden text-ellipsis whitespace-nowrap text-sm font-medium">{image.title}</div>
      <div className="text-xs text-muted-foreground">
        {image.page}면 | {image.editionName} | {image.imageType}
      </div>
      <div className="text-xs text-muted-foreground">
        {image.width}×{image.height} | {image.colorType}
      </div>
    </div>
  );
}

type ImageDetailSidebarProps = {
  image: ImageResponse;
};

function ImageDetailSidebar({ image }: ImageDetailSidebarProps): React.ReactElement {
  const [thumbnail, setThumbnail] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(true);

  React.useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const buffer = await fetchBlob(`/storage/image/${image.uid}?variant=thumb`);
        if (!cancelled) {
          const base64 = arrayBufferToBase64(buffer);
          const mimeType = getMimeType(image.extension);
          setThumbnail(`data:${mimeType};base64,${base64}`);
        }
      } catch {
        // ignore
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [image.uid, image.extension]);

  return (
    <div className="flex w-72 shrink-0 flex-col gap-2 overflow-auto border-l pl-4">
      <div className="flex aspect-square w-full items-center justify-center overflow-hidden rounded-lg bg-muted">
        {loading ? (
          <div className="text-xs text-muted-foreground">로딩...</div>
        ) : thumbnail ? (
          <img src={thumbnail} alt={image.title} className="h-full w-full object-contain" />
        ) : (
          <div className="flex flex-col items-center gap-1 text-muted-foreground">
            <FileIcon className="h-12 w-12" />
            <span className="text-xs uppercase">{image.extension}</span>
          </div>
        )}
      </div>
      <div className="text-xl font-medium">{image.title}</div>
      {image.description && (
        <div className="text-base text-muted-foreground">{image.description}</div>
      )}
      <Separator />
      <div className="space-y-1.5 text-sm text-muted-foreground">
        <div>게재일: {image.pubDate}</div>
        <div>면: {image.page}</div>
        <div>판: {image.editionName}</div>
        <div>섹션: {image.sectionName}</div>
        <div>구분: {image.imageType}</div>
        <div>분류: {image.baseCode}</div>
        <div>크기: {image.width}×{image.height}</div>
        <div>해상도: {image.resolution} DPI</div>
        <div>색상: {image.colorType}</div>
        <div>파일: {image.extension} ({(image.fileSize / 1024).toFixed(1)} KB)</div>
        <div>버전: {image.version}</div>
        {image.createdUserName && <div>등록자: {image.createdUserName}</div>}
        <div>등록일: {image.createdAt}</div>
        {image.updatedUserName && <div>수정자: {image.updatedUserName}</div>}
        <div>수정일: {image.updatedAt}</div>
      </div>
    </div>
  );
}
