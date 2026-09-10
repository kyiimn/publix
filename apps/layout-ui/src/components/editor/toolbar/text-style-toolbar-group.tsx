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
import { Kbd, KbdGroup } from '@/components/ui/kbd';
import { cmykToHex } from '@/lib/cmyk-to-rgb';
import { useUnits } from '@/contexts/unit-context';
import { getShortcutMetricSteps } from '@/lib/units';
import { DEFAULT_FONT_SIZE } from 'layout-element/react';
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
import type { ToolbarStylePresetOption } from '@/components/editor/editor-toolbar';
import { LetterSpacingIcon } from '@/icons';
import { BoldIcon, Check, Strikethrough, TypeOutline, Underline } from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

const NULL_VALUE = '__null__';

/** 외곽선(outline) 토글 시 적용되는 두께 (em). 엔진 기본값 0(OFF)에서 켤 때의 값 */
const OUTLINE_TOGGLE_THICKNESS = 0.05;

/**
 * 선 스타일(underline/breakline/outline) 토글 버튼 + 우클릭 색상 선택 메뉴.
 *
 * 좌클릭: 토글 동작(ON↔OFF). 우클릭: 선 색상 선택 dropdown 메뉴 표시.
 * 색상 선택 시 해당 `*Color` 필드(underlineColor/breaklineColor/outlineColor)를 업데이트한다.
 *
 * @param icon - 버튼에 표시할 아이콘
 * @param label - 툴팁/aria-label 텍스트
 * @param active - 활성 상태 (true=켬, false=끔, undefined=선택안함)
 * @param disabled - 비활성화 여부
 * @param colorValue - 현재 선 색상 (''=상속(글자색 따름), undefined=미지정(상속 폴백), string=지정 색상명)
 * @param colorOptions - 선택 가능한 색상 목록
 * @param onToggle - 좌클릭 토글 콜백
 * @param onColorChange - 색상 변경 콜백 (''=상속, string=색상명)
 *
 * @example
 * ```tsx
 * <StyleToggleButton
 *   icon={<Underline className="size-4" />}
 *   label="밑줄"
 *   active={textStyleProp?.underline}
 *   disabled={textStyleDisabled}
 *   colorValue={textStyleProp?.underlineColor}
 *   colorOptions={colorOptions}
 *   onToggle={() => handleToggle('underline')}
 *   onColorChange={(v) => handleTextStyleChange('underlineColor', v)}
 * />
 * ```
 */
