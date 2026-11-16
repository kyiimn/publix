import { z } from "zod";

/**
 * Id-addressed layout edit operations (D-5).
 *
 * Every op names its target explicitly. Selection- or focus-bound engine APIs
 * must never be driven from these ops directly; the client adapter resolves the
 * id and calls the engine setter.
 *
 * @example
 * ```typescript
 * import { LayoutOpSchema } from "@publix/dto";
 *
 * const op = LayoutOpSchema.parse({ op: "frame.move", id: "f1", left: 12, top: 40 });
 * ```
 */

/** Moves a frame to an absolute position (mm). */
export const FrameMoveOpSchema = z.object({
  op: z.literal("frame.move"),
  id: z.string().min(1),
  left: z.number(),
  top: z.number(),
});

/** Resizes a frame (mm). */
export const FrameResizeOpSchema = z.object({
  op: z.literal("frame.resize"),
  id: z.string().min(1),
  width: z.number().positive(),
  height: z.number().positive(),
});

/** Updates frame semantics; triggers `framePropertyChange` natively. */
export const FrameSetPropsOpSchema = z.object({
  op: z.literal("frame.setProps"),
  id: z.string().min(1),
  role: z.string().optional(),
  visible: z.boolean().optional(),
  lock: z.boolean().optional(),
  zIndex: z.number().int().min(0).max(90000).optional(),
  rotation: z.number().optional(),
  backgroundColor: z.string().optional(),
  backgroundOpacity: z.number().min(0).max(1).optional(),
  borderTopWidth: z.number().nonnegative().optional(),
  borderRightWidth: z.number().nonnegative().optional(),
  borderBottomWidth: z.number().nonnegative().optional(),
  borderLeftWidth: z.number().nonnegative().optional(),
  borderColor: z.string().optional(),
  borderStyle: z.enum(["solid", "dotted", "dashed"]).optional(),
  paddingTop: z.number().nonnegative().optional(),
  paddingRight: z.number().nonnegative().optional(),
  paddingBottom: z.number().nonnegative().optional(),
  paddingLeft: z.number().nonnegative().optional(),
  // Converts the frame's position mode via the engine's `convertPosition`,
  // recomputing left/top/width/height in the target unit system.
  convertPosition: z.enum(["static", "absolute"]).optional(),
});

/** Repositions frames relative to an anchor frame within a parent (id-based z reorder). */
export const FrameReorderOpSchema = z.object({
  op: z.literal("frame.reorder"),
  frameIds: z.array(z.string().min(1)).min(1),
  parentId: z.string().min(1),
  anchor: z.object({
    frameId: z.string().min(1),
    position: z.enum(["before", "after"]),
  }),
});

/** Creates/expands/collapses a cross-page span for a frame (document mode). */
export const FrameCrossPageOpSchema = z.object({
  op: z.literal("frame.crossPage"),
  frameIds: z.array(z.string().min(1)).min(1),
  crossPageCount: z.number().int().nonnegative().optional(),
  crossPageDestWidth: z.number().nonnegative().optional(),
  crossPageDestWidthMm: z.number().nonnegative().optional(),
  placement: z.enum(["front", "preserve"]).optional(),
});

/** Text-wrap padding around an image: uniform number or per-side millimetres. */
export const TextWrapOffsetSchema = z.union([
  z.number(),
  z.object({
    top: z.number().optional(),
    right: z.number().optional(),
    bottom: z.number().optional(),
    left: z.number().optional(),
  }),
]);

/**
 * Edits an image inside a frame: display rect, resolution, source URL, z-order,
 * text-wrap mode/offset, and object-fit. Target may be the image id or its
 * containing frame id. Image setters fire no EditManager event, so the batch
 * snapshot is the compensation.
 */
export const ImageSetPropsOpSchema = z.object({
  op: z.literal("image.setProps"),
  id: z.string().min(1),
  x: z.number().optional(),
  y: z.number().optional(),
  width: z.number().positive().optional(),
  height: z.number().positive().optional(),
  dpi: z.number().positive().optional(),
  url: z.string().optional(),
  zIndex: z.number().int().min(0).max(90000).optional(),
  textWrapMode: z.enum(["contour", "bounding-box", "none"]).optional(),
  textWrapOffset: TextWrapOffsetSchema.optional(),
  objectFit: z.enum(["cover", "fill", "contain", "none"]).optional(),
});

