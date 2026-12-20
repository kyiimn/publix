import { describe, it, expect } from 'vitest';
import {
  buildPageSpreadGroups,
  buildPageStripRows,
  collectCrossPageInvolvedPageIds,
  collectCrossPageSpanGroupForPage,
  toPageListItems,
} from '../page/page-focus';
import type { DocumentData, FrameData, PageData } from 'layout-element/react';

/** 최소 필드를 갖춘 PageData 픽스처 (auto/explicit 혼합 지원). */
const makePage = (
  id: string,
  pageNumber: number | undefined,
  width = 391,
  height = 545,
): PageData => ({
  id,
  ...(pageNumber !== undefined && { pageNumber }),
  width,
  height,
  columns: 6,
  gap: 5,
  paragraphStyle: {},
  textStyle: {},
});

/** 걸침 descriptor가 없는 빈 프레임. */
const plainFrame = (): FrameData => ({ type: 'frame', left: 0, top: 0, width: 1, height: 1 });

/** `destCount` 걸침 descriptor를 가진 직속 프레임. */
const crossFrame = (destCount: number): FrameData => ({
  type: 'frame',
  left: 0,
  top: 0,
  width: 1,
  height: 1,
  crossPage: { direction: 'next', destCount },
});

describe('toPageListItems', () => {
  it('전부 auto면 배열 순서대로 1부터 순차 부여한다', () => {
    const pages = [makePage('p1', undefined), makePage('p2', undefined), makePage('p3', undefined)];
    expect(toPageListItems(pages).map((item) => item.pageNumber)).toEqual([1, 2, 3]);
  });

  it('auto/explicit 혼합은 explicit 공백과 커서 진행을 반영한다 [auto, exp=5, auto] → [1,5,6]', () => {
    const pages = [makePage('p1', undefined), makePage('p2', 5), makePage('p3', undefined)];
    expect(toPageListItems(pages).map((item) => item.pageNumber)).toEqual([1, 5, 6]);
  });

  it('explicit 공백(gap)을 보존한다', () => {
    const pages = [makePage('p1', 1), makePage('p2', 4)];
    expect(toPageListItems(pages).map((item) => item.pageNumber)).toEqual([1, 4]);
  });

  it('id가 없는 페이지는 건너뛰되 문서 순번은 전체 배열 기준이다', () => {
    const idLess: PageData = { width: 391, height: 545, columns: 6, gap: 5, paragraphStyle: {}, textStyle: {} };
    const pages: DocumentData['pages'] = [idLess, makePage('p2', undefined)];
    expect(toPageListItems(pages).map((item) => item.pageNumber)).toEqual([2]);
  });
});

describe('collectCrossPageInvolvedPageIds', () => {
  it('crossPage descriptor가 없으면 빈 집합을 반환한다', () => {
    const result = collectCrossPageInvolvedPageIds(
      [
        { id: 'p1', pageNumber: 1, children: [plainFrame()] },
        { id: 'p2', pageNumber: 2, children: [] },
      ],
      1,
    );
    expect(result).toEqual(new Set());
  });

  it('owner 전용 페이지(단일 행, 우측 이웃 없음)도 owner를 반환한다', () => {
    const result = collectCrossPageInvolvedPageIds(
      [{ id: 'p1', pageNumber: 1, children: [crossFrame(1)] }],
      1,
    );
    expect(result).toEqual(new Set(['p1']));
  });

  it('spread 3에서 owner + 우측 2개 대상 면을 반환한다', () => {
    // 홀짝 슬롯(spread 3): row 1 = [p2(pos0), p3(pos1), p4(pos2)].
    const result = collectCrossPageInvolvedPageIds(
      [
        { id: 'p2', pageNumber: 2, children: [crossFrame(2)] },
        { id: 'p3', pageNumber: 3, children: [] },
        { id: 'p4', pageNumber: 4, children: [] },
      ],
      3,
    );
    expect(result).toEqual(new Set(['p2', 'p3', 'p4']));
  });

  it('spread 경계(owner가 행 마지막 슬롯)면 대상 없이 owner만 반환한다', () => {
    const result = collectCrossPageInvolvedPageIds(
      [
        { id: 'p1', pageNumber: 1, children: [] },
        { id: 'p2', pageNumber: 2, children: [] },
        { id: 'p3', pageNumber: 3, children: [crossFrame(2)] },
      ],
      3,
    );
    expect(result).toEqual(new Set(['p3']));
  });

  it('중첩 프레임의 crossPage는 owner 판별 대상이 아니다 (직속 자식만)', () => {
    const nested = crossFrame(1);
    const group: FrameData = { type: 'frame', left: 0, top: 0, width: 1, height: 1, children: [nested] };
    const result = collectCrossPageInvolvedPageIds(
      [
        { id: 'p1', pageNumber: 1, children: [group] },
        { id: 'p2', pageNumber: 2, children: [] },
      ],
      1,
    );
    expect(result).toEqual(new Set());
  });

  it('한 페이지에 걸침 프레임이 여럿이면 최대 destCount 기준으로 대상 면을 수집한다', () => {
    // 홀짝 슬롯(spread 4): row 1 = [p2, p3, p4, p5]. owner p2(max destCount 2) → p2,p3,p4.
    const result = collectCrossPageInvolvedPageIds(
      [
        { id: 'p2', pageNumber: 2, children: [crossFrame(1), crossFrame(2)] },
        { id: 'p3', pageNumber: 3, children: [] },
        { id: 'p4', pageNumber: 4, children: [] },
        { id: 'p5', pageNumber: 5, children: [] },
      ],
      4,
    );
    expect(result).toEqual(new Set(['p2', 'p3', 'p4']));
  });
});

