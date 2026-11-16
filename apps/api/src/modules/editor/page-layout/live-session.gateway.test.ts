import { describe, expect, it, vi } from "vitest";
import { ErrorCode } from "@publix/core";
import type { ResMessage } from "@publix/dto";
import { HttpError } from "@/lib/http-error";
import {
  InMemoryLiveSessionHub,
  type LiveSession,
  type LiveSocket,
} from "./live-session.gateway";

type SocketHarness = { socket: LiveSocket; sent: unknown[] };

const createSocket = (): SocketHarness => {
  const sent: unknown[] = [];
  return {
    sent,
    socket: {
      readyState: 1,
      send: (data: string): void => {
        sent.push(JSON.parse(data));
      },
      close: vi.fn(),
    },
  };
};

const createSession = (socket: LiveSocket, overrides: Partial<LiveSession> = {}): LiveSession => ({
  layoutUid: "layout-1",
  userUid: "user-1",
  userName: "tester",
  companyUid: "company-1",
  revision: 3,
  summary: null,
  mode: "",
  selection: [],
  focusedTextFrame: null,
  activePage: null,
  socket,
  connectedAt: 0,
  lastSeenAt: 0,
  pairedAgents: new Map(),
  ...overrides,
});

const response = (id: string, data?: unknown): ResMessage => ({
  t: "res",
  id,
  ok: true,
  revision: 4,
  ...(data !== undefined && { data }),
});

