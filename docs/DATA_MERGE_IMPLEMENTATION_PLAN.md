# 데이터 병합(Data Merge) 구현 계획 (그린필드 에이전트 실행용 상세 설계서)

> **작성일:** 2026-12-15
> **대상 기능:** 데이터 병합(Data Merge) — 스프레드시트/DB 레코드를 문서의 빈칸(필드 자리표시자)에 채우는 기능 (Adobe InDesign "데이터 병합" 대응)
> **대상 패키지:** `packages/layout-element` (엔진 전용 — 호스트 UI·CSV 파싱·데이터 소스 저장은 범위 외)
> **기준 문서:** [`DTP_INDESIGN_GAP_ANALYSIS.md`](./DTP_INDESIGN_GAP_ANALYSIS.md) · [`RULES.md`](../RULES.md) · [`AGENTS.md`](../AGENTS.md) · `packages/layout-element/docs/MASTER_PAGE.md` (동적 텍스트 변수 선례)
> **최우선 원칙:** 모든 동작·옵션·예외·경계 사례는 **Adobe InDesign의 "데이터 병합(Data Merge)" 표준**을 최우선 기준으로 따른다. 구현 중 의문점이 발생하면 임의로 추측·축약하지 말고 InDesign의 실제 동작을 기준으로 결정한다.

---

## 0. 구현 에이전트 필수 행동 수칙 (MANDATORY)

그린필드 상태의 구현 에이전트는 작업 착수 전 아래 수칙을 **예외 없이** 숙지하고 준수해야 한다.

### 0.1 품질 및 설계 수칙

1. **근사 구현(Approximation) 절대 금지**:
   - 정규식 문자열 치환으로 필드를 대충 치환하거나, `content` 문자열을 직접 `String.replace`로 조작하는 등 **런 모델(원자 토큰)을 우회한 근사 구현을 금지**한다. 반드시 기존 `resolveContentVariables`의 런 단위 분기와 동일한 메커니즘으로 치환한다.
2. **최소 수정 덮어쓰기(Patch-over / Workaround) 금지**:
   - 기존 코드의 구조적 한계를 피하기 위해 임시 플래그·예외 분기·하드코딩을 덧붙여 덮어쓰지 않는다. 책임이 맞지 않으면 기존 코드를 정직하게 리팩터링한 뒤 기능을 얹는다.
3. **중복 구현 금지 (기존 유틸리티 재사용 필수)**:
   - 변수 치환: `packages/layout-element/src/engine/master-resolver.ts`의 `resolveContentVariables`/`canonicalizeVariablePlaceholder`를 **확장**한다 (신규 치환 함수를 별도로 만들지 않는다).
   - 페이지/프레임 복제: `packages/layout-element/src/utils/clone-layout-data.ts`의 `cloneFrameDataWithNewIds`를 **재사용**한다 (id 재발급 로직을 재구현하지 않는다).
   - id 발급: `packages/layout-element/src/utils/gen-uuid.ts`의 `genUUID`, `packages/layout-element/src/engine/page-engine.ts`의 `generateEngineId`.
   - 문단 블록 분리(빈 줄 제거용): `packages/layout-element/src/engine/document-walker.ts`의 문단 블록 분할 로직(`\n` 기준)과 동일한 규칙을 따른다 (중복 분할 로직 신설 금지 — 필요한 경우 기존 로직을 재사용 가능한 순수 함수로 추출).
   - 값 비교: `packages/layout-element/src/utils/value-equal.ts`의 `valueEqual` 또는 `page-engine.ts`의 `areStructuredValuesEqual`.
4. **리팩터링 수칙**:
   - `text-frame-engine.ts`·`document-engine.ts`·`master-resolver.ts`에 거대한 로직을 직접 누적하지 않는다. 병합 전용 순수 로직은 **독립 모듈 `src/engine/data-merge.ts`** 로 분리하고, 기존 resolver는 위임/분기만 수행한다.
5. **엔진-우선 & DOM–Node(`apps/pdf-gen`) 100% 패리티**:
   - 브라우저 DOM/Canvas 측정에 의존하는 로직을 금지한다. 모든 필드 치환·페이지 복제·빈 줄 제거는 `packages/layout-element/src/engine/`(DOM-free)에서 계산하고 `apps/pdf-gen`이 동일 결과를 소비한다.

### 0.2 `RULES.md` / `AGENTS.md` 코드 규약

- **TypeScript**: `strict: true`, **`any` 전면 금지** (`unknown` + 타입 가드), 명시적 반환 타입, `!` 최소화.
- **`exactOptionalPropertyTypes`**: 옵셔널 필드에 `undefined`를 직접 대입하지 않고 조건부 스프레드 `{ ...(v !== undefined && { key: v }) }`를 사용한다.
- **선언 스타일**: `type-first` (`interface`는 확장 시에만), `arrow-first` (호이스팅이 필요한 최상위 export 함수 제외), `createLogger('ContextName')` 사용(`console.log` 금지), 매직 넘버/문자열 상수화.
- **배럴(`index.ts`) 규약**: 디렉터리 내 모듈은 `index.ts`로만 집계한다. 일반 파일에서 타 모듈 심볼을 `export { X } from '...'` 형태로 패스스루 재수출하지 않는다 (`RULES.md#barrels`).
- **직렬화 Byte-Identity (`omit-when-*`)**: 신규 필드가 비어 있거나 기본값이면 직렬화 키를 생략(`omit-when-empty` / `omit-when-undefined`)해, **데이터 병합을 전혀 사용하지 않은 기존 CTS/DTP 문서의 JSON·렌더·PDF 출력이 단 1바이트도 변하지 않게** 유지한다.
- **패키지 변경 승인 및 검증**: `packages/layout-element/` 수정은 사용자 승인 후 착수하며, 각 Phase 완료 시 `pnpm tsc --noEmit` + 관련 `pnpm vitest run`을 실행해 0 에러를 확인한다. (`git commit`은 사용자 명시 요청 시에만 실행)

### 0.3 Undo/Redo · 오버랩 · PDF-Gen 불변식

1. **Undo/Redo**: 본 계획은 엔진 전용이다. 편집 레이어(`EditManager.insertTextVariable`의 `dataField` 확장, 리본/패널 UI)는 **호스트 범위**이며, 영속 데이터는 호스트가 `DocumentData`에 기록한다. 엔진 계층은 순수 함수·불변 반환만 제공하고 어떤 상태도 내부에 영속하지 않는다.
2. **오버랩(텍스트 회피) 정합성**: 데이터 필드 치환은 런의 `content`만 바꾸고 프레임 기하·오버랩 엔진 입력에는 관여하지 않는다. 기존 오버랩·스레딩·마스터 규칙을 그대로 따른다.
3. **PDF-Gen 패리티**: `resolveContentVariables`가 치환한 결과는 `TextFrameEngine._textContent`이며, `printPostData`는 이를 소비하므로 화면·PDF가 동일하다. 병합 출력(`mergeDocumentData`)은 새 `DocumentData`를 생성하므로 기존 `apps/pdf-gen` 경로에 그대로 주입 가능하다.

---

## 1. 인디자인 데이터 병합 → publix 매핑 및 설계 결정

### 1.1 인디자인 표준 동작 (Adobe 공식 문서 기준 — 검증 완료)

출처: Adobe HelpX "Merge data in InDesign" / "Data merge overview" / "Data source files overview" / "Merge records" (2026-06~07 기준).

| # | InDesign 표준 동작 | 비고 |
|---|---|---|
| 1 | 데이터 소스는 **쉼표(CSV)/탭(TXT)/세미콜론** 구분 텍스트 파일. 첫 행 = 필드명(열 헤더), 각 행 = 레코드 1건 | DB·엑셀 직접 연결이 아니라 **구분자 텍스트로 내보낸 파일**을 읽음 |
| 2 | 필드 자리표시자는 `«필드명»` (이중 꺾쇠). **반드시 데이터 병합 패널에서 삽입**, 직접 타이핑 불가 | 엔진 토큰으로 대응 |
| 3 | 이미지 필드는 열 이름 앞 `@` (예: `@Photo`), 값은 이미지 파일 경로 | 엔진 v1 범위 외 (§4) |
| 4 | **미리 보기**: 병합 없이 레코드별 실제 데이터로 치환·순회 | 라이브 해석 경로로 대응 |
| 5 | **병합**: 새 문서 생성. "Records Per Document Page" = **Single Record**(레코드 1건 = 페이지 1장) / **Multiple Records**(페이지당 N건, 라벨·카드) | `mergeDocumentData`로 대응 |
| 6 | **Remove Blank Lines For Empty Fields**: 빈 필드로만 이루어진 줄 제거 | `removeBlankLines` 옵션으로 대응 |
| 7 | 데이터 소스 **업데이트**: 소스 수정 후 필드 재로드 | 호스트 범위 (엔진은 순수 치환만) |
| 8 | **Export to PDF**: 중간 문서 없이 PDF 직접 생성 | 병합 결과 `DocumentData` → 기존 pdf-gen 경로 |

### 1.2 publix 대응 매핑

| InDesign | publix 엔진 |
|---|---|
| 데이터 소스(CSV/구분자 텍스트) | **호스트 소유** (CSV 파싱·레코드 저장은 엔진 밖). 엔진은 이미 파싱된 `DataRecord`만 소비 |
| 필드 `«필드명»` | `TextInlineData` 런: `variable: 'dataField'` + `dataFieldName: string` |
| 대상 문서 | `DocumentData` (필드 자리표시자를 포함한 템플릿) |
| 미리 보기 (레코드 순회) | 라이브 해석: `PageVariableContext.dataRecord` 주입 + `resolveContentVariables` 치환 |
| 병합 (Single/Multiple Records) | 순수 함수 `mergeDocumentData(template, records, options)` → 새 `DocumentData` |
| 빈 필드 빈 줄 제거 | `DataMergeOptions.removeBlankLines` |
| 이미지 필드 `@` | 범위 외 (§4 — 호스트가 `ImageData.url`을 레코드 값으로 설정) |

### 1.3 핵심 설계 결정 (확정)

- **D1. 토큰 모델 = A안**: `TextVariableKind` 유니온에 `'dataField'`를 추가하고, `TextInlineData`에 `dataFieldName?: string`을 추가한다. **필드명은 `content`가 아닌 별도 `dataFieldName` 필드에 저장**한다. 근거: `TextFrameEngine.extractData`(text-frame-engine.ts:8417-8422)가 모든 `variable` 런의 `content`를 `canonicalizeVariablePlaceholder(item.variable)`로 **덮어쓰므로**, 필드명을 `content`에만 넣으면 직렬화 시 소실된다. 필드명은 `canonicalizeVariablePlaceholder`가 건드리지 않는 별도 필드로 보존한다.
- **D2. 컨텍스트 = 기존 스레딩 재사용**: `PageVariableContext`에 `dataRecord?: DataRecord`를 추가한다. 이 문맥은 이미 `DocumentEngine._resolveMasterPages()` → `PageEngine.setMasterContext()` → `FrameEngine._getPageVariableContext()` → `TextFrameEngine.updateVariableContext()` 경로로 모든 텍스트 프레임에 전파되므로, **신규 스레딩을 만들지 않고** 데이터 레코드를 동일 경로에 얹는다. (`DataRecord = Record<string, string>`)
- **D3. 라이브 해석 = 단일 레코드 채우기/미리 보기**: 활성 레코드 1건을 `DocumentEngine`에 런타임 주입(`dataRecordContext` 세터)하면 `_resolveMasterPages()`가 각 페이지의 `varCtx.dataRecord`에 복사한다. `resolveContentVariables`는 `variable === 'dataField'` 런을 이 레코드 값으로 치환한다.
- **D4. 병합 = 순수 함수 (다중 레코드 복제)**: `mergeDocumentData(template, records, options)`는 새 `DocumentData`를 반환한다. 레코드별로 템플릿 페이지를 복제(`cloneFrameDataWithNewIds` 재사용)하고, `dataField` 런을 **평문으로 구체화(token 필드 제거)**한다. 페이지 번호/섹션 등 기존 변수 토큰은 유지(출력 문서에서도 자동 번호로 동작).
- **D5. 데이터 소스 소유권 = 호스트**: `DocumentData`에 `dataSource` 필드를 추가하지 않는다. 데이터 소스(CSV·필드 목록·레코드)는 호스트의 메타데이터/DB에 저장하고, 호스트가 (a) 미리 보기용 활성 레코드 1건, (b) 병합용 레코드 배열을 엔진에 전달한다. 엔진은 `DataRecord` 타입만 정의·소비한다.
- **D6. 병합 단위**: v1 병합 템플릿은 **단일 페이지 문서**(`template.pages.length === 1`)로 한정한다(레코드 단위 = `template.pages[0]`). `pages.length !== 1` 입력은 명시적 에러를 throw한다. (실제 InDesign은 Single Record 모드에서 다중 페이지 템플릿을 지원하나 v1에서는 범위 외로 둔다.) 또한 v1 `mergeDocumentData`는 문서 페이지 `children`(중첩 프레임·테이블 셀 포함) 내 `dataField`만 구체화하며, 마스터 페이지 슬롯 내부 `dataField`의 병합 구체화는 범위 외로 둔다(Phase 1 라이브 미리보기에서는 마스터 투영 프레임도 `PageVariableContext.dataRecord`로 정상 치환됨).

