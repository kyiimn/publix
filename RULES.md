# publix — RULES.md

> Load on demand. Use section anchors — do not read the entire file at once.

- [`#code-standards`](#code-standards) — TypeScript · naming · bundling · Do/Don't
- [`#barrels`](#barrels) — Single import entry point (index.ts) · no pass-through re-exports
- [`#logger`](#logger) — Logger import paths · level rules · Do/Don't
- [`#bigint-json`](#bigint-json) — BigInt-safe JSON · Express middleware · fetch wrapper
- [`#dto`](#dto) — DTO & API type definitions · centralized in packages/cts/dto
- [`#contract-compliance`](#contract-compliance) — API contract verification during implementation
- [`#select`](#select) — Base UI Select · SelectValue label display rule · Do/Don't
- [`#units`](#units) — Typesetting engine unit system (Q·H·Em·U) · conversion formulas · Do/Don't
- [`#ui`](#ui) — UI component ownership · all components live in packages/ui · Do/Don't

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

- Use `import.meta.env` — never `process.env` (Vite browser builds have no reliable `process` global)
- Vite exposes client env vars via `import.meta.env` (`VITE_*` prefix, plus `BASE_URL`/`DEV`/`PROD`/`MODE`)
- Use `import.meta.env.DEV` / `import.meta.env.PROD` for mode checks (`process.env.NODE_ENV` is only a Vite static-replacement special case)
- The Node.js API server (`apps/cts/api`) uses `process.env` natively — that stays as-is

```typescript
// Prefer
const origin = import.meta.env.VITE_API_ORIGIN || '';
const isDev = import.meta.env.DEV;

// Don't
const origin = process.env.VITE_API_ORIGIN || '';
```

### Do

- Functional, single responsibility
- `async/await` — no callbacks
- Always throw errors to upper layers
- Narrow types (union, literal types)
- Use conditional spread when building objects with optional properties:
  `{ ...value !== undefined && { key: value } }` — required by `exactOptionalPropertyTypes`
- Use `import.meta.env` for all environment variable access in Vite client code — never `process.env`
- Aggregate each directory's modules through an `index.ts` barrel; never pass-through re-export (`RULES.md#barrels`)
- **공유 메커니즘은 짝이 되는 소비자를 같은 변경에서 수정·검증한다**: 둘 이상의 소비자가 같은 메커니즘(커서·선택, IME, 클립보드, pending style, 서식 단축키, 문단 스타일, 좌표 변환 등)을 쓸 때 한쪽만 고치고 끝내지 않는다 — 원인이 공유 지점에 있으면 공유 지점에서 고치고, 짝이 되는 쪽을 같은 변경에서 확인한다. 자세한 규율은 `packages/layout-element/RULES.md` §2.13(S-MECH)을 따른다.

### Don't

- No `console.log` in production — use a logger
- No magic numbers/strings — extract as constants
- No `// TODO` without a commit
- No new packages without user approval
- No `any`
- Do not assign `undefined` explicitly to optional properties — use conditional spread instead
- Do not use `process.env` in Vite client code — use `import.meta.env` instead
- Do not re-export a symbol a regular file only imported — barrels aggregate local modules only (`RULES.md#barrels`)

---

## MODULE BARRELS & RE-EXPORTS {#barrels}

> **One import entry point per directory, and only that.**
> A directory aggregates its OWN modules through an `index.ts` barrel.
> A regular source file must never import another source's export and re-export it.

### Core rule

| Case | Allowed? | Meaning |
| ---- | -------- | ------- |
| `index.ts` re-exports its **own sibling/nested modules** (`export * from './x'`) | ✅ | The directory's single public entry point |
| A regular module re-exports a symbol **imported from another source** | ❌ | Pass-through re-export — forbidden |
| A regular module re-exports a symbol it **declares itself** (`export const X`, `export type X`) | ✅ | Normal declaration, not a re-export |
| `export { X } from 'other/source'` inside a **non-barrel** file | ❌ | Forbidden (this is pass-through) |
| `export { X } from '@publix/ui'` / `'@publix/core'` inside a **non-barrel** file | ❌ | Forbidden — consumers import the package directly |
| Cross-package barrel (`packages/*/src/index.ts`) re-exporting its own modules | ✅ | Package public surface (see `#ui`, `packages/cts/db`) |

### Where barrels live

```
src/components/{domain}/index.ts     # aggregates ./columns, ./{domain}-dialog, ./types, …
src/components/{domain}/{sub}/index.ts  # nested sub-directory barrel (pane, popover, toolbar, …)
src/icons/index.ts                   # aggregates ./{name}.icon
packages/{pkg}/src/index.ts          # package public surface
```

Barrel content re-exports **only `./`-relative local modules** (and nested local barrels):

```typescript
// src/components/user/index.ts — CORRECT: local modules only
export * from './columns';
export * from './user-dialog';
export type * from './types';   // pure-type module
```

### Importing

- Import through the barrel, never a deep file path, from **outside** the directory:
  `import { UserDialog } from '@/components/user'` — not `@/components/user/user-dialog`.
- Nested barrels are barrels too: `@/components/editor/toolbar`, `@/icons`.
- **Inside** a directory, import siblings via relative paths (`./`, `../`) — importing your own
  directory's barrel can create a circular import.

### Do / Don't

- **Do** add an `index.ts` barrel to every component/icon directory and route external imports through it
- **Do** keep barrel exports scoped to the directory's own local modules (and nested barrels)
- **Do** remove `export { X } from '…'` / `export { X }` (where `X` was imported) from regular source files
- **Don't** re-export a symbol a regular file merely imported — it belongs to its defining module
- **Don't** create pass-through shims (e.g. `export { cn } from '@publix/ui'` in an app's `lib/utils.ts`)
- **Don't** deep-import a file when a barrel covers it — but never import your own directory's barrel

> **Scope:** `packages/*` barrels (e.g. `@publix/ui`, `@publix/cts-db`, `@publix/core`) are the package
> public surface — their `src/index.ts` legitimately re-exports local modules and is the only entry
> point apps import from. The pass-through ban applies to **regular source files and app modules**.

---

## LOGGER {#logger}

All packages in this monorepo share the logger from `@publix/core`.
No source scan is needed — import paths and level rules are fixed.

### Import

```typescript
// Named logger — recommended for any class or module
import { createLogger } from '@publix/core';
const logger = createLogger('FeatureName');

// Default logger — for one-off scripts or simple entry points
import { logger } from '@publix/core';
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

> **Single source of truth.** All DTOs, Zod schemas, and API type definitions live exclusively in `packages/cts/dto`.
> No package may define its own DTO/request/response type for cross-package communication.

### Ownership rule

| Scenario | Where to define | Where to import from |
|----------|-----------------|----------------------|
| API request body (schema + type) | `packages/cts/dto/src` | `@publix/cts-dto` |
| API response shape (schema + type) | `packages/cts/dto/src` | `@publix/cts-dto` |
| Shared enum (status, role, …) | `packages/cts/dto/src` | `@publix/cts-dto` |
| Validation function | `packages/cts/dto/src` | `@publix/cts-dto` |
| Internal domain type (not exposed via API) | inside the package | same package only |

### Directory layout

```
packages/cts/dto/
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
// packages/cts/dto/src/user/user.schema.ts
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
// packages/cts/dto/src/user/user.response.ts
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
import { CreateUserSchema } from '@publix/cts-dto';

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
import { CreateUserSchema, type CreateUserRequest } from '@publix/cts-dto';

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
- **Do** add new schemas in `packages/cts/dto/src/{domain}/{domain}.schema.ts` and re-export from `src/index.ts`
- **Do** keep `packages/cts/dto` framework-agnostic — no Express, Prisma, or React imports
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
import { bigintJson } from '@publix/core';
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
import { bigintJson } from '@publix/core';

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

## Z-INDEX {#z-index}

> Z-index range constraints applied to both the **layout-element** package's rendering engine and its UI components.
> This rule is coupled with the constants in `packages/layout-element/src/constants/defaults.ts`.

### Layout z-index ranges

| Range | Values | Purpose | Defined by |
|-------|--------|---------|------------|
| **Layout data** | `0` ~ `90000` | `BoxData.zIndex`, `ImageData.zIndex`, `ParagraphData.zIndex` | data/storage |
| **Reserved — resize handle** | `99999` | Edit mode resize handle | `Z_INDEX_RESIZE_HANDLE` |
| **Reserved — type label** | `99998` | Edit mode type label | `Z_INDEX_TYPE_LABEL` |
| **Reserved — insert preview** | `99997` | Insert mode drag preview | `Z_INDEX_INSERT_PREVIEW` |
| **Reserved — smart guide** | `99987` | Smart guide snap overlay (page-local) | `Z_INDEX_SMART_GUIDE` |
| **Reserved — user guide** | `99986` | User guide line overlay (page-local) | `Z_INDEX_USER_GUIDE` |
| **Reserved — text highlight** | `99985` | Find/replace text highlight overlay (page-local) | `Z_INDEX_TEXT_HIGHLIGHT` |
| **Reserved — text editing textarea** | `9999` | Textarea for IME input | `Z_INDEX_TEXTAREA` |
| **Reserved — note editing caret/textarea** | `9999` | Footnote in-context editing caret + textarea overlay | `Z_INDEX_NOTE_CURSOR` |
| **Layout data — bleed guide** | `0` | 페이지 배경 레벨 bleed 가이드 라인 (콘텐츠 아래, 바깥 변만 — InDesign식) | `Z_INDEX_BLEED_GUIDE` |
| **Unused** | `90001` ~ `99996` | Forbidden (reserved for future use) | — |
| **Unused** | `100000+` | Forbidden | — |

### Constants

```typescript
// packages/layout-element/src/constants/defaults.ts
export const Z_INDEX_MAX_LAYOUT = 90000;    // max zIndex for layout elements
export const Z_INDEX_RESIZE_HANDLE = 99999; // resize handle
export const Z_INDEX_TYPE_LABEL = 99998;    // type label
export const Z_INDEX_INSERT_PREVIEW = 99997; // insert preview overlay
export const Z_INDEX_SMART_GUIDE = 99987;    // smart guide snap overlay (page-local)
export const Z_INDEX_USER_GUIDE = 99986;     // user guide line overlay (page-local)
export const Z_INDEX_TEXT_HIGHLIGHT = 99985;  // find/replace text highlight overlay (page-local)
export const Z_INDEX_TEXTAREA = 9999;        // text editing textarea (IME)
export const Z_INDEX_NOTE_CURSOR = 9999;     // 각주 본문 인컨텍스트 편집 커서·textarea 오버레이
export const Z_INDEX_BLEED_GUIDE = 0;        // bleed 가이드 라인 (페이지 배경 레벨 — 콘텐츠 아래)
```

### Render z-index shift (단조 +1)

저장/선언 `zIndex`(0~90000)와 달리, **화면·인쇄에 실제 적용되는 렌더 z(`renderZIndex`)는 선언 z에 +1**이 일괄 적용된다
(배경 = 페이지 `:host` z=0 위 배치). role(`ad`=91000 / `header`=91001)은 예약 밴드라 +1 제외. +1은 단조 변환이므로
상대 순서가 보존되어 오버랩 회피·페인트·인쇄가 `renderZIndex` 단일 값을 공유한다(ENGINE.md § 14.8).
따라서 선언 z=0 프레임의 CSS `z-index`는 1로 보인다 — **저장 범위 규칙(아래)은 선언 z 기준이며 변하지 않는다.**

### UI component constraints

When changing zIndex in the layout editing UI, it MUST NOT exceed `Z_INDEX_MAX_LAYOUT` (90000).

- **Reordering** (bring forward/backward, to front/to back): clamp to `90000` when the new z-index would exceed it.
- **Direct input**: show a validation error and reject values above `90000`.
- **Negative values**: not allowed. Minimum is `0`.

### Reorder policy ownership (MANDATORY)

z-order reorder policy is owned by the engine — `buildZOrderDocument`
(`packages/layout-element/src/engine/z-order.ts`). Hosts call
`EditManager.reorderSelectedLayouts(order)` and, for cross-page span
create/expand/collapse, `EditManager.applyCrossPageSpan(frameIds, partial, options)`
(which assembles the descriptor and absorbs the front-placement in one commit).
`normalizeSpanZ(frameId)` is a lower-level entry that only normalizes z for an
already-committed descriptor. Hosts MUST NOT recompute z from the sibling DOM
distribution or call per-frame `frame.zIndex = …` loops — that produces N
events/N layouts and intermediate undo snapshots.

The engine applies the following exclusion rules; they MUST NOT be removed:

1. **Elements with `lock === true`** — locked boxes must not participate in z-index ordering.
2. **Elements with `zIndex >= Z_INDEX_MAX_LAYOUT` (90000)** — boxes in the reserved range (role-fixed z-index `91000`/`91001`, UI handles `99997`~`99999`, etc.) must be excluded.
3. **Frames with role `ad`/`header`** — reserved-band targets are never reordered.
4. **Clamp** every new z to `0` ~ `Z_INDEX_MAX_LAYOUT`.
5. **Cross-page span frames** — the comparison set is the union of all involved pages' children (owner page + right `destCount` pages), so the span is ordered against the opposite page too.

Removing these constraints lets locked boxes or ad/page-header boxes become the
baseline for normal reordering, causing bugs where z-index exceeds 90000 or locked
elements get reordered.

### Do / Don't

- **Do** keep layout element z-index within `0` ~ `90000`
- **Do** reference the `Z_INDEX_MAX_LAYOUT` constant for validation (no magic number `90000`)
- **Do** clamp UI input so out-of-range values never reach stored data
- **Do** delegate reorder policy to `buildZOrderDocument` via the engine API
- **Don't** store z-index values >= `90001` in layout data (reserved range)
- **Don't** assign negative z-index values
- **Don't** hardcode reserved range values in CSS `z-index` (use the constants)
- **Don't** remove the lock/reserved-range exclusion filter in the engine reorder routine — it causes unintended z-index overflow and locked-element reorder bugs
---

## SELECT {#select}

> Rules for the Base UI (`@base-ui/react`)-based shadcn/ui Select component.
> Applies to both cts/layout and cts/system.

### Core rule

`SelectValue` MUST **always display a label**. Never display the raw value (UUID, number, code) as-is.

Base UI's `Select.Value` displays the raw value by default. To display a label, use one of the following two approaches:

### Approach A — `items` prop (recommended for static options)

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

Passing the `items` prop makes `SelectValue` automatically display the label matching the selected value.

### Approach B — children function (recommended for dynamic options)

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

The children function finds and displays the label corresponding to the current value. (Korean strings inside code samples are user-facing UI text — keep them as-is.)

### Do / Don't

- **Do** always display a label in `SelectValue` via the `items` prop or a children function
- **Do** use the `items` prop for static options (page sizes, zoom ratios, etc.)
- **Do** use a children function for label mapping on dynamic options (media, department, page structure, etc.)
- **Do** use a placeholder as the text shown when no value is selected
- **Don't** leave `<SelectValue />` or `<SelectValue placeholder="..." />` alone, letting the raw value show through
- **Don't** modify the Select component itself (`packages/ui/src/components/ui/select.tsx`) — use the wrapper pattern
---

## TYPESSETTING UNITS {#units}

> The unit system used by the typesetting engine. All numeric calculations must follow the conversion formulas in this section.
> The rendering engine in `packages/layout-element` and the UI/PDF output in `apps/cts/layout` and `packages/pdf-renderer` (`apps/cts/pdf-gen`) depend on this system.

### Unit definitions

| Unit | Korean | Type | Basis | Usage |
|------|--------|------|-------|-------|
| **Q** | 급 (kyup) | absolute | 1 Q = 0.25 mm | Font size. 1 pt ≈ 1.411 Q |
| **H** | 배 (hae) | absolute | 1 H = 0.25 mm | Line spacing / row advance |
| **Em** | 각 (gak) | relative | 1 Em = Font Size (mm) | Indentation / full-width character width |
| **U** | — | relative | 1 U = 1/32 Em | Fine letter-spacing. System default: 32 U |

### Conversion formulas

Absolute units (Q·H) convert to mm at a fixed ratio. Relative units (Em·U) depend on the current font size (mm).

```
Q → mm:   value × 0.25
H → mm:   value × 0.25
Em → mm:  value × fontSize
U → mm:   value × (fontSize / 32)
pt → Q:   value × 1.411
Q → pt:   value / 1.411
```

Mutual conversion with a given font size:

```
Em → U:   value × 32
U → Em:   value / 32
Em → Q:   (value × fontSize) / 0.25
Q → Em:   (value × 0.25) / fontSize
```

### Examples (fontSize = 4 mm)

| Input | Conversion | Result |
|-------|------------|--------|
| 16 Q | → mm | 16 × 0.25 = **4 mm** |
| 1.5 H | → mm | 1.5 × 0.25 = **0.375 mm** |
| 2 Em | → mm | 2 × 4 = **8 mm** |
| 32 U | → mm | 32 × (4/32) = **4 mm** (= 1 Em) |
| 12 pt | → Q | 12 × 1.411 ≈ **16.93 Q** |

### Do / Don't

- **Do** multiply by `0.25` for Q·H→mm conversion — `0.25` is not a magic number but the unit definition value, so using it directly is correct
- **Do** always multiply by the current `fontSize` (mm) for Em→mm conversion — Em is font-size dependent
- **Do** compute U→mm as `fontSize / 32` — `1/32` is the definition value of the U unit
- **Do** add new unit constants to `packages/layout-element/src/constants/defaults.ts`
- **Do** show the unit suffix (Q, H, Em, U, mm) via the `unit` prop of the `UnitInput` component for UI unit conversion
- **Don't** use anything other than `0.25` for Q·H conversion — 1 Q = 1 H = 0.25 mm; any other ratio is a bug
- **Don't** omit or hardcode the font size when converting Em to mm — always use the runtime `fontSize`
- **Don't** use approximations other than `1.411` when converting pt to Q

---

## UI COMPONENTS {#ui}

> **Single source of truth.** All UI components live in `packages/ui` (`@publix/ui`).
> No app may define its own `components/ui/` directory or copy components locally.
> Package-specific authoring rules → `packages/ui/RULES.md`.

> **상세 UI 표준은 [`DESIGNS.md`](./DESIGNS.md)다.** 디자인 토큰·컴포넌트 규격·UX·UI 프로그래밍 규칙의 단일 표준이며, 설계·UX·UI 규칙에서 이 섹션과 충돌하면 `DESIGNS.md`가 우선한다. 아래는 그 요약이다.

### 핵심 UI 규칙 (요약, 상세는 DESIGNS.md)

| 주제 | 규칙 |
| :--- | :--- |
| 토큰 / 밀도 | 크기·폰트·간격은 `theme.css`의 2단계 밀도 토큰(`default` / `[data-density="compact"]`)만 사용한다. 프리미티브 높이/폰트를 `h-6`/`text-xs`로 덮지 않는다. |
| 상태 색 | `success`/`warning`/`info`(토큰)가 유일한 상태 색이다. raw Tailwind 팔레트 클래스(`bg-amber-500`, `text-emerald-600` 등) 금지. |
| 상태 UI | 수제 상태 칩은 `Badge`, 수제 배너는 `Alert`로 대체한다. |
| 다이얼로그 | 폭은 `sm/md/lg/2xl/4xl`만. footer는 `[destructive 삭제 왼쪽(mr-auto)] [outline 취소] [default 확인]`, gap/justify 오버라이드 금지. 뮤테이션/폼 다이얼로그는 `disablePointerDismissal` + `showCloseButton={false}`, 뷰어/픽커/목록/툴 다이얼로그는 dismissible + 기본 X. |
| 메뉴 / 컨텍스트 메뉴 | 라이브러리 메뉴가 표준. 편집기 프로그래밍 메뉴는 `EditorContextMenu`만 사용한다(재구현 금지). |
| 토스트 | `error`→토스트, `success`→긴 비동기 작업에만, 폼 내 오류→`Alert`. `<Toaster/>`는 앱 루트 1회, 뷰포트 `z-100002`. |

### Ownership rule

| Scenario                                        | Where to define                          | Where to import from |
| ----------------------------------------------- | ---------------------------------------- | -------------------- |
| shadcn/ui primitive (button, dialog, select, …) | `packages/ui/src/components/ui/`         | `@publix/ui`         |
| Data-table / TanStack Table components          | `packages/ui/src/components/data-table/` | `@publix/ui`         |
| Shared hook (`use-mobile`, …)                   | `packages/ui/src/hooks/`                 | `@publix/ui`         |
| `cn()` / UI utility (`cmyk-to-rgb`)             | `packages/ui/src/lib/`                   | `@publix/ui`         |
| App-specific composite (e.g. `user-dialog.tsx`) | inside the app                           | same app only        |

### Consuming apps must declare

```jsonc
// app package.json
"dependencies": { "@publix/ui": "workspace:*" }
```

```css
/* app src/index.css — both REQUIRED */
@import "../../../packages/ui/src/theme.css"; /* tokens + tailwindcss + shadcn/tailwind.css + tw-animate-css — single CSS entry */
@source "../../../packages/ui/src";            /* Tailwind scans package classes */
```

`shadcn`, `tw-animate-css`, `tailwindcss` are dependencies of `packages/ui` (imported by its `theme.css`) — apps do not declare them and do not import them directly.

**shadcn CLI runs only in `packages/ui`** — `components.json` lives there, never in an app. Apps do not create `components.json` and do not run shadcn CLI commands.

### Do / Don't

- **Do** add every new UI component to `packages/ui` and re-export it from `src/index.ts`
- **Do** import from the barrel only: `import { Button } from '@publix/ui'` — never deep-import `@publix/ui/src/...`
- **Do** run `npx shadcn@latest add <component>` from `packages/ui` when adding registry components
- **Do** apply theme presets with `npx shadcn@latest apply --preset <code> --only theme` from `packages/ui`
- **Do** verify all consuming apps (`pnpm tsc --noEmit` in each app) after changing a package component
- **Do** check the app's `@source` directive first when a package component renders unstyled
- **Don't** create or resurrect an app-local `components/ui/` directory
- **Don't** create a `components.json` in an app or run shadcn CLI from an app
- **Don't** hand-edit `:root`/`.dark` token blocks in app CSS — `packages/ui/src/theme.css` is the single token source
- **Don't** run `shadcn apply` without `--only theme` — it re-installs all components from the registry and wipes package customizations (`hiddenArrow`, `openOnHover`, …)
- **Don't** modify package components from app code — wrap or extend via props instead
- **Don't** change overlay z-index (`z-100000`) to `z-50` — overlays must render above the editor's resize handles (`Z_INDEX_RESIZE_HANDLE = 99999`)
- **Do** keep the toast viewport at `z-100002` — notifications must render above modal backdrops and the editor zoombar (`z-100000`) and special overlays (`z-100001`)
- **Don't** lower the toast viewport z-index — it buries toasts under modal backdrops and the zoombar