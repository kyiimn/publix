import {
  LayoutFrameElement,
  LayoutImageElement,
  LayoutPageElement,
  LayoutTableElement,
  LayoutTextFrameElement,
  resolvePageEffectiveNumbers,
  type LayoutDocumentElement,
  type ParagraphStyle,
  type TextFrameEngine,
  type TextStyle,
} from "layout-element";
import {
  processBookDocuments,
  synchronizeBook,
  type BookData,
  type DocumentData,
  type EditManager,
  type PlaceGunItem,
} from "layout-element/react";
import { ErrorCode } from "@publix/core";
import {
  BookApplyArgsSchema,
  DEFAULT_CHAR_RECT_RANGE,
  DESTRUCTIVE_OPS,
  LayoutOpSchema,
  MAX_CHAR_RECT_RANGE,
  layoutOpTargetIds,
  type BookApplyResult,
  type DocumentSummary,
  type LayoutOp,
  type LayoutSessionScope,
  type PlaceGunPlaceOp,
  type ProposalMessage,
  type ResMessage,
} from "@publix/dto";
import { applyBookManifestOp } from "./book-ops";
import type { ApplyOpsOutcome } from "./editor-commands";
import { findNodeById, findNodeContextIn } from "./document-walk";
import { PlaceGunSourceError } from "./place-gun-source-error";
import { readPageDataFlushed } from "./read-page-data";
import {
  buildSpaceScanResult,
  toSpaceRect,
  type OccupiedRect,
  type SpaceRect,
  type SpaceScanResult,
} from "./space-scan";

const IDEMPOTENCY_CACHE_LIMIT = 64;

/** Transport-neutral agent execution response (`ResMessage` without frame envelope). */
export type AgentExecutionResult = Omit<ResMessage, "t" | "id">;

/** Active agent authorization binding used by both WS sessions and WebMCP. */
export type LayoutAgentBinding = {
  agentKey: string;
  scope: LayoutSessionScope;
  agentName: string;
};

/** Host bridge for book-level MCP ops (`book.apply`). */
export type BookAgentBridge = {
  getBook: () => BookData | null;
  getBookVersion: () => number;
  saveBook: (book: BookData) => Promise<void>;
  loadDocsMap: () => Promise<{
    docsById: Map<string, DocumentData>;
    missingIds: string[];
  }>;
  saveBookChangedDocs: (
    changedIds: readonly string[],
    docsById: ReadonlyMap<string, DocumentData>,
  ) => Promise<{ savedIds: string[]; failedIds: string[] }>;
  notifyChanged: () => void;
  notifyNumberingChanged: () => void;
};

/** Host editor callbacks required to read/mutate the live document. */
export type LayoutAgentExecutorDeps = {
  getElement: () => LayoutDocumentElement | null;
  getManager: () => EditManager | null;
  getRevision: () => number;
  getSummary: () => DocumentSummary;
  applyOps: (
    ops: LayoutOp[],
    intent: string,
    sessionKey: string,
    baseRevision: number,
    agentKey: string,
    resolvedPlaceGunItems?: ReadonlyMap<LayoutOp, PlaceGunItem>,
  ) => ApplyOpsOutcome;
  resolvePlaceGunItem?: (op: PlaceGunPlaceOp) => Promise<PlaceGunItem>;
  requestProposalApproval: (proposal: ProposalMessage) => Promise<boolean>;
  undo: () => void;
  getLastSnapshot: () => { id: string; actor: string } | null;
  ensureMounted?: (id: string) => void;
  /** Optional host bridge enabling `book.apply` session ops. */
  bookBridge?: BookAgentBridge;
};

type IdempotentEntry = { payloadHash: string; response: AgentExecutionResult };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isTextNode = (node: unknown): boolean =>
  isRecord(node) && (node.type === "text-frame" || node.type === "text");

/**
 * Converts a `resolvePlaceGunItem` error into a structured executor error response.
 */
const toResError = (error: unknown): AgentExecutionResult => {
  if (error instanceof PlaceGunSourceError) {
    return {
      ok: false,
      code: error.code,
      ...(error.message !== "" && { message: error.message }),
      ...(error.details !== undefined && { details: error.details }),
    };
  }
  return {
    ok: false,
    code: ErrorCode.INTERNAL_ERROR,
    ...(error instanceof Error && { message: error.message }),
  };
};

