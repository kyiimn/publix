import type { DataRecord } from 'layout-element/react';

export type DataMergeSource = {
  /** first-row (header) parsed field names, order preserved, later duplicate wins */
  fields: string[];
  /** records (fieldName -> string value) */
  records: DataRecord[];
};
