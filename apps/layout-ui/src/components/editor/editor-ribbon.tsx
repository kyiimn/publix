import * as React from 'react';
import {
  Tabs,
  TabsList,
  TabsTrigger,
  cn,
} from '@publix/ui';
import {
  FrameToolbarGroup,
  TableToolbarGroup,
  EditToolbarGroup,
  TextStyleToolbarGroup,
  ImageStyleToolbarGroup,
  type ToolbarColorOption,
  type ToolbarFontOption,
  type ToolbarStylePresetOption,
} from '@/components/editor/toolbar';
import type { FramePosition, FrameBorderStyle } from 'layout-element/react';
import type { PartialFrameStyle, PartialImageStyle, PartialTdStyle } from '@/components/editor/popover';
import type { TableBorderSide, TableBorderFaceValue, TableDiagonalSide } from '@/components/editor/table-border-utils';
import { fetchApi } from '@publix/core';
import type { ColorInfoListResponse, FontInfoListResponse, TextStylePresetListResponse } from '@publix/dto';
import type { FrameDimensions } from '@/components/editor/layout-editor-utils';
import type { ColumnSetting } from '@/components/editor/column-setting';
import { Settings } from 'lucide-react';
import { RibbonGroup, RibbonStack, RibbonRow, RibbonLargeButton } from './ribbon-group';

type RibbonTab = 'home' | 'frame' | 'text' | 'image' | 'table';

type PaddingField = 'pt' | 'pr' | 'pb' | 'pl';

type EditorRibbonProps = {
  // 편집
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  // 프레임 공통
  positionValue: FramePosition | null;
  onPositionChange: (position: FramePosition) => void;
  selectedLayoutCount: number;
  onDeleteClick: () => void;
  onZIndexOrderChange: (order: 'bring-to-front' | 'bring-forward' | 'send-backward' | 'send-to-back') => void;
  onFlipLayoutClick: () => void;
  frameStyle: PartialFrameStyle | undefined;
  onFrameStyleChange: (partial: PartialFrameStyle) => void;
  // 텍스트
  textStyle: Partial<import('layout-element/react').TextStyle> | undefined;
  onTextStyleChange: (partial: Partial<import('layout-element/react').TextStyle>) => void;
  paragraphStyle: Partial<import('layout-element/react').ParagraphStyle> | undefined;
  onParagraphStyleChange: (partial: Partial<import('layout-element/react').ParagraphStyle>) => void;
  textFrameFrameCount: number;
  // 이미지
  imageStyle: PartialImageStyle | undefined;
  onImageStyleChange: (partial: PartialImageStyle) => void;
  imageFrameCount: number;
  // 표
  tdStyle: PartialTdStyle | undefined;
  onTdStyleChange: (partial: PartialTdStyle) => void;
  selectionKey: string;
  cellBlockActive: boolean;
  tableContextActive: boolean;
  onInsertRowAbove: () => void;
  onInsertRowBelow: () => void;
  onInsertColLeft: () => void;
  onInsertColRight: () => void;
  onDeleteRow: () => void;
  onDeleteCol: () => void;
  canMerge: boolean;
  canUnmerge: boolean;
  onMerge: () => void;
  onUnmerge: () => void;
  canEqualize: boolean;
  onEqualizeColWidth: () => void;
  onEqualizeRowHeight: () => void;
  selectedCellCount: number;
  onApplyTableBorder: (side: TableBorderSide, face: TableBorderFaceValue) => void;
  onApplyTableDiagonal: (side: TableDiagonalSide, width: number, color: string | undefined) => void;
  onSelectClose?: () => void;
  // 하단 바에서 흡수
  aiFitMode?: 'auto' | 'manual';
  onAiFitModeChange?: (mode: 'auto' | 'manual') => void;
  frameDimensions?: FrameDimensions;
  onFrameDimensionChange?: (field: 'x' | 'y' | 'w' | 'h', value: number) => void;
  onPaddingChange?: (field: PaddingField, value: number) => void;
  // 문서/상태
  onDocumentSettingOpen: () => void;
  pageWidth: number;
  pageHeight: number;
  columnSetting: ColumnSetting;
};

