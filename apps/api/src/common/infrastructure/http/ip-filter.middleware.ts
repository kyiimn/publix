import { NextFunction, Request, Response } from "express";
import ipRangeCheck from "ip-range-check";

/**
 * IP whitelist middleware.
 * @param allowedCidrs - List of allowed CIDRs (e.g. ["127.0.0.1", "10.0.0.0/8"])
 */
export const allowIP = (allowedCidrs: string[]) => {
  return (req: Request, res: Response, next: NextFunction): void => {
    const clientIp =
      (req.headers["x-forwarded-for"] as string | undefined)?.split(",")[0]?.trim() ||
      req.socket.remoteAddress;

    if (!clientIp) {
      res.status(403).json({ ok: false, message: "IP not detected" });
      return;
    }
    if (!ipRangeCheck(clientIp, allowedCidrs)) {
      res
        .status(403)
        .json({ ok: false, message: "IP not allowed", ip: clientIp });
      return;
    }
    next();
  };
};