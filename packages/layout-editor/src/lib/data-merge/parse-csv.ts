import type { DataMergeSource } from './types';

export type ParseCsvOptions = { delimiter?: ',' | '\t' | ';' };

type Delimiter = NonNullable<ParseCsvOptions['delimiter']>;

/** 자동 감지 후보 구분자 — 동점일 때 앞 순서(탭 → 세미콜론 → 쉼표)를 우선한다. */
const DELIMITERS = ['\t', ';', ','] as const;
const SAMPLE_ROW_LIMIT = 10;
const QUOTE = '"';
const NEWLINE = '\n';

/**
 * 텍스트를 행 단위로 분해한다 (RFC 4180 — 이중 인용, `""` 이스케이프, 인용 안의 줄바꿈 보존).
 *
 * 모든 필드가 빈 문자열인 행은 레코드가 아닌 빈 줄로 간주해 제외한다. 단 첫 행은
 * 열이 2개 이상이거나 인용된 빈 필드(`""`)가 있으면 헤더로 유지한다.
 *
 * @param text - `\r\n`/`\r`을 `\n`으로 정규화한 원문
 * @param delimiter - 열 구분자
 * @param limit - 읽을 최대 행 수 (자동 감지 표본용, 기본은 제한 없음)
 * @returns 각 행의 필드 배열
 * @throws 없음
 *
 * @example
 * ```ts
 * readRows('a,b\n"x,""y""",z\n', ',');
 * // → [['a', 'b'], ['x,"y"', 'z']]
 * ```
 */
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

/**
 * 첫 표본 행들의 열 수가 헤더와 가장 많이 일치하는 구분자를 고른다.
 *
 * @param text - `\r\n`/`\r`을 `\n`으로 정규화한 원문
 * @returns 자동 감지된 구분자. 어떤 후보도 2열 이상 헤더를 만들지 못하면 탭
 * @throws 없음
 */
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

/**
 * CSV·탭·세미콜론 구분 텍스트를 데이터 병합 소스로 파싱한다 (의존성 없음).
 *
 * 첫 행을 필드명으로, 나머지 행을 레코드로 읽는다. BOM을 제거하고 `\r\n`/`\r`을 정규화한다.
 * 필드 목록은 중복 헤더를 첫 출현 순서로 제거하고, 레코드 값은 동명 열 중 마지막 열 값을 사용한다.
 * 행의 열이 부족하면 빈 문자열로 채우고 남는 열은 무시한다.
 *
 * @param text - 데이터 소스 원문
 * @param options - 구분자를 직접 지정한다. 생략하면 자동 감지한다
 * @returns 필드명 목록과 레코드 배열
 * @throws 없음 — 어떤 입력이든 거부하지 않는다
 *
 * @example
 * ```ts
 * parseCsv('name,city\nAda,London');
 * // → { fields: ['name', 'city'], records: [{ name: 'Ada', city: 'London' }] }
 * parseCsv('name;city\nAda;London', { delimiter: ';' });
 * ```
 */
export const parseCsv = (text: string, options?: ParseCsvOptions): DataMergeSource => {
  const normalized = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, NEWLINE);
  const delimiter = options?.delimiter ?? detectDelimiter(normalized);
  const [rawFields = [], ...rows] = readRows(normalized, delimiter);

  // 중복 헤더 제거(첫 출현 순서 보존). 레코드 값은 `Object.fromEntries`가 후자 우선으로 덮어쓴다.
  const fields = Array.from(new Set(rawFields));
  const records = rows.map((row): DataMergeSource['records'][number] =>
    Object.fromEntries(rawFields.map((name, index): [string, string] => [name, row[index] ?? ''])),
  );

  return { fields, records };
};
