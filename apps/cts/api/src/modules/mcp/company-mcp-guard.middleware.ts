import type { NextFunction, Request, RequestHandler, Response } from "express";
import { ErrorCode } from "@publix/core";
import { MCP_LIMIT_DISABLED } from "@publix/dto";
import { requireAgent } from "@publix/layout-session";
import { getCompanyLimits } from "@/lib/scope-assertions";

/**
 * 업체 MCP 차단 가드 — `CompanyRole.mcpLimit === -1`인 업체의 모든 MCP 요청을 403으로
 * 즉시 차단한다 (D-2: grant는 자연감소시키되 접근은 즉시 차단).
 *
 * `oauthBearerAuth` 뒤에 마운트한다(`req.agent` 필요). D-3에 따라 -1만 검사하며
 * N 초과는 요청 시점에 검사하지 않는다.
 *
 * @param req - `oauthBearerAuth`를 통과한 요청 (`req.agent` 설정됨)
 * @param res - 403 envelope을 보낼 응답
 * @param next - Express 연결
 * @returns 없음 — 차단 시 403 `{ ok, message, code }`, 통과 시 next()
 * @throws 없음 (내부 오류는 next(error)로 전달)
 *
 * @example
 * ```typescript
 * router.post("/", preAuthRateLimit, oauthBearerAuth, agentRateLimit, companyMcpGuard, handleMcpRequest);
 * ```
 */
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
