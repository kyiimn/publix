# 글머리 기호 및 번호 매기기(Bullets & Numbering) 상세 설계서

> **작성일:** 2026-12-02  
> **대상 범위:** `packages/layout-element`, `packages/layout-editor`, `packages/dto`, `apps/pdf-gen`  
> **관련 문서:** [DTP_INDESIGN_GAP_ANALYSIS.md](./DTP_INDESIGN_GAP_ANALYSIS.md) §4.3 · [TEXT_ENGINE.md](../packages/layout-element/docs/TEXT_ENGINE.md) · [EDITING_TEXT.md](../packages/layout-element/docs/EDITING_TEXT.md) · [FEATURES.md](../packages/layout-editor/docs/FEATURES.md)  
> **전제:** `packages/layout-element/`는 공유 핵심 엔진이므로 구현 착수 전 패키지 수정 승인을 받아야 한다(`AGENTS.md`).

---

## 1. 목적 및 확정된 제품 결정

이 문서는 `@publix/layout-element` 및 `@publix/layout-editor`에 **글머리 기호(Bullets)와 자동 번호 매기기(Numbering)**를 구현하기 위한 엔드투엔드 설계 사양이다. 그린필드 에이전트가 추가 추측 없이 즉시 구현에 착수할 수 있도록 현재 코드베이스의 실제 구조와 정확한 통합 계약을 정의한다.

### 확정된 핵심 결정사항
1. **가상 파생 마커(Virtual Marker) 전략**: 마커 문자열(`• `, `1. `, `1.1. `)을 `TextFrameData.content`에 직접 삽입하지 않는다. `content`는 순수 본문 텍스트만 유지하고, `ParagraphStyle.listStyle`을 기반으로 `TextFrameEngine`이 레이아웃 시점에 마커 문자열·스타일·좌표를 파생(`TextLineData.listMarker`)한다.
2. **계층형 다단계 번호 지원**: 단일 레벨(`1.`, `a.`, `i.`)뿐 아니라 상위 레벨 카운터를 점(`.`)으로 결합하는 **계층형 번호(`1.`, `1.1.`, `1.1.1.`)**를 1차 범위에 포함한다.
3. **정렬별 마커 배치 정책 (InDesign 개선 모델)**:
   - **`left` / `justify` 정렬**: 좌측 내어쓰기 슬롯(`indentMm`)에 본문 시작선을 수직 정렬하고, 마커는 슬롯 내에서 `markerAlign`(`'left' | 'center' | 'right'`)에 따라 정렬한다.
   - **`center` / `right` 정렬**: 좌측 내어쓰기 슬롯 고정을 해제하고, 첫 줄의 **`[마커 + gapMm + 첫 줄 본문]` 전체를 하나의 정렬 폭으로 계산**해 마커가 본문 첫 글자 앞 `gapMm` 위치를 따라다니도록 배치한다.
4. **기존 CTS 문서 Byte-Identity**: `listStyle`이 지정되지 않은 문서는 직렬화·해시·레이아웃·렌더·PDF 출력이 기존과 1바이트도 달라지지 않는다(`omit-when-undefined`).

---

## 2. 현재 코드베이스 실태 진단 (As-Is)

구현 전 반드시 숙지해야 할 현재 아키텍처의 핵심 사실은 다음과 같다.

| 계층 | 현재 파일 및 심볼 | 실제 동작 및 설계상 의미 |
| :--- | :--- | :--- |
| **문단 스타일** | `packages/layout-element/src/types/style/paragraph-style.type.ts` (`ParagraphStyle`) | `spaceBefore`, `spaceAfter`, `leftIndent`, `rightIndent`, `firstLineIndent`가 이미 존재. |
| **블록별 스타일** | `packages/layout-element/src/types/layout/text-frame.type.ts` (`ParagraphBlockStyle`), `thread.type.ts` (`StoryData.paragraphs`) | `\n`으로 구분된 문단 블록(`blockIndex`)별 `styleName`, `paragraphStyle`, `textStyle` 오버라이드를 이미 지원. |
| **문단 필드 단일 소스** | `packages/layout-element/src/constants/defaults.ts` (`PARAGRAPH_STYLE_FIELDS`, `BLOCK_PARAGRAPH_STYLE_FIELDS`) | 편집기 스타일 전파·회귀 감지·블록 오버라이드 정리가 이 두 상수 배열을 순회함. |
| **스타일 해석/정규화** | `packages/layout-element/src/engine/style-resolver.ts` (`cleanParagraphBlockStyle`, `isParagraphBlockStyleEmpty`, `resolveBlockParagraphStyle`) | `definedFields()`로 `undefined` 키를 제거하고, 후행 빈 `{}` 엔트리를 pop해 `omit-when-empty` 유지. |
| **블록 인덱스 & 스레딩** | `packages/layout-element/src/engine/text-frame-engine.ts` (`_blockRanges`), `thread-engine.ts` (`_istextFrameClean`) | **중요:** 스레드 내 모든 `TextFrameEngine`은 전체 `StoryData`의 `textContent`와 `paragraphs[]`를 공유하며 `_blockRanges`는 **전체 스토리 0-기반 `blockIndex`**를 산출한다. 따라서 번호 카운터는 프레임 간 feed-forward 없이 `TextFrameEngine` 단독으로 계산 가능하다. 단, `ThreadEngine._istextFrameClean`이 앞 프레임 변경 시 뒤 프레임의 번호 변경을 감지할 수 있어야 한다. |
| **인셋 계산** | `packages/layout-element/src/engine/text-frame-engine.ts` (line 1752~1796) | `cornerLeftInsetMm`(원/타원·둥근 모서리), `leftIndentMm`, `firstLineDeltaMm`을 합산해 `adjustedFreeRegions`를 산출. |
| **정렬 오프셋** | `packages/layout-element/src/engine/text-frame-engine.ts` (`_computeCharOffsets`, line 1258~1480) | `charOffsets[k]`를 파트 기준으로 산출. `RIGHT_INDENT_TAB_CHAR`(`\t`)과 걸침표(`hangs`) 처리가 포함되어 있음. |
| **3대 출력 파이프라인** | 1. DOM: `src/components/layout/column.element.ts` (`renderText`)<br>2. Canvas: `src/engine/paragraph-canvas.ts` (`buildTextFrameDrawList`) → `src/components/layout/canvas.element.ts`<br>3. PDF: `src/engine/paragraph-print.ts` (`buildTextFramePrintPostData`) → `apps/pdf-gen/src/document-pdf/render-pdf.ts` | 3곳 모두 `TextFrameEngine.columnContents` (`TextLineData[]`)를 단일 소스로 소비한다. `buildTextFramePrintPostData`가 `PrintPostDataChar[]`에 마커 글자를 넣으면 `apps/pdf-gen` 수정 없이 PDF 출력이 자동 패리티된다. |
| **키보드 단축키** | `packages/layout-element/src/edit/text-edit-controller.ts` (line 1251~1290) | **주의:** `Tab`은 단락 간 포커스 이동(`navigateByTab`), `Shift+Tab`은 `RIGHT_INDENT_TAB_CHAR`(`\t`) 삽입에 이미 할당되어 있다. |
| **엔터 시 스타일 승계** | `packages/layout-element/src/edit/run-map.ts` (`spliceParagraphBlocks`, line 1070~1115) | 줄바꿈 삽입 시 `cleanParagraphBlockStyle(arr[startBlock])`로 새 블록에 스타일을 이미 복제한다. |
| **에디터 피처 게이팅** | `packages/layout-editor/src/components/features/features.ts` (`LayoutEditorFeatures`, `NEWSPAPER_PROFILE`, `DTP_PROFILE`) | DTP 전용 기능은 `NEWSPAPER_PROFILE: false`, `DTP_PROFILE: true`로 격리한다. |

