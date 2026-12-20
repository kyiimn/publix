import { z } from "zod";
import { BookOpSchema } from "./book-op.schema.js";

/**
 * Layout session WebSocket protocol shared by API gateways (`apps/cts/api`,
 * `apps/dtp/api`) and editor client hosts (`apps/cts/layout`, `apps/dtp/layout`).
 *
 * The protocol is request/response correlated by server-issued `id` values.
 * Both directions are declared here so the server can validate client frames
 * and the client can validate server frames using the same contract.
 *
 * Direction map:
 * - client → server: `hello`, `state`, `res`, `ping`
 * - server → client: `req`, `proposal`, `revoke`, `pong`, `cancel`
 *
 * @example
 * ```typescript
 * import { ClientMessageSchema, type ReqMessage } from "@publix/dto";
 *
 * const parsed = ClientMessageSchema.safeParse(rawFrame);
 * if (parsed.success && parsed.data.t === "hello") {
 *   logger.log(parsed.data.layoutUid, parsed.data.revision);
 * }
 * ```
 */

/** Operations the server may request over the layout session channel. */
export const LAYOUT_SESSION_OPS = [
  "doc.get",
  "thread.get",
  "cmd.apply",
  "book.apply",
  "session.attach",
  "session.detach",
  "session.ping",
  "undo",
] as const;

/** Union of layout session operation names. */
export type LayoutSessionOp = (typeof LAYOUT_SESSION_OPS)[number];

/** Arguments for the `book.apply` session op (book manifest / pipeline operations). */
export const BookApplyArgsSchema = z.object({
  sessionKey: z.string().min(1),
  intent: z.string().min(1),
  bookUid: z.string().uuid(),
  ops: z.array(BookOpSchema).min(1),
  baseRevision: z.number().int().min(1),
  idempotencyKey: z.string().min(1),
});

/** Parsed `book.apply` arguments. */
export type BookApplyArgs = z.infer<typeof BookApplyArgsSchema>;

/** Result payload returned by `book.apply` when the book ops were applied. */
export type BookApplyResult = {
  ok: true;
  bookVersion: number;
  changedDocumentIds: string[];
};

/** Access scope granted by a human at pairing time (D-15). */
export const LayoutSessionScopeSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("document") }),
  z.object({ kind: z.literal("pages"), pageIds: z.array(z.string().min(1)).min(1) }),
  z.object({ kind: z.literal("frames"), frameIds: z.array(z.string().min(1)).min(1) }),
]);

/** Scope bound to the client-issued session key. */
export type LayoutSessionScope = z.infer<typeof LayoutSessionScopeSchema>;

/**
 * First frame after (re)connect. Carries the client-owned revision and the
 * current document summary so the server can serve reads without a round trip.
 */
export const HelloMessageSchema = z.object({
  t: z.literal("hello"),
  layoutUid: z.string().min(1),
  revision: z.number().int().nonnegative(),
  summary: z.unknown(),
});

/** Incremental editor state (mode, selection, focus) pushed on change. */
export const StateMessageSchema = z.object({
  t: z.literal("state"),
  revision: z.number().int().nonnegative(),
  mode: z.string(),
  selection: z.array(z.string()),
  focusedTextFrame: z.string().nullable(),
  /** Active page id of the editor, pushed with state frames; consumed by layout.session.info. */
  activePage: z.string().nullable().optional(),
  /** Patched document summary; omitted when only mode/selection changed. */
  summary: z.unknown().optional(),
});

/** Client response to a server `req`, correlated by `id`. */
export const ResMessageSchema = z.object({
  t: z.literal("res"),
  id: z.string().min(1),
  ok: z.boolean(),
  revision: z.number().int().nonnegative().optional(),
  code: z.string().optional(),
  /** 사람이 읽을 실패 메시지 (클라이언트가 선택적으로 채움) */
  message: z.string().optional(),
  /** 구조화된 실패 상세 — ROLE_REQUIRED/CONTENT_CONFLICT 등의 안내 */
  details: z.unknown().optional(),
  data: z.unknown().optional(),
});

/** Client keep-alive. */
export const PingMessageSchema = z.object({ t: z.literal("ping") });

/**
 * Any frame the client sends to the server.
 *
 * @example
 * ```typescript
 * const frame = ClientMessageSchema.parse({
 *   t: "hello",
 *   layoutUid: "layout-1",
 *   revision: 0,
 *   summary: { pages: [] },
 * });
 * ```
 */
export const ClientMessageSchema = z.discriminatedUnion("t", [
  HelloMessageSchema,
  StateMessageSchema,
  ResMessageSchema,
  PingMessageSchema,
]);

/** Parsed client frame. */
export type ClientMessage = z.infer<typeof ClientMessageSchema>;
/** Parsed `hello` frame. */
export type HelloMessage = z.infer<typeof HelloMessageSchema>;
/**
 * Parsed `state` frame.
 *
 * `activePage` is the active page id of the editor, pushed with state frames
 * and consumed by `layout.session.info`; it may be `null` (no active page) or
 * omitted on frames that do not carry it.
 */
export type StateMessage = z.infer<typeof StateMessageSchema>;
/** Parsed `res` frame. */
export type ResMessage = z.infer<typeof ResMessageSchema>;

/**
 * Server request to the client. `baseRevision` is required for `cmd.apply`;
 * `idempotencyKey` lets the client replay a prior result instead of re-applying.
 */
export const ReqMessageSchema = z.object({
  t: z.literal("req"),
  id: z.string().min(1),
  op: z.enum(LAYOUT_SESSION_OPS),
  args: z.record(z.string(), z.unknown()),
  baseRevision: z.number().int().nonnegative().optional(),
  idempotencyKey: z.string().optional(),
  deadlineMs: z.number().int().positive(),
});

/** Destructive-operation approval request (D-8). */
export const ProposalMessageSchema = z.object({
  t: z.literal("proposal"),
  id: z.string().min(1),
  ops: z.array(z.unknown()),
  intent: z.string(),
  requiresApproval: z.literal(true),
});

/** Server-initiated session termination notice. */
export const RevokeMessageSchema = z.object({
  t: z.literal("revoke"),
  reason: z.string(),
});

/** Server keep-alive reply. */
export const PongMessageSchema = z.object({ t: z.literal("pong") });

/** Server notice that a pending `req` was cancelled (`notifications/cancelled`). */
export const CancelMessageSchema = z.object({
  t: z.literal("cancel"),
  id: z.string().min(1),
});

/**
 * Any frame the server sends to the client.
 *
 * @example
 * ```typescript
 * const frame = ServerMessageSchema.parse(raw);
 * if (frame.t === "req" && frame.op === "cmd.apply") {
 *   // frame.baseRevision is optional at the schema level, required by contract
 * }
 * ```
 */
export const ServerMessageSchema = z.discriminatedUnion("t", [
  ReqMessageSchema,
  ProposalMessageSchema,
  RevokeMessageSchema,
  PongMessageSchema,
  CancelMessageSchema,
]);

/** Parsed server frame. */
export type ServerMessage = z.infer<typeof ServerMessageSchema>;
/** Parsed `req` frame. */
export type ReqMessage = z.infer<typeof ReqMessageSchema>;
/** Parsed `proposal` frame. */
export type ProposalMessage = z.infer<typeof ProposalMessageSchema>;
/** Parsed `revoke` frame. */
export type RevokeMessage = z.infer<typeof RevokeMessageSchema>;
/** Parsed `cancel` frame. */
export type CancelMessage = z.infer<typeof CancelMessageSchema>;
