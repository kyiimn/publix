import { timingSafeEqual } from "node:crypto";
import { Router, type Request, type RequestHandler, type Response } from "express";
import { mcpAuthRouter } from "@modelcontextprotocol/sdk/server/auth/router.js";
import { createLogger } from "@publix/core";
import {
  CONSENT_CSRF_COOKIE,
  MCP_RESOURCE_URL,
  OAUTH_ISSUER,
  OAUTH_SCOPES,
  requireConsentSecret,
} from "./config";
import { renderNeedLoginPage, renderOAuthErrorPage } from "./consent.page";
import { openPayload } from "./consent.payload";
import { createConsentService, type ConsentService } from "./consent.service";
import type { OAuthPorts } from "./oauth.ports.js";
import { createOAuthProvider } from "./provider";

const logger = createLogger("OAuthRoutes");

/** Consent form cookie path; must match the attribute used when setting it. */
const CSRF_COOKIE_PATH = "/authorize/confirm";

/**
 * Reads one submitted form field as a non-empty string.
 *
 * @param req - Express request with a urlencoded body.
 * @param name - Field name.
 * @returns The value, or `undefined` when absent or not a string.
 */
const readFormField = (req: Request, name: string): string | undefined => {
  const body = req.body as Record<string, unknown> | undefined;
  const value = body?.[name];
  return typeof value === "string" && value !== "" ? value : undefined;
};

/**
 * Compares two secrets without leaking their length or content through timing.
 *
 * @param left - First value.
 * @param right - Second value.
 * @returns `true` when both are identical.
 */
const safeEqual = (left: string, right: string): boolean => {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
};

/**
 * Checks that a consent submission originates from this server.
 *
 * @param req - Express request.
 * @returns `true` when `Origin` (or `Referer`) matches the issuer host.
 */
const isSameOrigin = (req: Request): boolean => {
  const source = req.get("origin") ?? req.get("referer");
  if (source === undefined) return false;
  try {
    return new URL(source).host === new URL(OAUTH_ISSUER).host;
  } catch {
    return false;
  }
};

/**
 * Handles a consent decision.
 *
 * Order is deliberate: origin, CSRF, signature, live session, then the service
 * call. Any failure renders a page instead of redirecting, because the target is
 * untrusted until the checks pass.
 *
 * @param req - Express request carrying the consent form.
 * @param res - Express response.
 * @param ports - Store, quota, session-probe, and audit ports.
 * @returns Promise resolved when the response has been sent.
 */
const handleConsentDecision = async (
  req: Request,
  res: Response,
  ports: OAuthPorts,
  consentService: ConsentService,
): Promise<void> => {
  if (!isSameOrigin(req)) {
    res.status(403).type("text").send("Cross-origin consent submission rejected");
    return;
  }

  const csrfCookie = req.cookies?.[CONSENT_CSRF_COOKIE] as string | undefined;
  const csrfField = readFormField(req, "csrf");
  if (typeof csrfCookie !== "string" || csrfField === undefined || !safeEqual(csrfCookie, csrfField)) {
    res.status(403).type("text").send("Invalid consent token");
    return;
  }
  res.clearCookie(CONSENT_CSRF_COOKIE, { path: CSRF_COOKIE_PATH });

  const sealed = readFormField(req, "sealed");
  const decision = readFormField(req, "decision");
  if (sealed === undefined || (decision !== "approve" && decision !== "deny")) {
    res.status(400).type("text").send("Malformed consent submission");
    return;
  }

  let secret: string;
  try {
    secret = requireConsentSecret();
  } catch (error) {
    logger.error("OAuth consent secret is not configured", { error });
    renderOAuthErrorPage(res, 500, "서버 설정 오류로 연결을 완료할 수 없습니다.");
    return;
  }

  const session = await ports.sessionProbe(req);
  if (session === null) {
    renderNeedLoginPage(res);
    return;
  }

  const payload = openPayload(sealed, session.userUid, secret);
  if (payload === null) {
    res.status(400).type("text").send("만료되었거나 변조된 승인 요청입니다. 다시 시도해 주세요.");
    return;
  }

  const outcome = await consentService.completeConsent({
    payload,
    decision,
    session,
    request: {
      method: req.method,
      route: req.originalUrl,
      ...(req.requestId !== undefined ? { requestId: req.requestId } : {}),
      ...(req.ip !== undefined ? { ipAddress: req.ip } : {}),
    },
  });

  if (outcome.kind === "redirect") {
    res.redirect(302, outcome.url);
    return;
  }
  if (outcome.kind === "forbidden") {
    renderOAuthErrorPage(res, 403, outcome.message);
    return;
  }
  res.status(400).type("text").send(outcome.message);
};

/**
 * Builds the router for the consent form submission, mounted ahead of the SDK router.
 *
 * @param ports - Store, quota, session-probe, and audit ports.
 * @returns Express router for the consent form submission.
 * @throws 없음
 *
 * @example
 * ```typescript
 * app.use("/authorize/confirm", oauthPreAuthRateLimit, createOAuthConfirmRouter(ports));
 * ```
 */
export const createOAuthConfirmRouter = (ports: OAuthPorts): Router => {
  const router = Router();
  const consentService = createConsentService(ports);

  router.post("/", (req: Request, res: Response): void => {
    void handleConsentDecision(req, res, ports, consentService).catch((error: unknown) => {
      logger.error("Consent decision failed", { error });
      if (!res.headersSent) {
        renderOAuthErrorPage(res, 500, "연결 처리 중 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.");
      }
    });
  });

  return router;
};

/**
 * Builds the SDK authorization-server router bound to host ports.
 *
 * Mounted at the application root (the SDK computes absolute endpoint paths), so
 * it serves `/authorize`, `/token`, `/register`, `/revoke`, and both well-known
 * metadata documents.
 *
 * @param ports - Store, quota, session-probe, and audit ports.
 * @returns Express router implementing the OAuth 2.1 AS surface.
 * @throws 없음
 *
 * @example
 * ```typescript
 * app.use(createAuthorizationServerRouter(ports));
 * ```
 */
export const createAuthorizationServerRouter = (ports: OAuthPorts): RequestHandler =>
  mcpAuthRouter({
    provider: createOAuthProvider(ports),
    issuerUrl: new URL(OAUTH_ISSUER),
    resourceServerUrl: new URL(MCP_RESOURCE_URL),
    scopesSupported: [...OAUTH_SCOPES],
    resourceName: "Publix Layout MCP",
  });
