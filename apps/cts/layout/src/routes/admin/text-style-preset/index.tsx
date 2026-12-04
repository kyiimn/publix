import { createFileRoute, useNavigate } from '@tanstack/react-router';
import * as React from 'react';
import type { OnChangeFn, SortingState } from '@tanstack/react-table';
import { z } from 'zod';
import {
  columns,
  TextStylePresetEditor,
  type TextStylePresetEditorForm,
  type TextStylePresetEditorMode,
} from '@/components/text-style-preset';
import { sanitizePartialStyle, type FontOption, type ColorOption } from '@publix/layout-editor';
import type { ParagraphStyle, TextStyle } from 'layout-element/react';
import type { TextStylePresetResponse, TextStylePresetListResponse, MediaListResponse } from '@publix/cts-dto';
import { fetchApi, ApiError, buildQueryString, createLogger } from '@publix/core';
import {
  DataTable,
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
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
  useSaveRouteSearch,
  SplitPaneBar,
} from '@publix/ui';
import { Plus } from 'lucide-react';

const logger = createLogger('TextStylePreset');

const MIN_LIST_RATIO = 0.2;
const MAX_LIST_RATIO = 0.8;
const DEFAULT_LIST_RATIO = 4 / 7;

type IsUseFilter = 'all' | 'active' | 'inactive';
type StyleTypeFilter = 'all' | 'PARAGRAPH' | 'CHARACTER';

const textStylePresetSearchSchema = z.object({
  mediaUid: z.string().default('').catch(''),
  styleType: z.enum(['all', 'PARAGRAPH', 'CHARACTER']).default('all').catch('all'),
  search: z.string().default('').catch(''),
  page: z.coerce.number().int().min(1).default(1).catch(1),
  limit: z.coerce.number().int().min(1).max(100).default(20).catch(20),
  isUse: z.enum(['all', 'active', 'inactive']).default('all').catch('all'),
  listPct: z.coerce.number().min(20).max(80).optional().catch(undefined),
});

export const Route = createFileRoute('/admin/text-style-preset/')({
  validateSearch: textStylePresetSearchSchema,
  component: TextStylePresetPage,
});

const createEmptyForm = (): TextStylePresetEditorForm => ({
  styleType: 'PARAGRAPH',
  name: '',
  sort: 0,
  isUse: true,
  basedOn: undefined,
  nextStyle: undefined,
  textStyle: {},
  paragraphStyle: {},
});

