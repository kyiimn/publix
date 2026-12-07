import * as React from 'react';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  cmykToHex,
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  RibbonGroup,
  RibbonStack,
  RibbonRow,
  RibbonButton,
  RibbonToggleButton,
  RibbonUnitInput,
  RibbonOpacityInput,
  RibbonLargeButton,
  RibbonComboBox,
  Input,
} from '@publix/ui';
import { TableCellsMerge, TableCellsSplit, AlignHorizontalDistributeCenter, AlignVerticalDistributeCenter, Droplets, Plus, Trash2, X, PenLine, Minus, Link2, CornerDownRight, ArrowDownToLine } from 'lucide-react';
import type { FrameBorderStyle } from 'layout-element/react';
import {
  ColumnMinusRightIcon,
  ColumnPlusLeftIcon,
  ColumnPlusRightIcon,
  RowMinusBottomIcon,
  RowPlusBottomIcon,
  RowPlusTopIcon,
  TableBorderAllIcon,
  TableBorderInnerIcon,
  TableBorderHorizontalIcon,
  TableBorderVerticalIcon,
  TableBorderOuterIcon,
  TableDiagonalTlBrIcon,
  TableDiagonalTrBlIcon,
  BorderTopIcon,
  BorderRightIcon,
  BorderBottomIcon,
  BorderLeftIcon,
  BorderNoneIcon,
  BorderStyleSolidIcon,
  BorderStyleDottedIcon,
  BorderStyleDashedIcon,
} from '../../icons';
import {
  type TableBorderSide,
  type TableBorderFaceValue,
  type TableDiagonalSide,
  isBorderSideEnabled,
} from '../frame/table-border-utils';
import type { PartialTdStyle } from '../dialog';
import { getColorHex, type RibbonColorOption } from './shared';
import { RibbonColorMenuItems } from './ribbon-color-menu-items';
import { useEditorFeatures } from '../features/features-context';

const MAX_REPEAT_ROW_COUNT = 20;
const MIN_ROW_HEIGHT_MM = 5;

const TABLE_BORDER_STYLE_OPTIONS: ReadonlyArray<{ value: FrameBorderStyle; label: string }> = [
  { value: 'solid', label: '실선' },
  { value: 'dotted', label: '점선' },
  { value: 'dashed', label: '파선' },
];

const STYLE_ICON_MAP: Record<FrameBorderStyle, React.FC<React.SVGProps<SVGSVGElement>>> = {
  solid: BorderStyleSolidIcon,
  dotted: BorderStyleDottedIcon,
  dashed: BorderStyleDashedIcon,
};

/**
 * 테두리 주입 방향 버튼 정의 — 표 컨벤션 순서.
 * inner/horizontal/vertical은 단일 셀에서 비활성화된다 (isBorderSideEnabled).
 * @readonly
 */
const BORDER_SIDE_BUTTONS: ReadonlyArray<{
  readonly side: TableBorderSide;
  readonly label: string;
  readonly Icon: React.ComponentType<{ className?: string }>;
}> = [
    { side: 'all', label: '전체 테두리', Icon: TableBorderAllIcon },
    { side: 'inner', label: '안쪽 테두리', Icon: TableBorderInnerIcon },
    { side: 'horizontal', label: '가로 테두리', Icon: TableBorderHorizontalIcon },
    { side: 'vertical', label: '세로 테두리', Icon: TableBorderVerticalIcon },
    { side: 'outer', label: '바깥쪽 테두리', Icon: TableBorderOuterIcon },
    { side: 'left', label: '왼쪽 테두리', Icon: BorderLeftIcon },
    { side: 'top', label: '위쪽 테두리', Icon: BorderTopIcon },
    { side: 'right', label: '오른쪽 테두리', Icon: BorderRightIcon },
    { side: 'bottom', label: '아래쪽 테두리', Icon: BorderBottomIcon },
    { side: 'none', label: '테두리 지움', Icon: BorderNoneIcon },
  ];

