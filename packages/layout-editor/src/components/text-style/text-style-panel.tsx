/**
 * 글자/문단 스타일 편집 공통 패널.
 * text-style-dialog, page-setting-dialog, page-struct-dialog이
 * 동일한 UI를 공유하도록 추출한 controlled component.
 *
 * - `Partial<TextStyle>` / `Partial<ParagraphStyle>` 값(엔진 저장값)을 받아 렌더링한다.
 * - `undefined` 필드는 "선택안함"으로 표시된다.
 * - 변경 시 해당 필드만 포함한 patch 객체(엔진 저장값)를
 *   `onTextStyleChange` / `onParagraphStyleChange`로 전달한다.
 * - 표시 단위는 `UnitContext`(useUnits)가 제공하는 업체별 단위로 변환한다.
 *   패널 외부(다이얼로그)는 단위 변환에 관여하지 않는다.
 * - 행간 크로스 도메인 설정 시 patch에 `lineGapMode`가 함께 전달된다
 *   (예: 스타일 ratio + 업체 H 단위 → `{ lineGap, lineGapMode: 'fixed' }`).
 */
import * as React from 'react';
import { DEFAULT_FONT_SIZE, type TextStyle, type ParagraphStyle, type TextAlign, type VerticalAlign } from 'layout-element/react';
import {
  Button,
  ButtonGroup,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  UnitInput,
  cmykToHex,
  StyleToggleButton,
  Separator,
  Switch,
} from '@publix/ui';
import { useUnits } from '../../contexts/unit-context';
import { getShortcutMetricSteps } from '../../lib/units';
import {
  FONT_WEIGHT_OPTIONS,
  clampFontWeight,
  extractHangingState,
  mergeHangingState,
} from '../text-style/text-style';
import {
  FormatAlignCenter,
  FormatAlignJustify,
  FormatAlignLeft,
  FormatAlignRight,
  FormatItalic,
  VerticalAlignBottom,
  VerticalAlignCenter,
  VerticalAlignTop,
} from '@mui/icons-material';
import {
  HangLineEndForcedIcon,
  HangLineEndNoneIcon,
  HangLineEndStandardIcon,
  HangLineStartNoneIcon,
  HangLineStartOnIcon,
  WordWrapIcon,
} from '../../icons';
import { Strikethrough, TypeOutline, Underline } from 'lucide-react';

type PartialTextStyle = Partial<TextStyle>;
type PartialParagraphStyle = Partial<ParagraphStyle>;

export type FontOption = { name: string };
export type ColorOption = { name: string; cyan: number; magenta: number; yellow: number; black: number };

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

const LINE_END_OPTIONS = [
  { value: false, label: '없음', Icon: HangLineEndNoneIcon },
  { value: true, label: '표준', Icon: HangLineEndStandardIcon },
  { value: 'always' as const, label: '강제', Icon: HangLineEndForcedIcon },
] as const;

const LINE_START_OPTIONS = [
  { value: false, label: '없음', Icon: HangLineStartNoneIcon },
  { value: true, label: '켬', Icon: HangLineStartOnIcon },
] as const;

/** 장식선(underline/breakline/outline) 토글 버튼 정의 */
const DECORATION_TOGGLE_OPTIONS: {
  field: 'underline' | 'breakline' | 'outline';
  colorField: 'underlineColor' | 'breaklineColor' | 'outlineColor';
  label: string;
  icon: React.ReactElement;
}[] = [
    { field: 'underline', colorField: 'underlineColor', label: '밑줄', icon: <Underline fontSize="small" /> },
    { field: 'breakline', colorField: 'breaklineColor', label: '취소선', icon: <Strikethrough fontSize="small" /> },
    { field: 'outline', colorField: 'outlineColor', label: '외곽선', icon: <TypeOutline fontSize="small" /> },
  ];

/** 외곽선(outline) 토글 시 주입하는 두께 (em) — 리본(text-style-ribbon-group)와 동일 값 */
const OUTLINE_TOGGLE_THICKNESS = 0.02;

