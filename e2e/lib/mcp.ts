import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { type Browser } from "@playwright/test";
import { obtainAgentToken, type AgentCredentials } from "./oauth";

/**
 * Minimal MCP client wrapper for the E2E spec, mirroring the SDK usage in
 * `apps/cts/api/src/scripts/agent-e2e.ts`.
 */

/** A connected MCP client plus its close handle. */
export type McpClient = {
  client: Client;
  close: () => Promise<void>;
};

/** Parsed JSON payload extracted from a tool call's first text content block. */
export type JsonResult = Record<string, unknown>;

/**
 * Connects an MCP client to the API's `/mcp` endpoint with an agent bearer token.
 *
 * @param apiUrl - API server origin.
 * @param accessToken - Agent access token (from the consent flow).
 * @returns The connected client and its close handle.
 * @throws {Error} When the transport fails to connect.
 *
 * @example
 * ```typescript
 * const mcp = await connectMcp(apiUrl, accessToken);
 * ```
 */
export const connectMcp = async (apiUrl: string, accessToken: string): Promise<McpClient> => {
  const client = new Client({ name: "publix-e2e", version: "0.1.0" });
  const transport = new StreamableHTTPClientTransport(new URL(`${apiUrl}/mcp/layout`), {
    requestInit: { headers: { authorization: `Bearer ${accessToken}` } },
  });
  await client.connect(transport);
  return { client, close: (): Promise<void> => client.close() };
};

/**
 * Drives the browser consent flow, then connects an MCP client with the issued
 * agent token.
 *
 * `close()` closes only the MCP client; the consent grant is not revoked here —
 * the caller is responsible for revoking it afterwards via `revokeGrant` using
 * the returned `grantUid`.
 *
 * @param browser - Playwright browser used for the consent context.
 * @param apiUrl - API server origin.
 * @param credentials - Human login id and password for the approving session.
 * @param options - Optional overrides (`scopes`, or a pre-acquired human `accessToken`).
 * @returns The connected client, grant uid, public client id, and a close handle.
 * @throws {Error} When consent or the MCP connection fails.
 *
 * @example
 * ```typescript
 * const { mcp, grantUid } = await connectMcpViaConsent(browser, apiUrl, credentials, { accessToken });
 * ```
 */
export const connectMcpViaConsent = async (
  browser: Browser,
  apiUrl: string,
  credentials: AgentCredentials,
  options?: { scopes?: string; accessToken?: string },
): Promise<{
  mcp: McpClient;
  grantUid: string;
  clientId: string;
  close: () => Promise<void>;
}> => {
  const token = await obtainAgentToken(browser, apiUrl, credentials, options);
  // The consent browser context and callback server are no longer needed once
  // the code has been exchanged; only the agent token carries forward.
  await token.close().catch(() => undefined);
  const mcp = await connectMcp(apiUrl, token.accessToken);
  return {
    mcp,
    grantUid: token.grantUid,
    clientId: token.clientId,
    close: (): Promise<void> => mcp.close(),
  };
};

/**
 * Extracts the JSON payload from a tool-call result's text content.
 *
 * @param result - Raw MCP tool-call result.
 * @returns Parsed JSON object, or `{ raw: text }` when the content is not JSON.
 *
 * @example
 * ```typescript
 * const payload = readJson(await client.callTool({ name, arguments }));
 * ```
 */
export const readJson = (result: unknown): JsonResult => {
  if (typeof result !== "object" || result === null) return {};
  const content = (result as { content?: unknown }).content;
  if (!Array.isArray(content)) return {};
  const first = content[0];
  if (typeof first !== "object" || first === null) return {};
  const text = (first as { text?: unknown }).text;
  if (typeof text !== "string") return {};
  try {
    return JSON.parse(text) as JsonResult;
  } catch {
    return { raw: text };
  }
};

/**
 * Calls one MCP tool and returns its parsed JSON payload.
 *
 * @param client - Connected MCP client.
 * @param name - Tool name (e.g. `layout.frame.move`).
 * @param args - Tool arguments.
 * @returns Parsed JSON payload.
 *
 * @example
 * ```typescript
 * const moved = await callTool(mcp.client, "layout.frame.move", { layoutUid, id, left, top });
 * ```
 */
export const callTool = async (
  client: Client,
  name: string,
  args: Record<string, unknown>,
): Promise<JsonResult> => {
  const result = await client.callTool({ name, arguments: args });
  return readJson(result);
};
