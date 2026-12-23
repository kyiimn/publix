# ui — AGENTS.md

**Package:** `@publix/ui`
**Package Manager:** pnpm
**Package role:** Shared UI framework — shadcn/ui components (Base UI backend), TanStack Table data-table, shared hooks, and UI utilities
**Architecture:** Single source of truth for ALL UI components used by `apps/cts/layout` and `apps/cts/system`
**Rules:** Coding standards → root [`RULES.md`](../../RULES.md) · Package rules → [`RULES.md`](./RULES.md)

---

## SINGLE SOURCE OF TRUTH (MANDATORY)

**Every UI component lives in this package.** Apps (`apps/cts/layout`, `apps/cts/system`) MUST NOT define their own `components/ui/` directory or copy components locally. When a new UI component is needed — button variants, dialogs, pickers, inputs — it is added HERE and imported from `@publix/ui`.

- ✅ New component → `packages/ui/src/components/ui/<name>.tsx` → re-export in `src/index.ts` → `import { X } from '@publix/ui'`
- ❌ Never create `apps/*/src/components/ui/<name>.tsx`
- ❌ Never duplicate an existing package component inside an app
- App-local components (domain dialogs, column defs, panels) stay in the app — they *use* `@publix/ui`, they don't re-implement it.

If a component is needed by only one app today, it still goes here if it is a generic UI primitive. App-specific composite components (e.g. `user-dialog.tsx`) are NOT package material.

## STRUCTURE

```
package.json            # main: ./src/index.ts (TS source, no build step)
components.json         # shadcn CLI config — lives HERE, never in an app
tsconfig.json           # extends @publix/core/tsconfig/react-lib.json + DOM libs + @/* paths
vite.config.ts          # framework marker for tooling (shadcn CLI); no build runs from it
src/
├── index.ts                # Barrel: re-exports everything — the only public surface
├── theme.css               # Design tokens + framework CSS imports — the ONLY token source
├── components/
│   ├── ui/                  # 44 shadcn/ui components (Base UI @base-ui/react backend)
│   │   ├── alert.tsx        # status banner (status-aware variants)
│   │   ├── alert-dialog.tsx
│   │   ├── badge.tsx        # status chip (status-aware variants)
│   │   ├── button.tsx
│   │   ├── select.tsx       # hiddenArrow, title props (layout-ui superset)
│   │   ├── sidebar.tsx      # uses hooks/use-mobile
│   │   └── ...
│   └── data-table/          # TanStack Table components (DataTable, pagination, column header, view options)
├── hooks/
│   ├── use-mobile.tsx       # useIsMobile (768px breakpoint)
│   └── use-debounced-search.ts
└── lib/
    ├── utils.ts             # cn() — clsx + tailwind-merge
    └── cmyk-to-rgb.ts       # CMYK(0-255) ↔ RGB(0-255) conversion
```

## SHADCN CLI (MANDATORY LOCATION)

**The shadcn CLI runs in this package only.** `components.json` lives here and `src/theme.css` is the single source of design tokens.

- Add a component: `npx shadcn@latest add <component>` **from `packages/ui`**
- Change the theme/preset: `npx shadcn@latest apply --preset <code> --only theme` **from `packages/ui`**
- Apps MUST NOT have their own `components.json`, and MUST NOT run shadcn CLI commands — an app-level config would fight the shared package source of truth.

**Theme changes flow one way:**

```
shadcn apply --preset <code> --only theme   (in packages/ui)
        ↓ rewrites
packages/ui/src/theme.css   (:root / .dark / @theme inline)
        ↓ imported by every app
apps/*/src/index.css        (@import ".../packages/ui/src/theme.css")
```

**Never hand-edit `:root`/`.dark` token blocks in an app** — they are duplicates of `theme.css` and will silently diverge. App-specific custom tokens still go in the app's own `index.css`, but never re-declare a token that `theme.css` already defines.

### CLI detection requirements (why vite.config.ts exists)

The shadcn CLI needs, in `packages/ui`: a `components.json`, a `vite.config.*` file (framework detection), a CSS file with `@import "tailwindcss"` (`src/theme.css`), `tailwindcss` in `package.json`, and a `@/*` path alias in `tsconfig.json`. All are present — do not delete them.

