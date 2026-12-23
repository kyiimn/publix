import type {
  BookCachedPageRangeDto,
  BookDocumentNumberingOverrideDto,
  BookListSeedsDto,
  BookNoteSeedsDto,
  BookNumberingOptionsDto,
  BookSyncOptionsDto,
} from "./book.schema.js";

/** Response type for a book summary row. */
export type BookSummaryResponse = {
  uid: string;
  companyUid: string;
  editionUid: string;
  name: string;
  description: string | null;
  version: number;
  styleSourceDocUid: string | null;
  sourceCompositionUid: string | null;
  documentCount: number;
  createdAt: string;
  updatedAt: string;
};

/** Response type for one book document entry (includes document lock state). */
export type BookDocumentItemResponse = {
  uid: string;
  documentUid: string;
  title: string;
  sourceRef: string;
  sourceSlotUid: string | null;
  expectedPages: number | null;
  assignedUserUid: string | null;
  sortOrder: number;
  numbering?: BookDocumentNumberingOverrideDto;
  cachedPageRange?: BookCachedPageRangeDto;
  cachedListSeeds?: BookListSeedsDto;
  cachedNoteSeeds?: BookNoteSeedsDto;
  version: number;
  isLock: boolean;
  lockUserUid: string | null;
  lockUserName: string | null;
  lockExpiresAt: string | null;
  documentContentUpdatedAt: string | null;
  numberingRefreshedAt: string | null;
};

/** Response type for GET /books/:uid (book manifest + document lock state). */
export type BookDetailResponse = {
  uid: string;
  companyUid: string;
  editionUid: string;
  name: string;
  description: string | null;
  version: number;
  styleSourceDocUid: string | null;
  sourceCompositionUid: string | null;
  numberingOptions: BookNumberingOptionsDto | null;
  syncOptions: BookSyncOptionsDto | null;
  documents: BookDocumentItemResponse[];
  createdAt: string;
  updatedAt: string;
};

/** Response type for batch update results. */
export type BookBatchUpdateResponse = {
  documents: { documentUid: string; version: number }[];
};

/** List wrapper for book lists. */
export type BookListResponse = {
  items: BookSummaryResponse[];
  total: number;
};
