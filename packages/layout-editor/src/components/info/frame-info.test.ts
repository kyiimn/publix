import { afterEach, describe, expect, it, vi } from 'vitest';
import { LayoutFrameElement } from 'layout-element';
import { readInfoFrameSize, readInfoPointer, resolveInfoFrames } from './frame-info';

type FramePatch = {
  position?: 'static' | 'absolute'; width?: number; height?: number;
  absWidth?: number; absHeight?: number; shape?: string; role?: string; rotation?: number; engine?: unknown;
};

/** 엔진 없이 읽기 대상 속성만 덮어쓴 실제 프레임 요소. */
const makeFrame = (patch: FramePatch): LayoutFrameElement => {
  const frame = document.createElement('x-layout-frame') as LayoutFrameElement;
  for (const [key, value] of Object.entries(patch)) Object.defineProperty(frame, key, { value });
  return frame;
};

type PointerManager = Parameters<typeof readInfoPointer>[0];
const makeManager = (patch: Partial<PointerManager> = {}): PointerManager => ({
  textEditMode: false, imageEditMode: false, focusedTextFrame: null, focusedNote: null,
  noteEditSession: null, focusedImage: null, selectedLayouts: [],
  getStories: () => [], getTableStories: () => [],
  resolvePageAtPoint: () => null,
  screenPxToMm: (px) => px / 2,
  ...patch,
});

afterEach(() => {
  document.body.innerHTML = '';
});

describe('resolveInfoFrames', () => {
  it('선택 모드는 선택 프레임 전부, 편집 모드는 포커스 프레임 하나만 반환한다', () => {
    const a = makeFrame({});
    const b = makeFrame({});
    const text = document.createElement('x-layout-text-frame');
    a.appendChild(text);
    const selectedLayouts = [a, b] as unknown as PointerManager['selectedLayouts'];
    const focusedTextFrame = text as unknown as PointerManager['focusedTextFrame'];
    expect(resolveInfoFrames(makeManager({ selectedLayouts }))).toEqual([a, b]);
    expect(resolveInfoFrames(makeManager({ selectedLayouts, textEditMode: true, focusedTextFrame }))).toEqual([a]);
    expect(resolveInfoFrames(makeManager({ selectedLayouts, textEditMode: true }))).toEqual([]);
  });
});

