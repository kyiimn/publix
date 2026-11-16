import { LayoutFrameElement, LayoutImageElement, LayoutTextFrameElement, type LayoutDocumentElement } from "layout-element";
import type { DocumentData, EditManager } from "layout-element/react";
import { createLogger, ErrorCode } from "@publix/core";
import {
  LayoutOpSchema,
  ServerMessageSchema,
  type DocumentSummary,
  type LayoutOp,
  type ProposalMessage,
  type ReqMessage,
  type ResMessage,
  type ServerMessage,
  type SessionScope,
} from "@publix/dto";
import type { ApplyOpsOutcome } from "@/lib/editor-commands";
import { readPageDataFlushed } from "@/lib/read-page-data";

const logger = createLogger("LiveSessionClient");

const STATE_DEBOUNCE_MS = 300;
const RECONNECT_BASE_MS = 1000;
const RECONNECT_MAX_MS = 30_000;
const RECONNECT_JITTER_MS = 500;
const IDEMPOTENCY_CACHE_LIMIT = 64;

/** One agent tool call surfaced in the activity panel. */
export type AgentActivityLogEntry = {
  at: number;
  tool: string;
  intent: string | null;
  ok: boolean;
  code: string | null;
};

/** Pairing request shown to the human editor. */
export type AttachApprovalRequest = {
  agentId: string;
  keyId: string;
  name: string;
};

/** Callbacks and live-state accessors the client needs from the editor host. */
export type LiveSessionClientOptions = {
  layoutUid: string;
  getElement: () => LayoutDocumentElement | null;
  getManager: () => EditManager | null;
  getRevision: () => number;
  getMode: () => string;
  getSelection: () => string[];
  getFocusedTextFrameId: () => string | null;
  getSummary: () => DocumentSummary;
  /** Applies a validated batch; supplied by the host so the adapter stays a pure function. */
  applyOps: (
    ops: import("@publix/dto").LayoutOp[],
    intent: string,
    sessionKey: string,
    baseRevision: number,
    agentKeyId: string,
  ) => ApplyOpsOutcome;
  /** Shows pairing UI; resolves with the granted scope or null when rejected. */
  requestAttachApproval: (request: AttachApprovalRequest) => Promise<SessionScope | null>;
  /** Shows destructive-op approval UI; resolves true when approved. */
  requestProposalApproval: (proposal: ProposalMessage) => Promise<boolean>;
  /** Runs one host undo step (agent-owned top of history only). */
  undo: () => void;
  /** Top-of-history metadata used for agent undo ownership (D-17). */
  getLastSnapshot: () => { id: string; actor: string } | null;
  onActivity?: (entry: AgentActivityLogEntry) => void;
  onSessionChange?: (state: { paired: boolean; agentName: string | null }) => void;
  /** Mounts the page containing an id before DOM-based reads (parked-page virtualization). */
  ensureMounted?: (id: string) => void;
};

type IdempotentEntry = { payloadHash: string; response: Omit<ResMessage, "t" | "id"> };

/** One human-approved pairing: session key → binding (keyId, scope, agent name). */
type SessionBinding = { keyId: string; scope: SessionScope; agentName: string };

const resolveWsUrl = (): string => {
  const origin = process.env.VITE_API_ORIGIN;
  if (origin !== undefined && origin !== "") {
    return `${origin.replace(/^http/, "ws")}/live-session`;
  }
  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${protocol}//${window.location.host}/api/live-session`;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const targetIdsOf = (op: LayoutOp): string[] => {
  switch (op.op) {
    case "frame.create":
      return [op.parentId];
    case "thread.link":
      return [op.sourceId, op.targetId];
    case "thread.unlink":
    case "lockup.create":
    case "lockup.disband":
    case "frame.crossPage":
      return op.frameIds;
    case "frame.reorder":
      return [...op.frameIds, op.anchor.frameId];
    case "thread.split":
    case "frame.move":
    case "frame.resize":
    case "frame.setProps":
    case "frame.delete":
    case "page.setProps":
    case "table.edit":
    case "text.replace":
    case "text.style":
    case "image.setProps":
      return [op.id];
    default:
      return [];
  }
};

