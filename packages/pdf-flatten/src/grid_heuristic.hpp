// AVHash2D grid heuristic — the coarse complexity detector for transparency
// flattening (docs/REVERSE_ENGINEERING.md §6.1–6.7).
//
// A page is overlaid with a grid of cells; each cell holds a 16-bit drawing
// code written by a drawing callback. A cell whose value exceeds the
// complexity threshold is "complex" and enumerates as a rasterization tile;
// everything else is "simple" and is vector-preserved downstream (§6.9 path B
// step 4, §6.12). This is the faithful replacement for the old
// "overlap count" grid in region_growing.{hpp,cpp} (§5.2).

#ifndef PDF_FLATTEN_GRID_HEURISTIC_HPP_
#define PDF_FLATTEN_GRID_HEURISTIC_HPP_

#include "flatten_core.hpp"
#include "region.hpp"
#include "stroke.hpp"

#include <cstdint>
#include <vector>

namespace pdf_flatten {

/// A 2D grid of 16-bit drawing codes (the AVHash2D cell-cost map).
class GridHash2D {
 public:
  /// Drawing codes written into cells by the drawing callbacks (§6.3).
  /// `alphaRegDrawBlendModeCB` writes `kAlphaRegionCode` (1);
  /// `complRegSmoothShadeDrawBlendModeCB` writes `kSmoothShadeHigh` (100) for a
  /// shade code of 100/25 and `kSmoothShadeLow` (25) for a shade code of 1.
  static constexpr uint16_t kAlphaRegionCode = 1;
  static constexpr uint16_t kSmoothShadeHigh = 100;
  static constexpr uint16_t kSmoothShadeLow = 25;

  GridHash2D() = default;

  /// Lays out the grid over a page-space rectangle (§6.1/§6.6 `init`).
  ///
  /// The cell size is `72.0 / a` (a == 0 → 72.0). The grid is
  /// `ceil(w/cell) x ceil(h/cell)` cells; when the cell buffer would exceed
  /// `max_cells_bytes`, the cell is widened to `sqrt(w*h*4/max_cells_bytes)`
  /// and the grid is recomputed once. The complexity-region grid uses a = 2.0
  /// (36pt cells); the underneath-object grid uses a = 36.0 (2pt cells).
  ///
  /// @param bounds          Page-space rectangle to cover.
  /// @param a               Cell-size divisor (2.0 = complexity grid, 36.0 =
  ///                        underneath-object grid).
  /// @param max_cells_bytes Maximum cell-buffer size in bytes (4 bytes/cell).
  void Init(const Rect& bounds, double a, uint32_t max_cells_bytes);

  /// Filling callback used by `FillPath` (the binary's draw blend procs, §6.3).
  enum class MarkKind {
    kAlphaRegion,  ///< `alphaRegDrawBlendModeCB`: writes 1.
    kSmoothShade,  ///< `complRegSmoothShadeDrawBlendModeCB`: 100/25/0 mapping.
  };

  /// Marks every cell overlapped by a page-space rectangle with a drawing code.
  ///
  /// The code overwrites whatever was there (phase 0/1 marks, §6.3). The
  /// covered cell range follows the DQ non-AA span rule (§6.36): columns
  /// `[floor(x0), ceil(x1))`, rows `[floor(y0), ceil(y1))` in the float32 grid
  /// matrix's cell coordinates, so a rectangle ending exactly on a cell
  /// boundary does not cover the next cell. Phase 2's outline scanline-crossing
  /// counts are added separately by `AddOutline` (§6.35).
  ///
  /// @param rect Page-space rectangle.
  /// @param code 16-bit drawing code to store.
  void MarkRect(const Rect& rect, uint16_t code);

  /// Mode-3 intersect classification of a leaf path (§6.3 mode 3).
  enum class IntersectResult {
    kNone,    ///< no covered cell is above the threshold
    kPartly,  ///< some covered cell is above and some at/below the threshold
              ///< (or the leaf bounds extend outside the grid rect)
    kFully,   ///< every covered cell is above and the bounds are inside
  };

