/**
 * 페이지 포커스(활성 페이지) 추적 방식 정의와 포커스 해석 순수 헬퍼.
 *
 * 다중 페이지 문서에서 페이지 범위 명령(면 설정·좌우 반전 등)의 대상이 되는
 * "포커스 페이지"를 결정하는 방식(모드)과, 저장된 포커스 복원·뷰 중심 페이지
 * 계산 등 DOM 없이 테스트 가능한 순수 함수를 제공한다.
 *
 * 모드는 InDesign의 active page 3층(뷰/선택/패널) 사례를 반영해 신호원별로
 * 정의한다. 단일 포커스 상태를 공유하며, 모드는 "어떤 신호가 상태를 자동
 * 갱신할 수 있는가"만 결정한다 — 모드가 달라져도 페이지 패널의 수동 지정은
 * 항상 동작한다.
 */
import { resolvePageEffectiveNumbers } from 'layout-element/react';
import type { DocumentData, FrameData } from 'layout-element/react';

/**
 * 페이지 포커스 추적 방식.
 * - `'auto'`: 계층형 — 선택/삽입점이 있으면 해당 페이지(최우선), 없으면 최근 조작·보기 중심 페이지 (기본값)
 * - `'selection'`: 선택 요소/커서(삽입점)가 속한 페이지를 따라간다 (InDesign `parentPage` 모델)
 * - `'interaction'`: 마지막으로 클릭한 페이지를 따라간다
 * - `'view'`: 화면(뷰포트) 중심에 가장 가까운 페이지를 따라간다 (InDesign `activePage` "front-most page" 모델)
 * - `'manual'`: 자동 추적 없음 — 페이지 패널에서 지정한 페이지를 유지한다
 */
export type PageFocusMode = 'auto' | 'selection' | 'interaction' | 'view' | 'manual';

/** 페이지 패널 스트립에 표시할 페이지 항목. */
export type PageListItem = {
  /** 페이지 요소 id (`ensureIdsDeep` 통과 후 항상 존재) */
  id: string;
  /** 면 번호 (1-based). 미지정 시 문서 순번으로 대체된 값 */
  pageNumber: number;
  /** 페이지 너비(mm) — 스트립 셀 종횡비 계산에 사용 */
  width: number;
  /** 페이지 높이(mm) — 스트립 셀 종횡비 계산에 사용 */
  height: number;
};

/** `EditorMetadata`에 저장되는 페이지 포커스 상태. */
export type PersistedPageFocus = {
  /** 추적 방식 */
  mode: PageFocusMode;
  /** 포커스 페이지 id (없으면 null) */
  pageId: string | null;
  /** 포커스 면 번호 (없으면 null) */
  pageNumber: number | null;
};

/** 기본 추적 방식 — 자동(계층형). */
export const DEFAULT_PAGE_FOCUS_MODE: PageFocusMode = 'auto';

/** 추적 방식 콤보박스 옵션 (라벨·설명 포함). */
export const PAGE_FOCUS_MODE_OPTIONS: ReadonlyArray<{
  value: PageFocusMode;
  label: string;
  description: string;
}> = [
  {
    value: 'auto',
    label: '자동',
    description: '선택한 요소가 있으면 해당 페이지를, 없으면 최근 조작·화면 중심 페이지를 따라갑니다.',
  },
  {
    value: 'selection',
    label: '선택 추적',
    description: '선택한 요소나 커서가 있는 페이지를 포커스로 유지합니다.',
  },
  {
    value: 'interaction',
    label: '조작 추적',
    description: '마지막으로 클릭한 페이지를 포커스로 유지합니다.',
  },
  {
    value: 'view',
    label: '보기 추적',
    description: '화면 중심에 보이는 페이지를 포커스로 유지합니다.',
  },
  {
    value: 'manual',
    label: '수동',
    description: '자동 추적 없이 페이지 패널에서 선택한 페이지를 유지합니다.',
  },
];

