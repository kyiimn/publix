import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ErrorCode } from "@publix/core";
import { HttpError } from "@/lib/http-error";
import { layoutBatchApplySchema, layoutUndoSchema } from "@publix/cts-dto";
import { LayoutOpSchema, type LayoutOp } from "@publix/dto";
import {
  errorContent,
  forward,
  forwardOps,
  previewText,
  toolContent,
  type McpToolContext,
} from "../tool-utils";

/** Registers flow tools (undo + batch.apply). */
export const registerFlowTools = (server: McpServer, ctx: McpToolContext): void => {
  server.registerTool(
    "layout.undo",
    {
      description:
        "Undo the agent's own most recent edit. Rejected when a human or another agent owns the top of history.",
      inputSchema: layoutUndoSchema,
    },
    async (input) => {
      try {
        const result = await forward<{ revision: number; historyId: string }>(
          ctx,
          input.layoutUid,
          {
            op: "undo",
            args: {
              sessionKey: input.sessionKey,
              ...(input.historyId !== undefined && { historyId: input.historyId }),
            },
            baseRevision: input.baseRevision,
            idempotencyKey: input.idempotencyKey,
            deadlineMs: 15_000,
          },
        );
        await ctx.audit?.({
          kind: "undo",
          layoutUid: input.layoutUid,
          revision: result.revision,
          historyId: result.historyId ?? null,
        });
        return toolContent({ ok: true, ...result });
      } catch (error) {
        return errorContent(error);
      }
    },
  );

  server.registerTool(
    "layout.batch.apply",
    {
      description: "Apply multiple id-addressed ops atomically in one batch (one undo entry).",
      inputSchema: layoutBatchApplySchema,
    },
    async (input) => {
      try {
        const parsed = LayoutOpSchema.array().safeParse(input.ops);
        if (!parsed.success) {
          throw new HttpError(422, "Invalid ops batch", ErrorCode.OP_INVALID);
        }
        const textOp = parsed.data.find(
          (op): op is Extract<LayoutOp, { op: "text.replace" | "text.style" }> =>
            op.op === "text.replace" || op.op === "text.style",
        );
        const result = await forwardOps(
          ctx,
          input,
          parsed.data,
          "layout.batch.apply",
          textOp !== undefined ? previewText(textOp.content) : undefined,
        );
        return toolContent({ ok: true, ...result });
      } catch (error) {
        return errorContent(error);
      }
    },
  );
};
