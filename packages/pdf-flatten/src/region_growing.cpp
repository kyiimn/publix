// Adaptive region decomposition over a grid of transparent-object coverage.
//
// Modelled on AVHash2D::getNextTile (a rectangle grown from a seed cell through
// qualifying cells), not a bit-exact port of it. The differences are listed in
// docs/REVERSE_ENGINEERING.md under "구현과 바이너리의 차이".

#include "region_growing.hpp"

#include <algorithm>
#include <cmath>
#include <vector>

namespace pdf_flatten {

std::vector<Rect> DecomposeAdaptiveRegions(const std::vector<Rect>& transparent,
                                           const Rect& page_bounds,
                                           float cell_size, float threshold) {
  if (transparent.empty() || cell_size <= 0.0f) {
    return {};
  }

  const float page_w = page_bounds.right - page_bounds.left;
  const float page_h = page_bounds.top - page_bounds.bottom;
  const int gw = std::max(1, static_cast<int>(std::ceil(page_w / cell_size)));
  const int gh = std::max(1, static_cast<int>(std::ceil(page_h / cell_size)));

  // Weighted cost map: cell cost = overlap count (transparent objects covering
  // the cell). Overlapping transparent objects raise the cost.
  std::vector<int> cost(static_cast<size_t>(gw) * gh, 0);
  for (const Rect& r : transparent) {
    const int c0 = std::max(0, static_cast<int>(std::floor((r.left - page_bounds.left) / cell_size)));
    const int c1 = std::min(gw - 1, static_cast<int>(std::floor((r.right - page_bounds.left) / cell_size)));
    const int r0 = std::max(0, static_cast<int>(std::floor((r.bottom - page_bounds.bottom) / cell_size)));
    const int r1 = std::min(gh - 1, static_cast<int>(std::floor((r.top - page_bounds.bottom) / cell_size)));
    for (int j = r0; j <= r1; ++j) {
      for (int i = c0; i <= c1; ++i) {
        ++cost[static_cast<size_t>(j) * gw + i];
      }
    }
  }

  std::vector<uint8_t> claimed(static_cast<size_t>(gw) * gh, 0);
  std::vector<Rect> tiles;

  while (true) {
    int seed_i = -1, seed_j = -1, best = 0;
    for (int j = 0; j < gh; ++j) {
      for (int i = 0; i < gw; ++i) {
        const size_t idx = static_cast<size_t>(j) * gw + i;
        if (claimed[idx] == 0 && cost[idx] > best) {
          best = cost[idx];
          seed_i = i;
          seed_j = j;
        }
      }
    }
    if (seed_i < 0) {
      break;
    }

    int top = seed_j, bottom = seed_j, left = seed_i, right = seed_i;
    int total = cost[static_cast<size_t>(seed_j) * gw + seed_i];
    claimed[static_cast<size_t>(seed_j) * gw + seed_i] = 1;

    bool grown = true;
    while (grown) {
      grown = false;

      // Direction: 0=up, 1=down, 2=left, 3=right.
      for (int d = 0; d < 4; ++d) {
        // New edge (one row or column) added by extending in direction d.
        int e_j0, e_j1, e_i0, e_i1;
        if (d == 0) {          // up: row top-1
          e_j0 = e_j1 = top - 1;
          e_i0 = left;
          e_i1 = right;
        } else if (d == 1) {   // down: row bottom+1
          e_j0 = e_j1 = bottom + 1;
          e_i0 = left;
          e_i1 = right;
        } else if (d == 2) {   // left: col left-1
          e_i0 = e_i1 = left - 1;
          e_j0 = top;
          e_j1 = bottom;
        } else {               // right: col right+1
          e_i0 = e_i1 = right + 1;
          e_j0 = top;
          e_j1 = bottom;
        }
        if (e_j0 < 0 || e_j1 >= gh || e_i0 < 0 || e_i1 >= gw) {
          continue;
        }

        int edge_cost = 0;
        for (int j = e_j0; j <= e_j1; ++j) {
          for (int i = e_i0; i <= e_i1; ++i) {
            edge_cost += cost[static_cast<size_t>(j) * gw + i];
          }
        }
        if (edge_cost == 0 || static_cast<float>(total + edge_cost) > threshold) {
          continue;  // Empty edge or exceeds the cost budget.
        }

        if (d == 0) {
          top = e_j0;
        } else if (d == 1) {
          bottom = e_j1;
        } else if (d == 2) {
          left = e_i0;
        } else {
          right = e_i1;
        }
        for (int j = e_j0; j <= e_j1; ++j) {
          for (int i = e_i0; i <= e_i1; ++i) {
            claimed[static_cast<size_t>(j) * gw + i] = 1;
          }
        }
        total += edge_cost;
        grown = true;
      }
    }

    tiles.push_back(Rect{
        page_bounds.left + left * cell_size,
        page_bounds.bottom + top * cell_size,
        page_bounds.left + (right + 1) * cell_size,
        page_bounds.bottom + (bottom + 1) * cell_size,
    });
  }

  return tiles;
}

}  // namespace pdf_flatten
