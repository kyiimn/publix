// Unit checks for the embedded tile manager port (§6.10–6.11).

#include "grid_heuristic.hpp"
#include "tile_manager.hpp"

#include <cmath>
#include <cstdio>
#include <stdexcept>

namespace {

using pdf_flatten::GridHash2D;
using pdf_flatten::Rect;
using pdf_flatten::TileManager;
using pdf_flatten::TilingMode;
using pdf_flatten::TilingOptions;

int g_failures = 0;

/// @param name Test label.
/// @param ok   Result flag.
void Check(const char* name, bool ok) {
  if (!ok) {
    std::printf("FAIL: %s\n", name);
    ++g_failures;
  }
}

/// @param a First rect.
/// @param b Second rect.
/// @returns true when all four coordinates match exactly.
bool SameRect(const Rect& a, const Rect& b) {
  return a.left == b.left && a.bottom == b.bottom && a.right == b.right &&
         a.top == b.top;
}

}  // namespace

/// Runs tile manager checks.
/// @returns 0 on success, 1 when any check fails.
int main() {
  const Rect page{0, 0, 144, 72};
  // Mode 0: no tile array; current port clip is the page rectangle.
  {
    TilingOptions o;
    o.mode = TilingMode::kNone;
    TileManager m(page, o);
    Check("mode0: zero tiles", m.GetNumberOfTiles() == 0);
    Check("mode0: not complexity run", !m.IsComplexityRun());
    const auto port = m.GetFlatteningPortForCurrentTile();
    Check("mode0: page clip", port.clip_valid && SameRect(port.clip, page));
    Check("mode0: shares tile array", port.has_tile_array);
    Check("mode0: current tile page rect",
          SameRect(m.GetCurrentTile(), page));
  }
  // Mode 1: cols x rows regular grid built at construction.
  {
    TilingOptions o;
    o.mode = TilingMode::kRegularGrid;
    o.cols = 2;
    o.rows = 2;
    TileManager m(page, o);
    Check("mode1: 4 tiles", m.GetNumberOfTiles() == 4);
    Check("mode1: current starts at 0", m.current_tile_index() == 0);
    Check("mode1: tile 0", SameRect(m.GetCurrentTile(), Rect{0, 0, 72, 36}));
    const auto p0 = m.GetFlatteningPortForCurrentTile();
    Check("mode1: port clip tile 0",
          p0.clip_valid && SameRect(p0.clip, Rect{0, 0, 72, 36}));
    Check("mode1: tile port has no shared array", !p0.has_tile_array);
    Check("mode1: next 1", m.NextTile() && m.current_tile_index() == 1);
    Check("mode1: tile 1", SameRect(m.GetCurrentTile(), Rect{72, 0, 144, 36}));
    Check("mode1: next 2", m.NextTile() && m.current_tile_index() == 2);
    Check("mode1: tile 2", SameRect(m.GetCurrentTile(), Rect{0, 36, 72, 72}));
    Check("mode1: next 3", m.NextTile() && m.current_tile_index() == 3);
    Check("mode1: tile 3", SameRect(m.GetCurrentTile(), Rect{72, 36, 144, 72}));
    Check("mode1: next 4 ends", !m.NextTile());
    const auto past = m.GetFlatteningPortForCurrentTile();
    Check("mode1: out-of-range port invalid", !past.clip_valid);
    Check("mode1: out-of-range current tile is page",
          SameRect(m.GetCurrentTile(), page));
  }
  // Mode 2: complexity run at -1, then adaptive tiles from the complexity
  // grid; no alpha group -> one content-bounds tile, invalid bounds -> none.
  {
    TilingOptions o;
    o.mode = TilingMode::kAdaptive;
    o.adaptive_threshold = 4000;
    TileManager m(page, o);
    Check("mode2: starts in complexity run", m.IsComplexityRun());
    const auto cr = m.GetFlatteningPortForCurrentTile();
    Check("mode2: complexity run invalid clip + array",
          !cr.clip_valid && cr.has_tile_array && cr.is_complexity_run);
    GridHash2D grid;
    grid.Init(page, /*a=*/2.0, /*max_bytes=*/0);
    grid.MarkRect(Rect{0, 0, 72, 72}, 100);
    const int n = m.AdaptiveTilePage(&grid, /*has_alpha_group=*/true,
                                     &page, 4000);
    Check("mode2: adaptive tiles produced", n > 0 &&
                                                m.GetNumberOfTiles() == n);
    Check("mode2: still complexity run until nextTile",
          m.IsComplexityRun() && m.current_tile_index() == -1);
    Check("mode2: nextTile enters tile 0", m.NextTile() &&
                                               !m.IsComplexityRun() &&
                                               m.current_tile_index() == 0);
    Check("mode2: tile 0 is a valid port",
          m.GetFlatteningPortForCurrentTile().clip_valid);

    TileManager no_alpha(page, o);
    const Rect content{10, 5, 100, 60};
    Check("mode2: no alpha -> one content tile",
          no_alpha.AdaptiveTilePage(&grid, false, &content, 4000) == 1 &&
              no_alpha.NextTile() &&
              SameRect(no_alpha.GetCurrentTile(), content));
    TileManager invalid(page, o);
    const Rect bad{0, 0, 0, 0};
    Check("mode2: invalid content bounds -> no tiles",
          invalid.AdaptiveTilePage(&grid, false, &bad, 4000) == 0);
    TileManager no_grid(page, o);
    Check("mode2: alpha group without grid -> no invented tile",
          no_grid.AdaptiveTilePage(nullptr, true, &content, 4000) == 0);
  }
  // Whole-page port helper and invalid page rectangle refusal.
  {
    TilingOptions o;
    TileManager m(page, o);
    const auto whole = m.GetFlatteningPortForWholePage(false);
    Check("whole page: page clip + tile array",
          whole.clip_valid && SameRect(whole.clip, page) &&
              whole.has_tile_array);
    const auto bad_clip = m.GetFlatteningPortForWholePage(true);
    Check("whole page: invalid clip sentinel",
          !bad_clip.clip_valid && bad_clip.has_tile_array);
    bool threw = false;
    try {
      TileManager bad(Rect{0, 0, 0, 0}, o);
      (void)bad;
    } catch (const std::invalid_argument&) {
      threw = true;
    }
    Check("manager: invalid page rect throws", threw);
  }
  if (g_failures == 0) {
    std::printf("tile_manager_test: all checks passed\n");
    return 0;
  }
  std::printf("tile_manager_test: %d failure(s)\n", g_failures);
  return 1;
}