/**
 * Creates a frame under a page, frame, or table cell. `type` selects the content
 * attached to the new frame; `content` is that content model (text string,
 * image data, or table data).
 */
export const FrameCreateOpSchema = z.object({
  op: z.literal("frame.create"),
  parentId: z.string().min(1),
  type: z.enum(["frame", "text-frame", "image", "table"]).default("frame"),
  rect: z.object({
    left: z.number(),
    top: z.number(),
    width: z.number().positive(),
    height: z.number().positive(),
  }),
  position: z.enum(["static", "absolute"]).optional(),
  role: z.string().optional(),
  zIndex: z.number().int().min(0).max(90000).optional(),
  content: z.unknown().optional(),
});

/** Deletes a frame (destructive — always requires human approval, D-8). */
export const FrameDeleteOpSchema = z.object({
  op: z.literal("frame.delete"),
  id: z.string().min(1),
});

/** Replaces a page's own geometry and column settings. */
export const PageSetPropsOpSchema = z.object({
  op: z.literal("page.setProps"),
  id: z.string().min(1),
  width: z.number().positive().optional(),
  height: z.number().positive().optional(),
  columns: z
    .union([z.number().int().positive(), z.array(z.number().positive()).min(1)])
    .optional(),
  gap: z.union([z.number().nonnegative(), z.array(z.number().nonnegative())]).optional(),
  paddingTop: z.number().nonnegative().optional(),
  paddingRight: z.number().nonnegative().optional(),
  paddingBottom: z.number().nonnegative().optional(),
  paddingLeft: z.number().nonnegative().optional(),
  pageNumber: z.number().int().positive().optional(),
  pageStart: z.enum(["left", "right"]).optional(),
  spreadPages: z.number().int().positive().optional(),
});

/** Grid coordinate of a table cell (logical, accounting for spans). */
export const CellCoordSchema = z.object({
  row: z.number().int().nonnegative(),
  col: z.number().int().nonnegative(),
});

/** One table structural/content edit applied by table id. */
export const TableEditSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("row.insert"),
    index: z.number().int().nonnegative(),
    count: z.number().int().positive().max(20).optional(),
    height: z.number().positive().optional(),
  }),
  z.object({ kind: z.literal("row.delete"), index: z.number().int().nonnegative() }),
  z.object({
    kind: z.literal("column.insert"),
    index: z.number().int().nonnegative(),
    width: z.number().positive().optional(),
  }),
  z.object({ kind: z.literal("column.delete"), index: z.number().int().nonnegative() }),
  z.object({ kind: z.literal("cell.merge"), cellIds: z.array(z.string().min(1)).min(2) }),
  z.object({ kind: z.literal("cell.unmerge"), cellId: z.string().min(1) }),
  z.object({
    kind: z.literal("cell.setContent"),
    cellId: z.string().min(1),
    content: z.string(),
  }),
]);

/** Table edit addressed by table id + structural edit descriptor. */
export const TableEditOpSchema = z.object({
  op: z.literal("table.edit"),
  id: z.string().min(1),
  edit: TableEditSchema,
});

/** Links two text frames into a text-threading story (paragraph ids). */
export const ThreadLinkOpSchema = z.object({
  op: z.literal("thread.link"),
  sourceId: z.string().min(1),
  targetId: z.string().min(1),
  position: z.enum(["after", "before"]).optional(),
  force: z.boolean().optional(),
});

/** Unlinks text frames from their threading story (paragraph ids). */
export const ThreadUnlinkOpSchema = z.object({
  op: z.literal("thread.unlink"),
  frameIds: z.array(z.string().min(1)).min(1),
});

/** Splits a threading story at the given paragraph. */
export const ThreadSplitOpSchema = z.object({
  op: z.literal("thread.split"),
  id: z.string().min(1),
  at: z.enum(["before", "after"]).default("after"),
});

