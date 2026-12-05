import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { ColorRegistry, FontLoader, MOUNT_CHANGE_EVENT, type DocumentData } from 'layout-element';
import type { DocumentTextMatch } from 'layout-element/react';
import { FindReplaceDialog } from './find-replace-dialog';
import { useFindReplace, type UseFindReplaceResult } from '../../hooks/use-find-replace';
import type { FindReplaceSessionDeps } from '../../lib/find-replace-session';
import { LayoutEditor } from '../layout-editor';
import { DTP_PROFILE, NEWSPAPER_PROFILE } from '../features/features';
import { EditorResourceRegistry } from '../../lib/editor-resources';
import { UnitProvider } from '../../contexts/unit-context';

const mocks = vi.hoisted(() => ({
  runFindText: vi.fn(),
  replaceMatch: vi.fn(),
  replaceAllMatches: vi.fn(),
  applyHighlights: vi.fn(),
  clearHighlights: vi.fn(),
}));

vi.mock('../../lib/find-replace-session', () => ({
  runFindText: mocks.runFindText,
  replaceMatch: mocks.replaceMatch,
  replaceAllMatches: mocks.replaceAllMatches,
  applyHighlights: mocks.applyHighlights,
  clearHighlights: mocks.clearHighlights,
}));

const match = (overrides: Partial<DocumentTextMatch> = {}): DocumentTextMatch => ({
  pageId: 'page-1',
  frameId: 'frame-1',
  start: 0,
  end: 2,
  text: 'aa',
  ...overrides,
});

const makeResult = (overrides: Partial<UseFindReplaceResult> = {}): UseFindReplaceResult => ({
  open: true,
  openFindReplace: vi.fn(),
  close: vi.fn(),
  query: '',
  replacement: '',
  matchCase: false,
  wholeWord: false,
  setQuery: vi.fn(),
  setReplacement: vi.fn(),
  setMatchCase: vi.fn(),
  setWholeWord: vi.fn(),
  matches: [],
  activeIndex: -1,
  status: '',
  total: 0,
  replacedCount: 0,
  findNext: vi.fn(),
  findPrev: vi.fn(),
  replaceCurrent: vi.fn(),
  replaceAll: vi.fn(),
  ...overrides,
});

const renderDialog = (
  result: UseFindReplaceResult,
  onOpenChange: (open: boolean) => void = vi.fn(),
): ReturnType<typeof render> =>
  render(<FindReplaceDialog open onOpenChange={onOpenChange} result={result} />);

const makeDeps = (): FindReplaceSessionDeps & { mountTarget: EventTarget } => ({
  docElement: {} as FindReplaceSessionDeps['docElement'],
  manager: {} as FindReplaceSessionDeps['manager'],
  syncPageData: vi.fn(),
  pushSnapshot: vi.fn(),
  navigateToFrame: vi.fn(),
  ensureMounted: vi.fn(),
  mountTarget: new EventTarget(),
});

const HookHarness = ({
  deps,
  enabled,
}: {
  deps: FindReplaceSessionDeps;
  enabled: boolean;
}): React.ReactElement => {
  const result = useFindReplace(deps, { enabled });
  return (
    <>
      <button type="button" onClick={result.openFindReplace}>
        open-find
      </button>
      <FindReplaceDialog
        open={result.open}
        onOpenChange={(nextOpen) => {
          if (nextOpen) result.openFindReplace();
          else result.close();
        }}
        result={result}
      />
    </>
  );
};

const makeDoc = (): DocumentData => ({
  width: 200,
  height: 300,
  columns: 2,
  gap: 5,
  paragraphStyle: {},
  textStyle: {},
  pages: [
    {
      id: 'p1',
      pageNumber: 1,
      width: 200,
      height: 300,
      columns: 2,
      gap: 5,
      paragraphStyle: {},
      textStyle: {},
      children: [],
    },
  ],
});

