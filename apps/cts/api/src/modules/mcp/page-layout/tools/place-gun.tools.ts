import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ErrorCode } from "@publix/core";
import { layoutPlaceGunPlaceSchema } from "@publix/cts-dto";
import type { LayoutOp } from "@publix/dto";
import { HttpError } from "@/lib/http-error";
import {
  assertAgentScope,
  errorContent,
  forwardOps,
  requireSession,
  toolContent,
  type McpToolContext,
} from "../tool-utils";
import { resolveLayoutConditions, type LayoutConditions } from "./content-query.tools";

/**
 * Registers the Place Gun placement tool (article/image by uid only).
 *
 * @param server - MCP server to register the tool on.
 * @param ctx - Shared tool context (agent identity, hub, audit).
 * @returns Nothing; the tool is registered as a side effect.
 */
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
        const sourceKind = input.articleUid !== undefined ? ("article" as const) : ("image" as const);
        const sourceUid = sourceKind === "article" ? input.articleUid : input.imageUid;
        if (sourceUid === undefined) {
          throw new HttpError(
            422,
            "exactly one of articleUid or imageUid must be provided",
            ErrorCode.VALIDATION_ERROR,
          );
        }

        // Validate session and write scope before the layout conditions query so
        // an unauthorized or unpaired caller never reaches the database.
        requireSession(ctx.hub, input.layoutUid, ctx.agent);
        assertAgentScope(ctx.agent, "layout:write");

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
