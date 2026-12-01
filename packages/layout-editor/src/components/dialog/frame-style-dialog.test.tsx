import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { UnitProvider } from '../../contexts/unit-context';
import { FrameStyleDialog, toBulkRadius, setCornerRadius } from './frame-style-dialog';
import type { PartialFrameStyle } from './frame-style-dialog';

afterEach(cleanup);

const renderDialog = (frameStyle: PartialFrameStyle | undefined): void => {
  render(
    <UnitProvider companyUid="test-company">
      <FrameStyleDialog
        frameStyle={frameStyle}
        onFrameStyleChange={vi.fn()}
        contentType={null}
        editorRole={undefined}
        frameCount={1}
        open={true}
        onOpenChange={vi.fn()}
        selectionKey="key-1"
      />
    </UnitProvider>,
  );
};

describe('FrameStyleDialog — 모서리 둥글기', () => {
  it('스칼라 반경은 일괄 모드로 시작한다', () => {
    renderDialog({ borderRadius: 5 });
    expect(screen.getByTitle('모서리별 편집')).toBeTruthy();
  });

  it('일괄 모드에서 개별 모드로 토글하면 4모서리 입력이 노출된다', () => {
    renderDialog({ borderRadius: 5 });
    fireEvent.click(screen.getByTitle('모서리별 편집'));
    expect(screen.getByTitle('일괄 편집')).toBeTruthy();
    expect(screen.getByText('좌상')).toBeTruthy();
    expect(screen.getByText('우상')).toBeTruthy();
    expect(screen.getByText('좌하')).toBeTruthy();
    expect(screen.getByText('우하')).toBeTruthy();
  });

  it('개별 모드에서 일괄 모드로 다시 토글하면 단일 입력으로 전환된다', () => {
    renderDialog({ borderRadius: 5 });
    fireEvent.click(screen.getByTitle('모서리별 편집'));
    fireEvent.click(screen.getByTitle('일괄 편집'));
    expect(screen.getByTitle('모서리별 편집')).toBeTruthy();
    expect(screen.queryByText('좌상')).toBeNull();
  });

  it('스칼라 반경에서 한 모서리만 바꾸면 나머지 모서리가 유지된 패치를 전달한다', () => {
    const onFrameStyleChange = vi.fn();
    render(
      <UnitProvider companyUid="test-company">
        <FrameStyleDialog
          frameStyle={{ borderRadius: 5 }}
          onFrameStyleChange={onFrameStyleChange}
          contentType={null}
          editorRole={undefined}
          frameCount={1}
          open={true}
          onOpenChange={vi.fn()}
          selectionKey="key-1"
        />
      </UnitProvider>,
    );
    fireEvent.click(screen.getByTitle('모서리별 편집'));
    const tlInput = document.getElementById('corner-radius-tl') as HTMLInputElement;
    fireEvent.change(tlInput, { target: { value: '3' } });
    fireEvent.blur(tlInput);
    fireEvent.click(screen.getByRole('button', { name: '확인' }));
    expect(onFrameStyleChange).toHaveBeenCalledWith(
      expect.objectContaining({ borderRadius: { tl: 3, tr: 5, br: 5, bl: 5 } }),
    );
  });
});

describe('FrameStyleDialog — 모양(shape)', () => {
  const renderWithShape = (
    frameStyle: PartialFrameStyle,
    onFrameStyleChange: ReturnType<typeof vi.fn>,
  ): void => {
    render(
      <UnitProvider companyUid="test-company">
        <FrameStyleDialog
          frameStyle={frameStyle}
          onFrameStyleChange={onFrameStyleChange}
          contentType={null}
          editorRole={undefined}
          frameCount={1}
          open={true}
          onOpenChange={vi.fn()}
          selectionKey="key-1"
        />
      </UnitProvider>,
    );
  };

  it('타원 선택 시 모서리 반경 편집 토글이 비활성화된다', () => {
    renderDialog({ shape: 'ellipse', borderRadius: 5 });
    expect(screen.getByTitle('모서리별 편집').hasAttribute('disabled')).toBe(true);
  });

  it('모양 셀렉트에서 타원을 선택하면 shape: ellipse 패치를 방출한다', async () => {
    const onFrameStyleChange = vi.fn();
    renderWithShape({}, onFrameStyleChange);
    await userEvent.click(screen.getByLabelText('모양'));
    await userEvent.click(await screen.findByRole('option', { name: '타원' }));
    await userEvent.click(screen.getByRole('button', { name: '확인' }));
    expect(onFrameStyleChange).toHaveBeenCalledWith(
      expect.objectContaining({ shape: 'ellipse' }),
    );
  });

  it('모양 셀렉트에서 사각형을 재선택하면 shape: rect 센티널을 방출한다', async () => {
    const onFrameStyleChange = vi.fn();
    renderWithShape({ shape: 'ellipse' }, onFrameStyleChange);
    await userEvent.click(screen.getByLabelText('모양'));
    await userEvent.click(await screen.findByRole('option', { name: '사각형' }));
    await userEvent.click(screen.getByRole('button', { name: '확인' }));
    expect(onFrameStyleChange).toHaveBeenCalledWith(
      expect.objectContaining({ shape: 'rect' }),
    );
  });
});

describe('toBulkRadius', () => {
  it('returns a scalar for a uniform radius (scalar or equal corners)', () => {
    expect(toBulkRadius(5)).toBe(5);
    expect(toBulkRadius({ tl: 5, tr: 5, br: 5, bl: 5 })).toBe(5);
  });

  it('returns null for partial corners (not uniform)', () => {
    expect(toBulkRadius({ tl: 5 })).toBeNull();
    expect(toBulkRadius({ tl: 5, tr: 0, br: 0, bl: 0 })).toBeNull();
    expect(toBulkRadius({ tl: 5, tr: 3 })).toBeNull();
  });

  it('returns null for no radius', () => {
    expect(toBulkRadius(undefined)).toBeNull();
    expect(toBulkRadius(0)).toBeNull();
  });
});

describe('setCornerRadius', () => {
  it('스칼라 반경에서 한 모서리를 바꿔도 나머지 모서리는 유지된다', () => {
    expect(setCornerRadius(5, 'tl', 3)).toEqual({ tl: 3, tr: 5, br: 5, bl: 5 });
  });

  it('객체 반경에서 한 모서리를 바꾸면 나머지 모서리는 유지된다', () => {
    expect(setCornerRadius({ tl: 5, tr: 5, br: 5, bl: 5 }, 'br', 1)).toEqual({
      tl: 5, tr: 5, br: 1, bl: 5,
    });
  });

  it('부분 객체의 미지정 모서리는 0으로 채운다', () => {
    expect(setCornerRadius({ tl: 5 }, 'tr', 3)).toEqual({ tl: 5, tr: 3, br: 0, bl: 0 });
  });
});
