import * as React from 'react';
import { cn } from '@publix/ui';
import { Unlink } from 'lucide-react';
import type { FrameTreeNode } from './frame-tree-model';
import {
  CONTENT_TYPE_ICON,
  FRAME_TREE_CHEVRON_COLLAPSED_ICON,
  FRAME_TREE_CHEVRON_EXPANDED_ICON,
  FRAME_TREE_DELETE_ICON,
  FRAME_TREE_EYE_ICON,
  FRAME_TREE_EYE_OFF_ICON,
  FRAME_TREE_GRID_TEMPLATE,
  FRAME_TREE_INDENT_PX,
  FRAME_TREE_LOCK_ICON,
  FRAME_TREE_LOCKUP_ICON,
  FRAME_TREE_ROTATION_ICON,
  FRAME_TREE_UNLOCK_ICON,
} from './frame-tree-constants';

/**
 * 프레임 트리 행 — 재귀 없이 한 행만 그린다 (자식은 페인이 평탄화해 렌더).
 *
 * 상태는 전부 페인이 소유하고, 행은 표시와 이벤트 보고만 담당한다.
 *
 * @file src/components/pane/frame-tree-row.tsx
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
  /** 잠금 토글 — 강제 잠금(`lockForced`) 프레임은 호출하지 않는다 */
  onToggleLock: (node: FrameTreeNode) => void;
  /** 마스터 상속 프레임 잠금 해제(Override) 요청 */
  onOverrideMasterFrame?: (node: FrameTreeNode) => void;
  /** Override된 프레임 부모 마스터에서 분리(Detach) 요청 */
  onDetachMasterFrame?: (node: FrameTreeNode) => void;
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
  onToggleLock,
  onOverrideMasterFrame,
  onDetachMasterFrame,
  onPointerDown,
  registerRef,
}: FrameTreeRowProps): React.ReactElement => {
  const collapsible = node.children.length > 0;
  const Icon = node.kind === 'lockup' ? FRAME_TREE_LOCKUP_ICON : CONTENT_TYPE_ICON[node.contentType ?? 'empty'];
  const Chevron = expanded ? FRAME_TREE_CHEVRON_EXPANDED_ICON : FRAME_TREE_CHEVRON_COLLAPSED_ICON;
  const LockIcon = FRAME_TREE_LOCK_ICON;
  const UnlockIcon = FRAME_TREE_UNLOCK_ICON;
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

  const handleLockClick = (event: React.MouseEvent): void => {
    event.stopPropagation();
    onToggleLock(node);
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
        'group grid h-7 cursor-default select-none items-stretch divide-x divide-border border-b border-b-border text-xs outline-none',
        'focus-visible:outline-1 focus-visible:outline-ring',
        selected ? 'bg-primary/15 text-foreground' : 'even:bg-muted/40 hover:bg-accent',
        !node.visible && 'opacity-60',
        node.kind === 'span-inbound' && 'italic text-muted-foreground',
      )}
      style={{ gridTemplateColumns: FRAME_TREE_GRID_TEMPLATE }}
    >
      {/* 표시/숨김 — 숨김 행은 눈 감은 아이콘 + 행 전체 opacity-60으로 상태를 알린다 */}
      <button
        type="button"
        aria-label="표시/숨김 전환"
        aria-pressed={node.visible}
        title={node.visible ? '숨기기' : '표시하기'}
        onClick={handleVisibilityClick}
        className={cn(
          'flex items-center justify-center transition-colors focus-visible:outline-1 focus-visible:outline-ring',
          node.visible ? 'text-muted-foreground/60 hover:text-foreground' : 'text-foreground',
        )}
      >
        <VisibilityIcon className="size-3.5" />
      </button>

      <span className="flex items-center justify-center">
        {node.lockForced ? (
          <button
            type="button"
            disabled
            aria-pressed={true}
            aria-label="잠금 (해제 불가)"
            title={
              node.kind === 'master-inherited' && node.allowMasterOverride === false
                ? '마스터에서 잠금 해제 금지됨'
                : '이 편집 모드에서 잠금이 강제된 프레임입니다'
            }
            className="flex size-5 items-center justify-center text-muted-foreground/70"
          >
            <LockIcon className="size-3.5" />
          </button>
        ) : (
          <button
            type="button"
            aria-pressed={node.lock}
            aria-label={node.lock ? '잠금 해제' : '잠금'}
            title={node.lock ? '잠금 해제' : '잠그기'}
            onClick={handleLockClick}
            className={cn(
              'flex size-5 items-center justify-center text-muted-foreground transition-opacity hover:text-foreground focus-visible:opacity-100 focus-visible:outline-1 focus-visible:outline-ring',
              node.lock ? 'opacity-100' : 'opacity-0 group-hover:opacity-100',
            )}
          >
            {node.lock ? <LockIcon className="size-3.5" /> : <UnlockIcon className="size-3.5" />}
          </button>
        )}
      </span>

      {/* 트리 전개·유형 아이콘·레이블은 한 열 — 깊이는 이 열의 들여쓰기로 표현한다 */}
      <span
        className="flex min-w-0 items-center gap-1 overflow-hidden pr-1"
        style={{ paddingLeft: depth * FRAME_TREE_INDENT_PX + 4 }}
      >
        {collapsible ? (
          <button
            type="button"
            aria-label={expanded ? '접기' : '펼치기'}
            onClick={handleChevronClick}
            className="flex size-4 shrink-0 items-center justify-center text-muted-foreground hover:text-foreground focus-visible:outline-1 focus-visible:outline-ring"
          >
            <Chevron className="size-3.5" />
          </button>
        ) : (
          <span aria-hidden className="size-4 shrink-0" />
        )}

        <span aria-hidden className="flex size-4 shrink-0 items-center justify-center">
          <Icon className="size-3.5 text-muted-foreground" />
        </span>

        <span className="min-w-0 flex-1 truncate">{node.label}</span>
        {node.rotation !== 0 && (
          <span className={BADGE_CLASS} title={`회전 ${node.rotation}°`}>
            <RotationIcon className="size-3" />
          </span>
        )}
        {spanBadge !== null && (
          <span className={cn(BADGE_CLASS, 'rounded-xs bg-muted px-1 py-0.5')}>{spanBadge}</span>
        )}
        {node.kind === 'master-inherited' && (
          <span className={cn(BADGE_CLASS, 'rounded-xs bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 px-1 py-0.5')}>
            {node.primaryFlow === 'text'
              ? `${node.masterPrefix ?? 'M'}-기본텍스트`
              : node.primaryFlow === 'image'
                ? `${node.masterPrefix ?? 'M'}-기본이미지`
                : `${node.masterPrefix ?? 'M'}-마스터`}
          </span>
        )}
        {node.isMasterOverridden && (
          <span className={cn(BADGE_CLASS, 'rounded-xs bg-amber-500/15 text-amber-700 dark:text-amber-300 px-1 py-0.5')}>
            {node.masterPrefix ?? 'M'}-오버라이드
          </span>
        )}
        {node.primaryFlow && node.kind !== 'master-inherited' && (
          <span className={cn(BADGE_CLASS, 'rounded-xs bg-indigo-500/20 text-indigo-700 dark:text-indigo-300 px-1 py-0.5 font-semibold')}>
            {node.primaryFlow === 'text' ? 'P·T' : 'P·I'}
          </span>
        )}
        {node.kind === 'lockup' && (
          <span className={cn(BADGE_CLASS, 'tabular-nums')} title="묶음 멤버 수">
            {node.children.length}
          </span>
        )}
      </span>

      <span className="flex items-center justify-center">
        {node.kind === 'master-inherited' && onOverrideMasterFrame && node.allowMasterOverride !== false ? (
          <button
            type="button"
            aria-label="마스터 항목 잠금 해제"
            title="마스터 항목 잠금 해제 (이 페이지에서 개별 수정)"
            onClick={(e) => {
              e.stopPropagation();
              onOverrideMasterFrame(node);
            }}
            className="flex size-5 items-center justify-center text-indigo-600 dark:text-indigo-400 opacity-70 transition-opacity hover:opacity-100 focus-visible:opacity-100"
          >
            <UnlockIcon className="size-3.5" />
          </button>
        ) : node.isMasterOverridden && onDetachMasterFrame ? (
          <div className="flex items-center">
            <button
              type="button"
              aria-label="부모 마스터에서 분리"
              title="부모 마스터에서 분리 (Detach)"
              onClick={(e) => {
                e.stopPropagation();
                onDetachMasterFrame(node);
              }}
              className="flex size-5 items-center justify-center text-amber-600 dark:text-amber-400 opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
            >
              <Unlink className="size-3" />
            </button>
            {!node.lock && (
              <button
                type="button"
                aria-label="삭제"
                onClick={handleDeleteClick}
                className="flex size-5 items-center justify-center text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 hover:text-destructive focus-visible:opacity-100"
              >
                <DeleteIcon className="size-3.5" />
              </button>
            )}
          </div>
        ) : !node.lock ? (
          <button
            type="button"
            aria-label="삭제"
            onClick={handleDeleteClick}
            className="flex size-5 items-center justify-center text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 hover:text-destructive focus-visible:opacity-100"
          >
            <DeleteIcon className="size-3.5" />
          </button>
        ) : null}
      </span>
    </div>
  );
};
