import * as React from 'react';
import { z } from 'zod';
import {
  textStyleSchema,
  paragraphStyleSchema,
  type PageStructResponse,
  type MediaResponse,
  type FontInfoListResponse,
  type ColorInfoListResponse,
  type TextStylePresetListResponse,
} from '@publix/cts-dto';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Button,
  Input,
  Label,
  Tabs,
  TabsList,
  TabsTrigger,
  TabsContent,
  UnitInput,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@publix/ui';
import { fetchApi } from '@publix/core';
import {
  TextStyleSetting,
  ParagraphStyleSetting,
  DEFAULT_PREVIEW_TEXT,
  DEFAULT_TEXT_STYLE_SETTING,
  DEFAULT_PARAGRAPH_STYLE_SETTING,
  TextStyleCategoryEditor,
  NamedStyleSelector,
  TextStylePreviewBox,
  useStyleDraftState,
  sanitizePartialStyle,
  ColumnSettingPanel,
  computeEqualColumnWidths,
  padColumnWidths,
  computeEditableWidth,
  type FontOption,
  type ColorOption,
} from '@publix/layout-editor';
import { PAPER_SIZE_PRESETS, CUSTOM_PRESET_VALUE, findPresetName } from '@publix/layout-editor';
import { LayoutDocument, LayoutProvider, normalizeDocumentData, resolveNamedStyle, useLayoutContext } from 'layout-element/react';
import type {
  CMYKColorSet,
  DocumentData,
  NamedStyleDefinition,
  TextStyle,
  ParagraphStyle,
} from 'layout-element/react';
import { useSelectDefault } from '@publix/ui';

const pageStructFormSchema = z.object({
  mediaUid: z.string().uuid('매체를 선택하세요'),
  name: z.string().min(1, '지면구조명을 입력하세요').max(128, '지면구조명은 128자 이하여야 합니다'),
  paddingTop: z.number().min(0, '0 이상의 값을 입력하세요'),
  paddingBottom: z.number().min(0, '0 이상의 값을 입력하세요'),
  paddingLeft: z.number().min(0, '0 이상의 값을 입력하세요'),
  paddingRight: z.number().min(0, '0 이상의 값을 입력하세요'),
  height: z.number().positive('1 이상의 값을 입력하세요'),
  width: z.number().positive('1 이상의 값을 입력하세요'),
  sort: z.number().int().min(0, '0 이상의 정수를 입력하세요'),
  isUse: z.boolean(),
  columns: z.array(z.number()).min(1, '최소 1개의 단이 필요합니다'),
  gap: z.number().min(0, '0 이상의 값을 입력하세요'),
  styleName: z.string().optional(),
  textStyle: textStyleSchema.optional().default({}),
  paragraphStyle: paragraphStyleSchema.optional().default({}),
});

export type PageStructFormData = z.infer<typeof pageStructFormSchema>;

type PageStructDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
  pageStruct?: PageStructResponse | undefined;
  mediaUid?: string | undefined;
  onLoadData: (uid: string) => Promise<PageStructResponse>;
  onLoadMediaList: () => Promise<MediaResponse[]>;
  onSubmit: (data: PageStructFormData, textStyle: TextStyleSetting, paragraphStyle: ParagraphStyleSetting, isEdit: boolean, pageStructUid?: string) => Promise<void>;
  onDelete: (pageStructUid: string) => Promise<void>;
};

