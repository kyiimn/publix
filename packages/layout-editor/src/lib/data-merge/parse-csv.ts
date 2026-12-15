import type { DataMergeSource } from './types';

export type ParseCsvOptions = { delimiter?: ',' | '\t' | ';' };

type Delimiter = NonNullable<ParseCsvOptions['delimiter']>;

const DELIMITERS = ['\t', ';', ','] as const;
const SAMPLE_ROW_LIMIT = 10;
const QUOTE = '"';
const NEWLINE = '\n';

const readRows = (text: string, delimiter: Delimiter, limit = Infinity): string[][] => {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let fieldStarted = false;
  let quoted = false;

  // Treat EOF as a row break, including when the last row has no newline.
  for (let index = 0; index <= text.length && rows.length < limit; index++) {
    const char = text[index];
    if (quoted && char !== undefined) {
      if (char !== QUOTE) {
        field += char;
      } else if (text[index + 1] === QUOTE) {
        field += QUOTE;
        index++;
      } else {
        quoted = false;
      }
    } else if (char === delimiter || char === NEWLINE || char === undefined) {
      row.push(field);
      if (char !== delimiter) {
        const isExplicitHeader = rows.length === 0 && (row.length > 1 || fieldStarted);
        if (isExplicitHeader || row.some((value): boolean => value !== '')) rows.push(row);
        row = [];
      }
      field = '';
      fieldStarted = false;
    } else {
      if (!fieldStarted && char === QUOTE) quoted = true;
      else field += char;
      fieldStarted = true;
    }
  }

  return rows;
};

const detectDelimiter = (text: string): Delimiter => {
  let best: Delimiter = DELIMITERS[0];
  let bestScore = 0;

  for (const delimiter of DELIMITERS) {
    const rows = readRows(text, delimiter, SAMPLE_ROW_LIMIT);
    const width = rows[0]?.length ?? 0;
    if (width < 2) continue;

    // A candidate is consistent when its rows match the header's column count.
    const score = rows.filter((row): boolean => row.length === width).length;
    if (score > bestScore) {
      best = delimiter;
      bestScore = score;
    }
  }

  return best;
};

export const parseCsv = (text: string, options?: ParseCsvOptions): DataMergeSource => {
  const normalized = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, NEWLINE);
  const delimiter = options?.delimiter ?? detectDelimiter(normalized);
  const [fields = [], ...rows] = readRows(normalized, delimiter);
  const records = rows.map((row): DataMergeSource['records'][number] =>
    Object.fromEntries(fields.map((name, index): [string, string] => [name, row[index] ?? ''])),
  );

  return { fields, records };
};
