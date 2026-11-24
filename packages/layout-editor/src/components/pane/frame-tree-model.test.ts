import { describe, expect, it } from 'vitest';
import type {
  CrossPageInboundEntry,
  DocumentData,
  FrameData,
  ImageData,
  LockupData,
  PageData,
  TableData,
} from 'layout-element/react';
import { type LayoutEditorRole } from '../frame/frame-role';
import {
  buildFrameTreeModel,
  computeSubtreeSig,
  deriveContentType,
  diffFlashTargets,
  flattenVisibleRows,
  isTreeNodeExpanded,
  type FrameTreeModel,
  type FrameTreeNode,
} from './frame-tree-model';
import { FRAME_TREE_TEXT_PREVIEW_MAX } from './frame-tree-constants';

/**
 * 프레임 트리 모델 순수 함수 테스트 (§12.1 케이스 1–16).
 *
 * DOM 없이 모델 파생·정렬·서명·플래시·평탄화를 검증한다.
 *
 * @file src/components/pane/frame-tree-model.test.ts
 */

const frame = (overrides: Partial<FrameData> & { id: string }): FrameData => ({
  type: 'frame',
  left: 0,
  top: 0,
  width: 1,
  height: 1,
  ...overrides,
});

const page = (id: string, pageNumber: number, children: FrameData[]): PageData => ({
  id,
  pageNumber,
  width: 100,
  height: 100,
  columns: 2,
  gap: 1,
  paragraphStyle: {},
  textStyle: {},
  children,
});

const documentOf = (pages: PageData[], lockups?: LockupData[]): DocumentData => ({
  pages,
  width: 100,
  height: 100,
  columns: 2,
  gap: 1,
  paragraphStyle: {},
  textStyle: {},
  ...(lockups === undefined ? {} : { lockups }),
});

const inboundEntry = (
  overrides: {
    frameId: string;
    ownerPageNumber: number;
    zIndex: number;
    contentType?: 'text-frame' | 'image' | 'table' | null;
  },
): CrossPageInboundEntry => ({
  frameId: overrides.frameId,
  ownerPageNumber: overrides.ownerPageNumber,
  zIndex: overrides.zIndex,
  contentType: overrides.contentType === undefined ? 'text-frame' : overrides.contentType,
  textWrapMode: 'none',
  renderRectLocal: { left: 0, top: 0, width: 10, height: 10 },
  renderRectOwner: { left: 0, top: 0, width: 10, height: 10 },
} as unknown as CrossPageInboundEntry);

const modelOf = (pageData: DocumentData, focusedPageId: string | null): FrameTreeModel =>
  buildFrameTreeModel({ pageData, focusedPageId, inbound: [] });

/**
 * 편집 모드가 주어진 모델 — 역할 기반 강제 잠금 판정용.
 *
 * @param pageData - 문서 데이터
 * @param focusedPageId - 포커스 면 id
 * @param editorRole - 편집 모드
 * @returns 파생 모델
 * @throws 없음
 */
const modelWithRole = (
  pageData: DocumentData,
  focusedPageId: string | null,
  editorRole: LayoutEditorRole,
): FrameTreeModel => buildFrameTreeModel({ pageData, focusedPageId, inbound: [], editorRole });

const byId = (nodes: readonly FrameTreeNode[], frameId: string): FrameTreeNode | undefined =>
  nodes.find((node) => node.frameId === frameId);

