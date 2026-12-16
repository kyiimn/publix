import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as React from 'react';
import { RIGHT_INDENT_TAB_CHAR } from 'layout-element';
import type { DocumentData } from 'layout-element/react';
import {
  DEFAULT_DISABLED_BOOK_DOCUMENTS_REASON,
  TocStyleForm,
  type TocStyleDraft,
  defaultTocStyleDraft,
} from './toc-style-form';

const paraDoc = (): DocumentData => ({
  width: 100,
  height: 100,
  columns: 1,
  gap: 0,
  paragraphStyle: {},
  textStyle: {},
  styles: [
    { name: 'H1', type: 'paragraph' },
    { name: 'H2', type: 'paragraph' },
    { name: 'Emph', type: 'character' },
  ],
  pages: [],
});

const Harness: React.FC<{ pageData?: DocumentData; onDraft: (d: TocStyleDraft) => void }> = ({
  pageData,
  onDraft,
}) => {
  const [draft, setDraft] = React.useState<TocStyleDraft>(defaultTocStyleDraft());
  return (
    <TocStyleForm
      value={draft}
      onChange={(next) => {
        setDraft(next);
        onDraft(next);
      }}
      pageData={pageData}
      showName
    />
  );
};

const addStyle = (name: string): void => {
  fireEvent.click(screen.getByText(name));
  fireEvent.click(screen.getByRole('button', { name: '추가 >>' }));
};

afterEach(() => {
  cleanup();
});

describe('TocStyleForm', () => {
  it('assigns level = previous included level + 1 (first entry = 1)', () => {
    const onDraft = vi.fn();
    render(<Harness pageData={paraDoc()} onDraft={onDraft} />);

    addStyle('H1');
    expect((screen.getByRole('button', { name: '추가 >>' }) as HTMLButtonElement).disabled).toBe(true);
    addStyle('H2');

    const last = onDraft.mock.calls.at(-1)?.[0] as TocStyleDraft | undefined;
    expect(last?.entries.map((e) => e.level)).toEqual([1, 2]);
  });

  it('selects [Same Style] and records entryStyle as sameAsSource', () => {
    const onDraft = vi.fn();
    render(<Harness pageData={paraDoc()} onDraft={onDraft} />);
    addStyle('H1');

    fireEvent.click(screen.getByText('옵션 더 보기'));
    const entryStyleTrigger = screen.getByRole('combobox', { name: '항목 문단 스타일' });
    fireEvent.click(entryStyleTrigger);
    const entryStyleOption = screen.getByRole('option', { name: '[같은 스타일]' });
    fireEvent.pointerDown(entryStyleOption);
    fireEvent.click(entryStyleOption);

    const last = onDraft.mock.calls.at(-1)?.[0] as TocStyleDraft | undefined;
    expect(last?.entries[0]?.entryStyle).toEqual({ type: 'sameAsSource' });
  });

  it('selects ^y special character and records RIGHT_INDENT_TAB_CHAR', () => {
    const onDraft = vi.fn();
    render(<Harness pageData={paraDoc()} onDraft={onDraft} />);
    addStyle('H1');

    fireEvent.click(screen.getByText('옵션 더 보기'));
    const specialCharTrigger = screen.getByRole('combobox', { name: '특수문자' });
    fireEvent.click(specialCharTrigger);
    const specialCharOption = screen.getByRole('option', { name: '우측 들여쓰기 탭 (^y)' });
    fireEvent.pointerDown(specialCharOption);
    fireEvent.click(specialCharOption);

    const last = onDraft.mock.calls.at(-1)?.[0] as TocStyleDraft | undefined;
    expect(last?.entries[0]?.betweenEntryAndNumber).toBe(RIGHT_INDENT_TAB_CHAR);
  });

  it('disables the Include Book Documents checkbox and shows default disabled reason', () => {
    render(<Harness pageData={paraDoc()} onDraft={vi.fn()} />);
    const checkbox = screen.getByRole('checkbox', { name: '북 문서 포함' });
    expect(checkbox.getAttribute('data-disabled')).not.toBeNull();
    expect(screen.getByTitle(DEFAULT_DISABLED_BOOK_DOCUMENTS_REASON)).toBeDefined();
  });

  it('shows the entry options when expanded even without an included style, and enables them once a style is included', () => {
    render(<Harness pageData={paraDoc()} onDraft={vi.fn()} />);
    fireEvent.click(screen.getByText('옵션 더 보기'));

    const isDisabled = (el: HTMLElement): boolean =>
      el.getAttribute('aria-disabled') === 'true' || (el as HTMLButtonElement).disabled === true;
    const optionControls = (): [HTMLElement, HTMLElement, HTMLElement, HTMLElement] => [
      screen.getByRole('combobox', { name: '항목 문단 스타일' }),
      screen.getByRole('combobox', { name: '페이지 번호' }),
      screen.getByLabelText('수준'),
      screen.getByRole('checkbox', { name: '가나다순 정렬' }),
    ];
    expect(optionControls().every(isDisabled)).toBe(true);

    addStyle('H1');
    expect(optionControls().some(isDisabled)).toBe(false);
  });
});
