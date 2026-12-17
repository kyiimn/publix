/** Response type for an article. */
export type ArticleResponse = {
  uid: string;
  companyUid: string;
  titleUid: string;
  name: string;
  body: string | null;
  version: number;
  createdUserUid: string | null;
  updatedUserUid: string | null;
  createdAt: string;
  updatedAt: string;
};

/** Response type for an article placement (with article version drift status). */
export type ArticlePlacementResponse = {
  uid: string;
  companyUid: string;
  editionUid: string;
  documentUid: string;
  storyId: string;
  articleUid: string;
  placedVersionNo: number;
  currentVersionNo: number;
  isOutdated: boolean;
  createdAt: string;
  updatedAt: string;
};

/** List wrapper for article lists. */
export type ArticleListResponse = {
  items: ArticleResponse[];
  total: number;
  page?: number;
  limit?: number;
};

/** List wrapper for article placement lists. */
export type ArticlePlacementListResponse = {
  items: ArticlePlacementResponse[];
  total: number;
};
