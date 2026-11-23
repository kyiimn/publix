import * as React from 'react';
import { z } from 'zod';
import type { PageStructResponse, MediaResponse, FontInfoListResponse, ColorInfoListResponse } from '@publix/cts-dto';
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
  LayoutEditor,
  TextStyleSetting,
  ParagraphStyleSetting,
  DEFAULT_TEXT_STYLE_SETTING,
  DEFAULT_PARAGRAPH_STYLE_SETTING,
  clampFontWeight,
  TextStylePanel,
  ColumnSettingPanel,
  computeEqualColumnWidths,
  padColumnWidths,
  computeEditableWidth,
} from '@publix/layout-editor';
import { PAPER_SIZE_PRESETS, CUSTOM_PRESET_VALUE, findPresetName } from '@publix/layout-editor';
import { normalizeDocumentData } from 'layout-element/react';
import type {
  DocumentData,
  TextStyle,
  ParagraphStyle,
  LineGapMode,
  TextAlign,
  VerticalAlign,
  HangingPunctuationConfig,
} from 'layout-element/react';
import { useSelectDefault } from '@publix/ui';

type FontOption = { name: string };
type ColorOption = { name: string; cyan: number; magenta: number; yellow: number; black: number };

const PREVIEW_TEXT = '과실이 대중을 오직 황금시대다. 뜨고. 굳세게 대한 그들의 불어 그와 오직 봄바람이다. 가치를 그림자는 그들의 이상을 풍부하게 할지라도 바이며, 실현에 황금시대를 할지니. 인생에 노년에게서 구하기 칼이다. 용기가 곧 주며. 것이다.\n관현악이며, 방황하였으며. 날카로우나 없는 그러므로 봄바람이다. 것이다. 곧 너의 가지에 넣는 품에 튼튼하며. 타오르고 미묘한 새 불어 것이다.';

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
  textStyle: z.object({
    color: z.string().optional(),
    fontFamily: z.string().optional(),
    fontWeight: z.number().optional(),
    fontStyle: z.enum(['normal', 'italic']).optional(),
    fontSize: z.number().positive().optional(),
    letterSpacing: z.number().optional(),
    widthRatio: z.number().positive().optional(),
    spaceRatio: z.number().positive().optional(),
  }).optional().default({}),
  paragraphStyle: z.object({
    lineGap: z.number().positive().optional(),
    indent: z.number().min(0).optional(),
    verticalAlign: z.enum(['top', 'center', 'bottom']).optional(),
    textAlign: z.enum(['left', 'right', 'center', 'justify']).optional(),
    spaceBefore: z.number().min(0).optional(),
    spaceAfter: z.number().min(0).optional(),
    leftIndent: z.number().min(0).optional(),
    rightIndent: z.number().min(0).optional(),
    firstLineIndent: z.number().optional(),
  }).optional().default({}),
});

export type PageStructFormData = z.infer<typeof pageStructFormSchema>;

