import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Mock } from "vitest";
import {
  LiveSessionClient,
  isInScopeData,
  readDocumentScope,
  resolveThreadTargetId,
  type LiveSessionClientOptions,
} from "./live-session-client";
import type { ApplyOpsOutcome } from "./editor-commands";
import type { DocumentData, EditManager } from "layout-element/react";
import {
  LayoutDocumentElement,
  LayoutFrameElement,
  LayoutTextFrameElement,
} from "layout-element";
import { ErrorCode } from "@publix/core";
import type { DocumentSummary, LayoutOp } from "@publix/dto";

const docParagraphStyle = { lineGap: 1.2, textAlign: "justify" } as const;
const docTextStyle = { fontFamily: "Noto Sans", fontSize: 4, color: "#000000" } as const;

const fixture: DocumentData = {
  id: "doc-1",
  width: 546,
  height: 770,
  columns: 4,
  gap: 5,
  paragraphStyle: { ...docParagraphStyle },
  textStyle: { ...docTextStyle },
  pages: [
    {
      id: "page-1",
      pageNumber: 1,
      width: 273,
      height: 770,
      columns: 2,
      gap: 5,
      paragraphStyle: { ...docParagraphStyle },
      textStyle: { ...docTextStyle },
      children: [
        {
          type: "frame",
          id: "f1",
          left: 0,
          top: 10,
          width: 1,
          height: 5,
          children: { type: "text-frame", id: "tf1", content: "hello" },
        },
        {
          type: "frame",
          id: "f2",
          left: 1,
          top: 10,
          width: 1,
          height: 5,
          children: { type: "image", url: "https://example.test/a.png", dpi: 300 },
        },
      ],
    },
    {
      id: "page-2",
      pageNumber: 2,
      width: 273,
      height: 770,
      columns: 2,
      gap: 5,
      paragraphStyle: { ...docParagraphStyle },
      textStyle: { ...docTextStyle },
      children: [
        {
          type: "frame",
          id: "f3",
          left: 0,
          top: 0,
          width: 1,
          height: 3,
          children: {
            type: "table",
            colWidths: [50, 50],
            children: [
              {
                type: "tr",
                height: 20,
                children: [
                  {
                    type: "td",
                    children: [
                      {
                        type: "frame",
                        id: "f3c",
                        left: 0,
                        top: 0,
                        width: 1,
                        height: 1,
                        children: { type: "text-frame", content: "cell" },
                      },
                    ],
                  },
                ],
              },
            ],
          },
        },
      ],
    },
  ],
};

const summaryFixture: DocumentSummary = { pages: [] };

describe("readDocumentScope", () => {
  it("returns the whole document for the document scope", () => {
    expect(readDocumentScope(fixture, "document", null)).toBe(fixture);
  });

  it("returns a page by id and by pageNumber fallback", () => {
    const byId = readDocumentScope(fixture, "page", "page-2");
    expect(byId).toBe(fixture.pages?.[1]);
    const byNumber = readDocumentScope(fixture, "page", "2");
    expect(byNumber).toBe(fixture.pages?.[1]);
  });

  it("returns a frame node and the nested text node of a container frame", () => {
    const frame = readDocumentScope(fixture, "frame", "f1");
    expect(frame).toMatchObject({ type: "frame", id: "f1" });

    const text = readDocumentScope(fixture, "text", "f1");
    expect(text).toMatchObject({ type: "text-frame", content: "hello" });
  });

  it("returns null for unknown ids and non-text frames in text scope", () => {
    expect(readDocumentScope(fixture, "frame", "nope")).toBeNull();
    expect(readDocumentScope(fixture, "text", "f2")).toBeNull();
    expect(readDocumentScope(fixture, "page", "99")).toBeNull();
  });
});

describe("isInScopeData", () => {
  it("accepts everything under the document scope", () => {
    expect(isInScopeData(fixture, "f1", { kind: "document" })).toBe(true);
    expect(isInScopeData(fixture, "unknown-id", { kind: "document" })).toBe(true);
  });

  it("validates page membership from data only (parked pages need no DOM)", () => {
    const scope = { kind: "pages" as const, pageIds: ["page-1"] };
    expect(isInScopeData(fixture, "f1", scope)).toBe(true);
    expect(isInScopeData(fixture, "page-1", scope)).toBe(true);
    expect(isInScopeData(fixture, "f3", scope)).toBe(false);
    expect(isInScopeData(fixture, "page-2", scope)).toBe(false);
  });

  it("validates frame membership: nested frames inherit, cell frames are their own", () => {
    const scope = { kind: "frames" as const, frameIds: ["f1", "f3c"] };
    expect(isInScopeData(fixture, "f1", scope)).toBe(true);
    expect(isInScopeData(fixture, "tf1", scope)).toBe(true);
    expect(isInScopeData(fixture, "f3c", scope)).toBe(true);
    expect(isInScopeData(fixture, "f3", scope)).toBe(false);
    expect(isInScopeData(fixture, "f2", scope)).toBe(false);
    expect(isInScopeData(fixture, "page-1", scope)).toBe(false);
    expect(isInScopeData(fixture, "unknown-id", scope)).toBe(false);
  });
});

