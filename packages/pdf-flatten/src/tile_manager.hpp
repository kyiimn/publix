// Tile manager — port of the embedded `AVAlphaFlattenPortManager` path
// (docs/REVERSE_ENGINEERING.md §6.10–6.11).
//
// The normal desktop path (§6.20 `RemoveTransparency`) flattens a page in one
// `ShowPage` call.  The embedded path instead computes a tile list in one of
// three modes and asks the client to draw the page once per tile with that
// tile's clip rectangle:
//   * mode 0: no tiling — the current port clip is the page rectangle;
//   * mode 1: regular `cols × rows` grid built by `computeTileBoundaries`;
//   * mode 2: adaptive tiling — an initial complexity run (current tile = -1)
//     builds the tile array through `AVTiledAlphaFlattenPort::adaptiveTilePage`
//     (`determineAdaptiveTileBoundaries`), then `nextTile` walks the result.

#ifndef PDF_FLATTEN_TILE_MANAGER_HPP_
#define PDF_FLATTEN_TILE_MANAGER_HPP_

#include "region.hpp"

#include <cstdint>
#include <vector>

namespace pdf_flatten {

class GridHash2D;

/// `AGMFlatteningTilingOptions` values (§6.11).
enum class TilingMode : int {
  kNone = 0,        ///< no tile array; one port with the page clip.
  kRegularGrid = 1, ///< `cols × rows` equal cells from computeTileBoundaries.
  kAdaptive = 2,    ///< adaptive complexity-run tiles (§6.10).
};

/// Client-facing tiling parameters.
struct TilingOptions {
  TilingMode mode = TilingMode::kNone;  ///< Tiling option value.
  int cols = 0;                         ///< Regular grid columns (mode 1).
  int rows = 0;                         ///< Regular grid rows (mode 1).
  uint32_t adaptive_threshold = 4000;   ///< `determineAdaptiveTileBoundaries`
                                        ///< threshold (default 4000).
};

/// Description of the flattening port the manager would return for the
/// current tile.  The binary returns an `AVAlphaFlattenPort*` with a clip
/// rectangle and an optional shared tile array (`+0x2a8`); this struct carries
/// the same facts without constructing a port.
struct FlattenPortInfo {
  Rect clip{};                 ///< Current clip rectangle (page coordinates).
  bool clip_valid = true;      ///< false = "not a normal rect" sentinel.
  bool has_tile_array = false; ///< Port shares the manager's tile array.
  bool is_complexity_run = false; ///< Adaptive complexity-run port.
};

/// Minimal client driver for the embedded tile path.  Mirrors
/// `AVAlphaFlattenPortManager` (§6.11): compute the tile list, report the
/// count, advance with `nextTile`, and ask for the current tile/clip.
class TileManager {
 public:
  /// `AVAlphaFlattenPortManager(settings, cs, rect*, tilingOptions, cols,
  /// rows)` (0x1402e0).  Mode 1 calls `computeTileBoundaries` immediately;
  /// other modes leave the tile list empty until the adaptive run.
  ///
  /// @param page_bounds Normalized page rectangle.
  /// @param options Tiling mode and dimensions.
  /// @throws std::invalid_argument when @p page_bounds is not a valid rect.
  explicit TileManager(const Rect& page_bounds,
                       const TilingOptions& options = {});

  /// `computeTileBoundaries()` (0x140410).  Only mode 1 builds a tile array:
  /// `(int)cols × (int)rows` equal cells when both are positive; the current
  /// tile index becomes 0.  Other modes leave the array empty.
  ///
  /// @returns The number of tiles after the call.
  int ComputeTileBoundaries();

  /// `AVTiledAlphaFlattenPort::adaptiveTilePage()` (0x13eef0) for mode 2.
  ///
  /// With no alpha group the page produces one tile equal to the valid
  /// content bounds (or none when the bounds are invalid).  With an alpha
  /// group the provided complexity grid is enumerated with
  /// `determineAdaptiveTileBoundaries(threshold)`.
  ///
  /// @param complexity_grid Built complexity grid, or null when no map exists.
  /// @param has_alpha_group True when the art tree has an alpha-group node.
  /// @param content_bounds All-node bounds, or null when empty/invalid.
  /// @param threshold Adaptive threshold (0 uses the options/default 4000).
  /// @returns The number of adaptive tiles.
  int AdaptiveTilePage(GridHash2D* complexity_grid, bool has_alpha_group,
                       const Rect* content_bounds, uint32_t threshold = 0);

  /// `getNumberOfTiles()` (0x140a40).
  /// @returns The tile count.
  int GetNumberOfTiles() const { return static_cast<int>(tiles_.size()); }

  /// `isComplexityRun()` (0x1409b0): mode 2 with current tile index -1.
  /// @returns true during the adaptive complexity run.
  bool IsComplexityRun() const {
    return options_.mode == TilingMode::kAdaptive && current_tile_ == -1;
  }

  /// `nextTile()` (0x1409d0): increments the current tile index and reports
  /// whether it is still inside the tile array.
  /// @returns true when a tile exists at the new index.
  bool NextTile();

  /// `getCurrentTile()` (0x1409f0): returns the current tile rectangle, or the
  /// page rectangle when the index is out of range (including -1).
  /// @returns Current tile/page rectangle.
  Rect GetCurrentTile() const;

  /// `getFlatteningPortForCurrentTile()` (0x140740): returns the clip and
  /// tile-array facts for the current tile.  Mode 2 at index -1 returns the
  /// adaptive complexity-run port (invalid clip + shared tile array).  Mode 0
  /// sets index 0 and uses the page clip.  An out-of-range index yields an
  /// invalid port.
  /// @returns The port descriptor.
  FlattenPortInfo GetFlatteningPortForCurrentTile();

  /// `getFlatteningPortForWholePage(bool)` (0x140680).  @p invalid_clip selects
  /// the normal-invalid clip sentinel used by the complexity-run/whole-page
  /// flow; otherwise the clip is the page rectangle.  The port always shares
  /// the manager's tile array.
  /// @param invalid_clip True to return an invalid clip rectangle.
  /// @returns The port descriptor.
  FlattenPortInfo GetFlatteningPortForWholePage(bool invalid_clip);

  /// @returns The current tile index (-1 during the adaptive complexity run).
  int current_tile_index() const { return current_tile_; }

  /// @returns The tile array (empty before mode 2's adaptive run or mode 1
  /// with non-positive dimensions).
  const std::vector<Rect>& GetTiles() const { return tiles_; }

  /// @returns The manager's page rectangle.
  Rect page_bounds() const { return page_bounds_; }

  /// @returns The configured tiling options.
  const TilingOptions& options() const { return options_; }

 private:
  Rect page_bounds_;
  TilingOptions options_;
  std::vector<Rect> tiles_;
  int current_tile_ = -1;
};

}  // namespace pdf_flatten

#endif  // PDF_FLATTEN_TILE_MANAGER_HPP_
