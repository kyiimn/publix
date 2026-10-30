import * as React from 'react';
import {
  Button,
  ButtonGroup,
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
  Kbd,
  KbdGroup,
  cmykToHex,
  StyleToggleButton,
  type StyleToggleColorOption,
} from '@publix/ui';
import { useUnits } from '@/contexts/unit-context';
import { getShortcutMetricSteps } from '@/lib/units';
import { DEFAULT_FONT_SIZE, type TextStyle, type ParagraphStyle, type TextAlign, type VerticalAlign } from 'layout-element/react';
import {
  FormatAlignCenter,
  FormatAlignJustify,
  FormatAlignLeft,
  FormatAlignRight,
  FormatIndentIncrease,
  FormatItalic,
  FormatLineSpacing,
  FormatSize,
  SpaceBar,
  VerticalAlignBottom,
  VerticalAlignCenter,
  VerticalAlignTop,
  WidthWide,
} from '@mui/icons-material';
import { FONT_WEIGHT_OPTIONS } from '../text-style';
import { type ToolbarColorOption, type ToolbarFontOption, getColorHex } from '@/components/editor/toolbar/shared';
import type { ToolbarStylePresetOption } from '@/components/editor/toolbar/shared';
import { RibbonGroup, RibbonRow, RibbonStack } from '@/components/editor/ribbon-group';
import { LetterSpacingIcon } from '@/icons';
import { BoldIcon, Strikethrough, TypeOutline, Underline } from 'lucide-react';

const NULL_VALUE = '__null__';

/** 외곽선(outline) 토글 시 적용되는 두께 (em). 엔진 기본값 0(OFF)에서 켤 때의 값 */
const OUTLINE_TOGGLE_THICKNESS = 0.02;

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
};

type ParagraphTypingState = {
  lineGap: number | null;
  indent: number | null;
};

/**
 * 스타일 prop(엔진 저장값)을 타이핑 상태(업체 표시 단위값)로 추출한다.
 *
 * fontSize/letterSpacing은 UnitContext 변환을 적용하고,
 * widthRatio/spaceRatio는 종래처럼 ×100 percent로 유지한다
 * (이 필드들은 UnitContext 관리 단위가 아니다). indent는 문단 스타일
 * 소속이므로 extractParagraphTypingState가 소유한다.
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
  indent: prop?.indent != null ? prop.indent * 100 : null,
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
  /** 선택된 textFrame 프레임 수. 1이면 "선택안함" 옵션 숨김. */
  textFrameFrameCount: number;
  selectionKey: string;
  /** 공유 글꼴 옵션 (EditorRibbon에서 로드). */
  fontOptions: ToolbarFontOption[];
  /** 공유 색상 옵션 (EditorRibbon에서 로드). */
  colorOptions: ToolbarColorOption[];
  /** 스타일 프리셋 옵션 (EditorRibbon에서 로드). 선택 시 전체 스타일이 일괄 적용된다. */
  stylePresetOptions: ToolbarStylePresetOption[];
  /** Select 드롭다운 닫힘 시 편집 포커스 복원 콜백. 미지정 시 복원하지 않는다. */
  onSelectClose?: () => void;
};

