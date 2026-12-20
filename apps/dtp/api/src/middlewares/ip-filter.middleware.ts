import type { NextFunction, Request, RequestHandler, Response } from "express";
import ipRangeCheck from "ip-range-check";
import { ErrorCode } from "@publix/core";

const isAllowedIp = (clientIp: string, allowedCidrs: string[]): boolean =>
  ipRangeCheck(clientIp, allowedCidrs);

export const allowIP = (allowedCidrs: string[]): RequestHandler => {
  return (req: Request, res: Response, next: NextFunction): void => {
    const clientIp = req.ip ?? req.socket.remoteAddress;

    if (!clientIp) {
      res.status(403).json({ ok: false, message: "IP not detected", code: ErrorCode.IP_NOT_DETECTED });
      return;
    }
    if (!isAllowedIp(clientIp, allowedCidrs)) {
      res.status(403).json({ ok: false, message: "IP not allowed", code: ErrorCode.IP_NOT_ALLOWED });
      return;
    }
    next();
  };
};
