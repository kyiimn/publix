import * as React from 'react';
import {
  RibbonGroup,
  RibbonTabList,
  RibbonTab,
} from '@publix/ui';
import type { TextVariableKind } from 'layout-element/react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import {
  DataMergeRibbonGroup,
  FrameRibbonGroup,
  TableRibbonGroup,
  EditRibbonGroup,
  TextStyleRibbonGroup,
  ThreadRibbonGroup,
  ImageStyleRibbonGroup,
  KinsokuRibbonGroup,
  LongDocRibbonGroup,
  MasterRibbonGroup,
  type RibbonColorOption,
  type RibbonFontOption,
} from '../ribbon';
import { useEditorFeatures } from '../features/features-context';
import { useDocumentResources } from '../../contexts';
import type { UseAlignActionsResult } from '../../hooks/use-align-actions';
import type { FramePosition, FrameBorderStyle } from 'layout-element/react';
import type { ZIndexOrder } from 'layout-element';
import type { PartialFrameStyle, TableBorderSide, TableBorderFaceValue, TableDiagonalSide } from '../frame';
import type { PartialImageStyle, PartialTdStyle } from '../dialog';
import { EditorResourceRegistry } from '../../lib/editor-resources';
import type { DataMergeSource } from '../../lib/data-merge';
import type { FrameDimensions } from '../util/layout-editor-utils';

type RibbonTab = 'home' | 'text' | 'image' | 'table' | 'data-merge' | 'master';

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
  /** 찾기/바꾸기 다이얼로그 열기 (홈 탭, findReplace 피처 시). */
  onOpenFindReplace?: () => void;
  // 프레임 공통
  positionValue: FramePosition | null;
  onPositionChange: (position: FramePosition) => void;
  selectedLayoutCount: number;
  onDeleteClick: () => void;
  onZIndexOrderChange: (order: ZIndexOrder) => void;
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
  // 명명 스타일
  styleName: string | null | undefined;
  styleNameMixed: boolean;
  styleNameOverride: boolean;
  onStyleNameChange: (name: string | null) => void;
  styleOptions: { value: string; label: string }[];
  characterStyleName: string | null | undefined;
  characterStyleNameMixed: boolean;
  characterStyleNameOverride: boolean;
  characterStyleDisabled: boolean;
  onCharacterStyleNameChange: (name: string | null) => void;
  characterStyleOptions: { value: string; label: string }[];
  onClearParagraphOverrides?: () => void;
  onRedefineParagraphStyle?: () => void;
  onApplyStyleThenNext?: (name: string) => void;
  onClearCharacterOverrides?: () => void;
  onRedefineCharacterStyle?: () => void;
  /** 스타일/색 리소스 갱신 버전 — 증가 시 색·폰트 옵션을 재로드한다. */
  resourcesVersion: number;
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
  selectedFrameContentType?: 'frame' | 'image' | 'text-frame' | 'table' | null;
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
  rowAutoGrow?: boolean;
  onToggleRowAutoGrow?: () => void;
  headerRowCount?: number;
  onHeaderRowCountChange?: (count: number) => void;
  rowHeightMm?: number;
  onRowHeightChange?: (heightMm: number) => void;
  rowMaxHeightMm?: number;
  onRowMaxHeightChange?: (maxHeightMm: number) => void;
  footerRowCount?: number;
  onFooterRowCountChange?: (count: number) => void;
  rowKeepWithNext?: boolean;
  onToggleRowKeepWithNext?: () => void;
  rowBreakBefore?: boolean;
  onToggleRowBreakBefore?: () => void;
  onSplitTableToNextFrame?: () => void;
  selectedCellCount: number;
  onApplyTableBorder: (side: TableBorderSide, face: TableBorderFaceValue) => void;
  onApplyTableDiagonal: (side: TableDiagonalSide, width: number, color: string | undefined) => void;
  onSelectClose?: () => void;
  frameDimensions?: FrameDimensions;
  onFrameDimensionChange?: (field: 'x' | 'y' | 'w' | 'h', value: number) => void;
  onPaddingChange?: (field: PaddingField, value: number) => void;
  onInsertTextVariable?: (kind: TextVariableKind) => void;
  isTextEditing?: boolean;
  noteFocused?: boolean;
  onIndentList?: (delta: 1 | -1) => boolean;
  isMasterEditing?: boolean;
  onEditMasterOptions?: () => void;
  onEditMasterSpec?: () => void;
  onCreateMaster?: () => void;
  onDuplicateMaster?: () => void;
  onExitMasterEdit?: () => void;
  /** 정렬·분배 액션 파사드 (useAlignActions). 미지정 시 그룹 미렌더. */
  alignActions?: UseAlignActionsResult;
  // 장문(목차·각주·미주)
  onOpenTocDialog?: () => void;
  onUpdateToc?: () => void;
  onOpenTocStyles?: () => void;
  onInsertFootnote?: () => void;
  onInsertEndnote?: () => void;
  onOpenFootnoteOptions?: () => void;
  onOpenEndnoteOptions?: () => void;
  onConvertFootnotesToEndnotes?: () => void;
  onConvertEndnotesToFootnotes?: () => void;
  onOpenCrossRefInsert?: () => void;
  onUpdateAllCrossRefs?: () => void;
  onInsertTextAnchor?: () => void;
  onOpenIndexReference?: () => void;
  onOpenIndexGenerate?: () => void;
  // 데이터 병합
  onSelectDataSource?: () => Promise<DataMergeSource | null | undefined>;
  onOpenPlacementOptions?: () => void;
};

