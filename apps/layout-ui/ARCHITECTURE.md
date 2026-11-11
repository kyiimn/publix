# layout-ui — ARCHITECTURE.md

**Stack:** TypeScript (strict) · React 19+ · Vite 8 · TanStack Router (file-based) · @publix/ui (shadcn/ui, Base UI) · Tailwind 4 · Zod 4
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
│   │   └── (removed)          # UI components now live in @publix/ui
│   ├── pages/
│   ├── hooks/
│   ├── stores/
│   ├── lib/
│   │   └── utils.ts           # layout-ui formatting helpers (date/mm)
│   └── types/
├── public/
├── AGENTS.md
├── ARCHITECTURE.md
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
| API primitives | `@publix/core` (`fetchApi`, `ApiError`, `buildQueryString`, `getErrorMessage`) |
| State | `src/stores/` |
| Shared types | `src/types/index.ts` |
| UI framework | `@publix/ui` (`packages/ui`) — components, data-table, hooks, `cn()` |

## Data Flow

User action → Page → Custom hook → Store or Server Action → API → UI update

---

## Directory Barrels

Every component/icon directory exposes an `index.ts` barrel as its single import entry point
(`RULES.md#barrels`).

- External code imports the barrel: `import { UserDialog } from '@/components/user'`, `import { BorderTopIcon } from '@/icons'`.
- Nested directories get their own barrel: `@/components/editor/ribbon`, `@/components/editor/popover`.
- A barrel re-exports **only its own local modules** (`export * from './columns'`).
- **Never re-export a symbol a regular file merely imported** (no pass-through shims, e.g. `export { cn } from '@publix/ui'`).
- Inside a directory, import siblings via relative paths (`./`, `../`) to avoid circular imports.

## Decisions Log

| Date | Decision | Reason |
|------|----------|--------|
| 2025-07-08 | Initial setup | /init-ts-react |
| 2025-07-08 | No client-side routing | Layout UI is a single-purpose app |
| 2025-07-08 | shadcn/ui (Base UI backend) copied from system-ui | Visual consistency with system-ui |
| 2026-10-05 | UI components extracted to `@publix/ui` package | Single source of truth shared with system-ui |
| 2026-11-11 | 지면편집에 페이지 가상화 통합(스프레드 단위, `use-page-mount-manager` 훅) | 다중 면 문서 스케일 대응 — 뷰포트 밖 면 DOM을 마운트 윈도우로 교환, 엔진 트리·스레딩·printPostData는 유지 |
| 2026-11-11 | dev-playground 리소스 폴백(테스트 전용 우회) | 백엔드/인증 없는 개발 환경에서도 플레이그라운드 구동 — API 우선 → 실패 시 정적 폴백(색상 인라인 + vite dev 미들웨어 폰트), 프로덕션 빌드 무영향 |
| 2025-07-08 | No ESLint | TypeScript 7 RC not yet supported by typescript-eslint |
| 2025-07-08 | TanStack Router (file-based) added | Future pages/routes needed; file-based routing scales well |