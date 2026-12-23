import { describe, expect, it, vi } from "vitest";
import { applyLayoutOps, type ApplyOpsDeps } from "./editor-commands";
import {
  EditManager,
  LayoutDocumentElement,
  LayoutFrameElement,
  LayoutPageElement,
  LayoutTableElement,
  LayoutTextFrameElement,
  NORMAL_TAB_CHAR,
  type DocumentData,
  type FrameData,
  type LockupData,
  type MasterPageData,
  type PageData,
  type PlaceGunItem,
  type TableData,
  type TextInlineData,
} from "layout-element";
import { ErrorCode } from "@publix/core";
import { TocSetStyleOpSchema, type LayoutOp } from "@publix/dto";

/**
 * Builds an un-upgraded-but-real DOM tree (document > page > frame > text frame)
 * and an EditManager bound to the page element.
 *
 * @returns applyLayoutOps deps plus the nested text frame for focus tests
 */
const buildDeps = (): { deps: ApplyOpsDeps; textFrame: LayoutTextFrameElement } => {
  const root = new LayoutDocumentElement();
  const page = new LayoutPageElement();
  page.id = "page-1";
  const frame = new LayoutFrameElement();
  frame.id = "f1";
  const textFrame = new LayoutTextFrameElement();
  textFrame.id = "tf1";
  frame.appendChild(textFrame);
  page.appendChild(frame);
  root.appendChild(page);

const deps: ApplyOpsDeps = {
    element: root,
    manager: new EditManager(page),
    pushSnapshot: vi.fn((): string | null => "h-1"),
    isRestoring: (): boolean => false,
    focusedTextFrameId: null,
    revision: 5,
    getRevision: (): number => 5,
    ensureMounted: vi.fn(),
  };
  return { deps, textFrame };
};

/**
 * Builds a document through the data-setter route (`root.data = DocumentData`),
 * which creates engine-backed page/frame state without a rendered browser
 * context — unlike {@link buildDeps}, `frame.parentModel` is available so
 * `convertPosition` can actually execute, and injected `lockups` are visible
 * through the real `getLockupOfFrame` engine path.
 *
 * @param lockups - Optional lockup registry injected into the document data.
 * @returns applyLayoutOps deps plus the resolved `f1` frame element.
 */
const buildDataDeps = (
  lockups?: LockupData[],
): { deps: ApplyOpsDeps; frame: LayoutFrameElement } => {
  const root = new LayoutDocumentElement();
  const data: DocumentData = {
    width: 350,
    height: 540,
    columns: [170, 170],
    gap: 5,
    paragraphStyle: {},
    textStyle: {},
    ...(lockups !== undefined && { lockups }),
    pages: [
      {
        id: "page-1",
        pageNumber: 1,
        width: 350,
        height: 540,
        columns: 2,
        gap: 5,
        paragraphStyle: {},
        textStyle: {},
        children: [
          {
            type: "frame",
            id: "f1",
            left: 0,
            top: 0,
            width: 1,
            height: 3,
            children: { type: "text-frame", content: "" },
          },
          {
            type: "frame",
            id: "f2",
            left: 1,
            top: 0,
            width: 1,
            height: 3,
            children: { type: "text-frame", content: "" },
          },
        ],
      },
    ],
  };
  root.data = data;
  const page = root.querySelector<LayoutPageElement>("x-layout-page");
  if (page === null) throw new Error("page missing");
  const frame = root.querySelector<LayoutFrameElement>("#f1");
  if (frame === null) throw new Error("frame f1 missing");

  const deps: ApplyOpsDeps = {
    element: root,
    manager: new EditManager(page),
    pushSnapshot: vi.fn((): string | null => "h-1"),
    isRestoring: (): boolean => false,
    focusedTextFrameId: null,
    revision: 5,
    getRevision: (): number => 5,
    ensureMounted: vi.fn(),
  };
  return { deps, frame };
};

/** A minimal frame content model for table-cell frames. */
const cellFrame = (): FrameData => ({
  type: "frame",
  left: 0,
  top: 0,
  width: 1,
  height: 1,
  position: "static",
  zIndex: 1,
  children: { type: "text-frame", content: "" },
});

/** A 2x2 table with a rowspan=2 cell in (0,0): r0 [A(rowspan 2), B] / r1 [C]. */
const rowspanTableData = (): TableData => ({
  type: "table",
  id: "table-1",
  colWidths: [20, 20],
  children: [
    {
      type: "tr",
      id: "r0",
      height: 10,
      children: [
        { type: "td", id: "c00", rowspan: 2, children: [cellFrame()] },
        { type: "td", id: "c01", children: [cellFrame()] },
      ],
    },
    {
      type: "tr",
      id: "r1",
      height: 10,
      children: [{ type: "td", id: "c11", children: [cellFrame()] }],
    },
  ],
});

/** A 3-column table with a composite rowspan=2+colspan=2 cell: r0 [A(rowspan2,colspan2), B] / r1 [C]. */
const compositeTableData = (): TableData => ({
  type: "table",
  id: "table-1",
  colWidths: [20, 20, 20],
  children: [
    {
      type: "tr",
      id: "r0",
      height: 10,
      children: [
        { type: "td", id: "A", rowspan: 2, colspan: 2, children: [cellFrame()] },
        { type: "td", id: "B", children: [cellFrame()] },
      ],
    },
    {
      type: "tr",
      id: "r1",
      height: 10,
      children: [{ type: "td", id: "C", children: [cellFrame()] }],
    },
  ],
});

/** A 2x2 table whose every row is auto-grow (`heightMode: 'at-least'`). */
const atLeastTableData = (): TableData => ({
  type: "table",
  id: "table-1",
  colWidths: [20, 20],
  children: [
    {
      type: "tr",
      id: "r0",
      height: 10,
      heightMode: "at-least",
      children: [
        { type: "td", id: "c00", children: [cellFrame()] },
        { type: "td", id: "c01", children: [cellFrame()] },
      ],
    },
    {
      type: "tr",
      id: "r1",
      height: 10,
      heightMode: "at-least",
      children: [
        { type: "td", id: "c10", children: [cellFrame()] },
        { type: "td", id: "c11", children: [cellFrame()] },
      ],
    },
  ],
});

/** A single-column table with heterogeneous row modes: r0 fixed-height, r1 auto-grow with a max cap. */
const mixedHeightTableData = (): TableData => ({
  type: "table",
  id: "table-1",
  colWidths: [20],
  children: [
    {
      type: "tr",
      id: "r0",
      height: 8,
      children: [{ type: "td", id: "c0", children: [cellFrame()] }],
    },
    {
      type: "tr",
      id: "r1",
      height: 14,
      heightMode: "at-least",
      maxHeight: 20,
      children: [{ type: "td", id: "c1", children: [cellFrame()] }],
    },
  ],
});

/**
 * Builds a detached document containing a single table, with an EditManager
 * bound to an empty page. Structural edits resolve the table by id and rewrite
 * plain row data, so the table does not need an engine.
 *
 * @param tableData - Table data to inject into the table element.
 * @returns applyLayoutOps deps plus the table element.
 */
const buildTableDeps = (tableData: TableData): { deps: ApplyOpsDeps; table: LayoutTableElement } => {
  const root = new LayoutDocumentElement();
  const page = new LayoutPageElement();
  page.id = "page-1";
  root.appendChild(page);
  const table = new LayoutTableElement();
  table.id = tableData.id ?? "table-1";
  table.data = { ...tableData, id: table.id };
  root.appendChild(table);

  const deps: ApplyOpsDeps = {
    element: root,
    manager: new EditManager(page),
    pushSnapshot: vi.fn((): string | null => "h-1"),
    isRestoring: (): boolean => false,
    focusedTextFrameId: null,
    revision: 5,
    getRevision: (): number => 5,
    ensureMounted: vi.fn(),
  };
  return { deps, table };
};

describe("applyLayoutOps preflight", () => {
  it("rejects text ops on unknown ids", () => {
    const { deps } = buildDeps();
    const ops: LayoutOp[] = [{ op: "text.replace", id: "nope", content: "hello" }];
    const outcome = applyLayoutOps(deps, ops, "test", "ag_test");
    expect(outcome).toMatchObject({ ok: false, code: ErrorCode.OP_INVALID });
  });

  it("rejects text ops on the container frame id that is being edited", () => {
    const { deps, textFrame } = buildDeps();
    deps.focusedTextFrameId = textFrame.id;
    const ops: LayoutOp[] = [{ op: "text.replace", id: "f1", content: "hello" }];
    const outcome = applyLayoutOps(deps, ops, "test", "ag_test");
    expect(outcome).toMatchObject({ ok: false, code: ErrorCode.TEXT_FOCUSED });
  });

  it("rejects frame ops on unknown ids and invalid roles", () => {
    const { deps } = buildDeps();
    const move = applyLayoutOps(
      deps,
      [{ op: "frame.move", id: "nope", left: 1, top: 2 }],
      "test",
      "ag_test",
    );
    expect(move).toMatchObject({ ok: false, code: ErrorCode.OP_INVALID });

    const setProps = applyLayoutOps(
      deps,
      [{ op: "frame.setProps", id: "f1", role: "not-a-role" }],
      "test",
      "ag_test",
    );
    expect(setProps).toMatchObject({ ok: false, code: ErrorCode.OP_INVALID });
  });

  it("rejects frame.create with an unknown parent container", () => {
    const { deps } = buildDeps();
    const ops: LayoutOp[] = [
      {
        op: "frame.create",
        parentId: "nope",
        type: "frame",
        rect: { left: 0, top: 0, width: 1, height: 3 },
      },
    ];
    const outcome = applyLayoutOps(deps, ops, "test", "ag_test");
    expect(outcome).toMatchObject({ ok: false, code: ErrorCode.OP_INVALID });
  });

  it("rejects thread.link with an unknown target id", () => {
    const { deps } = buildDeps();
    const ops: LayoutOp[] = [{ op: "thread.link", sourceId: "f1", targetId: "zzz" }];
    const outcome = applyLayoutOps(deps, ops, "test", "ag_test");
    expect(outcome).toMatchObject({ ok: false, code: ErrorCode.OP_INVALID });
  });

  it("rejects thread.link into a target that is not empty without force", () => {
    const { deps } = buildDeps();
    const ops: LayoutOp[] = [{ op: "thread.link", sourceId: "f1", targetId: "tf1" }];
    const outcome = applyLayoutOps(deps, ops, "test", "ag_test");
    expect(outcome).toMatchObject({ ok: false, code: ErrorCode.OP_NOT_ALLOWED });
  });

  it("fails the batch when the engine rejects a thread.link", () => {
    const { deps } = buildDeps();
    const ops: LayoutOp[] = [{ op: "thread.link", sourceId: "f1", targetId: "tf1", force: true }];
    const outcome = applyLayoutOps(deps, ops, "test", "ag_test");
    expect(outcome).toMatchObject({ ok: false, code: ErrorCode.OP_INVALID });
  });

  it("passes the ensureMounted hook for every op target", () => {
    const { deps } = buildDeps();
    const ops: LayoutOp[] = [
      { op: "frame.reorder", frameIds: ["f1"], parentId: "page-1", anchor: { frameId: "f1", position: "after" } },
    ];
    applyLayoutOps(deps, ops, "test", "ag_test");
    expect(deps.ensureMounted).toHaveBeenCalledWith("f1");
  });
});

describe("applyLayoutOps atomicity and history", () => {
  it("moves a frame and records one snapshot with the old position as inverse", () => {
    const { deps } = buildDeps();
    const frame = deps.element.querySelector("#f1");
    expect(frame).toBeInstanceOf(LayoutFrameElement);
    const layoutFrame = frame as LayoutFrameElement;
    const beforeLeft = layoutFrame.left;
    const beforeTop = layoutFrame.top;

    const ops: LayoutOp[] = [{ op: "frame.move", id: "f1", left: 12, top: 40 }];
    const outcome = applyLayoutOps(deps, ops, "test", "ag_test");

    expect(outcome.ok).toBe(true);
    expect(layoutFrame.left).toBe(12);
    expect(layoutFrame.top).toBe(40);
    expect(deps.pushSnapshot).toHaveBeenCalledTimes(1);
    if (outcome.ok) {
      expect(outcome.result.historyId).toBe("h-1");
      expect(outcome.result.inverseOps).toContainEqual({
        op: "frame.move",
        id: "f1",
        left: beforeLeft,
        top: beforeTop,
      });
    }
  });

  it("applies nothing when a later op is invalid (atomic preflight)", () => {
    const { deps } = buildDeps();
    const frame = deps.element.querySelector("#f1") as LayoutFrameElement;
    const beforeLeft = frame.left;
    const beforeTop = frame.top;

    const ops: LayoutOp[] = [
      { op: "frame.move", id: "f1", left: 99, top: 99 },
      { op: "text.replace", id: "tf1", content: { invalid: true } },
    ];
    const outcome = applyLayoutOps(deps, ops, "test", "ag_test");

    expect(outcome).toMatchObject({ ok: false, code: ErrorCode.OP_INVALID });
    expect(frame.left).toBe(beforeLeft);
    expect(frame.top).toBe(beforeTop);
    expect(deps.pushSnapshot).not.toHaveBeenCalled();
  });

  it("fails the batch when an engine call rejects (thread.unlink on a non-linked frame)", () => {
    const { deps } = buildDeps();
    const ops: LayoutOp[] = [{ op: "thread.unlink", frameIds: ["f1"] }];
    const outcome = applyLayoutOps(deps, ops, "test", "ag_test");
    expect(outcome).toMatchObject({ ok: false, code: ErrorCode.OP_INVALID });
  });

  it("returns historyId null when the batch changed nothing (deduped snapshot)", () => {
    const { deps } = buildDeps();
    deps.pushSnapshot = vi.fn((): string | null => null);
    const frame = deps.element.querySelector("#f1") as LayoutFrameElement;

    const ops: LayoutOp[] = [{ op: "frame.move", id: "f1", left: frame.left, top: frame.top }];
    const outcome = applyLayoutOps(deps, ops, "test", "ag_test");

    expect(outcome.ok).toBe(true);
    if (outcome.ok) expect(outcome.result.historyId).toBeNull();
  });

  it("rejects the batch while a restore is in progress", () => {
    const { deps } = buildDeps();
    deps.isRestoring = (): boolean => true;
    const ops: LayoutOp[] = [{ op: "frame.move", id: "f1", left: 5, top: 5 }];

    const outcome = applyLayoutOps(deps, ops, "test", "ag_test");

    expect(outcome).toMatchObject({ ok: false, code: ErrorCode.OP_NOT_ALLOWED });
    expect(deps.pushSnapshot).not.toHaveBeenCalled();
  });

  it("blocks protected role assignment on frame.setProps and frame.create", () => {
    const { deps } = buildDeps();

    const setProps = applyLayoutOps(
      deps,
      [{ op: "frame.setProps", id: "f1", role: "header" }],
      "test",
      "ag_test",
    );
    expect(setProps).toMatchObject({ ok: false, code: ErrorCode.OP_NOT_ALLOWED });

    const create = applyLayoutOps(
      deps,
      [
        {
          op: "frame.create",
          parentId: "page-1",
          type: "frame",
          role: "ad",
          rect: { left: 0, top: 0, width: 1, height: 1 },
        },
      ],
      "test",
      "ag_test",
    );
    expect(create).toMatchObject({ ok: false, code: ErrorCode.OP_NOT_ALLOWED });
  });

  it("frame.setProps applies borderColor/borderStyle and inverts prior values", () => {
    const { deps } = buildDeps();
    const frame = deps.element.querySelector("#f1") as LayoutFrameElement;
    frame.borderColor = "#ff0000";
    frame.borderStyle = "dashed";

    const outcome = applyLayoutOps(
      deps,
      [
        {
          op: "frame.setProps",
          id: "f1",
          borderColor: "#00ff00",
          borderStyle: "dotted",
        },
      ],
      "test",
      "ag_test",
    );

    expect(outcome.ok).toBe(true);
    expect(frame.borderColor).toBe("#00ff00");
    expect(frame.borderStyle).toBe("dotted");
    if (outcome.ok) {
      expect(outcome.result.inverseOps).toContainEqual(
        expect.objectContaining({
          op: "frame.setProps",
          id: "f1",
          borderColor: "#ff0000",
          borderStyle: "dashed",
        }),
      );
    }
  });

  it("frame.setProps applies borderRadius and inverts the prior value", () => {
    const { deps } = buildDeps();
    const frame = deps.element.querySelector("#f1") as LayoutFrameElement;
    frame.borderRadius = 5;

    const outcome = applyLayoutOps(
      deps,
      [{ op: "frame.setProps", id: "f1", borderRadius: 3 }],
      "test",
      "ag_test",
    );

    expect(outcome.ok).toBe(true);
    expect(frame.borderRadius).toBe(3);
    if (outcome.ok) {
      expect(outcome.result.inverseOps).toContainEqual(
        expect.objectContaining({ op: "frame.setProps", id: "f1", borderRadius: 5 }),
      );
    }
  });

  it("frame.setProps clears borderRadius to square and inverts a partial corner object", () => {
    const { deps } = buildDeps();
    const frame = deps.element.querySelector("#f1") as LayoutFrameElement;
    frame.borderRadius = { tl: 5 };

    const outcome = applyLayoutOps(
      deps,
      [{ op: "frame.setProps", id: "f1", borderRadius: 0 }],
      "test",
      "ag_test",
    );

    expect(outcome.ok).toBe(true);
    expect(frame.borderRadius).toBeUndefined();
    if (outcome.ok) {
      expect(outcome.result.inverseOps).toContainEqual(
        expect.objectContaining({ op: "frame.setProps", id: "f1", borderRadius: { tl: 5 } }),
      );
    }
  });

  it("frame.setProps applies shape and inverts the prior value", () => {
    const { deps } = buildDeps();
    const frame = deps.element.querySelector("#f1") as LayoutFrameElement;
    frame.shape = 'ellipse';

    const outcome = applyLayoutOps(
      deps,
      [{ op: "frame.setProps", id: "f1", shape: "rect" }],
      "test",
      "ag_test",
    );

    expect(outcome.ok).toBe(true);
    expect(frame.shape).toBeUndefined();
    if (outcome.ok) {
      expect(outcome.result.inverseOps).toContainEqual(
        expect.objectContaining({ op: "frame.setProps", id: "f1", shape: "ellipse" }),
      );
    }
  });
});

