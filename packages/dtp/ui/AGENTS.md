# dtp-ui — AGENTS.md

**Package:** `@publix/dtp-ui`
**Package Manager:** pnpm
**Package role:** Shared DTP admin UI composites — the department and user CRUD dialogs, their table column definitions, and the shared formatting/error helpers.
**Rules:** Coding standards → root [`RULES.md`](../../RULES.md)

## ROLE

Holds the DTP admin CRUD composites that are duplicated between `apps/dtp/layout` (company self-service admin) and `apps/dtp/system` (system bootstrap console): the dept/user dialogs and their columns, plus `formatDate`/`formatDateTime`/`resolveSubmitError`/`formatCompanyRole`.

It consumes `@publix/ui` (shadcn/ui primitives and TanStack Table re-exports) and `@publix/dtp-dto` (shared DTO types). The dialogs are API-agnostic: all fetch calls are injected via callbacks (`onLoadData`, `onLoadDeptList`, `onSubmit`, `onDelete`) passed from each app's route.

Behavioral differences between the two apps are parameterized via props (e.g. `sortMode`, `defaultRole`, `canManageAdmin`, `companyName`, `companyUid`, `deleteWarning`, `createDescription`, `nameFieldId`, `emailBeforeDept`, `showIsUseSeparator`). Do not collapse these into a single `variant` or silently unify them.

## STRUCTURE

```
package.json         # main: ./src/index.ts (TS source, no build step)
tsconfig.json        # extends @publix/core/tsconfig/react-lib.json
src/
├── index.ts              # Barrel: re-exports everything — the only public surface
├── lib/
│   ├── format-date.ts         # formatDate (ko-KR), formatDateTime (YYYY-MM-DD HH:mm)
│   ├── resolve-submit-error.ts# 422 field-error → single user-facing message
│   ├── format-company-role.ts # CompanyRole → Korean label
│   └── index.ts
└── components/
    ├── dept/
    │   ├── dept-dialog.tsx   # create/edit dialog (parameterized sortMode/companyName/…)
    │   ├── dept-columns.tsx  # deptColumns
    │   └── index.ts
    └── user/
        ├── user-dialog.tsx   # create/edit dialog (parameterized defaultRole/…)
        ├── user-columns.tsx  # userColumns + formatCompanyRole re-export
        └── index.ts
```

Relative imports inside the package only; external UI imports come from the `@publix/ui` barrel. The `columns` exports are named `deptColumns` / `userColumns` to avoid a barrel name collision.

## COMMANDS

| Purpose     | Command             | Where        |
| ----------- | ------------------- | ------------ |
| Type check  | `pnpm typecheck`    | package dir  |
| Test        | `pnpm test`         | package dir  |

No build step — the package is consumed as TypeScript source via `main: ./src/index.ts` (Vite compiles it). Tests are pure Node tests (no jsdom); component behavior tests live in `apps/dtp/system` where the jsdom + testing-library setup already exists.
