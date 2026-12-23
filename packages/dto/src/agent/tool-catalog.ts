import { z } from "zod";
import { DEFAULT_CHAR_RECT_RANGE, MAX_CHAR_RECT_RANGE } from "./limits.js";
import {
  FrameCreateOpSchema,
  FrameCrossPageOpSchema,
  FrameDeleteOpSchema,
  FrameMoveOpSchema,
  FrameReorderOpSchema,
  FrameResizeOpSchema,
  FrameSetPropsOpSchema,
  FrameAlignOpSchema,
  FrameDistributeOpSchema,
  ImageSetPropsOpSchema,
  LayoutOpSchema,
  LockupCreateOpSchema,
  LockupDisbandOpSchema,
  MasterApplyOpSchema,
  MasterConnectPrimaryTextFlowOpSchema,
  MasterDetachOpSchema,
  MasterOverrideAllOpSchema,
  MasterOverrideOpSchema,
  MasterReapplyLayoutOpSchema,
  PageSetPropsOpSchema,
  PageAddOpSchema,
  PageSetSectionOpSchema,
  AnchorInsertOpSchema,
  XrefInsertParamsBaseSchema,
  IndexAddMarkerParamsBaseSchema,
  XrefUpdateAllOpSchema,
  TocGenerateOpSchema,
  TocUpdateOpSchema,
  TocSetStyleOpSchema,
  IndexAddMarkerOpSchema,
  IndexGenerateOpSchema,
  FootnoteInsertOpSchema,
  FootnoteSetOptionsOpSchema,
  EndnoteInsertOpSchema,
  EndnoteSetOptionsOpSchema,
  NoteConvertOpSchema,
  AnchorRemoveOpSchema,
  XrefRemoveOpSchema,
  FootnoteRemoveOpSchema,
  EndnoteRemoveOpSchema,
  FootnoteSetContentOpSchema,
  EndnoteSetContentOpSchema,
  IndexRemoveMarkerOpSchema,
  TocDeleteStyleOpSchema,
  XrefDeleteFormatOpSchema,
  TableEditOpSchema,
  TableSplitOpSchema,
  TableThreadOpSchema,
  TextReplaceOpSchema,
  TextSetPropsOpSchema,
  TextStyleOpSchema,
  ThreadLinkOpSchema,
  ThreadSplitOpSchema,
  ThreadUnlinkOpSchema,
  type LayoutOp,
} from "./layout-op.schema.js";

/**
 * Declarative, product-neutral catalog of layout editor agent tools.
 *
 * This module is the single source of truth for tool names, descriptions,
 * annotations, pure parameter schemas (without transport envelopes), and
 * declarative validation/audit rules shared by:
 * - Remote MCP server adapters (e.g. `apps/cts/api`, composing remote envelopes)
 * - In-browser WebMCP adapters (`@publix/layout-editor` via `navigator.modelContext`)
 * - Serializable JSON tool manifests (`exportToolCatalogManifest`)
 */

/** MCP / WebMCP tool behavioral hints. */
export type ToolAnnotationSpec = {
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
};

/** Declarative pre-execution validation rules (serializable, no callback functions). */
export type ToolValidationRule =
  | { kind: "atLeastOne"; fields: readonly string[]; message: string }
  | { kind: "exactlyOne"; fields: readonly [string, string]; message: string }
  | {
      kind: "intRange";
      startField: string;
      endField: string;
      defaultSpan: number;
      maxSpan: number;
    };

/** Declarative audit text-preview extraction rules for write tools. */
export type AuditPreviewRule =
  | { kind: "field"; field: string }
  | { kind: "tableCellContent" }
  | { kind: "batchTextOp" };

/** Optional feature gate matching `LayoutEditorFeatures` keys. */
export type EditorFeatureFlag =
  | "pages"
  | "masterPages"
  | "crossPageSpan"
  | "bleed"
  | "alignAndDistribute"
  | "tableAutoGrowAndSplit"
  | "crossReferences"
  | "toc"
  | "index"
  | "footnotes";

type BaseToolSpec = {
  name: string;
  description: string;
  paramsSchema: z.ZodObject<z.ZodRawShape>;
  annotations?: ToolAnnotationSpec;
  validation?: ToolValidationRule;
  featureGate?: EditorFeatureFlag;
};

/** Tool spec that maps 1:1 to a `LayoutOp` dispatched through `cmd.apply`. */
export type EditorOpToolSpec = BaseToolSpec & {
  kind: "op";
  op: LayoutOp["op"];
  auditPreview?: AuditPreviewRule;
};

/** Tool spec that queries live editor state through `doc.get`. */
export type EditorDocGetToolSpec = BaseToolSpec & {
  kind: "doc.get";
  scope: "frame" | "text" | "text.chars" | "page" | "space";
  idFields: readonly string[];
  annotations: { readOnlyHint: true };
};

/** Tool spec for document summary, thread graph, atomic batch apply, or agent undo. */
export type EditorControlToolSpec = BaseToolSpec & {
  kind: "summary" | "thread.get" | "batch" | "undo";
  idField?: string;
  auditPreview?: AuditPreviewRule;
};