describe("applyLayoutOps table structural edits", () => {
  it("row.insert keeps a rowspan=2 cell spanning and fills only uncovered columns", () => {
    const { deps, table } = buildTableDeps(rowspanTableData());
    const outcome = applyLayoutOps(
      deps,
      [{ op: "table.edit", id: "table-1", edit: { kind: "row.insert", index: 1 } }],
      "test",
      "ag_test",
    );

    expect(outcome.ok).toBe(true);
    const rows = table.rows;
    expect(rows.length).toBe(3);
    // the rowspan cell above the insert line grew to span across it
    expect(rows[0]?.children[0]?.rowspan).toBe(3);
    // the inserted row places an empty cell only in the uncovered column
    expect(rows[1]?.children.length).toBe(1);
  });

  it("row.insert inherits the template row's at-least height mode (explicit height applied as min)", () => {
    const { deps, table } = buildTableDeps(atLeastTableData());
    const outcome = applyLayoutOps(
      deps,
      [{ op: "table.edit", id: "table-1", edit: { kind: "row.insert", index: 1, height: 12 } }],
      "test",
      "ag_test",
    );

    expect(outcome.ok).toBe(true);
    const rows = table.rows;
    expect(rows.length).toBe(3);
    expect(rows[0]?.heightMode).toBe("at-least");
    const inserted = rows[1];
    expect(inserted?.height).toBe(12);
    expect(inserted?.heightMode).toBe("at-least");
    expect(rows[2]?.heightMode).toBe("at-least");
  });

  it("row.insert inherits height, mode and cap from the row above the insertion point", () => {
    const { deps, table } = buildTableDeps(mixedHeightTableData());
    const outcome = applyLayoutOps(
      deps,
      [{ op: "table.edit", id: "table-1", edit: { kind: "row.insert", index: 2 } }],
      "test",
      "ag_test",
    );

    expect(outcome.ok).toBe(true);
    const rows = table.rows;
    expect(rows.length).toBe(3);
    const inserted = rows[2];
    expect(inserted?.height).toBe(14);
    expect(inserted?.heightMode).toBe("at-least");
    expect(inserted?.maxHeight).toBe(20);
    // the first row's fixed-height attributes are not the template
    expect("heightMode" in rows[0]!).toBe(false);
    expect("maxHeight" in rows[0]!).toBe(false);
  });

  it("row.insert at the top falls back to the pushed-down row as the template", () => {
    const { deps, table } = buildTableDeps(mixedHeightTableData());
    const outcome = applyLayoutOps(
      deps,
      [{ op: "table.edit", id: "table-1", edit: { kind: "row.insert", index: 0 } }],
      "test",
      "ag_test",
    );

    expect(outcome.ok).toBe(true);
    const rows = table.rows;
    expect(rows.length).toBe(3);
    const inserted = rows[0];
    expect(inserted?.height).toBe(8);
    expect("heightMode" in inserted!).toBe(false);
    expect("maxHeight" in inserted!).toBe(false);
    // original rows keep their modes
    expect("heightMode" in rows[1]!).toBe(false);
    expect(rows[2]?.heightMode).toBe("at-least");
  });

  it("row.insert keeps fixed-height rows without a heightMode key", () => {
    const { deps, table } = buildTableDeps(rowspanTableData());
    const outcome = applyLayoutOps(
      deps,
      [{ op: "table.edit", id: "table-1", edit: { kind: "row.insert", index: 1 } }],
      "test",
      "ag_test",
    );

    expect(outcome.ok).toBe(true);
    const rows = table.rows;
    expect(rows.length).toBe(3);
    for (const row of rows) {
      expect("heightMode" in row).toBe(false);
    }
  });

  it("column.insert places empty cells without corrupting the rowspan cell", () => {
    const { deps, table } = buildTableDeps(rowspanTableData());
    const outcome = applyLayoutOps(
      deps,
      [{ op: "table.edit", id: "table-1", edit: { kind: "column.insert", index: 1 } }],
      "test",
      "ag_test",
    );

    expect(outcome.ok).toBe(true);
    const rows = table.rows;
    expect(rows[0]?.children.length).toBe(3);
    expect(rows[1]?.children.length).toBe(2);
    // the rowspan cell is untouched by a column insert
    expect(rows[0]?.children[0]?.rowspan).toBe(2);
  });

  it("column.delete shrinks/removes cells in the deleted column like the engine", () => {
    const { deps, table } = buildTableDeps(rowspanTableData());
    const outcome = applyLayoutOps(
      deps,
      [{ op: "table.edit", id: "table-1", edit: { kind: "column.delete", index: 1 } }],
      "test",
      "ag_test",
    );

    expect(outcome.ok).toBe(true);
    expect(table.colWidths).toEqual([20]);
    const rows = table.rows;
    // c01 (column 1 of row 0) and c11 (column 1 of row 1) are removed
    expect(rows[0]?.children.length).toBe(1);
    expect(rows[1]?.children.length).toBe(0);
  });

  it("rejects row.delete on the last remaining row", () => {
    const { deps } = buildTableDeps({
      type: "table",
      id: "table-1",
      colWidths: [20],
      children: [
        {
          type: "tr",
          id: "r0",
          height: 10,
          children: [{ type: "td", id: "c00", children: [cellFrame()] }],
        },
      ],
    });
    const outcome = applyLayoutOps(
      deps,
      [{ op: "table.edit", id: "table-1", edit: { kind: "row.delete", index: 0 } }],
      "test",
      "ag_test",
    );

    expect(outcome).toMatchObject({ ok: false, code: ErrorCode.OP_INVALID });
  });

  it("column.insert grows a composite rowspan+colspan cell and leaves covered rows intact", () => {
    const { deps, table } = buildTableDeps(compositeTableData());
    const outcome = applyLayoutOps(
      deps,
      [{ op: "table.edit", id: "table-1", edit: { kind: "column.insert", index: 1 } }],
      "test",
      "ag_test",
    );

    expect(outcome.ok).toBe(true);
    const rows = table.rows;
    // A absorbed the inserted column (strictly inside its colspan), B unchanged
    expect(rows[0]?.children.length).toBe(2);
    expect(rows[0]?.children[0]?.colspan).toBe(3);
    expect(rows[0]?.children[0]?.rowspan).toBe(2);
    // the rowspan-covered row below must NOT receive a spurious empty cell
    expect(rows[1]?.children.length).toBe(1);
    expect(rows[1]?.children[0]?.id).toBe("C");
    // the logical column count grew to 4 (mirrored in colWidths)
    expect(table.colWidths).toEqual([20, 20, 20, 20]);
  });

  it("column.insert only grows a colspan cell when strictly inside its span", () => {
    const oneCellData = (): TableData => ({
      type: "table",
      id: "table-1",
      colWidths: [20, 20],
      children: [
        {
          type: "tr",
          id: "r0",
          height: 10,
          children: [{ type: "td", id: "A", colspan: 2, children: [cellFrame()] }],
        },
      ],
    });

    // index === cellStart: cell is NOT grown; a new empty cell precedes it
    const before = buildTableDeps(oneCellData());
    const beforeOutcome = applyLayoutOps(
      before.deps,
      [
        {
          op: "table.edit",
          id: "table-1",
          edit: { kind: "column.insert", index: 0 },
        },
      ],
      "test",
      "ag_test",
    );
    expect(beforeOutcome.ok).toBe(true);
    expect(before.table.rows[0]?.children.length).toBe(2);
    // the colspan=2 cell is NOT grown (stays 2) and now sits after a fresh cell
    expect(before.table.rows[0]?.children[1]?.id).toBe("A");
    expect(before.table.rows[0]?.children[1]?.colspan).toBe(2);
    expect(before.table.rows[0]?.children[0]?.id).not.toBe("A");

    // index === cellEnd: cell is NOT grown; a new empty cell is appended after it
    const after = buildTableDeps(oneCellData());
    const afterOutcome = applyLayoutOps(
      after.deps,
      [
        {
          op: "table.edit",
          id: "table-1",
          edit: { kind: "column.insert", index: 2 },
        },
      ],
      "test",
      "ag_test",
    );
    expect(afterOutcome.ok).toBe(true);
    expect(after.table.rows[0]?.children.length).toBe(2);
    expect(after.table.rows[0]?.children[0]?.id).toBe("A");
    expect(after.table.rows[0]?.children[0]?.colspan).toBe(2);
    expect(after.table.rows[0]?.children[1]?.id).not.toBe("A");
  });

  it("column.delete shrinks a composite cell and keeps covered rows intact", () => {
    const { deps, table } = buildTableDeps(compositeTableData());
    const outcome = applyLayoutOps(
      deps,
      [{ op: "table.edit", id: "table-1", edit: { kind: "column.delete", index: 1 } }],
      "test",
      "ag_test",
    );

    expect(outcome.ok).toBe(true);
    const rows = table.rows;
    // A shrinks 2 -> 1 but keeps its rowspan; B is untouched
    expect(rows[0]?.children.length).toBe(2);
    expect(rows[0]?.children[0]?.colspan).toBe(1);
    expect(rows[0]?.children[0]?.rowspan).toBe(2);
    // the covered row keeps only C (logical count is now 2)
    expect(rows[1]?.children.length).toBe(1);
    expect(rows[1]?.children[0]?.id).toBe("C");
    expect(table.colWidths).toEqual([20, 20]);
  });

  it("row.insert count=2 emits two row.delete inverse entries at the same index", () => {
    const { deps } = buildTableDeps(rowspanTableData());
    const outcome = applyLayoutOps(
      deps,
      [
        {
          op: "table.edit",
          id: "table-1",
          edit: { kind: "row.insert", index: 1, count: 2 },
        },
      ],
      "test",
      "ag_test",
    );

    expect(outcome.ok).toBe(true);
    if (outcome.ok) {
      const deletes = outcome.result.inverseOps.filter(
        (o): o is Extract<LayoutOp, { op: "table.edit" }> =>
          o.op === "table.edit" && o.edit.kind === "row.delete",
      );
      expect(deletes).toHaveLength(2);
      expect(deletes).toEqual([
        { op: "table.edit", id: "table-1", edit: { kind: "row.delete", index: 1 } },
        { op: "table.edit", id: "table-1", edit: { kind: "row.delete", index: 1 } },
      ]);
    }
  });

  it("rejects cell.merge with a cellId from a different table", () => {
    const { deps } = buildTableDeps(rowspanTableData());
    // build a second table with its own cell id not belonging to table-1
    const other = new LayoutTableElement();
    other.id = "table-2";
    other.data = {
      type: "table",
      id: "table-2",
      colWidths: [20],
      children: [
        {
          type: "tr",
          id: "r0",
          height: 10,
          children: [{ type: "td", id: "foreign", children: [cellFrame()] }],
        },
      ],
    };
    deps.element.appendChild(other);

    const outcome = applyLayoutOps(
      deps,
      [
        {
          op: "table.edit",
          id: "table-1",
          edit: { kind: "cell.merge", cellIds: ["c00", "foreign"] },
        },
      ],
      "test",
      "ag_test",
    );

    expect(outcome).toMatchObject({ ok: false, code: ErrorCode.OP_INVALID });
  });
});

describe("applyLayoutOps text.setProps and convertPosition", () => {
  it("text.setProps applies column to the text frame", () => {
    const { deps, textFrame } = buildDeps();
    const outcome = applyLayoutOps(
      deps,
      [{ op: "text.setProps", id: "tf1", column: 2 }],
      "test",
      "ag_test",
    );

    expect(outcome.ok).toBe(true);
    expect(textFrame.data.column).toBe(2);
  });

  it("text.setProps inverse carries the previous column when previously defined", () => {
    const { deps, textFrame } = buildDeps();
    textFrame.data = { ...textFrame.data, column: 2 };

    const outcome = applyLayoutOps(
      deps,
      [{ op: "text.setProps", id: "tf1", column: 3 }],
      "test",
      "ag_test",
    );

    expect(outcome.ok).toBe(true);
    expect(textFrame.data.column).toBe(3);
    if (outcome.ok) {
      expect(outcome.result.inverseOps).toContainEqual({
        op: "text.setProps",
        id: "tf1",
        column: 2,
      });
    }
  });

  it("text.setProps without column or gap is rejected", () => {
    const { deps } = buildDeps();
    const outcome = applyLayoutOps(
      deps,
      [{ op: "text.setProps", id: "tf1" }],
      "test",
      "ag_test",
    );
    expect(outcome).toMatchObject({ ok: false, code: ErrorCode.OP_INVALID });
  });

  it("text.setProps on an unknown id is rejected", () => {
    const { deps } = buildDeps();
    const outcome = applyLayoutOps(
      deps,
      [{ op: "text.setProps", id: "nope", column: 2 }],
      "test",
      "ag_test",
    );
    expect(outcome).toMatchObject({ ok: false, code: ErrorCode.OP_INVALID });
  });

  it("frame.setProps convertPosition on a frame without a rendered parentModel is rejected", () => {
    const { deps } = buildDeps();
    const outcome = applyLayoutOps(
      deps,
      [{ op: "frame.setProps", id: "f1", convertPosition: "absolute" }],
      "test",
      "ag_test",
    );
    expect(outcome).toMatchObject({ ok: false, code: ErrorCode.OP_NOT_ALLOWED });
  });

  it("frame.setProps convertPosition converts a data-built frame and records the previous mode as inverse", () => {
    const { deps, frame } = buildDataDeps();

    const outcome = applyLayoutOps(
      deps,
      [{ op: "frame.setProps", id: "f1", convertPosition: "absolute" }],
      "test",
      "ag_test",
    );

    expect(outcome.ok).toBe(true);
    expect(frame.position).toBe("absolute");
    if (outcome.ok) {
      expect(outcome.result.inverseOps[0]).toMatchObject({
        op: "frame.setProps",
        id: "f1",
        convertPosition: "static",
      });
    }
  });

  it("frame.setProps convertPosition on a lockup member is rejected", () => {
    const { deps, frame } = buildDataDeps([
      { uid: "lu-1", parentId: "page-1", memberIds: ["f1", "f2"] },
    ]);

    const outcome = applyLayoutOps(
      deps,
      [{ op: "frame.setProps", id: "f1", convertPosition: "absolute" }],
      "test",
      "ag_test",
    );

    expect(outcome).toMatchObject({ ok: false, code: ErrorCode.OP_NOT_ALLOWED });
    expect(frame.position).toBe("static");
  });

  it("frame.resize on a lockup member is rejected", () => {
    const { deps } = buildDataDeps([
      { uid: "lu-1", parentId: "page-1", memberIds: ["f1", "f2"] },
    ]);

    const outcome = applyLayoutOps(
      deps,
      [{ op: "frame.resize", id: "f1", width: 10, height: 10 }],
      "test",
      "ag_test",
    );

    expect(outcome).toMatchObject({ ok: false, code: ErrorCode.OP_NOT_ALLOWED });
  });

  it("frame.setProps warns when borderColor was unset before assignment", () => {
    const { deps } = buildDeps();

    const outcome = applyLayoutOps(
      deps,
      [{ op: "frame.setProps", id: "f1", borderColor: "#112233", borderStyle: "dotted" }],
      "test",
      "ag_test",
    );

    expect(outcome.ok).toBe(true);
    if (outcome.ok) {
      const warnings = outcome.result.warnings.join(" ");
      expect(warnings).toContain("frame.setProps borderColor inverse cannot express unset");
      expect(warnings).not.toContain("frame.setProps borderStyle inverse cannot express unset");
      expect(outcome.result.inverseOps[0]).toMatchObject({
        op: "frame.setProps",
        id: "f1",
        borderStyle: "solid",
      });
      expect(outcome.result.inverseOps[0]).not.toHaveProperty("borderColor");
    }
  });
});