/** Creates a lockup from explicit frame ids (document mode only). */
export const LockupCreateOpSchema = z.object({
  op: z.literal("lockup.create"),
  frameIds: z.array(z.string().min(1)).min(2),
});

/** Disbands a lockup by id, or by resolving it from member frame ids. */
export const LockupDisbandOpSchema = z.object({
  op: z.literal("lockup.disband"),
  frameIds: z.array(z.string().min(1)).default([]),
  lockupId: z.string().min(1).optional(),
});

/**
 * Replaces a text frame's whole content model (D-11). `content` is the
 * `TextContentModel` shape from the engine; the client injects it and then
 * calls `notifyTextChange` because the setter fires no event.
 */
export const TextReplaceOpSchema = z.object({
  op: z.literal("text.replace"),
  id: z.string().min(1),
  content: z.unknown(),
});

/** Text style changes ride the same whole-content re-injection path (D-11). */
export const TextStyleOpSchema = z.object({
  op: z.literal("text.style"),
  id: z.string().min(1),
  content: z.unknown(),
});

/**
 * Edits the text frame's internal column grid — same format as
 * `PageData.columns`/`gap` — applied via the `textFrame.data` setter. The setter
 * fires no event, so the client adapter calls `notifyTextChange`.
 */
export const TextSetPropsOpSchema = z.object({
  op: z.literal("text.setProps"),
  id: z.string().min(1),
  column: z
    .union([z.number().int().positive(), z.array(z.number().positive()).min(1)])
    .optional(),
  gap: z.union([z.number().nonnegative(), z.array(z.number().nonnegative())]).optional(),
});

/** Any layout op accepted by `cmd.apply`. */
export const LayoutOpSchema = z.discriminatedUnion("op", [
  FrameMoveOpSchema,
  FrameResizeOpSchema,
  FrameSetPropsOpSchema,
  FrameReorderOpSchema,
  FrameCrossPageOpSchema,
  ImageSetPropsOpSchema,
  FrameCreateOpSchema,
  FrameDeleteOpSchema,
  PageSetPropsOpSchema,
  TableEditOpSchema,
  ThreadLinkOpSchema,
  ThreadUnlinkOpSchema,
  ThreadSplitOpSchema,
  LockupCreateOpSchema,
  LockupDisbandOpSchema,
  TextReplaceOpSchema,
  TextStyleOpSchema,
  TextSetPropsOpSchema,
]);

/** Parsed layout op. */
export type LayoutOp = z.infer<typeof LayoutOpSchema>;

/**
 * Returns every id a layout op addresses, in a stable, deterministic order.
 *
 * Used by the client adapter and audit layer to resolve the set of engine
 * elements an op touches without re-implementing per-op field access. The
 * returned array is freshly allocated and safe to mutate by callers.
 *
 * @param op - The parsed layout op to resolve ids from.
 * @returns The ids addressed by the op; an empty array for an unknown op.
 * @example
 * ```typescript
 * import { layoutOpTargetIds } from "@publix/dto";
 *
 * layoutOpTargetIds({ op: "frame.move", id: "f1", left: 12, top: 40 });
 * // => ["f1"]
 *
 * layoutOpTargetIds({ op: "thread.link", sourceId: "a", targetId: "b" });
 * // => ["a", "b"]
 *
 * layoutOpTargetIds({
 *   op: "frame.reorder",
 *   frameIds: ["f1", "f2"],
 *   parentId: "p1",
 *   anchor: { frameId: "f0", position: "before" },
 * });
 * // => ["f1", "f2", "f0"]
 * ```
 */
