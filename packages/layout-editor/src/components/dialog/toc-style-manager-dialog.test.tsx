import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DocumentData, EditManager, TocStyleDefinition } from 'layout-element/react';
import { EditManagerProvider } from '../../contexts';
import { TocStyleManagerDialog } from './toc-style-manager-dialog';

const makeStyle = (id: string, name: string): TocStyleDefinition => ({
  id,
  name,
  title: '목차',
  entries: [
    {
      sourceStyleName: 'H1',
      level: 1,
      pageNumberPosition: 'after',
      betweenEntryAndNumber: '\t',
      sortAlphabetically: false,
    },
  ],
  replaceExisting: true,
  createPdfBookmarks: true,
});

const makeDoc = (tocStyles: TocStyleDefinition[]): DocumentData => ({
  width: 100,
  height: 150,
  columns: 1,
  gap: 0,
  paragraphStyle: {},
  textStyle: {},
  styles: [{ name: 'H1', type: 'paragraph' }],
  tocStyles,
  pages: [],
});

afterEach(() => {
  cleanup();
});

describe('TocStyleManagerDialog', () => {
  it('renders the style list with listbox/option semantics', () => {
    const doc = makeDoc([makeStyle('s-1', '기본 목차'), makeStyle('s-2', '별첨 목차')]);
    render(
      <EditManagerProvider editManager={null}>
        <TocStyleManagerDialog open onOpenChange={vi.fn()} pageData={doc} />
      </EditManagerProvider>,
    );

    const options = screen.getAllByRole('option');
    expect(options).toHaveLength(2);
    expect(options[0]?.getAttribute('aria-selected')).toBe('true');
    expect(options[1]?.getAttribute('aria-selected')).toBe('false');
  });

  it('calls deleteTocStyle with the selected style id', () => {
    const deleteTocStyle = vi.fn(() => true);
    const editManager = { deleteTocStyle } as unknown as EditManager;
    const doc = makeDoc([makeStyle('s-1', '기본 목차'), makeStyle('s-2', '별첨 목차')]);

    render(
      <EditManagerProvider editManager={editManager}>
        <TocStyleManagerDialog open onOpenChange={vi.fn()} pageData={doc} />
      </EditManagerProvider>,
    );

    fireEvent.click(screen.getByRole('option', { name: '별첨 목차' }));
    fireEvent.click(screen.getByRole('button', { name: '삭제' }));

    expect(deleteTocStyle).toHaveBeenCalledWith('s-2');
  });

  it('passes initialStyle to TocStyleDialog when editing the selected style', () => {
    const doc = makeDoc([makeStyle('s-1', '기본 목차'), makeStyle('s-2', '별첨 목차')]);
    render(
      <EditManagerProvider editManager={null}>
        <TocStyleManagerDialog open onOpenChange={vi.fn()} pageData={doc} />
      </EditManagerProvider>,
    );

    fireEvent.click(screen.getByRole('option', { name: '별첨 목차' }));
    fireEvent.click(screen.getByRole('button', { name: '편집…' }));

    expect(screen.getByText('목차 스타일 편집')).toBeDefined();
    expect((screen.getByLabelText('목차 스타일 이름') as HTMLInputElement).value).toBe('별첨 목차');
  });
});