describe('readInfoFrameSize', () => {
  it('정적 프레임도 mm 크기를 읽고 단·행을 함께 낸다', () => {
    const frame = makeFrame({ position: 'static', width: 2, height: 10, absWidth: 85, absHeight: 49, role: 'body' });
    expect(readInfoFrameSize([frame])).toEqual({
      count: 1, widthMm: 85, heightMm: 49, grid: { columns: 2, lines: 10 }, isLine: false, role: 'body', rotationDeg: 0,
    });
  });

  it('여러 프레임의 값·역할이 다르면 그 값만 null이고, 절대 배치가 섞이면 단·행을 내지 않는다', () => {
    const frames = [
      makeFrame({ position: 'static', width: 2, height: 10, absWidth: 85, absHeight: 49, role: 'body' }),
      makeFrame({ position: 'absolute', width: 85, height: 30, absWidth: 85.0000001, absHeight: 30, role: 'image' }),
    ];
    expect(readInfoFrameSize(frames)).toEqual({
      count: 2, widthMm: 85, heightMm: null, grid: null, isLine: false, role: null, rotationDeg: 0,
    });
    expect(readInfoFrameSize([])).toBeNull();
  });

  it('회전 각도를 읽되 회전 중에는 프리뷰 값을 쓰고, 값이 다르면 null이다', () => {
    const frame = makeFrame({ position: 'absolute', absWidth: 85, absHeight: 49, rotation: 15 });
    expect(readInfoFrameSize([frame])?.rotationDeg).toBe(15);
    const preview = { target: frame, position: 'absolute' as const, left: 0, top: 0, width: 120, height: 60, rotation: 22.5 };
    expect(readInfoFrameSize([frame], preview)).toEqual({
      count: 1, widthMm: 120, heightMm: 60, grid: null, isLine: false, role: 'none', rotationDeg: 22.5,
    });
    expect(readInfoFrameSize([frame, makeFrame({ rotation: 30 })])?.rotationDeg).toBeNull();
    // preview.rotation 미지정 시 프레임 각도 유지, 다른 대상 프리뷰는 무시
    expect(readInfoFrameSize([frame], { ...preview, rotation: undefined })?.rotationDeg).toBe(15);
    expect(readInfoFrameSize([frame], { ...preview, target: makeFrame({}) })).toEqual({
      count: 1, widthMm: 85, heightMm: 49, grid: null, isLine: false, role: 'none', rotationDeg: 15,
    });
  });

  it('각도 -0·360 배수·비유한 값은 0으로 정규화하고, isLine은 모두 직선일 때만 true다', () => {
    for (const rotation of [-0, -0.001, 360, -360, 359.999, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      expect(Object.is(readInfoFrameSize([makeFrame({ rotation })])?.rotationDeg, 0)).toBe(true);
    }
    const line = makeFrame({ shape: 'line', absWidth: 50, absHeight: 0 });
    const rect = makeFrame({ shape: 'rect', absWidth: 50, absHeight: 20 });
    expect(readInfoFrameSize([line])?.isLine).toBe(true);
    expect(readInfoFrameSize([line, makeFrame({ shape: 'line' })])?.isLine).toBe(true);
    expect(readInfoFrameSize([line, rect])?.isLine).toBe(false);
  });

  it('걸침 정적 프레임은 총단수를 쓴다', () => {
    const frame = makeFrame({
      position: 'static', width: 1, height: 5, absWidth: 170, absHeight: 24,
      engine: { crossPageSpan: { totalColumns: 3 } },
    });
    expect(readInfoFrameSize([frame])?.grid).toEqual({ columns: 3, lines: 5 });
  });

  it('미커밋 layoutPreview가 있으면 정적 프레임의 단·행 수에 프리뷰 값을 반영한다', () => {
    const frame = makeFrame({
      position: 'static', width: 1, height: 5, absWidth: 170, absHeight: 44,
      engine: { crossPageSpan: { totalColumns: 3 } },
    });
    const preview = { target: frame, position: 'static' as const, left: 0, top: 0, width: 4, height: 9 };
    expect(readInfoFrameSize([frame], preview)?.grid).toEqual({ columns: 4, lines: 9 });
    const otherFrame = makeFrame({});
    expect(readInfoFrameSize([frame], { ...preview, target: otherFrame })?.grid).toEqual({ columns: 3, lines: 5 });
  });
});

describe('readInfoPointer', () => {
  const mount = (frame: LayoutFrameElement): HTMLElement => {
    const page = document.createElement('x-layout-page');
    page.id = 'p1';
    vi.spyOn(page, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 50, 400, 600));
    vi.spyOn(frame, 'getBoundingClientRect').mockReturnValue(new DOMRect(140, 90, 100, 60));
    page.append(frame);
    return page;
  };
  const managerFor = (page: HTMLElement): PointerManager =>
    makeManager({ resolvePageAtPoint: () => page as ReturnType<PointerManager['resolvePageAtPoint']> });

  it('면 원점과 프레임 바깥 모서리 원점 기준 mm를 낸다', () => {
    const frame = makeFrame({});
    const page = mount(frame);
    expect(readInfoPointer(managerFor(page), [frame], 160, 100)).toEqual({
      pageId: 'p1', page: { xMm: 30, yMm: 25 }, frame: { xMm: 10, yMm: 5 },
    });
  });

  it('회전 프레임은 회전된 축을 따른다', () => {
    // 프레임 원점 (20,20)mm을 중심으로 90° 회전: 지면 +Y가 프레임 +X다.
    const frame = makeFrame({
      engine: { absTransformS: { a: 0, b: 1, c: -1, d: 0, e: 40, f: 0 }, absRect: { absLeft: 20, absTop: 20 } },
    });
    const page = mount(frame);
    const pointer = readInfoPointer(managerFor(page), [frame], 100 + 15 * 2, 50 + 30 * 2);
    expect(pointer?.frame?.xMm).toBeCloseTo(10, 5);
    expect(pointer?.frame?.yMm).toBeCloseTo(5, 5);
  });

  it('프레임이 여럿이면 프레임 좌표가, 면 밖이면 전체가 null이다', () => {
    const frame = makeFrame({});
    const page = mount(frame);
    expect(readInfoPointer(managerFor(page), [frame, makeFrame({})], 160, 100)?.frame).toBeNull();
    expect(readInfoPointer(makeManager(), [frame], 0, 0)).toBeNull();
  });
});
