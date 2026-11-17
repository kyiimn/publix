import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { waitForServer } from "./wait-for-server";

const SMOKE_PORT = Number(process.env.SMOKE_PORT ?? 3999);

process.env.PORT = String(SMOKE_PORT);

const readJson = (result: unknown): unknown => {
  if (typeof result !== "object" || result === null) return null;
  const content = (result as { content?: unknown }).content;
  if (!Array.isArray(content)) return null;
  const first = content[0];
  if (typeof first !== "object" || first === null) return null;
  const text = (first as { text?: unknown }).text;
  if (typeof text !== "string") return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
};

/**
 * Boots the real API server and verifies the agent surface end to end:
 * OAuth bearer auth, MCP tool discovery, and a company-scoped DB read.
 *
 * Requires a bearer token in `MCP_ACCESS_TOKEN`, obtained from the browser
 * consent flow.
 *
 * @returns Promise resolved after the server, MCP call, and shutdown complete.
 *
 * @example
 * ```bash
 * MCP_ACCESS_TOKEN=<token> pnpm -F @publix/api exec vite-node src/scripts/agent-smoke.ts
 * ```
 */
const main = async (): Promise<void> => {
  const accessToken = process.env.MCP_ACCESS_TOKEN;
  if (accessToken === undefined || accessToken === "") {
    throw new Error(
      "MCP_ACCESS_TOKEN is required. Complete the browser consent flow and pass the issued access token.",
    );
  }

  const { default: app } = await import("../app");
  void app;

  const baseUrl = `http://127.0.0.1:${String(SMOKE_PORT)}`;
  await waitForServer(baseUrl);

  const client = new Client({ name: "agent-smoke", version: "0.1.0" });
  const transport = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp/page-layout`), {
    requestInit: { headers: { authorization: `Bearer ${accessToken}` } },
  });

  try {
    await client.connect(transport);
    const { tools } = await client.listTools();
    console.log(`tools (${String(tools.length)}): ${tools.map((tool) => tool.name).join(", ")}`);

    const layouts = readJson(
      await client.callTool({ name: "layout.layouts.list", arguments: {} }),
    );
    console.log(`layouts.list: ${JSON.stringify(layouts)}`);
  } finally {
    await client.close();
  }
};

void main()
  .then(() => {
    process.exit(0);
  })
  .catch((error: unknown) => {
    console.error(error);
    process.exit(1);
  });
