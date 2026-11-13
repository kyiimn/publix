import * as React from 'react';
import {
  RibbonGroup,
  RibbonRow,
  RibbonRadioGroup,
  RibbonRadioItem,
  RibbonTabList,
  RibbonTab,
} from '@publix/ui';
import { ChevronDown, ChevronUp } from 'lucide-react';
import {
  FrameRibbonGroup,
  TableRibbonGroup,
  EditRibbonGroup,
  TextStyleRibbonGroup,
  ThreadRibbonGroup,
  ImageStyleRibbonGroup,
  type RibbonColorOption,
  type RibbonFontOption,
  type RibbonStylePresetOption,
} from '@/components/editor/ribbon';
import type { FramePosition, FrameBorderStyle } from 'layout-element/react';
import type { PartialFrameStyle, PartialImageStyle, PartialTdStyle } from '@/components/editor/popover';
import type { TableBorderSide, TableBorderFaceValue, TableDiagonalSide } from '@/components/editor/table-border-utils';
import { fetchApi } from '@publix/core';
import type { ColorInfoListResponse, FontInfoListResponse, TextStylePresetListResponse } from '@publix/dto';
import type { FrameDimensions } from '@/components/editor/layout-editor-utils';

type RibbonTab = 'home' | 'text' | 'image' | 'table';

type PaddingField = 'pt' | 'pr' | 'pb' | 'pl';

type EditorRibbonProps = {
  // 편집
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  canCopy: boolean;
  onCopy: () => void;
  onPaste: () => void;
  // 프레임 공통
  positionValue: FramePosition | null;
  onPositionChange: (position: FramePosition) => void;
  selectedLayoutCount: number;
  onDeleteClick: () => void;
  onZIndexOrderChange: (order: 'bring-to-front' | 'bring-forward' | 'send-backward' | 'send-to-back') => void;
  lockupSelected: boolean;
  lockupMemberSelected: boolean;
  canCreateLockup: boolean;
  onCreateLockup: () => void;
  onDisbandLockup: () => void;
  onFlipLayoutClick: () => void;
  frameStyle: PartialFrameStyle | undefined;
  onFrameStyleChange: (partial: PartialFrameStyle) => void;
  // 텍스트
  textStyle: Partial<import('layout-element/react').TextStyle> | undefined;
  onTextStyleChange: (partial: Partial<import('layout-element/react').TextStyle>) => void;
  paragraphStyle: Partial<import('layout-element/react').ParagraphStyle> | undefined;
  onParagraphStyleChange: (partial: Partial<import('layout-element/react').ParagraphStyle>) => void;
  textFrameFrameCount: number;
  // 스레드
  showThreadConnectors: boolean;
  onToggleThreadConnectors: () => void;
  threadCanUnlink: boolean;
  threadCanSplit: boolean;
  threadCanLinkSelected: boolean;
  onThreadUnlink: () => void;
  onThreadSplit: () => void;
  onThreadLinkSelected: () => void;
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
};

const RIBBON_TABS: ReadonlyArray<{ value: RibbonTab; label: string }> = [
  { value: 'home', label: '홈' },
  { value: 'text', label: '텍스트' },
  { value: 'image', label: '이미지' },
  { value: 'table', label: '표' },
];

