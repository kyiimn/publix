/**
 * 페이지 추가 사양 다이얼로그의 입력 폼.
 *
 * 다이얼로그 본체(`page-add-dialog.tsx`)가 상태를 소유하고, 이 컴포넌트는
 * 기본 설정(면번호·섹션명)/단 설정/텍스트 스타일 탭의 프레젠테이션만 담당한다.
 * 용지 크기·여백·도련은 문서 또는 선택한 마스터에서 계승하므로 여기서 편집하지 않는다.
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
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@publix/ui';
import { PAGE_ADD_MAX_COUNT, PAGE_ADD_POSITIONS, type PageAddPosition } from '@publix/dto';
import { resolveNamedStyle, type ParagraphStyle, type TextStyle } from 'layout-element/react';
import { useDocumentResources } from '../../contexts';
import { ColumnSettingPanel } from '../frame/column-setting-panel';
import { NamedStyleSelector } from '../text-style/named-style-selector';
import { TextStyleCategoryEditor } from '../text-style/text-style-category-editor';
import type { ColorOption, FontOption } from '../text-style/text-style';

/** 페이지 추가 폼의 편집 상태. `columns` 배열은 단 수와 별도로 보존된다. */
export type PageAddFormValues = {
  /** 추가할 면 수(1..PAGE_ADD_MAX_COUNT). */
  count: number;
  /** 삽입 위치(D-05). 면번호가 explicit이면 무시된다. */
  insertPosition: PageAddPosition;
  /** 면번호 입력 문자열. 빈 문자열이면 auto(미지정)다. */
  pageNumber: string;
  /** 섹션명 입력 문자열. 빈 문자열이면 생략된다. */
  sectionName: string;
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
  editableWidth: number;
  onColumnCountChange: (count: number) => void;
  onGapChange: (gap: number) => void;
  onColumnWidthChange: (index: number, width: number) => void;
  textStyle: TextStyle;
  paragraphStyle: ParagraphStyle;
  styleName?: string | undefined;
  styleOverride?: boolean;
  onClearStyleOverrides?: () => void;
  onStyleNameChange?: (name: string | null) => void;
  onTextStyleChange: (patch: Partial<TextStyle>) => void;
  onParagraphStyleChange: (patch: Partial<ParagraphStyle>) => void;
  fontOptions: FontOption[];
  colorOptions: ColorOption[];
  /** 면 수 검증 오류 메시지. 없으면 null. */
  countError: string | null;
  /** 면번호 검증 오류 메시지. 없으면 null. */
  pageNumberError: string | null;
  /** 기본 설정 탭 상단에 렌더링할 적용할 마스터 선택 UI. */
  masterSelector?: React.ReactNode;
  /** 활성 탭 (제어 모드). 생략 시 비제어('basic')로 동작한다. */
  activeTab?: string;
  /** 탭 변경 콜백. */
  onActiveTabChange?: (tab: string) => void;
};

const INSERT_POSITION_ITEMS: ReadonlyArray<{ value: PageAddPosition; label: string }> = [
  { value: 'after-active', label: '활성 면 뒤' },
  { value: 'before-active', label: '활성 면 앞' },
  { value: 'start', label: '문서 처음' },
  { value: 'end', label: '문서 끝' },
];

