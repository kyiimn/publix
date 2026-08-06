import * as React from 'react';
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
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { UnitInput } from '@/components/ui/unit-input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { ButtonGroup } from '@/components/ui/button-group';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { cn } from '@/lib/utils';
import { fetchApi } from '@/lib/api';
import type { FontInfoListResponse, ColorInfoListResponse } from '@paper-gen/dto';
import {
  DEFAULT_FONT_SIZE,
  DEFAULT_FONT_STYLE,
  DEFAULT_FONT_WEIGHT,
  DEFAULT_SPACE_RATIO,
  DEFAULT_LETTER_SPACING,
  DEFAULT_WIDTH_RATIO,
  DEFAULT_LINE_GAP,
  DEFAULT_TEXT_ALIGN,
  DEFAULT_VERTICAL_ALIGN,
  LayoutDocument,
} from 'layout-element/react';
import type { DocumentData, TextStyle, ParagraphStyle, TextAlign, VerticalAlign } from 'layout-element/react';
import type { ColumnSetting } from '@/components/editor/column-setting';
import {
  computeEqualColumnWidths,
  computeEditableWidth,
} from '@/components/editor/column-setting';
import type { TextStyleSetting, ParagraphStyleSetting } from '@/components/editor/text-style';
import { cmykToHex } from '@/lib/cmyk-to-rgb';
import { useSelectDefault } from '@/hooks/use-select-default';

const MM_TO_PX = 3.7795275591;
const MAX_COLUMNS = 10;
const MIN_COLUMNS = 1;
const ALL_COLUMN_INDICES = Array.from({ length: MAX_COLUMNS }, (_, i) => i);

const COLUMN_PREVIEW_WIDTH = 400;
const COLUMN_PREVIEW_HEIGHT = 500;
const COLUMN_PREVIEW_PADDING = 16;

const TEXT_PREVIEW_PAGE_WIDTH = 60;
const TEXT_PREVIEW_PAGE_HEIGHT = 120;
const PREVIEW_TEXT = '과실이 대중을 오직 황금시대다. 뜨고. 굳세게 대한 그들의 불어 그와 오직 봄바람이다. 가치를 그림자는 그들의 이상을 풍부하게 할지라도 바이며, 실현에 황금시대를 할지니. 인생에 노년에게서 구하기 칼이다. 용기가 곧 주며. 것이다.\n관현악이며, 방황하였으며. 날카로우나 없는 그러므로 봄바람이다. 것이다. 곧 너의 가지에 넣는 품에 튼튼하며. 타오르고 미묘한 새 불어 것이다. 굳세게 부패뿐이다, 미인을 같은 역사를 속에 있는 듣는다.\n가치를 인간은 풀이 이상 하여도 없으면. 스며들어 이상 인간의 되는 크고 그것은 관현악이며, 피에 때까지 위하여서. 따뜻한 생생하며, 가진 끝까지 품고 만천하의 천지는 생생하며. 구하지 같은 노년에게서 열락의 이상의 있으며, 인간이 것이다. 품고 꽃이 수 싹이 이상이 쓸쓸하랴? 가치를 가치를 황금시대를 꾸며 작고 웅대한 것이다.';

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
];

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

type DocumentSettingDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  columnSetting: ColumnSetting;
  textStyle: TextStyleSetting;
  paragraphStyle: ParagraphStyleSetting;
  onConfirm: (columnSetting: ColumnSetting, textStyle: TextStyleSetting, paragraphStyle: ParagraphStyleSetting) => void;
  pageWidth: number;
  pageHeight: number;
  paddingTop: number;
  paddingBottom: number;
  paddingLeft: number;
  paddingRight: number;
};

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

