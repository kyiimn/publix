/**
 * PDF 객체 본문 토크나이저 — 순수 Node xref 결합기(merge-pdfs), 클래식 xref
 * 리더(classic-xref-reader), PDF/X-4 스탬퍼/중복 제거/검증기가 공유하는
 * 핵심 프리미티브.
 *
 * 클래식 xref 기반 파이프라인(pdf-lib `save({ useObjectStreams: false })`
 * 산출물 계약 — 클래식 xref 테이블, 전 객체 최상위, gen 0 참조)의 사전 부분을
 * 토큰화하고, 참조 패치 시 간접 참조(`N 0 R`)만 새 객체 번호로 치환한다.
 * **스트림 데이터는 절대 해석하지 않는다** — `stream` 키워드 이후는 바이트
 * 그대로 전달된다(텍스트·이미지·CMYK 무결성이 구조적으로 보장되는 근거).
 *
 * 토큰화 규칙 (PDF 사전 문법의 최소 부분집합):
 * - 문자열 `(…)` — 중첩 괄호·`\` 이스케이프를 추적해 통째로 보존한다.
 * - 헥스 문자열 `<…>` — 통째로 보존한다.
 * - 이름 `/Name`, 키워드(`true`/`false`/`null`/`R`/`endobj`/`stream`),
 *   구두점(`<<` `>>` `[` `]`) — 보존.
 * - 숫자 뒤 숫자 뒤 `R` 토큰 3개는 하나의 간접 참조로 접힌다
 *   (`[ 0 0 200 100 ]` 같은 숫자 배열은 접히지 않는다).
 * - `stream` 키워드를 만나면 그 위치(`streamStart`)를 반환하고 토큰화를
 *   중단한다 — 그 이후는 호출부가 원시 바이트로 복사한다.
 *
 * @module xref-tokenizer
 */

/** UTF-16BE byte-order mark high byte. */
export const BYTE_BOM_UTF16BE_HI = 0xfe;
/** UTF-16BE byte-order mark low byte. */
export const BYTE_BOM_UTF16BE_LO = 0xff;
/** Minimum UTF-16 high surrogate code unit. */
export const UTF16_HIGH_SURROGATE_MIN = 0xd800;
/** Maximum UTF-16 high surrogate code unit. */
export const UTF16_HIGH_SURROGATE_MAX = 0xdbff;
const UTF16_LOW_SURROGATE_MIN = 0xdc00;
const UTF16_LOW_SURROGATE_MAX = 0xdfff;

/**
 * Validates that a JavaScript string contains no unpaired UTF-16 surrogates.
 *
 * @param value - Text to check.
 * @returns Nothing when all UTF-16 code units are well-formed.
 * @throws {Error} When an unpaired high or low surrogate is encountered.
 */
export const assertValidUtf16 = (value: string): void => {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code >= UTF16_HIGH_SURROGATE_MIN && code <= UTF16_HIGH_SURROGATE_MAX) {
      const next = value.charCodeAt(i + 1);
      if (Number.isNaN(next) || next < UTF16_LOW_SURROGATE_MIN || next > UTF16_LOW_SURROGATE_MAX) {
        throw new Error(`Unpaired UTF-16 high surrogate at index ${i}`);
      }
      i++;
    } else if (code >= UTF16_LOW_SURROGATE_MIN && code <= UTF16_LOW_SURROGATE_MAX) {
      throw new Error(`Unpaired UTF-16 low surrogate at index ${i}`);
    }
  }
};

/** PDF 토큰 — 사전 부분에 등장하는 최소 토큰 집합. */
export type PdfToken =
  | { kind: 'ref'; start: number; end: number; target: number; gen: number }
  | { kind: 'num'; start: number; end: number; value: number }
  | { kind: 'name'; start: number; end: number; text: string }
  | { kind: 'keyword'; start: number; end: number; text: string }
  | { kind: 'string'; start: number; end: number }
  | { kind: 'hexstring'; start: number; end: number }
  | { kind: 'punct'; start: number; end: number; text: string };

