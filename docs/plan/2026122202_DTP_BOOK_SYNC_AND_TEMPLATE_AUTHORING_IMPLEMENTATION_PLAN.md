# publix — 웹DTP 북 스타일 동기화 드리프트 관리 · 문서 템플릿 관리/작성 구현 계획서

> **작성일:** 2026-12-22
> **상위 설계·결정:** 본 문서 **§4.2 확정 결정(P1~P14)** — 2026-12-22 사용자 브리핑·결정. 도메인 결정은 [2026122101_DTP_PUBLICATION_PROCESS_ANALYSIS.md](./2026122101_DTP_PUBLICATION_PROCESS_ANALYSIS.md) §5.8(D1~D9, PLANNER 권한 모델)과 [2026121601_BOOK_EXTENSION_DESIGN_AND_IMPLEMENTATION_PLAN.md](./2026121601_BOOK_EXTENSION_DESIGN_AND_IMPLEMENTATION_PLAN.md) §7(북 전역 스타일 소스/동기화 계약)을 계승한다.
> **연관 계획:** [2026122201_DTP_PUBLICATION_INIT_IMPLEMENTATION_PLAN.md](./2026122201_DTP_PUBLICATION_INIT_IMPLEMENTATION_PLAN.md)(완료 — 문서 템플릿·발행 구성·딥 초기화·용지 규격 시작 플로우), [2026121601_BOOK_EXTENSION_DESIGN_AND_IMPLEMENTATION_PLAN.md](./2026121601_BOOK_EXTENSION_DESIGN_AND_IMPLEMENTATION_PLAN.md)(완료 — 북 전역 연동 Phase 7·잔여 갭), [2026122002_DTP_REMAINING_GAPS_IMPLEMENTATION_PLAN.md](./2026122002_DTP_REMAINING_GAPS_IMPLEMENTATION_PLAN.md)(완료), [2026121801_DTP_IMPLEMENTATION_PLAN.md](./2026121801_DTP_IMPLEMENTATION_PLAN.md)(기존 인프라 이력)
> **준수 규칙:** 루트 `RULES.md` · `AGENTS.md`, `packages/layout-element/AGENTS.md`·`RULES.md`(엔진우선·단일소스), `packages/ui/RULES.md`
> **독자:** 웹DTP 북 드리프트·문서 템플릿 화면을 구현하는 그린필드 에이전트. **본 문서의 WU 하나를 읽으면 원천 파일·코드 계약·필수 테스트·검증 명령·완료 기준까지 주어져, 추가 질문 없이 착수·완료할 수 있어야 한다.**
> **범위:** ① 북 스타일 동기화 드리프트 엔진 경량 헬퍼(P5 승인) ② 동기화 정책(`book.syncOptions`) 영속 ③ 프리플라이트 드리프트 규칙 일반화 ④ 북 패널 드리프트 표시·출력 전 비차단 확인 ⑤ 승인 전 상태 전이 경고 ⑥ 북 신규 문서 템플릿 선택 ⑦ 스타일 소스 문서→템플릿 저장 ⑧ 문서 템플릿 카탈로그 `/templates` ⑨ 문서 템플릿 작성 캔버스 `/template-editor/$templateUid` ⑩ 타이틀 스코프 읽기 게이트 일반화(계획 중 발견 결함)
> **하드 제약:** ① **`packages/layout-element` 소스 수정은 WU-EN01·EN02(엔진 헬퍼)와 WU-EN03(dist 빌드)로만 한정**한다(2026-12-22 사용자 결정 P5로 승인됨). ② **DB 마이그레이션 0건**(스키마 변경 없음 — `Book.syncOptions`·`DocumentTemplate` 기존 컬럼만 사용). ③ **`/admin`·`apps/dtp/system` 무수정**. ④ **신규 외부 의존성 0건**(`pnpm add/remove` 금지). ⑤ **CTS 무회귀**: `packages/layout-editor`·`packages/dtp/*`·`apps/dtp/*` 수정 후 CTS 타입체크·테스트 게이트 GREEN. ⑥ **`packages/layout-element` dist 재빌드가 하위 소비자의 전제 조건**(§1.2).

---

## 0. 이 문서의 위치와 사용법

### 0.1 문서 계층

| 문서 | 계층 | 역할 |
| --- | --- | --- |
| `2026122101_DTP_PUBLICATION_PROCESS_ANALYSIS.md` | 분석·결정(Why) | 현 프로세스 실태·확정 결정(D1~D9 — PLANNER 권한 모델) |
| `2026121601_BOOK_EXTENSION_DESIGN_AND_IMPLEMENTATION_PLAN.md` §7 | 북 전역 계약(Why/What) | 스타일 소스·동기화·북 패널·출력 계약. 본 계획은 이 계약을 확장한다 |
| `2026122201_DTP_PUBLICATION_INIT_IMPLEMENTATION_PLAN.md` | 기존 완료 이력 | 문서 템플릿 API·구성 템플릿·딥 초기화·용지 규격 필수 시작 플로우 |
| **본 문서** | 구현 실행(How/When) | **P1~P14** 결정을 파일 경로·코드 계약·테스트·검증 명령 단위 WU 25개로 분해 |

**충돌 처리:** 도메인 결정은 `2026122101_DTP_PUBLICATION_PROCESS_ANALYSIS.md` §5.8, 북 계약은 `2026121601_BOOK_EXTENSION_DESIGN_AND_IMPLEMENTATION_PLAN.md` §7, 본 계획의 실행 순서·파일·검증·계약 변경은 본 문서가 우선한다.

### 0.2 그린필드 에이전트 실행 수칙 (전 WU 공통)

1. **WU 단위로만 작업한다.** 선순 조건 미충족 WU 착수 금지. 한 WU의 검증 명령이 GREEN 되기 전까지 다음 WU 금지.
2. **「원천 패턴 파일」(§3)을 먼저 읽는다.** 패턴은 계승하되 코드를 복사·import하지 않는다(공유 심볼은 §2.6의 규정된 단일 소스에서 import).
3. **제약사항(§2)은 완료 기준의 일부다.** 위반 시 반려.
4. **완료 기준 전부 충족:** `tsc --noEmit` GREEN + 지정 테스트 GREEN + 명세된 단언 누락 0건.
5. **근사 구현·최소 구현·중복 구현 금지.** 일의 양·기간을 이유로 범위를 줄이지 않는다. 명세된 동작(배지·다이얼로그·경고 문구·로딩·에러 처리·테스트·문서 동기화)은 전부 구현한다.
6. **승인 필요 작업(§1.4)**은 사용자 승인 전 금지. 단 `packages/layout-element` 소스 수정과 dist 빌드는 결정 P5로 승인 완료다.
7. **CTS 무회귀(§2.5)** 준수.
8. 각 WU 완료 시 `git status --short`/`git diff --stat`으로 변경 파일이 해당 WU 「대상 파일」 목록과 일치하는지 확인한다(무관 파일 수정 금지, §1.6 미커밋 변경 보존).

### 0.3 WU 목록 총괄 (의존 DAG)

```
Phase EN — 엔진 (packages/layout-element · 승인 P5) — ✅ 완료
  ✅ WU-EN01 book-sync 플랜 컬렉터 추출(동작 불변)
  ✅ WU-EN02 detectBookSyncDrift + 타입 + 패리티 테스트          (EN01)
  ✅ WU-EN03 엔진 게이트 + dist 빌드 + 하위 타입체크                (EN02)

Phase S — 동기화 정책 단일 소스 (packages/layout-editor) — ✅ 완료
  ✅ WU-S01 book-sync-options 단일 모듈 + BookSyncDialog 소비 전환 (EN03)
  ✅ WU-S02 BookSyncDialog syncOptions 영속                       (S01)
  ✅ WU-S03 loadBookDocsMap preferActiveLive 옵션                 (EN03)

Phase A — API·DTO·읽기 게이트 (packages/dtp/dto · apps/dtp/api) — ✅ 완료
  ✅ WU-A01 DTO — list scope='all' + DocumentTemplateContentResponse (없음)
  ✅ WU-A02 타이틀 스코프 읽기 게이트 일반화(assertTitleAnyRole)      (없음)
  ✅ WU-A03 GET /document-templates/:uid/content + scope=all list   (A01, A02)

Phase P — 북 패널·프리플라이트 (packages/layout-editor) — ✅ 완료
  ✅ WU-P01 book-preflight 드리프트 규칙 일반화                     (EN02, S01)
  ✅ WU-P02 BookHostAdapter 선택 멤버 2개                           (EN03)
  ✅ WU-P03 BookSyncDriftConfirmDialog                              (S01)
  ✅ WU-P04 BookPane 드리프트 표시(칩·문서별 배지)                   (S01, S03, P02, EN02)
  ✅ WU-P05 BookPane 출력 전 가드(전체/서브셋·DRAFT 분기·동기화 후 출력) (P03, P04, EN02)
  ✅ WU-P06 BookPane "템플릿으로 저장" 버튼                          (P02)

Phase H — 호스트 어댑터·피커·편집기 배선 (apps/dtp/layout) — ✅ 완료
  ✅ WU-H01 api-book-adapter 확장                                   (P02)
  ✅ WU-H02 SaveAsTemplateDialog/CreateTemplateFromSpecDialogs 확장 (없음)
  ✅ WU-H03 useDocumentPicker 새 문서 모드                          (H02, A03)
  ✅ WU-H04 editor 라우트 배선 + source-document-template 헬퍼       (H01, H03)

Phase T — 문서 템플릿 카탈로그 `/templates` (apps/dtp/layout) — ✅ 완료
  ✅ WU-T01 components/template/columns.tsx                         (A03)
  ✅ WU-T02 DocumentTemplateMetadataDialog + 삭제 흐름               (T01)
  ✅ WU-T03 /templates 라우트 + 내비 + routeTree                    (T01, T02, A03)
  ✅ WU-T04 새 템플릿 — 용지 규격 진입                               (T03, H02)
  ✅ WU-T05 새 템플릿 — 기존 문서에서 진입                           (T03, H02)

Phase C — 템플릿 작성 캔버스 `/template-editor/$templateUid` (apps/dtp/layout) — ✅ 완료
  ✅ WU-C01 buildTemplateEditorPanels                               (EN03)
  ✅ WU-C02 load-template-for-editor 헬퍼                           (A03)
  ✅ WU-C03 template-editor 라우트                                  (C01, C02)
  ✅ WU-C04 editions 페이지 진입(문서 행 저장·헤더 링크)              (H02, C03)

Phase W — 승인 전 전이 경고 (apps/dtp/layout) — ✅ 완료
  ✅ WU-W01 edition-book-drift 헬퍼                                 (EN02, S01, A03, H01)
  ✅ WU-W02 EditionStatusDialog 경고 + 라우트 배선                   (W01)

Phase G — 통합 게이트 — ✅ G01 완료 (G02 선택·미실행)
  ✅ WU-G01 전체 게이트 + 문서 동기화(확인)                          (전체)
  ⬜ WU-G02 (선택) E2E 시나리오 `book-sync-template-flow`            (G01)
```

**권장 실행 순서:** `EN01 → EN02 → EN03 → S01 → (S02 ∥ S03) → A01 → A02 → A03 → P01..P06 · H01..H04 · T01..T05 · C01..C04 · W01..W02(선행 충족 범위 내 병렬) → G01 → G02`.

### 0.4 구현 완료 현황 (2026-12-22, Phase EN ~ G)

| Phase | WU | 상태 |
| --- | --- | --- |
| EN | EN01 · EN02 · EN03 | ✅ 완료 |
| S | S01 · S02 · S03 | ✅ 완료 |
| A | A01 · A02 · A03 | ✅ 완료 |
| P | P01 · P02 · P03 · P04 · P05 · P06 | ✅ 완료 |
| H | H01 · H02 · H03 · H04 | ✅ 완료 |
| T | T01 · T02 · T03 · T04 · T05 | ✅ 완료 |
| C | C01 · C02 · C03 · C04 | ✅ 완료 |
| W | W01 · W02 | ✅ 완료 |
| G | G01 · G02 | ✅ G01 완료 — 전 게이트 GREEN(D.8 ENV-1로 기존 DB 제약 이슈 해소) · ⬜ G02(선택) 환경 미충족으로 미실행 |

---

## 1. 공통 준수 규칙

### 1.1 RULES.md 매핑 — 위반 시 즉시 반려

| 규칙 앵커 | 요구 | 본 계획 적용 지점 |
| --- | --- | --- |
| `RULES.md#code-standards` | `strict`, `any` 금지, `type-first`(`interface`는 확장 시만), `arrow-first`, `exactOptionalPropertyTypes`(조건부 스프레드), 매직넘버/문자열 상수 추출, `console.*` 금지 | 모든 `.ts`/`.tsx` |
| `RULES.md#barrels` | 디렉터리마다 `index.ts`가 자기 로컬 모듈만 재수출. pass-through 재수출 금지. 외부는 barrel로만 import | 신규 `components/template/*`·`lib/book/*`·`lib/*`의 barrel 등록 |
| `RULES.md#dto` | 요청 Zod·응답 타입은 `packages/dtp/dto` 단일 소스. `z.infer`만으로 요청 타입 추론. 프레임워크 import 금지. 라우터는 `.safeParse()`+422 | WU-A01·A03 |
| `RULES.md#logger` | `createLogger('Context')` from `@publix/core`, 구조화 2번째 인자, 민감정보 금지 | `document-template.service.ts` `getContent` 손상 로그 |
| `RULES.md#ui` | UI 프리미티브 오직 `@publix/ui`. 앱 로컬 `components/ui/` 금지 | P03·T02·H03·C03·W02 |
| `RULES.md#select` | `SelectValue`가 raw UUID/코드 노출 금지 → `items` prop 또는 children 함수로 라벨 | H02·H03·T02·T05 |
| `RULES.md#contract-compliance` | 엔드포인트 구현 완료 전 부록 B와 상태코드·에러코드 대조 | A02·A03 |
| `RULES.md#z-index` | 오버레이는 `@publix/ui` 기존 구현을 사용(임의 z-index 지정 금지) | 모든 신규 다이얼로그 |

**환경변수:** Node 서버(`apps/dtp/api`)는 `process.env`, Vite 클라이언트(`apps/dtp/layout`)는 오직 `import.meta.env`.

**타입 import 관례:** 엔진 타입/함수는 `layout-element/react`(dist)에서 import한다(`apps/dtp/layout`·`packages/layout-editor` 기존 관례). 새 엔진 export는 WU-EN03 빌드 후에만 소비 가능하다.

### 1.2 토폴로지 프리플라이트 (AGENTS.md 계승)

| 소비자 | 소비 대상 | 게이트 |
| --- | --- | --- |
| `packages/layout-editor` | `layout-element`(**dist**), `@publix/core`, `@publix/dto`, `@publix/ui` | **WU-EN03 빌드 완료 후에만** `detectBookSyncDrift`/`BookSyncDriftResult` import 타입체크·테스트 가능 |
| `apps/dtp/layout` | `@publix/dtp-dto`(TS 소스), `@publix/layout-editor`(TS 소스), `layout-element`(dist), `@publix/ui` | EN03 선행 필수 |
| `apps/dtp/api` | `packages/dtp/db`(TS 소스), `packages/dtp/dto`(TS 소스), `packages/dtp/storage` | `prisma generate` 후 `tsc`(스키마 변경 없으므로 기존 상태 그대로) |
| `apps/cts/layout` | `@publix/layout-editor`(TS 소스), `layout-element`(dist) | CTS 무회귀 게이트(§2.5) |

**WU-EN03 없이 Phase S·P·H·T·C·W를 착수하지 않는다.** `detectBookSyncDrift`가 없으면 하위 패키지 타입체크가 실패한다.

### 1.3 패키지 계승 형식

- 신규 패키지 0건 — `packages/layout-element`·`packages/layout-editor`·`packages/dtp/*`·`apps/dtp/*` 내부 증설.
- 신규 외부 의존성 0건 — `zod`, `@publix/ui`, `@publix/core`, `lucide-react`, `@publix/layout-editor`, `layout-element` 기존 것을 재사용.

### 1.4 승인 필요 작업 (사용자 승인 전 금지)

| 작업 | 관련 WU | 승인 상태 |
| --- | --- | --- |
| `packages/layout-element` 소스 수정 | EN01·EN02 | **승인 완료** — 2026-12-22 사용자 결정 P5("엔진 경량 드리프트 헬퍼 구현 (엔진)") |
| `pnpm --filter layout-element build`(dist 재빌드) | EN03 | **승인 완료로 간주**(P5의 실행 전제). 실행 결과(빌드 성공·스탬프)를 보고에 남긴다 |
| routeTree 재생성용 `pnpm --filter @publix/dtp-layout exec vite build` | T03·C03 | **승인 필요**. 대안: `pnpm --filter @publix/dtp-layout dev`를 잠시 기동해 `src/routeTree.gen.ts` 갱신 후 종료(승인 불필요 — 권장) |
| DB 마이그레이션 | 없음 | 해당 없음(스키마 변경 0건) |
| 파일/디렉터리 삭제, `pnpm add/remove`, `git commit/push`, 전체 빌드/배포 | 전 WU | 사용자 명시 승인 전 금지 |
| 자동 수행 가능 | 전 WU | 파일 읽기, `tsc --noEmit`, 단일 테스트(`vitest run`), `git status`/`git diff`, `verify:engine`, `verify:engine-dom-free` |

### 1.5 검증 명령 규약

```bash
# 패키지 타입체크
pnpm --filter <pkg> exec tsc --noEmit
# 단일 테스트
pnpm --filter <pkg> exec vitest run <path>
# 엔진
pnpm --filter layout-element exec tsc --noEmit
pnpm --filter layout-element exec vitest run src/engine/book-sync.test.ts src/engine/book-sync-drift.test.ts
pnpm --filter layout-element run verify:engine
pnpm --filter layout-element run verify:engine-dom-free
pnpm --filter layout-element build
```

**공통 테스트 규칙 (전 WU):**
- 타이밍 기반 통과(sleep·무의미한 고정 대기) 금지. 비동기 UI는 `waitFor` + 명시적 단언.
- jsdom fetch 모킹은 `apps/dtp/layout/src/lib/book/api-book-adapter.test.ts` 패턴(`vi.hoisted` + `vi.mock('@publix/core')`)을 준용한다.
- DB 통합 테스트는 `apps/dtp/api/src/modules/document-template/document-template.service.test.ts` 패턴(회사/사용자/역할 시드 → 검증 → `afterAll` 정리, 스토리지 파일 정리)을 준용한다. `apps/dtp/api`는 `fileParallelism: false`(vitest.config.ts 기존 설정).
- 각 WU 「필수 테스트」의 단언이 모두 존재해야 한다(누락 0건). "기존 테스트 GREEN"은 신규 코드의 증거가 아니다.
- 엔진 테스트는 입력(book·문서 데이터) 변이 0을 명시적으로 단언한다(깊은 동결 또는 직렬화 전후 비교).
- UI 테스트는 `data-*` 속성 또는 접근 가능한 이름(aria-label/role)으로 단언한다(기존 테스트 관례).

### 1.6 현재 워킹트리 주의 (구현 시작 전 필독)

2026-12-22 계획 수립 시점 기준 `git status`에 미커밋 변경 3건이 있다:
`apps/dtp/layout/src/components/layout/admin-shell.tsx`, `admin-shell.test.ts`, `apps/dtp/layout/src/routes/_publisher.tsx`(publisher 레이아웃의 admin 내비 제거).

- **이 변경을 되돌리거나 덮어쓰지 않는다.** WU-T03에서 `_publisher.tsx`에 "문서 템플릿" 내비 항목을 추가할 때 기존 미커밋 변경(관리 내비 제거 상태)을 그대로 보존한다.
- `admin-shell.*` 등 무관 파일은 건드리지 않는다.

---

## 2. 제약사항 (엔진우선 · 단일소스 · 정직한 구현)

> 본 절은 완료 기준의 일부다. 원문 근거는 `packages/layout-element/AGENTS.md`의 「Engine-First Principle」·「Single-Source Invariants」와 `RULES.md`다.

### 2.1 엔진우선 (C-1 / C-2 / C-3)

- **C-1 (불투명 JSON):** 서버는 `DocumentData`를 불투명 JSON으로만 취급한다. 필드 의미 해석·부분 수정·규격 재계산·ID 재발급 금지.
  - 신규 `GET /document-templates/:uid/content`는 `JSON.parse`로 JSON 인코딩만 풀어 `{ data }`로 전달한다(기존 `GET /documents/:uid/content`와 동일 계약). 최상위가 plain object인지 형식 검사만 하고 내용은 해석하지 않는다.
- **C-2 (바이트 보존):** 템플릿 → 문서 인스턴스화(`readDocumentTemplateContent` → `storage.save`)의 바이트 보존 복사 경로는 변경하지 않는다. 템플릿 작성 화면의 저장(`PUT /document-templates/:uid/content`)은 편집기 데이터를 `JSON.stringify`해 저장하는 기존 계약 그대로다.
- **C-3 (드리프트 판정 = 엔진 단일 소스):** 드리프트 판정은 `packages/layout-element`의 `detectBookSyncDrift` 단일 함수만 수행한다. `layout-editor`·`apps/dtp/layout`은 결과를 표시·집계만 하며 스타일·색상·마스터 비교 로직을 재구현하지 않는다.
  - `book-preflight.ts`의 기존 `styles` 전용 비교 루프는 **제거**하고 `detectBookSyncDrift`로 대체한다.

### 2.2 단일소스 (C-4 / C-5 / C-6)

- **C-4 (동기화 옵션 단일 소스):** `BookSyncOptions` 타입은 `layout-element`가 단일 소스. UI 기본값·라벨·유효 옵션 해석·드리프트 요약 문구는 `packages/layout-editor/src/lib/book-sync-options.ts`가 단일 소스다(`BookSyncDialog`·`book-preflight`·`BookPane`·`BookSyncDriftConfirmDialog`·`edition-book-drift`·`EditionStatusDialog`가 모두 이 모듈을 소비). **`Book.syncOptions` 영속값**이 정책 단일 소스이며 `resolveEffectiveBookSyncOptions(book.syncOptions)`로 해석한다.
- **C-5 (권한 단일 소스):** 권한 판정은 `@publix/dtp-dto`의 `evaluateEffectiveRoles` + `canPerformEditionAction`과 `apps/dtp/api/src/lib/edition-guard.ts` 헬퍼만 사용한다. 신규 `assertTitleAnyRole`은 `resolveTitleRoles` 재사용으로 파생되며 게이트 순서(`load*Owned` → `resolve*Roles` → `assert*`)를 유지한다.
- **C-6 (동기화 적용은 기존 엔진):** "동기화 후 출력"·수동 동기화는 기존 `synchronizeBook`·`saveBookChangedDocs`만 사용한다. 동기화 로직 재구현 금지.

### 2.3 근사 구현 금지 (C-7)

- **C-7-1 (드리프트-동기화 패리티):** `detectBookSyncDrift`는 `synchronizeBookDocument`가 실제로 만들 결과와 **동일한 비교**여야 한다. 마스터는 대상 기존 `id` 보존 + `basedOnMasterId` 대상 ID 맵 리매핑을 적용한 "동기화 예상값"과 비교, TOC 스타일·상호참조 형식은 대상 기존 `id` 보존 예상값과 비교한다(§4.3.2 PV1~PV4). 단순 원문 객체 비교(오탐) 금지.
- **C-7-2 (출력 전 드리프트 기준 = 저장본):** 출력(PDF/인쇄/패키지)은 서버 저장본을 렌더한다. 출력 전 확인·"동기화 후 출력"의 드리프트 계산은 활성 문서 라이브 편집본이 아닌 **저장본**(`adapter.loadDocument`) 기준으로 수행한다(`loadBookDocsMap(..., { preferActiveLive: false })`).
- **C-7-3 (서브셋 출력):** `documentUids` 서브셋 출력 시 경고 표시·"동기화 후 출력" 동기화 대상은 **서브셋 ∩ 드리프트 문서**로 한정한다(전체 계산 결과에서 필터).
- **C-7-4 (회사 격리·가시 범위):** `GET /document-templates?scope=all`의 타이틀 가시 필터는 `listAssignedTitleUids`(역할 1개 이상 보유 타이틀; admin 전사)를 그대로 재사용한다. 임시 쿼리 재구현 금지.
- **C-7-5 (템플릿 비활성 읽기):** 관리·작성 화면은 비활성(`isUse=false`) 템플릿도 조회·편집 대상이다. 이를 위해 `readDocumentTemplateContent`(비활성 422 계약 — 문서 생성/초기화용)를 재사용하지 않고 `getContent`에서 `storage.read` 직접 읽기로 구현한다. 단 `POST /books/:uid/documents`·`POST /documents`·`POST /editions/initialize`의 비활성 422 계약은 불변이다.
- **C-7-6 (게이트 일반화):** 타이틀 스코프 읽기 게이트는 모든 역할이 `VIEW` 역량을 가진다는 DTP 매트릭스(`ROLE_ACTION_RULES`)와 `title.service.getByUid`의 기존 any-role 판정(`roles.size === 0 → 403`)에 맞춰 **임의 역할 1개 이상**으로 일관화한다(§4.7). VIEWER 문자열 잔존 사이트를 남기지 않는다.

### 2.4 덮어쓰기 금지 (C-8) — 의도된 계약 변경·테스트 갱신 목록

기존 테스트를 지워 덮지 않는다. 아래는 **의도된 동작 변경**이며 해당 WU에서 기대값을 명시적으로 갱신하고 완료 보고에 사유를 기록한다. 무관 테스트는 무변경.

| # | 기존 동작 | 변경 후 | 사유 |
| --- | --- | --- | --- |
| C-8-1 | `book-preflight.ts` `book-style-drift-warning` = `styles`만 비교 | `detectBookSyncDrift` 기반 전 동기화 카테고리(활성 옵션 범위) 비교. 규칙 ID `book-style-drift-warning`·severity `info` 유지. 제목/메시지·details 일반화 | P3(InDesign: 북 패널 문서 단위 상태, 카테고리별 규칙 없음) |
| C-8-2 | `BookSyncDialog`는 옵션을 영속하지 않음 | 실행 시 `book.syncOptions`로 영속(정책 단일 소스) | P2 |
| C-8-3 | 타이틀 읽기 게이트 `assertTitleRole(..., "VIEWER")` | `assertTitleAnyRole`(역할 1개 이상) — §4.7 열거 사이트 전부 | C-7-6(PLANNER-only 읽기 결함) |
| C-8-4 | `book-pane` 출력 액션은 드리프트 확인 없이 즉시 큐잉 | 드리프트 존재 시 비차단 확인 다이얼로그 경유 | P1 |
| C-8-5 | `title.service.getByUid` 인라인 `roles.size === 0` 검사 | `assertTitleAnyRole` 호출로 치환(동작 동일 — 기존 테스트 무변경 GREEN) | 단일소스 |

### 2.5 CTS 무회귀 (C-9)

- `packages/layout-element`(엔진) 변경은 dist로 소비되므로 **WU-EN03**에서 빌드 + 하위 소비자 타입체크·테스트를 실행한다.
- `packages/layout-editor`는 CTS(`apps/cts/layout`)도 소비하는 shared TS 소스다 → 수정 후 `pnpm --filter @publix/cts-layout exec tsc --noEmit` + `pnpm --filter @publix/cts-layout exec vitest run` GREEN 필수.
- `apps/dtp/api`·`packages/dtp/dto` 변경 후 CTS API 타입체크(`pnpm --filter @publix/cts-api exec tsc --noEmit`) 확인.
- `apps/cts/*`·`packages/cts/*`·`apps/dtp/pdf-gen`·`.pubxbook` 계약은 **수정하지 않는다**.

### 2.6 중복 구현 금지 (C-10) — 재사용 단일 소스

| 기존/신규 단일 소스 | 위치 | 재사용처 |
| --- | --- | --- |
| 동기화 엔진 | `packages/layout-element/src/engine/book-sync.ts` `synchronizeBookDocument`/`synchronizeBook` | 수동 동기화·동기화 후 출력·MCP 동기화(기존) |
| **신규 드리프트 엔진** | 같은 파일 `detectBookSyncDrift` (**WU-EN02 신설 단일 소스**) | preflight(P01)·북 패널(P04·P05)·전이 경고(W01) |
| **신규 옵션·요약 모듈** | `packages/layout-editor/src/lib/book-sync-options.ts` (**WU-S01**) | `book-sync-dialog`·`book-preflight`·`book-pane`·`book-sync-drift-confirm-dialog`·`edition-book-drift`·`EditionStatusDialog` |
| `normalizeBookData` | `layout-element/react` | preflight(기존)·book 정규화 |
| 문서 로딩/저장 | `packages/layout-editor/src/lib/book-io.ts` `loadBookDocsMap`/`saveBookChangedDocs` | 드리프트 표시·출력 가드·동기화 후 저장·기존 전체 갱신 |
| 템플릿 콘텐츠 조회(인스턴스화) | `apps/dtp/api/src/modules/document-template/template-content.ts` `readDocumentTemplateContent` | 문서 생성/초기화/북 새 문서(기존 — 비활성 422 유지) |
| 템플릿 콘텐츠 읽기(관리·편집) | **신규** `DocumentTemplateService.getContent` | `GET /document-templates/:uid/content` 전용(비활성 허용) |
| 템플릿 목록 가시 타이틀 | `edition-guard.ts` `listAssignedTitleUids` | `list scope='all'` |
| 타이틀 any-role 판정 | **신규** `edition-guard.ts` `assertTitleAnyRole` (기존 `title.service.getByUid` 인라인 판정 추출) | §4.7 사이트 전부 |
| 메타데이터 포매터 | `document-template.service.ts` `formatDocumentTemplate` | 기존 |
| `toBookData`/`buildDocumentStatus` | `apps/dtp/layout/src/lib/book/api-book-adapter.ts` | `edition-book-drift`(W01에서 `toBookData`를 lib/book barrel로 export) |
| 템플릿 생성 다이얼로그 | `components/template/save-as-template-dialog.tsx` (`SaveAsTemplateDialog`·`stripEditorMetadata`·`buildSaveAsTemplatePayload`) | T04·T05·H02·H04·C03·C04 |
| 규격 → 템플릿 시드 | `lib/document-spec.ts` `buildDocumentDataFromSpec` + `PaperSpecDialog` + `CreateTemplateFromSpecDialogs` | T04·H03 새 문서 모드·기존 흐름 |
| 범위 라벨 포매터 | `components/composition/columns.tsx` `formatCompositionScope` 패턴 | T01 `formatTemplateScope` |
| 게시 페이지 관례 | `routes/_publisher/compositions.tsx`·`routes/_publisher/index.tsx`·`components/title/publisher-columns.tsx` | T03 페이지·T01 액션 셀 |
| 오류 메시지 | `lib/resolve-submit-error.ts`, `@publix/core` `getErrorMessage`/`ApiError`/`isPlainEqual` | T02·T04·T05·C03·W02·S02 |
| 목록 응답 타입 | `packages/dtp/dto` `DocumentTemplateListResponse`(기존) | T03 |

