import * as React from 'react';
import { MOUNT_CHANGE_EVENT } from 'layout-element';
import type { DocumentTextMatch } from 'layout-element/react';
import {
  applyHighlights,
  clearHighlights,
  replaceAllMatches,
  replaceMatch,
  runFindText,
  type FindReplaceSessionDeps,
} from '../lib/find-replace-session';

/** 라이브 검색 디바운스 시간(ms) — 타이핑마다 문서 전체 스캔을 방지한다. */
const SEARCH_DEBOUNCE_MS = 250;

/** 문서 구조/텍스트 변경 이벤트 수신 시 재검색 디바운스 시간(ms). */
const DOC_CHANGE_DEBOUNCE_MS = 500;

/** 재검색을 유발하는 EditManager 문서 변형 이벤트 목록(선택·포커스·프리뷰 제외). */
const DOC_CHANGE_EVENTS = [
  'textChange',
  'threadChange',
  'layoutAdd',
  'layoutRemove',
  'framePropertyChange',
  'layoutMove',
  'layoutResize',
  'lockupChange',
  'zOrderChange',
  'alignChange',
  'dragPageSpanChange',
] as const;

const targetOf = (m: DocumentTextMatch): string => m.noteId ?? m.storyId ?? m.frameId;

/** 찾기/바꾸기 결과 상태 라벨. */
type FindReplaceStatus = '' | 'no-result' | 'replaced' | 'replaced-all';

export type UseFindReplaceResult = {
  open: boolean;
  openFindReplace(): void;
  close(): void;
  query: string;
  replacement: string;
  matchCase: boolean;
  wholeWord: boolean;
  setQuery(v: string): void;
  setReplacement(v: string): void;
  setMatchCase(v: boolean): void;
  setWholeWord(v: boolean): void;
  matches: DocumentTextMatch[];
  /** 활성 매치 인덱스. -1 = 없음. */
  activeIndex: number;
  status: FindReplaceStatus;
  total: number;
  replacedCount: number;
  findNext(): void;
  findPrev(): void;
  replaceCurrent(): void;
  replaceAll(): void;
};

/**
 * 찾기/바꾸기 세션 상태를 소유하는 React 훅.
 *
 * 검색·치환·하이라이트는 `lib/find-replace-session`의 함수로만 수행하며, 엔진
 * (`layout-element`) 프리미티브를 직접 참조하지 않는다. 피처 플래그(`enabled`)
 * 가 거짓이면 모든 동작이 no-op이 된다 — W-8 배선이 플래그를 주입한다.
 *
 * - 라이브 검색: `open` 중 `query`/`matchCase`/`wholeWord` 변경 시 250ms 디바운스로
 *   재검색한다(고정 sleep 금지 — 타이머는 매 변경·언마운트 시 정리).
 * - 치환 후 진행(D-15): `replaceCurrent`는 세션이 재검색해 반환한 `nextMatches`에서
 *   방금 삽입된 치환 텍스트 끝(`start + replacement.length`) 이후의 첫 매치를
 *   활성화한다 — 글자 수 변동(4→2)과 치환어가 질의를 포함하는("aa"→"aaa") 경우에도
 *   스테일 오프셋을 소비하지 않고 방금 만든 텍스트를 재활성화하지 않는다.
 *
 * @param deps - 세션 deps (`docElement`·`manager`·`syncPageData`·`pushSnapshot`·
 *   `navigateToFrame`·`ensureMounted`)
 * @param options - `enabled` 피처 플래그(거짓이면 전체 no-op)
 * @returns 찾기/바꾸기 상태와 액션 인터페이스
 */
