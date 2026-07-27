/**
 * Response types for the daily-plan domain.
 * @module daily-plan/daily-plan.response
 */

import type { ColorTypeValue } from "../week-plan/week-plan.schema.js";

/** Single daily plan item. */
export type DailyPlanResponse = {
  uid: string;
  mediaUid: string;
  companyUid: string;
  companyName: string;
  mediaName: string;
  publishUid: string;
  pubDate: string;
  pressNum: number;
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
export type DailyPlanListResponse = {
  items: DailyPlanResponse[];
  total: number;
};