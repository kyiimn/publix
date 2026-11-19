import { describe, expect, it } from "vitest";
import {
  buildSpaceScanResult,
  computeFreeSpace,
  toSpaceRect,
  MAX_FREE_RECTS,
  type OccupiedRect,
  type SpaceRect,
} from "./space-scan";

const PAGE: SpaceRect = { x: 0, y: 0, width: 210, height: 297 };

const rectArea = (rect: SpaceRect): number => rect.width * rect.height;

const findRect = (free: SpaceRect[], x: number, y: number): SpaceRect | undefined =>
  free.find((rect) => Math.abs(rect.x - x) < 1e-3 && Math.abs(rect.y - y) < 1e-3);

describe("computeFreeSpace", () => {
  it("returns the whole content rect for an empty page", () => {
    const result = computeFreeSpace(PAGE, []);
    expect(result.free).toEqual([PAGE]);
    expect(result.largestFree).toEqual(PAGE);
    expect(result.truncated).toBe(false);
  });

  it("splits a centered occupied rect into four surrounding rects", () => {
    const result = computeFreeSpace(PAGE, [{ x: 10, y: 10, width: 190, height: 100 }]);
    expect(result.free).toHaveLength(4);
    expect(findRect(result.free, 0, 0)).toEqual({ x: 0, y: 0, width: 210, height: 10 });
    expect(findRect(result.free, 0, 110)).toEqual({ x: 0, y: 110, width: 210, height: 187 });
    expect(findRect(result.free, 0, 10)).toEqual({ x: 0, y: 10, width: 10, height: 100 });
    expect(findRect(result.free, 200, 10)).toEqual({ x: 200, y: 10, width: 10, height: 100 });
    expect(result.truncated).toBe(false);
  });

  it("returns only the bottom sliver for a fully occupied page", () => {
    const result = computeFreeSpace(PAGE, [{ x: 0, y: 5, width: 210, height: 292 }]);
    expect(result.free).toEqual([{ x: 0, y: 0, width: 210, height: 5 }]);
    expect(result.largestFree).toEqual({ x: 0, y: 0, width: 210, height: 5 });
  });

  it("returns no free rects when occupied covers everything and clears largestFree", () => {
    const result = computeFreeSpace(PAGE, [{ x: 0, y: 0, width: 210, height: 297 }]);
    expect(result.free).toEqual([]);
    expect(result.largestFree).toBeNull();
    expect(result.truncated).toBe(false);
  });

  it("merges overlapping occupied rects into one blocker", () => {
    const result = computeFreeSpace(PAGE, [
      { x: 10, y: 10, width: 100, height: 50 },
      { x: 50, y: 20, width: 120, height: 50 },
    ]);
    const byPosition = [...result.free].sort((a, b) => a.y - b.y || a.x - b.x);
    expect(byPosition).toEqual([
      { x: 0, y: 0, width: 210, height: 10 },
      { x: 0, y: 10, width: 10, height: 10 },
      { x: 110, y: 10, width: 100, height: 10 },
      { x: 0, y: 20, width: 10, height: 40 },
      { x: 170, y: 20, width: 40, height: 40 },
      { x: 0, y: 60, width: 50, height: 10 },
      { x: 170, y: 60, width: 40, height: 10 },
      { x: 0, y: 70, width: 210, height: 227 },
    ]);
    expect(result.largestFree).toEqual({ x: 0, y: 70, width: 210, height: 227 });
  });

  it("drops free rects thinner than MIN_FREE_SIDE_MM and ignores rects outside content", () => {
    const result = computeFreeSpace(PAGE, [
      { x: 9.5, y: 10, width: 191, height: 100 },
      { x: 0, y: 0, width: 210, height: 5 },
      { x: -50, y: -50, width: 40, height: 40 },
    ]);
    const thin = result.free.find((rect) => rect.y === 0);
    expect(thin).toBeUndefined();
    expect(findRect(result.free, 0, 0)).toBeUndefined();
    expect(findRect(result.free, 0, 110)).toEqual({ x: 0, y: 110, width: 210, height: 187 });
  });

  it("caps free rects at MAX_FREE_RECTS and flags truncation", () => {
    const occupied: SpaceRect[] = [];
    for (let i = 0; i < 30; i += 1) {
      occupied.push({ x: 0, y: 5 + i * 5 - 4, width: 105, height: 4 });
      occupied.push({ x: 0, y: 5 + i * 5 + 1, width: 105, height: 3 });
    }
    const result = computeFreeSpace(PAGE, occupied);
    expect(result.free).toHaveLength(MAX_FREE_RECTS);
    expect(result.truncated).toBe(true);
    for (const [index, rect] of result.free.entries()) {
      const previous = result.free[index - 1];
      if (index === 0 || previous === undefined) continue;
      expect(rectArea(rect)).toBeLessThanOrEqual(rectArea(previous) + 1e-6);
    }
  });
});

describe("buildSpaceScanResult", () => {
  it("assembles the payload and caps occupied list with truncation flag", () => {
    const source: OccupiedRect = {
      rect: { x: 20, y: 20, width: 10, height: 10 },
      frameId: "f0",
      role: "body",
    };
    const occupied: OccupiedRect[] = Array.from({ length: 61 }, () => ({ ...source }));
    const result = buildSpaceScanResult("page-1", "page", PAGE, occupied);
    expect(result.occupied).toHaveLength(60);
    expect(result.targetId).toBe("page-1");
    expect(result.source).toBe("page");
    expect(result.contentRect).toEqual(PAGE);
    expect(result.truncated).toBe(true);
    expect(result.free).toHaveLength(4);
  });

  it("keeps truncated false when both lists are within caps", () => {
    const result = buildSpaceScanResult("f1", "frame", PAGE, [
      { rect: { x: 10, y: 10, width: 190, height: 100 }, frameId: "f1", role: "body" },
    ]);
    expect(result.occupied).toHaveLength(1);
    expect(result.free).toHaveLength(4);
    expect(result.truncated).toBe(false);
  });
});

describe("toSpaceRect", () => {
  it("maps engine abs fields to x/y/width/height", () => {
    expect(toSpaceRect({ absLeft: 5, absTop: 6, absWidth: 7, absHeight: 8 })).toEqual({
      x: 5,
      y: 6,
      width: 7,
      height: 8,
    });
  });
});
