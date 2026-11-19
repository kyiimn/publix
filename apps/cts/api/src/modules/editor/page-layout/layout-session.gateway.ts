import { createHash, randomUUID } from "node:crypto";
import { ErrorCode } from "@publix/core";
import { HttpError } from "@/lib/http-error";
import type {
  DocumentSummary,
  ReqMessage,
  ResMessage,
  StateMessage,
} from "@publix/dto";

/**
 * Minimal socket surface the hub needs. `ws.WebSocket` satisfies this shape,
 * but keeping it structural lets the hub be unit-tested without a real server.
 */
export type LiveSocket = {
  readonly readyState: number;
  send: (data: string) => void;
  close: (code?: number, reason?: string) => void;
};

/** Agent identity paired with a layout session (never includes the session key). */
export type PairedAgent = {
  agentKey: string;
  name: string;
};

/** One human editor connected over WebSocket for a single layout. */
export type LayoutSession = {
  layoutUid: string;
  userUid: string;
  userName: string;
  companyUid: string;
  revision: number;
  summary: DocumentSummary | null;
  mode: string;
  selection: string[];
  focusedTextFrame: string | null;
  /** Active page id of the editor, consumed by `layout.session.info` (D-23). */
  activePage: string | null;
  socket: LiveSocket;
  connectedAt: number;
  lastSeenAt: number;
  /** Agents paired with this session, keyed by credential key id (D-9). */
  pairedAgents: Map<string, PairedAgent>;
};

/** Outcome of a server→client request, correlated to the requested payload. */
export type LiveRequestResult<T = unknown> = ResMessage & { data?: T };

/** In-memory registry + request/response correlation for layout sessions (D-12). */
export interface LayoutSessionHub {
  /**
   * Registers a session; an existing socket for the same layout is replaced.
   *
   * @param session - Session to register, including the authenticated socket.
   * @throws {HttpError} Never thrown; replacement is silent by design.
   */
  register(session: LayoutSession): void;

  /**
   * Removes a session and fails every pending request with SESSION_UNAVAILABLE.
   *
   * @param layoutUid - Layout whose session is ending.
   */
  unregister(layoutUid: string): void;

  /**
   * Unregisters only when the registered socket is the given one (reconnect guard).
   *
   * @param layoutUid - Layout whose session may be ending.
   * @param socket - The closing socket to compare against.
   */
  unregisterIfSocket(layoutUid: string, socket: LiveSocket): void;

  /**
   * Returns the layout session for a layout, if any.
   *
   * @param layoutUid - Layout identifier.
   * @returns The session or `null`.
   */
  get(layoutUid: string): LayoutSession | null;

  /**
   * Sends a request to the client and resolves with its correlated response.
   *
   * The server issues the request `id`. When `idempotencyKey` is supplied and
   * a prior call with the same key and identical payload exists, the cached
   * result is returned without a second round trip.
   *
   * @typeParam T - Expected shape of `res.data`.
   * @param layoutUid - Target layout session.
   * @param req - Request body without `t`/`id` (the hub supplies both).
   * @returns The client response, including any typed `data`.
   * @throws {HttpError} `SESSION_UNAVAILABLE` when no layout session exists or the
   *   socket is not open; `IDEMPOTENCY_CONFLICT` when the key was reused with a
   *   different payload; `CLIENT_TIMEOUT` when `deadlineMs` elapses.
   */
  request<T = unknown>(
    layoutUid: string,
    req: Omit<ReqMessage, "t" | "id">,
    options?: { correlationKey?: string },
  ): Promise<LiveRequestResult<T>>;

  /**
   * Routes a client response to the waiting request.
   *
   * Unknown ids are ignored (late responses after timeout).
   *
   * @param layoutUid - Layout the response belongs to.
   * @param res - Client response frame.
   */
  acceptResponse(layoutUid: string, res: ResMessage): void;

  /**
   * Notifies the client that a pending request was cancelled.
   *
   * @param layoutUid - Target layout session.
   * @param id - Request id to cancel.
   */
  cancel(layoutUid: string, id: string): void;

  /**
   * Cancels the pending request tagged with the given correlation key
   * (`notifications/cancelled` requestId, §5.7/§6.6).
   *
   * @param correlationKey - Client-supplied JSON-RPC id that tagged the request.
   */
  cancelCorrelated(correlationKey: string): void;

  /**
   * Applies a client `state` frame: revision (monotonic), mode, selection and
   * optional patched summary.
   *
   * @param layoutUid - Layout the state belongs to.
   * @param state - Client state frame.
   */
  acceptState(layoutUid: string, state: StateMessage): void;

  /**
   * Refreshes the liveness timestamp used by idle detection.
   *
   * @param layoutUid - Layout whose socket produced activity.
   */
  touch(layoutUid: string): void;

