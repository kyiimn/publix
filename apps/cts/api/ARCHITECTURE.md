# api — ARCHITECTURE.md

Flat module architecture reference for this project.
Read this file before creating or modifying any module.

---

## Layer diagram

```
┌─────────────────────────────────────────────────────────────┐
│                    HTTP Layer                                │
│  Routes → Controllers (arrow functions for `this` binding)  │
├─────────────────────────────────────────────────────────────┤
│                    Service Layer                             │
│  Services — Business logic, orchestration, DB access        │
├─────────────────────────────────────────────────────────────┤
│                    Types Layer                               │
│  Zod schemas, inferred types, entity types                   │
└─────────────────────────────────────────────────────────────┘
```

Dependency direction: `Route → Controller → Service → (Prisma + Types)`

- **Types**: Zod schemas, inferred input types, entity types. No business logic.
- **Service**: Business rules, validation, and DB access via Prisma singleton.
- **Controller**: HTTP adapters — parse request, delegate to service, format response.
- **Route**: Express router, DI assembly, middleware wiring.

---

## Directory structure

```
src/
├── app.ts                 # Express app entry point — router mounting, global error handler
├── lib/
│   ├── index.ts            # Barrel: local helpers only (HttpError, guards, scope-assertions)
│   ├── db-error.ts         # Prisma error → HttpError conversion (P2002→422, P2025→404)
│   ├── http-error.ts       # HttpError class (status + message + optional code)
│   ├── request-guards.ts   # requireUser / requireScopeCompany / requireScopeMedia
│   ├── scope-assertions.ts # assert*Ownership helpers — companyUid isolation for FK uids
│   └── storage.ts          # LocalStorageProvider singleton (STORAGE_BASE_DIR)
├── middlewares/
│   ├── decimal-json.middleware.ts  # Global: Prisma Decimal → number in JSON responses
│   └── ip-filter.middleware.ts      # allowIP — CIDR whitelist middleware
├── modules/{module}/
│   ├── {module}.types.ts          # Zod schemas + entity/inferred types (optional)
│   ├── {module}.service.ts        # Business logic + Prisma access
│   ├── {module}.controller.ts     # HTTP handlers (arrow functions)
│   ├── {module}.route.ts          # Express router + DI assembly
│   ├── {module}.middleware.ts     # Module-specific middleware (optional)
│   └── express.d.ts               # Express type augmentations (optional)
├── test/
│   ├── setup.ts
│   └── app.ts
└── types/
    └── lunar-javascript.d.ts     # Ambient type declarations for untyped deps
```

> **Prisma client and schema live in `packages/cts/db`** — import via `import { prisma } from "@publix/cts-db"`. There is no `src/generated/` directory in this app; generated client types come from the `@publix/cts-db` workspace package. Zod DTOs and request/response types live in `@publix/cts-dto`.
> Global middleware chain in `app.ts`: `cors` → `express.json` → `express.urlencoded` → `cookieParser` → `decimalJsonMiddleware` → `requestIdMiddleware` (sets `req.requestId` + `X-Request-Id` header) → routers.

---

## Module map

Top-level routers mounted in `app.ts`. Each module owns its route, controller, service, and optional middleware.

