import { Router, type NextFunction, type Request, type Response } from "express";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { ErrorCode } from "@publix/core";
import { LogAction, LogModule } from "@publix/cts-db";
import { logService } from "@/modules/log/log.service";
import type { ActorContext } from "@/modules/log/log-context";
import { preAuthRateLimit } from "@/middlewares/pre-auth-rate-limit.middleware";
import { oauthBearerAuth } from "@/modules/oauth/bearer";
import { agentRateLimit } from "@/modules/agent/agent-rate-limit.middleware";
import { requireAgent } from "../agent-context";
import { companyMcpGuard } from "../company-mcp-guard.middleware";
import { buildMcpServer, type AgentAuditFunction } from "./mcp.server";
import { layoutSessionHub } from "@/modules/editor/page-layout/layout-session.gateway";

const router = Router();

const buildAudit = (req: Request, agent: ReturnType<typeof requireAgent>): AgentAuditFunction =>
  async (entry) => {
    const actor: ActorContext = {
      companyUid: agent.companyUid,
      userUid: agent.userUid,
      userName: agent.userName,
      method: req.method,
      route: req.originalUrl,
      clientSource: "mcp",
      ...(req.requestId !== undefined && { requestId: req.requestId }),
      ...(req.ip !== undefined && { ipAddress: req.ip }),
    };
    const agentMeta = { agentKey: agent.agentKey, oauthClientId: agent.clientId };

    if (entry.kind === "attach") {
      await logService.log(actor, {
        action: LogAction.AI_SESSION_ATTACH,
        module: LogModule.AGENT,
        entityType: "PageLayout",
        entityUid: entry.layoutUid,
        after: { scopeKind: entry.scopeKind, scopeSize: entry.scopeSize },
        metadata: agentMeta,
      });
      return;
    }

    if (entry.kind === "undo") {
      await logService.log(actor, {
        action: LogAction.AI_UNDO,
        module: LogModule.AGENT,
        entityType: "PageLayout",
        entityUid: entry.layoutUid,
        after: { revision: entry.revision },
        metadata: { ...agentMeta, historyId: entry.historyId },
      });
      return;
    }

    await logService.log(actor, {
      action: LogAction.AI_EDIT,
      module: LogModule.AGENT,
      entityType: "PageLayout",
      entityUid: entry.layoutUid,
      after: { appliedOps: entry.appliedOps, revision: entry.appliedRevision },
      metadata: {
        ...agentMeta,
        tool: entry.tool,
        intent: entry.intent,
        baseRevision: entry.baseRevision,
        appliedRevision: entry.appliedRevision,
        historyId: entry.historyId,
        targetIds: entry.targetIds,
        ...(entry.textPreview !== undefined && { textPreview: entry.textPreview }),
        ...(entry.textLength !== undefined && { textLength: entry.textLength }),
        ...(entry.inverseOps !== undefined && { inverseOps: entry.inverseOps }),
      },
    });
  };

/**
 * Handles one stateless MCP JSON-RPC exchange.
 *
 * A fresh `McpServer` + transport pair is created per request (P0 stateless
 * mode): the layout session hub is a process singleton, so no MCP session state
 * needs to survive between calls.
 *
 * @param req - Express request whose body was parsed by the global JSON parser.
 * @param res - Express response streamed by the MCP transport.
 * @param next - Express error continuation.
 * @returns Promise resolved when the transport finishes the exchange.
 *
 * @example
 * ```typescript
 * router.post("/", preAuthRateLimit, oauthBearerAuth, agentRateLimit, handleMcpRequest);
 * ```
 */
const handleMcpRequest = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const agent = requireAgent(req);
    const rawId = req.body?.id;
    // JSON-RPC ids are per-connection counters, so two agents can both be in
    // flight on id "1". Prefix with the authenticated agent key to keep each
    // agent's correlation keys (and its cancel lookups) isolated.
    const correlationKey = rawId == null ? undefined : `${agent.agentKey}:${String(rawId)}`;
    const server = buildMcpServer(agent, undefined, buildAudit(req, agent), {
      ...(correlationKey !== undefined && { correlationKey }),
    });

    if (
      req.body?.method === "notifications/cancelled" &&
      req.body?.params?.requestId != null
    ) {
      layoutSessionHub.cancelCorrelated(
        `${agent.agentKey}:${String(req.body.params.requestId)}`,
      );
    }

    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on("close", () => {
      void transport.close();
      void server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (error) {
    next(error);
  }
};

const rejectStatelessStream = (_req: Request, res: Response): void => {
  res.status(405).json({
    ok: false,
    message: "Method not allowed in stateless MCP mode",
    code: ErrorCode.NOT_IMPLEMENTED,
  });
};

router.post("/", preAuthRateLimit, oauthBearerAuth, agentRateLimit, companyMcpGuard, handleMcpRequest);
router.get("/", preAuthRateLimit, oauthBearerAuth, agentRateLimit, rejectStatelessStream);
router.delete("/", preAuthRateLimit, oauthBearerAuth, agentRateLimit, rejectStatelessStream);

export default router;
