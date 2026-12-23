/**
 * 페이지 추가/제거/순서변경/면번호 수정의 순수 데이터 연산 (ARCHITECTURE.md "Page Management").
 *
 * DOM·상태·엔진 참조 없이 `PageData` 배열만을 변환한다. 모든 함수는 입력을
 * mutate하지 않고 새 배열/객체를 반환하며, 유효 번호 해석은
 * `resolvePageEffectiveNumbers`(layout-element 단일 소스)에 위임한다(재구현 금지).
 *
 * layout-ui는 `ensureIdsDeep` 통과 후 페이지에 항상 `id`가 존재하지만,
 * `PageData.id`는 엔진 타입상 optional이다. 따라서 `id`를 요구하는 page-focus
 * 헬퍼에 전달할 때는 `id ?? ''` 투영으로 브리지한다(호스트 발급 id 보장).
 */
import { resolvePageEffectiveNumbers } from 'layout-element/react';
import type { DocumentData } from 'layout-element/react';
import type { PageAddPosition } from '@publix/dto';

/**
 * 페이지 삽입 위치(D-05).
 *
 * DTO(`@publix/dto` `PAGE_ADD_POSITIONS`)가 단일 소스이며, 앵커 해석은
 * {@link insertPages} JSDoc 참조.
 */
export type PageInsertPosition = PageAddPosition;

/**
 * 문서 한 페이지의 데이터. `DocumentData.pages` 원소 타입을 그대로 따른다.
 *
 * `id`·`pageNumber`는 optional(엔진 타입 계약)이지만, layout-ui 편집 경로에서는
 * `ensureIdsDeep` 후 항상 `id`가 존재한다.
 */
export type PageData = NonNullable<DocumentData['pages']>[number];

/** `pageNumber` 키가 있는지 여부와 무관하게 id·번호만 남긴 투영. */
type IdNumber = { id: string; pageNumber?: number };

/**
 * `PageData`를 id 보장 투영으로 변환한다.
 *
 * @param page - 원본 페이지
 * @returns `{ id, pageNumber? }` (id는 `?? ''` 폴백 — 호스트 발급 id 보장)
 * @throws 없음
 */
const toIdNumber = (page: PageData): IdNumber => ({
  id: page.id ?? '',
  ...(page.pageNumber !== undefined && { pageNumber: page.pageNumber }),
});

/**
 * 역행·중복으로 무효화된 explicit 번호를 null 처리해 저장 데이터를 정리한다.
 *
 * {@link resolvePageEffectiveNumbers}가 부여하는 임시(유효) 번호와 각 페이지의
 * 지정 번호를 대조해, 요청 번호가 임시 번호와 다른(앞 페이지가 점유했거나 역행한)
 * 페이지의 `pageNumber` 키를 제거해 auto로 되돌린다. 유효 번호 해석 단일 소스는
 * `resolvePageEffectiveNumbers`이며 여기서 재구현하지 않는다.
 *
 * @param pages - 정렬·배정 완료된 페이지 배열 (auto/explicit 혼합)
 * @returns 무효 번호가 null 처리된 새 배열 (입력은 mutate하지 않음)
 * @throws 없음
 *
 * @example
 * // [p1(5), p2(5)] → p2는 중복이므로 auto로 되돌려 [p1(5), p2(auto)] (유효 [5,6])
 * nullInvalidPageNumbers([
 *   { id: 'p1', pageNumber: 5, width: 200 },
 *   { id: 'p2', pageNumber: 5, width: 210 },
 * ]);
 */
export const nullInvalidPageNumbers = (pages: ReadonlyArray<PageData>): PageData[] => {
  const effective = resolvePageEffectiveNumbers(pages.map(toIdNumber));
  return pages.map((page, index) => {
    if (page.pageNumber === undefined) return page;
    const requested = Math.max(1, Math.floor(page.pageNumber));
    if (requested !== (effective[index] ?? 0)) {
      const clone: PageData = { ...page };
      delete clone.pageNumber;
      return clone;
    }
    return page;
  });
};