const RIBBON_TABS: ReadonlyArray<{ value: RibbonTab; label: string }> = [
  { value: 'home', label: '홈' },
  { value: 'frame', label: '프레임' },
  { value: 'text', label: '텍스트' },
  { value: 'image', label: '이미지' },
  { value: 'table', label: '표' },
];

function selectionSummary(
  selectedLayoutCount: number,
  textFrameFrameCount: number,
  imageFrameCount: number,
  tableContextActive: boolean,
  selectedCellCount: number,
): string {
  if (selectedLayoutCount === 0) return '선택 없음';
  const parts: string[] = [];
  if (textFrameFrameCount > 0) parts.push(`텍스트 ${textFrameFrameCount}`);
  if (imageFrameCount > 0) parts.push(`이미지 ${imageFrameCount}`);
  if (tableContextActive) parts.push(`표 셀 ${selectedCellCount}`);
  return parts.length > 0 ? parts.join(' · ') : `프레임 ${selectedLayoutCount}`;
}

const EditorRibbonImpl = React.forwardRef<HTMLDivElement, EditorRibbonProps>(
  function EditorRibbon(props: EditorRibbonProps, ref: React.ForwardedRef<HTMLDivElement>): React.ReactElement {
    const {
      canUndo, canRedo, onUndo, onRedo,
      positionValue, onPositionChange, selectedLayoutCount, onDeleteClick, onZIndexOrderChange, onFlipLayoutClick,
      frameStyle, onFrameStyleChange,
      textStyle, onTextStyleChange, paragraphStyle, onParagraphStyleChange, textFrameFrameCount,
      imageStyle, onImageStyleChange, imageFrameCount,
      tdStyle, onTdStyleChange, selectionKey, cellBlockActive, tableContextActive,
      onInsertRowAbove, onInsertRowBelow, onInsertColLeft, onInsertColRight,
      onDeleteRow, onDeleteCol, canMerge, canUnmerge, onMerge, onUnmerge,
      canEqualize, onEqualizeColWidth, onEqualizeRowHeight, selectedCellCount,
      onApplyTableBorder, onApplyTableDiagonal, onSelectClose,
      aiFitMode, onAiFitModeChange, frameDimensions, onFrameDimensionChange, onPaddingChange,
      onDocumentSettingOpen, pageWidth, pageHeight, columnSetting,
    } = props;

    // ── 공유 상태 — 조건부 그룹이 언마운트되어도 유지 ──
    const [colorOptions, setColorOptions] = React.useState<ToolbarColorOption[]>([]);
    const [fontOptions, setFontOptions] = React.useState<ToolbarFontOption[]>([]);
    const [stylePresetOptions, setStylePresetOptions] = React.useState<ToolbarStylePresetOption[]>([]);

    React.useEffect(() => {
      void fetchApi<ColorInfoListResponse>('/code/color-info?isUse=true')
        .then((data) => {
          if (data) {
            setColorOptions(data.items.map((c) => ({
              name: c.name, cyan: c.cyan, magenta: c.magenta, yellow: c.yellow, black: c.black,
            })));
          }
        })
        .catch(() => { });
      void fetchApi<FontInfoListResponse>('/code/font-info?isUse=true')
        .then((data) => { if (data) setFontOptions(data.items.map((f) => ({ name: f.name }))); })
        .catch(() => { });
      void fetchApi<TextStylePresetListResponse>('/code/text-style-preset?isUse=true')
        .then((data) => {
          if (data) {
            setStylePresetOptions(data.items.map((p) => ({
              uid: p.uid, name: p.name, textStyle: p.data.textStyle, paragraphStyle: p.data.paragraphStyle,
            })));
          }
        })
        .catch(() => { });
    }, []);

    const [frameBrushWidth, setFrameBrushWidth] = React.useState<number>(0.5);
    const [tableBrushStyle, setTableBrushStyle] = React.useState<FrameBorderStyle>('solid');
    const [tableBrushWidth, setTableBrushWidth] = React.useState<number>(0.3);
    const [tableBrushColor, setTableBrushColor] = React.useState<string | null>(null);
    const [tableDiagonalWidth, setTableDiagonalWidth] = React.useState<number>(0.2);

    React.useEffect(() => {
      if (colorOptions.length > 0 && tableBrushColor === null) setTableBrushColor(colorOptions[0]!.name);
    }, [colorOptions, tableBrushColor]);

    // ── 탭 자동 전환 ──
    const [activeTab, setActiveTab] = React.useState<RibbonTab>('home');

    const mostSpecificTab = React.useCallback((): RibbonTab => {
      if (textFrameFrameCount > 0) return 'text';
      if (imageFrameCount > 0) return 'image';
      if (tableContextActive) return 'table';
      return 'frame';
    }, [textFrameFrameCount, imageFrameCount, tableContextActive]);

    const prevCountRef = React.useRef(0);
    React.useEffect(() => {
      const count = selectedLayoutCount;
      const prev = prevCountRef.current;
      prevCountRef.current = count;
      if (count > 0 && prev === 0) setActiveTab(mostSpecificTab());
      else if (count === 0) setActiveTab('home');
    }, [selectedLayoutCount, mostSpecificTab]);

    const renderTabContent = (tab: RibbonTab): React.ReactElement => {
      switch (tab) {
        case 'home':
          return (
            <div className="flex items-stretch">
              <RibbonGroup label="편집">
                <RibbonStack>
                  <RibbonRow>
                    <EditToolbarGroup canUndo={canUndo} canRedo={canRedo} onUndo={onUndo} onRedo={onRedo} />
                  </RibbonRow>
                </RibbonStack>
              </RibbonGroup>
              {aiFitMode && onAiFitModeChange && (
                <RibbonGroup label="보기">
                  <RibbonRow>
                    <Tabs
                      value={aiFitMode}
                      onValueChange={(value): void => { if (value === 'auto' || value === 'manual') onAiFitModeChange(value); }}
                      className="flex-row gap-0"
                    >
                      <TabsList className="h-7" aria-label="AI 자동 맞춤">
                        <TabsTrigger value="manual" className="px-2 text-xs">수동 맞춤</TabsTrigger>
                        <TabsTrigger value="auto" className="px-2 text-xs">자동 맞춤</TabsTrigger>
                      </TabsList>
                    </Tabs>
                  </RibbonRow>
                </RibbonGroup>
              )}
              <RibbonGroup label="문서">
                <RibbonLargeButton
                  icon={<Settings className="size-8" />}
                  label="문서 설정"
                  onClick={onDocumentSettingOpen}
                />
              </RibbonGroup>
            </div>
          );
        case 'frame':
          return (
            <div className="flex items-stretch">
              {frameStyle != null ? (
                <FrameToolbarGroup
                  positionValue={positionValue}
                  onPositionChange={onPositionChange}
                  selectedLayoutCount={selectedLayoutCount}
                  onDeleteClick={onDeleteClick}
                  onZIndexOrderChange={onZIndexOrderChange}
                  onFlipLayoutClick={onFlipLayoutClick}
                  onFrameStyleChange={onFrameStyleChange}
                  frameStyle={frameStyle}
                  colorOptions={colorOptions}
                  brushWidth={frameBrushWidth}
                  onBrushWidthChange={setFrameBrushWidth}
                  frameDimensions={frameDimensions}
                  onFrameDimensionChange={onFrameDimensionChange}
                  onPaddingChange={onPaddingChange}
                />
              ) : (
                <RibbonGroup label="프레임">
                  <span className="text-xs text-muted-foreground">프레임을 선택하세요</span>
                </RibbonGroup>
              )}
            </div>
          );
        case 'text':
          return (
            <div className="flex items-stretch">
              {textFrameFrameCount > 0 ? (
                <TextStyleToolbarGroup
                  textStyle={textStyle}
                  onTextStyleChange={onTextStyleChange}
                  paragraphStyle={paragraphStyle}
                  onParagraphStyleChange={onParagraphStyleChange}
                  textFrameFrameCount={textFrameFrameCount}
                  selectionKey={selectionKey}
                  fontOptions={fontOptions}
                  colorOptions={colorOptions}
                  stylePresetOptions={stylePresetOptions}
                  onSelectClose={onSelectClose}
                />
              ) : (
                <RibbonGroup label="텍스트">
                  <span className="text-xs text-muted-foreground">텍스트 프레임을 선택하세요</span>
                </RibbonGroup>
              )}
            </div>
          );
        case 'image':
          return (
            <div className="flex items-stretch">
              {imageFrameCount > 0 ? (
                <ImageStyleToolbarGroup
                  imageStyle={imageStyle}
                  onImageStyleChange={onImageStyleChange}
                  imageFrameCount={imageFrameCount}
                  selectionKey={selectionKey}
                />
              ) : (
                <RibbonGroup label="이미지">
                  <span className="text-xs text-muted-foreground">이미지를 선택하세요</span>
                </RibbonGroup>
              )}
            </div>
          );
        case 'table':
          return (
            <div className="flex items-stretch">
              {tableContextActive ? (
                <TableToolbarGroup
                  cellBlockActive={cellBlockActive}
                  onInsertRowAbove={onInsertRowAbove}
                  onInsertRowBelow={onInsertRowBelow}
                  onInsertColLeft={onInsertColLeft}
                  onInsertColRight={onInsertColRight}
                  onDeleteRow={onDeleteRow}
                  onDeleteCol={onDeleteCol}
                  canMerge={canMerge}
                  canUnmerge={canUnmerge}
                  onMerge={onMerge}
                  onUnmerge={onUnmerge}
                  canEqualize={canEqualize}
                  onEqualizeColWidth={onEqualizeColWidth}
                  onEqualizeRowHeight={onEqualizeRowHeight}
                  selectedCellCount={selectedCellCount}
                  onApplyTableBorder={onApplyTableBorder}
                  tdStyle={tdStyle}
                  onTdStyleChange={onTdStyleChange}
                  onApplyTableDiagonal={onApplyTableDiagonal}
                  colorOptions={colorOptions}
                  brushStyle={tableBrushStyle}
                  onBrushStyleChange={setTableBrushStyle}
                  brushWidth={tableBrushWidth}
                  onBrushWidthChange={setTableBrushWidth}
                  brushColor={tableBrushColor}
                  onBrushColorChange={setTableBrushColor}
                  diagonalWidth={tableDiagonalWidth}
                  onDiagonalWidthChange={setTableDiagonalWidth}
                  diagonalColor={tdStyle?.diagonalColor ?? null}
                />
              ) : (
                <RibbonGroup label="표">
                  <span className="text-xs text-muted-foreground">표 셀을 선택하세요</span>
                </RibbonGroup>
              )}
            </div>
          );
      }
    };

    return (
      <div ref={ref} className="flex flex-col border-b bg-card">
        <div className="flex items-end gap-1 border-b border-border px-2 pt-1">
          {RIBBON_TABS.map((tab) => (
            <button
              key={tab.value}
              type="button"
              onClick={() => setActiveTab(tab.value)}
              className={cn(
                'rounded-t px-3 py-1 text-xs',
                activeTab === tab.value
                  ? 'border border-b-0 border-border bg-background font-medium text-foreground'
                  : 'text-muted-foreground hover:bg-muted/50',
              )}
            >
              {tab.label}
            </button>
          ))}
        </div>
        <div className="min-h-16 px-1 py-1">{renderTabContent(activeTab)}</div>
        <div className="flex items-center justify-between border-t border-border px-3 py-0.5 text-[11px] text-muted-foreground">
          <span>{selectionSummary(selectedLayoutCount, textFrameFrameCount, imageFrameCount, tableContextActive, selectedCellCount)}</span>
          <span>{pageWidth} × {pageHeight} mm · {columnSetting.columnCount}단</span>
        </div>
      </div>
    );
  },
);

export const EditorRibbon = React.memo(EditorRibbonImpl);
