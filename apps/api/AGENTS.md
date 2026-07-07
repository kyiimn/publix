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
prisma/          # Prisma schema and migrations — outside src/
src/
├── app.ts          # Express entry point
├── lib/            # Prisma client singleton, shared utilities
├── middlewares/     # Shared Express middlewares (IP filter, etc.)
├── modules/        # Feature modules (flat structure per module)
│   └── auth/      # Each module: types, service, controller, route, middleware
├── test/           # Integration test setup
└── generated/      # Prisma client output — do not edit manually
```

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
| API endpoints     | `ENDPOINT.md`                     |
| DB schema         | `prisma/schema.prisma`            |
| Env vars          | `.env.example`                    |