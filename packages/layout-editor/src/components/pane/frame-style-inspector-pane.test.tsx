// @vitest-environment jsdom
import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { PanelsStateProvider } from '../panel/panels-state-context';
import { FrameStyleInspectorPane } from './frame-style-inspector-pane';

afterEach(cleanup);

describe('FrameStyleInspectorPane', () => {
  it('shows empty state message when no frame is selected', () => {
    render(
      <PanelsStateProvider panelStates={{}} onPanelStateChange={vi.fn()}>
        <FrameStyleInspectorPane
          frameStyle={undefined}
          onFrameStyleChange={vi.fn()}
          contentType={null}
          editorRole="layout"
          frameCount={0}
        />
      </PanelsStateProvider>,
    );
    expect(screen.getByText(/프레임을 선택하면/)).toBeTruthy();
  });

  it('renders rect accordions and calls onFrameStyleChange immediately on edit', () => {
    const onChange = vi.fn();
    render(
      <PanelsStateProvider panelStates={{}} onPanelStateChange={vi.fn()}>
        <FrameStyleInspectorPane
          frameStyle={{ shape: 'rect', paddingTop: 2, paddingRight: 2, paddingBottom: 2, paddingLeft: 2 }}
          onFrameStyleChange={onChange}
          contentType="text-frame"
          editorRole="layout"
          frameCount={1}
        />
      </PanelsStateProvider>,
    );
    expect(screen.getByText('사각형 프레임')).toBeTruthy();
    expect(screen.getByText('테두리·모양')).toBeTruthy();
    expect(screen.getByText('안쪽 여백')).toBeTruthy();

    const paddingInput = screen.getByLabelText('전체 여백') as HTMLInputElement;
    fireEvent.change(paddingInput, { target: { value: '4' } });
    fireEvent.blur(paddingInput);
    expect(onChange).toHaveBeenCalledWith({
      paddingTop: 4,
      paddingRight: 4,
      paddingBottom: 4,
      paddingLeft: 4,
    });
  });

  it('switches to line controls and hides padding accordion when shape is line', () => {
    render(
      <PanelsStateProvider panelStates={{}} onPanelStateChange={vi.fn()}>
        <FrameStyleInspectorPane
          frameStyle={{ shape: 'line' }}
          onFrameStyleChange={vi.fn()}
          contentType={null}
          editorRole="layout"
          frameCount={1}
        />
      </PanelsStateProvider>,
    );
    expect(screen.getByText('직선')).toBeTruthy();
    expect(screen.getByText('선·화살표')).toBeTruthy();
    expect(screen.queryByText('안쪽 여백')).toBeNull();
  });

  it('shows lockup warning and disables controls when lockupSelected is true', () => {
    render(
      <PanelsStateProvider panelStates={{}} onPanelStateChange={vi.fn()}>
        <FrameStyleInspectorPane
          frameStyle={{ shape: 'rect', paddingTop: 2, paddingRight: 2, paddingBottom: 2, paddingLeft: 2 }}
          onFrameStyleChange={vi.fn()}
          contentType="text-frame"
          editorRole="layout"
          frameCount={1}
          lockupSelected={true}
        />
      </PanelsStateProvider>,
    );
    expect(screen.getByText(/묶음 구성 요소는 개별 프레임 속성을 편집할 수 없습니다/)).toBeTruthy();
    expect((screen.getByLabelText('전체 여백') as HTMLInputElement).disabled).toBe(true);
    expect(screen.getByLabelText('빠른 모양: 타원').hasAttribute('disabled')).toBe(true);
  });

  it('calls onFrameDimensionChange immediately and persists accordion state', () => {
    const onDimensionChange = vi.fn();
    const onPanelStateChange = vi.fn();
    const onStyleChange = vi.fn();
    render(
      <PanelsStateProvider panelStates={{}} onPanelStateChange={onPanelStateChange}>
        <FrameStyleInspectorPane
          frameStyle={{ shape: 'rect', position: 'absolute' }}
          onFrameStyleChange={onStyleChange}
          frameDimensions={{
            position: 'absolute',
            x: 10,
            y: 20,
            w: 100,
            h: 50,
            pt: 0,
            pr: 0,
            pb: 0,
            pl: 0,
            mixedPosition: false,
          }}
          onFrameDimensionChange={onDimensionChange}
          contentType="text-frame"
          editorRole="layout"
          frameCount={1}
        />
      </PanelsStateProvider>,
    );

    const xInput = screen.getByLabelText('X') as HTMLInputElement;
    fireEvent.change(xInput, { target: { value: '25' } });
    fireEvent.blur(xInput);
    expect(onDimensionChange).toHaveBeenCalledWith('x', 25);

    fireEvent.click(screen.getByLabelText('빠른 모양: 타원'));
    expect(onStyleChange).toHaveBeenCalledWith({ shape: 'ellipse' });

    fireEvent.click(screen.getByText('속성·레이어'));
    expect(onPanelStateChange).toHaveBeenCalledWith(
      'frame-props',
      expect.objectContaining({ metaOpen: true }),
    );
  });

  it('does not duplicate position toggle inside transform accordion when header already shows it', () => {
    render(
      <PanelsStateProvider panelStates={{}} onPanelStateChange={vi.fn()}>
        <FrameStyleInspectorPane
          frameStyle={{ shape: 'rect', position: 'static' }}
          onFrameStyleChange={vi.fn()}
          contentType="text-frame"
          editorRole="layout"
          frameCount={1}
        />
      </PanelsStateProvider>,
    );
    expect(screen.getAllByText('정적')).toHaveLength(1);
    expect(screen.getAllByText('절대')).toHaveLength(1);
    expect(screen.queryByText('위치 기준')).toBeNull();
  });
});
