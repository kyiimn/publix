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

/**
 * `page.add`·페이지 추가 UI가 공유하는 삽입 위치 리터럴(단일 소스 — D-13).
 *
 * - `'after-active'`: 앵커 면 뒤(앵커가 없으면 문서 끝)
 * - `'before-active'`: 앵커 면 앞(앵커가 없으면 문서 처음)
 * - `'start'` / `'end'`: 문서 처음/끝
 */
export const PAGE_ADD_POSITIONS = ['after-active', 'before-active', 'start', 'end'] as const;

/** 삽입 위치(활성 면 기준은 실행 시점 앵커로 해석된다). */
export type PageAddPosition = (typeof PAGE_ADD_POSITIONS)[number];

/** 한 번의 페이지 추가 연산이 만들 수 있는 최대 면 수(단일 소스 — D-04/D-15). */
export const PAGE_ADD_MAX_COUNT = 100;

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

/**
 * 프레임 모서리 둥글기 (단위: mm).
 *
 * - 단일 숫자: 네 모서리에 동일한 반경 적용
 * - 객체: 각 모서리(tl: 좌상, tr: 우상, br: 우하, bl: 좌하)에 개별 반경 적용.
 *   값이 없는 모서리는 직각(0)으로 해석된다.
 */
export const FrameBorderRadiusSchema = z.union([
  z.number().nonnegative(),
  z
    .object({
      tl: z.number().nonnegative().optional(),
      tr: z.number().nonnegative().optional(),
      br: z.number().nonnegative().optional(),
      bl: z.number().nonnegative().optional(),
    })
    .strict(),
]);

/**
 * 프레임 외곽 경계 형태.
 * - `'rect'`: 사각형 (기본, 생략)
 * - `'ellipse'`: 프레임 크기에 내접하는 타원 (정사각형이면 원)
 * - `'line'`: 독립 직선 (수평 중심선 + 회전각)
 */
export const FrameShapeSchema = z.enum(["rect", "ellipse", "line"]);

export const LineStrokeStyleSchema = z.enum([
  "solid",
  "dotted",
  "dashed",
  "dash-dot",
  "double",
]);

export const LineCapSchema = z.enum(["butt", "round", "square"]);

export const LineArrowheadSchema = z.enum([
  "none",
  "triangle",
  "triangle-open",
  "stealth",
  "circle",
  "circle-open",
  "diamond",
  "bar",
]);

