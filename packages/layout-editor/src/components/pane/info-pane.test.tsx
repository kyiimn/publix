import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { DocumentData, EditManager, EditManagerEvent, EditManagerEventType, LayoutFrameElement } from 'layout-element/react';
import { ImageEngine, TextFrameEngine } from 'layout-element/react';
import { EditManagerProvider } from '../../contexts/edit-manager-context';
import { FeaturesProvider } from '../features/features-context';
import { resolveFeatures } from '../features/features';
import { BUILTIN_PANELS } from '../panel/panel-registry';
import { PanelsStateProvider } from '../panel/panels-state-context';
import type { GuideDragPreview } from '../ruler/use-guide-interaction';
import { EditorSidebar } from './editor-sidebar';
import { InfoPane, type InfoPaneProps } from './info-pane';

const BASE_PAGE = {
  id: 'p1', width: 210, height: 297, columns: 1, gap: 0, children: [],
  paddingTop: 10, paddingRight: 11, paddingBottom: 12, paddingLeft: 13,
  bleedTop: 3, bleedRight: 4, bleedBottom: 5, bleedLeft: 2,
};

const DOC = {
  width: 210, height: 297, columns: 1, gap: 0,
  pages: [BASE_PAGE],
} as unknown as DocumentData;

const GUIDE_VERTICAL: GuideDragPreview = {
  axis: 'x', pageId: 'p1', offsetMm: 42.5, pxPerMm: 2,
  bleedLeft: 2, bleedRight: 4, bleedTop: 3, bleedBottom: 5,
  clientX: 0, clientY: 0, pageRect: new DOMRect(0, 0, 420, 594),
};

const makeFrame = (patch: Record<string, unknown> = {}): LayoutFrameElement => {
  const frame = document.createElement('x-layout-frame') as LayoutFrameElement;
  Object.defineProperties(frame, Object.fromEntries(
    Object.entries({ position: 'absolute', width: 85, height: 49, absWidth: 85, absHeight: 49, shape: 'rect', rotation: 0, ...patch })
      .map(([key, value]) => [key, { value, configurable: true }]),
  ));
  return frame;
};

const makeTextEngine = (patch: {
  totalChars: number | (() => number);
  visibleChars: number;
  plainText?: string;
  contentFrom?: number;
  isThreadTail?: boolean;
  isThreadtextFrame?: boolean;
}): TextFrameEngine => {
  const engine = Object.create(TextFrameEngine.prototype) as TextFrameEngine;
  Object.defineProperties(engine, {
    totalChars: typeof patch.totalChars === 'function' ? { get: patch.totalChars } : { value: patch.totalChars },
    visibleChars: { value: patch.visibleChars },
    plainText: { value: patch.plainText ?? '' },
    contentFrom: { value: patch.contentFrom ?? 0 },
    isThreadTail: { value: patch.isThreadTail ?? true },
    isThreadtextFrame: { value: patch.isThreadtextFrame ?? false },
  });
  return engine;
};

const makeImageEngine = (patch: {
  url?: string;
  dpi?: number;
  originalWidth?: number;
  originalHeight?: number;
  absWidth?: number;
  absHeight?: number;
}): ImageEngine => {
  const engine = Object.create(ImageEngine.prototype) as ImageEngine;
  Object.defineProperties(engine, {
    data: {
      value: {
        url: patch.url ?? 'photo.jpg',
        dpi: patch.dpi ?? 300,
        originalWidth: patch.originalWidth,
        originalHeight: patch.originalHeight,
      },
    },
    displayRect: { value: { absWidth: patch.absWidth ?? 100, absHeight: patch.absHeight ?? 50 } },
  });
  return engine;
};

