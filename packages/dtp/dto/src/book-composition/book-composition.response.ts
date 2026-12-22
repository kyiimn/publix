import type { BookNumberingOptionsDto } from "../book/book.schema.js";

/** Response type for one ordered item of a book composition template. */
export type BookCompositionItemResponse = {
  uid: string;
  compositionUid: string;
  documentTemplateUid: string;
  documentName: string;
  assigneeUserUid: string | null;
  isStyleSource: boolean;
  expectedPages: number | null;
  sortOrder: number;
};

/** Response type for a book composition template. */
export type BookCompositionResponse = {
  uid: string;
  companyUid: string;
  titleUid: string | null;
  name: string;
  description: string | null;
  numberingOptions: BookNumberingOptionsDto | null;
  sort: number;
  isUse: boolean;
  items: BookCompositionItemResponse[];
  createdAt: string;
  updatedAt: string;
};

/** List wrapper for book composition templates. */
export type BookCompositionListResponse = {
  items: BookCompositionResponse[];
  total: number;
  page?: number;
  limit?: number;
};
