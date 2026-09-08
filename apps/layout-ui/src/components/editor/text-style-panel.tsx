/**
 * 글자/문단 스타일 편집 공통 패널.
 * text-style-dialog, document-setting-dialog, page-struct-dialog이
 * 동일한 UI를 공유하도록 추출한 controlled component.
 *
 * - `Partial<TextStyle>` / `Partial<ParagraphStyle>` 값을 받아 렌더링한다.
 * - `undefined` 필드는 "선택안함"으로 표시된다.
 * - 변경 시 해당 필드만 포함한 patch 객체를 `onTextStyleChange` / `onParagraphStyleChange`로 전달한다.
 */
import * as React from 'react';
import type { TextStyle, ParagraphStyle, TextAlign, VerticalAlign, HangingPunctuationConfig } from 'layout-element/react';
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
import {
  FONT_WEIGHT_OPTIONS,
  clampFontWeight,
  extractHangingState,
  mergeHangingState,
} from '@/components/editor/text-style';
import { cmykToHex } from '@/lib/cmyk-to-rgb';
import {
  FormatAlignCenter,
  FormatAlignJustify,
  FormatAlignLeft,
  FormatAlignRight,
  FormatBold,
  FormatIndentIncrease,
  FormatItalic,
  FormatLineSpacing,
  FormatQuote,
  FormatSize,
  Palette,
  SpaceBar,
  Title,
  VerticalAlignBottom,
  VerticalAlignCenter,
  VerticalAlignTop,
  WidthWide,
} from '@mui/icons-material';
import { LetterSpacingIcon } from '@/icons';
import { Separator } from '../ui/separator';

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
  { value: false, label: '없음' },
  { value: true, label: '표준' },
  { value: 'always' as const, label: '강제' },
] as const;

