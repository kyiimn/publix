/** Response type for a department. */
export type DeptResponse = {
  uid: string;
  companyUid: string;
  companyName: string;
  name: string;
  sort: number;
  createdAt: string;
  updatedAt: string;
};

/** List wrapper for department lists. */
export type DeptListResponse = {
  items: DeptResponse[];
  total: number;
  page?: number;
  limit?: number;
};
