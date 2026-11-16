import type { LayoutOp } from "./layout-op.schema.js";

/**
 * Result of applying a batch of layout ops in one client round trip.
 *
 * `historyId` identifies the single snapshot the client pushed for this batch
 * (D-17); agent undo ownership checks compare it against the top of history.
 */
export type ApplyResult = {
  revision: number;
  historyId: string;
  appliedOps: number;
  /** Inverse ops for audit/trace only — rollback is client history (D-17). */
  inverseOps: LayoutOp[];
  warnings: string[];
  /** Ids of elements created by this batch (engine-assigned). */
  createdIds: string[];
  /** Ids of elements removed by this batch. */
  deletedIds: string[];
};

/** Result of `layout.session.attach` after human approval (D-9). */
export type SessionAttachResult = {
  /** Client-issued, memory-only key; never persisted server-side. */
  sessionKey: string;
  scope: import("./live-session.schema.js").SessionScope;
};
