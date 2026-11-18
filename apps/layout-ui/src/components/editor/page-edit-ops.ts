/**
 * 페이지 추가/제거/순서변경/면번호 수정의 순수 데이터 연산 (docs/page-manage.md §4).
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
import type { DocumentData } from 'layout-element/react';
import {
  assignPageNumbers,
  sortPagesByEffectiveNumbers,
} from '@/components/editor/page-focus';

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
  pageNumber: page.pageNumber,
});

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
 * 페이지 배열을 유효 면 번호 오름차순으로 stable 정렬한 새 배열을 반환한다.
 *
 * `PageData.id`가 optional인 반면 `sortPagesByEffectiveNumbers`는 `id: string`을
 * 요구하므로, id 보장 투영으로 정렬 순서를 얻은 뒤 원본 `PageData` 참조를 그
 * 순서로 되돌린다. 유효 번호 계산·정렬 단일 소스는 `sortPagesByEffectiveNumbers`
 * (→ `resolvePageEffectiveNumbers`)이며 여기서 재구현하지 않는다.
 *
 * @param pages - 페이지 배열 (문서 배열 순서, auto/explicit 혼합)
 * @returns 유효 번호 오름차순으로 정렬된 새 배열 (같은 번호는 원래 순서 유지)
 * @throws 없음 — 입력이 비어 있으면 빈 배열
 *
 * @example
 * sortPages([
 *   { id: 'b', pageNumber: 3, width: 200, height: 280, columns: 3, gap: 5, paragraphStyle: {}, textStyle: {} },
 *   { id: 'a', width: 200, height: 280, columns: 3, gap: 5, paragraphStyle: {}, textStyle: {} }, // auto → 4
 *   { id: 'c', pageNumber: 1, width: 200, height: 280, columns: 3, gap: 5, paragraphStyle: {}, textStyle: {} },
 * ]);
 * // → [c(1), b(3), a(auto)]
 */
export const sortPages = (pages: ReadonlyArray<PageData>): PageData[] => {
  const byId = buildById([...pages]);
  const projected = pages.map(toIdNumber);
  return sortPagesByEffectiveNumbers(projected)
    .map((entry) => byId.get(entry.id))
    .filter((page): page is PageData => page !== undefined);
};

/**
 * 면 번호 수정 배정을 원본 `PageData` 배열에 적용한다.
 *
 * `assignPageNumbers`(§4.4-1 위치 배정 규칙 + I-1 재정렬)로 최종 순서·번호를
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
): PageData[] => {
  const assigned = assignPageNumbers(pages.map(toIdNumber), assignments);
  return mapResolvedToPages(pages, assigned);
};

/**
 * 밀기(`pushDuplicateNumbers`)가 산출한 배정을 원본 `PageData` 배열에 적용한다.
 *
 * `pushedPages`는 `pushDuplicateNumbers(...).pages` 출력(이미 유효 번호 정렬된
 * `{ id, pageNumber? }` 배정)이며, id 조회로 원본 전체 `PageData`에 되돌린다.
 * auto 페이지는 `pageNumber` 키를 잃고, explicit은 그 번호를 기록한다.
 * 밀기 자체는 호출부가 수행한다 — 이 함수는 배정 반영만 담당한다.
 *
 * @param pages - 현재 페이지 배열 (문서 배열 순서)
 * @param pushedPages - `pushDuplicateNumbers(...).pages` 배정 (유효 번호 정렬)
 * @returns 밀린 배정을 반영한 전체 `PageData` 배열 (배정 배열 순서 유지)
 * @throws 없음 — 알 수 없는 id 배정은 무시된다
 *
 * @example
 * // [p1(2), p2(3), p3(4)] 배정을 원본에 반영 (원본 폭·스타일 보존)
 * applyPushedNumbers(
 *   [p1(1, w:200), p2(2, w:210), p3(3, w:220)],
 *   [{ id: 'p1', pageNumber: 2 }, { id: 'p2', pageNumber: 3 }, { id: 'p3', pageNumber: 4 }],
 * );
 * // → [p1(2, w:200), p2(3, w:210), p3(4, w:220)]
 */
export const applyPushedNumbers = (
  pages: ReadonlyArray<PageData>,
  pushedPages: ReadonlyArray<{ id: string; pageNumber?: number }>,
): PageData[] => mapResolvedToPages(pages, pushedPages);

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
 * 새 페이지를 삽입한 뒤 유효 번호 순으로 정렬해 반환한다.
 *
 * 삽입 위치 규칙(doc §4.1):
 * - `page.pageNumber === undefined`(auto): `activePageId` 페이지의 **배열 바로
 *   뒤 인덱스**에 삽입한다(활성 면이 없거나 무효하면 끝에 append).
 * - 그 외(explicit): 배열 끝에 append한다(이후 정렬이 그 번호 위치로 이동).
 *
 * @param pages - 현재 페이지 배열
 * @param page - 삽입할 새 페이지 (호스트가 `id` 발급 완료)
 * @param activePageId - 활성 면 id (auto 삽입 위치 기준, null 허용)
 * @returns 새 페이지가 삽입·정렬된 배열 (입력은 mutate하지 않음)
 * @throws 없음
 *
 * @example
 * // auto 삽입 — 활성 면 뒤
 * insertPage([p1(1), p2(2)], autoPage, 'p1'); // → [p1(1), autoPage(2), p2(3)]
 *
 * // explicit 삽입 — 번호 위치로 정렬
 * insertPage([p1(1), p3(3)], explicit5, null); // → [p1(1), p3(3), explicit5(5)]
 */
export const insertPage = (
  pages: ReadonlyArray<PageData>,
  page: PageData,
  activePageId: string | null,
): PageData[] => {
  const result = [...pages];
  if (page.pageNumber === undefined && activePageId !== null) {
    const index = result.findIndex((candidate) => candidate.id === activePageId);
    if (index !== -1) result.splice(index + 1, 0, page);
    else result.push(page);
  } else {
    result.push(page);
  }
  return sortPages(result);
};

/**
 * 드래그한 페이지를 auto로 전환해 목표 순서로 재배치한다 (doc §4.3-4).
 *
 * 드래그된 페이지를 clone한 뒤 `pageNumber` 키를 삭제(auto 전환)하고, 나머지
 * 페이지를 `orderedIds` 순서로 재구성한 뒤 auto clone을
 * `orderedIds.indexOf(draggedPageId)` 위치에 삽입한다. 다른 explicit 페이지의
 * 번호는 건드리지 않는다. 마지막에 유효 번호 순으로 stable 정렬한다.
 *
 * @param pages - 현재 페이지 배열 (문서 배열 순서)
 * @param orderedIds - 드롭 확정 시점의 전체 페이지 id 순서 (길이 = pages 길이)
 * @param draggedPageId - 드래그된 페이지 id
 * @returns 재배치·정렬된 페이지 배열 (입력은 mutate하지 않음)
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
 * // → [{ id: 'p3' }, { id: 'p1', pageNumber: 1 }, { id: 'p2', pageNumber: 2 }]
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
  return sortPages(result);
};
