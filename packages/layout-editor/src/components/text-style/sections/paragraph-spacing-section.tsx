import * as React from 'react';
import {
  DEFAULT_FONT_SIZE,
  type TextAlign,
  type VerticalAlign,
} from 'layout-element/react';
import {
  ToggleGroup,
  ToggleGroupItem,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  UnitInput,
} from '@publix/ui';
import {
  FormatAlignCenter,
  FormatAlignJustify,
  FormatAlignLeft,
  FormatAlignRight,
  VerticalAlignBottom,
  VerticalAlignCenter,
  VerticalAlignTop,
} from '@mui/icons-material';
import { AlignVerticalSpaceAround } from 'lucide-react';
import { useUnits } from '../../../contexts/unit-context';
import type { PartialParagraphStyle } from '../text-style';
import { FieldLabel, type CommonSectionProps } from './section-shared';

const TEXT_ALIGN_OPTIONS: ReadonlyArray<{ value: TextAlign; label: string; icon: React.ReactElement }> = [
  { value: 'justify', label: '양쪽 정렬', icon: <FormatAlignJustify fontSize="small" /> },
  { value: 'left', label: '왼쪽 정렬', icon: <FormatAlignLeft fontSize="small" /> },
  { value: 'center', label: '가로 가운데 정렬', icon: <FormatAlignCenter fontSize="small" /> },
  { value: 'right', label: '오른쪽 정렬', icon: <FormatAlignRight fontSize="small" /> },
];

const VERTICAL_ALIGN_OPTIONS: ReadonlyArray<{ value: VerticalAlign; label: string; icon: React.ReactElement }> = [
  { value: 'top', label: '위쪽 정렬', icon: <VerticalAlignTop fontSize="small" /> },
  { value: 'center', label: '세로 가운데 정렬', icon: <VerticalAlignCenter fontSize="small" /> },
  { value: 'bottom', label: '아래쪽 정렬', icon: <VerticalAlignBottom fontSize="small" /> },
  { value: 'justify', label: '수직 균등 배치', icon: <AlignVerticalSpaceAround className="size-4" /> },
];

const INDENT_FIELDS = [
  { key: 'leftIndent', label: '좌측 들여쓰기', min: 0 },
  { key: 'rightIndent', label: '우측 들여쓰기', min: 0 },
  { key: 'firstLineIndent', label: '첫 줄 들여쓰기', min: -100 },
] as const;

const SPACING_FIELDS = [
  { key: 'spaceBefore', label: '단락 앞 간격', min: 0 },
  { key: 'spaceAfter', label: '단락 뒤 간격', min: 0 },
] as const;

export type ParagraphSpacingSectionProps = CommonSectionProps & {
  paragraphStyle: PartialParagraphStyle;
  onParagraphStyleChange: (patch: PartialParagraphStyle) => void;
  /** 행간 크로스도메인 변환 기준 글자크기 (mm). 없으면 엔진 기본값 */
  baseFontSizeMm?: number;
  /** undefined 들여쓰기/간격 필드를 0 대신 빈 값으로 표시 */
  emptyUndefinedParagraphFields?: boolean;
  /** 'all' (기본): 전체, 'core': 정렬+행간, 'indents': 들여쓰기+앞뒤간격 */
  scope?: 'all' | 'core' | 'indents';
  /** 각주 편집 등 세로 정렬 비지원 표면에서 세로 정렬만 비활성화한다. */
  verticalAlignDisabled?: boolean;
};

/**
 * 문단 들여쓰기 및 간격 섹션 — 가로/세로 정렬(ToggleGroup)·행간·들여쓰기·문단 앞뒤 간격.
 */
