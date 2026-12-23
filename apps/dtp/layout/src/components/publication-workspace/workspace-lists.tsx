import * as React from 'react';
import type { WorkspaceDocumentListResponse } from '@publix/dtp-dto';
import { DataTable } from '@publix/ui';
import { BookOpen, FilePenLine } from 'lucide-react';
import type { WorkspaceActions } from './use-workspace-actions';
import { crossEditionDocumentColumns, dueEditionColumns } from './workspace-columns';
import { CommandContextMenu } from './workspace-command-menu';
import { getEditionCommands, type WorkspaceCommand } from './workspace-menu';
import { DUE_SOON_DAYS, type DueEdition } from './workspace-model';

const LIST_CLASS = 'flex flex-col gap-4 flex-1 min-w-0 overflow-hidden';

const ListPane = ({
  heading,
  notice,
  children,
}: {
  heading: string;
  notice: string;
  children: React.ReactNode;
}): React.ReactElement => (
  <section aria-label={heading} className="flex min-w-0 flex-1 flex-col gap-4 overflow-hidden">
    <div>
      <h3 className="text-sm font-semibold">{heading}</h3>
      <p className="text-xs text-muted-foreground">{notice}</p>
    </div>
    {children}
  </section>
);

const buildShowEditionCommand = (onSelect: () => void): WorkspaceCommand => ({
  label: '발행본에서 보기',
  icon: BookOpen,
  group: 0,
  onSelect,
});

/**
 * Renders documents from several editions with their publication context.
 *
 * @param props - Heading, documents and navigation callbacks.
 * @returns The document list pane.
 */
export const WorkspaceDocumentList = ({
  heading,
  documents,
  onOpenDocument,
  onShowEdition,
}: {
  heading: string;
  documents: WorkspaceDocumentListResponse;
  onOpenDocument: (documentUid: string) => void;
  onShowEdition: (editionUid: string) => void;
}): React.ReactElement => (
  <ListPane
    heading={heading}
    notice={
      documents.total > documents.items.length
        ? `${documents.total}건 중 최근 ${documents.items.length}건만 표시합니다.`
        : `${documents.total}건`
    }
  >
    <CommandContextMenu className={LIST_CLASS} defaultCommands={[]}>
      {(openCommands) => (
        <DataTable
          columns={crossEditionDocumentColumns}
          data={documents.items}
          hidePagination
          onRowDoubleClick={(row) => onOpenDocument(row.uid)}
          onRowContextMenu={(row) =>
            openCommands([
              {
                label: '편집기 열기',
                icon: FilePenLine,
                group: 0,
                onSelect: () => onOpenDocument(row.uid),
              },
              buildShowEditionCommand(() => onShowEdition(row.editionUid)),
            ])
          }
        />
      )}
    </CommandContextMenu>
  </ListPane>
);

/**
 * Renders open editions that are overdue or due soon.
 *
 * @param props - Due editions, workspace actions and the callback that shows an edition.
 * @returns The due edition pane.
 */
export const WorkspaceDueList = ({
  editions,
  actions,
  onShowEdition,
}: {
  editions: DueEdition[];
  actions: WorkspaceActions;
  onShowEdition: (editionUid: string) => void;
}): React.ReactElement => (
  <ListPane
    heading="마감 임박"
    notice={`${DUE_SOON_DAYS}일 안에 마감되거나 마감이 지난 발행본입니다.`}
  >
    <CommandContextMenu className={LIST_CLASS} defaultCommands={[]}>
      {(openCommands) => (
        <DataTable
          columns={dueEditionColumns}
          data={editions}
          hidePagination
          onRowDoubleClick={({ edition }) => onShowEdition(edition.uid)}
          onRowContextMenu={({ edition }) =>
            openCommands([
              buildShowEditionCommand(() => onShowEdition(edition.uid)),
              ...getEditionCommands(edition, actions).map((command) => ({
                ...command,
                group: command.group + 1,
              })),
            ])
          }
        />
      )}
    </CommandContextMenu>
  </ListPane>
);