export function DocumentSettingDialog({
  open,
  onOpenChange,
  columnSetting,
  textStyle: textStyleProp,
  paragraphStyle: paragraphStyleProp,
  onConfirm,
  pageWidth,
  pageHeight,
  paddingTop,
  paddingBottom,
  paddingLeft,
  paddingRight,
}: DocumentSettingDialogProps): React.ReactElement {
  const editableWidth = computeEditableWidth(pageWidth, paddingLeft, paddingRight);

  const [columnCount, setColumnCount] = React.useState(columnSetting.columnCount);
  const [columnWidths, setColumnWidths] = React.useState<number[]>(() =>
    padColumnWidths(columnSetting.columnWidths, columnSetting.columnCount, editableWidth, columnSetting.gap),
  );
  const [gap, setGap] = React.useState(columnSetting.gap);

  const [fontOptions, setFontOptions] = React.useState<{ name: string }[]>([]);
  const [colorOptions, setColorOptions] = React.useState<{ name: string; cyan: number; magenta: number; yellow: number; black: number }[]>([]);
  const [fontFamily, setFontFamily] = React.useState(textStyleProp.fontFamily);
  const [fontWeight, setFontWeight] = React.useState<number>(textStyleProp.fontWeight);
  const [fontSize, setFontSize] = React.useState<number>(textStyleProp.fontSize);
  const [fontStyle, setFontStyle] = React.useState<string>(textStyleProp.fontStyle);
  const [color, setColor] = React.useState(textStyleProp.color);
  const [letterSpacing, setLetterSpacing] = React.useState<number>(textStyleProp.letterSpacing * 100);
  const [widthRatio, setWidthRatio] = React.useState<number>(textStyleProp.widthRatio * 100);
  const [indent, setIndent] = React.useState<number>(textStyleProp.indent * 100);
  const [spaceRatio, setSpaceRatio] = React.useState<number>(textStyleProp.spaceRatio * 100);
  const [lineGap, setLineGap] = React.useState<number>(paragraphStyleProp.lineGap * 100);
  const [textAlign, setTextAlign] = React.useState<TextAlign>(paragraphStyleProp.textAlign);
  const [verticalAlign, setVerticalAlign] = React.useState<VerticalAlign>(paragraphStyleProp.verticalAlign);
  useSelectDefault(fontFamily, setFontFamily, fontOptions.map((f) => ({ value: f.name })));
  useSelectDefault(color, setColor, colorOptions.map((c) => ({ value: c.name })));

  React.useEffect(() => {
    if (!open) return;

    setColumnCount(columnSetting.columnCount);
    setColumnWidths(padColumnWidths(columnSetting.columnWidths, columnSetting.columnCount, editableWidth, columnSetting.gap));
    setGap(columnSetting.gap);

    setFontFamily(textStyleProp.fontFamily);
    setFontWeight(textStyleProp.fontWeight);
    setFontSize(textStyleProp.fontSize);
    setFontStyle(textStyleProp.fontStyle);
    setColor(textStyleProp.color);
    setLetterSpacing(textStyleProp.letterSpacing * 100);
    setWidthRatio(textStyleProp.widthRatio * 100);
    setIndent(textStyleProp.indent * 100);
    setSpaceRatio(textStyleProp.spaceRatio * 100);
    setLineGap(paragraphStyleProp.lineGap * 100);
    setTextAlign(paragraphStyleProp.textAlign);
    setVerticalAlign(paragraphStyleProp.verticalAlign);

    void fetchApi<FontInfoListResponse>('/code/font-info?isUse=true')
      .then((data) => {
        if (data) {
          const items = data.items.map((f) => ({ name: f.name }));
          setFontOptions(items);
          setFontFamily((prev) => {
            if (!prev || !items.some((f) => f.name === prev)) {
              return items[0]?.name ?? '';
            }
            return prev;
          });
        }
      })
      .catch(() => { });

    void fetchApi<ColorInfoListResponse>('/code/color-info?isUse=true')
      .then((data) => {
        if (data) {
          const items = data.items.map((c) => ({ name: c.name, cyan: c.cyan, magenta: c.magenta, yellow: c.yellow, black: c.black }));
          setColorOptions(items);
          setColor((prev) => {
            if (!prev || !items.some((c) => c.name === prev)) {
              return items[0]?.name ?? '';
            }
            return prev;
          });
        }
      })
      .catch(() => { });
  }, [open, editableWidth, columnSetting, textStyleProp, paragraphStyleProp]);

  const totalUsedWidth = React.useMemo(() => {
    const totalGaps = columnCount > 1 ? gap * (columnCount - 1) : 0;
    let sum = 0;
    for (let i = 0; i < columnCount; i++) {
      sum += columnWidths[i] ?? 0;
    }
    return sum + totalGaps;
  }, [columnWidths, columnCount, gap]);

  const isOverflow = totalUsedWidth > editableWidth;
  const remainingWidth = editableWidth - totalUsedWidth;

  const columnPreviewData = React.useMemo((): DocumentData | null => {
    if (columnCount < 1) return null;
    const activeWidths = columnWidths.slice(0, columnCount);
    return {
      width: pageWidth,
      height: pageHeight,
      paddingTop,
      paddingRight,
      paddingBottom,
      paddingLeft,
      columns: activeWidths,
      gap,
      paragraphStyle: {},
      textStyle: {},
      children: [],
    };
  }, [pageWidth, pageHeight, paddingTop, paddingBottom, paddingLeft, paddingRight, columnWidths, columnCount, gap]);

  const columnPreviewScale = React.useMemo(() => {
    const maxW = COLUMN_PREVIEW_WIDTH - COLUMN_PREVIEW_PADDING * 2;
    const maxH = COLUMN_PREVIEW_HEIGHT - COLUMN_PREVIEW_PADDING * 2;
    const docPxW = pageWidth * MM_TO_PX;
    const docPxH = pageHeight * MM_TO_PX;
    const scaleX = maxW / docPxW;
    const scaleY = maxH / docPxH;
    return Math.max(0.05, Math.min(scaleX, scaleY));
  }, [pageWidth, pageHeight]);

  const handleColumnCountChange = React.useCallback(
    (newCount: number) => {
      const clamped = Math.max(MIN_COLUMNS, Math.min(MAX_COLUMNS, newCount));
      setColumnCount(clamped);
      const newWidths = computeEqualColumnWidths(editableWidth, clamped, gap);
      const result: number[] = [];
      for (let i = 0; i < MAX_COLUMNS; i++) {
        result.push(i < clamped ? (newWidths[i] ?? newWidths[0]!) : 0);
      }
      setColumnWidths(result);
    },
    [editableWidth, gap],
  );

  const handleColumnWidthChange = React.useCallback(
    (index: number, value: number) => {
      setColumnWidths((prev) => {
        const next = [...prev];
        next[index] = value;
        return next;
      });
    },
    [],
  );

  const handleGapChange = React.useCallback(
    (newGap: number) => {
      const clamped = Math.max(0, newGap);
      setGap(clamped);
      const newWidths = computeEqualColumnWidths(editableWidth, columnCount, clamped);
      const result: number[] = [];
      for (let i = 0; i < MAX_COLUMNS; i++) {
        result.push(i < columnCount ? (newWidths[i] ?? newWidths[0]!) : 0);
      }
      setColumnWidths(result);
    },
    [editableWidth, columnCount],
  );

  const textPreviewData = React.useMemo((): DocumentData | null => {
    const textStyleValue: TextStyle = {
      ...(fontFamily !== '' && { fontFamily }),
      fontSize,
      fontWeight,
      fontStyle: fontStyle as 'normal' | 'italic',
      letterSpacing: letterSpacing / 100,
      widthRatio: widthRatio / 100,
      indent: indent / 100,
      spaceRatio: spaceRatio / 100,
      ...(color !== '' && { color }),
    };
    const paragraphStyleValue: ParagraphStyle = {
      lineGap: lineGap / 100,
      textAlign,
      verticalAlign,
    };
    return {
      width: TEXT_PREVIEW_PAGE_WIDTH,
      height: TEXT_PREVIEW_PAGE_HEIGHT,
      paddingTop: 2,
      paddingBottom: 2,
      paddingLeft: 2,
      paddingRight: 2,
      columns: 1,
      gap: 0,
      paragraphStyle: paragraphStyleValue,
      textStyle: textStyleValue,
      children: [{
        type: 'box',
        left: 0,
        top: 0,
        width: 1,
        height: 100,
        children: {
          type: 'paragraph',
          content: PREVIEW_TEXT,
          paragraphStyle: paragraphStyleValue,
          textStyle: textStyleValue,
        },
      }],
    };
  }, [fontFamily, fontWeight, fontSize, fontStyle, color, letterSpacing, widthRatio, indent, spaceRatio, lineGap, textAlign, verticalAlign]);

  const handleConfirm = React.useCallback(() => {
    const activeWidths = columnWidths.slice(0, columnCount);
    const columnResult: ColumnSetting = { columnCount, columnWidths: activeWidths, gap };
    const textResult: TextStyleSetting = {
      fontFamily,
      fontSize,
      fontWeight,
      fontStyle: fontStyle as 'normal' | 'italic',
      letterSpacing: letterSpacing / 100,
      widthRatio: widthRatio / 100,
      indent: indent / 100,
      spaceRatio: spaceRatio / 100,
      color,
    };
    const paragraphResult: ParagraphStyleSetting = {
      lineGap: lineGap / 100,
      textAlign,
      verticalAlign,
    };
    onConfirm(columnResult, textResult, paragraphResult);
    onOpenChange(false);
  }, [columnCount, columnWidths, gap, fontFamily, fontSize, fontWeight, fontStyle, color, letterSpacing, widthRatio, indent, spaceRatio, lineGap, textAlign, verticalAlign, onConfirm, onOpenChange]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>문서 설정</DialogTitle>
          <DialogDescription>
            단 설정과 글자 스타일을 설정합니다.
          </DialogDescription>
        </DialogHeader>

        <Tabs defaultValue="column" className="gap-4">
          <TabsList>
            <TabsTrigger value="column">단 설정</TabsTrigger>
            <TabsTrigger value="text">글자 스타일</TabsTrigger>
          </TabsList>

          <TabsContent value="column" className="m-0">
            <div className="grid grid-cols-[2fr_3fr] gap-6 py-2">
              <div className="flex flex-col gap-4">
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
                        value={Math.round(gap * 10) / 10}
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
                            step={0.1}
                            min={0}
                            disabled={!active}
                            className="flex-1"
                          />
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="text-xs space-y-1 pt-2 border-t">
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">편집 가능 너비</span>
                    <span className="font-mono">{editableWidth.toFixed(1)} mm</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">단 너비 합계</span>
                    <span className="font-mono">
                      {columnWidths.slice(0, columnCount).reduce((sum, w) => sum + w, 0).toFixed(1)} mm
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">간격 합계</span>
                    <span className="font-mono">
                      {columnCount > 1 ? (gap * (columnCount - 1)).toFixed(1) : '0'} mm
                    </span>
                  </div>
                  <div className="flex justify-between font-medium">
                    <span>총 사용 너비</span>
                    <span className={isOverflow ? 'text-destructive font-mono' : 'font-mono'}>
                      {totalUsedWidth.toFixed(1)} mm
                    </span>
                  </div>
                  {isOverflow && (
                    <p className="text-destructive">
                      편집 가능 너비({editableWidth.toFixed(1)}mm)를 초과합니다.
                      {(remainingWidth * -1).toFixed(1)}mm 초과.
                    </p>
                  )}
                  {!isOverflow && remainingWidth > 0 && (
                    <p className="text-muted-foreground">
                      남은 여백: {remainingWidth.toFixed(1)}mm
                    </p>
                  )}
                </div>
              </div>

              <div className="flex flex-col gap-2">
                <Label className="text-sm font-medium">미리보기</Label>
                <div
                  className="flex-1 rounded border bg-muted/50 p-3 flex items-center justify-center"
                  style={{ minHeight: `${COLUMN_PREVIEW_HEIGHT}px` }}
                >
                  {columnPreviewData ? (
                    <div
                      className="flex items-center justify-center"
                      style={{ width: `${COLUMN_PREVIEW_WIDTH}px`, height: `${COLUMN_PREVIEW_HEIGHT}px` }}
                    >
                      <div
                        style={{
                          boxShadow: '0 0 1px #000000, 4px 4px 24px #00000040',
                          width: `${pageWidth * columnPreviewScale}mm`,
                          height: `${pageHeight * columnPreviewScale}mm`,
                          overflow: 'hidden',
                        }}
                      >
                        <div
                          className="overflow-hidden"
                          style={{
                            width: `${pageWidth}mm`,
                            height: `${pageHeight}mm`,
                            transform: `scale(${columnPreviewScale})`,
                            transformOrigin: 'top left',
                          }}
                        >
                          <LayoutDocument data={columnPreviewData} />
                        </div>
                      </div>
                    </div>
                  ) : (
                    <span className="text-sm text-muted-foreground">단 수를 설정하세요</span>
                  )}
                </div>
              </div>
            </div>
          </TabsContent>

          <TabsContent value="text" className="m-0">
            <div className="grid grid-cols-[3fr_4fr] gap-6 py-2">
              <div className="flex flex-col gap-3">
                <div className="flex items-center gap-2">
                  <Title fontSize="small" className="shrink-0 text-muted-foreground" />
                  <Select
                    value={fontFamily}
                    onValueChange={(value) => setFontFamily(value ?? fontOptions[0]?.name ?? '')}
                  >
                    <SelectTrigger className="flex-1">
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

                <div className="flex items-center gap-2">
                  <FormatBold fontSize="small" className="shrink-0 text-muted-foreground" />
                  <Select
                    value={String(fontWeight)}
                    onValueChange={(value) => setFontWeight(Number(value ?? '400'))}
                  >
                    <SelectTrigger className="flex-1">
                      <SelectValue>
                        {FONT_WEIGHT_OPTIONS.find((o) => o.value === String(fontWeight))?.label ?? '400 (Regular)'}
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
                      value={fontSize}
                      onChange={(e) => setFontSize(Math.max(1, Number(e.target.value)))}
                      unit="mm"
                      step={0.1}
                      min={1}
                      max={72}
                      showStepButtons
                      className="flex-1"
                    />
                  </div>
                  <div className="flex items-center gap-2">
                    <FormatLineSpacing fontSize="small" className="shrink-0 text-muted-foreground" />
                    <UnitInput
                      value={lineGap}
                      onChange={(e) => setLineGap(Math.max(50, Math.min(300, Number(e.target.value))))}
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
                      value={letterSpacing}
                      onChange={(e) => setLetterSpacing(Number(e.target.value))}
                      unit="%"
                      step={1}
                      showStepButtons
                      className="flex-1"
                    />
                  </div>
                  <div className="flex items-center gap-2">
                    <WidthWide fontSize="small" className="shrink-0 text-muted-foreground" />
                    <UnitInput
                      value={widthRatio}
                      onChange={(e) => setWidthRatio(Math.max(10, Math.min(200, Number(e.target.value))))}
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
                    variant={fontStyle === 'italic' ? 'default' : 'outline'}
                    size="sm"
                    onClick={() => setFontStyle(fontStyle === 'italic' ? 'normal' : 'italic')}
                    aria-label="이탤릭"
                  >
                    <FormatItalic fontSize="small" />
                  </Button>
                  {TEXT_ALIGN_OPTIONS.map((opt) => (
                    <Button
                      key={opt.value}
                      className="py-4"
                      type="button"
                      variant={textAlign === opt.value ? 'default' : 'outline'}
                      size="sm"
                      onClick={() => setTextAlign(opt.value)}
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
                      variant={verticalAlign === opt.value ? 'default' : 'outline'}
                      size="sm"
                      onClick={() => setVerticalAlign(opt.value)}
                      aria-label={opt.value}
                    >
                      {opt.icon}
                    </Button>
                  ))}
                </ButtonGroup>

                <div className="flex items-center gap-2">
                  <Palette fontSize="small" className="shrink-0 text-muted-foreground" />
                  <Select
                    value={color}
                    onValueChange={(value) => setColor(value ?? colorOptions[0]?.name ?? '')}
                  >
                    <SelectTrigger className="flex-1">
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

                <div className="border-t" />

                <div className="flex items-center gap-2">
                  <FormatIndentIncrease fontSize="small" className="shrink-0 text-muted-foreground" />
                  <UnitInput
                    value={indent}
                    onChange={(e) => setIndent(Math.max(0, Math.min(100, Number(e.target.value))))}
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
                    value={spaceRatio}
                    onChange={(e) => setSpaceRatio(Math.max(5, Math.min(100, Number(e.target.value))))}
                    unit="%"
                    step={1}
                    min={5}
                    max={100}
                    showStepButtons
                    className="flex-1"
                  />
                </div>
              </div>

              <div className="flex flex-col gap-2">
                <div
                  className="flex-1 rounded border bg-muted/50 p-3 flex items-center justify-center overflow-auto"
                >
                  {textPreviewData ? (
                    <div
                      style={{
                        boxShadow: '0 0 1px #000000, 4px 4px 24px #00000040',
                        width: `${TEXT_PREVIEW_PAGE_WIDTH}mm`,
                        height: `${TEXT_PREVIEW_PAGE_HEIGHT}mm`,
                        overflow: 'hidden',
                      }}
                    >
                      <LayoutDocument data={textPreviewData} />
                    </div>
                  ) : (
                    <span className="text-sm text-muted-foreground">글자 스타일을 설정하세요</span>
                  )}
                </div>
              </div>
            </div>
          </TabsContent>
        </Tabs>

        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>취소</DialogClose>
          <Button type="button" onClick={handleConfirm} disabled={isOverflow}>
            확인
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}