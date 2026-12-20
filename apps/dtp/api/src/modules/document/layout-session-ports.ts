import { prisma, LogAction, LogModule } from "@publix/dtp-db";
import { createLogger, HttpError } from "@publix/core";
import type { LayoutSessionGatewayPorts } from "@publix/layout-session";
import { getCompanyLimits } from "@/lib/scope-assertions";
import { logService } from "@/modules/log/log.service";
import { authService } from "@/modules/auth/auth.service";

const logger = createLogger("LayoutSessionPorts");

export const dtpLayoutSessionPorts: LayoutSessionGatewayPorts = {
  verifyAccessToken: async (token) => {
    try {
      const user = await authService.verifyAccessToken(token);
      return { uid: user.uid, name: user.name, companyUid: user.companyUid };
    } catch (error) {
      if (!(error instanceof HttpError)) {
        logger.error("Unexpected error during WS access token verification", { error });
      }
      return null;
    }
  },
  // Note: LayoutSessionGatewayPorts only supplies (layoutUid, companyUid), so this
  // boundary enforces company isolation only (not per-title/edition RBAC).
  isLayoutOwnedByCompany: async (layoutUid, companyUid) => {
    const document = await prisma.document.findUnique({
      where: { uid: layoutUid },
      select: { companyUid: true },
    });
    return document?.companyUid === companyUid;
  },
  getMcpLimit: async (companyUid) => (await getCompanyLimits(companyUid)).mcpLimit,
  auditAgentDetached: async (input) => {
    await logService.log(
      { companyUid: input.companyUid, userUid: input.userUid },
      {
        action: LogAction.AGENT_DETACHED,
        module: LogModule.DOCUMENT,
        entityType: "Document",
        entityUid: input.layoutUid,
        metadata: {
          agentKey: input.agentKey,
          reason: input.reason,
        },
      },
    );
  },
};
