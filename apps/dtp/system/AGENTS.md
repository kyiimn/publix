# system — AGENTS.md

**Package Manager:** pnpm
**Package role:** DTP system admin console — the bootstrap entry point outside company scope (consumes the IP-whitelisted `/system/*` API).
**Rules:** root [`RULES.md`](../../../RULES.md) and [`AGENTS.md`](../../../AGENTS.md)

## STRUCTURE

```
src/
├── main.tsx                 # Router bootstrap + API origin
├── routeTree.gen.ts         # TanStack Router route tree (generated)
├── routes/                  # __root, index, company, dept, user
├── components/
│   ├── layout/              # AppShell (nav groups) — @publix/ui AppShell wrapper
│   ├── company/             # columns + CompanyDialog (company list/create/edit)
│   ├── dept/                # columns + DeptDialog (per-company department CRUD)
│   └── user/                # columns + UserDialog (basic account creation, ADMIN/OPERATOR/MEMBER)
├── lib/
│   ├── fetch-system-companies.ts # Company dropdown loader (limit=100, warning log)
│   ├── format-date.ts       # Shared Korean short-date formatter
│   ├── resolve-submit-error.ts # Shared 422 field-error message resolver
│   └── index.ts
└── index.css                # @publix/ui theme import + @source
```

## COMMANDS

| Purpose | Command | Where |
|---------|---------|-------|
| Dev | `pnpm dev` | app dir |
| Type check | `pnpm typecheck` | app dir |
| Test | `pnpm test` | app dir |

## BOOTSTRAP CONTRACT

- `/admin` requires an authenticated company user, so this console (`/system` API, `ADMIN_ALLOWED_IPS`) is the **only** bootstrap entry point.
- Flow: create company (`POST /system/companies`) → create its default account (`POST /system/companies/:companyUid/users`, `companyRole: ADMIN`) → sign in at the DTP layout app (`/auth/login`) → edit.
- `/system/*` is outside company scope and uses **no JWT** — requests rely on the server's IP whitelist.
- Company endpoints return `CompanyLimitResponse.storageBytes` as a **bigint**; use `bigintFetch` (and `bigintJson.stringify` for request bodies with bigint). Never cast bigint to `Number`.
