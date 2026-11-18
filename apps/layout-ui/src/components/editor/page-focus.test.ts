import { describe, it, expect } from 'vitest';
import {
  assignPageNumbers,
  collectCrossPageInvolvedPageIds,
  pushDuplicateNumbers,
  sortPagesByEffectiveNumbers,
  toPageListItems,
  type PushDuplicateNumbersResult,
} from './page-focus';
import { resolvePageEffectiveNumbers } from 'layout-element/react';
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

/** 밀기 결과의 pageNumber 배열(순서 유지). */
const numbers = (result: PushDuplicateNumbersResult): Array<number | undefined> =>
  result.pages.map((page) => page.pageNumber);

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
      'left',
    );
    expect(result).toEqual(new Set());
  });

  it('owner 전용 페이지(단일 행, 우측 이웃 없음)도 owner를 반환한다', () => {
    const result = collectCrossPageInvolvedPageIds(
      [{ id: 'p1', pageNumber: 1, children: [crossFrame(1)] }],
      1,
      'left',
    );
    expect(result).toEqual(new Set(['p1']));
  });

  it('spread 3에서 owner + 우측 2개 대상 면을 반환한다', () => {
    const result = collectCrossPageInvolvedPageIds(
      [
        { id: 'p1', pageNumber: 1, children: [crossFrame(2)] },
        { id: 'p2', pageNumber: 2, children: [] },
        { id: 'p3', pageNumber: 3, children: [] },
      ],
      3,
      'left',
    );
    expect(result).toEqual(new Set(['p1', 'p2', 'p3']));
  });

  it('spread 경계(owner가 행 마지막 슬롯)면 대상 없이 owner만 반환한다', () => {
    const result = collectCrossPageInvolvedPageIds(
      [
        { id: 'p1', pageNumber: 1, children: [] },
        { id: 'p2', pageNumber: 2, children: [] },
        { id: 'p3', pageNumber: 3, children: [crossFrame(2)] },
      ],
      3,
      'left',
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
      'left',
    );
    expect(result).toEqual(new Set());
  });

  it('한 페이지에 걸침 프레임이 여럿이면 최대 destCount 기준으로 대상 면을 수집한다', () => {
    const result = collectCrossPageInvolvedPageIds(
      [
        { id: 'p1', pageNumber: 1, children: [crossFrame(1), crossFrame(2)] },
        { id: 'p2', pageNumber: 2, children: [] },
        { id: 'p3', pageNumber: 3, children: [] },
        { id: 'p4', pageNumber: 4, children: [] },
      ],
      4,
      'left',
    );
    expect(result).toEqual(new Set(['p1', 'p2', 'p3']));
  });
});

