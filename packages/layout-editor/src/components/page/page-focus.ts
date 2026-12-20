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
import { pageSpreadRowOf, positionalRowOf, resolvePageEffectiveNumbers, resolvePageEffectiveSections } from 'layout-element/react';
import type { DocumentData, FrameData, MasterPageData } from 'layout-element/react';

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
  /** 적용된 마스터 접두사 (예: 'A', 'B'). 마스터 미적용 시 undefined */
  masterPrefix?: string;
  /** 적용된 마스터 ID */
  masterId?: string;
  /** 이 페이지에 지정된 시작 섹션 이름 (전방 상속 전 원본 값) */
  sectionName?: string;
  /** 전방 상속된 유효 섹션 이름 */
  effectiveSectionName?: string;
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

/** 슬롯 단일 소스 선택 — 문서 페이지는 'page-number'(홀짝), 마스터 슬롯은 'positional'(인덱스). */
export type PageFocusSlotMode = 'page-number' | 'positional';

/**
 * 페이지 패널 스트립의 행(스프레드) 배치를 계산한다.
 *
 * 슬롯은 엔진 단일 소스 `pageSpreadRowOf`(페이지 번호 홀짝 — 인디자인 대조:
 * 홀수=우/recto, 짝수=좌/verso, 1페이지=첫 행 우측 끝) 또는
 * `slotMode === 'positional'`일 때 `positionalRowOf`(배열 인덱스)를 사용한다.
 * 비어 있는 슬롯은 `null`(ghost 셀)로 표시되고, 페이지가 하나도
 * 없는 행(번호 건너뛰기로 발생)은 결과에서 제외한다.
 *
 * @param pages - 페이지 목록 (문서 순서)
 * @param spreadPages - 스프레드 구성 페이지 수 (1 이상으로 클램프)
 * @returns 행 배열. 각 행은 `spreadPages`개의 셀을 갖는다 (빈 행 제외)
 *
 * @example
 * buildPageStripRows([p1, p2, p3], 3);
 * // → [[null, null, p1], [p2, p3, null]] — 1면은 첫 행 우측 끝 (recto 시작)
 *
 * buildPageStripRows([p1, p2, p3], 2);
 * // → [[null, p1], [p2, p3]] — 1면은 첫 행 우측 끝 (recto 시작)
 */