const setup = (
  patch: Partial<InfoPaneProps> = {},
  bleed = true,
  selectedLayouts: LayoutFrameElement[] = [],
  options: { profiler?: React.ProfilerOnRenderCallback; panelStates?: Record<string, unknown>; onPanelStateChange?: (key: string, value: unknown) => void } = {},
) => {
  const listeners = new Map<EditManagerEventType, Set<(event: EditManagerEvent) => void>>();
  const canvas = document.createElement('div');
  const page = document.createElement('div');
  page.id = 'p1';
  canvas.append(page);
  document.body.append(canvas);
  vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 500, 500));
  vi.spyOn(page, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 50, 420, 594));
  const resolvePageAtPoint = vi.fn(() => page);
  const manager = {
    textEditMode: false, imageEditMode: false, focusedTextFrame: null, focusedNote: null,
    noteEditSession: null, focusedImage: null, selectedLayouts,
    resolvePageAtPoint,
    screenPxToMm: (px: number) => px / 2,
    addEventListener: (type: EditManagerEventType, listener: (event: EditManagerEvent) => void) => {
      listeners.set(type, (listeners.get(type) ?? new Set()).add(listener));
    },
    removeEventListener: (type: EditManagerEventType, listener: (event: EditManagerEvent) => void) => {
      listeners.get(type)?.delete(listener);
    },
  } as unknown as EditManager;
  const hostProps = {
    activePageId: 'p1', editingMasterId: null, scrollRef: { current: canvas }, previewScale: 1, guideDrag: null,
  };
  const wrap = (node: React.ReactNode): React.ReactElement => {
    const content = options.panelStates || options.onPanelStateChange
      ? (
          <PanelsStateProvider
            panelStates={options.panelStates ?? {}}
            onPanelStateChange={options.onPanelStateChange ?? (() => {})}
          >
            {node}
          </PanelsStateProvider>
        )
      : node;
    const tree = (
      <EditManagerProvider editManager={manager}>
        <FeaturesProvider features={resolveFeatures({ bleed })}>{content}</FeaturesProvider>
      </EditManagerProvider>
    );
    return options.profiler ? <React.Profiler id="info-pane" onRender={options.profiler}>{tree}</React.Profiler> : tree;
  };
  const view = render(wrap(<InfoPane pageData={DOC} sidebarOpen {...hostProps} {...patch} />));
  // 마운트 직후 예약된 초기 measure rAF를 반영해 선택 프레임 상태를 즉시 안정화한다.
  act(() => { vi.advanceTimersToNextFrame(); });
  return {
    canvas, page, hostProps, wrap, view, resolvePageAtPoint,
    listenerCount: () => [...listeners.values()].reduce((sum, set) => sum + set.size, 0),
    emit: (event: Partial<EditManagerEvent> & { type: EditManagerEventType }) => act(() => {
      listeners.get(event.type)?.forEach((listener) => listener(event as EditManagerEvent));
      vi.advanceTimersToNextFrame();
    }),
    move: (target: Element, clientX: number, clientY: number, buttons = 0) => act(() => {
      const event = new MouseEvent('pointermove', { bubbles: true, clientX, clientY, buttons });
      target.dispatchEvent(event);
      vi.advanceTimersToNextFrame();
    }),
  };
};

const valueEl = (section: string, label: string): Element | null =>
  within(screen.getByRole('region', { name: section })).getByText(label).nextElementSibling;
const valueOf = (section: string, label: string): string | null | undefined =>
  valueEl(section, label)?.textContent;
/** 면 규격 표의 한 행 값 (위·아래·왼쪽/안쪽·오른쪽/바깥쪽 순). */
const specRow = (label: string): Array<string | null> =>
  within(screen.getByRole('row', { name: new RegExp(`^${label}`) })).getAllByRole('cell').map((cell) => cell.textContent);
const subjectEl = (): HTMLElement => screen.getByTestId('info-subject');
const subjectText = (): string | null => subjectEl().textContent;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] });
});
afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
  vi.useRealTimers();
});