const RIBBON_TABS: ReadonlyArray<{ value: RibbonTab; label: string }> = [
  { value: 'home', label: '홈' },
  { value: 'text', label: '텍스트' },
  { value: 'image', label: '이미지' },
  { value: 'table', label: '표' },
  { value: 'data-merge', label: '데이터' },
];

const EditorRibbonImpl = React.forwardRef<HTMLDivElement, EditorRibbonProps>(
  function EditorRibbon(props: EditorRibbonProps, ref: React.ForwardedRef<HTMLDivElement>): React.ReactElement {
    const {
      canUndo, canRedo, onUndo, onRedo, canCopy, onCopy, onPaste, onOpenFindReplace,
      positionValue, onPositionChange, selectedLayoutCount, onDeleteClick, onZIndexOrderChange, onFlipLayoutClick,
      lockupSelected, lockupMemberSelected, canCreateLockup, onCreateLockup, onDisbandLockup,
      frameStyle, onFrameStyleChange,
      textStyle, onTextStyleChange, paragraphStyle, onParagraphStyleChange, textFrameFrameCount,
      styleName, styleNameMixed, styleNameOverride, onStyleNameChange, styleOptions,
      characterStyleName, characterStyleNameMixed, characterStyleNameOverride, characterStyleDisabled, onCharacterStyleNameChange, characterStyleOptions,
      onClearParagraphOverrides, onRedefineParagraphStyle, onApplyStyleThenNext, onClearCharacterOverrides, onRedefineCharacterStyle,
      resourcesVersion,
      imageStyle, onImageStyleChange, imageFrameCount,
      tdStyle, onTdStyleChange, selectionKey, cellBlockActive, tableContextActive,
      onInsertRowAbove, onInsertRowBelow, onInsertColLeft, onInsertColRight,
      onDeleteRow, onDeleteCol, canMerge, canUnmerge, onMerge, onUnmerge,
      canEqualize, onEqualizeColWidth, onEqualizeRowHeight, rowAutoGrow, onToggleRowAutoGrow,
      headerRowCount, onHeaderRowCountChange,
      rowHeightMm, onRowHeightChange,
      rowMaxHeightMm, onRowMaxHeightChange,
      footerRowCount, onFooterRowCountChange,
      rowKeepWithNext, onToggleRowKeepWithNext,
      rowBreakBefore, onToggleRowBreakBefore,
      onSplitTableToNextFrame,
      selectedCellCount,
      onApplyTableBorder, onApplyTableDiagonal, onSelectClose,
      frameDimensions, onFrameDimensionChange, onPaddingChange,
      showThreadConnectors, onToggleThreadConnectors,
      threadCanUnlink, threadCanSplit, threadCanLinkSelected,
      onThreadUnlink, onThreadSplit, onThreadLinkSelected,
      onInsertTextVariable,
      isTextEditing = true,
      noteFocused = false,
      onIndentList,
      isMasterEditing = false,
      selectedFrameContentType,
      onEditMasterOptions,
      onEditMasterSpec,
      onCreateMaster,
      onDuplicateMaster,
      onExitMasterEdit,
      alignActions,
      onOpenTocDialog,
      onUpdateToc,
      onOpenTocStyles,
      onInsertFootnote,
      onInsertEndnote,
      onOpenFootnoteOptions,
      onOpenEndnoteOptions,
      onConvertFootnotesToEndnotes,
      onConvertEndnotesToFootnotes,
      onOpenCrossRefInsert,
      onUpdateAllCrossRefs,
      onInsertTextAnchor,
      onOpenIndexReference,
      onOpenIndexGenerate,
      onSelectDataSource,
      onOpenPlacementOptions,
    } = props;

    const features = useEditorFeatures();
    const docResources = useDocumentResources();

    // ── 공유 상태 — 조건부 그룹이 언마운트되어도 유지 ──
    const [fallbackColorOptions, setFallbackColorOptions] = React.useState<RibbonColorOption[]>([]);
    const [fontOptions, setFontOptions] = React.useState<RibbonFontOption[]>([]);

    React.useEffect(() => {
      let cancelled = false;
      if (!docResources.hasDocumentContext) {
        void EditorResourceRegistry.loadColors()
          .then((items) => { if (!cancelled) setFallbackColorOptions(items); })
          .catch(() => { });
      }
      void EditorResourceRegistry.loadFonts()
        .then((items) => { if (!cancelled) setFontOptions(items); })
        .catch(() => { });
      return () => { cancelled = true; };
    }, [resourcesVersion, docResources.hasDocumentContext]);

    const colorOptions = docResources.hasDocumentContext ? docResources.colorOptions : fallbackColorOptions;

    const [frameBrushWidth, setFrameBrushWidth] = React.useState<number>(0.5);
    const [tableBrushStyle, setTableBrushStyle] = React.useState<FrameBorderStyle>('solid');
    const [tableBrushWidth, setTableBrushWidth] = React.useState<number>(0.3);
    const [tableBrushColor, setTableBrushColor] = React.useState<string | null>(null);
    const [tableDiagonalWidth, setTableDiagonalWidth] = React.useState<number>(0.2);

    React.useEffect(() => {
      if (colorOptions.length === 0) {
        if (tableBrushColor !== null) setTableBrushColor(null);
      } else if (tableBrushColor === null || !colorOptions.some((c) => c.name === tableBrushColor)) {
        const firstColor = colorOptions[0];
        if (firstColor !== undefined) setTableBrushColor(firstColor.name);
      }
    }, [colorOptions, tableBrushColor]);

    const [activeTab, setActiveTab] = React.useState<RibbonTab>(isMasterEditing ? 'master' : 'home');
    const [collapsed, setCollapsed] = React.useState(false);

    const prevIsMasterEditingRef = React.useRef(isMasterEditing);
    React.useEffect(() => {
      const wasMaster = prevIsMasterEditingRef.current;
      prevIsMasterEditingRef.current = isMasterEditing;
      if (!wasMaster && isMasterEditing) {
        setActiveTab('master');
        setCollapsed(false);
      } else if (wasMaster && !isMasterEditing) {
        setActiveTab((prev) => (prev === 'master' ? 'home' : prev));
      }
    }, [isMasterEditing]);

    const visibleTabs = React.useMemo(() => {
      const base = RIBBON_TABS.filter((tab) => tab.value !== 'data-merge' || features.dataMerge);
      return isMasterEditing ? [...base, { value: 'master' as const, label: '마스터' }] : base;
    }, [isMasterEditing, features.dataMerge]);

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
                  {...(features.findReplace && onOpenFindReplace !== undefined && { onFindReplace: onOpenFindReplace })}
                />
              </RibbonGroup>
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
                {...(features.alignAndDistribute !== false && alignActions !== undefined && { alignActions })}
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
                styleOptions={styleOptions}
                styleName={styleName}
                styleNameMixed={styleNameMixed}
                styleNameOverride={styleNameOverride}
                onStyleNameChange={onStyleNameChange}
                characterStyleOptions={characterStyleOptions}
                characterStyleName={characterStyleName}
                characterStyleNameMixed={characterStyleNameMixed}
                characterStyleNameOverride={characterStyleNameOverride}
                characterStyleDisabled={characterStyleDisabled}
                onCharacterStyleNameChange={onCharacterStyleNameChange}
                onClearParagraphOverrides={onClearParagraphOverrides}
                onRedefineParagraphStyle={onRedefineParagraphStyle}
                onApplyStyleThenNext={onApplyStyleThenNext}
                onClearCharacterOverrides={onClearCharacterOverrides}
                onRedefineCharacterStyle={onRedefineCharacterStyle}
                onSelectClose={onSelectClose}
                onIndentList={onIndentList}
                noteFocused={noteFocused}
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
              <KinsokuRibbonGroup
                paragraphStyle={paragraphStyle}
                onParagraphStyleChange={onParagraphStyleChange}
                textStyleDisabled={textStyle === undefined}
                isTextEditing={isTextEditing && !noteFocused}
                onInsertTextVariable={onInsertTextVariable}
                onSelectClose={onSelectClose}
              />
              <LongDocRibbonGroup
                isTextEditing={isTextEditing && !noteFocused}
                noteFocused={noteFocused}
                {...(onOpenTocDialog !== undefined && { onOpenTocDialog })}
                {...(onUpdateToc !== undefined && { onUpdateToc })}
                {...(onOpenTocStyles !== undefined && { onOpenTocStyles })}
                {...(onInsertFootnote !== undefined && { onInsertFootnote })}
                {...(onInsertEndnote !== undefined && { onInsertEndnote })}
                {...(onOpenFootnoteOptions !== undefined && { onOpenFootnoteOptions })}
                {...(onOpenEndnoteOptions !== undefined && { onOpenEndnoteOptions })}
                {...(onConvertFootnotesToEndnotes !== undefined && { onConvertFootnotesToEndnotes })}
                {...(onConvertEndnotesToFootnotes !== undefined && { onConvertEndnotesToFootnotes })}
                {...(onOpenCrossRefInsert !== undefined && { onOpenCrossRefInsert })}
                {...(onUpdateAllCrossRefs !== undefined && { onUpdateAllCrossRefs })}
                {...(onInsertTextAnchor !== undefined && { onInsertTextAnchor })}
                {...(onOpenIndexReference !== undefined && { onOpenIndexReference })}
                {...(onOpenIndexGenerate !== undefined && { onOpenIndexGenerate })}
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
                tableContextActive={tableContextActive}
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
                {...(rowAutoGrow !== undefined && { rowAutoGrow })}
                {...(onToggleRowAutoGrow !== undefined && { onToggleRowAutoGrow })}
                {...(headerRowCount !== undefined && { headerRowCount })}
                {...(onHeaderRowCountChange !== undefined && { onHeaderRowCountChange })}
                {...(rowHeightMm !== undefined && { rowHeightMm })}
                {...(onRowHeightChange !== undefined && { onRowHeightChange })}
                {...(rowMaxHeightMm !== undefined && { rowMaxHeightMm })}
                {...(onRowMaxHeightChange !== undefined && { onRowMaxHeightChange })}
                {...(footerRowCount !== undefined && { footerRowCount })}
                {...(onFooterRowCountChange !== undefined && { onFooterRowCountChange })}
                {...(rowKeepWithNext !== undefined && { rowKeepWithNext })}
                {...(onToggleRowKeepWithNext !== undefined && { onToggleRowKeepWithNext })}
                {...(rowBreakBefore !== undefined && { rowBreakBefore })}
                {...(onToggleRowBreakBefore !== undefined && { onToggleRowBreakBefore })}
                {...(onSplitTableToNextFrame !== undefined && { onSplitTableToNextFrame })}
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
        case 'data-merge':
          return (
            <div className="flex items-stretch">
              <DataMergeRibbonGroup
                onSelectDataSource={onSelectDataSource}
                onOpenPlacementOptions={onOpenPlacementOptions}
              />
            </div>
          );
        case 'master':
          return (
            <div className="flex items-stretch">
              <MasterRibbonGroup
                selectedLayoutCount={selectedLayoutCount}
                lockupMemberSelected={lockupMemberSelected}
                frameStyle={frameStyle}
                onFrameStyleChange={onFrameStyleChange}
                selectedFrameContentType={selectedFrameContentType}
                onInsertTextVariable={onInsertTextVariable}
                onEditMasterOptions={onEditMasterOptions}
                onEditMasterSpec={onEditMasterSpec}
                onCreateMaster={onCreateMaster}
                onDuplicateMaster={onDuplicateMaster}
                onExitMasterEdit={onExitMasterEdit}
              />
            </div>
          );
      }
    };

    return (
      <div ref={ref} className="relative flex flex-col bg-ribbon-shell border-b border-border/70">
        <div className="flex items-end">
          <RibbonTabList aria-label="리본 탭" className="flex-1">
            {visibleTabs.map((tab) => (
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
        {!collapsed && (
          <div
            className="mx-2 mb-2 mt-1 min-h-16 overflow-x-auto rounded-[8px] border border-ribbon-border bg-ribbon-surface py-1.5 pl-1 pr-7"
            style={{ boxShadow: 'var(--ribbon-shadow)' }}
          >
            {renderTabContent(activeTab)}
          </div>
        )}
        <button
          type="button"
          onClick={() => setCollapsed((prev) => !prev)}
          onMouseDown={(e: React.MouseEvent<HTMLButtonElement>): void => e.preventDefault()}
          aria-label={collapsed ? '리본 펼치기' : '리본 접기'}
          title={collapsed ? '리본 펼치기' : '리본 접기'}
          className="absolute bottom-3 right-3 flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-[4px] text-muted-foreground transition-colors hover:bg-ribbon-hover hover:text-foreground"
        >
          {collapsed ? <ChevronDown className="size-4" /> : <ChevronUp className="size-4" />}
        </button>
      </div>
    );
  },
);

export const EditorRibbon = React.memo(EditorRibbonImpl);
