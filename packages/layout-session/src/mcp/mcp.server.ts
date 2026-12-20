import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { LayoutSessionScope, RemoteEditorCatalogEntry } from "@publix/dto";
import {
  layoutSessionHub,
  type LayoutSessionHub,
} from "../session/layout-session.gateway.js";
import type { AgentContext } from "./agent-context.js";
import { registerPrompts } from "./prompts.js";
import { registerSessionResources } from "./session-resources.js";
import type { McpToolContext } from "./tool-utils.js";
import { registerEditorCatalogTools } from "./catalog-adapter.js";
import { registerSessionTools } from "./tools/session.tools.js";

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
  | { kind: "undo"; layoutUid: string; revision: number; historyId: string | null }
  | {
      kind: "book-edit";
      layoutUid: string;
      bookUid: string;
      tool: string;
      intent: string;
      baseRevision: number;
      bookVersion: number;
      /** Book op names applied by this batch (no document content). */
      ops: string[];
      /** Document IDs changed by manifest/pipeline operations. */
      targetIds: string[];
    };

/** Sink for audit records; failures are swallowed by the caller. */
export type AgentAuditFunction = (entry: AgentAuditEntry) => Promise<void>;

/** Skill guide section identifiers mirrored as `layout://docs/*` resources. */
export type LayoutSkillSection =
  | "data-model"
  | "editing-guide"
  | "design-guide"
  | "field-reference";

/** Skill guide sections supplied by the host product. */
export type LayoutSkillSections = Record<LayoutSkillSection, string>;

/**
 * Host-specific tool/resource/prompt registrar (e.g. CTS content-query tools).
 *
 * @param server - MCP server being built.
 * @param ctx - Shared tool context (agent, hub, audit, correlation key).
 * @returns Nothing; registration happens as a side effect.
 */
export type McpToolRegistrar = (server: McpServer, ctx: McpToolContext) => void;

/**
 * Host configuration for {@link buildMcpServer}.
 *
 * The domain-neutral core registers session tools, the injected editor catalog,
 * prompts, and session resources. Product-specific tools are registered through
 * `extraRegistrars`, and the layout skill docs are supplied through
 * `skillSections` — the package never imports a product DTO/catalog.
 */
export type McpServerConfig = {
  /** Product catalog entries composed with remote MCP envelopes. */
  catalog: readonly RemoteEditorCatalogEntry[];
  /** Optional layout skill docs mirrored as `layout://docs/*` resources. */
  skillSections?: LayoutSkillSections;
  /** Optional host-specific tool registrars (e.g. CTS content/resource tools). */
  extraRegistrars?: readonly McpToolRegistrar[];
  /** Optional hub override; defaults to the process-wide singleton. */
  hub?: LayoutSessionHub;
  /** Optional server identity; defaults to `{ name: "publix-layout", version: "0.1.0" }`. */
  serverInfo?: { name: string; version: string };
};

/**
 * Builds a stateless MCP server exposing the layout agent surface.
 *
 * Every writing tool flows through {@link LayoutSessionHub}: the client applies
 * the id-addressed ops, pushes one snapshot, and returns `ApplyResult`.
 *
 * @param agent - Authenticated agent identity for this request.
 * @param config - Host configuration: catalog, skill docs, extra tool registrars, hub.
 * @param audit - Optional audit sink for attach/edit/undo records.
 * @param options - Optional `correlationKey` tagging in-flight tool calls so a
 *   `notifications/cancelled` requestId can cancel them (stateless mode has no
 *   in-request abort signal, §5.7/§6.6).
 * @returns A configured {@link McpServer} that can be connected to a transport.
 * @throws 없음
 *
 * @example
 * ```typescript
 * const server = buildMcpServer(requireAgent(req), ctsMcpServerConfig, audit);
 * const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
 * await server.connect(transport);
 * await transport.handleRequest(req, res, req.body);
 * ```
 */
export const buildMcpServer = (
  agent: AgentContext,
  config: McpServerConfig,
  audit?: AgentAuditFunction,
  options?: { correlationKey?: string },
): McpServer => {
  const hub = config.hub ?? layoutSessionHub;
  const ctx: McpToolContext = {
    agent,
    hub,
    ...(audit !== undefined && { audit }),
    ...(options?.correlationKey !== undefined && { correlationKey: options.correlationKey }),
  };
  const serverInfo = config.serverInfo ?? { name: "publix-layout", version: "0.1.0" };
  const server = new McpServer(serverInfo);

  if (config.skillSections !== undefined) {
    const skill = config.skillSections;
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
            "Compatibility mirror of the installable publix-cts agent skill (skills/publix-cts/)",
          mimeType: "text/markdown",
        },
        async (uri) => ({
          contents: [{ uri: uri.href, mimeType: "text/markdown", text: body.text }],
        }),
      );
    }
  }

  registerSessionTools(server, ctx);
  registerEditorCatalogTools(server, ctx, config.catalog);
  registerPrompts(server, ctx);
  registerSessionResources(server, ctx);
  for (const register of config.extraRegistrars ?? []) {
    register(server, ctx);
  }

  return server;
};
