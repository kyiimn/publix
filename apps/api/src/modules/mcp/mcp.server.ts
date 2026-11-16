import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ErrorCode } from "@publix/core";
import { prisma } from "@publix/db";
import {
  LayoutOpSchema,
  TableEditSchema,
  colorInfoListQuerySchema,
  fontInfoListQuerySchema,
  layoutBatchApplySchema,
  layoutColorsListSchema,
  layoutDocumentSummarySchema,
  layoutFontsListSchema,
  layoutFrameCreateSchema,
  layoutFrameCrossPageSchema,
  layoutFrameDeleteSchema,
  layoutFrameGetSchema,
  layoutFrameMoveSchema,
  layoutFrameReorderSchema,
  layoutFrameResizeSchema,
  layoutFrameSetPropsSchema,
  layoutImageGetSchema,
  layoutImageSetPropsSchema,
  layoutLayoutsListSchema,
  layoutLockupCreateSchema,
  layoutLockupDisbandSchema,
  layoutPageGetSchema,
  layoutPageSetPropsSchema,
  layoutSessionAttachSchema,
  layoutSessionInfoSchema,
  layoutStylesListSchema,
  layoutTableEditSchema,
  layoutTableGetSchema,
  layoutTextGetSchema,
  layoutTextReplaceSchema,
  layoutTextStyleSchema,
  layoutThreadGetSchema,
  layoutThreadLinkSchema,
  layoutThreadSplitSchema,
  layoutThreadUnlinkSchema,
  layoutUndoSchema,
  layoutUnitsGetSchema,
  textStylePresetListQuerySchema,
  type ApplyResult,
  type LayoutOp,
  type LiveSessionInfo,
  type LockedLayoutCandidate,
  type SessionAttachResult,
  type SessionScope,
} from "@publix/dto";
import { HttpError } from "@/lib/http-error";
import { FontInfoService } from "@/modules/admin/font-info/font-info.service";
import { ColorInfoService } from "@/modules/admin/color-info/color-info.service";
import { TextStylePresetService } from "@/modules/admin/text-style-preset/text-style-preset.service";
import { UnitInfoService } from "@/modules/admin/unit-info/unit-info.service";
import {
  liveSessionHub,
  type LiveSession,
  type LiveSessionHub,
} from "@/modules/editor/page-layout/live-session.gateway";
import type { AgentContext } from "./agent-context";
import { getLayoutSkillSections } from "./layout-skill.content";

const toolContent = (data: unknown): { content: { type: "text"; text: string }[] } => ({
  content: [{ type: "text", text: JSON.stringify(data) }],
});

const fontInfoService = new FontInfoService();
const colorInfoService = new ColorInfoService();
const textStylePresetService = new TextStylePresetService();
const unitInfoService = new UnitInfoService();

const UNIT_INFO_DEFAULTS = {
  fontSize: "mm",
  lineGap: "percent",
  letterSpacing: "percent",
} as const;

/** Tool error that also carries the client's error code and revision (e.g. STALE_REVISION). */
class ToolError extends Error {
  constructor(
    public status: number,
    public code: string,
    public revision?: number,
  ) {
    super(code);
    this.name = "ToolError";
  }
}

const errorContent = (error: unknown): {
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
        }),
      },
    ],
  };
};

const statusForCode = (code: string | undefined): number => {
  switch (code) {
    case ErrorCode.STALE_REVISION:
    case ErrorCode.TEXT_FOCUSED:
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
      return 422;
    case ErrorCode.RATE_LIMITED:
      return 429;
    default:
      return 502;
  }
};

/** Audit record emitted by the MCP layer (D-14 masking applied before logging). */
export type AgentAuditEntry =
  | { kind: "attach"; layoutUid: string; scopeKind: SessionScope["kind"]; scopeSize: number }
  | {
      kind: "edit";
      layoutUid: string;
      tool: string;
      intent: string;
      baseRevision: number;
      appliedRevision: number;
      historyId: string;
      targetIds: string[];
      textPreview?: string;
      textLength?: number;
      inverseOps?: string[];
    }
  | { kind: "undo"; layoutUid: string; revision: number; historyId: string | null };