describe("applyLayoutOps placeGun.place", () => {
  const ARTICLE_ITEM = {
    contentType: "text" as const,
    subType: "article" as const,
    title: "제목",
    sourceId: "article-1",
    content: { uid: "article-1", title: "제목", body: "본문", byline: "" },
  };

  const textPlan = (
    frame: LayoutFrameElement,
    overrides: {
      mode?: "article-group" | "article-role" | "article-fallback";
      missingRoles?: readonly ("title" | "body" | "image" | "caption")[];
      groupFrame?: LayoutFrameElement;
      targets?: ReadonlyArray<{
        frame: LayoutFrameElement;
        contentKind: "title" | "body" | "fallback";
      }>;
    } = {},
  ) => ({
    ok: true as const,
    kind: "text" as const,
    mode: overrides.mode ?? ("article-role" as const),
    targets: [
      ...(overrides.targets ?? [
        { frame, role: "body" as const, contentKind: "body" as const },
      ]),
    ],
    missingRoles: [...(overrides.missingRoles ?? [])],
    ...(overrides.groupFrame !== undefined && { groupFrame: overrides.groupFrame }),
  });

  const placeOp = (overrides: Partial<Record<string, unknown>> = {}) => ({
    op: "placeGun.place" as const,
    targetFrameId: "f1",
    sourceKind: "article" as const,
    sourceUid: "article-1",
    ...overrides,
  });

  const resolved = (op: LayoutOp) => new Map<LayoutOp, typeof ARTICLE_ITEM>([[op, ARTICLE_ITEM]]);

  it("rejects an unknown target frame", () => {
    const { deps } = buildDeps();
    const op = placeOp({ targetFrameId: "nope" });
    const outcome = applyLayoutOps(deps, [op], "test", "ag_test", resolved(op));
    expect(outcome).toMatchObject({ ok: false, code: ErrorCode.OP_INVALID });
  });

  it("rejects a locked or protected target frame", () => {
    const { deps } = buildDeps();
    const frame = deps.element.querySelector("#f1") as LayoutFrameElement;
    frame.role = "ad";
    const op = placeOp();
    const outcome = applyLayoutOps(deps, [op], "test", "ag_test", resolved(op));
    expect(outcome).toMatchObject({ ok: false, code: ErrorCode.OP_NOT_ALLOWED });
  });

  it("rejects an op whose source was not resolved", () => {
    const { deps } = buildDeps();
    const outcome = applyLayoutOps(deps, [placeOp()], "test", "ag_test");
    expect(outcome).toMatchObject({ ok: false, code: ErrorCode.OP_INVALID });
  });

  it("propagates engine plan failures as OP_NOT_ALLOWED", () => {
    const { deps } = buildDeps();
    vi.spyOn(deps.manager, "planPlaceGunItem").mockReturnValue({
      ok: false,
      reason: "no-content-element",
      message: "no injectable text frame",
    });
    const op = placeOp();
    const outcome = applyLayoutOps(deps, [op], "test", "ag_test", resolved(op));
    expect(outcome).toMatchObject({
      ok: false,
      code: ErrorCode.OP_NOT_ALLOWED,
      message: "no injectable text frame",
    });
  });

  it("rejects missing roles when requireRole is on", () => {
    const { deps } = buildDeps();
    const frame = deps.element.querySelector("#f1") as LayoutFrameElement;
    vi.spyOn(deps.manager, "planPlaceGunItem").mockReturnValue(
      textPlan(frame, { mode: "article-group", missingRoles: ["title"] }),
    );
    const op = placeOp();
    const outcome = applyLayoutOps(deps, [op], "test", "ag_test", resolved(op));
    expect(outcome).toMatchObject({
      ok: false,
      code: ErrorCode.ROLE_REQUIRED,
      details: { missingRoles: ["title"], mode: "article-group" },
    });
  });

  it("rejects a role-less fallback plan when requireRole is on", () => {
    const { deps } = buildDeps();
    const frame = deps.element.querySelector("#f1") as LayoutFrameElement;
    vi.spyOn(deps.manager, "planPlaceGunItem").mockReturnValue(
      textPlan(frame, { mode: "article-fallback" }),
    );
    const op = placeOp();
    const outcome = applyLayoutOps(deps, [op], "test", "ag_test", resolved(op));
    expect(outcome).toMatchObject({
      ok: false,
      code: ErrorCode.ROLE_REQUIRED,
      details: { mode: "article-fallback", missingRoles: [] },
    });
  });

  it("rejects overwriting foreign content unless overwrite is true", () => {
    const { deps } = buildDeps();
    const frame = deps.element.querySelector("#f1") as LayoutFrameElement;
    frame.contentUid = "article-other";
    vi.spyOn(deps.manager, "planPlaceGunItem").mockReturnValue(textPlan(frame));

    const blockedOp = placeOp();
    const blocked = applyLayoutOps(deps, [blockedOp], "test", "ag_test", resolved(blockedOp));
    expect(blocked).toMatchObject({ ok: false, code: ErrorCode.CONTENT_CONFLICT });

    vi.spyOn(deps.manager, "placeGunItem").mockImplementation((_id, item) => {
      frame.contentUid = item.sourceId;
      return {
        placed: true,
        kind: "text",
        subType: item.subType,
        mode: "article-fallback",
        sourceId: item.sourceId,
        affectedFrameIds: [frame.id],
        createdFrameIds: [],
        missingRoles: [],
      };
    });
    const allowedOp = placeOp({ overwrite: true });
    const allowed = applyLayoutOps(
      deps,
      [allowedOp],
      "test",
      "ag_test",
      resolved(allowedOp),
    );
    expect(allowed.ok).toBe(true);
  });

  it("rejects re-placing the same source unless allowDuplicate is true", () => {
    const { deps } = buildDeps();
    const frame = deps.element.querySelector("#f1") as LayoutFrameElement;
    frame.contentUid = "article-1";
    vi.spyOn(deps.manager, "planPlaceGunItem").mockReturnValue(textPlan(frame));

    const blockedOp = placeOp();
    const blocked = applyLayoutOps(deps, [blockedOp], "test", "ag_test", resolved(blockedOp));
    expect(blocked).toMatchObject({ ok: false, code: ErrorCode.CONTENT_CONFLICT });

    vi.spyOn(deps.manager, "placeGunItem").mockReturnValue({
      placed: true,
      kind: "text",
      subType: "article",
      mode: "article-fallback",
      sourceId: "article-1",
      affectedFrameIds: [frame.id],
      createdFrameIds: [],
      missingRoles: [],
    });
    const allowedOp = placeOp({ allowDuplicate: true });
    const allowed = applyLayoutOps(
      deps,
      [allowedOp],
      "test",
      "ag_test",
      resolved(allowedOp),
    );
    expect(allowed.ok).toBe(true);
  });

  it("rejects a source that is already a group member", () => {
    const { deps } = buildDeps();
    const frame = deps.element.querySelector("#f1") as LayoutFrameElement;
    const group = new LayoutFrameElement();
    group.id = "g1";
    group.setAttribute("group-member", "article-1");
    vi.spyOn(deps.manager, "planPlaceGunItem").mockReturnValue(textPlan(frame, { groupFrame: group }));

    const op = placeOp();
    const outcome = applyLayoutOps(deps, [op], "test", "ag_test", resolved(op));
    expect(outcome).toMatchObject({ ok: false, code: ErrorCode.CONTENT_CONFLICT });
  });

  it("places, verifies, and reports placed frames without touching the queue", () => {
    const { deps } = buildDeps();
    const frame = deps.element.querySelector("#f1") as LayoutFrameElement;
    vi.spyOn(deps.manager, "planPlaceGunItem").mockReturnValue(textPlan(frame));
    const loadSpy = vi.spyOn(deps.manager, "loadPlaceGun");
    vi.spyOn(deps.manager, "placeGunItem").mockImplementation((_id, item) => {
      frame.contentUid = item.sourceId;
      return {
        placed: true,
        kind: "text",
        subType: item.subType,
        mode: "article-fallback",
        sourceId: item.sourceId,
        affectedFrameIds: [frame.id],
        createdFrameIds: [],
        missingRoles: [],
      };
    });

    const op = placeOp();
    const outcome = applyLayoutOps(deps, [op], "test", "ag_test", resolved(op));

    expect(outcome.ok).toBe(true);
    expect(deps.pushSnapshot).toHaveBeenCalledTimes(1);
    expect(loadSpy).not.toHaveBeenCalled();
    expect(deps.manager.placeGunItems).toHaveLength(0);
    expect(deps.ensureMounted).toHaveBeenCalledWith("f1");
    if (outcome.ok) {
      expect(outcome.placedFrames).toEqual([frame]);
      expect(outcome.result.appliedOps).toBe(1);
      expect(outcome.result.warnings.join(" ")).toContain("placeGun.place inverse");
    }
  });

  it("aborts and rolls back when injection only partially stamps targets", () => {
    const { deps } = buildDeps();
    const first = deps.element.querySelector("#f1") as LayoutFrameElement;
    const second = new LayoutFrameElement();
    second.id = "f2";
    vi.spyOn(deps.manager, "planPlaceGunItem").mockReturnValue(
      textPlan(first, {
        targets: [
          { frame: first, contentKind: "fallback" },
          { frame: second, contentKind: "fallback" },
        ],
      }),
    );
    vi.spyOn(deps.manager, "placeGunItem").mockImplementation((_id, item) => {
      first.contentUid = item.sourceId;
      return {
        placed: true,
        kind: "text",
        subType: item.subType,
        mode: "article-fallback",
        sourceId: item.sourceId,
        affectedFrameIds: [first.id],
        createdFrameIds: [],
        missingRoles: [],
      };
    });

    const op = placeOp();
    const outcome = applyLayoutOps(deps, [op], "test", "ag_test", resolved(op));

    expect(outcome).toMatchObject({ ok: false, code: ErrorCode.OP_INVALID });
    expect(deps.pushSnapshot).not.toHaveBeenCalled();
  });
});

describe("applyLayoutOps placeGun.place against the real engine", () => {
  const articleItem = {
    contentType: "text" as const,
    subType: "article" as const,
    title: "제목",
    sourceId: "article-1",
    content: { uid: "article-1", title: "제목", body: "본문", byline: "" },
  };
  const imageItem = {
    contentType: "image" as const,
    subType: "image" as const,
    title: "사진",
    sourceId: "image-1",
    content: {
      uid: "image-1",
      caption: "설명",
      url: "IMAGE/image-1",
      width: 200,
      height: 100,
      dpi: 300,
    },
  };

  const buildPlaceGunDeps = (): ApplyOpsDeps => {
    const root = new LayoutDocumentElement();
    root.data = {
      width: 350,
      height: 540,
      columns: [170, 170],
      gap: 5,
      paragraphStyle: {},
      textStyle: {},
      pages: [
        {
          id: "page-1",
          pageNumber: 1,
          width: 350,
          height: 540,
          columns: 2,
          gap: 5,
          paragraphStyle: {},
          textStyle: {},
          children: [
            {
              type: "frame",
              id: "g1",
              role: "group-article",
              left: 0,
              top: 0,
              width: 2,
              height: 6,
              children: [
                {
                  type: "frame",
                  id: "title",
                  role: "title",
                  left: 0,
                  top: 0,
                  width: 2,
                  height: 1,
                  children: { type: "text-frame", id: "tf-title", content: "" },
                },
                {
                  type: "frame",
                  id: "body",
                  role: "body",
                  left: 0,
                  top: 1,
                  width: 2,
                  height: 4,
                  children: { type: "text-frame", id: "tf-body", content: "" },
                },
              ],
            },
            {
              type: "frame",
              id: "plain",
              left: 0,
              top: 7,
              width: 2,
              height: 3,
              children: { type: "text-frame", id: "tf-plain", content: "" },
            },
            {
              type: "frame",
              id: "title-only",
              role: "title",
              left: 0,
              top: 11,
              width: 1,
              height: 1,
              children: { type: "text-frame", id: "tf-title-only", content: "" },
            },
          ],
        },
      ],
    };
    const page = root.querySelector<LayoutPageElement>("x-layout-page");
    if (page === null) throw new Error("page missing");
    return {
      element: root,
      manager: new EditManager(page),
      pushSnapshot: vi.fn((): string | null => "h-1"),
      isRestoring: (): boolean => false,
      focusedTextFrameId: null,
      revision: 5,
      getRevision: (): number => 5,
      ensureMounted: vi.fn(),
    };
  };

  const frameById = (deps: ApplyOpsDeps, id: string): LayoutFrameElement => {
    const frame = deps.element.querySelector<LayoutFrameElement>(`#${CSS.escape(id)}`);
    if (frame === null) throw new Error(`frame ${id} missing`);
    return frame;
  };

  const placeOp = (targetFrameId: string, overrides: Record<string, unknown> = {}) => ({
    op: "placeGun.place" as const,
    targetFrameId,
    sourceKind: "article" as const,
    sourceUid: "article-1",
    ...overrides,
  });

  const itemMap = (op: LayoutOp, item: PlaceGunItem): ReadonlyMap<LayoutOp, PlaceGunItem> =>
    new Map([[op, item]]);

  it("injects a grouped article into the role frames and fits only the body", () => {
    const deps = buildPlaceGunDeps();
    const op = placeOp("g1");

    const outcome = applyLayoutOps(
      deps,
      [op],
      "test",
      "ag_test",
      itemMap(op, articleItem)
    );

    expect(outcome.ok).toBe(true);
    expect(frameById(deps, "title").contentUid).toBe("article-1");
    expect(frameById(deps, "body").contentUid).toBe("article-1");
    expect(frameById(deps, "g1").groupMember).toContain("article-1");
    expect(deps.pushSnapshot).toHaveBeenCalledTimes(1);
    expect(deps.manager.placeGunItems).toHaveLength(0);
  });

  it("refuses a role-less frame when requireRole is on", () => {
    const deps = buildPlaceGunDeps();
    const op = placeOp("plain");

    const outcome = applyLayoutOps(
      deps,
      [op],
      "test",
      "ag_test",
      itemMap(op, articleItem)
    );

    expect(outcome).toMatchObject({
      ok: false,
      code: ErrorCode.ROLE_REQUIRED,
      details: { mode: "article-fallback" },
    });
    expect(frameById(deps, "plain").contentUid).toBeUndefined();
  });

  it("allows the role-less fallback when requireRole is false", () => {
    const deps = buildPlaceGunDeps();
    const op = placeOp("plain", { requireRole: false });

    const outcome = applyLayoutOps(
      deps,
      [op],
      "test",
      "ag_test",
      itemMap(op, articleItem)
    );

    expect(outcome.ok).toBe(true);
    expect(frameById(deps, "plain").contentUid).toBe("article-1");
  });

  it("refuses an image on a title frame when requireRole is on", () => {
    const deps = buildPlaceGunDeps();
    const op = placeOp("title-only", { sourceKind: "image", sourceUid: "image-1" });

    const outcome = applyLayoutOps(
      deps,
      [op],
      "test",
      "ag_test",
      itemMap(op, imageItem)
    );

    expect(outcome).toMatchObject({
      ok: false,
      code: ErrorCode.ROLE_REQUIRED,
      details: { mode: "image-fallback" },
    });
  });

  it("reports the conflicting uid and honors overwrite", () => {
    const deps = buildPlaceGunDeps();
    frameById(deps, "body").contentUid = "article-other";
    const blockedOp = placeOp("body");

    const blocked = applyLayoutOps(
      deps,
      [blockedOp],
      "test",
      "ag_test",
      itemMap(blockedOp, articleItem)
    );

    expect(blocked).toMatchObject({
      ok: false,
      code: ErrorCode.CONTENT_CONFLICT,
      details: {
        reason: "overwrite-blocked",
        targetFrameId: "body",
        existingUid: "article-other",
        sourceUid: "article-1",
      },
    });

    const allowedOp = placeOp("body", { overwrite: true });
    const allowed = applyLayoutOps(
      deps,
      [allowedOp],
      "test",
      "ag_test",
      itemMap(allowedOp, articleItem)
    );
    expect(allowed.ok).toBe(true);
    expect(frameById(deps, "body").contentUid).toBe("article-1");
  });
});

