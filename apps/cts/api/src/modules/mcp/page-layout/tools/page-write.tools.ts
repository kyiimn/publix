import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { layoutPageSetPropsSchema } from "@publix/cts-dto";
import type { LayoutOp } from "@publix/dto";
import {
  errorContent,
  forwardOps,
  toolContent,
  type McpToolContext,
} from "../tool-utils";

/** Registers page write tools (page.setProps). */
export const registerPageWriteTools = (server: McpServer, ctx: McpToolContext): void => {
  server.registerTool(
    "layout.page.setProps",
    {
      description:
        "Update page geometry/columns/gap/padding, page number, pageStart and spreadPages by page id.",
      inputSchema: layoutPageSetPropsSchema,
    },
    async (input) => {
      try {
        const op: LayoutOp = {
          op: "page.setProps",
          id: input.id,
          ...(input.width !== undefined && { width: input.width }),
          ...(input.height !== undefined && { height: input.height }),
          ...(input.columns !== undefined && { columns: input.columns }),
          ...(input.gap !== undefined && { gap: input.gap }),
          ...(input.paddingTop !== undefined && { paddingTop: input.paddingTop }),
          ...(input.paddingRight !== undefined && { paddingRight: input.paddingRight }),
          ...(input.paddingBottom !== undefined && { paddingBottom: input.paddingBottom }),
          ...(input.paddingLeft !== undefined && { paddingLeft: input.paddingLeft }),
          ...(input.pageNumber !== undefined && { pageNumber: input.pageNumber }),
          ...(input.pageStart !== undefined && { pageStart: input.pageStart }),
          ...(input.spreadPages !== undefined && { spreadPages: input.spreadPages }),
        };
        const result = await forwardOps(ctx, input, [op], "layout.page.setProps");
        return toolContent({ ok: true, ...result });
      } catch (error) {
        return errorContent(error);
      }
    },
  );
};
