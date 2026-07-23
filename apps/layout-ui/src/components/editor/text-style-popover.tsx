import * as React from 'react';
import { Popover, PopoverContent, PopoverHeader, PopoverTitle, PopoverTrigger } from '@/components/ui/popover';
import { Button } from '@/components/ui/button';
import { ButtonGroup } from '@/components/ui/button-group';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { UnitInput } from '@/components/ui/unit-input';
import { fetchApi } from '@/lib/api';
import { cmykToHex } from '@/lib/cmyk-to-rgb';
import type { FontInfoListResponse, ColorInfoListResponse } from '@paper-gen/dto';
import type { TextStyle, ParagraphStyle, TextAlign, VerticalAlign } from 'layout-element/react';
import {
  FormatAlignCenter,
  FormatAlignJustify,
  FormatAlignLeft,
  FormatAlignRight,
  FormatBold,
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
import { CaseSensitive } from 'lucide-react';

type FontOption = { name: string };
type ColorOption = { name: string; cyan: number; magenta: number; yellow: number; black: number };

const NULL_VALUE = '__null__';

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

function nullableUnitChange(handler: (value: number | null) => void): React.ChangeEventHandler<HTMLInputElement> {
  return (e) => {
    const raw = e.target.value;
    if (raw === '' || raw === undefined || raw === null) {
      handler(null);
    } else {
      handler(Number(raw));
    }
  };
}

const preventFocus = (e: React.MouseEvent): void => {
  e.preventDefault();
  e.stopPropagation();
};

type PartialTextStyle = Partial<TextStyle>;
type PartialParagraphStyle = Partial<ParagraphStyle>;

export type TextStylePopoverProps = {
  textStyle: PartialTextStyle | undefined;
  onTextStyleChange: (style: PartialTextStyle) => void;
  paragraphStyle: PartialParagraphStyle | undefined;
  onParagraphStyleChange: (style: PartialParagraphStyle) => void;
  /**
   * 현재 선택된 박스 중 paragraph를 포함한 박스 개수. 1개일 때 "선택안함" 옵션을 숨긴다.
   */
  paragraphBoxCount: number;
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

export function TextStylePopover({
  textStyle: textStyleProp,
  onTextStyleChange,
  paragraphStyle: paragraphStyleProp,
  onParagraphStyleChange,
  paragraphBoxCount,
  open,
  onOpenChange,
}: TextStylePopoverProps): React.ReactElement {
  const textStyle = textStyleProp;
  const paragraphStyle = paragraphStyleProp;
  const textStyleDisabled = textStyle === undefined;
  const paragraphStyleDisabled = paragraphStyle === undefined;
  const showNullOption = paragraphBoxCount !== 1;

  const [fontOptions, setFontOptions] = React.useState<FontOption[]>([]);
  const [colorOptions, setColorOptions] = React.useState<ColorOption[]>([]);

  const [fontFamily, setFontFamily] = React.useState<string | null>(textStyle?.fontFamily ?? null);
  const [fontWeight, setFontWeight] = React.useState<number | null>(textStyle?.fontWeight ?? null);
  const [fontSize, setFontSize] = React.useState<number | null>(textStyle?.fontSize ?? null);
  const [fontStyle, setFontStyle] = React.useState<string | null>(textStyle?.fontStyle ?? null);
  const [color, setColor] = React.useState<string | null>(textStyle?.color ?? null);
  const [letterSpacing, setLetterSpacing] = React.useState<number | null>(textStyle?.letterSpacing != null ? textStyle.letterSpacing * 100 : null);
  const [widthRatio, setWidthRatio] = React.useState<number | null>(textStyle?.widthRatio != null ? textStyle.widthRatio * 100 : null);
  const [spaceRatio, setSpaceRatio] = React.useState<number | null>(textStyle?.spaceRatio != null ? textStyle.spaceRatio * 100 : null);

  const [lineGap, setLineGap] = React.useState<number | null>(paragraphStyle?.lineGap != null ? paragraphStyle.lineGap * 100 : null);
  const [textAlign, setTextAlign] = React.useState<TextAlign | null>(paragraphStyle?.textAlign ?? null);
  const [verticalAlign, setVerticalAlign] = React.useState<VerticalAlign | null>(paragraphStyle?.verticalAlign ?? null);

  // Sync internal state from props when popover opens
  React.useEffect(() => {
    if (!open) return;

    setFontFamily(textStyle?.fontFamily ?? null);
    setFontWeight(textStyle?.fontWeight ?? null);
    setFontSize(textStyle?.fontSize ?? null);
    setFontStyle(textStyle?.fontStyle ?? null);
    setColor(textStyle?.color ?? null);
    setLetterSpacing(textStyle?.letterSpacing != null ? textStyle.letterSpacing * 100 : null);
    setWidthRatio(textStyle?.widthRatio != null ? textStyle.widthRatio * 100 : null);
    setSpaceRatio(textStyle?.spaceRatio != null ? textStyle.spaceRatio * 100 : null);
    setLineGap(paragraphStyle?.lineGap != null ? paragraphStyle.lineGap * 100 : null);
    setTextAlign(paragraphStyle?.textAlign ?? null);
    setVerticalAlign(paragraphStyle?.verticalAlign ?? null);

    void fetchApi<FontInfoListResponse>('/code/font-info?isUse=true')
      .then((data) => {
        if (data) {
          setFontOptions(data.items.map((f) => ({ name: f.name })));
        }
      })
      .catch(() => { });

    void fetchApi<ColorInfoListResponse>('/code/color-info?isUse=true')
      .then((data) => {
        if (data) {
          setColorOptions(data.items.map((c) => ({ name: c.name, cyan: c.cyan, magenta: c.magenta, yellow: c.yellow, black: c.black })));
        }
      })
      .catch(() => { });
  }, [open, textStyle, paragraphStyle]);

  // Uses `nextValue` for the field that just changed, current state for others.
  // Avoids stale-state race where setState hasn't applied yet on emit.
  function resolve<T>(field: string, changed: string, nextValue: T | null, currentValue: T | null): T | null {
    return field === changed ? nextValue : currentValue;
  }

  const emitTextStyleOverride = React.useCallback(
    (field: string, value: number | string | null): void => {
      const ff = resolve(field, 'fontFamily', value, fontFamily);
      const fw = resolve(field, 'fontWeight', value, fontWeight);
      const fs = resolve(field, 'fontSize', value, fontSize);
      const fst = resolve(field, 'fontStyle', value, fontStyle);
      const c = resolve(field, 'color', value, color);
      const ls = resolve(field, 'letterSpacing', value, letterSpacing);
      const wr = resolve(field, 'widthRatio', value, widthRatio);
      const sr = resolve(field, 'spaceRatio', value, spaceRatio);
      const result: PartialTextStyle = {
        fontFamily: ff != null ? (ff as string) : undefined,
        fontWeight: fw != null ? (fw as number) : undefined,
        fontSize: fs != null ? (fs as number) : undefined,
        fontStyle: fst != null ? (fst as 'normal' | 'italic') : undefined,
        color: c != null ? (c as string) : undefined,
        letterSpacing: ls != null ? (ls as number) / 100 : undefined,
        widthRatio: wr != null ? (wr as number) / 100 : undefined,
        spaceRatio: sr != null ? (sr as number) / 100 : undefined,
      };
      onTextStyleChange(result);
    },
    [fontFamily, fontWeight, fontSize, fontStyle, color, letterSpacing, widthRatio, spaceRatio, onTextStyleChange],
  );

  const emitParagraphStyleOverride = React.useCallback(
    (field: string, value: number | string | null): void => {
      const lg = resolve(field, 'lineGap', value, lineGap);
      const ta = resolve(field, 'textAlign', value, textAlign);
      const va = resolve(field, 'verticalAlign', value, verticalAlign);
      const result: PartialParagraphStyle = {
        lineGap: lg != null ? (lg as number) / 100 : undefined,
        textAlign: ta != null ? (ta as TextAlign) : undefined,
        verticalAlign: va != null ? (va as VerticalAlign) : undefined,
      };
      onParagraphStyleChange(result);
    },
    [lineGap, textAlign, verticalAlign, onParagraphStyleChange],
  );

  const handleFontFamilyChange = React.useCallback(
    (value: string | null) => { setFontFamily(value); emitTextStyleOverride('fontFamily', value); },
    [emitTextStyleOverride],
  );
  const handleFontWeightChange = React.useCallback(
    (value: number | null) => { setFontWeight(value); emitTextStyleOverride('fontWeight', value); },
    [emitTextStyleOverride],
  );
  const handleFontSizeChange = React.useCallback(
    (value: number | null) => { setFontSize(value); emitTextStyleOverride('fontSize', value); },
    [emitTextStyleOverride],
  );
  const handleFontStyleChange = React.useCallback(
    (value: string | null) => { setFontStyle(value); emitTextStyleOverride('fontStyle', value); },
    [emitTextStyleOverride],
  );
  const handleColorChange = React.useCallback(
    (value: string | null) => { setColor(value); emitTextStyleOverride('color', value); },
    [emitTextStyleOverride],
  );
  const handleLetterSpacingChange = React.useCallback(
    (value: number | null) => { setLetterSpacing(value); emitTextStyleOverride('letterSpacing', value); },
    [emitTextStyleOverride],
  );
  const handleWidthRatioChange = React.useCallback(
    (value: number | null) => { setWidthRatio(value); emitTextStyleOverride('widthRatio', value); },
    [emitTextStyleOverride],
  );
  const handleSpaceRatioChange = React.useCallback(
    (value: number | null) => { setSpaceRatio(value); emitTextStyleOverride('spaceRatio', value); },
    [emitTextStyleOverride],
  );
  const handleLineGapChange = React.useCallback(
    (value: number | null) => { setLineGap(value); emitParagraphStyleOverride('lineGap', value); },
    [emitParagraphStyleOverride],
  );
  const handleTextAlignChange = React.useCallback(
    (value: TextAlign | null) => { setTextAlign(value); emitParagraphStyleOverride('textAlign', value); },
    [emitParagraphStyleOverride],
  );
  const handleVerticalAlignChange = React.useCallback(
    (value: VerticalAlign | null) => { setVerticalAlign(value); emitParagraphStyleOverride('verticalAlign', value); },
    [emitParagraphStyleOverride],
  );

  return (
    <Popover
      open={open}
      onOpenChange={(nextOpen, eventDetails): void => {
        if (!nextOpen && eventDetails.reason !== 'trigger-press') return;
        onOpenChange(nextOpen);
      }}
    >
      <PopoverTrigger
        render={
          <button
            type="button"
            onMouseDown={preventFocus}
            className="inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-sm font-medium transition-colors hover:bg-accent hover:text-accent-foreground data-[popup-open]:bg-accent data-[popup-open]:text-accent-foreground"
            aria-label="글자 스타일"
          />
        }
      >
        <CaseSensitive className="size-4" />
      </PopoverTrigger>
      <PopoverContent align="end" side="bottom" className="w-80 max-h-[80vh] overflow-y-auto">
        <PopoverHeader>
          <PopoverTitle className="flex flex-row gap-2 items-center">
            <CaseSensitive fontSize="small" />
            글자 스타일
          </PopoverTitle>
        </PopoverHeader>
        <div className="flex flex-col gap-3">
          {/* fontFamily */}
          <div className="flex items-center gap-2">
            <Title fontSize="small" className="shrink-0 text-muted-foreground" />
            <Select
              disabled={textStyleDisabled}
              value={fontFamily ?? NULL_VALUE}
              onValueChange={(value) => handleFontFamilyChange(value === NULL_VALUE ? null : (value ?? null))}
            >
              <SelectTrigger className="flex-1" onMouseDown={preventFocus}>
                <SelectValue>
                  {fontFamily ?? '선택안함'}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {showNullOption && <SelectItem value={NULL_VALUE}>선택안함</SelectItem>}
                {fontOptions.map((opt) => (
                  <SelectItem key={opt.name} value={opt.name}>
                    {opt.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* fontWeight */}
          <div className="flex items-center gap-2">
            <FormatBold fontSize="small" className="shrink-0 text-muted-foreground" />
            <Select
              disabled={textStyleDisabled}
              value={fontWeight !== null ? String(fontWeight) : NULL_VALUE}
              onValueChange={(value) => handleFontWeightChange(value === NULL_VALUE ? null : Number(value))}
            >
              <SelectTrigger className="flex-1" onMouseDown={preventFocus}>
                <SelectValue>
                  {fontWeight !== null
                    ? (FONT_WEIGHT_OPTIONS.find((o) => o.value === String(fontWeight))?.label ?? '400 (Regular)')
                    : '선택안함'}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {showNullOption && <SelectItem value={NULL_VALUE}>선택안함</SelectItem>}
                {FONT_WEIGHT_OPTIONS.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* fontSize | lineGap */}
          <div className="grid grid-cols-2 gap-4">
            <div className="flex items-center gap-2">
              <FormatSize fontSize="small" className="shrink-0 text-muted-foreground" />
              <UnitInput
                disabled={textStyleDisabled}
                value={fontSize}
                onChange={nullableUnitChange((v) => handleFontSizeChange(v !== null ? Math.max(1, v) : null))}
                unit="mm"
                step={0.5}
                min={1}
                max={72}
                className="flex-1"
              />
            </div>
            <div className="flex items-center gap-2">
              <FormatLineSpacing fontSize="small" className="shrink-0 text-muted-foreground" />
              <UnitInput
                disabled={paragraphStyleDisabled}
                value={lineGap}
                onChange={nullableUnitChange((v) => handleLineGapChange(v !== null ? Math.max(50, Math.min(300, v)) : null))}
                unit="%"
                step={1}
                min={50}
                max={300}
                className="flex-1"
              />
            </div>
          </div>

          {/* letterSpacing | widthRatio */}
          <div className="grid grid-cols-2 gap-4">
            <div className="flex items-center gap-2">
              <TextIncrease fontSize="small" className="shrink-0 text-muted-foreground" />
              <UnitInput
                disabled={textStyleDisabled}
                value={letterSpacing}
                onChange={nullableUnitChange(handleLetterSpacingChange)}
                unit="%"
                step={1}
                className="flex-1"
              />
            </div>
            <div className="flex items-center gap-2">
              <WidthWide fontSize="small" className="shrink-0 text-muted-foreground" />
              <UnitInput
                disabled={textStyleDisabled}
                value={widthRatio}
                onChange={nullableUnitChange((v) => handleWidthRatioChange(v !== null ? Math.max(10, Math.min(200, v)) : null))}
                unit="%"
                step={1}
                min={10}
                max={200}
                className="flex-1"
              />
            </div>
          </div>

          {/* Separator */}
          <div className="border-t" />

          {/* fontStyle — 3-step toggle: null(gray) → normal(outline) → italic(default) → null(gray) */}
          {/* textAlign — 4 options, click selected to deselect to null */}
          {/* verticalAlign — 3 options, click selected to deselect to null */}
          <ButtonGroup className="border rounded-lg grid grid-cols-8">
            <Button
              className="py-4 border-0"
              type="button"
              onMouseDown={preventFocus}
              disabled={textStyleDisabled}
              variant={fontStyle === null ? 'secondary' : fontStyle === 'italic' ? 'default' : 'outline'}
              size="sm"
              onClick={() => {
                if (fontStyle === null) {
                  handleFontStyleChange('normal');
                } else if (fontStyle === 'normal') {
                  handleFontStyleChange('italic');
                } else {
                  handleFontStyleChange(null);
                }
              }}
              aria-label={fontStyle === null ? '이탤릭 (선택안함)' : fontStyle === 'normal' ? '보통' : '이탤릭'}
            >
              <FormatItalic fontSize="small" />
            </Button>
            {TEXT_ALIGN_OPTIONS.map((opt) => (
              <Button
                key={opt.value}
                className="py-4 border-0"
                type="button"
                onMouseDown={preventFocus}
                disabled={paragraphStyleDisabled}
                variant={textAlign === null ? 'secondary' : textAlign === opt.value ? 'default' : 'outline'}
                size="sm"
                onClick={() => handleTextAlignChange(textAlign === opt.value ? null : opt.value)}
                aria-label={opt.value}
              >
                {opt.icon}
              </Button>
            ))}
            {VERTICAL_ALIGN_OPTIONS.map((opt) => (
              <Button
                key={opt.value}
                className="py-4 border-0"
                type="button"
                onMouseDown={preventFocus}
                disabled={paragraphStyleDisabled}
                variant={verticalAlign === null ? 'secondary' : verticalAlign === opt.value ? 'default' : 'outline'}
                size="sm"
                onClick={() => handleVerticalAlignChange(verticalAlign === opt.value ? null : opt.value)}
                aria-label={opt.value}
              >
                {opt.icon}
              </Button>
            ))}
          </ButtonGroup>

          {/* color */}
          <div className="flex items-center gap-2">
            <Palette fontSize="small" className="shrink-0 text-muted-foreground" />
            <Select
              disabled={textStyleDisabled}
              value={color ?? NULL_VALUE}
              onValueChange={(value) => handleColorChange(value === NULL_VALUE ? null : (value ?? null))}
            >
              <SelectTrigger className="flex-1" onMouseDown={preventFocus}>
                <SelectValue>
                  {color ?? '선택안함'}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {showNullOption && <SelectItem value={NULL_VALUE}>선택안함</SelectItem>}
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

          {/* Separator */}
          <div className="border-t" />

          {/* spaceRatio */}
          <div className="flex items-center gap-2">
            <SpaceBar fontSize="small" className="shrink-0 text-muted-foreground" />
            <UnitInput
              disabled={textStyleDisabled}
              value={spaceRatio}
              onChange={nullableUnitChange((v) => handleSpaceRatioChange(v !== null ? Math.max(5, Math.min(100, v)) : null))}
              unit="%"
              step={1}
              min={5}
              max={100}
              className="flex-1"
            />
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}