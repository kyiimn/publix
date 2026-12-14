import type { LayoutOp } from "./layout-op.schema.js";
import type { LayoutSessionScope } from "./layout-session.schema.js";

/**
 * Result of applying a batch of layout ops in one client round trip.
 *
 * `historyId` identifies the single snapshot the client pushed for this batch
 * (D-17); agent undo ownership checks compare it against the top of history.
 * `null` means the batch changed nothing, so no undo snapshot was pushed —
 * agents must not treat it as an undo anchor; rollback is always the client
 * history (D-17).
 */
export type ApplyResult = {
  revision: number;
  historyId: string | null;
  appliedOps: number;
  /** Executable compensation ops when expressible (patch/re-delete family); batch re-submit reverts them. Client history rollback remains authoritative (D-17). */
  inverseOps: LayoutOp[];
  warnings: string[];
  /** Ids of elements created by this batch (engine-assigned). */
  createdIds: string[];
  /** Ids of elements removed by this batch. */
  deletedIds: string[];
};

/** Result of `layout.session.attach` after human approval (D-9). */
export type LayoutSessionAttachResult = {
  /** Client-issued, memory-only key; never persisted server-side. */
  sessionKey: string;
  scope: LayoutSessionScope;
};
