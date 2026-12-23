# ENDPOINT.md — publix DTP API

Reference of every HTTP endpoint, status code, and error code for `@publix/dtp-api`.
**Approved contract:** `docs/plan/2026121801_DTP_IMPLEMENTATION_PLAN.md` 부록 B. Implementation and this reference must match that contract.

---

## Overview

| Property | Value |
|----------|-------|
| Framework | Express 5 (Flat Module) |
| Base URL | `http://localhost:3100` |
| Auth | HttpOnly cookie-based JWT (`access_token` + `refresh_token`) |
| Body parsing | `bigintJsonMiddleware()` replaces `express.json()` |
| BigInt fields | `bytes` / `storageBytes` serialize as `{ "__bigint__": "<digits>" }` |
| Decimal fields | mm values are mapped to `number` by response mappers |
| IP Filter | `allowIP(ADMIN_ALLOWED_IPS)` on `/system` only |

### Response Envelope

```json
// Success
{ "ok": true, "data": { ... } }

// Error
{ "ok": false, "message": "Error description", "code": "ERROR_CODE" }

// Validation error (422)
{ "ok": false, "message": "Validation error", "code": "VALIDATION_ERROR", "errors": { ... } }
```

- Delete endpoints return `204 No Content` with an empty body.
- Every response carries an `X-Request-Id` header.
- Audit logs are best-effort and never affect the response.

### Authentication

- `POST /auth/login` and `POST /auth/refresh` set `access_token` and `refresh_token` cookies.
- All `/admin/*` and content routes use `authenticate` + `requireCompanyScope`; `/admin/*` additionally requires `requireDtpAdmin` (`companyRole` ADMIN/OPERATOR).
- `/system/*` is outside company scope and uses no JWT — it is protected only by the `ADMIN_ALLOWED_IPS` IP whitelist.
- Content permission checks go through `assertEditionAction` / `assertTitleRole` / `assertTitleAnyRole` (`ErrorCode.ROLE_DENIED` 403, `EDITION_NOT_EDITABLE` 409, `EDITION_IMMUTABLE` 409).

---

## `/auth` (public + cookies)

| Method / Path | Auth | Success | Main errors |
|---|---|---|---|
| `POST /auth/login` | public | `200` + cookies, `data: null` | `401 INVALID_CREDENTIALS`, `401 USER_DISABLED` |
| `POST /auth/refresh` | public (refresh cookie or body) | `200` + cookies, `data: null` | `401 SESSION_REVOKED`, `401 INVALID_TOKEN`, `401 UNAUTHORIZED` |
| `POST /auth/logout` | `authenticate` | `204` | `401` |
| `GET /auth/me` | `authenticate` | `200 AuthUserResponse` | `401` |
| `POST /auth/change-password` | `authenticate` | `204` | `401 INVALID_CREDENTIALS`, `422 VALIDATION_ERROR` |

---

## `/admin/*` (`authenticate` + `requireDtpAdmin` + `requireCompanyScope`)

