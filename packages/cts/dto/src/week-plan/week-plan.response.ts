/**
 * Response types for the week-plan domain.
 * @module week-plan/week-plan.response
 */

import type { ColorTypeValue } from "./week-plan.schema.js";

/** Single week plan item. */
export type WeekPlanResponse = {
  uid: string;
  mediaUid: string;
  companyUid: string;
  companyName: string;
  mediaName: string;
  day: number;
  sectionUid: string;
  sectionName: string;
  regionUid: string;
  regionName: string;
  pageStructUid: string;
  pageStructName: string;
  pageName: string;
  page: number;
  sectionPage: number;
  colorType: ColorTypeValue;
  adInfoUid: string | null;
  adInfoName: string | null;
  workerUserUid: string | null;
  workerUserName: string | null;
  pageHeaderUid: string | null;
  pageHeaderName: string | null;
  pageTemplateUid: string | null;
  pageTemplateName: string | null;
};

/** List wrapper for GET / */
export type WeekPlanListResponse = {
  items: WeekPlanResponse[];
  total: number;
};

/** Response for POST /copy — counts of rows deleted and created. */
export type WeekPlanCopyResponse = {
  deleted: number;
  created: number;
};