describe('collectCrossPageSpanGroupForPage', () => {
  it('걸침 프레임이 없으면 포커스 페이지 단독 배열을 반환한다', () => {
    const pages = [
      { id: 'p1', pageNumber: 1, children: [plainFrame()] },
      { id: 'p2', pageNumber: 2, children: [] },
    ];
    expect(collectCrossPageSpanGroupForPage(pages, 2, 'p1')).toEqual(['p1']);
    expect(collectCrossPageSpanGroupForPage(pages, 2, 'p2')).toEqual(['p2']);
  });

  it('포커스 페이지에 걸침 프레임이 있거나(owner) 걸침 프레임이 지나가거나(target) 끝나는 페이지면 걸쳐 있는 모든 페이지를 반환한다', () => {
    // 4면 스프레드(row 1 = [p2,p3,p4,p5])에서 p2 -> p3 -> p4 (destCount: 2) 걸침 프레임, p5는 무관한 같은 행 면
    const pages = [
      { id: 'p2', pageNumber: 2, children: [crossFrame(2)] },
      { id: 'p3', pageNumber: 3, children: [] },
      { id: 'p4', pageNumber: 4, children: [] },
      { id: 'p5', pageNumber: 5, children: [] },
    ];

    // owner(p2) 포커스
    expect(collectCrossPageSpanGroupForPage(pages, 4, 'p2')).toEqual(['p2', 'p3', 'p4']);
    // 중간 지나가는 면(p3) 포커스
    expect(collectCrossPageSpanGroupForPage(pages, 4, 'p3')).toEqual(['p2', 'p3', 'p4']);
    // 끝 대상 면(p4) 포커스
    expect(collectCrossPageSpanGroupForPage(pages, 4, 'p4')).toEqual(['p2', 'p3', 'p4']);
    // 걸침과 무관한 같은 스프레드 내 면(p5) 포커스
    expect(collectCrossPageSpanGroupForPage(pages, 4, 'p5')).toEqual(['p5']);
  });

  it('포커스 페이지가 이전 면의 걸침 대상이면서 동시에 다음 면으로 걸치는 프레임을 소유하면 양쪽 걸침 구간을 모두 포함한다', () => {
    // 홀짝 슬롯(spread 3): row 1 = [p2, p3, p4].
    const pages = [
      { id: 'p2', pageNumber: 2, children: [crossFrame(1)] }, // p2-p3
      { id: 'p3', pageNumber: 3, children: [crossFrame(1)] }, // p3-p4
      { id: 'p4', pageNumber: 4, children: [] },
    ];
    expect(collectCrossPageSpanGroupForPage(pages, 3, 'p2')).toEqual(['p2', 'p3']);
    expect(collectCrossPageSpanGroupForPage(pages, 3, 'p3')).toEqual(['p2', 'p3', 'p4']);
    expect(collectCrossPageSpanGroupForPage(pages, 3, 'p4')).toEqual(['p3', 'p4']);
  });
});

describe('positional 슬롯모드 (마스터 슬롯 — 배열 인덱스=위치)', () => {
  it('collectCrossPageSpanGroupForPage — positional은 같은 행으로 묶고, 홀짝은 다른 행이다', () => {
    // 마스터 슬롯 [slot-l, slot-r] — pageNumber 없음(순차 1,2).
    const slots = [
      { id: 'slot-l', children: [crossFrame(1)] },
      { id: 'slot-r', children: [] },
    ];
    expect(collectCrossPageSpanGroupForPage(slots, 2, 'slot-l', 'positional')).toEqual(['slot-l', 'slot-r']);
    // 대조: 홀짝 모드(spread 2)는 p1=우측·p2=다음 행으로 갈라져 그룹이 분리된다.
    expect(collectCrossPageSpanGroupForPage(slots, 2, 'slot-l')).toEqual(['slot-l']);
  });

  it('buildPageStripRows / buildPageSpreadGroups — positional은 인덱스 순서로 좌→우 한 행', () => {
    const items = [
      { id: 'slot-l', pageNumber: 1, width: 100, height: 100 },
      { id: 'slot-r', pageNumber: 2, width: 100, height: 100 },
    ];
    expect(buildPageStripRows(items, 2, 'positional').map((row) => row.map((cell) => cell?.id ?? null))).toEqual([
      ['slot-l', 'slot-r'],
    ]);
    expect(buildPageSpreadGroups(items, 2, 'positional')).toEqual([['slot-l', 'slot-r']]);
    // 대조: 기본 홀짝 모드는 1면=우측 단독 행, 2면=다음 행 좌측.
    expect(buildPageStripRows(items, 2).map((row) => row.map((cell) => cell?.id ?? null))).toEqual([
      [null, 'slot-l'],
      ['slot-r', null],
    ]);
  });
});
