# publix — 웹DTP 구현 계획서 (그린필드 에이전트 실행 지침)

> **작성일:** 2026-12-18
> **상위 설계:** [2026121602_DTP_ARCHITECTURE_DESIGN.md](./2026121602_DTP_ARCHITECTURE_DESIGN.md) (2026-12-17 확정 — D1~D8, O1~O3 전부 반영. 본 문서의 모든 도메인 결정은 해당 문서가 단일 소스다.)
> **연관 문서:** [2026121601_BOOK_EXTENSION_DESIGN_AND_IMPLEMENTATION_PLAN.md](./2026121601_BOOK_EXTENSION_DESIGN_AND_IMPLEMENTATION_PLAN.md) (엔진·편집기·PDF 북 확장 WU-01~22 — Phase D에서 본 문서가 오케스트레이션)
> **준수 규칙:** 루트 `RULES.md`, `AGENTS.md`, 각 패키지 `RULES.md`/`docs/`
> **독자:** 웹DTP를 구현하는 그린필드 에이전트. **본 문서의 WU(Work Unit) 하나를 읽으면 참조 파일 목록 + 검증 명령 + 완료 기준까지 모두 주어져 있어, 추가 질문 없이 구현을 착수·완료할 수 있어야 한다.**
> **범위:** Phase B(데이터·스토리지·DTO) ~ Phase E(관리 UI·통합 검증). Phase A(공유 인프라 추출)는 2026-12-17 완료(§3 참조).
> **진행 상태 (2026-12-20):** Phase A 완료(2026-12-17) · **Phase B 완료(WU-B00~B15)** — 초기 Prisma validate/generate, 타입체크, 지정 테스트 GREEN, `publix_dtp` 초기 마이그레이션 2건 적용·당시 `migrate status` drift 없음·XOR CHECK 제약 검증 완료. **Phase C 완료(WU-C01~C17, 독립 재검증 및 수정 포함 — 판정·알려진 제약은 §「Phase C 구현 검증 기록」)**. CTS 제약 정렬 migration 1건은 Phase D #6에서 적용 완료(`migrate resolve --applied`, `migrate status` up to date). **Phase D 완료(WU-D01~D08, 2026-12-19 — 검증 결과·알려진 제약은 §「Phase D 구현 검증 기록」)**. **BOOK Phase 7(WU-23~27 — InDesign 대조 북 전역 연동 개선) ✅ 완료(2026-12-20) — 레이어 책임 경계(엔진=순수 처리 / 편집기=배치·커밋 / PDF-gen=저장 문서 렌더 전용) 확정 반영. 상세는 [2026121601_BOOK_EXTENSION_DESIGN_AND_IMPLEMENTATION_PLAN.md](./2026121601_BOOK_EXTENSION_DESIGN_AND_IMPLEMENTATION_PLAN.md) §7.4·§7.8.** **DTP 잔여 갭 해소(Track A~I) ✅ 완료(2026-12-20) — [2026122002_DTP_REMAINING_GAPS_IMPLEMENTATION_PLAN.md](./2026122002_DTP_REMAINING_GAPS_IMPLEMENTATION_PLAN.md) 참조(프리셋 매핑·시드 영속화·각주/미주 북 연속·Book MCP·상태 배지·수동 갱신 3종·Export Selected/Print/Package·Include Prefix 토글·공식 N/A 처분).** **DTP 잔여 갭 독립 검증·후속 해소 ✅ 완료(2026-12-20) — 검증 중 결함 4건 수정 + `book.*` intent 전달·`book-edit` 감사·`BookAgentBridge` 정리, 전 워크스페이스 `typecheck`·`test` GREEN, CTS e2e 49/49 (상세 §「DTP 잔여 갭 해소 검증·후속 해소 기록」·상위 계획 §16.3·§16.8).** **Phase E 완료(WU-E01~E02, 2026-12-20) — `apps/dtp/system` 관리 콘솔 + `e2e/dtp` 통합 검증 시나리오 1~7·CTS 무회귀 49/49(상세 §「Phase E 구현 검증 기록」).**
> **하드 제약:** 웹CTS는 북(book)을 사용하지 않는다 — 본 계획의 어떤 변경도 CTS의 동작·직렬화·렌더 결과·e2e 기준선을 깨뜨려서는 안 된다(§1.6 CTS 무회귀 계약).

---

## 0. 이 문서의 위치와 사용법

### 0.1 문서 계층

| 문서 | 계층 | 역할 |
| --- | --- | --- |
| `2026121602_DTP_ARCHITECTURE_DESIGN.md` | 설계(Why/What) | 도메인 모델·권한·생명주기·분리 전략의 **최종 결정** (D1~D8) |
| **본 문서** | 구현 실행 계획(How/When) | 결정을 **파일 경로·코드 계약·테스트·검증 명령** 단위의 WU로 분해 |
| `2026121601_BOOK_EXTENSION_DESIGN_AND_IMPLEMENTATION_PLAN.md` | 북 확장 상세 설계 | 엔진·편집기·PDF 북 기능 WU-01~22의 원문 명세 |

**충돌 처리 원칙:** 도메인 결정은 `2026121602_DTP_ARCHITECTURE_DESIGN.md`, 엔진·북 기능 명세는 `BOOK_EXTENSION…PLAN.md`, 실행 순서·파일·검증은 본 문서가 우선한다. 본 문서가 두 상위 문서의 지시를 조정한 곳은 §12 「BOOK_EXTENSION WU 조정 명세」에 명시적으로 표기한다(은닉 조정 금지).

### 0.2 그린필드 에이전트 실행 수칙 (모든 WU에 적용)

1. **WU 단위로만 작업한다.** 하나의 WU를 완료(검증 명령 GREEN)하기 전까지 다음 WU로 넘어가지 않는다. 선순 조건 위반 WU는 착수 금지.
2. **각 WU의 「대상 파일」외 수정 금지.** 특히 `packages/layout-element/`, `packages/layout-editor/`, `packages/pdf-renderer/`, `packages/layout-session/`, `packages/cts/*`, `apps/cts/*`는 Phase D의 지시가 없으면 절대 수정하지 않는다(`layout-element`는 사용자 사전 승인 필요).
3. **「원천 패턴 파일」을 먼저 읽는다.** §2의 참조표에 있는 파일은 해당 WU 착수 전에 반드시 읽고 동일한 구조·네이밍·레이어 규칙을 따른다. **패턴은 계승하되 코드를 복사·import하지 않는다**(D1).
4. **완료 기준은 전부 충족해야 한다.** `tsc --noEmit` GREEN + 지정된 테스트 파일 GREEN + 명세된 불변식 테스트 누락 0건. 테스트 없는 "되는 대로" 구현은 반려다.
5. **승인 필요 작업(§1.4)은 사용자 승인 전 금지.** 승인이 필요한 시점(예: `pnpm install` 락파일 갱신, `prisma migrate`, `packages/layout-element` 수정)에서는 사용자에게 승인을 요청한다.
6. **CTS 무회귀 계약(§1.6) 준수.** 웹CTS는 북(book)을 사용하지 않는다. 공유 패키지(`core`·`dto`·`ui`·`layout-element`·`layout-editor`·`pdf-renderer`·`layout-session`)를 수정하는 WU는 §1.6의 티어 규칙과 CTS 무회귀 게이트를 완료 기준에 반드시 포함한다. **CTS가 깨지는 변경은 어떤 이유로도 승인되지 않는다.**

### 0.3 WU 목록 총괄 (의존 DAG 요약)

```
Phase B (기반 패키지)
  WU-B00 workspace 등록 ──┬────────────────────────────────────────────┐
  WU-B01 dtp-db 스캐폴딩 ─┤                                             │
  WU-B02 스키마① 테넌트·인증 ─┐                                         │
  WU-B03 스키마② Title/Edition/Role ─┤                                  │
  WU-B04 스키마③ 자원·오버라이드 ─┤                                     │
  WU-B05 스키마④ Document/Book/OutputJob ─┤                            │
  WU-B06 스키마⑤ Asset/Article ─┘                                       │
  WU-B07 마이그레이션+CHECK+db-schema.md ──                             │
  WU-B08 resolveEffectiveResources ──                                   │
  WU-B09 dtp-storage (파일타입 5종+프로바이더) ──                         │
  WU-B10~B13 dtp-dto (스캐폴딩+도메인별 Zod) ──                          │
  WU-B14 권한 평가기(순수 함수)+워크플로 매트릭스 ──                     │
  WU-B15 spine 계산(packages/dto) ───────────────────────────────────────┘
Phase C (API & 데몬)  ← Phase B 전체 선행
  WU-C01 API 스캐폴딩+bigint-json 인프라
  WU-C02 공통 lib·에러코드 등록
  WU-C03 auth 모듈
  WU-C04a system: company 부트스트랩 + 기본 계정 (IP 화이트리스트)
  WU-C04 admin: company/dept/user
  WU-C05 admin: role-assignment
  WU-C06 admin: resource(font/color/unit/output-preset)
  WU-C07 콘텐츠 공통 게이트(assertEditionPermission)
  WU-C08 title 모듈          WU-C09 edition 모듈(상태전이·fork)
  WU-C10 document 모듈(콘텐츠·잠금 TTL·배치 동기화·202 출력)
  WU-C11 asset 모듈          WU-C12 article 모듈
  WU-C13 output-job 모듈
  WU-C14 layout-session(WS/MCP/OAuth) 마운트
  WU-C15 pdf-gen 스캐폴딩+DtpPdfResourceProvider
  WU-C16 output-job-worker(claim/heartbeat/reaper)
  WU-C17 Phase C 통합 검증
Phase D (호스트 & BOOK_EXTENSION)  ← Phase C 선행
  WU-D01 apps/dtp/layout 호스트 스캐폴딩
  WU-D02 BOOK WU-01~09 (엔진 — 사용자 승인 필수, dist 게이트)
  WU-D03 BOOK WU-10b (extractPostData bookContext)
  WU-D04 BOOK WU-11 (generateBookPdf + 데몬 BOOK 확장 — 조정본)
  WU-D05 BOOK WU-12~18 (편집기 북 UI·프리플라이트)
  WU-D06 BOOK WU-20~21 (book DTO + book API 모듈)
  WU-D07 BOOK WU-22 (ApiBookAdapter/LocalFileBookAdapter)
  WU-D08 BOOK WU-19 사전충족 확인 + WU-18 통합 검증
Phase E  ← Phase D 선행
  WU-E01 apps/dtp/system (필수 — 부트스트랩 진입점)
  WU-E02 전체 통합 검증(화면↔PDF 동일성 E2E 포함)
```

---

## 1. 공통 준수 규칙 (모든 WU 적용)

### 1.1 RULES.md 매핑 — 위반 시 즉시 반려

| 규칙 앵커 | 요구 | DTP 적용 지점 |
| --- | --- | --- |
| `RULES.md#code-standards` | `strict: true`, `any` 금지(`unknown`+가드), 명시적 반환 타입, **type-first**(확장 시만 `interface`), **arrow-first**, `exactOptionalPropertyTypes` 준수 — 옵셔널 필드 값은 `...(v !== undefined && { k: v })` 조건부 스프레드, 명시적 `undefined` 할당 금지, 매직 넘버 금지(상수 추출), `console.*` 금지 | 모든 `.ts`/`.tsx` |
| `RULES.md#code-standards` (네이밍) | 파일 kebab-case, 클래스 PascalCase, 타입 별칭 PascalCase, 함수/메서드 camelCase+동사 접두, 상수 SCREAMING_SNAKE, enum명 PascalCase/값 SCREAMING_SNAKE, private 멤버 `_` 접두 | 모든 파일. 컨트롤러/서비스는 **화살표 함수 클래스 속성**으로 정의(CTS 패턴 — `this` 바인딩) |
| `RULES.md#barrels` | 디렉터리마다 `index.ts` 배럴이 **자기 로컬 모듈만** 재수출. 일반 파일의 pass-through `export { X } from '...'` 금지, 패키지 barrel 깊은 import 금지, 자기 디렉터리 배럴 import 금지(순환) | 모든 신규 디렉터리. 상대 import는 `.js` 확장자 명시(NodeNext) |
| `RULES.md#dto` | 모든 요청 Zod 스키마·응답 타입은 **`packages/dtp/dto` 단일 소스**. 타입은 `z.infer`로만 추론(수기 `interface` 병행 금지), 프레임워크(Express/Prisma/React) import 금지, 응답은 순수 `type`(`.response.ts`), 라우터에서는 `.safeParse()` + 422 처리 | `packages/dtp/dto` + API 라우트 |
| `RULES.md#logger` | `createLogger('ContextName')` from `@publix/core`. 구조화 데이터 2번째 인자. 민감정보 로깅 금지 | 모든 서비스/데몬 |
| `RULES.md#bigint-json` | `BigInt` 컬럼(`OutputJob.bytes`, `AssetVersion.bytes`, `CompanyLimit.storageBytes`)이 포함된 경로는 **`bigintJson`**(`@publix/core) + `bigintJsonMiddleware()`(Express `express.json()` 대체) + `bigintFetch`(클라이언트) 필수. 네이티브 `JSON.stringify` 금지, `BigInt→Number` 캐스팅 금지. 구현은 `ts-bigint-json` 스킬(§WU-C01) | API 전역 + 프론트 |
| `RULES.md#ui` | UI 프리미티브는 오직 `@publix/ui`. 앱 로컬 `components/ui/`·`components.json` 금지. `SelectValue`는 항상 라벨(`items` prop 또는 children 함수). 토큰은 `packages/ui/src/theme.css` 단일 소스 | `apps/dtp/layout`, `apps/dtp/system` |
| `RULES.md#contract-compliance` | 엔드포인트 구현 완료 전 본 문서 부록 B(엔드포인트 계약)와 상태코드·에러코드 대조 | API 모든 엔드포인트 |

**환경변수 접근:** Node 서버(`apps/dtp/api`, `apps/dtp/pdf-gen`)는 `process.env`(CTS API와 동일). Vite 클라이언트(`apps/dtp/layout`, `apps/dtp/system`)는 오직 `import.meta.env`.

### 1.2 토폴로지 프리플라이트 (AGENTS.md 계승)

| 소비자 | 소비 대상 | 게이트 |
| --- | --- | --- |
| **CTS 전체**(`@publix/cts-api`·`@publix/cts-layout`·`@publix/cts-system`·`@publix/cts-pdf-gen`·`@publix/cts-dto`) | `layout-element` dist·`layout-editor`·`pdf-renderer`·`layout-session`·`core`·`dto`·`ui` | **CTS는 북 미사용** — 본 계획의 공유 패키지 변경 WU는 §1.6 CTS 무회귀 게이트 필수 |
| `packages/layout-editor`, `packages/pdf-renderer`, `apps/cts/pdf-gen`, **`apps/dtp/api`(type-only 추가)**, `apps/dtp/pdf-gen` | `layout-element`의 **빌드된 `dist/`** | `layout-element` 수정 후 반드시 `pnpm --filter layout-element build` → 하위 패키지 타입체크·테스트. `apps/dtp/api`는 `DocumentData` **타입 전용 import**만 허용(런타임 의존 금지) |
| `apps/dtp/api`, `apps/dtp/pdf-gen` | `packages/dtp/db`, `packages/dtp/storage` — **TS 소스 직접 소비**(`main: ./src/index.ts`, dist 없음) | `prisma generate` 후에만 `tsc` 통과 가능 |
| `packages/pdf-renderer` | DB/스토리지 직접 의존 **금지** — `PdfResourceProvider`/`BookDataSourceAdapter` IoC만 | DTP·CTS DB import 발견 시 반려 |
| `packages/layout-editor` | 백엔드 API 직접 호출 **금지** — `BookHostAdapter` IoC만 | `fetchApi` import 발견 시 반려 |

### 1.3 패키지 계승 공통 형식 (CTS 3패키지 실사 기준)

`packages/dtp/*` 3개 패키지(db/dto/storage)는 다음 형식을 그대로 따른다(§2 원천 참조):

- `"private": true`, `"version": "0.0.1"`, `"type": "module"`, `"main": "./src/index.ts"` — **TS 소스 직접 소비, `build` 스크립트 없음, dist 없음**.
- 스크립트: `typecheck: "tsc --noEmit"`, `test: "vitest run"`(테스트 없는 초기 단계는 `--passWithNoTests`).
- `tsconfig.json`: `{ "extends": "../../core/tsconfig/base.json", ... }` (Node API 사용 패키지는 `"compilerOptions": { "types": ["node"] }` 추가).
- 테스트: Vitest, 소스와 동일 위치 `*.test.ts`.
- 각 패키지 루트에 `AGENTS.md` 작성(CTS 대응 패키지의 것을 편집 — 커맨드/권한/구조만).

### 1.4 승인 필요 작업 (사용자 승인 전 금지)

- `pnpm add` / `pnpm remove` (신규 의존성) 및 워크스페이스 등록 후 최초 `pnpm install`(락파일 갱신)
- `pnpm --filter @publix/dtp-db db:migrate`(실제 DB 스키마 변경), `db:push`
- `packages/layout-element/` 수정 전체(BOOK WU-01~09 — WU-D02)
- 파일/디렉터리 삭제, `git commit/push`, 전체 빌드/배포
- 자동 수행 가능: 파일 읽기, `tsc --noEmit`, 단일 테스트 파일 실행, `prisma validate`/`prisma generate`(마이그레이션 제외)

### 1.5 검증 명령 규약

- 패키지 타입체크: `pnpm --filter <pkg> exec tsc --noEmit` (패키지 디렉터리 내 `pnpm tsc --noEmit` 동등)
- 단일 테스트: `pnpm --filter <pkg> exec vitest run <path>`
- Prisma: `pnpm --filter @publix/dtp-db exec prisma validate` / `exec prisma generate`
- 병렬 실행 금지: `apps/dtp/api` 테스트는 `fileParallelism: false`(CTS 동일 — DB 테스트 병렬 충돌 방지)

### 1.6 CTS 무회귀 계약 — CTS는 북(book)을 사용하지 않는다

웹CTS는 북 기능을 전혀 사용하지 않는다(신문 = 단일 문서 지면 편집, `NEWSPAPER_PROFILE`). 따라서 본 계획의 어떤 WU도 **CTS의 동작·직렬화·렌더 결과·API 계약을 변화시켜서는 안 된다.** 공유 패키지를 수정하는 WU는 아래 티어 규칙과 게이트를 예외 없이 적용한다.

**티어 규칙:**

| 티어 | 대상 | 허용 변경 | 수정하는 WU |
| --- | --- | --- | --- |
| Tier 0 — CTS 전용 | `apps/cts/*`, `packages/cts/*` | **수정 금지**(D1 — 원천 패턴으로만 읽기) | 없음 |
| Tier 1 — 공유·순수 부가 | `packages/core`, `packages/dto`, `packages/ui` | 신규 파일 + 배럴 `export` 1줄 추가만. **기존 export·기존 테스트·기존 에러코드·기존 토큰 수정 금지** | WU-B15(dto), WU-C01(core), WU-C02(core), (필요시 ui) |
| Tier 2 — 공유·동작 변경 | `packages/layout-element`, `packages/layout-editor`, `packages/pdf-renderer` | 오직 **옵셔널 파라미터 + 피처 게이트** 방식. **비-북(북 컨텍스트 미지정) 경로는 직렬화·레이아웃·PDF 전부 기존과 byte-identical**(BOOK 원문 §2.2). CTS가 소비하는 퍼블릭 API 시그니처 파괴 금지 | Phase D(WU-D02·D03·D04·D05) |
| Tier 2' — 세션 공유 | `packages/layout-session` | **수정 0건**(DTP는 포트 주입만 — 설계 D6) | 없음 |

**CTS 무회귀 게이트 — 해당 티어의 WU 완료 기준에 반드시 포함:**

- Tier 1 변경 WU(core·dto·ui) 완료 시:

  ```bash
  pnpm --filter @publix/core exec vitest run          # (core 변경 시) 기존 테스트 전량
  pnpm --filter @publix/dto exec vitest run           # (dto 변경 시) 기존 테스트 전량
  # CTS 소비자 타입체크:
  pnpm --filter @publix/cts-api exec tsc --noEmit
  pnpm --filter @publix/cts-dto exec tsc --noEmit
  pnpm --filter @publix/cts-pdf-gen exec tsc --noEmit
  ```

- Tier 2 변경 WU(WU-D02·D03·D04·D05) 완료 시 — Tier 1 게이트에 추가:

  ```bash
  pnpm --filter layout-element build                  # dist 게이트(§1.2)
  pnpm --filter layout-element exec vitest run         # 전체 회귀 — 비-북 byte-identical 테스트 포함
  pnpm --filter layout-editor exec tsc --noEmit
  pnpm --filter layout-editor exec vitest run          # NEWSPAPER_PROFILE(CTS) 프로파일 테스트 포함
  pnpm --filter @publix/pdf-renderer exec tsc --noEmit
  pnpm --filter @publix/pdf-renderer exec vitest run   # 기존 문서 PDF 테스트(북 미지정 경로)
  pnpm --filter @publix/cts-pdf-gen exec vitest run    # CTS pdf-gen 9/9 — CTS 무회귀 증명
  pnpm --filter @publix/cts-api exec tsc --noEmit
  pnpm --filter @publix/cts-layout exec tsc --noEmit
  ```

- Phase D 종료(WU-D08): 위 전부 + **CTS MCP e2e 스위트 전량 재확인**(`pnpm test:e2e` — 기준선 49/49, BOOK WU-18과 동일 시점).
- **북 피처 게이트 원칙:** `book` 피처 플래그·북 패널·부장문 다이얼로그·북 프리플라이트는 **`DTP_PROFILE`에서만 활성화**한다. `NEWSPAPER_PROFILE`(CTS)에서는 활성·노출 0건이어야 하며, 모든 북 UI·기능 등록은 `features.book` 게이트 뒤에서만 수행된다(WU-D05). `book` 게이트가 CTS 프로파일에 추가되는 것을 발견하면 반려다.
- 공유 패키지 변경이 위 게이트를 통과하지 못하면 **해당 WU는 완료될 수 없다** — 원복하거나 게이트를 통과하도록 옵셔널/게이트 방식으로 재구현한다.

---

## 2. 원천 패턴 참조표 — WU 착수 전 필독 파일

그린필드 에이전트는 "무에서 발명"하지 않는다. 아래 파일이 각 주제의 **정확한 구현 원형**이다. 해당 WU의 「원천」 열에 있는 파일을 먼저 읽는다.

### 2.1 패키지 스캐폴딩·스키마·스토리지·DTO 원형

| 주제 | 원천 파일 (절대경로) | 계승할 것 |
| --- | --- | --- |
| db 패키지 형식 | `packages/cts/db/package.json`, `prisma.config.ts`, `tsconfig.json`, `.gitignore`, `.env.example` | 스크립트(`db:generate`/`db:push`/`db:migrate`에 `--schema prisma/schema.prisma`), Prisma 7 `prisma-client` 제너레이터 + `prisma.config.ts`의 `defineConfig`/`datasource.url` 주입, `src/generated/` gitignore |
| PrismaClient 싱글턴 | `packages/cts/db/src/lib/client.ts` | pg `Pool` + `PrismaPg` 어댑터 + `globalThis` dedup + `beforeExit` disconnect + `dotenv/config`. DTP는 `DTP_DATABASE_URL` 사용 |
| Prisma 에러 가드 | `packages/cts/db/src/lib/prisma-errors.ts` | `isPrismaError` 타입 가드 |
| 스키마 모델 관례 | `packages/cts/db/prisma/schema.prisma` | `uid @id @default(uuid())`, `@@map("snake_case")`, 다중단어 필드 `@map`, 감사 컬럼(`createdUserUid`/`updatedAt` 등) + 명명된 `@relation(..., onDelete: SetNull)`, 락 인덱스 `@@index([isLock, lockUserUid])`, 로그 인덱스 `@@index([companyUid, createdAt(sort: Desc)])` |
| 인증·OAuth 테이블 원형 | `packages/cts/db/prisma/schema.prisma` 중 `UserToken`, `Log`, OAuth 관련 모델들(`OAuthClient`/`AgentGrant`/코드·토큰 저장 모델) | 필드 단위 이관(표명만 `dtp_` 접두). `packages/layout-session/src/oauth/oauth.ports.ts`의 레코드 형상과 1:1 대응 |
| 스토리지 전체 구조 | `packages/cts/storage/src/{file-types.ts, path-builder.ts, types.ts, providers/local-storage-provider.ts, index.ts}` | `FileTypeDef`, `IStorageProvider` 인터페이스 **원문 그대로**, `buildStoragePath(type, companyUid, uid, extension, dates?)` (확장자 앞 점 없음), `LocalStorageProvider` 구현(`save`가 상대경로 반환, `delete` 멱등, `writeRaw`/`copyRaw`) |
| DTO 패키지 구조 | `packages/cts/dto/package.json`, `tsconfig.json`, `vitest.config.ts`, `src/index.ts`, `src/shared/pagination.schema.ts`, `src/section/section.schema.ts` | 도메인 폴더 kebab-case + `{domain}.{schema,response,enum}.ts`, `z.infer` 타입, 배럴 `.js` 확장자, 공용 `paginationSchema` 계승(동일 파일 복제본 작성) |
| Flat Module API | `apps/cts/api/ARCHITECTURE.md`, `AGENTS.md`, `src/app.ts`, `src/modules/admin/section/section.{route,controller,service}.ts`, `src/modules/admin/admin.{route,middleware}.ts` | 미들웨어 순서, 마운트 순서, 3~4파일 모듈 구조, 화살표 함수 컨트롤러, 응답 봉투 `{ ok: true, data }` / `{ ok: false, message, code }`, ZodError→422 |
| Company isolation | `apps/cts/api/src/lib/{request-guards.ts, scope-assertions.ts, db-error.ts}`, `AGENTS.md` "Company isolation" 절 | 모든 `where`에 `companyUid`, `assert*Ownership` 선검증, `getByUid` 소유권 후검(불일치→404), `throwPrismaAsHttpError`(P2002→422, P2025→404) |
| JWT 인증 | `apps/cts/api/src/modules/auth/*` (service/middleware/route/controller/types/cookie-options/express.d.ts), `AUTH.md` | HS256(`jose`)+HttpOnly 쿠키(`access_token`/`refresh_token`), `UserToken` 단일 세션 정책, `pg_advisory_xact_lock` 회전, `createAuthenticate` 팩토리(진행중 dedup+grace cache), `req.user: AuthUserEntity` |
| 감사 로그 | `apps/cts/api/src/modules/log/{log.service.ts, log-context.ts, request-id.middleware.ts}` | `logService.log(actor, entry)` best-effort, `extractActor`, `requestId` 전파 |
| MCP 카탈로그 | `packages/cts/dto/src/agent/cts-tool-catalog.ts`, `packages/dto/src/agent/` (`RemoteEditorCatalogEntry`, `AGENT_SCOPES`) | DTP 카탈로그의 작성 양식 |

### 2.2 공유 패키지 공개 API (DTP가 구현할 인터페이스 — 원문)

아래 4개 인터페이스는 **수정 불가 계약**이다. DTP 구현체는 이 형상을 정확히 만족해야 한다.

```ts
// packages/pdf-renderer/src/adapters/book-data-source.adapter.ts (원문)
export type PdfBookDocumentEntry = { id: string; title: string; sourceRef: string };
export type PdfBookManifest = { id: string; name: string; documents: PdfBookDocumentEntry[] };
export type BookDataSourceAdapter<TBook extends PdfBookManifest = PdfBookManifest> = {
  loadBook: () => Promise<TBook>;
  loadDocument: (entry: PdfBookDocumentEntry) => Promise<DocumentData | null>;
};
export type PdfResourceProvider = {
  loadFonts: () => Promise<FontEntry[]>;
  loadColors: () => Promise<ColorSet>;
  resolveWorkImage: (imageUrl: string) => Promise<string | null>;
  resolveOriginalImage: (imageUrl: string) => Promise<RealImageInfo | null>;
};
// 보조 타입 (packages/pdf-renderer/src/document-pdf/types.ts)
export type FontEntry = { family: string; base64Data: string };
export type ColorSet = Record<string, { c: number; m: number; y: number; k: number }>;
export type RealImageInfo = { absolutePath: string; skipPathExtraction: boolean };
// 렌더링 진입점 (packages/pdf-renderer/src/document-pdf/)
generateDocumentPdf(input: { pageData: DocumentData; provider: PdfResourceProvider;
  fonts?: FontEntry[]; colorSet?: ColorSet; printMarks?: PrintMarksOptions }): Promise<{ pdfPath: string }>;
extractPostData(options: { documentData: DocumentData; fonts: FontEntry[]; colorSet: CMYKColorSet }): Promise<ExtractPostDataResult>;
renderPdf(options: { pages: AsyncIterable<PagePostData | ExtractedSpreadRecord>; fonts: FontEntry[];
  realImages: Map<string, RealImageInfo>; outputDir: string; chunkPages?: number;
  printMarks?: PrintMarksOptions; linkAnnotations?: PdfLinkAnnotationSpec[]; outlines?: PdfOutlineNodeSpec[] }): Promise<{ finalPdfPath: string }>;
mergePdfs(options: { inputPaths: string[]; outputPath: string }): Promise<void>;
```

```ts
// packages/layout-session/src/session/layout-session.ports.ts (원문 요지)
export type LayoutSessionUser = { uid: string; name: string; companyUid: string };
export type LayoutSessionGatewayPorts = {
  verifyAccessToken: (token: string) => Promise<LayoutSessionUser | null>;
  isLayoutOwnedByCompany: (layoutUid: string, companyUid: string) => Promise<boolean>;
  getMcpLimit: (companyUid: string) => Promise<number>;  // -1 = MCP 비활성화
  auditAgentDetached?: (input: AgentDetachedAuditInput) => Promise<void>;
  path?: string;   // 기본 '/ws/layout'
  hub?: LayoutSessionHub;
};
// 마운트: attachLayoutSessionGateway(server, ports) — app.listen 후 HTTP 서버에 upgrade 연결
```

```ts
// packages/layout-session/src/oauth/oauth.ports.ts (요지 — 전체 원문은 해당 파일 필독)
export type OAuthPorts = { store: OAuthStore; quota: OAuthQuotaPort; sessionProbe: SessionProbe; audit?: OAuthAuditPort };
// createOAuthCore(ports) → { bearerAuth, confirmRouter, createAuthorizationServerRouter,
//   oauthPreAuthRateLimit, dcrRateLimit, startSweep, stopSweep, assertConfig }
// MCP: buildMcpServer(agent: AgentContext, config: McpServerConfig, audit?, options?)
//   McpServerConfig = { catalog: RemoteEditorCatalogEntry[]; skillSections?; extraRegistrars?; hub?; serverInfo? }
//   requireAgent(req) → AgentContext { agentKey, clientId, userUid, userName, companyUid, scopes }
```

```ts
// packages/cts/storage/src/types.ts (원문 — dtp-storage가 동일 인터페이스 채택)
export interface IStorageProvider {
  save(fileType: string, companyUid: string, uid: string, data: Buffer, extension: string,
       dates?: { pubDate?: string; createdAt?: Date }): Promise<string>;  // 상대경로 반환
  getPath(relativePath: string): string;
  read(relativePath: string): Promise<Buffer>;
  delete(relativePath: string): Promise<void>;
  writeRaw(relativePath: string, data: Buffer): Promise<void>;
  copyRaw(relativePath: string, sourcePath: string): Promise<void>;
  validateExtension(fileType: string, extension: string): void;
}
```

### 2.3 CTS API app.ts 미들웨어·마운트 순서 (WU-C01/C14 원형)

```text
cors({ credentials: true, origin: true })
→ express 계열 JSON 파서(DTP는 bigintJsonMiddleware, RULES.md#bigint-json)
→ express.urlencoded({ extended: true })
→ cookieParser()
→ (DTP: bigintJsonMiddleware 가 JSON 파서를 대체 — 상기 참조)
→ requestIdMiddleware
→ TRUST_PROXY 처리
→ 라우트 마운트: /auth → /system(IP 화이트리스트, 업체 스코프 밖) → /admin(권한) → 콘텐츠 라우트들 → /storage(에셋 스트림) →
   OAuth( /authorize/confirm → /register → /token → /revoke → createAuthorizationServerRouter() ) →
   /agent/grants → /mcp/layout → /ping
→ 404 핸들러 → 에러 핸들러(ZodError→422 VALIDATION_ERROR, HttpError→status+code, 기타→500)
→ app.listen → attachLayoutSessionGateway(server, dtpLayoutSessionPorts)
```

주의(CTS 실사에서 확인된 문서-코드 불일치, DTP는 코드 기준): `HttpError`는 `@publix/core`에서 import(앱 로컬 `@/lib/http-error`는 존재하지 않음). CTS의 Decimal 직렬화 미들웨어(`decimalJsonMiddleware`)는 Decimal 전용이며 **BigInt를 처리하지 않는다** — DTP는 `bigintJsonMiddleware`를 쓰고 Decimal 필드(판형 mm 등)는 응답 매퍼에서 `Number()`로 명시 변환한다(§WU-C01).

---

## 3. 현재 구현 상태와 목표 토폴로지

### 3.1 Phase A 완료 자산 (재활용 — 재구축 금지)

| 자산 | 상태 | DTP가 소비하는 방식 |
| --- | --- | --- |
| `packages/pdf-renderer` (`@publix/pdf-renderer`) | ✅ 추출 완료 | `generateDocumentPdf`/`PdfResourceProvider`/`BookDataSourceAdapter`. **`book-pdf`(`generateBookPdf`)·`bookContext`는 WU-10b·11에서 확장** |
| `packages/layout-session` (`@publix/layout-session`) | ✅ 추출 완료 | `attachLayoutSessionGateway`(WS), `createOAuthCore`(OAuth 2.1), `buildMcpServer`(MCP) — DTP 어댑터만 주입 |
| `apps/cts/pdf-gen` (`@publix/cts-pdf-gen`) | ✅ 이동 완료 | **참고 구현체로만 사용**(`CtsPdfResourceProvider` 원형). DTP 데몬은 `apps/dtp/pdf-gen`에 신규 |
| `@publix/core`의 `HttpError`/`readIntEnv`/`createTokenBucket` | ✅ 공용화 완료 | DTP API/데몬에서 직접 import |
| `packages/dto`의 중립 DTO(`AGENT_SCOPES`, MCP envelope 등) | ✅ 이동 완료 | DTP MCP 카탈로그가 `RemoteEditorCatalogEntry`를 import |

### 3.2 DTP 신규 구축 대상 (Phase B·C·D·E 완료 — 본 문서의 범위)

```
pnpm-workspace.yaml            # ✅ WU-B00 완료: 'apps/dtp/*', 'packages/dtp/*' 글롭 추가
packages/dtp/
├── db/        # ✅ WU-B01~B08 완료 — Prisma 스키마(§6~8 전체) + resolveEffectiveResources + db-schema.md + 마이그레이션 적용 완료(publix_dtp)
├── dto/       # ✅ WU-B10~B14 완료 — Zod 요청/응답 + 권한 평가 순수 함수
└── storage/   # ✅ WU-B09 완료 — 파일타입 5종 + 경로 빌더 + LocalStorageProvider
apps/dtp/
├── api/       # ✅ Phase C 완료 — Express 5 Flat Module + WS/MCP/OAuth 마운트
├── pdf-gen/   # ✅ Phase C 완료 — OutputJob 폴링 출력 데몬
├── layout/    # ✅ Phase D 완료 — 편집기 호스트(DTP_PROFILE)
└── system/    # ✅ Phase E 완료(필수) — 관리 콘솔(company·기본 계정 부트스트랩 진입점)
e2e/dtp/        # ✅ Phase E 완료 — DTP 통합 E2E Playwright 스위트(부트스트랩 UI + 시나리오 2~7)
```

### 3.3 핵심 도메인 규칙 인덱스 (구현 중 수시 대조 — 전문은 설계 문서 해당 절)

| 규칙 | 설계 절 | 구현 WU |
| --- | --- | --- |
| 단일 `Edition` + `Title.publicationType` 구분 + 도서/잡지 선택 필드 | 설계 §6.2-2 | B03, C09 |
| 인쇄·제본 사양 + 책등 폭 자동 계산 + 중철 4배수 | 설계 §6.2-3 | B03, B15, C09 |
| `PUBLISHED`/`ARCHIVED` 전원 쓰기 금지(409 `EDITION_IMMUTABLE`) | 설계 §6.2-4 | C07, C09, C10 |
| `fork` 5단계 트랜잭션(스토리지 복사 + 매핑 테이블 치환 + 에셋 공유 참조) | 설계 §6.2-4 | C09 |
| `OutputJob` 큐 + `FOR UPDATE SKIP LOCKED` 원자 클레임 + Reaper | 설계 §6.2-5 | B05, C16 |
| 권한 5단계 평가(관리자 단축→후보 수집→구체 우선→동레벨 DENY>ALLOW→합집합) | 설계 §6.3 | B14, C07 |
| 워크플로 상태×역할 행위 매트릭스 | 설계 §6.3 | B14, C07 |
| `RoleAssignment` XOR CHECK(주체/스코프) | 설계 §6.3 | B03, B07 |
| 리소스 단일 해석 `resolveEffectiveResources` (문서 스냅샷 > Title 오버라이드 > Company 기본) | 설계 §6.4 | B08, C06, C15 |
| 북 DB 모델 + 2단계 음수 오프셋 재정렬 + 잠금 TTL(15분·heartbeat·강제 해제) | 설계 §7.5 | B05, C10, D06 |
| 하이브리드 DAM + 불변 `AssetVersion`(원본/프록시 분리) + 파생 `AssetPlacement` | 설계 §8.1~8.3 | B06, C10, C11 |
| `Article` 출판물 소속 + v1 단방향 배치 + 수동 갱신 | 설계 §8.4 | B06, C12 |
| HTTP 핸들러 내 동기 북 PDF 생성 금지(202 + 큐) | 설계 §10-5 | C10, C13, D06 |
| `storageUid`/`origStorageUid`/`proxyStorageUid`/`pdfStorageUid` = **storage 상대경로**(uid 아님) | 본 문서 확정(§WU-B09) | B05, B06, C09~C13 |

---

## 4. WU 공통 형식

각 WU는 다음 항목을 항상 포함한다.

- **목표:** 이 WU가 끝났을 때 존재해야 하는 것.
- **선순 조건:** 착수 전 완료되어 있어야 하는 WU/승인.
- **원천 패턴:** 착수 전 필독 파일(§2 참조표의 행).
- **대상 파일:** `[CREATE]`/`[MODIFY]` + 정확한 경로.
- **구현 명세:** 파일별·단계별 지시. 코드 계약(시그니처·SQL·트랜잭션 순서)은 원문으로 제시.
- **필수 테스트:** 생성해야 할 테스트 파일과 **반드시 포함되어야 하는 단언**(누락 시 반려).
- **검증 명령:** WU 완료 판정 명령(순서대로 전부 GREEN).
- **완료 기준:** 명시적 체크리스트.

> **테스트 작성 규칙(전 WU 공통):** 순수 로직은 fixture 배열/입력값으로 실패 가능성이 있는 단언(기하/조합/상태 전이의 수치·순서·거절 여부). 서비스 통합 테스트는 `apps/dtp/api` vitest 셋업(`src/test/setup.ts` — 로컬 DB `DTP_DATABASE_URL`, 마이그레이션 적용 상태)을 따른다. 통합 테스트가 로컬 DB를 요구하는 WU는 완료 기준에 "로컬 DTP DB 마이그레이션 적용"을 명시한다. 타이밍 기반 통과(sleep 후 성공) 금지.

---

# Phase B — 데이터·스토리지·DTO 기반

> **Phase B 공통 선순:** WU-B00. **공통 완료 조건(Phase B 끝):** `pnpm -r typecheck`에서 신규 4패키지 GREEN(단, `@publix/dtp-db`는 B07의 `prisma generate` 이후), Phase B 지정 테스트 전부 GREEN, 마이그레이션 적용 + `db-schema.md` 동기화.
> **진행 상태 (2026-12-18):** WU-B00~B15 **완료**(Prisma validate/generate·타입체크·지정 테스트 GREEN, `db-schema.md` 30모델 동기화, `publix_dtp` DB 생성 + 마이그레이션 2건 적용 + `migrate status` drift 없음 + XOR CHECK 제약 검증 완료).

---

## WU-B00: 워크스페이스 등록 및 디렉터리 골격 — ✅ 완료 (2026-12-18)

- **목표:** `packages/dtp/*`, `apps/dtp/*`가 pnpm 워크스페이스에 등록되어 이후 WU의 `workspace:*` 의존성이 해석된다.
- **선순 조건:** 없음.
- **원천 패턴:** `pnpm-workspace.yaml`.
- **대상 파일:**
  - `[MODIFY]` `pnpm-workspace.yaml`
- **구현 명세:**
  1. `packages` 목록에 두 글롭을 추가한다(**필수 — `packages/*`는 1단계만 매칭하므로 `packages/dtp/db`는 매칭되지 않는다**):

     ```yaml
     packages:
       - "apps/*"
       - "apps/cts/*"
       - "apps/dtp/*"
       - "packages/*"
       - "packages/cts/*"
       - "packages/dtp/*"
     ```

  2. `allowBuilds`·`minimumReleaseAgeExclude` 등 기존 항목은 절대 건드리지 않는다.
  3. 디렉터리는 아직 생성하지 않는다(각 패키지 WU가 `package.json`과 함께 생성).
- **필수 테스트:** 없음(구성 변경).
- **검증 명령:**

  ```bash
  pnpm install --dry-run   # 락파일 실제 갱신은 사용자 승인 후 pnpm install
  ```

- **완료 기준:**
  - [x] 글롭 2개 추가, 기존 항목 무변경
  - [x] 사용자 승인 후 `pnpm install` 성공(신규 workspace 멤버 0개 시점이므로 변경 없음이 정상) — pnpm v12 워크스페이스 자동 동기화로 락파일 갱신 완료(외부 의존성 추가 없음)
  - [x] `pnpm -r exec pwd` 등으로 `apps/cts/*`가 여전히 인식됨을 확인(회귀 없음)

---

## WU-B01: `@publix/dtp-db` 패키지 스캐폴딩 — ✅ 완료 (2026-12-18)

- **목표:** Prisma 7 설정·클라이언트 싱글턴·배럴을 갖춘 빈 `packages/dtp/db`가 생성되고, `prisma validate`가 통과하는 최소 스키마(제너레이터·데이터소스만)가 준비된다.
- **선순 조건:** WU-B00.
- **원천 패턴:** `packages/cts/db/{package.json, prisma.config.ts, tsconfig.json, .gitignore, .env.example, src/lib/client.ts, src/lib/prisma-errors.ts, src/index.ts}` — 전체를 먼저 읽는다.
- **대상 파일:**

  - `[CREATE]` `packages/dtp/db/package.json`
  - `[CREATE]` `packages/dtp/db/prisma.config.ts`
  - `[CREATE]` `packages/dtp/db/prisma/schema.prisma` (헤더만 — 모델은 B02~B06)
  - `[CREATE]` `packages/dtp/db/tsconfig.json`
  - `[CREATE]` `packages/dtp/db/.gitignore`
  - `[CREATE]` `packages/dtp/db/.env.example`
  - `[CREATE]` `packages/dtp/db/AGENTS.md` (CTS db의 AGENTS.md를 DTP 네이밍으로 편집)
  - `[CREATE]` `packages/dtp/db/src/lib/client.ts`
  - `[CREATE]` `packages/dtp/db/src/lib/prisma-errors.ts`
  - `[CREATE]` `packages/dtp/db/src/index.ts`

- **구현 명세:**
  1. `package.json` — CTS db와 동일 구조, 이름/스키마 경로/env만 교체:

     ```json
     {
       "name": "@publix/dtp-db",
       "version": "0.0.1",
       "private": true,
       "type": "module",
       "main": "./src/index.ts",
       "scripts": {
         "typecheck": "tsc --noEmit",
         "test": "vitest run --passWithNoTests",
         "db:generate": "prisma generate --schema prisma/schema.prisma",
         "db:push": "prisma db push --schema prisma/schema.prisma",
         "db:migrate": "prisma migrate dev --schema prisma/schema.prisma"
       },
       "dependencies": {
         "@prisma/adapter-pg": "^7.4.2",
         "@prisma/client": "^7.4.1",
         "dotenv": "^17.2.3",
         "pg": "^8.19.0"
       },
       "devDependencies": {
         "@prisma/config": "^7.4.1",
         "@types/pg": "^8.16.0",
         "prisma": "^7.4.1",
         "typescript": "^7.0.2"
       }
     }
     ```

     (CTS와 달리 `@publix/core` 의존성은 현재 사용처가 없으므로 넣지 않는다. `resolveEffectiveResources`는 Prisma만 사용한다 — B08.)
     **의존성 버전은 루트 락파일과 일치하는 CTS `packages/cts/db/package.json`의 실제 버전을 그대로 사용한다(위 표기와 다르면 CTS 쪽 우선). 신규 의존성 추가이므로 사용자 승인 후 `pnpm install`.**
  2. `prisma.config.ts` — CTS 원형에서 env 키만 교체:

     ```ts
     import "dotenv/config";
     import { defineConfig } from "prisma/config";

     export default defineConfig({
       schema: "prisma/schema.prisma",
       migrations: { path: "prisma/migrations" },
       datasource: { url: process.env["DTP_DATABASE_URL"] },
     });
     ```

  3. `prisma/schema.prisma` 헤더 — Prisma 7 신제너레이터, **datasource에 url 없음**(config가 주입):

     ```prisma
     generator client {
       provider = "prisma-client"
       output   = "../src/generated"
     }

     datasource db {
       provider = "postgresql"
     }
     ```

  4. `.env.example`:

     ```bash
     DTP_DATABASE_URL="postgresql://user:password@localhost:5432/publix_dtp"
     ```

  5. `.gitignore`: `src/generated/` (CTS와 동일).
  6. `src/lib/client.ts` — CTS 원형을 그대로 따르되 **연결 문자열만 교체**:

     ```ts
     import "dotenv/config";
     import { PrismaClient } from "../generated/client.js";
     import { PrismaPg } from "@prisma/adapter-pg";
     import pg from "pg";

     const pool = new pg.Pool({ connectionString: process.env.DTP_DATABASE_URL });
     const adapter = new PrismaPg(pool);

     const globalForPrisma = globalThis as unknown as { prisma: PrismaClient | undefined };

     export const prisma =
       globalForPrisma.prisma ??
       new PrismaClient({
         adapter,
         log: process.env.NODE_ENV === "development" ? ["error", "warn"] : ["error"],
       });

     if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = prisma;

     process.on("beforeExit", async (): Promise<void> => {
       await prisma.$disconnect();
     });
     ```

  7. `src/lib/prisma-errors.ts` — CTS 원형과 동일(`isPrismaError`, `Prisma.PrismaClientKnownRequestError` 가드).
  8. `src/index.ts` — B07까지는 다음 3줄만(`export *` 줄은 generate 후에도 동일하게 유지):

     ```ts
     export { prisma } from "./lib/client.js";
     export { isPrismaError } from "./lib/prisma-errors.js";
     export { PrismaClient } from "./generated/client.js";
     export * from "./generated/client.js";
     ```

  9. `tsconfig.json`:

     ```json
     { "extends": "../../core/tsconfig/base.json", "include": ["src/**/*.ts"] }
     ```

- **필수 테스트:** 없음(스캐폴딩). 단 `tsc`는 **`prisma generate` 후에만** 통과 가능하다(완료 기준 참조).
- **검증 명령:**

  ```bash
  pnpm --filter @publix/dtp-db exec prisma validate
  pnpm --filter @publix/dtp-db exec prisma generate   # 빈 스키마로도 생성됨
  pnpm --filter @publix/dtp-db exec tsc --noEmit
  ```

- **완료 기준:**
  - [x] `prisma validate`·`prisma generate`·`tsc --noEmit` GREEN
  - [x] `src/generated/`가 gitignore되었는지 확인
  - [x] 스키마 datasource에 `url` 필드 없음(config 주입 방식)

---

## WU-B02: 스키마 ① — 테넌트·조직·인증·감사 — ✅ 완료 (2026-12-18)

- **목표:** `Company`/`CompanyLimit`/`Dept`/`User`(+`CompanyRole` enum), 인증(`UserToken`), OAuth 4종 모델, 감사(`Log`)가 `schema.prisma`에 정의된다.
- **선순 조건:** WU-B01.
- **원천 패턴:** `packages/cts/db/prisma/schema.prisma` — 특히 `CompanyInfo`·`DeptInfo`·`UserInfo`·`UserToken`·`Log`(및 OAuth 관련 모델 전부), 관계 명명(`@relation("ad_created_user", ..., onDelete: SetNull)`) 관례.
- **대상 파일:**
  - `[MODIFY]` `packages/dtp/db/prisma/schema.prisma`
- **구현 명세:**
  > 아래 블록은 WU-B02 초기 계획 원문이다. 업체·부서·사용자 공통 제약과 `maxUsers` 기본값은 Phase C 사후 CTS 정렬(2026-12-19)에서 변경했다. 현재 기준은 §「Phase C 구현 검증 기록」과 `packages/dtp/db/prisma/schema.prisma`다.

  1. 다음을 정의한다(전체 원문 — 이 블록을 그대로 사용한다):

     ```prisma
     enum CompanyRole {
       ADMIN
       OPERATOR
       MEMBER
     }

     model Company {
       uid        String   @id @default(uuid())
       name       String   @db.VarChar(200)
       createdAt  DateTime @default(now()) @map("created_at")
       updatedAt  DateTime @updatedAt @map("updated_at")

       depts          Dept[]
       users          User[]
       fonts          Font[]
       colors         Color[]
       units          Unit[]
       outputPresets  OutputPreset[]
       titles         Title[]
       assets         Asset[]
       articles       Article[]
       documents      Document[]
       editions       Edition[]
       books          Book[]
       outputJobs     OutputJob[]
       roleAssignments RoleAssignment[]
       limit          CompanyLimit?
       logs           Log[]

       @@map("dtp_company")
     }

     model CompanyLimit {
       uid                  String  @id @default(uuid())
       companyUid           String  @unique @map("company_uid")
       maxTitles            Int     @default(10) @map("max_titles")
       maxUsers             Int     @default(10) @map("max_users")
       storageBytes         BigInt  @default(10000000000) @map("storage_bytes")
       maxConcurrentOutputs Int     @default(1) @map("max_concurrent_outputs")
       mcpLimit             Int     @default(0) @map("mcp_limit") // -1 = MCP 비활성화(CTS 동일 의미론)
       createdAt            DateTime @default(now()) @map("created_at")
       updatedAt            DateTime @updatedAt @map("updated_at")

       company Company @relation(fields: [companyUid], references: [uid], onDelete: Cascade)

       @@map("dtp_company_limit")
     }

     model Dept {
       uid        String   @id @default(uuid())
       companyUid String   @map("company_uid")
       name       String   @db.VarChar(100)
       sort       Int      @default(0)
       createdAt  DateTime @default(now()) @map("created_at")
       updatedAt  DateTime @updatedAt @map("updated_at")

       company Company @relation(fields: [companyUid], references: [uid], onDelete: Cascade)
       users   User[]
       roleAssignments RoleAssignment[]

       @@unique([companyUid, name])
       @@index([companyUid])
       @@map("dtp_dept")
     }

     model User {
       uid         String      @id @default(uuid())
       companyUid  String      @map("company_uid")
       deptUid     String?     @map("dept_uid")
       loginId     String      @map("login_id") @db.VarChar(100)
       password    String      @db.VarChar(255)
       name        String      @db.VarChar(100)
       email       String?     @db.VarChar(255)
       companyRole CompanyRole @default(MEMBER) @map("company_role")
       isUse       Boolean     @default(true) @map("is_use")
       createdAt   DateTime    @default(now()) @map("created_at")
       updatedAt   DateTime    @updatedAt @map("updated_at")

       company Company @relation(fields: [companyUid], references: [uid], onDelete: Cascade)
       dept    Dept?   @relation(fields: [deptUid], references: [uid], onDelete: SetNull)
       tokens  UserToken[]
       roleAssignments RoleAssignment[]

       @@unique([companyUid, loginId])
       @@index([companyUid])
       @@map("dtp_user")
     }
     ```

  2. **`UserToken`** — CTS 스키마의 `UserToken` 정의를 읽어 필드 단위로 그대로 이관한다(표명만 `dtp_user_token`). 필드·인덱스·관계는 수정 금지(Phase C의 `AuthService` 회전 로직이 CTS와 동일 계약을 요구).
  3. **OAuth 4종** — CTS 스키마에서 OAuth 관련 모델(`OAuthClient`, `AgentGrant`, 인가코드 저장 모델, 토큰 저장 모델 — 정확한 모델명은 CTS 스키마에서 확인)을 찾아 **필드 단위로 그대로 이관**한다(표명 `dtp_` 접두). 이관 후 `packages/layout-session/src/oauth/oauth.ports.ts`의 `OAuthClientRecord`/`OAuthGrantRecord`/`OAuthCodeRecord`/`OAuthTokenRecord`와 필드를 대조해 1:1 대응을 확인한다(불일치 발견 시 CTS 쪽이 정답).
  4. **`Log` + DTP용 `LogAction`/`LogModule` enum** — CTS `Log` 모델의 **컬럼 구조(주체·대상·모듈·액션·before/after·metadata·인덱스)**를 그대로 이관하되 enum 값은 DTP 도메인에 맞춘다:

     ```prisma
     enum LogAction {
       CREATE
       UPDATE
       DELETE
       LOGIN
       LOGOUT
       STATUS_CHANGE
       FORK
       LOCK
       UNLOCK
       FORCE_UNLOCK
       EXPORT
       CANCEL
       AGENT_DETACHED
     }

     enum LogModule {
       AUTH
       ADMIN
       TITLE
       EDITION
       DOCUMENT
       BOOK
       ASSET
       ARTICLE
       OUTPUT
       OAUTH
     }

     model Log {
       uid          String    @id @default(uuid())
       companyUid   String    @map("company_uid")
       userUid      String?   @map("user_uid")
       userName     String?   @map("user_name") @db.VarChar(100)
       requestId    String?   @map("request_id") @db.VarChar(64)
       clientSource String?   @map("client_source") @db.VarChar(32)
       action       LogAction
       module       LogModule
       entityType   String?   @map("entity_type") @db.VarChar(64)
       entityUid    String?   @map("entity_uid")
       before       Json?     @map("before")
       after        Json?     @map("after")
       metadata     Json?
       createdAt    DateTime  @default(now()) @map("created_at")

       company Company @relation(fields: [companyUid], references: [uid], onDelete: Cascade)

       @@index([companyUid, createdAt(sort: Desc)], name: "dtp_log_company_created_idx")
       @@index([entityUid])
       @@map("dtp_log")
     }
     ```

     (CTS `Log`와 컬럼 수·의미가 다르면 CTS 원형을 따르고 enum만 DTP 것을 쓴다 — 감사 로그 소비구조(`logService`)는 CTS와 동일하게 재사용된다.)
- **필수 테스트:** 없음(`prisma validate`로 판정 — 생성 가능 테스트는 B07 이후).
- **검증 명령:** `pnpm --filter @publix/dtp-db exec prisma validate && pnpm --filter @publix/dtp-db exec prisma format`
- **완료 기준:**
  - [x] validate/format GREEN
  - [x] OAuth 4종·UserToken이 CTS와 필드 단위 동일(원천 대조 완료)
  - [x] 모든 모델 `uid @id @default(uuid())` + `@@map("dtp_*")` (CTS 원형 유지 예외: `OAuthAuthorizationCode`는 `code_hash` unique·`uid` 없음)

---

## WU-B03: 스키마 ② — Title·Edition·RoleAssignment (XOR) — ✅ 완료 (2026-12-18)

- **목표:** 설계 §6.2~§6.3의 콘텐츠 계층·권한 모델이 스키마로 확정된다. **설계 문서의 필드 목록은 하나도 누락·변경 금지.**
- **선순 조건:** WU-B02.
- **원천 패턴:** 설계 문서 §6.2~6.3(원문 Prisma 블록), CTS 스키마의 감사 컬럼·관계 명명 관례. **주의: CTS의 `EditionInfo`는 신문 판(지역은 별도 `RegionInfo`) — DTP `Edition`(발행본, 도서 판/쇄·잡지 호)과 전혀 다른 개념이므로 CTS 정의를 참조하지 않는다.**
- **대상 파일:** `[MODIFY]` `packages/dtp/db/prisma/schema.prisma`
- **구현 명세:**
  1. 다음 전체를 추가한다:

     ```prisma
     enum PublicationType {
       BOOK
       MAGAZINE
     }

     enum EditionStatus {
       DRAFT
       IN_REVIEW
       APPROVED
       PUBLISHED
       ARCHIVED
     }

     enum ForkReason {
       NEW
       REPRINT
       REVISION
     }

     enum BindingType {
       PERFECT
       SADDLE_STITCH
       HARDCOVER
     }

     enum DtpRole {
       VIEWER
       EDITOR
       REVIEWER
       APPROVER
       OUTPUT
     }

     enum PermissionEffect {
       ALLOW
       DENY
     }

     model Title {
       uid            String         @id @default(uuid())
       companyUid     String         @map("company_uid")
       publicationType PublicationType @default(BOOK) @map("publication_type")
       name           String         @db.VarChar(200)
       subtitle       String?        @db.VarChar(255)
       imprint        String?        @db.VarChar(100)
       series         String?        @db.VarChar(100)
       authorsJson    Json?          @map("authors_json")
       issn           String?        @db.VarChar(9)
       onixMetadata   Json?          @map("onix_metadata")
       sort           Int            @default(0)
       isUse          Boolean        @default(true) @map("is_use")
       createdUserUid String?        @map("created_user_uid")
       updatedUserUid String?        @map("updated_user_uid")
       createdAt      DateTime       @default(now()) @map("created_at")
       updatedAt      DateTime       @updatedAt @map("updated_at")

       company       Company       @relation(fields: [companyUid], references: [uid], onDelete: Cascade)
       createdUser   User?         @relation("title_created_user", fields: [createdUserUid], references: [uid], onDelete: SetNull)
       updatedUser   User?         @relation("title_updated_user", fields: [updatedUserUid], references: [uid], onDelete: SetNull)
       editions      Edition[]
       articles      Article[]
       assets        Asset[]
       fontPolicy    TitleFontPolicy?
       colorOverride TitleColorOverride?
       roleAssignments RoleAssignment[]

       @@unique([companyUid, name])
       @@index([companyUid])
       @@map("dtp_title")
     }

     model Edition {
       uid               String        @id @default(uuid())
       companyUid        String        @map("company_uid")
       titleUid          String        @map("title_uid")
       name              String        @db.VarChar(200)
       status            EditionStatus @default(DRAFT)
       dueDate           DateTime?     @map("due_date")
       printRun          Int?          @map("print_run")
       outputPresetUid   String?       @map("output_preset_uid")
       // 도서 선택 필드
       editionNo         Int?
       printingNo        Int?
       isbn13            String?       @db.VarChar(17)
       // 잡지 선택 필드
       volumeNo          Int?
       issueNo           Int?
       coverDate         DateTime?     @map("cover_date")
       // 계보
       parentEditionUid  String?       @map("parent_edition_uid")
       forkReason        ForkReason?
       // 인쇄·제본 사양 (설계 §6.2-3)
       trimWidthMm       Decimal?      @map("trim_width_mm") @db.Decimal(6, 2)
       trimHeightMm      Decimal?      @map("trim_height_mm") @db.Decimal(6, 2)
       bindingType        BindingType?
       paperThicknessMm  Decimal?      @map("paper_thickness_mm") @db.Decimal(6, 3)
       boardThicknessMm  Decimal?      @map("board_thickness_mm") @db.Decimal(6, 3)
       createdUserUid    String?       @map("created_user_uid")
       updatedUserUid    String?       @map("updated_user_uid")
       createdAt         DateTime      @default(now()) @map("created_at")
       updatedAt         DateTime      @updatedAt @map("updated_at")

       company        Company         @relation(fields: [companyUid], references: [uid], onDelete: Cascade)
       title          Title           @relation(fields: [titleUid], references: [uid], onDelete: Cascade)
       parentEdition  Edition?        @relation("edition_fork_lineage", fields: [parentEditionUid], references: [uid], onDelete: SetNull)
       forkChildren   Edition[]       @relation("edition_fork_lineage")
       createdUser    User?           @relation("edition_created_user", fields: [createdUserUid], references: [uid], onDelete: SetNull)
       updatedUser    User?           @relation("edition_updated_user", fields: [updatedUserUid], references: [uid], onDelete: SetNull)
       documents      Document[]
       books          Book[]
       outputJobs     OutputJob[]
       articlePlacements ArticlePlacement[]
       roleAssignments RoleAssignment[]

       @@index([companyUid, titleUid])
       @@index([titleUid, status])
       @@map("dtp_edition")
     }

     model RoleAssignment {
       uid        String           @id @default(uuid())
       companyUid String           @map("company_uid")
       userUid    String?          @map("user_uid")
       deptUid    String?          @map("dept_uid")
       titleUid   String?          @map("title_uid")
       editionUid String?          @map("edition_uid")
       role       DtpRole
       effect     PermissionEffect @default(ALLOW)
       createdAt  DateTime         @default(now()) @map("created_at")

       user    User?    @relation(fields: [userUid], references: [uid], onDelete: Cascade)
       dept    Dept?    @relation(fields: [deptUid], references: [uid], onDelete: Cascade)
       title   Title?   @relation(fields: [titleUid], references: [uid], onDelete: Cascade)
       edition Edition? @relation(fields: [editionUid], references: [uid], onDelete: Cascade)

       // 마이그레이션 SQL에 아래 2개 CHECK 제약을 반드시 추가한다 (WU-B07):
       //   chk_subject_xor: CHECK ((user_uid IS NOT NULL) <> (dept_uid IS NOT NULL))
       //   chk_scope_xor:    CHECK ((title_uid IS NOT NULL) <> (edition_uid IS NOT NULL))

       @@index([companyUid, userUid])
       @@index([companyUid, deptUid])
       @@index([companyUid, titleUid])
       @@index([companyUid, editionUid])
       @@map("dtp_role_assignment")
     }
     ```

  2. 제약 해설(구현 에이전트 필독): XOR은 PostgreSQL `CHECK`로만 강제 가능(Prisma DSL 미지원) — `WU-B07`에서 마이그레이션 SQL에 수기 추가한다. 주체/스코프 FK는 모두 `onDelete: Cascade`(사용자·부서·출판물·발행본 삭제 시 고아 행 원천 차단 — 설계 §6.3).
- **필수 테스트:** 없음(validate).
- **검증 명령:** `pnpm --filter @publix/dtp-db exec prisma validate && pnpm --filter @publix/dtp-db exec prisma format`
- **완료 기준:**
  - [x] 설계 §6.2의 Edition 필드 전부 존재(공통 5종 + 도서 3종 + 잡지 3종 + 계보 2종 + 제본 5종)
  - [x] `Title`의 도서/잡지 선택 필드가 nullable(선택 컬럼 방식 — D2)
  - [x] CHECK 제약 주석이 스키마에 명시되어 있음

---

## WU-B04: 스키마 ③ — 업체 자원·Title 오버라이드 — ✅ 완료 (2026-12-18)

- **목표:** 업체 공용 자원(Font/Color/Unit/OutputPreset)과 출판물 단위 폰트 정책·색상 오버라이드(설계 §6.4)가 정의된다.
- **선순 조건:** WU-B03.
- **원천 패턴:** `packages/cts/db/prisma/schema.prisma`의 `FontInfo`·`ColorInfo`·`UnitInfo`·`OutputInfo` — **읽고 나서 DTP 모델명으로 이관(필드는 원본 유지)**. 설계 §6.4(오버라이드 의미론).
- **대상 파일:** `[MODIFY]` `packages/dtp/db/prisma/schema.prisma`
- **구현 명세:**
  1. **`Font`/`Color`/`Unit`/`OutputPreset` 4모델** — CTS의 `FontInfo`/`ColorInfo`/`UnitInfo`/`OutputInfo`를 그대로 읽어 필드 단위 이관. 규칙:
     - 모델명은 위 DTP 이름으로, `@@map("dtp_font")`·`"dtp_color"`·`"dtp_unit"`·`"dtp_output_preset"`.
     - `companyUid` + `Company` 관계(Cascade) 유지. 유니크/인덱스(`@@unique([companyUid, name])` 등)도 CTS와 동일하게 이관.
     - `Font`의 `isUse` 매핑 오탈자(`@map("is_map")`)를 발견하면 DTP에서는 `@map("is_use")`로 수정한다(CTS의 버그 계승 금지).
     - `Color`는 CMYK 4개 Int 필드(c/m/y/k)를 유지 — `TitleColorItem`과 대응된다.
  2. **Title 폰트 정책 + 항목** (설계 §6.4 — `INHERIT_ALL`/`ALLOWLIST`/`EXTEND`):

     ```prisma
     enum TitleFontPolicyMode {
       INHERIT_ALL
       ALLOWLIST
       EXTEND
     }

     model TitleFontPolicy {
       uid        String            @id @default(uuid())
       titleUid   String            @unique @map("title_uid")
       policyMode TitleFontPolicyMode @default(INHERIT_ALL) @map("policy_mode")
       createdAt  DateTime          @default(now()) @map("created_at")
       updatedAt  DateTime          @updatedAt @map("updated_at")

       title Title           @relation(fields: [titleUid], references: [uid], onDelete: Cascade)
       items TitleFontItem[]

       @@map("dtp_title_font_policy")
     }

     model TitleFontItem {
       uid       String @id @default(uuid())
       policyUid String @map("policy_uid")
       fontUid   String @map("font_uid")
       sort      Int    @default(0)

       policy TitleFontPolicy @relation(fields: [policyUid], references: [uid], onDelete: Cascade)
       font   Font            @relation(fields: [fontUid], references: [uid], onDelete: Cascade)

       @@unique([policyUid, fontUid])
       @@map("dtp_title_font_item")
     }
     ```

  3. **Title 색상 오버라이드 + 항목** (설계 §6.4 — `OVERRIDE`/`EXTEND`/`HIDE`):

     ```prisma
     enum TitleColorOperation {
       OVERRIDE
       EXTEND
       HIDE
     }

     model TitleColorOverride {
       uid       String   @id @default(uuid())
       titleUid  String   @unique @map("title_uid")
       createdAt DateTime @default(now()) @map("created_at")
       updatedAt DateTime @updatedAt @map("updated_at")

       title Title            @relation(fields: [titleUid], references: [uid], onDelete: Cascade)
       items TitleColorItem[]

       @@map("dtp_title_color_override")
     }

     model TitleColorItem {
       uid         String             @id @default(uuid())
       overrideUid String             @map("override_uid")
       swatchKey   String             @map("swatch_key") @db.VarChar(100)
       operation   TitleColorOperation
       c           Int?
       m           Int?
       y           Int?
       k           Int?
       sort        Int                @default(0)

       override TitleColorOverride @relation(fields: [overrideUid], references: [uid], onDelete: Cascade)

       @@unique([overrideUid, swatchKey])
       @@map("dtp_title_color_item")
     }
     ```

  4. 의미론 주석(스키마에 `///` 코멘트로 기입): `swatchKey`는 `Color.name`(회사 스와치명) 기준 매칭. `OVERRIDE`/`EXTEND`는 c/m/y/k 필수, `HIDE`는 c/m/y/k null(서비스 레벨 검증 — WU-C08).
- **필수 테스트:** 없음(validate).
- **검증 명령:** `pnpm --filter @publix/dtp-db exec prisma validate && pnpm --filter @publix/dtp-db exec prisma format`
- **완료 기준:**
  - [x] CTS 자원 4모델과 필드 단위 대조 완료(누락 0건 — 대조 결과를 WU 보고에 기록)
  - [x] 오버라이드 2세트의 enum이 설계 §6.4와 정확히 일치

---

## WU-B05: 스키마 ④ — Document·Book·BookDocument·OutputJob — ✅ 완료 (2026-12-18)

- **목표:** 설계 §6.2-5·§7.5의 문서·북·출력작업 모델이 정의된다. 이 WU는 BOOK_EXTENSION WU-19의 스키마 부분을 **선반영**한다(§12 조정 명세).
- **선순 조건:** WU-B03.
- **원천 패턴:** 설계 문서 §6.2-5(OutputJob 원문 블록)·§7.5(Document/Book/BookDocument 원문 블록) — **원문에서 필드를 하나도 누락하지 않는다**. CTS 스키마의 관계 명명 관례.
- **대상 파일:** `[MODIFY]` `packages/dtp/db/prisma/schema.prisma`
- **구현 명세:**
  1. 다음 전체를 추가한다(설계 원문 + 누락된 관계 선언):

     ```prisma
     enum OutputJobStatus {
       QUEUED
       RUNNING
       COMPLETED
       FAILED
       CANCELLED
     }

     enum OutputJobTargetType {
       BOOK
       DOCUMENT
     }

     model Document {
       uid            String    @id @default(uuid())
       companyUid     String    @map("company_uid")
       editionUid     String    @map("edition_uid")
       title          String    @db.VarChar(200)
       storageUid     String    @map("storage_uid") // 'dtp-doc' 저장 상대경로 (uid가 아님 — §WU-B09)
       version        Int       @default(1)
       isLock         Boolean   @default(false) @map("is_lock")
       lockUserUid    String?   @map("lock_user_uid")
       lockExpiresAt  DateTime? @map("lock_expires_at")
       createdUserUid String?   @map("created_user_uid")
       updatedUserUid String?   @map("updated_user_uid")
       createdAt      DateTime  @default(now()) @map("created_at")
       updatedAt      DateTime  @updatedAt @map("updated_at")

       company   Company  @relation(fields: [companyUid], references: [uid], onDelete: Cascade)
       edition   Edition  @relation(fields: [editionUid], references: [uid], onDelete: Cascade)
       lockUser  User?    @relation("document_lock_user", fields: [lockUserUid], references: [uid], onDelete: SetNull)
       createdUser User? @relation("document_created_user", fields: [createdUserUid], references: [uid], onDelete: SetNull)
       updatedUser User? @relation("document_updated_user", fields: [updatedUserUid], references: [uid], onDelete: SetNull)
       bookDocuments   BookDocument[]
       assetPlacements AssetPlacement[]
       articlePlacements ArticlePlacement[]

       @@index([companyUid, editionUid])
       @@index([isLock, lockExpiresAt])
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
       numberingOptions  Json?    @map("numbering_options") // BookNumberingOptions (엔진 WU-02)
       syncOptions       Json?    @map("sync_options")       // BookSyncOptions (엔진 WU-05)
       createdUserUid    String?  @map("created_user_uid")
       updatedUserUid    String?  @map("updated_user_uid")
       createdAt         DateTime @default(now()) @map("created_at")
       updatedAt         DateTime @updatedAt @map("updated_at")

       company Company @relation(fields: [companyUid], references: [uid], onDelete: Cascade)
       edition Edition @relation(fields: [editionUid], references: [uid], onDelete: Cascade)
       styleSourceDoc Document? @relation("book_style_source", fields: [styleSourceDocUid], references: [uid], onDelete: SetNull)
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
       cachedPageRange   Json?    @map("cached_page_range")  // UI 즉시 표시용 캐시
       createdAt         DateTime @default(now()) @map("created_at")
       updatedAt         DateTime @updatedAt @map("updated_at")

       book     Book     @relation(fields: [bookUid], references: [uid], onDelete: Cascade)
       document Document @relation(fields: [documentUid], references: [uid], onDelete: Cascade)

       @@unique([bookUid, sortOrder])
       @@unique([bookUid, documentUid])
       @@index([bookUid])
       @@map("dtp_book_document")
     }

     model OutputJob {
       uid             String              @id @default(uuid())
       companyUid      String              @map("company_uid")
       editionUid      String              @map("edition_uid")
       targetType      OutputJobTargetType @map("target_type")
       bookUid         String?             @map("book_uid")
       documentUid     String?             @map("document_uid")
       outputPresetUid String?             @map("output_preset_uid")
       options         Json?               // printMarks, outputMode('pages'|'spreads'), includeBookmarks 등
       status          OutputJobStatus     @default(QUEUED)
       progress        Int                 @default(0) // 0..100
       workerId        String?             @map("worker_id") @db.VarChar(100)
       heartbeatAt     DateTime?           @map("heartbeat_at")
       pdfStorageUid   String?             @map("pdf_storage_uid") // 'dtp-book-pdf' 저장 상대경로
       totalPdfPages   Int?                @map("total_pdf_pages")
       bytes           BigInt
       errorCode       String?             @map("error_code") @db.VarChar(64)
       errorMessage    String?            @map("error_message") @db.Text
       createdUserUid  String?             @map("created_user_uid")
       startedAt       DateTime?           @map("started_at")
       finishedAt      DateTime?           @map("finished_at")
       createdAt       DateTime            @default(now()) @map("created_at")
       updatedAt       DateTime            @updatedAt @map("updated_at")

       company Company  @relation(fields: [companyUid], references: [uid], onDelete: Cascade)
       edition Edition  @relation(fields: [editionUid], references: [uid], onDelete: Cascade)
       book    Book?    @relation(fields: [bookUid], references: [uid], onDelete: SetNull)
       document Document? @relation(fields: [documentUid], references: [uid], onDelete: SetNull)
       createdUser User? @relation("output_job_created_user", fields: [createdUserUid], references: [uid], onDelete: SetNull)

       @@index([status, createdAt])
       @@index([companyUid, editionUid, createdAt])
       @@index([status, targetType, createdAt])  // 데몬 클레임 쿼리 경로 (설계 외 신규 — WU-C16)
       @@index([status, heartbeatAt])            // Reaper 쿼리 경로 (설계 외 신규 — WU-C16)
       @@map("dtp_output_job")
     }
     ```

  2. **BigInt 주의:** `bytes BigInt` → 이 컬럼이 노출되는 모든 API 경로는 `bigintJson` 직렬화 필수(RULES.md#bigint-json, WU-C01).
  3. **인덱스 신규 2종 근거:** 설계의 2개 인덱스는 유지하고, 클레임(`WHERE status='QUEUED' AND target_type=... ORDER BY created_at`)과 Reaper(`WHERE status='RUNNING' AND heartbeat_at < ...`)의 실측 쿼리 경로를 위해 2개를 추가로 둔다. 삭제 금지.
- **필수 테스트:** 없음(validate).
- **검증 명령:** `pnpm --filter @publix/dtp-db exec prisma validate && pnpm --filter @publix/dtp-db exec prisma format`
- **완료 기준:**
  - [x] 설계 원문 대조: OutputJob 20개 필드·Document 13개 필드·Book 11개 필드·BookDocument 7개 필드 전부 존재 (`OutputJob.bytes`는 설계 원문·B13 DTO 계약에 맞춰 nullable `BigInt?`)
  - [x] `BookDocument`의 `@@unique([bookUid, sortOrder])` 존재(재정렬 2단계 갱신의 전제)

---

## WU-B06: 스키마 ⑤ — Asset·Article·배치 인덱스 — ✅ 완료 (2026-12-18)

- **목표:** 설계 §8의 하이브리드 DAM·불변 버전·파생 배치 인덱스·원고 모델이 정의된다. 이 WU로 스키마 전체가 완성된다.
- **선순 조건:** WU-B05.
- **원천 패턴:** 설계 §8.1~8.4(Asset/AssetVersion 원문 블록), §8.3(AssetPlacement 파생 인덱스), §8.4(Article v1).
- **대상 파일:** `[MODIFY]` `packages/dtp/db/prisma/schema.prisma`
- **구현 명세:**
  1. `Asset`/`AssetVersion` — 설계 §8.2 원문 + 관계:

     ```prisma
     model Asset {
       uid              String    @id @default(uuid())
       companyUid       String    @map("company_uid")
       titleUid         String?   @map("title_uid") // null = 업체 공용, 값 = 출판물 전용 (하이브리드 DAM)
       name             String    @db.VarChar(255)
       mimeType         String    @map("mime_type") @db.VarChar(100)
       currentVersionNo Int       @default(1) @map("current_version_no")
       tags             String[]  @default([])
       createdUserUid   String?   @map("created_user_uid")
       createdAt        DateTime  @default(now()) @map("created_at")
       updatedAt        DateTime  @updatedAt @map("updated_at")

       company  Company   @relation(fields: [companyUid], references: [uid], onDelete: Cascade)
       title    Title?    @relation(fields: [titleUid], references: [uid], onDelete: SetNull) // 출판물 삭제 시 업체 공용으로 전환
       createdUser User? @relation("asset_created_user", fields: [createdUserUid], references: [uid], onDelete: SetNull)
       versions AssetVersion[]
       placements AssetPlacement[]

       @@index([companyUid, titleUid])
       @@map("dtp_asset")
     }

     model AssetVersion {
       uid              String   @id @default(uuid())
       assetUid         String   @map("asset_uid")
       versionNo        Int      @map("version_no")
       origStorageUid   String   @map("orig_storage_uid")   // 'dtp-asset-orig' 상대경로 (인쇄 원본)
       proxyStorageUid  String   @map("proxy_storage_uid")  // 'dtp-asset-proxy' 상대경로 (웹 편집)
       widthPx          Int      @map("width_px")
       heightPx         Int      @map("height_px")
       dpiX             Int?     @map("dpi_x")
       dpiY             Int?     @map("dpi_y")
       colorSpace       String?  @map("color_space") @db.VarChar(32) // CMYK | RGB | GRAY
       iccProfileName   String?  @map("icc_profile_name") @db.VarChar(128)
       bytes            BigInt
       sha256           String   @db.Char(64)
       createdUserUid   String?  @map("created_user_uid")
       createdAt        DateTime @default(now()) @map("created_at")

       asset Asset @relation(fields: [assetUid], references: [uid], onDelete: Cascade)
       createdUser User? @relation("asset_version_created_user", fields: [createdUserUid], references: [uid], onDelete: SetNull)

       @@unique([assetUid, versionNo])
       @@map("dtp_asset_version")
     }
     ```

  2. `AssetPlacement` — 설계 §8.3의 파생 인덱스(단일 소스는 `DocumentData` JSON이며 서버가 자동 동기화 — 수동 API 금지):

     ```prisma
     model AssetPlacement {
       uid              String   @id @default(uuid())
       companyUid       String   @map("company_uid")
       documentUid      String   @map("document_uid")
       frameId          String   @map("frame_id") @db.VarChar(100)
       assetUid         String   @map("asset_uid")
       placedVersionNo  Int      @map("placed_version_no")
       createdAt        DateTime @default(now()) @map("created_at")
       updatedAt        DateTime @updatedAt @map("updated_at")

       document Document @relation(fields: [documentUid], references: [uid], onDelete: Cascade)
       asset    Asset    @relation(fields: [assetUid], references: [uid], onDelete: Cascade)

       @@unique([documentUid, frameId])
       @@index([companyUid, assetUid])
       @@map("dtp_asset_placement")
     }
     ```

  3. `Article` + `ArticlePlacement` (설계 §8.4 v1 — 출판물 소속·단방향 배치·수동 갱신):

     ```prisma
     model Article {
       uid            String   @id @default(uuid())
       companyUid     String   @map("company_uid")
       titleUid       String   @map("title_uid")
       name           String   @db.VarChar(255)
       body           String?  @db.Text // v1: 플레인 텍스트 (빈 줄로 문단 구분)
       version        Int      @default(1)
       createdUserUid String?  @map("created_user_uid")
       updatedUserUid String?  @map("updated_user_uid")
       createdAt      DateTime @default(now()) @map("created_at")
       updatedAt      DateTime @updatedAt @map("updated_at")

       company Company @relation(fields: [companyUid], references: [uid], onDelete: Cascade)
       title   Title   @relation(fields: [titleUid], references: [uid], onDelete: Cascade)
       createdUser User? @relation("article_created_user", fields: [createdUserUid], references: [uid], onDelete: SetNull)
       updatedUser User? @relation("article_updated_user", fields: [updatedUserUid], references: [uid], onDelete: SetNull)
       placements ArticlePlacement[]

       @@index([companyUid, titleUid])
       @@map("dtp_article")
     }

     model ArticlePlacement {
       uid             String   @id @default(uuid())
       companyUid      String   @map("company_uid")
       editionUid      String   @map("edition_uid")
       documentUid     String   @map("document_uid")
       storyId         String   @map("story_id") @db.VarChar(100)
       articleUid      String   @map("article_uid")
       placedVersionNo Int      @map("placed_version_no")
       createdAt       DateTime @default(now()) @map("created_at")
       updatedAt       DateTime @updatedAt @map("updated_at")

       edition  Edition  @relation(fields: [editionUid], references: [uid], onDelete: Cascade)
       document Document @relation(fields: [documentUid], references: [uid], onDelete: Cascade)
       article  Article  @relation(fields: [articleUid], references: [uid], onDelete: Cascade)

       @@unique([documentUid, storyId])
       @@index([companyUid, articleUid])
       @@map("dtp_article_placement")
     }
     ```

  4. **v1 스코프 확정(과잉 구현 금지):** `Article`에 워크플로 상태·스레딩·양방향 동기화 없음. `ArticlePlacement`는 명시적 place API로만 생성/삭제된다(WU-C12).
- **필수 테스트:** 없음(validate).
- **검증 명령:** `pnpm --filter @publix/dtp-db exec prisma validate && pnpm --filter @publix/dtp-db exec prisma format`
- **완료 기준:**
  - [x] 설계 §8.2 원문 대조: AssetVersion 15개 필드 전부 존재, `@@unique([assetUid, versionNo])`
  - [x] `Asset.titleUid` 선택(하이브리드) — D5/O3

---

## WU-B07: 초기 마이그레이션 + XOR CHECK 제약 + db-schema.md — ✅ 완료 (2026-12-18)

- **목표:** 스키마가 실제 DB에 적용되고, `RoleAssignment`의 2개 CHECK 제약이 마이그레이션 SQL에 반영되며, 스키마 문서가 동기화된다.
- **선순 조건:** WU-B02~B06 전체. **사용자 승인 필요**(`db:migrate` — 실제 DB 스키마 변경). 로컬 PostgreSQL에 `publix_dtp` DB가 존재해야 한다(없으면 생성 후 진행).
- **원천 패턴:** `packages/cts/db/prisma/migrations/`(구조 — 존재 시), 루트 `docs/db-schema.md`(문서 양식).
- **대상 파일:**
  - `[CREATE]` `packages/dtp/db/prisma/migrations/<timestamp>_init/migration.sql` (prisma가 생성)
  - `[MODIFY]` 동 파일(CHECK 제약 추가)
  - `[CREATE]` `packages/dtp/db/docs/db-schema.md`
  - `[MODIFY]` `packages/dtp/db/AGENTS.md`(스키마 문서 동기화 규칙 기입)
- **구현 명세:**
  1. 마이그레이션 생성(적용 없이 SQL만):

     ```bash
     pnpm --filter @publix/dtp-db exec prisma migrate dev --schema prisma/schema.prisma --name init --create-only
     ```

  2. 생성된 `migration.sql` **마지막**에 아래 2문을 추가한다(설계 §6.3 원문):

     ```sql
     -- RoleAssignment XOR 무결성 (설계 §6.3)
     ALTER TABLE "dtp_role_assignment" ADD CONSTRAINT "chk_subject_xor"
       CHECK ((user_uid IS NOT NULL) <> (dept_uid IS NOT NULL));
     ALTER TABLE "dtp_role_assignment" ADD CONSTRAINT "chk_scope_xor"
       CHECK ((title_uid IS NOT NULL) <> (edition_uid IS NOT NULL));
     ```

  3. 적용(사용자 승인 후):

     ```bash
     pnpm --filter @publix/dtp-db exec prisma migrate dev --schema prisma/schema.prisma
     pnpm --filter @publix/dtp-db exec prisma generate
     ```

  4. `packages/dtp/db/docs/db-schema.md` 작성 — 루트 `docs/db-schema.md`(CTS)의 섹션 구조를 따라 DTP 전 모델의 테이블·컬럼·인덱스·제약을 문서화. **XOR CHECK 2개와 재정렬 유니크 제약(`@@unique([bookUid, sortOrder])`)을 반드시 명시.** 이후 스키마 변경 시마다 동반 갱신(루트 AGENTS.md 규칙 계승).
- **필수 테스트:** 없음 — 단 CHECK가 실제로 강제되는지 수동 확인(완료 기준).
- **검증 명령:**

  ```bash
  pnpm --filter @publix/dtp-db exec prisma migrate status
  pnpm --filter @publix/dtp-db exec prisma generate
  pnpm --filter @publix/dtp-db exec tsc --noEmit
  ```

- **완료 기준:**
  - [x] `migrate status` — 적용된 마이그레이션 2건(`init`, `add_font_title_scope`), drift 없음
  - [x] `tsc --noEmit` GREEN(생성 클라이언트 포함 전체 export 정상)
  - [x] 수동 검증: `INSERT INTO dtp_role_assignment (uid, company_uid, role, effect, created_at) VALUES (...)` 실행 시 `chk_subject_xor` 위반으로 거부되는 것을 psql 등에서 확인(스코프도 동일)
  - [x] `db-schema.md`에 전 모델·제약 기재

---

## WU-B08: `resolveEffectiveResources` 단일 해석 함수 — ✅ 완료 (2026-12-18)

- **목표:** 화면(편집기)과 PDF 데몬 양쪽이 호출하는 **유일한** 폰트·색상 해석 함수(설계 §6.4)가 `@publix/dtp-db`에 구현된다.
- **선순 조건:** WU-B07(generated client).
- **원천 패턴:** 설계 §6.4(충돌 해결 우선순위 3계층). CTS `apps/cts/pdf-gen/src/document-pdf/load-fonts.ts`·`load-colors.ts`(소비 측 원형 — 참고용).
- **대상 파일:**
  - `[CREATE]` `packages/dtp/db/src/lib/resolve-effective-resources.ts`
  - `[CREATE]` `packages/dtp/db/src/lib/resolve-effective-resources.test.ts`
  - `[MODIFY]` `packages/dtp/db/src/index.ts` (export 추가)
  - `[MODIFY]` `packages/dtp/db/package.json` (vitest가 없으므로 `vitest.config.ts` 없이 `test` 스크립트 그대로; 루트 vitest로 실행됨)
- **구현 명세:**
  1. 계약(이 시그니처를 그대로 구현):

     ```ts
     export type EffectiveFont = {
       uid: string;
       name: string;      // FontEntry.family와 동일값이어야 함 (문서 스타일이 이름으로 참조)
       fileName: string;
       extension: string;
       fileSize: number;
       sort: number;
     };

     export type EffectiveColor = { name: string; c: number; m: number; y: number; k: number };

     export type EffectiveResources = { fonts: EffectiveFont[]; colors: EffectiveColor[] };

     /** 폰트 정책 병합 — 순수 함수 (단위 테스트 대상). */
     export const applyFontPolicy = (
       companyFonts: readonly EffectiveFont[],
       titleFonts: readonly EffectiveFont[],   // Font.titleUid = titleUid인 출판물 전용 폰트
       policyMode: TitleFontPolicyMode,
       policyItems: ReadonlyMap<string, number>, // fontUid -> sort (TitleFontItem)
     ): EffectiveFont[];

     /** 색상 오버라이드 병합 — 순수 함수 (단위 테스트 대상). */
     export const applyColorOverride = (
       companyColors: readonly EffectiveColor[],
       items: ReadonlyArray<{ swatchKey: string; operation: 'OVERRIDE' | 'EXTEND' | 'HIDE'; c: number | null; m: number | null; y: number | null; k: number | null; sort: number }>,
     ): EffectiveColor[];

     /**
      * 단일 해석 함수 (설계 §6.4 — 편집기 EditorResourceRegistry와 apps/dtp/pdf-gen의
      * DtpPdfResourceProvider가 공유하는 유일한 진입점).
      * 우선순위: 문서 내 로컬 스냅샷(호출자 책임) > Title 오버라이드 > Company 기본.
      */
     export const resolveEffectiveResources = async (
       companyUid: string,
       titleUid?: string | null,
     ): Promise<EffectiveResources>;
     ```

  2. `resolveEffectiveResources` 로더 동작:
     1. `prisma.font.findMany({ where: { companyUid, isUse: true }, orderBy: { sort: 'asc' } })` — `titleUid: null`(업체 기본)과 `titleUid = titleUid`(출판물 전용, `titleUid` 인자가 있을 때)를 **모두** 조회.
     2. `titleUid`가 있으면 `titleFontPolicy`(items 포함)·`titleColorOverride`(items 포함)를 조회해 순수 병합 함수 호출. 없으면 업체 기본만.
     3. 색상은 `prisma.color.findMany({ where: { companyUid, isUse: true }, orderBy: { sort: 'asc' } })`.
  3. **폰트 정책 의미론(정확히):**
     - 정책 행 자체가 없음 → 업체 기본(`titleUid: null`) 전체.
     - `INHERIT_ALL` → 업체 기본 전체 (출판물 전용 폰트는 **노출하지 않음**).
     - `ALLOWLIST` → `policyItems`에 매핑된 폰트만(업체 기본 + 출판물 전용 폰트 모두 항목이 될 수 있음), `policyItems.sort` 순서.
     - `EXTEND` → 업체 기본 전체 + 출판물 전용 폰트 추가(뒤에 append).
     - 본 함수는 출판물 전용 폰트 스코프(`Font.titleUid`)를 지원하기 위해 WU-B04의 `Font` 모델에 `titleUid String?`를 추가한다 — **하이브리드 스코프는 설계 §8.1의 Asset 패턴 계승(§6.4 EXTEND 의미론의 구현 수단)**. 이에 따라 `[MODIFY] schema.prisma`(Font에 `titleUid` + `@@index([companyUid, titleUid])` + `title Title?` 관계 SetNull)와 재마이그레이션(`--name add_font_title_scope`)이 본 WU에 포함된다. **스키마 변경은 사용자 승인 필요.**
  4. **색상 오버라이드 의미론(정확히):** `swatchKey` = `Color.name` 매칭. `OVERRIDE` = 동일 키의 cmyk 교체, `EXTEND` = 신규 키 추가(cmyk 필수), `HIDE` = 제거. 결과는 회사 `sort`순 유지, `EXTEND` 항목은 뒤에 append.
- **필수 테스트 (`resolve-effective-resources.test.ts`) — 순수 함수 대상, 아래 시나리오 전부:**
  1. `INHERIT_ALL`: 업체 기본 2개 + 출판물 전용 1개 → 기본 2개만.
  2. `ALLOWLIST`: 기본 3개 중 2개 매핑 + 출판물 전용 1개 매핑 → 3개가 sort 순서대로.
  3. `EXTEND`: 기본 2개 + 전용 1개 → 3개(전용이 마지막).
  4. `OVERRIDE`: `swatchKey` 일치 색상의 cmyk 교체(미일치 키는 그대로).
  5. `EXTEND`(색상): 회사에 없는 키 추가 — cmyk 값 정확.
  6. `HIDE`: 해당 키 제거, 나머지 유지.
  7. `HIDE` 후 `OVERRIDE` 동일 키 조합의 순서 독립성(결과 결정론).
- **검증 명령:**

  ```bash
  pnpm --filter @publix/dtp-db exec tsc --noEmit
  pnpm --filter @publix/dtp-db exec vitest run src/lib/resolve-effective-resources.test.ts
  ```

- **완료 기준:**
  - [x] 타입체크 + 순수 함수 테스트 7시나리오 GREEN
  - [x] `db-schema.md`에 Font.titleUid 추가 반영(스키마 변경 발생 시)
  - [x] 함수 doc 주석에 "문서 내 로컬 스냅샷 우선" 계층 명시

---

## WU-B09: `@publix/dtp-storage` 패키지 — ✅ 완료 (2026-12-18)

- **목표:** DTP 파일타입 5종·경로 빌더·`LocalStorageProvider`를 갖춘 스토리지 패키지가 완성된다. BOOK WU-19의 스토리지 부분을 선반영한다.
- **선순 조건:** WU-B00.
- **원천 패턴:** `packages/cts/storage/src/*` 전체 + `package.json` — **구조·시그니처를 그대로 계승**.
- **대상 파일:**

  - `[CREATE]` `packages/dtp/storage/package.json`
  - `[CREATE]` `packages/dtp/storage/tsconfig.json`
  - `[CREATE]` `packages/dtp/storage/AGENTS.md`
  - `[CREATE]` `packages/dtp/storage/src/types.ts`
  - `[CREATE]` `packages/dtp/storage/src/file-types.ts`
  - `[CREATE]` `packages/dtp/storage/src/path-builder.ts`
  - `[CREATE]` `packages/dtp/storage/src/providers/local-storage-provider.ts`
  - `[CREATE]` `packages/dtp/storage/src/providers/index.ts`
  - `[CREATE]` `packages/dtp/storage/src/index.ts`
  - `[CREATE]` `packages/dtp/storage/src/storage.test.ts`

- **구현 명세:**
  1. `package.json` — CTS storage 원형(이름 교체): `"name": "@publix/dtp-storage"`, `main: "./src/index.ts"`, deps `@publix/core`(= `ALLOWED_IMAGE_EXTENSIONS`·`createLogger`), devDeps `@types/node`·`typescript`. 스크립트 `typecheck`/`test: vitest run`(테스트 있음).
  2. `types.ts` — CTS 원형에서 **pubDate 제거**:

     ```ts
     export type DateSource = 'createdAt' | null;

     export type FileTypeDef = {
       readonly extensions: readonly string[];
       readonly partitionByDate: boolean;
       readonly pathPrefix: string;
       readonly dateSource: DateSource;
     };

     export type StorageDates = { createdAt?: Date };

     export interface IStorageProvider {
       save(fileType: string, companyUid: string, uid: string, data: Buffer, extension: string,
            dates?: StorageDates): Promise<string>;
       getPath(relativePath: string): string;
       read(relativePath: string): Promise<Buffer>;
       delete(relativePath: string): Promise<void>;
       writeRaw(relativePath: string, data: Buffer): Promise<void>;
       copyRaw(relativePath: string, sourcePath: string): Promise<void>;
       validateExtension(fileType: string, extension: string): void;
     }
     ```

  3. `file-types.ts` — **5종**(설계 §9.2의 4종 + 폰트; 각 경로 형식이 테스트 계약):

     ```ts
     export const FILE_TYPES = {
       'dtp-doc':         { extensions: ['.json'], partitionByDate: false, pathPrefix: 'doc',         dateSource: null },
       'dtp-book-pdf':    { extensions: ['.pdf'],  partitionByDate: true,  pathPrefix: 'book-pdf',    dateSource: 'createdAt' },
       'dtp-asset-orig':  { extensions: [...ALLOWED_IMAGE_EXTENSIONS, '.pdf'], partitionByDate: true, pathPrefix: 'asset-orig',  dateSource: 'createdAt' },
       'dtp-asset-proxy': { extensions: ['.png'],  partitionByDate: true,  pathPrefix: 'asset-proxy', dateSource: 'createdAt' },
       'dtp-font':        { extensions: ['.ttf', '.otf'], partitionByDate: false, pathPrefix: 'font',  dateSource: null },
     } satisfies Record<string, FileTypeDef>;
     ```

      > **정정(2026-12-18, Phase C 검증):** 위 `dtp-asset-orig`의 `'.pdf'`는 `ALLOWED_IMAGE_EXTENSIONS`에 이미 포함된 중복 항목(원문 오기)이다. 실제 구현은 `[...ALLOWED_IMAGE_EXTENSIONS, '.png']` — `.pdf`는 그대로 허용되며 `.png` 원본 업로드가 추가로 허용된다. 근거·판정은 §「Phase C 구현 검증 기록」 판단 유지 항목 1. 후속 WU는 원문대로 되돌리지 않는다.

     결과 경로(계약 — 테스트가 단언):

     | 타입 | 경로 형식 |
     | --- | --- |
     | `dtp-doc` | `doc/{companyUid}/{uid}.json` |
     | `dtp-book-pdf` | `book-pdf/{companyUid}/{yyyy}/{MM}/{dd}/{uid}.pdf` |
     | `dtp-asset-orig` | `asset-orig/{companyUid}/{yyyy}/{MM}/{dd}/{uid}.{ext}` |
     | `dtp-asset-proxy` | `asset-proxy/{companyUid}/{yyyy}/{MM}/{dd}/{uid}.png` |
     | `dtp-font` | `font/{companyUid}/{uid}.{ext}` |

  4. `path-builder.ts` — CTS 원형(`buildStoragePath`/`buildStorageDir`/`resolveDate`/`getExtension`)에서 pubDate 분기 제거. `resolveDate`는 `dateSource === 'createdAt'`인데 `dates?.createdAt` 없으면 `throw new Error('Storage type "<type>" requires dates.createdAt')`.
  5. `providers/local-storage-provider.ts` — CTS `LocalStorageProvider` 원형 그대로(`save`가 상대경로 반환·`delete` 멱등·`copyRaw`는 `fs.copyFile`·`createLogger('LocalStorageProvider')`). 단 `save`의 `fileType` 파라미터 타입은 `StorageType`로 좁힌다.
  6. `src/index.ts` 배럴 — 로컬 모듈만 재수출(RULES.md#barrels).
  7. **전제 확정(구현 에이전트 오류 방지):** DB의 `storageUid`/`origStorageUid`/`proxyStorageUid`/`pdfStorageUid`는 **모두 `save()`가 반환한 상대경로 문자열**을 저장한다(경로 재구성 금지 — 날짜 파티션 재계산 오류 원천 차단). fork의 스토리지 복사도 상대경로 → `read` + `writeRaw`(또는 절대경로 `getPath` → `copyRaw`)로 수행한다.
- **필수 테스트 (`storage.test.ts`):**
  1. `buildStoragePath` 5종 경로 형식 단언(위 표 — 날짜 파티션은 `createdAt` 고정 `2026-12-18T09:30:00.000Z`의 **로컬 타임존 기반** yyyy/MM/dd, CTS와 동일한 `formatDatePath` 구현).
  2. `resolveDate` — `dtp-book-pdf`에 `dates` 누락 시 throw.
  3. `LocalStorageProvider` — 임시 디렉터리에서 `save → read → delete` round-trip, `delete` 재호출(멱등, throw 없음), `copyRaw` 후 파일 존재.
  4. `validateExtension` — `dtp-doc`에 `pdf` 전달 시 throw; `dtp-asset-proxy`에 `png` 허용.
- **검증 명령:**

  ```bash
  pnpm --filter @publix/dtp-storage exec tsc --noEmit
  pnpm --filter @publix/dtp-storage exec vitest run src/storage.test.ts
  ```

- **완료 기준:**
  - [x] 타입체크 + 테스트 GREEN
  - [x] BOOK WU-19의 저장소 요구사항(4종 등록 + 경로 테스트)이 본 WU로 사전 충족되었음을 WU 보고에 명시

---

## WU-B10: `@publix/dtp-dto` 스캐폴딩 + 공용·enum — ✅ 완료 (2026-12-18)

- **목표:** DTO 단일 소스 패키지가 생성되고, 공용 페이지네이션 스키마와 DTP 전체 enum이 정의된다.
- **선순 조건:** WU-B00.
- **원천 패턴:** `packages/cts/dto/{package.json, tsconfig.json, vitest.config.ts, src/index.ts, src/index.test.ts, src/shared/pagination.schema.ts}` + 도메인별 `{domain}.enum.ts` 파일.
- **대상 파일:**
  - `[CREATE]` `packages/dtp/dto/package.json` — `"name": "@publix/dtp-dto"`, deps `zod`(CTS dto의 버전과 동일), devDeps `typescript`. 스크립트 `typecheck`/`test: vitest run`.
  - `[CREATE]` `packages/dtp/dto/tsconfig.json` — `{ "extends": "../../core/tsconfig/base.json", "include": ["src/**/*.ts"] }`
  - `[CREATE]` `packages/dtp/dto/vitest.config.ts` — CTS dto 원형(globals false 등)
  - `[CREATE]` `packages/dtp/dto/src/shared/pagination.schema.ts` — CTS 원본을 읽어 동일 내용으로 작성(스키마명·필드 동일)
  - `[CREATE]` `packages/dtp/dto/src/company/company.enum.ts` — `COMPANY_ROLE = ['ADMIN','OPERATOR','MEMBER'] as const`
  - `[CREATE]` `packages/dtp/dto/src/title/title.enum.ts` — `PUBLICATION_TYPE = ['BOOK','MAGAZINE'] as const`
  - `[CREATE]` `packages/dtp/dto/src/edition/edition.enum.ts` — `EDITION_STATUS`, `FORK_REASON = ['NEW','REPRINT','REVISION']`, `BINDING_TYPE = ['PERFECT','SADDLE_STITCH','HARDCOVER']`, `OUTPUT_JOB_STATUS`, `OUTPUT_JOB_TARGET_TYPE = ['BOOK','DOCUMENT']`
  - `[CREATE]` `packages/dtp/dto/src/role/role.enum.ts` — `DTP_ROLE = ['VIEWER','EDITOR','REVIEWER','APPROVER','OUTPUT']`, `PERMISSION_EFFECT = ['ALLOW','DENY']`
  - `[CREATE]` `packages/dtp/dto/src/index.ts` — 배럴(주석 그룹: Shared/Company/Title/Edition/Role)
  - `[CREATE]` `packages/dtp/dto/src/index.test.ts` — CTS index.test.ts 양식의 스모크 테스트(배럴에서 전 enum·pagination 재수출 단언)
- **구현 명세:**
  1. enum 파일 패턴(정확히 — 모든 enum에 적용):

     ```ts
     export const EDITION_STATUS = ['DRAFT', 'IN_REVIEW', 'APPROVED', 'PUBLISHED', 'ARCHIVED'] as const;
     export type EditionStatus = (typeof EDITION_STATUS)[number];
     export const editionStatusSchema = z.enum(EDITION_STATUS);
     ```

  2. enum 값은 WU-B02~B06의 Prisma enum과 **철자까지 동일**(스키마↔DTO 이중 정의, 서버에서 매핑 금지).
- **필수 테스트:** `index.test.ts`(스모크).
- **검증 명령:** `pnpm --filter @publix/dtp-dto exec tsc --noEmit && pnpm --filter @publix/dtp-dto exec vitest run`
- **완료 기준:** [x] 타입체크·테스트 GREEN [x] 프레임워크 import 0건(Express/Prisma/React)

---

## WU-B11: dtp-dto ① — auth·company·dept·user·role 스키마·응답 — ✅ 완료 (2026-12-18)

- **목표:** 테넌트·조직·권한 관리 API의 요청 Zod 스키마·응답 타입이 정의된다.
- **선순 조건:** WU-B10.
- **원천 패턴:** `packages/cts/dto/src/auth/*`(스키마·응답 원형), `RULES.md#dto`.
- **대상 파일:**
  - `[CREATE]` `packages/dtp/dto/src/auth/auth.schema.ts` — `loginSchema { loginId, password }`, `changePasswordSchema { currentPassword, newPassword }`
  - `[CREATE]` `packages/dtp/dto/src/auth/auth.response.ts` — `AuthUserResponse`(CTS `AuthUserEntity` 필드를 DTP용으로: uid/loginId/name/email/companyUid/companyName/deptName/companyRole)
  - `[CREATE]` `packages/dtp/dto/src/company/company.schema.ts` — `updateCompanySchema { name? }`, `updateCompanyLimitSchema { maxTitles?, maxUsers?, storageBytes?(bigint: z.bigint()), maxConcurrentOutputs?, mcpLimit? }`
  - `[CREATE]` `packages/dtp/dto/src/company/company.response.ts` — `CompanyResponse`, `CompanyLimitResponse`
  - `[CREATE]` `packages/dtp/dto/src/dept/dept.schema.ts` / `dept.response.ts` — CTS dept 원형 참조
  - `[CREATE]` `packages/dtp/dto/src/user/user.schema.ts` — `createUserSchema { deptUid?, loginId, password(min 8), name, email?, companyRole }`, `updateUserSchema` / `user.response.ts`
  - `[CREATE]` `packages/dtp/dto/src/role/role.schema.ts` / `role.response.ts` — `createRoleAssignmentSchema`·`updateRoleAssignmentSchema`·`roleAssignmentListQuerySchema`
  - `[CREATE]` `packages/dtp/dto/src/role/role.schema.test.ts`
  - `[MODIFY]` `packages/dtp/dto/src/index.ts`
- **구현 명세:**
  1. **`createRoleAssignmentSchema` XOR 검증 — `superRefine` 필수(설계 §6.3과 동일 의미론):**
     - `userUid XOR deptUid`(정확히 하나)
     - `titleUid XOR editionUid`(정확히 하나)
     - 위반 시 각각 별도 `issue`(path 포함). 응답은 422 `VALIDATION_ERROR`(WU-C05).
  2. `AuthUserResponse`는 응답 전용 순수 `type`(Zod 없음 — RULES.md#dto).
  3. `storageBytes`는 `z.bigint()` — 직렬화 계약은 RULES.md#bigint-json(`bigintJson.stringify`).
- **필수 테스트 (`role.schema.test.ts`):**
  1. userUid+deptUid 둘 다 → parse 실패. 2. 둘 다 없음 → 실패. 3. userUid만 → 성공.
  4. titleUid+editionUid 둘 다 → 실패. 5. editionUid만 → 성공. 6. role·effect enum 외값 → 실패.
- **검증 명령:** `pnpm --filter @publix/dtp-dto exec tsc --noEmit && pnpm --filter @publix/dtp-dto exec vitest run`
- **완료 기준:** [x] XOR 6케이스 GREEN [x] 모든 타입 `z.infer` 파생(수기 interface 병행 0건)

---

## WU-B12: dtp-dto ② — title·edition 스키마·응답 — ✅ 완료 (2026-12-18)

- **목표:** 출판물·발행본(생성 검증·fork·상태 전이·인쇄 사양) 스키마가 정의된다.
- **선순 조건:** WU-B10.
- **원천 패턴:** `packages/cts/dto/src/{media,page-layout}/*.schema.ts`(superRefine·discriminated 관례).
- **대상 파일:**
  - `[CREATE]` `packages/dtp/dto/src/title/title.schema.ts` — `createTitleSchema`(name, publicationType, subtitle?, imprint?, series?, authorsJson?, issn?, onixMetadata?), `updateTitleSchema`, `titleListQuerySchema`(pagination + `mine?: boolean`)
  - `[CREATE]` `packages/dtp/dto/src/title/title-resource.schema.ts` — `fontPolicySchema { policyMode, items: [{ fontUid, sort }] }`, `colorOverrideSchema { items: [{ swatchKey, operation, c?, m?, y?, k?, sort }] }` + **`superRefine`: `OVERRIDE`/`EXTEND`는 c/m/y/k 전부 필수, `HIDE`는 전부 null**
  - `[CREATE]` `packages/dtp/dto/src/title/title.response.ts` — `TitleResponse`, `FontPolicyResponse`, `ColorOverrideResponse`
  - `[CREATE]` `packages/dtp/dto/src/edition/edition.schema.ts` — `createEditionSchema`(+ publicationType별 superRefine), `updateEditionSchema`(인쇄·제본 사양 필드 포함: `trimWidthMm?`, `trimHeightMm?`, `bindingType?`, `paperThicknessMm?`, `boardThicknessMm?`), `editionStatusChangeSchema { to }`, `forkEditionSchema { forkReason: 'REPRINT'|'REVISION', name, editionNo?, printingNo?, isbn13?, volumeNo?, issueNo?, coverDate? }`
  - `[CREATE]` `packages/dtp/dto/src/edition/edition.schema.test.ts`
  - `[CREATE]` `packages/dtp/dto/src/edition/edition.response.ts` — `EditionResponse`(mm 필드는 `number`, `Decimal→Number` 매핑은 WU-C09 응답 매퍼)
  - `[MODIFY]` `packages/dtp/dto/src/index.ts`
- **구현 명세 — `createEditionSchema` superRefine(설계 §6.2-2 "기대 동작"의 구현):**
  1. `publicationType === 'BOOK'`: `printingNo`는 **필수**(`z.number().int().min(1)`), `editionNo`는 선택(`min(1)`), `isbn13`은 선택(`/^\d{13}$/`), 잡지 필드(`volumeNo`/`issueNo`/`coverDate`) 전달 시 거부.
  2. `publicationType === 'MAGAZINE'`: `issueNo` 필수(`min(1)`), `volumeNo`·`coverDate` 선택, 도서 필드(`editionNo`/`printingNo`/`isbn13`) 전달 시 거부.
  3. `coverDate`는 `z.coerce.date()`(JSON 문자열 수용).
  4. `forkEditionSchema`의 `forkReason`은 `NEW` 허용하지 않음(`NEW`는 최초 생성 시 서버 내부값).
- **필수 테스트 (`edition.schema.test.ts`):** BOOK 성공/잡지필드 혼입 거부/MAGAZINE 성공/도서필드 혼입 거부/`printingNo` 0 거부/`isbn13` 12자리 거부/fork의 `NEW` 거부.
- **검증 명령:** `pnpm --filter @publix/dtp-dto exec tsc --noEmit && pnpm --filter @publix/dtp-dto exec vitest run`
- **완료 기준:** [x] 테스트 GREEN [x] mm 필드 응답 타입 `number`

---

## WU-B13: dtp-dto ③ — document·asset·article·output-job 스키마·응답 — ✅ 완료 (2026-12-18)

- **목표:** 문서(콘텐츠·잠금)·에셋(버전)·원고(배치)·출력작업 스키마가 정의된다.
- **선순 조건:** WU-B10.
- **원천 패턴:** `packages/cts/dto/src/{page-layout,ad-info,print-control}/*.schema.ts`·`*.response.ts`.
- **대상 파일:**
  - `[CREATE]` `packages/dtp/dto/src/document/document.schema.ts` — `createDocumentSchema { editionUid, title }`(초기 콘텐츠는 서버가 `Buffer.from('{}')` 플레이스홀더로 저장 — WU-C10 계약), `updateDocumentSchema { title? }`, `documentListQuerySchema`, `contentPutSchema { data: z.record(z.unknown()), baseVersion: z.number().int().min(1) }`, `lockResponseSchema` 없음(응답 타입으로)
  - `[CREATE]` `packages/dtp/dto/src/document/document.response.ts` — `DocumentResponse`, `DocumentContentResponse { data: unknown; version: number }`, `LockStateResponse { isLockedByOther: boolean; lockExpiresAt?: string; lockUserName?: string }`
  - `[CREATE]` `packages/dtp/dto/src/asset/asset.schema.ts` — `assetListQuerySchema { titleUid?, scope?: 'TITLE'|'COMPANY'|'ALL' }`, `assetMetadataSchema { name, titleUid?, tags: string[] }`(multipart), `assetPlacementsResponseSchema` 없음
  - `[CREATE]` `packages/dtp/dto/src/asset/asset.response.ts` — `AssetResponse`, `AssetVersionResponse { bytes: bigint; ... }`, `AssetPlacementResponse { placedVersionNo, currentVersionNo, isOutdated: boolean, ... }`
  - `[CREATE]` `packages/dtp/dto/src/article/article.schema.ts` — `createArticleSchema { titleUid, name, body? }`, `updateArticleSchema`, `placeArticleSchema { editionUid, documentUid, storyId }`, `articleListQuerySchema`
  - `[CREATE]` `packages/dtp/dto/src/article/article.response.ts` — `ArticleResponse`, `ArticlePlacementResponse`
  - `[CREATE]` `packages/dtp/dto/src/output-job/output-job.schema.ts` — `createDocumentExportSchema { outputPresetUid?, options? }`, `outputJobListQuerySchema { editionUid?, status? }`
  - `[CREATE]` `packages/dtp/dto/src/output-job/output-job.response.ts` — `OutputJobResponse { bytes?: bigint; ... }`, `OutputJobCreatedResponse { jobUid: string; status: 'QUEUED' }`
  - `[MODIFY]` `packages/dtp/dto/src/index.ts`
- **구현 명세:**
  1. `OutputJobResponse.bytes`는 **`bigint`**(null 허용) — bigintJson 직렬화 필수.
  2. `data: z.record(z.unknown())` — 서버는 `DocumentData`를 **불투명 JSON**으로 다룬다(구조 검증은 엔진/PDF 렌더 시점). 단 WU-C10의 배치 스캐너가 이미지 프레임 참조만 추출한다.
  3. `AssetPlacementResponse.isOutdated` = `placedVersionNo < currentVersionNo`(설계 §8.3 드리프트 경고).
- **필수 테스트:** `document.schema.test.ts` — `contentPutSchema`의 `data`에 비객체 전달 거부, `baseVersion` 0 거부. `output-job` 응답 타입은 타입 단언(컴파일 게이트).
- **검증 명령:** `pnpm --filter @publix/dtp-dto exec tsc --noEmit && pnpm --filter @publix/dtp-dto exec vitest run`
- **완료 기준:** [x] GREEN [x] book 도메인은 생성하지 않음(BOOK WU-20의 영역 — 파일 충돌 방지)

---

## WU-B14: 권한 5단계 평가기 + 워크플로 매트릭스 (순수 함수) — ✅ 완료 (2026-12-18)

- **목표:** 설계 §6.3의 권한 평가 알고리즘과 상태×역할 매트릭스가 **순수 데이터+함수**로 구현되어 API·UI 양쪽이 재사용한다.
- **선순 조건:** WU-B11(enum).
- **원천 패턴:** 설계 §6.3(5단계 알고리즘 원문, 예시 포함) — **아래 시나리오를 그대로 테스트로 문서화한 것이므로 원문을 다시 읽는다.**
- **대상 파일:**
  - `[CREATE]` `packages/dtp/dto/src/role/role-evaluator.ts`
  - `[CREATE]` `packages/dtp/dto/src/role/role-evaluator.test.ts`
  - `[CREATE]` `packages/dtp/dto/src/edition/edition-workflow.ts`
  - `[MODIFY]` `packages/dtp/dto/src/index.ts`
- **구현 명세:**
  1. 평가기 계약:

     ```ts
     export type RoleAssignmentLike = {
       userUid: string | null;
       deptUid: string | null;
       titleUid: string | null;
       editionUid: string | null;
       role: DtpRole;
       effect: 'ALLOW' | 'DENY';
     };

     export type RoleSubjectContext = {
       userUid: string;
       deptUid: string | null;
       companyRole: CompanyRole;
     };

     /**
      * 5단계 평가(설계 §6.3). `assignments`는 호출자(서비스)가 대상 스코프
      * (editionUid = 대상 또는 titleUid = 대상 출판물)로 미리 필터링한 후보 행 전부.
      * 순수 함수 — DB/비동기 금지.
      */
     export const evaluateEffectiveRoles = (
       assignments: readonly RoleAssignmentLike[],
       subject: RoleSubjectContext,
     ): ReadonlySet<DtpRole>;
     ```

  2. 알고리즘(정확한 순서):
     1. `companyRole`이 `ADMIN`|`OPERATOR` → 5역할 전부 반환.
     2. 후보 행 중 주체가 일치(`userUid === subject.userUid` 또는 `deptUid !== null && deptUid === subject.deptUid`)인 행만 대상.
     3. 역할별 우선순위 레벨: `(Edition+User) > (Edition+Dept) > (Title+User) > (Title+Dept)` — 레벨 판정: `editionUid !== null`이면 Edition 스코프, `titleUid !== null`이면 Title 스코프; 주체 판정: `userUid !== null`이면 User, `deptUid !== null`이면 Dept.
     4. 각 `DtpRole`에 대해 가장 높은(행이 존재하는) 레벨에서 판정: 그 레벨에 `DENY`가 하나라도 있으면 그 역할 거부, 아니면 허용. **하위 레벨은 그 역할에 대해 완전 무시(덮어쓰기).**
     5. 허용된 역할의 합집합 반환.
  3. 워크플로 매트릭스(`edition-workflow.ts` — 상태 전이 + 행위 매트릭스를 **데이터로**):

     ```ts
     export const EDITION_STATUS_TRANSITIONS: Record<EditionStatus, readonly EditionStatus[]> = {
       DRAFT: ['IN_REVIEW'],
       IN_REVIEW: ['DRAFT', 'APPROVED'],
       APPROVED: ['DRAFT', 'PUBLISHED'],
       PUBLISHED: ['ARCHIVED'],
       ARCHIVED: ['PUBLISHED'],
     };

     export type EditionAction =
       | 'VIEW' | 'EDIT' | 'REQUEST_REVIEW' | 'COMMENT' | 'REJECT' | 'APPROVE'
       | 'PUBLISH' | 'ARCHIVE' | 'RESTORE' | 'FORK' | 'FORCE_UNLOCK'
       | 'EXPORT_PROOF' | 'EXPORT_FINAL' | 'EXPORT_RERUN';

     export const canPerformEditionAction = (role: DtpRole, action: EditionAction, status: EditionStatus): boolean;
     export const isEditionImmutable = (status: EditionStatus): boolean;   // PUBLISHED | ARCHIVED
     export const isEditionEditable = (status: EditionStatus): boolean;   // DRAFT만 true
     export const canTransitionEditionStatus = (from: EditionStatus, to: EditionStatus): boolean;
     ```

     `canPerformEditionAction` 데이터 테이블은 설계 §6.3 매트릭스 표를 그대로 인코딩한다:
     - VIEWER: 모든 상태 `VIEW`.
     - EDITOR: `EDIT`·`REQUEST_REVIEW`는 DRAFT만; `COMMENT`는 DRAFT/IN_REVIEW; `VIEW` 전 상태.
     - REVIEWER: `COMMENT`·`REJECT`(→DRAFT)는 IN_REVIEW; `COMMENT` DRAFT; `VIEW` 전 상태.
     - APPROVER: `APPROVE` IN_REVIEW; `PUBLISH` APPROVED; `ARCHIVE`/`FORK` PUBLISHED; `RESTORE` ARCHIVED; `REJECT` IN_REVIEW/APPROVED; `FORCE_UNLOCK` 전 상태(PUBLISHED 포함 — 단 실제 쓰기는 불변 가드가 별도 차단); `VIEW` 전 상태.
     - OUTPUT: `EXPORT_PROOF` DRAFT/IN_REVIEW; `EXPORT_FINAL` APPROVED; `EXPORT_RERUN` PUBLISHED; `VIEW` 전 상태.
     - 상태 전이 수행 권한: `REQUEST_REVIEW`→EDITOR, `REJECT`→REVIEWER|APPROVER, `APPROVE`/`PUBLISH`/`ARCHIVE`/`RESTORE`/`FORK`→APPROVER(관리자 단축은 평가기가 처리).
  4. **API 가드와의 계약(WU-C07):** API는 `evaluateEffectiveRoles` → `canPerformEditionAction` → `isEditionImmutable`/`isEditionEditable` 순서로만 판정한다. 알고리즘 재구현 금지.
- **필수 테스트 (`role-evaluator.test.ts` + `edition-workflow.test.ts`) — 설계 예시 전부:**
  1. `ADMIN`/`OPERATOR` → 5역할 전부.
  2. "편집부(Dept)에 Title EDITOR ALLOW" + "사용자 A(User)에 Title EDITOR DENY" → A는 EDITOR 거부(User > Dept).
  3. 2의 상태에서 "사용자 A에게 Edition만 EDITOR ALLOW" 추가 → A는 그 Edition에서 EDITOR 허용(Edition+User > Title+User — Title 레벨 DENY는 무시됨).
  4. 동일 레벨(Title+User)에 ALLOW와 DENY 동시 존재 → DENY.
  5. 다른 역할 부여의 합집합(VIEWER ALLOW + OUTPUT ALLOW → 두 역할).
  6. 후보 0건 → 빈 집합.
  7. 전이 테이블: 5개 허용 화살표 각각 true, 그 외 전부 false(예: DRAFT→PUBLISHED false, PUBLISHED→DRAFT false).
  8. 매트릭스: EDITOR의 EDIT이 IN_REVIEW에서 false, APPROVER의 FORK가 PUBLISHED에서 true, OUTPUT의 EXPORT_FINAL이 APPROVED에서 true / DRAFT에서 false.
  9. `isEditionImmutable('PUBLISHED')` true, `isEditionEditable('IN_REVIEW')` false.
- **검증 명령:**

  ```bash
  pnpm --filter @publix/dtp-dto exec tsc --noEmit
  pnpm --filter @publix/dtp-dto exec vitest run src/role/role-evaluator.test.ts src/edition/edition-workflow.test.ts
  ```

  (`edition-workflow.test.ts` 파일도 본 WU에서 생성한다.)
- **완료 기준:**
  - [x] 설계 §6.3의 모든 예시가 테스트로 존재하고 GREEN
  - [x] 평가기에 비동기·Prisma import 0건(순수성)

---

## WU-B15: 책등 폭 계산 순수 함수 (`packages/dto` — 제품 중립) — ✅ 완료 (2026-12-18)

- **목표:** 설계 §6.2-3의 책등 폭 공식과 중철 4배수 검사가 제품 무관 공유 패키지에 추가된다. Phase D의 북 프리플라이트(WU-16)와 북 패널 UI가 소비한다.
- **선순 조건:** WU-B00. (`packages/dto`는 이미 워크스페이스에 있음 — 신규 의존성 없음)
- **원천 패턴:** 설계 §6.2-3 공식 원문. `packages/dto/src/`의 배럴 관례.
- **대상 파일:**
  - `[CREATE]` `packages/dto/src/book/spine.ts`
  - `[CREATE]` `packages/dto/src/book/spine.test.ts`
  - `[CREATE]` `packages/dto/src/book/index.ts` (배럴)
  - `[MODIFY]` `packages/dto/src/index.ts` (`export * from './book/index.js'` 추가)
- **구현 명세:**
  1. 공식 원문(설계 §6.2-3 — 값 자체가 계약):

     ```ts
     export type BindingTypeValue = 'PERFECT' | 'SADDLE_STITCH' | 'HARDCOVER';

     export type SpineWidthInput = {
       /** resolveBookNumbering이 산출한 자동 빈 페이지 포함 총 물리 페이지 수. */
       totalPdfPages: number;
       /** 내지 1장(=2쪽) 두께 mm. 예: 미색 모조 80g ≈ 0.095 */
       paperThicknessMm: number;
       bindingType: BindingTypeValue;
       /** 양장 표지 보드 두께 mm 오프셋(선택). PERFECT/SADDLE_STITCH에서는 무시. */
       boardThicknessMm?: number;
     };

     export const calcSpineWidthMm = (input: SpineWidthInput): number => {
       const base = (input.totalPdfPages / 2) * input.paperThicknessMm;
       return input.bindingType === 'HARDCOVER'
         ? base + (input.boardThicknessMm ?? 0) * 2
         : base;
     };

     export const isSaddleStitchPageCountCompliant = (totalPdfPages: number): boolean =>
       totalPdfPages % 4 === 0;
     ```

  2. 파일 doc 주석에 근거(설계 §6.2-3)와 소비자(표지 편집 화면·북 패널·프리플라이트)를 명시한다.
- **필수 테스트 (`spine.test.ts`):**
  1. 300쪽·0.095mm·PERFECT → `14.25` (정확히, 부동소수 오차 허용치 `1e-9`).
  2. 300쪽·0.095mm·HARDCOVER·보드 2mm → `18.25`.
  3. HARDCOVER에 `boardThicknessMm` 없음 → 보드 0 처리(=base).
  4. SADDLE_STITCH 304쪽 → compliant true, 303쪽 → false.
- **검증 명령:**

  ```bash
  pnpm --filter @publix/dto exec tsc --noEmit
  pnpm --filter @publix/dto exec vitest run
  # §1.6 Tier 1 CTS 소비자 게이트:
  pnpm --filter @publix/cts-dto exec tsc --noEmit
  pnpm --filter @publix/cts-api exec tsc --noEmit
  ```

- **완료 기준:**
  - [x] 신규 테스트 GREEN + `packages/dto` 기존 테스트 전체 무회귀(§1.6 Tier 1)
  - [x] CTS 소비자(`@publix/cts-dto`·`@publix/cts-api`) 타입체크 GREEN
  - [x] 공식이 설계 원문과 수치 일치(1e-9)

---

# Phase C — DTP API & 출력 데몬

> **Phase C 공통 선순:** Phase B 전체(WU-B00~B15). **Phase C 공통 규칙:**
> - 모든 모듈은 Flat Module 4원칙(`Route → Controller → Service → Prisma + Types`, 컨트롤러/서비스는 화살표 함수 클래스 속성, 라우트 파일에서 DI 조립)을 따른다 — 원천: `apps/cts/api/ARCHITECTURE.md` + `src/modules/admin/section/*`.
> - 모든 서비스 메서드는 첫 인자 `companyUid`(단건 조회는 소유권 후검→404, 생성은 FK `assert*Ownership` 선검).
> - 모든 변경 컨트롤러는 `logService.log(actor, { ... })` 감사 기록(실패해도 요청에 영향 없음).
> - 요청 검증은 컨트롤러에서 `@publix/dtp-dto` 스키마 `.parse()`(실패 → 전역 에러 핸들러 422).
> - 응답 봉투: 성공 `{ ok: true, data }`, 삭제 `204` 본문 없음.
> - 콘텐츠 모듈(`titles`/`editions`/`documents`/`assets`/`articles`/`output-jobs`)의 라우트는 `authenticate` + `requireCompanyScope` + WU-C07 게이트를 통해서만 접근한다.
> **진행 상태 (2026-12-18):** WU-C01~C17 **완료** — 6패키지 타입체크·`pnpm -r typecheck`(CTS 포함 전체 워크스페이스) GREEN, dtp-api 69/69 · dtp-pdf-gen 9/9(실렌더 포함, 로컬 DTP DB) · dtp-dto 33/33 · dtp-storage 6/6 · dtp-db 8/8 · core 32/32, §1.6 Tier 1 CTS 게이트(cts-api·cts-dto·cts-pdf-gen 타입체크 + cts-pdf-gen 9/9, CTS 파일 수정 0건), 수동 스모크(부트·`/ping`·MCP 405·WS 부착) 통과. 구현 검증 중 수정 5건 반영 완료 — 판단 유지 항목·알려진 제약은 §「Phase C 구현 검증 기록」.

---

## WU-C01: `@publix/dtp-api` 스캐폴딩 + bigint-json 인프라

- **목표:** Express 5 앱 골격(미들웨어 순서·404·에러 핸들러·부트스트랩)과 BigInt JSON 인프라(RULES.md#bigint-json)가 완성된다.
- **선순 조건:** Phase B 완료.
- **원천 패턴:** `apps/cts/api/{package.json, tsconfig.json, vite.config.ts, vitest.config.ts, src/app.ts, src/test/setup.ts, .env.example}` 전체 — 먼저 읽는다.
- **대상 파일:**

  - `[CREATE]` `apps/dtp/api/package.json` — CTS api 원형에서 교체: `"name": "@publix/dtp-api"`, deps `@publix/dtp-db`/`@publix/dtp-dto`/`@publix/dtp-storage`로 교체(CTS 것 제거), `@publix/core`·`@publix/layout-session`·`@publix/dto` 유지, `layout-element: "workspace:*"` 추가(**type-only**), `express@^5`·`cors`·`cookie-parser`·`jose`·`bcrypt`·`zod`·`ip-range-check`·`multer` 유지. 스크립트: `dev: vite-node --watch src/app.ts`, `build: vite build`, `start: node dist/app.js`, `typecheck`, `test: vitest run`, `db:generate`/`db:migrate`/`db:push`(→ `pnpm -F @publix/dtp-db ...` 위임). **신규 의존성 — 사용자 승인 후 `pnpm install`.**
  - `[CREATE]` `apps/dtp/api/tsconfig.json` — CTS api 원형(`extends @publix/core/tsconfig/app.json`, `moduleResolution: Bundler`, `paths: { "@/*": ["./src/*"] } }`)
  - `[CREATE]` `apps/dtp/api/vite.config.ts`·`vitest.config.ts` — CTS api 원형(vitest: `globals: true`, `environment: 'node'`, `setupFiles: ['./src/test/setup.ts']`, `fileParallelism: false`, `sequence.concurrent: false`, alias `@`)
  - `[CREATE]` `apps/dtp/api/src/test/setup.ts` — prisma `$connect`/`$disconnect`(beforeAll/afterAll)
  - `[CREATE]` `apps/dtp/api/src/app.ts` — §2.3의 순서 그대로(라우트 마운트는 후속 WU가 추가; 이 WU는 골격 + `/ping`)
  - `[CREATE]` `apps/dtp/api/.env.example` — CTS api 원형에서 교체: `DATABASE_URL`→`DTP_DATABASE_URL`, `PORT=3100`(CTS 3000과 분리), `MCP_RESOURCE_URL` 주석 기본값 `${OAUTH_ISSUER}/mcp/layout`, `STORAGE_BASE_DIR`(기본 `./storage-dtp` 권장 — CTS 저장소와 물리 분리), JWT/OAUTH/레이트리밋/TRUST_PROXY/PUBLIX_TEMP_DIR 항목은 CTS와 동일 이름·동일 기본값
  - `[CREATE]` `apps/dtp/api/AGENTS.md` — CTS api AGENTS.md를 DTP용으로 편집(문서 참조 경로 교체)
  - `[MODIFY]` `packages/core/src/lib/bigint-json.ts` + `packages/core/src/index.ts` — **ts-bigint-json 스킬 실행**(`skill: ts-bigint-json`) 또는 RULES.md#bigint-json 원문 구현: `bigintJson.stringify/parse`(와이어 형식 `{ "__bigint__": "900719254740993" }`)
  - `[CREATE]` `apps/dtp/api/src/middlewares/bigint-json.middleware.ts` — `bigintJsonMiddleware()`(요청 본문 bigint 역직렬화 + `res.json` BigInt 안전 직렬화; **`express.json()`을 대체**)
  - `[CREATE]` `apps/dtp/api/src/middlewares/bigint-json.middleware.test.ts`

- **구현 명세:**
  1. `app.ts` 골격(이 순서가 계약이다):

     ```ts
     const app: Application = express();
     app.use(cors({ credentials: true, origin: true }));
     app.use(bigintJsonMiddleware());          // express.json() 대체 (RULES.md#bigint-json)
     app.use(express.urlencoded({ extended: true }));
     app.use(cookieParser());
     app.use(requestIdMiddleware());           // WU-C02에서 생성
     // TRUST_PROXY 처리 (CTS app.ts 원형 그대로)
     // 라우트 마운트 — 후속 WU가 순서대로 추가
     app.get('/ping', (_req, res) => { res.status(200).send('pong'); });
     // 404 + 전역 에러 핸들러 (CTS 원형: ZodError→422 VALIDATION_ERROR + errors, HttpError→status+code, 기타→500)
     const PORT: number = Number(process.env.PORT) || 3100;
     const server = app.listen(PORT, () => logger.log(`DTP API ready → http://localhost:${String(PORT)}`));
     // attachLayoutSessionGateway(server, dtpLayoutSessionPorts) — WU-C14에서 추가
     export default app;
     ```

  2. **Decimal 처리(중요):** DTP에는 BigInt(bytes)와 Prisma `Decimal`(mm 필드)가 공존한다. `bigintJsonMiddleware`는 BigInt만 담당하고, **mm 등 Decimal 응답 필드는 서비스 응답 매퍼에서 `Number(row.trimWidthMm)`로 명시 변환**한다(응답 타입은 `number` — WU-B12 계약). Decimal을 클라이언트에 그대로 노출하지 않는다.
  3. `ts-bigint-json` 스킬이 Express 미들웨어를 생성하는 위치가 `@/common/infrastructure/http/...`(RULES.md 예시)라 하더라도 **본 저장소 규칙에 맞춰 `src/middlewares/`에 배치**하고 배럴 규칙을 따른다.
  4. JSON request body는 `application/json`과 `application/*+json`을 받고, **25 MiB 상한**을 초과하면 413으로 거절한다(기본 JSON parser의 크기 제한이 사라지지 않도록 한다).
- **필수 테스트 (`bigint-json.middleware.test.ts`):**
  1. `res.json`에 `{ bytes: 900719254740993n }` 전달 시 본문에 `{"__bigint__":"900719254740993"}` 포함.
  2. 요청 본문에 태그 객체 전달 시 `req.body.bytes === 900719254740993n`.
  3. BigInt 미포함 객체는 일반 JSON과 동일 직렬화(회귀).
- **검증 명령:**

  ```bash
  pnpm --filter @publix/core exec tsc --noEmit && pnpm --filter @publix/core exec vitest run   # core 기존 테스트 무회귀
  pnpm --filter @publix/dtp-api exec tsc --noEmit
  pnpm --filter @publix/dtp-api exec vitest run src/middlewares/bigint-json.middleware.test.ts
  pnpm --filter @publix/cts-api exec tsc --noEmit    # §1.6 Tier 1 CTS 소비자 게이트
  ```

- **완료 기준:**
  - [x] core·dtp-api 타입체크 GREEN, 신규 테스트 GREEN, core 기존 테스트 무회귀(§1.6 Tier 1)
  - [x] CTS 소비자(`@publix/cts-api`) 타입체크 GREEN
  - [x] `pnpm dev`로 서버 부트 + `curl localhost:3100/ping` → `pong` (수동)
  - [x] `.env.example`에 DTP_DATABASE_URL/PORT 3100 존재

---

## WU-C02: 공통 lib·감사 로그·DTP 에러코드 등록

- **목표:** 모든 모듈이 쓰는 공통 가드·소유권 어설션·감사 로그·에러코드가 준비된다.
- **선순 조건:** WU-C01.
- **원천 패턴:** `apps/cts/api/src/lib/{request-guards.ts, scope-assertions.ts, db-error.ts}`, `src/modules/log/{log.service.ts, log-context.ts, request-id.middleware.ts}`, `packages/core/src/lib/error-codes.ts`.
- **대상 파일:**
  - `[CREATE]` `apps/dtp/api/src/lib/request-guards.ts` — `requireUser(req): AuthUserEntity`(401 `AUTH_REQUIRED`)
  - `[CREATE]` `apps/dtp/api/src/lib/scope-assertions.ts` — `assertTitleOwnership`·`assertEditionOwnership`·`assertDocumentOwnership`·`assertAssetOwnership`·`assertArticleOwnership`·`assertDeptOwnership`·`assertUserOwnership`·`assertOutputPresetOwnership`·`assertFontOwnership`·`assertColorOwnership`·`assertUnitOwnership` (시그니처 `(companyUid: string, entityUid: string): Promise<void>` — 없으면 404 `NOT_FOUND`, 타 회사 소속이면 403 `SCOPE_MISMATCH`(부록 A 단일 코드)), + 쿼터: `getCompanyLimits(companyUid)`, `withCompanyQuotaLock(companyUid, fn)`(CTS `withCompanyQuotaLock` 원형 — `pg_advisory_xact_lock(hashtext(...))`)
  - `[CREATE]` `apps/dtp/api/src/lib/db-error.ts` — CTS 원형(`throwPrismaAsHttpError`: P2002→422 `DUPLICATE`, P2025→404 `NOT_FOUND`, 그 외→400 `DB_ERROR`)
  - `[CREATE]` `apps/dtp/api/src/modules/log/log.service.ts`·`log-context.ts`·`request-id.middleware.ts` — CTS 원형(단, `LogAction`/`LogModule`은 `@publix/dtp-db` 것)
  - `[MODIFY]` `packages/core/src/lib/error-codes.ts` — **DTP 그룹 추가**(부록 A 목록 전부 + 한국어 메시지 `ERROR_MESSAGES_KR` 등록. 컴파일러가 누락을 강제)
- **구현 명세:**
  1. 소유권 어설션은 CTS `assertMediaOwnership` 원형 정확히 계승: `findUnique` → 없으면 404 `NOT_FOUND` → `companyUid` 불일치면 403 `SCOPE_MISMATCH`(부록 A의 범용 단일 코드 — 대상 도메인은 `message`로 표기).
  2. 감사 로그는 **요청 실패와 무관하게 best-effort**(catch → `logger.error`).
  3. 에러코드 등록 시 `HttpError` 사용 규칙(CTS AGENTS.md "ERROR CODES")을 DTP AGENTS.md에도 그대로 기입.
  4. **§1.6 Tier 1 준수 — 순수 부가만:** `error-codes.ts`의 **기존 코드·기존 한국어 메시지는 절대 수정하지 않는다**(DTP 그룹 신규 코드 추가만). `ErrorCode` 타입 확장에 따라 CTS 소비자 타입체크가 필수(Tier 1 게이트).
- **필수 테스트:** `src/lib/db-error.test.ts`(P2002→422·P2025→404 매핑 — Prisma 에러 객체 모의) + `src/lib/scope-assertions.test.ts`(DB 시드 2업체로 타 업체 접근 403/없음 404 — DB 필요).
- **검증 명령:** `pnpm --filter @publix/core exec tsc --noEmit && pnpm --filter @publix/core exec vitest run && pnpm --filter @publix/dtp-api exec tsc --noEmit && pnpm --filter @publix/dtp-api exec vitest run src/lib/ && pnpm --filter @publix/cts-api exec tsc --noEmit`(§1.6 Tier 1 CTS 게이트)
- **완료 기준:** [x] 부록 A의 에러코드 전부 등록(컴파일 통과) [x] 테스트 GREEN [x] 기존 에러코드·메시지 무변경(§1.6) [x] CTS 소비자 타입체크 GREEN

---

## WU-C03: auth 모듈 (JWT + refresh 회전)

- **목표:** CTS와 동일한 쿠키 기반 JWT 인증·단일 세션·회전이 DTP 스키마로 동작한다.
- **선순 조건:** WU-C02. `src/modules/auth/` — CTS auth 전체(§2.1 원천)를 먼저 읽는다.
- **대상 파일:**
  - `[CREATE]` `apps/dtp/api/src/modules/auth/{auth.types.ts, auth.service.ts, auth.middleware.ts, auth.controller.ts, auth.route.ts, cookie-options.ts, express.d.ts, auth-codes 사용 금지(ErrorCode 사용)}`
- **구현 명세:**
  1. `AuthService`(CTS 원형 필드·메서드 유지, DTP 교체만):
     - `AccessPayload` = `{ sub, sid, companyUid, companyRole }` — **CTS의 mediaUid·역할 플래그 없음**(DTP 역할은 `RoleAssignment` 동적 평가).
     - `login(loginId, password)` → bcrypt 검증 → `_assertActive(isUse)` → `UserToken` 단일 세션 정책(로그인 시 기존 토큰 전부 삭제) → `issueTokens`.
     - `refresh(refreshToken)` → `prisma.$transaction` + `SELECT pg_advisory_xact_lock(hashtext(${userUid}::text))` 회전(CTS 원형 로직 그대로 — 재사용 시 `SESSION_REVOKED`).
     - `verifyAccessToken(token)` → `sid`와 최신 `UserToken.sessionId` 대조(CTS 원형).
     - `changePassword`, `releaseAllLocks(userUid)`(문서 잠금 해제 — `dtp_document` `lockUserUid` 초기화, 로그아웃·비밀번호 변경 시 호출).
     - 로그인·refresh·비밀번호 변경은 같은 user advisory transaction lock을 공유해 단일 세션 규칙을 동시 요청에서도 지킨다. JWT secrets는 비테스트 환경에서 필수이며 각각 32자 이상이어야 한다(테스트에는 전용 테스트 키만 허용).
  2. `createAuthenticate(authService)` — CTS 미들웨어 원형(진행중 refresh dedup + grace cache + 401 `UNAUTHORIZED`).
  3. `auth.route.ts`: `POST /auth/login`(200 + 쿠키)·`POST /auth/refresh`·`POST /auth/logout`(204)·`GET /auth/me`·`POST /auth/change-password`(204). `export const authenticate = createAuthenticate(authService)`.
  4. `express.d.ts` — `req.user?: AuthUserEntity`(DTP: uid/loginId/name/email/companyUid/companyName/deptName/companyRole), `req.requestId?: string`.
  5. 감사: 로그인·로그아웃·비밀번호 변경 `LogAction.LOGIN/LOGOUT/UPDATE`(LogModule.AUTH).
- **필수 테스트 (`auth.service.test.ts`, DB):**
  1. 로그인 성공 → 토큰 발급·`verifyAccessToken` 통과; 이전 세션 토큰 전부 말소(단일 세션).
  2. 비밀번호 오류 → 401 `INVALID_CREDENTIALS`.
  3. refresh 회전: 1회 성공 후 **소비된 refreshToken 재사용 → `SESSION_REVOKED`**.
  4. 로그아웃 후 access 검증 실패.
  5. 동시 로그인 → `UserToken`은 1행만 남고 한 세션만 유효.
  6. 비밀번호 변경 → 기존 세션 무효화 + 해당 사용자의 문서 잠금 해제.
- **검증 명령:** `pnpm --filter @publix/dtp-api exec tsc --noEmit && pnpm --filter @publix/dtp-api exec vitest run src/modules/auth/`
- **완료 기준:** [x] 테스트 GREEN [x] `AuthUserEntity`에 매체 스코프 필드 0건

---

## WU-C04a: system 모듈 — company 부트스트랩 + 기본 계정 (IP 화이트리스트)

- **목표:** 업체 스코프 **밖**에서 첫 `Company`와 기본 계정(`ADMIN`)을 만드는 **부트스트랩 진입점**이 마련된다. DTP의 `/admin`·콘텐츠 API는 전부 `authenticate` + `requireCompanyScope`(이미 업체 내부 인증)를 전제하므로, 이 모듈이 없으면 최초 company·사용자를 만들 수 없다(닭-달걀). CTS와 동일하게 IP 화이트리스트로 보호하며 JWT를 거치지 않는다.
- **선순 조건:** WU-C02(공통 lib·로그·에러코드), WU-B11(DTO). (auth C03 미의존 — `/system`은 JWT 없음)
- **원천 패턴:** `apps/cts/api/src/modules/system/{system.route.ts, system.middleware.ts, company/*, dept/*, user/*}` + `apps/cts/api/src/middlewares/ip-filter.middleware.ts` + `apps/cts/api/src/app.ts`(`ADMIN_ALLOWED_IPS` + `app.use("/system", allowIP(...), systemRouter)`).
- **대상 파일:**
  - `[MODIFY]` `packages/dtp/dto/src/company/company.schema.ts` — `createCompanySchema { name, maxTitles?, maxUsers?, storageBytes?(z.bigint()), maxConcurrentOutputs?, mcpLimit? }`(Company+CompanyLimit 동시 생성; 생략 시 모델 기본값)
  - `[MODIFY]` `packages/dtp/dto/src/index.ts` — `createCompanySchema` 재수출
  - `[CREATE]` `apps/dtp/api/src/modules/system/system.route.ts` — company·dept·user 서브라우터 묶음
  - `[CREATE]` `apps/dtp/api/src/modules/system/system.middleware.ts` — `validateSystemCompanyScope`(URL param `companyUid` → 존재 확인 → `req.scopeCompany`)
  - `[CREATE]` `apps/dtp/api/src/modules/system/company/company.{route,controller,service}.ts` — `GET/POST /system/companies` + `GET/PATCH/DELETE /system/companies/:uid`
  - `[CREATE]` `apps/dtp/api/src/modules/system/user/user.{route,controller,service}.ts` — `GET/POST /system/companies/:companyUid/users` + `GET/PATCH/DELETE .../:uid`(기본 계정 생성 — `companyRole`)
  - `[CREATE]` `apps/dtp/api/src/modules/system/dept/dept.{route,controller,service}.ts` — `GET/POST /system/companies/:companyUid/depts` + `PATCH/DELETE .../:uid`
  - `[MODIFY]` `apps/dtp/api/src/app.ts` — `ADMIN_ALLOWED_IPS` 상수 + `app.use("/system", allowIP(ADMIN_ALLOWED_IPS), systemRouter)`(`/auth` 다음, `/admin` 이전)
  - `[MODIFY]` `apps/dtp/api/.env.example` — `ADMIN_ALLOWED_IPS="127.0.0.1,::1"`
  - `[CREATE]` `apps/dtp/api/src/modules/system/company/company.service.test.ts`
- **구현 명세:**
  1. IP 화이트리스트: `@publix/core`의 `allowIP`(기등록 `ErrorCode.IP_NOT_DETECTED`/`IP_NOT_ALLOWED`)를 그대로 계승. `/system`은 `authenticate` 미장착(업체 스코프 밖, JWT 없음).
  2. `POST /system/companies` — `prisma.$transaction`: `Company` 생성 + `CompanyLimit` 생성(생략 필드는 WU-B02 기본값). **기본 계정은 별도 `POST /system/companies/:companyUid/users`로 생성**(CTS 2단계와 동일).
  3. `POST /system/companies/:companyUid/users` — DTP `createUserSchema`(WU-B11) 재사용(`companyUid`는 URL param): bcrypt(`PASSWORD_HASH_SALT`) 해시 → `User` 생성. **이 계정(`companyRole: ADMIN`)이 최초 로그인 진입점**(`/auth/login` → `/admin` → `layout`).
  4. dept·user CRUD는 CTS `SystemUserController`·`SystemDeptController` 원형(URL param `companyUid` + `validateSystemCompanyScope`; JWT의 companyUid를 쓰지 않음).
  5. 감사: `logService.log(extractSystemActor(...))` — `LogModule.ADMIN`, `entityType` `Company`/`User`/`Dept`.
- **필수 테스트 (`company.service.test.ts`, DB):**
  1. `POST /system/companies` → `Company` + `CompanyLimit`(기본 한도) 생성.
  2. `POST /system/companies/:companyUid/users`(ADMIN) → 생성 계정으로 bcrypt 검증 성공(로그인 가능 전제).
  3. `allowIP` 단위: 비허용 IP → 403 `IP_NOT_ALLOWED`.
- **검증 명령:**

  ```bash
  pnpm --filter @publix/dtp-dto exec tsc --noEmit && pnpm --filter @publix/dtp-dto exec vitest run
  pnpm --filter @publix/dtp-api exec tsc --noEmit
  pnpm --filter @publix/dtp-api exec vitest run src/modules/system/
  ```

- **완료 기준:** [x] 테스트 GREEN [x] `/system`이 `authenticate`를 거치지 않음(업체 스코프 밖) [x] 부록 B `/system` 엔드포인트와 일치

---

## WU-C04: admin 모듈 ① — company·dept·user

- **목표:** 테넌트 관리(회사 설정·한도·부서·사용자)가 `requireDtpAdmin` 하에 동작한다.
- **선순 조건:** WU-C03.
- **원천 패턴:** `apps/cts/api/src/modules/admin/{admin.route.ts, admin.middleware.ts, dept/*, user/*}` + `section/*`(CRUD 원형).
- **대상 파일:**
  - `[CREATE]` `apps/dtp/api/src/modules/admin/admin.middleware.ts` — `requireCompanyScope`(CTS 원형) + `requireDtpAdmin`(`companyRole !== 'MEMBER'` → 403 `ADMIN_REQUIRED`; ADMIN/OPERATOR만 통과)
  - `[CREATE]` `apps/dtp/api/src/modules/admin/admin.route.ts` — `router.use(authenticate); router.use(requireDtpAdmin);` 후 서브라우터(`company`·`dept`·`user`·`role-assignment`·`resource`) 마운트(`requireCompanyScope` 포함)
  - `[CREATE]` `apps/dtp/api/src/modules/admin/company/company.{route,controller,service}.ts` — `GET/PATCH /admin/company`(설정), `GET/PATCH /admin/company/limits`(`CompanyLimit` upsert 포함)
  - `[CREATE]` `apps/dtp/api/src/modules/admin/{dept,user}/*.{route,controller,service}.ts` — CRUD(CTS dept/user 원형)
- **구현 명세:**
  1. 사용자 생성: `createUserSchema` → bcrypt(`PASSWORD_HASH_SALT`) 해시 → **한도 검사** `withCompanyQuotaLock` 내 `count users < maxUsers` 위반 시 422 `USER_LIMIT_EXCEEDED` → `assertDeptOwnership` → create. 감사 CREATE.
  2. 사용자 수정: 부서 변경 시 `assertDeptOwnership`; 비활성화(`isUse=false`)는 자기 자신 금지. 사용자 삭제 시 하위 정합성은 FK Cascade(`RoleAssignment`·`UserToken`)에 맡긴다(감사 DELETE).
  3. `PATCH /admin/company/limits` 응답·요청의 `storageBytes`는 `bigint`(bigintJson 경로).
- **필수 테스트 (`admin.service.test.ts`, DB):**
  1. MEMBER가 `/admin` 계열 호출 → 403(라우트 마운트 레벨).
  2. 사용자 생성 → `maxUsers` 초과 시 422 `USER_LIMIT_EXCEEDED`(시드: limit=2, 기존 2명).
  3. 타 업체 deptUid 지정 생성 → 404/403 격리.
- **검증 명령:** `pnpm --filter @publix/dtp-api exec tsc --noEmit && pnpm --filter @publix/dtp-api exec vitest run src/modules/admin/`
- **완료 기준:** [x] 테스트 GREEN [x] 모든 admin 서비스 메서드 첫 인자 `companyUid`

---

## WU-C05: admin 모듈 ② — role-assignment

- **목표:** `RoleAssignment` 관리 CRUD(XOR는 스키마·DTO 이중 방어)가 동작한다.
- **선순 조건:** WU-C04, WU-B11(스키마).
- **대상 파일:** `[CREATE]` `apps/dtp/api/src/modules/admin/role-assignment/role-assignment.{route,controller,service}.ts` (+ `role-assignment.service.test.ts`)
- **구현 명세:**
  1. CRUD `GET/POST/PATCH/DELETE /admin/role-assignments`(쿼리: `userUid`/`deptUid`/`titleUid`/`editionUid` 필터 + 페이지네이션).
  2. 생성·수정 시 참조 무결성: `assertUserOwnership`/`assertDeptOwnership`/`assertTitleOwnership`/`assertEditionOwnership` **전부** 선행(XOR로 정확히 하나씩).
  3. 감사: CREATE/UPDATE/DELETE with after snapshot(부여·회수 이력은 권한 감사의 핵심).
- **필수 테스트 (DB):**
  1. 유효 부여(user+title) 생성 → 조회.
  2. 타 업체 titleUid → 격리 실패.
  3. DTO XOR 위반(둘 다/없음) → 422(스키마 단).
  4. 대상 사용자 삭제 → assignment 행 자동 삭제(Cascade) — 존재하지 않음 단언.
- **검증 명령:** `pnpm --filter @publix/dtp-api exec tsc --noEmit && pnpm --filter @publix/dtp-api exec vitest run src/modules/admin/role-assignment/`
- **완료 기준:** [x] 테스트 GREEN [x] 평가 로직(평가기는 WU-B14) 재구현 0건

---

## WU-C06: admin 모듈 ③ — resource (font·color·unit·output-preset) + 편집기 리소스 엔드포인트

- **목표:** 업체 자원 관리(폰트 업로드 포함)와 편집기 부트스트랩용 `GET /resources`가 동작한다.
- **선순 조건:** WU-C04, WU-B08(`resolveEffectiveResources`).
- **원천 패턴:** CTS `admin` 내 자원 모듈들(font/color/unit/output 대응 — 실제 파일명은 `apps/cts/api/src/modules/admin/`에서 확인) + `apps/cts/pdf-gen/src/document-pdf/load-fonts.ts`(폰트 로딩 원형).
- **대상 파일:**
  - `[CREATE]` `apps/dtp/api/src/modules/admin/resource/{font,color,unit,output-preset}/*.{route,controller,service}.ts` + `resource.route.ts`(서브라우터 묶음)
  - `[CREATE]` `apps/dtp/api/src/modules/resource/resource.{route,controller,service}.ts` — **워크스페이스 레벨**(admin 아님): `GET /resources?titleUid=`
  - `[CREATE]` `apps/dtp/api/src/modules/admin/resource/font/font.service.test.ts`·`resource.service.test.ts`
- **구현 명세:**
  1. font: `POST /admin/fonts/upload`(multipart — multer memory; `file` + `name` + `titleUid?`) → `storage.save('dtp-font', companyUid, fontUid, extension)` → Font 행(uid, name, fileName=원본 파일명, fileSize, extension, sort, isUse, titleUid). 폰트 목록/수정(isUse·sort·name)/삭제 CRUD. **경로 재구성 금지 — 대신 원형(CTS)과 동일하게 `buildStoragePath('dtp-font', companyUid, uid, extension)`로 결정적 파생**(date 파티션 없음).
  2. color: CRUD(name 회사 내 유니크 + c/m/y/k 0~100 검증).
  3. unit·output-preset: CTS `UnitInfo`/`OutputInfo` 필드를 그대로 가진 DTP 모델(B04)에 맞춘 CRUD.
  4. `GET /resources?titleUid=`(auth + companyScope; titleUid 있으면 해당 title `VIEWER` 권한 — WU-C07 `assertTitleRole`): `resolveEffectiveResources(companyUid, titleUid)` + `units` + `outputPresets` 반환. **이 엔드포인트가 편집기 `EditorResourceRegistry`의 유일한 데이터 원천이다**(설계 §6.4 — 우선순위 3계층 중 하위 2계층 담당).
- **필수 테스트 (DB):**
  1. 폰트 업로드 → 저장소 파일 존재 + `buildStoragePath` 파생 경로 일치.
  2. `resolveEffectiveResources` 회귀(WU-B08 시나리오를 HTTP 경계에서 1개: ALLOWLIST 필터링 결과 반영).
  3. titleUid 없는 `GET /resources` → 업체 기본만.
- **검증 명령:** `pnpm --filter @publix/dtp-api exec tsc --noEmit && pnpm --filter @publix/dtp-api exec vitest run src/modules/admin/resource/ src/modules/resource/`
- **완료 기준:** [x] 테스트 GREEN [x] `resolveEffectiveResources` 직접 Prisma 쿼리 재구현 0건(반드시 `@publix/dtp-db` 함수 호출)

---

## WU-C07: 콘텐츠 공통 게이트 — `assertEditionAction` / `assertTitleRole`

- **목표:** 모든 콘텐츠 모듈이 재사용하는 권한+상태 게이트가 완성된다(WU-B14 순수 함수의 DB 래퍼).
- **선순 조건:** WU-C02, WU-B14.
- **대상 파일:**
  - `[CREATE]` `apps/dtp/api/src/lib/edition-guard.ts`
  - `[CREATE]` `apps/dtp/api/src/lib/edition-guard.test.ts`
- **구현 명세:**
  1. 계약:

     ```ts
     /** 발행본 로드 + 소유권. 없거나 타 업체면 404. */
     export const loadEditionOwned = async (companyUid: string, editionUid: string): Promise<Edition>;

     /** 후보 RoleAssignment 조회 + evaluateEffectiveRoles (WU-B14). */
     export const resolveEditionRoles = async (
       user: AuthUserEntity, edition: { uid: string; titleUid: string; status: EditionStatus },
     ): Promise<ReadonlySet<DtpRole>>;

     /** 행위 가드 — 평가→매트릭스 판정, 실패 시: 권한 없음 403 ROLE_DENIED / 상태 위반 409 EDITION_NOT_EDITABLE */
     export const assertEditionAction = async (
       user: AuthUserEntity, editionUid: string, action: EditionAction,
     ): Promise<{ edition: Edition; roles: ReadonlySet<DtpRole> }>;

     /** PUBLISHED/ARCHIVED 쓰기 불변 — 전원(관리자 포함) 409 EDITION_IMMUTABLE. */
     export const assertEditionMutable = (edition: Edition): void;

     /** 편집 가능(DRAFT만) — 409 EDITION_NOT_EDITABLE. */
     export const assertEditionEditable = (edition: Edition): void;

     /** 출판물 스코프 최소 역할 게이트 (title 소속 자원·원고용). 403 ROLE_DENIED. */
     export const assertTitleRole = async (user: AuthUserEntity, titleUid: string, minRole: DtpRole): Promise<void>;
     ```

  2. **게이트 순서(계약):** `loadEditionOwned` → `resolveEditionRoles` → `canPerformEditionAction(role, action, status)`(WU-B14) → 실패 시 매트릭스 원인별 403/409. **콘텐츠 모듈은 이 순서를 절대 우회·재구현하지 않는다.**
  3. 후보 조회: `prisma.roleAssignment.findMany({ where: { companyUid, OR: [{ userUid: user.uid }, ...(user.deptUid ? [{ deptUid: user.deptUid }] : [])], OR: [{ editionUid }, { titleUid: edition.titleUid }] } })` — 설계 §6.3 2단계 원문.
  4. `assertTitleRole`: `titleUid` 스코프 행만으로 평가(동일 평가기 재사용 — editionUid 자리에 title 스코프). 최소 역할 판정은 "그 역할이 허용됨" 기준(상위 역할 격상 없음 — 5역할은 서열 아님).
- **필수 테스트 (`edition-guard.test.ts`, DB — 시드: 업체 A/B, 사용자 admin/editor/reviewer/approver/output/무권한, Title+Edition, 상태별 Edition):**
  1. ADMIN → 모든 action 통과(단, `PUBLISHED`에서 `EDIT` action은 매트릭스에서 false — 관리자라도 행위 불가; **쓰기 API는 추가로 `assertEditionMutable`이 409 EDITION_IMMUTABLE**).
  2. 무권한 사용자 → 403 ROLE_DENIED.
  3. DENY가 ALLOW 덮음(Title+User DENY vs Title+Dept ALLOW) → 403.
  4. `IN_REVIEW`에서 EDITOR `EDIT` → 409 EDITION_NOT_EDITABLE.
  5. `PUBLISHED`에서 ADMIN `EDIT` → 409 EDITION_IMMUTABLE(불변은 권한보다 우선).
  6. `assertTitleRole`: 타 출판물 무권한 → 403; 출판물 `VIEWER`로 `minRole: VIEWER` 통과.
- **검증 명령:** `pnpm --filter @publix/dtp-api exec tsc --noEmit && pnpm --filter @publix/dtp-api exec vitest run src/lib/edition-guard.test.ts`
- **완료 기준:** [x] 6시나리오 GREEN [x] 게이트 내 `canPerformEditionAction` 외의 매트릭스 하드코딩 0건

---

## WU-C08: title 모듈

- **목표:** 출판물 CRUD·한도·오버라이드 정책 API가 동작한다.
- **선순 조건:** WU-C07, WU-B12.
- **대상 파일:** `[CREATE]` `apps/dtp/api/src/modules/title/title.{route,controller,service}.ts` (+ `title.service.test.ts`) — 라우트: `authenticate` + `requireCompanyScope`.
- **구현 명세:**
  1. `GET /titles` — `mine=true`(기본): 현재 사용자의 RoleAssignment가 있는 title UNION (ADMIN이면 전체). 페이지네이션·검색.
  2. `POST /titles` — `withCompanyQuotaLock` 내 `count titles < CompanyLimit.maxTitles` 위반 → 422 `TITLE_LIMIT_EXCEEDED`. 감사 CREATE.
  3. `GET/PATCH /titles/:uid` — 조회는 해당 title 스코프 역할 보유자 또는 ADMIN; 수정(`updateTitleSchema`)은 `assertTitleRole(user, titleUid, 'EDITOR')` 또는 ADMIN.
  4. `DELETE /titles/:uid` — 하부 `editions`/`articles` 존재 시 409 `ENTITY_IN_USE`; 그 외 ADMIN만.
  5. `GET/PUT /titles/:uid/font-policy`·`GET/PUT /titles/:uid/color-override` — 권한은 3과 동일(EDITOR+). PUT은 정책 행 upsert + 항목 전량 치환(차등 patch 없음). `OVERRIDE/EXTEND`의 cmyk 필수 검증은 DTO(WU-B12)가 담당. 감사 UPDATE(after 스냅샷).
- **필수 테스트 (DB):**
  1. 생성 한도 초과 → 422 `TITLE_LIMIT_EXCEEDED`.
  2. `mine=true` — 부여받은 출판물만 노출(타 사용자 출판물 격리).
  3. color-override PUT 후 `GET /resources?titleUid` 반영 확인(HIDE로 사라짐).
- **검증 명령:** `pnpm --filter @publix/dtp-api exec tsc --noEmit && pnpm --filter @publix/dtp-api exec vitest run src/modules/title/`
- **완료 기준:** [x] 테스트 GREEN [x] 감사 로그 기록 확인

---

## WU-C09: edition 모듈 — 생성 검증·상태 전이·fork

- **목표:** 발행본 생성(BOOK/MAGAZINE 검증)·상태 전이 가드·`fork` 5단계 복제가 동작한다.
- **선순 조건:** WU-C07, WU-B12.
- **대상 파일:** `[CREATE]` `apps/dtp/api/src/modules/edition/edition.{route,controller,service}.ts` (+ `edition.service.test.ts`, `fork` 복수 파일이면 `fork.ts`로 분리 가능)
- **구현 명세:**
  1. `POST /editions` — `assertTitleRole(user, titleUid, 'EDITOR')`(또는 ADMIN) → DTO superRefine 통과분만 → `status=DRAFT`, `forkReason=NEW`, `parentEditionUid=null`으로 생성. 감사 CREATE.
  2. `GET /editions?titleUid=` — title 스코프 `VIEWER` 이상.
  3. `PATCH /editions/:uid`(메타데이터·인쇄/제본 사양) — `assertEditionAction(user, uid, 'EDIT')` + `assertEditionEditable`(DRAFT만).
  4. `PATCH /editions/:uid/status { to }` — 전이 가드:
     1. `canTransitionEditionStatus(from, to)` 위반 → 409 `EDITION_STATUS_CONFLICT`.
     2. 행위별 역할(WU-B14 전이 권한표): `to=IN_REVIEW`면 `assertEditionAction(..., 'REQUEST_REVIEW')` 등 — 대상 전이에 대응하는 `EditionAction`으로 게이트.
     3. 갱신 + 감사 `STATUS_CHANGE`(before/after).
     4. `PUBLISHED` 도달 시: **발행 확정 시점** — 이후 쓰기는 전원 `EDITION_IMMUTABLE`(WU-C07).
  5. `POST /editions/:uid/fork` — `assertEditionAction(user, uid, 'FORK')` + 소스가 `PUBLISHED|ARCHIVED`인지(아니면 409 `FORK_SOURCE_INVALID`). 이후 **단일 `prisma.$transaction`**:
     1. 새 `Edition` 생성(`status=DRAFT`, `parentEditionUid=source.uid`, `forkReason`, 입력 필드).
     2. 원본 `Document` 각각: `storage.read(src.storageUid)` → `storage.save('dtp-doc', companyUid, newDocUid, 'json')` → 새 `Document` 행(`version=1`, `isLock=false`, `lockUserUid=null`, `lockExpiresAt=null`) — **storageUid에 save 반환 상대경로 저장**.
     3. 원본 `Book` 전부 복제 + `BookDocument`를 `docUidMap`(원본→새 uid)으로 치환(`styleSourceDocUid`도 매핑; 존재하지 않는 대상이면 null).
     4. `AssetPlacement` 복제(새 documentUid, 동일 `assetUid`·`placedVersionNo`) — **에셋 바이너리/AssetVersion 절대 복사 금지**(동일 버전 공유 참조).
     5. `ArticlePlacement` 복제(동일 패턴 — 설계 §6.2-4 미기술이나 배치 인덱스 일관성 상동일 규칙 적용, 근거를 코드 코멘트로 명시).
     6. 감사 `FORK`(metadata: sourceUid→newUid).
     *실패 시:* 트랜잭션 롤백(스토리지 파일이 남을 수 있음 — GC 불필요, 무해: 어떤 DB 행도 참조 안 함).
  6. `GET /editions/:uid` — `VIEWER`.
  7. `DELETE /editions/:uid` — DRAFT만 + `EDIT` 권한; 하부 존재(documents/books) 시 409 `ENTITY_IN_USE`.
- **필수 테스트 (`edition.service.test.ts`, DB — 시드: PUBLISHED 소스 에디션 + 문서 2 + 북 1(북문서 2) + AssetPlacement 2 + ArticlePlacement 1):**
  1. BOOK 타입 생성: 잡지 필드 혼입 → 422(DTO)·정상 생성 → DRAFT.
  2. 상태 경로 DRAFT→IN_REVIEW→APPROVED→PUBLISHED 성공 + 각 단계 감사 행 존재; DRAFT→PUBLISHED 직접 → 409.
  3. `PUBLISHED` 후 `PATCH` → 409 `EDITION_IMMUTABLE`(ADMIN도).
  4. `fork(REVISION)`: 새 에디션 DRAFT + 문서 2(원본과 콘텐츠 바이트 동일 — storage.read 비교) + 북 구성 동일 + placement 복제 + **원본 스토리지 파일·DB 행 무변경**(uid·version·isLock 원본 유지).
  5. DRAFT 소스 `fork` → 409 `FORK_SOURCE_INVALID`.
- **검증 명령:** `pnpm --filter @publix/dtp-api exec tsc --noEmit && pnpm --filter @publix/dtp-api exec vitest run src/modules/edition/`
- **완료 기준:** [x] 5시나리오 GREEN [x] fork 트랜잭션 외 스토리지 쓰기 없음(원본 보호)

---

## WU-C10: document 모듈 — 콘텐츠·잠금 TTL·배치 동기화·비동기 출력

- **목표:** 문서 CRUD, 콘텐츠 읽기/쓰기(낙관적 버전 + `AssetPlacement` 자동 동기화), 잠금 TTL·heartbeat·강제 해제, `202` 비동기 PDF 출력이 동작한다.
- **선순 조건:** WU-C07, WU-B09, WU-B13.
- **원천 패턴:** CTS `editor/page-layout` 모듈(락·버전 원형) + 설계 §7.5(재정렬·TTL), §8.3(파생 인덱스), §6.2-5(202). `layout-element` 타입(`DocumentData`·페이지·프레임·`ImageData`) — 스캐너 구현 전 `packages/layout-element/src/types/layout/`에서 실제 구조 확인.
- **대상 파일:**
  - `[CREATE]` `apps/dtp/api/src/modules/document/document.{route,controller,service}.ts`
  - `[CREATE]` `apps/dtp/api/src/modules/document/content-scanner.ts` (+ `.test.ts`)
  - `[CREATE]` `apps/dtp/api/src/modules/document/document.service.test.ts`
  - `[CREATE]` `apps/dtp/api/src/modules/document/lock.ts`(상수·순수 유틸: `LOCK_TTL_MINUTES = 15`, `isLockValid(doc, now)`)
  - `[CREATE]` `packages/dtp/db/src/lib/document-content-lock.ts` — API GET/PUT과 출력 worker가 동일 advisory transaction lock으로 파일 read·pointer swap·구버전 정리를 직렬화
- **구현 명세:**
  1. **이미지 URL 규약(전 제품 계약):** 편집기가 이미지 프레임에 저장하는 `imageUrl`은 `dtp-asset/{assetUid}/{placedVersionNo}` (예: `dtp-asset/abc123/2`). 프록시 로더(WU-D01)·배치 스캐너(본 WU)·`DtpPdfResourceProvider`(WU-C15) 전부 이 형식을 파싱한다.
  2. `POST /documents { editionUid, title }` — `assertEditionAction(user, editionUid, 'EDIT')` + `assertEditionEditable` → Document 행 + 초기 콘텐츠 `Buffer.from('{}')` 저장 → `storageUid` = 반환 상대경로. 감사 CREATE.
  3. `GET /documents?editionUid=` — `VIEWER`. `GET/PATCH/DELETE /documents/:uid` — `EDIT` + `EDITABLE`(DELETE는 DRAFT만; 북 참조는 FK Cascade).
  4. `GET /documents/:uid/content` — storage read → `{ data, version }`(data는 파싱한 JSON).
  5. `PUT /documents/:uid/content { data, baseVersion }` — 순서(계약):
     1. `loadEditionOwned` → `assertEditionAction(user, ..., 'EDIT')` → `assertEditionEditable` → `assertEditionMutable`(이중: PUBLISHED면 IMMUTABLE 우선 노출).
     2. 잠금 검사: `isLockValid(doc, now)` = `isLock === true && lockExpiresAt !== null && lockExpiresAt > now()`. 유효 잠금이고 `lockUserUid !== user.uid` → 409 `DOCUMENT_LOCKED`. 만료 잠금은 통과(설계 §7.5).
     3. `baseVersion !== doc.version` → 409 `VERSION_CONFLICT`.
     4. 새 콘텐츠를 고유 storage path에 기록한다(기존 파일을 먼저 덮어쓰지 않는다).
     5. `contentScanner.scanAssetPlacements(data)` → 트랜잭션에서 `companyUid + baseVersion + lock 조건`으로 문서 포인터/version을 조건부 갱신하고, AssetPlacement upsert/삭제를 함께 반영한다. 조건부 갱신 0행이면 최신 상태를 다시 판별해 409를 반환한다. 실패 시 새 파일을 삭제하고 성공 시 이전 파일을 정리한다.
     - 스캐너: 모든 레이아웃 컨테이너(엔진 타입 실사 후 pages·spreads 등 전부)를 순회해 `ImageData.imageUrl`이 규약 정규식에 매칭되면 `(frameId, assetUid, placedVersionNo)` 추출. **회사에 존재하지 않는 assetUid는 스킵 + `logger.warn`**(미싱 링크 허용 — Links 패널/프리플라이트가 담당). 추출 집합 기준 upsert, 집합 밖 행 delete.
  6. **잠금 엔드포인트(설계 §7.5):**
     - `POST /documents/:uid/lock` — `assertEditionAction(user, ..., 'EDIT')`. 조건부 갱신으로 유효 잠금+타인을 덮어쓰지 않는다; 경합에서 진 요청은 409 `DOCUMENT_LOCKED`. 성공 시 `isLock=true`, `lockUserUid=user.uid`, `lockExpiresAt = now()+15분`. 응답 `{ lockExpiresAt }`.
     - `POST /documents/:uid/lock/heartbeat` — 유효 잠금+본인 조건부 갱신으로 `+15분` 연장; 만료/탈취 경합에서 갱신되지 않으면 409 `DOCUMENT_LOCKED`.
     - `DELETE /documents/:uid/lock` — 본인 잠금 해제. `?force=true`는 `assertEditionAction(user, ..., 'FORCE_UNLOCK')`(APPROVER/관리자) + 감사 `FORCE_UNLOCK`(metadata: 사유는 쿼리 `reason` 파라미터).
     - 잠금 취득·heartbeat·해제는 읽기 후 무조건 쓰기가 아니라 현재 잠금 조건을 포함한 조건부 DB 갱신이어야 한다.
  7. `POST /documents/:uid/export-pdf { outputPresetUid?, options? }` — `OUTPUT` 역할 + 상태별 행위(`DRAFT|IN_REVIEW`→`EXPORT_PROOF`, `APPROVED`→`EXPORT_FINAL`, `PUBLISHED`→`EXPORT_RERUN`, `ARCHIVED`→409) — **`OutputJob(status=QUEUED)` 1행 생성만 하고 즉시 `202 Accepted` `{ jobUid, status: 'QUEUED' }`**. 렌더링은 데몬(WU-C16). `maxConcurrentOutputs`는 데몬 클레임 시 적용. 감사 `EXPORT`.
- **필수 테스트:**
  - `content-scanner.test.ts`(순수): (1) 이미지 프레임 2개 → 2 배치 추출(규약 파싱 정확), (2) 비규약 imageUrl → 스킵, (3) 컨테이너 전부 순회(엔진 타입 실사 기준 fixture).
  - `document.service.test.ts`(DB):
    1. PUT happy: v1→v2 + 스토리지 파일 갱신(read-back).
    2. `baseVersion` 불일치 → 409 `VERSION_CONFLICT`.
    3. 타인 유효 잠금 → 409 `DOCUMENT_LOCKED`; 만료 잠금(`lockExpiresAt` 과거로 시드) → 저장 성공.
    4. 배치 동기화: 이미지 1개(유효)+1개(unknown assetUid) 콘텐츠 저장 → 1행; 해당 프레임 제거 재저장 → 0행.
    5. IN_REVIEW 저장 → 409 `EDITION_NOT_EDITABLE`; PUBLISHED 저장 → 409 `EDITION_IMMUTABLE`(ADMIN도).
    6. lock→heartbeat→만료→타인 lock 획득→force=true 해제(APPROVER) 흐름 + 감사 `FORCE_UNLOCK` 행.
    7. export-pdf → **202 + OutputJob 1행(QUEUED)만**(동기 렌더 파일·표시 0건 — pdfStorageUid null 단언).
    8. 같은 `baseVersion`으로 동시 PUT → 하나만 200, 다른 요청은 409; 파일 내용과 저장된 version이 승리 요청과 일치.
    9. 서로 다른 사용자 동시 lock → 하나만 200, 다른 요청은 409.
- **검증 명령:** `pnpm --filter @publix/dtp-api exec tsc --noEmit && pnpm --filter @publix/dtp-api exec vitest run src/modules/document/`
- **완료 기준:**
  - [x] 테스트 12케이스 GREEN(순수 스캐너 3 + DB 9)
  - [x] `LOCK_TTL_MINUTES = 15` 상수 사용(매직넘버 금지)
  - [x] `content PUT`의 placement 동기화가 트랜잭션 내부(부분 동기화 0건)

---

## WU-C11: asset 모듈 — 업로드·불변 버전·프록시/원본 분리

- **목표:** 하이브리드 DAM(설계 §8)의 업로드 파이프라인(원본+프록시), 버전 추가(불변), 다운로드 스트림, 배치 역추적이 동작한다.
- **선순 조건:** WU-C07, WU-B09, WU-B13.
- **원천 패턴:** **CTS 이미지 업로드 파이프라인을 먼저 실사**(`apps/cts/api/src/modules/` 내 image 업로드 모듈 + 저장/프록시 생성 방식) — 원본 저장·프록시(웹용) 생성·메타데이터(폭·높이·dpi·색공간) 추출 방식을 그대로 계승한다. 라이브러리 신규 도입 시 사용자 승인.
- **대상 파일:** `[CREATE]` `apps/dtp/api/src/modules/asset/asset.{route,controller,service}.ts` (+ `asset.service.test.ts`)
- **구현 명세:**
  1. `POST /assets`(multipart: `file` + `name` + `titleUid?` + `tags`) — 권한: `titleUid` 있으면 `assertTitleRole(EDITOR)`, 없으면(업체 공용) `requireDtpAdmin`. 파이프라인(단일 트랜잭션 전 스토리지 선기록):
     1. **저장 쿼터 검사(설계 §6.1 `CompanyLimit.storageBytes`):** `SUM(AssetVersion.bytes)` + 신규 원본 bytes > `storageBytes`면 422 `STORAGE_QUOTA_EXCEEDED`(원본 저장 전 검사).
     2. 원본: `storage.save('dtp-asset-orig', companyUid, assetVersionUid, ext, { createdAt: new Date() })` → `origStorageUid`(상대경로 저장).
     3. 프록시: CTS 파이프라인 방식으로 웹용 PNG 생성 → `storage.save('dtp-asset-proxy', companyUid, assetVersionUid, 'png', { createdAt })` → `proxyStorageUid`.
     4. `Asset`(currentVersionNo=1) + `AssetVersion(versionNo=1, orig/proxy 경로, widthPx/heightPx/dpi/colorSpace, bytes=원본 크기 BigInt, sha256=원본 해시)` 생성. 감사 CREATE.
  2. `POST /assets/:uid/versions`(multipart) — 동일 파이프라인(쿼터 검사 포함), `versionNo = currentVersionNo + 1`로 **새 행 추가**. 기존 `AssetVersion` 행·스토리지 파일 **절대 덮어쓰지 않는다**(설계 §8.2 불변식). `Asset.currentVersionNo`만 갱신. 감사 UPDATE.
     - 쿼터는 파일 처리 전 빠른 거절에 더해, DB 반영 시점에 `withCompanyQuotaLock` 안에서 다시 계산한다. 동시 업로드가 함께 한도를 넘기지 않도록 이 최종 검사를 직렬화한다.
  3. `GET /assets?titleUid=&scope=` — `scope=TITLE`: `titleUid` 필수 + 해당 title `VIEWER` → **출판물 전용 + 업체 공용 함께**(타 출판물 전용 격리 — 설계 §8.1). `scope=COMPANY`: 공용만(멤버 이상). `isUse` 필터 없음(에셋은 소프트 삭제 없음 — 삭제는 하드).
  4. `GET /assets/:uid`·`GET /assets/:uid/versions` — `VIEWER`(title 스코프) 또는 멤버(공용).
  5. `GET /assets/:uid/versions/:no/proxy` — 스트림(`storage.read` → `res` — `VIEWER`).
  6. `GET /assets/:uid/versions/:no/original` — 스트림 — **`EDITOR` 이상**(인쇄 원본 보호).
  7. `GET /assets/:uid/placements` — 배치 목록 + `isOutdated = placedVersionNo < asset.currentVersionNo`(§8.3 드리프트). `VIEWER`.
  8. `DELETE /assets/:uid` — `AssetPlacement` 존재 시 409 `ASSET_IN_USE`; 승인 시 버전 행 FK Cascade + 각 버전 스토리지 파일 `storage.delete`(orig/proxy, 멱등) + 감사 DELETE.
- **필수 테스트 (DB + 임시 스토리지):**
  1. 업로드 → 원본/프록시 파일 존재 + `sha256`·`bytes` 일치 + v1.
  2. 버전 추가 → v2 행 + **v1 원본 바이트 read-back 동일**(불변).
  3. placements의 `isOutdated`: v2 추가 후 v1 배치 목록에서 true.
  4. `scope=TITLE`에서 타 출판물 전용 자산 미노출 + 공용 자산 노출.
  5. 배치 존재 시 DELETE → 409 `ASSET_IN_USE`.
  6. 쿼터: `storageBytes`를 현재 사용량 이하로 시드 후 업로드 → 422 `STORAGE_QUOTA_EXCEEDED`(파일·행 생성 0건).
- **검증 명령:** `pnpm --filter @publix/dtp-api exec tsc --noEmit && pnpm --filter @publix/dtp-api exec vitest run src/modules/asset/`
- **완료 기준:** [x] 6케이스 GREEN [x] 업로드 경로의 모든 `bytes` 응답이 bigintJson 직렬화 확인

---

## WU-C12: article 모듈 — 원고·v1 단방향 배치

- **목표:** 출판물 소속 원고 CRUD와 배치(Provenance 기록 + 텍스트 반환, 수동 갱신)가 동작한다.
- **선순 조건:** WU-C07, WU-B13.
- **대상 파일:** `[CREATE]` `apps/dtp/api/src/modules/article/article.{route,controller,service}.ts` (+ `article.service.test.ts`)
- **구현 명세:**
  1. `CRUD /articles`(titleUid 스코프 — `assertTitleRole`: 읽기 `VIEWER`, 쓰기 `EDITOR`). 수정 시 `version + 1`.
  2. `POST /articles/:uid/place { editionUid, documentUid, storyId }` — 검증: article이 title 소속, document가 edition 소속(`assertDocumentOwnership` + document.editionUid 일치) → `ArticlePlacement` upsert(`@@unique([documentUid, storyId])`) → 응답 `{ body, placedVersionNo }` — **호스트(편집기)가 이 body를 문서 텍스트 프레임(storyId)에 삽입한 뒤 `PUT /documents/:uid/content`로 저장한다**(v1 단방향 — 서버가 문서 콘텐츠를 직접 수정하지 않는다). 감사 UPDATE.
  3. `GET /articles/:uid/placements` — `isOutdated = placedVersionNo < article.version`(원고 수정 알림). `DELETE /article-placements/:uid` — `EDITOR`(해당 edition) — 원고 분리.
  4. **자동 양방향 동기화 금지**(설계 §8.4 — v2 확장 전까지).
- **필수 테스트 (DB):**
  1. place → placement 행 + 응답 body 일치.
  2. article 수정 → placements `isOutdated` true.
  3. 재배치(re-place) → `placedVersionNo` 갱신(최신).
  4. 타 edition의 documentUid → 격리 실패.
- **검증 명령:** `pnpm --filter @publix/dtp-api exec tsc --noEmit && pnpm --filter @publix/dtp-api exec vitest run src/modules/article/`
- **완료 기준:** [x] 4케이스 GREEN [x] 서버의 DocumentData 텍스트 수정 코드 0건

---

## WU-C13: output-job 모듈 — 조회·다운로드·취소

- **목표:** 비동기 출력작업의 상태 조회(폴링용)·PDF 다운로드·취소가 동작한다.
- **선순 조건:** WU-C10(작업 생성 경로), WU-C07.
- **대상 파일:** `[CREATE]` `apps/dtp/api/src/modules/output-job/output-job.{route,controller,service}.ts` (+ `output-job.service.test.ts`)
- **구현 명세:**
  1. `GET /output-jobs?editionUid=&status=` — 해당 edition `VIEWER` 이상 + 페이지네이션.
  2. `GET /output-jobs/:uid` — 소유 회사 한정. COMPLETED면 `pdfStorageUid`·`totalPdfPages`·`bytes`(bigint) 포함.
  3. `GET /output-jobs/:uid/download` — 상태 `COMPLETED` + **`OUTPUT` 역할**(행위는 상태 무관 — 최종 출력물) → `storage.read(pdfStorageUid)` 스트림(`Content-Type: application/pdf`, `Content-Disposition: attachment; filename="<job.uid>.pdf"`).
  4. `POST /output-jobs/:uid/cancel` — 생성자 본인 또는 ADMIN; `status=QUEUED`만 → `CANCELLED`(아니면 409 `OUTPUT_JOB_NOT_CANCELABLE`); 감사 `CANCEL`.
     - 취소는 조회 후 무조건 갱신하지 않고 `uid + companyUid + status=QUEUED` 조건부 갱신으로 worker claim과 원자적으로 경합시킨다.
- **필수 테스트 (DB):**
  1. 시드 COMPLETED 작업 → GET에 `bytes` bigint 직렬화(`__bigint__` 태그) 포함.
  2. download: OUTPUT 역할 성공 / VIEWER 403 / QUEUED 상태 409.
  3. cancel: QUEUED→CANCELLED 성공 / RUNNING→409.
  4. 같은 QUEUED 작업을 동시 취소 → 하나만 성공하고 다른 요청은 409.
- **검증 명령:** `pnpm --filter @publix/dtp-api exec tsc --noEmit && pnpm --filter @publix/dtp-api exec vitest run src/modules/output-job/`
- **완료 기준:** [x] 3케이스 GREEN

---

## WU-C14: `@publix/layout-session` 마운트 — WS·MCP·OAuth

- **목표:** 실시간 편집 WS(`/ws/layout`)·에이전트 MCP(`/mcp/layout`)·OAuth 2.1(authorization server)이 DTP API에 마운트된다.
- **선순 조건:** WU-C03(verifyAccessToken), WU-C04(CompanyLimit).
- **원천 패턴(전부 먼저 읽는다):** `apps/cts/api/src/app.ts`(마운트 순서), `src/modules/editor/page-layout/layout-session-ports.ts`, `src/modules/oauth/{oauth.wiring.ts, cts-oauth-store.ts, session-probe.ts}`, `src/modules/mcp/page-layout/{mcp.route.ts, cts-mcp.config.ts}`, `src/modules/agent/agent-rate-limit.middleware.ts`, `src/modules/mcp/company-mcp-guard.middleware.ts`, `packages/cts/dto/src/agent/cts-tool-catalog.ts`.
- **대상 파일:**
  - `[CREATE]` `apps/dtp/api/src/modules/document/layout-session-ports.ts` — `dtpLayoutSessionPorts: LayoutSessionGatewayPorts`(`verifyAccessToken`→AuthService, `isLayoutOwnedByCompany(layoutUid, companyUid)`→`prisma.document`, `getMcpLimit`→`CompanyLimit.mcpLimit`, `auditAgentDetached`→`logService`(`LogAction.AGENT_DETACHED`·`LogModule.DOCUMENT` — WU-B02의 LogAction에 이미 정의됨)
  - `[CREATE]` `apps/dtp/api/src/modules/oauth/{dtp-oauth-store.ts, session-probe.ts, oauth.wiring.ts}` — CTS 구현체를 DTP prisma 모델로 대응(포트 인터페이스는 `packages/layout-session/src/oauth/oauth.ports.ts` 원문 준수)
  - `[CREATE]` `apps/dtp/api/src/modules/mcp/dtp-mcp.config.ts`·`mcp.route.ts`·`company-mcp-guard.middleware.ts` — CTS 원형(스테이트리스 `StreamableHTTPServerTransport({ sessionIdGenerator: undefined })`, GET/DELETE 405)
  - `[CREATE]` `apps/dtp/api/src/modules/agent/agent-rate-limit.middleware.ts` — `createTokenBucket`·`readIntEnv`(@publix/core)
  - `[CREATE]` `packages/dtp/dto/src/agent/dtp-tool-catalog.ts` — `RemoteEditorCatalogEntry[]`(CTS 카탈로그 원형 — 엔진 Op는 제품 중립이므로 동일 Op 세트로 시작, `skillSections`는 DTP용 텍스트)
  - `[MODIFY]` `apps/dtp/api/src/app.ts` — §2.3 순서로 마운트: `/authorize/confirm` → `/register` → `/token` → `/revoke` → `createAuthorizationServerRouter()` → `/agent/grants`(선택 — CTS 대응 자기 그랜트 관리 라우트가 있으면 계승, 없으면 생략 가능) → `/mcp/layout`; 비테스트 프로세스 부트스트랩에서 `dtpOAuthCore.assertConfig()`·`startSweep()`; `attachLayoutSessionGateway(server, dtpLayoutSessionPorts)`. `createApp()` 자체는 OAuth 설정검증/스케줄러 시작 부작용 없이 테스트에서 호출 가능해야 한다.
- **구현 명세:**
  1. **마운트 순서는 로드 베어링**(§2.3 원문 순서 그대로 — consent 라우터가 SDK 인가 서버 라우터보다 먼저).
  2. `OAUTH_ISSUER`(DTP API 공개 origin)·`MCP_RESOURCE_URL`(기본 `${OAUTH_ISSUER}/mcp/layout`) env — `.env.example` 갱신.
  3. MCP 요청 핸들러: `preAuthRateLimit` → `bearerAuth` → `agentRateLimit` → `companyMcpGuard`(mcpLimit -1 → 403) → `buildMcpServer(requireAgent(req), dtpMcpServerConfig, buildAudit(req), { correlationKey })`.
  4. 풀 MCP e2e(CTS 49/49 상당)는 **WU-E02**에서 수행 — 본 WU는 마운트 스모크만.
- **필수 테스트 (`mcp.route.test.ts`, DB/라우트 레벨):
  1. `GET /mcp/layout` → 405(스테이트리스 거부).
  2. mcpLimit=-1 회사 → 인증 후 403(가드).
  3. `/token` 미인증 → 4xx(라우트 존재성).
  4. WS: 포트 단위 테스트(`verifyAccessToken` 위임·`isLayoutOwnedByCompany` 타 문서 격리 false) — `layout-session-ports.test.ts`.
- **검증 명령:** `pnpm --filter @publix/dtp-api exec tsc --noEmit && pnpm --filter @publix/dtp-api exec vitest run src/modules/document/layout-session-ports.test.ts src/modules/mcp/`
- **완료 기준:** [x] 테스트 GREEN [x] 마운트 순서가 §2.3과 동일 [x] `packages/layout-session` 수정 0건(포트 주입만)

---

## WU-C15: `@publix/dtp-pdf-gen` 스캐폴딩 + `DtpPdfResourceProvider`

- **목표:** 출력 데몬 앱 골격과 PDF 리소스 프로바이더(설계 §6.4 단일 해석 원칙의 데몬 측 소비자)가 구현된다.
- **선순 조건:** Phase B, WU-C01의 bigint-json과 무관(데몬은 직접 BigInt를 다루지 않음 — DB 컬럼만).
- **원천 패턴:** `apps/cts/pdf-gen/{package.json, tsconfig.json, vite.config.ts, vitest.config.ts, src/lib/storage.ts, src/document-pdf/cts-pdf-resource-provider.ts, cts-generate-document-pdf.ts, load-fonts.ts, load-colors.ts}`.
- **대상 파일:**
  - `[CREATE]` `apps/dtp/pdf-gen/package.json` — `"name": "@publix/dtp-pdf-gen"`, deps: `@publix/core`·`@publix/dtp-db`·`@publix/dtp-storage`·`@publix/pdf-renderer`·`layout-element`·(프록시/이미지 처리에 필요하면 `@publix/imaging` — CTS pdf-gen deps 대조), devDeps: typescript·vite·vitest·@types/node. 스크립트: `dev: vite-node src/index.ts`, `build: vite build`, `start: node dist/index.js`, `typecheck`, `test: vitest run`. **신규 의존성 — 사용자 승인 후 `pnpm install`.**
  - `[CREATE]` `apps/dtp/pdf-gen/{tsconfig.json, vite.config.ts, vitest.config.ts}` — CTS pdf-gen 원형
  - `[CREATE]` `apps/dtp/pdf-gen/.env.example` — `DTP_DATABASE_URL`·`STORAGE_BASE_DIR`·`DTP_PDFGEN_WORKER_ID`(기본 `dtp-pdf-gen-1`)·`DTP_PDFGEN_POLL_INTERVAL_MS=2000`·`DTP_PDFGEN_HEARTBEAT_INTERVAL_MS=30000`·`DTP_PDFGEN_REAPER_INTERVAL_MS=60000`·`DTP_PDFGEN_REAPER_THRESHOLD_MS=300000`
  - `[CREATE]` `apps/dtp/pdf-gen/AGENTS.md`
  - `[CREATE]` `apps/dtp/pdf-gen/src/lib/storage.ts` — `LocalStorageProvider` 싱글턴(`STORAGE_BASE_DIR || ./storage` — CTS `src/lib/storage.ts` 원형)
  - `[CREATE]` `apps/dtp/pdf-gen/src/document-pdf/dtp-pdf-resource.provider.ts` (+ `.test.ts`)
  - `[CREATE]` `apps/dtp/pdf-gen/src/document-pdf/dtp-generate-document-pdf.ts`
  - `[CREATE]` `apps/dtp/pdf-gen/src/index.ts` — **본 WU에서는 골격**(데몬 루프는 WU-C16): env 로드 → prisma connect → graceful shutdown 핸들러(SIGTERM/SIGINT)만
- **구현 명세:**
  1. `DtpPdfResourceProvider implements PdfResourceProvider`(생성자: `companyUid`, `titleUid?`):
     - `loadFonts()` → `resolveEffectiveResources(companyUid, titleUid)` → 각 폰트: 경로 파생 `buildStoragePath('dtp-font', companyUid, font.uid, font.extension)` → `storage.read` → base64 → `FontEntry { family: font.name, base64Data }`.
     - `loadColors()` → `ColorSet`(동일 함수의 colors — `{ [name]: { c, m, y, k } }`).
     - `resolveWorkImage(imageUrl)` — `dtp-asset/{assetUid}/{versionNo}` 파싱 → `AssetVersion` join `Asset`(회사 스코프 확인) → `storage.read(proxyStorageUid)` → base64.
     - `resolveOriginalImage(imageUrl)` → `{ absolutePath: storage.getPath(origStorageUid), skipPathExtraction: false }`.
     - **`resolveEffectiveResources` 외의 자원 조회 금지**(설계 §6.4 — 화면↔PDF 동일성의 뿌리).
  2. `generateDtpDocumentPdf({ companyUid, titleUid, pageData, printMarks? })` — provider 조립 후 `@publix/pdf-renderer`의 `generateDocumentPdf` 호출 → `{ pdfPath }`.
- **필수 테스트 (`dtp-pdf-resource.provider.test.ts`, DB + 시드 자원/에셋):
  1. 업체 폰트 2개 로딩 → `FontEntry.family`·base64 길이 > 0; ALLOWLIST 정책 title에서 정책 외 폰트 제외 확인.
  2. 규약 URL 프록시 파싱 → base64; 비규약 URL → null.
  3. 원본 → 절대경로 + 파일 존재.
- **검증 명령:** `pnpm --filter @publix/dtp-pdf-gen exec tsc --noEmit && pnpm --filter @publix/dtp-pdf-gen exec vitest run src/document-pdf/`
- **완료 기준:** [x] 테스트 GREEN [x] provider가 `@publix/dtp-db`의 오직 `resolveEffectiveResources`·모델 조회만 사용

---

## WU-C16: output-job-worker — 원자 클레임·진행·Reaper

- **목표:** 설계 §6.2-5의 데몬 실행 흐름(클레임→RUNNING→렌더→COMPLETED/FAILED→Reaper)이 구현된다.
- **선순 조건:** WU-C15.
- **원천 패턴:** 설계 §6.2-5(원문 실행 흐름)·`apps/cts/pdf-gen/src/press/press.ts`(폴링 루프·상태 갱신 스타일)·`packages/layout-session`의 sweep 패턴(주기 작업 구성).
- **대상 파일:**
  - `[CREATE]` `apps/dtp/pdf-gen/src/daemon/output-job-worker.ts` (+ `output-job-worker.test.ts`)
  - `[MODIFY]` `apps/dtp/pdf-gen/src/index.ts` — 폴링 루프 + Reaper 타이머 시작·종료(graceful shutdown 시 현재 작업 완료 후 종료)
  - `[MODIFY]` `packages/dtp/db/src/index.ts` — `acquireDocumentContentLock` 로컬 export(C10에서 정의한 단일 잠금 구현 재사용)
- **구현 명세:**
  1. **원자 클레임(원문 SQL — `target_type`은 Phase C에서 `DOCUMENT` 고정; WU-D04에서 `BOOK` 확장):**

     실행은 짧은 DB 트랜잭션으로 감싼다. 먼저 실행 가능 작업의 회사(`maxConcurrentOutputs` 슬롯이 남은 회사)를 결정하고 회사별 advisory transaction lock을 얻은 다음, 해당 회사만 대상으로 아래 `FOR UPDATE SKIP LOCKED` 갱신을 수행한다. 이 lock은 서로 다른 작업 행을 두 워커가 동시에 잠그더라도 동일 회사의 동시 실행 한도를 넘지 않게 한다.

     ```ts
     const rows = await prisma.$queryRaw<ClaimedRow[]>`
       UPDATE dtp_output_job
       SET status = 'RUNNING', worker_id = ${workerId}, started_at = now(),
           heartbeat_at = now(), updated_at = now()
       WHERE uid = (
         SELECT o.uid FROM dtp_output_job o
         WHERE o.status = 'QUEUED' AND o.target_type = 'DOCUMENT'
           AND (
             SELECT count(*) FROM dtp_output_job r
             WHERE r.company_uid = o.company_uid AND r.status = 'RUNNING'
           ) < COALESCE(
             (SELECT l.max_concurrent_outputs FROM dtp_company_limit l
              WHERE l.company_uid = o.company_uid), 1)
         ORDER BY o.created_at ASC
         LIMIT 1
         FOR UPDATE OF o SKIP LOCKED
       )
       RETURNING uid, company_uid, edition_uid, document_uid, options, created_at`;
     ```

     - `FOR UPDATE SKIP LOCKED` — 다중 데몬 인스턴스 수평 확장 시 중복 실행 0건(설계 원문).
     - `max_concurrent_outputs` 가드는 회사별 동시 RUNNING 한도를 클레임 시점에 적용.
  2. **작업 실행(DOCUMENT):**
     1. `Document` + 소속 `Edition.titleUid` 로드 → 스토리지에서 콘텐츠 read → JSON parse → `generateDtpDocumentPdf({ companyUid, titleUid, pageData, printMarks: options?.printMarks })`.
     2. 진행: `heartbeatAt`을 `DTP_PDFGEN_HEARTBEAT_INTERVAL_MS` 주기 타이머로 갱신하되 `uid + status=RUNNING + workerId` 조건을 건다. `progress`: DOCUMENT 작업은 완료 시 0→100(중간값 없음 — BOOK 확장 시 문서 단위 갱신, WU-D04).
     3. 완료: 결과 PDF를 `storage.save('dtp-book-pdf', companyUid, job.uid, 'pdf', { createdAt: job.createdAt })` → `pdfStorageUid`; `totalPdfPages` 산출(pdf-lib `PDFDocument.load(...).getPageCount()` — 결과 파일 기준); `bytes = BigInt(파일 크기)`; `uid + status=RUNNING + workerId` 조건부 갱신. 갱신 0행이면 소유권을 잃은 것이므로 결과 파일을 삭제하고 상태를 덮어쓰지 않는다.
     4. 실패: 결과 파일이 이미 저장됐다면 삭제한 뒤 `uid + status=RUNNING + workerId` 조건으로 `status=FAILED`, `errorCode`(예: `RENDER_FAILED`/`CONTENT_INVALID`), `errorMessage`(첫 2000자), `finishedAt`을 갱신한다. 로그 `logger.error`.
     5. 임시 렌더 파일은 작업 종료 후 정리(`getTempDir()` 사용 — `@publix/core`).
  3. **Reaper(좀비 회수 — 설계 §6.2-5 ⑥):** `DTP_PDFGEN_REAPER_INTERVAL_MS` 주기:

     ```ts
     await prisma.$executeRaw`
       UPDATE dtp_output_job
       SET status = 'FAILED', error_code = 'WORKER_TIMEOUT',
           error_message = 'worker heartbeat expired', finished_at = now(), updated_at = now()
       WHERE status = 'RUNNING' AND heartbeat_at < now() - make_interval(secs => ${thresholdSeconds})`;
     ```

     (threshold = `DTP_PDFGEN_REAPER_THRESHOLD_MS / 1000`, 기본 300초 = 설계의 5분.)
  4. 폴링 루프: 단일 동시성(한 프로세스 = 한 작업씩). 클레임 결과 없으면 `readIntEnv`로 읽은 poll 주기만큼 대기. **sleep 기반 테스트 금지 — 테스트는 루프 함수 1회 호출(claim-once/run-once) 단위로 작성.**
  5. `CREDIT`: 클레임은 `QUEUED`만 대상이므로 `CANCELLED`(WU-C13)와의 경합은 원자적으로 안전.
- **필수 테스트 (`output-job-worker.test.ts`, DB + 실제 렌더):
  1. 시드: 에디션·문서(최소 1페이지 `DocumentData` — 엔진 타입에 맞는 유효 fixture)·QUEUED 작업 → 1회 실행 → `COMPLETED` + 저장 파일 존재 + `totalPdfPages >= 1` + `bytes > 0n` + progress 100.
  2. 고장 콘텐츠(빈 `{}`) → `FAILED` + `errorCode`/`errorMessage` 기록 + `finishedAt`.
  3. Reaper: `RUNNING` + `heartbeatAt` 과거 시드 → reap 후 `FAILED`·`WORKER_TIMEOUT`.
  4. `maxConcurrentOutputs = 0` 회사의 QUEUED 작업 → 클레임되지 않음(재시도 후에도 QUEUED 유지).
  5. 두 워커가 동시 claim-once → 정확히 하나만 행 획득(서로 다른 행 없이).
  6. 회사 한도 1 + QUEUED 작업 2개 + 동시 claim-once → RUNNING 1개, QUEUED 1개.
- **검증 명령:** `pnpm --filter @publix/dtp-pdf-gen exec tsc --noEmit && pnpm --filter @publix/dtp-pdf-gen exec vitest run src/daemon/`
- **완료 기준:**
  - [x] 6케이스 GREEN
  - [x] 클레임 SQL이 원문(`FOR UPDATE SKIP LOCKED`)과 동일
  - [x] `workerId`·모든 env가 `readIntEnv`/`process.env`로 주입(매직넘버 상수 추출)

---

## WU-C17: Phase C 통합 검증 + ENDPOINT.md

- **목표:** Phase C 전체가 통합 GREEN이고 엔드포인트 문서가 부록 B와 동기화된다.
- **선순 조건:** WU-C01~C16.
- **대상 파일:**
  - `[CREATE]` `apps/dtp/api/ENDPOINT.md` — 부록 B 전체를 CTS `ENDPOINT.md` 양식으로 기재
  - `[MODIFY]` 필요 시 각 모듈(부록 B와 계약 불일치 발견 시 **본문이 우선 — 부록 B가 승인 계약이므로 코드를 고친다**)
- **구현 명세:**
  1. 전체 검증(이 순서로):

     ```bash
     pnpm --filter @publix/core exec tsc --noEmit
     pnpm --filter @publix/dtp-db exec tsc --noEmit
     pnpm --filter @publix/dtp-storage exec tsc --noEmit
     pnpm --filter @publix/dtp-dto exec tsc --noEmit
     pnpm --filter @publix/dtp-api exec tsc --noEmit
     pnpm --filter @publix/dtp-pdf-gen exec tsc --noEmit
     pnpm --filter @publix/dtp-api exec vitest run          # fileParallelism=false — 로컬 DTP DB 필수
     pnpm --filter @publix/dtp-pdf-gen exec vitest run
     ```

  2. 수동 스모크(기록을 WU 보고에 남긴다): `pnpm --filter @publix/dtp-api dev` → `POST /auth/login`(시드 관리자) → `GET /titles` → `GET /ping`. `pnpm --filter @publix/dtp-pdf-gen dev` → 대기 중 QUEUED 작업 소진 로그 확인 후 종료.
  3. **CTS 무회귀(필수 — §1.6):** `pnpm --filter @publix/cts-api exec tsc --noEmit && pnpm --filter @publix/cts-pdf-gen exec vitest run`(CTS pdf-gen 9/9 — Phase C가 공유 패키지(core·dto)에 가한 부가 변경의 무회귀 증명).
- **완료 기준:**
  - [x] 검증 명령 전부 GREEN(CTS 무회귀 포함)
  - [x] ENDPOINT.md가 부록 B와 100% 일치(상태코드·에러코드 포함)
  - [x] Phase C 동안 `packages/cts/*`·`apps/cts/*` 수정 0건(`git status` 확인)

---

## Phase C 구현 검증 기록 (2026-12-18)

> Phase C(WU-C01~C17) 구현 완료 후, 전 WU 계약 대조 + 검증 게이트 전량 재실행으로 검증했다. 최초 게이트: 6패키지 타입체크 + `pnpm -r typecheck`(CTS 포함 전체 워크스페이스) + dtp-api 69/69 · dtp-pdf-gen 9/9(실렌더 포함) · dtp-dto 33/33 · dtp-storage 6/6 · dtp-db 8/8 · core 32/32 + §1.6 Tier 1 CTS 게이트(cts-api·cts-dto·cts-pdf-gen 타입체크 + cts-pdf-gen 9/9, `packages/cts/*`·`apps/cts/*` 수정 0건) + 수동 스모크(부트·`/ping`→`pong`·MCP GET 405·WS 게이트웨이 부착) — **전부 GREEN**. 검증 중 발견된 5건은 즉시 수정·재검증했다: ① MCP `skillSections` 누락 → `apps/dtp/api/src/modules/mcp/layout-skill.content.ts` 작성·`dtp-mcp.config.ts` 연결, ② font-policy PUT의 fontUid 소유권 미검증 → `assertFontOwnership` 선행 추가, ③ `AuthService` 3중 인스턴스 → 싱글턴 통합, ④ unlock 감사 `before`-스냅샷 부정확 → 실제 이전 잠금 상태 반환·기록, ⑤ font delete 순서(파일→DB) → DB→파일로 교정(document 삭제와 일관).
>
> 이하 항목들은 검증 결과 **의도적으로 수정하지 않고 유지**한 내역과, 계획 스키마 결정에서 비롯한 알려진 제약이다. **후속 WU(Phase D/E) 에이전트는 이 판정을 계승하며, 별도 사용자 승인 없이 재수정하거나 되돌리지 않는다.**

### 판단 유지 항목 (계획 텍스트와의 의도적 차이)

| # | 대상 | 차이 | 유지 사유 | 참조 |
| --- | --- | --- | --- | --- |
| 1 | `packages/dtp/storage/src/file-types.ts` — `dtp-asset-orig` 확장자 | 계획 원문 `[...ALLOWED_IMAGE_EXTENSIONS, '.pdf']` → 구현 `[...ALLOWED_IMAGE_EXTENSIONS, '.png']` | 원문의 `.pdf`는 `ALLOWED_IMAGE_EXTENSIONS`에 이미 포함된 **중복 항목(원문 오기)**. `.pdf`는 여전히 허용되며, `.png`는 도서 DTP 원본 업로드(스크린샷·표지 등)에 기능적으로 필수라 WU-C11 파이프라인에서 정정함. 원문으로 되돌리면 PNG 업로드가 거부됨 | WU-B09 원문(정정 주석 삽입됨), WU-C11, WU-D01 |
| 2 | 콘텐츠 list 엔드포인트의 비관리자 스코프 폴백 | `GET /editions`·`/documents`·`/articles`·`/output-jobs`를 스코프 파라미터(titleUid/editionUid) 없이 호출 시, 비관리자는 본인 RoleAssignment가 닿는 스코프만 조회(관리자는 전체) | 부록 B에 명시되지 않은 확장이나 **회사 격리를 유지하는 방향**이며 문서 브라우저 UI에 필요. 호스트(WU-D01)는 이 폴백 계약에 맞춰 소비한다 | WU-C09·C10·C12·C13, WU-D01 |
| 3 | `GET /output-jobs/:uid/download`의 미완료 상태 409 | COMPLETED가 아닌 상태의 다운로드 → `EDITION_STATUS_CONFLICT`(409) | 부록 A 에러코드 세트에 출력 상태 전용 코드가 없어 최선의 선택. 상태 전용 코드 신규 추가 시 부록 A·ENDPOINT.md 동시 갱신 필요(사용자 승인) | WU-C13, 부록 A |
| 4 | `GET /titles/:uid/font-policy`·`/color-override`의 정책 행 부재 응답 | 행이 없을 때 `uid: ""`, `createdAt`/`updatedAt`: EPOCH 합성 값(`policyMode: 'INHERIT_ALL'`, `items: []`) | Phase B DTO 계약(`FontPolicyResponse.uid: string` — null 불가)을 준수하는 방식. 정책 uid를 받는 엔드포인트가 없어(PUT은 titleUid 기준) 소비 부작용 없음 | WU-C08, WU-B12 |

### 알려진 제약 (계획 스키마 결정에서 비롯 — 구현 결함 아님)

- (해결됨, 2026-12-19) **동일 `loginId`의 회사 판별 불가**: 최초 WU-B02 스키마는 업체별 복합 유니크였지만 CTS 기준에 맞춰 전역 유니크로 변경했다. 후속 migration은 기존 업체 간 중복 `loginId`가 있으면 적용 전에 데이터를 정리해야 한다.

### 2026-12-19 독립 재검증 및 수정 기록

> Phase C 코드와 승인 계약을 다시 대조하고, 검증 전문 에이전트 리뷰 + 독립 소스 점검을 수행했다. 아래 결함을 확인해 구현·필수 회귀 테스트·본 계약을 함께 수정했다.

- JSON 요청 파서가 기본 parser의 본문 크기 제한을 우회하던 문제: `application/*+json` 지원과 25 MiB 제한(초과 시 413)을 추가했다.
- 문서 콘텐츠 저장의 파일 선덮어쓰기와 읽기-후-쓰기 경합: 고유 파일에 먼저 stage하고 `baseVersion`·잠금·회사 조건부 갱신과 배치 동기화를 한 트랜잭션으로 처리하도록 바꿨다. 잠금 취득·heartbeat·해제도 조건부 갱신으로 경합을 막는다.
- API GET·PUT과 PDF worker read가 파일 교체/정리와 경합하지 않도록 `@publix/dtp-db`의 동일 문서 콘텐츠 advisory lock을 함께 사용한다.
- 에셋 용량 한도 검사의 동시 업로드 초과 가능성: 실제 DB 반영 직전 업체 쿼터 advisory lock 안에서 다시 합계를 검증한다.
- 출력 작업의 worker 소유권 없는 heartbeat/종료 갱신과 저장 PDF 고아 파일: `RUNNING + workerId` 조건부 갱신, 소유권 상실 시 산출물 정리, document/edition/company 관계 검증을 추가했다.
- 회사별 동시 출력 상한이 서로 다른 작업의 병렬 claim으로 초과할 수 있던 문제: 회사별 advisory transaction lock으로 claim을 직렬화하고, 한도 1에서 서로 다른 QUEUED 작업 두 개를 동시에 claim하는 회귀 테스트를 추가했다.
- 출력 취소와 worker claim 경합: `QUEUED` 조건부 갱신 및 동시 취소 회귀 테스트를 추가했다.
- 출판물·문서·원고 목록에서 단순 RoleAssignment 행 존재만으로 DENY를 무시하던 경로와 출력 작업 단건 조회의 VIEW 가드 누락: 권한 평가기/행위 가드를 통한 범위 필터링을 추가했다. 출판물 스코프 `minRole`은 설계대로 역할 간 상속 없이 정확히 평가한다.
- 기본 JWT secret(`change-me`) 사용 위험, 로그인 동시 요청의 다중 세션 가능성, 비밀번호 변경 후 문서 잠금 잔존: 비테스트 secret 누락/짧음 시 시작을 거부하고, 로그인·refresh·비밀번호 변경을 같은 user lock으로 직렬화하며, 비밀번호 변경에서 토큰·잠금을 함께 해제하고 감사 기록한다.
- OAuth 설정 검증을 `createApp()`에서 프로세스 bootstrap으로 옮겨 앱 factory가 설정검증 부작용 없이 호출되게 했다. `.env.example`에는 복사해 쓸 수 있는 고정 인증 비밀값을 두지 않는다.
- 업체명·부서명·사용자명과 loginId의 길이를 CTS 128자로 일치시키고, loginId를 전역 유니크로 바꿨다. CTS와 달랐던 업체별 부서명 유니크 제약을 제거해 같은 업체에서도 이름이 같은 부서를 허용한다. DTO·DB migration·설계 문서·로그인 조회 경로를 함께 갱신했다.
- 업체 사용자 한도도 CTS 의미와 일치시켰다. `maxUsers = 0`은 무제한이며 신규 기본값도 0이다. migration은 기존 업체별 저장 한도 값을 유지하고 이후 생성되는 한도의 기본값만 바꾼다.
- `ENDPOINT.md`가 구현을 계약보다 우선한다고 선언하던 문구를 부록 B 승인 계약 우선으로 바로잡았다.

최종 게이트: `pnpm -r typecheck` GREEN, dtp-api 82/82, dtp-pdf-gen 10/10(실렌더), dtp-dto 33/33, dtp-storage 6/6, dtp-db 8/8, core 32/32, CTS 소비자 타입체크 전체 GREEN 및 CTS pdf-gen 9/9. 모든 DTP API DB 통합 테스트는 로컬 DTP DB에서 실행했다. 수동 부트 스모크도 재실행해 API 시작·`/ping`→`pong`·MCP GET→405·WS gateway 부착 및 PDF worker 시작/정상 종료를 확인했다. 수정 범위에 CTS 코드 및 `packages/layout-element` 변경은 없다.

Phase C 사후 CTS 제약 정렬(2026-12-19)에서 위 loginId 문제를 해결했다. WU-B02의 원문 schema block은 초기 계획 기록이며 현재 기준은 본 문서의 「2026-12-19 독립 재검증 및 수정 기록」과 `packages/dtp/db/prisma/schema.prisma`다.

### 2026-12-19 2차 CTS 정렬 (재대조 — 동일 기능 구현 이격 수정)

> Phase C 공유 관심사 모듈(auth·system·admin·lib·middleware·oauth·mcp·agent·log)을 CTS와 파일 단위로 재대조했다. 동일 기능인데 다르게 구현·제약된 이격 2건을 CTS 원형으로 정렬했다. 나머지는 도메인 모델 차이(CTS media/멀티롤 ↔ DTP 단일 `companyRole`) 또는 위 검증 기록에 이미 문서화된 의도적 보완(JWT 시크릿 강화·`AuthService` 싱글턴 통합 등)이어서 유지했다.

- **`AuthService.refresh()`의 소모된 토큰 처리 (2026-12-20 보안 강화로 대체)**: 당시에는 CTS grace fallback을 복원했으나, 2026-12-20 후속 보완에서 회전 토큰 탈취 연쇄 차단을 위해 소모된 refresh token 재사용 시 즉시 `401 SESSION_REVOKED`로 엄격 거부하도록 변경했다(현재 기준은 본 문서 하단 2026-12-20 기록 참조).
- **`acquireCompanyQuotaLock` advisory lock 키**: CTS는 `('x' || substr(md5(companyUid), 1, 16))::bit(64)::bigint`(64비트), DTP는 `hashtext(...)`(32비트)로 달랐다. 동일 함수명·동일 목적이므로 CTS 64비트 md5 관용구로 일치시켰다(로컬 PostgreSQL에서 동작 확인).
- **stale generated client 교정**: 스키마는 loginId 전역 유니크 등으로 갱신돼 있었으나 `src/generated/`가 구버전이라 `tsc`가 깨져 있었다. `prisma generate` 재실행으로 정렬(생성 결과는 gitignore됨).

검증: `pnpm --filter @publix/dtp-api exec tsc --noEmit` GREEN, dtp-api 전체 테스트 83/83 GREEN(로컬 DTP DB). CTS 코드 및 `packages/layout-element` 변경 없음.

---

# Phase D — 편집기 호스트 & BOOK 확장 실행

> **Phase D 공통 선순:** Phase C 전체. **공통 게이트:**
> - **`packages/layout-element` 수정은 사용자 사전 승인 필수**(루트 AGENTS.md). WU-D02 착수 전 승인을 받는다.
> - **dist 게이트:** 엔진(WU-D02)·`extractPostData`(WU-D03) 수정 후에는 반드시 `pnpm --filter layout-element build`로 `dist/`를 갱신한 뒤 `layout-editor`·`pdf-renderer`·`dtp-api`·`dtp-pdf-gen`의 타입체크·테스트를 실행한다.
> - **CTS 무회귀 게이트(§1.6 Tier 2 — 필수):** CTS는 북을 사용하지 않는다. Phase D의 모든 공유 패키지 변경 WU(D02·D03·D04·D05)는 §1.6의 Tier 2 게이트(비-북 byte-identical + `layout-element`/`layout-editor`/`pdf-renderer` 전체 테스트 + `@publix/cts-pdf-gen` 9/9 + `@publix/cts-api`·`@publix/cts-layout` 타입체크)를 완료 기준에 포함한다. **CTS가 깨지는 변경은 완성이 아니다.**
> - Phase D에서 실행하는 BOOK WU의 상세 명세는 [2026121601_BOOK_EXTENSION_DESIGN_AND_IMPLEMENTATION_PLAN.md](./2026121601_BOOK_EXTENSION_DESIGN_AND_IMPLEMENTATION_PLAN.md) 원문이 단일 소스다. 본 문서는 아래 「조정 명세」가 지정한 차이만 적용하고, **나머지는 원문 지시를 그대로** 수행한다.

## BOOK_EXTENSION WU 조정 명세 (§12)

Phase B/C가 BOOK 원본 WU 일부를 선구축했다. 아래 표의 조정만 적용한다(원문과 본 문서가 충돌하면 본 표가 우선 — 근거: 설계 §11.2의 Phase B 범위 "§6~§8 전체").

| BOOK WU | 원 문서 지시 | 본 계획 조정 | 실행 WU |
| --- | --- | --- | --- |
| WU-19 | `packages/dtp/db`에 `Document`/`Book`/`BookDocument`/`OutputJob` [MODIFY] + storage 4종 등록 + `db-schema.md` 동기화 + `book-storage.test.ts` | **선구축 완료**(WU-B05·B06·B07·B09). 실행 시 원문 검증 명령으로 사전충족 확인만(신규 [MODIFY] 금지) | WU-D08 |
| WU-10b | `extractPostData` bookContext 확장 | 변경 없음 그대로 실행 | WU-D03 |
| WU-11 | `generateBookPdf`(+`book-pdf-offsets`)·`LocalFileBookDataSourceAdapter` [CREATE], `apps/dtp/pdf-gen`의 `db-book-data-source.adapter.ts` [CREATE], `output-job-worker.ts` [CREATE] | **`output-job-worker.ts`는 [CREATE]→[MODIFY]로 조정** — WU-C16이 DOCUMENT 파이프라인으로 선구축. claim SQL의 `target_type` 필터 제거(BOOK+DOCUMENT) + BOOK 렌더 경로 + 문서 단위 progress만 추가. 나머지 [CREATE] 그대로 | WU-D04 |
| WU-16 | `book-preflight.ts` [CREATE] | 그대로 실행하되, **책등 폭·중철 4배수 검사는 `@publix/dto`의 `calcSpineWidthMm`·`isSaddleStitchPageCountCompliant`(WU-B15)를 import** — 공식 재구현 금지 | WU-D05 |
| WU-20 | `packages/dtp/dto/src/book/` [CREATE] | 변경 없음(Phase B/C는 book 도메일 파일을 만들지 않았음 — 충돌 0건) | WU-D06 |
| WU-21 | `modules/book` 4파일 [CREATE] + `app.ts` 마운트 | 그대로 실행 + **Phase C 인프라 필수 재사용**: `requireCompanyScope`·`assertEditionAction`(WU-C07)·`logService`·`ErrorCode`(WU-C02) — 모듈 내 자체 권한/감사 구현 금지. `POST /books/:uid/export-pdf`의 202 패턴·상태 행위 매핑은 WU-C10 7번과 동일 계약 | WU-D06 |
| WU-01~09·WU-12~15·WU-17·WU-18·WU-22 | — | 변경 없음. 단 **`book` 피처는 `DTP_PROFILE` 전용** — `NEWSPAPER_PROFILE`(CTS)에서 활성·노출 0건(§1.6 북 피처 게이트 원칙), 북 UI·프리플라이트 등록은 `features.book` 게이트 뒤에만 | WU-D02·D05·D08·D07 |

---

## WU-D01: `@publix/dtp-layout` 편집기 호스트 스캐폴딩

- **목표:** `DTP_PROFILE` 편집기 호스트 앱(로그인·출판물/발행본 브라우저·문서 편집·리소스 로딩·WS 세션)이 뜬다.
- **선순 조건:** Phase C.
- **원천 패턴(전부 먼저 읽는다):** `apps/cts/layout/{ARCHITECTURE.md, AGENTS.md, package.json, tsconfig.json, vite.config.ts, index.html, src/main.tsx, src/index.css, src/routes/__root.tsx, src/stores/auth-store*, src/lib/layout-loader.ts, src/lib/image-cache.ts}` + `packages/layout-editor/docs/{ARCHITECTURE, HOST_INTEGRATION, FEATURES}.md` + `packages/layout-editor/src/components/features/features.ts`(`DTP_PROFILE`·`resolveFeatures`).
- **대상 파일:**
  - `[CREATE]` `apps/dtp/layout/{package.json, tsconfig.json, vite.config.ts, index.html, .env.example, AGENTS.md}` — CTS layout 원형에서 교체: `"name": "@publix/dtp-layout"`, deps에서 `@publix/cts-*` 제거·`@publix/dtp-dto` 추가, `@publix/layout-editor`·`@publix/ui`·`@publix/core`·`@publix/dto` 유지(TanStack Router/Vite 플러그인 구성은 CTS 원형 그대로). `.env.example`: `VITE_API_ORIGIN`(DTP API `http://localhost:3100`).
  - `[CREATE]` `apps/dtp/layout/src/index.css` — RULES.md#ui 의무 2줄 + layout-editor `@source`:

    ```css
    @import "../../../../packages/ui/src/theme.css";
    @source "../../../../packages/ui/src";
    @source "../../../../packages/layout-editor/src";
    ```

    > **경로 단계 주의(2026-12-20 정정):** `apps/dtp/layout/src/` 기준 리포 루트는 **4단계** 위(`../../../../`)다. 3단계(`../../../`)는 `apps/packages/...`로 잘못 해석되어 theme.css가 500으로 실패하고 앱이 마운트되지 않는다(검증 기록 §「Phase D 후속 보완」 #1). CTS 원형(`apps/cts/layout`)의 `index.css`도 4단계다.

  - `[CREATE]` `src/main.tsx`·`src/routes/__root.tsx`(AppShell 최소)·`src/routes/login.tsx`·`src/routes/index.tsx`(출판물 목록)·`src/routes/editions.$titleUid.tsx`(발행본 목록)·`src/routes/editor.$documentUid.tsx`(편집)
  - `[CREATE]` `src/stores/auth-store.ts`(CTS 원형 — 로그인 상태·`/auth/me` 부트스트랩)
  - `[CREATE]` `src/lib/bigint-fetch.ts` — RULES.md#bigint-json의 클라이언트 래퍼(`bigintFetch`, `bigintJson` — WU-C01 인프라와 동일 와이어 형식)
  - `[CREATE]` `src/lib/layout-loader.ts` — `EditorResourceRegistry` 등록: `GET /resources?titleUid=`의 fonts/colors → 엔진 `FontLoader`·`ColorRegistry` + `UnitProvider` 단위 (WU-C06 계약)
  - `[CREATE]` `src/lib/asset-image-loader.ts` — `imageUrl` 규약 `dtp-asset/{assetUid}/{versionNo}` → `GET /assets/:assetUid/versions/:versionNo/proxy` blob 캐시(CTS `image-cache.ts` 원형 — invalidate/reload 포함)
  - `[CREATE]` `src/routes/editor.$documentUid.tsx`의 편집기 조립 — `LayoutEditor` + `resolveFeatures(DTP_PROFILE)` + 문서 로드(`GET /documents/:uid/content`)·저장(`PUT`, `baseVersion` 낙관 검증 + 409 `VERSION_CONFLICT` 재로드 안내)·**잠금 루틴**: 진입 시 `POST /documents/:uid/lock`, `POST .../lock/heartbeat` **5분 주기**, 언로드 시 `DELETE .../lock`, 409 `DOCUMENT_LOCKED` 수신 시 읽기전용 배너(수정 WU-C10 계약)
- **구현 명세:**
  1. 모든 UI 프리미티브는 `@publix/ui` import(로컬 `components/ui/` 금지). `SelectValue` 라벨 규칙(RULES.md#select) 준수.
  2. 모든 환경변수는 `import.meta.env`(Node 코드 0건). API 호출은 `@publix/core`의 `fetchApi` 원형 + BigInt 포함 응답(output-jobs)은 `bigintFetch`.
  3. 북(Book) UI는 본 WU 범위 아님(WU-12~16·WU-22가 담당) — 호스트는 문서 편집만.
  4. 감사 로그·`AGENTS.md`(CTS layout 원형 편집: 파일 참조 경로 교체) 작성.
- **필수 테스트:** `src/App.test.tsx` 스모크(CTS layout `App.test.tsx` 원형 — 라우트 렌더). 잠금 루틴은 `src/lib/document-lock.test.ts`(가짜 fetch 주입: heartbeat 5분 타이머는 **fake 타이머**로, 실제 sleep 금지).
- **검증 명령:** `pnpm --filter @publix/dtp-layout exec tsc --noEmit && pnpm --filter @publix/dtp-layout exec vitest run && pnpm --filter @publix/dtp-layout exec pnpm dev`(수동: 로그인→출판물→발행본→문서 편집 화면 진입 — WU 보고에 기록)
- **완료 기준:**
  - [x] 타입체크·테스트 GREEN
  - [x] `DTP_PROFILE`로 편집기가 열리고(피처 전 활성) 저장·잠금 연동이 WU-C10 계약과 일치
  - [x] `index.css`에 theme import + @source 2줄 존재

---

## WU-D02: BOOK WU-01~09 실행 (엔진 — 승인 필수)

- **목표:** 북 엔진 확장(타입·번호 매기기·스타일 동기화·TOC/상호참조/색인·회귀)이 완료된다.
- **선순 조건:** **사용자 승인**(`packages/layout-element` 수정). BOOK 원문 WU-01~09 명세.
- **구현 명세:**
  1. BOOK_EXTENSION 원문의 WU-01~09을 **순서대로** 실행한다(각 WU의 대상 파일·명세·테스트·검증 명령은 원문 그대로 — 본 문서가 재서술하지 않는다).
  2. 각 WU 완료 후: `pnpm --filter layout-element exec vitest run`(해당 WU 테스트) → WU-09 완료 시 **`pnpm --filter layout-element build`(dist 게이트)** → `layout-editor`·`pdf-renderer`·`dtp-api`·`dtp-pdf-gen` 타입체크.
  3. **비-북 문서 byte-identical 원칙**(원문 §2.2) 위반 징후(직렬화 변경 등) 발견 시 즉시 중단·보고.
- **완료 기준:** [x] 원문 WU-09의 완료 기준(전체 회귀 + dist 빌드) GREEN [x] dist 게이트 후 하위 패키지 타입체크 GREEN [x] §1.6 Tier 2 CTS 무회귀 게이트 전부 GREEN(비-북 문서 byte-identical 위반 0건, `@publix/cts-pdf-gen` 9/9 포함)

---

## WU-D03: BOOK WU-10b 실행 — `extractPostData` bookContext

- **목표:** PDF 추출이 북 컨텍스트(페이지 번호·챕터·명명 목록 시드)를 지원한다.
- **선순 조건:** WU-D02(엔진 dist 갱신).
- **구현 명세:** BOOK 원문 WU-10b 그대로(`[MODIFY] extract-post-data.ts`, `[CREATE] extract-post-data.book.test.ts`, 검증 명령 원문). **완료 후 `pnpm --filter @publix/pdf-renderer exec tsc --noEmit`은 dist 게이트 이후임을 유의.**
- **완료 기준:** [x] 원문 완료 기준(기존 추출 테스트 100% 무회귀 + bookContext 테스트 GREEN) [x] §1.6 Tier 2 게이트 GREEN — 특히 `extract-post-data`·`toc-pdf`·`long-doc-byte-identity` 기존 테스트와 `@publix/cts-pdf-gen` 9/9(CTS는 북 미사용 — bookContext 미전달 경로 불변 증명)

---

## WU-D04: BOOK WU-11 실행 — `generateBookPdf` + 데몬 BOOK 확장 (조정본)

- **목표:** 저장소 중립 북 통합 PDF가 `@publix/pdf-renderer`에 구현되고, DTP 데몬이 BOOK 작업을 처리한다.
- **선순 조건:** WU-D03, WU-C16.
- **대상 파일(조정 반영):**
  - `[CREATE]` `packages/pdf-renderer/src/book-pdf/{book-pdf-offsets.ts, generate-book-pdf.ts, generate-book-pdf.test.ts, index.ts}` — 원문 명세 그대로
  - `[CREATE]` `packages/pdf-renderer/src/adapters/local-file-book-data-source.adapter.ts` — 원문 그대로
  - `[CREATE]` `apps/dtp/pdf-gen/src/adapters/db-book-data-source.adapter.ts` — 원문 그대로(`@publix/dtp-db` + `@publix/dtp-storage` 기반 `BookDataSourceAdapter`)
  - `[MODIFY]` `apps/dtp/pdf-gen/src/daemon/output-job-worker.ts` — **조정 사항(원문 [CREATE]와의 차이 전부)**:
    1. 클레임 SQL에서 `AND o.target_type = 'DOCUMENT'` 제거(BOOK·DOCUMENT 전부) — `RETURNING`에 `target_type` 추가.
    2. 실행 분기: `target_type === 'DOCUMENT'` → 기존 파이프라인; `target_type === 'BOOK'` → `generateBookPdf({ dataSource: dbBookDataSource(job.bookUid, edition), resourceProvider: dtpProvider(companyUid, titleUid), printMarks, outputMode, onProgress })` — **`onProgress`에서 문서 1건 완료마다 `progress` 갱신**(설계 §6.2-5 ④: `진행 = floor(완료문서/전체문서 × 100)`)+ `heartbeatAt` 갱신.
    3. 완료 처리는 WU-C16 계약 동일(`pdfStorageUid`·`totalPdfPages`·`bytes` — `generateBookPdf` 반환값).
  - `[MODIFY]` `apps/dtp/pdf-gen/src/daemon/output-job-worker.test.ts` — BOOK 케이스 추가
- **구현 명세:** 원문 WU-11의 `generateBookPdf` 4단계 명세·필수 테스트(3문서 북 PDF의 페이지 수·`/Link /GoTo`·`/Outlines` 단언, 저장소 중립 교차 테스트)를 그대로 적용한다. `DtpPdfResourceProvider`는 WU-C15 구현을 재사용(`resolveEffectiveResources` 단일 해석 원칙).
- **필수 테스트:** 원문 2종 + `output-job-worker.test.ts`의 BOOK 케이스(QUEUED BOOK 작업 → COMPLETED·progress 100·저장 파일 존재).
- **검증 명령(원문):**

  ```bash
  pnpm --filter @publix/pdf-renderer exec tsc --noEmit
  pnpm --filter @publix/pdf-renderer exec vitest run src/book-pdf/generate-book-pdf.test.ts
  pnpm --filter @publix/dtp-pdf-gen exec tsc --noEmit
  pnpm --filter @publix/dtp-pdf-gen exec vitest run src/daemon/output-job-worker.test.ts
  ```

- **완료 기준:** [x] 원문 완료 기준(PDF 바이트 단언) + 데몬 BOOK 전이 GREEN [x] §1.6 Tier 2 게이트 GREEN — `book-pdf`/어댑터는 신규 모듈이므로 CTS 경로 무변경(`@publix/cts-pdf-gen` 9/9) 확인

---

## WU-D05: BOOK WU-12~18 실행 — 편집기 북 UI·프리플라이트

- **목표:** 북 패널·번호/동기화 다이얼로그·장문 다이얼로그 북 범위 활성화·북 프리플라이트·중립 DTO가 완성된다.
- **선순 조건:** WU-D02(dist), WU-D01(호스트).
- **구현 명세:** BOOK 원문 WU-12~17 순차 실행(조정: WU-16은 `@publix/dto`의 spine 함수 재사용 — 조정 명세 표). WU-18(전체 통합)은 **WU-D08로 이연**하여 Phase D 마무리에 한 번에 수행한다. **§1.6 북 피처 게이트 원칙(CTS는 북 미사용):** WU-12가 추가하는 `book` 피처는 `DTP_PROFILE`에만 — `NEWSPAPER_PROFILE` 활성·노출 0건, 북 패널·다이얼로그·프리플라이트의 모든 등록은 `features.book` 게이트 뒤에서만. 각 WU 완료 시 §1.6 Tier 2 게이트 실행.
- **완료 기준:** [x] WU-12~17 각 원문 완료 기준 GREEN [x] `layout-editor` 내 API 직접 호출 0건 유지(`BookHostAdapter` 주입만) [x] `NEWSPAPER_PROFILE`(CTS)에서 북 기능 노출 0건 + §1.6 Tier 2 게이트 GREEN

---

## WU-D06: BOOK WU-20~21 실행 — book DTO + book API 모듈

- **목표:** 북 저장소의 DB 측 API(CRUD·2단계 재정렬·배치 원자 저장·BOOK 출력 큐 등록)가 완성된다.
- **선순 조건:** WU-D04, WU-B13, WU-C07·C10(인프라).
- **구현 명세:**
  1. **WU-20** — 원문 그대로: `packages/dtp/dto/src/book/{book.enum.ts, book.schema.ts, book.response.ts, index.ts}` + 배럴 등록 + `book.schema.test.ts`.
  2. **WU-21** — 원문 6개 필수 테스트(격리/DENY·재정렬 2단계·버전·잠금 TTL·배치 롤백·스타일 소스 자동 치유·`202` 비동기)를 **전부** 구현한다. 조정 사항(조정 명세 표):
     - 모듈 구조는 Phase C Flat Module 관례(`book.{route,controller,service,types?}.ts`)·`app.ts` 마운트(`requireCompanyScope` 포함).
     - 권한: `assertEditionAction`(WU-C07) 재사용 — `VIEW`/`EDIT`(문서·북 편집)·`EXPORT_RERUN|EXPORT_FINAL|EXPORT_PROOF`(export-pdf) 매핑.
     - **2단계 음수 오프셋 재정렬(설계 §7.5 원문):** `PATCH /books/:uid/documents/reorder`는 단일 트랜잭션에서 Phase 1 `sortOrder = -(idx+1)` 일괄 갱신 → Phase 2 `0..N-1` 갱신.
     - **스타일 소스 문서 삭제 자동 치유:** 원문 명세(삭제 시 남은 첫 문서로 `styleSourceDocUid` 재지정).
     - `PUBLISHED` 발행본의 북 쓰기 → WU-C07 게이트가 409 `EDITION_IMMUTABLE`로 차단(원문 테스트 1과 동일 결과).
     - `POST /books/:uid/export-pdf` → `OutputJob(targetType=BOOK, status=QUEUED)` 생성 + `202 { jobUid, status }` — 상태 행위 매핑은 WU-C10 7번과 동일(BOOK은 `EXPORT_FINAL/EXPORT_RERUN`만 — 교정 출력은 문서 단위).
- **검증 명령(원문):** `pnpm --filter @publix/dtp-api exec tsc --noEmit && pnpm --filter @publix/dtp-api exec vitest run src/modules/book/`
- **완료 기준:** [x] 원문 6테스트 GREEN [x] 모듈 내 자체 권한/감사 재구현 0건

---

## WU-D07: BOOK WU-22 실행 — 저장소 중립 호스트 어댑터 2종

- **목표:** `ApiBookAdapter`(DTP REST)와 `LocalFileBookAdapter`(`.pubxbook`)가 완성되어 `LayoutEditor`가 저장소와 무관하게 동작한다.
- **선순 조건:** WU-D05(WU-12~15), WU-D06.
- **구현 명세:** BOOK 원문 WU-22 그대로: `apps/dtp/layout/src/lib/book/{api-book-adapter.ts, local-file-book-adapter.ts, index.ts}` + 원문 필수 테스트(경로 탈출 방지, round-trip, `202` 폴링·409 전파). `ApiBookAdapter`의 문서 로드/저장/잠금 heartbeat는 WU-C10 엔드포인트에 정확히 매핑한다.
- **완료 기준:** [x] 원문 완료 기준(DB vs 로컬 어댑터 동일 `BookHostAdapter` 계약 테스트 GREEN)

---

## WU-D08: BOOK WU-19 사전충족 확인 + WU-18 전체 통합 검증

- **목표:** Phase B가 선반영한 WU-19를 검증으로 종결하고, BOOK WU-18(전체 모노레포 통합·End-to-End Parity)을 수행한다.
- **선순 조건:** WU-D02~D07.
- **구현 명세:**
  1. **WU-19 사전충족 검증(신규 구현 금지):**
     - `packages/dtp/db/prisma/schema.prisma`에 `Document`·`Book`·`BookDocument`·`OutputJob` 존재 + `packages/dtp/storage`에 4종 파일타입 존재 + `db-schema.md` 동기화 상태 확인.
     - 원문 검증 명령 실행:

       ```bash
       pnpm --filter @publix/dtp-db exec prisma validate
       pnpm --filter @publix/dtp-storage exec tsc --noEmit
       pnpm --filter @publix/dtp-storage exec vitest run src/storage.test.ts
       ```

     - 결과를 "WU-19 사전충족(WU-B05/B06/B07/B09)"으로 보고.
  2. **WU-18** — BOOK 원문의 전체 모노레포 통합 검증·End-to-End Parity 체크를 그대로 수행(원문의 완료 기준이 본 Phase D의 게이트).
  3. **CTS 무회귀 종결 게이트(§1.6 — Phase D의 북 기능이 CTS에 영향 0건임을 증명):**

     ```bash
     pnpm --filter @publix/cts-pdf-gen exec vitest run     # 9/9
     pnpm --filter @publix/cts-api exec tsc --noEmit
     pnpm --filter @publix/cts-layout exec tsc --noEmit
     pnpm test:e2e                                         # CTS MCP e2e 전량(기준선 49/49)
     ```

     하나라도 RED이면 Phase D는 완료될 수 없다 — 원인 WU로 회귀해 §1.6 옵셔널/게이트 방식으로 재수정한다.
- **완료 기준:** [x] WU-19 검증 3명령 GREEN [x] WU-18 원문 완료 기준 충족 [x] CTS 무회귀 종결 게이트 4항목 전부 GREEN

---

## Phase D 구현 검증 기록 (2026-12-19)

> Phase D(WU-D01~D08) 구현 완료 후 전 WU 계약 대조 + 검증 게이트 전량 재실행. **WU-19 사전충족 확인**(WU-B05/B06/B07/B09): `packages/dtp/db/prisma/schema.prisma`에 `Document`·`Book`·`BookDocument`·`OutputJob` 존재 + `db-schema.md` 30모델 동기화 상태, `packages/dtp/storage` 파일타입 5종 존재. 검증 3명령 GREEN — `pnpm --filter @publix/dtp-db exec prisma validate`(schema valid) · `pnpm --filter @publix/dtp-storage exec tsc --noEmit` · `pnpm --filter @publix/dtp-storage exec vitest run src/storage.test.ts`(6/6).
>
> **WU-18 통합 게이트 전부 GREEN:** `layout-element` `verify:engine-dom-free` + tsc, `@publix/dto`/`@publix/layout-editor`/`@publix/pdf-renderer` tsc, `@publix/cts-pdf-gen`/`@publix/cts-layout`/`@publix/cts-api` tsc, `@publix/dtp-pdf-gen`/`@publix/dtp-layout`/`@publix/dtp-dto`/`@publix/dtp-api`/`@publix/dtp-storage` tsc, `@publix/cts-dto` tsc, `@publix/dtp-db` prisma validate. `pnpm -r test`(로컬 DTP DB) **전 워크스페이스 GREEN** — layout-element 1214, layout-editor 862, pdf-renderer 99, dtp-api 91, dtp-dto 45, dtp-pdf-gen 11, dtp-layout 8, cts-layout 109, cts-api 119, cts-pdf-gen 9 포함. 3문서 북 통합 PDF 자동 파리티(`generate-book-pdf.test.ts`: 서문 로마자+1장+2장 odd/blank → 9페이지·GoTo 링크 4·아웃라인 3, 메모리 어댑터 ↔ `.pubxbook` 100% 일치) 및 `extract-post-data.book.test.ts` GREEN. 북 색인·`continueAcrossBook` 목록은 엔진 단위 테스트(`index-book.test.ts`·`book-document-context.test.ts`)로 검증했으며, 두 항목+Title 폰트/색상 오버라이드를 한 픽스처에 합친 수동 `drawList`↔PDF 교차 비교는 별도 수행하지 않음(알려진 검증 범위).
>
> **§1.6 CTS 무회귀 종결 게이트:** `@publix/cts-pdf-gen` vitest **9/9**, `@publix/cts-api`·`@publix/cts-layout` tsc GREEN, `pnpm test:e2e` **49/49 GREEN**(로컬 CTS API+layout dev 서버 기동; 빠른 로컬 실행에서 기본 agent rate limit 60/min을 초과해 테스트 서버 기동 시 `AGENT_RATE_LIMIT_BURST`/`AGENT_RATE_LIMIT_PER_MIN=600` 환경 오버라이드 — 코드 변경 없음). 비-북 경로 byte-identity는 기존 `extract-post-data`·`toc-pdf`·`long-doc-byte-identity` 테스트 및 CTS 49/49로 확인.
>
> **검증 중 조정·추가 사항(계획 대비, 은닉 조정 금지):**
> - `apps/cts/layout/src/components/panels/panel-registrations.test.ts` — `BUILTIN_PANELS`에 `book`이 추가됨(BOOK 원문 WU-12 계약)에 따라 raw 목록 기대값에 `'book'` 1건 반영. CTS UI 노출은 `NEWSPAPER_PROFILE`의 `features.book === false` + 사이드바 필터로 0건(동작·렌더 무변경).
> - `apps/dtp/layout`의 폰트 로더(`layout-loader.ts`)가 `GET /resources/fonts/:uid/file`을 소비하므로 `apps/dtp/api/src/modules/resource/{resource.service.ts,resource.controller.ts,resource.route.ts}`에 해당 인증·회사 스코프 스트림 엔드포인트를 추가하고 `resource.service.test.ts`(2 tests)를 작성.
> - `apps/dtp/layout/src/lib/book/api-book-adapter.ts` — `BookHostAdapter` 계약의 `heartbeatDocumentLock`·`exportBookPdf`(202 `{ jobUid }` 반환) 구현·테스트 포함.
> - 테스트가 `@publix/dtp-layout` 워크스페이스 링커 등록을 요구해 `pnpm-lock.yaml`에 importer 항목이 추가됨(신규 외부 의존성 없음 — 기존 워크스페이스 패키지·이미 쓰던 버전).
> - `layout-editor` 기존 테스트 2파일은 신규 `book` 피처 플래그(`book: false`)와 `chapterNumber` 마스터 변수(`'[장번호]'`) 추가를 기대값에 반영(`features-context.test.tsx`, `master-edit-ops.test.ts`).
> - 미커밋 테스트 산출물 `apps/dtp/api/storage-dtp/`·`apps/dtp/pdf-gen/storage-dtp/`가 워크스페이스에 남아 있음(테스트 실행 산출물, 삭제는 사용자 승인 필요).

---

## Phase D 후속 보완 기록 (2026-12-20 — 검증자 후속 수정)

> 독립 검증(위임 없음)에서 발견된 결함을 근본 해소하고 그 내역을 기록한다. 각 항목은 원 검증 보고서의 번호를 유지한다.

### #1 [차단→해결] DTP 편집기 호스트 앱 부트스트랩 실패
- **원인:** `apps/dtp/layout/src/index.css`가 계획 원문 스니펫을 그대로 복사해 theme import를 3단계 경로(`../../../`)로 작성 → `apps/packages/...`로 해석되어 `/src/index.css` 500 → 앱 미마운트. 계획서 스니펫 자체도 오기.
- **수정:** `index.css`를 4단계 경로(`../../../../`)로 교정 + `@source "../../../../packages/layout-editor/src"` 추가(layout-editor AGENTS.md 필수) + `body { margin:0 }`·`#root{min-height:100vh}` base 추가. 본 WU-D01 명세 스니펫도 4단계로 정정.
- **검증:** dev 서버에서 `/src/index.css` 200, 오류 오버레이 0건, `#root` 렌더 확인(출판물 목록 화면 출력). Playwright로 실측.

### #2 [중요→해결] 책등 폭 자동 표시 + 중철 4배수 프리플라이트
- **수정:**
  - `packages/layout-editor/src/contexts/book-context.tsx` — `BookPrintSpec` 타입 추가 + `BookHostAdapter.printSpec?`(옵셔널) 추가. `@publix/dto`의 `BindingTypeValue` 재사용.
  - `packages/layout-editor/src/lib/preflight/book-preflight.ts` — `@publix/dto`의 `calcSpineWidthMm`·`isSaddleStitchPageCountCompliant` import(공식 재구현 금지 준수). `runBookPreflight`에 `printSpec?` 4번째 파라미터 추가 → `book-spine-width`(info)·`book-saddle-stitch-count`(warning) 규칙 방출.
  - `packages/layout-editor/src/components/pane/book-pane.tsx` — 북 패널에 "권장 책등 폭 X.XXmm" 표시 + 프리플라이트에 `printSpec` 전달.
  - `apps/dtp/layout/src/lib/book/api-book-adapter.ts` — `GET /editions/:editionUid`로 발행본 인쇄 사양을 조회해 `printSpec` 주입.
  - `book-preflight.test.ts` — spine(0.15mm 계산)·중철(4배수 양/음성)·printSpec 미지정 시 미실행 3케이스 추가.
- **검증:** layout-editor tsc + vitest 872 GREEN, dtp-layout tsc GREEN.

### #3 [중요→해결] 화면↔인쇄 통합 패리티(명명 목록 연속성)
- **수정:** `packages/pdf-renderer/src/document-pdf/extract-post-data.book-list.test.ts` 신규 — `continueAcrossBook` 명명 목록의 최종 카운터가 `extractPostData`의 `finalNamedListStates`→다음 문서 `initialNamedListSeeds`로 승계되어 인쇄 텍스트가 "그림3."으로 이어짐(리셋 없음)을 단언.
- **관찰:** 인쇄 chars에서 목록 마커 내 공백은 글리프가 아닌 위치 advance로만 반영되므로 화면 `listMarker.text`("그림 3.")와 인쇄 chars("그림3.")는 의미론적으로 동일하다(paragraph-print.ts의 `ch !== ' '` 스킵이 근거).
- **잔여(공개):** PDF에서 텍스트를 역추출하는 추출기가 없어(신규 의존성 필요) 실제 PDF 바이트의 텍스트 vs 화면 drawList byte 대조는 미수행. 단일 소스 엔진이 동일 `bookContext`를 화면·인쇄에 주입함을 변수(WU-03)·인쇄 파이프라인(WU-10b)·목록 연속성(신규)·구조(generate-book-pdf) 4계층으로 증명.

### #4 [사소→해결] pdf-gen 환경 구성
- **수정:** `apps/dtp/pdf-gen/.env`의 `PAPER_GEN_TEMP_DIR`(코드 어디서도 안 읽는 죽은 키) → `PUBLIX_TEMP_DIR`(core `temp-dir.ts`가 읽는 정확 키)로 교정. `DTP_DATABASE_URL`은 이미 존재 확인(테스트가 외부 export 없이 GREEN).
- **후속(Phase D 범위 외):** `apps/cts/api/.env`·`apps/dtp/api/.env`에도 동일한 죽은 `PAPER_GEN_TEMP_DIR` 키가 잔존(선존 이슈, CTS 영향 범위라 여기서는 수정 안 함).

### #5 [사소] 미커밋 상태
- 커밋은 AGENTS.md상 명시 승인 필요. 본 후속 수정을 포함한 전체 변경이 여전히 미커밋이며, 사용자가 커밋을 승인하면 그때 커밋한다. (변경 없음)

### #6 [사소→해결] 마이그레이션 1건 미적용
- **원인 규명:** DB가 Phase C에서 `db push`로 이미 정렬됨(128자·글로벌 `dtp_user_login_id_key`·`max_users` 기본 0 전부 반영) → 사후 작성된 `20261219000000_align_tenant_identity_constraints` 마이그레이션이 중복이었고, `migrate deploy` 시 이미 사라진 인덱스(`dtp_dept_company_uid_name_key`)를 DROP하려다 P3018 실패.
- **수정:** 마이그레이션의 효과가 DB에 100% 존재함을 확인 후 `prisma migrate resolve --applied`로 기록 정리. `migrate status` → "Database schema is up to date"(drift 없음). 마이그레이션 파일은 신규 DB 시퀀스(init→add_font→align)용으로 유지.

### #7 [경미→해결] 죽은 코드
- **수정:** `generate-book-pdf.ts`의 `buildCrossRefEntries` 미사용 파라미터 `bookDocumentCount` 제거.

### #8 [경미→해결] 메타 패스 메모리 특성
- **수정:** `generate-book-pdf.ts` 메타 패스에 근거 주석 추가 — 전 문서 `DocumentData` 상주는 북 간 상호참조 해석(설계 §3.5)의 전제이며, 무거운 `DocumentEngine`은 `extractPostData` 내부에서 1건씩 생성·해제되어 "동시 생존 DocumentEngine = 1개" 불변식은 유지됨. 진짜 지연 로딩 리팩터링은 `BookDataSourceAdapter` 계약 변경(메타 전용 로더 추가)이 필요해 범위 외로 남김.

### #9 [경미→해결] spreads 모드 빈 페이지 슬롯·병합 — InDesign 대조 근본 수정
- **조사 결과(2026-12-20):** InDesign은 자동 빈 페이지를 **이전 문서의 끝**에 추가하며(Adobe Helpx·CreativePro·CS2 How-Tos), 빈 페이지는 독립 스프레드 행이 아니라 인접 스프레드의 빈 슬롯으로 병합된다. 슬롯은 빈 페이지의 전역 번호 패리티로 결정된다: `continue-on-next-odd` → 짝수(verso/좌) 빈 페이지를 **다음 문서 첫 스프레드 왼쪽 슬롯**에 병합, `continue-on-next-even` → 홀수(recto/우) 빈 페이지를 **이 문서 마지막 스프레드 오른쪽 슬롯**에 병합. (이전 추측은 반대였음 — 정정.)
- **수정:**
  - `generate-book-pdf.ts` — spreads 모드에서 빈 페이지를 별도 레코드로 yield하지 않고 1-레코드 lookbehind로 인접 스프레드 `pages`에 병합(좌 슬롯 `unshift`/우 슬롯 `push` + `widthMm` 보정). pages 모드는 종전대로 독립 빈 면 유지.
  - `book-pdf-offsets.ts` — spreads 모드 `emittedCount`에서 빈 페이지 +1 제거(행 수 그대로). pages 모드만 +1.
  - `generate-book-pdf.test.ts` — spreads `next-odd`(4행)·`next-even`(6행) 병합 단언 2건 추가.
- **검증:** pdf-renderer tsc + vitest **103**(+2) GREEN.

### #10 [경미] JSDoc 편차
- 루트 RULES.md에는 JSDoc 의무가 없고 CTS 원천(서비스·컨트롤러)도 JSDoc 0건이라 저장소 규약 위반은 아니다. 이번 후속에서 신규/수정한 공개 타입·함수(`BookPrintSpec`·`BookPreflightPrintSpec`·`runBookPreflight` 갱신·`BookHostAdapter.printSpec`)에는 JSDoc을 작성했다. 기존 API 모듈 전면 JSDoc 보강은 별도 정책 결정 사항으로 남긴다.

### 후속 검증 게이트 재실행 (전부 GREEN)
- `packages/pdf-renderer` tsc + vitest **101**(+1), `packages/layout-editor` tsc + vitest **872**(+2), `apps/dtp/layout` tsc + vitest **8**, `apps/cts/{api,layout,system}`·`packages/cts/dto` tsc, `packages/dto`·`packages/dtp/dto` tsc, `packages/dtp/db` `prisma migrate status`(up to date).

### #11 [중요→해결] 펼침면 슬롯 단일 소스 — `pageStart` 폐기, 페이지 번호 홀짝(`slotMode`)

> 상세 설계·소비처 전수·WU·검증: **`docs/plan/2026122001_SPREAD_SLOT_SINGLE_SOURCE_DESIGN.md`** (본 항목은 요약 기록).

- **배경:** 좌/우 슬롯이 `DocumentData.pageStart` 별도 필드와 페이지 번호 두 소스에서 나왔고, `pageStart: 'left'`가 마스터 편집 뷰의 위치 정렬(슬롯0=좌)에도 과적재돼 있었다. 인디자인 대조(Adobe Helpx: "Odd-numbered pages always appear on the right" 등)에 따라 슬롯을 **페이지 번호 홀짝**(홀수=우/recto, 짝수=좌/verso) 단일 소스로 통일.
- **엔진(layout-element):** `pageSpreadRowOf(pageNumber, spread)`(`pageStart` 인자 제거 — 구 'right' 경로와 동일) + 신규 `positionalRowOf(index, spread)`. `RowTableDocMeta.slotMode?: 'page-number' | 'positional'`·`DocumentData.slotMode`(omit-when-default), `pageStart` `@deprecated`(round-trip만 보존·미판독). `buildMasterEditViewData`가 `slotMode: 'positional'` 마킹. DOM `_layoutPageOrder`·`spread-facing`·`note-numbering`·`master-resolver`·`document-engine`·`align-distribute`·`edit-manager`·`span-edit-context`·`frame.element`·`document-normalize` 정리(lead 공식 3중복 제거). layout-editor의 lead 중복(`page-focus.ts`)도 엔진 함수로 통합.
- **북 PDF(pdf-renderer):** `generateBookPdf`가 문서 추출 전 각 페이지에 북 전역 유효 번호(`resolveBookNumbering.effectivePageNumbers`)를 주입(인디자인 북 재페이지네이션) → 전역 짝수(verso) 시작 문서가 좌측 슬롯부터 행을 채운다. `next-even` 스프레드 테스트 **6→5행**(전역 주입 반영), 전역 짝수 시작 문서 1행 채움 테스트 추가. #9 빈 페이지 병합과 정합.
- **UI/CTS:** `document-spec-dialog`의 시작 면 선택기 제거(인디자인처럼 시작 면은 페이지 번호로 표현), `page-add-dialog`·`page-pane`·`layout-editor` 프롭 정리. CTS `planner/header`·`dev-playground` 참조 정리(본 신문 흐름 `spreadPages: 1`은 공식상 무영향, dev-playground 'left' 샘플은 `slotMode: 'positional'`로 레이아웃 보존). 공유 DTO `PageSetPropsOp.pageStart`(Tier 1, 기존 export 수정 금지)는 deprecated 패스스루로 유지.
- **문서:** `docs/plan/2026122001_SPREAD_SLOT_SINGLE_SOURCE_DESIGN.md` 신규, `packages/layout-element/docs/ENGINE.md` §14 갱신 + §30 신설, BOOK 계획 §3.7 갱신.
- **검증(전부 GREEN):** layout-element tsc·verify:engine-dom-free·vitest **1232**·build(dist stamp), pdf-renderer **104**, layout-editor **872**, dtp-api **91**, dtp-pdf-gen **11**, dtp-layout **8**, dto **38**, dtp-dto **45**, dtp-storage **6**, CTS 무회귀 — cts-pdf-gen **9/9**, cts-layout **109**, cts-api **119**, CTS 전 패키지 tsc, `pnpm test:e2e` **49/49**.

> 참고: 위 #9의 next-even 스프레드 단언(6행)은 본 #11의 전역 번호 주입으로 5행으로 갱신됐다.

### #12 [중요→해결] spreadPages >= 2(팜플릿) 북 스프레드 행 병합·인덱스 일반화

> 상세: **`docs/plan/2026122001_SPREAD_SLOT_SINGLE_SOURCE_DESIGN.md` §13.5**, BOOK 계획 §3.7.

- **배경:** `pageSpreadRowOf`는 임의 `spreadPages`를 지원하지만, #9의 빈 페이지 병합은 2-up 하드코딩(`originXMm: 0`/`doc.width`, `lastEffective % 2`)이었고 #11의 전역 번호 주입 이후 문서 경계가 같은 전역 행을 공유하는 경우(예: sp=2 A가 짝수로 끝나고 B가 다음 홀수로 시작) 행이 분리 방출됐다. 또한 `book-pdf-offsets`는 지역 번호 기반 `pageToRow`·`entry.row`를 사용해 전역 번호/공유 행과 불일치했다.
- **수정(pdf-renderer):** 신규 `spread-row-plan.ts`(`applyGlobalPageNumbers`·`normalizeSpreadRecordBleed`·`mergeSpreadRecords`·`appendBlankPageToSpreadRecord`·`createBlankSpreadRecord`·`resolveBookBlankBleed`). `generate-book-pdf.ts`는 전역 행 `carry`로 문서 경계 공유 행을 병합하고, 빈 페이지를 `pageSpreadRowOf(lastEffective+1, spread)` 슬롯(`originXMm = pos × width`)에 배치(2+면은 인접 행 병합, 1면은 독립 행), 번호 재시작(`start-at`) 경계에서는 병합하지 않는다. `extract-post-data.ts`는 스프레드 링크·아웃라인을 방출 순서 0-based 로컬 행 인덱스로 변환하고 타 문서 목차 아웃라인의 페이지 인덱스를 보존한다. `book-pdf-offsets.ts`는 동일 병합 규칙을 시뮬레이션해 `rowToPdfIndex`/`pageToPdfIndex`를 산출하고 링크·아웃라인을 글로벌 레코드로 리매핑한다.
- **검증(전부 GREEN):** pdf-renderer tsc + vitest **125**(+21), dtp/pdf-gen tsc + vitest **11**, cts/pdf-gen tsc + vitest **9**, layout-element **1232** + `verify-row-table.mjs` ALL PASS(spread 1/2/4), layout-editor **874**. 신규 테스트: `spread-row-plan.test.ts`(8) · `book-pdf-offsets.test.ts`(7) · `generate-book-pdf.test.ts` +6(sp=2 공유 행 · sp=3/4 빈 슬롯 · sp=1 독립 · start-at 재시작 · 스프레드 TOC/상호참조 링크·아웃라인).

### #13 [보안·동시성·정합→해결] Phase C·D·펼침면 2차 독립 재검증 및 수정 (2026-12-20)

> 병렬 검증 에이전트 3개(Phase C · Phase D · 펼침면/엔진우선주의)로 2차례 정밀 감사를 수행하고, 1차 수정에서 발생한 회귀와 미발견 핵심 결함까지 해소했다.

- **보안·격리·환경설정:**
  - `apps/dtp/pdf-gen/.env`에 잘못 삽입된 외부 `curl` 명령 및 `X-API-KEY` 제거(실제 키인 경우 별도 로테이션 필요). `apps/dtp/api/.env`의 `PAPER_GEN_TEMP_DIR` → `PUBLIX_TEMP_DIR` 정정·미사용 `JWT_HASH_SALT` 제거·JWT/OAuth 시크릿 분리.
  - `edition.service.ts`: `update()`에 `assertOutputPresetOwnership` 추가(타 업체 IDOR 차단), `list()`를 `listViewableEditionUids()`로 교체(`DENY` 무시 차단), 중복 `loadEditionOwned` 제거.
  - `resource.service.ts`·`resource.controller.ts`: 타이틀 전용 폰트 다운로드 시 `assertTitleRole(user, font.titleUid, "VIEWER")` 추가 + `resource.service.test.ts` 403 테스트 추가.
  - `user.service.ts`·`user.controller.ts`: `OPERATOR`의 `ADMIN` 생성/승격/수정/삭제 차단, 관리자 비밀번호 재설정 시 `userToken` 폐기.
  - `auth.service.ts`: `login()`/`changePassword()`에서 느린 `bcrypt.compare`를 트랜잭션 밖으로 이동(트랜잭션 내에서는 해시 변경 여부만 재검증), `refresh()` grace 조회를 동일 `sessionId` + 30초(`REFRESH_GRACE_MS`) 시간 창으로 제한.
- **동시성·데드락·데이터 무결성:**
  - `packages/dtp/db/src/lib/document-content-lock.ts`: 32-bit `hashtext` → 64-bit `md5` 기반 `acquireAdvisoryLock` 공용화(`auth.service.ts`·`output-job-worker.ts`·`asset.service.ts` 적용).
  - `asset.service.ts`: `addVersion()` `versionNo` 계산을 `acquireAdvisoryLock` + `withCompanyQuotaLock` 내부로 이동, `delete()` placement 검사·삭제 단일 트랜잭션화, `storage.delete` 예외 보호, 미사용 `getVersionPath` 제거.
  - `placement-sync.ts` (신규): `document.service.ts`·`book.service.ts` 공용 `buildWritableLockWhere`(`{ lockExpiresAt: null }` 포함)·`syncAssetPlacements`·`acquireSortedAssetLocks`·유효한 최소 `DocumentData`/`PageData` 생성기 `buildMinimalDocumentData`(`columns: 1`, `pages[0]` 필수 필드 + `children: []`) 단일화.
  - `document.service.ts`·`book.service.ts`: `putContent`/`batchUpdate`에서 정렬된 `dtp-asset:{uid}` 락 획득 및 트랜잭션 내 에셋 존재 재검증(`asset.delete` 경합 차단). `book.service.ts` `batchUpdate`는 `documentUid` 정렬 후 lock 획득(데드락 방지), `updateDocument`/`deleteDocument`에 `assertEditionMutable`/`assertEditionEditable` 추가, `updateDocument` 제목 변경 시 `buildWritableLockWhere` 및 `version` 증가 적용. `document.service.ts`·`font.service.ts`·`book.service.ts`의 `storage.delete` 예외 보호 및 `document.service.ts` `page!` 제거.
  - `db-book-data-source.adapter.ts`: `loadDocument()`에 `acquireDocumentContentLock` 적용, 스토리지/파싱 오류 시 `null` 침묵 스킵 대신 예외 전파, 파싱된 `DocumentData` 기본 구조 검증 추가.
  - `output-job-worker.ts`: `isValidDocumentData` 검증 강화(`columns`/`gap` 타입 및 페이지별 `width`/`height`/`id` 타입 검사; `id` 선택 허용), `cleanupSavedPdf` 예외 보호, `onProgress` 순차 체이닝(`progressChain`) + `progress: { lt: progress.percent }` 단조 증가 가드.
- **중복 제거·단일 소스·호스트/UI 수정:**
  - `packages/dtp/storage/src/asset-url.ts` (신규): `parseAssetImageUrl` 통합(`content-scanner.ts`·`dtp-pdf-resource.provider.ts` 재사용, `placedVersionNo < 1`·비안전 정수 거부).
  - `request-guards.ts`: `isAdmin(user)` 공용화(`edition`·`document`·`asset`·`title`·`output-job`·`edition-guard` 적용). `edition-guard.ts` N+1 쿼리 루프를 배치 조회 + 인메모리 평가로 전환.
  - `api-book-adapter.ts`: `POST /books/:uid/documents` 빈 응답(`undefined`) throw 및 반환 `documentUid` `idMap` 매핑 반영, 기존 문서 `title`/`numbering`/`cachedPageRange` diff → `PATCH /books/:uid/documents/:docUid` 호출 추가, 말미 추가 시 불필요한 `reorder` 생략, 키 순서 무관 `isPlainEqual` 적용.
  - `book-context.tsx`: `BookProvider.saveBook` 완료 후 어댑터가 `adapter.book`을 갱신한 경우 React 상태 동기화, 실패 시 이전 상태로 롤백 후 rethrow.
  - `editor.$documentUid.tsx`: 전체 북 목록에서 소속 북 탐색, `VERSION_CONFLICT` 시 자동 덮어쓰기 대신 `다시 불러오기` 버튼 제공, `instanceof ApiError`·화살표 함수 전환, `handleReload` `status` 초기화. `local-file-book-adapter.ts` `saveBook` 경로 탈출 검증 추가.
  - `book-document-numbering-dialog.tsx`: `import`를 `type` 선언 위로 이동. `book-sync-dialog.tsx`: 리포트에 UUID 대신 문서 제목 표시.
  - `bigint-json.ts`: `isBigIntTagged` 엄격 검증(키 1개 + `/^-?\d+$/`). `app.ts`: `err instanceof HttpError` 내로잉. `auth.controller.ts`: `AuthUserEntity` 직접 import. `font.service.ts`: 미사용 `assertFileExists`·`stat` 제거.
  - 펼침면·북 PDF 관련 정리는 `docs/plan/2026122001_SPREAD_SLOT_SINGLE_SOURCE_DESIGN.md` §13.6 참조.
- **검증(전부 GREEN):**
  - `tsc --noEmit`: `@publix/core`·`@publix/dto`·`@publix/dtp-db`·`@publix/dtp-storage`·`@publix/pdf-renderer`·`layout-editor`·`@publix/dtp-api`·`@publix/dtp-pdf-gen`·`@publix/dtp-layout`·`@publix/cts-api`·`@publix/cts-layout`·`@publix/cts-system`·`@publix/cts-dto` — **0 에러**
  - `vitest run`: `@publix/core` 32/32 · `@publix/dto` 38/38 · `@publix/dtp-storage` 6/6 · `@publix/pdf-renderer` 125/125 · `layout-editor` 874/874(2차 수정 후 북 테스트 재확인 GREEN) · `@publix/dtp-layout` 8/8 · `@publix/dtp-api` **22/22 파일(92/92)** · `@publix/dtp-pdf-gen` 11/11.

### #14 [전수 재검증 및 전체 결함 수정→해결] Phase C·D·펼침면·엔진 3차 독립 감사 및 일괄 수정 (2026-12-20)

> 병렬 읽기 전용 감사 에이전트 4개(Spread Slot & Engine 22건 · Phase C 37건 · Phase D Backend/PDF 27건 · Phase D Host/Editor 40건)로 전수 재검증을 수행하고, 경미·사소 항목 및 `packages/layout-element` 내부 결함까지 일괄 수정 후 승인된 `layout-element`·`apps/cts/api` 빌드를 완료했다.

- **공용 패키지(`packages/core` · `packages/dto` · `packages/dtp/*`):**
  - `packages/core/src/lib/safe-relative-path.ts`(+ `.test.ts`, `index.ts`): `\0`·`\`·`:`·선행/후행 `/`·`.`·`..`·빈 문자열을 거부하는 POSIX 상대 경로 검증 단일 소스 신설(`local-file-book-data-source.adapter.ts`·`local-file-book-adapter.ts` 재사용). `api-client.ts`에서 `getApiOrigin`·`normalizeHeaders`·`parseErrorResponse` export(추가만).
  - `packages/dto/src/agent/book-op.schema.ts`: `BOOK_PAGE_ORDER_POLICIES`·`BOOK_NUMBER_FORMATS`·`BOOK_CHAPTER_MODES` 및 대응 Zod 스키마 export.
  - `packages/dtp/storage`: `local-storage-provider.ts`에 `_resolveSafePath`(resolve + sep 검사 + null-byte/루트 거부) 및 `save()` `assertSafeSegment` 추가. `path-builder.ts` `formatDatePath()`를 UTC(`getUTCFullYear`/`getUTCMonth`/`getUTCDate`) 기준으로 전환. `storage.test.ts`에 경로 탈출·UTC 테스트 추가.
  - `packages/dtp/db/src/lib/resolve-effective-resources.ts`: `scopedTitleUid !== null`일 때 타이틀의 `companyUid` 소속 검증 추가.
  - `packages/dtp/dto`: `edition-workflow.ts` `FORK` 허용 상태를 `["PUBLISHED", "ARCHIVED"]`로 수정(`ARCHIVED` 누락 보정). `output-job.schema.ts`에 엄격한 `exportPrintMarksSchema`·`exportPdfOptionsSchema`(`outputMode?: 'pages' | 'spreads'`, `printMarks`) 추가. `book.enum.ts`의 `OUTPUT_JOB_STATUSES` pass-through 재export 제거 및 `@publix/dto` 추론 타입 통일. `book.schema.ts`에서 `@publix/dto` `BookOp*Schema` 및 `exportPdfOptionsSchema` 재사용, `ReorderBookDocumentsSchema`·`BatchUpdateBookDocumentsSchema` 중복 UID `.refine()` 추가. `book.schema.test.ts` 갱신.

- **Phase C 백엔드(`apps/dtp/api`):**
  - **인증·보안 정책 변경(#13 보정):** `auth.service.ts`의 `refresh()`가 이미 소비된 refresh token 재사용을 **30초 grace 없이** 즉시 `401 SESSION_REVOKED`로 엄격 거부하도록 강화(회전 토큰 탈취 연쇄 차단; #13의 `REFRESH_GRACE_MS` grace 동작 대체). `JWT_ACCESS_SECRET === JWT_REFRESH_SECRET`를 테스트 외 환경에서 거부하고 `auth.service.ts`·`cookie-options.ts`·`user.service.ts` 환경변수 파싱을 `readIntEnv`로 통일. `auth.service.test.ts`에 다단계 재사용 차단 테스트 추가.
  - **로그·에러·락:** `log.service.ts` `toJsonSafe()`(`bigintJson`) 적용으로 `BigInt` 감사 페이로드 유실 방지. `log-context.ts` `resolveRequestPath`를 `originalUrl`/`baseUrl + path` 기준으로 교정(`/system/*` `clientSource: "system"`). `scope-assertions.ts` `acquireCompanyQuotaLock`이 `acquireAdvisoryLock` 재사용. `db-error.ts` `extractDuplicateFields`에 Prisma 7 `driverAdapterError.cause.constraint.fields` 폴백 추가. `apps/dtp/api/src/modules/` 내 모든 `page!` non-null assertion(10건) 제거.
  - **발행본·문서·콘텐츠 스캐너:** `edition.service.ts` — `create()` 상위 타이틀 `publicationType` 검증, `update()`/`fork()` `assertPublicationTypeFields` 검증, `changeStatus()`(`roles.size === 0` → 403, `canTransitionEditionStatus` → 409, `assertEditionAction`)·`fork()` 상태 충돌 전 인가 수행(409 누출 방지), 조건부 `updateMany`(`status: "DRAFT"` / `status: from`), `delete()` 트랜잭션화. `edition.service.test.ts`에 `ARCHIVED` fork 테스트, `edition-guard.test.ts`에 `ARCHIVED` `FORK` 및 테스트명 교정. `document.service.ts` — `create()`에서 `"{}"` 대신 유효한 `buildMinimalDocumentData` 저장(`document.service.test.ts` 기대값 동기화), `update()`/`delete()` `acquireDocumentContentLock`·`EDITION_IMMUTABLE`/`EDITION_NOT_EDITABLE`·`buildWritableLockWhere`·`version` 증가, `delete()` 시 `Book.styleSourceDocUid` 자동 치유, `unlock(force=false)` 역할 검사(본인 잠금은 상태 무관 해제, 비잠금 문서 무권한 MEMBER 차단), `exportPdf()` 트랜잭션 내 `edition.status` 확인. `document.controller.ts` `force` 해제 `reason` 500자 상한(`MAX_FORCE_UNLOCK_REASON_LENGTH`). `content-scanner.ts`(+ `.test.ts`) pass-through 재export 제거·빈 문자열 무시·`MAX_SCAN_DEPTH = 64` + `WeakSet` 순환 가드. `layout-session-ports.ts` `verifyAccessToken` 비-`HttpError` 로깅.
  - **에셋·출력·원고·타이틀·관리자·시스템:** `asset.service.ts`(+ `.controller.ts`, `.test.ts`) 프록시 저장 실패 시 `origStorageUid` 정리, `res.sendFile` 스트리밍, `BigInt` 감사 로그 테스트 추가. `output-job.service.ts`(+ `.controller.ts`) `res.sendFile` 스트리밍. `article.service.ts` 원자적 `version: { increment: 1 }`. `title.service.ts` 발행본 존재 시 `publicationType` 변경 차단, 트랜잭션 `delete()`, `putFontPolicy`/`putColorOverride` `throwPrismaAsHttpError`·중복 거부·타 타이틀 폰트 거부. `user.service.ts` 비밀번호 초기화·`isUse === false` 시 `userToken` 폐기 및 문서 잠금 해제. `dept.service.ts` 트랜잭션 `delete()`. `company.service.ts` `getLimits()` `upsert` 적용(동시 P2002 방지). `role-assignment.service.ts`(+ `.test.ts`) 부분 `PATCH` 병합 후 subject/scope XOR 검증(422). `font.controller.ts` `coerceIsUse` 엄격 `"true"`/`"false"` 변환. `resource.service.ts` 미사용 `woff`/`woff2` 제거. `mcp.route.ts` 엄격 동등 비교 전환. `system/company/company.service.ts` 삭제 시 `FILE_TYPES` prefix별 best-effort 스토리지 정리. 주요 서비스 명시적 반환 타입 보강. `apps/dtp/api/ENDPOINT.md`에 `GET /resources/fonts/:uid/file` 및 `Books (Phase D)` 섹션 추가.

- **Phase D 백엔드·PDF(`apps/dtp/api/src/modules/book` · `packages/pdf-renderer` · `apps/dtp/pdf-gen`):**
  - `book.service.ts`: `getByUid` 조인 전 RBAC 검증, `update`/`delete`/`addDocument`/`reorder`/`updateDocument`/`deleteDocument`/`batchUpdate` `acquireAdvisoryLock(tx, 'dtp-book:' + bookUid)` 직렬화, `QUEUED`/`RUNNING` `OutputJob` 존재 시 `delete` 거부, `reorder` tx 내 조회 + `throwPrismaAsHttpError`, `updateDocument` `acquireDocumentContentLock` + 0건 시 행 확인, `deleteDocument` tx 내 `styleSourceDocUid` 재조회, `batchUpdate` 미존재/비-북 UID(404)와 잠금/버전 충돌(409) 분리·`txNow` tx 내부 계산·전체 충돌 수집·북 생존 확인·`as EditionStatus` 캐스트 제거. `book.service.test.ts`에 `PUBLISHED` `EDITION_IMMUTABLE` 테스트 추가.
  - `packages/pdf-renderer`: `document-pdf/validate-document-data.ts` 신설(`isValidDocumentData` 단일 소스). `local-file-book-data-source.adapter.ts` `@publix/core` `resolveSafeRelativePath` 재사용(중복 재export 제거)·`realpath` 심볼릭 링크 이탈 차단·`isValidDocumentData` 검증. `extract-post-data.ts` `spreads` 모드 `buildRowTable` 1회 계산 후 `createSpreadStream` 주입(`Map<number, RowPageEntry>`). 북 스프레드 행 계획·오프셋 상세는 `docs/plan/2026122001_SPREAD_SLOT_SINGLE_SOURCE_DESIGN.md` §13.7 참조.
  - `apps/dtp/pdf-gen`: `db-book-data-source.adapter.ts` `BookContentInvalidError` 신설, `editionUid` 검증 및 업체/발행본 격리 위반 fail-loud, `isValidDocumentData` 재사용. `output-job-worker.ts` `claimNextJob` 후보 회사 최대 20개 순회, `options.outputMode`(`pages`/`spreads`)를 `generateBookPdf`·`generateDtpDocumentPdf`로 전달, 명시적 `job.targetType === "DOCUMENT"` 분기, `storage.copyRaw` + `stat` 복사(페이지 수 불필요 시 전체 `readFile` 생략), `BookContentInvalidError` → `CONTENT_INVALID` 매핑. `dtp-pdf-resource.provider.ts` 인스턴스별 `resolveEffectiveResources` Promise 캐시 및 원본 이미지 디스크 `access()` 확인.
  - `output-job-worker.test.ts`에 `outputMode: "spreads"`(2면→1면 병합) 및 손상 BOOK JSON `CONTENT_INVALID` 검증 추가. `dtp-pdf-resource.provider.test.ts`에 타 업체 에셋 격리 테스트 추가 및 취약한 경로 슬라이싱 제거.

- **Phase D 호스트·편집기·CTS(`apps/dtp/layout` · `packages/layout-editor` · `apps/cts/layout`):**
  - `apps/dtp/layout`: `document-lock.ts`(+ `.test.ts`) 엄격 `409 DOCUMENT_LOCKED` 판정, `409 EDITION_IMMUTABLE` `'immutable'` 상태 분리, StrictMode 안전 `generation` 카운터, heartbeat 일시 오류 3회 허용, `encodeURIComponent`. `editor.$documentUid.tsx` `pagehide`/`beforeunload` `keepalive: true` 잠금 해제, 문서 전환·언마운트 시 상태 및 `releaseAssetImageCache()` 정리, 재로딩 성공 전까지 `versionConflict` 유지, `'immutable'`/`'error'` 배너, 사전 조회 `edition` 주입. `api-book-adapter.ts`(+ `.test.ts`) `encodeURIComponent`·`instanceof ApiError`·`isPlainEqual` `undefined` 키 무시·삭제 시 `versions` 정리·서버 자동 치유 `styleSourceDocUid` 보존·부분 실패 시 `adapter.book` 갱신·`PATCH` 응답 채택. `local-file-book-adapter.ts`(+ `.test.ts`) `resolveSafeRelativePath` 재사용·`isNotFoundError`·쓰기 실패 시 `writable.abort()`·`onOpenDocument` 옵션·`saveBook` 정규화. `layout-loader.ts` `activeTitleUid` 키 Promise 캐시/중복 제거. `asset-image-loader.ts` 안전 양의 정수 검증·in-flight dedup·`cacheGeneration` 누수 방지. `bigint-fetch.ts` `@publix/core` 헬퍼 재사용·`ok: false` 거부·미사용 `bigintBody` 제거. `main.tsx`·`routes/{__root,login,index,editions.$titleUid}.tsx` 화살표 함수(`createFileRoute` TDZ 방지)·`INITIAL_AUTH_CONTEXT` 도입(`undefined!` 제거)·`page=1&limit=100` 명시.
  - `packages/layout-editor`: `lib/book-io.ts` 신설(`loadBookDocsMap`·`saveBookChangedDocs` 단일화 — `book-pane`·`toc-dialog`·`index-generate-dialog`·`book-sync-dialog`·`layout-editor` 재사용). `book-preflight.ts`(+ `.test.ts`) `book-saddle-stitch-count`를 `paperThicknessMm !== null`에서 분리, `loadDocument` `try/catch`, 키 순서 무관 `isCanonicalEqual`, `Set` 기반 중복 제거·O(1) 조회, UUID 대신 제목 표기. `book-context.tsx` `lastCommittedBookRef` 롤백·반응형 `activeDocumentId`·선택 `pageCounts`/`missingDocumentIds`. `book-pane.tsx` 컨텍스트 `pageCounts` 재사용(단독 마운트 시 `useBookDocumentPageCounts` 폴백)·오류 UI·내보내기 불가 시 버튼 비활성·`{ jobUid }` 표기·20건 초과 카운트·단일 페이지 표기 정리·barrel import 정리. `cross-ref-insert-dialog.tsx`·`book-sync-dialog.tsx`·`book-numbering-dialog.tsx`·`book-document-numbering-dialog.tsx`·`toc-dialog.tsx`·`index-generate-dialog.tsx` 상태 초기화·검증·오류 표기·`busy`·툴팁·barrel import 정리. `layout-editor.tsx` `features.book` 엄격 게이팅(`effectiveBookAdapter`)·`bookRuntimeContext` 메모이제이션·마스터 편집 진입 시 `setPageAddOpen(false)`. `use-book-runtime-context.ts`·`use-book-document-page-counts.ts`·`page-focus.ts`·`page-pane.tsx` 의존성·JSDoc 정리.
  - `apps/cts/layout`: `panel-registrations.ts`(+ `.test.ts`) CTS `buildEditorPanels()`에서 `'book'` 패널 제외 유지.

- **`packages/layout-element` 엔진 수정(16건) 및 빌드 게이트:**
  - `document-engine.ts`: `cloneIncomingBookSeeds()` 추가로 중간 무사용 문서를 통과해도 3개 경로 모두에서 `initialNamedListSeeds` 보존.
  - `index-engine.ts`: `mergeBookPageRanges`에 `seg.globalOrderIndex === prev.last.globalOrderIndex + 1` 연속성 조건 강제(`docs/plan/2026121601_BOOK_EXTENSION_DESIGN_AND_IMPLEMENTATION_PLAN.md` §3.6 동기화), `mergeBookTopics` `usedCanonicalIds`로 중복 정규화 ID 덮어쓰기 차단, `collectBookIndexEntries`/`buildIndexStoryPayload` `pageRangeSep` 전달.
  - `toc-engine.ts`: 공용 `upsertTocStory` 추출(`ReturnType<typeof buildTocStoryPayload>`), `refreshBookTocInstances` 다중 인스턴스 루프 내 즉시 `working.set(entry.id, doc)`.
  - `book-numbering.ts`: `pendingPrevBlankFlag` 대입을 `if (pageCount > 0)` 내부로 이동. `book-normalize.ts`: `normalizePositiveInt`로 `startPageNumber`/`startChapterNumber` `>= 1` 클램프.
  - `book-sync.ts`: 로컬 `deepEqual` 전량 제거 → `areStructuredValuesEqual` 재사용, `!` 제거, 마스터·명명 레지스트리 `allocateUniqueId` 추가.
  - `cross-ref-engine.ts`: `refreshBookCrossReferences` 루프 밖으로 `buildBookCrossRefEntries` 호이스팅(변경 시 in-place 갱신).
  - `master-ops.ts`·`align-distribute.ts`·`document.element.ts`·`cross-page-span.ts` 수정은 `docs/plan/2026122001_SPREAD_SLOT_SINGLE_SOURCE_DESIGN.md` §13.7 참조.
  - 회귀 테스트 추가: `book-document-context.test.ts`, `index-book.test.ts`, `book-sync.test.ts`, `toc-book.test.ts`, `spread-slot.test.ts`.
  - **빌드 완료(승인):** `packages/layout-element` `dist` 재빌드(스탬프 `08368424eff2…`, 355 파일) + `@publix/cts-api` `dist/app.js` 재빌드.

- **최종 검증 결과(재빌드 후 실측 GREEN):**
  - `packages/layout-element`: `tsc --noEmit` 0 · `verify:engine-dom-free` PASS · `vitest run` **114/114 파일(1238/1238)** · `build` SUCCESS.
  - `@publix/pdf-renderer`: `tsc --noEmit` 0 · `vitest run` **26/26 파일(128/128)** (`spread-row-plan.test.ts` 중복 import 1건 수정 포함).
  - `layout-editor`: `tsc --noEmit` 0 · `vitest run` **95/95 파일(874/874)**.
  - `@publix/dtp-api`: `tsc --noEmit` 0 · `vitest run` **22/22 파일(95/95)**.
  - `@publix/dtp-pdf-gen`: `tsc --noEmit` 0 · `vitest run` **2/2 파일(12/12)**.
  - `@publix/dtp-layout`: `tsc --noEmit` 0 · `vitest run` **4/4 파일(10/10)**.
  - `@publix/cts-pdf-gen`: `tsc --noEmit` 0 · `vitest run` **3/3 파일(9/9)**.
  - `@publix/cts-layout`: `tsc --noEmit` 0 · `vitest run` **17/17 파일(109/109)**.
  - `@publix/cts-api`: `tsc --noEmit` 0 · `build` SUCCESS.
  - (수정 이후 변동 없는 선행 GREEN: `@publix/core` 34/34 · `@publix/dto` 38/38 · `@publix/dtp-db` 8/8 · `@publix/dtp-storage` 8/8 · `@publix/dtp-dto` GREEN).

- **잔여 참고 사항(범위 외/후속):**
  - `output-job-worker.ts`의 `outputPresetUid` 프리셋 상세 옵션 매핑은 현 워커 경로에서 미적용 상태(향후 프리셋 매핑 설계/구현 대상).
  - `git commit`은 사용자 명시 요청 전까지 수행하지 않음.

### #14 [전체 재검증→수정 완료] 4개 영역 검증 전문 에이전트 감사 및 후속 수정 (2026-12-20)

> Phase C·D·펼침면 슬롯 단일 소스 설계에 대해 4개 검증 전문 에이전트(Phase C 백엔드 · 엔진/펼침면 슬롯 · PDF 렌더러/데몬 · 편집기/호스트 및 CTS 무회귀)를 병렬 투입해 읽기 전용 감사를 수행하고, 확인된 수정 가능 항목을 전부 수정한 뒤 `layout-element` `dist` 재빌드·전 패키지 타입체크·회귀 테스트를 GREEN으로 재확인했다.

- **감사 결과 요약:**
  - Phase C 백엔드 & 공유 패키지: `[CRITICAL]` 0 · `[MAJOR]` 8 · `[MINOR]` 10
  - 엔진 & 펼침면 슬롯(`layout-element`): `[CRITICAL]` 0 · `[MAJOR]` 0 · `[MINOR]` 5 · `[TRIVIAL]` 1
  - PDF 렌더러 & 데몬(`pdf-renderer`, `dtp-pdf-gen`): `[CRITICAL]` 0 · `[MAJOR]` 1 · `[MINOR]` 7 · `[TRIVIAL]` 4
  - 편집기/호스트 & CTS 무회귀(`layout-editor`, `dtp-layout`, `cts-layout`): `[CRITICAL]` 0 · `[MAJOR]` 6 · `[MINOR]` 9 · `[TRIVIAL]` 4
  - 공통 확인: `pageStart` 미판독(0건), `features.book` 게이팅(CTS `NEWSPAPER_PROFILE` 노출 0건), 엔진우선주의(DOM-free), `any`/`console.*` 0건 통과.

- **엔진 & 펼침면 슬롯(`packages/layout-element`):**
  - `engine/cross-page-geometry.ts`: `pageSpreadRowOf` · `positionalRowOf`에 `Number.isFinite` 가드 추가(`docs/plan/2026122001_SPREAD_SLOT_SINGLE_SOURCE_DESIGN.md` §13.8 참조).
  - `engine/book-sync.ts`: `syncMasters`에 `claimedTargetIndices` `Set`을 추가해 두 소스 마스터가 동일 타깃 마스터를 덮어쓰는 충돌 방지.
  - `engine/index-engine.ts`: `mergeBookPageRanges` 연속 조건을 `seg.numericPageNum === prev.last.numericPageNum + 1`로 엄격화(`start-at` 중복 번호 오병합 방지) 및 동일 페이지의 다른 `styleOverride` 세그먼트 보존. `generateOrUpdateBookIndex` 반환 맵 계약 JSDoc 명시.
  - `engine/toc-engine.ts`: `includeBookDocuments === true`일 때 1문서 북도 `index-engine`과 동일하게 북 스코프(`length > 0`)로 처리하도록 통일, 반환 맵 계약 JSDoc 명시.
  - `engine/cross-ref-engine.ts`: `refreshBookCrossReferences` 반환 맵(변경분만 포함) JSDoc 명시.
  - `edit/edit-manager.ts`: `_generateTocScoped` · `_generateIndexScoped`에 중복되던 변경 문서 통지 루프를 `_notifyChangedBookDocuments`로 추출.

- **공유 패키지(`packages/core` · `packages/dtp/storage` · `packages/dtp/dto`):**
  - `packages/core/src/lib/plain-equal.ts`(신규) · `src/index.ts`: `api-book-adapter.ts`와 `book-preflight.ts`에 중복됐던 `isPlainEqual`을 단일 소스로 통합.
  - `packages/core/src/lib/api-client.ts`: `arrayBufferToBase64` 내 `uint8Array[i]!` non-null assertion 제거.
  - `packages/dtp/storage/src/providers/local-storage-provider.ts` · `src/storage.test.ts`: `_resolveSafePath`가 `@publix/core`의 `resolveSafeRelativePath`를 재사용하도록 통합(`\`, `:` 거부 테스트 추가), `read()`/`delete()`에서 `ENOENT` 외 오류(`EACCES`/`EPERM`)를 삼키지 않고 전파, `getPath()` JSDoc 정정.
  - `packages/dtp/dto/src/book/book.schema.ts` · `src/document/document.schema.ts`: `SaveDocumentContentSchema` 중복 정의를 `contentPutSchema` 재사용으로 교체, 오래된 `{}` JSDoc 정정.

- **Phase C 백엔드(`apps/dtp/api`):**
  - `modules/document/document.service.ts`: `putContent` 트랜잭션 내 `edition.status` 재검증(`assertEditionMutable` + `assertEditionEditable`) 추가로 TOCTOU 경합 차단. `lock`/`unlock`에서 `buildWritableLockWhere` 재사용.
  - `modules/book/book.service.ts`: 공용 `assertEditionEditableInTx` 도입해 모든 변경 메서드 트랜잭션 내부에서 `edition.status` 재검증, `exportPdf`를 `$transaction`으로 감싸 동시 상태 변경(`409 EDITION_STATUS_CONFLICT`) 차단.
  - `modules/article/article.service.ts`: `assertEditionMutable`/`assertEditionEditable` import 추가 및 `place`를 `$transaction`으로 감싸 에디션 상태·문서 소속 검증 및 `upsert` 원자화.
  - `modules/edition/edition.service.ts`: `fork`에서 저장된 `savedStorageUids`를 추적해 트랜잭션 롤백 시 best-effort 삭제(고아 파일 방지).
  - `middlewares/bigint-json.middleware.ts`: `JSON.parse` + `originalJson` 이중 직렬화를 제거하고 `Content-Type: application/json; charset=utf-8` + `res.send(serialized)`로 직접 응답.
  - `middlewares/ip-filter.middleware.ts`: `: RequestHandler` 명시적 반환 타입 추가 및 403 응답에서 `ip` 필드 제거(표준 봉투 통일).
  - `modules/log/request-id.middleware.ts`: `X-Request-Id` 배열·64자 초과 입력 가드 추가.
  - `modules/log/log.service.ts`: nullable JSON 필드에 `Prisma.DbNull` 사용하여 타입 캐스트 정리.
  - `modules/asset/asset.controller.ts` · `modules/output-job/output-job.controller.ts`: `sendFile` 콜백에 `!res.headersSent` 가드 추가.
  - `lib/edition-guard.ts`: `assertTitleRole`의 `minRole` 파라미터를 실제 정확한 역할 매칭 의미에 맞게 `requiredRole`로 개명.
  - `modules/document/layout-session-ports.ts`: `isLayoutOwnedByCompany`의 업체 스코프 경계 주석 추가.
  - `apps/dtp/api/ENDPOINT.md` · 본 문서: `POST /auth/refresh` 오류 코드(`INVALID_TOKEN`), 엄격 `SESSION_REVOKED` 보안 강화 이력(2026-12-19 grace fallback 대체), `409 BOOK_BATCH_CONFLICT`의 `conflicts: string[]` 응답 계약 동기화.

- **PDF 렌더러 & 데몬(`packages/pdf-renderer` · `apps/dtp/pdf-gen`):**
  - `apps/dtp/pdf-gen/src/daemon/output-job-worker.ts`: 광범위한 `phase === "content"` 오분류를 제거하고 실제 콘텐츠/입력/고립 오류에만 `BookContentInvalidError`를 throw(일시적 DB/I/O 오류는 `RENDER_FAILED`로 정확히 분류). heartbeat `count === 0` 시 `ownershipLost` 플래그를 세워 완료/복사 조기 중단.
  - `apps/dtp/pdf-gen/src/adapters/db-book-data-source.adapter.ts`: Prisma `Json` 옵션 필드에 `asJsonObject` 런타임 가드 추가.
  - `packages/pdf-renderer/src/document-pdf/extract-post-data.ts`: `createSpreadStream`에서 `builtPages[entry.pageIndex]` undefined 가드 추가(`as BuiltPage` 제거).
  - `packages/pdf-renderer/src/book-pdf/generate-book-pdf.ts` · `spread-row-plan.ts`: 명시적 `= undefined` 초기화 및 중복 `inferredUnitWidth` 별칭 제거.
  - 테스트 정리: `generate-book-pdf.test.ts`(미사용 `PDFNumber` 제거), `dtp-pdf-resource.provider.test.ts`(미사용 `mkdir`·`!` 제거), `output-job-worker.test.ts`(`!` 제거).

- **편집기 & 호스트(`packages/layout-editor` · `apps/dtp/layout`):**
  - `apps/dtp/layout/src/lib/document-lock.ts` · `document-lock.test.ts`: `buildDocumentLockPath` 공용화, 문서별 `lockQueues`로 `acquire`/`release` 직렬화(StrictMode 경합 차단), 큐 대기 중 취소·연속 3회 heartbeat 실패·heartbeat 중 `409 DOCUMENT_LOCKED` 테스트 3건 추가.
  - `apps/dtp/layout/src/lib/book/api-book-adapter.ts`: `@publix/core` `isPlainEqual` 재사용, `documentVersions` 공유 맵 및 `onDocumentVersionChange` 콜백 지원, 미로드 문서의 무음 최신 버전 조회 제거(명시 오류), `refreshBookSnapshot` 실패 로깅 및 `bookSnapshotDirty` 플래그 추가.
  - `apps/dtp/layout/src/routes/editor.$documentUid.tsx`: 헤더 저장과 `api-book-adapter` 간 낙관적 `version` 단일화, `saving` 중복 클릭 가드, `buildDocumentLockPath` 재사용, 잠금 오류 배너에 `잠금 다시 시도` 버튼 추가, 북 탐색 시 비-404 오류 노출.
  - `apps/dtp/layout/src/lib/book/local-file-book-adapter.ts`: JSON 파싱 오류 메시지에 상대 경로 포함.
  - `apps/dtp/layout/src/lib/layout-loader.ts`: 개별 폰트 로드 실패 시 전체가 깨지지 않도록 `Promise.allSettled` + 경고 로그로 전환.
  - `apps/dtp/layout/src/routes/index.tsx` · `editions.$titleUid.tsx`: `loading` 상태 추가 및 `total > items.length` 절삭 안내 추가.
  - `packages/layout-editor/src/components/pane/book-pane.tsx`: `busy` 중복 클릭 가드 추가, 프리플라이트가 활성 문서의 미저장 라이브 데이터(`getActiveDocumentData`)를 읽도록 수정.
  - `packages/layout-editor/src/lib/preflight/book-preflight.ts`: 중복 `isCanonicalEqual` 제거 → `@publix/core` `isPlainEqual` 재사용.
  - `packages/layout-editor/src/lib/book-io.ts` · `toc-dialog.tsx` · `index-generate-dialog.tsx`: 중복 북 범위 오케스트레이션을 `runBookScopedEdit`으로 통합 및 부분 커밋 안내 문구 명확화.
  - `packages/layout-editor/src/components/dialog/cross-ref-insert-dialog.tsx`: 외부 문서 로드 실패 시 오류 상세 메시지 유지.

- **검증 결과 (전부 GREEN):**
  - 빌드 & 정적 감시: `packages/layout-element` `build` SUCCESS(dist stamp `cbdbe31113bf…`, 355 파일), `verify:engine-dom-free` PASS.
  - 타입체크(`tsc --noEmit` 0 에러): `layout-element`, `@publix/core`, `@publix/dtp-storage`, `@publix/dtp-dto`, `@publix/pdf-renderer`, `@publix/dtp-pdf-gen`, `@publix/dtp-api`, `@publix/layout-editor`, `@publix/dtp-layout`, `@publix/cts-api`, `@publix/cts-layout`.
  - 테스트(`vitest run`):
    - `layout-element`(북/슬롯 집중 5파일): **39/39**
    - `@publix/pdf-renderer`: **26/26 (128/128)**
    - `@publix/core`: **7/7 (34/34)**
    - `@publix/dtp-storage`: **1/1 (8/8)**
    - `@publix/dtp-dto`: **10/10 (45/45)**
    - `@publix/dtp-api`: **22/22 (95/95)** (로컬 DTP DB)
    - `@publix/dtp-pdf-gen`: **2/2 (12/12)** (로컬 DTP DB)
    - `@publix/layout-editor`: **95/95 (874/874)**
    - `@publix/dtp-layout` (`document-lock.test.ts` 신규 3건 포함): **8/8**
    - `@publix/cts-pdf-gen` (CTS 무회귀): **3/3 (9/9)**

- **범위 외 / 설계 결정 유지 항목:**
  - `outputPresetUid` 프리셋 상세 옵션 매핑(향후 과제).
  - `PATCH /admin/company/limits`의 `/admin` vs `/system` 권한 정책, `output-job-worker` 후보 회사 20개 상한, `DOCUMENT` 작업 페이지 수 산출 시 `generateDocumentPdf` 시그니처 확장 등은 현 계약 범위 내 유지.
  - `git commit`은 사용자 명시 요청 전까지 수행하지 않음.

### #14 [검증·보안·중복·정합→해결] Phase C·D·펼침면 3차 병렬 검증 및 수정 (2026-12-20)

> 병렬 검증 에이전트 3개(Phase C · Phase D · 펼침면/엔진우선주의)로 재검증 후 발견 사항을 모두 수정했다. 허위/껍데기 구현·CTS 무회귀 위반·`pageStart` 무단 판독·`lead` 공식 중복·`layout-editor` 직접 API 호출·`pdf-renderer` DB/스토리지 의존은 **0건**.

- **Phase C (`apps/dtp/api` · `apps/dtp/pdf-gen`):**
  - `middlewares/bigint-json.middleware.ts`: 413 거절 후에도 청크를 적재하던 문제 수정(`if (finished) return;` + `chunks.length = 0`).
  - `daemon/output-job-worker.ts`: 잘못된 `options.printMarks`를 `BookContentInvalidError`(`CONTENT_INVALID`)로 분류, `isCompleted` 플래그 및 `COMPLETED` 갱신 직후 `clearInterval(heartbeatTimer)`로 완료 직후 경합 경고 방지.
  - `modules/document/document.service.ts`: `exportPdf()`에서 `resolveExportAction()` 전에 `resolveEditionRoles()` 검사(`403 ROLE_DENIED`)를 선행해 `ARCHIVED` 상태 오라클 차단.
  - `modules/system/company/company.service.ts`: `formatCompany`·`formatCompanyLimit` 중복 제거 → `@/modules/admin/company/company.service` 재사용.
  - `lib/edition-guard.ts`: `resolveEditionRoles`·`resolveTitleRoles`의 인라인 select → `ASSIGNMENT_SELECT` 재사용.
  - `modules/output-job/output-job.service.ts`: `getByUid()`의 중복 `loadEditionOwned()` 호출 제거.
  - `document-pdf/dtp-pdf-resource.provider.ts`: `resolveWorkImage`·`resolveOriginalImage` 공통 조회를 `_loadVersionOwned` 헬퍼로 추출.
- **Phase D (`packages/dtp/dto` · `apps/dtp/api` · `apps/dtp/layout` · `packages/layout-editor` · `packages/pdf-renderer`):**
  - `BookListQuerySchema`·`BookService.list()`·`editor.$documentUid.tsx`: `documentUid` 필터 추가로 에디터 진입 시 북 탐색 N+1 제거(1회 요청).
  - `BookHostAdapter.getOutputJob?`·`ApiBookAdapter`·`BookPane`: 202 `exportBookPdf` 작업의 진행률/완료/실패/취소 폴링(언마운트 정리 포함) 연결.
  - `BookService.exportPdf()`: 문서 0개 빈 북 `OutputJob` 등록 차단(`422 VALIDATION_ERROR`).
  - `BookController`: `.parse()` → `parseOrThrow`(`.safeParse()`) 일원화.
  - `generate-book-pdf.ts`·`book-pdf-offsets.ts`: 0페이지 문서 + `trailingBlankPages === 1`일 때 `cursor.expectedNextNumber`로 `shouldFlushCarryBeforeDocument`를 판정해 불필요한 `carry` flush 방지.
  - `book-preflight.ts`·`book-pane.tsx`: `resolveBookSpineWidthMm` 공용 헬퍼 추출로 책등 폭 래퍼 소중복 제거.
  - `apps/dtp/layout/src/lib/layout-loader.ts`: `import.meta.env.VITE_API_ORIGIN` 직접 접근 → `@publix/core` `getApiOrigin()` 사용.
  - 테스트 보강: `book-preflight.test.ts`(0페이지 북 + `printSpec` 미방출), `api-book-adapter.test.ts`(`saveBook` 부분 실패 스냅샷 복구, `adapter.getOutputJob` 매핑, `edition` 기반 `printSpec` 로딩).
- **펼침면 단일 소스 & 엔진 (`packages/layout-element` · `packages/layout-editor` · `packages/pdf-renderer` · `packages/dto`):**
  - `cross-page-geometry.ts`: `normalizeSpread`(`Number.isFinite`) 헬퍼로 `pageSpreadRowOf`·`positionalRowOf`·`buildRowTable` 통일 및 `effectiveNumbers[pageIndex]!` 제거.
  - `spread-slot.test.ts`: `NaN`/`Infinity` 정규화 단언 추가 및 `buildMasterEditViewData` 비-null 단언(`!`) 제거.
  - `document.element.ts`·`spread-facing.ts`·`page-focus.ts`·`spread-row-plan.ts`: `Number.isFinite`/`Math.floor` 일관화.
  - `document.element.ts` `get pageStart()` JSDoc `@deprecated` 갱신, `ENGINE.md` `+ lead` → `+ (spread − 1)` 교정, `layout-op.schema.ts` `pageStart` `.describe("Deprecated: ...")` 추가.
- **검증 결과:**
  - `packages/layout-element`: `tsc --noEmit` · `verify:engine-dom-free` · `build`(dist stamp `d6ba3995d8e4…`, 356 파일) · `spread-slot.test.ts` **14/14**.
  - 타입체크 GREEN: `@publix/dto`, `@publix/dtp-dto`, `layout-editor`, `@publix/pdf-renderer`, `@publix/dtp-api`, `@publix/dtp-pdf-gen`, `@publix/dtp-layout`, `@publix/cts-api`, `@publix/cts-layout`.
  - 테스트 GREEN: `layout-editor`(`book-preflight`·`page-focus` **22/22**), `pdf-renderer`(`src/book-pdf/` **31/31**), `dtp-layout`(`api-book-adapter` **4/4**), `dtp-api`(`bigint-json.middleware` **5/5**), `cts-pdf-gen` **9/9**.
  - 미검증(샌드박스 제약): 로컬 PostgreSQL TCP 접속 차단으로 `dtp-api`/`dtp-pdf-gen` DB 통합 테스트는 미실행.
  - 알려진 설계 제약: `layout-editor.tsx` `bookListSeedsCacheRef`는 세션 내 방문 문서의 `finalNamedListStates`만 캐시하므로, 선행 문서 미방문 직접 오픈 시 화면상 명명 목록이 1부터 시작할 수 있음(전체 선행 문서 레이아웃 즉시 연산 비용으로 현행 유지).

# Phase E — 관리 UI & 통합 검증

## WU-E01: `@publix/dtp-system` 관리 콘솔 (필수 — 부트스트랩 진입점) — ✅ 완료 (2026-12-20)

- **목표:** 시스템 관리자가 업체 스코프 **밖**에서 company를 생성하고 기본 계정을 만드는 관리 콘솔이 제공된다. **`/admin`은 이미 업체 내부 사용자만 접근할 수 있으므로, 이 콘솔(과 WU-C04a의 `/system` API)이 DTP의 유일한 부트스트랩 진입점이다.** (설계 §11.2 "필요시"에서 본 계획이 필수로 승격.)
- **선순 조건:** WU-C04a(`/system` API), Phase C.
- **원천 패턴:** `apps/cts/system/{ARCHITECTURE.md, package.json, src/...}`(관리 콘솔 앱 구조·3-file 페이지 분할) + `apps/cts/system/src/routes/{company,user,dept}/*` + `apps/cts/system/src/components/{company,user,dept}/*`.
- **구현 명세:**
  1. `apps/dtp/system` — CTS system 원형의 앱 구조(TanStack Router + `@publix/ui` + `src/index.css` 2줄). **CTS와 동일하게 업체 스코프 밖(IP 화이트리스트) `/system` API 모듈을 소비한다** — JWT 기반 `/admin`이 아니라(부트스트랩은 `/admin` 인증을 전제할 수 없음).
  2. 페이지(3-file 분할 — `RULES.md`와 CTS 관례):
     - **회사 목록/생성**(`createCompanySchema` — name + 한도) — 생성 후 즉시 기본 계정 생성으로 안내.
      - **회사별 사용자**(기본 계정 생성 — `loginId`/`password`/`name`/`companyRole`(ADMIN/OPERATOR/MEMBER)/부서).
     - **회사별 부서** CRUD.
  3. (선택 확장 — 부트스트랩 범위 외) 역할 부여·자원(폰트/색상/단위/출력 프리셋)·출력 작업 모니터 페이지는 JWT 기반 `/admin` 소비 페이지로 병행 제공 가능. 존재 시 `OutputJob.bytes` 표기는 `bigintFetch` 결과(`bigint`)를 문자열 포맷 — `Number()` 캐스팅 금지.
- **완료 기준:** [x] 타입체크 GREEN [x] company 생성 → 기본 계정 생성 → `/auth/login` → `layout` 접근의 부트스트랩 경로 동작 확인 기록(API + `e2e/dtp/tests/bootstrap-console.spec.ts`)
- **구현 기록:** `apps/dtp/system` (company·user·dept 3-file 페이지 + dialog/columns 테스트, `bigintFetch`/`bigintJson` 사용, 생성 후 `/user?companyUid=`로 기본 계정 생성 안내). DTO에 `SystemCompanyResponse`·`CompanyListResponse` 추가.

---

## WU-E02: 전체 통합 검증 — 화면↔PDF 동일성·저장소 중립·MCP E2E — ✅ 완료 (2026-12-20)

- **목표:** 웹DTP 전 스택이 설계의 기대 동작(§6~§8 "기대 동작" 전부)을 만족함을 검증한다.
- **선순 조건:** Phase D 전체(+필수 WU-E01).
- **대상 파일:**
  - `[CREATE]` `e2e/dtp/`(또는 루트 `e2e/` 설정에 DTP 프로젝트 추가 — CTS `e2e/` 구조 확인 후 계승. **루트 설정 변경은 순수 추가만 허용** — CTS 프로젝트 정의·시나리오 무변경; 순수 추가가 불가능한 구조면 `e2e/dtp/playwright.config.ts`를 별도로 만든다) — Playwright 설정·시나리오
  - `[MODIFY]` 필요 시 시드 스크립트(`apps/dtp/api/src/scripts/` — 관리자·출판물·발행본·문서·북 시드)
- **구현 명세(검증 시나리오 — 전부 통과해야 웹DTP 완성 선언):**
  1. **모노레포 게이트:** `pnpm -r typecheck` + `pnpm -r test` — 전 패키지 GREEN. **CTS 무회귀 종결:** `@publix/cts-api`·`@publix/cts-layout`·`@publix/cts-system`·`@publix/cts-pdf-gen` 타입체크·테스트 및 `pnpm test:e2e` CTS 스위트(기준선 49/49)가 변경 없이 통과 — §1.6.
  2. **상태·권한 E2E(설계 §6.3 기대 동작):** 로그인 → 출판물 생성 → 발행본(DRAFT) → 문서 편집 저장 → 검토 요청(`IN_REVIEW`) → EDITOR 저장 거부(409) → 승인(`APPROVED`) → 발행 확정(`PUBLISHED`) → 저장 거부(409 `EDITION_IMMUTABLE`) → fork → 새 발행본 편집 가능. 각 단계에서 무권한 사용자 차단(403) 확인.
  3. **비동기 출력 E2E(설계 §6.2-5 기대 동작):** 3문서 북 `POST /books/:uid/export-pdf` → 202 수신 응답시간 기록 → `GET /output-jobs/:uid` 폴링으로 `RUNNING`(progress 증가) → `COMPLETED` → 다운로드 PDF의 페이지 수·책등 폭(§WU-B15 공식)·중철 4배수 확인.
  4. **저장소 중립 파리티(설계 §7.2 기대 동작):** 동일 3문서 북을 (a) DB 어댑터 경유 데몬 출력, (b) `.pubxbook` + `LocalFileBookDataSourceAdapter` CLI 출력 — **페이지 수·링크·아웃라인 100% 일치** 단언(BOOK WU-11 원문 테스트의 전 스택 확장).
  5. **화면↔PDF 동일성(설계 §6.4 기대 동작):** 편집기에서 Title 폰트 ALLOWLIST·색상 OVERRIDE 적용 상태로 저장 → 데몬 PDF의 폰트 임베드·CMYK 값이 `resolveEffectiveResources` 결과와 일치(원본 대조).
  6. **MCP E2E:** CTS e2e(49/49) 구조를 계승 — 브라우저 consent(login→register→authorize→token)→`/mcp/layout` 툴 호출 → 문서 화면(DOM) 반영. DTP 카탈로그(`dtp-tool-catalog`) 기준.
  7. **에셋 불변성(설계 §8.2):** v1 배치 → v2 업로드 → v1 원본 read-back 바이트 동일 → placements `isOutdated` 표시 → 재배치 → PDF에 v2 반영.
- **완료 기준(웹DTP 완성의 정의):**
  - [x] 시나리오 1~7 전부 통과 + 기록(E2E 리포트 — §「Phase E 구현 검증 기록」, [`e2e/dtp/README.md`](../../e2e/dtp/README.md))
  - [x] 루트 `AGENTS.md`의 프로젝트 구조도에 DTP 앱·패키지 반영 완료(2026-12-20 — `apps/dtp/{api,layout,pdf-gen,system}`, `packages/dtp/{db,dto,storage}`)

---

## Phase E 구현 검증 기록 (2026-12-20)

### WU-E01 — `@publix/dtp-system` 관리 콘솔 ✅
- 생성: `apps/dtp/system` (TanStack Router + `@publix/ui`, company/user/dept 3-file 페이지 + dialog/columns + `bigint-fetch`). `/system/companies*` API 소비, `bigintFetch`/`bigintJson`로 `storageBytes` bigint 처리. 업체 생성 후 `/user?companyUid=`로 이동해 기본 계정(ADMIN) 생성을 안내하고, 계정이 없는 업체에는 안내 배너를 표시한다.
- DTO 보강: `SystemCompanyResponse`·`CompanyListResponse` (`packages/dtp/dto/src/company/company.response.ts`).
- 검증: `tsc --noEmit` GREEN, `vitest` **20/20** (company/dept/user dialog·column formatter·bigintFetch). 부트스트랩 경로는 API 검증 + `e2e/dtp/tests/bootstrap-console.spec.ts`(관리 콘솔 UI에서 업체/ADMIN 생성 → layout 로그인 → 출판물 목록)로 확인.

### WU-E02 — 전체 통합 검증 ✅
- E2E 스위트: `e2e/dtp/`(별도 `playwright.config.ts`, 루트 스크립트 `test:e2e:dtp` 추가). 실제 API(:3100)·PDF 데몬·layout(:5273)·system(:5274)을 사용하며 각 스펙이 `/system` 부트스트랩으로 격리 업체를 생성·정리한다. `lib/pdf.ts`는 `pdf-lib`를 `apps/dtp/pdf-gen`에서 로드해 페이지/링크/아웃라인/임베드 폰트/이미지 XObject/CMYK 연산자를 검증한다(신규 e2e 의존성 0).
- 결과 — `pnpm test:e2e:dtp`: **8/8 통과** (7 spec, 35.7s).
  - 시나리오 2: DRAFT→IN_REVIEW→APPROVED→PUBLISHED→fork. IN_REVIEW EDITOR 저장 409 `EDITION_NOT_EDITABLE`, PUBLISHED 저장 409 `EDITION_IMMUTABLE`, 무권한 사용자 403 `ROLE_DENIED`, fork 새 발행본 편집 가능(원본 문서 불변).
  - 시나리오 3: 3문서 북(60 pages) `POST /books/:uid/export-pdf` **202 ≈ 14–18ms**(<100ms 단언). 폴링에서 `RUNNING` progress `0→66` 관찰 후 `COMPLETED` 100%. 다운로드 PDF 60페이지·중철 60%4=0·책등 폭 `(60/2)*0.095 = 2.85mm`(§WU-B15 공식) 확인.
  - 시나리오 4: BOOK_PACKAGE zip의 `.pubxbook`을 `apps/dtp/pdf-gen/src/scripts/render-pubxbook-cli.ts`(`LocalFileBookDataSourceAdapter` CLI)로 렌더 → 데몬 DB 어댑터 PDF와 **페이지 수 9·`/Link /GoTo` 4개·`/Outlines` 3개(서문/제1장/제2장 → 0/2/6)·페이지 폭 100% 일치**.
  - 시나리오 5: Title 폰트 ALLOWLIST(임베드 폰트 1종만 — KMIBMyoungjo/SabmlM, Pretendard 미임베드)·색상 OVERRIDE(C100 M0 Y0 K0 → PDF `1 0 0 0 k`)가 `/resources`(= `resolveEffectiveResources`) 결과와 일치.
  - 시나리오 6: 브라우저 consent(`/register`→`/authorize`→승인→`/token`) → `/mcp/layout` `layout.session.attach`(편집기 승인) → `layout.frame.create` → 편집기 DOM(`x-layout-frame`/`x-layout-text-frame`) 반영 및 `layout.frame.get` 기하 일치.
  - 시나리오 7: v1 8×8 배치 PDF(8×8 image XObject) → v2 12×12 업로드(v1/v2 원본 read-back 바이트 동일) → placements `isOutdated` true → 재배치(placed=2, `isOutdated` false) → PDF가 12×12 XObject를 포함하고 8×8은 부재.
- 모노레포 게이트(시나리오 1): `pnpm -r typecheck` GREEN · `pnpm -r --workspace-concurrency=1 test` exit 0 (전 패키지 GREEN: core 37·dto 42·dtp-db 8·layout-element 1252·layout-editor 911·pdf-renderer 133·layout-session 88·dtp-dto 59·@publix/dto 42·dtp-api 109·dtp-pdf-gen 14·dtp-system 20·cts-api 119·cts-layout 109·cts-system 21·cts-pdf-gen 9 등) · CTS 소비자 타입체크(`cts-api`·`cts-dto`·`cts-pdf-gen`·`cts-layout`·`cts-system`) GREEN · core/dto Tier 1 기존 테스트 GREEN. `pnpm test:e2e` CTS 스위트 **49/49** — 단일 MCP 클라이언트 스위트가 기본 `AGENT_RATE_LIMIT_BURST=60`을 1분 내 초과해 말미 1건이 간헐 `RATE_LIMITED`로 실패하므로, CTS API 프로세스를 `AGENT_RATE_LIMIT_BURST=300`·`AGENT_RATE_LIMIT_PER_MIN=600` 환경변수로 기동해 통과(코드·`.env` 무변경).
- **E2E 중 발견·수정한 결함 2건(Phase E 검증 결과):**
  1. **DTP CMYK 스케일 불일치(화면↔PDF):** DTP `Color`/`TitleColorItem` 계약은 c/m/y/k **0~100(퍼센트)**인데 `DtpPdfResourceProvider.loadColors()`와 `apps/dtp/layout/src/lib/layout-loader.ts`가 값을 0~255 바이트로 변환하지 않아 100% 색이 100/255(≈39%)로 렌더되었다. `@publix/core`에 `cmykPercentToByte`/`cmykByteToPercent`(신규 파일 + 배럴 1줄 — Tier 1)를 추가하고 두 소비자에서 변환하도록 수정, provider 테스트 기대값 갱신(10/20/30/40 → 26/51/77/102).
  2. **DTP 편집기 호스트 `UnitProvider` 누락:** `apps/dtp/layout` 편집기 route가 `LayoutEditor`를 `UnitProvider` 없이 렌더해 실제 화면에서 `useUnits must be used within a UnitProvider` 오류로 편집기가 열리지 않았다. CTS layout route와 동일하게 `useAuth().user.companyUid` 기반 `<UnitProvider>`로 감싸 수정.
- **추가 구현:** `apps/dtp/pdf-gen/src/scripts/render-pubxbook-cli.ts`(시나리오 4 `.pubxbook` + `LocalFileBookDataSourceAdapter` CLI — 데몬과 동일한 `generateBookPdf`·`DtpPdfResourceProvider` 사용), `e2e/dtp/README.md`(실행 조건·환경변수·기록), 루트 `AGENTS.md` 구조도 `apps/dtp/system` 반영.
- **알려진 제약:** DTP API는 CTS의 `/admin/oauth/grants` 라우트를 마운트하지 않아(WU-C14 선택 사항) E2E는 그랜트 조회 없이 consent→token 흐름을 검증하고 `/revoke`를 best-effort로 호출한다. E2E 스위트는 외부 기동 서버(API·PDF 데몬·layout/system dev 서버)를 전제로 한다(README 참조).

---

# 부록

## 부록 A — DTP 에러코드 (WU-C02에서 `packages/core/src/lib/error-codes.ts`에 등록)

등록 규칙(CTS `apps/cts/api/AGENTS.md` "ERROR CODES" 계승): `ErrorCode` 상수 그룹 추가 + `ERROR_MESSAGES_KR` 한국어 등록(컴파일러 강제) + `ErrorCode.XXX` 상수만 사용(원시 문자열 금지).

### 신규 등록 (DTP 그룹)

| 코드 | HTTP | 한국어 메시지 | 최초 사용 WU |
| --- | --- | --- | --- |
| `SCOPE_MISMATCH` | 403 | 요청한 자원이 소속 회사에 속하지 않습니다 | WU-C02(모든 `assert*Ownership`) |
| `ROLE_DENIED` | 403 | 이 작업에 필요한 권한이 없습니다 | WU-C07 |
| `EDITION_IMMUTABLE` | 409 | 발행 완료/보관된 발행본은 변경할 수 없습니다 | WU-C07·C09·C10·D06 |
| `EDITION_NOT_EDITABLE` | 409 | 현재 상태에서는 편집할 수 없습니다 | WU-C07·C10 |
| `EDITION_STATUS_CONFLICT` | 409 | 허용되지 않는 상태 전이입니다 | WU-C09·C10·C13 |
| `FORK_SOURCE_INVALID` | 409 | 발행 완료/보관 상태의 발행본만 복제할 수 있습니다 | WU-C09 |
| `ENTITY_IN_USE` | 409 | 하위 리소스가 있어 삭제할 수 없습니다 | WU-C08·C09·C10 |
| `DOCUMENT_LOCKED` | 409 | 다른 사용자가 편집 중인 문서입니다 | WU-C10·D06 |
| `VERSION_CONFLICT` | 409 | 문서가 이미 갱신되었습니다. 다시 불러오세요 | WU-C10·D06 |
| `BOOK_BATCH_CONFLICT` | 409 | 일괄 저장 대상 문서 중 잠금·버전 충돌이 있습니다 | WU-D06(BOOK WU-21) |
| `ASSET_IN_USE` | 409 | 문서에 배치되어 있는 자산은 삭제할 수 없습니다 | WU-C11 |
| `OUTPUT_JOB_NOT_CANCELABLE` | 409 | 현재 상태의 출력 작업은 취소할 수 없습니다 | WU-C13 |
| `TITLE_LIMIT_EXCEEDED` | 422 | 회사 출판물 생성 한도를 초과했습니다 | WU-C08 |
| `USER_LIMIT_EXCEEDED` | 422 | 회사 사용자 생성 한도를 초과했습니다 | WU-C04 |
| `STORAGE_QUOTA_EXCEEDED` | 422 | 회사 저장 용량 한도를 초과했습니다 | WU-C11 |
| `WORKER_TIMEOUT` | — | 출력 작업이 응답하지 않아 실패 처리되었습니다 (데몬 `errorCode` 전용) | WU-C16 |
| `RENDER_FAILED` | — | PDF 렌더링에 실패했습니다 (데몬 `errorCode` 전용) | WU-C16 |
| `CONTENT_INVALID` | — | 문서 콘텐츠가 유효하지 않습니다 (데몬 `errorCode` 전용) | WU-C16 |

### 기존 코드 재사용 (등록 불필요)

`NOT_FOUND`·`DUPLICATE`·`DB_ERROR`·`VALIDATION_ERROR`·`ROUTE_NOT_FOUND`·`AUTH_REQUIRED`·`UNAUTHORIZED`·`INVALID_CREDENTIALS`·`TOKEN_EXPIRED`·`SESSION_REVOKED`·`ADMIN_REQUIRED`·`COMPANY_REQUIRED`·`MCP_LIMIT_EXCEEDED`·`MCP_DISABLED`(이미 존재 — 사용처에 맞게 재사용).

## 부록 B — 엔드포인트 계약 (WU-C17의 `ENDPOINT.md` 승인 계약)

응답 봉투: 성공 `{ ok: true, data }` · 삭제 `204` 본문 없음 · 오류 `{ ok: false, message, code }` · Zod 실패 `422 { ok: false, message, code: 'VALIDATION_ERROR', errors }`. **BigInt 필드(`bytes`·`storageBytes`)는 `__bigint__` 태그로 직렬화(RULES.md#bigint-json).**

### `/auth` (공개 + 쿠키)

| 메서드/경로 | 권한 | 성공 | 주요 오류 |
| --- | --- | --- | --- |
| `POST /auth/login` | 공개 | 200 + 쿠키 | 401 `INVALID_CREDENTIALS` |
| `POST /auth/refresh` | 공개(refresh 쿠키) | 200 + 쿠키 | 401 `SESSION_REVOKED` |
| `POST /auth/logout` | `authenticate` | 204 | — |
| `GET /auth/me` | `authenticate` | 200 `AuthUserResponse` | 401 |
| `POST /auth/change-password` | `authenticate` | 204 | 401 |

### `/admin/*` (`authenticate` + `requireDtpAdmin` + `requireCompanyScope`)

| 메서드/경로 | 성공 | 주요 오류 |
| --- | --- | --- |
| `GET/PATCH /admin/company` | 200 | 403 |
| `GET/PATCH /admin/company/limits` | 200(`storageBytes` bigint) | 403 |
| `GET/POST /admin/depts` | 200/201 | 422 `DUPLICATE` |
| `PATCH/DELETE /admin/depts/:uid` | 200/204 | 409 `ENTITY_IN_USE` |
| `GET/POST /admin/users` | 200/201 | 422 `USER_LIMIT_EXCEEDED` |
| `PATCH/DELETE /admin/users/:uid` | 200/204 | 404 |
| `GET/POST /admin/role-assignments` | 200/201 | 422 `VALIDATION_ERROR`(XOR) |
| `PATCH/DELETE /admin/role-assignments/:uid` | 200/204 | 404 |
| `POST /admin/fonts/upload`(multipart) | 201 | 400(확장자) |
| `GET/POST /admin/fonts`·`/colors`·`/units`·`/output-presets` | 200/201 | 422 `DUPLICATE` |
| `PATCH/DELETE /admin/{fonts,colors,units,output-presets}/:uid` | 200/204 | 404 |

### 콘텐츠 (`authenticate` + `requireCompanyScope` — 권한은 WU-C07 게이트)

| 메서드/경로 | 권한·상태 | 성공 | 주요 오류 |
| --- | --- | --- | --- |
| `GET /resources?titleUid=` | title `VIEWER`+(없으면 회원) | 200 | 403 `ROLE_DENIED` |
| `GET /titles?mine=` | 회원 | 200 | — |
| `POST /titles` | 회원 | 201 | 422 `TITLE_LIMIT_EXCEEDED` |
| `GET/PATCH /titles/:uid` | `VIEWER`/`EDITOR` | 200 | 404/403 |
| `DELETE /titles/:uid` | ADMIN | 204 | 409 `ENTITY_IN_USE` |
| `GET/PUT /titles/:uid/font-policy`·`/color-override` | `EDITOR` | 200 | 403/422(cmyk) |
| `GET /editions?titleUid=` | title `VIEWER` | 200 | 403 |
| `POST /editions` | title `EDITOR` | 201 | 422(유형 검증) |
| `GET/PATCH/DELETE /editions/:uid` | `VIEWER`/`EDIT`(DRAFT) | 200/204 | 409 `EDITION_NOT_EDITABLE`·`ENTITY_IN_USE` |
| `PATCH /editions/:uid/status` | 전이별 역할(WU-B14) | 200 | 409 `EDITION_STATUS_CONFLICT`·403 |
| `POST /editions/:uid/fork` | `FORK`(PUBLISHED/ARCHIVED 소스) | 201 | 409 `FORK_SOURCE_INVALID` |
| `GET /documents?editionUid=` | `VIEWER` | 200 | — |
| `POST /documents` | `EDIT`+DRAFT | 201 | 409 `EDITION_NOT_EDITABLE` |
| `GET/PATCH/DELETE /documents/:uid` | `VIEWER`/`EDIT`/`EDIT`+DRAFT | 200/204 | 409 |
| `GET /documents/:uid/content` | `VIEWER` | 200 `{ data, version }` | 404 |
| `PUT /documents/:uid/content` | `EDIT`+DRAFT | 200 `{ version }` | 409 `DOCUMENT_LOCKED`·`VERSION_CONFLICT`·`EDITION_IMMUTABLE`·`EDITION_NOT_EDITABLE` |
| `POST /documents/:uid/lock` | `EDIT` | 200 `{ lockExpiresAt }` | 409 `DOCUMENT_LOCKED` |
| `POST /documents/:uid/lock/heartbeat` | 잠금 보유자 | 200 `{ lockExpiresAt }` | 409 `DOCUMENT_LOCKED` |
| `DELETE /documents/:uid/lock` (`?force=true&reason=`) | 본인/`FORCE_UNLOCK` | 204 | 403·409 |
| `POST /documents/:uid/export-pdf` | `OUTPUT`+상태 행위 | **202** `{ jobUid, status: 'QUEUED' }` | 409 `EDITION_STATUS_CONFLICT` |
| `POST /assets`(multipart) | `EDITOR`(title)/`ADMIN`(공용) | 201 | 422 `STORAGE_QUOTA_EXCEEDED` |
| `GET /assets?titleUid=&scope=` | `VIEWER` | 200 | 403 |
| `GET /assets/:uid`·`/versions` | `VIEWER` | 200 | 404 |
| `POST /assets/:uid/versions`(multipart) | `EDITOR` | 201 | 404 |
| `GET /assets/:uid/versions/:no/proxy` | `VIEWER` | 스트림 | 404 |
| `GET /assets/:uid/versions/:no/original` | `EDITOR` | 스트림 | 403/404 |
| `GET /assets/:uid/placements` | `VIEWER` | 200(`isOutdated` 포함) | 404 |
| `DELETE /assets/:uid` | `EDITOR` | 204 | 409 `ASSET_IN_USE` |
| `GET/POST /articles?titleUid=` | `VIEWER`/`EDITOR` | 200/201 | 403 |
| `GET/PATCH/DELETE /articles/:uid` | `VIEWER`/`EDITOR` | 200/204 | 404 |
| `POST /articles/:uid/place` | `EDITOR` | 200 `{ body, placedVersionNo }` | 404 |
| `GET /articles/:uid/placements` | `VIEWER` | 200(`isOutdated`) | 404 |
| `DELETE /article-placements/:uid` | `EDITOR` | 204 | 404 |
| `GET /output-jobs?editionUid=&status=` | `VIEWER` | 200(`bytes` bigint) | — |
| `GET /output-jobs/:uid` | `VIEWER` | 200 | 404 |
| `GET /output-jobs/:uid/download` | `OUTPUT`+COMPLETED | PDF 스트림 | 403/409 |
| `POST /output-jobs/:uid/cancel` | 생성자/ADMIN | 200 | 409 `OUTPUT_JOB_NOT_CANCELABLE` |

### 북 (Phase D — BOOK WU-21 원문 명세가 상세 계약의 단일 소스)

| 메서드/경로 | 요약 |
| --- | --- |
| `GET/POST /books?editionUid=` · `GET/PATCH/DELETE /books/:uid` | 북 CRUD(권한·불변은 동일 게이트) |
| `PATCH /books/:uid/documents/reorder` | 2단계 음수 오프셋 재정렬 |
| `POST /books/:uid/batch-update` | 문서 배치 원자 저장(잠금 위반 시 전체 롤백 `BOOK_BATCH_CONFLICT`) |
| `POST /books/:uid/export-pdf` | `OutputJob(BOOK)` 생성 → **202** |

### `/system` (IP 화이트리스트 `ADMIN_ALLOWED_IPS` — 업체 스코프 밖, JWT 없음 — WU-C04a)

| 메서드/경로 | 성공 | 주요 오류 |
| --- | --- | --- |
| `GET/POST /system/companies` | 200/201 | 403 `IP_NOT_ALLOWED` |
| `GET/PATCH/DELETE /system/companies/:uid` | 200/204 | 404 `NOT_FOUND` |
| `GET/POST /system/companies/:companyUid/depts` | 200/201 | 404/422 `DUPLICATE` |
| `PATCH/DELETE /system/companies/:companyUid/depts/:uid` | 200/204 | 409 `ENTITY_IN_USE` |
| `GET/POST /system/companies/:companyUid/users` | 200/201 | 422 `USER_LIMIT_EXCEEDED` |
| `PATCH/DELETE /system/companies/:companyUid/users/:uid` | 200/204 | 404 `NOT_FOUND` |

### 시스템 레벨

| 경로 | 요약 |
| --- | --- |
| `GET /ping` | 공개 200 `pong` |
| `GET /ws/layout` (upgrade) | WS — 쿠키 `access_token` → `verifyAccessToken` |
| `POST /mcp/layout` | OAuth Bearer → stateless MCP 스트림; `GET/DELETE` → 405 |
| `/authorize/confirm`·`/register`·`/token`·`/revoke`·인가 서버 라우터 | OAuth 2.1(§2.3 마운트 순서 준수) |

## 부록 C — 환경변수 계약 (각 패키지 `.env.example`이 단일 소스)

| 패키지/앱 | 변수 (기본값) | 용도 |
| --- | --- | --- |
| `packages/dtp/db` | `DTP_DATABASE_URL` | PostgreSQL 연결(CTS `DATABASE_URL`과 **반드시 별도 DB**) |
| `apps/dtp/api` | `NODE_ENV`·`PORT`(3100)·`DTP_DATABASE_URL` | 부트스트랩 |
| | `JWT_ACCESS_SECRET`·`JWT_REFRESH_SECRET`·`JWT_ACCESS_EXPIRE`(3600)·`JWT_REFRESH_EXPIRE`(1209600)·`PASSWORD_HASH_SALT` | 인증 |
| | `OAUTH_ISSUER`·`MCP_RESOURCE_URL`(빈 값 → `${OAUTH_ISSUER}/mcp/layout`)·`OAUTH_ACCESS_EXPIRE_SEC`(900)·`OAUTH_REFRESH_EXPIRE_SEC`(1209600)·`OAUTH_CONSENT_HMAC_SECRET`·`OAUTH_MAX_CLIENTS`(200)·`OAUTH_DCR_IP_PER_HOUR`(10) | OAuth 2.1 / MCP |
| | `PREAUTH_RATE_LIMIT_BURST`·`PREAUTH_RATE_LIMIT_PER_MIN`(300)·`AGENT_RATE_LIMIT_BURST`·`AGENT_RATE_LIMIT_PER_MIN`(60) | 레이트리밋 |
| | `TRUST_PROXY`·`STORAGE_BASE_DIR`(권장 `./storage-dtp`)·`PUBLIX_TEMP_DIR`·`ADMIN_ALLOWED_IPS`(`127.0.0.1,::1`) | 인프라(ADMIN_ALLOWED_IPS = `/system` IP 화이트리스트) |
| `apps/dtp/pdf-gen` | `DTP_DATABASE_URL`·`STORAGE_BASE_DIR`·`PUBLIX_TEMP_DIR` | 데몬 인프라 |
| | `DTP_PDFGEN_WORKER_ID`(dtp-pdf-gen-1)·`DTP_PDFGEN_POLL_INTERVAL_MS`(2000)·`DTP_PDFGEN_HEARTBEAT_INTERVAL_MS`(30000)·`DTP_PDFGEN_REAPER_INTERVAL_MS`(60000)·`DTP_PDFGEN_REAPER_THRESHOLD_MS`(300000) | 데몬 튜닝 |
| `apps/dtp/layout`·`apps/dtp/system` | `VITE_API_ORIGIN`(`http://localhost:3100`) | API origin |

## 부록 D — 검증 체크리스트 & 설계 기대 동작 추적표

### Phase별 완료 게이트

| Phase | 게이트 (전부 GREEN이어야 다음 Phase) |
| --- | --- |
| B | `prisma validate`·`migrate status`·`generate` · 4패키지 `tsc --noEmit` · `storage.test.ts`·`role-evaluator`·`edition-workflow`·`spine`·`resolve-effective-resources`·DTO 테스트 · `db-schema.md` 동기화 · §1.6 Tier 1 CTS 게이트(dto 변경: `@publix/cts-dto`·`@publix/cts-api` 타입체크) |
| C | 5패키지 `tsc --noEmit` · `apps/dtp/api`·`dtp-pdf-gen` `vitest run`(로컬 DTP DB) · `ENDPOINT.md` ≡ 부록 B · §1.6 Tier 1 CTS 게이트(`@publix/cts-api` 타입체크 + `@publix/cts-pdf-gen` 9/9) · `packages/cts/*`·`apps/cts/*` 수정 0건 |
| D | BOOK 원문 WU별 완료 기준 + dist 게이트 + 조정 명세(§12) 준수 + WU-18 통합 + **§1.6 Tier 2 게이트 전부 + CTS MCP e2e 49/49 재확인(§1.6)** |
| E | 부록 D 추적표 전 항목 + WU-E02 시나리오 1~7 |

### 설계 문서 "기대 동작" → 검증 위치 (추적표)

| 설계 기대 동작(§) | 검증 위치 |
| --- | --- |
| **CTS 무회귀 — CTS는 북 미사용(본 계획 §1.6·D1)** | §1.6 Tier 1/2 게이트(각 WU 완료 기준) + WU-C17-3 + WU-D08-3 + WU-E02-1 |
| BOOK/MAGAZINE 유형별 생성 검증(§6.2-2) | WU-B12 테스트 + WU-C09-1 |
| 책등 폭 자동 표시·중철 4배수 경고(§6.2-3) | WU-B15(공식) + WU-D05(WU-16 프리플라이트) |
| `PUBLISHED` 불변 — 전원 409(§6.2-4) | WU-C07-5·C09-3 |
| `fork` 후 독립 편집 + 원본 100% 보존(§6.2-4) | WU-C09-4 |
| API 100ms 내 `202` + 폴링 진행률(§6.2-5) | WU-C10-7·C13-1·C16 + WU-E02-3 |
| `FOR UPDATE SKIP LOCKED` 중복 실행 0건(§6.2-5) | WU-C16-5 |
| Reaper 5분 좀비 회수(§6.2-5) | WU-C16-3 |
| 권한 5단계 + 예시 시나리오(§6.3) | WU-B14(1~6) + WU-C07(1~6) |
| 상태×역할 매트릭스(§6.3) | WU-B14-8·9 + WU-C07-4 |
| XOR 무결성(§6.3) | WU-B07(수동 INSERT 거부) + WU-B11(스키마) |
| 리소스 단일 해석 — 편집기↔PDF 동일(§6.4) | WU-B08 + C06-2·C15-1 + WU-E02-5 |
| 재정렬 유니크 충돌 0건(§7.5) | WU-D06(WU-21 원문 테스트 2) |
| 잠금 TTL 15분·heartbeat·강제 해제·좀비 탈취(§7.5) | WU-C10-3·6 + D01 잠금 루틴 |
| 저장소 중립 파리티(DB vs `.pubxbook` 100%)(§7.2) | WU-D04(교차 테스트) + WU-E02-4 |
| 출판물 자산 + 업체 공용 동시 노출·타 출판물 격리(§8.1) | WU-C11-4 |
| `AssetVersion` 불변(원본 덮어쓰기 0)(§8.2) | WU-C11-2 |
| 파생 `AssetPlacement` 자동 동기화 + 드리프트 경고(§8.3) | WU-C10-4 + C11-3 |
| 원고 v1 단방향 배치 + 수동 갱신(§8.4) | WU-C12-1~3 |
| HTTP 핸들러 동기 북 PDF 생성 금지(§10-5) | WU-C10-7·D06(202 단언) |

### 범위 외 (구현 금지 — 설계의 v2/명시적 제외)

| 항목 | 근거 |
| --- | --- |
| `Article` 실시간 양방향 Linked Story(자동 동기화) | 설계 §8.4 — v2 별도 설계 |
| InDesign `.indb` 상호운용(가져오기/내보내기) | 설계 §7.4 — 어댑터 경계만 확보 |
| 광고 도메인(광고 지역·규격·지면) | 설계 §3.2 — DTP 도메인 외 |
| 스토리지 고아 파일 GC(수집·압축) | 본 문서 §WU-C09 각주 — 무해, 후속 |
| 자산 소프트 삭제·휴지통 | 설계 §8 미기술 — 하드 삭제만 |
| `packages/cts/*`·`apps/cts/*` 재사용 import | 설계 D1 — 패턴만 계승, 코드·스키마 직접 재사용 금지 |

---

## DTP 잔여 갭 해소 검증·후속 해소 기록 (2026-12-20)

> [2026122002_DTP_REMAINING_GAPS_IMPLEMENTATION_PLAN.md](./2026122002_DTP_REMAINING_GAPS_IMPLEMENTATION_PLAN.md) Track A~I 구현 완료 보고 이후, 위임 없는 독립 검증으로 전 WU를 명세 대조하고 결함을 수정·후속 해소했다. 상세 기록은 해당 계획서 **§16**(§16.3 수정 4건·§16.4 계획 외 변경 판정·§16.5 e2e 검증·§16.8 후속 해소).

- **구현 검증 결과:** G1~G11(프리셋 매핑·명명 목록/각주·미주 시드 영속화·각주/미주 북 연속·Book MCP 7도구·상태 배지·수동 갱신 3종·Export Selected/Print/Package·Include Prefix 토글·공식 N/A 처분) 전부 명세대로 구현 확인. 중복 구현 0건, 엔진우선 위반 0건, "테스트만 통과할 수준" 구현 없음, `packages/layout-session` 수정은 후속 해소의 가산적 1건(`AgentAuditEntry` `book-edit` 변형)뿐.
- **검증 중 수정 4건:** ① `apps/dtp/pdf-gen` `output-job-worker.ts` 중복 JSDoc 정리 ② 북 패널 `closed` 배지 미렌더(InDesign 원형 §3.5 무아이콘) ③ `assertPresetFieldConflicts` 파라미터 협소화로 가짜 객체 조립 제거 ④ `apps/dtp/api/ENDPOINT.md` package 409/422 설명 정정.
- **계획 외 변경 판정 3건:** `layout-element` `page-engine.ts` dirty 가드 교정(동일 `_dirty` 플래그 부정 → 죽은 조건, Include Prefix 화면 반영에 필수), `pdf-renderer` `render-pdf.ts` 중간 산출물 UUID 파일명(동시 렌더 충돌 방지), `apps/dtp/layout` `print-book.ts` blob 다운로드 plain `fetch`(JSON 전용 `bigintFetch` 부적합) — 모두 타당.
- **후속 해소 2건(§16.8):** `book.*` MCP 도구 `intent`를 `book.apply` 인자(`BookApplyArgsSchema`)로 전달·idempotency 해시에 포함하고 성공 시 `book-edit` 감사 엔트리 발행(DTP `LogModule.BOOK`/`UPDATE`, `AgentAuditEntry` 가산 변형); 미사용 `BookAgentBridge.applyActiveDocument` 멤버 제거(활성 문서 교체는 `saveBookChangedDocs` 단일 경로).
- **게이트(최종):** `pnpm -r typecheck` GREEN · `pnpm -r --workspace-concurrency=1 test` exit 0(layout-element 1252, layout-editor 903, dtp-api 107, pdf-renderer 133, layout-session 88, dtp-dto 59, @publix/dto 42 등) · `prisma migrate status` up to date · CTS MCP e2e 49/49 · `git diff --check` clean.

---

> **문서 종결:** 본 계획서의 모든 WU가 각 완료 기준을 충족하고 부록 D 추적표가 GREEN이면, [2026121602_DTP_ARCHITECTURE_DESIGN.md](./2026121602_DTP_ARCHITECTURE_DESIGN.md)의 D1~D8·O1~O3가 구현 완료된 것으로 선언한다.
