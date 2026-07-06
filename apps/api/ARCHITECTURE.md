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
prisma/
├── schema.prisma          # Prisma schema — outside src/
└── migrations/

src/
├── app.ts                 # Express app entry point
├── generated/             # Prisma output — do not edit manually
├── lib/
│   ├── index.ts            # Re-exports
│   ├── db.ts               # Prisma client singleton
│   └── db-error.ts         # Prisma error helpers
├── middlewares/
│   └── ip-filter.middleware.ts   # Shared middlewares
├── modules/{module}/
│   ├── {module}.types.ts          # Zod schemas + entity/inferred types
│   ├── {module}.service.ts        # Business logic + Prisma access
│   ├── {module}.controller.ts     # HTTP handlers (arrow functions)
│   ├── {module}.route.ts          # Express router + DI assembly
│   ├── {module}.middleware.ts     # Module-specific middleware (optional)
│   └── express.d.ts               # Express type augmentations (optional)
├── test/
│   ├── setup.ts
│   └── app.ts
```

> `prisma/` lives at project root (outside `src/`).
> `src/generated/` is the Prisma client output path — never edit manually, regenerate with `pnpm db:generate`.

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
import { prisma } from "@/lib/db";
```

---

## File rules

**`{module}.types.ts`**

- Zod schemas (`create{Module}Schema`, `update{Module}Schema`)
- Entity types (`type {Module}Entity = Omit<PrismaType, "password">`)
- Infer input types with `z.infer<typeof schema>`
- No business logic

**`{module}.service.ts`**

- Uses `prisma` singleton from `@/lib/db` directly — no repository layer
- Business rules (duplicate checks, existence checks, transactions) live here
- No HTTP code (`req`, `res`, `next`) — ever
- Export a class with arrow-function methods or plain async functions
- **Private member fields must use `_` prefix** (`private readonly _repo`, `private _cache`)

**`{module}.controller.ts`**

- All handlers must be **arrow functions** (`getAll = async (...) => {}`)
- Parse input with Zod: `schema.parse(req.body)`, `schema.parse(req.params)`
- No business logic — delegate entirely to service
- Always forward errors with `next(error)`
- **Private member fields must use `_` prefix** (`private readonly _service`)

**`{module}.route.ts`**

- Import and instantiate service + controller
- Chain middleware at registration: `router.patch("/:id", authenticate, controller.update)`
- Pass handlers without calling: `controller.getAll` (arrow fn, no `.bind()` needed)

**`{module}.middleware.ts`** (optional)

- Module-specific Express middleware (e.g. authentication)
- Can depend on the module's service

---

## HTTP conventions

- Status codes: 200, 201, 204, 400, 401, 403, 404, 422, 500
- Success: `{ ok: true, data: ... }`
- Error: `{ ok: false, message: string, code?: string }`

---

## Code templates

### `{module}.types.ts`

```typescript
import { z } from "zod";
import { UserInfo } from "@/generated/client";

// ── Entities ────────────────────────────────────────────────────────
export type AuthUserEntity = Omit<UserInfo, "password">;

// ── Validation schemas ──────────────────────────────────────────────
export const loginSchema = z.object({
  loginId: z.string().min(1),
  password: z.string().min(1),
});

// ── Inferred types ─────────────────────────────────────────────────
export type LoginInput = z.infer<typeof loginSchema>;
```

### `{module}.service.ts`

```typescript
import { prisma } from "@/lib/db";
import type { CreateModuleInput } from "./module.types";

export class ModuleService {
  async getById(id: string) {
    const item = await prisma.module.findUnique({ where: { id } });
    if (!item) throw new Error("Module not found");
    return item;
  }

  async getAll() {
    return prisma.module.findMany();
  }

  async create(dto: CreateModuleInput) {
    return prisma.module.create({ data: dto });
  }
}
```

### `{module}.controller.ts`

```typescript
import { Request, Response, NextFunction } from "express";
import { ModuleService } from "./module.service";
import { createModuleSchema, moduleIdParamSchema } from "./module.types";

export class ModuleController {
  constructor(private readonly _service: ModuleService) {}

  getAll = async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try { res.status(200).json({ ok: true, data: await this._service.getAll() }); }
    catch (error) { next(error); }
  };

  getById = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { id } = moduleIdParamSchema.parse(req.params);
      res.status(200).json({ ok: true, data: await this._service.getById(id) });
    } catch (error) { next(error); }
  };

  create = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const dto = createModuleSchema.parse(req.body);
      res.status(201).json({ ok: true, data: await this._service.create(dto) });
    } catch (error) { next(error); }
  };
}
```

### `{module}.route.ts`

```typescript
import { Router } from "express";
import { ModuleService } from "./module.service";
import { ModuleController } from "./module.controller";

const service    = new ModuleService();
const controller = new ModuleController(service);

const router = Router();
router.get("/",      controller.getAll);
router.get("/:id",   controller.getById);
router.post("/",     controller.create);

export default router;
```

---

## New module checklist

- [ ] `{module}.types.ts` — Zod schemas, inferred types, entity types
- [ ] `{module}.service.ts` — Business logic, uses `prisma` singleton directly
- [ ] `{module}.controller.ts` — Arrow function handlers, Zod validation, delegate to service
- [ ] `{module}.route.ts` — DI assembly, middleware wiring
- [ ] `{module}.middleware.ts` — Module-specific middleware (if needed)
- [ ] Controller contains no business logic
- [ ] Service contains no HTTP code