---

## 3. 원천 패턴 참조표 — WU 착수 전 필독

| 주제 | 원천 파일 (절대경로) | 계승할 것 |
| --- | --- | --- |
| 엔진 북 동기화 원문 | `packages/layout-element/src/engine/book-sync.ts` | `syncNamedStyles`/`syncColors`/`syncMasters`/`syncNamedRegistry`/`syncLists`/`syncOptionsObject`의 매칭 키·ID 보존·`basedOnMasterId` 리매핑·report 라벨·옵션 기본값·source/대상 해석 |
| 엔진 북 타입 | `packages/layout-element/src/types/layout/book.type.ts` | `BookData`·`BookSyncOptions`·`BookDocumentEntry` |
| 엔진 export 경로 | `packages/layout-element/src/engine/index.ts`(81행 `export * from "./book-sync"`), `src/react/index.ts` | 신규 export는 기존 barrel로 자동 노출 |
| 엔진 게이트/스크립트 | `packages/layout-element/package.json` | `build`(dist 스탬프), `verify:engine`, `verify:engine-dom-free`, `test` |
| 엔진 테스트 | `packages/layout-element/src/engine/book-sync.test.ts` | fixture·옵션 전 케이스·리포트 라벨 단언 패턴 |
| 프리플라이트 | `packages/layout-editor/src/lib/preflight/book-preflight.ts`(+ `.test.ts`) | `makeBookIssue`, `book-style-drift-warning` 위치·`details` 계약·정렬·`counts` |
| 북 패널 | `packages/layout-editor/src/components/pane/book-pane.tsx` | `runAction`, 핸들러, 툴바 버튼 배치, 행 렌더·`data-book-*` 속성 관례, 프리플라이트 표시 |
| 북 패널 테스트 | `packages/layout-editor/src/components/pane/book-pane.test.tsx` | `makeBook`/`makeDoc`/`makeAdapter` 픽스처·이벤트 단언 |
| 동기화 다이얼로그 | `packages/layout-editor/src/components/dialog/book-sync-dialog.tsx`(+ `book-dialogs.test.tsx`) | 옵션 체크박스(`book-sync-opt-${key}`)·대상 선택·리포트·`SelectValue` 관례 없음(체크박스) |
| 북 컨텍스트/어댑터 타입 | `packages/layout-editor/src/contexts/book-context.tsx` | `BookHostAdapter` 선택 멤버 패턴·`saveBook` 낙관 롤백·`BookContextValue` |
| 북 I/O | `packages/layout-editor/src/lib/book-io.ts` | `loadBookDocsMap`(활성 라이브 선호)·`saveBookChangedDocs` |
| 북 조작 | `packages/layout-editor/src/lib/book-ops.ts` | `setBookStyleSource` 등 순수 연산 |
| DTP 북 어댑터 | `apps/dtp/layout/src/lib/book/api-book-adapter.ts`(+ `.test.ts`) | `toBookData`/`buildDocumentStatus`·`saveBook` diff·idMap 리맵·`pickDocumentsToAdd` 패스스루·비UUID 신규 분기 |
| 문서 피커 | `apps/dtp/layout/src/components/book/document-picker-dialog.tsx` | `useDocumentPicker` imperative dialog 패턴·`BookDocumentEntry` 반환 |
| 편집기 라우트 | `apps/dtp/layout/src/routes/editor.$documentUid.tsx` | `LayoutEditor` 사용·`SaveAsTemplateDialog`·`layout-loader` 스코프·cleanup(`setLayoutResourceTitleUid(null)`·`releaseAssetImageCache`)·`AppShell` 헤더·`UnitProvider`·`routeTree` |
| 템플릿 다이얼로그 | `apps/dtp/layout/src/components/template/save-as-template-dialog.tsx`(+ `.test.tsx`)·`create-template-from-spec-dialogs.tsx`(+ `.test.tsx`)·`paper-spec-dialog.tsx` | 폼·검증·`stripEditorMetadata`·payload 빌더·`SelectValue` 라벨·`disablePointerDismissal`·`onCreated` |
| 문서 다이얼로그(규격 생성) | `apps/dtp/layout/src/components/document/document-dialog.tsx` | 템플릿 Select + `CreateTemplateFromSpecDialogs` 사용 예, 로컬 zod 폼 관례 |
| 발행본 화면 | `apps/dtp/layout/src/routes/_publisher/editions.$titleUid.tsx` | 페이지 헤더(234~248행)·문서 행 `<li>`(300~322행)·`DocumentDialog` 배치·`refreshData`·`resolveSubmitError` |
| 상태 다이얼로그 | `apps/dtp/layout/src/components/edition/edition-dialog.tsx` `EditionStatusDialog`(744행~) | 대상 상태 Select·제출 흐름·에러 표시 |
| 게시 페이지 관례 | `apps/dtp/layout/src/routes/_publisher/compositions.tsx`·`routes/_publisher/index.tsx` | URL search(zod)·`useDebouncedSearch`·`useSaveRouteSearch`·`DataTable` serverSide·`onRowDoubleClick` |
| 액션 셀 관례 | `apps/dtp/layout/src/components/title/publisher-columns.tsx` | 작업 컬럼 버튼 + `stopPropagation` |
| 범위 라벨 | `apps/dtp/layout/src/components/composition/columns.tsx` `formatCompositionScope` | `업체 공용` / `출판물: <명>` 라벨 패턴 |
| 게시 내비 | `apps/dtp/layout/src/routes/_publisher.tsx` | `NavItem`·lucide 아이콘·미커밋 변경 보존 |
| API 모듈 관례 | `apps/dtp/api/src/modules/document-template/{route,controller,service}.ts`(+ `.service.test.ts`)·`template-content.ts` | `safeParse`+`parseOrNext`·`{ ok, data }`·`loadOwned`/게이트·stage-and-swap·테스트 시드·정리 |
| 게이트 헬퍼 | `apps/dtp/api/src/lib/edition-guard.ts` | `resolveTitleRoles`·`listAssignedTitleUids`·`assertTitleRole`·`isAdmin` |
| any-role 판정 원형 | `apps/dtp/api/src/modules/title/title.service.ts` `getByUid`(176~180행) | `roles.size === 0 → 403 ROLE_DENIED`(추출 대상) |
| 회사 문서 조회 응답 | `packages/dtp/dto/src/document/document.response.ts` `DocumentContentResponse`·`apps/dtp/api/src/modules/document/document.service.ts` `getContent`(260~277행) | JSON.parse·`{ data }` 응답 패턴(버전 필드는 없음 — 템플릿은 버전 없음) |
| 게이트 대상 사이트 | `article.service.ts`·`asset.service.ts`·`edition.service.ts`·`edition-composition.service.ts`·`resource.controller.ts`/`resource.service.ts`·`document-template.service.ts` | §4.7 열거 사이트 |
| DTO 관례 | `packages/dtp/dto/src/document-template/{document-template.schema,document-template.response,index}.ts`(+ `.schema.test.ts`)·`shared/pagination.schema.ts` | schema `extend`/`superRefine`·응답 순수 type·배럴 |
| 서버 에러/코드 | `packages/core/src/lib/error-codes.ts`·`apps/dtp/api/src/lib/db-error.ts` | 기존 코드 재사용(신규 에러코드 없음) |
| API 계약 문서 | `apps/dtp/api/ENDPOINT.md`(151~156행 document-templates) | 계약 표 갱신 |
| UI 프리미티브 | `packages/ui/src/index.ts` (`AlertDialog`·`Dialog`·`Select`·`DataTable`·`useDebouncedSearch`·`useSaveRouteSearch`·`Input`·`Label`·`Textarea` 등) | `@publix/ui` barrel import |
| E2E | `e2e/dtp/README.md`·`e2e/dtp/tests/initialize-flow.spec.ts` | 시나리오 표·기록 갱신(선택 G02) |

---

## 4. 설계 요약

### 4.1 현황 증거 (계획 수립 시 확인된 공백·결함)

| # | 구분 | 증거(파일) | 내용 |
| --- | --- | --- | --- |
| 1 | 드리프트 부분 감지 | `packages/layout-editor/src/lib/preflight/book-preflight.ts` | `book-style-drift-warning`(info)이 `styles`만 비교, 수동 프리플라이트 실행 시에만 표시, 출력 흐름과 미연결 |
| 2 | 동기화 정책 미영속 | `components/dialog/book-sync-dialog.tsx` | `book.syncOptions`를 읽지도 쓰지도 않음. 반면 DB(`Book.syncOptions`)·DTO(`UpdateBookSchema`→`BookOpSyncOptionsSchema`)·`ApiBookAdapter.saveBook` PATCH diff는 이미 배관 존재 |
| 3 | 북 신규 문서 템플릿 미전달 | `apps/dtp/layout/src/lib/book/api-book-adapter.ts` 비UUID 신규 분기 / `document-picker-dialog.tsx` | 어댑터가 `{ title, numberingOverride }`만 전송 → 서버 `POST /books/:uid/documents`의 필수 `documentTemplateUid`(`book.service.ts` 394행) 422. 피커는 기존 문서 선택만 가능 |
| 4 | 소스 문서 템플릿 저장 불가 | `components/pane/book-pane.tsx` / `contexts/book-context.tsx` | 편집기 헤더 `SaveAsTemplateDialog`는 활성 문서만 저장. `BookHostAdapter`에 템플릿 저장 콜백 없음 |
| 5 | 템플릿 카탈로그·작성 화면 부재 | `apps/dtp/layout/src/routes/_publisher/` (`index.tsx`·`editions.$titleUid.tsx`·`compositions.tsx`만 존재), `components/template/`(다이얼로그 3종만) | 문서 템플릿 목록/메타/삭제/작성 캔버스 라우트 없음 |
| 6 | 템플릿 콘텐츠 조회 API 부재 | `document-template.route.ts` | GET content 라우트 없음. `DocumentTemplateService.readContent`는 미라우트이고 `readDocumentTemplateContent` 의존(비활성 422)으로 관리·편집 용도 부적합 |
| 7 | 전체 목록 API 제약 | `document-template.service.ts` `list` | `titleUid` 미지정 시 업체 공용만. 전 출판물 카탈로그 불가 |
| 8 | **타이틀 읽기 게이트 결함(발견)** | `edition-workflow.ts` `ROLE_ACTION_RULES`(45~78행), `title.service.ts` `getByUid`(176~180행), `document-template.service.ts`(67·84행) 외 §4.7 사이트 | 모든 역할이 `VIEW` 역량을 갖고 `title.getByUid`도 any-role 판정인데, 타이틀 스코프 읽기 게이트가 `assertTitleRole(..., "VIEWER")` 문자열이라 **VIEWER 미겸유 역할(PLANNER·EDITOR 등) 사용자가 읽기에서 403**. 결과적으로 PLANNER-only 사용자는 템플릿 목록(`?titleUid=`·`scope=all` 이전)·구성 템플릿·제목 리소스(`/resources?titleUid=`, 타이틀 전용 폰트 파일)·발행본 목록(`/editions?titleUid=`)이 동작하지 않는다 |

### 4.2 확정 결정 P1~P14

| 결정 | 내용 | 구현 WU |
| --- | --- | --- |
| **P1** | 출력 전 경고 = **비차단 확인 다이얼로그**(그대로 출력 허용) | P03·P05 |
| **P2** | 동기화 정책 = `Book.syncOptions` 영속 단일 소스(다이얼로그 실행 시 저장) | S01·S02 |
| **P3** | 프리플라이트 = **기존 단일 규칙 `book-style-drift-warning` 확장**(규칙 ID·severity `info` 유지, 전 카테고리, 문서당 1건 통합 메시지 — InDesign 북 패널 상태 표시·카테고리별 규칙 없음) | P01 |
| **P4** | 비편집 상태 = "동기화 후 출력" 미제공·안내만 + `DRAFT→IN_REVIEW`·`IN_REVIEW→APPROVED` 전이 시 비차단 경고(InDesign: "북 초입 동기화" 권고·출력 비차단 원형) | P05·W02 |
| **P5** | 엔진 경량 드리프트 헬퍼 `detectBookSyncDrift` 구현(사용자 승인 — `layout-element` 수정 범위 한정) | EN01·EN02·EN03 |
| **P6** | 템플릿 동시 편집 = **last-write-wins**(버전·잠금 미도입, 기존 `PUT content` 계약 유지) | C03 |
| **P7** | 템플릿 작성 패널 = `BUILTIN_PANELS` 중 **`book` 제외**(호스트 기사·화상 패널 제외) | C01·C03 |
| **P8** | `/templates` 생성 진입 = **용지 규격 + 기존 문서에서 둘 다** | T04·T05 |
| **P9** | 작성 라우트 = **`/template-editor/$templateUid`**(풀스크린, `_publisher` 레이아웃 밖) | C03 |
| **P10** | 진입점: 발행본 문서 행 "템플릿으로 저장" + 발행본 화면 "문서 템플릿" 링크 + publisher 내비 `/templates` 카탈로그. **`/admin` 무수정** | C04·T03 |
| **P11** | (계획 중 발견) 타이틀 스코프 읽기 게이트를 `assertTitleAnyRole`(역할 1개 이상)로 일반화 | A02 |
| **P12** | 출력 전 드리프트 비교 = **저장본**(`preferActiveLive: false`). 배지 갱신 시점 = 마운트·북 변경·동기화 다이얼로그 닫힘·프리플라이트 후·북 전체 갱신 후 | P04·P05 |
| **P13** | 서브셋 출력: 경고 표시·동기화 대상 = **서브셋 ∩ 드리프트** | P05 |
| **P14** | `routeTree.gen.ts` 재생성 = TanStack Router Vite 플러그인(`vite dev` 기동 또는 `vite build` — 빌드는 승인) | T03·C03 |

### 4.3 엔진 드리프트 API 계약

#### 4.3.1 타입 (WU-EN02)

```ts
// packages/layout-element/src/engine/book-sync.ts (additive export)
export type BookSyncCategory =
  | "paragraphStyles"
  | "characterStyles"
  | "colors"
  | "masters"
  | "tocStyles"
  | "crossReferenceFormats"
  | "lists"
  | "footnoteOptions"
  | "endnoteOptions";

export type BookSyncDriftItem = {
  category: BookSyncCategory;
  kind: "added" | "updated";
  key: string;
};

export type BookSyncDriftDocument = {
  documentId: string;
  items: readonly BookSyncDriftItem[];
  counts: { added: number; updated: number };
};

export type BookSyncDriftResult = {
  sourceDocumentId: string | null;
  documents: readonly BookSyncDriftDocument[];
  driftedDocumentIds: readonly string[];
};

export const detectBookSyncDrift = (
  book: BookData,
  docsById: ReadonlyMap<string, DocumentData>,
  options: BookSyncOptions = {},
): BookSyncDriftResult => { /* ... */ };
```

#### 4.3.2 판정 의미론 (`synchronizeBookDocument`와 동일 규칙)

- **source 해석:** `book.styleSourceDocumentId`가 `book.documents`에 있으면 그 id, 아니면 `book.documents[0]?.id`. 반환 `sourceDocumentId`는 이 해석값(없으면 `null`). source 문서 내용이 `docsById`에 없으면 `{ sourceDocumentId, documents: [], driftedDocumentIds: [] }`.
- **대상 문서:** `book.documents` 순서대로, source 제외·중복 제거·`docsById`에 존재하는 문서만. **해석 가능한 모든 대상 문서를 `documents`에 담는다**(동기화 불필요 문서는 `items: []`, `counts: {added:0, updated:0}`). `driftedDocumentIds` = `items.length > 0`인 documentId 목록(book 순서).
- **카테고리·키·라벨 대응(패리티 기준):** 내부 `formatBookSyncReportKey(category, key)`가 기존 report 라벨과 **바이트 동일**하게 생성한다.

| category | `item.key` | 기존 report 라벨 |
| --- | --- | --- |
| `paragraphStyles` | 스타일 `name` | `paragraphStyle:${name}` |
| `characterStyles` | 스타일 `name` | `characterStyle:${name}` |
| `colors` | 스와치 키 이름 | `color:${name}` |
| `masters` | `masterMatchKey`(`prefix`가 비어 있지 않으면 prefix, 아니면 `name`) | `master:${masterMatchKey}` |
| `tocStyles` | `name` | `tocStyle:${name}` |
| `crossReferenceFormats` | `name` | `crossReferenceFormat:${name}` |
| `lists` | `name` | `list:${name}` |
| `footnoteOptions` | `"footnoteOptions"` | `footnoteOptions` |
| `endnoteOptions` | `"endnoteOptions"` | `endnoteOptions` |

- **옵션 기본값(동기화와 동일):** `paragraphStyles`·`characterStyles`·`colors`·`masters`·`tocStyles`·`crossReferenceFormats`·`lists`는 `=== false`일 때만 비활성. `footnoteOptions`·`endnoteOptions`는 `=== true`일 때만 활성.
- **added/updated 판정:** 대상에 매칭 항목이 없으면 `added`, 매칭 항목과 "동기화 결과 예상값"(아래 PV2·PV3)이 `areStructuredValuesEqual`로 다르면 `updated`, 같으면 `unchanged`(items 미포함). 대상 전용 항목은 이벤트 없음. source 없음/빈 배열/카테고리 비활성 → 이벤트 없음.
- **패리티 불변식 (WU-EN02 테스트가 반드시 고정):**
  - **PV1:** 동일 `(source, target, options)`에서 `detectBookSyncDrift`의 items(라벨 변환 후) ↔ `synchronizeBookDocument(...).report.added`/`updated`(문서별) 집합·개수 완전 일치.
  - **PV2 (마스터):** 예상값 = `{ ...clone(sourceMaster), id: targetId, basedOnMasterId: remappedBasedOn ?? 부재 }`. source→target ID 맵·`usedMasterIds`·`claimedTargetIndices`·`allocateUniqueId`·prefix 우선/name 폴백 매칭 순서는 기존 `syncMasters` 그대로. 동기화 직후 상태의 대상 문서는 마스터 드리프트 0.
  - **PV3 (TOC 스타일·상호참조 형식):** 예상값 = `{ ...clone(sourceItem), id: existingItem.id }`(신규는 `allocateUniqueId(sourceItem.id, usedIds, labelPrefix)`).
  - **PV4 (옵션 객체):** whole-object `areStructuredValuesEqual` 비교, `footnoteOptions`/`endnoteOptions`는 명시 `true`일 때만.
  - **PV5:** target 전용 항목은 드리프트 아님. 동일 항목은 items 아님.
  - **PV6:** source 없음/빈 카테고리/비활성 카테고리 → 이벤트 0.
  - **PV7 (경량·불변·DOM-free):** 드리프트 경로는 대상 문서 전체 `structuredClone`을 하지 않는다(카테고리 데이터만 비교). 입력 `book`·`docsById` 문서를 변이하지 않는다. DOM/window 참조 0건.

### 4.4 화면·라우트·진입점 지도

**라우트:**

| 경로 | 파일 | 성격 | 변경 |
| --- | --- | --- | --- |
| `/` | `routes/_publisher/index.tsx` | publisher 홈(출판물 목록) | 무변경 — 행 버튼 미추가(내비·발행본 화면 링크로 진입; 의도적 제외) |
| `/editions/$titleUid` | `routes/_publisher/editions.$titleUid.tsx` | 발행본/문서 | **헤더 "문서 템플릿" 링크 + 문서 행 "템플릿으로 저장"**(C04) |
| `/compositions` | `routes/_publisher/compositions.tsx` | 구성 템플릿 카탈로그 | 무변경 |
| `/templates` | `routes/_publisher/templates.tsx` **신규** | 문서 템플릿 카탈로그 | T03·T04·T05 |
| `/template-editor/$templateUid` | `routes/template-editor.$templateUid.tsx` **신규** | 문서 템플릿 작성 캔버스(top-level 풀스크린) | C03 |
| `/editor/$documentUid` | `routes/editor.$documentUid.tsx` | 문서 편집기 | 배선(H04) — 템플릿 저장 콜백·피커 |
| `/admin/*` | 무변경 | 자원·계정·권한 | **무수정** |

**진입점:**

| 위치 | 진입 | 동작 | WU |
| --- | --- | --- | --- |
| publisher 내비 `_publisher.tsx` | "문서 템플릿" → `/templates` | 카탈로그 열기 | T03 |
| `/editions/$titleUid` 헤더 | "문서 템플릿" → `/templates?titleUid=<title>` | 해당 출판물 공용+전용 목록 | C04 |
| `/editions/$titleUid` 문서 행 | "템플릿으로 저장" | 내용 로드 → `SaveAsTemplateDialog`(기본 범위 "이 출판물") → 생성 → "작성 화면에서 열기" | C04 |
| `/editor/$documentUid` 헤더 | "템플릿으로 저장"(기존) | 활성 문서 → 생성 → "작성 화면에서 열기" + 피커 기본 템플릿 UID 저장 | H04 |
| 초기화 마법사·문서 다이얼로그 | "새 용지 규격으로 만들기"(기존) | 인라인 생성(작성 화면 이동 없음) | 기존 유지 |
| `/templates` 툴바 | "새 템플릿 — 용지 규격" | 규격 다이얼로그 → 템플릿 생성 → 작성 화면 열기 | T04 |
| `/templates` 툴바 | "새 템플릿 — 기존 문서에서" | 출판물→발행본→문서 선택 → 내용 로드 → 저장 다이얼로그 → 작성 화면 열기 | T05 |
| `/templates` 액션 셀·행 더블클릭 | "작성" 버튼 → `/template-editor/$templateUid` / 더블클릭 → 정보 수정 | C03·T02 |
| 북 패널 툴바 | "템플릿으로 저장" | 스타일 소스 문서 → 호스트 `SaveAsTemplateDialog` | P06·H04 |

### 4.5 출력 전 확인 시퀀스 (WU-P05)

```
사용자: PDF 내보내기 / 선택 문서 PDF 내보내기 / 인쇄 / 패키지 내보내기
  1. loadBookDocsMap(book, ctx, { preferActiveLive: false })   // 저장본 기준(C-7-2)
  2. detectBookSyncDrift(book, docsById, resolveEffectiveBookSyncOptions(book.syncOptions))
  3. summarizeBookSyncDrift → lines (documentUids 서브셋이면 해당 문서만 필터 — C-7-3)
  4. lines.length === 0 → 기존 출력 액션 그대로 실행
  5. lines.length > 0 → BookSyncDriftConfirmDialog 표시
     - canSync = adapter.canEditDocuments !== false
     - canSync=false(IN_REVIEW/APPROVED/PUBLISHED/ARCHIVED):
         "동기화 후 출력" 버튼 미표시 + "DRAFT 상태에서 동기화 후 승인해야 합니다" 안내
     - [취소] → 닫기
     - [그대로 출력] → 원래 출력 액션 실행 (비차단 — P1)
     - [동기화 후 출력] (canSync=true):
         synchronizeBook(book, docsById, effectiveOptions, driftedScopeIds)
         → saveBookChangedDocs(result.changedDocumentIds, result.documents, ctx)
         → ctx.notifyChanged() → 드리프트 상태 갱신 → 원래 출력 액션 실행
         (저장 실패 시 출력하지 않고 오류 배너 표시)
```

### 4.6 승인 전 전이 경고 시퀀스 (WU-W02)

```
EditionStatusDialog: 대상 상태 선택 → [변경]
  - to가 "IN_REVIEW" 또는 "APPROVED"이고 checkSyncDrift prop 존재 시:
      1) checkSyncDrift(edition, to)  (phase='checking')
      2) driftedCount > 0 → 경고 단계(비차단): 목록(북명·문서명·카테고리/건수) + 안내 문구
         [취소] / [계속 상태 변경] → onSubmit(edition, to)
      3) 드리프트 없음 → 즉시 onSubmit
      4) 조회 예외 → "동기화 상태를 확인할 수 없습니다" 안내 + [취소] / [계속 상태 변경]
  - 그 외 대상 상태 → 기존 즉시 제출
```

- `collectEditionBookSyncDrift(editionUid)`(WU-W01)는 `GET /books?editionUid=` → 각 북 `GET /books/:uid` → `toBookData` → 문서별 `GET /documents/:uid/content`(저장본; 실패·404 문서는 스킵) → `detectBookSyncDrift` → 요약. 북이 없으면 빈 요약.

### 4.7 타이틀 스코프 읽기 게이트 일반화 (WU-A02, 결정 P11)

- **판정 원칙:** 모든 `DtpRole`이 `VIEW` 역량을 가진다(`edition-workflow.ts` `ROLE_ACTION_RULES` 45~78행). 타이틀 스코프 **읽기**는 "해당 타이틀에 유효 역할이 1개 이상"이면 허용한다(기존 `title.service.getByUid` 176~180행 판정). 쓰기 게이트(`PLANNER`/`EDITOR`/`APPROVER` 등)는 문자열 `assertTitleRole`을 그대로 유지한다.
- **신규 헬퍼(단일 소스):**
  ```ts
  // apps/dtp/api/src/lib/edition-guard.ts
  export const assertTitleAnyRole = async (
    user: AuthUserEntity,
    titleUid: string,
  ): Promise<void> => {
    const roles = await resolveTitleRoles(user, titleUid);
    if (roles.size === 0) {
      throw new HttpError(403, "Role denied for title", ErrorCode.ROLE_DENIED);
    }
  };
  ```
- **치환 대상(읽기 게이트 전량 — `assertTitleRole(..., "VIEWER")` 잔존 0):**

| 파일 | 사이트 | 변경 |
| --- | --- | --- |
| `apps/dtp/api/src/modules/title/title.service.ts` | `getByUid` 인라인 `roles.size === 0` | `await assertTitleAnyRole(user, uid)`(동작 동일) |
| `apps/dtp/api/src/modules/article/article.service.ts` | list `?titleUid` / `getByUid` / placements list | `assertTitleAnyRole` |
| `apps/dtp/api/src/modules/asset/asset.service.ts` | `assertCanView` / list TITLE scope `?titleUid` / list query `titleUid` | `assertTitleAnyRole` |
| `apps/dtp/api/src/modules/edition/edition.service.ts` | list `?titleUid` | `assertTitleAnyRole` |
| `apps/dtp/api/src/modules/edition-composition/edition-composition.service.ts` | `assertReadAccess` / list `?titleUid` | `assertTitleAnyRole` |
| `apps/dtp/api/src/modules/document-template/document-template.service.ts` | `assertReadAccess` / list `?titleUid` / 신규 `getContent` | `assertTitleAnyRole` |
| `apps/dtp/api/src/modules/resource/resource.controller.ts` | GET `/resources?titleUid=` | `assertTitleAnyRole` |
| `apps/dtp/api/src/modules/resource/resource.service.ts` | `readFontFile` 타이틀 전용 폰트 | `assertTitleAnyRole` |

- `GET /document-templates?scope=all`의 타이틀 가시 필터는 `listAssignedTitleUids`(역할 1개 이상; admin 전사)를 그대로 사용한다.
- `apps/dtp/api/ENDPOINT.md`의 해당 게이트 문구를 "(타이틀) 역할 1개 이상"으로 갱신한다.

### 4.8 북 신규 문서 생성 시퀀스 (WU-H01·H03·H04)

```
BookPane "문서 추가" → picker 대화상자(기존 문서 | 새 문서)
  [새 문서] 문서명 + 문서 템플릿 Select(필수, GET /document-templates?titleUid= [+새 규격 생성])
    → 확인: entryId = crypto.randomUUID()
      registerNewDocument({ id: entryId, title, templateUid })   // editor 라우트 ref 맵에 등록
      return [{ id: entryId, title, sourceRef: `new-document:${entryId}` }]
  → BookPane가 addBookDocument → saveBook → ApiBookAdapter.saveBook
      비UUID sourceRef 분기:
        templateUid = options.resolveNewDocumentTemplateUid(entry)
        templateUid 없으면 로컬 오류("새 문서 추가에는 문서 템플릿이 필요합니다.")
        POST /books/:uid/documents { title, documentTemplateUid, numberingOverride? }
        → 응답 documentUid를 idMap으로 매핑(기존 리맵 로직) → BookData 문서 id·sourceRef 매핑
  → 서버 book.service.addDocument: readDocumentTemplateContent(companyUid, templateUid, edition.titleUid)
      → 문서 생성 + BookDocument 연결을 단일 트랜잭션으로 수행(기존 경로 — 변경 없음)
```