---

## 3. 데이터 모델 및 타입 계약 (To-Be)

### 3.1 `ParagraphStyle` 확장 (`packages/layout-element/src/types/style/paragraph-style.type.ts`)

```ts
/** 목록 마커 유형 */
export type ListMarkerType =
  | 'bullet'
  | 'decimal'
  | 'lower-alpha'
  | 'upper-alpha'
  | 'lower-roman'
  | 'upper-roman';

/** left/justify 정렬 시 마커 슬롯 내 마커 정렬 */
export type ListMarkerAlign = 'left' | 'center' | 'right';

/**
 * 문단 목록(글머리 기호 / 번호 매기기) 설정.
 *
 * 비인라인(non-inlinable) 문단 전용 속성이다.
 * 생략(`undefined`) 시 목록이 비활성화되며 기존 동작과 byte-identical하다.
 */
export type ListStyleConfig = {
  /** 마커 유형 (필수) */
  type: ListMarkerType;

  /**
   * 글머리 기호 문자 (`type === 'bullet'`일 때만 유효).
   * 생략 시 기본값 `'•'` (U+2022).
   */
  bulletChar?: string;

  /**
   * 다단계 목록 들여쓰기 깊이 (0..8 정수).
   * 생략 시 `0`.
   */
  level?: number;

  /**
   * 계층형 번호 조합 여부 (`type !== 'bullet'`일 때 유효).
   * - `false` (기본값): 현재 레벨 번호만 표시 (예: `a.`)
   * - `true`: 0레벨부터 현재 레벨까지 각 레벨 번호를 `.`으로 결합 (예: `1.1.`, `1.a.`)
   */
  hierarchical?: boolean;

  /**
   * 번호 포맷 템플릿 (`type !== 'bullet'`일 때 유효).
   * `{n}` 플레이스홀더가 산출된 번호 문자열(또는 계층형 결합 문자열)로 치환된다.
   * 생략 시 기본값 `'{n}.'` (예: `'{n})'`, `'({n})'`, `'제{n}조'`).
   */
  format?: string;

  /**
   * 번호 시작값 재지정 (1 이상의 정수, `type !== 'bullet'`일 때 유효).
   * 지정된 블록에서 현재 레벨의 카운터를 `startAt`으로 리셋하고,
   * 더 깊은 하위 레벨 카운터는 모두 초기화한다.
   */
  startAt?: number;

  /**
   * 레벨당 기본 들여쓰기 및 마커 슬롯 기준 폭 (mm, >= 0).
   * 생략 시 `DEFAULT_LIST_INDENT_MM` (5mm).
   */
  indentMm?: number;

  /**
   * 마커 우측 끝과 본문 첫 글자 사이 간격 (mm, >= 0).
   * 생략 시 `DEFAULT_LIST_GAP_MM` (2mm).
   */
  gapMm?: number;

  /**
   * `textAlign`이 `'left' | 'justify'`일 때 마커 슬롯 내 마커 정렬.
   * 생략 시 `'left'`. (`'center' | 'right'` 문단 정렬에서는 무시되고 본문 앞 `gapMm`에 붙는다.)
   */
  markerAlign?: ListMarkerAlign;

  /**
   * 마커 전용 글자 스타일 오버라이드 (색상, 굵기, 폰트 등).
   * 지정하지 않은 속성은 블록 첫 글자(빈 문단이면 블록 기본 TextStyle)의 속성을 상속한다.
   */
  markerStyle?: Partial<TextStyle>;
};
```

`ParagraphStyle`에 다음 필드를 추가한다:
```ts
  /** 글머리 기호 및 번호 매기기 설정. omit-when-undefined */
  listStyle?: ListStyleConfig;
```

### 3.2 파생 출력 타입 (`packages/layout-element/src/types/layout/text/text-line.type.ts`)

