import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { LayoutSessionScope } from "@publix/dto";
import {
  layoutSessionHub,
  type LayoutSessionHub,
} from "@/modules/editor/page-layout/layout-session.gateway";
import type { AgentContext } from "../agent-context";
import { getLayoutSkillSections } from "./layout-skill.content";
import { registerPrompts } from "./prompts";
import { registerSessionResources } from "./session-resources";
import type { McpToolContext } from "./tool-utils";
import { registerResourceReadTools } from "./tools/resource-read.tools";
import { registerContentQueryTools } from "./tools/content-query.tools";
import { registerPlaceGunTools } from "./tools/place-gun.tools";
import { registerSessionTools } from "./tools/session.tools";
import { registerReadTools } from "./tools/read.tools";
import { registerFrameWriteTools } from "./tools/frame-write.tools";
import { registerContentWriteTools } from "./tools/content-write.tools";
import { registerStructureWriteTools } from "./tools/structure-write.tools";
import { registerPageWriteTools } from "./tools/page-write.tools";
import { registerFlowTools } from "./tools/flow.tools";

/** Audit record emitted by the MCP layer (D-14 masking applied before logging). */
export type AgentAuditEntry =
  | { kind: "attach"; layoutUid: string; scopeKind: LayoutSessionScope["kind"]; scopeSize: number }
  | {
      kind: "edit";
      layoutUid: string;
      tool: string;
      intent: string;
      baseRevision: number;
      appliedRevision: number;
      appliedOps: number;
      historyId: string | null;
      targetIds: string[];
      textPreview?: string;
      textLength?: number;
      /** Place Gun sources placed by this batch, as `kind:uid` (content is never logged). */
      sourceUids?: string[];
      inverseOps?: string[];
    }
  | { kind: "undo"; layoutUid: string; revision: number; historyId: string | null };

/** Sink for audit records; failures are swallowed by the caller. */
export type AgentAuditFunction = (entry: AgentAuditEntry) => Promise<void>;

/**
 * Builds a stateless MCP server exposing the P0 layout agent surface.
 *
 * Every writing tool flows through {@link LayoutSessionHub}: the client applies
 * the id-addressed ops, pushes one snapshot, and returns `ApplyResult`.
 *
 * @param agent - Authenticated agent identity for this request.
 * @param hub - Layout session registry (defaults to the process singleton).
 * @param audit - Optional audit sink for attach/edit/undo records.
 * @param options - Optional `correlationKey` tagging in-flight tool calls so a
 *   `notifications/cancelled` requestId can cancel them (stateless mode has no
 *   in-request abort signal, §5.7/§6.6).
 * @returns A configured {@link McpServer} that can be connected to a transport.
 *
 * @example
 * ```typescript
 * const server = buildMcpServer(requireAgent(req));
 * const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
 * await server.connect(transport);
 * await transport.handleRequest(req, res, req.body);
 * ```
 */
export const buildMcpServer = (
  agent: AgentContext,
  hub: LayoutSessionHub = layoutSessionHub,
  audit?: AgentAuditFunction,
  options?: { correlationKey?: string },
): McpServer => {
  const ctx: McpToolContext = {
    agent,
    hub,
    ...(audit !== undefined && { audit }),
    ...(options?.correlationKey !== undefined && { correlationKey: options.correlationKey }),
  };
  const server = new McpServer({ name: "publix-layout", version: "0.1.0" });

  const skill = getLayoutSkillSections();
  const resourceBodies: { name: string; uri: string; title: string; text: string }[] = [
    {
      name: "layout-docs-data-model",
      uri: "layout://docs/data-model",
      title: "Layout data model",
      text: skill["data-model"],
    },
    {
      name: "layout-docs-editing-guide",
      uri: "layout://docs/editing-guide",
      title: "Layout editing guide",
      text: skill["editing-guide"],
    },
    {
      name: "layout-docs-design-guide",
      uri: "layout://docs/design-guide",
      title: "Layout design guide",
      text: skill["design-guide"],
    },
    {
      name: "layout-docs-field-reference",
      uri: "layout://docs/field-reference",
      title: "Layout field reference",
      text: skill["field-reference"],
    },
  ];
  for (const body of resourceBodies) {
    server.registerResource(
      body.name,
      body.uri,
      {
        title: body.title,
        description:
          "Compatibility mirror of the installable publix-layout agent skill (skills/publix-layout/)",
        mimeType: "text/markdown",
      },
      async (uri) => ({
        contents: [{ uri: uri.href, mimeType: "text/markdown", text: body.text }],
      }),
    );
  }

  registerResourceReadTools(server, ctx);
  registerContentQueryTools(server, ctx);
  registerPlaceGunTools(server, ctx);
  registerSessionTools(server, ctx);
  registerReadTools(server, ctx);
  registerFrameWriteTools(server, ctx);
  registerContentWriteTools(server, ctx);
  registerStructureWriteTools(server, ctx);
  registerPageWriteTools(server, ctx);
  registerFlowTools(server, ctx);
  registerPrompts(server, ctx);
  registerSessionResources(server, ctx);

  return server;
};
