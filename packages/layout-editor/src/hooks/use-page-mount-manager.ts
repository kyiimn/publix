import * as React from 'react';
import { PageMountManager } from 'layout-element';
import {
  buildPageSpreadGroups,
  toPageListItems,
  type PageListItem,
} from '../components/page/page-focus';
import type { DocumentData, EditManager, LayoutDocumentElement } from 'layout-element/react';

/** 마운트 윈도우 — 가시 스프레드 앞뒤로 유지할 스프레드 수. */
const MOUNT_WINDOW_SPREADS = 1;

/**
 * 포커스가 면을 넘어 이동했을 때, 포커스 프레임이 스크롤 컨테이너와 세로로 전혀
 * 겹치지 않는 경우에만 최소 스크롤로 화면에 노출한다.
 *
 * 부분 노출 프레임은 건드리지 않는다(기존 클릭·타이핑 UX 보존 — `scrollIntoView`
 * 'nearest'가 전체 노출을 시도해 부분 스크롤이 일어나는 사고를 게이트로 차단).
 * 커서가 완전히 화면 밖인 상태를 방치하면 "빈 프레임 클릭 후 아무 변화 없음"
 * UX가 되므로 마운트(ensureMounted)·점프(ThreadStatusChip) 선례와 동일하게
 * 호스트가 노출을 소유한다.
 *
 * @param source - 포커스된 문단/이미지 요소 (null이면 no-op)
 * @param root - 스크롤 컨테이너 요소 (null이면 no-op)
 * @returns void
 * @throws 없음
 */
const revealFocusedFrameIntoView = (source: Element | null, root: HTMLElement | null): void => {
  const frame = source?.closest('x-layout-frame') ?? source;
  if (!frame || !root) return;
  const rootRect = root.getBoundingClientRect();
  const frameRect = frame.getBoundingClientRect();
  if (rootRect.height === 0 || frameRect.height === 0) return;
  const fullyOutside = frameRect.bottom <= rootRect.top || frameRect.top >= rootRect.bottom;
  if (!fullyOutside) return;
  frame.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
};

export type UsePageMountManagerOptions = {
  /** 문서 요소 ref (LayoutEditor의 layoutPageRef). */
  documentRef: React.RefObject<LayoutDocumentElement | null>;
  /** 프리뷰 스크롤 컨테이너 ref (previewScrollRef) — IntersectionObserver root. */
  scrollRef: React.RefObject<HTMLDivElement | null>;
  /** 편집기 문서 상태 — 스프레드 그룹 파생에 사용한다. */
  pageData: DocumentData;
  /** 문서의 EditManager 인스턴스 (editManagerForProvider state). 문서 요소 준비 신호이자 focusChange 소스. */
  editManager: EditManager | null;
};

export type UsePageMountManagerResult = {
  /** 특정 페이지가 속한 스프레드 전체를 즉시 마운트한다 (원자 API — 명령 직전 사용). */
  ensureSpreadMounted: (pageId: string) => void;
  /** 여러 페이지가 속한 스프레드 전체를 일괄 즉시 마운트한다 (명령 실행 전). */
  ensureSpreadsMounted: (pageIds: ReadonlyArray<string>) => void;
  /** 문서 구조 변경 후 매니저 재스캔 (스프레드 그룹 재계산은 pageData 파생으로 자동). */
  refresh: () => void;
  /** `mountchange` 이벤트를 발행하는 PageMountManager 타깃 (미준비 시 null). */
  mountTarget: EventTarget | null;
};

/**
 * 페이지 가상화 — 스프레드 단위 마운트 매니저.
 *
 * 라이브러리(`PageMountManager`)가 문서화한 호스트 계약(`docs/API.md` "DOM 가상화")을
 * 수행한다:
 *
 * 1. **수명** — 문서 요소가 준비되면({@link UsePageMountManagerOptions.editManager} 주입)
 *    매니저를 생성·attach하고 `doc.setMountManager()`로 걸침 소유 면 pin을 배선한다
 *    (crossPageSpan 활성 배선). 언마운트 시 detach + 배선 해제.
 * 2. **스프레드 그룹** — 페이지 구조(체이닝된 id·면 번호·`spreadPages`·`slotMode`)
 *    시그니처가 변할 때만 `buildPageSpreadGroups`로 그룹을 재계산해
 *    `manager.setGroups()` + `manager.refresh()`한다. 타이핑 등 콘텐츠 편집에는
 *    재계산되지 않는다 (구조 시그니처 기준).
 * 3. **포커스 노출** — `focusChange`에서 포커스된 문단/이미지가 면을 넘어 화면
 *    밖으로 이동하면 `revealFocusedFrameIntoView`로 최소 스크롤 노출한다.
 *    (포커스·선택·스레드 연결선 페이지 `pin/unpin`은 `LayoutDocumentElement`가
 *    단일 소스로 소유한다.)
 * 4. **명령 표면** — {@link UsePageMountManagerResult.ensureSpreadMounted}로 원거리
 *    페이지 명령(reveal·면 설정·반전) 전에 스프레드 마운트를 보장한다.
 *
 * 문서가 1페이지면 parked가 발생하지 않아 전체 경로가 no-op이다.
 *
 * @param options - 훅 옵션
 * @returns 스프레드 마운트 보장·재동기화 API
 * @throws 없음 — 문서 요소 미준비 시점의 호출은 no-op으로 방어한다
 *
 * @example
 * const mount = usePageMountManager({
 *   documentRef: layoutPageRef, scrollRef: previewScrollRef,
 *   pageData, editManager: editManagerForProvider,
 * });
 * // 페이지 패널 더블클릭 reveal 전 원거리 스프레드 마운트 보장
 * mount.ensureSpreadMounted(pageId);
 */
