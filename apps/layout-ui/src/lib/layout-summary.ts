import type { DocumentSummary, FrameSummary, PageSummary } from "@publix/dto";
import type { DocumentData, FrameData, PageData } from "layout-element/react";
import { extractTextPreview } from "@/components/editor/pane/frame-tree-model";
import { walkDocumentNodes } from "@/lib/document-walk";

const isFrameData = (value: unknown): value is FrameData =>
  typeof value === "object" &&
  value !== null &&
  !Array.isArray(value) &&
  (value as Record<string, unknown>).type === "frame";

const frameKind = (frame: FrameData): string => {
  const children = frame.children;
  if (Array.isArray(children)) return "group";
  if (
    typeof children !== "object" ||
    children === null ||
    Array.isArray(children)
  ) {
    return "frame";
  }
  return typeof (children as Record<string, unknown>).type === "string"
    ? (children as Record<string, unknown>).type as string
    : "frame";
};

const summarizeFrame = (frame: FrameData): FrameSummary => {
  const preview = extractTextPreview(frame);
  return {
    id: frame.id ?? "",
    type: frameKind(frame),
    role: frame.role ?? "none",
    ...(frame.position !== undefined && { position: frame.position }),
    x: frame.left,
    y: frame.top,
    w: frame.width,
    h: frame.height,
    visible: frame.visible !== false,
    lock: frame.lock === true,
    ...(preview !== null && { preview }),
  };
};

const collectFrames = (children: readonly unknown[], out: FrameSummary[]): void => {
  walkDocumentNodes(children, (node) => {
    if (isFrameData(node)) out.push(summarizeFrame(node));
  });
};

const containsId = (children: readonly unknown[], id: string): boolean => {
  let found = false;
  walkDocumentNodes(children, (node) => {
    if (node.id === id) {
      found = true;
      return true;
    }
    return false;
  });
  return found;
};

/**
 * Finds the page id that contains the given frame/content id (parked-page aware).
 *
 * @param data - Current `LayoutDocumentElement.data`.
 * @param id - Frame, text-frame, image, table, or cell id.
 * @returns The owning page id, or null when not found.
 *
 * @example
 * ```typescript
 * const pageId = findPageIdOf(element.data, "frame-1");
 * ```
 */
export const findPageIdOf = (data: DocumentData, id: string): string | null => {
  for (const page of data.pages ?? []) {
    if (page.id === id) return page.id ?? null;
    if (containsId(page.children ?? [], id)) return page.id ?? null;
  }
  return null;
};

const summarizePage = (page: PageData, index: number): PageSummary => {
  const frames: FrameSummary[] = [];
  collectFrames(page.children ?? [], frames);
  return {
    id: page.id ?? `page-${index + 1}`,
    pageNumber: page.pageNumber ?? index + 1,
    w: page.width,
    h: page.height,
    frames,
  };
};

/**
 * Builds the compact document summary cached by the layout session server (D-3).
 *
 * Frames are collected recursively — group frames and table-cell frames are
 * flattened so the agent can address every element by id. Text previews reuse
 * the editor's own `extractTextPreview` so inline-styled runs are preserved.
 *
 * @param data - Current `LayoutDocumentElement.data`.
 * @returns Page and frame index used by `document.summary` and the client panel.
 *
 * @example
 * ```typescript
 * const summary = buildDocumentSummary(element.data);
 * ```
 */
export const buildDocumentSummary = (data: DocumentData): DocumentSummary => ({
  pages: (data.pages ?? []).map(summarizePage),
});
