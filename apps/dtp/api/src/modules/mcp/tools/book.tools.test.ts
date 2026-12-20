import { describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { ErrorCode } from "@publix/core";
import {
  buildMcpServer,
  type AgentAuditEntry,
  type AgentAuditFunction,
  type AgentContext,
  type LayoutSession,
  type LayoutSessionHub,
} from "@publix/layout-session";
import { registerBookTools } from "./book.tools";

const BOOK_UID = "11111111-1111-4111-8111-111111111111";
const DOC_UID = "doc-1";

const writerAgent: AgentContext = {
  agentKey: "ag_book_test",
  clientId: "mcp_book",
  userUid: "user-1",
  userName: "Tester",
  companyUid: "company-1",
  scopes: ["layout:read", "layout:write"],
};

const readOnlyAgent: AgentContext = {
  ...writerAgent,
  agentKey: "ag_book_readonly",
  scopes: ["layout:read"],
};

const makeHub = (): {
  hub: LayoutSessionHub;
  request: ReturnType<typeof vi.fn>;
} => {
  const session = {
    layoutUid: DOC_UID,
    userUid: "user-1",
    userName: "Tester",
    companyUid: "company-1",
  } as unknown as LayoutSession;
  const request = vi.fn(async () => ({
    ok: true,
    data: { ok: true, bookVersion: 2, changedDocumentIds: ["d1"] },
  }));
  const hub = {
    get: () => session,
    request,
  } as unknown as LayoutSessionHub;
  return { hub, request };
};

const connect = async (
  agent: AgentContext,
  hub: LayoutSessionHub,
  audit?: AgentAuditFunction,
): Promise<{ client: Client; close: () => Promise<void> }> => {
  const server = buildMcpServer(
    agent,
    {
      catalog: [],
      extraRegistrars: [registerBookTools],
      hub,
    },
    audit,
  );
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "dtp-book-tools-test", version: "0.0.0" });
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

const envelope = {
  layoutUid: DOC_UID,
  sessionKey: "sk-live",
  bookUid: BOOK_UID,
  baseRevision: 1,
  idempotencyKey: "idem-1",
  intent: "update the book",
};

const parseText = (result: unknown): Record<string, unknown> => {
  const content =
    typeof result === "object" && result !== null && "content" in result
      ? (result as { content?: unknown }).content
      : undefined;
  if (!Array.isArray(content)) return {};
  const first = content[0] as { text?: string } | undefined;
  return first?.text !== undefined ? (JSON.parse(first.text) as Record<string, unknown>) : {};
};

