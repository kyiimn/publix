/**
 * 글자/문단 스타일 편집 공통 패널.
 * text-style-dialog, page-setting-dialog, page-struct-dialog 등이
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
import { DEFAULT_FONT_SIZE, MAX_LIST_LEVEL, type TextStyle, type ParagraphStyle, type TextAlign, type VerticalAlign, type ListMarkerType, type ListMarkerAlign } from 'layout-element/react';
import {
  Button,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  UnitInput,
  cmykToHex,
  Separator,
} from '@publix/ui';
import { useUnits } from '../../contexts/unit-context';
import { useDocumentResources } from '../../contexts';
import { useEditorFeatures } from '../features/features-context';
import { getShortcutMetricSteps } from '../../lib/units';
import { AlignVerticalSpaceAround } from 'lucide-react';
import {
  FONT_WEIGHT_OPTIONS,
  clampFontWeight,
  extractHangingState,
  mergeHangingState,
  LIST_MARKER_OPTIONS,
  getActiveListStyle,
  isNumberedListStyle,
  updateListStartAt,
} from '../text-style/text-style';
import {
  FormatAlignCenter,
  FormatAlignJustify,
  FormatAlignLeft,
  FormatAlignRight,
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
  WordWrapOffIcon,
} from '../../icons';

type PartialTextStyle = Partial<TextStyle>;
type PartialParagraphStyle = Partial<ParagraphStyle>;

export type FontOption = { name: string };
export type ColorOption = { name: string; cyan: number; magenta: number; yellow: number; black: number };

const NULL_VALUE = '__null__';
const INHERIT_COLOR_VALUE = '__inherit__';

const FONT_STYLE_OPTIONS: ReadonlyArray<{ value: 'normal' | 'italic'; label: string }> = [
  { value: 'normal', label: '보통' },
  { value: 'italic', label: '이탤릭' },
];

const BOOLEAN_TOGGLE_OPTIONS: ReadonlyArray<{ value: 'false' | 'true'; label: string }> = [
  { value: 'false', label: '없음' },
  { value: 'true', label: '켬' },
];

const TEXT_ALIGN_OPTIONS: ReadonlyArray<{ value: TextAlign; label: string; icon: React.ReactElement }> = [
  { value: 'justify', label: '양쪽 정렬', icon: <FormatAlignJustify fontSize="small" /> },
  { value: 'left', label: '왼쪽 정렬', icon: <FormatAlignLeft fontSize="small" /> },
  { value: 'center', label: '가운데 정렬', icon: <FormatAlignCenter fontSize="small" /> },
  { value: 'right', label: '오른쪽 정렬', icon: <FormatAlignRight fontSize="small" /> },
];

const VERTICAL_ALIGN_OPTIONS: ReadonlyArray<{ value: VerticalAlign; label: string; icon: React.ReactElement }> = [
  { value: 'top', label: '위쪽 정렬', icon: <VerticalAlignTop fontSize="small" /> },
  { value: 'center', label: '가운데 정렬', icon: <VerticalAlignCenter fontSize="small" /> },
  { value: 'bottom', label: '아래쪽 정렬', icon: <VerticalAlignBottom fontSize="small" /> },
  { value: 'justify', label: '수직 균등 배치', icon: <AlignVerticalSpaceAround className="size-4" /> },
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

const WORD_WRAP_OPTIONS = [
  { value: false, label: '끔', Icon: WordWrapOffIcon },
  { value: true, label: '켬', Icon: WordWrapIcon },
] as const;

const DECORATION_COLOR_FIELDS: ReadonlyArray<{
  field: 'underlineColor' | 'breaklineColor' | 'outlineColor';
  label: string;
}> = [
  { field: 'underlineColor', label: '밑줄 색상' },
  { field: 'breaklineColor', label: '취소선 색상' },
  { field: 'outlineColor', label: '외곽선 색상' },
];

type FieldLabelProps = {
  /** 입력 컨트롤 왼쪽에 표시할 필드명 라벨 텍스트. */
  label: string;
  /** 연결할 입력 요소 ID */
  htmlFor?: string;
};

/**
 * 필드 라벨 — 입력 컨트롤 왼쪽에 표시할 텍스트 라벨.
 */
const FieldLabel = ({ label, htmlFor }: FieldLabelProps): React.ReactElement => (
  <label htmlFor={htmlFor} className="text-xs text-muted-foreground shrink-0 whitespace-nowrap">
    {label}
  </label>
);

type ColorSwatchLabelProps = {
  name: string;
  colorOptions: ColorOption[];
};

