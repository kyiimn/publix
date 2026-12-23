import {
  LayoutFrameElement,
  LayoutImageElement,
  LayoutPageElement,
  LayoutTableCellElement,
  LayoutTableElement,
  LayoutTextFrameElement,
  type FrameData,
  type FrameRole,
  type LayoutDocumentElement,
  type PlaceGunContentPlan,
  type PlaceGunItem,
  type TableCellSelection,
  type TableCellData,
  type TableRowData,
  type TableRowHeightMode,
  type TextInlineData,
} from "layout-element";
import {
  DEFAULT_CROSS_REF_FORMATS,
  DEFAULT_ENDNOTE_OPTIONS,
  DEFAULT_FOOTNOTE_OPTIONS,
  applyMasterToPages,
  canonicalizeTocStyle,
  collectTextFramesInReadingOrder,
  collectEffectiveMasterFramesForSlot,
  connectPrimaryTextFlow,
  detachMasterFrameOnPage,
  endpointsToLineFrameRect,
  genUUID,
  overrideAllMasterFramesOnPage,
  overrideMasterFrameOnPage,
  reapplyMasterPreservingContent,
  resolveLineStyle,
  resolvePageSlotPos,
  resolveProjectedHierarchyFromElement,
  setPageSectionName,
  syncDocumentSpreadMargins,
  type DocumentData,
  type EditManager,
  type EndnoteOptions,
  type FootnoteOptions,
} from "layout-element/react";
import { ErrorCode } from "@publix/core";
import {
  layoutOpTargetIds,
  type ApplyResult,
  type FrameAlignOp,
  type FrameCreateOp,
  type FrameCrossPageOp,
  type FrameDeleteOp,
  type FrameDistributeOp,
  type FrameMoveOp,
  type FrameReorderOp,
  type FrameResizeOp,
  type FrameSetPropsOp,
  type ImageSetPropsOp,
  type LayoutOp,
  type LockupCreateOp,
  type LockupDisbandOp,
  type MasterApplyOp,
  type MasterConnectPrimaryTextFlowOp,
  type MasterDetachOp,
  type MasterOverrideAllOp,
  type MasterOverrideOp,
  type MasterReapplyLayoutOp,
  type PageAddOp,
  type PageSetPropsOp,
  type PageSetSectionOp,
  type AnchorInsertOp,
  type XrefInsertOp,
  type XrefUpdateAllOp,
  type TocGenerateOp,
  type TocUpdateOp,
  type TocSetStyleOp,
  type IndexAddMarkerOp,
  type IndexGenerateOp,
  type FootnoteInsertOp,
  type FootnoteSetOptionsOp,
  type EndnoteInsertOp,
  type EndnoteSetOptionsOp,
  type NoteConvertOp,
  type AnchorRemoveOp,
  type XrefRemoveOp,
  type FootnoteRemoveOp,
  type EndnoteRemoveOp,
  type FootnoteSetContentOp,
  type EndnoteSetContentOp,
  type IndexRemoveMarkerOp,
  type TocDeleteStyleOp,
  type XrefDeleteFormatOp,
  type PlaceGunPlaceOp,
  type TableEditOp,
  type TableThreadOp,
  type TableSplitOp,
  type TextReplaceOp,
  type TextSetPropsOp,
  type TextStyleOp,
  type ThreadLinkOp,
  type ThreadSplitOp,
  type ThreadUnlinkOp,
} from "@publix/dto";
import { readPageDataFlushed } from "./read-page-data";
import { beginMutationBatch, endMutationBatch } from "../components/util/mutation-batch";
import { applyProgressiveRendering } from "../components/util/layout-editor-utils";
import { PROTECTED_ROLES } from "../components/frame/frame-role";
import { insertPages } from "../components/page/page-edit-ops";
import {
  buildNewPage,
  resolveNewPageContext,
} from "../components/page/page-add-core";
import type { SnapshotActor } from "../hooks/use-editor-history";

/**
 * Client-side command adapter: translates id-addressed ops into engine calls,
 * compensates for setters that fire no EditManager event, and pushes exactly
 * one undo snapshot per batch (C-4, §7.4, §7.5).
 *
 * The batch is atomic from the editor's perspective:
 * - statically-checkable input is validated in a preflight pass before any
 *   mutation (so an invalid op never leaves partial state behind);
 * - engine rejections abort the remaining ops and fail the whole batch;
 * - a failed batch rolls the DOM back to the pre-batch snapshot, so nothing is
 *   ever applied unless every op succeeded.
 *
 * Selection-based engine APIs are never used. Structural table edits that the
 * engine only exposes through selection-coordinate APIs are implemented by
 * rewriting `TableData` (id-keyed reconcile) with occupancy maps mirroring the
 * engine's `_insertRow`/`_deleteRow`/`_insertCol`/`_deleteCol` semantics.
 */

/** Snapshot metadata written by the adapter for agent-driven edits. */
export type AgentSnapshotMeta = {
  actor: SnapshotActor;
  label: string;
};

/** Dependencies required to apply a batch against a mounted editor. */
export type ApplyOpsDeps = {
  element: LayoutDocumentElement;
  manager: EditManager;
  /** Pushes one snapshot for the batch; returns its history id or null when deduped. */
  pushSnapshot: (data: DocumentData, meta: AgentSnapshotMeta) => string | null;
  /** True while an undo/redo restore is in flight — remote ops are rejected then (§7.5). */
  isRestoring: () => boolean;
  /** Currently focused text frame id — text injection on it is rejected (R-5). */
  focusedTextFrameId: string | null;
  /** Currently focused footnote id — note mutation/removal/conversion on it is rejected (R-5). */
  focusedNoteId?: string | null;
  /** Current client-owned revision before this batch. */
  revision: number;
  /** Reads the client revision AFTER the batch (snapshot push may bump it). */
  getRevision: () => number;
  /** Ensures the page containing `id` is mounted (parked-page editing). */
  ensureMounted: (id: string) => void;
  /** 활성 면 id — `page.add`의 after-active/before-active 앵커(미지정 시 앵커 없음 폴백). */
  getActivePageId?: () => string | null;
};

/** Successful batch application. */
export type ApplyOpsSuccess = {
  ok: true;
  result: ApplyResult;
  /** Frames injected by `placeGun.place` in this batch — client-only, never serialized. */
  placedFrames?: LayoutFrameElement[];
};

/** Rejected batch application — nothing was applied (atomic preflight or rollback). */
export type ApplyOpsFailure = {
  ok: false;
  code: ErrorCode;
  message: string;
  revision: number;
  /** Structured context for the agent (e.g. missing roles, conflicting uid). */
  details?: unknown;
};

/** Result of applying a batch. */
export type ApplyOpsOutcome = ApplyOpsSuccess | ApplyOpsFailure;

const FRAME_ROLES: readonly FrameRole[] = [
  "group-article",
  "body",
  "image",
  "title",
  "caption",
  "group-image",
  "header",
  "ad",
  "none",
];

const isFrameRole = (value: string): value is FrameRole =>
  (FRAME_ROLES as readonly string[]).includes(value);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const findById = (root: LayoutDocumentElement, id: string): Element | null =>
  root.querySelector(`#${CSS.escape(id)}`);

const resolveFrame = (
  root: LayoutDocumentElement,
  id: string,
): LayoutFrameElement | null => {
  const target = findById(root, id);
  return target instanceof LayoutFrameElement ? target : null;
};

const resolveTextFrame = (
  root: LayoutDocumentElement,
  id: string,
): LayoutTextFrameElement | null => {
  const target = findById(root, id);
  if (target instanceof LayoutTextFrameElement) return target;
  if (target instanceof LayoutFrameElement) {
    const nested = target.querySelector("x-layout-text-frame");
    return nested instanceof LayoutTextFrameElement ? nested : null;
  }
  return null;
};

/**
 * frame.align/frame.distribute 공통 — 이전 `(left, top)`을 `frame.move` 역연산으로
 * 역순 기록한다 (가장 마지막 대상이 가장 먼저 복원되도록 unshift).
 *
 * @param prevStates - 실행 전 대상 프레임의 left/top 스냅샷
 * @param inverseOps - 역연산 누적 배열
 * @returns 없음
 * @throws 없음
 */
const resolveLongDocTextFrameId = (
  deps: ApplyOpsDeps,
  frameId: string,
): { ok: true; textFrameId: string } | { ok: false; code: typeof ErrorCode.OP_INVALID | typeof ErrorCode.OP_NOT_ALLOWED | typeof ErrorCode.TEXT_FOCUSED; message: string } => {
  const tf = resolveTextFrame(deps.element, frameId);
  if (tf) {
    if (isProtectedTarget(tf)) {
      return { ok: false, code: ErrorCode.OP_NOT_ALLOWED, message: `Target is protected: ${frameId}` };
    }
    if (deps.focusedTextFrameId && deps.focusedTextFrameId === tf.id) {
      return { ok: false, code: ErrorCode.TEXT_FOCUSED, message: `Cannot mutate focused text frame: ${tf.id}` };
    }
    return { ok: true, textFrameId: tf.id };
  }
  const pages = deps.element.data.pages ?? [];
  for (const page of pages) {
    const pairs = collectTextFramesInReadingOrder(page.children, { includeHidden: true, includeTables: true });
    for (const { frame, textFrame } of pairs) {
      if (textFrame.id === frameId || frame.id === frameId) {
        const tfId = textFrame.id ?? frame.id;
        if (!tfId) continue;
        if (frame.lock) {
          return { ok: false, code: ErrorCode.OP_NOT_ALLOWED, message: `Target is protected: ${frameId}` };
        }
        if (deps.focusedTextFrameId && deps.focusedTextFrameId === tfId) {
          return { ok: false, code: ErrorCode.TEXT_FOCUSED, message: `Cannot mutate focused text frame: ${tfId}` };
        }
        return { ok: true, textFrameId: tfId };
      }
    }
  }
  return { ok: false, code: ErrorCode.OP_INVALID, message: `Unknown text frame: ${frameId}` };
};

const recordFrameMoveInverses = (
  prevStates: ReadonlyArray<{ id: string; left: number; top: number }>,
  inverseOps: LayoutOp[],
): void => {
  for (let i = prevStates.length - 1; i >= 0; i -= 1) {
    const s = prevStates[i];
    if (s === undefined) continue;
    inverseOps.unshift({ op: "frame.move", id: s.id, left: s.left, top: s.top });
  }
};

/**
 * convert-absolute 역연산 — `convertPosition: 'static'`으로 이전 position 모드를
 * 복원한다. `frame.move`(컬럼/라인 복원)보다 앞에 배치되도록 unshift한다.
 *
 * @param prevStates - 실행 전 대상 프레임의 left/top 스냅샷
 * @param inverseOps - 역연산 누적 배열
 * @returns 없음
 * @throws 없음
 */
const recordPositionRestoreInverses = (
  prevStates: ReadonlyArray<{ id: string; position: "static" | "absolute"; isSpan: boolean }>,
  inverseOps: LayoutOp[],
): void => {
  for (let i = prevStates.length - 1; i >= 0; i -= 1) {
    const s = prevStates[i];
    if (s !== undefined && s.position === "static" && !s.isSpan) {
      inverseOps.unshift({ op: "frame.setProps", id: s.id, convertPosition: "static" });
    }
  }
};

const executeAlignOrDistribute = (
  deps: { element: LayoutDocumentElement; manager: EditManager },
  frameIds: readonly string[],
  staticPolicy: "snap-grid" | "convert-absolute" | undefined,
  reference: "auto" | "selection" | "key-object" | "margin" | "page" | "spread" | undefined,
  opLabel: "frame.align" | "frame.distribute",
  run: () => boolean,
  inverseOps: LayoutOp[],
  warnings: string[],
): void => {
  const expandedIds = new Set<string>();
  for (const frameId of frameIds) {
    const lockup = deps.manager.getLockupOfFrame(frameId);
    if (lockup) {
      for (const mid of lockup.memberIds) expandedIds.add(mid);
    } else {
      expandedIds.add(frameId);
    }
  }
  const prevStates = [...expandedIds].flatMap(frameId => {
    const frame = resolveFrame(deps.element, frameId);
    return frame
      ? [{
          id: frameId,
          left: frame.left,
          top: frame.top,
          position: frame.position,
          parentElement: frame.parentElement,
          isSpan: frame.crossPage !== undefined && frame.crossPage.destCount >= 1,
        }]
      : [];
  });
  const ok = run();
  // false는 no-op(이미 정렬) 또는 거부 — 역연산 없이 성공으로 간주한다.
  if (ok) {
    recordFrameMoveInverses(prevStates, inverseOps);
    if (staticPolicy === "convert-absolute") {
      recordPositionRestoreInverses(prevStates, inverseOps);
    }
    const reparented = prevStates.some(s => {
      const current = resolveFrame(deps.element, s.id);
      return current !== null && current.parentElement !== s.parentElement;
    });
    if (reference === "spread" || reparented || prevStates.some(s => s.isSpan)) {
      warnings.push(
        `${opLabel} inverse restores left/top only; crossPage/reparent changes require client history rollback`,
      );
    }
  }
};

const resolvePage = (
  root: LayoutDocumentElement,
  id: string,
): LayoutPageElement | null => {
  const target = findById(root, id);
  return target instanceof LayoutPageElement ? target : null;
};

const resolveImage = (
  root: LayoutDocumentElement,
  id: string,
): LayoutImageElement | null => {
  const target = findById(root, id);
  if (target instanceof LayoutImageElement) return target;
  if (target instanceof LayoutFrameElement) {
    const nested = target.querySelector("x-layout-image");
    return nested instanceof LayoutImageElement ? nested : null;
  }
  return null;
};

const resolveTable = (
  root: LayoutDocumentElement,
  id: string,
): LayoutTableElement | null => {
  const target = findById(root, id);
  if (target instanceof LayoutTableElement) return target;
  if (target instanceof LayoutFrameElement) {
    const nested = target.querySelector("x-layout-table");
    return nested instanceof LayoutTableElement ? nested : null;
  }
  return null;
};

const resolveTableCell = (
  root: LayoutDocumentElement,
  id: string,
): LayoutTableCellElement | null => {
  const target = findById(root, id);
  return target instanceof LayoutTableCellElement ? target : null;
};

const findTableStoryForTable = (
  root: LayoutDocumentElement,
  table: LayoutTableElement,
): NonNullable<LayoutDocumentElement['tableStories']>[number] | null => {
  const stories = root.tableStories ?? [];
  if (stories.length === 0) return null;
  const parentFrameId = table.parentElement?.localName === 'x-layout-frame' ? table.parentElement.id : '';
  const tableId = table.id;
  return (
    stories.find(
      (s) =>
        (parentFrameId !== '' && s.frameIds.includes(parentFrameId)) ||
        (tableId !== '' && s.table?.id === tableId),
    ) ?? null
  );
};

const resolveContainer = (
  root: LayoutDocumentElement,
  id: string,
): LayoutPageElement | LayoutFrameElement | LayoutTableCellElement | null => {
  const target = findById(root, id);
  if (
    target instanceof LayoutPageElement ||
    target instanceof LayoutFrameElement ||
    target instanceof LayoutTableCellElement
  ) {
    return target;
  }
  return null;
};

/** True when a frame is locked or is a protected role (ad/header), itself or an ancestor. */
const isProtectedFrame = (frame: LayoutFrameElement): boolean => {
  if (frame.lock === true) return true;
  if (PROTECTED_ROLES.has(frame.role)) return true;
  let parent: Element | null = frame.parentElement;
  while (parent !== null) {
    if (
      parent instanceof LayoutFrameElement &&
      (parent.lock === true || PROTECTED_ROLES.has(parent.role))
    ) {
      return true;
    }
    parent = parent.parentElement;
  }
  return false;
};

/** Returns the nearest containing frame for an element (or itself), else null. */
const containingFrame = (el: Element | null): LayoutFrameElement | null => {
  if (el === null) return null;
  if (el instanceof LayoutFrameElement) return el;
  const ancestor = el.closest("x-layout-frame");
  return ancestor instanceof LayoutFrameElement ? ancestor : null;
};

/** True when an element lives inside a locked or protected (ad/header) frame. */
const isProtectedTarget = (el: Element | null): boolean => {
  const frame = containingFrame(el);
  return frame !== null && isProtectedFrame(frame);
};

const fail = (
  code: ErrorCode,
  message: string,
  revision: number,
  details?: unknown,
): ApplyOpsFailure => ({
  ok: false,
  code,
  message,
  revision,
  ...(details !== undefined && { details }),
});

/**
 * placeGun.place 주입 후 plan targets가 모두 sourceId를 받았는지 검증한다.
 *
 * requireRole이 강제된 시점에는 missingRoles가 비어 있으므로, targets 중 하나라도
 * contentUid를 받지 못했다면 예외 상태다 — 호출자는 abort 후 rollback한다.
 *
 * @param plan - 사전에 계산된 배치 계획
 * @param sourceId - 배치한 소스 uid
 * @returns 성공 여부와 실패 시 에러 코드/메시지
 */
const verifyPlacement = (
  plan: PlaceGunContentPlan,
  sourceId: string,
): { ok: true } | { ok: false; code: ErrorCode; message: string } => {
  if (plan.ok && (plan.kind === "text" || plan.kind === "image")) {
    const stamped = plan.targets.filter((target) => target.frame.contentUid === sourceId);
    if (stamped.length < plan.targets.length) {
      return {
        ok: false,
        code: ErrorCode.OP_INVALID,
        message: `Partial injection: ${stamped.length}/${plan.targets.length} targets received content`,
      };
    }
  }
  return { ok: true };
};