describe('InfoPane — 면 규격', () => {
  it('면 규격을 표로 표시하고, 네 방향 도련 값과 corner scope="col"을 맞춘다', () => {
    setup();
    expect(within(screen.getByRole('region', { name: '면 규격' })).getByText('210.00 × 297.00')).toBeTruthy();
    expect(screen.getByText('A4')).toBeTruthy();
    const headers = screen.getAllByRole('columnheader');
    expect(headers.map((cell) => cell.textContent)).toEqual(['구분', '위', '아래', '왼쪽', '오른쪽']);
    expect(headers[0]?.getAttribute('scope')).toBe('col');
    expect(specRow('여백')).toEqual(['10.00', '12.00', '13.00', '11.00']);
    expect(specRow('도련')).toEqual(['3.00', '5.00', '2.00', '4.00']);
  });

  it('도련 피처가 꺼지면 도련 행을 숨기고 aria-label을 여백으로 바꾼다', () => {
    setup({}, false);
    expect(screen.queryByText('도련')).toBeNull();
    expect(screen.getByRole('table', { name: '여백' })).toBeTruthy();
  });

  it('맞쪽 문서는 안쪽/바깥쪽 헤더를 표시하고, 비표준 용지는 프리셋 이름을 숨긴다', () => {
    const facingDoc = {
      width: 190, height: 260, columns: 1, gap: 0, spreadPages: 2,
      pages: [
        { id: 'p1', width: 190, height: 260, columns: 1, gap: 0, children: [] },
        { id: 'p2', width: 190, height: 260, columns: 1, gap: 0, children: [] },
      ],
    } as unknown as DocumentData;
    setup({ pageData: facingDoc, activePageId: 'p2' });
    expect(screen.getAllByRole('columnheader').map((cell) => cell.textContent)).toEqual(['구분', '위', '아래', '안쪽', '바깥쪽']);
    expect(screen.queryByText('A4')).toBeNull();
    expect(within(screen.getByRole('region', { name: '면 규격' })).getByText('190.00 × 260.00')).toBeTruthy();
  });

  it('면이 없으면 빈 안내를 표시하고 면 설정 버튼을 숨긴다', () => {
    const emptyDoc = { width: 210, height: 297, columns: 1, gap: 0, pages: [] } as unknown as DocumentData;
    setup({ pageData: emptyDoc, onEditSpec: vi.fn() });
    expect(screen.getByText('표시할 면이 없습니다.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '면 설정' })).toBeNull();
  });

  it('내용과 면 규격을 같은 틱에 접어도 서로의 키를 보존하고, 저장된 접기 상태를 복원한다', () => {
    const onPanelStateChange = vi.fn();
    const { view } = setup({}, true, [], { panelStates: {}, onPanelStateChange });
    fireEvent.click(screen.getByRole('button', { name: /내용/ }));
    fireEvent.click(screen.getByRole('button', { name: /면 규격/ }));
    expect(onPanelStateChange).toHaveBeenNthCalledWith(1, 'info', { contentOpen: false });
    expect(onPanelStateChange).toHaveBeenNthCalledWith(2, 'info', { contentOpen: false, specOpen: false });
    view.unmount();

    const restored = setup({}, true, [], { panelStates: { info: { contentOpen: false, specOpen: false } } });
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.queryByText('텍스트나 화상 프레임을 하나 선택하면 표시됩니다.')).toBeNull();
    expect(screen.getByRole('region', { name: '포인터 · 면' })).toBeTruthy();
    restored.view.unmount();
  });

  it('면 설정 버튼은 표시 중인 일반 면·마스터 슬롯 id로 열고, 콜백이 없으면 나타나지 않는다', () => {
    const onEditSpec = vi.fn();
    const { view } = setup({ activePageId: null, onEditSpec });
    fireEvent.click(screen.getByRole('button', { name: '면 설정' }));
    expect(onEditSpec).toHaveBeenCalledWith('p1');
    expect(screen.getByRole('table')).toBeTruthy();
    view.unmount();

    const masterDoc = {
      ...DOC,
      masters: [{ id: 'm1', prefix: 'A', name: '본문', pages: [{ ...BASE_PAGE, id: 's1' }, { ...BASE_PAGE, id: 's2' }] }],
    } as unknown as DocumentData;
    const masterEdit = vi.fn();
    const masterView = setup({ pageData: masterDoc, editingMasterId: 'm1', activePageId: 's2', onEditSpec: masterEdit });
    fireEvent.click(screen.getByRole('button', { name: '면 설정' }));
    expect(masterEdit).toHaveBeenCalledWith('s2');
    masterView.view.unmount();

    setup();
    expect(screen.queryByRole('button', { name: '면 설정' })).toBeNull();
  });
});

describe('InfoPane — 계기판·포인터', () => {
  it('캔버스 위 마우스 위치와 포커스 프레임 좌표·면 라벨을 표시하고 벗어나면 지운다', () => {
    const multiDoc = {
      ...DOC,
      pages: [BASE_PAGE, { ...BASE_PAGE, id: 'p2' }],
    } as unknown as DocumentData;
    const frame = makeFrame({ absWidth: 50, absHeight: 30 });
    vi.spyOn(frame, 'getBoundingClientRect').mockReturnValue(new DOMRect(140, 90, 100, 60));
    const { canvas, page, move } = setup({ pageData: multiDoc }, true, [frame]);
    page.append(frame);
    move(canvas, 160, 100);
    expect(valueOf('포인터 · 면', 'X')).toBe('30.00');
    expect(valueOf('포인터 · 면', 'Y')).toBe('25.00');
    expect(within(screen.getByRole('region', { name: '포인터 · 면' })).getByText('1면')).toBeTruthy();
    expect(valueOf('포인터 · 프레임', 'X')).toBe('10.00');
    expect(valueOf('포인터 · 프레임', 'Y')).toBe('5.00');
    move(document.body, 700, 100);
    expect(valueOf('포인터 · 면', 'X')).toBe('—');
    expect(valueOf('포인터 · 프레임', 'X')).toBe('—');
  });

  it('캔버스를 덮은 다른 요소 위에서는 무시하되, 누른 채 끄는 중이면 추적한다', () => {
    const { move } = setup();
    const overlay = document.body.appendChild(document.createElement('div'));
    move(overlay, 160, 100);
    expect(valueOf('포인터 · 면', 'X')).toBe('—');
    move(overlay, 160, 100, 1);
    expect(valueOf('포인터 · 면', 'X')).toBe('30.00');
  });

  it('한 화면 프레임 안의 여러 이동은 한 번만 계산한다', () => {
    const { canvas, resolvePageAtPoint } = setup();
    act(() => { vi.advanceTimersToNextFrame(); });
    resolvePageAtPoint.mockClear();
    act(() => {
      for (const x of [110, 120, 130]) {
        canvas.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: x, clientY: 100 }));
      }
      vi.advanceTimersToNextFrame();
    });
    expect(resolvePageAtPoint).toHaveBeenCalledTimes(1);
    expect(valueOf('포인터 · 면', 'X')).toBe('15.00');
  });

  it('그리는 중에는 같은 네 칸의 내용만 바꾸고 강조하며, 안내선보다 우선한다', () => {
    const { emit } = setup({ guideDrag: GUIDE_VERTICAL });
    const regionCount = screen.getAllByRole('region').length;
    expect(subjectText()).toContain('세로 안내선');
    expect(valueEl('위치', 'X')?.className).toContain('text-primary');
    emit({
      type: 'insertPreview',
      insertPreviewDetail: { kind: 'rect', type: 'frame', position: 'static', widthMm: 85, heightMm: 49, grid: { columns: 1, lines: 10 } },
    });
    expect(subjectText()).toContain('그리는 중');
    expect(valueOf('크기', '너비')).toBe('85.00');
    expect(valueOf('크기', '높이')).toBe('49.00');
    expect(valueEl('크기', '너비')?.className).toContain('text-primary');
    expect(valueOf('배치', '단')).toBe('1');
    expect(valueOf('배치', '행')).toBe('10');
    emit({
      type: 'insertPreview',
      insertPreviewDetail: { kind: 'rect', type: 'frame', position: 'absolute', widthMm: 60, heightMm: 40 },
    });
    expect(valueOf('크기', '너비')).toBe('60.00');
    expect(valueOf('배치', '단')).toBe('—');
    expect(valueOf('배치', '행')).toBe('—');
    emit({ type: 'insertPreview', insertPreviewDetail: { kind: 'line', lengthMm: 50, angleDeg: 53.13 } });
    expect(subjectText()).toContain('직선 그리는 중');
    expect(within(screen.getByRole('region', { name: '길이' })).getByText('50.00')).toBeTruthy();
    expect(within(screen.getByRole('region', { name: '각도' })).getByText('53.13°')).toBeTruthy();
    expect(screen.getAllByRole('region')).toHaveLength(regionCount);
    emit({ type: 'insertPreview', insertPreviewDetail: null });
    expect(subjectText()).toContain('세로 안내선');
    expect(screen.getAllByRole('region')).toHaveLength(regionCount);
  });

  it('세로·가로 안내선과 pxPerMm 0 이하를 처리하고, ReadoutCell 행은 items-center 정렬이다', () => {
    const vertical = setup({ guideDrag: GUIDE_VERTICAL });
    expect(subjectText()).toContain('세로 안내선');
    expect(valueOf('위치', 'X')).toBe('42.50');
    // pageHeight 594/2 = 297 + bleedTop 3 + bleedBottom 5 = 305
    expect(within(screen.getByRole('region', { name: '길이' })).getByText('305.00')).toBeTruthy();
    expect(valueEl('위치', 'X')?.parentElement?.className).toContain('items-center');
    vertical.view.unmount();

    const horizontal = setup({ guideDrag: { ...GUIDE_VERTICAL, axis: 'y' } });
    expect(subjectText()).toContain('가로 안내선');
    expect(valueOf('위치', 'Y')).toBe('42.50');
    // pageWidth 420/2 = 210 + bleedLeft 2 + bleedRight 4 = 216
    expect(within(screen.getByRole('region', { name: '길이' })).getByText('216.00')).toBeTruthy();
    horizontal.view.unmount();

    for (const pxPerMm of [0, -2]) {
      const invalid = setup({ guideDrag: { ...GUIDE_VERTICAL, pxPerMm } });
      expect(within(screen.getByRole('region', { name: '길이' })).getByText('—')).toBeTruthy();
      invalid.view.unmount();
    }
  });

  it('문서 밖 이탈(pointerleave)이나 창 blur 시 마우스 위치를 지운다', () => {
    const { canvas, move } = setup();
    move(canvas, 160, 100);
    expect(valueOf('포인터 · 면', 'X')).toBe('30.00');
    act(() => {
      document.documentElement.dispatchEvent(new MouseEvent('pointerleave'));
      vi.advanceTimersToNextFrame();
    });
    expect(valueOf('포인터 · 면', 'X')).toBe('—');
    move(canvas, 160, 100);
    expect(valueOf('포인터 · 면', 'X')).toBe('30.00');
    act(() => {
      window.dispatchEvent(new Event('blur'));
      vi.advanceTimersToNextFrame();
    });
    expect(valueOf('포인터 · 면', 'X')).toBe('—');
  });

  it('layoutPreview의 단·행과 회전 각도를 실시간 반영하고 0°/360°는 숨긴다', () => {
    const frame = makeFrame({
      position: 'static', width: 2, height: 5, absWidth: 85, absHeight: 44, role: 'body', rotation: 15,
    });
    const { emit, view } = setup({}, true, [frame]);
    expect([valueOf('배치', '단'), valueOf('배치', '행')]).toEqual(['2', '5']);
    expect(subjectText()).toContain('본문');
    expect(valueEl('크기', '너비')?.className).not.toContain('text-primary');
    expect(within(screen.getByRole('region', { name: '크기' })).getByText('회전 15.00°')).toBeTruthy();
    emit({
      type: 'layoutPreview',
      layoutPreviewDetail: { target: frame, position: 'static', left: 0, top: 0, width: 3, height: 9, rotation: 22.5 },
    });
    expect([valueOf('배치', '단'), valueOf('배치', '행')]).toEqual(['3', '9']);
    expect(within(screen.getByRole('region', { name: '크기' })).getByText('회전 22.50°')).toBeTruthy();
    emit({ type: 'layoutResize' });
    expect([valueOf('배치', '단'), valueOf('배치', '행')]).toEqual(['2', '5']);
    expect(within(screen.getByRole('region', { name: '크기' })).getByText('회전 15.00°')).toBeTruthy();
    view.unmount();

    const zero = setup({}, true, [makeFrame({ rotation: 0 })]);
    expect(screen.queryByText(/회전/)).toBeNull();
    zero.view.unmount();

    const fullTurn = setup({}, true, [makeFrame({ rotation: 360 })]);
    expect(screen.queryByText(/회전/)).toBeNull();
    fullTurn.view.unmount();
  });

  it('역할 미지정·직선 단일 선택과 다중 선택의 혼합 크기·역할·회전을 표시한다', () => {
    const unspecified = setup({}, true, [makeFrame({ absWidth: 40, absHeight: 20 })]);
    expect(subjectText()).toContain('프레임');
    unspecified.view.unmount();

    const line = setup({}, true, [makeFrame({ shape: 'line', absWidth: 50, absHeight: 0 })]);
    expect(subjectText()).toContain('직선');
    expect(within(screen.getByRole('region', { name: '길이' })).getByText('50.00')).toBeTruthy();
    line.view.unmount();

    setup({}, true, [
      makeFrame({ position: 'static', width: 2, height: 10, absWidth: 85, absHeight: 49, role: 'body', rotation: 10 }),
      makeFrame({ position: 'static', width: 2, height: 10, absWidth: 60, absHeight: 49, role: 'image', rotation: 20 }),
    ]);
    expect(subjectText()).toContain('2개 선택');
    expect(valueOf('크기', '너비')).toBe('혼합');
    expect(valueOf('크기', '높이')).toBe('49.00');
    expect([valueOf('배치', '단'), valueOf('배치', '행')]).toEqual(['2', '10']);
    expect(within(screen.getByRole('region', { name: '크기' })).getByText('회전 혼합')).toBeTruthy();
  });

  it('0.01mm 미만의 포인터 미세 이동에서는 불필요하게 다시 렌더하지 않는다', () => {
    const onRender = vi.fn();
    const { canvas } = setup({}, true, [], { profiler: onRender });
    act(() => {
      canvas.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: 160, clientY: 100 }));
      vi.advanceTimersToNextFrame();
    });
    const settledRenders = onRender.mock.calls.length;
    act(() => {
      canvas.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: 160.001, clientY: 100.001 }));
      vi.advanceTimersToNextFrame();
    });
    expect(onRender).toHaveBeenCalledTimes(settledRenders);
  });
});

