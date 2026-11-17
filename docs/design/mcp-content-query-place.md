# MCP 콘텐츠 조회·Place Gun 배치 — 설계 및 구현 지침 (api + layout-ui — Phase B)

> **상태**: 설계 확정 · 구현 지침 포함. 본 문서 하나로 Phase B 구현을 완료할 수 있다.
> **선행 조건**: Phase A(Place Gun headless 배치 API) 구현 완료 —
> [`packages/layout-element/docs/EDITING_PLACE_GUN.md` § 9](../../packages/layout-element/docs/EDITING_PLACE_GUN.md) 참조.
> `EditManager.planPlaceGunItem(targetId, item)` / `placeGunItem(targetId, item)` 가 빌드되어 있어야 한다.
> **코드 우선 원칙**: 구현 후 본 문서와 코드가 충돌하면 **코드가 진실**이다.
> **작성자 주의**: `apps/api/AGENTS.md`(company isolation), `apps/layout-ui/AGENTS.md`, 루트 `RULES.md#dto` 준수.

---

## 목차

1. [개요·확정 사항](#1-개요확정-사항)
2. [B1 — DTO·스키마·에러 코드](#2-b1--dto스키마에러-코드)
3. [B3 — 서버 (apps/api)](#3-b3--서버-apps-api)
4. [B2 — 클라이언트 (apps/layout-ui)](#4-b2--클라이언트-apps-layout-ui)
5. [데이터 흐름 (전체)](#5-데이터-흐름-전체)
6. [그린필드 골든 패스](#6-그린필드-골든-패스)
7. [테스트](#7-테스트)
8. [문서/스킬 동기화](#8-문서스킬-동기화)
9. [작업 순서·의존성](#9-작업-순서의존성)
10. [설계 결정 기록](#10-설계-결정-기록)

---

## 1. 개요·확정 사항

### 1.1 목적

그린필드(빈 지면)에서 AI 에이전트가 MCP만으로:
**빈 지면 확인 → role 프레임 생성 → 지면 조건으로 기사/이미지 조회 → Place Gun 배치 → 검증/undo**.

### 1.2 핵심 원칙

| # | 원칙 |
|---|------|
| 1 | **UID만 MCP 경계를 통과** — 기사 본문/이미지 메타데이터는 MCP 요청·응답에 실리지 않는다. 클라이언트가 자기 인증으로 fetch |
| 2 | **Place Gun 큐는 클라이언트 내부 상태** — 큐 조회/조작 도구 없음. `placeGunItem`(Phase A)이 큐를 소비하지 않으므로 큐 저장/복원 코드도 없음 |
| 3 | **회사 격리는 클라이언트 fetch에서 강제** — 서버는 기사/이미지를 조회하지 않는다 |
| 4 | **엔진 API 소비만** — role 규칙 복제 금지. `planPlaceGunItem`/`placeGunItem`이 단일 소스 |
| 5 | **지면 조건 기본 + 사이드바 범위 override** — override는 사이드바 리스트 필터만 |
| 6 | **광고/패턴 MCP 도구 없음** — 엔진(Phase A)만 커버 |

### 1.3 확정 사항

| 항목 | 확정 |
|------|------|
| MCP 도구 | 37 → **40**: `layout.content.articles`, `layout.content.images`, `layout.placeGun.place` |
| 조회 기본 | `preset: "layout"` = 지면 metadata 6-tuple |
| `mediaUid` | 지면의 mediaUid로 **고정** (override 불가) |
| override 범위 | 기사: `pubDate`/`pageNumber`/`editionUid`/`regionUid`/`isFixed` · 이미지: +`imageType`. **`sectionUid`/`deptUid`/`search`/`isLock`/`baseCode`는 불가** |
| `isFixed: true` | 최종 조건에서 날짜/면/판/지역 필터 **무시** (사이드바와 동일), `sources`에 `ignored:fixed` 표시 |
| 정렬 기본 | `page asc` |
| 배치 | `requireRole: true` / `overwrite: false` / `allowDuplicate: false` / `enforceConditions: true` 기본. `enforceConditions: false` 허용(audit) |
| 광고/패턴 | MCP 도구 미추가 |

---

## 2. B1 — DTO·스키마·에러 코드

> 선행 없음. B2·B3이 이 섹션 산출물에 의존한다.

### 2.1 `packages/dto/src/agent/layout-op.schema.ts`

**(a)** 파일 상단 JSDoc 뒤, `ImageSetPropsOpSchema` 정의 **뒤 어디든** 다음을 추가:

```ts
/**
 * Place Gun 배치 대상의 지면 조건 — 서버가 layoutUid에서 도출해 op에 싣는다.
 * 본문이 아니라 조건 메타데이터다 (CP-B1).
 */
export const ExpectedConditionsSchema = z.object({
  mediaUid: z.string().min(1),
  pubDate: z.string().length(8),
  editionUid: z.string().min(1),
  sectionUid: z.string().min(1),
  regionUid: z.string().min(1).nullable(),
  pageNumber: z.number().int().positive(),
});

/**
 * UID만으로 Place Gun 배치를 지시한다 (CP-B1).
 *
 * 서버는 기사/이미지를 조회하지 않고 sourceKind/sourceUid만 전달하며,
 * 클라이언트가 `/desk/article/:uid` 또는 `/desk/image/:uid`를 fetch해
 * PlaceGunItem을 만든 뒤 엔진 placeGunItem(Phase A)으로 주입한다.
 */
export const PlaceGunPlaceOpSchema = z.object({
  op: z.literal("placeGun.place"),
  targetFrameId: z.string().min(1),
  sourceKind: z.enum(["article", "image"]),
  sourceUid: z.string().min(1),
  expectedConditions: ExpectedConditionsSchema.optional(),
  enforceConditions: z.boolean().optional(),
  requireRole: z.boolean().optional(),
  overwrite: z.boolean().optional(),
  allowDuplicate: z.boolean().optional(),
});
```

**(b)** `LayoutOpSchema` union(`z.discriminatedUnion("op", [...])`)에 `PlaceGunPlaceOpSchema` 추가.

**(c)** `layoutOpTargetIds` switch에 case 추가 (기존 `frame.*` case들 사이):

```ts
    case "placeGun.place":
      return [op.targetFrameId];
```

> `sourceUid`는 레이아웃 요소가 아니므로 scope 검사 대상에서 제외된다 —
> `_handleCmdApply`의 `isInScopeData` 검사가 `targetFrameId`에만 적용되는 것이 의도다.

**(d)** 파일 하단 type export 목록에 추가:

```ts
export type ExpectedConditions = z.infer<typeof ExpectedConditionsSchema>;
/** Parsed `placeGun.place` op. */
export type PlaceGunPlaceOp = z.infer<typeof PlaceGunPlaceOpSchema>;
```

**(e)** `DESTRUCTIVE_OPS`는 변경하지 않는다 — `placeGun.place`는 파괴 op가 아니다
(덮어쓰기는 `overwrite` 기본 false로 차단).

**검증**: `pnpm -F @publix/dto typecheck` — `layoutOpTargetIds`의 exhaustiveness guard가
새 case를 강제하므로 컴파일이 통과하면 case가 제대로 추가된 것이다.

### 2.2 `packages/dto/src/agent/tool.schema.ts`

파일에 다음을 추가 (위치: 기존 read 스키마들 뒤, type export 블록 앞):

```ts
/**
 * `layout.content.articles` — 사이드바 리스트 필터 범위 내 override (CP-B4).
 *
 * `null`은 해당 필터 제거(사이드바에서 입력을 비우는 것과 동일).
 * sectionUid/deptUid/search/isLock/baseCode/mediaUid는 override 불가.
 */
export const ArticleConditionOverridesSchema = z.object({
  pubDate: z.string().length(8).nullable().optional(),
  pageNumber: z.number().int().positive().nullable().optional(),
  editionUid: z.string().min(1).nullable().optional(),
  regionUid: z.string().min(1).nullable().optional(),
  isFixed: z.boolean().optional(),
});

/** `layout.content.images`용 — article override + imageType. */
export const ImageConditionOverridesSchema = ArticleConditionOverridesSchema.extend({
  imageType: z.enum(["IMAGE", "CUT", "GRAPHIC"]).optional(),
});

/**
 * `layout.content.articles` — 지면 조건 기본(preset 'layout') + override.
 * 정렬 기본 page asc (사이드바와 동일, CP-B7).
 */
export const layoutContentArticlesSchema = z.object({
  layoutUid: z.string().min(1),
  preset: z.enum(["layout", "media", "fixed"]).default("layout"),
  conditions: ArticleConditionOverridesSchema.optional(),
  sortBy: z.enum(["pubDate", "title", "createdAt", "page"]).default("page"),
  sortOrder: z.enum(["asc", "desc"]).default("asc"),
  page: z.number().int().positive().optional(),
  limit: z.number().int().positive().max(100).optional(),
  includeContent: z.boolean().default(false),
});

/** `layout.content.images` — 동일 구조 (includeContent 없음, image override 사용). */
export const layoutContentImagesSchema = z.object({
  layoutUid: z.string().min(1),
  preset: z.enum(["layout", "media", "fixed"]).default("layout"),
  conditions: ImageConditionOverridesSchema.optional(),
  sortBy: z.enum(["pubDate", "title", "createdAt", "page"]).default("page"),
  sortOrder: z.enum(["asc", "desc"]).default("asc"),
  page: z.number().int().positive().optional(),
  limit: z.number().int().positive().max(100).optional(),
});

/**
 * `layout.placeGun.place` — UID만 전달 (CP-B1).
 * 정확히 articleUid XOR imageUid.
 */
export const layoutPlaceGunPlaceSchema = WriteEnvelopeSchema.extend({
  layoutUid: z.string().min(1),
  targetFrameId: z.string().min(1),
  articleUid: z.string().min(1).optional(),
  imageUid: z.string().min(1).optional(),
  requireRole: z.boolean().default(true),
  overwrite: z.boolean().default(false),
  allowDuplicate: z.boolean().default(false),
  enforceConditions: z.boolean().default(true),
}).refine(
  (v) => (v.articleUid === undefined) !== (v.imageUid === undefined),
  { message: "exactly one of articleUid or imageUid must be provided" },
);
```

type export 블록에 추가:

```ts
export type ArticleConditionOverrides = z.infer<typeof ArticleConditionOverridesSchema>;
export type ImageConditionOverrides = z.infer<typeof ImageConditionOverridesSchema>;
export type LayoutContentArticlesInput = z.infer<typeof layoutContentArticlesSchema>;
export type LayoutContentImagesInput = z.infer<typeof layoutContentImagesSchema>;
export type LayoutPlaceGunPlaceInput = z.infer<typeof layoutPlaceGunPlaceSchema>;
```

> `packages/dto/src/index.ts`가 `export * from './agent/...'` 형태면 자동 노출된다 — 확인만 한다.

**검증**: `pnpm -F @publix/dto typecheck`.

### 2.3 `packages/dto/src/agent/live-session.schema.ts`

`ResMessageSchema`에 선택 필드 2개 추가 (하위호환 — 기존 프레임과 양방향 호환):

```ts
export const ResMessageSchema = z.object({
  t: z.literal("res"),
  id: z.string().min(1),
  ok: z.boolean(),
  revision: z.number().int().nonnegative().optional(),
  code: z.string().optional(),
  /** 사람이 읽을 실패 메시지 (클라이언트가 선택적으로 채움) */
  message: z.string().optional(),
  /** 구조화된 실패 상세 — ROLE_REQUIRED/CONTENT_CONFLICT 등의 안내 */
  details: z.unknown().optional(),
  data: z.unknown().optional(),
});
```

**검증**: `pnpm -F @publix/dto typecheck`.

### 2.4 `packages/core/src/lib/error-codes.ts`

**(a)** `ErrorCode` 객체 — 적절한 도메인 그룹(LAYOUT/AI)에 3개 추가:

```ts
  ROLE_REQUIRED: 'ROLE_REQUIRED',
  CONTENT_CONFLICT: 'CONTENT_CONFLICT',
  CONTENT_CONDITION_MISMATCH: 'CONTENT_CONDITION_MISMATCH',
```

**(b)** `ERROR_MESSAGES_KR`에 추가 (컴파일러가 누락을 강제한다):

```ts
  [ErrorCode.ROLE_REQUIRED]: '배치 대상 프레임에 역할(role)이 지정되어 있지 않습니다.',
  [ErrorCode.CONTENT_CONFLICT]: '대상 프레임에 이미 다른 콘텐츠가 배치되어 있습니다.',
  [ErrorCode.CONTENT_CONDITION_MISMATCH]: '콘텐츠가 현재 지면 조건과 일치하지 않습니다.',
```

**검증**: `pnpm -F @publix/core typecheck`.

---

## 3. B3 — 서버 (apps/api)

### 3.1 신규: `apps/api/src/modules/mcp/page-layout/tools/content-query.tools.ts`

파일 **전체 내용**:

```ts
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { prisma } from "@publix/db";
import {
  DEFAULT_LIMIT,
  MAX_LIMIT,
  layoutContentArticlesSchema,
  layoutContentImagesSchema,
  type ArticleListQuery,
  type ArticleResponse,
  type ImageListQuery,
  type ImageResponse,
  type ArticleConditionOverrides,
  type ImageConditionOverrides,
} from "@publix/dto";
import { ErrorCode } from "@publix/core";
import { HttpError } from "@/lib/http-error";
import { ArticleService } from "@/modules/desk/article/article.service";
import { ImageService } from "@/modules/desk/image/image.service";
import { assertAgentScope, errorContent, toolContent, type McpToolContext } from "../tool-utils";

const articleService = new ArticleService();
const imageService = new ImageService();

/** 조회 응답의 contentPreview 길이. */
const CONTENT_PREVIEW_LIMIT = 200;

/** 지면에서 도출되는 조회 조건 6-tuple. */
export type LayoutConditions = {
  mediaUid: string;
  pubDate: string;
  editionUid: string;
  sectionUid: string;
  regionUid: string | null;
  pageNumber: number;
};

/** 조건 필드의 출처 표기 — 응답 query.sources 값. */
export type QueryFieldSource =
  | "layout"
  | "preset"
  | "override"
  | "removed"
  | "omitted"
  | "ignored:fixed";

/** 정규화 결과 — 실제 적용된 조건과 각 필드의 출처. */
export type NormalizedConditions = {
  effective: {
    mediaUid: string;
    pubDate?: string;
    editionUid?: string;
    sectionUid?: string;
    regionUid?: string;
    pageNumber?: number;
    isFixed?: boolean;
    imageType?: "IMAGE" | "CUT" | "GRAPHIC";
  };
  sources: Record<string, QueryFieldSource>;
};

/**
 * layoutUid에서 지면 조건 6-tuple을 도출한다 (company-scoped).
 *
 * @param companyUid - 에이전트 회사 uid
 * @param layoutUid - 대상 지면 uid
 * @returns 지면 조건. 타사 소속이면 404
 * @throws {HttpError} NOT_FOUND (404) — layout이 없거나 타사 소속
 */
export const resolveLayoutConditions = async (
  companyUid: string,
  layoutUid: string,
): Promise<LayoutConditions> => {
  const layout = await prisma.pageLayout.findFirst({
    where: {
      uid: layoutUid,
      plan: { publish: { media: { companyUid } } },
    },
    select: {
      editionUid: true,
      plan: {
        select: {
          page: true,
          sectionUid: true,
          regionUid: true,
          publish: { select: { pubDate: true, mediaUid: true } },
        },
      },
    },
  });
  if (layout === null) {
    throw new HttpError(404, "Layout not found", ErrorCode.NOT_FOUND);
  }
  return {
    mediaUid: layout.plan.publish.mediaUid,
    pubDate: layout.plan.publish.pubDate,
    editionUid: layout.editionUid,
    sectionUid: layout.plan.sectionUid,
    regionUid: layout.plan.regionUid,
    pageNumber: layout.plan.page,
  };
};

/**
 * preset base + override + isFixed 정규화 (CP-B4~B6).
 *
 * 1. preset base: layout=6-tuple / media=mediaUid만 / fixed=mediaUid+isFixed
 * 2. conditions의 non-undefined 값 override, null은 필터 제거
 * 3. 최종 isFixed===true이면 pubDate/pageNumber/editionUid/regionUid 제거(ignored:fixed)
 *
 * @param layoutConds - 지면 조건
 * @param preset - 조회 기본
 * @param overrides - 사이드바 범위 override (undefined 가능)
 * @returns 정규화된 조건과 출처 표기
 */
export const normalizeConditions = (
  layoutConds: LayoutConditions,
  preset: "layout" | "media" | "fixed",
  overrides: ArticleConditionOverrides | ImageConditionOverrides | undefined,
): NormalizedConditions => {
  const effective: NormalizedConditions["effective"] = { mediaUid: layoutConds.mediaUid };
  const sources: Record<string, QueryFieldSource> = {};

  // 1. preset base
  sources.mediaUid = preset === "layout" ? "layout" : "preset";
  if (preset === "layout") {
    effective.pubDate = layoutConds.pubDate;
    effective.editionUid = layoutConds.editionUid;
    effective.sectionUid = layoutConds.sectionUid;
    effective.pageNumber = layoutConds.pageNumber;
    sources.pubDate = "layout";
    sources.editionUid = "layout";
    sources.sectionUid = "layout";
    sources.pageNumber = "layout";
    if (layoutConds.regionUid !== null) {
      effective.regionUid = layoutConds.regionUid;
      sources.regionUid = "layout";
    } else {
      sources.regionUid = "omitted";
    }
  } else if (preset === "fixed") {
    effective.isFixed = true;
    sources.isFixed = "preset";
  }

  // 2. override 적용 (사이드바 범위 필드만 스키마에 존재한다)
  const ov = overrides ?? {};
  const overrideFields = ["pubDate", "pageNumber", "editionUid", "regionUid"] as const;
  for (const field of overrideFields) {
    const value = ov[field];
    if (value === undefined) continue;
    if (value === null) {
      delete effective[field];
      sources[field] = "removed";
    } else {
      effective[field] = value;
      sources[field] = "override";
    }
  }
  if (ov.isFixed !== undefined) {
    effective.isFixed = ov.isFixed;
    sources.isFixed = "override";
  }
  if ("imageType" in ov && ov.imageType !== undefined) {
    effective.imageType = ov.imageType;
    sources.imageType = "override";
  }

  // 3. isFixed → 날짜/면/판/지역 무시 (사이드바 fixed 모드와 동일, CP-B6)
  if (effective.isFixed === true) {
    for (const field of overrideFields) {
      if (effective[field] !== undefined) {
        delete effective[field];
        sources[field] = "ignored:fixed";
      }
    }
  }

  return { effective, sources };
};

/**
 * 기사 응답을 조회 요약으로 매핑한다.
 *
 * @param article - 기사 응답
 * @param includeContent - true면 본문 전체 포함
 * @returns 요약 (contentPreview는 항상 포함)
 */
const toArticleSummary = (article: ArticleResponse, includeContent: boolean) => {
  const preview = article.content.replace(/\s+/g, " ").trim().slice(0, CONTENT_PREVIEW_LIMIT);
  return {
    uid: article.uid,
    title: article.title,
    byline: article.byline,
    page: article.page,
    pubDate: article.pubDate,
    editionName: article.editionName,
    sectionName: article.sectionName,
    regionUid: article.regionUid,
    charCount: article.charCount,
    manuscriptPages: article.manuscriptPages,
    isFixed: article.isFixed,
    isLock: article.isLock,
    contentPreview: preview,
    ...(includeContent && { content: article.content }),
  };
};

/**
 * 이미지 응답을 조회 요약으로 매핑한다 (바이너리 없음).
 *
 * @param image - 이미지 응답
 * @returns 요약
 */
const toImageSummary = (image: ImageResponse) => ({
  uid: image.uid,
  title: image.title,
  description: image.description,
  width: image.width,
  height: image.height,
  resolution: image.resolution,
  extension: image.extension,
  fileSize: image.fileSize,
  colorType: image.colorType,
  imageType: image.imageType,
  baseCode: image.baseCode,
  page: image.page,
  pubDate: image.pubDate,
  sectionName: image.sectionName,
  regionName: image.regionName,
  isFixed: image.isFixed,
  isLock: image.isLock,
});

/** Registers content-query read tools (articles / images). */
export const registerContentQueryTools = (server: McpServer, ctx: McpToolContext): void => {
  server.registerTool(
    "layout.content.articles",
    {
      description:
        "List articles matching the layout's metadata by default (preset 'layout'). " +
        "conditions overrides the sidebar-scoped filters (pubDate/pageNumber/editionUid/regionUid/isFixed); " +
        "null removes a filter. isFixed:true drops date/page/edition/region like the sidebar's fixed tab.",
      inputSchema: layoutContentArticlesSchema,
      annotations: { readOnlyHint: true },
    },
    async (input) => {
      try {
        assertAgentScope(ctx.agent, "layout:read");
        const layoutConds = await resolveLayoutConditions(ctx.agent.companyUid, input.layoutUid);
        const { effective, sources } = normalizeConditions(layoutConds, input.preset, input.conditions);

        const query: ArticleListQuery = {
          mediaUid: effective.mediaUid,
          ...(effective.pubDate !== undefined && { pubDate: effective.pubDate }),
          ...(effective.editionUid !== undefined && { editionUid: effective.editionUid }),
          ...(effective.sectionUid !== undefined && { sectionUid: effective.sectionUid }),
          ...(effective.regionUid !== undefined && { regionUid: effective.regionUid }),
          ...(effective.pageNumber !== undefined && { pageNumber: effective.pageNumber }),
          ...(effective.isFixed !== undefined && { isFixed: effective.isFixed }),
          sortBy: input.sortBy,
          sortOrder: input.sortOrder,
          ...(input.page !== undefined && { page: input.page }),
          ...(input.limit !== undefined && { limit: input.limit }),
        };

        const result = await articleService.getAll(ctx.agent.companyUid, query);
        return toolContent({
          ok: true,
          layout: { layoutUid: input.layoutUid, ...layoutConds },
          query: { preset: input.preset, effective, sources },
          items: result.items.map((article) => toArticleSummary(article, input.includeContent)),
          total: result.total,
        });
      } catch (error) {
        return errorContent(error);
      }
    },
  );

  server.registerTool(
    "layout.content.images",
    {
      description:
        "List images matching the layout's metadata by default (preset 'layout'). " +
        "Same sidebar-scoped overrides as articles plus imageType. No binary content.",
      inputSchema: layoutContentImagesSchema,
      annotations: { readOnlyHint: true },
    },
    async (input) => {
      try {
        assertAgentScope(ctx.agent, "layout:read");
        const layoutConds = await resolveLayoutConditions(ctx.agent.companyUid, input.layoutUid);
        const { effective, sources } = normalizeConditions(layoutConds, input.preset, input.conditions);

        const query: ImageListQuery = {
          mediaUid: effective.mediaUid,
          ...(effective.pubDate !== undefined && { pubDate: effective.pubDate }),
          ...(effective.editionUid !== undefined && { editionUid: effective.editionUid }),
          ...(effective.sectionUid !== undefined && { sectionUid: effective.sectionUid }),
          ...(effective.regionUid !== undefined && { regionUid: effective.regionUid }),
          ...(effective.pageNumber !== undefined && { pageNumber: effective.pageNumber }),
          ...(effective.isFixed !== undefined && { isFixed: effective.isFixed }),
          ...(effective.imageType !== undefined && { imageType: effective.imageType }),
          sortBy: input.sortBy,
          sortOrder: input.sortOrder,
          ...(input.page !== undefined && { page: input.page }),
          ...(input.limit !== undefined && { limit: input.limit }),
        };

        const result = await imageService.getAll(ctx.agent.companyUid, query);
        return toolContent({
          ok: true,
          layout: { layoutUid: input.layoutUid, ...layoutConds },
          query: { preset: input.preset, effective, sources },
          items: result.items.map(toImageSummary),
          total: result.total,
        });
      } catch (error) {
        return errorContent(error);
      }
    },
  );
};
```

> 참고: `DEFAULT_LIMIT`/`MAX_LIMIT` import는 서비스 기본값과 일치시키기 위한 것이며,
> 실제 limit 처리는 `ArticleService.getAll`이 수행한다. 사용하지 않으면 import에서 제거한다.

### 3.2 신규: `apps/api/src/modules/mcp/page-layout/tools/place-gun.tools.ts`

파일 **전체 내용**:

```ts
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ErrorCode } from "@publix/core";
import { layoutPlaceGunPlaceSchema, type LayoutOp } from "@publix/dto";
import { HttpError } from "@/lib/http-error";
import { errorContent, forwardOps, toolContent, type McpToolContext } from "../tool-utils";
import { resolveLayoutConditions, type LayoutConditions } from "./content-query.tools";

/** Registers the Place Gun placement tool (article/image by uid only). */
export const registerPlaceGunTools = (server: McpServer, ctx: McpToolContext): void => {
  server.registerTool(
    "layout.placeGun.place",
    {
      description:
        "Place one article/image (by uid) into a role-bearing frame using the Place Gun. " +
        "The editor client fetches the content by uid; only the uid crosses the MCP boundary. " +
        "Target must be a title/body (article) or image/caption (image) frame — inside a group or standalone.",
      inputSchema: layoutPlaceGunPlaceSchema,
    },
    async (input) => {
      try {
        // 정확히 articleUid XOR imageUid (스키마 refine이 강제 — 여기는 방어)
        const sourceKind = input.articleUid !== undefined ? ("article" as const) : ("image" as const);
        const sourceUid = sourceKind === "article" ? input.articleUid : input.imageUid;
        if (sourceUid === undefined) {
          throw new HttpError(
            422,
            "exactly one of articleUid or imageUid must be provided",
            ErrorCode.VALIDATION_ERROR,
          );
        }

        // enforceConditions면 지면 조건을 도출해 op에 실은다 (본문 아님, 메타데이터)
        const expectedConditions: LayoutConditions | undefined = input.enforceConditions
          ? await resolveLayoutConditions(ctx.agent.companyUid, input.layoutUid)
          : undefined;

        const op: LayoutOp = {
          op: "placeGun.place",
          targetFrameId: input.targetFrameId,
          sourceKind,
          sourceUid,
          ...(expectedConditions !== undefined && { expectedConditions }),
          enforceConditions: input.enforceConditions,
          requireRole: input.requireRole,
          overwrite: input.overwrite,
          allowDuplicate: input.allowDuplicate,
        };

        const result = await forwardOps(ctx, input, [op], "layout.placeGun.place");
        return toolContent({ ok: true, ...result });
      } catch (error) {
        return errorContent(error);
      }
    },
  );
};
```

> `LayoutConditions`는 서버 내부 타입이다 (DTO에 넣지 않는다) —
> `content-query.tools.ts`에서 export하며 여기서 import한다.

### 3.3 `apps/api/src/modules/mcp/page-layout/tool-utils.ts` 수정

**(a) `statusForCode`** — switch에 case 추가:

```ts
    case ErrorCode.NOT_FOUND:
      return 404;   // 기존 default 502 fallthrough 버그 수정 (CP-B8)
    case ErrorCode.CONTENT_CONFLICT:
      return 409;
    case ErrorCode.ROLE_REQUIRED:
    case ErrorCode.CONTENT_CONDITION_MISMATCH:
      return 422;
```

**(b) `ToolError`** — `message`/`details` 전달 (시그니처 변경):

```ts
/** Tool error that also carries the client's code, revision, message, and details. */
export class ToolError extends Error {
  constructor(
    public status: number,
    public code: string,
    message?: string,
    public revision?: number,
    public details?: unknown,
  ) {
    super(message ?? code);
    this.name = "ToolError";
  }
}
```

**(c) `errorContent`** — `details` 포함:

```ts
export const errorContent = (error: unknown): {
  isError: true;
  content: { type: "text"; text: string }[];
} => {
  const code = /* 기존과 동일 */;
  const message = error instanceof Error ? error.message : "Tool call failed";
  const revision = error instanceof ToolError ? error.revision : undefined;
  const details = error instanceof ToolError ? error.details : undefined;
  return {
    isError: true,
    content: [
      {
        type: "text",
        text: JSON.stringify({
          ok: false,
          code,
          message,
          ...(revision !== undefined && { revision }),
          ...(details !== undefined && { details }),
        }),
      },
    ],
  };
};
```

**(d) `forward`** — 클라이언트 `res.message`/`res.details` 전달 (기존 throw 교체):

```ts
  if (!res.ok) {
    throw new ToolError(
      statusForCode(res.code),
      res.code ?? "Client rejected the request",
      res.message,
      res.revision,
      res.details,
    );
  }
```

**(e) `forwardOps`** — audit에 `sourceUids` 추가. `AgentAuditEntry`(mcp.server.ts)의
`edit` variant에 `sourceUids?: string[]` 필드를 먼저 추가한 뒤:

```ts
  const sourceUids = ops.flatMap((op) =>
    op.op === "placeGun.place" ? [`${op.sourceKind}:${op.sourceUid}`] : [],
  );
  const entry: AgentAuditEntry = {
    kind: "edit",
    // ... 기존 필드 그대로 ...
    ...(sourceUids.length > 0 && { sourceUids }),
    ...(preview !== undefined && preview),
  };
```

### 3.4 `apps/api/src/modules/mcp/page-layout/mcp.server.ts` 수정

- import 추가:

```ts
import { registerContentQueryTools } from "./tools/content-query.tools";
import { registerPlaceGunTools } from "./tools/place-gun.tools";
```

- `registerResourceReadTools(server, ctx);` 호출 **뒤**에 추가:

```ts
  registerContentQueryTools(server, ctx);
  registerPlaceGunTools(server, ctx);
```

### 3.5 `apps/api/src/modules/mcp/page-layout/mcp.server.test.ts` 수정

- `expect(names).toHaveLength(37)` → **`toHaveLength(40)`**
- 이름 배열에 추가:

```ts
        "layout.content.articles",
        "layout.content.images",
        "layout.placeGun.place",
```

**검증**: `pnpm -F @publix/api typecheck && pnpm vitest run apps/api/src/modules/mcp/page-layout/mcp.server.test.ts`

---

## 4. B2 — 클라이언트 (apps/layout-ui)

### 4.1 `apps/layout-ui/src/components/editor/place-gun-helpers.ts` — 순수 빌더 추출

기존 `addArticleToPlaceGun`/`addImageToPlaceGun`을 아래처럼 재구성한다 (매핑 규칙 불변):

```ts
/**
 * 기사 응답을 PlaceGun 항목으로 변환한다 (순수 함수 — 큐 적재 없음).
 *
 * @param article - 기사 응답
 * @returns PlaceGun 항목
 */
export const buildArticlePlaceGunItem = (article: ArticleResponse): PlaceGunItem => ({
  contentType: 'text',
  subType: 'article',
  title: article.title,
  sourceId: article.uid,
  content: {
    uid: article.uid,
    title: article.title,
    body: article.content,
    byline: article.byline ?? '',
  },
});

/**
 * 이미지 응답을 PlaceGun 항목으로 변환한다 (순수 함수).
 *
 * @param image - 이미지 응답
 * @returns PlaceGun 항목 (URL은 기존 규칙 IMAGE/{uid})
 */
export const buildImagePlaceGunItem = (image: ImageResponse): PlaceGunItem => ({
  contentType: 'image',
  subType: 'image',
  title: image.title,
  sourceId: image.uid,
  content: {
    uid: image.uid,
    caption: image.description ?? '',
    url: `IMAGE/${image.uid}`,
    width: image.width,
    height: image.height,
    dpi: image.resolution,
  },
});
```

기존 적재 헬퍼는 빌더를 호출하는 래퍼로 교체 (시그니처 불변 — 호스트 호출부 수정 없음):

```ts
export const addArticleToPlaceGun = (manager: EditManager, article: ArticleResponse): void => {
  appendToPlaceGun(manager, buildArticlePlaceGunItem(article));
};

export const addImageToPlaceGun = (manager: EditManager, image: ImageResponse): void => {
  appendToPlaceGun(manager, buildImagePlaceGunItem(image));
};
```

> URL `IMAGE/{uid}`, `dpi: resolution` 매핑이 사람 배치와 에이전트 배치가 동일 결과를
> 내는 이유다 — 절대 다르게 변경하지 않는다.

### 4.2 신규: `apps/layout-ui/src/lib/place-gun-resolver.ts`

파일 **전체 내용** — 클라이언트 직접 fetch + 조건 검증 (§1.2 원칙 1·3·4 구현체):

```ts
import { ApiError, ErrorCode, fetchApi } from '@publix/core';
import type { ArticleResponse, ImageResponse, PlaceGunPlaceOp, ExpectedConditions } from '@publix/dto';
import type { PlaceGunItem } from 'layout-element/react';
import {
  buildArticlePlaceGunItem,
  buildImagePlaceGunItem,
} from '@/components/editor/place-gun-helpers';
import { PlaceGunSourceError } from '@/lib/live-session-client';

/**
 * placeGun.place op의 sourceUid로 기사/이미지를 fetch해 PlaceGunItem을 만든다.
 *
 * 회사 격리는 이 fetch(사람 인증)가 최종 강제한다 (원칙 3).
 * fetch 실패/조건 불일치는 mutation 전에 PlaceGunSourceError로 변환된다.
 *
 * @param op - placeGun.place op (sourceKind/sourceUid/expectedConditions/enforceConditions)
 * @returns 완성된 PlaceGunItem
 * @throws {PlaceGunSourceError} NOT_FOUND / CONTENT_CONDITION_MISMATCH / INTERNAL_ERROR
 */
export const resolvePlaceGunItem = async (op: PlaceGunPlaceOp): Promise<PlaceGunItem> => {
  try {
    if (op.sourceKind === 'article') {
      const article = await fetchApi<ArticleResponse>(`/desk/article/${op.sourceUid}`);
      assertPlacementConditions(article, op);
      return buildArticlePlaceGunItem(article);
    }
    const image = await fetchApi<ImageResponse>(`/desk/image/${op.sourceUid}`);
    assertPlacementConditions(image, op);
    return buildImagePlaceGunItem(image);
  } catch (error) {
    if (error instanceof PlaceGunSourceError) throw error;
    // fetch 실패(404 등) → 구조화된 에러로 변환
    const status = error instanceof ApiError ? error.status : undefined;
    throw new PlaceGunSourceError(
      status === 404 ? ErrorCode.NOT_FOUND : ErrorCode.INTERNAL_ERROR,
      error instanceof Error ? error.message : 'Failed to fetch place gun source',
      { sourceKind: op.sourceKind, sourceUid: op.sourceUid },
    );
  }
};

/**
 * fetch한 레코드가 지면 조건과 일치하는지 검증한다.
 *
 * isFixed 레코드는 mediaUid 일치만 확인한다 (고정 풀은 날짜·면·판·지역 무관).
 *
 * @param record - fetch한 기사/이미지 응답
 * @param op - placeGun.place op
 * @throws {PlaceGunSourceError} CONTENT_CONDITION_MISMATCH
 */
const assertPlacementConditions = (
  record: ArticleResponse | ImageResponse,
  op: PlaceGunPlaceOp,
): void => {
  if (!(op.enforceConditions ?? true) || op.expectedConditions === undefined) return;
  const expected: ExpectedConditions = op.expectedConditions;

  const actual = {
    mediaUid: record.mediaUid,
    pubDate: record.pubDate,
    editionUid: record.editionUid,
    sectionUid: record.sectionUid,
    regionUid: record.regionUid,
    page: record.page,
  };

  if (actual.mediaUid !== expected.mediaUid || !record.isFixed) {
    // isFixed 레코드는 media 일치만; 그 외는 전 필드 일치
    const mismatched: string[] = [];
    if (actual.mediaUid !== expected.mediaUid) mismatched.push('mediaUid');
    if (!record.isFixed) {
      if (actual.pubDate !== expected.pubDate) mismatched.push('pubDate');
      if (actual.editionUid !== expected.editionUid) mismatched.push('editionUid');
      if (actual.sectionUid !== expected.sectionUid) mismatched.push('sectionUid');
      if (expected.regionUid !== null && actual.regionUid !== expected.regionUid) mismatched.push('regionUid');
      if (actual.page !== expected.pageNumber) mismatched.push('page');
    }
    if (mismatched.length > 0) {
      throw new PlaceGunSourceError(
        ErrorCode.CONTENT_CONDITION_MISMATCH,
        `Content conditions do not match the layout: ${mismatched.join(', ')}`,
        { expected, actual },
      );
    }
  }
};
```

> 구현 시 확인: `ApiError`의 실제 export 위치를 `apps/layout-ui`의 pane
> (`article-pane.tsx`의 catch 블록 import)에서 확인하고 일치시킨다.

### 4.3 `apps/layout-ui/src/lib/live-session-client.ts` 수정

**(a) `PlaceGunSourceError` export** — 파일 상단(옵션 타입 앞)에 추가:

```ts
/** resolvePlaceGunItem 실패를 res로 전달하기 위한 오류. */
export class PlaceGunSourceError extends Error {
  constructor(
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
    this.name = 'PlaceGunSourceError';
  }
}
```

**(b) `LiveSessionClientOptions` 확장**:

```ts
export type LiveSessionClientOptions = {
  // ... 기존 필드 ...
  applyOps: (
    ops: import("@publix/dto").LayoutOp[],
    intent: string,
    sessionKey: string,
    baseRevision: number,
    agentKeyId: string,
    /** placeGun.place op → fetch 완료된 PlaceGunItem */
    resolvedPlaceGunItems?: ReadonlyMap<import("@publix/dto").LayoutOp, PlaceGunItem>,
  ) => ApplyOpsOutcome;

  /** placeGun.place op의 sourceUid로 콘텐츠를 fetch해 PlaceGunItem을 만든다. */
  resolvePlaceGunItem?: (op: import("@publix/dto").PlaceGunPlaceOp) => Promise<PlaceGunItem>;
};
```

> `PlaceGunItem`은 `layout-element/react`에서 `import type`로 추가한다 (파일 헤더 import에 병합).
> `PlaceGunPlaceOp`는 `@publix/dto` import에 추가한다.

**(c) `toResError` 헬퍼** — `PlaceGunSourceError` 클래스 아래에 추가:

```ts
/** resolver 실패를 res 프레임(message/details 포함)으로 변환한다. */
const toResError = (error: unknown): Omit<ResMessage, "t" | "id"> => {
  if (error instanceof PlaceGunSourceError) {
    return {
      ok: false,
      code: error.code,
      ...(error.message !== "" && { message: error.message }),
      ...(error.details !== undefined && { details: error.details }),
    };
  }
  return {
    ok: false,
    code: ErrorCode.INTERNAL_ERROR,
    ...(error instanceof Error && { message: error.message }),
  };
};
```

**(d) `_handleCmdApply`** — 파괴 op 승인 블록(`requestProposalApproval`) **뒤**,
`const outcome = this._options.applyOps(...)` **앞**에 삽입:

```ts
    // ── placeGun.place op 사전 resolve — mutation 전에 fetch 실패를 반환한다 ──
    const placeOps = parsedOps.data.filter(
      (op): op is PlaceGunPlaceOp => op.op === "placeGun.place",
    );
    const resolvedPlaceGunItems = new Map<LayoutOp, PlaceGunItem>();
    if (placeOps.length > 0) {
      const resolver = this._options.resolvePlaceGunItem;
      if (resolver === undefined) {
        this._respond(req.id, {
          ok: false,
          code: ErrorCode.OP_INVALID,
          message: "placeGun resolver is not configured",
        });
        return;
      }
      try {
        const items = await Promise.all(placeOps.map((op) => resolver(op)));
        placeOps.forEach((op, index) => {
          const item = items[index];
          if (item !== undefined) resolvedPlaceGunItems.set(op, item);
        });
      } catch (error) {
        this._respond(req.id, toResError(error));
        return;
      }
    }
    // ──────────────────────────────────────────────────────────────────────

    const outcome = this._options.applyOps(
      parsedOps.data,
      intent,
      sessionKey,
      baseRevision,
      binding.keyId,
      resolvedPlaceGunItems,
    );
```

> `LayoutOp`, `PlaceGunPlaceOp`는 파일 상단 `@publix/dto` import에 추가한다.

**(e) apply 실패 응답에 message 전달** — 기존:

```ts
      : { ok: false, code: outcome.code, revision: outcome.revision };
```

를 다음으로 교체:

```ts
      : { ok: false, code: outcome.code, message: outcome.message, revision: outcome.revision };
```

### 4.4 `apps/layout-ui/src/lib/editor-commands.ts` 수정

**(a) import 추가** (파일 헤더, `@publix/dto` import에):

```ts
  type PlaceGunPlaceOp,
```

그리고 `layout-element` 계열 import에:

```ts
  type PlaceGunItem,
  type PlaceGunContentPlan,
```

**(b) `applyLayoutOps` 시그니처** — 5번째 선택 파라미터 추가:

```ts
export const applyLayoutOps = (
  deps: ApplyOpsDeps,
  ops: LayoutOp[],
  intent: string,
  agentKey: string,
  resolvedPlaceGunItems?: ReadonlyMap<LayoutOp, PlaceGunItem>,
): ApplyOpsOutcome => {
```

**(c) `PlannedOp` union** — 기존 union 뒤에 추가:

```ts
  | { kind: "placeGunPlace"; op: PlaceGunPlaceOp; item: PlaceGunItem; plan: PlaceGunContentPlan }
```

**(d) preflight switch** — `case "lockup.disband"` 앞에 추가:

```ts
      case "placeGun.place": {
        const frame = resolveFrame(deps.element, op.targetFrameId);
        if (frame === null) {
          return fail(ErrorCode.OP_INVALID, `Unknown frame target: ${op.targetFrameId}`, deps.revision);
        }
        // protected role(ad/header)·lock·hidden·조상 보호 — 다른 frame op와 동일 기준.
        // 엔진 plan은 클릭 배치 동작과 동일하게 lock/hidden만 검사하므로
        // MCP의 role 보호 정책은 executor가 부과한다.
        if (isProtectedFrame(frame)) {
          return fail(
            ErrorCode.OP_NOT_ALLOWED,
            `Frame is locked or protected: ${op.targetFrameId}`,
            deps.revision,
          );
        }
        const item = resolvedPlaceGunItems?.get(op);
        if (item === undefined) {
          return fail(ErrorCode.OP_INVALID, `Unresolved placeGun source: ${op.sourceUid}`, deps.revision);
        }

        // Phase A 엔진 API — ID 전달, role 규칙은 엔진이 단일 소스
        const plan = deps.manager.planPlaceGunItem(op.targetFrameId, item);
        if (!plan.ok) {
          // unknown-target / locked / hidden / no-content-element / unsupported-target
          return fail(ErrorCode.OP_NOT_ALLOWED, plan.message, deps.revision);
        }

        if (plan.kind === "text" || plan.kind === "image") {
          // role 엄격 정책 (기본 true)
          if ((op.requireRole ?? true) && plan.missingRoles.length > 0) {
            return fail(
              ErrorCode.ROLE_REQUIRED,
              `Missing roles: ${plan.missingRoles.join(", ")}`,
              deps.revision,
            );
          }
          // 덮어쓰기/중복 정책 — plan.targets의 contentUid에서 판정
          for (const target of plan.targets) {
            const existingUid = target.frame.contentUid;
            if (existingUid === undefined || existingUid === "") continue;
            if (existingUid === item.sourceId) {
              if (!(op.allowDuplicate ?? false)) {
                return fail(
                  ErrorCode.CONTENT_CONFLICT,
                  `Source ${item.sourceId} is already placed in frame ${target.frame.id}`,
                  deps.revision,
                );
              }
            } else if (!(op.overwrite ?? false)) {
              return fail(
                ErrorCode.CONTENT_CONFLICT,
                `Frame ${target.frame.id} already holds content ${existingUid}`,
                deps.revision,
              );
            }
          }
          // groupMember 중복 (group 모드)
          if (
            plan.groupFrame !== undefined &&
            plan.groupFrame.groupMember.includes(item.sourceId) &&
            !(op.allowDuplicate ?? false)
          ) {
            return fail(
              ErrorCode.CONTENT_CONFLICT,
              `Source ${item.sourceId} is already a member of group ${plan.groupFrame.id}`,
              deps.revision,
            );
          }
        }

        planned.push({ kind: "placeGunPlace", op, item, plan });
        break;
      }
```

**(e) `verifyPlacement` 헬퍼** — 파일의 유틸 함수 영역(`fail` 근처)에 추가:

```ts
/**
 * placeGun.place 주입 후 plan targets가 모두 sourceId를 받았는지 검증한다.
 *
 * requireRole이 강제된 시점에는 missingRoles가 비어 있으므로, targets 중 하나라도
 * contentUid를 받지 못했다면 예외 상태다 — 호출자는 abort 후 rollback한다.
 *
 * @param plan - 사전에 계산된 배치 계획
 * @param sourceId - 배치한 소스 uid
 * @returns 성공 여부와 실패 시 에러 코드/메시지
 */
const verifyPlacement = (
  plan: PlaceGunContentPlan,
  sourceId: string,
): { ok: true } | { ok: false; code: ErrorCode; message: string } => {
  if (plan.ok && (plan.kind === "text" || plan.kind === "image")) {
    const stamped = plan.targets.filter((target) => target.frame.contentUid === sourceId);
    if (stamped.length < plan.targets.length) {
      return {
        ok: false,
        code: ErrorCode.OP_INVALID,
        message: `Partial injection: ${stamped.length}/${plan.targets.length} targets received content`,
      };
    }
  }
  return { ok: true };
};
```

**(f) apply switch** — mutation 루프(`for (const item of planned)`)에 `case "frameDelete"` 근처에 추가:

```ts
        case "placeGunPlace": {
          // Phase A 엔진 API — ID 전달
          const result = deps.manager.placeGunItem(item.op.targetFrameId, item.item);
          if (!result.placed) {
            abort(ErrorCode.OP_INVALID, `Place Gun rejected target: ${result.mode}`);
            break;
          }
          const verified = verifyPlacement(item.plan, item.item.sourceId);
          if (!verified.ok) {
            abort(verified.code, verified.message);
            break;
          }
          warnings.push(
            "placeGun.place inverse is not expressible as ops; client history owns rollback",
          );
          break;
        }
```

> `abort(...)` 시 `applyLayoutOps`의 before snapshot rollback이 부분 주입을 되돌린다.
> undo는 snapshot 기반 `layout.undo`로 동작한다 (inverseOps는 warning 위임).
> **큐 저장/복원 코드가 없다** — `placeGunItem`(Phase A)이 큐를 소비하지 않기 때문.

### 4.5 `apps/layout-ui/src/components/editor/layout-editor.tsx` 수정

`new LiveSessionClient({...})` 옵션에 추가 (기존 `applyOps: applyAgentOps` 근처):

```ts
  resolvePlaceGunItem: resolvePlaceGunItemFromLib,
```

그리고 호스트의 `applyAgentOps` 함수 시그니처에 선택 파라미터를 추가해 전달:

```ts
// applyAgentOps가 applyLayoutOps를 감싸는 형태라면:
const applyAgentOps = (
  ops: LayoutOp[],
  intent: string,
  sessionKey: string,
  baseRevision: number,
  agentKey: string,
  resolvedPlaceGunItems?: ReadonlyMap<LayoutOp, PlaceGunItem>,
) =>
  applyLayoutOps(
    { element, manager, pushSnapshot, isRestoring, focusedTextFrameId, revision },
    ops, intent, agentKey, resolvedPlaceGunItems,
  );
```

> import: `import { resolvePlaceGunItem as resolvePlaceGunItemFromLib } from "@/lib/place-gun-resolver";`
> 실제 `applyAgentOps` 구현 형태(파일에서 확인)에 맞춰 파라미터만 전달하면 된다.

**검증**: `pnpm -F @publix/layout-ui typecheck`.

---

## 5. 데이터 흐름 (전체)

```text
Agent
  │  layout.placeGun.place { layoutUid, targetFrameId, articleUid | imageUid, flags, envelope }
  ▼
MCP Server (apps/api)
  │  1. requireSession(layoutUid) — company·user scope, 페어링/키 검증 (forwardOps 내부)
  │  2. enforceConditions면 resolveLayoutConditions → expectedConditions
  │  3. op = { placeGun.place, targetFrameId, sourceKind, sourceUid, expectedConditions, flags }
  │  4. forwardOps → cmd.apply (audit: sourceUids)
  ▼
Live Session Client (apps/layout-ui, 브라우저)
  │  5. 세션 키·scope 검증, idempotency, 파괴 op 승인(해당 없음)
  │  6. placeGun.place op 발견 → resolvePlaceGunItem:
  │       fetchApi GET /desk/article/:uid 또는 /desk/image/:uid  ← 회사 격리 최종 판정
  │       fetch 실패 → mutation 없이 res { ok:false, code, message, details }
  │       조건 검증(isFixed 예외) → PlaceGunItem 빌드
  │  7. applyLayoutOps(ops, …, resolvedPlaceGunItems):
  │       preflight: resolveFrame + isProtectedFrame (executor 정책)
  │                  + planPlaceGunItem(targetFrameId, item) (엔진 — role 단일 소스)
  │                  → ROLE_REQUIRED / CONTENT_CONFLICT 사전 차단
  │       apply:    placeGunItem(targetFrameId, item)
  │       post-verify: affectedFrameIds의 contentUid === sourceUid
  │       실패/부분 주입 → before snapshot rollback
  │  8. snapshot 1회 push (undo 1건) → res { ok:true, data: ApplyResult }
  ▼
MCP Server → Agent에 ApplyResult 반환
```

---

## 6. 그린필드 골든 패스

```text
1.  layout.layouts.list                         → 대상 지면 선택
2.  layout.session.attach { layoutUid }         → sessionKey/scope
3.  layout.document.summary                     → 빈 페이지/프레임 확인
4.  layout.space.scan { pageId }                → 사용 가능 rect 확인
5.  layout.batch.apply                          → role 프레임 생성 (1회 undo)
      - frame.create (group-article, role=group-article)
      - frame.create (title, role=title, type=text-frame, parent=group)
      - frame.create (body, role=body, type=text-frame, parent=group)
      - frame.create (group-image, role=group-image)
      - frame.create (image, role=image, type=image, parent=group-image)
      - frame.create (caption, role=caption, type=text-frame, parent=group-image)
6.  layout.content.articles { layoutUid }       → 지면 조건 후보 조회
7.  layout.placeGun.place { layoutUid, targetFrameId: bodyFrameId, articleUid, envelope }
                                               → title+body 주입, contentUid/groupMember
8.  layout.content.images { layoutUid }
9.  layout.placeGun.place { targetFrameId: imageFrameId, imageUid, envelope }
                                               → image URL + caption 주입
10. layout.thread.link { sourceId, targetId }    → 본문 넘침 시
11. layout.text.get / layout.image.get / layout.document.summary → 검증
12. layout.undo { historyId }                   → 필요 시 원복
```

주의:
- 그룹 배치 시 `targetFrameId`는 **내부 role 프레임**(title/body/image/caption)을 권장한다. 그룹 프레임 자체도 엔진이 그룹 모드로 처리하지만(Phase A §9.7), role 검증은 내부 role 프레임 기준이 명확하다
- `frame.create`에서 `role`을 지정하면 Place Gun이 3-case로 정확히 동작
- role이 없으면 `ROLE_REQUIRED` + details — `layout.frame.setProps { role }` 또는 role 포함 `frame.create`로 보완

---

## 7. 테스트

### 7.1 Unit — apps/api

`mcp.server.test.ts`:
- 도구 수 **40** + 신규 이름 3개 포함
- `layout.placeGun.place`가 `sourceKind`/`sourceUid`만 담은 op를 forward하는지
- audit에 `sourceUids` 기록
- `STALE_REVISION`/`ROLE_REQUIRED` 전파 (fake hub)

`content-query.tools.test.ts` (신규):
- `resolveLayoutConditions` — 회사 격리, 존재하지 않는 layoutUid → 404
- `normalizeConditions` — preset `layout`/`media`/`fixed` base, override 적용, `null` 제거,
  `isFixed: true` 시 date/page/edition/region 무시(`ignored:fixed`), sectionUid는 override 불가
- `layout.content.articles` 핸들러 — 서비스 호출 파라미터(effective 매핑), 응답 구조
  (`layout`/`query.effective`/`query.sources`/`items`/`total`), `includeContent` 기본 false
- 정렬 기본 `page asc`

### 7.2 Unit — apps/layout-ui

`editor-commands.test.ts`:
- preflight: unknown `targetFrameId` → `OP_INVALID`
- protected role(ad/header)/lock → `OP_NOT_ALLOWED`
- resolved map 누락 → `OP_INVALID`
- plan ok=false → `OP_NOT_ALLOWED` (엔진 plan 메시지 전파)
- `requireRole` + missingRoles → `ROLE_REQUIRED`
- 기존 contentUid + `overwrite: false` → `CONTENT_CONFLICT` / `overwrite: true` 통과
- 동일 source 중복 + `allowDuplicate: false` → `CONTENT_CONFLICT` / `true` 통과
- groupMember 중복 → `CONTENT_CONFLICT`
- 주입 성공 → `affectedFrameIds` 전부 contentUid 검증 통과
- post-verify 부분 주입 → abort + rollback (before snapshot 복원)
- 큐 불변 — `placeGunItem`이 큐를 소비하지 않음

`live-session-client.test.ts`:
- `resolvePlaceGunItem` 성공 → resolved map 전달 → applyOps 호출
- fetch 404 → `res { ok:false, code: NOT_FOUND, message, details }` — mutation 없음
- 조건 불일치 → `CONTENT_CONDITION_MISMATCH` + details `{ expected, actual }`
- resolver 미구성 + place op → `OP_INVALID`
- 복수 place op 병렬 resolve
- apply 실패 시 `res.message` 전달 (기존 code/revision에 추가)

`place-gun-resolver.test.ts` (신규, fetchApi mock):
- article/image 각 경로, `IMAGE/{uid}` URL 매핑
- isFixed 레코드 media 일치만 확인

### 7.3 E2E — `e2e/tests/mcp-layout.spec.ts`

- 빈 지면 → role 프레임 생성 → 기사 조회 → UID 배치 → `text.get` 검증
- 이미지 조회 → 배치 → `image.get` (url/caption/dpi) 검증
- role 누락 → `ROLE_REQUIRED` + details
- 그룹 프레임 자체 대상 → 엔진이 그룹 모드로 처리(허용). 내부 role 프레임 대상과 동일한 `requireRole`/충돌 검사를 받는다
- 타사 articleUid → fetch 404 → `NOT_FOUND`
- 조건 불일치 → `CONTENT_CONDITION_MISMATCH` / `enforceConditions: false` 성공
- 기존 내용 + `overwrite: false` → `CONTENT_CONFLICT` / `overwrite: true` 성공
- `layout.undo` 후 원복
- 다건 배치: `layout.batch.apply`에 복수 `placeGun.place` op

### 7.4 명령

```bash
pnpm -F @publix/dto typecheck
pnpm -F @publix/core typecheck
pnpm -F @publix/api typecheck
pnpm -F @publix/layout-ui typecheck
pnpm vitest run apps/api/src/modules/mcp/page-layout/mcp.server.test.ts
pnpm vitest run apps/api/src/modules/mcp/page-layout/content-query.tools.test.ts
pnpm vitest run apps/layout-ui/src/lib/editor-commands.test.ts
pnpm vitest run apps/layout-ui/src/lib/live-session-client.test.ts
pnpm vitest run apps/layout-ui/src/lib/place-gun-resolver.test.ts
pnpm test:e2e
```

---

## 8. 문서/스킬 동기화

| 문서 | 변경 |
|------|------|
| `docs/layout-agent-mcp.md` | §1.2 원칙 10 "엔진 무수정" → "엔진 공개 API 소비 + 승인된 Place Gun headless API(Phase A)" 갱신. §4.2 도구 목록 37→40. §5 op 계약에 `placeGun.place` 추가. §11 코드 배치 표(신규 파일 3개). §15 결정 로그에 CP-B1~B10 |
| `skills/publix-layout/SKILL.md` | 시작 프로토콜에 content query + place 추가. "role 없는 프레임 배치 금지, `ROLE_REQUIRED` 시 role 지정 후 재시도" 명시 |
| `skills/publix-layout/references/field-reference.md` | §6 도구 표(40), §7 필드 사전(조건 모델·preset·sources·role·오류 코드) |
| `skills/publix-layout/references/design-guide.md` | §4 그린필드 레시피를 신규 도구 기준으로 갱신 |
| `skills/publix-layout/references/editing-guide.md` | `ROLE_REQUIRED`/`CONTENT_CONFLICT`/`CONTENT_CONDITION_MISMATCH` 대응 추가 |
| `docs/db-schema.md` | 변경 없음 (스키마 마이그레이션 없음) |
| `apps/api/ENDPOINT.md` | `/mcp/page-layout` 섹션에 도구 수·목록 명시되어 있으면 갱신 |

---

## 9. 작업 순서·의존성

```
Phase A 완료 (엔진 API 빌드 + 검증 통과)   ← 선행 조건
   │
   ▼
B1 — DTO·스키마·에러 코드 (§2)            ← 의존 없음, 가장 먼저
   │
   ├─▶ B2 — 클라이언트 (§4)               ← B1 + Phase A 의존
   │
   └─▶ B3 — 서버 (§3)                     ← B1 의존 (B2와 병렬 가능)
          │
          ▼
       B4 — 테스트 (§7)                   ← B2 + B3 완료 후
          │
          ▼
       B5 — 문서/스킬 동기화 (§8)          ← B3 도구 목록 확정 후 (B4와 병렬 가능)
```

---

## 10. 설계 결정 기록

| # | 결정 | 근거 |
|---|------|------|
| CP-B1 | MCP 요청에는 **UID만** 전달, 클라이언트가 직접 fetch | 본문이 MCP/WS를 오가지 않음. 회사 격리는 사람 인증 fetch가 최종 강제. 서버 무의미 이중 조회 제거 |
| CP-B2 | Place Gun 큐 관리 도구 없음 | 큐는 편집자의 내부 상태. `placeGunItem`이 큐를 소비하지 않으므로 에이전트가 큐를 만질 일이 없다 |
| CP-B3 | role 규칙은 엔진(`planPlaceGunItem`)이 단일 소스 | layout-ui 규칙 복제(`place-gun-plan.ts`안) 제거 — 규칙 이중화 방지 |
| CP-B4 | 조회 조건은 **사이드바 리스트 필터 범위**로 한정 | `deptUid`/`search`/`isLock`/`baseCode`/`sectionUid`는 리스트 필터가 아님(폼 필드). UI로 할 수 없는 것을 에이전트만 할 수 있게 하지 않는다 |
| CP-B5 | `mediaUid`는 지면 값으로 고정 | 회사 내 타 매체 조회는 요구 사항에서 제외 (사용자 확정) |
| CP-B6 | `isFixed: true` 시 날짜/면/판/지역 필터 **무시** | 사이드바 fixed 모드에서 해당 컨트롤이 disabled — 동일 동작. 무시값은 `sources: ignored:fixed`로 투명 노출 |
| CP-B7 | 정렬 기본 `page asc` | 사이드바 초기 정렬과 동일 (사용자 확정) |
| CP-B8 | `NOT_FOUND → 404` 매핑 수정 | 기존 `statusForCode` default fallthrough(502) 버그 수정 |
| CP-B9 | 광고/패턴 MCP 도구 **미추가** | 엔진(Phase A)이 커버하므로 도구만 나중에 확장하면 된다 (사용자 확정) |
| CP-B10 | `enforceConditions: false` 예외 허용 | 다른 조건으로 조회한 콘텐츠의 의도적 배치 허용. 명시적 opt-in + audit (사용자 확정) |

---

## 11. 구현 노트 (설계 대비)

구현 후 확정된 차이점. **코드가 진실**이며 본 표는 추적용이다.

| # | 설계 | 구현 | 이유 |
|---|---|---|---|
| I-1 | `PlaceGunSourceError`를 `live-session-client.ts`에 정의 | `place-gun-resolver.ts`에 정의하고 `live-session-client.ts`가 재-export | `resolver → client` 역참조(순환)를 만들지 않기 위해. 공개 이름/계약은 동일 |
| I-2 | AI 틀넘침 자동 맞춤 별도 트리거 미명시 | `ApplyOpsDeps.onPlaceGunPlaced(frames)` 추가 → 호스트가 `useAiFitLoop().armFitCheck(frames)` 호출 | `placeGunItem`은 `placeGunBefore`를 발행하지 않고, 배치 종료 시 `readPageDataFlushed`의 `flushRender()`가 `render-complete`를 **동기 발행**한다. 따라서 apply 루프 안(주입 직후·flush 이전)에서 무장해야 이벤트를 놓치지 않는다 |
| I-3 | `ApplyOpsSuccess` 변경 없음 | `placedFrames?: LayoutFrameElement[]` 추가 | 클라이언트 내부 전용(직렬화 안 됨) — 테스트/호스트 관찰용 |
| I-4 | `toArticleSummary(article: ArticleResponse)` | 서비스 반환 `Formatted*`(인덱스 시그니처)에서 방어적 필드 좁힘 | `ArticleService.getAll`은 `FormattedArticle`을 반환하므로 DTO 타입 캐스팅 대신 런타임 좁힘으로 MCP JSON 오염을 막는다 |
| I-5 | `preset: "fixed"`가 section 포함 여부 불명시 | `mediaUid` + `isFixed:true`만 (section 미포함) | §2.1 `normalizeConditions` 지침 준수. 날짜/면/판/지역과 section 중 리스트 필터만 남기지 않고 고정 풀 전체를 본다 |
| I-6 | `element` 패턴 `createdFrameIds` 미반환 | `ApplyResult.createdIds`에 합산 | 응답 계약을 늘리지 않고 생성 프레임 id를 노출. Phase B 도구는 article/image만 생성하므로 실제로는 발생하지 않음 |
| I-7 | `DEFAULT_LIMIT`/`MAX_LIMIT` import 예시 | import하지 않음 | 서비스가 limit을 처리하므로 미사용 import 제거 |
| I-8 | `requireRole: true`가 `missingRoles`만 검사 | `plan.mode`가 `*-fallback`이면 `ROLE_REQUIRED`로 거부 | 엔진은 role 없는 프레임에 `{ mode: "article-fallback", missingRoles: [] }`를 반환하므로 missingRoles만으로는 차단되지 않는다(엔진 클릭 호환). 상세: `details: { mode, missingRoles }` |
| I-9 | `ROLE_REQUIRED`/`CONTENT_CONFLICT` details 미정의 | `ApplyOpsFailure.details` 추가 + `res.details` 전달 | §2.3/§5 흐름의 구조화 안내 계약 이행 |
| I-10 | scope는 `targetFrameId`만 검사 | `frames`/`pages` scope에서 plan 확장 대상(형제 role 프레임·group)도 검사. 검사 전 `ensureMounted(targetFrameId)`로 parked page를 마운트 | 그룹 배치는 형제/그룹을 함께 수정하므로 승인 범위를 넘는 쓰기를 차단. 미마운트 시 plan이 `unknown-target`으로 실패해 검사가 누락되는 것을 방지 |
| I-11 | 핸들러/`normalizeConditions` 코드 형태 | override 헬퍼 + 공통 `resolveQueryContext`/`resolvePaging` | 중복 제거. `limit`만 준 경우 `page: 1`로 승격해 무제한 조회 방지 |
| I-12 | §7.3 E2E를 `e2e/tests/mcp-layout.spec.ts`에 추가 | 별도 파일 `e2e/tests/mcp-content-place.spec.ts` + `e2e/lib/api.ts`에 기사/이미지 시드 헬퍼(`getDeptUid`/`createArticle`/`createImage`/`deleteArticle`/`deleteImage`) 추가 | 기존 `mcp-layout.spec.ts`는 기본 layout 도구의 단일 직렬 스위트(1000줄)이고, 콘텐츠 조회·Place Gun 시나리오는 role 프레임 + REST 시드라는 별도 픽스처/설정을 요구한다. 독립 실행·격리를 위해 별도 파일로 분리 |
| I-13 | `preset: "layout"`이 6-tuple 전체(`sectionUid`·`regionUid` 포함, `isFixed`·`imageType` 미지정) 기본, `assertPlacementConditions`도 6-tuple 검사 | UI 사이드바(`EditorSidebar`→`ArticlePane`/`ImagePane`) 기본 필터와 동일하게 정렬: `preset: "layout"`은 `mediaUid`+`pubDate`+`editionUid`+`pageNumber`+`isFixed:false`(이미지는 `preset` `layout`/`fixed` 모두 `imageType:"IMAGE"` 기본), `sectionUid`·`regionUid`는 기본 생략(`omitted`). `isFixed`/`imageType`도 `null`로 필터 해제 가능. `assertPlacementConditions`도 `mediaUid`/`pubDate`/`editionUid`/`page` 기준으로 정렬 | 실제 UI 사이드바는 `sectionUid` 필터가 없고 `regionUid`를 기본 `"전체"`로 두며 `isFixed:false`/`imageType:"IMAGE"`가 기본값이다. 기존 DB의 `regionUid: null` 기사·이미지가 UI에서는 보이지만 MCP 기본 호출에서는 0건이 되고 배치도 막히는 문제를 해소해 UI↔MCP 기본 동작을 완전히 일치시킴 |
| I-14 | 매체 종속 코드(`/code/{edition,page,region,section}`) MCP 도구 미포함(도구 40종) | `resource-read.tools.ts` + `tool.schema.ts`(`MediaScopedCodeListSchema`)에 `layout.editions.list`·`layout.pages.list`·`layout.regions.list`·`layout.sections.list` 4종 추가(도구 총 **44종**). `mediaUid` 또는 `layoutUid` 필수(회사 범위 `isUse: true`, `sort asc`). 단위 테스트(`resource-read.tools.test.ts` 8건)·E2E(시나리오 10)·문서/스킬 동기화 완료 | 에이전트가 `layout.content.articles`/`images`에 다른 `editionUid`·`regionUid`·`pageNumber` 조건을 주려면 매체에 종속된 `/code` 목록을 MCP로 먼저 조회할 수 있어야 함 |

### 확인된 호스트 인계 4항목 매핑

| 항목(Phase A §9.12) | 처리 위치 |
|---|---|
| element 패턴 `layoutAdd` 미발행 → 동기화/undo | `applyLayoutOps` 배치 종료 `pushSnapshot` + 호스트 `syncPageDataFromElement()` (모든 op 공통) |
| `placeGunBefore` 미발행 → AI 자동 맞춤 | `onPlaceGunPlaced` → `useAiFitLoop().armFitCheck` (I-2) |
| 동일 UID 재주입 시 `framePropertyChange` 없음 | 스냅샷/응답은 이벤트와 무관하게 생성되고, 후검증은 `contentUid`를 직접 읽는다 |
| 가상화(parked page) 선행 마운트 | preflight의 `layoutOpTargetIds` → `deps.ensureMounted(targetFrameId)` |

### 남은 과제

| 항목 | 상태 | 사유·필요 조건 |
|---|---|---|
| §7.3 E2E 시나리오(10종) | **완료** | `e2e/tests/mcp-content-place.spec.ts`(I-12~I-14)에 10개 시나리오 구현 및 라이브 스택 실행 통과(**10 passed, 16.4s** — UI 사이드바 `/desk/article`·`/desk/image` 기본 조회 일치 검증 + `/code` 4종 일치 검증 포함) |
| 나머지 Phase B 구현 | **완료** | DTO·서버·클라이언트·단위 테스트·문서/스킬 동기화. `tsc --noEmit` 4개 패키지 + `e2e/tsconfig.json` 통과, 단위 테스트 `api` `modules/mcp/page-layout` 45 passed / `layout-ui`(`place-gun-resolver`·`live-session-client`·`editor-commands`) 98 passed |
