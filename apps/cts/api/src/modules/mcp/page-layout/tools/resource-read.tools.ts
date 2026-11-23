import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { prisma } from "@publix/cts-db";
import {
  DEFAULT_FONT_SIZE_UNIT,
  DEFAULT_LETTER_SPACING_UNIT,
  DEFAULT_LINE_GAP_UNIT,
  colorInfoListQuerySchema,
  editionListQuerySchema,
  fontInfoListQuerySchema,
  layoutColorsListSchema,
  layoutEditionsListSchema,
  layoutFontsListSchema,
  layoutLayoutsListSchema,
  layoutPagesListSchema,
  layoutRegionsListSchema,
  layoutSectionsListSchema,
  layoutStylesListSchema,
  layoutUnitsGetSchema,
  pageListQuerySchema,
  regionListQuerySchema,
  sectionListQuerySchema,
  textStylePresetListQuerySchema,
  type MediaScopedCodeListInput,
} from "@publix/cts-dto";
import type { LockedLayoutCandidate } from "@publix/dto";
import { ErrorCode } from "@publix/core";
import { HttpError } from "@/lib/http-error";
import { FontInfoService } from "@/modules/admin/font-info/font-info.service";
import { ColorInfoService } from "@/modules/admin/color-info/color-info.service";
import { TextStylePresetService } from "@/modules/admin/text-style-preset/text-style-preset.service";
import { UnitInfoService } from "@/modules/admin/unit-info/unit-info.service";
import { EditionService } from "@/modules/admin/edition/edition.service";
import { PageService } from "@/modules/admin/page/page.service";
import { RegionService } from "@/modules/admin/region/region.service";
import { SectionService } from "@/modules/admin/section/section.service";
import { assertAgentScope, errorContent, toolContent, type McpToolContext } from "../tool-utils";
import { resolveLayoutConditions } from "./content-query.tools";

const fontInfoService = new FontInfoService();
const colorInfoService = new ColorInfoService();
const textStylePresetService = new TextStylePresetService();
const unitInfoService = new UnitInfoService();
const editionService = new EditionService();
const pageService = new PageService();
const regionService = new RegionService();
const sectionService = new SectionService();

/**
 * Resolves the target `mediaUid` from either an explicit `mediaUid` or `layoutUid`
 * within the authenticated agent's company scope.
 *
 * @param companyUid - Authenticated agent's company uid.
 * @param input - Tool input carrying `mediaUid` and/or `layoutUid`.
 * @returns The resolved `mediaUid`.
 * @throws {HttpError} VALIDATION_ERROR (422) if neither field is present; NOT_FOUND (404) for foreign/missing layout.
 */
const resolveMediaUid = async (
  companyUid: string,
  input: MediaScopedCodeListInput,
): Promise<string> => {
  if (input.mediaUid !== undefined) return input.mediaUid;
  if (input.layoutUid !== undefined) {
    const conds = await resolveLayoutConditions(companyUid, input.layoutUid);
    return conds.mediaUid;
  }
  throw new HttpError(
    422,
    "either mediaUid or layoutUid must be provided",
    ErrorCode.VALIDATION_ERROR,
  );
};

type MediaCodeToolSpec = {
  name: string;
  description: string;
  inputSchema: typeof layoutEditionsListSchema;
  fetchByMedia: (
    companyUid: string,
    mediaUid: string,
  ) => Promise<{ items: unknown[]; total: number }>;
};

const MEDIA_CODE_TOOLS: readonly MediaCodeToolSpec[] = [
  {
    name: "layout.editions.list",
    description:
      "List active edition codes (판) for a media (read-only /code/edition contract, isUse only). " +
      "Pass mediaUid or layoutUid; use returned uid values as editionUid in layout.content.articles/images.",
    inputSchema: layoutEditionsListSchema,
    fetchByMedia: (companyUid, mediaUid) => {
      const { page: _page, limit: _limit, ...filter } = editionListQuerySchema.parse({});
      return editionService.getAll(companyUid, { ...filter, mediaUid, isUse: true });
    },
  },
  {
    name: "layout.pages.list",
    description:
      "List active page codes (면) for a media (read-only /code/page contract, isUse only). " +
      "Pass mediaUid or layoutUid.",
    inputSchema: layoutPagesListSchema,
    fetchByMedia: (companyUid, mediaUid) => {
      const { page: _page, limit: _limit, ...filter } = pageListQuerySchema.parse({});
      return pageService.getAll(companyUid, { ...filter, mediaUid, isUse: true });
    },
  },
  {
    name: "layout.regions.list",
    description:
      "List active region codes (지역) for a media (read-only /code/region contract, isUse only). " +
      "Pass mediaUid or layoutUid; use returned uid values as regionUid in layout.content.articles/images.",
    inputSchema: layoutRegionsListSchema,
    fetchByMedia: (companyUid, mediaUid) => {
      const { page: _page, limit: _limit, ...filter } = regionListQuerySchema.parse({});
      return regionService.getAll(companyUid, { ...filter, mediaUid, isUse: true });
    },
  },
  {
    name: "layout.sections.list",
    description:
      "List active section codes (섹션) for a media (read-only /code/section contract, isUse only). " +
      "Pass mediaUid or layoutUid.",
    inputSchema: layoutSectionsListSchema,
    fetchByMedia: (companyUid, mediaUid) => {
      const { page: _page, limit: _limit, ...filter } = sectionListQuerySchema.parse({});
      return sectionService.getAll(companyUid, { ...filter, mediaUid, isUse: true });
    },
  },
];

