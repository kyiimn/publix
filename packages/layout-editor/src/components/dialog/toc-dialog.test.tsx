import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DocumentData, EditManager, TocStyleDefinition } from 'layout-element/react';
import { EditManagerProvider } from '../../contexts';
import { TocDialog } from './toc-dialog';

const makeStyle = (id: string, name: string, title: string): TocStyleDefinition => ({
  id,
  name,
  title,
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
  styles: [
    { name: 'H1', type: 'paragraph' },
    { name: 'H2', type: 'paragraph' },
  ],
  tocStyles,
  pages: [],
});

afterEach(() => {
  cleanup();
});

describe('TocDialog', () => {
  it('loads the selected style draft when switching styles', () => {
    const doc = makeDoc([
      makeStyle('s-1', '기본 목차', '목차 1'),
      makeStyle('s-2', '세부 목차', '목차 2'),
    ]);
    render(
      <EditManagerProvider editManager={null}>
        <TocDialog open onOpenChange={vi.fn()} pageData={doc} />
      </EditManagerProvider>,
    );

    const titleInput = screen.getByLabelText('제목') as HTMLInputElement;
    expect(titleInput.value).toBe('목차 1');

    const styleTrigger = screen.getByRole('combobox', { name: '목차 스타일' });
    fireEvent.click(styleTrigger);
    const secondOption = screen.getByRole('option', { name: '세부 목차' });
    fireEvent.pointerDown(secondOption);
    fireEvent.click(secondOption);

    expect((screen.getByLabelText('제목') as HTMLInputElement).value).toBe('목차 2');
  });

  it('preserves unsaved draft edits when tocStyles array is rebuilt with the same selectedStyleId', () => {
    const style1 = makeStyle('s-1', '기본 목차', '초기 제목');
    const onOpenChange = vi.fn();
    const { rerender } = render(
      <EditManagerProvider editManager={null}>
        <TocDialog open onOpenChange={onOpenChange} pageData={makeDoc([style1])} />
      </EditManagerProvider>,
    );

    const titleInput = screen.getByLabelText('제목') as HTMLInputElement;
    fireEvent.change(titleInput, { target: { value: '수정된 제목' } });
    expect(titleInput.value).toBe('수정된 제목');

    // Rebuild pageData / tocStyles with a fresh object for the same id
    rerender(
      <EditManagerProvider editManager={null}>
        <TocDialog
          open
          onOpenChange={onOpenChange}
          pageData={makeDoc([makeStyle('s-1', '기본 목차', '초기 제목')])}
        />
      </EditManagerProvider>,
    );

    expect((screen.getByLabelText('제목') as HTMLInputElement).value).toBe('수정된 제목');
  });

  it('calls saveTocStyleAndGenerateToc on confirm and closes cleanly for place-gun pending', () => {
    const saveTocStyleAndGenerateToc = vi.fn<EditManager['saveTocStyleAndGenerateToc']>(() => null);
    const editManager = {
      focusedTextFrame: undefined,
      saveTocStyleAndGenerateToc,
    } as unknown as EditManager;
    const onOpenChange = vi.fn();
    const doc = makeDoc([makeStyle('s-1', '기본 목차', '목차')]);

    render(
      <EditManagerProvider editManager={editManager}>
        <TocDialog open onOpenChange={onOpenChange} pageData={doc} />
      </EditManagerProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: '확인' }));

    expect(saveTocStyleAndGenerateToc).toHaveBeenCalledTimes(1);
    const firstCall = saveTocStyleAndGenerateToc.mock.calls[0];
    expect(firstCall).toBeDefined();
    if (!firstCall) return;
    const [savedStyle, targetFrameId, options] = firstCall;
    expect(savedStyle).toMatchObject({ id: 's-1', name: '기본 목차', title: '목차' });
    expect(targetFrameId).toBeUndefined();
    expect(options).toEqual({ placement: 'place-gun' });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('supports inline first-time style creation when no styles exist', () => {
    const saveTocStyleAndGenerateToc = vi.fn<EditManager['saveTocStyleAndGenerateToc']>(() => null);
    const editManager = {
      focusedTextFrame: undefined,
      saveTocStyleAndGenerateToc,
    } as unknown as EditManager;
    const onOpenChange = vi.fn();
    const doc = makeDoc([]);

    render(
      <EditManagerProvider editManager={editManager}>
        <TocDialog open onOpenChange={onOpenChange} pageData={doc} />
      </EditManagerProvider>,
    );

    expect(screen.getByLabelText('목차 스타일 이름')).toBeDefined();
    const confirmButton = screen.getByRole('button', { name: '확인' }) as HTMLButtonElement;
    expect(confirmButton.disabled).toBe(true);

    fireEvent.click(screen.getByText('H1'));
    fireEvent.click(screen.getByRole('button', { name: '추가 >>' }));

    expect(confirmButton.disabled).toBe(false);
    fireEvent.click(confirmButton);

    expect(saveTocStyleAndGenerateToc).toHaveBeenCalledTimes(1);
    const firstCall = saveTocStyleAndGenerateToc.mock.calls[0];
    expect(firstCall).toBeDefined();
    if (!firstCall) return;
    const [savedStyle] = firstCall;
    expect(savedStyle).toMatchObject({
      name: '새 목차 스타일',
      entries: [{ sourceStyleName: 'H1', level: 1 }],
    });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('refreshes draft when returning from 스타일 관리… after editing the selected style', () => {
    const saveTocStyleAndGenerateToc = vi.fn<EditManager['saveTocStyleAndGenerateToc']>(() => null);
    const editManager = {
      focusedTextFrame: undefined,
      saveTocStyleAndGenerateToc,
    } as unknown as EditManager;
    const initialDoc = makeDoc([makeStyle('s-1', '기본 목차', '목차')]);

    const { rerender } = render(
      <EditManagerProvider editManager={editManager}>
        <TocDialog open onOpenChange={vi.fn()} pageData={initialDoc} />
      </EditManagerProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: '스타일 관리…' }));
    const updatedDoc = makeDoc([makeStyle('s-1', '기본 목차', '차례 (수정됨)')]);
    rerender(
      <EditManagerProvider editManager={editManager}>
        <TocDialog open onOpenChange={vi.fn()} pageData={updatedDoc} />
      </EditManagerProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: '닫기' }));
    expect((screen.getByLabelText('제목') as HTMLInputElement).value).toBe('차례 (수정됨)');
  });
});
