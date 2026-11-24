import { ApiError, ErrorCode, buildQueryString, fetchApi } from "@publix/core";
import {
  CTS_CONTENT_QUERY_TOOL_SPECS,
  CTS_MEDIA_CODE_TOOL_SPECS,
  CTS_PLACE_GUN_TOOL_SPEC,
  type ArticleConditionOverrides,
  type ArticleListResponse,
  type ArticleResponse,
  type EditionListResponse,
  type ImageConditionOverrides,
  type ImageListResponse,
  type ImageResponse,
  type PageLayoutResponse,
  type PageListResponse,
  type RegionListResponse,
  type SectionListResponse,
  type WebMcpContentArticlesInput,
  type WebMcpContentImagesInput,
} from "@publix/cts-dto";
import { toToolJsonSchema, type ExpectedConditions, type PlaceGunPlaceOp } from "@publix/dto";
import {
  WEBMCP_AGENT_BINDING,
  WEBMCP_SESSION_KEY,
  executionResultToWebMcp,
  webMcpErrorResult,
  webMcpJsonResult,
  type LayoutAgentExecutor,
  type WebMcpToolDefinition,
} from "@publix/layout-editor";

const CONTENT_PREVIEW_LIMIT = 200;

const MEDIA_CODE_ENDPOINTS: Record<
  (typeof CTS_MEDIA_CODE_TOOL_SPECS)[number]["resource"],
  string
> = {
  editions: "/code/edition",
  pages: "/code/page",
  regions: "/code/region",
  sections: "/code/section",
};

type CodeListResponse =
  | EditionListResponse
  | PageListResponse
  | RegionListResponse
  | SectionListResponse;

type EffectiveQueryFilters = {
  mediaUid: string;
  pubDate?: string;
  editionUid?: string;
  regionUid?: string;
  pageNumber?: number;
  isFixed?: boolean;
  imageType?: "IMAGE" | "CUT" | "GRAPHIC";
};