interface PageStructDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
  pageStruct?: PageStructResponse | undefined;
  mediaUid?: string | undefined;
  onLoadData: (uid: string) => Promise<PageStructResponse>;
  onLoadMediaList: () => Promise<MediaResponse[]>;
  onSubmit: (data: PageStructFormData, textStyle: TextStyleSetting, paragraphStyle: ParagraphStyleSetting, isEdit: boolean, pageStructUid?: string) => Promise<void>;
  onDelete: (pageStructUid: string) => Promise<void>;
}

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

  const [tsFontFamily, setTsFontFamily] = React.useState(DEFAULT_TEXT_STYLE_SETTING.fontFamily);
  const [tsFontWeight, setTsFontWeight] = React.useState<number>(DEFAULT_TEXT_STYLE_SETTING.fontWeight);
  const [tsFontSize, setTsFontSize] = React.useState<number>(DEFAULT_TEXT_STYLE_SETTING.fontSize);
  const [tsFontStyle, setTsFontStyle] = React.useState<string>(DEFAULT_TEXT_STYLE_SETTING.fontStyle);
  const [tsColor, setTsColor] = React.useState(DEFAULT_TEXT_STYLE_SETTING.color);
  const [tsLetterSpacing, setTsLetterSpacing] = React.useState<number>(DEFAULT_TEXT_STYLE_SETTING.letterSpacing * 100);
  const [tsWidthRatio, setTsWidthRatio] = React.useState<number>(DEFAULT_TEXT_STYLE_SETTING.widthRatio * 100);
  const [tsIndent, setTsIndent] = React.useState<number>(DEFAULT_PARAGRAPH_STYLE_SETTING.indent * 100);
  const [tsSpaceRatio, setTsSpaceRatio] = React.useState<number>(DEFAULT_TEXT_STYLE_SETTING.spaceRatio * 100);
  const [tsUnderline, setTsUnderline] = React.useState<boolean | undefined>(DEFAULT_TEXT_STYLE_SETTING.underline);
  const [tsUnderlineColor, setTsUnderlineColor] = React.useState<string>(DEFAULT_TEXT_STYLE_SETTING.underlineColor);
  const [tsBreakline, setTsBreakline] = React.useState<boolean | undefined>(DEFAULT_TEXT_STYLE_SETTING.breakline);
  const [tsBreaklineColor, setTsBreaklineColor] = React.useState<string>(DEFAULT_TEXT_STYLE_SETTING.breaklineColor);
  const [tsOutline, setTsOutline] = React.useState<number | undefined>(DEFAULT_TEXT_STYLE_SETTING.outline);
  const [tsOutlineColor, setTsOutlineColor] = React.useState<string>(DEFAULT_TEXT_STYLE_SETTING.outlineColor);

  // lineGap/lineGapMode — 엔진 저장값 쌍으로 보존 (단위 변환은 TextStylePanel이 담당)
  const [psLineGap, setPsLineGap] = React.useState<number>(DEFAULT_PARAGRAPH_STYLE_SETTING.lineGap);
  const [psLineGapMode, setPsLineGapMode] = React.useState<LineGapMode>(DEFAULT_PARAGRAPH_STYLE_SETTING.lineGapMode);
  const [psTextAlign, setPsTextAlign] = React.useState<TextAlign>(DEFAULT_PARAGRAPH_STYLE_SETTING.textAlign);
  const [psVerticalAlign, setPsVerticalAlign] = React.useState<VerticalAlign>(DEFAULT_PARAGRAPH_STYLE_SETTING.verticalAlign);
  const [psHangingPunctuation, setPsHangingPunctuation] = React.useState<boolean | HangingPunctuationConfig>(DEFAULT_PARAGRAPH_STYLE_SETTING.hangingPunctuation);
  const [psWordWrap, setPsWordWrap] = React.useState<boolean>(DEFAULT_PARAGRAPH_STYLE_SETTING.wordWrap);
  const [psSpaceBefore, setPsSpaceBefore] = React.useState<number | undefined>(undefined);
  const [psSpaceAfter, setPsSpaceAfter] = React.useState<number | undefined>(undefined);
  const [psLeftIndent, setPsLeftIndent] = React.useState<number | undefined>(undefined);
  const [psRightIndent, setPsRightIndent] = React.useState<number | undefined>(undefined);
  const [psFirstLineIndent, setPsFirstLineIndent] = React.useState<number | undefined>(undefined);

  const setMediaUid = React.useCallback((value: React.SetStateAction<string>) => {
    setForm((prev) => ({ ...prev, mediaUid: typeof value === 'function' ? value(prev.mediaUid) : value }));
  }, []);
  useSelectDefault(form.mediaUid, setMediaUid, medias.map((m) => ({ value: m.uid })));
  useSelectDefault(tsFontFamily, setTsFontFamily, fontOptions.map((f) => ({ value: f.name })));
  useSelectDefault(tsColor, setTsColor, colorOptions.map((c) => ({ value: c.name })));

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
            textStyle: fresh.data.textStyle ?? {},
            paragraphStyle: fresh.data.paragraphStyle ?? {},
          });
          const freshTextStyle: TextStyleSetting = { ...DEFAULT_TEXT_STYLE_SETTING, ...(fresh.data.textStyle ?? {}) };
          const freshParagraphStyle: ParagraphStyleSetting = { ...DEFAULT_PARAGRAPH_STYLE_SETTING, ...(fresh.data.paragraphStyle ?? {}) };
          setTsFontFamily(freshTextStyle.fontFamily);
          setTsFontWeight(clampFontWeight(freshTextStyle.fontWeight) ?? DEFAULT_TEXT_STYLE_SETTING.fontWeight);
          setTsFontSize(freshTextStyle.fontSize);
          setTsFontStyle(freshTextStyle.fontStyle);
          setTsColor(freshTextStyle.color);
          setTsLetterSpacing(freshTextStyle.letterSpacing * 100);
          setTsWidthRatio(freshTextStyle.widthRatio * 100);
          setTsIndent(freshParagraphStyle.indent * 100);
          setTsSpaceRatio(freshTextStyle.spaceRatio * 100);
          setTsUnderline(freshTextStyle.underline);
          setTsUnderlineColor(freshTextStyle.underlineColor);
          setTsBreakline(freshTextStyle.breakline);
          setTsBreaklineColor(freshTextStyle.breaklineColor);
          setTsOutline(freshTextStyle.outline);
          setTsOutlineColor(freshTextStyle.outlineColor);
          setPsLineGap(freshParagraphStyle.lineGap);
          setPsLineGapMode(freshParagraphStyle.lineGapMode);
          setPsTextAlign(freshParagraphStyle.textAlign);
          setPsVerticalAlign(freshParagraphStyle.verticalAlign);
          setPsHangingPunctuation(freshParagraphStyle.hangingPunctuation);
          setPsWordWrap(freshParagraphStyle.wordWrap);
          setPsSpaceBefore(fresh.data.paragraphStyle?.spaceBefore);
          setPsSpaceAfter(fresh.data.paragraphStyle?.spaceAfter);
          setPsLeftIndent(fresh.data.paragraphStyle?.leftIndent);
          setPsRightIndent(fresh.data.paragraphStyle?.rightIndent);
          setPsFirstLineIndent(fresh.data.paragraphStyle?.firstLineIndent);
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
      const freshTextStyle = { ...DEFAULT_TEXT_STYLE_SETTING };
      const freshParagraphStyle = { ...DEFAULT_PARAGRAPH_STYLE_SETTING };
      setTsFontFamily(freshTextStyle.fontFamily);
      setTsFontWeight(clampFontWeight(freshTextStyle.fontWeight) ?? DEFAULT_TEXT_STYLE_SETTING.fontWeight);
      setTsFontSize(freshTextStyle.fontSize);
      setTsFontStyle(freshTextStyle.fontStyle);
      setTsColor(freshTextStyle.color);
      setTsLetterSpacing(freshTextStyle.letterSpacing * 100);
      setTsWidthRatio(freshTextStyle.widthRatio * 100);
      setTsIndent(freshParagraphStyle.indent * 100);
      setTsSpaceRatio(freshTextStyle.spaceRatio * 100);
      setTsUnderline(freshTextStyle.underline);
      setTsUnderlineColor(freshTextStyle.underlineColor);
      setTsBreakline(freshTextStyle.breakline);
      setTsBreaklineColor(freshTextStyle.breaklineColor);
      setTsOutline(freshTextStyle.outline);
      setTsOutlineColor(freshTextStyle.outlineColor);
      setPsLineGap(freshParagraphStyle.lineGap);
      setPsLineGapMode(freshParagraphStyle.lineGapMode);
      setPsTextAlign(freshParagraphStyle.textAlign);
      setPsVerticalAlign(freshParagraphStyle.verticalAlign);
      setPsHangingPunctuation(freshParagraphStyle.hangingPunctuation);
      setPsWordWrap(freshParagraphStyle.wordWrap);
      setPsSpaceBefore(undefined);
      setPsSpaceAfter(undefined);
      setPsLeftIndent(undefined);
      setPsRightIndent(undefined);
      setPsFirstLineIndent(undefined);
    }
    setFieldErrors({});
    setError(null);
    setSubmitting(false);
  }, [open, pageStruct, defaultMediaUid, onLoadData]);

  const handleSubmit = React.useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      const result = pageStructFormSchema.safeParse(form);
      if (!result.success) {
        setFieldErrors(result.error.flatten().fieldErrors as Record<string, string[]>);
        return;
      }
      // fontFamily와 color는 빈 문자열이면 안 됨 — 폰트/색상 옵션이 로드되었음에도
      // 선택되지 않은 경우를 방지한다.
      const fieldErrors: Record<string, string[]> = {};
      if (tsFontFamily === '') {
        fieldErrors.fontFamily = ['글꼴을 선택하세요.'];
      }
      if (tsColor === '') {
        fieldErrors.color = ['색상을 선택하세요.'];
      }
      if (Object.keys(fieldErrors).length > 0) {
        setFieldErrors(fieldErrors);
        return;
      }
      const submittedTextStyle: TextStyleSetting = {
        fontFamily: tsFontFamily,
        fontSize: tsFontSize,
        fontWeight: tsFontWeight,
        fontStyle: tsFontStyle as 'normal' | 'italic',
        letterSpacing: tsLetterSpacing / 100,
        widthRatio: tsWidthRatio / 100,
        spaceRatio: tsSpaceRatio / 100,
        color: tsColor,
        // 패널 토글의 undefined(혼합/선택안함)는 기본값으로 폴백 — TextStyleSetting은 완전체 계약
        underline: tsUnderline ?? DEFAULT_TEXT_STYLE_SETTING.underline,
        underlineColor: tsUnderlineColor,
        breakline: tsBreakline ?? DEFAULT_TEXT_STYLE_SETTING.breakline,
        breaklineColor: tsBreaklineColor,
        outline: tsOutline ?? DEFAULT_TEXT_STYLE_SETTING.outline,
        outlineColor: tsOutlineColor,
      };
      const submittedParagraphStyle: ParagraphStyleSetting = {
        lineGap: psLineGap,
        lineGapMode: psLineGapMode,
        indent: tsIndent / 100,
        textAlign: psTextAlign,
        verticalAlign: psVerticalAlign,
        hangingPunctuation: psHangingPunctuation,
        wordWrap: psWordWrap,
        ...(psSpaceBefore !== undefined && { spaceBefore: psSpaceBefore }),
        ...(psSpaceAfter !== undefined && { spaceAfter: psSpaceAfter }),
        ...(psLeftIndent !== undefined && { leftIndent: psLeftIndent }),
        ...(psRightIndent !== undefined && { rightIndent: psRightIndent }),
        ...(psFirstLineIndent !== undefined && { firstLineIndent: psFirstLineIndent }),
      };
      setFieldErrors({});
      setError(null);
      setSubmitting(true);
      try {
        await onSubmit(result.data, submittedTextStyle, submittedParagraphStyle, isEdit, pageStruct?.uid);
        onOpenChange(false);
        onSaved();
      } catch (err) {
        const message = err instanceof Error ? err.message : (String(err) || '요청을 처리할 수 없습니다.');
        setError(message);
      } finally {
        setSubmitting(false);
      }
    },
    [form, tsFontFamily, tsFontSize, tsFontWeight, tsFontStyle, tsColor, tsLetterSpacing, tsWidthRatio, tsIndent, tsSpaceRatio, tsUnderline, tsUnderlineColor, tsBreakline, tsBreaklineColor, tsOutline, tsOutlineColor, psLineGap, psLineGapMode, psTextAlign, psVerticalAlign, psHangingPunctuation, psWordWrap, psSpaceBefore, psSpaceAfter, psLeftIndent, psRightIndent, psFirstLineIndent, isEdit, pageStruct, onSaved, onOpenChange, onSubmit],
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

  const previewPageData = React.useMemo((): DocumentData | null => {
    if (columnCount < 1) return null;
    const activeWidths = columnWidths.slice(0, columnCount);
    const previewTextStyle: TextStyle = {
      ...(tsFontFamily !== '' && { fontFamily: tsFontFamily }),
      fontSize: tsFontSize,
      fontWeight: tsFontWeight,
      fontStyle: tsFontStyle as 'normal' | 'italic',
      letterSpacing: tsLetterSpacing / 100,
      widthRatio: tsWidthRatio / 100,
      spaceRatio: tsSpaceRatio / 100,
      ...(tsColor !== '' && { color: tsColor }),
      ...(tsUnderline !== undefined && { underline: tsUnderline }),
      ...(tsUnderlineColor !== '' && { underlineColor: tsUnderlineColor }),
      ...(tsBreakline !== undefined && { breakline: tsBreakline }),
      ...(tsBreaklineColor !== '' && { breaklineColor: tsBreaklineColor }),
      ...(tsOutline !== undefined && { outline: tsOutline }),
      ...(tsOutlineColor !== '' && { outlineColor: tsOutlineColor }),
    };
    const previewParagraphStyle: ParagraphStyle = {
      lineGap: psLineGap,
      lineGapMode: psLineGapMode,
      textAlign: psTextAlign,
      verticalAlign: psVerticalAlign,
      hangingPunctuation: psHangingPunctuation,
      wordWrap: psWordWrap,
      ...(psSpaceBefore !== undefined && { spaceBefore: psSpaceBefore }),
      ...(psSpaceAfter !== undefined && { spaceAfter: psSpaceAfter }),
      ...(psLeftIndent !== undefined && { leftIndent: psLeftIndent }),
      ...(psRightIndent !== undefined && { rightIndent: psRightIndent }),
      ...(psFirstLineIndent !== undefined && { firstLineIndent: psFirstLineIndent }),
    };
    return normalizeDocumentData({
      width: form.width,
      height: form.height,
      paddingTop: form.paddingTop,
      paddingRight: form.paddingRight,
      paddingBottom: form.paddingBottom,
      paddingLeft: form.paddingLeft,
      columns: activeWidths,
      gap: form.gap,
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
          content: PREVIEW_TEXT,
          paragraphStyle: previewParagraphStyle,
          textStyle: previewTextStyle,
        },
      }],
    });
  }, [form.width, form.height, form.paddingTop, form.paddingBottom, form.paddingLeft, form.paddingRight, columnWidths, columnCount, form.gap, tsFontFamily, tsFontSize, tsFontWeight, tsFontStyle, tsColor, tsLetterSpacing, tsWidthRatio, tsIndent, tsSpaceRatio, tsUnderline, tsUnderlineColor, tsBreakline, tsBreaklineColor, tsOutline, tsOutlineColor, psLineGap, psLineGapMode, psTextAlign, psVerticalAlign, psHangingPunctuation, psWordWrap, psSpaceBefore, psSpaceAfter, psLeftIndent, psRightIndent, psFirstLineIndent]);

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
            <form id="page-struct-form" onSubmit={handleSubmit} className="grid grid-cols-[2fr_3fr] gap-6 py-2">
              {/* 왼쪽 열: Tabs */}
              <Tabs defaultValue="basic" className="flex flex-col">
                <TabsList>
                  <TabsTrigger value="basic">기본 설정</TabsTrigger>
                  <TabsTrigger value="columns">단 설정</TabsTrigger>
                  <TabsTrigger value="style">텍스트 스타일</TabsTrigger>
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
                    <Input
                      id="sort"
                      type="number"
                      value={form.sort}
                      onChange={(e) => setForm((prev) => ({ ...prev, sort: Number(e.target.value) }))}
                      placeholder="0"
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
                <TabsContent value="style" className="flex flex-col gap-4">
                  <TextStylePanel
                    textStyle={{
                      fontFamily: tsFontFamily,
                      fontWeight: tsFontWeight,
                      fontSize: tsFontSize,
                      fontStyle: tsFontStyle as 'normal' | 'italic',
                      letterSpacing: tsLetterSpacing / 100,
                      widthRatio: tsWidthRatio / 100,
                      spaceRatio: tsSpaceRatio / 100,
                      color: tsColor,
                      underline: tsUnderline,
                      underlineColor: tsUnderlineColor,
                      breakline: tsBreakline,
                      breaklineColor: tsBreaklineColor,
                      outline: tsOutline,
                      outlineColor: tsOutlineColor,
                    }}
                    decorationSeed={{
                      underline: DEFAULT_TEXT_STYLE_SETTING.underline,
                      breakline: DEFAULT_TEXT_STYLE_SETTING.breakline,
                      outline: DEFAULT_TEXT_STYLE_SETTING.outline,
                    }}
                    paragraphStyle={{
                      lineGap: psLineGap,
                      lineGapMode: psLineGapMode,
                      indent: tsIndent / 100,
                      textAlign: psTextAlign,
                      verticalAlign: psVerticalAlign,
                      hangingPunctuation: psHangingPunctuation,
                      wordWrap: psWordWrap,
                      spaceBefore: psSpaceBefore,
                      spaceAfter: psSpaceAfter,
                      leftIndent: psLeftIndent,
                      rightIndent: psRightIndent,
                      firstLineIndent: psFirstLineIndent,
                    }}
                    onTextStyleChange={(patch) => {
                      if ('fontFamily' in patch) setTsFontFamily(patch.fontFamily ?? '');
                      if (patch.fontWeight !== undefined) setTsFontWeight(patch.fontWeight);
                      if (patch.fontSize !== undefined) setTsFontSize(patch.fontSize);
                      if ('fontStyle' in patch) setTsFontStyle(patch.fontStyle ?? 'normal');
                      if (patch.letterSpacing !== undefined) setTsLetterSpacing(patch.letterSpacing * 100);
                      if (patch.widthRatio !== undefined) setTsWidthRatio(patch.widthRatio * 100);
                      if (patch.spaceRatio !== undefined) setTsSpaceRatio(patch.spaceRatio * 100);
                      if ('color' in patch) setTsColor(patch.color ?? '');
                      if ('underline' in patch) setTsUnderline(patch.underline);
                      if ('underlineColor' in patch) setTsUnderlineColor(patch.underlineColor ?? '');
                      if ('breakline' in patch) setTsBreakline(patch.breakline);
                      if ('breaklineColor' in patch) setTsBreaklineColor(patch.breaklineColor ?? '');
                      if ('outline' in patch) setTsOutline(patch.outline);
                      if ('outlineColor' in patch) setTsOutlineColor(patch.outlineColor ?? '');
                    }}
                    onParagraphStyleChange={(patch) => {
                      if (patch.lineGap !== undefined) setPsLineGap(patch.lineGap);
                      if (patch.lineGapMode !== undefined) setPsLineGapMode(patch.lineGapMode);
                      if (patch.indent !== undefined) setTsIndent(patch.indent * 100);
                      if (patch.textAlign !== undefined) setPsTextAlign(patch.textAlign);
                      if (patch.verticalAlign !== undefined) setPsVerticalAlign(patch.verticalAlign);
                      if (patch.hangingPunctuation !== undefined) setPsHangingPunctuation(patch.hangingPunctuation);
                      if (patch.wordWrap !== undefined) setPsWordWrap(patch.wordWrap);
                      if ('spaceBefore' in patch) setPsSpaceBefore(patch.spaceBefore);
                      if ('spaceAfter' in patch) setPsSpaceAfter(patch.spaceAfter);
                      if ('leftIndent' in patch) setPsLeftIndent(patch.leftIndent);
                      if ('rightIndent' in patch) setPsRightIndent(patch.rightIndent);
                      if ('firstLineIndent' in patch) setPsFirstLineIndent(patch.firstLineIndent);
                    }}
                    fontOptions={fontOptions}
                    colorOptions={colorOptions}
                    fieldErrors={fieldErrors}
                  />
                </TabsContent>
              </Tabs>

              {/* 오른쪽 열: 미리보기 + 요약 */}
              <div className="flex flex-col gap-2">
                <Label className="text-sm font-medium">미리보기</Label>
                {previewPageData ? (
                  <LayoutEditor
                    initialPageData={previewPageData}
                    role="viewer"
                    className="w-125 h-130"
                  />
                ) : (
                  <div className="rounded border bg-muted/50 p-3 flex items-center justify-center h-130">
                    <span className="text-sm text-muted-foreground">단 수를 설정하세요</span>
                  </div>
                )}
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