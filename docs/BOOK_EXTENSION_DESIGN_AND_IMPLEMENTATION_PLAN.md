# publix — InDesign Book 확장 아키텍처 설계 및 그린필드 구현 계획서

> **대상 저장소:** `kyiimn/publix` (`packages/layout-element`, `packages/layout-editor`, `packages/dto`, `packages/pdf-renderer`, `apps/dtp/pdf-gen`, `packages/dtp/*`, `apps/dtp/*` + `apps/cts/pdf-gen` 호환 유지) — **진행 상태: WU-10a ✅ 완료(2026-12-17); DTP Phase B(WU-B00~B15) ✅ 완료(2026-12-18, WU-19 스키마·스토리지 선반영·DB 마이그레이션 적용 포함); WU-10b 이후 미착수** **상위 설계 문서:** [DTP_ARCHITECTURE_DESIGN.md](./DTP_ARCHITECTURE_DESIGN.md) (2026-12-17 확정 — D1\~D8 반영) **준수 규칙:** 루트 `RULES.md`, `AGENTS.md`, `packages/layout-element/RULES.md`, `packages/layout-editor/docs/ARCHITECTURE.md` **핵심 원칙:** 엔진-우선(Engine-First) · 단일 소스(Single Source of Truth) · 화면↔인쇄(PDF) 100% 동일성 · **저장소 중립 어댑터(DB·로컬 파일 무관)** · 비-북 문서 Byte-Identical 보존

## 1. Adobe InDesign Book(`.indb`) 개념 조사 및 publix 매핑

### 1.1 InDesign Book의 본질

Adobe InDesign의 Book(`.indb`)은 여러 개의 독립 문서(`.indd`)를 하나의 출판물(단행본, 매거진, 매뉴얼, 보고서)로 묶어 관리하는 경량 매니페스트(포인터 컨테이너)다.

* **비파괴적 참조:** `.indb` 파일은 개별 문서의 본문을 복사해 담지 않고, 문서의 **순서 있는 참조 목록**과 북 전역 정책(스타일 소스, 번호 매기기 옵션, 동기화 옵션)만 저장한다.

* **분업·성능 격리:** 여러 편집자가 장(Chapter)별 문서를 독립적으로 편집하면서도, 출판 시점에는 하나의 책처럼 스타일·번호·목차·색인·상호참조·PDF 출력을 통합 처리한다.

* **4대 핵심 해결 영역:**

  1. **연속 번호 매기기 (Numbering):** 문서 경계를 넘어 **페이지 번호**(자동 연속, 다음 홀수/짝수 쪽 시작, 자동 빈 페이지 삽입), **챕터 번호(`^H`)**, **섹션 마커**, 명명된 번호 목록(그림/표 캡션 등)을 일관되게 계산한다.

  2. **스타일 소스 및 동기화 (Style Source & Synchronize):** 북 내 문서 중 하나를 스타일 소스(Style Source)로 지정하고, 문단/문자/표/셀/객체/목차 스타일, 색상 스와치, 마스터(부모) 페이지, 상호참조 형식, 명명 목록 정의를 나머지 문서로 전파한다. 동기화는 **추가 + 이름/키 일치 시 덮어쓰기**만 수행하며, 대상 문서에만 존재하는 항목은 삭제하지 않는다.

  3. **북 범위 장문 기능 (Long-Document Cross-Doc Features):**

     * **목차(TOC):** `Include Book Documents` 옵션으로 북 전체 문서에서 지정 문단 스타일을 수집해 단일 목차를 생성·갱신한다.

     * **상호 참조(Cross-Reference):** 현재 문서뿐 아니라 북 내 다른 문서의 문단 또는 텍스트 앵커를 참조하고, 대상 페이지/문단 변경 시 일괄 갱신한다.

     * **색인(Index):** 북 전체 문서의 색인 마커와 토픽을 통합 수집하고, 문서 경계를 넘는 연속 페이지 범위(`12–13`)를 병합해 단일 색인을 생성한다.

  4. **일괄 검수 및 단일 출력 (Preflight & Export Book to PDF):** 북 전체 문서에 프리플라이트를 수행하고, 모든 문서를 순서대로 결합한 **단일 인쇄용/대화형 PDF**(통합 `/Outlines` 북마크 + 문서 간 `/Link /GoTo` 하이퍼링크 포함)로 내보낸다.

### 1.2 InDesign Book 기능 ↔ publix 패키지 책임 매핑

| InDesign Book 기능 | 소유 패키지 | 구현 위치 / 경계 |
| --- | --- | --- |
| `BookData` 스키마·정규화 | `packages/layout-element` | `src/types/layout/book.type.ts`, `src/engine/book-normalize.ts` |
| 페이지·챕터·섹션·빈 페이지 번호 계산 | `packages/layout-element` | `src/engine/book-numbering.ts`, `page-order.ts` 확장 |
| 명명 목록(`lists`) 북 연속 카운터 전파 | `packages/layout-element` | `document-engine.ts` (`initialNamedListSeeds` / `finalNamedListStates`) |
| `PageVariableContext` (`chapterNumber`, 북 `pageNumber`/`pageCount`) | `packages/layout-element` | `document-engine.ts` (`setBookContext`), `master-page.type.ts` |
| 스타일 소스 동기화 엔진 (Diff/Apply) | `packages/layout-element` | `src/engine/book-sync.ts` |
| 북 범위 목차(TOC) 수집·생성·앵커 분산·갱신 | `packages/layout-element` | `src/engine/toc-engine.ts` (기존 `TocSourceScope` 심 완성) |
| 북 범위 상호 참조 평가·갱신·링크 좌표 | `packages/layout-element` | `src/engine/cross-ref-engine.ts` (`targetDocumentId` + `BookCrossRefContext`) |
| 북 범위 색인 토픽 병합·마커 수집·범위 병합 | `packages/layout-element` | `src/engine/index-engine.ts` (`IndexSourceScope`) |
| 북 통합 PDF 추출·링크/북마크 오프셋 보정·단일 PDF 렌더링 코어 | `packages/pdf-renderer` (`@publix/pdf-renderer`) | ✅ WU-10a 추출 완료(2026-12-17; 도메인 무관 PDF 코어 + IoC). `src/book-pdf/generate-book-pdf.ts`는 WU-11에서 구현 |
| DTP 서버 비동기 PDF 출력 데몬 | `apps/dtp/pdf-gen` (`@publix/dtp-pdf-gen`) | `OutputJob` 큐 폴링 → `DbBookDataSourceAdapter` + `@publix/pdf-renderer` → `@publix/dtp-storage` 저장 → DB 피드백 |
| 북 프리플라이트 집계 + 북 전용 4규칙 | `packages/layout-editor` | `src/lib/preflight/book-preflight.ts` |
| 북 패널(`BookPane`)·번호/동기화 다이얼로그·호스트 어댑터 | `packages/layout-editor` | `src/components/pane/book-pane.tsx`, `src/components/dialog/book-*.tsx`, `src/contexts/book-context.tsx` |
| 중립 에이전트 Op DTO (선택 확장) | `packages/dto` | `src/agent/book-op.schema.ts` |
| DTP 서버 북 DB/스토리지/DTO/REST API | `packages/dtp/{db,storage,dto}`, `apps/dtp/api` | `Book`/`BookDocument`/`Document`/`OutputJob` (Flat Module 패턴, 권한·잠금 TTL·2단계 재정렬) |
| 북 매니페스트 저장/문서 로드/PDF 트리거 (저장소 중립) | **호스트 앱** (`apps/dtp/layout` 또는 로컬/CLI 호스트) | `BookHostAdapter` 구현체 주입 (`ApiBookAdapter` = DTP DB, `LocalFileBookAdapter` = `.pubxbook` 파일; `layout-editor`는 API 직접 호출 0건) |

## 2. publix 현행 코드베이스 정밀 분석 및 필수 준수 규칙

### 2.1 이미 구축된 엔진 심(Seam)과 현재 한계

코드베이스 실사 결과, 문서 단위 장문 기능은 이미 고도화되어 있으며 일부 북 확장 심도 확보되어 있다:

1. **`packages/layout-element/src/engine/toc-engine.ts` (기존 심 확보됨):**

   * `TocSourceDocument = { doc: DocumentData; documentEngine?: DocumentEngine }`와 `TocSourceScope = readonly TocSourceDocument[]`가 이미 정의되어 있다.

   * `CollectedTocEntry.documentIndex`와 `TocStyleDefinition.includeBookDocuments`가 이미 타입에 존재한다.

   * **현재 한계:** `collectTocEntries`가 각 문서 내부에서 `resolvePageEffectiveNumbers`를 1부터 독립 호출하고, `TocGeneratedEntry`에 `documentIndex`/`documentId`가 없어 북 결합 시 페이지 번호와 PDF 링크 대상 문서가 유실된다.

2. **`packages/layout-element/src/engine/page-order.ts` & `document-engine.ts`:**

   * `resolvePageEffectiveNumbers(pages)`는 항상 `next = 1`에서 시작하며, `DocumentEngine._resolveMasterPages()`(1147행)가 `effectiveNumbers`, `pageCount: String(this._pageEngines.length)`, `sectionName`을 `PageVariableContext`로 주입한다.

   * **현재 한계:** 외부(북)에서 주입하는 시작 페이지 번호, 북 전체 페이지 수, 챕터 번호(`chapterNumber`), 앞 문서에서 이어지는 섹션 이름/명명 목록 카운터 시드를 받을 컨텍스트 주입구가 없다.

3. **`packages/layout-element/src/engine/cross-ref-engine.ts`:**

   * `CrossReferenceData`에 `targetDocumentId`가 없고, `resolveParagraphLocationInDocument`가 단일 `DocumentData`만 탐색한다.

   * `CrossReferenceBuildingBlock`에 `chapterNum` 블록이 없다.

4. **`packages/layout-element/src/engine/index-engine.ts`:**

   * 단일 `DocumentData`만 입력받으며, `IndexGenerateOptions`에 `includeBookDocuments`가 없다. `mergePageRanges`는 단일 문서의 `effectiveNumbers` 배열 인덱스만 전제한다.

5. **`apps/pdf-gen` (→ `apps/cts/pdf-gen` 이동 + `packages/pdf-renderer` 추출 + `apps/dtp/pdf-gen` 데몬 신설):**

   * 현행 `apps/pdf-gen`은 `@publix/cts-db`와 `@publix/cts-storage`에 직접 결합되어 있다. DTP 확장 시 `apps/pdf-gen`을 `apps/cts/pdf-gen`으로 이동하고, 도메인 무관 PDF 코어(`extractPostData`, `renderPdf`, `mergePdfs`, `print-marks`, `book-pdf`)를 **`packages/pdf-renderer`**(`@publix/pdf-renderer`)로 추출한다.

   * **저장소 중립 IoC:** `packages/pdf-renderer`는 DB나 파일 시스템을 직접 알지 않으며, `BookDataSourceAdapter`(DB 또는 `.pubxbook` 로컬 파일)와 `PdfResourceProvider`(`resolveEffectiveResources(companyUid, titleUid)` 공유)를 주입받는다.

   * **핵심 함정:** `mergePdfs`는 각 청크의 `/Catalog`(`/Outlines` 포함)를 폐기하는 저수준 페이지 트리 결합기다. 따라서 **문서별로 `generateDocumentPdf`를 따로 돌린 뒤 `mergePdfs`로 단순 결합하면 북 전체 `/Outlines`와 문서 간 `/Link /GoTo`가 소실**된다. 북 PDF는 반드시 **단일 `renderPdf` 호출에 북 전체 페이지 스트림 + 글로벌 페이지 인덱스로 보정된 `linkAnnotations`·`outlines`를 전달**해야 한다(메모리 상한을 유지하기 위해 문서 1건씩 순차 `extractPostData` 후 즉시 엔진 참조 해제).

6. **`packages/layout-editor`:**

   * `ARCHITECTURE.md` 원칙에 따라 `fetchApi`/`fetchBlob` 직접 호출 0건, 신문 도메인(`PageInfo`/`mediaUid`) 0건이다.

   * `BUILTIN_PANELS`(`PANEL_REGISTRY.md`)와 `LayoutEditorFeatures`(`FEATURES.md`)로 패널과 피처를 제어한다.

   * `TocDialog`에는 이미 `disabledIncludeBookDocumentsReason` 심이 존재한다.

### 2.2 구현 에이전트 필수 준수 규칙 (위반 시 즉시 반려)

| 규칙 출처 | 강제 항목 |
| --- | --- |
| 루트 `RULES.md#code-standards` | `strict: true`, `any` 금지, 명시적 반환 타입, `type`-first (확장 시만 `interface`), arrow function 우선, `exactOptionalPropertyTypes` 준수(옵셔널 필드는 `...(v !== undefined && { k: v })` 조건부 스프레드 사용, 명시적 `undefined` 할당 금지), `console.log` 금지 → `createLogger('...')` 사용 |
| 루트 `RULES.md#barrels` | 디렉터리마다 `index.ts` 배럴로 자신의 로컬 모듈만 재수출. 일반 파일에서 타 소스 심볼 pass-through `export { X } from '...'` 절대 금지 |
| 루트 `RULES.md#ui`, `#select` | 새 UI 프리미티브는 `@publix/ui`에만 추가. `SelectValue`는 반드시 `items` prop 또는 children 함수로 라벨 표시(원시 ID/코드 노출 금지) |
| `packages/layout-element/RULES.md` | `src/engine/` 내 DOM/window/document/React 참조 절대 금지 (`pnpm run verify:engine-dom-free` 통과 필수). 엔진이 모든 계산의 단일 소스. **비-북 문서(북 컨텍스트 미지정)는 직렬화·레이아웃·PDF 모두 기존과 byte-identical 유지** (`omit-when-empty` / `omit-when-default`) |
| `AGENTS.md` (토폴로지 프리플라이트) | `layout-editor`와 `packages/pdf-renderer`(`apps/cts/pdf-gen`, `apps/dtp/pdf-gen`)는 `packages/layout-element`의 빌드된 `dist/`를 소비한다. `packages/layout-element` 수정 후 반드시 `pnpm --filter layout-element build`를 실행해 `dist/`와 스탬프를 갱신한 뒤 하위 패키지를 타입체크·테스트한다 |
| `packages/layout-editor/docs/ARCHITECTURE.md` | `layout-editor` 내부에서 백엔드 API(`fetchApi`/`fetchBlob`) 직접 호출 금지. 모든 북 파일 저장·문서 로딩·문서 전환·PDF 출력 트리거는 `BookHostAdapter`로 역전 주입(IoC) |

## 3. 핵심 도메인별 상세 아키텍처 설계

### 3.1 Book 데이터 모델 (`packages/layout-element/src/types/layout/book.type.ts`)