| Method / Path | Success | Main errors |
|---|---|---|
| `GET /admin/company` | `200 CompanyResponse` | `404 NOT_FOUND` |
| `PATCH /admin/company` | `200 CompanyResponse` | `422 DUPLICATE` |
| `GET /admin/company/limits` | `200 CompanyLimitResponse` (`storageBytes` bigint) | `404 NOT_FOUND` |
| `PATCH /admin/company/limits` | `200 CompanyLimitResponse` (`storageBytes` bigint) | `422 VALIDATION_ERROR` |
| `GET /admin/depts` · `GET /admin/depts/:uid` | `200` | `404 NOT_FOUND` |
| `POST /admin/depts` | `201 DeptResponse` | `422 DUPLICATE` |
| `PATCH /admin/depts/:uid` | `200 DeptResponse` | `404 NOT_FOUND`, `422 DUPLICATE` |
| `DELETE /admin/depts/:uid` | `204` | `404`, `409 ENTITY_IN_USE` |
| `GET /admin/users` · `GET /admin/users/:uid` | `200` | `404 NOT_FOUND` |
| `POST /admin/users` | `201 UserResponse` | `422 USER_LIMIT_EXCEEDED`, `422 DUPLICATE` |
| `PATCH /admin/users/:uid` | `200 UserResponse` | `404`, `403 SCOPE_MISMATCH`, `422 VALIDATION_ERROR` |
| `DELETE /admin/users/:uid` | `204` | `404 NOT_FOUND` |
| `GET /admin/role-assignments` | `200` | — |
| `POST /admin/role-assignments` | `201 RoleAssignmentResponse` | `422 VALIDATION_ERROR`(XOR), `403 SCOPE_MISMATCH`, `404` |
| `PATCH /admin/role-assignments/:uid` | `200 RoleAssignmentResponse` | `404`, `422 VALIDATION_ERROR`(XOR) |
| `DELETE /admin/role-assignments/:uid` | `204` | `404` |
| `POST /admin/fonts/upload` (multipart `file`) | `201 FontResponse` | `400 VALIDATION_ERROR`(extension/file), `403 SCOPE_MISMATCH` |
| `GET /admin/fonts` · `GET /admin/fonts/:uid` | `200` | `404` |
| `POST /admin/fonts` (multipart, alias of upload) | `201 FontResponse` | `400`, `422 DUPLICATE` |
| `PATCH /admin/fonts/:uid` · `DELETE /admin/fonts/:uid` | `200` / `204` | `404` |
| `GET/POST /admin/colors` · `GET/PATCH/DELETE /admin/colors/:uid` | `200`/`201` | `422 DUPLICATE`, `404` |
| `GET/POST /admin/units` · `GET/PATCH/DELETE /admin/units/:uid` | `200`/`201` | `422 DUPLICATE`, `404` |
| `GET/POST /admin/output-presets` · `GET/PATCH/DELETE /admin/output-presets/:uid` | `200`/`201` | `422 DUPLICATE`, `422 PRESET_OPTION_CONFLICT`, `404` |

---

## Content routes (`authenticate` + `requireCompanyScope`)

### Resources

| Method / Path | Permission | Success | Main errors |
|---|---|---|---|
| `GET /resources?titleUid=` | title role 1개 이상 when `titleUid` present, member otherwise | `200 ResourceBundleResponse` | `403 ROLE_DENIED`, `404` |
| `GET /resources/output-presets` | company member | `200 { items, total, page?, limit? }` | `401`, `403` |
| `GET /resources/fonts/:uid/file` | company member (title role 1개 이상 for title-scoped font) | `200` font binary stream (`font/ttf` or `font/otf`) | `403 ROLE_DENIED`, `404 NOT_FOUND` |

### Titles

| Method / Path | Permission | Success | Main errors |
|---|---|---|---|
| `GET /titles?mine=&page=&limit=&search=` | member (`mine=true` default → assigned titles; ADMIN sees all) | `200` | — |
| `POST /titles` | company `PLANNER` (or ADMIN/OPERATOR) | `201 TitleResponse` | `403 ROLE_DENIED`, `422 TITLE_LIMIT_EXCEEDED`, `422 DUPLICATE` |
| `GET /titles/:uid` | title role holder or ADMIN | `200 TitleResponse` | `404`, `403 ROLE_DENIED` |
| `PATCH /titles/:uid` | `EDITOR` or ADMIN | `200 TitleResponse` | `403`, `404`, `422` |
| `DELETE /titles/:uid` | ADMIN | `204` | `403 ROLE_DENIED`, `409 ENTITY_IN_USE` |
| `GET /titles/:uid/font-policy` | `EDITOR` | `200 FontPolicyResponse` | `403`, `404` |
| `PUT /titles/:uid/font-policy` | `EDITOR` | `200 FontPolicyResponse` | `403`, `422` |
| `GET /titles/:uid/color-override` | `EDITOR` | `200 ColorOverrideResponse` | `403`, `404` |
| `PUT /titles/:uid/color-override` | `EDITOR` | `200 ColorOverrideResponse` | `403`, `422` (cmyk) |

### Editions

