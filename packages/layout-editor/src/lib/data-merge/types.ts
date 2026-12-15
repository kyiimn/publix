import type { DataRecord } from 'layout-element/react';

export type DataMergeSource = {
  /** first-row (header) parsed field names, order preserved, duplicates removed */
  fields: string[];
  /** records (fieldName -> string value). duplicate headers keep the last column value */
  records: DataRecord[];
};