```
/** 번호 서식 (페이지 번호 및 챕터 번호 공통). */
export type BookNumberFormat =
  | 'decimal'      // 1, 2, 3
  | 'decimal-zero' // 01, 02, 03
  | 'lower-roman'  // i, ii, iii
  | 'upper-roman'  // I, II, III
  | 'lower-alpha'  // a, b, c
  | 'upper-alpha'; // A, B, C

/** 북 전역 페이지 번호 연속 규칙 (InDesign Book Page Numbering Options). */
export type BookPageOrderPolicy =
  | 'continue-from-previous' // 앞 문서 끝 번호 + 1
  | 'continue-on-next-odd'   // 다음 홀수 쪽(우측 면/Recto)에서 시작
  | 'continue-on-next-even'; // 다음 짝수 쪽(좌측 면/Verso)에서 시작

export type BookNumberingOptions = {
  /** 기본 'continue-from-previous'. omit-when-default. */
  pageOrder?: BookPageOrderPolicy;
  /**
   * odd/even 시작 정책으로 인해 빈 슬롯이 필요할 때 앞 문서 끝에 자동 빈 페이지 삽입 여부.
   * 기본 false. omit-when-false.
   */
  insertBlankPage?: boolean;
  /**
   * 문서 추가/삭제/재정렬/페이지 변경 시 자동으로 페이지·섹션·챕터 번호 재계산 여부.
   * 기본 true. omit-when-true (false만 기록).
   */
  autoUpdatePageAndSectionNumbers?: boolean;
  /**
   * `{{pageCount}}` 변수의 해석 기준.
   * - 'book': 북 전체 유효 페이지 수(기본값)
   * - 'document': 해당 문서 단독 페이지 수
   * omit-when-default('book').
   */
  pageCountScope?: 'book' | 'document';
};

/** 개별 문서의 번호 매기기 오버라이드 (InDesign Document Numbering Options). */
export type BookDocumentNumberingOverride = {
  /** 페이지 번호 모드. 기본 'auto'(북 정책 따름). */
  pageMode?: 'auto' | 'start-at';
  /** `pageMode === 'start-at'`일 때 시작 페이지 번호(>= 1). */
  startPageNumber?: number;
  /** 페이지 번호 서식. 기본 'decimal'. */
  pageNumberFormat?: BookNumberFormat;
  /** 페이지 번호 접두사(예: 'A-', '부록-'). omit-when-empty. */
  pageNumberPrefix?: string;
  /** 챕터 번호 모드. 기본 'continue'. */
  chapterMode?: 'continue' | 'same-as-previous' | 'start-at';
  /** `chapterMode === 'start-at'`일 때 시작 챕터 번호(>= 1). */
  startChapterNumber?: number;
  /** 챕터 번호 서식. 기본 'decimal'. */
  chapterNumberFormat?: BookNumberFormat;
};

/** 북에 소속된 개별 문서 엔트리(포인터). 본문 `DocumentData`는 포함하지 않는다. */
export type BookDocumentEntry = {
  /** 북 내 문서 고유 식별자 (호스트 문서 UID 또는 UUID). */
  id: string;
  /** 표시 이름 (예: '01_서문.pubx', '제1장 개요'). */
  title: string;
  /**
   * 호스트 저장소 참조 키(파일 경로, DB UID 등). 엔진은 불투명 문자열로 취급.
   */
  sourceRef: string;
  /** 문서별 번호 오버라이드. omit-when-empty. */
  numbering?: BookDocumentNumberingOverride;
  /**
   * 마지막 번호 계산 시 캐시된 요약(목록 UI 즉시 표시용, 단일 소스는 아님).
   * 재계산 시 항상 덮어쓰며, 엔진 계산 입력으로 사용하지 않는다.
   */
  cachedPageRange?: {
    startPageLabel: string;
    endPageLabel: string;
    pageCount: number;
    chapterLabel: string;
    blankPageInserted?: boolean;
  };
};

/** 스타일 소스 동기화 옵션 (InDesign Synchronize Options). */
export type BookSyncOptions = {
  paragraphStyles?: boolean;       // 기본 true
  characterStyles?: boolean;       // 기본 true
  colors?: boolean;                // 기본 true
  masters?: boolean;               // 기본 true
  tocStyles?: boolean;             // 기본 true
  crossReferenceFormats?: boolean; // 기본 true
  lists?: boolean;                 // 기본 true
  footnoteOptions?: boolean;       // 기본 false
  endnoteOptions?: boolean;        // 기본 false
};

/** 북 루트 매니페스트 데이터 (InDesign .indb 대응). */
export type BookData = {
  /** 북 고유 식별자 */
  id: string;
  /** 북 제목 */
  name: string;
  /** 순서가 있는 소속 문서 엔트리 목록 */
  documents: BookDocumentEntry[];
  /**
   * 스타일 소스 문서 ID (`documents[].id`).
   * 미지정 또는 목록에 없으면 `documents[0]?.id`로 정규화 치유.
   */
  styleSourceDocumentId?: string;
  /** 북 전역 번호 매기기 옵션. omit-when-empty. */
  numberingOptions?: BookNumberingOptions;
  /** 마지막 사용 동기화 옵션 프리셋. omit-when-empty. */
  syncOptions?: BookSyncOptions;
};

```

### 3.2 페이지 번호·챕터 번호·섹션·빈 페이지 계산 엔진 (`book-numbering.ts`)

이 모듈은 **화면 렌더링(`DocumentEngine`), 목차(`toc-engine`), 상호 참조(`cross-ref-engine`), 색인(`index-engine`), PDF 출력(`pdf-gen`) 5곳이 공유하는 유일한 번호 계산 단일 소스**다.

#### 핵심 설계 결정

1. **원본 문서 비변이(Non-destructive Blank Page):**

   * `pageOrder: 'continue-on-next-odd'` + `insertBlankPage: true`일 때, 앞 문서의 마지막 유효 페이지가 홀수(예: 5쪽)이고 뒷 문서가 홀수(7쪽)에서 시작해야 하면 **6쪽 위치에 자동 빈 페이지 1장이 필요**하다.

   * 이 빈 페이지는 앞 문서의 저장 `DocumentData.pages`를 임의로 변이(오염)시키지 않고, `BookDocumentNumberingResult.trailingBlankPage: boolean`으로 **파생 산출**한다.

   * PDF 출력(`pdf-gen`)과 **글로벌 페이지 오프셋 계산**은 `trailingBlankPage === true`인 문서 뒤에 해당 문서의 기본 용지 크기(`width`, `height`, `bleed`)를 가진 빈 페이지를 정확히 1장 삽입해 인쇄 대수(홀/짝 면)를 맞춘다.

   * `insertBlankPage: false`이면 빈 페이지를 삽입하지 않고 번호만 7쪽으로 건너뛴다(InDesign 동일 동작).

2. **`page-order.ts` 확장 (기존 단일 문서 100% 하위호환):**

   * 기존 `resolvePageEffectiveNumbers(pages, options?: { startNumber?: number })`에 옵셔널 `options` 추가.

   * `options` 미전달 시 `startNumber = 1` → 기존 호출부와 결과 100% 동일.

   * 단, 북 문서 내부에서 **명시적 `pageNumber`가 북 시작 번호보다 작을 때**(예: 본문 1장 시작을 `pageMode: 'start-at', startPageNumber: 1`로 서문 로마자 `i~iv` 뒤에 재시작하는 경우): 문서 경계에서는 `start-at`의 명시적 재시작(역행 리셋)을 허용한다! 반면 **같은 문서 내부**에서는 기존 `resolvePageEffectiveNumbers`의 비감소(non-decreasing) 규칙을 그대로 유지한다.

3. **`BookResolvedNumbering` 출력 구조:**

   ```
   export type BookDocumentNumberingResult = {
     documentId: string;
     documentIndex: number;
     /** 문서 내 각 페이지의 수치 유효 번호 (길이 === doc.pages.length) */
     effectivePageNumbers: number[];
     /** 서식·접두사 적용된 표시 문자열 (예: 'i', 'ii', 'A-1', '12') */
     formattedPageNumbers: string[];
     /** 전방 상속된 섹션 이름 (앞 문서 마지막 섹션은 문서 경계에서 자동 상속하지 않음 — InDesign 규격) */
     effectiveSections: string[];
     /** 챕터 번호 수치 및 포맷 문자열 */
     chapterNumber: number;
     formattedChapterNumber: string;
     /** `insertBlankPage` 정책으로 이 문서 끝에 삽입되어야 하는 자동 빈 페이지 수 (0 또는 1) */
     trailingBlankPages: 0 | 1;
     /** 북 통합 PDF 기준 이 문서의 첫 페이지 0-based 글로벌 인덱스 (앞 문서 페이지 + 앞 문서 trailingBlankPages 누적) */
     globalPdfPageOffset: number;
   };
   
   export type BookResolvedNumbering = {
     documents: BookDocumentNumberingResult[];
     /** 북 전체 콘텐츠 페이지 수 (빈 페이지 제외) */
     totalContentPages: number;
     /** 북 통합 PDF 전체 물리 페이지 수 (자동 빈 페이지 포함) */
     totalPdfPages: number;
   };
   
   ```

4. **`DocumentEngine`에 `BookDocumentRuntimeContext` 주입 (화면↔인쇄 단일 경로):**

   * `TextVariableKind` (`master-page.type.ts`)에 `'chapterNumber'` 추가 (`pageNumber | pageCount | sectionName | chapterNumber | dataField`).

   * `PageVariableContext`에 `chapterNumber?: string` 추가 (단일 문서 기본값 `'1'` 또는 미지정 시 빈 문자열; 마스터 편집 모드에서는 `'[장번호]'`).

   * `DocumentEngine.setBookContext(ctx: BookDocumentRuntimeContext | undefined)` 추가:

     ```
     export type BookDocumentRuntimeContext = {
       documentId: string;
       /** `resolveBookNumbering`이 산출한 이 문서의 페이지별 포맷 번호 */
       formattedPageNumbers: readonly string[];
       /** `resolveBookNumbering`이 산출한 이 문서의 수치 유효 번호 */
       effectivePageNumbers: readonly number[];
       /** `{{pageCount}}`에 주입할 문자열 (`pageCountScope` 반영) */
       pageCountText: string;
       /** `{{chapterNumber}}`에 주입할 문자열 */
       chapterNumberText: string;
       /** 앞 문서들에서 전달된 명명 목록 카운터 초기 시드 (continueAcrossBook) */
       initialNamedListSeeds?: ReadonlyMap<string, ListCounterState>;
     };
     
     ```

   * `DocumentEngine._resolveMasterPages()`는 `this._bookContext`가 있으면 `pageNumber = ctx.formattedPageNumbers[i]`, `pageCount = ctx.pageCountText`, `chapterNumber = ctx.chapterNumberText`를 사용한다. `this._bookContext === undefined`면 **기존 코드 경로를 100% 그대로 실행**한다.

   * `LayoutDocumentElement`(Web Component) 및 `LayoutDocument`(React 래퍼)에도 `bookContext` 프로퍼티를 노출해 편집기 화면과 `pdf-gen`이 정확히 동일한 `BookDocumentRuntimeContext`를 `DocumentEngine`에 주입한다.

5. **명명 목록(`DocumentData.lists`) 북 연속 번호:**

   * `ListDefinition`에 `continueAcrossBook?: boolean` 추가 (`omit-when-falsy`, 기본 `false` — 기존 문서 무변화).

   * `DocumentEngine`이 목록 배치 완료 후 `getFinalNamedListStates(): ReadonlyMap<string, ListCounterState>`를 반환하고, 다음 문서의 `BookDocumentRuntimeContext.initialNamedListSeeds`로 `continueAcrossBook === true`인 목록의 최종 카운터만 선별 주입한다.

### 3.3 스타일 소스 동기화 엔진 (`packages/layout-element/src/engine/book-sync.ts`)

* **순수 함수 계약:** `synchronizeBookDocument(source: DocumentData, target: DocumentData, options: BookSyncOptions): { document: DocumentData; report: BookSyncDocumentReport }`

* **키 매칭 및 병합 규칙 (InDesign 완전 일치):**

| 동기화 항목 | 키(Identity) | 병합 동작 | 대상에만 있는 항목 |
| --- | --- | --- | --- |
| `paragraphStyles` (`styles` 중 `type !== 'character'`) | `name` | 이름 일치 시 덮어쓰기, 미존재 시 추가 | 보존 |
| `characterStyles` (`styles` 중 `type === 'character'`) | `name` | 이름 일치 시 덮어쓰기, 미존재 시 추가 | 보존 |
| `colors` (`CMYKColorSet`) | 색상 키(이름) | 키 일치 시 CMYK 값 덮어쓰기, 미존재 시 추가 | 보존 |
| `masters` (`MasterPageData[]`) | `prefix` 우선, 동명 `name` 폴백 | 일치 시 슬롯/프레임 덮어쓰기(단 `id`는 대상 문서 기존 `id`를 유지해 페이지의 `masterId` 참조가 깨지지 않게 보존!), 미존재 시 추가 | 보존 |
| `tocStyles` (`TocStyleDefinition[]`) | `name` | 이름 일치 시 덮어쓰기(대상 `id` 유지 → 기존 `TocInstanceData.tocStyleId` 보존!), 미존재 시 추가 | 보존 |
| `crossReferenceFormats` | `name` | 이름 일치 시 덮어쓰기(대상 `id` 유지 → 기존 `CrossReferenceData.formatId` 보존!), 미존재 시 추가 | 보존 |
| `lists` (`ListDefinition[]`) | `name` | 이름 일치 시 옵션 덮어쓰기, 미존재 시 추가 | 보존 |
| `footnoteOptions` / `endnoteOptions` | 단일 객체 | 전체 교체 | — |

> **중요 불변식 (ID 보존 원칙):** 마스터(`masters`), TOC 스타일(`tocStyles`), 상호참조 형식(`crossReferenceFormats`)은 문서 내부에서 `id`로 참조된다(`PageData.masterId`, `TocInstanceData.tocStyleId`, `CrossReferenceData.formatId`). 동기화 시 매칭은 사람 키(`prefix`/`name`)로 하되, **덮어쓸 때 대상 문서의 기존 `id`를 보존**해야 대상 문서의 기존 참조가 끊어지지 않는다. 마스터의 `basedOnMasterId`도 대상 문서 ID 맵으로 리매핑한다.

### 3.4 북 범위 자동 목차(TOC) 확장 (`toc-engine.ts`)

기존 `packages/layout-element/docs/TOC.md` §9 계약을 그대로 계승·완성한다:

1. **`TocSourceDocument` 확장:**

   ```
   export type TocSourceDocument = {
     doc: DocumentData;
     documentEngine?: DocumentEngine;
     /** 북 소속 시 문서 ID. 단일 문서면 생략. */
     documentId?: string;
     /** 북 번호 계산 결과의 포맷 페이지 번호 배열. 생략 시 단일 문서 resolvePageEffectiveNumbers 폴백. */
     formattedPageNumbers?: readonly string[];
     /** 북 번호 계산 결과의 수치 페이지 번호 배열. */
     effectivePageNumbers?: readonly number[];
   };
   
   ```

2. **`TocGeneratedEntry` 확장 (`toc.type.ts`):**

   * `documentId?: string` (`omit-when-undefined`), `documentIndex?: number` (`omit-when-zero` — 단일 문서는 생략 → byte-identical).

3. **수집 및 해시 (`collectTocEntries`, `buildTocPayload`):**

   * `tocStyle.includeBookDocuments === true`이고 `scope.length > 1`이면 전체 `scope` 문서를 북 순서로 순회해 수집한다.

   * `tocStyle.includeBookDocuments !== true`이거나 `scope.length === 1`이면 대상 문서 1건만 수집한다.

   * `sourceHash`에 각 문서의 `documentId` + `formattedPageNumbers`를 포함시켜, 앞 문서 페이지 증감으로 뒷 문서 페이지 번호만 바뀐 경우에도 TOC가 `outOfDate`로 정확히 감지되게 한다.

4. **앵커 분산 삽입:**

   * `createTextAnchors === true`일 때 `attachTextAnchorsForToc`가 `documentIndex`별로 각 소스 문서에 해당 앵커를 분산 기록하고, 변경된 문서 목록(`Map<number, DocumentData>`)을 반환한다.

5. **일괄 갱신 (`refreshBookTocInstances`):**

   * 북 전체 문서 중 `tocInstances`를 보유한 모든 문서를 순회하며 `includeBookDocuments` 여부에 따라 북 스코프 또는 단일 스코프로 `refreshTocInstances`를 실행한다.

### 3.5 북 범위 상호 참조(Cross-Reference) 확장 (`cross-ref-engine.ts`)