| Method / Path | Permission / state | Success | Main errors |
|---|---|---|---|
| `GET /editions?titleUid=` | title role 1개 이상 (or assigned scope) | `200` | `403`, `404` |
| `POST /editions/initialize` | `PLANNER` (title or company) | `201 InitializeEditionResponse` | `403`, `404`, `409`, `422` |
| `POST /editions` | title `PLANNER` | `201 EditionResponse` (status DRAFT, forkReason NEW) | `403 ROLE_DENIED`, `422 VALIDATION_ERROR` (BOOK/MAGAZINE fields) |
| `GET /editions/:uid` | `VIEW` | `200 EditionResponse` | `404`, `403` |
| `PATCH /editions/:uid` | `EDIT` + DRAFT | `200 EditionResponse` | `409 EDITION_NOT_EDITABLE`, `409 EDITION_IMMUTABLE` |
| `PATCH /editions/:uid/status { to }` | transition role | `200 EditionResponse` | `409 EDITION_STATUS_CONFLICT`, `403 ROLE_DENIED` |
| `POST /editions/:uid/fork` | `FORK`, source PUBLISHED/ARCHIVED | `201 EditionResponse` | `409 FORK_SOURCE_INVALID`, `403` |
| `DELETE /editions/:uid` | `EDIT` + DRAFT | `204` | `409 ENTITY_IN_USE`, `409 EDITION_NOT_EDITABLE` |

### Documents

| Method / Path | Permission / state | Success | Main errors |
|---|---|---|---|
| `GET /documents?editionUid=&assignedToMe=` | `VIEW` (editionUid) / 인증+회사 스코프 (`assignedToMe=true` → `assignedUserUid=user.uid` AND 필터) | `200` | `403`, `404` |
| `POST /documents` (`documentTemplateUid?`) | `EDIT` + DRAFT | `201 DocumentResponse` | `409 EDITION_NOT_EDITABLE`, `404`/`422` (template), `403 SCOPE_MISMATCH` |
| `GET /documents/:uid` | `VIEW` | `200 DocumentResponse` | `404` |
| `PATCH /documents/:uid { title?, assignedUserUid? }` | `EDIT` + DRAFT. `assignedUserUid: null` 해제, 문자열은 회사 소속 검증(`assertUserOwnership`) | `200 DocumentResponse` | `409 EDITION_NOT_EDITABLE`, `403 SCOPE_MISMATCH`, `404`, `422` |
| `DELETE /documents/:uid` | `EDIT` + DRAFT | `204` | `409 EDITION_NOT_EDITABLE` |
| `GET /documents/:uid/content` | `VIEW` | `200 { data, version }` | `404` |
| `PUT /documents/:uid/content { data, baseVersion, sessionId? }` | `EDIT` + DRAFT; 유효 잠금 시 `sessionId`가 잠금 세션과 일치해야 함 | `200 { version }` | `409 DOCUMENT_LOCKED`, `409 VERSION_CONFLICT`, `409 EDITION_IMMUTABLE`, `409 EDITION_NOT_EDITABLE` |
| `POST /documents/:uid/lock { sessionId }` | `EDIT` — 같은 사용자의 다른 탭도 배타 | `200 { lockExpiresAt }` | `409 DOCUMENT_LOCKED` |
| `POST /documents/:uid/lock/heartbeat { sessionId }` | lock holder (same user+session) | `200 { lockExpiresAt }` | `409 DOCUMENT_LOCKED` |
| `DELETE /documents/:uid/lock { sessionId }` (`?force=true&reason=`) | 본인 세션 / `FORCE_UNLOCK` | `204` | `409`, `403` |
| `POST /documents/:uid/export-pdf { outputPresetUid?, options? }` | `OUTPUT` + status action | `202 { jobUid, status: "QUEUED" }` | `409 EDITION_STATUS_CONFLICT`, `403`, `403 SCOPE_MISMATCH`, `422 PRESET_OPTION_UNSUPPORTED`, `422 PRESET_OPTION_CONFLICT` |

### Publication workspace

Read models for the publisher's 출판물 dialog. `isLock`/`lockUser*` describe live locks only — expired locks are reported as unlocked (also in `/documents` and `/books` responses).