`TextLineData`에 엔진 내부 파생 필드(직렬화 대상 아님)를 추가한다:
```ts
export type TextListMarkerData = {
  /** 렌더링할 최종 마커 문자열 (예: '•', '1.', '1.2.') */
  text: string;
  /** 컬럼 좌측 끝 기준 마커 시작 x 좌표 (mm) */
  x: number;
  /** 엔진이 측정한 마커 총 폭 (mm) */
  width: number;
  /** 마커의 각 글자 폭 (mm) — DOM/Canvas/PDF 글자 배치용 */
  charWidths: number[];
  /** 마커 렌더링 스타일 (color, fontSize, fontFamily, fontWeight, fontStyle 등 해석 완료) */
  style: TextInlineStyle;
};
```
`TextLineData` 내 추가:
```ts
  /** 이 줄(`firstOfBlock === true`)의 글머리 기호/번호 마커 파생 데이터 */
  listMarker?: TextListMarkerData;
```

### 3.3 상수 및 정규화 계약

1. `packages/layout-element/src/constants/defaults.ts`:
   - `DEFAULT_LIST_BULLET_CHAR = '•'`
   - `DEFAULT_LIST_FORMAT = '{n}.'`
   - `DEFAULT_LIST_INDENT_MM = 5`
   - `DEFAULT_LIST_GAP_MM = 2`
   - `DEFAULT_LIST_MARKER_ALIGN = 'left' as const`
   - `MAX_LIST_LEVEL = 8`
   - `PARAGRAPH_STYLE_FIELDS`와 `BLOCK_PARAGRAPH_STYLE_FIELDS` 배열 모두에 `"listStyle"` 추가.
2. `packages/layout-element/src/engine/style-resolver.ts`:
   - `cleanListStyle(ls: ListStyleConfig | undefined): ListStyleConfig | undefined` 작성:
     - `markerStyle`에 `definedFields()`를 적용하고 빈 객체면 제거.
     - `level`은 `0..MAX_LIST_LEVEL` 정수 클램프 (`0`이면 생략 가능하지만 명시 유지/정규화 정책 일관화: `type` 외 기본값과 같아도 명시 필드는 유지하되 `undefined` 키만 `definedFields`로 제거).
   - `cleanParagraphBlockStyle()`에서 `paragraphStyle.listStyle`을 정규화.
   - **객체 비교 주의**: `edit-manager.ts`, `text-edit-controller.ts` 등에서 문단 스타일 필드 동등 비교 시 `===` 대신 `areParagraphFieldValuesEqual(a, b)` (또는 `listStyle`용 깊은 동등 비교 `areListStylesEqual`)를 사용해야 `listStyle` 객체 참조 차이로 인한 불필요한 로컬 오버라이드 잔류/해시 미스를 막을 수 있다.

---

## 4. 순수 엔진 알고리즘 설계

### 4.1 번호 매기기 모듈 (`packages/layout-element/src/engine/list-numbering.ts` 신규)

`TextFrameEngine` 외부에서도 단위 테스트 가능하도록 순수 함수 모듈로 분리한다.

#### 숫자 포매터 (`formatListNumber(n: number, type: Exclude<ListMarkerType, 'bullet'>): string`)
- `'decimal'`: `String(n)` (`1`, `2`, `10`)
- `'lower-alpha'` / `'upper-alpha'`: Bijective base-26 (`1 → a`, `26 → z`, `27 → aa`, `28 → ab`)
- `'lower-roman'` / `'upper-roman'`: `1..3999` 표준 로마 숫자 (`1 → i`, `4 → iv`, `9 → ix`, `40 → xl`, `90 → xc`, `400 → cd`, `900 → cm`). 범위(`1 <= n <= 3999`) 밖이면 `String(n)` 폴백.

#### 블록 순회 및 카운터 계산 (`computeBlockListMarkers`)
입력: 전체 블록 개수 `blockCount` 및 `getBlockListStyle(blockIndex) => ListStyleConfig | undefined`  
출력: `(ResolvedBlockListMarker | undefined)[]` (길이 `blockCount`)

```ts
export type ResolvedBlockListMarker = {
  text: string;
  config: ListStyleConfig;
  level: number;
};
```

**카운터 상태 전이 규칙** (`counters: number[]` — 인덱스 `0..8`이 각 레벨의 현재 카운터, `prevType: ListMarkerType | null`, `prevLevel: number`):

각 `blockIndex = 0 .. blockCount - 1`에 대해:
1. `ls = getBlockListStyle(blockIndex)`가 `undefined`인 경우 (일반 문단):
   - `counters.length = 0`, `prevType = null`, `prevLevel = -1` (목록 시퀀스 종료 → 다음 목록은 `1`부터 새로 시작).
   - 결과: `undefined`.
2. `ls.type === 'bullet'`인 경우:
   - 번호 시퀀스는 유지하지 않고 `counters.length = 0`, `prevType = 'bullet'`, `prevLevel = level`.
   - `text = ls.bulletChar && ls.bulletChar.length > 0 ? ls.bulletChar : DEFAULT_LIST_BULLET_CHAR`.
3. `ls.type !== 'bullet'` (번호 매기기)인 경우:
   - `lv = clamp(Math.floor(ls.level ?? 0), 0, MAX_LIST_LEVEL)`
   - 만약 `ls.startAt !== undefined && ls.startAt >= 1`:
     - `counters[lv] = Math.floor(ls.startAt)`
     - `counters.length = lv + 1` (더 깊은 하위 레벨 초기화)
     - `0 .. lv - 1` 중 아직 `undefined`인 상위 레벨은 `1`로 채움 (`hierarchical: true` 대비).
   - 그렇지 않으면 (`startAt` 없음):
     - 만약 `prevType === null || prevType === 'bullet'`:
       - `counters.length = 0`
       - `0 .. lv`까지 `1`로 초기화 (`counters[0..lv] = 1`).
     - 아니면 (이전 블록도 번호 목록):
       - `lv === prevLevel`: `counters[lv] = (counters[lv] ?? 0) + 1`
       - `lv > prevLevel`: `(prevLevel + 1) .. lv`를 모두 `1`로 초기화 (`counters.length = lv + 1`).
       - `lv < prevLevel`: `counters[lv] = (counters[lv] ?? 0) + 1`, `counters.length = lv + 1` (하위 레벨 리셋).
   - `prevType = ls.type`, `prevLevel = lv`.
   - **문자열 조합**:
     - `ls.hierarchical === true`이면: `0 .. lv` 각 레벨 `k`의 값 `counters[k] ?? 1`을 `k === lv ? ls.type : (levelTypes[k] ?? ls.type)`로 포매팅해 `'.'`으로 조인 (예: `"1.2.1"`).
       - *참고*: 상위 레벨의 유형(`levelTypes[k]`)을 함께 기록해 두면 `1.`(decimal) 아래 `a.`(lower-alpha)가 `1.a.` 형태로도 정확히 조합된다.
     - `hierarchical !== true`이면: `formatListNumber(counters[lv], ls.type)`.
     - 최종 문자열: `(ls.format ?? DEFAULT_LIST_FORMAT).replace('{n}', coreNumberStr)`.

