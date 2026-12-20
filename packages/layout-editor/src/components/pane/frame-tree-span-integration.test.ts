import { describe, expect, it } from 'vitest';
import {
  ColorRegistryEngineImpl,
  DocumentEngine,
  FontLoaderEngineImpl,
  PageEngine,
  type DocumentData,
  type FrameData,
  type PageData,
} from 'layout-element/react';
import { buildFrameTreeModel } from './frame-tree-model';

/**
 * 걸침 생성/축소 → 프레임 트리 통합 테스트 (QA #6).
 *
 * 실제 엔진(`DocumentEngine._resolveCrossPage`)이 산출한 `crossPageInbound`
 * 레지스트리를 그대로 트리 모델에 주입해, 소유면 배지와 상대면 유입 행이
 * descriptor 생성/제거에 따라 나타나고 사라지는지 검증한다. 리사이즈 제스처
 * 자체는 엔진의 cross-page 테스트가 담당하고, 이 파일은 엔진→트리 경계를 고정한다.
 *
 * @file src/components/pane/frame-tree-span-integration.test.ts
 */

const pageOf = (id: string, pageNumber: number, children: readonly FrameData[]): PageData => ({
  id,
  pageNumber,
  width: 100,
  height: 200,
  columns: 4,
  gap: 2,
  paragraphStyle: {},
  textStyle: {},
  children: [...children],
});

/** 맞닿은 2면 스프레드 문서 (slotMode positional → 1·2면이 같은 행). */
const docOf = (pages: readonly PageData[]): DocumentData => ({
  pages: [...pages],
  width: 100,
  height: 200,
  columns: 4,
  gap: 2,
  paragraphStyle: {},
  textStyle: {},
  spreadPages: 2,
  slotMode: 'positional',
});

const spanFrame = (): FrameData => ({
  type: 'frame',
  id: 'span',
  left: 0,
  top: 0,
  width: 2,
  height: 2,
  zIndex: 3,
  crossPage: { direction: 'next', destCount: 1, destWidth: 1 },
});

const baseDocument = (): DocumentData => docOf([
  pageOf('p1', 1, [spanFrame()]),
  pageOf('p2', 2, [{ type: 'frame', id: 'remote', left: 0, top: 0, width: 1, height: 1, zIndex: 0 }]),
]);

const commit = (engine: DocumentEngine, data: DocumentData): void => {
  const font = FontLoaderEngineImpl.create();
  const color = ColorRegistryEngineImpl.create();
  const pageEngines = (data.pages ?? []).map((page) => {
    const pageEngine = PageEngine.create(page, font, color);
    pageEngine.layout(page.children ?? []);
    return pageEngine;
  });
  engine.data = data;
  engine.adoptPageEngines(pageEngines);
  engine.layout();
};

const makeEngine = (data: DocumentData): DocumentEngine => {
  const engine = DocumentEngine.create(data, FontLoaderEngineImpl.create(), ColorRegistryEngineImpl.create());
  engine.crossPageSpan = true;
  commit(engine, data);
  return engine;
};

const withoutSpan = (data: DocumentData): DocumentData => ({
  ...data,
  pages: (data.pages ?? []).map((page) => ({
    ...page,
    children: (page.children ?? []).map((child) => {
      if (child.id !== 'span') return child;
      const { crossPage: _crossPage, ...rest } = child;
      return rest;
    }),
  })),
});

describe('걸침 descriptor ↔ 프레임 트리 (엔진 레지스트리 통합)', () => {
  it('걸침 소유면은 배지, 상대면은 유입 행으로 표시된다', () => {
    const engine = makeEngine(baseDocument());
    const pageData = engine.data;
    const inbound1 = engine.pageEngines[0]?.crossPageInbound ?? [];
    const inbound2 = engine.pageEngines[1]?.crossPageInbound ?? [];

    expect(inbound2.map((entry) => entry.frameId)).toContain('span');

    const ownerModel = buildFrameTreeModel({ pageData, focusedPageId: 'p1', inbound: inbound1 });
    const ownerNode = ownerModel.roots.find((node) => node.frameId === 'span');
    expect(ownerNode?.crossPageOwner).toBe(true);
    expect(ownerNode?.destCount).toBe(1);

    const remoteModel = buildFrameTreeModel({ pageData, focusedPageId: 'p2', inbound: inbound2 });
    const inboundNode = remoteModel.roots.find((node) => node.kind === 'span-inbound');
    expect(inboundNode?.frameId).toBe('span');
    expect(inboundNode?.ownerPageNumber).toBe(1);
    expect(inboundNode?.draggable).toBe(false);
  });

  it('걸침 해제(descriptor 제거) 후 유입 행과 소유면 배지가 사라진다', () => {
    const engine = makeEngine(baseDocument());
    commit(engine, withoutSpan(engine.data));
    const pageData = engine.data;
    const inbound1 = engine.pageEngines[0]?.crossPageInbound ?? [];
    const inbound2 = engine.pageEngines[1]?.crossPageInbound ?? [];

    expect(inbound2).toHaveLength(0);

    const remoteModel = buildFrameTreeModel({ pageData, focusedPageId: 'p2', inbound: inbound2 });
    expect(remoteModel.roots.some((node) => node.kind === 'span-inbound')).toBe(false);

    const ownerModel = buildFrameTreeModel({ pageData, focusedPageId: 'p1', inbound: inbound1 });
    expect(ownerModel.roots.find((node) => node.frameId === 'span')?.crossPageOwner).toBe(false);
  });
});
