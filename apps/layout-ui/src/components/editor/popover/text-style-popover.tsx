import * as React from 'react';
import { Popover, PopoverContent, PopoverHeader, PopoverTitle, PopoverTrigger } from '@/components/ui/popover';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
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

/**
 * `nullableUnitChange` — `UnitInput`의 `onChange`를 number|null 핸들러로 변환.
 * @param handler - 값 변환 후 호출될 콜백
 * @returns React.ChangeEventHandler<HTMLInputElement>
 * @example
 * nullableUnitChange((v) => onTextStyleChange(buildPartialTextStyle('fontSize', v)))
 */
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

/**
 * Popover 트리거/Select 트리거/Button 클릭 시 포커스를 이동시키지 않는다.
 * 툴바 버튼 클릭 후 LayoutDocument의 편집 상태를 해치지 않기 위해 사용한다.
 * @param e - React 마우스 이벤트
 * @returns {void}
 */
const preventFocus = (e: React.MouseEvent): void => {
  e.preventDefault();
  e.stopPropagation();
};

type PartialTextStyle = Partial<TextStyle>;
type PartialParagraphStyle = Partial<ParagraphStyle>;

/**
 * 단일 텍스트 스타일 필드 변경만 담은 객체를 생성한다.
 * UI에서 사용하는 퍼센트 단위(letterSpacing/widthRatio/spaceRatio ×100)는
 * 이 함수 호출 전에 이미 1/100로 환산되어 전달된다.
 * 값이 `null`이면 해당 필드를 `undefined`로 표기하여 부모가 "값 제거/무시"로 해석하게 한다.
 * @param field - 변경할 텍스트 스타일 필드명
 * @param value - 새 값. `null`이면 필드가 제거됨을 의미
 * @returns 단일 필드만 포함하는 부분 텍스트 스타일 객체
 * @example
 * buildPartialTextStyle('fontSize', 4.5) // { fontSize: 4.5 }
 * buildPartialTextStyle('color', null)    // { color: undefined }
 */
function buildPartialTextStyle(field: keyof TextStyle, value: number | string | null): PartialTextStyle {
  const partial: PartialTextStyle = {};
  (partial as Record<string, number | string | undefined>)[field] = value === null ? undefined : value;
  return partial;
}

/**
 * 단일 단락 스타일 필드 변경만 담은 객체를 생성한다.
 * UI에서 사용하는 퍼센트 단위(lineGap ×100)는 이 함수 호출 전에 이미 1/100로 환산되어 전달된다.
 * 값이 `null`이면 해당 필드를 `undefined`로 표기하여 부모가 "값 제거/무시"로 해석하게 한다.
 * @param field - 변경할 단락 스타일 필드명
 * @param value - 새 값. `null`이면 필드가 제거됨을 의미
 * @returns 단일 필드만 포함하는 부분 단락 스타일 객체
 * @example
 * buildPartialParagraphStyle('textAlign', 'center') // { textAlign: 'center' }
 * buildPartialParagraphStyle('lineGap', null)     // { lineGap: undefined }
 */
function buildPartialParagraphStyle(
  field: keyof ParagraphStyle,
  value: number | string | null,
): PartialParagraphStyle {
  const partial: PartialParagraphStyle = {};
  (partial as Record<string, number | string | undefined>)[field] = value === null ? undefined : value;
  return partial;
}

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
  /**
   * 선택 대상의 고유 키. 선택 대상이 바뀌거나 팝오버가 열릴 때
   * 숫자 입력 필드의 로컬 상태를 prop과 동기화하는 데 사용된다.
   */
  selectionKey: string;
  /** 트리거 버튼에 표시할 툴팁. */
  tooltip?: string;
};