const ColorSwatchLabel = ({ name, colorOptions }: ColorSwatchLabelProps): React.ReactElement => {
  const matched = colorOptions.find((c) => c.name === name);
  if (!matched) return <span className="truncate">{name}</span>;
  return (
    <span className="flex items-center gap-1.5 min-w-0">
      <span
        className="inline-block size-3 shrink-0 border border-border"
        style={{ backgroundColor: cmykToHex(matched.cyan, matched.magenta, matched.yellow, matched.black) }}
      />
      <span className="truncate">{matched.name}</span>
    </span>
  );
};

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
   * 하위 호환을 위해 유지된다.
   */
  decorationSeed?: Pick<PartialTextStyle, 'underline' | 'breakline' | 'outline'>;
}

/**
 * 글자/문단 스타일 편집 공통 패널.
 * 문자 스타일과 문단 스타일을 분리하여 3열 DTP 레이아웃으로 렌더링한다.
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
  const { lists: listsFeatureEnabled } = useEditorFeatures();

  /** ±버튼 증감량(표시 단위) — 단축키 스텝과 동일 소스에서 파생 */
  const shortcutSteps = getShortcutMetricSteps(units);
  const fontSizeUiStep = fontSizeToUi(shortcutSteps.fontSize);
  const letterSpacingUiStep = letterSpacingToUi(shortcutSteps.letterSpacing);

  const idPrefix = React.useId();
  const [textStyleDisabled = false, paragraphStyleDisabled = disabled] = [disabled, textFrameDisabled] as const;
  const paragraphFieldDefault = emptyUndefinedParagraphFields ? null : 0;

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

  const handleFontStyleChange = React.useCallback(
    (value: string | null) => {
      const v = value ?? NULL_VALUE;
      if (v === NULL_VALUE) {
        onTextStyleChange({ fontStyle: undefined });
        return;
      }
      onTextStyleChange({ fontStyle: v as 'normal' | 'italic' });
    },
    [onTextStyleChange],
  );

  const handleBooleanTextDecorationChange = React.useCallback(
    (field: 'underline' | 'breakline', value: string | null) => {
      const v = value ?? NULL_VALUE;
      if (v === NULL_VALUE) {
        onTextStyleChange({ [field]: undefined } as PartialTextStyle);
        return;
      }
      onTextStyleChange({ [field]: v === 'true' } as PartialTextStyle);
    },
    [onTextStyleChange],
  );

  const handleDecorationColorChange = React.useCallback(
    (field: 'underlineColor' | 'breaklineColor' | 'outlineColor', value: string | null) => {
      const v = value ?? NULL_VALUE;
      if (v === NULL_VALUE) {
        onTextStyleChange({ [field]: undefined } as PartialTextStyle);
        return;
      }
      onTextStyleChange({ [field]: v === INHERIT_COLOR_VALUE ? '' : v } as PartialTextStyle);
    },
    [onTextStyleChange],
  );

  const handleTextAlignChange = React.useCallback(
    (value: string | null) => {
      const v = value ?? NULL_VALUE;
      onParagraphStyleChange({ textAlign: v === NULL_VALUE ? undefined : (v as TextAlign) });
    },
    [onParagraphStyleChange],
  );

  const handleVerticalAlignChange = React.useCallback(
    (value: string | null) => {
      const v = value ?? NULL_VALUE;
      onParagraphStyleChange({ verticalAlign: v === NULL_VALUE ? undefined : (v as VerticalAlign) });
    },
    [onParagraphStyleChange],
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
    (value: boolean | undefined) => {
      onParagraphStyleChange({ wordWrap: value });
    },
    [onParagraphStyleChange],
  );

  const hangingState = extractHangingState(ps.hangingPunctuation);
  const selectedLineStart = LINE_START_OPTIONS.find((o) => o.value === hangingState.lineStart);
  const selectedLineEnd = LINE_END_OPTIONS.find((o) => o.value === hangingState.lineEnd);
  const selectedTextAlign = TEXT_ALIGN_OPTIONS.find((o) => o.value === ps.textAlign);
  const selectedVerticalAlign = VERTICAL_ALIGN_OPTIONS.find((o) => o.value === ps.verticalAlign);
  const selectedWordWrap = WORD_WRAP_OPTIONS.find((o) => o.value === ps.wordWrap);

  return (
    <div className="flex flex-col gap-3">
      {/* ── 문자 스타일 ── */}
      <div className="flex flex-col gap-2">
        <h4 className="text-xs font-semibold text-foreground">문자</h4>
        <div className="grid grid-cols-3 gap-x-3 gap-y-2">
          {/* 1행: 글꼴 | 굵기 | 기울임 */}
          <div className="flex flex-col gap-1 min-w-0">
            <div className="flex items-center gap-2 min-w-0">
              <FieldLabel label="글꼴" />
              <Select
                disabled={textStyleDisabled}
                value={ts.fontFamily ?? NULL_VALUE}
                onValueChange={handleFontFamilyChange}
              >
                <SelectTrigger className="flex-1 min-w-0">
                  <SelectValue>
                    <span className="truncate">{ts.fontFamily ?? '선택안함'}</span>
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
              <p className="text-xs text-destructive pl-7">{fieldErrors.fontFamily.join(', ')}</p>
            )}
          </div>

          <div className="flex items-center gap-2 min-w-0">
            <FieldLabel label="굵기" />
            <Select
              disabled={textStyleDisabled}
              value={ts.fontWeight !== undefined ? String(clampFontWeight(ts.fontWeight) ?? ts.fontWeight) : NULL_VALUE}
              onValueChange={handleFontWeightChange}
            >
              <SelectTrigger className="flex-1 min-w-0">
                <SelectValue>
                  <span className="truncate">
                    {ts.fontWeight !== undefined
                      ? (FONT_WEIGHT_OPTIONS.find((o) => o.value === String(clampFontWeight(ts.fontWeight) ?? ts.fontWeight))?.label ?? '400 (Regular)')
                      : '선택안함'}
                  </span>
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

          <div className="flex items-center gap-2 min-w-0">
            <FieldLabel label="기울임" />
            <Select
              disabled={textStyleDisabled}
              value={ts.fontStyle ?? NULL_VALUE}
              onValueChange={handleFontStyleChange}
            >
              <SelectTrigger className="flex-1 min-w-0">
                <SelectValue>
                  {ts.fontStyle === undefined
                    ? '선택안함'
                    : (FONT_STYLE_OPTIONS.find((o) => o.value === ts.fontStyle)?.label ?? '선택안함')}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {showUndefinedOption && <SelectItem value={NULL_VALUE}>선택안함</SelectItem>}
                {FONT_STYLE_OPTIONS.map((opt) => (
                  <SelectItem key={opt.value} value={opt.value}>
                    {opt.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* 2행: 글자크기 | 자간 | 장평 */}
          <div className="flex items-center gap-2 min-w-0">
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
              className="flex-1 min-w-0"
            />
          </div>

          <div className="flex items-center gap-2 min-w-0">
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
              className="flex-1 min-w-0"
            />
          </div>

          <div className="flex items-center gap-2 min-w-0">
            <FieldLabel label="장평" />
            <UnitInput
              disabled={textStyleDisabled}
              value={ts.widthRatio != null ? ts.widthRatio * 100 : null}
              onChange={(e) => {
                const raw = e.target.value;
                if (raw === '') {
                  onTextStyleChange({ widthRatio: undefined });
                  return;
                }
                const v = Number(raw);
                if (!Number.isNaN(v)) {
                  onTextStyleChange({ widthRatio: Math.max(10, Math.min(200, v)) / 100 });
                }
              }}
              unit="%"
              step={1}
              min={10}
              max={200}
              showStepButtons2
              className="flex-1 min-w-0"
            />
          </div>

          {/* 3행: 공백비율 | 색상 | (빈 칸) */}
          <div className="flex items-center gap-2 min-w-0">
            <FieldLabel label="공백비율" />
            <UnitInput
              disabled={textStyleDisabled}
              value={ts.spaceRatio != null ? ts.spaceRatio * 100 : null}
              onChange={(e) => {
                const raw = e.target.value;
                if (raw === '') {
                  onTextStyleChange({ spaceRatio: undefined });
                  return;
                }
                const v = Number(raw);
                if (!Number.isNaN(v)) {
                  onTextStyleChange({ spaceRatio: Math.max(5, Math.min(100, v)) / 100 });
                }
              }}
              unit="%"
              step={1}
              min={5}
              max={100}
              showStepButtons2
              className="flex-1 min-w-0"
            />
          </div>

          <div className="flex flex-col gap-1 min-w-0">
            <div className="flex items-center gap-2 min-w-0">
              <FieldLabel label="색상" />
              <Select
                disabled={textStyleDisabled}
                value={ts.color ?? NULL_VALUE}
                onValueChange={handleColorChange}
              >
                <SelectTrigger className="flex-1 min-w-0">
                  <SelectValue>
                    {ts.color ? <ColorSwatchLabel name={ts.color} colorOptions={colorOptions} /> : '선택안함'}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {showUndefinedOption && <SelectItem value={NULL_VALUE}>선택안함</SelectItem>}
                  {colorOptions.map((opt) => (
                    <SelectItem key={opt.name} value={opt.name}>
                      <ColorSwatchLabel name={opt.name} colorOptions={colorOptions} />
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {fieldErrors?.color && (
              <p className="text-xs text-destructive pl-7">{fieldErrors.color.join(', ')}</p>
            )}
          </div>

          <div aria-hidden="true" />

          {/* 4행: 밑줄 | 취소선 | 외곽선(굵기) */}
          {(
            [
              { field: 'underline', label: '밑줄' },
              { field: 'breakline', label: '취소선' },
            ] as const
          ).map((item) => {
            const val = ts[item.field];
            return (
              <div key={item.field} className="flex items-center gap-2 min-w-0">
                <FieldLabel label={item.label} />
                <Select
                  disabled={textStyleDisabled}
                  value={val === undefined ? NULL_VALUE : String(val)}
                  onValueChange={(v) => handleBooleanTextDecorationChange(item.field, v)}
                >
                  <SelectTrigger className="flex-1 min-w-0">
                    <SelectValue>
                      {val === undefined
                        ? '선택안함'
                        : (BOOLEAN_TOGGLE_OPTIONS.find((o) => o.value === String(val))?.label ?? '선택안함')}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {showUndefinedOption && <SelectItem value={NULL_VALUE}>선택안함</SelectItem>}
                    {BOOLEAN_TOGGLE_OPTIONS.map((opt) => (
                      <SelectItem key={opt.value} value={opt.value}>
                        {opt.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            );
          })}

          <div className="flex items-center gap-2 min-w-0">
            <FieldLabel label="외곽선" htmlFor={`${idPrefix}-outline`} />
            <UnitInput
              id={`${idPrefix}-outline`}
              disabled={textStyleDisabled}
              value={ts.outline ?? null}
              onChange={(e) => {
                const raw = e.target.value;
                if (raw === '') {
                  onTextStyleChange({ outline: undefined });
                  return;
                }
                const v = Number(raw);
                if (!Number.isNaN(v)) {
                  onTextStyleChange({ outline: Math.max(0, Math.min(0.1, v)) });
                }
              }}
              unit="em"
              step={0.01}
              min={0}
              max={0.1}
              maxDecimalDigits={3}
              showStepButtons2
              className="flex-1 min-w-0"
            />
          </div>

          {/* 5행: 밑줄 색상 | 취소선 색상 | 외곽선 색상 */}
          {DECORATION_COLOR_FIELDS.map((item) => {
            const rawVal = ts[item.field];
            const selectVal = rawVal === undefined ? NULL_VALUE : rawVal === '' ? INHERIT_COLOR_VALUE : rawVal;
            return (
              <div key={item.field} className="flex items-center gap-2 min-w-0">
                <FieldLabel label={item.label} />
                <Select
                  disabled={textStyleDisabled}
                  value={selectVal}
                  onValueChange={(v) => handleDecorationColorChange(item.field, v)}
                >
                  <SelectTrigger className="flex-1 min-w-0">
                    <SelectValue>
                      {rawVal === undefined ? (
                        '선택안함'
                      ) : rawVal === '' ? (
                        '글자색 따름'
                      ) : (
                        <ColorSwatchLabel name={rawVal} colorOptions={colorOptions} />
                      )}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {showUndefinedOption && <SelectItem value={NULL_VALUE}>선택안함</SelectItem>}
                    <SelectItem value={INHERIT_COLOR_VALUE}>글자색 따름</SelectItem>
                    {colorOptions.map((opt) => (
                      <SelectItem key={opt.name} value={opt.name}>
                        <ColorSwatchLabel name={opt.name} colorOptions={colorOptions} />
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            );
          })}
        </div>
      </div>

      <Separator />

      {/* ── 문단 스타일 ── */}
      <div className="flex flex-col gap-2">
        <h4 className="text-xs font-semibold text-foreground">문단</h4>
        <div className="grid grid-cols-3 gap-x-3 gap-y-2">
          {/* 1행: 가로 정렬 | 세로 정렬 | 행간 */}
          <div className="flex items-center gap-2 min-w-0">
            <FieldLabel label="가로 정렬" />
            <Select
              disabled={paragraphStyleDisabled}
              value={ps.textAlign ?? NULL_VALUE}
              onValueChange={handleTextAlignChange}
            >
              <SelectTrigger className="flex-1 min-w-0">
                <SelectValue>
                  {selectedTextAlign ? (
                    <span className="flex items-center gap-1.5 min-w-0">
                      {selectedTextAlign.icon}
                      <span className="truncate">{selectedTextAlign.label}</span>
                    </span>
                  ) : (
                    '선택안함'
                  )}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {showUndefinedOption && <SelectItem value={NULL_VALUE}>선택안함</SelectItem>}
                {TEXT_ALIGN_OPTIONS.map((opt) => (
                  <SelectItem key={opt.value} value={opt.value}>
                    <span className="flex items-center gap-2">
                      {opt.icon}
                      <span>{opt.label}</span>
                    </span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="flex items-center gap-2 min-w-0">
            <FieldLabel label="세로 정렬" />
            <Select
              disabled={paragraphStyleDisabled}
              value={ps.verticalAlign ?? NULL_VALUE}
              onValueChange={handleVerticalAlignChange}
            >
              <SelectTrigger className="flex-1 min-w-0">
                <SelectValue>
                  {selectedVerticalAlign ? (
                    <span className="flex items-center gap-1.5 min-w-0">
                      {selectedVerticalAlign.icon}
                      <span className="truncate">{selectedVerticalAlign.label}</span>
                    </span>
                  ) : (
                    '선택안함'
                  )}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {showUndefinedOption && <SelectItem value={NULL_VALUE}>선택안함</SelectItem>}
                {VERTICAL_ALIGN_OPTIONS.map((opt) => (
                  <SelectItem key={opt.value} value={opt.value}>
                    <span className="flex items-center gap-2">
                      {opt.icon}
                      <span>{opt.label}</span>
                    </span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="flex items-center gap-2 min-w-0">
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
              className="flex-1 min-w-0"
            />
          </div>

          {/* 2행: 좌측 들여쓰기 | 우측 들여쓰기 | 첫 줄 들여쓰기 */}
          {(
            [
              { key: 'leftIndent', label: '좌측 들여쓰기', min: 0 },
              { key: 'rightIndent', label: '우측 들여쓰기', min: 0 },
              { key: 'firstLineIndent', label: '첫 줄 들여쓰기', min: -100 },
            ] as const
          ).map((item) => (
            <div key={item.key} className="flex items-center gap-2 min-w-0">
              <FieldLabel label={item.label} htmlFor={`${idPrefix}-${item.key}`} />
              <UnitInput
                id={`${idPrefix}-${item.key}`}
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
                className="flex-1 min-w-0"
              />
            </div>
          ))}

          {/* 3행: 문단 앞 간격 | 문단 뒤 간격 | (빈 칸) */}
          {(
            [
              { key: 'spaceBefore', label: '문단 앞 간격', min: 0 },
              { key: 'spaceAfter', label: '문단 뒤 간격', min: 0 },
            ] as const
          ).map((item) => (
            <div key={item.key} className="flex items-center gap-2 min-w-0">
              <FieldLabel label={item.label} htmlFor={`${idPrefix}-${item.key}`} />
              <UnitInput
                id={`${idPrefix}-${item.key}`}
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
                className="flex-1 min-w-0"
              />
            </div>
          ))}

          <div aria-hidden="true" />

          {/* 4행: 행두걸침 | 행말걸침 | 워드랩 */}
          <div className="flex items-center gap-2 min-w-0">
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
              <SelectTrigger className="flex-1 min-w-0">
                <SelectValue>
                  {selectedLineStart ? (
                    <span className="flex items-center gap-1.5 min-w-0">
                      <selectedLineStart.Icon size={18} />
                      <span className="truncate">{selectedLineStart.label}</span>
                    </span>
                  ) : (
                    '선택안함'
                  )}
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

          <div className="flex items-center gap-2 min-w-0">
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
              <SelectTrigger className="flex-1 min-w-0">
                <SelectValue>
                  {selectedLineEnd ? (
                    <span className="flex items-center gap-1.5 min-w-0">
                      <selectedLineEnd.Icon size={18} />
                      <span className="truncate">{selectedLineEnd.label}</span>
                    </span>
                  ) : (
                    '선택안함'
                  )}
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

          <div className="flex items-center gap-2 min-w-0">
            <FieldLabel label="워드랩" />
            <Select
              disabled={paragraphStyleDisabled}
              value={ps.wordWrap === undefined ? NULL_VALUE : String(ps.wordWrap)}
              onValueChange={(value): void => {
                if (value === NULL_VALUE) {
                  handleWordWrapChange(undefined);
                  return;
                }
                handleWordWrapChange(value === 'true');
              }}
            >
              <SelectTrigger className="flex-1 min-w-0">
                <SelectValue>
                  {selectedWordWrap ? (
                    <span className="flex items-center gap-1.5 min-w-0">
                      <selectedWordWrap.Icon size={16} />
                      <span className="truncate">{selectedWordWrap.label}</span>
                    </span>
                  ) : (
                    '선택안함'
                  )}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {showUndefinedOption && <SelectItem value={NULL_VALUE}>선택안함</SelectItem>}
                {WORD_WRAP_OPTIONS.map((opt) => (
                  <SelectItem key={String(opt.value)} value={String(opt.value)}>
                    <span className="flex items-center gap-2">
                      <opt.Icon size={16} />
                      <span>{opt.label}</span>
                    </span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
        {listsFeatureEnabled && (
          <ListStyleControls
            disabled={paragraphStyleDisabled}
            listStyle={ps.listStyle}
            colorOptions={colorOptions}
            idPrefix={idPrefix}
            clearAsUndefined={showUndefinedOption}
            onChange={(nextListStyle): void => {
              onParagraphStyleChange({ listStyle: nextListStyle });
            }}
          />
        )}
      </div>
    </div>
  );
}

const LIST_MARKER_ALIGN_OPTIONS: readonly { value: ListMarkerAlign; label: string }[] = [
  { value: 'left', label: '좌측' },
  { value: 'center', label: '가운데' },
  { value: 'right', label: '우측' },
];

const ListStyleControls = ({
  disabled,
  listStyle,
  colorOptions,
  idPrefix,
  clearAsUndefined,
  onChange,
}: {
  disabled: boolean;
  listStyle: ParagraphStyle['listStyle'];
  colorOptions: ColorOption[];
  idPrefix: string;
  clearAsUndefined: boolean;
  onChange: (next: ParagraphStyle['listStyle']) => void;
}): React.ReactElement => {
  const docResources = useDocumentResources();
  const activeListStyle = getActiveListStyle(listStyle);
  const activeType = activeListStyle?.type;
  const activeLevel = activeListStyle?.level ?? 0;
  const isNumbered = isNumberedListStyle(activeListStyle);
  const selectedTypeLabel = activeType
    ? (LIST_MARKER_OPTIONS.find((o) => o.value === activeType)?.label ?? activeType)
    : '없음';
  const markerAlignValue = activeListStyle?.markerAlign ?? 'left';
  const selectedMarkerAlignLabel =
    LIST_MARKER_ALIGN_OPTIONS.find((o) => o.value === markerAlignValue)?.label ?? '좌측';
  const markerColorValue = activeListStyle?.markerStyle?.color ?? NULL_VALUE;
  const selectedMarkerColorLabel =
    markerColorValue === NULL_VALUE
      ? '본문 상속'
      : (colorOptions.find((c) => c.name === markerColorValue)?.name ?? markerColorValue);
  const isMarkerBold = (activeListStyle?.markerStyle?.fontWeight ?? 400) >= 700;

  return (
    <div className="mt-2 pt-2 border-t border-border/60 grid grid-cols-3 gap-2">
      <div className="flex items-center gap-2 min-w-0">
        <FieldLabel label="목록" htmlFor={`${idPrefix}-list-type`} />
        <Select
          disabled={disabled}
          value={activeType ?? NULL_VALUE}
          onValueChange={(value): void => {
            if (value === NULL_VALUE) {
              onChange(clearAsUndefined ? undefined : { type: 'none' });
              return;
            }
            const nextType = value as ListMarkerType;
            onChange({
              ...activeListStyle,
              type: nextType,
            });
          }}
        >
          <SelectTrigger id={`${idPrefix}-list-type`} className="flex-1 min-w-0">
            <SelectValue>{selectedTypeLabel}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={NULL_VALUE}>없음</SelectItem>
            {LIST_MARKER_OPTIONS.map((opt) => (
              <SelectItem key={opt.value} value={opt.value}>
                {opt.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="flex items-center gap-1.5 min-w-0">
        <FieldLabel label="단계" />
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-label="목록 단계 감소"
          disabled={disabled || !activeListStyle || activeLevel <= 0}
          onClick={(): void => {
            if (!activeListStyle) return;
            onChange({ ...activeListStyle, level: Math.max(0, activeLevel - 1) });
          }}
        >
          -
        </Button>
        <span className="text-xs tabular-nums min-w-[1.5rem] text-center">
          {activeListStyle ? activeLevel + 1 : '-'}
        </span>
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-label="목록 단계 증가"
          disabled={disabled || !activeListStyle || activeLevel >= MAX_LIST_LEVEL}
          onClick={(): void => {
            if (!activeListStyle) return;
            onChange({ ...activeListStyle, level: Math.min(MAX_LIST_LEVEL, activeLevel + 1) });
          }}
        >
          +
        </Button>
      </div>

      <div className="flex items-center gap-2 min-w-0">
        <FieldLabel label="마커 정렬" />
        <Select
          disabled={disabled || !activeListStyle}
          value={markerAlignValue}
          onValueChange={(value): void => {
            if (!activeListStyle) return;
            onChange({ ...activeListStyle, markerAlign: value as ListMarkerAlign });
          }}
        >
          <SelectTrigger className="flex-1 min-w-0">
            <SelectValue>{selectedMarkerAlignLabel}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {LIST_MARKER_ALIGN_OPTIONS.map((opt) => (
              <SelectItem key={opt.value} value={opt.value}>
                {opt.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {activeType === 'bullet' && activeListStyle && (
        <div className="flex items-center gap-2 min-w-0">
          <FieldLabel label="기호 문자" htmlFor={`${idPrefix}-list-bullet-char`} />
          <Input
            id={`${idPrefix}-list-bullet-char`}
            disabled={disabled}
            value={activeListStyle.bulletChar ?? ''}
            placeholder="•"
            maxLength={4}
            onChange={(e): void => {
              const v = e.target.value;
              if (v === '') {
                const { bulletChar: _omit, ...rest } = activeListStyle;
                onChange(rest);
              } else {
                onChange({ ...activeListStyle, bulletChar: v });
              }
            }}
            className="flex-1 min-w-0 h-7 text-xs"
          />
        </div>
      )}

      {activeListStyle && (
        <>
          <div className="flex items-center gap-2 min-w-0">
            <FieldLabel label="목록 폭" htmlFor={`${idPrefix}-list-indent-mm`} />
            <UnitInput
              id={`${idPrefix}-list-indent-mm`}
              disabled={disabled}
              value={activeListStyle.indentMm ?? null}
              onChange={(e): void => {
                const raw = e.target.value;
                if (raw === '') {
                  const { indentMm: _omit, ...rest } = activeListStyle;
                  onChange(rest);
                  return;
                }
                const v = Number(raw);
                if (!Number.isNaN(v) && v >= 0) {
                  onChange({ ...activeListStyle, indentMm: v });
                }
              }}
              unit="mm"
              step={0.5}
              min={0}
              maxDecimalDigits={2}
              className="flex-1 min-w-0"
            />
          </div>
          <div className="flex items-center gap-2 min-w-0">
            <FieldLabel label="마커 간격" htmlFor={`${idPrefix}-list-gap-mm`} />
            <UnitInput
              id={`${idPrefix}-list-gap-mm`}
              disabled={disabled}
              value={activeListStyle.gapMm ?? null}
              onChange={(e): void => {
                const raw = e.target.value;
                if (raw === '') {
                  const { gapMm: _omit, ...rest } = activeListStyle;
                  onChange(rest);
                  return;
                }
                const v = Number(raw);
                if (!Number.isNaN(v) && v >= 0) {
                  onChange({ ...activeListStyle, gapMm: v });
                }
              }}
              unit="mm"
              step={0.5}
              min={0}
              maxDecimalDigits={2}
              className="flex-1 min-w-0"
            />
          </div>
        </>
      )}

      {isNumbered && activeListStyle && (
        <>
          <div className="flex items-center gap-2 min-w-0">
            <FieldLabel label="계층 번호" />
            <Button
              type="button"
              variant={activeListStyle.hierarchical ? 'default' : 'outline'}
              size="sm"
              disabled={disabled}
              onClick={(): void => {
                onChange({ ...activeListStyle, hierarchical: !activeListStyle.hierarchical });
              }}
            >
              {activeListStyle.hierarchical ? '1.1. 사용' : '단일 번호'}
            </Button>
          </div>
          <div className="flex items-center gap-2 min-w-0">
            <FieldLabel label="시작 번호" htmlFor={`${idPrefix}-list-start-at`} />
            <UnitInput
              id={`${idPrefix}-list-start-at`}
              disabled={disabled}
              value={activeListStyle.startAt ?? null}
              onChange={(e): void => {
                const next = updateListStartAt(activeListStyle, e.target.value);
                if (next) onChange(next);
              }}
              unit=""
              step={1}
              min={1}
              maxDecimalDigits={0}
              className="flex-1 min-w-0"
            />
          </div>
          <div className="flex items-center gap-2 min-w-0">
            <FieldLabel label="번호 포맷" htmlFor={`${idPrefix}-list-format`} />
            <Input
              id={`${idPrefix}-list-format`}
              disabled={disabled}
              value={activeListStyle.format ?? ''}
              placeholder="{n}."
              maxLength={16}
              onChange={(e): void => {
                const v = e.target.value;
                if (v === '') {
                  const { format: _omit, ...rest } = activeListStyle;
                  onChange(rest);
                } else {
                  onChange({ ...activeListStyle, format: v });
                }
              }}
              className="flex-1 min-w-0 h-7 text-xs"
            />
          </div>
        </>
      )}

      {activeListStyle && (
        <>
          <div className="flex items-center gap-2 min-w-0">
            <FieldLabel label="마커 색상" htmlFor={`${idPrefix}-list-marker-color`} />
            <Select
              disabled={disabled}
              value={markerColorValue}
              onValueChange={(value): void => {
                const nextMarkerStyle = { ...(activeListStyle.markerStyle ?? {}) };
                if (value === null || value === NULL_VALUE) {
                  delete nextMarkerStyle.color;
                } else {
                  nextMarkerStyle.color = value;
                }
                if (Object.keys(nextMarkerStyle).length === 0) {
                  const { markerStyle: _omit, ...rest } = activeListStyle;
                  onChange(rest);
                } else {
                  onChange({ ...activeListStyle, markerStyle: nextMarkerStyle });
                }
              }}
            >
              <SelectTrigger id={`${idPrefix}-list-marker-color`} className="flex-1 min-w-0">
                <SelectValue>{selectedMarkerColorLabel}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NULL_VALUE}>본문 상속</SelectItem>
                {colorOptions.map((c) => (
                  <SelectItem key={c.name} value={c.name}>
                    {c.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex items-center gap-2 min-w-0">
            <FieldLabel label="마커 굵기" />
            <Button
              type="button"
              variant={isMarkerBold ? 'default' : 'outline'}
              size="sm"
              disabled={disabled}
              onClick={(): void => {
                const nextMarkerStyle = { ...(activeListStyle.markerStyle ?? {}) };
                if (isMarkerBold) {
                  delete nextMarkerStyle.fontWeight;
                } else {
                  nextMarkerStyle.fontWeight = 700;
                }
                if (Object.keys(nextMarkerStyle).length === 0) {
                  const { markerStyle: _omit, ...rest } = activeListStyle;
                  onChange(rest);
                } else {
                  onChange({ ...activeListStyle, markerStyle: nextMarkerStyle });
                }
              }}
            >
              {isMarkerBold ? '굵게' : '보통'}
            </Button>
          </div>
          {isNumbered && (
            <div className="col-span-3 flex items-center gap-2 min-w-0">
              <FieldLabel label="목록 이름" htmlFor={`${idPrefix}-list-name`} />
              {docResources.lists.length > 0 && (
                <Select
                  disabled={disabled}
                  value={activeListStyle.listName ?? NULL_VALUE}
                  onValueChange={(value): void => {
                    if (value === null || value === NULL_VALUE) {
                      const { listName: _omit, ...rest } = activeListStyle;
                      onChange(rest);
                    } else {
                      onChange({ ...activeListStyle, listName: value });
                    }
                  }}
                >
                  <SelectTrigger className="w-36 min-w-0">
                    <SelectValue>{activeListStyle.listName ?? '[지역 목록]'}</SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NULL_VALUE}>[지역 목록]</SelectItem>
                    {docResources.lists.map((l) => (
                      <SelectItem key={l.name} value={l.name}>
                        {l.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
              <Input
                id={`${idPrefix}-list-name`}
                disabled={disabled}
                value={activeListStyle.listName ?? ''}
                placeholder="지역 목록 (비움) 또는 시퀀스명"
                onChange={(e): void => {
                  const v = e.target.value;
                  if (v.trim() === '') {
                    const { listName: _omit, ...rest } = activeListStyle;
                    onChange(rest);
                  } else {
                    onChange({ ...activeListStyle, listName: v });
                  }
                }}
                className="flex-1 min-w-0 h-7 text-xs"
              />
              {docResources.openDefineListsDialog && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={disabled}
                  onClick={docResources.openDefineListsDialog}
                >
                  목록 정의...
                </Button>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