type TableRibbonGroupProps = {
  cellBlockActive: boolean;
  /** 표 내부 요소(셀/셀 내 프레임)가 선택/포커스된 상태. 셀 블록이 아니어도 단일 셀·표 기능 활성화에 사용. */
  tableContextActive?: boolean;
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
  /** 현재 선택된 셀 수. inner/horizontal/vertical 활성화 판단에 사용. */
  selectedCellCount: number;
  /** 표 테두리 주입 콜백. */
  onApplyTableBorder: (side: TableBorderSide, face: TableBorderFaceValue) => void;
  /** 선택된 TD에서 추출한 셀 스타일. 배경/투명도 동기화용 (popover와 동일 패턴). */
  tdStyle: PartialTdStyle | undefined;
  /** 셀 스타일(배경/투명도) 변경 콜백. */
  onTdStyleChange: (partial: PartialTdStyle) => void;
  /** 표 대각선 토글 콜백. */
  onApplyTableDiagonal: (side: TableDiagonalSide, width: number, color: string | undefined) => void;
  /** 공유 색상 옵션 (EditorRibbon에서 로드). */
  colorOptions: RibbonColorOption[];
  /** 테두리 브러시 스타일 — 상위(EditorRibbon)에서 유지되는 로컬 상태. */
  brushStyle: FrameBorderStyle;
  onBrushStyleChange: (style: FrameBorderStyle) => void;
  /** 테두리 브러시 굵기 (mm). */
  brushWidth: number;
  onBrushWidthChange: (width: number) => void;
  /** 테두리 브러시 색상. null이면 미선택. */
  brushColor: string | null;
  onBrushColorChange: (color: string | null) => void;
  /** 대각선 브러시 굵기 (mm). */
  diagonalWidth: number;
  onDiagonalWidthChange: (width: number) => void;
  /** 대각선 브러시 색상. null이면 미선택. */
  diagonalColor: string | null;
  /** 선택 행의 자동 높이 확장(at-least) 활성 여부. */
  rowAutoGrow?: boolean;
  /** 선택 행 자동 높이 확장 토글 콜백. */
  onToggleRowAutoGrow?: () => void;
  /** 반복 머리글 행 수. */
  headerRowCount?: number;
  /** 반복 머리글 행 수 변경 콜백. */
  onHeaderRowCountChange?: (count: number) => void;
  /** 선택 행 설정/최소 높이(mm). */
  rowHeightMm?: number;
  /** 선택 행 설정/최소 높이(mm) 변경 콜백. */
  onRowHeightChange?: (heightMm: number) => void;
  /** 선택 행 최대 높이(mm, 0이면 무제한). */
  rowMaxHeightMm?: number;
  /** 선택 행 최대 높이(mm) 변경 콜백. */
  onRowMaxHeightChange?: (maxHeightMm: number) => void;
  /** 반복 바닥글 행 수. */
  footerRowCount?: number;
  /** 반복 바닥글 행 수 변경 콜백. */
  onFooterRowCountChange?: (count: number) => void;
  /** 다음 행과 함께 유지 여부. */
  rowKeepWithNext?: boolean;
  /** 다음 행과 함께 유지 토글 콜백. */
  onToggleRowKeepWithNext?: () => void;
  /** 다음 프레임에서 시작 여부. */
  rowBreakBefore?: boolean;
  /** 다음 프레임에서 시작 토글 콜백. */
  onToggleRowBreakBefore?: () => void;
  /** 표 자동 분할(다음 페이지/프레임 연결) 콜백. */
  onSplitTableToNextFrame?: () => void;
};