export const FrameLineStyleSchema = z.object({
  strokeWidth: z.number().min(0.05).max(50).optional(),
  strokeColor: z.string().min(1).optional(),
  strokeStyle: LineStrokeStyleSchema.optional(),
  lineCap: LineCapSchema.optional(),
  startArrow: LineArrowheadSchema.optional(),
  endArrow: LineArrowheadSchema.optional(),
  arrowScale: z.number().min(0.5).max(3).optional(),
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
  opacity: z.number().min(0).max(1).optional(),
  borderTopWidth: z.number().nonnegative().optional(),
  borderRightWidth: z.number().nonnegative().optional(),
  borderBottomWidth: z.number().nonnegative().optional(),
  borderLeftWidth: z.number().nonnegative().optional(),
  borderColor: z.string().optional(),
  borderStyle: z.enum(["solid", "dotted", "dashed"]).optional(),
  borderRadius: FrameBorderRadiusSchema.optional(),
  shape: FrameShapeSchema.optional(),
  lineStyle: FrameLineStyleSchema.optional(),
  paddingTop: z.number().nonnegative().optional(),
  paddingRight: z.number().nonnegative().optional(),
  paddingBottom: z.number().nonnegative().optional(),
  paddingLeft: z.number().nonnegative().optional(),
  // Converts the frame's position mode via the engine's `convertPosition`,
  // recomputing left/top/width/height in the target unit system.
  convertPosition: z.enum(["static", "absolute"]).optional(),
  allowMasterOverride: z.boolean().optional(),
  primaryFlow: z.enum(["text", "image"]).nullable().optional(),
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

/** Aligns a set of frames by edge/center against a reference (id-addressed). */
export const FrameAlignOpSchema = z.object({
  op: z.literal("frame.align"),
  frameIds: z.array(z.string().min(1)).min(1),
  kind: z.enum(["left", "center-x", "right", "top", "center-y", "bottom"]),
  reference: z.enum(["auto", "selection", "key-object", "margin", "page", "spread"]).optional(),
  keyObjectId: z.string().min(1).optional(),
  staticPolicy: z.enum(["snap-grid", "convert-absolute"]).optional(),
});

/** Distributes a set of frames by edge/center/spacing (id-addressed). */
export const FrameDistributeOpSchema = z.object({
  op: z.literal("frame.distribute"),
  frameIds: z.array(z.string().min(1)).min(2),
  kind: z.enum(["left", "center-x", "right", "top", "center-y", "bottom", "space-x", "space-y"]),
  reference: z.enum(["auto", "selection", "key-object", "margin", "page", "spread"]).optional(),
  keyObjectId: z.string().min(1).optional(),
  spacingMm: z.number().finite().optional(),
  staticPolicy: z.enum(["snap-grid", "convert-absolute"]).optional(),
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
  flipX: z.boolean().optional(),
  flipY: z.boolean().optional(),
  rotation: z.number().min(-360).max(360).optional(),
});

/**
 * Place Gun 배치 대상의 지면 조건 — 서버가 layoutUid에서 도출해 op에 싣는다.
 *
 * 본문이 아니라 조건 메타데이터다 (CP-B1).
 *
 * @example
 * ```typescript
 * const conditions = ExpectedConditionsSchema.parse({
 *   mediaUid: "media-1",
 *   pubDate: "20261117",
 *   editionUid: "edition-1",
 *   sectionUid: "section-1",
 *   regionUid: null,
 *   pageNumber: 3,
 * });
 * ```
 */
export const ExpectedConditionsSchema = z.object({
  mediaUid: z.string().min(1),
  pubDate: z.string().length(8),
  editionUid: z.string().min(1),
  sectionUid: z.string().min(1),
  regionUid: z.string().min(1).nullable(),
  pageNumber: z.number().int().positive(),
});

/**
 * UID만으로 Place Gun 배치를 지시한다 (CP-B1).
 *
 * 서버는 기사/이미지를 조회하지 않고 sourceKind/sourceUid만 전달하며,
 * 클라이언트가 `/desk/article/:uid` 또는 `/desk/image/:uid`를 fetch해
 * PlaceGunItem을 만든 뒤 엔진 `placeGunItem`(Phase A)으로 주입한다.
 *
 * @example
 * ```typescript
 * const op = PlaceGunPlaceOpSchema.parse({
 *   op: "placeGun.place",
 *   targetFrameId: "frame-body",
 *   sourceKind: "article",
 *   sourceUid: "article-123",
 *   requireRole: true,
 *   overwrite: false,
 *   allowDuplicate: false,
 * });
 * ```
 */
export const PlaceGunPlaceOpSchema = z.object({
  op: z.literal("placeGun.place"),
  targetFrameId: z.string().min(1),
  sourceKind: z.enum(["article", "image"]),
  sourceUid: z.string().min(1),
  expectedConditions: ExpectedConditionsSchema.optional(),
  enforceConditions: z.boolean().optional(),
  requireRole: z.boolean().optional(),
  overwrite: z.boolean().optional(),
  allowDuplicate: z.boolean().optional(),
});

/**
 * Creates a frame under a page, frame, or table cell. `type` selects the content
 * attached to the new frame; `content` is that content model (text string,
 * image data, or table data).
 */
export const FrameCreateOpSchema = z.object({
  op: z.literal("frame.create"),
  parentId: z.string().min(1),
  type: z.enum(["frame", "text-frame", "image", "table", "line"]).default("frame"),
  rect: z.object({
    left: z.number(),
    top: z.number(),
    width: z.number().positive(),
    height: z.number().positive(),
  }).optional(),
  endpoints: z.object({
    x1: z.number(),
    y1: z.number(),
    x2: z.number(),
    y2: z.number(),
  }).optional(),
  rotation: z.number().optional(),
  position: z.enum(["static", "absolute"]).optional(),
  role: z.string().optional(),
  zIndex: z.number().int().min(0).max(90000).optional(),
  opacity: z.number().min(0).max(1).optional(),
  borderRadius: FrameBorderRadiusSchema.optional(),
  shape: FrameShapeSchema.optional(),
  lineStyle: FrameLineStyleSchema.optional(),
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
  pageStart: z
    .enum(["left", "right"])
    .optional()
    .describe("Deprecated: ignored for spread slot layout; use pageNumber parity."),
  spreadPages: z.number().int().positive().optional(),
});

/**
 * 1..N면을 추가한다. 기하·스타일은 문서 기본값+마스터 문맥 상속으로 결정되며,
 * 정밀 기하 지정은 후속 `page.setProps`로 수행한다(D-11).
 */
export const PageAddOpSchema = z.object({
  op: z.literal("page.add"),
  count: z
    .number()
    .int()
    .min(1)
    .max(PAGE_ADD_MAX_COUNT)
    .optional()
    .describe("추가할 면 수(기본 1)"),
  position: z
    .enum(PAGE_ADD_POSITIONS)
    .optional()
    .describe("삽입 위치(기본 'after-active'). pageNumber 지정 시 무시된다"),
  anchorPageId: z
    .string()
    .min(1)
    .optional()
    .describe("'after-active'/'before-active'의 기준 면 id. 생략 시 활성 면"),
  pageNumber: z
    .number()
    .int()
    .positive()
    .optional()
    .describe("첫 면의 explicit 면번호. 지정 시 번호 정렬 삽입"),
  masterId: z
    .string()
    .min(1)
    .optional()
    .describe("적용할 마스터 id. 생략 시 활성 면 마스터 문맥 상속"),
  sectionName: z
    .string()
    .min(1)
    .optional()
    .describe("첫 면의 섹션명(생략 시 엔진 전방 상속)"),
  styleName: z
    .string()
    .min(1)
    .optional()
    .describe("추가하는 면들의 기본 명명 문단 스타일 이름(문서 styles에 존재해야 한다)"),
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
  z.object({
    kind: z.literal("row.setOptions"),
    index: z.number().int().nonnegative(),
    height: z.number().positive().optional(),
    heightMode: z.enum(["exact", "at-least"]).optional(),
    maxHeight: z.number().nonnegative().optional(),
    keepWithNext: z.boolean().optional(),
    breakBefore: z.enum(["auto", "frame"]).optional(),
  }),
  z.object({
    kind: z.literal("table.setOptions"),
    rowSizing: z.enum(["fit-frame", "natural"]).optional(),
    headerRowCount: z.number().int().nonnegative().optional(),
    footerRowCount: z.number().int().nonnegative().optional(),
  }),
]);

/** Links container frames into a multi-page table story (`tableStories`). */
export const TableThreadOpSchema = z.object({
  op: z.literal("table.thread"),
  id: z.string().min(1).optional(),
  frameIds: z.array(z.string().min(1)).min(2),
});

/** Splits an overset table frame into the next empty frame (or target frame). */
export const TableSplitOpSchema = z.object({
  op: z.literal("table.split"),
  frameId: z.string().min(1),
  targetFrameId: z.string().min(1).optional(),
});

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
export const TextFrameColumnRuleSchema = z.object({
  width: z.number().nonnegative(),
  color: z.string().min(1),
  style: z.enum(["solid", "dotted", "dashed"]).optional(),
  insetTop: z.number().nonnegative().optional(),
  insetBottom: z.number().nonnegative().optional(),
});

export const TextSetPropsOpSchema = z.object({
  op: z.literal("text.setProps"),
  id: z.string().min(1),
  column: z
    .union([z.number().int().positive(), z.array(z.number().positive()).min(1)])
    .optional(),
  gap: z.union([z.number().nonnegative(), z.array(z.number().nonnegative())]).optional(),
  columnRule: TextFrameColumnRuleSchema.nullable().optional(),
});

/**
 * Apply (or clear) a master page on one or more pages.
 */
export const MasterApplyOpSchema = z.object({
  op: z.literal("master.apply"),
  pageIds: z.array(z.string().min(1)).min(1),
  masterId: z.string().min(1).nullable(),
});

/**
 * Override (unlock and materialize) a master frame on a specific page.
 */
export const MasterOverrideOpSchema = z.object({
  op: z.literal("master.override"),
  pageId: z.string().min(1),
  masterOriginId: z.string().min(1),
});

/**
 * Override (unlock and materialize) all overridable master frames on one or more pages.
 */
export const MasterOverrideAllOpSchema = z.object({
  op: z.literal("master.overrideAll"),
  pageIds: z.array(z.string().min(1)).min(1),
});

/**
 * Detach a master frame (overridden frame id or projected masterOriginId) from its parent master.
 */
export const MasterDetachOpSchema = z.object({
  op: z.literal("master.detach"),
  pageId: z.string().min(1),
  targetId: z.string().min(1),
});

/**
 * Reapply master layout geometry/styles to overridden frames while preserving content.
 */
export const MasterReapplyLayoutOpSchema = z.object({
  op: z.literal("master.reapplyLayout"),
  pageIds: z.array(z.string().min(1)).min(1),
  syncPageGeometry: z.boolean().optional(),
});

/**
 * Connect Primary Text Frames across consecutive pages into a single text thread,
 * optionally adding extra pages based on the last template page.
 */
export const MasterConnectPrimaryTextFlowOpSchema = z.object({
  op: z.literal("master.connectPrimaryTextFlow"),
  pageIds: z.array(z.string().min(1)).min(1).optional(),
  startPageId: z.string().min(1).optional(),
  autoAddPages: z.number().int().min(0).max(50).optional(),
});

/**
 * Set or clear a section name starting at a specific page.
 */
export const PageSetSectionOpSchema = z.object({
  op: z.literal("page.setSection"),
  pageId: z.string().min(1),
  sectionName: z.string().optional(),
});

/** Insert a text anchor at an offset in a text frame. */
export const AnchorInsertOpSchema = z.object({
  op: z.literal("anchor.insert"),
  frameId: z.string().min(1),
  offset: z.number().int().nonnegative(),
  name: z.string().min(1),
});

const XrefInsertObjectSchema = z.object({
  op: z.literal("xref.insert"),
  frameId: z.string().min(1),
  offset: z.number().int().nonnegative(),
  destinationType: z.enum(["paragraph", "textAnchor"]),
  targetFrameId: z.string().min(1).optional(),
  targetStoryId: z.string().min(1).optional(),
  targetParagraphIndex: z.number().int().nonnegative().optional(),
  targetAnchorId: z.string().min(1).optional(),
  formatId: z.string().min(1),
  characterStyleName: z.string().min(1).optional(),
});

export const XrefInsertParamsBaseSchema = XrefInsertObjectSchema.omit({ op: true });

const refineXrefInsert = (
  val: z.infer<typeof XrefInsertParamsBaseSchema>,
  ctx: z.RefinementCtx,
): void => {
  if (val.destinationType === "textAnchor" && !val.targetAnchorId) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "targetAnchorId is required when destinationType is 'textAnchor'", path: ["targetAnchorId"] });
  }
  if (val.destinationType === "paragraph") {
    if (!val.targetFrameId && !val.targetStoryId) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "targetFrameId or targetStoryId is required when destinationType is 'paragraph'", path: ["targetFrameId"] });
    }
    if (val.targetParagraphIndex === undefined) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "targetParagraphIndex is required when destinationType is 'paragraph'", path: ["targetParagraphIndex"] });
    }
  }
};

