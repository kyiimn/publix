# system-ui — AGENTS.md

**Stack:** TypeScript (strict) · React 19+ · Vite 8 · shadcn/ui · Tailwind 4 · TanStack Router (file-based) · Zod 4
**Package Manager:** pnpm
**UI:** [shadcn/ui](https://ui.shadcn.com/) — copy-paste components with Radix UI + Tailwind CSS
**Docs:** root [`RULES.md`](../../RULES.md) · [`ARCHITECTURE.md`](./ARCHITECTURE.md)

---

## COMMANDS

| Purpose          | Command                                      |
| ---------------- | -------------------------------------------- |
| Type check       | `pnpm tsc --noEmit`                          |
| Test             | `pnpm vitest run`                            |
| Dev              | `pnpm dev`                                   |
| Build            | `pnpm build` — **explicit request only**      |
| Add shadcn comp  | `npx shadcn@latest add <Component>`          |

## PERMISSIONS

Auto: read files · tsc · vitest (single file) · `npx shadcn@latest add`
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
| Frontend structure / shadcn| `ARCHITECTURE.md`                   |
| Using the logger            | `../../RULES.md#logger`             |
| DTO / API types             | `../../RULES.md#dto`                |
| BigInt JSON                 | `../../RULES.md#bigint-json`       |
| API contract compliance     | `../../RULES.md#contract-compliance`|
| Env vars                    | `.env.example`                      |

## SHADCN/UI NOTES

- **shadcn/ui** — copy-paste components built on Radix UI primitives + Tailwind CSS
- Components live in `src/components/ui/` — added via `npx shadcn@latest add <Component>`
- Use `cn()` from `src/lib/utils.ts` for conditional class merging (clsx + tailwind-merge)
- Tailwind 4 with CSS variables for theming (see `src/index.css` for CSS variable definitions)
- Dark mode via `.dark` class on `<html>` element (CSS custom properties switch automatically)
- Base UI (`@base-ui/react`) is used for unstyled primitives where shadcn doesn't cover needs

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