# storage — AGENTS.md

**Package Manager:** pnpm
**Package role:** DTP storage provider, path builders, and file-type registry
**Architecture:** Single source of truth for `LocalStorageProvider`, `buildStoragePath`, `buildStorageDir`, `resolveDate`
**Rules:** Coding standards → root [`RULES.md`](../../../RULES.md)

## STRUCTURE

```
src/
├── types.ts                  # DateSource, FileTypeDef, StorageDates, IStorageProvider interface
├── file-types.ts             # FILE_TYPES (5 DTP types), StorageType, STORAGE_TYPES, getDateSource
├── path-builder.ts           # buildStoragePath, buildStorageDir, resolveDate, getExtension
├── providers/
│   ├── local-storage-provider.ts  # LocalStorageProvider (local filesystem)
│   └── index.ts                   # providers barrel
├── storage.test.ts           # path builder + provider contract tests
└── index.ts                  # Top-level barrel re-export
```

## FILE TYPES

| Type | dateSource | Path pattern |
| --- | --- | --- |
| `dtp-doc` | `null` | `doc/{companyUid}/{uid}.json` |
| `dtp-book-pdf` | `'createdAt'` | `book-pdf/{companyUid}/{yyyy}/{MM}/{dd}/{uid}.pdf` |
| `dtp-asset-orig` | `'createdAt'` | `asset-orig/{companyUid}/{yyyy}/{MM}/{dd}/{uid}.{ext}` |
| `dtp-asset-proxy` | `'createdAt'` | `asset-proxy/{companyUid}/{yyyy}/{MM}/{dd}/{uid}.png` |
| `dtp-font` | `null` | `font/{companyUid}/{uid}.{ext}` |

Callers pass a `StorageDates` object with `createdAt`. The builder throws when a required date is missing.

**Storage contract:** DB columns `storageUid`, `origStorageUid`, `proxyStorageUid`, `pdfStorageUid` store the **relative path returned by `save()`** — never rebuild paths from dates later.

## EXPORTS

```typescript
import {
  LocalStorageProvider,
  buildStoragePath,
  buildStorageDir,
  getExtension,
  resolveDate,
  FILE_TYPES,
  STORAGE_TYPES,
  getDateSource,
} from "@publix/dtp-storage";
import type {
  IStorageProvider,
  StorageType,
  StorageDates,
  DateSource,
  FileTypeDef,
} from "@publix/dtp-storage";
```

## USAGE

```typescript
// Non-partitioned types — no dates needed
buildStoragePath("dtp-doc", companyUid, uid, "json");
// → "doc/c1/u1.json"

// createdAt-partitioned types — pass Date object
buildStoragePath("dtp-asset-proxy", companyUid, uid, "png", { createdAt: new Date() });
// → "asset-proxy/c1/2026/12/18/u1.png"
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

**Autonomous:** read files, `tsc --noEmit`, single test file.

**Require approval:** package install/remove, file/directory deletion.

## ENVIRONMENT

- `STORAGE_BASE_DIR` — base directory for local file storage (consumers create the singleton instance)

## GIT CONVENTIONS

Inherits from root `AGENTS.md`. Conventional Commits. Pass `tsc --noEmit` before PR.

## FILE REFERENCES

```
@packages/dtp/storage/AGENTS.md     # this file
@../../RULES.md                     # root coding rules (required)
```
