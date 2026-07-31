# pdf-gen — RULES.md

> Load on demand — do not read the entire file at once.
> Specify the section anchor for the part you need.

**Section Index**
- [`#code-standards`](#code-standards) — TypeScript · naming · Do/Don't
- [`#cli`](#cli) — CLI command structure and rules
- [`#logger`](#logger) — Logger import paths · level rules · Do/Don't
- [`#bigint-json`](#bigint-json) — BigInt-safe JSON · fetch wrapper

> Build toolchain and execution model → [`ARCHITECTURE.md`](./ARCHITECTURE.md)

---

## CODE STANDARDS {#code-standards}

> This package inherits all naming and style conventions from the root `RULES.md#code-standards`.
> The table below mirrors those values so this file is self-contained for CLI development.

### TypeScript

- `strict: true` required
- No `any` — use `unknown` + type guard
- Explicit return types (`noImplicitReturns: true`)
- Minimize non-null assertion (`!`) — prefer guards or optional chaining

### Naming

| Element         | Convention                                  | Example                      |
|-----------------|---------------------------------------------|------------------------------|
| File            | kebab-case                                  | `pdf-renderer.ts`            |
| Class           | PascalCase                                  | `PdfRenderer`                |
| Interface       | I-prefix + PascalCase                       | `IRenderOptions`            |
| Type alias      | PascalCase                                  | `RenderResult`, `CliOptions<T>` |
| Function/method | camelCase + verb-prefix enforced            | `renderPdf()`, `validateTarget()` |
| Constant        | SCREAMING_SNAKE_CASE                        | `MAX_RETRY_COUNT`            |
| Enum            | PascalCase (name) / SCREAMING_SNAKE (value) | `ExitCode.SUCCESS`           |
| Private member  | `_` prefix + camelCase                      | `_renderer`, `_ftpClient`     |

### Type definition style

**type-first** — Use `type` for all type definitions. Use `interface` only when extending another interface.

```typescript
// Prefer
type RenderOptions = {
  format: 'pdf' | 'tiff';
  target: 'LOCAL' | 'FTP';
};

// Only use interface when extending
interface FtpRenderOptions extends IRenderOptions {
  host: string;
}
```

### Function declaration style

**arrow-first** — Use arrow functions everywhere.

```typescript
// Prefer
const renderPdf = (input: RenderInput): Promise<RenderResult> => {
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
- This keeps the codebase consistent with the API server (Node.js) which uses `process.env` natively

```typescript
// Prefer
const ftpHost = process.env.PDF_GEN_FTP_HOST || '';

// Don't
const ftpHost = import.meta.env.PDF_GEN_FTP_HOST || '';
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

## CLI {#cli}

- Each command has a single responsibility (parse → delegate business logic → output)
- Exit codes: success `0` / user error `1` / system error `2`
- Errors → stderr / normal output → stdout
- Long-running tasks must show progress (e.g. `ora`)
- Command structure: `src/commands/{command-name}.ts`
- Commander: define each subcommand in its own file, register in `src/index.ts`
- User-facing error messages must be actionable — explain what went wrong and how to fix it

---

## LOGGER {#logger}

> **Logger dispatch — monorepo mode.** Root `RULES.md` references the shared logger package `@paper-gen/core`.
> **Skip `ts-logger` skill.** Do not generate `src/lib/logger.ts`. Use the shared package.

No source scan is needed — import paths and level rules are fixed.

### Import

```typescript
// Named logger — recommended for any module or command file
import { createLogger } from '@paper-gen/core';
const logger = createLogger('PdfRenderer');

// Default logger — for simple entry points
import { logger } from '@paper-gen/core';
```

### Levels

| Level | When to use |
|-------|-------------|
| `debug` | Internal state, argument parsing, tracing — **suppressed in production** |
| `log` | Normal lifecycle events (command start, render complete, transfer complete) |
| `warn` | Unexpected but recoverable situation (retry, fallback, deprecation) |
| `error` | Exception, external service failure (FTP, filesystem), unrecoverable error |

### Usage

```typescript
logger.debug('Parsed args', { flags, positionals });   // dev only
logger.log('PDF render complete', { output: outPath });
logger.warn('FTP retry attempt', { attempt, maxRetries });
logger.error('File transfer failed', error);
```

### Do / Don't

- **Do** call `createLogger('ContextName')` once at the top of each command or module file
- **Do** pass structured data as the second argument instead of string interpolation
- **Don't** use `console.log`, `console.warn`, or `console.error` in application code
  (exception: `process.stdout.write` / `process.stderr.write` for raw CLI output is fine)
- **Don't** log sensitive data (FTP credentials, tokens, PII) at any level

---

## BIGINT JSON {#bigint-json}

> Apply when any API endpoint returns Prisma `BigInt` fields.
> Run the `ts-bigint-json` skill to generate the implementation files.

`JSON.stringify` throws `TypeError` on `bigint` values; `JSON.parse` never produces `bigint`.
All BigInt ↔ JSON serialization must go through `bigintJson` — never use native `JSON.*` directly.

### Wire format

`{ "__bigint__": "9007199254740993" }` — tagged object, lossless, portable to any JSON client.

### Import

```typescript
// monorepo
import { bigintJson } from '@paper-gen/core';
```

### Fetch wrapper

```typescript
import { bigintFetch } from '@/lib/bigint-fetch';
import { bigintJson } from '@paper-gen/core';

// GET — response body deserialized with bigintJson.parse
const job = await bigintFetch<Job>('/api/jobs/1');

// POST — body serialized with bigintJson.stringify
const order = await bigintFetch<Order>('/api/orders', {
  method: 'POST',
  body: bigintJson.stringify({ productId: 1n, quantity: 2n }),
});
```

### Do / Don't

- **Do** use `bigintFetch()` for all API calls to endpoints that return BigInt fields
- **Do** use `bigintJson.stringify` when building request bodies that contain `bigint`
- **Don't** use native `fetch` + `response.json()` for endpoints that return BigInt fields
- **Don't** cast `bigint` to `Number` — values > 2^53 − 1 lose precision silently
- **Don't** use `.toString()` inline as a workaround — it breaks downstream type contracts