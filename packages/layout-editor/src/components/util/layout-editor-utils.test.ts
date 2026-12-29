import { describe, it, expect } from 'vitest';
import {
  applyRoleToDocumentData,
  collectUserLockedFrameIds,
  resolveEditableRootId,
  resolveEditState,
  stripRoleForcedLocks,
  recomputeSelectionStyleName,
  applyStyleResources,
  seedStyleResourcesIfMissing,
  cmykColorSetToOptions,
  colorOptionsToCmykColorSet,
  mergeAdminColorOptionsIntoCmykColorSet,
  renameColorInDocumentData,
  renameSwatchReferencesInColorSet,
  normalizeStyleNameForMatch,
  styleNamesEqual,
  computeSelectionFrameStyle,
  applyPopoverFrameStyle,
} from '../util/layout-editor-utils';
import { cmykPercentToByte, cmykByteToPercent } from '@publix/core';
import type { DocumentData, FrameData, PageData, FrameRole } from 'layout-element/react';
import { LayoutFrameElement, type LayoutTextFrameElement } from 'layout-element';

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

describe('recomputeSelectionStyleName — 4상태 집계 (S10)', () => {
  const tf = (styleName: string | undefined): LayoutTextFrameElement =>
    ({ styleName }) as unknown as LayoutTextFrameElement;

  it('선택 없음 → undefined + mixed false', () => {
    expect(recomputeSelectionStyleName([])).toEqual({ styleName: undefined, mixed: false });
  });

  it('전원 참조 없음 → null + mixed false', () => {
    expect(recomputeSelectionStyleName([tf(undefined), tf(undefined)])).toEqual({
      styleName: null,
      mixed: false,
    });
  });

  it('전원 동일 참조 → 이름 + mixed false', () => {
    expect(recomputeSelectionStyleName([tf('본문'), tf('본문')])).toEqual({
      styleName: '본문',
      mixed: false,
    });
  });

  it('서로 다른 참조 → mixed true (혼합)', () => {
    expect(recomputeSelectionStyleName([tf('본문'), tf('제목')])).toEqual({
      styleName: '본문',
      mixed: true,
    });
  });
});

describe('applyStyleResources — host-wins 전면 교체 (T8)', () => {
  const makeDoc = (overrides: Partial<DocumentData> = {}): DocumentData => ({
    id: 'doc-1',
    width: 391,
    height: 545,
    columns: 6,
    gap: 5,
    paragraphStyle: {},
    textStyle: {},
    pages: [],
    ...overrides,
  });

  it('스타일·색을 주입한다', () => {
    const result = applyStyleResources(
      makeDoc(),
      [{ name: '본문', sort: 1, textStyle: { fontSize: 4 } }],
      { K100: { c: 0, m: 0, y: 0, k: 255 } },
    );
    expect(result.styles).toHaveLength(1);
    expect(result.styles?.[0]?.name).toBe('본문');
    expect(result.colors?.K100).toEqual({ c: 0, m: 0, y: 0, k: 255 });
  });

  it('빈 배열/빈 객체는 키를 소거한다', () => {
    const withExisting = makeDoc({
      styles: [{ name: '구스타일', textStyle: {} }],
      colors: { K100: { c: 0, m: 0, y: 0, k: 255 } },
    });
    const result = applyStyleResources(withExisting, [], {});
    expect('styles' in result).toBe(false);
    expect('colors' in result).toBe(false);
  });

  it('기존 styles/colors를 덮어쓴다 (host-wins)', () => {
    const withExisting = makeDoc({
      styles: [{ name: '구스타일', textStyle: {} }],
      colors: { K100: { c: 0, m: 0, y: 0, k: 255 } },
    });
    const result = applyStyleResources(withExisting, [{ name: '신스타일', textStyle: {} }], {});
    expect(result.styles?.[0]?.name).toBe('신스타일');
  });

  it('원본 객체를 변경하지 않는다', () => {
    const original = makeDoc({ styles: [{ name: '유지', textStyle: {} }] });
    applyStyleResources(original, [], {});
    expect(original.styles?.[0]?.name).toBe('유지');
  });
});

