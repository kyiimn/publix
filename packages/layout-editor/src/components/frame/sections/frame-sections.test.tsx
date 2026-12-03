// @vitest-environment jsdom
import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  FrameBorderSection,
  FrameFillOpacitySection,
  FrameLineSection,
  FrameMetaSection,
  FramePaddingSection,
  FrameTransformSection,
} from './index';

afterEach(cleanup);

describe('FramePaddingSection', () => {
  it('links all 4 sides when uniform and emits all 4 padding keys on change', () => {
    const onChange = vi.fn();
    render(
      <FramePaddingSection
        frameStyle={{ paddingTop: 2, paddingRight: 2, paddingBottom: 2, paddingLeft: 2 }}
        onFrameStyleChange={onChange}
      />,
    );
    const input = screen.getByLabelText('전체 여백') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '5' } });
    fireEvent.blur(input);
    expect(onChange).toHaveBeenCalledWith({
      paddingTop: 5,
      paddingRight: 5,
      paddingBottom: 5,
      paddingLeft: 5,
    });
  });

  it('switches to individual inputs when link button is clicked', () => {
    render(
      <FramePaddingSection
        frameStyle={{ paddingTop: 2, paddingRight: 2, paddingBottom: 2, paddingLeft: 2 }}
        onFrameStyleChange={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByTitle('여백 개별 편집'));
    expect(screen.getByLabelText('상')).toBeTruthy();
    expect(screen.getByLabelText('하')).toBeTruthy();
    expect(screen.getByLabelText('좌')).toBeTruthy();
    expect(screen.getByLabelText('우')).toBeTruthy();
  });

  it('auto-unlinks when external frameStyle changes from uniform to non-uniform', () => {
    const { rerender } = render(
      <FramePaddingSection
        frameStyle={{ paddingTop: 2, paddingRight: 2, paddingBottom: 2, paddingLeft: 2 }}
        onFrameStyleChange={vi.fn()}
      />,
    );
    expect(screen.getByLabelText('전체 여백')).toBeTruthy();

    rerender(
      <FramePaddingSection
        frameStyle={{ paddingTop: 4, paddingRight: 1, paddingBottom: 2, paddingLeft: 1 }}
        onFrameStyleChange={vi.fn()}
      />,
    );
    expect(screen.queryByLabelText('전체 여백')).toBeNull();
    expect((screen.getByLabelText('상') as HTMLInputElement).value).toBe('4');
  });
});

describe('FrameBorderSection', () => {
  it('disables corner radius toggle when shape is ellipse and emits shape: rect on re-select', async () => {
    const onChange = vi.fn();
    render(
      <FrameBorderSection
        frameStyle={{ shape: 'ellipse', borderRadius: 5 }}
        onFrameStyleChange={onChange}
        colorOptions={[]}
      />,
    );
    expect(screen.getByTitle('모서리별 편집').hasAttribute('disabled')).toBe(true);
    expect(screen.getByText('타원에서는 모서리 둥글기가 무시됩니다')).toBeTruthy();

    await userEvent.click(screen.getByLabelText('모양'));
    await userEvent.click(await screen.findByRole('option', { name: '사각형' }));
    expect(onChange).toHaveBeenCalledWith({ shape: 'rect' });
  });

  it('auto-unlinks border widths when switching from uniform to non-uniform and preserves unset shape', () => {
    const { rerender } = render(
      <FrameBorderSection
        frameStyle={{ borderTopWidth: 1, borderRightWidth: 1, borderBottomWidth: 1, borderLeftWidth: 1 }}
        onFrameStyleChange={vi.fn()}
        colorOptions={[]}
        allowUnset={true}
      />,
    );
    expect(screen.getByLabelText('두께')).toBeTruthy();
    expect(screen.getByLabelText('모양').textContent).toContain('선택안함');

    rerender(
      <FrameBorderSection
        frameStyle={{ borderTopWidth: 2, borderRightWidth: 0.5, borderBottomWidth: 1, borderLeftWidth: 0.5 }}
        onFrameStyleChange={vi.fn()}
        colorOptions={[]}
        allowUnset={true}
      />,
    );
    expect(screen.queryByLabelText('두께')).toBeNull();
    expect((screen.getByLabelText('상') as HTMLInputElement).value).toBe('2');
  });

  it('prefixes corner radius input ids in compact layout to avoid DOM id collisions', () => {
    render(
      <FrameBorderSection
        frameStyle={{ shape: 'rect', borderRadius: { tl: 2, tr: 4, br: 2, bl: 2 } }}
        onFrameStyleChange={vi.fn()}
        colorOptions={[]}
        layout="compact"
        idPrefix="inspector-border"
      />,
    );
    expect(document.getElementById('corner-radius-tl')).toBeNull();
    expect((document.getElementById('inspector-border-corner-radius-tl') as HTMLInputElement).value).toBe('2');
  });
});