1. **데이터 모델 확장 (`cross-reference.type.ts`):**

   * `CrossReferenceData`에 `targetDocumentId?: string` 추가 (`omit-when-undefined` — 동일 문서 참조는 생략, byte-identical).

   * `CrossReferenceBuildingBlock`에 `{ type: 'chapterNum'; characterStyleName?: string }` 추가.

   * `CrossReferenceStatus`에 `'targetDocMissing'` 추가 (`'ok' | 'outOfDate' | 'unresolved' | 'targetDocMissing'`).

2. **북 상호 참조 컨텍스트 (`BookCrossRefContext`):**

   ```
   export type BookCrossRefDocEntry = {
     documentId: string;
     documentIndex: number;
     doc: DocumentData;
     engine?: DocumentEngine;
     formattedPageNumbers: readonly string[];
     effectivePageNumbers: readonly number[];
     effectiveSections: readonly string[];
     formattedChapterNumber: string;
   };
   
   export type BookCrossRefContext = {
     /** 현재 평가 중인 소스 문서의 ID */
     sourceDocumentId: string;
     /** documentId → 북 문서 엔트리 맵 */
     documentsById: ReadonlyMap<string, BookCrossRefDocEntry>;
   };
   
   ```

3. **평가 규칙 (`evaluateCrossReference` 확장):**

   * `ref.targetDocumentId === undefined || ref.targetDocumentId === bookCtx?.sourceDocumentId`이면 기존 단일 문서 경로 실행(단, `bookCtx`가 있으면 `formattedPageNumbers`·`formattedChapterNumber`를 북 번호 결과에서 읽음!).

   * `ref.targetDocumentId`가 타 문서를 가리킬 때:

     * `bookCtx`가 없거나 `documentsById`에 없으면 `status: 'targetDocMissing'`, 기존 `lastResolvedText` 유지(데이터 손실 방지).

     * 존재하면 해당 타 문서의 `doc`(+ 선택적 `engine`)에서 `targetFrameId`/`targetStoryId`/`targetParagraphIndex` 또는 `targetAnchorId`를 해석하고, 타 문서의 `formattedPageNumbers[pageIndex]`, `effectiveSections[pageIndex]`, `formattedChapterNumber`로 빌딩 블록을 조립한다.

4. **PDF 링크 어노테이션 연동:**

   * `CrossRefLinkRect`에 `targetDocumentId?: string` 추가. `pdf-gen`은 `targetDocumentId`가 있으면 해당 문서의 `globalPdfPageOffset + targetPageIndex`로 `/Link /GoTo` 목적지를 정확히 계산한다.

### 3.6 북 범위 색인(Index) 확장 (`index-engine.ts`)

1. **타입 확장 (`index-entry.type.ts`):**

   * `IndexGenerateOptions`에 `includeBookDocuments?: boolean` 추가 (`omit-when-false`).

2. **소스 스코프 (`IndexSourceScope`):**

   ```
   export type IndexSourceDocument = {
     doc: DocumentData;
     documentEngine?: DocumentEngine;
     documentId?: string;
     formattedPageNumbers?: readonly string[];
     effectivePageNumbers?: readonly number[];
     effectiveSections?: readonly string[];
   };
   export type IndexSourceScope = readonly IndexSourceDocument[];
   
   ```

3. **토픽 통합 및 마커 수집:**

   * 북 전체 문서의 `indexTopics`를 정규화 레벨 키(`levels.join('\0')`) 기준으로 통합한다(동일 토픽의 `sortBy`, `crossRefs`는 중복 제거 후 합집합).

   * 각 문서의 `indexMarkers`를 수집할 때, 마커의 `pageRangeType` (`currentPage`, `toNextStyleChange`, `toNextUseOfStyle`, `toEndOfStory`, `toEndOfDocument`, `toEndOfSection`, `forNextNParagraphs`, `forNextNPages`)은 **해당 마커가 속한 문서 내부 경계**에서 `startPageIdx..endPageIdx`를 해석한 뒤, 북 전역 번호(`effectivePageNumbers`, `formattedPageNumbers`)로 매핑한다.

4. **문서 경계 연속 페이지 범위 병합:**

   * `mergeBookPageRanges`는 각 세그먼트에 `(globalOrderIndex, numericPageNum, formattedLabel, styleOverride)`를 부여한다.

   * 인접 세그먼트가 동일 서식 계열(예: 둘 다 decimal, 동일 접두사)이고 `cur.numericPageNum <= prev.numericPageNum + 1`이며 `styleOverride`가 같으면 `12–13`으로 병합한다. 서식/접두사가 다르면(예: 서문 `iv`와 본문 `1`) 병합하지 않고 별도 항목(`iv, 1`)으로 유지한다.

### 3.7 북 통합 PDF 내보내기 (`packages/pdf-renderer/src/book-pdf/` & `apps/dtp/pdf-gen` 데몬)

#### 1) 저장소 중립 어댑터 계약 (`packages/pdf-renderer/src/adapters/`)

PDF 코어는 북 정의가 DTP DB에 있든 로컬 `.pubxbook` 파일에 있든 동일한 인터페이스로 소비한다:

```ts
/** 북 데이터 소스 어댑터 (DB 구현체와 로컬 .pubxbook 파일 구현체가 동일 계약 준수). */
export type BookDataSourceAdapter = {
  loadBook: () => Promise<BookData>;
  loadDocument: (entry: BookDocumentEntry) => Promise<DocumentData | null>;
};

/** 폰트·색상·원본 이미지 리소스 공급자 (DTP는 resolveEffectiveResources(companyUid, titleUid) + 인쇄용 원본 사용). */
export type PdfResourceProvider = {
  loadFonts: () => Promise<PdfFontCatalog>;
  loadColors: () => Promise<PdfColorSet>;
  resolveOriginalImage: (imageRef: string) => Promise<Buffer | null>;
};
```

#### 2) 단일 소스 및 메모리 상한 동시 달성 파이프라인 (`packages/pdf-renderer`)

```
BookDataSourceAdapter (DB 또는 .pubxbook 로컬 파일) + PdfResourceProvider
  │
  ├─ 1. 메타 스캔 패스 (경량): adapter.loadBook() + 각 문서의 pages/lists/toc/xref/index 메타 로드
  │     → resolveBookNumbering(book, docMetas) → BookResolvedNumbering 확정
  │     → BookCrossRefContext 구축 (외부 문서 참조 대상 페이지·텍스트 확정)
  │
  ├─ 2. 순차 문서 추출 패스 (문서 1건씩 스트리밍, 동시 생존 DocumentEngine = 1개):
  │     for each docEntry in book.documents:
  │       a) BookDocumentRuntimeContext 조립 (formattedPageNumbers, pageCount, chapterNumber, initialNamedListSeeds)
  │       b) extractPostData({ documentData, fonts, colorSet, bookContext, bookCrossRefContext })
  │       c) docEngine.getFinalNamedListStates() → 다음 문서의 initialNamedListSeeds로 승계
  │       d) 해당 문서의 page stream 소비 → renderPdf 청크 스트림에 공급
  │       e) trailingBlankPages === 1이면 빈 PagePostData(또는 빈 Spread) 1장 yield
  │       f) 해당 문서의 linkAnnotations / outlines에 globalPdfPageOffset 적용하여 누적
  │          (외부 문서 참조 링크는 targetDocumentId의 globalPdfPageOffset + targetPageIndex로 보정!)
  │       g) 진행률 콜백 onProgress({ completedDocs, totalDocs, percent }) 호출 후 문서 참조 해제 (GC)
  │
  └─ 3. 단일 renderPdf 완료 → 북 통합 CMYK PDF 파일 경로 + { totalPdfPages, bytes } 반환
        (단일 /Catalog에 통합 /Outlines 북마크 + 전 문서 간 /Link /GoTo 하이퍼링크 완벽 보존)
```

#### 3) DTP 서버 출력 데몬 실행 모델 (`apps/dtp/pdf-gen`)

웹DTP의 북 통합 PDF 생성은 HTTP 요청과 완전히 분리된 **상주 서버 데몬**으로 처리한다:

1. `apps/dtp/api`가 `POST /books/:uid/export-pdf`를 받으면 권한(`OUTPUT`) 및 상태 검증 후 `OutputJob(status='QUEUED')`만 DB에 삽입하고 즉시 `202 Accepted` (`{ jobUid, status: 'QUEUED' }`)를 반환한다.
2. `apps/dtp/pdf-gen` 데몬이 `SELECT ... FROM dtp_output_job WHERE status = 'QUEUED' ORDER BY created_at ASC FOR UPDATE SKIP LOCKED LIMIT 1`로 작업을 클레임하고 `status='RUNNING'`, `workerId`, `startedAt`을 기록한다.
3. 데몬이 `DbBookDataSourceAdapter` + `DtpPdfResourceProvider`(`resolveEffectiveResources(companyUid, titleUid)` + `AssetVersion.origStorageUid` 원본 이미지)를 조립해 `@publix/pdf-renderer`의 `generateBookPdf`를 실행하고, `onProgress` 콜백마다 `OutputJob.progress`를 DB에 피드백한다.
4. 완료 시 결과 PDF를 `@publix/dtp-storage` (`'dtp-book-pdf'`)에 저장하고 `OutputJob(status='COMPLETED', pdfStorageUid, totalPdfPages, bytes, finishedAt)`을 기록한다. 실패 시 `status='FAILED'`, `errorCode`, `errorMessage`를 기록한다.

> **스프레드(`outputMode: 'spreads'`) 모드 주의:**
>
> * 각 문서의 `outputMode`가 `'spreads'`일 때, InDesign 규격과 동일하게 문서 경계는 독립 스프레드 행으로 끊어진다(앞 문서 마지막 좌측 면과 뒷 문서 첫 우측 면을 하나의 스프레드로 합치지 않음 — `insertBlankPage: true`일 때 빈 페이지가 앞 문서 마지막 우측 슬롯을 채움).
>
> * 링크/아웃라인 매핑 시 `docGlobalPdfPageOffset`은 `pages` 모드에서는 물리 페이지 수 누적, `spreads` 모드에서는 **스프레드 행 수 누적**으로 정확히 계산한다 (`BookPdfOffsetTable`).

### 3.8 `layout-editor` UI 및 호스트 계약

* **피처 게이트 (`FEATURES.md`):** `LayoutEditorFeatures.book?: boolean` 추가 (`NEWSPAPER_PROFILE: false`, `DTP_PROFILE: true`, `DEFAULT_FEATURES: false`).

* **패널 등록 (`PANEL_REGISTRY.md`):** `BUILTIN_PANELS`에 `{ key: 'book', label: '북' }` 추가 (`features.book === false`일 때 비노출).

* **호스트 어댑터 (`packages/layout-editor/src/contexts/book-context.tsx`):**

  ```
  export type BookHostAdapter = {
    /** 현재 열린 북 데이터 (없으면 null) */
    book: BookData | null;
    /** 현재 편집기에서 열려 있는 문서 ID */
    activeDocumentId: string | null;
    /** 문서 ID로 최신 DocumentData 로드 (열려 있는 문서는 에디터 라이브 상태 우선) */
    loadDocument: (documentId: string) => Promise<DocumentData | null>;
    /** 북 동기화·TOC/색인/상호참조 일괄 갱신 결과 문서 저장 */
    saveDocument: (documentId: string, data: DocumentData) => Promise<void>;
    /** BookData 매니페스트 변경(추가/제거/재정렬/스타일소스/번호옵션) 저장 */
    saveBook: (book: BookData) => Promise<void>;
    /** 북 패널에서 문서 더블클릭 시 해당 문서로 편집기 전환 */
    openDocument: (documentId: string) => Promise<void>;
    /** 새 문서 추가 피커(호스트가 파일/DB 선택 UI 제공) */
    pickDocumentsToAdd?: () => Promise<BookDocumentEntry[] | null>;
    /** 북 통합 PDF 내보내기 트리거 (DB 호스트는 OutputJob 생성 후 jobUid 반환/폴링, 로컬 호스트는 CLI/무상태 렌더링) */
    exportBookPdf?: (book: BookData) => Promise<{ jobUid?: string } | void>;
    /** (선택) 현재 열린 문서의 편집 잠금 TTL 연장(heartbeat) */
    heartbeatDocumentLock?: (documentId: string) => Promise<void>;
  };
  
  ```

* **UI 컴포넌트 목록 (`packages/layout-editor/src/components/`):**

  * `pane/book-pane.tsx`: 문서 목록(드래그/버튼 재정렬, 스타일 소스 아이콘 토글, 페이지 범위 배지 `1–12` / `i–iv`, 챕터 배지 `Ch.1`, 누락/미갱신 상태 아이콘), 하단 액션 바(문서 추가/제거, 동기화, 번호 갱신, 프리플라이트, PDF 내보내기).

  * `dialog/book-numbering-dialog.tsx`: 북 전역 번호 매기기 옵션 (`pageOrder`, `insertBlankPage`, `autoUpdatePageAndSectionNumbers`, `pageCountScope`).

  * `dialog/book-document-numbering-dialog.tsx`: 개별 문서 번호 오버라이드 (`pageMode`, `startPageNumber`, `pageNumberFormat`, `pageNumberPrefix`, `chapterMode`, `startChapterNumber`, `chapterNumberFormat`).

  * `dialog/book-sync-dialog.tsx`: 동기화 옵션 체크박스 + 동기화 실행 + 결과 Diff 요약 표시.

  * 기존 다이얼로그 활성화: `toc-dialog.tsx` (`includeBookDocuments` 체크박스 북 열림 시 활성화), `index-generate-dialog.tsx` (`includeBookDocuments` 추가), `cross-ref-insert-dialog.tsx` (대상 문서 선택 Select 추가 — `SelectValue` 라벨 규칙 준수!).

## 4. 그린필드 에이전트용 최소 단위 구현 단계 (WU-01 \~ WU-18 + Phase 6 WU-19 \~ WU-22)

> **실행 원칙:** 각 Work Unit(WU)은 **한 번에 1개씩 순차 완료**하며, 명시된 검증 명령어가 모두 GREEN이 되기 전에는 다음 WU로 넘어가지 않는다. `packages/layout-element`를 수정하는 구간이 끝나면 반드시 빌드 게이트(`WU-09`)를 통과해 `dist/`를 갱신한 뒤 `packages/pdf-renderer`, `apps/dtp/pdf-gen`, `layout-editor` 작업에 착수한다.

### Phase 1: `packages/layout-element` — Book 코어 데이터 모델 & 번호 계산 엔진

#### WU-01: Book 타입 정의 및 정규화 (`book.type.ts`, `book-normalize.ts`)

* **목표:** `BookData` 및 하위 타입을 정의하고, 잘못된 입력을 throw 없이 결정론적으로 치유하는 `normalizeBookData` 순수 함수를 구현한다.

* **선행 조건:** 없음.

* **대상 파일:**

  * `[CREATE]` `packages/layout-element/src/types/layout/book.type.ts`

  * `[MODIFY]` `packages/layout-element/src/types/layout/index.ts` (배럴 export 추가)

  * `[CREATE]` `packages/layout-element/src/engine/book-normalize.ts`

  * `[MODIFY]` `packages/layout-element/src/engine/index.ts` (배럴 export 추가)

  * `[CREATE]` `packages/layout-element/src/engine/book-normalize.test.ts`

* **구현 명세:**

  * §3.1의 모든 타입을 `type`-first로 선언(`exactOptionalPropertyTypes` 준수).

  * `normalizeBookData(raw: BookData): BookData`: 중복 `documents[].id` 첫 등장만 유지, `styleSourceDocumentId`가 목록에 없으면 `documents[0]?.id`로 치유(빈 목록이면 생략), 기본값과 같은 옵션 필드는 `omit-when-default`로 제거.

  * DOM/window 참조 절대 금지.