### 1.4 추적된 접점 (정확한 파일:라인)

| 접점 | 위치 | 역할 |
|---|---|---|
| `TextVariableKind` 정의 | `src/types/layout/master-page.type.ts:11` | 유니온에 `'dataField'` 추가 |
| `PageVariableContext` 정의 | `src/types/layout/master-page.type.ts:25-32` | `dataRecord?: DataRecord` 추가 |
| `TextInlineData.variable` | `src/types/layout/text/text-inline.type.ts:35, 54-57` | `dataFieldName?: string` 추가 + `AtomicInlineTokenFields`에 `dataFieldName` 포함 |
| `RunEntry` / `pickAtomicTokenFields` | `src/edit/run-map.ts:14-35, 116-125` | `dataFieldName` 보존 추가 (미반영 시 편집/런 분할 시 소실) |
| `resolveContentVariables` | `src/engine/master-resolver.ts:174-205` | `'dataField'` 분기 추가 |
| `canonicalizeVariablePlaceholder` | `src/engine/master-resolver.ts:211-220` | 시그니처에 `fieldName?` 추가 + `'dataField'` 분기 (`«필드명»`) |
| `insertTextVariable` 타입 가드 | `src/edit/text-edit-controller.ts:3985-3987`, `src/edit/edit-manager.ts:1428-1430` | `Record<TextVariableKind, string>` 캐스팅을 `PageVariableContext` 기준으로 수정 (`tsc --noEmit` 필수) |
| `extractData` 캐노니컬라이즈 호출 | `src/engine/text-frame-engine.ts:8417-8422` | 2번째 인자 `item.dataFieldName` 전달 |
| `updateVariableContext` 변경감지 | `src/engine/text-frame-engine.ts:7222-7239` | `dataRecord` 비교 추가 |
| `PageEngine.setMasterContext` 변경감지 | `src/engine/page-engine.ts:257-298` | `dataRecord` 비교 추가 |
| `DocumentEngine._resolveMasterPages` varCtx 산출 | `src/engine/document-engine.ts:1139-1181` | `dataRecord` 주입 |
| `DocumentEngine.masterVariableContext` 세터 선례 | `src/engine/document-engine.ts:280-283` | `dataRecordContext` 세터 추가 위치 |
| `extractPlainParagraphText` 시그니처 | `src/engine/document-walker.ts:92-111` | `variableCtx` 타입에 `dataRecord` 반영 |
| 프레임 복제 유틸 (재사용) | `src/utils/clone-layout-data.ts:37-50` | 병합 페이지 복제 시 `cloneFrameDataWithNewIds` 재사용 |
| id 발급 | `src/utils/gen-uuid.ts` / `src/engine/page-engine.ts:45-54` | 병합 복제 시 새 id 발급 |

---

## 2. 작업 단위 (Work Units)

> 각 WU는 **원자적**이며, 하나의 파일(또는 한 파일의 한 응집 변경)을 완료 단위로 삼는다. 순서대로 진행하고, 각 WU 완료 시 §3의 해당 검증을 통과한 뒤 다음으로 넘어간다.

### Phase 1 — 핵심 토큰 · 컨텍스트 · 라이브 해석 (단일 레코드 채우기/미리 보기)

#### WU-DM-1: 데이터 병합 타입 정의 + 토큰 모델

- **파일:**
  - [NEW] `packages/layout-element/src/types/layout/data-merge.type.ts`
  - [MODIFY] `packages/layout-element/src/types/layout/master-page.type.ts`
  - [MODIFY] `packages/layout-element/src/types/layout/text/text-inline.type.ts`
  - [MODIFY] `packages/layout-element/src/types/layout/index.ts` (배럴: `data-merge.type` 재수출)
  - [MODIFY] `packages/layout-element/src/types/index.ts` (상위 배럴에 `data-merge.type` 반영 여부 확인 후 필요 시)

- **정확한 타입 정의 (신규 파일):**

```typescript
// packages/layout-element/src/types/layout/data-merge.type.ts
/**
 * 데이터 병합 레코드 1건 — 필드명 → 문자열 값.
 * 필드가 없거나 값이 비어 있으면 해석 시 빈 문자열('')로 폴백한다.
 */
export type DataRecord = Record<string, string>;

/**
 * 데이터 병합 옵션.
 *
 * - `recordsPerPage: 'single'` (기본) — 레코드 1건당 페이지 1장 (폼레터/메일머지)
 * - `recordsPerPage: number` — 페이지당 N건 (라벨/카드 타일링)
 * - `removeBlankLines` — 빈 필드로만 이루어진 줄 제거 (InDesign "Remove Blank Lines For Empty Fields")
 */
export type DataMergeOptions = {
  /** 'single' = 레코드당 1페이지. number N = 페이지당 N레코드. 기본 'single'. */
  recordsPerPage?: 'single' | number;
  /** 빈 필드만으로 구성된 줄 제거. 기본 false. */
  removeBlankLines?: boolean;
};
```

- **`master-page.type.ts` 변경:**

```typescript
import type { DataRecord } from "./data-merge.type";

// line 11 확장:
export type TextVariableKind = 'pageNumber' | 'pageCount' | 'sectionName' | 'dataField';

// PageVariableContext에 추가 (line 25-32):
export type PageVariableContext = {
  pageNumber: string;
  pageCount: string;
  sectionName: string;
  /**
   * 현재 페이지에 바인딩된 데이터 병합 레코드. omit-when-undefined.
   * 지정 시 `variable: 'dataField'` 런을 이 레코드 값으로 치환한다.
   * 지정되지 않으면(`undefined`) 데이터 필드 런은 자리표시자 상태를 유지한다.
   */
  dataRecord?: DataRecord;
};
```

- **`text-inline.type.ts` 변경:**

```typescript
// TextInlineData에 추가 (variable 필드 옆):
  /**
   * 데이터 병합 필드명 (열 이름). `variable === 'dataField'`일 때만 의미를 가진다.
   * omit-when-undefined. `content`는 표시용 자리표시자로만 쓰이고,
   * 필드의 정체성은 이 필드가 보존한다 (extractData의 캐노니컬라이즈가 content를 덮어써도 유지).
   */
  dataFieldName?: string;
```

- **`index.ts` 배럴**: `export * from './data-merge.type';` 추가. `data-merge.type.ts`가 `master-page.type.ts`에 import되므로 순환 import가 생기지 않는지 확인한다 — `data-merge.type.ts`는 다른 레이아웃 타입을 import하지 않는 **독립 타입 모듈**로 유지한다 (순환 방지).

- **원자 토큰 판정 및 필드 보존 (`AtomicInlineTokenFields` · `run-map.ts`)**:
  - `hasAtomicTokenFields`는 `variable !== undefined`를 이미 검사하므로 `variable: 'dataField'` 런은 원자 토큰으로 판정된다.
  - **단, 필드 보존은 별개다.** `TextInlineData`에 추가된 `dataFieldName`은 `AtomicInlineTokenFields` (`text-inline.type.ts:54-57`) 및 `RunEntry`·`pickAtomicTokenFields` (`src/edit/run-map.ts:14-35, 116-125`)에 **반드시 포함**해야 한다. 누락 시 `runMapFromContent`·런 분할/병합·스타일 편집 과정에서 `dataFieldName`이 소실된다.

- **검증:** `packages/layout-element/src/types/layout/data-merge.type.test.ts` — `DataRecord`/`DataMergeOptions`/`PageVariableContext.dataRecord`/`TextVariableKind` 타입이 컴파일되는지, `dataFieldName`이 `omit-when-undefined`로 직렬화에서 생략되는지(런 데이터 라운드트립) 확인.

#### WU-DM-2: `PageVariableContext.dataRecord` 변경감지 갱신

- **파일:**
  - [MODIFY] `packages/layout-element/src/engine/page-engine.ts` (`setMasterContext` 257-298)
  - [MODIFY] `packages/layout-element/src/engine/text-frame-engine.ts` (`updateVariableContext` 7222-7239)

- **구현 상세:**
  1. `PageEngine.setMasterContext`의 `ctxChanged` 비교에 `dataRecord` 추가 (현재 263-266이 `pageNumber/pageCount/sectionName`만 비교). `dataRecord`는 객체이므로 **얕은 비교**로 판정한다. 기존 `areStructuredValuesEqual`(page-engine.ts 내) 또는 `valueEqual`을 재사용해 `prevCtx?.dataRecord`와 `variableContext.dataRecord`를 비교한다.
  2. `TextFrameEngine.updateVariableContext`의 조기 반환 비교(7224-7228)에 동일한 `dataRecord` 얕은 비교를 추가한다. **비교 로직이 두 곳에서 중복되지 않도록**, `dataRecord` 비교 헬퍼는 `data-merge.ts`(또는 `master-resolver.ts`)의 단일 순수 함수로 추출한다.

```typescript
// src/engine/data-merge.ts (WU-DM-6에서 본격 구현, 여기서는 헬퍼만 선점)
export const dataRecordsEqual = (a: DataRecord | undefined, b: DataRecord | undefined): boolean => {
  if (a === undefined || b === undefined) return a === b;
  const ak = Object.keys(a);
  const bk = Object.keys(b);
  if (ak.length !== bk.length) return false;
  return ak.every((k) => a[k] === b[k]);
};
```

- **검증:** 기존 `master-page.test.ts`·`master-edit.test.ts` 회귀 통과. `dataRecord`가 없는 기존 문서는 `dataRecordsEqual(undefined, undefined) === true`로 기존 동작과 byte-identical해야 한다.

#### WU-DM-3: `resolveContentVariables` `'dataField'` 분기 + 캐노니컬라이즈 확장

- **파일:**
  - [MODIFY] `packages/layout-element/src/engine/master-resolver.ts`
  - [MODIFY] `packages/layout-element/src/engine/text-frame-engine.ts` (8417-8422 호출부)
  - [MODIFY] `packages/layout-element/src/engine/document-walker.ts` (92-111)

- **`resolveContentVariables` 변경 (master-resolver.ts:174-205):**

```typescript
export const resolveContentVariables = (
  content: string | (string | TextInlineData)[] | undefined,
  ctx: PageVariableContext | undefined,
): string | (string | TextInlineData)[] | undefined => {
  if (content === undefined || typeof content === 'string' || ctx === undefined) {
    return content;
  }
  // hasVariable fast-path는 기존 유지 (variable !== undefined 감지)
  // ...
  return content.map((item) => {
    if (typeof item !== 'object' || item === null || item.variable === undefined) {
      return item;
    }
    if (item.variable === 'dataField') {
      // 활성 레코드가 없으면 자리표시자를 유지한다 (InDesign 미리보기 OFF와 동일).
      const record = ctx.dataRecord;
      if (record === undefined) return item;
      return { ...item, content: record[item.dataFieldName ?? ''] ?? '' };
    }
    const resolved =
      item.variable === 'pageNumber'
        ? ctx.pageNumber
        : item.variable === 'pageCount'
          ? ctx.pageCount
          : ctx.sectionName;
    return { ...item, content: resolved };
  });
};
```

  - **주의**: `ctx.dataRecord === undefined`(활성 레코드 없음)와 `record[field] === ''`(빈 값)을 구분한다. 전자는 런을 그대로(자리표시자 유지), 후자는 빈 문자열로 치환한다.