| Mount path      | Router file                         | Auth middleware                                                  | Scope middleware                          | Sub-modules                                                                                       |
|-----------------|-------------------------------------|------------------------------------------------------------------|-------------------------------------------|---------------------------------------------------------------------------------------------------|
| `/auth`         | `auth/auth.route.ts`                | `authenticate` on `/me`, `/change-password`                        | —                                         | —                                                                                                 |
| `/system`       | `system/system.route.ts`            | — (IP filter at mount)                                           | `validateSystemCompanyScope`, `validateSystemMediaScope` | `company`, `printer-driver` (system-wide), `company/:companyUid/dept`, `company/:companyUid/user`, `company/:companyUid/media` |
| `/admin`        | `admin/admin.route.ts`             | `authenticate`, `requireAdmin`                                   | `requireCompanyScope` (per sub-router)   | `dept`, `user`, `media`, `ad-info`, `ad-region`, `region`, `page`, `edition`, `section`, `page-struct`, `holiday`, `font-info`, `color-info`, `output`, `printer-info`, `oauth` |
| `/planner`      | `planner/planner.route.ts`         | `authenticate`, `requirePlanner`                                 | `requireCompanyScope` (per sub-router)   | `color-info`, `holiday`, `page`, `page-header`, `page-template`, `week-plan`, `daily-plan`        |
| `/editor`       | `editor/editor.route.ts`          | `authenticate`, `requireEditor`, `requireCompanyScope`           | (applied at router level)                 | `page-layout`, `page-pattern`, `ai`                                                                                |
| `/ad-editor`    | `ad-editor/ad-editor.route.ts`     | `authenticate`, `requireAdEditor`, `requireCompanyScope`         | (applied at router level)                 | `ad-layout`                                                                                       |
| `/print-control`| `print-control/print-control.route.ts` | `authenticate`, `requireCompanyScope` (`requirePrintControl` on `/sender` only) | (applied at router level)           | `sender`, `monitor`                                                              |
| `/code`         | `code/code.route.ts`              | `authenticate`, `requireCompanyScope`                            | (applied at router level)                 | `dept`, `user`, `media`, `ad-info`, `ad-region`, `region`, `page`, `edition`, `section`, `page-struct`, `holiday`, `font-info`, `color-info`, `page-header`, `page-template`, `printer-driver`, `printer-info` (GET only) |
| `/desk`         | `desk/desk.route.ts`             | `authenticate`, `requireCompanyScope`                            | (applied at router level)                 | `article`, `image`, `ad`                                                                           |
| `/storage`      | `storage/storage.route.ts`       | `authenticate` (cookie-based JWT, auto-rotates via `refresh_token` cookie) | —                                         | (inline controller — `GET /:type/:uid`)                                                            |
| `/authorize`, `/token`, `/register`, `/revoke`, `/.well-known/*` | `@publix/layout-session` oauth core wired in `oauth/oauth.wiring.ts` | — (OAuth 2.1 protocol surface; consent uses a read-only session probe) | grant company scope on issuance | Authorization server: consent page, DCR, token exchange/rotation, revocation |
| `/agent/grants` | `oauth/grant.route.ts` | `authenticate` (cookie) | — | self-service connection list/revoke (own grants only) |
| `/mcp/layout` | `mcp/page-layout/mcp.route.ts` (core `buildMcpServer` from `@publix/layout-session`, CTS tool composition in `cts-mcp.config.ts`) | `preAuthRateLimit` + `ctsOAuthCore.bearerAuth` (OAuth 2.1 Bearer, audience-checked) + `agentRateLimit` | company resolved from `AgentGrant` | `layout.*` tools + `layout://session/*` resources + compatibility `layout://docs/*` mirrors (sourced from `skills/publix-cts/references/`), bound to `LayoutSessionHub` |
| `/ping`         | (inline in `app.ts`)             | —                                                                | —                                         | Health check                                                                                       |

> **Layout session WebSocket**: `attachLayoutSessionGateway(server, ctsLayoutSessionPorts)` in `app.ts` upgrades `/ws/layout` on the same HTTP server, authenticating with the `access_token` cookie. The gateway/hub now live in the shared `@publix/layout-session` package; CTS injects its auth/ownership/MCP-limit/audit adapters from `modules/editor/page-layout/layout-session-ports.ts`. Agents never connect here — they go through `/mcp/layout` (D-9).

> **Audit logging (`modules/log`)**: every mutating controller writes to the `log` table via the `logService` singleton after a successful service call — actor from `extractActor(user, req)` (or `extractSystemActor(companyUid, req)` in `/system`), entry fields from `LogEntryInput` (action, module, entityType, entityUid, before/after, metadata). Best-effort: log failures are swallowed and never fail the request. `requestIdMiddleware` supplies `requestId` for correlation.

### `/system` module — system admin area (intentional design)

The `/system` module is a **system administration area** that transcends the normal company-scoped data model. It is **intentionally** not protected by `authenticate` or any role middleware (`requireAdmin`, etc.).

**Design rationale:**

