import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { TooltipProvider } from '@publix/ui';
import { AlignRibbonGroup } from './align-ribbon-group';
import { FrameRibbonGroup } from './frame-ribbon-group';
import type { AlignCapability } from 'layout-element';

/**
 * 기본 AlignCapability를 만든다.
 *
 * @param partial - 부분 오버라이드
 * @returns AlignCapability
 * @throws 없음
 */
const cap = (partial: Partial<AlignCapability> = {}): AlignCapability => ({
  unitCount: 0,
  canAlign: false,
  canAlignToSelection: false,
  canAlignToSpread: false,
  canUseKeyObject: false,
  canDistribute: false,
  canDistributeSpacing: false,
  keyObjectId: null,
  ...partial,
});

type RenderOptions = {
  capability?: AlignCapability;
  onAlign?: (kind: string) => void;
  onDistribute?: (kind: string) => void;
  onReferenceChange?: (ref: string) => void;
};

const renderGroup = (options: RenderOptions = {}): ReturnType<typeof render> => {
  return render(
    <TooltipProvider>
      <AlignRibbonGroup
        capability={options.capability ?? cap()}
        reference="auto"
        onReferenceChange={options.onReferenceChange ?? vi.fn()}
        spacingEnabled={false}
        onSpacingEnabledChange={vi.fn()}
        spacingMm={5}
        onSpacingMmChange={vi.fn()}
        onAlign={options.onAlign ?? vi.fn()}
        onDistribute={options.onDistribute ?? vi.fn()}
      />
    </TooltipProvider>,
  );
};

describe('AlignRibbonGroup', () => {
  afterEach(() => {
    cleanup();
  });

  it('renders 6 align buttons and 4 distribute buttons', () => {
    renderGroup({ capability: cap({ unitCount: 3, canAlign: true, canDistribute: true, canDistributeSpacing: true }) });
    for (const label of ['왼쪽 맞춤', '수평 가운데 맞춤', '오른쪽 맞춤', '위쪽 맞춤', '수직 가운데 맞춤', '아래쪽 맞춤']) {
      expect(screen.getByRole('button', { name: label })).toBeTruthy();
    }
    for (const label of ['수평 가운데 분배', '수직 가운데 분배', '수평 간격 분배', '수직 간격 분배']) {
      expect(screen.getByRole('button', { name: label })).toBeTruthy();
    }
  });

  it('disables all align buttons when canAlign is false (0 units)', () => {
    renderGroup({ capability: cap({ unitCount: 0, canAlign: false }) });
    expect(screen.getByRole('button', { name: '왼쪽 맞춤' }).hasAttribute('disabled')).toBe(true);
    expect(screen.getByRole('button', { name: '아래쪽 맞춤' }).hasAttribute('disabled')).toBe(true);
  });

  it('disables distribute buttons when canDistribute is false (fewer than 3 units)', () => {
    renderGroup({ capability: cap({ unitCount: 2, canAlign: true, canDistribute: false, canDistributeSpacing: true }) });
    expect(screen.getByRole('button', { name: '수평 가운데 분배' }).hasAttribute('disabled')).toBe(true);
  });

  it('disables distribute buttons when isMultiPage is true and reference is margin/page', () => {
    render(
      <TooltipProvider>
        <AlignRibbonGroup
          capability={cap({ unitCount: 3, canAlign: true, canDistribute: true, canDistributeSpacing: true, isMultiPage: true })}
          reference="margin"
          onReferenceChange={vi.fn()}
          spacingEnabled={false}
          onSpacingEnabledChange={vi.fn()}
          spacingMm={5}
          onSpacingMmChange={vi.fn()}
          onAlign={vi.fn()}
          onDistribute={vi.fn()}
        />
      </TooltipProvider>,
    );
    expect(screen.getByRole('button', { name: '수평 가운데 분배' }).hasAttribute('disabled')).toBe(true);
    expect(screen.getByRole('button', { name: '수평 간격 분배' }).hasAttribute('disabled')).toBe(true);
  });

  it('calls onAlign with the correct kind when a button is clicked', () => {
    const onAlign = vi.fn();
    renderGroup({ capability: cap({ unitCount: 2, canAlign: true }), onAlign });
    fireEvent.click(screen.getByRole('button', { name: '왼쪽 맞춤' }));
    expect(onAlign).toHaveBeenCalledWith('left');
    fireEvent.click(screen.getByRole('button', { name: '아래쪽 맞춤' }));
    expect(onAlign).toHaveBeenCalledWith('bottom');
  });

  it('calls onDistribute with the correct kind when a distribute button is clicked', () => {
    const onDistribute = vi.fn();
    renderGroup({ capability: cap({ unitCount: 3, canDistribute: true }), onDistribute });
    fireEvent.click(screen.getByRole('button', { name: '수평 가운데 분배' }));
    expect(onDistribute).toHaveBeenCalledWith('center-x');
  });

  it('displays the default reference label', () => {
    renderGroup({ capability: cap({ unitCount: 1, canAlign: true }) });
    expect(screen.getByText('자동 (선택/여백)')).toBeTruthy();
  });

  it('spacing Popover toggles 지정 간격 사용', () => {
    const onSpacingEnabledChange = vi.fn();
    render(
      <TooltipProvider>
        <AlignRibbonGroup
          capability={cap({ unitCount: 2, canAlign: true, canDistributeSpacing: true })}
          reference="auto"
          onReferenceChange={vi.fn()}
          spacingEnabled={false}
          onSpacingEnabledChange={onSpacingEnabledChange}
          spacingMm={5}
          onSpacingMmChange={vi.fn()}
          onAlign={vi.fn()}
          onDistribute={vi.fn()}
        />
      </TooltipProvider>,
    );
    // Popover 트리거 클릭 → 체크박스 노출
    fireEvent.click(screen.getByLabelText('지정 간격'));
    const checkbox = screen.getByRole('checkbox');
    fireEvent.click(checkbox);
    expect(onSpacingEnabledChange).toHaveBeenCalledWith(true);
  });
});

describe('FrameRibbonGroup z-order label', () => {
  it('shows "순서" (not "정렬") for the z-order dropdown button', () => {
    render(
      <TooltipProvider>
        <FrameRibbonGroup
          positionValue="absolute"
          onPositionChange={vi.fn()}
          selectedLayoutCount={1}
          onDeleteClick={vi.fn()}
          onZIndexOrderChange={vi.fn()}
          lockupSelected={false}
          lockupMemberSelected={false}
          canCreateLockup={false}
          onCreateLockup={vi.fn()}
          onDisbandLockup={vi.fn()}
          onFlipLayoutClick={vi.fn()}
          onFrameStyleChange={vi.fn()}
          frameStyle={undefined}
          colorOptions={[]}
          brushWidth={0.5}
          onBrushWidthChange={vi.fn()}
        />
      </TooltipProvider>,
    );
    expect(screen.getByText('순서')).toBeTruthy();
    expect(screen.queryByText('정렬')).toBeNull();
  });
});
