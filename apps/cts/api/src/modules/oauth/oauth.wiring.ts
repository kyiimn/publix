import { LogAction, LogModule } from "@publix/cts-db";
import { createOAuthCore, type OAuthPorts } from "@publix/layout-session";
import { logService } from "@/modules/log/log.service";
import { ctsOAuthQuota, ctsOAuthStore } from "./cts-oauth-store";
import { probeSession } from "./session-probe";

/**
 * CTS OAuth 2.1 ports — store/quota adapters plus the existing cookie session
 * probe and audit log.
 */
const ctsOAuthPorts: OAuthPorts = {
  store: ctsOAuthStore,
  quota: ctsOAuthQuota,
  sessionProbe: probeSession,
  audit: {
    recordConsent: async ({ session, grantUid, clientId, scopes, request }) => {
      await logService.log(
        {
          companyUid: session.companyUid,
          userUid: session.userUid,
          userName: session.userName,
          method: request.method,
          route: request.route,
          clientSource: "mcp",
          ...(request.requestId !== undefined ? { requestId: request.requestId } : {}),
          ...(request.ipAddress !== undefined ? { ipAddress: request.ipAddress } : {}),
        },
        {
          action: LogAction.AI_OAUTH_CONSENT,
          module: LogModule.AGENT,
          entityType: "AgentGrant",
          entityUid: grantUid,
          after: { scopes },
          metadata: {
            agentGrantUid: grantUid,
            oauthClientId: clientId,
            scopes,
            via: "consent",
          },
        },
      );
    },
  },
};

/**
 * CTS-bound OAuth 2.1 core (bearer auth, consent router, authorization-server
 * router, rate limiters, sweep).
 *
 * @example
 * ```ts
 * app.use("/authorize/confirm", ctsOAuthCore.oauthPreAuthRateLimit, ctsOAuthCore.confirmRouter);
 * app.use(ctsOAuthCore.createAuthorizationServerRouter());
 * ```
 */
export const ctsOAuthCore = createOAuthCore(ctsOAuthPorts);
