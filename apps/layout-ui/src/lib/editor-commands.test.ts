import { describe, expect, it, vi } from "vitest";
import { applyLayoutOps, type ApplyOpsDeps } from "./editor-commands";
import {
  EditManager,
  LayoutDocumentElement,
  LayoutFrameElement,
  LayoutPageElement,
  LayoutTextFrameElement,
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
    getLastHistoryId: (): string | null => "h-1",
    focusedTextFrameId: null,
    revision: 5,
    getRevision: (): number => 5,
    ensureMounted: vi.fn(),
  };
  return { deps, textFrame };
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

  it("applies thread.link with force and records the engine warning", () => {
    const { deps } = buildDeps();
    const ops: LayoutOp[] = [{ op: "thread.link", sourceId: "f1", targetId: "tf1", force: true }];
    const outcome = applyLayoutOps(deps, ops, "test", "ag_test");

    expect(outcome.ok).toBe(true);
    if (outcome.ok) {
      expect(outcome.result.warnings.join(" ")).toContain("Thread link rejected");
      expect(outcome.result.appliedOps).toBe(1);
      expect(outcome.result.historyId).toBe("h-1");
    }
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