/** 객체 본문 토큰화 결과. */
export type TokenizeResult = {
  tokens: PdfToken[];
  /** `stream` 키워드의 시작 위치(본문 기준). 스트림 없는 객체는 `undefined`. */
  streamStart: number | undefined;
};

/** 패치된 사전 부분과 스트림 경계. */
export type PatchedObjectDict = {
  /** 참조가 재매핑된 사전 바이트 (`streamStart` 직전까지, 또는 본문 전체). */
  dict: Buffer;
  streamStart: number | undefined;
};

const BACKSLASH = 0x5c;
const OPEN_PAREN = 0x28;
const CLOSE_PAREN = 0x29;
const LESS_THAN = 0x3c;
const GREATER_THAN = 0x3e;
const OPEN_BRACKET = 0x5b;
const CLOSE_BRACKET = 0x5d;
const OPEN_BRACE = 0x7b;
const CLOSE_BRACE = 0x7d;
const SLASH = 0x2f;
const PERCENT_SIGN = 0x25;
const PLUS = 0x2b;
const MINUS = 0x2d;
const DOT = 0x2e;
const DIGIT_ZERO = 0x30;
const DIGIT_NINE = 0x39;
/** ASCII line feed (`LF`, `\n`) byte code. */
export const BYTE_LF = 0x0a;
/** ASCII carriage return (`CR`, `\r`) byte code. */
export const BYTE_CR = 0x0d;

/** Maximum nesting depth for PDF arrays/dicts across xref, content, and pdf-lib readers. */
export const MAX_OBJECT_NESTING_DEPTH = 64;

/**
 * PDF 공백 문자(0x00 0x09 0x0A 0x0C 0x0D 0x20)인지 판정한다 (ISO 32000-1 Table 1).
 *
 * @param code - 판정할 바이트 (0–255)
 * @returns 공백이면 true
 * @throws This function does not throw.
 */
export const isPdfWhitespaceCode = (code: number): boolean =>
  code === 0x00 || code === 0x09 || code === BYTE_LF || code === 0x0c || code === BYTE_CR || code === 0x20;

/**
 * PDF 구분자(`( ) < > [ ] { } / %`) 및 공백 문자인지 판정한다.
 *
 * @param code - 판정할 바이트
 * @returns 구분자 또는 공백이면 true
 * @throws This function does not throw.
 */
export const isPdfDelimiterCode = (code: number): boolean =>
  isPdfWhitespaceCode(code)
  || code === OPEN_PAREN || code === CLOSE_PAREN
  || code === LESS_THAN || code === GREATER_THAN
  || code === OPEN_BRACKET || code === CLOSE_BRACKET
  || code === OPEN_BRACE || code === CLOSE_BRACE
  || code === SLASH || code === PERCENT_SIGN;

/**
 * 숫자 토큰 구성 바이트(`0-9 + - .`)인지 판정한다.
 *
 * @param code - 판정할 바이트
 * @returns 숫자 구성 바이트면 true
 * @throws This function does not throw.
 */
const isNumeric = (code: number): boolean =>
  (code >= DIGIT_ZERO && code <= DIGIT_NINE) || code === PLUS || code === MINUS || code === DOT;

/**
 * `num num R` 토큰 3개를 간접 참조 토큰으로 접는다.
 * 접힌 참조의 `start`/`end`는 세 토큰 전체를 덮는다(바이트 치환 범위).
 *
 * @param tokens - 접기 전 토큰 목록
 * @param body - 원본 객체 본문 바이트(숫자 토큰이 정수인지 확인)
 * @returns 참조가 접힌 토큰 목록
 * @throws This function does not throw.
 */
