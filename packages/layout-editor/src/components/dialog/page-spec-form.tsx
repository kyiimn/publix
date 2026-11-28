/**
 * 페이지 규격 설정 다이얼로그의 입력 폼.
 *
 * 용지 규격(프리셋·폭·높이)·여백(4면)·도련(4면)만 편집한다.
 * 단 설정 및 텍스트 스타일은 포함하지 않는다.
 */
import * as React from 'react';
import {
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Separator,
  UnitInput,
} from '@publix/ui';
import type { EdgeMode } from 'layout-element/react';
import {
  CUSTOM_PRESET_VALUE,
  PAPER_SIZE_PRESETS,
  findPresetName,
} from '../frame/paper-size';
import { useEditorFeatures } from '../features/features-context';

/** 페이지 규격 편집 값. */
export type PageSpecFormValues = {
  width: number;
  height: number;
  paddingTop: number;
  paddingRight: number;
  paddingBottom: number;
  paddingLeft: number;
  bleedTop: number;
  bleedRight: number;
  bleedBottom: number;
  bleedLeft: number;
};

/** {@link PageSpecForm} props. */
export type PageSpecFormProps = {
  value: PageSpecFormValues;
  onChange: (patch: Partial<PageSpecFormValues>) => void;
  preset: string;
  onPresetChange: (preset: string) => void;
  /** 'physical'(기본값): 좌측/우측 · 'facing': 안쪽/바깥쪽 */
  edgeMode?: EdgeMode;
};

const PADDING_FIELDS_PHYSICAL = [
  { key: 'paddingTop', label: '상단 여백', id: 'page-spec-padding-top' },
  { key: 'paddingBottom', label: '하단 여백', id: 'page-spec-padding-bottom' },
  { key: 'paddingLeft', label: '좌측 여백', id: 'page-spec-padding-left' },
  { key: 'paddingRight', label: '우측 여백', id: 'page-spec-padding-right' },
] as const;

const PADDING_FIELDS_FACING = [
  { key: 'paddingTop', label: '상단 여백', id: 'page-spec-padding-top' },
  { key: 'paddingBottom', label: '하단 여백', id: 'page-spec-padding-bottom' },
  { key: 'paddingLeft', label: '안쪽 여백', id: 'page-spec-padding-left' },
  { key: 'paddingRight', label: '바깥쪽 여백', id: 'page-spec-padding-right' },
] as const;

const BLEED_FIELDS_PHYSICAL = [
  { key: 'bleedTop', label: '상단 도련', id: 'page-spec-bleed-top' },
  { key: 'bleedBottom', label: '하단 도련', id: 'page-spec-bleed-bottom' },
  { key: 'bleedLeft', label: '좌측 도련', id: 'page-spec-bleed-left' },
  { key: 'bleedRight', label: '우측 도련', id: 'page-spec-bleed-right' },
] as const;

const BLEED_FIELDS_FACING = [
  { key: 'bleedTop', label: '상단 도련', id: 'page-spec-bleed-top' },
  { key: 'bleedBottom', label: '하단 도련', id: 'page-spec-bleed-bottom' },
  { key: 'bleedLeft', label: '안쪽 도련', id: 'page-spec-bleed-left' },
  { key: 'bleedRight', label: '바깥쪽 도련', id: 'page-spec-bleed-right' },
] as const;

/**
 * 페이지 규격(용지 크기·여백·도련) 입력 폼.
 *
 * @param props - {@link PageSpecFormProps}
 * @returns 규격 입력 폼 React 요소
 * @throws 이 컴포넌트는 렌더링 중 예외를 던지지 않는다.
 */
export const PageSpecForm = ({
  value,
  onChange,
  preset,
  onPresetChange,
  edgeMode = 'physical',
}: PageSpecFormProps): React.ReactElement => {
  const { bleed: bleedEnabled } = useEditorFeatures();
  const paddingFields = edgeMode === 'facing' ? PADDING_FIELDS_FACING : PADDING_FIELDS_PHYSICAL;
  const bleedFields = edgeMode === 'facing' ? BLEED_FIELDS_FACING : BLEED_FIELDS_PHYSICAL;
  const presetLabel = preset === CUSTOM_PRESET_VALUE
    ? '사용자 정의'
    : (() => {
      const match = PAPER_SIZE_PRESETS.find(([name]) => name === preset);
      return match ? `${match[0]} (${match[1]}×${match[2]})` : '사용자 정의';
    })();

  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-2">
        <Label htmlFor="page-spec-preset">용지 규격</Label>
        <Select
          value={preset}
          onValueChange={(next) => {
            const selected = next ?? CUSTOM_PRESET_VALUE;
            onPresetChange(selected);
            if (selected !== CUSTOM_PRESET_VALUE) {
              const match = PAPER_SIZE_PRESETS.find(([name]) => name === selected);
              if (match) {
                onChange({ width: match[1], height: match[2] });
              }
            }
          }}
        >
          <SelectTrigger id="page-spec-preset" className="w-full">
            <SelectValue placeholder="용지 규격을 선택하세요">{presetLabel}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {PAPER_SIZE_PRESETS.map(([name, width, height]) => (
              <SelectItem key={name} value={name}>
                {name} ({width}×{height})
              </SelectItem>
            ))}
            <SelectItem value={CUSTOM_PRESET_VALUE}>사용자 정의</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <div className="grid grid-cols-2 gap-4">
        <div className="grid gap-2">
          <Label htmlFor="page-spec-width">폭</Label>
          <UnitInput
            id="page-spec-width"
            value={value.width}
            onChange={(event) => {
              const width = Number(event.target.value);
              onChange({ width });
              onPresetChange(findPresetName(width, value.height));
            }}
            unit="mm"
            step={0.1}
            min={0}
            showStepButtons2
          />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="page-spec-height">높이</Label>
          <UnitInput
            id="page-spec-height"
            value={value.height}
            onChange={(event) => {
              const height = Number(event.target.value);
              onChange({ height });
              onPresetChange(findPresetName(value.width, height));
            }}
            unit="mm"
            step={0.1}
            min={0}
            showStepButtons2
          />
        </div>
      </div>

      <Separator />

      <div className="grid grid-cols-2 gap-4">
        {paddingFields.map((field) => (
          <div key={field.key} className="grid gap-2">
            <Label htmlFor={field.id}>{field.label}</Label>
            <UnitInput
              id={field.id}
              value={value[field.key]}
              onChange={(event) => onChange({ [field.key]: Number(event.target.value) })}
              unit="mm"
              step={0.1}
              min={0}
              showStepButtons2
            />
          </div>
        ))}
      </div>

      {bleedEnabled ? (
        <>
          <Separator />
          <div className="grid grid-cols-2 gap-4">
            {bleedFields.map((field) => (
              <div key={field.key} className="grid gap-2">
                <Label htmlFor={field.id}>{field.label}</Label>
                <UnitInput
                  id={field.id}
                  value={value[field.key]}
                  onChange={(event) => onChange({ [field.key]: Number(event.target.value) })}
                  unit="mm"
                  step={0.1}
                  min={0}
                  showStepButtons2
                />
              </div>
            ))}
          </div>
        </>
      ) : null}
    </div>
  );
};