/**
 * 저장된 포커스(pageId 우선, 실패 시 pageNumber)를 현재 페이지 목록에서 복원한다.
 *
 * id 없이 저장된 파일(id가 세션마다 재발급)은 pageId 매칭이 실패하므로
 * pageNumber 매칭으로 폴백한다. 둘 다 실패하면 첫 페이지를 반환한다.
 *
 * @param pages - 현재 문서의 페이지 목록 (문서 순서)
 * @param persisted - 이전 세션에서 저장한 포커스 (없으면 undefined)
 * @returns 복원된 페이지 항목. 페이지가 없으면 null
 *
 * @example
 * matchInitialFocus(
 *   [{ id: 'p1', pageNumber: 1 }, { id: 'p2', pageNumber: 2 }],
 *   { mode: 'manual', pageId: 'gone', pageNumber: 2 },
 * ); // → { id: 'p2', pageNumber: 2 } — pageId 불일치 → pageNumber로 복원
 */
export const matchInitialFocus = (
  pages: ReadonlyArray<PageListItem>,
  persisted: Partial<PersistedPageFocus> | undefined,
): PageListItem | null => {
  const first = pages[0];
  if (!first) return null;
  if (persisted?.pageId) {
    const byId = pages.find((page) => page.id === persisted.pageId);
    if (byId) return byId;
  }
  if (persisted?.pageNumber != null) {
    const byNumber = pages.find((page) => page.pageNumber === persisted.pageNumber);
    if (byNumber) return byNumber;
  }
  return first;
};

/**
 * 기준점(뷰포트 중심)에 사각형 중심이 가장 가까운 항목의 인덱스를 반환한다.
 *
 * `보기 추적` 모드에서 뷰포트 중심 페이지를 고르는 계산의 순수 코어.
 * DOM 직접 접근 없이 rect 배열만 받아 단위 테스트가 가능하다.
 * 면적 0 사각형(렌더되지 않은 페이지)은 후보에서 제외한다.
 *
 * @param rects - 후보 사각형 (viewport 기준 좌표)
 * @param center - 기준점 (뷰포트 중심)
 * @returns 가장 가까운 항목의 인덱스. 유효 후보가 없으면 null
 *
 * @example
 * pickNearestCenterIndex(
 *   [{ left: 0, top: 0, width: 100, height: 100 }, { left: 500, top: 0, width: 100, height: 100 }],
 *   { x: 520, y: 50 },
 * ); // → 1 — 두 번째 사각형 중심(550, 50)이 더 가깝다
 */
export const pickNearestCenterIndex = (
  rects: ReadonlyArray<{ left: number; top: number; width: number; height: number }>,
  center: { x: number; y: number },
): number | null => {
  let bestIndex: number | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (let i = 0; i < rects.length; i++) {
    const rect = rects[i];
    if (!rect || (rect.width <= 0 && rect.height <= 0)) continue;
    const dx = rect.left + rect.width / 2 - center.x;
    const dy = rect.top + rect.height / 2 - center.y;
    const distance = dx * dx + dy * dy;
    if (distance < bestDistance) {
      bestDistance = distance;
      bestIndex = i;
    }
  }
  return bestIndex;
};

/** 스프레드 행의 셀 — 페이지 또는 빈 슬롯(ghost). */
export type PageStripCell = PageListItem | null;

/**
 * 페이지 패널 스트립의 행(스프레드) 배치를 계산한다.
 *
 * 문서 요소의 `_layoutPageOrder`와 같은 오프셋 컨벤션을 따른다
 * (recto/verso 시작): `pageStart`는 페이지 흐름이 그리드의 어느 쪽에서
 * 시작하는지를 결정한다 — `'left'`이면 1페이지가 첫 슬롯을 채우고 각 행이
 * `spreadPages`개씩 가득 차게 이어지며 (verso 시작), `'right'`이면 1페이지
 * 앞에 `spreadPages - 1`개의 빈 슬롯을 두어 첫 행 우측 끝에서 시작한다
 * (recto 시작). 선형 인덱스 `lead + (pageNumber - 1)`을 행/열로 나눈다.
 * 비어 있는 슬롯은 `null`(ghost 셀)로 표시되고, 페이지가 하나도
 * 없는 행(번호 건너뛰기로 발생)은 결과에서 제외한다.
 *
 * @param pages - 페이지 목록 (문서 순서)
 * @param spreadPages - 스프레드 구성 페이지 수 (1 이상으로 클램프)
 * @param pageStart - 첫 페이지 시작 방향
 * @returns 행 배열. 각 행은 `spreadPages`개의 셀을 갖는다 (빈 행 제외)
 *
 * @example
 * buildPageStripRows([p1, p2, p3], 3, 'left');
 * // → [[p1, p2, p3]] — 첫 행이 가득 찬다 (verso 시작)
 *
 * buildPageStripRows([p1, p2, p3], 2, 'right');
 * // → [[null, p1], [p2, p3]] — 1면은 첫 행 우측 끝 (recto 시작)
 */
