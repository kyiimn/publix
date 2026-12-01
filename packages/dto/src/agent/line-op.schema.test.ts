import { describe, expect, it } from "vitest";
import { FrameCreateOpSchema, FrameSetPropsOpSchema } from "./layout-op.schema.js";

describe("line-op.schema", () => {
  it("validates frame.create with type 'line', endpoints, and lineStyle", () => {
    const res = FrameCreateOpSchema.safeParse({
      op: "frame.create",
      parentId: "page-1",
      type: "line",
      endpoints: { x1: 10, y1: 20, x2: 80, y2: 20 },
      lineStyle: {
        strokeWidth: 0.5,
        strokeColor: "black",
        strokeStyle: "dash-dot",
        lineCap: "round",
        startArrow: "circle",
        endArrow: "triangle",
        arrowScale: 1.5,
      },
    });
    expect(res.success).toBe(true);
  });

  it("validates frame.setProps with lineStyle and rejects out-of-range values", () => {
    const valid = FrameSetPropsOpSchema.safeParse({
      op: "frame.setProps",
      id: "line-1",
      shape: "line",
      lineStyle: {
        strokeWidth: 2,
        strokeStyle: "double",
        endArrow: "stealth",
      },
    });
    expect(valid.success).toBe(true);

    const invalidWidth = FrameSetPropsOpSchema.safeParse({
      op: "frame.setProps",
      id: "line-1",
      lineStyle: { strokeWidth: 0 },
    });
    expect(invalidWidth.success).toBe(false);

    const invalidScale = FrameSetPropsOpSchema.safeParse({
      op: "frame.setProps",
      id: "line-1",
      lineStyle: { arrowScale: 10 },
    });
    expect(invalidScale.success).toBe(false);
  });
});
