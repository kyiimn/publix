import * as React from 'react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Separator } from '@/components/ui/separator';
import { Kbd, KbdGroup } from '@/components/ui/kbd';
import { Settings2, PanelRightIcon, PanelRightCloseIcon, Trash2, Undo2, Redo2, Magnet, PenTool, SquareDashed, TableCellsMerge, TableCellsSplit, AlignHorizontalDistributeCenter, AlignVerticalDistributeCenter, FlipHorizontal } from 'lucide-react';
import type { BoxPosition } from 'layout-element/react';
import { TextStylePopover } from '@/components/editor/popover/text-style-popover';
import { ColumnSettingPopover } from '@/components/editor/popover/column-setting-popover';
import { BoxStylePopover, type PartialBoxStyle } from '@/components/editor/popover/box-style-popover';
import { ImageStylePopover, type PartialImageStyle } from '@/components/editor/popover/image-style-popover';
import { TdStylePopover, type PartialTdStyle } from '@/components/editor/popover/td-style-popover';
import type { ColumnSetting } from '@/components/editor/column-setting';
import type { TextStyle, ParagraphStyle } from 'layout-element/react';
import { type LayoutEditorRole } from '@/components/editor/box-role';
import { BringForward, BringToFront, ColumnMinusRightIcon, ColumnPlusLeftIcon, ColumnPlusRightIcon, RowMinusBottomIcon, RowPlusBottomIcon, RowPlusTopIcon, SendBackward, SendToBack } from './icons';

/**
 * 편집기 상단 툴바에서 관리하는 팝오버 활성 상태.
 * @readonly
 */
export type ActivePopover = 'text-style' | 'column-setting' | 'box-style' | 'image-style' | 'td-style' | null;

/**
 * z-index 순서 변경 방향.
 * - `'bring-to-front'`: 맨 앞으로 (최대 z-index + 1)
 * - `'bring-forward'`: 앞으로 (바로 앞 형제 z-index + 1)
 * - `'send-backward'`: 뒤로 (바로 뒤 형제 z-index - 1)
 * - `'send-to-back'`: 맨 뒤로 (최소 z-index - 1)
 * @readonly
 */
export type ZIndexOrder = 'bring-to-front' | 'bring-forward' | 'send-backward' | 'send-to-back';

