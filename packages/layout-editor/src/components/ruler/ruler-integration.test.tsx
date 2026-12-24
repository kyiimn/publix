import * as React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { TooltipProvider } from '@publix/ui';
import { FontLoader, LayoutDocumentElement, LayoutPageElement, type DocumentData, type PageData } from 'layout-element';
import { DEFAULT_FEATURES, NEWSPAPER_PROFILE, resolveFeatures } from '../features/features';
import { FeaturesProvider } from '../features/features-context';
import { EditorModeToolbar } from '../toolbar/editor-mode-toolbar';
import { CanvasRuler } from './canvas-ruler';
import { GuideContextMenuPopover, GuideDragPreviewOverlay } from './guide-overlays';
import { useGuideInteraction } from './use-guide-interaction';
import { computeRulerSegments, type RulerSegment } from './ruler-geometry';
import { useEditorHistory } from '../../hooks/use-editor-history';
import { useEditorKeyboard } from '../../hooks/use-editor-keyboard';

const makePageData = (id: string, extra: Partial<PageData> = {}): PageData => ({
  id,
  width: 200,
  height: 300,
  paddingLeft: 10,
  paddingRight: 10,
  paddingTop: 10,
  paddingBottom: 10,
  columns: 2,
  gap: 10,
  paragraphStyle: { lineGap: 1.25 },
  textStyle: { fontFamily: 'sans-serif', fontSize: 4 },
  children: [],
  ...extra,
});

const stubLayoutElementEnv = (): void => {
  const fl = FontLoader.getInstance();
  vi.spyOn(fl, 'ready', 'get').mockReturnValue(true);
  vi.spyOn(fl, 'getParsedFont').mockReturnValue(null);
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this.style?.width === '100mm') {
      return new DOMRect(0, 0, 200, 10);
    }
    return new DOMRect(0, 0, 400, 600);
  });

  const sheetStore = new WeakMap<HTMLStyleElement, CSSStyleSheet>();
  if (!Object.getOwnPropertyDescriptor(HTMLStyleElement.prototype, 'sheet')?.get) {
    Object.defineProperty(HTMLStyleElement.prototype, 'sheet', {
      configurable: true,
      get(this: HTMLStyleElement) {
        let s = sheetStore.get(this);
        if (!s) {
          const rules: { cssText: string; style: Record<string, string> & { setProperty: (k: string, v: string) => void } }[] = [];
          s = {
            cssRules: rules as unknown as CSSRuleList,
            insertRule: (rule: string, index = rules.length) => {
              const styleObj = new Proxy(
                {
                  setProperty(k: string, v: string) {
                    (this as Record<string, unknown>)[k] = v;
                  },
                } as Record<string, unknown> & { setProperty: (k: string, v: string) => void },
                {
                  set(target, prop, value) {
                    target[String(prop)] = value;
                    return true;
                  },
                },
              );
              rules.splice(index, 0, { cssText: rule, style: styleObj as unknown as Record<string, string> & { setProperty: (k: string, v: string) => void } });
              return index;
            },
          } as unknown as CSSStyleSheet;
          sheetStore.set(this, s);
        }
        return s;
      },
    });
  }
};

