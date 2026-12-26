// AVHash2D grid heuristic — faithful implementation of the reverse-engineered
// cell-cost map (docs/REVERSE_ENGINEERING.md §6.1–6.7).

#include "grid_heuristic.hpp"

#include <algorithm>
#include <cmath>
#include <functional>
#include <utility>

namespace pdf_flatten {

namespace {

/// Grid page→cell matrix (float32), computed as `AVHash2D::init` (§6.36):
/// `sx = gw / width`, `sy = gh / height`, `tx = (-left) * sx`,
/// `ty = -(sy * bottom)` — all single precision.
struct GridMatrix {
  float sx = 1.0f;
  float sy = 1.0f;
  float tx = 0.0f;
  float ty = 0.0f;
};

/// Builds the grid page→cell matrix in single precision (`AVHash2D::init`).
///
/// @param bounds Page-space rectangle covered by the grid.
/// @param gw     Grid columns.
/// @param gh     Grid rows.
/// @returns The float32 page→cell matrix.
GridMatrix MakeGridMatrix(const Rect& bounds, int gw, int gh) {
  const float x0 = bounds.left;
  const float y0 = bounds.bottom;
  const float w = bounds.right - bounds.left;  // float, like the SDK rect
  const float h = bounds.top - bounds.bottom;
  GridMatrix m;
  m.sx = static_cast<float>(gw) / w;
  m.sy = static_cast<float>(gh) / h;
  m.tx = ((-x0) * m.sx - 0.0f * y0) + 0.0f;
  m.ty = ((-x0) * 0.0f - m.sy * y0) + 0.0f;
  return m;
}

/// Transforms a page-space point by the grid matrix in float32, in the same
/// `(m0*x + m2*y) + m4` order `DevicePathFixed` uses (§6.36).
///
/// @param m Grid page→cell matrix.
/// @param p Page-space point.
/// @returns Cell-space point (float32 values stored as double).
Pt ApplyGridMatrix(const GridMatrix& m, const Pt& p) {
  const float x = static_cast<float>(p.x);
  const float y = static_cast<float>(p.y);
  const float cx = (m.sx * x + 0.0f * y) + m.tx;
  const float cy = (0.0f * x + m.sy * y) + m.ty;
  return Pt{static_cast<double>(cx), static_cast<double>(cy)};
}

/// Flattens an SDK path into page-space polygons (float32 values) with the
/// SDK curve flattener at tolerance @p tol.
///
/// @param path SDK path (subpaths of move/line/cubic segments).
/// @param tol  `flattenCurve` tolerance (`this+0x30`).
/// @returns Polygons in page space.
std::vector<std::vector<Pt>> FlattenSdkPath(const SdkPath& path, float tol) {
  std::vector<std::vector<Pt>> out;
  out.reserve(path.size());
  for (const auto& sp : path) {
    std::vector<Pt> pts;
    for (const SdkSeg& seg : sp) {
      if (seg.kind == 0) {
        pts.clear();
        pts.push_back(seg.p0);
      } else if (seg.kind == 1) {
        pts.push_back(seg.p0);
      } else if (seg.kind == 2 && !pts.empty()) {
        FlattenCurveSdk(pts.back(), seg.p0, seg.p1, seg.p2, tol, 0, &pts);
      } else if (seg.kind == 3 && !pts.empty()) {
        pts.push_back(pts.front());  // close-path: line back to the start
      }
    }
    if (!pts.empty()) {
      out.push_back(std::move(pts));
    }
  }
  return out;
}

/// Flattens an SDK path for `AVHash2D::stroke` while preserving each
/// subpath's open/closed state. `AVFlattenCurvePathStreamAPI` in the binary
/// receives the live path (not a polygon list), so a stroke of an open path
/// must stay open for end caps; only an explicit close-path produces a close
/// op.
///
/// @param path SDK path (subpaths of move/line/cubic/close segments).
/// @param tol  `flattenCurve` tolerance (squared distance threshold).
/// @returns Flattened SDK path with line segments and preserved closes.
SdkPath FlattenSdkPathForStroke(const SdkPath& path, float tol) {
  SdkPath out;
  for (const auto& sp : path) {
    std::vector<Pt> pts;
    bool closed = false;
    for (const SdkSeg& seg : sp) {
      if (seg.kind == 0) {
        pts.clear();
        pts.push_back(seg.p0);
      } else if (seg.kind == 1) {
        if (!pts.empty()) pts.push_back(seg.p0);
      } else if (seg.kind == 2 && !pts.empty()) {
        FlattenCurveSdk(pts.back(), seg.p0, seg.p1, seg.p2, tol, 0, &pts);
      } else if (seg.kind == 3) {
        closed = true;
      }
    }
    if (pts.empty()) continue;
    std::vector<SdkSeg> fsp;
    fsp.reserve(pts.size() + (closed ? 1 : 0));
    for (size_t i = 0; i < pts.size(); ++i) {
      SdkSeg s;
      s.kind = (i == 0) ? 0 : 1;
      s.p0 = pts[i];
      fsp.push_back(s);
    }
    if (closed) {
      fsp.push_back(SdkSeg{3, Pt{}, Pt{}, Pt{}});
    }
    out.push_back(std::move(fsp));
  }
  return out;
}

}  // namespace

void GridHash2D::Init(const Rect& bounds, double a, uint32_t max_cells_bytes) {
  bounds_ = bounds;
  // AVHash2D::init (0x26c280) lays the grid out in float32 (§6.36):
  // width/height are float differences of the rect fields,
  // cell = 72.0f / a (a == 0 → 72.0f), grid dims = ceilf(width / cell)
  // (divps + roundps ceil), and one widening pass
  // cell = sqrtf(width * height * 4 / max_cells_bytes) when
  // gw * gh * 4.0f exceeds the session cell-buffer limit.
  const float w = bounds.right - bounds.left;
  const float h = bounds.top - bounds.bottom;
  const float af = static_cast<float>(a);
  float cell_f = (af > 0.0f) ? (72.0f / af) : 72.0f;
  if (!(w > 0.0f) || !(h > 0.0f) || !(cell_f > 0.0f)) {
    cell_ = 0.0;
    gw_ = 0;
    gh_ = 0;
    cells_.clear();
    mask_.clear();
    return;
  }
  int gw = static_cast<int>(std::ceil(w / cell_f));
  int gh = static_cast<int>(std::ceil(h / cell_f));
  if (gw < 1) gw = 1;
  if (gh < 1) gh = 1;
  if (max_cells_bytes > 0 &&
      (static_cast<float>(gw) * static_cast<float>(gh)) * 4.0f >
          static_cast<float>(max_cells_bytes)) {
    cell_f = std::sqrt((w * h * 4.0f) / static_cast<float>(max_cells_bytes));
    if (!(cell_f > 0.0f)) {
      cell_f = 72.0f;
    }
    gw = static_cast<int>(std::ceil(w / cell_f));
    gh = static_cast<int>(std::ceil(h / cell_f));
    if (gw < 1) gw = 1;
    if (gh < 1) gh = 1;
  }
  cell_ = static_cast<double>(cell_f);
  gw_ = gw;
  gh_ = gh;

  cells_.assign(static_cast<size_t>(gw_) * gh_, 0);
  mask_.assign(static_cast<size_t>(gw_) * gh_, 1);  // no clip → all eligible
}

void GridHash2D::MarkRect(const Rect& rect, uint16_t code) {
  if (gw_ <= 0 || gh_ <= 0 || cells_.empty()) {
    return;
  }
  // DQ span rule in the float32 cell space: [floor(x0), ceil(x1)) columns and
  // [floor(y0), ceil(y1)) rows (a rectangle ending on a cell boundary covers
  // only the cells below it).
  const GridMatrix gm = MakeGridMatrix(bounds_, gw_, gh_);
  const Pt a = ApplyGridMatrix(gm, Pt{rect.left, rect.bottom});
  const Pt b = ApplyGridMatrix(gm, Pt{rect.right, rect.top});
  const int c0 = std::max(0, static_cast<int>(std::floor(a.x)));
  const int c1 = std::min(gw_, static_cast<int>(std::ceil(b.x)));
  const int r0 = std::max(0, static_cast<int>(std::floor(a.y)));
  const int r1 = std::min(gh_, static_cast<int>(std::ceil(b.y)));
  for (int y = r0; y < r1; ++y) {
    for (int x = c0; x < c1; ++x) {
      Cell(x, y) = code;
    }
  }
}

void GridHash2D::AddOutline(const SdkPath& subpaths) {
  if (gw_ <= 0 || gh_ <= 0 || cells_.empty() || !(cell_ > 0.0)) {
    return;
  }

  // §6.35 scanLine's increment: only cells inside the clip mask (the binary's
  // second grid) and already marked by phase 0/1 grow; 0xFFFF saturates and
  // cells outside the grid are ignored.
  auto bump = [this](int x, int y) {
    if (x < 0 || y < 0 || x >= gw_ || y >= gh_) {
      return;
    }
    if (!mask_.empty() && mask_[static_cast<size_t>(y) * gw_ + x] == 0) {
      return;
    }
    uint16_t& v = Cell(x, y);
    if (v == 0 || v == 0xFFFF) {
      return;
    }
    v = static_cast<uint16_t>(v + 1);
  };

  const GridMatrix gm = MakeGridMatrix(bounds_, gw_, gh_);
  // `AVPathSegmentMarker::lineTo` / `curveTo` transform points to cell space
  // in float32 first; `scanLine` then works on those float32 cell
  // coordinates. `moveTo` sets both the subpath start (`this+0x20`) and the
  // current point (`this+0x28`).
  auto cell_pt = [&gm](const Pt& p) {
    const float x = static_cast<float>(p.x);
    const float y = static_cast<float>(p.y);
    return std::pair<float, float>{(gm.sx * x + 0.0f * y) + gm.tx,
                                   (0.0f * x + gm.sy * y) + gm.ty};
  };
  const auto floor_i = [](float v) { return static_cast<int>(std::floor(v)); };

  // `AVPathSegmentMarker::scanLine` (0x252ea0): dominant-axis float32
  // stepping (`|dy| <= |dx|` → x dominant), `roundss` floor to cell indices,
  // bumping grid1 at rows/columns only when grid2 (the clip mask) and grid1
  // are both non-zero; 0xFFFF saturates (0xFFFF+1 wraps to 0 → 0xFFFF).
  std::function<void(float, float, float, float)> scan_line;
  scan_line = [&](float x1, float y1, float x2, float y2) {
    if (std::fabs(y2 - y1) <= std::fabs(x2 - x1)) {
      // x dominant: smaller-x endpoint first (ties pick p2).
      float xa = x1, ya = y1, xb = x2, yb = y2;
      if (x2 <= x1) {
        xa = x2; ya = y2; xb = x1; yb = y1;
      }
      const int i0 = floor_i(xa);
      const int i1 = floor_i(xb);
      if (i1 != i0) {
        if (!(i0 <= i1)) return;
        const float step = (yb - ya) / static_cast<float>(i1 - i0);
        float y = ya;
        for (int i = i0; i != i1; ++i, y += step) {
          bump(i, floor_i(y));
        }
      } else {
        bump(i0, floor_i(ya));
      }
    } else {
      // y dominant: smaller-y endpoint first.
      float xa = x1, ya = y1, xb = x2, yb = y2;
      if (y2 < y1) {
        xa = x2; ya = y2; xb = x1; yb = y1;
      }
      const int j0 = floor_i(ya);
      const int j1 = floor_i(yb);
      if (j1 != j0) {
        if (!(j0 <= j1)) return;
        const float step = (xb - xa) / static_cast<float>(j1 - j0);
        float x = xa;
        for (int j = j0; j != j1; ++j, x += step) {
          bump(floor_i(x), j);
        }
      } else {
        bump(floor_i(xa), j0);
      }
    }
  };

  // `AVFlattenCurvePathStreamAPI::flattenCurve` in cell space: flat pieces
  // emit scanLine(p0, p3). The marker's tolerance (`this+0x30`) is 0.0625 in
  // squared cell units (§6.36).
  std::function<void(float, float, float, float, float, float, float, float,
                     int)>
      flatten_cell;
  flatten_cell = [&](float x0, float y0, float x1, float y1, float x2,
                     float y2, float x3, float y3, int depth) {
    const float dx = x3 - x0;
    const float dy = y3 - y0;
    bool split = false;
    {
      const float ex = x1 - (dx * 0.33333334f + x0);
      const float ey = y1 - (dy * 0.33333334f + y0);
      if (0.0625f <= ex * ex + ey * ey) {
        split = depth < 17;
      } else if (depth < 17) {
        const float fx = x2 - (dx * 0.6666667f + x0);
        const float fy = y2 - (dy * 0.6666667f + y0);
        split = 0.0625f <= fx * fx + fy * fy;
      }
    }
    if (!split) {
      scan_line(x0, y0, x3, y3);
      return;
    }
    const float ax = (x1 - x0) * 0.5f + x0;
    const float ay = (y1 - y0) * 0.5f + y0;
    const float cx = (x3 - x2) * 0.5f + x2;
    const float cy = (y3 - y2) * 0.5f + y2;
    const float mx = (x2 - x1) * 0.5f + x1;
    const float my = (y2 - y1) * 0.5f + y1;
    const float bx = (mx - ax) * 0.5f + ax;
    const float by = (my - ay) * 0.5f + ay;
    const float rx = (cx - mx) * 0.5f + mx;
    const float ry = (cy - my) * 0.5f + my;
    const float qx = (rx - bx) * 0.5f + bx;
    const float qy = (ry - by) * 0.5f + by;
    flatten_cell(x0, y0, ax, ay, bx, by, qx, qy, depth + 1);
    flatten_cell(qx, qy, rx, ry, cx, cy, x3, y3, depth + 1);
  };

  // Walk the SDK segments like `AVPath::draw` → marker stream API: moveTo,
  // lineTo, curveTo (flatten in cell space), and closePath (scan the closing
  // chord back to the subpath start, then current = start). Unclosed
  // subpaths have no implicit closing edge in the outline scan.
  for (const auto& sp : subpaths) {
    bool has = false;
    float sx = 0.0f, sy = 0.0f;
    float cx = 0.0f, cy = 0.0f;
    for (const SdkSeg& seg : sp) {
      if (seg.kind == 0) {
        const auto p = cell_pt(seg.p0);
        sx = cx = p.first;
        sy = cy = p.second;
        has = true;
      } else if (seg.kind == 1) {
        if (!has) continue;
        const auto p = cell_pt(seg.p0);
        scan_line(cx, cy, p.first, p.second);
        cx = p.first;
        cy = p.second;
      } else if (seg.kind == 2) {
        if (!has) continue;
        const auto c1 = cell_pt(seg.p0);
        const auto c2 = cell_pt(seg.p1);
        const auto e = cell_pt(seg.p2);
        flatten_cell(cx, cy, c1.first, c1.second, c2.first, c2.second, e.first,
                     e.second, 0);
        cx = e.first;
        cy = e.second;
      } else if (seg.kind == 3) {
        if (!has) continue;
        scan_line(cx, cy, sx, sy);
        cx = sx;
        cy = sy;
      }
    }
  }
}

namespace {

/// One edge's crossing interval within a scanline band, in 16.16 fixed point
/// (the binary's `_t_BRVFixedPoint`).
struct BandCrossing {
  int64_t x0 = 0;  ///< Leftmost x the edge sweeps inside the band (fixed).
  int64_t x1 = 0;  ///< Rightmost x the edge sweeps inside the band (fixed).
  int dir = 0;     ///< Winding contribution: +1 upward edge, -1 downward.
  /// First and last scanline band the whole edge occupies. `DQReduce3TStroke_T`
  /// suppresses the wide-span nudge on these edge-boundary rows (the per-span
  /// `+0x11` byte set by `ReduceLine_T<...,true>`, e.g. 0x49db1d / 0x49dc7d);
  /// interior rows carry 0. Used only by the stroke path.
  int top_row = 0;
  int bot_row = 0;
};

/// Converts a float32 cell coordinate to 16.16 fixed, matching
/// `DevicePathFixed<int, _t_BRVFixedPoint, ...>`: `floor(v * 65536.0f + 0.5f)`
/// evaluated in single precision (`roundss` floor + `cvttss2si`).
///
/// @param v Cell coordinate (float32).
/// @returns 16.16 fixed-point value.
int64_t ToFixed(float v) {
  return static_cast<int64_t>(std::floor(v * 65536.0f + 0.5f));
}

/// `AGMFixMul(long, long)`: 16.16 multiply. Small non-negative operands use
/// the truncating `(int32)((product) >> 16)` path; other operands use the
/// rounding `(a * b + 0x8000) >> 16` path (with the same clamps).
///
/// @param a First 16.16 operand.
/// @param b Second 16.16 operand.
/// @returns 16.16 product.
int64_t FixMul(int64_t a, int64_t b) {
  const auto in_range = [](int64_t v) {
    return v >= 0 && static_cast<uint64_t>(v) < 0x80000000ull;
  };
  if (in_range(a) && in_range(b)) {
    const uint64_t p = static_cast<uint64_t>(a) * static_cast<uint64_t>(b);
    return static_cast<int64_t>(
        static_cast<int32_t>(static_cast<uint32_t>(p >> 16)));
  }
  const double d = static_cast<double>(a) * static_cast<double>(b);
  if (d >= 9223372036854775808.0) {
    return 0x7ffffffffffffff0ll;
  }
  if (d <= -9223372036854775808.0) {
    return -0x7ffffffffffffff0ll;
  }
  return ((a * b) + 0x8000) >> 16;
}

/// `AGMFixDiv(long, long)`: 16.16 divide. Operands in `[0, 2^31)` use the
/// single-precision `(float)a / (float)b * 65536.0f` truncation; other
/// operands use double with round-half-away-from-zero.
///
/// @param a Dividend (16.16 or any integer pair).
/// @param b Divisor.
/// @returns 16.16 quotient.
int64_t FixDiv(int64_t a, int64_t b) {
  const auto in_range = [](int64_t v) {
    return v >= 0 && static_cast<uint64_t>(v) < 0x80000000ull;
  };
  if (in_range(a) && in_range(b)) {
    const float q = (static_cast<float>(a) / static_cast<float>(b)) * 65536.0f;
    if (q > 2147483648.0f) {
      return 0x7fffffffll;
    }
    if (q < -2147483648.0f) {
      return -0x80000000ll;
    }
    return static_cast<int64_t>(static_cast<int32_t>(q));
  }
  const double q = (static_cast<double>(a) / static_cast<double>(b)) * 65536.0;
  if (q >= 9223372036854775808.0) {
    return 0x7ffffffffffffff0ll;
  }
  if (q <= -9223372036854775808.0) {
    return -0x7ffffffffffffff0ll;
  }
  return static_cast<int64_t>(q + (q < 0.0 ? -0.5 : 0.5));
}

/// 16.16 multiply with the `AGMFixMul(int,int)` overload — the `short,int`
/// DQ instantiation that `RasterPathPaintServer_Create` selects when the path
/// bounds stay strictly inside ±16001 (`_DAT_006fc4f0`). The 64-bit product is
/// shifted right by 16 with no rounding (negative operands included).
///
/// @param a First 16.16 operand.
/// @param b Second 16.16 operand.
/// @returns 16.16 product (low 32 bits).
int64_t FixMulInt(int64_t a, int64_t b) {
  const uint64_t p = static_cast<uint64_t>(a) * static_cast<uint64_t>(b);
  return static_cast<int32_t>(static_cast<uint32_t>(p >> 16));
}

/// `AGMFixDiv(int,int)`: single-precision `(float)a / (float)b * 65536.0f`
/// truncated toward zero (always float32; no double fallback on negative
/// operands).
///
/// @param a Dividend.
/// @param b Divisor.
/// @returns 16.16 quotient.
int64_t FixDivInt(int64_t a, int64_t b) {
  const float q = (static_cast<float>(a) / static_cast<float>(b)) * 65536.0f;
  if (q > 2147483648.0f) {
    return 0x7fffffff;
  }
  if (q < -2147483648.0f) {
    return -0x80000000;
  }
  return static_cast<int32_t>(q);
}

/// Converts one clip layer (closed subpaths) into the cell mask with the
/// binary's non-AA scanline span rule (§6.36).
///
/// Pipeline (mirrors `DevicePathFixed` → `ReduceLine_T` → `DQReduce3Fill_T`):
/// device coordinates are converted from float32 to 16.16 fixed
/// (`ToFixed`); every edge contributes the x-range it sweeps across the row
/// band `[y, y+1]` (half-open at its upper endpoint), interpolated with
/// `FixDiv`/`FixMul` and stepped per row; the crossings are ordered by their
/// left end and paired by non-zero winding (or even-odd parity for `W*`); the
/// emitted pixel span is `[floor(left), ceil(right))` — widened to one cell
/// when empty (`(uint)(ceil <= floor) + ceil`).
///
/// @param layer    Clip path subpaths in cell coordinates (double).
/// @param even_odd True for an even-odd (`W*`) layer, false for non-zero.
/// @param gw,gh    Grid dimensions.
/// @param stroke   When true, emit spans with the stroke variant's wide-span
///                 sub-pixel nudge (`DQReduce3TStroke_T`, 0x4a1c70) instead of
///                 the fill rule (`DQReduce3Fill_T`). The fill path is left
///                 byte-identical when false.
/// @returns Row-major mask bitmap (1 = the cell lies in the layer's fill).
/// @example
///   // Square (1,1)..(3,3) in cell units: rows 1..2, columns 1..2.
///   auto m = RasterizeClipLayer({{{Pt{1,1}, Pt{3,1}, Pt{3,3}, Pt{1,3}}}},
///                               false, 4, 4, false);
std::vector<uint8_t> RasterizeClipLayer(
    const std::vector<std::vector<Pt>>& layer, bool even_odd, int gw, int gh,
    bool stroke) {
  // Convert the path to 16.16 fixed once and pick the DQ instantiation the
  // binary would use: the `short,int` overloads (int arithmetic) while the
  // device bounds stay strictly inside ±16001, the `int,long` overloads
  // otherwise (RasterPathPaintServer_Create's `_DAT_006fc4f0` test).
  std::vector<std::vector<std::pair<int64_t, int64_t>>> fixed;
  fixed.reserve(layer.size());
  int64_t min_x = 0, min_y = 0, max_x = 0, max_y = 0;
  bool any = false;
  for (const auto& sp : layer) {
    std::vector<std::pair<int64_t, int64_t>> fsp;
    fsp.reserve(sp.size());
    for (const Pt& p : sp) {
      const int64_t fx = ToFixed(static_cast<float>(p.x));
      const int64_t fy = ToFixed(static_cast<float>(p.y));
      fsp.emplace_back(fx, fy);
      if (!any) {
        min_x = max_x = fx;
        min_y = max_y = fy;
        any = true;
      } else {
        min_x = std::min(min_x, fx);
        max_x = std::max(max_x, fx);
        min_y = std::min(min_y, fy);
        max_y = std::max(max_y, fy);
      }
    }
    fixed.push_back(std::move(fsp));
  }
  const int64_t bmin_x = min_x >> 16;
  const int64_t bmax_x = (max_x + 0xffff) >> 16;
  const int64_t bmin_y = min_y >> 16;
  const int64_t bmax_y = (max_y + 0xffff) >> 16;
  const bool use_int_ops = any && (-16001 < bmin_x) && (bmax_x < 16001) &&
                           (-16001 < bmin_y) && (bmax_y < 16001);
  const auto fix_mul = [use_int_ops](int64_t a, int64_t b) {
    return use_int_ops ? FixMulInt(a, b) : FixMul(a, b);
  };
  const auto fix_div = [use_int_ops](int64_t a, int64_t b) {
    return use_int_ops ? FixDivInt(a, b) : FixDiv(a, b);
  };

  std::vector<uint8_t> out(static_cast<size_t>(gw) * gh, 0);
  for (int y = 0; y < gh; ++y) {
    const int64_t band_lo = static_cast<int64_t>(y) << 16;
    const int64_t band_hi = static_cast<int64_t>(y + 1) << 16;
    std::vector<BandCrossing> crossings;
    for (size_t si = 0; si < fixed.size(); ++si) {
      const auto& fsp = fixed[si];
      const size_t m = fsp.size();
      if (m < 2) {
        continue;
      }
      for (size_t i = 0; i < m; ++i) {
        const int64_t ax = fsp[i].first;
        const int64_t ay = fsp[i].second;
        const int64_t bx = fsp[(i + 1) % m].first;
        const int64_t by = fsp[(i + 1) % m].second;
        if (ay == by) {
          continue;  // horizontal edge: no crossing
        }
        int dir = 0;
        int64_t x0f = 0, y0f = 0, x1f = 0, y1f = 0;
        if (ay < by) {
          x0f = ax; y0f = ay; x1f = bx; y1f = by; dir = 1;
        } else {
          x0f = bx; y0f = by; x1f = ax; y1f = ay; dir = -1;
        }
        // Band [y, y+1] ∩ edge [y0, y1), half-open at the upper endpoint.
        const int64_t lo = std::max(y0f, band_lo);
        const int64_t hi = std::min(y1f, band_hi);
        if (!(lo < hi)) {
          continue;
        }
        const int64_t slope = fix_div(x1f - x0f, y1f - y0f);
        // ReduceLine_T: x at the first row boundary above y0, then step by
        // the slope per row.
        const int64_t first_boundary =
            x0f + fix_mul(0x10000 - (y0f & 0xffff), slope);
        const int64_t k0 = (y0f >> 16) + 1;
        const auto boundary_x = [&](int64_t k) {
          return first_boundary + slope * (k - k0);
        };
        const int64_t x_at_lo = (lo == y0f) ? x0f : boundary_x(lo >> 16);
        const int64_t x_at_hi = (hi == y1f) ? x1f : boundary_x(hi >> 16);
        BandCrossing c;
        c.x0 = std::min(x_at_lo, x_at_hi);
        c.x1 = std::max(x_at_lo, x_at_hi);
        c.dir = dir;
        // Edge first/last band (half-open y range): the rows on which
        // `ReduceLine_T` writes the `+0x11` boundary byte for the stroke rule.
        const int64_t y_lo = std::min(y0f, y1f);
        const int64_t y_hi = std::max(y0f, y1f);
        c.top_row = static_cast<int>(y_lo >> 16);
        c.bot_row = static_cast<int>((y_hi - 1) >> 16);
        crossings.push_back(c);
      }
    }
    if (crossings.empty()) {
      continue;
    }
    std::sort(crossings.begin(), crossings.end(),
              [](const BandCrossing& p, const BandCrossing& q) {
                if (p.x0 != q.x0) return p.x0 < q.x0;
                if (p.x1 != q.x1) return p.x1 < q.x1;
                return p.dir < q.dir;
              });
    // DQReduce3Fill_T: pair crossings by winding (non-zero) or parity (EO).
    int winding = 0;
    bool open = false;
    int64_t span_x0 = 0;
    int64_t span_x1 = 0;
    // Stroke-only (DQReduce3TStroke_T, 0x4a1c70): the `+0x11` byte is a single
    // per-span-record gate, NOT a per-side pair. The reducer reads the byte
    // once for the record it is emitting (`cmpb $0x0,0x11(%rsi)` at 0x4a2170 /
    // 0x4a1fc3) and, when set, suppresses the whole span's sub-pixel nudge and
    // keeps `[floor(x0), ceil(x1)]`; when clear it applies a single nudge.
    // `ReduceLine_T<...,true>` writes the byte to 1 on the edge's first/last
    // scanline band and 0 on interior bands (0x49db1d / 0x49dc1d / 0x49dc7b,
    // and the interior fill loop's 16-bit zero store over +0x10..+0x11). The
    // stroke reducer consumes one merged wide record per fill span (unlike the
    // fill reducer, which pairs two narrow edge records at 0x4a3eb9..0x4a3f14),
    // so the gate is one boolean per emitted span, taken from the crossing that
    // opens the span (the left crossing). The nudge parity is tracked per
    // emitted span, per row, from 0.
    int parity = 0;
    bool left_boundary = false;
    for (const BandCrossing& c : crossings) {
      const bool c_boundary = (y == c.top_row || y == c.bot_row);
      if (!open) {
        span_x0 = c.x0;
        span_x1 = c.x1;
        left_boundary = c_boundary;
        open = true;
      } else {
        span_x1 = std::max(span_x1, c.x1);
      }
      winding += even_odd ? 1 : c.dir;
      const bool closes = even_odd ? ((winding & 1) == 0) : (winding == 0);
      if (!closes) {
        continue;
      }
      open = false;
      int32_t sx;
      int32_t ex;
      if (stroke) {
        // DQReduce3TStroke_T span emission (0x4a1f94..0x4a2040): floor start,
        // ceil end, force exactly one cell when the span is not wide. The wide
        // span is gated by ONE `+0x11` byte for the whole record (checked once
        // at 0x4a1fc3 / 0x4a2170): when set the span keeps `[floor(x0),
        // ceil(x1)]` (no nudge); when clear it applies a single nudge -- the
        // end shrinks by one on odd parity with a sub-pixel right edge, else
        // the start is shifted. The byte is the opening (left) crossing's edge
        // first/last-band flag, so the SAME boolean gates both sides.
        const int32_t x0 = static_cast<int32_t>(span_x0);
        const int32_t x1 = static_cast<int32_t>(span_x1);
        // start = (unsigned)x0 >> 16; startp1 = (signed)x0 >> 16 + 1.
        sx = static_cast<int32_t>(static_cast<uint32_t>(x0) >> 16);
        const int32_t startp1 = (x0 >> 16) + 1;
        // end = ceil(x1) = (signed)(x1 + 0xffff) >> 16 (32-bit add, sar).
        const int32_t end_fixed =
            static_cast<int32_t>(static_cast<uint32_t>(x1) + 0xffffu);
        ex = end_fixed >> 16;
        if (ex <= startp1) {
          ex = startp1;  // not wide: exactly one cell (matches the fill guard)
        } else if (!left_boundary) {
          // `+0x11` gate clear (0x4a2170/0x4a1fc3): apply one nudge to the wide
          // span. `(~parity & 1) | (x1 & 0xffff == 0)` selects the start nudge
          // (0x4a2028 `sbb r9w,0xffff`); otherwise (parity 1 and a sub-pixel
          // right edge) the end shrinks by one (0x4a1fe0 `dec r15d`).
          const bool end_minus = ((parity & 1) != 0) && ((x1 & 0xffff) != 0);
          if (end_minus) {
            ex -= 1;
          } else {
            // `cmp r14w,1` / `sbb r9w,0xffff` (0x4a2028): a sub-pixel left
            // end (x0 low16 != 0) moves the start out by one cell; an exactly
            // cell-aligned left end keeps `start` unchanged (sbb add 1 - CF
            // with CF=1 yields +0).
            sx += ((x0 & 0xffff) != 0) ? 1 : 0;
          }
        }
        parity ^= 1;
      } else {
        sx = static_cast<int32_t>(span_x0 >> 16);
        ex = static_cast<int32_t>((span_x1 + 0xffff) >> 16);
        if (ex <= sx) {
          ex = sx + 1;  // DQReduce3Fill_T's minimum-width guard
        }
      }
      const int xs = std::max(static_cast<int>(sx), 0);
      const int xe = std::min(static_cast<int>(ex), gw);
      for (int x = xs; x < xe; ++x) {
        out[static_cast<size_t>(y) * gw + x] = 1;
      }
    }
  }
  return out;
}

/// Rasterizes a cell-space polygon layer with the non-AA DQ span rule and
/// applies the callback code mapping, restricted by the port clip layers.
///
/// @param cells       Grid cell array (row-major, gw*gh).
/// @param gw,gh       Grid dimensions.
/// @param cell_layer  Polygons already in cell coordinates.
/// @param kind        Callback whose code mapping is applied.
/// @param shade_code  Drawn colour code for kSmoothShade.
/// @param clip_layers Clip layers (page space) intersected into the span.
/// @param gm          Grid page→cell matrix (maps the clip layers).
/// @param fill_tol    Curve flattening tolerance for the clip layers.
/// @param stroke      Rasterize `cell_layer` with the stroke wide-span rule
///                    (0x4a1c70); clip layers always use the fill rule.
void MarkCellLayer(std::vector<uint16_t>* cells, int gw, int gh,
                   const std::vector<std::vector<Pt>>& cell_layer,
                   GridHash2D::MarkKind kind, int shade_code,
                   const std::vector<ClipLayer>& clip_layers,
                   const GridMatrix& gm, float fill_tol, bool stroke) {
  std::vector<uint8_t> span =
      RasterizeClipLayer(cell_layer, false, gw, gh, stroke);
  for (const ClipLayer& layer : clip_layers) {
    const std::vector<std::vector<Pt>> lp =
        FlattenSdkPath(layer.subpaths, fill_tol);
    std::vector<std::vector<Pt>> clip_cells;
    clip_cells.reserve(lp.size());
    for (const auto& sp : lp) {
      std::vector<Pt> csp;
      csp.reserve(sp.size());
      for (const Pt& p : sp) {
        csp.push_back(ApplyGridMatrix(gm, p));
      }
      clip_cells.push_back(std::move(csp));
    }
    const std::vector<uint8_t> layer_mask =
        RasterizeClipLayer(clip_cells, layer.even_odd, gw, gh, /*stroke=*/false);
    for (size_t i = 0; i < span.size(); ++i) {
      if (layer_mask[i] == 0) {
        span[i] = 0;
      }
    }
  }
  uint16_t out = 0;
  if (kind == GridHash2D::MarkKind::kAlphaRegion) {
    out = 1;
  } else {
    out = (shade_code == 100 || shade_code == 25)
              ? 100
              : (shade_code == 1 ? 25 : 0);
  }
  for (size_t i = 0; i < span.size(); ++i) {
    if (span[i] != 0) {
      (*cells)[i] = out;
    }
  }
}

}  // namespace

std::vector<uint8_t> RasterizeCellLayer(
    const std::vector<std::vector<Pt>>& cell_polys, bool even_odd, int gw,
    int gh, bool stroke) {
  return RasterizeClipLayer(cell_polys, even_odd, gw, gh, stroke);
}

void GridHash2D::SetClipMask(const std::vector<ClipPath>& clip_layers) {
  if (gw_ <= 0 || gh_ <= 0) {
    return;
  }
  const size_t n = static_cast<size_t>(gw_) * gh_;
  if (clip_layers.empty()) {
    mask_.assign(n, 1);
    return;
  }

  // §6.35/§6.36 mask: each layer is rasterized with the binary's non-AA
  // scanline span rule (band crossing intervals → non-zero winding spans of
  // [floor(left), ceil(right)) cells); the layers then intersect (AND).
  mask_.assign(n, 1);
  const GridMatrix gm = MakeGridMatrix(bounds_, gw_, gh_);
  // Fill-path curves: AVHash2D::fill builds its stream API with tolerance
  // 0.0001 / max(1e-10, det) where det = sx*sy of the grid matrix (§6.36).
  const float det = gm.sx * gm.sy;
  float denom = 1e-10f;
  if (1e-10f <= det) {
    denom = det;
  }
  const float fill_tol = 0.0001f / denom;
  for (const ClipPath& layer : clip_layers) {
    const std::vector<std::vector<Pt>> polys =
        FlattenSdkPath(layer.subpaths, fill_tol);
    std::vector<std::vector<Pt>> cell_layer;
    cell_layer.reserve(polys.size());
    for (const auto& sp : polys) {
      std::vector<Pt> csp;
      csp.reserve(sp.size());
      for (const Pt& p : sp) {
        csp.push_back(ApplyGridMatrix(gm, p));
      }
      cell_layer.push_back(std::move(csp));
    }
    const std::vector<uint8_t> layer_mask =
        RasterizeClipLayer(cell_layer, layer.even_odd, gw_, gh_, /*stroke=*/false);
    for (size_t i = 0; i < n; ++i) {
      if (layer_mask[i] == 0) {
        mask_[i] = 0;
      }
    }
  }
}

void GridHash2D::FillPath(const SdkPath& path, MarkKind kind, int shade_code,
                          const std::vector<ClipLayer>& clip_layers) {
  if (gw_ <= 0 || gh_ <= 0 || cells_.empty()) {
    return;
  }
  const GridMatrix gm = MakeGridMatrix(bounds_, gw_, gh_);
  const float det = gm.sx * gm.sy;
  float denom = 1e-10f;
  if (1e-10f <= det) {
    denom = det;
  }
  const float fill_tol = 0.0001f / denom;
  const std::vector<std::vector<Pt>> polys = FlattenSdkPath(path, fill_tol);
  std::vector<std::vector<Pt>> cell_layer;
  cell_layer.reserve(polys.size());
  for (const auto& sp : polys) {
    std::vector<Pt> csp;
    csp.reserve(sp.size());
    for (const Pt& p : sp) {
      csp.push_back(ApplyGridMatrix(gm, p));
    }
    cell_layer.push_back(std::move(csp));
  }
  // Port clip (AVHash2D::openPathClip): the helper intersects every clip
  // layer's DQ span so clipped fills only write cells inside the clip.
  MarkCellLayer(&cells_, gw_, gh_, cell_layer, kind, shade_code, clip_layers,
                gm, fill_tol, /*stroke=*/false);
}

GridHash2D::IntersectCounts GridHash2D::CountIntersect(
    const SdkPath& path, uint16_t threshold, const Rect& leaf_bounds) const {
  IntersectCounts out;
  if (gw_ <= 0 || gh_ <= 0 || cells_.empty()) {
    out.not_overlap = true;
    return out;
  }
  const GridMatrix gm = MakeGridMatrix(bounds_, gw_, gh_);
  const float det = gm.sx * gm.sy;
  float denom = 1e-10f;
  if (1e-10f <= det) {
    denom = det;
  }
  const float fill_tol = 0.0001f / denom;
  const std::vector<std::vector<Pt>> polys = FlattenSdkPath(path, fill_tol);
  std::vector<std::vector<Pt>> cell_layer;
  cell_layer.reserve(polys.size());
  for (const auto& sp : polys) {
    std::vector<Pt> csp;
    csp.reserve(sp.size());
    for (const Pt& p : sp) {
      csp.push_back(ApplyGridMatrix(gm, p));
    }
    cell_layer.push_back(std::move(csp));
  }
  const std::vector<uint8_t> span =
      RasterizeClipLayer(cell_layer, /*even_odd=*/false, gw_, gh_,
                       /*stroke=*/false);
  for (size_t i = 0; i < span.size(); ++i) {
    if (span[i] == 0) continue;
    if (cells_[i] > threshold) {
      ++out.above;
    } else {
      ++out.not_above;
    }
  }
  out.overlap = out.above > 0;
  out.not_overlap = out.not_above > 0;
  if (!out.overlap && !out.not_overlap) {
    out.not_overlap = true;  // checkLastIntersection forces "not overlap"
  }
  if (!out.not_overlap &&
      (leaf_bounds.left < bounds_.left || leaf_bounds.bottom < bounds_.bottom ||
       bounds_.right < leaf_bounds.right || bounds_.top < leaf_bounds.top)) {
    out.not_overlap = true;
  }
  return out;
}

GridHash2D::IntersectResult GridHash2D::IntersectLeaf(
    const SdkPath& path, uint16_t threshold, const Rect& leaf_bounds) const {
  if (gw_ <= 0 || gh_ <= 0 || cells_.empty()) {
    return IntersectResult::kNone;
  }
  const GridMatrix gm = MakeGridMatrix(bounds_, gw_, gh_);
  const float det = gm.sx * gm.sy;
  float denom = 1e-10f;
  if (1e-10f <= det) {
    denom = det;
  }
  const float fill_tol = 0.0001f / denom;
  const std::vector<std::vector<Pt>> polys = FlattenSdkPath(path, fill_tol);
  std::vector<std::vector<Pt>> cell_layer;
  cell_layer.reserve(polys.size());
  for (const auto& sp : polys) {
    std::vector<Pt> csp;
    csp.reserve(sp.size());
    for (const Pt& p : sp) {
      csp.push_back(ApplyGridMatrix(gm, p));
    }
    cell_layer.push_back(std::move(csp));
  }
  const std::vector<uint8_t> span =
      RasterizeClipLayer(cell_layer, /*even_odd=*/false, gw_, gh_,
                       /*stroke=*/false);
  bool above = false;
  bool not_above = false;
  for (size_t i = 0; i < span.size(); ++i) {
    if (span[i] == 0) continue;
    if (cells_[i] > threshold) {
      above = true;
    } else {
      not_above = true;
    }
  }
  // checkLastIntersection: if neither flag was set, force "not above" on;
  // leaf bounds outside the grid rectangle also force "not above" on.
  if (!above && !not_above) {
    not_above = true;
  }
  if (!not_above &&
      (leaf_bounds.left < bounds_.left || leaf_bounds.bottom < bounds_.bottom ||
       bounds_.right < leaf_bounds.right || bounds_.top < leaf_bounds.top)) {
    not_above = true;
  }
  if (!above) {
    return IntersectResult::kNone;
  }
  return not_above ? IntersectResult::kPartly : IntersectResult::kFully;
}

std::vector<uint8_t> GridHash2D::PathMask(const SdkPath& path) const {
  const size_t n = static_cast<size_t>(gw_) * gh_;
  if (gw_ <= 0 || gh_ <= 0 || cells_.empty()) {
    return {};
  }
  const GridMatrix gm = MakeGridMatrix(bounds_, gw_, gh_);
  const float det = gm.sx * gm.sy;
  float denom = 1e-10f;
  if (1e-10f <= det) {
    denom = det;
  }
  const float fill_tol = 0.0001f / denom;
  const std::vector<std::vector<Pt>> polys = FlattenSdkPath(path, fill_tol);
  std::vector<std::vector<Pt>> cell_layer;
  cell_layer.reserve(polys.size());
  for (const auto& sp : polys) {
    std::vector<Pt> csp;
    csp.reserve(sp.size());
    for (const Pt& p : sp) {
      csp.push_back(ApplyGridMatrix(gm, p));
    }
    cell_layer.push_back(std::move(csp));
  }
  return RasterizeClipLayer(cell_layer, /*even_odd=*/false, gw_, gh_,
                          /*stroke=*/false);
}

void GridHash2D::StrokePath(const SdkPath& path, const StrokeStyle& style,
                            MarkKind kind, int shade_code,
                            const std::vector<ClipLayer>& clip_layers) {
  if (gw_ <= 0 || gh_ <= 0 || cells_.empty() || path.empty()) {
    return;
  }
  const GridMatrix gm = MakeGridMatrix(bounds_, gw_, gh_);
  const float det = gm.sx * gm.sy;
  float denom = 1e-10f;
  if (1e-10f <= det) {
    denom = det;
  }
  const float fill_tol = 0.0001f / denom;
  // AVHash2D::stroke flattens the page path first (`AVFlattenCurvePathStreamAPI`,
  // tolerance 0.0001 / det) while preserving each subpath's open/closed state.
  const SdkPath page_path = FlattenSdkPathForStroke(path, fill_tol);
  // AVStrokeLeafNode::getOutline derives flatness = pathDPI != 0 ? 9/pathDPI :
  // 0.125, and StrokeParams::StrokePath scales the matrix linear part by
  // 1/flatness before computeActualStrokeWidth (AGM 0x447720/0x447ac0).
  const double flatness =
      (style.path_dpi != 0.0) ? (9.0 / style.path_dpi) : 0.125;
  const double sx = static_cast<double>(gm.sx);
  const double sy = static_cast<double>(gm.sy);
  const double s_max = std::max(std::abs(sx), std::abs(sy));
  // getOutline minimum stroke width (port+0x124 / SetMinimumStrokePath).
  double width_user = style.width;
  if (style.min_stroke_width > 0.0 && s_max > 0.0 &&
      width_user * s_max < style.min_stroke_width) {
    width_user = style.min_stroke_width / s_max;
  }
  // Scaled matrix linear part (M / flatness); diagonal grid matrix (sx, sy).
  const double m0s = sx / flatness;
  const double m3s = sy / flatness;
  double w_dev_scaled = 0.0;
  bool snapped = false;
  const double width_scaled = ComputeActualStrokeWidth(
      width_user, m0s, 0.0, 0.0, m3s, style.stroke_adjust, style.precision,
      style.alternate_snap, &w_dev_scaled, &snapped);
  // Thin-stroke policy: the grid port options 0x400 select kNever in
  // RasterPathPointsPaintServer::SetupPathPaint (0x39b1e0), so a thin stroke
  // never takes the separate hairline path; it falls out of the width rule.
  if (ActuallyDoThinStroke(style.thin_policy, width_scaled, /*flag=*/false,
                           m0s, 0.0, 0.0, m3s)) {
    return;
  }
  // Stroke outline generation is the SDK-verified AGM PathStroker pipeline
  // (`StrokeOutlinePath` -> RunPathStroker): user-space stroke geometry with
  // the caller-resolved width, then the float32 grid matrix maps control
  // points to cells.  A zero width is one device pixel (here one grid cell).
  double width_final = width_scaled;
  if (!(width_final * s_max > 0.0)) {
    width_final = (s_max > 0.0) ? (1.0 / s_max) : 0.0;
  }
  StrokeStyle rs = style;
  rs.width = width_final;
  rs.flatness = 0.0625;  // input already flattened; lines need no flattening
  const SdkPath outline_page = StrokeOutlinePath(page_path, rs);
  // DevicePathFixed: map outline control points through the float32 grid
  // matrix, then flatten cubic arcs with the grid's fill tolerance (the grid
  // rasterizer flattens the stroke outline it receives).
  SdkPath cell_path;
  cell_path.reserve(outline_page.size());
  for (const auto& sp : outline_page) {
    std::vector<SdkSeg> csp;
    csp.reserve(sp.size());
    for (const SdkSeg& seg : sp) {
      SdkSeg c = seg;
      if (seg.kind == 0 || seg.kind == 1) {
        c.p0 = ApplyGridMatrix(gm, seg.p0);
      } else if (seg.kind == 2) {
        c.p0 = ApplyGridMatrix(gm, seg.p0);
        c.p1 = ApplyGridMatrix(gm, seg.p1);
        c.p2 = ApplyGridMatrix(gm, seg.p2);
      }
      csp.push_back(c);
    }
    cell_path.push_back(std::move(csp));
  }
  const std::vector<std::vector<Pt>> cell_loops =
      FlattenSdkPath(cell_path, fill_tol);
  MarkCellLayer(&cells_, gw_, gh_, cell_loops, kind, shade_code, clip_layers,
                gm, fill_tol, /*stroke=*/true);
}

void GridHash2D::ClearClipMask() {
  if (gw_ > 0 && gh_ > 0) {
    mask_.assign(static_cast<size_t>(gw_) * gh_, 1);
  }
}

int ComputeComplexityGrid(GridHash2D* grid,
                          const std::vector<GridLeaf>& leaves) {
  if (grid == nullptr) {
    return 0;
  }
  // Phase 0/1 marks: every leaf's path is filled with its mark callback
  // (§6.3; AVHash2D::mark → fill), not a bounding rectangle. Stroke leaves
  // (leaf type 1) go through `stroke` instead (§6.4 AVHash2D::stroke).
  for (const GridLeaf& leaf : leaves) {
    if (leaf.stroked) {
      grid->StrokePath(leaf.outline, leaf.stroke, leaf.mark_kind,
                       leaf.shade_code, leaf.clips);
    } else {
      grid->FillPath(leaf.outline, leaf.mark_kind, leaf.shade_code,
                     leaf.clips);
    }
  }
  // Phase 2 outline crossings, each leaf under its own clip mask (§6.35).
  // Stroke leaves have no outline scan (`visitStrokeLeaf` only notifies).
  for (const GridLeaf& leaf : leaves) {
    if (leaf.stroked) {
      continue;
    }
    grid->SetClipMask(leaf.clips);
    grid->AddOutline(leaf.outline);
  }
  grid->ClearClipMask();
  return grid->GetNumComplexCells();
}

void MarkIntersectSelection(GridHash2D* grid, std::vector<GridLeaf>* leaves,
                            uint16_t threshold) {
  if (grid == nullptr || leaves == nullptr) {
    return;
  }
  for (GridLeaf& leaf : *leaves) {
    // The binary passes the leaf node's bounds (vtable+0x50); the SDK path's
    // control-point bbox is that region.
    const Rect leaf_bounds = SdkPathBounds(leaf.outline);
    const GridHash2D::IntersectResult r =
        grid->IntersectLeaf(leaf.outline, threshold, leaf_bounds);
    if (r == GridHash2D::IntersectResult::kFully) {
      leaf.intersect_flags |= 4;
    } else if (r == GridHash2D::IntersectResult::kPartly) {
      leaf.intersect_flags |= 0x100;
    }
  }
}

Rect SdkPathBounds(const SdkPath& path) {
  bool any = false;
  float x0 = 0.0f, y0 = 0.0f, x1 = 0.0f, y1 = 0.0f;
  for (const auto& sp : path) {
    for (const SdkSeg& seg : sp) {
      if (seg.kind != 0 && seg.kind != 1 && seg.kind != 2) {
        continue;  // close-path carries no point
      }
      const int k = (seg.kind == 2) ? 3 : 1;
      const Pt pts[3] = {seg.p0, seg.p1, seg.p2};
      for (int i = 0; i < k; ++i) {
        const float x = static_cast<float>(pts[i].x);
        const float y = static_cast<float>(pts[i].y);
        if (!any) {
          x0 = x1 = x;
          y0 = y1 = y;
          any = true;
        } else {
          x0 = std::min(x0, x);
          x1 = std::max(x1, x);
          y0 = std::min(y0, y);
          y1 = std::max(y1, y);
        }
      }
    }
  }
  return any ? Rect{x0, y0, x1, y1} : Rect{0, 0, 0, 0};
}

SdkPath RectSdkPath(const Rect& r) {
  const Pt p0{r.left, r.bottom};
  const Pt p1{r.right, r.bottom};
  const Pt p2{r.right, r.top};
  const Pt p3{r.left, r.top};
  return {{SdkSeg{0, p0, Pt{}, Pt{}}, SdkSeg{1, p1, Pt{}, Pt{}},
          SdkSeg{1, p2, Pt{}, Pt{}}, SdkSeg{1, p3, Pt{}, Pt{}},
          SdkSeg{3, Pt{}, Pt{}, Pt{}}}};
}

bool AlphaRegionVisitLeaf(GridHash2D* grid, const GridLeaf& leaf,
                          HeuristicLeafInfo* info) {
  if (grid != nullptr && info != nullptr) {
    if ((info->flags & 1) == 0) {
      // resetIntersectionFlags(0) + intersectBlendModeCB + checkLastIntersection
      const GridHash2D::IntersectResult r =
          grid->IntersectLeaf(leaf.outline, /*threshold=*/0,
                              SdkPathBounds(leaf.outline));
      if (r != GridHash2D::IntersectResult::kNone) {
        info->flags |= 2;
      }
      if ((info->flags & 2) == 0) {
        return false;
      }
    } else {
      bool mark = true;
      if (!info->color_has_art_tree) {
        // colour server vt+0x10 object type 3 suppresses the marking
        mark = (info->color_object_type != 3);
      }
      if (mark) {
        grid->FillPath(leaf.outline, GridHash2D::MarkKind::kAlphaRegion, 1,
                       leaf.clips);
      }
      info->flags |= 2;
    }
  }
  return info != nullptr && (info->flags & 2) != 0;
}

bool UnderneathObjectVisitLeaf(GridHash2D* grid, const GridLeaf& leaf,
                               const HeuristicLeafInfo& info) {
  if (grid != nullptr && !info.color_has_art_tree) {
    grid->FillPath(leaf.outline, GridHash2D::MarkKind::kAlphaRegion, 1,
                   leaf.clips);
  }
  return info.color_has_art_tree || info.alpha_has_art_tree;
}

bool UnderneathDictGroupOverlaps(GridHash2D* grid, const Rect& bounds) {
  if (grid == nullptr) {
    return false;
  }
  return grid->IntersectLeaf(RectSdkPath(bounds), /*threshold=*/0, bounds) !=
         GridHash2D::IntersectResult::kNone;
}

void FormOverlapVisitLeaf(GridHash2D* grid, const GridLeaf& leaf,
                          const HeuristicLeafInfo& info) {
  if (grid != nullptr && (info.flags & 1) != 0) {
    grid->FillPath(leaf.outline, GridHash2D::MarkKind::kAlphaRegion, 1,
                   leaf.clips);
  }
}

GridHash2D::IntersectCounts FormOverlapDictGroup(GridHash2D* grid,
                                                 const Rect& bounds) {
  if (grid == nullptr) {
    return GridHash2D::IntersectCounts{};
  }
  return grid->CountIntersect(RectSdkPath(bounds), /*threshold=*/0, bounds);
}

TextComplexityGrid::TextComplexityGrid(const GridHash2D& grid) : grid_(grid) {
  const size_t n =
      static_cast<size_t>(grid_.Width()) * static_cast<size_t>(grid_.Height());
  cell_ids_.assign(n, 0);
}

uint16_t TextComplexityGrid::AddCurTextToList(uint16_t cell_word) {
  // Exact binary semantics (0x18a270):
  //   cell word == 0 -> allocate a new list (1-based id), append the current
  //   record, return the new id; non-zero -> treat it as an existing 1-based
  //   list id, append the current record, return the same id.  The record is
  //   allocated lazily by the first call when EnterTextGroup started one.
  uint16_t id = cell_word;
  if (id == 0) {
    if (lists_.size() >= 0xFFFF) {
      return 0;  // 16-bit cell word cannot represent a larger id
    }
    lists_.emplace_back();
    id = static_cast<uint16_t>(lists_.size());
  }
  if (id <= lists_.size() && cur_record_ >= 0) {
    // The binary appends the record for every covered cell (duplicates are
    // harmless because DrawObject tracks last_object per record).
    lists_[id - 1].push_back(cur_record_);
  }
  return id;
}

int TextComplexityGrid::EnterTextGroup(const SdkPath& bounds_path) {
  const int rec = static_cast<int>(counts_.size());
  counts_.push_back(0);
  last_object_.push_back(-1);
  cur_record_ = rec;
  const std::vector<uint8_t> mask = grid_.PathMask(bounds_path);
  for (size_t i = 0; i < mask.size(); ++i) {
    if (mask[i] == 0) {
      continue;
    }
    cell_ids_[i] = AddCurTextToList(cell_ids_[i]);
  }
  cur_record_ = -1;
  return rec;
}

uint16_t TextComplexityGrid::CellListId(int x, int y) const {
  if (x < 0 || y < 0 || x >= grid_.Width() || y >= grid_.Height()) {
    return 0;
  }
  const size_t i = static_cast<size_t>(y) * grid_.Width() + x;
  return i < cell_ids_.size() ? cell_ids_[i] : 0;
}

void TextComplexityGrid::SetCellListId(int x, int y, uint16_t word) {
  if (x < 0 || y < 0 || x >= grid_.Width() || y >= grid_.Height()) {
    return;
  }
  const size_t i = static_cast<size_t>(y) * grid_.Width() + x;
  if (i < cell_ids_.size()) {
    cell_ids_[i] = word;
    if (word > lists_.size()) {
      // Model a caller-supplied pre-existing list id (the binary expects every
      // non-zero cell word to reference an already allocated list).
      lists_.resize(word);
    }
  }
}

void TextComplexityGrid::DrawObject(const SdkPath& path, uint16_t code) {
  ++cur_object_;
  const std::vector<uint8_t> mask = grid_.PathMask(path);
  for (size_t i = 0; i < mask.size(); ++i) {
    if (mask[i] == 0) {
      continue;
    }
    const uint16_t id = cell_ids_[i];
    if (id == 0 || id > lists_.size()) {
      continue;
    }
    // drawObjectBlendModeCB (0x18a5d0): each distinct object updates a record
    // at most once per list walk via the record's last-object id at +8.
    for (const int rec : lists_[id - 1]) {
      if (last_object_[rec] == cur_object_) {
        continue;
      }
      last_object_[rec] = cur_object_;
      counts_[rec] += code;
    }
  }
}

std::vector<int> TextComplexityGrid::GetComplexTexts(uint32_t threshold) const {
  std::vector<int> out;
  for (size_t i = 0; i < counts_.size(); ++i) {
    if (counts_[i] > threshold) {
      out.push_back(static_cast<int>(i));
    }
  }
  return out;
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
