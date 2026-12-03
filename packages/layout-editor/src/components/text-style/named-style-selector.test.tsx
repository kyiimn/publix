// @vitest-environment jsdom
import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { buildStyleComboModel, NamedStyleSelector } from './named-style-selector';

afterEach(() => {
  cleanup();
});

const options = [
  { value: 'Body', label: 'Body' },
  { value: 'Heading', label: 'Heading' },
];

describe('NamedStyleSelector & buildStyleComboModel', () => {
  it('오버라이드 시 +를 붙이고 dangling 참조 시 경고를 표시한다', () => {
    const matched = buildStyleComboModel(options, 'body', false, true);
    expect(matched.value).toBe('Body');
    expect(matched.isDangling).toBe(false);
    expect(matched.displayOptions[0]?.label).toBe('Body+');

    const dangling = buildStyleComboModel(options, 'MissingStyle', false, false);
    expect(dangling.isDangling).toBe(true);
    expect(dangling.displayOptions.some((o) => o.label.includes('찾을 수 없음'))).toBe(true);
  });

  it('SelectValue에 raw value가 아닌 라벨(+)을 렌더링한다', () => {
    render(
      <NamedStyleSelector
        options={options}
        styleName="Body"
        override={true}
        onStyleNameChange={vi.fn()}
        testIdPrefix="test-style"
      />,
    );
    expect(screen.getByText('Body+')).toBeTruthy();
  });

  it('혼합 상태에서는 혼합 라벨을 표시한다', () => {
    render(
      <NamedStyleSelector
        options={options}
        styleName={null}
        mixed={true}
        onStyleNameChange={vi.fn()}
      />,
    );
    expect(screen.getByText('혼합')).toBeTruthy();
  });

  it('액션 메뉴가 활성 조건에 따라 동작한다', () => {
    const onClear = vi.fn();
    const onRedefine = vi.fn();
    render(
      <NamedStyleSelector
        options={options}
        styleName="Body"
        override={true}
        onStyleNameChange={vi.fn()}
        showActionsMenu
        onClearOverrides={onClear}
        onRedefineStyle={onRedefine}
        testIdPrefix="para"
      />,
    );
    fireEvent.click(screen.getByTestId('para-actions-trigger'));
    const clearItem = screen.getByTestId('clear-paragraph-overrides-item');
    fireEvent.click(clearItem);
    expect(onClear).toHaveBeenCalledTimes(1);
  });
});