### 4.2 마커 스타일 해석 및 폭 측정 (`TextFrameEngine`)

1. **마커 스타일 결정** (`_resolveListMarkerStyle(blockIndex: number): TextInlineStyle`):
   - 기준 스타일: 블록 첫 글자의 인라인 스타일(존재할 경우 `fontFamily`, `fontSize`, `fontWeight`, `fontStyle`, `color`, `widthRatio`, `letterSpacing`, `spaceRatio` — 단 `underline`/`breakline`은 본문 장식이므로 상속하지 않음). 첫 글자가 없거나 빈 문단이면 `this._getBlockTextStyle(blockIndex)` 사용.
   - 오버라이드: `ls.markerStyle`의 정의된 필드를 그 위에 병합.
2. **마커 폭 측정** (`_measureListMarker(text: string, style: TextInlineStyle)`):
   - `TextFrameEngine`의 기존 글자 폭 측정(`_charWidthMmFromFont` + `widthRatio` + `letterSpacing` + `spaceRatio`)을 동일하게 적용.
   - 각 글자 `i`의 소비 폭 `charWidths[i]`와 총폭 `markerWidthMm = Σ charWidths[i]`를 산출.

### 4.3 기하 레이아웃 및 정렬 수학 (핵심)

`TextFrameEngine`의 `_layoutColumnsPass` / 라인 가용 영역 계산(line 1752~1796)과 `_computeCharOffsets`(line 1258~1480)를 다음 두 모드로 분기한다.

#### 모드 A: `textAlign === 'left' | 'justify'` (내어쓰기 슬롯 고정)
- **슬롯 폭 계산**:
  - `indentUnitMm = Math.max(0, ls.indentMm ?? DEFAULT_LIST_INDENT_MM)`
  - `gapMm = Math.max(0, ls.gapMm ?? DEFAULT_LIST_GAP_MM)`
  - `slotWidthMm = Math.max(indentUnitMm, markerWidthMm + gapMm)`  
    *(번호 자릿수가 커져 `100.`처럼 `markerWidthMm + gapMm`이 `indentUnitMm`을 초과해도 본문과 겹치지 않게 자동 확장되며, 해당 블록의 모든 줄이 같은 `slotWidthMm`을 써서 수직 정렬을 유지한다.)*
- **블록 전체 좌측 인셋**:
  - `listBaseIndentMm = level * indentUnitMm + slotWidthMm`
  - 블록의 **첫 줄(`isFirstOfBlock`)과 후속 줄(`!isFirstOfBlock`) 모두** `effectiveLeftIndentMm = leftIndentMm + listBaseIndentMm`를 좌측 시작 인셋으로 적용한다. (단, `firstLineIndent`는 목록 블록에서는 기본 `0`으로 취급하거나 `listStyle` 우선 규약 적용 — 일반적으로 `listStyle` 활성 시 `firstLineIndent` 대신 `slotWidthMm` 내어쓰기를 사용.)
- **가용 영역 & 마커 X 좌표**:
  - `adjustedFreeRegions`는 `cornerLeftInsetMm + effectiveLeftIndentMm`으로 시작점을 잡는다.
  - 배치 후 첫 줄(`firstOfBlock === true`)의 첫 파트 `p0 = line.parts[0]`가 존재하면 `anchorX = p0.left` (빈 줄이라 `parts`가 비어 있으면 `anchorX = cornerLeftInsetMm + effectiveLeftIndentMm`).
  - `markerAlign`에 따른 `markerX`:
    - `'left'`: `anchorX - slotWidthMm`
    - `'right'`: `anchorX - gapMm - markerWidthMm`
    - `'center'`: `anchorX - slotWidthMm + (slotWidthMm - gapMm - markerWidthMm) / 2`
  - **오버랩 회피 대응**: 이미지가 블록 첫 줄 좌측을 덮어 `p0.left`가 오른쪽으로 밀려도 `anchorX = p0.left` 기준이므로 마커가 이미지와 겹치지 않고 본문 바로 왼쪽을 따라간다.

#### 모드 B: `textAlign === 'center' | 'right'` (본문 동반 이동)
- **들여쓰기 슬롯 미고정**: `listBaseIndentMm = 0` (단, 사용자가 명시한 `leftIndent` / `rightIndent`만 적용).
- **줄바꿈 가용 폭 예약 (`_layoutColumnsPass`) — 중요**:
  - `isFirstOfBlock === true`인 줄에서는 첫 번째 `usableRegions[0]`의 가용 폭에서 `markerReserveMm = markerWidthMm + gapMm`만큼이 마커 몫이다.
  - **반드시 `usableRegions` 필터 단계(`r.end - r.start >= minCharWidthMm`)에서도 첫 번째 리전(`i === 0`)은 `r.end - r.start >= markerReserveMm + minCharWidthMm`으로 판정**해야 한다. 그렇지 않으면 이미지 옆의 좁은 틈(예: 3mm)에 마커가 들어갈 자리도 없이 본문 1글자만 먼저 배치되는 겹침 버그가 발생한다.
  - 또한 첫 파트(`partIdx === 0`) 줄바꿈 시 최대 배치 가능 폭을 `regionWidth - markerReserveMm`로 제한해야 `[마커 + gapMm + 본문]`이 컬럼 우측 경계를 넘지 않는다.
