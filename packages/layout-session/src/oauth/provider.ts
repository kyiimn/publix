import type { Response } from "express";
import * as sdkErrors from "@modelcontextprotocol/sdk/server/auth/errors.js";
import type {
  AuthorizationParams,
  OAuthServerProvider,
} from "@modelcontextprotocol/sdk/server/auth/provider.js";
import type {
  OAuthClientInformationFull,
  OAuthTokenRevocationRequest,
  OAuthTokens,
} from "@modelcontextprotocol/sdk/shared/auth.js";
import type { AgentScope } from "@publix/dto";
import { createLogger } from "@publix/core";
import {
  CONSENT_CSRF_COOKIE,
  MCP_RESOURCE_URL,
  OAUTH_CONSENT_TTL_MS,
  OAUTH_DEFAULT_SCOPES,
  OAUTH_SCOPES,
  requireConsentSecret,
} from "./config";
import { renderConsentPage, renderNeedLoginPage, renderOAuthErrorPage } from "./consent.page";
import { sealPayload, type ConsentPayload } from "./consent.payload";
import { createClientStore } from "./client.store";
import { OAuthProtocolError } from "./errors";
import type { OAuthPorts } from "./oauth.ports.js";
import * as tokenService from "./token.service";
import { generateToken } from "./token.util";
import { createBearerVerifier } from "./verifier";

const logger = createLogger("OAuthProvider");

/**
 * Maps protocol errors onto the SDK's error classes.
 *
 * The SDK token handler only renders an RFC 6749 body for its own `OAuthError`
 * subclasses; anything else becomes a 500. Every service failure therefore has
 * to cross this boundary translated.
 *
 * @param error - Error raised by the OAuth service layer.
 * @returns The SDK error to throw, or the original error when unrelated.
 *
 * @example
 * ```typescript
 * try { await exchangeCode(store, ...) } catch (error) { throw toSdkError(error); }
 * ```
 */
const toSdkError = (error: unknown): unknown => {
  if (!(error instanceof OAuthProtocolError)) return error;
  switch (error.code) {
    case "invalid_request":
      return new sdkErrors.InvalidRequestError(error.message);
    case "invalid_client":
      return new sdkErrors.InvalidClientError(error.message);
    case "invalid_grant":
      return new sdkErrors.InvalidGrantError(error.message);
    case "invalid_scope":
      return new sdkErrors.InvalidScopeError(error.message);
    case "unsupported_grant_type":
      return new sdkErrors.UnsupportedGrantTypeError(error.message);
    case "invalid_target":
      return new sdkErrors.InvalidTargetError(error.message);
    case "access_denied":
      return new sdkErrors.AccessDeniedError(error.message);
    case "server_error":
      return new sdkErrors.ServerError(error.message);
  }
};

/**
 * Redirects back to the client with an OAuth error response.
 *
 * Only called with a redirect URI the SDK has already validated against the
 * registered client.
 *
 * @param res - Express response.
 * @param redirectUri - Registered redirect URI.
 * @param error - Protocol error code.
 * @param state - Opaque client state to echo.
 * @param description - Optional human-readable detail.
 * @returns Nothing; the redirect is sent.
 */
const redirectWithError = (
  res: Response,
  redirectUri: string,
  error: string,
  state: string | undefined,
  description?: string,
): void => {
  const url = new URL(redirectUri);
  url.searchParams.set("error", error);
  if (description !== undefined) url.searchParams.set("error_description", description);
  if (state !== undefined) url.searchParams.set("state", state);
  res.redirect(302, url.toString());
};

/**
 * Converts issued tokens to the SDK wire shape.
 *
 * @param issued - Service-layer tokens.
 * @returns OAuth token response body.
 */
const toOAuthTokens = (issued: tokenService.IssuedTokens): OAuthTokens => ({
  access_token: issued.accessToken,
  token_type: "Bearer",
  expires_in: issued.expiresIn,
  refresh_token: issued.refreshToken,
  scope: issued.scopes.join(" "),
});

/**
 * Reports whether every requested scope is one this server issues.
 *
 * @param requested - Scopes from the authorization request.
 * @returns `true` when all are supported.
 */
const areSupportedScopes = (requested: readonly string[]): boolean =>
  requested.length > 0 &&
  requested.every((scope) => (OAUTH_SCOPES as readonly string[]).includes(scope));

/**
 * Builds the OAuth 2.1 authorization-server provider bound to host ports.
 *
 * The consent screen authenticates with the host's existing session cookie only
 * (invariant I-2): this module never creates, rotates, or clears that session.
 *
 * @param ports - Store, quota, session-probe, and audit ports.
 * @returns SDK provider implementation.
 * @throws 없음
 *
 * @example
 * ```typescript
 * app.use(mcpAuthRouter({ provider: createOAuthProvider(ports), issuerUrl: new URL(OAUTH_ISSUER) }));
 * ```
 */
