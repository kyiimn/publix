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
  type TableCellSelection,
  type TableCellData,
  type TableRowData,
} from "layout-element";
import type { DocumentData, EditManager } from "layout-element/react";
import { ErrorCode } from "@publix/core";
import type {
  ApplyResult,
  FrameCreateOp,
  FrameCrossPageOp,
  FrameDeleteOp,
  FrameMoveOp,
  FrameReorderOp,
  FrameResizeOp,
  FrameSetPropsOp,
  ImageSetPropsOp,
  LayoutOp,
  LockupCreateOp,
  LockupDisbandOp,
  PageSetPropsOp,
  TableEditOp,
  TextReplaceOp,
  TextStyleOp,
  ThreadLinkOp,
  ThreadSplitOp,
  ThreadUnlinkOp,
} from "@publix/dto";
import { readPageDataFlushed } from "@/lib/read-page-data";
import { beginMutationBatch, endMutationBatch } from "@/components/editor/mutation-batch";
import type { SnapshotActor } from "@/hooks/editor/use-editor-history";

/**
 * Client-side command adapter: translates id-addressed ops into engine calls,
 * compensates for setters that fire no EditManager event, and pushes exactly
 * one undo snapshot per batch (C-4, §7.4, §7.5).
 *
 * Selection-based engine APIs are never used. Structural table edits that the
 * engine only exposes through selection-coordinate APIs are implemented by
 * rewriting `TableData` (id-keyed reconcile) instead.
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
  /** Returns the most recent snapshot id, used when a batch changed no data. */
  getLastHistoryId: () => string | null;
  /** Currently focused text frame id — text injection on it is rejected (R-5). */
  focusedTextFrameId: string | null;
  /** Current client-owned revision before this batch. */
  revision: number;
  /** Reads the client revision AFTER the batch (snapshot push may bump it). */
  getRevision: () => number;
  /** Ensures the page containing `id` is mounted (parked-page editing). */
  ensureMounted: (id: string) => void;
};

/** Successful batch application. */
export type ApplyOpsSuccess = { ok: true; result: ApplyResult };

/** Rejected batch application — nothing was applied (atomic preflight). */
export type ApplyOpsFailure = {
  ok: false;
  code: ErrorCode;
  message: string;
  revision: number;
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

const PROTECTED_ROLES: ReadonlySet<string> = new Set(["ad", "header"]);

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
): ApplyOpsFailure => ({ ok: false, code, message, revision });

const toTextContent = (
  content: unknown,
): string | (string | import("layout-element").TextInlineData)[] | null => {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content as (string | import("layout-element").TextInlineData)[];
  }
  return null;
};

const buildFrameChildren = (
  type: FrameCreateOp["type"],
  content: unknown,
): FrameData["children"] | null => {
  if (type === "frame") return undefined;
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
  const data: FrameData = {
    type: "frame",
    left: op.rect.left,
    top: op.rect.top,
    width: op.rect.width,
    height: op.rect.height,
    ...(op.position !== undefined && { position: op.position }),
    ...(op.role !== undefined && isFrameRole(op.role) ? { role: op.role } : {}),
    ...(op.zIndex !== undefined && { zIndex: op.zIndex }),
    ...(children !== undefined && { children }),
  };
  return { data };
};

/** Parses `cellLabel` ("A1") into a zero-based grid coordinate. */
const parseCellLabel = (label: string): { row: number; col: number } | null => {
  const match = /^([A-Za-z]+)(\d+)$/.exec(label);
  if (match === null) return null;
  const letters = match[1];
  const digits = match[2];
  if (letters === undefined || digits === undefined) return null;
  let row = 0;
  for (const char of letters.toUpperCase()) {
    row = row * 26 + (char.charCodeAt(0) - 64);
  }
  return { row: row - 1, col: Number(digits) - 1 };
};