/**
 * Thin WebSocket client for the live-session gateway.
 *
 * Responsibilities: connect/reconnect with jittered exponential backoff, send
 * `hello`/`state`, answer server `req` frames, and enforce the client-issued
 * session key + granted scope on every agent call (D-9, D-15). Session keys are
 * held in memory only and die with the editor.
 *
 * @example
 * ```typescript
 * const client = new LiveSessionClient({
 *   layoutUid,
 *   getElement: () => layoutPageRef.current,
 *   getManager: () => editManagerRef.current,
 *   getRevision: () => revisionRef.current,
 *   getMode: () => toolbarModeRef.current,
 *   getSelection: () => editManagerRef.current?.selectedLayoutIds ?? [],
 *   getFocusedTextFrameId: () => editManagerRef.current?.focusedTextFrame?.id ?? null,
 *   getSummary, applyOps, requestAttachApproval, requestProposalApproval,
 * });
 * client.connect();
 * ```
 */
export class LiveSessionClient {
  private readonly _options: LiveSessionClientOptions;
  private _ws: WebSocket | null = null;
  private _closed = false;
  private _attempt = 0;
  private _reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private _stateTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly _sessions = new Map<string, SessionBinding>();
  private readonly _idempotency = new Map<string, IdempotentEntry>();
  private readonly _cancelled = new Set<string>();

  constructor(options: LiveSessionClientOptions) {
    this._options = options;
  }

  /** Opens the socket. Safe to call once; reconnects are internal. */
  connect = (): void => {
    if (this._closed) return;
    this._open();
  };

  /** Closes the socket and drops the session keys + summary cache. */
  disconnect = (): void => {
    this._closed = true;
    this._clearTimers();
    this._sessions.clear();
    this._ws?.close(1000, "editor closed");
    this._ws = null;
    this._options.onSessionChange?.({ paired: false, agentName: null });
  };

  /** True while at least one human-approved session key is held in memory. */
  isPaired = (): boolean => this._sessions.size > 0;

  /** Debounced `state` push; call from editor mutation events. */
  notifyEditorChanged = (): void => {
    if (this._stateTimer !== null) clearTimeout(this._stateTimer);
    this._stateTimer = setTimeout(() => {
      this._stateTimer = null;
      this._sendState();
    }, STATE_DEBOUNCE_MS);
  };

  private _open = (): void => {
    let socket: WebSocket;
    try {
      socket = new WebSocket(resolveWsUrl());
    } catch (error) {
      logger.warn("WebSocket construction failed", error);
      this._scheduleReconnect();
      return;
    }
    this._ws = socket;

    socket.onopen = (): void => {
      this._attempt = 0;
      this._send({
        t: "hello",
        layoutUid: this._options.layoutUid,
        revision: this._options.getRevision(),
        summary: this._options.getSummary(),
      });
    };

    socket.onmessage = (event: MessageEvent<string>): void => {
      void this._handleFrame(event.data);
    };

    socket.onclose = (): void => {
      this._ws = null;
      if (!this._closed) this._scheduleReconnect();
    };

    socket.onerror = (): void => {
      logger.warn("Live-session socket error", {
        layoutUid: this._options.layoutUid,
      });
    };
  };

  private _scheduleReconnect = (): void => {
    if (this._closed || this._reconnectTimer !== null) return;
    const exponential = RECONNECT_BASE_MS * 2 ** this._attempt;
    const delay =
      Math.min(exponential, RECONNECT_MAX_MS) + Math.random() * RECONNECT_JITTER_MS;
    this._attempt += 1;
    this._reconnectTimer = setTimeout(() => {
      this._reconnectTimer = null;
      this._open();
    }, delay);
  };

