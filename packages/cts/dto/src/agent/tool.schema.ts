import { z } from "zod";
import {
  BatchApplyParamsSchema,
  DocumentSummaryParamsSchema,
  EmptyParamsSchema,
  FrameCreateParamsSchema,
  FrameCrossPageParamsSchema,
  FrameDeleteParamsSchema,
  FrameIdParamsSchema,
  FrameMoveParamsSchema,
  FrameReorderParamsSchema,
  FrameResizeParamsSchema,
  FrameSetPropsParamsSchema,
  ImageSetPropsParamsSchema,
  LockupCreateParamsSchema,
  LockupDisbandParamsSchema,
  PageIdParamsSchema,
  PageSetPropsParamsSchema,
  SpaceScanParamsSchema,
  StylesListParamsSchema,
  TableEditParamsSchema,
  TextCharRectsParamsSchema,
  TextReplaceParamsSchema,
  TextSetPropsParamsSchema,
  TextStyleParamsSchema,
  ThreadLinkParamsSchema,
  ThreadSplitParamsSchema,
  ThreadUnlinkParamsSchema,
  UndoParamsSchema,
  WebMcpWriteEnvelopeSchema,
} from "@publix/dto";

/**
 * MCP tool input schemas exposed by the layout agent surface.
 *
 * Pure editor parameter schemas live in `@publix/dto` (`tool-catalog.ts`) and
 * are composed here with CTS remote session/optimistic-concurrency envelopes
 * (`layoutUid`, `sessionKey`, `baseRevision`, `idempotencyKey`, `intent`).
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
export const layoutLayoutsListSchema = EmptyParamsSchema;

/** `layout.fonts.list` — active font resources (code-module read contract). */
export const layoutFontsListSchema = EmptyParamsSchema;

/** `layout.colors.list` — active color resources (code-module read contract). */
export const layoutColorsListSchema = EmptyParamsSchema;

/** `layout.styles.list` — active text style presets (optional `styleType` filter). */
export const layoutStylesListSchema = StylesListParamsSchema;

/** `layout.units.get` — company typesetting unit settings. */
export const layoutUnitsGetSchema = EmptyParamsSchema;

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