export const buildPageStripRows = (
  pages: ReadonlyArray<PageListItem>,
  spreadPages: number,
  pageStart: 'left' | 'right',
): Array<Array<PageStripCell>> => {
  const spread = Math.max(1, Math.floor(spreadPages));
  const lead = pageStart === 'right' ? spread - 1 : 0;
  const grid = new Map<number, Array<PageStripCell>>();
  for (const page of pages) {
    const slot = Math.max(1, Math.floor(page.pageNumber));
    const linear = lead + slot - 1;
    const row = Math.floor(linear / spread);
    const pos = linear % spread;
    const cells = grid.get(row) ?? new Array<PageStripCell>(spread).fill(null);
    cells[pos] = page;
    grid.set(row, cells);
  }
  return [...grid.keys()]
    .sort((a, b) => a - b)
    .map((row) => grid.get(row) ?? []);
};

/**
 * `DocumentData.pages`에서 패널 스트립·포커스 추적·가상화가 공유하는
 * 페이지 항목 목록을 만든다.
 *
 * id가 없는 페이지는 건너뛰고(`ensureIdsDeep` 통과 후에는 항상 존재),
 * 면 번호는 `resolvePageEffectiveNumbers`로 유도한 유효 번호를 사용한다
 * (auto/explicit 혼합 시 explicit 공백·커서 진행을 그대로 반영). 이 목록이
 * 스트립 슬롯·마운트 그룹·포커스 번호가 파생되는 layout-ui 단일 수렴점이다.
 *
 * @param pages - 문서 페이지 배열 (`DocumentData.pages`)
 * @returns 페이지 항목 목록 (문서 순서)
 * @throws 없음 — 예외를 발생시키지 않는다
 *
 * @example
 * toPageListItems([
 *   { id: 'p1', width: 391, height: 545 },                        // auto → 1
 *   { id: 'p2', pageNumber: 5, width: 391, height: 545 },          // explicit → 5 (next=6)
 *   { id: 'p3', width: 391, height: 545 },                         // auto → 6
 * ]);
 * // → [{ id: 'p1', pageNumber: 1, ... }, { id: 'p2', pageNumber: 5, ... }, { id: 'p3', pageNumber: 6, ... }]
 */
export const toPageListItems = (pages: DocumentData['pages']): PageListItem[] => {
  const source = pages ?? [];
  const effective = resolvePageEffectiveNumbers(
    source.map((page) => ({ id: page.id ?? '', ...(page.pageNumber !== undefined && { pageNumber: page.pageNumber }) })),
  );
  const list: PageListItem[] = [];
  for (let index = 0; index < source.length; index++) {
    const page = source[index];
    const pageNumber = effective[index];
    if (!page || !page.id || pageNumber === undefined) continue;
    list.push({
      id: page.id,
      pageNumber,
      width: page.width,
      height: page.height,
    });
  }
  return list;
};

/**
 * 스프레드(면 펼침) 마운트 그룹 목록을 계산한다.
 *
 * `buildPageStripRows`와 동일한 행 배정 규칙(면 번호 기반, recto/verso 시작,
 * ghost 슬롯)으로 페이지 id를 행별 그룹으로 묶는다. `PageMountManager.setGroups`
 * 의 입력으로 소비되어 가상화 마운트 단위가 스프레드가 되도록 한다.
 * ghost 슬롯은 제외하고 실존 페이지 id만 남긴다 (번호 건너뛰기로 통째로
 * 비는 행은 `buildPageStripRows`가 이미 제외한다).
 *
 * @param pages - 페이지 목록 (문서 순서)
 * @param spreadPages - 스프레드 구성 페이지 수 (1 이상으로 클램프)
 * @param pageStart - 첫 페이지 시작 방향
 * @returns 스프레드 행별 페이지 id 목록
 *
 * @example
 * buildPageSpreadGroups([p1, p2, p3], 2, 'right');
 * // → [['p1'], ['p2', 'p3']] — 1면은 첫 스프레드 단독 (recto 시작)
 */