/** 단일 페이지 번호 수정의 결과 — 실패 사유를 구분해 다이얼로그가 표시한다. */
export type SetPageNumberResult =
  | { ok: true; pages: PageData[] }
  | { ok: false; reason: 'front-number' | 'unknown-page' };

/**
 * 단일 페이지의 면 번호를 수정한다 — 페이지 순번 규칙을 즉시 태운다.
 *
 * 수정 규칙(사용자 의도):
 * - **앞쪽 번호**(이전 페이지의 유효 번호 이하)를 지정하면 오류 — 뒤 페이지가
 *   번호를 이유로 앞으로 갈 수 없다.
 * - 그 외(**뒷쪽 번호**)는 해당 페이지에 번호를 기록하고, 그 **뒤의 모든 페이지를
 *   null 처리(auto)**해 순차로 밀어낸다. 번호가 건너뛰면 중간에 공백(gap)이 생긴다.
 *
 * @param pages - 현재 페이지 배열 (문서 배열 순서)
 * @param pageId - 수정할 페이지 id
 * @param pageNumber - 새 면 번호(1-based, 소수·0 이하는 `max(1, floor)`로 정규화)
 * @returns 성공 시 새 배열, 실패 시 `{ ok: false, reason }`
 * @throws 없음
 *
 * @example
 * // [1,2,3,4]에서 3번을 5로 수정 → 공백(4) + 뒤 null → [1,2,5,auto]
 * setPageNumber(
 *   [{ id: 'p1', pageNumber: 1 }, { id: 'p2', pageNumber: 2 },
 *    { id: 'p3', pageNumber: 3 }, { id: 'p4', pageNumber: 4 }],
 *   'p3', 5,
 * );
 * // → { ok: true, pages: [p1(1), p2(2), p3(5), p4(auto)] } (유효 [1,2,5,6])
 *
 * // [1,2,3]에서 3번을 1(앞쪽)로 수정 → 오류
 * setPageNumber(
 *   [{ id: 'p1', pageNumber: 1 }, { id: 'p2', pageNumber: 2 }, { id: 'p3', pageNumber: 3 }],
 *   'p3', 1,
 * );
 * // → { ok: false, reason: 'front-number' }
 */
export const setPageNumber = (
  pages: ReadonlyArray<PageData>,
  pageId: string,
  pageNumber: number,
): SetPageNumberResult => {
  const index = pages.findIndex((page) => page.id === pageId);
  if (index === -1) return { ok: false, reason: 'unknown-page' };

  const requested = Math.max(1, Math.floor(pageNumber));
  const effective = resolvePageEffectiveNumbers(pages.map(toIdNumber));
  const prevEffective = index === 0 ? 0 : (effective[index - 1] ?? 0);
  if (requested <= prevEffective) return { ok: false, reason: 'front-number' };

  const result = pages.map((page, i) => {
    if (i === index) return { ...page, pageNumber: requested };
    if (i > index) {
      const clone: PageData = { ...page };
      delete clone.pageNumber;
      return clone;
    }
    return page;
  });
  return { ok: true, pages: result };
};

/**
 * id → 원본 `PageData` 조회 맵을 만든다.
 *
 * @param pages - 원본 페이지 배열
 * @returns id 키 → 원본 페이지 참조 맵
 * @throws 없음
 */
const buildById = (pages: ReadonlyArray<PageData>): Map<string, PageData> => {
  const map = new Map<string, PageData>();
  for (const page of pages) map.set(page.id ?? '', page);
  return map;
};

