import { randomUUID } from "node:crypto";
import * as bcrypt from "bcrypt";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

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
 * credential auth, MCP tool discovery, and a company-scoped DB read.
 *
 * Requires a reachable `DATABASE_URL` and at least one user row. Issues an
 * ephemeral credential and removes it on shutdown.
 *
 * @returns Promise resolved after the server, MCP call, and shutdown complete.
 *
 * @example
 * ```bash
 * pnpm -F @publix/api exec vite-node src/scripts/agent-smoke.ts
 * ```
 */
const main = async (): Promise<void> => {
  const { prisma } = await import("@publix/db");
  const user = await prisma.userInfo.findFirst({
    select: { uid: true, name: true, dept: { select: { companyUid: true } } },
    orderBy: { createdAt: "asc" },
  });
  if (user === null) throw new Error("No user row — cannot resolve a delegating user");

  const keyId = `ag_smoke_${randomUUID().slice(0, 8)}`;
  const secret = `smoke-${randomUUID()}`;
  const secretHash = await bcrypt.hash(secret, 10);
  const credential = await prisma.agentCredential.create({
    data: {
      keyId,
      secretHash,
      userUid: user.uid,
      companyUid: user.dept.companyUid,
      name: "smoke",
      scopes: ["layout:read", "layout:write"],
    },
  });
  console.log(`delegating user: ${user.name} (${user.uid})`);

  const { default: app } = await import("../app");
  void app;

  const client = new Client({ name: "agent-smoke", version: "0.1.0" });
  const transport = new StreamableHTTPClientTransport(
    new URL(`http://127.0.0.1:${String(SMOKE_PORT)}/mcp/page-layout`),
    { requestInit: { headers: { "x-agent-key-id": keyId, "x-agent-secret": secret } } },
  );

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
    await prisma.agentCredential
      .delete({ where: { uid: credential.uid } })
      .catch(() => undefined);
    await prisma.$disconnect();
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
