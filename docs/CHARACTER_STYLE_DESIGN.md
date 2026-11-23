# 문단 블록(`\n`) 스타일 · 문단 여백/내어쓰기 · 문자 스타일(Character Style) 통합 설계

> **상태**: 통합 설계 완료 (적합성 검증·보완 완료) · 구현 승인 대기
> **범위 확정**:
> 1. **문자 스타일(Character Style)** — 인라인 런(`TextInlineData`) 단위 명명 스타일(`characterStyleName`) 및 레지스트리 `type: 'paragraph' | 'character'` 분리
> 2. **문단(`\n` 블록) 단위 스타일 분리** — 하나의 `TextFrameData`(및 스레드 `StoryData`) 내에서 `\n`으로 구분된 각 문단 블록별 명명 문단 스타일(`styleName`) 및 로컬 오버라이드(`paragraphStyle`, `textStyle`) 독립 적용
> 3. **`ParagraphStyle` DTP 확장** — 문단 앞/뒤 간격(`spaceBefore`, `spaceAfter`), 좌/우 들여쓰기(`leftIndent`, `rightIndent`), 첫 줄 들여쓰기/내어쓰기(`firstLineIndent`, 음수=내어쓰기)
>
> **선행 문서**: `packages/layout-element/docs/NAMED_STYLE.md`(기존 프레임 단위 계약) · `docs/DTP_INDESIGN_GAP_ANALYSIS.md` §3.2 · **본 문서가 구현의 단일 소스(Single Source of Truth)다.** 그린필드 에이전트는 본 문서의 파일 경로·타입 서명·알고리즘·불변식을 그대로 따라 즉시 구현에 착수할 수 있다.

---

## 0. 요약 (TL;DR)

Adobe InDesign의 **문단 스타일(Paragraph Style, `\n` 블록 단위)**과 **문자 스타일(Character Style, 인라인 런 단위)** 2계층 명명 스타일 체계 및 **문단 여백·들여쓰기/내어쓰기 기하**를 `layout-element` · `layout-editor` · `cts(db/dto/api/layout)` 전 스택에 구현한다.

1. **레지스트리 (`DocumentData.styles`)**:
   - 기존 `NamedStyleDefinition` 배열을 단일 소스로 유지하되 `type?: 'paragraph' | 'character'` 구분자를 추가한다 (`undefined` === `'paragraph'` → 기존 문서 byte-identical).
   - 동명 문단 스타일과 문자 스타일이 공존할 수 있도록(InDesign 패리티) 정규화(`normalizeNamedStyles`)와 해석(`resolveNamedStyle`)의 키를 **`(type ?? 'paragraph', name)` 복합 키**로 격리한다.
2. **데이터 모델**:
   - **런 (`TextInlineData`)**: `characterStyleName?: string` 추가 (omit-when-undefined).
   - **문단 블록 (`TextFrameData.paragraphs` / `StoryData.paragraphs`)**: `\n`으로 구분된 블록 인덱스(`0..B-1`)에 평행한 희소 정규화 배열 `ParagraphBlockStyle[]` (`{ styleName?, paragraphStyle?, textStyle? }`) 추가. 블록별 지정이 하나도 없으면 `paragraphs` 키 자체를 생략(omit-when-empty)하고, 단일 블록 프레임(`totalBlocks === 1`, `\n` 없음)은 기존 `TextFrameData.styleName`/`paragraphStyle`/`textStyle`에 직접 기록해 기존 문서·테스트와 100% 호환한다.
   - **문단 기하 (`ParagraphStyle`)**: `spaceBefore?: number`, `spaceAfter?: number`, `leftIndent?: number`, `rightIndent?: number`, `firstLineIndent?: number` (모두 mm 단위, omit-when-undefined) 추가. `firstLineIndent`가 정의되면 기존 비율 `indent`보다 우선하며 음수(내어쓰기, hanging indent)를 허용한다.
3. **7층 유효 스타일 해석 계층**:
   - **문단 속성 (`ParagraphStyle`, 블록 `b`)**: `① 문서/페이지 상속(inheritStyle)` → `② 프레임 styleName` → `③ 프레임 paragraphStyle` → `④ 블록 paragraphs[b].styleName` → `⑤ 블록 paragraphs[b].paragraphStyle`. (단, `verticalAlign`은 프레임 박스 전체의 수직 정렬이므로 3층까지만 소비.)
   - **글자 속성 (`TextStyle`, 블록 `b` 내 런 `r`)**: `① 문서/페이지 상속(inheritStyle)` → `② 프레임 styleName.textStyle` → `③ 프레임 textStyle` → `④ 블록 paragraphs[b].styleName.textStyle` → `⑤ 블록 paragraphs[b].textStyle` *(여기까지가 블록 `b`의 유효 기저 글자 스타일)* → `⑥ 런 r.characterStyleName.textStyle` → `⑦ 런 r.textInlineStyle`.
4. **편집 상태별 적용 타깃 라우팅 (핵심 UX 계약)**:
   - **텍스트 편집 포커스 + 커서만 있음 (선택 없음)**:
     - 문단 스타일(`applyStyleName`) · 문단 속성(`paragraphPatch`) · 기본 글자 속성(`textPatch`, 리본/팝오버 변경): **커서가 위치한 `\n` 문단 블록 1개(`blockIdx`)에만** 적용.
     - 단축키(`Ctrl+B/I/U`, 크기/자간 증감): 기존대로 이후 타이핑될 `pendingNextStyle`에 적용.
     - 문자 스타일(`applyCharacterStyleName`): no-op (`false` 반환, v1은 선택 영역 전용).
   - **텍스트 편집 포커스 + 선택 영역 있음 (`start < end`)**:
     - 문단 스타일(`applyStyleName`) · 문단 속성(`paragraphPatch`): **선택 영역이 걸친 모든 `\n` 문단 블록(`startBlock..endBlock`)**에 적용.
     - 글자 속성(`textPatch`) · 문자 스타일(`applyCharacterStyleName`): **선택된 글자 범위 `[start, end)`의 인라인 런**에만 적용.
   - **레이아웃 선택 모드 (텍스트 편집 포커스 없음, 프레임 선택)**:
     - 문단 스타일 · 문단 속성 · 글자 속성 모두 **선택된 텍스트 프레임 전체**(`TextFrameData` 레벨 + 내부 블록 오버라이드 정리/캐스케이드)에 일괄 적용.

---

## 1. 배경 및 현재 코드베이스 사실 (Investigation Baseline)

| 영역 | 현재 코드 상태 | 파일:라인 |
|---|---|---|
| 명명 스타일 정의 | `NamedStyleDefinition = { name, sort?, basedOn?, textStyle?, paragraphStyle? }` — 문단/문자 구분 없음 | `packages/layout-element/src/types/style/named-style.type.ts:23-47` |
| 레지스트리 정규화/해석 | `normalizeNamedStyles`와 `resolveNamedStyle`이 `name` 단독 키로 중복 제거·인덱싱 | `src/types/layout/document.type.ts:234-253`, `src/engine/style-resolver.ts:61-109` |
| 문단 스타일 타입 | `ParagraphStyle = { lineGap?, indent?, lineGapMode?, verticalAlign?, textAlign?, hangingPunctuation?, wordWrap? }` — 여백(`spaceBefore/After`) 및 mm 들여쓰기/내어쓰기 없음 | `src/types/style/paragraph-style.type.ts:63-173` |
| 프레임 스타일 참조 | `TextFrameData` 전체에 `styleName?: string`, `paragraphStyle?: ParagraphStyle`, `textStyle?: TextStyle` 각 1개뿐 — `\n` 블록별 스타일 저장 구조 없음 | `src/types/layout/text-frame.type.ts:42-105` |
| 스레드 스토리 | `StoryData = { id?, content?, textFrameIds? }` — 블록별 문단 스타일 배열 없음 | `src/types/layout/thread.type.ts:30-43` |
| 런 데이터 | `TextInlineData = { content, textInlineStyle? }` — `characterStyleName` 없음 | `src/types/layout/text/text-inline.type.ts:20-26` |
| 엔진 블록 파싱 | `_parseContents()`가 `_textContent`를 `\n` 기준으로 쪼개 `_contents: TextInlineData[][]`(`[blockIdx][runIdx]`)를 생성. 이미 1차 인덱스가 `\n` 문단 블록 인덱스다 | `src/engine/text-frame-engine.ts:1554-1610` |
| 엔진 줄 배치 | `_layoutColumnsPass`가 `idxBlock` 루프 안에서 `_createLineWithParts`로 줄을 생성하고, `indentMm = isFirstOfBlock ? fontSize * this.indent : 0`만 적용 | `src/engine/text-frame-engine.ts:1448-1533, 2812-3365` |
| 줄 데이터 (`TextLineData`) | `{ firstOfBlock?, firstOfText?, endOfBlock?, endOfText?, clampTruncated?, parts, maxFontSize?, lineHeight? }` — 소속 `blockIndex` 및 `spaceBefore`/`spaceAfter` 없음 | `src/types/layout/text/text-line.type.ts:156-205` |
| 줄 Y 좌표 소비처 (9곳) | `_getCumulativeLineTop`(:2621), `_computeAlignOffsetMm`(:4076), `getCharRect`(:4155), `getCompositionMarkerRects`(:4314), `_getOffsetFromPointStrict`(:4563), `_getOffsetFromPointNearest`(:4751), `getSelectionRects`(:5213), `_cursorLineWalk`(:5907), `paragraph-print.ts`(:81,:218), `paragraph-canvas.ts`(:281) — 모두 `cumulativeTopMm += lineH` 패턴 공유 | 각 파일 해당 라인 |
| DOM `styles` 전파 | `FrameEngine._buildTextFrameEngine`(:2220)과 `LayoutTextFrameElement._layoutStructure`(`src/components/layout/text-frame.element.ts:204,251,295`)가 `foldNamedStyle`만 호출하고 `TextFrameEngineData`에는 `styles`를 넘기지 않음 | 해당 파일 |
| RunMap 헬퍼 (12곳) | `RunEntry = { start, end, style }`. `plainToInline`(:41), `inlineToPlain`(:89), `runMapFromContent`(:127), `applyStyleToRange`(:180), `adjustStyleInRange`(:252), `mergeAdjacentSameStyle`(:301), `normalizeRunMap`(:352), `stripRunFields`(:437), `removeStyleFieldInRange`(:478), `spliceTextIntoRuns`(:612), `sliceItem`(:702), `mergeInlineItems`(:762)가 `content`/`textInlineStyle`만 재조립 | `src/edit/run-map.ts` |
| 편집 스타일 주입 | `TextEditController._applyTextStyle`(:3626)와 `EditManager.applyStyleName`(:1171)이 포커스 중 커서만 있을 때도 프레임 전체(`this._textFrame.paragraphStyle`/`textStyle`/`styleName`)를 덮어씀 | `src/edit/text-edit-controller.ts:3626-3797`, `src/edit/edit-manager.ts:1171-1202` |
| DB / DTO 프리셋 | `TextStylePresetInfo`에 타입 구분 컬럼 없음 (`@@unique([mediaUid, name])`, `@@unique([mediaUid, sort])`). `updateTextStylePresetSchema`에 `name`이 없어 어드민 이름 수정 PATCH가 silent no-op | `packages/cts/db/prisma/schema.prisma:793-808`, `packages/cts/dto/src/text-style-preset/text-style-preset.schema.ts:19-104` |

---

## 2. 핵심 설계 불변식 (Contracts)

| ID | 불변식 |
|---|---|
| **CS-1 / PB-1 (7층 우선순위)** | 문단은 `상속 → 프레임 styleName → 프레임 paragraphStyle → 블록 styleName → 블록 paragraphStyle`, 글자는 `상속 → 프레임 styleName.textStyle → 프레임 textStyle → 블록 styleName.textStyle → 블록 textStyle → 런 characterStyleName.textStyle → 런 textInlineStyle` 순서로 필드 단위 병합한다. |
| **CS-2 / PB-2 (참조 무손상)** | `styleName`(프레임·블록)과 `characterStyleName`(런)은 이름 참조만 저장한다. 값을 로컬 스타일에 복사(flatten)하지 않으며 `extractData` 왕복 시 참조가 보존된다. |
| **CS-3 (문자 스타일 제약)** | `type === 'character'` 정의의 `paragraphStyle`은 런에 적용 불가 — 엔진은 무시하고 DTO/API는 거부한다. |
| **CS-4 / PB-4 (Byte-Identity)** | 새 필드(`characterStyleName`, `paragraphs`, `spaceBefore`, `spaceAfter`, `leftIndent`, `rightIndent`, `firstLineIndent`, `styles[].type`)를 사용하지 않은 기존 문서는 파싱·해시·렌더·`printPostData`·`extractData` 직렬화가 **단 1바이트도 변하지 않는다** (`snapshot-layout.mjs` byte-identical). |
| **CS-5 / PB-5 (캐시 신선도)** | 런 `characterStyleName` 변경, 블록 `paragraphs` 변경, 또는 레지스트리 `styles` 정의 변경(`updateStyleResources`) 시 레이아웃 입력 해시와 파생 캐시(`_parsedContentsCache`, `_PARSED_CONTENTS_BY_REF`, `_TEXT_DIGEST_BY_REF`, `_layoutCache`)가 즉시 무효화/재계산된다. |
| **CS-6 / PB-6 (Dangling 폴백)** | 레지스트리에 없는 `styleName` / `characterStyleName`(또는 타입이 맞지 않는 이름)은 해당 명명 스타일 레이어만 건너뛰고 하위 기저 + 로컬 오버라이드로 폴백한다. UI 콤보는 원 이름을 `⚠ (찾을 수 없음)`으로 표시하고 임의 치환하지 않는다. |
| **CS-7 (런 병합·언랩 금지)** | 직접 `textInlineStyle`이 같아도 `characterStyleName`이 다른 인접 런은 병합하지 않는다. `characterStyleName`이 있는 런은 해석 결과가 블록 기본과 같아도 `normalizeRunMap`이 언랩하지 않는다. |
| **PB-7 (블록 편집 연속성)** | 텍스트 편집 중 `Enter`(`\n` 삽입)로 분할된 새 문단 블록은 분할 전 블록의 `ParagraphBlockStyle`을 복제 계승한다. `Backspace`/`Delete`/선택 치환으로 `\n`이 삭제되어 두 블록이 합쳐지면 **앞 블록(`startBlock`)**의 `ParagraphBlockStyle`을 유지한다. |
| **CS-8 / PB-8 (스레딩 보존)** | 스레드 체인(`StoryData`)에서 `content`(런 `characterStyleName` 포함)와 `paragraphs`(블록별 스타일 배열)는 story 전체 공간 단일 소스로 전 프레임에 feed-forward되며, 프레임 경계를 넘어 흐르는 블록·런도 손실 없이 동일하게 해석·인쇄된다. |
| **PB-9 (단일 블록 프레임 정규화)** | `\n`이 없는 단일 블록 프레임(`totalBlocks === 1`)에서 아직 `paragraphs`가 없을 때의 문단 스타일/속성 적용은 `TextFrameData` 루트(`styleName`/`paragraphStyle`/`textStyle`)에 기록해 불필요한 `paragraphs: [{...}]` 래핑을 만들지 않는다. `\n`이 존재(`totalBlocks >= 2`)할 때 포커스 편집은 대상 블록 `paragraphs[b]`만 갱신한다. |