describe('buildFrameTreeModel', () => {
  it('1. pageData undefined / 미발견 면 → 빈 모델', () => {
    expect(buildFrameTreeModel({ pageData: undefined, focusedPageId: 'p1', inbound: [] }).roots).toEqual([]);
    const empty = modelOf(documentOf([page('p1', 1, [])]), 'missing');
    expect(empty).toEqual({ focusedPageId: 'missing', roots: [] });
  });

  it('2. 텍스트 프레임 1개 → label 매핑', () => {
    const textFrame = frame({
      id: 'a',
      role: 'body',
      children: { type: 'text-frame', content: '본문' },
    });
    const model = modelOf(documentOf([page('p1', 1, [textFrame])]), 'p1');
    expect(model.roots).toHaveLength(1);
    expect(model.roots[0]!.contentType).toBe('text-frame');
    expect(model.roots[0]!.label).toBe('본문');
  });

  it('3. zIndex 0/5/2 → renderZ 내림차순', () => {
    const model = modelOf(documentOf([page('p1', 1, [
      frame({ id: 'a', zIndex: 0 }),
      frame({ id: 'b', zIndex: 5 }),
      frame({ id: 'c', zIndex: 2 }),
    ])]), 'p1');
    expect(model.roots.map((node) => node.frameId)).toEqual(['b', 'c', 'a']);
  });

  it('4. 동률 z 3개 → children 배열 역순', () => {
    const model = modelOf(documentOf([page('p1', 1, [
      frame({ id: 'a', zIndex: 3 }),
      frame({ id: 'b', zIndex: 3 }),
      frame({ id: 'c', zIndex: 3 }),
    ])]), 'p1');
    expect(model.roots.map((node) => node.frameId)).toEqual(['c', 'b', 'a']);
  });

  it('5. role ad/header → renderZ 91000/91001로 최상단', () => {
    const model = modelOf(documentOf([page('p1', 1, [
      frame({ id: 'body', zIndex: 40 }),
      frame({ id: 'ad', role: 'ad' }),
      frame({ id: 'header', role: 'header' }),
    ])]), 'p1');
    expect(model.roots.map((node) => node.frameId)).toEqual(['header', 'ad', 'body']);
    expect(model.roots[0]!.renderZ).toBe(91001);
    expect(model.roots[1]!.renderZ).toBe(91000);
  });

  it('6. lockup(멤버 3) → 유닛 1노드, memberIds 순서, shared z', () => {
    const members = [
      frame({ id: 'a', zIndex: 7, lockupId: 'l1' }),
      frame({ id: 'b', zIndex: 7, lockupId: 'l1' }),
      frame({ id: 'c', zIndex: 7, lockupId: 'l1' }),
    ];
    const lockups: LockupData[] = [{ uid: 'l1', parentId: 'p1', memberIds: ['c', 'a', 'b'] }];
    const model = modelOf(documentOf([page('p1', 1, members)], lockups), 'p1');
    expect(model.roots).toHaveLength(1);
    const lockupNode = model.roots[0]!;
    expect(lockupNode.kind).toBe('lockup');
    expect(lockupNode.frameId).toBe('l1');
    expect(lockupNode.memberFrameIds).toEqual(['c', 'a', 'b']);
    expect(lockupNode.children.map((child) => child.frameId)).toEqual(['c', 'a', 'b']);
    expect(lockupNode.renderZ).toBe(8);
    expect(lockupNode.children.every((child) => child.draggable === false)).toBe(true);
    expect(lockupNode.draggable).toBe(true);
  });

  it('7. 하위 컨테이너 lockup → 해당 컨테이너 계층에만 그룹핑', () => {
    const container = frame({
      id: 'box',
      zIndex: 1,
      children: [
        frame({ id: 'a', lockupId: 'l2' }),
        frame({ id: 'b', lockupId: 'l2' }),
      ],
    });
    const lockups: LockupData[] = [{ uid: 'l2', parentId: 'box', memberIds: ['a', 'b'] }];
    const model = modelOf(documentOf([page('p1', 1, [container])], lockups), 'p1');
    expect(model.roots.map((node) => node.frameId)).toEqual(['box']);
    const box = model.roots[0]!;
    expect(box.children).toHaveLength(1);
    expect(box.children[0]!.kind).toBe('lockup');
    expect(box.children[0]!.frameId).toBe('l2');
  });

  it('8. 고아 lockupId → 일반 frame 노드', () => {
    const model = modelOf(documentOf([page('p1', 1, [
      frame({ id: 'a', lockupId: 'ghost' }),
    ])]), 'p1');
    expect(model.roots[0]!.kind).toBe('frame');
    expect(model.roots[0]!.frameId).toBe('a');
  });

  it('9. 면 직속 crossPage → crossPageOwner=true, destCount 전달', () => {
    const model = modelOf(documentOf([page('p1', 1, [
      frame({ id: 'span', crossPage: { direction: 'next', destCount: 2 } }),
    ])]), 'p1');
    expect(model.roots[0]!.crossPageOwner).toBe(true);
    expect(model.roots[0]!.destCount).toBe(2);
  });

  it('10. 중첩 프레임 crossPage → crossPageOwner=false (D5)', () => {
    const container = frame({
      id: 'box',
      children: [frame({ id: 'inner', crossPage: { direction: 'next', destCount: 1 } })],
    });
    const model = modelOf(documentOf([page('p1', 1, [container])]), 'p1');
    const inner = model.roots[0]!.children[0]!;
    expect(inner.crossPageOwner).toBe(false);
  });

  it('11. span-inbound — 현재면 엔트리 제외, entry.zIndex 정렬', () => {
    const pageData = documentOf([page('p1', 3, [frame({ id: 'own', zIndex: 0 })])]);
    const model = buildFrameTreeModel({
      pageData,
      focusedPageId: 'p1',
      inbound: [
        inboundEntry({ frameId: 'own-span', ownerPageNumber: 3, zIndex: 99 }),
        inboundEntry({ frameId: 'low', ownerPageNumber: 1, zIndex: 5, contentType: 'image' }),
        inboundEntry({ frameId: 'high', ownerPageNumber: 2, zIndex: 9, contentType: null }),
      ],
    });
    const inbound = model.roots.filter((node) => node.kind === 'span-inbound');
    expect(inbound.map((node) => node.frameId)).toEqual(['high', 'low']);
    expect(inbound[0]!.renderZ).toBe(9);
    expect(inbound[0]!.contentType).toBe('empty');
    expect(inbound[1]!.contentType).toBe('image');
    expect(inbound[0]!.ownerPageNumber).toBe(2);
    expect(inbound[0]!.draggable).toBe(false);
  });

  it('12. 컨테이너(children 배열) → container + 하위 재귀', () => {
    const container = frame({
      id: 'box',
      children: [frame({ id: 'inner', children: { type: 'text-frame', content: 'x' } })],
    });
    const model = modelOf(documentOf([page('p1', 1, [container])]), 'p1');
    expect(model.roots[0]!.contentType).toBe('container');
    expect(model.roots[0]!.children[0]!.frameId).toBe('inner');
    expect(model.roots[0]!.children[0]!.contentType).toBe('text-frame');
  });

  it('13. 표/이미지/빈 프레임 contentType', () => {
    const table: TableData = { type: 'table' };
    const image: ImageData = { type: 'image', dpi: 300, url: '' };
    const model = modelOf(documentOf([page('p1', 1, [
      frame({ id: 'table', children: table }),
      frame({ id: 'image', children: image }),
      frame({ id: 'empty' }),
    ])]), 'p1');
    expect(byId(model.roots, 'table')!.contentType).toBe('table');
    expect(byId(model.roots, 'image')!.contentType).toBe('image');
    expect(byId(model.roots, 'empty')!.contentType).toBe('empty');
  });

  it('14. subtreeSig — 하위 추가/순서 변경 시 변화, 무변경 시 동일', () => {
    const container = (children: FrameData[]): FrameData => frame({ id: 'box', children });
    const base = modelOf(documentOf([page('p1', 1, [
      container([frame({ id: 'a', zIndex: 1 }), frame({ id: 'b', zIndex: 2 })]),
    ])]), 'p1');
    const same = modelOf(documentOf([page('p1', 1, [
      container([frame({ id: 'a', zIndex: 1 }), frame({ id: 'b', zIndex: 2 })]),
    ])]), 'p1');
    const added = modelOf(documentOf([page('p1', 1, [
      container([frame({ id: 'a', zIndex: 1 }), frame({ id: 'b', zIndex: 2 }), frame({ id: 'c', zIndex: 3 })]),
    ])]), 'p1');
    const reordered = modelOf(documentOf([page('p1', 1, [
      container([frame({ id: 'b', zIndex: 0 }), frame({ id: 'a', zIndex: 1 })]),
    ])]), 'p1');
    const baseSig = base.roots[0]!.subtreeSig;
    expect(same.roots[0]!.subtreeSig).toBe(baseSig);
    expect(added.roots[0]!.subtreeSig).not.toBe(baseSig);
    expect(reordered.roots[0]!.subtreeSig).not.toBe(baseSig);
    expect(computeSubtreeSig(base.roots[0]!)).toBe(baseSig);
  });

  it('15. diffFlashTargets — 접힘/펼침/페이지 전환/최초', () => {
    const withChild = (withSecond: boolean): FrameTreeModel => modelOf(
      documentOf([page('p1', 1, [
        frame({ id: 'box', zIndex: 10, children: [
          frame({ id: 'a', zIndex: 1 }),
          ...(withSecond ? [frame({ id: 'b', zIndex: 2 })] : []),
        ] }),
      ])]),
      'p1',
    );
    const prev = withChild(false);
    const next = withChild(true);
    expect(diffFlashTargets(null, next, {})).toEqual([]);
    expect(diffFlashTargets(prev, next, {})).toEqual(['box']);
    expect(diffFlashTargets(prev, next, { box: true })).toEqual([]);

    const otherPage = modelOf(documentOf([
      page('p1', 1, [frame({ id: 'box' })]),
      page('p2', 2, [frame({ id: 'other' })]),
    ]), 'p2');
    expect(diffFlashTargets(prev, otherPage, {})).toEqual([]);
  });

  it('16. flattenVisibleRows — 접힘 하위 제외, depth·siblingIndex', () => {
    const model = modelOf(documentOf([page('p1', 1, [
      frame({ id: 'box', zIndex: 10, children: [
        frame({ id: 'a', zIndex: 2 }),
        frame({ id: 'b', zIndex: 1 }),
      ] }),
      frame({ id: 'leaf', zIndex: 0 }),
    ])]), 'p1');

    const collapsed = flattenVisibleRows(model, {});
    expect(collapsed.map((row) => row.node.frameId)).toEqual(['box', 'leaf']);
    expect(collapsed.map((row) => row.siblingIndex)).toEqual([0, 1]);

    const expanded = flattenVisibleRows(model, { box: true });
    expect(expanded.map((row) => row.node.frameId)).toEqual(['box', 'a', 'b', 'leaf']);
    expect(expanded.map((row) => row.depth)).toEqual([0, 1, 1, 0]);
    expect(expanded.map((row) => row.siblingIndex)).toEqual([0, 0, 1, 1]);
  });
});