const toTextContent = (
  content: unknown,
): string | (string | TextInlineData)[] | null => {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content as (string | TextInlineData)[];
  }
  return null;
};

const buildFrameChildren = (
  type: FrameCreateOp["type"],
  content: unknown,
): FrameData["children"] | null => {
  if (type === "frame" || type === "line") return undefined;
  if (type === "text-frame") {
    if (typeof content === "string") return { type: "text-frame", content };
    if (Array.isArray(content)) return { type: "text-frame", content };
    if (isRecord(content)) {
      const normalized =
        content.type === "text-frame" ? content : { type: "text-frame", ...content };
      return normalized as unknown as FrameData["children"];
    }
    return { type: "text-frame", content: "" };
  }
  if (isRecord(content)) {
    const normalized = content.type === type ? content : { type, ...content };
    return normalized as unknown as FrameData["children"];
  }
  return null;
};

const buildFrameData = (
  op: FrameCreateOp,
): { data: FrameData } | { error: string } => {
  const children = buildFrameChildren(op.type, op.content);
  if (children === null) {
    return { error: `content model is required for frame type ${op.type}` };
  }
  const isLine = op.type === "line" || op.shape === "line";
  const lineRect = isLine && op.endpoints
    ? endpointsToLineFrameRect(
        { x: op.endpoints.x1, y: op.endpoints.y1 },
        { x: op.endpoints.x2, y: op.endpoints.y2 },
        op.lineStyle?.strokeWidth,
      )
    : null;
  const baseRect = lineRect ?? op.rect;
  if (!baseRect) {
    return { error: "rect or endpoints is required for frame.create" };
  }
  const rotation = lineRect ? lineRect.rotation : op.rotation;
  const data: FrameData = {
    type: "frame",
    left: baseRect.left,
    top: baseRect.top,
    width: baseRect.width,
    height: baseRect.height,
    ...(isLine
      ? { position: "absolute", shape: "line" }
      : {
          ...(op.position !== undefined && { position: op.position }),
          ...(op.shape !== undefined && { shape: op.shape }),
        }),
    ...(rotation !== undefined && rotation !== 0 && { rotation }),
    ...(op.role !== undefined && isFrameRole(op.role) ? { role: op.role } : {}),
    ...(op.zIndex !== undefined && { zIndex: op.zIndex }),
    ...(op.opacity !== undefined && op.opacity < 1 - 1e-9 && { opacity: Math.max(0, op.opacity) }),
    ...(op.borderRadius !== undefined && { borderRadius: op.borderRadius }),
    ...(isLine && op.lineStyle !== undefined && { lineStyle: op.lineStyle }),
    ...(children !== undefined && { children }),
  } as FrameData;
  return { data };
};

const ALPHABET_LETTER_COUNT = 26;
const ASCII_BEFORE_UPPER_A = 64;
const DEFAULT_TABLE_DIMENSION_MM = 10;

/** Parses `cellLabel` ("A1") into a zero-based grid coordinate. */
const parseCellLabel = (label: string): { row: number; col: number } | null => {
  const match = /^([A-Za-z]+)(\d+)$/.exec(label);
  if (match === null) return null;
  const letters = match[1];
  const digits = match[2];
  if (letters === undefined || digits === undefined) return null;
  let row = 0;
  for (const char of letters.toUpperCase()) {
    row = row * ALPHABET_LETTER_COUNT + (char.charCodeAt(0) - ASCII_BEFORE_UPPER_A);
  }
  return { row: row - 1, col: Number(digits) - 1 };
};

const normalizeColWidths = (table: LayoutTableElement, columnCount: number): number[] => {
  const raw = table.colWidths;
  if (Array.isArray(raw) && raw.length === columnCount) return [...raw];
  if (Array.isArray(raw)) {
    const widths = [...raw];
    while (widths.length < columnCount) widths.push(widths[widths.length - 1] ?? DEFAULT_TABLE_DIMENSION_MM);
    return widths.slice(0, columnCount);
  }
  return Array.from({ length: columnCount }, () => DEFAULT_TABLE_DIMENSION_MM);
};

/** Creates a table cell with a text-editable frame (engine `_createEmptyFrame` contract). */
const createEmptyCell = (): TableCellData => ({
  type: "td",
  children: [
    {
      type: "frame",
      left: 0,
      top: 0,
      width: 1,
      height: 1,
      position: "static",
      zIndex: 1,
      children: { type: "text-frame", content: "" },
    },
  ],
});

/** Deep-clones table rows so structural rewrites never mutate shared cells. */
const cloneRows = (rows: readonly TableRowData[]): TableRowData[] =>
  rows.map((tr) => ({
    ...tr,
    children: tr.children.map((td) => ({ ...td, children: [...td.children] })),
  }));

/**
 * Computes the logical column count of a table from its row data, accounting
 * for colspan/rowspan occupancy exactly like the engine's
 * `computeLogicalColumns` walk.
 *
 * @param rows - Table row data (plain `TableRowData[]`).
 * @returns The maximum logical column index end across all rows (0 for empty).
 */
const computeColumnCount = (rows: readonly TableRowData[]): number => {
  let maxCol = 0;
  const occupied: boolean[][] = rows.map(() => []);
  for (let r = 0; r < rows.length; r += 1) {
    let logicalCol = 0;
    for (const td of rows[r]?.children ?? []) {
      const cs = td.colspan ?? 1;
      const rs = td.rowspan ?? 1;
      while (occupied[r]?.[logicalCol]) logicalCol += 1;
      const end = logicalCol + cs;
      if (end > maxCol) maxCol = end;
      for (let dr = 0; dr < rs; dr += 1) {
        for (let dc = 0; dc < cs; dc += 1) {
          if (r + dr < rows.length) (occupied[r + dr] ??= [])[logicalCol + dc] = true;
        }
      }
      logicalCol += cs;
    }
  }
  return maxCol;
}

/**
 * Builds a downward rowspan coverage map mirroring the engine's `_insertRow` /
 * `_insertCol` occupancy loop. `covered[r][c]` is true when column `c` of row
 * `r` is occupied by a rowspan cell that started in an above row.
 *
 * @param rows - Table row data.
 * @param colCount - Logical column count.
 * @returns A `rows.length × colCount` boolean grid of downward rowspan coverage.
 * @example
 * // r0: [A(rowspan 2), B] / r1: [C] (colCount 2) →
 * // covered[0] = [false, false], covered[1] = [true, false]
 */
const buildRowspanCoverage = (
  rows: readonly TableRowData[],
  colCount: number,
): boolean[][] => {
  const covered: boolean[][] = rows.map(() => new Array<boolean>(colCount).fill(false));
  for (let r = 0; r < rows.length; r += 1) {
    let logicalCol = 0;
    for (const td of rows[r]?.children ?? []) {
      const cs = td.colspan ?? 1;
      const rs = td.rowspan ?? 1;
      while (logicalCol < colCount && covered[r]?.[logicalCol]) logicalCol += 1;
      for (let dr = 1; dr < rs; dr += 1) {
        for (let dc = 0; dc < cs; dc += 1) {
          if (r + dr < rows.length && logicalCol + dc < colCount) {
            const targetRow = covered[r + dr];
            if (targetRow !== undefined) targetRow[logicalCol + dc] = true;
          }
        }
      }
      logicalCol += cs;
    }
  }
  return covered;
}

/**
 * Inserts `count` empty rows at a logical row index, mirroring the engine's
 * `_insertRow` occupancy semantics. Empty cells are placed only in columns not
 * covered by a rowspan crossing the insert line, and any rowspan cell above the
 * insert line that crosses it grows to keep spanning.
 *
 * @param rows - Table row data.
 * @param colCount - Logical column count.
 * @param index - Insert position (validated in `[0, rows.length]` by the caller).
 * @param count - Number of rows to insert.
 * @param height - Height for each inserted row.
 * @param templateHeightMode - Template row's `heightMode` to inherit.
 * @param templateMaxHeight - Template row's `maxHeight` to inherit (when > 0).
 * @returns The new row data (input rows are not mutated).
 *
 * Inserted rows take the template row's layout attributes the same way the
 * engine's `TableStructureEditor._cloneRow` does: the template row is the row
 * above the insertion point (the focused-row anchor of "insert row below"),
 * falling back to the pushed-down row when inserting at the very top, so an
 * auto-grow (`heightMode: 'at-least'`) table stays uniformly auto-grow under
 * agent edits (InDesign: inserted rows take the adjacent row's height mode).
 */
const insertTableRows = (
  rows: readonly TableRowData[],
  colCount: number,
  index: number,
  count: number,
  height: number,
  templateHeightMode?: TableRowHeightMode,
  templateMaxHeight?: number,
): TableRowData[] => {
  const covered = buildRowspanCoverage(rows, colCount);
  const newRows = cloneRows(rows);
  const inserted: TableRowData[] = [];
  const insertOccupied =
    covered[index] ?? new Array<boolean>(colCount).fill(false);
  for (let i = 0; i < count; i += 1) {
    const children: TableCellData[] = [];
    for (let col = 0; col < colCount; col += 1) {
      if (insertOccupied[col] === true) continue;
      children.push(createEmptyCell());
    }
    inserted.push({
      type: "tr",
      height,
      children,
      ...(templateHeightMode === "at-least" && { heightMode: "at-least" as const }),
      ...(templateMaxHeight !== undefined && templateMaxHeight > 0 && { maxHeight: templateMaxHeight }),
    });
  }
  newRows.splice(index, 0, ...inserted);
  for (let r = 0; r < index; r += 1) {
    for (const td of newRows[r]?.children ?? []) {
      const rs = td.rowspan ?? 1;
      if (rs > 1 && r + rs > index) td.rowspan = rs + count;
    }
  }
  return newRows;
}

/**
 * Deletes a logical row, mirroring the engine's `_deleteRow` semantics: a
 * rowspan cell in the deleted row shrinks by one and moves down, and a rowspan
 * cell above the deleted line that crossed it shrinks by one.
 *
 * @param rows - Table row data.
 * @param colCount - Logical column count.
 * @param index - Row index to delete (validated in `[0, rows.length - 1]`).
 * @returns The new row data (input rows are not mutated).
 */
const deleteTableRow = (
  rows: readonly TableRowData[],
  colCount: number,
  index: number,
): TableRowData[] => {
  const newRows = cloneRows(rows);

  const occupiedForRow = new Array<boolean>(colCount).fill(false);
  for (let r = 0; r < index; r += 1) {
    let lc = 0;
    for (const td of newRows[r]?.children ?? []) {
      const cs = td.colspan ?? 1;
      const rs = td.rowspan ?? 1;
      while (lc < colCount && occupiedForRow[lc]) lc += 1;
      for (let dc = 0; dc < cs; dc += 1) {
        if (r + rs > index) occupiedForRow[lc + dc] = true;
      }
      lc += cs;
    }
  }

  const movedCells: { td: TableCellData; logicalCol: number }[] = [];
  let logicalCol = 0;
  for (const td of newRows[index]?.children ?? []) {
    const cs = td.colspan ?? 1;
    const rs = td.rowspan ?? 1;
    while (logicalCol < colCount && occupiedForRow[logicalCol]) logicalCol += 1;
    if (rs > 1 && index + 1 < newRows.length) {
      movedCells.push({ td: { ...td, rowspan: rs - 1 }, logicalCol });
    }
    logicalCol += cs;
  }

  const targetOccupied = new Array<boolean>(colCount).fill(false);
  for (let r = 0; r < index; r += 1) {
    let lc = 0;
    for (const td of newRows[r]?.children ?? []) {
      const cs = td.colspan ?? 1;
      const rs = td.rowspan ?? 1;
      while (lc < colCount && targetOccupied[lc]) lc += 1;
      const newRs = r + rs > index ? rs - 1 : rs;
      if (r + newRs > index + 1) {
        for (let dc = 0; dc < cs; dc += 1) targetOccupied[lc + dc] = true;
      }
      lc += cs;
    }
  }

  for (const { td, logicalCol: cellLogicalCol } of movedCells) {
    const targetRow = newRows[index + 1];
    if (targetRow === undefined) continue;
    let insertIdx = 0;
    let accumCol = 0;
    for (let c = 0; c < targetRow.children.length; c += 1) {
      while (accumCol < colCount && targetOccupied[accumCol]) accumCol += 1;
      const cs = targetRow.children[c]?.colspan ?? 1;
      if (accumCol >= cellLogicalCol) break;
      accumCol += cs;
      insertIdx = c + 1;
    }
    targetRow.children.splice(insertIdx, 0, td);
  }

  for (let r = 0; r < index; r += 1) {
    for (const td of newRows[r]?.children ?? []) {
      const rs = td.rowspan ?? 1;
      if (rs > 1 && r + rs > index) td.rowspan = rs - 1;
    }
  }

  newRows.splice(index, 1);
  return newRows;
}

/**
 * Inserts an empty column at a logical column index, mirroring the engine's
 * `_insertCol` semantics. A cell grows to absorb the new column only when the
 * insert position is STRICTLY inside its span (`cellStart < index < cellEnd`);
 * when `index === cellStart` the engine inserts before the cell (clones it,
 * never grows it), and when `index === cellEnd` it inserts after it. A cut
 * cell that also has rowspan propagates absorption to every row it spans below,
 * so those covered rows receive no spurious empty cell.
 *
 * @param rows - Table row data.
 * @param colCount - Logical column count.
 * @param index - Insert position (validated in `[0, colCount]` by the caller).
 * @returns The new row data (input rows are not mutated).
 * @example
 * // A(rowspan 2, colspan 2) at r0c0, B at r0c2, C at r1c2, insert at index 1:
 * // A absorbs the column (colspan 3), r1 stays [C] (no empty cell added).
 */
const insertTableColumn = (
  rows: readonly TableRowData[],
  colCount: number,
  index: number,
): TableRowData[] => {
  const covered = buildRowspanCoverage(rows, colCount);
  const newRows = cloneRows(rows);
  // Pass 1 (old-grid walk): find every cell the insert position cuts STRICTLY
  // through (cellStart < index < cellEnd). Such a cell absorbs the new column
  // and — when it also has rowspan — its home row AND every row it spans below
  // absorb it too.
  const absorbed = new Array<boolean>(newRows.length).fill(false);
  for (let r = 0; r < newRows.length; r += 1) {
    const row = newRows[r];
    if (row === undefined) continue;
    let logicalCol = 0;
    for (const td of row.children) {
      while (logicalCol < colCount && covered[r]?.[logicalCol]) logicalCol += 1;
      const cs = td.colspan ?? 1;
      const rs = td.rowspan ?? 1;
      if (cs > 1 && logicalCol < index && logicalCol + cs > index) {
        for (let dr = 0; dr < rs && r + dr < newRows.length; dr += 1) {
          absorbed[r + dr] = true;
        }
      }
      logicalCol += cs;
    }
  }
  // Pass 2: rebuild each row — grow cut cells, insert one empty cell at the new
  // column only in rows that did NOT absorb it (home rows of cut cells and rows
  // covered by a cut cell's rowspan absorb it and must not receive a new cell).
  for (let r = 0; r < newRows.length; r += 1) {
    const row = newRows[r];
    if (row === undefined) continue;
    let logicalCol = 0;
    const newChildren: TableCellData[] = [];
    let inserted = false;
    for (const td of row.children) {
      while (logicalCol < colCount && covered[r]?.[logicalCol]) logicalCol += 1;
      const cs = td.colspan ?? 1;
      const cellStart = logicalCol;
      const cellEnd = cellStart + cs;
      if (cellStart < index && cellEnd > index) {
        newChildren.push({ ...td, colspan: cs + 1 });
      } else if (!inserted && !absorbed[r] && cellStart >= index) {
        newChildren.push(createEmptyCell());
        newChildren.push(td);
        inserted = true;
      } else {
        newChildren.push(td);
      }
      logicalCol = cellEnd;
    }
    if (!inserted && !absorbed[r]) newChildren.push(createEmptyCell());
    row.children = newChildren;
  }
  return newRows;
}

/**
 * Deletes a logical column, mirroring the engine's `planColumnDelete`: a
 * colspan cell covering the deleted column shrinks by one (or is removed when
 * its span becomes zero), and rowspan occupancy is tracked row by row.
 *
 * @param rows - Table row data.
 * @param colCount - Logical column count.
 * @param index - Column index to delete (validated in `[0, colCount - 1]`).
 * @returns The new row data (input rows are not mutated).
 */
const deleteTableColumn = (
  rows: readonly TableRowData[],
  colCount: number,
  index: number,
): TableRowData[] => {
  const newRows = cloneRows(rows);
  const rowspanRemaining = new Array<number>(colCount).fill(0);
  for (const tr of newRows) {
    let logicalCol = 0;
    const newChildren: TableCellData[] = [];
    for (const td of tr.children) {
      while (logicalCol < colCount && (rowspanRemaining[logicalCol] ?? 0) > 0) {
        logicalCol += 1;
      }
      const cs = td.colspan ?? 1;
      const rs = td.rowspan ?? 1;
      if (logicalCol <= index && logicalCol + cs > index) {
        if (cs > 1) newChildren.push({ ...td, colspan: cs - 1 });
      } else {
        newChildren.push(td);
      }
      if (rs > 1) {
        for (let dc = 0; dc < cs; dc += 1) {
          const col = logicalCol + dc;
          if (col < rowspanRemaining.length) {
            rowspanRemaining[col] = Math.max(rowspanRemaining[col] ?? 0, rs);
          }
        }
      }
      logicalCol += cs;
    }
    for (let c = 0; c < rowspanRemaining.length; c += 1) {
      if ((rowspanRemaining[c] ?? 0) > 0) rowspanRemaining[c] = (rowspanRemaining[c] ?? 0) - 1;
    }
    tr.children = newChildren;
  }
  return newRows;
}

