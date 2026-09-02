import * as React from 'react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { Separator } from '@/components/ui/separator';
import { IconCombo } from '@/components/ui/icon-combo';
import { UnitInput } from '@/components/ui/unit-input';
import { OpacityInput } from '@/components/ui/opacity-input';
import { TableCellsMerge, TableCellsSplit, AlignHorizontalDistributeCenter, AlignVerticalDistributeCenter, Droplets, MoveDiagonal, MoveDiagonal2 } from 'lucide-react';
import { fetchApi } from '@/lib/api';
import { cmykToHex } from '@/lib/cmyk-to-rgb';
import type { ColorInfoListResponse } from '@paper-gen/dto';
import type { BoxBorderStyle } from 'layout-element/react';
import { ColumnMinusRightIcon, ColumnPlusLeftIcon, ColumnPlusRightIcon, RowMinusBottomIcon, RowPlusBottomIcon, RowPlusTopIcon } from '@/components/editor/icons';
import {
  TableBorderAllIcon,
  TableBorderInnerIcon,
  TableBorderHorizontalIcon,
  TableBorderVerticalIcon,
  TableBorderOuterIcon,
  BorderTopIcon,
  BorderRightIcon,
  BorderBottomIcon,
  BorderLeftIcon,
  BorderNoneIcon,
  BorderStyleSolidIcon,
  BorderStyleDottedIcon,
  BorderStyleDashedIcon,
} from '@/components/editor/icons';
import {
  type TableBorderSide,
  type TableBorderFaceValue,
  type TableDiagonalSide,
  isBorderSideEnabled,
} from '@/components/editor/table-border-utils';
import type { PartialTdStyle } from '@/components/editor/popover/td-style-popover';

type ColorOption = { name: string; cyan: number; magenta: number; yellow: number; black: number };

const TABLE_BORDER_STYLE_OPTIONS: ReadonlyArray<{ value: BoxBorderStyle; label: string }> = [
  { value: 'solid', label: '실선' },
  { value: 'dotted', label: '점선' },
  { value: 'dashed', label: '파선' },
];