---

## 3. 데이터 모델 상세

### 3.1 `NamedStyleDefinition` — 타입 구분자 및 복합 키 (`packages/layout-element/src/types/style/named-style.type.ts`)

```ts
export type NamedStyleType = 'paragraph' | 'character';

export type NamedStyleDefinition = {
  /** 스타일 이름 — 동일 타입(paragraph / character) 내 유일 참조 토큰 */
  name: string;
  /** 스타일 종류. omit-when-undefined === 'paragraph' (기존 문서 byte-identity, CS-4) */
  type?: NamedStyleType;
  /** 표시 순서 (해석 무관) */
  sort?: number;
  /** 기반 스타일 이름 (동일 type 내에서만 체인 해석) */
  basedOn?: string;
  /** 글자 속성 (부분 정의) */
  textStyle?: Partial<TextStyle>;
  /** 문단 속성 (부분 정의 — type === 'character'에서는 무시/금지, CS-3) */
  paragraphStyle?: Partial<ParagraphStyle>;
};
```

- **정규화 (`src/types/layout/document.type.ts:234-253` `normalizeNamedStyles`)**:
  - `entry.type`이 `undefined`·`'paragraph'`·`'character'` 외의 값이면 `console.warn` 후 `type` 키만 소거한 복사본을 사용한다(`'paragraph'` 취급).
  - 중복 판정 `seen` 집합의 키는 **`${entry.type === 'character' ? 'character' : 'paragraph'}\0${name}`**으로 구성한다. 같은 타입 내 동명만 첫 등장 유지 후 폐기하고, **문단 스타일 `'강조'`와 문자 스타일 `'강조'`의 공존을 허용**한다.

### 3.2 `ParagraphStyle` 확장 (`packages/layout-element/src/types/style/paragraph-style.type.ts`)

```ts
export type ParagraphStyle = {
  lineGap?: number;
  indent?: number; // 레거시 첫 줄 들여쓰기 비율 (0.0 ~ 1.0, fontSize 배율)
  lineGapMode?: LineGapMode;
  verticalAlign?: VerticalAlign;
  textAlign?: TextAlign;
  hangingPunctuation?: boolean | HangingPunctuationConfig;
  wordWrap?: boolean;

  /**
   * 문단 앞 간격 (mm, ≥ 0). 블록 첫 줄(`firstOfBlock === true`) 위에 추가된다.
   * 단, 컬럼 최상단 첫 줄(`columnLineIndex === 0`)에서는 InDesign 표준에 따라 0으로 생략된다.
   * 기본값: 0 (omit-when-undefined/zero).
   */
  spaceBefore?: number;

  /**
   * 문단 뒤 간격 (mm, ≥ 0). 블록 마지막 줄(`endOfBlock === true && !clampTruncated`) 아래에 추가된다.
   * 기본값: 0 (omit-when-undefined/zero).
   */
  spaceAfter?: number;

  /**
   * 문단 전체 좌측 들여쓰기 (mm, ≥ 0). 블록의 모든 줄 좌측 시작점을 오른쪽으로 이동한다.
   * 기본값: 0 (omit-when-undefined/zero).
   */
  leftIndent?: number;

  /**
   * 문단 전체 우측 들여쓰기 (mm, ≥ 0). 블록의 모든 줄 우측 가용 끝점을 왼쪽으로 이동한다.
   * 기본값: 0 (omit-when-undefined/zero).
   */
  rightIndent?: number;

  /**
   * 문단 첫 줄 들여쓰기/내어쓰기 (mm, 실수 — 양수: 첫 줄 들여쓰기, 음수: 내어쓰기/hanging indent).
   * - 정의되면(`firstLineIndent !== undefined`) 기존 비율 `indent`보다 우선하여
   *   블록 첫 줄의 좌측 인셋을 `Math.max(0, (leftIndent ?? 0) + firstLineIndent)`로 계산한다.
   * - 미정의(`undefined`)이면 기존 비율 공식을 유지해
   *   `Math.max(0, (leftIndent ?? 0) + blockBaseFontSize * (indent ?? 0))`로 계산한다 (PB-4 하위 호환).
   */
  firstLineIndent?: number;
};
```

`packages/layout-element/src/constants/defaults.ts`에 상수를 추가한다:
```ts
export const DEFAULT_SPACE_BEFORE = 0;
export const DEFAULT_SPACE_AFTER = 0;
export const DEFAULT_LEFT_INDENT = 0;
export const DEFAULT_RIGHT_INDENT = 0;

/**
 * 문단 스타일 필드 단일 소스 — 편집 레이어(회귀/주입/캐스케이드)와 엔진이 공유한다.
 * (`TEXT_INLINE_STYLE_FIELDS`의 문단 대응 상수.)
 */
export const PARAGRAPH_STYLE_FIELDS = [
  "lineGap",
  "lineGapMode",
  "indent",
  "firstLineIndent",
  "leftIndent",
  "rightIndent",
  "spaceBefore",
  "spaceAfter",
  "textAlign",
  "verticalAlign",
  "hangingPunctuation",
  "wordWrap",
] as const;

/** 블록 단위로 적용 가능한 문단 필드 (`verticalAlign`은 프레임 전용이므로 제외). */
export const BLOCK_PARAGRAPH_STYLE_FIELDS = [
  "lineGap",
  "lineGapMode",
  "indent",
  "firstLineIndent",
  "leftIndent",
  "rightIndent",
  "spaceBefore",
  "spaceAfter",
  "textAlign",
  "hangingPunctuation",
  "wordWrap",
] as const;
```

### 3.3 `ParagraphBlockStyle` 및 `TextFrameData` · `StoryData` 확장

`packages/layout-element/src/types/layout/text-frame.type.ts` (및 `src/types/layout/thread.type.ts`에서 import):

```ts
/**
 * `\n`으로 구분된 개별 문단 블록(0 기반 blockIdx)의 스타일 데이터.
 *
 * `TextFrameData.paragraphs[blockIdx]` 또는 `StoryData.paragraphs[blockIdx]`에 위치하며,
 * 프레임 기본 스타일(`TextFrameData.styleName`/`paragraphStyle`/`textStyle`) 위에 덮어쓴다.
 * 모든 필드가 비어 있는 엔트리는 `{}`로 표현되고, 배열의 후행 `{}`는 제거되며,
 * 유효 엔트리가 하나도 없으면 `paragraphs` 배열 자체를 생략(undefined)한다 (PB-4).
 */
export type ParagraphBlockStyle = {
  /** 이 문단 블록이 참조하는 명명 문단 스타일 이름 (`type !== 'character'`). omit-when-undefined */
  styleName?: string;
  /** 이 문단 블록의 문단 속성 로컬 오버라이드 (`verticalAlign` 제외). omit-when-empty */
  paragraphStyle?: Partial<ParagraphStyle>;
  /** 이 문단 블록의 기본 글자 속성 로컬 오버라이드. omit-when-empty */
  textStyle?: Partial<TextStyle>;
};
```

- `TextFrameData`에 `paragraphs?: ParagraphBlockStyle[]` 추가 (스레드 후속 프레임 `isThreadtextFrame && contentFrom > 0`에서는 `content`와 동일하게 직렬화 생략).
- `StoryData`에 `paragraphs?: ParagraphBlockStyle[]` 추가 (스레드 체인의 문단 블록 스타일 단일 소스).

### 3.4 `TextInlineData` 확장 (`packages/layout-element/src/types/layout/text/text-inline.type.ts`)

```ts
export type TextInlineData = {
  content: string;
  /** 문자 스타일 이름 참조 (`DocumentData.styles` 내 `type === 'character'`). omit-when-undefined (CS-2) */
  characterStyleName?: string;
  /** 직접 오버라이드 — 문자 스타일 위에 필드 단위로 덮어씀 (CS-1) */
  textInlineStyle?: TextInlineStyle;
};
```

### 3.5 `TextLineData` 확장 (`packages/layout-element/src/types/layout/text/text-line.type.ts`)

```ts
export type TextLineData = {
  firstOfBlock?: boolean;
  firstOfText?: boolean;
  endOfBlock?: boolean;
  endOfText?: boolean;
  clampTruncated?: boolean;
  parts: TextPartData[];
  maxFontSize?: number;
  lineHeight?: number;
  /** 이 줄이 속한 `\n` 문단 블록 인덱스 (0 기반, 엔진 내부 파생값) */
  blockIndex?: number;
  /** 이 줄 위에 적용된 문단 앞 여백 (mm, > 0일 때만 설정 — omit-when-zero) */
  spaceBefore?: number;
  /** 이 줄 아래에 적용된 문단 뒤 여백 (mm, > 0일 때만 설정 — omit-when-zero) */
  spaceAfter?: number;
};
```

### 3.6 DB / DTO / API (`packages/cts/db` · `packages/cts/dto` · `apps/cts/api`)

1. **Prisma (`packages/cts/db/prisma/schema.prisma:793-810`)**:
   ```prisma
   enum TextStyleType {
     PARAGRAPH
     CHARACTER
   }

   model TextStylePresetInfo {
     uid       String        @id @default(uuid())
     mediaUid  String        @map("media_uid")
     styleType TextStyleType @default(PARAGRAPH) @map("style_type")
     name      String        @map("name") @db.VarChar(128)
     data      Json
     isUse     Boolean       @default(false) @map("is_use")
     sort      Int           @default(0)
     createdAt DateTime      @default(now()) @map("created_at")
     updatedAt DateTime      @updatedAt @map("updated_at")

     media MediaInfo @relation(fields: [mediaUid], references: [uid], onDelete: Cascade)

     @@unique([mediaUid, styleType, name])
     @@unique([mediaUid, styleType, sort])
     @@map("text_style_preset_info")
   }
   ```
   - 기존 행은 마이그레이션에서 `@default(PARAGRAPH)`로 채워진다.
   - 마이그레이션 후 `docs/db-schema.md:475-489` 동기화 필수 (`packages/cts/db/AGENTS.md`).

2. **DTO (`packages/cts/dto/src/page-struct/page-struct.schema.ts` & `src/text-style-preset/*`)**:
   - `page-struct.schema.ts:47-61` `paragraphStyleSchema`에 5필드 추가:
     ```ts
     spaceBefore: z.number().min(0).optional(),
     spaceAfter: z.number().min(0).optional(),
     leftIndent: z.number().min(0).optional(),
     rightIndent: z.number().min(0).optional(),
     firstLineIndent: z.number().optional(),
     ```
   - `text-style-preset.schema.ts`:
     - `export const textStyleTypeSchema = z.enum(["PARAGRAPH", "CHARACTER"]);`
     - `export type TextStyleType = z.infer<typeof textStyleTypeSchema>;`
     - **`.default({})` 함정 방어**: 기존 `textStylePresetDataSchema`(:19-22)는 `paragraphStyle: paragraphStyleSchema.optional().default({})`가 있어 문자 스타일 검증에 그대로 쓰면 빈 `paragraphStyle: {}`가 자동 생성된다. 따라서:
       ```ts
       export const characterStylePresetDataSchema = z.object({
         textStyle: textStyleSchema.optional().default({}),
       }).strict(); // paragraphStyle 키 전달 시 명시 거부 (CS-3)

       export const updateTextStylePresetDataSchema = z.object({
         textStyle: textStyleSchema.optional(),
         paragraphStyle: paragraphStyleSchema.optional(),
       }).strict();
       ```
     - `createTextStylePresetSchema`: `styleType: textStyleTypeSchema.default("PARAGRAPH")`를 포함하고, `superRefine`(또는 판별 분기)에서 `styleType === "CHARACTER"`일 때 raw input `data`에 `paragraphStyle !== undefined`이면 Zod issue(`code: "custom"`, path `["data", "paragraphStyle"]`)를 추가해 400 거부하며, 통과 시 `data`에서 `paragraphStyle` 키를 제거한다.
     - `updateTextStylePresetSchema`: `styleType`과 `name`은 생성 후 불변이므로 포함하지 않는다. `data: updateTextStylePresetDataSchema.optional()`을 사용해 클라이언트가 보내지 않은 `paragraphStyle`이 `.default({})`로 생기지 않게 한다.
     - `textStylePresetListQuerySchema`(:72-77): `styleType: textStyleTypeSchema.optional()` 추가.
     - `reorderTextStylePresetSchema`(:98-102): `styleType: textStyleTypeSchema.default("PARAGRAPH")` 추가.
     - `text-style-preset.response.ts`: `TextStylePresetResponse`에 `styleType: TextStyleType` 추가.
   - **선행 결함 수리(0단계)**: `apps/cts/layout/src/components/text-style-preset/text-style-preset-editor.tsx:180`에서 `mode === 'edit'`일 때 이름 `Input`을 `disabled`로 잠그고, `apps/cts/layout/src/routes/admin/text-style-preset/index.tsx:302` PATCH body에서 `name` 전송을 제거하며, `apps/cts/layout/ARCHITECTURE.md:103-106`을 동기화한다.

