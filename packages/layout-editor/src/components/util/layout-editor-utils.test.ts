import { describe, it, expect } from 'vitest';
import {
  applyRoleToDocumentData,
  collectUserLockedFrameIds,
  resolveEditableRootId,
  stripRoleForcedLocks,
} from '../util/layout-editor-utils';
import type { DocumentData, FrameData, PageData, FrameRole } from 'layout-element/react';

/**
 * 테스트용 프레임 픽스처.
 *
 * @param id - 프레임 식별자
 * @param role - 프레임 역할 (기본값 'none')
 * @param lock - 잠금 여부 (기존 lock 상태 시뮬레이션)
 * @returns 최소 필드만 갖춘 FrameData
 */
const makeFrame = (id: string, role: FrameRole = 'none', lock = false): FrameData => ({
  type: 'frame',
  id,
  role,
  position: 'static',
  left: 0,
  top: 0,
  width: 2,
  height: 10,
  ...(lock && { lock: true }),
});

/** 테스트용 페이지 픽스처 공통 지오메트리. */
const PAGE_BASE = {
  width: 391,
  height: 545,
  columns: 6,
  gap: 5,
  paragraphStyle: {},
  textStyle: {},
};

/**
 * 테스트용 문서 픽스처.
 *
 * @param pages - 페이지 배열
 * @returns 최소 필드만 갖춘 DocumentData
 */
const makeDoc = (pages: PageData[]): DocumentData => ({
  id: 'doc-1',
  width: 391,
  height: 545,
  columns: 6,
  gap: 5,
  paragraphStyle: {},
  textStyle: {},
  pages,
});

