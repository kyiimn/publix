import * as React from 'react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { ButtonGroup } from '@/components/ui/button-group';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { Separator } from '@/components/ui/separator';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { UnitInput } from '@/components/ui/unit-input';
import { IconCombo } from '@/components/ui/icon-combo';
import { cmykToHex } from '@/lib/cmyk-to-rgb';
import type { TextStyle, ParagraphStyle, TextAlign, VerticalAlign } from 'layout-element/react';
import {
  FormatAlignCenter,
  FormatAlignJustify,
  FormatAlignLeft,
  FormatAlignRight,
  FormatIndentIncrease,
  FormatItalic,
  FormatLineSpacing,
  FormatSize,
  Palette,
  SpaceBar,
  Title,
  VerticalAlignBottom,
  VerticalAlignCenter,
  VerticalAlignTop,
  WidthWide,
} from '@mui/icons-material';
import { FONT_WEIGHT_OPTIONS } from '../text-style';
import { type ToolbarColorOption, type ToolbarFontOption, getColorHex } from '@/components/editor/toolbar/shared';
import { LetterSpacingIcon } from '@/icons';
import { BoldIcon } from 'lucide-react';

const NULL_VALUE = '__null__';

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

type PartialTextStyle = Partial<TextStyle>;
type PartialParagraphStyle = Partial<ParagraphStyle>;

type TextTypingState = {
  fontSize: number | null;
  letterSpacing: number | null;
  widthRatio: number | null;
  spaceRatio: number | null;
  indent: number | null;
};

type ParagraphTypingState = {
  lineGap: number | null;
};

const extractTextTypingState = (prop: PartialTextStyle | undefined): TextTypingState => ({
  fontSize: prop?.fontSize ?? null,
  letterSpacing: prop?.letterSpacing != null ? prop.letterSpacing * 100 : null,
  widthRatio: prop?.widthRatio != null ? prop.widthRatio * 100 : null,
  spaceRatio: prop?.spaceRatio != null ? prop.spaceRatio * 100 : null,
  indent: prop?.indent != null ? prop.indent * 100 : null,
});

const extractParagraphTypingState = (prop: PartialParagraphStyle | undefined): ParagraphTypingState => ({
  lineGap: prop?.lineGap != null ? prop.lineGap * 100 : null,
});

const setTextTypingField = (
  prev: TextTypingState,
  field: keyof TextTypingState,
  value: number | null,
): TextTypingState => ({
  ...prev,
  [field]: value,
});

const setParagraphTypingField = (
  prev: ParagraphTypingState,
  field: keyof ParagraphTypingState,
  value: number | null,
): ParagraphTypingState => ({
  ...prev,
  [field]: value,
});

function buildPartialTextStyle(field: keyof TextStyle, value: number | string | null): PartialTextStyle {
  const partial: PartialTextStyle = {};
  (partial as Record<string, number | string | undefined>)[field] = value === null ? undefined : value;
  return partial;
}