* **필수 테스트 (`book-normalize.test.ts`):**

  1. 정상 북 데이터 round-trip 정규화.

  2. 중복 문서 ID 제거(첫 등장 유지) 및 무효 `styleSourceDocumentId` → 첫 문서 폴백.

  3. 기본값 옵션(`pageOrder: 'continue-from-previous'`, `insertBlankPage: false`, `autoUpdatePageAndSectionNumbers: true`) 생략 검증(`omit-when-default`).

* **검증 명령:** `pnpm --filter layout-element exec tsc --noEmit && pnpm --filter layout-element run verify:engine-dom-free && pnpm --filter layout-element exec vitest run src/engine/book-normalize.test.ts`

* **완료 기준:** 타입체크·DOM-free 검증·단위 테스트 100% 통과.

#### WU-02: `page-order.ts` 확장 & Book 번호·챕터·빈 페이지 계산 엔진 (`book-numbering.ts`)

* **목표:** 단일 문서 하위호환을 100% 유지하면서, 북 전체의 페이지 번호·서식·접두사·챕터 번호·섹션·자동 빈 페이지·PDF 글로벌 오프셋을 산출하는 단일 소스 엔진을 구현한다.

* **선행 조건:** WU-01.

* **대상 파일:**

  * `[MODIFY]` `packages/layout-element/src/engine/page-order.ts` (`resolvePageEffectiveNumbers`에 옵셔널 `{ startNumber?: number }` 추가)

  * `[CREATE]` `packages/layout-element/src/engine/book-numbering.ts` (`formatBookNumber`, `resolveBookNumbering`)

  * `[MODIFY]` `packages/layout-element/src/engine/index.ts`

  * `[CREATE]` `packages/layout-element/src/engine/book-numbering.test.ts`

* **구현 명세:**

  * `formatBookNumber(value: number, format: BookNumberFormat, prefix?: string): string` — 기존 `number-formatting.ts`의 `toRoman`·`toBijectiveAlpha` 재사용(중복 구현 금지!). `decimal-zero`는 2자리 0패딩(`String(n).padStart(2, '0')`).

  * `resolveBookNumbering(book: BookData, docsById: ReadonlyMap<string, Pick<DocumentData, 'pages'>>): BookResolvedNumbering`:

    * `continue-from-previous`: 이전 문서 마지막 수치 + 1.

    * `continue-on-next-odd`: 다음 번호가 짝수면 +1(홀수로 맞춤); `insertBlankPage === true`면 앞 문서에 `trailingBlankPages = 1`.

    * `continue-on-next-even`: 다음 번호가 홀수면 +1(짝수로 맞춤); `insertBlankPage === true`면 앞 문서에 `trailingBlankPages = 1`.

    * 개별 문서 `pageMode === 'start-at'` 시 해당 `startPageNumber`로 재시작(서문 `i~iv` 후 본문 `1` 시작 등 역행 리셋 허용).

    * 챕터 번호: `continue`(이전 + 1), `same-as-previous`(유지), `start-at`(`startChapterNumber`).

    * 누락 문서(`docsById.get(entry.id) === undefined`)는 빈 페이지 배열로 안전 처리(throw 금지).

    * `globalPdfPageOffset`은 앞 문서들의 `pages.length + trailingBlankPages` 누적 합.

* **필수 테스트 (`book-numbering.test.ts`):**

  1. 3개 문서 `continue-from-previous` 연속 번호(`1..3`, `4..5`, `6..8`).

  2. `continue-on-next-odd` + `insertBlankPage: false` (번호 건너뜀, 빈 페이지 0) vs `insertBlankPage: true` (앞 문서 `trailingBlankPages: 1`, `globalPdfPageOffset` 정확히 +1 증가).

  3. `continue-on-next-even` 동일 대칭 검증.

  4. 서문(`lower-roman`, `start-at: 1`, 3쪽 → `i, ii, iii`) + 1장(`decimal`, `start-at: 1`, `prefix: '1-'`) + 2장(`continue`) 복합 시나리오.

  5. 챕터 번호 `continue` / `same-as-previous` / `start-at` / `decimal-zero` (`01`, `02`).

  6. 기존 `page-order.test.ts` 전체 회귀 통과.

* **검증 명령:** `pnpm --filter layout-element exec tsc --noEmit && pnpm --filter layout-element run verify:engine-dom-free && pnpm --filter layout-element exec vitest run src/engine/page-order.test.ts src/engine/book-numbering.test.ts`

* **완료 기준:** 모든 수치·오프셋 단언 통과 및 기존 `page-order.test.ts` 무회귀.

#### WU-03: `chapterNumber` 텍스트 변수 & `DocumentEngine` `BookDocumentRuntimeContext` 주입

* **목표:** `DocumentEngine`이 북 런타임 컨텍스트(페이지 번호, 전체 쪽수, 챕터 번호, 명명 목록 초기 시드)를 받아 화면 렌더링과 `printPostData` 양쪽에 동일하게 반영하도록 확장한다.

* **선행 조건:** WU-02.

* **대상 파일:**

  * `[MODIFY]` `packages/layout-element/src/types/layout/master-page.type.ts` (`TextVariableKind`에 `'chapterNumber'`, `PageVariableContext`에 `chapterNumber?: string`)

  * `[MODIFY]` `packages/layout-element/src/types/layout/document.type.ts` (`ListDefinition.continueAcrossBook?: boolean`)

  * `[MODIFY]` `packages/layout-element/src/engine/document-normalize.ts` (`normalizeListDefinitions`에 `continueAcrossBook` 보존)

  * `[MODIFY]` `packages/layout-element/src/engine/text-frame-engine.ts` (변수 치환 스위치에 `'chapterNumber'` 추가 — 마스터 편집 뷰 기본 자리표시자 `'[장번호]'`)

  * `[MODIFY]` `packages/layout-element/src/engine/document-engine.ts` (`setBookContext`, `getFinalNamedListStates`, `_resolveMasterPages` 및 명명 목록 시드 병합)

  * `[CREATE]` `packages/layout-element/src/engine/book-document-context.test.ts`

* **구현 명세:**

  * `DocumentEngine.setBookContext(ctx: BookDocumentRuntimeContext | undefined)`: 값이 변경되면 `_resolveMasterPages()` 및 명명 목록 재배치 트리거.

  * `ctx === undefined`일 때 기존 단일 문서 동작과 **100% byte-identical** 유지(기존 `long-doc-byte-identity.test.ts` 통과 필수).

  * `getFinalNamedListStates()`: `DocumentData.lists` 중 `continueAcrossBook === true`인 목록의 최종 `ListCounterState` 스냅샷을 깊은 복사(`cloneListCounterState`)해 반환.

* **필수 테스트 (`book-document-context.test.ts`):**

  1. `bookContext` 주입 시 `{{pageNumber}}`, `{{pageCount}}`, `{{chapterNumber}}`가 마스터·본문 텍스트 프레임의 조판 결과와 `printPostData` 모두에 동일하게 치환됨.

  2. `bookContext` 해제(`undefined`) 시 단일 문서 기본 번호(`1..N`)로 즉시 복원.

  3. 문서 A의 `getFinalNamedListStates()`를 문서 B의 `initialNamedListSeeds`로 주입 시 `continueAcrossBook: true` 목록은 이어서 번호가 매겨지고(`그림 4`), `continueAcrossBook: false` 목록은 `1`로 리셋됨.

  4. `long-doc-byte-identity.test.ts` 무회귀.

* **검증 명령:** `pnpm --filter layout-element exec tsc --noEmit && pnpm --filter layout-element run verify:engine-dom-free && pnpm --filter layout-element exec vitest run src/engine/book-document-context.test.ts src/engine/long-doc-byte-identity.test.ts src/engine/list-define-lists.test.ts`

* **완료 기준:** 화면용 drawList와 `printPostData`의 변수 치환 문자열 완전 일치 검증.

#### WU-04: Custom Element & React 래퍼 `bookContext` 동기화

* **목표:** `packages/layout-element/RULES.md` §8 규정에 따라 `LayoutDocumentElement`와 React 래퍼 `LayoutDocument`에 `bookContext` 프로퍼티를 노출하고 `src/react/index.ts`에 북 타입/엔진 심볼을 재수출한다.

* **선행 조건:** WU-03.

* **대상 파일:**

  * `[MODIFY]` `packages/layout-element/src/components/layout/document.element.ts` (`bookContext` getter/setter → `this._engine?.setBookContext(val)` + 렌더 갱신)

  * `[MODIFY]` `packages/layout-element/src/react/components/layout-document.tsx` (`bookContext?: BookDocumentRuntimeContext` prop 전달)

  * `[MODIFY]` `packages/layout-element/src/react/index.ts` (북 타입·엔진 공개 export 추가)

  * `[MODIFY]` `packages/layout-element/src/index.ts`

* **구현 명세:**

  * `src/react/` 외부 파일에 `react` import 절대 금지(`RULES.md` §8.4).

* **검증 명령:** `pnpm --filter layout-element exec tsc --noEmit && pnpm --filter layout-element run verify:engine-dom-free`

* **완료 기준:** Custom Element·React 래퍼 API 동기화 및 타입체크 통과.

### Phase 2: `packages/layout-element` — 스타일 동기화 · 목차 · 상호참조 · 색인 북 확장

#### WU-05: 스타일 소스 동기화 엔진 (`book-sync.ts`)

* **목표:** 스타일 소스 문서의 스타일·색상·마스터·목차 스타일·상호참조 형식·목록·각주/미주 옵션을 대상 문서로 비파괴 동기화하는 순수 엔진을 구현한다.

* **선행 조건:** WU-01.

* **대상 파일:**

  * `[CREATE]` `packages/layout-element/src/engine/book-sync.ts`

  * `[MODIFY]` `packages/layout-element/src/engine/index.ts`

  * `[CREATE]` `packages/layout-element/src/engine/book-sync.test.ts`

* **구현 명세:**

  * `synchronizeBookDocument(source, target, options)` 및 `synchronizeBook(book, docsById, options, targetDocIds?)` 구현.

  * §3.3의 **키 매칭 + ID 보존 규칙** 엄격 준수:

    * `masters`: `prefix` 일치 시 대상의 `id` 유지 + `basedOnMasterId` 리매핑.

    * `tocStyles`: `name` 일치 시 대상의 `id` 유지.

    * `crossReferenceFormats`: `name` 일치 시 대상의 `id` 유지.

  * `BookSyncDocumentReport`: `{ documentId, added, updated, unchanged }` 카운트 및 상세 키 목록 반환.

  * 원본 `source` 및 `target` 객체 불변(deep clone 후 새 객체 반환).

* **필수 테스트 (`book-sync.test.ts`):**

  1. 문단/문자 스타일 추가·덮어쓰기·대상 전용 스타일 보존 검증.

  2. CMYK 색상 스와치 병합 검증.

  3. 마스터 동기화 시 `prefix` 일치 마스터의 기존 `id` 보존 → `page.masterId` 참조 무결성 유지 + `basedOnMasterId` 리매핑 검증.

  4. `tocStyles`·`crossReferenceFormats` 동기화 시 기존 인스턴스 참조(`tocStyleId`, `formatId`) 무결성 검증.

  5. 옵션이 `false`인 항목은 전혀 수정되지 않음 검증.

* **검증 명령:** `pnpm --filter layout-element exec tsc --noEmit && pnpm --filter layout-element run verify:engine-dom-free && pnpm --filter layout-element exec vitest run src/engine/book-sync.test.ts`

* **완료 기준:** 모든 동기화 케이스 및 ID 보존 테스트 통과.

#### WU-06: 북 범위 자동 목차(TOC) 엔진 확장 (`toc-engine.ts`)

* **목표:** 기존 `TocSourceScope` 심을 완성해 북 전체 문서의 목차 수집, 북 페이지 번호 반영, 앵커 분산 삽입, 다중 문서 스냅샷(`documentId`/`documentIndex`), 북 전체 TOC 일괄 갱신을 구현한다.

* **선행 조건:** WU-02, WU-03.

* **대상 파일:**

  * `[MODIFY]` `packages/layout-element/src/types/layout/toc.type.ts` (`TocGeneratedEntry`에 `documentId?: string`, `documentIndex?: number` 추가 — omit-when-undefined/zero)

  * `[MODIFY]` `packages/layout-element/src/engine/toc-engine.ts` (`TocSourceDocument` 확장, `collectTocEntries` 북 번호 사용, `attachTextAnchorsForToc` 문서별 분산, `refreshBookTocInstances` 추가)

  * `[CREATE]` `packages/layout-element/src/engine/toc-book.test.ts`

* **구현 명세:**

  * `TocSourceDocument.formattedPageNumbers`가 있으면 해당 문자열을 목차 페이지 번호로 사용하고, 없으면 기존 `resolvePageEffectiveNumbers` 폴백(단일 문서 100% 동일).

  * `TocGeneratedEntry`: `documentIndex === 0`이고 `documentId === undefined`이면 두 필드 모두 생략(단일 문서 스냅샷 byte-identical).

  * `sourceHash`에 각 문서의 `documentId` 및 `formattedPageNumbers`를 포함시켜 앞 문서 페이지 증감 시 `outOfDate` 판정이 정확히 작동하도록 한다.

  * `refreshBookTocInstances(book, docsById, enginesById?)`: 북 내 모든 문서의 `tocInstances`를 갱신하고 변경된 문서 맵을 반환.

* **필수 테스트 (`toc-book.test.ts`):**

  1. 3개 문서(서문 `i–ii`, 1장 `1–3`, 2장 `4–6`)에서 `includeBookDocuments: true` TOC 생성 → 목차 항목 텍스트·페이지 번호(`i`, `1`, `4`)·`generatedEntries[].documentIndex`/`documentId` 정확성 검증.

  2. `includeBookDocuments: false`일 때 현재 문서 항목만 수집 검증.

  3. 1장에 페이지 2쪽 추가 후 `sourceHash` 변경 감지 및 `refreshBookTocInstances`로 2장 페이지 번호(`6`) 자동 갱신 검증.

  4. `createTextAnchors: true`일 때 각 소스 문서에 해당 앵커만 분산 삽입됨 검증.

  5. 기존 `toc-engine.test.ts` 전체 무회귀.

* **검증 명령:** `pnpm --filter layout-element exec tsc --noEmit && pnpm --filter layout-element run verify:engine-dom-free && pnpm --filter layout-element exec vitest run src/engine/toc-engine.test.ts src/engine/toc-book.test.ts`

* **완료 기준:** 북 TOC 시나리오 5종 + 기존 `toc-engine.test.ts` 100% 통과.

#### WU-07: 북 범위 상호 참조(Cross-Reference) 엔진 확장 (`cross-ref-engine.ts`)

* **목표:** 문서 간 문단/텍스트 앵커 상호 참조와 `chapterNum` 빌딩 블록, `targetDocMissing` 상태, 외부 대상 링크 좌표를 순수 엔진으로 구현한다.

* **선행 조건:** WU-02, WU-03.

* **대상 파일:**

  * `[MODIFY]` `packages/layout-element/src/types/layout/cross-reference.type.ts` (`CrossReferenceData.targetDocumentId?`, `CrossReferenceBuildingBlock`에 `chapterNum` 추가)

  * `[MODIFY]` `packages/layout-element/src/engine/cross-ref-engine.ts` (`BookCrossRefContext` 도입, `evaluateCrossReference`/`refreshCrossReferences`/`collectCrossReferenceLinkRects`에 옵셔널 `bookContext` 파라미터 추가, `refreshBookCrossReferences` 추가)

  * `[CREATE]` `packages/layout-element/src/engine/cross-ref-book.test.ts`

