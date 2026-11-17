/**
 * Free-space computation for `layout.space.scan`.
 *
 * Pure mm geometry — no DOM, no engine imports. The client glue reads engine
 * `absRect` facts (engine-first: coordinates are never recomputed from column
 * data here) and calls `computeFreeSpace` to derive unoccupied rectangles via
 * deterministic vertical-band decomposition.
 *
 * @example
 * ```typescript
 * const result = computeFreeSpace({ x: 0, y: 0, width: 210, height: 297 }, [{ x: 10, y: 10, width: 190, height: 100 }]);
 * // result.free[0] → { x: 0, y: 0, width: 210, height: 10 }
 * ```
 */

/** Minimum width/height (mm) for a free rect to be reported. */
export const MIN_FREE_SIDE_MM = 1;

/** Maximum number of free rects returned (largest by area first). */
export const MAX_FREE_RECTS = 24;

/** Maximum number of occupied rects reported by `buildSpaceScanResult`. */
export const MAX_OCCUPIED_RECTS = 60;

/** Float tolerance for mm-domain interval/band comparisons (1 µm). */
const EPS_MM = 1e-6;

/** Axis-aligned rectangle in page-local absolute mm (지면 절대 좌표). */
export type SpaceRect = {
  x: number;
  y: number;
  width: number;
  height: number;
};

/** One occupied region with its owning frame's identity for agent-side reasoning. */
export type OccupiedRect = {
  rect: SpaceRect;
  frameId?: string;
  role?: string;
};

/** Result of the pure subtraction: free rects + reporting caps. */
export type FreeSpaceResult = {
  free: SpaceRect[];
  largestFree: SpaceRect | null;
  truncated: boolean;
};

/** Full `layout.space.scan` payload returned to the agent. */
export type SpaceScanResult = {
  targetId: string;
  source: "page" | "frame";
  contentRect: SpaceRect;
  occupied: OccupiedRect[];
  free: SpaceRect[];
  largestFree: SpaceRect | null;
  truncated: boolean;
};

/** Engine `AbsRect` shape consumed by `toSpaceRect` (mm, page-local). */
export type EngineAbsRect = {
  absLeft: number;
  absTop: number;
  absWidth: number;
  absHeight: number;
};

/**
 * Normalizes an engine `AbsRect` into a `SpaceRect`.
 *
 * @param absRect - Engine rect (`FrameEngine.absRect`) in page-local mm.
 * @returns Rect with the engine's `abs*` fields mapped to `x/y/width/height`.
 * @throws {never} No throw — pure mapping.
 */
export const toSpaceRect = (absRect: EngineAbsRect): SpaceRect => ({
  x: absRect.absLeft,
  y: absRect.absTop,
  width: absRect.absWidth,
  height: absRect.absHeight,
});

/**
 * Derives the free (unoccupied) rectangles inside `contentRect`.
 *
 * Algorithm: clip occupied rects to the content bounds, split the content into
 * vertical bands at every occupied top/bottom boundary, then per band subtract
 * merged occupied x-intervals. Deterministic, order-stable, O(R·B) where B is
 * the band count. Free rects below `MIN_FREE_SIDE_MM` on either side are
 * dropped; the result is sorted by area descending and capped at
 * `MAX_FREE_RECTS`.
 *
 * @param contentRect - Scannable area bounds in page-local mm.
 * @param occupied - Occupied rects; rects outside `contentRect` are ignored.
 * @returns Free rects, the largest one, and whether the free cap truncated output.
 * @throws {never} No throw — pure geometry.
 */
export const computeFreeSpace = (
  contentRect: SpaceRect,
  occupied: SpaceRect[],
): FreeSpaceResult => {
  const clipped = occupied
    .map((rect) => clipRect(rect, contentRect))
    .filter((rect): rect is SpaceRect => rect !== null);

  const bounds = sortedUnique([
    contentRect.y,
    contentRect.y + contentRect.height,
    ...clipped.flatMap((rect) => [rect.y, rect.y + rect.height]),
  ]);

  const free: SpaceRect[] = [];
  for (let i = 0; i < bounds.length - 1; i += 1) {
    const bandTop = bounds[i];
    const bandBottom = bounds[i + 1];
    if (bandTop === undefined || bandBottom === undefined) continue;
    if (bandBottom - bandTop < MIN_FREE_SIDE_MM) continue;
    const bandRects = clipped.filter(
      (rect) => rect.y < bandBottom - EPS_MM && rect.y + rect.height > bandTop + EPS_MM,
    );
    free.push(...bandFreeRects(bandTop, bandBottom - bandTop, contentRect, bandRects));
  }

  free.sort((a, b) => rectArea(b) - rectArea(a));
  const capped = free.slice(0, MAX_FREE_RECTS);
  return {
    free: capped,
    largestFree: capped[0] ?? null,
    truncated: free.length > MAX_FREE_RECTS,
  };
};

