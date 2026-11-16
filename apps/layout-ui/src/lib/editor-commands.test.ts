import { describe, expect, it, vi } from "vitest";
import { applyLayoutOps, type ApplyOpsDeps } from "./editor-commands";
import {
  EditManager,
  LayoutDocumentElement,
  LayoutFrameElement,
  LayoutPageElement,
  LayoutTableElement,
  LayoutTextFrameElement,
  type DocumentData,
  type FrameData,
  type LockupData,
  type TableData,
} from "layout-element";
import { ErrorCode } from "@publix/core";
import type { LayoutOp } from "@publix/dto";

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