function TextStylePresetPage(): React.ReactElement {
  useSaveRouteSearch();
  const { mediaUid, styleType, search, page, limit, isUse, listPct } = Route.useSearch();
  const navigate = useNavigate();

  const [medias, setMedias] = React.useState<MediaListResponse['items']>([]);
  const [data, setData] = React.useState<TextStylePresetListResponse>({
    items: [],
    total: 0,
    page: 1,
    limit: 20,
  });
  const [error, setError] = React.useState<string | null>(null);
  const [sorting, setSorting] = React.useState<SortingState>([{ id: 'sort', desc: false }]);

  // 편집/미리보기 상태 — uid가 있으면 해당 항목, 없으면(빈 문자열) 추가 모드
  const [selectedUid, setSelectedUid] = React.useState<string | undefined>(undefined);
  const [mode, setMode] = React.useState<TextStylePresetEditorMode>('view');
  const [form, setForm] = React.useState<TextStylePresetEditorForm>(createEmptyForm());
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string[]>>({});
  const [formError, setFormError] = React.useState<string | null>(null);
  const [submitting, setSubmitting] = React.useState(false);
  const [fontOptions, setFontOptions] = React.useState<FontOption[]>([]);
  const [colorOptions, setColorOptions] = React.useState<ColorOption[]>([]);
  const [mediaPresets, setMediaPresets] = React.useState<TextStylePresetResponse[]>([]);
  // 폼에 표시되는 매체 — create 모드에서 사용자가 Select로 선택, view/edit는 프리셋의 mediaUid
  const [formMediaUid, setFormMediaUid] = React.useState<string>('');
  const [deleteAlertOpen, setDeleteAlertOpen] = React.useState(false);

  React.useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const result = await fetchApi<MediaListResponse>('/admin/media?sortBy=mediaId&sortOrder=asc');
        if (!cancelled && result) {
          setMedias(result.items);
        }
      } catch {
        setMedias([]);
      }
    })();
    void (async () => {
      try {
        const fontData = await fetchApi<{ items: { name: string }[] }>('/code/font-info?isUse=true');
        if (fontData && !cancelled) {
          setFontOptions(fontData.items);
        }
      } catch { /* ignore */ }
    })();
    void (async () => {
      try {
        const colorData = await fetchApi<{ items: ColorOption[] }>('/code/color-info?isUse=true');
        if (colorData && !cancelled) {
          setColorOptions(colorData.items);
        }
      } catch { /* ignore */ }
    })();
    return () => { cancelled = true; };
  }, []);

  const { inputValue, setInputValue } = useDebouncedSearch({
    value: search,
    onDebouncedChange: (debouncedValue) => {
      void navigate({
        to: '/admin/text-style-preset',
        search: { mediaUid, styleType, search: debouncedValue, page: 1, limit, isUse },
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
        ...(mediaUid ? { mediaUid } : {}),
        ...(styleType !== 'all' ? { styleType } : {}),
      });
      const result = await fetchApi<TextStylePresetListResponse>(`/admin/text-style-preset${qs}`);
      if (result) {
        setData(result);
      }
    } catch (err) {
      const message =
        err instanceof ApiError
          ? `스타일 목록을 불러올 수 없습니다. (HTTP ${err.status})`
          : '스타일 목록을 불러올 수 없습니다.';
      setError(message);
    }
  }, [page, limit, sorting, search, isUseApiParam, mediaUid, styleType]);

  React.useEffect(() => {
    void refreshData();
  }, [refreshData]);

  React.useEffect(() => {
    if (!formMediaUid) {
      setMediaPresets([]);
      return;
    }
    let cancelled = false;
    const qs = buildQueryString({ mediaUid: formMediaUid, limit: 100 });
    void fetchApi<TextStylePresetListResponse>(`/admin/text-style-preset${qs}`)
      .then((res) => {
        if (!cancelled && res) setMediaPresets(res.items);
      })
      .catch(() => {
        if (!cancelled) setMediaPresets([]);
      });
    return () => {
      cancelled = true;
    };
  }, [formMediaUid, data]);

  const pageCount = Math.ceil(data.total / limit);

  const handlePageIndexChange = React.useCallback((updater: number | ((old: number) => number)) => {
    const next = typeof updater === 'function' ? updater(page - 1) : updater;
    void navigate({
      to: '/admin/text-style-preset',
      search: { mediaUid, styleType, search, page: next + 1, limit, isUse },
    });
  }, [page, mediaUid, styleType, search, limit, isUse, navigate]);

  const handlePageSizeChange: OnChangeFn<number> = React.useCallback((updater) => {
    const next = typeof updater === 'function' ? updater(limit) : updater;
    void navigate({
      to: '/admin/text-style-preset',
      search: { mediaUid, styleType, search, page: 1, limit: next, isUse },
    });
  }, [mediaUid, styleType, search, limit, isUse, navigate]);

  const handleIsUseChange = React.useCallback((value: IsUseFilter) => {
    void navigate({
      to: '/admin/text-style-preset',
      search: { mediaUid, styleType, search, page: 1, limit, isUse: value },
    });
  }, [mediaUid, styleType, search, limit, navigate]);

  const handleMediaChange = React.useCallback((value: string | null) => {
    void navigate({
      to: '/admin/text-style-preset',
      search: { mediaUid: value ?? '', styleType, search, page: 1, limit, isUse },
    });
  }, [styleType, search, limit, isUse, navigate]);

  const openPreview = React.useCallback((preset: TextStylePresetResponse): void => {
    setSelectedUid(preset.uid);
    setMode('view');
    setFormMediaUid(preset.mediaUid);
    setForm({
      styleType: preset.styleType ?? 'PARAGRAPH',
      name: preset.name,
      sort: preset.sort,
      isUse: preset.isUse,
      basedOn: preset.data.basedOn,
      nextStyle: preset.data.nextStyle,
      textStyle: (preset.data.textStyle ?? {}) as Partial<TextStyle>,
      paragraphStyle: (preset.data.paragraphStyle ?? {}) as Partial<ParagraphStyle>,
    });
    setFieldErrors({});
    setFormError(null);
  }, []);

  const startCreate = React.useCallback((): void => {
    setSelectedUid(undefined);
    setMode('create');
    setFormMediaUid(mediaUid);
    setForm(createEmptyForm());
    setFieldErrors({});
    setFormError(null);
  }, [mediaUid]);

  const startEdit = React.useCallback(async (uid: string): Promise<void> => {
    setFieldErrors({});
    setFormError(null);
    try {
      const fresh = await fetchApi<TextStylePresetResponse>(`/admin/text-style-preset/${uid}`);
      if (!fresh) throw new Error('스타일을 불러올 수 없습니다.');
      setSelectedUid(fresh.uid);
      setMode('edit');
      setFormMediaUid(fresh.mediaUid);
      setForm({
        styleType: fresh.styleType ?? 'PARAGRAPH',
        name: fresh.name,
        sort: fresh.sort,
        isUse: fresh.isUse,
        basedOn: fresh.data.basedOn,
        nextStyle: fresh.data.nextStyle,
        textStyle: (fresh.data.textStyle ?? {}) as Partial<TextStyle>,
        paragraphStyle: (fresh.data.paragraphStyle ?? {}) as Partial<ParagraphStyle>,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : '스타일을 불러올 수 없습니다.';
      setFormError(message);
      logger.error('Failed to load text style preset', err);
    }
  }, []);

  const handleRowClick = React.useCallback((preset: TextStylePresetResponse): void => {
    if (mode !== 'view') return;
    openPreview(preset);
  }, [mode, openPreview]);

  const handleRowDoubleClick = React.useCallback((preset: TextStylePresetResponse): void => {
    void startEdit(preset.uid);
  }, [startEdit]);

  const handleCancel = React.useCallback((): void => {
    setMode('view');
    setForm(createEmptyForm());
    setFormMediaUid('');
    setFieldErrors({});
    setFormError(null);
  }, []);

  const handleSubmit = React.useCallback(async (): Promise<void> => {
    const cleanTextStyle = sanitizePartialStyle(form.textStyle as Record<string, unknown>) ?? {};
    const cleanParagraphStyle = form.styleType === 'CHARACTER'
      ? {}
      : (sanitizePartialStyle(form.paragraphStyle as Record<string, unknown>) ?? {});
    if (
      Object.keys(cleanTextStyle).length === 0 &&
      Object.keys(cleanParagraphStyle).length === 0 &&
      !form.basedOn
    ) {
      setFieldErrors({ entries: ['최소 1개의 스타일 속성 또는 기준 스타일이 필요합니다'] });
      return;
    }
    if (form.name.trim() === '') {
      setFieldErrors({ name: ['이름을 입력하세요'] });
      return;
    }
    if (form.sort < 0 || !Number.isInteger(form.sort)) {
      setFieldErrors({ sort: ['0 이상의 정수를 입력하세요'] });
      return;
    }
    if (!formMediaUid && mode === 'create') {
      setFieldErrors({ mediaUid: ['매체를 선택하세요'] });
      return;
    }
    setFieldErrors({});
    setFormError(null);
    setSubmitting(true);
    try {
      const payloadData = form.styleType === 'CHARACTER'
        ? {
            ...(form.basedOn !== undefined && { basedOn: form.basedOn }),
            textStyle: cleanTextStyle,
          }
        : {
            ...(form.basedOn !== undefined && { basedOn: form.basedOn }),
            ...(form.nextStyle !== undefined && { nextStyle: form.nextStyle }),
            textStyle: cleanTextStyle,
            paragraphStyle: cleanParagraphStyle,
          };
      if (mode === 'create') {
        await fetchApi<TextStylePresetResponse>('/admin/text-style-preset', {
          method: 'POST',
          body: JSON.stringify({
            mediaUid: formMediaUid,
            styleType: form.styleType,
            name: form.name.trim(),
            data: payloadData,
            sort: form.sort,
            isUse: form.isUse,
          }),
        });
      } else if (mode === 'edit' && selectedUid) {
        await fetchApi<TextStylePresetResponse>(`/admin/text-style-preset/${selectedUid}`, {
          method: 'PATCH',
          body: JSON.stringify({ data: payloadData, sort: form.sort, isUse: form.isUse }),
        });
      }
      await refreshData();
      setMode('view');
      setForm(createEmptyForm());
      setFormMediaUid('');
    } catch (err) {
      const message = err instanceof Error ? err.message : '저장에 실패했습니다.';
      setFormError(message);
      logger.error('Failed to save text style preset', err);
    } finally {
      setSubmitting(false);
    }
  }, [form, mode, selectedUid, formMediaUid, refreshData]);

  const handleDelete = React.useCallback(async (): Promise<void> => {
    if (!selectedUid) return;
    setSubmitting(true);
    try {
      await fetchApi(`/admin/text-style-preset/${selectedUid}`, { method: 'DELETE' });
      await refreshData();
      setDeleteAlertOpen(false);
      setMode('view');
      setForm(createEmptyForm());
      setFormMediaUid('');
    } catch (err) {
      const message = err instanceof Error ? err.message : '삭제에 실패했습니다.';
      setFormError(message);
      logger.error('Failed to delete text style preset', err);
    } finally {
      setSubmitting(false);
    }
  }, [selectedUid, refreshData]);

  const splitContainerRef = React.useRef<HTMLDivElement | null>(null);
  const listRatio = listPct !== undefined ? listPct / 100 : DEFAULT_LIST_RATIO;

  const commitListRatio = React.useCallback((ratio: number): void => {
    void navigate({
      to: '/admin/text-style-preset',
      search: (prev) => ({ ...prev, listPct: Math.round(ratio * 100) }),
    });
  }, [navigate]);

  const handleFormMediaChange = React.useCallback((value: string): void => {
    setFormMediaUid(value);
  }, []);

  return (
    <div className="flex flex-col gap-4 flex-1 min-h-0 overflow-hidden">
      <h1 className="text-2xl font-bold">스타일 관리</h1>
      {error && (
        <div className="border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {error}
        </div>
      )}
      <div
        className="flex flex-1 min-h-0 overflow-hidden"
        ref={splitContainerRef}
      >
        <div className="flex flex-col gap-4 overflow-hidden" style={{ width: `${listRatio * 100}%` }}>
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
            onRowClick={handleRowClick}
            onRowDoubleClick={handleRowDoubleClick}
            toolbar={() => (
              <div className="flex items-center gap-2">
                <Select value={mediaUid} onValueChange={handleMediaChange}>
                  <SelectTrigger className="w-40">
                    <SelectValue placeholder="전체 매체">
                      {mediaUid ? (medias.find((m) => m.uid === mediaUid)?.name ?? '전체 매체') : '전체 매체'}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="">전체 매체</SelectItem>
                    {medias.map((media) => (
                      <SelectItem key={media.uid} value={media.uid}>
                        {media.name}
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
                  className="max-w-40"
                />
                <Tabs
                  value={styleType}
                  onValueChange={(value) => {
                    void navigate({
                      to: '/admin/text-style-preset',
                      search: { mediaUid, styleType: value as StyleTypeFilter, search, page: 1, limit, isUse },
                    });
                  }}
                >
                  <TabsList>
                    <TabsTrigger value="all">전체</TabsTrigger>
                    <TabsTrigger value="PARAGRAPH">단락</TabsTrigger>
                    <TabsTrigger value="CHARACTER">문자</TabsTrigger>
                  </TabsList>
                </Tabs>
                <Tabs value={isUse} onValueChange={(value) => handleIsUseChange(value as IsUseFilter)}>
                  <TabsList>
                    <TabsTrigger value="all">전체</TabsTrigger>
                    <TabsTrigger value="active">활성</TabsTrigger>
                    <TabsTrigger value="inactive">비활성</TabsTrigger>
                  </TabsList>
                </Tabs>
                <Button className="ml-auto" onClick={startCreate}>
                  <Plus />
                  스타일 추가
                </Button>
              </div>
            )}
          />
        </div>
        <SplitPaneBar
          className="mx-2"
          onResize={(clientX) => {
            const container = splitContainerRef.current;
            if (!container) return;
            const rect = container.getBoundingClientRect();
            const ratio = Math.min(MAX_LIST_RATIO, Math.max(MIN_LIST_RATIO, (clientX - rect.left) / rect.width));
            commitListRatio(ratio);
          }}
        />
        <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
          <div className="flex flex-col gap-4 flex-1 min-h-0 overflow-hidden border bg-background p-4 shadow-sm">
            <TextStylePresetEditor
              mode={mode}
              form={form}
              setForm={setForm}
              uid={selectedUid}
              mediaUid={formMediaUid}
              medias={medias}
              onMediaChange={handleFormMediaChange}
              allPresets={mediaPresets.length > 0 ? mediaPresets : data.items}
              submitting={submitting}
              fieldErrors={fieldErrors}
              formError={formError}
              fontOptions={fontOptions}
              colorOptions={colorOptions}
              onSubmit={() => { void handleSubmit(); }}
              onCancel={handleCancel}
              onDelete={() => { setDeleteAlertOpen(true); }}
            />
          </div>
        </div>
      </div>
      <AlertDialog open={deleteAlertOpen} onOpenChange={setDeleteAlertOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>스타일 삭제</AlertDialogTitle>
            <AlertDialogDescription>
              &quot;{form.name}&quot; 스타일을 삭제하시겠습니까? 이 작업은 되돌릴 수 없습니다.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>취소</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => { void handleDelete(); }} disabled={submitting}>
              {submitting ? '삭제 중...' : '삭제'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}