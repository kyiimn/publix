import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  layoutLockupCreateSchema,
  layoutLockupDisbandSchema,
  layoutThreadLinkSchema,
  layoutThreadSplitSchema,
  layoutThreadUnlinkSchema,
} from "@publix/cts-dto";
import type { LayoutOp } from "@publix/dto";
import {
  errorContent,
  forwardOps,
  toolContent,
  type McpToolContext,
} from "../tool-utils";

/** Registers structure-write tools (threading + lockups). */
export const registerStructureWriteTools = (server: McpServer, ctx: McpToolContext): void => {
  server.registerTool(
    "layout.thread.link",
    {
      description: "Link two text frames into a text-threading story (paragraph ids).",
      inputSchema: layoutThreadLinkSchema,
    },
    async (input) => {
      try {
        const op: LayoutOp = {
          op: "thread.link",
          sourceId: input.sourceId,
          targetId: input.targetId,
          ...(input.position !== undefined && { position: input.position }),
          ...(input.force !== undefined && { force: input.force }),
        };
        const result = await forwardOps(ctx, input, [op], "layout.thread.link");
        return toolContent({ ok: true, ...result });
      } catch (error) {
        return errorContent(error);
      }
    },
  );

  server.registerTool(
    "layout.thread.unlink",
    {
      description: "Unlink text frames from their threading story.",
      inputSchema: layoutThreadUnlinkSchema,
    },
    async (input) => {
      try {
        const op: LayoutOp = { op: "thread.unlink", frameIds: input.frameIds };
        const result = await forwardOps(ctx, input, [op], "layout.thread.unlink");
        return toolContent({ ok: true, ...result });
      } catch (error) {
        return errorContent(error);
      }
    },
  );

  server.registerTool(
    "layout.thread.split",
    {
      description: "Split a threading story before or after the given paragraph.",
      inputSchema: layoutThreadSplitSchema,
    },
    async (input) => {
      try {
        const op: LayoutOp = { op: "thread.split", id: input.id, at: input.at };
        const result = await forwardOps(ctx, input, [op], "layout.thread.split");
        return toolContent({ ok: true, ...result });
      } catch (error) {
        return errorContent(error);
      }
    },
  );

  server.registerTool(
    "layout.lockup.create",
    {
      description: "Create a frame lockup from explicit frame ids (document mode only).",
      inputSchema: layoutLockupCreateSchema,
    },
    async (input) => {
      try {
        const op: LayoutOp = { op: "lockup.create", frameIds: input.frameIds };
        const result = await forwardOps(ctx, input, [op], "layout.lockup.create");
        return toolContent({ ok: true, ...result });
      } catch (error) {
        return errorContent(error);
      }
    },
  );

  server.registerTool(
    "layout.lockup.disband",
    {
      description: "Disband a frame lockup by lockup id or member frame ids.",
      inputSchema: layoutLockupDisbandSchema,
    },
    async (input) => {
      try {
        const op: LayoutOp = {
          op: "lockup.disband",
          frameIds: input.frameIds,
          ...(input.lockupId !== undefined && { lockupId: input.lockupId }),
        };
        const result = await forwardOps(ctx, input, [op], "layout.lockup.disband");
        return toolContent({ ok: true, ...result });
      } catch (error) {
        return errorContent(error);
      }
    },
  );
};