describe('InfoPane — 내용 섹션', () => {
  it('빈 선택 안내 문구는 두 줄 고정 높이(h-9)이며 선택이 없으면 표시된다', () => {
    setup();
    const hint = screen.getByText('텍스트나 화상 프레임을 하나 선택하면 표시됩니다.');
    expect(hint.className).toContain('h-9');
    expect(within(screen.getByRole('region', { name: '내용' })).queryByText('텍스트')).toBeNull();
  });

  it('텍스트 글자 수·넘침·destructive 색과 items-center 행 정렬을 표시하고 불필요 재계산을 막는다', () => {
    const readTotal = vi.fn(() => 1234);
    const engine = makeTextEngine({
      totalChars: readTotal, visibleChars: 1000, plainText: '가나다\n라', contentFrom: 5, isThreadTail: true,
    });
    const frame = makeFrame({ engine: { contentElement: engine, visible: true } });
    const { canvas, move, emit, view, wrap, hostProps } = setup({}, true, [frame]);
    expect(within(screen.getByRole('region', { name: '내용' })).getByText('텍스트')).toBeTruthy();
    expect(valueOf('내용', '프레임')).toBe('1,000자');
    expect(valueOf('내용', '전체')).toBe('1,234자');
    // placedBefore('가나다\n라' = 4) → 1234 - 4 - 1000 = 230
    expect(valueOf('내용', '넘침')).toBe('230자');
    expect(valueEl('내용', '넘침')?.className).toContain('text-destructive');
    expect(valueEl('내용', '넘침')?.parentElement?.className).toContain('items-center');

    readTotal.mockClear();
    move(canvas, 160, 100);
    emit({ type: 'insertPreview', insertPreviewDetail: { kind: 'line', lengthMm: 20, angleDeg: 0 } });
    emit({ type: 'layoutPreview', layoutPreviewDetail: { target: frame, position: 'absolute', left: 10, top: 10, width: 85, height: 49, rotation: 15 } });
    act(() => {
      canvas.dispatchEvent(new Event('scroll'));
      vi.advanceTimersToNextFrame();
    });
    view.rerender(wrap(<InfoPane pageData={DOC} sidebarOpen {...hostProps} previewScale={2} />));
    act(() => { vi.advanceTimersToNextFrame(); });
    expect(readTotal).not.toHaveBeenCalled();

    for (const type of ['styleChange', 'imageMove', 'imageResize', 'imagePropertyChange'] as const) {
      readTotal.mockClear();
      emit({ type });
      expect(readTotal).toHaveBeenCalledTimes(1);
    }

    readTotal.mockClear();
    view.rerender(wrap(<InfoPane pageData={{ ...DOC }} sidebarOpen {...hostProps} />));
    act(() => { vi.advanceTimersToNextFrame(); });
    expect(readTotal).toHaveBeenCalledTimes(1);
  });

  it('스레드 중간·숨김 프레임과 넘침 0 상태를 정확히 표시한다', () => {
    const mid = makeFrame({
      engine: { contentElement: makeTextEngine({ totalChars: 100, visibleChars: 40, isThreadTail: false, isThreadtextFrame: true }), visible: true },
    });
    const midView = setup({}, true, [mid]);
    expect(valueOf('내용', '스토리')).toBe('100자');
    expect(valueOf('내용', '넘침')).toBe('이어짐');
    expect(valueEl('내용', '넘침')?.className).not.toContain('text-destructive');
    midView.view.unmount();

    const hidden = makeFrame({
      engine: { contentElement: makeTextEngine({ totalChars: 100, visibleChars: 0, isThreadTail: false, isThreadtextFrame: true }), visible: false },
    });
    const hiddenView = setup({}, true, [hidden]);
    expect(valueOf('내용', '넘침')).toBe('숨김');
    expect(valueEl('내용', '넘침')?.className).not.toContain('text-destructive');
    hiddenView.view.unmount();

    const fit = makeFrame({
      engine: { contentElement: makeTextEngine({ totalChars: 40, visibleChars: 40, isThreadTail: true }), visible: true },
    });
    setup({}, true, [fit]);
    expect(valueOf('내용', '넘침')).toBe('0자');
    expect(valueEl('내용', '넘침')?.className).not.toContain('text-destructive');
  });

  it('화상 프레임의 유효 해상도·배율과 원본 크기 미상 상태를 표시한다', () => {
    const measurable = makeFrame({
      engine: { contentElement: makeImageEngine({ dpi: 300, originalWidth: 50, originalHeight: 50, absWidth: 100, absHeight: 50 }) },
    });
    const view1 = setup({}, true, [measurable]);
    expect(within(screen.getByRole('region', { name: '내용' })).getByText('화상')).toBeTruthy();
    expect(valueOf('내용', '유효 해상도')).toBe('150 dpi');
    expect(valueEl('내용', '유효 해상도')?.className).not.toContain('text-destructive');
    expect(valueOf('내용', '원본 해상도')).toBe('300 dpi');
    expect(valueOf('내용', '가로 배율')).toBe('200%');
    expect(valueOf('내용', '세로 배율')).toBe('100%');
    view1.view.unmount();

    const unmeasurable = makeFrame({
      engine: { contentElement: makeImageEngine({ dpi: 300, absWidth: 100, absHeight: 50 }) },
    });
    setup({}, true, [unmeasurable]);
    expect(valueOf('내용', '유효 해상도')).toBe('—');
    expect(valueOf('내용', '원본 해상도')).toBe('300 dpi');
    expect(valueOf('내용', '가로 배율')).toBe('—');
    expect(valueOf('내용', '세로 배율')).toBe('—');
  });
});

