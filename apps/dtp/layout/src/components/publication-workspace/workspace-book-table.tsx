import * as React from 'react';
import type {
  WorkspaceBookEntry,
  WorkspaceBookResponse,
  WorkspaceDocumentResponse,
  WorkspaceEditionResponse,
} from '@publix/dtp-dto';
import { Button, TableBody, TableCell, TableHead, TableRow, cn } from '@publix/ui';
import { ChevronDown, ChevronRight } from 'lucide-react';
import type { WorkspaceActions } from './use-workspace-actions';
import { AssigneeLabel, EditingBadge } from './workspace-badges';
import { getBookCommands, getDocumentCommands, type WorkspaceCommand } from './workspace-menu';
import {
  EMPTY_VALUE,
  formatActivity,
  formatOutputSummary,
  formatPageCounts,
  formatPageRange,
  formatPageSummary,
  getLooseDocuments,
  moveBookDocument,
  summarizePages,
} from './workspace-model';

const HEADERS = [
  '순서',
  '문서명',
  '페이지',
  '실제 / 예정',
  '작업 상태',
  '담당',
  '최근 활동',
  '최근 출력',
  '버전',
] as const;
/** Key of the group holding documents that belong to no book. */
const LOOSE_GROUP = 'loose';
const DROP_CLASS = 'outline-2 -outline-offset-2 outline-primary';

type DragSource = { documentUid: string; bookUid: string | null };

type WorkspaceBookTableProps = {
  data: WorkspaceEditionResponse;
  now: Date;
  actions: WorkspaceActions;
  openCommands: (commands: WorkspaceCommand[]) => void;
};

const describeBook = (
  book: WorkspaceBookResponse,
  documentByUid: ReadonlyMap<string, WorkspaceDocumentResponse>,
  now: Date,
): string => {
  const documents = book.entries.flatMap((entry) => documentByUid.get(entry.documentUid) ?? []);
  const editing = documents.filter((doc) => doc.isLock).length;
  const unassigned = documents.filter((doc) => doc.assignedUserUid === null).length;
  return [
    `문서 ${book.entries.length}`,
    ...(editing > 0 ? [`편집 중 ${editing}`] : []),
    ...(unassigned > 0 ? [`미배정 ${unassigned}`] : []),
    formatPageSummary(summarizePages(book.entries)),
    ...(book.sourceCompositionName !== null ? [`북 구성 ${book.sourceCompositionName}`] : []),
    ...(book.latestOutput !== null ? [formatOutputSummary(book.latestOutput, now)] : []),
    ...(book.description !== null ? [book.description] : []),
  ].join(' · ');
};

/**
 * Renders the documents of an edition grouped by book, styled like `DataTable`.
 *
 * `DataTable` has no row groups, so this table reuses its markup. While the
 * edition is editable, rows can be dragged to reorder a book, and documents
 * without a book can be dropped on one.
 *
 * @param props - Edition data, actions and the context menu callback.
 * @returns The grouped table element.
 */
