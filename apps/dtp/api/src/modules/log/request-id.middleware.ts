import type { Request, Response, NextFunction } from "express";
import { randomUUID } from "node:crypto";

const MAX_REQUEST_ID_LENGTH = 64;

export const requestIdMiddleware = (req: Request, res: Response, next: NextFunction): void => {
  const raw = req.headers["x-request-id"];
  const requestId =
    typeof raw === "string" && raw.length > 0 && raw.length <= MAX_REQUEST_ID_LENGTH
      ? raw
      : randomUUID();
  req.requestId = requestId;
  res.setHeader("X-Request-Id", requestId);
  next();
};
