/** Response type for one ordered item of an edition composition template. */
export type EditionCompositionItemResponse = {
  uid: string;
  compositionUid: string;
  documentTemplateUid: string;
  documentName: string;
  assigneeUserUid: string | null;
  sortOrder: number;
};

/** Response type for an edition composition template. */
export type EditionCompositionResponse = {
  uid: string;
  companyUid: string;
  titleUid: string | null;
  name: string;
  description: string | null;
  sort: number;
  isUse: boolean;
  items: EditionCompositionItemResponse[];
  createdAt: string;
  updatedAt: string;
};

/** List wrapper for edition composition templates. */
export type EditionCompositionListResponse = {
  items: EditionCompositionResponse[];
  total: number;
  page?: number;
  limit?: number;
};
