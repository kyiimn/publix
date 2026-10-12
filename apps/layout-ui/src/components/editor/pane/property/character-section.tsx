import * as React from 'react';
import {
  Button,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  UnitInput,
  IconCombo,
  cmykToHex,
  StyleToggleButton,
  type StyleToggleColorOption,
} from '@publix/ui';
import { useUnits } from '@/contexts/unit-context';
import { getShortcutMetricSteps } from '@/lib/units';
import { type TextStyle, type ParagraphStyle } from 'layout-element/react';
import { FormatItalic, FormatSize, FormatBold, SpaceBar, WidthWide, Title } from '@mui/icons-material';
import { FONT_WEIGHT_OPTIONS } from '../../text-style';
import { type ToolbarColorOption, type ToolbarFontOption, getColorHex } from '@/components/editor/toolbar/shared';
import type { ToolbarStylePresetOption } from '@/components/editor/editor-toolbar';
import { LetterSpacingIcon } from '@/icons';
import { Strikethrough, TypeOutline, Underline } from 'lucide-react';

const NULL_VALUE = '__null__';

function buildPartialTextStyle(field: keyof TextStyle, value: number | string | boolean | null | undefined): Partial<TextStyle> {
  const partial: Partial<TextStyle> = {};
  (partial as Record<string, number | string | boolean | undefined>)[field] = value ?? undefined;
  return partial;
}

function nullableUnitChange(handler: (value: number | null) => void): React.ChangeEventHandler<HTMLInputElement> {
  return (e) => {
    const raw = e.target.value;
    if (raw === '' || raw === undefined || raw === null) handler(null);
    else handler(Number(raw));
  };
}

function preventFocus(e: React.MouseEvent): void {
  e.preventDefault();
  e.stopPropagation();
}

type CharacterSectionProps = {
  textStyle: Partial<TextStyle> | undefined;
  onTextStyleChange: (style: Partial<TextStyle>) => void;
  onParagraphStyleChange: (style: Partial<ParagraphStyle>) => void;
  textFrameFrameCount: number;
  selectionKey: string;
  fontOptions: ToolbarFontOption[];
  colorOptions: ToolbarColorOption[];
  stylePresetOptions: ToolbarStylePresetOption[];
  onSelectClose?: () => void;
};