describe('seedStyleResourcesIfMissing & CMYK conversion utils', () => {
  const makeDoc = (overrides: Partial<DocumentData> = {}): DocumentData => ({
    width: 210,
    height: 297,
    columns: 2,
    gap: 5,
    paragraphStyle: {},
    textStyle: {},
    pages: [],
    ...overrides,
  });

  const adminStyles = [{ name: '어드민본문', textStyle: { fontSize: 4 } }];
  const adminColors = { K100: { c: 0, m: 0, y: 0, k: 255 } };

  it('styles/colors가 모두 없을 때만 어드민 값으로 시드한다', () => {
    const seeded = seedStyleResourcesIfMissing(makeDoc(), adminStyles, adminColors);
    expect(seeded.styles).toEqual(adminStyles);
    expect(seeded.colors).toEqual(adminColors);
  });

  it('styles만 있고 colors가 없으면 styles는 보존하고 colors만 시드한다', () => {
    const docStyles = [{ name: '문서스타일', textStyle: { fontSize: 6 } }];
    const seeded = seedStyleResourcesIfMissing(makeDoc({ styles: docStyles }), adminStyles, adminColors);
    expect(seeded.styles).toEqual(docStyles);
    expect(seeded.colors).toEqual(adminColors);
  });

  it('colors만 있고 styles가 없으면 colors는 보존하고 styles만 시드한다', () => {
    const docColors = { brand: { c: 255, m: 0, y: 0, k: 0 } };
    const seeded = seedStyleResourcesIfMissing(makeDoc({ colors: docColors }), adminStyles, adminColors);
    expect(seeded.styles).toEqual(adminStyles);
    expect(seeded.colors).toEqual(docColors);
  });

  it('styles: [] / colors: {} (0개)일 때 열기 시점에서 어드민 값을 시드한다', () => {
    const seeded = seedStyleResourcesIfMissing(makeDoc({ styles: [], colors: {} }), adminStyles, adminColors);
    expect(seeded.styles).toEqual(adminStyles);
    expect(seeded.colors).toEqual(adminColors);
  });

  it('문서와 어드민 모두 비어 있으면 키를 생략한다 (byte-identity)', () => {
    const seeded = seedStyleResourcesIfMissing(makeDoc(), [], {});
    expect('styles' in seeded).toBe(false);
    expect('colors' in seeded).toBe(false);
  });

  it('CMYK 0~100% <-> 0~255 왕복 변환 및 ColorOption 변환이 정확하다', () => {
    expect(cmykPercentToByte(0)).toBe(0);
    expect(cmykPercentToByte(100)).toBe(255);
    expect(cmykPercentToByte(50)).toBe(128);
    expect(cmykByteToPercent(0)).toBe(0);
    expect(cmykByteToPercent(255)).toBe(100);
    expect(cmykByteToPercent(128)).toBe(50);

    const opts = cmykColorSetToOptions(adminColors);
    expect(opts).toEqual([{ name: 'K100', cyan: 0, magenta: 0, yellow: 0, black: 255 }]);
    expect(colorOptionsToCmykColorSet(opts)).toEqual(adminColors);
  });
});

describe('styleNamesEqual — §7.5 이름 매칭 정규화', () => {
  it('정확 일치', () => {
    expect(styleNamesEqual('본문', '본문')).toBe(true);
  });

  it('trim + 라틴 case-fold 일치 ("Body" ≡ "body")', () => {
    expect(styleNamesEqual('Body', 'body')).toBe(true);
    expect(styleNamesEqual('  Body  ', 'body')).toBe(true);
  });

  it('CJK는 대소문자 fold 무의미 (정확 일치만)', () => {
    expect(styleNamesEqual('본문', '제목')).toBe(false);
  });

  it('서로 다른 이름 → false', () => {
    expect(styleNamesEqual('제목', '본문')).toBe(false);
  });

  it('normalizeStyleNameForMatch — trim + 소문자', () => {
    expect(normalizeStyleNameForMatch('  Body  ')).toBe('body');
    expect(normalizeStyleNameForMatch('본문')).toBe('본문');
  });
});
describe('computeSelectionFrameStyle borderRadius', () => {
  it('returns borderRadius from a single selected frame', () => {
    const frame = new LayoutFrameElement();
    frame.borderRadius = 5;
    const style = computeSelectionFrameStyle([frame]);
    expect(style?.borderRadius).toBe(5);
  });

  it('removes borderRadius when multiple frames disagree', () => {
    const f1 = new LayoutFrameElement();
    const f2 = new LayoutFrameElement();
    f1.borderRadius = 5;
    f2.borderRadius = 3;
    const style = computeSelectionFrameStyle([f1, f2]);
    expect(style?.borderRadius).toBeUndefined();
  });

  it('keeps borderRadius when multiple frames agree', () => {
    const f1 = new LayoutFrameElement();
    const f2 = new LayoutFrameElement();
    f1.borderRadius = 5;
    f2.borderRadius = 5;
    const style = computeSelectionFrameStyle([f1, f2]);
    expect(style?.borderRadius).toBe(5);
  });
});

