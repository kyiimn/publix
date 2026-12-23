# DTP E2E (`e2e/dtp`)

Playwright integration suite for webDTP (Phase E / WU-E02). It drives the real
DTP API, the PDF output daemon, the DTP layout editor host, and the DTP system
console. Scenarios 1–7 of `docs/plan/2026121801_DTP_IMPLEMENTATION_PLAN.md` plus the publication
initialization flow (`docs/plan/2026122201_DTP_PUBLICATION_INIT_IMPLEMENTATION_PLAN.md`) are covered:

| Scenario | Spec |
| --- | --- |
| WU-E01 bootstrap console UI (`system` → ADMIN account → `layout` login) | `tests/bootstrap-console.spec.ts` |
| 2. Status/permission E2E (409/403 blocks, fork → editable) | `tests/workflow-permissions.spec.ts` |
| 3. Async output E2E (202 → RUNNING progress → COMPLETED → PDF page/spine/saddle) | `tests/async-output.spec.ts` |
| 4. Storage-neutral parity (DB adapter daemon vs `.pubxbook` CLI) | `tests/storage-parity.spec.ts` |
| 5. Screen↔PDF parity (font ALLOWLIST + color OVERRIDE) | `tests/screen-pdf-parity.spec.ts` |
| 6. MCP E2E (browser consent → tool call → editor DOM) | `tests/mcp-reflection.spec.ts` |
| 7. Asset immutability (v1/v2 bytes, `isOutdated`, re-place → PDF v2) | `tests/asset-immutability.spec.ts` |
| 8. Publication initialize (템플릿 저장 UI → 북 구성 템플릿 API → 마법사 UI → 편집기; `newTitle` API) | `tests/initialize-flow.spec.ts` |

Scenario 1 (monorepo gates + CTS non-regression) is run with the workspace commands
(`pnpm -r typecheck`, `pnpm -r --workspace-concurrency=1 test`, `pnpm test:e2e`).

## Prerequisites

1. Local DTP PostgreSQL (`DTP_DATABASE_URL`) with migrations applied (`prisma migrate status` up to date).
2. DTP API running on `http://localhost:3100` (`apps/dtp/api`).
3. DTP PDF daemon running (`apps/dtp/pdf-gen`, e.g. `DTP_PDFGEN_POLL_INTERVAL_MS=100 pnpm --filter @publix/dtp-pdf-gen exec vite-node src/index.ts`).
4. DTP layout dev server running on `http://localhost:5273` with
   `VITE_API_ORIGIN=http://localhost:3100` (`apps/dtp/layout`).
   The layout session WebSocket uses `/api/ws/layout`, which the Vite dev proxy forwards to the API.
5. DTP system dev server running on `http://localhost:5274` with
   `VITE_API_ORIGIN=http://localhost:3100` (`apps/dtp/system`).
6. Built `packages/layout-element/dist/layout-element-engine.mjs` (`pnpm --filter layout-element build`),
   required by `lib/fixtures.ts` when constructing 3-document TOC/cross-ref book fixtures.

Example (from the repository root):

```bash
pnpm --filter @publix/dtp-api exec vite-node src/app.ts
DTP_PDFGEN_POLL_INTERVAL_MS=100 pnpm --filter @publix/dtp-pdf-gen exec vite-node src/index.ts
VITE_API_ORIGIN=http://localhost:3100 pnpm --filter @publix/dtp-layout exec vite --port 5273 --strictPort
VITE_API_ORIGIN=http://localhost:3100 pnpm --filter @publix/dtp-system exec vite --port 5274 --strictPort
```

Override endpoints when needed:

- `DTP_E2E_API_URL` (default `http://localhost:3100`)
- `DTP_E2E_UI_URL` (default `http://localhost:5273`)
- `DTP_E2E_SYSTEM_URL` (default `http://localhost:5274`)

## Run

```bash
pnpm test:e2e:dtp
# or a single spec:
pnpm exec playwright test --config e2e/dtp/playwright.config.ts async-output
```

The suite uses one worker and creates/deletes its own isolated company per spec
through the `/system` bootstrap API. It requires no pre-seeded accounts.

## Helper notes

- `lib/pdf.ts` loads `pdf-lib` from `apps/dtp/pdf-gen` and extracts page count,
  `/Link /GoTo` annotations, `/Outlines`, embedded font names, image XObject sizes
  and decoded content operators — no e2e dependency was added to the root workspace.
- `lib/fixtures.ts` generates deterministic PNGs, builds 3-document TOC/cross-ref
  book fixtures via the built `layout-element` engine, and invokes the
  `.pubxbook` CLI (`apps/dtp/pdf-gen/src/scripts/render-pubxbook-cli.ts`) for the
  storage-neutral parity check.
- `lib/oauth.ts` runs the OAuth 2.1 consent flow (`register → authorize → consent
  → token`) without the CTS-only `/admin/oauth/grants` endpoint.
- The standalone Playwright runner does not resolve workspace package aliases for
  TypeScript source helpers, so `lib/pdf.ts` and `tests/async-output.spec.ts`
  import pure helpers (`cmykPercentToByte`, `calcSpineWidthMm`,
  `isSaddleStitchPageCountCompliant`) via relative paths into `packages/`.
- `tests/screen-pdf-parity.spec.ts` verifies `/resources` (`resolveEffectiveResources`)
  ↔ PDF font allowlist and CMYK operator parity. Browser-side `0–100` → `0–255`
  conversion is verified directly by `apps/dtp/layout/src/lib/layout-loader.test.ts`.

## Last recorded run (2026-12-22)

- `pnpm test:e2e:dtp`: **11 passed** (8 spec files, 1.1m) — includes the new
  `initialize-flow` scenario (템플릿 저장 UI → 북 구성 템플릿 API → 마법사 UI → 편집기 + newTitle 트랜잭션).
  - export `202` elapsed ≈ 14–18 ms (asserted < 100 ms).
  - 3-doc book (60 pages) observed `RUNNING` with intermediate progress (`66%`), then `COMPLETED` (100%).
  - Storage parity: daemon PDF and `.pubxbook` CLI PDF both produced 9 pages, 4 `/Link /GoTo` annotations, and 3 outlines (`서문`/`제1장`/`제2장` at pages 0/2/6).
- CTS non-regression: `pnpm -r typecheck` GREEN; `pnpm -r --workspace-concurrency=1 test` exit 0; CTS MCP e2e **49/49**.
  - Note: the single-client CTS MCP spec makes more requests within one minute
    than the default in-process `AGENT_RATE_LIMIT_BURST=60` allows, so the CTS API
    process was started for the gate with `AGENT_RATE_LIMIT_BURST=300` /
    `AGENT_RATE_LIMIT_PER_MIN=600` (no code or `.env` change). Without the override,
    the last `layout.undo` test intermittently received `RATE_LIMITED`.
