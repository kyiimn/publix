import { NextFunction, Request, Response } from "express";
import { issueAgentToken } from "./agent-token.service";

const readHeader = (req: Request, name: string): string | undefined => {
  const value = req.headers[name];
  return Array.isArray(value) ? value[0] : value;
};

/**
 * HTTP adapter for `POST /agent/token`.
 *
 * The endpoint is intentionally unauthenticated: the caller proves possession
 * of the credential secret, and the response is a short-lived bearer token.
 */
export class AgentTokenController {
  /**
   * Exchanges credential headers for a bearer token.
   *
   * @param req - Headers `X-Agent-Key-Id`, `X-Agent-Secret`, `X-Agent-Timestamp`, `X-Agent-Nonce`.
   * @param res - Responds `{ ok, data: AgentTokenResponse }`.
   * @param next - Forwards errors.
   * @returns Promise resolved after the response is sent.
   *
   * @example
   * ```typescript
   * router.post("/token", controller.issue);
   * ```
   */
  issue = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const data = await issueAgentToken({
        keyId: readHeader(req, "x-agent-key-id"),
        secret: readHeader(req, "x-agent-secret"),
        timestamp: readHeader(req, "x-agent-timestamp"),
        nonce: readHeader(req, "x-agent-nonce"),
      });
      res.status(200).json({ ok: true, data });
    } catch (error) {
      next(error);
    }
  };
}
