# publix — 웹DTP 잔여 갭 완전 해소 구현 계획서 (그린필드 에이전트 실행 지침)

> **작성일:** 2026-12-20
> **상위 설계:** [2026121602_DTP_ARCHITECTURE_DESIGN.md](./2026121602_DTP_ARCHITECTURE_DESIGN.md) · [2026121601_BOOK_EXTENSION_DESIGN_AND_IMPLEMENTATION_PLAN.md](./2026121601_BOOK_EXTENSION_DESIGN_AND_IMPLEMENTATION_PLAN.md) §7
> **연관 문서:** [2026121801_DTP_IMPLEMENTATION_PLAN.md](./2026121801_DTP_IMPLEMENTATION_PLAN.md) (Phase B~D 완료, Phase E 미착수) · [2026122001_SPREAD_SLOT_SINGLE_SOURCE_DESIGN.md](./2026122001_SPREAD_SLOT_SINGLE_SOURCE_DESIGN.md)
> **준수 규칙:** 루트 `RULES.md`, `AGENTS.md`, `packages/layout-element/RULES.md`, `packages/layout-editor/docs/`
> **독자:** 웹DTP를 구현하는 그린필드 에이전트. **본 문서의 WU 하나를 읽으면 현재 문제점(코드 증거 포함) + InDesign 원형 근거 + 대상 파일 + 코드 계약 + 필수 테스트 + 검증 명령까지 모두 주어져 있어, 추가 질문 없이 구현을 착수·완료할 수 있어야 한다.**
> **범위:** 아래 7개 잔여 갭의 완전 해소 — ① `outputPresetUid` 프리셋 옵션 매핑 ② `continueAcrossBook` 명명 목록 시드 영속화 ③ Book MCP op 실행 연결 ④ 북 패널 문서 상태 배지 ⑤ 수동 갱신 커맨드(InDesign 3종) ⑥ BOOK §7.6 의도적 미구현 항목(Export Selected Documents to PDF · Print Book · Package Book · Merge Identically Named Layers · Endnotes 북 통합 · 각주 번호 북 연속 · 고급 스타일 동기화) ⑦ Include Prefix When Numbering Pages 토글.
> **진행 상태:** ✅ 구현 완료(2026-12-20) + ✅ **독립 검증·결함 수정 완료(2026-12-20, §16 검증 로그)** + ✅ **후속 해소 완료(§16.8: book.* intent 전달·감사, 미사용 브리지 멤버 정리)** — Track A~I 전 WU 구현 검증, 결함 4건 수정, 전 게이트 GREEN(전 워크스페이스 typecheck·test, layout-element 1252, layout-editor 903, dtp-api 107, pdf-renderer 133, e2e 49/49), CTS 무회귀 확정. 상세 기록은 [2026121601_BOOK_EXTENSION_DESIGN_AND_IMPLEMENTATION_PLAN.md](./2026121601_BOOK_EXTENSION_DESIGN_AND_IMPLEMENTATION_PLAN.md) §7.9.
> **하드 제약 1 — CTS 무회귀:** 웹CTS는 북을 사용하지 않는다. 공유 패키지(`layout-element`·`layout-editor`·`pdf-renderer`·`core`·`dto`)를 수정하는 모든 WU는 비-북 경로 byte-identical + §1.4 게이트를 완료 기준에 포함한다.
> **하드 제약 2 — `packages/layout-element` 사용자 사전 승인:** WU-B01·C01·C02·D01이 `layout-element`를 수정한다. **이 4개 WU는 하나의 승인 요청으로 일괄 승인받은 후 착수한다.** 승인 전 해당 WU 착수 금지. 승인 후 완료 시 반드시 `pnpm --filter layout-element build` 후 하위 패키지 타입체크·테스트(dist 게이트).

---

## 0. 이 문서의 위치와 사용법

### 0.1 문서 계층

| 문서 | 계층 |
| --- | --- |
| `2026121602_DTP_ARCHITECTURE_DESIGN.md` | 도메인 모델·권한·분리 전략 (Why/What) |
| `2026121601_BOOK_EXTENSION_DESIGN_AND_IMPLEMENTATION_PLAN.md` | 북 확장 원문 명세 (WU-01~27 완료, §7.6/§7.8에 유예 항목 기록) |
| `2026121801_DTP_IMPLEMENTATION_PLAN.md` | Phase B~E 실행 계획 (B~D 완료, E 미착수) |
| **본 문서** | 위 계획들이 "완료"로 선언한 뒤에도 남은 **7개 잔여 갭의 완전 해소** 실행 계획 |

**해소의 정의(본 문서 고정):** 각 항목은 ① **구현 완료**(기능이 동작하고 검증 게이트 GREEN) 또는 ② **공식 N/A 처분**(제품 문서 모델에 해당 개념이 없어 도입이 별도 설계 과제임을 근거와 함께 문서에 명시) 둘 중 하나로 종결된다. **무시·암묵 유기는 해소가 아니다.** 현재 상태의 `outputPresetUid`(저장만 되고 소비 0건)처럼 "저장하고 침묵"하는 것은 본 계획의 반려 사유다.

### 0.2 그린필드 에이전트 실행 수칙

1. **WU 단위로만 작업.** 선순 조건 위반 WU 착수 금지. 의존 DAG는 §9.
2. **대상 파일 외 수정 금지.** 각 WU의 「대상 파일」만 수정한다.
3. **원천 패턴 파일을 먼저 읽는다.** 각 WU의 「원천」 열의 파일은 착수 전 필독. **패턴은 계승하되 코드를 복사·import하지 않는다.**
4. **중복구현 금지(하드).** 각 WU의 「재사용 단일 소스」에 명시된 함수/타입을 반드시 재사용한다. 이미 export된 유틸리티를 재구현하는 WU는 반려다. 구현 전 `grep`/`glob`으로 기존 구현을 먼저 확인한다.
5. **승인 필요 작업(§0.3)은 사용자 승인 전 금지.**
6. **완료 기준 전부 충족.** `tsc --noEmit` GREEN + 지정 테스트 GREEN + 명세된 단언 누락 0건.

### 0.3 승인 필요 작업 (사용자 승인 전 금지)

| 작업 | WU |
| --- | --- |
| `packages/layout-element/` 수정 전체 (북 시드 영속화 타입 + 각주 북 연속 엔진 + Include Prefix 토글 엔진) — **1회 일괄 승인** | WU-B01, WU-C01, WU-C02, WU-D01 |
| 신규 의존성 추가(ZIP 생성 라이브러리, 권장 `jszip` — 순수 JS, 네이티브 의존 없음) + `pnpm install` | WU-F05 |
| Prisma 마이그레이션 실제 DB 적용(`db:migrate`) | WU-B02 |
| `git commit` | 전체 (명시 요청 시만) |

자동 수행 가능: 파일 읽기, `tsc --noEmit`, 단일 테스트 파일, `prisma validate`/`prisma generate`(마이그레이션 제외), `layout-element build`(승인된 엔진 변경 후 dist 게이트).

---

## 1. 공통 준수 규칙

### 1.1 엔진우선 · 단일소스 원칙 확정 (layout-element 문서 기준 — 전 WU 적용)

아래는 `packages/layout-element`의 공식 문서에서 재확정한 원칙이다. 본 계획의 모든 신규 로직 위치 판정의 **단일 기준**이다.

**판별 규칙 (layout-element/AGENTS.md "Single-Source Invariants"):**

> 새 코드에서 mm 계산·배치·판정 로직을 작성할 때, 그 함수가 **DOM 없이 Node.js에서 실행되고 있지 않다면** 엔진-우선 원칙 위반이다. 위치는 `src/engine/`이어야 하고, DOM 엘리먼트는 그 결과를 표시만 한다.

**핵심 문구 (원문 인용):**

| 원칙 | 근거 |
| --- | --- |
| "엔진 트리가 모든 레이아웃 계산의 단일 진실 공급원. DOM 요소는 결과를 표시와 WYSIWYG 편집을 위해 소비만 한다" | `packages/layout-element/docs/ENGINE.md` §11 "엔진 우선 원칙" |
| "엔진은 DOM을 참조하지 않는다. 엔진은 순수 데이터만 다룬다" / "엔진이 단일 소스 오브 트루스" | `packages/layout-element/RULES.md` §3.0·§3.1 |
| "엔진은 PDF·인쇄물·화면이 동일한 데이터를 유지하게 하는 단일 소스다. 이를 깨는 모든 이중 소스는 화면과 출력의 어긋남으로 돌아온다" | `packages/layout-element/AGENTS.md` "Single-Source Invariants (Engine = Truth for PDF/Print Parity)" |
| "공유 메커니즘 목록을 단일 소스로 유지한다… 한쪽에서 찾은 결함은 공유 지점에서 고친다… 코어·어댑터·스펙을 같은 변경에서 맞춘다" | `packages/layout-element/RULES.md` §2.13 (S-MECH) |
| "각주 본문은 `DocumentEngine._data.footnotes`가 단일 소스. 본문 변경은 `DocumentEngine.updateFootnoteBody`가 유일 경로" | `packages/layout-element/RULES.md` §2.14 (A-1) |

**본 계획에의 적용 (전 WU 공통 완료 기준):**

1. **번호 계산**은 오직 `resolveBookNumbering`(엔진)을 통해 얻는다. UI/패널/커맨드에서 페이지·챕터 번호를 재계산하지 않는다(WU-E04).
2. **명명 목록 시드 계산**은 `computeBlockListMarkersWithState`/`getFinalNamedListStates`(엔진)를 재사용한다. 편집기는 주입·영속화만 한다(WU-B05).
3. **각주/미주 번호 계산**은 `computeDocumentNoteNumbers`의 시그니처를 확장해서 재사용한다. 새 번호 계산기를 만들지 않는다(WU-C01).
4. **페이지 접두사 결합**은 `formatBookNumber`(`book-numbering.ts` — 유일한 결합 지점)만 수정한다. TOC/색인/상호참조는 이미 포맷된 라벨을 소비하므로 자동으로 따른다(WU-D01).
5. **PDF 렌더링**은 `extractPostData`/`generateBookPdf`가 이미 소유한다. PDF-gen은 저장 문서를 렌더만 한다(북 전역 갱신 없음 — BOOK §7.4 책임 경계 유지).
6. **북 배치·커밋·저장소 역쓰기는 편집기 책임**(`EditManager`/`layout-editor`/어댑터). 엔진은 순수 계산만(BOOK §7.4 레이어 책임 경계).

### 1.2 RULES.md 매핑 (위반 시 즉시 반려)

| 규칙 | 요구 |
| --- | --- |
| `RULES.md#code-standards` | `strict`, `any` 금지, 명시적 반환 타입, type-first, arrow-first, `exactOptionalPropertyTypes` 조건부 스프레드, `console.*` 금지, 매직넘버 상수 추출 |
| `RULES.md#dto` | 요청 Zod/응답 타입은 `@publix/dtp-dto`(DTP 도메인)·`@publix/dto`(중립) 단일 소스, `z.infer`만, `.strict()` 유지 |
| `RULES.md#logger` | `createLogger('ContextName')` |
| `RULES.md#bigint-json` | `bytes` 필드 경로 `bigintJson` |
| `RULES.md#ui` | UI 프리미티브는 `@publix/ui`만 |
| `RULES.md#contract-compliance` | 엔드포인트 완성 전 ENDPOINT.md 대조 |

### 1.3 승인 없이 수정 금지인 패키지

- `packages/layout-session` — **수정 0건** (본 계획의 MCP 트랙은 포트/설정 주입만 — §7.4 WU-H01 근거 참조).
- `apps/cts/*`, `packages/cts/*` — Tier 0 읽기 전용.

### 1.4 CTS 무회귀 게이트 (공유 패키지를 수정한 모든 WU의 완료 기준에 포함)

```bash
# layout-element를 수정한 WU (B01, C01, C02, D01) 완료 시:
pnpm --filter layout-element build
pnpm --filter layout-element exec vitest run        # 전체 회귀 — 비-북 byte-identical 포함
pnpm --filter layout-editor exec tsc --noEmit && pnpm --filter layout-editor exec vitest run
pnpm --filter @publix/pdf-renderer exec tsc --noEmit && pnpm --filter @publix/pdf-renderer exec vitest run
pnpm --filter @publix/cts-pdf-gen exec vitest run    # 9/9
pnpm --filter @publix/cts-api exec tsc --noEmit && pnpm --filter @publix/cts-layout exec tsc --noEmit
pnpm --filter @publix/dtp-dto exec tsc --noEmit && pnpm --filter @publix/dtp-dto exec vitest run   # dto 수정 WU

# packages/dto를 수정한 WU (H01) 완료 시 추가:
pnpm --filter @publix/dto exec vitest run
pnpm --filter @publix/cts-dto exec tsc --noEmit

# Phase 종결 시(§13 WU-I01 전):
pnpm test:e2e                                        # CTS MCP e2e 기준선 49/49
```

하나라도 RED이면 해당 WU는 완료될 수 없다 — 원복하거나 옵셔널/게이트 방식으로 재구현한다.

### 1.5 비-북 byte-identity 원칙

`layout-element`에 추가하는 모든 신규 필드는 **omit-when-default** 직렬화를 유지한다:
- `BookDocumentEntry.cachedListSeeds`/`cachedNoteSeeds` — omit-when-empty (WU-B01)
- `FootnoteOptions.continueAcrossBook`/`EndnoteOptions.continueAcrossBook` — omit-when-false (WU-C01)
- `BookDocumentNumberingOverride.includePrefixInPageNumbers` — omit-when-true(기본값 `true`, WU-D01)

기존 문서(신규 필드 없음)의 직렬화·렌더 결과는 바이트 단위로 무변경이어야 한다. 관련 골든 테스트(`long-doc-byte-identity.test.ts`)가 깨지면 반려다.

---

## 2. 현재 문제점 상세 (2026-12-20 코드 검증 — 전 수 실사)

### 2.1 `outputPresetUid` 프리셋 옵션 매핑 부재

- `OutputPreset`(`packages/dtp/db/prisma/schema.prisma:508-526`)는 CTS `OutputInfo`와 필드 단위 동일: `enablePdf`·`enablePressPdf`·`enableTiff`·`enableCropMarks`·`enableBleedMarks`·`pdfTarget`·`pressPdfTarget`·`tiffTarget`.
- `document.service.exportPdf`(`apps/dtp/api/.../document.service.ts:465-514`)와 `book.service.exportPdf`(`:799-851`)는 `outputPresetUid`의 **소유권만 검증하고 저장**한다. 프리셋 본문을 읽지 않는다.
- `output-job-worker.ts`의 `ClaimedRow`/`RETURNING`(`apps/dtp/pdf-gen/.../output-job-worker.ts:25-45, 97`)에 `output_preset_uid`가 **아예 없다**. `extractOutputOptions`(`:116-154`)는 `job.options`의 `printMarks`·`outputMode`만 파싱한다.
- 결과: **프리셋 8개 행동 필드 전부가 침묵 무시**된다. 사용자가 프리셋으로 재단선/도련선을 설정해도 출력에 반영되지 않는다.
- CTS 원형(`apps/cts/pdf-gen`): `press.ts:17-29`가 `enableCropMarks`/`enableBleedMarks`를 `printMarks`로 매핑, `enablePressPdf`→`press.ts:35`, `enablePdf`→`pdf.ts:40`(외부 Ghostscript `/ebook` sRGB), `enableTiff`→`tiff.ts:392`(외부 gs/magick 1200dpi). FTP 전송은 CTS에서도 "not yet implemented" 로그 스킵. 프리셋의 press/TIFF 상호배타는 CTS 문서에만 존재하고 서비스 검증은 없다.
- 공유 렌더러 능력 경계: `@publix/pdf-renderer`는 `PrintMarksOptions{cropMarks,bleedMarks}` + `outputMode('pages'|'spreads')`만 지원. **dpi/JPEG 품질/colorSpace/다운샘플링/TIFF 노브는 존재하지 않는다.** 화면용 RGB PDF 변환은 공유 렌더러가 아니라 CTS의 외부 GS 파이프라인에만 있다. `@publix/imaging`은 TIFF **인코더가 없다**(외부 gs/magick 래핑만).
- `Edition.outputPresetUid`(`schema.prisma:373`)·`Document`의 프리셋 포인터도 소비처가 없다(기본값 미적용).
- DTP 스토리지 `file-types.ts`에 tiff/package 타입 없음(5종뿐).

### 2.2 `continueAcrossBook` 명명 목록 시드 미영속화

- 편집기 화면의 시드 주입은 `layout-editor.tsx`의 `bookListSeedsCacheRef`(`:3898-3943`) **세션 내 런타임 캐시**가 유일하다. 선행 문서를 방문하지 않고 뒤 문서를 직접 열면 화면의 명명 목록 번호가 1부터 시작하고, 호스트 라우트 리마운트 시 전파되지 않는다(BOOK §7.8 조정 표에 명시된 유예).
- `BookDocumentEntry`(`packages/layout-element/src/types/layout/book.type.ts:69-91`)에 `cachedListSeeds` 필드가 **없다**. `book-normalize.ts`(`:79-88`)는 `cachedPageRange`만 보존한다.
- DTO(`packages/dtp/dto/.../book.schema.ts:68-72` UpdateBookDocumentSchema)·DB(`BookDocument` 모델)·`book.service.updateDocument`(`:505-579`)·`api-book-adapter.ts toBookData/saveBook` 전 계층에 시드 필드가 없다.
- PDF 출력은 `generateBookPdf`가 `extractPostData.finalNamedListStates`를 문서별로 체인(`generate-book-pdf.ts:170-232`)하므로 **항상 정확하다** — 갭은 화면·영속화뿐이다. 영속화 시 화면도 PDF와 동일해진다.