  private _send = (frame: unknown): void => {
    const socket = this._ws;
    if (socket !== null && socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify(frame));
    }
  };

  private _sendState = (): void => {
    this._send({
      t: "state",
      revision: this._options.getRevision(),
      mode: this._options.getMode(),
      selection: this._options.getSelection(),
      focusedTextFrame: this._options.getFocusedTextFrameId(),
      summary: this._options.getSummary(),
    });
  };

  private _respond = (id: string, response: Omit<ResMessage, "t" | "id">): ResMessage => {
    const frame: ResMessage = { t: "res", id, ...response };
    this._send(frame);
    return frame;
  };

  private _handleFrame = async (raw: string): Promise<void> => {
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(raw);
    } catch {
      logger.warn("Malformed live-session frame received");
      return;
    }
    const parsed = ServerMessageSchema.safeParse(parsedJson);
    if (!parsed.success) {
      logger.warn("Unknown live-session frame", parsed.error.flatten());
      return;
    }
    const frame: ServerMessage = parsed.data;
    switch (frame.t) {
      case "req":
        await this._handleRequest(frame);
        break;
      case "proposal":
        await this._handleProposal(frame);
        break;
      case "revoke":
        this._sessions.clear();
        this._options.onSessionChange?.({ paired: false, agentName: null });
        break;
      case "cancel":
        this._cancelled.add(frame.id);
        break;
      case "pong":
        break;
      default:
        break;
    }
  };

  private _handleProposal = async (proposal: ProposalMessage): Promise<void> => {
    const approved = await this._options.requestProposalApproval(proposal);
    this._respond(proposal.id, {
      ok: approved,
      ...(approved ? {} : { code: ErrorCode.APPROVAL_REJECTED }),
    });
  };

  private _handleRequest = async (req: ReqMessage): Promise<void> => {
    if (req.op === "session.attach") {
      await this._handleAttach(req);
      return;
    }

    const sessionKey = isRecord(req.args) ? req.args.sessionKey : undefined;
    const binding = typeof sessionKey === "string" ? this._sessions.get(sessionKey) : undefined;
    if (binding === undefined) {
      this._respond(req.id, { ok: false, code: ErrorCode.SESSION_NOT_PAIRED });
      return;
    }
    if (this._cancelled.has(req.id)) return;

    switch (req.op) {
      case "doc.get":
        this._handleDocGet(req, binding);
        break;
      case "thread.get":
        this._handleThreadGet(req, binding);
        break;
      case "cmd.apply":
        await this._handleApply(req, sessionKey as string, binding);
        break;
      case "session.ping":
        this._handlePing(req);
        break;
      case "undo":
        this._handleUndo(req, binding);
        break;
      case "session.detach":
        this._sessions.delete(sessionKey as string);
        this._options.onSessionChange?.({
          paired: this._sessions.size > 0,
          agentName: [...this._sessions.values()].at(-1)?.agentName ?? null,
        });
        this._respond(req.id, { ok: true });
        break;
      default:
        break;
    }
  };

  private _handleAttach = async (req: ReqMessage): Promise<void> => {
    const agentId = isRecord(req.args) ? req.args.agentId : undefined;
    const keyId = isRecord(req.args) ? req.args.keyId : undefined;
    const name = isRecord(req.args) ? req.args.name : undefined;
    const scope = await this._options.requestAttachApproval({
      agentId: typeof agentId === "string" ? agentId : "unknown",
      keyId: typeof keyId === "string" ? keyId : "unknown",
      name: typeof name === "string" ? name : "AI 에이전트",
    });
    if (scope === null) {
      this._respond(req.id, { ok: false, code: ErrorCode.APPROVAL_REJECTED });
      return;
    }
    const sessionKey = crypto.randomUUID();
    const agentName = typeof name === "string" ? name : "AI 에이전트";
    const resolvedKeyId = typeof keyId === "string" ? keyId : "unknown";
    this._sessions.set(sessionKey, { keyId: resolvedKeyId, scope, agentName });
    this._options.onSessionChange?.({ paired: true, agentName });
    this._respond(req.id, {
      ok: true,
      revision: this._options.getRevision(),
      data: { sessionKey, scope },
    });
  };

  private _handleDocGet = (req: ReqMessage, binding: SessionBinding): void => {
    const element = this._options.getElement();
    if (element === null) {
      this._respond(req.id, { ok: false, code: ErrorCode.SESSION_UNAVAILABLE });
      return;
    }
    const scope = isRecord(req.args) ? req.args.scope : undefined;
    const id = isRecord(req.args) ? req.args.id : undefined;
    const scopeKind = typeof scope === "string" ? scope : "document";
    const targetId = typeof id === "string" ? id : null;

    try {
      const data = readPageDataFlushed(element);
      if (scopeKind === "document") {
        if (binding.scope.kind !== "document") {
          this._respond(req.id, { ok: false, code: ErrorCode.OP_NOT_ALLOWED });
          return;
        }
      } else if (targetId !== null && !isInScopeData(data, targetId, binding.scope)) {
        this._respond(req.id, { ok: false, code: ErrorCode.OP_NOT_ALLOWED });
        return;
      }

      const slice = readDocumentScope(data, scopeKind, targetId);
      if (slice === null) {
        this._respond(req.id, { ok: false, code: ErrorCode.OP_INVALID });
        return;
      }
      if (targetId !== null) {
        this._options.ensureMounted?.(targetId);
      }
      this._respond(req.id, {
        ok: true,
        revision: this._options.getRevision(),
        data: enrichScopeData(element, scopeKind, targetId, slice),
      });
    } catch {
      this._respond(req.id, { ok: false, code: ErrorCode.INTERNAL_ERROR });
    }
  };

  private _handleThreadGet = (req: ReqMessage, binding: SessionBinding): void => {
    const manager = this._options.getManager();
    const element = this._options.getElement();
    const id = isRecord(req.args) ? req.args.id : undefined;
    if (manager === null || element === null || typeof id !== "string") {
      this._respond(req.id, { ok: false, code: ErrorCode.OP_INVALID });
      return;
    }
    try {
      const data = readPageDataFlushed(element);
      if (!isInScopeData(data, id, binding.scope)) {
        this._respond(req.id, { ok: false, code: ErrorCode.OP_NOT_ALLOWED });
        return;
      }
      this._options.ensureMounted?.(id);
      const state = manager.getThreadState(resolveThreadTargetId(element, id));
      if (state === null) {
        this._respond(req.id, { ok: false, code: ErrorCode.OP_INVALID });
        return;
      }
      this._respond(req.id, {
        ok: true,
        revision: this._options.getRevision(),
        data: state,
      });
    } catch {
      this._respond(req.id, { ok: false, code: ErrorCode.INTERNAL_ERROR });
    }
  };

  private _handlePing = (req: ReqMessage): void => {
    this._respond(req.id, {
      ok: true,
      revision: this._options.getRevision(),
      data: { alive: true },
    });
  };

  private _handleApply = async (
    req: ReqMessage,
    sessionKey: string,
    binding: SessionBinding,
  ): Promise<void> => {
    const baseRevision = req.baseRevision;
    const idempotencyKey = req.idempotencyKey;
    const payloadHash = JSON.stringify({ args: req.args, baseRevision });

    if (idempotencyKey !== undefined) {
      const cached = this._idempotency.get(idempotencyKey);
      if (cached !== undefined) {
        if (cached.payloadHash !== payloadHash) {
          this._respond(req.id, { ok: false, code: ErrorCode.IDEMPOTENCY_CONFLICT });
          return;
        }
        this._respond(req.id, cached.response);
        return;
      }
    }

    const currentRevision = this._options.getRevision();
    if (baseRevision === undefined || baseRevision !== currentRevision) {
      this._respond(req.id, {
        ok: false,
        code: ErrorCode.STALE_REVISION,
        revision: currentRevision,
      });
      return;
    }

    const parsedOps = LayoutOpSchema.array().safeParse(
      isRecord(req.args) ? req.args.ops : undefined,
    );
    if (!parsedOps.success) {
      this._respond(req.id, { ok: false, code: ErrorCode.OP_INVALID });
      return;
    }
    const element = this._options.getElement();
    if (element === null) {
      this._respond(req.id, { ok: false, code: ErrorCode.SESSION_UNAVAILABLE });
      return;
    }
    let scopeData: DocumentData;
    try {
      scopeData = readPageDataFlushed(element);
    } catch {
      this._respond(req.id, { ok: false, code: ErrorCode.INTERNAL_ERROR, revision: currentRevision });
      return;
    }
    for (const op of parsedOps.data) {
      for (const targetId of targetIdsOf(op)) {
        if (!isInScopeData(scopeData, targetId, binding.scope)) {
          this._respond(req.id, { ok: false, code: ErrorCode.OP_NOT_ALLOWED });
          return;
        }
      }
    }

    const intent = isRecord(req.args) && typeof req.args.intent === "string"
      ? req.args.intent
      : "";

    const hasDestructiveOp = parsedOps.data.some((op) => op.op === "frame.delete");
    if (hasDestructiveOp) {
      const approved = await this._options.requestProposalApproval({
        t: "proposal",
        id: req.id,
        ops: parsedOps.data,
        intent,
        requiresApproval: true,
      });
      if (!approved) {
        this._respond(req.id, {
          ok: false,
          code: ErrorCode.APPROVAL_REJECTED,
          revision: this._options.getRevision(),
        });
        return;
      }
    }

    const outcome = this._options.applyOps(
      parsedOps.data,
      intent,
      sessionKey,
      baseRevision,
      binding.keyId,
    );
    const response: Omit<ResMessage, "t" | "id"> = outcome.ok
      ? {
          ok: true,
          revision: outcome.result.revision,
          data: outcome.result,
        }
      : { ok: false, code: outcome.code, revision: outcome.revision };

    if (idempotencyKey !== undefined) {
      this._idempotency.set(idempotencyKey, { payloadHash, response });
      while (this._idempotency.size > IDEMPOTENCY_CACHE_LIMIT) {
        const oldest = this._idempotency.keys().next();
        if (oldest.done === true) break;
        this._idempotency.delete(oldest.value);
      }
    }
    this._respond(req.id, response);
    this._options.onActivity?.({
      at: Date.now(),
      tool: "layout.cmd.apply",
      intent: intent === "" ? null : intent,
      ok: outcome.ok,
      code: outcome.ok ? null : outcome.code,
    });
  };

  private _handleUndo = (req: ReqMessage, binding: SessionBinding): void => {
    const currentRevision = this._options.getRevision();
    if (req.baseRevision === undefined || req.baseRevision !== currentRevision) {
      this._respond(req.id, {
        ok: false,
        code: ErrorCode.STALE_REVISION,
        revision: currentRevision,
      });
      return;
    }

    const top = this._options.getLastSnapshot();
    const expectedActor = `agent:${binding.keyId}`;
    const requestedHistoryId =
      isRecord(req.args) && typeof req.args.historyId === "string"
        ? req.args.historyId
        : undefined;
    const owned =
      top !== null &&
      top.actor === expectedActor &&
      (requestedHistoryId === undefined || requestedHistoryId === top.id);
    if (!owned) {
      this._respond(req.id, {
        ok: false,
        code: ErrorCode.UNDO_NOT_OWNED,
        revision: currentRevision,
      });
      return;
    }

    this._options.undo();
    const revision = this._options.getRevision();
    this._respond(req.id, { ok: true, revision, data: { revision, historyId: top.id } });
    this._options.onActivity?.({
      at: Date.now(),
      tool: "layout.undo",
      intent: null,
      ok: true,
      code: null,
    });
  };

  private _clearTimers = (): void => {
    if (this._reconnectTimer !== null) {
      clearTimeout(this._reconnectTimer);
      this._reconnectTimer = null;
    }
    if (this._stateTimer !== null) {
      clearTimeout(this._stateTimer);
      this._stateTimer = null;
    }
  };
}

