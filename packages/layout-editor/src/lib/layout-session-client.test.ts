import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Mock } from "vitest";
import {
  LayoutSessionClient,
  type LayoutSessionClientOptions,
} from "./layout-session-client";
import {
  buildTextCharRects,
  buildTextLayoutFacts,
  enrichScopeData,
  isInScopeData,
  readDocumentScope,
  resolveSpaceScanResult,
  resolveThreadTargetId,
} from "./layout-agent-executor";
import { PlaceGunSourceError } from "./place-gun-source-error";
import type { ApplyOpsOutcome } from "./editor-commands";
import type { DocumentData, EditManager, PlaceGunItem } from "layout-element/react";
import {
  ColorRegistryEngineImpl,
  FontLoaderEngineImpl,
  LayoutDocumentElement,
  LayoutFrameElement,
  LayoutPageElement,
  LayoutTextFrameElement,
  PageEngine,
  TextFrameEngine,
  type FrameData,
  type FrameEngine,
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
        {
          type: "frame",
          id: "f4",
          left: 2,
          top: 10,
          width: 1,
          height: 5,
          children: [
            {
              type: "frame",
              id: "f1a",
              left: 0,
              top: 0,
              width: 1,
              height: 2,
              children: { type: "text-frame", id: "tf1a", content: "nested" },
            },
          ],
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

  it("matches nested frames by ancestor-or-self frame path (D-15)", () => {
    const outer = { kind: "frames" as const, frameIds: ["f4"] };
    expect(isInScopeData(fixture, "f1a", outer)).toBe(true);
    expect(isInScopeData(fixture, "tf1a", outer)).toBe(true);

    const inner = { kind: "frames" as const, frameIds: ["f1a"] };
    expect(isInScopeData(fixture, "f1a", inner)).toBe(true);
    expect(isInScopeData(fixture, "tf1a", inner)).toBe(true);
    expect(isInScopeData(fixture, "f4", inner)).toBe(false);
  });

  it("lets table cells inherit their containing frame's scope (D-15)", () => {
    const scope = { kind: "frames" as const, frameIds: ["f3"] };
    expect(isInScopeData(fixture, "f3", scope)).toBe(true);
    expect(isInScopeData(fixture, "f3c", scope)).toBe(true);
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
  message?: string;
  details?: unknown;
  revision?: number;
  data?: unknown;
};

class FakeWebSocket {
  static instances: FakeWebSocket[] = [];
  static readonly OPEN = 1;
  url: string;
  sent: string[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: ((event: { code: number }) => void) | null = null;
  onerror: (() => void) | null = null;
  readyState = FakeWebSocket.OPEN;

  constructor(url: string) {
    this.url = url;
    FakeWebSocket.instances.push(this);
  }

  send(data: string): void {
    this.sent.push(data);
  }

  close(code = 1000): void {
    this.onclose?.({ code });
  }
}

type Scope = { kind: "document" } | { kind: "frames"; frameIds: string[] };

type Harness = {
  socket: FakeWebSocket;
  client: LayoutSessionClient;
  applyOps: Mock;
  undo: Mock;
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

type BootOverrides = Partial<
  Pick<
    LayoutSessionClientOptions,
    "getActivePageId" | "getElement" | "getManager" | "ensureMounted" | "resolvePlaceGunItem" | "resolveWsUrl"
  >
>;

/**
 * Boots a LayoutSessionClient against a stubbed WebSocket.
 *
 * @param scope - Scope granted by the mocked human attach approval
 * @param overrides - Optional host accessors to override the defaults
 * @returns Socket driver with receive/pair helpers and the applyOps/undo spies
 */
const boot = (
  scope: Scope = { kind: "document" },
  overrides: BootOverrides = {},
): Harness => {
  FakeWebSocket.instances = [];
  vi.stubGlobal("WebSocket", FakeWebSocket);

  const applyOps = vi.fn(
    (
      _ops: LayoutOp[],
      _intent: string,
      _sessionKey: string,
      _baseRevision: number,
      _agentKey: string,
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

  const undo = vi.fn();

  const options: LayoutSessionClientOptions = {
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
    undo,
    getLastSnapshot: () => ({ id: "h-1", actor: "agent:ag_test" }),
    ...overrides,
  };

  const client = new LayoutSessionClient(options);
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
      args: { agentKey: "ag_test", name: "테스터" },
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

  return { socket, client, applyOps, undo, frames, receive, pair };
};

describe("LayoutSessionClient request handling", () => {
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

  it("uses the injected resolveWsUrl over the location-based default", () => {
    const { socket } = boot({ kind: "document" }, { resolveWsUrl: (): string => "wss://custom.example/ws/layout" });
    expect(socket.url).toBe("wss://custom.example/ws/layout");
  });

  it("derives ws:// from an http location when no resolver is injected", () => {
    vi.stubGlobal("location", { protocol: "http:", host: "editor.example.com" });
    const { socket } = boot();
    expect(socket.url).toBe("ws://editor.example.com/api/ws/layout");
  });

  it("derives wss:// from an https location when no resolver is injected", () => {
    vi.stubGlobal("location", { protocol: "https:", host: "editor.example.com" });
    const { socket } = boot();
    expect(socket.url).toBe("wss://editor.example.com/api/ws/layout");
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

  it("replays an identical undo from the idempotency cache without re-undoing", async () => {
    const { undo, frames, receive, pair } = boot();
    const sessionKey = await pair();

    const args = { sessionKey, historyId: "h-1" };
    receive({ t: "req", id: "r2", op: "undo", args, baseRevision: 5, idempotencyKey: "uk-1", deadlineMs: 30_000 });
    await flush();
    receive({ t: "req", id: "r3", op: "undo", args, baseRevision: 5, idempotencyKey: "uk-1", deadlineMs: 30_000 });
    await flush();

    expect(undo).toHaveBeenCalledTimes(1);
    const res2 = frames().find((frame) => frame.id === "r2");
    const res3 = frames().find((frame) => frame.id === "r3");
    expect(res2?.ok).toBe(true);
    expect(res3?.ok).toBe(true);
    expect(res3?.revision).toBe(5);
  });

  it("flags an undo idempotency key reuse with a different payload", async () => {
    const { undo, frames, receive, pair } = boot();
    const sessionKey = await pair();

    receive({ t: "req", id: "r2", op: "undo", args: { sessionKey, historyId: "h-1" }, baseRevision: 5, idempotencyKey: "uk-1", deadlineMs: 30_000 });
    await flush();
    receive({ t: "req", id: "r3", op: "undo", args: { sessionKey, historyId: "h-2" }, baseRevision: 5, idempotencyKey: "uk-1", deadlineMs: 30_000 });
    await flush();

    expect(undo).toHaveBeenCalledTimes(1);
    const res3 = frames().find((frame) => frame.id === "r3");
    expect(res3).toMatchObject({ ok: false, code: ErrorCode.IDEMPOTENCY_CONFLICT });
  });

  it("pushes activePage in debounced state frames", async () => {
    const { client, socket, frames } = boot({ kind: "document" }, { getActivePageId: () => "page-1" });

    client.notifyEditorChanged();
    vi.advanceTimersByTime(350);

    const stateFrames = frames().filter((frame) => frame.t === "state");
    expect(stateFrames.length).toBeGreaterThan(0);
    expect(stateFrames[stateFrames.length - 1]).toMatchObject({
      t: "state",
      activePage: "page-1",
    });
    expect(socket.sent.length).toBeGreaterThan(0);
  });

  it("enriches doc.get text reads with structured layout facts (D-23)", () => {
    const root = new LayoutDocumentElement();
    const frame = new LayoutFrameElement();
    frame.id = "f1";
    const textFrame = new LayoutTextFrameElement();
    textFrame.id = "tf1";
    frame.appendChild(textFrame);
    root.appendChild(frame);

    const slice = { type: "text-frame", id: "tf1", content: "hello" };
    const enriched = enrichScopeData(root, "text", "f1", slice) as Record<string, unknown>;

    expect(typeof enriched.overflow).toBe("number");

    const layout = enriched.layout as Record<string, unknown> | undefined;
    expect(layout).toBeDefined();
    expect(typeof layout?.overflowChars).toBe("number");
    expect(typeof layout?.hasOverflow).toBe("boolean");
    expect(typeof layout?.columnCount).toBe("number");
    expect(typeof layout?.lineCount).toBe("number");
    expect(Array.isArray(layout?.lines)).toBe(true);
  });

  it("returns merged effective styles alongside injected overrides in doc.get text reads", async () => {
    const fontLoader = FontLoaderEngineImpl.create();
    await fontLoader.init([]);

    const root = new LayoutDocumentElement();
    const frame = new LayoutFrameElement();
    frame.id = "f-style";
    const textFrame = new LayoutTextFrameElement();
    textFrame.id = "tf-style";
    frame.appendChild(textFrame);
    root.appendChild(frame);

    const engine = TextFrameEngine.create({
      id: "tf-style",
      content: "hello",
      column: 1,
      gap: 0,
      paragraphStyle: { textAlign: "center" },
      textStyle: { fontSize: 9 },
      inheritStyle: {
        fontSize: 4,
        fontFamily: "Inherited Sans",
        lineGap: 1.4,
        parentWidth: 120,
        parentHeight: 200,
      },
      overlayEngines: [],
      parentAbsRect: { absLeft: 0, absTop: 0, absWidth: 120, absHeight: 200 },
      resources: {
        ppm: 96 / 25.4,
        fontLoader,
        colorRegistry: ColorRegistryEngineImpl.create(),
      },
    });
    Object.defineProperty(textFrame, "engine", { value: engine, configurable: true });

    const slice = {
      type: "text-frame",
      id: "tf-style",
      content: "hello",
      paragraphStyle: { textAlign: "center" },
      textStyle: { fontSize: 9 },
    };
    const enriched = enrichScopeData(root, "text", "f-style", slice) as Record<string, unknown>;

    expect(enriched.paragraphStyle).toEqual({ textAlign: "center" });
    expect(enriched.textStyle).toEqual({ fontSize: 9 });
    expect(enriched.effectiveParagraphStyle).toMatchObject({ textAlign: "center", lineGap: 1.4 });
    expect(enriched.effectiveTextStyle).toMatchObject({
      fontSize: 9,
      fontFamily: "Inherited Sans",
    });
  });

  it("scans free space for a page target from engine rects", () => {
    const root = new LayoutDocumentElement();
    const page = new LayoutPageElement();
    page.id = "page-sp";
    const frameA = new LayoutFrameElement();
    frameA.id = "fa";
    const frameB = new LayoutFrameElement();
    frameB.id = "fb";
    page.appendChild(frameA);
    page.appendChild(frameB);
    root.appendChild(page);

    Object.defineProperty(page, "engine", {
      value: {
        width: 210,
        height: 297,
        paddingTop: 0,
        paddingRight: 0,
        paddingBottom: 10,
        paddingLeft: 0,
      } as unknown as PageEngine,
      configurable: true,
    });
    Object.defineProperty(frameA, "engine", {
      value: { absRect: { absLeft: 0, absTop: 0, absWidth: 105, absHeight: 100 } } as unknown as FrameEngine,
      configurable: true,
    });
    Object.defineProperty(frameB, "engine", {
      value: { absRect: { absLeft: 105, absTop: 0, absWidth: 105, absHeight: 100 } } as unknown as FrameEngine,
      configurable: true,
    });

    const result = resolveSpaceScanResult(root, "page-sp");
    expect(result?.source).toBe("page");
    expect(result?.targetId).toBe("page-sp");
    expect(result?.contentRect).toEqual({ x: 0, y: 0, width: 210, height: 287 });
    expect(result?.occupied).toEqual([
      { rect: { x: 0, y: 0, width: 105, height: 100 }, frameId: "fa" },
      { rect: { x: 105, y: 0, width: 105, height: 100 }, frameId: "fb" },
    ]);
    expect(result?.free).toContainEqual({ x: 0, y: 100, width: 210, height: 187 });
    expect(result?.truncated).toBe(false);
  });

  it("scans free space inside a frame target via contentAbsRect", () => {
    const root = new LayoutDocumentElement();
    const parent = new LayoutFrameElement();
    parent.id = "fparent";
    const child = new LayoutFrameElement();
    child.id = "fchild";
    parent.appendChild(child);
    root.appendChild(parent);

    Object.defineProperty(parent, "engine", {
      value: { contentAbsRect: { absLeft: 5, absTop: 5, absWidth: 90, absHeight: 190 } } as unknown as FrameEngine,
      configurable: true,
    });
    Object.defineProperty(child, "engine", {
      value: { absRect: { absLeft: 5, absTop: 5, absWidth: 90, absHeight: 40 } } as unknown as FrameEngine,
      configurable: true,
    });

    const result = resolveSpaceScanResult(root, "fparent");
    expect(result?.source).toBe("frame");
    expect(result?.contentRect).toEqual({ x: 5, y: 5, width: 90, height: 190 });
    expect(result?.occupied).toHaveLength(1);
    expect(result?.free).toContainEqual({ x: 5, y: 45, width: 90, height: 150 });
  });

  it("returns null for unknown targets and engine-less pages", () => {
    const root = new LayoutDocumentElement();
    const page = new LayoutPageElement();
    page.id = "page-bare";
    root.appendChild(page);

    expect(resolveSpaceScanResult(root, "nope")).toBeNull();
    expect(resolveSpaceScanResult(root, "page-bare")).toBeNull();
  });

  it("excludes children of hidden frames from occupied (visibility is not inherited)", () => {
    const root = new LayoutDocumentElement();
    const page = new LayoutPageElement();
    page.id = "page-hidden";
    const hidden = new LayoutFrameElement();
    hidden.id = "f-hidden";
    const child = new LayoutFrameElement();
    child.id = "f-child";
    hidden.appendChild(child);
    page.appendChild(hidden);
    root.appendChild(page);

    Object.defineProperty(page, "engine", {
      value: {
        width: 210, height: 297, paddingTop: 0, paddingRight: 0, paddingBottom: 0, paddingLeft: 0,
      } as unknown as PageEngine,
      configurable: true,
    });
    Object.defineProperty(hidden, "visible", { value: false, configurable: true });
    Object.defineProperty(hidden, "engine", {
      value: { absRect: { absLeft: 0, absTop: 0, absWidth: 100, absHeight: 100 } } as unknown as FrameEngine,
      configurable: true,
    });
    Object.defineProperty(child, "engine", {
      value: { absRect: { absLeft: 10, absTop: 10, absWidth: 20, absHeight: 20 } } as unknown as FrameEngine,
      configurable: true,
    });

    const result = resolveSpaceScanResult(root, "page-hidden");
    expect(result?.occupied).toEqual([]);
    expect(result?.free).toEqual([{ x: 0, y: 0, width: 210, height: 297 }]);
  });

  it("excludes table-cell frames — the outer table frame already covers them", () => {
    const root = new LayoutDocumentElement();
    const page = new LayoutPageElement();
    page.id = "page-tbl";
    const outer = new LayoutFrameElement();
    outer.id = "f-outer";
    const table = document.createElement("x-layout-table");
    const cellFrame = new LayoutFrameElement();
    cellFrame.id = "f-cell";
    table.appendChild(cellFrame);
    outer.appendChild(table);
    page.appendChild(outer);
    root.appendChild(page);

    Object.defineProperty(page, "engine", {
      value: {
        width: 210, height: 297, paddingTop: 0, paddingRight: 0, paddingBottom: 0, paddingLeft: 0,
      } as unknown as PageEngine,
      configurable: true,
    });
    Object.defineProperty(outer, "engine", {
      value: { absRect: { absLeft: 0, absTop: 0, absWidth: 100, absHeight: 50 } } as unknown as FrameEngine,
      configurable: true,
    });
    Object.defineProperty(cellFrame, "engine", {
      value: { absRect: { absLeft: 10, absTop: 10, absWidth: 30, absHeight: 30 } } as unknown as FrameEngine,
      configurable: true,
    });

    const result = resolveSpaceScanResult(root, "page-tbl");
    expect(result?.occupied).toEqual([
      { rect: { x: 0, y: 0, width: 100, height: 50 }, frameId: "f-outer" },
    ]);
  });

  it("uses the rotated AABB for rotated frames instead of the skeleton absRect", () => {
    const root = new LayoutDocumentElement();
    const page = new LayoutPageElement();
    page.id = "page-rot";
    const rotated = new LayoutFrameElement();
    rotated.id = "f-rot";
    page.appendChild(rotated);
    root.appendChild(page);

    Object.defineProperty(page, "engine", {
      value: {
        width: 210, height: 297, paddingTop: 0, paddingRight: 0, paddingBottom: 0, paddingLeft: 0,
      } as unknown as PageEngine,
      configurable: true,
    });
    Object.defineProperty(rotated, "engine", {
      value: {
        absRect: { absLeft: 20, absTop: 20, absWidth: 40, absHeight: 20 },
        rotatedAabbOf: () => ({ absLeft: 15, absTop: 18, absWidth: 50, absHeight: 24 }),
      } as unknown as FrameEngine,
      configurable: true,
    });

    const result = resolveSpaceScanResult(root, "page-rot");
    expect(result?.occupied).toEqual([
      { rect: { x: 15, y: 18, width: 50, height: 24 }, frameId: "f-rot" },
    ]);
  });

  it("returns null when scanning a leaf-content frame (text/image/table holder)", () => {
    const root = new LayoutDocumentElement();
    const holder = new LayoutFrameElement();
    holder.id = "f-text-holder";
    const textFrame = new LayoutTextFrameElement();
    textFrame.id = "tf-leaf";
    holder.appendChild(textFrame);
    root.appendChild(holder);

    Object.defineProperty(holder, "engine", {
      value: { contentAbsRect: { absLeft: 5, absTop: 5, absWidth: 90, absHeight: 90 } } as unknown as FrameEngine,
      configurable: true,
    });

    expect(resolveSpaceScanResult(root, "f-text-holder")).toBeNull();
  });

  it("answers doc.get scope space with the free-space payload", async () => {
    const root = new LayoutDocumentElement();
    const page = new LayoutPageElement();
    page.id = "page-sp";
    const frameA = new LayoutFrameElement();
    frameA.id = "fa";
    page.appendChild(frameA);
    root.appendChild(page);

    Object.defineProperty(page, "engine", {
      value: {
        width: 210,
        height: 297,
        paddingTop: 0,
        paddingRight: 0,
        paddingBottom: 0,
        paddingLeft: 0,
      } as unknown as PageEngine,
      configurable: true,
    });
    Object.defineProperty(frameA, "engine", {
      value: { absRect: { absLeft: 0, absTop: 0, absWidth: 105, absHeight: 100 } } as unknown as FrameEngine,
      configurable: true,
    });

    const { frames, receive, pair } = boot({ kind: "document" }, { getElement: () => root });
    const sessionKey = await pair();

    receive({
      t: "req",
      id: "r-sp",
      op: "doc.get",
      args: { scope: "space", id: "page-sp", sessionKey },
      deadlineMs: 5_000,
    });
    await flush();

    const res = frames().find((frame) => frame.id === "r-sp");
    expect(res?.ok).toBe(true);
    const data = res?.data as Record<string, unknown> | undefined;
    expect(data).toMatchObject({
      targetId: "page-sp",
      source: "page",
      contentRect: { x: 0, y: 0, width: 210, height: 297 },
    });
    expect(data?.free).toContainEqual({ x: 0, y: 100, width: 210, height: 197 });
  });

  it("rejects doc.get scope space for unknown targets with OP_INVALID", async () => {
    const { frames, receive, pair } = boot({ kind: "document" });
    const sessionKey = await pair();

    receive({
      t: "req",
      id: "r-sp2",
      op: "doc.get",
      args: { scope: "space", id: "ghost", sessionKey },
      deadlineMs: 5_000,
    });
    await flush();

    const res = frames().find((frame) => frame.id === "r-sp2");
    expect(res).toMatchObject({ ok: false, code: ErrorCode.OP_INVALID });
  });

  it("derives real line mm coordinates from a laid-out engine (D-23)", async () => {
    const fontLoader = FontLoaderEngineImpl.create();
    await fontLoader.init([]);
    const frameData: FrameData = {
      type: "frame",
      id: "f1",
      left: 0,
      top: 0,
      width: 1,
      height: 10,
      children: { type: "text-frame", id: "tf1", content: "hello world example text" },
    };
    const pageEngine = PageEngine.create(
      {
        id: "page-1",
        pageNumber: 1,
        width: 350,
        height: 540,
        columns: 2,
        gap: 5,
        paragraphStyle: {},
        textStyle: {},
        children: [frameData],
      },
      fontLoader,
      ColorRegistryEngineImpl.create(),
      96 / 25.4,
    );
    pageEngine.layout([frameData]);

    const engine = pageEngine.findEngineById("tf1");
    expect(engine).toBeInstanceOf(TextFrameEngine);
    if (!(engine instanceof TextFrameEngine)) return;

    const facts = buildTextLayoutFacts(engine, {
      overflow: engine.overflow,
      hasOverflow: engine.hasOverflow,
    });

    expect(facts.columnCount).toBe(1);
    expect(facts.lineCount).toBe(1);
    expect(facts.lines).toHaveLength(1);
    const line = facts.lines[0];
    if (line === undefined) throw new Error("line missing");
    expect(line).toMatchObject({ columnIndex: 0, lineIndex: 0, startOffset: 0 });
    expect(line.endOffset).toBeGreaterThan(0);
    expect(line.x).toBe(0);
    expect(line.y).toBe(0);
    expect(line.width).toBeGreaterThan(0);
    expect(line.height).toBeGreaterThan(0);
  });

  it("returns per-character mm rects and marks overflow boundary in buildTextCharRects", async () => {
    const fontLoader = FontLoaderEngineImpl.create();
    await fontLoader.init([]);
    const longText = "가나다라마바사아자차카타파하 ".repeat(20);
    const frameData: FrameData = {
      type: "frame",
      id: "f-ov",
      position: "absolute",
      left: 10,
      top: 10,
      width: 30,
      height: 12,
      children: { type: "text-frame", id: "tf-ov", content: longText },
    };
    const pageEngine = PageEngine.create(
      {
        id: "page-ov",
        pageNumber: 1,
        width: 210,
        height: 297,
        columns: 2,
        gap: 5,
        paragraphStyle: {},
        textStyle: {},
        children: [frameData],
      },
      fontLoader,
      ColorRegistryEngineImpl.create(),
      96 / 25.4,
    );
    pageEngine.layout([frameData]);

    const engine = pageEngine.findEngineById("tf-ov");
    expect(engine).toBeInstanceOf(TextFrameEngine);
    if (!(engine instanceof TextFrameEngine)) return;

    expect(engine.hasOverflow).toBe(true);
    expect(engine.overflow).toBeGreaterThan(0);

    const facts = buildTextLayoutFacts(engine, {
      overflow: engine.overflow,
      hasOverflow: engine.hasOverflow,
    });
    expect(facts.hasOverflow).toBe(true);
    expect(facts.overflowChars).toBeGreaterThan(0);
    expect(facts.lines.length).toBeGreaterThan(1);

    const headRects = buildTextCharRects(
      engine,
      { overflow: engine.overflow, hasOverflow: engine.hasOverflow },
      "f-ov",
      0,
      10,
    );
    expect(headRects.hasOverflow).toBe(true);
    expect(headRects.overflowStartOffset).not.toBeNull();
    expect(headRects.chars).toHaveLength(10);
    expect(headRects.chars[0]?.visible).toBe(true);
    expect(headRects.chars[0]?.rect).not.toBeNull();
    expect(headRects.chars[0]?.rect?.width).toBeGreaterThan(0);
    expect(headRects.chars[1]!.rect!.x).toBeGreaterThan(headRects.chars[0]!.rect!.x);

    const tailRects = buildTextCharRects(
      engine,
      { overflow: engine.overflow, hasOverflow: engine.hasOverflow },
      "f-ov",
      longText.length - 5,
      longText.length,
    );
    expect(tailRects.chars).toHaveLength(5);
    expect(tailRects.chars.every((c) => c.visible === false)).toBe(true);
  });

  it("does not reconnect after a 4004 MCP_DISABLED close", () => {
    vi.useFakeTimers();
    const { socket } = boot();
    const before = FakeWebSocket.instances.length; // 1
    socket.close(4004);
    vi.advanceTimersByTime(60_000);
    expect(FakeWebSocket.instances.length).toBe(before);
    vi.useRealTimers();
  });

  it("clears a pending reconnect timer when a 4004 close follows a transient close", () => {
    vi.useFakeTimers();
    const { socket } = boot();
    const before = FakeWebSocket.instances.length; // 1
    socket.close(1006); // transient: schedules a reconnect (timer pending)
    socket.close(4004); // fatal: must clear the pending timer
    vi.advanceTimersByTime(60_000);
    expect(FakeWebSocket.instances.length).toBe(before);
    vi.useRealTimers();
  });

  it("schedules a reconnect after a normal close", () => {
    vi.useFakeTimers();
    const { socket } = boot();
    const before = FakeWebSocket.instances.length; // 1
    socket.close(1006);
    vi.advanceTimersByTime(60_000);
    expect(FakeWebSocket.instances.length).toBeGreaterThan(before);
    vi.useRealTimers();
  });
});

describe("LayoutSessionClient placeGun.place resolution", () => {
  const PLACE_OP = {
    op: "placeGun.place" as const,
    targetFrameId: "f1",
    sourceKind: "article" as const,
    sourceUid: "article-1",
    requireRole: true,
    overwrite: false,
    allowDuplicate: false,
    enforceConditions: true,
  };

  const ITEM: PlaceGunItem = {
    contentType: "text",
    subType: "article",
    title: "제목",
    sourceId: "article-1",
    content: { uid: "article-1", title: "제목", body: "본문", byline: "" },
  };

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(async () => {
    await flush();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("resolves sources before applying and passes the map to applyOps", async () => {
    const resolver = vi.fn(async (): Promise<PlaceGunItem> => ITEM);
    const { applyOps, frames, receive, pair } = boot(
      { kind: "document" },
      { resolvePlaceGunItem: resolver },
    );
    const sessionKey = await pair();

    receive({
      t: "req",
      id: "r2",
      op: "cmd.apply",
      args: { sessionKey, intent: "place article", ops: [PLACE_OP] },
      baseRevision: 5,
      deadlineMs: 30_000,
    });
    await flush();

    expect(resolver).toHaveBeenCalledTimes(1);
    const resolvedMap = applyOps.mock.calls[0]?.[5] as ReadonlyMap<LayoutOp, PlaceGunItem>;
    expect([...resolvedMap.values()]).toEqual([ITEM]);
    expect(frames().find((frame) => frame.id === "r2")?.ok).toBe(true);
  });

  it("resolves multiple place ops in one pass", async () => {
    const resolver = vi.fn(async (): Promise<PlaceGunItem> => ITEM);
    const { applyOps, receive, pair } = boot(
      { kind: "document" },
      { resolvePlaceGunItem: resolver },
    );
    const sessionKey = await pair();

    receive({
      t: "req",
      id: "r2",
      op: "cmd.apply",
      args: {
        sessionKey,
        intent: "place twice",
        ops: [PLACE_OP, { ...PLACE_OP, targetFrameId: "f2" }],
      },
      baseRevision: 5,
      deadlineMs: 30_000,
    });
    await flush();

    expect(resolver).toHaveBeenCalledTimes(2);
    const resolvedMap = applyOps.mock.calls[0]?.[5] as ReadonlyMap<LayoutOp, PlaceGunItem>;
    expect(resolvedMap.size).toBe(2);
  });

  it("returns the resolver failure without mutating when the fetch fails", async () => {
    const resolver = vi.fn(
      async (): Promise<PlaceGunItem> => {
        throw new PlaceGunSourceError(ErrorCode.NOT_FOUND, "Article not found", {
          sourceUid: "article-1",
        });
      },
    );
    const { applyOps, frames, receive, pair } = boot(
      { kind: "document" },
      { resolvePlaceGunItem: resolver },
    );
    const sessionKey = await pair();

    receive({
      t: "req",
      id: "r2",
      op: "cmd.apply",
      args: { sessionKey, intent: "place article", ops: [PLACE_OP] },
      baseRevision: 5,
      deadlineMs: 30_000,
    });
    await flush();

    const res = frames().find((frame) => frame.id === "r2");
    expect(res).toMatchObject({ ok: false, code: ErrorCode.NOT_FOUND, message: "Article not found" });
    expect(res?.details).toEqual({ sourceUid: "article-1" });
    expect(applyOps).not.toHaveBeenCalled();
  });

  it("rejects a place op when the host configured no resolver", async () => {
    const { applyOps, frames, receive, pair } = boot();
    const sessionKey = await pair();

    receive({
      t: "req",
      id: "r2",
      op: "cmd.apply",
      args: { sessionKey, intent: "place article", ops: [PLACE_OP] },
      baseRevision: 5,
      deadlineMs: 30_000,
    });
    await flush();

    expect(frames().find((frame) => frame.id === "r2")).toMatchObject({
      ok: false,
      code: ErrorCode.OP_INVALID,
    });
    expect(applyOps).not.toHaveBeenCalled();
  });

  it("forwards the apply failure message with the code", async () => {
    const { applyOps, frames, receive, pair } = boot();
    applyOps.mockReturnValue({
      ok: false,
      code: ErrorCode.CONTENT_CONFLICT,
      message: "Frame f1 already holds content article-other",
      revision: 5,
    });
    const sessionKey = await pair();

    receive({
      t: "req",
      id: "r2",
      op: "cmd.apply",
      args: {
        sessionKey,
        intent: "move frame",
        ops: [{ op: "frame.move", id: "f1", left: 10, top: 20 }],
      },
      baseRevision: 5,
      deadlineMs: 30_000,
    });
    await flush();

    expect(frames().find((frame) => frame.id === "r2")).toMatchObject({
      ok: false,
      code: ErrorCode.CONTENT_CONFLICT,
      message: "Frame f1 already holds content article-other",
    });
  });

  it("forwards structured failure details from the adapter", async () => {
    const { applyOps, frames, receive, pair } = boot();
    applyOps.mockReturnValue({
      ok: false,
      code: ErrorCode.ROLE_REQUIRED,
      message: "Frame f1 has no matching role",
      revision: 5,
      details: { targetFrameId: "f1", mode: "article-fallback", missingRoles: [] },
    });
    const sessionKey = await pair();

    receive({
      t: "req",
      id: "r2",
      op: "cmd.apply",
      args: {
        sessionKey,
        intent: "move frame",
        ops: [{ op: "frame.move", id: "f1", left: 10, top: 20 }],
      },
      baseRevision: 5,
      deadlineMs: 30_000,
    });
    await flush();

    expect(frames().find((frame) => frame.id === "r2")).toMatchObject({
      ok: false,
      code: ErrorCode.ROLE_REQUIRED,
      details: { targetFrameId: "f1", mode: "article-fallback", missingRoles: [] },
    });
  });
});

describe("LayoutSessionClient placeGun scope expansion", () => {
  const PLACE_OP = {
    op: "placeGun.place" as const,
    targetFrameId: "body",
    sourceKind: "article" as const,
    sourceUid: "article-1",
    requireRole: true,
    overwrite: false,
    allowDuplicate: false,
    enforceConditions: true,
  };
  const ITEM: PlaceGunItem = {
    contentType: "text",
    subType: "article",
    title: "제목",
    sourceId: "article-1",
    content: { uid: "article-1", title: "제목", body: "본문", byline: "" },
  };

  const scopedData: DocumentData = {
    width: 350,
    height: 540,
    columns: [170, 170],
    gap: 5,
    paragraphStyle: {},
    textStyle: {},
    pages: [
      {
        id: "page-1",
        pageNumber: 1,
        width: 350,
        height: 540,
        columns: 2,
        gap: 5,
        paragraphStyle: {},
        textStyle: {},
        children: [
          {
            type: "frame",
            id: "g1",
            role: "group-article",
            left: 0,
            top: 0,
            width: 2,
            height: 6,
            children: [
              {
                type: "frame",
                id: "title",
                role: "title",
                left: 0,
                top: 0,
                width: 2,
                height: 1,
                children: { type: "text-frame", id: "tf-title", content: "" },
              },
              {
                type: "frame",
                id: "body",
                role: "body",
                left: 0,
                top: 1,
                width: 2,
                height: 4,
                children: { type: "text-frame", id: "tf-body", content: "" },
              },
            ],
          },
        ],
      },
    ],
  };

  const buildScopedElement = (): LayoutDocumentElement =>
    ({
      engine: undefined,
      querySelectorAll: () => [] as unknown as NodeListOf<Element>,
      data: scopedData,
    }) as unknown as LayoutDocumentElement;

  const stubManager = {
    planPlaceGunItem: (): unknown => ({
      ok: true,
      kind: "text",
      mode: "article-group",
      groupFrame: { id: "g1" },
      targets: [{ frame: { id: "body" } }, { frame: { id: "title" } }],
      missingRoles: [],
    }),
  } as unknown as EditManager;

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(async () => {
    await flush();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const sendPlace = async (
    overrides: Partial<
      Pick<
        LayoutSessionClientOptions,
        "getElement" | "getManager" | "ensureMounted" | "resolvePlaceGunItem"
      >
    >,
  ): Promise<{ res: ClientFrame | undefined; applyOps: Mock }> => {
    const { applyOps, frames, receive, pair } = boot(
      { kind: "frames", frameIds: ["body"] },
      { getElement: buildScopedElement, getManager: () => stubManager, ...overrides },
    );
    const sessionKey = await pair();
    receive({
      t: "req",
      id: "r2",
      op: "cmd.apply",
      args: { sessionKey, intent: "place article", ops: [PLACE_OP] },
      baseRevision: 5,
      deadlineMs: 30_000,
    });
    await flush();
    return { res: frames().find((frame) => frame.id === "r2"), applyOps };
  };

  it("blocks a placement that writes sibling or group frames outside a frames scope", async () => {
    const ensureMounted = vi.fn();
    const { res, applyOps } = await sendPlace({
      resolvePlaceGunItem: async () => ITEM,
      ensureMounted,
    });

    expect(ensureMounted).toHaveBeenCalledWith("body");
    expect(res).toMatchObject({ ok: false, code: ErrorCode.OP_NOT_ALLOWED });
    expect(res?.message).toContain("title");
    expect(applyOps).not.toHaveBeenCalled();
  });

  it("allows the placement when every plan target is inside the granted frames", async () => {
    const { res, applyOps } = await sendPlace({
      resolvePlaceGunItem: async () => ITEM,
      getManager: () =>
        ({
          planPlaceGunItem: (): unknown => ({
            ok: true,
            kind: "text",
            mode: "article-role",
            targets: [{ frame: { id: "body" } }],
            missingRoles: [],
          }),
        }) as unknown as EditManager,
    });

    expect(res?.ok).toBe(true);
    expect(applyOps).toHaveBeenCalledTimes(1);
  });
});
