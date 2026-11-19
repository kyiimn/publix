import { z } from "zod";
import {
  LayoutOpSchema,
  TableEditSchema,
  TextWrapOffsetSchema,
} from "./layout-op.schema.js";

/**
 * MCP tool input schemas exposed by the layout agent surface.
 *
 * Read tools carry the session key so the client can validate the granted
 * scope (D-15). Write tools additionally require the optimistic-concurrency
 * preconditions (`baseRevision`, D-21) and an idempotency key so network
 * retries never duplicate a snapshot.
 *
 * @example
 * ```typescript
 * import { layoutFrameMoveSchema } from "@publix/dto";
 *
 * const input = layoutFrameMoveSchema.parse({
 *   layoutUid: "layout-1",
 *   sessionKey: "sk-...",
 *   id: "frame-a",
 *   left: 12.5,
 *   top: 40,
 *   baseRevision: 131,
 *   idempotencyKey: "01J...",
 *   intent: "기사 프레임을 2단 위치로 이동",
 * });
 * ```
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

/** `layout.layouts.list` — no arguments; agent identity comes from auth. */
export const layoutLayoutsListSchema = z.object({});

/** `layout.fonts.list` — active font resources (code-module read contract). */
export const layoutFontsListSchema = z.object({});

/** `layout.colors.list` — active color resources (code-module read contract). */
export const layoutColorsListSchema = z.object({});

/** `layout.styles.list` — active text style presets (code-module read contract). */
export const layoutStylesListSchema = z.object({});

/** `layout.units.get` — company typesetting unit settings. */
export const layoutUnitsGetSchema = z.object({});

/**
 * Media-scoped code list input (`editions`/`pages`/`regions`/`sections`).
 *
 * Accepts `mediaUid` directly or derives it from `layoutUid` (company-scoped).
 */
export const MediaScopedCodeListSchema = z
  .object({
    mediaUid: z.string().min(1).optional(),
    layoutUid: z.string().min(1).optional(),
  })
  .refine((v) => v.mediaUid !== undefined || v.layoutUid !== undefined, {
    message: "either mediaUid or layoutUid must be provided",
  });

/** `layout.editions.list` — active editions scoped by media. */
export const layoutEditionsListSchema = MediaScopedCodeListSchema;

/** `layout.pages.list` — active page codes scoped by media. */
export const layoutPagesListSchema = MediaScopedCodeListSchema;

/** `layout.regions.list` — active regions scoped by media. */
export const layoutRegionsListSchema = MediaScopedCodeListSchema;

/** `layout.sections.list` — active sections scoped by media. */
export const layoutSectionsListSchema = MediaScopedCodeListSchema;

/** `layout.session.attach` — first contact; no key exists yet. */
export const layoutSessionAttachSchema = z.object({
  layoutUid: z.string().min(1),
});

/** `layout.session.info` */
export const layoutSessionInfoSchema = LayoutSessionEnvelopeSchema.extend({
  layoutUid: z.string().min(1),
});

/** `layout.document.summary` */
export const layoutDocumentSummarySchema = LayoutSessionEnvelopeSchema.extend({
  layoutUid: z.string().min(1),
});

/** `layout.frame.get` */
export const layoutFrameGetSchema = LayoutSessionEnvelopeSchema.extend({
  layoutUid: z.string().min(1),
  frameId: z.string().min(1),
});

/** `layout.text.get` */
export const layoutTextGetSchema = LayoutSessionEnvelopeSchema.extend({
  layoutUid: z.string().min(1),
  frameId: z.string().min(1),
});

/** Maximum character count returned by a single `layout.text.charRects` call. */
export const MAX_CHAR_RECT_RANGE = 500;

/** Default character window size when `end` is omitted in `layout.text.charRects`. */
export const DEFAULT_CHAR_RECT_RANGE = 200;

/** `layout.text.charRects` — per-character mm rects for `[start, end)`. */
export const layoutTextCharRectsSchema = LayoutSessionEnvelopeSchema.extend({
  layoutUid: z.string().min(1),
  frameId: z.string().min(1),
  start: z.number().int().nonnegative().optional(),
  end: z.number().int().positive().optional(),
});

