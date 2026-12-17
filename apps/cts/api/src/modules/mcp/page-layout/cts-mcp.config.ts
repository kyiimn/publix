import { CTS_REMOTE_EDITOR_CATALOG } from "@publix/cts-dto";
import type { McpServerConfig } from "@publix/layout-session";
import { getLayoutSkillSections } from "./layout-skill.content";
import { registerContentQueryTools } from "./tools/content-query.tools";
import { registerPlaceGunTools } from "./tools/place-gun.tools";
import { registerResourceReadTools } from "./tools/resource-read.tools";

/**
 * CTS MCP server composition: product-neutral editor catalog + skill docs +
 * CTS-specific domain tools (resource code lists, content queries, Place Gun).
 *
 * @example
 * ```ts
 * const server = buildMcpServer(agent, ctsMcpServerConfig, audit);
 * ```
 */
export const ctsMcpServerConfig: McpServerConfig = {
  catalog: CTS_REMOTE_EDITOR_CATALOG,
  skillSections: getLayoutSkillSections(),
  extraRegistrars: [registerResourceReadTools, registerContentQueryTools, registerPlaceGunTools],
  serverInfo: { name: "publix-cts", version: "0.1.0" },
};
