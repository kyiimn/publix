import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

/**
 * Minimal MCP client wrapper for the E2E spec, mirroring the SDK usage in
 * `apps/api/src/scripts/agent-e2e.ts`.
 */

/** A connected MCP client plus its close handle. */
export type McpClient = {
  client: Client;
  close: () => Promise<void>;
};

/** Parsed JSON payload extracted from a tool call's first text content block. */
export type JsonResult = Record<string, unknown>;

/**
 * Connects an MCP client to the API's `/mcp` endpoint with a long-lived
 * bearer token obtained through the client_credentials grant.
 *
 * @param apiUrl - API server origin.
 * @param clientId - Machine client id.
 * @param clientSecret - Machine client secret (plaintext, issued once).
 * @returns The connected client and its close handle.
 * @throws {Error} When the token exchange or the transport fails.
 *
 * @example
 * ```typescript
 * const mcp = await connectMcp(apiUrl, client.clientId, client.clientSecret);
 * ```
 */
export const connectMcp = async (
  apiUrl: string,
  clientId: string,
  clientSecret: string,
): Promise<McpClient> => {
  const accessToken = await fetchAccessToken(apiUrl, clientId, clientSecret);
  const client = new Client({ name: "publix-e2e", version: "0.1.0" });
  const transport = new StreamableHTTPClientTransport(new URL(`${apiUrl}/mcp/page-layout`), {
    requestInit: { headers: { authorization: `Bearer ${accessToken}` } },
  });
  await client.connect(transport);
  return { client, close: (): Promise<void> => client.close() };
};

/**
 * Exchanges machine-client credentials for an access token.
 *
 * @param apiUrl - API server origin.
 * @param clientId - Machine client id.
 * @param clientSecret - Machine client secret.
 * @returns The bearer token.
 * @throws {Error} When the token endpoint rejects the client.
 */
const fetchAccessToken = async (
  apiUrl: string,
  clientId: string,
  clientSecret: string,
): Promise<string> => {
  const basic = Buffer.from(`${clientId}:${clientSecret}`).toString("base64");
  const res = await fetch(`${apiUrl}/token`, {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      authorization: `Basic ${basic}`,
    },
    body: new URLSearchParams({ grant_type: "client_credentials" }).toString(),
  });
  const body = (await res.json()) as { access_token?: unknown; error?: unknown };
  if (!res.ok || typeof body.access_token !== "string") {
    throw new Error(`token exchange failed (${String(res.status)}): ${JSON.stringify(body)}`);
  }
  return body.access_token;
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