export const WorkspaceBookTable = ({
  data,
  now,
  actions,
  openCommands,
}: WorkspaceBookTableProps): React.ReactElement => {
  const [collapsed, setCollapsed] = React.useState<ReadonlySet<string>>(new Set());
  const [drag, setDrag] = React.useState<DragSource | null>(null);
  const [dropKey, setDropKey] = React.useState<string | null>(null);

  const { books, documents, permissions } = data;
  const documentByUid = new Map(documents.map((doc) => [doc.uid, doc]));
  const looseDocuments = getLooseDocuments(data);

  const toggleGroup = (key: string): void =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (!next.delete(key)) next.add(key);
      return next;
    });

  /** Whether the dragged document may be dropped on the book (reorder within it, or join it). */
  const canDrop = (book: WorkspaceBookResponse): boolean =>
    drag !== null && (drag.bookUid === null || drag.bookUid === book.uid);

  const handleDrop = (book: WorkspaceBookResponse, targetIndex: number): void => {
    if (drag === null || !canDrop(book)) return;
    if (drag.bookUid === null) {
      const document = documentByUid.get(drag.documentUid);
      if (document !== undefined) actions.addToBook(book, document);
    } else {
      const order = moveBookDocument(book, drag.documentUid, targetIndex);
      if (order !== null) actions.reorderBook(book, order);
    }
    setDrag(null);
    setDropKey(null);
  };

  const getDropProps = (
    book: WorkspaceBookResponse,
    key: string,
    targetIndex: number,
  ): React.ComponentProps<'tr'> => ({
    onDragOver: (event) => {
      if (!canDrop(book)) return;
      event.preventDefault();
      setDropKey(key);
    },
    onDrop: (event) => {
      event.preventDefault();
      handleDrop(book, targetIndex);
    },
  });

  const renderDocument = (
    document: WorkspaceDocumentResponse,
    book: WorkspaceBookResponse | null,
    entry: WorkspaceBookEntry | null,
    index: number,
  ): React.ReactElement => {
    const key = `${book?.uid ?? LOOSE_GROUP}:${document.uid}`;
    return (
      <TableRow
        key={key}
        tabIndex={0}
        className={cn('cursor-pointer border-b!', dropKey === key && DROP_CLASS)}
        onDoubleClick={() => actions.openDocument(document.uid)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') actions.openDocument(document.uid);
        }}
        onContextMenu={() => openCommands(getDocumentCommands(document, book, data, actions))}
        draggable={permissions.edit}
        onDragStart={(event) => {
          event.dataTransfer.effectAllowed = 'move';
          event.dataTransfer.setData('text/plain', document.title);
          setDrag({ documentUid: document.uid, bookUid: book?.uid ?? null });
        }}
        onDragEnd={() => {
          setDrag(null);
          setDropKey(null);
        }}
        {...(book !== null && getDropProps(book, key, index))}
      >
        <TableCell className="pl-4">{book !== null ? index + 1 : EMPTY_VALUE}</TableCell>
        <TableCell>
          {document.title}
          {book !== null && book.styleSourceDocUid === document.uid && (
            <span className="text-muted-foreground"> · 스타일 소스</span>
          )}
        </TableCell>
        <TableCell>{entry === null ? EMPTY_VALUE : formatPageRange(entry)}</TableCell>
        <TableCell>{entry === null ? EMPTY_VALUE : formatPageCounts(entry)}</TableCell>
        <TableCell><EditingBadge document={document} /></TableCell>
        <TableCell><AssigneeLabel document={document} /></TableCell>
        <TableCell>{formatActivity(document, now)}</TableCell>
        <TableCell>{formatOutputSummary(document.latestOutput, now)}</TableCell>
        <TableCell>v{document.version}</TableCell>
      </TableRow>
    );
  };

  const renderGroupHeader = (
    key: string,
    name: string,
    summary: string,
    rowProps: React.ComponentProps<'tr'>,
  ): React.ReactElement => {
    const expanded = !collapsed.has(key);
    const Chevron = expanded ? ChevronDown : ChevronRight;
    return (
      <TableRow
        className={cn('cursor-pointer border-b! bg-muted/40', dropKey === key && DROP_CLASS)}
        onDoubleClick={() => toggleGroup(key)}
        {...rowProps}
      >
        <TableCell colSpan={HEADERS.length} className="max-w-0 truncate">
          <Button
            variant="ghost"
            size="icon-xs"
            aria-expanded={expanded}
            aria-label={`${name} ${expanded ? '접기' : '펼치기'}`}
            className="mr-1"
            onClick={() => toggleGroup(key)}
            onDoubleClick={(event) => event.stopPropagation()}
          >
            <Chevron />
          </Button>
          <span className="font-semibold">{name}</span>
          <span className="ml-2 text-muted-foreground" title={summary}>
            {summary}
          </span>
        </TableCell>
      </TableRow>
    );
  };

  return (
    <div className="flex flex-1 flex-col overflow-hidden border">
      <div className="flex-1 overflow-auto">
        <table className="w-full caption-bottom text-xs">
          <thead className="sticky top-0 z-10 bg-muted [&_tr]:border-b">
            <TableRow>
              {HEADERS.map((header, index) => (
                <TableHead key={header} className={cn('h-6', index === 0 && 'pl-4')}>
                  {header}
                </TableHead>
              ))}
            </TableRow>
          </thead>
          {books.map((book) => (
            <TableBody key={book.uid} aria-label={`북 ${book.name}`}>
              {renderGroupHeader(book.uid, book.name, describeBook(book, documentByUid, now), {
                onContextMenu: () => openCommands(getBookCommands(book, permissions, actions)),
                ...getDropProps(book, book.uid, 0),
              })}
              {!collapsed.has(book.uid) &&
                book.entries.map((entry, index) => {
                  const document = documentByUid.get(entry.documentUid);
                  return document === undefined
                    ? null
                    : renderDocument(document, book, entry, index);
                })}
              {!collapsed.has(book.uid) && book.entries.length === 0 && (
                <TableRow className="border-b!" {...getDropProps(book, book.uid, 0)}>
                  <TableCell colSpan={HEADERS.length} className="text-center text-muted-foreground">
                    북에 문서가 없습니다.
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          ))}
          {looseDocuments.length > 0 && (
            <TableBody aria-label="북에 없는 문서">
              {renderGroupHeader(LOOSE_GROUP, '북에 없는 문서', `문서 ${looseDocuments.length}`, {})}
              {!collapsed.has(LOOSE_GROUP) &&
                looseDocuments.map((doc) => renderDocument(doc, null, null, -1))}
            </TableBody>
          )}
        </table>
      </div>
    </div>
  );
};