- `/system` is operated by infrastructure/system administrators, not application users.
- Access control is handled **solely at the network layer** via `allowIP(ADMIN_ALLOWED_IPS)` — IP allowlist enforcement at the `app.ts` mount point. This is the only gate.
- No JWT, no `req.user`, no `requireCompanyScope`. The module resolves scope from URL params (`:companyUid`, `:mediaUid`) via `validateSystemCompanyScope` / `validateSystemMediaScope`, not from the caller's identity.
- `ADMIN_ALLOWED_IPS` defaults to `127.0.0.1,::1` (localhost only). In production it should be set to the system administrator's IP/CIDR range (e.g. internal ops network). The `trust proxy` setting must be configured for correct `req.ip` resolution behind a reverse proxy.
- The `cts/system` frontend (`apps/cts/system`) is the dedicated admin console for this module — it is a separate application from the user-facing `cts/layout` and connects to `/system` endpoints only.
- Mutating system endpoints still write audit logs via `extractSystemActor(companyUid, req)` — an IP-based actor context with `clientSource: "system"` and no user identity.

**System-wide resources (no company scope at all):** printer drivers are shared across companies, so `/system/printer-driver` is mounted directly on the system router without any scope middleware. Its PK is the OS driver name string (`driver`, VarChar(128)) — not a UUID. `POST /system/printer-driver/sync` shells out to CUPS (`lpinfo -m`) inside a transaction and skips deletion of drivers still referenced by `PrinterInfo` (reported as `blocked`).

**Do NOT add `authenticate` or role middleware to `/system`.** This is not a missing security layer — it is the intended design. The IP allowlist is the security boundary. If stricter access control is needed, tighten `ADMIN_ALLOWED_IPS` or front the endpoint with a network-level VPN/bastion, not application-layer auth.

**companyUid scope resolution (URL-based, not JWT-based):**

Because `/system` has no authenticated user, companyUid comes from the URL, not from `req.user`:

| Middleware                    | Sets                          | Source            | Throws                  |
|-------------------------------|-------------------------------|-------------------|-------------------------|
| `validateSystemCompanyScope`  | `req.scopeCompany`            | `:companyUid` param | 404 if company not found |
| `validateSystemMediaScope`    | `req.scopeMedia` (+ `company`) | `:mediaUid` param  | 404 if media not found or not in scoped company |

Use `requireScopeCompany(req)` / `requireScopeMedia(req)` from `@/lib/request-guards` inside system controllers to extract these with a 500 fallback if middleware ordering is wrong.

---

## Role-based access control

`UserRole` fields drive the role middleware. Each role middleware accepts `isAdmin === true` as a bypass.

| Middleware          | File                              | Required field            | Bypass           | Used by                          |
|---------------------|-----------------------------------|---------------------------|------------------|----------------------------------|
| `requireAdmin`      | `admin/admin.middleware.ts`       | `isAdmin === true`        | —                | `/admin`                         |
| `requirePlanner`    | `planner/planner.middleware.ts`   | `isPlanner === true`      | `isAdmin`        | `/planner`                       |
| `requireEditor`     | `editor/editor.middleware.ts`     | `isEditor === true`       | `isAdmin`, `isPlanner` | `/editor`                        |
| `requireAdEditor`   | `ad-editor/ad-editor.middleware.ts` | `isAd === true`         | `isAdmin`        | `/ad-editor`                     |
| `requirePrintControl` | `print-control/print-control.middleware.ts` | `isPrintControl === true` | `isAdmin`  | `/print-control/sender`          |
| `requireCompanyScope` | `admin/admin.middleware.ts`     | `req.user.companyUid` present | —           | `/admin` (per sub-router), `/planner` (per sub-router), `/editor`, `/ad-editor`, `/print-control`, `/code`, `/desk` |

`requireCompanyScope` is defined in `admin/admin.middleware.ts`. Import it from there directly — it is not re-exported from other module middlewares (`RULES.md#barrels`).

### Scope resolution middlewares (system module only)

The `/system` module resolves scope from URL params (not JWT) because system admins operate across companies:

| Middleware                  | Sets                          | Source            | Throws                  |
|-----------------------------|-------------------------------|-------------------|-------------------------|
| `validateSystemCompanyScope` | `req.scopeCompany`            | `:companyUid` param | 404 if company not found |
| `validateSystemMediaScope`   | `req.scopeMedia` (+ `company`) | `:mediaUid` param  | 404 if media not found or not in scoped company |

Use `requireScopeCompany(req)` / `requireScopeMedia(req)` from `@/lib/request-guards` inside controllers to extract these with a 500 fallback if middleware ordering is wrong.

---

## Shared library (`@/lib`)