- **`canonicalizeVariablePlaceholder` 변경 (master-resolver.ts:211-220):**

```typescript
export const canonicalizeVariablePlaceholder = (
  kind: TextVariableKind,
  fieldName?: string,
): string => {
  switch (kind) {
    case 'pageNumber': return '#';
    case 'pageCount': return '##';
    case 'sectionName': return '§';
    case 'dataField': return fieldName ? `«${fieldName}»` : '';
  }
};
```

  - InDesign 표준에 맞춰 데이터 필드 자리표시자는 이중 꺾쇠(`«필드명»`)로 표기해 미리보기 OFF 상태에서 일반 본문 텍스트와 시각적으로 구분되도록 한다.

- **편집 레이어 타입 정합성 수정 (`text-edit-controller.ts:3985-3987`, `edit-manager.ts:1428-1430`)**:
  - 두 위치 모두 `variableContext?: Record<TextVariableKind, string>`로 캐스팅하고 `variableContext?.[kind]`로 접근하고 있다. `TextVariableKind`에 `'dataField'`가 추가되면 `PageVariableContext`와 불일치하므로 `PageVariableContext` 타입을 직접 사용하고 `'dataField'`일 때는 `canonicalizeVariablePlaceholder`를 사용하도록 분기하여 `tsc --noEmit` 오류를 방지한다.

- **`extractData` 호출부 변경 (text-frame-engine.ts:8417-8422):**

```typescript
return rawContent.map((item) => {
  if (typeof item === 'object' && item !== null && item.variable !== undefined) {
    return { ...item, content: canonicalizeVariablePlaceholder(item.variable, item.dataFieldName) };
  }
  return item;
});
```

  - 기존 `pageNumber/pageCount/sectionName` 런은 `item.dataFieldName`이 `undefined`이므로 `canonicalizeVariablePlaceholder(kind, undefined)`가 기존 `#/##/§`를 그대로 반환 → **byte-identity 유지**.

- **`document-walker.ts` 변경 (extractPlainParagraphText):** `variableCtx` 파라미터 타입을 `PageVariableContext`(또는 `{ pageNumber; pageCount; sectionName; dataRecord? }`)로 확장하고, `resolveContentVariables` 호출 시 `dataRecord`가 전달되도록 한다. 데이터 필드 런이 평문 추출(찾기/바꾸기 등)에서도 올바르게 치환되게 한다.

- **검증:** `packages/layout-element/src/engine/master-resolver.test.ts`(신규 또는 기존 확장) — (a) `dataField` 런이 `ctx.dataRecord` 값으로 치환, (b) 레코드 없음→자리표시자 유지, (c) 빈 필드→빈 문자열, (d) `pageNumber/pageCount/sectionName` 기존 동작 회귀.

#### WU-DM-4: `DocumentEngine` 활성 레코드 주입

- **파일:**
  - [MODIFY] `packages/layout-element/src/engine/document-engine.ts`

- **구현 상세:**
  1. `DocumentEngine`에 private 필드 `private _dataRecordContext: DataRecord | undefined = undefined;` 추가.
  2. public 세터 `set dataRecordContext(record: DataRecord | undefined) { this._dataRecordContext = record; }` 추가 (선례: `masterVariableContext` 세터, 280-283).
  3. `_resolveMasterPages()`(1139-1181)에서 `varCtx` 산출 후, **마스터 편집 뷰가 아닐 때** 활성 레코드를 주입한다:

```typescript
const varCtx: PageVariableContext = overrideCtx ?? {
  pageNumber: String(effNum),
  pageCount: String(this._pageEngines.length),
  sectionName: effectiveSections[i] ?? '',
};
// 마스터 편집 뷰(overrideCtx 존재)에서는 데이터 필드를 해석하지 않는다 (InDesign 패리티).
if (overrideCtx === undefined && this._dataRecordContext !== undefined) {
  varCtx.dataRecord = this._dataRecordContext;
}
```

  - `overrideCtx`는 `PageVariableContext` 전체를 교체하는 마스터 뷰 오버라이드이므로, `overrideCtx !== undefined`일 때는 `dataRecord`를 주입하지 않는다(마스터 뷰에서 데이터 필드는 자리표시자로 보임).
  4. `_resolveMasterPages` 외 다른 `varCtx` 산출 지점(예: `document-walker`/노트 번호 등)이 있다면 `dataRecord` 누락 여부를 점검한다 — 단, `dataRecord`는 **텍스트 프레임 콘텐츠 치환 전용**이므로 `resolvePageEffectiveNumbers`/`resolvePageEffectiveSections` 기반 경로에는 관여하지 않는다.

- **검증:** `packages/layout-element/src/engine/document-engine.test.ts`(신규 또는 기존 확장) — 활성 레코드 주입 시 각 페이지 `variableContext.dataRecord`가 해당 레코드를 참조하고, `dataField` 런이 치환된 `_textContent`를 산출하는지. 마스터 편집 뷰에서는 `dataRecord`가 주입되지 않는지.

#### WU-DM-5: Phase 1 통합 검증 (byte-identity + 라운드트립)

- **파일:**
  - [NEW] `packages/layout-element/src/engine/data-merge.test.ts` (Phase 1 범위만)
- **검증 항목:**
  1. 데이터 병합 미사용 기존 CTS 문서 fixture의 `JSON.stringify(normalizeDocumentData(doc))`·`extractData`·`printPostData`가 변경 전과 **1바이트도 다르지 않음** (byte-identity 고정).
  2. `dataField` 런의 직렬화 라운드트립: `content`가 `canonicalizeVariablePlaceholder('dataField', fieldName)`로 저장되고, `dataFieldName`이 보존된다.
  3. 활성 레코드 주입 → 치환 → 해제 시 원본 `_rawTextContent`(자리표시자)가 소실되지 않는다.

---

### Phase 2 — 병합 출력 (순수 함수, 다중 레코드 복제)

#### WU-DM-6: `resolveRecordContent` (레코드별 필드 구체화 + 빈 줄 제거)

- **파일:**
  - [NEW] `packages/layout-element/src/engine/data-merge.ts`
  - [MODIFY] `packages/layout-element/src/engine/index.ts` (배럴: `data-merge` 재수출)

- **구현 상세 (DOM-free):**

```typescript
import type { DataRecord, DataMergeOptions } from "@/types/layout/data-merge.type";
import type { TextInlineData } from "@/types";

/**
 * 런 배열의 `dataField` 토큰을 레코드 값으로 구체화한다.
 * 구체화된 런은 평문 런이 되며(`variable`/`dataFieldName` 제거), 이후 렌더 시 더 이상
 * 치환되지 않는다 (InDesign 병합 출력의 "실제 데이터"와 동일).
 * `pageNumber`/`pageCount`/`sectionName` 등 기존 변수 토큰은 그대로 유지한다.
 */
export const resolveRecordContent = (
  content: string | (string | TextInlineData)[] | undefined,
  record: DataRecord,
  options?: { removeBlankLines?: boolean },
): string | (string | TextInlineData)[] | undefined => {
  // 1. 토큰 구체화
  const resolved: string | (string | TextInlineData)[] =
    typeof content === 'string' || content === undefined
      ? (content as string)
      : content.map((item) => {
          if (typeof item !== 'object' || item === null || item.variable !== 'dataField') {
            return item;
          }
          const { variable: _v, dataFieldName: _d, ...rest } = item;
          return { ...rest, content: record[item.dataFieldName ?? ''] ?? '' };
        });

  // 2. 빈 줄 제거 (선택)
  if (options?.removeBlankLines && Array.isArray(resolved)) {
    return removeBlankLines(resolved);
  }
  return resolved;
};
```

  - **빈 줄 제거(`removeBlankLines`)** 는 독립 순수 함수로 분리한다. 실제 InDesign의 **"Remove Blank Lines For Empty Fields"** 표준에 맞춰 다음 규칙을 엄격히 따른다:
    1. **원본 문단 블록에 `variable === 'dataField'` 토큰이 1개 이상 포함되어 있었고**, 치환 후 해당 블록의 평문(정적 텍스트 및 치환된 필드 값)이 비어 있는 경우에만 그 문단 블록을 제거한다.
    2. **원래 데이터 필드가 전혀 없던 빈 문단(예: 문단 사이 간격용 의도적 빈 줄 `\n\n`)은 절대 제거하지 않는다.**
    3. 블록 내에 정적 텍스트(예: `"Tel: «Phone»"`)가 남아 있으면 `Phone`이 빈 값이어도 해당 줄을 유지한다.
    4. 런이 `\n`을 포함할 수 있으므로 `document-walker.ts`의 `splitInlineContentIntoBlocks` 규칙을 재사용/확장하여 런 경계·스타일을 보존한 채 블록 단위로 판정 후 재결합한다. (단, 치환 **전** 블록별 `dataField` 포함 여부를 먼저 기록한 뒤 치환·제거를 수행해야 원래 빈 줄과 구분된다.)

```typescript
export const removeBlankLines = (
  content: (string | TextInlineData)[],
): (string | TextInlineData)[] => {
  // 문단 블록 분할(런을 \n 기준으로 분해) → 블록별 비어있음 판정 → 빈 블록 제거 → 재결합.
  // document-walker.ts의 블록 분할과 동일 규칙. 구현 상세는 해당 로직을 재사용/추출.
};
```

- **검증:** `packages/layout-element/src/engine/data-merge.test.ts` — (a) `dataField` 런 → 평문 런으로 구체화(token 필드 제거), (b) `pageNumber` 런 유지, (c) `removeBlankLines`: 빈 필드 라인 제거, 정적 텍스트가 섞인 라인 유지, 스타일 런 보존.

#### WU-DM-7: `mergeDocumentData` — `recordsPerPage: 'single'` (페이지 복제 + ID 재발급)

- **파일:**
  - [MODIFY] `packages/layout-element/src/engine/data-merge.ts`

- **구현 상세 (DOM-free):**

```typescript
import type { DocumentData, PageData, FrameData } from "@/types";
import { cloneFrameDataWithNewIds } from "@/utils/clone-layout-data";
import { genUUID } from "@/utils/gen-uuid";

/**
 * 템플릿 문서를 레코드 배열로 병합해 새 문서를 생성한다.
 *
 * - 'single' (기본): 레코드 1건 = 페이지 1장. 템플릿 `pages[0]`을 레코드 단위로 사용.
 *   각 레코드마다 템플릿 페이지를 복제(id 재발급)하고 `dataField` 토큰을 구체화한다.
 * - 페이지 레벨 참조(masterId/overriddenMasterFrameIds/detachedMasterFrameIds/guides/lockups)는
 *   복제본에서 원본과의 id 충돌을 피하도록 정리한다 (gap analysis §4.2의 규칙과 동일).
 *
 * v1 제약: 템플릿은 단일 페이지(`pages.length === 1`)여야 한다. 다중 페이지 템플릿은 범위 외.
 */
export const mergeDocumentData = (
  template: DocumentData,
  records: DataRecord[],
  options?: DataMergeOptions,
): DocumentData => {
  const recordsPerPage = options?.recordsPerPage ?? 'single';
  // 'single' 경로 (Phase 2a). number 경로는 WU-DM-8.
  // ...
};
```

  - **페이지 복제 규칙 (honest — 근사 금지):**
    1. 입력 검증 및 레코드 단위: `template.pages.length !== 1`이면 명시적 에러를 throw한다(D6). `records.length === 0`이면 `{ ...template, pages: [] }`를 반환한다. 레코드 단위 = `template.pages[0]`. 각 레코드 `i`마다 템플릿 페이지를 복제한다.
    2. 페이지 자체 id는 `genUUID()`로 새 발급. `pageNumber`는 `auto`(미저장) 유지 — 출력 문서에서 `resolvePageEffectiveNumbers()`가 순서대로 재산출한다.
    3. `children`의 각 `FrameData`는 `cloneFrameDataWithNewIds`로 깊은 복제(모든 자손 id 재발급)한다. `resolveRecordContent`는 **최상위 프레임뿐 아니라 중첩 `FrameData[]` 및 `TableData`의 `rows[].cells[].children` 내부 `TextFrameData`까지 재귀 순회**하여 적용한다.
    4. 페이지 레벨 참조 정리: 복제본에서 `masterId`·`overriddenMasterFrameIds`·`detachedMasterFrameIds`·`marginOverridden`·`guides`·`lockups` 중 **id를 참조하는 필드**는 원본 마스터/프레임 id와의 충돌을 피하도록 처리한다. 정확한 규칙은 `DTP_INDESIGN_GAP_ANALYSIS.md` §4.2의 `duplicatePage` 요구(내부 프레임 ID 재발급, 마스터 override/detach 상태 정리, 스레드 분리)를 따른다. 스레드(`stories`) 및 마스터 슬롯 내 `dataField` 구체화는 v1 범위 외로 명시한다.
    5. 문서 레벨: `paragraphStyle`/`textStyle`/`styles`/`colors`/`masters` 등 템플릿의 공유 자산은 그대로 유지한다. `pages`는 병합된 페이지 배열로 교체한다. `lockups`·`stories` 등 id 참조 레지스트리는 병합 출력에서 **재매핑하거나 제거**하되, v1은 단일 페이지·비스레드 템플릿 전제로 그 처리 범위를 명확히 한다.
  - **결과**: `records.length`개의 페이지를 가진 단일 `DocumentData` 반환.

