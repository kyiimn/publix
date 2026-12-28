# 2026122805 — 별색(Spot Color) 지원 Phase 4: DTP DB · DTO · API · 관리자 UI · 업체 단위 ACB 컬러북

> **상태 (2026-12-28):** 계획. 구현 전. 상위 계약서: [2026122801_SPOT_COLOR_00_MASTER_ARCHITECTURE_PLAN.md](https://www.google.com/search?q=.%2F2026122801_SPOT_COLOR_00_MASTER_ARCHITECTURE_PLAN.md). **승인 필수:** `packages/dtp/db/prisma/schema.prisma` 변경 및 마이그레이션 실행은 사용자 승인 ② 확보 후 진행한다. **선행 조건:** Phase 1(`@publix/core` 스와치 타입·DAG 검증, `@publix/imaging` ACB v1 파서·시리얼라이저), Phase 3 WU-SC03-07(`image-meta-extended.ts` 별색 채널 검사 — WU-SC04-05 연동). **대상 패키지:** `@publix/dtp-db`, `@publix/dtp-dto`, `@publix/dtp-storage`, `apps/dtp/api`, `apps/dtp/layout`. **CTS 격리:** `packages/cts/db`, `packages/cts/dto`, `apps/cts/api`, `apps/cts/layout`은 일절 수정하지 않는다. **작업 기간 및 리소스 무제한 원칙 (필독):** **작업 기간과 리소스는 얼마든지 제공 가능하다.** `companyUid` 회사 격리 누락, 대용량 컬러북(수천 색) 페이지네이션/가상화 생략, `.acb` Export 왕복 불일치, `TitleColorOverride`의 별색 필드 누락을 **절대 금지**한다. **원칙:** 중복구현금지 · 근사구현금지 · 덮어쓰기식 구현금지 · 작업량 최소화 금지 · 정직한 구현 · 근본적 구현 · 단일소스.

---

## 1. 배경 — 현재 상태 및 재사용 심볼

- `packages/dtp/db/prisma/schema.prisma`:
  - `Color` (`dtp_color`, 487–506줄): `c`, `m`, `y`, `k` 정수 컬럼만 존재 (`@@unique([companyUid, name])`).
  - `TitleColorItem` (`dtp_title_color_item`, 598–613줄): `operation` (`OVERRIDE` | `EXTEND` | `HIDE`), `c/m/y/k` nullable.
  - `OutputPreset` (`dtp_output_preset`, 520–544줄): `spotColorPolicy` 컬럼은 이미 존재하나 `inkManagerConfig`, `useRegistrationMarks`는 없음.
- `packages/dtp/db/src/lib/resolve-effective-resources.ts`: `EffectiveColor`, `applyColorOverride`, `resolveEffectiveResources`.
- `packages/dtp/dto/src/resource/resource.schema.ts`: `createColorSchema`, `updateColorSchema`, `createOutputPresetSchema`, `updateOutputPresetSchema`.
- `apps/dtp/api/src/modules/admin/resource/color/`: `color.route.ts`, `color.controller.ts`, `color.service.ts` (`formatColor`).
- `apps/dtp/layout/src/components/color/color-dialog.tsx`, `apps/dtp/layout/src/routes/admin/color/index.tsx`, `apps/dtp/layout/src/components/title/color-override-dialog.tsx`.

---

## 2. 목표 및 완료 조건 (게이트 G4)

1. 업체(`companyUid`) 단위로 `.acb` v1 컬러북을 **Import(업로드·파싱·원본 보관·DB 저장)**, **검색/페이지네이션 조회**, \*\*Export(`.acb` v1 바이너리 다운로드)\*\*할 수 있다.
2. 회사 기본 스와치(`dtp_color`)와 타이틀 색상 오버라이드(`dtp_title_color_item`)가 Process/Spot, CMYK/Lab, `spotName`, `inkType`, `solidity`, Tint, Mixed Ink, `colorBookRef`를 **손실 없이 저장·합성**한다.
3. `dtp_output_preset`에 `inkManagerConfig`와 `useRegistrationMarks`가 저장되고 `apps/dtp/pdf-gen`까지 종단 간 전달된다.
4. DTP 이미지/아트워크 업로드·배치 시 내장 별색 메타데이터(`placedSpotInks`, `isDuotone`, `isGrayscaleOrBitmap`)가 추출·반환되어 `layout-editor` 스와치 및 잉크 관리자와 자동 연동된다.
5. 모든 API가 `companyUid` 회사 격리를 강제하며, 관리자 UI(`/admin/color`, `/admin/color-book`, `TitleColorOverrideDialog`, `OutputPresetDialog`)가 `DESIGNS.md` 및 `RULES.md#ui` 규격으로 동작한다.

---

## 3. 세분화된 작업 단위 (Work Units)

### WU-SC04-01: Prisma 스키마 확장 및 `resolveEffectiveResources` 개편 (`@publix/dtp-db`)

- **수정 파일**:
  - `packages/dtp/db/prisma/schema.prisma`
  - `packages/dtp/db/src/lib/resolve-effective-resources.ts`
  - `packages/dtp/db/src/lib/resolve-effective-resources.test.ts`
- **신규 파일**:
  - `packages/dtp/db/prisma/migrations/<timestamp>_spot_color_and_color_book/migration.sql`
- **정확한 스키마 변경**:
  1. 열거형 4종:
     - `enum ColorKind { BASE TINT MIXED_INK }`
     - `enum ColorType { PROCESS SPOT }`
     - `enum ColorModel { CMYK LAB }`
     - `enum InkType { NORMAL OPAQUE OPAQUE_IGNORE TRANSPARENT }`
  2. `Color` (`dtp_color`) 추가 컬럼(기존 레코드 자동 호환 기본값):
     - `kind ColorKind @default(BASE)`
     - `colorType ColorType @default(PROCESS) @map("color_type")`
     - `colorModel ColorModel @default(CMYK) @map("color_model")`
     - `spotName String? @map("spot_name") @db.VarChar(128)`
     - `labL Float? @map("lab_l")`, `labA Float? @map("lab_a")`, `labB Float? @map("lab_b")`
     - `inkType InkType @default(NORMAL) @map("ink_type")`
     - `solidity Float?`
     - `parentSwatchName String? @map("parent_swatch_name") @db.VarChar(128)`
     - `tint Float?`
     - `mixedComponents Json? @map("mixed_components")`
     - `colorBookUid String? @map("color_book_uid")` (`ColorBook` FK, `onDelete: SetNull`)
     - `colorBookName String? @map("color_book_name") @db.VarChar(256)`
     - `colorBookCode String? @map("color_book_code") @db.VarChar(64)`
  3. `TitleColorItem` (`dtp_title_color_item`) 추가 컬럼(모두 nullable):
     - `kind ColorKind?`, `colorType ColorType?`, `colorModel ColorModel?`, `spotName String?`, `labL/A/B Float?`, `inkType InkType?`, `solidity Float?`, `parentSwatchName String?`, `tint Float?`, `mixedComponents Json?`, `colorBookUid String?`, `colorBookName String?`, `colorBookCode String?`.
  4. `ColorBook` (`dtp_color_book`) 신설:
     - `uid` (UUID PK), `companyUid` (FK → `Company`, Cascade), `bookId Int @map("book_id")`, `title String @db.VarChar(256)`, `rawTitle String? @map("raw_title") @db.VarChar(256)`, `prefix String @default("") @db.VarChar(128)`, `suffix String @default("") @db.VarChar(128)`, `description String? @db.VarChar(4096)`, `colorSpace String @map("color_space") @db.VarChar(16)`, `isSpot Boolean @default(true) @map("is_spot")`, `pageSize Int @default(7) @map("page_size")`, `pageSelectorOffset Int @default(0) @map("page_selector_offset")`, `acbVersion Int @default(1) @map("acb_version")`, `entryCount Int @default(0) @map("entry_count")`, `origStorageUid String? @map("orig_storage_uid")`, `isUse Boolean @default(true) @map("is_use")`, `createdAt`, `updatedAt`.
     - `@@unique([companyUid, title])`, `@@index([companyUid, updatedAt])`.
  5. `ColorBookEntry` (`dtp_color_book_entry`) 신설:
     - `uid` (UUID PK), `colorBookUid` (FK → `ColorBook`, Cascade), `sort Int`, `name String @db.VarChar(256)`, `code String @db.VarChar(32)`, `isSpacer Boolean @default(false) @map("is_spacer")`, `c/m/y/k Float?`, `labL/A/B Float?`, `rgbR/G/B Int?`.
     - `@@index([colorBookUid, sort])`, `@@index([colorBookUid, name])`.
  6. `OutputPreset` (`dtp_output_preset`) 추가 컬럼:
     - `inkManagerConfig Json? @map("ink_manager_config")`
     - `useRegistrationMarks Boolean @default(false) @map("use_registration_marks")`
- **`resolveEffectiveResources` 갱신**:
  - `EffectiveColor`가 확장 필드 전체를 포함하도록 갱신하고, `applyColorOverride`가 `OVERRIDE`/`EXTEND`/`HIDE` 시 별색·Lab·Tint·MixedInk 필드를 손실 없이 반영.
  - `apps/dtp/pdf-gen/src/document-pdf/dtp-pdf-resource.provider.ts`의 `loadColors()`가 `EffectiveColor` → `ColorSwatchEntry`로 무손실 변환하도록 동기화.

### WU-SC04-02: DTP DTO 및 Zod 검증 스키마 (`@publix/dtp-dto`)

- **수정 파일**:
  - `packages/dtp/dto/src/resource/resource.schema.ts`
  - `packages/dtp/dto/src/resource/resource.response.ts`
  - `packages/dtp/dto/src/resource/resource.schema.test.ts`
  - `packages/dtp/dto/src/title/` (color-override 스키마 확장)
- **신규 파일**:
  - `packages/dtp/dto/src/resource/color-book.schema.ts`
  - `packages/dtp/dto/src/resource/color-book.response.ts`
  - `packages/dtp/dto/src/resource/color-book.schema.test.ts`
- **필수 교차 검증 (`superRefine`)**:
  - `kind === 'BASE' && colorModel === 'LAB'` → `labL`, `labA`, `labB` 필수 및 범위 검증.
  - `kind === 'BASE' && colorType === 'SPOT'` → `spotName`이 `'All'`/`'None'` 금지.
  - `kind === 'TINT'` → `parentSwatchName` 필수, `0 <= tint <= 100`.
  - `kind === 'MIXED_INK'` → `mixedComponents` 1\~16개, 최소 1개 `spot`, 중복 이름 금지.
  - 시스템 예약 스와치 이름(`[None]`, `[Paper]`, `[Black]`, `[Registration]`, `'default'`) 생성/수정 거부.

### WU-SC04-03: 스토리지 경로 & 컬러북/색상 API (`@publix/dtp-storage`, `apps/dtp/api`)

- **수정 파일**:
  - `packages/dtp/storage/src/` (`dtp-color-book` 경로 빌더 추가)
  - `apps/dtp/api/src/modules/admin/resource/color/color.service.ts` (`formatColor`, `create`, `update`, DAG 무결성 검증 포함)
  - `apps/dtp/api/src/modules/admin/resource/output-preset/output-preset.service.ts` (`inkManagerConfig`, `useRegistrationMarks`)
  - `apps/dtp/api/src/modules/admin/title/` (color-override 확장 필드)
- **신규 파일**:
  - `apps/dtp/api/src/modules/admin/resource/color-book/color-book.route.ts`
  - `apps/dtp/api/src/modules/admin/resource/color-book/color-book.controller.ts`
  - `apps/dtp/api/src/modules/admin/resource/color-book/color-book.service.ts`
  - `apps/dtp/api/src/modules/admin/resource/color-book/color-book.service.test.ts`
- **API 엔드포인트 계약 (전부 `companyUid` 격리 강제)**:
  - `GET /admin/resource/color-books` — 업체 컬러북 목록(검색·페이지네이션·`isUse` 필터)
  - `GET /admin/resource/color-books/:uid` — 컬러북 상세 메타
  - `GET /admin/resource/color-books/:uid/entries?search=&page=&limit=&includeSpacers=` — 수천 색 고속 검색·페이지네이션(이름/코드 대소문자 무시 검색)
  - `POST /admin/resource/color-books/import-acb` — `multipart/form-data` `.acb` 업로드(최대 20MB) → `parseAcb` → 원본 파일 `dtp-color-book` 저장 → Prisma 트랜잭션으로 `ColorBook` + `ColorBookEntry` `createMany` 일괄 삽입. `conflictStrategy: 'error' | 'replace'`.
  - `GET /admin/resource/color-books/:uid/export-acb` — DB `ColorBook` + `ColorBookEntry`(스페이서 포함, `sort` 순) → `serializeAcb` → `.acb` 바이너리 다운로드.
  - `POST /admin/resource/color-books/export-colors-acb` — 요청 `{ title, prefix?, suffix?, colorSpace: 'CMYK' | 'LAB', colorUids: string[] }` → 회사의 선택된 `dtp_color` 레코드들을 `.acb` v1 바이너리로 Export.
  - `POST /admin/resource/color-books/:uid/add-to-colors` — 요청 `{ entryUids: string[], duplicateStrategy: 'skip' | 'overwrite', iccPresetId? }` → 선택한 컬러북 항목을 회사 `dtp_color`로 일괄 편입(Lab 항목은 기본 OutputIntent ICC로 `c/m/y/k` 캐시 값도 함께 계산해 저장; RGB 항목은 `srgbToLabD50` + ICC CMYK 변환).
  - `DELETE /admin/resource/color-books/:uid` — 컬러북·항목·원본 파일 삭제(편입된 `dtp_color`는 `colorBookUid = null`로 보존).
  - **편집기 공용 읽기 라우트**: `GET /workspace/color-books`, `GET /workspace/color-books/:uid/entries` (일반 편집자 권한으로 업체 컬러북 조회·문서 편입 허용).

### WU-SC04-04: DTP 관리자 UI (`apps/dtp/layout`)

- **수정 파일**:
  - `apps/dtp/layout/src/components/color/color-dialog.tsx`:
    - `구분`(Process / Spot), `모델`(CMYK / Lab), `별색 판 이름(spotName)`, `잉크 특성(inkType)`, `밀도(solidity)`, `스와치 종류`(Base / Tint / Mixed Ink) 편집 지원.
    - 컬러북 출처 배지 표시.
  - `apps/dtp/layout/src/routes/admin/color/index.tsx`:
    - 테이블 컬럼 확장(미리보기+배지, 이름, 구분, 모델, 값, 별색명, 출처, 사용여부).
    - 상단 액션: `색상 추가`, `컬러북에서 가져오기`, `선택 항목 .acb 내보내기`.
  - `apps/dtp/layout/src/components/title/color-override-dialog.tsx`:
    - 타이틀별 `OVERRIDE`/`EXTEND`에서 Process/Spot·CMYK/Lab·Tint 편집 지원.
  - `apps/dtp/layout/src/components/output-preset/` (`OutputPresetDialog`):
    - `InkManagerConfig` 기본값(`allSpotsToProcess`, `useStandardLabValues`, `overprintBlack100`) 및 `useRegistrationMarks` 설정 UI 추가.
- **신규 파일**:
  - `apps/dtp/layout/src/routes/admin/color-book/index.tsx` (업체 컬러북 목록·`.acb` 업로드·다운로드·삭제·열람)
  - `apps/dtp/layout/src/components/color-book/acb-import-dialog.tsx` (파일 드롭존, 중복 전략 선택, 업로드 진행/결과 리포트)
  - `apps/dtp/layout/src/components/color-book/color-book-browser-dialog.tsx` (검색·페이지네이션 그리드, 색역 이탈 경고 배지, 다중 선택 → 회사 색상 편입)

### WU-SC04-05: DTP 외부 이미지·아트워크 별색 메타데이터 추출 API (`apps/dtp/api`)

- **수정 파일**:
  - `apps/dtp/api/src/modules/` 내 DTP 이미지/에셋 업로드 및 메타 조회 서비스
- **정확한 구현 계약**:
  - DTP 이미지/아트워크(PDF, EPS, AI, PSD, TIFF, PNG)가 업로드되거나 문서에 배치될 때 `@publix/imaging`의 확장 메타 검사(`getImageMetaExtended` + PDF/EPS 프로브 `inspectArtworkSpotInks`)를 호출하여 다음 메타데이터를 응답에 포함한다:
    - `placedSpotInks: PlacedSpotInkInfo[]` (내장된 별색 판 이름, 대체 CMYK/Lab 색값, Solidity, 원본 포맷)
    - `isDuotone: boolean`
    - `isGrayscaleOrBitmap: boolean` (에디터에서 별색 착색 UI 활성화 판단용)
  - `companyUid` 소유 에셋만 조회 가능하도록 격리한다.
  - **CTS 이미지 업로드 서비스(`apps/cts/api`)에는 연결하지 않는다.**

---

## 4. 검증 게이트 (G4)

```bash
cd packages/dtp/db && pnpm tsc --noEmit && pnpm vitest run src/lib/resolve-effective-resources.test.ts
cd packages/dtp/dto && pnpm tsc --noEmit && pnpm vitest run src/resource/resource.schema.test.ts src/resource/color-book.schema.test.ts
cd apps/dtp/api && pnpm tsc --noEmit && pnpm vitest run src/modules/admin/resource/color-book/color-book.service.test.ts
cd apps/dtp/layout && pnpm tsc --noEmit && pnpm vitest run src/components/color/color-dialog.test.ts
```

---

## 5. 금지 사항 (DO NOT)

1. `companyUid` 조건 없이 `ColorBook` 또는 `ColorBookEntry`를 조회/수정/삭제하지 않는다.
2. 컬러북의 수천 개 항목을 `dtp_color`에 자동 일괄 복사하지 않는다(반드시 사용자 선택 편입).
3. 컬러북 삭제 시 이미 회사 스와치로 편입된 `dtp_color`를 Cascade 삭제하지 않는다(`SetNull`).
4. 공용 UI 프리미티브를 `apps/dtp/layout/src/components/ui/`에 만들지 않는다(`@publix/ui` 전용).