const normalizeHostConditions = (
  pageLayout: PageLayoutResponse,
  preset: "layout" | "media" | "fixed",
  overrides: ArticleConditionOverrides | ImageConditionOverrides | undefined,
  kind: "article" | "image",
): { effective: EffectiveQueryFilters; sources: Record<string, string> } => {
  const effective: EffectiveQueryFilters = { mediaUid: pageLayout.mediaUid };
  const sources: Record<string, string> = {
    mediaUid: preset === "layout" ? "layout" : "preset",
  };

  if (preset === "layout") {
    effective.pubDate = pageLayout.pubDate;
    effective.editionUid = pageLayout.editionUid;
    effective.pageNumber = pageLayout.page;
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
  const applyString = (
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

  applyString("pubDate", ov.pubDate);
  applyString("editionUid", ov.editionUid);
  applyString("regionUid", ov.regionUid);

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
  if (overrides !== undefined && "imageType" in overrides && overrides.imageType !== undefined) {
    if (overrides.imageType === null) {
      delete effective.imageType;
      sources.imageType = "removed";
    } else {
      effective.imageType = overrides.imageType;
      sources.imageType = "override";
    }
  }

  if (effective.isFixed === true) {
    for (const key of ["pubDate", "editionUid", "regionUid"] as const) {
      if (effective[key] !== undefined) {
        delete effective[key];
        sources[key] = "ignored:fixed";
      }
    }
    if (effective.pageNumber !== undefined) {
      delete effective.pageNumber;
      sources.pageNumber = "ignored:fixed";
    }
  }

  return { effective, sources };
};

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

const toHostError = (error: unknown) => {
  if (error instanceof ApiError) {
    return webMcpErrorResult(
      error.code ?? ErrorCode.INTERNAL_ERROR,
      error.message,
    );
  }
  return webMcpErrorResult(
    ErrorCode.INTERNAL_ERROR,
    error instanceof Error ? error.message : "Host tool call failed",
  );
};

const deriveExpectedConditions = (pageLayout: PageLayoutResponse): ExpectedConditions => ({
  mediaUid: pageLayout.mediaUid,
  pubDate: pageLayout.pubDate,
  editionUid: pageLayout.editionUid,
  sectionUid: pageLayout.sectionName !== "" ? pageLayout.sectionName : "default",
  regionUid: pageLayout.regionUid !== "" ? pageLayout.regionUid : null,
  pageNumber: pageLayout.page,
});

/**
 * Builds the 7 CTS host-domain WebMCP tools (4 media codes + 2 content queries +
 * Place Gun placement) so browser WebMCP sessions have feature parity with the
 * remote CTS MCP server.
 */
export const buildCtsWebMcpTools = ({
  pageLayout,
  executor,
}: {
  pageLayout: PageLayoutResponse;
  executor: LayoutAgentExecutor;
}): WebMcpToolDefinition[] => {
  const tools: WebMcpToolDefinition[] = [];

  for (const spec of CTS_MEDIA_CODE_TOOL_SPECS) {
    tools.push({
      name: spec.name,
      description: spec.description,
      inputSchema: toToolJsonSchema(spec.webMcpInputSchema),
      ...(spec.annotations !== undefined && { annotations: spec.annotations }),
      execute: async (rawInput) => {
        const parsed = spec.webMcpInputSchema.safeParse(rawInput ?? {});
        if (!parsed.success) {
          return webMcpErrorResult(
            ErrorCode.VALIDATION_ERROR,
            parsed.error.issues[0]?.message ?? "Invalid input",
          );
        }
        const data = parsed.data as { mediaUid?: string };
        const mediaUid = data.mediaUid ?? pageLayout.mediaUid;
        try {
          const qs = buildQueryString({ mediaUid, isUse: true });
          const res = await fetchApi<CodeListResponse>(`${MEDIA_CODE_ENDPOINTS[spec.resource]}${qs}`);
          const items = res?.items ?? [];
          return webMcpJsonResult({
            ok: true,
            mediaUid,
            items,
            total: res?.total ?? items.length,
          });
        } catch (error) {
          return toHostError(error);
        }
      },
    });
  }

  for (const spec of CTS_CONTENT_QUERY_TOOL_SPECS) {
    tools.push({
      name: spec.name,
      description: spec.description,
      inputSchema: toToolJsonSchema(spec.webMcpInputSchema),
      ...(spec.annotations !== undefined && { annotations: spec.annotations }),
      execute: async (rawInput) => {
        const parsed = spec.webMcpInputSchema.safeParse(rawInput ?? {});
        if (!parsed.success) {
          return webMcpErrorResult(
            ErrorCode.VALIDATION_ERROR,
            parsed.error.issues[0]?.message ?? "Invalid input",
          );
        }
        try {
          if (spec.contentKind === "articles") {
            const input = parsed.data as WebMcpContentArticlesInput;
            const { effective, sources } = normalizeHostConditions(
              pageLayout,
              input.preset,
              input.conditions,
              "article",
            );
            const qs = buildQueryString({
              ...effective,
              sortBy: input.sortBy,
              sortOrder: input.sortOrder,
              ...(input.page !== undefined && { page: input.page }),
              ...(input.limit !== undefined && {
                page: input.page ?? 1,
                limit: input.limit,
              }),
            });
            const res = await fetchApi<ArticleListResponse>(`/desk/article${qs}`);
            const items = res?.items ?? [];
            return webMcpJsonResult({
              ok: true,
              layout: {
                layoutUid: pageLayout.uid,
                mediaUid: pageLayout.mediaUid,
                pubDate: pageLayout.pubDate,
                editionUid: pageLayout.editionUid,
                regionUid: pageLayout.regionUid,
                pageNumber: pageLayout.page,
              },
              query: { preset: input.preset, effective, sources },
              items: items.map((item) => toArticleSummary(item, input.includeContent)),
              total: res?.total ?? items.length,
            });
          }

          const input = parsed.data as WebMcpContentImagesInput;
          const { effective, sources } = normalizeHostConditions(
            pageLayout,
            input.preset,
            input.conditions,
            "image",
          );
          const qs = buildQueryString({
            ...effective,
            sortBy: input.sortBy,
            sortOrder: input.sortOrder,
            ...(input.page !== undefined && { page: input.page }),
            ...(input.limit !== undefined && {
              page: input.page ?? 1,
              limit: input.limit,
            }),
          });
          const res = await fetchApi<ImageListResponse>(`/desk/image${qs}`);
          const items = res?.items ?? [];
          return webMcpJsonResult({
            ok: true,
            layout: {
              layoutUid: pageLayout.uid,
              mediaUid: pageLayout.mediaUid,
              pubDate: pageLayout.pubDate,
              editionUid: pageLayout.editionUid,
              regionUid: pageLayout.regionUid,
              pageNumber: pageLayout.page,
            },
            query: { preset: input.preset, effective, sources },
            items: items.map(toImageSummary),
            total: res?.total ?? items.length,
          });
        } catch (error) {
          return toHostError(error);
        }
      },
    });
  }

  tools.push({
    name: CTS_PLACE_GUN_TOOL_SPEC.name,
    description: CTS_PLACE_GUN_TOOL_SPEC.description,
    inputSchema: toToolJsonSchema(CTS_PLACE_GUN_TOOL_SPEC.webMcpInputSchema),
    execute: async (rawInput) => {
      const parsed = CTS_PLACE_GUN_TOOL_SPEC.webMcpInputSchema.safeParse(rawInput ?? {});
      if (!parsed.success) {
        return webMcpErrorResult(
          ErrorCode.VALIDATION_ERROR,
          parsed.error.issues[0]?.message ?? "Invalid input",
        );
      }
      const input = parsed.data as {
        intent: string;
        baseRevision?: number;
        targetFrameId: string;
        articleUid?: string;
        imageUid?: string;
        requireRole: boolean;
        overwrite: boolean;
        allowDuplicate: boolean;
        enforceConditions: boolean;
      };
      if ((input.articleUid === undefined) === (input.imageUid === undefined)) {
        return webMcpErrorResult(
          ErrorCode.VALIDATION_ERROR,
          "exactly one of articleUid or imageUid must be provided",
        );
      }
      const sourceKind = input.articleUid !== undefined ? ("article" as const) : ("image" as const);
      const sourceUid = sourceKind === "article" ? input.articleUid : input.imageUid;
      if (sourceUid === undefined) {
        return webMcpErrorResult(
          ErrorCode.VALIDATION_ERROR,
          "exactly one of articleUid or imageUid must be provided",
        );
      }

      const op: PlaceGunPlaceOp = {
        op: "placeGun.place",
        targetFrameId: input.targetFrameId,
        sourceKind,
        sourceUid,
        ...(input.enforceConditions && {
          expectedConditions: deriveExpectedConditions(pageLayout),
        }),
        enforceConditions: input.enforceConditions,
        requireRole: input.requireRole,
        overwrite: input.overwrite,
        allowDuplicate: input.allowDuplicate,
      };
      const result = await executor.executeApply(WEBMCP_AGENT_BINDING, WEBMCP_SESSION_KEY, {
        ops: [op],
        intent: input.intent,
        ...(input.baseRevision !== undefined && { baseRevision: input.baseRevision }),
        strictRevision: false,
      });
      return executionResultToWebMcp(result, "spread");
    },
  });

  return tools;
};

