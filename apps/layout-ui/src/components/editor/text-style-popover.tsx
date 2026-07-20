import * as React from 'react';
import { Popover, PopoverContent, PopoverHeader, PopoverTitle, PopoverTrigger } from '@/components/ui/popover';
import { fetchApi } from '@/lib/api';
import type { FontInfoListResponse, ColorInfoListResponse } from '@paper-gen/dto';
import type { TextStyle, ParagraphStyle, TextAlign, VerticalAlign } from 'layout-element/react';
import { TextStyleFields, type FontOption, type ColorOption } from '@/components/editor/text-style-fields';

type PartialTextStyle = Partial<TextStyle>;
type PartialParagraphStyle = Partial<ParagraphStyle>;

export type TextStylePopoverProps = {
  textStyle: PartialTextStyle;
  onTextStyleChange: (style: PartialTextStyle) => void;
  paragraphStyle: PartialParagraphStyle;
  onParagraphStyleChange: (style: PartialParagraphStyle) => void;
};

export function TextStylePopover({
  textStyle,
  onTextStyleChange,
  paragraphStyle,
  onParagraphStyleChange,
}: TextStylePopoverProps): React.ReactElement {
  const [fontOptions, setFontOptions] = React.useState<FontOption[]>([]);
  const [colorOptions, setColorOptions] = React.useState<ColorOption[]>([]);

  // Internal nullable state — null means inherit from parent
  const [fontFamily, setFontFamily] = React.useState<string | null>(textStyle.fontFamily ?? null);
  const [fontWeight, setFontWeight] = React.useState<number | null>(textStyle.fontWeight ?? null);
  const [fontSize, setFontSize] = React.useState<number | null>(textStyle.fontSize ?? null);
  const [fontStyle, setFontStyle] = React.useState<string | null>(textStyle.fontStyle ?? null);
  const [color, setColor] = React.useState<string | null>(textStyle.color ?? null);
  const [letterSpacing, setLetterSpacing] = React.useState<number | null>(textStyle.letterSpacing != null ? textStyle.letterSpacing * 100 : null);
  const [widthRatio, setWidthRatio] = React.useState<number | null>(textStyle.widthRatio != null ? textStyle.widthRatio * 100 : null);
  const [spaceRatio, setSpaceRatio] = React.useState<number | null>(textStyle.spaceRatio != null ? textStyle.spaceRatio * 100 : null);

  const [lineGap, setLineGap] = React.useState<number | null>(paragraphStyle.lineGap != null ? paragraphStyle.lineGap * 100 : null);
  const [textAlign, setTextAlign] = React.useState<TextAlign | null>(paragraphStyle.textAlign ?? null);
  const [verticalAlign, setVerticalAlign] = React.useState<VerticalAlign | null>(paragraphStyle.verticalAlign ?? null);

  const [open, setOpen] = React.useState(false);

  // Sync internal state from props when popover opens
  React.useEffect(() => {
    if (!open) return;

    setFontFamily(textStyle.fontFamily ?? null);
    setFontWeight(textStyle.fontWeight ?? null);
    setFontSize(textStyle.fontSize ?? null);
    setFontStyle(textStyle.fontStyle ?? null);
    setColor(textStyle.color ?? null);
    setLetterSpacing(textStyle.letterSpacing != null ? textStyle.letterSpacing * 100 : null);
    setWidthRatio(textStyle.widthRatio != null ? textStyle.widthRatio * 100 : null);
    setSpaceRatio(textStyle.spaceRatio != null ? textStyle.spaceRatio * 100 : null);
    setLineGap(paragraphStyle.lineGap != null ? paragraphStyle.lineGap * 100 : null);
    setTextAlign(paragraphStyle.textAlign ?? null);
    setVerticalAlign(paragraphStyle.verticalAlign ?? null);

    void fetchApi<FontInfoListResponse>('/code/font-info?isUse=true')
      .then((data) => {
        if (data) {
          setFontOptions(data.items.map((f) => ({ name: f.name })));
        }
      })
      .catch(() => {});

    void fetchApi<ColorInfoListResponse>('/code/color-info?isUse=true')
      .then((data) => {
        if (data) {
          setColorOptions(data.items.map((c) => ({ name: c.name, cyan: c.cyan, magenta: c.magenta, yellow: c.yellow, black: c.black })));
        }
      })
      .catch(() => {});
  }, [open]);

  const emitTextStyle = React.useCallback(() => {
    const result: PartialTextStyle = {};
    if (fontFamily !== null) result.fontFamily = fontFamily;
    if (fontWeight !== null) result.fontWeight = fontWeight;
    if (fontSize !== null) result.fontSize = fontSize;
    if (fontStyle !== null) result.fontStyle = fontStyle as 'normal' | 'italic';
    if (color !== null) result.color = color;
    if (letterSpacing !== null) result.letterSpacing = letterSpacing / 100;
    if (widthRatio !== null) result.widthRatio = widthRatio / 100;
    if (spaceRatio !== null) result.spaceRatio = spaceRatio / 100;
    onTextStyleChange(result);
  }, [fontFamily, fontWeight, fontSize, fontStyle, color, letterSpacing, widthRatio, spaceRatio, onTextStyleChange]);

  const emitParagraphStyle = React.useCallback(() => {
    const result: PartialParagraphStyle = {};
    if (lineGap !== null) result.lineGap = lineGap / 100;
    if (textAlign !== null) result.textAlign = textAlign;
    if (verticalAlign !== null) result.verticalAlign = verticalAlign;
    onParagraphStyleChange(result);
  }, [lineGap, textAlign, verticalAlign, onParagraphStyleChange]);

  const handleFontFamilyChange = React.useCallback(
    (value: string | null) => { setFontFamily(value); emitTextStyle(); },
    [emitTextStyle],
  );
  const handleFontWeightChange = React.useCallback(
    (value: number | null) => { setFontWeight(value); emitTextStyle(); },
    [emitTextStyle],
  );
  const handleFontSizeChange = React.useCallback(
    (value: number | null) => { setFontSize(value); emitTextStyle(); },
    [emitTextStyle],
  );
  const handleFontStyleChange = React.useCallback(
    (value: string | null) => { setFontStyle(value); emitTextStyle(); },
    [emitTextStyle],
  );
  const handleColorChange = React.useCallback(
    (value: string | null) => { setColor(value); emitTextStyle(); },
    [emitTextStyle],
  );
  const handleLetterSpacingChange = React.useCallback(
    (value: number | null) => { setLetterSpacing(value); emitTextStyle(); },
    [emitTextStyle],
  );
  const handleWidthRatioChange = React.useCallback(
    (value: number | null) => { setWidthRatio(value); emitTextStyle(); },
    [emitTextStyle],
  );
  const handleSpaceRatioChange = React.useCallback(
    (value: number | null) => { setSpaceRatio(value); emitTextStyle(); },
    [emitTextStyle],
  );
  const handleLineGapChange = React.useCallback(
    (value: number | null) => { setLineGap(value); emitParagraphStyle(); },
    [emitParagraphStyle],
  );
  const handleTextAlignChange = React.useCallback(
    (value: TextAlign | null) => { setTextAlign(value); emitParagraphStyle(); },
    [emitParagraphStyle],
  );
  const handleVerticalAlignChange = React.useCallback(
    (value: VerticalAlign | null) => { setVerticalAlign(value); emitParagraphStyle(); },
    [emitParagraphStyle],
  );

  return (
    <Popover
      open={open}
      onOpenChange={(nextOpen, eventDetails): void => {
        if (!nextOpen && eventDetails.reason !== 'trigger-press') return;
        setOpen(nextOpen);
      }}
    >
      <PopoverTrigger
        render={
          <button
            type="button"
            className="inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-sm font-medium transition-colors hover:bg-accent hover:text-accent-foreground data-[popup-open]:bg-accent data-[popup-open]:text-accent-foreground"
            aria-label="글자 스타일"
          />
        }
      >
        <span className="text-sm font-bold italic tracking-wide">Aa</span>
      </PopoverTrigger>
      <PopoverContent align="end" side="bottom" className="w-80 max-h-[80vh] overflow-y-auto">
        <PopoverHeader>
          <PopoverTitle>글자 스타일</PopoverTitle>
        </PopoverHeader>
        <TextStyleFields
          fontFamily={fontFamily}
          onFontFamilyChange={handleFontFamilyChange}
          fontWeight={fontWeight}
          onFontWeightChange={handleFontWeightChange}
          fontSize={fontSize}
          onFontSizeChange={handleFontSizeChange}
          fontStyle={fontStyle}
          onFontStyleChange={handleFontStyleChange}
          color={color}
          onColorChange={handleColorChange}
          letterSpacing={letterSpacing}
          onLetterSpacingChange={handleLetterSpacingChange}
          widthRatio={widthRatio}
          onWidthRatioChange={handleWidthRatioChange}
          spaceRatio={spaceRatio}
          onSpaceRatioChange={handleSpaceRatioChange}
          lineGap={lineGap}
          onLineGapChange={handleLineGapChange}
          textAlign={textAlign}
          onTextAlignChange={handleTextAlignChange}
          verticalAlign={verticalAlign}
          onVerticalAlignChange={handleVerticalAlignChange}
          fontOptions={fontOptions}
          colorOptions={colorOptions}
          showStepButtons={false}
        />
      </PopoverContent>
    </Popover>
  );
}