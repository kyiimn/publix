import { NORMAL_TAB_CHAR } from 'layout-element';

export const encodeSep = (s: string): string =>
  s.replace(/\t/g, '\\t').replaceAll(NORMAL_TAB_CHAR, '\\t');

export const decodeSep = (s: string): string => s.replace(/\\t/g, NORMAL_TAB_CHAR);