export const buildPageSpreadGroups = (
  pages: ReadonlyArray<PageListItem>,
  spreadPages: number,
  pageStart: 'left' | 'right',
): string[][] =>
  buildPageStripRows(pages, spreadPages, pageStart).map((row) =>
    row
      .filter((cell): cell is PageListItem => cell !== null)
      .map((cell) => cell.id),
  );

/**
 * 걸침 연산(제거·순서변경)의 경고 대상이 되는 페이지 id 집합을 반환한다.
 *
 * 소유 면(owner): 직속 프레임에 crossPage descriptor가 있는 페이지.
 * 걸침 대상 면(target): 같은 스프레드 행에서 소유 면 우측 destCount 슬롯 범위의 페이지.
 * 행/슬롯 공식은 엔진과 동일하다: `lead = pageStart === 'right' ? spread - 1 : 0`,
 * `row = floor((lead + eff - 1) / spread)`.
 *
 * 유효 번호는 `resolvePageEffectiveNumbers`로 계산한다. owner 판별은 직속
 * 자식 프레임만 대상으로 하며(중첩 프레임의 descriptor는 소거된다),
 * `frame.crossPage.direction === 'next'`이고 `destCount >= 1`이어야 owner다.
 * 대상 면은 소유 면과 같은 행에서 유효 번호가 더 큰 다음 `floor(destCount)`개
 * 페이지다(행 끝에서 잘림).
 *
 * @param pages - 문서 배열 순서 페이지(면번호는 auto/explicit 혼합)
 * @param spreadPages - 펼침면 구성 페이지 수
 * @param pageStart - 첫 페이지 시작 방향
 * @returns 경고 대상 페이지 id 집합 (엔진 소거 규칙과 무관한 UX 사전 경고용 —
 *          과잉 경고는 허용, 누락은 불허)
 * @throws 없음 — 입력이 비어 있으면 빈 집합
 *
 * @example
 * // spread=3, left 시작: 페이지 [1,2,3]이 한 행. 1번이 destCount=2 걸침 owner면
 * collectCrossPageInvolvedPageIds(
 *   [
 *     { id: 'p1', pageNumber: 1, children: [{ type: 'frame', left: 0, top: 0, width: 1, height: 1, crossPage: { direction: 'next', destCount: 2 } }] },
 *     { id: 'p2', pageNumber: 2, children: [] },
 *     { id: 'p3', pageNumber: 3, children: [] },
 *   ],
 *   3,
 *   'left',
 * ); // → Set { 'p1', 'p2', 'p3' } — owner + 2개의 대상 면
 */
export const collectCrossPageInvolvedPageIds = (
  pages: ReadonlyArray<{ id: string; pageNumber?: number; children?: FrameData[] }>,
  spreadPages: number,
  pageStart: 'left' | 'right',
): Set<string> => {
  const result = new Set<string>();
  if (pages.length === 0) return result;

  const spread = Math.max(1, Math.floor(spreadPages));
  const lead = pageStart === 'right' ? spread - 1 : 0;
  const effective = resolvePageEffectiveNumbers(
    pages.map((page) => ({ id: page.id, ...(page.pageNumber !== undefined && { pageNumber: page.pageNumber }) })),
  );

  // 유효 번호 기준 행(row)별 페이지 그룹(유효 번호 오름차순 정렬).
  const rowGroups = new Map<number, Array<{ id: string; eff: number }>>();
  for (let i = 0; i < pages.length; i++) {
    const page = pages[i];
    const eff = effective[i];
    if (!page || eff === undefined) continue;
    const row = Math.floor((lead + eff - 1) / spread);
    const group = rowGroups.get(row) ?? [];
    group.push({ id: page.id, eff });
    rowGroups.set(row, group);
  }
  for (const group of rowGroups.values()) {
    group.sort((a, b) => a.eff - b.eff);
  }

  for (let i = 0; i < pages.length; i++) {
    const page = pages[i];
    const eff = effective[i];
    if (!page || eff === undefined) continue;
    const children = page.children ?? [];
    // 한 페이지에 걸침 프레임이 여럿이면 최대 destCount를 사용한다(누락 불허).
    let destCount = 0;
    for (const frame of children) {
      const descriptor = frame.crossPage;
      if (descriptor !== undefined && descriptor.direction === 'next' && descriptor.destCount >= 1) {
        destCount = Math.max(destCount, Math.floor(descriptor.destCount));
      }
    }
    if (destCount === 0) continue;

    const row = Math.floor((lead + eff - 1) / spread);
    const group = rowGroups.get(row) ?? [];
    const ownerPos = group.findIndex((entry) => entry.id === page.id);
    result.add(page.id);
    const end = Math.min(group.length, ownerPos + 1 + destCount);
    for (let t = ownerPos + 1; t < end; t++) {
      const entry = group[t];
      if (entry) result.add(entry.id);
    }
  }

  return result;
};

