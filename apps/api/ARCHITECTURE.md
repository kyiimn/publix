# api — ARCHITECTURE.md

DDD 4-layer architecture reference for this project.
Read this file before creating or modifying any module.

---

## Layer diagram

```
┌─────────────────────────────────────────────────────────────┐
│                    HTTP Layer (infrastructure/http)          │
│  Routes → Controllers (arrow functions for `this` binding)  │
├─────────────────────────────────────────────────────────────┤
│                  Application Layer                           │
│  Services — Business logic, orchestration                    │
├─────────────────────────────────────────────────────────────┤
│                       Domain Layer                           │
│  Interfaces (Repository), Validation Schemas (Zod)          │
│  DTOs, Entities                                             │
├─────────────────────────────────────────────────────────────┤
│              Persistence Layer (infrastructure/persistence)  │
│  Repository implementations (Prisma)                        │
└─────────────────────────────────────────────────────────────┘
```

Dependency direction: `HTTP → Application → Domain ← Persistence`

- **Domain**: depends on nothing. Defines interfaces, DTOs, entities, schemas.
- **Persistence**: implements Domain interfaces using Prisma.
- **Application**: depends only on Domain interfaces — never on concrete classes.
- **HTTP**: depends only on Application services.

---

## Directory structure

```
prisma/
├── schema.prisma          # Prisma schema — outside src/
└── migrations/

src/
├── app.ts
├── lib/
│   ├── index.ts
│   ├── db.ts              # Prisma client singleton
│   └── db-error.ts
├── modules/{module}/
│   ├── domain/
│   │   ├── {module}.repository.interface.ts
│   │   └── {module}.validation.ts
│   ├── application/
│   │   └── {module}.service.ts
│   └── infrastructure/
│       ├── http/
│       │   ├── {module}.controller.ts
│       │   └── {module}.route.ts
│       └── persistence/
│           └── {module}.repository.ts
├── common/infrastructure/http/
│   └── ip-filter.middleware.ts   # [optional]
├── test/
│   ├── setup.ts
│   └── app.ts
└── generated/             # Prisma output — do not edit manually
```

> `prisma/` lives at project root (outside `src/`).
> `src/generated/` is the Prisma client output path — never edit manually, regenerate with `pnpm db:generate`.

---

## Dependency injection

Constructor injection, assembled in the route file:

```typescript
import { prisma } from '@/lib/db';   // singleton — never new PrismaClient() in route files

const repository  = new {Module}Repository(prisma);
const service     = new {Module}Service(repository);
const controller  = new {Module}Controller(service);
```

---

## Layer rules

**Domain — `{module}.repository.interface.ts`**

- Repository interface named `I{Module}Repository`
- DTOs: `Create{Module}Dto`, `Update{Module}Dto`
- Entity: Prisma type as-is, or custom type excluding sensitive fields

**Domain — `{module}.validation.ts`**

- Zod schemas only (`create{Module}Schema`, `update{Module}Schema`)
- Infer DTO types with `z.infer<typeof schema>`
- No business logic here

**Persistence — `{module}.repository.ts`**

- Must `implements I{Module}Repository`
- Constructor injects `PrismaClient` (`private readonly prisma: PrismaClient`)
- DB access only — no business logic
- Exclude sensitive fields via `select` or destructuring

**Application — `{module}.service.ts`**

- Constructor parameter type must be the **interface** — never the concrete class
- No HTTP code (`req`, `res`, `next`) — ever
- Business rules (duplicate checks, existence checks, transactions) live here

**HTTP — `{module}.controller.ts`**

- All handlers must be **arrow functions** (`getAll = async (...) => {}`)
- Parse input with Zod: `schema.parse(req.body)`, `schema.parse(req.params)`
- No business logic — delegate entirely to service
- Always forward errors with `next(error)`

**HTTP — `{module}.route.ts`**

- Import `prisma` from `@/lib/db` — never `new PrismaClient()` here
- Assemble DI: Repository → Service → Controller
- Chain middleware at registration: `router.patch('/:id', authenticate, controller.update)`
- Pass handlers without calling: `controller.getAll` (arrow fn, no `.bind()` needed)

---

## HTTP conventions

- Status codes: 200, 201, 204, 400, 401, 403, 404, 422, 500
- Success: `{ ok: true, data: ... }`
- Error: `{ ok: false, message: string, code?: string }`

---

## Code templates

### `{module}.repository.interface.ts`

```typescript
import { User } from '@/generated/client';

export interface Create{Module}Dto { /* required fields */ }
export interface Update{Module}Dto { /* optional fields */ }
export type {Module}Entity = Omit<User, 'password'>;

export interface I{Module}Repository {
  findById(id: string): Promise<{Module}Entity | null>;
  findAll(): Promise<{Module}Entity[]>;
  create(dto: Create{Module}Dto): Promise<{Module}Entity>;
  update(id: string, dto: Update{Module}Dto): Promise<{Module}Entity>;
  delete(id: string): Promise<void>;
}
```

