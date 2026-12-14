import {
  LayoutFrameElement,
  LayoutPageElement,
  LayoutTextFrameElement,
  type LayoutDocumentElement,
} from "layout-element";
import {
  buildTextHighlightItems,
  collectDocumentTextMatches,
  inlineToPlain,
  replaceTextInRange,
  type DocumentData,
  type DocumentEngine,
  type DocumentTextMatch,
  type EditManager,
  type FindTextOptions,
  type TextHighlightItem,
} from "layout-element/react";
import { beginMutationBatch, endMutationBatch } from "../components/util/mutation-batch";

/**
 * 찾기/바꾸기 세션의 비-React 오케스트레이션 deps 주입 계약.
 *
 * `applyLayoutOps`의 deps 주입 패턴을 따른다 — 세션 로직은 호스트(React 훅)와
 * 문서 요소/매니저/스냅샷을 직접 결합하지 않고, 호스트가 제공하는 함수로만
 * 오케스트레이션한다.
 */
export type FindReplaceSessionDeps = {
  /** 문서 요소 (DocumentEngine·페이지 요소 접근). */
  docElement: LayoutDocumentElement;
  /** 편집 매니저 (focus/blur·textChange 알림). */
  manager: EditManager;
  /** 편집 후 문서 데이터를 동기 반환하는 layout-editor 내부 함수 (syncPageDataFromElement 래핑). */
  syncPageData: () => DocumentData;
  /** 호스트 히스토리 pushSnapshot (use-editor-history). */
  pushSnapshot: (data?: DocumentData, meta?: { actor?: string; label?: string }) => void;
  /** 단일 매치 이동 후 스크롤·마운트 보장 (handlePreflightSelectIssue 계약 재사용). */
  navigateToFrame: (pageId: string, frameId: string) => void;
  /** 커밋 앵커 프레임의 마운트 보장 (usePageMountManager.ensureMounted 계약 — parked 페이지 매치 치환 대응, D-7). */
  ensureMounted: (pageId: string) => void;
  /** 페이지 마운트 변경 이벤트(`MOUNT_CHANGE_EVENT`)를 발행하는 PageMountManager 타깃. */
  mountTarget?: EventTarget | null;
};

/** id로 문서 내 요소를 조회한다 (CSS.escape로 id 셀렉터 주입 방지). */
const findById = (root: LayoutDocumentElement, id: string): Element | null =>
  root.querySelector(`#${CSS.escape(id)}`);

/**
 * 텍스트 프레임 요소를 id로 해석한다.
 *
 * `match.frameId`(textFrame 엔진 id)가 직접 `x-layout-text-frame`이거나, 프레임
 * 안에 중첩된 텍스트 프레임일 수 있다 — `applyLayoutOps`의 `text.replace`
 * 해석 경로와 동일하게 둘 다 수용한다.
 *
 * @param root - 문서 요소
 * @param id - 텍스트 프레임 id
 * @returns 해석된 텍스트 프레임 요소, 없으면 null
 * @throws 없음
 */
const resolveTextFrame = (
  root: LayoutDocumentElement,
  id: string,
): LayoutTextFrameElement | null => {
  const target = findById(root, id);
  if (target instanceof LayoutTextFrameElement) return target;
  if (target instanceof LayoutFrameElement) {
    const nested = target.querySelector("x-layout-text-frame");
    return nested instanceof LayoutTextFrameElement ? nested : null;
  }
  return null;
};

/**
 * 텍스트 프레임 id가 속한 페이지 id를 조회한다.
 *
 * 엔진 트리는 parked 페이지를 계속 소유하므로 마운트 상태와 무관하게 조회된다 —
 * 스레드 head 프레임의 커밋 앵커 페이지를 해석하는 데 사용한다.
 *
 * @param engine - 문서 엔진
 * @param frameId - 텍스트 프레임 id
 * @returns 소속 페이지 id, 미발견이면 undefined
 * @throws 없음
 */
