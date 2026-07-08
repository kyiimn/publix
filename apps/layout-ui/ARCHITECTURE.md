# layout-ui — ARCHITECTURE.md

**Stack:** TypeScript (strict) · React 19+ · Vite 8 · TanStack Router (file-based) · shadcn/ui · Tailwind 4 · Zod 4
**Package Manager:** pnpm

## Project Structure

```
layout-ui/
├── src/
│   ├── routes/
│   │   ├── __root.tsx         # Root layout route (<Outlet />)
│   │   ├── index.tsx          # Home page (/)
│   │   └── ...                # File-based routes (auto-registered)
│   ├── components/
│   │   └── ui/                # shadcn/ui generated components
│   ├── pages/
│   ├── hooks/
│   ├── stores/
│   ├── lib/
│   │   └── utils.ts           # cn() utility
│   └── types/
├── public/
├── AGENTS.md
├── ARCHITECTURE.md
├── components.json
├── package.json
├── tsconfig.json
└── vite.config.ts
```

## Key Files

| Role | Path |
|------|------|
| App entry | `src/main.tsx` |
| Route tree (generated) | `src/routeTree.gen.ts` |
| Root layout route | `src/routes/__root.tsx` |
| Home page | `src/routes/index.tsx` |
| API client | `src/lib/api.ts` |
| State | `src/stores/` |
| Shared types | `src/types/index.ts` |
| shadcn utils | `src/lib/utils.ts` |

## Data Flow

User action → Page → Custom hook → Store or Server Action → API → UI update

## Decisions Log

| Date | Decision | Reason |
|------|----------|--------|
| 2025-07-08 | Initial setup | /init-ts-react |
| 2025-07-08 | No client-side routing | Layout UI is a single-purpose app |
| 2025-07-08 | shadcn/ui over custom components | Radix-based, accessible, well-maintained |
| 2025-07-08 | No ESLint | TypeScript 7 RC not yet supported by typescript-eslint |
| 2025-07-08 | TanStack Router (file-based) added | Future pages/routes needed; file-based routing scales well |