/** Tool spec for editor resource lookup (`fonts`, `colors`, `styles`, `units`). */
export type EditorResourceToolSpec = BaseToolSpec & {
  kind: "resource";
  resource: "fonts" | "colors" | "styles" | "units";
  annotations: { readOnlyHint: true };
};

/** Any product-neutral editor tool specification in the catalog. */
export type EditorToolSpec =
  | EditorOpToolSpec
  | EditorDocGetToolSpec
  | EditorControlToolSpec;

/** Any tool specification including editor resource queries. */
export type AnyEditorCatalogSpec = EditorToolSpec | EditorResourceToolSpec | EditorGuideToolSpec;

/** Sections available through `layout.guide.get`. */
export const GuideSectionSchema = z.enum([
  "overview",
  "data-model",
  "editing-guide",
  "design-guide",
  "field-reference",
]);

/** Parsed guide section identifier. */
export type LayoutGuideSection = z.infer<typeof GuideSectionSchema>;

/** Input schema for `layout.guide.get`. */
export const LayoutGuideGetParamsSchema = z.object({
  section: GuideSectionSchema.default("overview"),
});

/** Tool spec for reading the WebMCP agent skill / reference guide. */
export type EditorGuideToolSpec = BaseToolSpec & {
  kind: "guide";
  annotations: { readOnlyHint: true };
};

/**
 * WebMCP guide tool spec — exposes the domain skill and reference docs to
 * browser agents that cannot access local `SKILL.md` files or MCP resources.
 */
export const LAYOUT_GUIDE_TOOL_SPEC: EditorGuideToolSpec = {
  name: "layout.guide.get",
  description:
    "REQUIRED FIRST STEP before any layout editing. Read the layout editor domain skill & rules " +
    "(지면 편집·신문 조판·오버셋 해소·기사/사진 배치·좌표계 static/absolute 규칙). " +
    "Call with section='overview' first, then 'editing-guide', 'design-guide', 'data-model', or 'field-reference' as needed.",
  kind: "guide",
  paramsSchema: LayoutGuideGetParamsSchema,
  annotations: { readOnlyHint: true },
};

/**
 * WebMCP write envelope attached to in-browser write tools.
 *
 * `layoutUid`, `sessionKey`, and `idempotencyKey` are omitted because WebMCP
 * executes directly inside the active editor tab; `baseRevision` is optional
 * and enforced when supplied.
 */
export const WebMcpWriteEnvelopeSchema = z.object({
  intent: z.string().min(1).max(200),
  baseRevision: z.number().int().nonnegative().optional(),
});

// ── Pure parameter schemas (envelope-free) ───────────────────────────────────

export const FrameMoveParamsSchema = FrameMoveOpSchema.omit({ op: true });
export const FrameResizeParamsSchema = FrameResizeOpSchema.omit({ op: true });
export const FrameSetPropsParamsSchema = FrameSetPropsOpSchema.omit({ op: true });
export const FrameReorderParamsSchema = FrameReorderOpSchema.omit({ op: true });
export const FrameCrossPageParamsSchema = FrameCrossPageOpSchema.omit({ op: true });
export const FrameAlignParamsSchema = FrameAlignOpSchema.omit({ op: true });
export const FrameDistributeParamsSchema = FrameDistributeOpSchema.omit({ op: true });
export const FrameCreateParamsSchema = FrameCreateOpSchema.omit({ op: true });
export const FrameDeleteParamsSchema = FrameDeleteOpSchema.omit({ op: true });
export const ImageSetPropsParamsSchema = ImageSetPropsOpSchema.omit({ op: true });
export const PageSetPropsParamsSchema = PageSetPropsOpSchema.omit({ op: true });
export const TextReplaceParamsSchema = TextReplaceOpSchema.omit({ op: true });
export const TextStyleParamsSchema = TextStyleOpSchema.omit({ op: true });
export const TextSetPropsParamsSchema = TextSetPropsOpSchema.omit({ op: true });
export const TableEditParamsSchema = TableEditOpSchema.omit({ op: true });
export const TableThreadParamsSchema = TableThreadOpSchema.omit({ op: true });
export const TableSplitParamsSchema = TableSplitOpSchema.omit({ op: true });
export const ThreadLinkParamsSchema = ThreadLinkOpSchema.omit({ op: true });
export const ThreadUnlinkParamsSchema = ThreadUnlinkOpSchema.omit({ op: true });
export const ThreadSplitParamsSchema = ThreadSplitOpSchema.omit({ op: true });
export const LockupCreateParamsSchema = LockupCreateOpSchema.omit({ op: true });
export const LockupDisbandParamsSchema = LockupDisbandOpSchema.omit({ op: true });
export const MasterApplyParamsSchema = MasterApplyOpSchema.omit({ op: true });
export const MasterOverrideParamsSchema = MasterOverrideOpSchema.omit({ op: true });
export const MasterOverrideAllParamsSchema = MasterOverrideAllOpSchema.omit({ op: true });
export const MasterDetachParamsSchema = MasterDetachOpSchema.omit({ op: true });
export const MasterReapplyLayoutParamsSchema = MasterReapplyLayoutOpSchema.omit({ op: true });
export const MasterConnectPrimaryTextFlowParamsSchema = MasterConnectPrimaryTextFlowOpSchema.omit({ op: true });
export const PageSetSectionParamsSchema = PageSetSectionOpSchema.omit({ op: true });
export const PageAddParamsSchema = PageAddOpSchema.omit({ op: true });
export const AnchorInsertParamsSchema = AnchorInsertOpSchema.omit({ op: true });
export const XrefInsertParamsSchema = XrefInsertParamsBaseSchema;
export const XrefUpdateAllParamsSchema = XrefUpdateAllOpSchema.omit({ op: true });
export const TocGenerateParamsSchema = TocGenerateOpSchema.omit({ op: true });
export const TocUpdateParamsSchema = TocUpdateOpSchema.omit({ op: true });
export const TocSetStyleParamsSchema = TocSetStyleOpSchema.omit({ op: true });
export const IndexAddMarkerParamsSchema = IndexAddMarkerParamsBaseSchema;
export const IndexGenerateParamsSchema = IndexGenerateOpSchema.omit({ op: true });
export const FootnoteInsertParamsSchema = FootnoteInsertOpSchema.omit({ op: true });
export const FootnoteSetOptionsParamsSchema = FootnoteSetOptionsOpSchema.omit({ op: true });
export const EndnoteInsertParamsSchema = EndnoteInsertOpSchema.omit({ op: true });
export const EndnoteSetOptionsParamsSchema = EndnoteSetOptionsOpSchema.omit({ op: true });
export const NoteConvertParamsSchema = NoteConvertOpSchema.omit({ op: true });
export const AnchorRemoveParamsSchema = AnchorRemoveOpSchema.omit({ op: true });
export const XrefRemoveParamsSchema = XrefRemoveOpSchema.omit({ op: true });
export const FootnoteRemoveParamsSchema = FootnoteRemoveOpSchema.omit({ op: true });
export const EndnoteRemoveParamsSchema = EndnoteRemoveOpSchema.omit({ op: true });
export const FootnoteSetContentParamsSchema = FootnoteSetContentOpSchema.omit({ op: true });
export const EndnoteSetContentParamsSchema = EndnoteSetContentOpSchema.omit({ op: true });
export const IndexRemoveMarkerParamsSchema = IndexRemoveMarkerOpSchema.omit({ op: true });
export const TocDeleteStyleParamsSchema = TocDeleteStyleOpSchema.omit({ op: true });
export const XrefDeleteFormatParamsSchema = XrefDeleteFormatOpSchema.omit({ op: true });

