// @vitest-environment jsdom
import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { FrameStyleCategoryEditor } from './frame-style-category-editor';

afterEach(cleanup);

describe('FrameStyleCategoryEditor', () => {
  it('renders 5 rect categories and hides line category when shape is rect', () => {
    render(
      <FrameStyleCategoryEditor
        frameStyle={{ shape: 'rect' }}
        onFrameStyleChange={vi.fn()}
        colorOptions={[]}
        contentType="text-frame"
        editorRole="layout"
        frameCount={1}
      />,
    );
    expect(screen.getByTestId('frame-category-tab-transform')).toBeTruthy();
    expect(screen.getByTestId('frame-category-tab-padding')).toBeTruthy();
    expect(screen.getByTestId('frame-category-tab-border')).toBeTruthy();
    expect(screen.getByTestId('frame-category-tab-fill')).toBeTruthy();
    expect(screen.getByTestId('frame-category-tab-meta')).toBeTruthy();
    expect(screen.queryByTestId('frame-category-tab-line')).toBeNull();
  });

  it('renders line categories and hides padding/border when shape is line', () => {
    render(
      <FrameStyleCategoryEditor
        frameStyle={{ shape: 'line' }}
        onFrameStyleChange={vi.fn()}
        colorOptions={[]}
        contentType={null}
        editorRole="layout"
        frameCount={1}
      />,
    );
    expect(screen.getByTestId('frame-category-tab-transform')).toBeTruthy();
    expect(screen.getByTestId('frame-category-tab-line')).toBeTruthy();
    expect(screen.getByTestId('frame-category-tab-fill')).toBeTruthy();
    expect(screen.getByTestId('frame-category-tab-meta')).toBeTruthy();
    expect(screen.queryByTestId('frame-category-tab-padding')).toBeNull();
    expect(screen.queryByTestId('frame-category-tab-border')).toBeNull();
  });

  it('switches categories and triggers reset patch for active category', () => {
    const onChange = vi.fn();
    render(
      <FrameStyleCategoryEditor
        frameStyle={{ paddingTop: 4, paddingRight: 4, paddingBottom: 4, paddingLeft: 4 }}
        onFrameStyleChange={onChange}
        colorOptions={[]}
        contentType={null}
        editorRole="layout"
        frameCount={1}
      />,
    );
    fireEvent.click(screen.getByTestId('frame-category-tab-padding'));
    expect(screen.getByText('네 면 일괄 여백')).toBeTruthy();
    fireEvent.click(screen.getByTestId('frame-category-reset'));
    expect(onChange).toHaveBeenCalledWith({
      paddingTop: 0,
      paddingRight: 0,
      paddingBottom: 0,
      paddingLeft: 0,
    });
  });

  it('syncs activeCategory when initialCategory prop changes', () => {
    const { rerender } = render(
      <FrameStyleCategoryEditor
        frameStyle={{ shape: 'rect' }}
        onFrameStyleChange={vi.fn()}
        colorOptions={[]}
        contentType="text-frame"
        editorRole="layout"
        frameCount={1}
        initialCategory="border"
      />,
    );
    expect(screen.getByTestId('frame-category-tab-border').getAttribute('aria-current')).toBe('page');

    rerender(
      <FrameStyleCategoryEditor
        frameStyle={{ shape: 'line' }}
        onFrameStyleChange={vi.fn()}
        colorOptions={[]}
        contentType={null}
        editorRole="layout"
        frameCount={1}
        initialCategory="line"
      />,
    );
    expect(screen.getByTestId('frame-category-tab-line').getAttribute('aria-current')).toBe('page');
  });

  it('follows dialog harmony spec without bg-background or rounded-md/rounded-full', () => {
    const { container } = render(
      <FrameStyleCategoryEditor
        frameStyle={{ shape: 'rect', paddingTop: 2 }}
        onFrameStyleChange={vi.fn()}
        colorOptions={[]}
        contentType="text-frame"
        editorRole="layout"
        frameCount={1}
      />,
    );
    const editorEl = screen.getByTestId('frame-style-category-editor');
    expect(editorEl.className).not.toContain('bg-background');
    expect(editorEl.className).toContain('rounded-none');
    const tabBtn = screen.getByTestId('frame-category-tab-transform');
    expect(tabBtn.className).not.toContain('bg-background');
    expect(tabBtn.className).toContain('rounded-none');
    expect(container.querySelector('.rounded-md')).toBeNull();
    expect(container.querySelector('.rounded-full')).toBeNull();
  });
});
