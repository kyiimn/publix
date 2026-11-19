import type { Request, Response, NextFunction } from "express";
import { randomUUID } from "node:crypto";

/**
 * 각 요청에 고유 requestId를 부여하는 미들웨어.
 *
 * `req.requestId`에 UUID를 설정하고 `X-Request-Id` 응답 헤더로 반환한다.
 * 로깅 서비스에서 연관 이벤트를 그룹핑할 때 사용한다 (예: logout → N개 unlock).
 *
 * @param req - Express request
 * @param res - Express response
 * @param next - Express next middleware
 * @example
 * // app.ts
 * app.use(requestIdMiddleware);
 * // → 모든 요청에 req.requestId 설정
 */
export const requestIdMiddleware = (req: Request, res: Response, next: NextFunction): void => {
  const requestId = (req.headers["x-request-id"] as string | undefined) ?? randomUUID();
  (req as Request & { requestId: string }).requestId = requestId;
  res.setHeader("X-Request-Id", requestId);
  next();
};