### 4.9 문서 템플릿 생성·작성·사용 시퀀스

```
생성 경로(5):
  A) 편집기 헤더 "템플릿으로 저장" (기존 + H04: 작성 화면 링크·피커 기본 템플릿 UID)
  B) 발행본 문서 행 "템플릿으로 저장" (C04)
  C) 북 패널 소스 문서 "템플릿으로 저장" (P06·H04)
  D) /templates "새 템플릿 — 용지 규격" (T04)
  E) /templates "새 템플릿 — 기존 문서에서" (T05)
  모두 POST /document-templates (기존 — PLANNER 게이트, 바이트 저장)
작성: /templates 행 "작성" → /template-editor/$templateUid
  → GET /document-templates/:uid + GET /document-templates/:uid/content (A03 신규)
  → LayoutEditor(내장 패널 − book, features = DTP_PROFILE − book, 리소스 스코프 = template.titleUid)
  → 저장: PUT /document-templates/:uid/content { data: stripEditorMetadata(getPageData()) } (LWW, P6)
사용: 문서 추가/초기화 마법사/북 새 문서 → GET /document-templates(+?titleUid=) 목록 → documentTemplateUid
```

---

## 5. WU 상세

### WU 공통 형식

각 WU는 **목표 / 선순 조건 / 원천 패턴 / 대상 파일 / 구현 명세 / 필수 테스트 / 검증 명령 / 완료 기준**을 포함한다. 대상 파일의 `[CREATE]`/`[MODIFY]`는 신규 생성/수정을 뜻한다.

---

# Phase EN — 엔진 (packages/layout-element · 승인 P5)

> **구현 상태:** ✅ WU-EN01 · WU-EN02 · WU-EN03 완료 (2026-12-22).

## WU-EN01: `book-sync.ts` 플랜 컬렉터 추출 리팩터링(동작 불변)

- **목표:** `synchronizeBookDocument`의 카테고리별 비교·예상값 계산을 순수 플랜 함수로 추출해, 드리프트 판정(WU-EN02)이 동일 로직을 재사용할 수 있게 한다. **공개 동작·리포트 문자열·카운트는 1비트도 바뀌지 않는다.**
- **선순 조건:** 없음.
- **원천 패턴:** `packages/layout-element/src/engine/book-sync.ts` 전체(특히 `syncNamedStyles`·`syncColors`·`syncMasters`·`syncNamedRegistry`·`syncLists`·`syncOptionsObject`·`synchronizeBookDocument`).
- **대상 파일:**
  - `[MODIFY]` `packages/layout-element/src/engine/book-sync.ts`
- **구현 명세:**
  1. 내부 타입 도입(비공개):
     ```ts
     type BookSyncPlanEvent = {
       category: BookSyncCategory;
       kind: "added" | "updated" | "unchanged";
       key: string;
     };
     type BookSyncPlanOutcome<T> = { events: BookSyncPlanEvent[]; next: T | undefined };
     ```
     (`BookSyncCategory`는 본 WU에서 `export type`으로 먼저 추가하고 EN02에서 `detectBookSyncDrift`가 사용한다.)
  2. 기존 `syncX` 함수를 `planX`로 전환: 매칭·복제·ID 보존·`basedOnMasterId` 리매핑·비교 로직은 **그대로** 두고, `tracker.record(...)` 대신 `events.push({ category, kind, key })`로 이벤트를 수집한다. 비활성/빈 source일 때 기존과 동일하게 `next = target`(또는 `undefined`)을 반환한다.
  3. 내부 `formatBookSyncReportKey(category, key)`가 기존 라벨을 **바이트 동일**로 생성한다(§4.3.2 표). `synchronizeBookDocument`는 `kind`를 기존 tracker(`added`/`updated`/`unchanged`)로 매핑해 기존 리포트·`counts`를 정확히 재현한다.
  4. `synchronizeBookDocument`·`synchronizeBook`의 시그니처·반환 타입·JSDoc 계약·입력 불변을 변경하지 않는다.
  5. 옵션 기본값·target 전용 보존·중복 처리·`allocateUniqueId` 동작 불변.
- **필수 테스트:** 기존 `packages/layout-element/src/engine/book-sync.test.ts` **전 테스트 무수정 GREEN**(동작 불변의 증거).
- **검증 명령:**
  ```bash
  pnpm --filter layout-element exec tsc --noEmit
  pnpm --filter layout-element exec vitest run src/engine/book-sync.test.ts
  pnpm --filter layout-element run verify:engine
  pnpm --filter layout-element run verify:engine-dom-free
  ```
- **완료 기준:** [x] 기존 테스트 무수정 GREEN [x] 공개 export 시그니처 무변경 [x] DOM-free 검증 GREEN.

## WU-EN02: `detectBookSyncDrift` + 타입 + 패리티 테스트

- **목표:** 경량 드리프트 판정 API를 엔진에 additive export한다(대상 문서 전체 clone 없이 카테고리 데이터만 비교).
- **선순 조건:** WU-EN01.
- **원천 패턴:** `book-sync.ts` plan 함수(EN01), `synchronizeBook`(source/대상 해석), `book-sync.test.ts` fixture.
- **대상 파일:**
  - `[MODIFY]` `packages/layout-element/src/engine/book-sync.ts` — `BookSyncDriftItem`·`BookSyncDriftDocument`·`BookSyncDriftResult`·`detectBookSyncDrift` export
  - `[CREATE]` `packages/layout-element/src/engine/book-sync-drift.test.ts`
- **구현 명세:** §4.3.1 타입 계약 + §4.3.2 의미론 그대로. 각 `planX`를 호출해 `events`에서 `kind !== "unchanged"`만 `items`로 수집한다. source/대상 해석은 `synchronizeBook`과 동일. 문서 전체 `structuredClone` 금지·입력 변이 금지·DOM-free. `engine/index.ts`의 `export * from "./book-sync"`로 자동 노출(추가 barrel 변경 불필요 — 확인만).
- **필수 테스트 (`book-sync-drift.test.ts`):**
  1. **PV1 패리티:** 전 9 카테고리 fixture(문단/문자 스타일 added+updated+unchanged+target 전용, 색상 added+updated, 마스터 added+updated(prefix/name 매칭, `basedOnMasterId` 포함)+대상 id 보존, TOC 스타일·상호참조 형식 added+updated(대상 id 보존), 목록 added+updated, 각주/미주 옵션)에서 `detectBookSyncDrift` items를 `formatBookSyncReportKey`로 라벨 변환한 배열(문서별, added/updated 분리)이 `synchronizeBookDocument(...).report.added/updated`와 **집합·개수 완전 일치**.
  2. **PV2 마스터 리매핑 오탐 방지:** source master A(`basedOnMasterId: B`), B를 target에 동기화한 직후 상태(대상 id가 source와 다르고 basedOn이 remap됨) → 드리프트 0.
  3. **PV3 TOC/xref id 보존:** source 항목 id ≠ target 기존 id지만 name 일치·내용 동일 → 드리프트 0.
  4. target 전용 스타일/색상 → 드리프트 아님.
  5. 옵션: 비활성 카테고리(`characterStyles: false`·`masters: false` 등) 미보고. `footnoteOptions`/`endnoteOptions` 미지정은 미보고, `true`일 때만 보고.
  6. source/문서 해석: `styleSourceDocumentId` 미지정 → `documents[0]`; 목록에 없는 id → `documents[0]`; `docsById`에 source 없음 → `documents: []`; 대상 문서 누락 스킵; in-sync 대상은 `documents`에 빈 items로 포함, `driftedDocumentIds`는 drifted만.
  7. **PV7 불변성:** 입력 `book`·문서 데이터 깊은 동결 또는 직렬화 전후 비교로 변이 0 단언.
- **검증 명령:**
  ```bash
  pnpm --filter layout-element exec tsc --noEmit
  pnpm --filter layout-element exec vitest run src/engine/book-sync.test.ts src/engine/book-sync-drift.test.ts
  pnpm --filter layout-element run verify:engine
  pnpm --filter layout-element run verify:engine-dom-free
  ```
- **완료 기준:** [x] PV1~PV7 GREEN [x] `layout-element/react` 경유 export 확인 [x] DOM-free GREEN.

## WU-EN03: 엔진 게이트 + dist 빌드 + 하위 소비자 타입체크

- **목표:** 승인된 엔진 변경을 dist에 반영하고 하위 패키지가 새 export를 타입 안전하게 소비하게 한다.
- **선순 조건:** WU-EN02.
- **대상 파일:** 빌드 산출물 `packages/layout-element/dist/*`(소스 수정 없음).
- **구현 명세:**
  1. `pnpm --filter layout-element build` 실행(승인 P5 전제). dist 스탬프(`check-dist-stamp.mjs`) 통과 확인.
  2. 새 export가 `package.json` `exports`의 `./react`·`./engine` 타입 선언에 존재하는지 확인.
  3. 하위 소비자 타입체크: `@publix/layout-editor`, `@publix/dtp-layout`, `@publix/cts-layout`, `@publix/cts-api`, 그리고 `pnpm -r typecheck`로 전 워크스페이스 파급 0 확인.
- **필수 테스트:** 없음(빌드·타입체크 게이트).
- **검증 명령:**
  ```bash
  pnpm --filter layout-element build
  pnpm --filter @publix/layout-editor exec tsc --noEmit
  pnpm --filter @publix/dtp-layout exec tsc --noEmit
  pnpm --filter @publix/cts-layout exec tsc --noEmit
  pnpm --filter @publix/cts-api exec tsc --noEmit
  ```
- **완료 기준:** [x] 빌드 성공·스탬프 갱신 [x] 하위 타입체크 GREEN [x] `git status`에서 의도치 않은 파일 변경 0.

---

# Phase S — 동기화 정책 단일 소스 (packages/layout-editor)

> **구현 상태:** ✅ WU-S01 · WU-S02 · WU-S03 완료 (2026-12-22).

## WU-S01: `lib/book-sync-options.ts` 신설 + `BookSyncDialog` 소비 전환

- **목표:** 동기화 옵션 라벨·기본값·유효 옵션 해석·드리프트 요약 문구를 단일 모듈로 모으고, 기존 `BookSyncDialog`의 중복 상수를 제거한다(옵션 영속은 WU-S02).
- **선순 조건:** WU-EN03.
- **원천 패턴:** `components/dialog/book-sync-dialog.tsx`의 `SYNC_OPTION_ITEMS`, `lib/book-document-status.ts`의 단일 판정 함수 스타일, `src/index.ts` package barrel.
- **대상 파일:**
  - `[CREATE]` `packages/layout-editor/src/lib/book-sync-options.ts`
  - `[CREATE]` `packages/layout-editor/src/lib/book-sync-options.test.ts`
  - `[MODIFY]` `packages/layout-editor/src/components/dialog/book-sync-dialog.tsx`
  - `[MODIFY]` `packages/layout-editor/src/index.ts` — `export * from './lib/book-sync-options';`
- **구현 명세:**
  1. 모듈 계약(전부 export, 순수·DOM-free):
     ```ts
     import type {
       BookSyncOptions,
       BookSyncCategory,
       BookSyncDriftItem,
       BookSyncDriftResult,
     } from 'layout-element/react';

     export type BookSyncOptionKey = keyof BookSyncOptions;
     export type BookSyncOptionItem = {
       key: BookSyncOptionKey;
       label: string;
       defaultValue: boolean;
     };

     export const BOOK_SYNC_OPTION_ITEMS: readonly BookSyncOptionItem[] = [
       { key: 'paragraphStyles', label: '문단 스타일', defaultValue: true },
       { key: 'characterStyles', label: '문자 스타일', defaultValue: true },
       { key: 'colors', label: '색상', defaultValue: true },
       { key: 'masters', label: '마스터 페이지', defaultValue: true },
       { key: 'tocStyles', label: '목차 스타일', defaultValue: true },
       { key: 'crossReferenceFormats', label: '상호참조 형식', defaultValue: true },
       { key: 'lists', label: '목록', defaultValue: true },
       { key: 'footnoteOptions', label: '각주 옵션', defaultValue: false },
       { key: 'endnoteOptions', label: '미주 옵션', defaultValue: false },
     ] as const;

     export const DEFAULT_BOOK_SYNC_OPTIONS: BookSyncOptions = { /* 9키 explicit boolean */ };

     export const BOOK_SYNC_CATEGORY_LABELS: Readonly<Record<BookSyncCategory, string>> = {
       paragraphStyles: '문단 스타일',
       characterStyles: '문자 스타일',
       colors: '색상',
       masters: '마스터 페이지',
       tocStyles: '목차 스타일',
       crossReferenceFormats: '상호참조 형식',
       lists: '목록',
       footnoteOptions: '각주 옵션',
       endnoteOptions: '미주 옵션',
     };

     /** 저장된 옵션에 기본값을 채워 9키 전부 boolean인 유효 옵션을 만든다. */
     export const resolveEffectiveBookSyncOptions = (
       saved: BookSyncOptions | undefined,
     ): BookSyncOptions => { /* ... */ };

     export type BookSyncDriftLine = {
       documentId: string;
       documentTitle: string;
       added: number;
       updated: number;
       categories: readonly BookSyncCategory[];
       items: readonly BookSyncDriftItem[];
     };

     export const summarizeBookSyncDrift = (
       drift: BookSyncDriftResult,
       titleById: ReadonlyMap<string, string>,
     ): { driftedCount: number; lines: readonly BookSyncDriftLine[] } => { /* ... */ };

     /** 드리프트 항목을 UI 문구로 포맷(카테고리 순서 고정). */
     export const formatBookSyncDriftItems = (
       items: readonly BookSyncDriftItem[],
     ): string => { /* ... */ };
     ```
     - `resolveEffectiveBookSyncOptions`: `saved`의 boolean 키를 기본값 위에 덮어써 9키 전부 채운다(정책 단일 해석 지점).
     - `summarizeBookSyncDrift`: `drift.driftedDocumentIds` 순서대로 해당 문서의 items가 비어 있지 않은 것만 lines로 만든다. `documentTitle = titleById.get(id) ?? id`. `categories`는 `BOOK_SYNC_OPTION_ITEMS` 키 순서의 고유 카테고리.
     - `formatBookSyncDriftItems`: 카테고리 순서대로 `문단 스타일 추가 1 · 갱신 1` 형태로 연결(형식은 테스트로 고정).
  2. `BookSyncDialog`: 로컬 `SYNC_OPTION_ITEMS` 삭제 → `BOOK_SYNC_OPTION_ITEMS`/`DEFAULT_BOOK_SYNC_OPTIONS`/`resolveEffectiveBookSyncOptions(book.syncOptions)` 사용. 체크박스 id `book-sync-opt-${key}`·라벨 유지.
  3. 매직 스트링/숫자 없음, `any` 금지, 조건부 스프레드(`exactOptionalPropertyTypes`) 준수.
- **필수 테스트 (`book-sync-options.test.ts` + 기존 `book-dialogs.test.tsx`):**
  1. `resolveEffectiveBookSyncOptions(undefined)` → 기본값 9키(문단~목록 true, 각주/미주 false).
  2. `resolveEffectiveBookSyncOptions({ characterStyles: false, footnoteOptions: true })` → 해당 키만 덮어쓴 9키.
  3. `BOOK_SYNC_OPTION_ITEMS` 키 집합 = `BookSyncOptions` 9키와 동일·중복 없음.
  4. `summarizeBookSyncDrift`: drifted 문서만 lines(book 순서), `added`/`updated`·`categories` 순서·title 폴백(id) 단언, in-sync 대상 미포함.
  5. `formatBookSyncDriftItems`: 카테고리별 추가/갱신 문구 단언.
  6. `book-dialogs.test.tsx` 기존 `BookSyncDialog` 테스트 무수정 GREEN.
- **검증 명령:**
  ```bash
  pnpm --filter @publix/layout-editor exec tsc --noEmit
  pnpm --filter @publix/layout-editor exec vitest run src/lib/book-sync-options.test.ts src/components/dialog/book-dialogs.test.tsx
  ```
- **완료 기준:** [x] GREEN [x] `BookSyncDialog`가 `book-sync-options`만 소비 [x] 라벨/기본값 중복 0 [x] 엔진 타입 import만 사용(재구현 0).

## WU-S02: `BookSyncDialog` — `syncOptions` 영속(정책 단일 소스화)

- **목표:** 동기화 실행 시 사용한 옵션을 `Book.syncOptions`에 영속해 드리프트 판정·프리플라이트·출력 가드가 같은 정책을 소비하게 한다.
- **선순 조건:** WU-S01.
- **원천 패턴:** `book-sync-dialog.tsx` `handleRun`, `contexts/book-context.tsx` `saveBook`(낙관 갱신·롤백), `api-book-adapter.ts` `saveBook`의 `syncOptions` PATCH diff(이미 구현), `isPlainEqual`(@publix/core).
- **대상 파일:**
  - `[MODIFY]` `packages/layout-editor/src/components/dialog/book-sync-dialog.tsx`
  - `[MODIFY]` `packages/layout-editor/src/components/dialog/book-dialogs.test.tsx`
- **구현 명세:**
  1. `handleRun` 순서:
     a. `const effectiveOptions = resolveEffectiveBookSyncOptions(options);`
     b. `if (!isPlainEqual(book.syncOptions ?? {}, effectiveOptions)) await ctx.saveBook({ ...book, syncOptions: effectiveOptions });` — 실패(409 `VERSION_CONFLICT`·409 `EDITION_NOT_EDITABLE` 등) 시 에러 표시 후 **중단**(동기화 미실행). 정책은 **명시 9키 boolean으로 저장**(엔진 정규화 중복 구현 없이 그대로 저장; `BookData.syncOptions` 타입이 수용).
     c. `loadBookDocsMap`(기본 preferActiveLive=true — 기존 동작 유지) → `synchronizeBook(book, docsById, effectiveOptions, selectedIds)` → `saveBookChangedDocs` → `ctx.notifyChanged()`.
     d. `selectedIds`/`docsById.has(sourceId)` 검증은 기존 로직 유지.
  2. 정책 저장 후 `book` 컨텍스트가 커밋값으로 갱신되므로 동기화는 `effectiveOptions`를 명시 전달(재조회 없음).
- **필수 테스트 (`book-dialogs.test.tsx`):**
  1. 옵션 변경(예: `colors` 해제) 후 실행 → `adapter.saveBook` payload `syncOptions`가 9키 유효 옵션(해제 항목 false), `saveDocument` 결과 단언은 기존 테스트 유지.
  2. `book.syncOptions`와 현재 옵션이 동일하면 `saveBook` 미호출(`isPlainEqual`).
  3. `saveBook` 실패 시 에러 표시·`synchronizeBook` 미실행·`saveDocument` 미호출(스파이 단언).
  4. 다이얼로그 재오픈 시 `book.syncOptions`에서 체크 상태 복원.
- **검증 명령:**
  ```bash
  pnpm --filter @publix/layout-editor exec tsc --noEmit
  pnpm --filter @publix/layout-editor exec vitest run src/components/dialog/book-dialogs.test.tsx
  ```
- **완료 기준:** [x] GREEN [x] 저장 실패 시 동기화 부분 실행 0 [x] 매직값 0.

## WU-S03: `loadBookDocsMap` — 저장본 로딩 옵션

- **목표:** 출력 전 드리프트(C-7-2)가 활성 문서 라이브 편집본이 아닌 **저장본**을 쓰도록 로딩 옵션을 additive하게 추가한다.
- **선순 조건:** WU-EN03.
- **원천 패턴:** `packages/layout-editor/src/lib/book-io.ts` `loadBookDocsMap`, 기존 호출부(`book-pane.tsx` `handleRefreshAll`, `book-sync-dialog.tsx` `handleRun`).
- **대상 파일:**
  - `[MODIFY]` `packages/layout-editor/src/lib/book-io.ts`
  - `[CREATE]` `packages/layout-editor/src/lib/book-io.test.ts`(기존 테스트 없음 확인 후 생성)
- **구현 명세:**
  ```ts
  export type LoadBookDocsMapOptions = {
    /** true(기본)면 활성 문서는 편집기 라이브 데이터(getActiveDocumentData)를 우선 사용. false면 저장본만 로드. */
    preferActiveLive?: boolean;
  };

  export const loadBookDocsMap = async (
    book: BookData,
    ctx: Pick<BookContextValue, 'adapter' | 'activeDocumentId' | 'getActiveDocumentData'>,
    options?: LoadBookDocsMapOptions,
  ): Promise<LoadedBookDocsResult> => { /* ... */ };
  ```
  - 기본(true)은 현행 동작 100% 유지(기존 호출부 무변경). `preferActiveLive === false`이면 활성 문서도 `ctx.adapter.loadDocument(entry.id)`로 로드한다.
- **필수 테스트 (`book-io.test.ts`):**
  1. 기본 호출: 활성 문서에 라이브 데이터가 있으면 `adapter.loadDocument` 미호출·라이브 사용(기존 계약).
  2. `{ preferActiveLive: false }`: 활성 문서도 `adapter.loadDocument` 호출·반환값이 라이브와 다를 때 저장본 사용.
  3. 로드 실패/`null` → `missingIds` 포함(기존). `getActiveDocumentData` 미제공 시 기존 동작.
- **검증 명령:**
  ```bash
  pnpm --filter @publix/layout-editor exec tsc --noEmit
  pnpm --filter @publix/layout-editor exec vitest run src/lib/book-io.test.ts
  ```
- **완료 기준:** [x] GREEN [x] 기존 호출부 수정 0(기본값 유지).

---

# Phase A — API·DTO·읽기 게이트 (packages/dtp/dto · apps/dtp/api)

> **구현 상태:** ✅ WU-A01 · WU-A02 · WU-A03 완료 (2026-12-22).

## WU-A01: DTO — list `scope='all'` + `DocumentTemplateContentResponse`

- **목표:** 전체 템플릿 목록 조회 파라미터와 템플릿 콘텐츠 응답 타입을 DTO 단일 소스에 추가한다.
- **선순 조건:** 없음.
- **원천 패턴:** `packages/dtp/dto/src/document-template/{document-template.schema,document-template.response,index}.ts`, `shared/pagination.schema.ts`, `document-template.schema.test.ts`.
- **대상 파일:**
  - `[MODIFY]` `packages/dtp/dto/src/document-template/document-template.schema.ts`
  - `[MODIFY]` `packages/dtp/dto/src/document-template/document-template.response.ts`
  - `[MODIFY]` `packages/dtp/dto/src/document-template/index.ts`(배럴 — 응답 타입 export 확인/추가)
  - `[MODIFY]` `packages/dtp/dto/src/document-template/document-template.schema.test.ts`
- **구현 명세:**
  ```ts
  export const documentTemplateListQuerySchema = paginationSchema
    .extend({
      titleUid: z.string().uuid().optional(),
      search: z.string().optional(),
      scope: z.enum(['all']).optional(),
    })
    .superRefine((data, ctx) => {
      if (data.scope === 'all' && data.titleUid !== undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "scope='all'과 titleUid는 동시에 지정할 수 없습니다",
          path: ['scope', 'titleUid'],
        });
      }
    });
  ```
  ```ts
  // document-template.response.ts (순수 type)
  export type DocumentTemplateContentResponse = {
    data: Record<string, unknown>;
  };
  ```
  - `DocumentTemplateListQuery` 타입은 기존 `z.infer` 유지(자동 반영).
- **필수 테스트 (`document-template.schema.test.ts`):**
  1. `scope: 'all'` 파싱 성공(기존 titleUid/search/pagination 조합 포함).
  2. `scope: 'all'` + `titleUid` 동시 → 실패(메시지·path 단언).
  3. `scope` 외 값(예: `'mine'`) → 실패.
  4. `scope` 미지정 기존 파싱 동작 무변경.
- **검증 명령:**
  ```bash
  pnpm --filter @publix/dtp-dto exec tsc --noEmit
  pnpm --filter @publix/dtp-dto exec vitest run src/document-template/
  ```
- **완료 기준:** [x] GREEN [x] 응답 타입에 규격/내용 필드 없음(C-3 유지) [x] 프레임워크 import 0.

## WU-A02: 타이틀 스코프 읽기 게이트 일반화 (`assertTitleAnyRole`)

- **목표:** 타이틀 스코프 **읽기** 게이트를 "역할 1개 이상"으로 일관화해 PLANNER-only 사용자의 읽기 403 결함을 근본 수정한다(§4.7, 결정 P11·C-7-6·C-8-3).
- **선순 조건:** 없음.
- **원천 패턴:** `apps/dtp/api/src/modules/title/title.service.ts` `getByUid`(176~180행 인라인 판정), `apps/dtp/api/src/lib/edition-guard.ts`(`resolveTitleRoles`·`assertTitleRole`), `apps/dtp/api/ENDPOINT.md`.
- **대상 파일:**
  - `[MODIFY]` `apps/dtp/api/src/lib/edition-guard.ts` — `assertTitleAnyRole` 추가
  - `[MODIFY]` `apps/dtp/api/src/modules/title/title.service.ts` — `getByUid` 인라인 → 헬퍼
  - `[MODIFY]` `apps/dtp/api/src/modules/article/article.service.ts` — 읽기 3사이트
  - `[MODIFY]` `apps/dtp/api/src/modules/asset/asset.service.ts` — 읽기 3사이트
  - `[MODIFY]` `apps/dtp/api/src/modules/edition/edition.service.ts` — list `?titleUid`
  - `[MODIFY]` `apps/dtp/api/src/modules/edition-composition/edition-composition.service.ts` — 읽기 2사이트
  - `[MODIFY]` `apps/dtp/api/src/modules/document-template/document-template.service.ts` — 읽기 2사이트
  - `[MODIFY]` `apps/dtp/api/src/modules/resource/resource.controller.ts` — GET `?titleUid`
  - `[MODIFY]` `apps/dtp/api/src/modules/resource/resource.service.ts` — `readFontFile`
  - `[MODIFY]` `apps/dtp/api/ENDPOINT.md` — 해당 게이트 문구 갱신
  - `[MODIFY]` 관련 서비스 테스트(아래)
- **구현 명세:**
  1. `edition-guard.ts`에 `assertTitleAnyRole` 추가(§4.7 코드, JSDoc 예시·`@throws 403/404`). `resolveTitleRoles`가 미존재/타사 타이틀에 404를 던지는 기존 동작 유지.
  2. §4.7 표 8파일의 읽기 게이트를 전부 `assertTitleAnyRole(user, titleUid)`로 치환한다. 쓰기 게이트(`PLANNER`/`EDITOR`/`APPROVER`/`FORCE_UNLOCK`)는 변경 금지.
  3. `title.service.getByUid` 인라인 `roles.size === 0` 검사를 제거하고 헬퍼 호출(동작 동일).
  4. ENDPOINT.md: 해당 엔드포인트(목록/조회)의 게이트 문구를 "(타이틀) 역할 1개 이상"으로 갱신(문서 템플릿·구성 템플릿·리소스 번들/폰트·발행본 목록·출판물·기사·자산·타이틀 조회).
  5. 검증 grep: `grep -rn 'assertTitleRole(.*"VIEWER"' apps/dtp/api/src --include='*.ts'` 결과 0(테스트 제외).
- **필수 테스트:**
  1. `edition-guard.test.ts`: `assertTitleAnyRole` — 타이틀 PLANNER-only 통과 / 무역할 403 `ROLE_DENIED` / 미존재·타사 타이틀 404.
  2. document-template: PLANNER-only 타이틀 회원 `GET /document-templates?titleUid=` 200·`GET /:uid` 200; 무역할 403.
  3. edition-composition: PLANNER-only `list?titleUid`·get 200.
  4. resource: PLANNER-only `GET /resources?titleUid=` 200·타이틀 전용 폰트 파일 GET 200.
  5. edition: PLANNER-only `GET /editions?titleUid=` 200.
  6. title: 기존 `getByUid` 테스트 GREEN(무역할 403·역할 보유 200).
  7. article·asset: PLANNER-only 타이틀 회원 list/get 200(기존 테스트 파일에 추가).
  8. 기존 VIEWER 케이스 전부 GREEN.
- **검증 명령:**
  ```bash
  pnpm --filter @publix/dtp-api exec tsc --noEmit
  pnpm --filter @publix/dtp-api exec vitest run src/lib/edition-guard.test.ts src/modules/document-template/ src/modules/edition-composition/ src/modules/resource/ src/modules/title/ src/modules/edition/ src/modules/article/ src/modules/asset/
  ```
- **완료 기준:** [x] GREEN [x] `"VIEWER"` 읽기 게이트 잔존 0 [x] ENDPOINT.md 갱신 [x] 기존 테스트의 의도 갱신 사유 기록(C-8-3).

## WU-A03: `GET /document-templates/:uid/content` + `list scope='all'`

- **목표:** 관리·작성 화면용 템플릿 콘텐츠 조회 엔드포인트와 전 출판물 카탈로그 목록을 구현한다.
- **선순 조건:** WU-A01, WU-A02.
- **원천 패턴:** `apps/dtp/api/src/modules/document-template/{route,controller,service}.ts`, `apps/dtp/api/src/modules/document/document.service.ts` `getContent`(JSON.parse·`{ data }`), `edition-guard.ts` `listAssignedTitleUids`, `document-template.service.test.ts`.
- **대상 파일:**
  - `[MODIFY]` `apps/dtp/api/src/modules/document-template/document-template.route.ts` — `GET /:uid/content`
  - `[MODIFY]` `apps/dtp/api/src/modules/document-template/document-template.controller.ts` — `getContent`
  - `[MODIFY]` `apps/dtp/api/src/modules/document-template/document-template.service.ts` — `getContent`·`list` `scope='all'`
  - `[MODIFY]` `apps/dtp/api/ENDPOINT.md` — 신규 2계약
  - `[MODIFY]` `apps/dtp/api/src/modules/document-template/document-template.service.test.ts`
