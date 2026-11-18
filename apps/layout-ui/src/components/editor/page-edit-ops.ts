/**
 * 페이지 추가/제거/순서변경/면번호 수정의 순수 데이터 연산 (ARCHITECTURE.md "Page Management").
 *
 * DOM·상태·엔진 참조 없이 `PageData` 배열만을 변환한다. 모든 함수는 입력을
 * mutate하지 않고 새 배열/객체를 반환하며, 유효 번호 해석·정렬은
 * `page-focus`의 단일 소스(`assignPageNumbers`·`sortPagesByEffectiveNumbers`·
 * `resolvePageEffectiveNumbers`)에 위임한다(재구현 금지).
 *
 * layout-ui는 `ensureIdsDeep` 통과 후 페이지에 항상 `id`가 존재하지만,
 * `PageData.id`는 엔진 타입상 optional이다. 따라서 `id`를 요구하는 page-focus
 * 헬퍼에 전달할 때는 `id ?? ''` 투영으로 브리지한다(호스트 발급 id 보장).
 */
import { resolvePageEffectiveNumbers } from 'layout-element/react';
import type { DocumentData } from 'layout-element/react';
import { assignPageNumbers } from '@/components/editor/page-focus';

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
 * 면 번호 편집 배정을 적용해 새 배정 배열을 만든다.
 *
 * {@link assignPageNumbers}로 배정 규칙(배정 전 초기 유효 번호 기반 삽입)을
 * 적용한다. auto 페이지는 explicit으로 고정하지 않는다(불변식 I-2) — 역행·
 * 중복 번호의 null 처리는 호출부가 {@link nullInvalidPageNumbers}로 수행한다.
 * 유효 번호 해석·배정 단일 소스는 page-focus이며 여기서 재구현하지 않는다.
 *
 * @param pages - 현재 페이지 배열 (auto/explicit 혼합, 문서 배열 순서)
 * @param assignments - 면 번호 배정 목록 (id 중복 시 마지막 우선)
 * @returns 배정 규칙·유효 번호 순으로 정렬된 `{ id, pageNumber? }` 배열
 * @throws 없음 — 알 수 없는 id 배정은 무시된다
 *
 * @example
 * // [p1(1), p2(auto, 유효 2)] + p1→2 배정 → p2는 auto 유지, 유효 번호 3으로 밀림
 * resolveNumberAssignments(
 *   [{ id: 'p1', pageNumber: 1 }, { id: 'p2' }],
 *   [{ id: 'p1', pageNumber: 2 }],
 * );
 * // → [{ id: 'p1', pageNumber: 2 }, { id: 'p2' }]  (p2는 auto — 유효 [2,3])
 */
export const resolveNumberAssignments = (
  pages: ReadonlyArray<PageData>,
  assignments: ReadonlyArray<{ id: string; pageNumber?: number }>,
): Array<{ id: string; pageNumber?: number }> => {
  return assignPageNumbers(pages.map(toIdNumber), assignments);
};

/**
 * 면 번호 수정 배정을 원본 `PageData` 배열에 적용한다.
 *
 * `assignPageNumbers`(위치 배정 규칙 + I-1 재정렬)로 최종 순서·번호를
 * 얻은 뒤, 반환된 `{ id, pageNumber? }`를 id 조회로 원본 전체 `PageData`에
 * 되돌린다. 배정 값이 `undefined`인 페이지는 auto로 전환(`pageNumber` 키 삭제),
 * 지정된 페이지는 그 번호를 기록한다. 입력은 mutate하지 않는다.
 *
 * @param pages - 현재 페이지 배열 (문서 배열 순서)
 * @param assignments - 면 번호 배정 목록 (id 중복 시 마지막 우선)
 * @returns 배정 규칙·유효 번호 순으로 정렬된 전체 `PageData` 배열
 * @throws 없음 — 알 수 없는 id 배정은 무시된다
 *
 * @example
 * // p3을 1번으로 이동(이후 밀기에서 충돌 해소) + p2를 auto로 전환
 * applyNumberAssignments(
 *   [p1(1), p2(2), p3(3)],
 *   [{ id: 'p3', pageNumber: 1 }, { id: 'p2' }],
 * );
 * // → [p3(1), p1(1), p2(auto)] — p2는 pageNumber 키가 삭제된 새 객체
 */
