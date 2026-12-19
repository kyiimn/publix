# api — AGENTS.md

**Package Manager:** pnpm
**Package role:** DTP REST API server (Express 5 Flat Module + Prisma + WS/MCP/OAuth)
**Rules:** root [`RULES.md`](../../../RULES.md) and [`AGENTS.md`](../../../AGENTS.md)

## STRUCTURE

```
src/
├── app.ts                    # Express app assembly (middleware order is load-bearing)
├── lib/                      # Shared guards, ownership assertions, DB error mapping, edition guard, storage
├── middlewares/              # bigint-json (replaces express.json), IP whitelist
├── modules/
│   ├── auth/                 # JWT cookie auth + refresh rotation
│   ├── log/                  # Audit log service + requestId middleware
│   ├── system/               # IP-whitelisted bootstrap (companies/users/depts) — no JWT
│   ├── admin/                # Tenant admin (company, depts, users, role assignments, resources)
│   ├── resource/             # GET /resources (editor bootstrap)
│   ├── title/ edition/ document/ asset/ article/ output-job/  # Content modules
│   ├── oauth/ mcp/ agent/    # OAuth 2.1, MCP gateway, agent rate limit
└── test/setup.ts             # Prisma connect/disconnect for vitest
```

## COMMANDS

| Purpose | Command | Where |
|---------|---------|-------|
| Dev | `pnpm dev` | app dir |
| Type check | `pnpm typecheck` | app dir |
| Test | `pnpm test` | app dir |
| Prisma generate | `pnpm db:generate` | app dir |

## ERROR CODES

- Use `ErrorCode.XXX` from `@publix/core` — never raw code strings.
- Throw `HttpError(status, message, ErrorCode.XXX)` from services.
- Response envelope: success `{ ok: true, data }`, error `{ ok: false, message, code }`, 422 Zod `errors`.

## COMPANY ISOLATION

- Every service method takes `companyUid` as its first argument.
- Single-entity reads check ownership after fetch and return 404 on mismatch.
- Cross-entity references are pre-validated with `assert*Ownership` (404 missing, 403 `SCOPE_MISMATCH`).
- Never trust a uid from request params/body without scoping it to the caller's company.

## BIGINT JSON

`bigintJsonMiddleware()` replaces `express.json()`. Never use native `JSON.stringify` on payloads with `bigint`.
