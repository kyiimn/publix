import * as React from 'react';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { Separator } from '@/components/ui/separator';
import { PanelRightIcon, PanelRightCloseIcon } from 'lucide-react';
import { BoxToolbarGroup } from '@/components/editor/toolbar/box-toolbar-group';
import { TableToolbarGroup } from '@/components/editor/toolbar/table-toolbar-group';
import { EditToolbarGroup } from '@/components/editor/toolbar/edit-toolbar-group';
import { TextStyleToolbarGroup } from '@/components/editor/toolbar/text-style-toolbar-group';
import { ImageStyleToolbarGroup } from '@/components/editor/toolbar/image-style-toolbar-group';
import type { BoxPosition, BoxBorderStyle } from 'layout-element/react';
import { TextStylePopover } from '@/components/editor/popover/text-style-popover';
import { ColumnSettingPopover } from '@/components/editor/popover/column-setting-popover';
import { BoxStylePopover, type PartialBoxStyle } from '@/components/editor/popover/box-style-popover';
import { ImageStylePopover, type PartialImageStyle } from '@/components/editor/popover/image-style-popover';
import { TdStylePopover, type PartialTdStyle } from '@/components/editor/popover/td-style-popover';
import type { ColumnSetting } from '@/components/editor/column-setting';
import type { TextStyle, ParagraphStyle } from 'layout-element/react';
import { type LayoutEditorRole } from '@/components/editor/box-role';
import { type TableBorderSide, type TableBorderFaceValue, type TableDiagonalSide } from '@/components/editor/table-border-utils';
import { type ToolbarColorOption, type ToolbarFontOption, type ZIndexOrder } from '@/components/editor/toolbar/shared';
import { fetchApi } from '@/lib/api';
import type { ColorInfoListResponse, FontInfoListResponse } from '@paper-gen/dto';

/**
 * 편집기 상단 툴바에서 관리하는 팝오버 활성 상태.
 * @readonly
 */
export type ActivePopover = 'text-style' | 'column-setting' | 'box-style' | 'image-style' | 'td-style' | null;

/** 하위 호환 재export — 기존 import 경로 유지용. 신규 코드는 toolbar/shared에서 직접 import한다. */
export type { ToolbarColorOption, ToolbarFontOption } from '@/components/editor/toolbar/shared';
export type { ZIndexOrder } from '@/components/editor/toolbar/shared';