- **검증:** `packages/layout-element/src/engine/data-merge.test.ts` — (a) 레코드 3건 → 페이지 3장, (b) 각 페이지의 `dataField` 런이 해당 레코드 값으로 구체화·평문화, (c) 복제 페이지의 모든 자손 id가 원본과 중복되지 않음, (d) `pageNumber` 토큰은 유지, (e) 원본 템플릿 데이터 불변.

#### WU-DM-8: `mergeDocumentData` — `recordsPerPage: number` (라벨/카드 타일링)

> **고위험 단위.** 페이지당 N건의 레코드를 격자 타일로 배치하는 것은 InDesign "Multiple Records" 대응이며, 레코드 단위 프레임을 페이지 격자에 정렬하는 별도 기하 로직이 필요하다. (실제 InDesign은 페이지당 개수 `N`을 고정 지정하는 대신, 템플릿 프레임 바운딩 박스와 페이지 여백·행/열 간격·배치 순서(`Rows First` / `Columns First`)로부터 페이지당 수용 개수를 자동 산출한다.) Phase 2a(WU-DM-7)와 독립적으로 진행하고, 기하 요구가 명확하지 않으면 **별도 후속 계획으로 분리**한다.

- **파일:**
  - [MODIFY] `packages/layout-element/src/engine/data-merge.ts`

- **구현 상세 (개요 — 상세는 착수 전 확정):**
  1. 레코드 단위(템플릿 `pages[0]`의 콘텐츠)를 페이지 격자(`columns × rows`)에 타일로 배치한다. 여백·간격·행/열 순서는 InDesign "Multiple Records"의 옵션(margins, spacing, row/column order)을 따른다.
  2. 타일 배치는 mm 좌표 연산(엔진-우선)으로 수행하며, `FrameEngine`/`PageEngine` 기하 규칙(static/absolute 배치)을 재사용한다.
  3. 각 타일의 자손 id는 `cloneFrameDataWithNewIds`로 재발급한다.
  - **범위 주의**: 이 단위는 기하 레이아웃 엔진(`align-distribute.ts`·`page-engine.ts` 배치)과의 상호작용이 크다. v1 MVP에서는 `recordsPerPage: 'single'`(WU-DM-7)을 우선 완성하고, 타일링은 **별도 승인·계획** 후 착수한다.

---

## 3. 단계별 완료 검증 체크리스트

각 Phase 종료 시 그린필드 에이전트는 아래 명령을 **직접 실행**하고 모든 항목이 0 에러로 통과함을 확인한 뒤 다음 Phase로 넘어간다.

1. **엔진 순수성 검증**: `packages/layout-element/src/engine/` 내 신규/변경 파일에 `window`, `document`, `HTMLElement` 참조가 0건인지 확인 (`pnpm run verify:engine-dom-free` 실행).
2. **타입 체크 및 토폴로지 프리플라이트**:
   - `packages/layout-element`: `pnpm tsc --noEmit`
   - (소비처 회귀) `apps/pdf-gen`: `apps/pdf-gen`은 `layout-element`의 `dist/` (`exports["./engine"]`)를 소비하므로, 사용자 승인 하에 `packages/layout-element`에서 `pnpm build`를 선행한 뒤 `apps/pdf-gen`에서 `pnpm tsc --noEmit`을 실행한다(빌드 승인 전에는 `apps/pdf-gen` 검증 보류로 보고).
3. **단위·통합 테스트**:
   - 각 WU에 명시된 신규 테스트 파일 전부 존재 및 `pnpm vitest run {path}` PASS
   - 기존 회귀: `pnpm vitest run` (특히 `master-page.test.ts`·`master-edit.test.ts`·`master-resolver` 관련) 0건 확인.
4. **Byte-Identity 검증**: 데이터 병합을 전혀 사용하지 않은 기존 CTS 문서 fixture의 `JSON.stringify(normalizeDocumentData(doc))`·`extractData`·`printPostData` 결과가 변경 전과 1바이트도 다르지 않음을 테스트로 고정.

---

## 4. 명시적 범위 제외 / 후속 과제 / 구현 완료 항목

1. **호스트 UI·CSV 파싱·데이터 소스 저장 (범위 외)**: 데이터 병합 패널, CSV/구분자 텍스트 파싱, 데이터 소스의 DB·메타데이터 저장, "데이터 소스 업데이트" UI는 호스트(`apps/cts/layout` 또는 향후 DTP 호스트) 영역이다. 엔진은 `DataRecord` 타입과 순수 함수만 제공한다.
2. **이미지 필드(`@Photo`) (범위 외)**: InDesign의 `@` 접두 이미지 필드는 엔진 범위에서 제외한다. 호스트가 `ImageData.url`을 레코드 값(파일 경로)으로 직접 설정하면 동일 효과를 낼 수 있으므로, 엔진에 이미지 전용 토큰을 추가하지 않는다.
3. **다중 페이지 템플릿 및 마스터 슬롯 내 `dataField` 병합 (구현 완료 — 2026-12-15)**:
   - `mergeDocumentData` `'single'` 모드가 레코드당 템플릿 전체 페이지를 복제한다.
   - `resolvePageContentForRecord`가 `collectEffectiveMasterFramesForSlot` + `resolvePageSlotPosMap`으로 마스터 프레임을 투영(`overriddenMasterFrameIds`/`detachedMasterFrameIds` 억제)하고 `dataField` 구체화 후 마스터 마커를 재귀 제거해 페이지 `children`(`underlay` → `own` → `overlay`)에 베이킹한다.
4. **스레드(`stories`) 병합 및 오버셋 리포트 (구현 완료 — 2026-12-15)**:
   - `cloneFrameDataWithNewIds(frame, remap)`의 ID 리매핑 맵을 활용해 `cloneStoriesForRecord`가 레코드별 `StoryData.id` 재발급, `textFrameIds` 리매핑, `story.content` 구체화 및 `story.paragraphs` 재정렬을 수행한다.
   - `src/engine/overset-report.ts`의 `detectOversetText`가 실제 조판 후 `TextFrameEngine.overflow`를 집계해 오버셋 리포트를 반환한다.
5. **타일링(`recordsPerPage: number`) (구현 완료 — 2026-12-15, WU-DM-8)**:
   - `DataMergeOptions.tileColumns`(기본 `ceil(√N)`)·`tileSpacing`(mm, 기본 `0`) 기반으로 템플릿 단일 페이지 콘텐츠를 `tileColumns × tileRows` 그리드 래퍼 프레임에 배치한다(고정 N개/페이지).
6. **패키지 변경 승인**: `packages/layout-element/`는 다수 앱이 공유하는 핵심 엔진이므로, 착수 전 사용자 승인이 필요하다(`AGENTS.md` "Require approval for `packages/layout-element/`").

---

## 5. 구현 검증 및 수정 로그 (Verification & Fix Log)

> **검증 일자:** 2026-12-15
> **검증 주체:** `verification-specialist` (3차에 걸친 코드·아키텍처·회귀 전수 검증)

### 5.1 1차 검증 발견 및 수정 내역

| 등급 | 대상 파일 | 발견 내용 | 수정 내역 |
|---|---|---|---|
| Critical | `src/engine/data-merge.ts` (`removeBlankLines`) | `origBlocks`/`subBlocks` 별도 분할 후 단일 인덱스 순회로 다중 줄 `dataField` 값(`\n` 포함) 시 인덱스 불일치·후행 블록 탈락 발생. `kept.length > 0` 조건으로 선행 의도적 빈 줄(`['\n', 'Hello']`) 유실. | 비-`dataField` 항목의 `\n`만 블록 경계로 삼아 원본/치환본을 동기 순회하는 `buildMergeBlocks` 도입, `keptBlockCount > 0` 기반 개행 결합, 빈 런 필터링 및 `verify:engine-dom-free` 준수(`.runs`) 적용. |
| Critical | `src/engine/data-merge.ts` (`mergeDocumentData`) | 복제 페이지에 `sourcePage.pageNumber` 잔존(`auto` 규칙 위배), `sourcePage.guides` 얕은 복사로 `guide.id` 중복, `lockups`·`frame.lockupId`·`stories`·`tableStories` 댕글링 참조 잔존. | `pageNumber`·`stories` 제거, `guides` 항목별 `genUUID()` 재발급, `template.lockups`/`stories`/`tableStories` 및 `stripLockupIdsFromFrame`으로 프레임 트리 `lockupId` 정리. |
| Major | 테스트 파일 누락 | 계획서 §3.3 명시 테스트 파일 3건(`data-merge.type.test.ts`, `master-resolver.test.ts`, `document-engine.test.ts`) 미생성 및 `data-merge.test.ts` 경계 케이스(마스터 뷰 제외, 미리보기 ON→OFF, 중첩 프레임/테이블 셀, 스타일 보존, byte-identity) 누락. | 누락된 3개 테스트 파일 신규 작성 및 `data-merge.test.ts` 확장. |
| Minor | `src/engine/text-frame-engine.ts` | `_contents` 런 빌더에서 `dataFieldName` 복사 누락. | `curRun` 조립 시 `dataFieldName` 포함 추가. |
| Minor | `src/engine/endnote-sync.ts` | `areInlineItemsEqual`에서 `dataFieldName` 비교 누락. | `itemA.dataFieldName !== itemB.dataFieldName` 비교 추가. |
| Minor | `src/edit/edit-manager.ts` | `_insertInlineTokenInDocument` `tokenFields` 타입이 수동 `Pick`으로 `dataFieldName` 누락. | `Partial<AtomicInlineTokenFields & Pick<TextInlineData, "characterStyleName">>`로 통합. |
| Minor | `src/engine/data-merge.ts` | `resolveFrameTreeContent`에서 `content === undefined`일 때 `undefined` 직접 대입, `dataRecordsEqual`의 `a === b` fast-path 누락. | `content === undefined` 조기 반환 가드 및 `if (a === b) return true;` 추가. |
| Nitpick | `src/engine/master-resolver.ts` | `'«'` / `'»'` 매직 문자열 직접 사용. | `DATA_FIELD_PLACEHOLDER_OPEN` / `DATA_FIELD_PLACEHOLDER_CLOSE` 상수 추출. |

### 5.2 2차·3차 검증 발견 및 수정 내역

| 등급 | 대상 파일 | 발견 내용 | 수정 내역 |
|---|---|---|---|
| Major | `src/engine/data-merge.ts` (`resolveFrameTreeContent`) | `removeBlankLines`로 빈 필드 문단 제거 또는 다중 줄 `dataField` 값(`\n` 포함) 확장 시 `TextFrameData.paragraphs` 배열 인덱스가 어긋나 후속 문단 스타일이 밀리는 결함 발견. | `remapParagraphBlocks` 헬퍼를 추가해 삭제된 블록의 스타일은 제거하고 다중 줄 분할 블록에는 원래 `paragraphs[i]`를 확장 적용한 뒤 `normalizeParagraphBlocks`로 정규화(`omit-when-empty`). `data-merge.test.ts`에 검증 테스트 추가. |
| Clean | 3차 최종 감사 | `buildMergeBlocks`·`remapParagraphBlocks`·`TextData`·후행 개행 등 경계 조건 재감사 결과 **Critical / Major / Minor 0건**. | — |