| Method / Path | Permission / state | Success | Main errors |
|---|---|---|---|
| `GET /workspace/tree` | authenticated + company scope (assigned titles + viewable editions) | `200 WorkspaceTreeResponse` (titles → editions with `documentCount`/`editingCount`/`unassignedCount`, `myDocumentCount`, `editingDocumentCount`) | — |
| `GET /workspace/editions/:uid` | `VIEW` | `200 WorkspaceEditionResponse` (`permissions`, ordered `books[].entries`, `documents` with user names and `latestOutput`) | `403`, `404` |
| `GET /workspace/documents?view=mine\|editing\|search&search=` | authenticated + company scope (viewable editions). `mine` excludes PUBLISHED/ARCHIVED editions | `200 { items, total }` (max 100 rows, newest activity first) | `422` (`search` missing for the search view) |

### Users

| Method / Path | Permission / state | Success | Main errors |
|---|---|---|---|
| `GET /users` | authenticated + company scope + `PLANNER` (company/admin) | `200 { items: [{ uid, name }] }` | `403 ROLE_DENIED` |

### Document templates

| Method / Path | Permission / state | Success | Main errors |
|---|---|---|---|
| `POST /document-templates` | `PLANNER` (title or company) | `201 DocumentTemplateResponse` | `403`, `404`, `422` |
| `GET /document-templates?titleUid=` | member (`titleUid` → title role 1개 이상) | `200` list | `403`, `404` |
| `GET /document-templates?scope=all[&page&limit&search]` | 인증 + 회사 스코프. 공용 + 사용자 역할 보유 타이틀(admin 전사) | `200 DocumentTemplateListResponse` | `422 VALIDATION_ERROR`(스키마 위반·`scope='all'`+`titleUid` 동시) |
| `GET /document-templates/:uid` | member (title-scoped → title role 1개 이상) | `200 DocumentTemplateResponse` | `404`, `403` |
| `GET /document-templates/:uid/content` | 공용=회사 멤버, 타이틀 전용=타이틀 역할 1개 이상. `isUse` 무관 | `200 { data: Record<string, unknown> }` | `404 NOT_FOUND`, `403 ROLE_DENIED`, `500 INTERNAL_ERROR` |
| `PATCH /document-templates/:uid` | `PLANNER` | `200 DocumentTemplateResponse` | `404`, `403`, `422` |
| `DELETE /document-templates/:uid` | `PLANNER` | `204` | `404`, `403`, `409 TEMPLATE_IN_USE` |
| `PUT /document-templates/:uid/content { data, sessionId? }` | `PLANNER`; 유효 잠금 시 `sessionId`가 잠금 세션과 일치해야 함 | `200 DocumentTemplateResponse` | `404`, `403`, `409 DOCUMENT_TEMPLATE_LOCKED` |
| `POST /document-templates/:uid/lock { sessionId }` | `PLANNER` — 같은 사용자의 다른 탭도 배타 | `200 { lockExpiresAt }` | `403`, `404`, `409 DOCUMENT_TEMPLATE_LOCKED` |
| `POST /document-templates/:uid/lock/heartbeat { sessionId }` | lock holder (same user+session) | `200 { lockExpiresAt }` | `404`, `409 DOCUMENT_TEMPLATE_LOCKED` |
| `DELETE /document-templates/:uid/lock { sessionId }` | lock holder (same user+session) / expired lock | `204` | `404`, `409 DOCUMENT_TEMPLATE_LOCKED` |

### Book compositions

북 구성 템플릿(Book composition template) — 문서 템플릿의 순서 목록 컨테이너. 템플릿 레벨 `numberingOptions`(nullable), 슬롯 레벨 `isStyleSource`(최대 1 — DTO·서비스 사전 검증·부분 유니크 인덱스 3중 방어)와 `expectedPages`(nullable)를 소유한다.

| Method / Path | Permission / state | Success | Main errors |
|---|---|---|---|
| `POST /book-compositions` | `PLANNER` (title or company) | `201 BookCompositionResponse` | `403`, `404`, `422` (스타일 소스 슬롯 최대 1) |
| `GET /book-compositions?titleUid=` | member (`titleUid` → title role 1개 이상) | `200` list | `403`, `404` |
| `GET /book-compositions/:uid` | member (title-scoped → title role 1개 이상) | `200 BookCompositionResponse` | `404`, `403` |
| `PATCH /book-compositions/:uid` | `PLANNER` | `200 BookCompositionResponse` | `404`, `403`, `422` |
| `DELETE /book-compositions/:uid` | `PLANNER` | `204` | `404`, `403` |
| `PUT /book-compositions/:uid/items { items }` | `PLANNER` | `200 BookCompositionResponse` | `404`, `403`, `422` (스타일 소스 슬롯 최대 1) |