describe('FrameLineSection', () => {
  it('shows unset/blank controls when allowUnset is true and line fields are undefined', () => {
    render(
      <FrameLineSection
        frameStyle={{ shape: 'line' }}
        onFrameStyleChange={vi.fn()}
        colorOptions={[]}
        allowUnset={true}
      />,
    );
    expect((screen.getByLabelText('굵기') as HTMLInputElement).value).toBe('');
    expect(screen.getByLabelText('선 색상').textContent).toContain('선택안함');
    expect(screen.getByLabelText('선 모양').textContent).toContain('선택안함');
    expect(screen.getByLabelText('선 끝 처리').textContent).toContain('선택안함');
    expect((screen.getByLabelText('배율') as HTMLInputElement).value).toBe('');
  });

  it('defaults line color to the first colorOption when lineStrokeColor is undefined and allowUnset is false', () => {
    render(
      <FrameLineSection
        frameStyle={{ shape: 'line' }}
        onFrameStyleChange={vi.fn()}
        colorOptions={[
          { name: '검정', cyan: 0, magenta: 0, yellow: 0, black: 100 },
          { name: '빨강', cyan: 0, magenta: 100, yellow: 100, black: 0 },
        ]}
        allowUnset={false}
      />,
    );
    expect(screen.getByLabelText('선 색상').textContent).toContain('검정');
  });
});

describe('FrameFillOpacitySection', () => {
  it('hides background color and background opacity when shape is line', () => {
    render(
      <FrameFillOpacitySection
        frameStyle={{ shape: 'line', opacity: 0.8 }}
        onFrameStyleChange={vi.fn()}
        colorOptions={[]}
      />,
    );
    expect(screen.queryByLabelText('배경색')).toBeNull();
    expect(screen.queryByLabelText('배경 투명도')).toBeNull();
    expect(screen.getByLabelText('전체 투명도')).toBeTruthy();
  });

  it('shows 혼합 when allowUnset is true and opacity values are undefined', () => {
    render(
      <FrameFillOpacitySection
        frameStyle={{ shape: 'rect' }}
        onFrameStyleChange={vi.fn()}
        colorOptions={[]}
        allowUnset={true}
      />,
    );
    expect(screen.getAllByText('혼합')).toHaveLength(2);
  });
});

describe('FrameTransformSection', () => {
  it('hides H dimension when shape is line', () => {
    render(
      <FrameTransformSection
        frameStyle={{ shape: 'line', position: 'absolute', rotation: 0 }}
        onFrameStyleChange={vi.fn()}
        frameDimensions={{
          position: 'absolute',
          x: 10,
          y: 20,
          w: 50,
          h: 0,
          pt: 0,
          pr: 0,
          pb: 0,
          pl: 0,
          mixedPosition: false,
        }}
        onFrameDimensionChange={vi.fn()}
      />,
    );
    expect(screen.getByLabelText('X')).toBeTruthy();
    expect(screen.getByLabelText('Y')).toBeTruthy();
    expect(screen.getByLabelText('W')).toBeTruthy();
    expect(screen.queryByLabelText('H')).toBeNull();
  });

  it('derives dimension units from frameStyle.position even before frameDimensions.position updates', () => {
    render(
      <FrameTransformSection
        frameStyle={{ shape: 'rect', position: 'absolute', rotation: 0 }}
        onFrameStyleChange={vi.fn()}
        frameDimensions={{
          position: 'static',
          x: 1,
          y: 2,
          w: 3,
          h: 4,
          pt: 0,
          pr: 0,
          pb: 0,
          pl: 0,
          mixedPosition: false,
        }}
        onFrameDimensionChange={vi.fn()}
      />,
    );
    expect(screen.getAllByText('mm').length).toBeGreaterThanOrEqual(4);
    expect(screen.queryByText('단')).toBeNull();
    expect(screen.queryByText('라인')).toBeNull();
  });

  it('disables dimension inputs and shows notice when mixedPosition is true', () => {
    render(
      <FrameTransformSection
        frameStyle={{ shape: 'rect', rotation: 0 }}
        onFrameStyleChange={vi.fn()}
        frameDimensions={{
          position: 'static',
          x: 0,
          y: 0,
          w: 1,
          h: 1,
          pt: 0,
          pr: 0,
          pb: 0,
          pl: 0,
          mixedPosition: true,
        }}
        onFrameDimensionChange={vi.fn()}
      />,
    );
    expect(screen.getByText(/위치 기준\(정적\/절대\)이 혼합되어/)).toBeTruthy();
    expect((screen.getByLabelText('X') as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByLabelText('Y') as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByLabelText('W') as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByLabelText('H') as HTMLInputElement).disabled).toBe(true);
  });
});