### 5.3 후속 과제(다중 페이지·타일링·마스터 베이킹·스레드/오버셋) 4차·5차 검증 및 수정 내역

| 등급 | 대상 파일 | 발견 내용 | 수정 내역 |
|---|---|---|---|
| Critical | `src/engine/data-merge.ts` (`buildTiledPages`) | 타일 내부에 마스터 프레임을 베이킹했음에도 출력 페이지에서 `masterId`·`overriddenMasterFrameIds`·`detachedMasterFrameIds`·`marginOverridden`을 제거하지 않아 레이아웃 시 마스터가 이중 투영되는 버그. | `stripPageMergeMeta` 공용 헬퍼를 추출해 `clonePageForRecord`와 `buildTiledPages` 모두에서 마스터/페이지 메타를 일관 제거. |
| Major | `src/engine/data-merge.ts` (`cloneStoriesForRecord`) | `remapParagraphBlocks` 결과가 `undefined`일 때 기존 `story.paragraphs`가 제거되지 않고 잔존하는 버그. | `paragraphs`를 먼저 구조 분해 분리 후 `remapParagraphBlocks` 결과가 있을 때만 할당. |
| Major | `src/engine/data-merge.test.ts` | 스레드 리매핑·`story.paragraphs` 정리, 마스터 억제/`underlay`→`own`→`overlay` 순서, 타일링 마스터 메타 제거 테스트 누락. | 4개 신규 검증 테스트 추가 및 통과 확인. |
| Minor | `src/engine/data-merge.ts` (`stripMasterMarkers`, `buildTiledPages`, `mergeDocumentData`) | `stripMasterMarkers`가 중첩 프레임/테이블 셀에 미적용, `tileColumns`/`tileSpacing` 및 빈 `template.pages` 입력 검증 누락. | `stripMasterMarkers` 재귀화 및 양의 정수/`>= 0`/빈 페이지 명시적 에러 throw 추가. |
| Minor | `src/engine/overset-report.ts` | `collectVisibleTextFrameEngines()` 사용으로 `visible === false` 프레임 제외 사실이 JSDoc에 미기재. | JSDoc에 숨김 프레임 제외 명시. |

### 5.4 최종 검증 상태

- `packages/layout-element`:
  - `pnpm tsc --noEmit`: **PASS** (0 errors)
  - `pnpm run verify:engine-dom-free`: **PASS** (엔진 계층 DOM 참조 0건)
  - `pnpm vitest run`: **PASS** (101개 파일, 1,104개 테스트 전체 통과)
- `apps/pdf-gen`:
  - `packages/layout-element` 빌드(`dist/` 갱신) 후 `pnpm tsc --noEmit`: **PASS** (0 errors)

---

## 6. 데이터 병합 UI 구현 설계 (packages/layout-editor 리본 진입)

> 엔진 코어(§1~§5)는 완료 상태다. 본 장은 데이터 병합 UI를 **공유 패키지 `packages/layout-editor`에 리본 진입으로** 구현하는 설계다.
> 아키텍처 원칙(HOST_INTEGRATION): UI·상태·CSV 파싱·병합 로직은 `layout-editor`가 소유하고, 호스트(`apps/cts/layout`)는 **파일/서버 데이터 소스 제공·병합 출력 저장·피처 플래그·오버셋용 폰트/색상 리소스**만 주입한다.
> 엔진이 이미 제공하는 것: `dataField` 토큰(`TextInlineData.variable: 'dataField'` + `dataFieldName`), 라이브 미리보기(`PageVariableContext.dataRecord` + `DocumentEngine.dataRecordContext`), 순수 병합(`mergeDocumentData` — `recordsPerPage: 'single' | number`, `removeBlankLines`, `tileColumns`, `tileSpacing`), 오버셋 리포트(`detectOversetText`).

### 6.1 인디자인 UI → layout-editor 리본 매핑 (Adobe 공식 문서 기준)

| InDesign | layout-editor (공유 패키지) |
|---|---|
| 데이터 병합 패널 (`창 > 유틸리티 > 데이터 병합`) | **"데이터" 리본 탭** + `DataMergeRibbonGroup` |
| Select Data Source (패널 메뉴) | 파일 선택(`<input type="file">` → `File.text()` → `parseCsv`) |
| Show Import Options (구분자·인코딩) | 파싱 옵션 (구분자 자동 감지 + 수동 지정) |
| 필드 목록 (텍스트/이미지 아이콘) | 리본 내 필드 드롭다운/목록 (v1 **텍스트 필드만**, `@` 제외) |
| 필드 클릭 → 자리표시자 삽입 | 필드 선택 → `insertDataField(fieldName)` |
| 미리보기 체크 + 레코드 내비게이션(이전/다음/번호) | 리본 내 미리보기 토글 + 레코드 이전/다음 + 번호 입력 |
| Content Placement Options | 배치 옵션 다이얼로그 |
| Create Merged Document (Records/Options 탭) | 병합 다이얼로그 |
| Generate Overset Text Report | 오버셋 리포트 (호스트 폰트/색상 콜백) |
| Export To PDF | 호스트 범위 — pdf-gen 연동 (별도) |

### 6.2 데이터 소스 모델 · CSV 파싱 (`packages/layout-editor` 내부)

**타입 (layout-editor 소유)** — 엔진의 `DataRecord = Record<string, string>`를 재사용:

```typescript
// packages/layout-editor/src/lib/data-merge/types.ts (NEW)
import type { DataRecord } from 'layout-element/react';

export type DataMergeSource = {
  /** 첫 행(헤더)에서 파싱한 필드명 목록 (순서 보존, 중복 시 후자 유지) */
  fields: string[];
  /** 각 레코드 (필드명 → 문자열 값) */
  records: DataRecord[];
};
```

**CSV 파싱 (의존성 없음, `packages/layout-editor/src/lib/data-merge/parse-csv.ts` [NEW])** — RFC 4180 파서:
- 구분자 쉼표/탭/세미콜론 자동 감지 + 수동 지정. 이중 인용·이스케이프(`""`)·인용 내 `\n` 다중 줄 필드 보존, UTF-8/BOM, 첫 행 = 필드명. `parse-csv.test.ts` 검증.

**파일 읽기**: 브라우저 `<input type="file">` + `File.text()`로 로컬 CSV를 읽는다(브라우저 API, 도메인 무관 → layout-editor가 직접 처리). 서버 소스는 호스트가 `onSelectDataSource?: () => Promise<DataMergeSource>` 콜백으로 대체 제공한다.

**이미지 필드(`@Photo`)**: 엔진이 텍스트 필드만 지원 → 범위 외. `@` 접두 필드명은 목록에서 제외/비활성.

### 6.3 엔진 편집 레이어 브리지 (선행 의존 — `packages/layout-element`)

layout-editor가 삽입·미리보기를 수행하려면 엔진 편집 레이어에 다음 2개 API가 필요하다:

1. **`EditManager.insertDataField(fieldName: string): boolean`** — 현재 커서/선택에 `{ variable: 'dataField', dataFieldName: fieldName, content: fieldName }` 원자 토큰 삽입. 기존 `_insertTextVariable` 경로(`insertAtomicTokenIntoContent` + `runMapFromContent` + `_syncParagraphsOnSplice`) 재사용, `tokenFields`에 `dataFieldName` 포함.
2. **`EditManager.setDataRecordContext(record: DataRecord | undefined): void`** — `LayoutDocumentElement.dataRecordContext` 세터 → `DocumentEngine.dataRecordContext` 전달 + 재레이아웃. 기존 `masterVariableContext` 패턴(`document.element.ts:408,414`) 복제.

### 6.4 리본 탭 · DataMergeRibbonGroup

- **리본 탭 등록**: `packages/layout-editor/src/components/toolbar/editor-ribbon.tsx`의 탭 목록(`visibleTabs`, 169–174)에 `{ key: 'data-merge', label: '데이터' }` 추가, `renderTabContent()` switch(290+)에 `data-merge` 케이스 추가 → `DataMergeRibbonGroup` 렌더. (탭은 하드코딩 조합이며 레지스트리가 없음 — 기존 "마스터" 탭과 동일 패턴.)
- **파일**:
  - [NEW] `packages/layout-editor/src/components/ribbon/data-merge-ribbon-group.tsx`
  - [NEW] `packages/layout-editor/src/components/data-merge/` (세션 훅·파서·다이얼로그 서브 모듈)
  - [MODIFY] `packages/layout-editor/src/components/toolbar/editor-ribbon.tsx`
  - [MODIFY] `packages/layout-editor/src/components/features/features.ts` (`dataMerge` 플래그)
- **그룹 구성** (`@publix/ui` 리본 프리미티브 `RibbonGroup`/`RibbonRow`/`RibbonStack`/`RibbonLargeButton`):
  - **데이터 소스**: "데이터소스" 버튼 → 파일 선택/파싱 → `useDataMerge()` 상태에 source 설정. "제거" 버튼.
  - **필드 삽입**: `source.fields` 드롭다운 + 필드 목록 — 선택 시 `insertDataField(fieldName)` 호출(§6.3).
  - **미리보기**: 토글(`previewEnabled`) + 이전/다음 화살표 + 번호 입력 — `setDataRecordContext(records[i])` 연동.
  - **병합**: "병합 문서 생성" 버튼 → 병합 다이얼로그 열기. "옵션" 버튼 → 데이터 병합 옵션 다이얼로그(배치 옵션·구분자).
- **게이팅**: `useEditorFeatures().dataMerge === false`면 그룹을 렌더하지 않는다(기존 `long-doc-ribbon-group.tsx`의 피처 게이트 패턴).

### 6.5 데이터 병합 세션 상태 (`useDataMerge` 훅/컨텍스트)

- **파일**: [NEW] `packages/layout-editor/src/components/data-merge/data-merge-context.tsx` (`DataMergeProvider` + `useDataMerge()`).
- `LayoutEditor`가 `DataMergeProvider`를 에디터 서브트리에 마운트(기존 `FeaturesProvider`/`PanelsStateProvider` 옆, `layout-editor.tsx:3660–3663`).
- **상태**: `{ source: DataMergeSource | null, activeRecordIndex: number, previewEnabled: boolean, options: DataMergeOptions }` + 액션(`selectSource`, `clearSource`, `setPreview`, `setRecord`, `setOptions`).
- **비영속(세션)**: CSV 원문·전체 레코드는 문서 JSON을 오염시키지 않도록 어디에도 영속하지 않는다(InDesign도 데이터 소스는 병합 시점까지 트랜지언트). 필드명은 `dataFieldName`으로 문서에 이미 영속되어 재선택 시 미리보기가 복원된다.
- **미리보기 부수 효과**: `setPreview`/`setRecord` 액션이 `setDataRecordContext(records[activeRecordIndex] ?? undefined)`를 호출해 엔진 라이브 치환을 트리거한다.

### 6.6 병합 다이얼로그 · 배치 옵션 · 오버셋 리포트

- **병합 다이얼로그** [NEW] `packages/layout-editor/src/components/data-merge/merge-dialog.tsx` — 제어 컴포넌트(`open`/`onOpenChange`/콜백, `@publix/ui` `Dialog`). `LayoutEditor`가 다이얼로그 열림 상태를 소유하고 리본 `onOpenMergeDialog` 콜백으로 전달(기존 `onOpenTocDialog` 패턴, `layout-editor.tsx:3739`/`editor-ribbon.tsx:380–396`).
  - **Records 탭**: Records To Merge(전체/단일/범위), Records Per Document Page(`'single'` / `number` + `tileColumns`/`tileSpacing`).
  - **Options 탭**: `Remove Blank Lines For Empty Fields`(`removeBlankLines`). 이미지 맞춤 옵션 v1 제외.
  - **오버셋 리포트 체크**: 병합 후 오버셋 분석.
  - **제출**: 폼 상태만 보유하고, 실제 병합은 호출부가 `mergeDocumentData(getDocumentData(), recordsSubset, options)` 수행(순수 로직 분리).