- **정렬 오프셋 계산 (`_computeCharOffsets`)**:
  - `line.firstOfBlock === true && line.listMarker !== undefined`이고 `textAlign === 'center' | 'right'`일 때:
  - 첫 파트 `p0 = line.parts[0]` (단, `tabIdx === -1`인 일반 정렬):
    - `totalContentWidth = Σ charWidths` (기존과 동일)
    - `markerReserve = line.listMarker.width + gapMm`
    - `combinedWidth = totalContentWidth + markerReserve`
    - `remaining = Math.max(0, p0.width - combinedWidth)`
    - **`textAlign === 'right'`**:
      - `blockStart = remaining`
      - `line.listMarker.x = p0.left + blockStart`
      - 본문 첫 글자 시작 `cursor = blockStart + markerReserve` (결과적으로 본문 마지막 글자 끝이 `p0.left + p0.width`에 정확히 맞고, 마커는 본문 첫 글자 왼쪽 `gapMm` 위치에 붙음)
    - **`textAlign === 'center'`**:
      - `blockStart = remaining / 2`
      - `line.listMarker.x = p0.left + blockStart`
      - 본문 첫 글자 시작 `cursor = blockStart + markerReserve` (결과적으로 `[마커 + gapMm + 본문]` 전체 덩어리가 파트 정중앙에 정렬됨)
    - **걸침표(`hangs`)와의 결합 주의**: 첫 글자가 행두 걸침(`startHangIdx === 0`)이거나 끝 글자가 행말 걸침(`endHangStart < strippedCount`)인 경우에도 `visibleWidth`에 `markerReserve`를 가산한 `visibleRemaining = Math.max(0, visiblePartWidth - (visibleWidth + markerReserve))`를 기준으로 동일 공식을 적용한다.
    - **다중 파트(`parts.length > 1`)**: 줄 중간에 이미지가 껴서 첫 줄이 여러 파트로 쪼개진 경우, 마커는 `p0`에만 소속되므로 `p0` 안에서만 위 공식을 적용하고 `parts[1..]`은 기존 정렬 규칙을 유지한다.
- **후속 줄 (`!firstOfBlock`)**: 마커가 없으므로 기존 `center` / `right` 정렬 그대로 동작.

#### 빈 문단(Empty Block) 처리 — 누락 금지 엣지케이스
현재 `_layoutColumnsPass`는 `"\n"` 직후 빈 문단에 대해 `parts: []`인 `TextLineData`를 생성한다.  
빈 문단에 `listStyle`이 설정되어 있을 때는 `line.firstOfBlock = true`와 `line.listMarker`를 반드시 부착해, 사용자가 Enter를 치자마자 빈 줄 앞에 새 마커(`•` 또는 `2.`)가 즉시 보이도록 한다.
- **`parts`가 비어 있을 때의 `marker.x` 산출 공식** (컬럼 가용 구간 `[rStart, rEnd]` — 첫 번째 `usableRegions[0]` 또는 `cornerLeftInsetMm + effectiveLeftIndentMm` ~ `lineWidthMm - cornerRightInsetMm - rightIndentMm` 기준):
  - `left` / `justify`: `anchorX = rStart` → 모드 A의 `markerAlign` 공식 그대로 적용
  - `center`: `markerX = rStart + Math.max(0, (rEnd - rStart) - markerWidthMm) / 2` (빈 줄 중앙에 마커 배치 — 이후 첫 글자를 타이핑해도 중앙에서 자연스럽게 좌측으로 반만큼만 이동)
  - `right`: `markerX = Math.max(rStart, rEnd - markerWidthMm)` (우측 끝에 마커 배치)

---

## 5. 캐시·해시 및 스레딩 무결성 (실수 최다 발생 구간)

일반 문단 속성과 달리 목록 번호는 **앞 문단 수정 → 뒤 문단(또는 다음 스레드 프레임)의 파생 번호 변경**이라는 비지역적(non-local) 의존성을 가진다. 아래 4가지 불변식을 반드시 지켜야 한다.

1. **`_paragraphBlockHashSegs()`의 빈 블록 조기 반환 함정 회피 (`text-frame-engine.ts` line 2143~2149)**:
   - 현재 코드는 `if (isParagraphBlockStyleEmpty(blk)) return \`pb:\${bi}:\`;`로 조기 반환한다.
   - **함정**: 프레임 기본 `paragraphStyle.listStyle`이 켜져 있거나, 앞 문단 편집으로 인해 뒤 문단 `blk`(빈 `{}`)의 파생 번호(`2.` → `3.`)가 바뀐 경우에도 `isParagraphBlockStyleEmpty(blk)`는 `true`이므로 해시가 변하지 않는 버그가 생긴다.
   - **해결**: `_paragraphBlockHashSegs()`(또는 `_computeLayoutInputHash`·`_computePrefixHash` 공용 헬퍼)에서 `resolvedListMarkers[bi]`가 존재하는 블록에 한해 `lm:${bi}:${resolvedListMarkers[bi].text}` 세그먼트를 추가한다.
   - **Byte-Identity 보장**: `listStyle`을 쓰지 않는 기존 문서는 `resolvedListMarkers`가 전부 `undefined`이므로 `lm:` 세그먼트가 단 한 글자도 추가되지 않는다.

2. **`_computeLayoutInputHash()` (line 3918) 및 `_computePrefixHash()` (line 2152) 양쪽 동기화**:
   - 프레임 수준 `this.effectiveParagraphStyle.listStyle`이 존재할 때만 `ls:${JSON.stringify(this.effectiveParagraphStyle.listStyle)}`를 **두 함수 모두에** 동일한 키 포맷으로 추가한다. (한쪽만 빠지면 프리픽스 캐시와 전체 캐시가 어긋나 stale 배치가 발생한다.)