/**
 * Assembles the full scan payload from a target identity and occupied frames.
 *
 * Applies the `MAX_OCCUPIED_RECTS` reporting cap (free computation always uses
 * the full occupied set, so truncation affects reporting only) and returns the
 * agent-facing `SpaceScanResult`.
 *
 * @param targetId - Page or frame id the agent requested.
 * @param source - Which container the scan resolved to.
 * @param contentRect - Scannable bounds from the engine (page or frame).
 * @param occupied - Occupied frame rects with identity metadata.
 * @returns Agent-facing scan result with capped lists and `truncated` flag.
 * @throws {never} No throw — pure assembly.
 */
export const buildSpaceScanResult = (
  targetId: string,
  source: "page" | "frame",
  contentRect: SpaceRect,
  occupied: OccupiedRect[],
): SpaceScanResult => {
  const freeResult = computeFreeSpace(
    contentRect,
    occupied.map((item) => item.rect),
  );
  return {
    targetId,
    source,
    contentRect,
    occupied: occupied.slice(0, MAX_OCCUPIED_RECTS),
    free: freeResult.free,
    largestFree: freeResult.largestFree,
    truncated: freeResult.truncated || occupied.length > MAX_OCCUPIED_RECTS,
  };
};

/**
 * Clips a rect to the content bounds; null when the overlap is empty/too thin.
 *
 * @param rect - Rect to clip.
 * @param bounds - Content bounds.
 * @returns Clipped rect, or null when `rect` lies fully outside.
 * @throws {never} No throw — pure geometry.
 */
const clipRect = (rect: SpaceRect, bounds: SpaceRect): SpaceRect | null => {
  const x0 = Math.max(rect.x, bounds.x);
  const y0 = Math.max(rect.y, bounds.y);
  const x1 = Math.min(rect.x + rect.width, bounds.x + bounds.width);
  const y1 = Math.min(rect.y + rect.height, bounds.y + bounds.height);
  if (x1 - x0 <= EPS_MM || y1 - y0 <= EPS_MM) return null;
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
};

/**
 * Splits one y-band into free x-ranges by subtracting merged occupied intervals.
 *
 * @param bandTop - Band top y (mm).
 * @param bandHeight - Band height (mm, ≥ {@link MIN_FREE_SIDE_MM}).
 * @param contentRect - Content bounds providing the scannable x-range.
 * @param bandRects - occupied rects intersecting the band (already clipped).
 * @returns Free rects whose x-range and band height both pass the min side.
 * @throws {never} No throw — pure geometry.
 */
const bandFreeRects = (
  bandTop: number,
  bandHeight: number,
  contentRect: SpaceRect,
  bandRects: SpaceRect[],
): SpaceRect[] => {
  const intervals = bandRects
    .map((rect) => ({
      start: Math.max(rect.x, contentRect.x),
      end: Math.min(rect.x + rect.width, contentRect.x + contentRect.width),
    }))
    .filter((interval) => interval.end > interval.start + EPS_MM);

  const merged = mergeIntervals(intervals);
  const rangeEnd = contentRect.x + contentRect.width;
  const freeRanges: Array<{ start: number; end: number }> = [];
  let cursor = contentRect.x;

  for (const interval of merged) {
    const stop = Math.min(interval.start, rangeEnd);
    if (stop - cursor >= MIN_FREE_SIDE_MM) freeRanges.push({ start: cursor, end: stop });
    cursor = Math.max(cursor, interval.end);
  }
  if (rangeEnd - cursor >= MIN_FREE_SIDE_MM) freeRanges.push({ start: cursor, end: rangeEnd });

  return freeRanges.map((range) => ({
    x: range.start,
    y: bandTop,
    width: range.end - range.start,
    height: bandHeight,
  }));
};

/**
 * Sorts intervals by start and merges overlapping/touching ones.
 *
 * @param intervals - Raw occupied x-intervals.
 * @returns Coalesced intervals sorted ascending by start.
 * @throws {never} No throw — pure geometry.
 */
const mergeIntervals = (
  intervals: Array<{ start: number; end: number }>,
): Array<{ start: number; end: number }> => {
  const sorted = [...intervals].sort((a, b) => a.start - b.start);
  const merged: Array<{ start: number; end: number }> = [];
  for (const interval of sorted) {
    const last = merged.at(-1);
    if (last !== undefined && interval.start <= last.end + EPS_MM) {
      last.end = Math.max(last.end, interval.end);
    } else {
      merged.push({ ...interval });
    }
  }
  return merged;
};

/** Unique, ascending float values with {@link EPS_MM} dedup tolerance. */
const sortedUnique = (values: number[]): number[] => {
  const sorted = [...values].sort((a, b) => a - b);
  const result: number[] = [];
  for (const value of sorted) {
    const previous = result.at(-1);
    if (previous === undefined || value - previous > EPS_MM) result.push(value);
  }
  return result;
};

/** Rect area in mm². */
const rectArea = (rect: SpaceRect): number => rect.width * rect.height;