export const BatchApplyParamsSchema = z.object({
  ops: z.array(LayoutOpSchema).min(1),
});

export const UndoParamsSchema = z.object({
  historyId: z.string().min(1).optional(),
});

export const DocumentSummaryParamsSchema = z.object({});

export const FrameIdParamsSchema = z.object({
  frameId: z.string().min(1),
});

export const PageIdParamsSchema = z.object({
  pageId: z.string().min(1),
});

export const TextCharRectsParamsSchema = z.object({
  frameId: z.string().min(1),
  start: z.number().int().nonnegative().optional(),
  end: z.number().int().positive().optional(),
});

export const SpaceScanParamsSchema = z.object({
  pageId: z.string().min(1).optional(),
  frameId: z.string().min(1).optional(),
});

export const EmptyParamsSchema = z.object({});

export const StylesListParamsSchema = z.object({
  styleType: z.enum(["PARAGRAPH", "CHARACTER"]).optional(),
});

/**
 * Product-neutral editor tools (62 tool specs in `EDITOR_TOOL_SPECS`).
 *
 * Consumed directly by the API MCP catalog adapter (with remote envelopes) and
 * by `@publix/layout-editor` WebMCP bridge (in-browser).
 */
export const EDITOR_TOOL_SPECS: readonly EditorToolSpec[] = [
  // ── Frame / Image writes ──────────────────────────────────────────────────
  {
    name: "layout.image.setProps",
    description:
      "Edit an image (by image or frame id): display rect, dpi, url, z-order, text-wrap mode/offset, object-fit.",
    kind: "op",
    op: "image.setProps",
    paramsSchema: ImageSetPropsParamsSchema,
  },
  {
    name: "layout.frame.move",
    description:
      "Move a frame to an absolute position (mm). Requires baseRevision. " +
      "Check position (static=col/line vs absolute=mm) via frame.get first; never edit header/ad/locked frames.",
    kind: "op",
    op: "frame.move",
    paramsSchema: FrameMoveParamsSchema,
  },
  {
    name: "layout.frame.resize",
    description:
      "Resize a frame (mm). Requires baseRevision. " +
      "Check position (static vs absolute) via frame.get first; never edit header/ad/locked frames.",
    kind: "op",
    op: "frame.resize",
    paramsSchema: FrameResizeParamsSchema,
  },
  {
    name: "layout.frame.setProps",
    description:
      "Update frame role/visibility/lock/zIndex/rotation/background/opacity/borders/border color+style/padding, " +
      "모서리 둥글기(borderRadius), shape(사각형/원·타원/직선), lineStyle(선 굵기·색상·모양·끝 처리·화살표), or convert position mode. " +
      "Requires baseRevision. Never edit header/ad/locked frames.",
    kind: "op",
    op: "frame.setProps",
    paramsSchema: FrameSetPropsParamsSchema,
  },
  {
    name: "layout.frame.reorder",
    description: "Reposition frames relative to an anchor within a parent (id-based z reorder).",
    kind: "op",
    op: "frame.reorder",
    paramsSchema: FrameReorderParamsSchema,
  },
  {
    name: "layout.frame.crossPage",
    description: "Create/expand/collapse a cross-page span for a frame (document mode).",
    kind: "op",
    op: "frame.crossPage",
    paramsSchema: FrameCrossPageParamsSchema,
    featureGate: "crossPageSpan",
  },
  {
    name: "layout.frame.align",
    description:
      "Align multiple frames by edge/center against a reference (auto/selection/key-object/margin/page/spread).",
    kind: "op",
    op: "frame.align",
    paramsSchema: FrameAlignParamsSchema,
    featureGate: "alignAndDistribute",
  },
  {
    name: "layout.frame.distribute",
    description:
      "Distribute multiple frames by edge/center/spacing, optionally with a fixed mm spacing.",
    kind: "op",
    op: "frame.distribute",
    paramsSchema: FrameDistributeParamsSchema,
    featureGate: "alignAndDistribute",
  },
  {
    name: "layout.frame.create",
    description:
      "Create a frame (with optional opacity/shape/borderRadius/lineStyle) under a page, frame, or table cell. Returns createdIds for follow-up ops.",
    kind: "op",
    op: "frame.create",
    paramsSchema: FrameCreateParamsSchema,
    auditPreview: { kind: "field", field: "content" },
  },
  {
    name: "layout.frame.delete",
    description: "Delete a frame. Always requires human approval in the editor.",
    kind: "op",
    op: "frame.delete",
    paramsSchema: FrameDeleteParamsSchema,
    annotations: { destructiveHint: true },
  },

  // ── Page writes ───────────────────────────────────────────────────────────
  {
    name: "layout.page.add",
    description:
      "Add 1..N pages. Inheritance: master from active page context, geometry from master slot or document defaults. " +
      "Use layout.page.setProps afterwards for precise geometry.",
    kind: "op",
    op: "page.add",
    paramsSchema: PageAddParamsSchema,
    featureGate: "pages",
  },
  {
    name: "layout.page.setProps",
    description:
      "Update page geometry/columns/gap/padding, page number, spreadPages, and pageStart (deprecated, ignored for slot layout) by page id.",
    kind: "op",
    op: "page.setProps",
    paramsSchema: PageSetPropsParamsSchema,
  },

  // ── Content writes ────────────────────────────────────────────────────────
  {
    name: "layout.text.replace",
    description:
      "Replace a text frame's whole content model (read with layout.text.get, then reconstruct). " +
      "Preserve original article text unless the user explicitly requested text edits.",
    kind: "op",
    op: "text.replace",
    paramsSchema: TextReplaceParamsSchema,
    auditPreview: { kind: "field", field: "content" },
  },
  {
    name: "layout.text.style",
    description:
      "Apply text/paragraph style changes by re-injecting the whole content model (D-11). " +
      "Inline run objects support textInlineStyle overrides and characterStyleName (CHARACTER preset name). " +
      "paragraphStyle supports listStyle ({ type: 'none'|'bullet'|'decimal'|'lower-alpha'|'upper-alpha'|'lower-roman'|'upper-roman', bulletChar?, level?, hierarchical?, format?, startAt?, indentMm?, gapMm?, markerAlign?, markerStyle?, listName? }).",
    kind: "op",
    op: "text.style",
    paramsSchema: TextStyleParamsSchema,
    auditPreview: { kind: "field", field: "content" },
  },
  {
    name: "layout.text.setProps",
    description:
      "Edit a text frame's internal column grid: column count/widths, gap (same format as page columns/gap), and optional columnRule (or null to clear).",
    kind: "op",
    op: "text.setProps",
    paramsSchema: TextSetPropsParamsSchema,
    validation: {
      kind: "atLeastOne",
      fields: ["column", "gap", "columnRule"],
      message: "text.setProps requires column, gap, or columnRule",
    },
  },
  {
    name: "layout.table.edit",
    description:
      "Edit a table by id: row/column insert/delete, cell merge/unmerge, cell content, row.setOptions (heightMode/height/maxHeight/keepWithNext/breakBefore), table.setOptions (rowSizing/headerRowCount/footerRowCount).",
    kind: "op",
    op: "table.edit",
    paramsSchema: TableEditParamsSchema,
    auditPreview: { kind: "tableCellContent" },
  },
  {
    name: "layout.table.thread",
    description: "Link two or more frames into a multi-page table-threading story (TableStoryData).",
    kind: "op",
    op: "table.thread",
    paramsSchema: TableThreadParamsSchema,
    featureGate: "tableAutoGrowAndSplit",
  },
  {
    name: "layout.table.split",
    description: "Split an overflowing table from a frame into a target/empty/new continuation frame.",
    kind: "op",
    op: "table.split",
    paramsSchema: TableSplitParamsSchema,
    featureGate: "tableAutoGrowAndSplit",
  },

  // ── Structure writes (threading + lockups) ────────────────────────────────
  {
    name: "layout.thread.link",
    description: "Link two text frames into a text-threading story (paragraph ids).",
    kind: "op",
    op: "thread.link",
    paramsSchema: ThreadLinkParamsSchema,
  },
  {
    name: "layout.thread.unlink",
    description: "Unlink text frames from their threading story.",
    kind: "op",
    op: "thread.unlink",
    paramsSchema: ThreadUnlinkParamsSchema,
  },
  {
    name: "layout.thread.split",
    description: "Split a threading story before or after the given paragraph.",
    kind: "op",
    op: "thread.split",
    paramsSchema: ThreadSplitParamsSchema,
  },
  {
    name: "layout.lockup.create",
    description: "Create a frame lockup from explicit frame ids (document mode only).",
    kind: "op",
    op: "lockup.create",
    paramsSchema: LockupCreateParamsSchema,
  },
  {
    name: "layout.lockup.disband",
    description: "Disband a frame lockup by lockup id or member frame ids.",
    kind: "op",
    op: "lockup.disband",
    paramsSchema: LockupDisbandParamsSchema,
  },

  // ── Master page & section writes ──────────────────────────────────────────
  {
    name: "layout.master.apply",
    description: "Apply a master page (or null to clear) to one or more document pages.",
    kind: "op",
    op: "master.apply",
    paramsSchema: MasterApplyParamsSchema,
    featureGate: "masterPages",
  },
  {
    name: "layout.master.override",
    description: "Override (unlock and materialize) one projected master frame on a page.",
    kind: "op",
    op: "master.override",
    paramsSchema: MasterOverrideParamsSchema,
    featureGate: "masterPages",
  },
  {
    name: "layout.master.overrideAll",
    description: "Override all overridable master frames on the given pages.",
    kind: "op",
    op: "master.overrideAll",
    paramsSchema: MasterOverrideAllParamsSchema,
    featureGate: "masterPages",
  },
  {
    name: "layout.master.detach",
    description: "Detach an overridden or projected master frame from its parent master.",
    kind: "op",
    op: "master.detach",
    paramsSchema: MasterDetachParamsSchema,
    featureGate: "masterPages",
  },
  {
    name: "layout.master.reapplyLayout",
    description: "Reapply master layout geometry/styles to overridden frames while preserving content.",
    kind: "op",
    op: "master.reapplyLayout",
    paramsSchema: MasterReapplyLayoutParamsSchema,
    featureGate: "masterPages",
  },
  {
    name: "layout.master.connectPrimaryTextFlow",
    description: "Connect Primary Text Frames across consecutive pages into a single text thread.",
    kind: "op",
    op: "master.connectPrimaryTextFlow",
    paramsSchema: MasterConnectPrimaryTextFlowParamsSchema,
    featureGate: "masterPages",
    validation: {
      kind: "exactlyOne",
      fields: ["pageIds", "startPageId"],
      message: "master.connectPrimaryTextFlow requires exactly one of pageIds or startPageId",
    },
  },
  {
    name: "layout.page.setSection",
    description: "Set or clear a section name starting at a specific page.",
    kind: "op",
    op: "page.setSection",
    paramsSchema: PageSetSectionParamsSchema,
    featureGate: "pages",
  },
  {
    name: "layout.anchor.insert",
    description: "Insert a named text anchor sentinel at an offset in a text frame.",
    kind: "op",
    op: "anchor.insert",
    paramsSchema: AnchorInsertParamsSchema,
    featureGate: "crossReferences",
  },
  {
    name: "layout.xref.insert",
    description: "Insert a cross-reference field targeting a paragraph or text anchor.",
    kind: "op",
    op: "xref.insert",
    paramsSchema: XrefInsertParamsSchema,
    featureGate: "crossReferences",
  },
  {
    name: "layout.xref.updateAll",
    description: "Re-evaluate and update all cross-references in the document.",
    kind: "op",
    op: "xref.updateAll",
    paramsSchema: XrefUpdateAllParamsSchema,
    featureGate: "crossReferences",
  },
  {
    name: "layout.toc.generate",
    description: "Generate or replace a Table of Contents using a configured TOC style.",
    kind: "op",
    op: "toc.generate",
    paramsSchema: TocGenerateParamsSchema,
    featureGate: "toc",
  },
  {
    name: "layout.toc.update",
    description: "Recompute and update existing Table of Contents instances in-place.",
    kind: "op",
    op: "toc.update",
    paramsSchema: TocUpdateParamsSchema,
    featureGate: "toc",
  },
  {
    name: "layout.toc.setStyle",
    description:
      "Create or update a Table of Contents style definition. Entries accept an InDesign Entry Style (`entryStyle: { type: 'sameAsSource' }` or `{ type: 'named', styleName }`), a 3-way Numbered Paragraphs mode (`numberedParagraphs: 'includeFullParagraph' | 'includeNumbersOnly' | 'excludeNumbers'`), `runIn`, and `includeBookDocuments`.",
    kind: "op",
    op: "toc.setStyle",
    paramsSchema: TocSetStyleParamsSchema,
    featureGate: "toc",
  },
  {
    name: "layout.index.addMarker",
    description: "Insert an index marker sentinel for a topic at an offset in a text frame.",
    kind: "op",
    op: "index.addMarker",
    paramsSchema: IndexAddMarkerParamsSchema,
    featureGate: "index",
  },
  {
    name: "layout.index.generate",
    description: "Generate or update the document Index story.",
    kind: "op",
    op: "index.generate",
    paramsSchema: IndexGenerateParamsSchema,
    featureGate: "index",
  },
  {
    name: "layout.footnote.insert",
    description: "Insert a footnote reference marker and note body at an offset in a text frame.",
    kind: "op",
    op: "footnote.insert",
    paramsSchema: FootnoteInsertParamsSchema,
    featureGate: "footnotes",
  },
  {
    name: "layout.footnote.setOptions",
    description: "Configure document-wide footnote numbering and layout options.",
    kind: "op",
    op: "footnote.setOptions",
    paramsSchema: FootnoteSetOptionsParamsSchema,
    featureGate: "footnotes",
  },
  {
    name: "layout.endnote.insert",
    description: "Insert an endnote reference marker and note body at an offset in a text frame.",
    kind: "op",
    op: "endnote.insert",
    paramsSchema: EndnoteInsertParamsSchema,
    featureGate: "footnotes",
  },
  {
    name: "layout.endnote.setOptions",
    description: "Configure document-wide endnote numbering and scope options.",
    kind: "op",
    op: "endnote.setOptions",
    paramsSchema: EndnoteSetOptionsParamsSchema,
    featureGate: "footnotes",
  },
  {
    name: "layout.note.convert",
    description: "Convert all footnotes to endnotes or all endnotes to footnotes.",
    kind: "op",
    op: "note.convert",
    paramsSchema: NoteConvertParamsSchema,
    featureGate: "footnotes",
  },
  {
    name: "layout.anchor.remove",
    description:
      "Remove a text anchor (inline token + registry entry). Cross-references pointing at it stay unresolved.",
    kind: "op",
    op: "anchor.remove",
    paramsSchema: AnchorRemoveParamsSchema,
    featureGate: "crossReferences",
    annotations: { destructiveHint: true },
  },
  {
    name: "layout.xref.remove",
    description: "Remove a cross-reference field (inline token + registry entry).",
    kind: "op",
    op: "xref.remove",
    paramsSchema: XrefRemoveParamsSchema,
    featureGate: "crossReferences",
    annotations: { destructiveHint: true },
  },
  {
    name: "layout.footnote.remove",
    description:
      "Remove a footnote (reference token + registry entry); remaining footnotes renumber.",
    kind: "op",
    op: "footnote.remove",
    paramsSchema: FootnoteRemoveParamsSchema,
    featureGate: "footnotes",
    annotations: { destructiveHint: true },
  },
  {
    name: "layout.endnote.remove",
    description:
      "Remove an endnote (reference token + registry entry); remaining endnotes renumber and the endnote story resyncs.",
    kind: "op",
    op: "endnote.remove",
    paramsSchema: EndnoteRemoveParamsSchema,
    featureGate: "footnotes",
    annotations: { destructiveHint: true },
  },
  {
    name: "layout.footnote.setContent",
    description: "Replace one footnote's body content.",
    kind: "op",
    op: "footnote.setContent",
    paramsSchema: FootnoteSetContentParamsSchema,
    featureGate: "footnotes",
  },
  {
    name: "layout.endnote.setContent",
    description: "Replace one endnote's body content.",
    kind: "op",
    op: "endnote.setContent",
    paramsSchema: EndnoteSetContentParamsSchema,
    featureGate: "footnotes",
  },
  {
    name: "layout.index.removeMarker",
    description:
      "Remove an index marker. Topics created via levels remain (index topics are independent entities).",
    kind: "op",
    op: "index.removeMarker",
    paramsSchema: IndexRemoveMarkerParamsSchema,
    featureGate: "index",
    annotations: { destructiveHint: true },
  },
  {
    name: "layout.toc.deleteStyle",
    description: "Delete a TOC style definition by id.",
    kind: "op",
    op: "toc.deleteStyle",
    paramsSchema: TocDeleteStyleParamsSchema,
    featureGate: "toc",
    annotations: { destructiveHint: true },
  },
  {
    name: "layout.xref.deleteFormat",
    description: "Delete a cross-reference format definition by id.",
    kind: "op",
    op: "xref.deleteFormat",
    paramsSchema: XrefDeleteFormatParamsSchema,
    featureGate: "crossReferences",
    annotations: { destructiveHint: true },
  },

  // ── Flow control (batch + undo) ───────────────────────────────────────────
  {
    name: "layout.undo",
    description:
      "Undo the agent's own most recent edit. Rejected when a human or another agent owns the top of history.",
    kind: "undo",
    paramsSchema: UndoParamsSchema,
  },
  {
    name: "layout.batch.apply",
    description: "Apply multiple id-addressed ops atomically in one batch (one undo entry).",
    kind: "batch",
    paramsSchema: BatchApplyParamsSchema,
    auditPreview: { kind: "batchTextOp" },
  },

  // ── Editor reads ──────────────────────────────────────────────────────────
  {
    name: "layout.document.summary",
    description:
      "Return the cached page/frame summary of the open document. " +
      "Start here to inspect page/frame ids, roles, and positions; read layout.guide.get before editing.",
    kind: "summary",
    paramsSchema: DocumentSummaryParamsSchema,
    annotations: { readOnlyHint: true },
  },
  {
    name: "layout.frame.get",
    description: "Return one frame node (geometry, role, visibility, lock) by id.",
    kind: "doc.get",
    scope: "frame",
    idFields: ["frameId"],
    paramsSchema: FrameIdParamsSchema,
    annotations: { readOnlyHint: true },
  },
  {
    name: "layout.text.get",
    description:
      "Return the full content model (text + run styles), the frame's injected paragraph/text style overrides, and the merged effective paragraph/text styles actually applied to a text frame.",
    kind: "doc.get",
    scope: "text",
    idFields: ["frameId"],
    paramsSchema: FrameIdParamsSchema,
    annotations: { readOnlyHint: true },
  },
  {
    name: "layout.text.charRects",
    description:
      "Return per-character mm bounding rects and visibility/overflow boundary for offset range [start, end) of a text frame (max 500 chars).",
    kind: "doc.get",
    scope: "text.chars",
    idFields: ["frameId"],
    paramsSchema: TextCharRectsParamsSchema,
    annotations: { readOnlyHint: true },
    validation: {
      kind: "intRange",
      startField: "start",
      endField: "end",
      defaultSpan: DEFAULT_CHAR_RECT_RANGE,
      maxSpan: MAX_CHAR_RECT_RANGE,
    },
  },
  {
    name: "layout.page.get",
    description: "Return one page (geometry, columns, gap, frames) by id.",
    kind: "doc.get",
    scope: "page",
    idFields: ["pageId"],
    paramsSchema: PageIdParamsSchema,
    annotations: { readOnlyHint: true },
  },
  {
    name: "layout.image.get",
    description: "Return an image frame's URL/data plus geometry and text-wrap settings.",
    kind: "doc.get",
    scope: "frame",
    idFields: ["frameId"],
    paramsSchema: FrameIdParamsSchema,
    annotations: { readOnlyHint: true },
  },
  {
    name: "layout.table.get",
    description: "Return a table frame's rows, cells, spans and borders.",
    kind: "doc.get",
    scope: "frame",
    idFields: ["frameId"],
    paramsSchema: FrameIdParamsSchema,
    annotations: { readOnlyHint: true },
  },
  {
    name: "layout.thread.get",
    description: "Return the text-threading chain containing the given frame.",
    kind: "thread.get",
    idField: "frameId",
    paramsSchema: FrameIdParamsSchema,
    annotations: { readOnlyHint: true },
  },
  {
    name: "layout.space.scan",
    description:
      "Return free (unoccupied) mm rectangles of a page — or inside a frame's subtree — for placing new frames. Exactly one of pageId/frameId. Each free rect is ordered largest-first and every list reports truncation.",
    kind: "doc.get",
    scope: "space",
    idFields: ["pageId", "frameId"],
    paramsSchema: SpaceScanParamsSchema,
    annotations: { readOnlyHint: true },
    validation: {
      kind: "exactlyOne",
      fields: ["pageId", "frameId"],
      message: "exactly one of pageId or frameId must be provided",
    },
  },
];

