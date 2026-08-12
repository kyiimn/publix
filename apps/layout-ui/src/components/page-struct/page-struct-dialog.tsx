import * as React from 'react';
import { z } from 'zod';
import type { PageStructResponse, MediaResponse, FontInfoListResponse, ColorInfoListResponse } from '@paper-gen/dto';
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
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { ButtonGroup } from '@/components/ui/button-group';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import { UnitInput } from '@/components/ui/unit-input';
import { cn } from '@/lib/utils';
import { fetchApi } from '@/lib/api';
import { cmykToHex } from '@/lib/cmyk-to-rgb';
import { LayoutEditor } from '@/components/editor/layout-editor';
import type { DocumentData } from 'layout-element/react';
import type { TextStyle } from 'layout-element/react';
import type { ParagraphStyle } from 'layout-element/react';
import type { TextAlign, VerticalAlign } from 'layout-element/react';
import { DEFAULT_FONT_SIZE, DEFAULT_FONT_STYLE, DEFAULT_FONT_WEIGHT, DEFAULT_SPACE_RATIO, DEFAULT_LETTER_SPACING, DEFAULT_WIDTH_RATIO, DEFAULT_LINE_GAP, DEFAULT_TEXT_ALIGN, DEFAULT_VERTICAL_ALIGN } from 'layout-element/react';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  FormatAlignCenter,
  FormatAlignJustify,
  FormatAlignLeft,
  FormatAlignRight,
  FormatBold,
  FormatIndentIncrease,
  FormatItalic,
  FormatLineSpacing,
  FormatSize,
  Palette,
  SpaceBar,
  TextIncrease,
  Title,
  VerticalAlignBottom,
  VerticalAlignCenter,
  VerticalAlignTop,
  WidthWide,
} from '@mui/icons-material';
import { TextStyleSetting, ParagraphStyleSetting, DEFAULT_TEXT_STYLE_SETTING, DEFAULT_PARAGRAPH_STYLE_SETTING } from '@/components/editor/text-style';
import { useSelectDefault } from '@/hooks/use-select-default';

const MAX_COLUMNS = 10;
const MIN_COLUMNS = 1;

const ALL_COLUMN_INDICES = Array.from({ length: MAX_COLUMNS }, (_, i) => i);

type FontOption = { name: string };
type ColorOption = { name: string; cyan: number; magenta: number; yellow: number; black: number };

const FONT_WEIGHT_OPTIONS = [
  { value: '100', label: '100 (Thin)' },
  { value: '200', label: '200 (ExtraLight)' },
  { value: '300', label: '300 (Light)' },
  { value: '400', label: '400 (Regular)' },
  { value: '500', label: '500 (Medium)' },
  { value: '600', label: '600 (SemiBold)' },
  { value: '700', label: '700 (Bold)' },
  { value: '800', label: '800 (ExtraBold)' },
  { value: '900', label: '900 (Black)' },
] as const;

const TEXT_ALIGN_OPTIONS: { value: TextAlign; icon: React.ReactElement }[] = [
  { value: 'justify', icon: <FormatAlignJustify fontSize="small" /> },
  { value: 'left', icon: <FormatAlignLeft fontSize="small" /> },
  { value: 'center', icon: <FormatAlignCenter fontSize="small" /> },
  { value: 'right', icon: <FormatAlignRight fontSize="small" /> },
];

const VERTICAL_ALIGN_OPTIONS: { value: VerticalAlign; icon: React.ReactElement }[] = [
  { value: 'top', icon: <VerticalAlignTop fontSize="small" /> },
  { value: 'center', icon: <VerticalAlignCenter fontSize="small" /> },
  { value: 'bottom', icon: <VerticalAlignBottom fontSize="small" /> },
];

function parseNumericInput(e: React.ChangeEvent<HTMLInputElement>): number {
  const raw = e.target.value;
  if (raw === '' || raw === undefined || raw === null) return NaN;
  return Number(raw);
}