describe('Ruler & Guides UI Integration', () => {
  it('hides ruler toggle button in NEWSPAPER_PROFILE and renders it in DEFAULT_FEATURES', () => {
    const baseProps = {
      mode: 'select' as const,
      onModeChange: vi.fn(),
      absoluteInsertDefault: false,
      onAbsoluteInsertDefaultChange: vi.fn(),
      snapEnabled: true,
      onSnapEnabledChange: vi.fn(),
      persistentDrawMode: false,
      onPersistentDrawModeChange: vi.fn(),
      showPlaceholderBorders: true,
      onShowPlaceholderBordersChange: vi.fn(),
      showRulers: true,
      onShowRulersChange: vi.fn(),
    };

    const { rerender } = render(
      <TooltipProvider>
        <FeaturesProvider features={resolveFeatures(NEWSPAPER_PROFILE)}>
          <EditorModeToolbar {...baseProps} />
        </FeaturesProvider>
      </TooltipProvider>,
    );
    expect(screen.queryByRole('button', { name: '눈금자 표시' })).toBeNull();

    rerender(
      <TooltipProvider>
        <FeaturesProvider features={resolveFeatures(DEFAULT_FEATURES)}>
          <EditorModeToolbar {...baseProps} />
        </FeaturesProvider>
      </TooltipProvider>,
    );
    expect(screen.getByRole('button', { name: '눈금자 표시' })).not.toBeNull();
  });

  it('creates, moves, edits via context menu, deletes guides via ruler interaction, and restores on Undo/Redo', () => {
    stubLayoutElementEnv();
    const docEl = new LayoutDocumentElement();
    document.body.appendChild(docEl);
    const initialDoc: DocumentData = {
      width: 200,
      height: 300,
      columns: 2,
      gap: 10,
      paragraphStyle: { lineGap: 1.25 },
      textStyle: { fontFamily: 'sans-serif', fontSize: 4 },
      pages: [makePageData('p-ui-1', { bleedTop: 3, bleedBottom: 3, bleedLeft: 3, bleedRight: 3 })],
    };
    docEl.data = initialDoc;
    const pageEl = docEl.items[0]!;
    vi.spyOn(pageEl, 'ppm', 'get').mockReturnValue(2);
    vi.spyOn(pageEl, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 100, 400, 600));

    const manager = docEl.editManager;
    const onShowPlaceholderBordersChange = vi.fn();

    let apiRef: {
      undo: () => void;
      redo: () => void;
      pushSnapshot: (data?: DocumentData) => void;
    } | null = null;

    function TestHarness(): React.ReactElement {
      const scrollRef = React.useRef<HTMLDivElement>(null);
      const docRef = React.useRef<HTMLElement | null>(docEl);
      const managerRef = React.useRef(manager);
      const elementRef = React.useRef<LayoutDocumentElement | null>(docEl);
      const toolbarModeRef = React.useRef<'select'>('select');

      const { undo, redo, pushSnapshot } = useEditorHistory({
        elementRef,
        managerRef,
        scrollContainerRef: scrollRef,
        setToolbarMode: vi.fn(),
        toolbarModeRef,
      });

      React.useEffect(() => {
        pushSnapshot(docEl.data);
        const onGuidesChange = (): void => {
          pushSnapshot(docEl.data);
        };
        manager.addEventListener('pageGuidesChange', onGuidesChange);
        return () => manager.removeEventListener('pageGuidesChange', onGuidesChange);
      }, [pushSnapshot]);

      apiRef = { undo, redo, pushSnapshot };

      const segmentsX: RulerSegment[] = [
        {
          pageId: 'p-ui-1',
          originPx: 80,
          pxPerMm: 2,
          startMm: 0,
          endMm: 200,
          clipStartPx: 80,
          clipEndPx: 480,
          trimLengthMm: 200,
          guides: pageEl.guides.filter((g) => g.axis === 'x'),
        },
      ];
      const segmentsY: RulerSegment[] = [
        {
          pageId: 'p-ui-1',
          originPx: 80,
          pxPerMm: 2,
          startMm: 0,
          endMm: 300,
          clipStartPx: 80,
          clipEndPx: 680,
          trimLengthMm: 300,
          guides: pageEl.guides.filter((g) => g.axis === 'y'),
        },
      ];

      const {
        dragPreview,
        contextMenu,
        closeContextMenu,
        handleRulerPointerDown,
        handleRulerContextMenu,
        updateGuideOffset,
        toggleGuideLock,
        deleteGuide,
        clearPageGuides,
      } = useGuideInteraction({
        enabled: true,
        previewScrollRef: scrollRef,
        docRef,
        editManager: manager,
        previewScale: 1,
        toolbarMode: 'select',
        showPlaceholderBorders: true,
        onShowPlaceholderBordersChange,
        horizontalSegments: segmentsX,
        verticalSegments: segmentsY,
      });

      return (
        <div>
          <CanvasRuler
            axis="y"
            segments={segmentsY}
            showGuides={true}
            onPointerDown={handleRulerPointerDown}
            onContextMenu={handleRulerContextMenu}
          />
          <CanvasRuler
            axis="x"
            segments={segmentsX}
            showGuides={true}
            onPointerDown={handleRulerPointerDown}
            onContextMenu={handleRulerContextMenu}
          />
          <div ref={scrollRef} data-testid="scroll-area" />
          <GuideDragPreviewOverlay preview={dragPreview} />
          <GuideContextMenuPopover
            state={contextMenu}
            onClose={closeContextMenu}
            onUpdateOffset={updateGuideOffset}
            onToggleLock={toggleGuideLock}
            onDelete={deleteGuide}
            onClearPage={clearPageGuides}
          />
        </div>
      );
    }

    const { container } = render(<TestHarness />);
    const scrollArea = screen.getByTestId('scroll-area');
    vi.spyOn(scrollArea, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 100, 600, 800));

    const leftRuler = container.querySelector('canvas[data-ruler-axis="y"]')!;
    vi.spyOn(leftRuler, 'getBoundingClientRect').mockReturnValue(new DOMRect(80, 100, 20, 600));

    // 1. 좌측 눈금자에서 드래그로 세로 가이드선 생성 (x = 100 + 50*2 = 200 → 50mm)
    act(() => {
      leftRuler.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: 90, clientY: 200 }));
    });
    act(() => {
      window.dispatchEvent(new MouseEvent('pointermove', { clientX: 200, clientY: 200 }));
    });
    expect(screen.getByText('X: 50.00 mm')).toBeDefined();

    act(() => {
      window.dispatchEvent(new MouseEvent('pointerup', { clientX: 200, clientY: 200 }));
    });
    expect(pageEl.guides).toHaveLength(1);
    expect(pageEl.guides[0]!.axis).toBe('x');
    expect(pageEl.guides[0]!.offsetMm).toBe(50);

    // 2. Undo → 가이드선 제거, Redo → 가이드선 복원
    act(() => {
      apiRef!.undo();
    });
    expect(pageEl.guides).toHaveLength(0);

    act(() => {
      apiRef!.redo();
    });
    expect(pageEl.guides).toHaveLength(1);
    expect(pageEl.guides[0]!.offsetMm).toBe(50);

    // 3. 상단 눈금자 마커 우클릭 → 컨텍스트 메뉴(위치 편집 · 잠금 · 삭제)
    const topRuler = container.querySelector('canvas[data-ruler-axis="x"]')!;
    vi.spyOn(topRuler, 'getBoundingClientRect').mockReturnValue(new DOMRect(20, 80, 600, 20));
    // 마커 위치: originPx(80) + 50*2 = 180 → clientX = 20 + 180 = 200
    fireEvent.contextMenu(topRuler, { clientX: 200, clientY: 90 });
    expect(screen.getByText('잠금')).toBeDefined();

    fireEvent.click(screen.getByText('잠금'));
    expect(pageEl.guides[0]!.locked).toBe(true);

    // 4. 잠금 해제 후 전체 지우기
    fireEvent.contextMenu(topRuler, { clientX: 200, clientY: 90 });
    fireEvent.click(screen.getByText('잠금 해제'));
    expect(pageEl.guides[0]!.locked).toBeUndefined();

    fireEvent.contextMenu(topRuler, { clientX: 200, clientY: 90 });
    fireEvent.click(screen.getByText('이 면의 모든 가이드선 지우기'));
    expect(pageEl.guides).toHaveLength(0);

    docEl.remove();
  });

  it('toggles rulers via Ctrl+Alt+R keyboard shortcut', () => {
    const onToggleRulers = vi.fn();
    function KeyboardProbe(): React.ReactElement {
      const editManagerRef = React.useRef(null);
      const selectedLayoutsRef = React.useRef([]);
      const displayZoomPercentRef = React.useRef(100);
      useEditorKeyboard({
        editManagerRef,
        selectedLayoutsRef,
        setToolbarMode: vi.fn(),
        setCtrlPressed: vi.fn(),
        displayZoomPercentRef,
        setCustomZoom: vi.fn(),
        setZoomMode: vi.fn(),
        handleCopy: vi.fn(),
        handleCut: vi.fn(),
        handlePaste: vi.fn(),
        handleZIndexOrderChange: vi.fn(),
        setDeleteConfirmOpen: vi.fn(),
        deleteConfirmOpen: false,
        onToggleRulers,
      });
      return <div />;
    }

    render(<KeyboardProbe />);
    fireEvent.keyDown(window, { key: 'r', ctrlKey: true, altKey: true });
    expect(onToggleRulers).toHaveBeenCalledTimes(1);
  });

  it('Path B: drags an existing guide on blank canvas and blocks mousedown propagation to selection controller', () => {
    stubLayoutElementEnv();
    const docEl = new LayoutDocumentElement();
    document.body.appendChild(docEl);
    docEl.data = {
      width: 200,
      height: 300,
      columns: 2,
      gap: 10,
      paragraphStyle: { lineGap: 1.25 },
      textStyle: { fontFamily: 'sans-serif', fontSize: 4 },
      pages: [makePageData('p-pathb-1', { guides: [{ id: 'gb1', axis: 'x', offsetMm: 50 }] })],
    };
    const pageEl = docEl.items[0]!;
    vi.spyOn(pageEl, 'ppm', 'get').mockReturnValue(2);
    vi.spyOn(pageEl, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 100, 400, 600));

    const manager = docEl.editManager;
    const onDocMouseDown = vi.fn();
    docEl.addEventListener('mousedown', onDocMouseDown);

    function PathBHarness(): React.ReactElement {
      const scrollRef = React.useRef<HTMLDivElement>(null);
      const docRef = React.useRef<HTMLElement | null>(docEl);
      const { canvasCursor } = useGuideInteraction({
        enabled: true,
        previewScrollRef: scrollRef,
        docRef,
        editManager: manager,
        previewScale: 1,
        toolbarMode: 'select',
        showPlaceholderBorders: true,
        onShowPlaceholderBordersChange: vi.fn(),
        horizontalSegments: [],
        verticalSegments: [],
      });
      return (
        <div ref={scrollRef} data-testid="pathb-scroll" data-cursor={canvasCursor ?? ''}>
          <div data-testid="blank-canvas-spot" />
        </div>
      );
    }

    render(<PathBHarness />);
    const scrollEl = screen.getByTestId('pathb-scroll');
    const spot = screen.getByTestId('blank-canvas-spot');
    vi.spyOn(scrollEl, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 100, 600, 800));

    // 가이드선 위치 x = 100 + 50*2 = 200 에서 pointerdown + mousedown 발화
    act(() => {
      spot.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, clientX: 200, clientY: 200 }));
    });
    const mdEvent = new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, clientX: 200, clientY: 200 });
    act(() => {
      spot.dispatchEvent(mdEvent);
    });
    // mousedown이 차단되어 docEl 리스너에 도달하지 않아야 한다
    expect(mdEvent.defaultPrevented).toBe(true);
    expect(onDocMouseDown).not.toHaveBeenCalled();

    // 70mm (clientX = 100 + 70*2 = 240) 로 이동 후 드롭
    act(() => {
      window.dispatchEvent(new MouseEvent('pointermove', { clientX: 240, clientY: 200 }));
    });
    act(() => {
      window.dispatchEvent(new MouseEvent('pointerup', { clientX: 240, clientY: 200 }));
    });

    expect(pageEl.guides[0]!.offsetMm).toBe(70);

    // Escape 키로 진행 중인 가이드선 드래그 취소 시 원래 위치 유지
    act(() => {
      spot.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, clientX: 240, clientY: 200 }));
    });
    act(() => {
      window.dispatchEvent(new MouseEvent('pointermove', { clientX: 280, clientY: 200 }));
    });
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    });
    act(() => {
      window.dispatchEvent(new MouseEvent('pointerup', { clientX: 280, clientY: 200 }));
    });
    expect(pageEl.guides[0]!.offsetMm).toBe(70);

    docEl.remove();
  });

  it('uses z-100000 on GuideDragPreviewOverlay and GuideContextMenuPopover (above Z_INDEX_RESIZE_HANDLE)', () => {
    const { container, unmount } = render(
      <>
        <GuideDragPreviewOverlay
          preview={{
            axis: 'x',
            pageId: 'p1',
            offsetMm: 25,
            pxPerMm: 2,
            bleedLeft: 0,
            bleedRight: 0,
            bleedTop: 0,
            bleedBottom: 0,
            clientX: 150,
            clientY: 150,
            pageRect: new DOMRect(100, 100, 400, 600),
          }}
        />
        <GuideContextMenuPopover
          state={{
            pageId: 'p1',
            guide: { id: 'g1', axis: 'x', offsetMm: 25 },
            clientX: 150,
            clientY: 150,
          }}
          onClose={vi.fn()}
          onUpdateOffset={vi.fn()}
          onToggleLock={vi.fn()}
          onDelete={vi.fn()}
          onClearPage={vi.fn()}
        />
      </>,
    );

    const previewEl = container.querySelector('[aria-hidden="true"]') as HTMLElement | null;
    const menuEl = container.querySelector('[data-guide-context-menu="true"]') as HTMLElement | null;
    expect(previewEl?.className).toContain('z-100000');
    expect(previewEl?.className).not.toContain('z-50');
    expect(menuEl?.className).toContain('z-100000');
    expect(menuEl?.className).not.toContain('z-50');
    unmount();
  });

  it('targets the owning spread page when dragging or context-clicking a merged vertical ruler guide marker', () => {
    stubLayoutElementEnv();
    const docEl = new LayoutDocumentElement();
    docEl.crossPageSpan = true;
    document.body.appendChild(docEl);
    docEl.data = {
      width: 200,
      height: 300,
      spreadPages: 2,
      slotMode: 'positional',
      columns: 2,
      gap: 10,
      paragraphStyle: { lineGap: 1.25 },
      textStyle: { fontFamily: 'sans-serif', fontSize: 4 },
      pages: [
        makePageData('p-left', { guides: [{ id: 'g-left', axis: 'y', offsetMm: 30 }] }),
        makePageData('p-right', { guides: [{ id: 'g-right', axis: 'y', offsetMm: 80 }] }),
      ],
    };

    const [pLeft, pRight] = docEl.items as [LayoutPageElement, LayoutPageElement];
    vi.spyOn(pLeft, 'ppm', 'get').mockReturnValue(2);
    vi.spyOn(pRight, 'ppm', 'get').mockReturnValue(2);
    vi.spyOn(pLeft, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 100, 400, 600));
    vi.spyOn(pRight, 'getBoundingClientRect').mockReturnValue(new DOMRect(500, 100, 400, 600));

    const manager = docEl.editManager;

    function SpreadRulerHarness(): React.ReactElement {
      const scrollRef = React.useRef<HTMLDivElement>(null);
      const docRef = React.useRef<HTMLElement | null>(docEl);
      const [, setTick] = React.useState(0);

      React.useEffect(() => {
        const onChange = (): void => setTick((t) => t + 1);
        manager.addEventListener('pageGuidesChange', onChange);
        return () => manager.removeEventListener('pageGuidesChange', onChange);
      }, []);

      const rulerRectY = { left: 80, top: 100, width: 20, height: 600 };
      const segmentsY = computeRulerSegments({
        axis: 'y',
        visiblePageIds: ['p-left', 'p-right'],
        pages: [
          {
            pageId: 'p-left',
            rect: pLeft.getBoundingClientRect(),
            widthMm: 200,
            heightMm: 300,
            ppm: 2,
            guides: pLeft.guides,
          },
          {
            pageId: 'p-right',
            rect: pRight.getBoundingClientRect(),
            widthMm: 200,
            heightMm: 300,
            ppm: 2,
            guides: pRight.guides,
          },
        ],
        rulerRect: rulerRectY,
        previewScale: 1,
      });

      const {
        contextMenu,
        closeContextMenu,
        handleRulerPointerDown,
        handleRulerContextMenu,
        updateGuideOffset,
        toggleGuideLock,
        deleteGuide,
        clearPageGuides,
      } = useGuideInteraction({
        enabled: true,
        previewScrollRef: scrollRef,
        docRef,
        editManager: manager,
        previewScale: 1,
        toolbarMode: 'select',
        showPlaceholderBorders: true,
        onShowPlaceholderBordersChange: vi.fn(),
        horizontalSegments: [],
        verticalSegments: segmentsY,
      });

      return (
        <div>
          <CanvasRuler
            axis="y"
            segments={segmentsY}
            showGuides={true}
            onPointerDown={handleRulerPointerDown}
            onContextMenu={handleRulerContextMenu}
          />
          <div ref={scrollRef} data-testid="spread-scroll-area" />
          <GuideContextMenuPopover
            state={contextMenu}
            onClose={closeContextMenu}
            onUpdateOffset={updateGuideOffset}
            onToggleLock={toggleGuideLock}
            onDelete={deleteGuide}
            onClearPage={clearPageGuides}
          />
        </div>
      );
    }

    const { container } = render(<SpreadRulerHarness />);
    const scrollArea = screen.getByTestId('spread-scroll-area');
    vi.spyOn(scrollArea, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 100, 900, 800));
    const leftRuler = container.querySelector('canvas[data-ruler-axis="y"]')!;
    vi.spyOn(leftRuler, 'getBoundingClientRect').mockReturnValue(new DOMRect(80, 100, 20, 600));

    // p-right의 y=80mm 마커 위치: clientY = 100 + 80 * 2 = 260
    // 1. 우클릭 잠금 시 p-right만 업데이트되고 p-left는 불변이어야 한다
    fireEvent.contextMenu(leftRuler, { clientX: 90, clientY: 260 });
    fireEvent.click(screen.getByText('잠금'));
    expect(pRight.guides).toEqual([{ id: 'g-right', axis: 'y', offsetMm: 80, locked: true }]);
    expect(pLeft.guides).toEqual([{ id: 'g-left', axis: 'y', offsetMm: 30 }]);

    // 잠금 해제 후 수직 눈금자 마커를 드래그해 y=120mm (clientY = 100 + 120 * 2 = 340, 우측 면 내부 clientX=550)로 이동
    fireEvent.contextMenu(leftRuler, { clientX: 90, clientY: 260 });
    fireEvent.click(screen.getByText('잠금 해제'));

    act(() => {
      leftRuler.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: 90, clientY: 260 }));
    });
    act(() => {
      window.dispatchEvent(new MouseEvent('pointermove', { clientX: 550, clientY: 340 }));
    });
    act(() => {
      window.dispatchEvent(new MouseEvent('pointerup', { clientX: 550, clientY: 340 }));
    });

    expect(pRight.guides).toEqual([{ id: 'g-right', axis: 'y', offsetMm: 120 }]);
    expect(pLeft.guides).toEqual([{ id: 'g-left', axis: 'y', offsetMm: 30 }]);

    docEl.remove();
  });

  it('CanvasRuler draws DPR-scaled ticks, labels, and guide markers at exact originPx + offsetMm * pxPerMm', () => {
    const originalDpr = window.devicePixelRatio;
    Object.defineProperty(window, 'devicePixelRatio', { configurable: true, value: 2 });

    const fillTexts: Array<{ text: string; x: number; y: number }> = [];
    const fillRects: Array<[number, number, number, number]> = [];
    const moveTos: Array<[number, number]> = [];
    const mockCtx = {
      save: vi.fn(),
      restore: vi.fn(),
      scale: vi.fn(),
      beginPath: vi.fn(),
      rect: vi.fn(),
      clip: vi.fn(),
      fillRect: vi.fn((x: number, y: number, w: number, h: number) => fillRects.push([x, y, w, h])),
      moveTo: vi.fn((x: number, y: number) => moveTos.push([x, y])),
      lineTo: vi.fn(),
      stroke: vi.fn(),
      fill: vi.fn(),
      closePath: vi.fn(),
      translate: vi.fn(),
      rotate: vi.fn(),
      fillText: vi.fn((text: string, x: number, y: number) => fillTexts.push({ text, x, y })),
      strokeStyle: '',
      fillStyle: '',
      lineWidth: 1,
      font: '',
      textBaseline: 'top',
      textAlign: 'left',
    };

    const origGetContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = vi.fn(() => mockCtx) as unknown as typeof HTMLCanvasElement.prototype.getContext;
    const origRect = HTMLCanvasElement.prototype.getBoundingClientRect;
    HTMLCanvasElement.prototype.getBoundingClientRect = () => new DOMRect(0, 0, 500, 20);

    try {
      const segments: RulerSegment[] = [
        {
          pageId: 'p-draw',
          originPx: 40,
          pxPerMm: 2,
          startMm: 0,
          endMm: 100,
          clipStartPx: 40,
          clipEndPx: 240,
          trimLengthMm: 100,
          guides: [{ id: 'g1', axis: 'x', offsetMm: 25 }],
        },
      ];
      const { container } = render(<CanvasRuler axis="x" segments={segments} showGuides={true} />);
      const canvas = container.querySelector('canvas[data-ruler-axis="x"]') as HTMLCanvasElement;

      expect(canvas.width).toBe(1000);
      expect(canvas.height).toBe(40);
      expect(mockCtx.scale).toHaveBeenCalledWith(2, 2);
      // 활성 세그먼트 배경 (clipStartPx=40, segLen=200)
      expect(fillRects).toContainEqual([40, 0, 200, 20]);
      // 메이저 라벨 (pxPerMm=2 -> majorMm=50: 0 at 40+2, 50 at 140+2, 100 at 240+2)
      expect(fillTexts.map((t) => t.text)).toEqual(['0', '50', '100']);
      expect(fillTexts[1]!.x).toBe(142);
      // 가이드선 마커 삼각형 꼭짓점: posPx = 40 + 25*2 = 90 -> (86, 19), (94, 19), (90, 13)
      expect(moveTos).toContainEqual([90 - 4, 19]);
      // 세그먼트 양쪽 끝 경계선: clipStartPx(40) + 0.5 = 40.5, clipEndPx(240) - 0.5 = 239.5
      expect(moveTos).toContainEqual([40.5, 0]);
      expect(moveTos).toContainEqual([239.5, 0]);
    } finally {
      HTMLCanvasElement.prototype.getContext = origGetContext;
      HTMLCanvasElement.prototype.getBoundingClientRect = origRect;
      Object.defineProperty(window, 'devicePixelRatio', { configurable: true, value: originalDpr });
    }
  });

  it('CanvasRuler paints background, ticks, labels, and borders with theme token values', () => {
    const paints: Array<{ op: 'fillRect' | 'fillText' | 'stroke'; color: string }> = [];
    const mockCtx = {
      save: vi.fn(),
      restore: vi.fn(),
      scale: vi.fn(),
      beginPath: vi.fn(),
      rect: vi.fn(),
      clip: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      fillRect: vi.fn(() => paints.push({ op: 'fillRect', color: mockCtx.fillStyle })),
      fillText: vi.fn(() => paints.push({ op: 'fillText', color: mockCtx.fillStyle })),
      stroke: vi.fn(() => paints.push({ op: 'stroke', color: mockCtx.strokeStyle })),
      strokeStyle: '',
      fillStyle: '',
    };
    const contextSpy = vi
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockReturnValue(mockCtx as unknown as CanvasRenderingContext2D & GPUCanvasContext);
    const rectSpy = vi
      .spyOn(HTMLCanvasElement.prototype, 'getBoundingClientRect')
      .mockReturnValue(new DOMRect(0, 0, 500, 20));
    const tokens: Record<string, string> = {
      '--background': '#010101',
      '--popover': '#020202',
      '--input': '#030303',
      '--muted-foreground': '#040404',
      '--foreground': '#050505',
    };
    // jsdom은 커스텀 속성을 상속하지 않으므로 캔버스에 직접 매칭되는 규칙으로 주입한다.
    const styleEl = document.createElement('style');
    styleEl.textContent = `canvas { ${Object.entries(tokens).map(([name, value]) => `${name}: ${value};`).join(' ')} }`;
    document.head.appendChild(styleEl);

    try {
      const segments: RulerSegment[] = [
        {
          pageId: 'p-theme',
          originPx: 40,
          pxPerMm: 2,
          startMm: 0,
          endMm: 100,
          clipStartPx: 40,
          clipEndPx: 240,
          trimLengthMm: 100,
          guides: [],
        },
      ];
      render(<CanvasRuler axis="x" segments={segments} showGuides={false} />);

      const colorsOf = (op: 'fillRect' | 'fillText' | 'stroke'): string[] =>
        paints.filter((p) => p.op === op).map((p) => p.color);
      expect(colorsOf('fillRect')).toEqual(['#010101', '#020202']);
      expect(colorsOf('fillText')).toEqual(['#050505', '#050505', '#050505']);
      // 눈금 → 세그먼트 양끝 경계 → 눈금자 외곽 경계
      expect(colorsOf('stroke')).toEqual(['#040404', '#030303', '#030303']);
    } finally {
      styleEl.remove();
      contextSpy.mockRestore();
      rectSpy.mockRestore();
    }
  });

  it('CanvasRuler tracks mouse pointer position on horizontal/vertical rulers and hides on pointerleave', () => {
    function PointerHarness(): React.ReactElement {
      const trackRef = React.useRef<HTMLDivElement>(null);
      return (
        <div ref={trackRef} data-testid="ruler-track">
          <CanvasRuler axis="x" segments={[]} showGuides={true} pointerTrackRef={trackRef} />
          <CanvasRuler axis="y" segments={[]} showGuides={true} pointerTrackRef={trackRef} />
        </div>
      );
    }

    const { container } = render(<PointerHarness />);
    const track = screen.getByTestId('ruler-track');
    const xCanvas = container.querySelector('canvas[data-ruler-axis="x"]')!;
    const yCanvas = container.querySelector('canvas[data-ruler-axis="y"]')!;
    vi.spyOn(xCanvas, 'getBoundingClientRect').mockReturnValue(new DOMRect(20, 0, 500, 20));
    vi.spyOn(yCanvas, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 20, 20, 400));

    const xInd = container.querySelector('[data-ruler-pointer="x"]') as HTMLElement;
    const yInd = container.querySelector('[data-ruler-pointer="y"]') as HTMLElement;
    expect(xInd.style.display).toBe('none');
    expect(yInd.style.display).toBe('none');

    act(() => {
      track.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: 145, clientY: 220 }));
    });
    expect(xInd.style.display).toBe('block');
    expect(xInd.style.transform).toBe('translate3d(125px, 0, 0)');
    expect(yInd.style.display).toBe('block');
    expect(yInd.style.transform).toBe('translate3d(0, 200px, 0)');

    act(() => {
      track.dispatchEvent(new MouseEvent('pointerleave', { bubbles: false }));
    });
    expect(xInd.style.display).toBe('none');
    expect(yInd.style.display).toBe('none');
  });
});
