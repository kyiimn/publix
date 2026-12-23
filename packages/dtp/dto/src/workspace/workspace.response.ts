import type { BookSummaryResponse } from "../book/book.response.js";
import type { BookCachedPageRangeDto } from "../book/book.schema.js";
import type { DocumentResponse } from "../document/document.response.js";
import type {
  OutputJobStatus,
  OutputJobTargetType,
} from "../edition/edition.enum.js";
import type { EditionResponse } from "../edition/edition.response.js";
import type { TitleResponse } from "../title/title.response.js";

/** Edition node of the workspace tree with document counters. */
export type WorkspaceEditionNode = EditionResponse & {
  documentCount: number;
  editingCount: number;
  unassignedCount: number;
};

/** Title node of the workspace tree with its viewable editions. */
export type WorkspaceTitleNode = TitleResponse & {
  editions: WorkspaceEditionNode[];
};

/** Response type for GET /workspace/tree. */
export type WorkspaceTreeResponse = {
  titles: WorkspaceTitleNode[];
  /** Documents assigned to the caller in editions that are not published or archived. */
  myDocumentCount: number;
  /** Documents holding a live edit lock across viewable editions. */
  editingDocumentCount: number;
};

/** Latest output job of a book or a document. */
export type WorkspaceOutputSummary = {
  status: OutputJobStatus;
  targetType: OutputJobTargetType;
  progress: number;
  createdAt: string;
};

/**
 * Document row with resolved user names.
 * `isLock` / `lockUserUid` / `lockUserName` describe a live lock only — expired locks are reported as unlocked.
 */
export type WorkspaceDocumentResponse = DocumentResponse & {
  assignedUserName: string | null;
  lockUserName: string | null;
  updatedUserName: string | null;
  latestOutput: WorkspaceOutputSummary | null;
};

/** One ordered document slot of a workspace book. */
export type WorkspaceBookEntry = {
  uid: string;
  documentUid: string;
  sourceSlotUid: string | null;
  sortOrder: number;
  expectedPages: number | null;
  /** Page range cached by the last numbering refresh, or `null` when never computed. */
  pageRange: BookCachedPageRangeDto | null;
};

/** Book group of the workspace edition view. */
export type WorkspaceBookResponse = BookSummaryResponse & {
  sourceCompositionName: string | null;
  latestOutput: WorkspaceOutputSummary | null;
  entries: WorkspaceBookEntry[];
};

/** What the caller may do on the edition in its current status. */
export type WorkspacePermissions = {
  edit: boolean;
  /** Why `edit` is false: the edition status forbids it, or the caller lacks the role. */
  editBlockedBy: "STATUS" | "ROLE" | null;
  forceUnlock: boolean;
};

/** Response type for GET /workspace/editions/:uid. */
export type WorkspaceEditionResponse = {
  edition: EditionResponse;
  permissions: WorkspacePermissions;
  books: WorkspaceBookResponse[];
  documents: WorkspaceDocumentResponse[];
};

/** Row of a cross-edition document view. */
export type WorkspaceDocumentRow = WorkspaceDocumentResponse & {
  editionName: string;
  titleUid: string;
  titleName: string;
};

/** Response type for GET /workspace/documents. */
export type WorkspaceDocumentListResponse = {
  items: WorkspaceDocumentRow[];
  total: number;
};