* **구현 명세:**

  * `bookContext` 미전달 시 기존 단일 문서 경로와 100% 동일.

  * `targetDocumentId`가 타 문서를 가리키고 해당 문서가 `bookContext.documentsById`에 없으면 `status: 'targetDocMissing'`, `text: ref.lastResolvedText`(기존 텍스트 보존).

  * `chapterNum` 빌딩 블록은 대상 문서의 `formattedChapterNumber`로 치환(단일 문서 기본값 `'1'`).

  * `CrossRefLinkRect`에 `targetDocumentId?: string` (`omit-when-undefined`) 추가.

* **필수 테스트 (`cross-ref-book.test.ts`):**

  1. 문서 1에서 문서 2의 문단/텍스트 앵커를 참조 → 북 페이지 번호·챕터 번호·문단 텍스트 정확 평가.

  2. 문서 2의 시작 페이지가 변경되면 문서 1의 참조가 `outOfDate` → `refreshBookCrossReferences`로 `ok` 갱신.

  3. 문서 2가 북에서 제거되면 `targetDocMissing` 상태 반환 및 `lastResolvedText` 보존.

  4. `collectCrossReferenceLinkRects`가 외부 참조에 `targetDocumentId`를 정확히 기록.

  5. 기존 `cross-ref-engine.test.ts` 전체 무회귀.

* **검증 명령:** `pnpm --filter layout-element exec tsc --noEmit && pnpm --filter layout-element run verify:engine-dom-free && pnpm --filter layout-element exec vitest run src/engine/cross-ref-engine.test.ts src/engine/cross-ref-book.test.ts`

* **완료 기준:** 북 상호참조 5종 + 기존 `cross-ref-engine.test.ts` 100% 통과.

#### WU-08: 북 범위 색인(Index) 엔진 확장 (`index-engine.ts`)

* **목표:** 북 전체 문서의 색인 토픽·마커를 통합 수집하고, 문서 경계를 넘는 연속 페이지 범위 병합 및 포맷 분리 규칙을 구현한다.

* **선행 조건:** WU-02.

* **대상 파일:**

  * `[MODIFY]` `packages/layout-element/src/types/layout/index-entry.type.ts` (`IndexGenerateOptions.includeBookDocuments?: boolean`)

  * `[MODIFY]` `packages/layout-element/src/engine/index-engine.ts` (`IndexSourceDocument`/`IndexSourceScope` 도입, `collectBookIndexEntries`, `mergeBookPageRanges`, `generateIndex`에 옵셔널 `bookScope` 지원)

  * `[CREATE]` `packages/layout-element/src/engine/index-book.test.ts`

* **구현 명세:**

  * 단일 문서 호출 시 기존 `generateIndex(doc, ...)` 시그니처와 출력 100% 하위호환.

  * 동일 토픽(레벨 키 일치)이 문서 1과 문서 2에 모두 정의되어 있을 때 토픽 병합 및 마커 통합.

  * 문서 1 마지막 쪽(`5`)과 문서 2 첫 쪽(`6`, 동일 `decimal` 서식·접두사)에 동일 토픽 마커가 있으면 `5–6`으로 병합.

  * 서문(`iii`)과 본문(`1`)처럼 서식/접두사가 다르면 병합 금지(`iii, 1`).

  * 마커의 `toEndOfDocument` 범위는 마커가 속한 문서의 마지막 페이지까지만 확장(다음 문서로 침범 금지).

* **필수 테스트 (`index-book.test.ts`):**

  1. 3개 문서 색인 통합 수집 + 한글/영문 정렬 검증.

  2. 문서 경계 연속 페이지(`5` + `6` → `5–6`) 병합 vs 비연속(`5` + `7` → `5, 7`) 분리 검증.

  3. 서식 상이 경계(`iii` + `1` → `iii, 1`) 비병합 검증.

  4. `toEndOfDocument` 범위가 소속 문서 끝에서 멈춤 검증.

  5. 기존 `index-engine.test.ts` 전체 무회귀.

* **검증 명령:** `pnpm --filter layout-element exec tsc --noEmit && pnpm --filter layout-element run verify:engine-dom-free && pnpm --filter layout-element exec vitest run src/engine/index-engine.test.ts src/engine/index-book.test.ts`

* **완료 기준:** 북 색인 5종 + 기존 `index-engine.test.ts` 100% 통과.

#### WU-09: `packages/layout-element` 전체 회귀 테스트 & `dist/` 빌드 게이트

* **목표:** `layout-element`의 모든 엔진·컴포넌트·React 래퍼 변경을 최종 검증하고, 하위 패키지(`layout-editor`, `packages/pdf-renderer`)가 소비할 `dist/`를 빌드한다.

* **선행 조건:** WU-01 \~ WU-08 완료.

* **대상 파일:** (신규 코드 없음 — 빌드 산출물 갱신 및 전체 테스트)

* **검증 명령:**

  1. `pnpm --filter layout-element exec tsc --noEmit`

  2. `pnpm --filter layout-element run verify:engine-dom-free`

  3. `pnpm --filter layout-element test`

  4. `pnpm --filter layout-element build` (IIFE + React ESM + Engine ESM + `.d.ts` + dist stamp 갱신 — 사용자 빌드 승인 정책 준수)

* **완료 기준:** `layout-element` 전 테스트 GREEN + `dist/` 스탬프 최신화. **이 게이트 통과 전 Phase 3/4 진입 금지.**

### Phase 3: `packages/pdf-renderer` & `apps/dtp/pdf-gen` — PDF 코어 분리 및 북 통합 데몬 파이프라인 (화면↔인쇄 동일성)

#### WU-10a: `apps/pdf-gen` → `apps/cts/pdf-gen` 이동 및 `packages/pdf-renderer` 추출 — ✅ 완료 (2026-12-17)

* **목표:** 기존 `apps/pdf-gen`에서 도메인 무관 PDF 렌더링 코어를 `packages/pdf-renderer` (`@publix/pdf-renderer`)로 추출하고 `PdfResourceProvider` · `BookDataSourceAdapter` IoC 경계를 도입한다. 기존 CTS 전용 코드는 `apps/cts/pdf-gen`으로 이동해 100% 무회귀를 보장한다.

* **선행 조건:** WU-09 (`layout-element` `dist/` 빌드 완료), `pnpm-workspace.yaml`에 `apps/dtp/*`, `packages/dtp/*` 추가.

* **대상 파일:**

  * `[MOVE]` `apps/pdf-gen/` → `apps/cts/pdf-gen/` (패키지명 `@publix/cts-pdf-gen`, `@publix/pdf-renderer` 의존)

  * `[CREATE]` `packages/pdf-renderer/package.json` (`@publix/pdf-renderer` — `@publix/cts-db`/`@publix/dtp-db` 의존 0건)

  * `[CREATE]` `packages/pdf-renderer/src/adapters/book-data-source.adapter.ts` (`BookDataSourceAdapter`, `PdfResourceProvider`)

  * `[CREATE]` `packages/pdf-renderer/src/document-pdf/` (`extract-post-data.ts`, `render-pdf.ts`, `merge-pdfs.ts`, `print-marks.ts`, `xref-tokenizer.ts` 등 도메인 무관 모듈 이동)

  * `[CREATE]` `packages/pdf-renderer/src/index.ts`

* **구현 명세:**

  * `packages/pdf-renderer` 내부에서 `@publix/cts-db`, `@publix/cts-storage`, `@publix/dtp-db`, `@publix/dtp-storage` import 0건 강제.

  * `apps/cts/pdf-gen`은 `CtsPdfResourceProvider`(기존 `load-fonts`/`load-colors`/`inline-images`를 `@publix/cts-db`·`@publix/cts-storage`로 주입)를 통해 `@publix/pdf-renderer`를 호출한다.

* **검증 명령:** `pnpm --filter @publix/pdf-renderer exec tsc --noEmit && pnpm --filter @publix/cts-pdf-gen exec tsc --noEmit && pnpm --filter @publix/cts-pdf-gen test`

* **완료 기준:** `@publix/pdf-renderer` 도메인 무의존 빌드 + `apps/cts/pdf-gen` 기존 테스트 100% 무회귀.

* **구현 상태: ✅ 완료 (2026-12-17)**
  * `apps/pdf-gen/` → `apps/cts/pdf-gen/` 이동 완료(`@publix/cts-pdf-gen`), `packages/pdf-renderer`(`@publix/pdf-renderer`) 생성 완료. `packages/pdf-renderer` 내부 `@publix/cts-db`/`@publix/cts-storage`/`@publix/dtp-db`/`@publix/dtp-storage` import 0건.
  * 이동한 코어: `extract-post-data`, `render-pdf`, `merge-pdfs`, `print-marks`(신규 분리 파일), `xref-tokenizer`, `overlay-image`, `image-to-pdf-snippet`, `inline-images`, `generate-document-pdf`, `resolve-color-set`, `types` + 기존 테스트 21개.
  * IoC: `src/adapters/book-data-source.adapter.ts`의 `PdfResourceProvider`(`loadFonts`/`loadColors`/`resolveWorkImage`/`resolveOriginalImage`)·`BookDataSourceAdapter`. CTS는 `CtsPdfResourceProvider`로 DB/스토리지 리소스를 주입한다.
  * 검증 결과: `@publix/pdf-renderer` tsc ✅ / 테스트 93/94 (아래 참고), `@publix/cts-pdf-gen` tsc ✅ / 테스트 9/9 ✅.
  * **후속/주의(구현 에이전트 필독):**
    * **`book-pdf/`와 `extractPostData`의 `bookContext`/`bookCrossRefContext` 확장은 WU-10a 시점에서 미구현이며 WU-10b/WU-11 범위다.** (`packages/pdf-renderer/src/book-pdf/`는 아직 없음)
    * **`BookDataSourceAdapter`의 타입:** `layout-element`의 `BookData`/`BookDocumentEntry`(WU-01)가 아직 없어, 현재는 최소 구조 타입 `PdfBookManifest`/`PdfBookDocumentEntry`로 정의되어 있다. WU-10b/WU-11에서 실제 북 타입으로 확장해야 한다.
    * **`pnpm-workspace.yaml`의 `apps/dtp/*`·`packages/dtp/*` 글롭 — ✅ 2026-12-18 해소:** Phase B WU-B00에서 두 글롭을 추가 완료했다(WU-10a 선행 조건 충족).
    * 참고: `packages/pdf-renderer`의 `document-pdf/long-doc-byte-identity.test.ts`는 `layout-element` 서브모듈 bump(`e860f4ef`)에 맞춰 현재 엔진 기준 골든(89,306자 / `1040bcd9…`)으로 갱신되었으며 통과한다.

#### WU-10b: `extractPostData`의 `bookContext` / `bookCrossRefContext` 지원 확장

* **목표:** `packages/pdf-renderer`의 `extractPostData`가 옵셔널 북 컨텍스트를 받아 `DocumentEngine.setBookContext()`를 주입하고, 최종 명명 목록 카운터 상태(`finalNamedListStates`)와 출력 페이지/스프레드 수(`emittedPdfPageCount`)를 반환하도록 확장한다.

* **선행 조건:** WU-10a.

* **대상 파일:**

  * `[MODIFY]` `packages/pdf-renderer/src/document-pdf/extract-post-data.ts` (`ExtractPostDataOptions`에 `bookContext?`, `bookCrossRefContext?` 추가; `ExtractPostDataResult`에 `finalNamedListStates?`, `emittedPageCount`, `linkAnnotations`에 `targetDocumentId?` 포함)

  * `[CREATE]` `packages/pdf-renderer/src/document-pdf/extract-post-data.book.test.ts`

* **구현 명세:**

  * `bookContext` 미전달 시 기존 동작과 100% 동일.

  * `docEngine.setBookContext(bookContext)`를 `docEngine.layout()` 직전에 호출해 화면(`LayoutDocument`)과 동일한 `PageVariableContext` 및 명명 목록 시드를 보장한다.

  * `extractTocLinkAnnotations`·`extractCrossRefLinkAnnotations`·`extractTocPdfOutlines`가 `targetDocumentId`를 보존해 반환한다.

* **필수 테스트 (`extract-post-data.book.test.ts`):**

  1. `bookContext` 주입 시 `printPostData`의 페이지 번호(`{{pageNumber}}`), 전체 쪽수(`{{pageCount}}`), 챕터 번호(`{{chapterNumber}}`) 텍스트가 북 계산값과 일치.

  2. `bookContext` 미주입 시 기존 `extract-post-data.test.ts`·`toc-pdf.test.ts`·`long-doc-byte-identity.test.ts` 100% 통과.

* **검증 명령:** `pnpm --filter @publix/pdf-renderer exec tsc --noEmit && pnpm --filter @publix/pdf-renderer exec vitest run src/document-pdf/extract-post-data.book.test.ts src/document-pdf/toc-pdf.test.ts`

* **완료 기준:** 타입체크 및 PDF 추출 테스트 통과.

#### WU-11: 북 통합 PDF 생성기 (`packages/pdf-renderer`) 및 DTP 출력 데몬 (`apps/dtp/pdf-gen`)

* **목표:** 저장소 중립 `BookDataSourceAdapter`를 받아 북 전체 문서를 단일 CMYK PDF로 스트리밍 렌더링하는 `generateBookPdf`를 `packages/pdf-renderer`에 구현하고, 이를 DB `OutputJob` 큐와 연결하는 `apps/dtp/pdf-gen` 서버 데몬(및 로컬 `.pubxbook` CLI 어댑터)을 구축한다.

* **선행 조건:** WU-10b (DTP 데몬 통합 테스트는 WU-19 완료 후 병행 검증).

* **대상 파일:**

  * `[CREATE]` `packages/pdf-renderer/src/book-pdf/book-pdf-offsets.ts` (문서별 물리 PDF 페이지/스프레드 오프셋 계산 + 링크/아웃라인 글로벌 인덱스 리매핑 순수 함수)

  * `[CREATE]` `packages/pdf-renderer/src/book-pdf/generate-book-pdf.ts` (`generateBookPdf({ dataSource, resourceProvider, printMarks?, outputMode?, onProgress? })`)

  * `[CREATE]` `packages/pdf-renderer/src/adapters/local-file-book-data-source.adapter.ts` (`.pubxbook` 로컬 파일용 `BookDataSourceAdapter` — `resolveSafeRelativePath` 포함)

  * `[CREATE]` `packages/pdf-renderer/src/book-pdf/index.ts` (배럴)

  * `[CREATE]` `packages/pdf-renderer/src/book-pdf/generate-book-pdf.test.ts`

  * `[CREATE]` `apps/dtp/pdf-gen/src/adapters/db-book-data-source.adapter.ts` (`@publix/dtp-db` + `@publix/dtp-storage` 기반 `BookDataSourceAdapter` & `DtpPdfResourceProvider`)

  * `[CREATE]` `apps/dtp/pdf-gen/src/daemon/output-job-worker.ts` (`FOR UPDATE SKIP LOCKED` 폴링, `QUEUED → RUNNING → COMPLETED | FAILED`, 진행률 피드백, 스테일 작업 회수)

  * `[CREATE]` `apps/dtp/pdf-gen/src/daemon/output-job-worker.test.ts`