- **구현 명세:**
  1. 서비스 `getContent(companyUid, user, uid): Promise<DocumentTemplateContentResponse>`:
     ```ts
     getContent = async (
       companyUid: string,
       user: AuthUserEntity,
       uid: string,
     ): Promise<DocumentTemplateContentResponse> => {
       const row = await this.loadOwned(companyUid, uid);
       await this.assertReadAccess(user, row.titleUid);   // A02: assertTitleAnyRole 기반
       const buffer = await storage.read(row.storageUid);
       const parsed: unknown = JSON.parse(buffer.toString("utf-8"));
       if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
         logger.error("Document template content is not a JSON object", { uid });
         throw new HttpError(500, "Document template content is corrupt", ErrorCode.INTERNAL_ERROR);
       }
       return { data: parsed as Record<string, unknown> };
     };
     ```
     - `isUse=false` 템플릿도 200. `readDocumentTemplateContent` 미사용(C-7-5).
  2. `list`에 `scope === 'all'` 분기(§4.7·C-7-4):
     ```ts
     const base = {
       companyUid,
       ...(search !== undefined && { name: { contains: search, mode: "insensitive" as const } }),
     };
     let where: Prisma.DocumentTemplateWhereInput;
     if (titleUid !== undefined) {
       await assertTitleAnyRole(user, titleUid);
       where = { ...base, OR: [{ titleUid: null }, { titleUid }] };
     } else if (scope === "all") {
       const assignedTitleUids = await listAssignedTitleUids(companyUid, user);
       where = { ...base, OR: [{ titleUid: null }, { titleUid: { in: assignedTitleUids } }] };
     } else {
       where = { ...base, titleUid: null };
     }
     ```
     (기존 `titleUid !== undefined` 분기의 where 의미·정렬·페이지네이션 유지.)
  3. 라우트 `router.get("/:uid/content", controller.getContent);` (기존 `/:uid` 라우트와 병존 — 경로 세그먼트가 달라 충돌 없음). 컨트롤러는 `uidParamSchema.safeParse` + 200 `{ ok: true, data }`.
  4. `ENDPOINT.md`에 부록 B의 2행을 추가한다(기존 151~156행 표 갱신).
- **필수 테스트 (`document-template.service.test.ts` — 라우트 레벨 포함):**
  1. `getContent`: 공용 템플릿 회사 멤버 200, `data`가 저장 JSON과 deep-equal(`Buffer` 원본 `JSON.parse`와 비교). 비활성(`isUse=false`) 템플릿도 200.
  2. `getContent` 게이트: 타이틀 전용 + PLANNER-only 타이틀 역할 200; 무역할 403 `ROLE_DENIED`; 타회사 템플릿 404 `NOT_FOUND`.
  3. `getContent` 손상: 동일 uid로 스토리지 파일을 JSON 배열(`[1,2]`)로 덮어쓴 시드 → 500 `INTERNAL_ERROR`.
  4. `list scope='all'`: 공용 + 사용자 역할 보유 타이틀 템플릿만; 다른 타이틀 템플릿 제외; admin은 전사; `search` 결합.
  5. `list` `scope='all'` + `titleUid` 동시 → 422 `VALIDATION_ERROR`(라우트 `safeParse` 경유 — 라우트 레벨 supertest).
  6. 기본 `list`(titleUid·scope 없음)는 공용만 — 기존 테스트 GREEN.
- **검증 명령:**
  ```bash
  pnpm --filter @publix/dtp-dto exec tsc --noEmit
  pnpm --filter @publix/dtp-api exec tsc --noEmit
  pnpm --filter @publix/dtp-api exec vitest run src/modules/document-template/
  ```
- **완료 기준:** [x] GREEN [x] 부록 B와 상태코드·에러코드 100% 일치 [x] `getContent`가 비활성 템플릿을 읽음 [x] 서버가 DocumentData 의미를 해석하지 않음.

---

# Phase P — 북 패널·프리플라이트 (packages/layout-editor)

> **구현 상태:** ✅ WU-P01 · WU-P02 · WU-P03 · WU-P04 · WU-P05 · WU-P06 완료 (2026-12-22).

## WU-P01: `book-preflight` 드리프트 규칙 일반화

- **목표:** `book-style-drift-warning`을 `detectBookSyncDrift` 기반 전 카테고리 규칙으로 일반화한다(결정 P3·C-8-1).
- **선순 조건:** WU-EN02, WU-S01.
- **원천 패턴:** `packages/layout-editor/src/lib/preflight/book-preflight.ts`(스타일 루프·`makeBookIssue`), `book-preflight.test.ts`.
- **대상 파일:**
  - `[MODIFY]` `packages/layout-editor/src/lib/preflight/book-preflight.ts`
  - `[MODIFY]` `packages/layout-editor/src/lib/preflight/book-preflight.test.ts`
- **구현 명세:**
  1. import: `detectBookSyncDrift`(`layout-element/react`), `formatBookSyncDriftItems`/`BOOK_SYNC_CATEGORY_LABELS`(`../book-sync-options` — 같은 `lib` 디렉터리 형제 모듈). `isPlainEqual`이 파일 내 다른 사용처가 없으면 import 제거.
  2. 기존 `sourceDoc.styles` 루프를 다음으로 대체:
     ```ts
     const drift = detectBookSyncDrift(normalized, docsById, normalized.syncOptions);
     for (const documentDrift of drift.documents) {
       if (documentDrift.items.length === 0) continue;
       const docTitle = titleById.get(documentDrift.documentId) ?? documentDrift.documentId;
       bookIssues.push(
         makeBookIssue({
           id: `book-style-drift:${documentDrift.documentId}`,
           ruleId: "book-style-drift-warning",
           severity: "info",
           title: "동기화 불일치",
           message: `문서 "${docTitle}"가 스타일 소스와 동기화되지 않았습니다: ${formatBookSyncDriftItems(documentDrift.items)}`,
           details: {
             documentId: documentDrift.documentId,
             added: documentDrift.counts.added,
             updated: documentDrift.counts.updated,
             categories: [...new Set(documentDrift.items.map((item) => item.category))].join(","),
           },
         }),
       );
     }
     ```
  3. JSDoc의 북 전용 규칙 목록에서 `book-style-drift-warning` 설명을 "스타일 소스와의 동기화 불일치(활성 동기화 옵션 범위)"로 갱신한다. `normalizeBookData`로 정규화된 `syncOptions`(미지정 가능)가 전달되며, 엔진 옵션 기본값으로 해석된다.
- **필수 테스트 (`book-preflight.test.ts`):**
  1. 기존 테스트 갱신: styles 불일치 시 `ruleId='book-style-drift-warning'`·`severity='info'`·`details.documentId='d2'`·`details.categories`에 `paragraphStyles` 포함·메시지에 문서명 포함. 동일하면 이슈 0.
  2. 색상·마스터 드리프트도 같은 규칙 ID 1건으로 보고(id는 `book-style-drift:${docId}` 1건 유지 — 문서당 1건).
  3. 동기화 옵션 비활성 카테고리(`colors: false`)는 보고되지 않음. `footnoteOptions` 미지정은 미보고, `true`+불일치 시 보고.
  4. 동기화 직후 동등 상태(스타일·마스터 id 보존/`basedOnMasterId` 리매핑 포함) → 이슈 0.
- **검증 명령:**
  ```bash
  pnpm --filter @publix/layout-editor exec tsc --noEmit
  pnpm --filter @publix/layout-editor exec vitest run src/lib/preflight/book-preflight.test.ts
  ```
- **완료 기준:** [x] GREEN [x] 규칙 ID·severity 유지 [x] styles 전용 비교 루프 제거(중복 0) [x] 의도 갱신 사유 기록(C-8-1).

## WU-P02: `BookHostAdapter` 선택 멤버 2개 (+ export)

- **목표:** 출력 시 DRAFT 편집 가능 여부와 소스 문서 템플릿 저장 콜백을 어댑터 계약에 additive하게 추가한다.
- **선순 조건:** WU-EN03.
- **원천 패턴:** `packages/layout-editor/src/contexts/book-context.tsx` `BookHostAdapter`의 기존 선택 멤버(`pickDocumentsToAdd`·`exportBookPdf` 등).
- **대상 파일:**
  - `[MODIFY]` `packages/layout-editor/src/contexts/book-context.tsx`
- **구현 명세:** `BookHostAdapter`에 다음을 추가(JSDoc 포함):
  ```ts
  /**
   * 발행본이 현재 편집 가능(DRAFT)한지 여부. 미지정 시 true로 간주한다.
   * false이면 BookPane은 출력 전 확인에서 "동기화 후 출력"을 제공하지 않고 안내만 표시한다.
   */
  canEditDocuments?: boolean;
  /**
   * 북 패널 "템플릿으로 저장" 액션의 호스트 구현(스타일 소스 문서를 문서 템플릿으로 저장).
   * 미지정 시 BookPane은 해당 버튼을 렌더하지 않는다.
   */
  saveDocumentAsTemplate?: (documentId: string) => void | Promise<void>;
  ```
  - 기존 어댑터·소비자·테스트 무변경 허용(선택 멤버).
- **필수 테스트:** 없음(타입 계약). `packages/layout-editor/src/contexts` 타입체크로 확인.
- **검증 명령:**
  ```bash
  pnpm --filter @publix/layout-editor exec tsc --noEmit
  ```
- **완료 기준:** [x] 타입체크 GREEN [x] 기존 테스트 GREEN [x] `exactOptionalPropertyTypes` 준수.

## WU-P03: `BookSyncDriftConfirmDialog` 신설

- **목표:** 출력 전 비차단 확인 다이얼로그를 만든다(결정 P1·P4 UI).
- **선순 조건:** WU-S01.
- **원천 패턴:** `components/dialog/book-sync-dialog.tsx`(Dialog·Footer 구성), `@publix/ui` `Dialog`/`Button`.
- **대상 파일:**
  - `[CREATE]` `packages/layout-editor/src/components/dialog/book-sync-drift-confirm-dialog.tsx`
  - `[MODIFY]` `packages/layout-editor/src/components/dialog/index.ts` — barrel `export * from './book-sync-drift-confirm-dialog';`
  - `[CREATE]` `packages/layout-editor/src/components/dialog/book-sync-drift-confirm-dialog.test.tsx`
- **구현 명세:**
  ```ts
  export type BookSyncDriftConfirmDialogProps = {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    busy: boolean;
    lines: readonly BookSyncDriftLine[];
    canSync: boolean;
    onSyncAndProceed: () => void | Promise<void>;
    onProceed: () => void | Promise<void>;
  };
  ```
  - 본문: 제목 "스타일 동기화 필요", 설명 "출력 전에 스타일 소스와 동기화되지 않은 문서가 있습니다." + `lines.map`으로 `문서명: <formatBookSyncDriftItems(items)>` 목록(`data-book-drift-line`, `documentId`).
  - `canSync === false`: 안내 문구 `발행본이 DRAFT 상태일 때만 동기화할 수 있습니다. DRAFT에서 동기화 후 승인하세요.` 표시 + "동기화 후 출력" 버튼 미표시.
  - Footer: `[취소]`(onOpenChange(false)) / `[그대로 출력]`(`onProceed`) / canSync 시 `[동기화 후 출력]`(`onSyncAndProceed`). `busy`면 버튼 비활성.
  - `disablePointerDismissal` 사용(기존 다이얼로그 관례).
- **필수 테스트 (`book-sync-drift-confirm-dialog.test.tsx`):**
  1. lines 렌더(문서명·카테고리 문구), aria/data 속성 단언.
  2. `canSync=true` → 세 버튼 노출·콜백 각각 호출.
  3. `canSync=false` → "동기화 후 출력" 미노출 + 안내 문구 노출 + "그대로 출력" 호출.
  4. `busy=true` → 버튼 disabled.
- **검증 명령:**
  ```bash
  pnpm --filter @publix/layout-editor exec tsc --noEmit
  pnpm --filter @publix/layout-editor exec vitest run src/components/dialog/book-sync-drift-confirm-dialog.test.tsx
  ```
- **완료 기준:** [x] GREEN [x] `@publix/ui` 프리미티브만 사용 [x] 하드코딩 색상/z-index 0.

## WU-P04: `BookPane` 드리프트 표시(요약 칩 + 문서별 배지)

- **목표:** 저장본 기준 드리프트 상태를 북 패널에 표시한다(결정 P12).
- **선순 조건:** WU-S01, WU-S03, WU-P02, WU-EN02.
- **원천 패턴:** `book-pane.tsx` 상태·`runAction`·툴바·행 렌더(`data-book-doc-status`), `book-pane.test.tsx` 픽스처.
- **대상 파일:**
  - `[MODIFY]` `packages/layout-editor/src/components/pane/book-pane.tsx`
  - `[MODIFY]` `packages/layout-editor/src/components/pane/book-pane.test.tsx`
- **구현 명세:**
  1. 상태: `const [syncDrift, setSyncDrift] = React.useState<BookSyncDriftResult | null>(null);`
  2. 갱신 함수:
     ```ts
     const refreshSyncDrift = React.useCallback(async (): Promise<void> => {
       try {
         const { docsById } = await loadBookDocsMap(book, ctx, { preferActiveLive: false });
         setSyncDrift(
           detectBookSyncDrift(book, docsById, resolveEffectiveBookSyncOptions(book.syncOptions)),
         );
       } catch {
         setSyncDrift(null);   // 조회 실패 시 배지 미표시(출력 가드가 재확인)
       }
     }, [book, ctx]);
     ```
     (`ctx`는 렌더 시점에 non-null로 확인된 값 — Hooks 규칙상 early return 전에 계산하도록 기존 `numbering` useMemo 패턴처럼 처리: `syncDrift` 계산·콜백은 `book`/`ctx` null 가드 내부에서 조건부 호출·`useEffect`는 early return 전 hook 위치 유지에 주의.)
  3. 갱신 시점(결정 P12): ① 마운트/`book` 참조 변경(`useEffect`) ② `BookSyncDialog` `onOpenChange(false)` 시 ③ `handleRunPreflight` 완료 후 ④ `handleRefreshAll` 완료 후.
  4. `summarizeBookSyncDrift(syncDrift, titleById)`로 `titleById = new Map(book.documents.map(d => [d.id, d.title]))` 기반 요약.
  5. UI:
     - 툴바 아래 요약 칩: `{summary.driftedCount > 0 && <span data-book-sync-drift title={lines.map(l=>`${l.documentTitle}: ${formatBookSyncDriftItems(l.items)}`).join('\n')}>동기화 필요 {summary.driftedCount}문서</span>}`
     - 각 문서 행(문서명 옆): `{syncDrift?.driftedDocumentIds.includes(entry.id) === true && <span data-book-doc-sync-drift title={...}>동기화</span>}` — 스타일은 기존 `'in-use'`/`'modified'` 배지 클래스 관례(amber 계열) 준수.
- **필수 테스트 (`book-pane.test.tsx`):**
  1. 소스-대상 스타일 불일치 픽스처 → 칩(`동기화 필요 1문서`)·대상 행 배지 렌더, 소스 행 미표시.
  2. 드리프트 없음 → 칩·행 배지 미표시.
  3. `loadDocument`가 활성 문서에도 저장본을 쓰도록 호출됨(`preferActiveLive: false` — `makeAdapter`의 `loadDocument` mock 호출 단언: 활성 문서 id 포함).
  4. `BookSyncDialog` 닫힘 후 재조회(상태 변경 반영) — mock으로 1차 drifted → 2차 clean 시 칩 사라짐.
  5. 조회 실패(`loadDocument` throw/null) → 배지 미표시·크래시 없음.
- **검증 명령:**
  ```bash
  pnpm --filter @publix/layout-editor exec tsc --noEmit
  pnpm --filter @publix/layout-editor exec vitest run src/components/pane/book-pane.test.tsx
  ```
- **완료 기준:** [x] GREEN [x] 저장본 기준(C-7-2) [x] 갱신 시점 4곳 구현 [x] 기존 테스트 무회귀.

## WU-P05: `BookPane` 출력 전 가드(전체/서브셋 · DRAFT 분기 · 동기화 후 출력)

- **목표:** PDF 내보내기·선택 문서 PDF·인쇄·패키지 액션 전에 비차단 드리프트 확인을 경유시키고, DRAFT에서만 "동기화 후 출력"을 제공한다(결정 P1·P4·P12·P13).
- **선순 조건:** WU-P03, WU-P04, WU-EN02.
- **원천 패턴:** `book-pane.tsx` `handleExportPdf`·`handlePrint`·`handlePackage`(현재 코드), `runAction`, `synchronizeBook` import, `loadBookDocsMap`/`saveBookChangedDocs`.
- **대상 파일:**
  - `[MODIFY]` `packages/layout-editor/src/components/pane/book-pane.tsx`
  - `[MODIFY]` `packages/layout-editor/src/components/pane/book-pane.test.tsx`
- **구현 명세:**
  1. 기존 `handleExportPdf`/`handlePrint`/`handlePackage`의 본문(어댑터 호출·상태 메시지·폴링 연결)을 `executeOutput(kind, documentUids?)`로 추출한다(`kind: 'export' | 'print' | 'package'`). 기존 상태/폴링 흐름·문구를 그대로 보존.
  2. `pendingOutput` 상태: `{ kind; documentUids: string[] | undefined; lines: readonly BookSyncDriftLine[]; canSync: boolean } | null`.
  3. 가드:
     ```ts
     const requestOutput = async (kind: OutputKind, documentUids?: string[]): Promise<void> => {
       if (busy) return;
       setBusy(true);
       setErrorMessage(null);
       try {
         const { docsById } = await loadBookDocsMap(book, ctx, { preferActiveLive: false });
         const drift = detectBookSyncDrift(
           book,
           docsById,
           resolveEffectiveBookSyncOptions(book.syncOptions),
         );
         const titleById = new Map(book.documents.map((d) => [d.id, d.title]));
         const allLines = summarizeBookSyncDrift(drift, titleById).lines;
         const lines = documentUids === undefined
           ? allLines
           : allLines.filter((line) => documentUids.includes(line.documentId));
         setSyncDrift(drift);
         if (lines.length === 0) {
           await executeOutput(kind, documentUids);
           return;
         }
         setPendingOutput({
           kind,
           documentUids,
           lines,
           canSync: adapter.canEditDocuments !== false,
         });
       } catch (err) {
         setErrorMessage(err instanceof Error ? err.message : '동기화 상태 확인에 실패했습니다.');
       } finally {
         setBusy(false);
       }
     };
     ```
  4. `BookSyncDriftConfirmDialog` 배치:
     - `onProceed`: `setPendingOutput(null); void executeOutput(kind, documentUids);` (busy 래핑은 executeOutput 내부/`runAction` 관례로)
     - `onSyncAndProceed`: `runAction(async () => { const { docsById } = await loadBookDocsMap(book, ctx, { preferActiveLive: false }); const targetIds = pendingOutput.lines.map((l) => l.documentId); const result = synchronizeBook(book, docsById, resolveEffectiveBookSyncOptions(book.syncOptions), targetIds); const { failedIds } = await saveBookChangedDocs(result.changedDocumentIds, result.documents, ctx); if (failedIds.length > 0) throw new Error('동기화 저장에 실패한 문서가 있습니다: ' + failedIds.join(', ')); ctx.notifyChanged(); await refreshSyncDrift(); const { kind, documentUids } = pendingOutput; setPendingOutput(null); await executeOutput(kind, documentUids); }, '동기화 후 출력에 실패했습니다.')`
     - `onOpenChange(false)` → `setPendingOutput(null)`.
  5. 툴바 버튼(onClick)을 `void handleExportPdf(선택Uids?)` 등에서 `void requestOutput('export', 선별Uids)`로 연결한다. `executeOutput`은 기존 코드 그대로.
  6. `pendingOutput` 존재 중 다이얼로그 `open` 유지. `documentUids` 서브셋 필터(C-7-3) 적용.
- **필수 테스트 (`book-pane.test.tsx`):**
  1. 드리프트 없음 → `exportBookPdf` 즉시 호출·다이얼로그 미표시.
  2. 드리프트 있음 + `canEditDocuments=true`(또는 미지정) → 다이얼로그 표시, "그대로 출력" → `exportBookPdf` 호출, "취소" → 미호출.
  3. "동기화 후 출력" → `saveDocument`(대상 드리프트 문서) 호출 후 `exportBookPdf` 호출. `synchronizeBook` 대상 문서 id가 드리프트 문서와 일치(비드리프트 미포함) 단언 — 대상 문서 styles payload 저장 결과로 확인.
  4. 드리프트 있음 + `canEditDocuments=false` → "동기화 후 출력" 미노출·안내 문구·"그대로 출력" 호출 가능.
  5. 서브셋 출력(`documentUids=[d2]`): d1만 드리프트일 때 경고 없이 즉시 출력; d2 드리프트 시 lines에 d2만.
  6. `인쇄`·`패키지` 동일 가드(스파이: `printBook`/`packageBook`).
  7. 동기화 저장 실패(`saveDocument` throw) → 오류 배너·`exportBookPdf` 미호출.
- **검증 명령:**
  ```bash
  pnpm --filter @publix/layout-editor exec tsc --noEmit
  pnpm --filter @publix/layout-editor exec vitest run src/components/pane/book-pane.test.tsx
  ```
- **완료 기준:** [x] GREEN [x] 비차단(그대로 출력 가능) [x] DRAFT 외 동기화 옵션 미제공 [x] 서브셋 필터 [x] 기존 폴링/상태 메시지 보존.

## WU-P06: `BookPane` "템플릿으로 저장" 버튼

- **목표:** 스타일 소스 문서를 문서 템플릿으로 저장하는 북 패널 액션을 추가한다(결정 P10·Track 3).
- **선순 조건:** WU-P02.
- **원천 패턴:** `book-pane.tsx` 툴바·`runAction`, `book-pane.test.tsx`.
- **대상 파일:**
  - `[MODIFY]` `packages/layout-editor/src/components/pane/book-pane.tsx`
  - `[MODIFY]` `packages/layout-editor/src/components/pane/book-pane.test.tsx`
- **구현 명세:**
  - `styleSourceId = book.styleSourceDocumentId ?? book.documents[0]?.id ?? null`(정규화 폴백 — `synchronizeBook`과 동일 규칙).
  - 툴바에 버튼 추가: `{adapter.saveDocumentAsTemplate !== undefined && styleSourceId !== null && (<Button ... onClick={() => void runAction(() => Promise.resolve(adapter.saveDocumentAsTemplate?.(styleSourceId)), '템플릿으로 저장하지 못했습니다.')}>템플릿으로 저장</Button>)}`
  - `disabled={busy}`. 버튼 title/aria: "스타일 소스 문서를 문서 템플릿으로 저장".
- **필수 테스트 (`book-pane.test.tsx`):**
  1. `saveDocumentAsTemplate` 미제공 → 버튼 미렌더.
  2. 제공 시 버튼 렌더, 클릭 → 콜백이 `styleSourceDocumentId`로 호출(미지정 북은 첫 문서 id).
  3. 콜백 reject → 오류 배너 표시(`runAction`).
- **검증 명령:**
  ```bash
  pnpm --filter @publix/layout-editor exec tsc --noEmit
  pnpm --filter @publix/layout-editor exec vitest run src/components/pane/book-pane.test.tsx
  ```
- **완료 기준:** [x] GREEN [x] 소스 폴백 규칙이 `synchronizeBook`와 동일.

---

# Phase H — 호스트 어댑터·피커·편집기 배선 (apps/dtp/layout)

> **구현 상태:** ✅ WU-H01 · WU-H02 · WU-H03 · WU-H04 완료 (2026-12-22).

## WU-H01: `api-book-adapter` 확장 (canEditDocuments · 템플릿 콜백 · 신규 문서 templateUid)

- **목표:** 북 어댑터가 DRAFT 편집 가능 여부를 파생하고, 템플릿 저장 콜백을 패스스루하며, 신규 문서 추가 시 `documentTemplateUid`를 서버에 전달한다(§4.8).
- **선순 조건:** WU-P02.
- **원천 패턴:** `apps/dtp/layout/src/lib/book/api-book-adapter.ts`(+ `.test.ts`)의 `saveBook` 비UUID 분기·`idMap` 리맵·`pickDocumentsToAdd` 패스스루·edition 로딩·`buildDocumentStatus`.
- **대상 파일:**
  - `[MODIFY]` `apps/dtp/layout/src/lib/book/api-book-adapter.ts`
  - `[MODIFY]` `apps/dtp/layout/src/lib/book/index.ts` — `ApiBookAdapterOptions` 타입·`toBookData` export 확인(아래 W01)
  - `[MODIFY]` `apps/dtp/layout/src/lib/book/api-book-adapter.test.ts`
- **구현 명세:**
  1. `ApiBookAdapterOptions`에 추가:
     ```ts
     /** 북 패널 '템플릿으로 저장' 액션의 호스트 구현. */
     saveDocumentAsTemplate?: (documentId: string) => void | Promise<void>;
     /** 비UUID sourceRef 신규 문서 엔트리의 documentTemplateUid 조회(피커가 등록한 맵). */
     resolveNewDocumentTemplateUid?: (entry: BookDocumentEntry) => string | undefined;
     ```
  2. 어댑터 반환 객체:
     - `canEditDocuments: edition === undefined ? undefined : edition.status === 'DRAFT'` (기존 edition 로딩 변수 재사용 — `printSpec` 산출에 쓰는 `edition`).
     - `...(options.saveDocumentAsTemplate !== undefined && { saveDocumentAsTemplate: options.saveDocumentAsTemplate })` (기존 `pickDocumentsToAdd` 패스스루 관례).
  3. `saveBook` 신규 엔트리 루프의 비UUID 분기:
     ```ts
     const payload = UUID_PATTERN.test(doc.sourceRef)
       ? {
           documentUid: doc.sourceRef,
           ...(doc.numbering !== undefined && { numberingOverride: doc.numbering }),
         }
       : (() => {
           const templateUid = options.resolveNewDocumentTemplateUid?.(doc);
           if (templateUid === undefined) {
             throw new Error('새 문서 추가에는 문서 템플릿 선택이 필요합니다.');
           }
           return {
             title: doc.title,
             documentTemplateUid: templateUid,
             ...(doc.numbering !== undefined && { numberingOverride: doc.numbering }),
           };
         })();
     ```
     응답 `BookDocumentItemResponse`의 `documentUid`를 기존 `idMap`으로 매핑·리맵 로직 그대로 사용.
- **필수 테스트 (`api-book-adapter.test.ts`):**
  1. `canEditDocuments`: edition `DRAFT` → `true`, `IN_REVIEW`/`APPROVED`/`PUBLISHED` → `false`, edition 미제공(로드 실패/없음) → `undefined`.
  2. `saveDocumentAsTemplate` 옵션 패스스루: 옵션 제공 시 어댑터 멤버 호출 시 콜백 호출; 미제공 시 프로퍼티 없음.
  3. 비UUID 신규 엔트리 + 리졸버 → `POST /books/:uid/documents` 본문에 `documentTemplateUid`·`title` 포함, 응답 `documentUid`로 `idMap` 리맵·`book.documents`의 새 id/sourceRef가 매핑됨.
  4. 비UUID + 리졸버 미제공/`undefined` → 네트워크 호출 전 명확한 오류 throw(메시지 단언).
  5. UUID 엔트리(기존 문서) 경로는 기존 테스트 무수정 GREEN(`documentUid`만 전송).
- **검증 명령:**
  ```bash
  pnpm --filter @publix/dtp-layout exec tsc --noEmit
  pnpm --filter @publix/dtp-layout exec vitest run src/lib/book/api-book-adapter.test.ts
  ```
- **완료 기준:** [x] GREEN [x] `BookDocumentEntry` 타입(엔진) 무변경 [x] 서버 API 무변경.

## WU-H02: `SaveAsTemplateDialog`·`CreateTemplateFromSpecDialogs` 확장

- **목표:** 임의 출판물 선택(`titleOptions`)·생성 후 후속 액션(`createdActions`)을 지원해 `/templates`·문서 행·편집기의 생성 진입이 동일 다이얼로그를 재사용하게 한다.
- **선순 조건:** 없음(DTO 응답 타입은 기존 `DocumentTemplateResponse` 재사용).
- **원천 패턴:** `apps/dtp/layout/src/components/template/save-as-template-dialog.tsx`(+ `.test.tsx`), `create-template-from-spec-dialogs.tsx`(+ `.test.tsx`).
- **대상 파일:**
  - `[MODIFY]` `apps/dtp/layout/src/components/template/save-as-template-dialog.tsx`
  - `[MODIFY]` `apps/dtp/layout/src/components/template/create-template-from-spec-dialogs.tsx`
  - `[MODIFY]` `apps/dtp/layout/src/components/template/save-as-template-dialog.test.tsx`
  - `[MODIFY]` `apps/dtp/layout/src/components/template/create-template-from-spec-dialogs.test.tsx`