export const usePageMountManager = ({
  documentRef,
  scrollRef,
  pageData,
  editManager,
}: UsePageMountManagerOptions): UsePageMountManagerResult => {
  const managerRef = React.useRef<PageMountManager | null>(null);
  const [mountTarget, setMountTarget] = React.useState<EventTarget | null>(null);
  const lastFocusedPageIdRef = React.useRef<string | null>(null);

  const pages = React.useMemo<PageListItem[]>(
    () => toPageListItems(pageData.pages),
    [pageData],
  );
  const structureKey = React.useMemo(
    (): string =>
      `${pageData.spreadPages ?? 1}:${pageData.slotMode ?? 'page-number'}#` +
      pages.map((page) => `${page.id}:${page.pageNumber}`).join('|'),
    [pages, pageData.spreadPages, pageData.slotMode],
  );
  const spreadGroups = React.useMemo<string[][]>(
    () => buildPageSpreadGroups(pages, pageData.spreadPages ?? 1, pageData.slotMode ?? 'page-number'),
    [structureKey],
  );

  // (1) 매니저 수명 — editManager 주입(= 문서 요소 마운트) 시 생성·배선, 정리 시 detach.
  React.useEffect(() => {
    if (editManager === null) return;
    const doc = documentRef.current;
    const root = scrollRef.current;
    if (!doc || !root) return;
    const manager = new PageMountManager({
      page: doc,
      root,
      window: MOUNT_WINDOW_SPREADS,
      scale: () => doc.editManager?.scale ?? 1,
    });
    manager.attach();
    doc.setMountManager(manager);
    managerRef.current = manager;
    setMountTarget(manager);
    return () => {
      manager.detach();
      doc.setMountManager(null);
      managerRef.current = null;
      setMountTarget(null);
    };
  }, [editManager, documentRef, scrollRef]);

  // (2) 스프레드 그룹 동기화 — 구조 시그니처 변화 시에만 그룹 재계산 + 재스캔.
  //     setGroups가 먼저여야 refresh 후 첫 IO 배치가 새 그룹 기준으로 수렴한다.
  React.useEffect(() => {
    const manager = managerRef.current;
    if (!manager) return;
    manager.setGroups(spreadGroups);
    manager.refresh();
  }, [spreadGroups, editManager]);

  // (3) 포커스 노출 — 면을 넘어 화면 밖으로 이동한 포커스 프레임을 최소 스크롤로 노출한다.
  //     (포커스/선택 페이지 pin/unpin은 LayoutDocumentElement가 단일 소스로 소유한다.)
  React.useEffect(() => {
    if (editManager === null) return;
    const handleFocusChange = (): void => {
      const source: Element | null = editManager.focusedTextFrame ?? editManager.focusedImage;
      const pageId = source?.closest('x-layout-page')?.id ?? null;
      const crossedPages = pageId !== null && pageId !== lastFocusedPageIdRef.current;
      if (lastFocusedPageIdRef.current === pageId) return;
      lastFocusedPageIdRef.current = pageId;
      if (crossedPages) revealFocusedFrameIntoView(source, scrollRef.current);
    };
    editManager.addEventListener('focusChange', handleFocusChange);
    return () => {
      editManager.removeEventListener('focusChange', handleFocusChange);
      lastFocusedPageIdRef.current = null;
    };
  }, [editManager]);

  const ensureSpreadMounted = React.useCallback(
    (pageId: string): void => {
      // 원자 API — 그룹(스프레드) 폐포 마운트 + 매니저 부기 정합을 라이브러리가 소유한다.
      managerRef.current?.ensureMounted(pageId);
    },
    [],
  );

  const ensureSpreadsMounted = React.useCallback(
    (pageIds: ReadonlyArray<string>): void => {
      const manager = managerRef.current;
      if (!manager) return;
      for (const pageId of pageIds) manager.ensureMounted(pageId);
    },
    [],
  );

  const refresh = React.useCallback((): void => {
    managerRef.current?.refresh();
  }, []);

  return { ensureSpreadMounted, ensureSpreadsMounted, refresh, mountTarget };
};
