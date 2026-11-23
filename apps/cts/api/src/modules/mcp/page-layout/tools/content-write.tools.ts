import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ErrorCode } from "@publix/core";
import { HttpError } from "@/lib/http-error";
import {
  layoutTableEditSchema,
  layoutTextReplaceSchema,
  layoutTextSetPropsSchema,
  layoutTextStyleSchema,
} from "@publix/cts-dto";
import { TableEditSchema, type LayoutOp } from "@publix/dto";
import {
  errorContent,
  forwardOps,
  previewText,
  toolContent,
  type McpToolContext,
} from "../tool-utils";

/** Registers content-write tools (text.replace / text.style / table.edit). */
export const registerContentWriteTools = (server: McpServer, ctx: McpToolContext): void => {
  server.registerTool(
    "layout.text.replace",
    {
      description:
        "Replace a text frame's whole content model (read with layout.text.get, then reconstruct).",
      inputSchema: layoutTextReplaceSchema,
    },
    async (input) => {
      try {
        const op: LayoutOp = { op: "text.replace", id: input.id, content: input.content };
        const result = await forwardOps(
          ctx,
          input,
          [op],
          "layout.text.replace",
          previewText(input.content),
        );
        return toolContent({ ok: true, ...result });
      } catch (error) {
        return errorContent(error);
      }
    },
  );

  server.registerTool(
    "layout.text.style",
    {
      description:
        "Apply text/paragraph style changes by re-injecting the whole content model (D-11). " +
        "Inline run objects support textInlineStyle overrides and characterStyleName (CHARACTER preset name).",
      inputSchema: layoutTextStyleSchema,
    },
    async (input) => {
      try {
        const op: LayoutOp = { op: "text.style", id: input.id, content: input.content };
        const result = await forwardOps(
          ctx,
          input,
          [op],
          "layout.text.style",
          previewText(input.content),
        );
        return toolContent({ ok: true, ...result });
      } catch (error) {
        return errorContent(error);
      }
    },
  );

  server.registerTool(
    "layout.text.setProps",
    {
      description:
        "Edit a text frame's internal column grid: column count/widths and gap (same format as page columns/gap).",
      inputSchema: layoutTextSetPropsSchema,
    },
    async (input) => {
      try {
        if (input.column === undefined && input.gap === undefined) {
          throw new HttpError(422, "text.setProps requires column or gap", ErrorCode.OP_INVALID);
        }
        const op: LayoutOp = {
          op: "text.setProps",
          id: input.id,
          ...(input.column !== undefined && { column: input.column }),
          ...(input.gap !== undefined && { gap: input.gap }),
        };
        const result = await forwardOps(ctx, input, [op], "layout.text.setProps");
        return toolContent({ ok: true, ...result });
      } catch (error) {
        return errorContent(error);
      }
    },
  );

  server.registerTool(
    "layout.table.edit",
    {
      description:
        "Edit a table by id: row/column insert/delete, cell merge/unmerge, cell content.",
      inputSchema: layoutTableEditSchema,
    },
    async (input) => {
      try {
        const parsed = TableEditSchema.safeParse(input.edit);
        if (!parsed.success) {
          throw new HttpError(422, "Invalid table edit", ErrorCode.OP_INVALID);
        }
        const op: LayoutOp = { op: "table.edit", id: input.id, edit: parsed.data };
        const result = await forwardOps(
          ctx,
          input,
          [op],
          "layout.table.edit",
          parsed.data.kind === "cell.setContent" ? previewText(parsed.data.content) : undefined,
        );
        return toolContent({ ok: true, ...result });
      } catch (error) {
        return errorContent(error);
      }
    },
  );
};