/** Insert a cross-reference field at an offset in a text frame. */
export const XrefInsertOpSchema = XrefInsertObjectSchema.superRefine(refineXrefInsert);

/** Re-evaluate and update all cross-references in the document. */
export const XrefUpdateAllOpSchema = z.object({
  op: z.literal("xref.updateAll"),
});

/** Generate or update a Table of Contents using a TOC style. */
export const TocGenerateOpSchema = z.object({
  op: z.literal("toc.generate"),
  tocStyleId: z.string().min(1),
  targetFrameId: z.string().min(1).optional(),
});

/** Update existing TOC instances in the document. */
export const TocUpdateOpSchema = z.object({
  op: z.literal("toc.update"),
  tocStyleId: z.string().min(1).optional(),
});

/** TOC 항목 문단 스타일 참조 (InDesign Entry Style — [Same Style] 또는 명명 스타일). */
export const TocEntryStyleSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("sameAsSource") }),
  z.object({ type: z.literal("named"), styleName: z.string().min(1) }),
]);

/** TOC 번호 문단 처리 3분기 (InDesign Numbered Paragraphs). */
export const TocNumberedParagraphsSchema = z.enum([
  "includeFullParagraph",
  "includeNumbersOnly",
  "excludeNumbers",
]);

/** Upsert a TOC style definition. */
export const TocSetStyleOpSchema = z.object({
  op: z.literal("toc.setStyle"),
  id: z.string().min(1),
  name: z.string().min(1),
  title: z.string(),
  titleStyleName: z.string().optional(),
  entries: z.array(
    z.object({
      sourceStyleName: z.string().min(1),
      level: z.number().int().min(1).max(9),
      entryStyle: TocEntryStyleSchema.optional(),
      pageNumberPosition: z.enum(["after", "before", "none"]).optional(),
      pageNumberStyleName: z.string().optional(),
      betweenEntryAndNumber: z.string().optional(),
      betweenStyleName: z.string().optional(),
      sortAlphabetically: z.boolean().optional(),
    }),
  ).min(1),
  replaceExisting: z.boolean().optional(),
  includeHidden: z.boolean().optional(),
  numberedParagraphs: TocNumberedParagraphsSchema.optional(),
  createTextAnchors: z.boolean().optional(),
  createPdfBookmarks: z.boolean().optional(),
  runIn: z.boolean().optional(),
  includeBookDocuments: z.boolean().optional(),
});