export const createOAuthProvider = (ports: OAuthPorts): OAuthServerProvider => {
  const clientsStore = createClientStore(ports.store);
  const verifier = createBearerVerifier(ports.store);

  return {
    get clientsStore() {
      return clientsStore;
    },

    authorize: async (
      client: OAuthClientInformationFull,
      params: AuthorizationParams,
      res: Response,
    ): Promise<void> => {
      const session = await ports.sessionProbe(res.req);
      if (session === null) {
        renderNeedLoginPage(res);
        return;
      }

      // The SDK normalizes an omitted `scope` parameter to `[]`, so the default
      // must also apply to an empty array — otherwise consent grants no scopes.
      const requestedScopes =
        params.scopes !== undefined && params.scopes.length > 0
          ? params.scopes
          : [...OAUTH_DEFAULT_SCOPES];
      if (!areSupportedScopes(requestedScopes)) {
        redirectWithError(
          res,
          params.redirectUri,
          "invalid_scope",
          params.state,
          "Requested scope is not supported",
        );
        return;
      }

      const resource = params.resource?.href ?? MCP_RESOURCE_URL;
      if (resource.replace(/\/+$/, "") !== MCP_RESOURCE_URL) {
        redirectWithError(
          res,
          params.redirectUri,
          "invalid_target",
          params.state,
          "Unsupported resource",
        );
        return;
      }

      let sealed: string;
      try {
        const payload: ConsentPayload = {
          clientId: client.client_id,
          redirectUri: params.redirectUri,
          scopes: requestedScopes as AgentScope[],
          ...(params.state !== undefined ? { state: params.state } : {}),
          codeChallenge: params.codeChallenge,
          codeChallengeMethod: "S256",
          resource: MCP_RESOURCE_URL,
          userUid: session.userUid,
          exp: Date.now() + OAUTH_CONSENT_TTL_MS,
        };
        sealed = sealPayload(payload, requireConsentSecret());
      } catch (error) {
        logger.error("OAuth consent page cannot be rendered", { error });
        renderOAuthErrorPage(res, 500, "서버 설정 오류로 연결을 완료할 수 없습니다.");
        return;
      }

      const csrf = generateToken();
      const secure = process.env.NODE_ENV === "production";
      res.cookie(CONSENT_CSRF_COOKIE, csrf, {
        httpOnly: true,
        sameSite: "lax",
        path: "/authorize/confirm",
        maxAge: OAUTH_CONSENT_TTL_MS,
        secure,
      });

      renderConsentPage(res, {
        clientName: client.client_name ?? client.client_id,
        redirectHost: new URL(params.redirectUri).host,
        scopes: requestedScopes as AgentScope[],
        sealed,
        csrf,
      });
    },

    challengeForAuthorizationCode: async (
      _client: OAuthClientInformationFull,
      authorizationCode: string,
    ): Promise<string> => {
      const row = await tokenService.findAuthorizationCode(ports.store, authorizationCode);
      if (row === null) throw new sdkErrors.InvalidGrantError("Unknown authorization code");
      return row.codeChallenge;
    },

    exchangeAuthorizationCode: async (
      client: OAuthClientInformationFull,
      authorizationCode: string,
      _codeVerifier?: string,
      redirectUri?: string,
      resource?: URL,
    ): Promise<OAuthTokens> => {
      try {
        const issued = await tokenService.exchangeCode(ports.store, {
          clientId: client.client_id,
          code: authorizationCode,
          ...(redirectUri !== undefined ? { redirectUri } : {}),
          ...(resource !== undefined ? { resource: resource.href } : {}),
        });
        return toOAuthTokens(issued);
      } catch (error) {
        throw toSdkError(error);
      }
    },

    exchangeRefreshToken: async (
      client: OAuthClientInformationFull,
      refreshToken: string,
      scopes?: string[],
      resource?: URL,
    ): Promise<OAuthTokens> => {
      try {
        const issued = await tokenService.exchangeRefresh(ports.store, {
          clientId: client.client_id,
          refreshToken,
          ...(scopes !== undefined ? { scopes } : {}),
          ...(resource !== undefined ? { resource: resource.href } : {}),
        });
        return toOAuthTokens(issued);
      } catch (error) {
        throw toSdkError(error);
      }
    },

    verifyAccessToken: (token: string) => verifier.verifyAccessToken(token),

    revokeToken: async (
      _client: OAuthClientInformationFull,
      request: OAuthTokenRevocationRequest,
    ): Promise<void> => {
      await tokenService.revokeToken(ports.store, request.token);
    },
  };
};