### Component re-install warning

`npx shadcn@latest apply` **without** `--only theme` re-installs every detected component from the registry, overwriting package customizations (e.g. `Select`'s `hiddenArrow`, `ContextMenu`'s `openOnHover`). Use `--only theme` for preset/theme changes. If a component re-install is ever needed, diff and re-apply package customizations afterward.

## EXPORTS

```typescript
// All components, data-table, hooks, and utilities from one barrel
import { Button, Select, Dialog, DataTable, cn, useIsMobile, cmykToHex } from '@publix/ui';
```

## COMMANDS

| Purpose     | Command             | Where        |
| ----------- | ------------------- | ------------ |
| Type check  | `pnpm typecheck`    | package dir  |
| Test        | `pnpm test`         | package dir  |

No build step — the package is consumed as TypeScript source via `main: ./src/index.ts` (Vite compiles it).

## DEPENDENCY POLICY

- Runtime deps of components (e.g. `@base-ui/react`, `cmdk`, `react-day-picker`, `@tanstack/react-table`) are declared in **this** package.
- Apps do NOT need to declare those deps for the package to work — but if app code imports them **directly**, the app declares its own dependency.
- `react`/`react-dom` are peerDependencies — the app provides them.
- New runtime dependency for a component → add it HERE (requires user approval per root rules), and it must not leak into app package.json unless directly imported there.

## TAILWIND SOURCE SCANNING (CRITICAL)

The package ships TS source, so Tailwind 4 must be told to scan it. Each consuming app's `index.css` MUST contain:

```css
@source "../../../packages/ui/src";
```

**Removing this directive silently drops ALL package component styles** — the app compiles and runs, but components render unstyled. If a class used in this package is missing from an app's built CSS, check this directive first.

## THEME TOKENS & FRAMEWORK CSS (CRITICAL)

`src/theme.css` owns all design tokens (`:root`, `.dark`, `@theme inline`) **and the framework CSS imports** (`tailwindcss`, `shadcn/tailwind.css`, `tw-animate-css`). Apps import it as their single CSS entry:

```css
/* app src/index.css — REQUIRED; do NOT import tailwindcss/shadcn/tw-animate separately */
@import "../../../packages/ui/src/theme.css";
```

Apps must not re-declare tokens that `theme.css` defines, and must not keep their own `@import "tailwindcss"` — everything flows from `theme.css`. `shadcn` and `tw-animate-css` are dependencies of **this package** (theme.css imports them), so apps don't declare them. Current preset: **lyra style · stone base color · cyan theme** (applied via `shadcn apply --preset b38UEsFaS --only theme`).

## SAFETY & PERMISSIONS

**Autonomous:** read files, `pnpm tsc --noEmit`, single test file.

**Require approval:** `pnpm add/remove`, file/directory deletion, component public API changes (prop removals/renames) — they affect every app at once.

## CHANGE PROTOCOL

1. Add/modify components under `src/components/ui/`
2. Re-export new symbols from `src/index.ts` (check for name collisions first)
3. Run `pnpm tsc --noEmit` here, then in every consuming app
4. Run app tests + visual check (dev server) for interactive components
5. Update the doc references in root `AGENTS.md` when adding whole new component categories

## FILE REFERENCES

```
@AGENTS.md           # this file
@RULES.md            # package-level rules (component authoring rules)
@../../RULES.md      # root coding rules (required)
```

| Task                    | Anchor                                   |
| ----------------------- | ---------------------------------------- |
| Writing/editing code    | `../../RULES.md#code-standards`          |
| Adding a UI component   | [`RULES.md#add-component`](./RULES.md)   |
| Density scale (two-tier) | [`RULES.md#density`](./RULES.md)         |
| Changing the theme      | `AGENTS.md` → "SHADCN CLI"               |
| z-index policy          | `../../RULES.md#z-index`                 |
| Select label display    | `../../RULES.md#select`                  |
| Logger                  | `../../RULES.md#logger`                  |
| Detailed UI standards   | `../../DESIGNS.md` (repo root)           |