const IndexAddMarkerObjectSchema = z.object({
  op: z.literal("index.addMarker"),
  frameId: z.string().min(1),
  offset: z.number().int().nonnegative(),
  topicId: z.string().min(1),
  levels: z.array(z.string().min(1)).min(1).max(4).optional(),
  pageRangeType: z
    .enum([
      "currentPage",
      "toNextStyleChange",
      "toNextUseOfStyle",
      "toEndOfStory",
      "toEndOfDocument",
      "toEndOfSection",
      "forNextParagraphs",
      "forNextPages",
      "suppressPageNumber",
    ])
    .optional(),
  pageRangeStyleName: z.string().optional(),
  pageRangeCount: z.number().int().nonnegative().optional(),
  numberStyleOverride: z.string().optional(),
});

export const IndexAddMarkerParamsBaseSchema = IndexAddMarkerObjectSchema.omit({ op: true });

const refineIndexAddMarker = (
  val: z.infer<typeof IndexAddMarkerParamsBaseSchema>,
  ctx: z.RefinementCtx,
): void => {
  if (val.pageRangeType === "toNextUseOfStyle" && !val.pageRangeStyleName) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "pageRangeStyleName is required for 'toNextUseOfStyle'", path: ["pageRangeStyleName"] });
  }
  if ((val.pageRangeType === "forNextParagraphs" || val.pageRangeType === "forNextPages") && val.pageRangeCount === undefined) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: "pageRangeCount is required for 'forNextParagraphs'/'forNextPages'", path: ["pageRangeCount"] });
  }
};

