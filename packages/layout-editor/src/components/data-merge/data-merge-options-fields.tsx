import * as React from 'react';
import {
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
} from '@publix/ui';
import type { DataMergeOptions } from 'layout-element/react';

export type DraftPlacementOptions = {
  /** 레코드당 페이지 배치 모드 (`single` = 레코드당 1벌, `tiled` = 페이지당 N레코드) */
  recordsPerPageMode: 'single' | 'tiled';
  /** 타일 모드의 페이지당 레코드 수 입력 (문자열 초안) */
  recordsPerPageInput: string;
  /** 타일 모드의 타일 열 수 입력 (빈 문자열 = 엔진 자동 계산) */
  tileColumnsInput: string;
  /** 타일 모드의 타일 간격(mm) 입력 (문자열 초안) */
  tileSpacingInput: string;
  /** 빈 필드로만 이루어진 줄 제거 여부 */
  removeBlankLines: boolean;
};

const RECORDS_PER_PAGE_ITEMS = [
  { value: 'single', label: '레코드당 문서 1벌 (단일)' },
  { value: 'tiled', label: '페이지당 N 레코드 (타일)' },
];

const FIRST_RECORD_PER_PAGE = 1;
const DEFAULT_TILE_SPACING_MM = 0;

/**
 * 선택 값이 레코드당 페이지 배치 모드인지 판정한다.
 *
 * @param value - 셀렉트에서 전달된 선택 값
 * @returns `'tiled'` 또는 `'single'`이면 `true`
 * @throws 없음
 */
const isRecordsPerPageMode = (value: string): value is DraftPlacementOptions['recordsPerPageMode'] =>
  value === 'single' || value === 'tiled';

/**
 * 병합 옵션을 입력란 문자열 초안으로 변환한다 — 숫자 입력 중간값(빈 값·소수점)도 그대로 담는다.
 *
 * @param options - 세션에 저장된 병합 옵션
 * @returns 입력란에 표시할 초안
 * @throws 없음
 */
export const toDraftPlacementOptions = (options: DataMergeOptions): DraftPlacementOptions => ({
  recordsPerPageMode: options.recordsPerPage === 'single' || options.recordsPerPage === undefined ? 'single' : 'tiled',
  recordsPerPageInput: typeof options.recordsPerPage === 'number' ? String(options.recordsPerPage) : String(FIRST_RECORD_PER_PAGE),
  tileColumnsInput: options.tileColumns !== undefined ? String(options.tileColumns) : '',
  tileSpacingInput: options.tileSpacing !== undefined ? String(options.tileSpacing) : String(DEFAULT_TILE_SPACING_MM),
  removeBlankLines: options.removeBlankLines ?? false,
});

/**
 * 양의 정수 입력을 해석한다.
 *
 * @param raw - 입력 문자열
 * @param fallback - 해석 실패(빈 값·0·음수·소수)일 때 쓸 기본값
 * @returns 해석된 양의 정수 또는 `fallback`
 * @throws 없음
 */
const parsePositiveIntOr = (raw: string, fallback: number): number => {
  const parsed = Number.parseInt(raw.trim(), 10);
  return Number.isFinite(parsed) && parsed >= FIRST_RECORD_PER_PAGE ? parsed : fallback;
};

/**
 * 선택 입력인 양의 정수를 해석한다 — 빈 입력은 "자동"을 뜻하는 `undefined`다.
 *
 * @param raw - 입력 문자열
 * @returns 해석된 양의 정수. 빈 입력이나 해석 실패면 `undefined`
 * @throws 없음
 */
const parseOptionalPositiveInt = (raw: string): number | undefined => {
  const trimmed = raw.trim();
  if (trimmed === '') return undefined;
  const parsed = Number.parseInt(trimmed, 10);
  return Number.isFinite(parsed) && parsed >= FIRST_RECORD_PER_PAGE ? parsed : undefined;
};

/**
 * 0 이상의 실수 입력을 해석한다.
 *
 * @param raw - 입력 문자열
 * @param fallback - 해석 실패(빈 값·음수)일 때 쓸 기본값
 * @returns 해석된 0 이상의 수 또는 `fallback`
 * @throws 없음
 */
const parseNonNegativeFloatOr = (raw: string, fallback: number): number => {
  const parsed = Number.parseFloat(raw.trim());
  return Number.isFinite(parsed) && parsed >= DEFAULT_TILE_SPACING_MM ? parsed : fallback;
};

/**
 * 입력란 초안을 엔진 병합 옵션으로 확정한다 — 단일 모드는 타일 설정을 생략하고, 타일 모드는
 * 열 수가 비어 있으면 엔진의 자동 계산에 맡긴다.
 *
 * @param draft - 입력란 문자열 초안
 * @returns 엔진 `mergeDocumentData`에 전달할 옵션
 * @throws 없음
 */
