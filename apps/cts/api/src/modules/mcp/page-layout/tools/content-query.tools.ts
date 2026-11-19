import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { prisma } from "@publix/cts-db";
import {
  layoutContentArticlesSchema,
  layoutContentImagesSchema,
  type ArticleConditionOverrides,
  type ArticleListQuery,
  type ImageConditionOverrides,
  type ImageListQuery,
} from "@publix/cts-dto";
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

/** 조건 필드의 출처 표기 — 응답 `query.sources` 값. */
export type QueryFieldSource =
  | "layout"
  | "preset"
  | "override"
  | "removed"
  | "omitted"
  | "ignored:fixed";

/**
 * Narrows sidebar overrides to the image variant, which adds `imageType`.
 *
 * @param value - Article or image condition overrides.
 * @returns True when `value` carries `imageType`.
 */
const isImageOverrides = (
  value: ArticleConditionOverrides | ImageConditionOverrides,
): value is ImageConditionOverrides => "imageType" in value;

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
 * @example
 * ```typescript
 * const conditions = await resolveLayoutConditions(agent.companyUid, "layout-1");
 * // => { mediaUid, pubDate, editionUid, sectionUid, regionUid, pageNumber }
 * ```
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
 * preset base + override + isFixed 정규화 (UI 사이드바 기본 필터와 동일).
 *
 * 1. preset base:
 *    - `layout`: `mediaUid` + `pubDate` + `editionUid` + `pageNumber` + `isFixed: false`
 *      (이미지는 `imageType: "IMAGE"` 포함; `sectionUid`/`regionUid`는 UI 기본값과 같이 생략)
 *    - `media`: `mediaUid`만
 *    - `fixed`: `mediaUid` + `isFixed: true` (이미지는 `imageType: "IMAGE"` 포함)
 * 2. conditions의 non-undefined 값 override, `null`은 필터 제거
 * 3. 최종 `isFixed === true`이면 `pubDate`/`pageNumber`/`editionUid`/`regionUid` 제거(`ignored:fixed`)
 *
 * @param layoutConds - 지면 조건 6-tuple
 * @param preset - 조회 기본
 * @param overrides - 사이드바 범위 override (`undefined` 가능)
 * @param kind - 콘텐츠 종류 (`"article"` | `"image"`, 기본 `"article"`)
 * @returns 정규화된 조건과 필드별 출처 표기
 * @example
 * ```typescript
 * const { effective, sources } = normalizeConditions(conditions, "layout", {
 *   pageNumber: null,
 *   isFixed: true,
 * });
 * // effective: { mediaUid, isFixed: true }
 * // sources: { pubDate: "ignored:fixed", pageNumber: "removed", ... }
 * ```
 */
export const normalizeConditions = (
  layoutConds: LayoutConditions,
  preset: "layout" | "media" | "fixed",
  overrides: ArticleConditionOverrides | ImageConditionOverrides | undefined,
  kind: "article" | "image" = "article",
): NormalizedConditions => {
  const effective: NormalizedConditions["effective"] = { mediaUid: layoutConds.mediaUid };
  const sources: Record<string, QueryFieldSource> = {};

  sources.mediaUid = preset === "layout" ? "layout" : "preset";
  if (preset === "layout") {
    effective.pubDate = layoutConds.pubDate;
    effective.editionUid = layoutConds.editionUid;
    effective.pageNumber = layoutConds.pageNumber;
    effective.isFixed = false;
    sources.pubDate = "layout";
    sources.editionUid = "layout";
    sources.pageNumber = "layout";
    sources.isFixed = "preset";
    sources.sectionUid = "omitted";
    sources.regionUid = "omitted";
    if (kind === "image") {
      effective.imageType = "IMAGE";
      sources.imageType = "preset";
    }
  } else if (preset === "fixed") {
    effective.isFixed = true;
    sources.isFixed = "preset";
    if (kind === "image") {
      effective.imageType = "IMAGE";
      sources.imageType = "preset";
    }
  }

  const ov = overrides ?? {};
  const setStringFilter = (
    key: "pubDate" | "editionUid" | "regionUid",
    value: string | null | undefined,
  ): void => {
    if (value === undefined) return;
    if (value === null) {
      delete effective[key];
      sources[key] = "removed";
      return;
    }
    effective[key] = value;
    sources[key] = "override";
  };

  setStringFilter("pubDate", ov.pubDate);
  setStringFilter("editionUid", ov.editionUid);
  setStringFilter("regionUid", ov.regionUid);

  if (ov.pageNumber !== undefined) {
    if (ov.pageNumber === null) {
      delete effective.pageNumber;
      sources.pageNumber = "removed";
    } else {
      effective.pageNumber = ov.pageNumber;
      sources.pageNumber = "override";
    }
  }
  if (ov.isFixed !== undefined) {
    if (ov.isFixed === null) {
      delete effective.isFixed;
      sources.isFixed = "removed";
    } else {
      effective.isFixed = ov.isFixed;
      sources.isFixed = "override";
    }
  }
  if (overrides !== undefined && isImageOverrides(overrides) && overrides.imageType !== undefined) {
    if (overrides.imageType === null) {
      delete effective.imageType;
      sources.imageType = "removed";
    } else {
      effective.imageType = overrides.imageType;
      sources.imageType = "override";
    }
  }

  if (effective.isFixed === true) {
    const ignoreForFixed = (key: "pubDate" | "editionUid" | "regionUid"): void => {
      if (effective[key] === undefined) return;
      delete effective[key];
      sources[key] = "ignored:fixed";
    };
    ignoreForFixed("pubDate");
    ignoreForFixed("editionUid");
    ignoreForFixed("regionUid");
    if (effective.pageNumber !== undefined) {
      delete effective.pageNumber;
      sources.pageNumber = "ignored:fixed";
    }
  }

  return { effective, sources };
};

