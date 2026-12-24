import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, render } from '@testing-library/react';
import type { EditManager, EditManagerEventType } from 'layout-element/react';
import { CanvasRuler } from './canvas-ruler';
import {
  computeRulerExtentRegions,
  computeRulerFrameExtents,
  resolveRulerExtentTargets,
  type RulerExtentManager,
  type RulerFrameExtents,
} from './ruler-frame-extents';
import { useRulerFrameExtents } from './use-ruler-frame-extents';

/** 프레임 `f-*` 안에 텍스트 프레임 `t-*`를 두는 최소 DOM (엔진 없이 구조만 필요). */
const mountDom = (): void => {
  document.body.innerHTML = `
    <x-layout-frame id="f-a"><x-layout-text-frame id="t-a"></x-layout-text-frame></x-layout-frame>
    <x-layout-frame id="f-b"><x-layout-text-frame id="t-b"></x-layout-text-frame></x-layout-frame>
    <x-layout-frame id="f-c"><x-layout-text-frame id="t-c"></x-layout-text-frame></x-layout-frame>
    <x-layout-frame id="f-img"><x-layout-image id="img"></x-layout-image></x-layout-frame>
    <x-layout-frame id="f-t1"><x-layout-table><x-layout-td><x-layout-text-frame id="cell"></x-layout-text-frame></x-layout-td></x-layout-table></x-layout-frame>
    <x-layout-frame id="f-t2"></x-layout-frame>`;
};

const byId = <T extends Element>(id: string): T => document.getElementById(id) as unknown as T;

const makeManager = (patch: Partial<RulerExtentManager> = {}): RulerExtentManager => ({
  textEditMode: false,
  imageEditMode: false,
  focusedTextFrame: null,
  focusedNote: null,
  noteEditSession: null,
  focusedImage: null,
  selectedLayouts: [],
  getStories: () => [{ id: 's1', textFrameIds: ['t-a', 't-b', 't-parked'] }],
  getTableStories: () => [{ frameIds: ['f-t1', 'f-t2'] }],
  ...patch,
});

const idsOf = (manager: RulerExtentManager): string[] =>
  resolveRulerExtentTargets(manager).map((el) => el.id);

