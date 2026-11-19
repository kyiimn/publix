# storage — AGENTS.md

**Package Manager:** pnpm
**Package role:** Shared storage provider, path builders, and date utilities
**Architecture:** Single source of truth for `LocalStorageProvider`, `buildStoragePath`, `buildStorageDir`, `parsePubDateToDate`
**Rules:** Coding standards → root [`RULES.md`](../../../RULES.md)

## STRUCTURE

```
src/
├── types.ts                  # DateSource, FileTypeDef, IStorageProvider interface
├── file-types.ts             # FILE_TYPES registry, StorageType, STORAGE_TYPES, getDateSource
├── path-builder.ts           # buildStoragePath, buildStorageDir, resolveDate, getExtension, StorageDates
├── pub-date.ts               # parsePubDateToDate (YYYYMMDD → Date)
├── providers/
│   ├── local-storage-provider.ts  # LocalStorageProvider (local filesystem)
│   └── index.ts                   # providers barrel
└── index.ts                  # Top-level barrel re-export
```

Future providers (e.g. `S3StorageProvider`) go in `providers/` alongside `local-storage-provider.ts`.

## DATE SOURCE RULES

Each storage type declares a `dateSource` in `FILE_TYPES`. The path builder automatically selects the correct date — callers never decide which date to use.

| Type            | dateSource   | Path pattern                                                      |
|-----------------|--------------|-------------------------------------------------------------------|
| `font`          | `null`       | `font/{companyUid}/{uid}.{ext}`                                   |
| `template`      | `null`       | `template/{companyUid}/{uid}.json`                                |
| `header`        | `null`       | `header/{companyUid}/{uid}.json`                                   |
| `layout`        | `'pubDate'`  | `layout/{companyUid}/{yyyy}/{MM}/{dd}/{uid}.json`                 |
| `ad-layout`     | `'pubDate'`  | `ad-layout/{companyUid}/{yyyy}/{MM}/{dd}/{uid}.json`               |
| `print-control` | `'pubDate'`  | `print-control/{companyUid}/{yyyy}/{MM}/{dd}/{uid}.{version}.json` |
| `proof-print`   | `'createdAt'`| `proof-print/{companyUid}/{yyyy}/{MM}/{dd}/{uid}.json`            |
| `image`         | `'createdAt'`| `image/{companyUid}/{yyyy}/{MM}/{dd}/{uid}.{ver}.{ext}`           |
| `ad`            | `'createdAt'`| `image/{companyUid}/{yyyy}/{MM}/{dd}/{uid}.{ver}.{ext}`           |

Callers pass a `StorageDates` object with whatever dates they have. The builder throws when a required date is missing.

## EXPORTS

```typescript
import {
  LocalStorageProvider,
  buildStoragePath,
  buildStorageDir,
  getExtension,
  resolveDate,
  parsePubDateToDate,
  FILE_TYPES,
  STORAGE_TYPES,
  getDateSource,
} from "@publix/cts-storage";
import type {
  IStorageProvider,
  StorageType,
  StorageDates,
  DateSource,
  FileTypeDef,
} from "@publix/cts-storage";
```

## USAGE

```typescript
// Non-partitioned types — no dates needed
buildStoragePath("font", companyUid, uid, "ttf");
// → "font/c1/f1.ttf"

// pubDate-partitioned types — pass raw YYYYMMDD string
buildStorageDir("layout", companyUid, { pubDate: "20260731" });
// → "layout/c1/2026/07/31"

// createdAt-partitioned types — pass Date object
buildStorageDir("image", companyUid, { createdAt: image.createdAt });
// → "image/c1/2026/07/30"
```

## ERROR MODEL

This package throws plain `Error` (not `HttpError`). Consumers must wrap errors as needed:
- `storage.read()` → `throw new Error("File not found on storage: ...")`
- `storage.validateExtension()` → `throw new Error("Invalid ... extension: ...")`

## COMMANDS

| Purpose | Command | Where |
|---------|---------|-------|
| Type check | `pnpm typecheck` | package dir |
| Test | `pnpm test` | package dir |

## SAFETY & PERMISSIONS

**Autonomous:** read files, `tsc --noEmit`.

**Require approval:** package install/remove, file/directory deletion.

## ENVIRONMENT

- `STORAGE_BASE_DIR` — base directory for local file storage (consumers create the singleton instance)

## GIT CONVENTIONS

Inherits from root `AGENTS.md`. Conventional Commits. Pass `tsc --noEmit` before PR.

## FILE REFERENCES

```
@packages/cts/storage/AGENTS.md     # this file
@../../RULES.md                 # root coding rules (required)
```