- **구현 명세:**
  1. `SaveAsTemplateDialogProps`에 선택 prop 추가:
     ```ts
     export type SaveAsTemplateTitleOption = { uid: string; name: string };
     // props 추가
     titleOptions?: readonly SaveAsTemplateTitleOption[];
     defaultTitleUid?: string;
     createdActions?: (template: DocumentTemplateResponse) => React.ReactNode;
     ```
  2. 스코프/출판물 선택:
     - `titleOptions` 미제공: 현행 그대로(`titleUid` prop=현재 출판물, 범위 선택 `company`/`title`, `title` 옵션은 `titleUid.trim() === ''`일 때 비활성).
     - `titleOptions` 제공: 범위 `title` 선택 시 출판물 Select 렌더(옵션 `titleOptions`, `SelectValue` children 함수로 라벨 표시 — `RULES.md#select`). `selectedTitleUid` state 초기값 `defaultTitleUid ?? titleOptions[0]?.uid ?? ''`. `titleOptions.length === 0`이면 `title` 옵션 비활성.
  3. `buildSaveAsTemplatePayload(form, data, titleUid)` 시그니처 유지, 3번째 인자를 **해석된 타이틀 UID**로 전달:
     - `resolvedTitleUid = form.scope === 'company' ? null : (titleOptions !== undefined ? selectedTitleUid : titleUid)`
     - payload `titleUid: resolvedTitleUid`(기존은 `form.scope === 'title' ? titleUid : null`). JSDoc 갱신.
  4. 성공 블록에 `{createdTemplate !== null && createdActions?.(createdTemplate)}` 렌더(생성 템플릿은 `onCreated` 시점에 저장한 state).
  5. `CreateTemplateFromSpecDialogsProps`에 `titleOptions`·`defaultTitleUid`·`createdActions` 패스스루. 기존 호출부 무변경 호환.
  6. `disablePointerDismissal`·`arrow-first`·조건부 스프레드 유지.
- **필수 테스트:**
  1. 기존 테스트 무수정 GREEN(기본 호출부 동작 동일).
  2. `titleOptions` 제공 + 범위 `title` → 출판물 Select 라벨 표시(raw UUID 미노출)·선택 변경 시 `POST /document-templates` payload `titleUid=선택 uid`; `company` → `titleUid: null`.
  3. `defaultTitleUid` 프리셀렉트 단언.
  4. `createdActions`: 생성 성공 후 콜백 렌더·전달된 `DocumentTemplateResponse` 단언.
  5. `CreateTemplateFromSpecDialogs` 패스스루: 규격 확정→저장 다이얼로그에 titleOptions/createdActions 전달.
- **검증 명령:**
  ```bash
  pnpm --filter @publix/dtp-layout exec tsc --noEmit
  pnpm --filter @publix/dtp-layout exec vitest run src/components/template/
  ```
- **완료 기준:** [x] GREEN [x] 기존 호출부(편집기·마법사·문서 다이얼로그) 무회귀 [x] `SelectValue` 라벨 규칙.

## WU-H03: `useDocumentPicker` — 새 문서 모드

- **목표:** 북 패널 "문서 추가" 피커에 "새 문서 만들기(문서명 + 템플릿 필수)" 모드를 추가한다(§4.8, 결정 P10·Track 2).
- **선순 조건:** WU-H02, WU-A03.
- **원천 패턴:** `apps/dtp/layout/src/components/book/document-picker-dialog.tsx`, `components/document/document-dialog.tsx`(템플릿 Select+`CreateTemplateFromSpecDialogs`), `initialize-wizard-dialog.tsx`(템플릿 목록 조회).
- **대상 파일:**
  - `[MODIFY]` `apps/dtp/layout/src/components/book/document-picker-dialog.tsx`
  - `[CREATE]` `apps/dtp/layout/src/components/book/document-picker-dialog.test.tsx`
- **구현 명세:**
  1. hook 시그니처 변경(호출부는 WU-H04에서 배선):
     ```ts
     export type UseDocumentPickerParams = {
       editionUid: string;
       titleUid: string;
       /** 생성 템플릿을 새 문서 기본 선택으로 사용 */
       preferredTemplateUid?: string | null;
       /** 새 문서 엔트리 등록(호스트가 어댑터 리졸버 맵에 기록) */
       registerNewDocument?: (entry: { id: string; title: string; templateUid: string }) => void;
     };
     export const useDocumentPicker = (params: UseDocumentPickerParams): DocumentPickerHandle;
     ```
     **안정성 요건:** 반환 `pickDocumentsToAdd`의 참조 정체성은 params 변경과 무관하게 안정 유지한다(params는 ref에 저장, `pickDocumentsToAdd`는 `useCallback([], …)`). (편집기 `loadDocument` useCallback deps에 `pickDocumentsToAdd`가 들어 있음.)
  2. 대화상자 구성: 열리면 모드 토글("기존 문서 선택" | "새 문서 만들기"). 기존 모드는 현행 DataTable 그대로(선택→`[{id,title,sourceRef}]`).
  3. 새 문서 모드:
     - 문서명 `Input`(필수, trim 1~200 — 로컬 zod 검증; 실패 시 인라인 필드 에러).
     - 문서 템플릿 `Select`(필수, `GET /document-templates?titleUid=` 목록 + 로컬 생성 항목 병합; `SelectValue` children 함수로 이름 표시). **`preferredTemplateUid` 있으면 초기 선택값으로 사용**(목록에 존재할 때).
     - "새 용지 규격으로 만들기" 버튼 → `CreateTemplateFromSpecDialogs`(titleUid, `onCreated`: 목록에 추가하고 선택).
     - "추가" 확정: `const id = crypto.randomUUID(); registerNewDocument?.({ id, title: title.trim(), templateUid }); resolveOnce([{ id, title: title.trim(), sourceRef: `new-document:${id}` }]); setOpen(false);`
     - `editionUid` 또는 `titleUid` 미제공 시 새 문서 모드 비활성 + 안내.
  4. `titleUid` 변경/다이얼로그 재오픈 시 상태 초기화(기존 `rowSelection` 초기화 관례).
- **필수 테스트 (`document-picker-dialog.test.tsx` — jsdom fetch 모킹):**
  1. 기존 문서 모드: 목록 조회·선택·확정 → 기존 형식 엔트리 반환(기존 동작).
  2. 새 문서 모드: 문서명·템플릿 입력 → 확정 시 `registerNewDocument({id, title, templateUid})` 호출·반환 엔트리 `sourceRef`가 비UUID(`new-document:`)·`id`가 등록 id와 동일.
  3. 문서명 빈 값/템플릿 미선택 → 오류 표시·resolve 미호출.
  4. `preferredTemplateUid` 초기 선택 + 템플릿 목록 라벨 표시(raw uid 미노출).
  5. 새 규격 생성 → 템플릿 목록 병합·선택됨.
  6. `titleUid=''` → 새 문서 모드 비활성·안내.
- **검증 명령:**
  ```bash
  pnpm --filter @publix/dtp-layout exec tsc --noEmit
  pnpm --filter @publix/dtp-layout exec vitest run src/components/book/document-picker-dialog.test.tsx
  ```
- **완료 기준:** [x] GREEN [x] `pickDocumentsToAdd` 참조 안정성 [x] `SelectValue` 라벨 규칙.

## WU-H04: editor 라우트 배선 · `saveDocumentAsTemplate` 구현 · source-document-template 헬퍼

- **목표:** 편집기 라우트가 피커 새 문서 모드·템플릿 저장 콜백·생성 템플릿 기본값·작성 화면 이동을 배선한다(§4.4·§4.8·§4.9).
- **선순 조건:** WU-H01, WU-H03.
- **원천 패턴:** `apps/dtp/layout/src/routes/editor.$documentUid.tsx`(`editorRef`·`getPageData`·`SaveAsTemplateDialog`·`createApiBookAdapter` 옵션·`useDocumentPicker` 호출·`navigate`), `components/template/save-as-template-dialog.tsx`.
- **대상 파일:**
  - `[CREATE]` `apps/dtp/layout/src/lib/book/source-document-template.ts`
  - `[CREATE]` `apps/dtp/layout/src/lib/book/source-document-template.test.ts`
  - `[MODIFY]` `apps/dtp/layout/src/routes/editor.$documentUid.tsx`
- **구현 명세:**
  1. 헬퍼(테스트 가능 단위):
     ```ts
     // source-document-template.ts
     export type SourceDocumentTemplateData = {
       data: Record<string, unknown>;
       title: string;
     };
     /** 문서 메타+저장본에서 템플릿 저장용 데이터를 로드한다. 404/빈 응답 시 null. */
     export const loadSourceDocumentTemplateData = async (
       documentUid: string,
     ): Promise<SourceDocumentTemplateData | null> => {
       // GET /documents/:uid (title) + GET /documents/:uid/content ({ data }) — fetchApi
     };
     ```
  2. 라우트 배선:
     - 상태 추가: `preferredTemplateUid`, `templateInitialName`, `templateDialogTitle?`(필요 시), `newDocumentTemplatesRef = useRef(new Map<string,string>())`.
     - `registerNewDocument = useCallback((entry) => { newDocumentTemplatesRef.current.set(entry.id, entry.templateUid); }, [])`.
     - `useDocumentPicker({ editionUid: edition?.uid ?? '', titleUid: edition?.titleUid ?? '', preferredTemplateUid, registerNewDocument })`.
     - `createApiBookAdapter` 옵션 추가:
       - `resolveNewDocumentTemplateUid: (entry) => newDocumentTemplatesRef.current.get(entry.id)`
       - `saveDocumentAsTemplate: async (documentId) => { ... }`:
         - `documentId === documentUid`: `const data = editorRef.current?.getPageData(); title = documentTitle` (없으면 toast 오류 후 return).
         - 그 외: `loadSourceDocumentTemplateData(documentId)` 결과 사용(없으면 오류 배너).
         - `setTemplateData(data as Record<string, unknown>); setTemplateInitialName(title); setTemplateOpen(true);`
     - `<SaveAsTemplateDialog ... titleUid={edition?.titleUid ?? ''} defaultScope="title" initialName={templateInitialName} onCreated={(created) => setPreferredTemplateUid(created.uid)} createdActions={(created) => (<Button size="sm" variant="outline" onClick={() => void navigate({ to: '/template-editor/$templateUid', params: { templateUid: created.uid } })}>작성 화면에서 열기</Button>)} />`
     - 기존 "템플릿으로 저장" 헤더 버튼(`handleOpenSaveTemplate`)은 활성 문서 데이터로 즉시 열기(기존 유지) — `templateInitialName`을 `documentTitle`로 세팅.
- **필수 테스트:**
  1. `source-document-template.test.ts`(fetch mock): 정상 응답 → `{ data, title }`; content/meta 404 또는 빈 응답 → `null`.
  2. 라우트: 별도 라우트 렌더 테스트 없음(기존 편집기 라우트 관례 — 타입체크 + 컴포넌트 테스트(H02/H03) + G02 E2E로 검증). 단 `templateInitialName`/`preferredTemplateUid` 상태·콜백은 코드 리뷰 체크리스트로 확인.
- **검증 명령:**
  ```bash
  pnpm --filter @publix/dtp-layout exec tsc --noEmit
  pnpm --filter @publix/dtp-layout exec vitest run src/lib/book/source-document-template.test.ts src/components/template/ src/components/book/
  ```
- **완료 기준:** [x] GREEN [x] `BookDocumentEntry` 타입 무변경 [x] `documentTemplateUid` 전달 경로 완성(§4.8).

---

# Phase T — 문서 템플릿 카탈로그 `/templates` (apps/dtp/layout)

> **구현 상태:** ✅ WU-T01 ~ WU-T05 완료 (2026-12-22). 검증 기록은 부록 D.7.

> **테스트 관례 참고:** 이 저장소의 `apps/dtp/layout/src/routes/**` 페이지 라우트는 단위 테스트 대상이 아니다(기존 `_publisher/*` 페이지도 컴포넌트/헬퍼 테스트 + 타입체크 + E2E로 검증). 본 Phase는 페이지에서 추출한 **순수 헬퍼·컴포넌트**를 단위 테스트하고, 페이지 배선은 타입체크·수동 확인·G02 E2E로 검증한다.

## WU-T01: `components/template/columns.tsx` — 카탈로그 목록 컬럼

> **구현 상태:** ✅ 완료 (2026-12-22).

- **목표:** `/templates` DataTable 컬럼 정의와 범위 라벨 포매터를 만든다.
- **선순 조건:** 없음(`DocumentTemplateResponse` 응답 타입·`DataTable`·`formatDate` 기존).
- **원천 패턴:** `components/title/publisher-columns.tsx`(작업 셀), `components/composition/columns.tsx` `formatCompositionScope`(범위 라벨), `lib/format-date.ts`.
- **대상 파일:**
  - `[CREATE]` `apps/dtp/layout/src/components/template/columns.tsx`
  - `[MODIFY]` `apps/dtp/layout/src/components/template/index.ts` — `export * from './columns';`
  - `[CREATE]` `apps/dtp/layout/src/components/template/columns.test.tsx`
- **구현 명세:**
  ```ts
  export type TemplateLookups = {
    titleLabel: (uid: string) => string | undefined;
  };
  export const formatTemplateScope = (
    titleUid: string | null,
    lookups: TemplateLookups,
  ): string => (titleUid === null ? '업체 공용' : `출판물: ${lookups.titleLabel(titleUid) ?? titleUid}`);

  export type TemplateActionHandlers = {
    onAuthor: (template: DocumentTemplateResponse) => void;
    onEdit: (template: DocumentTemplateResponse) => void;
    onDelete: (template: DocumentTemplateResponse) => void;
  };
  export const createColumns = (
    lookups: TemplateLookups,
    handlers: TemplateActionHandlers,
  ): ColumnDef<DocumentTemplateResponse>[] => [ /* ... */ ];
  ```
  - 컬럼: 이름(`name`), 범위(`formatTemplateScope`), 설명(`description ?? '—'`), 정렬(`sort`), 사용(`isUse ? '사용' : '미사용'`), 수정일(`formatDate(updatedAt)`), 작업([작성] [정보 수정] [삭제] — `stopPropagation`/`onDoubleClick` stop 관례).
- **필수 테스트 (`columns.test.tsx`):**
  1. `formatTemplateScope(null, …)` → `업체 공용`; titleUid → `출판물: <명>`; 매핑 없으면 uid 폴백.
  2. 각 액션 버튼 클릭 → 해당 핸들러가 row template로 호출.
  - 셀 렌더: `사용/미사용`·설명 폴백 `—`.
- **검증 명령:**
  ```bash
  pnpm --filter @publix/dtp-layout exec tsc --noEmit
  pnpm --filter @publix/dtp-layout exec vitest run src/components/template/columns.test.tsx
  ```
- **완료 기준:** [x] GREEN [x] `publisher-columns` 액션 셀 관례 준수.

## WU-T02: `DocumentTemplateMetadataDialog` + `DocumentTemplateDeleteDialog`

> **구현 상태:** ✅ 완료 (2026-12-22).

- **목표:** 템플릿 메타데이터 수정(PATCH)과 삭제(DELETE — `TEMPLATE_IN_USE` 안내) UI를 만든다.
- **선순 조건:** WU-T01.
- **원천 패턴:** `components/document/document-dialog.tsx`(로컬 zod 폼·에러 표시), `components/composition/composition-dialog.tsx`(삭제 확인 AlertDialog), `lib/resolve-submit-error.ts`.
- **대상 파일:**
  - `[CREATE]` `apps/dtp/layout/src/components/template/document-template-dialog.tsx`
  - `[MODIFY]` `apps/dtp/layout/src/components/template/index.ts` — `export * from './document-template-dialog';`
  - `[CREATE]` `apps/dtp/layout/src/components/template/document-template-dialog.test.tsx`
- **구현 명세:**
  1. `DocumentTemplateMetadataDialog` props: `{ open, onOpenChange, template: DocumentTemplateResponse | undefined, onSaved: (updated: DocumentTemplateResponse) => void }`.
     - 폼(zod): `name` trim 1..200 / `description` string max 4096(빈 문자열 허용) / `sort` int(`z.coerce.number().int()`) / `isUse` boolean.
     - 스코프는 읽기 전용 표시(`formatTemplateScope` 또는 "업체 공용"/"출판물" — 출판물명은 props `titleLabel?: (uid) => string | undefined`로 전달).
     - 제출: `PATCH /document-templates/:uid` body `{ name, description: description.trim() === '' ? null : description.trim(), sort, isUse }`. 422 필드 에러는 `resolveSubmitError`로 표시. 성공 → `onSaved(updated)` + 닫기. `template` 미정의 시 폼 미렌더/비활성.
     - `disablePointerDismissal`, `SelectValue` 라벨(isUse: 사용/미사용).
  2. `DocumentTemplateDeleteDialog` props: `{ open, onOpenChange, template: DocumentTemplateResponse | undefined, onDeleted: () => void }` — `AlertDialog` 확인("문서 템플릿 삭제… 구성 템플릿에서 사용 중이면 삭제할 수 없습니다.") → `DELETE /document-templates/:uid`. `ApiError` `code === 'TEMPLATE_IN_USE'` → 인라인/다이얼로그 에러 문구 `구성 템플릿에서 사용 중이므로 삭제할 수 없습니다.`(닫지 않음). 성공 → `onDeleted()` + 닫기. 기타 에러는 `getErrorMessage` 표시.
- **필수 테스트 (`document-template-dialog.test.tsx` — jsdom `fetchApi` 모킹):**
  1. 메타 수정: 폼 초기값 반영 → 수정 제출 → PATCH URL·본문(`name`·`description`(빈 문자열→null)·`sort`·`isUse`) 단언 → `onSaved` 호출.
  2. 검증: 이름 빈 값 → 인라인 에러·PATCH 미호출; sort 비정수 → 에러.
  3. 422 필드 에러 → 메시지 표시.
  4. 삭제: 확인 → DELETE 호출·`onDeleted` 호출. `TEMPLATE_IN_USE`(409, `ApiError` code) → 지정 문구 표시·`onDeleted` 미호출.
- **검증 명령:**
  ```bash
  pnpm --filter @publix/dtp-layout exec tsc --noEmit
  pnpm --filter @publix/dtp-layout exec vitest run src/components/template/document-template-dialog.test.tsx
  ```
- **완료 기준:** [x] GREEN [x] `@publix/ui` 프리미티브만 사용 [x] `TEMPLATE_IN_USE` 문구 정확.

## WU-T03: `/templates` 라우트 + publisher 내비 + `routeTree`

> **구현 상태:** ✅ 완료 (2026-12-22).

- **목표:** 문서 템플릿 카탈로그 페이지를 추가하고 publisher 내비에 노출한다(결정 P10·P14).
- **선순 조건:** WU-T01, WU-T02, WU-A03.
- **원천 패턴:** `routes/_publisher/compositions.tsx`(URL search zod·`useDebouncedSearch`·`useSaveRouteSearch`·DataTable serverSide·`onRowDoubleClick`), `routes/_publisher/_publisher.tsx` 내비, `lib/template-list-query.ts`(신규).
- **대상 파일:**
  - `[CREATE]` `apps/dtp/layout/src/lib/template-list-query.ts`
  - `[CREATE]` `apps/dtp/layout/src/lib/template-list-query.test.ts`
  - `[CREATE]` `apps/dtp/layout/src/routes/_publisher/templates.tsx`
  - `[MODIFY]` `apps/dtp/layout/src/routes/_publisher.tsx` — 내비 항목 추가(미커밋 admin 내비 제거 보존)
  - `[MODIFY]` `apps/dtp/layout/src/routeTree.gen.ts` — TanStack Router 플러그인 재생성 결과
- **구현 명세:**
  1. `lib/template-list-query.ts` (순수, 테스트 대상):
     ```ts
     export const buildDocumentTemplateListQuery = (params: {
       search: string; page: number; limit: number; titleUid?: string;
     }): string => buildQueryString({
       page: params.page,
       limit: params.limit,
       ...(params.search !== '' && { search: params.search }),
       ...(params.titleUid !== undefined ? { titleUid: params.titleUid } : { scope: 'all' }),
     });
     ```
     - `titleUid` 있으면 기존 `?titleUid=`(공용+해당 타이틀), 없으면 `?scope=all`(전 출판물 가시 범위).
  2. 라우트 `templates.tsx`:
     - search schema: `z.object({ search: z.string().default('').catch(''), page: z.coerce.number().int().min(1).default(1).catch(1), limit: z.coerce.number().int().min(1).max(100).default(20).catch(20), titleUid: z.string().uuid().optional().catch(undefined) })`.
     - `useSaveRouteSearch()`; `useDebouncedSearch`로 `search` 변경 시 `navigate({ to: '/templates', search: { search: next, page: 1, limit, ...(titleUid !== undefined && { titleUid }) } })`.
     - 데이터 로드: `fetchApi<DocumentTemplateListResponse>('/document-templates?' + buildDocumentTemplateListQuery(...))`; `GET /titles?mine=true` → `TitleListResponse` → `titleNames` Map.
     - 헤더: h1 `문서 템플릿`; `titleUid` 있으면 안내 배지 `출판물: <명> 범위` + "전체 보기" 버튼(`navigate({ to: '/templates', search: { search: '', page: 1, limit: 20 } })` — titleUid 제거).
     - 툴바: T04/T05의 생성 액션 컴포넌트 자리(본 WU에서는 빈 컨테이너 또는 미배치; T04에서 삽입).
     - `createColumns({ titleLabel }, { onAuthor, onEdit, onDelete })`, `onAuthor` → `navigate({ to: '/template-editor/$templateUid', params: { templateUid } })`; `onEdit` → editing state; `onDelete` → deleting state. `DataTable` 서버 페이지네이션·`onRowDoubleClick` → 편집.
     - 다이얼로그: `DocumentTemplateMetadataDialog`(onSaved refresh), `DocumentTemplateDeleteDialog`(onDeleted refresh).
     - 에러 배너·truncated 안내는 기존 페이지 관례 준수.
  3. 내비(`_publisher.tsx`): `{ label: '문서 템플릿', icon: LayoutTemplate, to: '/templates' }` 추가(lucide `LayoutTemplate` import 확인; 저장소 lucide 버전에 없으면 `FileText`로 대체하고 보고). **기존 미커밋 admin 내비 제거 변경 보존.**
  4. `routeTree.gen.ts` 재생성: `pnpm --filter @publix/dtp-layout dev` 단기 기동(또는 승인된 build). `src/routeTree.gen.ts`에 `/templates` 라우트 반영 확인.
- **필수 테스트 (`template-list-query.test.ts`):**
  1. `titleUid` 있음 → query에 `titleUid` 포함·`scope` 부재.
  2. `titleUid` 없음 → `scope=all` 포함.
  3. `search` 빈 문자열 → query에 `search` 부재; 값 있으면 포함. `page`/`limit` 포함.
  - 페이지 라우트 자체는 저장소 관례상 단위 테스트 없음(타입체크 + 수동 QA + G02 E2E).
- **검증 명령:**
  ```bash
  pnpm --filter @publix/dtp-layout exec tsc --noEmit
  pnpm --filter @publix/dtp-layout exec vitest run src/lib/template-list-query.test.ts src/components/template/columns.test.tsx src/components/template/document-template-dialog.test.tsx
  ```
- **완료 기준:** [x] GREEN [x] `/templates` 라우트·내비 반영 [x] `routeTree.gen.ts` 최신 [x] `_publisher.tsx` 미커밋 변경 보존.

## WU-T04: "새 템플릿 — 용지 규격" 진입 + `TemplateCreateActions`

> **구현 상태:** ✅ 완료 (2026-12-22).

- **목표:** `/templates`에서 용지 규격 다이얼로그로 새 템플릿을 생성하고 작성 화면으로 이어지는 진입을 만든다(결정 P8).
- **선순 조건:** WU-T03, WU-H02.
- **원천 패턴:** `components/template/create-template-from-spec-dialogs.tsx`, `initialize-wizard-dialog.tsx`의 `handleSpecTemplateCreated`, `components/title/publisher-columns.tsx` 툴바.
- **대상 파일:**
  - `[CREATE]` `apps/dtp/layout/src/components/template/template-create-actions.tsx`
  - `[MODIFY]` `apps/dtp/layout/src/components/template/index.ts` — `export * from './template-create-actions';`
  - `[MODIFY]` `apps/dtp/layout/src/routes/_publisher/templates.tsx` — 툴바에 컴포넌트 배치
  - `[CREATE]` `apps/dtp/layout/src/components/template/template-create-actions.test.tsx`
- **구현 명세:**
  1. 컴포넌트 계약:
     ```ts
     export type TemplateCreateActionsProps = {
       titles: readonly SaveAsTemplateTitleOption[];
       onCreated: (template: DocumentTemplateResponse) => void;
       onOpenTemplateEditor: (template: DocumentTemplateResponse) => void;
     };
     ```
     - 버튼 "새 템플릿 — 용지 규격" → `specOpen` state → `CreateTemplateFromSpecDialogs` 렌더(props: `specOpen`, `onSpecOpenChange`, `titleUid=""`, `defaultScope="company"`, `titleOptions={titles}`, `initialName` 미지정, `onCreated`, `createdActions={(template) => <Button ... onClick={() => onOpenTemplateEditor(template)}>작성 화면에서 열기</Button>}`).
     - (T05에서 "새 템플릿 — 기존 문서에서" 버튼·다이얼로그를 같은 컴포넌트에 추가)
  2. 페이지 `templates.tsx`: `<TemplateCreateActions titles={titleOptions} onCreated={() => void refreshData()} onOpenTemplateEditor={(t) => void navigate({ to: '/template-editor/$templateUid', params: { templateUid: t.uid } })} />` 배치.
     - `titleOptions` = `/titles?mine=true` 결과 `{ uid, name }` 매핑.
- **필수 테스트 (`template-create-actions.test.tsx` — jsdom fetch 모킹):**
  1. "새 템플릿 — 용지 규격" 클릭 → `PaperSpecDialog` 노출 → 규격 확정 → `SaveAsTemplateDialog`에 `titleOptions`(출판물 Select)·`createdActions` 전달.
  2. 저장 성공 → `onCreated` 호출 + "작성 화면에서 열기" 클릭 → `onOpenTemplateEditor(created)` 호출.
  3. 출판물 선택(`titleOptions`) → payload `titleUid` 정확(업체 공용은 null).
- **검증 명령:**
  ```bash
  pnpm --filter @publix/dtp-layout exec tsc --noEmit
  pnpm --filter @publix/dtp-layout exec vitest run src/components/template/template-create-actions.test.tsx
  ```
- **완료 기준:** [x] GREEN [x] 생성→작성 화면 경로 연결 [x] `CreateTemplateFromSpecDialogs`/`SaveAsTemplateDialog` 재사용(중복 0).

## WU-T05: "새 템플릿 — 기존 문서에서" 진입

> **구현 상태:** ✅ 완료 (2026-12-22).

- **목표:** 발행본 문서를 선택해 그 내용으로 문서 템플릿을 생성하는 진입을 만든다(결정 P8).
- **선순 조건:** WU-T03, WU-H02.
- **원천 패턴:** `components/template/save-as-template-dialog.tsx`, `components/document/document-dialog.tsx`(Select 라벨), `lib/book/source-document-template.ts`(H04 헬퍼 재사용), `@publix/core` `fetchApi`/`buildQueryString`.
- **대상 파일:**
  - `[CREATE]` `apps/dtp/layout/src/components/template/create-template-from-document-dialog.tsx`
  - `[MODIFY]` `apps/dtp/layout/src/components/template/template-create-actions.tsx` — 버튼·다이얼로그 추가
  - `[MODIFY]` `apps/dtp/layout/src/components/template/index.ts`
  - `[CREATE]` `apps/dtp/layout/src/components/template/create-template-from-document-dialog.test.tsx`
- **구현 명세:**
  1. `CreateTemplateFromDocumentDialog` props: `{ open, onOpenChange, titles: readonly SaveAsTemplateTitleOption[], onCreated: (template) => void, onOpenTemplateEditor: (template) => void }`.
     - 파생 조회: 출판물(`titles` prop, 외부에서 전달 — 추가 조회 없음) → 발행본(`GET /editions?titleUid=<uid>&page=1&limit=100` — title 변경 시 조회, 초기화) → 문서(`GET /documents?editionUid=<uid>&page=1&limit=100` — edition 변경 시 조회, 초기화). 모든 Select는 `SelectValue` children 함수 라벨(`RULES.md#select`).
     - 문서 선택 후 "이 문서로 템플릿 만들기" 버튼 활성 → 클릭 시 `loadSourceDocumentTemplateData(documentUid)`(H04 헬퍼 재사용 — `/documents/:uid` + `/content`) 호출 → 성공 시 `SaveAsTemplateDialog` 오픈(props: `data`, `titleOptions={titles}`, `defaultTitleUid=선택 titleUid`, `defaultScope="title"`, `initialName=문서 제목`, `onCreated`, `createdActions` "작성 화면에서 열기").
     - 로딩/에러 상태 인라인 표시(목록·내용 조회 실패 시 에러 문구).
  2. `TemplateCreateActions`에 버튼 "새 템플릿 — 기존 문서에서" + 위 다이얼로그 렌더.
- **필수 테스트 (`create-template-from-document-dialog.test.tsx` — jsdom fetch 모킹):**
  1. 출판물 선택 → `/editions?...` 호출 → 발행본 옵션 라벨; 발행본 선택 → `/documents?...` 호출 → 문서 옵션 라벨.
  2. 문서 선택·확정 → `/documents/:uid` + `/documents/:uid/content` 호출 → `SaveAsTemplateDialog` 초기값(문서명·defaultTitleUid·titleOptions) 반영.
  3. 저장 제출 → `POST /document-templates` payload `titleUid=선택 출판물`, `data`에 `_editorMetadata` 미포함.
  4. 선택 미완료 → 확정 버튼 disabled. 로드 실패 → 에러 표시.
- **검증 명령:**
  ```bash
  pnpm --filter @publix/dtp-layout exec tsc --noEmit
  pnpm --filter @publix/dtp-layout exec vitest run src/components/template/create-template-from-document-dialog.test.tsx src/components/template/template-create-actions.test.tsx
  ```
- **완료 기준:** [x] GREEN [x] `loadSourceDocumentTemplateData` 재사용(중복 0) [x] `SelectValue` 라벨 규칙.

---