function buildPartialParagraphStyle(
  field: keyof ParagraphStyle,
  value: number | string | null,
): PartialParagraphStyle {
  const partial: PartialParagraphStyle = {};
  (partial as Record<string, number | string | undefined>)[field] = value === null ? undefined : value;
  return partial;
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

function preventFocus(e: React.MouseEvent): void {
  e.preventDefault();
  e.stopPropagation();
}

type TextStyleToolbarGroupProps = {
  textStyle: PartialTextStyle | undefined;
  onTextStyleChange: (style: PartialTextStyle) => void;
  paragraphStyle: PartialParagraphStyle | undefined;
  onParagraphStyleChange: (style: PartialParagraphStyle) => void;
  /** 선택된 paragraph 박스 수. 1이면 "선택안함" 옵션 숨김. */
  paragraphBoxCount: number;
  selectionKey: string;
  /** 공유 글꼴 옵션 (EditorToolbar에서 로드). */
  fontOptions: ToolbarFontOption[];
  /** 공유 색상 옵션 (EditorToolbar에서 로드). */
  colorOptions: ToolbarColorOption[];
};

const TextStyleToolbarGroupImpl = ({
  textStyle: textStyleProp,
  onTextStyleChange,
  paragraphStyle: paragraphStyleProp,
  onParagraphStyleChange,
  paragraphBoxCount,
  selectionKey,
  fontOptions,
  colorOptions,
}: TextStyleToolbarGroupProps): React.ReactElement => {
  const textStyleDisabled = textStyleProp === undefined;
  const paragraphStyleDisabled = paragraphStyleProp === undefined;
  const showNullOption = paragraphBoxCount !== 1;

  const [textTypingState, setTextTypingState] = React.useState<TextTypingState>(() =>
    extractTextTypingState(textStyleProp),
  );
  const [paragraphTypingState, setParagraphTypingState] = React.useState<ParagraphTypingState>(() =>
    extractParagraphTypingState(paragraphStyleProp),
  );

  const prevKeyRef = React.useRef(selectionKey);
  const prevTextStyleRef = React.useRef(textStyleProp);
  const prevParagraphStyleRef = React.useRef(paragraphStyleProp);

  React.useEffect(() => {
    const keyChanged = prevKeyRef.current !== selectionKey;
    const textStyleChanged = prevTextStyleRef.current !== textStyleProp;
    const paragraphStyleChanged = prevParagraphStyleRef.current !== paragraphStyleProp;
    if (!keyChanged && !textStyleChanged && !paragraphStyleChanged) return;

    prevKeyRef.current = selectionKey;
    prevTextStyleRef.current = textStyleProp;
    prevParagraphStyleRef.current = paragraphStyleProp;
    setTextTypingState(extractTextTypingState(textStyleProp));
    setParagraphTypingState(extractParagraphTypingState(paragraphStyleProp));
  }, [selectionKey, textStyleProp, paragraphStyleProp]);

  const handleTextStyleChange = React.useCallback(
    (field: keyof TextStyle, value: number | string | null): void => {
      onTextStyleChange(buildPartialTextStyle(field, value));
    },
    [onTextStyleChange],
  );

  const handleParagraphStyleChange = React.useCallback(
    (field: keyof ParagraphStyle, value: number | string | null): void => {
      onParagraphStyleChange(buildPartialParagraphStyle(field, value));
    },
    [onParagraphStyleChange],
  );

  return (
    <div className="flex flex-nowrap items-center gap-2" role="group" aria-label="텍스트 스타일">
      <label className="text-sm pl-1">스타일</label>
      {/* 글꼴 */}
      <Select
        disabled={textStyleDisabled}
        value={textStyleProp?.fontFamily ?? NULL_VALUE}
        onValueChange={(value) => handleTextStyleChange('fontFamily', value === NULL_VALUE ? null : (value ?? null))}
      >
        <SelectTrigger className="w-32 h-7 text-xs" onMouseDown={preventFocus}>
          <SelectValue>{textStyleProp?.fontFamily ?? '글꼴'}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          {showNullOption && <SelectItem value={NULL_VALUE}>선택안함</SelectItem>}
          {fontOptions.map((opt) => (
            <SelectItem key={opt.name} value={opt.name}>{opt.name}</SelectItem>
          ))}
        </SelectContent>
      </Select>

      {/* 크기 */}
      <Tooltip>
        <TooltipTrigger
          render={(props) => (
            <div {...props} className="flex items-center gap-0.5">
              <FormatSize fontSize="small" className="shrink-0 text-muted-foreground" />
              <UnitInput
                disabled={textStyleDisabled}
                value={textTypingState.fontSize}
                onChange={nullableUnitChange((v) => {
                  setTextTypingState((prev) => setTextTypingField(prev, 'fontSize', v !== null ? Math.max(1, v) : null));
                  handleTextStyleChange('fontSize', v !== null ? Math.max(1, v) : null);
                })}
                unit="mm"
                step={0.1}
                min={1}
                max={72}
                showStepButtons2
                variant="compact"
                className="w-24"
              />
            </div>
          )}
        />
        <TooltipContent>크기</TooltipContent>
      </Tooltip>

      <Separator orientation="vertical" />

      {/* 굵기 */}
      <Tooltip>
        <TooltipTrigger
          render={(props) => (
            <div {...props} className="flex items-center gap-0.5">
              <BoldIcon className="size-4 shrink-0 text-muted-foreground" />
              <Select
                disabled={textStyleDisabled}
                value={textStyleProp?.fontWeight !== undefined ? String(textStyleProp.fontWeight) : NULL_VALUE}
                onValueChange={(value) => handleTextStyleChange('fontWeight', value === NULL_VALUE ? null : Number(value))}
              >
                <SelectTrigger className="w-20 h-7 text-xs" onMouseDown={preventFocus}>
                  <SelectValue>
                    {textStyleProp?.fontWeight !== undefined
                      ? (FONT_WEIGHT_OPTIONS.find((o) => o.value === String(textStyleProp.fontWeight))?.value ?? '400')
                      : '굵기'}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {showNullOption && <SelectItem value={NULL_VALUE}>선택안함</SelectItem>}
                  {FONT_WEIGHT_OPTIONS.map((option) => (
                    <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
        />
        <TooltipContent>굵기</TooltipContent>
      </Tooltip>

      {/* 기울임 */}
      <ButtonGroup>
        <Tooltip>
          <TooltipTrigger
            render={(props) => (
              <Button
                {...props}
                type="button"
                variant={textStyleProp?.fontStyle === undefined ? 'secondary' : textStyleProp.fontStyle === 'italic' ? 'default' : 'outline'}
                size="icon"
                className="size-7"
                disabled={textStyleDisabled}
                onMouseDown={preventFocus}
                onClick={() => {
                  if (textStyleProp?.fontStyle === undefined) {
                    handleTextStyleChange('fontStyle', 'normal');
                  } else if (textStyleProp.fontStyle === 'normal') {
                    handleTextStyleChange('fontStyle', 'italic');
                  } else {
                    handleTextStyleChange('fontStyle', null);
                  }
                }}
                aria-label={textStyleProp?.fontStyle === undefined ? '기울임 (선택안함)' : textStyleProp.fontStyle === 'normal' ? '보통' : '기울임'}
              >
                <FormatItalic fontSize="small" />
              </Button>
            )}
          />
          <TooltipContent>기울임</TooltipContent>
        </Tooltip>
      </ButtonGroup>

      {/* 가로정렬 */}
      <ButtonGroup>
        {TEXT_ALIGN_OPTIONS.map((opt) => (
          <Tooltip key={opt.value}>
            <TooltipTrigger
              render={(props) => (
                <Button
                  {...props}
                  type="button"
                  variant={paragraphStyleProp?.textAlign === undefined ? 'secondary' : paragraphStyleProp.textAlign === opt.value ? 'default' : 'outline'}
                  size="icon"
                  className="size-7"
                  disabled={paragraphStyleDisabled}
                  onMouseDown={preventFocus}
                  onClick={() => handleParagraphStyleChange('textAlign', paragraphStyleProp?.textAlign === opt.value ? null : opt.value)}
                  aria-label={opt.value}
                >
                  {opt.icon}
                </Button>
              )}
            />
            <TooltipContent>가로정렬: {opt.value}</TooltipContent>
          </Tooltip>
        ))}
      </ButtonGroup>

      {/* 상하정렬 */}
      <ButtonGroup>
        {VERTICAL_ALIGN_OPTIONS.map((opt) => (
          <Tooltip key={opt.value}>
            <TooltipTrigger
              render={(props) => (
                <Button
                  {...props}
                  type="button"
                  variant={paragraphStyleProp?.verticalAlign === undefined ? 'secondary' : paragraphStyleProp.verticalAlign === opt.value ? 'default' : 'outline'}
                  size="icon"
                  className="size-7"
                  disabled={paragraphStyleDisabled}
                  onMouseDown={preventFocus}
                  onClick={() => handleParagraphStyleChange('verticalAlign', paragraphStyleProp?.verticalAlign === opt.value ? null : opt.value)}
                  aria-label={opt.value}
                >
                  {opt.icon}
                </Button>
              )}
            />
            <TooltipContent>상하정렬: {opt.value}</TooltipContent>
          </Tooltip>
        ))}
      </ButtonGroup>

      <Separator orientation="vertical" />

      {/* 글자색 */}
      <Tooltip>
        <TooltipTrigger
          render={(props) => (
            <IconCombo<string>
              {...props}
              value={textStyleProp?.color ?? null}
              onValueChange={(v) => handleTextStyleChange('color', v ?? null)}
              options={colorOptions.map((c) => ({ value: c.name, label: c.name }))}
              nullable={showNullOption}
              nullLabel="없음"
              disabled={textStyleDisabled}
              className="overflow-hidden"
              renderTrigger={() => (
                <span
                  className="inline-block size-5 rounded-sm border border-border"
                  style={{ backgroundColor: getColorHex(colorOptions, textStyleProp?.color ?? null) }}
                />
              )}
              renderNullTrigger={() => (
                <span className="inline-block size-5 rounded-sm border border-border border-dashed" />
              )}
              renderOption={(opt) => {
                const co = colorOptions.find((c) => c.name === opt.value);
                return (
                  <span className="flex items-center gap-1.5">
                    <span
                      className="inline-block size-5 rounded-sm border border-border"
                      style={{ backgroundColor: co ? cmykToHex(co.cyan, co.magenta, co.yellow, co.black) : 'transparent' }}
                    />
                    <span className="text-xs">{opt.label}</span>
                  </span>
                );
              }}
              columns={1}
            />
          )}
        />
        <TooltipContent>글자색</TooltipContent>
      </Tooltip>

      <Separator orientation="vertical" />

      {/* 행간 */}
      <Tooltip>
        <TooltipTrigger
          render={(props) => (
            <div {...props} className="flex items-center gap-0.5">
              <FormatLineSpacing fontSize="small" className="shrink-0 text-muted-foreground" />
              <UnitInput
                disabled={paragraphStyleDisabled}
                value={paragraphTypingState.lineGap}
                onChange={nullableUnitChange((v) => {
                  setParagraphTypingState((prev) => setParagraphTypingField(prev, 'lineGap', v));
                  handleParagraphStyleChange('lineGap', v !== null ? Math.max(50, Math.min(300, v)) / 100 : null);
                })}
                unit="%"
                step={1}
                min={50}
                max={300}
                showStepButtons2
                variant="compact"
                className="w-20"
              />
            </div>
          )}
        />
        <TooltipContent>행간</TooltipContent>
      </Tooltip>

      {/* 자간 */}
      <Tooltip>
        <TooltipTrigger
          render={(props) => (
            <div {...props} className="flex items-center gap-0.5">
              <LetterSpacingIcon size={20} className="shrink-0 text-muted-foreground" />
              <UnitInput
                disabled={textStyleDisabled}
                value={textTypingState.letterSpacing}
                onChange={nullableUnitChange((v) => {
                  setTextTypingState((prev) => setTextTypingField(prev, 'letterSpacing', v));
                  handleTextStyleChange('letterSpacing', v !== null ? v / 100 : null);
                })}
                unit="%"
                step={1}
                showStepButtons2
                variant="compact"
                className="w-20"
              />
            </div>
          )}
        />
        <TooltipContent>자간</TooltipContent>
      </Tooltip>

      {/* 장평 */}
      <Tooltip>
        <TooltipTrigger
          render={(props) => (
            <div {...props} className="flex items-center gap-0.5">
              <WidthWide fontSize="small" className="shrink-0 text-muted-foreground" />
              <UnitInput
                disabled={textStyleDisabled}
                value={textTypingState.widthRatio}
                onChange={nullableUnitChange((v) => {
                  setTextTypingState((prev) => setTextTypingField(prev, 'widthRatio', v !== null ? Math.max(10, Math.min(200, v)) : null));
                  handleTextStyleChange('widthRatio', v !== null ? Math.max(10, Math.min(200, v)) / 100 : null);
                })}
                unit="%"
                step={1}
                min={10}
                max={200}
                showStepButtons2
                variant="compact"
                className="w-20"
              />
            </div>
          )}
        />
        <TooltipContent>장평</TooltipContent>
      </Tooltip>



      <Separator orientation="vertical" />

      {/* 들여쓰기 */}
      <Tooltip>
        <TooltipTrigger
          render={(props) => (
            <div {...props} className="flex items-center gap-0.5">
              <FormatIndentIncrease fontSize="small" className="shrink-0 text-muted-foreground" />
              <UnitInput
                disabled={textStyleDisabled}
                value={textTypingState.indent}
                onChange={nullableUnitChange((v) => {
                  setTextTypingState((prev) => setTextTypingField(prev, 'indent', v !== null ? Math.max(0, Math.min(100, v)) : null));
                  handleTextStyleChange('indent', v !== null ? Math.max(0, Math.min(100, v)) / 100 : null);
                })}
                unit="%"
                step={1}
                min={0}
                max={100}
                showStepButtons2
                variant="compact"
                className="w-20"
              />
            </div>
          )}
        />
        <TooltipContent>들여쓰기</TooltipContent>
      </Tooltip>

      {/* 스페이스 */}
      <Tooltip>
        <TooltipTrigger
          render={(props) => (
            <div {...props} className="flex items-center gap-0.5">
              <SpaceBar fontSize="small" className="shrink-0 text-muted-foreground" />
              <UnitInput
                disabled={textStyleDisabled}
                value={textTypingState.spaceRatio}
                onChange={nullableUnitChange((v) => {
                  setTextTypingState((prev) => setTextTypingField(prev, 'spaceRatio', v !== null ? Math.max(5, Math.min(100, v)) : null));
                  handleTextStyleChange('spaceRatio', v !== null ? Math.max(5, Math.min(100, v)) / 100 : null);
                })}
                unit="%"
                step={1}
                min={5}
                max={100}
                showStepButtons2
                variant="compact"
                className="w-20"
              />
            </div>
          )}
        />
        <TooltipContent>스페이스</TooltipContent>
      </Tooltip>
    </div>
  );
};

export const TextStyleToolbarGroup = React.memo(TextStyleToolbarGroupImpl);