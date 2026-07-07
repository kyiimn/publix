# system-ui — AGENTS.md

**Stack:** TypeScript (strict) · React 19+ · Vite 8 · Astryx · TanStack Router (file-based) · Zod 4
**Package Manager:** pnpm
**UI:** [Astryx](https://astryx.atmeta.com/) — Meta's design system (160+ components, StyleX-based, NOT shadcn/ui)
**Docs:** root [`RULES.md`](../../RULES.md) · [`ARCHITECTURE.md`](./ARCHITECTURE.md)

---

## COMMANDS

| Purpose          | Command                                      |
| ---------------- | -------------------------------------------- |
| Type check       | `pnpm tsc --noEmit`                          |
| Test             | `pnpm vitest run`                            |
| Dev              | `pnpm dev`                                   |
| Build            | `pnpm build` — **explicit request only**      |
| Swizzle Astryx   | `npx astryx swizzle <Component>`             |
| Astryx doctor    | `npx astryx doctor`                          |

## PERMISSIONS

Auto: read files · tsc · vitest (single file) · `astryx swizzle/doctor`
Approval required: `pnpm add/remove` · git push · delete files · build · `.env`

## GIT

Inherits from root `AGENTS.md`. Conventional Commits. Pass `tsc --noEmit` before PR.

> **Note:** ESLint is not configured — `typescript-eslint` does not yet support TypeScript 7 RC.
> Type checking via `tsc --noEmit` enforces strict rules (no-any, explicit returns, etc.).

## FILE REFERENCES

Load root `RULES.md` before any task. Load only the needed anchor.

```
@AGENTS.md              # this file
@../../RULES.md         # root coding rules (required)
@ARCHITECTURE.md        # component structure, data flow, Astryx catalog
```

| Task                        | Anchor                              |
| -------------------------- | ------------------------------------ |
| Write code                 | `../../RULES.md#code-standards`      |
| Frontend structure / Astryx| `ARCHITECTURE.md`                   |
| Using the logger            | `../../RULES.md#logger`             |
| DTO / API types             | `../../RULES.md#dto`                |
| BigInt JSON                 | `../../RULES.md#bigint-json`       |
| API contract compliance     | `../../RULES.md#contract-compliance`|
| Env vars                    | `.env.example`                      |

## ASTRYX NOTES

- **NOT shadcn/ui** — this project uses [Astryx](https://astryx.atmeta.com/) (Meta's design system)
- Import components directly from npm: `import { Button } from '@astryxdesign/core/Button'`
- No `components.json` or code-generation config needed
- Wrap app in `<Theme theme={neutralTheme}>` from `@astryxdesign/theme-neutral`
- Use `xstyle` prop (StyleX) for typed style overrides on Astryx components
- Use `npx astryx swizzle <Component>` only when deep customization is needed (copies source locally)
- Astryx has 160+ components — always check the catalog before building custom UI
- Dark mode is built-in: `<Theme theme={neutralTheme} mode="system">`