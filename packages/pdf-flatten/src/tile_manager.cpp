// Tile manager — implementation of AVAlphaFlattenPortManager (§6.10–6.11).

#include "tile_manager.hpp"

#include "grid_heuristic.hpp"

#include <cmath>
#include <stdexcept>

namespace pdf_flatten {

namespace {

/// True when a rectangle has positive width and height.
///
/// @param r Rectangle to validate.
/// @returns true when @p r is normal.
bool IsValidRect(const Rect& r) {
  return std::isfinite(r.left) && std::isfinite(r.bottom) &&
         std::isfinite(r.right) && std::isfinite(r.top) &&
         r.right > r.left && r.top > r.bottom;
}

}  // namespace

TileManager::TileManager(const Rect& page_bounds, const TilingOptions& options)
    : page_bounds_(page_bounds), options_(options) {
  if (!IsValidRect(page_bounds_)) {
    throw std::invalid_argument(
        "AVAlphaFlattenPortManager: invalid page rectangle");
  }
  if (options_.mode == TilingMode::kRegularGrid) {
    ComputeTileBoundaries();
  }
}

int TileManager::ComputeTileBoundaries() {
  // computeTileBoundaries (0x140410) only handles option 1; other options
  // leave the array untouched/empty.
  if (options_.mode != TilingMode::kRegularGrid) {
    return GetNumberOfTiles();
  }
  tiles_.clear();
  current_tile_ = -1;
  const int cols = options_.cols;
  const int rows = options_.rows;
  if (cols > 0 && rows > 0) {
    const double cell_w = (page_bounds_.right - page_bounds_.left) /
                          static_cast<double>(cols);
    const double cell_h = (page_bounds_.top - page_bounds_.bottom) /
                          static_cast<double>(rows);
    tiles_.reserve(static_cast<size_t>(cols) * static_cast<size_t>(rows));
    for (int row = 0; row < rows; ++row) {
      for (int col = 0; col < cols; ++col) {
        Rect t;
        t.left = static_cast<float>(page_bounds_.left + col * cell_w);
        t.bottom = static_cast<float>(page_bounds_.bottom + row * cell_h);
        t.right = static_cast<float>(page_bounds_.left + (col + 1) * cell_w);
        t.top = static_cast<float>(page_bounds_.bottom + (row + 1) * cell_h);
        tiles_.push_back(t);
      }
    }
    current_tile_ = 0;
  }
  return GetNumberOfTiles();
}

int TileManager::AdaptiveTilePage(GridHash2D* complexity_grid,
                                  bool has_alpha_group,
                                  const Rect* content_bounds,
                                  uint32_t threshold) {
  tiles_.clear();
  current_tile_ = -1;
  if (options_.mode != TilingMode::kAdaptive) {
    return 0;
  }
  // adaptiveTilePage (§6.10 step 3): with no alpha group the content bounds
  // become the single tile; invalid bounds leave the array empty.
  if (!has_alpha_group) {
    if (content_bounds != nullptr && IsValidRect(*content_bounds)) {
      tiles_.push_back(*content_bounds);
    }
    return GetNumberOfTiles();
  }
  // §6.10 step 4.4-4.6: computeAdaptiveComplexityMap + determineAdaptiveTile
  // Boundaries.  The caller supplies the already-built grid; without one the
  // adaptive list stays empty rather than inventing a different tiling.
  if (complexity_grid == nullptr) {
    return 0;
  }
  uint32_t t = threshold;
  if (t == 0) {
    t = options_.adaptive_threshold != 0 ? options_.adaptive_threshold : 4000;
  }
  tiles_ = complexity_grid->DetermineAdaptiveTileBoundaries(t);
  return GetNumberOfTiles();
}

bool TileManager::NextTile() {
  ++current_tile_;
  if (current_tile_ < 0) {
    return false;
  }
  return current_tile_ < static_cast<int>(tiles_.size());
}

Rect TileManager::GetCurrentTile() const {
  if (current_tile_ < 0 ||
      current_tile_ >= static_cast<int>(tiles_.size())) {
    return page_bounds_;
  }
  return tiles_[static_cast<size_t>(current_tile_)];
}

FlattenPortInfo TileManager::GetFlatteningPortForCurrentTile() {
  FlattenPortInfo info;
  if (options_.mode == TilingMode::kAdaptive && current_tile_ == -1) {
    // Complexity run: invalid clip rect + shared tile array (§6.11).
    info.clip_valid = false;
    info.has_tile_array = true;
    info.is_complexity_run = true;
    return info;
  }
  if (options_.mode == TilingMode::kNone) {
    current_tile_ = 0;
    info.clip = page_bounds_;
    info.clip_valid = true;
    info.has_tile_array = true;
    return info;
  }
  if (current_tile_ < 0 ||
      current_tile_ >= static_cast<int>(tiles_.size())) {
    info.clip_valid = false;
    return info;
  }
  info.clip = tiles_[static_cast<size_t>(current_tile_)];
  info.clip_valid = true;
  info.has_tile_array = false;
  return info;
}

FlattenPortInfo TileManager::GetFlatteningPortForWholePage(bool invalid_clip) {
  FlattenPortInfo info;
  info.clip = page_bounds_;
  info.clip_valid = !invalid_clip;
  info.has_tile_array = true;
  return info;
}

}  // namespace pdf_flatten
