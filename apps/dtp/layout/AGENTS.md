# layout — AGENTS.md

**Package Manager:** pnpm
**Package role:** DTP layout editor host (React + Vite + TanStack Router + `@publix/layout-editor` + `DTP_PROFILE`)
**Rules:** root [`RULES.md`](../../../RULES.md) and [`AGENTS.md`](../../../AGENTS.md)

## STRUCTURE

```
src/
├── main.tsx                 # Router bootstrap, API origin, layout loaders
├── routeTree.gen.ts         # TanStack Router route tree
├── routes/                  # __root, login, index, editions.$titleUid, editor.$documentUid
├── stores/auth-store.tsx    # Cookie-based auth context (/auth/me, login, logout)
├── lib/
│   ├── bigint-fetch.ts      # bigintJson-safe fetch wrapper (RULES.md#bigint-json)
│   ├── layout-loader.ts     # EditorResourceRegistry / FontLoader / ColorRegistry
│   ├── asset-image-loader.ts# dtp-asset/{assetUid}/{versionNo} proxy blob cache
│   ├── document-lock.ts     # lock acquire/heartbeat (5m)/release controller
│   └── book/                # ApiBookAdapter + LocalFileBookAdapter (BookHostAdapter IoC)
└── index.css                # theme import + @source directives
```

## COMMANDS

| Purpose | Command | Where |
|---------|---------|-------|
| Dev | `pnpm dev` | app dir |
| Type check | `pnpm typecheck` | app dir |
| Test | `pnpm test` | app dir |

## HOST CONTRACT

- `@publix/layout-editor` is consumed with `features={DTP_PROFILE}`.
- `bookAdapter` is injected from `lib/book` (REST API or local `.pubxbook`); the editor package never calls the API directly.
- API calls use `configureApi({ getOrigin: () => import.meta.env.VITE_API_ORIGIN || '' })`.