  /// Runs the mode-3 intersect test: fills @p path (same DQ spans as
  /// `FillPath`) and inspects the existing cell values like
  /// `intersectBlendModeCB` + `checkLastIntersection`: any covered cell above
  /// @p threshold sets the "above" flag, any at/below sets "not above"; with
  /// neither flag set "not above" is forced on, and leaf bounds outside the
  /// grid rectangle also force "not above".
  ///
  /// @param path        SDK leaf path.
  /// @param threshold   Cell threshold (`this+0xb8`).
  /// @param leaf_bounds Leaf bounds in page coordinates.
  /// @returns The classification.
  IntersectResult IntersectLeaf(const SdkPath& path, uint16_t threshold,
                                const Rect& leaf_bounds) const;

  /// Counts of covered cells above / at-or-below a threshold, split the way
  /// `intersectionCountBlendModeCB` + `checkLastIntersection` do (§6.28 form
  /// overlap detector).
  struct IntersectCounts {
    int above = 0;      ///< covered cells with value > threshold
    int not_above = 0;  ///< covered cells with value <= threshold
    bool overlap = false;     ///< at least one above cell
    bool not_overlap = false; ///< any below cell, no cells, or bounds outside
  };

  /// Intersection-count test used by the form-overlap detector:
  /// `intersectionCountBlendModeCB` counts covered cells above (`cell >
  /// threshold`) and at/below the threshold; `checkLastIntersection` marks
  /// "not overlap" when nothing was covered or the leaf bounds leave the grid
  /// rectangle.
  ///
  /// @param path        SDK leaf path.
  /// @param threshold   Count threshold (form overlap uses 0).
  /// @param leaf_bounds Leaf bounds in page coordinates.
  /// @returns Counts and overlap/not-overlap flags.
  IntersectCounts CountIntersect(const SdkPath& path, uint16_t threshold,
                                 const Rect& leaf_bounds) const;

  /// Fills an SDK path into the grid with the DQ non-AA span rule and writes
  /// the callback's drawing code into every covered cell (§6.3, §6.36).
  ///
  /// This is `AVHash2D::fill` with one of the marking callbacks: the path is
  /// flattened with the grid fill tolerance (`0.0001 / max(1e-10, det)`),
  /// mapped to cell coordinates through the float32 grid matrix, and
  /// rasterized by the same DQ spans `SetClipMask` uses (non-zero winding);
  /// each covered cell is overwritten with the callback's code:
  /// `kAlphaRegion` writes 1; `kSmoothShade` writes 100 when `shade_code` is
  /// 100 or 25, 25 when it is 1, and 0 otherwise.
  ///
  /// Active clip layers restrict the fill the way the grid port's clip does
  /// after `AVHash2D::openPathClip` (`Clip`/`EOClip` on the port): a covered
  /// cell is written only when every clip layer's own DQ span covers it.
  ///
  /// @param path       SDK path (move/line/cubic/close segments).
  /// @param kind       Callback whose code mapping is applied.
  /// @param shade_code Drawn colour code for `kSmoothShade` (100/25/1/other).
  /// @param clip_layers Clip layers active on the port (empty = no clip).
  void FillPath(const SdkPath& path, MarkKind kind, int shade_code = 1,
                const std::vector<ClipLayer>& clip_layers = {});

  /// Marks the stroke of @p path with the non-AA DQ span rule (§6.4
  /// `AVHash2D::stroke`).
  ///
  /// Mirrors `AVHash2D::stroke`: the path is flattened in page space with the
  /// fill tolerance (`0.0001 / max(1e-10, det)`), mapped to cell coordinates
  /// with the float32 grid matrix, stroked with the device-space width
  /// `style.width * s_max` (s_max = largest singular value of the matrix's
  /// linear part, `PathStrokerParams::computeActualStrokeWidth`; a zero width
  /// becomes one cell — the hairline policy), and the resulting outline loops
  /// are filled through `FillPath` (cap/join/dash per §8.4.3.3).
  ///
  /// @param path       SDK path (move/line/cubic/close).
  /// @param style      Stroke parameters in page space.
  /// @param kind       Callback whose code mapping is applied.
  /// @param shade_code Drawn colour code for `kSmoothShade`.
  /// @param clip_layers Clip layers active on the port.
  void StrokePath(const SdkPath& path, const StrokeStyle& style, MarkKind kind,
                  int shade_code = 1,
                  const std::vector<ClipLayer>& clip_layers = {});

