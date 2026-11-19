import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ErrorCode } from "@publix/core";
import { HttpError } from "@/lib/http-error";
import {
  layoutDocumentSummarySchema,
  layoutFrameGetSchema,
  layoutImageGetSchema,
  layoutPageGetSchema,
  layoutSpaceScanSchema,
  layoutTableGetSchema,
  layoutTextCharRectsSchema,
  layoutTextGetSchema,
  layoutThreadGetSchema,
} from "@publix/cts-dto";
import { DEFAULT_CHAR_RECT_RANGE, MAX_CHAR_RECT_RANGE } from "@publix/dto";
import {
  errorContent,
  forward,
  requirePairedSession,
  toolContent,
  type McpToolContext,
} from "../tool-utils";

/** Registers cached-read tools served against the layout session hub. */
export const registerReadTools = (server: McpServer, ctx: McpToolContext): void => {
  server.registerTool(
    "layout.document.summary",
    {
      description: "Return the cached page/frame summary of the open document.",
      inputSchema: layoutDocumentSummarySchema,
      annotations: { readOnlyHint: true },
    },
    async (input) => {
      try {
        const session = await requirePairedSession(ctx, input.layoutUid, input.sessionKey);
        return toolContent({ ok: true, summary: session.summary });
      } catch (error) {
        return errorContent(error);
      }
    },
  );

  server.registerTool(
    "layout.frame.get",
    {
      description: "Return one frame node (geometry, role, visibility, lock) by id.",
      inputSchema: layoutFrameGetSchema,
      annotations: { readOnlyHint: true },
    },
    async (input) => {
      try {
        const data = await forward<unknown>(ctx, input.layoutUid, {
          op: "doc.get",
          args: { scope: "frame", id: input.frameId, sessionKey: input.sessionKey },
          deadlineMs: 5_000,
        });
        return toolContent({ ok: true, data });
      } catch (error) {
        return errorContent(error);
      }
    },
  );

  server.registerTool(
    "layout.text.get",
    {
      description:
        "Return the full content model (text + run styles), the frame's injected paragraph/text style overrides, and the merged effective paragraph/text styles actually applied to a text frame.",
      inputSchema: layoutTextGetSchema,
      annotations: { readOnlyHint: true },
    },
    async (input) => {
      try {
        const data = await forward<unknown>(ctx, input.layoutUid, {
          op: "doc.get",
          args: { scope: "text", id: input.frameId, sessionKey: input.sessionKey },
          deadlineMs: 5_000,
        });
        return toolContent({ ok: true, data });
      } catch (error) {
        return errorContent(error);
      }
    },
  );

  server.registerTool(
    "layout.text.charRects",
    {
      description:
        "Return per-character mm bounding rects and visibility/overflow boundary for offset range [start, end) of a text frame (max 500 chars).",
      inputSchema: layoutTextCharRectsSchema,
      annotations: { readOnlyHint: true },
    },
    async (input) => {
      try {
        const start = input.start ?? 0;
        const end = input.end ?? start + DEFAULT_CHAR_RECT_RANGE;
        if (end <= start) {
          throw new HttpError(422, "end must be greater than start", ErrorCode.OP_INVALID);
        }
        if (end - start > MAX_CHAR_RECT_RANGE) {
          throw new HttpError(
            422,
            `charRects range cannot exceed ${String(MAX_CHAR_RECT_RANGE)} characters`,
            ErrorCode.OP_INVALID,
          );
        }
        const data = await forward<unknown>(ctx, input.layoutUid, {
          op: "doc.get",
          args: {
            scope: "text.chars",
            id: input.frameId,
            sessionKey: input.sessionKey,
            start,
            end,
          },
          deadlineMs: 5_000,
        });
        return toolContent({ ok: true, data });
      } catch (error) {
        return errorContent(error);
      }
    },
  );

  server.registerTool(
    "layout.page.get",
    {
      description: "Return one page (geometry, columns, gap, frames) by id.",
      inputSchema: layoutPageGetSchema,
      annotations: { readOnlyHint: true },
    },
    async (input) => {
      try {
        const data = await forward<unknown>(ctx, input.layoutUid, {
          op: "doc.get",
          args: { scope: "page", id: input.pageId, sessionKey: input.sessionKey },
          deadlineMs: 5_000,
        });
        return toolContent({ ok: true, data });
      } catch (error) {
        return errorContent(error);
      }
    },
  );

  server.registerTool(
    "layout.image.get",
    {
      description: "Return an image frame's URL/data plus geometry and text-wrap settings.",
      inputSchema: layoutImageGetSchema,
      annotations: { readOnlyHint: true },
    },
    async (input) => {
      try {
        const data = await forward<unknown>(ctx, input.layoutUid, {
          op: "doc.get",
          args: { scope: "frame", id: input.frameId, sessionKey: input.sessionKey },
          deadlineMs: 5_000,
        });
        return toolContent({ ok: true, data });
      } catch (error) {
        return errorContent(error);
      }
    },
  );

  server.registerTool(
    "layout.table.get",
    {
      description: "Return a table frame's rows, cells, spans and borders.",
      inputSchema: layoutTableGetSchema,
      annotations: { readOnlyHint: true },
    },
    async (input) => {
      try {
        const data = await forward<unknown>(ctx, input.layoutUid, {
          op: "doc.get",
          args: { scope: "frame", id: input.frameId, sessionKey: input.sessionKey },
          deadlineMs: 5_000,
        });
        return toolContent({ ok: true, data });
      } catch (error) {
        return errorContent(error);
      }
    },
  );

  server.registerTool(
    "layout.thread.get",
    {
      description: "Return the text-threading chain containing the given frame.",
      inputSchema: layoutThreadGetSchema,
      annotations: { readOnlyHint: true },
    },
    async (input) => {
      try {
        const data = await forward<unknown>(ctx, input.layoutUid, {
          op: "thread.get",
          args: { id: input.frameId, sessionKey: input.sessionKey },
          deadlineMs: 5_000,
        });
        return toolContent({ ok: true, data });
      } catch (error) {
        return errorContent(error);
      }
    },
  );

  server.registerTool(
    "layout.space.scan",
    {
      description:
        "Return free (unoccupied) mm rectangles of a page — or inside a frame's subtree — for placing new frames. Exactly one of pageId/frameId. Each free rect is ordered largest-first and every list reports truncation.",
      inputSchema: layoutSpaceScanSchema,
      annotations: { readOnlyHint: true },
    },
    async (input) => {
      try {
        const id = input.pageId ?? input.frameId;
        if (id === undefined) {
          throw new HttpError(422, "pageId or frameId is required", ErrorCode.OP_INVALID);
        }
        const data = await forward<unknown>(ctx, input.layoutUid, {
          op: "doc.get",
          args: { scope: "space", id, sessionKey: input.sessionKey },
          deadlineMs: 5_000,
        });
        return toolContent({ ok: true, data });
      } catch (error) {
        return errorContent(error);
      }
    },
  );
};
