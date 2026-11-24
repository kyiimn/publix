/**
 * 페이지 추가 사양 다이얼로그의 입력 폼.
 *
 * 다이얼로그 본체(`page-add-dialog.tsx`)가 상태를 소유하고, 이 컴포넌트는
 * 기본 설정/단 설정/텍스트 스타일 탭의 프레젠테이션만 담당한다. 모든 필드는
 * controlled 이며 변경은 부모의 `onChange`/`onColumn*`/`on*StyleChange`로 전달된다.
 */
import * as React from 'react';
import {
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Separator,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  UnitInput,
} from '@publix/ui';
import type { ParagraphStyle, TextStyle } from 'layout-element/react';
import { ColumnSettingPanel } from '../frame/column-setting-panel';
import { TextStylePanel, type ColorOption, type FontOption } from '../text-style/text-style-panel';
import {
  CUSTOM_PRESET_VALUE,
  PAPER_SIZE_PRESETS,
  findPresetName,
} from '../frame/paper-size';
import { useEditorFeatures } from '../features/features-context';

/** 페이지 추가 폼의 편집 상태. `columns` 배열은 단 수와 별도로 보존된다. */
export type PageAddFormValues = {
  /** 면번호 입력 문자열. 빈 문자열이면 auto(미지정)다. */
  pageNumber: string;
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
  gap: number;
  columnCount: number;
  columnWidths: number[];
};

/** {@link PageAddForm} props. */
export type PageAddFormProps = {
  value: PageAddFormValues;
  onChange: (patch: Partial<PageAddFormValues>) => void;
  preset: string;
  onPresetChange: (preset: string) => void;
  editableWidth: number;
  onColumnCountChange: (count: number) => void;
  onGapChange: (gap: number) => void;
  onColumnWidthChange: (index: number, width: number) => void;
  textStyle: TextStyle;
  paragraphStyle: ParagraphStyle;
  onTextStyleChange: (patch: Partial<TextStyle>) => void;
  onParagraphStyleChange: (patch: Partial<ParagraphStyle>) => void;
  fontOptions: FontOption[];
  colorOptions: ColorOption[];
  /** 면번호 검증 오류 메시지. 없으면 null. */
  pageNumberError: string | null;
  /** 면번호 입력 필드 숨김 여부 (마스터 페이지 다이얼로그 재사용 시 true). */
  hidePageNumber?: boolean;
};

const PADDING_FIELDS = [
  { key: 'paddingTop', label: '상단 여백', id: 'page-add-padding-top' },
  { key: 'paddingBottom', label: '하단 여백', id: 'page-add-padding-bottom' },
  { key: 'paddingLeft', label: '좌측 여백', id: 'page-add-padding-left' },
  { key: 'paddingRight', label: '우측 여백', id: 'page-add-padding-right' },
] as const;

const BLEED_FIELDS = [
  { key: 'bleedTop', label: '상단 도련', id: 'page-add-bleed-top' },
  { key: 'bleedBottom', label: '하단 도련', id: 'page-add-bleed-bottom' },
  { key: 'bleedLeft', label: '좌측 도련', id: 'page-add-bleed-left' },
  { key: 'bleedRight', label: '우측 도련', id: 'page-add-bleed-right' },
] as const;

/**
 * 페이지 추가 사양 입력 폼.
 *
 * @param props - {@link PageAddFormProps}
 * @returns 탭 기반 입력 폼 React 요소
 * @throws 이 컴포넌트는 렌더링 중 예외를 던지지 않는다.
 */