### `{module}.validation.ts`

```typescript
import { z } from 'zod';

export const create{Module}Schema = z.object({ /* fields */ });
export const update{Module}Schema = z.object({ /* optional fields */ });
export const {module}IdParamSchema = z.object({ id: z.string().uuid() });

export type Create{Module}Input = z.infer<typeof create{Module}Schema>;
export type Update{Module}Input = z.infer<typeof update{Module}Schema>;
```

### `{module}.repository.ts`

```typescript
import { PrismaClient } from '@/generated/client';
import { I{Module}Repository, Create{Module}Dto, Update{Module}Dto, {Module}Entity }
  from '../../domain/{module}.repository.interface';

export class {Module}Repository implements I{Module}Repository {
  constructor(private readonly prisma: PrismaClient) {}

  async findById(id: string): Promise<{Module}Entity | null> {
    return this.prisma.{model}.findUnique({ where: { id } });
  }
  async findAll(): Promise<{Module}Entity[]> {
    return this.prisma.{model}.findMany();
  }
  async create(dto: Create{Module}Dto): Promise<{Module}Entity> {
    return this.prisma.{model}.create({ data: dto });
  }
  async update(id: string, dto: Update{Module}Dto): Promise<{Module}Entity> {
    return this.prisma.{model}.update({ where: { id }, data: dto });
  }
  async delete(id: string): Promise<void> {
    await this.prisma.{model}.delete({ where: { id } });
  }
}
```

### `{module}.service.ts`

```typescript
import { I{Module}Repository, Create{Module}Dto, Update{Module}Dto, {Module}Entity }
  from '../domain/{module}.repository.interface';

export class {Module}Service {
  constructor(private readonly repository: I{Module}Repository) {}

  async getById(id: string): Promise<{Module}Entity> {
    const item = await this.repository.findById(id);
    if (!item) throw new Error(`{Module} not found: ${id}`);
    return item;
  }
  async getAll(): Promise<{Module}Entity[]> { return this.repository.findAll(); }
  async create(dto: Create{Module}Dto): Promise<{Module}Entity> { return this.repository.create(dto); }
  async update(id: string, dto: Update{Module}Dto): Promise<{Module}Entity> {
    await this.getById(id);
    return this.repository.update(id, dto);
  }
  async delete(id: string): Promise<void> {
    await this.getById(id);
    await this.repository.delete(id);
  }
}
```

### `{module}.controller.ts`

```typescript
import { Request, Response, NextFunction } from 'express';
import { {Module}Service } from '../../application/{module}.service';
import { create{Module}Schema, update{Module}Schema, {module}IdParamSchema }
  from '../../domain/{module}.validation';

export class {Module}Controller {
  constructor(private readonly service: {Module}Service) {}

  getAll = async (_req: Request, res: Response, next: NextFunction): Promise<void> => {
    try { res.status(200).json({ ok: true, data: await this.service.getAll() }); }
    catch (error) { next(error); }
  };
  getById = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { id } = {module}IdParamSchema.parse(req.params);
      res.status(200).json({ ok: true, data: await this.service.getById(id) });
    } catch (error) { next(error); }
  };
  create = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const dto = create{Module}Schema.parse(req.body);
      res.status(201).json({ ok: true, data: await this.service.create(dto) });
    } catch (error) { next(error); }
  };
  update = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { id } = {module}IdParamSchema.parse(req.params);
      const dto = update{Module}Schema.parse(req.body);
      res.status(200).json({ ok: true, data: await this.service.update(id, dto) });
    } catch (error) { next(error); }
  };
  delete = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const { id } = {module}IdParamSchema.parse(req.params);
      await this.service.delete(id);
      res.status(204).send();
    } catch (error) { next(error); }
  };
}
```

### `{module}.route.ts`

```typescript
import { Router } from 'express';
import { prisma } from '@/lib/db';
import { {Module}Repository } from '../persistence/{module}.repository';
import { {Module}Service } from '../../application/{module}.service';
import { {Module}Controller } from './{module}.controller';

const repository  = new {Module}Repository(prisma);
const service     = new {Module}Service(repository);
const controller  = new {Module}Controller(service);

const router = Router();
router.get('/',      controller.getAll);
router.get('/:id',   controller.getById);
router.post('/',     controller.create);
router.patch('/:id', controller.update);
router.delete('/:id', controller.delete);

export default router;
```

---

## New module checklist

- [ ] `domain/{module}.repository.interface.ts` — interface, DTOs, entity type
- [ ] `domain/{module}.validation.ts` — Zod schemas
- [ ] `infrastructure/persistence/{module}.repository.ts` — implements interface
- [ ] `application/{module}.service.ts` — business logic (inject interface, not class)
- [ ] `infrastructure/http/{module}.controller.ts` — arrow function handlers
- [ ] `infrastructure/http/{module}.route.ts` — DI assembly
- [ ] Application layer does not import any concrete repository class
- [ ] Controller contains no business logic