/** Insert an index marker (and optional topic) at an offset in a text frame. */
export const IndexAddMarkerOpSchema = IndexAddMarkerObjectSchema.superRefine(refineIndexAddMarker);

/** Generate or update the document Index story. */
export const IndexGenerateOpSchema = z.object({
  op: z.literal("index.generate"),
  title: z.string(),
  titleStyleName: z.string().optional(),
  format: z.enum(["nested", "run-in"]),
  includeSectionHeadings: z.boolean(),
  includeEmptySections: z.boolean().optional(),
  replaceExisting: z.boolean().optional(),
  includeHiddenEntries: z.boolean().optional(),
  sectionHeadingStyleName: z.string().optional(),
  levelStyleNames: z.array(z.string().min(1).optional()).max(4).optional(),
  pageNumberStyleName: z.string().optional(),
  crossRefStyleName: z.string().optional(),
  crossRefTopicStyleName: z.string().optional(),
  separators: z
    .object({
      followingTopic: z.string().optional(),
      betweenPageNumbers: z.string().optional(),
      betweenEntries: z.string().optional(),
      pageRange: z.string().optional(),
      beforeCrossRef: z.string().optional(),
      entryEnd: z.string().optional(),
    })
    .optional(),
  targetFrameId: z.string().min(1).optional(),
});

/** Insert a footnote at an offset in a text frame. */
export const FootnoteInsertOpSchema = z.object({
  op: z.literal("footnote.insert"),
  frameId: z.string().min(1),
  offset: z.number().int().nonnegative(),
  content: z.string(),
});

/** Footnote rule options — mirrors the engine `NoteRuleOptions` shape (sent whole, not patched). */
export const NoteRuleOptionsSchema = z.object({
  enabled: z.boolean(),
  weightMm: z.number().nonnegative(),
  style: z.enum(["solid", "dotted", "dashed"]),
  color: z.string().min(1),
  widthMm: z.number().nonnegative().optional(),
  leftIndentMm: z.number().optional(),
  offsetMm: z.number(),
});

/** Update document footnote options. */
export const FootnoteSetOptionsOpSchema = z.object({
  op: z.literal("footnote.setOptions"),
  numberingStyle: z
    .enum(["arabic", "upperRoman", "lowerRoman", "upperAlpha", "lowerAlpha", "koreanHangul", "symbols"])
    .optional(),
  startAt: z.number().int().min(1).optional(),
  restartEvery: z.enum(["none", "page", "spread", "section"]).optional(),
  prefix: z.string().optional(),
  suffix: z.string().optional(),
  showPrefixSuffixIn: z.enum(["none", "reference", "text", "both"]).optional(),
  referencePosition: z.enum(["superscript", "normal", "subscript"]).optional(),
  referenceCharacterStyleName: z.string().min(1).optional(),
  footnoteParagraphStyleName: z.string().min(1).optional(),
  separator: z.string().optional(),
  hangingIndent: z.boolean().optional(),
  spanFootnotesAcrossColumns: z.boolean().optional(),
  minGapBeforeFirstFootnoteMm: z.number().nonnegative().optional(),
  spaceBetweenFootnotesMm: z.number().nonnegative().optional(),
  placeEndOfStoryAtBottom: z.boolean().optional(),
  allowSplitFootnotes: z.boolean().optional(),
  maxAreaPercent: z.number().min(1).max(100).optional(),
  ruleAbove: NoteRuleOptionsSchema.optional(),
  continuationRuleAbove: NoteRuleOptionsSchema.optional(),
});