export const ParagraphSpacingSection = ({
  paragraphStyle: ps,
  onParagraphStyleChange,
  baseFontSizeMm = DEFAULT_FONT_SIZE,
  emptyUndefinedParagraphFields = false,
  scope = 'all',
  verticalAlignDisabled = false,
  disabled = false,
  allowUnset = false,
  layout = 'form',
  idPrefix,
}: ParagraphSpacingSectionProps): React.ReactElement => {
  const { labels, lineGapToUi, lineGapToStyle } = useUnits();
  const paragraphFieldDefault = emptyUndefinedParagraphFields ? null : 0;
  const showCore = scope === 'all' || scope === 'core';
  const showIndents = scope === 'all' || scope === 'indents';

  const gridClass = layout === 'compact' ? 'grid grid-cols-1 gap-2' : 'grid grid-cols-2 gap-x-4 gap-y-2.5';

  return (
    <div className="flex flex-col gap-3">
      {showCore && (
        <div className="flex flex-col gap-2.5">
          <div className={layout === 'compact' ? 'flex flex-col gap-2' : 'grid grid-cols-2 gap-x-4 gap-y-2'}>
            {/* 가로 정렬 ToggleGroup */}
            <div className="flex items-center justify-start gap-2 min-w-0">
              <FieldLabel label="가로 정렬" className="w-20" />
              <ToggleGroup
                multiple={false}
                variant="outline"
                spacing={0}
                disabled={disabled || verticalAlignDisabled}
                value={ps.textAlign ? [ps.textAlign] : []}
                onValueChange={(next): void => {
                  const picked = next[0] as TextAlign | undefined;
                  if (picked === undefined) {
                    if (allowUnset) onParagraphStyleChange({ textAlign: undefined });
                    return;
                  }
                  onParagraphStyleChange({ textAlign: picked });
                }}
              >
                {TEXT_ALIGN_OPTIONS.map((opt) => (
                  <Tooltip key={opt.value}>
                    <TooltipTrigger
                      render={(props) => (
                        <ToggleGroupItem
                          {...props}
                          value={opt.value}
                          aria-label={opt.label}
                          className="h-6 w-6 px-0"
                        >
                          {opt.icon}
                        </ToggleGroupItem>
                      )}
                    />
                    <TooltipContent>{opt.label}</TooltipContent>
                  </Tooltip>
                ))}
              </ToggleGroup>
            </div>

            {/* 세로 정렬 ToggleGroup */}
            <div className="flex items-center justify-start gap-2 min-w-0">
              <FieldLabel label="세로 정렬" className="w-20" />
              <ToggleGroup
                multiple={false}
                variant="outline"
                spacing={0}
                disabled={disabled || verticalAlignDisabled}
                value={ps.verticalAlign ? [ps.verticalAlign] : []}
                onValueChange={(next): void => {
                  const picked = next[0] as VerticalAlign | undefined;
                  if (picked === undefined) {
                    if (allowUnset) onParagraphStyleChange({ verticalAlign: undefined });
                    return;
                  }
                  onParagraphStyleChange({ verticalAlign: picked });
                }}
              >
                {VERTICAL_ALIGN_OPTIONS.map((opt) => (
                  <Tooltip key={opt.value}>
                    <TooltipTrigger
                      render={(props) => (
                        <ToggleGroupItem
                          {...props}
                          value={opt.value}
                          aria-label={opt.label}
                          className="h-6 w-6 px-0"
                        >
                          {opt.icon}
                        </ToggleGroupItem>
                      )}
                    />
                    <TooltipContent>{opt.label}</TooltipContent>
                  </Tooltip>
                ))}
              </ToggleGroup>
            </div>
          </div>

          {/* 행간 */}
          <div className={layout === 'compact' ? 'flex flex-col gap-2' : 'grid grid-cols-2 gap-x-4 gap-y-2'}>
            <div className="flex items-center gap-2 min-w-0">
              <FieldLabel label="행간" htmlFor={`${idPrefix}-line-gap`} className="w-20" />
              <UnitInput
                id={`${idPrefix}-line-gap`}
                disabled={disabled || verticalAlignDisabled}
                value={
                  ps.lineGap != null
                    ? lineGapToUi(ps.lineGap, ps.lineGapMode ?? 'ratio', baseFontSizeMm)
                    : null
                }
                onChange={(e): void => {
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
          </div>
        </div>
      )}

      {showIndents && (
        <div className={gridClass}>
          {[...INDENT_FIELDS, ...SPACING_FIELDS].map((item) => (
            <div key={item.key} className="flex items-center gap-2 min-w-0">
              <FieldLabel label={item.label} htmlFor={`${idPrefix}-${item.key}`} className="w-20" />
              <UnitInput
                id={`${idPrefix}-${item.key}`}
                disabled={disabled || verticalAlignDisabled}
                value={disabled ? null : (ps[item.key] ?? paragraphFieldDefault)}
                onChange={(e): void => {
                  const raw = e.target.value;
                  if (raw === '') {
                    onParagraphStyleChange({ [item.key]: undefined });
                    return;
                  }
                  const v = Number(raw);
                  if (!Number.isNaN(v)) {
                    onParagraphStyleChange({ [item.key]: Math.max(item.min, v) });
                  }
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
        </div>
      )}
    </div>
  );
};