const pageIdOfTextFrame = (
  engine: DocumentEngine,
  frameId: string,
): string | undefined => {
  for (const page of engine.pageEngines) {
    if (page.findEngineById(frameId) !== undefined) {
      return page.data.id;
    }
  }
  return undefined;
};

/**
 * 스토리 id의 head 프레임 id(`textFrameIds[0]`)를 조회한다.
 *
 * 스레드 스토리의 콘텐츠 소유자는 head 프레임이다 — 모두 치환(D-9)은 head 프레임
 * 요소에 커밋해야 한다.
 *
 * @param engine - 문서 엔진
 * @param storyId - 스토리 id
 * @returns head 프레임 id, 미발견이면 undefined
 * @throws 없음
 */
const storyHeadFrameId = (
  engine: DocumentEngine,
  storyId: string,
): string | undefined => {
  const story = engine.data.stories?.find((s) => s.id === storyId);
  return story?.textFrameIds?.[0];
};

/** 커밋 후 문서를 재검색해 새 매치 목록을 반환한다 (스테일 오프셋 폐기). */
const collectAfter = (
  deps: FindReplaceSessionDeps,
  options: FindTextOptions,
): DocumentTextMatch[] => {
  const engine = deps.docElement.engine;
  return engine === undefined ? [] : collectDocumentTextMatches(engine, options);
};

/** 모두 치환(D-9)의 콘텐츠 타깃 그룹 — 스레드는 storyId, 단일 프레임은 frameId. */
type ContentGroup = {
  /** 콘텐츠 소유 프레임 id (스레드 = head, 단일 = frameId). */
  ownerId: string;
  /** 커밋 앵커 페이지 id (head 프레임 또는 매치 페이지). */
  ownerPageId: string;
  /** 그룹에 속한 매치 (오프셋 공간 동일). */
  matches: DocumentTextMatch[];
};

/**
 * 매치를 콘텐츠 타깃 단위로 그룹핑한다 (D-9).
 *
 * 같은 스토리를 공유하는 스레드 프레임 매치는 오프셋 공간이 같으므로 한 그룹으로
 * 합성해야 한다 — 프레임별 그룹핑은 앞선 치환이 뒤 프레임의 스테일 오프셋을 소비하는
 * 결함을 만든다.
 *
 * @param engine - 문서 엔진 (스토리 head·페이지 해석용)
 * @param matches - 그룹핑할 매치
 * @returns 콘텐츠 타깃별 그룹 (매치 등장 순서 보존)
 * @throws 없음
 */
const groupByContentTarget = (
  engine: DocumentEngine,
  matches: readonly DocumentTextMatch[],
): ContentGroup[] => {
  const groups: ContentGroup[] = [];
  const byKey = new Map<string, ContentGroup>();
  for (const match of matches) {
    const key =
      match.storyId !== undefined ? `story:${match.storyId}` : `frame:${match.frameId}`;
    let group = byKey.get(key);
    if (group === undefined) {
      const ownerId =
        match.storyId !== undefined
          ? (storyHeadFrameId(engine, match.storyId) ?? match.frameId)
          : match.frameId;
      const ownerPageId =
        match.storyId !== undefined
          ? (pageIdOfTextFrame(engine, ownerId) ?? match.pageId)
          : match.pageId;
      group = { ownerId, ownerPageId, matches: [] };
      byKey.set(key, group);
      groups.push(group);
    }
    group.matches.push(match);
  }
  return groups;
};

/**
 * 검색 실행 — `collectDocumentTextMatches` 래핑 + 엔진 커밋 보장.
 *
 * `syncPageData`로 dirty 엔진을 flush한 뒤 문서 엔진을 읽어 검색한다 — 매치는
 * 결정적 순서(페이지 → 프레임 → 오프셋 오름차순)다.
 *
 * @param deps - 세션 deps (docElement·syncPageData)
 * @param options - 검색 조건 (`query`·`matchCase`·`wholeWord`)
 * @returns 문서 매치 배열 (빈 질의·엔진 부재 시 빈 배열)
 * @throws 없음
 */