export const useFindReplace = (
  deps: FindReplaceSessionDeps,
  options: { enabled: boolean },
): UseFindReplaceResult => {
  const { enabled } = options;

  // deps는 호스트가 매 렌더 재생성할 수 있다 — 디바운스 효과가 deps 정체성
  // 변화로 재예약되지 않도록 최신 deps를 ref로 고정한다.
  const depsRef = React.useRef(deps);
  depsRef.current = deps;

  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState('');
  const [replacement, setReplacement] = React.useState('');
  const [matchCase, setMatchCase] = React.useState(false);
  const [wholeWord, setWholeWord] = React.useState(false);
  const [matches, setMatches] = React.useState<DocumentTextMatch[]>([]);
  const [activeIndex, setActiveIndex] = React.useState(-1);
  const [status, setStatus] = React.useState<FindReplaceStatus>('');
  const [replacedCount, setReplacedCount] = React.useState(0);

  // 이벤트 리스너(mountchange·문서 변경)가 재구독 없이 최신 상태에 접근하도록 ref 동기화.
  const matchesRef = React.useRef(matches);
  matchesRef.current = matches;
  const activeIndexRef = React.useRef(activeIndex);
  activeIndexRef.current = activeIndex;
  const queryRef = React.useRef(query);
  queryRef.current = query;
  const matchCaseRef = React.useRef(matchCase);
  matchCaseRef.current = matchCase;
  const wholeWordRef = React.useRef(wholeWord);
  wholeWordRef.current = wholeWord;
  // 치환 자신이 유발한 textChange/threadChange로 재검색이 이중 예약되지 않도록 억제한다.
  const suppressDocChangeRef = React.useRef(false);

  // ── 라이브 검색 (250ms 디바운스) ──────────────────────────────────────
  // open·query·matchCase·wholeWord 변경 시 타이머를 재예약한다. 타이머는 매 변경과
  // open→false(close)·언마운트 시 정리된다.
  React.useEffect(() => {
    if (!enabled || !open) return;
    const timer = window.setTimeout(() => {
      const current = depsRef.current;
      const next = runFindText(current, { query, matchCase, wholeWord });
      const nextActive = next.length > 0 ? 0 : -1;
      setMatches(next);
      setActiveIndex(nextActive);
      setStatus(next.length > 0 ? '' : 'no-result');
      applyHighlights(current, next, nextActive);
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [enabled, open, query, matchCase, wholeWord]);

  // ── 마운트 변경 시 하이라이트 재적용 (W-7) ────────────────────────────
  React.useEffect(() => {
    const mountTarget = deps.mountTarget;
    if (!enabled || !open || !mountTarget || typeof mountTarget.addEventListener !== 'function') {
      return;
    }
    const handleMountChange = (): void => {
      applyHighlights(depsRef.current, matchesRef.current, activeIndexRef.current);
    };
    mountTarget.addEventListener(MOUNT_CHANGE_EVENT, handleMountChange);
    return () => {
      mountTarget.removeEventListener(MOUNT_CHANGE_EVENT, handleMountChange);
    };
  }, [enabled, open, deps.mountTarget]);

  // ── 문서 변경 이벤트 수신 시 500ms 디바운스 재검색 (W-7) ────────────────
  React.useEffect(() => {
    const manager = deps.manager;
    if (!enabled || !open || !manager || typeof manager.addEventListener !== 'function') {
      return;
    }
    let timer: number | undefined;
    const handleDocChange = (): void => {
      if (suppressDocChangeRef.current) return;
      if (timer !== undefined) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        timer = undefined;
        const current = depsRef.current;
        const next = runFindText(current, {
          query: queryRef.current,
          matchCase: matchCaseRef.current,
          wholeWord: wholeWordRef.current,
        });
        const nextActive =
          next.length > 0
            ? Math.max(0, Math.min(activeIndexRef.current, next.length - 1))
            : -1;
        setMatches(next);
        setActiveIndex(nextActive);
        setStatus(next.length > 0 ? '' : 'no-result');
        applyHighlights(current, next, nextActive);
      }, DOC_CHANGE_DEBOUNCE_MS);
    };
    for (const eventName of DOC_CHANGE_EVENTS) {
      manager.addEventListener(eventName, handleDocChange);
    }
    return () => {
      if (timer !== undefined) window.clearTimeout(timer);
      for (const eventName of DOC_CHANGE_EVENTS) {
        manager.removeEventListener(eventName, handleDocChange);
      }
    };
  }, [enabled, open, deps.manager]);

  // ── 언마운트 정리 ─────────────────────────────────────────────────────
  React.useEffect(() => {
    return () => {
      clearHighlights(depsRef.current);
    };
  }, []);

  // ── 액션 ──────────────────────────────────────────────────────────────
  const openFindReplace = React.useCallback((): void => {
    if (!enabled) return;
    setOpen(true);
    // 디바운스를 기다리지 않도록 즉시 1회 검색해 결과를 확보한다.
    const current = depsRef.current;
    const next = runFindText(current, { query, matchCase, wholeWord });
    const nextActive = next.length > 0 ? 0 : -1;
    setMatches(next);
    setActiveIndex(nextActive);
    setStatus(next.length > 0 ? '' : 'no-result');
    applyHighlights(current, next, nextActive);
  }, [enabled, query, matchCase, wholeWord]);

  const close = React.useCallback((): void => {
    clearHighlights(depsRef.current);
    setOpen(false);
  }, []);

  const findNext = React.useCallback((): void => {
    if (!enabled || matches.length === 0) return;
    const nextIndex = (activeIndex + 1) % matches.length;
    const match = matches[nextIndex];
    if (match === undefined) return;
    setActiveIndex(nextIndex);
    depsRef.current.navigateToFrame(match.pageId, match.frameId);
    applyHighlights(depsRef.current, matches, nextIndex);
  }, [enabled, matches, activeIndex]);

  const findPrev = React.useCallback((): void => {
    if (!enabled || matches.length === 0) return;
    const nextIndex = (activeIndex - 1 + matches.length) % matches.length;
    const match = matches[nextIndex];
    if (match === undefined) return;
    setActiveIndex(nextIndex);
    depsRef.current.navigateToFrame(match.pageId, match.frameId);
    applyHighlights(depsRef.current, matches, nextIndex);
  }, [enabled, matches, activeIndex]);

  const replaceCurrent = React.useCallback((): void => {
    if (!enabled || matches.length === 0) return;
    if (activeIndex < 0 || activeIndex >= matches.length) return;
    const replacedMatch = matches[activeIndex];
    if (replacedMatch === undefined) return;
    const current = depsRef.current;

    suppressDocChangeRef.current = true;
    let replaced = false;
    let nextMatches: DocumentTextMatch[] = [];
    try {
      const res = replaceMatch(current, replacedMatch, replacement, {
        query,
        matchCase,
        wholeWord,
      });
      replaced = res.replaced;
      nextMatches = res.nextMatches;
    } finally {
      queueMicrotask(() => {
        suppressDocChangeRef.current = false;
      });
    }
    setReplacedCount((count) => (replaced ? count + 1 : count));

    if (nextMatches.length === 0) {
      setMatches([]);
      setActiveIndex(-1);
      setStatus('no-result');
      applyHighlights(current, [], -1);
      return;
    }

    // D-15 진행 앵커:
    // 1) 같은 타깃 내 방금 치환된 텍스트 끝(start + replacement.length) 이후 매치 우선
    // 2) 없으면 치환된 매치 이후 타깃의 첫 매치 (치환 전 activeIndex 이전의 다른 타깃은 건너뜀)
    // 3) 전부 없으면 리스트 처음(0)으로 랩
    const anchorTarget = targetOf(replacedMatch);
    const cutoff = replacedMatch.start + replacement.length;
    let otherBeforeRemaining = 0;
    for (let i = 0; i < activeIndex; i++) {
      const m = matches[i];
      if (m !== undefined && targetOf(m) !== anchorTarget) {
        otherBeforeRemaining++;
      }
    }
    const firstRemaining = nextMatches.findIndex((m) => {
      if (targetOf(m) === anchorTarget) {
        return m.start >= cutoff;
      }
      if (otherBeforeRemaining > 0) {
        otherBeforeRemaining--;
        return false;
      }
      return true;
    });
    const nextActive = firstRemaining === -1 ? 0 : firstRemaining;
    const nextMatch = nextMatches[nextActive];
    setMatches(nextMatches);
    setActiveIndex(nextActive);
    setStatus('replaced');
    if (nextMatch) {
      current.navigateToFrame(nextMatch.pageId, nextMatch.frameId);
    }
    applyHighlights(current, nextMatches, nextActive);
  }, [enabled, matches, activeIndex, replacement, query, matchCase, wholeWord]);

  const replaceAll = React.useCallback((): void => {
    if (!enabled || matches.length === 0) return;
    const current = depsRef.current;

    suppressDocChangeRef.current = true;
    let count = 0;
    let nextMatches: DocumentTextMatch[] = [];
    try {
      const res = replaceAllMatches(current, matches, replacement, {
        query,
        matchCase,
        wholeWord,
      });
      count = res.replacedCount;
      nextMatches = res.nextMatches;
    } finally {
      queueMicrotask(() => {
        suppressDocChangeRef.current = false;
      });
    }
    const nextActive = nextMatches.length > 0 ? 0 : -1;
    setReplacedCount(count);
    setMatches(nextMatches);
    setActiveIndex(nextActive);
    setStatus('replaced-all');
    applyHighlights(current, nextMatches, nextActive);
  }, [enabled, matches, replacement, query, matchCase, wholeWord]);

  return {
    open,
    openFindReplace,
    close,
    query,
    replacement,
    matchCase,
    wholeWord,
    setQuery,
    setReplacement,
    setMatchCase,
    setWholeWord,
    matches,
    activeIndex,
    status,
    total: matches.length,
    replacedCount,
    findNext,
    findPrev,
    replaceCurrent,
    replaceAll,
  };
};
