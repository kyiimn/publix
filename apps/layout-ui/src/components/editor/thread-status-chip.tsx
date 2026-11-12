import * as React from 'react';
import { cn } from '@publix/ui';
import type { EditManager, LayoutElement, LayoutFrameElement } from 'layout-element/react';
import { AlertCircle } from 'lucide-react';

type ThreadOverset = {
  storyId: string;
  tailId: string;
};

type ThreadStatusChipProps = {
  manager: EditManager | null;
  className?: string;
  /** 외부 리비전 — undo/redo 등 `threadChange`/`textChange`/`layoutResize` 이벤트를
   *  거치지 않는 스토리 변경을 반영한다. */
  revision?: number;
  /** 가상화(parked)된 면을 마운트하는 함수 (클릭 점프 시). */
  ensureSpreadMounted?: (pageId: string) => void;
  /** 문단 id → 소속 페이지 id 해석 함수 (클릭 점프 시). */
  resolveThreadPageId?: (frameId: string) => string | null;
};

/**
 * 오버셋(넘친 텍스트) 스토리 수를 표시하는 상태 칩.
 *
 * `EditManager.getThreadState`(엔진 기반)로 각 스토리의 실제 tail(삭제된 stale
 * id 제외) 오버셋을 집계한다 — `document.getElementById`를 쓰지 않으므로
 * 가상화(parked)된 면의 프레임도 누락 없이 집계된다. `threadChange`/
 * `textChange`/`layoutResize` 이벤트를 직접 구독하고, undo/redo는 `revision`
 * prop으로 갱신한다. 클릭하면 오버셋 스토리를 순회하며 해당 tail 프레임을
 * 마운트·선택·스크롤한다. 오버셋이 없으면 렌더링하지 않는다.
 *
 * @param props - 컴포넌트 props
 * @param props.manager - 편집 관리자 (null이면 렌더 없음)
 * @param props.className - 추가 CSS 클래스
 * @param props.revision - undo/redo 등 외부 변경 리비전
 * @param props.ensureSpreadMounted - parked 면 마운트 함수
 * @param props.resolveThreadPageId - 문단 → 페이지 id 해석 함수
 * @returns 오버셋 칩 또는 null
 *
 * @example
 * ```tsx
 * <ThreadStatusChip
 *   manager={editManagerForProvider}
 *   revision={threadRevision}
 *   ensureSpreadMounted={ensureSpreadMounted}
 *   resolveThreadPageId={resolveThreadPageId}
 * />
 * ```
 */
export function ThreadStatusChip({
  manager,
  className,
  revision = 0,
  ensureSpreadMounted,
  resolveThreadPageId,
}: ThreadStatusChipProps): React.ReactElement | null {
  const [eventRevision, setEventRevision] = React.useState(0);
  const [cursor, setCursor] = React.useState(0);

  React.useEffect(() => {
    if (!manager) return;
    const bump = (): void => setEventRevision((v) => v + 1);
    manager.addEventListener('threadChange', bump);
    manager.addEventListener('textChange', bump);
    manager.addEventListener('layoutResize', bump);
    return () => {
      manager.removeEventListener('threadChange', bump);
      manager.removeEventListener('textChange', bump);
      manager.removeEventListener('layoutResize', bump);
    };
  }, [manager]);

  const oversets = React.useMemo<ThreadOverset[]>(() => {
    if (!manager) return [];
    const result: ThreadOverset[] = [];
    for (const story of manager.getStories()) {
      const ids = story.textFrameIds ?? [];
      let tailId: string | null = null;
      for (const id of ids) {
        const state = manager.getThreadState(id);
        if (state?.isOverset) tailId = id;
      }
      if (tailId) result.push({ storyId: story.id ?? tailId, tailId });
    }
    return result;
  }, [manager, eventRevision, revision]);

  React.useEffect(() => {
    if (oversets.length === 0) {
      setCursor(0);
    } else if (cursor >= oversets.length) {
      setCursor(cursor % oversets.length);
    }
  }, [oversets.length, cursor]);

  if (oversets.length === 0) return null;

  const jumpToNext = (): void => {
    if (!manager || oversets.length === 0) return;
    const target = oversets[cursor % oversets.length];
    setCursor((c) => c + 1);
    if (!target) return;
    const pageId = resolveThreadPageId?.(target.tailId);
    if (pageId) ensureSpreadMounted?.(pageId);
    const frame = document.getElementById(target.tailId)?.parentElement as LayoutFrameElement | null;
    if (!frame) return;
    manager.selectLayout(frame as unknown as LayoutElement);
    frame.scrollIntoView({ block: 'center' });
  };

  return (
    <button
      type="button"
      onClick={jumpToNext}
      title="오버셋 스토리 — 클릭하여 다음 오버셋 프레임으로 이동"
      className={cn(
        'absolute left-6 bottom-6 z-100000 flex items-center gap-1.5 border bg-card px-3 py-1.5 text-xs text-destructive shadow-sm',
        className,
      )}
    >
      <AlertCircle className="size-3.5" />
      오버셋 {oversets.length}개 스토리
    </button>
  );
}