/**
 * Resolves a requested read scope against the full document data.
 *
 * @param data - Current `element.data`.
 * @param scope - Requested selector (`frame` / `text` / `page` / `document`).
 * @param id - Target id for non-document scopes.
 * @returns The scoped slice, or null when the target id is unknown.
 *
 * @example
 * ```typescript
 * const slice = readDocumentScope(element.data, "frame", "f1");
 * ```
 */
export const readDocumentScope = (
  data: DocumentData,
  scope: string,
  id: string | null,
): unknown => {
  if (scope === "document") return data;
  if (id === null) return null;
  if (scope === "page") {
    const pages = data.pages ?? [];
    return (
      pages.find((page) => page.id === id) ??
      (/^\d+$/.test(id) ? pages.find((page) => page.pageNumber === Number(id)) : undefined) ??
      null
    );
  }
  const node = findByIdDeep(data, id);
  if (node === null) return null;
  if (scope === "text") {
    if (isTextNode(node)) return node;
    if (isTextNode(node.children)) return node.children;
    return null;
  }
  return node;
};

type DocNode = Record<string, unknown>;

/**
 * Walks the page JSON tree to resolve an id's containing page and frame ids.
 *
 * Pure-data walk so scope validation works on parked (unmounted) pages — the
 * DOM is only touched after the request passes validation.
 *
 * @param children - Page children (recursive container walk, table cells included)
 * @param id - Target element id
 * @param pageId - Id of the page being walked
 * @param frameId - Id of the nearest ancestor frame (`null` at page level)
 * @returns Node context with containing page/frame ids, or `null` when absent
 */