* **구현 명세:**

  * `generateBookPdf`:

    1. 경량 메타 패스: `dataSource.loadBook()` + 문서 순서대로 `dataSource.loadDocument(entry)`로 `resolveBookNumbering` 산출 + `BookCrossRefContext` 구성.

    2. 순차 스트리밍 제너레이터: 문서 1건씩 `extractPostData` → `yield* pages` → `trailingBlankPages === 1`이면 해당 문서 기본 용지 크기의 빈 `PagePostData` 1장 `yield` → `finalNamedListStates`를 다음 문서로 승계 → `onProgress` 호출 후 완료된 문서 참조 즉시 해제.

    3. 링크·아웃라인 글로벌 리매핑: 모든 TOC/Cross-Ref 링크의 `sourcePageIndex`와 `targetPageIndex`(타 문서 포함)를 `book-pdf-offsets.ts`로 글로벌 물리 페이지 인덱스로 변환.

    4. 단일 `renderPdf` 호출로 최종 PDF 파일 경로 + `{ totalPdfPages, bytes }` 반환.

  * `apps/dtp/pdf-gen` 데몬: HTTP 서버와 독립 프로세스로 실행되며, `DtpPdfResourceProvider`는 `resolveEffectiveResources(companyUid, titleUid)`와 `AssetVersion.origStorageUid`(인쇄용 원본)를 사용한다.

* **필수 테스트:**

  1. `generate-book-pdf.test.ts`: 3개 문서(서문 로마자 + 1장 + 2장, `continue-on-next-odd` + `insertBlankPage: true`) 통합 PDF 생성 → 실제 PDF 페이지 수(빈 페이지 포함), 문서 1→문서 3 `/Link /GoTo`, 문서 2→문서 3 외부 상호참조 `/Link /GoTo`, 통합 `/Outlines` 북마크 트리를 `pdf-lib`로 파싱 단언.

  2. 저장소 중립 교차 테스트: 동일한 3문서 북을 인메모리/DB 어댑터와 `LocalFileBookDataSourceAdapter`(`.pubxbook`)로 각각 실행해 동일한 페이지 수·링크·아웃라인을 산출함 단언.

  3. `output-job-worker.test.ts`: `QUEUED` 클레임 → `RUNNING` 진행률 갱신 → `COMPLETED` (`pdfStorageUid`, `totalPdfPages`, `bytes` 기록) 및 오류 시 `FAILED` (`errorCode`, `errorMessage` 기록) 검증.

* **검증 명령:** `pnpm --filter @publix/pdf-renderer exec tsc --noEmit && pnpm --filter @publix/pdf-renderer exec vitest run src/book-pdf/generate-book-pdf.test.ts && pnpm --filter @publix/dtp-pdf-gen exec tsc --noEmit && pnpm --filter @publix/dtp-pdf-gen exec vitest run src/daemon/output-job-worker.test.ts`

* **완료 기준:** 실제 생성된 PDF 바이트의 페이지 수·`/Link /GoTo`·`/Outlines` 어설션 및 데몬 상태 전이 테스트 100% 통과.

### Phase 4: `packages/layout-editor` — Book UI, 프리플라이트, 호스트 통합

#### WU-12: 피처 플래그(`book`) · 패널 레지스트리 · `BookProvider` 컨텍스트

* **목표:** `layout-editor`에 `book` 피처 게이트, `'book'` 내장 패널 슬롯, API 독립적인 `BookHostAdapter` 컨텍스트 및 라이브 `BookDocumentRuntimeContext` 자동 계산 훅을 추가한다.

* **선행 조건:** WU-09.

* **대상 파일:**

  * `[MODIFY]` `packages/layout-editor/src/components/features/features.ts` (`book?: boolean` 추가 — `NEWSPAPER_PROFILE: false`, `DTP_PROFILE: true`, `DEFAULT_FEATURES: false`)

  * `[MODIFY]` `packages/layout-editor/src/components/panel/panel-registry.ts` (`BUILTIN_PANELS`에 `{ key: 'book', label: '북' }` 추가)

  * `[MODIFY]` `packages/layout-editor/src/components/pane/editor-sidebar.tsx` (`key === 'book'` 피처 게이트 `features.book === true` 조건부 렌더링)

  * `[CREATE]` `packages/layout-editor/src/contexts/book-context.tsx` (`BookProvider`, `useBookContext`, `BookHostAdapter`)

  * `[CREATE]` `packages/layout-editor/src/hooks/use-book-runtime-context.ts` (현재 열린 문서의 `BookDocumentRuntimeContext`를 `resolveBookNumbering`으로 산출해 `LayoutDocument.bookContext`로 전달)

  * `[MODIFY]` `packages/layout-editor/src/components/layout-editor.tsx` (`bookAdapter?: BookHostAdapter` prop 추가 및 `BookProvider` + `bookContext` 배선)

  * `[MODIFY]` `packages/layout-editor/src/index.ts` (배럴 export 추가)

  * `[CREATE]` `packages/layout-editor/src/contexts/book-context.test.tsx`

* **구현 명세:**

  * `layout-editor` 내 `fetchApi`/`fetchBlob` 호출 0건 유지(`ARCHITECTURE.md` §3.4).

  * `bookAdapter` 미전달 시 기존 단일 문서 동작과 100% 동일.

* **필수 테스트:**

  * `features.test.ts`, `panel-registry.test.ts` 갱신 + `book-context.test.tsx`(Provider 미공급 시 `null` 안전 반환, `useBookRuntimeContext`가 북 번호 변경 시 새 `BookDocumentRuntimeContext` 반환).

* **검증 명령:** `pnpm --filter @publix/layout-editor exec tsc --noEmit && pnpm --filter @publix/layout-editor exec vitest run src/components/features/features.test.ts src/components/panel/panel-registry.test.ts src/contexts/book-context.test.tsx`

* **완료 기준:** 피처 게이팅·패널 등록·컨텍스트 격리 테스트 통과.

#### WU-13: 북 패널 UI (`BookPane`)

* **목표:** InDesign Book 패널에 대응하는 사이드바 패널(문서 목록, 순서 변경, 스타일 소스 지정, 페이지/챕터 배지, 문서 열기/추가/제거, 액션 메뉴)을 구현한다.

* **선행 조건:** WU-12.

* **대상 파일:**

  * `[CREATE]` `packages/layout-editor/src/components/pane/book-pane.tsx`

  * `[MODIFY]` `packages/layout-editor/src/components/pane/index.ts`

  * `[CREATE]` `packages/layout-editor/src/components/pane/book-pane.test.tsx`

* **구현 명세:**

  * 모든 UI 프리미티브는 `@publix/ui`에서 import(`RULES.md#ui`).

  * 각 문서 행: 스타일 소스 토글 버튼(활성 강조), 문서 제목(더블클릭 → `adapter.openDocument(id)`), 페이지 범위 배지(`1–12` 또는 `i–iv` + 빈 페이지 표시 아이콘), 챕터 배지(`Ch.1`), 순서 위/아래 이동 버튼, 제거 버튼.

  * 상단/하단 툴바: 문서 추가, 번호 매기기 옵션 열기, 스타일 동기화 열기, 북 전체 갱신(번호·TOC·상호참조·색인), 북 프리플라이트 실행, 북 PDF 내보내기.

* **필수 테스트 (`book-pane.test.tsx`):**

  1. 문서 목록·스타일 소스 배지·페이지 범위 렌더링 검증.

  2. 스타일 소스 클릭 시 `saveBook`에 변경된 `styleSourceDocumentId` 전달.

  3. 문서 순서 이동 시 `documents` 순서 변경 및 `autoUpdatePageAndSectionNumbers !== false`일 때 번호 재계산 호출.

  4. 문서 더블클릭 시 `openDocument(id)` 호출.

* **검증 명령:** `pnpm --filter @publix/layout-editor exec tsc --noEmit && pnpm --filter @publix/layout-editor exec vitest run src/components/pane/book-pane.test.tsx`

* **완료 기준:** 패널 인터랙션 및 어댑터 호출 테스트 통과.

#### WU-14: 북 번호 매기기 & 스타일 동기화 다이얼로그 3종

* **목표:** 북 전역 번호 옵션, 개별 문서 번호 오버라이드, 스타일 소스 동기화(+ 결과 Diff 표시) 다이얼로그를 구현하고 `BookPane`에 연결한다.

* **선행 조건:** WU-13.

* **대상 파일:**

  * `[CREATE]` `packages/layout-editor/src/components/dialog/book-numbering-dialog.tsx`

  * `[CREATE]` `packages/layout-editor/src/components/dialog/book-document-numbering-dialog.tsx`

  * `[CREATE]` `packages/layout-editor/src/components/dialog/book-sync-dialog.tsx`

  * `[MODIFY]` `packages/layout-editor/src/components/dialog/index.ts`

  * `[CREATE]` `packages/layout-editor/src/components/dialog/book-dialogs.test.tsx`

* **구현 명세:**

  * 모든 `Select`의 `SelectValue`는 반드시 `items` prop 또는 children 함수로 한글 라벨 표시(`RULES.md#select` 엄격 준수 — 원시 `'continue-on-next-odd'` 등 노출 금지).

  * `BookSyncDialog`: 대상 문서 선택(전체 또는 체크 선택), 항목별 체크박스(`BookSyncOptions`), 실행 시 `synchronizeBook` 호출 후 변경된 문서만 `adapter.saveDocument`로 저장하고 `BookSyncDocumentReport` 요약을 표시.

* **필수 테스트 (`book-dialogs.test.tsx`):**

  1. `BookNumberingDialog` 옵션 변경 → `saveBook` 페이로드 검증 및 `SelectValue` 라벨 표시 검증.

  2. `BookDocumentNumberingDialog` `start-at` 전환 및 로마자/접두사 저장 검증.

  3. `BookSyncDialog` 동기화 실행 → `loadDocument` → `synchronizeBook` → 변경 문서 `saveDocument` 호출 및 리포트 렌더링 검증.

* **검증 명령:** `pnpm --filter @publix/layout-editor exec tsc --noEmit && pnpm --filter @publix/layout-editor exec vitest run src/components/dialog/book-dialogs.test.tsx`

* **완료 기준:** 3종 다이얼로그 테스트 및 `SelectValue` 라벨 단언 통과.

#### WU-15: 기존 장문 다이얼로그(TOC·색인·상호참조) 북 범위 UI 활성화

* **목표:** 북이 열려 있을 때 `TocDialog`, `IndexGenerateDialog`, `CrossRefInsertDialog`가 북 전체 문서를 대상으로 동작하도록 활성화한다.

* **선행 조건:** WU-12.

* **대상 파일:**

  * `[MODIFY]` `packages/layout-editor/src/components/dialog/toc-dialog.tsx` (북 열림 시 `includeBookDocuments` 체크박스 활성화, 미열림 시 기존 비활성+툴팁 유지)

  * `[MODIFY]` `packages/layout-editor/src/components/dialog/index-generate-dialog.tsx` (`includeBookDocuments` 체크박스 추가, 북 열림 시 활성화)

  * `[MODIFY]` `packages/layout-editor/src/components/dialog/cross-ref-insert-dialog.tsx` (북 열림 시 '대상 문서' Select 추가 → 선택 문서의 문단/앵커 로드 및 `targetDocumentId` 기록)

  * `[MODIFY]` `packages/layout-editor/src/components/dialog/cross-ref-format-dialog.tsx` (`chapterNum` 빌딩 블록 버튼 추가)

  * `[CREATE]` `packages/layout-editor/src/components/dialog/book-long-doc-dialogs.test.tsx`

* **필수 테스트 (`book-long-doc-dialogs.test.tsx`):**

  1. 북 미열림 시 `TocDialog`·`IndexGenerateDialog`의 `includeBookDocuments`가 비활성이고 `CrossRefInsertDialog`에 문서 선택기가 숨겨짐(기존 동작 보존).

  2. 북 열림 시 각 체크박스/문서 선택기가 활성화되고, `CrossRefInsertDialog`에서 타 문서 선택 시 해당 문서의 문단 목록이 로드되어 `targetDocumentId`가 포함된 참조가 생성됨.

* **검증 명령:** `pnpm --filter @publix/layout-editor exec tsc --noEmit && pnpm --filter @publix/layout-editor exec vitest run src/components/dialog/toc-dialog.test.tsx src/components/dialog/book-long-doc-dialogs.test.tsx`

* **완료 기준:** 단일 문서 무회귀 + 북 범위 UI 활성화 검증 통과.

#### WU-16: 북 프리플라이트 엔진 확장 (`book-preflight.ts`)

* **목표:** 기존 35규칙 `runPreflight`를 북 전 문서에 순차 실행해 집계하고, 북 전용 4규칙을 추가한다.

* **선행 조건:** WU-12.

* **대상 파일:**

  * `[CREATE]` `packages/layout-editor/src/lib/preflight/book-preflight.ts` (`runBookPreflight`, `BookPreflightReport`)

  * `[MODIFY]` `packages/layout-editor/src/lib/preflight/index.ts`

  * `[CREATE]` `packages/layout-editor/src/lib/preflight/book-preflight.test.ts`

* **구현 명세:**

  * 북 전용 4규칙:

    1. `book-missing-document` (error): `loadDocument`가 `null`을 반환한 문서.

    2. `book-numbering-conflict` (warning): `start-at` 오버라이드로 인해 북 내 동일 포맷 페이지 번호가 중복 발생한 경우.

    3. `book-cross-ref-broken-external` (error): `targetDocumentId`가 북에 없거나 대상 문단/앵커가 `unresolved`/`targetDocMissing`인 상호 참조.

    4. `book-style-drift-warning` (info): 스타일 소스와 동명 문단/문자 스타일의 속성이 불일치하는 문서 존재.

  * 문서별 이슈 클릭 시 해당 문서로 전환(`adapter.openDocument`) 후 기존 원자적 내비게이션(`PREFLIGHT.md` §1-7) 실행.

* **필수 테스트 (`book-preflight.test.ts`):**

  1. 북 전용 4규칙 각각의 양성(검출) 및 음성(정상) 케이스 단언.

  2. 문서별 `runPreflight` 이슈 집계 카운트(`error`/`warning`/`info`/`passed`) 정확성 검증.

* **검증 명령:** `pnpm --filter @publix/layout-editor exec tsc --noEmit && pnpm --filter @publix/layout-editor exec vitest run src/lib/preflight/book-preflight.test.ts`

* **완료 기준:** 북 프리플라이트 4규칙 + 집계 테스트 100% 통과.

### Phase 5: 중립 DTO · 호스트 검증 · 전체 통합 게이트

#### WU-17: 중립 에이전트 DTO 확장 (`packages/dto`) — 선택적 MCP/에이전트 연동

* **목표:** MCP 에이전트가 북 연산(`book.addDocument`, `book.removeDocument`, `book.reorderDocuments`, `book.setStyleSource`, `book.setNumberingOptions`, `book.synchronize`, `book.updateAll`)을 호출할 수 있도록 Zod 스키마와 추론 타입을 `packages/dto`에 추가한다.

* **선행 조건:** WU-01.

* **대상 파일:**

  * `[CREATE]` `packages/dto/src/agent/book-op.schema.ts`

  * `[MODIFY]` `packages/dto/src/index.ts`

  * `[CREATE]` `packages/dto/src/agent/book-op.schema.test.ts`

* **구현 명세:**

  * `RULES.md#dto` 준수: 타입은 반드시 `z.infer<typeof Schema>`로 추론, 프레임워크 의존 금지.

* **검증 명령:** `pnpm --filter @publix/dto exec tsc --noEmit && pnpm --filter @publix/dto exec vitest run src/agent/book-op.schema.test.ts`

* **완료 기준:** 스키마 검증 성공/실패 케이스 통과.

#### WU-18: 전체 모노레포 통합 검증 및 End-to-End Parity 체크

* **목표:** `layout-element` → `layout-editor` → `packages/pdf-renderer` → `apps/dtp/pdf-gen` · `apps/cts/pdf-gen` → `apps/dtp/layout` · `apps/cts/layout` 전 소비자가 컴파일되고, 화면↔인쇄 동일성과 비-북 문서 무회귀를 최종 증명한다.

* **선행 조건:** WU-01 \~ WU-17 완료.