/**
 * 새 페이지 블록(1..N)을 문서 순서에 삽입하고 무효 번호를 null 처리한다.
 *
 * 위치 규칙(D-05/D-06):
 * - `newPages[0].pageNumber !== undefined`(explicit): 첫 면의 번호가 비감소를 유지하는
 *   위치에 **블록 전체가 연속**으로 삽입된다(`position` 무시). 나머지 면은 auto(키 생략)여야 한다.
 * - auto: `position` 기준 — 'after-active'는 `anchorPageId` 인덱스 뒤, 'before-active'는
 *   인덱스 앞, 'start'는 0, 'end'는 끝. **앵커가 null·무효일 때 폴백: after-active → 끝,
 *   before-active → 처음**(현행 `insertPage` auto 폴백과 정합).
 *
 * 이 위치 규칙은 엔진 `resolveInsertedPageSlotPos`의 착지 예측(§3.2 짝 관계)과
 * 논리적으로 짝을 이룬다. 후자는 `insertAt`을 반환하지 않으므로 위임할 수 없고,
 * 이 함수가 배열 삽입 위치의 유일한 구현(단일 소스)이다 — 재구현 금지.
 *
 * 마지막에 {@link nullInvalidPageNumbers}로 역행·중복 번호를 auto로 되돌린다.
 * 유효 번호 해석 단일 소스는 `resolvePageEffectiveNumbers`이며 여기서 재구현하지 않는다.
 *
 * @param pages - 현재 페이지 배열
 * @param newPages - 삽입할 새 페이지들(id는 호출자가 genUUID로 발급 완료)
 * @param position - 삽입 위치
 * @param anchorPageId - 'after-active'/'before-active'의 기준 면 id(null 허용)
 * @returns 블록이 삽입·정규화된 새 배열 (입력은 mutate하지 않음)
 * @throws 없음
 *
 * @example
 * // 3면을 문서 끝에 연속 삽입
 * insertPages(pages, [p4, p5, p6], 'end', null);
 * // 명시적 5면 앞에 2면 블록 삽입(블록 전체가 4와 5 사이)
 * insertPages(pages, [auto1, auto2], 'before-active', 'p5');
 */
export const insertPages = (
  pages: ReadonlyArray<PageData>,
  newPages: ReadonlyArray<PageData>,
  position: PageInsertPosition,
  anchorPageId: string | null,
): PageData[] => {
  const first = newPages[0];
  if (first === undefined) return [...pages];
  const result = [...pages];
  if (first.pageNumber !== undefined) {
    // explicit: 첫 면 번호 기준 정렬 위치에 블록 전체를 연속 삽입 (position 무시).
    const requested = Math.max(1, Math.floor(first.pageNumber));
    const effective = resolvePageEffectiveNumbers(result.map(toIdNumber));
    let insertAt = result.length;
    for (let i = 0; i < result.length; i++) {
      if ((effective[i] ?? 0) < requested) insertAt = i + 1;
      else break;
    }
    result.splice(insertAt, 0, ...newPages);
  } else {
    const anchorIndex =
      anchorPageId !== null
        ? result.findIndex((candidate) => candidate.id === anchorPageId)
        : -1;
    if (position === 'start') {
      result.splice(0, 0, ...newPages);
    } else if (position === 'end') {
      result.push(...newPages);
    } else if (position === 'before-active') {
      // 앵커가 없으면 처음에 삽입(D-05 폴백).
      result.splice(anchorIndex === -1 ? 0 : anchorIndex, 0, ...newPages);
    } else {
      // after-active: 앵커 뒤, 앵커가 없으면 끝(현행 insertPage 폴백과 동일).
      if (anchorIndex === -1) result.push(...newPages);
      else result.splice(anchorIndex + 1, 0, ...newPages);
    }
  }
  return nullInvalidPageNumbers(result);
};

/**
 * 새 페이지를 문서 순서에 삽입하고 무효 번호를 null 처리해 반환한다.
 *
 * 단일 면 추가의 기존 계약(자동은 `activePageId` 바로 뒤, explicit은 번호 정렬)
 * 그대로 {@link insertPages}에 위임하는 얇은 래퍼다 — 삽입 규칙의 단일 소스는
 * {@link insertPages}다. 착지 예측은 엔진 `resolveInsertedPageSlotPos`가
 * {@link insertPages}의 위치 규칙과 짝을 이룬다(§3.2).
 *
 * @param pages - 현재 페이지 배열
 * @param page - 삽입할 새 페이지 (호스트가 `id` 발급 완료)
 * @param activePageId - 활성 면 id (auto 삽입 위치 기준, null 허용)
 * @returns 새 페이지가 삽입·정규화된 배열 (입력은 mutate하지 않음)
 * @throws 없음
 *
 * @example
 * // auto 삽입 — 활성 면 뒤
 * insertPage([p1(1), p2(2)], autoPage, 'p1'); // → [p1(1), autoPage, p2(2)]
 *
 * // explicit 삽입 — 번호 위치에 배치 (gap 허용)
 * insertPage([p1(1), p3(3)], explicit5, null); // → [p1(1), p3(3), explicit5(5)]
 */
