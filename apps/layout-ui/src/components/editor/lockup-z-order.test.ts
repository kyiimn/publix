import { beforeAll, describe, expect, it } from 'vitest';
import { LayoutFrameElement, LayoutPageElement } from 'layout-element/react';
import { applyZIndexOrderChange } from './layout-editor-utils';

type FrameSpec = {
  id: string;
  z: number;
  lockupId?: string;
  lock?: boolean;
};

/**
 * z-order 테스트용 페이지/프레임을 생성한다.
 *
 * @param specs - 프레임 사양 목록
 * @returns 페이지와 프레임 요소 배열
 * @throws 없음
 */
const makePage = (specs: readonly FrameSpec[]): { page: LayoutPageElement; frames: LayoutFrameElement[] } => {
  const page = document.createElement('x-layout-page') as LayoutPageElement;
  const frames = specs.map((spec) => {
    const frame = document.createElement('x-layout-frame') as LayoutFrameElement;
    frame.id = spec.id;
    frame.zIndex = spec.z;
    if (spec.lockupId) {
      (frame as LayoutFrameElement & { lockupId?: string }).lockupId = spec.lockupId;
    }
    if (spec.lock) frame.lock = true;
    page.appendChild(frame);
    return frame;
  });
  return { page, frames };
};

/**
 * 프레임 z-index를 id 순서로 반환한다.
 *
 * @param frames - 프레임 배열
 * @returns id → zIndex
 * @throws 없음
 */
const zMap = (frames: readonly LayoutFrameElement[]): Record<string, number> =>
  Object.fromEntries(frames.map(frame => [frame.id, frame.zIndex]));

beforeAll(() => {
  if (!customElements.get('x-layout-page')) customElements.define('x-layout-page', LayoutPageElement);
  if (!customElements.get('x-layout-frame')) customElements.define('x-layout-frame', LayoutFrameElement);
});

describe('applyZIndexOrderChange — lockup 유닛 원자성', () => {
  it('lockup 선택 bring-to-front는 멤버 전원에 동일 z를 부여한다', () => {
    const { frames } = makePage([
      { id: 'a', z: 1, lockupId: 'L' },
      { id: 'b', z: 1, lockupId: 'L' },
      { id: 'c', z: 3 },
    ]);
    const [a, b] = frames as [LayoutFrameElement, LayoutFrameElement, LayoutFrameElement];

    applyZIndexOrderChange([a!, b!], 'bring-to-front');

    expect(zMap(frames)).toEqual({ a: 4, b: 4, c: 3 });
  });

  it('일반 프레임 bring-forward가 인접 lockup의 z를 찢지 않는다', () => {
    const { frames } = makePage([
      { id: 'a', z: 5, lockupId: 'L' },
      { id: 'b', z: 5, lockupId: 'L' },
      { id: 'c', z: 3 },
    ]);
    const c = frames[2]!;

    applyZIndexOrderChange([c], 'bring-forward');

    expect(zMap(frames)).toEqual({ a: 3, b: 3, c: 5 });
  });

  it('일반 프레임 send-backward가 인접 lockup의 z를 찢지 않는다', () => {
    const { frames } = makePage([
      { id: 'a', z: 1, lockupId: 'L' },
      { id: 'b', z: 1, lockupId: 'L' },
      { id: 'c', z: 3 },
    ]);
    const c = frames[2]!;

    applyZIndexOrderChange([c], 'send-backward');

    expect(zMap(frames)).toEqual({ a: 3, b: 3, c: 1 });
  });

  it('lockup + 일반 프레임 혼합 선택은 z 재정렬을 적용하지 않는다', () => {
    const { frames } = makePage([
      { id: 'a', z: 1, lockupId: 'L' },
      { id: 'b', z: 1, lockupId: 'L' },
      { id: 'c', z: 3 },
    ]);
    const [a, , c] = frames as [LayoutFrameElement, LayoutFrameElement, LayoutFrameElement];

    applyZIndexOrderChange([a!, c!], 'bring-to-front');

    expect(zMap(frames)).toEqual({ a: 1, b: 1, c: 3 });
  });

  it('lockup 부분 선택은 z 재정렬을 적용하지 않는다', () => {
    const { frames } = makePage([
      { id: 'a', z: 1, lockupId: 'L' },
      { id: 'b', z: 1, lockupId: 'L' },
      { id: 'c', z: 3 },
    ]);
    const a = frames[0]!;

    applyZIndexOrderChange([a], 'bring-to-front');

    expect(zMap(frames)).toEqual({ a: 1, b: 1, c: 3 });
  });
});