describe('FrameMetaSection', () => {
  it('shows priority only for template role and master fields only when isMasterEditing', () => {
    const { rerender } = render(
      <FrameMetaSection
        frameStyle={{ zIndex: 1 }}
        onFrameStyleChange={vi.fn()}
        contentType="text-frame"
        editorRole="layout"
        frameCount={1}
        isMasterEditing={false}
      />,
    );
    expect(screen.queryByLabelText('우선순위')).toBeNull();
    expect(screen.queryByLabelText('마스터 레이어')).toBeNull();

    rerender(
      <FrameMetaSection
        frameStyle={{ zIndex: 1 }}
        onFrameStyleChange={vi.fn()}
        contentType="text-frame"
        editorRole="template"
        frameCount={1}
        isMasterEditing={true}
      />,
    );
    expect(screen.getByLabelText('우선순위')).toBeTruthy();
    expect(screen.getByLabelText('마스터 레이어')).toBeTruthy();
  });

  it('automatically sets allowMasterOverride: true on primaryFlow select and locks override select', async () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <FrameMetaSection
        frameStyle={{ zIndex: 1 }}
        onFrameStyleChange={onChange}
        contentType="text-frame"
        editorRole="layout"
        frameCount={1}
        isMasterEditing={true}
      />,
    );

    await userEvent.click(screen.getByLabelText('기본 흐름'));
    await userEvent.click(await screen.findByRole('option', { name: '기본 텍스트' }));
    expect(onChange).toHaveBeenCalledWith({
      primaryFlow: 'text',
      allowMasterOverride: true,
    });

    rerender(
      <FrameMetaSection
        frameStyle={{ zIndex: 1, primaryFlow: 'text', allowMasterOverride: true }}
        onFrameStyleChange={onChange}
        contentType="text-frame"
        editorRole="layout"
        frameCount={1}
        isMasterEditing={true}
      />,
    );
    expect(screen.getByLabelText('해제 허용').textContent).toContain('허용 (기본 흐름 고정)');
    expect(screen.getByLabelText('해제 허용').hasAttribute('disabled')).toBe(true);
  });

  it('allows clearing role back to none even when frameCount is 1', async () => {
    const onChange = vi.fn();
    render(
      <FrameMetaSection
        frameStyle={{ role: 'title', zIndex: 1 }}
        onFrameStyleChange={onChange}
        contentType="text-frame"
        editorRole="layout"
        frameCount={1}
      />,
    );

    await userEvent.click(screen.getByLabelText('프레임 역할'));
    await userEvent.click(await screen.findByRole('option', { name: '없음' }));
    expect(onChange).toHaveBeenCalledWith({ role: 'none' });
  });

  it('hides role select when shape is line', () => {
    render(
      <FrameMetaSection
        frameStyle={{ shape: 'line', zIndex: 1 }}
        onFrameStyleChange={vi.fn()}
        contentType={null}
        editorRole="layout"
        frameCount={1}
      />,
    );
    expect(screen.queryByLabelText('프레임 역할')).toBeNull();
    expect(screen.getByLabelText('겹침순서')).toBeTruthy();
  });
});