/**
 * 페이지 목록을 유효 면 번호 오름차순으로 stable 정렬한 새 배열을 반환한다.
 *
 * 유효 번호는 `resolvePageEffectiveNumbers`(단일 소스)로 계산한다. 정렬은
 * 안정적이며(유효 번호가 같으면 원래 배열 인덱스 순 유지), 입력 배열을 mutate
 * 하지 않고 페이지 객체의 `pageNumber` 키를 추가/제거하지 않는다(원소 참조를
 * 그대로 재배치). I-1 재정렬의 공통 정렬 코어다.
 *
 * @param pages - 페이지 목록 (문서 배열 순서, auto/explicit 혼합)
 * @returns 유효 번호 오름차순으로 정렬된 새 배열 (같은 번호는 원래 순서 유지)
 * @throws 없음 — 입력이 비어 있으면 빈 배열
 *
 * @example
 * // [exp=3, auto, exp=1] → 유효 번호 [3, 4, 1] (auto는 앞 exp=3의 커서 4를 잇는다)
 * // 정렬 후 유효 번호 [1, 3, 4] — exp=1, exp=3, auto 순서가 된다
 * sortPagesByEffectiveNumbers([
 *   { id: 'b', pageNumber: 3 },   // 유효 번호 3
 *   { id: 'a' },                  // auto → 유효 번호 4
 *   { id: 'c', pageNumber: 1 },   // 유효 번호 1
 * ]);
 * // → [{ id: 'c', pageNumber: 1 }, { id: 'b', pageNumber: 3 }, { id: 'a' }]
 */
export const sortPagesByEffectiveNumbers = <T extends { id: string; pageNumber?: number }>(
  pages: ReadonlyArray<T>,
): T[] => {
  const effective = resolvePageEffectiveNumbers(
    pages.map((page) => ({ id: page.id, ...(page.pageNumber !== undefined && { pageNumber: page.pageNumber }) })),
  );
  return pages
    .map((page, index) => ({ page, effective: effective[index] ?? 0, index }))
    .sort((a, b) => a.effective - b.effective || a.index - b.index)
    .map((entry) => entry.page);
};