const stubResources = (): void => {
  const fl = FontLoader.getInstance();
  vi.spyOn(fl, 'ready', 'get').mockReturnValue(true);
  vi.spyOn(fl, 'init').mockResolvedValue([]);
  vi.spyOn(fl, 'getParsedFont').mockReturnValue(null);
  vi.spyOn(fl, 'getFontFamily').mockReturnValue('sans-serif');
  const cr = ColorRegistry.getInstance();
  vi.spyOn(cr, 'ready', 'get').mockReturnValue(true);
  vi.spyOn(cr, 'init').mockResolvedValue([]);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);

  globalThis.IntersectionObserver = class {
    readonly root = null;
    readonly rootMargin = '';
    readonly thresholds: ReadonlyArray<number> = [];
    observe = (): void => {};
    unobserve = (): void => {};
    disconnect = (): void => {};
    takeRecords = (): IntersectionObserverEntry[] => [];
  } as unknown as typeof IntersectionObserver;

  globalThis.ResizeObserver = class {
    observe = (): void => {};
    unobserve = (): void => {};
    disconnect = (): void => {};
  } as unknown as typeof ResizeObserver;

  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 400, 600));
  EditorResourceRegistry.register({
    loadFonts: async () => [],
    loadColors: async () => [],
    loadStylePresets: async () => [],
    loadUnitConfig: async () => undefined,
  });
};

beforeEach(() => {
  mocks.runFindText.mockReset().mockReturnValue([]);
  mocks.replaceMatch.mockReset().mockReturnValue({ replaced: false, nextMatches: [] });
  mocks.replaceAllMatches.mockReset().mockReturnValue({ replacedCount: 0, nextMatches: [] });
  mocks.applyHighlights.mockReset();
  mocks.clearHighlights.mockReset();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  EditorResourceRegistry.reset();
  document.body.innerHTML = '';
});