const collapseRefs = (tokens: PdfToken[], body: Buffer): PdfToken[] => {
  const collapsed: PdfToken[] = [];
  let i = 0;
  while (i < tokens.length) {
    const first = tokens[i];
    const second = tokens[i + 1];
    const third = tokens[i + 2];
    if (
      first !== undefined && first.kind === 'num'
      && /^[0-9]+$/.test(body.toString('latin1', first.start, first.end))
      && Number.isSafeInteger(first.value) && first.value > 0
      && second !== undefined && second.kind === 'num'
      && /^[0-9]+$/.test(body.toString('latin1', second.start, second.end))
      && Number.isSafeInteger(second.value) && second.value >= 0
      && third !== undefined && third.kind === 'keyword' && third.text === 'R'
    ) {
      collapsed.push({
        kind: 'ref',
        start: first.start,
        end: third.end,
        target: first.value,
        gen: second.value,
      });
      i += 3;
      continue;
    }
    if (first !== undefined) collapsed.push(first);
    i++;
  }
  return collapsed;
};

/**
 * PDF 객체 본문(헤더 `N 0 obj` 이후)을 토큰화한다.
 *
 * 종료 조건은 세 가지다 — `stream` 키워드(스트림 경계 반환), `endobj`
 * 키워드(비스트림 객체 종료), 본문 끝(트레일러 사전처럼 종료 키워드가
 * 없는 입력). 주석(`%`)은 건너뛴다.
 *
 * @param body - 객체 본문 바이트
 * @returns 토큰 목록과 `stream` 경계
 * @throws 문자열/헥스 문자열이 닫히지 않았거나 단독 `>`가 있으면 Error
 */
export const tokenizePdfObjectBody = (body: Buffer): TokenizeResult => {
  const tokens: PdfToken[] = [];
  const len = body.length;
  let i = 0;
  while (i < len) {
    const code = body[i];
    if (code === undefined) break;
    if (isPdfWhitespaceCode(code)) {
      i++;
      continue;
    }
    if (code === PERCENT_SIGN) {
      // 주석 — 줄 끝(0x0A/0x0D)까지 건너뛴다.
      i++;
      while (i < len) {
        const ch = body[i];
        if (ch === undefined || ch === BYTE_LF || ch === BYTE_CR) break;
        i++;
      }
      continue;
    }
    if (code === OPEN_PAREN) {
      const start = i;
      let depth = 1;
      let j = i + 1;
      while (j < len) {
        const ch = body[j];
        if (ch === undefined) break;
        if (ch === BACKSLASH) {
          j += 2;
          continue;
        }
        if (ch === OPEN_PAREN) depth++;
        if (ch === CLOSE_PAREN) {
          depth--;
          if (depth === 0) {
            j++;
            break;
          }
        }
        j++;
      }
      if (depth !== 0) throw new Error(`tokenizePdfObjectBody: unterminated string at byte ${start}`);
      tokens.push({ kind: 'string', start, end: j });
      i = j;
      continue;
    }
    if (code === LESS_THAN) {
      const next = body[i + 1];
      if (next === LESS_THAN) {
        tokens.push({ kind: 'punct', start: i, end: i + 2, text: '<<' });
        i += 2;
        continue;
      }
      const start = i;
      let j = i + 1;
      while (j < len) {
        const ch = body[j];
        if (ch === undefined || ch === GREATER_THAN) break;
        j++;
      }
      if (body[j] === undefined) throw new Error(`tokenizePdfObjectBody: unterminated hex string at byte ${start}`);
      tokens.push({ kind: 'hexstring', start, end: j + 1 });
      i = j + 1;
      continue;
    }
    if (code === GREATER_THAN) {
      const next = body[i + 1];
      if (next === GREATER_THAN) {
        tokens.push({ kind: 'punct', start: i, end: i + 2, text: '>>' });
        i += 2;
        continue;
      }
      throw new Error(`tokenizePdfObjectBody: unexpected '>' at byte ${i}`);
    }
    if (code === OPEN_BRACKET || code === CLOSE_BRACKET || code === OPEN_BRACE || code === CLOSE_BRACE) {
      tokens.push({ kind: 'punct', start: i, end: i + 1, text: String.fromCharCode(code) });
      i++;
      continue;
    }
    if (code === SLASH) {
      const start = i;
      let j = i + 1;
      while (j < len) {
        const ch = body[j];
        if (ch === undefined || isPdfDelimiterCode(ch)) break;
        j++;
      }
      tokens.push({ kind: 'name', start, end: j, text: body.toString('latin1', start + 1, j) });
      i = j;
      continue;
    }
    if (isNumeric(code)) {
      const start = i;
      let j = i;
      while (j < len) {
        const ch = body[j];
        if (ch === undefined || !isNumeric(ch)) break;
        j++;
      }
      const next = body[j];
      if (next !== undefined && !isPdfDelimiterCode(next)) {
        // Malformed run (e.g. `1 2R`, `0endobj`, `0stream`): consume until delimiter as a keyword.
        while (j < len) {
          const ch = body[j];
          if (ch === undefined || isPdfDelimiterCode(ch)) break;
          j++;
        }
        tokens.push({ kind: 'keyword', start, end: j, text: body.toString('latin1', start, j) });
        i = j;
        continue;
      }
      tokens.push({ kind: 'num', start, end: j, value: Number(body.toString('latin1', start, j)) });
      i = j;
      continue;
    }
    // 키워드 — 일반 문자 실행(run)
    const start = i;
    let j = i;
    while (j < len) {
      const ch = body[j];
      if (ch === undefined || isPdfDelimiterCode(ch)) break;
      j++;
    }
    if (j === i) {
      throw new Error(`tokenizePdfObjectBody: unexpected '${String.fromCharCode(code)}' at byte ${i}`);
    }
    const text = body.toString('latin1', start, j);
    if (text === 'stream') {
      // 스트림 경계 — 이후는 원시 바이트로 취급한다.
      return { tokens: collapseRefs(tokens, body), streamStart: start };
    }
    tokens.push({ kind: 'keyword', start, end: j, text });
    i = j;
    if (text === 'endobj') break;
  }
  return { tokens: collapseRefs(tokens, body), streamStart: undefined };
};