describe('deriveContentType / computeRenderZ 표시 미러', () => {
  it('children 형태별 contentType', () => {
    expect(deriveContentType(frame({ id: 'a', children: [] }))).toBe('container');
    expect(deriveContentType(frame({ id: 'b', children: { type: 'text', content: '' } }))).toBe('text-frame');
    expect(deriveContentType(frame({ id: 'c', children: { type: 'table' } }))).toBe('table');
    expect(deriveContentType(frame({ id: 'd' }))).toBe('empty');
  });

  it('renderZ — 선언 z + 1, ad/header 예약 밴드', () => {
    const model = modelOf(documentOf([page('p1', 1, [
      frame({ id: 'a', zIndex: 0 }),
      frame({ id: 'b', role: 'ad' }),
      frame({ id: 'c', role: 'header' }),
    ])]), 'p1');
    expect(byId(model.roots, 'a')!.renderZ).toBe(1);
    expect(byId(model.roots, 'b')!.renderZ).toBe(91000);
    expect(byId(model.roots, 'c')!.renderZ).toBe(91001);
  });
});

describe('위치 변경 불변 (QA #2 — 캔버스 이동은 트리에 영향 없음)', () => {
  it('left/top만 바뀌면 행·순서·서브트리 서명이 모두 불변이다', () => {
    const build = (shift: number): FrameTreeModel => {
      const frames = [
        frame({ id: 'a', zIndex: 1, left: 0, top: 0 }),
        frame({ id: 'b', zIndex: 2, left: 1, top: 2, children: { type: 'text-frame', content: '본문' } }),
        frame({ id: 'box', zIndex: 0, left: 0, top: 3, children: [
          frame({ id: 'inner', zIndex: 0, left: 0, top: 0 }),
        ] }),
      ].map((candidate) => ({ ...candidate, left: candidate.left + shift, top: candidate.top + shift }));
      return modelOf(documentOf([page('p1', 1, frames)]), 'p1');
    };

    const before = build(0);
    const after = build(5);

    expect(after.roots.map((node) => node.frameId)).toEqual(before.roots.map((node) => node.frameId));
    expect(after.roots.map((node) => node.renderZ)).toEqual(before.roots.map((node) => node.renderZ));
    expect(after.roots.map((node) => node.subtreeSig)).toEqual(before.roots.map((node) => node.subtreeSig));
    expect(after.roots[2]!.children.map((node) => node.subtreeSig))
      .toEqual(before.roots[2]!.children.map((node) => node.subtreeSig));
    expect(diffFlashTargets(before, after, {})).toEqual([]);
  });
});