/**
 * Product-neutral editor resource tools (4 tools).
 *
 * Served by DB services in the API MCP server and by `EditorResourceRegistry`
 * in the browser WebMCP bridge.
 */
export const EDITOR_RESOURCE_TOOL_SPECS: readonly EditorResourceToolSpec[] = [
  {
    name: "layout.fonts.list",
    description:
      "List active font resources — font families usable in text styles (read-only code contract, isUse only).",
    kind: "resource",
    resource: "fonts",
    paramsSchema: EmptyParamsSchema,
    annotations: { readOnlyHint: true },
  },
  {
    name: "layout.colors.list",
    description:
      "List active color resources — registered CMYK color names usable for backgrounds and borders.",
    kind: "resource",
    resource: "colors",
    paramsSchema: EmptyParamsSchema,
    annotations: { readOnlyHint: true },
  },
  {
    name: "layout.styles.list",
    description:
      "List active text style presets (styleType: PARAGRAPH | CHARACTER) — house styles usable via " +
      "layout.text.style (inline characterStyleName or textStyle/paragraphStyle including listStyle and nextStyle). Pass optional styleType to filter.",
    kind: "resource",
    resource: "styles",
    paramsSchema: StylesListParamsSchema,
    annotations: { readOnlyHint: true },
  },
  {
    name: "layout.units.get",
    description:
      "Company typesetting unit settings (font size / line gap / letter spacing display units). Falls back to engine defaults when unconfigured.",
    kind: "resource",
    resource: "units",
    paramsSchema: EmptyParamsSchema,
    annotations: { readOnlyHint: true },
  },
];