# Phase C — 문서 템플릿 작성 캔버스 `/template-editor/$templateUid` (apps/dtp/layout)

> **구현 상태:** ✅ WU-C01 ~ WU-C04 완료 (2026-12-22). 검증 기록은 부록 D.7.

## WU-C01: `buildTemplateEditorPanels` + 기본 탭

> **구현 상태:** ✅ 완료 (2026-12-22).

- **목표:** 템플릿 작성 화면용 패널 목록(내장 패널 중 `book` 제외, 호스트 패널 제외)을 단일 헬퍼로 만든다(결정 P7).
- **선순 조건:** WU-EN03.
- **원천 패턴:** `apps/dtp/layout/src/components/panels/panel-registrations.ts`(`BUILTIN_PANELS` 소비), `panel-registrations.test.ts`.
- **대상 파일:**
  - `[MODIFY]` `apps/dtp/layout/src/components/panels/panel-registrations.ts`
  - `[MODIFY]` `apps/dtp/layout/src/components/panels/panel-registrations.test.ts`
- **구현 명세:**
  ```ts
  const TEMPLATE_EDITOR_EXCLUDED_PANEL_KEYS: readonly string[] = ['book'];

  /**
   * 문서 템플릿 작성 화면용 사이드바 패널 — 내장 패널 중 book 제외.
   * 템플릿은 Edition/Document/Book 스코프가 없으므로 호스트 패널(기사·화상)은 포함하지 않는다.
   */
  export const buildTemplateEditorPanels = (): PanelRegistration[] =>
    BUILTIN_PANELS.filter((panel) => !TEMPLATE_EDITOR_EXCLUDED_PANEL_KEYS.includes(panel.key));

  export const buildTemplateEditorDefaultTab = (): string => 'page';
  ```
- **필수 테스트 (`panel-registrations.test.ts`):**
  1. `buildTemplateEditorPanels()` 키 목록 = `BUILTIN_PANELS`에서 `book` 제외(`page`/`frame`/`frame-props`/`style`/`preflight`/`index`/`cross-references`)·호스트 패널(`article`/`image`) 미포함.
  2. 기본 탭 `'page'`.
  3. 기존 `buildEditorPanels` 테스트 무회귀.
- **검증 명령:**
  ```bash
  pnpm --filter @publix/dtp-layout exec tsc --noEmit
  pnpm --filter @publix/dtp-layout exec vitest run src/components/panels/panel-registrations.test.ts
  ```
- **완료 기준:** [x] GREEN [x] `BUILTIN_PANELS` 재사용(복제 0) [x] book 제외 이유 JSDoc 명시.

## WU-C02: `lib/book/load-template-for-editor.ts`

> **구현 상태:** ✅ 완료 (2026-12-22).

- **목표:** 작성 라우트가 템플릿 메타 + 콘텐츠를 병렬 로드하는 테스트 가능한 헬퍼를 만든다.
- **선순 조건:** WU-A03.
- **원천 패턴:** `apps/dtp/layout/src/lib/book/api-book-adapter.ts`의 `fetchApi` 사용·404 처리 패턴, `lib/book/index.ts` barrel.
- **대상 파일:**
  - `[CREATE]` `apps/dtp/layout/src/lib/book/load-template-for-editor.ts`
  - `[MODIFY]` `apps/dtp/layout/src/lib/book/index.ts` — `export { loadTemplateForEditor } from './load-template-for-editor';` + 타입 export
  - `[CREATE]` `apps/dtp/layout/src/lib/book/load-template-for-editor.test.ts`
- **구현 명세:**
  ```ts
  export type TemplateEditorSource = {
    template: DocumentTemplateResponse;
    data: Record<string, unknown>;
  };
  /** 템플릿 메타+콘텐츠를 병렬 로드한다. 어느 한쪽이라도 없으면(404) null. */
  export const loadTemplateForEditor = async (
    templateUid: string,
  ): Promise<TemplateEditorSource | null> => {
    const encoded = encodeURIComponent(templateUid);
    const [template, content] = await Promise.all([
      fetchApi<DocumentTemplateResponse>(`/document-templates/${encoded}`),
      fetchApi<DocumentTemplateContentResponse>(`/document-templates/${encoded}/content`),
    ]);
    if (template === undefined || content === undefined) return null;
    return { template, data: content.data };
  };
  ```
- **필수 테스트 (`load-template-for-editor.test.ts` — fetch mock):**
  1. 정상: 두 URL 호출·`{ template, data }` 반환.
  2. 메타 404(undefined) 또는 content 404 → `null`.
  3. 403(`ApiError`) 전파(호출부에서 오류 표시).
- **검증 명령:**
  ```bash
  pnpm --filter @publix/dtp-layout exec tsc --noEmit
  pnpm --filter @publix/dtp-layout exec vitest run src/lib/book/load-template-for-editor.test.ts
  ```
- **완료 기준:** [x] GREEN [x] 응답 타입은 `@publix/dtp-dto` import(DTO 로컬 정의 0).

## WU-C03: `template-editor.$templateUid.tsx` 작성 라우트

> **구현 상태:** ✅ 완료 (2026-12-22).

- **목표:** 문서 템플릿 `DocumentData`를 편집해 저장하는 풀스크린 작성 캔버스를 만든다(결정 P6·P7·P9·P14).
- **선순 조건:** WU-C01, WU-C02.
- **원천 패턴:** `routes/editor.$documentUid.tsx`(AppShell·UnitProvider·LayoutEditor 사용·리소스 스코프·cleanup·`SaveAsTemplateDialog`/`stripEditorMetadata`), `lib/book/load-template-for-editor.ts`, `components/panels/panel-registrations.ts`.
- **대상 파일:**
  - `[CREATE]` `apps/dtp/layout/src/routes/template-editor.$templateUid.tsx`
  - `[MODIFY]` `apps/dtp/layout/src/routeTree.gen.ts` — 플러그인 재생성
- **구현 명세:**
  1. 라우트: `export const Route = createFileRoute('/template-editor/$templateUid')({ beforeLoad: editor 라우트와 동일 인증 리다이렉트, component: TemplateEditorPage })`.
  2. 상태: `source: TemplateEditorSource | null`, `titleName: string`, `loading`, `error`, `saving`, `dirty`, `backConfirmOpen`.
  3. 로드 effect: `loadTemplateForEditor(templateUid)` → null → `error='템플릿을 찾을 수 없습니다.'`; 성공 시 `source` 설정 + `setLayoutResourceTitleUid(source.template.titleUid)` + (titleUid 있으면) `GET /titles/:uid`로 titleName 조회(실패 시 무시). cleanup: `setLayoutResourceTitleUid(null)`, `releaseAssetImageCache()`.
  4. 렌더:
     - `UnitProvider companyUid={user?.companyUid ?? ''}` + 풀스크린 `SidebarProvider`/`TooltipProvider`/`AppShell`(그룹: [뒤로] [저장] — 저장 버튼은 `!dirty || saving` 비활성; 기존 편집기 헤더 관례).
     - 헤더 정보: 템플릿명(`source.template.name`), 범위(`업체 공용` 또는 `출판물: ${titleName}`, `source.template.titleUid === null`), 수정일(`formatDate(updatedAt)`), 안내 문구 "동시 편집 시 마지막 저장이 우선합니다(LWW)." + `dirty` 시 "저장되지 않은 변경".
     - `LayoutEditor`:
       ```tsx
       <LayoutEditor
         key={templateUid}
         ref={editorRef}
         initialPageData={source.data as DocumentData}
         features={{ ...DTP_PROFILE, book: false }}
         role="layout"
         layoutSessionLayoutUid={templateUid}
         panels={buildTemplateEditorPanels()}
         defaultSidebarTab={buildTemplateEditorDefaultTab()}
         onDirtyChange={() => setDirty(true)}
       />
       ```
       - `bookAdapter`·`EditorContextProvider`·`resolvePlaceGunItem` 미제공(호스트 패널 미사용 — 결정 P7). `EditorContextProvider` 없이 렌더 가능해야 함(호스트 패널 미포함이므로).
  5. 저장: `const data = editorRef.current?.getPageData(); if (!data) return;` → `const payload = stripEditorMetadata(data as unknown as Record<string, unknown>);` → `PUT /document-templates/:uid/content { data: payload }` → 성공 시 `saving=false`, `dirty=false`, 상태 메시지 "저장되었습니다"; 실패 시 `getErrorMessage`(403은 PLANNER 권한 안내 포함) 배너.
  6. 뒤로: `dirty`면 `AlertDialog`("저장하지 않은 변경이 있습니다. 저장하지 않고 이동할까요?") `[계속 편집]`/`[저장하지 않고 나가기]` → `navigate({ to: '/templates' })`; 아니면 즉시 이동.
  7. `routeTree.gen.ts` 재생성(dev 기동 또는 승인 build).
- **필수 테스트:** 라우트 자체는 저장소 관례상 단위 테스트 없음. WU-C01·C02 헬퍼 테스트 + `tsc --noEmit` + 수동 QA 체크리스트(아래) + G02 E2E.
  - 완료 기준 체크리스트(수동): 템플릿 로드·스타일/마스터 편집·저장 후 재열기 반영·뒤로 가드·book 탭 미노출·기사/화상 탭 미노출·403 표시.
- **검증 명령:**
  ```bash
  pnpm --filter @publix/dtp-layout exec tsc --noEmit
  pnpm --filter @publix/dtp-layout exec vitest run src/components/panels/panel-registrations.test.ts src/lib/book/load-template-for-editor.test.ts
  ```
- **완료 기준:** [x] 타입체크·헬퍼 테스트 GREEN [x] `routeTree.gen.ts`에 라우트 반영 [x] `layout-element`·`layout-editor` 추가 수정 0 [x] `_editorMetadata` 제거 저장 [x] LWW 안내 표시.

## WU-C04: 발행본 화면 진입(문서 행 템플릿 저장 + 헤더 링크)

> **구현 상태:** ✅ 완료 (2026-12-22).

- **목표:** 출판물 편집 흐름(`/editions/$titleUid`)에서 템플릿 저장과 카탈로그 진입을 제공한다(결정 P10·진입점 지도 §4.4).
- **선순 조건:** WU-H02, WU-C03.
- **원천 패턴:** `routes/_publisher/editions.$titleUid.tsx`(헤더 234~248행·문서 행 300~322행·`DocumentDialog`·`refreshData`), `components/template/save-as-template-dialog.tsx`, `lib/book/source-document-template.ts`(H04 헬퍼 재사용).
- **대상 파일:**
  - `[MODIFY]` `apps/dtp/layout/src/routes/_publisher/editions.$titleUid.tsx`
- **구현 명세:**
  1. 헤더: 발행본 추가 버튼 옆에 `<Button size="sm" variant="outline" onClick={() => void navigate({ to: '/templates', search: { search: '', page: 1, limit: 20, titleUid } })}>문서 템플릿</Button>`.
  2. 문서 행(`docs.map` `<li>`)에 버튼 추가: `편집기 열기` 옆 `<Button size="sm" variant="outline" disabled={...loading} onClick={() => void handleOpenSaveTemplate(doc)}>템플릿으로 저장</Button>`.
  3. `handleOpenSaveTemplate(doc: DocumentResponse)`:
     - `loadSourceDocumentTemplateData(doc.uid)`(H04 헬퍼 재사용) → null이면 `error` 배너 "문서 내용을 불러올 수 없습니다."
     - 상태: `templateData`/`templateInitialName=doc.title`/`templateOpen=true`.
     - `<SaveAsTemplateDialog open={templateOpen} onOpenChange={setTemplateOpen} data={templateData} titleUid={titleUid} defaultScope="title" initialName={templateInitialName} onCreated={() => undefined} createdActions={(created) => <Button ... onClick={() => void navigate({ to: '/template-editor/$templateUid', params: { templateUid: created.uid } })}>작성 화면에서 열기</Button>} />` 렌더.
  4. 로딩 중 중복 클릭 방지(행 단위 로딩 상태 또는 전역 `templateLoading`).
- **필수 테스트:** 라우트 페이지 단위 테스트 없음(저장소 관례). H04 헬퍼 테스트 + H02 다이얼로그 테스트로 로직 검증 + 타입체크 + 수동 QA(헤더 링크 이동·문서 행 다이얼로그·생성 후 작성 화면 이동) + G02 E2E(선택).
- **검증 명령:**
  ```bash
  pnpm --filter @publix/dtp-layout exec tsc --noEmit
  pnpm --filter @publix/dtp-layout exec vitest run src/lib/book/source-document-template.test.ts src/components/template/
  ```
- **완료 기준:** [x] 타입체크 GREEN [x] 헬퍼/다이얼로그 테스트 GREEN [x] `loadSourceDocumentTemplateData` 재사용(중복 0) [x] `_editorMetadata` 제거(다이얼로그 내).

---

# Phase W — 승인 전 전이 경고 (apps/dtp/layout)

> **구현 상태:** ✅ WU-W01 · WU-W02 완료 (2026-12-22). 검증 기록은 부록 D.7.

## WU-W01: `lib/book/edition-book-drift.ts`

> **구현 상태:** ✅ 완료 (2026-12-22).

- **목표:** 발행본의 모든 북에 대해 저장본 기준 동기화 드리프트를 수집·요약하는 헬퍼를 만든다(§4.6).
- **선순 조건:** WU-EN02, WU-S01, WU-A03, WU-H01(`toBookData` export).
- **원천 패턴:** `api-book-adapter.ts` `toBookData`·`buildDocumentStatus`, `lib/book/index.ts` barrel, `detectBookSyncDrift`·`summarizeBookSyncDrift`·`resolveEffectiveBookSyncOptions`.
- **대상 파일:**
  - `[MODIFY]` `apps/dtp/layout/src/lib/book/api-book-adapter.ts` — `toBookData`를 `export const`로 공개(내부 사용 유지)
  - `[MODIFY]` `apps/dtp/layout/src/lib/book/index.ts` — `export { toBookData } from './api-book-adapter';` + 신규 모듈 export
  - `[CREATE]` `apps/dtp/layout/src/lib/book/edition-book-drift.ts`
  - `[CREATE]` `apps/dtp/layout/src/lib/book/edition-book-drift.test.ts`
- **구현 명세:**
  ```ts
  export type EditionBookDriftBook = {
    bookUid: string;
    bookName: string;
    lines: readonly BookSyncDriftLine[];
  };
  export type EditionBookSyncDriftSummary = {
    books: readonly EditionBookDriftBook[];
    driftedCount: number;   // books의 lines 총합
  };

  /**
   * 발행본의 저장본 기준 북 동기화 드리프트를 수집한다.
   * - GET /books?editionUid= → 각 북 GET /books/:uid(상세) → 문서별 GET /documents/:uid/content(저장본)
   * - 문서 로드 실패/404는 스킵(해당 문서는 드리프트 판정 대상 제외)
   * - 북 없음/문서 없음/소스 문서 누락 → 빈 요약
   */
  export const collectEditionBookSyncDrift = async (
    editionUid: string,
  ): Promise<EditionBookSyncDriftSummary> => { /* ... */ };
  ```
  - 구현: `fetchApi<BookListResponse>('/books' + buildQueryString({ editionUid }))` → 각 `BookSummaryResponse`에 대해 `fetchApi<BookDetailResponse>('/books/:uid')` → `toBookData(detail)` → `detail.documents` 순회 `GET /documents/:uid/content` 성공 건을 `Map<string, DocumentData>`로(실패는 try/catch로 스킵) → `detectBookSyncDrift(bookData, docsById, resolveEffectiveBookSyncOptions(bookData.syncOptions))` → `summarizeBookSyncDrift(drift, titleById)`(titleById는 `detail.documents`의 documentUid→title) → `lines.length > 0`인 북만 `books`에 추가.
  - `driftedCount` = 모든 `books[].lines.length` 합. 북이 없으면 `{ books: [], driftedCount: 0 }`.
- **필수 테스트 (`edition-book-drift.test.ts` — fetch mock):**
  1. 북 1개·문서 2개(소스/대상) 스타일 불일치 → `books[0].lines[0].documentTitle`·`items`·`driftedCount=1`.
  2. 다중 북(2개) 각 드리프트 → books 순서·driftedCount 합산.
  3. 드리프트 없음/소스 문서 콘텐츠 404(스킵) → 빈 요약.
  4. 북 목록 빈 응답 → 빈 요약.
  5. `syncOptions` 비활성 카테고리는 드리프트에서 제외(overlay 해석 경유).
  6. 대상 문서 content 조회 실패 → 스킵(다른 문서 결과 유지).
- **검증 명령:**
  ```bash
  pnpm --filter @publix/dtp-layout exec tsc --noEmit
  pnpm --filter @publix/dtp-layout exec vitest run src/lib/book/edition-book-drift.test.ts
  ```
- **완료 기준:** [x] GREEN [x] `toBookData` 단일 소스 재사용(변환 중복 0) [x] 저장본 기준(C-7-2) [x] 드리프트 판정 재구현 0.

## WU-W02: `EditionStatusDialog` 비차단 경고 + 발행본 페이지 배선

> **구현 상태:** ✅ 완료 (2026-12-22).

- **목표:** `DRAFT→IN_REVIEW`·`IN_REVIEW→APPROVED` 전이 시 동기화 드리프트를 비차단 경고로 표시한다(결정 P4·§4.6).
- **선순 조건:** WU-W01.
- **원천 패턴:** `components/edition/edition-dialog.tsx` `EditionStatusDialog`(744~870행), `routes/_publisher/editions.$titleUid.tsx` `handleStatusChange`·`statusEdition` 배선, `components/edition/edition-dialog.test.ts`(기존 테스트 유지).
- **대상 파일:**
  - `[MODIFY]` `apps/dtp/layout/src/components/edition/edition-dialog.tsx`
  - `[CREATE]` `apps/dtp/layout/src/components/edition/edition-status-dialog.test.tsx` (렌더 테스트 — 기존 `edition-dialog.test.ts`가 순수 로직 테스트면 유지)
  - `[MODIFY]` `apps/dtp/layout/src/routes/_publisher/editions.$titleUid.tsx` — `checkSyncDrift` prop 전달
- **구현 명세:**
  1. `EditionStatusDialogProps`에 선택 prop 추가:
     ```ts
     checkSyncDrift?: (
       edition: EditionResponse,
       to: EditionStatus,
     ) => Promise<EditionBookSyncDriftSummary | null>;
     ```
     타입 import: `import type { EditionBookSyncDriftSummary } from '@/lib/book';`(lib/book barrel에서 타입 export).
  2. 내부 상태: `phase: 'form' | 'checking' | 'warned' | 'check-error'`, `warning: EditionBookSyncDriftSummary | null`. `open` 변경 시·`target` 변경 시 `phase='form'`, `warning=null`으로 초기화.
  3. 제출 흐름(`handleSubmit`):
     - 기존 검증(edition/target 없음) 유지.
     - `phase === 'form'`이고 `checkSyncDrift` 제공이며 `target === 'IN_REVIEW' || target === 'APPROVED'`이면: `phase='checking'` → `await checkSyncDrift(edition, target)`.
       - 예외 → `phase='check-error'` (제출 미실행).
       - 결과가 `null` 또는 `driftedCount === 0` → 실제 제출 진행(`submitTo()`).
       - `driftedCount > 0` → `warning=result`, `phase='warned'` (제출 미실행, 경고 표시).
     - 그 외(`phase === 'warned' | 'check-error'` 또는 대상 상태가 아님) → `submitTo()`.
     - `submitTo()`: 기존 `onSubmit(edition, target)`·성공 시 닫기·에러 처리 로직 그대로.
  4. UI:
     - `phase === 'checking'`: 설명 영역/버튼 라벨 "확인 중...", 제출 버튼 disabled.
     - `phase === 'warned'`: 경고 패널(`data-edition-sync-drift-warning`) — 안내 "스타일 동기화가 필요한 문서가 있습니다. 비차단 안내이며, 계속 상태 변경하면 진행합니다." + `warning.books.map(book => <section>{book.bookName}: <ul>{lines.map(l => `${l.documentTitle}: ${formatBookSyncDriftItems(l.items)}`)}</ul></section>)`. 제출 버튼 라벨 "계속 상태 변경".
     - `phase === 'check-error'`: `role="status"` "동기화 상태를 확인할 수 없습니다. 계속 진행할 수 있습니다." + 제출 버튼 라벨 "계속 상태 변경".
     - 취소(DialogClose): 기존처럼 닫기(상태 초기화는 open/target effect).
  5. 페이지 배선(`editions.$titleUid.tsx`): `<EditionStatusDialog ... checkSyncDrift={(edition) => collectEditionBookSyncDrift(edition.uid)} />` (`collectEditionBookSyncDrift` import from `@/lib/book`).
- **필수 테스트 (`edition-status-dialog.test.tsx` — jsdom):**
  1. `checkSyncDrift` 미제공 → 기존처럼 제출 시 `onSubmit` 1회 호출.
  2. `target='IN_REVIEW'`, 드리프트 없음(`{books:[],driftedCount:0}`) → `checkSyncDrift` 호출·즉시 `onSubmit` 호출.
  3. `target='IN_REVIEW'`, 드리프트 있음 → 경고 패널·북명·문서명·항목 문구 표시, `onSubmit` 미호출; "계속 상태 변경" 클릭 → `onSubmit` 1회 호출.
  4. `checkSyncDrift` throw → 확인 실패 안내·`onSubmit` 미호출; "계속 상태 변경" → `onSubmit` 호출.
  5. `target='DRAFT'`(전이 `IN_REVIEW→DRAFT`) → `checkSyncDrift` 미호출·즉시 제출. `target='APPROVED'`는 검사 대상.
  6. `checking` 중 제출 버튼 disabled.
- **검증 명령:**
  ```bash
  pnpm --filter @publix/dtp-layout exec tsc --noEmit
  pnpm --filter @publix/dtp-layout exec vitest run src/components/edition/edition-status-dialog.test.tsx src/components/edition/edition-dialog.test.ts
  ```
- **완료 기준:** [x] GREEN [x] 비차단(계속 진행 항상 가능) [x] `SelectValue` 라벨 규칙 유지 [x] 기존 다이얼로그 테스트 무회귀.

---

# Phase G — 통합 게이트

> **구현 상태:** ✅ WU-G01 실행·기록 완료 — 독립 검증(D.8)까지 포함해 전 게이트 GREEN(기존 DB 제약 이슈는 D.8 ENV-1로 해소) · ⬜ WU-G02(선택)는 E2E 환경 미충족으로 미실행. 검증 기록은 부록 D.7·D.8.

## WU-G01: 전체 게이트 + 문서 동기화 확인

> **구현 상태:** ✅ 완료 (2026-12-22). 게이트 실행 결과는 부록 D.7, 독립 검증·잔여 이슈 해소는 부록 D.8 참조.

- **목표:** 전 워크스페이스 타입체크·테스트·CTS 무회귀·하드 제약을 확인하고 문서 동기화 상태를 검증한다.
- **선순 조건:** 전체 WU 완료.
- **대상 파일:** 검증·기록 대상(코드 수정이 발견되면 해당 WU로 되돌아가 수정한다).
- **구현 명세(게이트 순서):**
  1. 타입체크: `pnpm -r typecheck`.
  2. 테스트: `pnpm -r --workspace-concurrency=1 test`(DB 있는 환경 — `DTP_DATABASE_URL` 적용·기존 마이그레이션 상태; 신규 마이그레이션 0건).
  3. CTS 무회귀: `pnpm --filter @publix/cts-layout exec tsc --noEmit` + `pnpm --filter @publix/cts-layout exec vitest run`; `pnpm --filter @publix/cts-api exec tsc --noEmit`.
  4. E2E(환경 가능 시): `pnpm test:e2e:dtp`(기존 10 + 신규 있다면 포함), `pnpm test:e2e`(CTS 49/49).
  5. 문서 동기화 체크리스트:
     - `apps/dtp/api/ENDPOINT.md`: A02 게이트 문구 갱신 + A03 2행 추가 확인, 부록 B와 100% 대조.
     - `packages/dtp/db/docs/db-schema.md`: 스키마 변경 0건 — 수정 없음 확인.
     - `apps/dtp/layout/src/routeTree.gen.ts`: `/templates`·`/template-editor/$templateUid` 반영 확인.
     - `packages/layout-element/dist`: 스탬프 최신(`check-dist-stamp`) 확인.
     - `git status --short`: 의도 파일 외 변경 0; §1.6 미커밋 3건 보존 확인.
  6. 하드 제약 확인:
     ```bash
     git diff --stat -- apps/cts packages/cts apps/dtp/pdf-gen   # 0
     git status --short -- packages/layout-element                # src/engine/book-sync.ts, book-sync-drift.test.ts, dist만
     git status --short -- packages/dtp/db/prisma/migrations      # 0(신규 마이그레이션 없음)
     ```
- **필수 테스트:** 없음(게이트 실행). 실패 항목은 원인 WU에서 수정 후 재실행.
- **완료 기준:** [x] 모든 게이트 GREEN [x] 체크리스트 통과 [x] 결과를 부록 D에 기록.

## WU-G02 (선택): E2E 시나리오 `book-sync-template-flow`

> **구현 상태:** ⬜ 미실행 (선택 — E2E 환경 미충족).

- **목표:** 북 드리프트·동기화 후 출력·템플릿 카탈로그/작성·북 새 문서 템플릿 경로의 전 스택 통합 검증을 추가한다.
- **선순 조건:** WU-G01. **환경:** `e2e/dtp/README.md` Prerequisites(DB·API 3100·pdf-gen·layout 5273·system 5274·`layout-element` build) 충족 시 실행.
- **대상 파일:**
  - `[CREATE]` `e2e/dtp/tests/book-sync-template-flow.spec.ts`
  - `[MODIFY]` `e2e/dtp/README.md` — 시나리오 표 9행 추가·Last recorded run 갱신
- **구현 명세(시나리오):**
  1. PLANNER 시드 로그인 → 발행본/문서 2개(동일 템플릿) → 초기화 마법사로 Book 생성(또는 기존 북) → 편집기 열기 → 북 패널 표시.
  2. 스타일 소스 문서에서 스타일 정의 변경 후 저장 → 북 패널 툴바 "템플릿으로 저장" → `SaveAsTemplateDialog` 제출 → `/templates`에서 새 템플릿 확인 → "작성" → `/template-editor/$templateUid` 로드·저장.
  3. 북 패널 "동기화 필요" 배지 표시 → "PDF 내보내기"(DRAFT proof) → `BookSyncDriftConfirmDialog` → "동기화 후 출력" → 대상 문서 스타일이 소스와 일치(API/편집기 확인).
  4. 북 패널 "문서 추가" → 새 문서 모드 → 템플릿 선택 → 추가 → 생성 문서 `GET /documents/:uid/content`가 템플릿 저장 시점 데이터와 바이트(JSON) 일치.
  5. `/editions/$titleUid` 헤더 "문서 템플릿" 링크·문서 행 "템플릿으로 저장" 진입 동작 확인.
- **필수 테스트:** E2E 스펙 자체.
- **검증 명령:**
  ```bash
  pnpm test:e2e:dtp
  ```
- **완료 기준:** [x] 스펙 GREEN [x] `README.md` 표·기록 갱신 [x] 기존 10 시나리오 무회귀.

---

## 부록 A — 에러코드

**신규 에러코드 0건.** 기존 코드 재사용만 한다(`packages/core/src/lib/error-codes.ts` 무수정).

| 코드 | 상태 | 의미 | 사용 지점 |
| --- | --- | --- | --- |
| `ROLE_DENIED` | 403 | 타이틀/회사 역할 없음 | `assertTitleAnyRole`(A02), `assertTitleRole`(기존), `assertCompanyPlanner`(기존) |
| `NOT_FOUND` | 404 | 템플릿/문서/타이틀 없음·타회사 | 템플릿 `loadOwned`·`getContent`(A03), 문서 로더 |
| `VALIDATION_ERROR` | 422 | 입력 검증 실패 | `scope='all'`+`titleUid` 동시(A01/A03), DTO 검증, 새 문서 `documentTemplateUid` 누락(서버 기존) |
| `TEMPLATE_IN_USE` | 409 | 구성 템플릿이 문서 템플릿 참조 중 삭제 불가 | `DELETE /document-templates/:uid`(기존), T02 UI 문구 |
| `INTERNAL_ERROR` | 500 | 템플릿 콘텐츠 JSON 손상 | `DocumentTemplateService.getContent`(A03) |
| `VERSION_CONFLICT` | 409 | 낙관 버전 불일치 | `PATCH /books/:uid`(syncOptions 영속, S02) |
| `EDITION_NOT_EDITABLE` | 409 | DRAFT 외 상태에서 문서/책 저장 거부 | 동기화 후 출력(S02/P05) 실패 표면화, 기존 서버 게이트 |

## 부록 B — 엔드포인트 계약

> 응답 봉투: 성공 `{ ok: true, data }`, 실패 `{ ok: false, message, code }`, 204 본문 없음(기존 규약).