describe('lockup 그룹 접기/펼치기 (기본 펼침)', () => {
  const lockupModel = (memberIds: string[], children: FrameData[]): FrameTreeModel => modelOf(documentOf(
    [page('p1', 1, children)],
    [{ uid: 'L', parentId: 'p1', memberIds }],
  ), 'p1');

  const members = (): FrameData[] => [
    frame({ id: 'a', zIndex: 5, lockupId: 'L' }),
    frame({ id: 'b', zIndex: 5, lockupId: 'L' }),
  ];

  it('기본은 펼침이고, 접으면 멤버 행이 숨는다', () => {
    const model = lockupModel(['a', 'b'], [...members(), frame({ id: 'c', zIndex: 0 })]);

    const expanded = flattenVisibleRows(model, {});
    expect(expanded.map((row) => row.node.frameId)).toEqual(['L', 'a', 'b', 'c']);
    expect(expanded.every((row) => row.depth === 0 || row.depth === 1)).toBe(true);

    const collapsed = flattenVisibleRows(model, { L: false });
    expect(collapsed.map((row) => row.node.frameId)).toEqual(['L', 'c']);
    expect(isTreeNodeExpanded(model.roots[0]!, { L: false })).toBe(false);
  });

  it('접힌 lockup의 멤버 변경은 플래시 대상이다', () => {
    const prev = lockupModel(['a', 'b'], members());
    const next = lockupModel(
      ['a', 'b', 'd'],
      [...members(), frame({ id: 'd', zIndex: 5, lockupId: 'L' })],
    );

    expect(diffFlashTargets(prev, next, { L: false })).toEqual(['L']);
    expect(diffFlashTargets(prev, next, { L: true })).toEqual([]);
  });
});