export const runFindText = (
  deps: FindReplaceSessionDeps,
  options: FindTextOptions,
): DocumentTextMatch[] => {
  deps.syncPageData();
  const engine = deps.docElement.engine;
  return engine === undefined ? [] : collectDocumentTextMatches(engine, options);
};

/**
 * 매치 1건 치환 (§4.2.1 시퀀스 + §4.3 배치).
 *
 * 커밋 앵커는 커버링 프레임(`match.frameId`)이며, 스레드 프레임은 content setter가
 * `requestThreadRelayout`을 예약해 스토리 전체 writeback을 전파한다. 커밋 후
 * **전체 재검색한 `nextMatches`를 반환**해 스테일 오프셋을 소비하는 경로를 제거한다
 * (활성 매치 선택은 진행 앵커 규칙 D-15를 훅이 적용).
 *
 * @param deps - 세션 deps (ensureMounted·manager·syncPageData·pushSnapshot)
 * @param match - 치환할 매치 (커밋 직후 오프셋은 폐기됨)
 * @param replacement - 삽입할 텍스트 (`\n` 포함 가능)
 * @param options - 재검색 조건 (`query`·`matchCase`·`wholeWord`)
 * @returns `replaced: true`와 재검색된 매치 목록; 앵커 요소 미해석 시 `replaced: false`
 * @throws `match.start`/`end`가 plain 범위를 벗어나면 `replaceTextInRange`의 Error
 */
export const replaceMatch = (
  deps: FindReplaceSessionDeps,
  match: DocumentTextMatch,
  replacement: string,
  options: FindTextOptions,
): { replaced: boolean; nextMatches: DocumentTextMatch[] } => {
  deps.ensureMounted(match.pageId);
  if (deps.manager.focusedTextFrame !== null) {
    deps.manager.blurTextFrame();
  }
  if (deps.manager.focusedNote !== null) {
    deps.manager.blurNote();
  }

  if (match.noteId !== undefined) {
    const note = deps.manager.readFootnote(match.noteId);
    if (note === undefined) {
      return { replaced: false, nextMatches: collectAfter(deps, options) };
    }
    const plain = inlineToPlain(note.content).text;
    const { content, paragraphs: nextParagraphs } = replaceTextInRange(
      note.content,
      note.paragraphs,
      plain,
      match.start,
      match.end,
      replacement,
    );
    beginMutationBatch();
    try {
      deps.manager.updateFootnoteContent(match.noteId, content, nextParagraphs);
    } finally {
      endMutationBatch();
    }
    const data = deps.syncPageData();
    deps.pushSnapshot(data, { actor: "find-replace", label: "바꾸기" });
    return { replaced: true, nextMatches: collectAfter(deps, options) };
  }

  const textFrameEl = resolveTextFrame(deps.docElement, match.frameId);
  const engine = textFrameEl?.engine;
  if (textFrameEl === null || engine === undefined) {
    return { replaced: false, nextMatches: collectAfter(deps, options) };
  }

  const previousParagraphs = engine.paragraphs;
  const { content, paragraphs: nextParagraphs } = replaceTextInRange(
    engine.textContent,
    previousParagraphs,
    engine.plainText,
    match.start,
    match.end,
    replacement,
  );

  beginMutationBatch();
  try {
    textFrameEl.content = content;
    if (nextParagraphs !== previousParagraphs) {
      textFrameEl.paragraphs = nextParagraphs;
    }
    deps.manager.notifyTextChange(textFrameEl);
  } finally {
    endMutationBatch();
  }

  const data = deps.syncPageData();
  deps.pushSnapshot(data, { actor: "find-replace", label: "바꾸기" });

  return { replaced: true, nextMatches: collectAfter(deps, options) };
};