/** Insert an endnote at an offset in a text frame. */
export const EndnoteInsertOpSchema = z.object({
  op: z.literal("endnote.insert"),
  frameId: z.string().min(1),
  offset: z.number().int().nonnegative(),
  content: z.string(),
});

/** Update document endnote options. */
export const EndnoteSetOptionsOpSchema = z.object({
  op: z.literal("endnote.setOptions"),
  title: z.string().optional(),
  titleStyleName: z.string().optional(),
  numberingStyle: z
    .enum(["arabic", "upperRoman", "lowerRoman", "upperAlpha", "lowerAlpha", "koreanHangul", "symbols"])
    .optional(),
  startAt: z.number().int().min(1).optional(),
  restartEvery: z.enum(["continuous", "story"]).optional(),
  prefix: z.string().optional(),
  suffix: z.string().optional(),
  showPrefixSuffixIn: z.enum(["none", "reference", "text", "both"]).optional(),
  referencePosition: z.enum(["superscript", "normal", "subscript"]).optional(),
  referenceCharacterStyleName: z.string().min(1).optional(),
  endnoteParagraphStyleName: z.string().min(1).optional(),
  separator: z.string().optional(),
  scope: z.enum(["story", "document"]).optional(),
});

/** Convert all footnotes to endnotes or all endnotes to footnotes. */
export const NoteConvertOpSchema = z.object({
  op: z.literal("note.convert"),
  direction: z.enum(["footnotesToEndnotes", "endnotesToFootnotes"]),
});

/** Removes a text anchor (inline token + registry entry, one commit). */
export const AnchorRemoveOpSchema = z.object({
  op: z.literal("anchor.remove"),
  anchorId: z.string().min(1),
});

/** Removes a cross-reference (inline token + registry entry, one commit). */
export const XrefRemoveOpSchema = z.object({
  op: z.literal("xref.remove"),
  xrefId: z.string().min(1),
});

/** Removes a footnote (reference token + registry entry, renumbers remaining). */
export const FootnoteRemoveOpSchema = z.object({
  op: z.literal("footnote.remove"),
  footnoteId: z.string().min(1),
});

/** Removes an endnote (reference token + registry entry, renumbers and syncs). */
export const EndnoteRemoveOpSchema = z.object({
  op: z.literal("endnote.remove"),
  endnoteId: z.string().min(1),
});

/** Replaces a footnote's body content. */
export const FootnoteSetContentOpSchema = z.object({
  op: z.literal("footnote.setContent"),
  footnoteId: z.string().min(1),
  content: z.string(),
});

/** Replaces an endnote's body content. */
export const EndnoteSetContentOpSchema = z.object({
  op: z.literal("endnote.setContent"),
  endnoteId: z.string().min(1),
  content: z.string(),
});

/** Removes an index marker (topic created via levels remains). */
export const IndexRemoveMarkerOpSchema = z.object({
  op: z.literal("index.removeMarker"),
  markerId: z.string().min(1),
});

/** Deletes a TOC style definition. */
export const TocDeleteStyleOpSchema = z.object({
  op: z.literal("toc.deleteStyle"),
  tocStyleId: z.string().min(1),
});

/** Deletes a cross-reference format definition. */
export const XrefDeleteFormatOpSchema = z.object({
  op: z.literal("xref.deleteFormat"),
  formatId: z.string().min(1),
});

