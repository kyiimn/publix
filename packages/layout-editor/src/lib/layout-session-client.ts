import { createLogger, ErrorCode } from "@publix/core";
import {
  ServerMessageSchema,
  type ProposalMessage,
  type ReqMessage,
  type ResMessage,
  type ServerMessage,
  type LayoutSessionScope,
} from "@publix/dto";
import {
  LayoutAgentExecutor,
  type LayoutAgentBinding,
  type LayoutAgentExecutorDeps,
} from "./layout-agent-executor";

const logger = createLogger("LayoutSessionClient");

const STATE_DEBOUNCE_MS = 300;
const RECONNECT_BASE_MS = 1000;
const RECONNECT_MAX_MS = 30_000;
const RECONNECT_JITTER_MS = 500;
const WS_CLOSE_MCP_DISABLED = 4004;

/** Pairing request shown to the human editor. */
export type AttachApprovalRequest = {
  agentKey: string;
  name: string;
};

/** Callbacks and live-state accessors the WS session client needs from the editor host. */
export type LayoutSessionClientOptions = LayoutAgentExecutorDeps & {
  layoutUid: string;
  /**
   * layout 세션 게이트웨이 WebSocket URL을 해석한다.
   * 미주입 시 현재 위치 기반 기본값(`${protocol}//${host}/api/ws/layout`)을 사용한다.
   */
  resolveWsUrl?: () => string;
  getMode: () => string;
  getSelection: () => string[];
  getFocusedTextFrameId: () => string | null;
  /** Shows pairing UI; resolves with the granted scope or null when rejected. */
  requestAttachApproval: (request: AttachApprovalRequest) => Promise<LayoutSessionScope | null>;
  /** Active page id, pushed with `state` frames (consumed by `layout.session.info`). */
  getActivePageId?: () => string | null;
};

const defaultWsUrl = (): string => {
  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${protocol}//${window.location.host}/api/ws/layout`;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Thin WebSocket transport client for the layout session gateway.
 *
 * Manages WebSocket lifecycle (`hello`/`state`/reconnect/pairing) and delegates
 * all `doc.get`, `thread.get`, `cmd.apply`, and `undo` execution to
 * {@link LayoutAgentExecutor}.
 */
export class LayoutSessionClient {
  private readonly _options: LayoutSessionClientOptions;
  private readonly _executor: LayoutAgentExecutor;
  private _ws: WebSocket | null = null;
  private _closed = false;
  private _fatalClose = false;
  private _attempt = 0;
  private _reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private _stateTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly _sessions = new Map<string, LayoutAgentBinding>();
  private readonly _cancelled = new Set<string>();

  constructor(options: LayoutSessionClientOptions, executor?: LayoutAgentExecutor) {
    this._options = options;
    this._executor = executor ?? new LayoutAgentExecutor(options);
  }

  /** Opens the socket. Safe to call once; reconnects are internal. */
  connect = (): void => {
    if (this._closed) return;
    this._fatalClose = false;
    this._open();
  };

  /** Closes the socket and drops the session keys + summary cache. */
  disconnect = (): void => {
    this._closed = true;
    this._clearTimers();
    this._sessions.clear();
    this._ws?.close(1000, "editor closed");
    this._ws = null;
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
      socket = new WebSocket((this._options.resolveWsUrl ?? defaultWsUrl)());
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

    socket.onclose = (event: CloseEvent): void => {
      this._ws = null;
      if (this._closed) return;
      if (event.code === WS_CLOSE_MCP_DISABLED) {
        this._fatalClose = true;
        if (this._reconnectTimer !== null) {
          clearTimeout(this._reconnectTimer);
          this._reconnectTimer = null;
        }
        logger.warn("Layout session closed: MCP disabled", {
          layoutUid: this._options.layoutUid,
          code: event.code,
        });
        return;
      }
      this._scheduleReconnect();
    };

    socket.onerror = (): void => {
      logger.warn("Layout session socket error", {
        layoutUid: this._options.layoutUid,
      });
    };
  };

  private _scheduleReconnect = (): void => {
    if (this._closed || this._fatalClose || this._reconnectTimer !== null) return;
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
      logger.warn("Malformed layout session frame received");
      return;
    }
    const parsed = ServerMessageSchema.safeParse(parsedJson);
    if (!parsed.success) {
      logger.warn("Unknown layout session frame", parsed.error.flatten());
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
      case "doc.get": {
        const args = isRecord(req.args) ? req.args : {};
        this._respond(req.id, this._executor.executeDocGet(binding, args));
        break;
      }
      case "thread.get": {
        const id = isRecord(req.args) ? req.args.id : undefined;
        this._respond(req.id, this._executor.executeThreadGet(binding, id));
        break;
      }
      case "cmd.apply": {
        const args = isRecord(req.args) ? req.args : {};
        const intent = typeof args.intent === "string" ? args.intent : "";
        const result = await this._executor.executeApply(binding, sessionKey as string, {
          ops: args.ops,
          intent,
          ...(req.baseRevision !== undefined && { baseRevision: req.baseRevision }),
          ...(req.idempotencyKey !== undefined && { idempotencyKey: req.idempotencyKey }),
          proposalId: req.id,
          strictRevision: true,
          rawArgsForIdempotency: args,
        });
        this._respond(req.id, result);
        break;
      }
      case "book.apply": {
        const args = isRecord(req.args) ? req.args : {};
        const result = await this._executor.executeBookApply(binding, sessionKey as string, args);
        this._respond(req.id, result);
        break;
      }
      case "session.ping":
        this._respond(req.id, {
          ok: true,
          revision: this._options.getRevision(),
          data: { alive: true },
        });
        break;
      case "undo": {
        const args = isRecord(req.args) ? req.args : {};
        const historyId = typeof args.historyId === "string" ? args.historyId : undefined;
        const result = this._executor.executeUndo(binding, {
          ...(req.baseRevision !== undefined && { baseRevision: req.baseRevision }),
          ...(historyId !== undefined && { historyId }),
          ...(req.idempotencyKey !== undefined && { idempotencyKey: req.idempotencyKey }),
          strictRevision: true,
          rawArgsForIdempotency: args,
        });
        this._respond(req.id, result);
        break;
      }
      case "session.detach":
        this._sessions.delete(sessionKey as string);
        this._respond(req.id, { ok: true });
        break;
      default:
        break;
    }
  };

  private _handleAttach = async (req: ReqMessage): Promise<void> => {
    const agentKey = isRecord(req.args) ? req.args.agentKey : undefined;
    const name = isRecord(req.args) ? req.args.name : undefined;
    const scope = await this._options.requestAttachApproval({
      agentKey: typeof agentKey === "string" ? agentKey : "unknown",
      name: typeof name === "string" ? name : "AI 에이전트",
    });
    if (scope === null) {
      this._respond(req.id, { ok: false, code: ErrorCode.APPROVAL_REJECTED });
      return;
    }
    const sessionKey = crypto.randomUUID();
    const agentName = typeof name === "string" ? name : "AI 에이전트";
    const resolvedAgentKey = typeof agentKey === "string" ? agentKey : "unknown";
    this._sessions.set(sessionKey, { agentKey: resolvedAgentKey, scope, agentName });
    this._respond(req.id, {
      ok: true,
      revision: this._options.getRevision(),
      data: { sessionKey, scope },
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