describe('pushDuplicateNumbers', () => {
  it('1. 공백 없음 [1,2,3,4]에서 1→2 편집 → [2,3,4,5], pushed 3건', () => {
    const result = pushDuplicateNumbers(
      [
        { id: 'p1', pageNumber: 2 },
        { id: 'p2', pageNumber: 2 },
        { id: 'p3', pageNumber: 3 },
        { id: 'p4', pageNumber: 4 },
      ],
      new Set(['p1']),
    );
    expect(numbers(result)).toEqual([2, 3, 4, 5]);
    expect(result.pushed).toEqual([
      { id: 'p2', from: 2, to: 3 },
      { id: 'p3', from: 3, to: 4 },
      { id: 'p4', from: 4, to: 5 },
    ]);
  });

  it('2. 공백 [1,3,4]에서 1→3 편집 → [3,4,5], 공백 보존', () => {
    const result = pushDuplicateNumbers(
      [
        { id: 'p1', pageNumber: 3 },
        { id: 'p2', pageNumber: 3 },
        { id: 'p3', pageNumber: 4 },
      ],
      new Set(['p1']),
    );
    expect(numbers(result)).toEqual([3, 4, 5]);
    expect(result.pushed).toHaveLength(2);
  });

  it('3. explicit-explicit에서 편집 페이지를 유지하고 다른 쪽을 밀어낸다', () => {
    const result = pushDuplicateNumbers(
      [
        { id: 'p1', pageNumber: 2 },
        { id: 'p2', pageNumber: 2 },
      ],
      new Set(['p1']),
    );
    expect(numbers(result)).toEqual([2, 3]);
    expect(result.pushed).toEqual([{ id: 'p2', from: 2, to: 3 }]);
  });

  it('4. 편집 아닌 쪽 유지 규칙 — editedIds 우선(배열 순서보다 우선)', () => {
    const result = pushDuplicateNumbers(
      [
        { id: 'existing', pageNumber: 2 },
        { id: 'edited', pageNumber: 2 },
      ],
      new Set(['edited']),
    );
    // 편집 페이지가 배열상 뒤에 있어도 keeper가 된다.
    expect(result.pages.find((page) => page.id === 'edited')?.pageNumber).toBe(2);
    expect(result.pushed).toEqual([{ id: 'existing', from: 2, to: 3 }]);
    expect(numbers(result)).toEqual([2, 3]);
  });

  it('5. 단일 페이지·중복 없는 문서는 pushed가 비어 있다', () => {
    const single = pushDuplicateNumbers([{ id: 'p1', pageNumber: 1 }], new Set(['p1']));
    expect(single.pushed).toHaveLength(0);
    expect(numbers(single)).toEqual([1]);

    const noDuplicate = pushDuplicateNumbers(
      [
        { id: 'a', pageNumber: 1 },
        { id: 'b', pageNumber: 2 },
        { id: 'c', pageNumber: 3 },
      ],
      new Set(['b']),
    );
    expect(noDuplicate.pushed).toHaveLength(0);
    expect(numbers(noDuplicate)).toEqual([1, 2, 3]);
  });

  it('6. 서로 다른 번호로 동시 편집 → 오름차순 결과·중복 없음·pushed 비어 있음', () => {
    const result = pushDuplicateNumbers(
      [
        { id: 'a', pageNumber: 2 },
        { id: 'b', pageNumber: 4 },
        { id: 'c', pageNumber: 6 },
      ],
      new Set(['a', 'b', 'c']),
    );
    expect(result.pushed).toHaveLength(0);
    expect(numbers(result)).toEqual([2, 4, 6]);
  });

  it('7. 고정점 수렴 — 3페이지 전부 같은 번호로 편집 → [5,6,7]', () => {
    const result = pushDuplicateNumbers(
      [
        { id: 'p1', pageNumber: 5 },
        { id: 'p2', pageNumber: 5 },
        { id: 'p3', pageNumber: 5 },
      ],
      new Set(['p1', 'p2', 'p3']),
    );
    expect(numbers(result)).toEqual([5, 6, 7]);
    expect(result.pushed).toEqual([
      { id: 'p2', from: 5, to: 6 },
      { id: 'p3', from: 5, to: 7 },
    ]);
  });

  it('8. auto 페이지는 저장값이 아니라 현재 유효 번호 기준으로 밀린다(수렴 회귀)', () => {
    // 앞 페이지가 밀리며 auto 페이지의 유효 번호가 저장값(6)보다 커진 뒤(7),
    // explicit 7과 충돌한다. 저장값 기준(+1=7)이면 제자리라 수렴하지 않는다.
    const result = pushDuplicateNumbers(
      [
        { id: 'p', pageNumber: 5 },
        { id: 'auto' },
        { id: 'q', pageNumber: 5 },
        { id: 'r', pageNumber: 7 },
      ],
      new Set(['q', 'r']),
    );
    expect(numbers(result)).toEqual([5, 6, 7, 8]);
    expect(result.pages.find((page) => page.id === 'auto')).toEqual({
      id: 'auto',
      pageNumber: 8,
    });
    expect(result.pushed).toEqual([
      { id: 'p', from: 5, to: 6 },
      { id: 'auto', from: 7, to: 8 },
    ]);
  });
});

describe('sortPagesByEffectiveNumbers', () => {
  it('auto/explicit 혼합을 유효 번호 오름차순·안정 정렬한다', () => {
    const pages = [
      { id: 'a' }, // auto → 1
      { id: 'b', pageNumber: 5 }, // explicit → 5
      { id: 'c' }, // auto → 6
      { id: 'd', pageNumber: 2 }, // explicit → 2
    ];
    expect(sortPagesByEffectiveNumbers(pages).map((page) => page.id)).toEqual(['a', 'd', 'b', 'c']);
  });

  it('같은 유효 번호는 원래 인덱스 순(안정 정렬)을 유지한다', () => {
    const pages = [
      { id: 'x', pageNumber: 2 },
      { id: 'y', pageNumber: 2 },
    ];
    expect(sortPagesByEffectiveNumbers(pages).map((page) => page.id)).toEqual(['x', 'y']);
  });

  it('빈 배열은 빈 배열을 반환한다', () => {
    expect(sortPagesByEffectiveNumbers([])).toEqual([]);
  });

  it('입력 배열을 mutate하지 않는다 (원본 순서 유지)', () => {
    const pages = [
      { id: 'b', pageNumber: 3 },
      { id: 'a' },
      { id: 'c', pageNumber: 1 },
    ];
    const before = pages.map((page) => page.id);
    const result = sortPagesByEffectiveNumbers(pages);
    expect(result).not.toBe(pages);
    expect(pages.map((page) => page.id)).toEqual(before);
  });
});

