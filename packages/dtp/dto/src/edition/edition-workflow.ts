import type {
  DtpRole,
} from "../role/role.enum.js";
import {
  EDITION_STATUS,
  type EditionStatus,
} from "./edition.enum.js";

/** Allowed edition status transitions. */
export const EDITION_STATUS_TRANSITIONS: Record<
  EditionStatus,
  readonly EditionStatus[]
> = {
  DRAFT: ["IN_REVIEW"],
  IN_REVIEW: ["DRAFT", "APPROVED"],
  APPROVED: ["DRAFT", "PUBLISHED"],
  PUBLISHED: ["ARCHIVED"],
  ARCHIVED: ["PUBLISHED"],
};

/** Actions that can be gated by edition status and role. */
export type EditionAction =
  | "VIEW"
  | "EDIT"
  | "REQUEST_REVIEW"
  | "COMMENT"
  | "REJECT"
  | "APPROVE"
  | "PUBLISH"
  | "ARCHIVE"
  | "RESTORE"
  | "FORK"
  | "FORCE_UNLOCK"
  | "EXPORT_PROOF"
  | "EXPORT_FINAL"
  | "EXPORT_RERUN";

type ActionRule = {
  action: EditionAction;
  statuses: readonly EditionStatus[];
};

const ALL_STATUSES: readonly EditionStatus[] = EDITION_STATUS;

const ROLE_ACTION_RULES: Record<DtpRole, readonly ActionRule[]> = {
  VIEWER: [{ action: "VIEW", statuses: ALL_STATUSES }],
  EDITOR: [
    { action: "VIEW", statuses: ALL_STATUSES },
    { action: "EDIT", statuses: ["DRAFT"] },
    { action: "REQUEST_REVIEW", statuses: ["DRAFT"] },
    { action: "COMMENT", statuses: ["DRAFT", "IN_REVIEW"] },
  ],
  REVIEWER: [
    { action: "VIEW", statuses: ALL_STATUSES },
    { action: "COMMENT", statuses: ["DRAFT", "IN_REVIEW"] },
    { action: "REJECT", statuses: ["IN_REVIEW"] },
  ],
  APPROVER: [
    { action: "VIEW", statuses: ALL_STATUSES },
    { action: "APPROVE", statuses: ["IN_REVIEW"] },
    { action: "PUBLISH", statuses: ["APPROVED"] },
    { action: "ARCHIVE", statuses: ["PUBLISHED"] },
    { action: "FORK", statuses: ["PUBLISHED", "ARCHIVED"] },
    { action: "RESTORE", statuses: ["ARCHIVED"] },
    { action: "REJECT", statuses: ["IN_REVIEW", "APPROVED"] },
    { action: "FORCE_UNLOCK", statuses: ALL_STATUSES },
  ],
  OUTPUT: [
    { action: "VIEW", statuses: ALL_STATUSES },
    { action: "EXPORT_PROOF", statuses: ["DRAFT", "IN_REVIEW"] },
    { action: "EXPORT_FINAL", statuses: ["APPROVED"] },
    { action: "EXPORT_RERUN", statuses: ["PUBLISHED"] },
  ],
  PLANNER: [
    { action: "VIEW", statuses: ALL_STATUSES },
    { action: "EDIT", statuses: ["DRAFT"] },
  ],
};

/**
 * Check whether a role may perform an action on an edition in the given status.
 *
 * @param role - Effective DTP content role.
 * @param action - Action to check.
 * @param status - Current edition status.
 * @returns `true` when the role's action/status rule permits the action.
 * @throws This function does not throw; unknown combinations return `false`.
 *
 * @example
 * ```ts
 * canPerformEditionAction('EDITOR', 'EDIT', 'DRAFT');          // true
 * canPerformEditionAction('EDITOR', 'EDIT', 'IN_REVIEW');     // false
 * canPerformEditionAction('APPROVER', 'FORK', 'PUBLISHED');   // true
 * ```
 */
export const canPerformEditionAction = (
  role: DtpRole,
  action: EditionAction,
  status: EditionStatus,
): boolean => {
  const rule = ROLE_ACTION_RULES[role].find((entry) => entry.action === action);
  return rule !== undefined && rule.statuses.includes(status);
};

/**
 * Check whether an edition is immutable (published or archived).
 *
 * @param status - Current edition status.
 * @returns `true` for `PUBLISHED` or `ARCHIVED`.
 * @throws This function does not throw.
 *
 * @example
 * ```ts
 * isEditionImmutable('PUBLISHED'); // true
 * isEditionImmutable('DRAFT');     // false
 * ```
 */
export const isEditionImmutable = (status: EditionStatus): boolean =>
  status === "PUBLISHED" || status === "ARCHIVED";

/**
 * Check whether an edition is editable (DRAFT only).
 *
 * @param status - Current edition status.
 * @returns `true` only for `DRAFT`.
 * @throws This function does not throw.
 *
 * @example
 * ```ts
 * isEditionEditable('DRAFT');     // true
 * isEditionEditable('IN_REVIEW'); // false
 * ```
 */
export const isEditionEditable = (status: EditionStatus): boolean =>
  status === "DRAFT";

/**
 * Check whether a status transition is allowed.
 *
 * @param from - Current edition status.
 * @param to - Target edition status.
 * @returns `true` when the transition exists in {@link EDITION_STATUS_TRANSITIONS}.
 * @throws This function does not throw; invalid transitions return `false`.
 *
 * @example
 * ```ts
 * canTransitionEditionStatus('DRAFT', 'IN_REVIEW');   // true
 * canTransitionEditionStatus('DRAFT', 'PUBLISHED');   // false
 * ```
 */
export const canTransitionEditionStatus = (
  from: EditionStatus,
  to: EditionStatus,
): boolean => EDITION_STATUS_TRANSITIONS[from].includes(to);
