import * as React from 'react';
import { cn } from '@publix/ui';
import type { FrameTreeNode } from './frame-tree-model';
import {
  CONTENT_TYPE_ICON,
  FRAME_TREE_CHEVRON_COLLAPSED_ICON,
  FRAME_TREE_CHEVRON_EXPANDED_ICON,
  FRAME_TREE_DELETE_ICON,
  FRAME_TREE_EYE_ICON,
  FRAME_TREE_EYE_OFF_ICON,
  FRAME_TREE_INDENT_PX,
  FRAME_TREE_LOCK_ICON,
  FRAME_TREE_LOCKUP_ICON,
  FRAME_TREE_ROTATION_ICON,
} from './frame-tree-constants';

/**
 * 프레임 트리 행 — 재귀 없이 한 행만 그린다 (자식은 페인이 평탄화해 렌더).
 *
 * 상태는 전부 페인이 소유하고, 행은 표시와 이벤트 보고만 담당한다.
 *
 * @file src/components/editor/pane/frame-tree-row.tsx
 */

export type FrameTreeRowProps = {
  node: FrameTreeNode;
  depth: number;
  expanded: boolean;
  selected: boolean;
  flashing: boolean;
  /** DnD 삽입선 위치 (§9.3) */
  dropIndicator: 'before' | 'after' | null;
  /** 키보드 로빙 tabindex 대상 여부 */
  tabbable: boolean;
  onToggle: (frameId: string) => void;
  onSelect: (node: FrameTreeNode, modifiers: { ctrlKey: boolean; shiftKey: boolean }) => void;
  onDoubleClick: (node: FrameTreeNode) => void;
  onDelete: (node: FrameTreeNode) => void;
  /** R11 — 표시/숨김 토글 (숨김이면 다시 표시) */
  onToggleVisible: (node: FrameTreeNode) => void;
  /** §9.3 상태머신 진입 — 페인이 상태를 소유, 행은 이벤트만 보고 */
  onPointerDown: (node: FrameTreeNode, event: React.PointerEvent) => void;
  registerRef: (frameId: string, element: HTMLElement | null) => void;
};

/** 작은 텍스트 칩 — 배지 공통 스타일. */
const BADGE_CLASS = 'inline-flex shrink-0 items-center gap-0.5 text-[10px] leading-none text-muted-foreground';

/**
 * 프레임 트리 행 하나를 렌더한다.
 *
 * @param props - {@link FrameTreeRowProps}
 * @returns `role="treeitem"` 행 요소
 *
 * @example
 * ```tsx
 * <FrameTreeRow node={node} depth={depth} expanded selected={false} flashing={false}
 *   dropIndicator={null} tabbable onToggle={toggle} onSelect={select}
 *   onDoubleClick={enterText} onDelete={remove} onPointerDown={beginDrag}
 *   registerRef={registerRef} />
 * ```
 */
