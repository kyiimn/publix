import { NORMAL_TAB_CHAR, TOC_SEPARATOR_PRESETS } from 'layout-element/react';

export const encodeSep = (s: string): string =>
  s.replace(/\t/g, '\\t').replaceAll(NORMAL_TAB_CHAR, '\\t');

export const decodeSep = (s: string): string => s.replace(/\\t/g, NORMAL_TAB_CHAR);

const escapeRegExp = (str: string): string => str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const CODE_BY_CHAR = new Map<string, string>(TOC_SEPARATOR_PRESETS.map((p) => [p.char, p.inDesignCode]));
const CHAR_BY_CODE = new Map<string, string>(TOC_SEPARATOR_PRESETS.map((p) => [p.inDesignCode, p.char]));

const ENCODE_CHAR_REGEX = new RegExp(
  TOC_SEPARATOR_PRESETS.map((p) => escapeRegExp(p.char)).join('|'),
  'g',
);
const DECODE_CODE_REGEX = new RegExp(
  TOC_SEPARATOR_PRESETS.map((p) => escapeRegExp(p.inDesignCode)).join('|'),
  'g',
);

export const encodeTocSeparator = (s: string): string =>
  s.replace(ENCODE_CHAR_REGEX, (ch) => CODE_BY_CHAR.get(ch) ?? ch);

export const decodeTocSeparator = (s: string): string =>
  s.replace(DECODE_CODE_REGEX, (code) => CHAR_BY_CODE.get(code) ?? code);