3. **API (`apps/cts/api/src/modules/admin/text-style-preset/text-style-preset.service.ts`)**:
   - `getAll`: `where`에 `...(query.styleType !== undefined && { styleType: query.styleType })` 추가.
   - `create`: `styleType: dto.styleType` 저장.
   - `update`: `const existing = await this.getByUid(companyUid, uid);`에서 `existing.styleType === "CHARACTER" && dto.data?.paragraphStyle !== undefined`이면 `throw new HttpError(400, "Character style cannot have paragraphStyle", ErrorCode.VALIDATION_ERROR)`. 저장 시 `existing.styleType === "CHARACTER"`이면 `{ textStyle: dto.data.textStyle ?? {} }`, `"PARAGRAPH"`이면 `{ textStyle: dto.data.textStyle ?? {}, paragraphStyle: dto.data.paragraphStyle ?? {} }`로 정규화.
   - `reorder`: `where: { mediaUid: dto.mediaUid, styleType: dto.styleType, uid: { in: dto.uids } }`로 조회해 타 타입 프리셋 혼입 시 404를 반환하고, 1차 음수 이동(`decrement: 1_000_000`) 및 2차 `sort: index` 부여를 해당 `(mediaUid, styleType)` 스코프 내에서만 수행한다.

---

## 4. 해석(Resolution) 파이프라인 (`packages/layout-element/src/engine/style-resolver.ts`)

`style-resolver.ts`는 DOM-free 순수 함수 모듈이다 (`verify-engine-node.mjs` 검증 대상).

### 4.1 `resolveNamedStyle` — 타입 스코프 추가

```ts
export const resolveNamedStyle = (
  styleName: string,
  styles: readonly NamedStyleDefinition[] | undefined,
  targetType: 'paragraph' | 'character' = 'paragraph',
): ResolvedNamedStyle | null => {
  if (!styles || styles.length === 0) return null;

  const index = new Map<string, NamedStyleDefinition>();
  for (const def of styles) {
    const defType = def.type === 'character' ? 'character' : 'paragraph';
    if (defType !== targetType) continue;
    if (!index.has(def.name)) index.set(def.name, def);
  }
  // 이후 root 조회 및 basedOn 체인 순회(MAX_BASED_ON_DEPTH = 32, seen 순환 방어)는 기존과 동일.
  // index에 targetType만 들어 있으므로 basedOn도 자동으로 동일 타입만 참조한다.
};
```

### 4.2 블록 스타일 해석 순수 함수 (신설)

```ts
/**
 * 블록 b의 유효 ParagraphStyle을 산출한다 (1~5층 병합 + lineGap 모드별 기본값 확정).
 *
 * 우선순위:
 *   frameEffectivePs (DEFAULT + inheritStyle + frame.styleName + frame.paragraphStyle)
 *   → block.styleName의 paragraphStyle (resolveNamedStyle(..., 'paragraph'))
 *   → block.paragraphStyle (로컬 오버라이드, 단 verticalAlign은 프레임 값 유지)
 */
export const resolveBlockParagraphStyle = (
  frameEffectivePs: ParagraphStyle,
  block: ParagraphBlockStyle | undefined,
  styles: readonly NamedStyleDefinition[] | undefined,
): ParagraphStyle => {
  if (!block) return frameEffectivePs;
  const named = block.styleName
    ? resolveNamedStyle(block.styleName, styles, 'paragraph')?.paragraphStyle
    : undefined;
  const local = definedFields(block.paragraphStyle);
  if (!named && Object.keys(local).length === 0) return frameEffectivePs;

  // lineGapMode가 블록에서 바뀌고 lineGap은 명시되지 않았을 때 모드별 기본값 재결정
  const rawMerged: ParagraphStyle = {
    ...frameEffectivePs,
    ...definedFields(named),
    ...local,
    verticalAlign: frameEffectivePs.verticalAlign, // verticalAlign은 프레임 레벨 고정
  };
  const modeChanged =
    (local.lineGapMode !== undefined || named?.lineGapMode !== undefined) &&
    local.lineGap === undefined &&
    named?.lineGap === undefined;
  if (modeChanged) {
    delete (rawMerged as Record<string, unknown>).lineGap;
  }
  return { ...rawMerged, lineGap: resolveLineGap(rawMerged) };
};

/**
 * 블록 b가 런들에 부여하는 글자 스타일 오버라이드 패치(4층 + 5층)를 산출한다.
 * 블록에 styleName도 textStyle도 없으면 undefined를 반환한다 (O(1) fast-path).
 */
export const resolveBlockTextStylePatch = (
  block: ParagraphBlockStyle | undefined,
  styles: readonly NamedStyleDefinition[] | undefined,
): Partial<TextStyle> | undefined => {
  if (!block) return undefined;
  const namedTs = block.styleName
    ? resolveNamedStyle(block.styleName, styles, 'paragraph')?.textStyle
    : undefined;
  const localTs = definedFields(block.textStyle);
  const merged = { ...definedFields(namedTs), ...localTs };
  return Object.keys(merged).length > 0 ? merged : undefined;
};

/**
 * 편집 계층용: 블록 b의 기저(base) ParagraphStyle (1~4층: 프레임 effective + 블록 styleName).
 * 블록 로컬 paragraphStyle 오버라이드가 기저와 동일해졌는지(회귀 제거) 판정할 때 사용한다.
 */
export const resolveBlockBaseParagraphStyle = (
  frameEffectivePs: ParagraphStyle,
  blockStyleName: string | undefined,
  styles: readonly NamedStyleDefinition[] | undefined,
): ParagraphStyle =>
  resolveBlockParagraphStyle(
    frameEffectivePs,
    blockStyleName ? { styleName: blockStyleName } : undefined,
    styles,
  );

/**
 * 편집 계층용: 블록 b의 기저(base) TextStyle (1~4층: 프레임 effective + 블록 styleName.textStyle).
 */
export const resolveBlockBaseTextStyle = (
  frameEffectiveTs: TextStyle,
  blockStyleName: string | undefined,
  styles: readonly NamedStyleDefinition[] | undefined,
): TextStyle => {
  if (!blockStyleName) return frameEffectiveTs;
  const namedTs = resolveNamedStyle(blockStyleName, styles, 'paragraph')?.textStyle;
  return namedTs ? { ...frameEffectiveTs, ...definedFields(namedTs) } : frameEffectiveTs;
};
```

### 4.3 런 문자 스타일 해석 순수 함수 (신설)

```ts
/**
 * 블록(4~5층) + 런 문자 스타일(6층) + 런 직접 오버라이드(7층)를 병합해
 * 엔진 파싱 런(`_contents`)에 저장할 유효 인라인 스타일을 산출한다.
 *
 * blockTextPatch와 characterStyleName이 모두 없으면 textInlineStyle 원본 참조를
 * 그대로 반환해 할당과 직렬화 변화를 0으로 유지한다 (CS-4).
 */
export const resolveRunCharacterStyle = (
  characterStyleName: string | undefined,
  textInlineStyle: TextInlineStyle | undefined,
  styles: readonly NamedStyleDefinition[] | undefined,
  blockTextPatch?: Partial<TextStyle> | undefined,
): TextInlineStyle | undefined => {
  const charTextStyle = characterStyleName
    ? resolveNamedStyle(characterStyleName, styles, 'character')?.textStyle
    : undefined;
  if (!blockTextPatch && !charTextStyle) return textInlineStyle;
  const merged: TextInlineStyle = {
    ...(blockTextPatch && definedFields(blockTextPatch)),
    ...(charTextStyle && definedFields(charTextStyle)),
    ...(textInlineStyle && definedFields(textInlineStyle)),
  };
  return Object.keys(merged).length > 0 ? merged : undefined;
};

/**
 * 편집 계층용: 런의 기저(base) TextStyle (1~6층: 블록 유효 TextStyle + 런 characterStyleName.textStyle).
 * 런의 직접 textInlineStyle 필드가 기저와 동일해져 삭제(회귀)할 수 있는지 판정하고,
 * 단축키 상대 증감(adjustStyleInRange)의 현재값 기준점으로 사용한다.
 */
export const resolveRunBaseTextStyle = (
  blockEffectiveTs: TextStyle,
  characterStyleName: string | undefined,
  styles: readonly NamedStyleDefinition[] | undefined,
): TextStyle => {
  if (!characterStyleName) return blockEffectiveTs;
  const charTs = resolveNamedStyle(characterStyleName, styles, 'character')?.textStyle;
  return charTs ? { ...blockEffectiveTs, ...definedFields(charTs) } : blockEffectiveTs;
};
```

### 4.4 `ParagraphBlockStyle[]` 정규화 순수 함수 (`normalizeParagraphBlocks`)

`style-resolver.ts`(또는 `run-map.ts`)에 정의하고 엔진·편집기가 공유한다:

```ts
/**
 * 단일 블록 엔트리에서 빈 paragraphStyle/textStyle 객체를 제거한다.
 */
export const cleanParagraphBlockStyle = (
  block: ParagraphBlockStyle | undefined,
): ParagraphBlockStyle => {
  if (!block) return {};
  const styleName = block.styleName && block.styleName.length > 0 ? block.styleName : undefined;
  const ps = definedFields(block.paragraphStyle);
  const ts = definedFields(block.textStyle);
  return {
    ...(styleName !== undefined && { styleName }),
    ...(Object.keys(ps).length > 0 && { paragraphStyle: ps }),
    ...(Object.keys(ts).length > 0 && { textStyle: ts }),
  };
};

export const isParagraphBlockStyleEmpty = (block: ParagraphBlockStyle | undefined): boolean => {
  if (!block) return true;
  return (
    block.styleName === undefined &&
    (!block.paragraphStyle || Object.keys(definedFields(block.paragraphStyle)).length === 0) &&
    (!block.textStyle || Object.keys(definedFields(block.textStyle)).length === 0)
  );
};

/**
 * 문단 블록 스타일 배열을 정규화한다:
 * 1. 각 엔트리를 cleanParagraphBlockStyle로 정리.
 * 2. 후행 빈 엔트리(`{}`)를 모두 pop.
 * 3. 남은 배열이 비어 있으면 `undefined`를 반환 (omit-when-empty, PB-4).
 */
export const normalizeParagraphBlocks = (
  paragraphs: readonly ParagraphBlockStyle[] | undefined,
): ParagraphBlockStyle[] | undefined => {
  if (!paragraphs || paragraphs.length === 0) return undefined;
  const cleaned = paragraphs.map((b) => cleanParagraphBlockStyle(b));
  while (cleaned.length > 0 && isParagraphBlockStyleEmpty(cleaned[cleaned.length - 1])) {
    cleaned.pop();
  }
  return cleaned.length > 0 ? cleaned : undefined;
};
```

---

## 5. 엔진 변경 상세 (`packages/layout-element/src/engine`)

### 5.1 `TextFrameEngineData` 및 전파 경로

`src/engine/text-frame-engine.ts:120-153`:

```ts
export interface TextFrameEngineData {
  // ... 기존 필드 유지
  /**\n 블록별 문단 스타일·오버라이드 배열 (Story 또는 TextFrame 소유). omit-when-empty */
  paragraphs?: ParagraphBlockStyle[];
  /** 문서 명명 스타일 레지스트리 (DocumentData.styles). 블록·런 스타일 해석용 */
  styles?: NamedStyles;
}
```

**전파 경로 (빠짐없이 반영 필수)**:
1. `FrameEngine._buildTextFrameEngine` (`src/engine/frame-engine.ts:2198-2291`):
   - `structureUnchanged`(:2234-2241)에 `oldData.styles === this._namedStyles && oldData.paragraphs === paraData.paragraphs` 추가.
   - 재사용(`pe.data = {...}` :2246)과 신규(`engineData` :2272) 모두에:
     - `...(paraData.paragraphs !== undefined ? { paragraphs: paraData.paragraphs } : (pe?.paragraphs !== undefined ? { paragraphs: pe.paragraphs } : {}))`
     - `...(this._namedStyles !== undefined && { styles: this._namedStyles })`
2. `FrameEngine._syncTextFrameForSpan` (`src/engine/frame-engine.ts:1840-1863`):
   - `pe.data = { ...pe.data, ...(this._namedStyles !== undefined && { styles: this._namedStyles }), ... }`
