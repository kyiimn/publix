import * as React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act, cleanup } from '@testing-library/react';
import { LayoutEditor } from './layout-editor';
import {
  ColorRegistry,
  FontLoader,
  LayoutDocumentElement,
  LayoutFrameElement,
} from 'layout-element';
import { EditorResourceRegistry } from '../lib/editor-resources';
import { UnitProvider } from '../contexts/unit-context';
import { NEWSPAPER_PROFILE } from './features/features';
import type { DocumentData } from 'layout-element/react';

/**
 * 절대 배치 프레임 데이터를 만든다.
 *
 * @param id - 프레임 id
 * @param left - 좌상단 X (mm)
 * @param top - 좌상단 Y (mm)
 * @param width - 너비 (mm)
 * @param height - 높이 (mm)
 * @returns FrameData
 * @throws 없음
 */
const absFrame = (id: string, left: number, top: number, width: number, height: number) => ({
  type: 'frame' as const,
  id,
  left,
  top,
  width,
  height,
  position: 'absolute' as const,
});

/**
 * 절대 프레임 2개가 있는 단일 페이지 문서를 만든다.
 *
 * @returns DocumentData
 * @throws 없음
 */
const makeDoc = (): DocumentData => ({
  width: 200,
  height: 300,
  columns: 4,
  gap: 10,
  paragraphStyle: { lineGap: 1.25 },
  textStyle: { fontFamily: 'sans-serif', fontSize: 4 },
  pages: [{
    id: 'p1',
    width: 200,
    height: 300,
    paddingLeft: 10,
    paddingRight: 10,
    paddingTop: 10,
    paddingBottom: 10,
    columns: 4,
    gap: 10,
    paragraphStyle: { lineGap: 1.25 },
    textStyle: { fontFamily: 'sans-serif', fontSize: 4 },
    children: [absFrame('a', 30, 10, 20, 10), absFrame('b', 60, 40, 20, 10)],
  }],
});

/**
 * 리소스 매니저/로더를 스텁한다 (jsdom에서 엔진 초기화 우회).
 *
 * @returns 없음
 * @throws 없음
 */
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

  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this.style?.width === '100mm') {
      return new DOMRect(0, 0, 200, 10);
    }
    return new DOMRect(0, 0, 400, 600);
  });
  EditorResourceRegistry.register({
    loadFonts: async () => [],
    loadColors: async () => [],
    loadStylePresets: async () => [],
    loadUnitConfig: async () => undefined,
  });
};

const waitForEl = async <T extends Element>(root: ParentNode, selector: string): Promise<T> =>
  waitFor(() => {
    const el = root.querySelector<T>(selector);
    expect(el).toBeTruthy();
    return el!;
  }, { timeout: 15000 });

