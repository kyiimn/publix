// AVHash2D grid heuristic — faithful implementation of the reverse-engineered
// cell-cost map (docs/REVERSE_ENGINEERING.md §6.1–6.7).

#include "grid_heuristic.hpp"

#include <algorithm>
#include <cmath>

namespace pdf_flatten {

void GridHash2D::Init(const Rect& bounds, double a, uint32_t max_cells_bytes) {
  bounds_ = bounds;
  const double w = bounds.Width();
  const double h = bounds.Height();

  // Cell size is 72.0 / a; a == 0 means "no subdivision factor", i.e. 72.0.
  cell_ = (a > 0.0) ? 72.0 / a : 72.0;

  if (w <= 0.0 || h <= 0.0 || cell_ <= 0.0) {
    gw_ = 0;
    gh_ = 0;
    cells_.clear();
    return;
  }

  gw_ = std::max(1, static_cast<int>(std::ceil(w / cell_)));
  gh_ = std::max(1, static_cast<int>(std::ceil(h / cell_)));

  // §6.1/§6.6: when the cell buffer (4 bytes per cell) exceeds the session
  // limit, widen the cell and recompute the grid once.
  if (max_cells_bytes > 0 &&
      static_cast<uint64_t>(gw_) * gh_ * 4 > max_cells_bytes) {
    cell_ = std::sqrt(w * h * 4.0 / static_cast<double>(max_cells_bytes));
    if (!(cell_ > 0.0)) {
      cell_ = 72.0;
    }
    gw_ = std::max(1, static_cast<int>(std::ceil(w / cell_)));
    gh_ = std::max(1, static_cast<int>(std::ceil(h / cell_)));
  }

  cells_.assign(static_cast<size_t>(gw_) * gh_, 0);
}

void GridHash2D::MarkRect(const Rect& rect, uint16_t code) {
  if (gw_ <= 0 || gh_ <= 0 || cells_.empty()) {
    return;
  }
  const int c0 = std::max(
      0, static_cast<int>(std::floor((rect.left - bounds_.left) / cell_)));
  const int c1 = std::min(
      gw_ - 1,
      static_cast<int>(std::floor((rect.right - bounds_.left) / cell_)));
  const int r0 = std::max(
      0, static_cast<int>(std::floor((rect.bottom - bounds_.bottom) / cell_)));
  const int r1 = std::min(
      gh_ - 1,
      static_cast<int>(std::floor((rect.top - bounds_.bottom) / cell_)));
  for (int y = r0; y <= r1; ++y) {
    for (int x = c0; x <= c1; ++x) {
      Cell(x, y) = code;
    }
  }
}

bool GridHash2D::IsAboveThreshold(int x, int y) const {
  if (x < 0 || y < 0 || x >= gw_ || y >= gh_) {
    return false;
  }
  return Cell(x, y) > threshold_;
}

int GridHash2D::GetNumComplexCells() const {
  int n = 0;
  for (const uint16_t v : cells_) {
    if (v > threshold_) {
      ++n;
    }
  }
  return n;
}

bool GridHash2D::TryExtendRight(int x0, int* x1, int y0, int y1,
                                uint32_t* budget, int* count) {
  (void)x0;
  if (*x1 >= gw_) {
    return false;
  }
  const uint32_t edge = static_cast<uint32_t>(y1 - y0);
  if (*budget < edge) {
    return false;
  }
  for (int y = y0; y < y1; ++y) {
    if (Cell(*x1, y) <= threshold_) {
      return false;
    }
  }
  for (int y = y0; y < y1; ++y) {
    Cell(*x1, y) = 0;
  }
  ++*x1;
  *budget -= edge;
  *count += static_cast<int>(edge);
  return true;
}

bool GridHash2D::TryExtendUp(int x0, int x1, int y0, int* y1,
                             uint32_t* budget, int* count) {
  (void)y0;
  if (*y1 >= gh_) {
    return false;
  }
  const uint32_t edge = static_cast<uint32_t>(x1 - x0);
  if (*budget < edge) {
    return false;
  }
  for (int x = x0; x < x1; ++x) {
    if (Cell(x, *y1) <= threshold_) {
      return false;
    }
  }
  for (int x = x0; x < x1; ++x) {
    Cell(x, *y1) = 0;
  }
  ++*y1;
  *budget -= edge;
  *count += static_cast<int>(edge);
  return true;
}

bool GridHash2D::TryExtendLeft(int* x0, int x1, int y0, int y1,
                               uint32_t* budget, int* count) {
  (void)x1;
  if (*x0 <= 0) {
    return false;
  }
  const uint32_t edge = static_cast<uint32_t>(y1 - y0);
  if (*budget < edge) {
    return false;
  }
  for (int y = y0; y < y1; ++y) {
    if (Cell(*x0 - 1, y) <= threshold_) {
      return false;
    }
  }
  for (int y = y0; y < y1; ++y) {
    Cell(*x0 - 1, y) = 0;
  }
  --*x0;
  *budget -= edge;
  *count += static_cast<int>(edge);
  return true;
}

bool GridHash2D::TryExtendDown(int x0, int x1, int* y0, int y1,
                               uint32_t* budget, int* count) {
  (void)y1;
  if (*y0 <= 0) {
    return false;
  }
  const uint32_t edge = static_cast<uint32_t>(x1 - x0);
  if (*budget < edge) {
    return false;
  }
  for (int x = x0; x < x1; ++x) {
    if (Cell(x, *y0 - 1) <= threshold_) {
      return false;
    }
  }
  for (int x = x0; x < x1; ++x) {
    Cell(x, *y0 - 1) = 0;
  }
  --*y0;
  *budget -= edge;
  *count += static_cast<int>(edge);
  return true;
}

bool GridHash2D::GetNextTile(Rect* rect, int* count, uint32_t max_cells) {
  if (rect == nullptr || count == nullptr || gw_ <= 0 || gh_ <= 0) {
    return false;
  }

  // §2.2.2 step 1: first complex cell in cursor (row-major) order.
  int seed_x = -1;
  int seed_y = -1;
  for (int y = 0; y < gh_ && seed_x < 0; ++y) {
    for (int x = 0; x < gw_; ++x) {
      if (Cell(x, y) > threshold_) {
        seed_x = x;
        seed_y = y;
        break;
      }
    }
  }
  if (seed_x < 0) {
    return false;
  }

  int x0 = seed_x;
  int y0 = seed_y;
  int x1 = seed_x + 1;
  int y1 = seed_y + 1;
  Cell(seed_x, seed_y) = 0;
  int written = 1;
  uint32_t budget = (max_cells > 0) ? max_cells - 1 : 0xFFFFFFFFu;

  // §2.2.2 steps 2–3: grow one row/column at a time while the new edge is
  // wholly complex and the budget covers it; stop when nothing grows.
  bool grown = true;
  while (grown) {
    grown = false;
    if (TryExtendRight(x0, &x1, y0, y1, &budget, &written)) {
      grown = true;
    }
    if (TryExtendUp(x0, x1, y0, &y1, &budget, &written)) {
      grown = true;
    }
    if (TryExtendLeft(&x0, x1, y0, y1, &budget, &written)) {
      grown = true;
    }
    if (TryExtendDown(x0, x1, &y0, y1, &budget, &written)) {
      grown = true;
    }
  }

  rect->left = bounds_.left + static_cast<float>(x0 * cell_);
  rect->bottom = bounds_.bottom + static_cast<float>(y0 * cell_);
  rect->right = bounds_.left + static_cast<float>(x1 * cell_);
  rect->top = bounds_.bottom + static_cast<float>(y1 * cell_);
  *count = written;
  return true;
}

std::vector<Rect> GridHash2D::DetermineAdaptiveTileBoundaries(
    uint32_t threshold) {
  if (threshold == 0) {
    threshold = 4000;  // §2.2.3 step 1 default
  }
  std::vector<Rect> tiles;
  if (gw_ <= 0 || gh_ <= 0) {
    return tiles;
  }

  std::vector<uint8_t> label(static_cast<size_t>(gw_) * gh_, 0);
  int labelled = 0;
  const int total = gw_ * gh_;

  while (labelled < total) {
    // §2.2.3 step 2: seed at the unlabelled cell with the largest value
    // (0-valued cells also seed, so the whole grid is covered).
    int sx = -1;
    int sy = -1;
    uint16_t best = 0;
    bool have_seed = false;
    for (int y = 0; y < gh_; ++y) {
      for (int x = 0; x < gw_; ++x) {
        if (label[y * gw_ + x] != 0) {
          continue;
        }
        if (!have_seed || Cell(x, y) > best) {
          best = Cell(x, y);
          sx = x;
          sy = y;
          have_seed = true;
        }
      }
    }
    if (!have_seed) {
      break;
    }

    int x0 = sx;
    int y0 = sy;
    int x1 = sx + 1;
    int y1 = sy + 1;
    uint32_t accumulated = Cell(sx, sy);
    label[sy * gw_ + sx] = 1;
    ++labelled;

    // Direction order: right, up, left, down (ties favour the later-checked
    // direction, §2.2.3 step 3).
    bool right_alive = true;
    bool up_alive = true;
    bool left_alive = true;
    bool down_alive = true;

    while (true) {
      struct Candidate {
        int dir;       // 0=right, 1=up, 2=left, 3=down
        int len;       // new edge length (cells)
        uint32_t sum;  // new edge value sum
      };
      std::vector<Candidate> cands;

      if (right_alive) {
        if (x1 >= gw_) {
          right_alive = false;
        } else {
          uint32_t s = 0;
          for (int y = y0; y < y1; ++y) s += Cell(x1, y);
          if (accumulated + s > threshold) {
            right_alive = false;
          } else {
            cands.push_back({0, y1 - y0, s});
          }
        }
      }
      if (up_alive) {
        if (y1 >= gh_) {
          up_alive = false;
        } else {
          uint32_t s = 0;
          for (int x = x0; x < x1; ++x) s += Cell(x, y1);
          if (accumulated + s > threshold) {
            up_alive = false;
          } else {
            cands.push_back({1, x1 - x0, s});
          }
        }
      }
      if (left_alive) {
        if (x0 <= 0) {
          left_alive = false;
        } else {
          uint32_t s = 0;
          for (int y = y0; y < y1; ++y) s += Cell(x0 - 1, y);
          if (accumulated + s > threshold) {
            left_alive = false;
          } else {
            cands.push_back({2, y1 - y0, s});
          }
        }
      }
      if (down_alive) {
        if (y0 <= 0) {
          down_alive = false;
        } else {
          uint32_t s = 0;
          for (int x = x0; x < x1; ++x) s += Cell(x, y0 - 1);
          if (accumulated + s > threshold) {
            down_alive = false;
          } else {
            cands.push_back({3, x1 - x0, s});
          }
        }
      }

      if (cands.empty()) {
        break;  // §2.2.3 step 4: emit the rectangle
      }

      // Keep only the longest viable edge; ties favour the later candidate.
      int chosen = cands.front().dir;
      int best_len = cands.front().len;
      uint32_t chosen_sum = cands.front().sum;
      for (const Candidate& c : cands) {
        if (c.len >= best_len) {
          chosen = c.dir;
          best_len = c.len;
          chosen_sum = c.sum;
        }
      }

      // Extend and label the chosen edge.
      if (chosen == 0) {  // right
        for (int y = y0; y < y1; ++y) {
          label[y * gw_ + x1] = 1;
          ++labelled;
        }
        ++x1;
      } else if (chosen == 1) {  // up
        for (int x = x0; x < x1; ++x) {
          label[y1 * gw_ + x] = 1;
          ++labelled;
        }
        ++y1;
      } else if (chosen == 2) {  // left
        for (int y = y0; y < y1; ++y) {
          label[y * gw_ + (x0 - 1)] = 1;
          ++labelled;
        }
        --x0;
      } else {  // down
        for (int x = x0; x < x1; ++x) {
          label[(y0 - 1) * gw_ + x] = 1;
          ++labelled;
        }
        --y0;
      }
      accumulated += chosen_sum;
    }

    tiles.push_back(Rect{
        bounds_.left + static_cast<float>(x0 * cell_),
        bounds_.bottom + static_cast<float>(y0 * cell_),
        bounds_.left + static_cast<float>(x1 * cell_),
        bounds_.bottom + static_cast<float>(y1 * cell_),
    });
  }

  return tiles;
}

}  // namespace pdf_flatten