export const FrameTreeRow = ({
  node,
  depth,
  expanded,
  selected,
  flashing,
  dropIndicator,
  tabbable,
  onToggle,
  onSelect,
  onDoubleClick,
  onDelete,
  onToggleVisible,
  onPointerDown,
  registerRef,
}: FrameTreeRowProps): React.ReactElement => {
  const collapsible = node.children.length > 0;
  const Icon = node.kind === 'lockup' ? FRAME_TREE_LOCKUP_ICON : CONTENT_TYPE_ICON[node.contentType ?? 'empty'];
  const Chevron = expanded ? FRAME_TREE_CHEVRON_EXPANDED_ICON : FRAME_TREE_CHEVRON_COLLAPSED_ICON;
  const LockIcon = FRAME_TREE_LOCK_ICON;
  const RotationIcon = FRAME_TREE_ROTATION_ICON;
  const DeleteIcon = FRAME_TREE_DELETE_ICON;
  const VisibilityIcon = node.visible ? FRAME_TREE_EYE_ICON : FRAME_TREE_EYE_OFF_ICON;
  const spanBadge = node.kind === 'span-inbound'
    ? `소유 ${node.ownerPageNumber ?? '?'}면`
    : node.crossPageOwner
      ? '면 걸침'
      : null;

  const handleClick = (event: React.MouseEvent): void => {
    onSelect(node, { ctrlKey: event.ctrlKey || event.metaKey, shiftKey: event.shiftKey });
  };

  const handleChevronClick = (event: React.MouseEvent): void => {
    event.stopPropagation();
    onToggle(node.frameId);
  };

  const handleDeleteClick = (event: React.MouseEvent): void => {
    event.stopPropagation();
    onDelete(node);
  };

  const handleVisibilityClick = (event: React.MouseEvent): void => {
    event.stopPropagation();
    onToggleVisible(node);
  };

  return (
    <div
      ref={(element): void => registerRef(node.frameId, element)}
      data-frame-id={node.frameId}
      data-frame-tree-flash={flashing ? '' : undefined}
      data-frame-tree-drop={dropIndicator ?? undefined}
      role="treeitem"
      aria-selected={selected}
      aria-expanded={collapsible ? expanded : undefined}
      aria-level={depth + 1}
      tabIndex={tabbable ? 0 : -1}
      title={node.crossPageOwner ? `면 걸침 — 총 ${(node.destCount ?? 0) + 1}면 관여` : undefined}
      onClick={handleClick}
      onDoubleClick={(): void => onDoubleClick(node)}
      onPointerDown={(event): void => onPointerDown(node, event)}
      className={cn(
        'group flex h-7 cursor-default select-none items-center gap-1 border-l-2 border-l-transparent pr-1 text-xs outline-none',
        'hover:bg-muted/60 focus-visible:outline-1 focus-visible:outline-ring',
        selected && 'bg-primary/15 text-foreground',
        !node.visible && 'opacity-60',
        node.kind === 'span-inbound' && 'italic text-muted-foreground',
      )}
      style={{ paddingLeft: depth * FRAME_TREE_INDENT_PX + 4 }}
    >
      {collapsible ? (
        <button
          type="button"
          aria-label={expanded ? '접기' : '펼치기'}
          onClick={handleChevronClick}
          className="flex size-4 shrink-0 items-center justify-center rounded-none text-muted-foreground hover:text-foreground"
        >
          <Chevron className="size-3.5" />
        </button>
      ) : (
        <span aria-hidden className="size-4 shrink-0" />
      )}

      <Icon className="size-3.5 shrink-0 text-muted-foreground" />
      <span className="min-w-0 flex-1 truncate">{node.label}</span>

      {node.lock && (
        <span className={BADGE_CLASS} title="잠김">
          <LockIcon className="size-3" />
        </span>
      )}
      {node.rotation !== 0 && (
        <span className={BADGE_CLASS} title={`회전 ${node.rotation}°`}>
          <RotationIcon className="size-3" />
        </span>
      )}
      {spanBadge !== null && (
        <span className={cn(BADGE_CLASS, 'rounded-xs bg-muted px-1 py-0.5')}>{spanBadge}</span>
      )}
      {node.kind === 'lockup' && (
        <span className={cn(BADGE_CLASS, 'tabular-nums')} title="묶음 멤버 수">
          {node.children.length}
        </span>
      )}

      {/* R11: 표시/숨김 토글 — 숨김 행은 opacity-60으로 상태를 표시한다 */}
      <button
        type="button"
        aria-label="표시/숨김 전환"
        aria-pressed={node.visible}
        title={node.visible ? '숨기기' : '표시하기'}
        onClick={handleVisibilityClick}
        className={cn(
          'flex size-5 shrink-0 items-center justify-center rounded-none text-muted-foreground transition-opacity',
          'hover:text-foreground focus-visible:opacity-100',
          node.visible
            ? 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100'
            : 'opacity-100',
        )}
      >
        <VisibilityIcon className="size-3.5" />
      </button>

      {!node.lock && (
        <button
          type="button"
          aria-label="삭제"
          onClick={handleDeleteClick}
          className="flex size-5 shrink-0 items-center justify-center rounded-none text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100 hover:text-destructive"
        >
          <DeleteIcon className="size-3.5" />
        </button>
      )}
    </div>
  );
};
