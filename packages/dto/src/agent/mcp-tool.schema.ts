import { z } from "zod";

/**
 * Product-neutral remote MCP tool envelopes and session tool input schemas.
 *
 * Shared by the CTS/DTP MCP servers (`@publix/layout-session` core) and their
 * product tool catalogs. Pure editor parameter schemas live in `tool-catalog.ts`
 * and are composed with these remote envelopes (`layoutUid`, `sessionKey`,
 * `baseRevision`, `idempotencyKey`, `intent`).
 *
 * @module @publix/dto
 */

/** Base requirement for every tool call: the client-issued session key. */
export const LayoutSessionEnvelopeSchema = z.object({
  sessionKey: z.string().min(1),
});

/** Preconditions shared by every writing tool. */
export const WriteEnvelopeSchema = LayoutSessionEnvelopeSchema.extend({
  baseRevision: z.number().int().nonnegative(),
  idempotencyKey: z.string().min(1),
  intent: z.string().min(1).max(200),
});

/** Remote MCP read envelope (`layoutUid` + `sessionKey`). */
export const RemoteReadEnvelopeSchema = LayoutSessionEnvelopeSchema.extend({
  layoutUid: z.string().min(1),
});

/** Remote MCP write envelope (`layoutUid` + `sessionKey` + `baseRevision` + `idempotencyKey` + `intent`). */
export const RemoteWriteEnvelopeSchema = WriteEnvelopeSchema.extend({
  layoutUid: z.string().min(1),
});

/** `layout.layouts.list` — no arguments; agent identity comes from auth. */
export const layoutLayoutsListSchema = z.object({});

/** `layout.session.attach` — first contact; no key exists yet. */
export const layoutSessionAttachSchema = z.object({
  layoutUid: z.string().min(1),
});

/** `layout.session.info` — remote read envelope. */
export const layoutSessionInfoSchema = RemoteReadEnvelopeSchema;

/** Parsed `layout.layouts.list` input. */
export type LayoutLayoutsListInput = z.infer<typeof layoutLayoutsListSchema>;

/** Parsed `layout.session.attach` input. */
export type LayoutSessionAttachInput = z.infer<typeof layoutSessionAttachSchema>;

/** Parsed `layout.session.info` input. */
export type LayoutSessionInfoInput = z.infer<typeof layoutSessionInfoSchema>;