/**
 * 객체 본문의 사전 부분에서 간접 참조를 새 번호로 패치한다.
 *
 * 참조 토큰만 `${new} 0 R` 텍스트로 치환되고, 그 외 모든 바이트(공백·개행
 * 포함)는 원본 그대로 보존된다. `streamStart` 이후는 패치 대상이 아니며
 * 호출부가 원시 바이트로 이어 붙인다.
 *
 * @param body - 객체 본문 바이트
 * @param refMap - 기존 객체 번호 → 새 객체 번호 (청크 내 완결성 요구)
 * @returns 패치된 사전 바이트와 스트림 경계
 * @throws gen 0이 아닌 참조 또는 refMap에 없는 참조를 만나면 Error
 *
 * @example
 * ```ts
 * const body = Buffer.from('<<\n/Parent 4 0 R\n/Kids [ 5 0 R ]\n>>\nendobj\n');
 * const { dict } = patchObjectDictRefs(body, new Map([[4, 10], [5, 11]]));
 * // dict.toString('latin1') === '<<\n/Parent 10 0 R\n/Kids [ 11 0 R ]\n>>\nendobj\n'
 * ```
 */
export const patchObjectDictRefs = (body: Buffer, refMap: Map<number, number>): PatchedObjectDict => {
  const { tokens, streamStart } = tokenizePdfObjectBody(body);
  const parts: Buffer[] = [];
  let cursor = 0;
  for (const token of tokens) {
    if (token.kind !== 'ref') continue;
    if (token.gen !== 0) {
      throw new Error(
        `patchObjectDictRefs: non-zero generation reference ${token.target} ${token.gen} R is not supported (chunks must be gen-0 pdf-lib output)`,
      );
    }
    const mapped = refMap.get(token.target);
    if (mapped === undefined) {
      throw new Error(`patchObjectDictRefs: unknown object reference ${token.target} 0 R`);
    }
    if (token.start > cursor) parts.push(body.subarray(cursor, token.start));
    parts.push(Buffer.from(`${mapped} 0 R`, 'latin1'));
    cursor = token.end;
  }
  const end = streamStart ?? body.length;
  if (cursor < end) parts.push(body.subarray(cursor, end));
  return { dict: Buffer.concat(parts), streamStart };
};