export const toDataMergeOptions = (draft: DraftPlacementOptions): DataMergeOptions => {
  if (draft.recordsPerPageMode === 'single') {
    return {
      recordsPerPage: 'single',
      removeBlankLines: draft.removeBlankLines,
    };
  }
  const tileColumns = parseOptionalPositiveInt(draft.tileColumnsInput);
  return {
    recordsPerPage: parsePositiveIntOr(draft.recordsPerPageInput, FIRST_RECORD_PER_PAGE),
    ...(tileColumns !== undefined && { tileColumns }),
    tileSpacing: parseNonNegativeFloatOr(draft.tileSpacingInput, DEFAULT_TILE_SPACING_MM),
    removeBlankLines: draft.removeBlankLines,
  };
};

export type PlacementRecordFieldsProps = {
  draft: DraftPlacementOptions;
  onChange: React.Dispatch<React.SetStateAction<DraftPlacementOptions>>;
};

/**
 * `MergeDialog`(Records 탭)와 `DataMergeOptionsDialog`가 공유하는
 * 레코드당 페이지·타일 열/간격 입력 필드.
 *
 * @param props - 배치 옵션 초안과 변경 핸들러
 * @param props.draft - 입력란 문자열 초안
 * @param props.onChange - 초안 변경 핸들러
 * @returns 배치 옵션 입력 필드
 * @throws 없음
 */
export const PlacementRecordFields: React.FC<PlacementRecordFieldsProps> = ({ draft, onChange }) => (
  <>
    <div className="space-y-2">
      <Label>레코드당 페이지</Label>
      <Select
        value={draft.recordsPerPageMode}
        onValueChange={(value): void => {
          if (value !== null && isRecordsPerPageMode(value)) {
            onChange((prev) => ({ ...prev, recordsPerPageMode: value }));
          }
        }}
        items={RECORDS_PER_PAGE_ITEMS}
      >
        <SelectTrigger>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {RECORDS_PER_PAGE_ITEMS.map((item) => (
            <SelectItem key={item.value} value={item.value}>
              {item.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>

    {draft.recordsPerPageMode === 'tiled' && (
      <>
        <div className="grid grid-cols-2 gap-4">
          <div className="space-y-2">
            <Label htmlFor="data-merge-records-per-page">페이지당 레코드 수</Label>
            <Input
              id="data-merge-records-per-page"
              type="number"
              min={FIRST_RECORD_PER_PAGE}
              step={1}
              value={draft.recordsPerPageInput}
              onChange={(e): void => {
                const next = e.target.value;
                onChange((prev) => ({ ...prev, recordsPerPageInput: next }));
              }}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="data-merge-tile-columns">타일 열 수 (비움: 자동)</Label>
            <Input
              id="data-merge-tile-columns"
              type="number"
              min={FIRST_RECORD_PER_PAGE}
              step={1}
              placeholder="자동"
              value={draft.tileColumnsInput}
              onChange={(e): void => {
                const next = e.target.value;
                onChange((prev) => ({ ...prev, tileColumnsInput: next }));
              }}
            />
          </div>
        </div>
        <div className="space-y-2">
          <Label htmlFor="data-merge-tile-spacing">타일 간격 (mm)</Label>
          <Input
            id="data-merge-tile-spacing"
            type="number"
            min={DEFAULT_TILE_SPACING_MM}
            step={0.1}
            value={draft.tileSpacingInput}
            onChange={(e): void => {
              const next = e.target.value;
              onChange((prev) => ({ ...prev, tileSpacingInput: next }));
            }}
          />
        </div>
      </>
    )}
  </>
);

export type RemoveBlankLinesSwitchProps = {
  id: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
};

/**
 * "빈 필드 줄 제거"(InDesign "Remove Blank Lines For Empty Fields") 스위치.
 *
 * @param props - 스위치 식별자와 상태
 * @param props.id - 레이블과 연결할 요소 id
 * @param props.checked - 현재 선택 상태
 * @param props.onCheckedChange - 상태 변경 핸들러
 * @returns 스위치와 레이블
 * @throws 없음
 */
export const RemoveBlankLinesSwitch: React.FC<RemoveBlankLinesSwitchProps> = ({ id, checked, onCheckedChange }) => (
  <div className="flex items-center justify-between">
    <Label htmlFor={id}>빈 필드 줄 제거</Label>
    <Switch id={id} checked={checked} onCheckedChange={onCheckedChange} />
  </div>
);
