# pdf-gen — ARCHITECTURE.md

> Describes the structural and technical foundations of this project.
> Read this before starting any implementation work.

## PURPOSE

공정관리에서 전송한 데이터를 실제 PDF, TIFF 등으로 렌더링하여 지정된 타겟(`LOCAL`, `FTP`)으로 전송하는 CLI 도구.

- **입력**: 공정관리 시스템이 전송한 렌더링 작업 데이터
- **출력**: PDF / TIFF 등의 파일
- **전송 타겟**:
  - `LOCAL` — 로컬 파일시스템 경로
  - `FTP` — 원격 FTP 서버

## STACK

| Layer | Choice |
|-------|--------|
| Language | TypeScript 7 (`strict`) |
| Entry point | Direct execution (no CLI framework) |
| Runtime executor | vite-node |
| Bundler | Vite 8 |
| Test framework | Vitest 3 |
| Linter | ESLint 제외 (TypeScript 7 미지원) — `tsc --noEmit`으로 타입 검증 |
| Module system | ESM (`"type": "module"`) |
| Logger | `@paper-gen/core` (shared) |

## PROJECT STRUCTURE

```
pdf-gen/
├── src/
│   ├── lib/          # Shared utilities and business logic
│   └── index.ts      # Entry point — PID guard + main loop
├── AGENTS.md
├── RULES.md
├── ARCHITECTURE.md
├── package.json
├── tsconfig.json
└── vitest.config.ts
```

## EXECUTION MODEL {#execution-model}

| Mode | Command | Notes |
|------|---------|-------|
| Development | `vite-node src/index.ts` | Runs TypeScript directly, no compile step |
| Production build | `vite build` | Outputs to `dist/`; entry registered in `package.json#bin` |
| Type check | `tsc --noEmit` | Type check only — never used as build tool |

### Prohibited tools
`ts-node`, `tsx`, `esbuild` (direct), `webpack` — do not introduce these.

## DEPENDENCY POLICY

- New **runtime** dependencies require user approval before install (`pnpm add`)
- `@types/*` dev dependencies may be added autonomously
- Prefer built-in Node.js APIs over external packages where feasible
- Shared logger is provided by `@paper-gen/core` — do not introduce a separate logger package

## LINT POLICY

ESLint is intentionally excluded because `typescript-eslint` does not yet support TypeScript 7.
Type safety is enforced via `tsc --noEmit` with `strict: true` in the monorepo's shared tsconfig.
Revisit ESLint integration once `typescript-eslint` ships TS7 support.