3. **DOM `LayoutTextFrameElement._layoutStructure` (`src/components/layout/text-frame.element.ts:216-314`)**:
   - `LayoutTextFrameElement`에 `private _paragraphs: ParagraphBlockStyle[] | undefined` 필드 및 `get paragraphs()` / `set paragraphs(v)` 추가 (`textStyle` setter와 동일하게 dirty + `markStructureChangedAndRender()`, `_rawData()`에서 `...(this._paragraphs !== undefined && { paragraphs: this._paragraphs })` 포함, 스레드 후속 프레임은 제외).
   - `_layoutStructure`에서 `const pageStyles = pageEl?.engine?.docDefaults?.styles;`, `const newParagraphs = this._model?.paragraphs ?? this._paragraphs;`를 계산하고, 신규 생성(:251)과 재주입(:295) `engineData` 양쪽에 `...(newParagraphs !== undefined && { paragraphs: newParagraphs })`, `...(pageStyles !== undefined && { styles: pageStyles })`를 추가.
   - `structureUnchanged`(:280-289)에 `oldData.styles === pageStyles && oldParagraphsForCompare === newParagraphs` 비교 추가.
4. `StoryEngine` (`src/engine/thread-engine.ts:408-459`):
   - `const storyParagraphs = thread.paragraphs ?? head.paragraphs;`
   - step-1 루프(:425-433)에서 각 `engine`에 `if (engine.paragraphs !== storyParagraphs) engine.paragraphs = storyParagraphs;` 주입 (`refreshStoryReference`도 선택적 `paragraphs` 인자를 받아 dirty 없이 `_paragraphs`를 갱신).
   - `_lastInputByThread` 시그니처에 `storyParagraphs` 참조를 포함해 블록 스타일 변경 시 체인 재배치가 스킵되지 않게 한다.
   - `DocumentEngine._writebackThreadStory` (`src/engine/document-engine.ts`)에서 `story.content = ...`와 함께 `const normP = normalizeParagraphBlocks(sourceEngine.paragraphs); if (normP) story.paragraphs = normP; else delete story.paragraphs;`를 기록한다.
5. `TextFrameEngine._dataInputEquivalent` (`src/engine/text-frame-engine.ts:5360-5376`):
   - `next.styles === prev.styles && next.paragraphs === prev.paragraphs` 비교 추가.

### 5.2 `_parseContents()` — 블록(4~5층) + 런(6~7층) 글자 스타일 단일 패스 해석

`src/engine/text-frame-engine.ts:1554-1610`:

- 캐시 키 확장:
  - `_parsedContentsCache`: `{ textContent, styles, paragraphs, contents }` 4원소 비교.
  - `_PARSED_CONTENTS_BY_REF` (`src/engine/paragraph-hash.ts:36`): `WeakMap<object, { styles: NamedStyles | undefined; paragraphs: readonly ParagraphBlockStyle[] | undefined; contents: TextInlineData[][] }>`. 조회 시 `entry.styles === this._namedStyles && entry.paragraphs === this._paragraphs`일 때만 히트.
- 파싱 루프:
  ```ts
  const styles = this._namedStyles;
  const paragraphs = this._paragraphs;
  let blockIdx = 0;
  let blockTextPatch = resolveBlockTextStylePatch(paragraphs?.[0], styles);

  for (const c of rawContents) {
    const characterStyleName = typeof c === "string" ? undefined : c.characterStyleName;
    const rawStyle = typeof c === "string" ? undefined : c.textInlineStyle;
    const content = typeof c === "string" ? c : c.content;
    let style = resolveRunCharacterStyle(characterStyleName, rawStyle, styles, blockTextPatch);

    for (const ch of content) {
      lastCh = ch;
      if (ch === "\n") {
        this._contents.push(curLine);
        curLine = [];
        curRun = null;
        blockIdx = this._contents.length;
        blockTextPatch = resolveBlockTextStylePatch(paragraphs?.[blockIdx], styles);
        style = resolveRunCharacterStyle(characterStyleName, rawStyle, styles, blockTextPatch);
        continue;
      }
      const prev = curLine[curLine.length - 1];
      if (curRun !== null && prev === curRun && inlineStyleEqual(prev.textInlineStyle, style)) {
        prev.content += ch;
      } else {
        curRun = { content: ch, textInlineStyle: style };
        curLine.push(curRun);
      }
    }
  }
  ```
  - **핵심 효과**: 런이 `\n`을 가로지르더라도 개행 직후 새 `blockIdx`의 `blockTextPatch`로 `style`이 즉시 재계산된다. 파싱된 `_contents[blockIdx]`의 모든 런은 블록 글자 스타일(4~5층) + 런 문자 스타일(6층) + 런 직접 오버라이드(7층)가 완전히 합성된 `textInlineStyle`을 가지므로, 이후 폭 측정·줄바꿈·장식·Canvas·DOM·PDF(`printPostData`) 49개 소비처가 추가 분기 없이 100% 정확한 글자 스타일을 사용한다.

### 5.3 블록별 유효 `ParagraphStyle` 캐시 및 기하 계산 (`_layoutColumnsPass` · `_createLineWithParts`)

1. **블록별 유효 문단 스타일 조회 (`_getBlockParagraphStyle(blockIdx?: number): ParagraphStyle`)**:
   - `this._paragraphs`가 `undefined`이거나 `blockIdx === undefined`이면 `this.effectiveParagraphStyle`(프레임 레벨)을 O(1)로 즉시 반환한다 (레거시 오버헤드 0).
   - `this._paragraphs`가 있으면 레이아웃 패스 동안 메모이제이션 배열 `_blockEffectivePsCache: (ParagraphStyle | undefined)[]`에서 `resolveBlockParagraphStyle(this.effectiveParagraphStyle, this._paragraphs[blockIdx], this._namedStyles)` 결과를 캐시·반환한다 (`data`/`paragraphs`/`paragraphStyle`/`inheritStyle` 변경 시 무효화).
   - 블록 기저 글자 크기 `_getBlockBaseFontSize(blockIdx?: number): number`:
     `resolveBlockTextStylePatch(this._paragraphs?.[blockIdx ?? 0], this._namedStyles)?.fontSize ?? this.effectiveTextStyle.fontSize!`.

2. **가변 줄 높이 활성화 게이트 (`_hasVariableLineMetrics(): boolean`)**:
   - `_layoutColumnsPass`(:2753)의 `hasInlineFontSizeOverride`를 확장해 다음 중 하나라도 참이면 per-line 누적 높이 경로(`_confirmLineHeight`)를 활성화한다:
     - 기존 `hasInlineFontSizeOverride` (런/블록 `fontSize !== baseFontSizeMm`이고 `effLineGapMode !== 'fixed'`)
     - 프레임 `effectiveParagraphStyle`의 `(spaceBefore ?? 0) > 0 || (spaceAfter ?? 0) > 0`
     - `this._paragraphs !== undefined && this._paragraphs.length > 0` (블록별 `lineGap`/`lineGapMode`/`spaceBefore`/`spaceAfter`가 존재할 수 있음)
   - 레거시 문서는 세 조건이 모두 `false`이므로 기존 균일 경로(`columnContent.length * this._lineHeight`)를 그대로 탄다 (PB-4).

3. **`_createLineWithParts` (`text-frame-engine.ts:1448-1533`) 확장**:
   - 인자에 `blockIndex: number = 0` 및 `isFirstLineInColumn: boolean`(`columnContent.length === 0`)을 전달한다.
   - `const effPs = this._getBlockParagraphStyle(blockIndex);`
   - **`spaceBefore` 산출**:
     - `const spaceBeforeMm = (isFirstOfBlock && !isFirstLineInColumn) ? Math.max(0, effPs.spaceBefore ?? 0) : 0;`
     - *(InDesign 규칙: 컬럼의 최상단 첫 줄 `columnContent.length === 0`에서는 `spaceBefore`를 적용하지 않는다. 단, `cover` 라인만 위에 있는 경우는 아직 가시 텍스트 줄이 없으므로 첫 가시 줄에서는 생략하거나 `columnContent.every(l => l.parts.length === 0)`일 때 생략한다.)*
   - **줄 높이 및 오버플로 판정**:
     - `const lineGap = effPs.lineGap!;`
     - `const lineGapMode = effPs.lineGapMode ?? DEFAULT_LINE_GAP_MODE;`
     - `const lineHeightMm = computeLineHeightMm(lineGap, lineGapMode, pendingMaxFontSizeMm);`
     - `const lineTopMm = this._data.parentAbsRect.absTop + alignOffsetMm + cumulativeTopMm + spaceBeforeMm;`
     - `const isOverflow = cumulativeTopMm + spaceBeforeMm + lineHeightMm > effectiveColumnHeight + 1e-6;`
   - **좌/우 들여쓰기 및 첫 줄 들여쓰기/내어쓰기 (`leftIndent`, `rightIndent`, `firstLineIndent`, `indent`)**:
     ```ts
     const freeRegions = this._computeFreeRegions(lineWidthMm, textWrapParts);
     const blockFontSize = this._getBlockBaseFontSize(blockIndex);
     const leftIndentMm = Math.max(0, effPs.leftIndent ?? 0);
     const rightIndentMm = Math.max(0, effPs.rightIndent ?? 0);
     const firstLineDeltaMm = isFirstOfBlock
       ? (effPs.firstLineIndent !== undefined
           ? effPs.firstLineIndent
           : blockFontSize * (effPs.indent ?? 0))
       : 0;
     const totalLeftInsetMm = Math.max(0, leftIndentMm + firstLineDeltaMm);

     let adjustedFreeRegions = freeRegions;
     if (leftIndentMm === 0 && rightIndentMm === 0 && (effPs.firstLineIndent === undefined || effPs.firstLineIndent >= 0)) {
       // 레거시 byte-identical 경로: 첫 자유 영역 시작점만 totalLeftInsetMm만큼 이동
       if (totalLeftInsetMm > 0) {
         adjustedFreeRegions = freeRegions.map((r, i) =>
           i === 0 ? { start: r.start + totalLeftInsetMm, end: r.end } : r,
         );
       }
     } else {
       // DTP leftIndent / rightIndent / 음수 firstLineIndent(내어쓰기) 경로:
       // 라인의 가용 수평 범위를 [totalLeftInsetMm, lineWidthMm - rightIndentMm]으로 클램프
       const minX = totalLeftInsetMm;
       const maxX = Math.max(minX, lineWidthMm - rightIndentMm);
       adjustedFreeRegions = freeRegions.map((r, i) => ({
         start: i === 0 ? Math.max(r.start, minX) : Math.max(r.start, leftIndentMm),
         end: Math.min(r.end, maxX),
       }));
     }
     ```
   - `lineData` 조립 시:
     - `...(this._paragraphs !== undefined && { blockIndex })`
     - `...(spaceBeforeMm > 0 && { spaceBefore: spaceBeforeMm })`

4. **`endOfBlock` 확정 및 `spaceAfter` · `_confirmLineHeight` · `_computePerLineHeights`**:
   - `_layoutColumnsPass`에서 줄에 `endOfBlock = true`가 마킹될 때(`!clampTruncated`), 해당 블록의 `const sa = Math.max(0, this._getBlockParagraphStyle(lineBlockIdx).spaceAfter ?? 0); if (sa > 0) line.spaceAfter = sa;`를 기록한다 (빈 블록 `\n\n`으로 생성된 줄도 `endOfBlock = true`가 되므로 동일 적용).
   - `_confirmLineHeight(columnContent, cumulativeTopMm)` (`:2496-2510`):
     ```ts
     const line = columnContent[columnContent.length - 1];
     if (line && line.lineHeight === undefined) {
       const effPs = this._getBlockParagraphStyle(line.blockIndex);
       const maxFs = this._computeLineMaxFontSize(line);
       const lineGap = effPs.lineGap!;
       const lineGapMode = effPs.lineGapMode ?? DEFAULT_LINE_GAP_MODE;
       line.maxFontSize = maxFs;
       line.lineHeight = computeLineHeightMm(lineGap, lineGapMode, maxFs);
       const sb = line.spaceBefore ?? 0;
       const sa = (line.endOfBlock && !line.clampTruncated) ? (line.spaceAfter ?? 0) : 0;
       if (sa > 0) line.spaceAfter = sa;
       return cumulativeTopMm + sb + line.lineHeight + sa;
     }
     return cumulativeTopMm;
     ```
   - `_computePerLineHeights()` (`:2198-2209`):
     각 `line`마다 `const effPs = this._getBlockParagraphStyle(line.blockIndex);`의 `lineGap`/`lineGapMode`로 `line.lineHeight`를 계산하고, `line.endOfBlock && !line.clampTruncated`일 때 `effPs.spaceAfter > 0`이면 `line.spaceAfter = effPs.spaceAfter`를 확정(아닐 경우 `delete line.spaceAfter`)한다.