const STYLE_ICON_MAP: Record<BoxBorderStyle, React.FC<React.SVGProps<SVGSVGElement>>> = {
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

type TableToolbarGroupProps = {
  cellBlockActive: boolean;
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
  onApplyTableDiagonal: (side: TableDiagonalSide, width: number, color: string) => void;
};

/**
 * 색상 옵션 목록에서 이름에 해당하는 hex 색상을 조회한다.
 *
 * @param options - 색상 옵션 배열
 * @param name - 색상 이름. 없으면 transparent
 * @returns hex 색상 문자열
 */
function getColorHex(options: ColorOption[], name: string | null): string {
  if (!name) return 'transparent';
  const found = options.find((o) => o.name === name);
  if (!found) return name;
  return cmykToHex(found.cyan, found.magenta, found.yellow, found.black);
}

const TableToolbarGroupImpl = ({
  cellBlockActive,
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
}: TableToolbarGroupProps): React.ReactElement => {
  const disabled = !cellBlockActive;

  /** 브러시 스타일/굵기/색상 — 툴바 로컬 상태. 셀 선택과 동기화하지 않는다. */
  const [brushStyle, setBrushStyle] = React.useState<BoxBorderStyle>('solid');
  const [brushWidth, setBrushWidth] = React.useState<number>(0.3);
  const [brushColor, setBrushColor] = React.useState<string | null>(null);

  /** 대각선 브러시 굵기/색상 — 툴바 로컬 상태. */
  const [diagonalWidth, setDiagonalWidth] = React.useState<number>(0.2);
  const [diagonalColor, setDiagonalColor] = React.useState<string | null>(null);

  /**
   * 배경 투명도 표시값(%). tdStyle.backgroundOpacity와 동기화.
   * 다중 선택 충돌 시(computeSelectionTdStyle가 undefined로 만든 경우) 기본 100.
   */
  const bgOpacityPct = tdStyle?.backgroundOpacity != null
    ? Math.round(tdStyle.backgroundOpacity * 100)
    : 100;

  const [colorOptions, setColorOptions] = React.useState<ColorOption[]>([]);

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
  }, []);

  /** 테두리 주입/제거에 사용할 면 값. none이면 width 0. */
  const injectFace = React.useCallback(
    (side: TableBorderSide): TableBorderFaceValue => {
      if (side === 'none') {
        return { width: 0, color: brushColor ?? 'black', style: brushStyle };
      }
      return { width: brushWidth, color: brushColor ?? 'black', style: brushStyle };
    },
    [brushWidth, brushColor, brushStyle],
  );

  return (
    <>
      <div className="flex flex-nowrap items-center gap-1.5" role="group" aria-label="표 테두리">
        <label className="text-sm pl-1">표</label>
        {BORDER_SIDE_BUTTONS.map((btn) => {
          const sideEnabled = isBorderSideEnabled(btn.side, selectedCellCount);
          const btnDisabled = disabled || !sideEnabled;
          return (
            <Tooltip key={btn.side}>
              <TooltipTrigger
                render={(props) => (
                  <Button
                    {...props}
                    type="button"
                    variant="ghost"
                    size="icon"
                    onClick={() => onApplyTableBorder(btn.side, injectFace(btn.side))}
                    disabled={btnDisabled}
                    className={cn('size-7', btnDisabled && 'opacity-50')}
                    aria-label={btn.label}
                  >
                    <btn.Icon className="size-4" />
                  </Button>
                )}
              />
              <TooltipContent>{btn.label}</TooltipContent>
            </Tooltip>
          );
        })}

        <Separator orientation="vertical" />

        <Tooltip>
          <TooltipTrigger
            render={(props) => (
              <IconCombo<BoxBorderStyle>
                {...props}
                value={brushStyle}
                onValueChange={(v) => {
                  if (v !== null) setBrushStyle(v);
                }}
                options={TABLE_BORDER_STYLE_OPTIONS}
                disabled={disabled}
                renderTrigger={(opt) => {
                  const Icon = STYLE_ICON_MAP[opt.value] ?? BorderStyleSolidIcon;
                  return <Icon width={16} height={16} />;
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
            )}
          />
          <TooltipContent>테두리 스타일</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger
            render={(props) => (
              <IconCombo<string>
                {...props}
                value={brushColor}
                onValueChange={(v) => {
                  setBrushColor(v);
                }}
                options={colorOptions.map((c) => ({ value: c.name, label: c.name }))}
                nullable
                nullLabel="없음"
                disabled={disabled}
                className="overflow-hidden"
                renderTrigger={() => (
                  <span
                    className="inline-block size-5 rounded-sm border border-border"
                    style={{ backgroundColor: getColorHex(colorOptions, brushColor) }}
                  />
                )}
                renderNullTrigger={() => (
                  <span className="inline-block size-5 rounded-sm border border-border border-dashed" />
                )}
                renderOption={(opt) => {
                  const co = colorOptions.find((c) => c.name === opt.value);
                  return (
                    <span className="flex items-center gap-1.5">
                      <span
                        className="inline-block size-5 rounded-sm border border-border"
                        style={{ backgroundColor: co ? cmykToHex(co.cyan, co.magenta, co.yellow, co.black) : 'transparent' }}
                      />
                      <span className="text-xs">{opt.label}</span>
                    </span>
                  );
                }}
                columns={1}
              />
            )}
          />
          <TooltipContent>테두리 색상</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger
            render={(props) => (
              <UnitInput
                {...props}
                disabled={disabled}
                value={brushWidth}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  setBrushWidth(isNaN(v) ? 0 : Math.max(0, v));
                }}
                unit="mm"
                step={0.1}
                min={0}
                maxDecimalDigits={2}
                showStepButtons2
                variant="compact"
                className="w-20"
              />
            )}
          />
          <TooltipContent>테두리 굵기</TooltipContent>
        </Tooltip>

        <Separator orientation="vertical" />

        {/* 셀 배경/투명도 — selection 동기화 (popover와 동일 패턴) */}
        <Tooltip>
          <TooltipTrigger
            render={(props) => (
              <IconCombo<string>
                {...props}
                value={tdStyle?.backgroundColor ?? null}
                onValueChange={(v) => {
                  onTdStyleChange({ backgroundColor: (v ?? undefined) as string | undefined });
                }}
                options={colorOptions.map((c) => ({ value: c.name, label: c.name }))}
                nullable
                nullLabel="없음"
                disabled={disabled}
                className="overflow-hidden"
                renderTrigger={() => (
                  <span
                    className="inline-block size-5 rounded-sm border border-border"
                    style={{ backgroundColor: getColorHex(colorOptions, tdStyle?.backgroundColor ?? null) }}
                  />
                )}
                renderNullTrigger={() => (
                  <span className="inline-block size-5 rounded-sm border border-border border-dashed" />
                )}
                renderOption={(opt) => {
                  const co = colorOptions.find((c) => c.name === opt.value);
                  return (
                    <span className="flex items-center gap-1.5">
                      <span
                        className="inline-block size-5 rounded-sm border border-border"
                        style={{ backgroundColor: co ? cmykToHex(co.cyan, co.magenta, co.yellow, co.black) : 'transparent' }}
                      />
                      <span className="text-xs">{opt.label}</span>
                    </span>
                  );
                }}
                columns={1}
              />
            )}
          />
          <TooltipContent>셀 배경 색상</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger
            render={(props) => (
              <div {...props} className="flex items-center gap-0.5">
                <Droplets className="size-3.5 shrink-0 text-muted-foreground" />
                <OpacityInput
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

        <Separator orientation="vertical" />

        {/* 대각선 — 브러시 방식 (테두리와 동일) */}
        <Tooltip>
          <TooltipTrigger
            render={(props) => (
              <Button
                {...props}
                type="button"
                variant={tdStyle?.diagonalTlBr ? 'default' : 'outline'}
                size="icon"
                onClick={() => onApplyTableDiagonal('tl-br', diagonalWidth, diagonalColor ?? 'black')}
                disabled={disabled}
                className={cn('size-7', disabled && 'opacity-50')}
                aria-label="대각선 좌상-우하"
              >
                <MoveDiagonal2 className="size-3.5" />
              </Button>
            )}
          />
          <TooltipContent>대각선 좌상-우하</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger
            render={(props) => (
              <Button
                {...props}
                type="button"
                variant={tdStyle?.diagonalTrBl ? 'default' : 'outline'}
                size="icon"
                onClick={() => onApplyTableDiagonal('tr-bl', diagonalWidth, diagonalColor ?? 'black')}
                disabled={disabled}
                className={cn('size-7', disabled && 'opacity-50')}
                aria-label="대각선 우상-좌하"
              >
                <MoveDiagonal className="size-3.5" />
              </Button>
            )}
          />
          <TooltipContent>대각선 우상-좌하</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger
            render={(props) => (
              <IconCombo<string>
                {...props}
                value={diagonalColor}
                onValueChange={(v) => {
                  setDiagonalColor(v);
                }}
                options={colorOptions.map((c) => ({ value: c.name, label: c.name }))}
                nullable
                nullLabel="없음"
                disabled={disabled}
                className="overflow-hidden"
                renderTrigger={() => (
                  <span
                    className="inline-block size-5 rounded-sm border border-border"
                    style={{ backgroundColor: getColorHex(colorOptions, diagonalColor) }}
                  />
                )}
                renderNullTrigger={() => (
                  <span className="inline-block size-5 rounded-sm border border-border border-dashed" />
                )}
                renderOption={(opt) => {
                  const co = colorOptions.find((c) => c.name === opt.value);
                  return (
                    <span className="flex items-center gap-1.5">
                      <span
                        className="inline-block size-5 rounded-sm border border-border"
                        style={{ backgroundColor: co ? cmykToHex(co.cyan, co.magenta, co.yellow, co.black) : 'transparent' }}
                      />
                      <span className="text-xs">{opt.label}</span>
                    </span>
                  );
                }}
                columns={1}
              />
            )}
          />
          <TooltipContent>대각선 색상</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger
            render={(props) => (
              <UnitInput
                {...props}
                disabled={disabled}
                value={diagonalWidth}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  setDiagonalWidth(isNaN(v) ? 0 : Math.max(0, v));
                }}
                unit="mm"
                step={0.1}
                min={0}
                maxDecimalDigits={2}
                showStepButtons2
                variant="compact"
                className="w-20"
              />
            )}
          />
          <TooltipContent>대각선 굵기</TooltipContent>
        </Tooltip>
      </div>

      <Separator orientation="vertical" />

      <div className="flex flex-nowrap items-center" role="group" aria-label="표 행/열 삽입/삭제">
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
        <Separator orientation="vertical" />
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
    </>
  );
};

export const TableToolbarGroup = React.memo(TableToolbarGroupImpl);