### 2.3 Book MCP op 실행 연결 부재

- `BookOpSchema`(`packages/dto/src/agent/book-op.schema.ts:113-129`)와 테스트만 존재하고, `book.*` op 문자열은 DTP MCP 카탈로그/핸들러 어디에서도 참조되지 않는다. BOOK WU-17은 DTO만 완료했다.
- MCP 문서 op 흐름은 `catalog → registerEditorCatalogTools → forwardOps → forward → hub.request(cmd.apply) → LayoutSessionClient → LayoutAgentExecutor.executeApply → applyLayoutOps`로 완결되어 있으나, `executeApply`는 `LayoutOpSchema.array()`만 파싱(`layout-agent-executor.ts:275`)하고 `applyLayoutOps` 스위치는 `LayoutOp` 변형만 처리한다. **`BookOp`는 `cmd.apply`로 전달되면 `OP_INVALID`로 거부된다.**
- `RemoteEditorCatalogEntry.spec`는 `EditorToolSpec`(op|doc.get|summary|thread.get|batch|undo)만 허용 — `book` kind가 없어 카탈로그로는 북 도구를 표현할 수 없다. 유일 무수정 등록점은 `McpServerConfig.extraRegistrars`(WU-H03).
- **DTP 편집기가 WS 세션을 아예 열지 않는다**: `apps/dtp/layout/.../editor.$documentUid.tsx:262-268`는 `layoutSessionLayoutUid`를 전달하지 않는다(CTS는 `{-$uid}.tsx:833`에서 전달). 활성 세션 자체가 없어서 북 도구가 도달할 에디터가 현재 없다.
- 스코프 함정: `forward`(`tool-utils.ts:172-193`)는 `req.op === "cmd.apply"`만 `layout:write`로 게이트한다. 신규 `book.apply` op를 `forward`로 보내면 read로 취급되므로 등록기에서 `assertAgentScope(ctx.agent, "layout:write")`를 **명시 호출**해야 한다(`place-gun.tools.ts:43-44` 패턴).

### 2.4 북 패널 문서 상태 배지 — open/missing만 존재

- `book-pane.tsx`의 `data-book-doc-status`는 `"open"|"missing"` 두 값뿐(`:334-353`). InDesign의 `in use`(타 사용자 잠금)/`modified`(북이 닫힌 동안 편집됨)가 없다.
- **데이터는 API에 이미 있다**: `BookDocumentItemResponse`(`book.response.ts:23-36`)가 `isLock`·`lockUserUid`·`lockUserName`·`lockExpiresAt`·`version`을 포함한다. 그러나 `api-book-adapter.ts toBookData`(`:29-42`)가 `id/title/sourceRef/numbering/cachedPageRange`만 매핑하고 **잠금/버전을 전부 버린다**.
- `modified` 판정에 필요한 타임스탬프는 DB에 있다(`Document.updatedAt`·`BookDocument.updatedAt` — 둘 다 Prisma `@updatedAt` 자동 관리)지만 **DTO에 노출되지 않는다**.
- InDesign 규칙 중 "missing 문서부터 책 끝까지 페이지 범위 `?`" 전파 규칙의 현재 구현 여부는 WU-E03에서 확인·보정한다.

### 2.5 수동 갱신 커맨드 — 2개(번호 갱신/북 전체 갱신)뿐, InDesign 3종 아님

- 현재 북 패널 버튼: `번호 갱신`(`book-pane.tsx:201-207` — `notifyNumberingChanged`+`notifyChanged`만 발화) + `북 전체 갱신`(`:177-199` — `processBookDocuments`+`saveBookChangedDocs`).
- InDesign Book 패널 **Update Numbering** 메뉴의 3종 — `Update All Numbers` / `Update Page & Section Numbers` / `Update Chapter & Paragraph Numbers` — 과 대응되지 않는다(§3.1 원형 참조).
- 본 제품은 번호가 **파생 계산**(저장 아님)이므로 "갱신"의 실체는 ①런타임 컨텍스트 재계산 + ②파생 캐시(`cachedPageRange`·시드) 영속 갱신이다. 이 차이를 WU-E04의 설계에 반영한다.

### 2.6 BOOK §7.6 의도적 미구현 항목 — 현재 상태

| 항목 | 현재 상태 | 본 계획의 처분 |
| --- | --- | --- |
| Export Selected Documents to PDF | 미구현(`OutputJob` 서브셋 개념 부재, `exportPdfOptionsSchema`가 `.strict()`로 `printMarks`/`outputMode`만 허용) | **구현** (Track F) |
| Print Book / Print Selected Documents | 미구현(인쇄 직접 경로 부재) | **웹 등가 구현** (WU-F04) |
| Package Book for Handoff | 미구현(패키지 개념 부재) | **구현** (WU-F05) |
| Merge Identically Named Layers On Export | 미구현 — z-index 기반, 레이어 모델 부재 | **공식 N/A 처분** (WU-G01) |
| Endnotes 북 통합 | InDesign도 미지원 — 문서 단위 유지 | **번호 연속을 제품 확장으로 구현** (Track C; 스토리는 문서 단위 유지) |
| 각주 번호 북 연속 | InDesign도 미지원 — 문서 단위 유지, "후속 설계"로 유예 | **구현** (Track C) |
| 고급 스타일 동기화(Object/Table/Cell 스타일·Trap Presets·Conditional Text·Text Variables·Smart Match Style Groups) | 미구현 — 모델 무개념 | **공식 N/A 처분** (WU-G01) |

### 2.7 Include Prefix When Numbering Pages 토글 미도입

- `pageNumberPrefix`는 `book-numbering.ts:218-221`의 `formatBookNumber`에서 **항상** 라벨에 결합되고, TOC/색인/상호참조/북 패널은 포맷된 라벨을 그대로 소비하므로 전면에 항상 접두사가 붙는다(WU-D01의 구조적 이점).
- InDesign은 접두사 포함 여부를 문서별 토글(`Include Prefix When Numbering Pages`, 기본 ON)로 제어한다(§3.1). 현재 제품에는 토글이 없다.

---

## 3. InDesign 원형 조사 (2026-12-20 재조사 — 구현 목표의 근거)

> 출처: Adobe Helpx(2026 현행·2021 아카이브)·CreativePro·Adobe Community. URL은 검증 시점 유효.

### 3.1 번호 갱신 커맨드 3종 + 자동 갱신 토글

- Book 패널 메뉴 **Update Numbering → `Update All Numbers` / `Update Page & Section Numbers` / `Update Chapter & Paragraph Numbers`** 3종.
  https://helpx.adobe.com/indesign/desktop/create-and-organize-pages/page-numbers-chapters-and-sections/manage-book-page-numbering.html
- `Update All Numbers` = "page numbers, chapter numbers and paragraph numbers" 전부. `Update Chapter & Paragraph Numbers` = 챕터 번호 + 문단(명명 목록) 번호만(페이지 번호 제외). `Update Page & Section Numbers` = 리페지네이션(북 패널 범위 포함).
  https://www.indesignjs.de/extendscriptAPI/indesign12/Book.html (`updateAllNumbers`, `updateChapterAndParagraphNumbers`, `repaginate()`)
- **"Automatically Update Page & Section Numbers" 토글은 페이지·섹션 번호만 자동 갱신**한다. 챕터·문단 번호는 토글과 무관하게 항상 수동 커맨드가 필요하다(문서 추가/삭제/재정렬 시 자동 갱신되는 것은 페이지 번호뿐 — `automaticPagination`).
- `Update All Numbers`는 상호참조를 갱신하지 않는다. 상호참조는 별도 메뉴 **`Update All Cross-References`**(북 전체 스코프, 미해결 알림)다.
  https://helpx.adobe.com/uk/indesign/using/cross-references.html
- 연속 문단 번호(리스트)는 리스트 정의의 `Continue Numbers Across Stories` + `Continue Numbers From Previous Document In Book` 플래그 + 동기화 후 Update Numbering으로 확정된다.
  https://helpx.adobe.com/indesign/desktop/create-and-organize-pages/page-numbers-chapters-and-sections/use-sequential-paragraph-numbering.html

### 3.2 Section Prefix + Include Prefix When Numbering Pages

- 토글 ON → 접두사가 **인쇄 페이지(자동 페이지 번호)·TOC·색인**에 나타난다(예: `A–16`). OFF → InDesign UI(페이지 패널)에는 표시되지만 **인쇄물·TOC·색인에서는 숨겨진다**.
  https://helpx.adobe.com/ie/indesign/using/numbering-pages-chapters-sections.html
- 점프 라인("Cont'd on page…") 등 자동 페이지 번호 마커도 토글을 따른다(불필요한 `A16` 트러블슈팅 문서로 확인).
- 접두사는 **8자 제한**, 스페이스바 공백 불가(고정폭 공백 사용), `+`/`,` 금지.
- 챕터 번호는 색인·TOC의 접두사로 쓸 수 없다(반드시 섹션 접두사).
- 북 패널 페이지 범위의 접두사 표기는 문서의 Include Prefix 선택을 따른다는 2차 근거(Adobe Community).
- **상호참조에 대한 접두사 포함 여부는 Adobe가 문서화하지 않았다** — 본 계획은 엔진 단일 라벨 정책(아래 WU-D01)으로 자체 확정하고 문서에 편차를 명시한다.

### 3.3 각주/미주 번호 — 문서(스토리) 스코프, 북 연속 없음

- 각주 옵션: `Style`·`Start At`·`Restart Numbering Every(Page/Spread/Section)`·`Show Prefix/Suffix In`. **"Document" 재시작 옵션은 없고 북 연속 옵션도 없다.** "Footnote numbering is not continued across documents in a book" — Adobe가 한 페이지에서 3회 명시.
  https://helpx.adobe.com/uk/indesign/using/footnotes.html
- 각주 번호는 **스토리 단위로 재시작**(스레딩으로만 연속), `Start At`도 스토리 단위.
- 미주 옵션: `Style`·`Start At`·`Mode(Continuous / Restart Every Story)`·`Scope(Story/Document)`. **"Endnote numbering is not continued across documents in a book"** — 명시. 미주 프레임은 타 스토리와 스레딩 불가(북 수집이 구조적으로 불가능한 근거).
  https://helpx.adobe.com/indesign/using/endnotes.html
- CreativePro 독립 확인: "InDesign's endnotes feature is not integrated with the book feature… no way to place them all at the end of the book."
  https://creativepro.com/working-with-endnotes/
- **본 계획의 확장 결정:** 각주/미주 **번호의 북 전역 연속**을 InDesign에는 없는 제품 확장으로 구현한다(Track C). 미주 **스토리는 문서 단위를 유지**(수집/이동 없음 — 번호 연속만).

### 3.4 Export Selected Documents to PDF / Print / Package

- **선택 기준:** 문서 미선택 → `Export Book to PDF`/`Print Book`/`Package Book`; 선택 → `Export Selected Documents to PDF`/`Print Selected Documents`/`Package Selected Documents`. 선택은 북 패널에서 행 클릭, 빈 곳 클릭으로 전체 해제.
  https://helpx.adobe.com/indesign/desktop/print/print-production-and-file-creation/print-or-export-book-files.html
- **단일 PDF**(문서별 PDF 아님). 페이지 범위 입력 불가(문서 단위만).
- **서브셋도 페이지 번호는 책 배번(북 연속 번호)을 유지** — 재시작 옵션은 어디에도 없다. 챕터의 북 범위가 169–183이면 단독 출력에도 표지 folio는 169–183. "1부터"는 문서 번호 설정 변경으로만 가능(Adobe Community). Peter Kahrel의 `First folio in each document is 1` 스크립트가 옵트인으로 존재하는 것 자체가 기본 동작이 북 배번 유지임의 방증.
  https://community.adobe.com/questions-671/remove-page-numbering-for-book-files-when-pdf-ing-individual-files-879612
- **Print Book:** 표준 인쇄 대화상자를 열고 전체/선택 문서를 하나의 연속 인쇄 작업으로 북 패널 순서대로 출력. 인쇄 설정은 북 전체에 일괄 적용, Page Range 불가.
- **Package Book for Handoff:** 패키지 폴더 = INDD 문서들 + `.indb` 북 파일 + `Document Fonts/` + `Links/`(공유 폴더 1개씩) + 텍스트 보고서(`Instructions.txt` — 연락처·폰트 목록·링크 목록·잉크·인쇄 설정). **동일 폰트/링크는 1회만 복사**(중복 제거). 동일 파일명 충돌 시 숫자 접미사로 리네임·재연결(2차 근거). 선택 항목: IDML, PDF(Print).
  https://helpx.adobe.com/uk/indesign/using/preflighting-files-handoff.html
- **Merge Identically Named Layers On Export:** 북 패널 토글. ON → 같은 이름 레이어가 PDF에서 하나의 레이어로 병합(Acrobat 레이어 창에 북 이름 아래 1회 표기). 대소문자 구분. `Create Acrobat Layers`(PDF 1.5+) 전제. — **본 제품은 z-index 모델로 레이어 개념이 없어 N/A 처분한다(WU-G01).**

### 3.5 북 패널 상태 아이콘

- 4 상태 + 닫힘(무아이콘): `open`(열람 중) / `missing`(이동·이름변경·삭제 — 링크 단절) / `modified`(**북이 닫힌 동안 문서가 편집되었거나 페이지/섹션 번호가 변경됨**) / `in use`(관리 워크플로에서 타 사용자가 열람 — 잠금).
  https://helpx.adobe.com/ie/indesign/using/creating-book-files.html
- **missing 문서 위치부터 책 끝까지 페이지 범위가 `?`로 표시**된다(해당 행만이 아님). missing/in use 문서가 있으면 번호 갱신 전 해소 필요.

### 3.6 북 동기화 옵션(참고 — 고급 항목 N/A 근거)

- InDesign 동기화 카테고리 13종: Paragraph/Character/**Object/Table/Cell**/TOC Styles, Swatches, Parent Pages, Trap Presets, Numbered Lists, **Text Variables**, Cross-Reference Formats, **Conditional Text**.
  https://helpx.adobe.com/ie/indesign/using/creating-book-files.html
- Smart Match Style Groups: 그룹 이동된 유니크 이름 스타일의 중복 방지(ON → 그룹 경로로 이동, OFF → 그룹 내 2번째 인스턴스 생성, 동명 중복 시 OFF 동작).
- 본 제품 문서 모델에는 **객체/표/셀 스타일 레지스트리, 트랩 프리셋, 조건부 텍스트, 사용자 정의 텍스트 변수, 스타일 그룹 개념이 없다**(명명 스타일=문단/글자만, 표 스타일은 `TableData` 필드 수준) → WU-G01 공식 N/A.

---

## 4. 구현 목표 확정 (항목별 목표 동작)

