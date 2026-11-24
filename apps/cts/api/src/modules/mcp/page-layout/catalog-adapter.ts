import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { z } from "zod";
import { ErrorCode } from "@publix/core";
import {
  CTS_REMOTE_EDITOR_CATALOG,
  type RemoteEditorCatalogEntry,
} from "@publix/cts-dto";
import {
  LayoutOpSchema,
  buildOpFromCatalogInput,
  resolveCatalogTargetId,
  validateCatalogToolInput,
  type EditorOpToolSpec,
  type EditorToolSpec,
  type LayoutOp,
} from "@publix/dto";
import { HttpError } from "@/lib/http-error";
import {
  errorContent,
  forward,
  forwardOps,
  previewText,
  requirePairedSession,
  toolContent,
  type McpToolContext,
} from "./tool-utils";

type RemoteReadEnvelope = {
  layoutUid: string;
  sessionKey: string;
};

type RemoteWriteEnvelope = RemoteReadEnvelope & {
  baseRevision: number;
  idempotencyKey: string;
  intent: string;
};

const readEnvelope = (input: Record<string, unknown>): RemoteReadEnvelope => ({
  layoutUid: String(input.layoutUid),
  sessionKey: String(input.sessionKey),
});

const writeEnvelope = (input: Record<string, unknown>): RemoteWriteEnvelope => ({
  ...readEnvelope(input),
  baseRevision: Number(input.baseRevision),
  idempotencyKey: String(input.idempotencyKey),
  intent: String(input.intent),
});

const extractAuditPreview = (
  spec: EditorOpToolSpec,
  input: Record<string, unknown>,
  op: LayoutOp,
): { textPreview?: string; textLength?: number } | undefined => {
  if (spec.auditPreview === undefined) return undefined;
  if (spec.auditPreview.kind === "field") {
    return previewText(input[spec.auditPreview.field]);
  }
  if (
    spec.auditPreview.kind === "tableCellContent" &&
    op.op === "table.edit" &&
    op.edit.kind === "cell.setContent"
  ) {
    return previewText(op.edit.content);
  }
  return undefined;
};

const executeCatalogTool = async (
  ctx: McpToolContext,
  spec: EditorToolSpec,
  input: Record<string, unknown>,
): Promise<ReturnType<typeof toolContent>> => {
  if (spec.kind === "op") {
    const validation = validateCatalogToolInput(spec, input);
    if (!validation.ok) {
      throw new HttpError(422, validation.message, ErrorCode.OP_INVALID);
    }
    const op = buildOpFromCatalogInput(spec, input);
    const preview = extractAuditPreview(spec, input, op);
    const result = await forwardOps(ctx, writeEnvelope(input), [op], spec.name, preview);
    return toolContent({ ok: true, ...result });
  }

  if (spec.kind === "batch") {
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
      writeEnvelope(input),
      parsed.data,
      spec.name,
      textOp !== undefined ? previewText(textOp.content) : undefined,
    );
    return toolContent({ ok: true, ...result });
  }

  if (spec.kind === "undo") {
    const envelope = writeEnvelope(input);
    const result = await forward<{ revision: number; historyId: string }>(
      ctx,
      envelope.layoutUid,
      {
        op: "undo",
        args: {
          sessionKey: envelope.sessionKey,
          ...(typeof input.historyId === "string" && { historyId: input.historyId }),
        },
        baseRevision: envelope.baseRevision,
        idempotencyKey: envelope.idempotencyKey,
        deadlineMs: 15_000,
      },
    );
    await ctx.audit?.({
      kind: "undo",
      layoutUid: envelope.layoutUid,
      revision: result.revision,
      historyId: result.historyId ?? null,
    });
    return toolContent({ ok: true, ...result });
  }

  if (spec.kind === "summary") {
    const envelope = readEnvelope(input);
    const session = await requirePairedSession(ctx, envelope.layoutUid, envelope.sessionKey);
    return toolContent({ ok: true, summary: session.summary });
  }

  if (spec.kind === "thread.get") {
    const envelope = readEnvelope(input);
    const id = resolveCatalogTargetId([spec.idField ?? "frameId"], input);
    const data = await forward<unknown>(ctx, envelope.layoutUid, {
      op: "thread.get",
      args: { id, sessionKey: envelope.sessionKey },
      deadlineMs: 5_000,
    });
    return toolContent({ ok: true, data });
  }

  if (spec.kind !== "doc.get") {
    throw new HttpError(500, `Unsupported tool kind: ${spec.kind}`, ErrorCode.INTERNAL_ERROR);
  }

  const validation = validateCatalogToolInput(spec, input);
  if (!validation.ok) {
    throw new HttpError(422, validation.message, ErrorCode.OP_INVALID);
  }
  const id = resolveCatalogTargetId(spec.idFields, input);
  if (id === undefined) {
    throw new HttpError(422, "Target id is required", ErrorCode.OP_INVALID);
  }
  const envelope = readEnvelope(input);
  const data = await forward<unknown>(ctx, envelope.layoutUid, {
    op: "doc.get",
    args: {
      scope: spec.scope,
      id,
      sessionKey: envelope.sessionKey,
      ...(validation.range !== undefined && validation.range),
    },
    deadlineMs: 5_000,
  });
  return toolContent({ ok: true, data });
};

/**
 * Registers all product-neutral editor tools from the declarative catalog onto
 * an MCP server using a shared transport adapter.
 *
 * @param server - Target MCP server instance.
 * @param ctx - Authenticated agent/hub/audit context.
 * @param catalog - Catalog entries to register (defaults to {@link CTS_REMOTE_EDITOR_CATALOG}).
 */
export const registerEditorCatalogTools = (
  server: McpServer,
  ctx: McpToolContext,
  catalog: readonly RemoteEditorCatalogEntry[] = CTS_REMOTE_EDITOR_CATALOG,
): void => {
  for (const { spec, inputSchema } of catalog) {
    server.registerTool(
      spec.name,
      {
        description: spec.description,
        inputSchema: inputSchema as z.ZodObject<z.ZodRawShape>,
        ...(spec.annotations !== undefined && { annotations: spec.annotations }),
      },
      async (rawInput) => {
        try {
          const input =
            typeof rawInput === "object" && rawInput !== null
              ? (rawInput as Record<string, unknown>)
              : {};
          return await executeCatalogTool(ctx, spec, input);
        } catch (error) {
          return errorContent(error);
        }
      },
    );
  }
};
