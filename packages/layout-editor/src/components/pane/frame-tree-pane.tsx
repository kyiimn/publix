import * as React from 'react';
import type {
  CrossPageInboundEntry,
  DocumentData,
  EditManager,
  EditManagerEvent,
  LayoutDocumentElement,
} from 'layout-element/react';
import { cn } from '@publix/ui';
import { type LayoutEditorRole } from '../frame/frame-role';
import { useEditManagerContext } from '../../contexts/edit-manager-context';
import { FrameTreeRow } from './frame-tree-row';
import {
  buildFrameTreeModel,
  diffFlashTargets,
  flattenVisibleRows,
  isTreeNodeExpanded,
  type FrameTreeNode,
  type FrameTreeModel,
  type VisibleTreeRow,
} from './frame-tree-model';
import {
  FRAME_TREE_COLUMNS,
  FRAME_TREE_DRAG_THRESHOLD_PX,
  FRAME_TREE_FLASH_MS,
  FRAME_TREE_GRID_TEMPLATE,
} from './frame-tree-constants';

/**
 * 프레임 트리 패널 — 우측 사이드바 "프레임" 탭 루트.
 *
 * 표시 범위는 포커스 면 하나이며, 구조·순서·lockup·걸침 변경은 `pageData`
 * prop 갱신으로만 재파생된다. 선택 하이라이트만 `layoutSelectionChange`
 * 이벤트를 별도 구독한다(모델 재파생 없음).
 *
 * @file src/components/pane/frame-tree-pane.tsx
 */

/** LayoutEditor가 주입한다 (pagePane과 동일 채널). */
export type FrameTreeHostProps = {
  activePageId: string | null;
  /** 편집 모드 — 역할 기반 강제 잠금 판정에 사용한다 */
  editorRole?: LayoutEditorRole;
  /** 마스터 편집 모드 여부 */
  isMasterEditing?: boolean;
  /** 마스터 상속 항목 잠금 해제(Override) 콜백 */
  onOverrideMasterFrame?: (pageId: string, masterOriginId: string) => void;
  /** Override된 프레임 부모 마스터에서 분리(Detach) 콜백 */
  onDetachMasterFrame?: (pageId: string, frameId: string) => void;
  /** 호스트 확인 다이얼로그 요청 — 실제 삭제는 호스트의 기존 확인 경로가 수행한다 */
  onDeleteRequest: () => void;
};

export type FrameTreePaneProps = FrameTreeHostProps & {
  /** EditorSidebar가 자체 prop을 전달 */
  pageData: DocumentData | undefined;
};

/** DnD 드래그 유닛 — lockup이면 uid(멤버 전체 이동), frame이면 프레임 id. */
type DragState = {
  unitKey: string;
  parentId: string;
  frameIds: string[];
  anchor: { frameId: string; position: 'before' | 'after' } | null;
};

/** 삽입선 히트 — `visual`은 목록 표시 기준(위/아래), `anchorFrameId`는 엔진 앵커. */
type DropHit = {
  rowFrameId: string;
  visual: 'before' | 'after';
  anchorFrameId: string;
};

/**
 * 포커스 면 PageEngine의 걸침 유입 레지스트리를 읽는다.
 *
 * `pageData` 신원 변경이 재판독 트리거다 — 엔진 레지스트리는 문서 레이아웃마다
 * 재생성되므로 데이터 스냅샷과 함께 읽어야 최신이다.
 *
 * @param manager - 현재 문서의 EditManager (없으면 빈 배열)
 * @param activePageId - 포커스 면 id
 * @returns 유입 엔트리 스냅샷
 * @throws 없음
 */
const readInbound = (
  manager: EditManager | null,
  activePageId: string | null,
): readonly CrossPageInboundEntry[] => {
  const host = manager?.pageEl;
  if (!host || host.localName !== 'x-layout-document') return [];
  const docElement = host as LayoutDocumentElement;
  const engines = docElement.engine?.pageEngines ?? [];
  return engines.find((engine) => engine.data.id === activePageId)?.crossPageInbound ?? [];
};

/**
 * 프레임 노드가 편집 가능한 텍스트 단락을 감싸면 그 id를 반환한다.
 *
 * @param node - 트리 노드
 * @returns text-frame/텍스트 콘텐츠 id (없으면 undefined)
 * @throws 없음
 */