/**
 * Transport-neutral executor for layout agent reads, id-addressed op batches,
 * destructive-op proposals, Place Gun resolution, and agent-owned undo.
 *
 * Shared by:
 * - {@link LayoutSessionClient} (remote WebSocket MCP gateway)
 * - {@link WebMcpBridge} (in-browser `navigator.modelContext`)
 */
export class LayoutAgentExecutor {
  private readonly _deps: LayoutAgentExecutorDeps;
  private readonly _idempotency = new Map<string, IdempotentEntry>();

  constructor(deps: LayoutAgentExecutorDeps) {
    this._deps = deps;
  }

  /** Returns the current live document summary. */
  getSummary = (): DocumentSummary => this._deps.getSummary();

  /** Executes a `doc.get` read against the live mounted document. */
  executeDocGet = (
    binding: LayoutAgentBinding,
    args: { scope?: unknown; id?: unknown; start?: unknown; end?: unknown },
  ): AgentExecutionResult => {
    const element = this._deps.getElement();
    if (element === null) {
      return { ok: false, code: ErrorCode.SESSION_UNAVAILABLE };
    }
    const scopeKind = typeof args.scope === "string" ? args.scope : "document";
    const targetId = typeof args.id === "string" ? args.id : null;

    try {
      const data = readPageDataFlushed(element);
      if (scopeKind === "document") {
        if (binding.scope.kind !== "document") {
          return { ok: false, code: ErrorCode.OP_NOT_ALLOWED };
        }
      } else if (targetId !== null && !isInScopeData(data, targetId, binding.scope)) {
        return { ok: false, code: ErrorCode.OP_NOT_ALLOWED };
      }

      if (scopeKind === "space") {
        if (targetId === null) {
          return { ok: false, code: ErrorCode.OP_INVALID };
        }
        this._deps.ensureMounted?.(targetId);
        const result = resolveSpaceScanResult(element, targetId);
        if (result === null) {
          return { ok: false, code: ErrorCode.OP_INVALID };
        }
        return {
          ok: true,
          revision: this._deps.getRevision(),
          data: result,
        };
      }

      const lookupScope = scopeKind === "text.chars" ? "text" : scopeKind;
      const slice = readDocumentScope(data, lookupScope, targetId);
      if (slice === null) {
        return { ok: false, code: ErrorCode.OP_INVALID };
      }
      if (targetId !== null) {
        this._deps.ensureMounted?.(targetId);
      }
      if (scopeKind === "text.chars") {
        const textFrame = targetId !== null ? resolveTextFrameElement(element, targetId) : null;
        if (textFrame === null || targetId === null) {
          return { ok: false, code: ErrorCode.OP_INVALID };
        }
        const rawStart = typeof args.start === "number" ? args.start : 0;
        const rawEnd =
          typeof args.end === "number" ? args.end : rawStart + DEFAULT_CHAR_RECT_RANGE;
        if (
          !Number.isInteger(rawStart) ||
          !Number.isInteger(rawEnd) ||
          rawStart < 0 ||
          rawEnd <= rawStart ||
          rawEnd - rawStart > MAX_CHAR_RECT_RANGE
        ) {
          return { ok: false, code: ErrorCode.OP_INVALID };
        }
        return {
          ok: true,
          revision: this._deps.getRevision(),
          data: buildTextCharRects(textFrame.engine, textFrame, targetId, rawStart, rawEnd),
        };
      }
      return {
        ok: true,
        revision: this._deps.getRevision(),
        data: enrichScopeData(element, scopeKind, targetId, slice),
      };
    } catch {
      return { ok: false, code: ErrorCode.INTERNAL_ERROR };
    }
  };

  /** Executes a `thread.get` query against the live `EditManager`. */
  executeThreadGet = (binding: LayoutAgentBinding, id: unknown): AgentExecutionResult => {
    const manager = this._deps.getManager();
    const element = this._deps.getElement();
    if (manager === null || element === null || typeof id !== "string") {
      return { ok: false, code: ErrorCode.OP_INVALID };
    }
    try {
      const data = readPageDataFlushed(element);
      if (!isInScopeData(data, id, binding.scope)) {
        return { ok: false, code: ErrorCode.OP_NOT_ALLOWED };
      }
      this._deps.ensureMounted?.(id);
      const state = manager.getThreadState(resolveThreadTargetId(element, id));
      if (state === null) {
        return { ok: false, code: ErrorCode.OP_INVALID };
      }
      return {
        ok: true,
        revision: this._deps.getRevision(),
        data: state,
      };
    } catch {
      return { ok: false, code: ErrorCode.INTERNAL_ERROR };
    }
  };