/** Result of validating catalog tool parameters against a declarative rule. */
export type CatalogValidationResult =
  | { ok: true; range?: { start: number; end: number } }
  | { ok: false; message: string };

/**
 * Validates declarative `ToolValidationRule` constraints for an editor tool call.
 *
 * @param spec - Catalog tool specification.
 * @param input - Parsed tool input object.
 * @returns Validation outcome (with computed `[start, end)` for `intRange` rules).
 */
export const validateCatalogToolInput = (
  spec: Pick<BaseToolSpec, "validation">,
  input: Record<string, unknown>,
): CatalogValidationResult => {
  const rule = spec.validation;
  if (rule === undefined) return { ok: true };

  if (rule.kind === "atLeastOne") {
    const hasAny = rule.fields.some((field) => input[field] !== undefined);
    return hasAny ? { ok: true } : { ok: false, message: rule.message };
  }

  if (rule.kind === "exactlyOne") {
    const [first, second] = rule.fields;
    const hasFirst = input[first] !== undefined;
    const hasSecond = input[second] !== undefined;
    return hasFirst !== hasSecond ? { ok: true } : { ok: false, message: rule.message };
  }

  const rawStart = input[rule.startField];
  const rawEnd = input[rule.endField];
  const start = typeof rawStart === "number" ? rawStart : 0;
  const end = typeof rawEnd === "number" ? rawEnd : start + rule.defaultSpan;
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end <= start) {
    return { ok: false, message: "end must be greater than start" };
  }
  if (end - start > rule.maxSpan) {
    return {
      ok: false,
      message: `charRects range cannot exceed ${String(rule.maxSpan)} characters`,
    };
  }
  return { ok: true, range: { start, end } };
};

