# pdf-gen — AGENTS.md

**Package Manager:** pnpm
**Package role:** DTP output daemon (OutputJob claim/heartbeat/reaper + PDF rendering)
**Rules:** root [`RULES.md`](../../../RULES.md) and [`AGENTS.md`](../../../AGENTS.md)

## STRUCTURE

```
src/
├── index.ts                  # Daemon entry (poll loop, reaper timer, graceful shutdown)
├── lib/storage.ts            # LocalStorageProvider singleton (STORAGE_BASE_DIR)
├── document-pdf/
│   ├── dtp-pdf-resource.provider.ts  # PdfResourceProvider via resolveEffectiveResources
│   └── dtp-generate-document-pdf.ts  # Provider wiring → @publix/pdf-renderer
├── daemon/
│   └── output-job-worker.ts  # Atomic claim (FOR UPDATE SKIP LOCKED), render, reaper
└── test/setup.ts             # Prisma connect/disconnect for vitest
```

## COMMANDS

| Purpose | Command | Where |
|---------|---------|-------|
| Dev | `pnpm dev` | app dir |
| Type check | `pnpm typecheck` | app dir |
| Test | `pnpm test` | app dir |

## NOTES

- The daemon never modifies `packages/pdf-renderer` or `packages/layout-session`; it consumes their public APIs.
- Resources come only from `resolveEffectiveResources` — never re-query fonts/colors/title policies here.