  /** Applies an id-addressed `LayoutOp` batch atomically with scope, approval, and concurrency checks. */
  executeApply = async (
    binding: LayoutAgentBinding,
    sessionKey: string,
    params: {
      ops: unknown;
      intent: string;
      baseRevision?: number;
      idempotencyKey?: string;
      proposalId?: string;
      strictRevision?: boolean;
      rawArgsForIdempotency?: Record<string, unknown>;
    },
  ): Promise<AgentExecutionResult> => {
    const strictRevision = params.strictRevision ?? true;
    const idempotencyKey = params.idempotencyKey;
    const payloadHash =
      idempotencyKey !== undefined
        ? JSON.stringify({
            args: params.rawArgsForIdempotency ?? { ops: params.ops, intent: params.intent },
            baseRevision: params.baseRevision,
          })
        : "";

    if (idempotencyKey !== undefined) {
      const cached = this._idempotency.get(idempotencyKey);
      if (cached !== undefined) {
        if (cached.payloadHash !== payloadHash) {
          return { ok: false, code: ErrorCode.IDEMPOTENCY_CONFLICT };
        }
        return cached.response;
      }
    }

    const currentRevision = this._deps.getRevision();
    const effectiveBaseRevision =
      params.baseRevision !== undefined
        ? params.baseRevision
        : strictRevision
          ? undefined
          : currentRevision;

    if (effectiveBaseRevision === undefined || effectiveBaseRevision !== currentRevision) {
      return {
        ok: false,
        code: ErrorCode.STALE_REVISION,
        revision: currentRevision,
      };
    }

    const parsedOps = LayoutOpSchema.array().safeParse(params.ops);
    if (!parsedOps.success) {
      return { ok: false, code: ErrorCode.OP_INVALID };
    }
    const element = this._deps.getElement();
    if (element === null) {
      return { ok: false, code: ErrorCode.SESSION_UNAVAILABLE };
    }
    let scopeData: DocumentData;
    try {
      scopeData = readPageDataFlushed(element);
    } catch {
      return { ok: false, code: ErrorCode.INTERNAL_ERROR, revision: currentRevision };
    }
    for (const op of parsedOps.data) {
      for (const targetId of layoutOpTargetIds(op)) {
        if (!isInScopeData(scopeData, targetId, binding.scope)) {
          return { ok: false, code: ErrorCode.OP_NOT_ALLOWED };
        }
      }
    }

    const destructiveOps = new Set<string>(DESTRUCTIVE_OPS);
    const hasDestructiveOp = parsedOps.data.some((op) => destructiveOps.has(op.op));
    if (hasDestructiveOp) {
      const approved = await this._deps.requestProposalApproval({
        t: "proposal",
        id: params.proposalId ?? crypto.randomUUID(),
        ops: parsedOps.data,
        intent: params.intent,
        requiresApproval: true,
      });
      if (!approved) {
        return {
          ok: false,
          code: ErrorCode.APPROVAL_REJECTED,
          revision: this._deps.getRevision(),
        };
      }
    }

    const placeOps = parsedOps.data.filter(
      (op): op is PlaceGunPlaceOp => op.op === "placeGun.place",
    );
    const resolvedPlaceGunItems = new Map<LayoutOp, PlaceGunItem>();
    if (placeOps.length > 0) {
      const resolver = this._deps.resolvePlaceGunItem;
      if (resolver === undefined) {
        return {
          ok: false,
          code: ErrorCode.OP_INVALID,
          message: "placeGun resolver is not configured",
        };
      }
      try {
        const items = await Promise.all(placeOps.map((op) => resolver(op)));
        placeOps.forEach((op, index) => {
          const item = items[index];
          if (item !== undefined) resolvedPlaceGunItems.set(op, item);
        });
      } catch (error) {
        return toResError(error);
      }
    }

    if (binding.scope.kind !== "document" && placeOps.length > 0) {
      const manager = this._deps.getManager();
      if (manager === null) {
        return { ok: false, code: ErrorCode.SESSION_UNAVAILABLE };
      }
      for (const op of placeOps) {
        const item = resolvedPlaceGunItems.get(op);
        if (item === undefined) continue;
        this._deps.ensureMounted?.(op.targetFrameId);
        const plan = manager.planPlaceGunItem(op.targetFrameId, item);
        if (!plan.ok) continue;
        let affectedIds: string[];
        if (plan.kind === "text" || plan.kind === "image") {
          affectedIds = [
            ...plan.targets.map((target) => target.frame.id),
            ...(plan.groupFrame !== undefined ? [plan.groupFrame.id] : []),
          ];
        } else if (plan.kind === "element") {
          affectedIds = [plan.container.id];
        } else if (plan.kind === "style") {
          affectedIds = [plan.target.frame.id];
        } else if (plan.kind === "story") {
          affectedIds = plan.mode === "story-bind" ? [plan.frame.id] : [plan.container.id];
        } else {
          const _exhaustive: never = plan;
          affectedIds = _exhaustive;
        }
        for (const id of affectedIds) {
          if (id === "") continue;
          if (!isInScopeData(scopeData, id, binding.scope)) {
            return {
              ok: false,
              code: ErrorCode.OP_NOT_ALLOWED,
              message: `Place Gun target ${id} is outside the granted scope`,
            };
          }
        }
      }
    }

    const outcome = this._deps.applyOps(
      parsedOps.data,
      params.intent,
      sessionKey,
      effectiveBaseRevision,
      binding.agentKey,
      resolvedPlaceGunItems,
    );
    const response: AgentExecutionResult = outcome.ok
      ? {
          ok: true,
          revision: outcome.result.revision,
          data: outcome.result,
        }
      : {
          ok: false,
          code: outcome.code,
          message: outcome.message,
          revision: outcome.revision,
          ...(outcome.details !== undefined && { details: outcome.details }),
        };

    if (idempotencyKey !== undefined) {
      this._recordIdempotency(idempotencyKey, payloadHash, response);
    }
    return response;
  };

