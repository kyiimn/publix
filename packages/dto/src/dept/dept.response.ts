/**
 * Response types for the department domain.
 * @module dept/dept.response
 */

/** Single department item. */
export type DeptResponse = {
  uid: string;
  companyUid: string;
  companyName: string;
  deptId: number;
  name: string;
  sort: number;
  isUse: boolean;
};

/** List wrapper for GET / */
export type DeptListResponse = {
  items: DeptResponse[];
  total: number;
  page?: number;
  limit?: number;
};