/**
 * 객체 헤더(`N G obj`)를 파싱한다. 결합기 계약상 객체 번호는 1 이상 안전 정수,
 * gen은 항상 0이어야 한다.
 *
 * @param objectBytes - 객체 시작 위치부터의 바이트
 * @returns 객체 번호와 본문 시작 위치
 * @throws 헤더가 `N G obj` 형태가 아니거나 객체 번호가 유효하지 않거나 gen이 0이 아니면 Error
 */
export const parseObjectHeader = (
  objectBytes: Buffer,
  options: { allowNonZeroGeneration?: boolean } = {},
): { objNum: number; bodyStart: number; gen?: number } => {
  const len = objectBytes.length;
  const preview = (): string => objectBytes.subarray(0, 32).toString('latin1');
  let pos = 0;

  const objStart = pos;
  while (pos < len) {
    const code = objectBytes[pos];
    if (code === undefined || code < DIGIT_ZERO || code > DIGIT_NINE) break;
    pos++;
  }
  const objEnd = pos;
  if (objEnd === objStart) {
    throw new Error(`parseObjectHeader: malformed PDF object header at "${preview()}"`);
  }

  const ws1Start = pos;
  while (pos < len) {
    const code = objectBytes[pos];
    if (code === undefined || !isPdfWhitespaceCode(code)) break;
    pos++;
  }
  if (pos === ws1Start) {
    throw new Error(`parseObjectHeader: malformed PDF object header at "${preview()}"`);
  }

  const genStart = pos;
  while (pos < len) {
    const code = objectBytes[pos];
    if (code === undefined || code < DIGIT_ZERO || code > DIGIT_NINE) break;
    pos++;
  }
  const genEnd = pos;
  if (genEnd === genStart) {
    throw new Error(`parseObjectHeader: malformed PDF object header at "${preview()}"`);
  }

  const ws2Start = pos;
  while (pos < len) {
    const code = objectBytes[pos];
    if (code === undefined || !isPdfWhitespaceCode(code)) break;
    pos++;
  }
  if (pos === ws2Start) {
    throw new Error(`parseObjectHeader: malformed PDF object header at "${preview()}"`);
  }

  const objKwEnd = pos + 3;
  if (objectBytes.subarray(pos, objKwEnd).toString('latin1') !== 'obj') {
    throw new Error(`parseObjectHeader: malformed PDF object header at "${preview()}"`);
  }
  const afterObj = objectBytes[objKwEnd];
  if (afterObj !== undefined && !isPdfDelimiterCode(afterObj)) {
    throw new Error(`parseObjectHeader: malformed PDF object header at "${preview()}"`);
  }

  const objText = objectBytes.toString('latin1', objStart, objEnd);
  const genText = objectBytes.toString('latin1', genStart, genEnd);
  const objNum = Number(objText);
  const gen = Number(genText);
  if (!Number.isSafeInteger(objNum) || objNum < 1) {
    throw new Error(`parseObjectHeader: invalid object number ${objText}`);
  }
  if (!Number.isSafeInteger(gen) || (options.allowNonZeroGeneration !== true && gen !== 0)) {
    throw new Error(
      `parseObjectHeader: non-zero object generation ${genText} is not supported (chunks must be gen-0 pdf-lib output)`,
    );
  }
  return options.allowNonZeroGeneration === true
    ? { objNum, bodyStart: objKwEnd, gen }
    : { objNum, bodyStart: objKwEnd };
};

/**
 * `/Name` 바로 뒤의 간접 참조 값을 찾는다.
 *
 * 평면 토큰 스캔만 수행하므로 중첩 사전 깊이를 추적하지 않는다. 중첩 사전에
 * 같은 키 이름이 등장할 수 있는 입력에서는 `parseTokensToObject`와 `getDictEntry`를
 * 사용해야 한다.
 *
 * @param tokens - 토큰화된 사전
 * @param name - 찾을 이름(슬래시 제외)
 * @returns 참조 (`/Root 2 0 R` → `{ target: 2, gen: 0 }`), 없으면 undefined
 * @throws This function does not throw.
 */