describe('applyPopoverFrameStyle borderRadius', () => {
  it('applies borderRadius to the selected frames', () => {
    const frame = new LayoutFrameElement();
    applyPopoverFrameStyle([frame], { borderRadius: 5 });
    expect(frame.borderRadius).toBe(5);
  });
});

describe('computeSelectionFrameStyle shape', () => {
  it('returns shape from a single selected frame', () => {
    const frame = new LayoutFrameElement();
    frame.shape = 'ellipse';
    const style = computeSelectionFrameStyle([frame]);
    expect(style?.shape).toBe('ellipse');
  });

  it('removes shape when multiple frames disagree', () => {
    const f1 = new LayoutFrameElement();
    const f2 = new LayoutFrameElement();
    f1.shape = 'ellipse';
    const style = computeSelectionFrameStyle([f1, f2]);
    expect(style?.shape).toBeUndefined();
  });
});

describe('applyPopoverFrameStyle shape', () => {
  it("applies ellipse and converts 'rect' sentinel to undefined", () => {
    const frame = new LayoutFrameElement();
    applyPopoverFrameStyle([frame], { shape: 'ellipse' });
    expect(frame.shape).toBe('ellipse');
    applyPopoverFrameStyle([frame], { shape: 'rect' });
    expect(frame.shape).toBeUndefined();
  });
});

describe('renameColorInDocumentData', () => {
  it('propagates renamed color across styles, frames, inline runs, tables, and stories', () => {
    const doc: DocumentData = {
      width: 210,
      height: 297,
      columns: 2,
      gap: 5,
      paragraphStyle: { lineGap: 1.25 },
      textStyle: { fontFamily: 'sans-serif', fontSize: 4, color: 'oldColor', underlineColor: 'oldColor' },
      styles: [
        { name: '본문', textStyle: { color: 'oldColor', outlineColor: 'keepColor' } },
      ],
      stories: [
        {
          id: 'story-1',
          content: [{ content: 'Thread', textInlineStyle: { color: 'oldColor' } }],
          paragraphs: [{ textStyle: { breaklineColor: 'oldColor' } }],
        },
      ],
      pages: [
        {
          id: 'p1',
          width: 210,
          height: 297,
          columns: 2,
          gap: 5,
          paddingTop: 15,
          paddingRight: 15,
          paddingBottom: 15,
          paddingLeft: 15,
          paragraphStyle: {},
          textStyle: { color: 'oldColor' },
          children: [
            {
              id: 'f1',
              type: 'frame',
              position: 'absolute',
              left: 0,
              top: 0,
              width: 50,
              height: 50,
              zIndex: 0,
              backgroundColor: 'oldColor',
              borderColor: 'keepColor',
              children: {
                id: 'tf1',
                type: 'text-frame',
                textStyle: { color: 'oldColor' },
                paragraphs: [{ textStyle: { underlineColor: 'oldColor' } }],
                content: [{ content: 'Hi', textInlineStyle: { color: 'oldColor' } }],
              },
            },
            {
              id: 'f2',
              type: 'frame',
              position: 'absolute',
              left: 60,
              top: 0,
              width: 50,
              height: 50,
              zIndex: 0,
              children: {
                id: 'tbl1',
                type: 'table',
                borders: {
                  h: [[{ width: 0.2, color: 'oldColor', style: 'solid' }]],
                  v: [[{ width: 0.2, color: 'keepColor', style: 'solid' }]],
                },
                children: [
                  {
                    type: 'tr',
                    height: 10,
                    children: [
                      {
                        type: 'td',
                        backgroundColor: 'oldColor',
                        diagonalColor: 'oldColor',
                        children: [],
                      },
                    ],
                  },
                ],
              },
            },
          ],
        },
      ],
    };

    const renamed = renameColorInDocumentData(doc, 'oldColor', 'newColor');
    expect(renamed.textStyle?.color).toBe('newColor');
    expect(renamed.textStyle?.underlineColor).toBe('newColor');
    expect(renamed.styles?.[0]?.textStyle?.color).toBe('newColor');
    expect(renamed.styles?.[0]?.textStyle?.outlineColor).toBe('keepColor');
    expect(renamed.stories?.[0]?.paragraphs?.[0]?.textStyle?.breaklineColor).toBe('newColor');
    const storyRun = renamed.stories?.[0]?.content?.[0];
    expect(typeof storyRun !== 'string' && storyRun?.textInlineStyle?.color).toBe('newColor');
    const page = renamed.pages?.[0];
    expect(page?.textStyle?.color).toBe('newColor');
    const f1 = page?.children?.[0];
    expect(f1?.backgroundColor).toBe('newColor');
    expect(f1?.borderColor).toBe('keepColor');
    if (f1?.children && !Array.isArray(f1.children) && f1.children.type === 'text-frame') {
      expect(f1.children.textStyle?.color).toBe('newColor');
      expect(f1.children.paragraphs?.[0]?.textStyle?.underlineColor).toBe('newColor');
      const run = Array.isArray(f1.children.content) ? f1.children.content[0] : undefined;
      expect(typeof run !== 'string' && run?.textInlineStyle?.color).toBe('newColor');
    }
    const f2 = page?.children?.[1];
    if (f2?.children && !Array.isArray(f2.children) && f2.children.type === 'table') {
      expect(f2.children.borders?.h?.[0]?.[0]?.color).toBe('newColor');
      expect(f2.children.borders?.v?.[0]?.[0]?.color).toBe('keepColor');
      const td = f2.children.children?.[0]?.children?.[0];
      expect(td?.backgroundColor).toBe('newColor');
      expect(td?.diagonalColor).toBe('newColor');
    }
  });
});