describe('FindReplaceDialog (presentational)', () => {
  it('renders two inputs, two checkboxes, four buttons and the status label', () => {
    renderDialog(makeResult());

    expect(screen.getAllByRole('textbox')).toHaveLength(2);
    expect(document.querySelectorAll('input[type="checkbox"]')).toHaveLength(2);
    for (const name of ['이전', '다음', '바꾸기', '모두 바꾸기']) {
      expect(screen.getByRole('button', { name })).toBeTruthy();
    }
    expect(screen.getByTestId('find-replace-status')).toBeTruthy();
  });

  it('binds inputs and option checkboxes to the injected result setters', () => {
    const result = makeResult({ query: 'abc' });
    renderDialog(result);

    fireEvent.change(screen.getByLabelText('찾기'), { target: { value: 'abcd' } });
    expect(result.setQuery).toHaveBeenCalledWith('abcd');

    fireEvent.change(screen.getByLabelText('바꾸기'), { target: { value: 'x' } });
    expect(result.setReplacement).toHaveBeenCalledWith('x');

    const checkboxes = document.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
    fireEvent.click(checkboxes[0]!);
    expect(result.setMatchCase).toHaveBeenCalledWith(true);

    fireEvent.click(checkboxes[1]!);
    expect(result.setWholeWord).toHaveBeenCalledWith(true);
  });

  it('maps Enter to findNext, Shift+Enter to findPrev, and buttons to their actions', () => {
    const result = makeResult();
    renderDialog(result);

    fireEvent.keyDown(screen.getByLabelText('찾기'), { key: 'Enter' });
    expect(result.findNext).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(screen.getByLabelText('찾기'), { key: 'Enter', shiftKey: true });
    expect(result.findPrev).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: '이전' }));
    expect(result.findPrev).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole('button', { name: '다음' }));
    expect(result.findNext).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole('button', { name: '바꾸기' }));
    expect(result.replaceCurrent).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: '모두 바꾸기' }));
    expect(result.replaceAll).toHaveBeenCalledTimes(1);
  });

  it('shows active/total, no-result and replaced-all status labels', () => {
    renderDialog(makeResult({ total: 3, activeIndex: 1 }));
    expect(screen.getByTestId('find-replace-status').textContent).toBe('2/3');
    cleanup();

    renderDialog(makeResult({ status: 'no-result', total: 0, activeIndex: -1 }));
    expect(screen.getByTestId('find-replace-status').textContent).toBe('일치 항목 없음');
    cleanup();

    renderDialog(makeResult({ status: 'replaced-all', replacedCount: 5, total: 2, activeIndex: 0 }));
    expect(screen.getByTestId('find-replace-status').textContent).toBe('5개 바꿈');
  });

  it('Escape requests close through onOpenChange(false)', () => {
    const onOpenChange = vi.fn();
    renderDialog(makeResult(), onOpenChange);

    fireEvent.keyDown(screen.getByLabelText('찾기'), { key: 'Escape' });
    expect(onOpenChange.mock.calls[0]?.[0]).toBe(false);
  });

  it('renders as non-modal without backdrop overlay so search highlights remain visible', () => {
    const onOpenChange = vi.fn();
    renderDialog(makeResult(), onOpenChange);

    // 백드롭 오버레이가 없어야 문서/하이라이트가 가려지지 않는다.
    expect(document.querySelector('[data-slot="dialog-overlay"]')).toBeNull();

    // 배경(document.body) 클릭으로도 다이얼로그가 닫히지 않아야 한다.
    fireEvent.pointerDown(document.body);
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it('can be dragged by title bar and stays clamped within viewport bounds', () => {
    const innerWidth = window.innerWidth;
    const innerHeight = window.innerHeight;
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1000 });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 });

    try {
      renderDialog(makeResult());
      const popup = document.querySelector<HTMLElement>('[data-slot="dialog-content"]')!;
      expect(popup.getAttribute('data-draggable')).toBe('true');

      // 중앙(300..700, 250..550) 400×300 다이얼로그 가정 → 좌상 한계 (-300, -250), 우하 한계 (+300, +250).
      vi.spyOn(popup, 'getBoundingClientRect').mockReturnValue(new DOMRect(300, 250, 400, 300));

      const title = screen.getByText('찾기/바꾸기');
      fireEvent.pointerDown(title, { button: 0, clientX: 500, clientY: 270 });
      fireEvent.pointerMove(window, { clientX: 540, clientY: 300 });
      fireEvent.pointerUp(window);

      expect(popup.style.left).toBe('calc(50% + 40px)');
      expect(popup.style.top).toBe('calc(50% + 30px)');

      // 우하단 뷰포트 밖으로 크게 드래그해도 화면 경계(maxDx=+300, maxDy=+250)에서 클램핑된다.
      fireEvent.pointerDown(title, { button: 0, clientX: 540, clientY: 300 });
      fireEvent.pointerMove(window, { clientX: 3000, clientY: 3000 });
      fireEvent.pointerUp(window);

      expect(popup.style.left).toBe('calc(50% + 340px)');
      expect(popup.style.top).toBe('calc(50% + 280px)');

      // 좌상단 뷰포트 밖으로 크게 드래그해도 최소 경계(-300, -250)를 넘지 않는다.
      fireEvent.pointerDown(title, { button: 0, clientX: 500, clientY: 270 });
      fireEvent.pointerMove(window, { clientX: -3000, clientY: -3000 });
      fireEvent.pointerUp(window);

      expect(popup.style.left).toBe('calc(50% + 40px)');
      expect(popup.style.top).toBe('calc(50% + 30px)');
    } finally {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: innerWidth });
      Object.defineProperty(window, 'innerHeight', { configurable: true, value: innerHeight });
    }
  });
});

