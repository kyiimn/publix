import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { TooltipProvider } from '@publix/ui';
import { MasterRibbonGroup } from './master-ribbon-group';
import type { PartialFrameStyle } from '../frame';
import type { TextVariableKind } from 'layout-element/react';

type RenderOptions = {
  selectedLayoutCount?: number;
  lockupMemberSelected?: boolean;
  frameStyle?: PartialFrameStyle;
  selectedFrameContentType?: 'frame' | 'image' | 'text-frame' | 'table' | null;
  onFrameStyleChange?: (partial: PartialFrameStyle) => void;
  onInsertTextVariable?: (kind: TextVariableKind) => void;
  onEditMasterOptions?: () => void;
  onCreateMaster?: () => void;
  onDuplicateMaster?: () => void;
  onExitMasterEdit?: () => void;
};

const renderMasterRibbon = (options: RenderOptions = {}): ReturnType<typeof render> => {
  return render(
    <TooltipProvider>
      <MasterRibbonGroup
        selectedLayoutCount={options.selectedLayoutCount ?? 1}
        lockupMemberSelected={options.lockupMemberSelected ?? false}
        frameStyle={options.frameStyle}
        onFrameStyleChange={options.onFrameStyleChange ?? vi.fn()}
        selectedFrameContentType={options.selectedFrameContentType ?? 'text-frame'}
        onInsertTextVariable={options.onInsertTextVariable ?? vi.fn()}
        onEditMasterOptions={options.onEditMasterOptions ?? vi.fn()}
        onCreateMaster={options.onCreateMaster ?? vi.fn()}
        onDuplicateMaster={options.onDuplicateMaster ?? vi.fn()}
        onExitMasterEdit={options.onExitMasterEdit ?? vi.fn()}
      />
    </TooltipProvider>,
  );
};

describe('MasterRibbonGroup', () => {
  afterEach(() => {
    cleanup();
  });
  it('마스터 페이지 관리 버튼 클릭 시 각 콜백을 호출한다', () => {
    const onEditMasterOptions = vi.fn();
    const onCreateMaster = vi.fn();
    const onDuplicateMaster = vi.fn();
    const onExitMasterEdit = vi.fn();

    renderMasterRibbon({
      onEditMasterOptions,
      onCreateMaster,
      onDuplicateMaster,
      onExitMasterEdit,
    });

    fireEvent.click(screen.getByRole('button', { name: '마스터 옵션' }));
    fireEvent.click(screen.getByRole('button', { name: '새 마스터' }));
    fireEvent.click(screen.getByRole('button', { name: '마스터 복제' }));
    fireEvent.click(screen.getByRole('button', { name: '편집 종료' }));

    expect(onEditMasterOptions).toHaveBeenCalledTimes(1);
    expect(onCreateMaster).toHaveBeenCalledTimes(1);
    expect(onDuplicateMaster).toHaveBeenCalledTimes(1);
    expect(onExitMasterEdit).toHaveBeenCalledTimes(1);
  });

  it('선택된 프레임이 없으면 레이어·해제허용·기본흐름 버튼이 비활성화된다', () => {
    renderMasterRibbon({ selectedLayoutCount: 0 });

    expect((screen.getByRole('button', { name: '바탕' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: '전면' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: '해제 허용' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: '기본 텍스트' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: '기본 이미지' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('바탕/전면 및 해제 허용 버튼 클릭 시 onFrameStyleChange를 호출한다', () => {
    const onFrameStyleChange = vi.fn();
    renderMasterRibbon({
      frameStyle: { masterLayer: 'underlay', allowMasterOverride: true },
      onFrameStyleChange,
    });

    fireEvent.click(screen.getByRole('button', { name: '전면' }));
    expect(onFrameStyleChange).toHaveBeenCalledWith({ masterLayer: 'overlay' });

    fireEvent.click(screen.getByRole('button', { name: '바탕' }));
    expect(onFrameStyleChange).toHaveBeenCalledWith({ masterLayer: 'underlay' });

    fireEvent.click(screen.getByRole('button', { name: '해제 허용' }));
    expect(onFrameStyleChange).toHaveBeenCalledWith({ allowMasterOverride: false });
  });

  it('기본 흐름 지정 시 해제 허용 버튼이 비활성화되고 콘텐츠 타입에 맞는 버튼만 활성화된다', () => {
    const onFrameStyleChange = vi.fn();
    renderMasterRibbon({
      selectedFrameContentType: 'text-frame',
      frameStyle: { primaryFlow: 'text' },
      onFrameStyleChange,
    });

    expect((screen.getByRole('button', { name: '해제 허용' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: '기본 텍스트' }) as HTMLButtonElement).disabled).toBe(false);
    expect((screen.getByRole('button', { name: '기본 이미지' }) as HTMLButtonElement).disabled).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: '기본 텍스트' }));
    expect(onFrameStyleChange).toHaveBeenCalledWith({ primaryFlow: undefined });
  });

  it('동적 변수 버튼 클릭 시 해당 변수 종류로 onInsertTextVariable을 호출한다', () => {
    const onInsertTextVariable = vi.fn();
    renderMasterRibbon({ onInsertTextVariable });

    fireEvent.click(screen.getByRole('button', { name: '쪽번호' }));
    fireEvent.click(screen.getByRole('button', { name: '전체 쪽수' }));
    fireEvent.click(screen.getByRole('button', { name: '섹션명' }));

    expect(onInsertTextVariable).toHaveBeenNthCalledWith(1, 'pageNumber');
    expect(onInsertTextVariable).toHaveBeenNthCalledWith(2, 'pageCount');
    expect(onInsertTextVariable).toHaveBeenNthCalledWith(3, 'sectionName');
  });
});