/** Sink for audit records; failures are swallowed by the caller. */
export type AgentAuditFunction = (entry: AgentAuditEntry) => Promise<void>;

const TEXT_PREVIEW_LIMIT = 80;

const previewText = (content: unknown): { textPreview?: string; textLength?: number } => {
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
        : "";
  if (raw === "") return {};
  const trimmed = raw.replace(/\s+/g, " ").trim();
  return {
    textPreview: trimmed.slice(0, TEXT_PREVIEW_LIMIT),
    textLength: raw.length,
  };
};

const scopeSize = (scope: SessionScope): number => {
  if (scope.kind === "document") return 0;
  return scope.kind === "pages" ? scope.pageIds.length : scope.frameIds.length;
};

const requireSession = (hub: LiveSessionHub, layoutUid: string, agent: AgentContext): LiveSession => {
  const session = hub.get(layoutUid);
  if (session === null) {
    throw new HttpError(503, "Live session is unavailable", ErrorCode.SESSION_UNAVAILABLE);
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
const assertAgentScope = (agent: AgentContext, required: "layout:read" | "layout:write"): void => {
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

const forward = async <T>(
  hub: LiveSessionHub,
  agent: AgentContext,
  layoutUid: string,
  req: Omit<import("@publix/dto").ReqMessage, "t" | "id">,
): Promise<T> => {
  requireSession(hub, layoutUid, agent);
  assertAgentScope(agent, req.op === "cmd.apply" ? "layout:write" : "layout:read");
  const res = await hub.request<T>(layoutUid, req);
  if (!res.ok) {
    throw new ToolError(
      statusForCode(res.code),
      res.code ?? "Client rejected the request",
      res.revision,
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
 * @param hub - Live-session registry
 * @param layoutUid - Layout the agent wants to read
 * @param agent - Authenticated agent identity
 * @param sessionKey - Client-issued session key supplied by the agent
 * @returns The paired live session
 * @throws {HttpError} SESSION_NOT_PAIRED (403) or the ping's client error
 */
const requirePairedSession = async (
  hub: LiveSessionHub,
  layoutUid: string,
  agent: AgentContext,
  sessionKey: string,
): Promise<LiveSession> => {
  const session = requireSession(hub, layoutUid, agent);
  assertAgentScope(agent, "layout:read");
  if (session.pairedAgent === null || session.pairedAgent.keyId !== agent.keyId) {
    throw new HttpError(403, "Session is not paired with this agent", ErrorCode.SESSION_NOT_PAIRED);
  }
  await forward<unknown>(hub, agent, layoutUid, {
    op: "session.ping",
    args: { sessionKey },
    deadlineMs: 5_000,
  });
  return session;
};

const opsTargetIds = (ops: LayoutOp[]): string[] => {
  const ids: string[] = [];
  for (const op of ops) {
    switch (op.op) {
      case "frame.create":
        ids.push(op.parentId);
        break;
      case "thread.link":
        ids.push(op.sourceId, op.targetId);
        break;
      case "thread.unlink":
      case "lockup.create":
      case "lockup.disband":
        ids.push(...op.frameIds);
        break;
      case "frame.reorder":
        ids.push(...op.frameIds, op.anchor.frameId);
        break;
      case "frame.crossPage":
        ids.push(...op.frameIds);
        break;
      default:
        ids.push(op.id);
        break;
    }
  }
  return ids;
};

/** Summarises an inverse op for the audit log (op + target id only, no content). */
const summarizeOp = (op: LayoutOp): string => {
  const ids = opsTargetIds([op]);
  return `${op.op}${ids.length > 0 ? `:${ids.join(",")}` : ""}`;
};

const forwardOps = async (
  hub: LiveSessionHub,
  agent: AgentContext,
  input: {
    layoutUid: string;
    sessionKey: string;
    intent: string;
    baseRevision: number;
    idempotencyKey: string;
  },
  ops: LayoutOp[],
  tool: string,
  audit?: AgentAuditFunction,
  preview?: { textPreview?: string; textLength?: number },
): Promise<ApplyResult> => {
  const result = await forward<ApplyResult>(hub, agent, input.layoutUid, {
    op: "cmd.apply",
    args: { sessionKey: input.sessionKey, intent: input.intent, ops },
    baseRevision: input.baseRevision,
    idempotencyKey: input.idempotencyKey,
    deadlineMs: 30_000,
  });
  await audit?.({
    kind: "edit",
    layoutUid: input.layoutUid,
    tool,
    intent: input.intent,
    baseRevision: input.baseRevision,
    appliedRevision: result.revision,
    historyId: result.historyId,
    targetIds: opsTargetIds(ops),
    inverseOps: result.inverseOps.map(summarizeOp),
    ...(preview !== undefined && preview),
  });
  return result;
};

/**
 * Builds a stateless MCP server exposing the P0 layout agent surface.
 *
 * Every writing tool flows through {@link LiveSessionHub}: the client applies
 * the id-addressed ops, pushes one snapshot, and returns `ApplyResult`.
 *
 * @param agent - Authenticated agent identity for this request.
 * @param hub - Live-session registry (defaults to the process singleton).
 * @returns A configured {@link McpServer} that can be connected to a transport.
 *
 * @example
 * ```typescript
 * const server = buildMcpServer(requireAgent(req));
 * const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
 * await server.connect(transport);
 * await transport.handleRequest(req, res, req.body);
 * ```
 */
export const buildMcpServer = (
  agent: AgentContext,
  hub: LiveSessionHub = liveSessionHub,
  audit?: AgentAuditFunction,
): McpServer => {
  const server = new McpServer({ name: "publix-layout", version: "0.1.0" });

  const skill = getLayoutSkillSections();
  const resourceBodies: { name: string; uri: string; title: string; text: string }[] = [
    {
      name: "layout-docs-data-model",
      uri: "layout://docs/data-model",
      title: "Layout data model",
      text: skill["data-model"],
    },
    {
      name: "layout-docs-editing-guide",
      uri: "layout://docs/editing-guide",
      title: "Layout editing guide",
      text: skill["editing-guide"],
    },
    {
      name: "layout-docs-field-reference",
      uri: "layout://docs/field-reference",
      title: "Layout field reference",
      text: skill["field-reference"],
    },
  ];
  for (const body of resourceBodies) {
    server.registerResource(
      body.name,
      body.uri,
      {
        title: body.title,
        description: "Layout domain knowledge for AI agents",
        mimeType: "text/markdown",
      },
      async (uri) => ({
        contents: [{ uri: uri.href, mimeType: "text/markdown", text: body.text }],
      }),
    );
  }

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
        assertAgentScope(agent, "layout:read");
        const rows = await prisma.pageLayout.findMany({
          where: {
            isLock: true,
            lockUserUid: agent.userUid,
            plan: { publish: { media: { companyUid: agent.companyUid } } },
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
        assertAgentScope(agent, "layout:read");
        const { page: _page, limit: _limit, ...filter } = fontInfoListQuerySchema.parse({});
        const { items, total } = await fontInfoService.getAll(agent.companyUid, {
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
        assertAgentScope(agent, "layout:read");
        const { page: _page, limit: _limit, ...filter } = colorInfoListQuerySchema.parse({});
        const { items, total } = await colorInfoService.getAll(agent.companyUid, {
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
        assertAgentScope(agent, "layout:read");
        const { page: _page, limit: _limit, ...filter } =
          textStylePresetListQuerySchema.parse({});
        const { items, total } = await textStylePresetService.getAll(agent.companyUid, {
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
        assertAgentScope(agent, "layout:read");
        const unitInfo = await unitInfoService.get(agent.companyUid);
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

  server.registerTool(
    "layout.session.attach",
    {
      description:
        "Request pairing with an open layout. The human editor approves and grants an access scope.",
      inputSchema: layoutSessionAttachSchema,
    },
    async (input) => {
      try {
        const data = await forward<SessionAttachResult>(hub, agent, input.layoutUid, {
          op: "session.attach",
          args: { agentId: agent.agentId, keyId: agent.keyId, name: agent.userName },
          deadlineMs: 60_000,
        });
        hub.markPaired(input.layoutUid, {
          agentId: agent.agentId,
          keyId: agent.keyId,
          name: agent.userName,
        });
        await audit?.({
          kind: "attach",
          layoutUid: input.layoutUid,
          scopeKind: data.scope.kind,
          scopeSize: scopeSize(data.scope),
        });
        return toolContent({ ok: true, ...data });
      } catch (error) {
        return errorContent(error);
      }
    },
  );

  server.registerTool(
    "layout.session.info",
    {
      description: "Return live-session revision, page count, active page and lock owner.",
      inputSchema: layoutSessionInfoSchema,
      annotations: { readOnlyHint: true },
    },
    async (input) => {
      try {
        const session = await requirePairedSession(hub, input.layoutUid, agent, input.sessionKey);
        const info: LiveSessionInfo = {
          layoutUid: session.layoutUid,
          revision: session.revision,
          pageCount: session.summary?.pages.length ?? 0,
          activePage: null,
          mode: session.mode,
          lockUserUid: session.userUid,
          lockUserName: session.userName,
        };
        return toolContent({ ok: true, info });
      } catch (error) {
        return errorContent(error);
      }
    },
  );

  server.registerTool(
    "layout.document.summary",
    {
      description: "Return the cached page/frame summary of the open document.",
      inputSchema: layoutDocumentSummarySchema,
      annotations: { readOnlyHint: true },
    },
    async (input) => {
      try {
        const session = await requirePairedSession(hub, input.layoutUid, agent, input.sessionKey);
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
        const data = await forward<unknown>(hub, agent, input.layoutUid, {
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
      description: "Return the full content model (text + run styles) of a text frame.",
      inputSchema: layoutTextGetSchema,
      annotations: { readOnlyHint: true },
    },
    async (input) => {
      try {
        const data = await forward<unknown>(hub, agent, input.layoutUid, {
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
    "layout.image.setProps",
    {
      description:
        "Edit an image (by image or frame id): display rect, dpi, url, z-order, text-wrap mode/offset, object-fit.",
      inputSchema: layoutImageSetPropsSchema,
    },
    async (input) => {
      try {
        const op: LayoutOp = {
          op: "image.setProps",
          id: input.id,
          ...(input.x !== undefined && { x: input.x }),
          ...(input.y !== undefined && { y: input.y }),
          ...(input.width !== undefined && { width: input.width }),
          ...(input.height !== undefined && { height: input.height }),
          ...(input.dpi !== undefined && { dpi: input.dpi }),
          ...(input.url !== undefined && { url: input.url }),
          ...(input.zIndex !== undefined && { zIndex: input.zIndex }),
          ...(input.textWrapMode !== undefined && { textWrapMode: input.textWrapMode }),
          ...(input.textWrapOffset !== undefined && { textWrapOffset: input.textWrapOffset }),
          ...(input.objectFit !== undefined && { objectFit: input.objectFit }),
        };
        const result = await forwardOps(hub, agent, input, [op], "layout.image.setProps", audit);
        return toolContent({ ok: true, ...result });
      } catch (error) {
        return errorContent(error);
      }
    },
  );

  server.registerTool(
    "layout.frame.move",
    {
      description: "Move a frame to an absolute position (mm). Requires baseRevision.",
      inputSchema: layoutFrameMoveSchema,
    },
    async (input) => {
      try {
        const op: LayoutOp = { op: "frame.move", id: input.id, left: input.left, top: input.top };
        const result = await forwardOps(hub, agent, input, [op], "layout.frame.move", audit);
        return toolContent({ ok: true, ...result });
      } catch (error) {
        return errorContent(error);
      }
    },
  );

  server.registerTool(
    "layout.frame.resize",
    {
      description: "Resize a frame (mm). Requires baseRevision.",
      inputSchema: layoutFrameResizeSchema,
    },
    async (input) => {
      try {
        const op: LayoutOp = { op: "frame.resize", id: input.id, width: input.width, height: input.height };
        const result = await forwardOps(hub, agent, input, [op], "layout.frame.resize", audit);
        return toolContent({ ok: true, ...result });
      } catch (error) {
        return errorContent(error);
      }
    },
  );

  server.registerTool(
    "layout.frame.setProps",
    {
      description:
        "Update frame role/visibility/lock/zIndex/rotation/background/borders/padding. Requires baseRevision.",
      inputSchema: layoutFrameSetPropsSchema,
    },
    async (input) => {
      try {
        const op: LayoutOp = {
          op: "frame.setProps",
          id: input.id,
          ...(input.role !== undefined && { role: input.role }),
          ...(input.visible !== undefined && { visible: input.visible }),
          ...(input.lock !== undefined && { lock: input.lock }),
          ...(input.zIndex !== undefined && { zIndex: input.zIndex }),
          ...(input.rotation !== undefined && { rotation: input.rotation }),
          ...(input.backgroundColor !== undefined && { backgroundColor: input.backgroundColor }),
          ...(input.backgroundOpacity !== undefined && { backgroundOpacity: input.backgroundOpacity }),
          ...(input.borderTopWidth !== undefined && { borderTopWidth: input.borderTopWidth }),
          ...(input.borderRightWidth !== undefined && { borderRightWidth: input.borderRightWidth }),
          ...(input.borderBottomWidth !== undefined && { borderBottomWidth: input.borderBottomWidth }),
          ...(input.borderLeftWidth !== undefined && { borderLeftWidth: input.borderLeftWidth }),
          ...(input.paddingTop !== undefined && { paddingTop: input.paddingTop }),
          ...(input.paddingRight !== undefined && { paddingRight: input.paddingRight }),
          ...(input.paddingBottom !== undefined && { paddingBottom: input.paddingBottom }),
          ...(input.paddingLeft !== undefined && { paddingLeft: input.paddingLeft }),
        };
        const result = await forwardOps(hub, agent, input, [op], "layout.frame.setProps", audit);
        return toolContent({ ok: true, ...result });
      } catch (error) {
        return errorContent(error);
      }
    },
  );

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
          hub,
          agent,
          input,
          [op],
          "layout.text.replace",
          audit,
          previewText(input.content),
        );
        return toolContent({ ok: true, ...result });
      } catch (error) {
        return errorContent(error);
      }
    },
  );

  server.registerTool(
    "layout.sessions.list",
    {
      description: "List live sessions this agent is currently paired with.",
      inputSchema: layoutLayoutsListSchema,
      annotations: { readOnlyHint: true },
    },
    async () => {
      try {
        assertAgentScope(agent, "layout:read");
        const items = hub.listByAgent(agent.companyUid, agent.keyId).map((session) => ({
          layoutUid: session.layoutUid,
          revision: session.revision,
          pageCount: session.summary?.pages.length ?? 0,
          agentName: session.pairedAgent?.name ?? "",
        }));
        return toolContent({ ok: true, items });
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
        const data = await forward<unknown>(hub, agent, input.layoutUid, {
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
        const data = await forward<unknown>(hub, agent, input.layoutUid, {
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
        const data = await forward<unknown>(hub, agent, input.layoutUid, {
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
        const data = await forward<unknown>(hub, agent, input.layoutUid, {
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
    "layout.undo",
    {
      description:
        "Undo the agent's own most recent edit. Rejected when a human or another agent owns the top of history.",
      inputSchema: layoutUndoSchema,
    },
    async (input) => {
      try {
        const result = await forward<{ revision: number; historyId: string }>(
          hub,
          agent,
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
        await audit?.({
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
    "layout.frame.reorder",
    {
      description: "Reposition frames relative to an anchor within a parent (id-based z reorder).",
      inputSchema: layoutFrameReorderSchema,
    },
    async (input) => {
      try {
        const op: LayoutOp = {
          op: "frame.reorder",
          frameIds: input.frameIds,
          parentId: input.parentId,
          anchor: input.anchor,
        };
        const result = await forwardOps(hub, agent, input, [op], "layout.frame.reorder", audit);
        return toolContent({ ok: true, ...result });
      } catch (error) {
        return errorContent(error);
      }
    },
  );

  server.registerTool(
    "layout.frame.crossPage",
    {
      description: "Create/expand/collapse a cross-page span for a frame (document mode).",
      inputSchema: layoutFrameCrossPageSchema,
    },
    async (input) => {
      try {
        const op: LayoutOp = {
          op: "frame.crossPage",
          frameIds: input.frameIds,
          ...(input.crossPageCount !== undefined && { crossPageCount: input.crossPageCount }),
          ...(input.crossPageDestWidth !== undefined && { crossPageDestWidth: input.crossPageDestWidth }),
          ...(input.crossPageDestWidthMm !== undefined && { crossPageDestWidthMm: input.crossPageDestWidthMm }),
          ...(input.placement !== undefined && { placement: input.placement }),
        };
        const result = await forwardOps(hub, agent, input, [op], "layout.frame.crossPage", audit);
        return toolContent({ ok: true, ...result });
      } catch (error) {
        return errorContent(error);
      }
    },
  );

  server.registerTool(
    "layout.frame.create",
    {
      description:
        "Create a frame under a page, frame, or table cell. Returns createdIds for follow-up ops.",
      inputSchema: layoutFrameCreateSchema,
    },
    async (input) => {
      try {
        const op: LayoutOp = {
          op: "frame.create",
          parentId: input.parentId,
          type: input.type,
          rect: input.rect,
          ...(input.position !== undefined && { position: input.position }),
          ...(input.role !== undefined && { role: input.role }),
          ...(input.zIndex !== undefined && { zIndex: input.zIndex }),
          ...(input.content !== undefined && { content: input.content }),
        };
        const result = await forwardOps(hub, agent, input, [op], "layout.frame.create", audit);
        return toolContent({ ok: true, ...result });
      } catch (error) {
        return errorContent(error);
      }
    },
  );

  server.registerTool(
    "layout.frame.delete",
    {
      description: "Delete a frame. Always requires human approval in the editor.",
      inputSchema: layoutFrameDeleteSchema,
      annotations: { destructiveHint: true },
    },
    async (input) => {
      try {
        const op: LayoutOp = { op: "frame.delete", id: input.id };
        const result = await forwardOps(hub, agent, input, [op], "layout.frame.delete", audit);
        return toolContent({ ok: true, ...result });
      } catch (error) {
        return errorContent(error);
      }
    },
  );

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
        const result = await forwardOps(hub, agent, input, [op], "layout.page.setProps", audit);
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
        "Apply text/paragraph style changes by re-injecting the whole content model (D-11).",
      inputSchema: layoutTextStyleSchema,
    },
    async (input) => {
      try {
        const op: LayoutOp = { op: "text.style", id: input.id, content: input.content };
        const result = await forwardOps(hub, agent, input, [op], "layout.text.style", audit, previewText(input.content));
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
          hub,
          agent,
          input,
          [op],
          "layout.table.edit",
          audit,
          parsed.data.kind === "cell.setContent" ? previewText(parsed.data.content) : undefined,
        );
        return toolContent({ ok: true, ...result });
      } catch (error) {
        return errorContent(error);
      }
    },
  );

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
        const result = await forwardOps(hub, agent, input, [op], "layout.thread.link", audit);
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
        const result = await forwardOps(hub, agent, input, [op], "layout.thread.unlink", audit);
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
        const result = await forwardOps(hub, agent, input, [op], "layout.thread.split", audit);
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
        const result = await forwardOps(hub, agent, input, [op], "layout.lockup.create", audit);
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
        const result = await forwardOps(hub, agent, input, [op], "layout.lockup.disband", audit);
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
          hub,
          agent,
          input,
          parsed.data,
          "layout.batch.apply",
          audit,
          textOp !== undefined ? previewText(textOp.content) : undefined,
        );
        return toolContent({ ok: true, ...result });
      } catch (error) {
        return errorContent(error);
      }
    },
  );

  return server;
};