  /**
   * Canonicalize JSON values by sorting object keys recursively so idempotency
   * hashes are independent of key insertion order.
   */
  private _canonicalJson = (value: unknown): string => {
    if (Array.isArray(value)) {
      return `[${value.map((item) => this._canonicalJson(item)).join(",")}]`;
    }
    if (typeof value === "object" && value !== null) {
      const entries = Object.entries(value as Record<string, unknown>)
        .filter(([, entryValue]) => entryValue !== undefined)
        .sort(([a], [b]) => a.localeCompare(b));
      return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${this._canonicalJson(v)}`).join(",")}}`;
    }
    return JSON.stringify(value);
  };

  /**
   * Execute book-level agent ops (`book.apply`) against the live book bridge.
   *
   * Requires `document` scope. Validates all manifest ops against a dry-run copy
   * before flushing persistence, and reports partial document save failures as
   * errors rather than silent success.
   */
  executeBookApply = async (
    binding: LayoutAgentBinding,
    _sessionKey: string,
    params: unknown,
  ): Promise<AgentExecutionResult> => {
    if (binding.scope.kind !== "document") {
      return {
        ok: false,
        code: ErrorCode.OP_NOT_ALLOWED,
        message: "book.apply requires document scope",
        revision: this._deps.getRevision(),
      };
    }
    const parsedArgs = BookApplyArgsSchema.safeParse(params);
    if (!parsedArgs.success) {
      return { ok: false, code: ErrorCode.OP_INVALID, revision: this._deps.getRevision() };
    }
    const args = parsedArgs.data;
    const bridge = this._deps.bookBridge;
    if (bridge === undefined) {
      return {
        ok: false,
        code: ErrorCode.SESSION_UNAVAILABLE,
        revision: this._deps.getRevision(),
      };
    }
    const book = bridge.getBook();
    if (book === null || book.id !== args.bookUid) {
      return { ok: false, code: ErrorCode.OP_INVALID, revision: this._deps.getRevision() };
    }
    const idemKey = `book.apply:${args.idempotencyKey}`;
    const payloadHash = this._canonicalJson(args);
    const cached = this._idempotency.get(idemKey);
    if (cached !== undefined) {
      if (cached.payloadHash !== payloadHash) {
        return {
          ok: false,
          code: ErrorCode.IDEMPOTENCY_CONFLICT,
          revision: this._deps.getRevision(),
        };
      }
      return cached.response;
    }
    if (bridge.getBookVersion() !== args.baseRevision) {
      return {
        ok: false,
        code: ErrorCode.VERSION_CONFLICT,
        revision: this._deps.getRevision(),
      };
    }

    let workingBook = book;
    let manifestDirty = false;
    let pipelineRan = false;
    const changedDocumentIds = new Set<string>();
    try {
      // Pre-validate manifest ops against a dry-run copy so an invalid later op
      // cannot leave an earlier op persisted.
      let previewBook = book;
      for (const op of args.ops) {
        if (op.op !== "book.synchronize" && op.op !== "book.updateAll") {
          previewBook = applyBookManifestOp(previewBook, op);
        }
      }

      for (const op of args.ops) {
        if (op.op === "book.synchronize" || op.op === "book.updateAll") {
          if (manifestDirty) {
            await bridge.saveBook(workingBook);
            manifestDirty = false;
          }
          const { docsById, missingIds } = await bridge.loadDocsMap();
          const result =
            op.op === "book.synchronize"
              ? synchronizeBook(
                  workingBook,
                  docsById,
                  op.options ?? {},
                  op.targetDocumentIds,
                )
              : processBookDocuments({ book: workingBook, docsById });
          const { savedIds, failedIds } = await bridge.saveBookChangedDocs(
            result.changedDocumentIds,
            result.documents,
          );
          for (const id of savedIds) changedDocumentIds.add(id);
          if (failedIds.length > 0) {
            return {
              ok: false,
              code: ErrorCode.INTERNAL_ERROR,
              message: `Failed to save updated book documents: ${failedIds.join(", ")}${missingIds.length > 0 ? ` (missing: ${missingIds.join(", ")})` : ""}`,
              revision: this._deps.getRevision(),
            };
          }
          pipelineRan = true;
          continue;
        }
        const existedBefore =
          op.op === "book.removeDocument" &&
          workingBook.documents.some((entry) => entry.id === op.documentId);
        workingBook = applyBookManifestOp(workingBook, op);
        manifestDirty = true;
        if (op.op === "book.addDocument") {
          changedDocumentIds.add(op.document.id);
        } else if (existedBefore && op.op === "book.removeDocument") {
          changedDocumentIds.add(op.documentId);
        }
      }
      if (manifestDirty) await bridge.saveBook(workingBook);
      if (pipelineRan) {
        bridge.notifyChanged();
        bridge.notifyNumberingChanged();
      }
      const data: BookApplyResult = {
        ok: true,
        bookVersion: bridge.getBookVersion(),
        changedDocumentIds: [...changedDocumentIds],
      };
      const response: AgentExecutionResult = {
        ok: true,
        revision: this._deps.getRevision(),
        data,
      };
      this._recordIdempotency(idemKey, payloadHash, response);
      return response;
    } catch (error) {
      const code =
        typeof error === "object" &&
        error !== null &&
        "code" in error &&
        typeof (error as { code?: unknown }).code === "string"
          ? (error as { code: string }).code
          : ErrorCode.OP_INVALID;
      return {
        ok: false,
        code,
        ...(error instanceof Error && error.message !== "" && { message: error.message }),
        revision: this._deps.getRevision(),
      };
    }
  };