describe("DTP book MCP tools", () => {
  it("registers all seven book tools alongside session tools", async () => {
    const { hub } = makeHub();
    const { client, close } = await connect(writerAgent, hub);
    const { tools } = await client.listTools();
    const names = tools.map((tool) => tool.name);
    expect(names).toEqual(
      expect.arrayContaining([
        "book.addDocument",
        "book.removeDocument",
        "book.reorderDocuments",
        "book.setStyleSource",
        "book.setNumberingOptions",
        "book.synchronize",
        "book.updateAll",
      ]),
    );
    await close();
  });

  it("forwards each book tool as a book.apply op with write scope", async () => {
    const { hub, request } = makeHub();
    const { client, close } = await connect(writerAgent, hub);

    const cases: Array<{ name: string; args: Record<string, unknown>; op: string }> = [
      {
        name: "book.addDocument",
        args: { document: { id: "d1", title: "D1", sourceRef: "d1" }, index: 0 },
        op: "book.addDocument",
      },
      { name: "book.removeDocument", args: { documentId: "d1" }, op: "book.removeDocument" },
      {
        name: "book.reorderDocuments",
        args: { orderedDocumentIds: ["d1"] },
        op: "book.reorderDocuments",
      },
      { name: "book.setStyleSource", args: { documentId: "d1" }, op: "book.setStyleSource" },
      {
        name: "book.setNumberingOptions",
        args: { numberingOptions: { insertBlankPage: true } },
        op: "book.setNumberingOptions",
      },
      { name: "book.synchronize", args: { options: { colors: true } }, op: "book.synchronize" },
      { name: "book.updateAll", args: {}, op: "book.updateAll" },
    ];
    for (const testCase of cases) {
      const result = await client.callTool({
        name: testCase.name,
        arguments: { ...envelope, idempotencyKey: `idem-${testCase.name}`, ...testCase.args },
      });
      const payload = parseText(result);
      expect(payload).toMatchObject({ ok: true, bookVersion: 2 });
      const lastCall = request.mock.calls.at(-1);
      expect(lastCall?.[0]).toBe(DOC_UID);
      const req = lastCall?.[1] as {
        op?: string;
        args?: {
          ops?: Array<{ op?: string }>;
          bookUid?: string;
          sessionKey?: string;
          intent?: string;
        };
      };
      expect(req.op).toBe("book.apply");
      expect(req.args?.bookUid).toBe(BOOK_UID);
      expect(req.args?.sessionKey).toBe("sk-live");
      expect(req.args?.intent).toBe("update the book");
      expect(req.args?.ops?.[0]?.op).toBe(testCase.op);
    }
    await close();
  });

  it("emits book-edit audit entries with the tool intent and changed documents", async () => {
    const { hub } = makeHub();
    const entries: AgentAuditEntry[] = [];
    const audit: AgentAuditFunction = async (entry) => {
      entries.push(entry);
    };
    const { client, close } = await connect(writerAgent, hub, audit);
    const result = await client.callTool({
      name: "book.setStyleSource",
      arguments: { ...envelope, documentId: "d1", idempotencyKey: "idem-audit" },
    });
    expect(parseText(result)).toMatchObject({ ok: true, bookVersion: 2 });
    expect(entries).toEqual([
      {
        kind: "book-edit",
        layoutUid: DOC_UID,
        bookUid: BOOK_UID,
        tool: "book.setStyleSource",
        intent: "update the book",
        baseRevision: 1,
        bookVersion: 2,
        ops: ["book.setStyleSource"],
        targetIds: ["d1"],
      },
    ]);
    await close();
  });

  it("denies agents without layout:write and propagates op validation errors", async () => {
    const { hub, request } = makeHub();
    const readOnly = await connect(readOnlyAgent, hub);
    const denied = await readOnly.client.callTool({
      name: "book.updateAll",
      arguments: envelope,
    });
    expect("isError" in denied && denied.isError).toBe(true);
    expect(parseText(denied)).toMatchObject({ ok: false, code: ErrorCode.OP_NOT_ALLOWED });
    expect(request).not.toHaveBeenCalled();
    await readOnly.close();

    const writer = await connect(writerAgent, hub);
    const invalid = await writer.client.callTool({
      name: "book.addDocument",
      arguments: { ...envelope, document: { id: "", title: "D1", sourceRef: "d1" } },
    });
    expect("isError" in invalid && invalid.isError).toBe(true);
    expect(request).not.toHaveBeenCalled();
    await writer.close();
  });

  it("returns error and skips book-edit audit when forward rejects", async () => {
    const request = vi.fn().mockResolvedValue({
      ok: false,
      code: ErrorCode.VERSION_CONFLICT,
      message: "Book version mismatch",
    });
    const hub = {
      get: () => ({
        layoutUid: DOC_UID,
        userUid: "user-1",
        userName: "Tester",
        companyUid: "company-1",
      }),
      request,
    } as unknown as LayoutSessionHub;
    const audit = vi.fn<AgentAuditFunction>();
    const { client, close } = await connect(writerAgent, hub, audit);
    const result = await client.callTool({
      name: "book.setStyleSource",
      arguments: { ...envelope, documentId: "d1", idempotencyKey: "idem-fail" },
    });
    expect("isError" in result && result.isError).toBe(true);
    expect(request).toHaveBeenCalledTimes(1);
    expect(parseText(result)).toMatchObject({ ok: false, code: ErrorCode.VERSION_CONFLICT });
    expect(audit).not.toHaveBeenCalled();
    await close();
  });
});