  /**
   * Marks a session as detached by the editor host.
   *
   * @param layoutUid - Layout whose session was detached.
   */
  detach(layoutUid: string): void;

  /**
   * Records which agent was approved for a session (metadata only — never the
   * client-issued session key, C-7).
   *
   * @param layoutUid - Paired layout.
   * @param agent - Agent identity shown in the editor and used for ownership.
   */
  markPaired(layoutUid: string, agent: PairedAgent): void;

  /**
   * Lists sessions paired with a specific agent key in a company.
   *
   * @param companyUid - Company isolation boundary.
   * @param agentKey - Stable agent identity (OAuth grant uid or legacy credential key).
   * @returns Sessions safe to expose to that agent.
   */
  listByAgent(companyUid: string, agentKey: string): LayoutSession[];
}

type PendingEntry = {
  layoutUid: string;
  resolve: (res: ResMessage) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
  correlationKey?: string;
};

type IdempotentEntry = {
  payloadHash: string;
  result: ResMessage;
};

const IDEMPOTENCY_CACHE_LIMIT = 256;
const WS_OPEN = 1;

/**
 * In-memory implementation for the single-instance deployment (D-12).
 *
 * Sessions and pending requests are process-local: no DB, no Redis. Horizontal
 * scaling requires sticky routing or pub/sub, which is out of P0/P1 scope.
 *
 * @example
 * ```typescript
 * const result = await layoutSessionHub.request<ApplyResult>("layout-1", {
 *   op: "cmd.apply",
 *   args: { ops, intent },
 *   baseRevision: 12,
 *   idempotencyKey: "req-1",
 *   deadlineMs: 30_000,
 * });
 * if (!result.ok) throw new HttpError(409, "apply failed", result.code);
 * ```
 */
export class InMemoryLayoutSessionHub implements LayoutSessionHub {
  private readonly _sessions = new Map<string, LayoutSession>();
  private readonly _pending = new Map<string, PendingEntry>();
  private readonly _idempotency = new Map<string, IdempotentEntry>();

  register = (session: LayoutSession): void => {
    const previous = this._sessions.get(session.layoutUid);
    if (previous !== undefined && previous.socket !== session.socket) {
      if (session.pairedAgents.size === 0 && previous.pairedAgents.size > 0) {
        session.pairedAgents = new Map(previous.pairedAgents);
      }
      this._failPending(previous.layoutUid, "session replaced");
      try {
        previous.socket.close(4000, "session replaced");
      } catch {
        /* socket may already be closed */
      }
    }
    this._sessions.set(session.layoutUid, session);
  };

  unregister = (layoutUid: string): void => {
    this._failPending(layoutUid, "session unregistered");
    this._sessions.delete(layoutUid);
  };

  /** Unregisters only if the registered socket is the given one (reconnect guard). */
  unregisterIfSocket = (layoutUid: string, socket: LiveSocket): void => {
    const session = this._sessions.get(layoutUid);
    if (session !== undefined && session.socket === socket) {
      this.unregister(layoutUid);
    }
  };

  get = (layoutUid: string): LayoutSession | null =>
    this._sessions.get(layoutUid) ?? null;

  touch = (layoutUid: string): void => {
    const session = this._sessions.get(layoutUid);
    if (session !== undefined) session.lastSeenAt = Date.now();
  };

  detach = (layoutUid: string): void => {
    this.unregister(layoutUid);
  };

  markPaired = (layoutUid: string, agent: PairedAgent): void => {
    const session = this._sessions.get(layoutUid);
    if (session !== undefined) session.pairedAgents.set(agent.agentKey, agent);
  };

  listByAgent = (companyUid: string, agentKey: string): LayoutSession[] => {
    const result: LayoutSession[] = [];
    for (const session of this._sessions.values()) {
      if (session.companyUid !== companyUid) continue;
      if (!session.pairedAgents.has(agentKey)) continue;
      result.push(session);
    }
    return result;
  };

  acceptState = (layoutUid: string, state: StateMessage): void => {
    const session = this._sessions.get(layoutUid);
    if (session === undefined) return;
    session.lastSeenAt = Date.now();
    if (state.revision >= session.revision) {
      session.revision = state.revision;
      session.mode = state.mode;
      session.selection = state.selection;
      session.focusedTextFrame = state.focusedTextFrame;
      session.activePage = state.activePage ?? null;
      if (state.summary !== undefined) {
        session.summary = state.summary as DocumentSummary;
      }
    }
  };

  acceptResponse = (layoutUid: string, res: ResMessage): void => {
    this.touch(layoutUid);
    const pending = this._pending.get(res.id);
    if (pending === undefined || pending.layoutUid !== layoutUid) return;
    clearTimeout(pending.timer);
    this._pending.delete(res.id);
    pending.resolve(res);
  };

