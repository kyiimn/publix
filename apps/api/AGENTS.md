# apps/api — AGENTS.md

This file covers only `apps/api`-specific rules. Everything else inherits from root.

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

DB access: `import { prisma } from "@paper-gen/db"` — Prisma client and schema live in `packages/db`.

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

## SAFETY & PERMISSIONS

**Autonomous:** read files, `tsc --noEmit`, single test.

**Require approval:** `pnpm add/remove`, `git push`, file/dir deletion, `db:migrate`, build/deploy.

---

## GIT CONVENTIONS

Inherits from `/AGENTS.md`. Conventional Commits. Pass `tsc --noEmit` before PR.

---

## FILE REFERENCES

```
@apps/api/AGENTS.md      # this file
@RULES.md                     # root coding rules (required)
@apps/api/ARCHITECTURE.md # Module layer rules + code templates
```

| When              | Load                              |
| ----------------- | --------------------------------- |
| Writing code      | `RULES.md#code-standards`         |
| Module/layer work | `ARCHITECTURE.md`                 |
| Using the logger  | `RULES.md#logger`                 |
| Implementing API  | `RULES.md#contract-compliance`    |
| Adding error codes| `packages/core/src/lib/error-codes.ts` |
| API endpoints     | `ENDPOINT.md`                     |
| DB schema         | `packages/db/prisma/schema.prisma`|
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
   import { ErrorCode } from "@paper-gen/core";
   import { HttpError } from "@/lib/http-error";

   throw new HttpError(404, "Article not found", ErrorCode.NOT_FOUND);
   ```
3. **No UI change needed** — `layout-ui` and `system-ui` call `resolveErrorMessage(code, message, status)` from `@paper-gen/core`, which automatically maps the new code to its Korean message.

### Direct `res.status().json()` responses

When sending error responses directly (bypassing `HttpError`, e.g. in middleware), include the `code` field:

```typescript
import { ErrorCode } from "@paper-gen/core";

res.status(403).json({ ok: false, message: "Company context required", code: ErrorCode.COMPANY_REQUIRED });
```

### Rules

- **Do** register every new error code in `packages/core/src/lib/error-codes.ts` before using it in the API.
- **Do** use `ErrorCode.XXX` constants — never raw string literals like `"NOT_FOUND"`.
- **Do** add a Korean message to `ERROR_MESSAGES_KR` at the same time (the compiler will remind you).
- **Don't** define error code → message mappings in `apps/layout-ui` or `apps/system-ui` — they are centralized in `@paper-gen/core`.
- **Don't** throw plain `Error` for expected error conditions — use `HttpError` with a code so the response includes a machine-readable `code` field.