| # | 항목 | 목표 동작 (완료 시 이렇게 된다) |
| --- | --- | --- |
| G1 | 프리셋 매핑 | 문서/북 출력 요청이 `outputPresetUid`(요청 우선, 없으면 Edition/Document 기본값)을 **생성 시점에 해석**해 `job.options`에 반영한다. 프리셋의 `enableCropMarks`/`enableBleedMarks` → `printMarks`로 출력에 실제 반영. DTP 파이프라인이 지원하지 않는 프리셋 필드(`enableTiff`, `enablePdf`, `type:'FTP'` 타깃)는 **침묵 무시하지 않고 생성 시점 422 `PRESET_OPTION_UNSUPPORTED`(필드 목록 포함)** 로 명시 거부. 프리셋 생성/수정에서 press/TIFF 동시 true → 422. `target.filename`은 다운로드 `Content-Disposition` 파일명으로 사용. |
| G2 | 명명 목록 시드 영속화 | `BookDocumentEntry.cachedListSeeds`가 엔진 타입→normalize→DB→DTO→API PATCH→REST 어댑터 diff→`.pubxbook`까지 전 계층을 round-trip. 편집기는 세션 캐시 대신 **영속 시드를 우선** 주입(세션 라이브 상태가 더 최신이면 병합). 선행 문서 미방문 직접 진입·라우트 리마운트에서도 화면 목록 번호가 북 전역 연속. |
| G3 | 각주/미주 북 연속(확장) | 문서 옵션 `continueAcrossBook`(각주/미주 각각, 기본 false)이 true면 해당 문서부터 번호가 선행 문서의 최종 번호에 이어진다(각주는 문서 내 스토리 재시작 억제 + 문서 전역 단일 카운터, 미주는 Continuous 모드 시작값만 이어받음). 화면·PDF·`.pubxbook` 전부 동일 결과(엔진 단일 소스). 최종 상태는 `cachedNoteSeeds`로 영속화(G2 인프라 재사용). |
| G4 | Book MCP | DTP MCP 서버에 `book.addDocument` 등 7개 도구가 등록되고, 활성 편집 세션(DTP 호스트가 이제 WS 세션을 엶)에 대해 실행된다. 매니페스트 op는 `BookHostAdapter.saveBook` 경유, `synchronize`/`updateAll`은 기존 편집기 파이프라인(`synchronizeBook`/`processBookDocuments`+`saveBookChangedDocs`)을 그대로 재사용. `layout-session` 수정 0건. 북 `version` 낙관 검증(409). |
| G5 | 상태 배지 | 북 패널 행에 `open`/`missing`/`in use`(타 사용자 잠금 + 사용자명 툴팁)/`modified`(문서 최종 저장 > 북 엔트리 최종 갱신) 배지. missing 행부터 책 끝까지 페이지 범위 `?`. 상태 판정은 단일 순수 함수. |
| G6 | 수동 갱신 3종 | 북 패널 "번호 갱신"이 InDesign 3종 커맨드로 분화: `전체 번호 갱신` / `페이지·섹션 번호 갱신` / `챕터·문단 번호 갱신`. 공용 오케스트레이터가 엔진 재계산 + 파생 캐시(`cachedPageRange`·시드) 영속 갱신을 수행하고 스코프별 보고. "북 전체 갱신"(TOC·색인·xref)은 유지(별도 커맨드). |
| G7 | Export Selected | 북 패널에서 문서 다중 선택 후 "선택 문서 PDF 내보내기" → `documentUids`가 Job에 전달 → PDF는 **서브셋만 렌더하되 배번은 전체 북 기준 유지**(제외 문서의 링크/아웃라인은 방출 제외). |
| G8 | Print | "인쇄" 버튼: 서브셋 지정 가능한 출력 Job 완료 후 PDF blob을 브라우저 인쇄 다이얼로그로 전달(숨은 iframe print). 서버→프린터 직접 출력은 범위 외(IPP/드라이버 인프라 필요 — 문서화). |
| G9 | Package | "패키지 내보내기": `BOOK_PACKAGE` Job이 `.zip`(book.pubxbook + chapters/*.pubx + fonts/(중복 제거) + assets/(원본, 중복 제거) + Instructions.txt)를 생성, 다운로드 제공. |
| G10 | Include Prefix 토글 | 문서 번호 다이얼로그에 "페이지 번호에 접두사 포함"(기본 ON) 체크박스. OFF 시 엔진 `formatBookNumber`가 접두사를 라벨에서 제외 → TOC·색인·상호참조·패널·PDF 전부 자동 일괄 적용(단일 결합 지점). |
| G11 | N/A 처분 | Merge Identically Named Layers + 고급 스타일 동기화 6종(객체/표/셀 스타일, 트랩 프리셋, 조건부 텍스트, 사용자 정의 텍스트 변수, Smart Match Style Groups) — 모델 무개념 근거와 함께 §7.6 표를 "공식 N/A"로 갱신. 각 항목이 "미구현(방치)"이 아니라 "N/A 확정(문서화됨)"으로 종결. |

---

## 5. WU 분해 — Track A: 출력 프리셋 매핑

### WU-A01: 프리셋 해석 순수 함수 + 에러코드 (dtp-dto + core)

- **목표:** 프리셋 필드 → 지원 옵션 매핑과 미지원 필드 명시 거부의 단일 소스가 `@publix/dtp-dto`에 생긴다.
- **선순 조건:** 없음.
- **원천 패턴:** `packages/dtp/dto/src/output-job/output-job.schema.ts`(strict 스키마), `packages/cts/dto/src/output-info/output-info.schema.ts`(타깃 형상), `packages/core/src/lib/error-codes.ts`(등록 방식 — DTP 그룹 추가만).
- **대상 파일:**
  - `[CREATE]` `packages/dtp/dto/src/output-job/preset-resolution.ts` + `preset-resolution.test.ts`
  - `[MODIFY]` `packages/dtp/dto/src/output-job/output-job.schema.ts` — `exportPdfOptionsSchema`에 `resolvedFromPresetUid?: z.string().uuid()` 추가(메타데이터, `.strict()` 유지)
  - `[MODIFY]` `packages/dtp/dto/src/index.ts` — 배럴 export
  - `[MODIFY]` `packages/core/src/lib/error-codes.ts` — `PRESET_OPTION_UNSUPPORTED`(422, "이 출력 프리셋의 다음 옵션은 아직 지원하지 않습니다")·`PRESET_OPTION_CONFLICT`(422, press/TIFF 동시 활성) 등록(신규 코드만 — 기존 무변경, §1.4 Tier 1)
- **구현 명세:**
  1. `resolveOutputPresetOptions(preset: OutputPresetResponse, options?: ExportPdfOptionsDto): ResolvedOutputOptions` — 순수 함수. 규칙:
     - `printMarks`: `options.printMarks`가 명시되면 요청이 우선. 아니면 `preset.enableCropMarks`/`enableBleedMarks` 중 `true`인 것만 조건부 스프레드로 방출(`{...(preset.enableCropMarks && { cropMarks: true }), ...}`). 둘 다 false면 미방출.
     - `outputMode`: 요청만 통과(프리셋에는 해당 필드가 없음 — CTS 원형과 동일).
     - `resolvedFromPresetUid: preset.uid` 방출.
  2. `findUnsupportedPresetFields(preset: OutputPresetResponse): string[]` — DTP 파이프라인이 지원하지 않는 활성 필드 반환: `enableTiff === true` → `'enableTiff'`, `enablePdf === true` → `'enablePdf'`, 세 타깃 중 `type === 'FTP'` → `'ftpDelivery'`. (`enablePressPdf`는 DTP가 기본으로 press PDF(CMYK 벡터)만 생산하므로 지원 상태로 본다 — 출력 자체가 요청으로 명시되기 때문.)
  3. `assertPresetFieldConflicts(preset)` — `enablePressPdf && enableTiff` → `PRESET_OPTION_CONFLICT`(CTS 문서화 의미론의 첫 서버측 강제).
- **필수 테스트(단언):** 프리셋 marks→options 매핑(양쪽 true/한쪽만/둘 다 false/요청 우선), 미지원 필드 나열(`enableTiff`·`enablePdf`·FTP), 충돌 감지, strict 스키마 round-trip.
- **검증 명령:** `pnpm --filter @publix/dtp-dto exec tsc --noEmit && pnpm --filter @publix/dtp-dto exec vitest run src/output-job/preset-resolution.test.ts` + core 게이트(`pnpm --filter @publix/core exec vitest run`, `@publix/cts-dto`·`@publix/cts-api` tsc).
- **완료 기준:** [ ] 타입체크·테스트 GREEN [ ] 기존 에러코드·메시지 무변경(§1.6 Tier 1) [ ] CTS 소비자 tsc GREEN.

### WU-A02: API — 프리셋 해석 적용 + 기본 프리셋 해석

- **목표:** 문서/북 출력 생성 시점에 프리셋이 해석되어 `job.options`에 반영되고, 미지원 필드는 422로 명시 거부된다.
- **선순 조건:** WU-A01.
- **원천 패턴:** `document.service.ts exportPdf`(`:465-514`), `book.service.ts exportPdf`(`:799-851`), `assertOutputPresetOwnership`(재사용 — 소유권 검증 유지).
- **대상 파일:**
  - `[MODIFY]` `apps/dtp/api/src/modules/document/document.service.ts` — `exportPdf`
  - `[MODIFY]` `apps/dtp/api/src/modules/book/book.service.ts` — `exportPdf`
  - `[MODIFY]` 각 `.test.ts` — 프리셋 해석 케이스
- **구현 명세:**
  1. 유효 프리셋 결정: `dto.outputPresetUid` → 없으면 `edition.outputPresetUid`(문서 출력은 `document.outputPresetUid`가 있으면 그것, 없으면 edition) → 둘 다 없으면 프리셋 해석 없이 요청 `options`만. 소유권 검증은 유효 프리셋에 모두 적용.
  2. 프리셋 로드 후: `assertPresetFieldConflicts` → 422 `PRESET_OPTION_CONFLICT`. `findUnsupportedPresetFields` 비어있지 않으면 → 422 `PRESET_OPTION_UNSUPPORTED`(message에 필드 목록).
  3. `resolveOutputPresetOptions` 결과를 `job.options`에 저장(요청 `options`와 병합 — 함수가 우선순위 처리). `outputPresetUid`는 기존대로 저장.
  4. 감사 로그 `after`에 `resolvedPresetUid` 포함.
- **필수 테스트:** 프리셋 marks가 job.options에 반영(소유 프리셋), 타 업체 프리셋 403/404 유지, `enableTiff` 프리셋 → 422 `PRESET_OPTION_UNSUPPORTED`(message에 'enableTiff'), FTP 타깃 → 422, 요청 printMarks가 프리셋보다 우선, edition 기본 프리셋 자동 적용, 프리셋 없는 요청 무변경(기존 테스트 회귀).
- **검증 명령:** `pnpm --filter @publix/dtp-api exec tsc --noEmit && pnpm --filter @publix/dtp-api exec vitest run src/modules/document/ src/modules/book/`.
- **완료 기준:** [ ] 테스트 GREEN [ ] 워커는 무변경(이미 options를 소비) — 다만 A03에서 종단 확인.

### WU-A03: 다운로드 파일명 + ENDPOINT.md

- **목표:** 프리셋 타깃 `filename`이 다운로드 응답의 `Content-Disposition` 파일명으로 사용되고 계약이 문서화된다.
- **선순 조건:** WU-A02.
- **원천 패턴:** `output-job.service.ts`(`output-job.controller.ts`의 `sendFile`), CTS `buildFilename` 치환키 문서(`packages/cts/dto/.../output-info.schema.ts:28-42`).
- **대상 파일:** `[MODIFY]` `apps/dtp/api/src/modules/output-job/output-job.controller.ts`(download) + `apps/dtp/api/ENDPOINT.md` + `[MODIFY]` 관련 `.test.ts`.
- **구현 명세:** 다운로드 시 job의 `outputPresetUid`로 프리셋 조회 → `pressPdfTarget.filename ?? pdfTarget.filename`을 `Content-Disposition: attachment; filename="..."`으로(경로 조작 차단 — `@publix/core` `resolveSafeRelativePath`로 베이스네임만 추출). 프리셋/파일명 없으면 현행(기본 파일명) 유지.
- **필수 테스트:** 파일명 반영, 프리셋 없는 job 무변경, `../` 포함 파일명 무력화.
- **검증 명령:** `pnpm --filter @publix/dtp-api exec vitest run src/modules/output-job/`.
- **완료 기준:** [ ] GREEN [ ] ENDPOINT.md 갱신(export 요청의 프리셋 해석 계약 + 422 코드 + filename 동작).

---

## 6. Track B: 명명 목록 시드 영속화

### WU-B01: 엔진 — `BookDocumentEntry.cachedListSeeds` + `cachedNoteSeeds` 타입/보존 [승인 필요]

- **목표:** 엔진 `BookData` 문서 엔트리에 두 시드 캐시 필드가 생기고 normalize round-trip이 보존한다. (각주 시드 필드도 여기서 함께 추가 — DB/DTO 한 번의 마이그레이션으로 두 트랙을 닫는다.)
- **선순 조건:** **사용자 승인**(`packages/layout-element` 수정 — WU-C01·C02·D01과 일괄 승인).
- **원천 패턴:** `packages/layout-element/src/types/layout/book.type.ts:69-91`(`cachedPageRange` 필드의 JSDoc·omit 규약), `packages/layout-element/src/engine/book-normalize.ts:79-88`(보존 패턴), `packages/layout-element/src/engine/list-numbering.ts:25`(`ListCounterState`).
- **대상 파일:**
  - `[MODIFY]` `packages/layout-element/src/types/layout/book.type.ts` — `BookDocumentEntry`에 추가:
    ```ts
    /** 마지막 전체 번호 계산 시 캐시된 continueAcrossBook 명명 목록 최종 상태. omit-when-empty. 재계산 시 덮어쓴다. */
    cachedListSeeds?: Readonly<Record<string, ListCounterState>>;
    /** 마지막 전체 번호 계산 시 캐시된 각주/미주 다음 번호(북 연속 확장 — §2.3.3 참조). omit-when-empty. */
    cachedNoteSeeds?: Readonly<{ footnote?: number; endnote?: number }>;
    ```
  - `[MODIFY]` `packages/layout-element/src/engine/book-normalize.ts` — 두 필드 딥클론 보존(`cachedPageRange` 패턴 그대로).
  - `[MODIFY]` `packages/layout-element/src/engine/book-normalize.test.ts` + `src/engine/book.type` 관련 타입 테스트
- **구현 명세:** omit-when-empty(빈 레코드/빈 시드는 정규화에서 제거) — 기존 문서 직렬화 byte-identical(§1.5). `ListCounterState`는 `type` 재export(`list-numbering.ts`에서 이미 export됨 — 재정의 금지).
- **필수 테스트:** normalize round-trip 보존(양 필드), omit-when-empty, 기존 문서 골든 무변경.
- **검증 명령:** `pnpm --filter layout-element exec vitest run src/engine/book-normalize.test.ts` → dist 게이트(§1.4).
- **완료 기준:** [ ] 테스트 GREEN [ ] 비-북 직렬화 byte-identical [ ] §1.4 layout-element 게이트 GREEN(빌드 포함).

### WU-B02: DB + DTO — 시드 필드 영속 계약

- **목표:** Prisma·Zod·응답 타입에 두 시드 필드가 추가된다.
- **선순 조건:** WU-B01.
- **원천 패턴:** `BookDocument.cachedPageRange Json?`(`schema.prisma:676`) — 동일한 JSON 컬럼 패턴, `BookCachedPageRangeSchema`(`book.schema.ts:21-27`).
- **대상 파일:**
  - `[MODIFY]` `packages/dtp/db/prisma/schema.prisma` — `BookDocument`에 `cachedListSeeds Json? @map("cached_list_seeds")`·`cachedNoteSeeds Json? @map("cached_note_seeds")`
  - `[CREATE]` 마이그레이션(승인 후 `db:migrate`) + `packages/dtp/db/docs/db-schema.md` 동기화
  - `[MODIFY]` `packages/dtp/dto/src/book/book.schema.ts` — `ListCounterStateDtoSchema`(`{ counters: z.array(z.number().int()), levelTypes: z.array(z.enum([...])), prevLevel: z.number().int() }` — 엔진 타입과 필드 단위 대조), `BookNoteSeedsSchema`(`{ footnote?: int.min(1).optional(), endnote?: int.min(1).optional() }`), `UpdateBookDocumentSchema`에 두 nullable optional 필드, `BookDocumentItemResponse`(`book.response.ts`)에 두 optional 필드
- **필수 테스트:** `book.schema.test.ts` — 유효/무효 시드(잘못된 levelTypes·음수) 거부, nullable PATCH, omit-when-absent.
- **검증 명령:** `prisma validate`·`generate`, `pnpm --filter @publix/dtp-dto exec tsc --noEmit && vitest run src/book/`.
- **완료 기준:** [ ] validate/테스트 GREEN [ ] db-schema.md 동기화 [ ] 마이그레이션은 승인 후 적용·`migrate status` up to date.

### WU-B03: API — PATCH 저장 + 응답 방출

- **선순 조건:** WU-B02.
- **원천:** `book.service.updateDocument`(`:505-579` — `cachedPageRange` 저장 라인 `:557-567`), `formatDocumentItem`(`:79-96`).
- **대상 파일:** `[MODIFY]` `apps/dtp/api/src/modules/book/book.service.ts`(+`.test.ts`).
- **구현 명세:** `dto.cachedListSeeds !== undefined` → `bookDocument.update`(Prisma `DbNull`/`toInputJson` — `cachedPageRange` 패턴). 읽기 경로 `formatDocumentItem`·`getByUid`·`list`의 문서 매핑에서 두 필드 방출. 감사 `after`에 포함.
- **필수 테스트:** PATCH 저장·null 지우기·응답 방출, 소유권/불변(409) 기존 케이스 회귀.
- **검증:** `pnpm --filter @publix/dtp-api exec vitest run src/modules/book/`.
- **완료 기준:** [ ] GREEN.

### WU-B04: 어댑터 — REST 매핑 + `.pubxbook` round-trip

- **선순 조건:** WU-B03.
- **원천:** `api-book-adapter.ts`(`toBookData :29-42`, saveBook diff `:209-211`의 `cachedPageRange` 선례, `isPlainEqual` 재사용 — 재구현 금지), `local-file-book-adapter.ts`(JSON round-trip은 B01의 normalize 보존으로 자동).
- **대상 파일:** `[MODIFY]` `apps/dtp/layout/src/lib/book/api-book-adapter.ts`(+`.test.ts`), `local-file-book-adapter.test.ts`(round-trip 단언 추가).
- **구현 명세:** `toBookData`에 두 필드 조건부 매핑; `saveBook` diff에 두 필드 포함(`isPlainEqual`로 비교, 변경 시 `docPatch`에 `?? null` 클리어 포함). `.pubxbook`은 B01 덕에 무처리 round-trip — 테스트로만 고정.
- **필수 테스트:** REST diff 저장(변경/미변경/null 클리어), 로컬 round-trip, 스타일 소스/번호와 무관함.
- **검증:** `pnpm --filter @publix/dtp-layout exec vitest run src/lib/book/`.
- **완료 기준:** [ ] GREEN.

### WU-B05: 편집기 — 영속 시드 우선 주입 + 저장 시 기록

- **목표:** 화면 번호 연속이 세션 방문 이력과 무관해진다.
- **선순 조건:** WU-B01, B04.
- **원천:** `layout-editor.tsx:3898-3943`(`bookListSeedsCacheRef` — 대상 코드), `use-book-runtime-context.ts:79-103`(`computeBookRuntimeContext`의 `initialNamedListSeeds` 주입), `document-engine.ts:2581`(`resolveDocumentListCounters` — 엔진 체인, 재사용).
- **대상 파일:** `[MODIFY]` `packages/layout-editor/src/components/layout-editor.tsx`, `packages/layout-editor/src/hooks/use-book-runtime-context.ts`, `[MODIFY]` 관련 테스트(`book-document-context.test.ts`, `layout-editor` 북 테스트).
- **구현 명세:**
  1. 시드 소스 우선순위: 활성 문서 **이전** 엔트리의 `cachedListSeeds`(영속)를 병합하고, 세션 라이브 캐시(`bookListSeedsCacheRef` — 활성 문서의 최신 `getFinalNamedListStates()`)는 해당 문서 엔트리보다 **최신 라이브 상태가 있을 때** 우선. 병합은 엔진 `ListCounterState` 클론으로(`cloneListCounterState` 재사용 — `areListCounterSeedMapsEqual` 재사용).
  2. 활성 문서 저장/번 갱신 시 최종 상태를 `entry.cachedListSeeds`(병합 결과)로 `adapter.saveBook`에 반영 → REST PATCH/`.pubxbook` 저장(B04 경유).
  3. `cachedNoteSeeds`도 동일하게 주입/기록(Track C 완료 시 활성화 — C04와 동시 완료).
- **필수 테스트:** 선행 문서 미방문 직접 오픈 시 목록 번호 연속(기존 제약 재현 케이스 → 해제 단언), 세션 캐시 vs 영속 병합 우선순위, 저장 후 PATCH에 시드 포함, 비-북 경로 무변경.
- **검증:** `pnpm --filter @publix/layout-editor exec tsc --noEmit && pnpm --filter @publix/layout-editor exec vitest run` + §1.4 게이트(layout-editor 건).
- **완료 기준:** [ ] GREEN [ ] 라우트 리마운트 후에도 연속 유지(수동 확인 기록).

---

## 7. Track C: 각주/미주 북 전역 번호 연속 (제품 확장)

> InDesign에는 없는 확장이다(§3.3 — "not continued across documents in a book" ×4). 목표는 **번호 연속만** — 미주 스토리는 문서 단위 유지(InDesign 구조 일치), 북 끝 수집은 하지 않는다. 이 편차는 WU-I01에서 §7.6/§7.7에 "본 제품 확장"으로 문서화한다.

### WU-C01: 엔진 — `computeDocumentNoteNumbers` 시드 지원 [승인 필요]

- **선순 조건:** **사용자 승인**(일괄 승인). WU-B01 선행(타입 필드).
- **원천:** `packages/layout-element/src/engine/note-numbering.ts`(전체 필독 — `computeDocumentNoteNumbers :299-367`, `fnCounterByStory`, `enCounter`), `packages/layout-element/src/types/layout/note.type.ts`(`FootnoteOptions`/`EndnoteOptions`), RULES §2.14(각주 단일 경로 — `updateFootnoteBody` 무변경 유지).
- **대상 파일:**
  - `[MODIFY]` `packages/layout-element/src/types/layout/note.type.ts` — `FootnoteOptions`/`EndnoteOptions`에 `continueAcrossBook?: boolean`(omit-when-false). `DocumentNoteNumbers`에 `finalNoteSeeds: { footnote: number; endnote: number }` 추가(문서 읽기 순서의 마지막 번호 기준 다음 번호).
  - `[MODIFY]` `packages/layout-element/src/engine/note-numbering.ts` — 시그니처 확장:
    ```ts
    export const computeDocumentNoteNumbers = (
      doc: DocumentData,
      documentEngine?: DocumentEngine,
      bookSeed?: { footnote?: number; endnote?: number },   // 신규 선택 파라미터
    ): DocumentNoteNumbers
    ```
  - `[MODIFY]` `note-numbering.test.ts`
- **구현 명세:**
  1. 각주: `footnoteOptions.continueAcrossBook === true` && `bookSeed?.footnote` 존재 → **스토리별 재시작 억제**(문서 전역 단일 카운터가 `bookSeed.footnote`부터 시작 — `fnCounterByStory`의 신규 스토리 리셋 분기를 `continueAcrossBook` 시 우회). `restartEvery`는 연속이 아닌 문서에서 기존대로.
  2. 미주: `endnoteOptions.continueAcrossBook === true` && `bookSeed?.endnote` → `enCounter` 시작값을 `bookSeed.endnote`로(`restartEvery === 'story'`와 결합 시 첫 스토리 시작값).
  3. `finalNoteSeeds` 산출: 각주 = 문서에서 마지막으로 매겨진 번호 + 1(연속 모드), 미주 동일. 번호가 0건이면 시드를 그대로 통과(중간 무각주 문서 보존 — `cloneIncomingBookSeeds`의 명명 목록 통과 패턴과 동일한 계약).
  4. `bookSeed` 미전달 또는 `continueAcrossBook !== true` → 기존 동작 100% 동일(byte-identity).
- **필수 테스트:** 시드 없음 무변경(골든), 각주 연속(스토리 경계 무관 문서 전역 연속), 미주 연속, `restartEvery` 비연속 문서에서 무변경, 무각주 문서 시드 통과, `finalNoteSeeds` 수치 단언.
- **검증:** `pnpm --filter layout-element exec vitest run src/engine/note-numbering.test.ts` → dist 게이트.
- **완료 기준:** [ ] GREEN [ ] 기존 각주 테스트 전량 무회귀(`footnote-layout`·`update-footnote-body` 등) [ ] 비-북 byte-identical.

### WU-C02: 엔진 — 북 런타임 컨텍스트 시드 주입·체인 [승인 필요]

- **선순 조건:** WU-C01.
- **원천:** `document-engine.ts`(`setBookContext :343`, `bookContextsEqual :143-157`, `resolveDocumentListCounters :2581`의 체인/필터/통과 패턴, `getFinalNamedListStates :361`), `book.type.ts:129-141`(`BookDocumentRuntimeContext`).
- **대상 파일:** `[MODIFY]` `packages/layout-element/src/types/layout/book.type.ts` — `BookDocumentRuntimeContext`에 `initialNoteSeeds?: { footnote?: number; endnote?: number }`; `[MODIFY]` `document-engine.ts` — `_bookContext.initialNoteSeeds`를 `_resolveFootnotes`에 전달, `getFinalNoteSeeds()` 공개 getter, `bookContextsEqual`에 시드 비교 추가, `resolveDocumentListCounters`에 병행 체인(명명 목록 체인과 같은 루프에서 각주 시드도 다음 문서로 통과·갱신 — 연속 문서만, `continueAcrossBook` 아닌 문서는 시드 소비 후 **통과** 재주입); `[MODIFY]` `book-document-context.test.ts`.
- **필수 테스트:** 컨텍스트 주입 시 번호 연속, 중간 문서 통과(무각주 + continueAcrossBook 아님), `bookContextsEqual` 시드 비교, 컨텍스트 미전달 무변경.
- **검증:** `vitest run src/engine/book-document-context.test.ts` → dist 게이트.
- **완료 기준:** [ ] GREEN [ ] §1.4 게이트.

### WU-C03: PDF — `extractPostData`/`generateBookPdf` 시드 체인

- **선순 조건:** WU-C02.
- **원천:** `extract-post-data.ts`(`finalNamedListStates :94, :500, :604-618` — 완전 동일한 패턴), `generate-book-pdf.ts:170-232`(체인 변수).
- **대상 파일:** `[MODIFY]` `packages/pdf-renderer/src/document-pdf/extract-post-data.ts` — `ExtractPostDataResult.finalNoteSeeds?`(엔진 `getFinalNoteSeeds` 방출, 비어있지 않을 때만); `[MODIFY]` `packages/pdf-renderer/src/book-pdf/generate-book-pdf.ts` — `noteSeeds` 체인 변수 + `bookContext.initialNoteSeeds`; `[MODIFY]` `extract-post-data.book-list.test.ts` 패턴으로 신규 `extract-post-data.book-notes.test.ts`, `generate-book-pdf.test.ts` 각주 연속 케이스.
- **필수 테스트:** 2문서 북에서 문서 A의 각주 N개 → 문서 B가 N+1부터 시작하는 **PDF 텍스트 단언**(인쇄 파리티), bookContext 미전달 시 기존 테스트 100% 무회귀.
- **검증:** `pnpm --filter @publix/pdf-renderer exec tsc --noEmit && pnpm --filter @publix/pdf-renderer exec vitest run` + `@publix/cts-pdf-gen` 9/9.
- **완료 기준:** [ ] GREEN [ ] CTS 무회귀.

### WU-C04: 편집기 — 화면 주입 + 영속화 완결

- **선순 조건:** WU-C03, WU-B05.
- **대상 파일:** `[MODIFY]` `use-book-runtime-context.ts`(`initialNoteSeeds`를 `BookDocumentRuntimeContext`에 전달 — 이전 문서의 `cachedNoteSeeds` 병합), `[MODIFY]` `layout-editor.tsx`(저장 시 `finalNoteSeeds`를 `entry.cachedNoteSeeds`로 기록 — B05와 같은 저장 경로), 관련 테스트.
- **필수 테스트:** 화면↔PDF 동일 시드 적용(`extract-post-data.book-notes.test.ts`와 같은 픽스처), 세션/영속 병합, 비-북 무변경.
- **검증:** `layout-editor` 전체 + §1.4 게이트.
- **완료 기준:** [ ] GREEN [ ] 화면 각주 번호 = PDF 각주 번호(동일 픽스처 수치 단언).

---

## 8. Track D: Include Prefix When Numbering Pages 토글

### WU-D01: 엔진 — 토글 필드 + `formatBookNumber` 소비 [승인 필요]

- **선순 조건:** **사용자 승인**(일괄). 원천: `book.type.ts:51-66`(`BookDocumentNumberingOverride`), `book-numbering.ts:68, 218-221`(`formatBookNumber` — **유일한 접두사 결합 지점**, `book-normalize.ts:60-77`(정규화).
- **대상 파일:** `[MODIFY]` `book.type.ts` — `BookDocumentNumberingOverride`에 `includePrefixInPageNumbers?: boolean`(기본 true — **omit-when-true**); `[MODIFY]` `book-normalize.ts`(필드 보존 — `true`는 방출하지 않고 `false`만 방출); `[MODIFY]` `book-numbering.ts:218-221`:
  ```ts
  const includePrefix = entry.numbering?.includePrefixInPageNumbers !== false;
  const formattedPageNumbers = effectivePageNumbers.map((n) =>
    formatBookNumber(n, pageFormat, includePrefix ? pagePrefix : undefined),
  );
  ```
  `[MODIFY]` `@publix/dto` `BookOpDocumentNumberingOverrideSchema`(`packages/dto/src/agent/book-op.schema.ts` — `.optional()` 추가, Tier 1 게이트) + `packages/dtp/dto/.../book.schema.ts` 재사용 확인; `book-numbering.test.ts`.
- **구현 명세:** TOC/색인/상호참조/패널은 `formattedPageNumbers`를 소유하므로 **자동으로 일괄 적용**된다(수정 불필요 — 단일 결합 지점의 이점). InDesign의 "UI에는 표시·인쇄물에서는 숨김" 이원 동작은 채택하지 않고 단일 동작(전면 일괄)으로 확정 — 편차는 WU-I01에서 명시.
- **필수 테스트:** OFF 시 라벨에 접두사 부재(페이지·챕터 라벨, TOC/색인/상호참조 라벨 경유), ON/생략 시 기존 동작, 기존 접두사 문서 골든 무변경(omit-when-true), DTO round-trip.
- **검증:** `layout-element` 해당 테스트 → dist 게이트 + §1.4 전체 + `@publix/dto` 게이트.
- **완료 기준:** [ ] GREEN [ ] 비-북·기존 문서 byte-identical.

### WU-D02: UI — 번호 다이얼로그 체크박스

- **선순 조건:** WU-D01.
- **원천:** `book-document-numbering-dialog.tsx`(`:43-75` 저장 페이로드 조립, 접두사 8자 제한 이미 존재 — `:188` 입력).
- **대상 파일:** `[MODIFY]` `packages/layout-editor/src/components/dialog/book-document-numbering-dialog.tsx`(체크박스 "페이지 번호에 접두사 포함" — 기본 ON, `false`일 때만 `numberingOverride`에 방출) + `book-dialogs.test.tsx`.
- **필수 테스트:** 체크 해제 → 저장 payload에 `includePrefixInPageNumbers: false`, 기본 → 미방출, 라벨 단언.
- **검증:** `layout-editor` 게이트.
- **완료 기준:** [ ] GREEN.

---

## 9. Track E: 북 패널 상태 배지 + 수동 갱신 커맨드 3종

### WU-E01: 상태 정보 계약 확장 (DTO/어댑터 사이드채널 — layout-element 무수정)

- **목표:** 잠금·버전·타임스탬프가 편집기까지 도달한다 — **`BookData`(엔진 타입)을 건드리지 않고** 어댑터 사이드채널로 전달한다(layout-element 승인 불필요 트랙).
- **선순 조건:** 없음.
- **원천:** `book.response.ts:23-36`(잠금 필드 — API에 이미 존재), `api-book-adapter.ts toBookData :29-42`(드롭 지점), `book-context.tsx:30-57`(`BookHostAdapter` — optional 멤버 패턴 `pickDocumentsToAdd?`).
- **대상 파일:**
  - `[MODIFY]` `packages/dtp/dto/src/book/book.response.ts` — `BookDocumentItemResponse`에 `documentUpdatedAt: string | null`·`bookEntryUpdatedAt: string | null` 추가.
  - `[MODIFY]` `apps/dtp/api/.../book.service.ts` — `formatDocumentItem`에서 `bd.document.updatedAt`·`bd.updatedAt` 방출.
  - `[MODIFY]` `packages/layout-editor/src/contexts/book-context.tsx` — 신규 타입:
    ```ts
    export type BookDocumentStatusInfo = {
      isLock: boolean; lockUserName: string | null; lockExpiresAt: string | null;
      documentUpdatedAt: string | null; bookEntryUpdatedAt: string | null;
    };
    ```
    `BookHostAdapter`에 `documentStatus?: ReadonlyMap<string, BookDocumentStatusInfo>`(optional). `BookContextValue`·`BookProviderProps`에 전파.
  - `[MODIFY]` `apps/dtp/layout/src/lib/book/api-book-adapter.ts` — 상세 조회 시 상태 맵 구축(잠금 필드 + 타임스탬프).
  - `[MODIFY]` `local-file-book-adapter.ts` — 로컬 저장소는 상태 정보 없음(`documentStatus` 미구현 — 정의상 in-use/modified 없음, 테스트로 고정).
- **필수 테스트:** 응답 방출, 어댑터 맵 구축, 컨텍스트 전파, 로컬 어댑터 미정의.
- **검증:** `dtp-dto`·`dtp-api`·`dtp-layout`·`layout-editor` 각 게이트.
- **완료 기준:** [ ] GREEN [ ] `layout-element` 무수정.

### WU-E02: 상태 판정 단일 소스 함수

- **선순 조건:** WU-E01.
- **원천:** 상태 산정은 순수 데이터 판정 → `packages/layout-editor/src/lib/` 신규(엔진 게산 아님 — 잠금/동기화는 호스트 도메인). 원천 패턴: `@publix/core` `safe-relative-path.ts`(순수 함수 + 배럴 패턴).
- **대상 파일:** `[CREATE]` `packages/layout-editor/src/lib/book-document-status.ts` + `.test.ts`:
  ```ts
  export type BookDocumentStatus = 'open' | 'closed' | 'missing' | 'in-use' | 'modified';
  export const resolveBookDocumentStatus = (input: {
    entryId: string; activeDocumentId: string | null;
    loadState: 'loaded' | 'missing';
    info: BookDocumentStatusInfo | undefined;
    now?: Date;
  }): BookDocumentStatus
  ```
- **구현 명세(판정 규칙 — InDesign §3.5 기준):** `missing` > `in-use`(`isLock && lockExpiresAt > now` — 만료 좀비는 in-use 아님, WU-C10 문서 잠금 좀비 탈취 계약과 일치) > `open`(활성 문서) > `modified`(`documentUpdatedAt > bookEntryUpdatedAt`) > `closed`. 순수 함수 — 시간은 파라미터 주입.
- **필수 테스트:** 5상태 전이·만료 잠금 무시·타임스탬프 비교·순수성(now 주입).
- **완료 기준:** [ ] GREEN.

### WU-E03: 북 패널 배지 UI + missing `?` 전파

- **선순 조건:** WU-E02.
- **원천:** `book-pane.tsx`(`:334-353` 배지 — `data-book-doc-status` 확장), InDesign: "missing 위치부터 책 끝까지 `?`".
- **대상 파일:** `[MODIFY]` `book-pane.tsx` — `data-book-doc-status`에 `in-use`·`modified`·`closed` 추가, 배지 아이콘 + 툴팁(`in use: ${lockUserName}`), missing 행 **부터 책 끝까지** 페이지 범위 `?`(현재 구현 확인 — 행 단위라면 전파 추가. `use-book-document-page-counts`의 `missingDocumentIds`를 소비해 첫 missing 이후 전체 범위 `?` 처리); `[MODIFY]` `book-pane.test.tsx`.
- **필수 테스트:** 5상태 배지 렌더, missing 후속 범위 `?` 전파, 툴팁 텍스트, 기존 open/missing 케이스 회귀.
- **검증:** `layout-editor` 게이트.
- **완료 기준:** [ ] GREEN [ ] §3.5 원형 대조.

### WU-E04: 수동 갱신 커맨드 3종

- **선순 조건:** WU-B05(시드 영속 인프라), WU-E01(상태).
- **원천:** InDesign §3.1 원형(3종 + 자동 토글은 페이지·섹션만), `book-pane.tsx:201-207`(현 "번호 갱신"), `resolveBookNumbering`(엔진 — **유일 번호 소스**), `notifyNumberingChanged`/`notifyChanged`(재계산 트리거 — `layout-editor.tsx:3945-3967` 체인).
- **대상 파일:** `[CREATE]` `packages/layout-editor/src/lib/refresh-book-numbering.ts` + `.test.ts`; `[MODIFY]` `book-pane.tsx`(메뉴 분화 — "번호 갱신" 버튼 → 드롭다운 3종: `전체 번호 갱신`/`페이지·섹션 번호 갱신`/`챕터·문단 번호 갱신`); `[MODIFY]` `book-pane.test.tsx`.
- **구현 명세(파생 번호 아키텍처에서의 "갱신" 정의 — 계획 고정):**
  1. 공용 오케스트레이터 `refreshBookNumbering(book, ctx, scope: 'all' | 'page-section' | 'chapter-paragraph')`:
     - 로드: `loadBookDocsMap`(재사용 — `book-io.ts`)로 문서별 페이지 수 확보.
     - 계산: `resolveBookNumbering`(재사용 — 번호 재계산 금지)으로 전 문서 배번·챕터 산출.
     - 영속: 스코프별로 파생 캐시를 `adapter.saveBook`에 기록 — `page-section`/`all` → 각 엔트리 `cachedPageRange`(배번 라벨·페이지 수·챕터 라벨·`blankPageInserted` — 라벨 조립은 엔진 출력에서 순수 매핑), `chapter-paragraph`/`all` → `cachedListSeeds`(명명 목록)·`cachedNoteSeeds`(Track C 완료 후) 기록(활성 문서는 라이브 `getFinalNamedListStates()`·`getFinalNoteSeeds()` 우선).
     - 통보: `ctx.notifyNumberingChanged()` + `ctx.notifyChanged()`(기존 트리거 재사용 — 새 트리거 금지).
  2. InDesign 대응 명시: 자동 토글(`autoUpdatePageAndSectionNumbers`)은 런타임 재계산 방식만 제어(현행 유지 — WU-23), 수동 커맨드는 위 영속 갱신을 수행. 스코프는 **보고·영속 대상**을 구분한다(계산 자체는 항상 전체 — 파생 번호는 부분 재계산이 불가능하고 불필요하다). 이 편차(파생 번호 아키텍처)를 다이얼로그/문구에 명시.
  3. 기존 "북 전체 갱신"(TOC·색인·xref = `processBookDocuments`)은 별도 커맨드로 유지(InDesign과 동일 — 번호 갱신과 독립).
- **필수 테스트:** 3 스코프 각각의 영속 대상 단언(page-section은 cachedPageRange만, chapter-paragraph는 시드만, all는 전부), 배번 라벨 매핑 수치(로마자·start-at·blankPageInserted 포함), notify 발화, 기존 번호 갱신 버튼 회귀(메뉴로 대체), `autoUpdate=false` 시 스냅샷 모드와 조합.
- **검증:** `layout-editor` 게이트 + §1.4.
- **완료 기준:** [ ] GREEN [ ] 메뉴 3종 렌더 단언 [ ] 스코프별 영속 단언.

---

## 10. Track F: Export Selected / Print / Package

### WU-F01: DTO/API — 서브셋 출력 계약

- **선순 조건:** 없음.
- **원천:** `output-job.schema.ts`(`exportPdfOptionsSchema` — **`.strict()`이므로 여기에 추가해야 통과**), `EnqueueBookPdfSchema`(`book.schema.ts:96-99`), `book.service.exportPdf :799-851`, `document.service.exportPdf :465-514`(문서 출력은 서브셋 무의미 — 북만 대상).
- **대상 파일:**
  - `[MODIFY]` `packages/dtp/dto/src/book/book.schema.ts` — `EnqueueBookPdfSchema`에 `documentUids?: z.array(z.string().uuid()).min(1)` + 중복 `.refine()`.
  - `[MODIFY]` `packages/dtp/dto/src/output-job/output-job.schema.ts` — `exportPdfOptionsSchema`에 `documentUids: z.array(z.string().uuid()).optional()`(작업 재현성을 위해 options에 저장).
  - `[MODIFY]` `apps/dtp/api/.../book.service.ts` `exportPdf` — `documentUids` 검증: 전부 북 소속(불일치 → 422 `VALIDATION_ERROR`, 목록 반환), `styleSourceDocUid`가 제외되면 경고 아닌 **422**(출력 일관성 — or 허용? InDesign은 스타일 소스 제외 가능. **허용**하되 프리플라이트 경고 대상 — 여기선 소유권 검증만), `options.documentUids`에 저장.
  - `[MODIFY]` ENDPOINT.md.
- **필수 테스트:** 서브셋 저장, 비소속 uid 422, 빈 배열 422, 전체 지정 시 전체와 동일.
- **검증:** `dtp-dto`·`dtp-api` 게이트.
- **완료 기준:** [ ] GREEN [ ] 계약 문서화.

### WU-F02: PDF — 서브셋 렌더(배번 유지)

- **선순 조건:** WU-F01.
- **원천(재사용 금지 위반 목록):** `generate-book-pdf.ts`(`:121-137` 루프, `:170-232` 시드 체인 — 수정 대상), `resolveBookNumbering`(**전체 북 기준 배번** — 서브셋에서 재시작 금지), `db-book-data-source.adapter.ts`(loadBook — 필터 위치 후보).
- **대상 파일:** `[MODIFY]` `packages/pdf-renderer/src/book-pdf/generate-book-pdf.ts` — `GenerateBookPdfInput`에 `documentUids?: readonly string[]`:
  1. `loadBook`은 **전체** 북을 로드하고 `loadDocument`도 **전 문서**(배번에 전 문서 페이지 수가 필요 — InDesign folio 유지 원형 §3.4).
  2. 렌더·방출 대상은 `documentUids`에 포함된 엔트리만. 시드 체인(`namedListSeeds`·`noteSeeds`)은 **전 문서 순서**로 진행(제외 문서의 시드도 통과 — 연속성 보존).
  3. 링크·아웃라인: 대상 문서가 제외된 링크/아웃라인(`targetDocumentId`·TOC 아웃라인)은 PDF에 방출하지 않는다(존재하지 않는 페이지 참조 방지). 저장된 TOC/상호참조 **텍스트**는 그대로(렌더 전용 경계 — 재생성 금지, BOOK §7.4).
  4. `totalPdfPages` = 서브셋 렌더 페이지 수.
- `[MODIFY]` `apps/dtp/pdf-gen/.../output-job-worker.ts` — `extractOutputOptions`에 `documentUids` 파싱(strict 유지) → `generateBookPdf({ documentUids })` 전달. `[MODIFY]` `generate-book-pdf.test.ts` + `output-job-worker.test.ts`.
- **필수 테스트:** 3문서 북에서 2문서 서브셋 → ① 첫 서브셋 문서의 folio가 전체 북 기준 시작(1 아님 — §3.4 원형 단언) ② 시드 연속(서브셋 앞 문서의 목록/각주 상태 통과) ③ 제외 문서행 TOC 아웃라인 미방출 ④ 전체 지정 = 기존 골든과 동일.
- **검증:** `pdf-renderer`·`dtp-pdf-gen` 게이트 + `cts-pdf-gen` 9/9.
- **완료 기준:** [ ] GREEN [ ] 전체 지정 시 기존 출력과 byte/구조 동일.

### WU-F03: 편집기 — 다중 선택 + "선택 문서 PDF 내보내기"

- **선순 조건:** WU-F01.
- **원천:** `book-pane.tsx`(행 선택 — 기존 단일 액션 구조), `book-context.tsx`(`exportBookPdf?` 시그니처), `api-book-adapter.ts exportBookPdf :294-303`.
- **대상 파일:** `[MODIFY]` `book-context.tsx` — `exportBookPdf?: (book: BookData, documentUids?: string[]) => ...`; `[MODIFY]` `api-book-adapter.ts` — body에 `documentUids` 조건부 포함; `[MODIFY]` `book-pane.tsx` — 행 체크박스(다중 선택) + "선택 문서 PDF 내보내기"(선택 없으면 기존 전체) — 폴링(`getOutputJob`) 재사용; `[MODIFY]` `local-file-book-adapter.ts` — 로컬 저장소는 출력 불가 정의 유지; 테스트들.
- **필수 테스트:** 다중 선택 상태, 선택 전달(body 단언), 미선택 시 전체, 폴링 재사용 회귀, busy 가드.
- **검증:** `layout-editor`·`dtp-layout` 게이트.
- **완료 기준:** [ ] GREEN.

### WU-F04: Print Book / Print Selected Documents (웹 등가)

- **선순 조건:** WU-F03.
- **원형 고정(§3.4):** InDesign은 인쇄 대화상자로 북 전체/선택을 하나의 연속 작업으로 출력, Page Range 불가. **웹 등가 확정:** 출력 Job(서브셋 가능) → 완료 후 PDF blob을 브라우저 인쇄 다이얼로그로 전달. **서버→프린터 직접 출력은 범위 외**(IPP/드라이버 인프라 필요 — 편차 명시).
- **대상 파일:** `[CREATE]` `apps/dtp/layout/src/lib/print-book.ts` + `.test.ts`(jsdom — blob URL/iframe 모의): `printBook(adapter, book, documentUids?)` = `exportBookPdf` → `getOutputJob` 폴링(`EXPORT_POLL_INTERVAL_MS` 재사용) → COMPLETED → 다운로드 fetch(`bigintFetch` — `bytes` 포함) → 숨은 iframe `src=blob:` + `contentWindow.print()`(정리 포함); `[MODIFY]` `book-pane.tsx` — "인쇄" 버튼(선택 서브셋 반영, 실패 배너); `[MODIFY]` ENDPOINT.md 불필요(신규 엔드포인트 없음).
- **필수 테스트:** 성공 흐름(모의 fetch → blob URL 생성·iframe print 호출·정리), FAILED/CANCELLED 전파, 미지원 어댑터(로컬) 버튼 비활성.
- **검증:** `dtp-layout` 게이트.
- **완료 기준:** [ ] GREEN.

### WU-F05: Package Book for Handoff

- **선순 조건:** WU-F01(작업 패턴), **신규 의존성 승인(`jszip`)**, 스토리지 파일타입.
- **원형(§3.4 고정):** 패키지 = 북 파일(`.pubxbook` 매니페스트로 등가) + 문서들(`chapters/*.pubx`) + 공유 `fonts/`(중복 1회) + 공유 `assets/`(링크 원본, 중복 1회) + `Instructions.txt`(보고서). 선택 서브셋 지원(InDesign `Package Selected Documents` 등가 — `documentUids` 재사용).
- **대상 파일:**
  - `[MODIFY]` `packages/dtp/storage/src/file-types.ts` — `'dtp-book-package': { extensions: ['.zip'], partitionByDate: true, pathPrefix: 'dtp-book-package', dateSource: 'createdAt' }` + `storage.test.ts`.
  - `[MODIFY]` `apps/dtp/api/.../book.service.ts`(+route/controller) — `POST /books/:uid/package`(body `{ documentUids? }`) → `OutputJob(targetType: 'BOOK_PACKAGE', options: { documentUids? })` 202. `targetType` 검증(`QUEUED`/`RUNNING` 중복 방지 등 기존 패턴 재사용).
  - `[MODIFY]` `apps/dtp/pdf-gen/.../output-job-worker.ts` — `BOOK_PACKAGE` 분기: `DbBookDataSourceAdapter`(전체 로드) + `DtpPdfResourceProvider`(resolveEffectiveResources — 폰트 단일 소스 재사용) + 배치 스캔(placement/`parseAssetImageUrl` 재사용 — `packages/dtp/storage/src/asset-url.ts` 단일 소스)으로 원본 에셋 수집 → `jszip`으로 패키지 조립:
    ```
    {bookName}.pubxbook        ← normalizeBookData(book) + {schemaVersion:1, book} (엔진 단일 소스)
    chapters/{index}-{sanitizedTitle}.pubx   ← 각 문서 DocumentData JSON
    fonts/{family}.{ext}       ← 유효 폰트(중복 제거 — family 키)
    assets/{assetUid}_v{versionNo}.{ext}   ← 배치된 원본(중복 제거 — uid+version 키)
    Instructions.txt          ← 보고서: 책 제목/문서 목록(배번 포함)/폰트 목록/에셋 목록/생성 일시
    ```
  - `[MODIFY]` 다운로드 컨트롤러(`.zip` 스트림 — Content-Disposition `{bookName}.zip`).
  - `[MODIFY]` `book-pane.tsx` — "패키지 내보내기" 버튼 + 폴링 재사용(완료 = 다운로드 링크).
  - `[MODIFY]` `ENDPOINT.md`·`db-schema.md`(targetType 값 목록).
- **필수 테스트:** 워커 통합 — 3문서+공유 폰트/에셋 2회 배치 → zip 내 `fonts/` 1파일·`assets/` 1파일 단언(중복 제거 원형), 매니페스트 round-trip(`createLocalFileBookAdapter`로 재오픈 가능 — 저장소 중립 원형), 서브셋 패키지, `Instructions.txt` 내용 단언, 빈 북 422, 미배치 에셋 생략.
- **검증:** `dtp-storage`·`dtp-api`·`dtp-pdf-gen` 게이트(실렌더 로컬 DB).
- **완료 기준:** [ ] GREEN [ ] 패키지 재오픈 파리티(매니페스트 재소비) 단언.

### WU-F06: Merge Identically Named Layers — 공식 N/A 처분

- **선순 조건:** 없음(문서 전용).
- **근거(§3.4):** InDesign은 PDF 옵션 레이어 병합 토글 — 본 제품은 z-index 기반(`packages/layout-element` — `DocumentData`에 레이어 개념 부재, RULES `z-index` 절). 레이어 모델 도입은 별도 설계 과제.
- **대상 파일:** `[MODIFY]` `docs/plan/2026121601_BOOK_EXTENSION_DESIGN_AND_IMPLEMENTATION_PLAN.md` §7.6 해당 행 — "공식 N/A(2026-12-20 처분): z-index 모델, 레이어 개념 부재. 레이어 모델 도입 시 별도 설계" + §7.2 대조표 19행 갱신.
- **완료 기준:** [ ] 문서 갱신.

---

## 11. Track G: 고급 스타일 동기화 — 공식 N/A 처분

### WU-G01: N/A 처분 문서화 (문서 전용 WU)

- **근거(§3.6):** InDesign 동기화 13종 중 본 제품이 이미 지원(문단/글자 스타일·색상·마스터·TOC 스타일·xref 포맷·리스트·각주/미주 옵션)하는 것 외의 항목은 **문서 모델에 해당 개념이 존재하지 않는다**:
  | 항목 | 부재 근거 |
  | --- | --- |
  | Object/Table/Cell Styles | 명명 스타일 = 문단/글자만(`packages/layout-element/docs/NAMED_STYLE.md`). 표 스타일은 `TableData` 필드 수준(스타일 레지스트리 아님) |
  | Trap Presets | 인쇄 트랩은 TIFF 분판 파이프라인 개념 — 본 제품 DTP 출력은 CMYK PDF 벡터(트랩 노브 부재) |
  | Conditional Text | 조건부 텍스트 모델 부재 |
  | Text Variables(사용자 정의) | 내장 변수(`{{pageNumber}}` 등)만 존재, 사용자 정의 변수 정의 모델 부재 |
  | Smart Match Style Groups | 명명 스타일에 그룹(경로) 개념 부재(플랫) |
- **대상 파일:** `[MODIFY]` BOOK §7.6 표 — 각 행 "공식 N/A(2026-12-20 처분): 모델 무개념 — 개념 도입 시 별도 설계" + §7.2 15행 갱신.
- **완료 기준:** [ ] 문서 갱신 [ ] 각 항목이 "미구현(방치)"이 아닌 "N/A 확정"으로 종결.

---

## 12. Track H: Book MCP op 실행 연결

> 설계 확정: 연구 결과(§2.3)에 따라 **Option A — 신규 세션 op `book.apply`** 로 간다. `packages/layout-session`은 `ReqMessage`이 `@publix/dto` 소스이고 `hub.request`가 제네릭이므로 **무수정** 통과한다. Option B(서버 직접 REST)는 `synchronize`/`updateAll`이 문서 본문+엔진 함수를 필요로 해 편집기 파이프라인을 복제하는 결과가 되므로 기각. Option C(LayoutOpSchema에 북 op 병합)는 문서 op 스냅샷/프레임 계약과 북 매니페스트 저장을 혼합해 계약 붕괴 — 기각.

### WU-H01: 중립 DTO — `book.apply` 세션 op + 결과 계약

- **선순 조건:** 없음.
- **원천:** `packages/dto/src/agent/layout-session.schema.ts:27-35`(`LAYOUT_SESSION_OPS` — enum 확장 지점), `book-op.schema.ts`(op 유니언 — 재사용), `layout-op.response.ts` `ApplyResult`(응답 계약 패턴).
- **대상 파일:** `[MODIFY]` `layout-session.schema.ts` — `LAYOUT_SESSION_OPS`에 `"book.apply"` 추가 + `BookApplyArgsSchema`(`{ sessionKey, bookUid: uuid, ops: z.array(BookOpSchema).min(1), baseRevision: int.min(1), idempotencyKey }` — cmd.apply 인velope 구조 계승) + `BookApplyResult`(`{ ok: true, bookVersion: number, changedDocumentIds: string[] }` — 북 version 낙관 검증)를 `ResMessage` 데이터 유니언에 추가; `[MODIFY]` `packages/dto/src/index.ts`; `[CREATE]` `layout-session.schema.test.ts` 케이스 추가.
- **필수 테스트:** enum 수용, args 스키마(ops 최소 1·BookOp 변형 전부 round-trip), 거부(빈 ops·무효 op).
- **검증:** `pnpm --filter @publix/dto exec tsc --noEmit && vitest run` + Tier 1(`@publix/cts-dto`·`cts-api` tsc — CTS는 op을 소비하지 않으므로 무회귀).
- **완료 기준:** [ ] GREEN [ ] `packages/layout-session` 수정 0건(타입체크로 확인).

### WU-H02: 편집기 — 세션 클라이언트·실행기 북 경로

- **선순 조건:** WU-H01.
- **원천:** `layout-session-client.ts`(`_handleRequest :236-303` — case 패턴), `layout-agent-executor.ts`(`deps :53-71`, `executeApply :226-406` — 개정 검증/스코프 패턴), `layout-editor.tsx`(`BookProvider` 배선 `:3970-3980`, `refreshBookDocuments :2067-2090`, 세션 클라이언트 조립 `:1275-1327`), `book-pane.tsx:136-186`(매니페스트 op의 기존 UI 구현 — **동일 로직을 실행기로 재사용**), `book-sync-dialog.tsx:91-97`(`synchronizeBook`+`saveBookChangedDocs`), `book-io.ts`(오케스트레이션 단일 소스).
- **대상 파일:**
  - `[MODIFY]` `packages/layout-editor/src/lib/layout-session-client.ts` — `case "book.apply"` → `executor.executeBookApply`.
  - `[MODIFY]` `packages/layout-editor/src/lib/layout-agent-executor.ts` — `LayoutAgentExecutorDeps`에 `bookBridge` 추가:
    ```ts
    export type BookAgentBridge = {
      getBook: () => BookData | null;
      getBookVersion: () => number;
      saveBook: (book: BookData) => Promise<void>;          // 어댑터 경유(기존 BookContext.saveBook 로직)
      loadDocsMap: () => Promise<{ docsById: Map<string, DocumentData>; missingIds: string[] }>;
      applyActiveDocument: (doc: DocumentData) => void;      // 1 Undo 교체(활성 문서 변경 시)
      saveBookChangedDocs: (changedIds, docsById) => Promise<{ savedIds: string[]; failedIds: string[] }>;
      notifyChanged: () => void; notifyNumberingChanged: () => void;
    };
    ```
    `executeBookApply`: ① 북 version vs `baseRevision` 검증(불일치 → 409 `VERSION_CONFLICT` — cmd.apply 개정 검증 패턴 계승) ② `BookOpSchema.array().parse`(실패 → `OP_INVALID`) ③ op 순차 실행 — add/remove/reorder/setStyleSource/setNumberingOptions: `getBook()` 복제 후 매니페스트 변환(**BookPane이 saveBook에 담는 것과 동일 데이터 변환 — 변환 로직이 양쪽에 중복되지 않도록 순수 함수로 추출해 BookPane도 재사용**), `synchronize`: `synchronizeBook`(엔진)+`saveBookChangedDocs`, `updateAll`: `processBookDocuments`(엔진)+`saveBookChangedDocs` — 모두 기존 편집기 파이프라인 재사용(새 엔진 호출 금지) ④ `changedDocumentIds` 수집 → `BookApplyResult`. 북 매니페스트 op는 EditManager Undo 스냅샷이 아니라 어댑터 영속(InDesign 동기화 "되돌리기 없음"과 일치 — 문서화).
  - `[MODIFY]` `packages/layout-editor/src/components/layout-editor.tsx` — `BookProvider` 위에서 `bookBridge` 조립(북 컨텍스트 ref + 어댑터 주입) 후 실행기 deps에 전달.
  - `[CREATE]` `packages/layout-editor/src/lib/book-agent-executor.test.ts` — 각 op 실행·버전 충돌·무효 op.
- **필수 테스트:** 7 op 각각의 브리지 호출 단언, `baseRevision` 불일치 409, `synchronize`/`updateAll`이 기존 파이프라인 함수를 호출(모의 브리지), 활성 문서 변경 시 `applyActiveDocument` 경유, 결과 `changedDocumentIds`.
- **검증:** `layout-editor` 게이트.
- **완료 기준:** [ ] GREEN [ ] 북 op 실행 로직이 BookPane과 중복 0건(공유 함수 추출 확인).

### WU-H03: DTP MCP — `registerBookTools` 등록기

- **선순 조건:** WU-H02.
- **원천:** `apps/cts/api/src/modules/mcp/page-layout/tools/place-gun.tools.ts`(등록기 원형 — `assertAgentScope` 명시 패턴 `:43-44`), `dtp-mcp.config.ts`(등록 지점), `tool-utils.ts` `forward`(경유) — **스코프 함정**: `forward`는 `cmd.apply`만 write 게이트 → 등록기에서 `assertAgentScope(ctx.agent, "layout:write")` **명시 호출**.
- **대상 파일:**
  - `[CREATE]` `apps/dtp/api/src/modules/mcp/tools/book.tools.ts` + `.test.ts` — 7개 도구(`book.addDocument` 등 — op 문자열 = BookOpSchema literal 그대로): 각 도구 inputSchema = Write envelope 확장(`layoutUid`·`sessionKey`·`baseRevision`·`idempotencyKey`·`intent` + op별 필드), 핸들러 = `BookOpSchema` 변형 검증 → `assertAgentScope('layout:write')` → `forward(ctx, layoutUid, { op: 'book.apply', args: { sessionKey, bookUid, ops: [op], baseRevision, idempotencyKey }, deadlineMs: 30000 })` → `toolContent`/`errorContent`(`requireSession` 세션 소유 검증 포함).
  - `[MODIFY]` `apps/dtp/api/src/modules/mcp/dtp-mcp.config.ts` — `extraRegistrars: [registerBookTools]`.
  - `[MODIFY]` `apps/dtp/api/src/modules/mcp/layout-skill.content.ts` — 북 도구 안내 섹션(선택).
- **필수 테스트:** 도구 등록 수, 스코프 거부(write 없는 에이전트 403), `bookUid`/`layoutUid` 검증, op 검증 실패 전파, CTS 카탈로그 무변경(기존 MCP 테스트 회귀).
- **검증:** `pnpm --filter @publix/dtp-api exec vitest run src/modules/mcp/`.
- **완료 기준:** [ ] GREEN [ ] `layout-session`·CTS 카탈로그 수정 0건.

### WU-H04: DTP 호스트 — 세션 개통 + bookUid 계약

- **선순 조건:** WU-H03.
- **원천:** `apps/cts/layout/src/routes/editor/{-$uid}.tsx:833`(CTS 세션 배선 원형), `apps/dtp/api/.../layout-session-ports.ts`(문서 uid 소유 검증 — 세션 키 = documentUid).
- **대상 파일:** `[MODIFY]` `apps/dtp/layout/src/routes/editor.$documentUid.tsx` — `layoutSessionLayoutUid={documentUid}` 전달(에디터 세션 attach → 활성 세션 확보); `[MODIFY]` 도구 인자 계약 문서화: 도구는 `layoutUid`(=documentUid, 세션 소유 검증)와 `bookUid`(실행기에서 `bookBridge.getBook().id`와 일치 검증 — 불일치 → `OP_INVALID`/404)를 받는다; `[MODIFY]` `api-book-adapter.ts` — 북 id(`book.id` = bookUid) 노출 확인(이미 존재 — 테스트로 고정); 테스트.
- **필수 테스트:** 세션 attach(모의 허브), bookUid 불일치 거부, 기존 라우트 회귀(잠금/저장/북 탐색).
- **검증:** `dtp-layout` 게이트 + 수동 스모크(에이전트 → book.setStyleSource → 북 패널 반영).
- **완료 기준:** [ ] GREEN [ ] 수동 스모크 기록.

---

## 13. Track I: 통합 게이트 + 문서 동기화

### WU-I01: 전체 통합 검증 + 문서 동기화

- **선순 조건:** 전 트랙.
- **대상 파일(문서):** `[MODIFY]` `docs/plan/2026121601_BOOK_EXTENSION_DESIGN_AND_IMPLEMENTATION_PLAN.md`(§7.2/§7.6/§7.8 갱신 — 구현 완료/N-A/조정 해소), `docs/plan/2026121801_DTP_IMPLEMENTATION_PLAN.md`(상태 줄에 본 계획 링크), `docs/plan/2026121602_DTP_ARCHITECTURE_DESIGN.md`(필요 시 §9.2 갱신), `apps/dtp/api/ENDPOINT.md`(F01/F05/A03), `packages/dtp/db/docs/db-schema.md`(B02/F05).
- **구현 명세(종결 게이트 — 순서 전부 GREEN):**
  ```bash
  pnpm -r typecheck && pnpm -r test          # 전 워크스페이스(로컬 DTP DB)
  pnpm --filter layout-element build && pnpm --filter layout-element exec vitest run
  pnpm --filter @publix/cts-pdf-gen exec vitest run && pnpm test:e2e   # 49/49
  ```
  수동 스모크: ① 프리셋(재단선) 지정 북 출력에 마크 반영 ② 3문서 북에서 문서 3을 직접 오픈해도 목록/각주 번호 연속 ③ MCP 에이전트로 `book.updateAll` 실행 후 편집기에 반영 ④ 서브셋 2문서 PDF의 folio가 전체 북 기준 ⑤ 패키지 zip 재오픈 파리티 ⑥ 인쇄 버튼 → 브라우저 인쇄 다이얼로그.
- **완료 기준:** [ ] 전 게이트 GREEN [ ] 수동 스모크 6종 기록 [ ] 문서 동기화 완료.

---

## 14. 의존 DAG

```
WU-A01 ── WU-A02 ── WU-A03
                    (F05 다운로드 재사용)
WU-E01 ── WU-E02 ── WU-E03
   └────────────── WU-E04 (B05 선행)

[승인: layout-element 일괄]
WU-B01 ──┬─ WU-B02 ── WU-B03 ── WU-B04 ── WU-B05
         ├─ WU-C01 ── WU-C02 ── WU-C03 ── WU-C04 (B05와 동시 완결)
         └─ WU-D01 ── WU-D02

WU-F01 ── WU-F02 ── WU-F03 ── WU-F04
   └────── WU-F05 (의존성 승인)
WU-F06 / WU-G01 (독립 문서 WU)

WU-H01 ── WU-H02 ── WU-H03 ── WU-H04

전 트랙 ── WU-I01
```

**권장 실행 순서:** A(독립·즉시 체감) → E01~E03 → B01(승인) → B02~B05 → C → D → E04 → F01~F04 → H → F05(승인) → F06/G01 → I01.
E04는 B05를 선행으로 하므로 C/D 이후로 미뤄도 된다(시드 영속 인프라 필요).

---

## 15. 원형·기술 근거 요약 (핵심 URL)

- Book Update Numbering 3종/자동 토글: https://helpx.adobe.com/indesign/desktop/create-and-organize-pages/page-numbers-chapters-and-sections/manage-book-page-numbering.html · https://www.indesignjs.de/extendscriptAPI/indesign12/Book.html
- Include Prefix(8자·인쇄/TOC/색인): https://helpx.adobe.com/ie/indesign/using/numbering-pages-chapters-sections.html
- 각주/미주 북 미지원(제품 확장의 근거): https://helpx.adobe.com/uk/indesign/using/footnotes.html · https://helpx.adobe.com/indesign/using/endnotes.html · https://creativepro.com/working-with-endnotes/
- Export Selected(배번 유지·단일 PDF·범위 불가): https://helpx.adobe.com/indesign/desktop/print/print-production-and-file-creation/print-or-export-book-files.html · https://community.adobe.com/questions-671/remove-page-numbering-for-book-files-when-pdf-ing-individual-files-879612
- Print Book(연속 작업·Page Range 불가): https://helpx.adobe.com/in/indesign/using/printing-documents.html
- Package(내용물·중복 1회·Instructions.txt): https://helpx.adobe.com/uk/indesign/using/preflighting-files-handoff.html · https://creativepro.com/using-the-book-panel-in-indesign/
- 상태 아이콘 4종 + missing `?` 전파: https://helpx.adobe.com/ie/indesign/using/creating-book-files.html
- 동기화 13종 + Smart Match(고급 항목 N/A 근거): https://helpx.adobe.com/ie/indesign/using/creating-book-files.html
- Update All Cross-References(북 전체): https://helpx.adobe.com/uk/indesign/using/cross-references.html

---

> **문서 종결:** 본 계획의 전 WU가 완료 기준을 충족하고 §1.4 게이트가 GREEN이면, §2의 7개 잔여 갭은 "구현 완료" 또는 "공식 N/A 처분"으로 종결 선언한다. 이후 남은 미착수는 DTP Phase E(WU-E01 관리 콘솔·WU-E02 전 스택 E2E)뿐이다.

---

## 16. 독립 구현 검증 로그 (2026-12-20, 오케스트레이터 직접 검증)

> 구현 에이전트 완료 보고 이후, 위임 없이 계획 명세 대비 전 WU·전 계층을 대조 검증하고 발견된 결함을 직접 수정했다. 본 절은 그 기록이다.

### 16.1 검증 방법

- **명세 대조:** Track A~I 전 WU의 구현 명세(우선순위 규칙·omit 규약·에러코드·재사용 단일 소스 지정)를 실제 diff·소스와 항목별 대조. 계획이 명시한 필수 단언(프리셋 marks 매핑 4케이스·미지원 필드 나열·충돌 422·시드 round-trip·미방문 직접 진입 연속·무각주 문서 시드 통과·서브셋 folio 전체 북 기준 `3P`·패키지 fonts/assets 1파일 중복 제거·체크박스 payload 미방출 등)이 테스트에 실재하는지 확인.
- **중복 구현 점검:** 엔진 재사용 지정 함수(`resolveBookNumbering`·`computeDocumentNoteNumbers`·`cloneListCounterState`·`areListCounterSeedMapsEqual`·`loadBookDocsMap`·`processBookDocuments`·`synchronizeBook`·`saveBookChangedDocs`·`EXPORT_POLL_INTERVAL_MS`·`resolveSafeRelativePath`·`isPlainEqual`)가 전 지점 재사용되는지, 북 op 매니페스트 변환이 BookPane↔실행기 양측에 중복되지 않는지(`book-ops.ts` 단일 소스 추출) 확인. **위반 0건.**
- **엔진우선 원칙 점검:** 모든 번호/시드/상태 판정의 소스가 엔진 또는 지정 순수 함수인지 확인. `resolveBookDocumentStatus`(잠금·동기화는 호스트 도메인 — WU-E02 계획 규정대로 layout-editor `lib/`)·`refreshBookNumbering`이 `resolveBookNumbering`+`DocumentEngine` 경유 재계산만 수행하는지 확인. **위반 0건.** (`packages/layout-session`은 초기 구현 시 수정 0건이었으나, §16.8 후속 해소에서 `AgentAuditEntry` `book-edit` 변형 1건만 가산적 추가됨.)

### 16.2 게이트 결과 (전부 GREEN — 수정 후 최종 수치)

| 게이트 | 결과 |
| --- | --- |
| `pnpm -r typecheck` (전 워크스페이스) | ✅ GREEN |
| `pnpm -r test` (전 워크스페이스 순차) | ✅ 전 패키지 GREEN — core 34, @publix/dto 42, dtp-dto 59, dtp-db 8, dtp-storage 8, imaging 49, layout-session 88, **layout-element 1252**, pdf-renderer 133, cts-dto 16, cts-api 119, cts-system 10, cts-layout 109, cts-pdf-gen 9, **layout-editor 902**, dtp-api 106, dtp-layout 18, dtp-pdf-gen 14 |
| `layout-element build` + dist 게이트 | ✅ dist 스탬프 `44a6e10b8634…` — 하위 패키지 타입체크·테스트 전부 통과 |
| `prisma validate`·`migrate status` | ✅ valid / up to date (migration `20261220000000`·`20261220001000` 적용 완료) |
| `pnpm test:e2e` (CTS MCP 기준선 49/49) | ✅ **49 passed / 49** (§16.5 참조 — 기본 버스트 예산으로는 예속 환경 문제로 소진, 아래 상세) |

### 16.3 검증 중 발견·수정한 결함 (4건 — 전부 직접 수정 후 재검증)

1. **`output-job-worker.ts` 중복 JSDoc** — `sanitizePathSegment` 위에 낡은 JSDoc 블록과 새 JSDoc 블록이 연속으로 존재(작업 잔재). 하나로 정리.
2. **북 패널 닫힘 배지 원형 위반** — 구현이 `closed` 상태에도 "닫힘" 칩을 렌더해 모든 비활성 행에 배지가 붙었다. §3.5 원형(「닫힘 = 무아이콘」) 위반이므로 `closed`는 배지 미렌더로 수정하고 `book-pane.test.tsx` 2개 단언을 0으로 갱신(라벨·툴팁·data 속성 계약은 유지).
3. **`assertPresetFieldConflicts` 호출부 가짜 객체 조립** — 프리셋 생성/수정 서비스가 `uid: ""`, `createdAt: ""` 등 허위 필드를 채워 응답 타입을 맞추던 코드를, 파라미터 타입을 `Pick<OutputPresetResponse, 'enablePressPdf' | 'enableTiff'>`로 협소화해 제거. `preset-resolution.ts` JSDoc `@example`도 함께 갱신.
4. **`ENDPOINT.md` package 409 설명 부정확** — 빈 북은 422 `VALIDATION_ERROR`인데 409 괄호에 "empty"가 포함되어 있었음. `409 EDITION_STATUS_CONFLICT (duplicate active package)`와 422 괄호(빈 북/비소속/중복 `documentUids`)로 정정.

수정 후 영향 패키지 재검증: dtp-dto 59/59, dtp-api 106/106, layout-editor 902/902(tsc 포함), dtp-pdf-gen 14/14 전부 GREEN.

### 16.4 계획 대상 파일 외 변경에 대한 판정 (구현 에이전트가 추가한 3건)

| 변경 | 판정 |
| --- | --- |
| `layout-element` `page-engine.ts` — `_commitNonEditingTextEngines`의 `ce.dirty && !ce.hasPendingChanges` → `ce.dirty` | **필수 수정으로 판정.** `TextFrameEngine`의 `dirty`와 `hasPendingChanges`는 동일 `_dirty` 플래그를 반환하므로 변경 전 조건은 항상 거짓인 죽은 코드였고, `_commitNonEditingTextEngines`가 실제로 동작해야 WU-D01의 접두사 토글 시 이미 배치된 프레임의 `{{pageNumber}}` 변수가 화면에 갱신된다. 엔진 전체 회귀(1252)·편집 테스트 통과로 무회귀 확인. |
| `pdf-renderer` `render-pdf.ts` — 중간 산출물 파일명 `step4-final-lib.pdf` → `step4-final-lib-${randomUUID()}.pdf` | **타당.** BOOK_PACKAGE와 PDF 렌더가 동시 실행되면서 고정 파일명 충돌(교차 오염)이 발생할 수 있어 병행성 방지 목적. 산출물 내용은 무관. |
| `print-book.ts` 다운로드에 `bigintFetch` 대신 일반 `fetch` 사용 | **정당.** `bigintFetch`는 JSON 응답 전용 파서라 PDF 바이너리에 부적합(계획 문구의 "bigintFetch — bytes 포함"은 job 상태 JSON 조회를 뜻하며, 그 경로는 어댑터 `getOutputJob`이 이미 `bigintFetch`로 처리). `credentials: 'include'`는 공용 API 클라이언트 규약과 일치. |

### 16.5 e2e 기준선 검증 상세 (CTS 무회귀 판정 근거)

- 기본 예산(`AGENT_RATE_LIMIT_BURST=60`/분, DCR 10/시간)의 장수명 dev 서버에서 `pnpm test:e2e`는 **부패 없이 RATE_LIMITED(429)** 로 실투척 테스트(~#41 `layout.frame.delete`, 단독 실행 시 ~#24 `layout.lockup.create`)에서 실패했다. 모든 실패 오류 메시지가 서버측 429(`{"code":"RATE_LIMITED"}` / `register failed (429)`)였다.
- **기준선 대칭 실험:** 본 계획의 변경 전 상태로 메인 저장소 75파일 + `layout-element` 서브모듈 11파일을 stash하고 기준선 dist를 재빌드한 뒤 신규 api 프로세스(버킷 초기화)로 동일 스펙을 실행한 결과 **동일 지점(`layout.lockup.create`)·동일 429 실패가 재현**되었다. 즉 이 소진은 본 구현 이전부터 존재하는 예속 환경 조건(워운 머신에서 슈트가 ~13초에 종료되어 60 버스트 + 보급을 초과하는 POST량)이며 본 변경과 무관하다. (기록된 49/49는 저속 실행 시 보충(refill)로 통과한 것으로 추정.)
- **기능 판정:** 검증 api 인스턴스만 프로세스 환경변수로 예산을 상향(`AGENT_RATE_LIMIT_BURST=600`/`PER_MIN=600`, 코드·`.env` 무변경)해 동일 슈트를 1회 실행한 결과 **49 passed / 49 — CTS MCP e2e 기준선 무회귀 확정.** 검증 후 api는 기본 예산으로 재기동했다.

### 16.6 계획에서 비롯된 사소한 미흡 (2026-12-20 후속 해소 완료 — §16.8)

| 항목 | 판정 |
| --- | --- |
| MCP `book.*` 도구 inputSchema의 `intent` 필드가 수집만 되고 `book.apply` 인자에는 전달되지 않음 | **✅ 해소(§16.8)** — `BookApplyArgsSchema`에 `intent` 추가, `book.apply` 인자로 전달(idempotency payload 해시 포함), 성공 시 `book-edit` 감사 엔트리 발행. |
| `BookAgentBridge.applyActiveDocument`가 실행기에서 직접 호출되지 않음 | **✅ 해소(§16.8)** — 중복 표면이던 브리지 멤버 제거(활성 문서 교체는 `saveBookChangedDocs` → `ctx.applyActiveDocument` 단일 경로 유지). |
| 검증 시점에 사용자 dev 서버(api:3000·layout:5173)가 내려가 있었음 | e2e 검증을 위해 백그라운드로 재기동했고 검증 후 기본 예산 상태로 남겨뒀다(로그: `/tmp/opencode/e2e-servers/`). |

### 16.7 종합 판정

- §2의 7개 잔여 갭(G1~G11)은 본 검증에서 **전부 명세대로 구현 완료**로 확인되었다: 프리셋 매핑(생성 시점 해석·422 명시 거부·다운로드 파일명), 시드 영속화(엔진→normalize→DB→DTO→API→REST diff→`.pubxbook`→편집기 전 계층 round-trip·미방문 직접 진입 연속), 각주/미주 북 연속(화면·PDF·`.pubxbook` 동일·무각주 통과·시드 영속), Book MCP 7도구(`layout-session` 무수정·버전 충돌 409·기존 파이프라인 재사용), 상태 배지 5종 + missing `?` 전파, 갱신 커맨드 3종(스코프별 영속 대상 단언), 서브셋 PDF(전체 북 folio·시드·제외 링크/아웃라인 필터), 인쇄(브라우저 다이얼로그 등가), 패키지(zip 매니페스트+챕터+폰트/에셋 중복 제거+Instructions.txt·재오픈 파리티), Include Prefix 토글(omit-when-true·`formatBookNumber` 단일 결합 지점), N/A 처분 문서화(§7.6 "공식 N/A" 확정).
- "테스트만 통과할 수준"의 저질 구현은 발견되지 않았다(수치 단언·파리티 단언·경로 조작 무력화 단언 등이 실재). 중복 구현 0건, 엔진우선 위반 0건, CTS 무회귀 확정.
- 발견된 4건의 결함(§16.3)은 전부 수정·재검증했으며, 이후 전 게이트가 GREEN이다.

### 16.8 후속 해소 (2026-12-20, 사용자 요청 — §16.6 잔여 2건)

사용자 지시로 §16.6의 미해소 2건을 해소했다. `packages/layout-session`은 계획 §1.3이 수정 0건을 요구했으나, `intent` 감사 계약 완성을 위해 **사용자 요청에 따른 가산적 변경 1건**(`AgentAuditEntry`에 `book-edit` 변형 추가)을 수행했다 — 기존 변형·API·동작 무변경.

1. **`intent` 전달·소비 완성**
   - `packages/dto`: `BookApplyArgsSchema`에 `intent: z.string().min(1)` 추가. 테스트에 `intent` round-trip 및 누락/빈 문자열 거부 단언 추가.
   - `apps/dtp/api/.../book.tools.ts`: `forwardBookOp`가 `intent`를 `book.apply` 인자로 전달하고, `forward` 성공 후 `book-edit` 감사 엔트리(`kind: "book-edit"`, `layoutUid`, `bookUid`, `tool`, `intent`, `baseRevision`, `bookVersion`, `ops`, `targetIds = changedDocumentIds`)를 `ctx.audit`로 발행. 실패(throw) 시 발행하지 않음(CTS `forwardOps`와 동일 계약).
   - `packages/layout-editor/src/lib/layout-agent-executor.ts`: `BookApplyArgsSchema`가 `intent`를 포함하므로 `executeBookApply`의 idempotency payload 해시(`JSON.stringify(args)`)가 `intent`를 포함 — 동일 `idempotencyKey`·다른 `intent` 재전송은 `IDEMPOTENCY_CONFLICT`(cmd.apply와 동일 semantics). 테스트 추가.
   - `packages/layout-session/src/mcp/mcp.server.ts`: `AgentAuditEntry` 유니언에 `book-edit` 변형 추가(가산).
   - `apps/dtp/api/.../mcp.route.ts`: `buildAudit`에 `book-edit` 분기 — `LogModule.BOOK`·`LogAction.UPDATE`·`entityType: "Book"`·`entityUid: bookUid`, `after: { bookVersion, ops, changedDocumentIds }`, `metadata: { agentKey, oauthClientId, kind: "book-edit", tool, intent, baseRevision, layoutUid }`.
   - `apps/cts/api/.../page-layout/mcp.route.ts`: `buildAudit`에 `book-edit` 분기 추가(CTS에는 북 도구가 없으나 유니언 totality 유지).
   - 테스트: `book.tools.test.ts`에 `intent` forwarding 단언 + `book-edit` 감사 엔트리 단언 추가; `book-agent-executor.test.ts`에 idempotency 재전송/충돌 단언 추가.
2. **`BookAgentBridge.applyActiveDocument` 미사용 멤버 정리**
   - `layout-agent-executor.ts`의 `BookAgentBridge`에서 미사용 `applyActiveDocument` 멤버 제거, `layout-editor.tsx`의 `stableBookBridge` 위임 및 브리지 객체의 해당 배선 제거, `book-agent-executor.test.ts`의 브리지 목에서 제거.
   - 활성 문서 교체는 `saveBookChangedDocs`(book-io — `ctx.applyActiveDocument`) 단일 경로로 유지된다(기존 테스트 "applies changes to the active document"가 계속 단언).

**후속 해소 후 게이트 (전부 GREEN):** `pnpm -r typecheck` GREEN · `pnpm -r --workspace-concurrency=1 test` exit 0 (전 패키지 — `@publix/dto` 42, `layout-session` 88, `layout-editor` **903**, `dtp-api` **107**, `cts-api` 119, `layout-element` 1252 등) · `cts-dto`·`cts-api`·`cts-layout` 소비자 타입체크 GREEN.

### 16.9 검증 전문 서브에이전트 3분할 재감사 및 전수 보완 (2026-12-20)

> 사용자 요청에 따라 기존 §16 로그를 신뢰하지 않고, 읽기 전용 검증 전문 서브에이전트(`verification-specialist`) 3기를 병렬 투입해 전 수정 파일·신규 파일·테스트 단언·`RULES.md`·엔진우선주의 원칙을 처음부터 재감사했다.

#### 재감사 판정 요약
- **CRITICAL 결함:** 0건
- **엔진우선주의 위반:** 0건 (모든 번호/시드/접두사/각주 계산은 `packages/layout-element/src/engine/` 단일 소스, DOM 참조 없음)
- **CTS 무회귀 / `layout-element` 안정성:** `packages/layout-element/` 추가 수정 0건, CTS 변경은 `book-edit` 감사 분기(totality) 1건만 유지
- **발견 항목:** MAJOR 11건, MINOR 다수, NIT 다수 — 아래 내역 전부 직접 수정 완료(테스트 환경 제약 1건만 사유 명시).

#### 수정 완료 내역

1. **DTO · 스키마 (`@publix/dto`, `@publix/dtp-dto`)**
   - `packages/dtp/dto/src/output-job/output-job.schema.ts`: 공용 `BookDocumentUidsSchema`(비어 있지 않음 + 중복 거부 `.refine()`) 추출 후 `exportPdfOptionsSchema`에서 재사용.
   - `packages/dtp/dto/src/book/book.schema.ts`: `EnqueueBookPdfSchema`/`PackageBookSchema`가 `BookDocumentUidsSchema`를 재사용하도록 중복 제거. `ListCounterStateDtoSchema`에 음수 차단 추가(`counters: z.array(z.number().int().min(0))`, `prevLevel: z.number().int().min(-1)` — 엔진 초기 센티넬 `-1` 허용 확인).
   - `packages/dtp/dto/src/book/book.schema.test.ts`: 음수 `counters`·`prevLevel < -1` 거부 및 `prevLevel: -1` 허용 단언 추가.
   - `packages/dtp/dto/src/output-job/preset-resolution.test.ts`: 타입 캐스트(`as { status?: number }`) 대신 `instanceof HttpError` 단언으로 강화.
   - `packages/dto/src/agent/book-op.schema.ts`: `Book*OpSchema` 7개 변형 모두 `.strict()` 적용해 미지 키 침묵 스트립 방지.

2. **DTP API · MCP (`apps/dtp/api`)**
   - `apps/dtp/api/src/lib/scope-assertions.ts`: `loadOwnedOutputPreset`를 단일 `findUnique` 조회(404 / 403 `SCOPE_MISMATCH`)로 정리해 3중 쿼리 제거. 공용 `resolveEffectivePresetOptions` 헬퍼 추출.
   - `apps/dtp/api/src/modules/book/book.service.ts` · `document.service.ts`: 중복된 프리셋 해석/충돌/미지원 검증 블록을 `resolveEffectivePresetOptions` 단일 호출로 통합. `book.service.ts`의 `packageBook`에 `acquireAdvisoryLock(tx, 'dtp-book-package:' + book.uid)` 추가(동시 중복 잡 생성 레이스 차단), `assertDocumentUidsInBook`을 트랜잭션 내부(`tx`)로 이동(TOCTOU 제거).
   - `apps/dtp/api/src/modules/output-job/output-job.controller.ts`: `encodeRfc5987`로 `'`, `(`, `)`, `*` 문자까지 RFC 5987 준수 인코딩.
   - `apps/dtp/api/src/modules/mcp/tools/book.tools.ts`: `book.synchronize` 도구 설명 오타(`styles/styles options` → `styles and document options`) 수정.
   - `apps/dtp/api/src/modules/mcp/tools/book.tools.test.ts`: `forward` 거부(`VERSION_CONFLICT`) 시 `isError: true` 반환 및 `book-edit` 감사 미발행 검증 테스트 추가.

3. **PDF-gen 패키지 · 인쇄 (`apps/dtp/pdf-gen`, `apps/dtp/layout`)**
   - `apps/dtp/pdf-gen/src/daemon/output-job-worker.ts`:
     - 서브셋 `BOOK_PACKAGE` 매니페스트에서 제외된 `styleSourceDocumentId`를 `manifestEntries[0]?.id`로 보정.
     - 폰트 중복 제거 키를 raw `font.name`이 아닌 `font.uid` + sanitized zip 경로 충돌 감지(`-${uid.slice(0,8)}` 접미사)로 수정해 덮어쓰기 방지.
     - 단일 페이지 챕터 folio가 `[1–1]` 대신 `[1]`로 출력되도록 보정.
     - 누락/읽기 실패 폰트·에셋을 `Instructions.txt`의 `Missing / Skipped:` 섹션에 기록.
     - `saveAndComplete`와 `BOOK_PACKAGE` 완료 로직의 중복(약 30줄)을 `finalizeOutputJob` 헬퍼로 통합.
   - `apps/dtp/pdf-gen/src/daemon/output-job-worker.test.ts`: non-null assertion(`!`) 제거 및 서브셋 매니페스트 `styleSourceDocumentId` 보정 단언 추가.
   - `apps/dtp/layout/src/lib/print-book.ts`: `AbortSignal` 및 폴링 타임아웃(`DEFAULT_PRINT_POLL_TIMEOUT_MS`) 추가, `printBlobUrl`에 `error` 리스너·로드 타임아웃(`PRINT_IFRAME_LOAD_TIMEOUT_MS`)·`try/catch` 정리 로직을 넣어 iframe/blob URL 누수 방지.
   - `apps/dtp/layout/src/lib/book/api-book-adapter.ts`: `exportBookPdf`/`packageBook`의 중복 body 조립 간소화.

4. **PDF 렌더러 (`packages/pdf-renderer`)**
   - `packages/pdf-renderer/src/document-pdf/extract-post-data.ts`: `finalNoteSeeds` 방출을 `options.bookContext !== undefined` 조건으로 게이팅해 비-북(CTS) 경로에 북 전용 메타데이터가 새지 않도록 정리.
   - `packages/pdf-renderer/src/book-pdf/generate-book-pdf.ts`: `filterOutlinesForSubset`에서 제외된 부모 노드 아래의 포함된 자식 아웃라인을 승격하도록 수정. `!isRendered` 시드 전진 분기와 렌더 분기의 중복 준비 로직을 `buildDocExtractionBase` 헬퍼로 통합.
   - `packages/pdf-renderer/src/document-pdf/extract-post-data.book-notes.test.ts`: 파일 중간에 있던 `import`를 상단으로 이동. (`DEFAULT_FOOTNOTE_OPTIONS`는 `layout-element/engine` 공개 표면이 아니므로 엔진 패키지 무수정 원칙에 따라 인라인 헬퍼 유지.)

5. **편집기 · Book MCP 실행기 (`packages/layout-editor`)**
   - `packages/layout-editor/src/lib/layout-agent-executor.ts`:
     - `executeBookApply`에 `binding.scope.kind === "document"` 스코프 검증 추가(미충족 시 `OP_NOT_ALLOWED`).
     - idempotency payload 해시를 키 순서 무관 `_canonicalJson`으로 변경하고 키를 `book.apply:${key}`로 네임스페이스 분리.
     - 배치 실행 전 매니페스트 op 드라이런 사전 검증 추가(후속 무효 op로 앞선 op만 영속되는 부분 커밋 방지).
     - `saveBookChangedDocs`의 `failedIds`와 `loadDocsMap`의 `missingIds`를 확인해 실패 시 침묵 성공 대신 에러 반환.
     - `book.removeDocument`는 실제로 매니페스트에 존재하던 문서일 때만 `changedDocumentIds`에 포함.
     - `catch` 블록에서 `error.message` 보존 및 따옴표 스타일 통일.
   - `packages/layout-editor/src/hooks/use-book-runtime-context.ts`: 공용 `hasDocumentNoteActivity` 헬퍼 추출.
   - `packages/layout-editor/src/lib/refresh-book-numbering.ts`: `cloneListCounterState`·`hasDocumentNoteActivity` 재사용, `computeDocumentSeeds`에 더미 컨텍스트 대신 `resolveBookNumbering` 실 계산 결과(`formattedPageNumbers`, `effectivePageNumbers`, `formattedChapterNumber`, `pageCountText`) 전달, 중복 `engine.layout()` 호출 제거.
   - `packages/layout-editor/src/components/layout-editor.tsx`: 시드 추출/자동 저장 `useEffect`를 `engine.bookContext?.documentId === activeBookDocumentId`로 게이팅, `hasDocumentNoteActivity` 재사용, 자동 저장 실패 시 `logger.warn` 로깅 및 unmount/문서 전환 시 `setBookRevision` 가드 추가.
   - `packages/layout-editor/src/components/pane/book-pane.tsx`: `in-use` 툴팁에서 `lockUserName` 없을 때 끝 콜론 제거(`"in use"`), 문서 제거 시 `selectedDocumentIds`에서 해당 ID 정리, 중복 폴링 `useEffect` 2개를 `useOutputJobPolling` 훅으로 통합.
   - `packages/layout-editor/src/lib/book-agent-executor.test.ts`: 비-`document` 스코프 거부, `failedIds` 에러 보고, 드라이런 사전 검증(앞선 op 미저장), no-op `removeDocument` 단언 추가.

6. **문서 정합성**
   - `docs/plan/2026121602_DTP_ARCHITECTURE_DESIGN.md`, `docs/plan/2026121601_BOOK_EXTENSION_DESIGN_AND_IMPLEMENTATION_PLAN.md` §7.9, 본 문서 §16.1에서 `packages/layout-session` "무수정"으로 남아 있던 드리프트를 §16.8의 가산적 변경(`AgentAuditEntry` `book-edit` 변형 1건)과 일치하도록 정정.

#### 재검증 결과 (전부 GREEN)
| 패키지 | 결과 |
| --- | --- |
| `@publix/dto` | `tsc --noEmit` ✅ · `vitest run` 42/42 ✅ |
| `@publix/dtp-dto` | `tsc --noEmit` ✅ · `vitest run` 59/59 ✅ |
| `@publix/pdf-renderer` | `tsc --noEmit` ✅ · `extract-post-data.book-notes.test.ts` + `generate-book-pdf.test.ts` 18/18 ✅ |
| `@publix/layout-editor` | `tsc --noEmit` ✅ · `refresh-book-numbering.test.ts` + `book-agent-executor.test.ts` + `book-pane.test.tsx` 22/22 ✅ |
| `@publix/dtp-layout` | `tsc --noEmit` ✅ · `vitest run` 18/18 ✅ |
| `@publix/dtp-api` | `tsc --noEmit` ✅ · book/document/output-job/mcp/content-scanner/layout-session-ports 42/42 ✅ |
| `@publix/dtp-pdf-gen` | `tsc --noEmit` ✅ · `vitest run` 14/14 ✅ |

#### 남은 미적용 항목 (의도적 보류 / 사유)
- `output-job-worker.test.ts`에서 `createLocalFileBookAdapter` 직접 호출 재오픈 테스트는 패키지 경계(`apps/dtp/pdf-gen` → `apps/dtp/layout` import 불가) 때문에 직접 결합하지 않고, 매니페스트 스키마(`schemaVersion: 1`, `book.documents[].sourceRef`, 서브셋 `styleSourceDocumentId` 보정) 검증으로 대체했다.
- `generate-book-pdf.test.ts`·`refresh-book-numbering.test.ts`·`extract-post-data.book-notes.test.ts`의 인라인 `footnoteOptions` 헬퍼는 `DEFAULT_FOOTNOTE_OPTIONS`가 `packages/layout-element/src/index.ts`/`engine` 공개 표면이 아니므로, `packages/layout-element` 무수정 원칙을 지키기 위해 그대로 두었다.
- `refresh-book-numbering.test.ts`의 비활성 문서 실본문 시드 계산 테스트는 향후 보강 권고 항목으로 기록한다(기존 테스트 3/3 GREEN).

### 16.10 독립 재검증 전문 서브에이전트 3분할 감사 및 추가 수정 로그 (2026-12-20)

> 사용자 요청에 따라 기존 §16 로그를 신뢰하지 않고, 읽기 전용 검증 전문 서브에이전트(`verification-specialist`) 3기를 병렬 투입해 실제 소스/diff/테스트를 처음부터 다시 검증했다. `packages/layout-element/` 외부의 발견 항목(MAJOR·MINOR·NIT)은 전부 직접 수정·재검증했고, `packages/layout-element/` 내부 항목은 저장소 승인 규칙(`AGENTS.md`)에 따라 수정 보류하고 사용자 승인을 요청한다.

#### 감사 요약
- **CRITICAL:** 0건
- **엔진우선주의 위반:** 0건 (DOM 비참조 순수 계산, `resolveBookNumbering`·`computeDocumentNoteNumbers`·`cloneListCounterState`·`areListCounterSeedMapsEqual`·`book-ops.ts` 단일 소스 유지)
- **`packages/layout-element/` 외부 수정 완료:** MAJOR 3건, MINOR 다수, NIT 다수
- **`packages/layout-element/` 내부 승인 대기:** MAJOR 3건, MINOR 2건 (아래 별도 목록)

#### 수정 완료 내역 (`packages/layout-element/` 외부)

1. **DTP MCP · DB 스키마 문서 · 백엔드**
   - **[MAJOR] `apps/dtp/api/src/modules/mcp/tools/book.tools.test.ts`**: 모의 `hub`가 `getSnapshot` 대신 실제 계약인 `get: () => ({ layoutUid, userUid, userName, companyUid })`를 반환하도록 수정하고, `request` 1회 호출 + `{ ok: false, code: ErrorCode.VERSION_CONFLICT }` 응답을 명시 단언(기존 false-positive 테스트 해소).
   - **[MAJOR] `packages/dtp/db/docs/db-schema.md`**: `Enum 정의` 표의 `OutputJobTargetType`에 `BOOK_PACKAGE` 추가(문서 동기화 규칙 위반 해소).
   - **`apps/dtp/api/src/modules/output-job/output-job.service.ts` · `output-job.controller.ts`**: `Content-Disposition` 파일명에서 `;` 치환 처리, `BOOK_PACKAGE` 다운로드 이름에 워커 `.pubxbook`과 동일한 `sanitizePackageBaseName` 규칙 적용.
   - **`apps/dtp/api/src/modules/output-job/output-job.service.test.ts`**: 비ASCII + RFC 5987 특수문자(`도서(최종)'1;a.pdf`) 헤더 인코딩 검증 테스트 추가.
   - **`apps/dtp/api/src/modules/book/book.controller.ts`**: 로컬 `parseOrThrow` 헬퍼 제거(다른 컨트롤러와 동일하게 `.parse()` 직접 호출로 통일), `packageBook`·`exportPdf` 감사 `after`에 `documentUids` 조건부 기록.
   - **`apps/dtp/api/src/modules/book/book.service.test.ts`**: `docs[0]!.uid` non-null assertion 제거.
   - **`apps/dtp/api/src/modules/mcp/tools/book.tools.ts`**: 감사 엔트리 `tool` 필드를 `validatedOp.op`로 통일.
   - **`apps/dtp/api/ENDPOINT.md`**: 다운로드 파일명 설명에 RFC 5987 `filename*=UTF-8''...` 폴백 명시.
   - **`apps/dtp/pdf-gen/src/daemon/output-job-worker.ts`**: `extractOutputOptions`에서 중복 `documentUids` 거부 추가, 중복 `as boolean`/`as string[]` 캐스트 제거, 폰트 zip 경로 충돌 시 루프형 고유 접미사 보장.
   - **`packages/dtp/storage/src/storage.test.ts`**: 테스트 제목 `five` → `six` 정정.
   - **`packages/dto/src/agent/layout-session.schema.ts`**: JSDoc에 `apps/dtp/api`·`apps/dtp/layout` 공유 명시.

2. **PDF 렌더러 (`packages/pdf-renderer`)**
   - **`packages/pdf-renderer/src/book-pdf/generate-book-pdf.ts`**: 서브셋에서 제외된 missing 문서가 `completedDocs` 진행률을 100% 초과로 밀어 올리지 않도록 `if (isRendered(entry.id))` 가드 추가.
   - **`packages/pdf-renderer/src/document-pdf/extract-post-data.ts`**: `hasNoteItems`에 `doc.footnoteOptions !== undefined || doc.endnoteOptions !== undefined` 조건 추가(인라인 전용 각주/미주 토큰의 `finalNoteSeeds` 유실 방지).

3. **편집기 · 호스트 (`packages/layout-editor`, `apps/dtp/layout`)**
   - **[MAJOR] `packages/layout-editor/src/components/pane/book-pane.tsx`**: `BookPane` 렌더 함수 내부에 선언되어 있던 커스텀 훅 `useOutputJobPolling`을 모듈 스코프로 이동(Rules of Hooks 준수). `getOutputJob`이 `undefined` 반환 시 폴링이 영구 정지하지 않고 오류를 표시하도록 수정.
   - **`packages/layout-editor/src/lib/layout-agent-executor.ts`**: `_canonicalJson` 위 미종결 JSDoc 잔재 제거, `saveBookChangedDocs` 실패(`failedIds.length > 0`) 에러 코드를 `OP_INVALID` → `INTERNAL_ERROR`로 정정, `existedBefore` 검사를 `book.removeDocument` 분기 내부로 이동.
   - **`packages/layout-editor/src/lib/book-agent-executor.test.ts`**: `failedIds` 실패 코드 단언을 `ErrorCode.INTERNAL_ERROR`로 갱신.
   - **`packages/layout-editor/src/lib/refresh-book-numbering.ts`**: 활성 문서에 완전한 라이브 시드(`liveListSeeds` + `liveNoteSeeds.footnote/endnote`)가 모두 있을 때 중복 `computeDocumentSeeds` 레이아웃 생략.
   - **`packages/layout-editor/src/components/dialog/book-document-numbering-dialog.tsx`**: `MAX_PAGE_PREFIX_LENGTH = 8` 상수 추출.
   - **`apps/dtp/layout/src/lib/print-book.ts`**: 다운로드 `fetch`에 `options.signal` 전달.
   - **`apps/dtp/layout/src/lib/book/api-book-adapter.ts`**: `getOutputJob` 명시적 반환 타입(status 리터럴 유니언) 추가.
   - **신규/보강 테스트:**
     - `packages/layout-editor/src/lib/refresh-book-numbering.test.ts`: 비활성 문서 실본문 명명 목록(`continueAcrossBook: true`)에서 시드 계산·전파 검증 테스트 추가.
     - `apps/dtp/layout/src/lib/print-book.test.ts`: `AbortSignal` 취소, 폴링 타임아웃, 다운로드 실패, `iframe` `error` 이벤트 및 로드 타임아웃(30s) 정리 테스트 추가.
     - `packages/layout-editor/src/components/pane/book-pane.test.tsx`: `packageBook` 서브셋/완료/다운로드 링크/`undefined` 상태 오류 및 문서 제거 시 선택 ID 정리 테스트 추가.

#### 검증 결과 (전부 GREEN)
| 패키지 | 결과 |
| --- | --- |
| `@publix/dto` | `tsc --noEmit` ✅ |
| `@publix/dtp-storage` | `vitest run` 8/8 ✅ |
| `@publix/dtp-api` | `tsc --noEmit` ✅ · `book.tools.test.ts` 5/5 ✅ · `output-job.service.test.ts` 7/7 ✅ |
| `@publix/dtp-pdf-gen` | `tsc --noEmit` ✅ · `vitest run` 14/14 ✅ |
| `@publix/pdf-renderer` | `tsc --noEmit` ✅ · `extract-post-data.book-notes.test.ts` + `generate-book-pdf.test.ts` 18/18 ✅ |
| `@publix/layout-editor` | `tsc --noEmit` ✅ · `refresh-book-numbering.test.ts` 4/4 ✅ · `book-agent-executor.test.ts` 8/8 ✅ · `book-dialogs.test.tsx` 4/4 ✅ · `book-pane.test.tsx` 13/13 ✅ |
| `@publix/dtp-layout` | `tsc --noEmit` ✅ · `print-book.test.ts` 5/5 ✅ |

#### `packages/layout-element/` 승인 대기 항목 (미수정)
`AGENTS.md` 규칙에 따라 사용자 승인 전 `packages/layout-element/`를 수정하지 않았다.
1. **[MAJOR] `src/engine/page-engine.ts:1043-1082`** — `_commitNonEditingTextEngines`가 `!ce.hasPendingChanges` 가드 없이 `if (ce.dirty)`로 `layoutText()`를 호출하여 편집 세션 커밋 계약을 깨뜨릴 수 있음.
2. **[MAJOR] `src/engine/note-numbering.ts:314-320, 411-424` + `src/engine/document-engine.ts:354-362`** — `finalNoteSeeds`가 항상 `{ footnote, endnote }` 두 키를 기본값 `1`로 방출하여, 각주만 있는 선행 문서가 후행 문서의 `endnoteOptions.startAt: 10`을 `1`로 덮어쓸 수 있음.
3. **[MAJOR] `src/engine/note-numbering.ts:317, 360-361, 411-417`** — 북 첫 문서에서 `continueAcrossBook: true`여도 `incomingFnSeed === undefined`이면 스토리 재시작이 억제되지 않으며, `fnLastAssigned`가 `Math.max` 대신 마지막 출현 값으로 덮어써짐.
4. **[MINOR] `src/engine/note-numbering.ts:318`** — `fnContinueKey = "book-continue"`를 모듈 상수(`SCREAMING_SNAKE_CASE`)로 추출 권고.
5. **[MINOR] `src/engine/note-numbering.ts:380-391, 418-423`** — 미주 `restartEvery: 'story'` + `continueAcrossBook: true` 조합에서 문서 경계 시드가 줄어드는 동작 정책 확정·문서화 필요.