  /** Undoes the agent's own most recent snapshot when it sits at the top of history. */
  executeUndo = (
    binding: LayoutAgentBinding,
    params: {
      baseRevision?: number;
      historyId?: string;
      idempotencyKey?: string;
      strictRevision?: boolean;
      rawArgsForIdempotency?: Record<string, unknown>;
    },
  ): AgentExecutionResult => {
    const strictRevision = params.strictRevision ?? true;
    const idempotencyKey = params.idempotencyKey;
    const payloadHash =
      idempotencyKey !== undefined
        ? JSON.stringify({
            args: params.rawArgsForIdempotency ?? {
              ...(params.historyId !== undefined && { historyId: params.historyId }),
            },
            baseRevision: params.baseRevision,
          })
        : "";

    if (idempotencyKey !== undefined) {
      const cached = this._idempotency.get(idempotencyKey);
      if (cached !== undefined) {
        if (cached.payloadHash !== payloadHash) {
          return { ok: false, code: ErrorCode.IDEMPOTENCY_CONFLICT };
        }
        return cached.response;
      }
    }

    const currentRevision = this._deps.getRevision();
    const effectiveBaseRevision =
      params.baseRevision !== undefined
        ? params.baseRevision
        : strictRevision
          ? undefined
          : currentRevision;

    if (effectiveBaseRevision === undefined || effectiveBaseRevision !== currentRevision) {
      return {
        ok: false,
        code: ErrorCode.STALE_REVISION,
        revision: currentRevision,
      };
    }

    const top = this._deps.getLastSnapshot();
    const expectedActor = `agent:${binding.agentKey}`;
    const owned =
      top !== null &&
      top.actor === expectedActor &&
      (params.historyId === undefined || params.historyId === top.id);
    if (!owned) {
      return {
        ok: false,
        code: ErrorCode.UNDO_NOT_OWNED,
        revision: currentRevision,
      };
    }

    this._deps.undo();
    const revision = this._deps.getRevision();
    const response: AgentExecutionResult = {
      ok: true,
      revision,
      data: { revision, historyId: top.id },
    };

    if (idempotencyKey !== undefined) {
      this._recordIdempotency(idempotencyKey, payloadHash, response);
    }
    return response;
  };

