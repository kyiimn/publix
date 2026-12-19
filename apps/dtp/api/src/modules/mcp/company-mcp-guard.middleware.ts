import type { NextFunction, Request, RequestHandler, Response } from "express";
import { ErrorCode } from "@publix/core";
import { MCP_LIMIT_DISABLED } from "@publix/dto";
import { requireAgent } from "@publix/layout-session";
import { getCompanyLimits } from "@/lib/scope-assertions";

export const companyMcpGuard: RequestHandler = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const agent = requireAgent(req);
    const { mcpLimit } = await getCompanyLimits(agent.companyUid);
    if (mcpLimit === MCP_LIMIT_DISABLED) {
      res.status(403).json({
        ok: false,
        message: "MCP is disabled for this company",
        code: ErrorCode.MCP_DISABLED,
      });
      return;
    }
    next();
  } catch (error) {
    next(error);
  }
};
