# publix — AGENTS.md

**Stack:** TypeScript (strict) · pnpm workspaces
**Package Manager:** pnpm
**Rules:** [`RULES.md`](./RULES.md)

---

## PROJECT STRUCTURE

```
publix/
├── apps/
│   ├── cts/
│   │   ├── api/            # API server (Express + flat module + Prisma)
│   │   ├── layout/         # 지면 편집 UI (React + shadcn/ui + Tailwind 4)
│   │   ├── system/         # 시스템 관리 UI (React + TanStack Router) — /system API 모듈 전용, 업체 스코프 밖, IP 제어
│   │   └── pdf-gen/        # @publix/cts-pdf-gen — PDF/TIFF generator CLI (LOCAL/FTP transfer; consumes @publix/pdf-renderer)
│   └── dtp/
│       ├── api/            # DTP API server (Express + flat module + Prisma; Phase C)
│       ├── layout/         # DTP 편집기 호스트 (React + DTP_PROFILE + BookHostAdapter; Phase D)
│       ├── pdf-gen/        # @publix/dtp-pdf-gen — OutputJob 폴링 출력 데몬 (Phase C)
│       └── system/         # DTP 관리 콘솔 (React + TanStack Router) — /system 부트스트랩 API, 업체 스코프 밖, IP 제어 (Phase E)
├── packages/
│   ├── cts/
│   │   ├── db/              # CTS Prisma client + generated types (single source of truth)
│   │   │   ├── prisma/      # Prisma schema (schema.prisma) + config
│   │   │   └── src/         # PrismaClient singleton, generated client, error helpers
│   │   ├── dto/             # CTS DTOs, Zod schemas, and API type definitions (single source of truth)
│   │   │   └── src/         # DTO interfaces, Zod schemas, request/response types, enums
│   │   └── storage/         # CTS storage provider + path builders (single source of truth)
│   │       └── src/         # LocalStorageProvider, buildStoragePath, parsePubDateToDate
│   ├── dtp/
│   │   ├── db/              # @publix/dtp-db — DTP Prisma client + schema + resolveEffectiveResources
│   │   ├── dto/             # @publix/dtp-dto — DTP Zod schemas, responses, permission evaluator
│   │   ├── storage/         # @publix/dtp-storage — DTP storage provider + path builders
│   │   └── ui/              # @publix/dtp-ui: DTP 공용 admin CRUD 컴포지트 (dept/user 다이얼로그·컬럼·포맷 헬퍼)
│   ├── core/                # Shared configs and libraries
│   │   ├── tsconfig/        # Base tsconfig variants (base, app, react-lib)
│   │   └── src/             # Shared types/utils entry point
│   ├── imaging/             # Image processing library for print workflows (Node.js)
│   │   └── src/             # Clip path extraction, mask rendering, color conversion
│   ├── layout-session/      # @publix/layout-session — shared WS session hub + MCP/OAuth core (host-injected ports)
│   │   └── src/             # session (hub/gateway), mcp (server/tools/resources), oauth (OAuth 2.1 core), http
│   ├── pdf-renderer/        # @publix/pdf-renderer — domain-agnostic PDF rendering core (IoC providers)
│   │   └── src/             # document-pdf (extractPostData/renderPdf/mergePdfs/print-marks/xref), adapters
│   ├── layout-element/     # Custom layout engine (Web Components + React wrapper)
│   │   └── docs/            # API & component docs (API.md, REACT_COMPONENT.md)
│   ├── layout-editor/      # 지면 편집기 공유 패키지 (React — LayoutEditor, 에디터 훅, 메타데이터, 세션 클라이언트)
│   │   ├── docs/            # 설계 문서 (ARCHITECTURE, HOST_INTEGRATION, PANEL_REGISTRY, PREFLIGHT, FEATURES, THREAD_EDITING, LOCKUP, FRAME_TREE_PANEL, PAGE_MANAGEMENT, AGENT_SESSION)
│   │   └── src/             # components(목적별 그룹: toolbar/context-menu/text-style/pattern/page/features/panel/frame/util + pane/dialog/ribbon), hooks, lib, contexts — consumed as TS source
│   ├── dto/                  # 중립 DTO (제품 무관 — op/session/summary/apply-result, zod)
│   │   └── src/agent/        # layout-op.schema, layout-session.schema, layout-op.response, summary.response, limits — consumed as TS source
│   └── ui/                  # Shared UI framework: shadcn/ui (Base UI) + TanStack Table (single source of truth)
│       └── src/             # components/ui, components/data-table, hooks, lib (cn, cmyk-to-rgb)
├── AGENTS.md
├── RULES.md
├── pnpm-workspace.yaml
├── package.json
└── tsconfig.json
```