const TextStyleToolbarGroupImpl = ({
  textStyle: textStyleProp,
  onTextStyleChange,
  paragraphStyle: paragraphStyleProp,
  onParagraphStyleChange,
  textFrameFrameCount,
  selectionKey,
  fontOptions,
  colorOptions,
  stylePresetOptions,
  onSelectClose,
}: TextStyleToolbarGroupProps): React.ReactElement => {
  const unitContext = useUnits();
  const textStyleDisabled = textStyleProp === undefined;
  const paragraphStyleDisabled = paragraphStyleProp === undefined;
  const showNullOption = textFrameFrameCount !== 1;

  /** StyleToggleButton 색상 항목 — swatch는 CMYK→hex 변환 */
  const styleToggleColors: readonly StyleToggleColorOption[] = React.useMemo(
    () => colorOptions.map((c) => ({
      value: c.name,
      label: c.name,
      swatch: cmykToHex(c.cyan, c.magenta, c.yellow, c.black),
    })),
    [colorOptions],
  );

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

  /** Select 닫힘 시 편집 포커스를 원래 textFrame로 복원한다 (호스트 콜백 위임). */
  const handleSelectOpenChange = React.useCallback(
    (open: boolean): void => {
      if (!open) onSelectClose?.();
    },
    [onSelectClose],
  );

  return (
    <>
      <RibbonGroup label="스타일">
        <RibbonRow>
          {/* 스타일 프리셋 — 선택 시 프리셋의 전체 텍스트/문단 스타일 일괄 적용.
              현재 값이 프리셋과 매칭되면 해당 프리셋이 선택된 것으로 표시된다.
              정의된 프리셋이 없으면 렌더링하지 않는다. */}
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

        </RibbonRow>
      </RibbonGroup>
      <RibbonGroup label="서체">
        <RibbonStack>
          <RibbonRow>
          {/* 글꼴 */}
          <Select
        disabled={textStyleDisabled}
        value={textStyleProp?.fontFamily ?? NULL_VALUE}
        onOpenChange={handleSelectOpenChange}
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
          </RibbonRow>
          <RibbonRow>
          {/* 굵기 */}
          <Tooltip>
        <TooltipTrigger
          render={(props) => (
            <div {...props} className="flex items-center gap-0.5">
              <BoldIcon className="size-4 shrink-0 text-muted-foreground" />
              <Select
                disabled={textStyleDisabled}
                value={textStyleProp?.fontWeight !== undefined ? String(textStyleProp.fontWeight) : NULL_VALUE}
                onOpenChange={handleSelectOpenChange}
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
          className="size-7"
          icon={<Underline className="size-4" />}
          label="밑줄"
          tooltip
          shortcutKeys={['Ctrl', 'U']}
          active={textStyleProp?.underline}
          disabled={textStyleDisabled}
          colorValue={textStyleProp?.underlineColor}
          colorOptions={styleToggleColors}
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
          className="size-7"
          icon={<Strikethrough className="size-4" />}
          label="취소선"
          tooltip
          shortcutKeys={['Ctrl', 'Shift', 'X']}
          active={textStyleProp?.breakline}
          disabled={textStyleDisabled}
          colorValue={textStyleProp?.breaklineColor}
          colorOptions={styleToggleColors}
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
          className="size-7"
          icon={<TypeOutline className="size-4" />}
          label="외곽선"
          tooltip
          shortcutKeys={['Ctrl', 'Shift', 'O']}
          active={textStyleProp?.outline !== undefined ? textStyleProp.outline > 0 : undefined}
          disabled={textStyleDisabled}
          colorValue={textStyleProp?.outlineColor}
          colorOptions={styleToggleColors}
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
          </RibbonRow>
        </RibbonStack>
      </RibbonGroup>
      <RibbonGroup label="정렬">
        <RibbonStack>
          <RibbonRow>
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
          </RibbonRow>
          <RibbonRow>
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
          </RibbonRow>
        </RibbonStack>
      </RibbonGroup>
      <RibbonGroup label="색상">
        <RibbonRow>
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
                  className="inline-block size-5 border border-border"
                  style={{ backgroundColor: getColorHex(colorOptions, textStyleProp?.color ?? null) }}
                />
              )}
              renderNullTrigger={() => (
                <span className="inline-block size-5 border border-border border-dashed" />
              )}
              renderOption={(opt) => {
                const co = colorOptions.find((c) => c.name === opt.value);
                return (
                  <span className="flex items-center gap-1.5">
                    <span
                      className="inline-block size-5 border border-border"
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
        </RibbonRow>
      </RibbonGroup>
      <RibbonGroup label="자간·행간">
        <RibbonStack>
          <RibbonRow>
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
          </RibbonRow>
          <RibbonRow>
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
          </RibbonRow>
          <RibbonRow>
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
          </RibbonRow>
        </RibbonStack>
      </RibbonGroup>
      <RibbonGroup label="문단">
        <RibbonStack>
          <RibbonRow>
          {/* 들여쓰기 */}
          <Tooltip>
        <TooltipTrigger
          render={(props) => (
            <div {...props} className="flex items-center gap-0.5">
              <FormatIndentIncrease fontSize="small" className="shrink-0 text-muted-foreground" />
              <UnitInput
                disabled={paragraphStyleDisabled}
                value={paragraphTypingState.indent}
                onChange={nullableUnitChange((v) => {
                  setParagraphTypingState((prev) => setParagraphTypingField(prev, 'indent', v !== null ? Math.max(0, Math.min(100, v)) : null));
                  handleParagraphStyleChange('indent', v !== null ? Math.max(0, Math.min(100, v)) / 100 : null);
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
          </RibbonRow>
          <RibbonRow>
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
          </RibbonRow>
        </RibbonStack>
      </RibbonGroup>
    </>
  );
};

export const TextStyleToolbarGroup = React.memo(TextStyleToolbarGroupImpl);