describe('useFindReplace + FindReplaceDialog wiring', () => {
  it('live search: typing schedules the 250ms debounced runFindText + applyHighlights', () => {
    vi.useFakeTimers();
    mocks.runFindText.mockReturnValue([match({ pageId: 'p1', frameId: 'f1' })]);
    const deps = makeDeps();
    render(<HookHarness deps={deps} enabled />);

    fireEvent.click(screen.getByRole('button', { name: 'open-find' }));
    mocks.runFindText.mockClear();

    fireEvent.change(screen.getByLabelText('찾기'), { target: { value: 'a' } });
    expect(mocks.runFindText).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(250);
    });
    expect(mocks.runFindText).toHaveBeenCalledTimes(1);
    expect(mocks.runFindText).toHaveBeenCalledWith(deps, {
      query: 'a',
      matchCase: false,
      wholeWord: false,
    });
    expect(mocks.applyHighlights).toHaveBeenCalled();
    expect(screen.getByTestId('find-replace-status').textContent).toBe('1/1');
  });

  it('바꾸기 invokes replaceMatch and shows the re-searched result, not a stale offset', () => {
    vi.useFakeTimers();
    const replaced = match({ start: 0, end: 2, text: 'aa' });
    const remaining = match({ start: 2, end: 4, text: 'aa' });
    mocks.runFindText.mockReturnValue([replaced]);
    mocks.replaceMatch.mockReturnValue({ replaced: true, nextMatches: [remaining] });
    const deps = makeDeps();
    render(<HookHarness deps={deps} enabled />);

    fireEvent.click(screen.getByRole('button', { name: 'open-find' }));
    fireEvent.change(screen.getByLabelText('찾기'), { target: { value: 'aa' } });
    act(() => {
      vi.advanceTimersByTime(250);
    });
    fireEvent.change(screen.getByLabelText('바꾸기'), { target: { value: 'b' } });
    fireEvent.click(screen.getByRole('button', { name: '바꾸기' }));

    expect(mocks.replaceMatch).toHaveBeenCalledWith(deps, replaced, 'b', {
      query: 'aa',
      matchCase: false,
      wholeWord: false,
    });
    expect(screen.getByTestId('find-replace-status').textContent).toBe('1/1');
  });

  it('disables all actions and keeps the dialog closed when the feature is off', () => {
    vi.useFakeTimers();
    const deps = makeDeps();
    render(<HookHarness deps={deps} enabled={false} />);

    fireEvent.click(screen.getByRole('button', { name: 'open-find' }));
    act(() => {
      vi.advanceTimersByTime(500);
    });

    expect(screen.queryByLabelText('찾기')).toBeNull();
    expect(mocks.runFindText).not.toHaveBeenCalled();
    expect(mocks.clearHighlights).not.toHaveBeenCalled();
  });

  it('mountchange: MOUNT_CHANGE_EVENT 발생 시 applyHighlights가 재호출된다', () => {
    const ms = [match({ pageId: 'p1', frameId: 'f1' })];
    mocks.runFindText.mockReturnValue(ms);
    const deps = makeDeps();
    render(<HookHarness deps={deps} enabled />);

    fireEvent.click(screen.getByRole('button', { name: 'open-find' }));
    mocks.applyHighlights.mockClear();

    act(() => {
      deps.mountTarget.dispatchEvent(
        new CustomEvent(MOUNT_CHANGE_EVENT, { detail: { mountedIds: ['p1', 'p2'] } }),
      );
    });

    expect(mocks.applyHighlights).toHaveBeenCalledTimes(1);
    expect(mocks.applyHighlights).toHaveBeenCalledWith(deps, ms, 0);
  });
});

describe('LayoutEditor feature gating (NEWSPAPER vs DTP)', () => {
  const renderEditor = (features: typeof NEWSPAPER_PROFILE | typeof DTP_PROFILE): ReturnType<typeof render> =>
    render(
      <UnitProvider companyUid="test-company">
        <LayoutEditor initialPageData={makeDoc()} features={features} webMcpEnabled={false} />
      </UnitProvider>,
    );

  const waitForEditor = async (container: HTMLElement): Promise<void> => {
    await waitFor(() => {
      const el = container.querySelector('x-layout-document');
      expect(el).toBeTruthy();
    }, { timeout: 15000 });
  };

  it('DTP: Ctrl/Cmd+F opens the dialog (preventing browser find) and the ribbon entry exists', async () => {
    stubResources();
    const { container } = renderEditor(DTP_PROFILE);
    await waitForEditor(container);

    expect(screen.getByRole('button', { name: '찾기/바꾸기' })).toBeTruthy();

    const event = new KeyboardEvent('keydown', {
      key: 'f',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    const preventDefault = vi.spyOn(event, 'preventDefault');
    window.dispatchEvent(event);

    expect(preventDefault).toHaveBeenCalled();
    await waitFor(() => expect(screen.getByLabelText('찾기')).toBeTruthy());

    fireEvent.keyDown(screen.getByLabelText('찾기'), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByLabelText('찾기')).toBeNull());
  });

  it('NEWSPAPER: ribbon entry and dialog are absent and Ctrl/Cmd+F stays inert', async () => {
    stubResources();
    const { container } = renderEditor(NEWSPAPER_PROFILE);
    await waitForEditor(container);

    expect(screen.queryByRole('button', { name: '찾기/바꾸기' })).toBeNull();

    const event = new KeyboardEvent('keydown', {
      key: 'f',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    const preventDefault = vi.spyOn(event, 'preventDefault');
    window.dispatchEvent(event);

    expect(preventDefault).not.toHaveBeenCalled();
    expect(screen.queryByLabelText('찾기')).toBeNull();
  });
});