describe('resolveEditState — draw-table 행 기본 높이 모드', () => {
  it("tableHeightMode 'at-least'를 전달하면 insertMode에 표 행 기본 높이 모드가 기록된다", () => {
    const { insertMode } = resolveEditState('draw-table', false, false, 4, 3, true, 'at-least');
    expect(insertMode).toEqual({
      type: 'table',
      position: 'static',
      tableRows: 4,
      tableCols: 3,
      tableFillCells: true,
      tableHeightMode: 'at-least',
    });
  });

  it('tableHeightMode 미전달 시 키가 기록되지 않는다(엔진 기본 = 고정 높이)', () => {
    const { insertMode } = resolveEditState('draw-table', false, false, 3, 3, true);
    expect(insertMode).toEqual({
      type: 'table',
      position: 'static',
      tableRows: 3,
      tableCols: 3,
      tableFillCells: true,
    });
    expect(insertMode).not.toHaveProperty('tableHeightMode');
  });

  it('표 모드가 아님에 tableHeightMode가 전달돼도 영향을 주지 않는다', () => {
    const frame = resolveEditState('draw-frame', false, false, 3, 3, true, 'at-least');
    expect(frame.insertMode).toEqual({ type: 'frame', position: 'static' });
    const selected = resolveEditState('select', false, false, 3, 3, true, 'at-least');
    expect(selected.insertMode).toBeNull();
  });
});

