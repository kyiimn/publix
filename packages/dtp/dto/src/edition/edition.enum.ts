import { z } from "zod";

/** Edition lifecycle status. */
export const EDITION_STATUS = [
  "DRAFT",
  "IN_REVIEW",
  "APPROVED",
  "PUBLISHED",
  "ARCHIVED",
] as const;

/** Edition lifecycle status. */
export type EditionStatus = (typeof EDITION_STATUS)[number];

/** Zod schema for {@link EditionStatus}. */
export const editionStatusSchema = z.enum(EDITION_STATUS);

/** Reason an edition was forked from a parent edition. */
export const FORK_REASON = ["NEW", "REPRINT", "REVISION"] as const;

/** Reason an edition was forked from a parent edition. */
export type ForkReason = (typeof FORK_REASON)[number];

/** Zod schema for {@link ForkReason}. */
export const forkReasonSchema = z.enum(FORK_REASON);

/** Book binding type. */
export const BINDING_TYPE = ["PERFECT", "SADDLE_STITCH", "HARDCOVER"] as const;

/** Book binding type. */
export type BindingType = (typeof BINDING_TYPE)[number];

/** Zod schema for {@link BindingType}. */
export const bindingTypeSchema = z.enum(BINDING_TYPE);

/** Asynchronous output job status. */
export const OUTPUT_JOB_STATUS = [
  "QUEUED",
  "RUNNING",
  "COMPLETED",
  "FAILED",
  "CANCELLED",
] as const;

/** Asynchronous output job status. */
export type OutputJobStatus = (typeof OUTPUT_JOB_STATUS)[number];

/** Zod schema for {@link OutputJobStatus}. */
export const outputJobStatusSchema = z.enum(OUTPUT_JOB_STATUS);

/** Target type of an asynchronous output job. */
export const OUTPUT_JOB_TARGET_TYPE = ["BOOK", "DOCUMENT", "BOOK_PACKAGE"] as const;

/** Target type of an asynchronous output job. */
export type OutputJobTargetType = (typeof OUTPUT_JOB_TARGET_TYPE)[number];

/** Zod schema for {@link OutputJobTargetType}. */
export const outputJobTargetTypeSchema = z.enum(OUTPUT_JOB_TARGET_TYPE);