/**
 * 모두 치환 — 콘텐츠 타깃(스레드=storyId, 단일=frameId)별 역방향 순수 연쇄 합성(D-9).
 *
 * 각 그룹에서 매치를 오프셋 **내림차순**으로 `replaceTextInRange`에 연쇄 합성해
 * 그룹당 content/paragraphs를 1회 산출하고 1회 커밋한다(스레드는 head 프레임 요소).
 * 역방향 합성은 재스캔하지 않으므로 치환어가 질의를 포함해도("aa"→"aaa") 증식하지
 * 않는다. 전체 그룹을 1 배치로 묶어 undo 1스텝, 커밋 후 재검색한 `nextMatches` 반환.
 *
 * @param deps - 세션 deps (ensureMounted·manager·syncPageData·pushSnapshot)
 * @param matches - 치환할 매치 전체 (그룹핑 전 원본)
 * @param replacement - 삽입할 텍스트 (`\n` 포함 가능)
 * @param options - 재검색 조건 (`query`·`matchCase`·`wholeWord`)
 * @returns 실제 커밋된 매치 수와 재검색된 매치 목록
 * @throws 매치 오프셋이 plain 범위를 벗어나면 `replaceTextInRange`의 Error
 */
export const replaceAllMatches = (
  deps: FindReplaceSessionDeps,
  matches: readonly DocumentTextMatch[],
  replacement: string,
  options: FindTextOptions,
): { replacedCount: number; nextMatches: DocumentTextMatch[] } => {
  const engine = deps.docElement.engine;
  if (engine === undefined) return { replacedCount: 0, nextMatches: [] };

  if (deps.manager.focusedTextFrame !== null) {
    deps.manager.blurTextFrame();
  }
  if (deps.manager.focusedNote !== null) {
    deps.manager.blurNote();
  }

  type PlannedCommit = {
    element: LayoutTextFrameElement;
    content: ReturnType<typeof replaceTextInRange>["content"];
    paragraphs: ReturnType<typeof replaceTextInRange>["paragraphs"];
    paragraphsChanged: boolean;
  };

  const commits: PlannedCommit[] = [];
  const noteCommits: {
    noteId: string;
    content: ReturnType<typeof replaceTextInRange>["content"];
    paragraphs: ReturnType<typeof replaceTextInRange>["paragraphs"];
  }[] = [];
  let replacedCount = 0;

  const frameMatches = matches.filter((m) => m.noteId === undefined);
  const groups = groupByContentTarget(engine, frameMatches);
  for (const group of groups) {
    deps.ensureMounted(group.ownerPageId);
    const ownerEl = resolveTextFrame(deps.docElement, group.ownerId);
    const ownerEngine = ownerEl?.engine;
    if (ownerEl === null || ownerEngine === undefined) continue;

    let content = ownerEngine.textContent;
    let paragraphs = ownerEngine.paragraphs;
    let plain = ownerEngine.plainText;
    const descending = [...group.matches].sort((a, b) => b.start - a.start);
    for (const m of descending) {
      const result = replaceTextInRange(content, paragraphs, plain, m.start, m.end, replacement);
      content = result.content;
      paragraphs = result.paragraphs;
      plain = plain.slice(0, m.start) + replacement + plain.slice(m.end);
    }

    commits.push({
      element: ownerEl,
      content,
      paragraphs,
      paragraphsChanged: paragraphs !== ownerEngine.paragraphs,
    });
    replacedCount += group.matches.length;
  }

  const noteGroups = new Map<string, DocumentTextMatch[]>();
  for (const m of matches) {
    if (m.noteId === undefined) continue;
    const list = noteGroups.get(m.noteId);
    if (list === undefined) noteGroups.set(m.noteId, [m]);
    else list.push(m);
  }
  for (const [noteId, list] of noteGroups) {
    const note = deps.manager.readFootnote(noteId);
    if (note === undefined) continue;
    let content = note.content;
    let paragraphs = note.paragraphs;
    let plain = inlineToPlain(content).text;
    const descending = [...list].sort((a, b) => b.start - a.start);
    for (const m of descending) {
      const result = replaceTextInRange(content, paragraphs, plain, m.start, m.end, replacement);
      content = result.content;
      paragraphs = result.paragraphs;
      plain = plain.slice(0, m.start) + replacement + plain.slice(m.end);
    }
    noteCommits.push({ noteId, content, paragraphs });
    replacedCount += list.length;
  }

  beginMutationBatch();
  try {
    for (const commit of commits) {
      commit.element.content = commit.content;
      if (commit.paragraphsChanged) {
        commit.element.paragraphs = commit.paragraphs;
      }
      deps.manager.notifyTextChange(commit.element);
    }
    for (const nc of noteCommits) {
      deps.manager.updateFootnoteContent(nc.noteId, nc.content, nc.paragraphs);
    }
  } finally {
    endMutationBatch();
  }

  const data = deps.syncPageData();
  deps.pushSnapshot(data, { actor: "find-replace", label: "모두 바꾸기" });

  return { replacedCount, nextMatches: collectAfter(deps, options) };
};