type FieldLabelProps = {
  /** 입력 컨트롤 왼쪽에 표시할 필드명 라벨 텍스트. */
  label: string;
};

/**
 * 필드 라벨 — 입력 컨트롤 왼쪽에 표시할 텍스트 라벨.
 *
 * @param props - {@link FieldLabelProps}
 * @returns 텍스트 라벨 React 요소
 * @throws 이 컴포넌트는 렌더링 중 예외를 던지지 않는다.
 */
const FieldLabel = ({ label }: FieldLabelProps): React.ReactElement => (
  <span className="text-xs text-muted-foreground shrink-0 whitespace-nowrap">{label}</span>
);

export interface TextStylePanelProps {
  /** 현재 글자 스타일 값. undefined 필드는 "선택안함"으로 표시 */
  textStyle: PartialTextStyle;
  /** 현재 문단 스타일 값. undefined 필드는 "선택안함"으로 표시 */
  paragraphStyle: PartialParagraphStyle;
  /** 글자 스타일 필드 변경 시 호출. 변경된 필드만 포함한 patch 전달 */
  onTextStyleChange: (patch: PartialTextStyle) => void;
  /** 문단 스타일 필드 변경 시 호출. 변경된 필드만 포함한 patch 전달 */
  onParagraphStyleChange: (patch: PartialParagraphStyle) => void;
  /** 폰트 목록 (외부에서 fetch) */
  fontOptions: FontOption[];
  /** 색상 목록 (외부에서 fetch) */
  colorOptions: ColorOption[];
  /** 전체 비활성화 여부 (text-style-dialog의 다중 선택 없음 등) */
  disabled?: boolean;
  /** 문단 스타일 필드 비활성화 여부. 미지정 시 `disabled`를 따름 */
  textFrameDisabled?: boolean;
  /** 문단 들여쓰기·간격 필드가 undefined일 때 0 대신 빈 값(선택안함)으로 표시 */
  emptyUndefinedParagraphFields?: boolean;
  /** 콤보박스에 명시적 "선택안함" 항목 노출 여부 (스타일 편집에서만 사용) */
  showUndefinedOption?: boolean;
  /** 필드 유효성 오류 (page-struct-dialog에서 사용) */
  fieldErrors?: Record<string, string[]>;
  /**
   * 장식선(underline/breakline/outline) 최초 주입값.
   * 정의된 필드는 토글 사이클에서 undefined(선택안함) 단계를 건너뛰고
   * 2상태(끔↔켬)로 동작한다. 미지정/undefined 필드는 종래 3상태 사이클을 유지한다.
   */
  decorationSeed?: Pick<PartialTextStyle, 'underline' | 'breakline' | 'outline'>;
}

/**
 * 글자/문단 스타일 편집 공통 패널.
 * 폰트, 색상, 정렬, 걸침표 등 모든 텍스트/문단 스타일 컨트롤을 렌더링한다.
 */
