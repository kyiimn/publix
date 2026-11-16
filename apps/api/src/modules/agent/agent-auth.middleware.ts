import { NextFunction, Request, Response } from "express";
import { ErrorCode } from "@publix/core";
import { prisma } from "@publix/db";
import { HttpError } from "@/lib/http-error";
import type { AgentContext } from "@/modules/mcp/agent-context";
import { verifyAgentToken } from "./agent-token.service";

const resolveDevAgent = async (): Promise<AgentContext | null> => {
  const userUid = process.env.AGENT_DEV_USER_UID;
  if (userUid === undefined || userUid === "") return null;
  const user = await prisma.userInfo.findUnique({
    where: { uid: userUid },
    select: { uid: true, name: true, dept: { select: { companyUid: true } } },
  });
  if (user === null) return null;
  return {
    agentId: "dev",
    keyId: "dev",
    userUid: user.uid,
    userName: user.name,
    companyUid: user.dept.companyUid,
    scopes: ["layout:read", "layout:write"],
  };
};

/**
 * Authenticates an agent bearer token and attaches the delegating identity.
 *
 * Two accepted sources, in order:
 * 1. `AGENT_DEV_TOKEN` — development-only static token (P0 convenience).
 * 2. A short-lived bearer JWT issued by `POST /agent/token` (P1).
 *
 * Company isolation is re-derived from the database on every request, never
 * trusted from the token alone.
 *
 * @param req - Express request with `Authorization: Bearer <token>`.
 * @param res - Express response for the 401 envelope.
 * @param next - Express continuation.
 * @returns Promise resolved after `next()` or error forwarding.
 *
 * @example
 * ```typescript
 * router.post("/", agentAuthMiddleware, agentRateLimit, handleMcpRequest);
 * ```
 */
export const agentAuthMiddleware = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const header = req.headers.authorization;
    const token = header?.startsWith("Bearer ") ? header.slice(7) : undefined;
    if (token === undefined || token === "") {
      res.status(401).json({
        ok: false,
        message: "Agent authentication required",
        code: ErrorCode.UNAUTHORIZED,
      });
      return;
    }

    const devToken = process.env.AGENT_DEV_TOKEN;
    if (devToken !== undefined && devToken !== "" && token === devToken) {
      const dev = await resolveDevAgent();
      if (dev === null) {
        throw new HttpError(
          500,
          "AGENT_DEV_USER_UID is not configured",
          ErrorCode.AGENT_DISABLED,
        );
      }
      req.agent = dev;
      next();
      return;
    }

    const agent = await verifyAgentToken(token);
    req.agent = {
      agentId: agent.agentUid,
      keyId: agent.keyId,
      userUid: agent.userUid,
      userName: agent.userName,
      companyUid: agent.companyUid,
      scopes: agent.scopes,
    };
    next();
  } catch (error) {
    next(error);
  }
};