const UNIT_INFO_DEFAULTS = {
  fontSize: DEFAULT_FONT_SIZE_UNIT,
  lineGap: DEFAULT_LINE_GAP_UNIT,
  letterSpacing: DEFAULT_LETTER_SPACING_UNIT,
} as const;

/** Registers company-resource read tools (layouts/fonts/colors/styles/units). */
export const registerResourceReadTools = (server: McpServer, ctx: McpToolContext): void => {
  server.registerTool(
    "layout.layouts.list",
    {
      description:
        "List page layouts currently locked by the delegating user (layout session candidates).",
      inputSchema: layoutLayoutsListSchema,
      annotations: { readOnlyHint: true },
    },
    async () => {
      try {
        assertAgentScope(ctx.agent, "layout:read");
        const rows = await prisma.pageLayout.findMany({
          where: {
            isLock: true,
            lockUserUid: ctx.agent.userUid,
            plan: { publish: { media: { companyUid: ctx.agent.companyUid } } },
          },
          select: {
            uid: true,
            version: true,
            status: true,
            updatedAt: true,
            edition: { select: { name: true } },
            plan: {
              select: {
                pageName: true,
                publish: {
                  select: {
                    pubDate: true,
                    media: { select: { uid: true, name: true } },
                  },
                },
              },
            },
          },
          orderBy: { updatedAt: "desc" },
          take: 50,
        });
        const items: LockedLayoutCandidate[] = rows.map((row) => ({
          layoutUid: row.uid,
          version: row.version,
          status: row.status,
          planName: row.plan.pageName,
          pubDate: row.plan.publish.pubDate,
          mediaUid: row.plan.publish.media.uid,
          mediaName: row.plan.publish.media.name,
          editionName: row.edition.name,
          lockedAt: row.updatedAt.toISOString(),
        }));
        return toolContent({ ok: true, items });
      } catch (error) {
        return errorContent(error);
      }
    },
  );

  server.registerTool(
    "layout.fonts.list",
    {
      description:
        "List active font resources — font families usable in text styles (read-only code contract, isUse only).",
      inputSchema: layoutFontsListSchema,
      annotations: { readOnlyHint: true },
    },
    async () => {
      try {
        assertAgentScope(ctx.agent, "layout:read");
        const { page: _page, limit: _limit, ...filter } = fontInfoListQuerySchema.parse({});
        const { items, total } = await fontInfoService.getAll(ctx.agent.companyUid, {
          ...filter,
          isUse: true,
        });
        return toolContent({ ok: true, items, total });
      } catch (error) {
        return errorContent(error);
      }
    },
  );

  server.registerTool(
    "layout.colors.list",
    {
      description:
        "List active color resources — registered CMYK color names usable for backgrounds and borders.",
      inputSchema: layoutColorsListSchema,
      annotations: { readOnlyHint: true },
    },
    async () => {
      try {
        assertAgentScope(ctx.agent, "layout:read");
        const { page: _page, limit: _limit, ...filter } = colorInfoListQuerySchema.parse({});
        const { items, total } = await colorInfoService.getAll(ctx.agent.companyUid, {
          ...filter,
          isUse: true,
        });
        return toolContent({ ok: true, items, total });
      } catch (error) {
        return errorContent(error);
      }
    },
  );

  server.registerTool(
    "layout.styles.list",
    {
      description:
        "List active text style presets (styleType: PARAGRAPH | CHARACTER) — house styles usable via " +
        "layout.text.style (inline characterStyleName or textStyle/paragraphStyle). Pass optional styleType to filter.",
      inputSchema: layoutStylesListSchema,
      annotations: { readOnlyHint: true },
    },
    async (input) => {
      try {
        assertAgentScope(ctx.agent, "layout:read");
        const { page: _page, limit: _limit, ...filter } =
          textStylePresetListQuerySchema.parse({});
        const { items, total } = await textStylePresetService.getAll(ctx.agent.companyUid, {
          ...filter,
          ...(input.styleType !== undefined && { styleType: input.styleType }),
          isUse: true,
        });
        return toolContent({ ok: true, items, total });
      } catch (error) {
        return errorContent(error);
      }
    },
  );

  server.registerTool(
    "layout.units.get",
    {
      description:
        "Company typesetting unit settings (font size / line gap / letter spacing display units). Falls back to engine defaults when unconfigured.",
      inputSchema: layoutUnitsGetSchema,
      annotations: { readOnlyHint: true },
    },
    async () => {
      try {
        assertAgentScope(ctx.agent, "layout:read");
        const unitInfo = await unitInfoService.get(ctx.agent.companyUid);
        return toolContent({ ok: true, configured: true, unitInfo });
      } catch (error) {
        if (error instanceof HttpError && error.status === 404) {
          return toolContent({
            ok: true,
            configured: false,
            unitInfo: null,
            defaults: UNIT_INFO_DEFAULTS,
          });
        }
        return errorContent(error);
      }
    },
  );

  for (const spec of MEDIA_CODE_TOOLS) {
    server.registerTool(
      spec.name,
      {
        description: spec.description,
        inputSchema: spec.inputSchema,
        annotations: { readOnlyHint: true },
      },
      async (input) => {
        try {
          assertAgentScope(ctx.agent, "layout:read");
          const mediaUid = await resolveMediaUid(ctx.agent.companyUid, input);
          const { items, total } = await spec.fetchByMedia(ctx.agent.companyUid, mediaUid);
          return toolContent({ ok: true, mediaUid, items, total });
        } catch (error) {
          return errorContent(error);
        }
      },
    );
  }
};
