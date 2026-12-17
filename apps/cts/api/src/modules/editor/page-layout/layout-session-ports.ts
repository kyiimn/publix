import { prisma, LogAction, LogModule } from "@publix/cts-db";
import type { LayoutSessionGatewayPorts } from "@publix/layout-session";
import { getCompanyLimits } from "@/lib/scope-assertions";
import { logService } from "@/modules/log/log.service";
import { AuthService } from "@/modules/auth/auth.service";

const authService = new AuthService();

/**
 * CTS adapters for the shared layout-session WS gateway: cookie JWT auth,
 * `PageLayout` company ownership, `CompanyRole` MCP limit, and agent detach
 * audit logging.
 *
 * @example
 * ```ts
 * attachLayoutSessionGateway(server, ctsLayoutSessionPorts);
 * ```
 */
export const ctsLayoutSessionPorts: LayoutSessionGatewayPorts = {
  verifyAccessToken: async (token) => {
    try {
      const user = await authService.verifyAccessToken(token);
      return { uid: user.uid, name: user.name, companyUid: user.companyUid };
    } catch {
      return null;
    }
  },
  isLayoutOwnedByCompany: async (layoutUid, companyUid) => {
    const layout = await prisma.pageLayout.findUnique({
      where: { uid: layoutUid },
      select: {
        plan: {
          select: { publish: { select: { media: { select: { companyUid: true } } } } },
        },
      },
    });
    return layout?.plan.publish.media.companyUid === companyUid;
  },
  getMcpLimit: async (companyUid) => (await getCompanyLimits(companyUid)).mcpLimit,
  auditAgentDetached: async (input) => {
    await logService.log(
      { companyUid: input.companyUid, userUid: input.userUid },
      {
        action: LogAction.AI_SESSION_DETACH,
        module: LogModule.AGENT,
        entityType: "PageLayout",
        entityUid: input.layoutUid,
        metadata: {
          agentKey: input.agentKey,
          reason: input.reason,
        },
      },
    );
  },
};
