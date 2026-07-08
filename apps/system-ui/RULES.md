# system-ui — RULES.md

> Load only the section you need. Do not read the whole file.
> Sections: [#frontend](#frontend) · [#shadcn](#shadcn) · [#tanstack-router](#tanstack-router) · [#logger](#logger) · [#bigint-json](#bigint-json)

> **Root rules take precedence.** Always load [`../../RULES.md#code-standards`](../../RULES.md#code-standards) before coding.

---

## FRONTEND {#frontend}

### Components

- kebab-case file names (per root RULES.md): `user-dialog.tsx`, `data-table.tsx`
- PascalCase component names: `UserDialog`, `DataTable`
- `type Props = { ... }` at file top — never `interface` for component props (root RULES.md uses I-prefix for interfaces, but React component props use `type`)
- One named export per file
- Co-locate test files: `component-name.test.tsx` next to `component-name.tsx`

### Hooks

- `use` prefix camelCase: `useAuth`, `useSystemUsers`
- No `useEffect` for data fetching — use TanStack Router loaders or SWR-like patterns
- React 19: prefer `useActionState`, `useFormStatus`

### Styling (shadcn/ui + Tailwind 4)

- Use shadcn/ui components as the primary building blocks
- Style overrides via `className` with Tailwind utilities and `cn()` for merging — never `!important`
- For custom layouts, use Tailwind utility classes (`flex`, `grid`, `gap-*`, etc.)
- Only build custom components when shadcn/ui doesn't provide a suitable component

### Font (Wanted Sans Variable)

`src/index.css`: loads Wanted Sans Variable via `@font-face` and sets as default body font.

### Zod 4

- Import from `zod` — Zod 4 API is mostly compatible but check docs for breaking changes
- Use `z.infer<typeof Schema>` for types — never hand-write duplicate interfaces
- Validate form inputs and API responses with Zod schemas

---

## SHADCN/UI {#shadcn}

### Adding Components

```bash
npx shadcn@latest add button
npx shadcn@latest add dialog
npx shadcn@latest add sidebar

# View all available components
npx shadcn@latest add
```

### Imports

```tsx
// Component imports — named import from local ui directory
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogTrigger } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
```

### Styling with Tailwind CSS

```tsx
import { cn } from '@/lib/utils';

// Use cn() for conditional class merging
<div className={cn('flex items-center gap-2', isActive && 'bg-primary text-primary-foreground')}>
  <Button variant="default">Save</Button>
</div>
```

### Theme & Dark Mode

- CSS variables defined in `src/index.css` (`:root` and `.dark` selectors)
- Dark mode toggled via `.dark` class on `<html>` element
- Tailwind 4 with `tw-animate-css` for animations

### Component Location

- shadcn/ui components: `src/components/ui/` — managed by `npx shadcn@latest add`
- Custom components: `src/components/` (e.g., `src/components/data-table/`, `src/components/layout/`)
- Do not manually edit files in `src/components/ui/` unless you swizzle (deep-customize) them

### Icons

Uses `lucide-react` for icons (configured in `components.json`).

```tsx
import { Building2, Users, Landmark } from 'lucide-react';
```

---

## TANSTACK ROUTER {#tanstack-router}

- Routes: files under `src/routes/` · root `__root.tsx` · index `index.tsx` · dynamic `$param.tsx`
- `routeTree.gen.ts` is auto-generated — **never edit manually**
- Navigate: `<Link>` or `useNavigate()` · no `window.location`
- Use route `loader` for data fetching — no `useEffect` fetch patterns
- The `/system` base path is configured in `vite.config.ts` via `base: '/system'`

### Route File Convention

```
src/routes/
├── __root.tsx           # Root layout with sidebar provider
├── index.tsx            # /system → redirect to dashboard
├── dashboard.tsx        # /system/dashboard
├── users/
│   ├── index.tsx        # /system/users
│   └── $userId.tsx      # /system/users/:userId
└── settings.tsx         # /system/settings
```

---

## LOGGER {#logger}

All packages in this monorepo share the logger from `@paper-gen/core`.

### Import

```typescript
// Named logger — recommended for hooks, API clients, and route loaders
import { createLogger } from '@paper-gen/core';
const logger = createLogger('SystemUI');

// Default logger — for simple one-off files
import { logger } from '@paper-gen/core';
```

### Levels

| Level | When to use |
|-------|-------------|
| `debug` | Component state, fetch payloads, tracing — **suppressed in production** |
| `log` | Normal events (route change, form submit, data loaded) |
| `warn` | Unexpected but recoverable situation (stale cache, fallback render) |
| `error` | Fetch failure, unhandled exception, broken invariant |

### Do / Don't

- **Do** use logger in API client functions, route loaders, and custom hooks
- **Do** pass structured data as the second argument instead of string interpolation
- **Don't** use `console.log`, `console.warn`, or `console.error` in application code
- **Don't** log sensitive data (tokens, PII, form passwords) at any level
- **Don't** add logger calls inside render functions or JSX — use event handlers instead

---

## BIGINT JSON {#bigint-json}

> Apply when any API endpoint returns Prisma `BigInt` fields.

All BigInt ↔ JSON serialization must go through `bigintJson` from `@paper-gen/core`.

### Import

```typescript
import { bigintJson } from '@paper-gen/core';
import { bigintFetch } from '@/lib/bigint-fetch';
```

### Do / Don't

- **Do** use `bigintFetch()` for all API calls to endpoints that return BigInt fields
- **Do** use `bigintJson.stringify` when building request bodies that contain `bigint`
- **Don't** use native `fetch` + `response.json()` for endpoints that return BigInt fields
- **Don't** cast `bigint` to `Number` — values > 2^53 − 1 lose precision silently