- **데이터 병합 옵션 다이얼로그** [NEW] `placement-options-dialog.tsx` — `removeBlankLines`·타일링 기본값(`tileColumns`/`tileSpacing`)·로컬 CSV 구분자.
- **오버셋 리포트 다이얼로그** [NEW] `overset-report-dialog.tsx` — `detectOversetText(merged, fontLoader, colorRegistry)` 결과(프레임 id·넘침 라인 수) 표시. 폰트·색상은 호스트가 주입(`onReportOverset` 콜백으로 위임해도 무방).
- **다이얼로그 배럴**: `packages/layout-editor/src/components/dialog/index.ts`에 병합/배치/오버셋 다이얼로그 재수출 추가.

### 6.7 병합 출력 · 호스트 통합

- **병합 실행**: 다이얼로그 제출 → `mergeDocumentData(currentDocumentData, records, options)` 호출(`layout-element/react` import). `currentDocumentData`는 `LayoutEditor`가 소유한 현재 문서 스냅샷(`getDocumentData` 내부 접근자).
- **출력 콜백 (호스트 주입)**: `onMergeOutput(mergedDocumentData, meta)` prop — 호스트가 새 지면 저장(기본)·현재 문서 교체·내보내기 중 결정한다(InDesign "새 문서 생성" 대응). 정확한 대상은 호스트 제품 정책.
- **피처 플래그**: `LayoutEditorFeatures.dataMerge?: boolean` 추가(`features.ts` 타입 + `DEFAULT_FEATURES` + `NEWSPAPER_PROFILE`/`DTP_PROFILE` + 문서). 호스트가 `CTS_EDITOR_FEATURES`에서 켜/끔.
- **호스트 최소 구현 범위**: `apps/cts/layout`은 `features.dataMerge` 활성화 + `onMergeOutput`(저장/교체) + (오버셋용) 폰트/색상 리소스 콜백만 제공. 패널 등록·역할 조합은 불필요(리본 진입).

### 6.8 작업 단위 (WU-DM-UI-*)

> 각 WU는 원자적이며 순서대로 진행한다. 완료 기준은 해당 패키지 `pnpm tsc --noEmit` 0 에러 + 신규 테스트(`pnpm vitest run`) 통과다.

- **WU-DM-UI-1: CSV 파서 + 소스 타입 (layout-editor)**
  - [NEW] `packages/layout-editor/src/lib/data-merge/types.ts` + `parse-csv.ts` + `parse-csv.test.ts`
- **WU-DM-UI-2: 엔진 편집 레이어 브리지 (선행, layout-element)**
  - [MODIFY] `packages/layout-element/src/edit/edit-manager.ts` (`insertDataField`, `setDataRecordContext`)
  - [MODIFY] `packages/layout-element/src/edit/text-edit-controller.ts` (`_insertDataField`)
  - [MODIFY] `packages/layout-element/src/components/layout/document.element.ts` (`dataRecordContext` 세터)
  - [NEW] 테스트 (`insertDataField` 원자 삽입·`dataFieldName` 보존, `setDataRecordContext` 라이브 치환)
- **WU-DM-UI-3: 데이터 병합 세션 상태 훅 (layout-editor)**
  - [NEW] `packages/layout-editor/src/components/data-merge/data-merge-context.tsx` (`DataMergeProvider` + `useDataMerge`)
  - `LayoutEditor` 마운트 통합.
- **WU-DM-UI-4: 리본 탭 · DataMergeRibbonGroup (layout-editor)**
  - [NEW] `packages/layout-editor/src/components/ribbon/data-merge-ribbon-group.tsx`
  - [MODIFY] `packages/layout-editor/src/components/toolbar/editor-ribbon.tsx` (탭 + renderTabContent)
  - 데이터 소스 선택·필드 삽입·미리보기 컨트롤·병합/배치 버튼.
- **WU-DM-UI-5: 피처 플래그 `dataMerge` (layout-editor)**
  - [MODIFY] `packages/layout-editor/src/components/features/features.ts` (타입 + 프로파일 + 기본값)
  - 리본 게이트 + FEATURES.md 문서.
- **WU-DM-UI-6: 병합·배치·오버셋 다이얼로그 (layout-editor)**
  - [NEW] `merge-dialog.tsx` + `placement-options-dialog.tsx` + `overset-report-dialog.tsx`
  - [MODIFY] `dialog/index.ts` 배럴. `LayoutEditor` 다이얼로그 열림 상태/콜백 통합.
- **WU-DM-UI-7: 호스트 통합 + 회귀 (apps/cts/layout)**
  - `features.dataMerge` 활성화 + `onMergeOutput` 저장/교체 콜백.
  - 전체 `pnpm tsc --noEmit`/`pnpm vitest run` 회귀.

> **범위 외(유지)**: `@Photo` 이미지 필드(§6.2), Export To PDF(pdf-gen 연동 별도), 데이터 소스 서버 영속화(제품 정책).

---

### 6.9 데이터 병합 UI 검증 및 수정 로그 (Verification & Fix Log)

> **검증 일자:** 2026-12-15
> **검증 주체:** `verification-specialist` (적대적 전수 검증) + 직접 수정 및 회귀 검증

#### 6.9.1 발견 및 수정 내역

| 등급 | 대상 파일 | 발견 내용 | 수정 내역 |
|---|---|---|---|
| Critical | `packages/layout-editor/src/components/layout-editor.tsx` (`handleMergeSubmit`) | 2초 디바운스(`TEXT_DEBOUNCE_MS`)·rAF 대기 중 병합 실행 시 미반영 `documentDataRef.current`를 읽어 신규 입력/필드 삽입이 누락될 위험. `mergeDocumentData` 동기 예외 및 `onReportOverset` 비동기 거부에 대한 오류 처리 부재. | `handleMergeSubmit`을 `flushPendingMutations` 선언 이후로 이동해 병합 직전 동기 flush 호출. `mergeDocumentData` `try/catch` 및 `onReportOverset` `.catch` + `logger.error` 추가. |
| Critical | `packages/layout-element/src/edit/text-edit-controller.ts`, `run-map.ts` | `_insertDataField`가 `displayStr = fieldName`을 하드코딩하여 미리보기 ON 시 커서 오프셋·`_syncParagraphsOnSplice`가 어긋나고, 미리보기 OFF 시 `«필드명»` 대신 평문으로 표시. 빈 문자열(`""`) 치환 시 0길이 원자 토큰이 `insertAtomicTokenIntoContent`에서 유실됨. | `_insertDataField`가 활성 `dataRecord` 유무에 따라 `dataRecord[fieldName] ?? ''` 또는 `canonicalizeVariablePlaceholder('dataField', fieldName)`를 사용하도록 수정. `insertAtomicTokenIntoContent`에 `displayStr.length === 0` 분기 추가 및 빈 `fieldName` 가드 적용. |
| Major | 테스트 부재 (`layout-editor`, `apps/cts/layout`, `layout-element`) | WU-DM-UI-3~7 테스트 0건. `data-field-edit.test.ts`가 미리보기 ON/OFF·빈 값·개행·선택 교체·가드·`dataRecordContext` 동일성 가드를 미검증. | `data-merge-context.test.tsx`(3건), `data-merge-ribbon-group.test.tsx`(5건), `data-merge-dialogs.test.tsx`(3건), `apps/cts/layout/src/lib/data-merge-overset.test.ts`(1건) 신규 작성 및 `data-field-edit.test.ts`(10건) 전면 보강. |
| Major | `packages/layout-editor/src/components/ribbon/data-merge-ribbon-group.tsx` | `@Photo` 이미지 필드 미제외, 중복 CSV 헤더 시 React `key={field}` 충돌 가능. | `@` 접두 필드 필터링(`!field.startsWith('@')`) 및 `key={\`\${field}-\${index}\`}` 적용. |
| Major | `data-merge-ribbon-group.tsx`, `editor-ribbon.tsx`, `layout-editor.tsx` | "필드 삽입"에 `isTextEditing`/`noteFocused` 게이팅 누락, 레코드 번호 `<Input>` 대신 정적 `<span>` 사용, CSV 구분자 선택 UI 누락, `onSelectDataSource` 콜백 미연결, `file.text()`/`parseCsv` 예외 처리 누락. | `isTextEditing`/`noteFocused` 게이팅, 레코드 번호 `<Input>`(Enter/blur 확정), CSV 구분자 `<Select>`(자동/쉼표/탭/세미콜론), `onSelectDataSource` prop 스레딩 및 `logger.error` 예외 처리 추가. |
| Major | `merge-dialog.tsx`, `placement-options-dialog.tsx`, `data-merge-options-fields.tsx` | `MergeDialog`에 Records/Options 탭 및 `recordsPerPage`/`removeBlankLines` 제어 누락. 숫자 `<Input>`에서 백스페이스/빈 값·소수 입력 불가 UX 결함. `tileColumns` 기본값이 `1`로 고정되어 엔진 자동 열 계산 미동작. | 공용 `data-merge-options-fields.tsx` 추출(DRY), `MergeDialog`에 Records/Options 탭 구현, 문자열 초안 기반 숫자 `<Input>` 적용 및 `tileColumns` 미입력 시 키 생략(`undefined`). |
| Major | `document.element.ts`, `data-merge-context.tsx` | 마운트·미리보기 OFF 상태에서 불필요한 `setDataRecordContext(undefined)` 호출로 전체 문서 `layout()`/`render()` 발생. | `LayoutDocumentElement.dataRecordContext` 세터에 `dataRecordsEqual` 가드 추가, `DataMergeProvider`에 `lastInjectedRecordRef` 가드 및 `useCallback` 액션 안정화 적용. |
| Major | `FEATURES.md`, `data-merge-ribbon-group.tsx` | `FEATURES.md` `dataMerge` 항목이 "(예정)" 상태로 모순. `data-merge-ribbon-group.tsx`의 `../data-merge/data-merge-context` 딥 임포트(`#barrels` 위배). (다이얼로그 배럴은 `src/components/data-merge/index.ts` 단일 배럴로 유지해 `#barrels` 로컬 재수출 규칙 준수.) | `FEATURES.md` 현행화, `../data-merge` 배럴 임포트로 교정. |
| Minor | `text-edit-controller.ts`, `edit-manager-host.ts`, `edit-manager.ts`, `data-merge-context.tsx`, `merge-dialog.tsx` | `_insertTextVariable`/`_insertDataField` 20줄 중복, `EditManagerHost` 구조 캐스팅, `DataMergeProvider`/`useDataMerge` `function` 선언(`arrow-first` 위배), `setActiveRecordIndex(NaN)` 미가드, `Select.onValueChange` null 가드·`as DataRecord` 캐스팅. | `_insertInlineToken` 공용 헬퍼 추출, `EditManagerHost.dataRecordContext` 추가, arrow function 전환, `Number.isFinite` 가드, `value !== null` 가드 및 로컬 변수 타입 좁히기 적용. |
| Nitpick | `data-merge-ribbon-group.tsx`, `packages/layout-editor/AGENTS.md` | 리본 아이콘 크기(`size-4`→`size-6`), raw `<div>` 구분선→`<RibbonSeparator />`/`<RibbonRow>`/`<RibbonStack>`/`<Tooltip>` 미사용, `AGENTS.md` 피처 목록 구버전. | `@publix/ui` 리본 프리미티브 및 `size-6` 아이콘 통일, `AGENTS.md` 피처 목록 갱신. |

#### 6.9.2 최종 검증 상태 (수정 완료 후)

- `packages/layout-element`:
  - `pnpm run verify:engine-dom-free`: **PASS**
  - `pnpm tsc --noEmit`: **PASS** (0 errors)
  - `pnpm test`: **PASS** (102개 파일, 1,114개 테스트 전체 통과)
  - 참고: `packages/layout-element/src/edit/*`·`document.element.ts` 수정에 따라 소비처(`apps/pdf-gen`, `apps/cts/layout`) 반영을 위해 사용자 승인 후 `pnpm --dir packages/layout-element build`(`dist/` 갱신) 필요.
- `packages/layout-editor`:
  - `pnpm tsc --noEmit`: **PASS** (0 errors)
  - `pnpm test`: **PASS** (82개 파일, 799개 테스트 전체 통과)
