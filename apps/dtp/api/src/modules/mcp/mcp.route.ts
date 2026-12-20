import { Router, type NextFunction, type Request, type Response } from "express";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { ErrorCode } from "@publix/core";
import { LogAction, LogModule } from "@publix/dtp-db";
import { logService } from "@/modules/log/log.service";
import type { ActorContext } from "@/modules/log/log-context";
import {
  buildMcpServer,
  layoutSessionHub,
  preAuthRateLimit,
  requireAgent,
  type AgentAuditFunction,
} from "@publix/layout-session";
import { agentRateLimit } from "@/modules/agent/agent-rate-limit.middleware";
import { dtpOAuthCore } from "@/modules/oauth/oauth.wiring";
import { companyMcpGuard } from "./company-mcp-guard.middleware";
import { dtpMcpServerConfig } from "./dtp-mcp.config";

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
        action: LogAction.UPDATE,
        module: LogModule.DOCUMENT,
        entityType: "Document",
        entityUid: entry.layoutUid,
        after: { scopeKind: entry.scopeKind, scopeSize: entry.scopeSize },
        metadata: { ...agentMeta, kind: "attach" },
      });
      return;
    }

    if (entry.kind === "undo") {
      await logService.log(actor, {
        action: LogAction.UPDATE,
        module: LogModule.DOCUMENT,
        entityType: "Document",
        entityUid: entry.layoutUid,
        after: { revision: entry.revision },
        metadata: { ...agentMeta, kind: "undo", historyId: entry.historyId },
      });
      return;
    }

    if (entry.kind === "book-edit") {
      await logService.log(actor, {
        action: LogAction.UPDATE,
        module: LogModule.BOOK,
        entityType: "Book",
        entityUid: entry.bookUid,
        after: {
          bookVersion: entry.bookVersion,
          ops: entry.ops,
          changedDocumentIds: entry.targetIds,
        },
        metadata: {
          ...agentMeta,
          kind: "book-edit",
          tool: entry.tool,
          intent: entry.intent,
          baseRevision: entry.baseRevision,
          layoutUid: entry.layoutUid,
        },
      });
      return;
    }

    await logService.log(actor, {
      action: LogAction.UPDATE,
      module: LogModule.DOCUMENT,
      entityType: "Document",
      entityUid: entry.layoutUid,
      after: { appliedOps: entry.appliedOps, revision: entry.appliedRevision },
      metadata: {
        ...agentMeta,
        kind: "edit",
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

const handleMcpRequest = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const agent = requireAgent(req);
    const rawId = req.body?.id;
    const correlationKey =
      rawId === null || rawId === undefined ? undefined : `${agent.agentKey}:${String(rawId)}`;
    const server = buildMcpServer(agent, dtpMcpServerConfig, buildAudit(req, agent), {
      ...(correlationKey !== undefined && { correlationKey }),
    });

    if (
      req.body?.method === "notifications/cancelled" &&
      req.body?.params?.requestId !== null &&
      req.body?.params?.requestId !== undefined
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

router.post(
  "/",
  preAuthRateLimit,
  dtpOAuthCore.bearerAuth,
  agentRateLimit,
  companyMcpGuard,
  handleMcpRequest,
);
router.get("/", preAuthRateLimit, rejectStatelessStream);
router.delete("/", preAuthRateLimit, rejectStatelessStream);

export default router;
