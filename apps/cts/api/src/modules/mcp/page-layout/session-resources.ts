import { ResourceTemplate } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { Variables } from "@modelcontextprotocol/sdk/shared/uriTemplate.js";
import { ErrorCode } from "@publix/core";
import { HttpError } from "@/lib/http-error";
import { forward, requirePairedSession, type McpToolContext } from "./tool-utils";

const jsonResource = (
  uri: URL,
  data: unknown,
): { contents: { uri: string; mimeType: string; text: string }[] } => ({
  contents: [{ uri: uri.href, mimeType: "application/json", text: JSON.stringify(data) }],
});

const requireSessionKey = (uri: URL): string => {
  const key = uri.searchParams.get("sessionKey");
  if (key === null || key === "") {
    throw new HttpError(403, "Session is not paired with this agent", ErrorCode.SESSION_NOT_PAIRED);
  }
  return key;
};

const readVariable = (variables: Variables, name: string): string => {
  const value = variables[name];
  if (typeof value !== "string") {
    throw new HttpError(400, `Missing ${name} in resource URI`, ErrorCode.OP_INVALID);
  }
  return value;
};

/** Registers dynamic session resources (summary/page/frame) for agent reads. */
export const registerSessionResources = (server: McpServer, ctx: McpToolContext): void => {
  server.registerResource(
    "layout-session-summary",
    new ResourceTemplate("layout://session/{layoutUid}/summary{?sessionKey}", { list: undefined }),
    {
      title: "Layout session document summary",
      description: "Cached page/frame summary of an open layout session.",
      mimeType: "application/json",
    },
    async (uri, variables) => {
      const layoutUid = readVariable(variables, "layoutUid");
      const sessionKey = requireSessionKey(uri);
      const session = await requirePairedSession(ctx, layoutUid, sessionKey);
      return jsonResource(uri, session.summary);
    },
  );

  server.registerResource(
    "layout-session-page",
    new ResourceTemplate("layout://session/{layoutUid}/page/{pageId}{?sessionKey}", { list: undefined }),
    {
      title: "Layout session page",
      description: "One page (geometry, columns, gap, frames) of an open layout session.",
      mimeType: "application/json",
    },
    async (uri, variables) => {
      const layoutUid = readVariable(variables, "layoutUid");
      const pageId = readVariable(variables, "pageId");
      const sessionKey = requireSessionKey(uri);
      await requirePairedSession(ctx, layoutUid, sessionKey);
      const data = await forward<unknown>(ctx, layoutUid, {
        op: "doc.get",
        args: { scope: "page", id: pageId, sessionKey },
        deadlineMs: 5_000,
      });
      return jsonResource(uri, data);
    },
  );

  server.registerResource(
    "layout-session-frame",
    new ResourceTemplate("layout://session/{layoutUid}/frame/{frameId}{?sessionKey}", { list: undefined }),
    {
      title: "Layout session frame",
      description: "One frame node (geometry, role, visibility, lock) of an open layout session.",
      mimeType: "application/json",
    },
    async (uri, variables) => {
      const layoutUid = readVariable(variables, "layoutUid");
      const frameId = readVariable(variables, "frameId");
      const sessionKey = requireSessionKey(uri);
      await requirePairedSession(ctx, layoutUid, sessionKey);
      const data = await forward<unknown>(ctx, layoutUid, {
        op: "doc.get",
        args: { scope: "frame", id: frameId, sessionKey },
        deadlineMs: 5_000,
      });
      return jsonResource(uri, data);
    },
  );
};