5. **줄 Y 좌표 및 오버플로 산식 통일 (9개 소비처 단일 규약)**:
   모든 줄 순회 소비처는 아래의 동일한 3줄 규약을 따른다 (`spaceBefore`/`spaceAfter`가 `undefined`인 기존 문서는 `sb = 0, sa = 0`이므로 연산 결과가 기존과 100% 동일):
   ```ts
   const sb = line.spaceBefore ?? 0;
   const lineH = line.lineHeight ?? defaultLineHeightMm;
   const sa = (line.endOfBlock && !line.clampTruncated) ? (line.spaceAfter ?? 0) : 0;
   const isOverflow = effectiveColumnHeightMm > 0 && (cumulativeTopMm + sb + lineH > effectiveColumnHeightMm + 1e-6);
   const lineTopMm = baseTopMm + alignOffsetMm + cumulativeTopMm + sb;
   // ... 줄 처리 후:
   cumulativeTopMm += sb + lineH + sa;
   ```
   적용 대상 9곳:
   1. `TextFrameEngine._getCumulativeLineTop(columnIndex, lineIndex)` (`:2621-2629`) — `i < lineIndex`까지 `sb_i + lineH_i + sa_i` 누적 후 마지막에 `+(column[lineIndex]?.spaceBefore ?? 0)` 가산! (이 함수가 `genLineStyle`의 `top`을 만든다.)
   2. `TextFrameEngine._computeAlignOffsetMm` (`:4076-4115`) — 가시 줄 판정에 `cumulativeHeightMm + sb + lineH > effectiveColumnHeightMm + 1e-6`, `contentHeightMm` 산출 시 마지막 가시 줄 직전까지는 `sb + lineH + sa` 합산, 마지막 가시 줄은 `(last.spaceBefore ?? 0) + lastLineMaxFs` 가산(마지막 줄의 trailing `lineGap`과 `spaceAfter`는 제외).
   3. `TextFrameEngine.getCharRect` (`:4155-4257`)
   4. `TextFrameEngine.getCompositionMarkerRects` (`:4314-4408`)
   5. `TextFrameEngine._getOffsetFromPointStrict` (`:4563-4585`) & `_getOffsetFromPointNearest` (`:4751-4763`)
   6. `TextFrameEngine.getSelectionRects` (`:5213-5273`)
   7. `TextFrameEngine._cursorLineWalk` (`:5907-5981`)
   8. `buildTextFramePrintPostData` (`src/engine/paragraph-print.ts:81-198, 218-253`)
   9. `buildTextFrameDrawList` (`src/engine/paragraph-canvas.ts:281-319`, `lineEquals`에 `(prev.spaceBefore ?? 0) === (next.spaceBefore ?? 0) && (prev.spaceAfter ?? 0) === (next.spaceAfter ?? 0)` 비교 추가)

6. **후처리 패스 블록별 속성 반영**:
   - `_computeCharOffsets()` (`:1183`): `const textAlign = this._getBlockParagraphStyle(line.blockIndex).textAlign!;`
   - `_applyHangingPunctuation()` (`:859`, `src/engine/paragraph-hanging.ts`): 라인별 `this._getBlockParagraphStyle(line.blockIndex).hangingPunctuation` 및 `wordWrap`을 조회하도록 콜백/리졸버(`getLineParagraphStyle?: (line: TextLineData) => ParagraphStyle`) 전달.
   - `_applyLineBreakRules()` (`:1041`, `:3210`): `const curBlockPs = this._getBlockParagraphStyle(curLine.blockIndex);`에서 `wordWrap`과 `hangingPunctuation` 조회.

### 5.4 조회 인덱스 (`_buildStyleRuns`) 및 범위 공통 스타일 API

`src/engine/text-frame-engine.ts:6197-6344`:

1. **`_styleRuns` 및 `_blockRanges` 구축**:
   - `_blockRanges: readonly { blockIndex: number; start: number; end: number }[] | null` — `plainText`의 `\n` 기준 블록별 평문 오프셋 구간 `[start, end]` (`end`는 해당 블록의 `\n` 위치 또는 `plainText.length`). `textContent`/`data` setter에서 `_styleRuns`와 함께 무효화.
   - `_styleRuns` 각 엔트리:
     ```ts
     {
       start: number;
       end: number;
       blockIndex: number;
       style: TextInlineStyle | undefined;     // 4~7층 해석 완료 값 (getEffectiveStyleAt 소비)
       rawStyle: TextInlineStyle | undefined;  // 7층 런 직접 textInlineStyle만 (getInlineStyleAt 반환)
       characterStyleName: string | undefined; // 6층 참조 이름
     }
     ```
   - `_buildStyleRuns()`에서 아이템 내부에 `\n`이 포함되어 있으면 `\n` 경계에서 엔트리를 분할해 각 엔트리가 단일 `blockIndex`를 갖도록 하고, 해당 `blockIndex`의 `blockTextPatch`를 반영한 `style`을 저장한다.

2. **조회 메서드 (신설 및 확장)**:
   - `getInlineStyleAt(sourceOffset)` (:6236): 기존 계약대로 **`rawStyle`**(7층 직접 오버라이드)만 반환.
   - `getEffectiveStyleAt(sourceOffset)` (:6270): 해당 오프셋 엔트리의 해석된 **`style`**(4~7층)을 `this.effectiveTextStyle`(1~3층) 위에 병합해 1~7층 완전 유효 `TextStyle` 반환.
   - `getBlockIndexAt(sourceOffset: number): number`: `_blockRanges` 이진 탐색으로 `sourceOffset`이 속한 `blockIndex` 반환 (O(log B)).
   - `getBlockIndicesInRange(startOffset: number, endOffset: number): { startBlock: number; endBlock: number }`:
     - `startOffset >= endOffset`이면 `const b = this.getBlockIndexAt(startOffset); return { startBlock: b, endBlock: b };`
     - `startOffset < endOffset`이면 `startBlock = this.getBlockIndexAt(startOffset)`, `endBlock = this.getBlockIndexAt(endOffset - 1)` 반환 (반개구간 `[startOffset, endOffset)`가 실제로 포함한 마지막 글자의 소속 블록).
   - `getEffectiveParagraphStyleAt(sourceOffset: number): ParagraphStyle`:
     `this._getBlockParagraphStyle(this.getBlockIndexAt(sourceOffset))` 반환.
   - `getCommonParagraphStyleInRange(startOffset: number, endOffset: number): Partial<ParagraphStyle>`:
     `getBlockIndicesInRange(startOffset, endOffset)`의 `startBlock..endBlock`을 순회하며 `BLOCK_PARAGRAPH_STYLE_FIELDS` + `'verticalAlign'` 중 모든 블록에서 값이 동일한 필드만 남긴 `Partial<ParagraphStyle>`을 반환한다 (`hangingPunctuation`은 `JSON.stringify` 동등 비교).
   - `getCommonBlockStyleNameInRange(startOffset: number, endOffset: number): { name: string | null; mixed: boolean; hasOverride: boolean }`:
     - `startBlock..endBlock` 각 블록 `b`의 유효 문단 스타일 참조 이름:
       - `this._paragraphs`가 없거나(레거시/단일 블록) 블록 배열 사용 전이면 `this._data.styleName ?? null`, 오버라이드 여부는 `Object.keys(this._paragraphStyle).length > 0 || Object.keys(this._textStyle).length > 0`.
       - `this._paragraphs`가 있으면 `this._paragraphs[b]?.styleName ?? this._data.styleName ?? null`, 오버라이드 여부는 `!isParagraphBlockStyleEmpty({ paragraphStyle: this._paragraphs[b]?.paragraphStyle, textStyle: this._paragraphs[b]?.textStyle })`.
     - 범위 내 블록들의 이름이 모두 같으면 `{ name: first, mixed: false, hasOverride }`, 다르면 `{ name: null, mixed: true, hasOverride: false }`.
   - `getCommonCharacterStyleNameInRange(startOffset: number, endOffset: number): { name: string | null; mixed: boolean; hasOverride: boolean }`:
     - `[startOffset, endOffset)`와 교차하는 `_styleRuns` 엔트리들의 `characterStyleName ?? null` 공통값/혼합 여부 및 교차 엔트리 중 `rawStyle !== undefined && Object.keys(rawStyle).length > 0` 존재 여부(`hasOverride`)를 반환.

### 5.5 캐시 & 해시 (`src/engine/paragraph-hash.ts` · `text-frame-engine.ts`)

1. **`textContentSegs(tc, styles?, paragraphs?)` (`paragraph-hash.ts:51-73`)**:
   - 런에 `characterStyleName`이 있거나 `paragraphs`에 블록 `textStyle`/`styleName`이 있을 때만 해석된 폭 영향 6필드(`fontFamily`, `fontSize`, `fontStyle`, `letterSpacing`, `widthRatio`, `spaceRatio`)를 직렬화한다.
   - `characterStyleName`이 없고 `paragraphs === undefined`인 문서는 기존 `textContentSegs(tc)`와 **1바이트도 다르지 않게** 직렬화한다 (CS-4).
2. **`_TEXT_DIGEST_BY_REF` (`paragraph-hash.ts:22`)**:
   - 값 타입을 `{ styles: NamedStyles | undefined; paragraphs: readonly ParagraphBlockStyle[] | undefined; digest: string }`으로 확장하고, 인스턴스 슬롯에 `_lastDigestStyles`, `_lastDigestParagraphs`를 추가해 참조 일치 시에만 O(1) 재사용한다.
3. **`_computeLayoutInputHash` (`text-frame-engine.ts:3467`) 및 `computePrefixHashKey` (`paragraph-hash.ts:85`)**:
   - 프레임 레벨 `effectiveParagraphStyle`의 신규 기하 필드 4종(`spaceBefore`, `spaceAfter`, `leftIndent`, `rightIndent`, `firstLineIndent`)은 **값이 `0`/`undefined`가 아닐 때만** 조건부 키(`sb:`, `sa:`, `li:`, `ri:`, `fli:`)로 push한다 → 기존 문서는 해시 문자열이 1바이트도 바뀌지 않는다!
   - `this._paragraphs !== undefined && this._paragraphs.length > 0`일 때만 블록 스타일 해시 세그먼트 `pb:${blockIdx}:${effBlockPs.lineGap},${effBlockPs.lineGapMode ?? ''},${effBlockPs.textAlign},${effBlockPs.indent ?? 0},${effBlockPs.firstLineIndent ?? ''},${effBlockPs.leftIndent ?? 0},${effBlockPs.rightIndent ?? 0},${effBlockPs.spaceBefore ?? 0},${effBlockPs.spaceAfter ?? 0},${JSON.stringify(effBlockPs.hangingPunctuation ?? false)},${effBlockPs.wordWrap ?? false}`를 추가한다.
4. **`_layoutCache` R-T2 게이트 (`text-frame-engine.ts:374-396, 1649-1653`)**:
   - `_layoutCache`에 `stylesRef?: NamedStyles`, `paragraphsRef?: ParagraphBlockStyle[]`를 추가해 `styles` 또는 `paragraphs` 참조가 바뀌었을 때(비-메트릭 `color`·`fontWeight`·장식 변경 포함) `_refreshInlineStylesOnly()` 재매핑이 생략되지 않도록 보장한다.

---

## 6. 편집 계층 상세 (`packages/layout-element/src/edit`)

### 6.1 `RunMap` 12곳 `characterStyleName` 보존 (`src/edit/run-map.ts`)

`RunEntry`에 `characterStyleName?: string`을 추가하고 다음 12개 함수를 전수 갱신한다:

| 함수 | 라인 | 변경 내용 |
|---|---|---|
| `plainToInline` | :41 | `entry.style === undefined && entry.characterStyleName === undefined`일 때만 문자열 방출. 하나라도 있으면 `{ content, ...(entry.characterStyleName !== undefined && { characterStyleName: entry.characterStyleName }), ...(entry.style !== undefined && { textInlineStyle: entry.style }) }` 방출 (`textInlineStyle: undefined` 키 방출 금지) |
| `inlineToPlain` / `runMapFromContent` | :89 / :127 | `itemStyle(item)` 외에 `itemCharacterStyleName(item)` 읽기. 인접 병합은 `characterStyleName` 동일할 때만 |
| `applyStyleToRange` | :180 | 좌/중앙/우 분할 조각(:197,:205,:212)에 `characterStyleName: entry.characterStyleName` 보존 |
| `adjustStyleInRange` | :252 | 분할 조각(:271,:281,:288)에 `characterStyleName` 보존 + `getBaseStyleForEntry?: (entry: RunEntry) => TextStyle` 콜백(미지정 시 `paragraphTextStyle`)으로 문자 스타일·블록 스타일 기저값 위에서 상대 증감 |
| `mergeAdjacentSameStyle` | :301 | 병합 조건: `prev.end === entry.start && inlineStyleEqual(prev.style, entry.style) && prev.characterStyleName === entry.characterStyleName` |
| `normalizeRunMap` | :352 | `normalizeRunMap(runMap, paragraphTextStyle, getRunBaseStyle?)`: ① `entry.characterStyleName === undefined && style && inlineStyleMatchesTextFrame(style, baseStyle)`일 때만 `style = undefined` 언랩(이름이 있으면 언랩 금지, CS-7) ② 인접 병합 시 `prev.characterStyleName === entry.characterStyleName` 필수 |
| `stripRunFields` | :437 | 병합 조건에 `prev.characterStyleName === entry.characterStyleName` 추가 + `characterStyleName` 보존 |
| `removeStyleFieldInRange` | :478 | 분할·병합 전 구간(:497,:508,:511,:515,:522,:525)에 `characterStyleName` 보존 및 병합 조건 추가 |
| `spliceTextIntoRuns` | :612 | ① 좌/우 `sliceItem` 경유 보존 ② 일반 타이핑(`insertStyle === undefined`) 시 `itemCharacterStyleAtStart`/`itemCharacterStyleAtBoundary`/`boundaryRunCharacterStyle`로 직전/걸친 런의 `characterStyleName`을 이어받음 ③ `_pendingNextStyle` 활성(`insertStyle !== undefined`) 시에도 커서 소속 런의 `characterStyleName`은 보존하고 `textInlineStyle`만 `insertStyle`로 설정 |
| `sliceItem` | :702 | `{ content: item.content.slice(from, to), ...(item.characterStyleName !== undefined && { characterStyleName: item.characterStyleName }), ...(item.textInlineStyle !== undefined && { textInlineStyle: item.textInlineStyle }) }` |
| `mergeInlineItems` | :762 | ① 셸 환원(:770): `typeof raw !== "string" && raw.textInlineStyle === undefined && raw.characterStyleName === undefined ? raw.content : raw` ② 병합(:778): `typeof prev !== "string" && typeof item !== "string" && inlineStyleEqual(prev.textInlineStyle, item.textInlineStyle) && prev.characterStyleName === item.characterStyleName` ③ push(:784): 조건부 스프레드로 두 필드 보존 |
| `sliceInlineContent` | `paragraph-print.ts:384` | `typeof item === 'string' \|\| (item.textInlineStyle === undefined && item.characterStyleName === undefined)`일 때만 문자열, 아니면 조건부 스프레드로 `characterStyleName` + `textInlineStyle` 보존 |