const TableRibbonGroupImpl = ({
  cellBlockActive,
  tableContextActive = false,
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
  selectedCellCount,
  onApplyTableBorder,
  tdStyle,
  onTdStyleChange,
  onApplyTableDiagonal,
  colorOptions,
  brushStyle,
  onBrushStyleChange,
  brushWidth,
  onBrushWidthChange,
  brushColor,
  onBrushColorChange,
  diagonalWidth,
  onDiagonalWidthChange,
  diagonalColor,
  rowAutoGrow = false,
  onToggleRowAutoGrow,
  headerRowCount = 0,
  onHeaderRowCountChange,
  rowHeightMm = 0,
  onRowHeightChange,
  rowMaxHeightMm = 0,
  onRowMaxHeightChange,
  footerRowCount = 0,
  onFooterRowCountChange,
  rowKeepWithNext = false,
  onToggleRowKeepWithNext,
  rowBreakBefore = false,
  onToggleRowBreakBefore,
  onSplitTableToNextFrame,
}: TableRibbonGroupProps): React.ReactElement => {
  const features = useEditorFeatures();
  const disabled = !(cellBlockActive || tableContextActive);

  /**
   * 배경 투명도 표시값(%). tdStyle.backgroundOpacity와 동기화.
   * 다중 선택 충돌 시(computeSelectionTdStyle가 undefined로 만든 경우) 기본 100.
   */
  const bgOpacityPct = tdStyle?.backgroundOpacity != null
    ? Math.round(tdStyle.backgroundOpacity * 100)
    : 100;

  /** 테두리 주입/제거에 사용할 면 값. none이면 width 0. 색상 미선택 시 undefined. */
  const injectFace = React.useCallback(
    (side: TableBorderSide): TableBorderFaceValue => {
      if (side === 'none') {
        return { width: 0, color: brushColor ?? undefined, style: brushStyle };
      }
      return { width: brushWidth, color: brushColor ?? undefined, style: brushStyle };
    },
    [brushWidth, brushColor, brushStyle],
  );

  return (
    <>
      <RibbonGroup label="테두리">
        <DropdownMenu>
          <DropdownMenuTrigger
            disabled={disabled}
            render={(props) => (
              <RibbonLargeButton
                {...props}
                icon={<TableBorderAllIcon className="size-6" />}
                label="그리기"
                chevron
                disabled={disabled}
              />
            )}
          />
          <DropdownMenuContent align="start" side="bottom">
            {BORDER_SIDE_BUTTONS.map((btn) => (
              <DropdownMenuItem
                key={btn.side}
                onClick={() => onApplyTableBorder(btn.side, injectFace(btn.side))}
                disabled={disabled || !isBorderSideEnabled(btn.side, selectedCellCount)}
              >
                <btn.Icon className="size-4" />
                <span>{btn.label}</span>
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        <DropdownMenu>
          <DropdownMenuTrigger
            disabled={disabled}
            render={(props) => (
              <RibbonLargeButton
                {...props}
                icon={
                  brushColor === null ? (
                    <span className="inline-flex size-6 items-center justify-center text-muted-foreground"><X className="size-4" /></span>
                  ) : (
                    <span
                      className="inline-block size-6 border border-border"
                      style={{ backgroundColor: getColorHex(colorOptions, brushColor) }}
                    />
                  )
                }
                label="색상"
                chevron
                disabled={disabled}
              />
            )}
          />
          <DropdownMenuContent align="start" side="bottom">
            <RibbonColorMenuItems
              colorOptions={colorOptions}
              onClearColor={() => {
                onBrushColorChange(null);
                onTdStyleChange({ borderTopColor: undefined, borderRightColor: undefined, borderBottomColor: undefined, borderLeftColor: undefined });
              }}
              onSelectColor={(name) => {
                onBrushColorChange(name);
                onTdStyleChange({ borderTopColor: name, borderRightColor: name, borderBottomColor: name, borderLeftColor: name });
              }}
            />
          </DropdownMenuContent>
        </DropdownMenu>
        <RibbonStack>
          <RibbonRow>
            <Tooltip>
              <TooltipTrigger
                render={(props) => (
                  <div {...props} className="flex items-center gap-0.5">
                    <PenLine className="size-4 shrink-0 text-muted-foreground" />
                    <RibbonComboBox<FrameBorderStyle>
                      value={brushStyle}
                      onValueChange={(v) => {
                        if (v !== null) onBrushStyleChange(v);
                      }}
                      options={TABLE_BORDER_STYLE_OPTIONS}
                      disabled={disabled}
                      className="h-[22px] w-20 justify-start px-1.5"
                      renderTrigger={(opt) => {
                        const Icon = STYLE_ICON_MAP[opt.value] ?? BorderStyleSolidIcon;
                        return (
                          <span className="flex items-center gap-1">
                            <Icon width={16} height={16} />
                            <span className="text-xs">{opt.label}</span>
                          </span>
                        );
                      }}
                      renderOption={(opt) => {
                        const Icon = STYLE_ICON_MAP[opt.value] ?? BorderStyleSolidIcon;
                        return (
                          <span className="flex items-center gap-1.5">
                            <Icon width={16} height={16} />
                            <span className="text-xs">{opt.label}</span>
                          </span>
                        );
                      }}
                      columns={1}
                    />
                  </div>
                )}
              />
              <TooltipContent>테두리 스타일</TooltipContent>
            </Tooltip>
          </RibbonRow>
          <RibbonRow>
            <Tooltip>
              <TooltipTrigger
                render={(props) => (
                  <div {...props} className="flex items-center gap-0.5">
                    <Minus className="size-4 shrink-0 text-muted-foreground" />
                    <RibbonUnitInput
                      disabled={disabled}
                      value={brushWidth}
                      onValueChange={(v) => onBrushWidthChange(v === null ? 0 : Math.max(0, v))}
                      unit="mm"
                      step={0.1}
                      min={0}
                      maxDecimalDigits={2}
                      className="w-20"
                    />
                  </div>
                )}
              />
              <TooltipContent>테두리 굵기</TooltipContent>
            </Tooltip>
          </RibbonRow>
        </RibbonStack>
      </RibbonGroup>
      <RibbonGroup label="배경">
        <DropdownMenu>
          <DropdownMenuTrigger
            disabled={disabled}
            render={(props) => (
              <RibbonLargeButton
                {...props}
                icon={
                  tdStyle?.backgroundColor ? (
                    <span
                      className="inline-block size-6 border border-border"
                      style={{ backgroundColor: getColorHex(colorOptions, tdStyle.backgroundColor) }}
                    />
                  ) : (
                    <span className="inline-flex size-6 items-center justify-center text-muted-foreground"><X className="size-4" /></span>
                  )
                }
                label="색상"
                chevron
                disabled={disabled}
              />
            )}
          />
          <DropdownMenuContent align="start" side="bottom">
            <RibbonColorMenuItems
              colorOptions={colorOptions}
              onClearColor={() => onTdStyleChange({ backgroundColor: undefined })}
              onSelectColor={(name) => onTdStyleChange({ backgroundColor: name })}
            />
          </DropdownMenuContent>
        </DropdownMenu>
        <RibbonStack>
          <RibbonRow>
            <Tooltip>
              <TooltipTrigger
                render={(props) => (
                  <div {...props} className="flex items-center gap-0.5">
                    <Droplets className="size-3.5 shrink-0 text-muted-foreground" />
                    <RibbonOpacityInput
                      value={bgOpacityPct}
                      onValueChange={(v) => {
                        onTdStyleChange({ backgroundOpacity: v / 100 });
                      }}
                      disabled={disabled || tdStyle?.backgroundColor == null}
                    />
                  </div>
                )}
              />
              <TooltipContent>셀 배경 투명도</TooltipContent>
            </Tooltip>
          </RibbonRow>
        </RibbonStack>
      </RibbonGroup>
      <RibbonGroup label="대각선">
        <RibbonStack>
          <RibbonRow>
            {/* 대각선 — 브러시 방식 (테두리와 동일) */}
            <Tooltip>
              <TooltipTrigger
                render={(props) => (
                  <RibbonToggleButton
                    {...props}
                    active={tdStyle?.diagonalTlBr ? true : false}
                    onClick={() => onApplyTableDiagonal('tl-br', diagonalWidth, diagonalColor ?? undefined)}
                    disabled={disabled}
                    aria-label="대각선 좌상-우하"
                  >
                    <TableDiagonalTlBrIcon className="size-4" />
                  </RibbonToggleButton>
                )}
              />
              <TooltipContent>대각선 좌상-우하</TooltipContent>
            </Tooltip>
          </RibbonRow>
          <RibbonRow>
            <Tooltip>
              <TooltipTrigger
                render={(props) => (
                  <RibbonToggleButton
                    {...props}
                    active={tdStyle?.diagonalTrBl ? true : false}
                    onClick={() => onApplyTableDiagonal('tr-bl', diagonalWidth, diagonalColor ?? undefined)}
                    disabled={disabled}
                    aria-label="대각선 우상-좌하"
                  >
                    <TableDiagonalTrBlIcon className="size-4" />
                  </RibbonToggleButton>
                )}
              />
              <TooltipContent>대각선 우상-좌하</TooltipContent>
            </Tooltip>
          </RibbonRow>
        </RibbonStack>
        <DropdownMenu>
          <DropdownMenuTrigger
            disabled={disabled}
            render={(props) => (
              <RibbonLargeButton
                {...props}
                icon={
                  diagonalColor === null ? (
                    <span className="inline-flex size-6 items-center justify-center text-muted-foreground"><X className="size-4" /></span>
                  ) : (
                    <span
                      className="inline-block size-6 border border-border"
                      style={{ backgroundColor: getColorHex(colorOptions, diagonalColor) }}
                    />
                  )
                }
                label="색상"
                chevron
                disabled={disabled}
              />
            )}
          />
          <DropdownMenuContent align="start" side="bottom">
            <RibbonColorMenuItems
              colorOptions={colorOptions}
              onClearColor={() => onTdStyleChange({ diagonalColor: undefined })}
              onSelectColor={(name) => onTdStyleChange({ diagonalColor: name })}
            />
          </DropdownMenuContent>
        </DropdownMenu>
        <RibbonStack>
          <RibbonRow>
            <Tooltip>
              <TooltipTrigger
                render={(props) => (
                  <RibbonUnitInput
                    {...props}
                    disabled={disabled}
                    value={diagonalWidth}
                    onValueChange={(v) => onDiagonalWidthChange(v === null ? 0 : Math.max(0, v))}
                    unit="mm"
                    step={0.1}
                    min={0}
                    maxDecimalDigits={2}
                    className="w-20"
                  />
                )}
              />
              <TooltipContent>대각선 굵기</TooltipContent>
            </Tooltip>
          </RibbonRow>
        </RibbonStack>
      </RibbonGroup>
      <RibbonGroup label="구조">
        <DropdownMenu>
          <DropdownMenuTrigger
            disabled={disabled}
            render={(props) => (
              <RibbonLargeButton
                {...props}
                icon={<Plus className="size-6" />}
                label="셀 삽입"
                chevron
                disabled={disabled}
              />
            )}
          />
          <DropdownMenuContent align="start" side="bottom">
            <DropdownMenuItem onClick={onInsertRowAbove}>
              <RowPlusTopIcon className="size-4" />
              <span>위쪽에 행 삽입</span>
            </DropdownMenuItem>
            <DropdownMenuItem onClick={onInsertRowBelow}>
              <RowPlusBottomIcon className="size-4" />
              <span>아랫쪽에 행 삽입</span>
            </DropdownMenuItem>
            <DropdownMenuItem onClick={onInsertColLeft}>
              <ColumnPlusLeftIcon className="size-4" />
              <span>왼쪽에 열 삽입</span>
            </DropdownMenuItem>
            <DropdownMenuItem onClick={onInsertColRight}>
              <ColumnPlusRightIcon className="size-4" />
              <span>오른쪽에 열 삽입</span>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <DropdownMenu>
          <DropdownMenuTrigger
            disabled={disabled}
            render={(props) => (
              <RibbonLargeButton
                {...props}
                icon={<Trash2 className="size-6" />}
                label="셀 삭제"
                chevron
                destructive
                disabled={disabled}
              />
            )}
          />
          <DropdownMenuContent align="start" side="bottom">
            <DropdownMenuItem onClick={onDeleteRow}>
              <RowMinusBottomIcon className="size-4" />
              <span>행 삭제</span>
            </DropdownMenuItem>
            <DropdownMenuItem onClick={onDeleteCol}>
              <ColumnMinusRightIcon className="size-4" />
              <span>열 삭제</span>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <RibbonStack>
          <RibbonRow>
            <Tooltip>
              <TooltipTrigger
                render={(props) => (
                  <RibbonButton
                    {...props}
                    onClick={onMerge}
                    disabled={!canMerge}
                    aria-label="병합"
                    className="h-[22px] w-full justify-start gap-1.5 px-1.5 text-xs"
                  >
                    <TableCellsMerge className="size-3.5 shrink-0" />
                    <span>병합</span>
                  </RibbonButton>
                )}
              />
              <TooltipContent>셀 병합</TooltipContent>
            </Tooltip>
          </RibbonRow>
          <RibbonRow>
            <Tooltip>
              <TooltipTrigger
                render={(props) => (
                  <RibbonButton
                    {...props}
                    onClick={onUnmerge}
                    disabled={!canUnmerge}
                    aria-label="분할"
                    className="h-[22px] w-full justify-start gap-1.5 px-1.5 text-xs"
                  >
                    <TableCellsSplit className="size-3.5 shrink-0" />
                    <span>분할</span>
                  </RibbonButton>
                )}
              />
              <TooltipContent>셀 분할</TooltipContent>
            </Tooltip>
          </RibbonRow>
        </RibbonStack>
        <RibbonStack>
          <RibbonRow>
            <Tooltip>
              <TooltipTrigger
                render={(props) => (
                  <RibbonButton
                    {...props}
                    onClick={onEqualizeColWidth}
                    disabled={!canEqualize}
                    aria-label="열 균등"
                    className="h-[22px] w-full justify-start gap-1.5 px-1.5 text-xs"
                  >
                    <AlignHorizontalDistributeCenter className="size-3.5 shrink-0" />
                    <span>열 균등</span>
                  </RibbonButton>
                )}
              />
              <TooltipContent>열 너비 균등분할</TooltipContent>
            </Tooltip>
          </RibbonRow>
          <RibbonRow>
            <Tooltip>
              <TooltipTrigger
                render={(props) => (
                  <RibbonButton
                    {...props}
                    onClick={onEqualizeRowHeight}
                    disabled={!canEqualize}
                    aria-label="행 균등"
                    className="h-[22px] w-full justify-start gap-1.5 px-1.5 text-xs"
                  >
                    <AlignVerticalDistributeCenter className="size-3.5 shrink-0" />
                    <span>행 균등</span>
                  </RibbonButton>
                )}
              />
              <TooltipContent>행 높이 균등분할</TooltipContent>
            </Tooltip>
          </RibbonRow>
        </RibbonStack>
      </RibbonGroup>
      {features.tableAutoGrowAndSplit && (
        <RibbonGroup label="셀">
          {onToggleRowAutoGrow !== undefined && (
            <Tooltip>
              <TooltipTrigger
                render={(props) => (
                  <RibbonLargeButton
                    {...props}
                    icon={<AlignVerticalDistributeCenter className="size-6" />}
                    label="자동확장"
                    active={rowAutoGrow}
                    onClick={onToggleRowAutoGrow}
                    disabled={disabled}
                    aria-label="행 자동 확장"
                  />
                )}
              />
              <TooltipContent>행 높이 자동 확장 (최소 높이 기준)</TooltipContent>
            </Tooltip>
          )}
        {(onRowHeightChange !== undefined || onRowMaxHeightChange !== undefined) && (
          <RibbonStack>
            {onRowHeightChange !== undefined && (
              <RibbonRow>
                <Tooltip>
                  <TooltipTrigger
                    render={(props) => (
                      <div {...props} className="inline-flex items-center gap-1 px-1">
                        <span className="w-6 text-[11px] text-muted-foreground">{rowAutoGrow ? '최소' : '높이'}</span>
                        <RibbonUnitInput
                          disabled={disabled}
                          value={rowHeightMm}
                          onValueChange={(v) => {
                            if (v !== null) onRowHeightChange(Math.max(MIN_ROW_HEIGHT_MM, v));
                          }}
                          unit="mm"
                          step={0.5}
                          min={MIN_ROW_HEIGHT_MM}
                          maxDecimalDigits={1}
                          aria-label="행 높이(mm)"
                          className="w-20"
                        />
                      </div>
                    )}
                  />
                  <TooltipContent>선택 행 고정/최소 높이 (mm)</TooltipContent>
                </Tooltip>
              </RibbonRow>
            )}
            {onRowMaxHeightChange !== undefined && (
              <RibbonRow>
                <Tooltip>
                  <TooltipTrigger
                    render={(props) => (
                      <div {...props} className="inline-flex items-center gap-1 px-1">
                        <span className="w-6 text-[11px] text-muted-foreground">최대</span>
                        <RibbonUnitInput
                          disabled={disabled || !rowAutoGrow}
                          value={rowMaxHeightMm}
                          onValueChange={(v) => onRowMaxHeightChange(v === null ? 0 : Math.max(0, v))}
                          unit="mm"
                          step={1}
                          min={0}
                          maxDecimalDigits={1}
                          aria-label="행 최대 높이(mm)"
                          className="w-20"
                        />
                      </div>
                    )}
                  />
                  <TooltipContent>자동 확장 최대 행 높이 (mm, 0=무제한)</TooltipContent>
                </Tooltip>
              </RibbonRow>
            )}
          </RibbonStack>
        )}
        {(onHeaderRowCountChange !== undefined || onFooterRowCountChange !== undefined) && (
          <RibbonStack>
            {onHeaderRowCountChange !== undefined && (
              <RibbonRow>
                <Tooltip>
                  <TooltipTrigger
                    render={(props) => (
                      <div {...props} className="inline-flex items-center gap-1 px-1">
                        <span className="w-8 text-[11px] text-muted-foreground">머리글</span>
                        <Input
                          type="number"
                          min={0}
                          max={MAX_REPEAT_ROW_COUNT}
                          value={headerRowCount}
                          disabled={disabled}
                          onChange={(e) => onHeaderRowCountChange(Math.min(MAX_REPEAT_ROW_COUNT, Math.max(0, Number(e.target.value) || 0)))}
                          aria-label="반복 머리글 행 수"
                          className="h-[22px] w-12 px-1 text-center text-[11px] [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                        />
                      </div>
                    )}
                  />
                  <TooltipContent>페이지 분할 시 반복할 머리글 행 수</TooltipContent>
                </Tooltip>
              </RibbonRow>
            )}
            {onFooterRowCountChange !== undefined && (
              <RibbonRow>
                <Tooltip>
                  <TooltipTrigger
                    render={(props) => (
                      <div {...props} className="inline-flex items-center gap-1 px-1">
                        <span className="w-8 text-[11px] text-muted-foreground">바닥글</span>
                        <Input
                          type="number"
                          min={0}
                          max={MAX_REPEAT_ROW_COUNT}
                          value={footerRowCount}
                          disabled={disabled}
                          onChange={(e) => onFooterRowCountChange(Math.min(MAX_REPEAT_ROW_COUNT, Math.max(0, Number(e.target.value) || 0)))}
                          aria-label="반복 바닥글 행 수"
                          className="h-[22px] w-12 px-1 text-center text-[11px] [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                        />
                      </div>
                    )}
                  />
                  <TooltipContent>페이지 분할 시 반복할 바닥글 행 수</TooltipContent>
                </Tooltip>
              </RibbonRow>
            )}
          </RibbonStack>
        )}
        {(onToggleRowKeepWithNext !== undefined || onToggleRowBreakBefore !== undefined || onSplitTableToNextFrame !== undefined) && (
          <RibbonStack>
            {onToggleRowKeepWithNext !== undefined && (
              <RibbonRow>
                <Tooltip>
                  <TooltipTrigger
                    render={(props) => (
                      <RibbonToggleButton
                        {...props}
                        active={rowKeepWithNext}
                        onClick={onToggleRowKeepWithNext}
                        disabled={disabled}
                        aria-label="다음 행과 유지"
                        className="h-[22px] w-full justify-start gap-1.5 px-1.5 text-xs"
                      >
                        <Link2 className="size-3.5 shrink-0" />
                        <span>유지</span>
                      </RibbonToggleButton>
                    )}
                  />
                  <TooltipContent>다음 행과 같은 프레임에 유지 (Keep with Next)</TooltipContent>
                </Tooltip>
              </RibbonRow>
            )}
            {onToggleRowBreakBefore !== undefined && (
              <RibbonRow>
                <Tooltip>
                  <TooltipTrigger
                    render={(props) => (
                      <RibbonToggleButton
                        {...props}
                        active={rowBreakBefore}
                        onClick={onToggleRowBreakBefore}
                        disabled={disabled}
                        aria-label="다음 프레임에서 시작"
                        className="h-[22px] w-full justify-start gap-1.5 px-1.5 text-xs"
                      >
                        <CornerDownRight className="size-3.5 shrink-0" />
                        <span>분할시작</span>
                      </RibbonToggleButton>
                    )}
                  />
                  <TooltipContent>이 행 앞에서 다음 프레임으로 강제 이동</TooltipContent>
                </Tooltip>
              </RibbonRow>
            )}
            {onSplitTableToNextFrame !== undefined && (
              <RibbonRow>
                <Tooltip>
                  <TooltipTrigger
                    render={(props) => (
                      <RibbonButton
                        {...props}
                        onClick={onSplitTableToNextFrame}
                        disabled={disabled}
                        aria-label="표 자동 분할"
                        className="h-[22px] w-full justify-start gap-1.5 px-1.5 text-xs"
                      >
                        <ArrowDownToLine className="size-3.5 shrink-0" />
                        <span>표분할</span>
                      </RibbonButton>
                    )}
                  />
                  <TooltipContent>표 자동 분할 (다음 페이지로 이어붙이기)</TooltipContent>
                </Tooltip>
              </RibbonRow>
            )}
          </RibbonStack>
        )}
        </RibbonGroup>
      )}
    </>
  );
};

export const TableRibbonGroup = React.memo(TableRibbonGroupImpl);