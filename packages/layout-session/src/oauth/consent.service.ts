import { redirectUriMatches } from "@modelcontextprotocol/sdk/server/auth/handlers/authorize.js";
import { MCP_LIMIT_DISABLED } from "@publix/dto";
import { OAUTH_CODE_TTL_SEC } from "./config";
import type { ConsentPayload } from "./consent.payload";
import type {
  OAuthAuditPort,
  OAuthAuditRequestContext,
  OAuthGrantUpsertArgs,
  OAuthPorts,
  ProbedSession,
  OAuthStore,
} from "./oauth.ports.js";
import { generateGrantUid, generateToken, hashToken } from "./token.util";

/**
 * Consent completion.
 *
 * Owns the writes the confirm endpoint performs — client revalidation, grant
 * upsert, authorization-code issuance, and the audit record — so the route stays
 * an HTTP adapter (parse, CSRF, session, render) rather than a service.
 */

/** Request metadata copied into the audit actor. */
export type ConsentRequestContext = OAuthAuditRequestContext;

/** Input for completing a consent decision. */
export type CompleteConsentInput = {
  payload: ConsentPayload;
  decision: "approve" | "deny";
  session: ProbedSession;
  request: ConsentRequestContext;
};

/** Ports required by consent completion (store subset + quota + audit). */
export type ConsentServicePorts = Pick<OAuthPorts, "quota" | "audit"> & {
  store: Pick<OAuthStore, "client" | "grant" | "code">;
};

