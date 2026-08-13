import { NextFunction, Request, Response } from "express";
import ipRangeCheck from "ip-range-check";
import { ErrorCode } from "@paper-gen/core";

/**
 * IP whitelist middleware.
 * Blocks requests from IPs outside the allowed CIDRs.
 *
 * Uses `req.ip` which is populated by Express based on the `trust proxy` setting:
 * - When `trust proxy` is **not** set: `req.ip` = `req.socket.remoteAddress`
 *   (direct connection, safe for localhost-only deployment).
 * - When `trust proxy` is set to the reverse proxy IP(s): `req.ip` is resolved
 *   from `x-forwarded-for` by walking the proxy chain backwards — this prevents
 *   spoofing because only IPs **after** the trusted proxy are accepted.
 *
 * **Never read `x-forwarded-for` directly.** A client can set this header to any
 * value. Always rely on Express's `req.ip` + `trust proxy` for safe IP detection.
 *
 * @param allowedCidrs - List of allowed CIDRs (e.g. ["127.0.0.1", "10.0.0.0/8"])
 * @returns Express middleware that checks the client IP against the whitelist
 */
export const allowIP = (allowedCidrs: string[]) => {
  return (req: Request, res: Response, next: NextFunction): void => {
    const clientIp = req.ip ?? req.socket.remoteAddress;

    if (!clientIp) {
      res.status(403).json({ ok: false, message: "IP not detected", code: ErrorCode.IP_NOT_DETECTED });
      return;
    }
    if (!ipRangeCheck(clientIp, allowedCidrs)) {
      res
        .status(403)
        .json({ ok: false, message: "IP not allowed", ip: clientIp, code: ErrorCode.IP_NOT_ALLOWED });
      return;
    }
    next();
  };
};