import * as React from 'react';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Button,
  Label,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  UnitInput,
} from '@publix/ui';
import { EditorResourceRegistry } from '../../lib/editor-resources';
import {
  LayoutDocument,
  normalizeDocumentData,
  type DocumentData,
  type TextStyle,
  type ParagraphStyle,
  type TextAlign,
  type VerticalAlign,
  type HangingPunctuationConfig,
  type LineGapMode,
} from 'layout-element/react';
import { computeEqualColumnWidths, computeEditableWidth, padColumnWidths, type ColumnSetting } from '../frame/column-setting';
import { clampFontWeight, DEFAULT_TEXT_STYLE_SETTING, type TextStyleSetting, type ParagraphStyleSetting } from '../text-style/text-style';
import { TextStylePanel } from '../text-style/text-style-panel';
import { ColumnSettingPanel } from '../frame/column-setting-panel';
import { useSelectDefault } from '@publix/ui';
import { useEditorFeatures } from '../features/features-context';

/** bleed 4면 편집값 (mm). */
export type BleedSetting = { top: number; right: number; bottom: number; left: number };

const MM_TO_PX = 3.7795275591;

const COLUMN_PREVIEW_WIDTH = 400;
const COLUMN_PREVIEW_HEIGHT = 500;
const COLUMN_PREVIEW_PADDING = 16;

const TEXT_PREVIEW_PAGE_WIDTH = 60;
const TEXT_PREVIEW_PAGE_HEIGHT = 120;
const PREVIEW_TEXT = '과실이 대중을 오직 황금시대다. 뜨고. 굳세게 대한 그들의 불어 그와 오직 봄바람이다. 가치를 그림자는 그들의 이상을 풍부하게 할지라도 바이며, 실현에 황금시대를 할지니. 인생에 노년에게서 구하기 칼이다. 용기가 곧 주며. 것이다.\n관현악이며, 방황하였으며. 날카로우나 없는 그러므로 봄바람이다. 것이다. 곧 너의 가지에 넣는 품에 튼튼하며. 타오르고 미묘한 새 불어 것이다. 굳세게 부패뿐이다, 미인을 같은 역사를 속에 있는 듣는다.\n가치를 인간은 풀이 이상 하여도 없으면. 스며들어 이상 인간의 되는 크고 그것은 관현악이며, 피에 때까지 위하여서. 따뜻한 생생하며, 가진 끝까지 품고 만천하의 천지는 생생하며. 구하지 같은 노년에게서 열락의 이상의 있으며, 인간이 것이다. 품고 꽃이 수 싹이 이상이 쓸쓸하랴? 가치를 가치를 황금시대를 꾸며 작고 웅대한 것이다.';

type PageSettingDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  columnSetting: ColumnSetting;
  textStyle: TextStyleSetting;
  paragraphStyle: ParagraphStyleSetting;
  onConfirm: (
    columnSetting: ColumnSetting,
    textStyle: TextStyleSetting,
    paragraphStyle: ParagraphStyleSetting,
    bleed: BleedSetting,
  ) => void;
  pageWidth: number;
  pageHeight: number;
  paddingTop: number;
  paddingBottom: number;
  paddingLeft: number;
  paddingRight: number;
  bleedTop: number;
  bleedRight: number;
  bleedBottom: number;
  bleedLeft: number;
  /** 대상 면 번호 목록 (제목 표기용). 비어 있으면 면 번호 표기를 생략한다. */
  targetPageNumbers?: ReadonlyArray<number>;
};