describe("applyLayoutOps — master & section ops", () => {
  const buildMasterDeps = (): ApplyOpsDeps => {
    const root = new LayoutDocumentElement();
    const data: DocumentData = {
      width: 210,
      height: 297,
      columns: 2,
      gap: 5,
      paragraphStyle: {},
      textStyle: {},
      masters: [
        {
          id: "m-1",
          prefix: "A",
          name: "기본 마스터",
          pages: [
            {
              id: "ms-1",
              width: 210,
              height: 297,
              columns: 2,
              gap: 5,
              paragraphStyle: {},
              textStyle: {},
              children: [
                {
                  id: "mf-1",
                  type: "frame",
                  position: "absolute",
                  left: 10,
                  top: 10,
                  width: 40,
                  height: 15,
                  children: { type: "text-frame", content: "머리글" },
                },
              ],
            },
          ],
        },
      ],
      pages: [
        {
          id: "page-1",
          pageNumber: 1,
          width: 210,
          height: 297,
          columns: 2,
          gap: 5,
          paragraphStyle: {},
          textStyle: {},
          children: [],
        },
      ],
    };
    root.data = data;
    const page = root.querySelector("x-layout-page") as LayoutPageElement;
    return {
      element: root,
      manager: new EditManager(page),
      pushSnapshot: vi.fn((): string | null => "h-m1"),
      isRestoring: (): boolean => false,
      focusedTextFrameId: null,
      revision: 1,
      getRevision: (): number => 2,
      ensureMounted: vi.fn(),
    };
  };

  it("applies master.apply, master.override, and page.setSection in sequence", () => {
    const deps = buildMasterDeps();
    const outcome = applyLayoutOps(
      deps,
      [
        { op: "master.apply", pageIds: ["page-1"], masterId: "m-1" },
        { op: "master.override", pageId: "page-1", masterOriginId: "mf-1" },
        { op: "page.setSection", pageId: "page-1", sectionName: "제1장" },
      ],
      "마스터 적용 및 오버라이드",
      "ag_test",
    );

    expect(outcome).toMatchObject({ ok: true });
    if (!outcome.ok) return;
    expect(outcome.result.appliedOps).toBe(3);
    expect(outcome.result.createdIds).toHaveLength(1);
    const page = deps.element.items[0]?.data;
    expect(page?.masterId).toBe("m-1");
    expect(page?.overriddenMasterFrameIds).toEqual(["mf-1"]);
    expect(page?.sectionName).toBe("제1장");
    expect(page?.children).toHaveLength(1);
    expect(page?.children?.[0]?.masterOriginId).toBe("mf-1");
  });

  it("rejects unknown masterId in preflight without mutating the document", () => {
    const deps = buildMasterDeps();
    const outcome = applyLayoutOps(
      deps,
      [{ op: "master.apply", pageIds: ["page-1"], masterId: "missing-master" }],
      "잘못된 마스터 적용",
      "ag_test",
    );

    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.code).toBe(ErrorCode.OP_INVALID);
    expect(deps.element.items[0]?.data.masterId).toBeUndefined();
  });

  it("applies master.overrideAll, master.reapplyLayout, and master.detach, and respects allowMasterOverride=false", () => {
    const deps = buildMasterDeps();
    const docData = deps.element.data;
    const pagesData = deps.element.items.map((p) => p.data);
    deps.element.data = {
      ...docData,
      pages: pagesData,
      masters: [
        {
          ...docData.masters![0]!,
          pages: [
            {
              ...docData.masters![0]!.pages[0]!,
              children: [
                ...docData.masters![0]!.pages[0]!.children!,
                {
                  id: "mf-locked",
                  type: "frame",
                  position: "absolute",
                  left: 10,
                  top: 30,
                  width: 40,
                  height: 15,
                  allowMasterOverride: false,
                },
              ],
            },
          ],
        },
      ],
    };

    // 1. allowMasterOverride: false 인 프레임은 master.override 및 master.detach 거부
    const rejected = applyLayoutOps(
      deps,
      [
        { op: "master.apply", pageIds: ["page-1"], masterId: "m-1" },
        { op: "master.override", pageId: "page-1", masterOriginId: "mf-locked" },
      ],
      "차단된 오버라이드",
      "ag_test",
    );
    expect(rejected.ok).toBe(false);
    if (!rejected.ok) expect(rejected.code).toBe(ErrorCode.OP_NOT_ALLOWED);

    const rejectedDetach = applyLayoutOps(
      deps,
      [
        { op: "master.apply", pageIds: ["page-1"], masterId: "m-1" },
        { op: "master.detach", pageId: "page-1", targetId: "mf-locked" },
      ],
      "차단된 분리",
      "ag_test",
    );
    expect(rejectedDetach.ok).toBe(false);
    if (!rejectedDetach.ok) expect(rejectedDetach.code).toBe(ErrorCode.OP_NOT_ALLOWED);

    // 2. master.overrideAll 은 mf-locked 를 건너뛰고 mf-1 만 실체화
    const allRes = applyLayoutOps(
      deps,
      [
        { op: "master.apply", pageIds: ["page-1"], masterId: "m-1" },
        { op: "master.overrideAll", pageIds: ["page-1"] },
        { op: "master.reapplyLayout", pageIds: ["page-1"], syncPageGeometry: false },
        { op: "master.detach", pageId: "page-1", targetId: "mf-1" },
      ],
      "일괄 오버라이드·재적용·분리",
      "ag_test",
    );
    expect(allRes).toMatchObject({ ok: true });
    if (!allRes.ok) return;
    const page = deps.element.items[0]?.data;
    expect(page?.overriddenMasterFrameIds).toBeUndefined();
    expect(page?.detachedMasterFrameIds).toEqual(["mf-1"]);
    expect(page?.children).toHaveLength(1);
    expect(page?.children?.[0]?.masterOriginId).toBeUndefined();
  });

  it("supports placeGun.place targeting an allowed projected master frame and rejects disallowed ones", async () => {
    const { projectMasterFramesForPage } = await import("layout-element/react");
    const deps = buildMasterDeps();
    const docData = deps.element.data;
    const pagesData = deps.element.items.map((p) => p.data);
    const nextDoc = {
      ...docData,
      pages: pagesData.map((p) => ({ ...p, masterId: "m-1" })),
      masters: [
        {
          id: "m-1",
          prefix: "A",
          name: "마스터 A",
          pages: [
            {
              id: "m1-slot-0",
              width: 210,
              height: 297,
              columns: 2,
              gap: 5,
              paragraphStyle: {},
              textStyle: {},
              children: [
                {
                  id: "mf-body",
                  type: "frame" as const,
                  position: "absolute" as const,
                  left: 10,
                  top: 10,
                  width: 80,
                  height: 60,
                  role: "body" as const,
                  children: { type: "text-frame" as const, content: "" },
                },
                {
                  id: "mf-locked-body",
                  type: "frame" as const,
                  position: "absolute" as const,
                  left: 10,
                  top: 80,
                  width: 80,
                  height: 40,
                  role: "body" as const,
                  allowMasterOverride: false,
                  children: { type: "text-frame" as const, content: "" },
                },
              ],
            },
          ],
        },
      ],
    };
    deps.element.data = nextDoc;
    const pageEl = deps.element.items[0]!;
    for (const pf of projectMasterFramesForPage({
      pageId: "page-1",
      masterId: "m-1",
      overriddenMasterFrameIds: undefined,
      slotPos: 0,
      masters: nextDoc.masters,
    })) {
      const fEl = document.createElement("x-layout-frame") as LayoutFrameElement;
      if (pf.id) fEl.id = pf.id;
      fEl.data = pf;
      pageEl.appendChild(fEl);
    }

    const allowedItem = {
      contentType: "text" as const,
      subType: "article" as const,
      sourceId: "art-99",
      title: "자동 오버라이드 기사",
      content: { uid: "art-99", title: "제목", body: "본문 내용", byline: "" },
    };

    // 1. allowMasterOverride: false 투영 프레임에 placeGun.place → OP_NOT_ALLOWED
    const blockedOp = {
      op: "placeGun.place" as const,
      targetFrameId: "masterproj:page-1:mf-locked-body",
      sourceUid: "art-99",
      sourceKind: "article" as const,
    };
    const blockedRes = applyLayoutOps(
      deps,
      [blockedOp],
      "차단된 PlaceGun",
      "ag_test",
      new Map([[blockedOp, allowedItem]]),
    );
    expect(blockedRes.ok).toBe(false);
    if (!blockedRes.ok) expect(blockedRes.code).toBe(ErrorCode.OP_NOT_ALLOWED);

    // 2. 허용된 투영 프레임에 placeGun.place → 자동 Override + 기사 주입
    const allowedOp = {
      op: "placeGun.place" as const,
      targetFrameId: "masterproj:page-1:mf-body",
      sourceUid: "art-99",
      sourceKind: "article" as const,
    };
    const okRes = applyLayoutOps(
      deps,
      [allowedOp],
      "투영 프레임 자동 오버라이드 PlaceGun",
      "ag_test",
      new Map([[allowedOp, allowedItem]]),
    );
    expect(okRes).toMatchObject({ ok: true });
    if (!okRes.ok) return;
    expect(okRes.result.createdIds).toHaveLength(1);
    const createdId = okRes.result.createdIds[0]!;
    const page = deps.element.items[0]?.data;
    expect(page?.overriddenMasterFrameIds).toEqual(["mf-body"]);
    const placedFrame = page?.children?.find((f) => f.id === createdId);
    expect(placedFrame?.masterOriginId).toBe("mf-body");
    const placedEl = deps.element.querySelector<LayoutFrameElement>(`x-layout-frame[id="${createdId}"]`);
    expect(placedEl?.contentUid).toBe("art-99");
  });

  it("master.connectPrimaryTextFlow: 연속 페이지의 Primary Text Frame을 스레드로 연결하고 자동 증설을 처리한다", () => {
    const doc = {
      width: 210,
      height: 297,
      columns: 2,
      gap: 5,
      paragraphStyle: { lineGap: 1.2 },
      textStyle: { fontFamily: "sans-serif", fontSize: 4 },
      masters: [
        {
          id: "m-1",
          prefix: "A",
          name: "본문 마스터",
          pages: [
            {
              id: "slot-0",
              width: 210,
              height: 297,
              columns: 2,
              gap: 5,
              paragraphStyle: {},
              textStyle: {},
              children: [
                {
                  id: "mf-primary",
                  type: "frame" as const,
                  position: "absolute" as const,
                  left: 10,
                  top: 10,
                  width: 190,
                  height: 250,
                  primaryFlow: "text" as const,
                  children: {
                    type: "text-frame" as const,
                    content: "",
                    column: [190],
                    gap: [],
                    paragraphStyle: {},
                    textStyle: {},
                  },
                },
              ],
            },
          ],
        },
      ],
      pages: [
        {
          id: "page-1",
          width: 210,
          height: 297,
          columns: 2,
          gap: 5,
          paragraphStyle: {},
          textStyle: {},
          masterId: "m-1",
          pageNumber: 1,
          sectionName: "1면",
          children: [],
        },
        {
          id: "page-2",
          width: 210,
          height: 297,
          columns: 2,
          gap: 5,
          paragraphStyle: {},
          textStyle: {},
          masterId: "m-1",
          children: [],
        },
      ],
    };

    const root = new LayoutDocumentElement();
    root.data = doc;
    const deps: ApplyOpsDeps = {
      element: root,
      manager: root.editManager,
      pushSnapshot: vi.fn((): string | null => "h-flow-1"),
      isRestoring: (): boolean => false,
      focusedTextFrameId: null,
      revision: 1,
      getRevision: (): number => 2,
      ensureMounted: vi.fn(),
    };
    const res = applyLayoutOps(
      deps,
      [
        {
          op: "master.connectPrimaryTextFlow",
          pageIds: ["page-1", "page-2"],
          autoAddPages: 1,
        },
      ],
      "Primary Text Flow 스레드 연결",
      "ag_test",
    );

    expect(res).toMatchObject({ ok: true });
    if (!res.ok) return;
    expect(res.result.createdIds).toHaveLength(1);
    const addedPageId = res.result.createdIds[0]!;
    expect(deps.element.items).toHaveLength(3);
    expect(deps.element.stories).toHaveLength(1);
    expect(deps.element.stories?.[0]?.textFrameIds).toHaveLength(3);
    const addedPage = deps.element.items.find((p) => p.id === addedPageId)?.data;
    expect(addedPage).toBeDefined();
    expect(addedPage?.overriddenMasterFrameIds).toEqual(["mf-primary"]);
    expect("detachedMasterFrameIds" in addedPage!).toBe(false);
    expect(addedPage?.pageNumber).toBeUndefined();
    expect(addedPage?.sectionName).toBeUndefined();
  });

  it("page.setProps로 spreadPages: 2 전환 및 여백 수정 시 대칭 동기화와 marginOverridden을 반영한다", () => {
    const doc: DocumentData = {
      id: "doc-spread-ops",
      width: 210,
      height: 297,
      paddingTop: 15,
      paddingRight: 10,
      paddingBottom: 15,
      paddingLeft: 20,
      columns: 2,
      gap: 5,
      spreadPages: 1,
      paragraphStyle: {},
      textStyle: {},
      masters: [
        {
          id: "m-1",
          prefix: "A",
          name: "기본",
          pages: [
            {
              id: "m-slot-0",
              width: 210,
              height: 297,
              paddingTop: 15,
              paddingRight: 10,
              paddingBottom: 15,
              paddingLeft: 20,
              columns: 2,
              gap: 5,
              paragraphStyle: {},
              textStyle: {},
              children: [],
            },
          ],
        },
      ],
      pages: [
        {
          id: "page-1",
          width: 210,
          height: 297,
          paddingTop: 15,
          paddingRight: 10,
          paddingBottom: 15,
          paddingLeft: 20,
          columns: 2,
          gap: 5,
          paragraphStyle: {},
          textStyle: {},
          masterId: "m-1",
          children: [],
        },
        {
          id: "page-2",
          width: 210,
          height: 297,
          paddingTop: 15,
          paddingRight: 10,
          paddingBottom: 15,
          paddingLeft: 20,
          columns: 2,
          gap: 5,
          paragraphStyle: {},
          textStyle: {},
          children: [],
        },
      ],
    };

    const rectSpy = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockReturnValue({
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        right: 378,
        bottom: 378,
        width: 378,
        height: 378,
        toJSON: () => ({}),
      } as DOMRect);
    const root = new LayoutDocumentElement();
    root.data = doc;
    document.body.appendChild(root);
    try {
      const deps: ApplyOpsDeps = {
        element: root,
        manager: root.editManager,
        pushSnapshot: vi.fn((): string | null => "h-spread-1"),
        isRestoring: (): boolean => false,
        focusedTextFrameId: null,
        revision: 1,
        getRevision: (): number => 2,
        ensureMounted: vi.fn(),
      };

      const res = applyLayoutOps(
        deps,
        [
          {
            op: "page.setProps",
            id: "page-1",
            spreadPages: 2,
            paddingLeft: 28,
          },
        ],
        "2면 펼침 전환 및 안쪽 여백 수정",
        "ag_test",
      );

      expect(res).toMatchObject({ ok: true });
      expect(deps.element.data.spreadPages).toBe(2);
      // page-1 (오른면, 마스터 연결 + 여백 수정): paddingLeft=28, marginOverridden=true
      expect(deps.element.items[0]?.data.paddingLeft).toBe(28);
      expect(deps.element.items[0]?.data.marginOverridden).toBe(true);
      // page-2 (왼면, 독립 페이지): 단면(L=20, R=10) → 왼면(L=10, R=20) 자동 대칭
      expect(deps.element.items[1]?.data.paddingLeft).toBe(10);
      expect(deps.element.items[1]?.data.paddingRight).toBe(20);

      // pageNumber만 2로 변경(오른면 → 왼면) 시에도 syncDocumentSpreadMargins 실행
      const res2 = applyLayoutOps(
        deps,
        [{ op: "page.setProps", id: "page-1", pageNumber: 2 }],
        "면번호 변경으로 오른면→왼면 전환",
        "ag_test",
      );
      expect(res2).toMatchObject({ ok: true });
      expect(deps.element.items[0]?.data.paddingLeft).toBe(10);
      expect(deps.element.items[0]?.data.paddingRight).toBe(28);

      // page-2(왼면)에서 spreadPages: 1 → 2 전환과 paddingLeft/Right 수정을 동시 수행해도 명시 수정한 여백이 뒤집히지 않음
      const res3 = applyLayoutOps(
        deps,
        [
          { op: "page.setProps", id: "page-2", spreadPages: 1 },
          { op: "page.setProps", id: "page-2", spreadPages: 2, paddingLeft: 28, paddingRight: 10 },
        ],
        "단면→2면 전환과 왼면 여백 동시 수정",
        "ag_test",
      );
      expect(res3).toMatchObject({ ok: true });
      expect(deps.element.items[1]?.data.paddingLeft).toBe(28);
      expect(deps.element.items[1]?.data.paddingRight).toBe(10);
    } finally {
      root.remove();
      rectSpy.mockRestore();
    }
  });
});