  private _recordIdempotency = (
    key: string,
    payloadHash: string,
    response: AgentExecutionResult,
  ): void => {
    this._idempotency.set(key, { payloadHash, response });
    while (this._idempotency.size > IDEMPOTENCY_CACHE_LIMIT) {
      const oldest = this._idempotency.keys().next();
      if (oldest.done === true) break;
      this._idempotency.delete(oldest.value);
    }
  };
}

/**
 * Resolves a requested read scope against the full document data.
 */
export const readDocumentScope = (
  data: DocumentData,
  scope: string,
  id: string | null,
): unknown => {
  if (scope === "document") return data;
  if (id === null) return null;
  if (scope === "page") {
    const pages = data.pages ?? [];
    const byId = pages.find((page) => page.id === id);
    if (byId) return byId;
    if (/^\d+$/.test(id)) {
      const effective = resolvePageEffectiveNumbers(
        pages.map((page) => ({
          id: page.id ?? "",
          ...(page.pageNumber !== undefined && { pageNumber: page.pageNumber }),
        })),
      );
      const index = effective.findIndex((number) => number === Number(id));
      if (index >= 0) return pages[index] ?? null;
    }
    return null;
  }
  const node = findNodeById(data, id);
  if (node === null) return null;
  if (scope === "text") {
    if (isTextNode(node)) return node;
    if (isTextNode(node.children)) return node.children;
    return null;
  }
  return node;
};

/**
 * Validates an id against the granted scope using page JSON only (no DOM).
 */
export const isInScopeData = (
  data: DocumentData,
  id: string,
  scope: LayoutSessionScope,
): boolean => {
  if (scope.kind === "document") return true;
  for (const page of data.pages ?? []) {
    const pageId = typeof page.id === "string" ? page.id : null;
    if (page.id === id) {
      return scope.kind === "pages" && pageId !== null && scope.pageIds.includes(pageId);
    }
    const hit = findNodeContextIn(page.children ?? [], id, pageId, []);
    if (hit === null) continue;
    if (scope.kind === "pages") {
      return hit.pageId !== null && scope.pageIds.includes(hit.pageId);
    }
    return hit.framePath.some((frameId) => scope.frameIds.includes(frameId));
  }
  return false;
};

const resolveTextFrameElement = (
  root: LayoutDocumentElement,
  id: string,
): LayoutTextFrameElement | null => {
  const el = root.querySelector(`#${CSS.escape(id)}`);
  if (el instanceof LayoutTextFrameElement) return el;
  if (el instanceof LayoutFrameElement) {
    const nested = el.querySelector("x-layout-text-frame");
    return nested instanceof LayoutTextFrameElement ? nested : null;
  }
  return null;
};

/** Maps a container frame id to its nested text frame id for thread targets. */
export const resolveThreadTargetId = (root: LayoutDocumentElement, id: string): string => {
  const textFrame = resolveTextFrameElement(root, id);
  return textFrame !== null && textFrame.id !== "" ? textFrame.id : id;
};

type TextLineLayout = {
  columnIndex: number;
  lineIndex: number;
  startOffset: number;
  endOffset: number;
  x: number;
  y: number;
  width: number;
  height: number;
};