### Assets

| Method / Path | Permission | Success | Main errors |
|---|---|---|---|
| `POST /assets` (multipart: `file`, `name`, `titleUid?`, `tags`, `skipPathExtraction?`) | title `EDITOR` / ADMIN(company) | `201 AssetResponse` | `422 STORAGE_QUOTA_EXCEEDED`, `400`, `403` |
| `GET /assets?titleUid=&scope=` | title role 1개 이상 / member | `200` (`scope=TITLE`: title assets + company assets; `scope=COMPANY` or unscoped: company assets only) | `403`, `404`, `422` |
| `GET /assets/:uid` · `GET /assets/:uid/versions` | title role 1개 이상 | `200` (versions include `bytes` bigint) | `404`, `403` |
| `POST /assets/:uid/versions` (multipart: `file`, `skipPathExtraction?`) | title `EDITOR` / ADMIN | `201 AssetVersionResponse` (`bytes` bigint, `skipPathExtraction`) | `404`, `422 STORAGE_QUOTA_EXCEEDED` |
| `GET /assets/:uid/versions/:no/proxy` | title role 1개 이상 | `200` PNG stream | `404` |
| `GET /assets/:uid/versions/:no/original` | `EDITOR` / ADMIN | `200` original stream | `403`, `404` |
| `GET /assets/:uid/placements` | title role 1개 이상 | `200` (`isOutdated` included) | `404` |
| `DELETE /assets/:uid` | title `EDITOR` / ADMIN | `204` | `409 ASSET_IN_USE` |

### Articles

| Method / Path | Permission | Success | Main errors |
|---|---|---|---|
| `GET /articles?titleUid=&page=&limit=` | title role 1개 이상 | `200` | `403`, `404` |
| `POST /articles` | title `EDITOR` | `201 ArticleResponse` | `403` |
| `GET /articles/:uid` | title role 1개 이상 | `200 ArticleResponse` | `404` |
| `PATCH /articles/:uid` | title `EDITOR` (increments version) | `200 ArticleResponse` | `404` |
| `DELETE /articles/:uid` | title `EDITOR` | `204` | `404` |
| `POST /articles/:uid/place { editionUid, documentUid, storyId }` | title `EDITOR` | `200 { body, placedVersionNo }` | `404`, `422 VALIDATION_ERROR` |
| `GET /articles/:uid/placements` | title role 1개 이상 | `200` (`isOutdated` included) | `404` |
| `DELETE /article-placements/:uid` | edition `EDIT` | `204` | `404` |

### Books (Phase D)