const LINE_START_OPTIONS = [
  { value: false, label: '없음' },
  { value: true, label: '켬' },
] as const;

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
  paragraphDisabled?: boolean;
  /** 필드 유효성 오류 (page-struct-dialog에서 사용) */
  fieldErrors?: Record<string, string[]>;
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
  paragraphDisabled,
  fieldErrors,
}: TextStylePanelProps): React.ReactElement {
  const textStyleDisabled = disabled;
  const paragraphStyleDisabled = paragraphDisabled ?? disabled;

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
    (value: boolean | 'always') => {
      const current = extractHangingState(ps.hangingPunctuation);
      const newLineEnd = current.lineEnd === value ? false : value;
      const newLineStart = current.lineStart === undefined ? false : current.lineStart;
      onParagraphStyleChange({ hangingPunctuation: mergeHangingState(newLineEnd, newLineStart) ?? false });
    },
    [ps.hangingPunctuation, onParagraphStyleChange],
  );

  const handleHangingLineStartChange = React.useCallback(
    (value: boolean) => {
      const current = extractHangingState(ps.hangingPunctuation);
      const newLineEnd = current.lineEnd === undefined ? false : current.lineEnd;
      const newLineStart = current.lineStart === value ? false : value;
      onParagraphStyleChange({ hangingPunctuation: mergeHangingState(newLineEnd, newLineStart) ?? false });
    },
    [ps.hangingPunctuation, onParagraphStyleChange],
  );

  return (
    <div className="flex flex-col gap-3">
      {/* 폰트 */}
      <div className="flex items-center gap-2">
        <Title fontSize="small" className="shrink-0 text-muted-foreground" />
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

      {/* 폰트 굵기 */}
      <div className="flex items-center gap-2">
        <FormatBold fontSize="small" className="shrink-0 text-muted-foreground" />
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
            {FONT_WEIGHT_OPTIONS.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {/* 글꼴 크기 | 행간 */}
      <div className="grid grid-cols-2 gap-4">
        <div className="flex items-center gap-2">
          <FormatSize fontSize="small" className="shrink-0 text-muted-foreground" />
          <UnitInput
            disabled={textStyleDisabled}
            value={ts.fontSize != null ? ts.fontSize : null}
            onChange={(e) => {
              const v = Number(e.target.value);
              onTextStyleChange({ fontSize: Number.isNaN(v) ? undefined : Math.max(1, v) });
            }}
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
            value={ps.lineGap != null ? ps.lineGap * 100 : null}
            onChange={(e) => {
              const v = Number(e.target.value);
              onParagraphStyleChange({ lineGap: Number.isNaN(v) ? undefined : Math.max(50, Math.min(300, v)) / 100 });
            }}
            unit="%"
            step={1}
            min={50}
            max={300}
            showStepButtons2
            className="flex-1"
          />
        </div>
      </div>

      {/* 자간 | 폭 비율 */}
      <div className="grid grid-cols-2 gap-4">
        <div className="flex items-center gap-2">
          <LetterSpacingIcon size={20} className="shrink-0 text-muted-foreground" />
          <UnitInput
            disabled={textStyleDisabled}
            value={ts.letterSpacing != null ? ts.letterSpacing * 100 : null}
            onChange={(e) => {
              const v = Number(e.target.value);
              onTextStyleChange({ letterSpacing: Number.isNaN(v) ? undefined : v / 100 });
            }}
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

      {/* 이탤릭 / 정렬 */}
      <ButtonGroup className="border rounded-lg grid grid-cols-8">
        <Button
          className="py-4 border-0"
          type="button"
          disabled={textStyleDisabled}
          variant={ts.fontStyle === undefined ? 'secondary' : ts.fontStyle === 'italic' ? 'default' : 'outline'}
          size="sm"
          onClick={handleFontStyleToggle}
          aria-label={ts.fontStyle === undefined ? '이탤릭 (선택안함)' : ts.fontStyle === 'normal' ? '보통' : '이탤릭'}
        >
          <FormatItalic fontSize="small" />
        </Button>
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

      <Separator />

      {/* 색상 */}
      <div className="flex items-center gap-2">
        <Palette fontSize="small" className="shrink-0 text-muted-foreground" />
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
      {fieldErrors?.color && (
        <p className="text-sm text-destructive pl-7">{fieldErrors.color.join(', ')}</p>
      )}

      <Separator />

      {/* 들여쓰기 | 자간 비율 */}
      <div className="grid grid-cols-2 gap-4">
        <div className="flex items-center gap-2">
          <FormatIndentIncrease fontSize="small" className="shrink-0 text-muted-foreground" />
          <UnitInput
            disabled={textStyleDisabled}
            value={ts.indent != null ? ts.indent * 100 : null}
            onChange={(e) => {
              const v = Number(e.target.value);
              onTextStyleChange({ indent: Number.isNaN(v) ? undefined : Math.max(0, Math.min(100, v)) / 100 });
            }}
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

      <Separator />

      {/* 걸침표 — 행말 */}
      <div className="flex items-center gap-2">
        <FormatQuote fontSize="small" className="shrink-0 text-muted-foreground" />
        <span className="text-sm text-muted-foreground w-16 shrink-0">행말걸침</span>
        <ButtonGroup className="border rounded-lg grid grid-cols-3">
          {LINE_END_OPTIONS.map((opt) => (
            <Button
              key={String(opt.value)}
              className="py-4 border-0 text-xs"
              type="button"
              disabled={paragraphStyleDisabled}
              variant={
                ps.hangingPunctuation === undefined
                  ? 'secondary'
                  : extractHangingState(ps.hangingPunctuation).lineEnd === opt.value
                    ? 'default'
                    : 'outline'
              }
              size="sm"
              onClick={() => handleHangingLineEndChange(opt.value)}
              aria-label={`행말 걸침 ${opt.label}`}
            >
              {opt.label}
            </Button>
          ))}
        </ButtonGroup>
      </div>

      {/* 걸침표 — 행두 */}
      <div className="flex items-center gap-2">
        <FormatQuote fontSize="small" className="shrink-0 text-muted-foreground" />
        <span className="text-sm text-muted-foreground w-16 shrink-0">행두걸침</span>
        <ButtonGroup className="border rounded-lg grid grid-cols-2">
          {LINE_START_OPTIONS.map((opt) => (
            <Button
              key={String(opt.value)}
              className="py-4 border-0 text-xs"
              type="button"
              disabled={paragraphStyleDisabled}
              variant={
                ps.hangingPunctuation === undefined
                  ? 'secondary'
                  : extractHangingState(ps.hangingPunctuation).lineStart === opt.value
                    ? 'default'
                    : 'outline'
              }
              size="sm"
              onClick={() => handleHangingLineStartChange(opt.value)}
              aria-label={`행두 걸침 ${opt.label}`}
            >
              {opt.label}
            </Button>
          ))}
        </ButtonGroup>
      </div>

    </div>
  );
}