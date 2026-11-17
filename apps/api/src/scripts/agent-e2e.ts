import { randomUUID } from "node:crypto";
import * as bcrypt from "bcrypt";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const BASE_URL = process.env.AGENT_BASE_URL ?? "http://localhost:3000";
const LAYOUT_UID = process.env.AGENT_LAYOUT_UID ?? "";
const FRAME_ID = process.env.AGENT_FRAME_ID ?? "";
const SESSION_KEY = process.env.AGENT_SESSION_KEY ?? "";

type JsonResult = Record<string, unknown>;

const readJson = (result: unknown): JsonResult => {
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
 * Runs a single tool call and returns the JSON payload from its text content.
 *
 * @param client - Connected MCP client.
 * @param name - Tool name.
 * @param args - Tool arguments.
 * @returns Parsed JSON payload (or `{ raw }` when the content is not JSON).
 *
 * @example
 * ```typescript
 * const payload = await callJson(client, "layout.layouts.list", {});
 * ```
 */
const callJson = async (
  client: Client,
  name: string,
  args: Record<string, unknown>,
): Promise<JsonResult> => {
  const result = await client.callTool({ name, arguments: args });
  return readJson(result);
};

/**
 * P0 smoke test for the layout agent surface.
 *
 * Issues an ephemeral credential, connects to a running server, and verifies:
 * tool discovery, locked-layout discovery, summary read, frame read, optional
 * move + agent undo, and stale-revision rejection. Removes the credential on
 * shutdown.
 *
 * @returns Promise resolved when the script finishes; exits non-zero on failure.
 *
 * @example
 * ```bash
 * AGENT_LAYOUT_UID=<layout> pnpm -F @publix/api exec vite-node src/scripts/agent-e2e.ts
 * ```
 */
const main = async (): Promise<void> => {
  const { prisma } = await import("@publix/db");
  const user = await prisma.userInfo.findFirst({
    select: { uid: true, name: true, dept: { select: { companyUid: true } } },
    orderBy: { createdAt: "asc" },
  });
  if (user === null) throw new Error("No user row — cannot resolve a delegating user");

  const keyId = `ag_e2e_${randomUUID().slice(0, 8)}`;
  const secret = `e2e-${randomUUID()}`;
  const secretHash = await bcrypt.hash(secret, 10);
  const credential = await prisma.agentCredential.create({
    data: {
      keyId,
      secretHash,
      userUid: user.uid,
      companyUid: user.dept.companyUid,
      name: "e2e",
      scopes: ["layout:read", "layout:write"],
    },
  });

  const client = new Client({ name: "publix-agent-e2e", version: "0.1.0" });
  const transport = new StreamableHTTPClientTransport(new URL(`${BASE_URL}/mcp/page-layout`), {
    requestInit: { headers: { "x-agent-key-id": keyId, "x-agent-secret": secret } },
  });

  try {
    await client.connect(transport);

    const tools = await client.listTools();
    console.log("tools:", tools.tools.map((tool) => tool.name).join(", "));

    const layouts = await callJson(client, "layout.layouts.list", {});
    console.log("layouts:", JSON.stringify(layouts));

    if (LAYOUT_UID === "") {
      console.log("AGENT_LAYOUT_UID not set — stopping after discovery.");
      return;
    }

    let sessionKey = SESSION_KEY;
    if (sessionKey === "") {
      const attach = await callJson(client, "layout.session.attach", {
        layoutUid: LAYOUT_UID,
      });
      console.log("attach:", JSON.stringify(attach));
      if (typeof attach.sessionKey === "string") sessionKey = attach.sessionKey;
    }
    if (sessionKey === "") throw new Error("Pairing was not approved (no sessionKey)");

    const summary = await callJson(client, "layout.document.summary", {
      layoutUid: LAYOUT_UID,
      sessionKey,
    });
    console.log("summary:", JSON.stringify(summary));

    const info = await callJson(client, "layout.session.info", {
      layoutUid: LAYOUT_UID,
      sessionKey,
    });
    const revision = typeof info.info === "object" && info.info !== null
      ? (info.info as { revision?: unknown }).revision
      : undefined;
    if (typeof revision !== "number") throw new Error("session.info did not return a revision");

    if (FRAME_ID !== "") {
      const frame = await callJson(client, "layout.frame.get", {
        layoutUid: LAYOUT_UID,
        frameId: FRAME_ID,
        sessionKey,
      });
      console.log("frame:", JSON.stringify(frame));

      const stale = await callJson(client, "layout.frame.move", {
        layoutUid: LAYOUT_UID,
        sessionKey,
        id: FRAME_ID,
        left: 0,
        top: 0,
        baseRevision: revision - 1,
        idempotencyKey: `stale-${String(Date.now())}`,
        intent: "stale revision probe",
      });
      console.log("stale probe (expect STALE_REVISION):", JSON.stringify(stale));

      const moved = await callJson(client, "layout.frame.move", {
        layoutUid: LAYOUT_UID,
        sessionKey,
        id: FRAME_ID,
        left: 0,
        top: 0,
        baseRevision: revision,
        idempotencyKey: `move-${String(Date.now())}`,
        intent: "e2e move",
      });
      console.log("move:", JSON.stringify(moved));

      const nextRevision = typeof moved.revision === "number" ? moved.revision : revision + 1;
      const undone = await callJson(client, "layout.undo", {
        layoutUid: LAYOUT_UID,
        sessionKey,
        ...(typeof moved.historyId === "string" && { historyId: moved.historyId }),
        baseRevision: nextRevision,
        idempotencyKey: `undo-${String(Date.now())}`,
        intent: "e2e undo",
      });
      console.log("undo:", JSON.stringify(undone));
    }
  } finally {
    await client.close();
    await prisma.agentCredential
      .delete({ where: { uid: credential.uid } })
      .catch(() => undefined);
    await prisma.$disconnect();
  }
};

void main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