| Method / Path | Permission / state | Success | Main errors |
|---|---|---|---|
| `GET /books?editionUid=` | `VIEW` (scoped list when unscoped) | `200 BookListResponse` | `403 ROLE_DENIED`, `404` |
| `POST /books` | `EDIT` + DRAFT | `201 BookDetailResponse` | `409 EDITION_NOT_EDITABLE`, `409 EDITION_IMMUTABLE` |
| `GET /books/:uid` | `VIEW` | `200 BookDetailResponse` | `404`, `403` |
| `PATCH /books/:uid` | `EDIT` + DRAFT + optimistic `version` | `200 BookDetailResponse` | `409 VERSION_CONFLICT`, `409 EDITION_IMMUTABLE`, `422` |
| `DELETE /books/:uid` | `EDIT` + DRAFT (no QUEUED/RUNNING output jobs) | `204` | `409 ENTITY_IN_USE`, `409 EDITION_IMMUTABLE` |
| `POST /books/:uid/documents { documentUid? \| title?+documentTemplateUid?, numberingOverride?, expectedPages? }` | `EDIT` + DRAFT | `201 BookDocumentItemResponse` (new doc clones template bytes; `expectedPages` is a mutable snapshot) | `422 VALIDATION_ERROR`, `404`, `409` |
| `PATCH /books/:uid/documents/reorder` | `EDIT` + DRAFT (2-phase negative offset) | `200 BookDetailResponse` | `422 VALIDATION_ERROR`, `409` |
| `PATCH /books/:uid/documents/numbering-refreshed { documents: [{ documentUid, version }] }` | `EDIT` + DRAFT (modified 배지 반영 기준 갱신; 버전이 다른 문서는 건너뜀) | `200 BookDetailResponse` | `404`, `403`, `409 EDITION_NOT_EDITABLE`, `409 EDITION_IMMUTABLE`, `422 VALIDATION_ERROR` (북 미소속·중복·빈 배열) |
| `PATCH /books/:uid/documents/:docUid { title?, numberingOverride?, expectedPages?, cachedPageRange?, cachedListSeeds?, cachedNoteSeeds? }` | `EDIT` + DRAFT (`expectedPages: null` clears snapshot) | `200 BookDocumentItemResponse` | `404`, `409 DOCUMENT_LOCKED`, `422` |
| `DELETE /books/:uid/documents/:docUid` | `EDIT` + DRAFT (auto-heals `styleSourceDocUid`) | `204` | `404`, `409` |
| `POST /books/:uid/batch-update` | `EDIT` + DRAFT (atomic transaction) | `200 BookBatchUpdateResponse` | `404`, `409 BOOK_BATCH_CONFLICT` (`conflicts: string[]`), `422` |
| `POST /books/:uid/export-pdf { outputPresetUid?, options?, documentUids? }` | `OUTPUT` + APPROVED/PUBLISHED | `202 { jobUid, status: "QUEUED" }` | `409 EDITION_STATUS_CONFLICT`, `403`, `403 SCOPE_MISMATCH`, `422 PRESET_OPTION_UNSUPPORTED`, `422 PRESET_OPTION_CONFLICT`, `422 VALIDATION_ERROR` (empty book / non-member or duplicate `documentUids`) |
| `POST /books/:uid/package { documentUids? }` | `OUTPUT` + APPROVED/PUBLISHED | `202 { jobUid, status: "QUEUED" }` (`OutputJob.targetType = BOOK_PACKAGE`) | `409 EDITION_STATUS_CONFLICT` (duplicate active package), `403`, `422 VALIDATION_ERROR` (empty book / non-member or duplicate `documentUids`) |

### Output jobs

| Method / Path | Permission / state | Success | Main errors |
|---|---|---|---|
| `GET /output-jobs?editionUid=&status=&page=&limit=` | `VIEW` (scoped list) | `200` (`bytes` bigint) | `403` |
| `GET /output-jobs/:uid` | company + `VIEW` | `200 OutputJobResponse` | `404`, `403` |
| `GET /output-jobs/:uid/download` | `OUTPUT` + COMPLETED | `200` PDF stream for BOOK/DOCUMENT (`Content-Disposition: attachment; filename="<preset target filename>"`, fallback `<uid>.pdf`) or `application/zip` for BOOK_PACKAGE (`<bookName>.zip`) | `403 ROLE_DENIED`, `409 EDITION_STATUS_CONFLICT` |
| `POST /output-jobs/:uid/cancel` | creator / ADMIN, QUEUED | `200 OutputJobResponse` (CANCELLED) | `403`, `409 OUTPUT_JOB_NOT_CANCELABLE` |

### Output preset resolution (export contract)

- Effective preset UID: request `outputPresetUid` → edition default `edition.outputPresetUid` → none. Ownership is verified for the effective preset (`404 NOT_FOUND`, `403 SCOPE_MISMATCH`).
- Preset fields are resolved at job creation and stored in `OutputJob.options`: `enableCropMarks`/`enableBleedMarks` → `printMarks` (`cropMarks`/`bleedMarks`), request `options.printMarks` overrides preset marks, `options.outputMode` passes through, and `resolvedFromPresetUid` records the preset UID. The job's `outputPresetUid` stores the effective preset UID.
- Unsupported active preset fields are rejected with `422 PRESET_OPTION_UNSUPPORTED` (message lists fields: `enableTiff`, `enablePdf`, `ftpDelivery`). `enablePressPdf` + `enableTiff` together is rejected on preset create/update and on export with `422 PRESET_OPTION_CONFLICT`.
- Download filename: `pressPdfTarget.filename` → `pdfTarget.filename` (basename sanitized; traversal neutralized; ASCII `filename="..."` with RFC 5987 `filename*=UTF-8''...` fallback for non-ASCII names), fallback `<jobUid>.pdf`.
- Book export subset: `documentUids` (non-empty, unique, all members of the book) is stored in `OutputJob.options.documentUids`. The rendered PDF contains only the selected documents while preserving full-book folio numbering and seed continuation; links/outlines targeting excluded documents are omitted.
- Book package: `POST /books/:uid/package` enqueues `BOOK_PACKAGE`; the worker produces `{bookName}.pubxbook + chapters/*.pubx + fonts/* + assets/* + Instructions.txt` zip stored under `dtp-book-package` and downloadable as `<bookName>.zip`.