describe('applyRoleToDocumentData — 다중 페이지 보존', () => {
  it('role: layout — 3페이지 문서의 페이지 수·순서를 그대로 유지한다', () => {
    const threePage = makeDoc([
      { ...PAGE_BASE, pageNumber: 1, children: [makeFrame('f1'), makeFrame('f2', 'ad')] },
      { ...PAGE_BASE, pageNumber: 2, children: [makeFrame('f3')] },
      { ...PAGE_BASE, pageNumber: 3, children: [makeFrame('f4', 'header')] },
    ]);

    const applied = applyRoleToDocumentData(threePage, 'layout');

    expect(applied.pages?.length).toBe(3);
    expect(applied.pages?.map((page) => page.pageNumber)).toEqual([1, 2, 3]);
  });

  it('role: layout — 보호된 역할은 강제 잠금, 일반 프레임은 저장된 잠금을 유지한다 (모든 페이지)', () => {
    const twoPage = makeDoc([
      { ...PAGE_BASE, pageNumber: 1, children: [makeFrame('f1'), makeFrame('f2', 'ad', true)] },
      { ...PAGE_BASE, pageNumber: 2, children: [makeFrame('f3', 'header'), makeFrame('f4', 'none', true)] },
    ]);

    const applied = applyRoleToDocumentData(twoPage, 'layout');

    const page1 = applied.pages?.[0]?.children ?? [];
    const page2 = applied.pages?.[1]?.children ?? [];
    expect(page1.find((c) => c.id === 'f1')?.lock).toBeUndefined();
    expect(page1.find((c) => c.id === 'f2')?.lock).toBe(true);
    expect(page2.find((c) => c.id === 'f3')?.lock).toBe(true);
    expect(page2.find((c) => c.id === 'f4')?.lock).toBe(true);
  });

  it('role: layout — 비보호 프레임의 중첩 자식 잠금도 보존한다', () => {
    const nested: FrameData = {
      ...makeFrame('box', 'none', true),
      children: [makeFrame('inner', 'body', true)],
    };
    const applied = applyRoleToDocumentData(makeDoc([
      { ...PAGE_BASE, pageNumber: 1, children: [nested] },
    ]), 'layout');

    const box = applied.pages?.[0]?.children?.[0];
    expect(box?.lock).toBe(true);
    expect((box?.children as FrameData[] | undefined)?.[0]?.lock).toBe(true);
  });

  it('role: layout — 저장된 false(키 부재)는 강제 잠금을 만들지 않는다', () => {
    const applied = applyRoleToDocumentData(makeDoc([
      { ...PAGE_BASE, pageNumber: 1, children: [makeFrame('body', 'body')] },
    ]), 'layout');
    expect(applied.pages?.[0]?.children?.[0]?.lock).toBeUndefined();
  });

  it('role: viewer — 모든 페이지의 모든 프레임을 잠근다', () => {
    const twoPage = makeDoc([
      { ...PAGE_BASE, pageNumber: 1, children: [makeFrame('f1')] },
      { ...PAGE_BASE, pageNumber: 2, children: [makeFrame('f2')] },
    ]);

    const applied = applyRoleToDocumentData(twoPage, 'viewer');

    for (const page of applied.pages ?? []) {
      for (const child of page.children ?? []) {
        expect(child.lock).toBe(true);
      }
    }
  });

  it('role: header — 각 페이지에서 header 프레임만 남기고 페이지는 유지한다', () => {
    const twoPage = makeDoc([
      { ...PAGE_BASE, pageNumber: 1, children: [makeFrame('f1'), makeFrame('h1', 'header')] },
      { ...PAGE_BASE, pageNumber: 2, children: [makeFrame('f2'), makeFrame('h2', 'header')] },
    ]);

    const applied = applyRoleToDocumentData(twoPage, 'header');

    expect(applied.pages?.length).toBe(2);
    expect((applied.pages?.[0]?.children ?? []).map((c) => c.id)).toEqual(['h1']);
    expect((applied.pages?.[1]?.children ?? []).map((c) => c.id)).toEqual(['h2']);
  });

  it('role: header — header 프레임의 저장된 잠금은 유지한다', () => {
    const applied = applyRoleToDocumentData(makeDoc([
      { ...PAGE_BASE, pageNumber: 1, children: [makeFrame('h1', 'header', true)] },
    ]), 'header');
    expect(applied.pages?.[0]?.children?.[0]?.lock).toBe(true);
  });

  it('role: ad — 2번째 페이지의 ad 프레임도 유지한다', () => {
    const twoPage = makeDoc([
      { ...PAGE_BASE, pageNumber: 1, children: [makeFrame('a1', 'ad')] },
      { ...PAGE_BASE, pageNumber: 2, children: [makeFrame('n1'), makeFrame('a2', 'ad', true)] },
    ]);

    const applied = applyRoleToDocumentData(twoPage, 'ad');

    expect(applied.pages?.length).toBe(2);
    expect((applied.pages?.[1]?.children ?? []).map((c) => c.id)).toEqual(['a2']);
    expect(applied.pages?.[1]?.children?.[0]?.lock).toBe(true);
  });

  it('단일 페이지 문서는 기존 동작과 동일하게 처리된다', () => {
    const single = makeDoc([{ ...PAGE_BASE, pageNumber: 1, children: [makeFrame('f1')] }]);

    const applied = applyRoleToDocumentData(single, 'layout');

    expect(applied.pages?.length).toBe(1);
    expect((applied.pages?.[0]?.children ?? []).length).toBe(1);
  });

  it('pages가 없는 문서는 빈 pages를 반환한다', () => {
    const noPages = makeDoc([]);
    const applied = applyRoleToDocumentData(noPages, 'layout');
    expect(applied.pages).toEqual([]);
  });

  it('프레임 children이 단일 콘텐츠 객체(레거시 수작업 형태)여도 유지된다', () => {
    const frameWithContent: FrameData = {
      ...makeFrame('f1'),
      children: { type: 'text-frame', content: ['본문'], column: 1, gap: 0 },
    };
    const single = makeDoc([{ ...PAGE_BASE, pageNumber: 1, children: [frameWithContent] }]);

    const applied = applyRoleToDocumentData(single, 'layout');

    const child = applied.pages?.[0]?.children?.[0];
    expect(child?.children).toEqual({ type: 'text-frame', content: ['본문'], column: 1, gap: 0 });
  });
});

