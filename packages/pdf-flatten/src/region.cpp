// Implementation of region decomposition (milestone M2).

#include "region.hpp"

#include "fpdf_edit.h"

#include <algorithm>

namespace pdf_flatten {

bool GetObjectBounds(FPDF_PAGEOBJECT obj, Rect* out) {
  if (obj == nullptr || out == nullptr) {
    return false;
  }
  float left = 0, bottom = 0, right = 0, top = 0;
  if (!FPDFPageObj_GetBounds(obj, &left, &bottom, &right, &top)) {
    return false;
  }
  out->left = left;
  out->bottom = bottom;
  out->right = right;
  out->top = top;
  return true;
}

std::vector<Rect> DecomposeRegions(const std::vector<Rect>& transparent) {
  if (transparent.empty()) {
    return {};
  }

  std::vector<float> xs;
  std::vector<float> ys;
  xs.reserve(transparent.size() * 2);
  ys.reserve(transparent.size() * 2);
  for (const Rect& r : transparent) {
    xs.push_back(r.left);
    xs.push_back(r.right);
    ys.push_back(r.bottom);
    ys.push_back(r.top);
  }
  std::sort(xs.begin(), xs.end());
  std::sort(ys.begin(), ys.end());
  xs.erase(std::unique(xs.begin(), xs.end()), xs.end());
  ys.erase(std::unique(ys.begin(), ys.end()), ys.end());

  std::vector<Rect> cells;
  for (size_t i = 0; i + 1 < xs.size(); ++i) {
    for (size_t j = 0; j + 1 < ys.size(); ++j) {
      const Rect cell{xs[i], ys[j], xs[i + 1], ys[j + 1]};
      bool covered = false;
      for (const Rect& r : transparent) {
        if (cell.left >= r.left && cell.right <= r.right &&
            cell.bottom >= r.bottom && cell.top <= r.top) {
          covered = true;
          break;
        }
      }
      if (covered) {
        cells.push_back(cell);
      }
    }
  }
  return cells;
}

}  // namespace pdf_flatten
