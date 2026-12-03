import * as React from 'react';
import {
  MAX_LIST_LEVEL,
  type ListMarkerAlign,
  type ListMarkerType,
  type ParagraphStyle,
} from 'layout-element/react';
import {
  Button,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  UnitInput,
} from '@publix/ui';
import { useDocumentResources } from '../../../contexts';
import {
  LIST_MARKER_OPTIONS,
  getActiveListStyle,
  isNumberedListStyle,
  updateListStartAt,
  type ColorOption,
} from '../text-style';
import { ColorSwatchLabel, FieldLabel, NULL_VALUE, type CommonSectionProps } from './section-shared';

const LIST_MARKER_ALIGN_OPTIONS: readonly { value: ListMarkerAlign; label: string }[] = [
  { value: 'left', label: '좌측' },
  { value: 'center', label: '가운데' },
  { value: 'right', label: '우측' },
];

export type ParagraphListSectionProps = CommonSectionProps & {
  listStyle: ParagraphStyle['listStyle'];
  colorOptions: ColorOption[];
  onChange: (next: ParagraphStyle['listStyle']) => void;
};

/**
 * 글머리 기호 및 번호 매기기 섹션.
 * 목록 유형이 비활성(`none`/미설정)이면 목록 유형 선택 1줄만 노출하고,
 * 활성화된 경우에만 단계·마커·간격·번호 옵션을 단계적으로 노출한다.
 */
export const ParagraphListSection = ({
  listStyle,
  colorOptions,
  onChange,
  disabled = false,
  allowUnset = false,
  layout = 'form',
  idPrefix,
}: ParagraphListSectionProps): React.ReactElement => {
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
  const isMarkerBold = (activeListStyle?.markerStyle?.fontWeight ?? 400) >= 700;

  const gridClass = layout === 'compact' ? 'grid grid-cols-1 gap-2' : 'grid grid-cols-2 gap-x-4 gap-y-2.5';

  return (
    <div className={gridClass}>
      {/* 목록 유형 */}
      <div className="flex items-center gap-2 min-w-0">
        <FieldLabel label="목록" htmlFor={`${idPrefix}-list-type`} className="w-20" />
        <Select
          disabled={disabled}
          value={activeType ?? NULL_VALUE}
          onValueChange={(value): void => {
            if (value === NULL_VALUE || value === null) {
              onChange(allowUnset ? undefined : { type: 'none' });
              return;
            }
            onChange({
              ...activeListStyle,
              type: value as ListMarkerType,
            });
          }}
        >
          <SelectTrigger id={`${idPrefix}-list-type`} className="flex-1 min-w-0 h-7 text-xs">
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

      {activeListStyle && (
        <>
          {/* 단계 */}
          <div className="flex items-center gap-1.5 min-w-0">
            <FieldLabel label="단계" className="w-20" />
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 w-7 p-0"
              aria-label="목록 단계 감소"
              disabled={disabled || activeLevel <= 0}
              onClick={(): void => {
                onChange({ ...activeListStyle, level: Math.max(0, activeLevel - 1) });
              }}
            >
              -
            </Button>
            <span className="text-xs tabular-nums min-w-[1.5rem] text-center">
              {activeLevel + 1}
            </span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 w-7 p-0"
              aria-label="목록 단계 증가"
              disabled={disabled || activeLevel >= MAX_LIST_LEVEL}
              onClick={(): void => {
                onChange({ ...activeListStyle, level: Math.min(MAX_LIST_LEVEL, activeLevel + 1) });
              }}
            >
              +
            </Button>
          </div>

          {/* 마커 정렬 */}
          <div className="flex items-center gap-2 min-w-0">
            <FieldLabel label="마커 정렬" className="w-20" />
            <Select
              disabled={disabled}
              value={markerAlignValue}
              onValueChange={(value): void => {
                if (value !== null) {
                  onChange({ ...activeListStyle, markerAlign: value as ListMarkerAlign });
                }
              }}
            >
              <SelectTrigger className="flex-1 min-w-0 h-7 text-xs">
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

          {/* 기호 문자 (bullet 전용) */}
          {activeType === 'bullet' && (
            <div className="flex items-center gap-2 min-w-0">
              <FieldLabel label="기호 문자" htmlFor={`${idPrefix}-list-bullet-char`} className="w-20" />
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

          {/* 목록 폭 & 마커 간격 */}
          <div className="flex items-center gap-2 min-w-0">
            <FieldLabel label="목록 폭" htmlFor={`${idPrefix}-list-indent-mm`} className="w-20" />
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
            <FieldLabel label="마커 간격" htmlFor={`${idPrefix}-list-gap-mm`} className="w-20" />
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

          {/* 번호 매기기 전용 */}
          {isNumbered && (
            <>
              <div className="flex items-center gap-2 min-w-0">
                <FieldLabel label="계층 번호" className="w-20" />
                <Button
                  type="button"
                  variant={activeListStyle.hierarchical ? 'default' : 'outline'}
                  size="sm"
                  className="h-7 text-xs"
                  disabled={disabled}
                  onClick={(): void => {
                    onChange({ ...activeListStyle, hierarchical: !activeListStyle.hierarchical });
                  }}
                >
                  {activeListStyle.hierarchical ? '1.1. 사용' : '단일 번호'}
                </Button>
              </div>
              <div className="flex items-center gap-2 min-w-0">
                <FieldLabel label="시작 번호" htmlFor={`${idPrefix}-list-start-at`} className="w-20" />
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
                <FieldLabel label="번호 포맷" htmlFor={`${idPrefix}-list-format`} className="w-20" />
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

          {/* 마커 색상 & 굵기 */}
          <div className="flex items-center gap-2 min-w-0">
            <FieldLabel label="마커 색상" htmlFor={`${idPrefix}-list-marker-color`} className="w-20" />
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
              <SelectTrigger id={`${idPrefix}-list-marker-color`} className="flex-1 min-w-0 h-7 text-xs">
                <SelectValue>
                  {markerColorValue === NULL_VALUE ? (
                    '본문 상속'
                  ) : (
                    <ColorSwatchLabel name={markerColorValue} colorOptions={colorOptions} />
                  )}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NULL_VALUE}>본문 상속</SelectItem>
                {colorOptions.map((c) => (
                  <SelectItem key={c.name} value={c.name}>
                    <ColorSwatchLabel name={c.name} colorOptions={colorOptions} />
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="flex items-center gap-2 min-w-0">
            <FieldLabel label="마커 굵기" className="w-20" />
            <Button
              type="button"
              variant={isMarkerBold ? 'default' : 'outline'}
              size="sm"
              className="h-7 text-xs"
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

          {/* 목록 이름 (번호 매기기 전용) */}
          {isNumbered && (
            <div className={layout === 'compact' ? 'flex flex-row items-center gap-1.5 min-w-0' : 'col-span-2 flex items-center gap-2 min-w-0'}>
              <FieldLabel label="목록 이름" htmlFor={`${idPrefix}-list-name`} className="w-20" />
              <div className="flex flex-1 items-center gap-1.5 min-w-0">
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
                    <SelectTrigger className="w-32 min-w-0 h-7 text-xs">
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
                  placeholder="지역 목록 또는 시퀀스명"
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
                    className="h-7 text-xs shrink-0"
                    disabled={disabled}
                    onClick={docResources.openDefineListsDialog}
                  >
                    목록 정의...
                  </Button>
                )}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
};
