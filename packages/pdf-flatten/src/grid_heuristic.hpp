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

#include "region.hpp"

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

  /// Marks every cell overlapped by a page-space rectangle with a drawing code.
  ///
  /// The code overwrites whatever was there; values never accumulate (§6.3).
  ///
  /// @param rect Page-space rectangle.
  /// @param code 16-bit drawing code to store.
  void MarkRect(const Rect& rect, uint16_t code);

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
};

}  // namespace pdf_flatten

#endif  // PDF_FLATTEN_GRID_HEURISTIC_HPP_
