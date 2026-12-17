import { describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { z } from "zod";
import {
  EDITOR_TOOL_SPECS,
  toRemoteMcpInputSchema,
  type RemoteEditorCatalogEntry,
} from "@publix/dto";
import type { AgentContext } from "./agent-context.js";
import { buildMcpServer, type McpServerConfig } from "./mcp.server.js";

const agent: AgentContext = {
  agentKey: "ag_core_test",
  clientId: "mcp_core",
  userUid: "user-1",
  userName: "테스터",
  companyUid: "company-1",
  scopes: ["layout:read", "layout:write"],
};

const catalog: readonly RemoteEditorCatalogEntry[] = EDITOR_TOOL_SPECS.slice(0, 2).map((spec) => ({
  spec,
  inputSchema: toRemoteMcpInputSchema(spec),
}));

const connect = async (
  config: McpServerConfig,
): Promise<{ client: Client; close: () => Promise<void> }> => {
  const server = buildMcpServer(agent, config);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "layout-session-core-test", version: "0.0.0" });
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  return {
    client,
    close: async (): Promise<void> => {
      await client.close();
      await server.close();
    },
  };
};

describe("buildMcpServer core", () => {
  it("registers session tools, the injected catalog, prompts, and host registrars", async () => {
    const { client, close } = await connect({
      catalog,
      extraRegistrars: [
        (server) => {
          server.registerTool(
            "host.extra.tool",
            { description: "Host-specific tool", inputSchema: z.object({}) },
            () => ({ content: [{ type: "text", text: JSON.stringify({ ok: true }) }] }),
          );
        },
      ],
    });

    const { tools } = await client.listTools();
    const names = tools.map((tool) => tool.name);
    expect(names).toEqual(
      expect.arrayContaining([
        "layout.session.attach",
        "layout.session.info",
        "layout.sessions.list",
        "host.extra.tool",
        ...catalog.map((entry) => entry.spec.name),
      ]),
    );
    expect(names).toHaveLength(3 + catalog.length + 1);

    const { prompts } = await client.listPrompts();
    expect(prompts.map((prompt) => prompt.name)).toEqual(
      expect.arrayContaining(["layout-overflow-cleanup", "layout-fit-article-text", "layout-frame-alignment-check"]),
    );

    await close();
  });

  it("mirrors injected skill sections as layout://docs resources", async () => {
    const { client, close } = await connect({
      catalog,
      skillSections: {
        "data-model": "DM",
        "editing-guide": "EG",
        "design-guide": "DG",
        "field-reference": "FR",
      },
    });

    const { resources } = await client.listResources();
    const uris = resources.map((resource) => resource.uri);
    expect(uris).toEqual(
      expect.arrayContaining([
        "layout://docs/data-model",
        "layout://docs/editing-guide",
        "layout://docs/design-guide",
        "layout://docs/field-reference",
      ]),
    );

    const read = await client.readResource({ uri: "layout://docs/data-model" });
    const first = read.contents[0];
    expect(first !== undefined && "text" in first ? first.text : "").toBe("DM");

    await close();
  });
});