type EditorToolbarProps = {
  /** 박스 position 전환 탭의 현재 값. 선택 없으면 `null`. */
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
  /** 문서 설정 다이얼로그 열기 콜백. */
  onDocumentSettingOpen: () => void;
  /** 사이드바 열림 여부. */
  sidebarOpen: boolean;
  /** 사이드바 토글 콜백. */
  onSidebarToggle: () => void;
  /**
   * AI 자동 맞춤 모드. `'auto'`면 오버플로우 발생 시 자동 실행,
   * `'manual'`이면 사용자가 수동으로 실행해야 한다.
   * `undefined`면 AI 기능이 비활성화되어 토글이 표시되지 않는다.
   */
  aiFitMode?: 'auto' | 'manual';
  /** AI 자동 맞춤 모드 변경 콜백. */
  onAiFitModeChange?: (mode: 'auto' | 'manual') => void;
  /** undo 실행 가능 여부. */
  canUndo: boolean;
  /** redo 실행 가능 여부. */
  canRedo: boolean;
  /** undo 실행 콜백. */
  onUndo: () => void;
  /** redo 실행 콜백. */
  onRedo: () => void;
  /** 그리드 스냅 활성 여부. */
  snapEnabled: boolean;
  /** 그리드 스냅 토글 콜백. */
  onSnapEnabledChange: (enabled: boolean) => void;
  /** 연속 그리기 모드 활성 여부. */
  persistentDrawMode: boolean;
  /** 연속 그리기 모드 토글 콜백. */
  onPersistentDrawModeChange: (enabled: boolean) => void;
  /** 보더 없는 요소의 placeholder border 표시 여부. */
  showPlaceholderBorders: boolean;
  /** placeholder border 표시 토글 콜백. */
  onShowPlaceholderBordersChange: (enabled: boolean) => void;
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
 *   onDocumentSettingOpen={() => setDocumentSettingOpen(true)}
 *   sidebarOpen={sidebarOpen}
 *   onSidebarToggle={handleSidebarToggle}
 * />
 * ```
 */
const EditorToolbarImpl = ({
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
  onDocumentSettingOpen,
  sidebarOpen,
  onSidebarToggle,
  aiFitMode,
  onAiFitModeChange,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  snapEnabled,
  onSnapEnabledChange,
  persistentDrawMode,
  onPersistentDrawModeChange,
  showPlaceholderBorders,
  onShowPlaceholderBordersChange,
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
}: EditorToolbarProps): React.ReactElement => {
  return (
    <div className="flex items-center gap-2 border-b bg-card px-3 py-1.5">
      <div className="flex items-center" role="group" aria-label="undo redo">
        <Tooltip>
          <TooltipTrigger
            render={(props) => (
              <Button
                {...props}
                type="button"
                variant="ghost"
                size="icon"
                onClick={onUndo}
                disabled={!canUndo}
                className="size-7"
                aria-label="실행 취소"
              >
                <Undo2 className="size-4" />
              </Button>
            )}
          />
          <TooltipContent>
            <div className="flex items-center gap-1.5">
              <span>실행 취소</span>
              <KbdGroup>
                <Kbd>Ctrl</Kbd>
                <Kbd>Z</Kbd>
              </KbdGroup>
            </div>
          </TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger
            render={(props) => (
              <Button
                {...props}
                type="button"
                variant="ghost"
                size="icon"
                onClick={onRedo}
                disabled={!canRedo}
                className="size-7"
                aria-label="다시 실행"
              >
                <Redo2 className="size-4" />
              </Button>
            )}
          />
          <TooltipContent>
            <div className="flex items-center gap-1.5">
              <span>다시 실행</span>
              <KbdGroup>
                <Kbd>Ctrl</Kbd>
                <Kbd>Shift</Kbd>
                <Kbd>Z</Kbd>
              </KbdGroup>
            </div>
          </TooltipContent>
        </Tooltip>
      </div>
      <Separator orientation="vertical" />
      <Tooltip>
        <Tabs
          value={positionValue}
          onValueChange={(value): void => {
            if (value === null) return;
            onPositionChange(value as BoxPosition);
          }}
          className="flex-row gap-0"
        >
          <TooltipTrigger
            render={
              <TabsList className="h-7" aria-label="박스 position 전환">
                <TabsTrigger
                  value="static"
                  disabled={selectedLayoutCount === 0}
                  className="px-2 text-xs"
                >
                  정적
                </TabsTrigger>
                <TabsTrigger
                  value="absolute"
                  disabled={selectedLayoutCount === 0}
                  className="px-2 text-xs"
                >
                  절대
                </TabsTrigger>
              </TabsList>
            }
          />
        </Tabs>
        <TooltipContent>박스 위치 기준 (정적: 컬럼 그리드 / 절대: mm 좌표)</TooltipContent>
      </Tooltip>
      <Separator orientation="vertical" />
      <div className="flex items-center" role="group" aria-label="z-index 순서 변경">
        <Tooltip>
          <TooltipTrigger
            render={(props) => (
              <Button
                {...props}
                type="button"
                variant="ghost"
                size="icon"
                onClick={() => onZIndexOrderChange('bring-to-front')}
                disabled={selectedLayoutCount === 0}
                className={cn('size-7', selectedLayoutCount === 0 && 'opacity-50')}
                aria-label="맨 앞으로"
              >
                <BringToFront className="size-4" />
              </Button>
            )}
          />
          <TooltipContent>
            <div className="flex items-center gap-1.5">
              <span>맨 앞으로</span>
              <KbdGroup>
                <Kbd>Ctrl</Kbd>
                <Kbd>Shift</Kbd>
                <Kbd>]</Kbd>
              </KbdGroup>
            </div>
          </TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger
            render={(props) => (
              <Button
                {...props}
                type="button"
                variant="ghost"
                size="icon"
                onClick={() => onZIndexOrderChange('send-to-back')}
                disabled={selectedLayoutCount === 0}
                className={cn('size-7', selectedLayoutCount === 0 && 'opacity-50')}
                aria-label="맨 뒤로"
              >
                <SendToBack size={4} />
              </Button>
            )}
          />
          <TooltipContent>
            <div className="flex items-center gap-1.5">
              <span>맨 뒤로</span>
              <KbdGroup>
                <Kbd>Ctrl</Kbd>
                <Kbd>Shift</Kbd>
                <Kbd>[</Kbd>
              </KbdGroup>
            </div>
          </TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger
            render={(props) => (
              <Button
                {...props}
                type="button"
                variant="ghost"
                size="icon"
                onClick={() => onZIndexOrderChange('bring-forward')}
                disabled={selectedLayoutCount === 0}
                className={cn('size-7', selectedLayoutCount === 0 && 'opacity-50')}
                aria-label="앞으로"
              >
                <BringForward />
              </Button>
            )}
          />
          <TooltipContent>
            <div className="flex items-center gap-1.5">
              <span>앞으로</span>
              <KbdGroup>
                <Kbd>Ctrl</Kbd>
                <Kbd>]</Kbd>
              </KbdGroup>
            </div>
          </TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger
            render={(props) => (
              <Button
                {...props}
                type="button"
                variant="ghost"
                size="icon"
                onClick={() => onZIndexOrderChange('send-backward')}
                disabled={selectedLayoutCount === 0}
                className={cn('size-7', selectedLayoutCount === 0 && 'opacity-50')}
                aria-label="뒤로"
              >
                <SendBackward size={4} />
              </Button>
            )}
          />
          <TooltipContent>
            <div className="flex items-center gap-1.5">
              <span>뒤로</span>
              <KbdGroup>
                <Kbd>Ctrl</Kbd>
                <Kbd>[</Kbd>
              </KbdGroup>
            </div>
          </TooltipContent>
        </Tooltip>
      </div>
      <Separator orientation="vertical" />
      <Tooltip>
        <TooltipTrigger
          render={(props) => (
            <Button
              {...props}
              type="button"
              variant="ghost"
              size="icon"
              onClick={onFlipLayoutClick}
              className="size-7"
              aria-label="좌우 반전"
            >
              <FlipHorizontal className="size-4" />
            </Button>
          )}
        />
        <TooltipContent>좌우 반전 (선택된 요소가 없으면 전체 반전)</TooltipContent>
      </Tooltip>
      <Separator orientation="vertical" />
      <Tooltip>
        <Tabs
          value={snapEnabled ? 'on' : 'off'}
          onValueChange={(value): void => {
            onSnapEnabledChange(value === 'on');
          }}
          className="flex-row gap-0"
        >
          <TooltipTrigger
            render={
              <TabsList className="h-7" aria-label="스냅 토글">
                <TabsTrigger value="on" className="px-2 text-xs">
                  <Magnet className="size-4" />
                </TabsTrigger>
                <TabsTrigger value="off" className="px-2 text-xs">
                  <Magnet className="size-4 opacity-30" />
                </TabsTrigger>
              </TabsList>
            }
          />
        </Tabs>
        <TooltipContent>스냅 (켜기: 그리드 흡착 / 끄기: 자유 이동)</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger
          render={(props) => (
            <Button
              {...props}
              type="button"
              variant="ghost"
              size="icon"
              onClick={() => onPersistentDrawModeChange(!persistentDrawMode)}
              className={cn('size-7', persistentDrawMode && 'bg-primary/15 text-primary')}
              aria-label="연속 그리기"
              aria-pressed={persistentDrawMode}
            >
              <PenTool className="size-4" />
            </Button>
          )}
        />
        <TooltipContent>연속 그리기 (켜짐: 도구 유지 / 꺼짐: 그린 후 자동 전환)</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger
          render={(props) => (
            <Button
              {...props}
              type="button"
              variant="ghost"
              size="icon"
              onClick={() => onShowPlaceholderBordersChange(!showPlaceholderBorders)}
              className={cn('size-7', showPlaceholderBorders && 'bg-primary/15 text-primary')}
              aria-label="안내선 표시"
              aria-pressed={showPlaceholderBorders}
            >
              <SquareDashed className="size-4" />
            </Button>
          )}
        />
        <TooltipContent>안내선 표시 (켜짐: 보더 없는 요소에 점선 표시 / 꺼짐: 숨김)</TooltipContent>
      </Tooltip>
      <Separator orientation="vertical" />
      {tableContextActive && (
        <>
          <div className="flex items-center" role="group" aria-label="표 행/열 삽입/삭제">
        <Tooltip>
          <TooltipTrigger
            render={(props) => (
              <Button
                {...props}
                type="button"
                variant="ghost"
                size="icon"
                onClick={onInsertRowAbove}
                disabled={!cellBlockActive}
                className={cn('size-7', !cellBlockActive && 'opacity-50')}
                aria-label="위쪽에 행 삽입"
              >
                <RowPlusTopIcon className="size-5" />
              </Button>
            )}
          />
          <TooltipContent>위쪽에 행 삽입</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger
            render={(props) => (
              <Button
                {...props}
                type="button"
                variant="ghost"
                size="icon"
                onClick={onInsertRowBelow}
                disabled={!cellBlockActive}
                className={cn('size-7', !cellBlockActive && 'opacity-50')}
                aria-label="아랫쪽에 행 삽입"
              >
                <RowPlusBottomIcon className="size-5" />
              </Button>
            )}
          />
          <TooltipContent>아랫쪽에 행 삽입</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger
            render={(props) => (
              <Button
                {...props}
                type="button"
                variant="ghost"
                size="icon"
                onClick={onInsertColLeft}
                disabled={!cellBlockActive}
                className={cn('size-7', !cellBlockActive && 'opacity-50')}
                aria-label="왼쪽에 열 삽입"
              >
                <ColumnPlusLeftIcon className="size-5" />
              </Button>
            )}
          />
          <TooltipContent>왼쪽에 열 삽입</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger
            render={(props) => (
              <Button
                {...props}
                type="button"
                variant="ghost"
                size="icon"
                onClick={onInsertColRight}
                disabled={!cellBlockActive}
                className={cn('size-7', !cellBlockActive && 'opacity-50')}
                aria-label="오른쪽에 열 삽입"
              >
                <ColumnPlusRightIcon className="size-5" />
              </Button>
            )}
          />
          <TooltipContent>오른쪽에 열 삽입</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger
            render={(props) => (
              <Button
                {...props}
                type="button"
                variant="ghost"
                size="icon"
                onClick={onDeleteRow}
                disabled={!cellBlockActive}
                className={cn('size-7 text-destructive hover:text-destructive', !cellBlockActive && 'opacity-50')}
                aria-label="행 삭제"
              >
                <RowMinusBottomIcon className="size-5" />
              </Button>
            )}
          />
          <TooltipContent>행 삭제</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger
            render={(props) => (
              <Button
                {...props}
                type="button"
                variant="ghost"
                size="icon"
                onClick={onDeleteCol}
                disabled={!cellBlockActive}
                className={cn('size-7 text-destructive hover:text-destructive', !cellBlockActive && 'opacity-50')}
                aria-label="열 삭제"
              >
                <ColumnMinusRightIcon className="size-5" />
              </Button>
            )}
          />
          <TooltipContent>열 삭제</TooltipContent>
        </Tooltip>
      </div>
      <Separator orientation="vertical" />
      <div className="flex items-center" role="group" aria-label="표 병합/해제">
        <Tooltip>
          <TooltipTrigger
            render={(props) => (
              <Button
                {...props}
                type="button"
                variant="ghost"
                size="icon"
                onClick={onMerge}
                disabled={!canMerge}
                className={cn('size-7', !canMerge && 'opacity-50')}
                aria-label="셀 병합"
              >
                <TableCellsMerge className="size-4" />
              </Button>
            )}
          />
          <TooltipContent>셀 병합</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger
            render={(props) => (
              <Button
                {...props}
                type="button"
                variant="ghost"
                size="icon"
                onClick={onUnmerge}
                disabled={!canUnmerge}
                className={cn('size-7', !canUnmerge && 'opacity-50')}
                aria-label="셀 분할"
              >
                <TableCellsSplit className="size-4" />
              </Button>
            )}
          />
          <TooltipContent>셀 분할</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger
            render={(props) => (
              <Button
                {...props}
                type="button"
                variant="ghost"
                size="icon"
                onClick={onEqualizeColWidth}
                disabled={!canEqualize}
                className={cn('size-7', !canEqualize && 'opacity-50')}
                aria-label="열 너비 균등분할"
              >
                <AlignHorizontalDistributeCenter className="size-5" />
              </Button>
            )}
          />
          <TooltipContent>열 너비 균등분할</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger
            render={(props) => (
              <Button
                {...props}
                type="button"
                variant="ghost"
                size="icon"
                onClick={onEqualizeRowHeight}
                disabled={!canEqualize}
                className={cn('size-7', !canEqualize && 'opacity-50')}
                aria-label="행 높이 균등분할"
              >
                <AlignVerticalDistributeCenter className="size-3.5" />
              </Button>
            )}
          />
          <TooltipContent>행 높이 균등분할</TooltipContent>
        </Tooltip>
      </div>
      <Separator orientation="vertical" />
        </>
      )}
      <Tooltip>
        <TooltipTrigger
          render={(props) => (
            <Button
              {...props}
              type="button"
              variant="ghost"
              size="icon"
              onClick={onDeleteClick}
              disabled={selectedLayoutCount === 0}
              className={cn('size-7 text-destructive hover:text-destructive', selectedLayoutCount === 0 && 'opacity-50')}
              aria-label="요소 삭제"
            >
              <Trash2 className="size-4" />
            </Button>
          )}
        />
        <TooltipContent>
          요소 삭제
          <KbdGroup>
            <Kbd>Del</Kbd>
          </KbdGroup>
        </TooltipContent>
      </Tooltip>
      <div className="flex-1" />
      {aiFitMode && onAiFitModeChange && (
        <>
          <Tooltip>
            <Tabs
              value={aiFitMode}
              onValueChange={(value): void => {
                if (value === 'auto' || value === 'manual') onAiFitModeChange(value);
              }}
              className="flex-row gap-0"
            >
              <TooltipTrigger
                render={
                  <TabsList className="h-7" aria-label="AI 자동 맞춤">
                    <TabsTrigger value="manual" className="px-2 text-xs">수동 맞춤</TabsTrigger>
                    <TabsTrigger value="auto" className="px-2 text-xs">자동 맞춤</TabsTrigger>
                  </TabsList>
                }
              />
            </Tabs>
            <TooltipContent>AI 글자수 맞춤 (수동: 직접 실행 / 자동: 오버플로우 시 자동 압축)</TooltipContent>
          </Tooltip>
          <Separator orientation="vertical" />
        </>
      )}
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
      {editorRole !== 'header' && (
        <>
          <Tooltip>
            <TooltipTrigger
              render={(props) => (
                <Button
                  {...props}
                  type="button"
                  variant="ghost"
                  onClick={onDocumentSettingOpen}
                  aria-label="문서 설정"
                >
                  <Settings2 className="size-3.5 mr-1" />
                  문서 설정
                </Button>
              )}
            />
            <TooltipContent>문서 설정</TooltipContent>
          </Tooltip>
          <Separator orientation="vertical" />
        </>
      )}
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
}

/**
 * `React.memo`로 감싼 `EditorToolbar`. 부모가 리렌더되어도 props가 변경되지 않으면
 * 리렌더되지 않아 LayoutEditor의 빈번한 리렌더가 툴바까지 전파되는 것을 차단한다.
 */
export const EditorToolbar = React.memo(EditorToolbarImpl);