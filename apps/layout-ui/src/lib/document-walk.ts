import type { DocumentData } from "layout-element/react";

/**
 * A generic document node (frame, text-frame, image, table, row, cell, …).
 *
 * The document JSON has two child shapes: an array (group frame, page children,
 * table rows/cells) or a single record (a frame's leaf content — text-frame,
 * image, or table). This walker treats both uniformly as "a node with an
 * optional `children` field".
 */
export type DocNode = Record<string, unknown>;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Walks every node reachable from `children` in document order, recursing
 * through group-frame arrays and table row/cell structures.
 *
 * The visitor is called once per container and leaf node. Returning `true`
 * stops the walk immediately and the walk then reports `true`.
 *
 * @param children - Container children to walk (page or frame children).
 * @param visit - Node visitor; return `true` to stop the walk early.
 * @returns `true` when the visitor stopped the walk, otherwise `false`.
 */
export function walkDocumentNodes(
  children: readonly unknown[],
  visit: (node: DocNode) => boolean | void,
): boolean {
  for (const child of children) {
    if (!isRecord(child)) continue;
    if (visit(child) === true) return true;
    const nested = child.children;
    if (Array.isArray(nested)) {
      if (walkDocumentNodes(nested, visit)) return true;
    } else if (isRecord(nested)) {
      // Leaf content (text-frame / image / table) is itself a node.
      if (visit(nested) === true) return true;
      if (nested.type === "table" && Array.isArray(nested.children)) {
        for (const row of nested.children) {
          if (isRecord(row) && Array.isArray(row.children)) {
            if (walkDocumentNodes(row.children, visit)) return true;
          }
        }
      }
    }
  }
  return false;
}

/** Resolved container-frame ancestry for a target node (D-15). */
export type NodeContext = {
  node: DocNode;
  pageId: string | null;
  /**
   * Every frame id from the page level down to the target, including the
   * target itself when it is a frame (ancestor-or-self scope matching).
   */
  framePath: string[];
};

/**
 * Resolves an id's containing page and full container-frame path via pure data
 * (no DOM), so scope validation works on parked pages.
 *
 * @param children - Page children (recursive container walk, table cells included).
 * @param id - Target element id.
 * @param pageId - Id of the page being walked.
 * @param framePath - Frame ids accumulated from the page level down so far.
 * @returns Node context with page id and frame path, or `null` when absent.
 */
export function findNodeContextIn(
  children: readonly unknown[],
  id: string,
  pageId: string | null,
  framePath: string[],
): NodeContext | null {
  for (const child of children) {
    if (!isRecord(child)) continue;
    const nextFramePath =
      child.type === "frame" && typeof child.id === "string"
        ? [...framePath, child.id]
        : framePath;
    if (child.id === id) {
      return { node: child, pageId, framePath: nextFramePath };
    }
    const nested = child.children;
    if (Array.isArray(nested)) {
      const hit = findNodeContextIn(nested, id, pageId, nextFramePath);
      if (hit !== null) return hit;
    } else if (
      isRecord(nested) &&
      nested.type === "table" &&
      Array.isArray(nested.children)
    ) {
      for (const row of nested.children) {
        if (isRecord(row) && Array.isArray(row.children)) {
          const hit = findNodeContextIn(row.children, id, pageId, nextFramePath);
          if (hit !== null) return hit;
        }
      }
    } else if (isRecord(nested) && nested.id === id) {
      return { node: nested, pageId, framePath: nextFramePath };
    }
  }
  return null;
}

/**
 * Finds a node anywhere in the document data (pages → children → table
 * rows/cells), matching `readDocumentScope`'s deep lookup.
 *
 * @param data - Current document data snapshot.
 * @param id - Target element id.
 * @returns The matching node, or `null` when absent.
 */
export function findNodeById(data: DocumentData, id: string): DocNode | null {
  let found: DocNode | null = null;
  const search = (children: readonly unknown[]): boolean =>
    walkDocumentNodes(children, (node) => {
      if (node.id === id) {
        found = node;
        return true;
      }
      return false;
    });
  for (const page of data.pages ?? []) {
    if (search(page.children ?? [])) return found;
  }
  search(data.children ?? []);
  return found;
}
