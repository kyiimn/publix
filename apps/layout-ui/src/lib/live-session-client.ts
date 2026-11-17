import {
  LayoutFrameElement,
  LayoutImageElement,
  LayoutPageElement,
  LayoutTableElement,
  LayoutTextFrameElement,
  type LayoutDocumentElement,
  type ParagraphStyle,
  type TextFrameEngine,
  type TextStyle,
} from "layout-element";
import type { DocumentData, EditManager, PlaceGunItem } from "layout-element/react";
import { createLogger, ErrorCode } from "@publix/core";
import {
  DEFAULT_CHAR_RECT_RANGE,
  LayoutOpSchema,
  MAX_CHAR_RECT_RANGE,
  ServerMessageSchema,
  layoutOpTargetIds,
  type DocumentSummary,
  type LayoutOp,
  type PlaceGunPlaceOp,
  type ProposalMessage,
  type ReqMessage,
  type ResMessage,
  type ServerMessage,
  type SessionScope,
} from "@publix/dto";
import type { ApplyOpsOutcome } from "@/lib/editor-commands";
import { PlaceGunSourceError } from "@/lib/place-gun-resolver";
import { readPageDataFlushed } from "@/lib/read-page-data";
import { findNodeById, findNodeContextIn } from "@/lib/document-walk";
import {
  buildSpaceScanResult,
  toSpaceRect,
  type OccupiedRect,
  type SpaceRect,
  type SpaceScanResult,
} from "./space-scan";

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

/**
 * resolver 실패를 `res` 프레임(message/details 포함)으로 변환한다.
 *
 * @param error - `resolvePlaceGunItem`이 던진 오류
 * @returns `t`/`id`를 제외한 `res` 응답 본문
 * @example
 * ```ts
 * this._respond(req.id, toResError(error));
 * ```
 */
const toResError = (error: unknown): Omit<ResMessage, "t" | "id"> => {
  if (error instanceof PlaceGunSourceError) {
    return {
      ok: false,
      code: error.code,
      ...(error.message !== "" && { message: error.message }),
      ...(error.details !== undefined && { details: error.details }),
    };
  }
  return {
    ok: false,
    code: ErrorCode.INTERNAL_ERROR,
    ...(error instanceof Error && { message: error.message }),
  };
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
    ops: LayoutOp[],
    intent: string,
    sessionKey: string,
    baseRevision: number,
    agentKeyId: string,
    /** placeGun.place op → fetch 완료된 PlaceGun 항목 */
    resolvedPlaceGunItems?: ReadonlyMap<LayoutOp, PlaceGunItem>,
  ) => ApplyOpsOutcome;
  /** placeGun.place op의 sourceUid로 콘텐츠를 fetch해 PlaceGun 항목을 만든다. */
  resolvePlaceGunItem?: (op: PlaceGunPlaceOp) => Promise<PlaceGunItem>;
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
  /** Active page id, pushed with `state` frames (consumed by `layout.session.info`). */
  getActivePageId?: () => string | null;
};

type IdempotentEntry = { payloadHash: string; response: Omit<ResMessage, "t" | "id"> };

/** One human-approved pairing: session key → binding (keyId, scope, agent name). */
type SessionBinding = { keyId: string; scope: SessionScope; agentName: string };

