import * as React from 'react';
import type { WorkspaceEditionResponse } from '@publix/dtp-dto';
import {
  Button,
  DataTable,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
  Tabs,
  TabsList,
  TabsTrigger,
} from '@publix/ui';
import { ChevronDown, Plus } from 'lucide-react';
import { formatBindingType } from '@/components/edition';
import type { WorkspaceActions } from './use-workspace-actions';
import { DueBadge, EditionStatusBadge } from './workspace-badges';
import { WorkspaceBookTable } from './workspace-book-table';
import { editionDocumentColumns, type EditionDocumentRow } from './workspace-columns';
import { CommandContextMenu, CommandDropdownItems } from './workspace-command-menu';
import { getDocumentCommands, getEditBlockedReason, getEditionCommands } from './workspace-menu';
import { EMPTY_VALUE, formatDueDate, formatPageSummary, summarizePages } from './workspace-model';

type Layout = 'books' | 'documents';

const describeEdition = (data: WorkspaceEditionResponse): string => {
  const { edition, books, documents } = data;
  const editingCount = documents.filter((doc) => doc.isLock).length;
  const unassignedCount = documents.filter((doc) => doc.assignedUserUid === null).length;
  const trim =
    edition.trimWidthMm !== null && edition.trimHeightMm !== null
      ? `${edition.trimWidthMm} × ${edition.trimHeightMm}mm`
      : EMPTY_VALUE;
  return [
    `마감 ${formatDueDate(edition.dueDate)}`,
    `판형 ${trim}`,
    `제본 ${formatBindingType(edition.bindingType)}`,
    `발행 부수 ${edition.printRun !== null ? edition.printRun.toLocaleString('ko-KR') : EMPTY_VALUE}`,
    `북 ${books.length}`,
    `문서 ${documents.length}`,
    `편집 중 ${editingCount}`,
    `미배정 ${unassignedCount}`,
    ...(books.length > 0
      ? [formatPageSummary(summarizePages(books.flatMap((book) => book.entries)))]
      : []),
  ].join(' · ');
};

const buildDocumentRows = (data: WorkspaceEditionResponse): EditionDocumentRow[] =>
  data.documents.map((document) => {
    const memberships = data.books.flatMap((book) =>
      book.entries
        .filter((entry) => entry.documentUid === document.uid)
        .map((entry) => ({ name: book.name, entry })),
    );
    return {
      ...document,
      bookNames: memberships.map(({ name }) => name).join(', '),
      entry: memberships[0]?.entry ?? null,
    };
  });

/**
 * Renders one edition: its summary and its documents, grouped by book or as a flat list.
 *
 * @param props - Edition data, title name and workspace actions.
 * @returns The edition pane element.
 */
export const WorkspaceEditionView = ({
  data,
  titleName,
  now,
  actions,
}: {
  data: WorkspaceEditionResponse;
  titleName: string;
  now: Date;
  actions: WorkspaceActions;
}): React.ReactElement => {
  const [layout, setLayout] = React.useState<Layout>('books');
  const rows = React.useMemo(() => buildDocumentRows(data), [data]);
  const { edition, books, permissions } = data;
  const editionCommands = getEditionCommands(edition, actions);
  const blockedReason = getEditBlockedReason(permissions);

  return (
    <section
      aria-label="발행본 문서"
      className="flex min-w-0 flex-1 flex-col gap-4 overflow-hidden"
    >
      <div className="flex flex-wrap items-center gap-2">
        <div className="mr-auto flex min-w-0 items-center gap-2">
          <h3 className="truncate text-sm font-semibold">
            {titleName} / {edition.name}
          </h3>
          <EditionStatusBadge status={edition.status} />
          <DueBadge edition={edition} now={now} />
        </div>
        {books.length > 0 && (
          <Tabs value={layout} onValueChange={(value) => setLayout(value as Layout)}>
            <TabsList aria-label="문서 보기 방식">
              <TabsTrigger value="books">북별</TabsTrigger>
              <TabsTrigger value="documents">전체 문서</TabsTrigger>
            </TabsList>
          </Tabs>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger render={<Button variant="outline" />}>
            발행본 관리
            <ChevronDown />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <CommandDropdownItems commands={editionCommands} />
          </DropdownMenuContent>
        </DropdownMenu>
        <Button
          variant="outline"
          disabled={!permissions.edit}
          onClick={() => actions.editBook()}
        >
          <Plus />북 추가
        </Button>
        <Button
          variant="outline"
          disabled={!permissions.edit}
          onClick={() => actions.editDocument()}
        >
          <Plus />
          문서 추가
        </Button>
        <p className="w-full text-xs text-muted-foreground">
          {describeEdition(data)}
          {blockedReason !== undefined && <span className="block">{blockedReason}</span>}
        </p>
      </div>
      <CommandContextMenu
        className="flex flex-col gap-4 flex-1 min-w-0 overflow-hidden"
        defaultCommands={editionCommands}
      >
        {(openCommands) =>
          layout === 'books' && books.length > 0 ? (
            <WorkspaceBookTable
              data={data}
              now={now}
              actions={actions}
              openCommands={openCommands}
            />
          ) : (
            <DataTable
              columns={editionDocumentColumns}
              data={rows}
              hidePagination
              onRowDoubleClick={(row) => actions.openDocument(row.uid)}
              onRowContextMenu={(row) =>
                openCommands(getDocumentCommands(row, null, data, actions))
              }
            />
          )
        }
      </CommandContextMenu>
    </section>
  );
};
