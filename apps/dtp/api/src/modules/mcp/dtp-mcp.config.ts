import { DTP_REMOTE_EDITOR_CATALOG } from "@publix/dtp-dto";
import type { McpServerConfig } from "@publix/layout-session";
import { getLayoutSkillSections } from "./layout-skill.content";

export const dtpMcpServerConfig: McpServerConfig = {
  catalog: DTP_REMOTE_EDITOR_CATALOG,
  skillSections: getLayoutSkillSections(),
  serverInfo: { name: "publix-dtp", version: "0.1.0" },
};
