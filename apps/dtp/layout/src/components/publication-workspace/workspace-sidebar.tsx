import * as React from 'react';
import type {
  WorkspaceEditionNode,
  WorkspaceTitleNode,
  WorkspaceTreeResponse,
} from '@publix/dtp-dto';
import { Button, cn } from '@publix/ui';
import { ChevronDown, ChevronRight, Clock, PencilLine, Plus, UserCheck } from 'lucide-react';
import type { WorkspaceActions } from './use-workspace-actions';
import { DueBadge, EditionStatusBadge } from './workspace-badges';
import { CommandContextMenu } from './workspace-command-menu';
import { getEditionCommands, getTitleCommands } from './workspace-menu';
import {
  filterTitles,
  getDueEditions,
  type WorkspaceView,
} from './workspace-model';

type WorkspaceSidebarProps = {
  tree: WorkspaceTreeResponse;
  view: WorkspaceView | null;
  search: string;
  now: Date;
  actions: WorkspaceActions;
  onSelectView: (view: WorkspaceView) => void;
};

const ITEM_CLASS =
  'flex w-full items-center gap-2 rounded-sm px-2 text-left text-[length:var(--control-font)] transition-colors hover:bg-accent/60';
const ACTIVE_CLASS = 'bg-primary/12 font-medium hover:bg-primary/12 dark:bg-primary/20';

const FilterItem = ({
  icon: Icon,
  label,
  count,
  active,
  onClick,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  count: number;
  active: boolean;
  onClick: () => void;
}): React.ReactElement => (
  <button
    type="button"
    aria-current={active ? 'true' : undefined}
    className={cn(ITEM_CLASS, 'h-(--control-h)', active && ACTIVE_CLASS)}
    onClick={onClick}
  >
    <Icon className="size-4 shrink-0 text-muted-foreground" />
    <span className="flex-1 truncate">{label}</span>
    <span className="text-xs text-muted-foreground tabular-nums">{count}</span>
  </button>
);

const EditionItem = ({
  edition,
  active,
  now,
  onSelect,
  onContextMenu,
}: {
  edition: WorkspaceEditionNode;
  active: boolean;
  now: Date;
  onSelect: () => void;
  onContextMenu: () => void;
}): React.ReactElement => (
  <button
    type="button"
    aria-current={active ? 'true' : undefined}
    className={cn(ITEM_CLASS, 'flex-col items-stretch gap-1 py-1.5 pl-7', active && ACTIVE_CLASS)}
    onClick={onSelect}
    onContextMenu={onContextMenu}
  >
    <span className="truncate">{edition.name}</span>
    <span className="flex items-center gap-1.5 overflow-hidden text-xs font-normal text-muted-foreground">
      <EditionStatusBadge status={edition.status} />
      <DueBadge edition={edition} now={now} />
      <span className="truncate">
        문서 {edition.documentCount}
        {edition.editingCount > 0 && ` · 편집 중 ${edition.editingCount}`}
      </span>
    </span>
  </button>
);

/**
 * Renders the personal filters and the title → edition tree.
 *
 * While searching, only matching titles and editions stay visible and every
 * title is expanded.
 *
 * @param props - Tree data, current view, search term and callbacks.
 * @returns The sidebar element.
 */
export const WorkspaceSidebar = ({
  tree,
  view,
  search,
  now,
  actions,
  onSelectView,
}: WorkspaceSidebarProps): React.ReactElement => {
  const [toggled, setToggled] = React.useState<ReadonlyMap<string, boolean>>(new Map());
  const searching = search.trim() !== '';
  const titles = filterTitles(tree.titles, search);
  const currentEditionUid = !searching && view?.kind === 'edition' ? view.editionUid : null;
  const isFilterActive = (kind: WorkspaceView['kind']): boolean =>
    !searching && view?.kind === kind;

  const isExpanded = (title: WorkspaceTitleNode): boolean =>
    searching ||
    (toggled.get(title.uid) ??
      (tree.titles.length === 1 ||
        title.editions.some((edition) => edition.uid === currentEditionUid)));

  return (
    <aside className="flex w-60 shrink-0 flex-col overflow-hidden border">
      <nav aria-label="문서 모아보기" className="flex flex-col gap-0.5 border-b p-2">
        <FilterItem
          icon={UserCheck}
          label="내 담당 문서"
          count={tree.myDocumentCount}
          active={isFilterActive('mine')}
          onClick={() => onSelectView({ kind: 'mine' })}
        />
        <FilterItem
          icon={PencilLine}
          label="지금 편집 중"
          count={tree.editingDocumentCount}
          active={isFilterActive('editing')}
          onClick={() => onSelectView({ kind: 'editing' })}
        />
        <FilterItem
          icon={Clock}
          label="마감 임박"
          count={getDueEditions(tree.titles, now).length}
          active={isFilterActive('due')}
          onClick={() => onSelectView({ kind: 'due' })}
        />
      </nav>
      <CommandContextMenu
        className="block min-h-0 flex-1 overflow-auto p-2"
        defaultCommands={[
          { label: '출판물 추가', icon: Plus, group: 0, onSelect: () => actions.editTitle() },
        ]}
      >
        {(openCommands) =>
          titles.length === 0 ? (
            <p className="px-2 py-6 text-center text-sm text-muted-foreground">
              {searching ? '일치하는 출판물이 없습니다.' : '출판물이 없습니다.'}
            </p>
          ) : (
            <ul aria-label="출판물 목록" className="flex flex-col gap-0.5">
              {titles.map((title) => {
                const expanded = isExpanded(title);
                const Chevron = expanded ? ChevronDown : ChevronRight;
                return (
                  <li key={title.uid}>
                    <button
                      type="button"
                      aria-expanded={expanded}
                      className={cn(ITEM_CLASS, 'h-(--control-h) font-medium')}
                      onClick={() =>
                        setToggled((prev) => new Map(prev).set(title.uid, !expanded))
                      }
                      onContextMenu={() => openCommands(getTitleCommands(title, actions))}
                    >
                      <Chevron className="size-3.5 shrink-0 text-muted-foreground" />
                      <span className="flex-1 truncate" title={title.name}>
                        {title.name}
                      </span>
                      <span className="text-xs font-normal text-muted-foreground tabular-nums">
                        {title.editions.length}
                      </span>
                    </button>
                    {expanded && (
                      <ul className="flex flex-col gap-0.5 py-0.5">
                        {title.editions.map((edition) => (
                          <li key={edition.uid}>
                            <EditionItem
                              edition={edition}
                              active={edition.uid === currentEditionUid}
                              now={now}
                              onSelect={() =>
                                onSelectView({ kind: 'edition', editionUid: edition.uid })
                              }
                              onContextMenu={() =>
                                openCommands(getEditionCommands(edition, actions))
                              }
                            />
                          </li>
                        ))}
                        {title.editions.length === 0 && (
                          <li className="pl-6">
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => actions.editEdition(title.uid)}
                            >
                              <Plus />
                              발행본 추가
                            </Button>
                          </li>
                        )}
                      </ul>
                    )}
                  </li>
                );
              })}
            </ul>
          )
        }
      </CommandContextMenu>
    </aside>
  );
};