describe('InfoPane — 수명주기·사이드바 통합', () => {
  it('사이드바가 접히거나 언마운트되면 구독을 모두 해제한다', () => {
    const { listenerCount, view, wrap, hostProps } = setup();
    expect(listenerCount()).toBeGreaterThan(0);
    view.rerender(wrap(<InfoPane pageData={DOC} sidebarOpen={false} {...hostProps} />));
    expect(listenerCount()).toBe(0);
    view.rerender(wrap(<InfoPane pageData={DOC} sidebarOpen {...hostProps} />));
    expect(listenerCount()).toBeGreaterThan(0);
    view.unmount();
    expect(listenerCount()).toBe(0);
  });

  it('EditorSidebar가 info 탭에 정보 패널을 렌더한다', () => {
    const { view, wrap, hostProps } = setup();
    view.rerender(wrap(
      <EditorSidebar panels={BUILTIN_PANELS} pageData={DOC} open onOpenChange={() => {}} initialActiveTab="info" infoPane={hostProps} />,
    ));
    expect(within(screen.getByRole('tabpanel')).getByTestId('info-pane')).toBeTruthy();
    expect(screen.getAllByRole('tab')[0]?.textContent).toBe('정보');
  });

  it.each([undefined, 'unknown'])('초기 탭이 %s이면 정보가 아니라 그다음 패널을 연다', (initialActiveTab) => {
    const { view, wrap, hostProps } = setup();
    view.rerender(wrap(
      <EditorSidebar
        panels={BUILTIN_PANELS}
        pageData={DOC}
        open
        onOpenChange={() => {}}
        infoPane={hostProps}
        {...(initialActiveTab !== undefined && { initialActiveTab })}
      />,
    ));
    expect(screen.getByRole('tab', { selected: true }).textContent).toBe('페이지');
  });
});
