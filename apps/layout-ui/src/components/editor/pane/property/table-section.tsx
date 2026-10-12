import * as React from 'react';
import {
  cn,
  Button,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  IconCombo,
  UnitInput,
  OpacityInput,
  cmykToHex,
} from '@publix/ui';
import { TableCellsMerge, TableCellsSplit, AlignHorizontalDistributeCenter, AlignVerticalDistributeCenter, Droplets } from 'lucide-react';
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
} from '@/icons';
import {
  type TableBorderSide,
  type TableBorderFaceValue,
  type TableDiagonalSide,
  isBorderSideEnabled,
} from '@/components/editor/table-border-utils';
import type { PartialTdStyle } from '@/components/editor/popover';
import { type ToolbarColorOption, getColorHex } from '@/components/editor/toolbar/shared';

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

const BORDER_SIDE_BUTTONS: ReadonlyArray<{ readonly side: TableBorderSide; readonly label: string; readonly Icon: React.ComponentType<{ className?: string }> }> = [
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

type TableSectionProps = {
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
  selectedCellCount: number;
  onApplyTableBorder: (side: TableBorderSide, face: TableBorderFaceValue) => void;
  tdStyle: PartialTdStyle | undefined;
  onTdStyleChange: (partial: PartialTdStyle) => void;
  onApplyTableDiagonal: (side: TableDiagonalSide, width: number, color: string | undefined) => void;
  colorOptions: ToolbarColorOption[];
  brushStyle: FrameBorderStyle;
  onBrushStyleChange: (style: FrameBorderStyle) => void;
  brushWidth: number;
  onBrushWidthChange: (width: number) => void;
  brushColor: string | null;
  onBrushColorChange: (color: string | null) => void;
  diagonalWidth: number;
  onDiagonalWidthChange: (width: number) => void;
  diagonalColor: string | null;
};

export function TableSection({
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
}: TableSectionProps): React.ReactElement {
  const disabled = !cellBlockActive;
  const bgOpacityPct = tdStyle?.backgroundOpacity != null ? Math.round(tdStyle.backgroundOpacity * 100) : 100;

  const injectFace = React.useCallback(
    (side: TableBorderSide): TableBorderFaceValue => {
      if (side === 'none') return { width: 0, color: brushColor ?? undefined, style: brushStyle };
      return { width: brushWidth, color: brushColor ?? undefined, style: brushStyle };
    },
    [brushWidth, brushColor, brushStyle],
  );

  const rowColButton = (label: string, icon: React.ReactElement, onClick: () => void, enabled: boolean, destructive = false): React.ReactElement => (
    <Tooltip>
      <TooltipTrigger
        render={(props) => (
          <Button
            {...props}
            type="button"
            variant="ghost"
            size="icon"
            onClick={onClick}
            disabled={!enabled}
            className={cn('size-7', destructive && 'text-destructive hover:text-destructive', !enabled && 'opacity-50')}
            aria-label={label}
          >
            {icon}
          </Button>
        )}
      />
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-0.5">
        {rowColButton('위쪽에 행 삽입', <RowPlusTopIcon className="size-5" />, onInsertRowAbove, cellBlockActive)}
        {rowColButton('아랫쪽에 행 삽입', <RowPlusBottomIcon className="size-5" />, onInsertRowBelow, cellBlockActive)}
        {rowColButton('왼쪽에 열 삽입', <ColumnPlusLeftIcon className="size-5" />, onInsertColLeft, cellBlockActive)}
        {rowColButton('오른쪽에 열 삽입', <ColumnPlusRightIcon className="size-5" />, onInsertColRight, cellBlockActive)}
        {rowColButton('행 삭제', <RowMinusBottomIcon className="size-5" />, onDeleteRow, cellBlockActive, true)}
        {rowColButton('열 삭제', <ColumnMinusRightIcon className="size-5" />, onDeleteCol, cellBlockActive, true)}
        {rowColButton('셀 병합', <TableCellsMerge className="size-4" />, onMerge, canMerge)}
        {rowColButton('셀 분할', <TableCellsSplit className="size-4" />, onUnmerge, canUnmerge)}
        {rowColButton('열 너비 균등분할', <AlignHorizontalDistributeCenter className="size-5" />, onEqualizeColWidth, canEqualize)}
        {rowColButton('행 높이 균등분할', <AlignVerticalDistributeCenter className="size-3.5" />, onEqualizeRowHeight, canEqualize)}
      </div>

      <div className="flex flex-wrap items-center gap-0.5">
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
      </div>

      <div className="flex flex-wrap items-center gap-1">
        <IconCombo<FrameBorderStyle>
          value={brushStyle}
          onValueChange={(v) => { if (v !== null) onBrushStyleChange(v); }}
          options={TABLE_BORDER_STYLE_OPTIONS}
          disabled={disabled}
          renderTrigger={(opt) => {
            const Icon = STYLE_ICON_MAP[opt.value] ?? BorderStyleSolidIcon;
            return <Icon width={16} height={16} />;
          }}
          renderOption={(opt) => {
            const Icon = STYLE_ICON_MAP[opt.value] ?? BorderStyleSolidIcon;
            return <span className="flex items-center gap-1.5"><Icon width={16} height={16} /><span className="text-xs">{opt.label}</span></span>;
          }}
          columns={1}
        />
        <IconCombo<string>
          value={brushColor}
          onValueChange={(v) => {
            onBrushColorChange(v);
            if (v !== null) onTdStyleChange({ borderTopColor: v, borderRightColor: v, borderBottomColor: v, borderLeftColor: v });
          }}
          options={colorOptions.map((c) => ({ value: c.name, label: c.name }))}
          nullable={selectedCellCount > 1}
          nullLabel="혼합"
          disabled={disabled}
          renderTrigger={() => (
            <span className="inline-block size-5 border border-border" style={{ backgroundColor: getColorHex(colorOptions, brushColor) }} />
          )}
          renderNullTrigger={() => <span className="inline-block size-5 border border-border border-dashed" />}
          renderOption={(opt) => {
            const co = colorOptions.find((c) => c.name === opt.value);
            return (
              <span className="flex items-center gap-1.5">
                <span className="inline-block size-5 border border-border" style={{ backgroundColor: co ? cmykToHex(co.cyan, co.magenta, co.yellow, co.black) : 'transparent' }} />
                <span className="text-xs">{opt.label}</span>
              </span>
            );
          }}
          columns={1}
        />
        <UnitInput
          disabled={disabled}
          value={brushWidth}
          onChange={(e) => { const v = Number(e.target.value); onBrushWidthChange(isNaN(v) ? 0 : Math.max(0, v)); }}
          unit="mm"
          step={0.1}
          min={0}
          maxDecimalDigits={2}
          showStepButtons2
          variant="compact"
          className="w-20"
        />
      </div>

      <div className="flex flex-wrap items-center gap-1">
        <IconCombo<string>
          value={tdStyle?.backgroundColor ?? null}
          onValueChange={(v) => onTdStyleChange({ backgroundColor: (v ?? undefined) as string | undefined })}
          options={colorOptions.map((c) => ({ value: c.name, label: c.name }))}
          nullable
          nullLabel="없음"
          disabled={disabled}
          renderTrigger={() => (
            <span className="inline-block size-5 border border-border" style={{ backgroundColor: getColorHex(colorOptions, tdStyle?.backgroundColor ?? null) }} />
          )}
          renderNullTrigger={() => <span className="inline-block size-5 border border-border border-dashed" />}
          renderOption={(opt) => {
            const co = colorOptions.find((c) => c.name === opt.value);
            return (
              <span className="flex items-center gap-1.5">
                <span className="inline-block size-5 border border-border" style={{ backgroundColor: co ? cmykToHex(co.cyan, co.magenta, co.yellow, co.black) : 'transparent' }} />
                <span className="text-xs">{opt.label}</span>
              </span>
            );
          }}
          columns={1}
        />
        <div className="flex items-center gap-0.5">
          <Droplets className="size-3.5 shrink-0 text-muted-foreground" />
          <OpacityInput
            value={bgOpacityPct}
            onValueChange={(v) => onTdStyleChange({ backgroundOpacity: v / 100 })}
            disabled={disabled || tdStyle?.backgroundColor == null}
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1">
        <Button
          type="button"
          variant={tdStyle?.diagonalTlBr ? 'default' : 'outline'}
          size="icon"
          onClick={() => onApplyTableDiagonal('tl-br', diagonalWidth, diagonalColor ?? undefined)}
          disabled={disabled}
          className={cn('size-7', disabled && 'opacity-50')}
          aria-label="대각선 좌상-우하"
        >
          <TableDiagonalTlBrIcon className="size-4" />
        </Button>
        <Button
          type="button"
          variant={tdStyle?.diagonalTrBl ? 'default' : 'outline'}
          size="icon"
          onClick={() => onApplyTableDiagonal('tr-bl', diagonalWidth, diagonalColor ?? undefined)}
          disabled={disabled}
          className={cn('size-7', disabled && 'opacity-50')}
          aria-label="대각선 우상-좌하"
        >
          <TableDiagonalTrBlIcon className="size-4" />
        </Button>
        <IconCombo<string>
          value={diagonalColor}
          onValueChange={(v) => { if (v !== null) onTdStyleChange({ diagonalColor: v }); }}
          options={colorOptions.map((c) => ({ value: c.name, label: c.name }))}
          nullable={selectedCellCount > 1}
          nullLabel="혼합"
          disabled={disabled}
          renderTrigger={() => (
            <span className="inline-block size-5 border border-border" style={{ backgroundColor: getColorHex(colorOptions, diagonalColor) }} />
          )}
          renderNullTrigger={() => <span className="inline-block size-5 border border-border border-dashed" />}
          renderOption={(opt) => {
            const co = colorOptions.find((c) => c.name === opt.value);
            return (
              <span className="flex items-center gap-1.5">
                <span className="inline-block size-5 border border-border" style={{ backgroundColor: co ? cmykToHex(co.cyan, co.magenta, co.yellow, co.black) : 'transparent' }} />
                <span className="text-xs">{opt.label}</span>
              </span>
            );
          }}
          columns={1}
        />
        <UnitInput
          disabled={disabled}
          value={diagonalWidth}
          onChange={(e) => { const v = Number(e.target.value); onDiagonalWidthChange(isNaN(v) ? 0 : Math.max(0, v)); }}
          unit="mm"
          step={0.1}
          min={0}
          maxDecimalDigits={2}
          showStepButtons2
          variant="compact"
          className="w-20"
        />
      </div>
    </div>
  );
}
