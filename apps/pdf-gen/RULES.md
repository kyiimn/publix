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

- This CLI uses direct argument parsing — no framework (no Commander, no yargs)
- Three operations: `press`, `pdf`, `tiff` — selected via `process.argv[2]`
- Each operation module exports a `run*()` function with an infinite polling loop
- Exit codes: success `0` / user error `1` (invalid arg) / system error `2` (unhandled)
- Errors → stderr / normal output → stdout
- Long-running tasks are polling loops with 30s sleep intervals — no progress bar needed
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

### Usage in pdf-gen

This package reads `PrintControl` JSON files from storage via `readPrintControlFile()`.
If any field in the JSON contains a BigInt value, `bigintJson.parse()` must be used
instead of `JSON.parse()`. Currently `JSON.parse()` is used because PrintControl JSON
does not contain BigInt fields — switch to `bigintJson.parse()` if BigInt fields are added.

```typescript
// Current (no BigInt fields)
const documentData = JSON.parse(content) as DocumentData;

// If BigInt fields are added in the future
import { bigintJson } from '@paper-gen/core';
const documentData = bigintJson.parse(content) as DocumentData;
```

### Do / Don't

- **Do** use `bigintJson.parse()` when reading JSON that may contain BigInt fields
- **Do** use `bigintJson.stringify` when writing JSON that contains `bigint` values
- **Don't** use native `JSON.parse()` for data that may contain BigInt fields
- **Don't** cast `bigint` to `Number` — values > 2^53 − 1 lose precision silently
- **Don't** use `.toString()` inline as a workaround — it breaks downstream type contracts