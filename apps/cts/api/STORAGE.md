# apps/cts/api — STORAGE

> File storage subsystem for the API server. Persists binary assets (fonts, templates,
> images) on the local filesystem behind a provider interface, and serves them back
> through authenticated HTTP routes.

| Source | Reference |
| ------ | --------- |
| Module code | `src/modules/storage/` |
| HTTP contract | [`ENDPOINT.md#storage`](#endpoints) |
| Auth contract | [`AUTH.md`](./AUTH.md) |
| Architecture | [`ARCHITECTURE.md`](./ARCHITECTURE.md) |
| Env vars | `.env.example` (`STORAGE_BASE_DIR`) |

---

## 1. Scope of Responsibility

The storage module is responsible for the following only.

- **File persistence** — takes a `Buffer` input, saves it to disk, and returns the relative path (`relativePath`).
- **File read / delete** — resolves an absolute path from the `relativePath` key, reads a `Buffer`, removes from disk.
- **Extension whitelist validation** — enforces allowed extensions per file type.
- **File serving** — responds with binaries to authenticated users via `GET /storage/:type/:uid`.

> **What it does NOT do** — business validation (company ownership, name duplication, metadata) is the **service layer's** job.
> The storage module only knows "where on disk / how to write"; it knows nothing about "who / why".

---

## 2. Directory Structure

```
src/modules/storage/
├── index.ts                # Public surface + storage singleton
├── storage-provider.ts     # IStorageProvider interface + LocalStorageProvider impl + helpers
├── storage.controller.ts   # GET /storage/:type/:uid handler (binary response after auth)
└── storage.route.ts        # Express router + DI wiring

# Related files (outside the storage module)
src/modules/auth/auth.middleware.ts         # authenticate middleware (cookie-based + automatic refresh rotation)
src/modules/admin/font-info/                # Font upload (multer → storage.save)
src/modules/planner/page-template/          # Template JSON persistence (storage.save)
```

---

## 3. Architecture

```
┌──────────────────────────────────────────────────────────┐
│  HTTP Layer                                              │
│  storage.route.ts  →  storage.controller.ts              │
│  (authenticate)            (Zod parsing + dispatch)      │
├──────────────────────────────────────────────────────────┤
│  Service Layer (domain services, outside storage module) │
│  FontInfoService / PageTemplateService                   │
│  - permission checks, DB transactions, metadata updates  │
│  - calls storage.save / read / delete                    │
├──────────────────────────────────────────────────────────┤
│  Storage Module (IStorageProvider)                       │
│  LocalStorageProvider  ─  node:fs/promises               │
│  (path strategy, extension validation)                   │
└──────────────────────────────────────────────────────────┘
```

Dependency direction: `route → controller → {FontInfoService | PageTemplateService} → storage`
**The storage module itself contains no business logic** — callers decide permissions / metadata first, then simply call `storage.save(...)`.

---

## 4. Environment Variables

| Variable | Default | Description |
| --- | --- | --- |
| `STORAGE_BASE_DIR` | `<project_root>/storage` (4 levels above `apps/cts/api`) | Root directory where files are stored. Auto-created with `mkdir -p` on first write |

```bash
# .env.example excerpt
# File storage — local directory for uploaded files (fonts, images, etc.).
# Defaults to ./storage relative to the project root if unset.
STORAGE_BASE_DIR=""
```

`DEFAULT_BASE_DIR` in `index.ts` resolves to `../../../../storage` relative to
`apps/cts/api/src/modules/storage/index.ts` (i.e. `<repo_root>/storage`).

---

## 5. Public API

### 5.1 Entry point — `@/modules/storage`

```ts
// src/modules/storage/index.ts
import { storage, LocalStorageProvider, getExtension } from "@/modules/storage";
import type { IStorageProvider } from "@/modules/storage";
```

| Export | Purpose |
| --- | --- |
| `storage` | **`LocalStorageProvider` singleton initialized with `STORAGE_BASE_DIR`**. All regular calls use this instance. |
| `LocalStorageProvider` | When you want to create a new instance directly (tests, a different baseDir) |
| `IStorageProvider` | Interface type — for writing mocks in tests |
| `getExtension(filename)` | Extracts the extension from a filename (lowercase, dot removed). Used by font / template services to normalize before upload. |

> **Rule** — in regular code, import the `storage` singleton. Do not create
> `new LocalStorageProvider(...)` outside of tests.

### 5.2 `IStorageProvider` interface

```ts
export interface IStorageProvider {
  save(
    fileType: string,
    companyUid: string,
    uid: string,
    data: Buffer,
    extension: string,   // no dot: "ttf", "otf", "json"
  ): Promise<string>;    // → relativePath

  getPath(relativePath: string): string;          // → absolute path
  read(relativePath: string): Promise<Buffer>;    // @throws HttpError 404 FILE_NOT_FOUND
  delete(relativePath: string): Promise<void>;    // missing file = no-op (warn log)

  validateExtension(fileType: string, extension: string): void;
  // @throws HttpError 400 INVALID_EXTENSION (or INVALID_FILE_TYPE)
}
```

| Method | Responsibility | On failure |
| --- | --- | --- |
| `save` | Creates directories, writes the file, returns the relativePath | `HttpError 400 INVALID_EXTENSION` / `INVALID_FILE_TYPE` |
| `getPath` | baseDir + relativePath → absolute path. Never throws | — |
| `read` | `readFile` at the absolute path | `HttpError 404 FILE_NOT_FOUND` (normalizes every readFile error into a single code) |
| `delete` | Attempts `unlink`. ENOENT logs a warning and counts as success | — (idempotent) |
| `validateExtension` | Whitelist validation. Services may call it up front to fail before the DB insert. | `HttpError 400` |

### 5.3 Path Strategy

The `PATH_STRATEGIES` registry in `storage-provider.ts` decides the path rule per file type.

| `fileType` | `partitionByDate` | Disk path |
| --- | --- | --- |
| `font` | `false` | `font/{companyUid}/{uid}.{ext}` |
| `template` | `false` | `template/{companyUid}/{uid}.json` |
| `image` | `true` | `image/{companyUid}/{yyyy}/{MM}/{dd}/{uid}.{ext}` |

**Rules**

- `{uid}` is the domain entity's UUID (e.g. `FontInfo.uid`).
- `{companyUid}` is the requester's company UID — the service layer extracts it from the JWT and injects it.
- `{ext}` is the `extension` passed by the caller (lowercase, no dot).
- When adding a new file type, register it in `PATH_STRATEGIES` + add a whitelist entry to `validateExtension`.

### 5.4 Extension Whitelist

Allowed extensions enforced by `validateExtension`.

| `fileType` | Allowed extensions | When disallowed |
| --- | --- | --- |
| `font` | `.ttf`, `.otf` | `400 INVALID_EXTENSION` |
| `template` | `.json` | `400 INVALID_EXTENSION` |
| `image` | (not implemented — write when adding) | `400 INVALID_EXTENSION` |

> `getExtension("Foo.TTF")` → `"ttf"` (lowercase normalization). Validation always compares lowercase.

---

## 6. Call Patterns (Service Layer)

### 6.1 Font upload — `FontInfoService.create`

```ts
// src/modules/admin/font-info/font-info.service.ts
import { storage, getExtension } from "@/modules/storage";

const extension = getExtension(file?.originalName ?? fileName);
storage.validateExtension("font", extension);   // ← validate before the DB insert

const fontInfo = await prisma.fontInfo.create({ /* metadata */ });

if (file) {
  // uid is the UUID generated by Prisma. Filename is uid.{ext}.
  const relativePath = await storage.save("font", companyUid, fontInfo.uid, file.buffer, extension);
  // → "font/<companyUid>/<uid>.ttf"
}
```

Flow summary:
1. The controller parses `multipart/form-data` with multer (memory storage, 50 MB limit).
2. The service checks the extension whitelist.
3. A `FontInfo` record is created in the DB (uid issued).
4. `storage.save("font", ...)` is called with the issued uid.
5. Font files are **immutable after creation** — `update` changes metadata only.

### 6.2 Page template — `PageTemplateService.create / update`

```ts
// src/modules/planner/page-template/page-template.service.ts
import { storage } from "@/modules/storage";

const jsonBuffer = Buffer.from(JSON.stringify(dto.documentData), "utf-8");
const relativePath = await storage.save("template", companyUid, entity.uid, jsonBuffer, "json");
// → "template/<companyUid>/<uid>.json"
```

Characteristics:
- The file is a UTF-8 Buffer serialized with `JSON.stringify(dto.documentData)`.
- If `documentData` is passed to `update`, it **overwrites** the same path (no revision management).
- `delete` leaves only a `warn` log if `storage.delete(...)` fails and proceeds with deleting the DB record.

### 6.3 File serving — `StorageController.getFile`

```
GET /storage/:type/:uid
  → authenticate middleware (access_token cookie, auto-renewed with refresh_token on expiry)
  → controller.getFile
     ├── type whitelist validation (font | template)
     ├── uidParamSchema.parse(req.params)
     ├── resolver(type) call → { buffer, mimeType, fileName }
     └── 200 + Content-Type / Content-Disposition / Cache-Control headers
```

The `RESOLVERS` map inside `StorageController` registers `type` → file metadata lookup functions.

| `type` | Resolver | MIME | Disk path |
| --- | --- | --- | --- |
| `font` | `FontInfoService.getFile` | `font/ttf` / `font/otf` | `font/{companyUid}/{uid}.{ext}` |
| `template` | (private) `_getTemplateFile` | `application/json` | `template/{companyUid}/{uid}.json` |

> **Security** — `companyUid` is extracted only from the JWT (`requireUser(req).companyUid`). Since it is never taken from the URL,
> another company's files can never be accessed. Resolvers additionally verify `companyUid`
> (e.g. `FontInfoService.getByUid` returns 404 if `fontInfo.companyUid !== companyUid`).

---

## 7. HTTP Endpoint

For detailed response schemas / status codes, see [`ENDPOINT.md`](./ENDPOINT.md) § Storage.

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/storage/:type/:uid` | `authenticate` | Responds with the stored file binary (`Content-Type: font/ttf` etc.) |

| Status code | Error code | Condition |
| --- | --- | --- |
| `200` | — | File response |
| `400` | `INVALID_STORAGE_TYPE` | Unsupported `type` value |
| `400` | `INVALID_UUID` (Zod) | `uid` is not a UUID |
| `401` | `UNAUTHORIZED` | Both access/refresh tokens missing or invalid |
| `404` | `NOT_FOUND` | Entity does not exist or is owned by another company |
| `404` | `FILE_NOT_FOUND` | DB record exists but the file is missing on disk |
| `500` | — | Other readFile failures etc. |

**Response headers**

```
Content-Type:        font/ttf | font/otf | application/json
Content-Disposition: inline; filename="<originalFileName>"
Cache-Control:       private, max-age=3600
```

---

## 8. Authentication — the `authenticate` middleware

> The `/storage/*` routes use the same `authenticate` middleware as the other API routes.
> The frontend loads storage files with `fetch(..., { credentials: 'include' })`, so when the
> access_token expires it is automatically renewed via the refresh_token cookie (in-flight dedup + grace cache).

Authentication order:
1. `Cookie: access_token=<jwt>` — verified with `verifyAccessToken`. On success, `req.user` is set.
2. If the access_token is invalid/expired, `Cookie: refresh_token=<jwt>` — token rotation via `authService.refresh()`. New access/refresh tokens are reset in the cookies, then `req.user` is set.
3. If both fail, `clearCookie: access_token / refresh_token` + `401 UNAUTHORIZED`.

For the detailed flow, see [`AUTH.md`](./AUTH.md) § 4.2 API request flow.

---

## 9. Implementation Rules (Do / Don't)

### Do

- **Use the singleton** — `import { storage } from "@/modules/storage"`.
- **Store only the `relativePath` key in the DB / responses** — never expose absolute paths externally.
- **Validate extensions in the service layer with an explicit `storage.validateExtension` call** —
  failing before the DB insert keeps transactional integrity intact.
- **Deletion is idempotent** — a missing file still counts as success (`warn` log when `unlink` fails).
- **Always enforce the company boundary in the service** — use the value from `requireUser(req).companyUid` only as a path segment, never take it from the URL.
- **Trace file writes with `logger.log("File saved", { ... })`** — log only `companyUid` / `uid` / `relativePath`. Never file contents / PII.
- **When adding a new file type**, update all three places at once: `PATH_STRATEGIES` + `validateExtension` + `_resolvers` in `StorageController`.

### Don't

- **Do not import domain dependencies into the storage module beyond Prisma / DTO / HttpError.**
  Storage is just a disk adapter.
- **Do not build absolute paths in the controller** — always go through `storage.getPath` / `read` / `delete`.
- **Do not validate extensions in the controller** — the service decides in its domain context (calls `storage.validateExtension`).
- **Do not bypass with `as any` / `unknown` casts** — keep `Buffer` as `Buffer`, `string` as `string`.
- **Do not create directories in the service** — `storage.save` runs `mkdir -p` internally.
- **Do not inject baseDir any way other than `process.env`** — `STORAGE_BASE_DIR` is the single source.
- **Do not log file contents / user tokens / original filenames (possible PII)** —
  log only `uid` and `relativePath`.
- **Do not force an abstraction toward cloud storage (S3 etc.)** — `IStorageProvider` exists, but
  the current implementation is a single `LocalStorageProvider`. To add one, write a new class
  implementing the interface and swap only the `storage` instance in `index.ts`.

---

## 10. Error Handling

| Location | Pattern | Notes |
| --- | --- | --- |
| `validateExtension` | `HttpError(400, ..., "INVALID_EXTENSION")` | Message lists the allowed extensions |
| `save` (unknown fileType) | `HttpError(400, ..., "INVALID_FILE_TYPE")` | Not registered in `PATH_STRATEGIES` |
| `read` (any error) | `HttpError(404, "File not found on storage", "FILE_NOT_FOUND")` | Normalizes every readFile error into a single code |
| `delete` (any error) | `warn` log, then **does not throw** | Idempotent — keeps the caller's DB integrity safe from delete failures |
| `mkdir` / `writeFile` failure | uncaught → global error handler returns `500` | Only system-level problems reach here |

> **Idempotency guarantee** — `delete` is safe to call any number of times.
> `page-template.service.ts`'s `delete` leaves only a `warn` when `storage.delete` fails
> and still deletes the DB row — a missing file must not break domain integrity.

---

## 11. Checklist for Adding a New File Type

Example: to activate the `image` type:

1. **`storage-provider.ts`**
   - [ ] Check whether a `PATH_STRATEGIES.image` entry already exists (currently registered, but `validateExtension` is not implemented).
   - [ ] Add an `image` whitelist branch to `validateExtension` (`IMAGE_EXTENSIONS`).
2. **DB schema** — a separate `Image` model already exists (`schema.prisma`). Check it has the columns you need.
3. **Service** — call `storage.save("image", companyUid, imageUid, buffer, "png")` from the image domain service.
4. **`storage.controller.ts`**
   - [ ] Add an `image` key + resolver to `_resolvers`.
   - [ ] `_validTypes` is generated from the `_resolvers` keys, so no extra work is needed.
5. **Docs** — add image to § 5.3 / § 6 tables / § 7 status codes in this file.
6. **Tests** — verify the `save → getPath → read → delete` roundtrip with `vitest`.
7. **Type check** — confirm `pnpm typecheck` passes.

---

## 12. Operations / Deployment Notes

- **Container deployment** — set `STORAGE_BASE_DIR` to a **volume mount path**. Images cannot be kept stateless, so
  a persistent volume like `/var/lib/publix/storage` is mandatory. Container restarts lose data.
- **Backup** — snapshot the entire `STORAGE_BASE_DIR`. The `font/` / `template/` directories are the core.
  DB and storage are backed up separately.
- **Permissions** — the Node process needs `rwx` on `STORAGE_BASE_DIR`. `mkdir -p` auto-creates the leaf,
  but parent directories must already exist.
- **Disk capacity** — `font` is low volume (dozens per company); `image` spreads across `yyyy/MM/dd` partitions.
  Old images may need a separate cleanup cron.
- **HTTPS** — `secure: true` cookies activate only under `NODE_ENV=production`. Automatically off in local http development.

---

## 13. Related Documents

- [`ENDPOINT.md`](./ENDPOINT.md) § Storage — HTTP response schemas
- [`AUTH.md`](./AUTH.md) § 4.2 API request flow (authenticate middleware) — `/storage/*` uses the same auth flow
- [`ARCHITECTURE.md`](./ARCHITECTURE.md) — module / layer rules, DI patterns
- [`RULES.md`](../../../RULES.md) — TypeScript strict, logger, DTO rules
- [`/AGENTS.md`](../../../AGENTS.md) — package structure, commands