afterEach(() => {
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('resolveRulerExtentTargets', () => {
  it('선택 모드에서는 선택된 모든 프레임만 반환한다 (스레드 확장 없음)', () => {
    mountDom();
    const selectedLayouts = [byId('f-a'), byId('f-c')] as unknown as RulerExtentManager['selectedLayouts'];
    expect(idsOf(makeManager({ selectedLayouts }))).toEqual(['f-a', 'f-c']);
  });

  it('텍스트 편집 모드에서는 선택과 무관하게 포커스 프레임만 반환한다', () => {
    mountDom();
    const selectedLayouts = [byId('f-a'), byId('f-c')] as unknown as RulerExtentManager['selectedLayouts'];
    expect(idsOf(makeManager({ textEditMode: true, focusedTextFrame: byId('t-c'), selectedLayouts }))).toEqual(['f-c']);
    expect(idsOf(makeManager({ textEditMode: true, selectedLayouts }))).toEqual([]);
  });

  it('포커스 프레임이 스레드에 속하면 마운트된 체인 전체를 반환한다', () => {
    mountDom();
    expect(idsOf(makeManager({ textEditMode: true, focusedTextFrame: byId('t-b') }))).toEqual(['f-a', 'f-b']);
  });

  it('표 셀 포커스는 표 스레드 프레임 전체로 확장한다', () => {
    mountDom();
    expect(idsOf(makeManager({ textEditMode: true, focusedTextFrame: byId('cell') }))).toEqual(['f-t1', 'f-t2']);
  });

  it('각주 편집 중에는 각주 호스트 프레임을 기준으로 해석한다', () => {
    mountDom();
    const manager = makeManager({
      textEditMode: true,
      focusedNote: { footnoteId: 'n1', noteOffset: 0, bias: 'start', selection: null },
      noteEditSession: { hostFrame: byId('t-c') } as unknown as RulerExtentManager['noteEditSession'],
    });
    expect(idsOf(manager)).toEqual(['f-c']);
  });

  it('이미지 편집 모드에서는 포커스된 이미지의 프레임만 반환한다', () => {
    mountDom();
    const selectedLayouts = [byId('f-a')] as unknown as RulerExtentManager['selectedLayouts'];
    expect(idsOf(makeManager({ imageEditMode: true, focusedImage: byId('img'), selectedLayouts }))).toEqual(['f-img']);
  });
});

describe('computeRulerFrameExtents', () => {
  const top = new DOMRect(20, 0, 500, 20);
  const left = new DOMRect(0, 20, 20, 400);

  it('화면 사각형을 각 눈금자 로컬 좌표로 투영한다', () => {
    expect(computeRulerFrameExtents([new DOMRect(120, 70, 80, 30)], top, left)).toEqual({
      x: [{ startPx: 100, endPx: 180 }],
      y: [{ startPx: 50, endPx: 80 }],
    });
  });

  it('숨김 프레임과 트랙 밖 구간을 제외하고 같은 구간은 합친다', () => {
    const result = computeRulerFrameExtents(
      [new DOMRect(0, 0, 0, 0), new DOMRect(120, 70, 80, 30), new DOMRect(120, 900, 80, 30)],
      top,
      left,
    );
    expect(result.x).toEqual([{ startPx: 100, endPx: 180 }]);
    expect(result.y).toEqual([{ startPx: 50, endPx: 80 }]);
  });
});

describe('computeRulerExtentRegions', () => {
  it('떨어진 프레임은 각자의 시작점을 원점으로 쓴다', () => {
    expect(computeRulerExtentRegions([{ startPx: 200, endPx: 260 }, { startPx: 10, endPx: 90 }])).toEqual([
      { originPx: 10, startPx: 10, endPx: 90 },
      { originPx: 200, startPx: 200, endPx: 260 },
    ]);
  });

  it('겹치면 나중에 시작한 프레임이 우선하고, 끝나면 바깥 프레임 좌표로 돌아간다', () => {
    expect(computeRulerExtentRegions([{ startPx: 0, endPx: 300 }, { startPx: 100, endPx: 200 }])).toEqual([
      { originPx: 0, startPx: 0, endPx: 100 },
      { originPx: 100, startPx: 100, endPx: 200 },
      { originPx: 0, startPx: 200, endPx: 300 },
    ]);
  });
});

describe('useRulerFrameExtents', () => {
  it('선택·드래그 프리뷰 이벤트마다 갱신하고 비활성화하면 비운다', () => {
    mountDom();
    const frames: FrameRequestCallback[] = [];
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => frames.push(cb));
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});
    const flush = (): void => act(() => frames.splice(0).forEach((cb) => cb(0)));

    const listeners = new Map<string, Set<() => void>>();
    const state = makeManager();
    const manager = Object.assign(state, {
      addEventListener: (type: EditManagerEventType, fn: () => void) => {
        listeners.set(type, (listeners.get(type) ?? new Set()).add(fn));
      },
      removeEventListener: (type: EditManagerEventType, fn: () => void) => {
        listeners.get(type)?.delete(fn);
      },
    }) as unknown as EditManager;
    const emit = (type: EditManagerEventType): void => {
      listeners.get(type)?.forEach((fn) => fn());
      flush();
    };

    let latest: RulerFrameExtents = { x: [], y: [] };
    const Harness = ({ enabled }: { enabled: boolean }): React.ReactElement => {
      const topRef = React.useRef<HTMLDivElement>(null);
      const leftRef = React.useRef<HTMLDivElement>(null);
      const scrollRef = React.useRef<HTMLDivElement>(null);
      latest = useRulerFrameExtents({
        enabled,
        manager,
        topRulerRef: topRef,
        leftRulerRef: leftRef,
        scrollRef,
        previewScale: 1,
        documentData: null,
      });
      return <><div ref={topRef} data-t="top" /><div ref={leftRef} data-t="left" /><div ref={scrollRef} /></>;
    };
    const { container, rerender } = render(<Harness enabled />);
    vi.spyOn(container.querySelector('[data-t="top"]')!, 'getBoundingClientRect').mockReturnValue(new DOMRect(20, 0, 500, 20));
    vi.spyOn(container.querySelector('[data-t="left"]')!, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 20, 20, 400));
    const frameRect = vi.spyOn(byId<HTMLElement>('f-a'), 'getBoundingClientRect').mockReturnValue(new DOMRect(120, 70, 80, 30));
    flush();
    expect(latest.x).toEqual([]);

    Object.assign(state, { selectedLayouts: [byId('f-a')] });
    emit('layoutSelectionChange');
    expect(latest).toEqual({ x: [{ startPx: 100, endPx: 180 }], y: [{ startPx: 50, endPx: 80 }] });

    frameRect.mockReturnValue(new DOMRect(130, 70, 80, 30));
    emit('layoutPreview');
    expect(latest.x).toEqual([{ startPx: 110, endPx: 190 }]);

    rerender(<Harness enabled={false} />);
    expect(latest).toEqual({ x: [], y: [] });
    expect([...listeners.values()].every((set) => set.size === 0)).toBe(true);
  });
});