신설 함수:
- `applyCharacterStyleNameToRange(runMap: RunMap, start: number, end: number, name: string | null): RunMap`:
  `[start, end)` 교차 구간을 분할해 `characterStyleName: name ?? undefined`를 설정(`null`이면 키 소거)하고 `mergeAdjacentSameStyle`로 정리한다. 기존 `entry.style`(직접 오버라이드)은 유지한다.

### 6.2 문단 블록 맵 헬퍼 (`src/edit/run-map.ts`에 추가)

1. **`getBlockRangesFromPlain(plainText: string): { blockIndex: number; start: number; end: number }[]`**:
   `\n`으로 구분된 각 블록의 평문 오프셋 구간 `[start, end]`(`end`는 `\n` 인덱스 또는 `plainText.length`) 배열을 반환한다.
2. **`getBlockIndexAtPlainOffset(plainText: string, offset: number): number`**:
   커서 오프셋이 속한 `blockIndex`를 반환한다.
3. **`getBlockRangeForOffsets(plainText: string, startOffset: number, endOffset: number): { startBlock: number; endBlock: number }`**:
   - `startOffset >= endOffset`(커서): `b = getBlockIndexAtPlainOffset(plainText, startOffset)` → `{ startBlock: b, endBlock: b }`.
   - `startOffset < endOffset`(선택): `startBlock = getBlockIndexAtPlainOffset(plainText, startOffset)`, `endBlock = getBlockIndexAtPlainOffset(plainText, endOffset - 1)`.
4. **`spliceParagraphBlocks(paragraphs: readonly ParagraphBlockStyle[] | undefined, plainBefore: string, at: number, deleteCount: number, insertText?: string): ParagraphBlockStyle[] | undefined`**:
   - `!paragraphs || paragraphs.length === 0`이면 `undefined` 반환 (O(1)).
   - `plainBefore`에서 `startBlock = getBlockIndexAtPlainOffset(plainBefore, at)`, `endBlock = getBlockIndexAtPlainOffset(plainBefore, at + deleteCount)`.
   - `deletedBlocks = endBlock - startBlock`, `insertedNewlines = (insertText ? insertText.split('\n').length - 1 : 0)`.
   - `deletedBlocks === 0 && insertedNewlines === 0`이면 `paragraphs as ParagraphBlockStyle[]` 그대로 반환.
   - 총 블록 수 `totalBefore = plainBefore.split('\n').length` 길이로 배열을 복사(부족분 `{}` 패딩)한 뒤:
     - `startBlock + 1`부터 `deletedBlocks`개를 제거(`splice(startBlock + 1, deletedBlocks)`) — 합쳐진 블록은 `startBlock`의 스타일을 유지(PB-7).
     - `insertedNewlines > 0`이면 `startBlock` 직후에 `{ ...cleanParagraphBlockStyle(arr[startBlock]) }` 복사본을 `insertedNewlines`개 삽입(PB-7).
     - `normalizeParagraphBlocks(arr)` 반환.

**호출 지점 (`TextEditController`)**:
`model.textContent`에 `insertTextIntoInline` / `deleteTextFromInline`을 수행하는 모든 편집 경로(`Backspace` :1154, `Delete` :1169, `Enter` :1186, `Tab` :1213, `_deleteSelection` :1305, `_onPaste` :1340, `_onInput` :1957/:2006/:2025, `_replaceSelection` :2063, `_onCompositionStart` :2099, `_onCompositionUpdate` :2148, `_onCompositionEnd` :2258)에서, 변이 직전 `const plainBefore = model.plainText;`로 `model.paragraphs = spliceParagraphBlocks(model.paragraphs, plainBefore, spliceAt, deleteLen, insertedText);`를 함께 호출한다 (`_onCompositionCancel`을 위해 `_compositionBeforeParagraphs`도 `_compositionBeforeContent`와 함께 스냅샷·복원).

### 6.3 편집 상태별 스타일 적용 라우팅 (`EditManager` · `TextEditController`)

#### 6.3.1 `EditManager.applyStyleName(name: string | null): boolean` (`src/edit/edit-manager.ts:1171`)
- **분기 1 — 포커스된 컨트롤러 있음 (`this._focusedController !== null`)**:
  - `this._focusedController._applyParagraphStyleName(name)`에 위임한다:
    1. `const plain = model.plainText; const totalBlocks = plain.split('\n').length;`
    2. **단일 블록 프레임 fast-path (PB-9)**: `totalBlocks === 1 && (!model.paragraphs || model.paragraphs.length === 0)`이면 기존과 동일하게 `frame.styleName = name ?? undefined`를 설정하고 `this._manager._dispatchFramePropertyChange({ frame, property: 'styleName', oldValue, newValue: name ?? undefined })` + `this._emitStyleChange()`를 발화한다 (`verify-named-style-browser.mjs` S2/S7 100% 호환).
    3. **다중 블록(`totalBlocks >= 2` 또는 `model.paragraphs` 존재)**:
       - 대상 블록 범위 `{ startBlock, endBlock }` 산출(선택 있으면 선택이 걸친 블록들, 커서만 있으면 커서 소속 블록 1개).
       - 만약 프레임 루트 `frame.styleName`이 설정되어 있었다면 먼저 `0..totalBlocks-1` 전 블록의 기본 `styleName`으로 내려보내고(`paragraphs[i].styleName ??= frame.styleName`) `frame.styleName = undefined`로 비운다 (일부 블록만 `[스타일없음]`으로 해제할 때 프레임 루트 스타일이 되살아나는 것을 방지).
       - `b = startBlock .. endBlock`에 대해 `paragraphs[b] = { ...paragraphs[b], styleName: name ?? undefined }` 설정 후 `model.paragraphs = normalizeParagraphBlocks(paragraphs)`.
       - `this._textFrame.paragraphs = model.paragraphs; this._textFrame.flushRender(); this._emitStyleChange(); this._manager._notifyTextChange(this);`
- **분기 2 — 레이아웃 선택 모드 (`this._focusedController === null`)**:
  - 선택된 각 `target`(`LayoutTextFrameElement`)에 대해:
    - `target.styleName = name ?? undefined;`
    - 만약 `target.paragraphs`가 있으면 모든 블록에서 `styleName`을 제거(`normalizeParagraphBlocks`)해 프레임 전체에 새 문단 스타일이 일괄 적용되게 한다.
    - `_dispatchFramePropertyChange` 발화.

#### 6.3.2 `EditManager.applyCharacterStyleName(name: string | null): boolean` (신설, `src/edit/edit-manager.ts`)
- 포커스된 컨트롤러가 있고 non-collapsed selection(`start < end`)이 있을 때만 `this._focusedController._applyCharacterStyleName(name)`을 실행해 `true`를 반환한다. 그 외(커서만 있음 / 레이아웃 선택)는 `false` 반환 (no-op).
- `TextEditController._applyCharacterStyleName(name: string | null): boolean`:
  1. `const sel = this._cursorModel.selection; if (!sel) return false;`
  2. `const { start, end } = sel.normalized(); if (start.textOffset >= end.textOffset) return false;`
  3. `this._runMap = applyCharacterStyleNameToRange(this._runMap, start.textOffset, end.textOffset, name);`
  4. `model.textContent = plainToInline(this._getPlainText(), this._runMap);`
  5. `this._textFrame.flushRender(); this._emitStyleChange(); this._manager._notifyTextChange(this); return true;`

#### 6.3.3 `EditManager.applyTextStyle(textPatch, paragraphPatch)` & `TextEditController._applyTextStyle` (`src/edit/text-edit-controller.ts:3626`)
- **분기 1 — 포커스 + 선택 영역 있음 (`hasSelection === true`)**:
  - **글자 속성(`textPatch`)**: 선택 범위 `[start.textOffset, end.textOffset)`의 인라인 런(`this._runMap`)에만 `applyStyleToRange`로 적용한다 (기존과 동일). 단, 주입 후 기본값과 동일해진 필드 정리 루프(:3756-3764)는 `model.effectiveTextStyle` 대신 **해당 런의 1~6층 기저 스타일**(`resolveRunBaseTextStyle(blockEffectiveTs, entry.characterStyleName, model.data.styles)`)과 비교한다.
  - **문단 속성(`paragraphPatch`)**:
    - `verticalAlign`이 포함되어 있으면 프레임 레벨(`this._textFrame.paragraphStyle.verticalAlign`)에 적용한다.
    - 나머지 `BLOCK_PARAGRAPH_STYLE_FIELDS`는:
      - `totalBlocks === 1 && !model.paragraphs?.length`이면 프레임 레벨(`this._textFrame.paragraphStyle`)에 적용(PB-9).
      - `totalBlocks >= 2 || model.paragraphs?.length`이면 선택 영역이 걸친 **`startBlock..endBlock` 블록들의 `paragraphs[b].paragraphStyle`에만** 적용한다! (회귀 비교 기준은 각 블록의 1~4층 기저 `resolveBlockBaseParagraphStyle(frameEffectivePs, paragraphs[b]?.styleName, styles)`).
      - 스레드 교차 선택 시에도 `model.paragraphs`가 story 전체 배열이므로 `startBlock..endBlock` 갱신만으로 교차 프레임의 대상 블록들에 정확히 반영된다 (`_applyThreadParagraphStyleToSiblings`는 `verticalAlign` 또는 단일 블록 프레임일 때만 타 프레임에 전파).
- **분기 2 — 포커스 + 커서만 있음 (`hasSelection === false`)**:
  - `const plain = model.plainText; const totalBlocks = plain.split('\n').length;`
  - **`totalBlocks === 1 && !model.paragraphs?.length` (단일 블록 프레임, PB-9)**:
    - 기존 캐스케이드 경로 그대로 `this._textFrame.textStyle` / `this._textFrame.paragraphStyle`을 갱신하고 전체 런에 캐스케이드한다 (단, 런 필드 정리 기준은 `resolveRunBaseTextStyle` 사용).
  - **`totalBlocks >= 2 || model.paragraphs?.length` (다중 블록 프레임 — 커서 소속 블록 `blockIdx` 단독 적용!)**:
    - 커서가 위치한 블록 `blockIdx = model.getBlockIndexAt(this._cursorModel.offset)`과 그 블록의 평문 오프셋 범위 `[blockStart, blockEnd)`를 구한다.
    - `paragraphPatch`(`verticalAlign` 제외): `paragraphs[blockIdx].paragraphStyle`에만 병합/회귀 정리한다.
    - `textPatch`: `paragraphs[blockIdx].textStyle`에 병합/회귀 정리하고, **해당 블록의 오프셋 범위 `[blockStart, blockEnd)`와 교차하는 `_runMap` 엔트리들에만** 명시 필드를 캐스케이드·정규화한다 (다른 `\n` 블록의 텍스트와 런은 절대 건드리지 않는다!).
- **분기 3 — 레이아웃 선택 모드 (포커스 없음, `EditManager._applyTextFrameLevelStyle` :1339)**:
  - 선택된 각 `TextFrame`의 `textFrame.textStyle` / `textFrame.paragraphStyle`을 갱신하고, 만약 `model.paragraphs`가 존재하면 모든 블록 `b`에서 이번에 명시 주입/회귀된 `paragraphPatch`/`textPatch` 필드의 블록 오버라이드를 제거하여 프레임 전체에 일괄 반영한다.

### 6.4 `CurrentStyle` 확장 (`src/edit/text-edit-controller.ts:43-48, 330-370`)

```ts
export type CurrentStyle = {
  /** 커서 또는 선택 영역의 유효 글자 스타일 (공통 필드만) */
  textStyle: TextStyle;
  /** 커서 또는 선택 영역이 걸친 문단 블록들의 유효 문단 스타일 (공통 필드만) */
  paragraphStyle: Partial<ParagraphStyle>;
  /** 커서/선택 문단 블록들의 명명 문단 스타일 이름 (모두 없으면 null, 상이하면 null + mixed:true) */
  paragraphStyleName?: string | null;
  paragraphStyleNameMixed?: boolean;
  paragraphStyleNameOverride?: boolean;
  /** 커서/선택 런들의 명명 문자 스타일 이름 (모두 없으면 null, 상이하면 null + mixed:true) */
  characterStyleName?: string | null;
  characterStyleNameMixed?: boolean;
  characterStyleNameOverride?: boolean;
};
```

