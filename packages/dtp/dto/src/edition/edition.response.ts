import type {
  BindingType,
  EditionStatus,
  ForkReason,
} from "./edition.enum.js";
import type { DocumentResponse } from "../document/document.response.js";
import type { BookSummaryResponse } from "../book/book.response.js";
import type { TitleResponse } from "../title/title.response.js";
import type { RoleAssignmentResponse } from "../role/role.response.js";

/** Response type for an edition (Decimal mm columns mapped to numbers). */
export type EditionResponse = {
  uid: string;
  companyUid: string;
  titleUid: string;
  name: string;
  status: EditionStatus;
  dueDate: string | null;
  printRun: number | null;
  outputPresetUid: string | null;
  editionNo: number | null;
  printingNo: number | null;
  isbn13: string | null;
  volumeNo: number | null;
  issueNo: number | null;
  coverDate: string | null;
  parentEditionUid: string | null;
  forkReason: ForkReason | null;
  trimWidthMm: number | null;
  trimHeightMm: number | null;
  bindingType: BindingType | null;
  paperThicknessMm: number | null;
  boardThicknessMm: number | null;
  createdAt: string;
  updatedAt: string;
};

/** List wrapper for edition lists. */
export type EditionListResponse = {
  items: EditionResponse[];
  total: number;
  page?: number;
  limit?: number;
};

/** Response type for POST /editions/initialize. */
export type InitializeEditionResponse = {
  edition: EditionResponse;
  documents: DocumentResponse[];
  book: BookSummaryResponse | null;
  createdTitle: TitleResponse | null;
  assignments: RoleAssignmentResponse[];
};