export function TextStylePanel({
  textStyle: ts,
  paragraphStyle: ps,
  onTextStyleChange,
  onParagraphStyleChange,
  fontOptions,
  colorOptions,
  disabled = false,
  textFrameDisabled,
  emptyUndefinedParagraphFields = false,
  showUndefinedOption = false,
  fieldErrors,
  decorationSeed,
}: TextStylePanelProps): React.ReactElement {
  const {
    labels,
    units,
    fontSizeToUi,
    fontSizeToStyle,
    lineGapToUi,
    lineGapToStyle,
    letterSpacingToUi,
    letterSpacingToStyle,
  } = useUnits();

  /** ±버튼 증감량(표시 단위) — 단축키 스텝과 동일 소스에서 파생 */
  const shortcutSteps = getShortcutMetricSteps(units);
  const fontSizeUiStep = fontSizeToUi(shortcutSteps.fontSize);
  const letterSpacingUiStep = letterSpacingToUi(shortcutSteps.letterSpacing);

  const [textStyleDisabled = false, paragraphStyleDisabled = disabled] = [disabled, textFrameDisabled] as const;
  const paragraphFieldDefault = emptyUndefinedParagraphFields ? null : 0;

  /** StyleToggleButton 색상 항목 — swatch는 CMYK→hex 변환 */
  const styleToggleColors = React.useMemo(
    () =>
      colorOptions.map((c) => ({
        value: c.name,
        label: c.name,
        swatch: cmykToHex(c.cyan, c.magenta, c.yellow, c.black),
      })),
    [colorOptions],
  );

  /**
   * 행간 크로스 도메인 표시의 기준 글자크기 (mm).
   * ratio 스타일을 fixed 계열 단위(H·pt·mm)로 표시할 때 행높이 mm 산출에 필요하다.
   * 문단 스타일에 fontSize가 없으면(다중 선택 등) 엔진 기본값을 사용한다.
   */
  const lineGapBaseFontSizeMm = ts.fontSize ?? DEFAULT_FONT_SIZE;

  const handleFontFamilyChange = React.useCallback(
    (value: string | null) => {
      const v = value ?? NULL_VALUE;
      onTextStyleChange({ fontFamily: v === NULL_VALUE ? undefined : v });
    },
    [onTextStyleChange],
  );

  const handleFontWeightChange = React.useCallback(
    (value: string | null) => {
      const v = value ?? NULL_VALUE;
      onTextStyleChange({ fontWeight: v === NULL_VALUE ? undefined : Number(v) });
    },
    [onTextStyleChange],
  );

  const handleFontStyleToggle = React.useCallback(() => {
    if (ts.fontStyle === undefined) {
      onTextStyleChange({ fontStyle: 'normal' });
    } else if (ts.fontStyle === 'normal') {
      onTextStyleChange({ fontStyle: 'italic' });
    } else {
      onTextStyleChange({ fontStyle: undefined });
    }
  }, [ts.fontStyle, onTextStyleChange]);

  /**
   * 장식선(underline/breakline/outline) 토글.
   *
   * 최초 주입값(decorationSeed)이 정의된 필드는 2상태 사이클 — 끔 ↔ 켬 — 으로 동작한다
   * (주입값이 존재하므로 undefined(선택안함) 단계로 순회할 이유가 없다).
   * 주입값이 없거나 undefined인 필드는 3상태 사이클:
   * undefined(선택안함) → false(끔) → true(켬) → undefined.
   *
   * outline은 숫자 필드(em)라 값 도메인이 다르다 — 리본와 동일한 사이클:
   * undefined(선택안함) → 0(끔, 명시 OFF) → OUTLINE_TOGGLE_THICKNESS(켬) → undefined.
   * 시드가 정의된 outline은 0 ↔ OUTLINE_TOGGLE_THICKNESS 2상태로 동작한다.
   * active 판정도 `outline > 0` (0은 명시 OFF로 비활성 표시).
   */
  const handleDecorationToggle = React.useCallback(
    (opt: (typeof DECORATION_TOGGLE_OPTIONS)[number]) => {
      const current = ts[opt.field];
      const seed = decorationSeed?.[opt.field];
      if (seed !== undefined) {
        if (opt.field === 'outline') {
          onTextStyleChange({ outline: current === 0 ? OUTLINE_TOGGLE_THICKNESS : 0 });
          return;
        }
        onTextStyleChange({ [opt.field]: !current } as PartialTextStyle);
        return;
      }
      if (opt.field === 'outline') {
        if (current === undefined) {
          onTextStyleChange({ outline: 0 });
        } else if (current === 0) {
          onTextStyleChange({ outline: OUTLINE_TOGGLE_THICKNESS });
        } else {
          onTextStyleChange({ outline: undefined });
        }
        return;
      }
      if (current === undefined) {
        onTextStyleChange({ [opt.field]: false } as PartialTextStyle);
      } else if (!current) {
        onTextStyleChange({ [opt.field]: true } as PartialTextStyle);
      } else {
        onTextStyleChange({ [opt.field]: undefined } as PartialTextStyle);
      }
    },
    [ts.underline, ts.breakline, ts.outline, decorationSeed, onTextStyleChange],
  );

  const handleTextAlignChange = React.useCallback(
    (value: TextAlign) => {
      onParagraphStyleChange({ textAlign: ps.textAlign === value ? undefined : value });
    },
    [ps.textAlign, onParagraphStyleChange],
  );

  const handleVerticalAlignChange = React.useCallback(
    (value: VerticalAlign) => {
      onParagraphStyleChange({ verticalAlign: ps.verticalAlign === value ? undefined : value });
    },
    [ps.verticalAlign, onParagraphStyleChange],
  );

  const handleColorChange = React.useCallback(
    (value: string | null) => {
      const v = value ?? NULL_VALUE;
      onTextStyleChange({ color: v === NULL_VALUE ? undefined : v });
    },
    [onTextStyleChange],
  );

  const handleHangingLineEndChange = React.useCallback(
    (value: boolean | 'always' | undefined) => {
      const current = extractHangingState(ps.hangingPunctuation);
      if (value === undefined) {
        onParagraphStyleChange({ hangingPunctuation: mergeHangingState(undefined, current.lineStart) });
        return;
      }
      const newLineStart = current.lineStart === undefined ? false : current.lineStart;
      onParagraphStyleChange({ hangingPunctuation: mergeHangingState(value, newLineStart) ?? false });
    },
    [ps.hangingPunctuation, onParagraphStyleChange],
  );

  const handleHangingLineStartChange = React.useCallback(
    (value: boolean | undefined) => {
      const current = extractHangingState(ps.hangingPunctuation);
      if (value === undefined) {
        onParagraphStyleChange({ hangingPunctuation: mergeHangingState(current.lineEnd, undefined) });
        return;
      }
      const newLineEnd = current.lineEnd === undefined ? false : current.lineEnd;
      onParagraphStyleChange({ hangingPunctuation: mergeHangingState(newLineEnd, value) ?? false });
    },
    [ps.hangingPunctuation, onParagraphStyleChange],
  );

  const handleWordWrapChange = React.useCallback(
    (value: boolean) => {
      onParagraphStyleChange({ wordWrap: value });
    },
    [onParagraphStyleChange],
  );

  const hangingState = extractHangingState(ps.hangingPunctuation);

  return (
    <div className="flex flex-col gap-3">
      {/* 폰트 | 굵기 */}
      <div className="grid grid-cols-2 gap-4">
        <div>
          <div className="flex items-center gap-2">
            <FieldLabel label="글꼴" />
            <Select
              disabled={textStyleDisabled}
              value={ts.fontFamily ?? NULL_VALUE}
              onValueChange={handleFontFamilyChange}
            >
              <SelectTrigger className="flex-1">
                <SelectValue>
                  {ts.fontFamily ?? '선택안함'}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {showUndefinedOption && <SelectItem value={NULL_VALUE}>선택안함</SelectItem>}
                {fontOptions.map((opt) => (
                  <SelectItem key={opt.name} value={opt.name}>
                    {opt.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {fieldErrors?.fontFamily && (
            <p className="text-sm text-destructive pl-7">{fieldErrors.fontFamily.join(', ')}</p>
          )}
        </div>
        <div className="flex items-center gap-2">
          <FieldLabel label="굵기" />
          <Select
            disabled={textStyleDisabled}
            value={ts.fontWeight !== undefined ? String(clampFontWeight(ts.fontWeight) ?? ts.fontWeight) : NULL_VALUE}
            onValueChange={handleFontWeightChange}
          >
            <SelectTrigger className="flex-1">
              <SelectValue>
                {ts.fontWeight !== undefined
                  ? (FONT_WEIGHT_OPTIONS.find((o) => o.value === String(clampFontWeight(ts.fontWeight) ?? ts.fontWeight))?.label ?? '400 (Regular)')
                  : '선택안함'}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {showUndefinedOption && <SelectItem value={NULL_VALUE}>선택안함</SelectItem>}
              {FONT_WEIGHT_OPTIONS.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      {/* 글꼴 크기 | 공백 비율 */}
      <div className="grid grid-cols-2 gap-4">
        <div className="flex items-center gap-2">
          <FieldLabel label="글자크기" />
          <UnitInput
            disabled={textStyleDisabled}
            value={ts.fontSize != null ? fontSizeToUi(ts.fontSize) : null}
            onChange={(e) => {
              const raw = e.target.value;
              if (raw === '') {
                onTextStyleChange({ fontSize: undefined });
                return;
              }
              const uiValue = Number(raw);
              if (Number.isNaN(uiValue)) return;
              onTextStyleChange({ fontSize: Math.max(1, fontSizeToStyle(uiValue)) });
            }}
            unit={labels.fontSize}
            step={fontSizeUiStep}
            min={1}
            max={72}
            maxDecimalDigits={2}
            showStepButtons2
            className="flex-1"
          />
        </div>
        <div className="flex items-center gap-2">
          <FieldLabel label="공백비율" />
          <UnitInput
            disabled={textStyleDisabled}
            value={ts.spaceRatio != null ? ts.spaceRatio * 100 : null}
            onChange={(e) => {
              const v = Number(e.target.value);
              onTextStyleChange({ spaceRatio: Number.isNaN(v) ? undefined : Math.max(5, Math.min(100, v)) / 100 });
            }}
            unit="%"
            step={1}
            min={5}
            max={100}
            showStepButtons2
            className="flex-1"
          />
        </div>
      </div>

      {/* 자간 | 폭 비율 */}
      <div className="grid grid-cols-2 gap-4">
        <div className="flex items-center gap-2">
          <FieldLabel label="자간" />
          <UnitInput
            disabled={textStyleDisabled}
            value={ts.letterSpacing != null ? letterSpacingToUi(ts.letterSpacing) : null}
            onChange={(e) => {
              const raw = e.target.value;
              if (raw === '') {
                onTextStyleChange({ letterSpacing: undefined });
                return;
              }
              const uiValue = Number(raw);
              if (Number.isNaN(uiValue)) return;
              onTextStyleChange({ letterSpacing: letterSpacingToStyle(uiValue) });
            }}
            unit={labels.letterSpacing}
            step={letterSpacingUiStep}
            maxDecimalDigits={2}
            showStepButtons2
            className="flex-1"
          />
        </div>
        <div className="flex items-center gap-2">
          <FieldLabel label="장평" />
          <UnitInput
            disabled={textStyleDisabled}
            value={ts.widthRatio != null ? ts.widthRatio * 100 : null}
            onChange={(e) => {
              const v = Number(e.target.value);
              onTextStyleChange({ widthRatio: Number.isNaN(v) ? undefined : Math.max(10, Math.min(200, v)) / 100 });
            }}
            unit="%"
            step={1}
            min={10}
            max={200}
            showStepButtons2
            className="flex-1"
          />
        </div>
      </div>

      <Separator />

      {/* 스타일 | 색상 */}
      <div className="grid grid-cols-2 gap-4">
        <div className="flex items-center gap-2">
          <FieldLabel label="스타일" />
          <ButtonGroup className="border">
            <Button
              className="py-4 border-0"
              type="button"
              disabled={textStyleDisabled}
              variant={ts.fontStyle === undefined ? 'secondary' : ts.fontStyle === 'italic' ? 'default' : 'outline'}
              size="sm"
              onClick={handleFontStyleToggle}
              aria-label={ts.fontStyle === undefined ? '이텔릭 (선택안함)' : ts.fontStyle === 'normal' ? '보통' : '이텔릭'}
            >
              <FormatItalic fontSize="small" />
            </Button>
            {DECORATION_TOGGLE_OPTIONS.map((opt) => (
              <StyleToggleButton
                key={opt.field}
                icon={opt.icon}
                label={opt.label}
                active={
                  opt.field === 'outline'
                    ? ts.outline !== undefined ? ts.outline > 0 : undefined
                    : typeof ts[opt.field] === 'boolean' ? (ts[opt.field] as boolean) : undefined
                }
                disabled={textStyleDisabled}
                size="sm"
                className="py-4 border-0"
                colorValue={ts[opt.colorField]}
                colorOptions={styleToggleColors}
                onToggle={() => handleDecorationToggle(opt)}
                onColorChange={(v: string | undefined) => onTextStyleChange({ [opt.colorField]: v } as PartialTextStyle)}
              />
            ))}
          </ButtonGroup>
        </div>
        <div>
          <div className="flex items-center gap-2">
            <FieldLabel label="색상" />
            <Select
              disabled={textStyleDisabled}
              value={ts.color ?? NULL_VALUE}
              onValueChange={handleColorChange}
            >
              <SelectTrigger className="flex-1">
                <SelectValue>
                  {ts.color ?? '선택안함'}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {showUndefinedOption && <SelectItem value={NULL_VALUE}>선택안함</SelectItem>}
                {colorOptions.map((opt) => (
                  <SelectItem key={opt.name} value={opt.name}>
                    <span className="flex items-center gap-2">
                      <span
                        className="inline-block size-3 border border-border"
                        style={{ backgroundColor: cmykToHex(opt.cyan, opt.magenta, opt.yellow, opt.black) }}
                      />
                      {opt.name}
                    </span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {fieldErrors?.color && (
            <p className="text-sm text-destructive pl-7">{fieldErrors.color.join(', ')}</p>
          )}
        </div>
      </div>

      {/* 정렬 — 가로 / 세로 */}
      <div className="flex items-center gap-2">
        <FieldLabel label="정렬" />
        <ButtonGroup className="border">
          {TEXT_ALIGN_OPTIONS.map((opt) => (
            <Button
              key={opt.value}
              className="py-4 border-0"
              type="button"
              disabled={paragraphStyleDisabled}
              variant={ps.textAlign === undefined ? 'secondary' : ps.textAlign === opt.value ? 'default' : 'outline'}
              size="sm"
              onClick={() => handleTextAlignChange(opt.value)}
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
              disabled={paragraphStyleDisabled}
              variant={ps.verticalAlign === undefined ? 'secondary' : ps.verticalAlign === opt.value ? 'default' : 'outline'}
              size="sm"
              onClick={() => handleVerticalAlignChange(opt.value)}
              aria-label={opt.value}
            >
              {opt.icon}
            </Button>
          ))}
        </ButtonGroup>
      </div>

      <Separator />

      {/* 첫 줄 들여쓰기 | 행간 */}
      <div className="grid grid-cols-2 gap-4">
        <div className="flex items-center gap-2">
          <FieldLabel label="들여쓰기" />
          <UnitInput
            aria-label="첫 줄 들여쓰기 / 내어쓰기"
            disabled={paragraphStyleDisabled}
            value={paragraphStyleDisabled ? null : (ps.firstLineIndent ?? paragraphFieldDefault)}
            onChange={(e) => {
              const raw = e.target.value;
              if (raw === '') {
                onParagraphStyleChange({ firstLineIndent: undefined });
                return;
              }
              const v = Number(raw);
              if (!Number.isNaN(v)) onParagraphStyleChange({ firstLineIndent: Math.max(-100, v) });
            }}
            unit="mm"
            step={0.5}
            min={-100}
            maxDecimalDigits={2}
            showStepButtons2
            className="flex-1"
          />
        </div>
        <div className="flex items-center gap-2">
          <FieldLabel label="행간" />
          <UnitInput
            disabled={paragraphStyleDisabled}
            value={ps.lineGap != null ? lineGapToUi(ps.lineGap, ps.lineGapMode ?? 'ratio', lineGapBaseFontSizeMm) : null}
            onChange={(e) => {
              const raw = e.target.value;
              if (raw === '') {
                onParagraphStyleChange({ lineGap: undefined, lineGapMode: undefined });
                return;
              }
              const uiValue = Number(raw);
              if (Number.isNaN(uiValue)) return;
              const { lineGap, lineGapMode } = lineGapToStyle(uiValue);
              onParagraphStyleChange({ lineGap, lineGapMode });
            }}
            unit={labels.lineGap}
            step={1}
            maxDecimalDigits={2}
            showStepButtons2
            className="flex-1"
          />
        </div>
      </div>

      {/* 문단 여백 및 들여쓰기 (mm) */}
      <div className="grid grid-cols-2 gap-4">
        {(
          [
            { key: 'spaceBefore', label: '문단 앞 간격', min: 0 },
            { key: 'spaceAfter', label: '문단 뒤 간격', min: 0 },
            { key: 'leftIndent', label: '좌측 들여쓰기', min: 0 },
            { key: 'rightIndent', label: '우측 들여쓰기', min: 0 },
          ] as const
        ).map((item) => (
          <div key={item.key} className="flex items-center gap-2">
            <FieldLabel label={item.label} />
            <UnitInput
              aria-label={item.label}
              disabled={paragraphStyleDisabled}
              value={paragraphStyleDisabled ? null : (ps[item.key] ?? paragraphFieldDefault)}
              onChange={(e) => {
                const raw = e.target.value;
                if (raw === '') {
                  onParagraphStyleChange({ [item.key]: undefined });
                  return;
                }
                const v = Number(raw);
                if (!Number.isNaN(v)) onParagraphStyleChange({ [item.key]: Math.max(item.min, v) });
              }}
              unit="mm"
              step={0.5}
              min={item.min}
              maxDecimalDigits={2}
              showStepButtons2
              className="flex-1"
            />
          </div>
        ))}
      </div>

      <Separator />

      {/* 걸침표 — 행두 | 행말 */}
      <div className="grid grid-cols-2 gap-4">
        <div className="flex items-center gap-2">
          <FieldLabel label="행두걸침" />
          <Select
            disabled={paragraphStyleDisabled}
            value={hangingState.lineStart === undefined ? NULL_VALUE : String(hangingState.lineStart)}
            onValueChange={(value): void => {
              if (value === NULL_VALUE) {
                handleHangingLineStartChange(undefined);
                return;
              }
              handleHangingLineStartChange(value === 'true');
            }}
          >
            <SelectTrigger className="flex-1">
              <SelectValue>
                {hangingState.lineStart === undefined
                  ? '선택안함'
                  : (LINE_START_OPTIONS.find((o) => o.value === hangingState.lineStart)?.label ?? '선택안함')}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {showUndefinedOption && <SelectItem value={NULL_VALUE}>선택안함</SelectItem>}
              {LINE_START_OPTIONS.map((opt) => (
                <SelectItem key={String(opt.value)} value={String(opt.value)}>
                  <span className="flex items-center gap-2">
                    <opt.Icon size={18} />
                    <span>{opt.label}</span>
                  </span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex items-center gap-2">
          <FieldLabel label="행말걸침" />
          <Select
            disabled={paragraphStyleDisabled}
            value={hangingState.lineEnd === undefined ? NULL_VALUE : String(hangingState.lineEnd)}
            onValueChange={(value): void => {
              if (value === NULL_VALUE) {
                handleHangingLineEndChange(undefined);
                return;
              }
              const next: boolean | 'always' = value === 'true' ? true : value === 'always' ? 'always' : false;
              handleHangingLineEndChange(next);
            }}
          >
            <SelectTrigger className="flex-1">
              <SelectValue>
                {hangingState.lineEnd === undefined
                  ? '선택안함'
                  : (LINE_END_OPTIONS.find((o) => o.value === hangingState.lineEnd)?.label ?? '선택안함')}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {showUndefinedOption && <SelectItem value={NULL_VALUE}>선택안함</SelectItem>}
              {LINE_END_OPTIONS.map((opt) => (
                <SelectItem key={String(opt.value)} value={String(opt.value)}>
                  <span className="flex items-center gap-2">
                    <opt.Icon size={18} />
                    <span>{opt.label}</span>
                  </span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      {/* 워드랩 — 영문·숫자 단위 줄바꿈 */}
      <div className="flex items-center gap-2">
        <span className="text-xs text-muted-foreground shrink-0">워드랩</span>
        <Switch
          size="default"
          disabled={paragraphStyleDisabled}
          checked={ps.wordWrap === true}
          onCheckedChange={(checked) => handleWordWrapChange(checked)}
          aria-label="워드랩"
        />
      </div>

    </div>
  );
}