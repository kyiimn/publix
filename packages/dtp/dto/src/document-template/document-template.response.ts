/** Response type for a document template (no page-spec columns — owned by content). */
export type DocumentTemplateResponse = {
  uid: string;
  companyUid: string;
  titleUid: string | null;
  name: string;
  description: string | null;
  sort: number;
  isUse: boolean;
  createdAt: string;
  updatedAt: string;
};

/** List wrapper for document template lists. */
export type DocumentTemplateListResponse = {
  items: DocumentTemplateResponse[];
  total: number;
  page?: number;
  limit?: number;
};

export type DocumentTemplateContentResponse = {
  data: Record<string, unknown>;
};