describe('텍스트 라벨 미리보기 (InDesign Layers 관례)', () => {
  const labelOf = (children: FrameData['children']): string => {
    const model = modelOf(documentOf([page('p1', 1, [frame({ id: 't', role: 'body', children })])]), 'p1');
    return model.roots[0]!.label;
  };

  it('공백·개행을 정규화하고 28자에서 말줄임한다', () => {
    const label = labelOf({ type: 'text-frame', content: `  첫 문단\n둘째   문단 ${'x'.repeat(40)}` });

    expect(label.startsWith('첫 문단 둘째 문단')).toBe(true);
    expect(label.endsWith('…')).toBe(true);
    expect(label.length).toBe(FRAME_TREE_TEXT_PREVIEW_MAX + 1);
  });

  it('inline run 배열을 이어 붙인다', () => {
    const label = labelOf({
      type: 'text-frame',
      content: ['기본 ', { content: '굵은', textInlineStyle: { fontWeight: 700 } }, ' 텍스트'],
    });
    expect(label).toBe('기본 굵은 텍스트');
  });

  it('빈 텍스트는 역할 라벨로 폴백한다', () => {
    expect(labelOf({ type: 'text-frame', content: '   \n  ' })).toBe('본문');
    expect(labelOf({ type: 'text-frame', content: [] })).toBe('본문');
  });

  it('단순 text 콘텐츠도 미리보기를 쓴다', () => {
    expect(labelOf({ type: 'text', content: '단순 텍스트 블록' })).toBe('단순 텍스트 블록');
  });
});