export const findRefAfterName = (
  tokens: PdfToken[],
  name: string,
): { target: number; gen: number } | undefined => {
  for (let i = 0; i + 1 < tokens.length; i++) {
    const token = tokens[i];
    const next = tokens[i + 1];
    if (token !== undefined && token.kind === 'name' && token.text === name
      && next !== undefined && next.kind === 'ref') {
      return { target: next.target, gen: next.gen };
    }
  }
  return undefined;
};

/**
 * `/Name` 바로 뒤의 숫자 값을 찾는다.
 *
 * 평면 토큰 스캔만 수행하므로 중첩 사전 깊이를 추적하지 않는다. 중첩 사전에
 * 같은 키 이름이 등장할 수 있는 입력에서는 `parseTokensToObject`와 `getDictEntry`를
 * 사용해야 한다.
 *
 * @param tokens - 토큰화된 사전
 * @param name - 찾을 이름(슬래시 제외)
 * @returns 숫자 값, 없으면 undefined
 * @throws This function does not throw.
 */
export const findNumAfterName = (tokens: PdfToken[], name: string): number | undefined => {
  for (let i = 0; i + 1 < tokens.length; i++) {
    const token = tokens[i];
    const next = tokens[i + 1];
    if (token !== undefined && token.kind === 'name' && token.text === name
      && next !== undefined && next.kind === 'num') {
      return next.value;
    }
  }
  return undefined;
};

/**
 * `/Name` 바로 뒤의 이름 값을 찾는다 (`/Type /Pages` → `'Pages'`).
 *
 * 평면 토큰 스캔만 수행하므로 중첩 사전 깊이를 추적하지 않는다. 중첩 사전에
 * 같은 키 이름이 등장할 수 있는 입력에서는 `parseTokensToObject`와 `getDictEntry`를
 * 사용해야 한다.
 *
 * @param tokens - 토큰화된 사전
 * @param name - 찾을 이름(슬래시 제외)
 * @returns 이름 값, 없으면 undefined
 * @throws This function does not throw.
 */
export const findNameAfterName = (tokens: PdfToken[], name: string): string | undefined => {
  for (let i = 0; i + 1 < tokens.length; i++) {
    const token = tokens[i];
    const next = tokens[i + 1];
    if (token !== undefined && token.kind === 'name' && token.text === name
      && next !== undefined && next.kind === 'name') {
      return next.text;
    }
  }
  return undefined;
};

/**
 * `/Name [ ref ref … ]` 배열의 참조 목록을 찾는다 (페이지 트리 `/Kids`용).
 *
 * 평면 토큰 스캔만 수행하므로 중첩 사전 깊이를 추적하지 않는다. 중첩 사전에
 * 같은 키 이름이 등장할 수 있는 입력에서는 `parseTokensToObject`와 `getDictEntry`를
 * 사용해야 한다.
 *
 * @param tokens - 토큰화된 사전
 * @param name - 찾을 이름(슬래시 제외)
 * @returns 참조 목록, 이름이 없으면 undefined
 * @throws 배열이 닫히지 않았거나 비참조 항목을 포함하면 Error
 */
export const findRefArrayAfterName = (
  tokens: PdfToken[],
  name: string,
): Array<{ target: number; gen: number }> | undefined => {
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (token === undefined || token.kind !== 'name' || token.text !== name) continue;
    const open = tokens[i + 1];
    if (open === undefined || open.kind !== 'punct' || open.text !== '[') return undefined;
    const refs: Array<{ target: number; gen: number }> = [];
    for (let j = i + 2; j < tokens.length; j++) {
      const entry = tokens[j];
      if (entry === undefined) break;
      if (entry.kind === 'punct' && entry.text === ']') return refs;
      if (entry.kind === 'ref') {
        refs.push({ target: entry.target, gen: entry.gen });
        continue;
      }
      throw new Error(`findRefArrayAfterName: /${name} array contains a non-reference entry`);
    }
    throw new Error(`findRefArrayAfterName: unterminated /${name} array`);
  }
  return undefined;
};
