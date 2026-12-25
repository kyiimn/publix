// Adaptive region decomposition (R3, milestone M4 refinement).
//
// Implements the grid-based region decomposition reverse-engineered from
// Adobe's AVHash2D: overlay a grid on the page, mark cells covered by
// transparent objects, then grow minimal rectangular tiles over connected
// transparent regions. This produces multiple small tiles instead of one large
// bounding box, minimizing rasterized area.

#ifndef PDF_FLATTEN_REGION_GROWING_HPP_
#define PDF_FLATTEN_REGION_GROWING_HPP_

#include "region.hpp"

#include <vector>

namespace pdf_flatten {

/// Decomposes transparent object bounds into rectangular tiles.
///
/// Each cell's cost is the number of transparent objects covering it. A tile
/// starts at the unclaimed cell with the highest cost and grows by one row or
/// column at a time. A new edge is added only when it contains a covered cell
/// and keeps the tile's total cost within `threshold`. Separated transparent
/// regions therefore produce separated tiles.
///
/// @param transparent Bounding rects of transparent objects (page coords).
/// @param page_bounds Full page bounds (page coords).
/// @param cell_size  Grid cell size in points (smaller = finer granularity).
/// @param threshold  Cost budget per tile (higher = larger tiles).
/// @returns Rectangular tiles (page coords). Empty when `transparent` is empty.
std::vector<Rect> DecomposeAdaptiveRegions(const std::vector<Rect>& transparent,
                                           const Rect& page_bounds,
                                           float cell_size,
                                           float threshold = 4000.0f);

}  // namespace pdf_flatten

#endif  // PDF_FLATTEN_REGION_GROWING_HPP_