/** `layout.page.get` */
export const layoutPageGetSchema = LayoutSessionEnvelopeSchema.extend({
  layoutUid: z.string().min(1),
  pageId: z.string().min(1),
});

/** `layout.frame.move` */
export const layoutFrameMoveSchema = WriteEnvelopeSchema.extend({
  layoutUid: z.string().min(1),
  id: z.string().min(1),
  left: z.number(),
  top: z.number(),
});

/** `layout.frame.resize` */
export const layoutFrameResizeSchema = WriteEnvelopeSchema.extend({
  layoutUid: z.string().min(1),
  id: z.string().min(1),
  width: z.number().positive(),
  height: z.number().positive(),
});

/** `layout.frame.setProps` */
export const layoutFrameSetPropsSchema = WriteEnvelopeSchema.extend({
  layoutUid: z.string().min(1),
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
  // Converts the frame's position mode via the engine's `convertPosition`.
  convertPosition: z.enum(["static", "absolute"]).optional(),
});

/** `layout.frame.reorder` */
export const layoutFrameReorderSchema = WriteEnvelopeSchema.extend({
  layoutUid: z.string().min(1),
  frameIds: z.array(z.string().min(1)).min(1),
  parentId: z.string().min(1),
  anchor: z.object({
    frameId: z.string().min(1),
    position: z.enum(["before", "after"]),
  }),
});

/** `layout.frame.crossPage` */
export const layoutFrameCrossPageSchema = WriteEnvelopeSchema.extend({
  layoutUid: z.string().min(1),
  frameIds: z.array(z.string().min(1)).min(1),
  crossPageCount: z.number().int().nonnegative().optional(),
  crossPageDestWidth: z.number().nonnegative().optional(),
  crossPageDestWidthMm: z.number().nonnegative().optional(),
  placement: z.enum(["front", "preserve"]).optional(),
});

/** `layout.text.replace` — whole-content-model reconstruction (D-11). */
export const layoutTextReplaceSchema = WriteEnvelopeSchema.extend({
  layoutUid: z.string().min(1),
  id: z.string().min(1),
  content: z.unknown(),
});

/** `layout.text.style` — same re-injection path as replace (D-11). */
export const layoutTextStyleSchema = WriteEnvelopeSchema.extend({
  layoutUid: z.string().min(1),
  id: z.string().min(1),
  content: z.unknown(),
});

/** `layout.text.setProps` — edits the text frame's internal column grid. */
export const layoutTextSetPropsSchema = WriteEnvelopeSchema.extend({
  layoutUid: z.string().min(1),
  id: z.string().min(1),
  column: z
    .union([z.number().int().positive(), z.array(z.number().positive()).min(1)])
    .optional(),
  gap: z.union([z.number().nonnegative(), z.array(z.number().nonnegative())]).optional(),
});

