import * as React from 'react';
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
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { UnitInput } from '@/components/ui/unit-input';
import { ButtonGroup } from '@/components/ui/button-group';
import type { TextAlign, VerticalAlign } from 'layout-element/react';
import { cmykToHex } from '@/lib/cmyk-to-rgb';

export const FONT_WEIGHT_OPTIONS = [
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

export const TEXT_ALIGN_OPTIONS: { value: TextAlign; icon: React.ReactElement }[] = [
  { value: 'justify', icon: <FormatAlignJustify fontSize="small" /> },
  { value: 'left', icon: <FormatAlignLeft fontSize="small" /> },
  { value: 'center', icon: <FormatAlignCenter fontSize="small" /> },
  { value: 'right', icon: <FormatAlignRight fontSize="small" /> },
];

export const VERTICAL_ALIGN_OPTIONS: { value: VerticalAlign; icon: React.ReactElement }[] = [
  { value: 'top', icon: <VerticalAlignTop fontSize="small" /> },
  { value: 'center', icon: <VerticalAlignCenter fontSize="small" /> },
  { value: 'bottom', icon: <VerticalAlignBottom fontSize="small" /> },
];

export type FontOption = { name: string };
export type ColorOption = { name: string; cyan: number; magenta: number; yellow: number; black: number };

const INHERIT_VALUE = '__inherit__';

export type TextStyleFieldsProps = {
  fontFamily: string | null;
  onFontFamilyChange: (value: string | null) => void;
  fontWeight: number | null;
  onFontWeightChange: (value: number | null) => void;
  fontSize: number | null;
  onFontSizeChange: (value: number | null) => void;
  fontStyle: string | null;
  onFontStyleChange: (value: string | null) => void;
  color: string | null;
  onColorChange: (value: string | null) => void;
  letterSpacing: number | null;
  onLetterSpacingChange: (value: number | null) => void;
  widthRatio: number | null;
  onWidthRatioChange: (value: number | null) => void;
  spaceRatio: number | null;
  onSpaceRatioChange: (value: number | null) => void;
  lineGap: number | null;
  onLineGapChange: (value: number | null) => void;
  textAlign: TextAlign | null;
  onTextAlignChange: (value: TextAlign | null) => void;
  verticalAlign: VerticalAlign | null;
  onVerticalAlignChange: (value: VerticalAlign | null) => void;
  fontOptions?: readonly FontOption[];
  colorOptions?: readonly ColorOption[];
  showStepButtons?: boolean;
};

function nullableOnChange(handler: (value: number | null) => void): React.ChangeEventHandler<HTMLInputElement> {
  return (e) => {
    const raw = e.target.value;
    if (raw === '' || raw === undefined || raw === null) {
      handler(null);
    } else {
      handler(Number(raw));
    }
  };
}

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

export function TextStyleFields({
  fontFamily,
  onFontFamilyChange,
  fontWeight,
  onFontWeightChange,
  fontSize,
  onFontSizeChange,
  fontStyle,
  onFontStyleChange,
  color,
  onColorChange,
  letterSpacing,
  onLetterSpacingChange,
  widthRatio,
  onWidthRatioChange,
  spaceRatio,
  onSpaceRatioChange,
  lineGap,
  onLineGapChange,
  textAlign,
  onTextAlignChange,
  verticalAlign,
  onVerticalAlignChange,
  fontOptions = [],
  colorOptions = [],
  showStepButtons = true,
}: TextStyleFieldsProps): React.ReactElement {
  return (
    <div className="flex flex-col gap-3">
      {/* fontFamily */}
      <div className="flex items-center gap-2">
        <Title fontSize="small" className="shrink-0 text-muted-foreground" />
        <Select
          value={fontFamily ?? INHERIT_VALUE}
          onValueChange={(value) => onFontFamilyChange(value === INHERIT_VALUE ? null : (value ?? null))}
        >
          <SelectTrigger className="flex-1">
            <SelectValue placeholder="폰트 선택" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={INHERIT_VALUE}>상속</SelectItem>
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
          value={fontWeight !== null ? String(fontWeight) : INHERIT_VALUE}
          onValueChange={(value) => onFontWeightChange(value === INHERIT_VALUE ? null : Number(value))}
        >
          <SelectTrigger className="flex-1">
            <SelectValue>
              {fontWeight !== null
                ? (FONT_WEIGHT_OPTIONS.find((o) => o.value === String(fontWeight))?.label ?? '400 (Regular)')
                : '상속'}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={INHERIT_VALUE}>상속</SelectItem>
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
            value={fontSize}
            onChange={nullableUnitChange((v) => onFontSizeChange(v !== null ? Math.max(1, v) : null))}
            unit="mm"
            step={0.5}
            min={1}
            max={72}
            showStepButtons={showStepButtons}
            className="flex-1"
          />
        </div>
        <div className="flex items-center gap-2">
          <FormatLineSpacing fontSize="small" className="shrink-0 text-muted-foreground" />
          <UnitInput
            value={lineGap}
            onChange={nullableUnitChange((v) => onLineGapChange(v !== null ? Math.max(50, Math.min(300, v)) : null))}
            unit="%"
            step={1}
            min={50}
            max={300}
            showStepButtons={showStepButtons}
            className="flex-1"
          />
        </div>
      </div>

      {/* letterSpacing | widthRatio */}
      <div className="grid grid-cols-2 gap-4">
        <div className="flex items-center gap-2">
          <TextIncrease fontSize="small" className="shrink-0 text-muted-foreground" />
          <UnitInput
            value={letterSpacing}
            onChange={nullableUnitChange(onLetterSpacingChange)}
            unit="%"
            step={1}
            showStepButtons={showStepButtons}
            className="flex-1"
          />
        </div>
        <div className="flex items-center gap-2">
          <WidthWide fontSize="small" className="shrink-0 text-muted-foreground" />
          <UnitInput
            value={widthRatio}
            onChange={nullableUnitChange((v) => onWidthRatioChange(v !== null ? Math.max(10, Math.min(200, v)) : null))}
            unit="%"
            step={1}
            min={10}
            max={200}
            showStepButtons={showStepButtons}
            className="flex-1"
          />
        </div>
      </div>

      {/* Separator */}
      <div className="border-t" />

      {/* fontStyle | textAlign | verticalAlign — button group */}
      <ButtonGroup>
        <Button
          className="py-4"
          type="button"
          variant={fontStyle === null ? 'secondary' : fontStyle === 'italic' ? 'default' : 'outline'}
          size="sm"
          onClick={() => {
            if (fontStyle === null) {
              onFontStyleChange('italic');
            } else {
              onFontStyleChange(fontStyle === 'italic' ? null : 'italic');
            }
          }}
          aria-label={fontStyle === null ? '이탤릭 (상속)' : '이탤릭'}
        >
          <FormatItalic fontSize="small" />
        </Button>
        <Button
          className="py-4"
          type="button"
          variant={textAlign === null ? 'secondary' : undefined}
          size="sm"
          onClick={() => onTextAlignChange(null)}
          aria-label="정렬 상속"
        >
          <FormatAlignJustify fontSize="small" style={{ opacity: 0.4 }} />
        </Button>
        {TEXT_ALIGN_OPTIONS.map((opt) => (
          <Button
            key={opt.value}
            className="py-4"
            type="button"
            variant={textAlign === opt.value ? 'default' : 'outline'}
            size="sm"
            onClick={() => onTextAlignChange(opt.value)}
            aria-label={opt.value}
          >
            {opt.icon}
          </Button>
        ))}
        <Button
          className="py-4"
          type="button"
          variant={verticalAlign === null ? 'secondary' : undefined}
          size="sm"
          onClick={() => onVerticalAlignChange(null)}
          aria-label="수직정렬 상속"
        >
          <VerticalAlignTop fontSize="small" style={{ opacity: 0.4 }} />
        </Button>
        {VERTICAL_ALIGN_OPTIONS.map((opt) => (
          <Button
            key={opt.value}
            className="py-4"
            type="button"
            variant={verticalAlign === opt.value ? 'default' : 'outline'}
            size="sm"
            onClick={() => onVerticalAlignChange(opt.value)}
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
          value={color ?? INHERIT_VALUE}
          onValueChange={(value) => onColorChange(value === INHERIT_VALUE ? null : (value ?? null))}
        >
          <SelectTrigger className="flex-1">
            <SelectValue placeholder="색상 선택" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={INHERIT_VALUE}>상속</SelectItem>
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
          value={spaceRatio}
          onChange={nullableUnitChange((v) => onSpaceRatioChange(v !== null ? Math.max(5, Math.min(100, v)) : null))}
          unit="%"
          step={1}
          min={5}
          max={100}
          showStepButtons={showStepButtons}
          className="flex-1"
        />
      </div>
    </div>
  );
}