describe("InMemoryLiveSessionHub", () => {
  it("correlates a request with the client response by server-issued id", async () => {
    const hub = new InMemoryLiveSessionHub();
    const harness = createSocket();
    hub.register(createSession(harness.socket));

    const pending = hub.request<{ value: number }>("layout-1", {
      op: "doc.get",
      args: { scope: "frame", id: "f1" },
      deadlineMs: 1_000,
    });

    const frame = harness.sent[0] as { t: string; id: string; op: string };
    expect(frame.t).toBe("req");
    expect(frame.op).toBe("doc.get");

    hub.acceptResponse("layout-1", response(frame.id, { value: 7 }));

    await expect(pending).resolves.toMatchObject({ ok: true, data: { value: 7 } });
    expect(hub.get("layout-1")?.lastSeenAt).toBeGreaterThan(0);
  });

  it("rejects with CLIENT_TIMEOUT when the client never responds", async () => {
    const hub = new InMemoryLiveSessionHub();
    hub.register(createSession(createSocket().socket));

    const pending = hub.request("layout-1", {
      op: "doc.get",
      args: { scope: "frame", id: "f1" },
      deadlineMs: 5,
    });

    await expect(pending).rejects.toMatchObject({ code: ErrorCode.CLIENT_TIMEOUT });
  });

  it("replays a cached result for the same idempotency key and rejects a different payload", async () => {
    const hub = new InMemoryLiveSessionHub();
    const harness = createSocket();
    hub.register(createSession(harness.socket));

    const first = hub.request("layout-1", {
      op: "cmd.apply",
      args: { ops: [] },
      baseRevision: 3,
      idempotencyKey: "key-1",
      deadlineMs: 1_000,
    });
    const frame = harness.sent[0] as { id: string };
    hub.acceptResponse("layout-1", response(frame.id, { appliedOps: 0 }));
    await first;

    const replay = await hub.request("layout-1", {
      op: "cmd.apply",
      args: { ops: [] },
      baseRevision: 3,
      idempotencyKey: "key-1",
      deadlineMs: 1_000,
    });
    expect(replay.ok).toBe(true);
    expect(harness.sent).toHaveLength(1);

    await expect(
      hub.request("layout-1", {
        op: "cmd.apply",
        args: { ops: [{ op: "frame.move", id: "f1", left: 1, top: 1 }] },
        baseRevision: 3,
        idempotencyKey: "key-1",
        deadlineMs: 1_000,
      }),
    ).rejects.toMatchObject({ code: ErrorCode.IDEMPOTENCY_CONFLICT });
  });

  it("fails pending requests when the session unregisters", async () => {
    const hub = new InMemoryLiveSessionHub();
    hub.register(createSession(createSocket().socket));

    const pending = hub.request("layout-1", {
      op: "doc.get",
      args: { scope: "page", id: "p1" },
      deadlineMs: 1_000,
    });
    hub.unregister("layout-1");

    await expect(pending).rejects.toBeInstanceOf(HttpError);
    await expect(pending).rejects.toMatchObject({ code: ErrorCode.SESSION_UNAVAILABLE });
    expect(hub.get("layout-1")).toBeNull();
  });

  it("rejects requests for an unknown or closed session", async () => {
    const hub = new InMemoryLiveSessionHub();
    await expect(
      hub.request("missing", { op: "doc.get", args: {}, deadlineMs: 10 }),
    ).rejects.toMatchObject({ code: ErrorCode.SESSION_UNAVAILABLE });

    const closed = createSocket();
    hub.register(createSession({ ...closed.socket, readyState: 3 }));
    await expect(
      hub.request("layout-1", { op: "doc.get", args: {}, deadlineMs: 10 }),
    ).rejects.toMatchObject({ code: ErrorCode.SESSION_UNAVAILABLE });
  });

  it("keeps revision monotonic and tracks paired agent metadata", () => {
    const hub = new InMemoryLiveSessionHub();
    hub.register(createSession(createSocket().socket));

    hub.acceptState("layout-1", {
      t: "state",
      revision: 5,
      mode: "text-edit",
      selection: ["f1"],
      focusedTextFrame: "t1",
    });
    hub.acceptState("layout-1", {
      t: "state",
      revision: 4,
      mode: "layout-edit",
      selection: [],
      focusedTextFrame: null,
    });

    const session = hub.get("layout-1");
    expect(session?.revision).toBe(5);
    expect(session?.mode).toBe("text-edit");

    hub.markPaired("layout-1", { agentId: "a1", keyId: "ag_1", name: "에이전트" });
    expect(hub.listByAgent("company-1", "ag_1")).toHaveLength(1);
    expect(hub.listByAgent("company-2", "ag_1")).toHaveLength(0);
    expect(hub.listByAgent("company-1", "ag_2")).toHaveLength(0);
  });

  it("lists a session for every paired agent key (multi-agent pairing)", () => {
    const hub = new InMemoryLiveSessionHub();
    hub.register(createSession(createSocket().socket));

    hub.markPaired("layout-1", { agentId: "a1", keyId: "ag_1", name: "에이전트1" });
    hub.markPaired("layout-1", { agentId: "a2", keyId: "ag_2", name: "에이전트2" });

    expect(hub.listByAgent("company-1", "ag_1")).toHaveLength(1);
    expect(hub.listByAgent("company-1", "ag_2")).toHaveLength(1);
    expect(hub.listByAgent("company-1", "ag_3")).toHaveLength(0);
  });

  it("isolates cancelCorrelated by agent-prefixed correlation key", async () => {
    const hub = new InMemoryLiveSessionHub();
    const harness = createSocket();
    hub.register(createSession(harness.socket));

    const pendingA = hub.request("layout-1", {
      op: "doc.get",
      args: { scope: "frame", id: "f1" },
      deadlineMs: 1_000,
    }, { correlationKey: "ag_A:1" });
    const pendingB = hub.request("layout-1", {
      op: "doc.get",
      args: { scope: "frame", id: "f2" },
      deadlineMs: 1_000,
    }, { correlationKey: "ag_B:1" });

    const frameA = harness.sent[0] as { id: string };
    const frameB = harness.sent[1] as { id: string };

    hub.cancelCorrelated("ag_B:1");

    await expect(pendingB).rejects.toMatchObject({ code: ErrorCode.CLIENT_TIMEOUT });

    hub.acceptResponse("layout-1", response(frameA.id, { value: "a" }));
    await expect(pendingA).resolves.toMatchObject({ ok: true, data: { value: "a" } });

    const cancelFrames = harness.sent.filter(
      (frame) => (frame as { t: string }).t === "cancel",
    );
    expect(cancelFrames).toHaveLength(1);
    expect(cancelFrames[0]).toMatchObject({ t: "cancel", id: frameB.id });
  });

  it("carries over the paired-agents map when a session socket is replaced", () => {
    const hub = new InMemoryLiveSessionHub();
    const first = createSocket();
    hub.register(createSession(first.socket));
    hub.markPaired("layout-1", { agentId: "a1", keyId: "ag_1", name: "에이전트" });

    const second = createSocket();
    hub.register(createSession(second.socket));

    const replaced = hub.get("layout-1");
    expect(replaced?.pairedAgents.has("ag_1")).toBe(true);
    expect(replaced?.pairedAgents.get("ag_1")?.agentId).toBe("a1");
    expect(hub.listByAgent("company-1", "ag_1")).toHaveLength(1);
  });
});
