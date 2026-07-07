# system-ui — ARCHITECTURE.md

**Stack:** TypeScript (strict) · React 19+ · Vite 8 · Astryx · TanStack Router (file-based) · Zod 4
**Package Manager:** pnpm (workspace)
**UI Framework:** [Astryx](https://astryx.atmeta.com/) — Meta's design system (160+ components, StyleX-based)

---

## Project Structure

```
system-ui/
├── src/
│   ├── components/
│   │   ├── astryx/            # Swizzled (deep-customized) Astryx components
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
│   │   ├── api.ts             # API client (bigintFetch wrapper)
│   │   └── bigint-fetch.ts    # BigInt-safe fetch utility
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
| StyleX utilities | `src/lib/styles.ts` (shared `stylex.create` tokens) |

---

## Data Flow

```
User action
  → TanStack Router (file-based routes)
    → Route loader (data fetching)
      → API client (src/lib/api.ts)
        → Backend (/system/api)
    → Component renders with loader data
      → Astryx UI components
        → State update (stores / forms)
```

---

## Astryx Component Usage Patterns

### Theme Wrapper (required)

```tsx
import { Theme } from '@astryxdesign/core/theme';
import { neutralTheme } from '@astryxdesign/theme-neutral/built';
import '@astryxdesign/core/reset.css';
import '@astryxdesign/theme-neutral/theme.css';
```

### Style Overrides

```tsx
import * as stylex from '@stylexjs/stylex';

const styles = stylex.create({
  container: { maxWidth: 1200, marginInline: 'auto' },
});

<div {...stylex.props(styles.container)}>
  <Button label="Save" variant="primary" />
</div>
```

### Form Pattern

```tsx
import { TextInput } from '@astryxdesign/core/TextInput';
import { Button } from '@astryxdesign/core/Button';
import { FormLayout } from '@astryxdesign/core/Layout';

const handleSubmit = (e: React.FormEvent): void => { /* ... */ };

<form onSubmit={handleSubmit}>
  <FormLayout>
    <TextInput label="Email" name="email" />
    <Button label="Submit" variant="primary" />
  </FormLayout>
</form>
```

---

## Monorepo Integration

| Concern | Package | Import |
|---------|---------|--------|
| Logger | `@paper-gen/core` | `import { createLogger, logger } from '@paper-gen/core'` |
| DTO / Schemas | `@paper-gen/dto` | `import { UserSchema, type IUserResponse } from '@paper-gen/dto'` |
| BigInt JSON | `@paper-gen/core` | `import { bigintJson } from '@paper-gen/core'` |

---

## Decisions Log

| Date | Decision | Reason |
|------|----------|--------|
| 2026-07-07 | Initial setup | /init-ts-react |
| 2026-07-07 | Astryx over shadcn/ui | User requirement — Astryx provides 160+ Meta-tested components |
| 2026-07-07 | TanStack Router (file-based) | Admin UI needs multi-page routing at /system |
| 2026-07-07 | TypeScript 7 RC | User requirement — aligned with root package.json |
| 2026-07-07 | Vite 8 | User requirement — aligned with root package.json |
| 2026-07-07 | Zod 4 | User requirement |
| 2026-07-07 | StyleX for styling | Astryx's native styling engine — no Tailwind unless bridge needed |