  cancel = (layoutUid: string, id: string): void => {
    const session = this._sessions.get(layoutUid);
    if (session === undefined) return;
    const pending = this._pending.get(id);
    if (pending !== undefined && pending.layoutUid === layoutUid) {
      clearTimeout(pending.timer);
      this._pending.delete(id);
      pending.reject(
        new HttpError(499, "Client request cancelled", ErrorCode.CLIENT_TIMEOUT),
      );
    }
    this._send(session, { t: "cancel", id });
  };

  cancelCorrelated = (correlationKey: string): void => {
    for (const [id, pending] of this._pending) {
      if (pending.correlationKey !== correlationKey) continue;
      const session = this._sessions.get(pending.layoutUid);
      clearTimeout(pending.timer);
      this._pending.delete(id);
      pending.reject(
        new HttpError(499, "Client request cancelled", ErrorCode.CLIENT_TIMEOUT),
      );
      if (session !== undefined) {
        this._send(session, { t: "cancel", id });
      }
      return;
    }
  };

  request = async <T = unknown>(
    layoutUid: string,
    req: Omit<ReqMessage, "t" | "id">,
    options?: { correlationKey?: string },
  ): Promise<LiveRequestResult<T>> => {
    const session = this._sessions.get(layoutUid);
    if (session === undefined || session.socket.readyState !== WS_OPEN) {
      throw new HttpError(
        503,
        "Layout session is unavailable",
        ErrorCode.SESSION_UNAVAILABLE,
      );
    }

    const payloadHash = hashPayload(req);
    if (req.idempotencyKey !== undefined) {
      const cached = this._idempotency.get(
        `${layoutUid}:${req.idempotencyKey}`,
      );
      if (cached !== undefined) {
        if (cached.payloadHash !== payloadHash) {
          throw new HttpError(
            409,
            "Idempotency key reused with a different payload",
            ErrorCode.IDEMPOTENCY_CONFLICT,
          );
        }
        return cached.result as LiveRequestResult<T>;
      }
    }

    const id = randomUUID();
    const frame: ReqMessage = { ...req, t: "req", id };

    const result = await new Promise<ResMessage>((resolve, reject) => {
      const timer = setTimeout(() => {
        this._pending.delete(id);
        reject(
          new HttpError(
            504,
            "Client did not respond in time",
            ErrorCode.CLIENT_TIMEOUT,
          ),
        );
      }, req.deadlineMs);
      timer.unref?.();
      this._pending.set(id, {
        layoutUid,
        resolve,
        reject,
        timer,
        ...(options?.correlationKey !== undefined && { correlationKey: options.correlationKey }),
      });
      try {
        this._send(session, frame);
      } catch (error) {
        clearTimeout(timer);
        this._pending.delete(id);
        reject(
          error instanceof Error
            ? error
            : new Error("Failed to send layout session request"),
        );
      }
    });

    this.touch(layoutUid);
    if (req.idempotencyKey !== undefined) {
      this._idempotency.set(`${layoutUid}:${req.idempotencyKey}`, {
        payloadHash,
        result,
      });
      this._trimIdempotencyCache();
    }
    return result as LiveRequestResult<T>;
  };

  private _send = (session: LayoutSession, frame: unknown): void => {
    session.socket.send(JSON.stringify(frame));
  };

  private _failPending = (layoutUid: string, reason: string): void => {
    for (const [id, pending] of this._pending) {
      if (pending.layoutUid !== layoutUid) continue;
      clearTimeout(pending.timer);
      this._pending.delete(id);
      pending.reject(
        new HttpError(
          503,
          `Layout session ended: ${reason}`,
          ErrorCode.SESSION_UNAVAILABLE,
        ),
      );
    }
  };

  private _trimIdempotencyCache = (): void => {
    while (this._idempotency.size > IDEMPOTENCY_CACHE_LIMIT) {
      const oldest = this._idempotency.keys().next();
      if (oldest.done === true) return;
      this._idempotency.delete(oldest.value);
    }
  };
}

/**
 * Stable hash of a request payload used to detect idempotency-key reuse.
 *
 * @param req - Request body without transport fields.
 * @returns Hex-encoded SHA-256 digest.
 */
const hashPayload = (req: Omit<ReqMessage, "t" | "id">): string =>
  createHash("sha256")
    .update(
      JSON.stringify({
        op: req.op,
        args: req.args,
        baseRevision: req.baseRevision ?? null,
      }),
    )
    .digest("hex");

/** Process-wide hub shared by the WS gateway and the MCP tool layer. */
export const layoutSessionHub: LayoutSessionHub = new InMemoryLayoutSessionHub();