  /// Adds outline scanline-crossing counts into already-marked cells (§6.35).
  ///
  /// Cubic curves are flattened with the SDK's float32 `flattenCurve`
  /// (tolerance 0.0625, depth < 17 — the marker's `this+0x30`), then the
  /// page-space points are mapped to cell coordinates with the float32 grid
  /// matrix (`MakeGridMatrix`/`ApplyGridMatrix`, §6.36) before the scanline
  /// crossings are counted.
  ///
  /// Phase 2 (mode 2) of the binary's complexity-region heuristic draws the
  /// leaf path with `AVPathSegmentMarker::scanLine`: for every edge, each
  /// integer scanline the edge spans in cell coordinates crosses one cell and
  /// adds 1 to that cell's 16-bit word — but only when the cell already holds
  /// a non-zero value (a phase 0/1 code). `0xFFFF` saturates and cells at 0
  /// stay 0. Subpaths are treated as closed (the last point connects back to
  /// the first; a repeated closing point is skipped as a zero-length edge).
  ///
  /// A cell must also lie inside the clip mask set by `SetClipMask` (the
  /// binary's second grid); with no mask set every in-grid cell is eligible.
  ///
  /// @example
  ///   // 36pt cells: the square (36,36)..(108,108) spans cells 1..3 and adds
  ///   // +1 to the boundary cells it crosses (cell (1,1) is hit twice).
  ///   GridHash2D g; g.Init(Rect{0, 0, 144, 144}, 2.0, 0);
  ///   g.MarkRect(Rect{0, 0, 144, 144}, GridHash2D::kAlphaRegionCode);
  ///   g.AddOutline({{Pt{36, 36}, Pt{108, 36}, Pt{108, 108}, Pt{36, 108}}});
  ///
  /// @param subpaths Page-space subpaths (each a closed polygon of points).
  void AddOutline(const SdkPath& subpaths);

  /// A clip layer: SDK path subpaths plus the fill rule (W* sets even-odd)
  /// (§6.35/§6.36). Curves flatten with the fill tolerance (1e-4 / det) when
  /// the mask is rasterized.
  using ClipPath = ClipLayer;

  /// Sets the clip mask (the binary's second grid, §6.35/§6.36).
  ///
  /// Each layer is one clip path; a cell is eligible for `AddOutline` when
  /// every layer's non-AA fill span covers it. An empty `clip_layers` means
  /// "no clip": every cell is eligible, which is also the initial state after
  /// `Init`.
  ///
  /// The binary rasterizes the clip path into the second grid through the grid
  /// raster port (options 0x400 — non-AA, §6.36). This implements the DQ
  /// scanline rule exactly: page coordinates are mapped to cell coordinates
  /// with the float32 grid matrix (`MakeGridMatrix`/`ApplyGridMatrix`, matching
  /// `AVHash2D::init` + `DevicePathFixed`), then go through the same
  /// float32 → 16.16 fixed-point pipeline (`ToFixed`/`FixMul`/`FixDiv`), each
  /// row band
  /// `[y, y+1]` gets every edge's swept x-range (half-open at its upper
  /// endpoint), crossings are ordered by their left end and paired by
  /// non-zero winding (even-odd parity when the layer came from `W*`), and the
  /// span covers cells `[floor(left), ceil(right))` (widened to one cell when
  /// empty).
  ///
  /// @example
  ///   // Clip to the 36..108 square: cells 1..2 become eligible.
  ///   GridHash2D g; g.Init(Rect{0, 0, 144, 144}, 2.0, 0);
  ///   g.SetClipMask({{{Pt{36, 36}, Pt{108, 36}, Pt{108, 108}, Pt{36, 108}}}});
  ///
  /// @param clip_layers Clip paths intersected to form the mask.
  void SetClipMask(const std::vector<ClipPath>& clip_layers);

  /// Resets the clip mask to "no clip" (every cell eligible).
  void ClearClipMask();

  /// @param x Cell column.
  /// @param y Cell row.
  /// @returns true when the cell's 16-bit value exceeds the threshold.
  bool IsAboveThreshold(int x, int y) const;

  /// @returns the number of cells whose value exceeds the threshold.
  int GetNumComplexCells() const;