describe("applyLayoutOps frame.align / frame.distribute", () => {
  const mountDeps = () => {
    const { deps } = buildDataDeps();
    const rectSpy = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      if (this.style?.width === "100mm") return new DOMRect(0, 0, 200, 10);
      return new DOMRect(0, 0, 400, 600);
    });
    document.body.appendChild(deps.element);
    return {
      deps,
      cleanup: () => {
        deps.element.remove();
        rectSpy.mockRestore();
      },
    };
  };

  it("aligns absolute frames in real DOM and reverts via inverseOps", () => {
    const { deps, cleanup } = mountDeps();
    try {
      const f1 = deps.element.querySelector("#f1") as LayoutFrameElement;
      const f2 = deps.element.querySelector("#f2") as LayoutFrameElement;
      f1.convertPosition("absolute");
      f2.convertPosition("absolute");
      f1.left = 20;
      f2.left = 80;

      const outcome = applyLayoutOps(
        deps,
        [{ op: "frame.align", frameIds: ["f1", "f2"], kind: "left", reference: "key-object", keyObjectId: "f1" }],
        "test",
        "ag_test",
      );
      expect(outcome.ok).toBe(true);
      if (!outcome.ok) throw new Error("expected ok");
      expect(f1.left).toBeCloseTo(20, 3);
      expect(f2.left).toBeCloseTo(20, 3);
      expect(outcome.result.inverseOps).toEqual([
        { op: "frame.move", id: "f1", left: 20, top: f1.top },
        { op: "frame.move", id: "f2", left: 80, top: f2.top },
      ]);

      const rollback = applyLayoutOps(deps, outcome.result.inverseOps, "test", "ag_rollback");
      expect(rollback.ok).toBe(true);
      expect(f2.left).toBeCloseTo(80, 3);
    } finally {
      cleanup();
    }
  });

  it("distributes frames with real spacingMm and reverts via inverseOps", () => {
    const { deps, cleanup } = mountDeps();
    try {
      const f1 = deps.element.querySelector("#f1") as LayoutFrameElement;
      const f2 = deps.element.querySelector("#f2") as LayoutFrameElement;
      f1.convertPosition("absolute");
      f2.convertPosition("absolute");
      f1.left = 10;
      f1.width = 20;
      f2.left = 100;
      f2.width = 20;

      const outcome = applyLayoutOps(
        deps,
        [{ op: "frame.distribute", frameIds: ["f1", "f2"], kind: "space-x", spacingMm: 5 }],
        "test",
        "ag_test",
      );
      expect(outcome.ok).toBe(true);
      if (!outcome.ok) throw new Error("expected ok");
      expect(f1.left).toBeCloseTo(10, 3);
      expect(f2.left).toBeCloseTo(35, 3);
      expect(outcome.result.inverseOps.length).toBe(2);
    } finally {
      cleanup();
    }
  });

  it("frame.align convert-absolute records position restore inverse", () => {
    const { deps, cleanup } = mountDeps();
    try {
      const f1 = deps.element.querySelector("#f1") as LayoutFrameElement;
      const f2 = deps.element.querySelector("#f2") as LayoutFrameElement;
      const f1Left = f1.left;
      const f1Top = f1.top;
      const f2Left = f2.left;
      const f2Top = f2.top;

      const outcome = applyLayoutOps(
        deps,
        [{ op: "frame.align", frameIds: ["f1", "f2"], kind: "left", reference: "auto", staticPolicy: "convert-absolute" }],
        "test",
        "ag_test",
      );
      expect(outcome.ok).toBe(true);
      if (!outcome.ok) throw new Error("expected ok");
      expect(f1.position).toBe("absolute");
      expect(f2.position).toBe("absolute");
      expect(outcome.result.inverseOps).toEqual([
        { op: "frame.setProps", id: "f1", convertPosition: "static" },
        { op: "frame.setProps", id: "f2", convertPosition: "static" },
        { op: "frame.move", id: "f1", left: f1Left, top: f1Top },
        { op: "frame.move", id: "f2", left: f2Left, top: f2Top },
      ]);

      const rollback = applyLayoutOps(deps, outcome.result.inverseOps, "test", "ag_rollback");
      expect(rollback.ok).toBe(true);
      expect(f1.position).toBe("static");
      expect(f2.position).toBe("static");
    } finally {
      cleanup();
    }
  });

  it("rejects frame.align on unknown frame ids", () => {
    const { deps } = buildDeps();
    const outcome = applyLayoutOps(
      deps,
      [{ op: "frame.align", frameIds: ["nope"], kind: "left" }],
      "test",
      "ag_test",
    );
    expect(outcome).toMatchObject({ ok: false, code: ErrorCode.OP_INVALID });
  });

  it("frame.align no-op (already aligned) succeeds with empty inverseOps", () => {
    const { deps, cleanup } = mountDeps();
    try {
      const f1 = deps.element.querySelector("#f1") as LayoutFrameElement;
      const f2 = deps.element.querySelector("#f2") as LayoutFrameElement;
      f1.convertPosition("absolute");
      f2.convertPosition("absolute");
      f1.left = 20;
      f2.left = 20;

      const outcome = applyLayoutOps(
        deps,
        [{ op: "frame.align", frameIds: ["f1", "f2"], kind: "left" }],
        "test",
        "ag_test",
      );
      expect(outcome.ok).toBe(true);
      if (!outcome.ok) throw new Error("expected ok");
      expect(outcome.result.inverseOps).toEqual([]);
    } finally {
      cleanup();
    }
  });

  it("frame.align with convert-absolute only emits convertPosition inverse for originally static frames", () => {
    const { deps, cleanup } = mountDeps();
    try {
      const f1 = deps.element.querySelector("#f1") as LayoutFrameElement;
      const f2 = deps.element.querySelector("#f2") as LayoutFrameElement;
      // f1 stays static; f2 is already absolute
      f2.convertPosition("absolute");
      f2.left = 80;

      const outcome = applyLayoutOps(
        deps,
        [{ op: "frame.align", frameIds: ["f1", "f2"], kind: "left", reference: "selection", staticPolicy: "convert-absolute" }],
        "test",
        "ag_test",
      );
      expect(outcome.ok).toBe(true);
      if (!outcome.ok) throw new Error("expected ok");
      expect(f1.position).toBe("absolute");
      const restoreOps = outcome.result.inverseOps.filter(
        (op): op is Extract<typeof op, { op: "frame.setProps" }> => op.op === "frame.setProps",
      );
      expect(restoreOps).toEqual([{ op: "frame.setProps", id: "f1", convertPosition: "static" }]);
    } finally {
      cleanup();
    }
  });

  it("supports opacity on frame.create/frame.setProps and columnRule on text.setProps with undo", () => {
    const { deps, cleanup } = mountDeps();
    try {
      const pageEl = deps.element.querySelector("x-layout-page")!;
      const pageId = pageEl.id || "p1";
      const createRes = applyLayoutOps(
        deps,
        [
          {
            op: "frame.create",
            parentId: pageId,
            type: "frame",
            rect: { left: 20, top: 80, width: 50, height: 30 },
            opacity: 0.4,
          },
        ],
        "test",
        "ag_test",
      );
      expect(createRes.ok).toBe(true);
      if (!createRes.ok) throw new Error("expected ok");
      const createdId = createRes.result.createdIds[0]!;
      const createdEl = Array.from(deps.element.querySelectorAll("x-layout-frame")).find(
        (el) => el.id === createdId,
      ) as LayoutFrameElement;
      expect(createdEl).toBeTruthy();
      expect(createdEl.opacity).toBeCloseTo(0.4);

      const tfEl = deps.element.querySelector("x-layout-text-frame") as unknown as {
        id: string;
        data: { columnRule?: { width: number } };
      };
      const ruleRes = applyLayoutOps(
        deps,
        [
          {
            op: "text.setProps",
            id: tfEl.id,
            columnRule: { width: 0.5, color: "black", style: "dashed", insetTop: 2 },
          },
        ],
        "test",
        "ag_test",
      );
      expect(ruleRes.ok).toBe(true);
      if (!ruleRes.ok) throw new Error("expected ok");
      expect(tfEl.data.columnRule?.width).toBe(0.5);

      const undoRule = applyLayoutOps(deps, ruleRes.result.inverseOps, "test", "ag_test");
      expect(undoRule.ok).toBe(true);
      expect(tfEl.data.columnRule).toBeUndefined();
    } finally {
      cleanup();
    }
  });

  it("table.split creates continuation page/frame and links via EditManager", () => {
    const { deps, cleanup } = mountDeps();
    try {
      const prev = deps.element.data;
      const firstPage = (prev.pages ?? [])[0]!;
      deps.element.data = {
        ...prev,
        pages: [
          {
            ...firstPage,
            children: [
              {
                type: "frame",
                id: "f1",
                position: "absolute",
                left: 10,
                top: 10,
                width: 100,
                height: 40,
                children: {
                  type: "table",
                  id: "t1",
                  colWidths: [50, 50],
                  rowSizing: "natural",
                  children: [
                    { type: "tr", id: "r1", height: 25, children: [{ type: "td", id: "c1", children: [] }, { type: "td", id: "c2", children: [] }] },
                    { type: "tr", id: "r2", height: 25, children: [{ type: "td", id: "c3", children: [] }, { type: "td", id: "c4", children: [] }] },
                  ],
                },
              },
            ],
          },
        ],
      };

      const outcome = applyLayoutOps(
        deps,
        [{ op: "table.split", frameId: "f1" }],
        "test",
        "ag_test",
      );

      expect(outcome.ok).toBe(true);
      if (!outcome.ok) throw new Error("expected ok");
      expect(deps.element.data.pages).toHaveLength(2);
      const stories = deps.element.data.tableStories ?? [];
      expect(stories).toHaveLength(1);
      expect(stories[0]?.frameIds[0]).toBe("f1");
      expect(stories[0]?.frameIds).toHaveLength(2);
    } finally {
      cleanup();
    }
  });

  it("table.thread registers tableStories on the document via EditManager and rejects non-table frames", () => {
    const { deps, cleanup } = mountDeps();
    try {
      const rejectNoTable = applyLayoutOps(
        deps,
        [{ op: "table.thread", id: "ts-bad", frameIds: ["f1", "f2"] }],
        "test",
        "ag_test",
      );
      expect(rejectNoTable.ok).toBe(false);

      const prev = deps.element.data;
      const firstPage = (prev.pages ?? [])[0]!;
      deps.element.data = {
        ...prev,
        pages: [
          {
            ...firstPage,
            children: [
              {
                type: "frame",
                id: "f1",
                position: "absolute",
                left: 10,
                top: 10,
                width: 100,
                height: 40,
                children: {
                  type: "table",
                  id: "t1",
                  colWidths: [100],
                  rowSizing: "natural",
                  children: [
                    { type: "tr", id: "r1", height: 25, children: [{ type: "td", id: "c1", children: [] }] },
                  ],
                },
              },
              {
                type: "frame",
                id: "f2",
                position: "absolute",
                left: 10,
                top: 60,
                width: 100,
                height: 40,
                children: [],
              },
            ],
          },
        ],
      };

      const outcome = applyLayoutOps(
        deps,
        [{ op: "table.thread", id: "ts-1", frameIds: ["f1", "f2"] }],
        "test",
        "ag_test",
      );

      expect(outcome.ok).toBe(true);
      if (!outcome.ok) throw new Error("expected ok");
      expect(deps.element.data.tableStories).toEqual([
        expect.objectContaining({ id: "ts-1", frameIds: ["f1", "f2"] }),
      ]);
      expect(outcome.result.warnings.length).toBeGreaterThan(0);
    } finally {
      cleanup();
    }
  });
});

describe("applyLayoutOps table auto-grow & split ops", () => {
  it("row.setOptions updates row options and records inverseOps for undo", () => {
    const { deps, table } = buildTableDeps(rowspanTableData());
    const outcome = applyLayoutOps(
      deps,
      [
        {
          op: "table.edit",
          id: "table-1",
          edit: {
            kind: "row.setOptions",
            index: 0,
            heightMode: "at-least",
            height: 12,
            maxHeight: 40,
            keepWithNext: true,
            breakBefore: "frame",
          },
        },
      ],
      "test",
      "ag_test",
    );

    expect(outcome.ok).toBe(true);
    if (!outcome.ok) throw new Error("expected ok");
    const row0 = table.rows[0];
    expect(row0?.heightMode).toBe("at-least");
    expect(row0?.height).toBe(12);
    expect(row0?.maxHeight).toBe(40);
    expect(row0?.keepWithNext).toBe(true);
    expect(row0?.breakBefore).toBe("frame");
    expect(outcome.result.inverseOps).toHaveLength(1);

    const undo = applyLayoutOps(deps, outcome.result.inverseOps, "test", "ag_test");
    expect(undo.ok).toBe(true);
    expect(table.rows[0]?.heightMode).toBeUndefined();
    expect(table.rows[0]?.keepWithNext).toBeUndefined();
    expect(table.rows[0]?.breakBefore).toBeUndefined();
  });

  it("table.setOptions updates table options and records inverseOps for undo", () => {
    const { deps, table } = buildTableDeps(rowspanTableData());
    const outcome = applyLayoutOps(
      deps,
      [
        {
          op: "table.edit",
          id: "table-1",
          edit: {
            kind: "table.setOptions",
            rowSizing: "natural",
            headerRowCount: 1,
            footerRowCount: 1,
          },
        },
      ],
      "test",
      "ag_test",
    );

    expect(outcome.ok).toBe(true);
    if (!outcome.ok) throw new Error("expected ok");
    expect(table.data.rowSizing).toBe("natural");
    expect(table.data.headerRowCount).toBe(1);
    expect(table.data.footerRowCount).toBe(1);
    expect(outcome.result.inverseOps).toHaveLength(1);

    const undo = applyLayoutOps(deps, outcome.result.inverseOps, "test", "ag_test");
    expect(undo).toEqual({ ok: true, result: expect.anything() });
    expect(table.data.rowSizing).toBeUndefined();
    expect(table.data.headerRowCount).toBeUndefined();
    expect(table.data.footerRowCount).toBeUndefined();
  });

  it("row.setOptions updates master tableStory row even beyond head fragment length without calling notifyTablePropertyChange", () => {
    const { deps, table } = buildTableDeps(rowspanTableData());
    const masterRows = [
      ...table.rows,
      {
        type: "tr" as const,
        id: "tr-extra-1",
        height: 15,
        children: [
          { type: "td" as const, id: "td-e1", colspan: 1, rowspan: 1, children: [] },
          { type: "td" as const, id: "td-e2", colspan: 1, rowspan: 1, children: [] },
        ],
      },
      {
        type: "tr" as const,
        id: "tr-extra-2",
        height: 15,
        children: [
          { type: "td" as const, id: "td-e3", colspan: 1, rowspan: 1, children: [] },
          { type: "td" as const, id: "td-e4", colspan: 1, rowspan: 1, children: [] },
        ],
      },
    ];
    let notifyCount = 0;
    table.notifyTablePropertyChange = () => {
      notifyCount += 1;
    };
    deps.element.tableStories = [
      {
        id: "story-1",
        frameIds: ["frame-1", "frame-2"],
        table: { ...table.data, children: masterRows },
      },
    ];

    const outcome = applyLayoutOps(
      deps,
      [
        {
          op: "table.edit",
          id: "table-1",
          edit: {
            kind: "row.setOptions",
            index: 3,
            heightMode: "at-least",
            height: 20,
          },
        },
      ],
      "test",
      "ag_test",
    );

    expect(outcome.ok).toBe(true);
    if (!outcome.ok) throw new Error("expected ok");
    expect(notifyCount).toBe(0);
    const updatedRow3 = deps.element.tableStories?.[0]?.table?.children?.[3];
    expect(updatedRow3?.heightMode).toBe("at-least");
    expect(updatedRow3?.height).toBe(20);

    const undo = applyLayoutOps(deps, outcome.result.inverseOps, "test", "ag_test");
    expect(undo.ok).toBe(true);
    const revertedRow3 = deps.element.tableStories?.[0]?.table?.children?.[3];
    expect(revertedRow3?.heightMode).toBeUndefined();
    expect(revertedRow3?.height).toBe(15);
  });
});