export function PageSettingDialog({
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
  bleedTop: bleedTopProp,
  bleedRight: bleedRightProp,
  bleedBottom: bleedBottomProp,
  bleedLeft: bleedLeftProp,
  targetPageNumbers,
}: PageSettingDialogProps): React.ReactElement {
  const editableWidth = computeEditableWidth(pageWidth, paddingLeft, paddingRight);
  const { bleed: bleedEnabled } = useEditorFeatures();

  const [bleedTop, setBleedTop] = React.useState(bleedTopProp);
  const [bleedRight, setBleedRight] = React.useState(bleedRightProp);
  const [bleedBottom, setBleedBottom] = React.useState(bleedBottomProp);
  const [bleedLeft, setBleedLeft] = React.useState(bleedLeftProp);

  const [columnCount, setColumnCount] = React.useState(columnSetting.columnCount);
  const [columnWidths, setColumnWidths] = React.useState<number[]>(() =>
    padColumnWidths(columnSetting.columnWidths, columnSetting.columnCount, editableWidth, columnSetting.gap),
  );
  const [gap, setGap] = React.useState(columnSetting.gap);

  const [fontOptions, setFontOptions] = React.useState<{ name: string }[]>([]);
  const [colorOptions, setColorOptions] = React.useState<{ name: string; cyan: number; magenta: number; yellow: number; black: number }[]>([]);
  const [fontFamily, setFontFamily] = React.useState(textStyleProp.fontFamily);
  const [fontWeight, setFontWeight] = React.useState<number>(clampFontWeight(textStyleProp.fontWeight) ?? textStyleProp.fontWeight);
  const [fontSize, setFontSize] = React.useState<number>(textStyleProp.fontSize);
  const [fontStyle, setFontStyle] = React.useState<string>(textStyleProp.fontStyle);
  const [color, setColor] = React.useState(textStyleProp.color);
  const [letterSpacing, setLetterSpacing] = React.useState<number>(textStyleProp.letterSpacing * 100);
  const [widthRatio, setWidthRatio] = React.useState<number>(textStyleProp.widthRatio * 100);
  const [indent, setIndent] = React.useState<number>(paragraphStyleProp.indent * 100);
  const [spaceRatio, setSpaceRatio] = React.useState<number>(textStyleProp.spaceRatio * 100);
  const [underline, setUnderline] = React.useState<boolean | undefined>(textStyleProp.underline);
  const [underlineColor, setUnderlineColor] = React.useState<string>(textStyleProp.underlineColor);
  const [breakline, setBreakline] = React.useState<boolean | undefined>(textStyleProp.breakline);
  const [breaklineColor, setBreaklineColor] = React.useState<string>(textStyleProp.breaklineColor);
  const [outline, setOutline] = React.useState<number | undefined>(textStyleProp.outline);
  const [outlineColor, setOutlineColor] = React.useState<string>(textStyleProp.outlineColor);
  // lineGap/lineGapMode — 엔진 저장값 쌍으로 보존 (단위 변환은 TextStylePanel이 담당)
  const [lineGap, setLineGap] = React.useState<number>(paragraphStyleProp.lineGap);
  const [lineGapMode, setLineGapMode] = React.useState<LineGapMode>(paragraphStyleProp.lineGapMode);
  const [textAlign, setTextAlign] = React.useState<TextAlign>(paragraphStyleProp.textAlign);
  const [verticalAlign, setVerticalAlign] = React.useState<VerticalAlign>(paragraphStyleProp.verticalAlign);
  const [hangingPunctuation, setHangingPunctuation] = React.useState<boolean | HangingPunctuationConfig>(paragraphStyleProp.hangingPunctuation);
  const [wordWrap, setWordWrap] = React.useState<boolean>(paragraphStyleProp.wordWrap);
  useSelectDefault(fontFamily, setFontFamily, fontOptions.map((f) => ({ value: f.name })));
  useSelectDefault(color, setColor, colorOptions.map((c) => ({ value: c.name })));

  React.useEffect(() => {
    if (!open) return;

    setColumnCount(columnSetting.columnCount);
    setColumnWidths(padColumnWidths(columnSetting.columnWidths, columnSetting.columnCount, editableWidth, columnSetting.gap));
    setGap(columnSetting.gap);
    setBleedTop(bleedTopProp);
    setBleedRight(bleedRightProp);
    setBleedBottom(bleedBottomProp);
    setBleedLeft(bleedLeftProp);

    setFontFamily(textStyleProp.fontFamily);
    setFontWeight(clampFontWeight(textStyleProp.fontWeight) ?? textStyleProp.fontWeight);
    setFontSize(textStyleProp.fontSize);
    setFontStyle(textStyleProp.fontStyle);
    setColor(textStyleProp.color);
    setLetterSpacing(textStyleProp.letterSpacing * 100);
    setWidthRatio(textStyleProp.widthRatio * 100);
    setIndent(paragraphStyleProp.indent * 100);
    setSpaceRatio(textStyleProp.spaceRatio * 100);
    setUnderline(textStyleProp.underline);
    setUnderlineColor(textStyleProp.underlineColor);
    setBreakline(textStyleProp.breakline);
    setBreaklineColor(textStyleProp.breaklineColor);
    setOutline(textStyleProp.outline);
    setOutlineColor(textStyleProp.outlineColor);
    setLineGap(paragraphStyleProp.lineGap);
    setLineGapMode(paragraphStyleProp.lineGapMode);
    setTextAlign(paragraphStyleProp.textAlign);
    setVerticalAlign(paragraphStyleProp.verticalAlign);
    setHangingPunctuation(paragraphStyleProp.hangingPunctuation);
    setWordWrap(paragraphStyleProp.wordWrap);

    void EditorResourceRegistry.loadFonts()
      .then((items) => {
        setFontOptions(items);
        setFontFamily((prev) => {
          if (!prev || !items.some((f) => f.name === prev)) {
            return items[0]?.name ?? '';
          }
          return prev;
        });
      })
      .catch(() => { });

    void EditorResourceRegistry.loadColors()
      .then((items) => {
        setColorOptions(items);
        setColor((prev) => {
          if (!prev || !items.some((c) => c.name === prev)) {
            return items[0]?.name ?? '';
          }
          return prev;
        });
      })
      .catch(() => { });
  }, [open, editableWidth, columnSetting, textStyleProp, paragraphStyleProp, bleedTopProp, bleedRightProp, bleedBottomProp, bleedLeftProp]);

  const totalUsedWidth = React.useMemo(() => {
    const totalGaps = columnCount > 1 ? gap * (columnCount - 1) : 0;
    let sum = 0;
    for (let i = 0; i < columnCount; i++) {
      sum += columnWidths[i] ?? 0;
    }
    return sum + totalGaps;
  }, [columnWidths, columnCount, gap]);

  const isOverflow = totalUsedWidth > editableWidth;

  const columnPreviewData = React.useMemo((): DocumentData | null => {
    if (columnCount < 1) return null;
    const activeWidths = columnWidths.slice(0, columnCount);
    return normalizeDocumentData({
      width: pageWidth,
      height: pageHeight,
      columns: activeWidths,
      gap,
      paragraphStyle: {},
      textStyle: {},
      // pages 형식으로 만들어 bleed를 면(pages[0])에 기록해 미리보기 밴드가
      // §4.3 가이드로 실시간 반영되게 한다 (레거시 children 루트는 bleed를
      // pages[0]으로 복사하지 않는다 — §3.2 규칙 3).
      pages: [{
        width: pageWidth,
        height: pageHeight,
        paddingTop,
        paddingRight,
        paddingBottom,
        paddingLeft,
        ...(bleedTop > 0 && { bleedTop }),
        ...(bleedRight > 0 && { bleedRight }),
        ...(bleedBottom > 0 && { bleedBottom }),
        ...(bleedLeft > 0 && { bleedLeft }),
        columns: activeWidths,
        gap,
        paragraphStyle: {},
        textStyle: {},
        children: [],
      }],
    });
  }, [pageWidth, pageHeight, paddingTop, paddingBottom, paddingLeft, paddingRight, columnWidths, columnCount, gap, bleedTop, bleedRight, bleedBottom, bleedLeft]);

  const columnPreviewScale = React.useMemo(() => {
    const maxW = COLUMN_PREVIEW_WIDTH - COLUMN_PREVIEW_PADDING * 2;
    const maxH = COLUMN_PREVIEW_HEIGHT - COLUMN_PREVIEW_PADDING * 2;
    const docPxW = (pageWidth + bleedLeft + bleedRight) * MM_TO_PX;
    const docPxH = (pageHeight + bleedTop + bleedBottom) * MM_TO_PX;
    const scaleX = maxW / docPxW;
    const scaleY = maxH / docPxH;
    return Math.max(0.05, Math.min(scaleX, scaleY));
  }, [pageWidth, pageHeight, bleedTop, bleedRight, bleedBottom, bleedLeft]);

  const textPreviewData = React.useMemo((): DocumentData | null => {
    const textStyleValue: TextStyle = {
      ...(fontFamily !== '' && { fontFamily }),
      fontSize,
      fontWeight,
      fontStyle: fontStyle as 'normal' | 'italic',
      letterSpacing: letterSpacing / 100,
      widthRatio: widthRatio / 100,
      spaceRatio: spaceRatio / 100,
      ...(color !== '' && { color }),
      ...(underline !== undefined && { underline }),
      ...(underlineColor !== '' && { underlineColor }),
      ...(breakline !== undefined && { breakline }),
      ...(breaklineColor !== '' && { breaklineColor }),
      ...(outline !== undefined && { outline }),
      ...(outlineColor !== '' && { outlineColor }),
    };
    const paragraphStyleValue: ParagraphStyle = {
      lineGap,
      lineGapMode,
      indent: indent / 100,
      textAlign,
      verticalAlign,
      hangingPunctuation,
      wordWrap,
    };
    return normalizeDocumentData({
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
        type: 'frame',
        left: 0,
        top: 0,
        width: 1,
        height: 100,
        children: {
          type: 'text-frame',
          content: PREVIEW_TEXT,
          paragraphStyle: paragraphStyleValue,
          textStyle: textStyleValue,
        },
      }],
    });
  }, [fontFamily, fontWeight, fontSize, fontStyle, color, letterSpacing, widthRatio, indent, spaceRatio, underline, underlineColor, breakline, breaklineColor, outline, outlineColor, lineGap, lineGapMode, textAlign, verticalAlign, hangingPunctuation, wordWrap]);

  const handleConfirm = React.useCallback(() => {
    const activeWidths = columnWidths.slice(0, columnCount);
    const columnResult: ColumnSetting = { columnCount, columnWidths: activeWidths, gap };
    const textResult: TextStyleSetting = {
      ...textStyleProp,
      fontFamily,
      fontSize,
      fontWeight,
      fontStyle: fontStyle as 'normal' | 'italic',
      letterSpacing: letterSpacing / 100,
      widthRatio: widthRatio / 100,
      spaceRatio: spaceRatio / 100,
      color,
      // 패널 토글의 undefined(혼합/선택안함)는 기본값으로 폴백 — TextStyleSetting은 완전체 계약
      underline: underline ?? DEFAULT_TEXT_STYLE_SETTING.underline,
      underlineColor,
      breakline: breakline ?? DEFAULT_TEXT_STYLE_SETTING.breakline,
      breaklineColor,
      outline: outline ?? DEFAULT_TEXT_STYLE_SETTING.outline,
      outlineColor,
    };
    const paragraphResult: ParagraphStyleSetting = {
      lineGap,
      lineGapMode,
      indent: indent / 100,
      textAlign,
      verticalAlign,
      hangingPunctuation,
      wordWrap,
    };
    onConfirm(columnResult, textResult, paragraphResult, { top: bleedTop, right: bleedRight, bottom: bleedBottom, left: bleedLeft });
    onOpenChange(false);
  }, [columnCount, columnWidths, gap, textStyleProp, fontFamily, fontSize, fontWeight, fontStyle, color, letterSpacing, widthRatio, indent, spaceRatio, underline, underlineColor, breakline, breaklineColor, outline, outlineColor, lineGap, lineGapMode, textAlign, verticalAlign, hangingPunctuation, wordWrap, bleedTop, bleedRight, bleedBottom, bleedLeft, onConfirm, onOpenChange]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>
            면 설정
            {targetPageNumbers !== undefined && targetPageNumbers.length === 1 && ` — ${targetPageNumbers[0]}면`}
            {targetPageNumbers !== undefined && targetPageNumbers.length > 1 && ` — ${targetPageNumbers.join('·')}면`}
          </DialogTitle>
          <DialogDescription>
            단 설정과 글자 스타일을 설정합니다.
          </DialogDescription>
        </DialogHeader>

        <Tabs defaultValue="column" className="gap-4">
          <TabsList>
            <TabsTrigger value="column">단 설정</TabsTrigger>
            <TabsTrigger value="text">텍스트 스타일</TabsTrigger>
          </TabsList>

          <TabsContent value="column" className="m-0">
            <div className="grid grid-cols-[2fr_3fr] gap-6 py-2">
              <div className="flex flex-col gap-4">
              <ColumnSettingPanel
                columnCount={columnCount}
                gap={gap}
                columnWidths={columnWidths}
                editableWidth={editableWidth}
                onColumnCountChange={(newCount) => {
                  setColumnCount(newCount);
                  setColumnWidths(padColumnWidths(computeEqualColumnWidths(editableWidth, newCount, gap), newCount, editableWidth, gap));
                }}
                onGapChange={(newGap) => {
                  setGap(newGap);
                  setColumnWidths(padColumnWidths(computeEqualColumnWidths(editableWidth, columnCount, newGap), columnCount, editableWidth, newGap));
                }}
                onColumnWidthChange={(index, value) => {
                  setColumnWidths((prev) => {
                    const next = [...prev];
                    next[index] = value;
                    return next;
                  });
                }}
                showSummary
              />

              {bleedEnabled ? (
                <div className="flex flex-col gap-2">
                  <Label className="text-sm font-medium">재단 여백(bleed)</Label>
                  <div className="grid grid-cols-2 gap-3">
                    <div className="grid gap-1.5">
                      <Label htmlFor="page-setting-bleed-top" className="text-xs text-muted-foreground">상단 도련</Label>
                      <UnitInput id="page-setting-bleed-top" value={bleedTop} onChange={(event) => setBleedTop(Number(event.target.value))} unit="mm" step={0.1} min={0} showStepButtons />
                    </div>
                    <div className="grid gap-1.5">
                      <Label htmlFor="page-setting-bleed-bottom" className="text-xs text-muted-foreground">하단 도련</Label>
                      <UnitInput id="page-setting-bleed-bottom" value={bleedBottom} onChange={(event) => setBleedBottom(Number(event.target.value))} unit="mm" step={0.1} min={0} showStepButtons />
                    </div>
                    <div className="grid gap-1.5">
                      <Label htmlFor="page-setting-bleed-left" className="text-xs text-muted-foreground">좌측 도련</Label>
                      <UnitInput id="page-setting-bleed-left" value={bleedLeft} onChange={(event) => setBleedLeft(Number(event.target.value))} unit="mm" step={0.1} min={0} showStepButtons />
                    </div>
                    <div className="grid gap-1.5">
                      <Label htmlFor="page-setting-bleed-right" className="text-xs text-muted-foreground">우측 도련</Label>
                      <UnitInput id="page-setting-bleed-right" value={bleedRight} onChange={(event) => setBleedRight(Number(event.target.value))} unit="mm" step={0.1} min={0} showStepButtons />
                    </div>
                  </div>
                </div>
              ) : null}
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
                          position: 'relative',
                          width: `${(pageWidth + bleedLeft + bleedRight) * columnPreviewScale}mm`,
                          height: `${(pageHeight + bleedTop + bleedBottom) * columnPreviewScale}mm`,
                        }}
                      >
                        <div
                          style={{
                            position: 'absolute',
                            left: `${bleedLeft * columnPreviewScale}mm`,
                            top: `${bleedTop * columnPreviewScale}mm`,
                            width: `${pageWidth}mm`,
                            height: `${pageHeight}mm`,
                            transform: `scale(${columnPreviewScale})`,
                            transformOrigin: 'top left',
                          }}
                        >
                          <LayoutDocument data={columnPreviewData} bleedGuideVisible={bleedEnabled} />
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
              <TextStylePanel
                textStyle={{
                  fontFamily,
                  fontSize,
                  fontWeight,
                  fontStyle: fontStyle as 'normal' | 'italic',
                  letterSpacing: letterSpacing / 100,
                  widthRatio: widthRatio / 100,
                  spaceRatio: spaceRatio / 100,
                  color,
                  underline,
                  underlineColor,
                  breakline,
                  breaklineColor,
                  outline,
                  outlineColor,
                }}
                decorationSeed={{
                  underline: textStyleProp.underline,
                  breakline: textStyleProp.breakline,
                  outline: textStyleProp.outline,
                }}
                paragraphStyle={{
                  lineGap,
                  lineGapMode,
                  indent: indent / 100,
                  textAlign,
                  verticalAlign,
                  hangingPunctuation,
                  wordWrap,
                }}
                onTextStyleChange={(patch) => {
                  if ('fontFamily' in patch) setFontFamily(patch.fontFamily ?? fontOptions[0]?.name ?? '');
                  if (patch.fontWeight !== undefined) setFontWeight(patch.fontWeight);
                  if (patch.fontSize !== undefined) setFontSize(patch.fontSize);
                  if ('fontStyle' in patch) setFontStyle(patch.fontStyle ?? 'normal');
                  if (patch.letterSpacing !== undefined) setLetterSpacing(patch.letterSpacing * 100);
                  if (patch.widthRatio !== undefined) setWidthRatio(patch.widthRatio * 100);

                  if (patch.spaceRatio !== undefined) setSpaceRatio(patch.spaceRatio * 100);
                  if ('color' in patch) setColor(patch.color ?? colorOptions[0]?.name ?? '');
                  if ('underline' in patch) setUnderline(patch.underline);
                  if ('underlineColor' in patch) setUnderlineColor(patch.underlineColor ?? '');
                  if ('breakline' in patch) setBreakline(patch.breakline);
                  if ('breaklineColor' in patch) setBreaklineColor(patch.breaklineColor ?? '');
                  if ('outline' in patch) setOutline(patch.outline);
                  if ('outlineColor' in patch) setOutlineColor(patch.outlineColor ?? '');
                }}
                onParagraphStyleChange={(patch) => {
                  if (patch.lineGap !== undefined) setLineGap(patch.lineGap);
                  if (patch.lineGapMode !== undefined) setLineGapMode(patch.lineGapMode);
                  if (patch.indent !== undefined) setIndent(patch.indent * 100);
                  if (patch.textAlign !== undefined) setTextAlign(patch.textAlign);
                  if (patch.verticalAlign !== undefined) setVerticalAlign(patch.verticalAlign);
                  if (patch.hangingPunctuation !== undefined) setHangingPunctuation(patch.hangingPunctuation);
                  if (patch.wordWrap !== undefined) setWordWrap(patch.wordWrap);
                }}
                fontOptions={fontOptions}
                colorOptions={colorOptions}
              />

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
                    <span className="text-sm text-muted-foreground">텍스트 스타일을 설정하세요</span>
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