describe('Patch 15 WU-P15-22 & WU-P15-23: non-legacy swatches & cascading rename', () => {
  it('converts Spot(CMYK/Lab), Tint, and Mixed-Ink swatches to finite CMYK options (P1-C2)', () => {
    const options = cmykColorSetToOptions({
      LegacyRed: { c: 0, m: 255, y: 255, k: 0 },
      SpotCmyk: {
        kind: 'base',
        colorType: 'spot',
        colorModel: 'cmyk',
        cmyk: { c: 10, m: 200, y: 150, k: 0 },
        spotName: 'PANTONE 185 C',
      },
      SpotLab: {
        kind: 'base',
        colorType: 'spot',
        colorModel: 'lab',
        cmyk: { c: 0, m: 0, y: 0, k: 0 },
        lab: { l: 50, a: 60, b: 30 },
        spotName: 'PANTONE Lab',
      },
      SpotTint: { kind: 'tint', parentName: 'SpotCmyk', tint: 50 },
      Mixed: {
        kind: 'mixed-ink',
        components: [
          { name: 'Cyan', type: 'process', tint: 50 },
          { name: 'SpotCmyk', type: 'spot', tint: 50 },
        ],
      },
    });

    for (const opt of options) {
      expect(Number.isFinite(opt.cyan)).toBe(true);
      expect(Number.isFinite(opt.magenta)).toBe(true);
      expect(Number.isFinite(opt.yellow)).toBe(true);
      expect(Number.isFinite(opt.black)).toBe(true);
      expect(opt.cyan).toBeGreaterThanOrEqual(0);
      expect(opt.cyan).toBeLessThanOrEqual(255);
    }
    expect(options.find((o) => o.name === 'SpotCmyk')?.isSpot).toBe(true);
    expect(options.find((o) => o.name === 'SpotLab')?.swatchKind).toBe('lab');
    expect(options.find((o) => o.name === 'SpotLab')?.colorModel).toBe('lab');
    expect(options.find((o) => o.name === 'SpotLab')?.lab).toEqual({ l: 50, a: 60, b: 30 });
    expect(options.find((o) => o.name === 'SpotLab')?.spotName).toBe('PANTONE Lab');
    expect(options.find((o) => o.name === 'SpotLab')?.previewCss).toMatch(/^#[0-9a-fA-F]{6}$/);
    expect(options.find((o) => o.name === 'SpotTint')?.swatchKind).toBe('tint');
    expect(options.find((o) => o.name === 'SpotTint')?.isSpot).toBe(true);
    expect(options.find((o) => o.name === 'Mixed')?.swatchKind).toBe('mixed-ink');
    expect(options.find((o) => o.name === 'Mixed')?.isSpot).toBe(true);
    expect(options.find((o) => o.name === 'LegacyRed')?.isSpot).toBeUndefined();
  });

  it('preserves non-legacy swatches when merging admin defaults (P1-C1)', () => {
    const merged = mergeAdminColorOptionsIntoCmykColorSet(
      [
        { name: 'AdminBlue', cyan: 255, magenta: 100, yellow: 0, black: 0 },
        { name: 'SpotA', cyan: 0, magenta: 0, yellow: 0, black: 255 },
      ],
      {
        SpotA: {
          kind: 'base',
          colorType: 'spot',
          colorModel: 'cmyk',
          cmyk: { c: 0, m: 255, y: 255, k: 0 },
          spotName: 'PANTONE 185 C',
        },
        OldLegacy: { c: 0, m: 0, y: 255, k: 0 },
      },
    );
    expect(merged.SpotA).toMatchObject({ kind: 'base', spotName: 'PANTONE 185 C' });
    expect(merged.AdminBlue).toEqual({ c: 255, m: 100, y: 0, k: 0 });
    expect(merged.OldLegacy).toBeUndefined();

    // WU-P16-17 (T3-M2): legacy parent referenced by a preserved tint must NOT be orphaned
    const withParent = mergeAdminColorOptionsIntoCmykColorSet(
      [{ name: 'AdminBlue', cyan: 255, magenta: 100, yellow: 0, black: 0 }],
      {
        MyRed: { c: 0, m: 255, y: 255, k: 0 },
        MyRed50: { kind: 'tint', parentName: 'MyRed', tint: 50 },
      },
    );
    expect(withParent.MyRed).toEqual({ c: 0, m: 255, y: 255, k: 0 });
    expect(withParent.MyRed50).toMatchObject({ kind: 'tint', parentName: 'MyRed' });
  });

  it('cascades renameColorInDocumentData into doc.colors and doc.mixedInkGroups (P1-H5)', () => {
    const doc = {
      colors: {
        SpotA: {
          kind: 'base',
          colorType: 'spot',
          colorModel: 'cmyk',
          cmyk: { c: 0, m: 255, y: 255, k: 0 },
          spotName: 'PANTONE 185 C',
        },
        TintOfSpotA: { kind: 'tint', parentName: 'SpotA', tint: 50 },
        MixOfSpotA: {
          kind: 'mixed-ink',
          components: [
            { name: 'SpotA', type: 'spot', tint: 50 },
            { name: 'Cyan', type: 'process', tint: 20 },
          ],
        },
      },
      mixedInkGroups: [
        {
          id: 'g1',
          name: 'Group1',
          inks: [
            { name: 'SpotA', type: 'spot', initialPct: 10, repeat: 2, incrementPct: 10 },
            { name: 'Cyan', type: 'process', initialPct: 10, repeat: 2, incrementPct: 10 },
          ],
        },
      ],
    } as unknown as DocumentData;

    const renamed = renameColorInDocumentData(doc, 'SpotA', 'SpotB');
    expect((renamed.colors?.TintOfSpotA as { parentName?: string })?.parentName).toBe('SpotB');
    expect(
      (renamed.colors?.MixOfSpotA as { components?: Array<{ name: string }> })?.components?.[0]?.name,
    ).toBe('SpotB');
    expect(renamed.mixedInkGroups?.[0]?.inks[0]?.name).toBe('SpotB');
    expect(renamed.mixedInkGroups?.[0]?.inks[1]?.name).toBe('Cyan');
  });

  it('cascades renameSwatchReferencesInColorSet directly (WU-P15.1-07 / P15-M2)', () => {
    const colors = {
      BaseB: { c: 0, m: 255, y: 255, k: 0 },
      TintOfBaseA: { kind: 'tint' as const, parentName: 'BaseA', tint: 50 },
    };
    const cascaded = renameSwatchReferencesInColorSet(colors, 'BaseA', 'BaseB');
    expect((cascaded.TintOfBaseA as { parentName?: string })?.parentName).toBe('BaseB');
  });
});