export const insertPage = (
  pages: ReadonlyArray<PageData>,
  page: PageData,
  activePageId: string | null,
): PageData[] => insertPages(pages, [page], 'after-active', activePageId);

/**
 * 드래그한 페이지를 auto로 전환해 목표 순서로 재배치한다.
 *
 * 드래그된 페이지를 clone한 뒤 `pageNumber` 키를 삭제(auto 전환)하고, 나머지
 * 페이지를 `orderedIds` 순서로 재구성한 뒤 auto clone을
 * `orderedIds.indexOf(draggedPageId)` 위치에 삽입한다. 마지막에
 * {@link nullInvalidPageNumbers}로 auto 전환·역행으로 무효화된 번호를 null
 * 처리한다(앞 페이지 우선권 — 유효 번호는 비감소).
 *
 * @param pages - 현재 페이지 배열 (문서 배열 순서)
 * @param orderedIds - 드롭 확정 시점의 전체 페이지 id 순서 (길이 = pages 길이)
 * @param draggedPageId - 드래그된 페이지 id
 * @returns 재배치·정규화된 페이지 배열 (입력은 mutate하지 않음)
 * @throws {Error} `reorderPageAsAuto: orderedIds length does not match pages length` — 길이 불일치
 * @throws {Error} `reorderPageAsAuto: orderedIds contains duplicate ids` — id 중복
 * @throws {Error} `reorderPageAsAuto: orderedIds contains unknown page id` — 알 수 없는 id
 *
 * @example
 * // [p1, p2, p3]에서 p3를 맨 앞으로 드래그 (p3는 explicit 3 → auto 전환)
 * reorderPageAsAuto(
 *   [{ id: 'p1', pageNumber: 1 }, { id: 'p2', pageNumber: 2 }, { id: 'p3', pageNumber: 3 }],
 *   ['p3', 'p1', 'p2'],
 *   'p3',
 * );
 * // → [{ id: 'p3' }, { id: 'p1' }, { id: 'p2' }]
 * //   (p3는 auto→유효 1, p1·p2는 번호가 무효화되어 auto로 되돌아감 — 유효 [1,2,3])
 */
export const reorderPageAsAuto = (
  pages: ReadonlyArray<PageData>,
  orderedIds: ReadonlyArray<string>,
  draggedPageId: string,
): PageData[] => {
  if (orderedIds.length !== pages.length) {
    throw new Error('reorderPageAsAuto: orderedIds 길이가 페이지 수와 일치하지 않습니다.');
  }
  if (new Set(orderedIds).size !== orderedIds.length) {
    throw new Error('reorderPageAsAuto: orderedIds에 중복된 id가 있습니다.');
  }
  const byId = buildById([...pages]);
  const unknownId = [...orderedIds].find((id) => !byId.has(id));
  if (unknownId !== undefined) {
    throw new Error('reorderPageAsAuto: orderedIds에 알 수 없는 페이지 id가 있습니다.');
  }
  const dragged = byId.get(draggedPageId);
  if (dragged === undefined) {
    throw new Error('reorderPageAsAuto: 드래그한 페이지 id가 orderedIds에 없습니다.');
  }

  const autoClone: PageData = { ...dragged };
  delete autoClone.pageNumber;

  const rest: PageData[] = [];
  for (const id of orderedIds) {
    if (id === draggedPageId) continue;
    const page = byId.get(id);
    if (page !== undefined) rest.push(page);
  }

  const result = [...rest];
  const insertAt = orderedIds.indexOf(draggedPageId);
  result.splice(insertAt, 0, autoClone);
  return nullInvalidPageNumbers(result);
};
