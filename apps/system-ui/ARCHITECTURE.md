# system-ui — ARCHITECTURE.md

**Stack:** TypeScript (strict) · React 19+ · Vite 8 · shadcn/ui · Tailwind 4 · TanStack Router (file-based) · Zod 4
**Package Manager:** pnpm (workspace)
**UI Framework:** [shadcn/ui](https://ui.shadcn.com/) — copy-paste components with Radix UI + Tailwind CSS

---

## Project Structure

```
system-ui/
├── src/
│   ├── components/
│   │   ├── ui/                 # shadcn/ui components (button, dialog, sidebar, etc.)
│   │   ├── data-table/        # Data table with pagination, column header, view options
│   │   └── layout/            # App shell, sidebar, header, etc.
│   ├── routes/
│   │   ├── __root.tsx          # Root layout with Theme provider
│   │   ├── index.tsx           # /system → redirect to dashboard
│   │   ├── dashboard.tsx       # /system/dashboard
│   │   ├── users/
│   │   │   ├── index.tsx       # /system/users
│   │   │   └── $userId.tsx    # /system/users/:userId
│   │   └── settings.tsx       # /system/settings
│   ├── hooks/
│   ├── lib/
│   │   └── api.ts             # API client (fetchApi + ApiError)
│   ├── stores/
│   └── types/
│       └── index.ts            # Re-exports from @paper-gen/dto
├── public/
├── AGENTS.md · RULES.md · ARCHITECTURE.md
├── package.json · tsconfig.json · vite.config.ts · eslint.config.js
```

---

## Key Files

| Role | Path |
|------|------|
| App entry | `src/main.tsx` |
| Root layout | `src/routes/__root.tsx` (Theme + RouterProvider) |
| Route tree (generated) | `src/routeTree.gen.ts` |
| API client | `src/lib/api.ts` |
| State | `src/stores/` |
| Shared types | `src/types/index.ts` (re-exports from `@paper-gen/dto`) |
| Tailwind utilities | `src/lib/utils.ts` (cn utility for class merging) |

---

## Data Flow

```
User action
  → TanStack Router (file-based routes)
    → Route loader (data fetching)
      → API client (src/lib/api.ts)
        → Backend (VITE_API_ORIGIN || same-origin)
    → Component renders with loader data
      → shadcn/ui components (Radix UI + Tailwind CSS)
        → State update (stores / forms)
```

---

## shadcn/ui Component Usage Patterns

### Adding Components

```bash
# Add a component from shadcn registry
npx shadcn@latest add button
npx shadcn@latest add dialog

# View available components
npx shadcn@latest add
```

### Importing Components

```tsx
// Import from local ui directory (shadcn copy-paste pattern)
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogTrigger } from '@/components/ui/dialog';
```

### Styling with Tailwind CSS

```tsx
// Use cn() utility for conditional class merging
import { cn } from '@/lib/utils';

<div className={cn('flex items-center gap-2', isActive && 'bg-primary text-primary-foreground')}>
  <Button variant="default">Save</Button>
</div>
```

### Form Pattern

```tsx
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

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
| Logger | `@paper-gen/core` | `import { createLogger, logger } from '@paper-gen/core'` |
| DTO / Schemas | `@paper-gen/dto` | `import { UserSchema, type IUserResponse } from '@paper-gen/dto'` |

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