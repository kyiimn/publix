import { redirectUriMatches } from "@modelcontextprotocol/sdk/server/auth/handlers/authorize.js";
import { LogAction, LogModule } from "@publix/db";
import { logService } from "@/modules/log/log.service";
import type { ActorContext } from "@/modules/log/log-context";
import { OAUTH_CODE_TTL_SEC } from "./config";
import type { ConsentPayload } from "./consent.payload";
import { oauthDb } from "./db";
import type { ProbedSession } from "./session-probe";
import { generateGrantUid, generateToken, hashToken } from "./token.util";

/**
 * Consent completion.
 *
 * Owns the writes the confirm endpoint performs — client revalidation, grant
 * upsert, authorization-code issuance, and the audit record — so the route stays
 * an HTTP adapter (parse, CSRF, session, render) rather than a service.
 */

/** Request metadata copied into the audit actor. */
export type ConsentRequestContext = {
  method: string;
  route: string;
  requestId?: string;
  ipAddress?: string;
};

/** Result the route renders or redirects. */
export type ConsentOutcome =
  | { kind: "redirect"; url: string }
  | { kind: "forbidden"; message: string }
  | { kind: "invalid"; message: string };

/**
 * Builds the redirect URL for a successful or denied authorization.
 *
 * @param redirectUri - Client redirect URI, already validated for this client.
 * @param params - Query parameters to append.
 * @returns Absolute redirect URL.
 */
const buildRedirect = (
  redirectUri: string,
  params: Record<string, string | undefined>,
): string => {
  const url = new URL(redirectUri);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) url.searchParams.set(key, value);
  }
  return url.toString();
};

/**
 * Revalidates the consent payload against the registered client.
 *
 * The SDK validated the redirect URI during `GET /authorize`, but the signed
 * payload crosses an untrusted form submission, so it is checked again here with
 * the same RFC 8252 relaxation (loopback ports may vary).
 *
 * @param payload - Sealed payload reopened by the route.
 * @returns The client row, or `null` when it is unknown, disabled, or mismatched.
 */
const loadConsentClient = async (
  payload: ConsentPayload,
): Promise<{ uid: string; clientId: string } | null> => {
  const client = await oauthDb.client.findUnique({
    where: { clientId: payload.clientId },
    select: { uid: true, clientId: true, isUse: true, redirectUris: true },
  });
  if (client === null || !client.isUse) return null;
  if (!client.redirectUris.some((registered) => redirectUriMatches(payload.redirectUri, registered))) {
    return null;
  }
  return { uid: client.uid, clientId: client.clientId };
};

/**
 * Applies a human consent decision.
 *
 * @param input - Reopened payload, decision, live session, and request metadata.
 * @returns Redirect URL on success/denial, or a rendered-error outcome.
 *
 * @example
 * ```typescript
 * const outcome = await completeConsent({ payload, decision, session, request });
 * if (outcome.kind === "redirect") res.redirect(302, outcome.url);
 * ```
 */
export const completeConsent = async (input: {
  payload: ConsentPayload;
  decision: "approve" | "deny";
  session: ProbedSession;
  request: ConsentRequestContext;
}): Promise<ConsentOutcome> => {
  const { payload, decision, session, request } = input;

  const client = await loadConsentClient(payload);
  if (client === null) {
    return { kind: "invalid", message: "등록되지 않은 연결 요청입니다." };
  }

  if (decision === "deny") {
    return {
      kind: "redirect",
      url: buildRedirect(payload.redirectUri, {
        error: "access_denied",
        state: payload.state,
      }),
    };
  }

  const existing = await oauthDb.grant.findUnique({
    where: { clientUid_userUid: { clientUid: client.uid, userUid: session.userUid } },
    select: { revokedAt: true, revokedReason: true },
  });
  if (existing !== null && existing.revokedAt !== null && existing.revokedReason === "admin") {
    return {
      kind: "forbidden",
      message: "관리자가 이 연결을 차단했습니다. 관리자에게 문의해 주세요.",
    };
  }

  const now = new Date();
  const grant = await oauthDb.grant.upsert({
    where: { clientUid_userUid: { clientUid: client.uid, userUid: session.userUid } },
    create: {
      uid: generateGrantUid(),
      clientUid: client.uid,
      companyUid: session.companyUid,
      userUid: session.userUid,
      scopes: payload.scopes,
      consentedAt: now,
      isUse: true,
    },
    update: {
      companyUid: session.companyUid,
      scopes: payload.scopes,
      consentedAt: now,
      isUse: true,
      revokedAt: null,
      revokedReason: null,
    },
    select: { uid: true },
  });

  const code = generateToken();
  await oauthDb.code.create({
    data: {
      codeHash: hashToken(code),
      clientUid: client.uid,
      grantUid: grant.uid,
      redirectUri: payload.redirectUri,
      scopes: payload.scopes,
      codeChallenge: payload.codeChallenge,
      codeChallengeMethod: payload.codeChallengeMethod,
      resource: payload.resource,
      expiresAt: new Date(now.getTime() + OAUTH_CODE_TTL_SEC * 1000),
    },
  });

  const actor: ActorContext = {
    companyUid: session.companyUid,
    userUid: session.userUid,
    userName: session.userName,
    method: request.method,
    route: request.route,
    clientSource: "mcp",
    ...(request.requestId !== undefined ? { requestId: request.requestId } : {}),
    ...(request.ipAddress !== undefined ? { ipAddress: request.ipAddress } : {}),
  };
  await logService.log(actor, {
    action: LogAction.AI_OAUTH_CONSENT,
    module: LogModule.AGENT,
    entityType: "AgentGrant",
    entityUid: grant.uid,
    after: { scopes: payload.scopes },
    metadata: {
      agentGrantUid: grant.uid,
      oauthClientId: client.clientId,
      scopes: payload.scopes,
      via: "consent",
    },
  });

  return {
    kind: "redirect",
    url: buildRedirect(payload.redirectUri, { code, state: payload.state }),
  };
};
