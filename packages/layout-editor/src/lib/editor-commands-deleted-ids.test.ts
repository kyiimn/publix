import type { ApplyResult, LayoutOp } from "@publix/dto";
import { LayoutDocumentElement } from "layout-element";
import { expect, it, vi } from "vitest";
import { applyLayoutOps, type ApplyOpsDeps } from "./editor-commands";

it("reports every deleted ID in batch order for successful long-document deletes", () => {
  const element = new LayoutDocumentElement();
  const rectSpy = vi
    .spyOn(HTMLElement.prototype, "getBoundingClientRect")
    .mockReturnValue(new DOMRect(0, 0, 378, 378));

  try {
    const frameId = "body-text";
    const tocStyleId = "contents";
    const formatId = "custom-reference";
    const pageDefaults = {
      width: 210,
      height: 297,
      columns: 1,
      gap: 0,
      paragraphStyle: {},
      textStyle: {},
    };
    element.data = {
      ...pageDefaults,
      styles: [{ name: "Heading", textStyle: { fontSize: 6 } }],
      pages: [
        {
          ...pageDefaults,
          id: "page-1",
          pageNumber: 1,
          children: [
            {
              type: "frame",
              id: "body-frame",
              position: "absolute",
              left: 10,
              top: 10,
              width: 190,
              height: 200,
              children: { type: "text-frame", id: frameId, styleName: "Heading", content: ["Section text"] },
            },
          ],
        },
      ],
    };
    document.body.appendChild(element);

    const deps: ApplyOpsDeps = {
      element,
      manager: element.editManager,
      pushSnapshot: (): null => null,
      isRestoring: (): boolean => false,
      focusedTextFrameId: null,
      revision: 0,
      getRevision: (): number => 0,
      ensureMounted: (): void => {},
    };
    const apply = (ops: LayoutOp[], intent: string): ApplyResult => {
      const outcome = applyLayoutOps(deps, ops, intent, "ag_test");
      if (!outcome.ok) throw new Error(`${intent}: ${outcome.code}: ${outcome.message}`);
      return outcome.result;
    };

    expect(deps.manager.upsertCrossReferenceFormat({
      id: formatId,
      name: "Section reference",
      buildingBlocks: [{ type: "paraText" }],
    })).toBe(true);

    // xref.insert checks for its target anchor before the batch mutates the document.
    const [anchorId] = apply(
      [{ op: "anchor.insert", frameId, offset: 0, name: "section" }],
      "Create target anchor",
    ).createdIds;
    if (anchorId === undefined) throw new Error("Anchor setup did not return an ID");

    apply([
      { op: "xref.insert", frameId, offset: 2, destinationType: "textAnchor", targetAnchorId: anchorId, formatId },
      { op: "footnote.insert", frameId, offset: 4, content: "Footnote text" },
      { op: "endnote.insert", frameId, offset: 6, content: "Endnote text" },
      { op: "index.addMarker", frameId, offset: 8, topicId: "section-topic", levels: ["Section"] },
      { op: "toc.setStyle", id: tocStyleId, name: "Contents", title: "Contents", entries: [{ sourceStyleName: "Heading", level: 1 }] },
    ], "Create long-document entries");

    const { crossReferences, footnotes, endnotes, indexMarkers } = element.data;
    const xrefId = crossReferences?.[0]?.id;
    const footnoteId = footnotes?.[0]?.id;
    const endnoteId = endnotes?.[0]?.id;
    const markerId = indexMarkers?.[0]?.id;
    if (xrefId === undefined || footnoteId === undefined || endnoteId === undefined || markerId === undefined) {
      throw new Error("Long-document setup did not create a cross-reference, both notes, and an index marker");
    }

    const { deletedIds } = apply([
      { op: "xref.remove", xrefId },
      { op: "anchor.remove", anchorId },
      { op: "footnote.remove", footnoteId },
      { op: "endnote.remove", endnoteId },
      { op: "index.removeMarker", markerId },
      { op: "toc.deleteStyle", tocStyleId },
      { op: "xref.deleteFormat", formatId },
    ], "Delete long-document entries");

    expect(deletedIds).toEqual([xrefId, anchorId, footnoteId, endnoteId, markerId, tocStyleId, formatId]);
  } finally {
    element.remove();
    rectSpy.mockRestore();
  }
});