describe("resolveThreadTargetId", () => {
  it("maps a container frame id to its nested text frame id", () => {
    const root = new LayoutDocumentElement();
    const frame = new LayoutFrameElement();
    frame.id = "f1";
    const textFrame = new LayoutTextFrameElement();
    textFrame.id = "tf1";
    frame.appendChild(textFrame);
    root.appendChild(frame);

    expect(resolveThreadTargetId(root, "f1")).toBe("tf1");
    expect(resolveThreadTargetId(root, "tf1")).toBe("tf1");
    expect(resolveThreadTargetId(root, "unknown")).toBe("unknown");
  });
});

type ClientFrame = {
  t: string;
  id: string;
  ok: boolean;
  code?: string;
  revision?: number;
  data?: unknown;
};

class FakeWebSocket {
  static instances: FakeWebSocket[] = [];
  static readonly OPEN = 1;
  sent: string[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  readyState = FakeWebSocket.OPEN;

  constructor() {
    FakeWebSocket.instances.push(this);
  }

  send(data: string): void {
    this.sent.push(data);
  }

  close(): void {
    this.onclose?.();
  }
}

type Scope = { kind: "document" } | { kind: "frames"; frameIds: string[] };

type Harness = {
  socket: FakeWebSocket;
  applyOps: Mock;
  frames: () => ClientFrame[];
  receive: (frame: Record<string, unknown>) => void;
  pair: () => Promise<string>;
};

/**
 * Client handlers respond asynchronously; flush microtasks before reading frames.
 *
 * @returns Resolved after enough microtask hops for pending handlers to reply
 */
const flush = async (): Promise<void> => {
  for (let i = 0; i < 10; i += 1) {
    await Promise.resolve();
  }
};

/**
 * Boots a LiveSessionClient against a stubbed WebSocket.
 *
 * @param scope - Scope granted by the mocked human attach approval
 * @returns Socket driver with receive/pair helpers and the applyOps spy
 */
const boot = (scope: Scope = { kind: "document" }): Harness => {
  FakeWebSocket.instances = [];
  vi.stubGlobal("WebSocket", FakeWebSocket);

  const applyOps = vi.fn(
    (
      _ops: LayoutOp[],
      _intent: string,
      _sessionKey: string,
      _baseRevision: number,
      _agentKeyId: string,
    ): ApplyOpsOutcome => ({
      ok: true,
      result: {
        revision: 6,
        historyId: "h-1",
        appliedOps: 1,
        inverseOps: [],
        warnings: [],
        createdIds: [],
        deletedIds: [],
      },
    }),
  );

  const options: LiveSessionClientOptions = {
    layoutUid: "layout-1",
    getElement: () => new LayoutDocumentElement(),
    getManager: (): EditManager | null => null,
    getRevision: () => 5,
    getMode: () => "document",
    getSelection: () => [],
    getFocusedTextFrameId: () => null,
    getSummary: () => summaryFixture,
    applyOps,
    requestAttachApproval: async () => scope,
    requestProposalApproval: async () => true,
    undo: (): void => {},
    getLastSnapshot: () => ({ id: "h-1", actor: "agent:ag_test" }),
  };

  const client = new LiveSessionClient(options);
  client.connect();
  const socket = FakeWebSocket.instances[0];
  if (socket === undefined) throw new Error("socket not opened");
  socket.onopen?.();

  const frames = (): ClientFrame[] =>
    socket.sent.map((raw) => JSON.parse(raw) as ClientFrame);

  const receive = (frame: Record<string, unknown>): void => {
    socket.onmessage?.({ data: JSON.stringify(frame) });
  };

  const pair = async (): Promise<string> => {
    receive({
      t: "req",
      id: "r-attach",
      op: "session.attach",
      args: { agentId: "agent-1", keyId: "ag_test", name: "테스터" },
      deadlineMs: 5_000,
    });
    await flush();
    const res = frames().find((frame) => frame.id === "r-attach");
    const data = res?.data;
    if (
      res?.ok !== true ||
      typeof data !== "object" ||
      data === null ||
      !("sessionKey" in data) ||
      typeof data.sessionKey !== "string"
    ) {
      throw new Error("attach response missing sessionKey");
    }
    return data.sessionKey;
  };

  return { socket, applyOps, frames, receive, pair };
};

describe("LiveSessionClient request handling", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(async () => {
    await flush();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("rejects ops carrying an unknown session key", async () => {
    const { receive, frames, pair } = boot();
    await pair();

    receive({
      t: "req",
      id: "r2",
      op: "doc.get",
      args: { scope: "frame", id: "f1", sessionKey: "sk-wrong" },
      deadlineMs: 5_000,
    });
    await flush();

    const res2 = frames().find((frame) => frame.id === "r2");
    expect(res2).toMatchObject({ ok: false, code: ErrorCode.SESSION_NOT_PAIRED });
  });

  it("replays an identical cmd.apply from the idempotency cache without reapplying", async () => {
    const { applyOps, frames, receive, pair } = boot();
    const sessionKey = await pair();

    const args = {
      sessionKey,
      intent: "move frame",
      ops: [{ op: "frame.move", id: "f1", left: 10, top: 20 }],
    };
    receive({ t: "req", id: "r2", op: "cmd.apply", args, baseRevision: 5, idempotencyKey: "key-1", deadlineMs: 30_000 });
    await flush();
    receive({ t: "req", id: "r3", op: "cmd.apply", args, baseRevision: 5, idempotencyKey: "key-1", deadlineMs: 30_000 });
    await flush();

    expect(applyOps).toHaveBeenCalledTimes(1);
    const res2 = frames().find((frame) => frame.id === "r2");
    const res3 = frames().find((frame) => frame.id === "r3");
    expect(res2?.ok).toBe(true);
    expect(res3?.ok).toBe(true);
    expect(res3?.revision).toBe(6);
  });

  it("flags an idempotency key reuse with a different payload", async () => {
    const { frames, receive, pair } = boot();
    const sessionKey = await pair();

    receive({
      t: "req",
      id: "r2",
      op: "cmd.apply",
      args: { sessionKey, intent: "move", ops: [{ op: "frame.move", id: "f1", left: 1, top: 1 }] },
      baseRevision: 5,
      idempotencyKey: "key-1",
      deadlineMs: 30_000,
    });
    await flush();
    receive({
      t: "req",
      id: "r3",
      op: "cmd.apply",
      args: { sessionKey, intent: "move", ops: [{ op: "frame.move", id: "f1", left: 2, top: 2 }] },
      baseRevision: 5,
      idempotencyKey: "key-1",
      deadlineMs: 30_000,
    });
    await flush();

    const res3 = frames().find((frame) => frame.id === "r3");
    expect(res3).toMatchObject({ ok: false, code: ErrorCode.IDEMPOTENCY_CONFLICT });
  });

  it("returns STALE_REVISION with the current revision when baseRevision is off", async () => {
    const { applyOps, frames, receive, pair } = boot();
    const sessionKey = await pair();

    receive({
      t: "req",
      id: "r2",
      op: "cmd.apply",
      args: { sessionKey, intent: "move", ops: [{ op: "frame.move", id: "f1", left: 1, top: 1 }] },
      baseRevision: 99,
      idempotencyKey: "key-1",
      deadlineMs: 30_000,
    });
    await flush();

    expect(applyOps).not.toHaveBeenCalled();
    const res2 = frames().find((frame) => frame.id === "r2");
    expect(res2).toMatchObject({ ok: false, code: ErrorCode.STALE_REVISION, revision: 5 });
  });

  it("rejects ops outside the granted frames scope without applying", async () => {
    const { applyOps, frames, receive, pair } = boot({ kind: "frames", frameIds: ["f1"] });
    const sessionKey = await pair();

    receive({
      t: "req",
      id: "r2",
      op: "cmd.apply",
      args: { sessionKey, intent: "move", ops: [{ op: "frame.move", id: "f9", left: 1, top: 1 }] },
      baseRevision: 5,
      idempotencyKey: "key-2",
      deadlineMs: 30_000,
    });
    await flush();

    expect(applyOps).not.toHaveBeenCalled();
    const res2 = frames().find((frame) => frame.id === "r2");
    expect(res2).toMatchObject({ ok: false, code: ErrorCode.OP_NOT_ALLOWED });
  });

  it("answers session.ping for a paired key and denies unknown keys", async () => {
    const { frames, receive, pair } = boot();
    const sessionKey = await pair();

    receive({ t: "req", id: "r2", op: "session.ping", args: { sessionKey }, deadlineMs: 5_000 });
    await flush();
    receive({ t: "req", id: "r3", op: "session.ping", args: { sessionKey: "sk-wrong" }, deadlineMs: 5_000 });
    await flush();

    const res2 = frames().find((frame) => frame.id === "r2");
    const res3 = frames().find((frame) => frame.id === "r3");
    expect(res2?.ok).toBe(true);
    expect(res2?.data).toMatchObject({ alive: true });
    expect(res3).toMatchObject({ ok: false, code: ErrorCode.SESSION_NOT_PAIRED });
  });
});