- `apps/cts/layout`:
  - `pnpm tsc --noEmit`: **PASS** (0 errors)
  - `pnpm test`: **PASS** (17개 파일, 109개 테스트 전체 통과)
- `apps/pdf-gen`:
  - `pnpm tsc --noEmit`: **PASS** (0 errors)

#### 6.9.3 데이터 병합 UI 2차 독립 검증 및 수정 로그

> **검증 일자:** 2026-12-15
> **검증 주체:** 독립 검증 (구현 에이전트 미위임, 직접 전수 검증 + 수정 + 회귀)
> **검증 범위:** §6 (WU-DM-UI-1~7) 전체 — `layout-editor` 리본·다이얼로그·세션 훅·CSV 파서, `layout-element` 편집 레이어 브리지, `apps/cts/layout` 호스트 통합.

**결론:** 계획 §6의 목표 구현은 정직하게 완료되어 있으며, 엔진-우선 위배·중복 구현·`any`/타입 억제·`console.log` 등 저질 구현은 발견되지 않았다. 아래 3건의 경미/미흡 사항을 추가 수정했다.

| 등급 | 대상 파일 | 발견 내용 | 수정 내역 |
|---|---|---|---|
| Minor | `packages/layout-editor/src/lib/data-merge/parse-csv.ts` | 중복 헤더 필드명을 dedupe하지 않아 `fields`에 중복 항목이 잔존 — 계획 §6.2 "중복 시 후자 유지" 및 `DataMergeSource.fields` JSDoc("later duplicate wins")과 불일치, 리본 필드 드롭다운에 동일 필드명이 중복 노출. | `Array.from(new Set(rawFields))`로 첫 출현 순서를 보존하며 중복 제거. 레코드는 기존 `Object.fromEntries(rawFields.map(...))`를 유지해 후자 컬럼 값 우선(후자 유지) 의미론 보존. |
| Minor | `packages/layout-editor/src/lib/data-merge/types.ts` | `DataMergeSource.fields` JSDoc이 실제 동작(중복 제거)과 불일치. | JSDoc을 "duplicates removed", `records`에 "duplicate headers keep the last column value"로 현행화. |
| Minor | `packages/layout-editor/src/components/data-merge/data-merge-context.tsx` | `lastInjectedRecordRef` 참조 동등 가드가 `editManager`가 `null`→비`null`로 전환되는 시점에 레코드를 이미 주입된 것으로 오판해 라이브 주입을 누락할 수 있는 잠재 결함. | `lastInjectedEditManagerRef`를 추가해 `editManager` 참조가 바뀌면 `lastInjectedRecordRef`를 초기화하여 재주입을 보장. |
| Nitpick | `packages/layout-element/src/edit/edit-manager-host.ts` | 파일 끝 개행(`\n`) 누락. | EOF 개행 추가. |

**2차 회귀 검증 상태 (수정 후):**

- `packages/layout-element`: `pnpm tsc --noEmit` **PASS** (0) · `pnpm vitest run` **PASS** (102개 파일, 1,114개 테스트)
- `packages/layout-editor`: `pnpm tsc --noEmit` **PASS** (0) · `pnpm vitest run` **PASS** (82개 파일, 799개 테스트)
- `apps/cts/layout`: `pnpm tsc --noEmit` **PASS** (0) · `pnpm vitest run src/lib/data-merge-overset.test.ts` **PASS**

> **참고(기존 이슈, 수정 범위 외):** `packages/layout-editor` 전체 테스트를 `layout-element` 전체 테스트와 병렬 실행 시 `align-editor-integration.test.tsx`가 5000ms 타임아웃으로 1회 실패했다. 병렬 CPU 경합에 의한 일시적 타임아웃으로, 단독 실행 및 단독 전체 재실행 시 7/7 테스트 통과를 확인했다. 데이터 병합 변경과 무관하며 사전 존재하는 병렬 실행 플레이크다.

#### 6.9.4 데이터 병합 UI 3차 독립 검증 및 수정 로그

> **검증 일자:** 2026-12-15
> **검증 주체:** 독립 검증 (구현 에이전트 미위임 — 코드 전수 열람, 결함 재현, 수정, 회귀)
> **검증 범위:** §6(WU-DM-UI-1~7) 전체와, UI 브리지가 실제로 호출하는 엔진 경로(라이브 미리보기 × 텍스트 편집 파이프라인·`mergeDocumentData`·`detectOversetText`)

**사전 조건 — `layout-element` `dist/` 스탬프:** 검증 시작 시점에 `dist/`(19:13 빌드, 스탬프 `70452e4a…`)가 소스(1·2차 검증의 엔진 수정 포함, `0f848ea2…`)보다 **stale** 상태였다. `layout-editor`·`apps/cts/layout`은 `dist/`를 소비하므로 1·2차 검증의 소비처 테스트는 엔진 수정이 빠진 빌드에 대해 실행된 것이었다. 사용자가 재빌드한 뒤(20:05, 스탬프 = 소스 `0f848ea2…`) 소비처 검증을 다시 수행했고 이 결과가 소비처 기준 최초의 유효 결과다.

**결론:** 계획 §6이 목표한 동작(데이터 소스 선택 → 필드 삽입 → 미리보기·레코드 순회 → 병합 → 오버셋 리포트)은 실제 `LayoutEditor` 표면에서 엔진 API만으로 동작함을 확인했다(신규 통합 테스트 1건). 엔진 우선 원칙 위배·UI 측 중복 구현·`any`/타입 억제·`console.log`는 발견되지 않았다. 다만 **미리보기와 편집이 만나는 경로에서 데이터 유실 결함(Critical) 1건과 표시 오류(Major) 1건**을 재현했고, 둘 다 1·2차 검증이 다루지 않은 엔진 루트에서 수정했다.

##### 발견 및 수정 내역

| 등급 | 대상 | 발견 내용 | 수정 내역 |
|---|---|---|---|
| Critical | `layout-element/src/engine/master-resolver.ts` × `src/edit/run-map.ts`·`text-edit-controller.ts` | 미리보기 중인 활성 레코드의 필드 값이 빈 문자열이면 `resolveContentVariables`가 0길이 토큰(`content: ''`)을 만든다. 편집 컨트롤러는 치환된 콘텐츠(`model.textContent`)로 run map을 세우므로, 그 프레임에서 **첫 글자 입력·삭제·정규화만으로 필드 자리표시자가 삭제**된다(재현: `["To: ", {content:''…}, "!"]`에 1글자 입력 → `["To: X!"]`). 값이 비어 있는 선택적 필드는 실제 데이터에서 흔하다. 빈 섹션명의 `§` 토큰도 같은 결함이었다(기존 결함). 1차 검증의 0길이 삽입 분기는 삽입 시점만 보강하고 토큰 생존 문제는 다루지 않았다. | 빈 값 변수 토큰을 엔진의 기존 0폭 토큰 표현(`INLINE_MARKER_SENTINEL` — 조판 0폭·인쇄 제외·평문 추출 제외 처리가 이미 완비)으로 방출한다(`toVariableDisplay`). 1차 검증이 `insertAtomicTokenIntoContent`에 추가한 0길이 수동 스플라이스 분기(기존 코어와 중복, 원자 토큰 내부 삽입 차단 불변식 미준수, 경계 스타일 미상속)를 제거하고 빈 표시 문자열은 센티넬 1자로 삽입하는 가드로 대체해 기존 `spliceTextIntoRuns` 코어를 재사용한다. |
| Major | `layout-element/src/engine/text-frame-engine.ts` | 편집 레이어가 치환된 콘텐츠를 그대로 기록해 변수 토큰의 **원본 `content`가 레코드 값으로 바뀌고**, 미리보기를 꺼도 `«필드»` 대신 오래된 레코드 값이 표시된다(재현: 미리보기 중 입력 후 해제 → `XTo: Acme!`). 직렬화는 `extractData`가 정규화하므로 데이터는 보존되지만 화면·PDF 표시가 틀리다. | 원본 대입 2곳(`textContent` setter·`data` setter)에서 `canonicalizeVariableRuns`로 변수 토큰 원본을 정규 플레이스홀더로 정규화한다(원본 불변식: 변수 토큰 `content` = 정규 플레이스홀더). `extractData`의 동일 정규화 코드는 같은 헬퍼로 대체해 중복을 제거했다. |
| Major | `layout-element/src/edit/text-edit-controller.ts` | `_insertDataField`가 엔진 치환 규칙(`record[field] ?? ''`)을 편집 레이어에 다시 구현해 두 규칙이 어긋날 수 있었다. | 엔진에 `resolveVariableTokenDisplay`(토큰 1건의 표시 문자열 — 레코드 값 / 빈 값 → 센티넬 / 레코드 없음 → `«필드»`)를 두고 삽입 경로가 이를 사용한다. |
| Major | `layout-editor/src/components/data-merge/merge-dialog.tsx`·`layout-editor.tsx` | `mergeDocumentData`가 예측 가능한 사용자 조건에서 throw한다(다중 페이지 템플릿 + 타일 모드, 페이지 없는 문서). UI는 로그만 남기고 다이얼로그를 닫아 **사용자가 아무 피드백을 받지 못했다**. `onMergeOutput` 미주입 시 병합 결과가 조용히 버려졌다. | 제출 핸들러가 실패 메시지를 반환하고 다이얼로그가 인라인(`role="alert"`)으로 보여 주며 열어 둔다. 검증 규칙은 엔진 단일 소스를 그대로 노출해 UI에 재구현하지 않았다. `onMergeOutput` 미주입 시 `logger.warn`. 레코드 범위 선택을 순수 함수 `selectMergeRecords`로 분리했다. |
| Minor | `data-merge-ribbon-group.tsx`·`editor-ribbon.tsx`·`kinsoku-ribbon-group.tsx` | '필드 삽입' 드롭다운이 닫힌 뒤 텍스트 편집 포커스가 복원되지 않아 삽입 후 이어서 입력하려면 본문을 다시 클릭해야 했다. 리본 Select는 이미 `onSelectClose`로 복원하는 메커니즘이 있다. | 필드 삽입 드롭다운에 `onSelectClose`를 연결했다. 같은 메커니즘의 짝 소비자인 금칙 리본 '변수 삽입' 드롭다운도 같은 변경에서 연결했다(RULES.md 짝 규칙). 장문 리본 '각주/미주 삽입' 메뉴는 삽입 직후 각주 본문으로 포커스가 이동하는 의도 동작이라 변경하지 않았다. |
| Minor | `data-merge-ribbon-group.tsx` | 이름이 빈 CSV 열(`name,city,` 형태)이 삽입 목록에 빈 항목으로 노출되고 클릭해도 아무 동작이 없었다. | `isInsertableTextField`로 `@` 접두 이미지 필드와 이름이 빈 열을 함께 제외한다. |
| Major | 테스트(검증 공백) | UI 주경로와 분기에 테스트가 없었다: 파일 입력 → CSV 파싱 주경로, 수동 구분자, 읽기 실패, 레코드 번호 클램프, 2차 검증의 `editManager` 교체 시 재주입 수정, 병합 범위(단일/범위), 병합 실패 표시, 포커스 복원, `LayoutEditor` 레벨 병합 제출 경로(`flushPendingMutations` → `mergeDocumentData` → `onMergeOutput` → `onReportOverset`). 기존 `PlacementOptionsDialog` 테스트는 셀렉트 팝업을 기다리지 않아 타이밍에 따라 실패했다(3회 중 2회). | 엔진 7건·편집기 17건을 추가·보강하고 실제 `LayoutEditor` 통합 테스트 1건을 작성했다. 셀렉트 팝업은 `findByRole`로 나타날 때까지 기다려 타이밍 의존을 제거했다(다이얼로그·리본 테스트 3회 연속 동일 결과). |
| Minor | 검증 프로세스 | 1·2차 검증에서 소비처 테스트가 stale `dist/`에 대해 실행되었다(위 사전 조건). | 재빌드 후 소비처 전 패키지를 재검증했다. |
| Minor | 문서·코드 규칙 | 엔진 공개 API(`insertDataField`·`setDataRecordContext`·`LayoutDocumentElement.dataRecordContext`)와 새 계약이 문서에 없었다. 호스트 계약 문서에 데이터 병합 항목이 없었다. 새 파일 다수의 함수에 JSDoc·명시적 반환 타입이 없었고 `as RecordRangeMode`/`as DelimiterOption` 캐스팅, 인라인 정규화 중복, 리본 요소 들여쓰기 불일치가 있었다. | `MASTER_PAGE.md` §3.4·§6, `HOST_INTEGRATION.md` §12, `layout-editor/AGENTS.md`, `FEATURES.md`, 갭 분석 16번을 동기화했다. JSDoc(`@param`/`@returns`/`@throws`)·반환 타입을 보강하고 캐스팅을 타입 가드로 바꿨다. |