/** Any layout op accepted by `cmd.apply`. */
export const LayoutOpSchema = z.discriminatedUnion("op", [
  FrameMoveOpSchema,
  FrameResizeOpSchema,
  FrameSetPropsOpSchema,
  FrameReorderOpSchema,
  FrameCrossPageOpSchema,
  FrameAlignOpSchema,
  FrameDistributeOpSchema,
  ImageSetPropsOpSchema,
  PlaceGunPlaceOpSchema,
  FrameCreateOpSchema,
  FrameDeleteOpSchema,
  PageSetPropsOpSchema,
  PageAddOpSchema,
  TableEditOpSchema,
  TableThreadOpSchema,
  TableSplitOpSchema,
  ThreadLinkOpSchema,
  ThreadUnlinkOpSchema,
  ThreadSplitOpSchema,
  LockupCreateOpSchema,
  LockupDisbandOpSchema,
  TextReplaceOpSchema,
  TextStyleOpSchema,
  TextSetPropsOpSchema,
  MasterApplyOpSchema,
  MasterOverrideOpSchema,
  MasterOverrideAllOpSchema,
  MasterDetachOpSchema,
  MasterReapplyLayoutOpSchema,
  MasterConnectPrimaryTextFlowOpSchema,
  PageSetSectionOpSchema,
  AnchorInsertOpSchema,
  XrefInsertOpSchema,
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
export const layoutOpTargetIds = (op: LayoutOp): string[] => {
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
    case "frame.align":
    case "frame.distribute":
      return [...op.frameIds, ...(op.keyObjectId ? [op.keyObjectId] : [])];
    case "frame.reorder":
      return [...op.frameIds, op.anchor.frameId];
    case "placeGun.place":
      // `sourceUid` is content, not a layout element — only the frame is scoped.
      return [op.targetFrameId];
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
    case "master.apply":
    case "master.overrideAll":
    case "master.reapplyLayout":
      return [...op.pageIds];
    case "master.override":
    case "page.setSection":
      return [op.pageId];
    case "page.add":
      return op.anchorPageId !== undefined ? [op.anchorPageId] : [];
    case "anchor.insert":
    case "xref.insert":
      return [op.frameId];
    case "xref.updateAll":
    case "toc.update":
    case "toc.setStyle":
      return [];
    case "toc.generate":
    case "index.generate":
      return op.targetFrameId ? [op.targetFrameId] : [];
    case "index.addMarker":
    case "footnote.insert":
    case "endnote.insert":
      return [op.frameId];
    case "footnote.setOptions":
    case "endnote.setOptions":
    case "note.convert":
    case "footnote.setContent":
    case "endnote.setContent":
      return [];
    case "anchor.remove":
    case "xref.remove":
    case "footnote.remove":
    case "endnote.remove":
    case "index.removeMarker":
    case "toc.deleteStyle":
    case "xref.deleteFormat":
      return [];
    case "master.detach":
      return [op.pageId];
    case "master.connectPrimaryTextFlow":
      return op.pageIds ? [...op.pageIds] : op.startPageId ? [op.startPageId] : [];
    case "table.thread":
      return [...op.frameIds];
    case "table.split":
      return op.targetFrameId ? [op.frameId, op.targetFrameId] : [op.frameId];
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
/** Parsed `frame.align` op. */
export type FrameAlignOp = z.infer<typeof FrameAlignOpSchema>;
/** Parsed `frame.distribute` op. */
export type FrameDistributeOp = z.infer<typeof FrameDistributeOpSchema>;
/** Parsed image text-wrap offset. */
export type TextWrapOffset = z.infer<typeof TextWrapOffsetSchema>;
/** Parsed `image.setProps` op. */
export type ImageSetPropsOp = z.infer<typeof ImageSetPropsOpSchema>;
/** Parsed Place Gun expected layout conditions. */
export type ExpectedConditions = z.infer<typeof ExpectedConditionsSchema>;
/** Parsed `placeGun.place` op. */
export type PlaceGunPlaceOp = z.infer<typeof PlaceGunPlaceOpSchema>;
/** Parsed `frame.create` op. */
export type FrameCreateOp = z.infer<typeof FrameCreateOpSchema>;
/** Parsed `frame.delete` op. */
export type FrameDeleteOp = z.infer<typeof FrameDeleteOpSchema>;
/** Parsed `page.setProps` op. */
export type PageSetPropsOp = z.infer<typeof PageSetPropsOpSchema>;
/** Parsed `page.add` op. */
export type PageAddOp = z.infer<typeof PageAddOpSchema>;
/** Parsed table cell coordinate. */
export type CellCoord = z.infer<typeof CellCoordSchema>;
/** Parsed table edit descriptor. */
export type TableEdit = z.infer<typeof TableEditSchema>;
/** Parsed `table.edit` op. */
export type TableEditOp = z.infer<typeof TableEditOpSchema>;
/** Parsed `table.thread` op. */
export type TableThreadOp = z.infer<typeof TableThreadOpSchema>;
/** Parsed `table.split` op. */
export type TableSplitOp = z.infer<typeof TableSplitOpSchema>;
/** Parsed `thread.link` op. */
export type ThreadLinkOp = z.infer<typeof ThreadLinkOpSchema>;
/** Parsed `thread.unlink` op. */
export type ThreadUnlinkOp = z.infer<typeof ThreadUnlinkOpSchema>;
/** Parsed `master.overrideAll` op. */
export type MasterOverrideAllOp = z.infer<typeof MasterOverrideAllOpSchema>;
/** Parsed `master.detach` op. */
export type MasterDetachOp = z.infer<typeof MasterDetachOpSchema>;
/** Parsed `master.reapplyLayout` op. */
export type MasterReapplyLayoutOp = z.infer<typeof MasterReapplyLayoutOpSchema>;
/** Parsed `master.connectPrimaryTextFlow` op. */
export type MasterConnectPrimaryTextFlowOp = z.infer<typeof MasterConnectPrimaryTextFlowOpSchema>;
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
/** Parsed `master.apply` op. */
export type MasterApplyOp = z.infer<typeof MasterApplyOpSchema>;
/** Parsed `master.override` op. */
export type MasterOverrideOp = z.infer<typeof MasterOverrideOpSchema>;
/** Parsed `page.setSection` op. */
export type PageSetSectionOp = z.infer<typeof PageSetSectionOpSchema>;
/** Parsed `anchor.insert` op. */
export type AnchorInsertOp = z.infer<typeof AnchorInsertOpSchema>;
/** Parsed `xref.insert` op. */
export type XrefInsertOp = z.infer<typeof XrefInsertOpSchema>;
/** Parsed `xref.updateAll` op. */
export type XrefUpdateAllOp = z.infer<typeof XrefUpdateAllOpSchema>;
/** Parsed `toc.generate` op. */
export type TocGenerateOp = z.infer<typeof TocGenerateOpSchema>;
/** Parsed `toc.update` op. */
export type TocUpdateOp = z.infer<typeof TocUpdateOpSchema>;
/** Parsed `toc.setStyle` op. */
export type TocSetStyleOp = z.infer<typeof TocSetStyleOpSchema>;
/** Parsed `index.addMarker` op. */
export type IndexAddMarkerOp = z.infer<typeof IndexAddMarkerOpSchema>;
/** Parsed `index.generate` op. */
export type IndexGenerateOp = z.infer<typeof IndexGenerateOpSchema>;
/** Parsed `footnote.insert` op. */
export type FootnoteInsertOp = z.infer<typeof FootnoteInsertOpSchema>;
/** Parsed `footnote.setOptions` op. */
export type FootnoteSetOptionsOp = z.infer<typeof FootnoteSetOptionsOpSchema>;
/** Parsed `endnote.insert` op. */
export type EndnoteInsertOp = z.infer<typeof EndnoteInsertOpSchema>;
/** Parsed `endnote.setOptions` op. */
export type EndnoteSetOptionsOp = z.infer<typeof EndnoteSetOptionsOpSchema>;
/** Parsed `note.convert` op. */
export type NoteConvertOp = z.infer<typeof NoteConvertOpSchema>;
/** Parsed `anchor.remove` op. */
export type AnchorRemoveOp = z.infer<typeof AnchorRemoveOpSchema>;
/** Parsed `xref.remove` op. */
export type XrefRemoveOp = z.infer<typeof XrefRemoveOpSchema>;
/** Parsed `footnote.remove` op. */
export type FootnoteRemoveOp = z.infer<typeof FootnoteRemoveOpSchema>;
/** Parsed `endnote.remove` op. */
export type EndnoteRemoveOp = z.infer<typeof EndnoteRemoveOpSchema>;
/** Parsed `footnote.setContent` op. */
export type FootnoteSetContentOp = z.infer<typeof FootnoteSetContentOpSchema>;
/** Parsed `endnote.setContent` op. */
export type EndnoteSetContentOp = z.infer<typeof EndnoteSetContentOpSchema>;
/** Parsed `index.removeMarker` op. */
export type IndexRemoveMarkerOp = z.infer<typeof IndexRemoveMarkerOpSchema>;
/** Parsed `toc.deleteStyle` op. */
export type TocDeleteStyleOp = z.infer<typeof TocDeleteStyleOpSchema>;
/** Parsed `xref.deleteFormat` op. */
export type XrefDeleteFormatOp = z.infer<typeof XrefDeleteFormatOpSchema>;

/** Ops that require explicit human approval regardless of mode (D-8). */
export const DESTRUCTIVE_OPS = [
  "frame.delete",
  "press",
  "copy",
  "requestSave",
  "anchor.remove",
  "xref.remove",
  "footnote.remove",
  "endnote.remove",
  "index.removeMarker",
  "toc.deleteStyle",
  "xref.deleteFormat",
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