const PREVIEW_TEXT = '과실이 대중을 오직 황금시대다. 뜨고. 굳세게 대한 그들의 불어 그와 오직 봄바람이다. 가치를 그림자는 그들의 이상을 풍부하게 할지라도 바이며, 실현에 황금시대를 할지니. 인생에 노년에게서 구하기 칼이다. 용기가 곧 주며. 것이다.\n관현악이며, 방황하였으며. 날카로우나 없는 그러므로 봄바람이다. 것이다. 곧 너의 가지에 넣는 품에 튼튼하며. 타오르고 미묘한 새 불어 것이다.';

const PAPER_SIZE_PRESETS = [
  ['Broadsheet', 391, 545],
  ['Berliner', 323, 470],
  ['Tabloid', 254, 374],
  ['Letter', 216, 279],
  ['Legal', 216, 356],
  ['A0', 841, 1189],
  ['A1', 594, 841],
  ['A2', 420, 594],
  ['A3', 297, 420],
  ['A4', 210, 297],
  ['B0', 1030, 1456],
  ['B1', 729, 1030],
  ['B2', 515, 729],
  ['B3', 364, 515],
  ['B4', 258, 364],
] as const;

const CUSTOM_PRESET_VALUE = '__custom__';

/**
 * 폭/높이에 일치하는 프리셋 이름을 찾습니다.
 * 일치하는 프리셋이 없으면 {@link CUSTOM_PRESET_VALUE}를 반환합니다.
 *
 * @param width - 폭(mm)
 * @param height - 높이(mm)
 * @returns 프리셋 이름 또는 {@link CUSTOM_PRESET_VALUE}
 * @throws 이 함수는 예외를 발생시키지 않습니다.
 *
 * @example
 * findPresetName(210, 297); // 'A4'
 * findPresetName(100, 100); // '__custom__'
 */
function findPresetName(width: number, height: number): string {
  const match = PAPER_SIZE_PRESETS.find(([, w, h]) => w === width && h === height);
  return match ? match[0] : CUSTOM_PRESET_VALUE;
}

function computeEqualColumnWidths(
  editableWidth: number,
  columnCount: number,
  gap: number,
): number[] {
  const totalGapWidth = columnCount > 1 ? gap * (columnCount - 1) : 0;
  const remaining = Math.max(0, editableWidth - totalGapWidth);
  const width = remaining / columnCount;
  return Array.from({ length: columnCount }, () => width);
}

function padColumnWidths(
  widths: number[],
  columnCount: number,
  editableWidth: number,
  gap: number,
): number[] {
  const defaults = computeEqualColumnWidths(editableWidth, columnCount, gap);
  const result: number[] = [];
  for (let i = 0; i < MAX_COLUMNS; i++) {
    if (i < columnCount) {
      result.push(i < widths.length && widths[i] !== undefined ? widths[i]! : (defaults[i] ?? defaults[0]!));
    } else {
      result.push(0);
    }
  }
  return result;
}