/** `layout.image.setProps` */
export const layoutImageSetPropsSchema = WriteEnvelopeSchema.extend({
  layoutUid: z.string().min(1),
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

/** `layout.frame.create` */
export const layoutFrameCreateSchema = WriteEnvelopeSchema.extend({
  layoutUid: z.string().min(1),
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

/** `layout.frame.delete` (destructive — human approval enforced client-side) */
export const layoutFrameDeleteSchema = WriteEnvelopeSchema.extend({
  layoutUid: z.string().min(1),
  id: z.string().min(1),
});

/** `layout.page.setProps` */
export const layoutPageSetPropsSchema = WriteEnvelopeSchema.extend({
  layoutUid: z.string().min(1),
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

/**
 * `layout.table.edit`
 *
 * `edit` is the structural table edit descriptor; it is typed so the input is
 * self-describing in MCP tools/list (previously opaque `z.unknown()`).
 */
export const layoutTableEditSchema = WriteEnvelopeSchema.extend({
  layoutUid: z.string().min(1),
  id: z.string().min(1),
  edit: TableEditSchema,
});

/** `layout.thread.link` */
export const layoutThreadLinkSchema = WriteEnvelopeSchema.extend({
  layoutUid: z.string().min(1),
  sourceId: z.string().min(1),
  targetId: z.string().min(1),
  position: z.enum(["after", "before"]).optional(),
  force: z.boolean().optional(),
});

/** `layout.thread.unlink` */
export const layoutThreadUnlinkSchema = WriteEnvelopeSchema.extend({
  layoutUid: z.string().min(1),
  frameIds: z.array(z.string().min(1)).min(1),
});

/** `layout.thread.split` */
export const layoutThreadSplitSchema = WriteEnvelopeSchema.extend({
  layoutUid: z.string().min(1),
  id: z.string().min(1),
  at: z.enum(["before", "after"]).default("after"),
});

/** `layout.lockup.create` */
export const layoutLockupCreateSchema = WriteEnvelopeSchema.extend({
  layoutUid: z.string().min(1),
  frameIds: z.array(z.string().min(1)).min(2),
});

/** `layout.lockup.disband` */
export const layoutLockupDisbandSchema = WriteEnvelopeSchema.extend({
  layoutUid: z.string().min(1),
  frameIds: z.array(z.string().min(1)).default([]),
  lockupId: z.string().min(1).optional(),
});

/**
 * `layout.batch.apply` — multiple id-addressed ops in one atomic batch.
 *
 * `ops` is typed against the discriminated layout-op union so each entry is
 * self-describing in MCP tools/list (previously opaque `z.unknown()`).
 */
export const layoutBatchApplySchema = WriteEnvelopeSchema.extend({
  layoutUid: z.string().min(1),
  ops: z.array(LayoutOpSchema).min(1),
});

/** `layout.image.get` */
export const layoutImageGetSchema = LayoutSessionEnvelopeSchema.extend({
  layoutUid: z.string().min(1),
  frameId: z.string().min(1),
});

/** `layout.table.get` */
export const layoutTableGetSchema = LayoutSessionEnvelopeSchema.extend({
  layoutUid: z.string().min(1),
  frameId: z.string().min(1),
});

/** `layout.thread.get` */
export const layoutThreadGetSchema = LayoutSessionEnvelopeSchema.extend({
  layoutUid: z.string().min(1),
  frameId: z.string().min(1),
});

/** `layout.space.scan` — exactly one of pageId / frameId selects the scan target. */
export const layoutSpaceScanSchema = LayoutSessionEnvelopeSchema.extend({
  layoutUid: z.string().min(1),
  pageId: z.string().min(1).optional(),
  frameId: z.string().min(1).optional(),
}).refine((value) => (value.pageId === undefined) !== (value.frameId === undefined), {
  message: "exactly one of pageId or frameId must be provided",
});

/** `layout.undo` — client checks top-of-history ownership (D-17). */
export const layoutUndoSchema = WriteEnvelopeSchema.extend({
  layoutUid: z.string().min(1),
  historyId: z.string().min(1).optional(),
});

/**
 * `layout.content.articles` — 사이드바 리스트 필터 범위 내 override (CP-B4).
 *
 * `null`은 해당 필터 제거(사이드바에서 입력을 비우거나 제한을 해제하는 것과 동일).
 * `sectionUid`/`deptUid`/`search`/`isLock`/`baseCode`/`mediaUid`는 override 불가.
 *
 * @example
 * ```typescript
 * // 지면 조건 중 날짜만 다른 날짜로 바꾸고 판 필터는 제거한다.
 * ArticleConditionOverridesSchema.parse({ pubDate: "20261118", editionUid: null });
 * ```
 */
export const ArticleConditionOverridesSchema = z.object({
  pubDate: z.string().length(8).nullable().optional(),
  pageNumber: z.number().int().positive().nullable().optional(),
  editionUid: z.string().min(1).nullable().optional(),
  regionUid: z.string().min(1).nullable().optional(),
  isFixed: z.boolean().nullable().optional(),
});

/** `layout.content.images`용 — article override + `imageType` (`null`로 유형 필터 해제 가능). */
export const ImageConditionOverridesSchema = ArticleConditionOverridesSchema.extend({
  imageType: z.enum(["IMAGE", "CUT", "GRAPHIC"]).nullable().optional(),
});

/**
 * `layout.content.articles` — UI 사이드바 기본 필터(preset `'layout'`) + override.
 *
 * 기본 조건은 UI 기사 패널과 동일하다 (`mediaUid`, `pubDate`, `editionUid`, `pageNumber`, `isFixed: false`).
 * `regionUid`·`sectionUid`는 UI 기본값과 같이 생략한다. 정렬 기본은 `page asc` (CP-B7).
 */
export const layoutContentArticlesSchema = z.object({
  layoutUid: z.string().min(1),
  preset: z.enum(["layout", "media", "fixed"]).default("layout"),
  conditions: ArticleConditionOverridesSchema.optional(),
  sortBy: z.enum(["pubDate", "title", "createdAt", "page"]).default("page"),
  sortOrder: z.enum(["asc", "desc"]).default("asc"),
  page: z.number().int().positive().optional(),
  limit: z.number().int().positive().max(100).optional(),
  includeContent: z.boolean().default(false),
});

/** `layout.content.images` — 동일 구조 (`includeContent` 없음, image override 사용). */
export const layoutContentImagesSchema = z.object({
  layoutUid: z.string().min(1),
  preset: z.enum(["layout", "media", "fixed"]).default("layout"),
  conditions: ImageConditionOverridesSchema.optional(),
  sortBy: z.enum(["pubDate", "title", "createdAt", "page"]).default("page"),
  sortOrder: z.enum(["asc", "desc"]).default("asc"),
  page: z.number().int().positive().optional(),
  limit: z.number().int().positive().max(100).optional(),
});

/**
 * `layout.placeGun.place` — UID만 전달 (CP-B1).
 *
 * 정확히 `articleUid` XOR `imageUid` 중 하나여야 한다.
 *
 * @example
 * ```typescript
 * layoutPlaceGunPlaceSchema.parse({
 *   layoutUid: "layout-1",
 *   sessionKey: "sk-...",
 *   baseRevision: 12,
 *   idempotencyKey: "01J...",
 *   intent: "본문 프레임에 기사 배치",
 *   targetFrameId: "frame-body",
 *   articleUid: "article-123",
 * });
 * ```
 */
export const layoutPlaceGunPlaceSchema = WriteEnvelopeSchema.extend({
  layoutUid: z.string().min(1),
  targetFrameId: z.string().min(1),
  articleUid: z.string().min(1).optional(),
  imageUid: z.string().min(1).optional(),
  requireRole: z.boolean().default(true),
  overwrite: z.boolean().default(false),
  allowDuplicate: z.boolean().default(false),
  enforceConditions: z.boolean().default(true),
}).refine((value) => (value.articleUid === undefined) !== (value.imageUid === undefined), {
  message: "exactly one of articleUid or imageUid must be provided",
});

/** Parsed `layout.layouts.list` input. */
export type LayoutLayoutsListInput = z.infer<typeof layoutLayoutsListSchema>;
/** Parsed `layout.fonts.list` input. */
export type LayoutFontsListInput = z.infer<typeof layoutFontsListSchema>;
/** Parsed `layout.colors.list` input. */
export type LayoutColorsListInput = z.infer<typeof layoutColorsListSchema>;
/** Parsed `layout.styles.list` input. */
export type LayoutStylesListInput = z.infer<typeof layoutStylesListSchema>;
/** Parsed `layout.units.get` input. */
export type LayoutUnitsGetInput = z.infer<typeof layoutUnitsGetSchema>;
/** Parsed `layout.session.attach` input. */
export type LayoutSessionAttachInput = z.infer<typeof layoutSessionAttachSchema>;
/** Parsed `layout.session.info` input. */
export type LayoutSessionInfoInput = z.infer<typeof layoutSessionInfoSchema>;
/** Parsed `layout.document.summary` input. */
export type LayoutDocumentSummaryInput = z.infer<typeof layoutDocumentSummarySchema>;
/** Parsed `layout.frame.get` input. */
export type LayoutFrameGetInput = z.infer<typeof layoutFrameGetSchema>;
/** Parsed `layout.text.get` input. */
export type LayoutTextGetInput = z.infer<typeof layoutTextGetSchema>;
/** Parsed `layout.text.charRects` input. */
export type LayoutTextCharRectsInput = z.infer<typeof layoutTextCharRectsSchema>;
/** Parsed `layout.page.get` input. */
export type LayoutPageGetInput = z.infer<typeof layoutPageGetSchema>;
/** Parsed `layout.frame.move` input. */
export type LayoutFrameMoveInput = z.infer<typeof layoutFrameMoveSchema>;
/** Parsed `layout.frame.resize` input. */
export type LayoutFrameResizeInput = z.infer<typeof layoutFrameResizeSchema>;
/** Parsed `layout.frame.setProps` input. */
export type LayoutFrameSetPropsInput = z.infer<typeof layoutFrameSetPropsSchema>;
/** Parsed `layout.frame.reorder` input. */
export type LayoutFrameReorderInput = z.infer<typeof layoutFrameReorderSchema>;
/** Parsed `layout.frame.crossPage` input. */
export type LayoutFrameCrossPageInput = z.infer<typeof layoutFrameCrossPageSchema>;
/** Parsed `layout.text.replace` input. */
export type LayoutTextReplaceInput = z.infer<typeof layoutTextReplaceSchema>;
/** Parsed `layout.text.style` input. */
export type LayoutTextStyleInput = z.infer<typeof layoutTextStyleSchema>;
/** Parsed `layout.text.setProps` input. */
export type LayoutTextSetPropsInput = z.infer<typeof layoutTextSetPropsSchema>;
/** Parsed `layout.frame.create` input. */
export type LayoutFrameCreateInput = z.infer<typeof layoutFrameCreateSchema>;
/** Parsed `layout.image.setProps` input. */
export type LayoutImageSetPropsInput = z.infer<typeof layoutImageSetPropsSchema>;
/** Parsed `layout.frame.delete` input. */
export type LayoutFrameDeleteInput = z.infer<typeof layoutFrameDeleteSchema>;
/** Parsed `layout.page.setProps` input. */
export type LayoutPageSetPropsInput = z.infer<typeof layoutPageSetPropsSchema>;
/** Parsed `layout.table.edit` input. */
export type LayoutTableEditInput = z.infer<typeof layoutTableEditSchema>;
/** Parsed `layout.thread.link` input. */
export type LayoutThreadLinkInput = z.infer<typeof layoutThreadLinkSchema>;
/** Parsed `layout.thread.unlink` input. */
export type LayoutThreadUnlinkInput = z.infer<typeof layoutThreadUnlinkSchema>;
/** Parsed `layout.thread.split` input. */
export type LayoutThreadSplitInput = z.infer<typeof layoutThreadSplitSchema>;
/** Parsed `layout.lockup.create` input. */
export type LayoutLockupCreateInput = z.infer<typeof layoutLockupCreateSchema>;
/** Parsed `layout.lockup.disband` input. */
export type LayoutLockupDisbandInput = z.infer<typeof layoutLockupDisbandSchema>;
/** Parsed `layout.batch.apply` input. */
export type LayoutBatchApplyInput = z.infer<typeof layoutBatchApplySchema>;
/** Parsed `layout.image.get` input. */
export type LayoutImageGetInput = z.infer<typeof layoutImageGetSchema>;
/** Parsed `layout.table.get` input. */
export type LayoutTableGetInput = z.infer<typeof layoutTableGetSchema>;
/** Parsed `layout.thread.get` input. */
export type LayoutThreadGetInput = z.infer<typeof layoutThreadGetSchema>;
/** Parsed `layout.space.scan` input. */
export type LayoutSpaceScanInput = z.infer<typeof layoutSpaceScanSchema>;
/** Parsed `layout.undo` input. */
export type LayoutUndoInput = z.infer<typeof layoutUndoSchema>;
/** Parsed article condition overrides. */
export type ArticleConditionOverrides = z.infer<typeof ArticleConditionOverridesSchema>;
/** Parsed image condition overrides. */
export type ImageConditionOverrides = z.infer<typeof ImageConditionOverridesSchema>;
/** Parsed `layout.content.articles` input. */
export type LayoutContentArticlesInput = z.infer<typeof layoutContentArticlesSchema>;
/** Parsed `layout.content.images` input. */
export type LayoutContentImagesInput = z.infer<typeof layoutContentImagesSchema>;
/** Parsed `layout.placeGun.place` input. */
export type LayoutPlaceGunPlaceInput = z.infer<typeof layoutPlaceGunPlaceSchema>;
/** Parsed media-scoped code list input (`editions`/`pages`/`regions`/`sections`). */
export type MediaScopedCodeListInput = z.infer<typeof MediaScopedCodeListSchema>;