describe('CanvasRuler frameExtents', () => {
  it.each(['x', 'y'] as const)('%s축에 구간 띠와 시작·끝선을 정확한 위치에 그린다', (axis) => {
    const fills: Array<{ alpha: number; rects: number[][] }> = [];
    let rects: number[][] = [];
    const ctx = {
      save: vi.fn(), restore: vi.fn(), scale: vi.fn(), fillRect: vi.fn(),
      moveTo: vi.fn(), lineTo: vi.fn(), stroke: vi.fn(),
      beginPath: vi.fn(() => { rects = []; }),
      rect: vi.fn((...r: number[]) => rects.push(r)),
      fill: vi.fn(() => fills.push({ alpha: ctx.globalAlpha, rects })),
      globalAlpha: 1, fillStyle: '', strokeStyle: '', lineWidth: 1,
    };
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockReturnValue(ctx as unknown as CanvasRenderingContext2D & GPUCanvasContext);
    vi.spyOn(HTMLCanvasElement.prototype, 'getBoundingClientRect')
      .mockReturnValue(axis === 'x' ? new DOMRect(0, 0, 500, 20) : new DOMRect(0, 0, 20, 500));

    render(<CanvasRuler axis={axis} segments={[]} showGuides={false} frameExtents={[{ startPx: 100, endPx: 180 }]} />);

    const span = (start: number, length: number): number[] =>
      axis === 'x' ? [start, 0, length, 20] : [0, start, 20, length];
    expect(fills).toEqual([
      { alpha: 0.25, rects: [span(100, 80)] },
      { alpha: 1, rects: [span(100, 2), span(178, 2)] },
    ]);
  });

  it('프레임 구간의 눈금 숫자를 프레임 시작점 0부터 다시 매긴다', () => {
    const labels: Array<{ text: string; x: number; clip: number[] }> = [];
    const refills: number[][] = [];
    let rect: number[] = [];
    let clip: number[] = [];
    const ctx = {
      save: vi.fn(), restore: vi.fn(), scale: vi.fn(), beginPath: vi.fn(),
      moveTo: vi.fn(), lineTo: vi.fn(), stroke: vi.fn(), fill: vi.fn(),
      rect: vi.fn((...r: number[]) => { rect = r; }),
      clip: vi.fn(() => { clip = rect; }),
      fillRect: vi.fn((...r: number[]) => refills.push(r)),
      fillText: vi.fn((text: string, x: number) => labels.push({ text, x, clip })),
    };
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockReturnValue(ctx as unknown as CanvasRenderingContext2D & GPUCanvasContext);
    vi.spyOn(HTMLCanvasElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 500, 20));

    // 면 0mm = 40px, 2px/mm. 프레임은 면 좌표 35mm(110px) ~ 95mm(230px).
    render(
      <CanvasRuler
        axis="x"
        segments={[{
          pageId: 'p', originPx: 40, pxPerMm: 2, startMm: 0, endMm: 200,
          clipStartPx: 40, clipEndPx: 440, trimLengthMm: 200, guides: [],
        }]}
        showGuides={false}
        frameExtents={[{ startPx: 110, endPx: 230 }]}
      />,
    );

    // 면 눈금을 덮고(refill) 프레임 구간 안으로 클리핑해 0, 50mm를 다시 쓴다.
    expect(refills).toContainEqual([110, 0, 120, 20]);
    const frameLabels = labels.filter((label) => label.clip[0] === 110 && label.clip[2] === 120);
    expect(frameLabels.slice(0, 2).map(({ text, x }) => ({ text, x }))).toEqual([
      { text: '0', x: 112 },
      { text: '50', x: 212 },
    ]);
  });
});
