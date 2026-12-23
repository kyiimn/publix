import type {
  OutputJobStatus,
  WorkspaceBookEntry,
  WorkspaceBookResponse,
  WorkspaceDocumentResponse,
  WorkspaceEditionNode,
  WorkspaceEditionResponse,
  WorkspaceOutputSummary,
  WorkspaceTitleNode,
  WorkspaceTreeResponse,
} from '@publix/dtp-dto';

export const EMPTY_VALUE = '—';

/** Editions due within this many days (or overdue) are listed as due soon. */
export const DUE_SOON_DAYS = 7;

const DAY_MS = 24 * 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const RELATIVE_DAY_LIMIT = 7;

const OUTPUT_STATUS_LABELS: Record<OutputJobStatus, string> = {
  QUEUED: '출력 대기',
  RUNNING: '출력 중',
  COMPLETED: '출력 완료',
  FAILED: '출력 실패',
  CANCELLED: '출력 취소',
};

/** What the center pane shows. */
export type WorkspaceView =
  | { kind: 'edition'; editionUid: string }
  | { kind: 'mine' }
  | { kind: 'editing' }
  | { kind: 'due' };

export type PageSummary = {
  actual: number;
  expected: number;
  /** Documents whose page count has never been computed. */
  uncomputed: number;
};

export type DueEdition = { title: WorkspaceTitleNode; edition: WorkspaceEditionNode };

/**
 * Counts calendar days from today to a due date.
 *
 * Due dates are stored as UTC midnight of the picked calendar date, so the
 * date part is compared with the local calendar date.
 *
 * @param dueDate - ISO due date.
 * @param now - Reference time.
 * @returns Days left; negative when overdue.
 */
export const getDaysLeft = (dueDate: string, now: Date): number =>
  Math.round(
    (Date.parse(dueDate.slice(0, 10)) -
      Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())) /
      DAY_MS,
  );

/** Formats the days left as `D-3`, `D-day` or `3일 지남`. */
export const formatDaysLeft = (daysLeft: number): string => {
  if (daysLeft === 0) return 'D-day';
  return daysLeft > 0 ? `D-${daysLeft}` : `${-daysLeft}일 지남`;
};

/** Formats a due date's calendar part as `2027. 1. 15.` regardless of the local timezone. */
export const formatDueDate = (dueDate: string | null): string =>
  dueDate === null ? '미정' : new Date(dueDate).toLocaleDateString('ko-KR', { timeZone: 'UTC' });

/** Formats a timestamp relative to now, falling back to the date after a week. */
export const formatRelativeTime = (iso: string, now: Date): string => {
  const elapsed = now.getTime() - Date.parse(iso);
  if (elapsed < MINUTE_MS) return '방금';
  if (elapsed < HOUR_MS) return `${Math.floor(elapsed / MINUTE_MS)}분 전`;
  if (elapsed < DAY_MS) return `${Math.floor(elapsed / HOUR_MS)}시간 전`;
  if (elapsed < RELATIVE_DAY_LIMIT * DAY_MS) return `${Math.floor(elapsed / DAY_MS)}일 전`;
  return new Date(iso).toLocaleDateString('ko-KR');
};

/** Formats the latest output, including progress while running. */
export const formatOutputSummary = (
  output: WorkspaceOutputSummary | null,
  now: Date,
): string => {
  if (output === null) return '없음';
  const label =
    output.status === 'RUNNING'
      ? `${OUTPUT_STATUS_LABELS.RUNNING} ${output.progress}%`
      : OUTPUT_STATUS_LABELS[output.status];
  return `${label} · ${formatRelativeTime(output.createdAt, now)}`;
};

/** Formats a cached page range, e.g. `1–8`. */
export const formatPageRange = (entry: WorkspaceBookEntry): string => {
  if (entry.pageRange === null) return '미계산';
  const { startPageLabel, endPageLabel } = entry.pageRange;
  return startPageLabel === endPageLabel ? startPageLabel : `${startPageLabel}–${endPageLabel}`;
};

/** Formats actual vs expected pages; an unknown side is shown as an em dash. */
export const formatPageCounts = (
  entry: Pick<WorkspaceBookEntry, 'pageRange' | 'expectedPages'>,
): string =>
  `${entry.pageRange?.pageCount ?? EMPTY_VALUE} / ${entry.expectedPages ?? EMPTY_VALUE}`;

/**
 * Sums page counts over book entries, counting a document shared by several books once.
 *
 * @param entries - Book entries of one or more books.
 * @returns Actual and expected totals plus the number of uncomputed documents.
 */
