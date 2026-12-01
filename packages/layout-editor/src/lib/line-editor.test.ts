import { describe, expect, it, vi } from "vitest";
import { deriveContentType } from "../components/pane/frame-tree-model";
import { colorHairlineStrokeRule, colorMissingSwatchRule } from "./preflight/rules/color-rules";
import { frameEmptyContainerRule } from "./preflight/rules/image-rules";
import type { PreflightEvaluationContext } from "./preflight/preflight-types";
import { applyLayoutOps, type ApplyOpsDeps } from "./editor-commands";
import {
  EditManager,
  LayoutDocumentElement,
  LayoutFrameElement,
  LayoutPageElement,
  type FrameData,
} from "layout-element";

const makePreflightContext = (frames: FrameData[]): PreflightEvaluationContext =>
  ({
    documentData: {
      width: 210,
      height: 297,
      columns: 3,
      gap: 5,
      paragraphStyle: {},
      textStyle: {},
      pages: [],
    },
    profile: "dtp",
    thresholds: {
      minEffectiveDpi: 150,
      maxTacPct: 300,
      minStrokeWidthMm: 0.088,
      minFontSizePt: 5,
      bleedSafetyMm: 3,
      emptyTextMaxChars: 0,
    },
    pages: [],
    frames: frames.map((frameData, idx) => ({
      pageId: "p1",
      pageNumber: 1,
      pageIndex: 0,
      frameData,
      parentFrameId: null,
      depth: 0,
      effectivelyVisible: true,
      isMasterProjected: false,
      selectableFrameId: frameData.id ?? `f-${idx}`,
    })),
    registeredColors: { black: { c: 0, m: 0, y: 0, k: 255 } },
    fonts: new Set<string>(),
    stylesByName: new Map(),
    storyByTextFrameId: new Map(),
    pageModels: new Map(),
  }) as unknown as PreflightEvaluationContext;

describe("line-editor core (frame-tree & preflight)", () => {
  it("deriveContentType returns 'line' for shape === 'line'", () => {
    const lineFrame: FrameData = {
      id: "l1",
      type: "frame",
      shape: "line",
      position: "absolute",
      left: 10,
      top: 10,
      width: 50,
      height: 0.3,
    };
    expect(deriveContentType(lineFrame)).toBe("line");
  });

  it("preflight detects hairline stroke and missing swatch on lines, and skips frame-empty-container", () => {
    const lineHairlineBadSwatch: FrameData = {
      id: "l-bad",
      type: "frame",
      shape: "line",
      position: "absolute",
      left: 10,
      top: 10,
      width: 50,
      height: 0.05,
      lineStyle: { strokeWidth: 0.05, strokeColor: "unknown-swatch" },
    };

    const ctx = makePreflightContext([lineHairlineBadSwatch]);
    const hairlineIssues = colorHairlineStrokeRule.evaluate(ctx);
    const swatchIssues = colorMissingSwatchRule.evaluate(ctx);
    const emptyIssues = frameEmptyContainerRule.evaluate(ctx);

    expect(hairlineIssues).toHaveLength(1);
    expect(swatchIssues).toHaveLength(1);
    expect(emptyIssues).toHaveLength(0);
  });

  it("editor-commands creates line via endpoints, updates lineStyle, and restores via inverseOps", () => {
    const root = new LayoutDocumentElement();
    root.data = {
      width: 210,
      height: 297,
      columns: 2,
      gap: 5,
      paragraphStyle: {},
      textStyle: {},
      pages: [
        {
          id: "page-1",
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
    const page = root.querySelector("x-layout-page") as LayoutPageElement;
    let rev = 1;
    const deps: ApplyOpsDeps = {
      element: root,
      manager: new EditManager(page),
      pushSnapshot: vi.fn((): string | null => "h-1"),
      isRestoring: (): boolean => false,
      focusedTextFrameId: null,
      revision: rev,
      getRevision: (): number => rev,
      ensureMounted: vi.fn(),
    };

    const createOutcome = applyLayoutOps(
      deps,
      [
        {
          op: "frame.create",
          parentId: "page-1",
          type: "line",
          endpoints: { x1: 10, y1: 20, x2: 50, y2: 60 },
          lineStyle: { strokeWidth: 0.5, endArrow: "triangle" },
        },
      ],
      "test",
      "ag_line",
    );
    expect(createOutcome.ok).toBe(true);
    if (!createOutcome.ok) return;
    expect(createOutcome.result.createdIds).toHaveLength(1);

    const createdId = createOutcome.result.createdIds[0]!;
    const lineEl = Array.from(page.children).find((el) => el.id === createdId) as LayoutFrameElement | undefined;
    expect(lineEl).toBeDefined();
    expect(lineEl!.shape).toBe("line");
    expect(lineEl!.position).toBe("absolute");
    expect(lineEl!.rotation).toBeCloseTo(45, 2);
    expect(lineEl!.lineStyle?.strokeWidth).toBe(0.5);
    expect(lineEl!.lineStyle?.endArrow).toBe("triangle");

    rev += 1;
    deps.revision = rev;
    const updateOutcome = applyLayoutOps(
      deps,
      [
        {
          op: "frame.setProps",
          id: createdId,
          lineStyle: { strokeColor: "red", strokeStyle: "dashed", arrowScale: 2 },
        },
      ],
      "test",
      "ag_line",
    );
    expect(updateOutcome.ok).toBe(true);
    if (!updateOutcome.ok) return;
    expect(lineEl!.lineStyle).toEqual({
      strokeWidth: 0.5,
      strokeColor: "red",
      strokeStyle: "dashed",
      endArrow: "triangle",
      arrowScale: 2,
    });

    // Apply inverseOps (Undo rollback) and verify prior state is restored
    rev += 1;
    deps.revision = rev;
    const rollbackOutcome = applyLayoutOps(
      deps,
      updateOutcome.result.inverseOps,
      "test",
      "ag_undo",
    );
    expect(rollbackOutcome).toMatchObject({ ok: true });
    expect(lineEl!.lineStyle).toEqual({
      strokeWidth: 0.5,
      endArrow: "triangle",
    });
  });
});