  /// Enumerates one complex-region tile (§2.2.2 `getNextTile`).
  ///
  /// Scans row-major for the first complex cell, clears it to 0, then grows a
  /// rectangle by extending right/up/left/down only while the whole new edge is
  /// complex (clearing each grown edge to 0), stopping when no direction grows
  /// or the `max_cells` budget is exhausted. Consumed cells stay cleared, so the
  /// next call resumes at the following complex cell.
  ///
  /// @example
  ///   // A 3x3 grid with two separated complex blobs yields two tiles.
  ///   GridHash2D g; g.Init(page, 2.0, kMaxBytes); g.SetThreshold(0);
  ///   g.MarkRect(Rect{0, 0, 1, 1}, kAlphaRegionCode);
  ///   g.MarkRect(Rect{2, 2, 3, 3}, kAlphaRegionCode);
  ///   Rect r; int n;
  ///   while (g.GetNextTile(&r, &n, /*max_cells=*/0xFFFFFFFFu)) { /* ... */ }
  ///
  /// @param rect      Receives the tile in page-space coordinates.
  /// @param count     Receives the number of cells written.
  /// @param max_cells Cell budget for the tile (0 = unlimited).
  /// @returns true when a tile was emitted, false when none remain.
  bool GetNextTile(Rect* rect, int* count, uint32_t max_cells);

  /// Divides the whole grid into adaptive tiles (§2.2.3).
  ///
  /// Labels cells, seeds each tile at the unlabelled cell with the largest
  /// value (0-valued cells are also seeds, so the whole grid is tiled), then
  /// grows the rectangle toward the longest viable edge whose accumulated value
  /// stays within `threshold`, emitting one rectangle per iteration until every
  /// cell is labelled. Ties favour the later-checked direction.
  ///
  /// @example
  ///   // The whole page, including empty space, is covered by tiles whose
  ///   // accumulated cell-value sum stays within the budget.
  ///   GridHash2D g; g.Init(page, 2.0, kMaxBytes);
  ///   std::vector<Rect> tiles = g.DetermineAdaptiveTileBoundaries(4000);
  ///
  /// @param threshold Value budget per tile (0 → default 4000).
  /// @returns Adaptive tiles in page-space coordinates.
  std::vector<Rect> DetermineAdaptiveTileBoundaries(uint32_t threshold = 4000);

  /// @param x Cell column.
  /// @param y Cell row.
  /// @returns the 16-bit cell value at (x, y), or 0 when out of range.
  uint16_t CellValue(int x, int y) const {
    return (x < 0 || y < 0 || x >= gw_ || y >= gh_)
               ? static_cast<uint16_t>(0)
               : Cell(x, y);
  }

  /// @returns the page-space rectangle covered by the grid.
  const Rect& Bounds() const { return bounds_; }

  /// Rasterizes an SDK path into the grid's cell mask with the non-AA DQ
  /// span rule (§6.36): flatten with the fill tolerance, map through the
  /// float32 grid matrix, pair crossings by non-zero winding and mark
  /// `[floor(left), ceil(right))` cells.
  ///
  /// @param path SDK page-space path.
  /// @returns Row-major bitmap (1 = cell covered by the path's fill), or an
  ///          empty vector for a degenerate grid.
  std::vector<uint8_t> PathMask(const SdkPath& path) const;

  /// @returns the grid width in cells.
  int Width() const { return gw_; }

  /// @returns the grid height in cells.
  int Height() const { return gh_; }

  /// @returns the cell size in points.
  double CellSize() const { return cell_; }

  /// Sets the complexity threshold (`hash+0x18`).
  ///
  /// @param t New threshold.
  void SetThreshold(uint16_t t) { threshold_ = t; }

  /// @returns the current complexity threshold.
  uint16_t Threshold() const { return threshold_; }

 private:
  /// @param x Cell column.
  /// @param y Cell row.
  /// @returns the mutable cell value at (x, y).
  uint16_t& Cell(int x, int y) { return cells_[y * gw_ + x]; }

  /// @param x Cell column.
  /// @param y Cell row.
  /// @returns the cell value at (x, y).
  const uint16_t& Cell(int x, int y) const { return cells_[y * gw_ + x]; }

  /// Extends the right edge (column `x1`) one cell when the whole edge is above
  /// threshold and the budget covers it (§6.5 `tryExtendHorizontal`).
  ///
  /// @param x0,y0,x1,y1 Rectangle (x1 advanced on success).
  /// @param budget      Remaining cell budget.
  /// @param count       Running written-cell count.
  /// @returns true when the edge was grown (and cleared).
  bool TryExtendRight(int x0, int* x1, int y0, int y1, uint32_t* budget,
                      int* count);