3. **프리픽스 캐시(`_prefixCache`)와 번호 변경 경계**:
   - `_prefixCache`는 캐럿 *이전* 줄만 재사용한다. 캐럿 위치의 문단에 Enter를 쳐서 새 문단이 생기면 캐럿 *이전* 문단의 번호는 불변이지만 캐럿 *이후* 문단의 번호는 +1 증가하므로, 캐럿 이후 구간이 새로 레이아웃될 때 최신 `resolvedListMarkers`를 참조하므로 안전하다.
   - 단, **현재 문단의 `listStyle` 속성(`startAt`, `type`, `level`)을 변경할 때**는 캐럿 *이전* 라인의 마커/기하까지 바뀔 수 있으므로 `_prefixCache`를 무효화(또는 `lm:` 해시 미스로 자동 미스)해야 한다. (1번의 `lm:` 해시를 `_computePrefixHash`에 넣으면 자동으로 캐시 미스가 난다.)

4. **스레딩 스킵 게이트 (`ThreadEngine._istextFrameClean()`, `thread-engine.ts` line 192~210)**:
   - `_istextFrameClean()`은 `committed.contentFrom[index + 1] < editPs`이면 `index`번 프레임을 스킵한다.
   - 앞쪽 프레임(예: `index === 0`)에서 Enter/Backspace로 문단 수가 변하거나 `listStyle`이 변경되면, `editPs`는 앞쪽 프레임 안에 있으므로 뒤쪽 프레임(`index >= 1`)은 `contentFrom[index + 1] < editPs`가 `false`가 되어 정상적으로 재계산된다.
   - **함정**: 텍스트 내용(`plainText`) 변화 없이 `paragraphs[]`만 변이된 경우(예: 1번 프레임의 문단에 `startAt: 5` 적용 또는 `listStyle` 토글) 호출자가 `editPs`를 전달하지 않거나 `storyPlainLen`으로 넘기면 `_istextFrameClean`이 1번/2번 프레임을 스킵할 수 있다.
   - **해결**: `ThreadEngine.relayoutThread` / `layoutThreads`에서 `paragraphs` 또는 `styles`가 변경되었을 때는 `pinned`에 해당 스레드 프레임들을 포함시키거나 `editPs = 0`으로 전달해 앞 프레임부터 파생 번호 변경이 전파되도록 보장한다. 또한 각 `TextFrameEngine`이 `lm:` 해시를 가지므로 `hasLayoutCache` 히트 여부도 번호 변경 시 정확히 무효화된다.

5. **Canvas `LineSpan` 동등 판정 (`packages/layout-element/src/engine/paragraph-canvas.ts`)**:
   - `LineSpan` 재사용 캐시 비교 함수에서 `line.listMarker?.text`, `line.listMarker?.x`, `line.listMarker?.width`가 다르면 라인을 불변으로 판정하지 않고 명령을 재구성해야 번호가 `2.` → `3.`으로 바뀔 때 Canvas 화면이 갱신된다.

---

## 6. 3대 출력 파이프라인 연동

### 6.1 DOM 렌더링 (`packages/layout-element/src/components/layout/column.element.ts`)
- `renderText()`에서 `line.firstOfBlock && line.listMarker`가 존재하고 해당 줄이 오버플로우로 스킵되지 않았을 때:
  - 마커 전용 요소 `<span data-list-marker="true">`를 줄 컨테이너 내부에 `position: absolute; left: ${marker.x * ppm}px; pointer-events: none; user-select: none;`으로 렌더링한다.
  - 마커의 폰트·크기·굵기·이탤릭·색상은 `marker.style`을 기준으로 기존 글자 스타일 생성과 동일하게 적용한다.
  - **오프셋 무결성**: `_computeSkippedLineOffsets()` 및 `data-source-offset`은 `line.parts[].content`만 순회하므로 마커 span이 소스 오프셋 계산에 영향을 주지 않는다.

### 6.2 Canvas 렌더링 (`packages/layout-element/src/engine/paragraph-canvas.ts` & `canvas.element.ts`)
- `buildTextFrameDrawList()`에서 `line.firstOfBlock && line.listMarker`가 있으면:
  - `marker.text`의 각 글자 `i`에 대해 `kind: 'char'` `DrawCommand`를 생성한다 (`charOffsetMm`는 `marker.x - part0Left` 또는 `lineLeftMm + marker.x + Σ marker.charWidths[0..i-1]`).
  - `runStyle`: `marker.style`을 담은 `DrawRunStyleRef`를 연결하여 `canvas.element.ts`의 페인트 시점 폰트/색상 해석을 그대로 탄다.
  - `LineSpan` 동등 판정에 `line.listMarker?.text`와 `line.listMarker?.x`를 포함해 번호가 바뀐 라인은 참조 재사용 캐시를 우회하도록 한다.

### 6.3 PDF 출력 (`packages/layout-element/src/engine/paragraph-print.ts`)
- `buildTextFramePrintPostData()`에서 `line.firstOfBlock && line.listMarker`가 있고 해당 줄이 오버플로우되지 않았을 때:
  - `marker.text`의 각 글자 `i`에 대해 `charXMm = colLeftMm + marker.x + Σ marker.charWidths[0..i-1]`를 계산한다.
  - 기존 글자와 동일하게 회전 변환(`applyTransform` / `absTransform`), 색상(`colorRegistry.get`), 폰트(`fontLoader.getFontFamily`)를 적용해 `PrintPostDataChar`를 `chars[]`에 push한다.
  - `apps/pdf-gen/src/document-pdf/render-pdf.ts`는 `PrintPostDataChar[]`를 그대로 그려주므로 추가 수정 없이 100% 동일한 CMYK 벡터/폰트 PDF가 생성된다.

---

## 7. 편집기 UX 및 인터랙션 (`TextEditController` & `EditManager`)

### 7.1 히트 테스트 및 커서 스냅 (`text-frame-engine.ts` `getOffsetFromPoint`)
- 마커는 `content`에 존재하지 않으므로, 사용자가 마커 영역(`x < p0.left`)을 클릭하면 `getOffsetFromPoint`는 기존 클램프 로직에 의해 자연스럽게 해당 줄(블록)의 첫 글자(offset 0)로 매핑된다. 이를 단위 테스트로 명시 검증한다.