/** WebMCP variant of media-scoped code list (uses active editor media when omitted). */
export const WebMcpMediaCodeListSchema = z.object({
  mediaUid: z.string().min(1).optional(),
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
export const layoutSessionInfoSchema = RemoteReadEnvelopeSchema;

/** `layout.document.summary` */
export const layoutDocumentSummarySchema = RemoteReadEnvelopeSchema.extend(
  DocumentSummaryParamsSchema.shape,
);

/** `layout.frame.get` */
export const layoutFrameGetSchema = RemoteReadEnvelopeSchema.extend(FrameIdParamsSchema.shape);

/** `layout.text.get` */
export const layoutTextGetSchema = RemoteReadEnvelopeSchema.extend(FrameIdParamsSchema.shape);

/** `layout.text.charRects` — per-character mm rects for `[start, end)`. */
export const layoutTextCharRectsSchema = RemoteReadEnvelopeSchema.extend(
  TextCharRectsParamsSchema.shape,
);

/** `layout.page.get` */
export const layoutPageGetSchema = RemoteReadEnvelopeSchema.extend(PageIdParamsSchema.shape);

/** `layout.frame.move` */
export const layoutFrameMoveSchema = RemoteWriteEnvelopeSchema.extend(FrameMoveParamsSchema.shape);

/** `layout.frame.resize` */
export const layoutFrameResizeSchema = RemoteWriteEnvelopeSchema.extend(
  FrameResizeParamsSchema.shape,
);

/** `layout.frame.setProps` */
export const layoutFrameSetPropsSchema = RemoteWriteEnvelopeSchema.extend(
  FrameSetPropsParamsSchema.shape,
);

/** `layout.frame.reorder` */
export const layoutFrameReorderSchema = RemoteWriteEnvelopeSchema.extend(
  FrameReorderParamsSchema.shape,
);

/** `layout.frame.crossPage` */
export const layoutFrameCrossPageSchema = RemoteWriteEnvelopeSchema.extend(
  FrameCrossPageParamsSchema.shape,
);

/** `layout.text.replace` — whole-content-model reconstruction (D-11). */
export const layoutTextReplaceSchema = RemoteWriteEnvelopeSchema.extend(
  TextReplaceParamsSchema.shape,
);

/** `layout.text.style` — same re-injection path as replace (D-11). */
export const layoutTextStyleSchema = RemoteWriteEnvelopeSchema.extend(TextStyleParamsSchema.shape);

/** `layout.text.setProps` — edits the text frame's internal column grid. */
export const layoutTextSetPropsSchema = RemoteWriteEnvelopeSchema.extend(
  TextSetPropsParamsSchema.shape,
);

/** `layout.image.setProps` */
export const layoutImageSetPropsSchema = RemoteWriteEnvelopeSchema.extend(
  ImageSetPropsParamsSchema.shape,
);

/** `layout.frame.create` */
export const layoutFrameCreateSchema = RemoteWriteEnvelopeSchema.extend(
  FrameCreateParamsSchema.shape,
);

/** `layout.frame.delete` (destructive — human approval enforced client-side) */
export const layoutFrameDeleteSchema = RemoteWriteEnvelopeSchema.extend(
  FrameDeleteParamsSchema.shape,
);

/** `layout.page.setProps` */
export const layoutPageSetPropsSchema = RemoteWriteEnvelopeSchema.extend(
  PageSetPropsParamsSchema.shape,
);

/**
 * `layout.table.edit`
 *
 * `edit` is the structural table edit descriptor; it is typed so the input is
 * self-describing in MCP tools/list.
 */
export const layoutTableEditSchema = RemoteWriteEnvelopeSchema.extend(TableEditParamsSchema.shape);

/** `layout.thread.link` */
export const layoutThreadLinkSchema = RemoteWriteEnvelopeSchema.extend(
  ThreadLinkParamsSchema.shape,
);

/** `layout.thread.unlink` */
export const layoutThreadUnlinkSchema = RemoteWriteEnvelopeSchema.extend(
  ThreadUnlinkParamsSchema.shape,
);

/** `layout.thread.split` */
export const layoutThreadSplitSchema = RemoteWriteEnvelopeSchema.extend(
  ThreadSplitParamsSchema.shape,
);

/** `layout.lockup.create` */
export const layoutLockupCreateSchema = RemoteWriteEnvelopeSchema.extend(
  LockupCreateParamsSchema.shape,
);

/** `layout.lockup.disband` */
export const layoutLockupDisbandSchema = RemoteWriteEnvelopeSchema.extend(
  LockupDisbandParamsSchema.shape,
);

/** `layout.batch.apply` — multiple id-addressed ops in one atomic batch. */
export const layoutBatchApplySchema = RemoteWriteEnvelopeSchema.extend(
  BatchApplyParamsSchema.shape,
);

/** `layout.image.get` */
export const layoutImageGetSchema = RemoteReadEnvelopeSchema.extend(FrameIdParamsSchema.shape);

/** `layout.table.get` */
export const layoutTableGetSchema = RemoteReadEnvelopeSchema.extend(FrameIdParamsSchema.shape);

/** `layout.thread.get` */
export const layoutThreadGetSchema = RemoteReadEnvelopeSchema.extend(FrameIdParamsSchema.shape);

/** `layout.space.scan` — exactly one of pageId / frameId selects the scan target. */
export const layoutSpaceScanSchema = RemoteReadEnvelopeSchema.extend(
  SpaceScanParamsSchema.shape,
).refine((value) => (value.pageId === undefined) !== (value.frameId === undefined), {
  message: "exactly one of pageId or frameId must be provided",
});

/** `layout.undo` — client checks top-of-history ownership (D-17). */
export const layoutUndoSchema = RemoteWriteEnvelopeSchema.extend(UndoParamsSchema.shape);

/**
 * `layout.content.articles` — 사이드바 리스트 필터 범위 내 override (CP-B4).
 *
 * `null`은 해당 필터 제거(사이드바에서 입력을 비우거나 제한을 해제하는 것과 동일).
 * `sectionUid`/`deptUid`/`search`/`isLock`/`baseCode`/`mediaUid`는 override 불가.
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

/** Pure query parameters for `layout.content.articles` (shared by MCP and WebMCP). */
export const ContentArticlesParamsSchema = z.object({
  preset: z.enum(["layout", "media", "fixed"]).default("layout"),
  conditions: ArticleConditionOverridesSchema.optional(),
  sortBy: z.enum(["pubDate", "title", "createdAt", "page"]).default("page"),
  sortOrder: z.enum(["asc", "desc"]).default("asc"),
  page: z.number().int().positive().optional(),
  limit: z.number().int().positive().max(100).optional(),
  includeContent: z.boolean().default(false),
});

/** Pure query parameters for `layout.content.images` (shared by MCP and WebMCP). */
export const ContentImagesParamsSchema = z.object({
  preset: z.enum(["layout", "media", "fixed"]).default("layout"),
  conditions: ImageConditionOverridesSchema.optional(),
  sortBy: z.enum(["pubDate", "title", "createdAt", "page"]).default("page"),
  sortOrder: z.enum(["asc", "desc"]).default("asc"),
  page: z.number().int().positive().optional(),
  limit: z.number().int().positive().max(100).optional(),
});

/** `layout.content.articles` — UI 사이드바 기본 필터(preset `'layout'`) + override. */
export const layoutContentArticlesSchema = ContentArticlesParamsSchema.extend({
  layoutUid: z.string().min(1),
});

/** `layout.content.images` — 동일 구조 (`includeContent` 없음, image override 사용). */
export const layoutContentImagesSchema = ContentImagesParamsSchema.extend({
  layoutUid: z.string().min(1),
});

/** Pure domain parameters for `layout.placeGun.place` (without transport envelope). */
export const PlaceGunPlaceParamsSchema = z.object({
  targetFrameId: z.string().min(1),
  articleUid: z.string().min(1).optional(),
  imageUid: z.string().min(1).optional(),
  requireRole: z.boolean().default(true),
  overwrite: z.boolean().default(false),
  allowDuplicate: z.boolean().default(false),
  enforceConditions: z.boolean().default(true),
});

/** WebMCP schema for `layout.placeGun.place` (`intent` + optional `baseRevision` + pure params). */
export const WebMcpPlaceGunPlaceSchema = WebMcpWriteEnvelopeSchema.extend(
  PlaceGunPlaceParamsSchema.shape,
);

/** `layout.placeGun.place` — UID만 전달 (CP-B1). 정확히 `articleUid` XOR `imageUid`. */
export const layoutPlaceGunPlaceSchema = RemoteWriteEnvelopeSchema.extend(
  PlaceGunPlaceParamsSchema.shape,
).refine((value) => (value.articleUid === undefined) !== (value.imageUid === undefined), {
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
/** Parsed WebMCP `layout.placeGun.place` input. */
export type WebMcpPlaceGunPlaceInput = z.infer<typeof WebMcpPlaceGunPlaceSchema>;
/** Parsed WebMCP `layout.content.articles` input. */
export type WebMcpContentArticlesInput = z.infer<typeof ContentArticlesParamsSchema>;
/** Parsed WebMCP `layout.content.images` input. */
export type WebMcpContentImagesInput = z.infer<typeof ContentImagesParamsSchema>;