const EditorRibbonImpl = React.forwardRef<HTMLDivElement, EditorRibbonProps>(
  function EditorRibbon(props: EditorRibbonProps, ref: React.ForwardedRef<HTMLDivElement>): React.ReactElement {
    const {
      canUndo, canRedo, onUndo, onRedo, canCopy, onCopy, onPaste,
      positionValue, onPositionChange, selectedLayoutCount, onDeleteClick, onZIndexOrderChange, onFlipLayoutClick,
      lockupSelected, lockupMemberSelected, canCreateLockup, onCreateLockup, onDisbandLockup,
      frameStyle, onFrameStyleChange,
      textStyle, onTextStyleChange, paragraphStyle, onParagraphStyleChange, textFrameFrameCount,
      imageStyle, onImageStyleChange, imageFrameCount,
      tdStyle, onTdStyleChange, selectionKey, cellBlockActive, tableContextActive,
      onInsertRowAbove, onInsertRowBelow, onInsertColLeft, onInsertColRight,
      onDeleteRow, onDeleteCol, canMerge, canUnmerge, onMerge, onUnmerge,
      canEqualize, onEqualizeColWidth, onEqualizeRowHeight, selectedCellCount,
      onApplyTableBorder, onApplyTableDiagonal, onSelectClose,
      aiFitMode, onAiFitModeChange, frameDimensions, onFrameDimensionChange, onPaddingChange,
      showThreadConnectors, onToggleThreadConnectors,
      threadCanUnlink, threadCanSplit, threadCanLinkSelected,
      onThreadUnlink, onThreadSplit, onThreadLinkSelected,
    } = props;

    // ── 공유 상태 — 조건부 그룹이 언마운트되어도 유지 ──
    const [colorOptions, setColorOptions] = React.useState<RibbonColorOption[]>([]);
    const [fontOptions, setFontOptions] = React.useState<RibbonFontOption[]>([]);
    const [stylePresetOptions, setStylePresetOptions] = React.useState<RibbonStylePresetOption[]>([]);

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

    const [activeTab, setActiveTab] = React.useState<RibbonTab>('home');
    const [collapsed, setCollapsed] = React.useState(false);

    const renderTabContent = (tab: RibbonTab): React.ReactElement => {
      switch (tab) {
        case 'home':
          return (
            <div className="flex items-stretch">
              <RibbonGroup label="편집">
                <EditRibbonGroup
                  canUndo={canUndo}
                  canRedo={canRedo}
                  onUndo={onUndo}
                  onRedo={onRedo}
                  canCopy={canCopy}
                  onCopy={onCopy}
                  onPaste={onPaste}
                />
              </RibbonGroup>
              {aiFitMode && onAiFitModeChange && (
                <RibbonGroup label="보기">
                  <RibbonRow>
                    <RibbonRadioGroup
                      value={aiFitMode}
                      onValueChange={(value): void => { if (value === 'auto' || value === 'manual') onAiFitModeChange(value); }}
                      aria-label="AI 자동 맞춤"
                    >
                      <RibbonRadioItem value="manual">수동 맞춤</RibbonRadioItem>
                      <RibbonRadioItem value="auto">자동 맞춤</RibbonRadioItem>
                    </RibbonRadioGroup>
                  </RibbonRow>
                </RibbonGroup>
              )}
              <FrameRibbonGroup
                positionValue={positionValue}
                onPositionChange={onPositionChange}
                selectedLayoutCount={selectedLayoutCount}
                onDeleteClick={onDeleteClick}
                onZIndexOrderChange={onZIndexOrderChange}
                lockupSelected={lockupSelected}
                lockupMemberSelected={lockupMemberSelected}
                canCreateLockup={canCreateLockup}
                onCreateLockup={onCreateLockup}
                onDisbandLockup={onDisbandLockup}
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
            </div>
          );
        case 'text':
          return (
            <div className="flex items-stretch">
              <TextStyleRibbonGroup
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
              <ThreadRibbonGroup
                showConnectors={showThreadConnectors}
                onToggleConnectors={onToggleThreadConnectors}
                canUnlink={threadCanUnlink}
                canSplit={threadCanSplit}
                canLinkSelected={threadCanLinkSelected}
                onUnlink={onThreadUnlink}
                onSplit={onThreadSplit}
                onLinkSelected={onThreadLinkSelected}
              />
            </div>
          );
        case 'image':
          return (
            <div className="flex items-stretch">
              <ImageStyleRibbonGroup
                imageStyle={imageStyle}
                onImageStyleChange={onImageStyleChange}
                imageFrameCount={imageFrameCount}
                selectionKey={selectionKey}
              />
            </div>
          );
        case 'table':
          return (
            <div className="flex items-stretch">
              <TableRibbonGroup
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
            </div>
          );
      }
    };

    return (
      <div ref={ref} className="relative flex flex-col bg-card">
        <div className="flex items-end">
          <RibbonTabList aria-label="리본 탭" className="flex-1">
            {RIBBON_TABS.map((tab) => (
              <RibbonTab
                key={tab.value}
                selected={activeTab === tab.value}
                onClick={() => {
                  setActiveTab(tab.value);
                  setCollapsed(false);
                }}
              >
                {tab.label}
              </RibbonTab>
            ))}
          </RibbonTabList>
        </div>
        {!collapsed && <div className="min-h-16 py-1 pl-1 pr-6 rounded-sm bg-muted m-2 mt-1">{renderTabContent(activeTab)}</div>}
        <button
          type="button"
          onClick={() => setCollapsed((prev) => !prev)}
          onMouseDown={(e: React.MouseEvent<HTMLButtonElement>): void => e.preventDefault()}
          aria-label={collapsed ? '리본 펼치기' : '리본 접기'}
          title={collapsed ? '리본 펼치기' : '리본 접기'}
          className="absolute bottom-2 right-2 flex h-6 shrink-0 cursor-pointer items-center justify-center rounded-sm px-1.5 text-muted-foreground hover:text-foreground"
        >
          {collapsed ? <ChevronDown className="size-4" /> : <ChevronUp className="size-4" />}
        </button>
      </div>
    );
  },
);

export const EditorRibbon = React.memo(EditorRibbonImpl);