const isPageAddPosition = (value: string): value is PageAddPosition =>
  (PAGE_ADD_POSITIONS as ReadonlyArray<string>).includes(value);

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
  editableWidth,
  onColumnCountChange,
  onGapChange,
  onColumnWidthChange,
  textStyle,
  paragraphStyle,
  styleName,
  styleOverride = false,
  onClearStyleOverrides,
  onStyleNameChange,
  onTextStyleChange,
  onParagraphStyleChange,
  fontOptions,
  colorOptions,
  countError,
  pageNumberError,
  masterSelector,
  activeTab,
  onActiveTabChange,
}: PageAddFormProps): React.ReactElement => {
  const docResources = useDocumentResources();
  const styleOptions = React.useMemo(
    () =>
      [...docResources.styles]
        .filter((s) => s.type !== 'character')
        .sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0) || a.name.localeCompare(b.name))
        .map((s) => ({ value: s.name, label: s.name })),
    [docResources.styles],
  );
  const resolvedNamedStyle = React.useMemo(() => {
    if (!styleName) return null;
    return resolveNamedStyle(styleName, docResources.styles, 'paragraph');
  }, [styleName, docResources.styles]);

  return (
    <Tabs
      {...(activeTab !== undefined ? { value: activeTab } : { defaultValue: 'basic' })}
      {...(onActiveTabChange !== undefined && { onValueChange: onActiveTabChange })}
      className="flex flex-col"
    >
      <TabsList>
        <TabsTrigger value="basic">기본 설정</TabsTrigger>
        <TabsTrigger value="columns">단 설정</TabsTrigger>
        <TabsTrigger value="style">문자·단락 서식</TabsTrigger>
      </TabsList>

      <TabsContent value="basic" className="flex flex-col gap-4">
        {masterSelector}

        <div className="grid gap-2">
          <Label htmlFor="page-add-count">면 수</Label>
          <Input
            id="page-add-count"
            type="number"
            inputMode="numeric"
            min={1}
            max={PAGE_ADD_MAX_COUNT}
            step={1}
            value={value.count}
            onChange={(event) => onChange({ count: event.target.value === '' ? 0 : Number(event.target.value) })}
          />
          {countError !== null ? (
            <p className="text-sm text-destructive">{countError}</p>
          ) : (
            <p className="text-xs text-muted-foreground">1에서 {PAGE_ADD_MAX_COUNT}면까지 한 번에 추가할 수 있습니다.</p>
          )}
        </div>

        <div className="grid gap-2">
          <Label htmlFor="page-add-position">삽입 위치</Label>
          <Select
            value={value.insertPosition}
            items={INSERT_POSITION_ITEMS}
            disabled={value.pageNumber.trim() !== ''}
            onValueChange={(next) => {
              if (next !== null && isPageAddPosition(next)) onChange({ insertPosition: next });
            }}
          >
            <SelectTrigger id="page-add-position" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {INSERT_POSITION_ITEMS.map((opt) => (
                <SelectItem key={opt.value} value={opt.value}>
                  {opt.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {value.pageNumber.trim() !== '' ? (
            <p className="text-xs text-muted-foreground">면번호를 지정하면 번호 위치로 삽입됩니다.</p>
          ) : (
            <p className="text-xs text-muted-foreground">활성 면 뒤가 기본 위치입니다.</p>
          )}
        </div>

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

        <div className="grid gap-2">
          <Label htmlFor="page-add-section">섹션명</Label>
          <Input
            id="page-add-section"
            value={value.sectionName}
            onChange={(event) => onChange({ sectionName: event.target.value })}
            placeholder="예: 제1장, 특집 (선택)"
          />
          <p className="text-xs text-muted-foreground">비우면 이전 페이지의 섹션을 그대로 이어받습니다.</p>
        </div>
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
        <TextStyleCategoryEditor
          className="flex-1"
          textStyle={textStyle}
          paragraphStyle={paragraphStyle}
          onTextStyleChange={onTextStyleChange}
          onParagraphStyleChange={onParagraphStyleChange}
          fontOptions={fontOptions}
          colorOptions={colorOptions}
          allowUnset={styleName !== undefined}
          {...(resolvedNamedStyle !== null && {
            inheritedTextStyle: resolvedNamedStyle.textStyle,
            inheritedParagraphStyle: resolvedNamedStyle.paragraphStyle,
          })}
          headerSlot={
            onStyleNameChange !== undefined && (styleOptions.length > 0 || styleName !== undefined) ? (
              <NamedStyleSelector
                label="기본 단락 스타일"
                options={styleOptions}
                styleName={styleName ?? null}
                override={styleOverride}
                showActionsMenu={styleOverride}
                {...(onClearStyleOverrides !== undefined && { onClearOverrides: onClearStyleOverrides })}
                onStyleNameChange={onStyleNameChange}
                testIdPrefix="page-add-named-style"
              />
            ) : undefined
          }
        />
      </TabsContent>
    </Tabs>
  );
};