/**
 * Service responses spread Prisma scalars onto an index-signature record, so
 * every surfaced field is narrowed here instead of trusting the index type.
 */
type ContentRecord = Record<string, unknown>;

/**
 * Reads a string field, defaulting to the empty string.
 *
 * @param record - Article/image service record.
 * @param key - Field name.
 * @returns The string value, or `""` when absent or non-string.
 */
const readString = (record: ContentRecord, key: string): string => {
  const value = record[key];
  return typeof value === "string" ? value : "";
};

/**
 * Reads a nullable string field.
 *
 * @param record - Article/image service record.
 * @param key - Field name.
 * @returns The string value, or `null` when absent or non-string.
 */
const readNullableString = (record: ContentRecord, key: string): string | null => {
  const value = record[key];
  return typeof value === "string" ? value : null;
};

/**
 * Reads a number field, defaulting to `0`.
 *
 * @param record - Article/image service record.
 * @param key - Field name.
 * @returns The numeric value, or `0` when absent or non-number.
 */
const readNumber = (record: ContentRecord, key: string): number => {
  const value = record[key];
  return typeof value === "number" ? value : 0;
};

/**
 * Reads a boolean flag.
 *
 * @param record - Article/image service record.
 * @param key - Field name.
 * @returns True only when the field is exactly `true`.
 */
const readBoolean = (record: ContentRecord, key: string): boolean => record[key] === true;

/**
 * 기사 응답을 조회 요약으로 매핑한다.
 *
 * @param article - 기사 서비스 레코드
 * @param includeContent - true면 본문 전체 포함
 * @returns 요약 (contentPreview는 항상 포함)
 */
const toArticleSummary = (article: ContentRecord, includeContent: boolean) => {
  const content = readString(article, "content");
  const preview = content.replace(/\s+/g, " ").trim().slice(0, CONTENT_PREVIEW_LIMIT);
  return {
    uid: readString(article, "uid"),
    title: readString(article, "title"),
    byline: readNullableString(article, "byline"),
    page: readNumber(article, "page"),
    pubDate: readString(article, "pubDate"),
    editionName: readString(article, "editionName"),
    sectionName: readString(article, "sectionName"),
    regionUid: readNullableString(article, "regionUid"),
    charCount: readNumber(article, "charCount"),
    manuscriptPages: readNumber(article, "manuscriptPages"),
    isFixed: readBoolean(article, "isFixed"),
    isLock: readBoolean(article, "isLock"),
    contentPreview: preview,
    ...(includeContent && { content }),
  };
};

/**
 * 이미지 응답을 조회 요약으로 매핑한다 (바이너리 없음).
 *
 * @param image - 이미지 서비스 레코드
 * @returns 요약
 */