/**
 * 면 번호 수정 배정을 적용해 새 페이지 배정 배열을 만든다 (위치 배정 규칙).
 *
 * `assignments`는 다이얼로그에서 받은 배정 목록이며, 같은 id가 중복되면 마지막이
 * 우선한다. 배정 규칙:
 * - 배정 값이 `undefined`인 페이지(→ auto 전환)는 현재 배열 위치를 유지하되
 *   `pageNumber` 키를 잃는다(새 객체 `{ id }`).
 * - 명시적(`pageNumber` 지정) 배정 페이지는 기존 배열에서 제거된 뒤, 목표 번호
 *   오름차순으로 "(배정 전 초기 유효 번호 < 목표 번호)인 마지막 페이지 뒤"
 *   (없으면 맨 앞)에 삽입된다. 삽입 위치는 편집 페이지 제거 후 재계산이 아니라
 *   배정 전 초기 유효 번호 기준이므로, auto 페이지가 번호 하락하지 않는다.
 * - 배정이 없는 페이지는 그대로 유지된다(같은 객체 참조 허용) — auto를 explicit로
 *   변환하지 않는다(불변식 I-2).
 *
 * 마지막에 `sortPagesByEffectiveNumbers`를 적용해 유효 번호 오름차순(I-1)을
 * 보장한다. 중복 번호는 여기서 해소하지 않는다 — 역행·중복 번호의 null 처리는
 * 호출부가 수행한다. 입력은 mutate하지 않고, 편집된 페이지는 항상 새 객체로
 * 만든다.
 *
 * @param pages - 현재 페이지 목록 (문서 배열 순서, auto/explicit 혼합)
 * @param assignments - 면 번호 배정 목록 (id 중복 시 마지막 우선)
 * @returns 새 배정 배열 (유효 번호 오름차순, auto는 `pageNumber` 키 생략)
 * @throws 없음 — 알 수 없는 id 배정은 무시된다
 *
 * @example
 * // p3(3)을 1로 이동 → 유효 번호 1 중복 발생
 * // (이후 null 처리로 p1·p2가 auto로 되돌아가 유효 [1,2,3]로 해소)
 * assignPageNumbers(
 *   [
 *     { id: 'p1', pageNumber: 1 },
 *     { id: 'p2', pageNumber: 2 },
 *     { id: 'p3', pageNumber: 3 },
 *   ],
 *   [{ id: 'p3', pageNumber: 1 }],
 * );
 * // → [
 * //   { id: 'p3', pageNumber: 1 },
 * //   { id: 'p1', pageNumber: 1 },   // 유효 번호 1 중복 (p3과 충돌)
 * //   { id: 'p2', pageNumber: 2 },
 * // ]
 */
export const assignPageNumbers = (
  pages: ReadonlyArray<{ id: string; pageNumber?: number }>,
  assignments: ReadonlyArray<{ id: string; pageNumber?: number }>,
): Array<{ id: string; pageNumber?: number }> => {
  const knownIds = new Set(pages.map((page) => page.id));

  // 배정 맵 (id 중복 시 마지막 우선, tie-break용 마지막 입력 인덱스 보관).
  const byId = new Map<string, { pageNumber?: number; index: number }>();
  assignments.forEach((assignment, index) => {
    byId.set(assignment.id, { pageNumber: assignment.pageNumber, index });
  });

  const result: Array<{ id: string; pageNumber?: number }> = [];
  for (const page of pages) {
    const assignment = byId.get(page.id);
    if (!assignment) {
      result.push(page); // 배정 없음 → 그대로 유지
      continue;
    }
    if (assignment.pageNumber === undefined) {
      result.push({ id: page.id }); // auto 전환 → 키 제거, 위치 유지
    }
    // 명시적 배정 → 기존 배열에서 제거 (이후 오름차순 재삽입)
  }

  const explicit: Array<{ id: string; pageNumber: number; index: number }> = [];
  for (const [id, assignment] of byId) {
    if (assignment.pageNumber === undefined) continue;
    if (!knownIds.has(id)) continue; // 알 수 없는 id 무시
    explicit.push({ id, pageNumber: assignment.pageNumber, index: assignment.index });
  }
  explicit.sort((a, b) => a.pageNumber - b.pageNumber || a.index - b.index);

  // 배정 전 초기 유효 번호 — 삽입 위치는 편집 페이지 제거 후 재계산이 아니라
  // 이 값 기준으로 잡아, 제거로 인한 auto 페이지 번호 하락을 방지한다.
  const initialEffective = new Map<string, number>();
  const initial = resolvePageEffectiveNumbers(pages);
  pages.forEach((page, index) => initialEffective.set(page.id, initial[index] ?? 1));

  for (const entry of explicit) {
    let insertAt = 0;
    for (let i = 0; i < result.length; i++) {
      if ((initialEffective.get(result[i]?.id ?? '') ?? 0) < entry.pageNumber) insertAt = i + 1;
    }
    result.splice(insertAt, 0, { id: entry.id, pageNumber: entry.pageNumber });
  }

  return sortPagesByEffectiveNumbers(result);
};