/** Maps a frame's children content model to the closest `frame.create` content type. */
const determineContentType = (children: FrameData["children"]): FrameCreateOp["type"] => {
  if (Array.isArray(children)) return "frame";
  if (children === undefined || children === null) return "frame";
  if (children.type === "text-frame") return "text-frame";
  if (children.type === "image") return "image";
  if (children.type === "table") return "table";
  return "frame";
};

/** A table cell region in logical grid coordinates (`end` is exclusive). */
type TableRegion = {
  rowStart: number;
  rowEnd: number;
  colStart: number;
  colEnd: number;
};

/**
 * Collects the ids of every cell occupying a logical grid region, used to build
 * a faithful `cell.merge` inverse after a `cell.unmerge`.
 */
const collectCellIdsInRegion = (table: LayoutTableElement, region: TableRegion): string[] => {
  const rows = table.rows;
  const ids: string[] = [];
  const occupied: boolean[][] = rows.map(() => []);
  for (let r = 0; r < rows.length; r += 1) {
    let logicalCol = 0;
    for (const td of rows[r]?.children ?? []) {
      const cs = td.colspan ?? 1;
      const rs = td.rowspan ?? 1;
      while (occupied[r]?.[logicalCol]) logicalCol += 1;
      if (
        r >= region.rowStart &&
        r < region.rowEnd &&
        logicalCol < region.colEnd &&
        logicalCol + cs > region.colStart &&
        td.id !== undefined
      ) {
        ids.push(td.id);
      }
      for (let dr = 0; dr < rs; dr += 1) {
        for (let dc = 0; dc < cs; dc += 1) {
          if (r + dr < rows.length) (occupied[r + dr] ??= [])[logicalCol + dc] = true;
        }
      }
      logicalCol += cs;
    }
  }
  return ids;
};

/** Preflight result for a `table.edit` op — validation done before any mutation. */
type TablePlan =
  | { kind: "cell.merge"; selection: TableCellSelection; anchorCellId: string }
  | { kind: "cell.unmerge"; coord: { row: number; col: number } }
  | { kind: "cell.setContent"; cell: LayoutTableCellElement; content: string }
  | { kind: "row.insert"; index: number; count: number; height?: number }
  | { kind: "row.delete"; index: number }
  | { kind: "column.insert"; index: number; width?: number }
  | { kind: "column.delete"; index: number }
  | {
      kind: "row.setOptions";
      index: number;
      height?: number;
      heightMode?: "exact" | "at-least";
      maxHeight?: number;
      keepWithNext?: boolean;
      breakBefore?: "auto" | "frame";
    }
  | {
      kind: "table.setOptions";
      rowSizing?: "fit-frame" | "natural";
      headerRowCount?: number;
      footerRowCount?: number;
    };

type PlannedOp =
  | { kind: "frame"; op: FrameMoveOp | FrameResizeOp | FrameSetPropsOp; frame: LayoutFrameElement }
  | {
      kind: "text";
      op: TextReplaceOp | TextStyleOp;
      textFrame: LayoutTextFrameElement;
      content: string | (string | TextInlineData)[];
    }
  | { kind: "textSetProps"; op: TextSetPropsOp; textFrame: LayoutTextFrameElement }
  | {
      kind: "frameCreate";
      op: FrameCreateOp;
      container: LayoutPageElement | LayoutFrameElement | LayoutTableCellElement;
      data: FrameData;
    }
  | { kind: "frameDelete"; op: FrameDeleteOp; frame: LayoutFrameElement }
  | { kind: "page"; op: PageSetPropsOp; page: LayoutPageElement }
  | { kind: "image"; op: ImageSetPropsOp; image: LayoutImageElement }
  | { kind: "table"; op: TableEditOp; table: LayoutTableElement; plan: TablePlan }
  | { kind: "tableThread"; op: TableThreadOp }
  | { kind: "tableSplit"; op: TableSplitOp }
  | { kind: "threadLink"; op: ThreadLinkOp }
  | { kind: "threadUnlink"; op: ThreadUnlinkOp }
  | { kind: "threadSplit"; op: ThreadSplitOp }
  | { kind: "frameReorder"; op: FrameReorderOp }
  | { kind: "frameCrossPage"; op: FrameCrossPageOp }
  | { kind: "frameAlign"; op: FrameAlignOp }
  | { kind: "frameDistribute"; op: FrameDistributeOp }
  | { kind: "lockupCreate"; op: LockupCreateOp }
  | { kind: "lockupDisband"; op: LockupDisbandOp }
  | { kind: "masterApply"; op: MasterApplyOp }
  | { kind: "masterOverride"; op: MasterOverrideOp }
  | { kind: "masterOverrideAll"; op: MasterOverrideAllOp }
  | { kind: "masterDetach"; op: MasterDetachOp }
  | { kind: "masterReapplyLayout"; op: MasterReapplyLayoutOp }
  | { kind: "masterConnectPrimaryTextFlow"; op: MasterConnectPrimaryTextFlowOp }
  | { kind: "pageSetSection"; op: PageSetSectionOp }
  | { kind: "pageAdd"; op: PageAddOp }
  | { kind: "anchorInsert"; op: AnchorInsertOp }
  | { kind: "xrefInsert"; op: XrefInsertOp }
  | { kind: "xrefUpdateAll"; op: XrefUpdateAllOp }
  | { kind: "tocGenerate"; op: TocGenerateOp }
  | { kind: "tocUpdate"; op: TocUpdateOp }
  | { kind: "tocSetStyle"; op: TocSetStyleOp }
  | { kind: "indexAddMarker"; op: IndexAddMarkerOp }
  | { kind: "indexGenerate"; op: IndexGenerateOp }
  | { kind: "footnoteInsert"; op: FootnoteInsertOp }
  | { kind: "footnoteSetOptions"; op: FootnoteSetOptionsOp }
  | { kind: "endnoteInsert"; op: EndnoteInsertOp }
  | { kind: "endnoteSetOptions"; op: EndnoteSetOptionsOp }
  | { kind: "noteConvert"; op: NoteConvertOp }
  | { kind: "anchorRemove"; op: AnchorRemoveOp }
  | { kind: "xrefRemove"; op: XrefRemoveOp }
  | { kind: "footnoteRemove"; op: FootnoteRemoveOp }
  | { kind: "endnoteRemove"; op: EndnoteRemoveOp }
  | { kind: "footnoteSetContent"; op: FootnoteSetContentOp }
  | { kind: "endnoteSetContent"; op: EndnoteSetContentOp }
  | { kind: "indexRemoveMarker"; op: IndexRemoveMarkerOp }
  | { kind: "tocDeleteStyle"; op: TocDeleteStyleOp }
  | { kind: "xrefDeleteFormat"; op: XrefDeleteFormatOp }
  | {
      kind: "placeGunPlace";
      op: PlaceGunPlaceOp;
      item: PlaceGunItem;
      plan: PlaceGunContentPlan;
      projectedOverride?: {
        pageId: string;
        rootMasterOriginId: string;
        targetMasterOriginId: string;
      };
    };

const readDocSnapshotForMaster = (element: LayoutDocumentElement): DocumentData => {
  const flushed = readPageDataFlushed(element);
  if ((flushed.pages?.length ?? 0) > 0 || element.items.length === 0) {
    return flushed;
  }
  return {
    ...flushed,
    pages: element.items.map((p) => p.data),
  };
};

/**
 * 문서 레벨 장문 연산(toc/index/xref/note 재구성·생성)의 배치 공통 경고.
 * op 수준 역연산이 존재하지 않으며, 배치는 성공 시 정확히 1개의 문서 스냅샷으로
 * 커밋되므로 `layout.undo`(스냅샷 복원)가 배치 전체를 되돌린다.
 */
const SNAPSHOT_ROLLBACK_WARNING =
  "document-level op: no op-level inverse; the batch commits one snapshot — layout.undo reverts it";

const DEFAULT_MAX_AREA_PERCENT_UNLIMITED = 100;

const pushSnapshotRollbackWarning = (warnings: string[]): void => {
  if (!warnings.includes(SNAPSHOT_ROLLBACK_WARNING)) warnings.push(SNAPSHOT_ROLLBACK_WARNING);
};

/** 빈 문자열 적용 시 옵션 갱신 경로(`updateFootnoteOptions`·`updateEndnoteOptions`)가 키 자체를 제거하는 키들 — 역연산의 언셋 채널. */
const UNSETTABLE_NOTE_STRING_KEYS: ReadonlySet<string> = new Set(["prefix", "suffix"]);

/**
 * 병합(merge) 갱신 옵션의 역연산 패치를 구한다 — 실행 전 값 복원(이전 값), 미설정이던
 * 키는 기본값(기본값 존재) 또는 빈 문자열 언셋 채널(prefix·suffix)로 되돌린다.
 * 언셋 채널과 기본값이 모두 없는 키는 `unexpressibleKeys`로 보고된다.
 */
const buildNoteOptionsInversePatch = <P extends object>(
  appliedKeys: readonly (keyof P)[],
  prior: P | undefined,
  defaults: Partial<Record<keyof P, unknown>>,
): { patch: Partial<P>; unexpressibleKeys: string[] } => {
  const patch: Partial<P> = {};
  const unexpressibleKeys: string[] = [];
  for (const key of appliedKeys) {
    const priorValue = prior !== undefined ? prior[key] : undefined;
    if (priorValue !== undefined) {
      patch[key] = priorValue;
    } else if (defaults[key] !== undefined) {
      patch[key] = defaults[key] as P[keyof P];
    } else if (UNSETTABLE_NOTE_STRING_KEYS.has(String(key))) {
      patch[key] = "" as P[keyof P];
    } else {
      unexpressibleKeys.push(String(key));
    }
  }
  return { patch, unexpressibleKeys };
};

/**
 * Applies a batch of ops atomically from the editor's perspective: preflight
 * resolves every target and validates all statically-checkable input, mutation
 * is batched, a failure rolls back to the pre-batch snapshot, and exactly one
 * snapshot is pushed on success.
 *
 * @param deps - Mounted element/manager plus snapshot hooks and current revision.
 * @param ops - Id-addressed ops to apply in order.
 * @param intent - Human-readable intent, stored in the undo label and audit log.
 * @param agentKey - Agent key id used in the undo actor marker.
 * @returns Success with `ApplyResult`, or a failure describing the rejection.
 *
 * @example
 * ```typescript
 * const outcome = applyLayoutOps(
 *   { element, manager, pushSnapshot, isRestoring, focusedTextFrameId, revision },
 *   [{ op: "frame.move", id: "f1", left: 12, top: 40 }],
 *   "기사 프레임을 2단 위치로 이동",
 *   "ag_123",
 * );
 * if (!outcome.ok) return { ok: false, code: outcome.code };
 * return { ok: true, revision: outcome.result.revision, historyId: outcome.result.historyId };
 * ```
 */
const isFocusedInEndnoteStory = (deps: ApplyOpsDeps): boolean => {
  const focusedId = deps.focusedTextFrameId;
  if (focusedId === null || focusedId === undefined) return false;
  return (deps.element.data.stories ?? []).some(
    (s) => s.role === "endnote" && (s.textFrameIds ?? []).includes(focusedId),
  );
};