describe('표시/숨김 파생 (packages/layout-element/docs/EDITING_LAYOUT.md §15)', () => {
  it('visible 키 부재는 표시, visible:false는 숨김으로 파생한다', () => {
    const model = modelOf(documentOf([
      page('p1', 1, [frame({ id: 'shown' }), frame({ id: 'hidden', visible: false })]),
    ]), 'p1');

    const byId = new Map(model.roots.map((node) => [node.frameId, node]));
    expect(byId.get('shown')!.visible).toBe(true);
    expect(byId.get('hidden')!.visible).toBe(false);
  });

  it('숨김 프레임은 DnD 드래그 원이 아니다', () => {
    const model = modelOf(documentOf([
      page('p1', 1, [frame({ id: 'hidden', visible: false })]),
    ]), 'p1');

    expect(model.roots[0]!.draggable).toBe(false);
  });

  it('lockup 노드는 전 멤버 AND — 한 멤버라도 숨기면 숨김이다', () => {
    const model = modelOf(documentOf(
      [
        page('p1', 1, [frame({ id: 'a', lockupId: 'L' }), frame({ id: 'b', lockupId: 'L', visible: false })]),
      ],
      [{ uid: 'L', parentId: 'p1', memberIds: ['a', 'b'] }],
    ), 'p1');

    const lockup = model.roots.find((node) => node.frameId === 'L');
    expect(lockup?.visible).toBe(false);
  });

  it('span-inbound 행은 다른 면 소유 프레임의 숨김 상태를 표시한다', () => {
    const pageData = documentOf([
      page('p1', 1, [frame({ id: 'span', visible: false, crossPage: { direction: 'next', destCount: 1 } })]),
      page('p2', 2, [frame({ id: 'other' })]),
    ]);
    const model = buildFrameTreeModel({
      pageData,
      focusedPageId: 'p2',
      inbound: [inboundEntry({ frameId: 'span', ownerPageNumber: 1, zIndex: 1 })],
    });

    const inboundRow = model.roots.find((node) => node.kind === 'span-inbound');
    expect(inboundRow?.visible).toBe(false);
  });
});