/**
 * Builds a validated `LayoutOp` from a declarative `op` tool spec and input
 * by copying only the fields declared on `spec.paramsSchema` (omitting `undefined`
 * keys and stripping transport envelope fields).
 *
 * @param spec - Declarative `op` tool spec.
 * @param input - Tool input (may contain transport envelope fields).
 * @returns Parsed `LayoutOp`.
 */
export const buildOpFromCatalogInput = (
  spec: EditorOpToolSpec,
  input: Record<string, unknown>,
): LayoutOp => {
  const raw: Record<string, unknown> = { op: spec.op };
  for (const key of Object.keys(spec.paramsSchema.shape)) {
    const value = input[key];
    if (value !== undefined) {
      raw[key] = value;
    }
  }
  return LayoutOpSchema.parse(raw);
};

/**
 * Resolves the target element id for `doc.get` / `thread.get` from `idFields`.
 *
 * @param idFields - Ordered candidate field names (e.g. `["pageId", "frameId"]`).
 * @param input - Tool input record.
 * @returns First non-empty string id found, or `undefined`.
 */
export const resolveCatalogTargetId = (
  idFields: readonly string[],
  input: Record<string, unknown>,
): string | undefined => {
  for (const field of idFields) {
    const value = input[field];
    if (typeof value === "string" && value.length > 0) {
      return value;
    }
  }
  return undefined;
};