| Export                  | File              | Purpose                                                       |
|-------------------------|-------------------|---------------------------------------------------------------|
| `prisma`, `isPrismaError` | `index.ts` → re-export from `@publix/cts-db` | Prisma client singleton (defined in `packages/cts/db`)           |
| `HttpError`             | `http-error.ts`   | Error class with `status`, `message`, optional `code`         |
| `handleControllerError` | `db-error.ts`     | Returns `{ status, response }` for manual error formatting   |
| `throwPrismaAsHttpError`| `db-error.ts`     | P2002→422 (supports field-label mapping), P2025→404, else 400  |
| `requireUser`           | `request-guards.ts` | Throws 401 if `req.user` missing                             |
| `requireScopeCompany`   | `request-guards.ts` | Throws 500 if `req.scopeCompany` missing                     |
| `requireScopeMedia`     | `request-guards.ts` | Throws 500 if `req.scopeMedia` missing                       |
| `storage`               | `storage.ts`      | `LocalStorageProvider` singleton (`STORAGE_BASE_DIR`)         |
| `assertMediaOwnership`  | `scope-assertions.ts` | Verifies `mediaUid` belongs to `companyUid` — throws 403/404 |
| `assertEditionOwnership`| `scope-assertions.ts` | Verifies `editionUid` belongs to `companyUid` (via media) — throws 403/404 |
| `assertAdRegionOwnership`| `scope-assertions.ts` | Verifies `adRegionUid` belongs to `companyUid` (via media) — throws 403/404 |
| `assertDeptOwnership`   | `scope-assertions.ts` | Verifies `deptUid` belongs to `companyUid` — throws 403/404 |
| `assertAdInfoOwnership` | `scope-assertions.ts` | Verifies `adInfoUid` belongs to `companyUid` (via media) — throws 403/404 |
| `assertPageHeaderOwnership` | `scope-assertions.ts` | Verifies `pageHeaderUid` belongs to `companyUid` (via media) — throws 403/404 |
| `assertPageTemplateOwnership` | `scope-assertions.ts` | Verifies `pageTemplateUid` belongs to `companyUid` (via media) — throws 403/404 |
| `assertPageStructOwnership` | `scope-assertions.ts` | Verifies `pageStructUid` belongs to `companyUid` (via media) — throws 403/404 |

---

## Company isolation (`companyUid` scoping)

**Every non-system module must enforce `companyUid` isolation at the service layer — not just at the middleware layer.**

`requireCompanyScope` middleware only checks that `req.user.companyUid` exists (a string). It does **not** prevent a user from passing another company's `mediaUid`, `editionUid`, or other entity uid in the request body. The service layer must independently verify that every entity touched by a request belongs to the caller's `companyUid`.

### Design rules

1. **Every Prisma `where` clause must include `companyUid`** — directly (`companyUid`) or indirectly (`media: { companyUid }`, `plan.publish.media.companyUid`, etc.).
2. **`getByUid` must post-check ownership** — `findUnique({ where: { uid } })` alone is not enough. Always fetch the `companyUid`-bearing relation and compare: `if (entity.media.companyUid !== companyUid) throw 404`.
3. **`create` must verify every foreign-key uid in the DTO** — `dto.mediaUid`, `dto.editionUid`, `dto.deptUid`, etc. must be verified as belonging to the caller's company **before** the Prisma `create` call. Use the `assert*Ownership` helpers from `@/lib/scope-assertions`.
4. **`update` must verify ownership of the target AND any new foreign-key references** — `getByUid(companyUid, uid)` for the target, plus `assert*Ownership` for any new `mediaUid`/`editionUid`/`adRegionUid`/etc. introduced via the update DTO.
5. **`delete` must verify ownership before deleting** — `getByUid(companyUid, uid)` or a `findUnique` + `companyUid` post-check.
6. **`getAll` must filter by `companyUid` in the `where` clause** — never rely on client-supplied `mediaUid` alone. If the query joins through `publish`/`media`, include `media: { companyUid }` in the `where`.

### Scope-assertion helpers (`@/lib/scope-assertions`)

Shared helpers that verify a child entity belongs to `companyUid` before a write or cross-resource reference. Each performs a single `findUnique` with `select` on the `companyUid`-bearing relation and throws `HttpError(403, ..., ErrorCode.*_SCOPE_MISMATCH)` on mismatch.