describe('LayoutEditor align/undo integration', () => {
  beforeEach(() => {
    stubResources();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    EditorResourceRegistry.reset();
    document.body.innerHTML = '';
  });

  it('aligns two frames and reverts with a single Ctrl+Z, then reapplies with Ctrl+Shift+Z', async () => {
    const { container } = render(
      <UnitProvider companyUid="test-company">
        <LayoutEditor initialPageData={makeDoc()} webMcpEnabled={false} />
      </UnitProvider>,
    );

    const docEl = await waitForEl<LayoutDocumentElement>(container, 'x-layout-document');
    const manager = docEl.editManager!;

    const a = await waitForEl<LayoutFrameElement>(docEl, '#a');
    const b = await waitForEl<LayoutFrameElement>(docEl, '#b');
    manager.layoutEditMode = { type: 'move' };
    manager.selectLayout([a, b]);

    const beforeA = a.left;
    const beforeB = b.left;
    expect(manager.alignSelectedLayouts('left')).toBe(true);
    expect(a.left).toBeCloseTo(30, 3);
    expect(b.left).toBeCloseTo(30, 3);

    // 정렬 후 리본 X 수치가 즉시 갱신되어야 한다.
    await waitFor(() => {
      const xInput = screen.getByLabelText('X 위치') as HTMLInputElement;
      expect(Number(xInput.value)).toBeCloseTo(30, 1);
    });

    // Ctrl+Z → 1회 원복
    await act(async () => {
      fireEvent.keyDown(window, { key: 'z', ctrlKey: true });
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    });
    expect(a.left).toBeCloseTo(beforeA, 3);
    expect(b.left).toBeCloseTo(beforeB, 3);

    // Ctrl+Shift+Z → 재적용
    await act(async () => {
      fireEvent.keyDown(window, { key: 'Z', ctrlKey: true, shiftKey: true });
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    });
    expect(a.left).toBeCloseTo(30, 3);
    expect(b.left).toBeCloseTo(30, 3);
  });

  it('key object flow within mounted LayoutEditor (context menu target)', async () => {
    const { container } = render(
      <UnitProvider companyUid="test-company">
        <LayoutEditor initialPageData={makeDoc()} webMcpEnabled={false} />
      </UnitProvider>,
    );

    const docEl = await waitForEl<LayoutDocumentElement>(container, 'x-layout-document');
    const manager = docEl.editManager!;
    const a = await waitForEl<LayoutFrameElement>(docEl, '#a');
    const b = await waitForEl<LayoutFrameElement>(docEl, '#b');
    manager.layoutEditMode = { type: 'move' };
    manager.selectLayout([a, b]);

    // 2개 유닛 선택 → 컨텍스트 메뉴 "주요 오브젝트로 지정"이 활성화된다.
    expect(manager.getAlignCapability().canUseKeyObject).toBe(true);

    // 컨텍스트 메뉴 항목이 호출하는 경로: setAlignKeyObject(unitId) + reference 전환.
    expect(manager.setAlignKeyObject('a')).toBe(true);
    expect(manager.alignKeyObjectId).toBe('a');
    expect(a.hasAttribute('data-align-key-object')).toBe(true);

    // key-object 기준 정렬 시 키 오브젝트는 불변(이동 없음)
    expect(manager.alignSelectedLayouts('left', { reference: 'key-object' })).toBe(true);
    expect(a.left).toBeCloseTo(30, 3);
  });

  it('NEWSPAPER_PROFILE hides the align ribbon group; default features show it', async () => {
    const newspaper = render(
      <UnitProvider companyUid="test-company">
        <LayoutEditor initialPageData={makeDoc()} webMcpEnabled={false} features={NEWSPAPER_PROFILE} />
      </UnitProvider>,
    );
    await waitForEl(newspaper.container, 'x-layout-document');
    expect(newspaper.queryByText('객체 정렬')).toBeNull();
    newspaper.unmount();

    const dtp = render(
      <UnitProvider companyUid="test-company">
        <LayoutEditor initialPageData={makeDoc()} webMcpEnabled={false} />
      </UnitProvider>,
    );
    await waitForEl(dtp.container, 'x-layout-document');
    expect(screen.getByText('객체 정렬')).toBeTruthy();
  });

  it('context menu "주요 오브젝트로 지정" sets key object (click-through)', async () => {
    const { container } = render(
      <UnitProvider companyUid="test-company">
        <LayoutEditor initialPageData={makeDoc()} webMcpEnabled={false} />
      </UnitProvider>,
    );

    const docEl = await waitForEl<LayoutDocumentElement>(container, 'x-layout-document');
    const manager = docEl.editManager!;
    const a = await waitForEl<LayoutFrameElement>(docEl, '#a');
    const b = await waitForEl<LayoutFrameElement>(docEl, '#b');
    manager.layoutEditMode = { type: 'move' };
    manager.selectLayout([a, b]);

    // 우클릭 → 컨텍스트 메뉴 열기
    await act(async () => {
      a.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 100, clientY: 100 }));
    });

    // 메뉴 항목 "주요 오브젝트로 지정" 클릭
    const menuItem = await screen.findByText('주요 오브젝트로 지정', undefined, { timeout: 15000 });
    await act(async () => {
      fireEvent.click(menuItem);
    });

    expect(a.hasAttribute('data-align-key-object')).toBe(true);
  });

  it('context menu "정렬 및 분배" submenu aligns frames on click', async () => {
    const { container } = render(
      <UnitProvider companyUid="test-company">
        <LayoutEditor initialPageData={makeDoc()} webMcpEnabled={false} />
      </UnitProvider>,
    );

    const docEl = await waitFor(() => {
      const el = container.querySelector<LayoutDocumentElement>('x-layout-document');
      expect(el).toBeTruthy();
      return el!;
    }, { timeout: 15000 });
    const manager = docEl.editManager!;
    const a = await waitFor(() => {
      const el = docEl.querySelector<LayoutFrameElement>('#a');
      expect(el).toBeTruthy();
      return el!;
    }, { timeout: 15000 });
    const b = await waitFor(() => {
      const el = docEl.querySelector<LayoutFrameElement>('#b');
      expect(el).toBeTruthy();
      return el!;
    }, { timeout: 15000 });
    manager.layoutEditMode = { type: 'move' };
    manager.selectLayout([a, b]);

    await act(async () => {
      a.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 100, clientY: 100 }));
    });

    const submenuTrigger = await screen.findByText('정렬 및 분배', undefined, { timeout: 15000 });
    await act(async () => {
      fireEvent.mouseEnter(submenuTrigger);
      fireEvent.click(submenuTrigger);
    });

    const leftItem = await screen.findByText('왼쪽 맞춤', undefined, { timeout: 15000 });
    await act(async () => {
      fireEvent.click(leftItem);
    });

    expect(b!.left).toBeCloseTo(30, 3);
  });

  it('reference combobox disables selection/key-object when fewer than 2 units are selected', async () => {
    const { container } = render(
      <UnitProvider companyUid="test-company">
        <LayoutEditor initialPageData={makeDoc()} webMcpEnabled={false} />
      </UnitProvider>,
    );

    const docEl = await waitFor(() => {
      const el = container.querySelector<LayoutDocumentElement>('x-layout-document');
      expect(el).toBeTruthy();
      return el!;
    }, { timeout: 15000 });
    const manager = docEl.editManager!;
    const a = await waitFor(() => {
      const el = docEl.querySelector<LayoutFrameElement>('#a');
      expect(el).toBeTruthy();
      return el!;
    }, { timeout: 15000 });
    manager.layoutEditMode = { type: 'move' };
    manager.selectLayout([a]);

    const comboTrigger = await screen.findByLabelText('정렬 기준', undefined, { timeout: 15000 });
    await act(async () => {
      fireEvent.click(comboTrigger);
    });
    const selectionOption = await screen.findByRole('button', { name: '선택 영역' });
    const keyObjOption = await screen.findByRole('button', { name: '주요 오브젝트' });
    expect(selectionOption.hasAttribute('disabled')).toBe(true);
    expect(keyObjOption.hasAttribute('disabled')).toBe(true);
  });

  it('resets reference from key-object to auto when key object is deselected among 3 frames', async () => {
    const doc3: DocumentData = {
      ...makeDoc(),
      pages: [{
        ...makeDoc().pages![0]!,
        children: [absFrame('a', 10, 10, 20, 10), absFrame('b', 40, 20, 20, 10), absFrame('c', 70, 30, 20, 10)],
      }],
    };
    const { container } = render(
      <UnitProvider companyUid="test-company">
        <LayoutEditor initialPageData={doc3} webMcpEnabled={false} />
      </UnitProvider>,
    );
    const docEl = await waitForEl<LayoutDocumentElement>(container, 'x-layout-document');
    const manager = docEl.editManager!;
    const a = await waitForEl<LayoutFrameElement>(docEl, '#a');
    const b = await waitForEl<LayoutFrameElement>(docEl, '#b');
    const c = await waitForEl<LayoutFrameElement>(docEl, '#c');
    manager.layoutEditMode = { type: 'move' };
    manager.selectLayout([a, b, c]);

    // 주요 오브젝트 기준 선택
    const comboTrigger = await screen.findByLabelText('정렬 기준', undefined, { timeout: 15000 });
    await act(async () => {
      fireEvent.click(comboTrigger);
    });
    const keyObjOption = await screen.findByRole('button', { name: '주요 오브젝트' });
    await act(async () => {
      fireEvent.click(keyObjOption);
    });
    expect(manager.alignKeyObjectId).toBe('a');

    // key object('a')만 선택 해제 → b, c 2개 남음 → 기준이 '자동 (선택/여백)'으로 복귀
    await act(async () => {
      manager.selectLayout([b, c]);
    });
    await waitFor(() => {
      expect(comboTrigger.textContent).toContain('자동 (선택/여백)');
    });
    // 복귀 후 왼쪽 맞춤 클릭 시 b, c가 selection 기준(left=40)으로 정상 정렬되어야 함
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '왼쪽 맞춤' }));
    });
    expect(c.left).toBeCloseTo(40, 3);
  });
});
