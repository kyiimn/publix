import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { FeaturesProvider } from '../features/features-context';
import { resolveFeatures } from '../features/features';
import { TableRibbonGroup } from './table-ribbon-group';

afterEach(() => {
  cleanup();
});

const renderTableRibbon = (
  overrides: Partial<React.ComponentProps<typeof TableRibbonGroup>> = {},
  tableAutoGrowAndSplit = true,
): ReturnType<typeof render> => {
  const defaultProps: React.ComponentProps<typeof TableRibbonGroup> = {
    cellBlockActive: false,
    tableContextActive: false,
    onInsertRowAbove: vi.fn(),
    onInsertRowBelow: vi.fn(),
    onInsertColLeft: vi.fn(),
    onInsertColRight: vi.fn(),
    onDeleteRow: vi.fn(),
    onDeleteCol: vi.fn(),
    canMerge: false,
    canUnmerge: false,
    onMerge: vi.fn(),
    onUnmerge: vi.fn(),
    canEqualize: false,
    onEqualizeColWidth: vi.fn(),
    onEqualizeRowHeight: vi.fn(),
    selectedCellCount: 0,
    onApplyTableBorder: vi.fn(),
    tdStyle: undefined,
    onTdStyleChange: vi.fn(),
    onApplyTableDiagonal: vi.fn(),
    colorOptions: [],
    brushStyle: 'solid',
    onBrushStyleChange: vi.fn(),
    brushWidth: 0.3,
    onBrushWidthChange: vi.fn(),
    brushColor: 'Black',
    onBrushColorChange: vi.fn(),
    diagonalWidth: 0.2,
    onDiagonalWidthChange: vi.fn(),
    diagonalColor: 'Black',
    rowAutoGrow: false,
    onToggleRowAutoGrow: vi.fn(),
    headerRowCount: 0,
    onHeaderRowCountChange: vi.fn(),
    rowHeightMm: 10,
    onRowHeightChange: vi.fn(),
    rowMaxHeightMm: 0,
    onRowMaxHeightChange: vi.fn(),
    footerRowCount: 0,
    onFooterRowCountChange: vi.fn(),
    rowKeepWithNext: false,
    onToggleRowKeepWithNext: vi.fn(),
    rowBreakBefore: false,
    onToggleRowBreakBefore: vi.fn(),
    onSplitTableToNextFrame: vi.fn(),
    ...overrides,
  };

  return render(
    <FeaturesProvider features={resolveFeatures({ tableAutoGrowAndSplit })}>
      <TableRibbonGroup {...defaultProps} />
    </FeaturesProvider>,
  );
};

const isDisabled = (el: HTMLElement): boolean =>
  (el as HTMLButtonElement | HTMLInputElement).disabled === true
  || el.getAttribute('aria-disabled') === 'true';