export function CharacterSection({
  textStyle: textStyleProp,
  onTextStyleChange,
  onParagraphStyleChange,
  textFrameFrameCount,
  selectionKey,
  fontOptions,
  colorOptions,
  stylePresetOptions,
  onSelectClose,
}: CharacterSectionProps): React.ReactElement {
  const unitContext = useUnits();
  const textStyleDisabled = textStyleProp === undefined;
  const showNullOption = textFrameFrameCount !== 1;

  const styleToggleColors: readonly StyleToggleColorOption[] = React.useMemo(
    () => colorOptions.map((c) => ({ value: c.name, label: c.name, swatch: cmykToHex(c.cyan, c.magenta, c.yellow, c.black) })),
    [colorOptions],
  );

  const shortcutSteps = getShortcutMetricSteps(unitContext.units);
  const fontSizeUiStep = unitContext.fontSizeToUi(shortcutSteps.fontSize);
  const letterSpacingUiStep = unitContext.letterSpacingToUi(shortcutSteps.letterSpacing);

  const matchedPreset = React.useMemo(
    () => stylePresetOptions.find((p) => {
      const keys = (Object.keys(p.textStyle) as (keyof TextStyle)[]).filter((k) => p.textStyle[k] !== undefined);
      return keys.every((k) => {
        const expected = p.textStyle[k];
        const actual = textStyleProp?.[k];
        if (typeof expected === 'number' && typeof actual === 'number') return Math.abs(expected - actual) < 1e-6;
        return actual === expected;
      });
    }),
    [stylePresetOptions, textStyleProp],
  );

  const [fontSize, setFontSize] = React.useState<number | null>(() => textStyleProp?.fontSize != null ? unitContext.fontSizeToUi(textStyleProp.fontSize) : null);
  const [letterSpacing, setLetterSpacing] = React.useState<number | null>(() => textStyleProp?.letterSpacing != null ? unitContext.letterSpacingToUi(textStyleProp.letterSpacing) : null);
  const [widthRatio, setWidthRatio] = React.useState<number | null>(() => textStyleProp?.widthRatio != null ? textStyleProp.widthRatio * 100 : null);
  const [spaceRatio, setSpaceRatio] = React.useState<number | null>(() => textStyleProp?.spaceRatio != null ? textStyleProp.spaceRatio * 100 : null);

  const prevKeyRef = React.useRef(selectionKey);
  React.useEffect(() => {
    if (prevKeyRef.current === selectionKey) return;
    prevKeyRef.current = selectionKey;
    setFontSize(textStyleProp?.fontSize != null ? unitContext.fontSizeToUi(textStyleProp.fontSize) : null);
    setLetterSpacing(textStyleProp?.letterSpacing != null ? unitContext.letterSpacingToUi(textStyleProp.letterSpacing) : null);
    setWidthRatio(textStyleProp?.widthRatio != null ? textStyleProp.widthRatio * 100 : null);
    setSpaceRatio(textStyleProp?.spaceRatio != null ? textStyleProp.spaceRatio * 100 : null);
  }, [selectionKey, textStyleProp, unitContext]);

  const handleTextStyleChange = React.useCallback(
    (field: keyof TextStyle, value: number | string | boolean | null | undefined): void => {
      onTextStyleChange(buildPartialTextStyle(field, value));
    },
    [onTextStyleChange],
  );

  const handleSelectOpenChange = React.useCallback((open: boolean): void => {
    if (!open) onSelectClose?.();
  }, [onSelectClose]);

  return (
    <div className="flex flex-col gap-2">
      {stylePresetOptions.length > 0 && (
        <Select
          disabled={textStyleDisabled}
          value={matchedPreset?.uid ?? ''}
          onOpenChange={handleSelectOpenChange}
          onValueChange={(value) => {
            const preset = stylePresetOptions.find((p) => p.uid === value);
            if (preset === undefined) return;
            onTextStyleChange(preset.textStyle);
            onParagraphStyleChange(preset.paragraphStyle);
          }}
        >
          <SelectTrigger className="max-h-7 text-xs" onMouseDown={preventFocus}>
            <SelectValue>{matchedPreset?.name ?? '스타일'}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {stylePresetOptions.map((preset) => (
              <SelectItem key={preset.uid} value={preset.uid}>{preset.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}

      <div className="grid grid-cols-2 gap-4">
        <div className="flex items-center gap-1">
          <Title fontSize="small" className="shrink-0 text-muted-foreground" />
          <Select
            disabled={textStyleDisabled}
            value={textStyleProp?.fontFamily ?? NULL_VALUE}
            onOpenChange={handleSelectOpenChange}
            onValueChange={(value) => handleTextStyleChange('fontFamily', value === NULL_VALUE ? null : (value ?? null))}
          >
            <SelectTrigger className="max-h-7 flex-1 text-xs" onMouseDown={preventFocus}>
              <SelectValue>{textStyleProp?.fontFamily ?? '선택안함'}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {showNullOption && <SelectItem value={NULL_VALUE}>선택안함</SelectItem>}
              {fontOptions.map((opt) => <SelectItem key={opt.name} value={opt.name}>{opt.name}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div className="flex items-center gap-1">
          <FormatSize fontSize="small" className="shrink-0 text-muted-foreground" />
          <UnitInput
            disabled={textStyleDisabled}
            value={fontSize}
            onChange={nullableUnitChange((v) => {
              setFontSize(v);
              handleTextStyleChange('fontSize', v !== null ? Math.max(1, unitContext.fontSizeToStyle(v)) : null);
            })}
            unit={unitContext.labels.fontSize}
            step={fontSizeUiStep}
            min={1}
            max={72}
            maxDecimalDigits={2}
            showStepButtons2
            variant="compact"
            className="flex-1"
          />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-4">
        <div className="flex items-center gap-1">
          <FormatBold fontSize="small" className="shrink-0 text-muted-foreground" />
          <Select
            disabled={textStyleDisabled}
            value={textStyleProp?.fontWeight !== undefined ? String(textStyleProp.fontWeight) : NULL_VALUE}
            onOpenChange={handleSelectOpenChange}
            onValueChange={(value) => handleTextStyleChange('fontWeight', value === NULL_VALUE ? null : Number(value))}
          >
            <SelectTrigger className="max-h-7 text-xs" onMouseDown={preventFocus}>
              <SelectValue>
                {textStyleProp?.fontWeight !== undefined
                  ? (FONT_WEIGHT_OPTIONS.find((o) => o.value === String(textStyleProp.fontWeight))?.value ?? '400')
                  : '굵기'}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {showNullOption && <SelectItem value={NULL_VALUE}>선택안함</SelectItem>}
              {FONT_WEIGHT_OPTIONS.map((option) => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div className="flex items-center gap-1">
          <LetterSpacingIcon size={20} className="shrink-0 text-muted-foreground" />
          <UnitInput
            disabled={textStyleDisabled}
            value={letterSpacing}
            onChange={nullableUnitChange((v) => {
              setLetterSpacing(v);
              handleTextStyleChange('letterSpacing', v !== null ? unitContext.letterSpacingToStyle(v) : null);
            })}
            unit={unitContext.labels.letterSpacing}
            step={letterSpacingUiStep}
            maxDecimalDigits={2}
            showStepButtons2
            variant="compact"
            className="flex-1"
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1">
        <Button
          type="button"
          variant={textStyleProp?.fontStyle === undefined ? 'secondary' : textStyleProp.fontStyle === 'italic' ? 'default' : 'outline'}
          size="icon"
          className="size-7"
          disabled={textStyleDisabled}
          onMouseDown={preventFocus}
          onClick={() => {
            if (textStyleProp?.fontStyle === undefined) handleTextStyleChange('fontStyle', 'normal');
            else if (textStyleProp.fontStyle === 'normal') handleTextStyleChange('fontStyle', 'italic');
            else handleTextStyleChange('fontStyle', null);
          }}
          aria-label="기울임"
        >
          <FormatItalic fontSize="small" />
        </Button>
        <StyleToggleButton
          className="size-7"
          icon={<Underline className="size-4" />}
          label="밑줄"
          tooltip
          active={textStyleProp?.underline}
          disabled={textStyleDisabled}
          colorValue={textStyleProp?.underlineColor}
          colorOptions={styleToggleColors}
          onToggle={() => {
            if (textStyleProp?.underline === undefined) handleTextStyleChange('underline', false);
            else if (!textStyleProp.underline) handleTextStyleChange('underline', true);
            else handleTextStyleChange('underline', null);
          }}
          onColorChange={(v) => handleTextStyleChange('underlineColor', v)}
        />
        <StyleToggleButton
          className="size-7"
          icon={<Strikethrough className="size-4" />}
          label="취소선"
          tooltip
          active={textStyleProp?.breakline}
          disabled={textStyleDisabled}
          colorValue={textStyleProp?.breaklineColor}
          colorOptions={styleToggleColors}
          onToggle={() => {
            if (textStyleProp?.breakline === undefined) handleTextStyleChange('breakline', false);
            else if (!textStyleProp.breakline) handleTextStyleChange('breakline', true);
            else handleTextStyleChange('breakline', null);
          }}
          onColorChange={(v) => handleTextStyleChange('breaklineColor', v)}
        />
        <StyleToggleButton
          className="size-7"
          icon={<TypeOutline className="size-4" />}
          label="외곽선"
          tooltip
          active={textStyleProp?.outline !== undefined ? textStyleProp.outline > 0 : undefined}
          disabled={textStyleDisabled}
          colorValue={textStyleProp?.outlineColor}
          colorOptions={styleToggleColors}
          onToggle={() => {
            const current = textStyleProp?.outline;
            if (current === undefined) handleTextStyleChange('outline', 0);
            else if (current === 0) handleTextStyleChange('outline', 0.02);
            else handleTextStyleChange('outline', null);
          }}
          onColorChange={(v) => handleTextStyleChange('outlineColor', v)}
        />
        <IconCombo<string>
          value={textStyleProp?.color ?? null}
          onValueChange={(v) => handleTextStyleChange('color', v ?? null)}
          options={colorOptions.map((c) => ({ value: c.name, label: c.name }))}
          nullable={showNullOption}
          nullLabel="없음"
          disabled={textStyleDisabled}
          renderTrigger={() => (
            <span className="inline-block size-5 border border-border" style={{ backgroundColor: getColorHex(colorOptions, textStyleProp?.color ?? null) }} />
          )}
          renderNullTrigger={() => <span className="inline-block size-5 border border-border border-dashed" />}
          renderOption={(opt) => {
            const co = colorOptions.find((c) => c.name === opt.value);
            return (
              <span className="flex items-center gap-1.5">
                <span className="inline-block size-5 border border-border" style={{ backgroundColor: co ? cmykToHex(co.cyan, co.magenta, co.yellow, co.black) : 'transparent' }} />
                <span className="text-xs">{opt.label}</span>
              </span>
            );
          }}
          columns={1}
        />
      </div>

      <div className="grid grid-cols-2 gap-4">
        <div className="flex items-center gap-1">
          <WidthWide fontSize="small" className="shrink-0 text-muted-foreground" />
          <UnitInput
            disabled={textStyleDisabled}
            value={widthRatio}
            onChange={nullableUnitChange((v) => {
              setWidthRatio(v !== null ? Math.max(10, Math.min(200, v)) : null);
              handleTextStyleChange('widthRatio', v !== null ? Math.max(10, Math.min(200, v)) / 100 : null);
            })}
            unit="%"
            step={1}
            min={10}
            max={200}
            showStepButtons2
            variant="compact"
            className="flex-1"
          />
        </div>
        <div className="flex items-center gap-1">
          <SpaceBar fontSize="small" className="shrink-0 text-muted-foreground" />
          <UnitInput
            disabled={textStyleDisabled}
            value={spaceRatio}
            onChange={nullableUnitChange((v) => {
              setSpaceRatio(v !== null ? Math.max(5, Math.min(100, v)) : null);
              handleTextStyleChange('spaceRatio', v !== null ? Math.max(5, Math.min(100, v)) / 100 : null);
            })}
            unit="%"
            step={1}
            min={5}
            max={100}
            showStepButtons2
            variant="compact"
            className="flex-1"
          />
        </div>
      </div>
    </div>
  );
}