const resolveCellCoord = (
  root: LayoutDocumentElement,
  cellId: string,
): { row: number; col: number } | null => {
  const target = findById(root, cellId);
  if (!(target instanceof LayoutTableCellElement)) return null;
  return parseCellLabel(target.cellLabel);
};

const normalizeColWidths = (table: LayoutTableElement, columnCount: number): number[] => {
  const raw = table.colWidths;
  if (Array.isArray(raw) && raw.length === columnCount) return [...raw];
  if (Array.isArray(raw)) {
    const widths = [...raw];
    while (widths.length < columnCount) widths.push(widths[widths.length - 1] ?? 10);
    return widths.slice(0, columnCount);
  }
  return Array.from({ length: columnCount }, () => 10);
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

type PlannedOp =
  | { kind: "frame"; op: FrameMoveOp | FrameResizeOp | FrameSetPropsOp; frame: LayoutFrameElement }
  | { kind: "text"; op: TextReplaceOp | TextStyleOp; textFrame: LayoutTextFrameElement }
  | {
      kind: "frameCreate";
      op: FrameCreateOp;
      container: LayoutPageElement | LayoutFrameElement | LayoutTableCellElement;
      data: FrameData;
    }
  | { kind: "frameDelete"; op: FrameDeleteOp; frame: LayoutFrameElement }
  | { kind: "page"; op: PageSetPropsOp; page: LayoutPageElement }
  | { kind: "image"; op: ImageSetPropsOp; image: LayoutImageElement }
  | { kind: "table"; op: TableEditOp; table: LayoutTableElement }
  | { kind: "threadLink"; op: ThreadLinkOp }
  | { kind: "threadUnlink"; op: ThreadUnlinkOp }
  | { kind: "threadSplit"; op: ThreadSplitOp }
  | { kind: "frameReorder"; op: FrameReorderOp }
  | { kind: "frameCrossPage"; op: FrameCrossPageOp }
  | { kind: "lockupCreate"; op: LockupCreateOp }
  | { kind: "lockupDisband"; op: LockupDisbandOp };

/**
 * Applies a batch of ops atomically from the editor's perspective: preflight
 * resolves every target, mutation is batched, and one snapshot is pushed.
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
 *   { element, manager, pushSnapshot, getLastHistoryId, focusedTextFrameId, revision },
 *   [{ op: "frame.move", id: "f1", left: 12, top: 40 }],
 *   "기사 프레임을 2단 위치로 이동",
 *   "ag_123",
 * );
 * if (!outcome.ok) return { ok: false, code: outcome.code };
 * return { ok: true, revision: outcome.result.revision, historyId: outcome.result.historyId };
 * ```
 */
/** Ids whose containing page must be mounted before a DOM-resolved edit. */
const mountIds = (op: LayoutOp): string[] => {
  switch (op.op) {
    case "frame.create":
      return [op.parentId];
    case "thread.link":
      return [op.sourceId, op.targetId];
    case "thread.unlink":
    case "lockup.create":
    case "lockup.disband":
      return op.frameIds;
    case "frame.reorder":
      return [...op.frameIds, op.anchor.frameId];
    case "frame.crossPage":
      return op.frameIds;
    default:
      return [op.id];
  }
};

export const applyLayoutOps = (
  deps: ApplyOpsDeps,
  ops: LayoutOp[],
  intent: string,
  agentKey: string,
): ApplyOpsOutcome => {
  const planned: PlannedOp[] = [];

  for (const op of ops) {
    for (const id of mountIds(op)) deps.ensureMounted(id);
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
        planned.push({ kind: "text", op, textFrame });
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
        planned.push({ kind: "table", op, table });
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
        planned.push({ kind: "threadUnlink", op });
        break;
      case "thread.split":
        planned.push({ kind: "threadSplit", op });
        break;
      case "frame.reorder":
        planned.push({ kind: "frameReorder", op });
        break;
      case "frame.crossPage":
        planned.push({ kind: "frameCrossPage", op });
        break;
      case "lockup.create":
        planned.push({ kind: "lockupCreate", op });
        break;
      case "lockup.disband":
        planned.push({ kind: "lockupDisband", op });
        break;
      default:
        return fail(ErrorCode.OP_INVALID, `Unsupported op: ${String(op)}`, deps.revision);
    }
  }

  const inverseOps: LayoutOp[] = [];
  const warnings: string[] = [];
  const createdIds: string[] = [];
  const deletedIds: string[] = [];
  let docPatch: Pick<PageSetPropsOp, "pageStart" | "spreadPages"> = {};

  beginMutationBatch();
  try {
    for (const item of planned) {
      switch (item.kind) {
        case "text": {
          const content = toTextContent(item.op.content);
          if (content === null) {
            return fail(ErrorCode.OP_INVALID, `Invalid text content: ${item.op.id}`, deps.revision);
          }
          const previous = item.textFrame.content;
          item.textFrame.content = content;
          deps.manager.notifyTextChange(item.textFrame);
          inverseOps.unshift({
            op: item.op.op === "text.style" ? "text.style" : "text.replace",
            id: item.op.id,
            content: previous,
          });
          break;
        }
        case "frame": {
          const frame = item.frame;
          switch (item.op.op) {
            case "frame.move":
              inverseOps.unshift({
                op: "frame.move",
                id: item.op.id,
                left: frame.left,
                top: frame.top,
              });
              frame.left = item.op.left;
              frame.top = item.op.top;
              break;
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
            case "frame.setProps":
              inverseOps.unshift({
                op: "frame.setProps",
                id: item.op.id,
                role: frame.role,
                visible: frame.visible,
                lock: frame.lock,
                zIndex: frame.zIndex,
                ...(frame.rotation !== undefined && { rotation: frame.rotation }),
                ...(frame.backgroundColor !== undefined && { backgroundColor: frame.backgroundColor }),
                ...(frame.backgroundOpacity !== undefined && { backgroundOpacity: frame.backgroundOpacity }),
                ...(frame.borderTopWidth !== undefined && { borderTopWidth: frame.borderTopWidth }),
                ...(frame.borderRightWidth !== undefined && { borderRightWidth: frame.borderRightWidth }),
                ...(frame.borderBottomWidth !== undefined && { borderBottomWidth: frame.borderBottomWidth }),
                ...(frame.borderLeftWidth !== undefined && { borderLeftWidth: frame.borderLeftWidth }),
                ...(frame.paddingTop !== undefined && { paddingTop: frame.paddingTop }),
                ...(frame.paddingRight !== undefined && { paddingRight: frame.paddingRight }),
                ...(frame.paddingBottom !== undefined && { paddingBottom: frame.paddingBottom }),
                ...(frame.paddingLeft !== undefined && { paddingLeft: frame.paddingLeft }),
              });
              if (item.op.role !== undefined) frame.role = item.op.role as FrameRole;
              if (item.op.visible !== undefined) frame.visible = item.op.visible;
              if (item.op.lock !== undefined) frame.lock = item.op.lock;
              if (item.op.zIndex !== undefined) frame.zIndex = item.op.zIndex;
              if (item.op.rotation !== undefined) frame.rotation = item.op.rotation;
              if (item.op.backgroundColor !== undefined) frame.backgroundColor = item.op.backgroundColor;
              if (item.op.backgroundOpacity !== undefined) frame.backgroundOpacity = item.op.backgroundOpacity;
              if (item.op.borderTopWidth !== undefined) frame.borderTopWidth = item.op.borderTopWidth;
              if (item.op.borderRightWidth !== undefined) frame.borderRightWidth = item.op.borderRightWidth;
              if (item.op.borderBottomWidth !== undefined) frame.borderBottomWidth = item.op.borderBottomWidth;
              if (item.op.borderLeftWidth !== undefined) frame.borderLeftWidth = item.op.borderLeftWidth;
              if (item.op.paddingTop !== undefined) frame.paddingTop = item.op.paddingTop;
              if (item.op.paddingRight !== undefined) frame.paddingRight = item.op.paddingRight;
              if (item.op.paddingBottom !== undefined) frame.paddingBottom = item.op.paddingBottom;
              if (item.op.paddingLeft !== undefined) frame.paddingLeft = item.op.paddingLeft;
              break;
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
          const id = item.op.id;
          item.frame.remove();
          deps.manager.pruneLockups();
          deletedIds.push(id);
          break;
        }
        case "page": {
          const page = item.page;
          const op = item.op;
          if (op.width !== undefined) page.width = op.width;
          if (op.height !== undefined) page.height = op.height;
          if (op.columns !== undefined) page.columns = op.columns;
          if (op.gap !== undefined) page.gap = op.gap;
          if (op.paddingTop !== undefined) page.paddingTop = op.paddingTop;
          if (op.paddingRight !== undefined) page.paddingRight = op.paddingRight;
          if (op.paddingBottom !== undefined) page.paddingBottom = op.paddingBottom;
          if (op.paddingLeft !== undefined) page.paddingLeft = op.paddingLeft;
          if (op.pageNumber !== undefined) {
            page.engine?.ensureCommitted();
            page.data = { ...page.data, pageNumber: op.pageNumber };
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
          break;
        }
        case "table": {
          const applyTableEdit = (): boolean => {
            const table = item.table;
            const edit = item.op.edit;
            if (edit.kind === "cell.merge") {
              const coords = edit.cellIds.map((id) => resolveCellCoord(deps.element, id));
              if (coords.some((coord) => coord === null)) return false;
              const points = coords.filter((coord): coord is { row: number; col: number } => coord !== null);
              const rows = points.map((point) => point.row);
              const cols = points.map((point) => point.col);
              const anchor = { row: Math.min(...rows), col: Math.min(...cols) };
              const focus = { row: Math.max(...rows), col: Math.max(...cols) };
              const selection: TableCellSelection = { mode: "range", anchor, focus };
              const structure = table.structureEditor;
              if (structure === null) return false;
              structure.mergeCells(selection);
              return true;
            }
            if (edit.kind === "cell.unmerge") {
              const coord = resolveCellCoord(deps.element, edit.cellId);
              const structure = table.structureEditor;
              if (coord === null || structure === null) return false;
              structure.unmergeCell(coord);
              return true;
            }
            if (edit.kind === "cell.setContent") {
              const cell = findById(deps.element, edit.cellId);
              if (!(cell instanceof LayoutTableCellElement)) return false;
              const textFrame = cell.querySelector("x-layout-text-frame");
              if (!(textFrame instanceof LayoutTextFrameElement)) return false;
              textFrame.content = edit.content;
              deps.manager.notifyTextChange(textFrame);
              return true;
            }

            const rows = table.rows.map((row) => row);
            const columnCount = table.gridResolution?.colCount ?? rows[0]?.children.length ?? 0;
            const widths = normalizeColWidths(table, columnCount);
            if (columnCount === 0) return false;

            if (edit.kind === "row.insert") {
              const count = edit.count ?? 1;
              const templateHeight = edit.height ?? rows[0]?.height ?? 10;
              const insertAt = Math.min(edit.index, rows.length);
              const newRows: TableRowData[] = [];
              for (let i = 0; i < count; i += 1) {
                newRows.push({
                  type: "tr",
                  height: templateHeight,
                  children: Array.from({ length: columnCount }, () => createEmptyCell()),
                });
              }
              rows.splice(insertAt, 0, ...newRows);
            } else if (edit.kind === "row.delete") {
              if (rows.length <= 1 || edit.index >= rows.length) return false;
              rows.splice(edit.index, 1);
            } else if (edit.kind === "column.insert") {
              const width = edit.width ?? widths[edit.index] ?? 10;
              const insertAt = Math.min(edit.index, widths.length);
              widths.splice(insertAt, 0, width);
              for (const row of rows) {
                row.children.splice(insertAt, 0, createEmptyCell());
              }
            } else if (edit.kind === "column.delete") {
              if (widths.length <= 1 || edit.index >= widths.length) return false;
              widths.splice(edit.index, 1);
              for (const row of rows) row.children.splice(edit.index, 1);
            }

            table.data = { ...table.data, colWidths: widths, children: rows };
            table.notifyTablePropertyChange();
            return true;
          };
          if (!applyTableEdit()) {
            warnings.push(`Table edit rejected: ${item.op.edit.kind}`);
          }
          break;
        }
        case "threadLink": {
          const source = resolveTextFrame(deps.element, item.op.sourceId);
          const target = resolveTextFrame(deps.element, item.op.targetId);
          if (source === null || target === null) {
            warnings.push(`Thread link rejected: ${item.op.sourceId} -> ${item.op.targetId}`);
            break;
          }
          const ok = deps.manager.linkTextFrames(
            source,
            target,
            {
              ...(item.op.position !== undefined && { position: item.op.position }),
              ...(item.op.force !== undefined && { force: item.op.force }),
            },
          );
          if (!ok) warnings.push(`Thread link rejected: ${item.op.sourceId} -> ${item.op.targetId}`);
          break;
        }
        case "threadUnlink": {
          for (const frameId of item.op.frameIds) {
            const textFrame = resolveTextFrame(deps.element, frameId);
            if (textFrame === null || !deps.manager.unlinkTextFrame(textFrame)) {
              warnings.push(`Thread unlink rejected: ${frameId}`);
            }
          }
          break;
        }
        case "threadSplit": {
          const textFrame = resolveTextFrame(deps.element, item.op.id);
          if (textFrame === null || !deps.manager.splitThread(textFrame, item.op.at)) {
            warnings.push(`Thread split rejected: ${item.op.id}`);
          }
          break;
        }
        case "frameReorder": {
          const ok = deps.manager.reorderLayoutsToPosition(
            item.op.frameIds,
            item.op.parentId,
            item.op.anchor,
          );
          if (!ok) warnings.push(`Frame reorder rejected: ${item.op.frameIds.join(",")}`);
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
          if (!ok) warnings.push(`Frame crossPage rejected: ${item.op.frameIds.join(",")}`);
          break;
        }
        case "lockupCreate": {
          const uid = deps.manager.createLockup(item.op.frameIds);
          if (uid === null) {
            warnings.push(`Lockup create rejected: ${item.op.frameIds.join(",")}`);
          }
          break;
        }
        case "lockupDisband": {
          const uid =
            item.op.lockupId ??
            (item.op.frameIds[0] !== undefined
              ? deps.manager.getLockupOfFrame(item.op.frameIds[0])?.uid
              : undefined);
          if (uid === undefined || !deps.manager.disbandLockup(uid)) {
            warnings.push(`Lockup disband rejected: ${uid ?? "unknown"}`);
          }
          break;
        }
        default:
          break;
      }
    }

    if (docPatch.pageStart !== undefined || docPatch.spreadPages !== undefined) {
      const current = readPageDataFlushed(deps.element);
      deps.element.data = {
        ...current,
        ...(docPatch.pageStart !== undefined && { pageStart: docPatch.pageStart }),
        ...(docPatch.spreadPages !== undefined && { spreadPages: docPatch.spreadPages }),
      };
    }
  } finally {
    endMutationBatch();
  }

  const data = readPageDataFlushed(deps.element);
  const historyId =
    deps.pushSnapshot(data, { actor: `agent:${agentKey}`, label: `AI: ${intent}` }) ??
    deps.getLastHistoryId() ??
    "";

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
  };
};
