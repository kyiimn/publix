import type { NextFunction, Request, RequestHandler, Response } from "express";
import { bigintJson, ErrorCode, HttpError } from "@publix/core";

const JSON_CONTENT_TYPE = "application/json";
const JSON_SUFFIX_CONTENT_TYPE = "+json";
const MAX_JSON_BODY_BYTES = 25 * 1024 * 1024;

const parseJsonBody = (raw: string): unknown => {
  if (raw.trim() === "") return {};
  return bigintJson.parse<Record<string, unknown>>(raw);
};

const isJsonRequest = (req: Request): boolean => {
  const contentType = (req.headers["content-type"] ?? "").split(";", 1)[0]?.trim().toLowerCase() ?? "";
  return contentType === JSON_CONTENT_TYPE || contentType.endsWith(JSON_SUFFIX_CONTENT_TYPE);
};

/**
 * Express middleware that replaces `express.json()` for DTP APIs carrying
 * BigInt columns. Inbound tagged objects are revived; outbound bodies are
 * serialized through `bigintJson`.
 */
export const bigintJsonMiddleware = (): RequestHandler => {
  return (req: Request, res: Response, next: NextFunction): void => {
    const originalJson = res.json.bind(res) as (body: unknown) => Response;
    res.json = (body: unknown): Response => {
      if (body === undefined) {
        return originalJson(body);
      }
      const serialized = bigintJson.stringify(body);
      if (!res.getHeader("Content-Type")) {
        res.setHeader("Content-Type", "application/json; charset=utf-8");
      }
      return res.send(serialized);
    };

    if (!isJsonRequest(req) || req.body !== undefined) {
      next();
      return;
    }

    const declaredLength = Number(req.headers["content-length"]);
    if (Number.isFinite(declaredLength) && declaredLength > MAX_JSON_BODY_BYTES) {
      req.resume();
      next(new HttpError(413, "JSON body is too large", ErrorCode.VALIDATION_ERROR));
      return;
    }

    const chunks: Buffer[] = [];
    let receivedBytes = 0;
    let finished = false;
    const finish = (callback: () => void): void => {
      if (finished) return;
      finished = true;
      callback();
    };

    req.on("data", (chunk: Buffer | string) => {
      if (finished) return;
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      receivedBytes += buffer.length;
      if (receivedBytes > MAX_JSON_BODY_BYTES) {
        chunks.length = 0;
        finish(() => {
          req.resume();
          next(new HttpError(413, "JSON body is too large", ErrorCode.VALIDATION_ERROR));
        });
        return;
      }
      chunks.push(buffer);
    });
    req.on("end", () => {
      finish(() => {
        try {
          req.body = parseJsonBody(Buffer.concat(chunks).toString("utf-8"));
          next();
        } catch (error) {
          next(
            error instanceof Error
              ? new HttpError(400, `Invalid JSON body: ${error.message}`, ErrorCode.VALIDATION_ERROR)
              : error,
          );
        }
      });
    });
    req.on("error", (error) => {
      finish(() => next(error));
    });
  };
};