/**
 * 글자/단락 스타일 편집 Popover.
 *
 * `\u003cSelect\u003e` 및 토글 버튼 필드는 `textStyle`/`paragraphStyle` prop에서 직접 읽어오고,
 * 숫자를 직접 타이핑하는 `UnitInput` 필드는 로컬 state를 사용한다. 선택 대상이 바뀌거나
 * 팝오버가 열릴 때만 로컬 state를 prop과 동기화하여, 부모의 재렌더링 중에 타이핑 값이
 * 덮어써지는 현상을 방지한다. 사용자가 값을 변경하면 변경된 필드만 상위 콜백으로 emit한다.
 *
 * letterSpacing, widthRatio, spaceRatio, lineGap은 UI에서 퍼센트(×100)로 표시되며,
 * emit 시 1/100로 환원한다.
 *
 * @param props - {@link TextStylePopoverProps}
 * @returns Popover trigger + content React 요소
 */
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

export function TextStylePopover({
  textStyle: textStyleProp,
  onTextStyleChange,
  paragraphStyle: paragraphStyleProp,
  onParagraphStyleChange,
  paragraphBoxCount,
  open,
  onOpenChange,
  selectionKey,
  tooltip,
}: TextStylePopoverProps): React.ReactElement {
  const textStyleDisabled = textStyleProp === undefined;
  const paragraphStyleDisabled = paragraphStyleProp === undefined;
  const showNullOption = paragraphBoxCount !== 1;

  const [fontOptions, setFontOptions] = React.useState<FontOption[]>([]);
  const [colorOptions, setColorOptions] = React.useState<ColorOption[]>([]);
  const [textTypingState, setTextTypingState] = React.useState<TextTypingState>(() =>
    extractTextTypingState(textStyleProp),
  );
  const [paragraphTypingState, setParagraphTypingState] = React.useState<ParagraphTypingState>(() =>
    extractParagraphTypingState(paragraphStyleProp),
  );
  const prevOpenRef = React.useRef(open);
  const prevKeyRef = React.useRef(selectionKey);

  React.useEffect(() => {
    const openChanged = prevOpenRef.current !== open;
    const keyChanged = prevKeyRef.current !== selectionKey;
    if (!openChanged && !keyChanged) return;
    prevOpenRef.current = open;
    prevKeyRef.current = selectionKey;
    setTextTypingState(extractTextTypingState(textStyleProp));
    setParagraphTypingState(extractParagraphTypingState(paragraphStyleProp));
  }, [open, selectionKey, textStyleProp, paragraphStyleProp]);


  // Popover가 열릴 때 폰트/컬러 옵션을 가져온다.
  React.useEffect(() => {
    if (!open) return;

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
  }, [open]);

  const isTextTypingField = (field: keyof TextStyle): field is keyof TextTypingState =>
    field === 'fontSize' || field === 'letterSpacing' || field === 'widthRatio' || field === 'spaceRatio' || field === 'indent';

  const isParagraphTypingField = (field: keyof ParagraphStyle): field is keyof ParagraphTypingState =>
    field === 'lineGap';

  /**
   * 사용자가 텍스트 스타일 필드를 변경했을 때 부모로 emit한다.
   * typingState 업데이트는 onChange 핸들러에서 직접 수행한다.
   * @param field - 변경된 필드명
   * @param value - 새 값
   * @returns {void}
   */
  const handleTextStyleChange = React.useCallback(
    (field: keyof TextStyle, value: number | string | null): void => {
      onTextStyleChange(buildPartialTextStyle(field, value));
    },
    [onTextStyleChange],
  );

  /**
   * 사용자가 단락 스타일 필드를 변경했을 때 부모로 emit한다.
   * typingState 업데이트는 onChange 핸들러에서 직접 수행한다.
   * @param field - 변경된 필드명
   * @param value - 새 값
   * @returns {void}
   */
  const handleParagraphStyleChange = React.useCallback(
    (field: keyof ParagraphStyle, value: number | string | null): void => {
      onParagraphStyleChange(buildPartialParagraphStyle(field, value));
    },
    [onParagraphStyleChange],
  );

  return (
    <Popover
      open={open}
      onOpenChange={(nextOpen, eventDetails): void => {
        if (!nextOpen && eventDetails.reason !== 'trigger-press') return;
        onOpenChange(nextOpen);
      }}
    >
      <Tooltip>
        <TooltipTrigger
          render={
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
          }
        />
        <TooltipContent>{tooltip ?? '글자 스타일'}</TooltipContent>
      </Tooltip>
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
              value={textStyleProp?.fontFamily ?? NULL_VALUE}
              onValueChange={(value) => handleTextStyleChange('fontFamily', value === NULL_VALUE ? null : (value ?? null))}
            >
              <SelectTrigger className="flex-1" onMouseDown={preventFocus}>
                <SelectValue>
                  {textStyleProp?.fontFamily ?? '선택안함'}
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
              value={textStyleProp?.fontWeight !== undefined ? String(textStyleProp.fontWeight) : NULL_VALUE}
              onValueChange={(value) => handleTextStyleChange('fontWeight', value === NULL_VALUE ? null : Number(value))}
            >
              <SelectTrigger className="flex-1" onMouseDown={preventFocus}>
                <SelectValue>
                  {textStyleProp?.fontWeight !== undefined
                    ? (FONT_WEIGHT_OPTIONS.find((o) => o.value === String(textStyleProp.fontWeight))?.label ?? '400 (Regular)')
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
                className="flex-1"
              />
            </div>
            <div className="flex items-center gap-2">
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
                value={textTypingState.letterSpacing}
                onChange={nullableUnitChange((v) => {
                  setTextTypingState((prev) => setTextTypingField(prev, 'letterSpacing', v));
                  handleTextStyleChange('letterSpacing', v !== null ? v / 100 : null);
                })}
                unit="%"
                step={1}
                showStepButtons2
                className="flex-1"
              />
            </div>
            <div className="flex items-center gap-2">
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
              variant={textStyleProp?.fontStyle === undefined ? 'secondary' : textStyleProp.fontStyle === 'italic' ? 'default' : 'outline'}
              size="sm"
              onClick={() => {
                if (textStyleProp?.fontStyle === undefined) {
                  handleTextStyleChange('fontStyle', 'normal');
                } else if (textStyleProp.fontStyle === 'normal') {
                  handleTextStyleChange('fontStyle', 'italic');
                } else {
                  handleTextStyleChange('fontStyle', null);
                }
              }}
              aria-label={textStyleProp?.fontStyle === undefined ? '이탤릭 (선택안함)' : textStyleProp.fontStyle === 'normal' ? '보통' : '이탤릭'}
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
                variant={paragraphStyleProp?.textAlign === undefined ? 'secondary' : paragraphStyleProp.textAlign === opt.value ? 'default' : 'outline'}
                size="sm"
                onClick={() => handleParagraphStyleChange('textAlign', paragraphStyleProp?.textAlign === opt.value ? null : opt.value)}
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
                variant={paragraphStyleProp?.verticalAlign === undefined ? 'secondary' : paragraphStyleProp.verticalAlign === opt.value ? 'default' : 'outline'}
                size="sm"
                onClick={() => handleParagraphStyleChange('verticalAlign', paragraphStyleProp?.verticalAlign === opt.value ? null : opt.value)}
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
              value={textStyleProp?.color ?? NULL_VALUE}
              onValueChange={(value) => handleTextStyleChange('color', value === NULL_VALUE ? null : (value ?? null))}
            >
              <SelectTrigger className="flex-1" onMouseDown={preventFocus}>
                <SelectValue>
                  {textStyleProp?.color ?? '선택안함'}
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

          {/* indent | spaceRatio */}
          <div className="grid grid-cols-2 gap-4">
            <div className="flex items-center gap-2">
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
                className="flex-1"
              />
            </div>
            <div className="flex items-center gap-2">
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
                className="flex-1"
              />
            </div>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}