### 7.2 키보드 편집 규칙 (`packages/layout-element/src/edit/text-edit-controller.ts`)
1. **Enter 입력 (목록 승계 및 탈출)**:
   - 현재 커서가 속한 블록에 `listStyle`이 있고, **그 블록의 텍스트가 비어 있으면**(`block.start === block.end`이고 단일 커서):
     - 새 `\n`을 삽입하지 않고 **현재 블록의 `listStyle`만 제거**하여 목록에서 탈출한다. (만약 `level > 0`이면 단계를 1 낮추고, `level === 0`이면 `listStyle`을 제거하는 2단계 탈출도 가능하나, InDesign/Google Docs 표준인 **"빈 줄 Enter 시 즉시 목록 해제"**를 기본 동작으로 채택한다.)
   - 블록에 텍스트가 있으면 기존 `run-map.ts`의 `spliceParagraphBlocks`가 현재 블록의 `listStyle`을 새 블록으로 자동 복제한다. 단, **원본 블록에 `startAt`이 설정되어 있었다면 복제되는 새 블록에서는 `startAt`을 제거**해야 다음 줄도 계속 `startAt` 값으로 고정되는 버그를 막을 수 있다! (`run-map.ts` 수정 필수 포인트)
2. **Backspace 입력 (목록 해제)**:
   - 커서가 블록의 맨 앞(`cursorOffset === block.start`)에 있고 선택 범위가 비어 있으며 현재 블록에 `listStyle`이 있는 경우:
     - 앞 문단과 `\n`을 병합하기 전에 **현재 블록의 `listStyle`을 제거**한다(또는 `level > 0`이면 `level - 1`).
3. **들여쓰기 레벨 증감 (`EditManager.indentList(delta: 1 | -1)`)**:
   - **단축키 충돌 회피**: `Tab`은 단락 간 포커스 이동, `Shift+Tab`은 Right Indent Tab(`\t`)에 이미 바인딩되어 있으므로 이를 덮어쓰지 않는다.
   - `EditManager`에 `indentList(delta: 1 | -1): boolean` 메서드를 신설하여 선택된 블록들의 `listStyle.level`을 `0..MAX_LIST_LEVEL` 범위 내에서 증감시킨다. (단축키는 `Ctrl/Cmd+]` · `Ctrl/Cmd+[` 또는 에디터 리본/패널 버튼으로 바인딩)

### 7.3 객체 동등 비교 · 스타일 회귀 감지 · Undo/Redo 정합성 (실수 최다 발생 구간)

기존 `ParagraphStyle` 필드들은 대부분 원시값(`number`, `string`, `boolean`)이지만 `listStyle`은 **중첩 객체**이므로, 아래 4개 지점에서 참조 비교(`===`) 함정을 반드시 제거해야 한다.

1. **상속 회귀 감지 (`edit-manager.ts` line 1585~1594, `style-resolver.ts` `resolvePatchAgainstInherit`)**:
   - 현재 `edit-manager.ts`는 `paragraphPatch[field] === inheritStyle?.[field]`로 상속값 복귀 여부를 판정한다.
   - `listStyle`은 서로 다른 객체 인스턴스라도 내부 값이 같을 수 있으므로, `style-resolver.ts`에 `areParagraphFieldValuesEqual(field, a, b)` 헬퍼를 두고 `listStyle`(및 `hangingPunctuation`) 비교 시 정규화 후 깊은 동등 비교(`areListStylesEqual`)를 수행해야 한다. 그렇지 않으면 명명 스타일/상위 스타일과 동일한 `listStyle`을 다시 적용했을 때 불필요한 로컬 오버라이드(`+` 표시)가 영구 잔류한다.
2. **블록 오버라이드 제거 (`text-edit-controller.ts` `_applyTextStyle`, line 4220~4330)**:
   - 프레임 또는 명명 스타일(`basePs`)과 동일한 `listStyle`을 블록에 적용할 때, `basePs.listStyle`과 깊은 비교로 동일하면 `arr[b].paragraphStyle.listStyle`을 삭제(`delete`)하여 `normalizeParagraphBlocks()`가 불필요한 `{}` 블록 엔트리를 남기지 않게 한다.
3. **Enter 복제 시 `startAt` 소거 (`run-map.ts` `spliceParagraphBlocks`, line 1101)**:
   - `template = cleanParagraphBlockStyle(arr[startBlock])`로 새 블록 스타일을 복제할 때, **`template.paragraphStyle?.listStyle?.startAt !== undefined`이면 복제본에서는 `startAt`만 제거**한다. 이를 누락하면 `startAt: 5`인 줄에서 Enter를 칠 때마다 다음 줄도 계속 `5.`로 고정된다.
   - 주의: 프레임 기본 `textFrame.paragraphStyle`이 아니라 블록 오버라이드(`paragraphs[startBlock]`)에 `listStyle`이 들어있는 경우뿐 아니라, 프레임 기본 `paragraphStyle.listStyle`에 `startAt`이 설정된 경우에도 2번째 블록부터는 `startAt`을 무시하거나 프레임 수준 `listStyle`에는 `startAt`을 두지 않도록(블록 전용 또는 1회성) 스펙을 명확히 지킨다. (권장: `startAt`은 명명 스타일이나 프레임 기본이 아닌 **블록 오버라이드(`ParagraphBlockStyle.paragraphStyle.listStyle.startAt`)에서만** 주로 사용되며, `spliceParagraphBlocks`가 복제 시 제거한다.)
4. **Undo / Redo 트랜잭션 경계**:
   - 빈 줄 Enter 탈출, offset 0 Backspace 목록 해제, `EditManager.indentList()`는 모두 `textContent` 또는 `paragraphs` 변이 전후로 기존 `TextEditController`의 히스토리 스냅샷(`paragraphs` 포함)과 함께 **단일 Undo 스텝**으로 기록되어야 한다. `paragraphs`만 변이하고 히스토리 푸시를 누락하면 `Ctrl+Z` 시 텍스트는 돌아오는데 목록 서식만 남는 불일치가 발생한다.

