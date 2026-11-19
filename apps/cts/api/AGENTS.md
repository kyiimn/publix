# apps/cts/api — AGENTS.md

This file covers only `apps/cts/api`-specific rules. Everything else inherits from root.

> **Required:** Load root `/RULES.md` before running `/start-work`.
> Find root: `git rev-parse --show-toplevel`

| Inherited                | Source                     |
| ------------------------ | -------------------------- |
| TypeScript strict config | `/RULES.md#code-standards` |
| Naming conventions       | `/RULES.md#code-standards` |
| Private member `_` prefix | `/RULES.md#code-standards` |
| Type / function style    | `/RULES.md#code-standards` |
| Bundling rules           | `/RULES.md#code-standards` |

**Package role:** Express REST API — flat module architecture + Prisma
**Package type:** API server app
**Architecture:** [`ARCHITECTURE.md`](./ARCHITECTURE.md)

---

## STRUCTURE

```
src/
├── app.ts          # Express entry point
├── lib/            # Shared utilities (request guards, http error, db-error helpers)
├── middlewares/     # Shared Express middlewares (IP filter, etc.)
├── modules/        # Feature modules (flat structure per module)
│   └── auth/      # Each module: types, service, controller, route, middleware
└── test/           # Integration test setup
```

DB access: `import { prisma } from "@publix/cts-db"` — Prisma client and schema live in `packages/cts/db`.

Dependency direction: `route → controller → service → (Prisma + types)`

---

## COMMANDS

| Task            | Command                         |
| --------------- | ------------------------------- |
| Dev server      | `pnpm dev`                      |
| Build           | `pnpm build`                    |
| Test            | `pnpm test`                     |
| Type check      | `pnpm typecheck`                |
| Prisma generate | `pnpm db:generate`              |
| Migrate         | `pnpm db:migrate --name <name>` |
| Push schema     | `pnpm db:push`                  |

---

## `/system` MODULE — DO NOT ADD AUTH

The `/system` module is a **system administration area** that transcends the normal company-scoped data model. It is intentionally not protected by `authenticate` or any role middleware.

- **Security boundary = IP allowlist only.** `allowIP(ADMIN_ALLOWED_IPS)` at the `app.ts` mount point is the sole access gate.
- No JWT, no `req.user`, no `requireCompanyScope`. Scope is resolved from URL params (`:companyUid`, `:mediaUid`).
- The `cts/system` frontend (`apps/cts/system`) is the dedicated admin console — separate from `cts/layout`, connects to `/system` only.

**Do NOT "fix" the missing `authenticate` / `requireAdmin` on `/system`.** It is intentional design, not a vulnerability. If tighter access control is needed, tighten `ADMIN_ALLOWED_IPS` or add network-level controls (VPN/bastion), not application-layer auth.

See `ARCHITECTURE.md` → "`/system` module — system admin area" for full details.

---

## Company isolation (`companyUid` scoping)

**Every non-system module must enforce `companyUid` isolation at the service layer.** `requireCompanyScope` middleware only checks that `req.user.companyUid` exists — it does NOT prevent a user from passing another company's entity uid in the request body.

### Rules

- **Every Prisma `where` clause must include `companyUid`** — directly (`companyUid`) or indirectly (`media: { companyUid }`, `plan.publish.media.companyUid`).
- **`create` methods must verify every foreign-key uid in the DTO** (`mediaUid`, `editionUid`, `deptUid`, `adRegionUid`, etc.) using `assert*Ownership` helpers from `@/lib/scope-assertions` before the Prisma create call.
- **`getByUid` methods must post-check ownership** — fetch the `companyUid`-bearing relation and compare. Throw 404 on mismatch.
- **Controllers must extract `companyUid` from `requireUser(req)` and pass it as the first argument to every service call.**

See `ARCHITECTURE.md` → "Company isolation" for the full rules, helper table, and code examples.

---

## SAFETY & PERMISSIONS

**Autonomous:** read files, `tsc --noEmit`, single test.

**Require approval:** `pnpm add/remove`, `git push`, file/dir deletion, `db:migrate`, build/deploy.

---

## GIT CONVENTIONS

Inherits from `/AGENTS.md`. Conventional Commits. Pass `tsc --noEmit` before PR.

---

## FILE REFERENCES

```
@apps/cts/api/AGENTS.md      # this file
@RULES.md                     # root coding rules (required)
@apps/cts/api/ARCHITECTURE.md # Module layer rules + code templates
```

| When              | Load                              |
| ----------------- | --------------------------------- |
| Writing code      | `RULES.md#code-standards`         |
| Module/layer work | `ARCHITECTURE.md`                 |
| Using the logger  | `RULES.md#logger`                 |
| Implementing API  | `RULES.md#contract-compliance`    |
| Adding error codes| `packages/core/src/lib/error-codes.ts` |
| API endpoints     | `ENDPOINT.md`                     |
| Authentication    | `AUTH.md`                         |
| DB schema         | `packages/cts/db/prisma/schema.prisma`|
| Env vars          | `.env.example`                    |

---

## ERROR CODES

All API error codes and their Korean user-facing messages are centrally managed in `packages/core/src/lib/error-codes.ts`. This file is the single source of truth — error codes must never be defined as ad-hoc string literals in service/middleware/controller files.

### How to add a new error code

1. **Define the code** in `packages/core/src/lib/error-codes.ts`:
   - Add the code to the `ErrorCode` const object (grouped by domain: AUTH, SCOPE, LAYOUT, PLAN, LOCK, FILE, PRINT, AI, STORAGE, GENERIC).
   - Add the Korean message to `ERROR_MESSAGES_KR` in the same file. TypeScript enforces exhaustiveness — omitting the message is a compile error.
2. **Throw with the code** in the API service/middleware:
   ```typescript
   import { ErrorCode } from "@publix/core";
   import { HttpError } from "@/lib/http-error";

   throw new HttpError(404, "Article not found", ErrorCode.NOT_FOUND);
   ```
3. **No UI change needed** — `cts/layout` and `cts/system` call `resolveErrorMessage(code, message, status)` from `@publix/core`, which automatically maps the new code to its Korean message.

### Direct `res.status().json()` responses

When sending error responses directly (bypassing `HttpError`, e.g. in middleware), include the `code` field:

```typescript
import { ErrorCode } from "@publix/core";

res.status(403).json({ ok: false, message: "Company context required", code: ErrorCode.COMPANY_REQUIRED });
```

### Rules

- **Do** register every new error code in `packages/core/src/lib/error-codes.ts` before using it in the API.
- **Do** use `ErrorCode.XXX` constants — never raw string literals like `"NOT_FOUND"`.
- **Do** add a Korean message to `ERROR_MESSAGES_KR` at the same time (the compiler will remind you).
- **Don't** define error code → message mappings in `apps/cts/layout` or `apps/cts/system` — they are centralized in `@publix/core`.
- **Don't** throw plain `Error` for expected error conditions — use `HttpError` with a code so the response includes a machine-readable `code` field.