  /// Extends the top edge (row `y1`) one cell (§6.5 `tryExtendVertical`).
  ///
  /// @param x0,x1,y0,y1 Rectangle (y1 advanced on success).
  /// @param budget      Remaining cell budget.
  /// @param count       Running written-cell count.
  /// @returns true when the edge was grown (and cleared).
  bool TryExtendUp(int x0, int x1, int y0, int* y1, uint32_t* budget,
                   int* count);

  /// Extends the left edge (column `x0-1`) one cell.
  ///
  /// @param x0,x1,y0,y1 Rectangle (x0 advanced on success).
  /// @param budget      Remaining cell budget.
  /// @param count       Running written-cell count.
  /// @returns true when the edge was grown (and cleared).
  bool TryExtendLeft(int* x0, int x1, int y0, int y1, uint32_t* budget,
                     int* count);

  /// Extends the bottom edge (row `y0-1`) one cell.
  ///
  /// @param x0,x1,y0,y1 Rectangle (y0 advanced on success).
  /// @param budget      Remaining cell budget.
  /// @param count       Running written-cell count.
  /// @returns true when the edge was grown (and cleared).
  bool TryExtendDown(int x0, int x1, int* y0, int y1, uint32_t* budget,
                     int* count);

  Rect bounds_;
  double cell_ = 72.0;
  int gw_ = 0;
  int gh_ = 0;
  uint16_t threshold_ = 0;
  std::vector<uint16_t> cells_;
  /// Clip mask (the binary's second grid): 1 = eligible for `AddOutline`.
  std::vector<uint8_t> mask_;
};

/// Verification hook for the DQ non-AA cell-space span rule (§6.36 and the
/// stroke variant `DQReduce3TStroke_T`, 0x4a1c70).
///
/// Rasterizes closed subpaths given directly in **cell coordinates** into a
/// row-major mask. With @p stroke false this is exactly the fill rule
/// (`DQReduce3Fill_T`) that `PathMask`/`FillPath` use; with @p stroke true it
/// applies the stroke variant's wide-span sub-pixel nudge. Exposed so the
/// span rule can be unit-tested without a full stroke pipeline.
///
/// @param cell_polys Cell-space polygons (closing edge implicit).
/// @param even_odd   True for even-odd (`W*`), false for non-zero.
/// @param gw,gh      Grid dimensions.
/// @param stroke     Apply the stroke span rule when true.
/// @returns Row-major mask (1 = covered), or empty for a degenerate grid.
std::vector<uint8_t> RasterizeCellLayer(
    const std::vector<std::vector<Pt>>& cell_polys, bool even_odd, int gw,
    int gh, bool stroke);

/// @param path SDK path.
/// @returns Bounding rectangle of the path's control points in page space
///          (all zeros when @p path has no points).
Rect SdkPathBounds(const SdkPath& path);

/// Builds the SDK path of an axis-aligned rectangle (move, 3 lines, close).
///
/// @param r Page-space rectangle.
/// @returns Closed rectangular SDK path.
SdkPath RectSdkPath(const Rect& r);

/// One leaf for a page's complexity grid (§6.3, §6.35).
struct GridLeaf {
  SdkPath outline;                            ///< Leaf path (fill + outline).
  std::vector<GridHash2D::ClipPath> clips;    ///< Clip layers (empty = no clip).
  GridHash2D::MarkKind mark_kind = GridHash2D::MarkKind::kAlphaRegion;
  int shade_code = 1;  ///< Drawn colour code for kSmoothShade (100/25/1/...).
  /// Mode-3 flags: bit 4 (0x4) fully above threshold, bit 8 (0x100) partly.
  uint32_t intersect_flags = 0;
  /// Stroke leaf (`leaf type 1`): `mark` calls `stroke` (not `fill`), and
  /// phase 2 has no outline scan for strokes (§6.4 `visitStrokeLeaf`).
  bool stroked = false;
  StrokeStyle stroke;  ///< Stroke parameters (page space) when `stroked`.
};

/// Leaf metadata the AVHash2D heuristics inspect beyond the path
/// (§6.4, §6.6, §6.28).
struct HeuristicLeafInfo {
  uint32_t flags = 0;               ///< `leaf+0x10` bit field (bit 0 = 1, bit 1 = 2)
  bool color_has_art_tree = false;  ///< colour server `artTree() const` != null
  bool alpha_has_art_tree = false;  ///< alpha server `artTree() const` != null
  /// Colour server `vt+0x10` object type (3 is the value that suppresses
  /// marking in `AlphaRegionHeuristic::visitLeaf`).
  int color_object_type = 0;
};

/// `AVHash2DAlphaRegionHeuristic::visitLeaf` (§6.4, 0x2434d0).
///
/// * `flags & 1 == 0`: the leaf is probed with the mode-3 intersect test at
///   threshold 0 (`resetIntersectionFlags(0)` + `intersectBlendModeCB` +
///   `checkLastIntersection`); "above" → `flags |= 2`.
/// * `flags & 1 != 0`: the leaf is marked with `alphaRegDrawBlendModeCB`
///   (code 1) unless the colour server has no art tree and its `vt+0x10`
///   object type is 3; then `flags |= 2`.
/// * `flags & 2 != 0`: the leaf is expanded (stroke leaf → `expandStroke`,
///   colour/alpha patterns → `expandPattern`, colour art tree visited under
///   the leaf clip).
///
/// @param grid Grid to probe/mark.
/// @param leaf Leaf path and clips.
/// @param info Leaf metadata (flags updated in place).
/// @returns true when the caller must expand the leaf (`flags & 2` set).
bool AlphaRegionVisitLeaf(GridHash2D* grid, const GridLeaf& leaf,
                          HeuristicLeafInfo* info);

/// `AVHash2DUnderneathObjectDetector::visitLeaf` (§6.6, 0x296cf0).
///
/// A leaf whose colour server has no art tree is marked as an alpha region
/// (code 1); when the colour or alpha server owns an art tree the caller
/// descends into it under the leaf clip.
///
/// @param grid Grid to mark.
/// @param leaf Leaf path and clips.
/// @param info Leaf metadata.
/// @returns true when the leaf content must be visited under its clip.
bool UnderneathObjectVisitLeaf(GridHash2D* grid, const GridLeaf& leaf,
                               const HeuristicLeafInfo& info);

/// `AVHash2DUnderneathObjectDetector::visitDictGroup` overlap test (§6.6,
/// 0x296f60): a temporary leaf of the group's bounds is intersected at
/// threshold 0; true when any covered cell is already marked.
///
/// @param grid Grid to probe.
/// @param bounds Group bounds in page coordinates.
/// @returns true when the group overlaps already-marked cells.
bool UnderneathDictGroupOverlaps(GridHash2D* grid, const Rect& bounds);

/// `AVHash2DFormOverlapDetector::visitLeaf` (§6.28): a leaf with flag bit 0
/// set is marked with `alphaRegDrawBlendModeCB` (code 1).
///
/// @param grid Grid to mark.
/// @param leaf Leaf path and clips.
/// @param info Leaf metadata (flags bit 0).
void FormOverlapVisitLeaf(GridHash2D* grid, const GridLeaf& leaf,
                          const HeuristicLeafInfo& info);

/// `AVHash2DFormOverlapDetector::visitDictGroup` (§6.28): counts covered
/// cells already marked (`CountIntersect` at threshold 0).
///
/// @param grid Grid to probe.
/// @param bounds Group bounds in page coordinates.
/// @returns Intersection counts of the group's bounds.
GridHash2D::IntersectCounts FormOverlapDictGroup(GridHash2D* grid,
                                                 const Rect& bounds);

/// `AVTextComplexityHash2D` — per-cell text-group lists and per-text-group
/// distinct-object counts used by `AVHash2DComplexTextsHeuristic` (§6.6,
/// §6.28).
///
/// `EnterTextGroup` mirrors `enterText` + `enterTextBlendModeCB`: every cell
/// covered by the group's bounds path receives a cell-list id (an existing id
/// is reused) and the group's record is appended to that cell's list.
/// `DrawObject` mirrors `drawObjectBlendModeCB`: every covered cell's list is
/// walked and each distinct object (counted once per record) adds @p code to
/// the record's complexity count. `GetComplexTexts` mirrors
/// `getComplexTexts(threshold)`: records whose count is greater than the
/// threshold are the text clip groups converted to outlines.
class TextComplexityGrid {
 public:
  /// @param grid Grid already laid out by `GridHash2D::Init`.
  explicit TextComplexityGrid(const GridHash2D& grid);