describe('stripRoleForcedLocks — 저장 경계에서 강제 잠금만 제거', () => {
  const adWithChild = (): FrameData => ({
    ...makeFrame('ad', 'ad', true),
    children: [makeFrame('ad-child', 'body', true)],
  });

  it('layout 저장: ad 서브트리 강제 잠금은 제거하고 body 사용자 잠금은 유지한다', () => {
    const children = stripRoleForcedLocks([adWithChild(), makeFrame('body', 'body', true)], 'layout');
    const ad = children.find((c) => c.id === 'ad');
    const body = children.find((c) => c.id === 'body');
    expect(ad?.lock).toBeUndefined();
    expect((ad?.children as FrameData[] | undefined)?.[0]?.lock).toBeUndefined();
    expect(body?.lock).toBe(true);
  });

  it('layout 저장: applyRole이 강제하지 않는 중첩 ad의 잠금은 사용자 잠금으로 보존한다', () => {
    const parent: FrameData = {
      ...makeFrame('box', 'body', true),
      children: [makeFrame('nested-ad', 'ad', true)],
    };
    const [box] = stripRoleForcedLocks([parent], 'layout');
    expect(box?.lock).toBe(true);
    expect((box?.children as FrameData[] | undefined)?.[0]?.lock).toBe(true);
  });

  it('viewer 저장: 전 프레임 잠금을 제거한다', () => {
    const children = stripRoleForcedLocks([makeFrame('a', 'body', true)], 'viewer');
    expect(children[0]?.lock).toBeUndefined();
  });

  it('header/ad 역할: 강제 잠금이 없으므로 원본을 그대로 둔다', () => {
    const children = [makeFrame('h', 'header', true)];
    expect(stripRoleForcedLocks(children, 'header')).toBe(children);
  });

  it('layout 저장: 강제 대상 안의 원래 사용자 잠금은 preserveLockIds로 복원한다', () => {
    const children = stripRoleForcedLocks(
      [adWithChild(), makeFrame('body', 'body', true)],
      'layout',
      new Set(['ad']),
    );
    const ad = children.find((c) => c.id === 'ad');
    expect(ad?.lock).toBe(true);
    expect((ad?.children as FrameData[] | undefined)?.[0]?.lock).toBeUndefined();
  });

  it('viewer 저장: 원본 사용자 잠금만 남고 강제 전체 잠금은 기록되지 않는다', () => {
    const children = [makeFrame('a', 'body', true), makeFrame('b', 'body')];
    const stripped = stripRoleForcedLocks(children, 'viewer');
    expect(stripped[0]).not.toHaveProperty('lock');
    expect(stripped[1]).not.toHaveProperty('lock');

    const preserved = stripRoleForcedLocks(children, 'viewer', new Set(['a']));
    expect(preserved.find((c) => c.id === 'a')?.lock).toBe(true);
    expect(preserved.find((c) => c.id === 'b')?.lock).toBeUndefined();
  });
});

describe('collectUserLockedFrameIds — 역할 적용 전 원본 잠금 수집', () => {
  it('중첩 프레임의 사용자 잠금 id까지 수집한다', () => {
    const nested: FrameData = {
      ...makeFrame('box', 'body'),
      children: [makeFrame('inner', 'body', true), makeFrame('plain', 'body')],
    };
    const ids = collectUserLockedFrameIds([makeFrame('top', 'body', true), nested]);
    expect([...ids].sort()).toEqual(['inner', 'top']);
  });
});

describe('resolveEditableRootId — 다중 페이지 탐색', () => {
  it('role: header — header 프레임이 2번째 페이지에 있어도 찾는다', () => {
    const twoPage = makeDoc([
      { ...PAGE_BASE, pageNumber: 1, children: [makeFrame('f1')] },
      { ...PAGE_BASE, pageNumber: 2, children: [makeFrame('h2', 'header')] },
    ]);

    expect(resolveEditableRootId(twoPage, 'header')).toBe('h2');
  });

  it('role: header — role 프레임이 없으면 문서 id를 반환한다', () => {
    const single = makeDoc([{ ...PAGE_BASE, pageNumber: 1, children: [makeFrame('f1')] }]);

    expect(resolveEditableRootId(single, 'header')).toBe('doc-1');
  });

  it('role: layout — 문서 id를 반환한다', () => {
    const single = makeDoc([{ ...PAGE_BASE, pageNumber: 1, children: [makeFrame('f1')] }]);

    expect(resolveEditableRootId(single, 'layout')).toBe('doc-1');
  });
});