type EditorToolbarProps = {
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  positionValue: BoxPosition | null;
  /** position 탭 변경 콜백. */
  onPositionChange: (position: BoxPosition) => void;
  /** 선택된 레이아웃 수. 0이면 삭제 버튼 비활성화. */
  selectedLayoutCount: number;
  /** 삭제 확인 다이얼로그 열기 콜백. */
  onDeleteClick: () => void;
  /** z-index 순서 변경 콜백. 선택된 박스가 없으면 호출되지 않는다. */
  onZIndexOrderChange: (order: ZIndexOrder) => void;
  /** 박스 스타일 팝오버에 전달할 부분 스타일. */
  boxStyle: PartialBoxStyle | undefined;
  /** 박스 스타일 변경 콜백. */
  onBoxStyleChange: (partial: PartialBoxStyle) => void;
  /** 선택된 박스의 content 타입. role 필터링에 사용. */
  boxContentType: 'image' | 'paragraph' | 'table' | null | undefined;
  /** LayoutEditor의 역할. role/priority 조건부 표시에 사용. */
  editorRole: LayoutEditorRole | undefined;
  /** 단 설정 팝오버에 전달할 단 설정. */
  columnSetting: ColumnSetting | undefined;
  /** 단 설정 변경 콜백. */
  onColumnSettingChange: (setting: ColumnSetting) => void;
  /** 단 설정 팝오버에 전달할 편집 가능 너비. */
  editableWidth: number | undefined;
  /** 텍스트 스타일 팝오버에 전달할 부분 스타일. */
  textStyle: Partial<TextStyle> | undefined;
  /** 텍스트 스타일 변경 콜백. */
  onTextStyleChange: (partial: Partial<TextStyle>) => void;
  /** 단락 스타일 팝오버에 전달할 부분 스타일. */
  paragraphStyle: Partial<ParagraphStyle> | undefined;
  /** 단락 스타일 변경 콜백. */
  onParagraphStyleChange: (partial: Partial<ParagraphStyle>) => void;
  /** 단락 박스 수 — 0이면 텍스트/단락 팝오버 비활성화. */
  paragraphBoxCount: number;
  /** 이미지 스타일 팝오버에 전달할 부분 스타일. */
  imageStyle: PartialImageStyle | undefined;
  /** 이미지 스타일 변경 콜백. */
  onImageStyleChange: (partial: PartialImageStyle) => void;
  /** 이미지 박스 수 — 0이면 이미지 팝오버 비활성화. */
  imageBoxCount: number;
  /** 선택된 TD에서 추출한 셀 스타일. undefined면 TD 팝오버 비활성화. */
  tdStyle: PartialTdStyle | undefined;
  /** TD 스타일 변경 콜백. */
  onTdStyleChange: (partial: PartialTdStyle) => void;
  /** 선택된 TD 수 — 0이면 TD 팝오버 비활성화. */
  tdCount: number;
  /**
   * 선택 대상의 고유 키. 팝오버 내부의 숫자 입력 필드가
   * 부모 재렌더링에 의해 덮어써지지 않도록 동기화 기준으로 사용된다.
   */
  selectionKey: string;
  /** 활성 팝오버 상태. */
  activePopover: ActivePopover;
  /** 팝오버 활성 상태 변경 콜백. */
  onActivePopoverChange: (popover: ActivePopover) => void;
  sidebarOpen: boolean;
  /** 사이드바 토글 콜백. */
  onSidebarToggle: () => void;
  /** 셀 블록(F5) 활성 여부. false면 표 편집 버튼 그룹 비활성화. */
  cellBlockActive: boolean;
  /**
   * 현재 선택된 요소가 표 하위인지 여부.
   * `true`면 표 편집 버튼 그룹을 표시, `false`면 숨김.
   */
  tableContextActive: boolean;
  /** 위쪽에 행 삽입 콜백. */
  onInsertRowAbove: () => void;
  /** 아랫쪽에 행 삽입 콜백. */
  onInsertRowBelow: () => void;
  /** 왼쪽에 열 삽입 콜백. */
  onInsertColLeft: () => void;
  /** 오른쪽에 열 삽입 콜백. */
  onInsertColRight: () => void;
  /** 행 삭제 콜백. */
  onDeleteRow: () => void;
  /** 열 삭제 콜백. */
  onDeleteCol: () => void;
  /** 셀 병합 가능 여부. range/all 모드에서 2개 이상 셀 선택 시 true. */
  canMerge: boolean;
  /** 셀 분할 가능 여부. 포커스 셀이 병합된 셀(colspan/rowspan > 1)일 때 true. */
  canUnmerge: boolean;
  /** 셀 병합 콜백. */
  onMerge: () => void;
  /** 셀 분할 콜백. */
  onUnmerge: () => void;
  /** 열 너비/행 높이 균등분할 가능 여부. range 모드일 때 true. */
  canEqualize: boolean;
  /** 열 너비 균등분할 콜백. */
  onEqualizeColWidth: () => void;
  /** 행 높이 균등분할 콜백. */
  onEqualizeRowHeight: () => void;
  /**
   * 배치 반전(좌우) 실행 콜백.
   *
   * 클릭 시 확인 다이얼로그를 연다. 확인 시:
   * - 선택된 요소가 있으면 해당 요소(`targetId`)에 대해서만 반전
   * - 선택된 요소가 없으면 루트 전체 반전
   */
  onFlipLayoutClick: () => void;
  /** 현재 선택된 표 셀 수. 테두리 inner/horizontal/vertical 활성화 판단에 사용. */
  selectedCellCount: number;
  /** 표 테두리 주입 콜백. */
  onApplyTableBorder: (side: TableBorderSide, face: TableBorderFaceValue) => void;
  /** 표 대각선 토글 콜백. */
  onApplyTableDiagonal: (side: TableDiagonalSide, width: number, color: string | undefined) => void;
};

/**
 * 레이아웃 편집기 상단 툴바.
 *
 * 박스 position 전환, 삭제, 스타일 팝오버 3종(박스/단/텍스트),
 * 문서 설정, 사이드바 토글을 포함한다.
 *
 * @param props - {@link EditorToolbarProps}
 * @returns 상단 툴바 JSX
 *
 * @example
 * ```tsx
 * <EditorToolbar
 *   positionValue={selectionBoxStyle?.position ?? null}
 *   onPositionChange={(p) => handlePopoverBoxStyleChange({ position: p })}
 *   selectedLayoutCount={selectedLayouts.length}
 *   onDeleteClick={() => setDeleteConfirmOpen(true)}
 *   boxStyle={selectionBoxStyle}
 *   onBoxStyleChange={handlePopoverBoxStyleChange}
 *   columnSetting={selectionColumnSetting}
 *   onColumnSettingChange={handlePopoverColumnSettingChange}
 *   editableWidth={selectionEditableWidth}
 *   textStyle={selectionTextStyle}
 *   onTextStyleChange={handlePopoverTextStyleChange}
 *   paragraphStyle={selectionParagraphStyle}
 *   onParagraphStyleChange={handlePopoverParagraphStyleChange}
 *   paragraphBoxCount={selectedLayouts.filter(l => l.contentType === 'paragraph').length}
 *   activePopover={activePopover}
 *   onActivePopoverChange={setActivePopover}
 *   sidebarOpen={sidebarOpen}
 *   onSidebarToggle={handleSidebarToggle}
 * />
 * ```
 */