const textFrameIdOf = (node: FrameTreeNode): string | undefined => {
  const children = node.frameData?.children;
  if (children === undefined || Array.isArray(children)) return undefined;
  if (children.type !== 'text-frame' && children.type !== 'text') return undefined;
  return children.id;
};

/**
 * 행 선택 하이라이트 여부 — lockup 노드는 전 멤버가 선택됐을 때만 강조한다.
 *
 * @param node - 트리 노드
 * @param selectedIds - 캔버스 선택 프레임 id 집합
 * @returns 강조 표시 여부
 * @throws 없음
 */
const isRowSelected = (node: FrameTreeNode, selectedIds: ReadonlySet<string>): boolean => {
  if (node.kind !== 'lockup') return selectedIds.has(node.frameId);
  const members = node.memberFrameIds ?? [];
  return members.length > 0 && members.every((memberId) => selectedIds.has(memberId));
};

/**
 * 프레임 트리 패널.
 *
 * - 현재 포커스된 면의 모든 객체를 프레임 단위로 표시한다.
 * - lockup 멤버는 계층 노드 하위에, 걸침 프레임은 소유면·상대면 각각 표시된다.
 * - 행 클릭/Ctrl/Shift 선택은 캔버스 선택과 동일 결과를 만든다.
 * - 접힌 컨테이너의 하위가 바뀌면 해당 행이 1회 플래시한다.
 *
 * @param props - {@link FrameTreePaneProps}
 * @returns 프레임 트리 패널 요소
 *
 * @example
 * ```tsx
 * <FrameTreePane
 *   pageData={pageData}
 *   activePageId={activePageId}
 *   onDeleteRequest={() => setDeleteConfirmOpen(true)}
 * />
 * ```
 */