/** Bound consent service returned by {@link createConsentService}. */
export type ConsentService = {
  completeConsent: (input: CompleteConsentInput) => Promise<ConsentOutcome>;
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
 * @param store - Persistence port for the OAuth tables.
 * @param payload - Sealed payload reopened by the route.
 * @returns The client row, or `null` when it is unknown or mismatched.
 */
const loadConsentClient = async (
  store: Pick<OAuthStore, "client">,
  payload: ConsentPayload,
): Promise<{ uid: string; clientId: string } | null> => {
  const client = await store.client.findUnique({
    where: { clientId: payload.clientId },
  });
  if (client === null) return null;
  if (!client.redirectUris.some((registered) => redirectUriMatches(payload.redirectUri, registered))) {
    return null;
  }
  return { uid: client.uid, clientId: client.clientId };
};

/**
 * Counts currently usable grants for a company (same predicate as the quota
 * helpers: isUse && !revokedAt && (expiresAt == null || expiresAt > now)).
 *
 * @param companyUid - Company identifier.
 * @param grant - Grant delegate (store or quota transaction).
 * @returns Number of valid grants.
 */
const countValidGrants = (
  companyUid: string,
  grant: Pick<OAuthStore["grant"], "count">,
): Promise<number> =>
  grant.count({
    where: {
      companyUid,
      isUse: true,
      revokedAt: null,
      OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
    },
  });

/**
 * Applies a human consent decision.
 *
 * @param input - Reopened payload, decision, live session, and request metadata.
 * @param ports - Store, quota, session-probe, and audit ports.
 * @returns Redirect URL on success/denial, or a rendered-error outcome. On the
 *   approve path, a `forbidden` outcome is returned when the company has MCP
 *   disabled (`mcpLimit === -1`, including re-consent), when an administrator
 *   revoked the grant (admin-revoked), or when creating — or reviving an
 *   expired/revoked — grant would exceed the company's MCP connection limit
 *   (`mcpLimit > 0`).
 * @throws 없음 — 저장소/감사 포트 오류는 호출자에게 전파된다.
 *
 * @example
 * ```typescript
 * const outcome = await completeConsent({ payload, decision, session, request }, ports);
 * if (outcome.kind === "redirect") res.redirect(302, outcome.url);
 * ```
 */
const completeConsentWithPorts = async (
  input: CompleteConsentInput,
  ports: ConsentServicePorts,
): Promise<ConsentOutcome> => {
  const { payload, decision, session, request } = input;
  const store = ports.store;

  const client = await loadConsentClient(store, payload);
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

  type GrantState = { isUse: boolean; revokedAt: Date | null; expiresAt: Date | null } | null;
  type GrantOutcome =
    | { kind: "ok"; uid: string }
    | { kind: "limit" }
    | { kind: "admin-revoked" };

  const now = new Date();
  const grantWhere = { clientUid_userUid: { clientUid: client.uid, userUid: session.userUid } };

  const existing = await store.grant.findUnique({
    where: grantWhere,
  });
  if (existing !== null && existing.revokedAt !== null && existing.revokedReason === "admin") {
    return {
      kind: "forbidden",
      message: "관리자가 이 연결을 차단했습니다. 관리자에게 문의해 주세요.",
    };
  }

  const mcpLimit = await ports.quota.getMcpLimit(session.companyUid);
  if (mcpLimit === MCP_LIMIT_DISABLED) {
    return {
      kind: "forbidden",
      message: "이 업체는 AI 서비스 연결이 허용되지 않았습니다. 관리자에게 문의해 주세요.",
    };
  }

  const isActiveGrant = (row: GrantState): boolean =>
    row !== null && row.isUse && row.revokedAt === null && (row.expiresAt === null || row.expiresAt > now);

  const grantUpsertArgs: OAuthGrantUpsertArgs = {
    where: grantWhere,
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
      // D-4: 재승인은 새 승인과 동일하게 취급한다 — 만료 grant도 재승인 시 만료를 해제한다.
      expiresAt: null,
    },
    select: { uid: true },
  };

  // N>0: 락 안에서 "현재 유효 여부"를 재판정한다. 유효 grant 재승인은 count 불변,
  // 비활성/해지/만료 grant 복구는 신규 생성과 동일하게 count 검사를 받는다 (D-1/D-3/D-4).
  const grantOutcome: GrantOutcome = mcpLimit > 0
    ? await ports.quota.withQuotaLock(session.companyUid, async (tx): Promise<GrantOutcome> => {
        const current = await tx.grant.findUnique({
          where: grantWhere,
        });
        if (current !== null && current.revokedAt !== null && current.revokedReason === "admin") {
          return { kind: "admin-revoked" };
        }
        if (isActiveGrant(current)) {
          const updated = await tx.grant.upsert(grantUpsertArgs);
          return { kind: "ok", uid: updated.uid };
        }
        const validCount = await countValidGrants(session.companyUid, tx.grant);
        if (validCount >= mcpLimit) return { kind: "limit" };
        const created = await tx.grant.upsert(grantUpsertArgs);
        return { kind: "ok", uid: created.uid };
      })
    : { kind: "ok", uid: (await store.grant.upsert(grantUpsertArgs)).uid };

  if (grantOutcome.kind === "admin-revoked") {
    return {
      kind: "forbidden",
      message: "관리자가 이 연결을 차단했습니다. 관리자에게 문의해 주세요.",
    };
  }
  if (grantOutcome.kind === "limit") {
    return {
      kind: "forbidden",
      message: "MCP 연결 수 한도를 초과했습니다. 기존 연결을 해제한 뒤 다시 시도해 주세요.",
    };
  }
  const grantUid = grantOutcome.uid;

  const code = generateToken();
  await store.code.create({
    data: {
      codeHash: hashToken(code),
      clientUid: client.uid,
      grantUid,
      redirectUri: payload.redirectUri,
      scopes: payload.scopes,
      codeChallenge: payload.codeChallenge,
      codeChallengeMethod: payload.codeChallengeMethod,
      resource: payload.resource,
      expiresAt: new Date(now.getTime() + OAUTH_CODE_TTL_SEC * 1000),
    },
  });

  await ports.audit?.recordConsent({
    session,
    grantUid,
    clientId: client.clientId,
    scopes: payload.scopes,
    request: {
      method: request.method,
      route: request.route,
      ...(request.requestId !== undefined ? { requestId: request.requestId } : {}),
      ...(request.ipAddress !== undefined ? { ipAddress: request.ipAddress } : {}),
    },
  });

  return {
    kind: "redirect",
    url: buildRedirect(payload.redirectUri, { code, state: payload.state }),
  };
};

/**
 * Creates a consent service bound to the host ports.
 *
 * @param ports - Store subset, quota, and audit ports.
 * @returns A service exposing `completeConsent(input)`.
 * @throws 없음
 *
 * @example
 * ```ts
 * const { completeConsent } = createConsentService(ports);
 * const outcome = await completeConsent({ payload, decision, session, request });
 * ```
 */
export const createConsentService = (ports: ConsentServicePorts): ConsentService => ({
  completeConsent: (input: CompleteConsentInput): Promise<ConsentOutcome> =>
    completeConsentWithPorts(input, ports),
});

/**
 * Completes a consent decision with explicit ports.
 *
 * @param input - Reopened payload, decision, live session, and request metadata.
 * @param ports - Store subset, quota, and audit ports.
 * @returns Redirect URL on success/denial, or a rendered-error outcome.
 * @throws 없음 — 저장소/감사 포트 오류는 호출자에게 전파된다.
 */
export const completeConsent = completeConsentWithPorts;
