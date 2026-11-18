import { ErrorCode } from "@publix/core";
import { HttpError } from "@/lib/http-error";
import {
  layoutOpTargetIds,
  type ApplyResult,
  type LayoutOp,
  type ReqMessage,
  type LayoutSessionScope,
} from "@publix/dto";
import type { AgentContext } from "../agent-context";
import type {
  LayoutSession,
  LayoutSessionHub,
} from "@/modules/editor/page-layout/layout-session.gateway";
import type { AgentAuditEntry, AgentAuditFunction } from "./mcp.server";

/** Shared context threaded through every tool/resource/prompt registration. */
export type McpToolContext = {
  agent: AgentContext;
  hub: LayoutSessionHub;
  audit?: AgentAuditFunction;
  correlationKey?: string;
};

export const toolContent = (data: unknown): { content: { type: "text"; text: string }[] } => ({
  content: [{ type: "text", text: JSON.stringify(data) }],
});

/** Tool error that also carries the client's error code, revision, message, and details. */
export class ToolError extends Error {
  constructor(
    public status: number,
    public code: string,
    message?: string,
    public revision?: number,
    public details?: unknown,
  ) {
    super(message ?? code);
    this.name = "ToolError";
  }
}

export const errorContent = (error: unknown): {
  isError: true;
  content: { type: "text"; text: string }[];
} => {
  const code =
    error instanceof ToolError
      ? error.code
      : error instanceof HttpError && error.code !== undefined
        ? error.code
        : ErrorCode.INTERNAL_ERROR;
  const message = error instanceof Error ? error.message : "Tool call failed";
  const revision = error instanceof ToolError ? error.revision : undefined;
  const details = error instanceof ToolError ? error.details : undefined;
  return {
    isError: true,
    content: [
      {
        type: "text",
        text: JSON.stringify({
          ok: false,
          code,
          message,
          ...(revision !== undefined && { revision }),
          ...(details !== undefined && { details }),
        }),
      },
    ],
  };
};

export const statusForCode = (code: string | undefined): number => {
  switch (code) {
    case ErrorCode.STALE_REVISION:
    case ErrorCode.TEXT_FOCUSED:
    case ErrorCode.CONTENT_CONFLICT:
      return 409;
    case ErrorCode.OP_NOT_ALLOWED:
    case ErrorCode.APPROVAL_REJECTED:
    case ErrorCode.SESSION_NOT_PAIRED:
    case ErrorCode.AGENT_SCOPE_MISMATCH:
    case ErrorCode.UNDO_NOT_OWNED:
      return 403;
    case ErrorCode.SESSION_UNAVAILABLE:
      return 503;
    case ErrorCode.CLIENT_TIMEOUT:
      return 504;
    case ErrorCode.OP_INVALID:
    case ErrorCode.VALIDATION_ERROR:
    case ErrorCode.ROLE_REQUIRED:
    case ErrorCode.CONTENT_CONDITION_MISMATCH:
      return 422;
    case ErrorCode.NOT_FOUND:
      return 404;
    case ErrorCode.RATE_LIMITED:
      return 429;
    default:
      return 502;
  }
};

export const TEXT_PREVIEW_LIMIT = 80;

/** Extracts a D-14-safe preview from text content (string, run array, or record). */
export const previewText = (content: unknown): { textPreview?: string; textLength?: number } => {
  const raw =
    typeof content === "string"
      ? content
      : Array.isArray(content)
        ? content
            .map((part) => {
              if (typeof part === "string") return part;
              if (typeof part === "object" && part !== null && "content" in part && typeof part.content === "string") {
                return part.content;
              }
              return "";
            })
            .join("")
        : typeof content === "object" &&
            content !== null &&
            "content" in content &&
            typeof content.content === "string"
          ? content.content
          : "";
  if (raw === "") return {};
  const trimmed = raw.replace(/\s+/g, " ").trim();
  return {
    textPreview: trimmed.slice(0, TEXT_PREVIEW_LIMIT),
    textLength: raw.length,
  };
};

export const scopeSize = (scope: LayoutSessionScope): number => {
  if (scope.kind === "document") return 0;
  return scope.kind === "pages" ? scope.pageIds.length : scope.frameIds.length;
};

export const requireSession = (
  hub: LayoutSessionHub,
  layoutUid: string,
  agent: AgentContext,
): LayoutSession => {
  const session = hub.get(layoutUid);
  if (session === null) {
    throw new HttpError(503, "Layout session is unavailable", ErrorCode.SESSION_UNAVAILABLE);
  }
  if (session.companyUid !== agent.companyUid) {
    throw new HttpError(403, "Session belongs to another company", ErrorCode.AGENT_SCOPE_MISMATCH);
  }
  if (session.userUid !== agent.userUid) {
    throw new HttpError(403, "Session is owned by another user", ErrorCode.AGENT_SCOPE_MISMATCH);
  }
  return session;
};