- `TextEditController.currentStyle` (:330):
  - **selection 있음 (`start < end`)**:
    - `textStyle`: `engine.getCommonStyleInRange(start, end)`
    - `paragraphStyle`: `engine.getCommonParagraphStyleInRange(start, end)`
    - `pInfo = engine.getCommonBlockStyleNameInRange(start, end)` → `paragraphStyleName: pInfo.name`, `paragraphStyleNameMixed: pInfo.mixed`, `paragraphStyleNameOverride: pInfo.hasOverride`
    - `cInfo = engine.getCommonCharacterStyleNameInRange(start, end)` → `characterStyleName: cInfo.name`, `characterStyleNameMixed: cInfo.mixed`, `characterStyleNameOverride: cInfo.hasOverride`
  - **커서만 있음 (`offset`)**:
    - `lookupOffset = offset > 0 && engine.plainText[offset - 1] !== '\n' ? offset - 1 : offset` (단, 블록 판정은 `engine.getBlockIndexAt(offset)` 사용 — 새 줄 첫머리 `offset`에서 직전 `\n` 너머 이전 블록을 읽지 않도록 주의!)
    - `textStyle`: `offset > 0 && engine.plainText[offset - 1] !== '\n' ? engine.getEffectiveStyleAt(offset - 1) : engine.getEffectiveStyleAt(offset)`
    - `paragraphStyle`: `engine.getEffectiveParagraphStyleAt(offset)`
    - `pInfo = engine.getCommonBlockStyleNameInRange(offset, offset)`
    - `cInfo = offset > 0 && engine.plainText[offset - 1] !== '\n' ? engine.getCommonCharacterStyleNameInRange(offset - 1, offset) : { name: null, mixed: false, hasOverride: false }`

---

## 7. 편집기 UI 변경 (`packages/layout-editor` · `apps/cts/layout`)

### 7.1 리본 "스타일" · "문단" 그룹 (`packages/layout-editor/src/components/ribbon/text-style-ribbon-group.tsx`)

1. **리본 "스타일" 그룹 (`RibbonGroup label="스타일"`) — 문단 스타일 콤보 + 문자 스타일 콤보**:
   - `layout-editor.tsx:1011-1020`에서 `pageData.styles`를 `type`별로 분리:
     - `paragraphStyleOptions`: `(pageData.styles ?? []).filter(s => s.type !== 'character')` (`sort` → `name` 정렬)
     - `characterStyleOptions`: `(pageData.styles ?? []).filter(s => s.type === 'character')` (`sort` → `name` 정렬)
   - `TextStyleRibbonGroup`에 문자 스타일 props 추가:
     - `characterStyleOptions: { value: string; label: string }[]`
     - `characterStyleName: string | null | undefined`
     - `characterStyleNameMixed: boolean`
     - `characterStyleNameOverride: boolean`
     - `characterStyleDisabled: boolean` (`!hasTextSelection` — 포커스된 문단에서 non-collapsed selection이 있을 때만 `false`)
     - `onCharacterStyleNameChange: (name: string | null) => void`
   - 두 콤보 모두 동일한 4상태(`disabled` / `[스타일없음]` / `이름` 또는 `이름+` / 혼합 공백) + dangling `⚠ (찾을 수 없음)` 표시 로직을 사용한다.

2. **리본 "문단" 그룹 (`RibbonGroup label="문단"`) — 여백·들여쓰기 입력 필드 추가**:
   - `ParagraphTypingState`(lines 90–93)와 `extractParagraphTypingState`(lines 126–135)에 5개 필드 추가:
     - `spaceBefore?: number`, `spaceAfter?: number`, `leftIndent?: number`, `rightIndent?: number`, `firstLineIndent?: number`
   - `RibbonGroup label="문단"`(lines 794–855)에 5개의 `RibbonUnitInput`을 추가한다 (리본은 `mm` 단위 입력, 내부 저장값 `mm` 그대로 전달):
     - `문단 앞 간격` (`spaceBefore`, `min: 0`, `step: 0.5`)
     - `문단 뒤 간격` (`spaceAfter`, `min: 0`, `step: 0.5`)
     - `좌측 들여쓰기` (`leftIndent`, `min: 0`, `step: 0.5`)
     - `우측 들여쓰기` (`rightIndent`, `min: 0`, `step: 0.5`)
     - `첫 줄 들여쓰기` (`firstLineIndent`, 음수 내어쓰기 허용 `min: -100`, `step: 0.5`)
   - 모든 입력은 기존 문단 속성 변경 핸들러(`onParagraphStyleChange`)를 통해 포커스된 커서/선택 문단 블록(포커스 모드) 또는 선택된 프레임 전체(레이아웃 모드)에 전달된다.

### 7.2 선택 스타일 훅 및 다중 프레임 집계 (`use-editor-selection-style.ts` · `layout-editor-utils.ts`)

- **포커스 모드 (`manager.focusedController !== null`)**:
  - `currentStyle`에서 `selectionTextStyle`, `selectionParagraphStyle`, `selectionStyleName`(`currentStyle.paragraphStyleName`), `selectionStyleNameMixed`, `selectionStyleNameOverride`, `selectionCharacterStyleName`, `selectionCharacterStyleNameMixed`, `selectionCharacterStyleNameOverride`, `hasTextSelection`(`manager.selection !== null && !manager.selection.isCollapsed`)을 동기화한다.
  - **구독 이벤트**: `styleChange` · `textChange` · **`cursorMove`**(키보드 `Shift+Arrow` 선택 확장/해제 및 블록 간 커서 이동 시 `styleChange`가 dedupe되어도 반드시 갱신!) · `selectionStart` · `selectionEnd` · `focusChange` · `framePropertyChange`.
- **레이아웃 선택 모드 (`manager.focusedController === null`)**:
  - `selectionStyleName`은 기존 `recomputeSelectionStyleName(textFrames)`로 프레임 레벨 `styleName`을 집계(단, 다중 블록 프레임 내부의 `paragraphs`에 서로 다른 `styleName`이 혼재하면 `mixed: true`로 판정).
  - `selectionCharacterStyleName`은 `undefined`, `hasTextSelection`은 `false`(문자 콤보 비활성).
  - `recomputeSelectionParagraphStyle` (`packages/layout-editor/src/components/util/layout-editor-utils.ts:700-725`): 다중 선택된 텍스트 프레임 간 충돌 필드를 제거할 때 `spaceBefore`, `spaceAfter`, `leftIndent`, `rightIndent`, `firstLineIndent` 5개 필드를 비교 대상에 포함한다.

### 7.3 공유 다이얼로그 · 호스트 앱 다이얼로그 · 어드민 프리셋 UI

1. **공유 `TextStylePanel` (`packages/layout-editor/src/components/text-style/text-style-panel.tsx`)**:
   - `TextStyleDialog`, `PageSettingDialog`, `PageAddForm`, 호스트 `PageStructDialog`가 공통으로 사용하는 제어 컴포넌트이므로, 문단 탭(또는 섹션)에 `spaceBefore`, `spaceAfter`, `leftIndent`, `rightIndent`, `firstLineIndent` 5개 숫자 입력(`mm` 단위, `firstLineIndent`는 음수 허용)을 추가한다.
   - `paragraphStyle` prop 수신 및 `onParagraphStyleChange` 콜백으로 변경분(`Partial<ParagraphStyle>`)을 상위로 전달한다.

2. **`TextStyleDialog` (`packages/layout-editor/src/components/dialog/text-style-dialog.tsx`)**:
   - `handleConfirm`(lines 208–215)이 호출하는 `collectTextFrameDelta`에 `spaceBefore`, `spaceAfter`, `leftIndent`, `rightIndent`, `firstLineIndent`를 추가하여 사용자가 수정한 필드만 `onParagraphStyleChange(paragraphPatch)`로 반영되도록 한다(미수정 필드 덮어쓰기 방지).
   - `PageSettingDialog` / `PageAddForm`은 `TextStylePanel`을 그대로 래핑하므로 패널 확장만으로 자동 반영되며, 기본 페이지 문단 스타일 스키마에 5개 선택 필드를 허용한다.

3. **호스트 앱 판형 설정 다이얼로그 (`apps/cts/layout/src/components/page-struct/page-struct-dialog.tsx`)**:
   - 로컬 Zod `paragraphStyle` 스키마(:89)에 `spaceBefore`, `spaceAfter`, `leftIndent`, `rightIndent`, `firstLineIndent` optional number 필드를 추가한다.
   - 개별 `useState`(:165-185), 프리셋/기존값 로드·리셋(:244-325), `onSubmit` 페이로드(:370-375), `previewParagraphStyle`(:448-463), `<TextStylePanel paragraphStyle={...} onParagraphStyleChange={...} />` 바인딩(:756-812)에 5개 필드를 모두 연결한다.

4. **어드민 프리셋 항목 (`apps/cts/layout/src/components/text-style-preset/text-style-preset-entries.tsx`)**:
   - `STYLE_ENTRY_DEFINITIONS`의 `'text-frame'`(문단) 그룹에 `spaceBefore`(문단 앞 간격), `spaceAfter`(문단 뒤 간격), `leftIndent`(좌측 들여쓰기), `rightIndent`(우측 들여쓰기), `firstLineIndent`(첫 줄 들여쓰기/내어쓰기, 음수 허용 `min: -100`) 항목을 추가한다.
   - `text-style-preset-item-dialog.tsx`: 프리셋의 `styleType === 'CHARACTER'`일 때 구분(`StyleEntryGroup`)에서 `'text-frame'`을 숨기고 `'text'`(글자 14필드)만 추가·편집할 수 있게 제한한다.
   - `text-style-preset-editor.tsx`: 생성(`mode === 'create'`) 시 `styleType`(`문단 스타일` / `문자 스타일`) 선택 Select를 제공하고, 수정(`mode === 'edit'`) 시에는 `styleType`과 `name`을 모두 `disabled`로 고정한다.

5. **호스트 로더 (`apps/cts/layout/src/lib/layout-loader.ts:186-197` & `src/routes/editor/{-$uid}.tsx:131,208`)**:
   - `loadStylePresets`가 `styleType: p.styleType === 'CHARACTER' ? 'character' : 'paragraph'`로 변환해 반환.
   - `injectHostStyleResources`(:131)와 `reloadStyleResources`(:208) 두 곳 모두 `NamedStyleDefinition` 조립 시 `...(p.styleType === 'character' && { type: 'character' as const })`를 포함(기본 `'paragraph'`는 omit하여 기존 문서 스냅샷과 byte-identical 유지)하고, `p.styleType === 'character'`일 때 `paragraphStyle`을 생략한다.

---

## 8. 검증 계획 (Verification Gates)

### 8.1 엔진 검증 (`packages/layout-element/scripts/verify-named-style.mjs` 확장)

기존 33항목 유지 + 다음 신규 섹션 추가(목표 +35항목):
1. **레지스트리 타입 격리**: 동명 문단 스타일 `'강조'`와 문자 스타일 `'강조'` 공존 시 `normalizeNamedStyles`가 둘 다 보존하고, `foldNamedStyle`은 문단 `'강조'`만, `resolveRunCharacterStyle`은 문자 `'강조'`만 해석하며 `basedOn`도 타입을 넘지 않음.
2. **런 문자 스타일 (CS-1~CS-8)**:
   - 7층 우선순위(문단/블록 `textStyle` < 문자 스타일 `textStyle` < 런 직접 `textInlineStyle`).
   - 문자 스타일 `fontSize: 6` 적용 시 줄바꿈·라인 높이·`printPostData`·`drawList` 반영.
   - `updateStyleResources`로 문자 스타일 정의 변경(`fontSize: 6→8`, `color: red→blue`) 시 캐시 무효화 및 즉시 재래핑/재페인트(CS-5).
   - `RunMap` 12개 헬퍼 전수 검증: `characterStyleName`만 있는 런이 `mergeInlineItems`에서 문자열로 강등되지 않음, 타이핑 연속성, 이름 상이 인접 런 미병합(CS-7), 문자 스타일 `fontWeight: 700` 위 직접 `400` 오버라이드가 `normalizeRunMap`/`_applyTextStyle`에서 삭제되지 않음.
3. **문단 블록(`\n`) 단위 스타일 (PB-1~PB-9)**:
   - 한 프레임 내 3개 블록(`"제목\n본문 첫줄...\n인용구"`)에 각각 `paragraphs: [{ styleName: '제목' }, { styleName: '본문' }, { styleName: '인용', paragraphStyle: { textAlign: 'right' } }]` 주입 시 블록별 `fontSize`·`lineGap`·`textAlign`·`wordWrap`·`hangingPunctuation` 독립 동작 확인.
   - `spliceParagraphBlocks`: 블록 중간 `Enter` 입력 시 블록 스타일 복제, `\n` 삭제 병합 시 앞 블록 스타일 유지.
   - 스레딩(`StoryEngine`): `StoryData.paragraphs`가 체인 프레임들로 feed-forward되어 2번째 프레임으로 넘어간 블록이 원래 블록 스타일을 그대로 유지.
4. **`ParagraphStyle` 신규 기하 5종**:
   - `spaceBefore`: 컬럼 첫 줄(index 0)에서는 0으로 생략되고, 2번째 이후 블록 첫 줄에서만 `lineTopMm`을 정확히 밀어내며 `getCharRect`·`getOffsetFromPoint`·`printPostData`·`drawList` Y 좌표가 100% 일치.
   - `spaceAfter`: 블록 마지막 줄(`endOfBlock && !clampTruncated`) 뒤에만 여백이 추가되고, 블록 내부 줄바꿈 줄 사이에는 추가되지 않음. 컬럼 마지막 줄이 `spaceAfter` 때문에 거짓 오버플로되지 않음.
   - `leftIndent` / `rightIndent` / `firstLineIndent`: 양수 `firstLineIndent`(첫 줄 들여쓰기)와 음수 `firstLineIndent`(예: `leftIndent: 8, firstLineIndent: -4` → 첫 줄 4mm, 둘째 줄부터 8mm 내어쓰기)에서 파트 `left`/`width` 실측 확인.