const StyleToggleButton = ({
  icon,
  label,
  active,
  disabled,
  colorValue,
  colorOptions,
  onToggle,
  onColorChange,
}: {
  icon: React.ReactElement;
  label: string;
  active: boolean | undefined;
  disabled: boolean;
  colorValue: string | undefined;
  colorOptions: ToolbarColorOption[];
  onToggle: () => void;
  onColorChange: (value: string | undefined) => void;
}): React.ReactElement => {
  const variant = active === undefined ? 'secondary' : active ? 'default' : 'outline';
  /** ''/undefined=상속(글자색), string=지정 색상 */
  const iconColor = colorValue ? getColorHex(colorOptions, colorValue) : '#000000';
  const hasColor = typeof colorValue === 'string' && colorValue !== '';
  const [menuOpen, setMenuOpen] = React.useState(false);

  /** 우클릭: 기본 컨텍스트 메뉴 차단 + 색상 선택 메뉴 열기 */
  const handleContextMenu = React.useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!disabled) setMenuOpen(true);
  }, [disabled]);

  /**
   * 메뉴 오픈/클로즈 필터 — 열기 요청은 무시한다.
   * DropdownMenuTrigger가 좌클릭에 반응해 메뉴를 여는 것을 차단하고,
   * 오픈은 handleContextMenu(우클릭)만 수행한다. 닫기(외부 클릭/ESC)는 허용.
   */
  const handleMenuOpenChange = React.useCallback((open: boolean) => {
    if (!open) setMenuOpen(false);
  }, []);

  return (
    <DropdownMenu open={menuOpen} onOpenChange={handleMenuOpenChange}>
      <Tooltip>
        <TooltipTrigger
          render={(tooltipProps) => (
            <DropdownMenuTrigger
              disabled={disabled}
              aria-label={`${label} 색상 선택`}
              onClick={onToggle}
              onContextMenu={handleContextMenu}
              onMouseDown={preventFocus}
              render={
                <Button
                  {...tooltipProps}
                  data-slot
                  type="button"
                  variant={variant}
                  size="icon"
                  className="size-7"
                  disabled={disabled}
                  style={{ color: hasColor ? iconColor : undefined }}
                  aria-label={active === undefined ? `${label} (선택안함)` : active ? `${label} 켬` : `${label} 끔`}
                >
                  {icon}
                </Button>
              }
            />
          )}
        />
        <TooltipContent>{label}</TooltipContent>
      </Tooltip>
      <DropdownMenuContent align="start" side="bottom">
        <DropdownMenuItem
          onClick={() => onColorChange('')}
          className='flex flex-row'
        >
          <span className="inline-block size-4 rounded-sm border border-border mr-2" />
          <span className="text-xs">상속</span>
          {colorValue === '' && <><span className="flex-1" /><Check className="size-4" /></>}
        </DropdownMenuItem>
        {colorOptions.map((c) => (
          <DropdownMenuItem
            key={c.name}
            onClick={() => onColorChange(c.name)}
            className='flex flex-row'
          >
            <span
              className="inline-block size-4 rounded-sm border border-border mr-2"
              style={{ backgroundColor: cmykToHex(c.cyan, c.magenta, c.yellow, c.black) }}
            />
            <span className="text-xs">{c.name}</span>
            {colorValue === c.name && <><span className="flex-1" /><Check className="size-4" /></>}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
};

const TEXT_ALIGN_OPTIONS: { value: TextAlign; label: string; icon: React.ReactElement; }[] = [
  { value: 'justify', label: '양쪽정렬', icon: <FormatAlignJustify fontSize="small" /> },
  { value: 'left', label: '왼쪽정렬', icon: <FormatAlignLeft fontSize="small" /> },
  { value: 'center', label: '가운데정렬', icon: <FormatAlignCenter fontSize="small" /> },
  { value: 'right', label: '오른쪽정렬', icon: <FormatAlignRight fontSize="small" /> },
];

const VERTICAL_ALIGN_OPTIONS: { value: VerticalAlign; label: string; icon: React.ReactElement; }[] = [
  { value: 'top', label: '위쪽정렬', icon: <VerticalAlignTop fontSize="small" /> },
  { value: 'center', label: '가운데정렬', icon: <VerticalAlignCenter fontSize="small" /> },
  { value: 'bottom', label: '아래쪽정렬', icon: <VerticalAlignBottom fontSize="small" /> },
];

type PartialTextStyle = Partial<TextStyle>;
type PartialParagraphStyle = Partial<ParagraphStyle>;

/**
 * 툴바 UnitInput 필드의 로컬 타이핑 상태.
 * 값은 업체 표시 단위값(변환 후)으로 저장한다 — 타이핑 중 원시 문자열을
 * 보존하기 위한 typing state이며, 커밋 시 UnitContext 변환을 거쳐 엔진값이 된다.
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

/**
 * 스타일 prop(엔진 저장값)을 타이핑 상태(업체 표시 단위값)로 추출한다.
 *
 * fontSize/letterSpacing/lineGap은 UnitContext 변환을 적용하고,
 * widthRatio/spaceRatio/indent는 종래처럼 ×100 percent로 유지한다
 * (이 필드들은 UnitContext 관리 단위가 아니다).
 *
 * @param prop - 스타일 부분 객체 (엔진 저장값)
 * @param units - UnitContext 값 (변환 함수 바인딩)
 * @returns 타이핑 상태
 */
const extractTextTypingState = (
  prop: PartialTextStyle | undefined,
  units: ReturnType<typeof useUnits>,
): TextTypingState => ({
  fontSize: prop?.fontSize != null ? units.fontSizeToUi(prop.fontSize) : null,
  letterSpacing: prop?.letterSpacing != null ? units.letterSpacingToUi(prop.letterSpacing) : null,
  widthRatio: prop?.widthRatio != null ? prop.widthRatio * 100 : null,
  spaceRatio: prop?.spaceRatio != null ? prop.spaceRatio * 100 : null,
  indent: prop?.indent != null ? prop.indent * 100 : null,
});

/**
 * 문단 스타일 prop(엔진 저장값)을 타이핑 상태(업체 표시 단위값)로 추출한다.
 * 크로스 도메인 표시를 위해 기준 fontSize(mm)가 필요하다.
 *
 * @param prop - 문단 스타일 부분 객체 (엔진 저장값)
 * @param fontSizeMm - 기준 글자크기 (mm)
 * @param units - UnitContext 값 (변환 함수 바인딩)
 * @returns 타이핑 상태
 */
const extractParagraphTypingState = (
  prop: PartialParagraphStyle | undefined,
  fontSizeMm: number,
  units: ReturnType<typeof useUnits>,
): ParagraphTypingState => ({
  lineGap: prop?.lineGap != null
    ? units.lineGapToUi(prop.lineGap, prop.lineGapMode ?? 'ratio', fontSizeMm)
    : null,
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

function buildPartialTextStyle(field: keyof TextStyle, value: number | string | boolean | null | undefined): PartialTextStyle {
  const partial: PartialTextStyle = {};
  (partial as Record<string, number | string | boolean | undefined>)[field] = value ?? undefined;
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

/**
 * 증감 단축키 툴팁 내용 — 라벨 + 공통 키 + 차이 키 두 개를 한 줄로 렌더링한다.
 *
 * 증감 계열 단축키는 공통 수정자(Ctrl/Alt/Shift) 뒤에 증가/감소 키만 달라지므로,
 * 공통 키는 한 번만 keycap으로 표시하고 차이 키만 `/`로 구분한다.
 *
 * @example
 * ```tsx
 * <AdjustableTooltipContent label="크기" commonKeys={['Ctrl', 'Shift']} variantKeys={[',', '.']} />
 * ```
 *
 * @param props.label - 항목 라벨 (예: "크기")
 * @param props.commonKeys - 공통 키 조합 (예: ['Ctrl', 'Shift'])
 * @param props.variantKeys - 증감 차이 키 2개, 물리 키 왼쪽→오른쪽 순서 (예: [',', '.'])
 * @returns 라벨 + 키 조합 한 줄 구조의 툴팁 콘텐츠 요소
 */
function AdjustableTooltipContent({
  label,
  commonKeys,
  variantKeys,
}: {
  label: string;
  commonKeys: readonly string[];
  variantKeys: readonly [string, string];
}): React.ReactElement {
  return (
    <div className="flex items-center gap-1.5">
      <span>{label}</span>
      <KbdGroup>
        {commonKeys.map((key) => (
          <Kbd key={key}>{key}</Kbd>
        ))}
        <Kbd>{variantKeys[0]}</Kbd>
        <span className="text-background/70 text-sm">/</span>
        <Kbd>{variantKeys[1]}</Kbd>
      </KbdGroup>
    </div>
  );
}

/**
 * 프리셋에 정의된 모든 필드가 현재 스타일과 일치하는지 검사한다.
 * 프리셋에 없는 필드는 비교에서 제외한다 — 프리셋은 부분 스타일이므로
 * "프리셋 ⊆ 현재 값"이면 매칭으로 본다. 정의된 필드가 없는 구분
 * (예: 프리셋의 `paragraphStyle: {}`)은 비교 대상이 아니므로 true다.
 *
 * 수치는 오차 허용(1e-6) 비교를 한다 — UI 입력을 거치며 부동소수점
 * 오차가 생길 수 있기 때문이다 (예: 16.93Q 변환 후 재변환 값).
 *
 * @param presetStyle - 프리셋 부분 스타일 (엔진 저장값)
 * @param currentStyle - 현재 스타일 (엔진 저장값, undefined 허용)
 * @returns 프리셋의 모든 정의 필드가 일치하면 true. 프리셋에 정의 필드가 없으면 true
 */
const matchesPresetStyle = <T extends object>(
  presetStyle: T | undefined,
  currentStyle: T | undefined,
): boolean => {
  if (presetStyle === undefined) return true;
  const keys = (Object.keys(presetStyle) as (keyof T)[]).filter((k) => presetStyle[k] !== undefined);
  if (keys.length === 0) return true;
  return keys.every((k) => {
    const expected = presetStyle[k];
    const actual = currentStyle?.[k];
    if (typeof expected === 'number' && typeof actual === 'number') {
      return Math.abs(expected - actual) < 1e-6;
    }
    return actual === expected;
  });
};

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
  /** 스타일 프리셋 옵션 (EditorToolbar에서 로드). 선택 시 전체 스타일이 일괄 적용된다. */
  stylePresetOptions: ToolbarStylePresetOption[];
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
  stylePresetOptions,
}: TextStyleToolbarGroupProps): React.ReactElement => {
  const unitContext = useUnits();
  const textStyleDisabled = textStyleProp === undefined;
  const paragraphStyleDisabled = paragraphStyleProp === undefined;
  const showNullOption = paragraphBoxCount !== 1;

  /** 행간 크로스 도메인 표시 기준 글자크기 (mm) — 스타일에 없으면 엔진 기본값 */
  const lineGapBaseFontSizeMm = textStyleProp?.fontSize ?? DEFAULT_FONT_SIZE;

  /** ±버튼/휠 증감량(표시 단위) — 단축키 스텝과 동일하게 표시값 1씩 움직인다 */
  const shortcutSteps = getShortcutMetricSteps(unitContext.units);
  const fontSizeUiStep = unitContext.fontSizeToUi(shortcutSteps.fontSize);
  const letterSpacingUiStep = unitContext.letterSpacingToUi(shortcutSteps.letterSpacing);

  /** 현재 스타일과 매칭되는 프리셋 — 프리셋에 정의된 모든 필드가 일치하면 선택된 것으로 표시 */
  const matchedPreset = React.useMemo(
    () => stylePresetOptions.find((p) => matchesPresetStyle(p.textStyle, textStyleProp) && matchesPresetStyle(p.paragraphStyle, paragraphStyleProp)),
    [stylePresetOptions, textStyleProp, paragraphStyleProp],
  );

  const [textTypingState, setTextTypingState] = React.useState<TextTypingState>(() =>
    extractTextTypingState(textStyleProp, unitContext),
  );
  const [paragraphTypingState, setParagraphTypingState] = React.useState<ParagraphTypingState>(() =>
    extractParagraphTypingState(paragraphStyleProp, lineGapBaseFontSizeMm, unitContext),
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
    setTextTypingState(extractTextTypingState(textStyleProp, unitContext));
    setParagraphTypingState(extractParagraphTypingState(paragraphStyleProp, lineGapBaseFontSizeMm, unitContext));
  }, [selectionKey, textStyleProp, paragraphStyleProp, unitContext, lineGapBaseFontSizeMm]);

  const handleTextStyleChange = React.useCallback(
    (field: keyof TextStyle, value: number | string | boolean | null | undefined): void => {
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
      <label className="text-sm pl-1">텍스트</label>
      {/* 스타일 프리셋 — 선택 시 프리셋의 전체 텍스트/문단 스타일 일괄 적용.
          현재 값이 프리셋과 매칭되면 해당 프리셋이 선택된 것으로 표시된다.
          정의된 프리셋이 없으면 렌더링하지 않는다. */}
      {stylePresetOptions.length > 0 && (
        <Select
          disabled={textStyleDisabled}
          value={matchedPreset?.uid ?? ''}
          onValueChange={(value) => {
            const preset = stylePresetOptions.find((p) => p.uid === value);
            if (preset === undefined) return;
            onTextStyleChange(preset.textStyle);
            onParagraphStyleChange(preset.paragraphStyle);
          }}
        >
          <SelectTrigger className="w-32 max-h-7 text-xs" onMouseDown={preventFocus}>
            <SelectValue>{matchedPreset?.name ?? '스타일'}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {stylePresetOptions.map((preset) => (
              <SelectItem key={preset.uid} value={preset.uid}>{preset.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}

      {/* 글꼴 */}
      <Select
        disabled={textStyleDisabled}
        value={textStyleProp?.fontFamily ?? NULL_VALUE}
        onValueChange={(value) => handleTextStyleChange('fontFamily', value === NULL_VALUE ? null : (value ?? null))}
      >
        <SelectTrigger className="w-32 max-h-7 text-xs" onMouseDown={preventFocus}>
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
                  const engineValue = v !== null ? Math.max(1, unitContext.fontSizeToStyle(v)) : null;
                  setTextTypingState((prev) => setTextTypingField(prev, 'fontSize', v));
                  handleTextStyleChange('fontSize', engineValue);
                })}
                unit={unitContext.labels.fontSize}
                step={fontSizeUiStep}
                min={1}
                max={72}
                maxDecimalDigits={2}
                showStepButtons2
                variant="compact"
                className="w-24"
              />
            </div>
          )}
        />
        <TooltipContent>
          <AdjustableTooltipContent
            label="크기"
            commonKeys={['Ctrl', 'Shift']}
            variantKeys={[',', '.']}
          />
        </TooltipContent>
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
                <SelectTrigger className="w-20 max-h-7 text-xs" onMouseDown={preventFocus}>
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
        <TooltipContent>
          <div className="flex items-center gap-1.5">
            <span>굵기</span>
            <KbdGroup>
              <Kbd>Ctrl</Kbd>
              <Kbd>B</Kbd>
            </KbdGroup>
          </div>
        </TooltipContent>
      </Tooltip>

      {/* 기울임 / 밑줄 / 취소선 / 외곽선 */}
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
          <TooltipContent>
            <div className="flex items-center gap-1.5">
              <span>기울임</span>
              <KbdGroup>
                <Kbd>Ctrl</Kbd>
                <Kbd>I</Kbd>
              </KbdGroup>
            </div>
          </TooltipContent>
        </Tooltip>
        <StyleToggleButton
          icon={<Underline className="size-4" />}
          label="밑줄"
          active={textStyleProp?.underline}
          disabled={textStyleDisabled}
          colorValue={textStyleProp?.underlineColor}
          colorOptions={colorOptions}
          onToggle={() => {
            if (textStyleProp?.underline === undefined) {
              handleTextStyleChange('underline', false);
            } else if (!textStyleProp.underline) {
              handleTextStyleChange('underline', true);
            } else {
              handleTextStyleChange('underline', null);
            }
          }}
          onColorChange={(v) => handleTextStyleChange('underlineColor', v)}
        />
        <StyleToggleButton
          icon={<Strikethrough className="size-4" />}
          label="취소선"
          active={textStyleProp?.breakline}
          disabled={textStyleDisabled}
          colorValue={textStyleProp?.breaklineColor}
          colorOptions={colorOptions}
          onToggle={() => {
            if (textStyleProp?.breakline === undefined) {
              handleTextStyleChange('breakline', false);
            } else if (!textStyleProp.breakline) {
              handleTextStyleChange('breakline', true);
            } else {
              handleTextStyleChange('breakline', null);
            }
          }}
          onColorChange={(v) => handleTextStyleChange('breaklineColor', v)}
        />
        <StyleToggleButton
          icon={<TypeOutline className="size-4" />}
          label="외곽선"
          active={textStyleProp?.outline !== undefined ? textStyleProp.outline > 0 : undefined}
          disabled={textStyleDisabled}
          colorValue={textStyleProp?.outlineColor}
          colorOptions={colorOptions}
          onToggle={() => {
            const current = textStyleProp?.outline;
            if (current === undefined) {
              handleTextStyleChange('outline', 0);
            } else if (current === 0) {
              handleTextStyleChange('outline', OUTLINE_TOGGLE_THICKNESS);
            } else {
              handleTextStyleChange('outline', null);
            }
          }}
          onColorChange={(v) => handleTextStyleChange('outlineColor', v)}
        />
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
                  aria-label={opt.label}
                >
                  {opt.icon}
                </Button>
              )}
            />
            <TooltipContent>좌우정렬: {opt.label}</TooltipContent>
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
                  aria-label={opt.label}
                >
                  {opt.icon}
                </Button>
              )}
            />
            <TooltipContent>상하정렬: {opt.label}</TooltipContent>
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
                  if (v === null) {
                    handleParagraphStyleChange('lineGap', null);
                    return;
                  }
                  const { lineGap, lineGapMode } = unitContext.lineGapToStyle(v);
                  handleParagraphStyleChange('lineGap', lineGap);
                  handleParagraphStyleChange('lineGapMode', lineGapMode);
                })}
                unit={unitContext.labels.lineGap}
                step={1}
                maxDecimalDigits={2}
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
                  handleTextStyleChange('letterSpacing', v !== null ? unitContext.letterSpacingToStyle(v) : null);
                })}
                unit={unitContext.labels.letterSpacing}
                step={letterSpacingUiStep}
                maxDecimalDigits={2}
                showStepButtons2
                variant="compact"
                className="w-20"
              />
            </div>
          )}
        />
        <TooltipContent>
          <AdjustableTooltipContent
            label="자간"
            commonKeys={['Ctrl', 'Alt', 'Shift']}
            variantKeys={['[', ']']}
          />
        </TooltipContent>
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
        <TooltipContent>
          <AdjustableTooltipContent
            label="장평"
            commonKeys={['Ctrl', 'Alt']}
            variantKeys={['[', ']']}
          />
        </TooltipContent>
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
        <TooltipContent>
          <AdjustableTooltipContent
            label="스페이스"
            commonKeys={['Ctrl', 'Alt', 'Shift']}
            variantKeys={[',', '.']}
          />
        </TooltipContent>
      </Tooltip>
    </div>
  );
};

export const TextStyleToolbarGroup = React.memo(TextStyleToolbarGroupImpl);