/** Enforces the credential scope (`layout:read` / `layout:write`). */
export const assertAgentScope = (agent: AgentContext, required: "layout:read" | "layout:write"): void => {
  const granted = agent.scopes;
  const canWrite = granted.includes("layout:write");
  const canRead = granted.includes("layout:read") || canWrite;
  if (required === "layout:write" && !canWrite) {
    throw new HttpError(403, "Agent lacks layout:write scope", ErrorCode.OP_NOT_ALLOWED);
  }
  if (required === "layout:read" && !canRead) {
    throw new HttpError(403, "Agent lacks layout:read scope", ErrorCode.OP_NOT_ALLOWED);
  }
};

const requestOptions = (ctx: McpToolContext): { correlationKey?: string } =>
  ctx.correlationKey !== undefined ? { correlationKey: ctx.correlationKey } : {};

export const forward = async <T>(
  ctx: McpToolContext,
  layoutUid: string,
  req: Omit<ReqMessage, "t" | "id">,
): Promise<T> => {
  requireSession(ctx.hub, layoutUid, ctx.agent);
  assertAgentScope(ctx.agent, req.op === "cmd.apply" ? "layout:write" : "layout:read");
  const res = await ctx.hub.request<T>(layoutUid, req, requestOptions(ctx));
  if (!res.ok) {
    throw new ToolError(
      statusForCode(res.code),
      res.code ?? "Client rejected the request",
      res.message,
      res.revision,
      res.details,
    );
  }
  if (res.data === undefined) {
    throw new HttpError(502, "Client returned no data", ErrorCode.INTERNAL_ERROR);
  }
  return res.data;
};

/**
 * Resolves a paired session for cached-read tools and validates the session key.
 *
 * C-7: the server never stores the client-issued session key, so the key is
 * validated by a `session.ping` round trip to the paired editor client.
 *
 * @param ctx - Shared tool context (agent identity, hub, audit, correlation key).
 * @param layoutUid - Layout the agent wants to read.
 * @param sessionKey - Client-issued session key supplied by the agent.
 * @returns The paired layout session.
 * @throws {HttpError} SESSION_NOT_PAIRED (403) or the ping's client error.
 */
export const requirePairedSession = async (
  ctx: McpToolContext,
  layoutUid: string,
  sessionKey: string,
): Promise<LayoutSession> => {
  const session = requireSession(ctx.hub, layoutUid, ctx.agent);
  assertAgentScope(ctx.agent, "layout:read");
  if (!session.pairedAgents.has(ctx.agent.agentKey)) {
    throw new HttpError(403, "Session is not paired with this agent", ErrorCode.SESSION_NOT_PAIRED);
  }
  await forward<unknown>(ctx, layoutUid, {
    op: "session.ping",
    args: { sessionKey },
    deadlineMs: 5_000,
  });
  return session;
};

/** Summarises an inverse op for the audit log (op + target id only, no content). */
const summarizeOp = (op: LayoutOp): string => {
  const ids = layoutOpTargetIds(op);
  return `${op.op}${ids.length > 0 ? `:${ids.join(",")}` : ""}`;
};

export const forwardOps = async (
  ctx: McpToolContext,
  input: {
    layoutUid: string;
    sessionKey: string;
    intent: string;
    baseRevision: number;
    idempotencyKey: string;
  },
  ops: LayoutOp[],
  tool: string,
  preview?: { textPreview?: string; textLength?: number },
): Promise<ApplyResult> => {
  const result = await forward<ApplyResult>(ctx, input.layoutUid, {
    op: "cmd.apply",
    args: { sessionKey: input.sessionKey, intent: input.intent, ops },
    baseRevision: input.baseRevision,
    idempotencyKey: input.idempotencyKey,
    deadlineMs: 30_000,
  });
  const sourceUids = ops.flatMap((op) =>
    op.op === "placeGun.place" ? [`${op.sourceKind}:${op.sourceUid}`] : [],
  );
  const entry: AgentAuditEntry = {
    kind: "edit",
    layoutUid: input.layoutUid,
    tool,
    intent: input.intent,
    baseRevision: input.baseRevision,
    appliedRevision: result.revision,
    appliedOps: result.appliedOps,
    historyId: result.historyId,
    targetIds: ops.flatMap(layoutOpTargetIds),
    inverseOps: result.inverseOps.map(summarizeOp),
    ...(sourceUids.length > 0 && { sourceUids }),
    ...(preview !== undefined && preview),
  };
  await ctx.audit?.(entry);
  return result;
};