describe("long-document ops & undo/redo", () => {
  it("applies all 13 long-document ops and supports error checks + single-snapshot undo", () => {
    const rectSpy = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockReturnValue({
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        right: 378,
        bottom: 378,
        width: 378,
        height: 378,
        toJSON: () => ({}),
      } as DOMRect);
    const root = new LayoutDocumentElement();
    root.data = {
      width: 210,
      height: 297,
      columns: 1,
      gap: 0,
      paragraphStyle: {},
      textStyle: {},
      styles: [{ name: "H1", textStyle: { fontSize: 6 } }],
      pages: [
        {
          id: "page-1",
          pageNumber: 1,
          width: 210,
          height: 297,
          columns: 1,
          gap: 0,
          paragraphStyle: {},
          textStyle: {},
          children: [
            {
              type: "frame",
              id: "f1",
              position: "absolute",
              left: 10,
              top: 10,
              width: 190,
              height: 200,
              children: {
                type: "text-frame",
                id: "tf1",
                styleName: "H1",
                content: ["제목 문단\n본문 문단"],
              },
            },
          ],
        },
      ],
    };
    document.body.appendChild(root);
    const deps: ApplyOpsDeps = {
      element: root,
      manager: root.editManager,
      pushSnapshot: vi.fn((): string | null => "h-1"),
      isRestoring: (): boolean => false,
      focusedTextFrameId: null,
      revision: 5,
      getRevision: (): number => 5,
      ensureMounted: vi.fn(),
    };
    try {
    const snapshots: DocumentData[] = [];
    const snap = (): string => {
      snapshots.push(structuredClone(deps.element.data));
      return `s-${snapshots.length}`;
    };
    deps.pushSnapshot = snap;

    // 1. anchor.insert
    const rAnchor = applyLayoutOps(
      deps,
      [{ op: "anchor.insert", frameId: "tf1", offset: 0, name: "A1" }],
      "test",
      "ag_test",
    );
    expect(rAnchor.ok).toBe(true);
    expect(deps.element.data.pages?.[0]?.children?.length).toBe(1);
    expect(deps.element.data.textAnchors?.some((a) => a.name === "A1")).toBe(true);
    const anchorId = deps.element.data.textAnchors?.find((a) => a.name === "A1")?.id;

    // 2. xref.insert + 3. xref.updateAll
    const rXref = applyLayoutOps(
      deps,
      [
        {
          op: "xref.insert",
          frameId: "tf1",
          offset: 2,
          destinationType: "textAnchor",
          targetAnchorId: anchorId,
          formatId: "preset-full-para",
        },
        { op: "xref.updateAll" },
      ],
      "test",
      "ag_test",
    );
    expect(rXref.ok).toBe(true);
    expect(deps.element.data.crossReferences?.length).toBe(1);

    // 4. toc.setStyle + 5. toc.generate + 6. toc.update
    const rToc = applyLayoutOps(
      deps,
      [
        {
          op: "toc.setStyle",
          id: "toc-1",
          name: "기본 목차",
          title: "목차",
          entries: [{ sourceStyleName: "H1", level: 1, pageNumberPosition: "after" }],
          createPdfBookmarks: true,
        },
        { op: "toc.generate", tocStyleId: "toc-1" },
        { op: "toc.update", tocStyleId: "toc-1" },
      ],
      "test",
      "ag_test",
    );
    expect(rToc.ok).toBe(true);
    expect(deps.element.data.tocStyles?.some((s) => s.id === "toc-1")).toBe(true);
    expect(deps.element.data.tocInstances?.some((i) => i.tocStyleId === "toc-1")).toBe(true);

    // Unknown tocStyleId fails cleanly
    const rBadToc = applyLayoutOps(
      deps,
      [{ op: "toc.update", tocStyleId: "non-existent" }],
      "test",
      "ag_test",
    );
    expect(rBadToc.ok).toBe(false);

    // 7. index.addMarker + 8. index.generate
    const rIdx = applyLayoutOps(
      deps,
      [
        {
          op: "index.addMarker",
          frameId: "tf1",
          offset: 0,
          topicId: "topic-1",
          levels: ["항목1"],
          pageRangeType: "currentPage",
        },
        {
          op: "index.generate",
          title: "색인",
          format: "nested",
          includeSectionHeadings: true,
        },
      ],
      "test",
      "ag_test",
    );
    expect(rIdx.ok).toBe(true);
    expect(deps.element.data.indexMarkers?.length).toBe(1);
    expect(deps.element.data.stories?.some((s) => s.role === "index")).toBe(true);

    // 9. footnote.insert + 10. footnote.setOptions
    const rFn = applyLayoutOps(
      deps,
      [
        { op: "footnote.insert", frameId: "tf1", offset: 1, content: "각주 내용" },
        { op: "footnote.setOptions", numberingStyle: "lowerRoman", prefix: "(" },
      ],
      "test",
      "ag_test",
    );
    expect(rFn.ok).toBe(true);
    expect(deps.element.data.footnotes?.length).toBe(1);
    expect(deps.element.data.footnoteOptions?.numberingStyle).toBe("lowerRoman");

    // 11. endnote.insert + 12. endnote.setOptions
    const rEn = applyLayoutOps(
      deps,
      [
        { op: "endnote.insert", frameId: "tf1", offset: 1, content: "미주 내용" },
        { op: "endnote.setOptions", numberingStyle: "upperAlpha" },
      ],
      "test",
      "ag_test",
    );
    expect(rEn.ok).toBe(true);
    expect(deps.element.data.endnotes?.length).toBe(1);
    expect(deps.element.data.endnoteOptions?.numberingStyle).toBe("upperAlpha");

    // 13. note.convert (with snapshot rollback verification)
    const beforeConvertSnapshot = structuredClone(deps.element.data);
    const rConvert = applyLayoutOps(
      deps,
      [{ op: "note.convert", direction: "footnotesToEndnotes" }],
      "test",
      "ag_test",
    );
    expect(rConvert.ok).toBe(true);
    expect(deps.element.data.footnotes?.length ?? 0).toBe(0);
    expect(deps.element.data.endnotes?.length).toBe(2);

    // Restoring the single pre-convert snapshot reverts the whole batch
    deps.element.data = beforeConvertSnapshot;
    expect(deps.element.data.footnotes?.length).toBe(1);
    expect(deps.element.data.endnotes?.length).toBe(1);
    } finally {
      deps.element.remove();
      rectSpy.mockRestore();
    }
  });

  it("long-doc option ops record op-level inverses and dedupe the snapshot-rollback warning", () => {
    const rectSpy = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockReturnValue({
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        right: 378,
        bottom: 378,
        width: 378,
        height: 378,
        toJSON: () => ({}),
      } as DOMRect);
    const root = new LayoutDocumentElement();
    root.data = {
      width: 210,
      height: 297,
      columns: 1,
      gap: 0,
      paragraphStyle: {},
      textStyle: {},
      styles: [{ name: "H1", textStyle: { fontSize: 6 } }],
      pages: [
        {
          id: "page-1",
          pageNumber: 1,
          width: 210,
          height: 297,
          columns: 1,
          gap: 0,
          paragraphStyle: {},
          textStyle: {},
          children: [
            {
              type: "frame",
              id: "f1",
              position: "absolute",
              left: 10,
              top: 10,
              width: 190,
              height: 200,
              children: {
                type: "text-frame",
                id: "tf1",
                styleName: "H1",
                content: "본문 문단",
              },
            },
          ],
        },
      ],
    };
    document.body.appendChild(root);
    const deps: ApplyOpsDeps = {
      element: root,
      manager: root.editManager,
      pushSnapshot: vi.fn((): string | null => "h-1"),
      isRestoring: (): boolean => false,
      focusedTextFrameId: null,
      revision: 5,
      getRevision: (): number => 5,
      ensureMounted: vi.fn(),
    };
    try {
      const rExpressibleBatch = applyLayoutOps(
        deps,
        [
          { op: "footnote.insert", frameId: "tf1", offset: 0, content: "각주" },
          { op: "note.convert", direction: "footnotesToEndnotes" },
        ],
        "test",
        "ag_test",
      );
      expect(rExpressibleBatch.ok).toBe(true);
      if (rExpressibleBatch.ok) {
        expect(rExpressibleBatch.result.inverseOps).toEqual([
          { op: "note.convert", direction: "endnotesToFootnotes" },
          { op: "footnote.remove", footnoteId: rExpressibleBatch.result.createdIds[0] },
        ]);
        expect(
          rExpressibleBatch.result.warnings.filter((w) => w.startsWith("document-level op")),
        ).toHaveLength(0);
        // Preflight validates targets against the pre-batch snapshot, so a convert
        // compensation that recreates the footnote must precede its remove in a
        // separate batch — each inverse re-submission commits once (D-17).
        const convertBack = applyLayoutOps(
          deps,
          rExpressibleBatch.result.inverseOps.filter((op) => op.op === "note.convert"),
          "test",
          "ag_test",
        );
        expect(convertBack.ok).toBe(true);
        expect(deps.element.data.footnotes?.length).toBe(1);
        expect(deps.element.data.endnotes).toBeUndefined();
        const removeRestored = applyLayoutOps(
          deps,
          rExpressibleBatch.result.inverseOps.filter((op) => op.op === "footnote.remove"),
          "test",
          "ag_test",
        );
        expect(removeRestored.ok).toBe(true);
        expect(deps.element.data.footnotes).toBeUndefined();
        expect(deps.element.data.endnotes).toBeUndefined();
      }

      // footnote.setOptions with absent prior → inverse restores the defaults and unsets prefix.
      const rFnOpt = applyLayoutOps(
        deps,
        [{ op: "footnote.setOptions", numberingStyle: "lowerRoman", prefix: "(" }],
        "test",
        "ag_test",
      );
      expect(rFnOpt.ok).toBe(true);
      if (!rFnOpt.ok) throw new Error("unreachable");
      expect(deps.element.data.footnoteOptions?.numberingStyle).toBe("lowerRoman");
      expect(rFnOpt.result.inverseOps).toEqual([{ op: "footnote.setOptions", numberingStyle: "arabic", prefix: "" }]);
      const rFnRollback = applyLayoutOps(deps, rFnOpt.result.inverseOps, "test", "ag_test");
      expect(rFnRollback.ok).toBe(true);
      expect(deps.element.data.footnoteOptions?.numberingStyle).toBe("arabic");
      expect(deps.element.data.footnoteOptions?.prefix).toBeUndefined();

      // footnote.setOptions with existing prior → exact prior values in the inverse patch.
      const rFnOpt2 = applyLayoutOps(
        deps,
        [{ op: "footnote.setOptions", numberingStyle: "upperRoman", separator: "|" }],
        "test",
        "ag_test",
      );
      expect(rFnOpt2.ok).toBe(true);
      if (!rFnOpt2.ok) throw new Error("unreachable");
      expect(rFnOpt2.result.inverseOps).toEqual([{ op: "footnote.setOptions", numberingStyle: "arabic", separator: NORMAL_TAB_CHAR }]);

      // footnote.setOptions hangingIndent → inverse restores the default (false) and stores omit it.
      const rHang = applyLayoutOps(
        deps,
        [{ op: "footnote.setOptions", hangingIndent: true }],
        "test",
        "ag_test",
      );
      expect(rHang.ok).toBe(true);
      if (!rHang.ok) throw new Error("unreachable");
      expect(deps.element.data.footnoteOptions?.hangingIndent).toBe(true);
      expect(rHang.result.inverseOps).toEqual([{ op: "footnote.setOptions", hangingIndent: false }]);
      const rHangUndo = applyLayoutOps(deps, rHang.result.inverseOps, "test", "ag_test");
      expect(rHangUndo.ok).toBe(true);
      expect(deps.element.data.footnoteOptions?.hangingIndent).toBeUndefined();

      // endnote.setOptions touching a key without prior/default/unset channel → explicit unset-gap warning.
      const rEnOpt = applyLayoutOps(
        deps,
        [{ op: "endnote.setOptions", referenceCharacterStyleName: "Bold" }],
        "test",
        "ag_test",
      );
      expect(rEnOpt.ok).toBe(true);
      if (!rEnOpt.ok) throw new Error("unreachable");
      expect(rEnOpt.result.inverseOps).toEqual([{ op: "endnote.setOptions" }]);
      expect(rEnOpt.result.warnings.join(" ")).toContain(
        'endnote.setOptions inverse cannot express unset for "referenceCharacterStyleName"',
      );

      // toc.setStyle: creation inverts to toc.deleteStyle (re-submittable);
      // a modification of an existing style inverts to the exact prior definition.
      const rTocNew = applyLayoutOps(
        deps,
        [
          {
            op: "toc.setStyle",
            id: "toc-a",
            name: "기본",
            title: "목차",
            entries: [{ sourceStyleName: "H1", level: 1 }],
          },
        ],
        "test",
        "ag_test",
      );
      expect(rTocNew.ok).toBe(true);
      if (!rTocNew.ok) throw new Error("unreachable");
      expect(rTocNew.result.inverseOps).toEqual([{ op: "toc.deleteStyle", tocStyleId: "toc-a" }]);

      const rTocMod = applyLayoutOps(
        deps,
        [
          {
            op: "toc.setStyle",
            id: "toc-a",
            name: "기본",
            title: "개정 목차",
            entries: [{ sourceStyleName: "H1", level: 1, pageNumberPosition: "before" }],
          },
        ],
        "test",
        "ag_test",
      );
      expect(rTocMod.ok).toBe(true);
      if (!rTocMod.ok) throw new Error("unreachable");
      expect(rTocMod.result.inverseOps[0]).toMatchObject({ op: "toc.setStyle", id: "toc-a", title: "목차" });
      const rTocRollback = applyLayoutOps(deps, rTocMod.result.inverseOps, "test", "ag_test");
      expect(rTocRollback.ok).toBe(true);
      const rolledBack = deps.element.data.tocStyles?.find((s) => s.id === "toc-a");
      expect(rolledBack?.title).toBe("목차");
      expect(rolledBack?.entries?.[0]?.pageNumberPosition).toBeUndefined();

      const rTocDelete = applyLayoutOps(deps, rTocNew.result.inverseOps, "test", "ag_test");
      expect(rTocDelete.ok).toBe(true);
      expect(deps.element.data.tocStyles).toBeUndefined();
    } finally {
      deps.element.remove();
      rectSpy.mockRestore();
    }
  });
});

type TfContent = (string | TextInlineData)[];

const longDocTfContent = (deps: ApplyOpsDeps): TfContent => {
  const tf = deps.element.data.pages?.[0]?.children?.[0]?.children as
    | { content: string | TfContent }
    | undefined;
  return Array.isArray(tf?.content) ? tf.content : [];
};

const longDocTokens = (
  content: TfContent,
  pick: (item: TextInlineData) => string | undefined,
): TextInlineData[] =>
  content.filter((item): item is TextInlineData => typeof item !== "string" && pick(item) !== undefined);