```typescript
import { assertMediaOwnership, assertEditionOwnership, assertAdRegionOwnership } from "@/lib/scope-assertions";

create = async (companyUid: string, dto: CreateXxxRequest) => {
  await assertMediaOwnership(companyUid, dto.mediaUid);
  await assertEditionOwnership(companyUid, dto.editionUid);
  // ... prisma.xxx.create({ data: dto })
};
```

| Helper                          | Verifies                               | Relation path                    | Error code                  |
|---------------------------------|----------------------------------------|----------------------------------|-----------------------------|
| `assertMediaOwnership`            | `mediaUid` → `companyUid`              | direct (`MediaInfo.companyUid`)  | `MEDIA_SCOPE_MISMATCH`      |
| `assertEditionOwnership`          | `editionUid` → `media.companyUid`       | `EditionInfo.media.companyUid`   | `EDITION_SCOPE_MISMATCH`    |
| `assertAdRegionOwnership`         | `adRegionUid` → `media.companyUid`     | `AdRegionInfo.media.companyUid`  | `AD_REGION_SCOPE_MISMATCH`  |
| `assertDeptOwnership`             | `deptUid` → `companyUid`               | direct (`DeptInfo.companyUid`)   | `DEPT_SCOPE_MISMATCH`       |
| `assertAdInfoOwnership`            | `adInfoUid` → `media.companyUid`       | `AdInfo.media.companyUid`        | `MEDIA_SCOPE_MISMATCH`      |
| `assertPageHeaderOwnership`        | `pageHeaderUid` → `media.companyUid`   | `PageHeader.media.companyUid`    | `MEDIA_SCOPE_MISMATCH`      |
| `assertPageTemplateOwnership`      | `pageTemplateUid` → `media.companyUid` | `PageTemplate.media.companyUid`  | `MEDIA_SCOPE_MISMATCH`      |
| `assertPageStructOwnership`        | `pageStructUid` → `media.companyUid`   | `PageStructInfo.media.companyUid`| `MEDIA_SCOPE_MISMATCH`      |

### Exception: `/system` module