| 구분 | 메서드·경로 | 게이트 | 성공 | 실패(주요) |
| --- | --- | --- | --- | --- |
| **신규** | `GET /document-templates?scope=all[&page&limit&search]` | 인증 + 회사 스코프. 목록은 공용 + 사용자 역할 보유 타이틀(`listAssignedTitleUids`; admin 전사) | 200 `DocumentTemplateListResponse` | 422 `VALIDATION_ERROR`(스키마 위반·`scope='all'`+`titleUid` 동시) |
| **신규** | `GET /document-templates/:uid/content` | 인증 + 회사 스코프. 공용=회사 멤버, 타이틀 전용=타이틀 역할 1개 이상(`assertTitleAnyRole`). `isUse` 무관 | 200 `{ data: Record<string, unknown> }` | 404 `NOT_FOUND`(없음/타회사), 403 `ROLE_DENIED`, 500 `INTERNAL_ERROR`(콘텐츠 손상) |
| 게이트 변경 | `GET /document-templates?titleUid=` / `GET /document-templates/:uid` | 타이틀 역할 1개 이상(기존 "VIEWER") | 기존 동일 | 403 `ROLE_DENIED`, 404 |
| 게이트 변경 | `GET /edition-compositions?titleUid=` / `GET /edition-compositions/:uid` | 타이틀 역할 1개 이상 | 기존 동일 | 403/404 |
| 게이트 변경 | `GET /resources?titleUid=` / `GET /resources/fonts/:uid/file`(타이틀 전용) | 타이틀 역할 1개 이상 | 기존 동일 | 403/404 |
| 게이트 변경 | `GET /editions?titleUid=` / `GET /titles/:uid` | 타이틀 역할 1개 이상(타이틀은 기존 동작 동일) | 기존 동일 | 403/404 |
| 게이트 변경 | `GET /articles?titleUid=`·`GET /articles/:uid`·`GET /articles/:uid/placements` / `GET /assets`(TITLE scope·`titleUid`)·`GET /assets/:uid` | 타이틀 역할 1개 이상 | 기존 동일 | 403/404 |
| 불변(UI 최초 소비) | `PATCH /books/:uid` — `syncOptions` | 기존(EDIT·DRAFT) | 200 `BookDetailResponse` | 409 `VERSION_CONFLICT`/`EDITION_NOT_EDITABLE`, 422 |
| 불변(UI 최초 소비) | `POST /books/:uid/documents` — `{ title, documentTemplateUid }`(신규 문서) | 기존(EDIT·DRAFT) | 200/201 `BookDocumentItemResponse` | 422(템플릿 누락/스코프 불일치), 403 `ROLE_DENIED`, 404 |
| 불변 | `POST /document-templates`·`PATCH /document-templates/:uid`·`DELETE /document-templates/:uid`·`PUT /document-templates/:uid/content` | 기존(PLANNER: 타이틀/회사) | 기존 동일 | 403/404/409 `TEMPLATE_IN_USE`/422 |
| 불변 | `POST /documents`·`POST /editions/initialize` | 기존 | 기존 동일 | 기존 |

## 부록 C — 결정·요구사항 추적표

| 결정 | 요구사항 | 구현 WU | 핵심 검증 |
| --- | --- | --- | --- |
| P1 | 출력 전 경고 = 비차단 확인 다이얼로그 | P03·P05 | 다이얼로그 단위 테스트·"그대로 출력" 경로 |
| P2 | 동기화 정책 `Book.syncOptions` 영속 단일 소스 | S01·S02 | Dialog 영속·복원·saveBook payload 테스트 |
| P3 | 프리플라이트 단일 규칙 확장(ID·info 유지) | P01 | 전 카테고리 드리프트 1건 보고·옵션 비활성 미보고 |
| P4 | 비편집 출력 안내만 + 전이 경고 | P05·W02 | canEditDocuments 분기·전이 경고 단계 테스트 |
| P5 | 엔진 경량 드리프트 헬퍼 | EN01·EN02·EN03 | PV1~PV7 패리티·불변·DOM-free·dist 빌드 |
| P6 | 템플릿 LWW | C03 | 저장 계약(PUT content) + LWW 안내 |
| P7 | 작성 패널 내장−book | C01·C03 | `buildTemplateEditorPanels` 키 목록 테스트 |
| P8 | 생성 진입 = 용지 규격 + 기존 문서 | T04·T05 | 컴포넌트/다이얼로그 테스트 |
| P9 | 작성 라우트 `/template-editor/$templateUid` | C03 | 라우트·routeTree·수동 QA |
| P10 | 진입점 배치 · `/admin` 무수정 | C04·T03·H04 | 헤더 링크·문서 행·내비·편집기 배선 |
| P11 | 타이틀 읽기 게이트 일반화 | A02 | PLANNER-only 200·VIEWER 기존 GREEN·grep 0 |
| P12 | 저장본 기준 드리프트·배지 갱신 시점 | P04·P05 | `preferActiveLive:false` 단언·갱신 트리거 테스트 |
| P13 | 서브셋 ∩ 드리프트 | P05 | 서브셋 필터 테스트 |
| P14 | routeTree 재생성 | T03·C03 | `routeTree.gen.ts` 라우트 반영 |
| (기존 Track 2) | 북 새 문서 템플릿 선택 | H01·H03·H04 | 어댑터 payload·피커·등록 맵 테스트 |
| (기존 Track 3) | 소스 문서 → 템플릿 저장 | P06·H04 | BookPane 버튼·editor 콜백·helper 테스트 |
| (관리 화면) | `/templates` 카탈로그·메타·삭제 | T01·T02·T03 | 컬럼/다이얼로그/query 헬퍼 테스트 |
| (API) | content GET·scope=all | A01·A03 | 서비스·라우트 통합 테스트 |
| (게이트) | CTS 무회귀·하드 제약 | EN03·G01 | 타입체크·테스트·git status 확인 |

## 부록 D — 구현 검증 기록 (EN~H 범위, 2026-12-22)

> 요청 범위(Phase EN·S·A·P·H) 구현 후 기록. T·C·W·G는 본 요청 범위 밖으로 미착수.

### D.1 게이트 결과 (EN~H 수정 후)

- `pnpm -r typecheck`: ✅ GREEN (전 워크스페이스)
- `packages/layout-element`: `tsc --noEmit` GREEN · `book-sync.test.ts` 9/9 + `book-sync-drift.test.ts` 6/6 GREEN · `verify:engine` 36/36 GREEN · `verify:engine-dom-free` GREEN · `build` 성공 · `check-dist-stamp.mjs` OK(`d7ae4d21349d…`, 357 files)
- `packages/layout-editor` 지정 테스트: ✅ 60/60 GREEN (`book-sync-options`, `book-io`, `book-dialogs`, `book-sync-drift-confirm-dialog`, `book-preflight`, `book-pane`)
- `packages/dtp/dto`: `tsc --noEmit` GREEN · `document-template/` 9/9 GREEN
- `apps/dtp/api`: `tsc --noEmit` GREEN · A02/A03 지정 테스트 11 files 73/73 GREEN (`edition-guard`, `document-template`, `edition-composition`, `resource`, `title`, `edition`, `article`, `asset`)
- `apps/dtp/layout`: `tsc --noEmit` GREEN · EN~H 관련 지정 테스트 31/31 GREEN (`lib/book/`, `components/book/`, `components/template/`). 전체 `apps/dtp/layout` 테스트 실행 시 기존 `initialize-wizard-dialog.test.tsx` 2건이 Base UI Select 옵션의 `pointer-events: none`으로 실패(본 변경 무관 파일·기존 실패로 판단; 103/105 통과)
- CTS 무회귀: `@publix/cts-layout` `tsc --noEmit` GREEN · `vitest run` 17 files 109/109 GREEN · `@publix/cts-api` `tsc --noEmit` GREEN
- E2E(G02): ⬜ 본 요청 범위 밖(미실행)

### D.2 의도된 계약 변경·테스트 갱신 (C-8)

- C-8-1: `book-preflight.ts`의 `book-style-drift-warning`을 `detectBookSyncDrift` 기반 전 카테고리 규칙으로 일반화(규칙 ID·severity `info` 유지, 문서당 1건). `book-preflight.test.ts` 기대값 갱신.
- C-8-2: `BookSyncDialog` 실행 시 유효 9키 `syncOptions`를 `ctx.saveBook`으로 영속. `book-dialogs.test.tsx` 영속·복원·실패 테스트 추가.
- C-8-3: 타이틀 스코프 읽기 게이트를 `assertTitleAnyRole`(역할 1개 이상)로 치환. `edition-guard.test.ts` 및 각 서비스 테스트에 PLANNER-only/무역할 케이스 추가. `listViewableTitleUids`도 역할 1개 이상 기준으로 정렬.
- C-8-4: `BookPane` 출력 액션(PDF/선택 PDF/인쇄/패키지)을 비차단 드리프트 확인 다이얼로그 경유로 변경. `book-pane.test.tsx` 기존 `loadDocument` 호출 횟수 기대값을 저장본 드리프트 조회(활성 문서 포함)에 맞게 갱신하고 가드 테스트 추가.
- C-8-5: `title.service.getByUid` 인라인 `roles.size === 0` 검사를 `assertTitleAnyRole` 호출로 치환(동작 동일).

### D.3 발견·수정 결함

- 기존 `useDocumentPicker` 기존 문서 선택이 `DataTable` 행 선택 키(행 인덱스) 대신 `doc.uid`로 필터링해 선택 결과가 비어 있던 결함을 수정(인덱스 키 사용).
- H04의 `/template-editor/$templateUid` 이동은 해당 라우트(Phase C) 미생성 상태에서도 타입체크가 통과하도록 TanStack Router `href` 이동을 사용.

### D.4 잔여 참고

- LWW 한계(템플릿 동시 편집 시 마지막 저장 우선)는 Phase C 설계 그대로 유지.
- Phase T(`/templates`), C(`/template-editor/$templateUid`), W(전이 경고), G(통합 게이트·E2E)는 본 작업에서 구현하지 않음.
- 계획 수립 시 §1.6에 언급된 `admin-shell`·`_publisher` 미커밋 변경은 실제 워킹트리에 없었고, 기존 `docs/plan/2026122201_DTP_PUBLICATION_INIT_IMPLEMENTATION_PLAN.md` 변경 및 본 계획 문서는 보존함.

### D.5 구현 완료 보고 독립 검증 및 수정 기록 (2026-12-22, 위임 없이 직접 수행)

> 구현 에이전트의 "Phase EN~H 완료" 보고에 대해 **에이전트 위임 없이 직접 검증**한 기록. 검증 방법: 본 계획 전문 대조 + 변경 파일 전수 원문·diff 리뷰(EN01 동작 불변은 원본 diff 대조로 기계적 변환 확인 — 라벨·`allocateUniqueId` prefix·`next` 의미론 보존) + 전 게이트 재실행 + mutation 검증.

#### D.5.1 검증 결과 — 적합 판정 항목

- **엔진우선(C-1~C-3)**: 드리프트 판정은 `detectBookSyncDrift` 단일 소스이며 `layout-editor`·`apps/dtp/layout`에 스타일·색상·마스터 비교 재구현 0건. `book-preflight.ts`의 기존 `styles` 전용 루프·`isPlainEqual` import 제거 확인(diff 대조). `GET /document-templates/:uid/content`는 `JSON.parse` + 최상위 plain-object 형식 검사만(내용 해석 없음 — C-1 준수).
- **중복 구현(C-10) 0건**: 옵션 라벨·기본값은 `book-sync-options.ts` 단일 소스(다른 사이트 라벨 잔존 0), 동기화 적용은 기존 `synchronizeBook`/`saveBookChangedDocs` 재사용, 가시 타이틀은 `listAssignedTitleUids` 재사용, 어댑터 패스스루 관례 준수.
- **정직성**: D.3의 두 항목(피커 인덱스 키 결함 수정, `href` 이동)과 D.4의 §1.6 기술이 실제 코드·워킹트리와 일치함을 확인. 신규 의존성·마이그레이션·`/admin`·`apps/dtp/system` 변경 0건(`git status` 대조). `console.*`·`as any`·`@ts-ignore` 신규 도입 0건.
- **하드 제약**: `book-sync.test.ts` 무수정 9/9 GREEN(EN01 동작 불변의 증거로 유효), dist 스탬프 `d7ae4d21349d…` 최신, `"VIEWER"` 읽기 게이트 잔존 0(§4.7 grep — 테스트 파일의 `assertTitleRole(..., "VIEWER")` 부정 케이스는 쓰기 게이트 헬퍼 검증용으로 정상 유지).

#### D.5.2 발견·수정 결함 (검증 중 발견, 직접 수정)

- **MOD-1 [P06 완료 기준 위반 — 소스 폴백 규칙 불일치]** `book-pane.tsx`의 `styleSourceId`가 `book.styleSourceDocumentId ?? book.documents[0]?.id ?? null` 단순 폴백이었음. 계획 P06의 완료 기준 "소스 폴백 규칙이 synchronizeBook와 동일"은 멤버십 검사(`documents.some(d => d.id === styleSourceDocumentId)`) 후 첫 문서 폴백을 요구 — 북에서 제거된 문서 id가 잔존하는 경우 버튼이 무효 id로 콜백하는 결함. **synchronizeBook과 동일한 멤버십 검사 규칙으로 수정**(주석 명시).
- **MOD-2 [무변별 테스트 — P04 필수 테스트 3이 `preferActiveLive:false`를 검증하지 못함]** 기존 드리프트 테스트는 `BookProvider`에 `getActiveDocumentData`를 제공하지 않아 `loadDocument('d1')` 호출 단언이 라이브 데이터 부재 폴백과 구별되지 않았음(플래그를 `true`로 잘못 바꿔도 통과 — "테스트만 통과하는 구현"을 잡지 못하는 구조). **라이브 d1이 드리프트를 숨기는 fixture(`getActiveDocumentData` 전달)에서 저장본 기준 칩 렌더 + 출력 가드 다이얼로그를 단언하는 신규 테스트 추가**(`computes drift and the output guard from saved copies even when active live data differs (C-7-2)`). **mutation 검증 완료**: 플래그를 `true`로 훼손 시 이 테스트만 실패, 복원 시 통과 — 변별력 실증.
- **MOD-3 [P06 테스트 갭]** `styleSourceDocumentId`가 북에 없는 id를 가리킬 때 첫 문서로 폴백하는 동작(MOD-1 수정분)을 고정하는 신규 테스트 추가(`falls back to the first document when styleSourceDocumentId is not in the book (synchronizeBook rule)`).
- **MOD-4 [테스트 품질 — 엔진 드리프트 테스트]** ① `book-sync-drift.test.ts`의 `["items"]` 브래킷 접근 7건을 `.items` 도트 표기로 정리(파일 내 `documentId`·`counts`는 도트 표기였던 것과 불일치). ② PV1/PV2의 name-매칭 마스터("이름 마스터")가 집합 동등성 안에서 암시적으로만 커버되었음 → PV1에 `updatedLabels`가 `master:이름 마스터`를 포함함을, PV2에 name-매칭 시 대상 id(`tgt-m-c`)가 보존됨을 명시 단언 추가(계획 PV1 "prefix/name 매칭" 요구의 name 케이스 명시화).

#### D.5.3 수정 후 게이트 결과 (재검증, 전부 직접 실행)

- `pnpm -r typecheck`: ✅ GREEN (전 워크스페이스)
- `packages/layout-element`: `tsc --noEmit` GREEN · `book-sync.test.ts` 9/9 + `book-sync-drift.test.ts` 6/6 GREEN (MOD-4 단언 포함)
- `packages/layout-editor`: `tsc --noEmit` GREEN · 전체 **947/947** GREEN (기존 945 + MOD-2·MOD-3 신규 2건)
- CTS 무회귀: `@publix/cts-layout` `tsc --noEmit` GREEN · 109/109 GREEN (MOD-1이 공유 패키지 변경이므로 CTS 소비 경로 재검증) · `@publix/cts-api` `tsc --noEmit` GREEN
- `apps/dtp/layout` 전체: 103/105 (동일 2건 기존 실패 — `initialize-wizard-dialog.test.tsx`·본 변경 미수정 파일·변경 컴포넌트 미참조 확인으로 무관 확정)
- 나머지 게이트(dtp-dto 9/9, dtp-api 73/73, dtp-layout 지정 31/31, dist 스탬프)는 D.1과 동일 GREEN 유지(본 검증에서 재실행 확인).

#### D.5.4 결론

Phase EN~H 구현은 계획 대비 충실하며, 근사 구현·중복 구현·엔진우선 위반·저품질 구현은 발견되지 않았음. 위 4건(명세 미충족 1건 + 무변별 테스트 1건 + 테스트 갭 1건 + 표기 불일치·암시적 단언 1건)은 본 검증에서 발견·수정했고 모두 게이트 GREEN으로 확인 완료.

### D.6 추가 정밀 검증 및 수정 기록 (2026-12-22, 위임 없이 직접 수행)

> D.5 이후 Phase EN~H 변경 파일 전수를 다시 원문·diff 기준으로 직접 재검증하며 발견한 잔여 결함·미흡 사항을 수정한 기록.

#### D.6.1 발견·수정 결함 (전량 직접 수정)

- **MOD-5 [중첩 `runAction`·`busy` 상태 우연 의존]** `packages/layout-editor/src/components/pane/book-pane.tsx` — `requestOutput`(드리프트 없음 분기)과 `handleSyncAndProceedPendingOutput`가 이미 `setBusy(true)` / 외부 `runAction` 블록 안에서 `executeOutput`(내부 `runAction`)을 중첩 호출하고 있었음. React `busy` 클로저가 아직 `false`라는 우연에 의존해 동작했으며, 내부 `runAction`이 에러·`busy` 해제를 이중 처리해 `handleSyncAndProceedPendingOutput`에서 출력 실패가 외부 `runAction`으로 일관되게 전파되지 않는 구조였음. **수정**: `OUTPUT_ERROR_MESSAGES` 상수 레코드 + 순수 `performOutput(kind, documentUids)` 추출. `executeOutput`는 `performOutput`을 `runAction`으로 감싸 `handleProceedPendingOutput`에서만 사용하고, `requestOutput`·`handleSyncAndProceedPendingOutput`는 단일 busy/try-catch 블록 안에서 `performOutput`을 직접 `await`하도록 정리.
- **MOD-6 [비동기 경합 가드 누락]** `packages/layout-editor/src/components/pane/book-pane.tsx` — `refreshSyncDrift`가 `book`이 연속 변경되는 동안 이전 요청의 늦은 응답으로 최신 드리프트 상태를 덮어쓸 수 있었음. **수정**: `syncDriftSeqRef` 요청 순번 가드 추가(최신 요청만 `setSyncDrift` 반영).
- **MOD-7 [`BookSyncDialog` 소스 폴백 규칙 불일치]** `packages/layout-editor/src/components/dialog/book-sync-dialog.tsx` — `sourceId`가 `book?.styleSourceDocumentId ?? book?.documents[0]?.id ?? null` 단순 폴백이어서, 북에서 제거된 문서 id가 `styleSourceDocumentId`에 남아 있을 때 ① 대상 체크박스 목록에서 실제 폴백 소스(`documents[0]`)가 제외되지 않고 ② 실행 시 `스타일 소스 문서를 불러올 수 없습니다.` 오류가 발생하는 불일치가 있었음(MOD-1은 `book-pane.tsx`만 수정했고 짝이 되는 `book-sync-dialog.tsx`는 누락). **수정**: `synchronizeBook`/`detectBookSyncDrift`/`book-pane.tsx`와 동일한 멤버십 검사 규칙으로 통일. `book-dialogs.test.tsx`에 회귀 테스트 추가(`falls back to the first document when styleSourceDocumentId is not in the book`).
- **MOD-8 [`RULES.md#code-standards` 위반 및 다이얼로그 중첩/에러 정리]** `apps/dtp/layout/src/components/book/document-picker-dialog.tsx` — ① `fieldErrors` 클리어 시 `{ ...prev, title: undefined }` / `{ ...prev, templateUid: undefined }`로 optional 프로퍼티에 `undefined`를 명시 대입(`RULES.md#code-standards` 금지). ② `<CreateTemplateFromSpecDialogs>`가 `<Dialog>` 내부에 중첩 렌더되어 있었음. ③ `templateUid` 검증 에러 상태에서 "새 용지 규격으로 만들기"로 템플릿 생성 완료 시 `fieldErrors.templateUid`가 남는 UX 미흡. **수정**: 구조분해로 키 자체를 제거(`exactOptionalPropertyTypes` 준수), Fragment로 `<CreateTemplateFromSpecDialogs>`를 `<Dialog>` 형제로 분리, `onCreated`에서 `fieldErrors.templateUid` 제거.

#### D.6.2 수정 후 게이트 결과 (전부 직접 실행)

- `@publix/layout-editor`: `tsc --noEmit` GREEN · 지정 테스트 6 files **63/63** GREEN (`book-dialogs.test.tsx` 9/9, `book-pane.test.tsx` 31/31, `book-preflight.test.ts` 10/10, `book-sync-options.test.ts` 6/6, `book-io.test.ts` 3/3, `book-sync-drift-confirm-dialog.test.tsx` 4/4)
- `@publix/dtp-layout`: `tsc --noEmit` GREEN · 지정 테스트 6 files **31/31** GREEN (`document-picker-dialog.test.tsx` 6/6, `create-template-from-spec-dialogs.test.tsx` 3/3, `save-as-template-dialog.test.tsx` 8/8, `api-book-adapter.test.ts` 9/9, `local-file-book-adapter.test.ts` 2/2, `source-document-template.test.ts` 3/3)
- CTS 무회귀: `@publix/cts-layout` `tsc --noEmit` GREEN · **17 files 109/109** GREEN
- Phase EN (`layout-element`)·Phase A (`dtp-dto`, `dtp-api`)는 본 추가 검증에서 소스 변경 없음(기존 D.1/D.5 게이트 유지).
- 워킹트리: `apps/dtp/layout/src/components/book/document-picker-dialog.tsx`, `packages/layout-editor/src/components/pane/book-pane.tsx`, `packages/layout-editor/src/components/dialog/book-sync-dialog.tsx`, `packages/layout-editor/src/components/dialog/book-dialogs.test.tsx`, 본 계획 문서(로그).

### D.7 Phase T·C·W·G 구현 및 검증 기록 (2026-12-22, 요청 범위: Phase T~G)

#### D.7.1 구현 결과

- **Phase T**
  - WU-T01: `components/template/columns.tsx` (+ `columns.test.tsx`) — `formatTemplateScope`·`createColumns`(작업 셀: 작성/정보 수정/삭제).
  - WU-T02: `components/template/document-template-dialog.tsx` (+ test) — `DocumentTemplateMetadataDialog`(PATCH, zod 검증, 422 처리) / `DocumentTemplateDeleteDialog`(DELETE, `TEMPLATE_IN_USE` 문구·미닫힘).
  - WU-T03: `lib/template-list-query.ts` (+ test), `routes/_publisher/templates.tsx`, `_publisher.tsx` 내비(`LayoutTemplate`)·`routeTree.gen.ts` 재생성(vite dev 단기 기동).
  - WU-T04: `components/template/template-create-actions.tsx` (+ test) + `/templates` 툴바 배선(`titleOptions`·`onCreated`·`onOpenTemplateEditor`).
  - WU-T05: `components/template/create-template-from-document-dialog.tsx` (+ test) + `TemplateCreateActions`에 "새 템플릿 — 기존 문서에서" 버튼·다이얼로그.
- **Phase C**
  - WU-C01: `components/panels/panel-registrations.ts` — `buildTemplateEditorPanels`(book 제외) / `buildTemplateEditorDefaultTab`('page') + 테스트.
  - WU-C02: `lib/book/load-template-for-editor.ts` (+ test: 404→null·403 전파) + `lib/book/index.ts` 배럴.
  - WU-C03: `routes/template-editor.$templateUid.tsx` — `LayoutEditor`(DTP_PROFILE − book), 템플릿 패널 빌더, `PUT /document-templates/:uid/content`(`stripEditorMetadata`), dirty 뒤로 가드, LWW 안내, routeTree 반영.
  - WU-C04: `routes/_publisher/editions.$titleUid.tsx` — 헤더 "문서 템플릿" 링크(`/templates?titleUid=`), 문서 행 "템플릿으로 저장" + `SaveAsTemplateDialog`(`createdActions` 작성 화면 이동).
- **Phase W**
  - WU-W01: `lib/book/edition-book-drift.ts` (+ test) — `collectEditionBookSyncDrift`; `toBookData`는 기존 export 재사용(변환 중복 0).
  - WU-W02: `EditionStatusDialog`에 `checkSyncDrift` prop·`form/checking/warned/check-error` 단계·비차단 경고 패널 + `edition-status-dialog.test.tsx`(6 tests) + `editions.$titleUid.tsx` 배선.

#### D.7.2 구현 편차 / 결정

- `AppShell`의 `NavItem`(공유 `@publix/ui`)에는 `disabled` prop이 없어, C03의 "저장 버튼 `!dirty || saving` 비활성"은 `handleSave`의 `if (saving || !dirty) return` 가드로 구현했다(공유 UI 표면 무수정).
- `template-editor` 라우트의 `LayoutEditor.initialPageData`는 `Record<string, unknown>` → `DocumentData` 단언(`as unknown as`)이 필요했다.
- WU-T05의 `CreateTemplateFromDocumentDialog`는 T04 컴포넌트(`TemplateCreateActions`)와 같은 변경에서 통합 배선했다.
- C02 404 처리는 `source-document-template.ts`의 `fetchOptional` 패턴과 동일하게 `ApiError(404)`를 null로 처리한다.

#### D.7.3 게이트 결과 (직접 실행)

- `pnpm -r typecheck`: ✅ GREEN (전 워크스페이스)
- `@publix/dtp-layout`: `tsc --noEmit` GREEN · 전체 **35 files / 140 tests** GREEN (신규: columns 4, document-template-dialog 5, template-list-query 3, template-create-actions 2, create-template-from-document-dialog 4, panel-registrations +2, load-template-for-editor 3, edition-book-drift 6, edition-status-dialog 6).
- `@publix/layout-editor`: **101 files / 948 tests** GREEN
- `@publix/dtp-dto`: **14 files / 83 tests** GREEN
- CTS 무회귀: `@publix/cts-layout` `tsc --noEmit` GREEN · **17 files / 109 tests** GREEN; `@publix/cts-api` `tsc --noEmit` GREEN(전 워크스페이스 typecheck 포함).
- 문서 체크리스트: `ENDPOINT.md` A02/A03 반영 확인 · `db-schema.md` 변경 없음 · `routeTree.gen.ts`에 `/templates`·`/template-editor/$templateUid` 반영 · `layout-element` dist 스탬프 OK(`63151fb0783c…`, 357 files) · `git diff --stat -- apps/cts packages/cts apps/dtp/pdf-gen` 0 · `packages/layout-element` 변경 0 · `packages/dtp/db/prisma/migrations` 변경 0 · `/admin`·`apps/dtp/system` 변경 0.

#### D.7.4 게이트 잔여 이슈 / 미실행

- `pnpm -r --workspace-concurrency=1 test`는 `apps/dtp/api`의 기존 `role-assignment.service.test.ts > enforces at-most-one scope at the database level` 1건에서 실패(원인: 로컬 `PUBLIX_DTP` DB에 마이그레이션 SQL의 CHECK 제약(`chk_scope_xor`)이 적용되어 있지 않음 — `_prisma_migrations`에 20261219까지만 기록·테이블은 `db push` 상태). 본 변경 파일(`apps/dtp/layout`)과 무관한 기존 환경 상태이며 DB 스키마/마이그레이션은 수정하지 않았다. 나머지 dtp-api 테스트는 29 files / 163 tests GREEN. → **D.8 ENV-1에서 해소**(dtp-api 전체 164/164 GREEN).
- WU-G02(선택) E2E `book-sync-template-flow`: `e2e/dtp/README.md` Prerequisites(pdf-gen·system 5274·layout 5273 등) 미기동 환경이라 미실행·스펙 미작성.

### D.8 Phase T~G 구현 독립 검증 및 수정 기록 (2026-12-22, 위임 없이 직접 수행)

> 구현 에이전트의 "Phase T~G 완료" 보고에 대해 **에이전트 위임 없이 직접 검증**한 기록. 검증 방법: 본 계획 전문 대조 + T~G 신규·수정 파일 전수 원문 리뷰(신규 20파일·수정 8파일) + 원천 패턴 파일 대조(`publisher-columns.tsx`·`composition/columns.tsx`·`compositions.tsx`·`editor.$documentUid.tsx`·`save-as-template-dialog.tsx`·`@publix/ui` `AppShell`/`NavItem`·`@publix/core` `ApiError`) + 계약·문서 파일 확인(`ENDPOINT.md`·`routeTree.gen.ts`·배럴 3종) + 전 게이트 재실행 + 로컬 DB 진단.

#### D.8.1 검증 결과 — 적합 판정 항목