5. **Byte-Identity (CS-4 / PB-4)**:
   - 신규 필드를 쓰지 않은 기존 문서에서 `snapshot-layout.mjs` 출력 및 `extractData` JSON이 구현 전과 100% byte-identical.

### 8.2 브라우저 E2E 검증 (`packages/layout-element/scripts/verify-named-style-browser.mjs` 확장)

기존 17항목 유지 + 다음 시나리오 추가:
- 다중 블록 텍스트(`"첫문단\n둘째문단\n셋째문단"`)에서 2번째 블록에 커서를 두고 `applyStyleName('소제목')` 및 `applyTextStyle({ fontSize: 6 }, { textAlign: 'center', spaceBefore: 3, spaceAfter: 2 })` 호출 시 **2번째 블록만** 변경되고 1·3번째 블록은 불변.
- 일부 텍스트 선택 후 `applyCharacterStyleName('강조')` 적용 → 런 참조만 기록(값 flatten 없음) → `[스타일없음]` 소거 → undo/redo byte-identical 복원.
- 키보드 `Shift+ArrowRight`로 선택 영역 생성 시 `cursorMove`를 통해 문자 스타일 콤보 활성 상태 및 4상태 표시가 즉시 갱신.
- `updateStyleResources` 호출 시 DOM `LayoutTextFrameElement._layoutStructure`를 거쳐 블록 문단 스타일과 런 문자 스타일 변경이 포커스·커서를 유지한 채 화면에 즉시 반영.

### 8.3 실행 게이트 명령

```bash
# packages/layout-element 디렉터리에서 실행
npx tsx scripts/snapshot-layout.mjs > /tmp/snapshot-before.json
npx tsx scripts/verify-named-style.mjs
npx tsx scripts/verify-named-style-browser.mjs
npx tsx scripts/verify-engine-node.mjs
npx tsx scripts/verify-threading.mjs
npx tsx scripts/verify-threading-browser.mjs
npx tsx scripts/verify-inline-metrics.mjs
npx tsx scripts/verify-style-revert.mjs
npx tsx scripts/snapshot-layout.mjs > /tmp/snapshot-after.json
diff -u /tmp/snapshot-before.json /tmp/snapshot-after.json

# 각 패키지 타입체크 및 테스트
pnpm --filter layout-element tsc --noEmit
pnpm --filter @publix/layout-editor tsc --noEmit
pnpm --filter @publix/layout-editor vitest run
pnpm --filter @publix/cts-dto tsc --noEmit
pnpm --filter @publix/cts-api tsc --noEmit
pnpm --filter @publix/cts-layout tsc --noEmit
```

---

## 9. 구현 순서 (의존성 정렬 단계)

| 단계 | 대상 패키지 | 구현 내용 | 검증 게이트 |
|---|---|---|---|
| **Step 0** | `apps/cts/layout` | 어드민 프리셋 수정 모드 이름 Input `disabled` + PATCH body `name` 제거 + `ARCHITECTURE.md` 갱신 (3.6) | `pnpm --filter @publix/cts-layout tsc --noEmit` |
| **Step 1** | `packages/cts/db` · `packages/cts/dto` · `apps/cts/api` | Prisma `TextStyleType` + unique 마이그레이션 + `docs/db-schema.md` 동기화 / `paragraphStyleSchema` 5필드 추가 / `text-style-preset.schema.ts` 판별 분기 / API service `styleType` 필터·update 검증·reorder 스코프 격리 (3.6) | 마이그레이션 + `cts-dto`/`cts-api` `tsc --noEmit` |
| **Step 2** | `packages/layout-element` (타입·엔진) | `NamedStyleDefinition.type` · `ParagraphStyle` 5필드 · `ParagraphBlockStyle` · `TextInlineData.characterStyleName` · `TextLineData` 확장 (3.1~3.5) / `style-resolver.ts` 해석·정규화 함수 (4.1~4.4) / `TextFrameEngine`·`FrameEngine`·`StoryEngine`·`paragraph-hash.ts`·`paragraph-print.ts`·`paragraph-canvas.ts`·`text-frame.element.ts` 반영 (5.1~5.5) | `snapshot-layout.mjs` byte-identical + `verify-engine-node.mjs` + `verify-named-style.mjs` |
| **Step 3** | `packages/layout-element` (편집) | `run-map.ts` 12개 헬퍼 + `applyCharacterStyleNameToRange` + 블록 맵 헬퍼 `spliceParagraphBlocks` (6.1~6.2) / `EditManager` & `TextEditController` 상태별 블록·런 라우팅 + `CurrentStyle` 확장 (6.3~6.4) | `verify-named-style-browser.mjs` + `verify-style-revert.mjs` + `verify-threading-browser.mjs` |
| **Step 4** | `packages/layout-editor` | 리본 문단/문자 스타일 2콤보 분할 및 4상태 배선 + `use-editor-selection-style.ts`(`cursorMove` 포함) + `handleCharacterStyleNameChange` (7.1~7.2) | `layout-editor` `tsc --noEmit` + `vitest run` |
| **Step 5** | `apps/cts/layout` | `layout-loader.ts` 및 `editor/{-$uid}.tsx` `styleType` 매핑 / 어드민 프리셋 타입 탭·필터·문단 여백/들여쓰기 5항목 추가·문자 스타일 문단 항목 숨김 (7.3) | `cts-layout` `tsc --noEmit` |
| **Step 6** | 문서 동기화 | §10의 문서 목록 전수 갱신 | 최종 리뷰 |

---

## 10. 파일별 변경 매핑 요약 (구현 체크리스트)

| 파일 | 핵심 변경 사항 |
|---|---|
| `packages/layout-element/src/constants/defaults.ts` | `DEFAULT_SPACE_BEFORE/AFTER/LEFT_INDENT/RIGHT_INDENT`, `PARAGRAPH_STYLE_FIELDS`, `BLOCK_PARAGRAPH_STYLE_FIELDS` |
| `packages/layout-element/src/types/style/named-style.type.ts` | `NamedStyleType`, `NamedStyleDefinition.type?: 'paragraph' \| 'character'` |
| `packages/layout-element/src/types/style/paragraph-style.type.ts` | `spaceBefore`, `spaceAfter`, `leftIndent`, `rightIndent`, `firstLineIndent` |
| `packages/layout-element/src/types/layout/text/text-inline.type.ts` | `TextInlineData.characterStyleName?: string` |
| `packages/layout-element/src/types/layout/text-frame.type.ts` | `ParagraphBlockStyle`, `TextFrameData.paragraphs?: ParagraphBlockStyle[]` |
| `packages/layout-element/src/types/layout/thread.type.ts` | `StoryData.paragraphs?: ParagraphBlockStyle[]` |
| `packages/layout-element/src/types/layout/text/text-line.type.ts` | `TextLineData.blockIndex?`, `spaceBefore?`, `spaceAfter?` |
| `packages/layout-element/src/types/layout/document.type.ts` | `normalizeNamedStyles` `type` 검증 + `(type, name)` 복합 키 중복 제거 |
| `packages/layout-element/src/engine/style-resolver.ts` | `resolveNamedStyle` `targetType` 인자 · `resolveBlockParagraphStyle` · `resolveBlockTextStylePatch` · `resolveBlockBaseParagraphStyle` · `resolveBlockBaseTextStyle` · `resolveRunCharacterStyle` · `resolveRunBaseTextStyle` · `normalizeParagraphBlocks` |
| `packages/layout-element/src/engine/text-frame-engine.ts` | `styles`/`paragraphs` 주입 · `_parseContents` 블록+런 합성 · `_layoutColumnsPass`/`_createLineWithParts` 블록별 기하(`spaceBefore/After`, `left/right/firstLineIndent`) · 9개 줄 Y 좌표 소비처 `sb`/`sa` 반영 · `_buildStyleRuns` 및 블록/런 범위 조회 API |
| `packages/layout-element/src/engine/paragraph-hash.ts` | `textContentSegs(tc, styles?, paragraphs?)` · `computePrefixHashKey` · `_PARSED_CONTENTS_BY_REF`/`_TEXT_DIGEST_BY_REF` 값 튜플화 |
| `packages/layout-element/src/engine/paragraph-print.ts` | `buildTextFramePrintPostData` `sb`/`sa` 줄 Y 누적 반영 · `sliceInlineContent` `characterStyleName` 보존 |
| `packages/layout-element/src/engine/paragraph-canvas.ts` | `buildTextFrameDrawList` `sb`/`sa` 줄 Y 누적 반영 · `lineEquals` `spaceBefore/After` 비교 |
| `packages/layout-element/src/engine/paragraph-hanging.ts` | 라인별 `blockIndex` 기반 `hangingPunctuation`/`wordWrap` 조회 |
| `packages/layout-element/src/engine/frame-engine.ts` | `_buildTextFrameEngine` · `_syncTextFrameForSpan`에 `styles`·`paragraphs` 전달 및 `structureUnchanged` 비교 |
| `packages/layout-element/src/engine/thread-engine.ts` · `document-engine.ts` | `StoryData.paragraphs` feed-forward · 변경 감지 시그니처 · `_writebackThreadStory` |
| `packages/layout-element/src/components/layout/text-frame.element.ts` | `paragraphs` getter/setter · `_rawData()` · `_layoutStructure` 양 경로 `styles`·`paragraphs` 전달 및 `structureUnchanged` 비교 |
| `packages/layout-element/src/edit/run-map.ts` | `RunEntry.characterStyleName` · 12개 헬퍼 보존 · `applyCharacterStyleNameToRange` · `getBlockRangesFromPlain`/`getBlockIndexAtPlainOffset`/`getBlockRangeForOffsets`/`spliceParagraphBlocks` |
| `packages/layout-element/src/edit/edit-manager.ts` | `applyStyleName` 블록 라우팅 · `applyCharacterStyleName` 신설 · `applyTextStyle`/`_applyTextFrameLevelStyle` 블록/런 기저 비교 |
| `packages/layout-element/src/edit/text-edit-controller.ts` | 편집 시 `spliceParagraphBlocks` 호출 · `_applyParagraphStyleName` · `_applyCharacterStyleName` · `_applyTextStyle` 상태별(커서=단일 블록 / 선택=런+교차 블록) 라우팅 · `CurrentStyle` 확장 |
| `packages/layout-editor/src/components/ribbon/text-style-ribbon-group.tsx` | 문단/문자 스타일 2콤보 + 문단 여백/들여쓰기 5종 `RibbonUnitInput` |
| `packages/layout-editor/src/components/text-style/text-style-panel.tsx` | 문단 여백/들여쓰기 5종 공용 `UnitInput` 컨트롤 (4개 다이얼로그 공유) |
| `packages/layout-editor/src/components/dialog/text-style-dialog.tsx` | `handleConfirm` `collectTextFrameDelta`에 문단 5필드 추가 |
| `packages/layout-editor/src/components/util/layout-editor-utils.ts` | `recomputeSelectionParagraphStyle` 충돌 비교에 문단 5필드 추가 |
| `packages/layout-editor/src/components/ribbon/shared.ts` | `RibbonStylePresetOption.styleType?: 'paragraph' \| 'character'` |
| `packages/layout-editor/src/components/toolbar/editor-ribbon.tsx` · `layout-editor.tsx` | 옵션 타입별 분할 + 문자 스타일 props 배선 |
| `packages/layout-editor/src/hooks/use-editor-dialog-handlers.ts` | `handleCharacterStyleNameChange` |
| `packages/layout-editor/src/hooks/use-editor-selection-style.ts` | 블록 문단 스타일 + 런 문자 스타일 4상태 집계 (`cursorMove` 구독 포함) |
| `packages/cts/db/prisma/schema.prisma` · `docs/db-schema.md` | `TextStyleType` enum · `styleType` 컬럼 · 타입 한정 unique |
| `packages/cts/dto/src/page-struct/page-struct.schema.ts` | `paragraphStyleSchema` 5필드 추가 |
| `packages/cts/dto/src/text-style-preset/*` | `textStyleTypeSchema` · `characterStylePresetDataSchema` · `updateTextStylePresetDataSchema` · `styleType` 필터/응답 |
| `apps/cts/api/src/modules/admin/text-style-preset/*` | `styleType` 필터 · `CHARACTER` `paragraphStyle` 거부 · `(mediaUid, styleType)` reorder 격리 |
| `apps/cts/layout/src/components/page-struct/page-struct-dialog.tsx` | 로컬 폼 스키마·상태·제출·미리보기·`TextStylePanel`에 문단 5필드 연결 |
| `apps/cts/layout/src/lib/layout-loader.ts` · `src/routes/editor/{-$uid}.tsx` | `styleType` 로더 변환 및 문서 주입 2곳 반영 |
| `apps/cts/layout/src/routes/admin/text-style-preset/*` · `src/components/text-style-preset/*` | 타입 탭/선택 · 이름 수정 차단 · 문단 여백/들여쓰기 5항목 추가 · 문자 타입 문단 항목 숨김 |
| `packages/layout-element/docs/*` (`NAMED_STYLE.md`, `API.md`, `ENGINE.md`, `TEXT_ENGINE.md`, `EDITING_TEXT.md`) · `docs/DTP_INDESIGN_GAP_ANALYSIS.md` · `apps/cts/layout/ARCHITECTURE.md` | 구현 완료와 동시에 계약·API 서명 동기화 |
