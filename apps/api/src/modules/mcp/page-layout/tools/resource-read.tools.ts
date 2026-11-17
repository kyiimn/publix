import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { prisma } from "@publix/db";
import {
  DEFAULT_FONT_SIZE_UNIT,
  DEFAULT_LETTER_SPACING_UNIT,
  DEFAULT_LINE_GAP_UNIT,
  colorInfoListQuerySchema,
  fontInfoListQuerySchema,
  layoutColorsListSchema,
  layoutFontsListSchema,
  layoutLayoutsListSchema,
  layoutStylesListSchema,
  layoutUnitsGetSchema,
  textStylePresetListQuerySchema,
  type LockedLayoutCandidate,
} from "@publix/dto";
import { HttpError } from "@/lib/http-error";
import { FontInfoService } from "@/modules/admin/font-info/font-info.service";
import { ColorInfoService } from "@/modules/admin/color-info/color-info.service";
import { TextStylePresetService } from "@/modules/admin/text-style-preset/text-style-preset.service";
import { UnitInfoService } from "@/modules/admin/unit-info/unit-info.service";
import { assertAgentScope, errorContent, toolContent, type McpToolContext } from "../tool-utils";

const fontInfoService = new FontInfoService();
const colorInfoService = new ColorInfoService();
const textStylePresetService = new TextStylePresetService();
const unitInfoService = new UnitInfoService();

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
        "List page layouts currently locked by the delegating user (live-session candidates).",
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
        "List active text style presets — house styles to apply consistently via layout.text.style.",
      inputSchema: layoutStylesListSchema,
      annotations: { readOnlyHint: true },
    },
    async () => {
      try {
        assertAgentScope(ctx.agent, "layout:read");
        const { page: _page, limit: _limit, ...filter } =
          textStylePresetListQuerySchema.parse({});
        const { items, total } = await textStylePresetService.getAll(ctx.agent.companyUid, {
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
};
