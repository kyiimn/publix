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
import type { RulerSegment } from './ruler-geometry';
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
      editorRole: undefined,
      onPageSettingOpen: vi.fn(),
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
});