export const buildPageStripRows = (
  pages: ReadonlyArray<PageListItem>,
  spreadPages: number,
  slotMode: PageFocusSlotMode = 'page-number',
): Array<Array<PageStripCell>> => {
  const spread = Number.isFinite(spreadPages) ? Math.max(1, Math.floor(spreadPages)) : 1;
  const grid = new Map<number, Array<PageStripCell>>();
  for (let index = 0; index < pages.length; index++) {
    const page = pages[index];
    if (page === undefined) continue;
    const slot = Math.max(1, Math.floor(page.pageNumber));
    const point = slotMode === 'positional' ? positionalRowOf(index, spread) : pageSpreadRowOf(slot, spread);
    const cells = grid.get(point.row) ?? new Array<PageStripCell>(spread).fill(null);
    cells[point.pos] = page;
    grid.set(point.row, cells);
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
export const toPageListItems = (
  pages: DocumentData['pages'],
  masters?: ReadonlyArray<MasterPageData>,
): PageListItem[] => {
  const source = pages ?? [];
  const effective = resolvePageEffectiveNumbers(
    source.map((page) => ({ id: page.id ?? '', ...(page.pageNumber !== undefined && { pageNumber: page.pageNumber }) })),
  );
  const effectiveSections = resolvePageEffectiveSections(
    source.map((page) => ({
      id: page.id ?? '',
      ...(page.sectionName !== undefined && { sectionName: page.sectionName }),
    })),
  );
  const masterPrefixById = new Map((masters ?? []).map((m) => [m.id, m.prefix]));
  const list: PageListItem[] = [];
  for (let index = 0; index < source.length; index++) {
    const page = source[index];
    const pageNumber = effective[index];
    if (!page || !page.id || pageNumber === undefined) continue;
    const masterPrefix = page.masterId ? masterPrefixById.get(page.masterId) : undefined;
    const effSection = effectiveSections[index];
    list.push({
      id: page.id,
      pageNumber,
      width: page.width,
      height: page.height,
      ...(masterPrefix !== undefined && { masterPrefix }),
      ...(page.masterId !== undefined && { masterId: page.masterId }),
      ...(page.sectionName !== undefined && page.sectionName.length > 0 && { sectionName: page.sectionName }),
      ...(effSection !== undefined && effSection.length > 0 && { effectiveSectionName: effSection }),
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
 * @returns 스프레드 행별 페이지 id 목록
 *
 * @example
 * buildPageSpreadGroups([p1, p2, p3], 2);
 * // → [['p1'], ['p2', 'p3']] — 1면은 첫 스프레드 단독 (recto 시작)
 */
export const buildPageSpreadGroups = (
  pages: ReadonlyArray<PageListItem>,
  spreadPages: number,
  slotMode: PageFocusSlotMode = 'page-number',
): string[][] =>
  buildPageStripRows(pages, spreadPages, slotMode).map((row) =>
    row
      .filter((cell): cell is PageListItem => cell !== null)
      .map((cell) => cell.id),
  );

/**
 * 걸침 연산(제거·순서변경)의 경고 대상이 되는 페이지 id 집합을 반환한다.
 *
 * 소유 면(owner): 직속 프레임에 crossPage descriptor가 있는 페이지.
 * 걸침 대상 면(target): 같은 스프레드 행에서 소유 면 우측 destCount 슬롯 범위의 페이지.
 * 행/슬롯 공식은 엔진 단일 소스 `pageSpreadRowOf(eff, spread)` 또는
 * `slotMode === 'positional'`일 때 `positionalRowOf(index, spread)`를 사용한다.
 *
 * 유효 번호는 `resolvePageEffectiveNumbers`로 계산한다. owner 판별은 직속
 * 자식 프레임만 대상으로 하며(중첩 프레임의 descriptor는 소거된다),
 * `frame.crossPage.direction === 'next'`이고 `destCount >= 1`이어야 owner다.
 * 대상 면은 소유 면과 같은 행에서 유효 번호가 더 큰 다음 `floor(destCount)`개
 * 페이지다(행 끝에서 잘림).
 *
 * @param pages - 문서 배열 순서 페이지(면번호는 auto/explicit 혼합)
 * @param spreadPages - 펼침면 구성 페이지 수
 * @returns 경고 대상 페이지 id 집합 (엔진 소거 규칙과 무관한 UX 사전 경고용 —
 *          과잉 경고는 허용, 누락은 불허)
 * @throws 없음 — 입력이 비어 있으면 빈 집합
 *
 * @example
 * // spread=3, 페이지 [2,3,4]가 한 행(row 1). 2번이 destCount=2 걸침 owner면
 * collectCrossPageInvolvedPageIds(
 *   [
 *     { id: 'p2', pageNumber: 2, children: [{ type: 'frame', left: 0, top: 0, width: 1, height: 1, crossPage: { direction: 'next', destCount: 2 } }] },
 *     { id: 'p3', pageNumber: 3, children: [] },
 *     { id: 'p4', pageNumber: 4, children: [] },
 *   ],
 *   3,
 * ); // → Set { 'p2', 'p3', 'p4' } — owner + 2개의 대상 면
 */
export const collectCrossPageInvolvedPageIds = (
  pages: ReadonlyArray<{ id: string; pageNumber?: number; children?: FrameData[] }>,
  spreadPages: number,
  slotMode: PageFocusSlotMode = 'page-number',
): Set<string> => {
  const result = new Set<string>();
  if (pages.length === 0) return result;

  const spread = Number.isFinite(spreadPages) ? Math.max(1, Math.floor(spreadPages)) : 1;
  const effective = resolvePageEffectiveNumbers(
    pages.map((page) => ({ id: page.id, ...(page.pageNumber !== undefined && { pageNumber: page.pageNumber }) })),
  );

  // 유효 번호(또는 positional 인덱스) 기준 행(row)별 페이지 그룹(오름차순 정렬).
  const rowByIndex: Array<number | undefined> = [];
  const rowGroups = new Map<number, Array<{ id: string; order: number }>>();
  for (let i = 0; i < pages.length; i++) {
    const page = pages[i];
    const eff = effective[i];
    if (!page || eff === undefined) continue;
    const row = slotMode === 'positional' ? positionalRowOf(i, spread).row : pageSpreadRowOf(eff, spread).row;
    rowByIndex[i] = row;
    const order = slotMode === 'positional' ? i : eff;
    const group = rowGroups.get(row) ?? [];
    group.push({ id: page.id, order });
    rowGroups.set(row, group);
  }
  for (const group of rowGroups.values()) {
    group.sort((a, b) => a.order - b.order);
  }

  for (let i = 0; i < pages.length; i++) {
    const page = pages[i];
    const row = rowByIndex[i];
    if (!page || row === undefined) continue;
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
 * 포커스된 페이지에 걸침 프레임이 있거나(owner) 다른 페이지의 걸침 프레임이
 * 포커스 페이지를 지나갈 때(target), 해당 걸침 프레임들이 걸쳐 있는 모든
 * 페이지 ID 목록을 유효 면번호 순서로 반환한다.
 *
 * 포커스 페이지와 직접 맞물린 걸침 프레임(owner이거나 target 범위에 포커스 페이지가 포함된 프레임)만
 * 합산하며, 걸침 프레임이 없으면 `[focusedPageId]`만 반환한다.
 *
 * @param pages - 문서 또는 마스터 슬롯 페이지 배열
 * @param spreadPages - 펼침면 구성 페이지 수
 * @param focusedPageId - 현재 포커스 페이지 ID
 * @returns 눈금자에 표시할 페이지 ID 배열
 */
export const collectCrossPageSpanGroupForPage = (
  pages: ReadonlyArray<{ id?: string; pageNumber?: number; children?: FrameData[] }>,
  spreadPages: number,
  focusedPageId: string,
  slotMode: PageFocusSlotMode = 'page-number',
): string[] => {
  if (!focusedPageId) return [];
  const validPages = pages.filter((p): p is { id: string; pageNumber?: number; children?: FrameData[] } => Boolean(p.id));
  if (validPages.length === 0) return [focusedPageId];

  const spread = Number.isFinite(spreadPages) ? Math.max(1, Math.floor(spreadPages)) : 1;
  const effective = resolvePageEffectiveNumbers(
    validPages.map((page) => ({ id: page.id, ...(page.pageNumber !== undefined && { pageNumber: page.pageNumber }) })),
  );

  const rowGroups = new Map<number, Array<{ id: string; order: number; children: FrameData[] }>>();
  let focusedRow: number | null = null;
  for (let i = 0; i < validPages.length; i++) {
    const page = validPages[i];
    const eff = effective[i];
    if (!page || eff === undefined) continue;
    const row = slotMode === 'positional' ? positionalRowOf(i, spread).row : pageSpreadRowOf(eff, spread).row;
    const order = slotMode === 'positional' ? i : eff;
    if (page.id === focusedPageId) {
      focusedRow = row;
    }
    const group = rowGroups.get(row) ?? [];
    group.push({ id: page.id, order, children: page.children ?? [] });
    rowGroups.set(row, group);
  }

  if (focusedRow === null) return [focusedPageId];
  const group = rowGroups.get(focusedRow) ?? [];
  group.sort((a, b) => a.order - b.order);

  const focusedPos = group.findIndex((entry) => entry.id === focusedPageId);
  if (focusedPos < 0) return [focusedPageId];

  const includedIndices = new Set<number>([focusedPos]);

  for (let ownerPos = 0; ownerPos < group.length; ownerPos++) {
    const entry = group[ownerPos];
    if (!entry) continue;
    let maxDestCount = 0;
    for (const frame of entry.children) {
      const descriptor = frame.crossPage;
      if (descriptor !== undefined && descriptor.direction === 'next' && descriptor.destCount >= 1) {
        maxDestCount = Math.max(maxDestCount, Math.floor(descriptor.destCount));
      }
    }
    if (maxDestCount === 0) continue;

    const endPos = Math.min(group.length - 1, ownerPos + maxDestCount);
    if (endPos <= ownerPos) continue;

    // 이 걸침 프레임 구간 [ownerPos, endPos]에 포커스 페이지가 포함되어 있으면 구간 전체 페이지를 포함한다.
    if (focusedPos >= ownerPos && focusedPos <= endPos) {
      for (let pos = ownerPos; pos <= endPos; pos++) {
        includedIndices.add(pos);
      }
    }
  }

  return [...includedIndices]
    .sort((a, b) => a - b)
    .map((pos) => group[pos]!.id);
};