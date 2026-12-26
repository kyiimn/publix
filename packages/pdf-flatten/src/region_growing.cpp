// Adaptive region decomposition over the AGM complexity grid.
//
// This is the legacy entry point kept for the `regions` diagnostic command.
// It no longer carries its own growth model: it delegates to `GridHash2D`,
// which implements `AVHash2D::getNextTile` (0x26e3d0 family) directly — the
// qualification test `cell > hash+0x18`, the cursor-order seed cell, the
// "new edge must be wholly complex" growth rule, the cell-count budget and
// the zero-out-as-used marking (docs/REVERSE_ENGINEERING.md §2.2.2/§6.5).
// Keeping one implementation removes the overlap-count model that §5.2/§7.3
// used to list as a difference from the binary.

#include "region_growing.hpp"

#include "grid_heuristic.hpp"

#include <cstdint>
#include <vector>

namespace pdf_flatten {

std::vector<Rect> DecomposeAdaptiveRegions(const std::vector<Rect>& transparent,
                                           const Rect& page_bounds,
                                           float cell_size, float threshold) {
  std::vector<Rect> tiles;
  if (transparent.empty() || !(cell_size > 0.0f)) {
    return tiles;
  }
  // `GridHash2D::Init` takes the AGM cell-size divisor `a` (cell = 72/a), so the
  // requested cell size maps to `a = 72 / cell_size`.
  const double a = 72.0 / static_cast<double>(cell_size);
  GridHash2D grid;
  grid.Init(page_bounds, a, 0xFFFFFFFFu);
  for (const Rect& r : transparent) {
    grid.MarkRect(r, GridHash2D::kAlphaRegionCode);
  }
  // `getNextTile`'s budget is a CELL COUNT (`maxCells`), not the legacy cost
  // sum, so `threshold` is reinterpreted as the per-tile cell budget.
  const uint32_t max_cells =
      (threshold > 0.0f) ? static_cast<uint32_t>(threshold) : 0u;
  Rect tile;
  int count = 0;
  while (grid.GetNextTile(&tile, &count, max_cells)) {
    tiles.push_back(tile);
  }
  return tiles;
}

}  // namespace pdf_flatten
