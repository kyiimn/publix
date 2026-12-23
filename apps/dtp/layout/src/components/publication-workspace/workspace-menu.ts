import type {
  EditionResponse,
  TitleResponse,
  WorkspaceBookResponse,
  WorkspaceDocumentResponse,
  WorkspaceEditionResponse,
  WorkspacePermissions,
} from '@publix/dtp-dto';
import {
  ArrowDown,
  ArrowUp,
  BookOpen,
  BookPlus,
  BookX,
  BookmarkPlus,
  Copy,
  FilePenLine,
  FilePlus2,
  Hash,
  ListOrdered,
  LockOpen,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
  UserMinus,
  UserPlus,
  type LucideIcon,
} from 'lucide-react';
import type { WorkspaceActions } from './use-workspace-actions';
import { moveBookDocument } from './workspace-model';

/** One menu command of a title, edition, book or document. */
export type WorkspaceCommand = {
  label: string;
  icon: LucideIcon;
  onSelect: () => void;
  disabled?: boolean;
  destructive?: boolean;
  /** Commands of the same group are rendered together. */
  group: number;
};

/** Explains why the edition content cannot be edited, or `undefined` when it can. */
export const getEditBlockedReason = (permissions: WorkspacePermissions): string | undefined => {
  if (permissions.edit) return undefined;
  return permissions.editBlockedBy === 'STATUS'
    ? '초안 상태의 발행본만 수정할 수 있습니다.'
    : '이 발행본을 수정할 권한이 없습니다.';
};

/** Commands of a title node. */
export const getTitleCommands = (
  title: TitleResponse,
  actions: WorkspaceActions,
): WorkspaceCommand[] => [
  { label: '발행본 추가', icon: Plus, group: 0, onSelect: () => actions.editEdition(title.uid) },
  { label: '정보 수정', icon: Pencil, group: 0, onSelect: () => actions.editTitle(title) },
  { label: '삭제', icon: Trash2, group: 1, destructive: true, onSelect: () => actions.deleteTitle(title) },
];

/** Commands of an edition. */
export const getEditionCommands = (
  edition: EditionResponse,
  actions: WorkspaceActions,
): WorkspaceCommand[] => {
  const draft = edition.status === 'DRAFT';
  const forkable = edition.status === 'PUBLISHED' || edition.status === 'ARCHIVED';
  return [
    { label: '상태 변경', icon: RefreshCw, group: 0, onSelect: () => actions.changeEditionStatus(edition) },
    {
      label: '정보 수정', icon: Pencil,
      group: 0,
      disabled: !draft,
      onSelect: () => actions.editEdition(edition.titleUid, edition),
    },
    {
      label: '복제', icon: Copy,
      group: 0,
      disabled: !forkable,
      onSelect: () => actions.forkEdition(edition),
    },
    {
      label: '삭제', icon: Trash2,
      group: 1,
      destructive: true,
      disabled: !draft,
      onSelect: () => actions.deleteEdition(edition),
    },
  ];
};

/** Commands of a book. */
export const getBookCommands = (
  book: WorkspaceBookResponse,
  permissions: WorkspacePermissions,
  actions: WorkspaceActions,
): WorkspaceCommand[] => {
  const blocked = !permissions.edit;
  const first = book.entries[0];
  return [
    {
      label: '북 열기', icon: BookOpen,
      group: 0,
      disabled: first === undefined,
      onSelect: () => {
        if (first !== undefined) actions.openDocument(first.documentUid);
      },
    },
    {
      label: '북 문서 추가', icon: FilePlus2,
      group: 1,
      disabled: blocked,
      onSelect: () => actions.pickBookDocuments(book),
    },
    ...(book.sourceCompositionUid !== null
      ? [
          {
            label: '북 구성 순서로 재정렬', icon: ListOrdered,
            group: 1,
            disabled: blocked,
            onSelect: () => actions.previewTemplateOrder(book),
          },
        ]
      : []),
    {
      label: '정보 수정', icon: Pencil,
      group: 1,
      disabled: blocked,
      onSelect: () => actions.editBook(book),
    },
    {
      label: '삭제', icon: Trash2,
      group: 2,
      destructive: true,
      disabled: blocked,
      onSelect: () => actions.deleteBook(book),
    },
  ];
};

/** Commands of a document, including book commands when it is shown inside a book. */
export const getDocumentCommands = (
  document: WorkspaceDocumentResponse,
  book: WorkspaceBookResponse | null,
  data: WorkspaceEditionResponse,
  actions: WorkspaceActions,
): WorkspaceCommand[] => {
  const blocked = !data.permissions.edit;
  const index = book?.entries.findIndex((entry) => entry.documentUid === document.uid) ?? -1;
  const entry = book?.entries[index];
  const move = (label: string, icon: LucideIcon, targetIndex: number): WorkspaceCommand[] => {
    if (book === null) return [];
    const order = moveBookDocument(book, document.uid, targetIndex);
    return [
      {
        label,
        icon,
        group: 2,
        disabled: blocked || order === null,
        onSelect: () => {
          if (order !== null) actions.reorderBook(book, order);
        },
      },
    ];
  };
  const joinable = data.books.filter(
    (candidate) => !candidate.entries.some((item) => item.documentUid === document.uid),
  );
  return [
    { label: '편집기 열기', icon: FilePenLine, group: 0, onSelect: () => actions.openDocument(document.uid) },
    {
      label: document.assignedUserUid === null ? '담당 배정' : '담당 변경', icon: UserPlus,
      group: 1,
      disabled: blocked || !actions.canPickAssignee,
      onSelect: () => actions.assignDocument(document),
    },
    ...(document.assignedUserUid !== null
      ? [
          {
            label: '담당 해제', icon: UserMinus,
            group: 1,
            disabled: blocked,
            onSelect: () => actions.unassignDocument(document),
          },
        ]
      : []),
    ...(document.isLock && data.permissions.forceUnlock
      ? [{ label: '잠금 강제 해제', icon: LockOpen, group: 1, onSelect: () => actions.forceUnlock(document) }]
      : []),
    ...move('위로 이동', ArrowUp, index - 1),
    ...move('아래로 이동', ArrowDown, index + 1),
    ...(book !== null && entry !== undefined
      ? [
          {
            label: '예정 쪽수 수정', icon: Hash,
            group: 2,
            disabled: blocked,
            onSelect: () => actions.editExpectedPages(book, document, entry.expectedPages),
          },
          {
            label: '북에서 제거', icon: BookX,
            group: 2,
            disabled: blocked,
            onSelect: () => actions.removeFromBook(book, document),
          },
        ]
      : joinable.map((candidate) => ({
          label: `"${candidate.name}" 북에 추가`, icon: BookPlus,
          group: 2,
          disabled: blocked,
          onSelect: () => actions.addToBook(candidate, document),
        }))),
    {
      label: '정보 수정', icon: Pencil,
      group: 3,
      disabled: blocked,
      onSelect: () => actions.editDocument(document),
    },
    { label: '템플릿으로 저장', icon: BookmarkPlus, group: 3, onSelect: () => actions.saveAsTemplate(document) },
    {
      label: '삭제', icon: Trash2,
      group: 4,
      destructive: true,
      disabled: blocked,
      onSelect: () => actions.deleteDocument(document),
    },
  ];
};