describe('assignPageNumbers', () => {
  it('1. 중간 페이지를 auto로 전환하면 위치 유지 + 키 생략', () => {
    const result = assignPageNumbers(
      [
        { id: 'p1', pageNumber: 1 },
        { id: 'p2', pageNumber: 2 },
        { id: 'p3', pageNumber: 3 },
      ],
      [{ id: 'p2', pageNumber: undefined }],
    );
    expect(result.map((page) => page.id)).toEqual(['p1', 'p2', 'p3']);
    expect(result[1]).toEqual({ id: 'p2' });
    expect(Object.keys(result[1] ?? {})).not.toContain('pageNumber');
  });

  it('2. 마지막 페이지를 최소 번호로 이동하면 맨 앞 삽입 + 유효 번호 오름차순', () => {
    const result = assignPageNumbers(
      [
        { id: 'p1', pageNumber: 1 },
        { id: 'p2', pageNumber: 2 },
        { id: 'p3', pageNumber: 3 },
      ],
      [{ id: 'p3', pageNumber: 1 }],
    );
    expect(result.map((page) => page.id)).toEqual(['p3', 'p1', 'p2']);
    expect(result[0]).toEqual({ id: 'p3', pageNumber: 1 });
    expect(resolvePageEffectiveNumbers(result)).toEqual([1, 1, 2]);
  });

  it('3. 첫 페이지를 점유된 중간 번호로 이동하면 중복 유효 번호 발생(후속 push)', () => {
    const result = assignPageNumbers(
      [
        { id: 'p1', pageNumber: 1 },
        { id: 'p2', pageNumber: 2 },
        { id: 'p3', pageNumber: 3 },
      ],
      [{ id: 'p1', pageNumber: 2 }],
    );
    expect(result.map((page) => page.id)).toEqual(['p1', 'p2', 'p3']);
    expect(result.map((page) => page.pageNumber)).toEqual([2, 2, 3]);
    expect(resolvePageEffectiveNumbers(result)).toEqual([2, 2, 3]);
  });

  it('4. 서로 다른 목표 번호 동시 배정은 목표 오름차순 처리 → 유효 번호 오름차순', () => {
    const result = assignPageNumbers(
      [
        { id: 'p1', pageNumber: 1 },
        { id: 'p2', pageNumber: 2 },
        { id: 'p3', pageNumber: 3 },
        { id: 'p4', pageNumber: 4 },
      ],
      [
        { id: 'p1', pageNumber: 3 },
        { id: 'p3', pageNumber: 1 },
      ],
    );
    expect(result.map((page) => page.id)).toEqual(['p3', 'p2', 'p1', 'p4']);
    expect(resolvePageEffectiveNumbers(result)).toEqual([1, 2, 3, 4]);
  });

  it('5. 배정에 없는 auto 페이지는 유효 번호를 유지한다', () => {
    const result = assignPageNumbers(
      [
        { id: 'p1', pageNumber: 1 },
        { id: 'p2' }, // auto → 2
        { id: 'p3', pageNumber: 3 },
      ],
      [{ id: 'p3', pageNumber: 5 }], // p3만 5로 이동 (auto p2에 영향 없음)
    );
    expect(result.map((page) => page.id)).toEqual(['p1', 'p2', 'p3']);
    expect(result[1]).toEqual({ id: 'p2' });
    expect(resolvePageEffectiveNumbers(result)).toEqual([1, 2, 5]);
  });

  it('6. 알 수 없는 id 배정은 무시한다', () => {
    const result = assignPageNumbers(
      [
        { id: 'p1', pageNumber: 1 },
        { id: 'p2', pageNumber: 2 },
      ],
      [
        { id: 'unknown', pageNumber: 5 },
        { id: 'ghost', pageNumber: undefined },
      ],
    );
    expect(result).toEqual([
      { id: 'p1', pageNumber: 1 },
      { id: 'p2', pageNumber: 2 },
    ]);
  });

  it('7. 편집 페이지 제거로 인한 auto 번호 하락이 없다 (초기 유효 번호 기준 삽입)', () => {
    const result = assignPageNumbers(
      [
        { id: 'p1', pageNumber: 1 },
        { id: 'p2' }, // auto → 유효 2
      ],
      [{ id: 'p1', pageNumber: 2 }],
    );
    expect(result.map((page) => page.id)).toEqual(['p1', 'p2']);
    expect(result[0]).toEqual({ id: 'p1', pageNumber: 2 });
    expect(result[1]).toEqual({ id: 'p2' }); // auto 유지 (I-2)
    expect(resolvePageEffectiveNumbers(result)).toEqual([2, 3]);
  });

  it('8. 전부 auto 문서에서 한 페이지만 번호 수정해도 나머지 auto가 유지된다', () => {
    const result = assignPageNumbers(
      [
        { id: 'p1' },
        { id: 'p2' },
        { id: 'p3' },
      ],
      [{ id: 'p3', pageNumber: 5 }],
    );
    expect(result.map((page) => page.id)).toEqual(['p1', 'p2', 'p3']);
    expect(result[0]).toEqual({ id: 'p1' });
    expect(result[1]).toEqual({ id: 'p2' });
    expect(result[2]).toEqual({ id: 'p3', pageNumber: 5 });
    expect(resolvePageEffectiveNumbers(result)).toEqual([1, 2, 5]);
  });
});