---

## `/system` (IP whitelist `ADMIN_ALLOWED_IPS` — outside company scope, no JWT)

| Method / Path | Success | Main errors |
|---|---|---|
| `GET /system/companies` · `POST /system/companies` | `200` / `201` | `403 IP_NOT_ALLOWED`, `403 IP_NOT_DETECTED` |
| `GET /system/companies/:uid` · `PATCH /system/companies/:uid` · `DELETE /system/companies/:uid` | `200` / `200` / `204` | `404 NOT_FOUND` |
| `GET/POST /system/companies/:companyUid/depts` · `GET/PATCH/DELETE .../:uid` | `200`/`201`/`204` | `404`, `422 DUPLICATE`, `409 ENTITY_IN_USE` |
| `GET/POST /system/companies/:companyUid/users` · `GET/PATCH/DELETE .../:uid` | `200`/`201`/`204` | `404`, `422 USER_LIMIT_EXCEEDED` |

---

## System level

| Path | Description |
|---|---|
| `GET /ping` | Public `200 pong` |
| `GET /ws/layout` (upgrade) | Layout session WS — cookie `access_token` → `verifyAccessToken` |
| `POST /mcp/layout` | OAuth Bearer → stateless MCP stream; `GET`/`DELETE` → `405 NOT_IMPLEMENTED` |
| `/authorize/confirm`, `/register`, `/token`, `/revoke`, authorization server router | OAuth 2.1 (mount order is load-bearing) |

---

## Error codes (DTP additions)

| Code | HTTP | Meaning |
|---|---|---|
| `SCOPE_MISMATCH` | 403 | Requested resource belongs to another company |
| `ROLE_DENIED` | 403 | Required role/action is not permitted |
| `EDITION_IMMUTABLE` | 409 | PUBLISHED/ARCHIVED edition cannot be changed |
| `EDITION_NOT_EDITABLE` | 409 | Current edition status does not allow editing |
| `EDITION_STATUS_CONFLICT` | 409 | Invalid status transition / output state |
| `FORK_SOURCE_INVALID` | 409 | Fork source must be PUBLISHED or ARCHIVED |
| `ENTITY_IN_USE` | 409 | Child resources still reference the target |
| `DOCUMENT_LOCKED` | 409 | Another user or another tab session holds a valid document lock |
| `DOCUMENT_TEMPLATE_LOCKED` | 409 | Another user or another tab session holds a valid document template lock |
| `VERSION_CONFLICT` | 409 | Stale `baseVersion` on content save |
| `BOOK_BATCH_CONFLICT` | 409 | Batch save conflict (Phase D) |
| `ASSET_IN_USE` | 409 | Asset still placed in a document |
| `OUTPUT_JOB_NOT_CANCELABLE` | 409 | Only QUEUED jobs can be cancelled |
| `TITLE_LIMIT_EXCEEDED` | 422 | Company title limit reached |
| `USER_LIMIT_EXCEEDED` | 422 | Company user limit reached |
| `STORAGE_QUOTA_EXCEEDED` | 422 | Company storage quota exceeded |
| `WORKER_TIMEOUT` / `RENDER_FAILED` / `CONTENT_INVALID` | — | Daemon `OutputJob.errorCode` values |
| `PRESET_OPTION_UNSUPPORTED` | 422 | Active output preset fields not supported by the DTP pipeline |
| `PRESET_OPTION_CONFLICT` | 422 | Press PDF and TIFF cannot both be enabled |