describe('TableRibbonGroup', () => {
  it('cellBlockActive와 tableContextActive가 모두 false면 모든 컨트롤이 비활성화된다', () => {
    renderTableRibbon({ cellBlockActive: false, tableContextActive: false });

    expect(isDisabled(screen.getByRole('button', { name: '그리기' }))).toBe(true);
    expect(isDisabled(screen.getByRole('button', { name: '셀 삽입' }))).toBe(true);
    expect(isDisabled(screen.getByRole('button', { name: '셀 삭제' }))).toBe(true);
    expect(isDisabled(screen.getByRole('button', { name: '병합' }))).toBe(true);
    expect(isDisabled(screen.getByRole('button', { name: '분할' }))).toBe(true);
    expect(isDisabled(screen.getByRole('button', { name: '열 균등' }))).toBe(true);
    expect(isDisabled(screen.getByRole('button', { name: '행 균등' }))).toBe(true);
    expect(isDisabled(screen.getByRole('button', { name: '대각선 좌상-우하' }))).toBe(true);
    expect(isDisabled(screen.getByRole('button', { name: '대각선 우상-좌하' }))).toBe(true);
    expect(isDisabled(screen.getByRole('button', { name: '행 자동 확장' }))).toBe(true);
    expect(isDisabled(screen.getByRole('spinbutton', { name: '반복 머리글 행 수' }))).toBe(true);
    expect(isDisabled(screen.getByRole('spinbutton', { name: '반복 바닥글 행 수' }))).toBe(true);
    expect(isDisabled(screen.getByRole('button', { name: '다음 행과 유지' }))).toBe(true);
    expect(isDisabled(screen.getByRole('button', { name: '다음 프레임에서 시작' }))).toBe(true);
    expect(isDisabled(screen.getByRole('button', { name: '표 자동 분할' }))).toBe(true);
  });

  it('표 셀 블록이 아니어도(tableContextActive=true) 멀티선택이 불필요한 기능들은 활성화된다', () => {
    renderTableRibbon({
      cellBlockActive: false,
      tableContextActive: true,
      selectedCellCount: 1,
      canMerge: false,
      canUnmerge: true,
      canEqualize: false,
      rowAutoGrow: true,
    });

    // 단일 셀·표 전체 기능 활성화
    expect(isDisabled(screen.getByRole('button', { name: '그리기' }))).toBe(false);
    expect(isDisabled(screen.getByRole('button', { name: '셀 삽입' }))).toBe(false);
    expect(isDisabled(screen.getByRole('button', { name: '셀 삭제' }))).toBe(false);
    expect(isDisabled(screen.getByRole('button', { name: '분할' }))).toBe(false);
    expect(isDisabled(screen.getByRole('button', { name: '대각선 좌상-우하' }))).toBe(false);
    expect(isDisabled(screen.getByRole('button', { name: '대각선 우상-좌하' }))).toBe(false);
    expect(isDisabled(screen.getByRole('button', { name: '행 자동 확장' }))).toBe(false);
    expect(isDisabled(screen.getByRole('spinbutton', { name: '반복 머리글 행 수' }))).toBe(false);
    expect(isDisabled(screen.getByRole('spinbutton', { name: '반복 바닥글 행 수' }))).toBe(false);
    expect(isDisabled(screen.getByRole('button', { name: '다음 행과 유지' }))).toBe(false);
    expect(isDisabled(screen.getByRole('button', { name: '다음 프레임에서 시작' }))).toBe(false);
    expect(isDisabled(screen.getByRole('button', { name: '표 자동 분할' }))).toBe(false);

    // 멀티선택 전용 기능은 비활성 유지
    expect(isDisabled(screen.getByRole('button', { name: '병합' }))).toBe(true);
    expect(isDisabled(screen.getByRole('button', { name: '열 균등' }))).toBe(true);
    expect(isDisabled(screen.getByRole('button', { name: '행 균등' }))).toBe(true);
  });

  it('tableAutoGrowAndSplit=false일 때 행 자동 확장 및 분할 컨트롤이 렌더링되지 않는다', () => {
    renderTableRibbon({ tableContextActive: true }, false);

    expect(screen.queryByRole('button', { name: '행 자동 확장' })).toBeNull();
    expect(screen.queryByRole('spinbutton', { name: '반복 머리글 행 수' })).toBeNull();
    expect(screen.queryByRole('spinbutton', { name: '반복 바닥글 행 수' })).toBeNull();
    expect(screen.queryByRole('button', { name: '다음 행과 유지' })).toBeNull();
    expect(screen.queryByRole('button', { name: '다음 프레임에서 시작' })).toBeNull();
    expect(screen.queryByRole('button', { name: '표 자동 분할' })).toBeNull();
    expect(screen.queryByText('셀')).toBeNull();
    expect(screen.getByText('구조')).toBeTruthy();
  });

  it('신규 행 옵션 및 표 분할 컨트롤 클릭/변경 시 해당 콜백이 호출된다', () => {
    const onToggleRowAutoGrow = vi.fn();
    const onHeaderRowCountChange = vi.fn();
    const onFooterRowCountChange = vi.fn();
    const onToggleRowKeepWithNext = vi.fn();
    const onToggleRowBreakBefore = vi.fn();
    const onSplitTableToNextFrame = vi.fn();

    renderTableRibbon({
      tableContextActive: true,
      onToggleRowAutoGrow,
      onHeaderRowCountChange,
      onFooterRowCountChange,
      onToggleRowKeepWithNext,
      onToggleRowBreakBefore,
      onSplitTableToNextFrame,
    });

    fireEvent.click(screen.getByRole('button', { name: '행 자동 확장' }));
    expect(onToggleRowAutoGrow).toHaveBeenCalledTimes(1);

    fireEvent.change(screen.getByRole('spinbutton', { name: '반복 머리글 행 수' }), { target: { value: '2' } });
    expect(onHeaderRowCountChange).toHaveBeenCalledWith(2);

    fireEvent.change(screen.getByRole('spinbutton', { name: '반복 바닥글 행 수' }), { target: { value: '1' } });
    expect(onFooterRowCountChange).toHaveBeenCalledWith(1);

    fireEvent.click(screen.getByRole('button', { name: '다음 행과 유지' }));
    expect(onToggleRowKeepWithNext).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: '다음 프레임에서 시작' }));
    expect(onToggleRowBreakBefore).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: '표 자동 분할' }));
    expect(onSplitTableToNextFrame).toHaveBeenCalledTimes(1);
  });
});