type TextLayoutFacts = {
  overflowChars: number;
  hasOverflow: boolean;
  columnCount: number;
  lineCount: number;
  lines: TextLineLayout[];
};

/** Derives D-23 text layout facts from a laid-out `TextFrameEngine`. */
export const buildTextLayoutFacts = (
  engine: TextFrameEngine | undefined,
  element: Pick<LayoutTextFrameElement, "overflow" | "hasOverflow">,
): TextLayoutFacts => {
  const columnCount = engine?.columnCount ?? 0;
  const lineCount = engine
    ? engine.columnContents.reduce((count, column) => count + column.length, 0)
    : 0;

  const lines: TextLineLayout[] = [];
  if (engine !== undefined) {
    const ranges = engine.cursorLineRanges;
    for (let c = 0; c < ranges.length; c += 1) {
      const column = ranges[c];
      if (column === undefined) continue;
      for (let li = 0; li < column.length; li += 1) {
        const range = column[li];
        if (range === undefined) continue;
        const startRect = engine.getCharRect(range.startOffset);
        const endRect = engine.getCharRect(
          Math.max(range.startOffset, range.endOffset - 1),
        );
        if (startRect !== null && endRect !== null) {
          lines.push({
            columnIndex: c,
            lineIndex: li,
            startOffset: range.startOffset,
            endOffset: range.endOffset,
            x: startRect.left,
            y: startRect.top,
            width: endRect.right - startRect.left,
            height: startRect.height,
          });
        }
      }
    }
  }

  return {
    overflowChars: element.overflow,
    hasOverflow: element.hasOverflow,
    columnCount,
    lineCount,
    lines,
  };
};

/** One character's mm bounding rect and overflow visibility flag (`layout.text.charRects`). */
export type TextCharRectItem = {
  offset: number;
  char: string;
  visible: boolean;
  rect: { x: number; y: number; width: number; height: number } | null;
};

/** Per-character rect query result returned by `doc.get` (`scope: "text.chars"`). */
export type TextCharRectsResult = {
  frameId: string;
  totalChars: number;
  visibleChars: number;
  overflowChars: number;
  hasOverflow: boolean;
  overflowStartOffset: number | null;
  start: number;
  end: number;
  chars: TextCharRectItem[];
};

/** Queries per-character mm bounding rects for `[start, end)` from a `TextFrameEngine`. */
export const buildTextCharRects = (
  engine: TextFrameEngine | undefined,
  element: Pick<LayoutTextFrameElement, "overflow" | "hasOverflow">,
  frameId: string,
  start: number,
  end: number,
): TextCharRectsResult => {
  if (engine === undefined) {
    return {
      frameId,
      totalChars: 0,
      visibleChars: 0,
      overflowChars: element.overflow,
      hasOverflow: element.hasOverflow,
      overflowStartOffset: null,
      start: 0,
      end: 0,
      chars: [],
    };
  }

  const localPlain = engine.plainText.slice(engine.contentFrom);
  const totalChars = localPlain.length;
  const clampedStart = Math.min(Math.max(0, start), totalChars);
  const clampedEnd = Math.min(Math.max(clampedStart, end), totalChars);
  const maxCursor = engine.maxVisibleCursorOffset;
  const overflowStartOffset = maxCursor >= 0 ? maxCursor : null;
  const chars: TextCharRectItem[] = [];

  for (let offset = clampedStart; offset < clampedEnd; offset += 1) {
    const rawRect = engine.getCharRect(offset);
    chars.push({
      offset,
      char: localPlain[offset] ?? "",
      visible: overflowStartOffset === null || offset < overflowStartOffset,
      rect:
        rawRect !== null
          ? { x: rawRect.left, y: rawRect.top, width: rawRect.width, height: rawRect.height }
          : null,
    });
  }

  return {
    frameId,
    totalChars,
    visibleChars: engine.visibleChars,
    overflowChars: element.overflow,
    hasOverflow: element.hasOverflow,
    overflowStartOffset,
    start: clampedStart,
    end: clampedEnd,
    chars,
  };
};

/** Frame-level effective styles attached to `doc.get` text reads. */
export type EffectiveStyleFacts = {
  effectiveParagraphStyle?: ParagraphStyle;
  effectiveTextStyle?: TextStyle;
};

