import { z } from "zod";
import {
  EDITOR_TOOL_SPECS,
  isWriteEditorToolSpec,
  type EditorToolSpec,
  type ToolAnnotationSpec,
} from "@publix/dto";
import {
  ContentArticlesParamsSchema,
  ContentImagesParamsSchema,
  RemoteReadEnvelopeSchema,
  RemoteWriteEnvelopeSchema,
  WebMcpMediaCodeListSchema,
  WebMcpPlaceGunPlaceSchema,
  layoutContentArticlesSchema,
  layoutContentImagesSchema,
  layoutEditionsListSchema,
  layoutPagesListSchema,
  layoutPlaceGunPlaceSchema,
  layoutRegionsListSchema,
  layoutSectionsListSchema,
} from "./tool.schema.js";

/**
 * CTS-specific MCP & WebMCP tool catalog composition.
 *
 * Wraps the product-neutral `EDITOR_TOOL_SPECS` from `@publix/dto` with CTS
 * remote envelopes for the API MCP server and shares CTS domain tool metadata
 * (code lists, content queries, Place Gun) between `apps/cts/api` and
 * `apps/cts/layout`.
 */

/** Paired catalog entry + composed remote MCP input schema. */
export type RemoteEditorCatalogEntry = {
  spec: EditorToolSpec;
  inputSchema: z.ZodType;
};

/**
 * Composes a product-neutral `EditorToolSpec` with CTS remote MCP envelopes
 * (`layoutUid`, `sessionKey`, and write preconditions when applicable).
 */
export const toRemoteMcpInputSchema = (spec: EditorToolSpec): z.ZodType => {
  const envelope = isWriteEditorToolSpec(spec)
    ? RemoteWriteEnvelopeSchema
    : RemoteReadEnvelopeSchema;
  const extended = envelope.extend(spec.paramsSchema.shape);
  if (spec.validation?.kind === "exactlyOne") {
    const [first, second] = spec.validation.fields;
    const message = spec.validation.message;
    return extended.refine(
      (value) => (value[first] === undefined) !== (value[second] === undefined),
      { message },
    );
  }
  return extended;
};

/** All 29 core editor tools bound with CTS remote MCP schemas. */
export const CTS_REMOTE_EDITOR_CATALOG: readonly RemoteEditorCatalogEntry[] =
  EDITOR_TOOL_SPECS.map((spec) => ({
    spec,
    inputSchema: toRemoteMcpInputSchema(spec),
  }));

/** Declarative specification for CTS media-scoped / content / Place Gun tools. */
export type CtsDomainToolSpec = {
  name: string;
  description: string;
  mcpInputSchema: z.ZodType;
  webMcpInputSchema: z.ZodType;
  annotations?: ToolAnnotationSpec;
};

/** CTS media-scoped code list specs shared by API MCP and WebMCP host tools. */
export const CTS_MEDIA_CODE_TOOL_SPECS: readonly (CtsDomainToolSpec & {
  resource: "editions" | "pages" | "regions" | "sections";
})[] = [
  {
    name: "layout.editions.list",
    resource: "editions",
    description:
      "List active edition codes (판) for a media (read-only /code/edition contract, isUse only). " +
      "Pass mediaUid or layoutUid; use returned uid values as editionUid in layout.content.articles/images.",
    mcpInputSchema: layoutEditionsListSchema,
    webMcpInputSchema: WebMcpMediaCodeListSchema,
    annotations: { readOnlyHint: true },
  },
  {
    name: "layout.pages.list",
    resource: "pages",
    description:
      "List active page codes (면) for a media (read-only /code/page contract, isUse only). " +
      "Pass mediaUid or layoutUid.",
    mcpInputSchema: layoutPagesListSchema,
    webMcpInputSchema: WebMcpMediaCodeListSchema,
    annotations: { readOnlyHint: true },
  },
  {
    name: "layout.regions.list",
    resource: "regions",
    description:
      "List active region codes (지역) for a media (read-only /code/region contract, isUse only). " +
      "Pass mediaUid or layoutUid; use returned uid values as regionUid in layout.content.articles/images.",
    mcpInputSchema: layoutRegionsListSchema,
    webMcpInputSchema: WebMcpMediaCodeListSchema,
    annotations: { readOnlyHint: true },
  },
  {
    name: "layout.sections.list",
    resource: "sections",
    description:
      "List active section codes (섹션) for a media (read-only /code/section contract, isUse only). " +
      "Pass mediaUid or layoutUid.",
    mcpInputSchema: layoutSectionsListSchema,
    webMcpInputSchema: WebMcpMediaCodeListSchema,
    annotations: { readOnlyHint: true },
  },
];

/** CTS content query specs shared by API MCP and WebMCP host tools. */
export const CTS_CONTENT_QUERY_TOOL_SPECS: readonly (CtsDomainToolSpec & {
  contentKind: "articles" | "images";
})[] = [
  {
    name: "layout.content.articles",
    contentKind: "articles",
    description:
      "List articles matching the editor sidebar's default filters (preset 'layout': " +
      "mediaUid, pubDate, editionUid, pageNumber, isFixed:false; regionUid and sectionUid omitted). " +
      "conditions overrides the sidebar-scoped filters (pubDate/pageNumber/editionUid/regionUid/isFixed); " +
      "null removes a filter. isFixed:true drops date/page/edition/region like the sidebar's fixed tab.",
    mcpInputSchema: layoutContentArticlesSchema,
    webMcpInputSchema: ContentArticlesParamsSchema,
    annotations: { readOnlyHint: true },
  },
  {
    name: "layout.content.images",
    contentKind: "images",
    description:
      "List images matching the editor sidebar's default filters (preset 'layout': " +
      "mediaUid, pubDate, editionUid, pageNumber, isFixed:false, imageType:'IMAGE'; regionUid and sectionUid omitted). " +
      "Same sidebar-scoped overrides as articles plus imageType (null removes the filter). No binary content.",
    mcpInputSchema: layoutContentImagesSchema,
    webMcpInputSchema: ContentImagesParamsSchema,
    annotations: { readOnlyHint: true },
  },
];

/** CTS Place Gun placement spec shared by API MCP and WebMCP host tools. */
export const CTS_PLACE_GUN_TOOL_SPEC: CtsDomainToolSpec = {
  name: "layout.placeGun.place",
  description:
    "Place one article/image (by uid) into a role-bearing frame using the Place Gun. " +
    "The editor client fetches the content by uid; only the uid crosses the MCP boundary. " +
    "Target must be a title/body (article) or image/caption (image) frame — inside a group or standalone.",
  mcpInputSchema: layoutPlaceGunPlaceSchema,
  webMcpInputSchema: WebMcpPlaceGunPlaceSchema,
};