export function PageStructDialog({
  open,
  onOpenChange,
  onSaved,
  pageStruct,
  mediaUid: defaultMediaUid,
  onLoadData,
  onLoadMediaList,
  onSubmit,
  onDelete,
}: PageStructDialogProps): React.ReactElement {
  const isEdit = pageStruct !== undefined;

  const [form, setForm] = React.useState<PageStructFormData>(() => {
    const width = PAPER_SIZE_PRESETS[0][1];
    const paddingLeft = 10;
    const paddingRight = 10;
    return {
      mediaUid: '',
      name: '',
      paddingTop: 10,
      paddingBottom: 10,
      paddingLeft,
      paddingRight,
      height: PAPER_SIZE_PRESETS[0][2],
      width,
      sort: 0,
      isUse: true,
      columns: [computeEditableWidth(width, paddingLeft, paddingRight)],
      gap: 5,
      textStyle: {},
      paragraphStyle: {},
    };
  });
  const [columnWidths, setColumnWidths] = React.useState<number[]>(() =>
    padColumnWidths(form.columns, form.columns.length, computeEditableWidth(form.width, form.paddingLeft, form.paddingRight), form.gap),
  );
  const [preset, setPreset] = React.useState<string>('Broadsheet');
  const [medias, setMedias] = React.useState<MediaResponse[]>([]);
  const [fontOptions, setFontOptions] = React.useState<FontOption[]>([]);
  const [colorOptions, setColorOptions] = React.useState<ColorOption[]>([]);
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string[]>>({});
  const [error, setError] = React.useState<string | null>(null);
  const [submitting, setSubmitting] = React.useState(false);
  const [deleteAlertOpen, setDeleteAlertOpen] = React.useState(false);
  const [loading, setLoading] = React.useState(false);
  const [presetStyles, setPresetStyles] = React.useState<NamedStyleDefinition[]>([]);
  const [activeTab, setActiveTab] = React.useState<string>('basic');

  const styleDraft = useStyleDraftState({
    initial: {
      styleName: undefined,
      textStyle: { ...DEFAULT_TEXT_STYLE_SETTING },
      paragraphStyle: { ...DEFAULT_PARAGRAPH_STYLE_SETTING },
    },
  });

  const setMediaUid = React.useCallback((value: React.SetStateAction<string>) => {
    setForm((prev) => ({ ...prev, mediaUid: typeof value === 'function' ? value(prev.mediaUid) : value }));
  }, []);
  const setDraftFontFamily = React.useCallback((value: React.SetStateAction<string>) => {
    if (styleDraft.styleName !== undefined) return;
    const prev = styleDraft.textStyle.fontFamily ?? '';
    const next = typeof value === 'function' ? value(prev) : value;
    styleDraft.patchTextStyle({ fontFamily: next });
  }, [styleDraft.styleName, styleDraft.textStyle.fontFamily, styleDraft.patchTextStyle]);
  const setDraftColor = React.useCallback((value: React.SetStateAction<string>) => {
    if (styleDraft.styleName !== undefined) return;
    const prev = styleDraft.textStyle.color ?? '';
    const next = typeof value === 'function' ? value(prev) : value;
    styleDraft.patchTextStyle({ color: next });
  }, [styleDraft.styleName, styleDraft.textStyle.color, styleDraft.patchTextStyle]);
  useSelectDefault(form.mediaUid, setMediaUid, medias.map((m) => ({ value: m.uid })));
  useSelectDefault(styleDraft.textStyle.fontFamily ?? '', setDraftFontFamily, fontOptions.map((f) => ({ value: f.name })));
  useSelectDefault(styleDraft.textStyle.color ?? '', setDraftColor, colorOptions.map((c) => ({ value: c.name })));

  React.useEffect(() => {
    if (!open || !form.mediaUid) {
      setPresetStyles([]);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetchApi<TextStylePresetListResponse>(
          `/admin/text-style-preset?mediaUid=${encodeURIComponent(form.mediaUid)}&styleType=PARAGRAPH&isUse=true`,
        );
        if (res && !cancelled) {
          const next: NamedStyleDefinition[] = res.items.map((item) => ({
            name: item.name,
            type: 'paragraph',
            ...(item.data.basedOn !== undefined && { basedOn: item.data.basedOn }),
            ...(item.data.nextStyle !== undefined && { nextStyle: item.data.nextStyle }),
            ...(item.data.textStyle !== undefined && { textStyle: item.data.textStyle }),
            ...(item.data.paragraphStyle !== undefined && { paragraphStyle: item.data.paragraphStyle }),
          }));
          setPresetStyles(next);
        }
      } catch {
        if (!cancelled) setPresetStyles([]);
      }
    })();
    return () => { cancelled = true; };
  }, [open, form.mediaUid]);

  React.useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void (async () => {
      try {
        const items = await onLoadMediaList();
        if (!cancelled) {
          setMedias(items);
        }
      } catch {
        // Silently fail
      }
    })();
    void (async () => {
      try {
        const fontData = await fetchApi<FontInfoListResponse>('/code/font-info?isUse=true');
        if (fontData && !cancelled) {
          setFontOptions(fontData.items.map((f) => ({ name: f.name })));
        }
      } catch { /* ignore */ }
    })();
    void (async () => {
      try {
        const colorData = await fetchApi<ColorInfoListResponse>('/code/color-info?isUse=true');
        if (colorData && !cancelled) {
          setColorOptions(colorData.items.map((c) => ({ name: c.name, cyan: c.cyan, magenta: c.magenta, yellow: c.yellow, black: c.black })));
        }
      } catch { /* ignore */ }
    })();
    return () => { cancelled = true; };
  }, [open, onLoadMediaList]);

  React.useEffect(() => {
    if (!open) return;
    if (pageStruct) {
      setLoading(true);
      void (async () => {
        try {
          const fresh = await onLoadData(pageStruct.uid);
          const editableWidth = computeEditableWidth(fresh.data.width, fresh.data.paddingLeft, fresh.data.paddingRight);
          const initialColumns = fresh.data.columns.length > 0 ? fresh.data.columns : [editableWidth];
          setForm({
            mediaUid: fresh.mediaUid,
            name: fresh.name,
            paddingTop: fresh.data.paddingTop,
            paddingBottom: fresh.data.paddingBottom,
            paddingLeft: fresh.data.paddingLeft,
            paddingRight: fresh.data.paddingRight,
            height: fresh.data.height,
            width: fresh.data.width,
            sort: fresh.sort,
            isUse: fresh.isUse,
            columns: initialColumns,
            gap: fresh.data.gap,
            ...(fresh.data.styleName !== undefined && { styleName: fresh.data.styleName }),
            textStyle: fresh.data.textStyle ?? {},
            paragraphStyle: fresh.data.paragraphStyle ?? {},
          });
          const hasNamedStyle = fresh.data.styleName !== undefined && fresh.data.styleName.trim().length > 0;
          styleDraft.reset({
            styleName: fresh.data.styleName,
            textStyle: hasNamedStyle ? (fresh.data.textStyle ?? {}) : { ...DEFAULT_TEXT_STYLE_SETTING, ...(fresh.data.textStyle ?? {}) },
            paragraphStyle: hasNamedStyle ? (fresh.data.paragraphStyle ?? {}) : { ...DEFAULT_PARAGRAPH_STYLE_SETTING, ...(fresh.data.paragraphStyle ?? {}) },
          });
          setColumnWidths(padColumnWidths(initialColumns, initialColumns.length, editableWidth, fresh.data.gap));
          setPreset(findPresetName(fresh.data.width, fresh.data.height));
        } catch (err) {
          const message = err instanceof Error ? err.message : (String(err) || '요청을 처리할 수 없습니다.');
          setError(message);
        } finally {
          setLoading(false);
        }
      })();
    } else {
      const width = 391;
      const paddingLeft = 0;
      const paddingRight = 0;
      const columns = [computeEditableWidth(width, paddingLeft, paddingRight)];
      setForm({
        mediaUid: defaultMediaUid ?? '',
        name: '',
        paddingTop: 0,
        paddingBottom: 0,
        paddingLeft,
        paddingRight,
        height: 545,
        width,
        sort: 0,
        isUse: true,
        columns,
        gap: 0,
        textStyle: {},
        paragraphStyle: {},
      });
      setColumnWidths(padColumnWidths(columns, columns.length, computeEditableWidth(width, paddingLeft, paddingRight), 0));
      setPreset('Broadsheet');
      styleDraft.reset({
        styleName: undefined,
        textStyle: { ...DEFAULT_TEXT_STYLE_SETTING },
        paragraphStyle: { ...DEFAULT_PARAGRAPH_STYLE_SETTING },
      });
    }
    setFieldErrors({});
    setError(null);
    setSubmitting(false);
  }, [open, pageStruct, defaultMediaUid, onLoadData, styleDraft.reset]);

  const resolvedNamedStyle = React.useMemo(() => {
    if (!styleDraft.styleName) return { textStyle: {}, paragraphStyle: {} };
    return resolveNamedStyle(styleDraft.styleName, presetStyles, 'paragraph') ?? { textStyle: {}, paragraphStyle: {} };
  }, [styleDraft.styleName, presetStyles]);

  const styleOptions = React.useMemo(
    () => presetStyles.map((s) => ({ value: s.name, label: s.name })),
    [presetStyles],
  );

  const handleSubmit = React.useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      const submitted = styleDraft.toSubmittedStyles();
      const result = pageStructFormSchema.safeParse({
        ...form,
        ...(styleDraft.styleName !== undefined && { styleName: styleDraft.styleName }),
        textStyle: submitted.textStyle,
        paragraphStyle: submitted.paragraphStyle,
      });
      if (!result.success) {
        setFieldErrors(result.error.flatten().fieldErrors as Record<string, string[]>);
        return;
      }
      const effectiveFontFamily =
        styleDraft.textStyle.fontFamily ?? resolvedNamedStyle.textStyle.fontFamily ?? '';
      const effectiveColor =
        styleDraft.textStyle.color ?? resolvedNamedStyle.textStyle.color ?? '';
      const nextFieldErrors: Record<string, string[]> = {};
      if (effectiveFontFamily === '') {
        nextFieldErrors.fontFamily = ['글꼴을 선택하세요.'];
      }
      if (effectiveColor === '') {
        nextFieldErrors.color = ['색상을 선택하세요.'];
      }
      if (Object.keys(nextFieldErrors).length > 0) {
        setFieldErrors(nextFieldErrors);
        return;
      }
      setFieldErrors({});
      setError(null);
      setSubmitting(true);
      try {
        await onSubmit(result.data, submitted.textStyle, submitted.paragraphStyle, isEdit, pageStruct?.uid);
        onOpenChange(false);
        onSaved();
      } catch (err) {
        const message = err instanceof Error ? err.message : (String(err) || '요청을 처리할 수 없습니다.');
        setError(message);
      } finally {
        setSubmitting(false);
      }
    },
    [form, styleDraft, resolvedNamedStyle, isEdit, pageStruct, onSaved, onOpenChange, onSubmit],
  );

  const handleDelete = React.useCallback(async () => {
    if (!pageStruct) return;

    setSubmitting(true);
    try {
      await onDelete(pageStruct.uid);
      setDeleteAlertOpen(false);
      onOpenChange(false);
      onSaved();
    } catch (err) {
      setDeleteAlertOpen(false);
      const message = err instanceof Error ? err.message : (String(err) || '요청을 처리할 수 없습니다.');
      setError(message);
    } finally {
      setSubmitting(false);
    }
  }, [pageStruct, onOpenChange, onSaved, onDelete]);

  const editableWidth = computeEditableWidth(form.width, form.paddingLeft, form.paddingRight);
  const columnCount = form.columns.length;

  const totalUsedWidth = React.useMemo(() => {
    const totalGaps = columnCount > 1 ? form.gap * (columnCount - 1) : 0;
    let sum = 0;
    for (let i = 0; i < columnCount; i++) {
      sum += columnWidths[i] ?? 0;
    }
    return sum + totalGaps;
  }, [columnWidths, columnCount, form.gap]);

  const isOverflow = totalUsedWidth > editableWidth;
  const remainingWidth = editableWidth - totalUsedWidth;

  const previewColors = React.useMemo<CMYKColorSet>(() => {
    const next: CMYKColorSet = {};
    for (const color of colorOptions) {
      next[color.name] = { c: color.cyan, m: color.magenta, y: color.yellow, k: color.black };
    }
    return next;
  }, [colorOptions]);

  const previewPageData = React.useMemo((): DocumentData | null => {
    if (columnCount < 1) return null;
    const activeWidths = columnWidths.slice(0, columnCount);
    const previewTextStyle = sanitizePartialStyle(styleDraft.textStyle) as TextStyle;
    const previewParagraphStyle = sanitizePartialStyle(styleDraft.paragraphStyle) as ParagraphStyle;
    return normalizeDocumentData({
      width: form.width,
      height: form.height,
      paddingTop: form.paddingTop,
      paddingRight: form.paddingRight,
      paddingBottom: form.paddingBottom,
      paddingLeft: form.paddingLeft,
      columns: activeWidths,
      gap: form.gap,
      ...(styleDraft.styleName !== undefined && { styleName: styleDraft.styleName }),
      ...(presetStyles.length > 0 && { styles: presetStyles }),
      ...(Object.keys(previewColors).length > 0 && { colors: previewColors }),
      paragraphStyle: previewParagraphStyle,
      textStyle: previewTextStyle,
      children: [{
        type: 'frame',
        left: 0,
        top: 0,
        width: 1,
        height: 100,
        children: {
          type: 'text-frame',
          content: DEFAULT_PREVIEW_TEXT,
          ...(styleDraft.styleName !== undefined && { styleName: styleDraft.styleName }),
          paragraphStyle: previewParagraphStyle,
          textStyle: previewTextStyle,
        },
      }],
    });
  }, [form.width, form.height, form.paddingTop, form.paddingBottom, form.paddingLeft, form.paddingRight, columnWidths, columnCount, form.gap, styleDraft.styleName, styleDraft.textStyle, styleDraft.paragraphStyle, presetStyles, previewColors]);

  const syncColumnWidthsOnPaddingOrWidthChange = React.useCallback(() => {
    const nextEditableWidth = computeEditableWidth(form.width, form.paddingLeft, form.paddingRight);
    if (Math.abs(nextEditableWidth - editableWidth) < 0.001) return;
    const nextColumns = computeEqualColumnWidths(nextEditableWidth, columnCount, form.gap);
    const padded = padColumnWidths(nextColumns, columnCount, nextEditableWidth, form.gap);
    setColumnWidths(padded);
    setForm((prev) => ({ ...prev, columns: nextColumns }));
  }, [form.width, form.paddingLeft, form.paddingRight, editableWidth, columnCount, form.gap]);

  React.useEffect(() => {
    syncColumnWidthsOnPaddingOrWidthChange();
  }, [form.width, form.paddingLeft, form.paddingRight, form.gap, columnCount, syncColumnWidthsOnPaddingOrWidthChange]);

  return (
    <>
      <Dialog open={open} onOpenChange={(v, eventDetails) => {
        if (v || eventDetails.reason === 'close-press') {
          onOpenChange(v);
        }
      }} disablePointerDismissal>
        <DialogContent className="sm:max-w-4xl" disablePointerDismissal showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>{isEdit ? '지면구조 수정' : '지면구조 추가'}</DialogTitle>
            <DialogDescription>
              {isEdit ? '지면구조 정보를 수정합니다.' : '새로운 지면구조를 생성합니다.'}
            </DialogDescription>
          </DialogHeader>
          {error && (
            <div className="border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive">
              {error}
            </div>
          )}
          {loading ? (
            <div className="flex items-center justify-center py-8 text-muted-foreground">불러오는 중...</div>
          ) : (
            <form id="page-struct-form" onSubmit={handleSubmit} className={`grid ${activeTab === 'style' ? 'grid-cols-[6fr_3fr]' : 'grid-cols-[2fr_3fr]'} gap-6 py-2`}>
              {/* 왼쪽 열: Tabs */}
              <Tabs value={activeTab} onValueChange={setActiveTab} className="flex flex-col">
                <TabsList>
                  <TabsTrigger value="basic">기본 설정</TabsTrigger>
                  <TabsTrigger value="columns">단 설정</TabsTrigger>
                  <TabsTrigger value="style">문자·단락 서식</TabsTrigger>
                </TabsList>
                <TabsContent value="basic" className="flex flex-col gap-4">
                  <div className="grid gap-2">
                    <Label htmlFor="mediaUid">매체 <span className="text-destructive">*</span></Label>
                    <Select
                      value={form.mediaUid}
                      onValueChange={(val) => setMediaUid(val ?? '')}
                      disabled={isEdit}
                    >
                      <SelectTrigger id="mediaUid" className="w-full">
                        <SelectValue placeholder="매체를 선택하세요">
                          {form.mediaUid ? (medias.find((m) => m.uid === form.mediaUid)?.name ?? '매체를 선택하세요') : '매체를 선택하세요'}
                        </SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        {medias.map((media) => (
                          <SelectItem key={media.uid} value={media.uid}>
                            {media.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    {fieldErrors.mediaUid && (
                      <p className="text-sm text-destructive">{fieldErrors.mediaUid.join(', ')}</p>
                    )}
                  </div>
                  <div className="grid gap-2">
                    <Label htmlFor="name">규격명 <span className="text-destructive">*</span></Label>
                    <Input
                      id="name"
                      value={form.name}
                      onChange={(e) => setForm((prev) => ({ ...prev, name: e.target.value }))}
                      placeholder="지면구조명을 입력하세요"
                      disabled={isEdit}
                    />
                    {isEdit && (
                      <p className="text-xs text-muted-foreground">규격명은 생성 후 변경할 수 없습니다</p>
                    )}
                    {fieldErrors.name && (
                      <p className="text-sm text-destructive">{fieldErrors.name.join(', ')}</p>
                    )}
                  </div>
                  <div className="grid gap-2">
                    <Label htmlFor="preset">용지 규격</Label>
                    <Select
                      value={preset}
                      onValueChange={(val) => {
                        const selected = val ?? CUSTOM_PRESET_VALUE;
                        setPreset(selected);
                        if (selected !== CUSTOM_PRESET_VALUE) {
                          const match = PAPER_SIZE_PRESETS.find(([name]) => name === selected);
                          if (match) {
                            const [, w, h] = match;
                            setForm((prev) => ({ ...prev, width: w, height: h }));
                          }
                        }
                      }}
                    >
                      <SelectTrigger id="preset" className="w-full">
                        <SelectValue placeholder="용지 규격을 선택하세요">
                          {preset === CUSTOM_PRESET_VALUE
                            ? '사용자 정의'
                            : (() => {
                              const match = PAPER_SIZE_PRESETS.find(([name]) => name === preset);
                              return match ? `${match[0]} (${match[1]}×${match[2]})` : '용지 규격을 선택하세요';
                            })()}
                        </SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        {PAPER_SIZE_PRESETS.map(([name, w, h]) => (
                          <SelectItem key={name} value={name}>
                            {name} ({w}×{h})
                          </SelectItem>
                        ))}
                        <SelectItem value={CUSTOM_PRESET_VALUE}>사용자 정의</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="grid grid-cols-2 gap-4">
                    <div className="grid gap-2">
                      <Label htmlFor="width">폭 <span className="text-destructive">*</span></Label>
                      <UnitInput
                        id="width"
                        value={form.width}
                        onChange={(e) => {
                          const w = Number(e.target.value);
                          setForm((prev) => {
                            setPreset(findPresetName(w, prev.height));
                            return { ...prev, width: w };
                          });
                        }}
                        unit="mm"
                        step={0.1}
                        min={1}
                      />
                      {fieldErrors.width && (
                        <p className="text-sm text-destructive">{fieldErrors.width.join(', ')}</p>
                      )}
                    </div>
                    <div className="grid gap-2">
                      <Label htmlFor="height">높이 <span className="text-destructive">*</span></Label>
                      <UnitInput
                        id="height"
                        value={form.height}
                        onChange={(e) => {
                          const h = Number(e.target.value);
                          setForm((prev) => {
                            setPreset(findPresetName(prev.width, h));
                            return { ...prev, height: h };
                          });
                        }}
                        unit="mm"
                        step={0.1}
                        min={1}
                      />
                      {fieldErrors.height && (
                        <p className="text-sm text-destructive">{fieldErrors.height.join(', ')}</p>
                      )}
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-4">
                    <div className="grid gap-2">
                      <Label htmlFor="paddingTop">상단 여백</Label>
                      <UnitInput
                        id="paddingTop"
                        value={form.paddingTop}
                        onChange={(e) => setForm((prev) => ({ ...prev, paddingTop: Number(e.target.value) }))}
                        unit="mm"
                        step={0.1}
                        min={0}
                        showStepButtons
                      />
                      {fieldErrors.paddingTop && <p className="text-sm text-destructive">{fieldErrors.paddingTop.join(', ')}</p>}
                    </div>
                    <div className="grid gap-2">
                      <Label htmlFor="paddingBottom">하단 여백</Label>
                      <UnitInput
                        id="paddingBottom"
                        value={form.paddingBottom}
                        onChange={(e) => setForm((prev) => ({ ...prev, paddingBottom: Number(e.target.value) }))}
                        unit="mm"
                        step={0.1}
                        min={0}
                        showStepButtons
                      />
                      {fieldErrors.paddingBottom && <p className="text-sm text-destructive">{fieldErrors.paddingBottom.join(', ')}</p>}
                    </div>
                    <div className="grid gap-2">
                      <Label htmlFor="paddingLeft">좌측 여백</Label>
                      <UnitInput
                        id="paddingLeft"
                        value={form.paddingLeft}
                        onChange={(e) => setForm((prev) => ({ ...prev, paddingLeft: Number(e.target.value) }))}
                        unit="mm"
                        step={0.1}
                        min={0}
                        showStepButtons
                      />
                      {fieldErrors.paddingLeft && <p className="text-sm text-destructive">{fieldErrors.paddingLeft.join(', ')}</p>}
                    </div>
                    <div className="grid gap-2">
                      <Label htmlFor="paddingRight">우측 여백</Label>
                      <UnitInput
                        id="paddingRight"
                        value={form.paddingRight}
                        onChange={(e) => setForm((prev) => ({ ...prev, paddingRight: Number(e.target.value) }))}
                        unit="mm"
                        step={0.1}
                        min={0}
                        showStepButtons
                      />
                      {fieldErrors.paddingRight && <p className="text-sm text-destructive">{fieldErrors.paddingRight.join(', ')}</p>}
                    </div>
                  </div>
                  <div className="grid gap-2">
                    <Label htmlFor="sort">정렬 순서</Label>
                    <UnitInput
                      id="sort"
                      min={0}
                      step={1}
                      placeholder="0"
                      value={form.sort}
                      onChange={(e) => setForm((prev) => ({ ...prev, sort: Number(e.target.value) || 0 }))}
                      showStepButtons2
                    />
                    <p className="text-xs text-muted-foreground">0 이상의 정수를 입력하세요</p>
                    {fieldErrors.sort && (
                      <p className="text-sm text-destructive">{fieldErrors.sort.join(', ')}</p>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      id="isUse"
                      type="checkbox"
                      checked={form.isUse}
                      onChange={(e) => setForm((prev) => ({ ...prev, isUse: e.target.checked }))}
                      className="size-4 rounded border border-input"
                    />
                    <Label htmlFor="isUse">사용 여부</Label>
                  </div>
                </TabsContent>
                <TabsContent value="columns" className="flex flex-col gap-4">
                  <ColumnSettingPanel
                    columnCount={columnCount}
                    gap={form.gap}
                    columnWidths={columnWidths}
                    editableWidth={editableWidth}
                    onColumnCountChange={(newCount) => {
                      const equal = computeEqualColumnWidths(editableWidth, newCount, form.gap);
                      setColumnWidths(padColumnWidths(equal, newCount, editableWidth, form.gap));
                      setForm((prev) => ({ ...prev, columns: equal }));
                    }}
                    onGapChange={(newGap) => {
                      const equal = computeEqualColumnWidths(editableWidth, columnCount, newGap);
                      setColumnWidths(padColumnWidths(equal, columnCount, editableWidth, newGap));
                      setForm((prev) => ({ ...prev, columns: equal, gap: newGap }));
                    }}
                    onColumnWidthChange={(index, value) => {
                      setColumnWidths((prev) => {
                        const next = [...prev];
                        next[index] = value;
                        return next;
                      });
                      setForm((prev) => {
                        const nextColumns = [...prev.columns];
                        if (index < nextColumns.length) {
                          nextColumns[index] = value;
                        }
                        return { ...prev, columns: nextColumns };
                      });
                    }}
                    showSummary={false}
                  />
                </TabsContent>
                <TabsContent value="style" className="flex flex-col gap-3">
                  <TextStyleCategoryEditor
                    className="flex-1"
                    textStyle={styleDraft.textStyle}
                    paragraphStyle={styleDraft.paragraphStyle}
                    onTextStyleChange={styleDraft.patchTextStyle}
                    onParagraphStyleChange={styleDraft.patchParagraphStyle}
                    fontOptions={fontOptions}
                    colorOptions={colorOptions}
                    allowUnset={styleDraft.styleName !== undefined}
                    inheritedTextStyle={resolvedNamedStyle.textStyle}
                    inheritedParagraphStyle={resolvedNamedStyle.paragraphStyle}
                    fieldErrors={fieldErrors}
                    headerSlot={(
                      <NamedStyleSelector
                        label="기본 단락 스타일"
                        options={styleOptions}
                        styleName={styleDraft.styleName ?? null}
                        override={styleDraft.hasOverrides}
                        showActionsMenu={styleDraft.hasOverrides}
                        onClearOverrides={styleDraft.clearOverrides}
                        onStyleNameChange={(next) => styleDraft.setStyleName(next ?? undefined)}
                        testIdPrefix="page-struct-style"
                      />
                    )}
                  />
                </TabsContent>
              </Tabs>

              {/* 오른쪽 열: 미리보기 + 요약 */}
              {activeTab === 'style' ? (
                <div className="flex flex-col gap-2" data-testid="page-struct-text-preview">
                  <Label className="text-sm font-medium">미리보기</Label>
                  <TextStylePreviewBox
                    textStyle={styleDraft.textStyle}
                    paragraphStyle={styleDraft.paragraphStyle}
                    styleName={styleDraft.styleName}
                    styles={presetStyles}
                    colors={previewColors}
                    idPrefix="page-struct-text-preview"
                    className="flex-1"
                  />
                </div>
              ) : (
                <div className="flex flex-col gap-2">
                  <Label className="text-sm font-medium">미리보기</Label>
                  <div className="rounded-none border bg-muted/50 p-3 flex items-center justify-center overflow-auto h-130">
                    {previewPageData ? (
                      <LayoutProvider>
                        <PageStructPagePreview data={previewPageData} />
                      </LayoutProvider>
                    ) : (
                      <span className="text-sm text-muted-foreground">단 수를 설정하세요</span>
                    )}
                  </div>
                  <div className="text-xs text-muted-foreground">
                    <div className="flex justify-between px-6 gap-4">
                      <span>편집 가능 <span className="font-mono">{editableWidth.toFixed(1)}</span>mm</span>
                      <span>단 너비 <span className="font-mono">{columnWidths.slice(0, columnCount).reduce((sum, w) => sum + w, 0).toFixed(1)}</span>mm</span>
                      <span>간격 <span className="font-mono">{columnCount > 1 ? (form.gap * (columnCount - 1)).toFixed(1) : '0'}</span>mm</span>
                    </div>
                    <div className="px-6 font-medium">
                      <span className={isOverflow ? 'text-destructive' : ''}>
                        총 사용 <span className="font-mono">{totalUsedWidth.toFixed(1)}</span>mm
                      </span>
                      {isOverflow && (
                        <span className="text-destructive">초과 {(remainingWidth * -1).toFixed(1)}mm</span>
                      )}
                      {!isOverflow && remainingWidth > 0 && (
                        <span>남은 여백 <span className="font-mono">{remainingWidth.toFixed(1)}</span>mm</span>
                      )}
                    </div>
                  </div>
                </div>
              )}
            </form>
          )}
          <DialogFooter>
            {isEdit && (
              <Button type="button" variant="destructive" onClick={() => setDeleteAlertOpen(true)} disabled={submitting} className="mr-auto">
                삭제
              </Button>
            )}
            <DialogClose render={<Button variant="outline" />}>취소</DialogClose>
            <Button type="submit" form="page-struct-form" disabled={submitting}>
              {submitting ? '저장 중...' : '저장'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {isEdit && pageStruct && (
        <AlertDialog open={deleteAlertOpen} onOpenChange={setDeleteAlertOpen}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>지면구조 삭제</AlertDialogTitle>
              <AlertDialogDescription>
                &quot;{pageStruct.name}&quot; 지면구조를 삭제하시겠습니까? 이 작업은 되돌릴 수 없습니다.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>취소</AlertDialogCancel>
              <AlertDialogAction variant="destructive" onClick={handleDelete} disabled={submitting}>
                {submitting ? '삭제 중...' : '삭제'}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </>
  );
}

const PAGE_PREVIEW_WIDTH = 400;
const PAGE_PREVIEW_HEIGHT = 500;
const PAGE_PREVIEW_PADDING = 16;
const MM_TO_PX = 3.7795275591;

type PageStructPagePreviewProps = {
  /** 미리보기할 문서 데이터. */
  data: DocumentData;
};

/**
 * 지면구조 다이얼로그의 지면 전체 미리보기.
 *
 * `LayoutEditor`(줌바·툴바 포함) 대신 `LayoutProvider` + `LayoutDocument`를 직접
 * 렌더링해 문서규격설정 다이얼로그와 동일한 경량 지면 미리보기를 제공한다.
 * 여백·단 가이드(`visibleGuide`)를 표시하고, 리소스 초기화 전에는 해당 영역에서만
 * "불러오는 중..."을 표시해 다이얼로그 전체를 차단하지 않는다.
 *
 * @param props - {@link PageStructPagePreviewProps}
 * @returns 미리보기 React 요소
 * @throws 이 컴포넌트는 렌더링 중 예외를 던지지 않는다.
 */
const PageStructPagePreview = ({ data }: PageStructPagePreviewProps): React.ReactElement => {
  const { ready } = useLayoutContext();
  const page = data.pages?.[0];
  const pageWidth = page?.width ?? data.width ?? 210;
  const pageHeight = page?.height ?? data.height ?? 297;

  const scale = React.useMemo(() => {
    const maxW = PAGE_PREVIEW_WIDTH - PAGE_PREVIEW_PADDING * 2;
    const maxH = PAGE_PREVIEW_HEIGHT - PAGE_PREVIEW_PADDING * 2;
    const totalW = Math.max(1, pageWidth);
    const totalH = Math.max(1, pageHeight);
    return Math.max(0.05, Math.min(maxW / (totalW * MM_TO_PX), maxH / (totalH * MM_TO_PX)));
  }, [pageWidth, pageHeight]);

  const singlePageData = React.useMemo(() => ({ ...data, spreadPages: 1 }), [data]);

  if (!ready) {
    return <span className="text-sm text-muted-foreground">불러오는 중...</span>;
  }

  return (
    <div
      style={{
        boxShadow: '0 0 1px #000000, 4px 4px 24px #00000040',
        width: `${pageWidth * scale}mm`,
        height: `${pageHeight * scale}mm`,
        overflow: 'hidden',
        flexShrink: 0,
      }}
    >
      <div
        style={{
          width: `${pageWidth}mm`,
          height: `${pageHeight}mm`,
          transform: `scale(${scale})`,
          transformOrigin: 'top left',
        }}
      >
        <LayoutDocument data={singlePageData} visibleGuide bleedGuideVisible />
      </div>
    </div>
  );
};