/** Reads the effective (merged) frame-level styles from a laid-out text frame. */
export const buildEffectiveStyleFacts = (
  textFrame: LayoutTextFrameElement,
): EffectiveStyleFacts => {
  const engine = textFrame.engine;
  if (engine === undefined) return {};
  return {
    effectiveParagraphStyle: { ...engine.paragraphStyle },
    effectiveTextStyle: { ...engine.textStyle },
  };
};

/** Attaches engine geometry/overflow/table-grid facts to a `doc.get` slice. */
export const enrichScopeData = (
  root: LayoutDocumentElement,
  scope: string,
  id: string | null,
  data: unknown,
): unknown => {
  if (id === null || !isRecord(data)) return data;

  if (scope === "text") {
    const textFrame = resolveTextFrameElement(root, id);
    if (textFrame !== null) {
      return {
        ...data,
        overflow: textFrame.overflow,
        layout: buildTextLayoutFacts(textFrame.engine, textFrame),
        ...buildEffectiveStyleFacts(textFrame),
      };
    }
  }

  if (scope === "frame") {
    const resolved = root.querySelector(`#${CSS.escape(id)}`);
    const image =
      resolved instanceof LayoutImageElement
        ? resolved
        : resolved instanceof LayoutFrameElement
          ? resolved.querySelector("x-layout-image")
          : null;
    if (image instanceof LayoutImageElement && image.engine !== undefined) {
      return { ...data, displayRect: image.engine.displayRect };
    }
    const table =
      resolved instanceof LayoutTableElement
        ? resolved
        : resolved instanceof LayoutFrameElement
          ? resolved.querySelector("x-layout-table")
          : null;
    if (table instanceof LayoutTableElement) {
      return {
        ...data,
        gridResolution: table.gridResolution,
        rowHeights: table.rows.map((row) => row.height),
        colWidths: table.resolvedColWidths,
      };
    }
  }

  return data;
};

const hasHiddenFrameAncestor = (el: Element, container: Element): boolean => {
  let parent = el.parentElement;
  while (parent !== null && parent !== container) {
    if (parent instanceof LayoutFrameElement && !parent.visible) return true;
    parent = parent.parentElement;
  }
  return false;
};

const collectOccupiedFrameRects = (container: Element): OccupiedRect[] => {
  const occupied: OccupiedRect[] = [];
  for (const frame of container.querySelectorAll("x-layout-frame")) {
    if (!(frame instanceof LayoutFrameElement)) continue;
    if (frame.closest("x-layout-table") !== null) continue;
    if (!frame.visible || hasHiddenFrameAncestor(frame, container)) continue;
    const engine = frame.engine;
    if (engine === undefined) continue;
    occupied.push({
      rect: toSpaceRect(engine.rotatedAabbOf?.() ?? engine.absRect),
      ...(frame.id !== "" && { frameId: frame.id }),
      ...(frame.role !== "none" && { role: frame.role }),
    });
  }
  return occupied;
};

/** Computes the `doc.get` space-scan payload for a page or frame target (`layout.space.scan`). */
export const resolveSpaceScanResult = (
  root: LayoutDocumentElement,
  targetId: string,
): SpaceScanResult | null => {
  const target = root.querySelector(`#${CSS.escape(targetId)}`);
  if (target instanceof LayoutPageElement) {
    const engine = target.engine;
    if (engine === undefined) return null;
    const width = engine.width - engine.paddingLeft - engine.paddingRight;
    const height = engine.height - engine.paddingTop - engine.paddingBottom;
    if (width <= 0 || height <= 0) return null;
    const contentRect: SpaceRect = {
      x: engine.paddingLeft,
      y: engine.paddingTop,
      width,
      height,
    };
    return buildSpaceScanResult(targetId, "page", contentRect, collectOccupiedFrameRects(target));
  }
  if (target instanceof LayoutFrameElement) {
    const engine = target.engine;
    if (engine === undefined) return null;
    const leafContent = target.querySelector(
      ":scope > x-layout-text-frame, :scope > x-layout-image, :scope > x-layout-table",
    );
    if (leafContent !== null) return null;
    return buildSpaceScanResult(
      targetId,
      "frame",
      toSpaceRect(engine.contentAbsRect),
      collectOccupiedFrameRects(target),
    );
  }
  return null;
};

