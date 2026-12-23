# layout — AGENTS.md

**Package Manager:** pnpm
**Package role:** DTP layout editor host (React + Vite + TanStack Router + `@publix/layout-editor` + `DTP_PROFILE`)
**Rules:** root [`RULES.md`](../../../RULES.md) and [`AGENTS.md`](../../../AGENTS.md)

## STRUCTURE

```
src/
├── main.tsx                 # Router bootstrap, API origin, layout loaders
├── routeTree.gen.ts         # TanStack Router route tree
├── routes/                  # __root, login, editor.$documentUid
│   ├── _publisher.tsx       # 출판물 섹션 레이아웃 (공유 AppShell + 사용자 푸터, auth 가드)
│   ├── _publisher/          # / (출판물), /editions/$titleUid
│   └── admin.tsx + admin/   # 업체 자가관리 (ADMIN/OPERATOR 가드): user, dept, role-assignment,
│                            #   title, edition, document, font, color, output-preset, output-job
├── pages/                   # login-page.tsx — CTS 로그인 Card/Logo 미러
├── fonts/                   # WantedSansVariable.woff2 (@font-face)
├── components/              # admin 페이지 3-file 분할 (columns + dialog)
│   ├── layout/              # app-shell (공유 AppShell 래퍼 + SidebarUserNav 푸터),
│   │                        #   sidebar-user-nav (화면 전환 + 사용자 메뉴), admin-shell (관리 내비 + 단위 Dialog)
│   ├── user/                # change-password-dialog (+ user-dialog · columns)
│   ├── publication-workspace/ # 출판물 통합 작업공간 (출판물→발행본 트리 · 북별/전체 문서 목록), GET /workspace/* 소비
│   ├── dept/ role-assignment/ title/ edition/ document/
│   ├── font/ color/ unit/ output-preset/ output-job/
├── stores/auth-store.tsx    # Cookie-based auth context (/auth/me, login, logout)
├── lib/
│   ├── layout-loader.ts     # EditorResourceRegistry / FontLoader / ColorRegistry (cmykPercentToByte)
│   ├── asset-image-loader.ts# dtp-asset/{assetUid}/{versionNo} proxy blob cache
│   ├── document-lock.ts     # lock acquire/heartbeat (5m)/release controller
│   ├── list-responses.ts    # admin 목록 응답 타입 (Title/Font/Color/OutputPreset/Unit)
│   ├── format-date.ts / resolve-submit-error.ts
│   └── book/                # ApiBookAdapter + LocalFileBookAdapter (BookHostAdapter IoC)
└── index.css                # theme import + @source directives + Wanted Sans @font-face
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
- `/admin` is the company self-service admin section (mirrors `apps/cts/layout` `/admin/*`): guarded by `companyRole` `ADMIN`/`OPERATOR` (same rule as API `requireDtpAdmin`) and consumes the company-scoped `/admin/*`, `/titles`, `/editions`, `/documents`, `/output-jobs` APIs. `apps/dtp/system` remains the system-admin bootstrap console (IP-whitelisted `/system/*`, cross-company support pages).