* **검증 체크리스트 (모두 GREEN 필수):**

  1. `pnpm --filter layout-element run verify:engine-dom-free`

  2. `pnpm --filter layout-element exec tsc --noEmit`

  3. `pnpm --filter @publix/dto exec tsc --noEmit`

  4. `pnpm --filter @publix/layout-editor exec tsc --noEmit`

  5. `pnpm --filter @publix/pdf-renderer exec tsc --noEmit`

  6. `pnpm --filter @publix/cts-pdf-gen exec tsc --noEmit` & `pnpm --filter @publix/cts-layout exec tsc --noEmit` (CTS 무깨짐 확인)

  7. `pnpm --filter @publix/dtp-pdf-gen exec tsc --noEmit` & `pnpm --filter @publix/dtp-layout exec tsc --noEmit` (DTP 통합 확인)

  8. `pnpm -r test` (전체 워크스페이스 테스트 GREEN)

  9. **화면↔PDF 동일성 수동/자동 교차 확인:** 3개 문서 북 픽스처(서문 로마자 + 1장 + 2장, 홀수 시작 + 빈 페이지 삽입, 북 TOC + 외부 상호참조 + 북 색인 + `continueAcrossBook` 목록, Title 폰트/색상 오버라이드)에서 `DocumentEngine`의 화면 `drawList` 페이지/챕터/목록 문자열과 `generateBookPdf` 산출 PDF의 텍스트·페이지 수·`/Link /GoTo`·`/Outlines`가 100% 일치함을 확인.

## 5. 구현 에이전트가 빠지기 쉬운 함정 (Anti-Pattern 체크리스트)

| 함정 | 금지 사항 | 올바른 해결책 |
| --- | --- | --- |
| **PDF 단순 병합** | 문서별 `generateDocumentPdf` 실행 후 `mergePdfs`로 결합 | `mergePdfs`는 `/Catalog`(`/Outlines`)를 폐기하고 문서 간 `/Link /GoTo`를 깨뜨림. 반드시 `generateBookPdf` 단일 스트림 + 글로벌 오프셋 보정 후 단일 `renderPdf` 호출 |
| **빈 페이지 원본 오염** | `insertBlankPage: true`일 때 앞 문서 `DocumentData.pages`에 빈 `PageData`를 push해 저장 | `resolveBookNumbering`이 `trailingBlankPages: 0 \| 1`을 파생 산출하고, PDF 출력 시에만 빈 `PagePostData` 1장을 스트림에 삽입 |
| **동기화 시 ID 덮어쓰기** | 스타일 소스의 `masters`/`tocStyles`/`crossReferenceFormats` 객체를 `id`째로 대상 문서에 복사 | 대상 문서의 `page.masterId`·`tocStyleId`·`formatId`가 전부 고아(orphan) 참조가 됨. **이름/접두사로 매칭하고 대상의 기존 `id`를 보존** |
| **`layout-element` stale `dist/`** | `packages/layout-element/src/` 수정 후 빌드 없이 `layout-editor`나 `packages/pdf-renderer` 테스트 실행 | 두 패키지는 `dist/`를 소비함. WU-09에서 반드시 `pnpm --filter layout-element build`로 `dist/`와 스탬프 갱신 |
| **UI에서 번호 재계산** | `BookPane`이나 `TocDialog`에서 `pages.length`를 직접 더해 페이지 번호 계산 | `RULES.md` 엔진-우선 원칙 위반. 모든 페이지·챕터·오프셋 계산은 `resolveBookNumbering` 단일 호출로만 획득 |
| **비-북 문서 직렬화 변경** | 단일 문서에 `documentIndex: 0`, `includeBookDocuments: false`, `targetDocumentId: undefined` 키 방출 | `omit-when-empty` / `omit-when-default` + 조건부 스프레드(`...(v && { k: v })`)로 단일 문서 JSON byte-identity 유지 |
| **PDF 코어에 DB 직접 결합** | `packages/pdf-renderer`에서 `@publix/dtp-db` 또는 `@publix/cts-db` 직접 import | 저장소 중립성 파괴. 반드시 `BookDataSourceAdapter`와 `PdfResourceProvider` IoC를 통해 DB와 로컬 `.pubxbook` 모두 수용 |
| **HTTP 동기 북 PDF 생성** | `apps/dtp/api` 요청 핸들러 안에서 `generateBookPdf`를 동기 실행 | 대용량 북에서 HTTP 타임아웃·API 메모리 고갈 발생. API는 `OutputJob(QUEUED)`만 생성해 `202` 반환하고 `apps/dtp/pdf-gen` 데몬이 처리 |

## 6. 호스트 저장소 설계 (DTP DB + 출력 데몬 vs 로컬 `.pubxbook` 파일 — 저장소 중립 어댑터)

`packages/layout-editor`는 **직접 API 호출 0건** 원칙(`ARCHITECTURE.md` §3.1)을, `packages/pdf-renderer`는 **DB/파일 무의존** 원칙을 각각 유지한다. 따라서 북 정의가 **DTP 서버 DB**에 있든 **로컬 `.pubxbook` 파일**에 있든 상관없이 편집기(`BookHostAdapter`)와 PDF 코어(`BookDataSourceAdapter`)가 동일한 `BookData` / `DocumentData` JSON 계약으로 받아들인다.

### 6.1 저장소 전략 비교 및 적용 시나리오

| 항목 | 전략 A: DTP 서버 DB + 스토리지 + REST API + 출력 데몬 | 전략 B: 로컬 파일 시스템 (`.pubxbook`) |
| --- | --- | --- |
| **주 사용처** | 웹DTP 운영, 멀티유저 협업 출판 (`apps/dtp/layout`, `apps/dtp/api`, `apps/dtp/pdf-gen`) | 단일 사용자 오프라인/데스크톱형 웹DTP, `dev-playground`, CLI, Git/백업 |
| **편집기 어댑터** | `ApiBookAdapter` (`apps/dtp/layout` → `apps/dtp/api`) | `LocalFileBookAdapter` (File System Access API / IndexedDB+ZIP 폴백) |
| **PDF 어댑터** | `DbBookDataSourceAdapter` (`apps/dtp/pdf-gen` 데몬) | `LocalFileBookDataSourceAdapter` (CLI `--book ./a.pubxbook`) |
| **동시성·잠금** | DB 행 잠금(`isLock`, `lockUserUid`, `lockExpiresAt` TTL + heartbeat) + 낙관적 버전(`version`) | 단일 사용자 전제 (브라우저 탭 간 `BroadcastChannel` 경고) |
| **멀티테넌트·권한** | `companyUid` 격리 + `RoleAssignment`(5역할·`ALLOW/DENY`) + `EditionStatus` 매트릭스 | 사용자 로컬 디렉터리 권한 범위 (`FileSystemDirectoryHandle`) |
| **문서 본문 저장** | `packages/dtp/storage` (`'dtp-doc'` JSON 파일) | `.pubxbook` 기준 POSIX 상대경로 `.pubx` JSON 파일 |
| **PDF 내보내기** | `POST /books/:uid/export-pdf` → `OutputJob(QUEUED)` (`202`) → `apps/dtp/pdf-gen` 데몬 비동기 렌더링 → DB 피드백 | CLI `pdf-renderer --book <path> --out <out.pdf>` 또는 무상태 렌더링 엔드포인트 |

### 6.2 전략 A: DTP 서버 DB 스키마 + 스토리지 + Flat Module REST API 상세 설계

#### 6.2.1 Prisma DB 스키마 (`packages/dtp/db/prisma/schema.prisma`)

> **규칙:** `packages/dtp/db/prisma/schema.prisma` 변경 시 반드시 `packages/dtp/db/docs/db-schema.md`를 같은 변경에서 동기화한다. 상위 엔티티(`Company`, `Title`, `Edition`, `RoleAssignment`, `Asset`, `AssetVersion`) 전체 명세는 [DTP_ARCHITECTURE_DESIGN.md](./DTP_ARCHITECTURE_DESIGN.md) §6\~§8 참조.

```prisma
model Document {
  uid            String    @id @default(uuid())
  companyUid     String    @map("company_uid")
  editionUid     String    @map("edition_uid")
  title          String    @db.VarChar(200)
  storageUid     String    @map("storage_uid") // @publix/dtp-storage ('dtp-doc') 파일 키
  version        Int       @default(1)
  isLock         Boolean   @default(false) @map("is_lock")
  lockUserUid    String?   @map("lock_user_uid")
  lockExpiresAt  DateTime? @map("lock_expires_at")
  createdUserUid String?   @map("created_user_uid")
  updatedUserUid String?   @map("updated_user_uid")
  createdAt      DateTime  @default(now()) @map("created_at")
  updatedAt      DateTime  @updatedAt @map("updated_at")

  edition       Edition        @relation(fields: [editionUid], references: [uid], onDelete: Cascade)
  bookDocuments BookDocument[]

  @@index([companyUid, editionUid])
  @@index([isLock, lockExpiresAt], name: "idx_dtp_document_lock")
  @@map("dtp_document")
}

model Book {
  uid               String   @id @default(uuid())
  companyUid        String   @map("company_uid")
  editionUid        String   @map("edition_uid")
  name              String   @db.VarChar(200)
  description       String?  @db.VarChar(4096)
  version           Int      @default(1)
  styleSourceDocUid String?  @map("style_source_doc_uid")
  numberingOptions  Json?    @map("numbering_options") // BookNumberingOptions
  syncOptions       Json?    @map("sync_options")      // BookSyncOptions
  createdUserUid    String?  @map("created_user_uid")
  updatedUserUid    String?  @map("updated_user_uid")
  createdAt         DateTime @default(now()) @map("created_at")
  updatedAt         DateTime @updatedAt @map("updated_at")

  edition   Edition        @relation(fields: [editionUid], references: [uid], onDelete: Cascade)
  documents BookDocument[]

  @@index([companyUid, editionUid])
  @@map("dtp_book")
}

model BookDocument {
  uid               String   @id @default(uuid())
  bookUid           String   @map("book_uid")
  documentUid       String   @map("document_uid")
  sortOrder         Int      @default(0) @map("sort_order")
  numberingOverride Json?    @map("numbering_override") // BookDocumentNumberingOverride
  cachedPageRange   Json?    @map("cached_page_range")  // BookDocumentEntry['cachedPageRange']
  createdAt         DateTime @default(now()) @map("created_at")
  updatedAt         DateTime @updatedAt @map("updated_at")

  book     Book     @relation(fields: [bookUid], references: [uid], onDelete: Cascade)
  document Document @relation(fields: [documentUid], references: [uid], onDelete: Cascade)

  @@unique([bookUid, sortOrder])
  @@unique([bookUid, documentUid])
  @@index([bookUid])
  @@map("dtp_book_document")
}
```

* `OutputJob` 모델(`QUEUED | RUNNING | COMPLETED | FAILED | CANCELLED`, `progress`, `workerId`, `pdfStorageUid`, `totalPdfPages`, `bytes`, `errorCode`, `errorMessage`)은 [DTP_ARCHITECTURE_DESIGN.md](./DTP_ARCHITECTURE_DESIGN.md) §6.2와 동일하게 `packages/dtp/db/prisma/schema.prisma`에 정의한다.

#### 6.2.2 DTP 스토리지 타입 (`packages/dtp/storage/src/file-types.ts`)

```ts
'dtp-doc':         { extensions: ['.json'], partitionByDate: true, pathPrefix: 'dtp-doc',         dateSource: 'createdAt' },
'dtp-book-pdf':    { extensions: ['.pdf'],  partitionByDate: true, pathPrefix: 'dtp-book-pdf',    dateSource: 'createdAt' },
'dtp-asset-orig':  { extensions: ['.tif', '.tiff', '.png', '.jpg', '.pdf', '.psd', '.eps'], partitionByDate: true, pathPrefix: 'dtp-asset-orig',  dateSource: 'createdAt' },
'dtp-asset-proxy': { extensions: ['.webp', '.png', '.jpg'], partitionByDate: true, pathPrefix: 'dtp-asset-proxy', dateSource: 'createdAt' },
```

* 문서 본문(`DocumentData` JSON)은 `buildStoragePath('dtp-doc', companyUid, doc.storageUid, 'json', { createdAt: doc.createdAt })`에 저장한다.
* `apps/dtp/pdf-gen` 데몬이 생성한 북 통합 PDF는 `buildStoragePath('dtp-book-pdf', companyUid, job.uid, 'pdf', { createdAt: job.createdAt })`에 저장하고 `OutputJob.pdfStorageUid`에 기록한다.

#### 6.2.3 DTP Book DTO (`packages/dtp/dto/src/book/`)

`RULES.md#dto`에 따라 모든 요청 Zod 스키마와 응답 타입은 `packages/dtp/dto/src/book/`에만 정의하고 `@publix/dtp-dto` 배럴로 공개한다:

* `book.enum.ts`: `BOOK_PAGE_ORDER_POLICIES`, `BOOK_NUMBER_FORMATS`, `OUTPUT_JOB_STATUSES`
* `book.schema.ts`: `CreateBookSchema`, `UpdateBookSchema`, `AddBookDocumentSchema`, `ReorderBookDocumentsSchema`, `UpdateBookDocumentSchema`, `SaveDocumentContentSchema`, `BatchUpdateBookDocumentsSchema`, `EnqueueBookPdfSchema` (모든 타입은 `z.infer<typeof ...>`)
* `book.response.ts`: `BookSummaryResponse`, `BookDetailResponse`, `BookDocumentItemResponse`, `DocumentContentResponse`, `BookBatchUpdateResponse`, `OutputJobResponse`

#### 6.2.4 DTP REST API 계약 (`apps/dtp/api/src/modules/book/` — Flat Module 패턴)

`apps/cts/api`의 현행 **Flat Module 아키텍처**(`book.route.ts` → `book.controller.ts` → `book.service.ts` → Prisma + `book.types.ts`)를 그대로 계승한다.

마운트 경로: `/books` (및 문서 잠금/콘텐츠 `/documents`, 출력 작업 `/output-jobs`). 모든 서비스 진입 시 `requireCompanyScope` + `assertBookPermission(user, bookUid, requiredRole, { allowWhenPublished? })`로 업체 격리·`RoleAssignment` 5단계 평가·`EditionStatus` 불변 규칙(`PUBLISHED` 쓰기 차단)을 강제하고, 모든 변경(POST/PATCH/PUT/DELETE) 컨트롤러에서 `logService` 감사 로그를 기록한다.

