import * as React from 'react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { Separator } from '@/components/ui/separator';
import { TableCellsMerge, TableCellsSplit, AlignHorizontalDistributeCenter, AlignVerticalDistributeCenter } from 'lucide-react';
import { ColumnMinusRightIcon, ColumnPlusLeftIcon, ColumnPlusRightIcon, RowMinusBottomIcon, RowPlusBottomIcon, RowPlusTopIcon } from '@/components/editor/icons';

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
};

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
}: TableToolbarGroupProps): React.ReactElement => {
  return (
    <>
      <div className="flex flex-nowrap items-center" role="group" aria-label="표 행/열 삽입/삭제">
        <label className="text-sm px-1">표</label>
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
    </>
  );
};

export const TableToolbarGroup = React.memo(TableToolbarGroupImpl);