  /// `AVTextComplexityHash2D::enterText(AVTextClipGroupNode*)` (0x18a130):
  /// starts a new text-group record and fills the group's bounds path with
  /// `enterTextBlendModeCB` (0x18a190).  Each covered cell passes its current
  /// 16-bit word to @ref AddCurTextToList and stores the returned list id.
  ///
  /// @param bounds_path Text clip group bounds path
  ///                    (`AVTextClipGroupNode::boundsPath`).
  /// @returns The text group record index.
  int EnterTextGroup(const SdkPath& bounds_path);

  /// `AVTextComplexityHash2D::addCurTextToList(uint16 cellWord)`
  /// (0x18a270).  The argument is the 16-bit cell word read before the
  /// callback: `0` means the cell has no list yet, so a new list is allocated
  /// (its id is the 1-based `lists_` index) and the current group record is
  /// appended; a non-zero value is an existing 1-based list id and the
  /// current record is appended to that list.  The returned id is written back
  /// into the cell word by the caller.
  ///
  /// @param cell_word Cell word before this call (0 = unassigned).
  /// @returns The 1-based list id stored in the cell word.
  uint16_t AddCurTextToList(uint16_t cell_word);

  /// Returns the raw text-complexity cell word (`0` = no list, otherwise the
  /// 1-based list id).  Exposed so tests and callers can verify the exact
  /// list-id assignment order.
  ///
  /// @param x Grid column.
  /// @param y Grid row.
  /// @returns Cell word, or 0 when out of bounds.
  uint16_t CellListId(int x, int y) const;

