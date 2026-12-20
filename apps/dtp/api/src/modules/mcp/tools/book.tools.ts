import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  BookOpDocumentEntrySchema,
  BookOpNumberingOptionsSchema,
  BookOpSchema,
  BookOpSyncOptionsSchema,
  type BookApplyResult,
  type BookOp,
} from "@publix/dto";
import {
  assertAgentScope,
  errorContent,
  forward,
  requireSession,
  toolContent,
  type McpToolContext,
} from "@publix/layout-session";

const BOOK_APPLY_DEADLINE_MS = 30_000;

const writeEnvelopeShape = {
  layoutUid: z.string().min(1),
  sessionKey: z.string().min(1),
  bookUid: z.string().uuid(),
  baseRevision: z.number().int().min(1),
  idempotencyKey: z.string().min(1),
  intent: z.string().min(1),
};

const requireSessionAndWriteScope = (
  ctx: McpToolContext,
  layoutUid: string,
): void => {
  requireSession(ctx.hub, layoutUid, ctx.agent);
  assertAgentScope(ctx.agent, "layout:write");
};

const forwardBookOp = async (
  ctx: McpToolContext,
  input: {
    layoutUid: string;
    sessionKey: string;
    intent: string;
    bookUid: string;
    baseRevision: number;
    idempotencyKey: string;
  },
  op: BookOp,
): Promise<BookApplyResult> => {
  requireSessionAndWriteScope(ctx, input.layoutUid);
  const validatedOp = BookOpSchema.parse(op);
  const result = await forward<BookApplyResult>(ctx, input.layoutUid, {
    op: "book.apply",
    args: {
      sessionKey: input.sessionKey,
      intent: input.intent,
      bookUid: input.bookUid,
      ops: [validatedOp],
      baseRevision: input.baseRevision,
      idempotencyKey: input.idempotencyKey,
    },
    baseRevision: input.baseRevision,
    idempotencyKey: input.idempotencyKey,
    deadlineMs: BOOK_APPLY_DEADLINE_MS,
  });
  await ctx.audit?.({
    kind: "book-edit",
    layoutUid: input.layoutUid,
    bookUid: input.bookUid,
    tool: validatedOp.op,
    intent: input.intent,
    baseRevision: input.baseRevision,
    bookVersion: result.bookVersion,
    ops: [validatedOp.op],
    targetIds: result.changedDocumentIds,
  });
  return result;
};

/**
 * Register the DTP book MCP tools (`book.*`) that execute as `book.apply` ops
 * over the paired editor session.
 *
 * @param server - MCP server to register tools on.
 * @param ctx - Shared MCP tool context (agent, hub, audit).
 * @returns Nothing; tools are registered as a side effect.
 * @throws This function does not throw.
 */
export const registerBookTools = (server: McpServer, ctx: McpToolContext): void => {
  server.registerTool(
    "book.addDocument",
    {
      description: "Add a document entry to the active book manifest.",
      inputSchema: z.object({
        ...writeEnvelopeShape,
        document: BookOpDocumentEntrySchema,
        index: z.number().int().min(0).optional(),
      }),
    },
    async (input) => {
      try {
        const result = await forwardBookOp(ctx, input, {
          op: "book.addDocument",
          document: input.document,
          ...(input.index !== undefined && { index: input.index }),
        });
        return toolContent(result);
      } catch (error) {
        return errorContent(error);
      }
    },
  );

  server.registerTool(
    "book.removeDocument",
    {
      description: "Remove a document entry from the active book manifest.",
      inputSchema: z.object({
        ...writeEnvelopeShape,
        documentId: z.string().min(1),
      }),
    },
    async (input) => {
      try {
        const result = await forwardBookOp(ctx, input, {
          op: "book.removeDocument",
          documentId: input.documentId,
        });
        return toolContent(result);
      } catch (error) {
        return errorContent(error);
      }
    },
  );

  server.registerTool(
    "book.reorderDocuments",
    {
      description: "Reorder document entries in the active book manifest.",
      inputSchema: z.object({
        ...writeEnvelopeShape,
        orderedDocumentIds: z.array(z.string().min(1)).min(1),
      }),
    },
    async (input) => {
      try {
        const result = await forwardBookOp(ctx, input, {
          op: "book.reorderDocuments",
          orderedDocumentIds: input.orderedDocumentIds,
        });
        return toolContent(result);
      } catch (error) {
        return errorContent(error);
      }
    },
  );

  server.registerTool(
    "book.setStyleSource",
    {
      description: "Set the style source document of the active book.",
      inputSchema: z.object({
        ...writeEnvelopeShape,
        documentId: z.string().min(1),
      }),
    },
    async (input) => {
      try {
        const result = await forwardBookOp(ctx, input, {
          op: "book.setStyleSource",
          documentId: input.documentId,
        });
        return toolContent(result);
      } catch (error) {
        return errorContent(error);
      }
    },
  );

  server.registerTool(
    "book.setNumberingOptions",
    {
      description: "Update book-level numbering options of the active book.",
      inputSchema: z.object({
        ...writeEnvelopeShape,
        numberingOptions: BookOpNumberingOptionsSchema,
      }),
    },
    async (input) => {
      try {
        const result = await forwardBookOp(ctx, input, {
          op: "book.setNumberingOptions",
          numberingOptions: input.numberingOptions,
        });
        return toolContent(result);
      } catch (error) {
        return errorContent(error);
      }
    },
  );

  server.registerTool(
    "book.synchronize",
    {
      description: "Synchronize styles and document options from the book style source document.",
      inputSchema: z.object({
        ...writeEnvelopeShape,
        options: BookOpSyncOptionsSchema.optional(),
        targetDocumentIds: z.array(z.string().min(1)).optional(),
      }),
    },
    async (input) => {
      try {
        const result = await forwardBookOp(ctx, input, {
          op: "book.synchronize",
          ...(input.options !== undefined && { options: input.options }),
          ...(input.targetDocumentIds !== undefined && {
            targetDocumentIds: input.targetDocumentIds,
          }),
        });
        return toolContent(result);
      } catch (error) {
        return errorContent(error);
      }
    },
  );

  server.registerTool(
    "book.updateAll",
    {
      description: "Run the full book-wide update (TOC, index, cross references).",
      inputSchema: z.object(writeEnvelopeShape),
    },
    async (input) => {
      try {
        const result = await forwardBookOp(ctx, input, { op: "book.updateAll" });
        return toolContent(result);
      } catch (error) {
        return errorContent(error);
      }
    },
  );
};