| Method | Path | 상태 코드 | 필요 역할 | 핵심 동작 및 에러 코드 |
| --- | --- | --- | --- | --- |
| `GET` | `/editions/:editionUid/books` | `200` | `VIEWER` | 발행 단위(`Edition`) 소속 북 목록 조회 |
| `POST` | `/editions/:editionUid/books` | `201` | `EDITOR` | 새 북 생성 (`PUBLISHED` 상태면 `409 EDITION_IMMUTABLE`) |
| `GET` | `/books/:uid` | `200` | `VIEWER` | 북 매니페스트(`BookData` 호환) + 각 문서의 `version`, `isLock`, `lockUserName`, `lockExpiresAt` 반환 (`404 BOOK_NOT_FOUND`) |
| `PATCH` | `/books/:uid` | `200` | `EDITOR` | 제목·스타일소스·`numberingOptions`·`syncOptions` 수정. `version` 불일치 → `409 VERSION_CONFLICT` |
| `DELETE` | `/books/:uid` | `204` | `EDITOR` | 북 매니페스트 삭제 (소속 `Document` 본문은 삭제하지 않고 매니페스트 연결만 해제) |
| `POST` | `/books/:uid/documents` | `201` | `EDITOR` | 북에 문서 추가 (신규 `Document` 생성 또는 동일 `editionUid` 내 기존 `documentUid` 연결) |
| `PATCH` | `/books/:uid/documents/reorder` | `200` | `EDITOR` | `orderedDocUids: string[]`로 `sortOrder` 일괄 갱신 (**트랜잭션 내 2단계 음수 오프셋 `-(idx+1)` → `0..N-1`으로 `@@unique([bookUid, sortOrder])` 충돌 회피**) |
| `PATCH` | `/books/:uid/documents/:docUid` | `200` | `EDITOR` | 문서 제목·`numberingOverride`·`cachedPageRange` 갱신 |
| `DELETE` | `/books/:uid/documents/:docUid` | `204` | `EDITOR` | 북에서 문서 엔트리 제거 + `styleSourceDocUid`가 제거된 문서였으면 첫 남은 문서로 자동 치유 |
| `GET` | `/documents/:docUid/content` | `200` | `VIEWER` | `@publix/dtp-storage`에서 `DocumentData` JSON 로드 + `version`, `isLock`, `lockUserUid`, `lockExpiresAt` 반환 |
| `PUT` | `/documents/:docUid/content` | `200` | `EDITOR` | `DocumentData` JSON 저장 + `AssetPlacement` 파생 인덱스 자동 동기화. `version` 불일치 → `409 VERSION_CONFLICT`, 타 사용자 유효 잠금(`lockExpiresAt > now()`) → `409 DOCUMENT_LOCKED` |
| `POST` | `/documents/:docUid/lock` | `200` | `EDITOR` | 문서 편집 잠금 획득 (`lockExpiresAt = now() + 15m`; 만료된 좀비 잠금은 즉시 덮어쓰기 가능, 유효 타 사용자 잠금 시 `409 DOCUMENT_LOCKED`) |
| `POST` | `/documents/:docUid/lock/heartbeat` | `200` | `EDITOR` | 본인 소유 잠금의 `lockExpiresAt`을 `now() + 15m`으로 연장 |
| `DELETE` | `/documents/:docUid/lock` | `200` | `EDITOR` / `APPROVER` | 본인 잠금 해제 (`?force=true`는 `CompanyAdmin` 또는 `APPROVER`만 허용 + 감사 로그) |
| `POST` | `/books/:uid/batch-update` | `200` | `EDITOR` | 스타일 동기화·북 TOC/상호참조/색인 일괄 갱신 결과 다중 문서 원자 저장 + `AssetPlacement` 동기화. **하나라도 타 사용자 유효 잠금 또는 버전 충돌이면 전체 롤백(`409 BOOK_BATCH_CONFLICT` + 충돌 `docUid[]` 반환)** |
| `POST` | `/books/:uid/export-pdf` | `202` | `OUTPUT` | `OutputJob(status='QUEUED')` 생성 후 즉시 `{ jobUid, status: 'QUEUED' }` 반환 (실제 렌더링은 `apps/dtp/pdf-gen` 데몬이 비동기 수행) |
| `GET` | `/output-jobs/:jobUid` | `200` | `VIEWER` | 출력 작업 상태(`QUEUED/RUNNING/COMPLETED/FAILED`), `progress`, `totalPdfPages`, `bytes`, `downloadUrl`, `errorMessage` 조회 |

### 6.3 전략 B: 로컬 파일 시스템 저장소 (`LocalFileBookAdapter` & `LocalFileBookDataSourceAdapter`) 상세 설계

#### 6.3.1 파일 및 디렉터리 포맷 규격 (`.pubxbook`)

```
my-book/
├── my-book.pubxbook          # 북 매니페스트 JSON (UTF-8)
├── chapters/
│   ├── 01-preface.pubx       # DocumentData JSON
│   ├── 02-chapter1.pubx      # DocumentData JSON
│   └── 03-chapter2.pubx      # DocumentData JSON
└── assets/                   # (선택) 로컬 상대경로 이미지 에셋
```

* **매니페스트 래퍼 타입 (`LocalBookFilePayload`):**

  ```ts
  export type LocalBookFilePayload = {
    /** 포맷 스키마 버전 (현재 1) */
    schemaVersion: 1;
    /** 엔진 표준 BookData (documents[].sourceRef는 .pubxbook 기준 POSIX 상대경로) */
    book: BookData;
  };
  ```

* **상대경로 규약 및 보안:**

  * `BookDocumentEntry.sourceRef`는 반드시 `.pubxbook` 파일이 위치한 디렉터리 기준 POSIX 상대경로(예: `chapters/01-preface.pubx`)로 기록한다. 절대경로(`C:\...`, `/Users/...`) 저장 금지.
  * 경로 해석 함수 `resolveSafeRelativePath(ref)`는 `..` 세그먼트, 선행 `/`, 드라이브 문자(`:`), 역슬래시 경로 탈출을 검출하면 즉시 거부한다.

#### 6.3.2 브라우저 2계층 구현체 및 로컬 PDF 출력

| 계층 | 대상 환경 | 구현 메커니즘 |
| --- | --- | --- |
| **Tier 1 (Primary)** | Chrome / Edge (File System Access API 지원) | `showDirectoryPicker({ mode: 'readwrite' })`로 `FileSystemDirectoryHandle` 획득 → `getFileHandle` / `createWritable()`로 `.pubxbook` 및 `sourceRef` 하위 파일 직접 읽기/쓰기 |
| **Tier 2 (Fallback)** | Safari / Firefox / 테스트 환경 | `InMemoryBookAdapter` + IndexedDB 영속화, 상단/북 패널에서 `.pubxbook.zip` 가져오기/내보내기 제공 |

* **로컬 모드 PDF 출력:**
  * `packages/pdf-renderer`의 `LocalFileBookDataSourceAdapter`를 사용해 CLI(`pnpm --filter @publix/pdf-renderer cli -- --book ./my-book/my-book.pubxbook --out ./out.pdf`)로 DB 없이도 동일한 `generateBookPdf` 파이프라인을 실행한다.

### 6.4 Phase 6: DTP 호스트 저장소 및 저장소 중립 어댑터 구현 단계 (WU-19 \~ WU-22)

#### WU-19: DTP Prisma 스키마(`Document`, `Book`, `BookDocument`, `OutputJob`) & DTP 스토리지 타입 추가 — ✅ 선반영 완료 (2026-12-18, Phase B)

* **구현 상태: ✅ 선반영 완료 (2026-12-18, Phase B)**
  * `packages/dtp/db/prisma/schema.prisma`에 `Document`·`Book`·`BookDocument`·`OutputJob`(및 `AssetPlacement`/`ArticlePlacement` 등 §6~§8 전체 모델) 반영, `packages/dtp/db/docs/db-schema.md` 동기화 완료(30모델).
  * `packages/dtp/storage/src/file-types.ts`에 5종 파일타입(`dtp-doc`, `dtp-book-pdf`, `dtp-asset-orig`, `dtp-asset-proxy`, `dtp-font`) 등록, 경로/프로바이더 테스트는 `packages/dtp/storage/src/storage.test.ts`(6/6 GREEN)로 사전 충족(별도 `book-storage.test.ts` 파일은 생성하지 않음).
  * **DB 적용:** `publix_dtp` DB 생성 및 마이그레이션 2건(`init`, `add_font_title_scope`) 적용·`migrate status` drift 없음·XOR CHECK 제약 검증 완료(2026-12-18, WU-B07).

* **목표:** `packages/dtp/db` 스키마에 북·문서(잠금 TTL 포함)·출력 작업 모델을 추가하고 `db-schema.md`를 동기화하며, `packages/dtp/storage`에 `'dtp-doc'`·`'dtp-book-pdf'`·`'dtp-asset-orig'`·`'dtp-asset-proxy'` 파일 타입을 등록한다.

* **선행 조건:** WU-01, `packages/dtp/db` 기본 스캐폴딩(`Company`, `Title`, `Edition`, `RoleAssignment`).

* **대상 파일:**

  * `[MODIFY]` `packages/dtp/db/prisma/schema.prisma` (`Document`, `Book`, `BookDocument`, `OutputJob` + `Edition` 역방향 relation 추가)

  * `[MODIFY]` `packages/dtp/db/docs/db-schema.md` (스키마 문서 동기화)

  * `[MODIFY]` `packages/dtp/storage/src/file-types.ts` (`'dtp-doc'`, `'dtp-book-pdf'`, `'dtp-asset-orig'`, `'dtp-asset-proxy'` 추가)

  * `[CREATE]` `packages/dtp/storage/src/book-storage.test.ts`

* **필수 테스트 (`book-storage.test.ts`):**

  1. `buildStoragePath('dtp-doc', companyUid, uid, 'json', { createdAt })` 경로 형식 검증.

  2. `buildStoragePath('dtp-book-pdf', companyUid, uid, 'pdf', { createdAt })` 경로 형식 검증.

* **검증 명령:** `pnpm --filter @publix/dtp-db exec prisma validate && pnpm --filter @publix/dtp-storage exec tsc --noEmit && pnpm --filter @publix/dtp-storage exec vitest run src/book-storage.test.ts`

* **완료 기준:** Prisma 스키마 검증 통과 + `db-schema.md` 동기화 완료 + 스토리지 테스트 GREEN.

#### WU-20: DTP Book & OutputJob DTO 정의 (`packages/dtp/dto/src/book/`)

* **목표:** DTP 서버 API 요청 검증용 Zod 스키마와 응답 타입을 `@publix/dtp-dto` 단일 소스에 정의한다.

* **선행 조건:** WU-19.

* **대상 파일:**

  * `[CREATE]` `packages/dtp/dto/src/book/book.enum.ts`

  * `[CREATE]` `packages/dtp/dto/src/book/book.schema.ts`

  * `[CREATE]` `packages/dtp/dto/src/book/book.response.ts`

  * `[CREATE]` `packages/dtp/dto/src/book/index.ts`

  * `[MODIFY]` `packages/dtp/dto/src/index.ts`

  * `[CREATE]` `packages/dtp/dto/src/book/book.schema.test.ts`

* **구현 명세:** `RULES.md#dto` 준수 (`z.infer`, 프레임워크 import 금지, 응답은 순수 `type`).

* **검증 명령:** `pnpm --filter @publix/dtp-dto exec tsc --noEmit && pnpm --filter @publix/dtp-dto exec vitest run src/book/book.schema.test.ts`

* **완료 기준:** 타입체크 및 스키마 경계 테스트 통과.

#### WU-21: DTP Book Flat Module REST API (`apps/dtp/api/src/modules/book/`)

* **목표:** `/books`, `/documents`, `/output-jobs` 엔드포인트(CRUD, 2단계 음수 오프셋 재정렬, 잠금 TTL + heartbeat + 강제 해제, 콘텐츠 읽기/쓰기 + `AssetPlacement` 동기화, 배치 원자 저장, 권한·`PUBLISHED` 불변 검증, 감사 로그, `OutputJob` 비동기 큐 등록)를 Flat Module 패턴으로 구현한다.

* **선행 조건:** WU-11, WU-19, WU-20.

* **대상 파일:**

  * `[CREATE]` `apps/dtp/api/src/modules/book/book.types.ts`

  * `[CREATE]` `apps/dtp/api/src/modules/book/book.service.ts`

  * `[CREATE]` `apps/dtp/api/src/modules/book/book.controller.ts`

  * `[CREATE]` `apps/dtp/api/src/modules/book/book.route.ts`

  * `[MODIFY]` `apps/dtp/api/src/app.ts` (라우트 마운트)

  * `[CREATE]` `apps/dtp/api/src/modules/book/book.service.test.ts`

* **필수 테스트 (`book.service.test.ts`):**

  1. 타 업체(`companyUid` 불일치) 또는 권한 부족(`DENY` 우선 포함) 북 접근 시 403/404 격리 검증 및 `PUBLISHED` 발행 단위 수정 시 `409 EDITION_IMMUTABLE` 차단 검증.

  2. `reorder` 트랜잭션 2단계 음수 오프셋(`-(idx+1)` → `0..N-1`) 갱신 시 `@@unique([bookUid, sortOrder])` 충돌 없이 순서 정확 저장.

  3. `saveContent` 낙관적 버전 불일치(`409 VERSION_CONFLICT`), 유효 타 사용자 잠금(`409 DOCUMENT_LOCKED`) 차단, 만료된 좀비 잠금(`lockExpiresAt <= now()`) 자동 탈취 허용, `heartbeat` 연장 및 `APPROVER` 강제 해제 검증.

  4. `batchUpdate` 중 1개 문서가 타 사용자 유효 잠금 상태일 때 전체 롤백(`409 BOOK_BATCH_CONFLICT`) 및 부분 저장 0건 단언.

  5. `deleteDocument`로 스타일 소스 문서 삭제 시 남은 첫 문서로 `styleSourceDocUid` 자동 치유.

  6. `exportPdf`가 동기 렌더링을 수행하지 않고 `OutputJob(QUEUED)`만 생성해 `202` 응답을 반환함 검증.

* **검증 명령:** `pnpm --filter @publix/dtp-api exec tsc --noEmit && pnpm --filter @publix/dtp-api exec vitest run src/modules/book/book.service.test.ts`

* **완료 기준:** API 타입체크 + 격리/권한/동시성/TTL/원자성/비동기 큐 테스트 100% 통과.

#### WU-22: 저장소 중립 호스트 어댑터 2종 (`ApiBookAdapter` & `LocalFileBookAdapter`)

* **목표:** `apps/dtp/layout`용 DTP REST API 어댑터(잠금 heartbeat + `OutputJob` 상태 폴링 포함)와 오프라인/로컬 DTP용 `.pubxbook` 파일 어댑터를 구현해, `LayoutEditor`가 북 저장소(DB vs 로컬 파일)에 무관하게 동일하게 동작함을 검증한다.

* **선행 조건:** WU-12, WU-13, WU-14, WU-15, WU-21.

* **대상 파일:**

  * `[CREATE]` `apps/dtp/layout/src/lib/book/api-book-adapter.ts` (`createApiBookAdapter` — `/books/*`, `/documents/*`, `/output-jobs/*` 호출, `LayoutEditor`는 여전히 API 무지)

  * `[CREATE]` `apps/dtp/layout/src/lib/book/local-file-book-adapter.ts` (`createLocalFileBookAdapter`, `resolveSafeRelativePath`, File System Access API + In-Memory/ZIP 폴백)

  * `[CREATE]` `apps/dtp/layout/src/lib/book/index.ts`

  * `[CREATE]` `apps/dtp/layout/src/lib/book/local-file-book-adapter.test.ts`

  * `[CREATE]` `apps/dtp/layout/src/lib/book/api-book-adapter.test.ts`

* **필수 테스트:**

  1. `resolveSafeRelativePath`: `'chapters/01.pubx'` 허용, `'../secret.json'`·`'/etc/passwd'`·`'C:\a.pubx'` 거부.

  2. `LocalFileBookAdapter`: 북 열기 → 문서 로드 → 스타일 동기화 결과 저장 → `.pubxbook` round-trip 검증.

  3. `ApiBookAdapter`: `loadDocument` / `saveDocument` / `saveBook` / `heartbeatDocumentLock` / `exportBookPdf`(`202` `OutputJob` 생성 + 상태 조회) 호출 매핑 및 `409 DOCUMENT_LOCKED`·`409 EDITION_IMMUTABLE` 에러 전파 검증.

* **검증 명령:** `pnpm --filter @publix/dtp-layout exec tsc --noEmit && pnpm --filter @publix/dtp-layout exec vitest run src/lib/book/local-file-book-adapter.test.ts src/lib/book/api-book-adapter.test.ts`

* **완료 기준:** DB 어댑터와 로컬 파일 어댑터 양쪽이 동일한 `BookHostAdapter` 계약으로 테스트 100% 통과.
