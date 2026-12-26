/**
 * PDF text string encoding for PDF/X-4 stamping.
 *
 * ASCII printable strings are written as escaped literal strings; everything
 * else (including Korean) is written as a UTF-16BE hex string with BOM.
 *
 * @module pdfx4/pdf-strings
 */

import {
  assertValidUtf16,
  BYTE_BOM_UTF16BE_HI,
  BYTE_BOM_UTF16BE_LO,
} from '../xref-tokenizer.js';

const UTF16BE_BOM = Buffer.from([BYTE_BOM_UTF16BE_HI, BYTE_BOM_UTF16BE_LO]);
const ASCII_PRINTABLE_MIN = 0x20;
const ASCII_PRINTABLE_MAX = 0x7e;
/** Minimum UTC year accepted by PDF and XMP date formatters/validators. */
export const MIN_UTC_YEAR = 0;
/** Maximum UTC year accepted by PDF and XMP date formatters/validators. */
export const MAX_UTC_YEAR = 9999;

/**
 * Validates that a `Date` is finite and its UTC year falls in `0..9999`.
 *
 * @param date - Timestamp to validate.
 * @param label - Context label included in thrown error messages.
 * @returns Nothing when valid.
 * @throws {Error} When `date` is invalid or its UTC year is outside `0..9999`.
 */
export const assertValidUtcDateYear = (date: Date, label: string): void => {
  if (Number.isNaN(date.getTime())) throw new Error(`${label} is invalid`);
  const year = date.getUTCFullYear();
  if (year < MIN_UTC_YEAR || year > MAX_UTC_YEAR) {
    throw new Error(`${label} year out of range (${MIN_UTC_YEAR}..${MAX_UTC_YEAR}): ${year}`);
  }
};

/**
 * Encodes a PDF text string.
 *
 * - If every character is printable ASCII (0x20–0x7E), returns a literal
 *   string `(...)` with `\`, `(` and `)` backslash-escaped.
 * - Otherwise returns a hex string `<FEFF...>` containing UTF-16BE bytes with
 *   a byte-order mark.
 *
 * @param value - Text to encode.
 * @returns Encoded PDF string bytes (latin1).
 * @throws {Error} When `value` contains unpaired UTF-16 surrogates.
 *
 * @example
 * ```ts
 * encodePdfTextString('PDF/X-4').toString('latin1'); // '(PDF/X-4)'
 * encodePdfTextString('한글').toString('latin1');     // '<FEFFD55CAE00>'
 * ```
 */
export const encodePdfTextString = (value: string): Buffer => {
  assertValidUtf16(value);

  let ascii = true;
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code < ASCII_PRINTABLE_MIN || code > ASCII_PRINTABLE_MAX) {
      ascii = false;
      break;
    }
  }
  if (ascii) {
    let escaped = '';
    for (let i = 0; i < value.length; i++) {
      const ch = value.charAt(i);
      if (ch === '\\' || ch === '(' || ch === ')') escaped += `\\${ch}`;
      else escaped += ch;
    }
    return Buffer.from(`(${escaped})`, 'latin1');
  }

  const utf16be = Buffer.from(value, 'utf16le');
  utf16be.swap16();
  const hex = Buffer.concat([UTF16BE_BOM, utf16be]).toString('hex').toUpperCase();
  return Buffer.from(`<${hex}>`, 'latin1');
};

