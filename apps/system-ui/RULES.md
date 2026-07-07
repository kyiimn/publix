# system-ui — RULES.md

> Load only the section you need. Do not read the whole file.
> Sections: [#frontend](#frontend) · [#astryx](#astryx) · [#tanstack-router](#tanstack-router) · [#logger](#logger) · [#bigint-json](#bigint-json)

> **Root rules take precedence.** Always load [`../../RULES.md#code-standards`](../../RULES.md#code-standards) before coding.

---

## FRONTEND {#frontend}

### Components

- PascalCase file and component names
- `type Props = { ... }` at file top — never `interface` for component props (root RULES.md uses I-prefix for interfaces, but React component props use `type`)
- One named export per file
- Co-locate test files: `ComponentName.test.tsx` next to `ComponentName.tsx`

### Hooks

- `use` prefix camelCase: `useAuth`, `useSystemUsers`
- No `useEffect` for data fetching — use TanStack Router loaders or SWR-like patterns
- React 19: prefer `useActionState`, `useFormStatus`

### Styling (Astryx + StyleX)

- Use Astryx components as the primary building blocks
- Style overrides via `xstyle` prop with `stylex.create()` — never `!important`
- For custom layouts, use Astryx `VStack`, `HStack`, `Grid`, `Layout` components
- Only use raw CSS / Tailwind utilities when Astryx doesn't provide a suitable component

### Font (Pretendard)

`src/index.css`: load Pretendard via CDN and set as default body font.

### Zod 4

- Import from `zod` — Zod 4 API is mostly compatible but check docs for breaking changes
- Use `z.infer<typeof Schema>` for types — never hand-write duplicate interfaces
- Validate form inputs and API responses with Zod schemas

---

## ASTRYX {#astryx}

### Installation

Astryx is installed as npm packages — no code-generation config like `components.json`.

```bash
pnpm add @astryxdesign/core @astryxdesign/theme-neutral
pnpm add -D @astryxdesign/cli @astryxdesign/build @stylexjs/stylex @stylexjs/unplugin
```

### Imports

```tsx
// Component imports — named import from component path
import { Button } from '@astryxdesign/core/Button';
import { Dialog } from '@astryxdesign/core/Dialog';
import { TextInput } from '@astryxdesign/core/TextInput';
import { VStack, HStack } from '@astryxdesign/core/Layout';

// Theme imports
import { Theme } from '@astryxdesign/core/theme';
import { neutralTheme } from '@astryxdesign/theme-neutral/built';

// CSS imports — order matters
import '@astryxdesign/core/reset.css';
import '@astryxdesign/theme-neutral/theme.css';
```

### Theme Provider

Every page must be wrapped in `<Theme>`:

```tsx
import { Theme } from '@astryxdesign/core/theme';
import { neutralTheme } from '@astryxdesign/theme-neutral/built';

const App = (): React.ReactElement => (
  <Theme theme={neutralTheme} mode="system">
    <RouterProvider router={router} />
  </Theme>
);
```

### Style Overrides (xstyle)

```tsx
import * as stylex from '@stylexjs/stylex';

const styles = stylex.create({
  card: { maxWidth: 400, marginBlock: 16 },
  saveButton: { alignSelf: 'flex-end' },
});

<Card xstyle={styles.card}>
  <Button label="Save" xstyle={styles.saveButton} />
</Card>
```

### Swizzle (Deep Customization)

Only use `npx astryx swizzle <Component>` when Astryx's `xstyle` / `className` props are insufficient.
Swizzled components live in `src/components/astryx/` — never modify them in place.

### Component Catalog

Astryx provides 160+ components. **Always check the catalog before building custom UI.**

Key categories:
- **Action**: Button, IconButton, DropdownMenu, Link, SegmentedControl, ToggleButton
- **Data Input**: TextInput, TextArea, CheckboxInput, Select, DateInput, NumberInput, Switch, Slider
- **Container**: Card, Collapsible, Carousel, SelectableCard
- **Feedback**: Badge, Banner, ProgressBar, Skeleton, Spinner, Toast, Tooltip
- **Layout**: AppShell, VStack, HStack, Grid, Divider, FormLayout, Section
- **Navigation**: SideNav, TopNav, TabList, Breadcrumbs, Pagination
- **Overlay**: Dialog, AlertDialog, Popover, HoverCard, CommandPalette, Lightbox
- **Table & List**: Table, List, ListItem, TreeList, OverflowList
- **Chat**: ChatComposer, ChatMessage, ChatLayout (AI chat interfaces)
- **Content**: Avatar, Heading, Text, Code, Markdown, Thumbnail, Timestamp

### Icons

Astryx includes its own Icon component. Do not add a separate icon library unless Astryx lacks a required icon.

```tsx
import { Icon } from '@astryxdesign/core/Icon';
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
├── __root.tsx           # Root layout with Theme provider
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