const toImageSummary = (image: ContentRecord) => ({
  uid: readString(image, "uid"),
  title: readString(image, "title"),
  description: readNullableString(image, "description"),
  width: readNumber(image, "width"),
  height: readNumber(image, "height"),
  resolution: readNumber(image, "resolution"),
  extension: readString(image, "extension"),
  fileSize: readNumber(image, "fileSize"),
  colorType: readString(image, "colorType"),
  imageType: readString(image, "imageType"),
  baseCode: readNumber(image, "baseCode"),
  page: readNumber(image, "page"),
  pubDate: readString(image, "pubDate"),
  sectionName: readString(image, "sectionName"),
  regionName: readNullableString(image, "regionName"),
  isFixed: readBoolean(image, "isFixed"),
  isLock: readBoolean(image, "isLock"),
});

/** Normalized layout conditions plus per-field provenance. */
type NormalizedQueryContext = {
  layoutConds: LayoutConditions;
  effective: NormalizedConditions["effective"];
  sources: Record<string, QueryFieldSource>;
};

/**
 * Resolves the layout conditions and applies preset/overrides for a read tool.
 *
 * @param ctx - Shared tool context (agent identity, scopes).
 * @param layoutUid - Target layout uid.
 * @param preset - Query preset.
 * @param conditions - Sidebar-scoped overrides.
 * @param kind - Content kind (`"article"` or `"image"`).
 * @returns Layout tuple, effective conditions, and provenance.
 * @throws {HttpError} 403 when the agent lacks `layout:read`; 404 for a foreign layout.
 */
const resolveQueryContext = async (
  ctx: McpToolContext,
  layoutUid: string,
  preset: "layout" | "media" | "fixed",
  conditions: ArticleConditionOverrides | ImageConditionOverrides | undefined,
  kind: "article" | "image",
): Promise<NormalizedQueryContext> => {
  assertAgentScope(ctx.agent, "layout:read");
  const layoutConds = await resolveLayoutConditions(ctx.agent.companyUid, layoutUid);
  const { effective, sources } = normalizeConditions(layoutConds, preset, conditions, kind);
  return { layoutConds, effective, sources };
};

/**
 * Resolves pagination without falling back to an unbounded query.
 *
 * `ArticleService.getAll`/`ImageService.getAll` only apply `limit` when `page`
 * is present, so `limit` alone is promoted to page 1.
 *
 * @param input - Tool pagination arguments.
 * @returns Query pagination (`page`/`limit`) to spread into the service query.
 */
const resolvePaging = (input: {
  page?: number;
  limit?: number;
}): { page?: number; limit?: number } => {
  if (input.page !== undefined) {
    return { page: input.page, ...(input.limit !== undefined && { limit: input.limit }) };
  }
  if (input.limit !== undefined) return { page: 1, limit: input.limit };
  return {};
};

/** Registers content-query read tools (articles / images). */
export const registerContentQueryTools = (server: McpServer, ctx: McpToolContext): void => {
  server.registerTool(
    "layout.content.articles",
    {
      description:
        "List articles matching the editor sidebar's default filters (preset 'layout': " +
        "mediaUid, pubDate, editionUid, pageNumber, isFixed:false; regionUid and sectionUid omitted). " +
        "conditions overrides the sidebar-scoped filters (pubDate/pageNumber/editionUid/regionUid/isFixed); " +
        "null removes a filter. isFixed:true drops date/page/edition/region like the sidebar's fixed tab.",
      inputSchema: layoutContentArticlesSchema,
      annotations: { readOnlyHint: true },
    },
    async (input) => {
      try {
        const { layoutConds, effective, sources } = await resolveQueryContext(
          ctx,
          input.layoutUid,
          input.preset,
          input.conditions,
          "article",
        );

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
          ...resolvePaging(input),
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
        "List images matching the editor sidebar's default filters (preset 'layout': " +
        "mediaUid, pubDate, editionUid, pageNumber, isFixed:false, imageType:'IMAGE'; regionUid and sectionUid omitted). " +
        "Same sidebar-scoped overrides as articles plus imageType (null removes the filter). No binary content.",
      inputSchema: layoutContentImagesSchema,
      annotations: { readOnlyHint: true },
    },
    async (input) => {
      try {
        const { layoutConds, effective, sources } = await resolveQueryContext(
          ctx,
          input.layoutUid,
          input.preset,
          input.conditions,
          "image",
        );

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
          ...resolvePaging(input),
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