---

## 8. `@publix/layout-editor` UI 및 `@publix/dto` 연동

1. **피처 게이팅 (`packages/layout-editor/src/components/features/features.ts`)**:
   - `LayoutEditorFeatures`에 `lists?: boolean` 추가 (또는 기존 `styleAndColorEditing`과 분리해 명확히 제어).
   - `NEWSPAPER_PROFILE`: `lists: false`
   - `DTP_PROFILE` / `DEFAULT_FEATURES`: `lists: true`
2. **UI 컨트롤 (`TextStylePanel` & `TextStyleRibbonGroup`)**:
   - `text-style.ts`의 `ParagraphStyleSetting` / `DEFAULT_PARAGRAPH_STYLE_SETTING`에 `listStyle?: ListStyleConfig` 추가.
   - 리본/패널의 문단 영역에 다음 컨트롤 배치(`features.lists === true`일 때 노출):
     - **글머리 기호 토글 버튼** (`•` 기본)
     - **번호 매기기 토글 버튼** (`1.` 기본)
     - **목록 유형 드롭다운** (`•` / `1.` / `a.` / `A.` / `i.` / `I.` + `계층형 번호(1.1.)` 토글 + `시작 번호(startAt)` 입력)
     - **목록 수준 증가 / 감소 버튼** (`level +1` / `-1`)
     - **마커 정렬(`left`/`center`/`right`) 및 간격(`indentMm`/`gapMm`) 세부 설정** (패널/팝오버)
3. **명명 스타일 연동**:
   - `NamedStyleDialog`의 문단 스타일 편집에서도 `listStyle`을 설정할 수 있어 `"제목 1"`(`1.`), `"제목 2"`(`1.1.`) 같은 계층형 번호 스타일을 명명 스타일로 재사용할 수 있다.
4. **에이전트 DTO (`packages/dto/src/agent/tool-catalog.ts`)**:
   - `layout.text.style` 도구의 설명에 `paragraphStyle.listStyle` 파라미터 스펙을 문서화한다.

---

## 9. 구현 단계 및 검증 계획 (Acceptance Contract)

구현은 아래 4단계 순서로 진행하며, 각 단계마다 해당 테스트 파일이 신규 작성·통과되어야 완료로 인정한다.

### Phase 1: 스키마 · 상수 · 순수 번호 엔진
- **수정**: `paragraph-style.type.ts`, `text-line.type.ts`, `defaults.ts`, `style-resolver.ts`
- **신규**: `packages/layout-element/src/engine/list-numbering.ts`
- **테스트 (`packages/layout-element/src/engine/list-numbering.test.ts`)**:
  - `decimal`, `lower-alpha`(26진법 `z`→`aa`), `upper-alpha`, `lower-roman`, `upper-roman` 변환 검증
  - 연속 증가, 일반 문단/bullet 개입 시 리셋, `startAt` 리셋 및 하위 레벨 초기화 검증
  - `hierarchical: true` 다단계 조합(`1.` → `1.1.` → `1.2.` → `2.` → `2.1.`) 및 혼합 레벨 유형(`1.` → `1.a.`) 검증
  - `cleanParagraphBlockStyle` / `normalizeParagraphBlocks`에서 `listStyle` 없는 문단과 byte-identical 검증

### Phase 2: `TextFrameEngine` 기하 · 정렬 · 스레딩 · 캐시
- **수정**: `text-frame-engine.ts`, `paragraph-hash.ts`, `thread-engine.ts`
- **테스트 (`packages/layout-element/src/engine/text-frame-list.test.ts`)**:
  - `left`/`justify` 정렬 시 `slotWidthMm` 수직 내어쓰기, 긴 번호(`100.`) 자동 확장, `markerAlign`(`left`/`center`/`right`) x 좌표 수치 검증
  - `center`/`right` 정렬 시 `[마커 + gapMm + 첫 줄]` 동반 중앙/우측 정렬 x 좌표 수치 검증
  - 빈 문단(`""`)의 마커 생성, 이미지 오버랩 회피 시 마커 동반 이동 검증
  - `StoryData` 2프레임 스레딩 시 페이지 경계를 넘어 번호 연속성(`2.` → `3.`) 및 앞 프레임 편집 시 뒤 프레임 번호 갱신 검증

### Phase 3: DOM · Canvas · PDF 3대 출력 패리티
- **수정**: `column.element.ts`, `paragraph-canvas.ts`, `canvas.element.ts`, `paragraph-print.ts`
- **테스트**:
  - `packages/layout-element/src/engine/paragraph-print-list.test.ts`: `buildTextFramePrintPostData`가 마커 글자를 `PrintPostDataChar`에 포함하고 회전 프레임에서도 정확히 변환하는지 검증
  - `apps/pdf-gen/src/document-pdf/list-style.test.ts`: 생성된 PDF 스트림에 마커 문자열/텍스트 연산자가 포함되는지 검증
  - DOM/Canvas 렌더링 테스트 (`listMarker` 렌더 및 오버플로우 스킵 오프셋 불변 검증)

### Phase 4: 편집기 UX · `@publix/layout-editor` UI · 피처 게이팅
- **수정**: `run-map.ts`(`startAt` 복제 제거), `text-edit-controller.ts`(빈 줄 Enter 탈출, offset 0 Backspace 해제), `edit-manager.ts`(`indentList`), `features.ts`, `text-style.ts`, `text-style-panel.tsx`, `text-style-ribbon-group.tsx`, `tool-catalog.ts`
- **테스트**:
  - `packages/layout-element/src/edit/text-edit-list.test.ts`: Enter 승계(`startAt` 미복제)·빈 줄 Enter 탈출·Backspace 해제·마커 영역 클릭 커서 스냅 검증
  - `packages/layout-editor/src/components/text-style/text-style-list.test.tsx`: UI 토글, 레벨 증감, `NEWSPAPER_PROFILE` 비노출 게이팅 검증