function computeEditableWidth(
  pageWidth: number,
  paddingLeft: number,
  paddingRight: number,
): number {
  return pageWidth - paddingLeft - paddingRight;
}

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
    indent: z.number().min(0).optional(),
  }).optional().default({}),
  paragraphStyle: z.object({
    lineGap: z.number().positive().optional(),
    verticalAlign: z.enum(['top', 'center', 'bottom']).optional(),
    textAlign: z.enum(['left', 'right', 'center', 'justify']).optional(),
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
  const [textStyle, setTextStyle] = React.useState<TextStyleSetting>({ ...DEFAULT_TEXT_STYLE_SETTING });
  const [paragraphStyle, setParagraphStyle] = React.useState<ParagraphStyleSetting>({ ...DEFAULT_PARAGRAPH_STYLE_SETTING });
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
  const [tsIndent, setTsIndent] = React.useState<number>(DEFAULT_TEXT_STYLE_SETTING.indent * 100);
  const [tsSpaceRatio, setTsSpaceRatio] = React.useState<number>(DEFAULT_TEXT_STYLE_SETTING.spaceRatio * 100);

  const [psLineGap, setPsLineGap] = React.useState<number>(DEFAULT_PARAGRAPH_STYLE_SETTING.lineGap * 100);
  const [psTextAlign, setPsTextAlign] = React.useState<TextAlign>(DEFAULT_PARAGRAPH_STYLE_SETTING.textAlign);
  const [psVerticalAlign, setPsVerticalAlign] = React.useState<VerticalAlign>(DEFAULT_PARAGRAPH_STYLE_SETTING.verticalAlign);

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
          setTextStyle(freshTextStyle);
          setParagraphStyle(freshParagraphStyle);
          setTsFontFamily(freshTextStyle.fontFamily);
          setTsFontWeight(freshTextStyle.fontWeight);
          setTsFontSize(freshTextStyle.fontSize);
          setTsFontStyle(freshTextStyle.fontStyle);
          setTsColor(freshTextStyle.color);
          setTsLetterSpacing(freshTextStyle.letterSpacing * 100);
          setTsWidthRatio(freshTextStyle.widthRatio * 100);
          setTsIndent(freshTextStyle.indent * 100);
          setTsSpaceRatio(freshTextStyle.spaceRatio * 100);
          setPsLineGap(freshParagraphStyle.lineGap * 100);
          setPsTextAlign(freshParagraphStyle.textAlign);
          setPsVerticalAlign(freshParagraphStyle.verticalAlign);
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
      setTextStyle(freshTextStyle);
      setParagraphStyle(freshParagraphStyle);
      setTsFontFamily(freshTextStyle.fontFamily);
      setTsFontWeight(freshTextStyle.fontWeight);
      setTsFontSize(freshTextStyle.fontSize);
      setTsFontStyle(freshTextStyle.fontStyle);
      setTsColor(freshTextStyle.color);
      setTsLetterSpacing(freshTextStyle.letterSpacing * 100);
      setTsWidthRatio(freshTextStyle.widthRatio * 100);
      setTsIndent(freshTextStyle.indent * 100);
      setTsSpaceRatio(freshTextStyle.spaceRatio * 100);
      setPsLineGap(freshParagraphStyle.lineGap * 100);
      setPsTextAlign(freshParagraphStyle.textAlign);
      setPsVerticalAlign(freshParagraphStyle.verticalAlign);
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
        indent: tsIndent / 100,
        spaceRatio: tsSpaceRatio / 100,
        color: tsColor,
      };
      const submittedParagraphStyle: ParagraphStyleSetting = {
        lineGap: psLineGap / 100,
        textAlign: psTextAlign,
        verticalAlign: psVerticalAlign,
      };
      setTextStyle(submittedTextStyle);
      setParagraphStyle(submittedParagraphStyle);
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
    [form, tsFontFamily, tsFontSize, tsFontWeight, tsFontStyle, tsColor, tsLetterSpacing, tsWidthRatio, tsIndent, tsSpaceRatio, psLineGap, psTextAlign, psVerticalAlign, isEdit, pageStruct, onSaved, onOpenChange, onSubmit],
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

  const previewDocumentData = React.useMemo((): DocumentData | null => {
    if (columnCount < 1) return null;
    const activeWidths = columnWidths.slice(0, columnCount);
    const previewTextStyle: TextStyle = {
      ...(tsFontFamily !== '' && { fontFamily: tsFontFamily }),
      fontSize: tsFontSize,
      fontWeight: tsFontWeight,
      fontStyle: tsFontStyle as 'normal' | 'italic',
      letterSpacing: tsLetterSpacing / 100,
      widthRatio: tsWidthRatio / 100,
      indent: tsIndent / 100,
      spaceRatio: tsSpaceRatio / 100,
      ...(tsColor !== '' && { color: tsColor }),
    };
    const previewParagraphStyle: ParagraphStyle = {
      lineGap: psLineGap / 100,
      textAlign: psTextAlign,
      verticalAlign: psVerticalAlign,
    };
    return {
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
        type: 'box',
        left: 0,
        top: 0,
        width: 1,
        height: 100,
        children: {
          type: 'paragraph',
          content: PREVIEW_TEXT,
          paragraphStyle: previewParagraphStyle,
          textStyle: previewTextStyle,
        },
      }],
    };
  }, [form.width, form.height, form.paddingTop, form.paddingBottom, form.paddingLeft, form.paddingRight, columnWidths, columnCount, form.gap, tsFontFamily, tsFontSize, tsFontWeight, tsFontStyle, tsColor, tsLetterSpacing, tsWidthRatio, tsIndent, tsSpaceRatio, psLineGap, psTextAlign, psVerticalAlign]);

  const handleColumnCountChange = React.useCallback(
    (newCount: number) => {
      const clamped = Math.max(MIN_COLUMNS, Math.min(MAX_COLUMNS, newCount));
      const newWidths = computeEqualColumnWidths(editableWidth, clamped, form.gap);
      const padded = padColumnWidths(newWidths, clamped, editableWidth, form.gap);
      setColumnWidths(padded);
      setForm((prev) => ({ ...prev, columns: newWidths }));
    },
    [editableWidth, form.gap],
  );

  const handleColumnWidthChange = React.useCallback(
    (index: number, value: number) => {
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
    },
    [],
  );

  const handleGapChange = React.useCallback(
    (newGap: number) => {
      const clamped = Math.max(0, newGap);
      const newWidths = computeEqualColumnWidths(editableWidth, columnCount, clamped);
      const padded = padColumnWidths(newWidths, columnCount, editableWidth, clamped);
      setColumnWidths(padded);
      setForm((prev) => ({ ...prev, columns: newWidths, gap: clamped }));
    },
    [editableWidth, columnCount],
  );

  const syncColumnWidthsOnPaddingOrWidthChange = React.useCallback(() => {
    const nextEditableWidth = computeEditableWidth(form.width, form.paddingLeft, form.paddingRight);
    const nextColumns = computeEqualColumnWidths(nextEditableWidth, columnCount, form.gap);
    const padded = padColumnWidths(nextColumns, columnCount, nextEditableWidth, form.gap);
    setColumnWidths(padded);
    setForm((prev) => ({ ...prev, columns: nextColumns }));
  }, [form.width, form.paddingLeft, form.paddingRight, columnCount, form.gap]);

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
            <div className="rounded-md border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive">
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
                  <TabsTrigger value="style">글자 스타일</TabsTrigger>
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
                  {/* 단 설정 */}
                  <div className="grid gap-2">
                    <div className="grid grid-cols-[2fr_3fr] gap-4">
                      <div className="grid gap-2">
                        <Label htmlFor="column-count">단 수</Label>
                        <UnitInput
                          id="column-count"
                          value={columnCount}
                          onChange={(e) => handleColumnCountChange(Number(e.target.value))}
                          unit=""
                          step={1}
                          min={MIN_COLUMNS}
                          max={MAX_COLUMNS}
                          showStepButtons
                        />
                      </div>
                      <div className="grid gap-2">
                        <Label htmlFor="column-gap">단 간격</Label>
                        <UnitInput
                          id="column-gap"
                          value={Math.round(form.gap * 10) / 10}
                          onChange={(e) => handleGapChange(Number(e.target.value))}
                          unit="mm"
                          step={0.1}
                          min={0}
                          showStepButtons
                          className="w-full"
                        />
                      </div>
                    </div>
                  </div>

                  {/* 단별 너비 */}
                  <div className="grid gap-2">
                    <Label>단별 너비</Label>
                    <div className="flex flex-col gap-1.5">
                      {ALL_COLUMN_INDICES.map((i) => {
                        const active = i < columnCount;
                        return (
                          <div key={i} className={cn('flex items-center gap-2', !active && 'opacity-40')}>
                            <span className="text-xs text-muted-foreground w-8 shrink-0">
                              {i + 1}단
                            </span>
                            <UnitInput
                              value={Math.round((columnWidths[i] ?? 0) * 1000) / 1000}
                              onChange={(e) => handleColumnWidthChange(i, Number(e.target.value))}
                              unit="mm"
                              step={0.001}
                              min={0}
                              disabled={!active}
                              className="flex-1"
                            />
                          </div>
                        );
                      })}
                    </div>
                  </div>


                </TabsContent>
                <TabsContent value="style" className="flex flex-col gap-4">
                  {/* 글자 스타일 탭 — TextStyleDialog UI 참고 */}
                  <div className="flex flex-col gap-1">
                    <div className="flex items-center gap-2">
                      <Title fontSize="small" className="shrink-0 text-muted-foreground" />
                      <Select
                        value={tsFontFamily}
                        onValueChange={(value) => setTsFontFamily(value ?? '')}
                      >
                        <SelectTrigger className={`flex-1${fieldErrors.fontFamily ? ' border-destructive' : ''}`}>
                          <SelectValue placeholder="폰트 선택" />
                        </SelectTrigger>
                        <SelectContent>
                          {fontOptions.map((opt) => (
                            <SelectItem key={opt.name} value={opt.name}>
                              {opt.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    {fieldErrors.fontFamily && (
                      <p className="text-sm text-destructive pl-7">{fieldErrors.fontFamily.join(', ')}</p>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    <FormatBold fontSize="small" className="shrink-0 text-muted-foreground" />
                    <Select
                      value={String(tsFontWeight)}
                      onValueChange={(value) => setTsFontWeight(Number(value))}
                    >
                      <SelectTrigger className="flex-1">
                        <SelectValue>
                          {(FONT_WEIGHT_OPTIONS.find((o) => o.value === String(tsFontWeight))?.label ?? '400 (Regular)')}
                        </SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        {FONT_WEIGHT_OPTIONS.map((option) => (
                          <SelectItem key={option.value} value={option.value}>
                            {option.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="grid grid-cols-2 gap-4">
                    <div className="flex items-center gap-2">
                      <FormatSize fontSize="small" className="shrink-0 text-muted-foreground" />
                      <UnitInput
                        value={tsFontSize}
                        onChange={(e) => { const v = parseNumericInput(e); if (!Number.isNaN(v)) setTsFontSize(Math.max(1, v)); }}
                        unit="mm"
                        step={0.5}
                        min={1}
                        max={72}
                        showStepButtons
                        className="flex-1"
                      />
                    </div>
                    <div className="flex items-center gap-2">
                      <FormatLineSpacing fontSize="small" className="shrink-0 text-muted-foreground" />
                      <UnitInput
                        value={psLineGap}
                        onChange={(e) => { const v = parseNumericInput(e); if (!Number.isNaN(v)) setPsLineGap(Math.max(50, Math.min(300, v))); }}
                        unit="%"
                        step={1}
                        min={50}
                        max={300}
                        showStepButtons
                        className="flex-1"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-4">
                    <div className="flex items-center gap-2">
                      <TextIncrease fontSize="small" className="shrink-0 text-muted-foreground" />
                      <UnitInput
                        value={tsLetterSpacing}
                        onChange={(e) => { const v = parseNumericInput(e); if (!Number.isNaN(v)) setTsLetterSpacing(v); }}
                        unit="%"
                        step={1}
                        showStepButtons
                        className="flex-1"
                      />
                    </div>
                    <div className="flex items-center gap-2">
                      <WidthWide fontSize="small" className="shrink-0 text-muted-foreground" />
                      <UnitInput
                        value={tsWidthRatio}
                        onChange={(e) => { const v = parseNumericInput(e); if (!Number.isNaN(v)) setTsWidthRatio(Math.max(10, Math.min(200, v))); }}
                        unit="%"
                        step={1}
                        min={10}
                        max={200}
                        showStepButtons
                        className="flex-1"
                      />
                    </div>
                  </div>

                  <div className="border-t" />

                  <ButtonGroup>
                    <Button
                      className="py-4"
                      type="button"
                      variant={tsFontStyle === 'italic' ? 'default' : 'outline'}
                      size="sm"
                      onClick={() => setTsFontStyle(tsFontStyle === 'italic' ? 'normal' : 'italic')}
                      aria-label="이탤릭"
                    >
                      <FormatItalic fontSize="small" />
                    </Button>
                    {TEXT_ALIGN_OPTIONS.map((opt) => (
                      <Button
                        key={opt.value}
                        className="py-4"
                        type="button"
                        variant={psTextAlign === opt.value ? 'default' : 'outline'}
                        size="sm"
                        onClick={() => setPsTextAlign(opt.value)}
                        aria-label={opt.value}
                      >
                        {opt.icon}
                      </Button>
                    ))}
                    {VERTICAL_ALIGN_OPTIONS.map((opt) => (
                      <Button
                        key={opt.value}
                        className="py-4"
                        type="button"
                        variant={psVerticalAlign === opt.value ? 'default' : 'outline'}
                        size="sm"
                        onClick={() => setPsVerticalAlign(opt.value)}
                        aria-label={opt.value}
                      >
                        {opt.icon}
                      </Button>
                    ))}
                  </ButtonGroup>

                  <div className="flex flex-col gap-1">
                    <div className="flex items-center gap-2">
                      <Palette fontSize="small" className="shrink-0 text-muted-foreground" />
                      <Select
                        value={tsColor}
                        onValueChange={(value) => setTsColor(value ?? '')}
                      >
                        <SelectTrigger className={`flex-1${fieldErrors.color ? ' border-destructive' : ''}`}>
                          <SelectValue placeholder="색상 선택" />
                        </SelectTrigger>
                        <SelectContent>
                          {colorOptions.map((opt) => (
                            <SelectItem key={opt.name} value={opt.name}>
                              <span className="flex items-center gap-2">
                                <span
                                  className="inline-block size-3 rounded-sm border border-border"
                                  style={{ backgroundColor: cmykToHex(opt.cyan, opt.magenta, opt.yellow, opt.black) }}
                                />
                                {opt.name}
                              </span>
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    {fieldErrors.color && (
                      <p className="text-sm text-destructive pl-7">{fieldErrors.color.join(', ')}</p>
                    )}
                  </div>

                  <div className="border-t" />

                  <div className="flex items-center gap-2">
                    <FormatIndentIncrease fontSize="small" className="shrink-0 text-muted-foreground" />
                    <UnitInput
                      value={tsIndent}
                      onChange={(e) => { const v = parseNumericInput(e); if (!Number.isNaN(v)) setTsIndent(Math.max(0, Math.min(100, v))); }}
                      unit="%"
                      step={1}
                      min={0}
                      max={100}
                      showStepButtons
                      className="flex-1"
                    />
                  </div>

                  <div className="flex items-center gap-2">
                    <SpaceBar fontSize="small" className="shrink-0 text-muted-foreground" />
                    <UnitInput
                      value={tsSpaceRatio}
                      onChange={(e) => { const v = parseNumericInput(e); if (!Number.isNaN(v)) setTsSpaceRatio(Math.max(5, Math.min(100, v))); }}
                      unit="%"
                      step={1}
                      min={5}
                      max={100}
                      showStepButtons
                      className="flex-1"
                    />
                  </div>
                </TabsContent>
              </Tabs>

              {/* 오른쪽 열: 미리보기 + 요약 */}
              <div className="flex flex-col gap-2">
                <Label className="text-sm font-medium">미리보기</Label>
                {previewDocumentData ? (
                  <LayoutEditor
                    initialDocumentData={previewDocumentData}
                    onDocumentDataChange={() => { }}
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