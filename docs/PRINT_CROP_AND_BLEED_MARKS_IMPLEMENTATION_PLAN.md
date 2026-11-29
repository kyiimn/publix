# 인쇄 재단선(Crop Marks) 및 도련선(Bleed Marks) 구현 계획 (PRINT_CROP_AND_BLEED_MARKS_IMPLEMENTATION_PLAN)

> **작성일:** 2026-11-29  
> **기반 문서:** [`docs/DTP_INDESIGN_GAP_ANALYSIS.md`](./DTP_INDESIGN_GAP_ANALYSIS.md) §3.7 · [`docs/db-schema.md`](./db-schema.md) · [`apps/pdf-gen/docs/press-pdf-generation.md`](../apps/pdf-gen/docs/press-pdf-generation.md)  
> **대상 패키지:** `packages/cts/db`, `packages/cts/dto`, `apps/cts/api`, `apps/cts/layout`, `apps/pdf-gen`  
> **목적:** 전송 대상(`OutputInfo`) 스키마에 **재단선(`enableCropMarks`)** 과 **도련선(`enableBleedMarks`)** 개별 옵션을 추가하고, 강판/전송 시 해당 옵션이 활성화된 출력 대상을 선택하면 `apps/pdf-gen`이 **인쇄 산업 표준(InDesign / ISO 프리프레스 규격)** 에 부합하는 PDF 박스 메타데이터(`MediaBox`·`BleedBox`·`TrimBox`), `BleedBox` 콘텐츠 클리핑, 그리고 Registration Color(4도 100% CMYK) 벡터 재단선·도련선을 단면(`pages`) 및 펼침면(`spreads`) 모든 모드에서 근본적으로 생성하도록 구현한다.

---

## 목차