Import via package name. Never use relative paths across package boundaries.

```jsonc
// Each package's tsconfig.json
{ "extends": "@publix/core/tsconfig/app.json" }
```

---

## COMMANDS

| Task          | Command                    | Where                 |
| ------------- | -------------------------- | --------------------- |
| Type check    | `pnpm tsc --noEmit`        | package dir           |
| Test (single) | `pnpm vitest run {path}`   | package dir           |
| Test (all)    | `pnpm -r test`             | root                  |
| Build         | `pnpm build`               | explicit request only |

Type-check and test: run autonomously after implementation. Build/deploy: require user approval.

---

## SAFETY & PERMISSIONS

**Autonomous:** read files, `tsc --noEmit`, single test file.

**Require approval:** `pnpm add/remove`, `git push`, branch/PR creation, file/directory deletion, full build/deploy, **git commit**.

**Git commits only when explicitly instructed.** Do not commit changes automatically, even after completing implementation. Only run `git commit` when the user explicitly asks to commit.

**Require approval for `packages/layout-element/`:** Any modification to the `layout-element` package — code changes, type changes, API changes, documentation updates — requires explicit user approval. This package is a shared layout engine used across multiple apps and its stability is critical. Only modify it when the user explicitly requests it or approves a proposed change.

**UI components belong in `packages/ui` (`@publix/ui`):** All UI components — shadcn/ui primitives, data-table, shared hooks, `cn()` — are added to `packages/ui`, never to an app's local `components/ui/`. Apps import from `@publix/ui`. See `packages/ui/AGENTS.md` and `packages/ui/RULES.md` for the package rules.

**UI 설계·UX·프로그래밍 표준은 [`DESIGNS.md`](./DESIGNS.md)를 따른다.** 디자인 토큰, 컴포넌트 규격, UX 규칙, UI 프로그래밍 규칙의 단일 표준 문서다. 새 프로젝트는 이 문서만으로 UI 규칙을 재현할 수 있어야 한다.

---

## PLAN IMPLEMENTATION CHECKLIST

When implementing a written plan (`docs/*_IMPLEMENTATION_PLAN.md`, `.omo/plans/*.md`, etc.), apply these rules **before delegating** and **before declaring completion**. A plan's verification section is a binding acceptance contract, not optional guidance.

### Before delegating

1. **Map plan → acceptance criteria.** Extract every explicit deliverable: files to create/modify, and every named test file with its exact path, plus byte-identity / serialization contracts. Assign each plan-named test to exactly one work unit as a file-path deliverable — never absorb it into "existing tests still pass".
2. **Topology preflight.** Map which packages consume each other via built `dist/` output vs. TypeScript source. If a downstream package depends on a rebuilt `dist/`, obtain build approval **up front** — or mark that downstream track `blocked/unverifiable`. Source edits are not "propagated" until the build runs.

### Verification (definition of done)

3. **"Existing tests pass" is never evidence for new code.** Every new code path needs a test that fails on a wrong implementation (geometry → assert numeric outputs; PDF → assert operator presence). Type-checking does not catch coordinate/sign errors.
4. **Done = typecheck green AND every plan-mandated test exists and passes AND downstream consumers compile.** A track whose verification is blocked (e.g. stale `dist/`) is reported as **unverified**, never folded into a green result.

### Higher-risk plan sections

5. **Sections specified only at a high level (no exact code) are high-risk.** Require test-first, or manually review the derived math / coordinate systems, before accepting the result.
6. **No duplicate implementation.** Instruct work units to search for and reuse already-exported utilities; never reimplement a function that a dependency already exports.

---

## GIT CONVENTIONS

- Branch: `feature/{task}` · `fix/{issue}` · `chore/{task}`
- Commits: Conventional Commits (`feat:` `fix:` `chore:` `docs:` `refactor:` `test:`)
- Pass `tsc --noEmit` before PR.

---

## FILE REFERENCES

Load `RULES.md` before starting **any** work — coding, refactoring, debugging, planning, reviewing, or running `/start-work`. Never skip this step.

```
@AGENTS.md   # this file
@RULES.md    # coding rules (required)
```

Load only the relevant section anchor:

| When                 | Section                                  |
| -------------------- | ---------------------------------------- |
| Writing/editing code | `RULES.md#code-standards`                |
| Directory barrels / re-exports | `RULES.md#barrels`              |
| Adding/using UI components | `RULES.md#ui` (`packages/ui/RULES.md`)  |
| UI 설계·UX·프로그래밍 표준 (토큰·컴포넌트·UX·구현 규칙) | `DESIGNS.md` |
| Using the logger     | `RULES.md#logger`                        |
| DTO / API types      | `RULES.md#dto`                           |
| Implementing API     | `RULES.md#contract-compliance`           |
| Error codes          | `packages/core/src/lib/error-codes.ts`  |
| PDF renderer / IoC  | `packages/pdf-renderer/src/adapters/book-data-source.adapter.ts` |
| Layout session WS/MCP/OAuth core | `packages/layout-session/src/` |
| z-index change/verification | `RULES.md#z-index`                       |
| Typesetting unit conversion (Q·H·Em·U) | `RULES.md#units`              |
| API structure/layers | package `ARCHITECTURE.md`                |
| API company isolation (`companyUid`) | `apps/cts/api/ARCHITECTURE.md` → "Company isolation" |
| Frontend structure   | package `ARCHITECTURE.md`                |
| CLI structure        | package `ARCHITECTURE.md`                |
| layout-element (vanilla JS) | `packages/layout-element/docs/API.md` |
| layout-element (React)      | `packages/layout-element/docs/REACT_COMPONENT.md` |
| Paragraph text rendering     | `packages/layout-element/docs/TEXT_ENGINE.md` |
| Font & color management     | `packages/layout-element/docs/RESOURCE.md` |
| Text editing mode           | `packages/layout-element/docs/EDITING_TEXT.md` |
| 공유 편집 코어·표면 어댑터 (본문·각주 공통) | `packages/layout-element/docs/EDITING_TEXT.md` §18 + `packages/layout-element/RULES.md` §2.13 |
| Layout editing mode         | `packages/layout-element/docs/EDITING_LAYOUT.md` |
| Rulers, user guides & smart snap | `packages/layout-element/docs/RULER_GUIDES_SMART_SNAP.md` |
| Insert mode                 | `packages/layout-element/docs/EDITING_INSERT.md` |
| Frame rotation & cross-page span (회전·면 걸침) | `packages/layout-element/docs/ENGINE.md` § 13·§ 14 + `docs/FRAME_HISTORY.md` (이력) |
| Frame lockup (프레임 묶음) | `packages/layout-element/docs/ENGINE.md` § 15 + `docs/EDITING_LAYOUT.md` § 14 + `docs/FRAME_HISTORY.md` § 5 |
| Frame visibility (표시/숨김, visible) | `packages/layout-element/docs/ENGINE.md` §16 (데이터·인쇄·오버랩·스레딩) + `packages/layout-element/docs/EDITING_LAYOUT.md` §15 (편집·UI) — 이력 §9 |
| 재단 여백(bleed) · 출력 모드 | `packages/layout-element/docs/ENGINE.md` §18 · `packages/pdf-renderer/src/document-pdf/` `extract-post-data.ts`/`render-pdf.ts` · layout-editor `PAGE_MANAGEMENT.md` §4.6 |
| EditManager events          | `packages/layout-element/docs/EDITING_EVENTS.md` |
| 지면 편집기 공유 패키지 (LayoutEditor) | `packages/layout-editor/AGENTS.md` — 패널 레지스트리(D-1)·피처 구성(D-7) 계약 |
| LayoutEditor 아키텍처·호스트 계약·편집기 UI 설계 | `packages/layout-editor/docs/` — ARCHITECTURE · HOST_INTEGRATION · PANEL_REGISTRY · PREFLIGHT · FEATURES · STYLE_AND_COLOR_EDITING · FRAME_PROPERTIES · THREAD_EDITING · LOCKUP · FRAME_TREE_PANEL · PAGE_MANAGEMENT · AGENT_SESSION |
| Imaging (clip path, mask, color) | `packages/imaging/src/` |
| UI components (shadcn/ui, data-table) | `packages/ui/src/` — import from `@publix/ui` |
| DB schema            | `packages/cts/db/prisma/schema.prisma`       |
| DB schema doc (sync required) | `docs/db-schema.md` (`packages/cts/db/AGENTS.md` → DB SCHEMA DOC SYNC) |
| Env vars             | `.env.example`                           |