export const FrameTreePane = ({
  pageData,
  activePageId,
  editorRole,
  isMasterEditing,
  onOverrideMasterFrame,
  onDetachMasterFrame,
  onDeleteRequest,
}: FrameTreePaneProps): React.ReactElement => {
  const editManager = useEditManagerContext();
  const [expandedMap, setExpandedMap] = React.useState<Record<string, boolean>>({});
  const [selectedIds, setSelectedIds] = React.useState<Set<string>>(() => new Set());
  const [flashIds, setFlashIds] = React.useState<Set<string>>(() => new Set());
  const [focusRowFrameId, setFocusRowFrameId] = React.useState<string | null>(null);
  const [dragState, setDragState] = React.useState<DragState | null>(null);
  const [dropHit, setDropHit] = React.useState<DropHit | null>(null);

  const prevModelRef = React.useRef<FrameTreeModel | null>(null);
  const rowRefs = React.useRef<Map<string, HTMLElement>>(new Map());
  const clearFlashTimerRef = React.useRef<number | null>(null);
  const selectionAnchorRef = React.useRef<string | null>(null);
  const dragStateRef = React.useRef<DragState | null>(null);
  const dropHitRef = React.useRef<DropHit | null>(null);
  const visibleRowsRef = React.useRef<VisibleTreeRow[]>([]);
  const suppressClickRef = React.useRef(false);
  const dragCleanupRef = React.useRef<(() => void) | null>(null);

  const inbound = React.useMemo(
    () => readInbound(editManager, activePageId),
    [pageData, activePageId, editManager],
  );

  const model = React.useMemo(
    () => buildFrameTreeModel({ pageData, focusedPageId: activePageId, inbound, editorRole, isMasterEditing }),
    [pageData, activePageId, inbound, editorRole, isMasterEditing],
  );

  const visibleRows = React.useMemo(
    () => flattenVisibleRows(model, expandedMap),
    [model, expandedMap],
  );

  const nodeByFrameId = React.useMemo(() => {
    const map = new Map<string, FrameTreeNode>();
    for (const row of visibleRows) map.set(row.node.frameId, row.node);
    return map;
  }, [visibleRows]);

  React.useEffect(() => {
    visibleRowsRef.current = visibleRows;
  }, [visibleRows]);

  React.useEffect(() => () => {
    dragCleanupRef.current?.();
  }, []);

  React.useEffect(() => {
    const manager = editManager;
    if (!manager) return undefined;
    setSelectedIds(new Set(
      manager.selectedLayouts.map((element) => element.id).filter((id) => id.length > 0),
    ));
    const handler = (event: EditManagerEvent): void => {
      const ids = (event.selectedLayouts ?? [])
        .map((element) => element.id)
        .filter((id) => id.length > 0);
      setSelectedIds(new Set(ids));
    };

    manager.addEventListener('layoutSelectionChange', handler);
    return () => manager.removeEventListener('layoutSelectionChange', handler);
  }, [editManager]);

  React.useEffect(() => {
    const previous = prevModelRef.current;
    const targets = diffFlashTargets(previous, model, expandedMap);
    prevModelRef.current = model;
    if (targets.length === 0) return;
    setFlashIds((current) => {
      const next = new Set(current);
      for (const target of targets) next.add(target);
      return next;
    });
    if (clearFlashTimerRef.current !== null) window.clearTimeout(clearFlashTimerRef.current);
    clearFlashTimerRef.current = window.setTimeout(() => {
      clearFlashTimerRef.current = null;
      setFlashIds(new Set());
    }, FRAME_TREE_FLASH_MS);
  }, [model, expandedMap]);

  React.useEffect(() => () => {
    if (clearFlashTimerRef.current !== null) window.clearTimeout(clearFlashTimerRef.current);
  }, []);

  React.useEffect(() => {
    const first = selectedIds.values().next();
    if (first.done === true) return;
    const element = rowRefs.current.get(first.value);
    element?.scrollIntoView({ block: 'nearest' });
  }, [selectedIds]);

  React.useEffect(() => {
    if (visibleRows.length === 0) return;
    if (focusRowFrameId !== null && nodeByFrameId.has(focusRowFrameId)) return;
    const first = visibleRows[0];
    if (first !== undefined) setFocusRowFrameId(first.node.frameId);
  }, [visibleRows, nodeByFrameId, focusRowFrameId]);

  const registerRef = React.useCallback((frameId: string, element: HTMLElement | null): void => {
    if (element === null) rowRefs.current.delete(frameId);
    else rowRefs.current.set(frameId, element);
  }, []);

  const handleToggle = React.useCallback((frameId: string): void => {
    const node = nodeByFrameId.get(frameId);
    if (node === undefined) return;
    setExpandedMap((current) => ({ ...current, [frameId]: !isTreeNodeExpanded(node, current) }));
  }, [nodeByFrameId]);

  const handleSelect = React.useCallback((
    node: FrameTreeNode,
    modifiers: { ctrlKey: boolean; shiftKey: boolean },
  ): void => {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return;
    }
    const manager = editManager;
    if (!manager) return;
    setFocusRowFrameId(node.frameId);

    if (node.kind === 'lockup') {
      manager.selectLockup(node.frameId, modifiers.ctrlKey);
      selectionAnchorRef.current = node.frameId;
      return;
    }
    if (node.lockupUid !== undefined) {
      manager.selectLockup(node.lockupUid, modifiers.ctrlKey);
      selectionAnchorRef.current = node.frameId;
      return;
    }
    if (modifiers.shiftKey) {
      const anchorId = selectionAnchorRef.current ?? node.frameId;
      const from = visibleRows.findIndex((row) => row.node.frameId === anchorId);
      const to = visibleRows.findIndex((row) => row.node.frameId === node.frameId);
      if (from === -1 || to === -1) {
        manager.selectLayoutExclusive(node.frameId);
        return;
      }
      const start = Math.min(from, to);
      const end = Math.max(from, to);
      const ids = new Set<string>();
      for (const row of visibleRows.slice(start, end + 1)) {
        const candidate = row.node;
        const unitId = candidate.kind === 'lockup' ? candidate.frameId : candidate.lockupUid;
        if (unitId !== undefined) {
          // 잠긴 유닛은 선택 불가 — 범위에 멤버 행이 일부만 걸쳐도 부분 선택을 만들지 않는다.
          if (manager.isLockupLocked(unitId)) continue;
          const members = manager.getLockupMembers(unitId);
          if (members.length >= 2) {
            for (const member of members) {
              if (member.id !== undefined) ids.add(member.id);
            }
            continue;
          }
          if (candidate.kind === 'lockup') {
            for (const id of candidate.memberFrameIds ?? []) ids.add(id);
            continue;
          }
        }
        if (candidate.lock) continue;
        ids.add(candidate.frameId);
      }
      manager.selectLayout([...ids]);
      return;
    }
    if (modifiers.ctrlKey) {
      const next = new Set(selectedIds);
      if (next.has(node.frameId)) next.delete(node.frameId);
      else next.add(node.frameId);
      if (next.size === 0) manager.clearLayoutSelection(false);
      else manager.selectLayout([...next]);
      selectionAnchorRef.current = node.frameId;
      return;
    }
    manager.selectLayoutExclusive(node.frameId);
    selectionAnchorRef.current = node.frameId;
  }, [editManager, visibleRows, selectedIds]);

  const handleDoubleClick = React.useCallback((node: FrameTreeNode): void => {
    const manager = editManager;
    if (!manager) return;
    if (node.lock || node.lockForced) return;
    const textFrameId = textFrameIdOf(node);
    if (textFrameId === undefined) return;
    manager.textEditMode = true;
    manager.focusTextFrame(textFrameId);
  }, [editManager]);

  const handleDelete = React.useCallback((node: FrameTreeNode): void => {
    const manager = editManager;
    if (!manager) return;
    if (node.kind === 'lockup') {
      if (node.lock || manager.getLockupMembers(node.frameId).length < 2) return;
      manager.selectLockup(node.frameId, false);
    } else if (!manager.selectLayoutExclusive(node.frameId)) {
      return;
    }
    onDeleteRequest();
  }, [editManager, onDeleteRequest]);

  /**
   * R11 — 행의 표시/숨김을 토글한다.
   *
   * lockup 헤더는 전 멤버 일괄, 걸침 유입 행은 소유면 프레임 id로 적용한다
   * (packages/layout-element/docs/EDITING_LAYOUT.md §15).
   *
   * @param node - 토글 대상 행
   * @returns 없음
   * @throws 없음
   */
  const handleToggleVisible = React.useCallback((node: FrameTreeNode): void => {
    const manager = editManager;
    if (!manager) return;
    const targetIds = node.kind === 'lockup'
      ? [...(node.memberFrameIds ?? [])]
      : [node.frameId];
    if (targetIds.length === 0) return;
    manager.setFrameVisibility(targetIds, !node.visible);
  }, [editManager]);

  /**
   * 잠금 컬럼 토글 — 편집 모드가 강제한 프레임은 해제할 수 없다.
   *
   * lockup은 선택·이동의 단위이므로 헤더/멤버 어느 행에서 토글해도 유닛 전체에
   * 적용한다(부분 잠금 금지, `packages/layout-element/docs/EDITING_LAYOUT.md` §14.3).
   * 토글 방향은 DOM의 실제 잠금(`getLockupMembers`)을 기준으로 판정한다 — 모델
   * `pageData`는 rAF 동기화 지연/일시 잠금 구간에서 DOM과 어긋날 수 있다.
   *
   * @param node - 토글 대상 행
   * @returns 없음
   * @throws 없음
   */
  const handleToggleLock = React.useCallback((node: FrameTreeNode): void => {
    const manager = editManager;
    if (!manager || node.lockForced) return;
    const idsOf = (members: readonly { id?: string }[]): string[] =>
      members.reduce<string[]>((ids, member) => {
        if (member.id !== undefined) ids.push(member.id);
        return ids;
      }, []);
    let targetIds: string[];
    let locked: boolean;
    if (node.kind === 'lockup') {
      const members = manager.getLockupMembers(node.frameId);
      targetIds = members.length > 0 ? idsOf(members) : [...(node.memberFrameIds ?? [])];
      locked = members.length > 0 ? members.some((member) => member.lock) : node.lock;
    } else if (node.kind === 'frame' && node.lockupUid !== undefined) {
      const members = manager.getLockupMembers(node.lockupUid);
      targetIds = idsOf(members);
      locked = members.some((member) => member.lock);
    } else {
      targetIds = [node.frameId];
      locked = node.lock;
    }
    if (targetIds.length === 0) return;
    manager.setFrameLock(targetIds, !locked);
  }, [editManager]);

  const handlePointerDown = React.useCallback((node: FrameTreeNode, event: React.PointerEvent): void => {
    setFocusRowFrameId(node.frameId);
    if (!node.draggable || event.button !== 0) return;
    const target = event.target;
    if (target instanceof Element && target.closest('button') !== null) return;
    const manager = editManager;
    if (!manager) return;
    const frameIds = node.kind === 'lockup' ? [...(node.memberFrameIds ?? [])] : [node.frameId];
    if (frameIds.length === 0) return;

    dragCleanupRef.current?.();

    const startX = event.clientX;
    const startY = event.clientY;
    let dragging = false;
    let finished = false;

    const findHit = (clientY: number): DropHit | null => {
      const drag = dragStateRef.current;
      if (drag === null) return null;
      const unitRows = visibleRowsRef.current.filter((row) => {
        const candidate = row.node;
        if (candidate.kind === 'span-inbound' || !candidate.draggable) return false;
        return candidate.parentId === drag.parentId;
      });
      const draggedIndex = unitRows.findIndex((row) => row.node.frameId === drag.unitKey);
      const aboveRow = draggedIndex > 0 ? unitRows[draggedIndex - 1] : undefined;
      const belowRow = draggedIndex >= 0 && draggedIndex < unitRows.length - 1
        ? unitRows[draggedIndex + 1]
        : undefined;

      for (const row of unitRows) {
        const candidate = row.node;
        if (drag.unitKey === candidate.frameId) continue;
        const anchorFrameId = candidate.kind === 'lockup' ? candidate.memberFrameIds?.[0] : candidate.frameId;
        if (anchorFrameId === undefined || drag.frameIds.includes(anchorFrameId)) continue;
        const element = rowRefs.current.get(candidate.frameId);
        if (element === undefined) continue;
        const rect = element.getBoundingClientRect();
        if (clientY < rect.top || clientY > rect.bottom) continue;
        const visual: 'before' | 'after' = clientY < rect.top + rect.height / 2 ? 'before' : 'after';
        const inPlace = (visual === 'after' && aboveRow?.node.frameId === candidate.frameId)
          || (visual === 'before' && belowRow?.node.frameId === candidate.frameId);
        if (inPlace) return null;
        return { rowFrameId: candidate.frameId, visual, anchorFrameId };
      }
      return null;
    };

    const applyDrop = (next: DropHit | null): void => {
      dropHitRef.current = next;
      setDropHit(next);
      const current = dragStateRef.current;
      if (current === null) return;
      const anchor = next === null
        ? null
        : {
          frameId: next.anchorFrameId,
          // 목록 위쪽 삽입선 = 앵커보다 앞(z 높음) = 엔진 'after'.
          position: next.visual === 'before' ? 'after' as const : 'before' as const,
        };
      const updated: DragState = { ...current, anchor };
      dragStateRef.current = updated;
      setDragState(updated);
    };

    const cleanup = (): void => {
      if (finished) return;
      finished = true;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      window.removeEventListener('keydown', onKeyDown);
      document.body.style.cursor = '';
      dragStateRef.current = null;
      dropHitRef.current = null;
      dragCleanupRef.current = null;
      setDragState(null);
      setDropHit(null);
    };

    const onMove = (moveEvent: PointerEvent): void => {
      if (!dragging) {
        const dx = Math.abs(moveEvent.clientX - startX);
        const dy = Math.abs(moveEvent.clientY - startY);
        if (dx < FRAME_TREE_DRAG_THRESHOLD_PX && dy < FRAME_TREE_DRAG_THRESHOLD_PX) return;
        dragging = true;
        document.body.style.cursor = 'grabbing';
        const started: DragState = { unitKey: node.frameId, parentId: node.parentId, frameIds, anchor: null };
        dragStateRef.current = started;
        setDragState(started);
        // 드래그 유닛을 선택해 둔다 — '자동' 페이지 포커스가 선택 추적을 유지하고
        // (드롭 후 뷰 중심으로 페이지가 튀는 것 방지), 드래그 중 행이 강조된다.
        if (node.kind === 'lockup') manager.selectLockup(node.frameId, false);
        else manager.selectLayoutExclusive(node.frameId);
      }
      applyDrop(findHit(moveEvent.clientY));
    };

    const onUp = (): void => {
      const drag = dragStateRef.current;
      const anchor = drag?.anchor ?? null;
      const movedFrameIds = drag?.frameIds ?? [];
      const parentId = drag?.parentId;
      const didDrag = dragging;
      cleanup();
      if (!didDrag) return;
      suppressClickRef.current = true;
      window.setTimeout(() => {
        suppressClickRef.current = false;
      }, 0);
      if (anchor === null || parentId === undefined) return;
      manager.reorderLayoutsToPosition(movedFrameIds, parentId, anchor);
    };

    const onKeyDown = (keyEvent: KeyboardEvent): void => {
      if (keyEvent.key !== 'Escape') return;
      cleanup();
    };

    dragCleanupRef.current = cleanup;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    window.addEventListener('keydown', onKeyDown);
  }, [editManager]);

  const handleKeyDown = React.useCallback((event: React.KeyboardEvent): void => {
    if (visibleRows.length === 0) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const currentIndex = visibleRows.findIndex((row) => row.node.frameId === focusRowFrameId);
      const delta = event.key === 'ArrowDown' ? 1 : -1;
      const base = currentIndex === -1 ? (delta === 1 ? -1 : visibleRows.length) : currentIndex;
      const nextIndex = Math.min(visibleRows.length - 1, Math.max(0, base + delta));
      const next = visibleRows[nextIndex];
      if (next === undefined) return;
      setFocusRowFrameId(next.node.frameId);
      rowRefs.current.get(next.node.frameId)?.scrollIntoView({ block: 'nearest' });
      return;
    }
    if (event.key === 'Enter' || event.key === ' ') {
      const row = visibleRows.find((candidate) => candidate.node.frameId === focusRowFrameId);
      if (row === undefined) return;
      event.preventDefault();
      handleSelect(row.node, { ctrlKey: false, shiftKey: false });
    }
  }, [visibleRows, focusRowFrameId, handleSelect]);

  return (
    <div className="flex h-full flex-col p-2">
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden border">
        <div
          role="presentation"
          className="grid h-6 shrink-0 items-stretch divide-x divide-border border-b border-b-border bg-muted text-[length:var(--label-font)] font-medium text-muted-foreground"
          style={{ gridTemplateColumns: FRAME_TREE_GRID_TEMPLATE }}
        >
          {FRAME_TREE_COLUMNS.map((column) => (
            <span
              key={column.key}
              className={cn('flex items-center', column.key === 'label' ? 'pl-1' : 'justify-center')}
            >
              {column.label}
            </span>
          ))}
        </div>
        <div
          role="tree"
          aria-label="프레임 트리"
          tabIndex={-1}
          onKeyDown={handleKeyDown}
          className={cn('min-h-0 flex-1 select-none overflow-y-auto', dragState !== null && 'cursor-grabbing')}
        >
          {activePageId === null ? (
            <p className="px-3 py-2 text-xs text-muted-foreground">포커스된 면이 없습니다.</p>
          ) : visibleRows.length === 0 ? (
            <p className="px-3 py-2 text-xs text-muted-foreground">프레임이 없습니다.</p>
          ) : (
            visibleRows.map((row) => (
              <FrameTreeRow
                key={`${row.node.kind}:${row.node.frameId}`}
                node={row.node}
                depth={row.depth}
                expanded={isTreeNodeExpanded(row.node, expandedMap)}
                selected={isRowSelected(row.node, selectedIds)}
                flashing={flashIds.has(row.node.frameId)}
                dropIndicator={dropHit !== null && dropHit.rowFrameId === row.node.frameId ? dropHit.visual : null}
                tabbable={row.node.frameId === (focusRowFrameId ?? visibleRows[0]?.node.frameId ?? null)}
                onToggle={handleToggle}
                onSelect={handleSelect}
                onDoubleClick={handleDoubleClick}
                onDelete={handleDelete}
                onToggleVisible={handleToggleVisible}
                onToggleLock={handleToggleLock}
                {...(onOverrideMasterFrame !== undefined && {
                  onOverrideMasterFrame: (node) => {
                    if (activePageId && node.masterOriginId) {
                      onOverrideMasterFrame(activePageId, node.masterOriginId);
                    }
                  },
                })}
                {...(onDetachMasterFrame !== undefined && {
                  onDetachMasterFrame: (node) => {
                    if (activePageId && node.frameId) {
                      onDetachMasterFrame(activePageId, node.frameId);
                    }
                  },
                })}
                onPointerDown={handlePointerDown}
                registerRef={registerRef}
              />
            ))
          )}
        </div>
      </div>
    </div>
  );
};