const findNodeContextIn = (
  children: readonly unknown[],
  id: string,
  pageId: string | null,
  frameId: string | null,
): { node: DocNode; pageId: string | null; frameId: string | null } | null => {
  for (const child of children) {
    if (!isRecord(child)) continue;
    const nextFrameId =
      child.type === "frame" && typeof child.id === "string" ? child.id : frameId;
    if (child.id === id) return { node: child, pageId, frameId: nextFrameId };
    const nested = child.children;
    if (Array.isArray(nested)) {
      const hit = findNodeContextIn(nested, id, pageId, nextFrameId);
      if (hit !== null) return hit;
    } else if (isRecord(nested) && nested.type === "table" && Array.isArray(nested.children)) {
      for (const row of nested.children) {
        if (isRecord(row) && Array.isArray(row.children)) {
          const hit = findNodeContextIn(row.children, id, pageId, nextFrameId);
          if (hit !== null) return hit;
        }
      }
    } else if (isRecord(nested) && nested.id === id) {
      return { node: nested, pageId, frameId: nextFrameId };
    }
  }
  return null;
};

/**
 * Validates an id against the granted scope using page JSON only (no DOM).
 *
 * @param data - Flushed document data snapshot
 * @param id - Target element id
 * @param scope - Granted session scope (`document` / `pages` / `frames`)
 * @returns `true` when the target is inside the granted scope
 */