export const summarizePages = (entries: readonly WorkspaceBookEntry[]): PageSummary => {
  const byDocument = new Map<string, { actual: number | null; expected: number | null }>();
  for (const entry of entries) {
    const previous = byDocument.get(entry.documentUid);
    byDocument.set(entry.documentUid, {
      actual: previous?.actual ?? entry.pageRange?.pageCount ?? null,
      expected: previous?.expected ?? entry.expectedPages,
    });
  }
  const summary: PageSummary = { actual: 0, expected: 0, uncomputed: 0 };
  for (const { actual, expected } of byDocument.values()) {
    summary.actual += actual ?? 0;
    summary.expected += expected ?? 0;
    if (actual === null) summary.uncomputed += 1;
  }
  return summary;
};

/** Formats a page summary, e.g. `128 / 160쪽 · 미계산 1`. */
export const formatPageSummary = (summary: PageSummary): string =>
  [
    summary.expected > 0 ? `${summary.actual} / ${summary.expected}쪽` : `${summary.actual}쪽`,
    ...(summary.uncomputed > 0 ? [`미계산 ${summary.uncomputed}`] : []),
  ].join(' · ');

/** Documents of the edition that belong to no book. */
export const getLooseDocuments = (
  data: WorkspaceEditionResponse,
): WorkspaceDocumentResponse[] => {
  const linked = new Set(
    data.books.flatMap((book) => book.entries.map((entry) => entry.documentUid)),
  );
  return data.documents.filter((doc) => !linked.has(doc.uid));
};

/**
 * Moves a document to the position currently held by another one.
 *
 * @param book - Book whose order is changed.
 * @param documentUid - Document to move.
 * @param targetIndex - Destination index.
 * @returns The full new document order, or `null` when nothing changes.
 */
export const moveBookDocument = (
  book: WorkspaceBookResponse,
  documentUid: string,
  targetIndex: number,
): string[] | null => {
  const order = book.entries.map((entry) => entry.documentUid);
  const from = order.indexOf(documentUid);
  if (from === -1 || targetIndex < 0 || targetIndex >= order.length || from === targetIndex) {
    return null;
  }
  order.splice(from, 1);
  order.splice(targetIndex, 0, documentUid);
  return order;
};

/** Open editions that are overdue or due within {@link DUE_SOON_DAYS}, most urgent first. */
export const getDueEditions = (
  titles: readonly WorkspaceTitleNode[],
  now: Date,
): DueEdition[] =>
  titles
    .flatMap((title) => title.editions.map((edition) => ({ title, edition })))
    .filter(
      ({ edition }) =>
        edition.dueDate !== null &&
        edition.status !== 'PUBLISHED' &&
        edition.status !== 'ARCHIVED' &&
        getDaysLeft(edition.dueDate, now) <= DUE_SOON_DAYS,
    )
    .sort((a, b) => (a.edition.dueDate ?? '').localeCompare(b.edition.dueDate ?? ''));

/** Keeps titles matching the term with all editions, or only their matching editions. */
export const filterTitles = (
  titles: readonly WorkspaceTitleNode[],
  term: string,
): WorkspaceTitleNode[] => {
  const query = term.trim().toLowerCase();
  if (query === '') return [...titles];
  return titles.flatMap((title) => {
    if (title.name.toLowerCase().includes(query)) return [title];
    const editions = title.editions.filter((edition) =>
      edition.name.toLowerCase().includes(query),
    );
    return editions.length > 0 ? [{ ...title, editions }] : [];
  });
};

/** Picks the first view: the requested title, then own tasks, then the first edition. */
export const resolveInitialView = (
  tree: WorkspaceTreeResponse,
  initialTitleUid: string | undefined,
): WorkspaceView | null => {
  const requested = tree.titles.find((title) => title.uid === initialTitleUid)?.editions[0];
  if (requested !== undefined) return { kind: 'edition', editionUid: requested.uid };
  if (tree.myDocumentCount > 0) return { kind: 'mine' };
  const first = tree.titles.find((title) => title.editions.length > 0)?.editions[0];
  return first !== undefined ? { kind: 'edition', editionUid: first.uid } : null;
};

/** Formats whether a document is being edited right now, and by whom. */
export const formatEditing = (
  document: Pick<WorkspaceDocumentResponse, 'isLock' | 'lockUserName'>,
): string => (document.isLock ? `편집 중 · ${document.lockUserName ?? '알 수 없음'}` : '대기');

/** Formats the assignee; documents nobody is responsible for read `미배정`. */
export const formatAssignee = (
  document: Pick<WorkspaceDocumentResponse, 'assignedUserUid' | 'assignedUserName'>,
): string =>
  document.assignedUserUid === null ? '미배정' : (document.assignedUserName ?? '알 수 없음');

/** Formats when a document was last touched, and by whom. */
export const formatActivity = (
  document: Pick<WorkspaceDocumentResponse, 'updatedAt' | 'updatedUserName'>,
  now: Date,
): string =>
  [formatRelativeTime(document.updatedAt, now), document.updatedUserName]
    .filter((part) => part !== null)
    .join(' · ');