The `/system` module is the **only** exception. It operates outside the company scope — companyUid comes from URL params, not JWT. See ["/system module — system admin area"](#system-module--system-admin-area-intentional-design) above.

---

## Dependency injection

Constructor injection, assembled in the route file:

```typescript
import { AuthService } from "./auth.service";
import { AuthController } from "./auth.controller";

const service    = new AuthService();
const controller = new AuthController(service);
```

For services that need Prisma, import the singleton directly:

```typescript
import { prisma } from "@/lib";        // or: import { prisma } from "@publix/cts-db";
```

Cross-module service reuse is allowed for read-only code endpoints — `code/code.route.ts` instantiates services from `admin/*`, `planner/*`, and `system/*` (e.g. `PrinterDriverService`, `PrinterInfoService`) and wraps them in read-only `Code*Controller` adapters with a server-side `isUse: true` filter.

---

## File rules

**`{module}.types.ts`**

- Module-private Zod schemas (`create{Module}Schema`, `update{Module}Schema`) and entity types only
- Entity types (`type {Module}Entity = Omit<PrismaType, "password">`) — Prisma types from `@publix/cts-db`
- Infer input types with `z.infer<typeof schema>`
- No business logic
- **Shared DTO schemas live in `@publix/cts-dto`** — that is the single source of truth for cross-module schemas (`createXxxSchema`, `xxxListQuerySchema`, `uidParamSchema`, `companyScopeParamSchema`, ...). Add new schemas there; import from it when a schema is reused across modules.

**`{module}.service.ts`**

- Uses the `prisma` singleton re-exported from `@publix/cts-db` (via `@/lib`) directly — no repository layer
- Business rules (duplicate checks, existence checks, transactions) live here
- No HTTP code (`req`, `res`, `next`) — ever
- Export a class with arrow-function methods or plain async functions
- **Private member fields must use `_` prefix** (`private readonly _repo`, `private _cache`)
- Throw `HttpError` for expected error states; let Prisma errors propagate or convert with `throwPrismaAsHttpError`
- **Every method must accept `companyUid` as the first parameter** (except `/system` module services, system-wide resources like `PrinterDriver`, and methods that don't touch company-scoped data)
- **Every Prisma `where` clause must include `companyUid`** — directly or via relation (`media: { companyUid }`). See [Company isolation](#company-isolation-companyuid-scoping) for the full rules.
- **`create` must call `assert*Ownership` for every foreign-key uid in the DTO** before the Prisma create call. Use `@/lib/scope-assertions` helpers.

**`{module}.controller.ts`**

- All handlers must be **arrow functions** (`getAll = async (...) => {}`)
- Parse input with Zod: `schema.parse(req.body)`, `schema.parse(req.params)` — schemas come from `@publix/cts-dto`
- No business logic — delegate entirely to service
- Always forward errors with `next(error)` (or use `handleControllerError` for manual formatting)
- **Private member fields must use `_` prefix** (`private readonly _service`)
- **Extract `companyUid` from `requireUser(req)` and pass it as the first argument to every service call** — never omit it, never pass `undefined`. The service layer relies on it for company isolation.
- **Mutating handlers write an audit log** after a successful service call: `extractActor(user, req)` (or `extractSystemActor` in `/system`) → `logService.log(actor, { action, module, entityType, entityUid, before/after })`. Read-only handlers are not logged. Logging is best-effort — never blocks the response.

**`{module}.route.ts`**

- Import and instantiate service + controller
- Chain middleware at registration: `router.patch("/:id", authenticate, controller.update)`
- Pass handlers without calling: `controller.getAll` (arrow fn, no `.bind()` needed)
- Sub-routers use `Router({ mergeParams: true })` when they need to read parent params (e.g. `:companyUid`)

**`{module}.middleware.ts`** (optional)

- Module-specific Express middleware (e.g. role checks, scope validation)
- Can depend on the module's service or `@/lib` helpers
- Import shared middleware (e.g. `requireCompanyScope`) from its defining module — do **not** re-export it (`RULES.md#barrels`)

---

## HTTP conventions

- Status codes: 200, 201, 204, 400, 401, 403, 404, 409, 422, 500, 501
- Success: `{ ok: true, data: ... }`
- Error: `{ ok: false, message: string, code?: string }`
- Validation error (ZodError, 422): `{ ok: false, message: "Validation error", code: "VALIDATION_ERROR", errors: { ... } }`
- 404 fallback: `{ ok: false, message: "Not found", code: "ROUTE_NOT_FOUND" }`
- Delete endpoints return `204 No Content` with empty body
- Prisma `Decimal` values are serialized as JSON `number` (global `decimalJsonMiddleware`)
- Every response carries an `X-Request-Id` header

The global error handler in `app.ts`:
1. `ZodError` → 422 with `errors` field + `code: VALIDATION_ERROR`
2. `HttpError` → `error.status` (default 500), includes `code` if present
3. Everything else → 500 with `message`

Error codes are centrally managed in `packages/core/src/lib/error-codes.ts` (`ErrorCode` const + `ERROR_MESSAGES_KR`). Use `ErrorCode.XXX` constants — never raw string literals.

---

## Code templates

### `{module}.types.ts`

> Shared DTO schemas live in `packages/cts/dto` (`@publix/cts-dto`) — module-level `types.ts` files are only for module-private types. Prisma entity types come from `@publix/cts-db`.

```typescript
import { z } from "zod";
import type { UserInfo } from "@publix/cts-db";

// ── Entities ────────────────────────────────────────────────────────
export type AuthUserEntity = Omit<UserInfo, "password">;

// ── Module-private validation (shared schemas → @publix/cts-dto) ────
export const loginSchema = z.object({
  loginId: z.string().min(1),
  password: z.string().min(1),
});

// ── Inferred types ─────────────────────────────────────────────────
export type LoginInput = z.infer<typeof loginSchema>;
```

### `{module}.service.ts`

```typescript
import { prisma } from "@/lib";
import { HttpError } from "@/lib/http-error";
import { throwPrismaAsHttpError } from "@/lib/db-error";
import type { CreateModuleInput } from "./module.types";

export class ModuleService {
  async getById(id: string) {
    const item = await prisma.module.findUnique({ where: { id } });
    if (!item) throw new HttpError(404, "Module not found", "NOT_FOUND");
    return item;
  }

  async getAll() {
    return prisma.module.findMany();
  }

  async create(dto: CreateModuleInput) {
    try {
      return await prisma.module.create({ data: dto });
    } catch (error) {
      throwPrismaAsHttpError(error);
    }
  }
}
```

### `{module}.controller.ts`

```typescript
import { Request, Response, NextFunction } from "express";
import { ModuleService } from "./module.service";
import { createModuleSchema, moduleIdParamSchema } from "@publix/cts-dto";
import { requireUser } from "@/lib/request-guards";
import { logService } from "@/modules/log/log.service";
import { extractActor } from "@/modules/log/log-context";
import { LogAction, LogModule } from "@publix/cts-db";

export class ModuleController {
  constructor(private readonly _service: ModuleService) {}

  getAll = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { companyUid } = requireUser(req);
      res.status(200).json({ ok: true, data: await this._service.getAll(companyUid) });
    } catch (error) { next(error); }
  };

  create = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const user = requireUser(req);
      const dto = createModuleSchema.parse(req.body);
      const entity = await this._service.create(user.companyUid, dto);

      // Audit log (best-effort, mutating handlers only)
      const actor = extractActor(user, req);
      actor.requestId = req.requestId;
      await logService.log(actor, {
        action: LogAction.CREATE,
        module: LogModule.ADMIN,
        entityType: "Module",
        entityUid: entity.uid,
        after: { name: dto.name },
      });

      res.status(201).json({ ok: true, data: entity });
    } catch (error) { next(error); }
  };
}
```

### `{module}.route.ts`

```typescript
import { Router } from "express";
import { authenticate } from "@/modules/auth/auth.route";
import { requireCompanyScope } from "@/modules/admin/admin.middleware";
import { ModuleService } from "./module.service";
import { ModuleController } from "./module.controller";

const service    = new ModuleService();
const controller = new ModuleController(service);

const router = Router();
router.use(authenticate);
router.use(requireCompanyScope);

router.get("/",      controller.getAll);
router.get("/:id",   controller.getById);
router.post("/",     controller.create);

export default router;
```

### `{module}.middleware.ts` (role check pattern)

```typescript
import { Request, Response, NextFunction } from "express";
import { HttpError } from "@/lib/http-error";
import { AUTH_CODES } from "@/modules/auth/auth-codes";

export const requireModule = (req: Request, _res: Response, next: NextFunction): void => {
  if (!req.user?.isModule && !req.user?.isAdmin) {
    throw new HttpError(403, "Module access required", AUTH_CODES.ADMIN_REQUIRED);
  }
  next();
};

// Re-export shared middleware for colocation
export { requireCompanyScope } from "@/modules/admin/admin.middleware";
```

---

## New module checklist

- [ ] `{module}.types.ts` — Module-private Zod schemas / types only; shared schemas go in `@publix/cts-dto`
- [ ] `{module}.service.ts` — Business logic, uses `prisma` from `@/lib` directly
- [ ] `{module}.controller.ts` — Arrow function handlers, Zod validation, delegate to service
- [ ] `{module}.route.ts` — DI assembly, middleware wiring, mount in `app.ts`
- [ ] `{module}.middleware.ts` — Module-specific middleware (if needed)
- [ ] Controller contains no business logic
- [ ] Service contains no HTTP code
- [ ] Shared Zod schemas defined in / reused from `@publix/cts-dto` (single source of truth for DTOs)
- [ ] `ENDPOINT.md` updated with new endpoints
- [ ] **Company isolation**: every service method accepts `companyUid` and every Prisma `where` includes it (directly or via relation)
- [ ] **`create` method**: calls `assert*Ownership` from `@/lib/scope-assertions` for every foreign-key uid in the DTO (`mediaUid`, `editionUid`, `deptUid`, `adRegionUid`, etc.)
- [ ] **`getByUid` method**: post-checks `entity.media.companyUid !== companyUid` (or equivalent relation path) and throws 404 on mismatch
- [ ] **`getAll` method**: `where` clause includes `media: { companyUid }` (or `companyUid` directly) — never relies on client-supplied `mediaUid` alone
- [ ] **Controller**: extracts `companyUid` from `requireUser(req)` and passes it as first argument to every service call
- [ ] **Audit log**: mutating handlers call `logService.log(actor, entry)` after success; read-only handlers don't log
- [ ] **Error codes**: use `ErrorCode.XXX` from `@publix/core` in `HttpError` — no raw string literals