describe('잠금 토글 대상 파생 (layout-editor-utils.applyRoleToDocumentData 미러)', () => {
  const pageWithRoles = (): DocumentData => documentOf([
    page('p1', 1, [
      frame({ id: 'ad', role: 'ad', children: [frame({ id: 'ad-child', role: 'body' })] }),
      frame({ id: 'header', role: 'header' }),
      frame({ id: 'body', role: 'body' }),
    ]),
  ]);

  it('layout/template 모드 — ad·header 서브트리만 강제 잠금이다', () => {
    for (const role of ['layout', 'template'] as const) {
      const model = modelWithRole(pageWithRoles(), 'p1', role);
      const adNode = byId(model.roots, 'ad');
      expect(adNode?.lockForced).toBe(true);
      expect(adNode?.children.find((child) => child.frameId === 'ad-child')?.lockForced).toBe(true);
      expect(byId(model.roots, 'header')?.lockForced).toBe(true);
      expect(byId(model.roots, 'body')?.lockForced).toBe(false);
    }
  });

  it('viewer 모드 — 모든 프레임이 강제 잠금이다', () => {
    const model = modelWithRole(pageWithRoles(), 'p1', 'viewer');
    expect(model.roots.every((node) => node.lockForced)).toBe(true);
  });

  it('header/ad 모드·편집 모드 미지정 — 강제 잠금이 없다', () => {
    const pageData = documentOf([page('p1', 1, [frame({ id: 'body', role: 'body', lock: true })])]);
    expect(modelOf(pageData, 'p1').roots[0]?.lockForced).toBe(false);
    expect(modelWithRole(pageData, 'p1', 'header').roots[0]?.lockForced).toBe(false);
    expect(modelWithRole(pageData, 'p1', 'ad').roots[0]?.lockForced).toBe(false);
  });

  it('layout 모드: 비보호 부모 아래 중첩 ad는 역할 강제가 아니다 (applyRole와 동일 범위)', () => {
    const pageData = documentOf([
      page('p1', 1, [
        frame({ id: 'box', role: 'body', children: [frame({ id: 'nested-ad', role: 'ad', lock: true })] }),
      ]),
    ]);
    const nested = modelWithRole(pageData, 'p1', 'layout').roots[0]!.children[0]!;
    expect(nested.frameId).toBe('nested-ad');
    expect(nested.lockForced).toBe(false);
    expect(nested.lock).toBe(true);
  });

  it('lockup 노드는 멤버 중 하나라도 강제면 강제 잠금이다', () => {
    const pageData = documentOf(
      [page('p1', 1, [frame({ id: 'a', lockupId: 'L' }), frame({ id: 'b', lockupId: 'L', role: 'ad' })])],
      [{ uid: 'L', parentId: 'p1', memberIds: ['a', 'b'] }],
    );
    const model = modelWithRole(pageData, 'p1', 'layout');
    expect(byId(model.roots, 'L')?.lockForced).toBe(true);
  });

  it('조상 lock은 자식 노드에 상속된다 — lock/lockForced/draggable 미러', () => {
    const pageData = documentOf([
      page('p1', 1, [
        frame({ id: 'box', lock: true, children: [frame({ id: 'inner', role: 'body' })] }),
      ]),
    ]);
    const model = modelOf(pageData, 'p1');
    const inner = model.roots[0]!.children[0]!;
    expect(inner.frameId).toBe('inner');
    expect(inner.lock).toBe(true);
    expect(inner.lockForced).toBe(true);
    expect(inner.draggable).toBe(false);
  });

  it('조상 lock이 없으면 자식 lock은 자신의 값만 반영한다', () => {
    const pageData = documentOf([
      page('p1', 1, [frame({ id: 'box', children: [frame({ id: 'inner', role: 'body' })] })]),
    ]);
    const inner = modelOf(pageData, 'p1').roots[0]!.children[0]!;
    expect(inner.lock).toBe(false);
    expect(inner.lockForced).toBe(false);
    expect(inner.draggable).toBe(true);
  });

  it('role 강제 lockup은 전 멤버 행의 잠금 토글을 막는다', () => {
    const pageData = documentOf(
      [page('p1', 1, [frame({ id: 'a', lockupId: 'L' }), frame({ id: 'b', lockupId: 'L', role: 'ad' })])],
      [{ uid: 'L', parentId: 'p1', memberIds: ['a', 'b'] }],
    );
    const lockupNode = modelWithRole(pageData, 'p1', 'layout').roots[0]!;
    expect(lockupNode.children.find((child) => child.frameId === 'a')?.lockForced).toBe(true);
    expect(lockupNode.children.find((child) => child.frameId === 'b')?.lockForced).toBe(true);
  });

  it('조상 lock을 상속한 lockup은 헤더 잠금 표시와 비활성 상태를 유지한다', () => {
    const pageData = documentOf(
      [page('p1', 1, [
        frame({
          id: 'box',
          lock: true,
          children: [frame({ id: 'a', lockupId: 'L' }), frame({ id: 'b', lockupId: 'L' })],
        }),
      ])],
      [{ uid: 'L', parentId: 'box', memberIds: ['a', 'b'] }],
    );
    const model = modelOf(pageData, 'p1');
    expect(model.roots[0]!.frameId).toBe('box');
    const lockupNode = model.roots[0]!.children[0]!;
    expect(lockupNode.kind).toBe('lockup');
    expect(lockupNode.lock).toBe(true);
    expect(lockupNode.lockForced).toBe(true);
    expect(lockupNode.draggable).toBe(false);
  });

  it('마스터가 적용된 페이지에서 master-inherited 노드를 파생한다', () => {
    const pageData = documentOf([
      { ...page('p1', 1, [frame({ id: 'local-1' })]), masterId: 'm1' },
    ]);
    pageData.masters = [
      {
        id: 'm1',
        prefix: 'A',
        name: '마스터',
        pages: [
          {
            width: 210,
            height: 297,
            columns: 2,
            gap: 5,
            paragraphStyle: {},
            textStyle: {},
            children: [frame({ id: 'master-f1' })],
          },
        ],
      },
    ];
    const model = modelOf(pageData, 'p1');
    const inherited = model.roots.find((r) => r.kind === 'master-inherited');
    expect(inherited).toBeDefined();
    expect(inherited?.masterOriginId).toBe('master-f1');
    expect(inherited?.masterPrefix).toBe('A');
    expect(inherited?.lock).toBe(true);
    expect(inherited?.lockForced).toBe(true);
    expect(inherited?.draggable).toBe(false);
  });
});