export const applyNumberAssignments = (
  pages: ReadonlyArray<PageData>,
  assignments: ReadonlyArray<{ id: string; pageNumber?: number }>,
): PageData[] => nullInvalidPageNumbers(
  mapResolvedToPages(pages, resolveNumberAssignments(pages, assignments)),
);

/**
 * 배정 순서·번호를 원본 전체 `PageData`로 되돌리는 공통 코어.
 *
 * @param pages - 원본 페이지 배열
 * @param resolved - id·번호가 확정된 배정 배열 (정렬 완료)
 * @returns 전체 `PageData` 배열 (배정 순서 유지, auto는 `pageNumber` 키 삭제)
 * @throws 없음
 */
const mapResolvedToPages = (
  pages: ReadonlyArray<PageData>,
  resolved: ReadonlyArray<IdNumber>,
): PageData[] => {
  const byId = buildById([...pages]);
  const result: PageData[] = [];
  for (const entry of resolved) {
    const original = byId.get(entry.id);
    if (original === undefined) continue;
    const next: PageData = { ...original };
    if (entry.pageNumber === undefined) delete next.pageNumber;
    else next.pageNumber = entry.pageNumber;
    result.push(next);
  }
  return result;
};

/**
 * 새 페이지를 문서 순서에 삽입하고 무효 번호를 null 처리해 반환한다.
 *
 * 삽입 위치 규칙:
 * - `page.pageNumber === undefined`(auto): `activePageId` 페이지의 **배열 바로
 *   뒤 인덱스**에 삽입한다(활성 면이 없거나 무효하면 끝에 append).
 * - 그 외(explicit): 앞 유효 번호가 `pageNumber`보다 작은 마지막 위치(번호가
 *   비감소를 유지하는 위치)에 삽입한다 — 번호를 지켜서 배치한다(규칙 2·4).
 *
 * 마지막에 {@link nullInvalidPageNumbers}로 역행·중복 번호를 auto로 되돌린다.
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
): PageData[] => {
  const result = [...pages];
  if (page.pageNumber === undefined) {
    if (activePageId !== null) {
      const index = result.findIndex((candidate) => candidate.id === activePageId);
      if (index !== -1) result.splice(index + 1, 0, page);
      else result.push(page);
    } else {
      result.push(page);
    }
  } else {
    // explicit: 번호가 비감소를 유지하는 위치(앞 유효 번호 < 번호)에 삽입 (규칙 2·4).
    const requested = Math.max(1, Math.floor(page.pageNumber));
    const effective = resolvePageEffectiveNumbers(result.map(toIdNumber));
    let insertAt = result.length;
    for (let i = 0; i < result.length; i++) {
      if ((effective[i] ?? 0) < requested) insertAt = i + 1;
      else break;
    }
    result.splice(insertAt, 0, page);
  }
  return nullInvalidPageNumbers(result);
};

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
    throw new Error('reorderPageAsAuto: orderedIds length does not match pages length');
  }
  if (new Set(orderedIds).size !== orderedIds.length) {
    throw new Error('reorderPageAsAuto: orderedIds contains duplicate ids');
  }
  const byId = buildById([...pages]);
  const unknownId = [...orderedIds].find((id) => !byId.has(id));
  if (unknownId !== undefined) {
    throw new Error('reorderPageAsAuto: orderedIds contains unknown page id');
  }
  const dragged = byId.get(draggedPageId);
  if (dragged === undefined) {
    throw new Error('reorderPageAsAuto: dragged page id is not in orderedIds');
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