export const PageAddForm = ({
  value,
  onChange,
  preset,
  onPresetChange,
  editableWidth,
  onColumnCountChange,
  onGapChange,
  onColumnWidthChange,
  textStyle,
  paragraphStyle,
  onTextStyleChange,
  onParagraphStyleChange,
  fontOptions,
  colorOptions,
  pageNumberError,
  hidePageNumber = false,
}: PageAddFormProps): React.ReactElement => {
  const { bleed: bleedEnabled } = useEditorFeatures();
  const presetLabel = preset === CUSTOM_PRESET_VALUE
    ? '사용자 정의'
    : (() => {
      const match = PAPER_SIZE_PRESETS.find(([name]) => name === preset);
      return match ? `${match[0]} (${match[1]}×${match[2]})` : '사용자 정의';
    })();

  return (
    <Tabs defaultValue="basic" className="flex flex-col">
      <TabsList>
        <TabsTrigger value="basic">기본 설정</TabsTrigger>
        <TabsTrigger value="columns">단 설정</TabsTrigger>
        <TabsTrigger value="style">텍스트 스타일</TabsTrigger>
      </TabsList>

      <TabsContent value="basic" className="flex flex-col gap-4">
        {!hidePageNumber && (
          <div className="grid gap-2">
            <Label htmlFor="page-add-number">면번호</Label>
            <Input
              id="page-add-number"
              type="number"
              inputMode="numeric"
              min={1}
              step={1}
              value={value.pageNumber}
              onChange={(event) => onChange({ pageNumber: event.target.value })}
              placeholder="비우면 자동"
            />
            {pageNumberError !== null ? (
              <p className="text-sm text-destructive">{pageNumberError}</p>
            ) : (
              <p className="text-xs text-muted-foreground">비우면 자동 번호가 부여됩니다.</p>
            )}
          </div>
        )}

        <div className="grid gap-2">
          <Label htmlFor="page-add-preset">용지 규격</Label>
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
            <SelectTrigger id="page-add-preset" className="w-full">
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
            <Label htmlFor="page-add-width">폭</Label>
            <UnitInput
              id="page-add-width"
              value={value.width}
              onChange={(event) => {
                const width = Number(event.target.value);
                onChange({ width });
                onPresetChange(findPresetName(width, value.height));
              }}
              unit="mm"
              step={0.1}
              min={0}
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="page-add-height">높이</Label>
            <UnitInput
              id="page-add-height"
              value={value.height}
              onChange={(event) => {
                const height = Number(event.target.value);
                onChange({ height });
                onPresetChange(findPresetName(value.width, height));
              }}
              unit="mm"
              step={0.1}
              min={0}
            />
          </div>
        </div>

        <Separator />

        <div className="grid grid-cols-2 gap-4">
          {PADDING_FIELDS.map((field) => (
            <div key={field.key} className="grid gap-2">
              <Label htmlFor={field.id}>{field.label}</Label>
              <UnitInput
                id={field.id}
                value={value[field.key]}
                onChange={(event) => onChange({ [field.key]: Number(event.target.value) })}
                unit="mm"
                step={0.1}
                min={0}
                showStepButtons
              />
            </div>
          ))}
        </div>

        {bleedEnabled ? (
          <>
            <Separator />
            <div className="grid grid-cols-2 gap-4">
            {BLEED_FIELDS.map((field) => (
              <div key={field.key} className="grid gap-2">
                <Label htmlFor={field.id}>{field.label}</Label>
                <UnitInput
                  id={field.id}
                  value={value[field.key]}
                  onChange={(event) => onChange({ [field.key]: Number(event.target.value) })}
                  unit="mm"
                  step={0.1}
                  min={0}
                  showStepButtons
                />
              </div>
            ))}
            </div>
          </>
        ) : null}
      </TabsContent>

      <TabsContent value="columns" className="flex flex-col gap-4">
        <ColumnSettingPanel
          columnCount={value.columnCount}
          gap={value.gap}
          columnWidths={value.columnWidths}
          editableWidth={editableWidth}
          onColumnCountChange={onColumnCountChange}
          onGapChange={onGapChange}
          onColumnWidthChange={onColumnWidthChange}
          showSummary={false}
        />
      </TabsContent>

      <TabsContent value="style" className="flex flex-col gap-4">
        <TextStylePanel
          textStyle={textStyle}
          paragraphStyle={paragraphStyle}
          onTextStyleChange={onTextStyleChange}
          onParagraphStyleChange={onParagraphStyleChange}
          fontOptions={fontOptions}
          colorOptions={colorOptions}
          decorationSeed={{
            underline: textStyle.underline,
            breakline: textStyle.breakline,
            outline: textStyle.outline,
          }}
        />
      </TabsContent>
    </Tabs>
  );
};
