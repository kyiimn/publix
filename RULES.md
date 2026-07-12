# paper-gen — RULES.md

> Load on demand. Use section anchors — do not read the entire file at once.

- [`#code-standards`](#code-standards) — TypeScript · naming · bundling · Do/Don't
- [`#logger`](#logger) — Logger import paths · level rules · Do/Don't
- [`#bigint-json`](#bigint-json) — BigInt-safe JSON · Express middleware · fetch wrapper
- [`#dto`](#dto) — DTO & API type definitions · centralized in packages/dto
- [`#contract-compliance`](#contract-compliance) — API contract verification during implementation
- [`#select`](#select) — Base UI Select · SelectValue label 표시 규칙 · Do/Don't

---

## CODE STANDARDS {#code-standards}

### TypeScript

- `strict: true` required
- No `any` — use `unknown` + type guard
- Explicit return types (`noImplicitReturns: true`)
- Minimize non-null assertion (`!`) — prefer guards or optional chaining

### Naming

| Element         | Convention                                  | Example                      |
|-----------------|---------------------------------------------|------------------------------|
| File            | kebab-case                                  | `user-service.ts`            |
| Class           | PascalCase                                  | `UserService`                |
| Interface       | I-prefix + PascalCase                       | `IUserResponse`              |
| Type alias      | PascalCase                                  | `UserDto`, `ApiResponse<T>`  |
| Function/method | camelCase + verb-prefix enforced            | `getUserById()`, `validateEmail()` |
| Constant        | SCREAMING_SNAKE_CASE                        | `MAX_RETRY_COUNT`            |
| Enum            | PascalCase (name) / SCREAMING_SNAKE (value) | `Status.ACTIVE`              |
| Private member  | `_` prefix + camelCase                      | `_service`, `_repository`   |

### Type definition style

**type-first** — Use `type` for all type definitions. Use `interface` only when extending another interface.

```typescript
// Prefer
type UserResponse = {
  id: string;
  name: string;
};

// Only use interface when extending
interface AdminUser extends IUserResponse {
  role: 'admin';
}
```

### Function declaration style

**arrow-first** — Use arrow functions everywhere.

```typescript
// Prefer
const getUserById = (id: string): User | null => {
  // ...
};

// Only use function declarations for top-level exported functions that need hoisting
export function main(): void {
  // ...
}
```

### Bundling / execution

- Bundle with Vite (`vite build`)
- Run TS directly with `vite-node`
- `tsc` for type-check only (`--noEmit`) — never use as build tool
- Forbidden: esbuild, webpack, ts-node, tsx

### Environment variables

- Use `process.env` — never `import.meta.env`
- Vite maps `process.env.VITE_*` to `import.meta.env.VITE_*` at build time via `vite.config.ts` `define`
- This keeps the codebase consistent with the API server (Node.js) which uses `process.env` natively

```typescript
// Prefer
const origin = process.env.VITE_API_ORIGIN || '';

// Don't
const origin = import.meta.env.VITE_API_ORIGIN || '';
```

### Do

- Functional, single responsibility
- `async/await` — no callbacks
- Always throw errors to upper layers
- Narrow types (union, literal types)
- Use conditional spread when building objects with optional properties:
  `{ ...value !== undefined && { key: value } }` — required by `exactOptionalPropertyTypes`
- Use `process.env` for all environment variable access — never `import.meta.env`

### Don't

- No `console.log` in production — use a logger
- No magic numbers/strings — extract as constants
- No `// TODO` without a commit
- No new packages without user approval
- No `any`
- Do not assign `undefined` explicitly to optional properties — use conditional spread instead
- Do not use `import.meta.env` — use `process.env` instead

---

## LOGGER {#logger}

All packages in this monorepo share the logger from `@paper-gen/core`.
No source scan is needed — import paths and level rules are fixed.

### Import

```typescript
// Named logger — recommended for any class or module
import { createLogger } from '@paper-gen/core';
const logger = createLogger('FeatureName');

// Default logger — for one-off scripts or simple entry points
import { logger } from '@paper-gen/core';
```

### Levels

| Level | When to use |
|-------|-------------|
| `debug` | Internal state, query params, tracing — **suppressed in production** |
| `log` | Normal lifecycle events (server start, job complete, request handled) |
| `warn` | Unexpected but recoverable situation (retry, fallback, deprecation) |
| `error` | Exception, external service failure, unrecoverable error |

### Usage

```typescript
logger.debug('Query params', { filter, page });   // dev only
logger.log('User created', { id: user.id });
logger.warn('Retry attempt', { attempt, maxRetries });
logger.error('Payment failed', error);
```

### Do / Don't

- **Do** call `createLogger('ContextName')` once at the top of each file
- **Do** pass structured data as the second argument instead of string interpolation
- **Don't** use `console.log`, `console.warn`, or `console.error` anywhere in application code
- **Don't** log sensitive data (passwords, tokens, PII) at any level

---

## DTO & API TYPES {#dto}

> **Single source of truth.** All DTOs, Zod schemas, and API type definitions live exclusively in `packages/dto`.
> No package may define its own DTO/request/response type for cross-package communication.

### Ownership rule

| Scenario | Where to define | Where to import from |
|----------|-----------------|----------------------|
| API request body (schema + type) | `packages/dto/src` | `@paper-gen/dto` |
| API response shape (schema + type) | `packages/dto/src` | `@paper-gen/dto` |
| Shared enum (status, role, …) | `packages/dto/src` | `@paper-gen/dto` |
| Validation function | `packages/dto/src` | `@paper-gen/dto` |
| Internal domain type (not exposed via API) | inside the package | same package only |

### Directory layout

```
packages/dto/
└── src/
    ├── index.ts                       # Re-exports everything — the only public surface
    └── {domain}/
        ├── {domain}.schema.ts         # Zod schemas → infer TypeScript types from here
        ├── {domain}.response.ts       # Response types (no Zod needed — output only)
        └── {domain}.enum.ts           # Shared enums
```

### Type definition style

**Types are always inferred from Zod schemas** — never declare a type independently alongside a schema.

```typescript
// packages/dto/src/user/user.schema.ts
import { z } from 'zod';

export const CreateUserSchema = z.object({
  email: z.string().email(),
  name:  z.string().min(1).max(100),
  role:  z.enum(['ADMIN', 'MEMBER']),
});

export const UpdateUserSchema = CreateUserSchema.partial().extend({
  id: z.string().uuid(),
});

// Types are inferred — never written by hand
export type CreateUserRequest = z.infer<typeof CreateUserSchema>;
export type UpdateUserRequest = z.infer<typeof UpdateUserSchema>;
```

```typescript
// packages/dto/src/user/user.response.ts
// Response types have no Zod schema — they are pure output shapes.
export type UserResponse = {
  id:        string;
  email:     string;
  name:      string;
  role:      string;
  createdAt: string; // ISO 8601
};

export type UserListResponse = {
  items: UserResponse[];
  total: number;
};
```

### Validation usage

**API server — router / middleware**

```typescript
import { CreateUserSchema } from '@paper-gen/dto';

router.post('/users', (req, res, next) => {
  const result = CreateUserSchema.safeParse(req.body);
  if (!result.success) {
    res.status(400).json({ errors: result.error.flatten() });
    return;
  }
  next(); // result.data is typed as CreateUserRequest
});
```

**Client — Frontend / CLI (pre-flight validation)**

```typescript
import { CreateUserSchema, type CreateUserRequest } from '@paper-gen/dto';

const validateBeforeSend = (payload: unknown): CreateUserRequest => {
  return CreateUserSchema.parse(payload); // throws ZodError on failure
};

// Or non-throwing:
const result = CreateUserSchema.safeParse(payload);
if (!result.success) {
  console.error(result.error.flatten());
}
```

### Do / Don't

- **Do** define types via `z.infer<typeof Schema>` — never write a duplicate `interface` alongside a schema
- **Do** add new schemas in `packages/dto/src/{domain}/{domain}.schema.ts` and re-export from `src/index.ts`
- **Do** keep `packages/dto` framework-agnostic — no Express, Prisma, or React imports
- **Do** use `.response.ts` (plain `type`) for response shapes — response validation is the server's responsibility
- **Don't** duplicate a DTO or schema locally inside `apps/*` or other `packages/*`
- **Don't** import Prisma model types in responses — map to a response type first
- **Don't** use `class` for DTOs
- **Don't** use `z.parse()` in routers where a 400 response is expected — use `.safeParse()` and handle the error explicitly

---

## BIGINT JSON {#bigint-json}

> Apply when any Prisma column or API field uses the `BigInt` type.
> Run the `ts-bigint-json` skill to generate the implementation files.

`JSON.stringify` throws `TypeError` on `bigint` values; `JSON.parse` never produces `bigint`.
All BigInt ↔ JSON serialization must go through `bigintJson` — never use native `JSON.*` directly.

### Wire format

`{ "__bigint__": "9007199254740993" }` — tagged object, lossless, portable to any JSON client.

### Import

```typescript
import { bigintJson } from '@paper-gen/core';
```

### Stringify / Parse

```typescript
const body = bigintJson.stringify({ id: 9007199254740993n, name: 'Alice' });
// → '{"id":{"__bigint__":"9007199254740993"},"name":"Alice"}'

const data = bigintJson.parse<{ id: bigint; name: string }>(body);
// → { id: 9007199254740993n, name: 'Alice' }
```

### API Server — Express

Replace `express.json()` with `bigintJsonMiddleware()` in `app.ts`:

```typescript
import { bigintJsonMiddleware } from '@/common/infrastructure/http/bigint-json.middleware';

// replaces: app.use(express.json())
app.use(bigintJsonMiddleware());
```

### Client — Frontend / CLI

```typescript
import { bigintFetch } from '@/lib/bigint-fetch';
import { bigintJson } from '@paper-gen/core';

// GET — response body deserialized with bigintJson.parse
const user = await bigintFetch<User>('/api/users/1');

// POST — body serialized with bigintJson.stringify
const order = await bigintFetch<Order>('/api/orders', {
  method: 'POST',
  body: bigintJson.stringify({ productId: 1n, quantity: 2n }),
});
```

### Do / Don't

- **Do** use `bigintJson.stringify` / `.parse` for any payload that may contain `bigint`
- **Do** use `bigintJsonMiddleware()` in the Express app instead of `express.json()`
- **Do** use `bigintFetch()` on the client side for endpoints that return BigInt fields
- **Don't** use native `JSON.stringify` / `JSON.parse` for API payloads containing BigInt
- **Don't** cast `bigint` to `Number` — values > 2^53 − 1 lose precision silently
- **Don't** use `.toString()` inline as a workaround — it breaks downstream type contracts

---

## CONTRACT COMPLIANCE {#contract-compliance}

> Apply when `.sisyphus/contract/{keyword}.md` exists for the current task.
> This section is enforced during `/start-work` execution.

Before marking any endpoint implementation as complete, the implementing agent MUST:

1. Read `$REPO_ROOT/.sisyphus/contract/{keyword}.md`
2. Compare the actual response shape (success body, status code, error codes) against the contract
3. If any mismatch exists, fix the code before proceeding to the next task

### Checklist per endpoint

| Check | What to verify |
|-------|---------------|
| Success status code | Matches contract exactly (e.g. `201` not `200`) |
| Success body shape | All field names, types, and nesting match |
| Error status codes | Every error case in the contract is handled |
| Error codes | String error codes match verbatim (e.g. `ALREADY_REFUNDED`) |
| Envelope format | `{ ok, data }` / `{ ok, message, code }` matches project convention |

### Do / Don't

- **Do** read the contract file at the start of each endpoint implementation
- **Do** fix mismatches immediately — do not defer to test phase
- **Don't** invent response fields or error codes not in the contract
- **Don't** skip this check even if the plan's `### Expected Contract` subsection is present — always verify against the contract file as the single source of truth

---

## SELECT {#select}

> Base UI (`@base-ui/react`) 기반 shadcn/ui Select 컴포넌트 규칙.
> layout-ui와 system-ui 모두에 적용.

### 핵심 규칙

`SelectValue`는 **항상 label을 표시**해야 합니다. raw value(UUID, 숫자, 코드)를 그대로 표시해서는 안 됩니다.

Base UI의 `Select.Value`는 기본적으로 raw value를 표시합니다. label을 표시하려면 다음 두 가지 방법 중 하나를 사용해야 합니다:

### 방법 A — `items` prop (정적 옵션에 권장)

```tsx
const zoomItems = [
  { value: 'auto', label: '자동' },
  { value: '1', label: '100%' },
  { value: '0.9', label: '90%' },
];

<Select value={zoomLevel} onValueChange={setZoomLevel} items={zoomItems}>
  <SelectTrigger>
    <SelectValue />
  </SelectTrigger>
  <SelectContent>
    {zoomItems.map((item) => (
      <SelectItem key={item.value} value={item.value}>
        {item.label}
      </SelectItem>
    ))}
  </SelectContent>
</Select>
```

`items` prop을 전달하면 `SelectValue`가 자동으로 선택된 value에 해당하는 label을 표시합니다.

### 방법 B — children 함수 (동적 옵션에 권장)

```tsx
<Select value={mediaUid} onValueChange={setMediaUid}>
  <SelectTrigger>
    <SelectValue placeholder="매체를 선택하세요">
      {mediaUid
        ? (medias.find((m) => m.uid === mediaUid)?.name ?? '매체를 선택하세요')
        : '매체를 선택하세요'}
    </SelectValue>
  </SelectTrigger>
  <SelectContent>
    {medias.map((media) => (
      <SelectItem key={media.uid} value={media.uid}>
        {media.name}
      </SelectItem>
    ))}
  </SelectContent>
</Select>
```

children에 현재 value에 대응되는 label을 찾아 표시합니다.

### Do / Don't

- **Do** `SelectValue`에 항상 label이 표시되도록 `items` prop 또는 children 함수 사용
- **Do** 정적 옵션(페이지 크기, 확대/축소 비율 등)에는 `items` prop 사용
- **Do** 동적 옵션(매체, 부서, 지면구조 등)에는 children 함수로 label 매핑
- **Do** placeholder는 value가 없을 때 표시되는 텍스트로 사용
- **Don't** `<SelectValue />` 또는 `<SelectValue placeholder="..." />` 만 사용해서 raw value가 표시되도록 방치
- **Don't** Select 컴포넌트 자체(`components/ui/select.tsx`)를 수정 — wrapper 패턴 사용