const resolveWsUrl = (): string => {
  const origin = process.env.VITE_API_ORIGIN;
  if (origin !== undefined && origin !== "") {
    return `${origin.replace(/^http/, "ws")}/ws/page-layout`;
  }
  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${protocol}//${window.location.host}/api/ws/page-layout`;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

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
      activePage: this._options.getActivePageId?.() ?? null,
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

      if (scopeKind === "space") {
        if (targetId === null) {
          this._respond(req.id, { ok: false, code: ErrorCode.OP_INVALID });
          return;
        }
        this._options.ensureMounted?.(targetId);
        const result = resolveSpaceScanResult(element, targetId);
        if (result === null) {
          this._respond(req.id, { ok: false, code: ErrorCode.OP_INVALID });
          return;
        }
        this._respond(req.id, {
          ok: true,
          revision: this._options.getRevision(),
          data: result,
        });
        return;
      }

      const lookupScope = scopeKind === "text.chars" ? "text" : scopeKind;
      const slice = readDocumentScope(data, lookupScope, targetId);
      if (slice === null) {
        this._respond(req.id, { ok: false, code: ErrorCode.OP_INVALID });
        return;
      }
      if (targetId !== null) {
        this._options.ensureMounted?.(targetId);
      }
      if (scopeKind === "text.chars") {
        const textFrame = targetId !== null ? resolveTextFrameElement(element, targetId) : null;
        if (textFrame === null || targetId === null) {
          this._respond(req.id, { ok: false, code: ErrorCode.OP_INVALID });
          return;
        }
        const rawStart = isRecord(req.args) && typeof req.args.start === "number" ? req.args.start : 0;
        const rawEnd =
          isRecord(req.args) && typeof req.args.end === "number"
            ? req.args.end
            : rawStart + DEFAULT_CHAR_RECT_RANGE;
        if (
          !Number.isInteger(rawStart) ||
          !Number.isInteger(rawEnd) ||
          rawStart < 0 ||
          rawEnd <= rawStart ||
          rawEnd - rawStart > MAX_CHAR_RECT_RANGE
        ) {
          this._respond(req.id, { ok: false, code: ErrorCode.OP_INVALID });
          return;
        }
        this._respond(req.id, {
          ok: true,
          revision: this._options.getRevision(),
          data: buildTextCharRects(textFrame.engine, textFrame, targetId, rawStart, rawEnd),
        });
        return;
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
      for (const targetId of layoutOpTargetIds(op)) {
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

    const placeOps = parsedOps.data.filter(
      (op): op is PlaceGunPlaceOp => op.op === "placeGun.place",
    );
    const resolvedPlaceGunItems = new Map<LayoutOp, PlaceGunItem>();
    if (placeOps.length > 0) {
      const resolver = this._options.resolvePlaceGunItem;
      if (resolver === undefined) {
        this._respond(req.id, {
          ok: false,
          code: ErrorCode.OP_INVALID,
          message: "placeGun resolver is not configured",
        });
        return;
      }
      try {
        const items = await Promise.all(placeOps.map((op) => resolver(op)));
        placeOps.forEach((op, index) => {
          const item = items[index];
          if (item !== undefined) resolvedPlaceGunItems.set(op, item);
        });
      } catch (error) {
        this._respond(req.id, toResError(error));
        return;
      }
    }

    if (binding.scope.kind !== "document" && placeOps.length > 0) {
      const manager = this._options.getManager();
      if (manager === null) {
        this._respond(req.id, { ok: false, code: ErrorCode.SESSION_UNAVAILABLE });
        return;
      }
      // Placement into a role frame also writes its sibling role frames and the
      // group's `groupMember`. Those writes must stay inside the granted scope.
      for (const op of placeOps) {
        const item = resolvedPlaceGunItems.get(op);
        if (item === undefined) continue;
        // A parked page makes `planPlaceGunItem` fail with `unknown-target`, which
        // would skip the expanded-target scope check. Mount first, as the apply
        // preflight does.
        this._options.ensureMounted?.(op.targetFrameId);
        const plan = manager.planPlaceGunItem(op.targetFrameId, item);
        if (!plan.ok) continue;
        const affectedIds =
          plan.kind === "text" || plan.kind === "image"
            ? [
                ...plan.targets.map((target) => target.frame.id),
                ...(plan.groupFrame !== undefined ? [plan.groupFrame.id] : []),
              ]
            : plan.kind === "element"
              ? [plan.container.id]
              : [plan.target.frame.id];
        for (const id of affectedIds) {
          if (id === "") continue;
          if (!isInScopeData(scopeData, id, binding.scope)) {
            this._respond(req.id, {
              ok: false,
              code: ErrorCode.OP_NOT_ALLOWED,
              message: `Place Gun target ${id} is outside the granted scope`,
            });
            return;
          }
        }
      }
    }

    const outcome = this._options.applyOps(
      parsedOps.data,
      intent,
      sessionKey,
      baseRevision,
      binding.keyId,
      resolvedPlaceGunItems,
    );
    const response: Omit<ResMessage, "t" | "id"> = outcome.ok
      ? {
          ok: true,
          revision: outcome.result.revision,
          data: outcome.result,
        }
      : {
          ok: false,
          code: outcome.code,
          message: outcome.message,
          revision: outcome.revision,
          ...(outcome.details !== undefined && { details: outcome.details }),
        };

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
    const response: Omit<ResMessage, "t" | "id"> = {
      ok: true,
      revision,
      data: { revision, historyId: top.id },
    };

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
  const node = findNodeById(data, id);
  if (node === null) return null;
  if (scope === "text") {
    if (isTextNode(node)) return node;
    if (isTextNode(node.children)) return node.children;
    return null;
  }
  return node;
};

/**
 * Validates an id against the granted scope using page JSON only (no DOM).
 *
 * Frame scopes match on the full container-frame path (ancestor-or-self, D-15),
 * so a frame nested inside a scope-approved frame is allowed, and a table-cell
 * frame inherits its containing frame's approval.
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
    const hit = findNodeContextIn(page.children ?? [], id, pageId, []);
    if (hit === null) continue;
    if (scope.kind === "pages") {
      return hit.pageId !== null && scope.pageIds.includes(hit.pageId);
    }
    return hit.framePath.some((frameId) => scope.frameIds.includes(frameId));
  }
  return false;
};

/**
 * Resolves the mounted text-frame element for an id, whether the id points at
 * the text frame itself or at its containing frame.
 *
 * Shared by `resolveThreadTargetId` and `enrichScopeData` so text-frame DOM
 * resolution has a single implementation.
 *
 * @param root - Live document element
 * @param id - Frame or text-frame id from the agent
 * @returns The text-frame element, or `null` when not mounted
 */
const resolveTextFrameElement = (
  root: LayoutDocumentElement,
  id: string,
): LayoutTextFrameElement | null => {
  const el = root.querySelector(`#${CSS.escape(id)}`);
  if (el instanceof LayoutTextFrameElement) return el;
  if (el instanceof LayoutFrameElement) {
    const nested = el.querySelector("x-layout-text-frame");
    return nested instanceof LayoutTextFrameElement ? nested : null;
  }
  return null;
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
  const textFrame = resolveTextFrameElement(root, id);
  return textFrame !== null && textFrame.id !== "" ? textFrame.id : id;
};

/**
 * One laid-out line's mm geometry for `doc.get` text reads (D-23).
 *
 * Derived exclusively from the public engine surface (`getCharRect` +
 * `cursorLineRanges`), so coordinates match the engine's single source of truth
 * for print/screen parity.
 */
type TextLineLayout = {
  columnIndex: number;
  lineIndex: number;
  startOffset: number;
  endOffset: number;
  x: number;
  y: number;
  width: number;
  height: number;
};

/**
 * Structured text-frame layout facts for `doc.get` text reads (D-23).
 *
 * Sourced exclusively from the engine's public surface:
 * - `overflowChars` / `hasOverflow` — `LayoutTextFrameElement.overflow` /
 *   `hasOverflow` (which forward `TextFrameEngine.overflow` / `hasOverflow`).
 * - `columnCount` — `TextFrameEngine.columnCount`.
 * - `lineCount` — number of lines across `TextFrameEngine.columnContents`.
 * - `lines` — per-line mm rects built from the public `TextFrameEngine.getCharRect`
 *   and `cursorLineRanges` APIs. Per-character rect queries remain engine-side
 *   (`getCharRect(offset)`) and are intentionally not bulk-exported (payload size;
 *   the D-23 re-visit condition documents that scope refinement). `lines` is empty
 *   when the frame is not laid out (e.g. jsdom or an empty frame).
 *
 * `columnCount` / `lineCount` are `0` when the text frame has no engine (not yet
 * laid out).
 */
type TextLayoutFacts = {
  overflowChars: number;
  hasOverflow: boolean;
  columnCount: number;
  lineCount: number;
  lines: TextLineLayout[];
};

/**
 * Derives the D-23 text layout facts from a laid-out engine.
 *
 * Exported so the mm-coordinate derivation is unit-testable against a directly
 * constructed `TextFrameEngine` (the DOM element path needs a rendered
 * browser context, which unit tests cannot provide).
 *
 * @param engine - The text frame's engine (`textFrame.engine`), or undefined when not laid out.
 * @param element - Element facts forwarded to the response (`overflow`/`hasOverflow`).
 * @returns The structured layout facts; counts are 0 and `lines` empty without an engine.
 *
 * @example
 * ```typescript
 * const facts = buildTextLayoutFacts(textFrame.engine, textFrame);
 * // facts.lines[0] → { columnIndex, lineIndex, startOffset, endOffset, x, y, width, height }
 * ```
 */
export const buildTextLayoutFacts = (
  engine: TextFrameEngine | undefined,
  element: Pick<LayoutTextFrameElement, "overflow" | "hasOverflow">,
): TextLayoutFacts => {
  const columnCount = engine?.columnCount ?? 0;
  const lineCount = engine
    ? engine.columnContents.reduce((count, column) => count + column.length, 0)
    : 0;

  const lines: TextLineLayout[] = [];
  if (engine !== undefined) {
    const ranges = engine.cursorLineRanges;
    for (let c = 0; c < ranges.length; c += 1) {
      const column = ranges[c];
      if (column === undefined) continue;
      for (let li = 0; li < column.length; li += 1) {
        const range = column[li];
        if (range === undefined) continue;
        const startRect = engine.getCharRect(range.startOffset);
        const endRect = engine.getCharRect(
          Math.max(range.startOffset, range.endOffset - 1),
        );
        if (startRect !== null && endRect !== null) {
          lines.push({
            columnIndex: c,
            lineIndex: li,
            startOffset: range.startOffset,
            endOffset: range.endOffset,
            x: startRect.left,
            y: startRect.top,
            width: endRect.right - startRect.left,
            height: startRect.height,
          });
        }
      }
    }
  }

  return {
    overflowChars: element.overflow,
    hasOverflow: element.hasOverflow,
    columnCount,
    lineCount,
    lines,
  };
};

/** One character's mm bounding rect and overflow visibility flag (`layout.text.charRects`). */
export type TextCharRectItem = {
  offset: number;
  char: string;
  visible: boolean;
  rect: { x: number; y: number; width: number; height: number } | null;
};

/** Per-character rect query result returned by `doc.get` (`scope: "text.chars"`). */
export type TextCharRectsResult = {
  frameId: string;
  totalChars: number;
  visibleChars: number;
  overflowChars: number;
  hasOverflow: boolean;
  overflowStartOffset: number | null;
  start: number;
  end: number;
  chars: TextCharRectItem[];
};

/**
 * Queries per-character mm bounding rects for `[start, end)` from a laid-out
 * `TextFrameEngine` (`getCharRect(offset)` + `maxVisibleCursorOffset`).
 *
 * @param engine - The text frame's engine (`textFrame.engine`), or undefined when not laid out.
 * @param element - Element facts forwarded to the response (`overflow`/`hasOverflow`).
 * @param frameId - Requested frame or text-frame id.
 * @param start - Inclusive start offset (frame-local plain space).
 * @param end - Exclusive end offset (clamped to total local character count).
 * @returns Per-character mm coordinates and visibility/overflow metadata.
 */
export const buildTextCharRects = (
  engine: TextFrameEngine | undefined,
  element: Pick<LayoutTextFrameElement, "overflow" | "hasOverflow">,
  frameId: string,
  start: number,
  end: number,
): TextCharRectsResult => {
  if (engine === undefined) {
    return {
      frameId,
      totalChars: 0,
      visibleChars: 0,
      overflowChars: element.overflow,
      hasOverflow: element.hasOverflow,
      overflowStartOffset: null,
      start: 0,
      end: 0,
      chars: [],
    };
  }

  const localPlain = engine.plainText.slice(engine.contentFrom);
  const totalChars = localPlain.length;
  const clampedStart = Math.min(Math.max(0, start), totalChars);
  const clampedEnd = Math.min(Math.max(clampedStart, end), totalChars);
  const maxCursor = engine.maxVisibleCursorOffset;
  const overflowStartOffset = maxCursor >= 0 ? maxCursor : null;
  const chars: TextCharRectItem[] = [];

  for (let offset = clampedStart; offset < clampedEnd; offset += 1) {
    const rawRect = engine.getCharRect(offset);
    chars.push({
      offset,
      char: localPlain[offset] ?? "",
      visible: overflowStartOffset === null || offset < overflowStartOffset,
      rect:
        rawRect !== null
          ? { x: rawRect.left, y: rawRect.top, width: rawRect.width, height: rawRect.height }
          : null,
    });
  }

  return {
    frameId,
    totalChars,
    visibleChars: engine.visibleChars,
    overflowChars: element.overflow,
    hasOverflow: element.hasOverflow,
    overflowStartOffset,
    start: clampedStart,
    end: clampedEnd,
    chars,
  };
};

/**
 * Frame-level effective styles attached to `doc.get` text reads.
 *
 * `TextFrameEngine.extractData` — and therefore the document JSON slice — returns
 * only the **injected** `paragraphStyle`/`textStyle` overrides. The engine's
 * public `textStyle`/`paragraphStyle` getters expose the merged
 * default → inherited → injected cascade, which is the style actually applied to
 * the frame. Both are returned so an agent can see the injected values and the
 * final applied result without re-deriving inheritance.
 */
export type EffectiveStyleFacts = {
  /** Merged default + inherited + injected paragraph style. */
  effectiveParagraphStyle?: ParagraphStyle;
  /** Merged default + inherited + injected text style. */
  effectiveTextStyle?: TextStyle;
};

/**
 * Reads the effective (merged) frame-level styles from a laid-out text frame.
 *
 * Sources exclusively from the engine's public style getters
 * (`TextFrameEngine.textStyle` / `paragraphStyle`), which return
 * `DEFAULT + inheritStyle + injected` (see `effectiveTextStyle` /
 * `effectiveParagraphStyle`). The values are shallow-copied so the payload is a
 * stable snapshot, not the engine's memoized cache object.
 *
 * Returns an empty object when the frame has no engine (not laid out yet), so
 * callers can spread the result unconditionally without inventing values.
 *
 * @param textFrame - Live text-frame element resolved from the document.
 * @returns Effective paragraph/text styles, or `{}` when no engine exists.
 * @throws {never} No throw — a missing engine yields `{}`.
 *
 * @example
 * ```typescript
 * const enriched = { ...slice, ...buildEffectiveStyleFacts(textFrame) };
 * // enriched.effectiveTextStyle → { fontSize: 4, fontFamily: "InkLip", ... }
 * // enriched.effectiveParagraphStyle → { lineGap: 1.2, textAlign: "justify", ... }
 * ```
 */
export const buildEffectiveStyleFacts = (
  textFrame: LayoutTextFrameElement,
): EffectiveStyleFacts => {
  const engine = textFrame.engine;
  if (engine === undefined) return {};
  return {
    effectiveParagraphStyle: { ...engine.paragraphStyle },
    effectiveTextStyle: { ...engine.textStyle },
  };
};

/**
 * Attaches engine geometry/overflow/table-grid facts to a `doc.get` slice
 * (D-23 reads). Pure DOM lookup after the request has passed scope validation.
 *
 * @param root - Live document element
 * @param scope - Requested read scope (`text` / `frame`)
 * @param id - Target id (non-null for enriched scopes)
 * @param data - The scoped data slice to enrich
 * @returns The slice with engine-derived fields attached, or the slice unchanged
 */
export const enrichScopeData = (
  root: LayoutDocumentElement,
  scope: string,
  id: string | null,
  data: unknown,
): unknown => {
  if (id === null || !isRecord(data)) return data;

  if (scope === "text") {
    const textFrame = resolveTextFrameElement(root, id);
    if (textFrame !== null) {
      return {
        ...data,
        overflow: textFrame.overflow,
        layout: buildTextLayoutFacts(textFrame.engine, textFrame),
        ...buildEffectiveStyleFacts(textFrame),
      };
    }
  }

  if (scope === "frame") {
    const resolved = root.querySelector(`#${CSS.escape(id)}`);
    const image =
      resolved instanceof LayoutImageElement
        ? resolved
        : resolved instanceof LayoutFrameElement
          ? resolved.querySelector("x-layout-image")
          : null;
    if (image instanceof LayoutImageElement && image.engine !== undefined) {
      return { ...data, displayRect: image.engine.displayRect };
    }
    const table =
      resolved instanceof LayoutTableElement
        ? resolved
        : resolved instanceof LayoutFrameElement
          ? resolved.querySelector("x-layout-table")
          : null;
    if (table instanceof LayoutTableElement) {
      return {
        ...data,
        gridResolution: table.gridResolution,
        rowHeights: table.rows.map((row) => row.height),
        colWidths: table.resolvedColWidths,
      };
    }
  }

  return data;
};

/**
 * True when any ancestor frame of `el` (below `container`) is hidden.
 *
 * Frame visibility is not inherited in the DOM (`visible: false` only flips the
 * element itself), so a child of a hidden group must be excluded by walking the
 * ancestor chain — the engine already omits the whole subtree from
 * data/print/overlay.
 *
 * @param el - The frame element being inspected.
 * @param container - Scan root; ancestors at/above it are not inspected.
 * @returns True when a hidden frame sits between `el` and `container`.
 * @throws {never} No throw — pure DOM walk.
 */
const hasHiddenFrameAncestor = (el: Element, container: Element): boolean => {
  let parent = el.parentElement;
  while (parent !== null && parent !== container) {
    if (parent instanceof LayoutFrameElement && !parent.visible) return true;
    parent = parent.parentElement;
  }
  return false;
};

/**
 * Collects occupied mm rects from all visible descendant frames of a subtree.
 *
 * Coordinates are read exclusively from engine getters (engine-first: never
 * recomputed from column/gap data). Three exclusions keep the occupied set
 * accurate:
 * 1. table-cell frames — the outer table-container frame's rect already covers
 *    the whole table, so nested cell frames would double-count and exhaust
 *    `MAX_OCCUPIED_RECTS`.
 * 2. hidden frames and children of hidden frames (`visible === false`) — the
 *    engine omits them from data/print/overlay.
 * 3. rotated frames use `rotatedAabbOf()` (P-space quad AABB), which equals
 *    `absRect` at rotation 0 — the unrotated skeleton `absRect` under-reports.
 *
 * @param container - Page or frame element whose descendants are scanned.
 * @returns Occupied rects with frame id and role (omitted when trivial).
 * @throws {never} No throw — frames without engines are skipped.
 */
const collectOccupiedFrameRects = (container: Element): OccupiedRect[] => {
  const occupied: OccupiedRect[] = [];
  for (const frame of container.querySelectorAll("x-layout-frame")) {
    if (!(frame instanceof LayoutFrameElement)) continue;
    if (frame.closest("x-layout-table") !== null) continue;
    if (!frame.visible || hasHiddenFrameAncestor(frame, container)) continue;
    const engine = frame.engine;
    if (engine === undefined) continue;
    occupied.push({
      rect: toSpaceRect(engine.rotatedAabbOf?.() ?? engine.absRect),
      ...(frame.id !== "" && { frameId: frame.id }),
      ...(frame.role !== "none" && { role: frame.role }),
    });
  }
  return occupied;
};

/**
 * Computes the `doc.get` space-scan payload for a page or frame target
 * (`layout.space.scan`).
 *
 * Content bounds come from the engine: `PageEngine` width/height minus paddings
 * for pages, `FrameEngine.contentAbsRect` (padding-excluded) for frames. Free
 * rects are page-local absolute mm (지면 절대 좌표), matching `absRect`.
 *
 * Known limitation: a cross-page span (면 걸침, `crossPageSpan`) frame lives in
 * the DOM only under its owner page, so scanning the *other* spanned page does
 * not subtract its intruding area. `crossPageSpan` is feature-flagged off by
 * default; revisiting requires gathering frames document-wide and clipping to
 * the target page.
 *
 * @param root - Live document element.
 * @param targetId - Page or frame id to scan.
 * @returns The scan result, or null when unresolvable or not engine-backed.
 * @throws {never} No throw — unresolved targets yield null.
 *
 * @example
 * ```typescript
 * const result = resolveSpaceScanResult(element, "page-1");
 * // result.free → [{ x: 0, y: 120, width: 210, height: 40 }, ...]
 * ```
 */
export const resolveSpaceScanResult = (
  root: LayoutDocumentElement,
  targetId: string,
): SpaceScanResult | null => {
  const target = root.querySelector(`#${CSS.escape(targetId)}`);
  if (target instanceof LayoutPageElement) {
    const engine = target.engine;
    if (engine === undefined) return null;
    const width = engine.width - engine.paddingLeft - engine.paddingRight;
    const height = engine.height - engine.paddingTop - engine.paddingBottom;
    if (width <= 0 || height <= 0) return null;
    const contentRect: SpaceRect = {
      x: engine.paddingLeft,
      y: engine.paddingTop,
      width,
      height,
    };
    return buildSpaceScanResult(targetId, "page", contentRect, collectOccupiedFrameRects(target));
  }
  if (target instanceof LayoutFrameElement) {
    const engine = target.engine;
    if (engine === undefined) return null;
    // 리프 콘텐츠 홀더(텍스트/이미지/표)는 내부에 새 프레임을 둘 수 없으므로 스캔 불가.
    const leafContent = target.querySelector(
      ":scope > x-layout-text-frame, :scope > x-layout-image, :scope > x-layout-table",
    );
    if (leafContent !== null) return null;
    return buildSpaceScanResult(
      targetId,
      "frame",
      toSpaceRect(engine.contentAbsRect),
      collectOccupiedFrameRects(target),
    );
  }
  return null;
};

const isTextNode = (node: unknown): boolean =>
  isRecord(node) && (node.type === "text-frame" || node.type === "text");
