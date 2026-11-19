# cts/system — ARCHITECTURE.md

**Stack:** TypeScript (strict) · React 19+ · Vite 8 · shadcn/ui · Tailwind 4 · TanStack Router (file-based) · Zod 4
**Package Manager:** pnpm (workspace)
**UI Framework:** [@publix/ui](../../../packages/ui) — shared shadcn/ui package (Base UI backend); this app has no local `components/ui/` and no `components.json` — the shadcn CLI runs in `packages/ui`

---

## Project Structure

```
cts/system/
├── src/
│   ├── components/
│   │   └── (removed)           # UI components live in @publix/ui
│   │   ├── data-table/        # Data table with pagination, column header, view options
│   │   └── layout/            # App shell, sidebar, header, etc.
│   ├── routes/
│   │   ├── __root.tsx          # Root layout with Theme provider
│   │   ├── index.tsx           # /system → redirect to dashboard
│   │   ├── company/
│   │   ├── dept/
│   │   ├── media/
│   │   ├── printer-driver/
│   │   └── user/
├── public/
├── AGENTS.md · RULES.md · ARCHITECTURE.md
├── package.json · tsconfig.json · vite.config.ts · eslint.config.js
```

---

## Key Files

| Role | Path |
|------|------|
| App entry | `src/main.tsx` (calls `configureApi`) |
| Root layout | `src/routes/__root.tsx` (Theme + RouterProvider) |
| Route tree (generated) | `src/routeTree.gen.ts` |
| API primitives | `@publix/core` (`fetchApi`, `ApiError`, `buildQueryString`, `getErrorMessage`) |

---

## Data Flow

```
User action
  → TanStack Router (file-based routes)
    → Route loader (data fetching)
      → API primitives (@publix/core fetchApi)
        → Backend (VITE_API_ORIGIN || same-origin)
    → Component renders with loader data
      → @publix/ui components (Base UI + Tailwind CSS)
        → State update (stores / forms)
```

---

## @publix/ui Component Usage Patterns

### Adding Components

Components live in `packages/ui` (the shared `@publix/ui` package).
Add new components there, then re-export from `packages/ui/src/index.ts`.

### Importing Components

```tsx
// Import from the shared @publix/ui package
import { Button } from '@publix/ui';
import { Dialog, DialogContent, DialogTrigger } from '@publix/ui';
```

### Styling with Tailwind CSS

```tsx
// Use cn() utility for conditional class merging
import { cn } from '@publix/ui';

<div className={cn('flex items-center gap-2', isActive && 'bg-primary text-primary-foreground')}>
  <Button variant="default">Save</Button>
</div>
```

### Form Pattern

```tsx
import { Button, Input, Label } from '@publix/ui';

const handleSubmit = (e: React.FormEvent): void => { /* ... */ };

<form onSubmit={handleSubmit}>
  <div className="space-y-4">
    <Label htmlFor="email">Email</Label>
    <Input id="email" name="email" type="email" />
    <Button type="submit">Submit</Button>
  </div>
</form>
```

---

## Monorepo Integration

| Concern | Package | Import |
|---------|---------|--------|
| Logger | `@publix/core` | `import { createLogger, logger } from '@publix/core'` |
| DTO / Schemas | `@publix/cts-dto` | `import { UserSchema, type IUserResponse } from '@publix/cts-dto'` |
| API client | `@publix/core` | `import { fetchApi, ApiError, buildQueryString, getErrorMessage } from '@publix/core'` |

---

## Directory Barrels

Every component directory exposes an `index.ts` barrel as its single import entry point
(`RULES.md#barrels`). Import the barrel, not deep files: `import { UserDialog } from '@/components/user'`.
A barrel re-exports **only its own local modules**; never re-export a symbol a regular file merely
imported (no pass-through shims).

---

## Decisions Log

| Date | Decision | Reason |
|------|----------|--------|
| 2026-07-07 | Initial setup | /init-ts-react |
| 2026-07-08 | Switch to shadcn/ui + Tailwind 4 | User requirement — shadcn/ui provides copy-paste components with Radix UI primitives |
| 2026-07-07 | TanStack Router (file-based) | Admin UI needs multi-page routing at /system |
| 2026-07-07 | TypeScript 7 RC | User requirement — aligned with root package.json |
| 2026-07-07 | Vite 8 | User requirement — aligned with root package.json |
| 2026-07-07 | Zod 4 | User requirement |
| 2026-07-07 | Tailwind 4 + tw-animate-css | shadcn/ui's native styling engine with CSS variables |