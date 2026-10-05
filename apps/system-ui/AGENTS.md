# system-ui — AGENTS.md

**Stack:** TypeScript (strict) · React 19+ · Vite 8 · @publix/ui (shadcn/ui) · Tailwind 4 · TanStack Router (file-based) · Zod 4
**Package Manager:** pnpm
**UI:** [@publix/ui](../../packages/ui) — shared shadcn/ui component package (Base UI backend)
**Docs:** root [`RULES.md`](../../RULES.md) · [`ARCHITECTURE.md`](./ARCHITECTURE.md)

---

## COMMANDS

| Purpose          | Command                                      |
| ---------------- | -------------------------------------------- |
| Type check       | `pnpm tsc --noEmit`                          |
| Test             | `pnpm vitest run`                            |
| Dev              | `pnpm dev`                                   |
| Build            | `pnpm build` — **explicit request only**      |
| Add shadcn comp  | Run CLI in `packages/ui`: `npx shadcn@latest add <component>` |

## PERMISSIONS

Auto: read files · tsc · vitest (single file)
> shadcn CLI commands run in `packages/ui`, not here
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
@ARCHITECTURE.md        # component structure, data flow, shadcn/ui patterns
```

| Task                        | Anchor                              |
| -------------------------- | ------------------------------------ |
| Write code                 | `../../RULES.md#code-standards`      |
| Adding/using UI components | `../../RULES.md#ui` (`packages/ui/RULES.md`) |
| Frontend structure / shadcn| `ARCHITECTURE.md`                   |
| Using the logger            | `../../RULES.md#logger`             |
| DTO / API types             | `../../RULES.md#dto`                |
| BigInt JSON                 | `../../RULES.md#bigint-json`       |
| API contract compliance     | `../../RULES.md#contract-compliance`|
| Env vars                    | `.env.example`                      |

## SHADCN/UI NOTES

- **@publix/ui** — shared shadcn/ui package (Base UI backend) in `packages/ui`; import all UI components, data-table, hooks, and `cn()` from `@publix/ui`
- Never modify @publix/ui components directly in app code — wrap instead
- `cn()` is re-exported from `src/lib/utils.ts` for backward compatibility
- **This app has no `components.json`** — the shadcn CLI runs only in `packages/ui`. To add components or change the theme, run the CLI there (`npx shadcn@latest add ...` / `npx shadcn@latest apply --preset <code> --only theme`)
- Tailwind 4 theming comes from `packages/ui/src/theme.css` — imported by `src/index.css` along with `@source "../../../packages/ui/src"` (both required)
- Do not declare `:root`/`.dark` design tokens in this app's CSS — `theme.css` is the single source
- Dark mode via `.dark` class on `<html>` element (CSS custom properties switch automatically)

## STATE MANAGEMENT

### Route Search Memory

- **`RouteSearchMemoryProvider`** (`src/contexts/route-search-memory-context.tsx`) — mounted in `__root.tsx`, remembers each route's last URL search params so navigating away and back restores the previous search/pagination state.
- **`useSaveRouteSearch()`** — call once at the top of every route page component to auto-save current search params:
  ```tsx
  function MyPage(): React.ReactElement {
    useSaveRouteSearch();
    const { search, page, limit } = Route.useSearch();
    // ...
  }
  ```
- **`useRouteSearchMemory()`** — use `getSearch(pathname)` to read a route's saved search (used by `AppShell` to inject saved search into sidebar links).
- **AppShell integration** — `AppShell` reads saved search via `getSearch(item.to)` and passes it as `search` to `<Link>`. Routes with special params (e.g. `companyUid`) merge them on top of saved search.
- **New pages** — add `useSaveRouteSearch()` at the top of the page component. No other setup needed.