  /// Seeds/overwrites a raw text-complexity cell word (used to model callers
  /// that already populated the grid before a text group is entered).
  ///
  /// @param x    Grid column.
  /// @param y    Grid row.
  /// @param word Cell word (0 = no list, otherwise 1-based list id).
  void SetCellListId(int x, int y, uint16_t word);

  /// @param path Path of the drawn object (leaf or text clip group bounds).
  /// @param code Increment applied per distinct object (`visitLeaf` uses 1,
  ///             `visitTextClipGroup` mode 0 uses `session+0x34`).
  void DrawObject(const SdkPath& path, uint16_t code = 1);

  /// @param threshold Complexity threshold (`session+0x30`).
  /// @returns Record indices whose accumulated count exceeds @p threshold.
  std::vector<int> GetComplexTexts(uint32_t threshold) const;

 private:
  const GridHash2D& grid_;
  std::vector<uint16_t> cell_ids_;       ///< raw cell word: 0 or list id
  std::vector<std::vector<int>> lists_;  ///< list id-1 → record indices
  std::vector<uint32_t> counts_;         ///< per text group count
  std::vector<int> last_object_;         ///< last object id per text group
  int cur_object_ = 0;
  int cur_record_ = -1;  ///< record allocated by EnterTextGroup
};

/// Builds a page's complexity grid from its leaves (§6.3, §6.35).
///
/// Phase 0/1: every leaf's path is filled with its mark callback
/// (`FillPath`), writing the callback code into the covered cells.
/// Phase 2: every leaf's outline is drawn against the clip mask in effect for
/// that leaf, adding scanline-crossing counts to already-marked cells.
///
/// @example
///   GridHash2D g; g.Init(Rect{0, 0, 144, 144}, 2.0, 0); g.SetThreshold(0);
///   GridLeaf leaf;
///   leaf.outline = {{SdkSeg{0, Pt{36, 36}}, SdkSeg{1, Pt{108, 36}},
///                    SdkSeg{1, Pt{108, 108}}, SdkSeg{1, Pt{36, 108}},
///                    SdkSeg{3}}};
///   const int complex = ComputeComplexityGrid(&g, {leaf});
///
/// @param grid   Grid already laid out by Init() and set to its threshold.
/// @param leaves Leaves in paint order.
/// @returns Number of cells above the grid's threshold.
int ComputeComplexityGrid(GridHash2D* grid, const std::vector<GridLeaf>& leaves);

/// Runs the mode-3 intersect classification over @p leaves (§6.3): sets
/// `intersect_flags |= 4` for `kFully` and `|= 0x100` for `kPartly`.
///
/// @param grid      Grid already built by ComputeComplexityGrid.
/// @param leaves    Leaves to classify (flags updated in place).
/// @param threshold Cell threshold (`this+0xb8`, session+0x68 adaptive budget).
void MarkIntersectSelection(GridHash2D* grid, std::vector<GridLeaf>* leaves,
                            uint16_t threshold);

}  // namespace pdf_flatten

#endif  // PDF_FLATTEN_GRID_HEURISTIC_HPP_