export const applyLayoutOps = (
  deps: ApplyOpsDeps,
  ops: LayoutOp[],
  intent: string,
  agentKey: string,
  resolvedPlaceGunItems?: ReadonlyMap<LayoutOp, PlaceGunItem>,
): ApplyOpsOutcome => {
  if (deps.isRestoring()) {
    return fail(ErrorCode.OP_NOT_ALLOWED, "Undo/redo restore in progress", deps.revision);
  }

  const planned: PlannedOp[] = [];
  let simulatedMasterDoc: DocumentData | null = null;
  const getSimulatedMasterDoc = (): DocumentData => {
    if (simulatedMasterDoc === null) {
      simulatedMasterDoc = readDocSnapshotForMaster(deps.element);
    }
    return simulatedMasterDoc;
  };

  // ── Preflight: resolve + validate everything before any mutation (atomic). ──
  for (const op of ops) {
    for (const id of layoutOpTargetIds(op)) deps.ensureMounted(id);
    switch (op.op) {
      case "text.replace":
      case "text.style": {
        const textFrame = resolveTextFrame(deps.element, op.id);
        if (textFrame === null) {
          return fail(ErrorCode.OP_INVALID, `Unknown text target: ${op.id}`, deps.revision);
        }
        if (deps.focusedTextFrameId === textFrame.id) {
          return fail(
            ErrorCode.TEXT_FOCUSED,
            `Text frame is being edited: ${op.id}`,
            deps.revision,
          );
        }
        if (isProtectedTarget(textFrame)) {
          return fail(
            ErrorCode.OP_NOT_ALLOWED,
            `Text frame is locked or protected: ${op.id}`,
            deps.revision,
          );
        }
        const content = toTextContent(op.content);
        if (content === null) {
          return fail(ErrorCode.OP_INVALID, `Invalid text content: ${op.id}`, deps.revision);
        }
        planned.push({ kind: "text", op, textFrame, content });
        break;
      }
      case "text.setProps": {
        const textFrame = resolveTextFrame(deps.element, op.id);
        if (textFrame === null) {
          return fail(ErrorCode.OP_INVALID, `Unknown text target: ${op.id}`, deps.revision);
        }
        if (deps.focusedTextFrameId === textFrame.id) {
          return fail(
            ErrorCode.TEXT_FOCUSED,
            `Text frame is being edited: ${op.id}`,
            deps.revision,
          );
        }
        if (isProtectedTarget(textFrame)) {
          return fail(
            ErrorCode.OP_NOT_ALLOWED,
            `Text frame is locked or protected: ${op.id}`,
            deps.revision,
          );
        }
        if (op.column === undefined && op.gap === undefined && op.columnRule === undefined) {
          return fail(
            ErrorCode.OP_INVALID,
            `text.setProps requires column, gap, or columnRule: ${op.id}`,
            deps.revision,
          );
        }
        planned.push({ kind: "textSetProps", op, textFrame });
        break;
      }
      case "frame.move":
      case "frame.resize":
      case "frame.setProps": {
        const frame = resolveFrame(deps.element, op.id);
        if (frame === null) {
          return fail(ErrorCode.OP_INVALID, `Unknown frame target: ${op.id}`, deps.revision);
        }
        if (op.op === "frame.setProps" && op.role !== undefined && !isFrameRole(op.role)) {
          return fail(ErrorCode.OP_INVALID, `Unknown frame role: ${op.role}`, deps.revision);
        }
        if (
          op.op === "frame.setProps" &&
          op.role !== undefined &&
          PROTECTED_ROLES.has(op.role as FrameRole)
        ) {
          return fail(
            ErrorCode.OP_NOT_ALLOWED,
            "Protected role assignment is not allowed",
            deps.revision,
          );
        }
        if (op.op === "frame.resize" && deps.manager.getLockupOfFrame(op.id) !== undefined) {
          return fail(
            ErrorCode.OP_NOT_ALLOWED,
            "Resizing a lockup member is not supported; disband the lockup first",
            deps.revision,
          );
        }
        if (
          op.op === "frame.setProps" &&
          op.convertPosition !== undefined &&
          deps.manager.getLockupOfFrame(op.id) !== undefined
        ) {
          return fail(
            ErrorCode.OP_NOT_ALLOWED,
            "Converting a lockup member's position is not supported; disband the lockup first",
            deps.revision,
          );
        }
        if (op.op === "frame.setProps" && op.convertPosition !== undefined && frame.parentModel === undefined) {
          return fail(
            ErrorCode.OP_NOT_ALLOWED,
            "Frame is not connected/rendered; cannot convert position",
            deps.revision,
          );
        }
        if (isProtectedFrame(frame)) {
          return fail(
            ErrorCode.OP_NOT_ALLOWED,
            `Frame is locked or protected: ${op.id}`,
            deps.revision,
          );
        }
        planned.push({ kind: "frame", op, frame });
        break;
      }
      case "frame.create": {
        const container = resolveContainer(deps.element, op.parentId);
        if (container === null) {
          return fail(
            ErrorCode.OP_INVALID,
            `Unknown parent container: ${op.parentId}`,
            deps.revision,
          );
        }
        if (op.role !== undefined && !isFrameRole(op.role)) {
          return fail(ErrorCode.OP_INVALID, `Unknown frame role: ${op.role}`, deps.revision);
        }
        if (op.role !== undefined && PROTECTED_ROLES.has(op.role as FrameRole)) {
          return fail(
            ErrorCode.OP_NOT_ALLOWED,
            "Protected role assignment is not allowed",
            deps.revision,
          );
        }
        if (isProtectedTarget(container)) {
          return fail(
            ErrorCode.OP_NOT_ALLOWED,
            `Parent container is locked or protected: ${op.parentId}`,
            deps.revision,
          );
        }
        const built = buildFrameData(op);
        if ("error" in built) {
          return fail(ErrorCode.OP_INVALID, built.error, deps.revision);
        }
        planned.push({ kind: "frameCreate", op, container, data: built.data });
        break;
      }
      case "frame.delete": {
        const frame = resolveFrame(deps.element, op.id);
        if (frame === null) {
          return fail(ErrorCode.OP_INVALID, `Unknown frame target: ${op.id}`, deps.revision);
        }
        if (isProtectedFrame(frame)) {
          return fail(
            ErrorCode.OP_NOT_ALLOWED,
            `Frame is locked or protected: ${op.id}`,
            deps.revision,
          );
        }
        planned.push({ kind: "frameDelete", op, frame });
        break;
      }
      case "page.setProps": {
        const page = resolvePage(deps.element, op.id);
        if (page === null) {
          return fail(ErrorCode.OP_INVALID, `Unknown page target: ${op.id}`, deps.revision);
        }
        planned.push({ kind: "page", op, page });
        break;
      }
      case "image.setProps": {
        const image = resolveImage(deps.element, op.id);
        if (image === null) {
          return fail(ErrorCode.OP_INVALID, `Unknown image target: ${op.id}`, deps.revision);
        }
        if (isProtectedTarget(image)) {
          return fail(
            ErrorCode.OP_NOT_ALLOWED,
            `Image is locked or protected: ${op.id}`,
            deps.revision,
          );
        }
        planned.push({ kind: "image", op, image });
        break;
      }
      case "table.edit": {
        const table = resolveTable(deps.element, op.id);
        if (table === null) {
          return fail(ErrorCode.OP_INVALID, `Unknown table target: ${op.id}`, deps.revision);
        }
        if (isProtectedTarget(table)) {
          return fail(
            ErrorCode.OP_NOT_ALLOWED,
            `Table is locked or protected: ${op.id}`,
            deps.revision,
          );
        }
        const edit = op.edit;
        if (edit.kind === "cell.merge") {
          const coords: { row: number; col: number }[] = [];
          let anchorCellId = "";
          let minRow = Number.POSITIVE_INFINITY;
          let minCol = Number.POSITIVE_INFINITY;
          for (const cellId of edit.cellIds) {
            const cell = resolveTableCell(deps.element, cellId);
            if (cell === null || cell.closest("x-layout-table") !== table) {
              return fail(
                ErrorCode.OP_INVALID,
                `Cell is not in table ${op.id}: ${cellId}`,
                deps.revision,
              );
            }
            const coord = parseCellLabel(cell.cellLabel);
            if (coord === null) {
              return fail(
                ErrorCode.OP_INVALID,
                `Cell has no grid coordinate: ${cellId}`,
                deps.revision,
              );
            }
            coords.push(coord);
            if (coord.row < minRow || (coord.row === minRow && coord.col < minCol)) {
              minRow = coord.row;
              minCol = coord.col;
              anchorCellId = cellId;
            }
          }
          const rows = coords.map((c) => c.row);
          const cols = coords.map((c) => c.col);
          const anchor = { row: Math.min(...rows), col: Math.min(...cols) };
          const focus = { row: Math.max(...rows), col: Math.max(...cols) };
          const selection: TableCellSelection = { mode: "range", anchor, focus };
          planned.push({
            kind: "table",
            op,
            table,
            plan: { kind: "cell.merge", selection, anchorCellId },
          });
        } else if (edit.kind === "cell.unmerge") {
          const cell = resolveTableCell(deps.element, edit.cellId);
          if (cell === null || cell.closest("x-layout-table") !== table) {
            return fail(
              ErrorCode.OP_INVALID,
              `Cell is not in table ${op.id}: ${edit.cellId}`,
              deps.revision,
            );
          }
          const coord = parseCellLabel(cell.cellLabel);
          if (coord === null) {
            return fail(
              ErrorCode.OP_INVALID,
              `Cell has no grid coordinate: ${edit.cellId}`,
              deps.revision,
            );
          }
          planned.push({
            kind: "table",
            op,
            table,
            plan: { kind: "cell.unmerge", coord },
          });
        } else if (edit.kind === "cell.setContent") {
          const cell = resolveTableCell(deps.element, edit.cellId);
          if (cell === null || cell.closest("x-layout-table") !== table) {
            return fail(
              ErrorCode.OP_INVALID,
              `Cell is not in table ${op.id}: ${edit.cellId}`,
              deps.revision,
            );
          }
          planned.push({
            kind: "table",
            op,
            table,
            plan: { kind: "cell.setContent", cell, content: edit.content },
          });
        } else {
          const tableRows = table.rows;
          const colCount = table.gridResolution?.colCount ?? computeColumnCount(tableRows);
          if (colCount === 0) {
            return fail(ErrorCode.OP_INVALID, `Table has no columns: ${op.id}`, deps.revision);
          }
          if (edit.kind === "row.insert") {
            if (edit.index > tableRows.length) {
              return fail(
                ErrorCode.OP_INVALID,
                `Row insert index out of range: ${edit.index}`,
                deps.revision,
              );
            }
            planned.push({
              kind: "table",
              op,
              table,
              plan: {
                kind: "row.insert",
                index: edit.index,
                count: edit.count ?? 1,
                ...(edit.height !== undefined && { height: edit.height }),
              },
            });
          } else if (edit.kind === "row.delete") {
            if (tableRows.length <= 1 || edit.index >= tableRows.length) {
              return fail(
                ErrorCode.OP_INVALID,
                `Row delete index out of range or last row: ${edit.index}`,
                deps.revision,
              );
            }
            planned.push({
              kind: "table",
              op,
              table,
              plan: { kind: "row.delete", index: edit.index },
            });
          } else if (edit.kind === "column.insert") {
            if (edit.index > colCount) {
              return fail(
                ErrorCode.OP_INVALID,
                `Column insert index out of range: ${edit.index}`,
                deps.revision,
              );
            }
            planned.push({
              kind: "table",
              op,
              table,
              plan: { kind: "column.insert", index: edit.index, width: edit.width },
            });
          } else if (edit.kind === "column.delete") {
            if (colCount <= 1 || edit.index >= colCount) {
              return fail(
                ErrorCode.OP_INVALID,
                `Column delete index out of range or last column: ${edit.index}`,
                deps.revision,
              );
            }
            planned.push({
              kind: "table",
              op,
              table,
              plan: { kind: "column.delete", index: edit.index },
            });
          } else if (edit.kind === "row.setOptions") {
          const story = findTableStoryForTable(deps.element, table);
          const rows = story?.table?.children ?? table.rows;
          if (edit.index < 0 || edit.index >= rows.length) {
            return fail(
              ErrorCode.OP_INVALID,
              `row.setOptions index ${edit.index} out of range (0..${rows.length - 1})`,
              deps.revision,
            );
          }
          planned.push({
            kind: "table",
            op,
            table,
            plan: {
              kind: "row.setOptions",
              index: edit.index,
              ...(edit.height !== undefined && { height: edit.height }),
              ...(edit.heightMode !== undefined && { heightMode: edit.heightMode }),
              ...(edit.maxHeight !== undefined && { maxHeight: edit.maxHeight }),
              ...(edit.keepWithNext !== undefined && { keepWithNext: edit.keepWithNext }),
              ...(edit.breakBefore !== undefined && { breakBefore: edit.breakBefore }),
            },
          });
        } else if (edit.kind === "table.setOptions") {
          planned.push({
            kind: "table",
            op,
            table,
            plan: {
              kind: "table.setOptions",
              ...(edit.rowSizing !== undefined && { rowSizing: edit.rowSizing }),
              ...(edit.headerRowCount !== undefined && { headerRowCount: edit.headerRowCount }),
              ...(edit.footerRowCount !== undefined && { footerRowCount: edit.footerRowCount }),
            },
          });
        }
        }
        break;
      }
      case "table.thread": {
        for (const frameId of op.frameIds) {
          if (resolveFrame(deps.element, frameId) === null) {
            return fail(
              ErrorCode.OP_INVALID,
              `Unknown frame target for table.thread: ${frameId}`,
              deps.revision,
            );
          }
        }
        planned.push({ kind: "tableThread", op });
        break;
      }
      case "table.split": {
        if (resolveFrame(deps.element, op.frameId) === null) {
          return fail(
            ErrorCode.OP_INVALID,
            `Unknown frame target for table.split: ${op.frameId}`,
            deps.revision,
          );
        }
        if (op.targetFrameId !== undefined && resolveFrame(deps.element, op.targetFrameId) === null) {
          return fail(
            ErrorCode.OP_INVALID,
            `Unknown targetFrameId for table.split: ${op.targetFrameId}`,
            deps.revision,
          );
        }
        planned.push({ kind: "tableSplit", op });
        break;
      }
      case "thread.link": {
        const source = resolveTextFrame(deps.element, op.sourceId);
        const target = resolveTextFrame(deps.element, op.targetId);
        if (source === null || target === null) {
          return fail(
            ErrorCode.OP_INVALID,
            `Unknown thread target: ${op.sourceId} -> ${op.targetId}`,
            deps.revision,
          );
        }
        if (!deps.manager.isThreadFrameEmpty(target) && op.force !== true) {
          return fail(
            ErrorCode.OP_NOT_ALLOWED,
            `Thread target has content: ${op.targetId}`,
            deps.revision,
          );
        }
        planned.push({ kind: "threadLink", op });
        break;
      }
      case "thread.unlink":
        for (const frameId of op.frameIds) {
          if (resolveTextFrame(deps.element, frameId) === null) {
            return fail(ErrorCode.OP_INVALID, `Unknown thread target: ${frameId}`, deps.revision);
          }
        }
        planned.push({ kind: "threadUnlink", op });
        break;
      case "thread.split":
        if (resolveTextFrame(deps.element, op.id) === null) {
          return fail(ErrorCode.OP_INVALID, `Unknown thread target: ${op.id}`, deps.revision);
        }
        planned.push({ kind: "threadSplit", op });
        break;
      case "frame.reorder":
        for (const frameId of [...op.frameIds, op.anchor.frameId]) {
          if (resolveFrame(deps.element, frameId) === null) {
            return fail(ErrorCode.OP_INVALID, `Unknown frame target: ${frameId}`, deps.revision);
          }
        }
        planned.push({ kind: "frameReorder", op });
        break;
      case "frame.crossPage":
        for (const frameId of op.frameIds) {
          if (resolveFrame(deps.element, frameId) === null) {
            return fail(ErrorCode.OP_INVALID, `Unknown frame target: ${frameId}`, deps.revision);
          }
        }
        planned.push({ kind: "frameCrossPage", op });
        break;
      case "frame.align":
        for (const frameId of op.frameIds) {
          if (resolveFrame(deps.element, frameId) === null) {
            return fail(ErrorCode.OP_INVALID, `Unknown frame target: ${frameId}`, deps.revision);
          }
        }
        planned.push({ kind: "frameAlign", op });
        break;
      case "frame.distribute":
        for (const frameId of op.frameIds) {
          if (resolveFrame(deps.element, frameId) === null) {
            return fail(ErrorCode.OP_INVALID, `Unknown frame target: ${frameId}`, deps.revision);
          }
        }
        planned.push({ kind: "frameDistribute", op });
        break;
      case "placeGun.place": {
        const frame = resolveFrame(deps.element, op.targetFrameId);
        if (frame === null) {
          return fail(
            ErrorCode.OP_INVALID,
            `Unknown frame target: ${op.targetFrameId}`,
            deps.revision,
          );
        }
        const isProjected = frame.hasAttribute("data-master-projected");
        let projectedOverride: {
          pageId: string;
          rootMasterOriginId: string;
          targetMasterOriginId: string;
        } | undefined;
        if (isProjected) {
          const hierarchy = resolveProjectedHierarchyFromElement(frame);
          if (!hierarchy || !hierarchy.allowOverride) {
            return fail(
              ErrorCode.OP_NOT_ALLOWED,
              `Master frame disallows override: ${op.targetFrameId}`,
              deps.revision,
            );
          }
          projectedOverride = {
            pageId: hierarchy.pageId,
            rootMasterOriginId: hierarchy.rootMasterOriginId,
            targetMasterOriginId: hierarchy.targetMasterOriginId,
          };
        } else if (isProtectedFrame(frame)) {
          return fail(
            ErrorCode.OP_NOT_ALLOWED,
            `Frame is locked or protected: ${op.targetFrameId}`,
            deps.revision,
          );
        }
        const item = resolvedPlaceGunItems?.get(op);
        if (item === undefined) {
          return fail(
            ErrorCode.OP_INVALID,
            `Unresolved placeGun source: ${op.sourceUid}`,
            deps.revision,
          );
        }

        const plan = deps.manager.planPlaceGunItem(
          op.targetFrameId,
          item,
          projectedOverride ? { ignoreProjectedLock: true } : undefined,
        );
        if (!plan.ok) {
          return fail(ErrorCode.OP_NOT_ALLOWED, plan.message, deps.revision);
        }

        if (projectedOverride) {
          const docSnap = getSimulatedMasterDoc();
          const slotPos = resolvePageSlotPos(docSnap, projectedOverride.pageId);
          const simRes = overrideMasterFrameOnPage(
            docSnap,
            projectedOverride.pageId,
            projectedOverride.rootMasterOriginId,
            slotPos,
          );
          if (simRes === null) {
            return fail(
              ErrorCode.OP_NOT_ALLOWED,
              `Master frame disallows override on ${projectedOverride.pageId}: ${projectedOverride.rootMasterOriginId}`,
              deps.revision,
            );
          }
          simulatedMasterDoc = simRes.doc;
        }

        if (plan.kind === "text" || plan.kind === "image") {
          if (op.requireRole ?? true) {
            // The engine falls back to any matching element when the target carries
            // no role (`article-fallback` / `image-fallback`). Strict placement must
            // refuse that, otherwise a role-less frame (or a title frame fed an
            // image) would be accepted with empty `missingRoles`.
            const roleMode =
              plan.kind === "text"
                ? plan.mode === "article-group" || plan.mode === "article-role"
                : plan.mode === "image-group" || plan.mode === "image-role";
            if (!roleMode || plan.missingRoles.length > 0) {
              return fail(
                ErrorCode.ROLE_REQUIRED,
                roleMode
                  ? `Missing roles: ${plan.missingRoles.join(", ")}`
                  : `Frame ${op.targetFrameId} has no matching role`,
                deps.revision,
                { targetFrameId: op.targetFrameId, mode: plan.mode, missingRoles: plan.missingRoles },
              );
            }
          }
          for (const target of plan.targets) {
            const existingUid = target.frame.contentUid;
            if (existingUid === undefined || existingUid === "") continue;
            if (existingUid === item.sourceId) {
              if (!(op.allowDuplicate ?? false)) {
                return fail(
                  ErrorCode.CONTENT_CONFLICT,
                  `Source ${item.sourceId} is already placed in frame ${target.frame.id}`,
                  deps.revision,
                  {
                    reason: "duplicate",
                    targetFrameId: target.frame.id,
                    sourceUid: item.sourceId,
                  },
                );
              }
            } else if (!(op.overwrite ?? false)) {
              return fail(
                ErrorCode.CONTENT_CONFLICT,
                `Frame ${target.frame.id} already holds content ${existingUid}`,
                deps.revision,
                {
                  reason: "overwrite-blocked",
                  targetFrameId: target.frame.id,
                  existingUid,
                  sourceUid: item.sourceId,
                },
              );
            }
          }
          if (
            plan.groupFrame !== undefined &&
            plan.groupFrame.groupMember.includes(item.sourceId) &&
            !(op.allowDuplicate ?? false)
          ) {
            return fail(
              ErrorCode.CONTENT_CONFLICT,
              `Source ${item.sourceId} is already a member of group ${plan.groupFrame.id}`,
              deps.revision,
              {
                reason: "group-member",
                targetFrameId: plan.groupFrame.id,
                sourceUid: item.sourceId,
              },
            );
          }
        }

        planned.push({
          kind: "placeGunPlace",
          op,
          item,
          plan,
          ...(projectedOverride !== undefined && { projectedOverride }),
        });
        break;
      }
      case "lockup.create":
        for (const frameId of op.frameIds) {
          if (resolveFrame(deps.element, frameId) === null) {
            return fail(ErrorCode.OP_INVALID, `Unknown lockup frame: ${frameId}`, deps.revision);
          }
        }
        planned.push({ kind: "lockupCreate", op });
        break;
      case "lockup.disband":
        planned.push({ kind: "lockupDisband", op });
        break;
      case "master.apply": {
        const docSnap = getSimulatedMasterDoc();
        const pages = docSnap.pages ?? [];
        for (const pageId of op.pageIds) {
          if (!pages.some((p) => p.id === pageId)) {
            return fail(ErrorCode.OP_INVALID, `Unknown page target: ${pageId}`, deps.revision);
          }
        }
        if (op.masterId !== null && !(docSnap.masters ?? []).some((m) => m.id === op.masterId)) {
          return fail(ErrorCode.OP_INVALID, `Unknown master target: ${op.masterId}`, deps.revision);
        }
        simulatedMasterDoc = applyMasterToPages(docSnap, op.pageIds, op.masterId);
        planned.push({ kind: "masterApply", op });
        break;
      }
      case "master.override": {
        const docSnap = getSimulatedMasterDoc();
        const page = (docSnap.pages ?? []).find((p) => p.id === op.pageId);
        if (!page) {
          return fail(ErrorCode.OP_INVALID, `Unknown page target: ${op.pageId}`, deps.revision);
        }
        const slotPos = resolvePageSlotPos(docSnap, op.pageId);
        const simRes = overrideMasterFrameOnPage(docSnap, op.pageId, op.masterOriginId, slotPos);
        if (simRes === null) {
          return fail(
            ErrorCode.OP_NOT_ALLOWED,
            `Master frame not found or disallows override on page ${op.pageId}: ${op.masterOriginId}`,
            deps.revision,
          );
        }
        simulatedMasterDoc = simRes.doc;
        planned.push({ kind: "masterOverride", op });
        break;
      }
      case "master.overrideAll": {
        const docSnap = getSimulatedMasterDoc();
        const pages = docSnap.pages ?? [];
        for (const pageId of op.pageIds) {
          if (!pages.some((p) => p.id === pageId)) {
            return fail(ErrorCode.OP_INVALID, `Unknown page target: ${pageId}`, deps.revision);
          }
        }
        const simRes = overrideAllMasterFramesOnPage(docSnap, op.pageIds);
        simulatedMasterDoc = simRes.doc;
        planned.push({ kind: "masterOverrideAll", op });
        break;
      }
      case "master.detach": {
        const docSnap = getSimulatedMasterDoc();
        const page = (docSnap.pages ?? []).find((p) => p.id === op.pageId);
        if (!page) {
          return fail(ErrorCode.OP_INVALID, `Unknown page target: ${op.pageId}`, deps.revision);
        }
        const slotPos = resolvePageSlotPos(docSnap, op.pageId);
        const simRes = detachMasterFrameOnPage(docSnap, op.pageId, op.targetId, slotPos);
        if (simRes === null) {
          const masterFrame = page.masterId
            ? collectEffectiveMasterFramesForSlot(docSnap.masters ?? [], page.masterId, slotPos)
                .find((f) => f.id === op.targetId)
            : undefined;
          if (masterFrame?.allowMasterOverride === false) {
            return fail(
              ErrorCode.OP_NOT_ALLOWED,
              `Master frame disallows override/detach on page ${op.pageId}: ${op.targetId}`,
              deps.revision,
            );
          }
          return fail(
            ErrorCode.OP_INVALID,
            `Master frame not found on page ${op.pageId}: ${op.targetId}`,
            deps.revision,
          );
        }
        simulatedMasterDoc = simRes.doc;
        planned.push({ kind: "masterDetach", op });
        break;
      }
      case "master.reapplyLayout": {
        const docSnap = getSimulatedMasterDoc();
        const pages = docSnap.pages ?? [];
        for (const pageId of op.pageIds) {
          if (!pages.some((p) => p.id === pageId)) {
            return fail(ErrorCode.OP_INVALID, `Unknown page target: ${pageId}`, deps.revision);
          }
        }
        simulatedMasterDoc = reapplyMasterPreservingContent(docSnap, op.pageIds, {
          ...(op.syncPageGeometry !== undefined && { syncPageGeometry: op.syncPageGeometry }),
        }).doc;
        planned.push({ kind: "masterReapplyLayout", op });
        break;
      }
      case "master.connectPrimaryTextFlow": {
        const docSnap = getSimulatedMasterDoc();
        const pages = docSnap.pages ?? [];
        if (op.pageIds && op.pageIds.length > 0) {
          for (const pageId of op.pageIds) {
            if (!pages.some((p) => p.id === pageId)) {
              return fail(ErrorCode.OP_INVALID, `Unknown page target: ${pageId}`, deps.revision);
            }
          }
        } else if (op.startPageId) {
          if (!pages.some((p) => p.id === op.startPageId)) {
            return fail(ErrorCode.OP_INVALID, `Unknown startPageId: ${op.startPageId}`, deps.revision);
          }
        } else {
          return fail(
            ErrorCode.OP_INVALID,
            "master.connectPrimaryTextFlow requires pageIds or startPageId",
            deps.revision,
          );
        }
        const target = op.pageIds ?? op.startPageId;
        if (target === undefined) {
          return fail(
            ErrorCode.OP_INVALID,
            "master.connectPrimaryTextFlow requires pageIds or startPageId",
            deps.revision,
          );
        }
        const simRes = connectPrimaryTextFlow(docSnap, target, {
          ...(op.autoAddPages !== undefined && { autoAddPages: op.autoAddPages }),
        });
        if (!simRes.storyId) {
          return fail(
            ErrorCode.OP_INVALID,
            "Failed to connect Primary Text Flow (need at least 2 master pages with Primary Text Frame)",
            deps.revision,
          );
        }
        simulatedMasterDoc = simRes.doc;
        planned.push({ kind: "masterConnectPrimaryTextFlow", op });
        break;
      }
      case "page.setSection": {
        const docSnap = getSimulatedMasterDoc();
        if (!(docSnap.pages ?? []).some((p) => p.id === op.pageId)) {
          return fail(ErrorCode.OP_INVALID, `Unknown page target: ${op.pageId}`, deps.revision);
        }
        simulatedMasterDoc = {
          ...docSnap,
          pages: setPageSectionName(docSnap.pages ?? [], op.pageId, op.sectionName),
        };
        planned.push({ kind: "pageSetSection", op });
        break;
      }
      case "page.add": {
        const docSnap = getSimulatedMasterDoc();
        if (
          op.anchorPageId !== undefined &&
          !(docSnap.pages ?? []).some((p) => p.id === op.anchorPageId)
        ) {
          return fail(ErrorCode.OP_INVALID, `Unknown page target: ${op.anchorPageId}`, deps.revision);
        }
        // op.masterId는 UI featureGate와 무관하게 문서 마스터 목록 기준으로 실재를 검증한다.
        // 신규 페이지 UUID는 mutation 시점(genUUID)에 발급되므로 동일 배치의 후속 op가 id로 참조할 수 없다.
        if (op.masterId !== undefined && !(docSnap.masters ?? []).some((m) => m.id === op.masterId)) {
          return fail(ErrorCode.OP_INVALID, `Unknown master target: ${op.masterId}`, deps.revision);
        }
        if (
          op.styleName !== undefined &&
          !(docSnap.styles ?? []).some((s) => s.type !== "character" && s.name === op.styleName)
        ) {
          return fail(ErrorCode.OP_INVALID, `Unknown style name: ${op.styleName}`, deps.revision);
        }
        planned.push({ kind: "pageAdd", op });
        break;
      }
      case "anchor.insert": {
        const res = resolveLongDocTextFrameId(deps, op.frameId);
        if (!res.ok) return fail(res.code, res.message, deps.revision);
        planned.push({ kind: "anchorInsert", op: { ...op, frameId: res.textFrameId } });
        break;
      }
      case "xref.insert": {
        const res = resolveLongDocTextFrameId(deps, op.frameId);
        if (!res.ok) return fail(res.code, res.message, deps.revision);
        const docData = deps.element.data;
        const formats =
          docData.crossReferenceFormats && docData.crossReferenceFormats.length > 0
            ? docData.crossReferenceFormats
            : DEFAULT_CROSS_REF_FORMATS;
        if (!formats.some((f) => f.id === op.formatId)) {
          return fail(ErrorCode.OP_INVALID, `Unknown cross-reference format: ${op.formatId}`, deps.revision);
        }
        if (op.destinationType === "textAnchor" && op.targetAnchorId) {
          const anchorExists = (docData.textAnchors ?? []).some((a) => a.id === op.targetAnchorId);
          if (!anchorExists) {
            return fail(ErrorCode.OP_INVALID, `Unknown text anchor: ${op.targetAnchorId}`, deps.revision);
          }
        }
        planned.push({ kind: "xrefInsert", op: { ...op, frameId: res.textFrameId } });
        break;
      }
      case "xref.updateAll": {
        planned.push({ kind: "xrefUpdateAll", op });
        break;
      }
      case "toc.generate": {
        let resolvedTargetId = op.targetFrameId;
        if (op.targetFrameId !== undefined) {
          const res = resolveLongDocTextFrameId(deps, op.targetFrameId);
          if (!res.ok) return fail(res.code, res.message, deps.revision);
          resolvedTargetId = res.textFrameId;
        }
        planned.push({
          kind: "tocGenerate",
          op: resolvedTargetId !== undefined ? { ...op, targetFrameId: resolvedTargetId } : op,
        });
        break;
      }
      case "toc.update": {
        planned.push({ kind: "tocUpdate", op });
        break;
      }
      case "toc.setStyle": {
        planned.push({ kind: "tocSetStyle", op });
        break;
      }
      case "index.addMarker": {
        const res = resolveLongDocTextFrameId(deps, op.frameId);
        if (!res.ok) return fail(res.code, res.message, deps.revision);
        planned.push({ kind: "indexAddMarker", op: { ...op, frameId: res.textFrameId } });
        break;
      }
      case "index.generate": {
        let resolvedTargetId = op.targetFrameId;
        if (op.targetFrameId !== undefined) {
          const res = resolveLongDocTextFrameId(deps, op.targetFrameId);
          if (!res.ok) return fail(res.code, res.message, deps.revision);
          resolvedTargetId = res.textFrameId;
        }
        planned.push({
          kind: "indexGenerate",
          op: resolvedTargetId !== undefined ? { ...op, targetFrameId: resolvedTargetId } : op,
        });
        break;
      }
      case "footnote.insert": {
        const res = resolveLongDocTextFrameId(deps, op.frameId);
        if (!res.ok) return fail(res.code, res.message, deps.revision);
        planned.push({ kind: "footnoteInsert", op: { ...op, frameId: res.textFrameId } });
        break;
      }
      case "footnote.setOptions": {
        planned.push({ kind: "footnoteSetOptions", op });
        break;
      }
      case "endnote.insert": {
        const res = resolveLongDocTextFrameId(deps, op.frameId);
        if (!res.ok) return fail(res.code, res.message, deps.revision);
        planned.push({ kind: "endnoteInsert", op: { ...op, frameId: res.textFrameId } });
        break;
      }
      case "endnote.setOptions": {
        planned.push({ kind: "endnoteSetOptions", op });
        break;
      }
      case "note.convert": {
        if (deps.focusedNoteId !== undefined && deps.focusedNoteId !== null) {
          return fail(ErrorCode.TEXT_FOCUSED, `Footnote is being edited: ${deps.focusedNoteId}`, deps.revision);
        }
        if (isFocusedInEndnoteStory(deps)) {
          return fail(ErrorCode.TEXT_FOCUSED, `Endnote story is being edited: ${deps.focusedTextFrameId}`, deps.revision);
        }
        planned.push({ kind: "noteConvert", op });
        break;
      }
      case "anchor.remove": {
        if (!(deps.element.data.textAnchors ?? []).some((a) => a.id === op.anchorId)) {
          return fail(ErrorCode.OP_INVALID, `Unknown text anchor: ${op.anchorId}`, deps.revision);
        }
        planned.push({ kind: "anchorRemove", op });
        break;
      }
      case "xref.remove": {
        if (!(deps.element.data.crossReferences ?? []).some((x) => x.id === op.xrefId)) {
          return fail(ErrorCode.OP_INVALID, `Unknown cross-reference: ${op.xrefId}`, deps.revision);
        }
        planned.push({ kind: "xrefRemove", op });
        break;
      }
      case "footnote.remove": {
        if (!(deps.element.data.footnotes ?? []).some((f) => f.id === op.footnoteId)) {
          return fail(ErrorCode.OP_INVALID, `Unknown footnote: ${op.footnoteId}`, deps.revision);
        }
        if (deps.focusedNoteId === op.footnoteId) {
          return fail(ErrorCode.TEXT_FOCUSED, `Footnote is being edited: ${op.footnoteId}`, deps.revision);
        }
        planned.push({ kind: "footnoteRemove", op });
        break;
      }
      case "endnote.remove": {
        if (!(deps.element.data.endnotes ?? []).some((e) => e.id === op.endnoteId)) {
          return fail(ErrorCode.OP_INVALID, `Unknown endnote: ${op.endnoteId}`, deps.revision);
        }
        if (isFocusedInEndnoteStory(deps)) {
          return fail(ErrorCode.TEXT_FOCUSED, `Endnote story is being edited: ${deps.focusedTextFrameId}`, deps.revision);
        }
        planned.push({ kind: "endnoteRemove", op });
        break;
      }
      case "footnote.setContent": {
        if (!(deps.element.data.footnotes ?? []).some((f) => f.id === op.footnoteId)) {
          return fail(ErrorCode.OP_INVALID, `Unknown footnote: ${op.footnoteId}`, deps.revision);
        }
        if (deps.focusedNoteId === op.footnoteId) {
          return fail(ErrorCode.TEXT_FOCUSED, `Footnote is being edited: ${op.footnoteId}`, deps.revision);
        }
        planned.push({ kind: "footnoteSetContent", op });
        break;
      }
      case "endnote.setContent": {
        if (!(deps.element.data.endnotes ?? []).some((e) => e.id === op.endnoteId)) {
          return fail(ErrorCode.OP_INVALID, `Unknown endnote: ${op.endnoteId}`, deps.revision);
        }
        if (isFocusedInEndnoteStory(deps)) {
          return fail(ErrorCode.TEXT_FOCUSED, `Endnote story is being edited: ${deps.focusedTextFrameId}`, deps.revision);
        }
        planned.push({ kind: "endnoteSetContent", op });
        break;
      }
      case "index.removeMarker": {
        if (!(deps.element.data.indexMarkers ?? []).some((m) => m.id === op.markerId)) {
          return fail(ErrorCode.OP_INVALID, `Unknown index marker: ${op.markerId}`, deps.revision);
        }
        planned.push({ kind: "indexRemoveMarker", op });
        break;
      }
      case "toc.deleteStyle": {
        if (!(deps.element.data.tocStyles ?? []).some((s) => s.id === op.tocStyleId)) {
          return fail(ErrorCode.OP_INVALID, `Unknown TOC style: ${op.tocStyleId}`, deps.revision);
        }
        planned.push({ kind: "tocDeleteStyle", op });
        break;
      }
      case "xref.deleteFormat": {
        if (!(deps.element.data.crossReferenceFormats ?? []).some((f) => f.id === op.formatId)) {
          return fail(ErrorCode.OP_INVALID, `Unknown cross-reference format: ${op.formatId}`, deps.revision);
        }
        planned.push({ kind: "xrefDeleteFormat", op });
        break;
      }
      default:
        return fail(ErrorCode.OP_INVALID, `Unsupported op: ${String(op)}`, deps.revision);
    }
  }

  const inverseOps: LayoutOp[] = [];
  const warnings: string[] = [];
  const createdIds: string[] = [];
  const deletedIds: string[] = [];
  const placedFrames: LayoutFrameElement[] = [];
  let docPatch: Pick<PageSetPropsOp, "pageStart" | "spreadPages"> = {};
  let pageNumberChanged = false;
  const explicitlyEditedMarginPageIds = new Set<string>();

  // Pre-batch snapshot for atomic rollback.
  const before = readPageDataFlushed(deps.element);

  let firstFailure: ApplyOpsFailure | null = null;
  const abort = (code: ErrorCode, message: string, details?: unknown): void => {
    firstFailure = fail(code, message, deps.revision, details);
  };

  beginMutationBatch();
  try {
    for (const item of planned) {
      if (firstFailure !== null) break;
      switch (item.kind) {
        case "text": {
          const previous = item.textFrame.content;
          item.textFrame.content = item.content;
          deps.manager.notifyTextChange(item.textFrame);
          inverseOps.unshift({
            op: item.op.op === "text.style" ? "text.style" : "text.replace",
            id: item.op.id,
            content: previous,
          });
          break;
        }
        case "textSetProps": {
          const textFrame = item.textFrame;
          const op = item.op;
          const previousData = textFrame.data;
          const nextData = {
            ...previousData,
            ...(op.column !== undefined && { column: op.column }),
            ...(op.gap !== undefined && { gap: op.gap }),
            ...(op.columnRule !== undefined && op.columnRule !== null ? { columnRule: op.columnRule } : {}),
          };
          if (op.columnRule === null) delete nextData.columnRule;
          textFrame.data = nextData;
          deps.manager.notifyTextChange(textFrame);
          inverseOps.unshift({
            op: "text.setProps",
            id: op.id,
            ...(previousData.column !== undefined && { column: previousData.column }),
            ...(previousData.gap !== undefined && { gap: previousData.gap }),
            ...(op.columnRule !== undefined && { columnRule: previousData.columnRule ?? null }),
          });
          if (previousData.column === undefined && op.column !== undefined) {
            warnings.push(
              "text.setProps column inverse cannot express unset; client history owns rollback",
            );
          }
          if (previousData.gap === undefined && op.gap !== undefined) {
            warnings.push(
              "text.setProps gap inverse cannot express unset; client history owns rollback",
            );
          }
          break;
        }
        case "frame": {
          const frame = item.frame;
          switch (item.op.op) {
            case "frame.move": {
              const lockup = deps.manager.getLockupOfFrame(item.op.id);
              const deltaLeft = item.op.left - frame.left;
              const deltaTop = item.op.top - frame.top;
              const memberIds = lockup !== undefined ? lockup.memberIds : [item.op.id];
              for (const memberId of memberIds) {
                const member = resolveFrame(deps.element, memberId);
                if (member === null) continue;
                inverseOps.unshift({
                  op: "frame.move",
                  id: memberId,
                  left: member.left,
                  top: member.top,
                });
                member.left = member.left + deltaLeft;
                member.top = member.top + deltaTop;
              }
              break;
            }
            case "frame.resize":
              inverseOps.unshift({
                op: "frame.resize",
                id: item.op.id,
                width: frame.width,
                height: frame.height,
              });
              frame.width = item.op.width;
              frame.height = item.op.height;
              break;
            case "frame.setProps": {
              const op = item.op;
              const prior: FrameSetPropsOp = {
                op: "frame.setProps",
                id: op.id,
                role: frame.role,
                visible: frame.visible,
                lock: frame.lock,
                zIndex: frame.zIndex,
              };
              if (frame.rotation !== undefined) prior.rotation = frame.rotation;
              if (frame.backgroundColor !== undefined) prior.backgroundColor = frame.backgroundColor;
              if (frame.backgroundOpacity !== undefined) prior.backgroundOpacity = frame.backgroundOpacity;
              if (op.opacity !== undefined) prior.opacity = frame.opacity ?? 1;
              if (frame.borderTopWidth !== undefined) prior.borderTopWidth = frame.borderTopWidth;
              if (frame.borderRightWidth !== undefined) prior.borderRightWidth = frame.borderRightWidth;
              if (frame.borderBottomWidth !== undefined) prior.borderBottomWidth = frame.borderBottomWidth;
              if (frame.borderLeftWidth !== undefined) prior.borderLeftWidth = frame.borderLeftWidth;
              if (frame.borderColor !== undefined) prior.borderColor = frame.borderColor;
              if (frame.borderStyle !== undefined) prior.borderStyle = frame.borderStyle;
              if (frame.paddingTop !== undefined) prior.paddingTop = frame.paddingTop;
              if (frame.paddingRight !== undefined) prior.paddingRight = frame.paddingRight;
              if (frame.paddingBottom !== undefined) prior.paddingBottom = frame.paddingBottom;
              if (frame.paddingLeft !== undefined) prior.paddingLeft = frame.paddingLeft;
              if (op.borderRadius !== undefined) prior.borderRadius = frame.borderRadius ?? 0;
              if (op.shape !== undefined) prior.shape = frame.shape ?? 'rect';
              if (op.lineStyle !== undefined) {
                prior.lineStyle = resolveLineStyle(frame.lineStyle);
              }
              if (frame.position !== undefined) prior.convertPosition = frame.position;
              if (op.allowMasterOverride !== undefined) prior.allowMasterOverride = frame.allowMasterOverride;
              if (op.primaryFlow !== undefined) prior.primaryFlow = frame.primaryFlow ?? null;
              inverseOps.unshift(prior);

              const warnUnset = (field: string, priorValue: number | string | undefined): void => {
                if (priorValue === undefined) {
                  warnings.push(
                    `frame.setProps ${field} inverse cannot express unset; client history owns rollback`,
                  );
                }
              };
              if (op.convertPosition !== undefined) frame.convertPosition(op.convertPosition);
              if (op.role !== undefined) frame.role = op.role as FrameRole;
              if (op.visible !== undefined) frame.visible = op.visible;
              if (op.lock !== undefined) frame.lock = op.lock;
              if (op.zIndex !== undefined) frame.zIndex = op.zIndex;
              if (op.allowMasterOverride !== undefined) frame.allowMasterOverride = op.allowMasterOverride;
              if (op.primaryFlow !== undefined) frame.primaryFlow = op.primaryFlow ?? undefined;
              if (op.rotation !== undefined) { warnUnset("rotation", frame.rotation); frame.rotation = op.rotation; }
              if (op.backgroundColor !== undefined) { warnUnset("backgroundColor", frame.backgroundColor); frame.backgroundColor = op.backgroundColor; }
              if (op.backgroundOpacity !== undefined) { warnUnset("backgroundOpacity", frame.backgroundOpacity); frame.backgroundOpacity = op.backgroundOpacity; }
              if (op.opacity !== undefined) frame.opacity = op.opacity;
              if (op.borderTopWidth !== undefined) { warnUnset("borderTopWidth", frame.borderTopWidth); frame.borderTopWidth = op.borderTopWidth; }
              if (op.borderRightWidth !== undefined) { warnUnset("borderRightWidth", frame.borderRightWidth); frame.borderRightWidth = op.borderRightWidth; }
              if (op.borderBottomWidth !== undefined) { warnUnset("borderBottomWidth", frame.borderBottomWidth); frame.borderBottomWidth = op.borderBottomWidth; }
              if (op.borderLeftWidth !== undefined) { warnUnset("borderLeftWidth", frame.borderLeftWidth); frame.borderLeftWidth = op.borderLeftWidth; }
              if (op.borderColor !== undefined) { warnUnset("borderColor", frame.borderColor); frame.borderColor = op.borderColor; }
              if (op.borderStyle !== undefined) { warnUnset("borderStyle", frame.borderStyle); frame.borderStyle = op.borderStyle; }
              if (op.paddingTop !== undefined) { warnUnset("paddingTop", frame.paddingTop); frame.paddingTop = op.paddingTop; }
              if (op.paddingRight !== undefined) { warnUnset("paddingRight", frame.paddingRight); frame.paddingRight = op.paddingRight; }
              if (op.paddingBottom !== undefined) { warnUnset("paddingBottom", frame.paddingBottom); frame.paddingBottom = op.paddingBottom; }
              if (op.paddingLeft !== undefined) { warnUnset("paddingLeft", frame.paddingLeft); frame.paddingLeft = op.paddingLeft; }
              if (op.borderRadius !== undefined) frame.borderRadius = op.borderRadius;
              if (op.shape !== undefined) frame.shape = op.shape;
              if (op.lineStyle !== undefined) {
                frame.lineStyle = { ...frame.lineStyle, ...op.lineStyle };
              }
              break;
            }
            default:
              break;
          }
          break;
        }
        case "frameCreate": {
          const created = item.container.appendChildData(item.data);
          if (created instanceof LayoutFrameElement && created.id !== "") {
            createdIds.push(created.id);
            inverseOps.unshift({ op: "frame.delete", id: created.id });
          }
          break;
        }
        case "frameDelete": {
          const data = item.frame.data;
          const parentId = item.frame.parentElement?.id ?? "";
          inverseOps.unshift({
            op: "frame.create",
            parentId,
            type: determineContentType(data.children),
            rect: { left: data.left, top: data.top, width: data.width, height: data.height },
            ...(data.position !== undefined && { position: data.position }),
            ...(data.role !== undefined && { role: data.role }),
            ...(data.zIndex !== undefined && { zIndex: data.zIndex }),
            content: data.children,
          });
          item.frame.remove();
          deps.manager.pruneLockups();
          deletedIds.push(item.op.id);
          break;
        }
        case "placeGunPlace": {
          let targetFrameId = item.op.targetFrameId;
          let activePlan = item.plan;
          if (item.projectedOverride) {
            const cur = readDocSnapshotForMaster(deps.element);
            const slotPos = resolvePageSlotPos(cur, item.projectedOverride.pageId);
            const overrideRes = overrideMasterFrameOnPage(
              cur,
              item.projectedOverride.pageId,
              item.projectedOverride.rootMasterOriginId,
              slotPos,
            );
            if (overrideRes === null) {
              abort(
                ErrorCode.OP_NOT_ALLOWED,
                `Master frame disallows override: ${item.op.targetFrameId}`,
              );
              break;
            }
            applyProgressiveRendering(deps.element, overrideRes.doc);
            deps.element.data = overrideRes.doc;
            createdIds.push(overrideRes.createdFrameId);
            inverseOps.unshift({ op: "frame.delete", id: overrideRes.createdFrameId });
            targetFrameId =
              overrideRes.originToCreatedIdMap.get(item.projectedOverride.targetMasterOriginId)
              ?? overrideRes.createdFrameId;
            activePlan = deps.manager.planPlaceGunItem(targetFrameId, item.item);
          }
          const result = deps.manager.placeGunItem(targetFrameId, item.item);
          if (!result.placed) {
            abort(ErrorCode.OP_INVALID, `Place Gun rejected target: ${result.mode}`);
            break;
          }
          const verified = verifyPlacement(activePlan, item.item.sourceId);
          if (!verified.ok) {
            abort(verified.code, verified.message);
            break;
          }
          if (activePlan.ok && (activePlan.kind === "text" || activePlan.kind === "image")) {
            const frames = activePlan.targets.map((target) => target.frame);
            for (const frame of frames) placedFrames.push(frame);
          } else if (activePlan.ok && activePlan.kind === "element") {
            for (const id of result.createdFrameIds) createdIds.push(id);
          }
          warnings.push(
            "placeGun.place inverse is not expressible as ops; client history owns rollback",
          );
          break;
        }
        case "page": {
          const page = item.page;
          const op = item.op;
          const prior = page.data;
          const inversePage: PageSetPropsOp = { op: "page.setProps", id: op.id };
          if (prior.width !== undefined) inversePage.width = prior.width;
          if (prior.height !== undefined) inversePage.height = prior.height;
          if (prior.columns !== undefined) inversePage.columns = prior.columns;
          if (prior.gap !== undefined) inversePage.gap = prior.gap;
          if (prior.paddingTop !== undefined) inversePage.paddingTop = prior.paddingTop;
          if (prior.paddingRight !== undefined) inversePage.paddingRight = prior.paddingRight;
          if (prior.paddingBottom !== undefined) inversePage.paddingBottom = prior.paddingBottom;
          if (prior.paddingLeft !== undefined) inversePage.paddingLeft = prior.paddingLeft;
          if (prior.pageNumber !== undefined) inversePage.pageNumber = prior.pageNumber;
          if (prior.pageNumber === undefined && op.pageNumber !== undefined) {
            warnings.push(
              "page.setProps pageNumber inverse cannot express unset; client history owns rollback",
            );
          }
          if (before.pageStart !== undefined) inversePage.pageStart = before.pageStart;
          if (before.spreadPages !== undefined) inversePage.spreadPages = before.spreadPages;
          inverseOps.unshift(inversePage);

          page.engine?.ensureCommitted();
          const paddingEdited =
            op.paddingTop !== undefined ||
            op.paddingRight !== undefined ||
            op.paddingBottom !== undefined ||
            op.paddingLeft !== undefined;
          if (paddingEdited) {
            explicitlyEditedMarginPageIds.add(op.id);
          }
          page.data = {
            ...page.data,
            ...(op.width !== undefined && { width: op.width }),
            ...(op.height !== undefined && { height: op.height }),
            ...(op.columns !== undefined && { columns: op.columns }),
            ...(op.gap !== undefined && { gap: op.gap }),
            ...(op.paddingTop !== undefined && { paddingTop: op.paddingTop }),
            ...(op.paddingRight !== undefined && { paddingRight: op.paddingRight }),
            ...(op.paddingBottom !== undefined && { paddingBottom: op.paddingBottom }),
            ...(op.paddingLeft !== undefined && { paddingLeft: op.paddingLeft }),
            ...(op.pageNumber !== undefined && { pageNumber: op.pageNumber }),
            ...(paddingEdited && page.data.masterId !== undefined && { marginOverridden: true }),
          };
          if (op.pageNumber !== undefined && op.pageNumber !== prior.pageNumber) {
            pageNumberChanged = true;
          }
          if (op.pageStart !== undefined) docPatch = { ...docPatch, pageStart: op.pageStart };
          if (op.spreadPages !== undefined) docPatch = { ...docPatch, spreadPages: op.spreadPages };
          break;
        }
        case "image": {
          const image = item.image;
          const op = item.op;
          inverseOps.unshift({
            op: "image.setProps",
            id: op.id,
            ...(image.x !== undefined && { x: image.x }),
            ...(image.y !== undefined && { y: image.y }),
            ...(image.width !== undefined && { width: image.width }),
            ...(image.height !== undefined && { height: image.height }),
            dpi: image.dpi,
            ...(image.url !== undefined && { url: image.url }),
            zIndex: image.zIndex,
            textWrapMode: image.textWrapMode,
            ...(image.textWrapOffset !== undefined && {
              textWrapOffset: image.textWrapOffset,
            }),
            objectFit: image.objectFit,
            flipX: image.flipX,
            flipY: image.flipY,
            rotation: image.rotation,
          });
          if (op.x !== undefined) image.x = op.x;
          if (op.y !== undefined) image.y = op.y;
          if (op.width !== undefined) image.width = op.width;
          if (op.height !== undefined) image.height = op.height;
          if (op.dpi !== undefined) image.dpi = op.dpi;
          if (op.url !== undefined) image.url = op.url;
          if (op.zIndex !== undefined) image.zIndex = op.zIndex;
          if (op.textWrapMode !== undefined) image.textWrapMode = op.textWrapMode;
          if (op.textWrapOffset !== undefined) image.textWrapOffset = op.textWrapOffset;
          if (op.objectFit !== undefined) image.objectFit = op.objectFit;
          if (op.flipX !== undefined) image.flipX = op.flipX;
          if (op.flipY !== undefined) image.flipY = op.flipY;
          if (op.rotation !== undefined) image.rotation = op.rotation;
          break;
        }
        case "table": {
          const table = item.table;
          const op = item.op;
          const plan = item.plan;
          switch (plan.kind) {
            case "cell.merge": {
              const structure = table.structureEditor;
              if (structure === null) {
                abort(ErrorCode.OP_INVALID, `Table merge unavailable: ${op.id}`);
                break;
              }
              structure.mergeCells(plan.selection);
              inverseOps.unshift({
                op: "table.edit",
                id: op.id,
                edit: { kind: "cell.unmerge", cellId: plan.anchorCellId },
              });
              break;
            }
            case "cell.unmerge": {
              const structure = table.structureEditor;
              if (structure === null) {
                abort(ErrorCode.OP_INVALID, `Table unmerge unavailable: ${op.id}`);
                break;
              }
              const grid = table.gridResolution;
              let region: TableRegion | null = null;
              if (grid !== undefined) {
                for (const p of grid.placements) {
                  if (
                    p.gridRow <= plan.coord.row &&
                    plan.coord.row < p.gridRow + p.spanRows &&
                    p.gridCol <= plan.coord.col &&
                    plan.coord.col < p.gridCol + p.spanCols
                  ) {
                    region = {
                      rowStart: p.gridRow,
                      rowEnd: p.gridRow + p.spanRows,
                      colStart: p.gridCol,
                      colEnd: p.gridCol + p.spanCols,
                    };
                    break;
                  }
                }
              }
              structure.unmergeCell(plan.coord);
              if (region !== null) {
                const cellIds = collectCellIdsInRegion(table, region);
                if (cellIds.length > 0) {
                  inverseOps.unshift({
                    op: "table.edit",
                    id: op.id,
                    edit: { kind: "cell.merge", cellIds },
                  });
                }
              } else {
                warnings.push(
                  "cell.unmerge inverse not expressible (grid resolution unavailable); client history owns rollback",
                );
              }
              break;
            }
            case "cell.setContent": {
              const cell = plan.cell;
              const textFrame = cell.querySelector("x-layout-text-frame");
              if (!(textFrame instanceof LayoutTextFrameElement)) {
                abort(ErrorCode.OP_INVALID, `Cell has no text frame: ${cell.id}`);
                break;
              }
              const previous = textFrame.content;
              textFrame.content = plan.content;
              deps.manager.notifyTextChange(textFrame);
              if (typeof previous === "string") {
                inverseOps.unshift({
                  op: "table.edit",
                  id: op.id,
                  edit: { kind: "cell.setContent", cellId: cell.id, content: previous },
                });
              } else {
                warnings.push(
                  "cell.setContent inverse not expressible (rich-text prior content); client history owns rollback",
                );
              }
              break;
            }
            case "row.insert":
            case "row.delete":
            case "column.insert":
            case "column.delete": {
              const rows = table.rows;
              const colCount = table.gridResolution?.colCount ?? computeColumnCount(rows);
              const widths = normalizeColWidths(table, colCount);
              let nextRows: TableRowData[] | null = null;
              let nextWidths: number[] = widths;

              if (plan.kind === "row.insert") {
                const templateRow = rows[plan.index - 1] ?? rows[plan.index];
                const templateHeight = plan.height ?? templateRow?.height ?? DEFAULT_TABLE_DIMENSION_MM;
                nextRows = insertTableRows(rows, colCount, plan.index, plan.count, templateHeight, templateRow?.heightMode, templateRow?.maxHeight);
                for (let i = 0; i < plan.count; i += 1) {
                  inverseOps.unshift({
                    op: "table.edit",
                    id: op.id,
                    edit: { kind: "row.delete", index: plan.index },
                  });
                }
              } else if (plan.kind === "row.delete") {
                const capturedHeight = rows[plan.index]?.height ?? DEFAULT_TABLE_DIMENSION_MM;
                nextRows = deleteTableRow(rows, colCount, plan.index);
                inverseOps.unshift({
                  op: "table.edit",
                  id: op.id,
                  edit: { kind: "row.insert", index: plan.index, height: capturedHeight },
                });
                warnings.push("row contents recoverable via client history only");
              } else if (plan.kind === "column.insert") {
                const width = plan.width ?? widths[plan.index] ?? DEFAULT_TABLE_DIMENSION_MM;
                nextRows = insertTableColumn(rows, colCount, plan.index);
                nextWidths = [...widths.slice(0, plan.index), width, ...widths.slice(plan.index)];
                inverseOps.unshift({
                  op: "table.edit",
                  id: op.id,
                  edit: { kind: "column.delete", index: plan.index },
                });
              } else {
                const capturedWidth = widths[plan.index] ?? DEFAULT_TABLE_DIMENSION_MM;
                nextRows = deleteTableColumn(rows, colCount, plan.index);
                nextWidths = widths.filter((_, i) => i !== plan.index);
                inverseOps.unshift({
                  op: "table.edit",
                  id: op.id,
                  edit: { kind: "column.insert", index: plan.index, width: capturedWidth },
                });
                warnings.push("column contents recoverable via client history only");
              }

              if (nextRows !== null) {
                table.data = { ...table.data, colWidths: nextWidths, children: nextRows };
                table.notifyTablePropertyChange();
              }
              break;
            }
            case "row.setOptions": {
              const story = findTableStoryForTable(deps.element, table);
              const targetRows = story?.table?.children ?? table.rows;
              const prevRow = targetRows[plan.index];
              if (!prevRow) break;
              inverseOps.unshift({
                op: "table.edit",
                id: op.id,
                edit: {
                  kind: "row.setOptions",
                  index: plan.index,
                  ...(plan.height !== undefined && { height: prevRow.height }),
                  ...(plan.heightMode !== undefined && { heightMode: prevRow.heightMode ?? 'exact' }),
                  ...(plan.maxHeight !== undefined && { maxHeight: prevRow.maxHeight ?? 0 }),
                  ...(plan.keepWithNext !== undefined && { keepWithNext: prevRow.keepWithNext ?? false }),
                  ...(plan.breakBefore !== undefined && { breakBefore: prevRow.breakBefore ?? 'auto' }),
                },
              });
              const applyRowOptions = (row: TableRowData): TableRowData => {
                const nextHeight = plan.height ?? row.height;
                const nextHeightMode = plan.heightMode ?? row.heightMode;
                const nextMaxHeight = plan.maxHeight !== undefined
                  ? (plan.maxHeight > 0 ? plan.maxHeight : undefined)
                  : row.maxHeight;
                const nextKeepWithNext = plan.keepWithNext !== undefined
                  ? (plan.keepWithNext ? true : undefined)
                  : row.keepWithNext;
                const nextBreakBefore = plan.breakBefore !== undefined
                  ? (plan.breakBefore === 'frame' ? 'frame' as const : undefined)
                  : row.breakBefore;
                return {
                  type: 'tr',
                  ...(row.id !== undefined && { id: row.id }),
                  height: nextHeight,
                  children: row.children,
                  ...(nextHeightMode === 'at-least' && { heightMode: 'at-least' as const }),
                  ...(nextMaxHeight !== undefined && nextMaxHeight > 0 && { maxHeight: nextMaxHeight }),
                  ...(nextKeepWithNext === true && { keepWithNext: true }),
                  ...(nextBreakBefore === 'frame' && { breakBefore: 'frame' as const }),
                };
              };
              const editor = table.structureEditor;
              if (story) {
                const baseMaster = story.table ?? table.data;
                const nextMasterRows = (baseMaster.children ?? []).map((row, idx): TableRowData =>
                  idx === plan.index ? applyRowOptions(row) : row,
                );
                const nextMaster = { ...baseMaster, children: nextMasterRows };
                deps.element.tableStories = (deps.element.tableStories ?? []).map((s) =>
                  s === story ? { ...s, table: nextMaster } : s,
                );
              } else if (editor) {
                editor.setRowOptions([plan.index], {
                  ...(plan.height !== undefined && { height: plan.height }),
                  ...(plan.heightMode !== undefined && { heightMode: plan.heightMode }),
                  ...(plan.maxHeight !== undefined && { maxHeight: plan.maxHeight }),
                  ...(plan.keepWithNext !== undefined && { keepWithNext: plan.keepWithNext }),
                  ...(plan.breakBefore !== undefined && { breakBefore: plan.breakBefore }),
                });
              } else {
                const nextRows = table.rows.map((row, idx): TableRowData =>
                  idx === plan.index ? applyRowOptions(row) : row,
                );
                table.data = { ...table.data, children: nextRows };
                table.notifyTablePropertyChange();
              }
              break;
            }
            case "table.setOptions": {
              const story = findTableStoryForTable(deps.element, table);
              const prevData = story?.table ?? table.data;
              inverseOps.unshift({
                op: "table.edit",
                id: op.id,
                edit: {
                  kind: "table.setOptions",
                  ...(plan.rowSizing !== undefined && { rowSizing: prevData.rowSizing ?? 'fit-frame' }),
                  ...(plan.headerRowCount !== undefined && { headerRowCount: prevData.headerRowCount ?? 0 }),
                  ...(plan.footerRowCount !== undefined && { footerRowCount: prevData.footerRowCount ?? 0 }),
                },
              });
              const editor = table.structureEditor;
              if (editor) {
                editor.setTableOptions({
                  ...(plan.rowSizing !== undefined && { rowSizing: plan.rowSizing }),
                  ...(plan.headerRowCount !== undefined && { headerRowCount: plan.headerRowCount }),
                  ...(plan.footerRowCount !== undefined && { footerRowCount: plan.footerRowCount }),
                });
              } else {
                const nextRowSizing = plan.rowSizing !== undefined
                  ? (plan.rowSizing === 'natural' ? 'natural' as const : undefined)
                  : prevData.rowSizing;
                const nextHeader = plan.headerRowCount !== undefined
                  ? (plan.headerRowCount > 0 ? plan.headerRowCount : undefined)
                  : prevData.headerRowCount;
                const nextFooter = plan.footerRowCount !== undefined
                  ? (plan.footerRowCount > 0 ? plan.footerRowCount : undefined)
                  : prevData.footerRowCount;
                const {
                  rowSizing: _prevRowSizing,
                  headerRowCount: _prevHeaderRowCount,
                  footerRowCount: _prevFooterRowCount,
                  ...restPrevData
                } = prevData;
                const nextData = {
                  ...restPrevData,
                  children: table.rows,
                  ...(nextRowSizing === 'natural' && { rowSizing: 'natural' as const }),
                  ...(nextHeader !== undefined && nextHeader > 0 && { headerRowCount: nextHeader }),
                  ...(nextFooter !== undefined && nextFooter > 0 && { footerRowCount: nextFooter }),
                };
                table.data = nextData;
                table.notifyTablePropertyChange();
              }
              break;
            }
          }
          break;
        }
        case "tableThread": {
          const ok = deps.manager.threadTableFrames(item.op.frameIds, item.op.id);
          if (!ok) {
            abort(
              ErrorCode.OP_INVALID,
              `Table thread rejected: ${item.op.frameIds.join(" -> ")}`,
            );
            break;
          }
          warnings.push("table.thread rollback is owned by client history");
          break;
        }
        case "tableSplit": {
          const result = deps.manager.splitTableToNextFrame(item.op.frameId, {
            ...(item.op.targetFrameId !== undefined
              ? { targetFrameId: item.op.targetFrameId }
              : { findEmptyFrame: true }),
          });
          if (!result?.linked) {
            abort(ErrorCode.OP_INVALID, `Table split rejected for frame ${item.op.frameId}`);
            break;
          }
          warnings.push("table.split rollback is owned by client history");
          break;
        }
        case "threadLink": {
          const source = resolveTextFrame(deps.element, item.op.sourceId);
          const target = resolveTextFrame(deps.element, item.op.targetId);
          if (source === null || target === null) {
            abort(
              ErrorCode.OP_INVALID,
              `Thread link rejected: ${item.op.sourceId} -> ${item.op.targetId}`,
            );
            break;
          }
          const ok = deps.manager.linkTextFrames(source, target, {
            ...(item.op.position !== undefined && { position: item.op.position }),
            ...(item.op.force !== undefined && { force: item.op.force }),
          });
          if (!ok) {
            abort(
              ErrorCode.OP_INVALID,
              `Thread link rejected: ${item.op.sourceId} -> ${item.op.targetId}`,
            );
            break;
          }
          inverseOps.unshift({ op: "thread.unlink", frameIds: [item.op.targetId] });
          break;
        }
        case "threadUnlink": {
          for (const frameId of item.op.frameIds) {
            const textFrame = resolveTextFrame(deps.element, frameId);
            if (textFrame === null) {
              abort(ErrorCode.OP_INVALID, `Thread unlink rejected: ${frameId}`);
              break;
            }
            const state = deps.manager.getThreadState(textFrame);
            if (!deps.manager.unlinkTextFrame(textFrame)) {
              abort(ErrorCode.OP_INVALID, `Thread unlink rejected: ${frameId}`);
              break;
            }
            if (state !== null && state.prevId !== null) {
              inverseOps.unshift({
                op: "thread.link",
                sourceId: state.prevId,
                targetId: frameId,
              });
            }
          }
          break;
        }
        case "threadSplit": {
          const textFrame = resolveTextFrame(deps.element, item.op.id);
          if (textFrame === null) {
            abort(ErrorCode.OP_INVALID, `Thread split rejected: ${item.op.id}`);
            break;
          }
          const state = deps.manager.getThreadState(textFrame);
          if (!deps.manager.splitThread(textFrame, item.op.at)) {
            abort(ErrorCode.OP_INVALID, `Thread split rejected: ${item.op.id}`);
            break;
          }
          if (state !== null && state.nextId !== null) {
            inverseOps.unshift({
              op: "thread.link",
              sourceId: item.op.id,
              targetId: state.nextId,
            });
          }
          break;
        }
        case "frameReorder": {
          const ok = deps.manager.reorderLayoutsToPosition(
            item.op.frameIds,
            item.op.parentId,
            item.op.anchor,
          );
          if (!ok) {
            abort(
              ErrorCode.OP_INVALID,
              `Frame reorder rejected: ${item.op.frameIds.join(",")}`,
            );
            break;
          }
          warnings.push(
            "frame.reorder inverse not expressible as op; client history owns rollback",
          );
          break;
        }
        case "frameCrossPage": {
          const ok = deps.manager.applyCrossPageSpan(
            item.op.frameIds,
            {
              ...(item.op.crossPageCount !== undefined && { crossPageCount: item.op.crossPageCount }),
              ...(item.op.crossPageDestWidth !== undefined && { crossPageDestWidth: item.op.crossPageDestWidth }),
              ...(item.op.crossPageDestWidthMm !== undefined && { crossPageDestWidthMm: item.op.crossPageDestWidthMm }),
            },
            { ...(item.op.placement !== undefined && { placement: item.op.placement }) },
          );
          if (!ok) {
            abort(
              ErrorCode.OP_INVALID,
              `Frame crossPage rejected: ${item.op.frameIds.join(",")}`,
            );
            break;
          }
          warnings.push(
            "frame.crossPage inverse not expressible as op; client history owns rollback",
          );
          break;
        }
        case "frameAlign": {
          executeAlignOrDistribute(
            deps,
            item.op.frameIds,
            item.op.staticPolicy,
            item.op.reference,
            "frame.align",
            () => deps.manager.alignFrames(item.op.frameIds, item.op.kind, {
              ...(item.op.reference !== undefined && { reference: item.op.reference }),
              ...(item.op.keyObjectId !== undefined && { keyObjectId: item.op.keyObjectId }),
              ...(item.op.staticPolicy !== undefined && { staticPolicy: item.op.staticPolicy }),
            }),
            inverseOps,
            warnings,
          );
          break;
        }
        case "frameDistribute": {
          executeAlignOrDistribute(
            deps,
            item.op.frameIds,
            item.op.staticPolicy,
            item.op.reference,
            "frame.distribute",
            () => deps.manager.distributeFrames(item.op.frameIds, item.op.kind, {
              ...(item.op.reference !== undefined && { reference: item.op.reference }),
              ...(item.op.keyObjectId !== undefined && { keyObjectId: item.op.keyObjectId }),
              ...(item.op.spacingMm !== undefined && { spacingMm: item.op.spacingMm }),
              ...(item.op.staticPolicy !== undefined && { staticPolicy: item.op.staticPolicy }),
            }),
            inverseOps,
            warnings,
          );
          break;
        }
        case "lockupCreate": {
          const uid = deps.manager.createLockup(item.op.frameIds);
          if (uid === null) {
            abort(
              ErrorCode.OP_INVALID,
              `Lockup create rejected: ${item.op.frameIds.join(",")}`,
            );
            break;
          }
          inverseOps.unshift({ op: "lockup.disband", lockupId: uid, frameIds: [] });
          break;
        }
        case "lockupDisband": {
          const uid =
            item.op.lockupId ??
            (item.op.frameIds[0] !== undefined
              ? deps.manager.getLockupOfFrame(item.op.frameIds[0])?.uid
              : undefined);
          const lockup = uid !== undefined ? deps.manager.getLockup(uid) : undefined;
          const memberIds = lockup !== undefined ? [...lockup.memberIds] : [];
          if (uid === undefined || !deps.manager.disbandLockup(uid)) {
            abort(ErrorCode.OP_INVALID, `Lockup disband rejected: ${uid ?? "unknown"}`);
            break;
          }
          inverseOps.unshift({ op: "lockup.create", frameIds: memberIds });
          break;
        }
        case "masterApply": {
          const cur = readDocSnapshotForMaster(deps.element);
          for (const pageId of item.op.pageIds) {
            const prevMasterId = (cur.pages ?? []).find((p) => p.id === pageId)?.masterId ?? null;
            inverseOps.unshift({
              op: "master.apply",
              pageIds: [pageId],
              masterId: prevMasterId,
            });
          }
          warnings.push(
            "master.apply inverse restores masterId only; geometry/overrides require client history rollback",
          );
          const nextDoc = applyMasterToPages(cur, item.op.pageIds, item.op.masterId);
          applyProgressiveRendering(deps.element, nextDoc);
          deps.element.data = nextDoc;
          break;
        }
        case "masterOverride": {
          const cur = readDocSnapshotForMaster(deps.element);
          const slotPos = resolvePageSlotPos(cur, item.op.pageId);
          const res = overrideMasterFrameOnPage(cur, item.op.pageId, item.op.masterOriginId, slotPos);
          if (res === null) {
            abort(
              ErrorCode.OP_INVALID,
              `Master override rejected on ${item.op.pageId}: ${item.op.masterOriginId}`,
            );
            break;
          }
          applyProgressiveRendering(deps.element, res.doc);
          deps.element.data = res.doc;
          createdIds.push(res.createdFrameId);
          inverseOps.unshift({ op: "frame.delete", id: res.createdFrameId });
          warnings.push(
            "master.override inverse deletes the materialized frame only; client history owns re-projection",
          );
          break;
        }
        case "masterOverrideAll": {
          const cur = readDocSnapshotForMaster(deps.element);
          const res = overrideAllMasterFramesOnPage(cur, item.op.pageIds);
          if (res.createdFrameIds.length > 0) {
            applyProgressiveRendering(deps.element, res.doc);
            deps.element.data = res.doc;
            for (const cid of res.createdFrameIds) {
              createdIds.push(cid);
              inverseOps.unshift({ op: "frame.delete", id: cid });
            }
            warnings.push(
              "master.overrideAll inverse deletes materialized frames only; client history owns re-projection",
            );
          }
          break;
        }
        case "masterDetach": {
          const cur = readDocSnapshotForMaster(deps.element);
          const slotPos = resolvePageSlotPos(cur, item.op.pageId);
          const res = detachMasterFrameOnPage(cur, item.op.pageId, item.op.targetId, slotPos);
          if (res === null) {
            abort(
              ErrorCode.OP_INVALID,
              `Master detach rejected on ${item.op.pageId}: ${item.op.targetId}`,
            );
            break;
          }
          applyProgressiveRendering(deps.element, res.doc);
          deps.element.data = res.doc;
          warnings.push(
            "master.detach inverse is not expressible as ops; client history owns rollback",
          );
          break;
        }
        case "masterReapplyLayout": {
          const cur = readDocSnapshotForMaster(deps.element);
          const nextDoc = reapplyMasterPreservingContent(cur, item.op.pageIds, {
            ...(item.op.syncPageGeometry !== undefined && {
              syncPageGeometry: item.op.syncPageGeometry,
            }),
          }).doc;
          applyProgressiveRendering(deps.element, nextDoc);
          deps.element.data = nextDoc;
          warnings.push(
            "master.reapplyLayout inverse is not expressible as ops; client history owns rollback",
          );
          break;
        }
        case "masterConnectPrimaryTextFlow": {
          const cur = readDocSnapshotForMaster(deps.element);
          const target = item.op.pageIds ?? item.op.startPageId;
          if (target === undefined) {
            abort(ErrorCode.OP_INVALID, "master.connectPrimaryTextFlow requires pageIds or startPageId");
            break;
          }
          const res = connectPrimaryTextFlow(cur, target, {
            ...(item.op.autoAddPages !== undefined && { autoAddPages: item.op.autoAddPages }),
          });
          if (!res.storyId) {
            abort(ErrorCode.OP_INVALID, "Failed to connect Primary Text Flow");
            break;
          }
          applyProgressiveRendering(deps.element, res.doc);
          deps.element.data = res.doc;
          for (const addedPid of res.addedPageIds) {
            createdIds.push(addedPid);
          }
          warnings.push(
            "master.connectPrimaryTextFlow inverse is not expressible as ops; client history owns rollback",
          );
          break;
        }
        case "pageSetSection": {
          const cur = readDocSnapshotForMaster(deps.element);
          const prevSection = (cur.pages ?? []).find((p) => p.id === item.op.pageId)?.sectionName;
          const nextPages = setPageSectionName(cur.pages ?? [], item.op.pageId, item.op.sectionName);
          const nextDoc: DocumentData = { ...cur, pages: nextPages };
          applyProgressiveRendering(deps.element, nextDoc);
          deps.element.data = nextDoc;
          inverseOps.unshift({
            op: "page.setSection",
            pageId: item.op.pageId,
            ...(prevSection !== undefined && { sectionName: prevSection }),
          });
          break;
        }
        case "pageAdd": {
          const cur = readDocSnapshotForMaster(deps.element);
          const anchorId = item.op.anchorPageId ?? deps.getActivePageId?.() ?? null;
          // 우선순위: op.masterId(명시) → 활성 면 마스터 → defaultMasterId → masters[0] (D-07).
          const { masterId: inheritedMasterId, spec } = resolveNewPageContext(cur, {
            anchorPageId: anchorId,
            ...(item.op.masterId !== undefined && { requestedMasterId: item.op.masterId }),
            ...(item.op.pageNumber !== undefined && { requestedPageNumber: item.op.pageNumber }),
            ...(item.op.position !== undefined && { position: item.op.position }),
          });
          const count = item.op.count ?? 1;
          const newIds = Array.from({ length: count }, () => genUUID());
          // 세미안틱스(D-05/D-06): explicit pageNumber·sectionName은 첫 면에만 기록하고,
          // 나머지 N-1면은 auto(sectionName은 엔진 전방 상속). explicit pageNumber 지정 시
          // `insertPages`가 번호 정렬 위치를 결정하므로 `position` 옵션은 무시된다.
          // styleName은 전방 상속이 없으므로 추가 면 전체에 기록한다.
          const newPages = newIds.map((id, index) =>
            buildNewPage(spec, {
              id,
              ...(index === 0 && item.op.pageNumber !== undefined && { pageNumber: item.op.pageNumber }),
              ...(index === 0 && item.op.sectionName !== undefined && { sectionName: item.op.sectionName }),
              ...(item.op.styleName !== undefined && { styleName: item.op.styleName }),
              ...(inheritedMasterId !== null && { masterId: inheritedMasterId }),
            }),
          );
          const nextDoc: DocumentData = {
            ...cur,
            pages: insertPages(
              cur.pages ?? [],
              newPages,
              item.op.position ?? "after-active",
              anchorId,
            ),
          };
          const synced = syncDocumentSpreadMargins(cur, nextDoc);
          applyProgressiveRendering(deps.element, synced);
          deps.element.data = synced;
          createdIds.push(...newIds);
          warnings.push("page.add has no inverse op; client history rollback is authoritative");
          break;
        }
        case "anchorInsert": {
          const anchor = deps.manager.insertTextAnchor(item.op.name, {
            frameId: item.op.frameId,
            offset: item.op.offset,
          });
          if (!anchor) {
            abort(ErrorCode.OP_INVALID, `Failed to insert text anchor in frame: ${item.op.frameId}`);
            break;
          }
          createdIds.push(anchor.id);
          inverseOps.unshift({ op: "anchor.remove", anchorId: anchor.id });
          break;
        }
        case "xrefInsert": {
          const xref = deps.manager.insertCrossReference({
            frameId: item.op.frameId,
            offset: item.op.offset,
            destinationType: item.op.destinationType,
            ...(item.op.targetFrameId !== undefined && { targetFrameId: item.op.targetFrameId }),
            ...(item.op.targetStoryId !== undefined && { targetStoryId: item.op.targetStoryId }),
            ...(item.op.targetParagraphIndex !== undefined && { targetParagraphIndex: item.op.targetParagraphIndex }),
            ...(item.op.targetAnchorId !== undefined && { targetAnchorId: item.op.targetAnchorId }),
            formatId: item.op.formatId,
            ...(item.op.characterStyleName !== undefined && { characterStyleName: item.op.characterStyleName }),
          });
          if (!xref) {
            abort(ErrorCode.OP_INVALID, `Failed to insert cross-reference in frame: ${item.op.frameId}`);
            break;
          }
          createdIds.push(xref.id);
          inverseOps.unshift({ op: "xref.remove", xrefId: xref.id });
          break;
        }
        case "xrefUpdateAll": {
          deps.manager.updateCrossReferences();
          pushSnapshotRollbackWarning(warnings);
          break;
        }
        case "tocGenerate": {
          const inst = deps.manager.generateToc(item.op.tocStyleId, item.op.targetFrameId);
          if (!inst) {
            abort(ErrorCode.OP_INVALID, `Unknown TOC style: ${item.op.tocStyleId}`);
            break;
          }
          createdIds.push(inst.id);
          pushSnapshotRollbackWarning(warnings);
          break;
        }
        case "tocUpdate": {
          const ok = deps.manager.updateToc(item.op.tocStyleId);
          if (!ok && item.op.tocStyleId !== undefined) {
            abort(ErrorCode.OP_INVALID, `Unknown or uninstantiated TOC style: ${item.op.tocStyleId}`);
            break;
          }
          pushSnapshotRollbackWarning(warnings);
          break;
        }
        case "tocSetStyle": {
          const { op: _opKind, ...styleDef } = item.op;
          const priorStyle = deps.element.data.tocStyles?.find((s) => s.id === styleDef.id);
          if (!deps.manager.upsertTocStyle(styleDef)) {
            abort(ErrorCode.OP_INVALID, `Failed to update TOC style: ${styleDef.id}`);
            break;
          }
          if (priorStyle !== undefined) {
            inverseOps.unshift({ op: "toc.setStyle", ...canonicalizeTocStyle(priorStyle) });
          } else {
            inverseOps.unshift({ op: "toc.deleteStyle", tocStyleId: styleDef.id });
          }
          break;
        }
        case "indexAddMarker": {
          if (item.op.levels && item.op.levels.length > 0) {
            const [l1, l2, l3, l4] = item.op.levels;
            if (l1) {
              const levels: [string, string?, string?, string?] = [l1];
              if (l2 !== undefined && l2.length > 0) levels.push(l2);
              if (l3 !== undefined && l3.length > 0) levels.push(l3);
              if (l4 !== undefined && l4.length > 0) levels.push(l4);
              // 배치 전 스냅샷의 토픽 존재 여부로 "이 배치가 생성한 엔티티"를 판정한다.
              const priorTopicExisted = (deps.element.data.indexTopics ?? []).some(
                (t) => t.id === item.op.topicId,
              );
              const marker = deps.manager.upsertIndexTopicAndInsertMarker(
                { id: item.op.topicId, levels },
                {
                  pageRangeType: item.op.pageRangeType ?? "currentPage",
                  ...(item.op.pageRangeStyleName !== undefined && { pageRangeStyleName: item.op.pageRangeStyleName }),
                  ...(item.op.pageRangeCount !== undefined && { pageRangeCount: item.op.pageRangeCount }),
                  ...(item.op.numberStyleOverride !== undefined && { numberStyleOverride: item.op.numberStyleOverride }),
                  frameId: item.op.frameId,
                  ...(item.op.offset !== undefined && { offset: item.op.offset }),
                },
              );
              if (!marker) {
                abort(ErrorCode.OP_INVALID, `Failed to insert index marker in frame: ${item.op.frameId}`);
                break;
              }
              createdIds.push(marker.id);
              if (!priorTopicExisted) createdIds.push(item.op.topicId);
              inverseOps.unshift({ op: "index.removeMarker", markerId: marker.id });
              warnings.push("index.addMarker inverse removes only the marker; a topic supplied via levels remains");
              break;
            }
          }
          const marker = deps.manager.insertIndexMarker({
            topicId: item.op.topicId,
            frameId: item.op.frameId,
            offset: item.op.offset,
            ...(item.op.pageRangeType !== undefined && { pageRangeType: item.op.pageRangeType }),
            ...(item.op.pageRangeStyleName !== undefined && { pageRangeStyleName: item.op.pageRangeStyleName }),
            ...(item.op.pageRangeCount !== undefined && { pageRangeCount: item.op.pageRangeCount }),
            ...(item.op.numberStyleOverride !== undefined && { numberStyleOverride: item.op.numberStyleOverride }),
          });
          if (!marker) {
            abort(ErrorCode.OP_INVALID, `Failed to insert index marker in frame: ${item.op.frameId}`);
            break;
          }
          createdIds.push(marker.id);
          inverseOps.unshift({ op: "index.removeMarker", markerId: marker.id });
          break;
        }
        case "indexGenerate": {
          const story = deps.manager.generateIndex(
            {
              title: item.op.title,
              ...(item.op.titleStyleName !== undefined && { titleStyleName: item.op.titleStyleName }),
              format: item.op.format,
              includeSectionHeadings: item.op.includeSectionHeadings,
              ...(item.op.includeEmptySections !== undefined && { includeEmptySections: item.op.includeEmptySections }),
              ...(item.op.sectionHeadingStyleName !== undefined && { sectionHeadingStyleName: item.op.sectionHeadingStyleName }),
              ...(item.op.levelStyleNames !== undefined && { levelStyleNames: item.op.levelStyleNames as [string?, string?, string?, string?] }),
              ...(item.op.pageNumberStyleName !== undefined && { pageNumberStyleName: item.op.pageNumberStyleName }),
              ...(item.op.crossRefStyleName !== undefined && { crossRefStyleName: item.op.crossRefStyleName }),
              ...(item.op.crossRefTopicStyleName !== undefined && { crossRefTopicStyleName: item.op.crossRefTopicStyleName }),
              ...(item.op.separators !== undefined && { separators: item.op.separators }),
            },
            item.op.targetFrameId,
          );
          if (!story) {
            abort(ErrorCode.OP_INVALID, "Failed to generate index");
            break;
          }
          if (story.id) createdIds.push(story.id);
          pushSnapshotRollbackWarning(warnings);
          break;
        }
        case "footnoteInsert": {
          const insertedNote = deps.manager.insertFootnote(item.op.content, {
            frameId: item.op.frameId,
            offset: item.op.offset,
          });
          if (!insertedNote) {
            abort(ErrorCode.OP_INVALID, `Failed to insert footnote in frame: ${item.op.frameId}`);
            break;
          }
          createdIds.push(insertedNote.id);
          inverseOps.unshift({ op: "footnote.remove", footnoteId: insertedNote.id });
          break;
        }
        case "footnoteSetOptions": {
          const { op: _opKind, ...patch } = item.op;
          const priorOptions = deps.element.data.footnoteOptions;
          const changed = deps.manager.updateFootnoteOptions(patch);
          if (!changed) break;
          const defaultFootnoteMaxAreaPercent = DEFAULT_FOOTNOTE_OPTIONS.maxAreaPercent ?? DEFAULT_MAX_AREA_PERCENT_UNLIMITED;
          const { patch: inversePatch, unexpressibleKeys } = buildNoteOptionsInversePatch(
            Object.keys(patch) as (keyof FootnoteOptions)[],
            priorOptions,
            { ...DEFAULT_FOOTNOTE_OPTIONS, maxAreaPercent: defaultFootnoteMaxAreaPercent },
          );
          inverseOps.unshift({ op: "footnote.setOptions", ...inversePatch });
          for (const key of unexpressibleKeys) {
            warnings.push(`footnote.setOptions inverse cannot express unset for "${key}"; snapshot rollback covers it`);
          }
          break;
        }
        case "endnoteInsert": {
          const insertedNote = deps.manager.insertEndnote(item.op.content, {
            frameId: item.op.frameId,
            offset: item.op.offset,
          });
          if (!insertedNote) {
            abort(ErrorCode.OP_INVALID, `Failed to insert endnote in frame: ${item.op.frameId}`);
            break;
          }
          createdIds.push(insertedNote.id);
          inverseOps.unshift({ op: "endnote.remove", endnoteId: insertedNote.id });
          break;
        }
        case "endnoteSetOptions": {
          const { op: _opKind, ...patch } = item.op;
          const priorOptions = deps.element.data.endnoteOptions;
          const changed = deps.manager.updateEndnoteOptions(patch);
          if (!changed) break;
          const { patch: inversePatch, unexpressibleKeys } = buildNoteOptionsInversePatch(
            Object.keys(patch) as (keyof EndnoteOptions)[],
            priorOptions,
            DEFAULT_ENDNOTE_OPTIONS,
          );
          inverseOps.unshift({ op: "endnote.setOptions", ...inversePatch });
          for (const key of unexpressibleKeys) {
            warnings.push(`endnote.setOptions inverse cannot express unset for "${key}"; snapshot rollback covers it`);
          }
          break;
        }
        case "noteConvert": {
          const converted =
            item.op.direction === "footnotesToEndnotes"
              ? deps.manager.convertFootnotesToEndnotes()
              : deps.manager.convertEndnotesToFootnotes();
          if (!converted) break;
          inverseOps.unshift({
            op: "note.convert",
            direction:
              item.op.direction === "footnotesToEndnotes" ? "endnotesToFootnotes" : "footnotesToEndnotes",
          });
          break;
        }
        case "anchorRemove": {
          const ok = deps.manager.deleteTextAnchor(item.op.anchorId);
          if (!ok) {
            abort(ErrorCode.OP_INVALID, `Unknown text anchor: ${item.op.anchorId}`);
            break;
          }
          deletedIds.push(item.op.anchorId);
          pushSnapshotRollbackWarning(warnings);
          break;
        }
        case "xrefRemove": {
          const ok = deps.manager.deleteCrossReference(item.op.xrefId);
          if (!ok) {
            abort(ErrorCode.OP_INVALID, `Unknown cross-reference: ${item.op.xrefId}`);
            break;
          }
          deletedIds.push(item.op.xrefId);
          pushSnapshotRollbackWarning(warnings);
          break;
        }
        case "footnoteRemove": {
          const ok = deps.manager.deleteFootnote(item.op.footnoteId);
          if (!ok) {
            abort(ErrorCode.OP_INVALID, `Unknown footnote: ${item.op.footnoteId}`);
            break;
          }
          deletedIds.push(item.op.footnoteId);
          pushSnapshotRollbackWarning(warnings);
          break;
        }
        case "endnoteRemove": {
          const ok = deps.manager.deleteEndnote(item.op.endnoteId);
          if (!ok) {
            abort(ErrorCode.OP_INVALID, `Unknown endnote: ${item.op.endnoteId}`);
            break;
          }
          deletedIds.push(item.op.endnoteId);
          pushSnapshotRollbackWarning(warnings);
          break;
        }
        case "footnoteSetContent": {
          const prev = deps.manager.readFootnote(item.op.footnoteId);
          const ok = deps.manager.updateFootnoteContent(item.op.footnoteId, item.op.content);
          if (!ok) {
            abort(ErrorCode.OP_INVALID, `Unknown footnote: ${item.op.footnoteId}`);
            break;
          }
          if (
            prev !== undefined &&
            typeof prev.content === "string" &&
            (prev.paragraphs === undefined || prev.paragraphs.length === 0)
          ) {
            inverseOps.unshift({
              op: "footnote.setContent",
              footnoteId: item.op.footnoteId,
              content: prev.content,
            });
          } else {
            pushSnapshotRollbackWarning(warnings);
          }
          break;
        }
        case "endnoteSetContent": {
          const prev = deps.manager.readEndnote(item.op.endnoteId);
          const ok = deps.manager.updateEndnoteContent(item.op.endnoteId, item.op.content);
          if (!ok) {
            abort(ErrorCode.OP_INVALID, `Unknown endnote: ${item.op.endnoteId}`);
            break;
          }
          if (
            prev !== undefined &&
            typeof prev.content === "string" &&
            (prev.paragraphs === undefined || prev.paragraphs.length === 0)
          ) {
            inverseOps.unshift({
              op: "endnote.setContent",
              endnoteId: item.op.endnoteId,
              content: prev.content,
            });
          } else {
            pushSnapshotRollbackWarning(warnings);
          }
          break;
        }
        case "indexRemoveMarker": {
          const ok = deps.manager.deleteIndexMarker(item.op.markerId);
          if (!ok) {
            abort(ErrorCode.OP_INVALID, `Unknown index marker: ${item.op.markerId}`);
            break;
          }
          deletedIds.push(item.op.markerId);
          pushSnapshotRollbackWarning(warnings);
          break;
        }
        case "tocDeleteStyle": {
          const ok = deps.manager.deleteTocStyle(item.op.tocStyleId);
          if (!ok) {
            abort(ErrorCode.OP_INVALID, `Unknown TOC style: ${item.op.tocStyleId}`);
            break;
          }
          deletedIds.push(item.op.tocStyleId);
          pushSnapshotRollbackWarning(warnings);
          break;
        }
        case "xrefDeleteFormat": {
          const ok = deps.manager.deleteCrossReferenceFormat(item.op.formatId);
          if (!ok) {
            abort(ErrorCode.OP_INVALID, `Unknown cross-reference format: ${item.op.formatId}`);
            break;
          }
          deletedIds.push(item.op.formatId);
          pushSnapshotRollbackWarning(warnings);
          break;
        }
        default:
          break;
      }
    }

    const needsSpreadMarginSync = docPatch.spreadPages !== undefined || pageNumberChanged;
    if (firstFailure === null && (docPatch.pageStart !== undefined || needsSpreadMarginSync)) {
      const current = readPageDataFlushed(deps.element);
      const patched: DocumentData = {
        ...current,
        ...(docPatch.pageStart !== undefined && { pageStart: docPatch.pageStart }),
        ...(docPatch.spreadPages !== undefined && { spreadPages: docPatch.spreadPages }),
      };
      if (docPatch.pageStart !== undefined) {
        warnings.push(
          'pageStart is deprecated and ignored for spread slot layout; use pageNumber parity instead.',
        );
      }
      deps.element.data = needsSpreadMarginSync
        ? syncDocumentSpreadMargins(before, patched, {
            syncDocumentToggleToPages: true,
            ...(explicitlyEditedMarginPageIds.size > 0 && {
              skipPageIds: explicitlyEditedMarginPageIds,
            }),
          })
        : patched;
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    abort(ErrorCode.OP_INVALID, `Engine threw: ${message}`);
  } finally {
    endMutationBatch();
  }

  if (firstFailure !== null) {
    applyProgressiveRendering(deps.element, before);
    deps.element.data = before;
    return firstFailure;
  }

  const data = readPageDataFlushed(deps.element);
  const historyId = deps.pushSnapshot(data, {
    actor: `agent:${agentKey}`,
    label: `AI: ${intent}`,
  });

  return {
    ok: true,
    result: {
      revision: deps.getRevision(),
      historyId,
      appliedOps: planned.length,
      inverseOps,
      warnings,
      createdIds,
      deletedIds,
    },
    ...(placedFrames.length > 0 && { placedFrames }),
  };
};