export function layoutOpTargetIds(op: LayoutOp): string[] {
  switch (op.op) {
    case "frame.create":
      return [op.parentId];
    case "thread.link":
      return [op.sourceId, op.targetId];
    case "thread.unlink":
    case "lockup.create":
    case "lockup.disband":
    case "frame.crossPage":
      return [...op.frameIds];
    case "frame.reorder":
      return [...op.frameIds, op.anchor.frameId];
    case "frame.move":
    case "frame.resize":
    case "frame.setProps":
    case "frame.delete":
    case "image.setProps":
    case "page.setProps":
    case "table.edit":
    case "text.replace":
    case "text.style":
    case "text.setProps":
    case "thread.split":
      return [op.id];
    default: {
      // Exhaustiveness guard: if the union grows, `op` is no longer `never`
      // and TypeScript fails here, forcing this switch to stay in sync.
      const _exhaustive: never = op;
      void _exhaustive;
      return [];
    }
  }
}
/** Parsed `frame.move` op. */
export type FrameMoveOp = z.infer<typeof FrameMoveOpSchema>;
/** Parsed `frame.resize` op. */
export type FrameResizeOp = z.infer<typeof FrameResizeOpSchema>;
/** Parsed `frame.setProps` op. */
export type FrameSetPropsOp = z.infer<typeof FrameSetPropsOpSchema>;
/** Parsed `frame.reorder` op. */
export type FrameReorderOp = z.infer<typeof FrameReorderOpSchema>;
/** Parsed `frame.crossPage` op. */
export type FrameCrossPageOp = z.infer<typeof FrameCrossPageOpSchema>;
/** Parsed image text-wrap offset. */
export type TextWrapOffset = z.infer<typeof TextWrapOffsetSchema>;
/** Parsed `image.setProps` op. */
export type ImageSetPropsOp = z.infer<typeof ImageSetPropsOpSchema>;
/** Parsed `frame.create` op. */
export type FrameCreateOp = z.infer<typeof FrameCreateOpSchema>;
/** Parsed `frame.delete` op. */
export type FrameDeleteOp = z.infer<typeof FrameDeleteOpSchema>;
/** Parsed `page.setProps` op. */
export type PageSetPropsOp = z.infer<typeof PageSetPropsOpSchema>;
/** Parsed table cell coordinate. */
export type CellCoord = z.infer<typeof CellCoordSchema>;
/** Parsed table edit descriptor. */
export type TableEdit = z.infer<typeof TableEditSchema>;
/** Parsed `table.edit` op. */
export type TableEditOp = z.infer<typeof TableEditOpSchema>;
/** Parsed `thread.link` op. */
export type ThreadLinkOp = z.infer<typeof ThreadLinkOpSchema>;
/** Parsed `thread.unlink` op. */
export type ThreadUnlinkOp = z.infer<typeof ThreadUnlinkOpSchema>;
/** Parsed `thread.split` op. */
export type ThreadSplitOp = z.infer<typeof ThreadSplitOpSchema>;
/** Parsed `lockup.create` op. */
export type LockupCreateOp = z.infer<typeof LockupCreateOpSchema>;
/** Parsed `lockup.disband` op. */
export type LockupDisbandOp = z.infer<typeof LockupDisbandOpSchema>;
/** Parsed `text.replace` op. */
export type TextReplaceOp = z.infer<typeof TextReplaceOpSchema>;
/** Parsed `text.style` op. */
export type TextStyleOp = z.infer<typeof TextStyleOpSchema>;
/** Parsed `text.setProps` op. */
export type TextSetPropsOp = z.infer<typeof TextSetPropsOpSchema>;

/** Ops that require explicit human approval regardless of mode (D-8). */
export const DESTRUCTIVE_OPS = [
  "frame.delete",
  "press",
  "copy",
  "requestSave",
] as const;

/** Union of destructive operation names. */
export type DestructiveOp = (typeof DESTRUCTIVE_OPS)[number];

/** Read-scope selector for `doc.get`. */
export const DocGetScopeSchema = z.enum(["frame", "text", "page", "document"]);

/** Read-scope selector value. */
export type DocGetScope = z.infer<typeof DocGetScopeSchema>;

/** Arguments of a `doc.get` request. */
export const DocGetArgsSchema = z.object({
  scope: DocGetScopeSchema,
  id: z.string().min(1).optional(),
});

/** Parsed `doc.get` arguments. */
export type DocGetArgs = z.infer<typeof DocGetArgsSchema>;
