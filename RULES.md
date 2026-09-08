# paper-gen — RULES.md

> Load on demand. Use section anchors — do not read the entire file at once.

- [`#code-standards`](#code-standards) — TypeScript · naming · bundling · Do/Don't
- [`#logger`](#logger) — Logger import paths · level rules · Do/Don't
- [`#bigint-json`](#bigint-json) — BigInt-safe JSON · Express middleware · fetch wrapper
- [`#dto`](#dto) — DTO & API type definitions · centralized in packages/dto
- [`#contract-compliance`](#contract-compliance) — API contract verification during implementation
- [`#select`](#select) — Base UI Select · SelectValue label 표시 규칙 · Do/Don't
- [`#units`](#units) — 조판 엔진 단위 체계 (Q·H·Em·U) · 변환 공식 · Do/Don't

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

## Z-INDEX {#z-index}

> **layout-element** 패키지의 렌더링 엔진과 UI 컴포넌트 모두에 적용되는 z-index 범위 제약.
> 이 규칙은 `packages/layout-element/src/constants/defaults.ts`의 상수와 연동된다.

### 레이아웃 z-index 범위

| 범위 | 값 | 용도 | 설정 위치 |
|------|-----|------|-----------|
| **레이아웃 데이터** | `0` ~ `90000` | `BoxData.zIndex`, `ImageData.zIndex`, `ParagraphData.zIndex` | 데이터/저장 |
| **예약 — 리사이즈 핸들** | `99999` | 편집 모드 리사이즈 핸들 | `Z_INDEX_RESIZE_HANDLE` |
| **예약 — 타입 라벨** | `99998` | 편집 모드 타입 라벨 | `Z_INDEX_TYPE_LABEL` |
| **예약 — 삽입 미리보기** | `99997` | 삽입 모드 드래그 프리뷰 | `Z_INDEX_INSERT_PREVIEW` |
| **예약 — 텍스트 편집 textarea** | `9999` | IME 입력용 textarea | `Z_INDEX_TEXTAREA` |
| **미사용** | `90001` ~ `99996` | 사용 금지 (향후 예약 대비) | — |
| **미사용** | `100000+` | 사용 금지 | — |

### 상수

```typescript
// packages/layout-element/src/constants/defaults.ts
export const Z_INDEX_MAX_LAYOUT = 90000;    // 레이아웃 요소 zIndex 최댓값
export const Z_INDEX_RESIZE_HANDLE = 99999; // 리사이즈 핸들
export const Z_INDEX_TYPE_LABEL = 99998;    // 타입 라벨
export const Z_INDEX_INSERT_PREVIEW = 99997; // 삽입 미리보기 오버레이
export const Z_INDEX_TEXTAREA = 9999;        // 텍스트 편집 textarea (IME)
```

### UI 컴포넌트 제약

레이아웃 편집 UI에서 zIndex를 변경할 때 반드시 `Z_INDEX_MAX_LAYOUT`(90000)을 초과하지 않아야 한다.

- **순서 변경** (앞으로/뒤로/맨 앞/맨 뒤): 새 z-index 값이 `90000`을 넘으면 `90000`으로 클램핑한다.
- **직접 입력**: 사용자가 `90000` 초과 값을 입력하면 검증 에러를 표시하고 반영하지 않는다.
- **음수**: z-index에 음수를 허용하지 않는다. 최솟값은 `0`이다.

### 순서 변경 시 비교 대상 제외 규칙 (필수)

`handleZIndexOrderChange`(`apps/layout-ui/src/components/editor/layout-editor.tsx`)에서
형제 박스의 z-index 분포를 기준으로 새 z-index를 계산할 때, **다음 요소는 비교 대상에서 반드시 제외**해야 한다:

1. **`lock === true`인 요소** — 편집 잠금된 박스는 z-index 순서 계산에 참여하지 않는다.
2. **`zIndex >= Z_INDEX_MAX_LAYOUT`(90000)인 요소** — 예약 영역(role 고정 z-index `91000`/`91001`, UI 핸들 `99997`~`99999` 등)에 속한 박스는 비교 대상에서 제외한다.

```typescript
// 올바른 예 — lock과 예약 영역을 모두 제외
const siblingZIndices = children
  .filter((c) => !c.lock && (c.zIndex ?? 0) < Z_INDEX_MAX_LAYOUT)
  .map((c) => c.zIndex ?? 0)
  .filter((z, i, arr) => arr.indexOf(z) === i)
  .sort((a, b) => a - b);
```

이 제약을 제거하면 잠긴 박스나 광고/면머리 박스의 z-index가 일반 박스 순서 변경의 기준이 되어, 의도치 않게 z-index가 90000을 초과하거나 잠긴 요소의 순서가 바뀌는 버그가 발생한다.

### Do / Don't

- **Do** 레이아웃 요소의 z-index를 `0` ~ `90000` 범위 내에서 설정할 것
- **Do** `Z_INDEX_MAX_LAYOUT` 상수를 직접 참조하여 검증할 것 (매직 넘버 `90000` 사용 금지)
- **Do** UI 입력에서 z-index 값을 클램핑하여 범위 밖 값이 데이터에 저장되지 않도록 할 것
- **Do** z-index 순서 변경 시 `lock === true` 및 `zIndex >= Z_INDEX_MAX_LAYOUT`인 형제 요소를 비교 대상에서 제외할 것
- **Don't** `90001` 이상의 z-index 값을 레이아웃 데이터에 저장하지 말 것 (예약 범위)
- **Don't** z-index에 음수 값을 할당하지 말 것
- **Don't** CSS `z-index` 속성에서 예약 범위 값을 수동 하드코딩하지 말 것 (상수를 사용할 것)
- **Don't** z-index 순서 변경 루틴에서 lock/예약 영역 제외 필터를 제거하지 말 것 — 의도치 않은 z-index 초과 및 잠긴 요소 순서 변경 버그의 원인이 됨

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

---

## TYPESSETTING UNITS {#units}

> 조판 엔진에서 사용하는 단위 체계. 모든 수치 계산은 이 절의 변환 공식을 따른다.
> `packages/layout-element`의 렌더링 엔진과 `apps/layout-ui`·`apps/pdf-gen`의 UI/PDF 출력이 이 체계에 의존한다.

### 단위 정의

| 단위 | 한글 | 타입 | 기준 | 용도 |
|------|------|------|------|------|
| **Q** | 급 | 절대 | 1 Q = 0.25 mm | 글자 크기. 1 pt ≈ 1.411 Q |
| **H** | 배 | 절대 | 1 H = 0.25 mm | 줄간격 / 행간 이동 |
| **Em** | 각 | 상대 | 1 Em = Font Size (mm) | 들여쓰기 / 전각 글자 폭 |
| **U** | — | 상대 | 1 U = 1/32 Em | 미세 자간 조절. 시스템 기본값: 32 U |

### 변환 공식

절대 단위(Q·H)는 mm와 고정 비율로 변환된다. 상대 단위(Em·U)는 현재 폰트 크기(mm)에 의존한다.

```
Q → mm:   value × 0.25
H → mm:   value × 0.25
Em → mm:  value × fontSize
U → mm:   value × (fontSize / 32)
pt → Q:   value × 1.411
Q → pt:   value / 1.411
```

폰트 크기가 주어졌을 때 상호 변환:

```
Em → U:   value × 32
U → Em:   value / 32
Em → Q:   (value × fontSize) / 0.25
Q → Em:   (value × 0.25) / fontSize
```

### 예시 (fontSize = 4 mm 기준)

| 입력 | 변환 | 결과 |
|------|------|------|
| 16 Q | → mm | 16 × 0.25 = **4 mm** |
| 1.5 H | → mm | 1.5 × 0.25 = **0.375 mm** |
| 2 Em | → mm | 2 × 4 = **8 mm** |
| 32 U | → mm | 32 × (4/32) = **4 mm** (= 1 Em) |
| 12 pt | → Q | 12 × 1.411 ≈ **16.93 Q** |

### Do / Don't

- **Do** Q·H→mm 변환에 `0.25` 곱셈 사용 — `0.25`는 매직 넘버가 아니라 단위 정의값이므로 직접 사용
- **Do** Em→mm 변환 시 항상 현재 `fontSize`(mm)를 곱할 것 — Em은 폰트 크기에 종속적
- **Do** U→mm 변환 시 `fontSize / 32`로 계산할 것 — `1/32`는 U 단위의 정의값
- **Do** 새 단위 상수를 정의할 때 `packages/layout-element/src/constants/defaults.ts`에 추가할 것
- **Do** UI 입력에서 단위 변환 시 `UnitInput` 컴포넌트의 `unit` prop으로 단위 접미사(Q, H, Em, U, mm) 표시
- **Don't** Q·H 변환에 `0.25` 이외의 값을 사용하지 말 것 — 1 Q = 1 H = 0.25 mm이며 다른 비율은 버그
- **Don't** Em을 mm로 변환할 때 폰트 크기를 생략하거나 하드코딩하지 말 것 — 반드시 런타임 `fontSize` 사용
- **Don't** pt를 Q로 변환할 때 `1.411` 이외의 근사치를 사용하지 말 것