##### 계약 변경(문서화)

계획 WU-DM-3 검증 (c) "빈 필드 → 빈 문자열"은 **화면·PDF에 아무것도 표시하지 않는다는 점은 그대로**이고, 치환 결과 런의 `content`가 `''` 대신 0폭 센티넬(`\uFFFC`)로 바뀌었다. `''` 런은 편집 파이프라인에서 보존되지 않아 위 Critical 결함의 원인이었다. 이에 따라 `master-resolver.test.ts`·`data-merge.test.ts`·`data-field-edit.test.ts`의 빈 값 기대값을 갱신하고, `master-resolver.ts`·`data-merge.type.ts`·`MASTER_PAGE.md`에 계약을 기록했다.

##### 3차 회귀 검증 상태(수정 후)

- `packages/layout-element`(`dist/` 20:05 빌드 기준 소비처 검증 + 이번 엔진 수정은 소스 기준): `pnpm tsc --noEmit` **PASS** · `pnpm run verify:engine-dom-free` **PASS** · `pnpm vitest run` **PASS** (102개 파일, 1,121개 테스트)
- `packages/layout-editor`: `pnpm tsc --noEmit` **PASS** · `pnpm vitest run` **PASS** (83개 파일, 810개 테스트)
- `apps/cts/layout`: `pnpm tsc --noEmit` **PASS** · `pnpm vitest run` **PASS** (17개 파일, 109개 테스트)
- `apps/pdf-gen`: `pnpm tsc --noEmit` **PASS**

**잔여 승인 사항:** 이번 라운드의 엔진 수정으로 `layout-element` `dist/`가 소스(`eee0912e…`)보다 다시 stale 상태다(stamp `0f848ea2…`). `apps/cts/layout`·`apps/pdf-gen`의 실제 동작에 반영하려면 사용자 승인 후 `pnpm --filter layout-element build`가 필요하다. 위 `layout-editor`·`apps/cts/layout` 테스트는 20:05 빌드에 대해 실행된 것이며, 추가한 통합 테스트의 단언은 이번 엔진 수정과 무관하게 성립한다.

##### 확인했으나 수정하지 않은 사항(판정)

| 사항 | 판정 |
|---|---|
| 호스트 `onMergeOutput`이 병합 문서로 **현재 지면을 교체**함(`replaceDocument` — undo 이력 보존, 저장 시 템플릿 지면을 덮어씀) | 계획 §6.7이 호스트 제품 정책으로 위임한 영역이다. 계획이 제시한 기본값은 "새 지면 저장", InDesign은 새 문서 생성이다. 새 지면 생성·다중 페이지 병합 결과를 단일 CTS 지면에 저장하는 영향은 제품 결정이 필요해 변경하지 않았다. |
| 오버셋 리포트가 프레임 UUID와 넘침 줄 수만 표시 | 계획 §6.6 명시 범위와 일치한다. 페이지 번호·레코드 번호·클릭 선택을 넣으려면 엔진 `OversetFrameEntry` 확장이 필요하다(후속). |
| 병합하지 않은 템플릿을 출력하면 `«필드»`가 그대로 인쇄됨 | InDesign과 동일한 동작이며 계획 범위 밖이다. 프리플라이트 경고 규칙 추가를 후속 과제로 제안한다. |
| 계획 §6.6 "다이얼로그 배럴 `dialog/index.ts`에 재수출" 미준수 | 다른 디렉터리 모듈의 재수출은 `RULES.md#barrels` 위반이므로 `components/data-merge/index.ts` 단일 배럴로 구현한 1차 검증의 판단이 옳다. 계획 본문은 당시 설계 기록으로 남긴다. |
| `computeOversetReport`가 호스트 `layout-loader.ts`에 위치 | 호스트 폰트 조회기(`fetchFontsViaApi`)를 재사용하는 위치이며 `detectOversetText`·`FontLoaderEngineImpl`·`ColorRegistryEngineImpl`을 재사용해 중복 구현이 없다. 유지한다. |

#### 6.9.5 데이터 병합 UI 4차 독립 검증 로그

> **검증 일자:** 2026-12-15
> **검증 주체:** 독립 검증 (구현 에이전트 미위임 — 코드 전수 열람, 명령 직접 실행, 결함 판정)
> **검증 범위:** §6(WU-DM-UI-1~7) 전체 + UI 브리지가 실제로 호출하는 엔진 경로(라이브 미리보기 × 텍스트 편집 파이프라인, `mergeDocumentData`, `detectOversetText`)
> **검증 기준:** 계획 §0.1(엔진-우선·중복 구현 금지·근사 금지) · §6 목표 달성 여부 · `RULES.md`(no-any/console·barrels·JSDoc)

**결론:** 계획 §6이 목표한 동작(데이터 소스 선택 → 필드 삽입 → 미리보기·레코드 순회 → 병합 → 오버셋 리포트)은 실제 `LayoutEditor` 표면에서 엔진 API만으로 동작하며, **1~3차 검증의 수정사항이 모두 반영되어 있고 추가 결함·저질 구현·엔진-우선 위배는 발견되지 않았다.** 4차는 "검증·판정 로그"에 더해, 초기 판정에서 확인한 2건의 근본 원인 — ① 엔진 코어의 `\n` 분할 규칙 중복(계획 §0.1.3), ② `layout-editor` 병렬 실행 시 5000ms 타임아웃 — 을 §6.9.6에서 코드로 해소했다.

##### 4차 검증 실행 내역 (전부 직접 실행)

| 패키지 | 명령 | 결과 |
|---|---|---|
| `layout-element` | `pnpm tsc --noEmit` | **PASS** (0 errors) |
| `layout-element` | `pnpm run verify:engine-dom-free` | **PASS** (엔진 계층 DOM 참조 0건) |
| `layout-element` | `pnpm vitest run` | **PASS** (102개 파일, 1,121개 테스트) |
| `layout-editor` | `pnpm tsc --noEmit` | **PASS** (0 errors) |
| `layout-editor` | `pnpm vitest run` (단독) | **PASS** (83개 파일, 810개 테스트) |
| `apps/cts/layout` | `pnpm tsc --noEmit` | **PASS** (0 errors) |
| `apps/cts/layout` | `pnpm vitest run` | **PASS** (17개 파일, 109개 테스트) |
| `apps/pdf-gen` | `pnpm tsc --noEmit` | **PASS** (0 errors) |

##### 정밀 판정 항목

| 항목 | 판정 |
|---|---|
| 엔진-우선 원칙 | 병합·빈 줄 제거·필드 치환 전부 `src/engine/`(DOM-free)에 있고 UI는 `mergeDocumentData`·`detectOversetText`·`EditManager.insertDataField`·`setDataRecordContext`만 호출. `verify:engine-dom-free` 통과. 위배 없음. |
| 중복 구현 | §6 범위 내 없음 — CSV 파서는 신규(기존 파서 없음), 치환·복제·id 발급·값 비교는 엔진 유틸(`cloneFrameDataWithNewIds`·`genUUID`·`dataRecordsEqual`) 재사용. |
| 저질 구현 (`any`/`@ts-ignore`/`console.*`) | 변경된 §6 생산 코드 0건. `Select.onValueChange`의 캐스팅은 타입 가드(`isRecordRangeMode` 등)로 대체되어 있음. |
| barrel 규약 | `components/data-merge/index.ts`(자기 모듈만)와 `lib/data-merge/index.ts` 정상. 딥 임포트·패스스루 재수출 없음. |
| JSDoc (`@param`/`@returns`/`@throws`) | 신규 함수·컴포넌트 전부 필수 태그 포함. 복잡 로직(`parseIndexInput`·`readRows`·`parseCsv` 등)에 `@example` 포함. |
| 테스트 품질 | `data-merge-editor-integration.test.tsx`가 실제 `LayoutEditor`를 마운트해 CSV 로드→미리보기 치환·복원→병합→`onMergeOutput`/`onReportOverset` 전달·템플릿 보존을 단언. 통과만을 노린 억지 테스트 아님. |
| 계획 §6 목표 달성 | 6.1 리본 탭·6.2 CSV 파서·6.3 편집 브리지·6.4 리본 그룹·6.5 세션 훅·6.6 다이얼로그·6.7 호스트 통합 전부 구현·검증 완료. |

##### 4차 잔여 승인 사항

| 사항 | 판정 |
|---|---|
| `layout-element` `dist/`(gitignored 빌드 산출물)의 소스 일관성 | 4차 검증 시점 `dist/`(21:13 빌드)는 §6 관련 신규 심볼(`resolveVariableTokenDisplay`·`canonicalizeVariableRuns`)을 `.d.ts`에 포함하고, 소비처(`layout-editor`·`apps/cts/layout`) typecheck·테스트가 이 `dist/`에 대해 통과했다. §6.9.3의 stale 우려는 21:13 재빌드로 해소된 상태다. 단 `dist/`는 gitignored이므로 배포 전 `pnpm --filter layout-element build`가 최종 일관성을 보장한다(승인 필요). |

#### 6.9.6 데이터 병합 4차 근본 원인 해소 로그

> **검증 일자:** 2026-12-15
> **검증 주체:** 독립 검증 (구현 에이전트 미위임)
> **대상:** 4차 초기 판정에서 "수정하지 않음"으로 분류했던 2건의 근본 원인을 코드로 해소

##### 발견 및 수정 내역

| 등급 | 대상 | 근본 원인 | 수정 내역 |
|---|---|---|---|
| Major | `src/engine/document-walker.ts` · `src/engine/data-merge.ts` | `data-merge.ts`의 `buildMergeBlocks`가 `document-walker.ts`의 `splitInlineContentIntoBlocks`와 **동일한 `\n` 분할 규칙을 별도로 재구현**하고 있었다(계획 §0.1.3 "중복 분할 로직 신설 금지" 위배). 분할 규칙이 두 곳에 흩어져 한쪽만 고치면 발산 위험이 생긴다. | `\n` 분할 규칙을 공유 순수 함수 `forEachInlineBlockSegment`(document-walker.ts)로 추출하고, `splitInlineContentIntoBlocks`와 `buildMergeBlocks` 모두가 이 헬퍼를 사용하도록 재작성. `buildMergeBlocks`의 데이터 필드 원자성(`hadDataField` 추적·`dataField` 런 비분할)은 그대로 유지하고, 비-`dataField` 항목은 `sub === orig`(참조 동일)이므로 `orig`를 분해한다는 불변식을 주석으로 명시. 행동은 1바이트도 바뀌지 않는다. |
| Major | `packages/layout-editor/vitest.config.ts` | `LayoutEditor`를 실제 마운트하는 통합 테스트가 각 `waitFor(..., { timeout: 15000 })`로 "최대 15초 필요"를 이미 선언했는데, 테스트 레벨 타임아웃은 기본 5000ms로 고정돼 있어 모노레포 병렬 테스트(`pnpm -r test`)의 CPU 경합에서 타임아웃 플레이크가 났다. | `testTimeout: 20000` 설정 추가 — 무거운 통합 테스트의 실제 소요 시간에 맞춰 기본 5000ms의 불일치를 해소. 병렬 실행(102/1,121 + 83/810) 재현에서 전부 통과 확인. |

##### 수정 후 회귀 검증 상태

- `packages/layout-element`: `pnpm tsc --noEmit` **PASS** · `pnpm vitest run` **PASS** (102개 파일, 1,121개 테스트)
- `packages/layout-editor`: `pnpm tsc --noEmit` **PASS** · `pnpm vitest run` **PASS** (83개 파일, 810개 테스트)
- **병렬 재현**(`layout-element`·`layout-editor` 동시 실행): 두 스위트 모두 **PASS** (이전엔 `layout-editor`에서 5000ms 타임아웃 5건 발생)
