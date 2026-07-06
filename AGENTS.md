# paper-gen — AGENTS.md

**Stack:** TypeScript (strict) · pnpm workspaces
**Package Manager:** pnpm
**Rules:** [`RULES.md`](./RULES.md)

---

## PROJECT STRUCTURE

```
paper-gen/
├── apps/                    # Deployable apps (each has its own AGENTS.md)
├── packages/
│   ├── core/                # Shared configs and libraries
│   │   ├── tsconfig/        # Base tsconfig variants (base, app, react-lib)
│   │   ├── eslint/          # ESLint flat config variants (base, react, node)
│   │   └── src/             # Shared types/utils entry point
│   └── dto/                 # Shared DTOs, Zod schemas, and API type definitions (single source of truth)
│       └── src/             # DTO interfaces, Zod schemas, request/response types, enums
├── AGENTS.md
├── RULES.md
├── pnpm-workspace.yaml
├── package.json
└── tsconfig.json
```

Import via package name. Never use relative paths across package boundaries.

```jsonc
// Each package's tsconfig.json
{ "extends": "@paper-gen/core/tsconfig/app.json" }
```

```javascript
// Each package's eslint.config.js
import base from '@paper-gen/core/eslint/node.js';

export default [
  ...base,
  {
    // projectService must point to THIS package's tsconfig.json.
    files: ["**/*.ts"],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },
  {
    // Config files at package root (vitest.config.ts, vite.config.ts, etc.)
    // are outside tsconfig include — exclude them to prevent projectService errors.
    ignores: ["dist/", "eslint.config.js", "vitest.config.ts", "vite.config.ts"],
  },
];
```

---

## COMMANDS

| Task          | Command                    | Where                 |
| ------------- | -------------------------- | --------------------- |
| Type check    | `pnpm tsc --noEmit`        | package dir           |
| Test (single) | `pnpm vitest run {path}`   | package dir           |
| Test (all)    | `pnpm vitest run`          | root                  |
| Lint          | `pnpm eslint --fix {path}` | root                  |
| Build         | `pnpm build`               | explicit request only |

Type-check and test: run autonomously after implementation. Build/deploy: require user approval.

---

## SAFETY & PERMISSIONS

**Autonomous:** read files, `tsc --noEmit`, `eslint`, `prettier`, single test file.

**Require approval:** `pnpm add/remove`, `git push`, branch/PR creation, file/directory deletion, full build/deploy.

---

## GIT CONVENTIONS

- Branch: `feature/{task}` · `fix/{issue}` · `chore/{task}`
- Commits: Conventional Commits (`feat:` `fix:` `chore:` `docs:` `refactor:` `test:`)
- Pass `tsc --noEmit` and lint before PR.

---

## FILE REFERENCES

Load `RULES.md` before running `/start-work`. Never start without it.

```
@AGENTS.md   # this file
@RULES.md    # coding rules (required)
```

Load only the relevant section anchor:

| When                 | Section                                  |
| -------------------- | ---------------------------------------- |
| Writing/editing code | `RULES.md#code-standards`                |
| Using the logger     | `RULES.md#logger`                        |
| DTO / API types      | `RULES.md#dto`                           |
| Implementing API     | `RULES.md#contract-compliance`           |
| API structure/layers | package `ARCHITECTURE.md`                |
| Frontend structure   | package `ARCHITECTURE.md`                |
| CLI structure        | package `ARCHITECTURE.md`                |
| DB schema            | `prisma/schema.prisma`                   |
| Env vars             | `.env.example`                           |