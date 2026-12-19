import { LogAction, LogModule } from "@publix/dtp-db";
import { createOAuthCore, type OAuthPorts } from "@publix/layout-session";
import { logService } from "@/modules/log/log.service";
import { dtpOAuthQuota, dtpOAuthStore } from "./dtp-oauth-store";
import { probeSession } from "./session-probe";

const dtpOAuthPorts: OAuthPorts = {
  store: dtpOAuthStore,
  quota: dtpOAuthQuota,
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
          action: LogAction.UPDATE,
          module: LogModule.OAUTH,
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

export const dtpOAuthCore = createOAuthCore(dtpOAuthPorts);
