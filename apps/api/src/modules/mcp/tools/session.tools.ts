import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  layoutLayoutsListSchema,
  layoutSessionAttachSchema,
  layoutSessionInfoSchema,
  type LiveSessionInfo,
  type SessionAttachResult,
} from "@publix/dto";
import {
  assertAgentScope,
  errorContent,
  forward,
  requirePairedSession,
  scopeSize,
  toolContent,
  type McpToolContext,
} from "../tool-utils";

/** Registers session lifecycle tools (attach/info/sessions.list). */
export const registerSessionTools = (server: McpServer, ctx: McpToolContext): void => {
  server.registerTool(
    "layout.session.attach",
    {
      description:
        "Request pairing with an open layout. The human editor approves and grants an access scope.",
      inputSchema: layoutSessionAttachSchema,
    },
    async (input) => {
      try {
        const data = await forward<SessionAttachResult>(ctx, input.layoutUid, {
          op: "session.attach",
          args: { agentId: ctx.agent.agentId, keyId: ctx.agent.keyId, name: ctx.agent.userName },
          deadlineMs: 60_000,
        });
        ctx.hub.markPaired(input.layoutUid, {
          agentId: ctx.agent.agentId,
          keyId: ctx.agent.keyId,
          name: ctx.agent.userName,
        });
        await ctx.audit?.({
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
        const session = await requirePairedSession(ctx, input.layoutUid, input.sessionKey);
        const info: LiveSessionInfo = {
          layoutUid: session.layoutUid,
          revision: session.revision,
          pageCount: session.summary?.pages.length ?? 0,
          activePage: session.activePage,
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
    "layout.sessions.list",
    {
      description: "List live sessions this agent is currently paired with.",
      inputSchema: layoutLayoutsListSchema,
      annotations: { readOnlyHint: true },
    },
    async () => {
      try {
        assertAgentScope(ctx.agent, "layout:read");
        const items = ctx.hub
          .listByAgent(ctx.agent.companyUid, ctx.agent.keyId)
          .map((session) => ({
            layoutUid: session.layoutUid,
            revision: session.revision,
            pageCount: session.summary?.pages.length ?? 0,
            agentName: session.pairedAgents.get(ctx.agent.keyId)?.name ?? "",
          }));
        return toolContent({ ok: true, items });
      } catch (error) {
        return errorContent(error);
      }
    },
  );
};