const EditorToolbarImpl = React.forwardRef<HTMLDivElement, EditorToolbarProps>(
  function EditorToolbar(props: EditorToolbarProps, ref: React.ForwardedRef<HTMLDivElement>): React.ReactElement {
    const {
      canUndo,
      canRedo,
      onUndo,
      onRedo,
      positionValue,
      onPositionChange,
      selectedLayoutCount,
      onDeleteClick,
      onZIndexOrderChange,
      boxStyle,
      onBoxStyleChange,
      boxContentType,
      editorRole,
      columnSetting,
      onColumnSettingChange,
      editableWidth,
      textStyle,
      onTextStyleChange,
      paragraphStyle,
      onParagraphStyleChange,
      paragraphBoxCount,
      imageStyle,
      onImageStyleChange,
      imageBoxCount,
      tdStyle,
      onTdStyleChange,
      tdCount,
      selectionKey,
      activePopover,
      onActivePopoverChange,
      sidebarOpen,
      onSidebarToggle,
      cellBlockActive,
      tableContextActive,
      onInsertRowAbove,
      onInsertRowBelow,
      onInsertColLeft,
      onInsertColRight,
      onDeleteRow,
      onDeleteCol,
      canMerge,
      canUnmerge,
      onMerge,
      onUnmerge,
      canEqualize,
      onEqualizeColWidth,
      onEqualizeRowHeight,
      onFlipLayoutClick,
      selectedCellCount,
      onApplyTableBorder,
      onApplyTableDiagonal,
    } = props;

    // ── 툴바 공유 상태 — 조건부 그룹이 언마운트되어도 유지되어야 하는 값들 ──
    // 색상/글꼴 옵션은 그룹 마운트마다 재fetch되지 않도록 상위에서 1회만 로드한다.
    const [colorOptions, setColorOptions] = React.useState<ToolbarColorOption[]>([]);
    const [fontOptions, setFontOptions] = React.useState<ToolbarFontOption[]>([]);

    React.useEffect(() => {
      void fetchApi<ColorInfoListResponse>('/code/color-info?isUse=true')
        .then((data) => {
          if (data) {
            setColorOptions(
              data.items.map((c) => ({
                name: c.name,
                cyan: c.cyan,
                magenta: c.magenta,
                yellow: c.yellow,
                black: c.black,
              })),
            );
          }
        })
        .catch(() => { });
      void fetchApi<FontInfoListResponse>('/code/font-info?isUse=true')
        .then((data) => {
          if (data) setFontOptions(data.items.map((f) => ({ name: f.name })));
        })
        .catch(() => { });
    }, []);

    // 표 테두리 브러시 — 셀 선택과 동기화하지 않는 로컬 값.
    // tableContextActive가 꺼져 그룹이 언마운트되어도 여기서 유지된다.
    const [tableBrushStyle, setTableBrushStyle] = React.useState<BoxBorderStyle>('solid');
    const [tableBrushWidth, setTableBrushWidth] = React.useState<number>(0.3);
    const [tableBrushColor, setTableBrushColor] = React.useState<string | null>(null);
    const [tableDiagonalWidth, setTableDiagonalWidth] = React.useState<number>(0.2);

    React.useEffect(() => {
      if (colorOptions.length > 0 && tableBrushColor === null) {
        setTableBrushColor(colorOptions[0]!.name);
      }
    }, [colorOptions, tableBrushColor]);

    return (
    <div ref={ref} className="flex items-center gap-2 border-b bg-card px-3 py-1.5">
      <div className="flex gap-2 flex-wrap">
        <EditToolbarGroup canUndo={canUndo} canRedo={canRedo} onUndo={onUndo} onRedo={onRedo} />
        {boxStyle != null && (
          <>
            <Separator orientation="vertical" />
            <BoxToolbarGroup
              positionValue={positionValue}
              onPositionChange={onPositionChange}
              selectedLayoutCount={selectedLayoutCount}
              onDeleteClick={onDeleteClick}
              onZIndexOrderChange={onZIndexOrderChange}
              onFlipLayoutClick={onFlipLayoutClick}
              onBoxStyleChange={onBoxStyleChange}
              boxStyle={boxStyle}
              colorOptions={colorOptions}
            />
          </>
        )}
        {paragraphBoxCount > 0 && (
          <>
            <Separator orientation="vertical" />
            <TextStyleToolbarGroup
              textStyle={textStyle}
              onTextStyleChange={onTextStyleChange}
              paragraphStyle={paragraphStyle}
              onParagraphStyleChange={onParagraphStyleChange}
              paragraphBoxCount={paragraphBoxCount}
              selectionKey={selectionKey}
              fontOptions={fontOptions}
              colorOptions={colorOptions}
            />
          </>
        )}
        {imageBoxCount > 0 && (
          <>
            <Separator orientation="vertical" />
            <ImageStyleToolbarGroup
              imageStyle={imageStyle}
              onImageStyleChange={onImageStyleChange}
              imageBoxCount={imageBoxCount}
              selectionKey={selectionKey}
            />
          </>
        )}
        {tableContextActive && (
          <>
            <Separator orientation="vertical" />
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
          </>
        )}
      </div>
      <div className="flex-1" />
      <BoxStylePopover
        boxStyle={boxStyle}
        onBoxStyleChange={onBoxStyleChange}
        contentType={boxContentType}
        editorRole={editorRole}
        boxCount={selectedLayoutCount}
        open={activePopover === 'box-style'}
        selectionKey={selectionKey}
        tooltip="박스 스타일"
        onOpenChange={(nextOpen): void => {
          onActivePopoverChange(nextOpen ? 'box-style' : null);
        }}
      />
      <ColumnSettingPopover
        columnSetting={columnSetting}
        onColumnSettingChange={onColumnSettingChange}
        editableWidth={editableWidth}
        open={activePopover === 'column-setting'}
        selectionKey={selectionKey}
        tooltip="단 설정"
        onOpenChange={(nextOpen): void => {
          onActivePopoverChange(nextOpen ? 'column-setting' : null);
        }}
      />
      <TextStylePopover
        textStyle={textStyle}
        onTextStyleChange={onTextStyleChange}
        paragraphStyle={paragraphStyle}
        onParagraphStyleChange={onParagraphStyleChange}
        paragraphBoxCount={paragraphBoxCount}
        open={activePopover === 'text-style'}
        selectionKey={selectionKey}
        tooltip="글자 스타일"
        onOpenChange={(nextOpen): void => {
          onActivePopoverChange(nextOpen ? 'text-style' : null);
        }}
      />
      <ImageStylePopover
        imageStyle={imageStyle}
        onImageStyleChange={onImageStyleChange}
        imageBoxCount={imageBoxCount}
        open={activePopover === 'image-style'}
        selectionKey={selectionKey}
        tooltip="이미지 스타일"
        onOpenChange={(nextOpen): void => {
          onActivePopoverChange(nextOpen ? 'image-style' : null);
        }}
      />
      <TdStylePopover
        tdStyle={tdStyle}
        onTdStyleChange={onTdStyleChange}
        tdCount={tdCount}
        open={activePopover === 'td-style'}
        selectionKey={selectionKey}
        tooltip="셀 스타일"
        onOpenChange={(nextOpen): void => {
          onActivePopoverChange(nextOpen ? 'td-style' : null);
        }}
      />
      <Separator orientation="vertical" />
      <Tooltip>
        <TooltipTrigger
          render={(props) => (
            <Button
              {...props}
              type="button"
              variant="ghost"
              size="icon"
              onClick={onSidebarToggle}
              className="size-7"
              aria-label={sidebarOpen ? '사이드바 접기' : '사이드바 펼치기'}
            >
              {sidebarOpen
                ? <PanelRightCloseIcon className="size-3.5" />
                : <PanelRightIcon className="size-3.5" />}
            </Button>
          )}
        />
        <TooltipContent>{sidebarOpen ? '사이드바 접기' : '사이드바 펼치기'}</TooltipContent>
      </Tooltip>
    </div>
  );
});

/**
 * `React.memo`로 감싼 `EditorToolbar`. 부모가 리렌더되어도 props가 변경되지 않으면
 * 리렌더되지 않아 LayoutEditor의 빈번한 리렌더가 툴바까지 전파되는 것을 차단한다.
 * 높이 변화 추적용 ref를 루트 div에 포워딩한다 (useToolbarScrollCompensation).
 */
export const EditorToolbar = React.memo(EditorToolbarImpl);