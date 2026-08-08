import * as React from 'react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

/** 테이블 삽입 다이얼로그가 허용하는 행/열의 최솟값. */
const MIN_TABLE_DIMENSION = 1;
/** 테이블 삽입 다이얼로그가 허용하는 행/열의 최댓값. */
const MAX_TABLE_DIMENSION = 50;
/** 행/열 기본값. */
const DEFAULT_TABLE_ROWS = 3;
const DEFAULT_TABLE_COLS = 3;

export type TableInsertDialogProps = {
  /** 다이얼로그 열림 여부. */
  open: boolean;
  /** 열림 상태 변경 콜백. 확인/취소/외부 클릭 시 호출된다. */
  onOpenChange: (open: boolean) => void;
  /**
   * 사용자가 행/열을 확정했을 때 호출되는 콜백.
   *
   * 콜백이 호출된 이후 다이얼로그는 자동으로 닫힌다.
   * 호출 시점에서 `rows`/`cols`는 {@link MIN_TABLE_DIMENSION} ~
   * {@link MAX_TABLE_DIMENSION} 범위로 클램핑된 정수이다.
   *
   * @param rows - 확정된 행 수 (1 ~ 50)
   * @param cols - 확정된 열 수 (1 ~ 50)
   * @param fillCells - 각 셀을 paragraph box로 채울지 여부
   */
  onConfirm: (rows: number, cols: number, fillCells: boolean) => void;
};

/**
 * 테이블 삽입 다이얼로그에 입력된 행/열 문자열을 정수로 파싱한다.
 *
 * 빈 문자열이나 숫자가 아닌 입력은 기본값({@link DEFAULT_TABLE_ROWS}/
 * {@link DEFAULT_TABLE_COLS})으로 대체되며, 파싱된 값은
 * {@link MIN_TABLE_DIMENSION} ~ {@link MAX_TABLE_DIMENSION} 범위로 클램핑된다.
 *
 * @param raw - 입력 필드의 문자열 값
 * @param fallback - 파싱 실패 시 사용할 기본값
 * @returns 클램핑된 정수
 *
 * @example
 * parseDimension('', 3)      // 3
 * parseDimension('5', 3)     // 5
 * parseDimension('0', 3)     // 1 (최소 1)
 * parseDimension('999', 3)   // 50 (최대 50)
 * parseDimension('abc', 3)   // 3
 */
const parseDimension = (raw: string, fallback: number): number => {
  const trimmed = raw.trim();
  if (trimmed === '') return fallback;
  const parsed = Number.parseInt(trimmed, 10);
  if (Number.isNaN(parsed)) return fallback;
  return Math.max(MIN_TABLE_DIMENSION, Math.min(MAX_TABLE_DIMENSION, parsed));
};

/**
 * 테이블 삽입 다이얼로그.
 *
 * 좌측 툴바의 "표 영역 그리기" 버튼을 누르면 먼저 표시되는 다이얼로그로,
 * 사용자가 추가할 표의 행/열 수를 입력한 뒤 확인을 눌러야 실제 삽입 모드로
 * 전환된다. 행/열 입력 필드의 기본값은 3/3이다.
 *
 * @param props - {@link TableInsertDialogProps}
 * @returns 테이블 삽입 다이얼로그 JSX
 *
 * @example
 * ```tsx
 * const [open, setOpen] = React.useState(false);
 * const [rows, setRows] = React.useState(3);
 * const [cols, setCols] = React.useState(3);
 * const [fillCells, setFillCells] = React.useState(true);
 *
 * <TableInsertDialog
 *   open={open}
 *   onOpenChange={setOpen}
 *   onConfirm={(r, c, f) => {
 *     setRows(r);
 *     setCols(c);
 *     setFillCells(f);
 *     setToolbarMode('draw-table');
 *   }}
 * />
 * ```
 */
export function TableInsertDialog({
  open,
  onOpenChange,
  onConfirm,
}: TableInsertDialogProps): React.ReactElement {
  const [rowsInput, setRowsInput] = React.useState(String(DEFAULT_TABLE_ROWS));
  const [colsInput, setColsInput] = React.useState(String(DEFAULT_TABLE_COLS));
  const [fillCells, setFillCells] = React.useState(true);

  React.useEffect(() => {
    if (open) {
      setRowsInput(String(DEFAULT_TABLE_ROWS));
      setColsInput(String(DEFAULT_TABLE_COLS));
      setFillCells(true);
    }
  }, [open]);

  /**
   * 확인 버튼 클릭 시 호출된다.
   * 입력된 행/열을 파싱·클램핑한 뒤 `onConfirm`을 호출하고 다이얼로그를 닫는다.
   */
  const handleConfirm = React.useCallback((): void => {
    const rows = parseDimension(rowsInput, DEFAULT_TABLE_ROWS);
    const cols = parseDimension(colsInput, DEFAULT_TABLE_COLS);
    onConfirm(rows, cols, fillCells);
    onOpenChange(false);
  }, [rowsInput, colsInput, fillCells, onConfirm, onOpenChange]);

  /**
   * Enter 키 입력 시 확인 버튼과 동일하게 동작한다.
   * 빠른 확정 입력 경로를 제공한다.
   */
  const handleKeyDown = React.useCallback(
    (event: React.KeyboardEvent): void => {
      if (event.key === 'Enter') {
        event.preventDefault();
        handleConfirm();
      }
    },
    [handleConfirm],
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>표 삽입</DialogTitle>
          <DialogDescription>
            추가할 표의 행과 열 수를 입력하세요.
          </DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-4 py-2">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="table-insert-rows">행 수</Label>
            <Input
              id="table-insert-rows"
              type="number"
              min={MIN_TABLE_DIMENSION}
              max={MAX_TABLE_DIMENSION}
              value={rowsInput}
              onChange={(e) => setRowsInput(e.target.value)}
              onKeyDown={handleKeyDown}
              inputMode="numeric"
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="table-insert-cols">열 수</Label>
            <Input
              id="table-insert-cols"
              type="number"
              min={MIN_TABLE_DIMENSION}
              max={MAX_TABLE_DIMENSION}
              value={colsInput}
              onChange={(e) => setColsInput(e.target.value)}
              onKeyDown={handleKeyDown}
              inputMode="numeric"
            />
          </div>
        </div>
        <div className="flex items-center gap-2 py-1">
          <Checkbox
            id="table-insert-fill-cells"
            checked={fillCells}
            onCheckedChange={(checked) => setFillCells(checked === true)}
          />
          <Label htmlFor="table-insert-fill-cells" className="cursor-pointer">
            셀을 텍스트영역으로 채우기
          </Label>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            취소
          </Button>
          <Button onClick={handleConfirm}>확인</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}