describe("long-document compensation inverse ops (re-submittable via ApplyResult.inverseOps)", () => {
  const buildLongDocDeps = (content: TfContent): { deps: ApplyOpsDeps; restoreRectSpy: () => void } => {
    const rectSpy = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockReturnValue({
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        right: 378,
        bottom: 378,
        width: 378,
        height: 378,
        toJSON: () => ({}),
      } as DOMRect);
    const root = new LayoutDocumentElement();
    root.data = {
      width: 210,
      height: 297,
      columns: 1,
      gap: 0,
      paragraphStyle: {},
      textStyle: {},
      styles: [{ name: "H1", textStyle: { fontSize: 6 } }],
      pages: [
        {
          id: "page-1",
          pageNumber: 1,
          width: 210,
          height: 297,
          columns: 1,
          gap: 0,
          paragraphStyle: {},
          textStyle: {},
          children: [
            {
              type: "frame",
              id: "f1",
              position: "absolute",
              left: 10,
              top: 10,
              width: 190,
              height: 200,
              children: { type: "text-frame", id: "tf1", styleName: "H1", content },
            },
          ],
        },
      ],
    };
    document.body.appendChild(root);
    const deps: ApplyOpsDeps = {
      element: root,
      manager: root.editManager,
      pushSnapshot: vi.fn((): string | null => "h-1"),
      isRestoring: (): boolean => false,
      focusedTextFrameId: null,
      revision: 5,
      getRevision: (): number => 5,
      ensureMounted: vi.fn(),
    };
    return { deps, restoreRectSpy: () => rectSpy.mockRestore() };
  };

  const dispose = (deps: ApplyOpsDeps, restoreRectSpy: () => void): void => {
    deps.element.remove();
    restoreRectSpy();
  };

  it("xref.insert re-submits its xref.remove inverse and drops token + registry", () => {
    const { deps, restoreRectSpy } = buildLongDocDeps(["본문 문단"]);
    try {
      const anchorRes = applyLayoutOps(
        deps,
        [{ op: "anchor.insert", frameId: "tf1", offset: 0, name: "A1" }],
        "test",
        "ag_test",
      );
      expect(anchorRes.ok).toBe(true);
      const anchorId = anchorRes.ok ? anchorRes.result.createdIds[0] : undefined;

      const res = applyLayoutOps(
        deps,
        [
          {
            op: "xref.insert",
            frameId: "tf1",
            offset: 5,
            destinationType: "textAnchor",
            targetAnchorId: anchorId,
            formatId: "preset-full-para",
          },
        ],
        "test",
        "ag_test",
      );
      expect(res.ok).toBe(true);
      if (!res.ok) throw new Error("unreachable");
      const xrefId = res.result.createdIds[0];
      expect(res.result.inverseOps).toEqual([{ op: "xref.remove", xrefId }]);

      const undone = applyLayoutOps(deps, res.result.inverseOps, "test", "ag_test");
      expect(undone.ok).toBe(true);
      expect(deps.element.data.crossReferences).toBeUndefined();
      expect(longDocTokens(longDocTfContent(deps), (item) => item.crossReferenceId)).toHaveLength(0);
    } finally {
      dispose(deps, restoreRectSpy);
    }
  });

  it("re-submitting the first footnote's remove from a two-insert batch renumbers the rest to 1", () => {
    const { deps, restoreRectSpy } = buildLongDocDeps(["본문 문단"]);
    try {
      const res = applyLayoutOps(
        deps,
        [
          { op: "footnote.insert", frameId: "tf1", offset: 4, content: "각주1" },
          { op: "footnote.insert", frameId: "tf1", offset: 5, content: "각주2" },
        ],
        "test",
        "ag_test",
      );
      expect(res.ok).toBe(true);
      if (!res.ok) throw new Error("unreachable");
      const firstFootnoteId = res.result.createdIds[0];
      expect(res.result.inverseOps).toEqual([
        { op: "footnote.remove", footnoteId: res.result.createdIds[1] },
        { op: "footnote.remove", footnoteId: firstFootnoteId },
      ]);

      const firstRemove = res.result.inverseOps.filter(
        (op): op is Extract<LayoutOp, { op: "footnote.remove" }> =>
          op.op === "footnote.remove" && op.footnoteId === firstFootnoteId,
      );
      const undone = applyLayoutOps(deps, firstRemove, "test", "ag_test");
      expect(undone.ok).toBe(true);
      const remaining = longDocTokens(longDocTfContent(deps), (item) => item.footnoteId);
      expect(remaining).toHaveLength(1);
      expect(remaining[0]?.content).toBe("1");
      expect(deps.element.data.footnotes?.map((f) => f.id)).toEqual([res.result.createdIds[1]]);
    } finally {
      dispose(deps, restoreRectSpy);
    }
  });

  it("anchor.remove keeps pointing crossReferences unresolved and drops the anchor", () => {
    const { deps, restoreRectSpy } = buildLongDocDeps(["본문 문단"]);
    try {
      const anchorRes = applyLayoutOps(
        deps,
        [{ op: "anchor.insert", frameId: "tf1", offset: 4, name: "sec" }],
        "test",
        "ag_test",
      );
      expect(anchorRes.ok).toBe(true);
      const anchorId = anchorRes.ok ? anchorRes.result.createdIds[0] : undefined;
      const xrefRes = applyLayoutOps(
        deps,
        [
          {
            op: "xref.insert",
            frameId: "tf1",
            offset: 5,
            destinationType: "textAnchor",
            targetAnchorId: anchorId,
            formatId: "preset-full-para",
          },
        ],
        "test",
        "ag_test",
      );
      expect(xrefRes.ok).toBe(true);
      const xrefId = xrefRes.ok ? xrefRes.result.createdIds[0] : undefined;
      const anchorRemove = anchorRes.ok ? anchorRes.result.inverseOps : [];
      const undone = applyLayoutOps(deps, anchorRemove, "test", "ag_test");
      expect(undone.ok).toBe(true);
      expect(deps.element.data.textAnchors).toBeUndefined();
      expect(deps.element.data.crossReferences?.length).toBe(1);
      expect(deps.element.data.crossReferences?.[0]?.id).toBe(xrefId);
      expect(deps.element.data.crossReferences?.[0]?.targetAnchorId).toBe(anchorId);
      expect(longDocTokens(longDocTfContent(deps), (item) => item.textAnchorId)).toHaveLength(0);
      expect(longDocTokens(longDocTfContent(deps), (item) => item.crossReferenceId)).toHaveLength(1);
    } finally {
      dispose(deps, restoreRectSpy);
    }
  });

  it("note.convert re-submits the opposite direction and footnotes come back", () => {
    const { deps, restoreRectSpy } = buildLongDocDeps(["본문 문단"]);
    try {
      const insertRes = applyLayoutOps(
        deps,
        [{ op: "footnote.insert", frameId: "tf1", offset: 4, content: "각주" }],
        "test",
        "ag_test",
      );
      expect(insertRes.ok).toBe(true);
      expect(insertRes.ok ? insertRes.result.inverseOps : []).toEqual([
        { op: "footnote.remove", footnoteId: insertRes.ok ? insertRes.result.createdIds[0] : "" },
      ]);

      const convertRes = applyLayoutOps(
        deps,
        [{ op: "note.convert", direction: "footnotesToEndnotes" }],
        "test",
        "ag_test",
      );
      expect(convertRes.ok).toBe(true);
      if (!convertRes.ok) throw new Error("unreachable");
      expect(convertRes.result.inverseOps).toEqual([{ op: "note.convert", direction: "endnotesToFootnotes" }]);
      expect(deps.element.data.footnotes?.length ?? 0).toBe(0);

      const undone = applyLayoutOps(deps, convertRes.result.inverseOps, "test", "ag_test");
      expect(undone.ok).toBe(true);
      expect(deps.element.data.footnotes?.length).toBe(1);
      expect(longDocTokens(longDocTfContent(deps), (item) => item.footnoteId)).toHaveLength(1);
      expect(deps.element.data.endnotes).toBeUndefined();
    } finally {
      dispose(deps, restoreRectSpy);
    }
  });

  it("footnote.setContent and endnote.setContent replace note bodies in one commit", () => {
    const { deps, restoreRectSpy } = buildLongDocDeps(["본문 문단"]);
    try {
      const insertRes = applyLayoutOps(
        deps,
        [{ op: "footnote.insert", frameId: "tf1", offset: 4, content: "각주원본" }],
        "test",
        "ag_test",
      );
      expect(insertRes.ok).toBe(true);
      const fnId = insertRes.ok ? (insertRes.result.createdIds[0] ?? "") : "";

      const setRes = applyLayoutOps(
        deps,
        [{ op: "footnote.setContent", footnoteId: fnId, content: "각주수정" }],
        "test",
        "ag_test",
      );
      expect(setRes.ok).toBe(true);
      expect(deps.element.data.footnotes?.find((f) => f.id === fnId)?.content).toBe("각주수정");
      if (setRes.ok) {
        expect(setRes.result.inverseOps).toEqual([
          { op: "footnote.setContent", footnoteId: fnId, content: "각주원본" },
        ]);
      }

      // 배치 [footnote.insert, footnote.setContent]의 inverseOps는 역순이어야 한다 (unshift)
      const batchRes = applyLayoutOps(
        deps,
        [
          { op: "footnote.insert", frameId: "tf1", offset: 0, content: "초기" },
          { op: "footnote.setContent", footnoteId: fnId, content: "배치수정" },
        ],
        "test",
        "ag_test",
      );
      expect(batchRes.ok).toBe(true);
      if (batchRes.ok) {
        expect(batchRes.result.inverseOps.map((o) => o.op)).toEqual([
          "footnote.setContent",
          "footnote.remove",
        ]);
        const undoRes = applyLayoutOps(deps, batchRes.result.inverseOps, "test", "ag_undo");
        expect(undoRes.ok).toBe(true);
        expect(deps.element.data.footnotes?.find((f) => f.id === fnId)?.content).toBe("각주수정");
      }

      // 리치 문단이 있는 각주는 inverseOps 대신 스냅샷 롤백 경고를 기록한다
      const richFn = deps.element.data.footnotes?.find((f) => f.id === fnId);
      if (richFn) {
        richFn.paragraphs = [{ paragraphStyle: { textAlign: "center" } }];
      }
      const richSetRes = applyLayoutOps(
        deps,
        [{ op: "footnote.setContent", footnoteId: fnId, content: "단순화" }],
        "test",
        "ag_test",
      );
      expect(richSetRes.ok).toBe(true);
      if (richSetRes.ok) {
        expect(richSetRes.result.inverseOps).toEqual([]);
        expect(richSetRes.result.warnings.some((w) => w.includes("snapshot"))).toBe(true);
      }

      const enRes = applyLayoutOps(
        deps,
        [{ op: "endnote.insert", frameId: "tf1", offset: 5, content: "미주원본" }],
        "test",
        "ag_test",
      );
      expect(enRes.ok).toBe(true);
      const enId = enRes.ok ? (enRes.result.createdIds[0] ?? "") : "";
      const enSet = applyLayoutOps(
        deps,
        [{ op: "endnote.setContent", endnoteId: enId, content: "미주수정" }],
        "test",
        "ag_test",
      );
      expect(enSet.ok).toBe(true);
      if (enSet.ok) {
        expect(enSet.result.inverseOps).toEqual([
          { op: "endnote.setContent", endnoteId: enId, content: "미주원본" },
        ]);
      }
      expect(deps.element.data.endnotes?.find((e) => e.id === enId)?.content).toBe("미주수정");
      const enStory = deps.element.data.stories?.find((s) => s.role === "endnote");
      const enPlain =
        typeof enStory?.content === "string"
          ? enStory.content
          : (enStory?.content ?? [])
              .map((item) => (typeof item === "string" ? item : item.content))
              .join("");
      expect(enPlain).toContain("미주수정");

      if (enStory !== undefined && enStory.textFrameIds?.[0] !== undefined) {
        const focusedDeps = { ...deps, focusedTextFrameId: enStory.textFrameIds[0] };
        const blockedSet = applyLayoutOps(
          focusedDeps,
          [{ op: "endnote.setContent", endnoteId: enId, content: "충돌" }],
          "test",
          "ag_test",
        );
        expect(blockedSet.ok).toBe(false);
        if (!blockedSet.ok) expect(blockedSet.code).toBe(ErrorCode.TEXT_FOCUSED);

        const blockedRemove = applyLayoutOps(
          focusedDeps,
          [{ op: "endnote.remove", endnoteId: enId }],
          "test",
          "ag_test",
        );
        expect(blockedRemove.ok).toBe(false);
        if (!blockedRemove.ok) expect(blockedRemove.code).toBe(ErrorCode.TEXT_FOCUSED);

        const blockedConvert = applyLayoutOps(
          focusedDeps,
          [{ op: "note.convert", direction: "endnotesToFootnotes" }],
          "test",
          "ag_test",
        );
        expect(blockedConvert.ok).toBe(false);
        if (!blockedConvert.ok) expect(blockedConvert.code).toBe(ErrorCode.TEXT_FOCUSED);
      }
    } finally {
      dispose(deps, restoreRectSpy);
    }
  });

  it("index.removeMarker drops the marker and token; toc.deleteStyle and xref.deleteFormat remove their registries", () => {
    const { deps, restoreRectSpy } = buildLongDocDeps(["본문 문단"]);
    try {
      const markerRes = applyLayoutOps(
        deps,
        [
          {
            op: "index.addMarker",
            frameId: "tf1",
            offset: 2,
            topicId: "topic-1",
            levels: ["항목1"],
            pageRangeType: "currentPage",
          },
        ],
        "test",
        "ag_test",
      );
      expect(markerRes.ok).toBe(true);
      if (!markerRes.ok) throw new Error("unreachable");
      const markerId = markerRes.result.createdIds[0] ?? "";
      expect(markerRes.result.inverseOps).toContainEqual({ op: "index.removeMarker", markerId });
      expect(markerRes.result.warnings.join(" ")).toContain(
        "index.addMarker inverse removes only the marker; a topic supplied via levels remains",
      );
      const undone = applyLayoutOps(deps, [{ op: "index.removeMarker", markerId }], "test", "ag_test");
      expect(undone.ok).toBe(true);
      expect(deps.element.data.indexMarkers).toBeUndefined();
      expect(deps.element.data.indexTopics?.some((t) => t.id === "topic-1")).toBe(true);
      expect(longDocTokens(longDocTfContent(deps), (item) => item.indexMarkerIds?.join(","))).toHaveLength(0);

      const root = deps.element;
      root.data = {
        ...structuredClone(root.data),
        tocStyles: [
          {
            id: "toc-s",
            name: "기본 목차",
            title: "목차",
            entries: [{ sourceStyleName: "H1", level: 1 }],
          },
        ],
        crossReferenceFormats: [
          { id: "fmt-1", name: "사용자 형식", buildingBlocks: [{ type: "paraText" }] },
        ] as DocumentData["crossReferenceFormats"],
      };
      root.layout();

      const tocDel = applyLayoutOps(deps, [{ op: "toc.deleteStyle", tocStyleId: "toc-s" }], "test", "ag_test");
      expect(tocDel.ok).toBe(true);
      expect(deps.element.data.tocStyles?.some((s) => s.id === "toc-s")).not.toBe(true);

      const fmtDel = applyLayoutOps(deps, [{ op: "xref.deleteFormat", formatId: "fmt-1" }], "test", "ag_test");
      expect(fmtDel.ok).toBe(true);
      expect(deps.element.data.crossReferenceFormats?.some((f) => f.id === "fmt-1")).not.toBe(true);
    } finally {
      dispose(deps, restoreRectSpy);
    }
  });

  it("preflight rejects removal ops whose target does not exist", () => {
    const { deps, restoreRectSpy } = buildLongDocDeps(["본문 문단"]);
    try {
      const res = applyLayoutOps(
        deps,
        [{ op: "anchor.remove", anchorId: "missing" }],
        "test",
        "ag_test",
      );
      expect(res.ok).toBe(false);
      expect(res.ok === false ? res.code : undefined).toBe(ErrorCode.OP_INVALID);
      expect(res.ok === false ? res.message : "").toBe("Unknown text anchor: missing");

      const resFootnote = applyLayoutOps(
        deps,
        [{ op: "footnote.remove", footnoteId: "missing" }],
        "test",
        "ag_test",
      );
      expect(resFootnote.ok).toBe(false);
      expect(resFootnote.ok === false ? resFootnote.message : "").toBe("Unknown footnote: missing");
    } finally {
      dispose(deps, restoreRectSpy);
    }
  });

  it("rejects footnote.setContent, footnote.remove, and note.convert with TEXT_FOCUSED when focusedNoteId is active", () => {
    const { deps, restoreRectSpy } = buildLongDocDeps(["본문 문단"]);
    try {
      const ins = applyLayoutOps(
        deps,
        [{ op: "footnote.insert", frameId: "tf1", offset: 4, content: "초기 각주" }],
        "test",
        "ag_test",
      );
      expect(ins.ok).toBe(true);
      const fnId = ins.ok ? ins.result.createdIds[0] : undefined;
      expect(fnId).toBeDefined();
      if (fnId === undefined) return;

      deps.focusedNoteId = fnId;

      const setContentRes = applyLayoutOps(
        deps,
        [{ op: "footnote.setContent", footnoteId: fnId, content: "덮어쓰기" }],
        "test",
        "ag_test",
      );
      expect(setContentRes.ok).toBe(false);
      expect(setContentRes.ok === false ? setContentRes.code : undefined).toBe(ErrorCode.TEXT_FOCUSED);

      const removeRes = applyLayoutOps(
        deps,
        [{ op: "footnote.remove", footnoteId: fnId }],
        "test",
        "ag_test",
      );
      expect(removeRes.ok).toBe(false);
      expect(removeRes.ok === false ? removeRes.code : undefined).toBe(ErrorCode.TEXT_FOCUSED);

      const convertRes = applyLayoutOps(
        deps,
        [{ op: "note.convert", direction: "footnotesToEndnotes" }],
        "test",
        "ag_test",
      );
      expect(convertRes.ok).toBe(false);
      expect(convertRes.ok === false ? convertRes.code : undefined).toBe(ErrorCode.TEXT_FOCUSED);
    } finally {
      dispose(deps, restoreRectSpy);
    }
  });

  it("aborts with OP_INVALID when toc.setStyle or index.generate fails", () => {
    const { deps, restoreRectSpy } = buildLongDocDeps(["본문 문단"]);
    try {
      vi.spyOn(deps.manager, "upsertTocStyle").mockReturnValue(false);
      const tocRes = applyLayoutOps(
        deps,
        [{ op: "toc.setStyle", id: "toc-fail", name: "Fail", title: "목차", entries: [] }],
        "test",
        "ag_test",
      );
      expect(tocRes.ok).toBe(false);
      expect(tocRes.ok === false ? tocRes.code : undefined).toBe(ErrorCode.OP_INVALID);

      vi.spyOn(deps.manager, "generateIndex").mockReturnValue(null);
      const idxRes = applyLayoutOps(
        deps,
        [
          {
            op: "index.generate",
            title: "색인",
            format: "run-in",
            includeSectionHeadings: false,
            targetFrameId: "f-missing",
          },
        ],
        "test",
        "ag_test",
      );
      expect(idxRes.ok).toBe(false);
      expect(idxRes.ok === false ? idxRes.code : undefined).toBe(ErrorCode.OP_INVALID);
    } finally {
      dispose(deps, restoreRectSpy);
    }
  });

  it("toc.setStyle forwards InDesign-parity fields (numberedParagraphs / entryStyle / runIn) to upsertTocStyle", () => {
    const rectSpy = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockReturnValue({
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        right: 378,
        bottom: 378,
        width: 378,
        height: 378,
        toJSON: () => ({}),
      } as DOMRect);
    const root = new LayoutDocumentElement();
    root.data = {
      width: 210,
      height: 297,
      columns: 1,
      gap: 0,
      paragraphStyle: {},
      textStyle: {},
      styles: [{ name: "H1", textStyle: { fontSize: 6 } }],
      pages: [
        {
          id: "page-1",
          pageNumber: 1,
          width: 210,
          height: 297,
          columns: 1,
          gap: 0,
          paragraphStyle: {},
          textStyle: {},
          children: [],
        },
      ],
    };
    document.body.appendChild(root);
    const deps: ApplyOpsDeps = {
      element: root,
      manager: root.editManager,
      pushSnapshot: vi.fn((): string | null => "h-1"),
      isRestoring: (): boolean => false,
      focusedTextFrameId: null,
      revision: 5,
      getRevision: (): number => 5,
      ensureMounted: vi.fn(),
    };
    try {
      const res = applyLayoutOps(
        deps,
        [
          {
            op: "toc.setStyle",
            id: "toc-1",
            name: "목차",
            title: "목차",
            entries: [{ sourceStyleName: "H1", level: 1, entryStyle: { type: "sameAsSource" } }],
            numberedParagraphs: "includeNumbersOnly",
            runIn: true,
            includeBookDocuments: true,
          },
        ],
        "test",
        "ag_test",
      );
      expect(res.ok).toBe(true);
      const saved = deps.element.data.tocStyles?.find((s) => s.id === "toc-1");
      expect(saved?.numberedParagraphs).toBe("includeNumbersOnly");
      expect(saved?.entries[0]?.entryStyle).toEqual({ type: "sameAsSource" });
      expect(saved?.runIn).toBe(true);
      expect(saved?.includeBookDocuments).toBe(true);
    } finally {
      root.remove();
      rectSpy.mockRestore();
    }
  });

  it("toc.setStyle inverse canonicalizes a legacy prior style so it survives the op schema round trip", () => {
    const rectSpy = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      right: 378,
      bottom: 378,
      width: 378,
      height: 378,
      toJSON: () => ({}),
    } as DOMRect);
    const root = new LayoutDocumentElement();
    root.data = {
      width: 210,
      height: 297,
      columns: 1,
      gap: 0,
      paragraphStyle: {},
      textStyle: {},
      styles: [{ name: "H1", textStyle: { fontSize: 6 } }],
      pages: [
        {
          id: "page-1",
          pageNumber: 1,
          width: 210,
          height: 297,
          columns: 1,
          gap: 0,
          paragraphStyle: {},
          textStyle: {},
          children: [],
        },
      ],
      tocStyles: [
        {
          id: "toc-legacy",
          name: "목차",
          title: "목차",
          includeListNumbering: false,
          entries: [{ sourceStyleName: "H1", level: 1, entryStyleName: "Toc1" }],
        },
      ],
    };
    document.body.appendChild(root);
    const deps: ApplyOpsDeps = {
      element: root,
      manager: root.editManager,
      pushSnapshot: vi.fn((): string | null => "h-1"),
      isRestoring: (): boolean => false,
      focusedTextFrameId: null,
      revision: 5,
      getRevision: (): number => 5,
      ensureMounted: vi.fn(),
    };
    try {
      const res = applyLayoutOps(
        deps,
        [
          {
            op: "toc.setStyle",
            id: "toc-legacy",
            name: "목차",
            title: "개정 목차",
            entries: [{ sourceStyleName: "H1", level: 1 }],
          },
        ],
        "test",
        "ag_toc_legacy",
      );
      expect(res.ok).toBe(true);
      if (!res.ok) throw new Error("unreachable");
      const inverse = res.result.inverseOps[0];
      expect(inverse).toMatchObject({
        op: "toc.setStyle",
        id: "toc-legacy",
        title: "목차",
        numberedParagraphs: "excludeNumbers",
        entries: [{ sourceStyleName: "H1", level: 1, entryStyle: { type: "named", styleName: "Toc1" } }],
      });
      expect(JSON.stringify(inverse)).not.toMatch(/entryStyleName|includeListNumbering/);

      const reparsed = TocSetStyleOpSchema.safeParse(inverse);
      expect(reparsed.success).toBe(true);
      if (!reparsed.success) throw new Error("unreachable");
      expect(reparsed.data.numberedParagraphs).toBe("excludeNumbers");
      expect(reparsed.data.entries[0]?.entryStyle).toEqual({ type: "named", styleName: "Toc1" });

      const rollback = applyLayoutOps(deps, res.result.inverseOps, "test", "ag_toc_legacy");
      expect(rollback.ok).toBe(true);
      expect(deps.element.data.tocStyles?.find((s) => s.id === "toc-legacy")).toMatchObject({
        title: "목차",
        numberedParagraphs: "excludeNumbers",
        entries: [{ sourceStyleName: "H1", level: 1, entryStyle: { type: "named", styleName: "Toc1" } }],
      });
    } finally {
      root.remove();
      rectSpy.mockRestore();
    }
  });
});