1. [핵심 설계 계약 및 불변식 (Invariants)](#1-핵심-설계-계약-및-불변식-invariants)
2. [패키지 토폴로지 및 빌드 사전 점검 (Topology Preflight)](#2-패키지-토폴로지-및-빌드-사전-점검-topology-preflight)
3. [산출물 및 수용 기준 매핑 (Deliverables & Acceptance Criteria)](#3-산출물-및-수용-기준-매핑-deliverables--acceptance-criteria)
4. [인쇄 마크 기하학 및 PDF 박스 수학 명세 (Mathematical Specification)](#4-인쇄-마크-기하학-및-pdf-박스-수학-명세-mathematical-specification)
5. [작업 단위별 상세 구현 명세 (Work Units)](#5-작업-단위별-상세-구현-명세-work-units)
   - [WU-1: `packages/cts/db` & `docs/db-schema.md` — `OutputInfo` 스키마 확장 및 클라이언트 재생성](#wu-1-packagesctsdb--docsdb-schemamd--outputinfo-스키마-확장-및-클라이언트-재생성)
   - [WU-2: `packages/cts/dto` — `OutputInfo` Zod 스키마·응답 타입 확장 및 단위 테스트](#wu-2-packagesctsdto--outputinfo-zod-스키마응답-타입-확장-및-단위-테스트)
   - [WU-3: `apps/cts/api` — `OutputInfoService` CRUD 매핑 및 서비스 단위 테스트](#wu-3-appsctsapi--outputinfoservice-crud-매핑-및-서비스-단위-테스트)
   - [WU-4: `apps/cts/layout` — 전송 관리 다이얼로그·테이블 컬럼·강판 출력 대상 선택 UI](#wu-4-appsctslayout--전송-관리-다이얼로그테이블-컬럼강판-출력-대상-선택-ui)
   - [WU-5: `apps/pdf-gen` (`print-control` & `press`) — DB 옵션 조회 및 파이프라인 전달](#wu-5-appspdf-gen-print-control--press--db-옵션-조회-및-파이프라인-전달)
   - [WU-6: `apps/pdf-gen` (`document-pdf`) — 산업 표준 PDF 박스 분리·BleedBox 클리핑·단면/펼침면 마크 렌더링](#wu-6-appspdf-gen-document-pdf--산업-표준-pdf-박스-분리bleedbox-클리핑단면펼침면-마크-렌더링)
6. [검증 계획 및 테스트 명세 (Verification Contract)](#6-검증-계획-및-테스트-명세-verification-contract)
7. [금지 사항 (DO NOT)](#7-금지-사항-do-not)

---

## 1. 핵심 설계 계약 및 불변식 (Invariants)

구현 에이전트는 다음 8가지 계약을 예외 없이 준수해야 한다.

1. **`press-pdf` 단일 마스터 파이프라인 원칙 (`Single Master Press PDF`)**
   - `apps/pdf-gen`에서 `INIT` 상태의 `PrintControl`을 처리하는 `press.ts`가 생성하는 `press-pdf/{companyUid}/{yyyy}/{MM}/{dd}/{uid}.pdf`는 인쇄용 PDF(`enablePressPdf`), PC용 RGB PDF(`enablePdf`), 분판 TIFF(`enableTiff`)가 모두 공유하는 단일 마스터 산출물이다.
   - 따라서 재단선·도련선 옵션은 포맷별(PDF/인쇄용 PDF/TIFF) 하위 타깃이 아니라 **`OutputInfo` 엔티티의 최상위 개별 boolean 컬럼(`enableCropMarks`, `enableBleedMarks`)** 으로 정의하며, `press.ts`가 `generateDocumentPdf()`를 호출할 때 적용한다.

2. **개별 옵션 독립 제어 (`Independent Crop & Bleed Mark Flags`)**
   - `enableCropMarks` (재단선, 기본값 `false`)와 `enableBleedMarks` (도련선, 기본값 `false`)는 DB, DTO, API, UI, `pdf-gen` 전 계층에서 독립적으로 켜고 끌 수 있어야 한다.
   - 조합 동작:
     - `cropMarks: false, bleedMarks: false`: 마크 미생성, 여백 미확장 (기존 동작과 100% 바이트 동일).
     - `cropMarks: true, bleedMarks: false`: 재단선만 드로잉 (`bleed === 0`이든 `bleed > 0`이든 항상 `MediaBox`를 마크 여백만큼 확장하고 `TrimBox` 기준 재단선 표시).
     - `cropMarks: false, bleedMarks: true`: 유효 도련이 존재하는 변(`bleed.{side} > 0`)에 대해서만 `BleedBox` 기준 도련선 드로잉. 단, **4면 모두 `bleed === 0`이면 표시할 도련 경계가 없으므로 여백 확장 및 마크 드로잉을 수행하지 않는다**(`hasPrintMarks = false`).
     - `cropMarks: true, bleedMarks: true`: `TrimBox` 기준 재단선을 항상 드로잉하고, `bleed.{side} > 0`인 변에 한해 `BleedBox` 기준 도련선을 함께 드로잉한다(`bleed.{side} === 0`인 변은 `BleedBox`와 `TrimBox`가 일치하므로 도련선을 생략하여 선이 이중으로 겹쳐 그려지는 현상을 원천 차단한다).

3. **인쇄 산업 표준 규격 (`Prepress Industry Standard — InDesign / ISO`)**
   - **색상 (Registration Color)**: 모든 인쇄 마크는 단색 K100(`0 0 0 1 K`)이 아닌 **4도 Registration Color (`C=100%, M=100%, Y=100%, K=100%` → PDF 연산자 `1 1 1 1 K`, `setStrokingCmykColor(1, 1, 1, 1)`)** 로 그린다. 이를 통해 CTP 4도 분판(C/M/Y/K 각 판)과 Ghostscript RGB 변환 시 모든 판에 동일하게 재단선이 찍힌다.
   - **선 두께 (`PRINT_MARK_LINE_WIDTH_PT`)**: **`0.25 pt`** (`≈ 0.088 mm`, 표준 헤어라인).
   - **마크 오프셋 (`PRINT_MARK_OFFSET_PT`)**: **`6 pt`** (`≈ 2.117 mm`). 모든 마크는 반드시 **`BleedBox` 외곽 경계로부터 바깥쪽으로 `6 pt` 떨어진 지점**에서 시작해야 한다. 어떠한 마크도 `TrimBox`나 `BleedBox`(실제 인쇄 및 도련 영역) 내부를 침범해서는 안 된다.
   - **마크 길이 (`PRINT_MARK_LENGTH_PT`)**: **`15 pt`** (`≈ 5.292 mm`).
   - **외곽 안전 여백 (`PRINT_MARK_OUTER_PADDING_PT`)**: **`3 pt`** (`≈ 1.058 mm`).
   - **총 마크 여백 (`PRINT_MARK_MARGIN_PT`)**: `6 + 15 + 3 = 24 pt` (`= 8.466666666666667 mm`). 마크가 활성화(`hasPrintMarks === true`)되면 `MediaBox`는 `BleedBox`보다 상·하·좌·우 각각 정확히 **`24 pt`** 씩(총 폭 `+48 pt`, 총 높이 `+48 pt`) 확장된다.

4. **PDF 박스 메타데이터 정합성 (`MediaBox` · `BleedBox` · `TrimBox`)**
   - PDF 좌표계(좌하단 원점 `(0, 0)`, y-up, 단위 `pt`)에서:
     - `hasPrintMarks === false && !hasBleed`: `MediaBox = [0, 0, trimW, trimH]`, `TrimBox`·`BleedBox` 메타데이터를 추가하지 않는다 (기존 T8 테스트 byte-identical 계약 유지).
     - `hasPrintMarks === false && hasBleed`: `MediaBox = [0, 0, bleedBoxW, bleedBoxH]`, `BleedBox = [0, 0, bleedBoxW, bleedBoxH]`, `TrimBox = [bleedLeftPt, bleedBottomPt, trimW, trimH]` (기존 S3/S6/S7 계약 유지).
     - `hasPrintMarks === true` (`markMarginPt = 24`):
       - `MediaBox` 크기: `[bleedBoxW + 48, bleedBoxH + 48]`
       - `BleedBox`: `page.setBleedBox(24, 24, bleedBoxW, bleedBoxH)`
       - `TrimBox`: `page.setTrimBox(24 + bleedLeftPt, 24 + bleedBottomPt, trimW, trimH)`

5. **`BleedBox` 콘텐츠 클리핑 불변식 (`Content Clipping to BleedBox`)**
   - `hasPrintMarks === false`일 때는 `MediaBox === BleedBox`이므로 페이지 경계가 곧 도련 클립 경계였다.
   - 그러나 `hasPrintMarks === true`일 때는 `MediaBox`가 `BleedBox`보다 사방 `24 pt` 더 크다. 따라서 페이지 내 프레임(예: 도련 밖 `-10mm`까지 뻗은 배경/이미지 또는 걸침 스니펫)이 **`BleedBox` 바깥의 마크 여백(Slug 영역)으로 삐져나와 재단선/도련선을 덮는 일이 절대 없도록**, 콘텐츠 드로잉(`drawPageContent` 및 `drawSpreadContent`) 전체를 **`BleedBox` 사각형 `[markMarginPt, markMarginPt, bleedBoxW, bleedBoxH]` 클리핑 경로(`q ... re/m-l-h W n ... Q`)** 안에서 실행해야 한다.
   - 인쇄 마크(`drawPrintMarks`)는 이 `BleedBox` 클리핑 그래픽 상태가 `popGraphicsState()`로 해제된 **직후**에 그려야 한다.

6. **단면(`pages`) 및 펼침면(`spreads`) 완전 지원**
   - **`pages` 모드**: 단일 면의 `TrimBox` 4개 꼭짓점 바깥에 수평·수직 재단선(총 8개 선분)을 그리고, `wantBleedMarks === true`이면 `bleed.{side} > 0`인 각 변의 `BleedBox` 꼭짓점 바깥에 도련선(변당 2개, 최대 8개 선분)을 그린다.
   - **`spreads` 모드**:
     - 스프레드 행(`ExtractedSpreadRecord`) 전체 외곽의 `TrimBox` 4개 꼭짓점 바깥에 재단선(8개 선분) 및 `bleed.{side} > 0`인 바깥 변에 도련선(최대 8개 선분)을 그린다.
     - 추가로 **`wantCropMarks === true`이고 행 내 페이지가 2개 이상(`spread.pages.length > 1`)일 때**, 인접한 슬롯 사이의 **내부 페이지 경계(접지/재단선, `i = 1 .. spread.pages.length - 1`의 `seamX = trimLeftX + spread.pages[i].originXMm * MM_TO_PT`)** 상단과 하단 바깥쪽(`BleedBox` 바깥 `6 pt ~ 21 pt` 구간)에 수직 분할/접지 마크(경계당 상·하 2개 선분)를 반드시 그린다.

7. **렌더러 계층 분리 (`Renderer Decoupling`)**
   - `apps/pdf-gen/src/document-pdf/` 모듈(`generateDocumentPdf`, `renderPdf`)은 `OutputInfo`나 DB 스키마 타입을 import하지 않는다.
   - 순수 렌더 옵션 타입 `PrintMarksOptions = { cropMarks?: boolean; bleedMarks?: boolean }`를 정의하고, `press.ts`가 `target.output`에서 이를 매핑하여 전달한다. (`proof.ts`, `verify-render-integrity.ts`, `measure-render-peak-memory.ts` 등 기존 호출부는 수정 없이 기존 동작을 유지한다.)

8. **코드 표준 준수 (`RULES.md`)**
   - `strict: true`, `noImplicitReturns: true`, `exactOptionalPropertyTypes: true` 준수: optional 프로퍼티 전달 시 반드시 조건부 스프레드(`...(printMarks !== undefined && { printMarks })`)를 사용하고 `undefined`를 명시 할당하지 않는다.
   - 모든 매직 넘버(`0.25`, `6`, `15`, `3`, `24`)는 명명된 `SCREAMING_SNAKE_CASE` 상수로 선언한다.
   - 함수는 arrow-first 스타일(`const drawPrintMarks = (...): void => { ... }`)로 작성한다(최상위 React 컴포넌트 등 예외 규칙 준수).

---

## 2. 패키지 토폴로지 및 빌드 사전 점검 (Topology Preflight)

| 패키지 | 소비 방식 | 의존 패키지 | 빌드/검증 주의사항 |
| :--- | :--- | :--- | :--- |
| `packages/cts/db` (`@publix/cts-db`) | **TypeScript Source** (`./src/index.ts`) + **Generated Prisma Client** (`./src/generated/`) | `@publix/core`, `@prisma/client` | `prisma/schema.prisma` 수정 후 반드시 `pnpm --filter @publix/cts-db db:generate`를 실행하여 `src/generated/` 타입을 갱신해야 하위 패키지(`@publix/cts-api`, `@publix/pdf-gen`)가 새 컬럼을 인식한다. (`db:generate`는 자율 실행 가능; 실제 DB 반영인 `db:push`/`db:migrate`는 사용자 승인 필요) |
| `packages/cts/dto` (`@publix/cts-dto`) | **TypeScript Source** (`./src/index.ts`) | `@publix/dto`, `zod` | 빌드 불필요. 소스 수정 즉시 `@publix/cts-api`, `@publix/cts-layout`에 반영됨. |
| `apps/cts/api` (`@publix/cts-api`) | 앱 패키지 | `@publix/cts-db`, `@publix/cts-dto`, `@publix/core` | `pnpm --filter @publix/cts-api tsc --noEmit` 및 `pnpm --filter @publix/cts-api vitest run`으로 검증. |
| `apps/cts/layout` (`@publix/cts-layout`) | 호스트 앱 (Vite) | `@publix/cts-dto`, `@publix/ui`, `@publix/core` | `pnpm --filter @publix/cts-layout tsc --noEmit`으로 검증. |
| `apps/pdf-gen` (`@publix/pdf-gen`) | CLI 앱 (Vite / vite-node) | `@publix/cts-db`, `@publix/imaging`, `layout-element`, `pdf-lib` | `packages/layout-element` 및 `packages/imaging`은 **수정하지 않는다** (`layout-element` 승인 불필요, `dist/` 재빌드 불필요). `pnpm --filter @publix/pdf-gen tsc --noEmit` 및 `pnpm --filter @publix/pdf-gen vitest run`으로 즉시 검증 가능. |

---

## 3. 산출물 및 수용 기준 매핑 (Deliverables & Acceptance Criteria)

| 작업 단위 | 수정 / 생성 파일 경로 | 구분 | 핵심 수용 기준 및 매핑된 필수 테스트 파일 |
| :--- | :--- | :---: | :--- |
| **WU-1** | `packages/cts/db/prisma/schema.prisma`<br>`docs/db-schema.md` | 수정 | `OutputInfo` 모델에 `enableCropMarks`, `enableBleedMarks` 추가 (`@default(false)`, `@map("enable_crop_marks")`, `@map("enable_bleed_marks")`), `pnpm --filter @publix/cts-db db:generate` 및 `tsc --noEmit` 통과, `docs/db-schema.md` `output_info` 섹션 동기화 |
| **WU-2** | `packages/cts/dto/src/output-info/output-info.schema.ts`<br>`packages/cts/dto/src/output-info/output-info.response.ts`<br>`packages/cts/dto/src/output-info/output-info.schema.test.ts` | 수정<br>수정<br>**신규 테스트** | `createOutputInfoSchema` (`default(false)`), `updateOutputInfoSchema` (`optional()`), `OutputInfoResponse`에 `enableCropMarks: boolean`, `enableBleedMarks: boolean` 추가.<br>**필수 테스트:** `packages/cts/dto/src/output-info/output-info.schema.test.ts` |
| **WU-3** | `apps/cts/api/src/modules/admin/output-info/output-info.service.ts`<br>`apps/cts/api/src/modules/admin/output-info/output-info.service.test.ts` | 수정<br>**신규 테스트** | `OutputInfoWithCompany`, `create`, `update`에서 `enableCropMarks`, `enableBleedMarks` 전달 및 반환.<br>**필수 테스트:** `apps/cts/api/src/modules/admin/output-info/output-info.service.test.ts` |
| **WU-4** | `apps/cts/layout/src/components/output-info/output-info-dialog.tsx`<br>`apps/cts/layout/src/components/output-info/columns.tsx`<br>`apps/cts/layout/src/components/sender/output-select-dialog.tsx` | 수정 | `OutputInfoDialog`에 `재단선 (Crop Marks)` / `도련선 (Bleed Marks)` 개별 체크박스 추가; `columns.tsx`에 `인쇄 마크` 컬럼 추가; `OutputSelectDialog`에서 선택 항목에 활성화된 마크 라벨 표시. `tsc --noEmit` 통과 |
| **WU-5** | `apps/pdf-gen/src/lib/print-control.ts`<br>`apps/pdf-gen/src/press/press.ts`<br>`apps/pdf-gen/src/lib/print-control.test.ts`<br>`apps/pdf-gen/src/press/press.test.ts` | 수정<br>수정<br>수정(테스트)<br>**신규 테스트** | `PrintControlOutput` 및 `fetchPrintControl` SELECT에 `enableCropMarks`, `enableBleedMarks` 추가; `press.ts`에서 `generateDocumentPdf`로 `printMarks` 전달.<br>**필수 테스트:** `apps/pdf-gen/src/lib/print-control.test.ts`, `apps/pdf-gen/src/press/press.test.ts` |
| **WU-6** | `apps/pdf-gen/src/document-pdf/generate-document-pdf.ts`<br>`apps/pdf-gen/src/document-pdf/render-pdf.ts`<br>`apps/pdf-gen/src/document-pdf/index.ts`<br>`apps/pdf-gen/src/document-pdf/print-marks.test.ts` | 수정<br>수정<br>수정<br>**신규 테스트** | `PrintMarksOptions` 지원, `MediaBox`/`BleedBox`/`TrimBox` 분리, `BleedBox` 클리핑, Registration CMYK(`1 1 1 1 K`) `0.25pt` 재단선/도련선 드로잉(`pages` + `spreads` 내부 경계 마크 포함).<br>**필수 테스트:** `apps/pdf-gen/src/document-pdf/print-marks.test.ts` 및 기존 `bleed-and-spread.test.ts`, `render-pdf.test.ts`, `cross-page-span-print.test.ts` 전원 통과 |

---

## 4. 인쇄 마크 기하학 및 PDF 박스 수학 명세 (Mathematical Specification)

구현 에이전트는 좌표·부호 오류를 방지하기 위해 아래 수식을 **그대로** 코드로 옮겨야 한다. 임의의 근사치나 다른 좌표계를 사용해서는 안 된다.

### 4.1 상수 정의 (`apps/pdf-gen/src/document-pdf/render-pdf.ts`)

```ts
const MM_TO_PT = 72 / 25.4;

/** 인쇄 마크(재단선·도련선) 선 두께 (pt) — 산업 표준 헤어라인 0.25pt (≈ 0.088mm) */
export const PRINT_MARK_LINE_WIDTH_PT = 0.25;

/** BleedBox 외곽 경계로부터 마크 시작점까지의 이격 거리 (pt) — InDesign 표준 6pt (≈ 2.117mm) */
export const PRINT_MARK_OFFSET_PT = 6;

/** 인쇄 마크 선분 길이 (pt) — 표준 15pt (≈ 5.292mm) */
export const PRINT_MARK_LENGTH_PT = 15;

/** 인쇄 마크 끝점으로부터 MediaBox 외곽까지의 여유 패딩 (pt) — 3pt (≈ 1.058mm) */
export const PRINT_MARK_OUTER_PADDING_PT = 3;

/** 마크 활성화 시 BleedBox 바깥 상·하·좌·우 각 변에 추가되는 여백 (pt) — 6 + 15 + 3 = 24pt (≈ 8.467mm) */
export const PRINT_MARK_MARGIN_PT =
  PRINT_MARK_OFFSET_PT + PRINT_MARK_LENGTH_PT + PRINT_MARK_OUTER_PADDING_PT;

/** 마크 여백의 mm 환산값 — 콘텐츠 평행이동(oxMm, oyMm) 합성용 */
export const PRINT_MARK_MARGIN_MM = PRINT_MARK_MARGIN_PT / MM_TO_PT;
```

### 4.2 활성화 판정 (`hasPrintMarks`)

각 페이지(또는 스프레드 행) `pageData`의 유효 도련을 `bleed = pageData.bleedMm` (`{ left, top, right, bottom }`, 단위 `mm`)이라 할 때:

```ts
const hasBleed = bleed.left > 0 || bleed.top > 0 || bleed.right > 0 || bleed.bottom > 0;
const wantCropMarks = options.printMarks?.cropMarks === true;
const wantBleedMarks = options.printMarks?.bleedMarks === true && hasBleed;
const hasPrintMarks = wantCropMarks || wantBleedMarks;

const markMarginPt = hasPrintMarks ? PRINT_MARK_MARGIN_PT : 0;
const markMarginMm = hasPrintMarks ? PRINT_MARK_MARGIN_MM : 0;
```

> **핵심:** `options.printMarks?.bleedMarks === true`이더라도 해당 면의 4면 도련이 모두 `0`(`hasBleed === false`)이고 `cropMarks`가 `false`이면 `wantBleedMarks = false`, `hasPrintMarks = false`가 되어 불필요한 빈 여백 확장이 일어나지 않는다.

### 4.3 PDF 박스 크기 및 좌표 (PDF Device Space: 좌하단 `(0, 0)`, y-up, 단위 `pt`)

```ts
const trimW = pageData.widthMm * MM_TO_PT;
const trimH = pageData.heightMm * MM_TO_PT;
const bleedLeftPt = bleed.left * MM_TO_PT;
const bleedRightPt = bleed.right * MM_TO_PT;
const bleedTopPt = bleed.top * MM_TO_PT;
const bleedBottomPt = bleed.bottom * MM_TO_PT;

const bleedBoxW = (pageData.widthMm + bleed.left + bleed.right) * MM_TO_PT;
const bleedBoxH = (pageData.heightMm + bleed.top + bleed.bottom) * MM_TO_PT;
const mediaBoxW = bleedBoxW + 2 * markMarginPt;
const mediaBoxH = bleedBoxH + 2 * markMarginPt;

const page = pdfDoc.addPage([mediaBoxW, mediaBoxH]);
if (hasBleed || hasPrintMarks) {
  page.setTrimBox(
    markMarginPt + bleedLeftPt,
    markMarginPt + bleedBottomPt,
    trimW,
    trimH,
  );
  page.setBleedBox(markMarginPt, markMarginPt, bleedBoxW, bleedBoxH);
}
```

이때 PDF 페이지 내의 주요 경계선 좌표(단위 `pt`)는 다음과 같다:

```
MediaBox 상단 (y = mediaBoxH)
  ▲  3pt (PRINT_MARK_OUTER_PADDING_PT)
  │  ─── topMarkOuterY  = bleedTopY + 21pt
  │  15pt (PRINT_MARK_LENGTH_PT) — 상단 수직 마크 구간
  │  ─── topMarkInnerY  = bleedTopY + 6pt
  ▼  6pt (PRINT_MARK_OFFSET_PT)
┌─────────────────────────────────────────────┐ ◄── bleedTopY = markMarginPt + bleedBoxH
│                  bleedTopPt                 │
│   ┌─────────────────────────────────────┐   │ ◄── trimTopY  = markMarginPt + bleedBottomPt + trimH
│   │                                     │   │
│   │              TrimBox                │   │
│   │          (trimW × trimH)            │   │
│   │                                     │   │
│   └─────────────────────────────────────┘   │ ◄── trimBottomY = markMarginPt + bleedBottomPt
│                 bleedBottomPt               │
└─────────────────────────────────────────────┘ ◄── bleedBottomY = markMarginPt (= 24pt)
  ▲  6pt (PRINT_MARK_OFFSET_PT)
  │  ─── bottomMarkInnerY = bleedBottomY - 6pt (= 18pt)
  │  15pt (PRINT_MARK_LENGTH_PT) — 하단 수직 마크 구간
  │  ─── bottomMarkOuterY = bleedBottomY - 21pt (= 3pt)
  ▼  3pt (PRINT_MARK_OUTER_PADDING_PT)
MediaBox 하단 (y = 0)
```

수평 방향도 대칭으로:
- `bleedLeftX = markMarginPt` (`= 24`)
- `bleedRightX = markMarginPt + bleedBoxW`
- `trimLeftX = markMarginPt + bleedLeftPt`
- `trimRightX = trimLeftX + trimW`
- 좌측 수평 마크 X 구간: `leftMarkOuterX = bleedLeftX - PRINT_MARK_OFFSET_PT - PRINT_MARK_LENGTH_PT` (`= 3`) ~ `leftMarkInnerX = bleedLeftX - PRINT_MARK_OFFSET_PT` (`= 18`)
- 우측 수평 마크 X 구간: `rightMarkInnerX = bleedRightX + PRINT_MARK_OFFSET_PT` ~ `rightMarkOuterX = bleedRightX + PRINT_MARK_OFFSET_PT + PRINT_MARK_LENGTH_PT`

### 4.4 콘텐츠 오프셋(`oxMm`, `oyMm`) 및 `BleedBox` 클리핑

1. **콘텐츠 평행이동 오프셋**:
   - 모든 드로잉 함수(`drawTextFrameChars`, `overlayImageOnPdf`, `@publix/imaging`의 `drawBackground`/`drawBorder`/`drawTableBorderEdges`/`drawDiagonals`/`drawTextDecorations`)는 `page.getSize().height` (`= mediaBoxH`)를 기준으로 화면 좌상단 `(x, y)`를 `yPt = mediaBoxH - y * MM_TO_PT`로 변환한다.
   - 따라서 `TrimBox` 좌상단이 PDF 좌표 `(trimLeftX, trimTopY)`에 정확히 놓이려면 평행이동 오프셋은:
     - `oxMm = markMarginMm + bleed.left`
     - `oyMm = markMarginMm + bleed.top`
   - 실제로 `(rect.x = 0, rect.y = 0)`에 `translate(oxMm * MM_TO_PT, -oyMm * MM_TO_PT)`를 적용하면:
     - `X = oxMm * MM_TO_PT = markMarginPt + bleedLeftPt = trimLeftX`
     - `Y = mediaBoxH - oyMm * MM_TO_PT = (2 * markMarginPt + bleedTopPt + trimH + bleedBottomPt) - (markMarginPt + bleedTopPt) = markMarginPt + bleedBottomPt + trimH = trimTopY`
     로 정확히 일치한다.

2. **`BleedBox` 클리핑**:
   - `hasPrintMarks === true`일 때, `drawPageContent` 또는 `drawSpreadContent`를 호출하기 직전에 페이지에 `BleedBox` 클립 연산자를 push하고, 호출 직후 `popGraphicsState()`로 해제한다:
     ```ts
     if (hasPrintMarks) {
       page.pushOperators(
         pushGraphicsState(),
         moveTo(markMarginPt, markMarginPt),
         lineTo(markMarginPt + bleedBoxW, markMarginPt),
         lineTo(markMarginPt + bleedBoxW, markMarginPt + bleedBoxH),
         lineTo(markMarginPt, markMarginPt + bleedBoxH),
         closePath(),
         clip(),
         endPath(),
       );
     }
     ```
   - 또한 `drawPageContent` 내부의 걸침 스니펫(`snippet`) 클리핑도 `MediaBox` 전체가 아닌 `BleedBox`와 교집합으로 클리핑되므로 도련 영역 바깥의 마크 여백을 절대 침범하지 않는다.

### 4.5 선분 목록 (`drawPrintMarks`)

`drawPrintMarks`는 다음 선분(`Array<{ x1: number; y1: number; x2: number; y2: number }>`)을 순서대로 수집하여 단일 그래픽 상태 블록(`pushGraphicsState`, `setLineWidth(PRINT_MARK_LINE_WIDTH_PT)`, `setStrokingCmykColor(1, 1, 1, 1)`, 각 선분 `moveTo(x1, y1)` + `lineTo(x2, y2)`, `stroke()`, `popGraphicsState()`)으로 방출한다.

1. **재단선 (`wantCropMarks === true`)**:
   - 좌하단 수평: `(leftMarkOuterX, trimBottomY)` → `(leftMarkInnerX, trimBottomY)`
   - 우하단 수평: `(rightMarkInnerX, trimBottomY)` → `(rightMarkOuterX, trimBottomY)`
   - 좌상단 수평: `(leftMarkOuterX, trimTopY)` → `(leftMarkInnerX, trimTopY)`
   - 우상단 수평: `(rightMarkInnerX, trimTopY)` → `(rightMarkOuterX, trimTopY)`
   - 좌하단 수직: `(trimLeftX, bottomMarkOuterY)` → `(trimLeftX, bottomMarkInnerY)`
   - 우하단 수직: `(trimRightX, bottomMarkOuterY)` → `(trimRightX, bottomMarkInnerY)`
   - 좌상단 수직: `(trimLeftX, topMarkInnerY)` → `(trimLeftX, topMarkOuterY)`
   - 우상단 수직: `(trimRightX, topMarkInnerY)` → `(trimRightX, topMarkOuterY)`
   - **펼침면(`spreads`) 내부 페이지 경계 수직 마크** (`internalSeamXMmList`: `'kind' in pageData`일 때 `pageData.pages.slice(1).map((p) => p.originXMm)`):
     각 `originXMm`에 대해 `seamX = trimLeftX + originXMm * MM_TO_PT` (`seamX > trimLeftX + 1e-6 && seamX < trimRightX - 1e-6`일 때):
     - 하단 경계 수직: `(seamX, bottomMarkOuterY)` → `(seamX, bottomMarkInnerY)`
     - 상단 경계 수직: `(seamX, topMarkInnerY)` → `(seamX, topMarkOuterY)`

2. **도련선 (`wantBleedMarks === true`)**:
   - **`bleed.bottom > 0`일 때** (하단 도련 수평선 2개):
     - 좌하단 도련 수평: `(leftMarkOuterX, bleedBottomY)` → `(leftMarkInnerX, bleedBottomY)`
     - 우하단 도련 수평: `(rightMarkInnerX, bleedBottomY)` → `(rightMarkOuterX, bleedBottomY)`
   - **`bleed.top > 0`일 때** (상단 도련 수평선 2개):
     - 좌상단 도련 수평: `(leftMarkOuterX, bleedTopY)` → `(leftMarkInnerX, bleedTopY)`
     - 우상단 도련 수평: `(rightMarkInnerX, bleedTopY)` → `(rightMarkOuterX, bleedTopY)`
   - **`bleed.left > 0`일 때** (좌측 도련 수직선 2개):
     - 좌하단 도련 수직: `(bleedLeftX, bottomMarkOuterY)` → `(bleedLeftX, bottomMarkInnerY)`
     - 좌상단 도련 수직: `(bleedLeftX, topMarkInnerY)` → `(bleedLeftX, topMarkOuterY)`
   - **`bleed.right > 0`일 때** (우측 도련 수직선 2개):
     - 우하단 도련 수직: `(bleedRightX, bottomMarkOuterY)` → `(bleedRightX, bottomMarkInnerY)`
     - 우상단 도련 수직: `(bleedRightX, topMarkInnerY)` → `(bleedRightX, topMarkOuterY)`

---

## 5. 작업 단위별 상세 구현 명세 (Work Units)

### WU-1: `packages/cts/db` & `docs/db-schema.md` — `OutputInfo` 스키마 확장 및 클라이언트 재생성

#### 1.1 `packages/cts/db/prisma/schema.prisma` 수정

`model OutputInfo` (L774-L791)에 `enableCropMarks`와 `enableBleedMarks` 필드를 추가한다.

```prisma
model OutputInfo {
  uid              String   @id @default(uuid())
  companyUid       String
  name             String   @db.VarChar(128)
  enablePdf        Boolean  @default(false) @map("enable_pdf")
  enablePressPdf   Boolean  @default(false) @map("enable_press_pdf")
  enableTiff       Boolean  @default(false) @map("enable_tiff")
  enableCropMarks  Boolean  @default(false) @map("enable_crop_marks")
  enableBleedMarks Boolean  @default(false) @map("enable_bleed_marks")
  pdfTarget        Json?    @map("pdf_target")
  pressPdfTarget   Json?    @map("press_pdf_target")
  tiffTarget       Json?    @map("tiff_target")
  createdAt        DateTime @default(now()) @map("created_at")
  updatedAt        DateTime @updatedAt @map("updated_at")

  company       CompanyInfo    @relation(fields: [companyUid], references: [uid])
  printControls PrintControl[]

  @@map("output_info")
}
```

#### 1.2 Prisma Client 재생성

`packages/cts/db`에서 아래 명령을 실행하여 `src/generated/`의 Prisma 타입을 갱신한다.
```bash
pnpm --filter @publix/cts-db db:generate
pnpm --filter @publix/cts-db typecheck
```
*(주의: `db:push` 또는 `db:migrate`는 실제 DB를 변경하므로 `AGENTS.md` 규칙에 따라 사용자 승인 없이 자율 실행하지 않는다.)*

#### 1.3 `docs/db-schema.md` 동기화 (`packages/cts/db/AGENTS.md` 필수 규칙)

`docs/db-schema.md`의 `### output_info (OutputInfo)` (L494-L508) 테이블에 신규 컬럼을 반영한다:

```markdown
### `output_info` (OutputInfo)

출력 목적지 (PDF/조판 PDF/TIFF 생성 플래그 + 인쇄 마크 옵션 + 전송 대상 설정).

| 컬럼 | 타입 | 설명 |
|------|------|------|
| uid | varchar PK | |
| company_uid | varchar FK → company_info, Cascade | (**DB 컬럼 camelCase** — @map 미적용) |
| name | varchar(128) | |
| enable_pdf / enable_press_pdf / enable_tiff | boolean default false | 생성 형식 플래그 |
| enable_crop_marks / enable_bleed_marks | boolean default false | 인쇄 재단선(Crop Marks) / 도련선(Bleed Marks) 표시 플래그 |
| pdf_target / press_pdf_target / tiff_target | json nullable | LOCAL/FTP 경로 템플릿 (`%YYYY`, `%MM` 플레이스홀더) |
| created_at / updated_at | timestamp | |
```

---

### WU-2: `packages/cts/dto` — `OutputInfo` Zod 스키마·응답 타입 확장 및 단위 테스트

#### 2.1 `packages/cts/dto/src/output-info/output-info.schema.ts` 수정

`createOutputInfoSchema`와 `updateOutputInfoSchema`에 `enableCropMarks`, `enableBleedMarks`를 추가한다.

```ts
export const createOutputInfoSchema = z.object({
  name: z.string().min(1).max(128),
  enablePdf: z.boolean().default(false),
  enablePressPdf: z.boolean().default(false),
  enableTiff: z.boolean().default(false),
  enableCropMarks: z.boolean().default(false),
  enableBleedMarks: z.boolean().default(false),
  pdfTarget: outputTargetSchema.nullable().optional(),
  pressPdfTarget: outputTargetSchema.nullable().optional(),
  tiffTarget: outputTargetSchema.nullable().optional(),
});

export const updateOutputInfoSchema = z.object({
  name: z.string().min(1).max(128).optional(),
  enablePdf: z.boolean().optional(),
  enablePressPdf: z.boolean().optional(),
  enableTiff: z.boolean().optional(),
  enableCropMarks: z.boolean().optional(),
  enableBleedMarks: z.boolean().optional(),
  pdfTarget: outputTargetSchema.nullable().optional(),
  pressPdfTarget: outputTargetSchema.nullable().optional(),
  tiffTarget: outputTargetSchema.nullable().optional(),
});
```

#### 2.2 `packages/cts/dto/src/output-info/output-info.response.ts` 수정

`OutputInfoResponse` 타입에 `enableCropMarks: boolean;`과 `enableBleedMarks: boolean;`을 추가한다.

```ts
export type OutputInfoResponse = {
  uid: string;
  companyUid: string;
  name: string;
  enablePdf: boolean;
  enablePressPdf: boolean;
  enableTiff: boolean;
  enableCropMarks: boolean;
  enableBleedMarks: boolean;
  pdfTarget: OutputTarget | null;
  pressPdfTarget: OutputTarget | null;
  tiffTarget: OutputTarget | null;
  createdAt: string; // ISO 8601
  updatedAt: string; // ISO 8601
};
```

#### 2.3 신규 단위 테스트: `packages/cts/dto/src/output-info/output-info.schema.test.ts`

- `createOutputInfoSchema.parse({ name: '기본 출력' })` 호출 시 `enableCropMarks === false`, `enableBleedMarks === false` 기본값 적용 검증.
- `enableCropMarks: true, enableBleedMarks: false` 및 `enableCropMarks: false, enableBleedMarks: true` 개별 설정 파싱 검증.
- `updateOutputInfoSchema.parse({ enableCropMarks: true })` 부분 업데이트 시 `enableBleedMarks`가 `undefined`로 유지되는지 검증.

---

### WU-3: `apps/cts/api` — `OutputInfoService` CRUD 매핑 및 서비스 단위 테스트

#### 3.1 `apps/cts/api/src/modules/admin/output-info/output-info.service.ts` 수정

1. `OutputInfoWithCompany` 타입(L38-L51)에 `enableCropMarks: boolean;`, `enableBleedMarks: boolean;`을 추가한다.
2. `create` 메서드(L107-L127)의 `prisma.outputInfo.create({ data: { ... } })`에:
   ```ts
   enableCropMarks: dto.enableCropMarks,
   enableBleedMarks: dto.enableBleedMarks,
   ```
   을 추가한다.
3. `update` 메서드(L129-L150)의 `data: Prisma.OutputInfoUpdateInput` 조립부에:
   ```ts
   if (dto.enableCropMarks !== undefined) data.enableCropMarks = dto.enableCropMarks;
   if (dto.enableBleedMarks !== undefined) data.enableBleedMarks = dto.enableBleedMarks;
   ```
   을 추가한다.

#### 3.2 신규 단위 테스트: `apps/cts/api/src/modules/admin/output-info/output-info.service.test.ts`

- `create()` 호출 시 `prisma.outputInfo.create`에 `enableCropMarks`, `enableBleedMarks`가 정확히 전달되고 응답에 포함되는지 검증.
- `update()` 호출 시 `enableCropMarks`만 변경하면 `data.enableCropMarks`만 세팅되고 `enableBleedMarks`는 덮어쓰지 않는지 검증.
- `getAll()` / `getByUid()`가 `enableCropMarks`, `enableBleedMarks`를 보존하여 반환하는지 검증.

---

### WU-4: `apps/cts/layout` — 전송 관리 다이얼로그·테이블 컬럼·강판 출력 대상 선택 UI

#### 4.1 `apps/cts/layout/src/components/output-info/output-info-dialog.tsx` 수정

1. `outputInfoFormSchema` (L46-L54) 확장:
   ```ts
   const outputInfoFormSchema = z.object({
     name: z.string().min(1).max(128),
     enablePdf: z.boolean(),
     enablePressPdf: z.boolean(),
     enableTiff: z.boolean(),
     enableCropMarks: z.boolean(),
     enableBleedMarks: z.boolean(),
     pdfTarget: outputTargetSchema.optional().nullable(),
     pressPdfTarget: outputTargetSchema.optional().nullable(),
     tiffTarget: outputTargetSchema.optional().nullable(),
   });
   ```
2. `form` 초기 상태(L214-L222), 편집 로드 시 `setForm`(L236-L244), 신규 리셋 시 `setForm`(L253)에 모두 `enableCropMarks: false`(또는 `fresh.enableCropMarks`), `enableBleedMarks: false`(또는 `fresh.enableBleedMarks`)를 반영한다.
3. 다이얼로그 폼 JSX 내 출력 포맷 체크박스 영역(L344-L383) 아래에 **인쇄 마크 옵션** 섹션을 추가한다:
   ```tsx
   <div className="grid gap-2">
     <Label className="text-xs text-muted-foreground">인쇄 마크 옵션</Label>
     <div className="flex items-center gap-6">
       <div className="flex items-center gap-2">
         <Checkbox
           id="enableCropMarks"
           checked={form.enableCropMarks}
           onCheckedChange={(checked) =>
             setForm((prev) => ({ ...prev, enableCropMarks: checked === true }))
           }
         />
         <Label htmlFor="enableCropMarks">재단선 (Crop Marks)</Label>
       </div>
       <div className="flex items-center gap-2">
         <Checkbox
           id="enableBleedMarks"
           checked={form.enableBleedMarks}
           onCheckedChange={(checked) =>
             setForm((prev) => ({ ...prev, enableBleedMarks: checked === true }))
           }
         />
         <Label htmlFor="enableBleedMarks">도련선 (Bleed Marks)</Label>
       </div>
     </div>
   </div>
   ```

#### 4.2 `apps/cts/layout/src/components/output-info/columns.tsx` 수정

전송 관리 목록 테이블에 활성화된 인쇄 마크를 한눈에 확인할 수 있도록 `printMarks` 컬럼을 추가한다:

```tsx
const renderPrintMarks = (row: OutputInfoResponse): string => {
  const marks: string[] = [];
  if (row.enableCropMarks) marks.push('재단선');
  if (row.enableBleedMarks) marks.push('도련선');
  return marks.length > 0 ? marks.join(', ') : '—';
};
```
`columns` 배열의 `tiff` 컬럼 뒤에 추가:
```tsx
  {
    id: 'printMarks',
    header: ({ column }) => (
      <DataTableColumnHeader column={column} title="인쇄 마크" />
    ),
    accessorFn: (row) => renderPrintMarks(row),
  },
```

#### 4.3 `apps/cts/layout/src/components/sender/output-select-dialog.tsx` 수정

강판/전송 시 출력 대상을 선택하는 `OutputSelectDialog`에서 어떤 출력 대상에 재단선/도련선이 켜져 있는지 즉시 식별할 수 있도록 `formatTypes`(L41-L47) 또는 보조 배지를 확장한다:

```tsx
const MARK_LABELS = {
  enableCropMarks: '재단선',
  enableBleedMarks: '도련선',
} as const;

const formatTypes = (info: OutputInfoResponse): string => {
  const types: string[] = [];
  if (info.enablePdf) types.push(FORMAT_LABELS.enablePdf);
  if (info.enablePressPdf) types.push(FORMAT_LABELS.enablePressPdf);
  if (info.enableTiff) types.push(FORMAT_LABELS.enableTiff);
  const marks: string[] = [];
  if (info.enableCropMarks) marks.push(MARK_LABELS.enableCropMarks);
  if (info.enableBleedMarks) marks.push(MARK_LABELS.enableBleedMarks);
  const typeText = types.length > 0 ? types.join(', ') : '—';
  return marks.length > 0 ? `${typeText} (${marks.join('·')})` : typeText;
};
```

---

### WU-5: `apps/pdf-gen` (`print-control` & `press`) — DB 옵션 조회 및 파이프라인 전달

#### 5.1 `apps/pdf-gen/src/lib/print-control.ts` 수정

1. `PrintControlOutput` 타입(L45-L52) 확장:
   ```ts
   export type PrintControlOutput = {
     enablePdf: boolean;
     enablePressPdf: boolean;
     enableTiff: boolean;
     enableCropMarks: boolean;
     enableBleedMarks: boolean;
     pdfTarget: unknown;
     pressPdfTarget: unknown;
     tiffTarget: unknown;
   };
   ```
2. `fetchPrintControl`의 `prisma.printControl.findFirst` `output.select` (L120-L129) 및 결과 매핑(L144-L151)에 `enableCropMarks`, `enableBleedMarks`를 추가한다:
   ```ts
   output: {
     select: {
       enablePdf: true,
       enablePressPdf: true,
       enableTiff: true,
       enableCropMarks: true,
       enableBleedMarks: true,
       pdfTarget: true,
       pressPdfTarget: true,
       tiffTarget: true,
     },
   },
   ```
   ```ts
   output: row.output === null ? null : {
     enablePdf: row.output.enablePdf,
     enablePressPdf: row.output.enablePressPdf,
     enableTiff: row.output.enableTiff,
     enableCropMarks: row.output.enableCropMarks,
     enableBleedMarks: row.output.enableBleedMarks,
     pdfTarget: row.output.pdfTarget,
     pressPdfTarget: row.output.pressPdfTarget,
     tiffTarget: row.output.tiffTarget,
   },
   ```

#### 5.2 `apps/pdf-gen/src/press/press.ts` 수정

`generatePressPdf`(L12-L21)에서 `target.output`의 `enableCropMarks` 또는 `enableBleedMarks`가 켜져 있을 때 `generateDocumentPdf`에 `printMarks`를 전달한다 (`exactOptionalPropertyTypes` 준수):

```ts
export const generatePressPdf = async (target: PrintControlTarget): Promise<void> => {
  await updateStatus(target.uid, 'PRESS_PDF_GEN', target.version);

  const pageData = await readPrintControlFile(target);

  const cropMarks = target.output?.enableCropMarks === true;
  const bleedMarks = target.output?.enableBleedMarks === true;

  const { pdfPath } = await generateDocumentPdf({
    companyUid: target.companyUid,
    pageData,
    ...((cropMarks || bleedMarks) && {
      printMarks: {
        cropMarks,
        bleedMarks,
      },
    }),
  });
```
*(단위 테스트에서 `generatePressPdf`를 직접 호출해 검증할 수 있도록 `export const generatePressPdf`로 export 한다.)*

#### 5.3 테스트 업데이트 및 신규 추가

1. **`apps/pdf-gen/src/lib/print-control.test.ts`**:
   - `mockRow.output` 및 기대 결과(`select`, 반환 객체)에 `enableCropMarks: true`, `enableBleedMarks: false` 등을 반영하고, 두 플래그가 모두 정상 매핑되는지 검증하는 케이스를 추가한다.
2. **신규 테스트 `apps/pdf-gen/src/press/press.test.ts`**:
   - `target.output`이 `{ enableCropMarks: true, enableBleedMarks: false, ... }`일 때 `generateDocumentPdf`가 `printMarks: { cropMarks: true, bleedMarks: false }`와 함께 호출되는지 검증.
   - `target.output`이 `{ enableCropMarks: false, enableBleedMarks: true, ... }`일 때 `printMarks: { cropMarks: false, bleedMarks: true }`와 함께 호출되는지 검증.
   - `target.output`의 두 플래그가 모두 `false`이거나 `target.output === null`일 때 `generateDocumentPdf` 호출 인자에 `printMarks` 키가 생략되는지 검증.

---

### WU-6: `apps/pdf-gen` (`document-pdf`) — 산업 표준 PDF 박스 분리·BleedBox 클리핑·단면/펼침면 마크 렌더링

#### 6.1 타입 정의 및 Export (`render-pdf.ts`, `generate-document-pdf.ts`, `index.ts`)

1. `apps/pdf-gen/src/document-pdf/render-pdf.ts`:
   ```ts
   /**
    * 인쇄 마크(재단선·도련선) 렌더링 옵션.
    *
    * @property cropMarks  - TrimBox 기준 재단선(Crop/Trim Marks) 표시 여부 (기본 false).
    *                        spreads 모드에서는 내부 페이지 경계(접지/분할선) 상·하 마크를 포함한다.
    * @property bleedMarks - BleedBox 기준 도련선(Bleed Marks) 표시 여부 (기본 false).
    *                        유효 bleed > 0인 변에 대해서만 그려지며, bleed === 0인 변은 생략된다.
    */
   export type PrintMarksOptions = {
     cropMarks?: boolean;
     bleedMarks?: boolean;
   };
   ```
   `RenderPdfOptions`에 추가:
   ```ts
   export type RenderPdfOptions = {
     pages: AsyncIterable<PagePostData | ExtractedSpreadRecord>;
     fonts: FontEntry[];
     realImages: Map<string, RealImageInfo>;
     outputDir: string;
     chunkPages?: number;
     /** 인쇄 재단선·도련선 옵션 (생략 또는 모두 false이면 기존 출력과 byte-identical) */
     printMarks?: PrintMarksOptions;
   };
   ```
2. `apps/pdf-gen/src/document-pdf/generate-document-pdf.ts`:
   `DocumentPdfInput`에 `printMarks?: PrintMarksOptions;`를 추가하고, `renderPdf` 호출 시 조건부 스프레드로 전달한다:
   ```ts
   export type DocumentPdfInput = {
     companyUid: string;
     pageData: DocumentData;
     fonts?: FontEntry[];
     colorSet?: ColorSet;
     printMarks?: PrintMarksOptions;
   };
   ```
   ```ts
   const result = await renderPdf({
     pages,
     fonts,
     realImages,
     outputDir,
     ...(renderChunkPages !== undefined && { chunkPages: renderChunkPages }),
     ...(input.printMarks !== undefined && { printMarks: input.printMarks }),
   });
   ```
3. `apps/pdf-gen/src/document-pdf/index.ts`:
   `PrintMarksOptions`와 마크 상수(`PRINT_MARK_LINE_WIDTH_PT`, `PRINT_MARK_OFFSET_PT`, `PRINT_MARK_LENGTH_PT`, `PRINT_MARK_OUTER_PADDING_PT`, `PRINT_MARK_MARGIN_PT`, `PRINT_MARK_MARGIN_MM`)를 re-export 한다.

#### 6.2 `render-pdf.ts` — `drawSpreadContent` 오프셋 파라미터화

기존 `drawSpreadContent`(L494-L528)는 `const ox = spread.bleedMm.left; const oy = spread.bleedMm.top;`로 고정되어 있었다. 이를 `options.oxMm` / `options.oyMm`을 우선 사용하도록 수정한다:

```ts
const drawSpreadContent = async (
  options: DrawPageContentOptions & { spread: ExtractedSpreadRecord },
): Promise<void> => {
  const { pdfDoc, page, fontCache, realImages, spread } = options;
  const ox = options.oxMm ?? spread.bleedMm.left;
  const oy = options.oyMm ?? spread.bleedMm.top;
```

#### 6.3 `render-pdf.ts` — `drawPrintMarks` 구현

`pdf-lib`에서 `stroke` 연산자를 추가로 import 하고(L6-L26), §4.5의 수학 명세를 그대로 구현하는 순수 벡터 드로잉 함수를 작성한다:

```ts
type DrawPrintMarksParams = {
  page: PDFPage;
  widthMm: number;
  heightMm: number;
  bleedMm: { left: number; top: number; right: number; bottom: number };
  markMarginPt: number;
  cropMarks: boolean;
  bleedMarks: boolean;
  /** spreads 모드에서 행 내부 슬롯 경계 X 좌표 목록 (행 TrimBox 좌측 기준 mm, 첫 슬롯 0 제외) */
  internalSeamXMmList?: number[];
};

const drawPrintMarks = (params: DrawPrintMarksParams): void => {
  const {
    page,
    widthMm,
    heightMm,
    bleedMm,
    markMarginPt,
    cropMarks,
    bleedMarks,
    internalSeamXMmList,
  } = params;

  const trimW = widthMm * MM_TO_PT;
  const trimH = heightMm * MM_TO_PT;
  const bleedLeftPt = bleedMm.left * MM_TO_PT;
  const bleedRightPt = bleedMm.right * MM_TO_PT;
  const bleedTopPt = bleedMm.top * MM_TO_PT;
  const bleedBottomPt = bleedMm.bottom * MM_TO_PT;

  const bleedBoxW = trimW + bleedLeftPt + bleedRightPt;
  const bleedBoxH = trimH + bleedTopPt + bleedBottomPt;

  const bleedLeftX = markMarginPt;
  const bleedBottomY = markMarginPt;
  const bleedRightX = markMarginPt + bleedBoxW;
  const bleedTopY = markMarginPt + bleedBoxH;

  const trimLeftX = markMarginPt + bleedLeftPt;
  const trimBottomY = markMarginPt + bleedBottomPt;
  const trimRightX = trimLeftX + trimW;
  const trimTopY = trimBottomY + trimH;

  const leftMarkInnerX = bleedLeftX - PRINT_MARK_OFFSET_PT;
  const leftMarkOuterX = leftMarkInnerX - PRINT_MARK_LENGTH_PT;
  const rightMarkInnerX = bleedRightX + PRINT_MARK_OFFSET_PT;
  const rightMarkOuterX = rightMarkInnerX + PRINT_MARK_LENGTH_PT;

  const bottomMarkInnerY = bleedBottomY - PRINT_MARK_OFFSET_PT;
  const bottomMarkOuterY = bottomMarkInnerY - PRINT_MARK_LENGTH_PT;
  const topMarkInnerY = bleedTopY + PRINT_MARK_OFFSET_PT;
  const topMarkOuterY = topMarkInnerY + PRINT_MARK_LENGTH_PT;

  const segments: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];

  if (cropMarks) {
    // 4개 외곽 꼭짓점 수평 재단선 (y = trimBottomY, trimTopY)
    segments.push(
      { x1: leftMarkOuterX, y1: trimBottomY, x2: leftMarkInnerX, y2: trimBottomY },
      { x1: rightMarkInnerX, y1: trimBottomY, x2: rightMarkOuterX, y2: trimBottomY },
      { x1: leftMarkOuterX, y1: trimTopY, x2: leftMarkInnerX, y2: trimTopY },
      { x1: rightMarkInnerX, y1: trimTopY, x2: rightMarkOuterX, y2: trimTopY },
    );
    // 4개 외곽 꼭짓점 수직 재단선 (x = trimLeftX, trimRightX)
    segments.push(
      { x1: trimLeftX, y1: bottomMarkOuterY, x2: trimLeftX, y2: bottomMarkInnerY },
      { x1: trimRightX, y1: bottomMarkOuterY, x2: trimRightX, y2: bottomMarkInnerY },
      { x1: trimLeftX, y1: topMarkInnerY, x2: trimLeftX, y2: topMarkOuterY },
      { x1: trimRightX, y1: topMarkInnerY, x2: trimRightX, y2: topMarkOuterY },
    );
    // spreads 모드: 내부 페이지 경계(접지/재단선) 상·하 수직 마크
    if (internalSeamXMmList !== undefined) {
      for (const originXMm of internalSeamXMmList) {
        const seamX = trimLeftX + originXMm * MM_TO_PT;
        if (seamX > trimLeftX + 1e-6 && seamX < trimRightX - 1e-6) {
          segments.push(
            { x1: seamX, y1: bottomMarkOuterY, x2: seamX, y2: bottomMarkInnerY },
            { x1: seamX, y1: topMarkInnerY, x2: seamX, y2: topMarkOuterY },
          );
        }
      }
    }
  }

  if (bleedMarks) {
    if (bleedMm.bottom > 0) {
      segments.push(
        { x1: leftMarkOuterX, y1: bleedBottomY, x2: leftMarkInnerX, y2: bleedBottomY },
        { x1: rightMarkInnerX, y1: bleedBottomY, x2: rightMarkOuterX, y2: bleedBottomY },
      );
    }
    if (bleedMm.top > 0) {
      segments.push(
        { x1: leftMarkOuterX, y1: bleedTopY, x2: leftMarkInnerX, y2: bleedTopY },
        { x1: rightMarkInnerX, y1: bleedTopY, x2: rightMarkOuterX, y2: bleedTopY },
      );
    }
    if (bleedMm.left > 0) {
      segments.push(
        { x1: bleedLeftX, y1: bottomMarkOuterY, x2: bleedLeftX, y2: bottomMarkInnerY },
        { x1: bleedLeftX, y1: topMarkInnerY, x2: bleedLeftX, y2: topMarkOuterY },
      );
    }
    if (bleedMm.right > 0) {
      segments.push(
        { x1: bleedRightX, y1: bottomMarkOuterY, x2: bleedRightX, y2: bottomMarkInnerY },
        { x1: bleedRightX, y1: topMarkInnerY, x2: bleedRightX, y2: topMarkOuterY },
      );
    }
  }

  if (segments.length === 0) return;

  const pathOps = segments.flatMap((seg) => [
    moveTo(seg.x1, seg.y1),
    lineTo(seg.x2, seg.y2),
  ]);

  page.pushOperators(
    pushGraphicsState(),
    setLineWidth(PRINT_MARK_LINE_WIDTH_PT),
    setStrokingCmykColor(1, 1, 1, 1),
    ...pathOps,
    stroke(),
    popGraphicsState(),
  );
};
```

#### 6.4 `render-pdf.ts` — 페이지 루프(`for await (const pageData of pages)`) 통합

`render-pdf.ts` L590-L615를 아래와 같이 교체한다:

```ts
    const bleed = pageData.bleedMm;
    const hasBleed = bleed.left > 0 || bleed.top > 0 || bleed.right > 0 || bleed.bottom > 0;
    const wantCropMarks = options.printMarks?.cropMarks === true;
    const wantBleedMarks = options.printMarks?.bleedMarks === true && hasBleed;
    const hasPrintMarks = wantCropMarks || wantBleedMarks;

    const markMarginPt = hasPrintMarks ? PRINT_MARK_MARGIN_PT : 0;
    const markMarginMm = hasPrintMarks ? PRINT_MARK_MARGIN_MM : 0;

    const bleedBoxW = (pageData.widthMm + bleed.left + bleed.right) * MM_TO_PT;
    const bleedBoxH = (pageData.heightMm + bleed.top + bleed.bottom) * MM_TO_PT;
    const mediaBoxW = bleedBoxW + 2 * markMarginPt;
    const mediaBoxH = bleedBoxH + 2 * markMarginPt;

    const page = pdfDoc.addPage([mediaBoxW, mediaBoxH]);
    if (hasBleed || hasPrintMarks) {
      // PDF 박스 모델 (§1.1):
      // - 마크 비활성 시: MediaBox = BleedBox = trim + bleed, TrimBox = trim.
      // - 마크 활성 시: MediaBox = BleedBox + 사방 24pt 마크 여백, BleedBox = (24pt, 24pt, bleedBoxW, bleedBoxH),
      //   TrimBox = (24pt + bleed.left, 24pt + bleed.bottom, trimW, trimH).
      // - bleed 0이고 마크도 비활성이면 메타를 추가하지 않아 byte-identical을 유지한다 (T8).
      page.setTrimBox(
        markMarginPt + bleed.left * MM_TO_PT,
        markMarginPt + bleed.bottom * MM_TO_PT,
        pageData.widthMm * MM_TO_PT,
        pageData.heightMm * MM_TO_PT,
      );
      page.setBleedBox(markMarginPt, markMarginPt, bleedBoxW, bleedBoxH);
    }

    if (hasPrintMarks) {
      // 마크 여백(Slug 영역)으로 콘텐츠나 도련 객체가 삐져나오지 않도록 BleedBox로 클리핑한다.
      page.pushOperators(
        pushGraphicsState(),
        moveTo(markMarginPt, markMarginPt),
        lineTo(markMarginPt + bleedBoxW, markMarginPt),
        lineTo(markMarginPt + bleedBoxW, markMarginPt + bleedBoxH),
        lineTo(markMarginPt, markMarginPt + bleedBoxH),
        closePath(),
        clip(),
        endPath(),
      );
    }

    const hasContentOffset = hasBleed || hasPrintMarks;
    const oxMm = markMarginMm + bleed.left;
    const oyMm = markMarginMm + bleed.top;

    if ('kind' in pageData) {
      // spreads: 행 1개 = PDF 페이지 1개 — 내부 경계 무클립(연속), 바깥에만 bleed.
      await drawSpreadContent({
        pdfDoc,
        page,
        postData: [],
        fontCache,
        realImages,
        spread: pageData,
        ...(hasContentOffset ? { oxMm, oyMm } : {}),
      });
    } else {
      await drawPageContent({
        pdfDoc,
        page,
        postData: pageData.postData,
        fontCache,
        realImages,
        ...(hasContentOffset ? { oxMm, oyMm } : {}),
        ...(pageData.crossPageSnippets !== undefined ? { snippets: pageData.crossPageSnippets } : {}),
      });
    }

    if (hasPrintMarks) {
      page.pushOperators(popGraphicsState());
      const internalSeamXMmList = 'kind' in pageData
        ? pageData.pages.slice(1).map((p) => p.originXMm)
        : undefined;
      drawPrintMarks({
        page,
        widthMm: pageData.widthMm,
        heightMm: pageData.heightMm,
        bleedMm: bleed,
        markMarginPt,
        cropMarks: wantCropMarks,
        bleedMarks: wantBleedMarks,
        ...(internalSeamXMmList !== undefined && { internalSeamXMmList }),
      });
    }
```

---

## 6. 검증 계획 및 테스트 명세 (Verification Contract)

구현 완료 선언 전, 아래 테스트 파일들이 모두 존재하고 통과해야 하며 모든 관련 패키지의 `tsc --noEmit`이 0 에러여야 한다.

### 6.1 신규 필수 테스트: `apps/pdf-gen/src/document-pdf/print-marks.test.ts`

단순히 "에러가 안 난다"가 아니라, 디코드된 PDF 콘텐츠 스트림(`inflateSync`)에서 **박스 좌표(`getMediaBox`, `getBleedBox`, `getTrimBox`)와 실제 벡터 선분(`m`, `l`, `S`), 색상(`1 1 1 1 K`), 선 두께(`0.25 w`), 클리핑(`W n`), 평행이동(`cm`)의 수치**를 정밀 검증하는 다음 8개 테스트 케이스(PM-1 ~ PM-8)를 반드시 구현해야 한다.

| ID | 테스트 시나리오 | 필수 검증 항목 (Numeric & Operator Assertions) |
| :--- | :--- | :--- |
| **PM-1** | **비활성화 Byte-Identity (`printMarks` 생략 vs `{ cropMarks: false, bleedMarks: false }`)** | `bleed=0` 및 `bleed=3mm` 문서 각각에 대해 `printMarks` 미지정 PDF와 `{ cropMarks: false, bleedMarks: false }` PDF의 페이지 콘텐츠 스트림 및 박스 메타데이터가 100% 동일한지 검증 (`1 1 1 1 K` 및 `0.25 w` 부재 확인). |
| **PM-2** | **`pages` 모드 + `bleed=0` + `cropMarks: true, bleedMarks: false`** | 257×370mm 페이지에서:<br>- `MediaBox`: `width = 257 * MM_TO_PT + 48`, `height = 370 * MM_TO_PT + 48`<br>- `BleedBox`: `x = 24, y = 24, width = 257 * MM_TO_PT, height = 370 * MM_TO_PT`<br>- `TrimBox`: `x = 24, y = 24, width = 257 * MM_TO_PT, height = 370 * MM_TO_PT`<br>- 콘텐츠 스트림에 `0.25 w`, `1 1 1 1 K`, 정확히 **8개**의 마크 선분(수평 4개: `x ∈ [3, 18]` 및 `[24+trimW+6, 24+trimW+21]`, 수직 4개: `y ∈ [3, 18]` 및 `[24+trimH+6, 24+trimH+21]`) 존재 확인. |
| **PM-3** | **`pages` 모드 + 비대칭 `bleed` (`left:3, top:3, right:4, bottom:5`) + `cropMarks: true, bleedMarks: false`** | - `MediaBox`: `width = (257+7)*MM_TO_PT + 48`, `height = (370+8)*MM_TO_PT + 48`<br>- `BleedBox`: `x = 24, y = 24, width = 264*MM_TO_PT, height = 378*MM_TO_PT`<br>- `TrimBox`: `x = 24 + 3*MM_TO_PT, y = 24 + 5*MM_TO_PT, width = 257*MM_TO_PT, height = 370*MM_TO_PT`<br>- 콘텐츠 평행이동 행렬 `cm`이 `(24 + 3*MM_TO_PT, -(24 + 3*MM_TO_PT))`인지 검증.<br>- 재단선 8개 선분이 `TrimBox` 모서리(`trimLeftX`, `trimRightX`, `trimBottomY`, `trimTopY`)에 정렬되면서 시작점은 `BleedBox` 바깥 `6pt` 지점인지 검증. |
| **PM-4** | **`pages` 모드 + `bleed=3mm` + `cropMarks: false, bleedMarks: true` (도련선 단독)** | - `MediaBox`, `BleedBox`, `TrimBox`가 PM-3 규칙과 동일하게 설정됨.<br>- 재단선(`trimLeftX` 등)은 그려지지 않고, `BleedBox` 4모서리(`x = 24`, `x = 24 + bleedBoxW`, `y = 24`, `y = 24 + bleedBoxH`)에 정렬된 **8개**의 도련선 선분만 존재하는지 검증. |
| **PM-5** | **`pages` 모드 + `bleed=3mm` + `cropMarks: true, bleedMarks: true` (재단선 + 도련선 동시)** | - 재단선 8개 + 도련선 8개 = 총 **16개**의 마크 선분이 그려지고, 재단선과 도련선이 `3mm * MM_TO_PT` 간격으로 평행 분리되어 서로 교차하거나 겹치지 않는지 검증. |
| **PM-6** | **겹침 방지 및 `bleed=0` 변 도련선 생략 검증** | - **케이스 A (`bleed=0` 전체 + `cropMarks: false, bleedMarks: true`)**: 표시할 도련이 없으므로 `hasPrintMarks === false`가 되어 `MediaBox = [0, 0, trimW, trimH]`로 유지되고 마크가 0개인지 검증.<br>- **케이스 B (`bleed=0` 전체 + `cropMarks: true, bleedMarks: true`)**: 재단선 **8개**만 그려지고 중복 도련선이 그려지지 않는지(총 선분 8개) 검증.<br>- **케이스 C (부분 도련 `bleedLeft: 3, bleedTop: 0, bleedRight: 0, bleedBottom: 0` + `cropMarks: true, bleedMarks: true`)**: 재단선 8개 + 좌측 수직 도련선 2개 = 정확히 **10개** 선분만 그려지는지 검증. |
| **PM-7** | **`spreads` 모드 (2면 펼침 `190×260mm × 2 = 380×260mm`, 바깥 `bleed=3mm`) + `cropMarks: true, bleedMarks: true`** | - 행 `TrimBox`: `width = 380*MM_TO_PT, height = 260*MM_TO_PT`, `x = 24 + 3*MM_TO_PT, y = 24 + 3*MM_TO_PT`<br>- 행 `BleedBox`: `x = 24, y = 24, width = 386*MM_TO_PT, height = 266*MM_TO_PT`<br>- 행 `MediaBox`: `width = 386*MM_TO_PT + 48, height = 266*MM_TO_PT + 48`<br>- 외곽 재단선 8개 + 내부 페이지 경계(`originXMm = 190mm` → `seamX = 24 + (3 + 190)*MM_TO_PT`) 상·하 수직 마크 **2개** + 외곽 도련선 8개 = 총 **18개** 마크 선분 좌표 정밀 검증. |
| **PM-8** | **`BleedBox` 콘텐츠 클리핑 검증** | `hasPrintMarks === true`일 때 콘텐츠 스트림에서 콘텐츠 드로잉 블록 앞에 `24 24 m ... W n` (`BleedBox` 클립)이 걸리고, `Q` 이후에 `1 1 1 1 K` 마크 드로잉 블록이 위치하는지 순서 검증. |

### 6.2 전체 검증 실행 명령어

구현 완료 후 다음 명령을 순서대로 실행하여 모두 통과해야 한다:

```bash
# 1. Prisma 클라이언트 생성 및 DB 패키지 타입체크
pnpm --filter @publix/cts-db db:generate
pnpm --filter @publix/cts-db tsc --noEmit

# 2. DTO 패키지 타입체크 및 단위 테스트
pnpm --filter @publix/cts-dto tsc --noEmit
pnpm --filter @publix/cts-dto vitest run src/output-info/output-info.schema.test.ts

# 3. API 패키지 타입체크 및 단위 테스트
pnpm --filter @publix/cts-api tsc --noEmit
pnpm --filter @publix/cts-api vitest run src/modules/admin/output-info/output-info.service.test.ts

# 4. Layout UI 앱 타입체크
pnpm --filter @publix/cts-layout tsc --noEmit

# 5. pdf-gen 타입체크 및 단위/통합 테스트 전체 실행
pnpm --filter @publix/pdf-gen tsc --noEmit
pnpm --filter @publix/pdf-gen vitest run src/lib/print-control.test.ts
pnpm --filter @publix/pdf-gen vitest run src/press/press.test.ts
pnpm --filter @publix/pdf-gen vitest run src/document-pdf/print-marks.test.ts
pnpm --filter @publix/pdf-gen vitest run src/document-pdf/bleed-and-spread.test.ts
pnpm --filter @publix/pdf-gen vitest run src/document-pdf/render-pdf.test.ts
pnpm --filter @publix/pdf-gen vitest run src/document-pdf/cross-page-span-print.test.ts
```

---

## 7. 금지 사항 (DO NOT)

1. **`MediaBox` 확장 없이 기존 페이지 내부에 마크를 그리는 근사 구현 금지**: `MediaBox`를 확장하지 않고 페이지 모서리 안쪽에 선을 그리면 실제 인쇄물이나 도련 영역 위에 재단선이 찍힌다. 반드시 `MediaBox`를 `BleedBox` 바깥으로 사방 `24 pt` 확장하고, `BleedBox` 바깥 `6 pt ~ 21 pt` 구간에만 마크를 그려야 한다.
2. **단색 K100(`0 0 0 1 K`) 또는 RGB 검정 사용 금지**: 인쇄 마크는 4도 분판(C, M, Y, K) 모든 판에 찍혀야 하므로 반드시 `setStrokingCmykColor(1, 1, 1, 1)` (`1 1 1 1 K`)을 사용해야 한다.
3. **`BleedBox` 콘텐츠 클리핑 생략 금지**: `hasPrintMarks === true`일 때 콘텐츠를 `BleedBox`로 클리핑하지 않으면, 도련 밖으로 크게 그린 배경 프레임이나 걸침 프레임이 마크 여백(Slug 영역)까지 침범해 재단선을 가린다.
4. **`bleed === 0`인 변에 도련선을 중복 그리는 행위 금지**: `bleed.{side} === 0`인 변은 `BleedBox` 경계와 `TrimBox` 경계가 동일하므로 도련선을 생략해야 한다.
5. **`spreads` 모드에서 `drawSpreadContent`의 `oxMm`/`oyMm` 누락 또는 내부 페이지 경계(`originXMm`) 마크 누락 금지**: 펼침면에서도 마크 여백 오프셋과 슬롯 간 접지/분할선 마크가 정확히 동작해야 한다.
6. **`packages/layout-element` 수정 금지**: 본 기능은 `OutputInfo` 및 `apps/pdf-gen` 렌더링 파이프라인에서 완결되며, 승인 보호 대상인 `packages/layout-element`를 수정할 필요가 전혀 없다.
7. **사용자 승인 없는 DB push/migrate 및 git commit 금지**: `prisma db push`, `prisma migrate dev`, `git commit`은 사용자 명시적 지시 전까지 실행하지 않는다(`prisma generate`만 자율 실행).