export const isInScopeData = (
  data: DocumentData,
  id: string,
  scope: SessionScope,
): boolean => {
  if (scope.kind === "document") return true;
  for (const page of data.pages ?? []) {
    const pageId = typeof page.id === "string" ? page.id : null;
    if (page.id === id) {
      return scope.kind === "pages" && pageId !== null && scope.pageIds.includes(pageId);
    }
    const hit = findNodeContextIn(page.children ?? [], id, pageId, null);
    if (hit === null) continue;
    if (scope.kind === "pages") {
      return hit.pageId !== null && scope.pageIds.includes(hit.pageId);
    }
    return hit.frameId !== null && scope.frameIds.includes(hit.frameId);
  }
  return false;
};

/**
 * Maps a container frame id to its nested text frame id for thread targets
 * (the thread engine resolves string ids as text-frame ids only).
 *
 * @param root - Live document element
 * @param id - Frame or text-frame id from the agent
 * @returns Text-frame id when nested, otherwise the id itself
 */
export const resolveThreadTargetId = (root: LayoutDocumentElement, id: string): string => {
  const el = root.querySelector(`#${CSS.escape(id)}`);
  if (el instanceof LayoutFrameElement) {
    const nested = el.querySelector("x-layout-text-frame");
    return nested instanceof LayoutTextFrameElement && nested.id !== "" ? nested.id : id;
  }
  return id;
};

/** Attaches engine geometry/overflow for a mounted element (D-23 reads). */
const enrichScopeData = (
  root: LayoutDocumentElement,
  scope: string,
  id: string | null,
  data: unknown,
): unknown => {
  if (id === null || !isRecord(data)) return data;
  if (scope === "text") {
    const target = root.querySelector(`#${CSS.escape(id)}`);
    const textFrame =
      target instanceof LayoutTextFrameElement
        ? target
        : target instanceof LayoutFrameElement
          ? (() => {
              const nested = target.querySelector("x-layout-text-frame");
              return nested instanceof LayoutTextFrameElement ? nested : null;
            })()
          : null;
    if (textFrame !== null) {
      return { ...data, overflow: textFrame.overflow };
    }
  }
  if (scope === "frame") {
    const frame = root.querySelector(`#${CSS.escape(id)}`);
    if (frame instanceof LayoutFrameElement) {
      const image = frame.querySelector("x-layout-image");
      if (image instanceof LayoutImageElement && image.engine !== undefined) {
        return { ...data, displayRect: image.engine.displayRect };
      }
    }
  }
  return data;
};

const isTextNode = (node: unknown): boolean =>
  isRecord(node) && (node.type === "text-frame" || node.type === "text");

const walkForId = (nodes: readonly unknown[], id: string): DocNode | null => {
  for (const node of nodes) {
    if (!isRecord(node)) continue;
    if (node.id === id) return node;
    const children = node.children;
    if (Array.isArray(children)) {
      const hit = walkForId(children, id);
      if (hit !== null) return hit;
    } else if (isRecord(children)) {
      if (children.id === id) return children;
      if (children.type === "table" && Array.isArray(children.children)) {
        for (const row of children.children) {
          if (isRecord(row) && Array.isArray(row.children)) {
            const hit = walkForId(row.children, id);
            if (hit !== null) return hit;
          }
        }
      }
    }
  }
  return null;
};

const findByIdDeep = (data: DocumentData, id: string): DocNode | null => {
  for (const page of data.pages ?? []) {
    const hit = walkForId(page.children ?? [], id);
    if (hit !== null) return hit;
  }
  return walkForId(data.children ?? [], id);
};