describe("applyLayoutOps — page.add", () => {
  const makeAddPage = (id: string, pageNumber?: number, overrides: Partial<PageData> = {}): PageData => ({
    id,
    ...(pageNumber !== undefined && { pageNumber }),
    width: 210,
    height: 297,
    paddingTop: 10,
    paddingRight: 10,
    paddingBottom: 10,
    paddingLeft: 10,
    columns: 2,
    gap: 5,
    paragraphStyle: {},
    textStyle: {},
    children: [],
    ...overrides,
  });

  const makeAddMaster = (
    id: string,
    prefix: string,
    slot: Partial<PageData>,
  ): MasterPageData => ({
    id,
    prefix,
    name: `마스터 ${prefix}`,
    pages: [{ ...makeAddPage(`${id}-slot`), ...slot }],
  });

  const buildPageAddDeps = (options: {
    pages?: PageData[];
    masters?: MasterPageData[];
    defaultMasterId?: string;
    spreadPages?: number;
    activePageId?: string | null;
  } = {}): ApplyOpsDeps => {
    const root = new LayoutDocumentElement();
    const data: DocumentData = {
      width: 210,
      height: 297,
      columns: 2,
      gap: 5,
      paddingTop: 10,
      paddingRight: 10,
      paddingBottom: 10,
      paddingLeft: 10,
      bleedTop: 3,
      bleedRight: 3,
      bleedBottom: 3,
      bleedLeft: 3,
      paragraphStyle: { textAlign: "justify" },
      textStyle: { fontSize: 10 },
      ...(options.spreadPages !== undefined && { spreadPages: options.spreadPages }),
      ...(options.masters !== undefined && { masters: options.masters }),
      ...(options.defaultMasterId !== undefined && { defaultMasterId: options.defaultMasterId }),
      styles: [{ name: "body", textStyle: { fontSize: 12 } }],
      pages: options.pages ?? [makeAddPage("page-1", 1)],
    };
    root.data = data;
    const page = root.querySelector("x-layout-page") as LayoutPageElement;
    return {
      element: root,
      manager: new EditManager(page),
      pushSnapshot: vi.fn((): string | null => "h-add"),
      isRestoring: (): boolean => false,
      focusedTextFrameId: null,
      revision: 5,
      getRevision: (): number => 6,
      ensureMounted: vi.fn(),
      getActivePageId: () => (options.activePageId === undefined ? "page-1" : options.activePageId),
    };
  };

  const pagesOf = (deps: ApplyOpsDeps): PageData[] => deps.element.items.map((page) => page.data);

  const createdOf = (deps: ApplyOpsDeps, createdIds: string[]): PageData | undefined =>
    pagesOf(deps).find((p) => p.id === createdIds[0]);

  it("adds 1 auto page after the active page and reports the created id", () => {
    const deps = buildPageAddDeps();
    const outcome = applyLayoutOps(deps, [{ op: "page.add" }], "면 추가", "ag_test");
    expect(outcome).toMatchObject({ ok: true });
    if (!outcome.ok) return;
    expect(outcome.result.createdIds).toHaveLength(1);
    expect(outcome.result.appliedOps).toBe(1);
    expect(outcome.result.warnings.join(" ")).toContain("page.add has no inverse op");
    expect(deps.pushSnapshot).toHaveBeenCalledTimes(1);
    expect(deps.pushSnapshot).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ actor: "agent:ag_test", label: "AI: 면 추가" }),
    );
    const pages = pagesOf(deps);
    expect(pages).toHaveLength(2);
    expect(pages[0]?.id).toBe("page-1");
    const created = createdOf(deps, outcome.result.createdIds);
    expect(created).toBeDefined();
    expect("pageNumber" in (created ?? {})).toBe(false);
    expect(created?.width).toBe(210);
    expect(created?.paddingLeft).toBe(10);
    expect(created?.bleedTop).toBe(3);
  });

  it("adds 3 pages in one batch with a single snapshot", () => {
    const deps = buildPageAddDeps();
    const outcome = applyLayoutOps(deps, [{ op: "page.add", count: 3 }], "3면 추가", "ag_test");
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.result.createdIds).toHaveLength(3);
    expect(outcome.result.appliedOps).toBe(1);
    expect(deps.pushSnapshot).toHaveBeenCalledTimes(1);
    const pages = pagesOf(deps);
    expect(pages).toHaveLength(4);
    expect(pages.slice(1).every((p) => !("pageNumber" in p))).toBe(true);
  });

  it("inserts an explicit pageNumber at its number-sorted position and ignores position", () => {
    const deps = buildPageAddDeps({
      pages: [
        makeAddPage("page-1", 1),
        makeAddPage("page-2", 2),
        makeAddPage("page-3", 3),
        makeAddPage("page-5", 5),
      ],
    });
    const outcome = applyLayoutOps(
      deps,
      [{ op: "page.add", pageNumber: 4, position: "end" }],
      "4면 삽입",
      "ag_test",
    );
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    const pages = pagesOf(deps);
    expect(pages).toHaveLength(5);
    expect(pages[3]?.id).toBe(outcome.result.createdIds[0]);
    expect(pages[3]?.pageNumber).toBe(4);
  });

  it("rejects an unknown anchorPageId in preflight without mutating the document", () => {
    const deps = buildPageAddDeps();
    const before = pagesOf(deps).length;
    const outcome = applyLayoutOps(
      deps,
      [{ op: "page.add", anchorPageId: "missing" }],
      "잘못된 앵커",
      "ag_test",
    );
    expect(outcome).toMatchObject({ ok: false, code: ErrorCode.OP_INVALID });
    expect(pagesOf(deps).length).toBe(before);
    expect(deps.pushSnapshot).not.toHaveBeenCalled();
  });

  it("applies an explicit masterId overriding the active page's master and mirrors asymmetric spread margins", () => {
    const otherMaster = makeAddMaster("m-other", "O", {
      width: 180,
      height: 260,
      paddingLeft: 8,
      paddingRight: 8,
      columns: [164],
      gap: 5,
    });
    const master = makeAddMaster("m-1", "A", {
      width: 210,
      height: 297,
      paddingLeft: 24,
      paddingRight: 12,
      columns: [174],
      gap: 5,
    });
    const deps = buildPageAddDeps({
      masters: [otherMaster, master],
      pages: [makeAddPage("page-1", 1, { masterId: "m-other" })],
      spreadPages: 2,
    });
    const outcome = applyLayoutOps(
      deps,
      [{ op: "page.add", masterId: "m-1" }],
      "마스터 면 추가",
      "ag_test",
    );
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    const created = createdOf(deps, outcome.result.createdIds);
    // 명시 op.masterId가 활성 면의 m-other를 덮어써야 한다.
    expect(created?.masterId).toBe("m-1");
    expect(created?.width).toBe(210);
    // page-1(오른면) 뒤 → 2면(왼면): 단일 슬롯(L=24, R=12)이 좌우 미러링(L=12, R=24)되어야 한다.
    expect(created?.paddingLeft).toBe(12);
    expect(created?.paddingRight).toBe(24);
  });

  it("rejects an unknown masterId in preflight without mutating the document", () => {
    const deps = buildPageAddDeps();
    const before = pagesOf(deps).length;
    const outcome = applyLayoutOps(
      deps,
      [{ op: "page.add", masterId: "missing-master" }],
      "없는 마스터",
      "ag_test",
    );
    expect(outcome).toMatchObject({ ok: false, code: ErrorCode.OP_INVALID });
    expect(pagesOf(deps).length).toBe(before);
    expect(deps.pushSnapshot).not.toHaveBeenCalled();
  });

  it("records explicit pageNumber and sectionName on the first page only, while styleName applies to all added pages", () => {
    const deps = buildPageAddDeps();
    const outcome = applyLayoutOps(
      deps,
      [{ op: "page.add", count: 3, pageNumber: 5, sectionName: "제3장", styleName: "body" }],
      "3면 명시 추가",
      "ag_test",
    );
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    const pages = pagesOf(deps);
    expect(pages).toHaveLength(4);
    expect(pages[1]?.pageNumber).toBe(5);
    expect(pages[1]?.sectionName).toBe("제3장");
    expect(pages[1]?.styleName).toBe("body");
    expect("pageNumber" in (pages[2] ?? {})).toBe(false);
    expect("sectionName" in (pages[2] ?? {})).toBe(false);
    expect(pages[2]?.styleName).toBe("body");
    expect("pageNumber" in (pages[3] ?? {})).toBe(false);
    expect("sectionName" in (pages[3] ?? {})).toBe(false);
    expect(pages[3]?.styleName).toBe("body");
  });

  it("supports before-active, start, and end positions and null activePage fallback", () => {
    const basePages = [makeAddPage("page-1", 1), makeAddPage("page-2", 2)];

    const beforeDeps = buildPageAddDeps({ pages: basePages, activePageId: "page-2" });
    const beforeRes = applyLayoutOps(beforeDeps, [{ op: "page.add", position: "before-active" }], "앞 추가", "ag_test");
    expect(beforeRes.ok).toBe(true);
    if (!beforeRes.ok) return;
    expect(pagesOf(beforeDeps).map((p) => p.id)).toEqual(["page-1", beforeRes.result.createdIds[0], "page-2"]);

    const startDeps = buildPageAddDeps({ pages: basePages, activePageId: "page-2" });
    const startRes = applyLayoutOps(startDeps, [{ op: "page.add", position: "start" }], "처음 추가", "ag_test");
    expect(startRes.ok).toBe(true);
    if (!startRes.ok) return;
    expect(pagesOf(startDeps).map((p) => p.id)).toEqual([startRes.result.createdIds[0], "page-1", "page-2"]);

    const nullAnchorDeps = buildPageAddDeps({ pages: basePages, activePageId: null });
    const nullRes = applyLayoutOps(nullAnchorDeps, [{ op: "page.add", position: "after-active" }], "끝 폴백", "ag_test");
    expect(nullRes.ok).toBe(true);
    if (!nullRes.ok) return;
    expect(pagesOf(nullAnchorDeps).map((p) => p.id)).toEqual(["page-1", "page-2", nullRes.result.createdIds[0]]);
  });

  it("derives geometry from the exact landing slot for non-after-active positions (multi-slot master)", () => {
    // 2슬롯 마스터: 슬롯 0(왼면, width 180) / 슬롯 1(오른면, width 210).
    // spread=2 유효 번호: 1·3·… → 슬롯 1, 2·4·… → 슬롯 0.
    const multi = makeAddMaster("m-multi", "M", { width: 180, height: 260, paddingLeft: 24, paddingRight: 12, columns: [144], gap: 5 });
    multi.pages = [
      multi.pages[0]!,
      makeAddPage("m-multi-slot1", undefined, { width: 210, height: 297, paddingLeft: 12, paddingRight: 24, columns: [174], gap: 5 }),
    ];

    // start: 착지 유효 번호 1 → 오른면 슬롯(1) → width 210
    const startDeps = buildPageAddDeps({
      masters: [multi],
      defaultMasterId: "m-multi",
      spreadPages: 2,
      pages: [makeAddPage("page-1", 1, { masterId: "m-multi" })],
      activePageId: "page-1",
    });
    const startRes = applyLayoutOps(startDeps, [{ op: "page.add", position: "start" }], "처음 추가", "ag_test");
    expect(startRes.ok).toBe(true);
    if (!startRes.ok) return;
    const startCreated = createdOf(startDeps, startRes.result.createdIds);
    expect(startCreated?.width).toBe(210);
    expect(startCreated?.paddingLeft).toBe(12);
    expect(startCreated?.paddingRight).toBe(24);

    // end: 착지 유효 번호 2 → 왼면 슬롯(0) → width 180
    const endDeps = buildPageAddDeps({
      masters: [multi],
      defaultMasterId: "m-multi",
      spreadPages: 2,
      pages: [makeAddPage("page-1", 1, { masterId: "m-multi" })],
      activePageId: "page-1",
    });
    const endRes = applyLayoutOps(endDeps, [{ op: "page.add", position: "end" }], "끝 추가", "ag_test");
    expect(endRes.ok).toBe(true);
    if (!endRes.ok) return;
    const endCreated = createdOf(endDeps, endRes.result.createdIds);
    expect(endCreated?.width).toBe(180);
    expect(endCreated?.paddingLeft).toBe(24);
    expect(endCreated?.paddingRight).toBe(12);
  });

  it("rolls back the entire batch if a later op fails after page.add", () => {
    const deps = buildPageAddDeps();
    const outcome = applyLayoutOps(
      deps,
      [
        { op: "page.add", count: 2 },
        { op: "page.setSection", pageId: "non-existent", sectionName: "실패" },
      ],
      "실패 배치",
      "ag_test",
    );
    expect(outcome.ok).toBe(false);
    expect(pagesOf(deps).map((p) => p.id)).toEqual(["page-1"]);
    expect(deps.pushSnapshot).not.toHaveBeenCalled();
  });

  it("inherits the active page's master when masterId is omitted", () => {
    const masterA = makeAddMaster("m-a", "A", {
      width: 180,
      height: 260,
      columns: [170],
      gap: 5,
    });
    const masterB = makeAddMaster("m-b", "B", {
      width: 210,
      height: 297,
      paddingLeft: 12,
      paddingRight: 12,
      columns: [186],
      gap: 5,
    });
    const deps = buildPageAddDeps({
      masters: [masterA, masterB],
      defaultMasterId: "m-a",
      pages: [makeAddPage("page-1", 1, { masterId: "m-b" })],
      activePageId: "page-1",
    });
    const outcome = applyLayoutOps(deps, [{ op: "page.add" }], "면 추가", "ag_test");
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    const created = createdOf(deps, outcome.result.createdIds);
    expect(created?.masterId).toBe("m-b");
    expect(created?.width).toBe(210);
  });

  it("rejects an unknown styleName and accepts an existing one", () => {
    const deps = buildPageAddDeps();
    const bad = applyLayoutOps(
      deps,
      [{ op: "page.add", styleName: "missing-style" }],
      "스타일 추가",
      "ag_test",
    );
    expect(bad).toMatchObject({ ok: false, code: ErrorCode.OP_INVALID });
    const ok = applyLayoutOps(
      deps,
      [{ op: "page.add", styleName: "body", sectionName: "제2장" }],
      "스타일 추가",
      "ag_test",
    );
    expect(ok.ok).toBe(true);
    if (!ok.ok) return;
    const created = createdOf(deps, ok.result.createdIds);
    expect(created?.styleName).toBe("body");
    expect(created?.sectionName).toBe("제2장");
  });
});