/** Returns `true` when an `EditorToolSpec` performs document mutations. */
export const isWriteEditorToolSpec = (spec: AnyEditorCatalogSpec): boolean =>
  spec.kind === "op" || spec.kind === "batch" || spec.kind === "undo";

/**
 * Converts a Zod object schema into JSON Schema for WebMCP / JSON manifests.
 *
 * Uses Zod v4's built-in `z.toJSONSchema` with `unrepresentable: "any"` so
 * fields typed as `z.unknown()` (such as rich text content models) serialize
 * cleanly as `{}`.
 */
export const toToolJsonSchema = (schema: z.ZodType): Record<string, unknown> => {
  const raw = z.toJSONSchema(schema, { unrepresentable: "any" }) as Record<string, unknown>;
  const { $schema: _metaSchema, ...rest } = raw;
  return rest;
};

/**
 * Builds the WebMCP input JSON Schema for a catalog spec (omitting `layoutUid`,
 * `sessionKey`, and `idempotencyKey`; adding `intent` and optional `baseRevision`
 * for write tools).
 */
export const toWebMcpJsonSchema = (spec: AnyEditorCatalogSpec): Record<string, unknown> => {
  if (!isWriteEditorToolSpec(spec)) {
    return toToolJsonSchema(spec.paramsSchema);
  }
  return toToolJsonSchema(WebMcpWriteEnvelopeSchema.extend(spec.paramsSchema.shape));
};

/** Serializable JSON manifest entry derived from a catalog spec. */
export type SerializedToolManifestEntry = {
  name: string;
  description: string;
  kind: AnyEditorCatalogSpec["kind"];
  annotations?: ToolAnnotationSpec;
  featureGate?: EditorFeatureFlag;
  inputJsonSchema: Record<string, unknown>;
};

/**
 * Exports a JSON-serializable manifest of the tool catalog for documentation,
 * skill sync, or external inspection.
 */
export const exportToolCatalogManifest = (
  specs: readonly AnyEditorCatalogSpec[],
  mode: "params" | "webmcp" = "params",
): SerializedToolManifestEntry[] =>
  specs.map((spec) => ({
    name: spec.name,
    description: spec.description,
    kind: spec.kind,
    ...(spec.annotations !== undefined && { annotations: spec.annotations }),
    ...(spec.featureGate !== undefined && { featureGate: spec.featureGate }),
    inputJsonSchema:
      mode === "webmcp" ? toWebMcpJsonSchema(spec) : toToolJsonSchema(spec.paramsSchema),
  }));