/**
 * 마운트된 페이지에 하이라이트를 적용한다 (페이지별 그룹핑 후 `setTextHighlights`).
 *
 * 활성 인덱스는 각 페이지 슬라이스 기준으로 조정된다 — 활성 매치를 포함하지 않는
 * 페이지는 `activeIndex: -1`로 넘겨 활성 강조 없이 렌더한다. 매치가 0건이 된
 * 마운트 페이지는 `textHighlights = null`로 이전 하이라이트를 반드시 제거한다.
 * parked(미마운트) 페이지는 요소가 없으므로 건너뛴다(마운트 시 W-7 훅이
 * `mountchange`로 재적용).
 *
 * @param deps - 세션 deps (docElement)
 * @param matches - `collectDocumentTextMatches`가 반환한 매치 배열
 * @param activeIndex - 활성 매치의 전역 인덱스 (-1 = 없음)
 * @returns void
 * @throws 없음
 */
export const applyHighlights = (
  deps: FindReplaceSessionDeps,
  matches: readonly DocumentTextMatch[],
  activeIndex: number,
): void => {
  const engine = deps.docElement.engine;
  if (engine === undefined) return;

  const allItems =
    matches.length > 0 ? buildTextHighlightItems(engine, matches, { activeIndex }) : [];

  const itemsByPage = new Map<string, TextHighlightItem[]>();
  const pageByFrame = new Map<string, string | undefined>();
  for (const item of allItems) {
    let pageId = pageByFrame.get(item.frameId);
    if (!pageByFrame.has(item.frameId)) {
      pageId = pageIdOfTextFrame(engine, item.frameId);
      pageByFrame.set(item.frameId, pageId);
    }
    if (pageId === undefined) continue;
    const list = itemsByPage.get(pageId);
    if (list === undefined) itemsByPage.set(pageId, [item]);
    else list.push(item);
  }

  const mountedPages = deps.docElement.querySelectorAll("x-layout-page");
  for (const pageEl of mountedPages) {
    if (!(pageEl instanceof LayoutPageElement)) continue;
    const pageItems = itemsByPage.get(pageEl.id);
    pageEl.replaceTextHighlights(["find", "find-active"], pageItems ?? null);
  }
};

/**
 * 모든 마운트 페이지의 하이라이트를 제거한다.
 *
 * @param deps - 세션 deps (docElement)
 * @returns void
 * @throws 없음
 */
export const clearHighlights = (deps: FindReplaceSessionDeps): void => {
  const pages = deps.docElement.querySelectorAll("x-layout-page");
  for (const page of pages) {
    if (page instanceof LayoutPageElement) {
      page.replaceTextHighlights(["find", "find-active"], null);
    }
  }
};