- **엔진우선(C-1~C-3)**: W01 `collectEditionBookSyncDrift`는 `detectBookSyncDrift`(엔진)에 판정을 위임 — 드리프트 비교 재구현 0건. 옵션 해석도 `resolveEffectiveBookSyncOptions`(S01 단일 소스) 경유. 템플릿 콘텐츠는 불투명 JSON 그대로 저장·전송(C03 저장 = `stripEditorMetadata` 후 `JSON.stringify`만).
- **중복 구현(C-10)**: 단일 소스 재사용 전면 확인 — `toBookData`(W01), `loadSourceDocumentTemplateData`(T05·C04), `SaveAsTemplateDialog`/`buildSaveAsTemplatePayload`/`stripEditorMetadata`(T04·T05·C03·C04), `CreateTemplateFromSpecDialogs`(T04), `formatBookSyncDriftItems`·`summarizeBookSyncDrift`(W02·W01), `resolveSubmitError`·`getErrorMessage`·`buildQueryString`(T02·T05·W01), `formatCompositionScope` 패턴 계승 `formatTemplateScope`(T01). `formatSaveError`(C03 403 PLANNER 안내)는 계획 C03이 명시한 신규 동작으로 editor 라우트와의 중복 아님.
- **근사 구현(C-7)·명세 충실도**: T02 PATCH 본문(`description` trim 빈 문자열→`null`)·`TEMPLATE_IN_USE` 문구 바이트 일치·삭제 다이얼로그 미닫힘; T03 `scope=all`/`titleUid` 상호배제 쿼리 빌더·"전체 보기" search 리셋(`{search:'',page:1,limit:20}`)·`DataTable` serverSide·`onRowDoubleClick` 편집; T05 3단계 Select(`page=1&limit=100`)·확정 전 disabled·로딩/에러 인라인; C01 `BUILTIN_PANELS` − `book` 정확·JSDoc 명시; C02 병렬 로드·404→null·403 전파; C03 LWW 안내·dirty 뒤로 가드·`routeTree` 반영·`_editorMetadata` 제거 저장·403 PLANNER 안내; C04 헤더 링크(`/templates?titleUid=`)·문서 행 저장(전역 `templateLoading` 가드)·`createdActions` 작성 화면 이동; W02 `form/checking/warned/check-error` 4단계·`data-edition-sync-drift-warning`·"계속 상태 변경" 라벨·비차단(계속 진행 항상 가능) — 전부 계획 명세와 일치.
- **D.7.2 편차 4건의 정당성 실증**: ① `@publix/ui` `NavItem`에 실제로 `disabled` prop 부재(원문 확인) — C03 저장 가드·W02 취소 불가 등 대체 구현이 불가피. ② C02의 `fetchApi` 404 throw 계약상 `fetchOptional` 404→undefined 매핑 필요(계획 의사코드의 `undefined` 반환 가정이 실제 계약과 불일치 — 구현이 올바름). ③ `DocumentData`→`Record<string, unknown>` 캐스팅(`as unknown as`)은 editor 라우트 기존 관례와 동일. ④ T04/T05 통합 배선은 T05 계획 자체가 "T04 컴포넌트에 추가"를 명세.
- **정직성**: 신규 `any`·`console.*`·`@ts-ignore`·TODO 0건(grep 실증). `routeTree.gen.ts` diff 순수 증분 43줄(신규 2라우트만 — 재생성 부작용 0). `_publisher.tsx` 미커밋 변경 보존(D.4 기술대로 admin 내비 제거 상태 유지). 매직 상수 전부 추출(`EMPTY_VALUE`·`MAX_NAME_LENGTH`·`MAX_DESCRIPTION_LENGTH`·`TEMPLATE_IN_USE_MESSAGE`·`LIST_PAGE_SIZE`·`TEMPLATE_EDITOR_EXCLUDED_PANEL_KEYS`). `SelectValue` children 함수 라벨 규칙 전 신규 Select 사이트 준수(raw UUID 노출 0).
- **계약·렌더 가능성 교차 확인**: `ApiError.status`·`AppShell roleLabel`/`NavItem onClick` 실제 계약과 일치. C03이 `EditorContextProvider` 없이 렌더 가능함을 정적 실증(DTP `EditorContextValue`는 article/image 호스트 패널 전용이며 `BUILTIN_PANELS` 컴포넌트는 무참조; layout-editor 내부 `useEditorContextMenu`는 별개 자체 훅). `edition-status-dialog.test.tsx`의 `PointerEvent` 목은 H03 `document-picker-dialog.test.tsx` 기존 관례와 동일(설정 파일 없는 인라인 폴리필 관례 준수).
- **테스트 변별성("테스트만 통과하는 구현" 부재)**: 전 신규 테스트가 실구현을 고정하는 단언 사용 — T02 PATCH URL·본문 exact + zod 실패 시 API 미호출, T04/T05 `POST /document-templates` 본문(`titleUid` 해석·`_editorMetadata` 미포함) exact, W01 fetch URL(`/books?editionUid=`)·드리프트 items·문서 스킵, W02 단계 전이·콜백 호출순서·checking 중 disabled, C02 404/null·403 전파, C01 패널 키 목록 exact. 공허한 통과 단언 0건.

#### D.8.2 발견·수정 결함 (전량 직접 수정)

- **MOD-9 [C-10 중복 구현 — `fetchOptional` 사본 2벌]** `lib/book/load-template-for-editor.ts`(C02)와 `lib/book/source-document-template.ts`(H04)에 **바이트 동일한 private 헬퍼** `fetchOptional`(404→`undefined` 매핑)가 중복 정의되어 있었음. D.7.2가 "source-document-template.ts의 `fetchOptional` 패턴과 동일하게" 재작성했음을 스스로 기록 — 패턴을 복제했을 뿐 단일 소스로 추출하지 않은 것은 C-10(중복 구현 금지)·AGENTS.md("이미 export된 유틸리티를 재구현 금지") 위반. **수정**: `lib/book/fetch-optional.ts` 신규 단일 소스로 추출(JSDoc 포함), 양 모듈을 `./fetch-optional` 상대 import로 전환(디렉터리 내 상대 import 관례 — 배럴 경유 불필요, 미사용 가정의 배럴 export도 추가하지 않음). 동작 무변경 — 404→null·403 전파는 양쪽 기존 소비자 테스트(`source-document-template.test.ts` 3건·`load-template-for-editor.test.ts` 3건)로 계속 고정.
- **MOD-10 [C03 저장 버튼 무음 no-op — 계획 의도의 피드백 상실]** AppShell `NavItem`에 `disabled`가 없어(D.7.2 편차) `!dirty` 상태의 [저장] 클릭이 **아무 피드백 없이** 무시되었음 — 계획 C03이 의도한 "`!dirty || saving` 비활성"의 사용자 인지 효과(버튼이 반응하지 않음을 시각적으로 전달)가 상실되고, 문서 편집기 관례(저장은 항상 유효 동작)와 달리 템플릿 작성 화면에서만 발생하는 UX 미흡. **수정**: `handleSave`의 `!dirty` 조기 반환에서 `setStatusMessage('변경 사항이 없습니다')` 피드백을 추가(기존 상태 메시지 영역 재사용·편차 근거 코멘트 포함).
- **ENV-1 [G01 잔여 이슈 해소 — 로컬 DB CHECK 제약 미적용]** D.7.4의 dtp-api 1건 실패(`role-assignment.service.test.ts > enforces at-most-one scope at the database level`)에 대한 진단이 정확함을 재확증: 로컬 `PUBLIX_DTP` DB가 `db push` 상태라 `pg_constraint` CHECK 0건·위반 행 0건·`PLANNER` enum은 존재(마이그레이션 이력 `20261221000000_planner_role_company_scope`의 최종 상태와 제약만 불일치). **조치**: 마이그레이션 이력과 동일한 정의 `ALTER TABLE "dtp_role_assignment" ADD CONSTRAINT "chk_scope_xor" CHECK (num_nonnulls(title_uid, edition_uid) <= 1)`을 로컬 DB에 적용(스키마 파일·마이그레이션 파일 무수정 — 하드 제약 ② 유지, `prisma migrate deploy`는 선행 DROP 실패로 위험하여 DDL 직접 적용). 결과: dtp-api **30 files / 164 tests 전원 GREEN** — G01 "모든 게이트 GREEN" 완료.

#### D.8.3 수정 후 게이트 결과 (전부 직접 실행)

- `pnpm -r typecheck`: ✅ GREEN — 전 21 패키지(MOD-9·10·ENV-1 반영 후 재실행)
- `@publix/dtp-layout`: `tsc --noEmit` GREEN · **35 files / 140 tests** GREEN(수정 후 재실행)
- `@publix/dtp-api`: **30 files / 164 tests** GREEN(ENV-1 해소 — D.7.4 잔여 이슈 소멸)
- 수정 전 본 검증에서 이미 GREEN 재실행 확인: `@publix/layout-editor` **101 files / 948 tests** · `@publix/dtp-dto` **14 files / 83 tests** · `@publix/cts-layout` `tsc --noEmit` GREEN + **17 files / 109 tests** GREEN · `@publix/cts-api` `tsc --noEmit` GREEN. 본 검증의 코드 수정은 `apps/dtp/layout` 로컬 파일(+로컬 DB 제약)에 한정되어 공유 패키지·CTS 소비 경로에 파급 없음(CTS는 `apps/dtp/layout`을 소비하지 않음).
- 하드 제약 재확인: `git diff --stat -- apps/cts packages/cts apps/dtp/pdf-gen` 0 · `packages/layout-element` 변경 0 · `packages/dtp/db/prisma/migrations` 변경 0 · `/admin`·`apps/dtp/system` 변경 0 · 신규 외부 의존성 0.
- 워킹트리 최종 변경 파일: T~G 구현 26파일(신규 19 + 수정 7) + 본 검증 수정 3파일(`lib/book/fetch-optional.ts` 신규, `lib/book/source-document-template.ts`, `routes/template-editor.$templateUid.tsx`) + 본 계획 문서(로그).

#### D.8.4 결론

Phase T~G 구현은 계획 대비 충실하며, "테스트만 통과하는 구현"·엔진우선 위반·저품질 구현은 발견되지 않았음. 중복 구현 1건(MOD-9)과 UX 미흡 1건(MOD-10)을 발견·수정했고, 구현 에이전트가 정직하게 보고했던 G01 잔여 DB 환경 이슈(ENV-1)까지 해소해 **전 게이트 GREEN**을 달성했다. WU-G02(선택 E2E)는 여전히 환경 미충족으로 미실행 상태다.

### D.9 Phase T~G 2차 정밀 검증 및 수정 기록 (2026-12-22, 위임 없이 직접 수행)

> D.8 이후 워킹트리의 Phase T~G 변경 파일 전수를 원문 기준으로 다시 직접 점검해, 1차 감사(D.8)에서 놓친 비동기 경합·스테일 상태·UX 결함 5건을 발견·수정하고 회귀 테스트 2건을 추가한 기록.

#### D.9.1 발견·수정 결함 (전량 직접 수정)

- **MOD-11 [비동기 경합 + Select 미비활성 — `EditionStatusDialog`]** `apps/dtp/layout/src/components/edition/edition-dialog.tsx` — `phase === 'checking'` 중에도 상태 선택 `<Select>`가 비활성화되지 않았고, `checkSyncDrift` 요청에 순번 가드가 없었다. 따라서 조회 진행 중 대상 상태를 변경하거나 다이얼로그를 닫아도 이전 프로미스가 resolve되면 `setWarning`/`setPhase('warned')` 또는 **`submitTo(edition, oldTarget)`가 그대로 실행되는 실결함**이 있었다. **수정**: `checkSeqRef` 요청 순번 가드 추가(`open`/`target` 변경 시 증가 — 이전 요청 결과·에러·제출 무시), `Select`에 `disabled={submitting || phase === 'checking'}` 적용. `edition-status-dialog.test.tsx`에 회귀 단언 추가(`checking` 중 Select trigger disabled + 다이얼로그 닫힘 후 stale resolve 시 `onSubmit` 미호출).
- **MOD-12 [스테일 목록 잔존 — `CreateTemplateFromDocumentDialog`]** `apps/dtp/layout/src/components/template/create-template-from-document-dialog.tsx` — `titleUid` 변경 시 `editions`를, `editionUid` 변경 시 `documents`를 비우지 않았고, 각 목록 조회 실패(`catch`)에서도 이전 목록을 비우지 않았다. 결과적으로 출판물 A→B 전환 직후 또는 B 조회 실패 시 **출판물 A의 발행본이 그대로 선택 가능한 상태**가 되었다. **수정**: `titleUid` 변경·에러 시 `setEditions([])`, `editionUid` 변경·에러 시 `setDocuments([])`. `create-template-from-document-dialog.test.tsx`에 회귀 테스트 추가(`clears stale editions when switching to a title whose edition fetch fails`).
- **MOD-13 [모순된 상태 문구 + 저장 후 수정일 미갱신 — `template-editor.$templateUid.tsx`]** `apps/dtp/layout/src/routes/template-editor.$templateUid.tsx` — ① 저장 성공(`statusMessage = '저장되었습니다'`) 뒤 재편집 시 `onDirtyChange`가 `statusMessage`를 지우지 않아 헤더에 `'저장되었습니다'`와 `'저장되지 않은 변경'`이 동시 노출되었다. ② `PUT /document-templates/:uid/content`가 갱신된 `DocumentTemplateResponse`를 반환함에도 무시해 헤더 수정일이 갱신되지 않았다. **수정**: `onDirtyChange`에서 `setStatusMessage(null)`, 저장 성공 시 반환값으로 `source.template` 갱신.
- **MOD-14 [비동기 경합·언마운트 가드 누락 — `templates.tsx`]** `apps/dtp/layout/src/routes/_publisher/templates.tsx` — `refreshData`에 순번 가드가 없어 빠른 검색·페이지·스코프 전환 시 이전 응답이 최신 목록을 덮어쓸 수 있었고, `/titles?mine=true` effect에 `cancelled` 가드가 없었으며 실패 시 `refreshData`의 에러 메시지를 덮어썼다. **수정**: `listSeqRef` 순번 가드, `/titles?mine=true` `cancelled` 가드 및 `setError((prev) => prev ?? ...)`.
- **MOD-15 [닫힘 후 데이터 잔존·출판물 전환 가드 누락 — `editions.$titleUid.tsx`]** `apps/dtp/layout/src/routes/_publisher/editions.$titleUid.tsx` — `SaveAsTemplateDialog` 닫힘 시 `templateData`가 메모리에 잔존했고, `titleUid` 전환 중 `handleOpenSaveTemplate` 응답이 도착하면 이전 출판물 문서로 다이얼로그가 열릴 수 있었다. **수정**: `templateSeqRef` 순번 가드 및 `titleUid` 변경 시 상태 초기화, 다이얼로그 닫힘 시 `setTemplateData(null)`.

#### D.9.2 검증 게이트 결과 (직접 실행)

- `pnpm --filter @publix/dtp-layout exec tsc --noEmit`: ✅ GREEN
- `pnpm --filter @publix/dtp-layout exec vitest run`: ✅ **35 files / 142 tests GREEN** (기존 140 + MOD-11·MOD-12 회귀 2건)
- 이번 수정은 모두 `apps/dtp/layout` 내부 파일에 한정(공유 패키지·엔진·DTO·API·CTS·DB 무변경).

#### D.9.3 결론

전반적으로 엔진우선(C-1~C-3)·중복 구현 금지(C-10)·정직한 구현 원칙은 D.8 시점에서 이미 충족되어 있었으며, 이번 2차 정밀 점검으로 비동기 경합·스테일 상태·UI 상태 모순 5건(MOD-11~MOD-15)까지 모두 수정 및 회귀 테스트로 고정 완료했다. WU-G02(선택 E2E)는 환경 미충족으로 미실행 상태를 유지한다.

### D.10 3차 전수 검증 및 수정 기록 (2026-12-22, 위임 없이 직접 수행)

> 구현 에이전트 완료 보고 및 기존 기록(D.5~D.9)에 의존하지 않고 `packages/layout-element`·`packages/layout-editor`·`apps/dtp/api`·`apps/dtp/layout` 변경 파일을 직접 다시 읽어 실버그·중복 구현·단일 소스 위반을 점검하고 수정한 기록.

#### D.10.1 발견·수정 결함 (전량 직접 수정)

- **MOD-16 [실버그 — 활성 문서가 드리프트 대상일 때 "동기화 후 출력" 시 서버 저장 누락]** `packages/layout-editor/src/components/pane/book-pane.tsx` (`handleSyncAndProceedPendingOutput`) + `packages/layout-editor/src/lib/book-io.ts` (`saveBookChangedDocs`) — 출력(PDF/인쇄/패키지)은 서버 저장본을 렌더한다(C-7-2). 기존 `saveBookChangedDocs`는 활성 문서(`activeDocumentId`)에 대해 `ctx.applyActiveDocument(doc)`만 호출하고 `ctx.adapter.saveDocument(id, doc)`를 건너뛰므로, 활성 문서가 드리프트 대상일 때 [동기화 후 출력]을 눌러도 **서버에는 동기화되지 않은 구버전이 남아 출력·배지 모두 동기화되지 않은 상태**로 남는 결함이 있었다. **수정**: `saveBookChangedDocs`에 선택 옵션 `{ persistActiveDocument?: boolean }` 추가(기본 `false`로 기존 동작 보존). `true`일 때 활성 문서도 `adapter.saveDocument`로 먼저 영속한 뒤 성공 시에만 `applyActiveDocument`를 호출하고, 실패 시 `failedIds`에 포함해 출력을 차단한다. `handleSyncAndProceedPendingOutput`에서 `{ persistActiveDocument: true }`를 전달하도록 수정. **회귀 테스트**: `book-io.test.ts` 3건(기본 동작, `persistActiveDocument: true` 순서 단언, 저장 실패 시 `failedIds` 및 `applyActiveDocument` 미호출) + `book-pane.test.tsx` 1건(`persists a drifted active document before exporting on sync-and-proceed`, `save:d2 → apply:d2 → export` 순서 단언).
- **MOD-17 [C-10 중복 구현 — `styleSourceId` 폴백 로직 복제]** `packages/layout-editor/src/components/pane/book-pane.tsx` · `packages/layout-editor/src/components/dialog/book-sync-dialog.tsx` — 두 파일에 동일한 `styleSourceDocumentId` 멤버십 검사 + 첫 문서 폴백 로직이 복제되어 있었다. **수정**: `packages/layout-editor/src/lib/book-ops.ts`에 `resolveBookStyleSourceId(book)` 순수 헬퍼를 추출하고 두 소비처가 이를 재사용하도록 통합.
- **MOD-18 [C-4/C-10 단일 소스 일관화 — `book-preflight.ts`]** `packages/layout-editor/src/lib/preflight/book-preflight.ts` — `detectBookSyncDrift` 호출 시 `resolveEffectiveBookSyncOptions(normalized.syncOptions)`를 경유하도록 통일하고, 카테고리 순서·문서명·건수 집계를 수동 계산하는 대신 `summarizeBookSyncDrift(drift, titleById)`를 재사용하도록 정리(카테고리 순서가 `BOOK_SYNC_OPTION_ITEMS` 기준으로 고정).
- **MOD-19 [C-10 중복 구현 — `edition-guard.ts`]** `apps/dtp/api/src/lib/edition-guard.ts` — `listAssignedTitleUids`와 `listViewableTitleUids`가 바이트 단위로 완전히 동일하게 중복 구현되어 있었다. **수정**: `listViewableTitleUids`가 `listAssignedTitleUids(companyUid, user)`에 위임하도록 정리(공개 계약 불변).

#### D.10.2 미수정 사유 (의도적 유지)

- `packages/layout-element/src/engine/book-sync.ts`: `synchronizeBook`·`detectBookSyncDrift` 내 `sourceId` 해석 4줄 중복이 있으나, 하드 제약 ①(`packages/layout-element` 수정 범위 한정·사용자 승인 필요)에 따라 변경하지 않음. 엔진 판정·패리티(PV1~PV7)·불변성·DOM-free는 원문 대조로 정상 확인.
- `apps/dtp/layout/src/lib/book/edition-book-drift.ts`의 `loadStoredDocument`: 404만 `null`로 바꾸는 `fetch-optional.ts`와 달리 모든 오류를 `null`로 스킵하는 명세상 의도된 동작이므로 유지.

#### D.10.3 수정 후 게이트 결과 (전부 직접 실행)

- `@publix/layout-editor`: `tsc --noEmit` GREEN · 지정 테스트 4 files **57/57** GREEN (`book-io.test.ts` 6/6, `book-preflight.test.ts` 10/10, `book-dialogs.test.tsx` 9/9, `book-pane.test.tsx` 32/32)
- `@publix/dtp-api`: `tsc --noEmit` GREEN · `src/lib/edition-guard.test.ts` **13/13** GREEN
- `@publix/cts-layout`: `tsc --noEmit` GREEN · 전체 **17 files / 109 tests** GREEN (공유 패키지 `layout-editor` 수정 무회귀 확인)
- `@publix/dtp-layout`: `tsc --noEmit` GREEN

#### D.10.4 결론

계획 목표(북 스타일 동기화 드리프트 엔진/프리플라이트/패널/출력 가드, `book.syncOptions` 영속, 타이틀 읽기 게이트 일반화, 템플릿 카탈로그·작성 캔버스·저장 진입점, 승인 전 전이 경고)가 엔진우선·단일소스 원칙을 지키며 정직하게 구현되었음을 확인했다. 이번 3차 전수 검증에서 **실버그 1건(MOD-16)**과 **중복 구현·단일 소스 미흡 3건(MOD-17~MOD-19)**을 추가 발견·수정했고, 회귀 테스트 4건을 추가해 전 관련 게이트 GREEN을 확인했다. WU-G02(선택 E2E)는 환경 미충족으로 미실행 상태다.

### D.11 4차 — 전문 검증 에이전트 3개 병렬 재검증 및 수정 기록 (2026-12-22)

> 사용자 요청에 따라 읽기 전용 전문 검증 에이전트 3개(**Engine & Editor Verifier**, **API & DTO Verifier**, **DTP Layout UI Verifier**)를 병렬 위임해 전수 재검증하고, 보고된 실결함·경합·중복·명세 불일치·테스트 허점을 직접 수정·검증한 기록.

#### D.11.1 `packages/layout-editor` 발견·수정 (MOD-20~MOD-25)

- **MOD-20 [HIGH — `book-pane.tsx:822`]** 문서 행 `isSource`가 `resolveBookStyleSourceId(book)` 대신 `book.styleSourceDocumentId === entry.id`를 직접 비교해, `styleSourceDocumentId` 미지정/목록 외 ID일 때 UI의 `소스` 버튼(`aria-pressed`)과 실제 동기화/드리프트/템플릿 저장 기준 문서(`documents[0]`)가 불일치했음. **수정**: `const isSource = styleSourceId === entry.id;` + 회귀 테스트 추가.
- **MOD-21 [MEDIUM — `book-pane.tsx:205-221`]** `refreshSyncDrift` `useCallback` 의존성이 `[book, ctx]`여서 `pageCounts` 갱신·호스트 인라인 콜백 변경마다 불필요하게 전 문서를 재조회했음. **수정**: 의존성을 `[book, adapter]`로 좁히고 최소 필드(`{ adapter, activeDocumentId: null }`)만 전달.
- **MOD-22 [MEDIUM — `book-pane.tsx:582-618`]** `requestOutput`이 `syncDriftSeqRef` 순번 가드 없이 `setSyncDrift(drift)`를 호출해, 느린 `refreshSyncDrift` 응답이 최신 `requestOutput` 결과를 덮어쓸 경합이 있었음. **수정**: `requestOutput` 시작 시 `syncDriftSeqRef` 증가 및 순번 가드 적용.
- **MOD-23 [MEDIUM — `book-pane.tsx:620-646`]** `handleSyncAndProceedPendingOutput`가 `loadBookDocsMap`의 `missingIds`를 무시해 소스/대상 문서 로드 실패 시 미동기화 상태로 출력을 진행할 수 있었고, `failedIds` 오류 배너에 문서명 대신 raw ID가 노출되었음. **수정**: `styleSourceId` 누락 또는 `targetIds ∩ missingIds` 존재 시 throw로 출력 차단, 오류 문구에 `titleById.get(id) ?? id` 사용. 회귀 테스트 2건(`missingIds` 차단, `d3` 비드리프트 미저장) 추가.
- **MOD-24 [LOW — `book-sync-options.ts`]** `DEFAULT_BOOK_SYNC_OPTIONS`·`BOOK_SYNC_CATEGORY_LABELS`가 `BOOK_SYNC_OPTION_ITEMS`와 3중 하드코딩되어 있었음. **수정**: `BOOK_SYNC_OPTION_ITEMS`에서 파생하도록 단일화.
- **MOD-25 [NIT — `book-preflight.ts`]** `runBookPreflight` JSDoc 블록이 `resolveBookSpineWidthMm` 위에 어긋나 있던 위치 정리.

#### D.11.2 `packages/dtp/dto` · `apps/dtp/api` 발견·수정 (MOD-26~MOD-29)

- **MOD-26 [MEDIUM — `document-template.service.ts`]** `getContent`에서 `storage.read` 실패(`ENOENT` 등)와 `JSON.parse` 실패(`SyntaxError`)가 `HttpError(500, ..., ErrorCode.INTERNAL_ERROR)`로 매핑되지 않아 `app.ts` fallback 응답에서 `code: "INTERNAL_ERROR"`가 누락되었음. **수정**: 각각 `try/catch`로 감싸 `{ uid, storageUid, err }` 구조화 `logger.error` + `HttpError(500, ..., ErrorCode.INTERNAL_ERROR)` 반환.
- **MOD-27 [LOW — `document-template.service.test.ts`]** 깨진 JSON(`{invalid-json`) 손상 테스트, `GET /document-templates/:uid/content` 및 `GET /document-templates?scope=all` 라우트 레벨 200 응답 봉투 supertest, `list scope='all'` 타회사 템플릿 격리 단언 추가.
- **MOD-28 [LOW — `ENDPOINT.md`]** 44행 권한 설명에 `assertTitleAnyRole` 추가, `titleUid`를 받는 목록 엔드포인트 4곳(`document-templates`, `edition-compositions`, `assets`, `articles`)의 `Main errors`에 `404` 보완.
- **MOD-29 [NIT — `document-template.response.ts`]** `DocumentTemplateContentResponse`에 JSDoc 추가.

#### D.11.3 `apps/dtp/layout` 발견·수정 (MOD-30~MOD-37)

- **MOD-30 [HIGH — `create-template-from-document-dialog.tsx`]** `handleConfirm`에 요청 순번/언마운트 가드가 없어 닫힘·선택 변경 후 이전 응답이 도착하면 닫힌 부모 위로 `SaveAsTemplateDialog`가 팝업되었음. **수정**: `confirmSeqRef` 가드 추가(`!open`, `titleUid`/`editionUid`/`documentUid` 변경, 언마운트 시 증가).
- **MOD-31 [HIGH — `editions.$titleUid.tsx`]** `refreshData`에 `refreshSeqRef` 경합 가드가 없었고, `handleOpenSaveTemplate`이 최신 `source.title` 대신 목록 `doc.title`을 사용했으며, `SaveAsTemplateDialog` `onCreated`가 `templates` 상태를 갱신하지 않았음. **수정**: 3건 모두 수정.
- **MOD-32 [HIGH — `editor.$documentUid.tsx`]** `createdActions`가 `navigate({ href: ... })`로 라우터 타입 검사를 우회하고 있었음. **수정**: `navigate({ to: '/template-editor/$templateUid', params: { templateUid: created.uid } })`로 통일.
- **MOD-33 [HIGH — `document-picker-dialog.tsx`]** `!open || titleUid === ''`에서 `setTemplatesLoading(false)` 누락, `templates` 실패와 `documents` 실패가 단일 `error` 상태 공유, 열림 중 `preferredTemplateUid` 변경 시 입력값 초기화 버그가 있었음. **수정**: `templatesError` 분리, `setTemplatesLoading(false)` 추가, 초기화 `useEffect` 의존성에서 `preferredTemplateUid` 제거.
- **MOD-34 [MEDIUM — `template-editor.$templateUid.tsx`]** `dirty` 시 `beforeunload` 가드, `handleBack`의 `saving` 가드, `handleSave` 언마운트 `mountedRef` 가드 누락 및 스코프 포매터 인라인 중복. **수정**: 가드 3건 추가 및 `formatTemplateScope` 재사용.
- **MOD-35 [MEDIUM — `save-as-template-dialog.tsx`]** 열림 중 `titleOptions` 갱신 시 폼 초기화(`wasOpenRef` 도입), `defaultTitleUid`가 `titleOptions`에 없을 때 첫 옵션 폴백, `Select` `value={selectedTitleUid === '' ? null : selectedTitleUid}` 통일.
- **MOD-36 [MEDIUM — `document-template-dialog.tsx`]** 열림 중 `template` 객체 참조 변경 시 폼 초기화 방지(`wasOpenRef` + `lastTemplateUidRef`), `submitting`/`deleting` 중 닫기·취소 버튼 `disabled` 적용.
- **MOD-37 [MEDIUM — `api-book-adapter.ts` & LOW — `templates.tsx`]** `saveBook`이 `DELETE` 루프 실행 **전에** 비UUID 신규 엔트리의 `templateUid`를 preflight 검증하도록 수정(부분 뮤테이션 방지, non-null assertion 제거). `templates.tsx`의 중복 `handleAuthor`/`handleOpenTemplateEditor` 핸들러 통합.

#### D.11.4 의도적 보류 항목 (변경 범위·기존 계약 유지)

- `book-sync-dialog.tsx`의 `saveBook` → `loadBookDocsMap` 순서: WU-S02 명세가 명시한 순서 유지.
- `book-pane.tsx`의 `handleRunPreflight`(라이브 선호)와 `refreshSyncDrift`(저장본 기준) 차이: WU-P04/P05 설계 의도 유지.
- `resource.controller.ts`의 `.parse()` 사용: 이번 변경 범위 밖 기존 코드이므로 미수정.
- `packages/layout-element/src/engine/book-sync.ts`의 `sourceId` 해석 4줄 중복 및 import 위치: 하드 제약 ①(승인 범위)에 따라 유지.

#### D.11.5 수정 후 최종 게이트 결과 (전부 직접 실행)

- `@publix/layout-editor`: `tsc --noEmit` GREEN · 지정 테스트 5 files **66/66** GREEN (`book-sync-options` 6, `book-io` 6, `book-preflight` 10, `book-dialogs` 9, `book-pane` 35)
- `@publix/dtp-dto`: `tsc --noEmit` GREEN
- `@publix/dtp-api`: `tsc --noEmit` GREEN · 지정 테스트 3 files **27/27** GREEN (`document-template.service` 13, `edition-guard` 13, `template-content` 1)
- `@publix/dtp-layout`: `tsc --noEmit` GREEN · 전체 **35 files / 142 tests** GREEN
- `@publix/cts-layout`: `tsc --noEmit` GREEN · 전체 **17 files / 109 tests** GREEN (공유 패키지 무회귀)


