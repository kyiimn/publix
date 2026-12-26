// Unit test for GridHash2D's phase-2 outline-crossing accumulation
// (docs/REVERSE_ENGINEERING.md §6.35: AVPathSegmentMarker::scanLine).

#include "grid_heuristic.hpp"
#include "server_shape.hpp"
#include "path_stroker.hpp"

#include <cmath>
#include <cstdint>
#include <cstdio>
#include <stdexcept>
#include <vector>

namespace {

using pdf_flatten::AlphaRegionVisitLeaf;
using pdf_flatten::ComputeComplexityGrid;
using pdf_flatten::FormOverlapDictGroup;
using pdf_flatten::FormOverlapVisitLeaf;
using pdf_flatten::HeuristicLeafInfo;
using pdf_flatten::RectSdkPath;
using pdf_flatten::SdkPathBounds;
using pdf_flatten::AimPoint;
using pdf_flatten::ComputeLineIntersection;
using pdf_flatten::Contour;
using pdf_flatten::ContourSegment;
using pdf_flatten::ConstantPaintServerTraits;
using pdf_flatten::EpsPaintServerTraits;
using pdf_flatten::ImagePaintServerTraits;
using pdf_flatten::PatternPaintServerTraits;
using pdf_flatten::ServerShapeInfo;
using pdf_flatten::ShadingPaintServerTraits;
using pdf_flatten::ShapeAlphaIsShape;
using pdf_flatten::ShapeHasAlpha;
using pdf_flatten::ShapeHasBinaryAlpha;
using pdf_flatten::ShapeIsBinaryOpaque;
using pdf_flatten::ShapeIsEPS;
using pdf_flatten::ActuallyDoThinStroke;
using pdf_flatten::ComputeActualStrokeWidth;
using pdf_flatten::GetUserSpacePrecision;
using pdf_flatten::StrokeMatrixSingularValues;
using pdf_flatten::StrokeOutline;
using pdf_flatten::StrokeOutlinePath;
using pdf_flatten::StrokeStyle;
using pdf_flatten::ThinStrokePolicy;
using pdf_flatten::TextComplexityGrid;
using pdf_flatten::UnderneathDictGroupOverlaps;
using pdf_flatten::UnderneathObjectVisitLeaf;
using pdf_flatten::GridHash2D;
using pdf_flatten::GridLeaf;
using pdf_flatten::Pt;
using pdf_flatten::RasterizeCellLayer;
using pdf_flatten::Rect;
using pdf_flatten::SdkPath;
using pdf_flatten::SdkSeg;

/// Builds an SDK path (move + line segments) from closed polygon point lists.
///
/// @param polys Subpaths as point lists (closing edge implicit).
/// @returns SDK path for the grid tests.
SdkPath Poly(const std::vector<std::vector<Pt>>& polys) {
  SdkPath p;
  for (const auto& poly : polys) {
    std::vector<SdkSeg> sp;
    for (size_t i = 0; i < poly.size(); ++i) {
      SdkSeg seg;
      seg.kind = (i == 0) ? 0 : 1;
      seg.p0 = poly[i];
      sp.push_back(seg);
    }
    SdkSeg close;
    close.kind = 3;  // close-path, like `h` (AVPathSegmentMarker::closePath)
    sp.push_back(close);
    p.push_back(std::move(sp));
  }
  return p;
}

int g_failures = 0;

/// Checks a condition and reports failures on stderr.
///
/// @param cond    Condition to check.
/// @param message Label printed when the condition is false.
/// @returns true when the condition held.
bool Check(bool cond, const char* message) {
  if (!cond) {
    std::fprintf(stderr, "FAIL: %s\n", message);
    ++g_failures;
  }
  return cond;
}

/// Checks a cell value against the expected value.
///
/// @param g       Grid to inspect.
/// @param x       Cell column.
/// @param y       Cell row.
/// @param expect  Expected 16-bit value.
/// @param message Label printed on mismatch.
/// @returns true when the cell equals the expectation.
bool CheckCell(const GridHash2D& g, int x, int y, uint16_t expect,
               const char* message) {
  if (g.CellValue(x, y) != expect) {
    std::fprintf(stderr, "FAIL: %s (cell %d,%d = %u, expected %u)\n", message,
                 x, y, static_cast<unsigned>(g.CellValue(x, y)),
                 static_cast<unsigned>(expect));
    ++g_failures;
    return false;
  }
  return true;
}

/// @param poly Polygon.
/// @returns Signed shoelace area (positive = counter-clockwise).
double SignedArea(const std::vector<Pt>& poly) {
  double a = 0.0;
  for (size_t i = 0; i < poly.size(); ++i) {
    const Pt& p = poly[i];
    const Pt& q = poly[(i + 1) % poly.size()];
    a += p.x * q.y - q.x * p.y;
  }
  return a * 0.5;
}

/// @param loops Outline loops.
/// @returns Bounding box of all loop points.
Rect LoopsBounds(const std::vector<std::vector<Pt>>& loops) {
  Rect r{1e30f, 1e30f, -1e30f, -1e30f};
  for (const auto& lp : loops) {
    for (const Pt& p : lp) {
      r.left = std::min(r.left, static_cast<float>(p.x));
      r.bottom = std::min(r.bottom, static_cast<float>(p.y));
      r.right = std::max(r.right, static_cast<float>(p.x));
      r.top = std::max(r.top, static_cast<float>(p.y));
    }
  }
  return r;
}

/// @param loops Outline loops.
/// @param p     Query point.
/// @returns true when any loop contains @p p (ray-casting test).
bool InLoops(const std::vector<std::vector<Pt>>& loops, const Pt& p) {
  for (const auto& lp : loops) {
    bool inside = false;
    for (size_t i = 0, j = lp.size() - 1; i < lp.size(); j = i++) {
      const Pt& a = lp[i];
      const Pt& b = lp[j];
      if (((a.y > p.y) != (b.y > p.y)) &&
          (p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x)) {
        inside = !inside;
      }
    }
    if (inside) return true;
  }
  return false;
}

/// Initialises a 4x4 grid of 36pt cells over [0,144]x[0,144]./// Initialises a 4x4 grid of 36pt cells over [0,144]x[0,144].
///
/// @returns The initialised grid.
GridHash2D MakeGrid() {
  GridHash2D g;
  g.Init(Rect{0, 0, 144, 144}, /*a=*/2.0, /*max_cells_bytes=*/0);
  return g;
}

/// Runs the layout, outline, zero-cell, saturation and single-cell checks.
///
/// @returns true when every check passed.
bool RunTests() {
  // Layout: a = 2.0 → cell 36pt → 4x4 cells.
  {
    GridHash2D g = MakeGrid();
    Check(g.Width() == 4 && g.Height() == 4, "4x4 layout");
    Check(g.CellSize() == 36.0, "36pt cell");
  }

  // Closed square on cell boundaries (36,36)..(108,108): the outline crosses
  // cells (1,1)x2, (2,1), (3,1), (3,2), (1,2), (1,3), (2,3); interior (2,2)
  // is untouched (outline only, not interior).
  {
    GridHash2D g = MakeGrid();
    g.MarkRect(Rect{0, 0, 144, 144}, GridHash2D::kAlphaRegionCode);
    g.AddOutline(Poly({{Pt{36, 36}, Pt{108, 36}, Pt{108, 108}, Pt{36, 108}}}));
    CheckCell(g, 0, 0, 1, "square: untouched corner");
    CheckCell(g, 1, 1, 3, "square: corner crossed twice");
    CheckCell(g, 2, 1, 2, "square: bottom edge");
    CheckCell(g, 3, 1, 2, "square: right edge bottom");
    CheckCell(g, 3, 2, 2, "square: right edge top");
    CheckCell(g, 1, 2, 2, "square: left edge top");
    CheckCell(g, 1, 3, 2, "square: top edge left");
    CheckCell(g, 2, 3, 2, "square: top edge right");
    CheckCell(g, 2, 2, 1, "square: interior untouched");
    CheckCell(g, 3, 3, 1, "square: outer corner untouched");
    g.SetThreshold(1);
    Check(g.GetNumComplexCells() == 7, "square: 7 cells above base code 1");
  }

  // Diagonal triangle (0,0)-(72,72)-(0,72): the diagonal steps floor(x) columns
  // with the interpolated y (integer step here), the bottom is x-dominant and
  // the left edge is y-dominant.
  {
    GridHash2D g = MakeGrid();
    g.MarkRect(Rect{0, 0, 144, 144}, GridHash2D::kAlphaRegionCode);
    g.AddOutline(Poly({{Pt{0, 0}, Pt{72, 72}, Pt{0, 72}}}));
    CheckCell(g, 0, 0, 3, "triangle: origin hit by diagonal and left edge");
    CheckCell(g, 1, 1, 2, "triangle: diagonal step");
    CheckCell(g, 0, 1, 2, "triangle: left edge");
    CheckCell(g, 0, 2, 2, "triangle: bottom-left");
    CheckCell(g, 1, 2, 2, "triangle: bottom");
  }

  // y-dominant with fractional x step: edge (0,0)->(36,72) walks rows 0 and 1
  // with x = 0 and 0.5 → both floor to column 0.
  {
    GridHash2D g = MakeGrid();
    g.MarkRect(Rect{0, 0, 144, 144}, GridHash2D::kAlphaRegionCode);
    g.AddOutline(Poly({{Pt{0, 0}, Pt{36, 72}, Pt{0, 72}}}));
    CheckCell(g, 0, 0, 3, "y-dominant: row 0");
    CheckCell(g, 0, 1, 3, "y-dominant: row 1");
    CheckCell(g, 0, 2, 2, "y-dominant: closing edge");
    CheckCell(g, 1, 1, 1, "y-dominant: 0.5 floors to column 0");
  }

  // x-dominant with fractional y step: edge (0,0)->(72,36) walks columns 0 and
  // 1 with y = 0 and 0.5 → both floor to row 0.
  {
    GridHash2D g = MakeGrid();
    g.MarkRect(Rect{0, 0, 144, 144}, GridHash2D::kAlphaRegionCode);
    g.AddOutline(Poly({{Pt{0, 0}, Pt{72, 36}, Pt{72, 0}}}));
    CheckCell(g, 0, 0, 3, "x-dominant: column 0");
    CheckCell(g, 1, 0, 3, "x-dominant: column 1");
    CheckCell(g, 2, 0, 2, "x-dominant: closing edge");
    CheckCell(g, 1, 1, 1, "x-dominant: 0.5 floors to row 0");
  }

  // Sub-cell triangle: every edge stays inside one cell → single-cell bump per
  // edge (three edges → +3).
  {
    GridHash2D g = MakeGrid();
    g.MarkRect(Rect{0, 0, 144, 144}, GridHash2D::kAlphaRegionCode);
    g.AddOutline(Poly({{Pt{10, 10}, Pt{20, 30}, Pt{10, 30}}}));
    CheckCell(g, 0, 0, 4, "sub-cell edges bump the same cell");
    CheckCell(g, 1, 0, 1, "sub-cell: neighbour untouched");
  }

  // Explicit closing point (last == first) is skipped as a zero-length edge.
  {
    GridHash2D g = MakeGrid();
    g.MarkRect(Rect{0, 0, 144, 144}, GridHash2D::kAlphaRegionCode);
    g.AddOutline(Poly({{Pt{36, 36}, Pt{108, 36}, Pt{108, 108},
                   Pt{36, 108}, Pt{36, 36}}}));
    CheckCell(g, 1, 1, 4, "repeated closing point + closePath bumps start cell");
  }

  // Clip mask (the binary's second grid): only cells overlapped by every clip
  // layer take outline bumps. The 36..108 square clip holds cells 1..2, so
  // outline cells (3,1), (3,2), (1,3), (2,3) stay at the base code.
  {
    GridHash2D g = MakeGrid();
    g.MarkRect(Rect{0, 0, 144, 144}, GridHash2D::kAlphaRegionCode);
    g.SetClipMask({GridHash2D::ClipPath{
        Poly({{Pt{36, 36}, Pt{108, 36}, Pt{108, 108}, Pt{36, 108}}}),
        false}});
    g.AddOutline(Poly({{Pt{36, 36}, Pt{108, 36}, Pt{108, 108}, Pt{36, 108}}}));
    CheckCell(g, 1, 1, 3, "mask: inside corner bumped twice");
    CheckCell(g, 2, 1, 2, "mask: inside bottom edge bumped");
    CheckCell(g, 1, 2, 2, "mask: inside left edge bumped");
    CheckCell(g, 2, 2, 1, "mask: inside interior untouched");
    CheckCell(g, 3, 1, 1, "mask: outside right edge masked");
    CheckCell(g, 3, 2, 1, "mask: outside right edge masked (top)");
    CheckCell(g, 1, 3, 1, "mask: outside top edge masked");
    CheckCell(g, 2, 3, 1, "mask: outside top edge masked (right)");
  }

  // Band span rule: a clip square cutting across cell boundaries (30..100)
  // masks cells 0..2 in both axes — the spans are [floor(30/36), ceil(100/36))
  // = [0, 3), so the partly covered corner cell (0,0) stays eligible (centre
  // sampling would have excluded it: its centre (18,18) is outside).
  {
    GridHash2D g = MakeGrid();
    g.MarkRect(Rect{0, 0, 144, 144}, GridHash2D::kAlphaRegionCode);
    g.SetClipMask({GridHash2D::ClipPath{
        Poly({{Pt{30, 30}, Pt{100, 30}, Pt{100, 100}, Pt{30, 100}}}),
        false}});
    g.AddOutline(Poly({{Pt{30, 30}, Pt{100, 30}, Pt{100, 100}, Pt{30, 100}}}));
    CheckCell(g, 0, 0, 3, "area mask: partly covered corner cell bumped");
    CheckCell(g, 1, 0, 2, "area mask: bottom edge");
    CheckCell(g, 2, 0, 2, "area mask: bottom-right");
    CheckCell(g, 2, 1, 2, "area mask: right edge");
    CheckCell(g, 0, 2, 2, "area mask: top-left");
    CheckCell(g, 1, 2, 2, "area mask: top edge");
    CheckCell(g, 0, 1, 2, "area mask: left edge");
    CheckCell(g, 1, 1, 1, "area mask: interior untouched");
    CheckCell(g, 3, 1, 1, "area mask: outside right column masked");
  }

  // ClearClipMask makes every cell eligible again.
  {
    GridHash2D g = MakeGrid();
    g.MarkRect(Rect{0, 0, 144, 144}, GridHash2D::kAlphaRegionCode);
    g.SetClipMask({GridHash2D::ClipPath{
        Poly({{Pt{36, 36}, Pt{108, 36}, Pt{108, 108}, Pt{36, 108}}}),
        false}});
    g.AddOutline(Poly({{Pt{36, 36}, Pt{108, 36}, Pt{108, 108}, Pt{36, 108}}}));
    g.ClearClipMask();
    g.AddOutline(Poly({{Pt{36, 36}, Pt{108, 36}, Pt{108, 108}, Pt{36, 108}}}));
    CheckCell(g, 1, 1, 5, "clear mask: corner bumped in both passes");
    CheckCell(g, 3, 1, 2, "clear mask: right edge bumped in pass 2");
    CheckCell(g, 1, 3, 2, "clear mask: top edge bumped in pass 2");
    CheckCell(g, 2, 2, 1, "clear mask: interior still untouched");
  }

  // Empty clip layers mean "no clip", and multiple layers intersect.
  {
    GridHash2D g = MakeGrid();
    g.MarkRect(Rect{0, 0, 144, 144}, GridHash2D::kAlphaRegionCode);
    g.SetClipMask({});
    g.AddOutline(Poly({{Pt{36, 36}, Pt{108, 36}, Pt{108, 108}, Pt{36, 108}}}));
    CheckCell(g, 3, 1, 2, "empty clip layers: no clip (all eligible)");
    g.ClearClipMask();
    g.SetClipMask(
        {GridHash2D::ClipPath{
             Poly({{Pt{0, 0}, Pt{144, 0}, Pt{144, 144}, Pt{0, 144}}}), false},
         GridHash2D::ClipPath{
             Poly({{Pt{36, 36}, Pt{108, 36}, Pt{108, 108}, Pt{36, 108}}}),
             false}});
    g.AddOutline(Poly({{Pt{36, 36}, Pt{108, 36}, Pt{108, 108}, Pt{36, 108}}}));
    CheckCell(g, 3, 1, 2, "layers intersect: outside inner layer masked");
    CheckCell(g, 2, 1, 3, "layers intersect: inside inner layer bumped");
  }

  // ComputeComplexityGrid: phase 0/1 fills every leaf's path with its mark
  // callback, then phase 2 adds each outline's scanline crossings under the
  // leaf's clip mask. Both leaves here use the same closed square
  // (36,36)..(108,108) = cells 1..2.
  {
    GridHash2D g;
    g.Init(Rect{0, 0, 144, 144}, 2.0, 0);
    g.SetThreshold(0);
    GridLeaf a;  // alpha region: fills code 1, then its outline bumps.
    a.outline = Poly({{Pt{36, 36}, Pt{108, 36}, Pt{108, 108}, Pt{36, 108}}});
    GridLeaf b;  // smooth shade code 100: fills code 100, then bumps again.
    b.outline = a.outline;
    b.mark_kind = GridHash2D::MarkKind::kSmoothShade;
    b.shade_code = 100;
    const int complex = ComputeComplexityGrid(&g, {a, b});
    // Boundary bumps of the closed square: (1,1) x2 (bottom edge + close),
    // (2,1) x1, (1,2) x1; both leaves bump, so x2 again.
    CheckCell(g, 1, 1, 104, "complex grid: corner 100 + 2*2 bumps");
    CheckCell(g, 2, 1, 102, "complex grid: bottom edge 100 + 2*1 bump");
    CheckCell(g, 1, 2, 102, "complex grid: left edge 100 + 2*1 bump");
    CheckCell(g, 2, 2, 100, "complex grid: interior keeps the shade fill code");
    CheckCell(g, 3, 1, 0, "complex grid: unmarked cell stays 0");
    Check(complex == 4, "complex grid: four filled cells above threshold");
  }

  // Zero cells stay zero; 0xFFFF saturates.
  {
    GridHash2D g = MakeGrid();
    g.AddOutline(Poly({{Pt{0, 0}, Pt{72, 72}, Pt{0, 72}}}));
    g.SetThreshold(0);
    Check(g.GetNumComplexCells() == 0, "zero cells stay zero");
  }
  {
    GridHash2D g = MakeGrid();
    g.MarkRect(Rect{0, 0, 144, 144}, 0xFFFF);
    g.AddOutline(Poly({{Pt{36, 36}, Pt{108, 36}, Pt{108, 108}, Pt{36, 108}}}));
    CheckCell(g, 1, 1, 0xFFFF, "0xFFFF saturates");
    CheckCell(g, 2, 2, 0xFFFF, "0xFFFF stays saturated in untouched cells");
  }
  {
    GridHash2D g = MakeGrid();
    g.MarkRect(Rect{0, 0, 144, 144}, 0xFFFE);
    g.AddOutline(Poly({{Pt{36, 36}, Pt{108, 36}, Pt{108, 108}, Pt{36, 108}}}));
    CheckCell(g, 2, 1, 0xFFFF, "0xFFFE + 1 = 0xFFFF");
    CheckCell(g, 1, 1, 0xFFFF, "double bump saturates at 0xFFFF");
  }

  // Slanted clip mask (band span rule, §6.36): the triangle (0,0)..(180,0)..
  // (0,180) on a 36pt grid covers row y in columns [floor(left), ceil(right))
  // of the edge crossings across the band [y, y+1]: rows shrink right to left
  // (row 0: 0..4, row 1: 0..3, row 2: 0..2, row 3: 0..1, row 4: 0).
  {
    GridHash2D g;
    g.Init(Rect{0, 0, 180, 180}, 2.0, 0);
    g.MarkRect(Rect{0, 0, 180, 180}, GridHash2D::kAlphaRegionCode);
    const GridHash2D::ClipPath tri = {
        Poly({{Pt{0, 0}, Pt{180, 0}, Pt{0, 180}}}), false};
    g.SetClipMask({tri});
    g.AddOutline(tri.subpaths);
    CheckCell(g, 0, 0, 3, "slant clip: corner bumped by two edges");
    CheckCell(g, 0, 4, 2, "slant clip: left edge top row in mask");
    CheckCell(g, 4, 1, 1, "slant clip: hypotenuse cell right of mask excluded");
    CheckCell(g, 3, 2, 1, "slant clip: row 2 col 3 excluded");
    CheckCell(g, 2, 3, 1, "slant clip: row 3 col 2 excluded");
    CheckCell(g, 1, 4, 1, "slant clip: row 4 col 1 excluded");
    CheckCell(g, 2, 2, 1, "slant clip: interior untouched");
  }

  // Even-odd clip layer (W*, §6.36): the inner square is a hole, so inner
  // cells take no outline bumps, while the same layer with non-zero winding
  // keeps the inner cells filled.
  {
    GridHash2D g;
    g.Init(Rect{0, 0, 144, 144}, 2.0, 0);
    g.MarkRect(Rect{0, 0, 144, 144}, GridHash2D::kAlphaRegionCode);
    const GridHash2D::ClipPath ring = {
        Poly({{Pt{0, 0}, Pt{144, 0}, Pt{144, 144}, Pt{0, 144}},
              {Pt{36, 36}, Pt{108, 36}, Pt{108, 108}, Pt{36, 108}}}),
        true};
    g.SetClipMask({ring});
    g.AddOutline(Poly({{Pt{0, 0}, Pt{144, 0}, Pt{144, 144}, Pt{0, 144}},
                  {Pt{36, 36}, Pt{108, 36}, Pt{108, 108}, Pt{36, 108}}}));
    CheckCell(g, 0, 0, 3, "even-odd clip: outer ring cell bumped");
    CheckCell(g, 0, 3, 2, "even-odd clip: outer left edge bumped");
    CheckCell(g, 1, 1, 1, "even-odd clip: inner square is a hole (masked)");
    CheckCell(g, 3, 1, 2, "even-odd clip: ring cell right of the hole bumped");
  }
  {
    GridHash2D g;
    g.Init(Rect{0, 0, 144, 144}, 2.0, 0);
    g.MarkRect(Rect{0, 0, 144, 144}, GridHash2D::kAlphaRegionCode);
    const GridHash2D::ClipPath filled = {
        Poly({{Pt{0, 0}, Pt{144, 0}, Pt{144, 144}, Pt{0, 144}},
              {Pt{36, 36}, Pt{108, 36}, Pt{108, 108}, Pt{36, 108}}}),
        false};
    g.SetClipMask({filled});
    g.AddOutline(Poly({{Pt{0, 0}, Pt{144, 0}, Pt{144, 144}, Pt{0, 144}},
                  {Pt{36, 36}, Pt{108, 36}, Pt{108, 108}, Pt{36, 108}}}));
    CheckCell(g, 1, 1, 3, "non-zero clip: inner square stays filled");
    CheckCell(g, 3, 1, 2, "non-zero clip: inner right edge bumped");
  }

  // SDK curve flattening (§6.36): a cubic whose control points lie on the
  // chord is flat (deviation 0 < 0.0625) and flattens to the single chord
  // p0->p3; the subpath closes back on itself so each chord cell is bumped
  // twice.
  {
    GridHash2D g = MakeGrid();
    g.MarkRect(Rect{0, 0, 144, 144}, GridHash2D::kAlphaRegionCode);
    const SdkPath curve = {{SdkSeg{0, Pt{0, 0}, Pt{}, Pt{}},
                            SdkSeg{2, Pt{30, 30}, Pt{60, 60}, Pt{90, 90}}}};
    g.AddOutline(curve);
    CheckCell(g, 0, 0, 2, "flat cubic: chord start bumped once");
    CheckCell(g, 1, 1, 2, "flat cubic: chord cell bumped once");
    CheckCell(g, 2, 2, 1, "flat cubic: chord end cell not bumped");
  }
  // A strongly curved cubic (arch) subdivides by de Casteljau: the curve
  // apex (0.375+0.375)*144 = 108 reaches row 3, which the chord never touches.
  {
    GridHash2D g = MakeGrid();
    g.MarkRect(Rect{0, 0, 144, 144}, GridHash2D::kAlphaRegionCode);
    const SdkPath arch = {{SdkSeg{0, Pt{0, 0}, Pt{}, Pt{}},
                           SdkSeg{2, Pt{0, 144}, Pt{144, 144}, Pt{144, 0}}}};
    g.AddOutline(arch);
    bool top_bumped = false;
    for (int x = 0; x < 4; ++x) {
      if (g.CellValue(x, 3) > 1) {
        top_bumped = true;
      }
    }
    Check(top_bumped, "curved cubic: subdivided outline reaches the arch top");
  }

  // MarkRect boundary rule (DQ spans, §6.36): a rectangle ending exactly on a
  // cell boundary (36..108) covers cells 1..2 only, not cell 3.
  {
    GridHash2D g = MakeGrid();
    g.MarkRect(Rect{36, 36, 108, 108}, GridHash2D::kAlphaRegionCode);
    CheckCell(g, 1, 1, 1, "markrect: inside corner marked");
    CheckCell(g, 2, 2, 1, "markrect: inside top-right marked");
    CheckCell(g, 3, 1, 0, "markrect: boundary cell right not marked");
    CheckCell(g, 1, 3, 0, "markrect: boundary cell top not marked");
    CheckCell(g, 0, 0, 0, "markrect: outside corner not marked");
  }
  // FillPath: the SDK path fill marks the cells the DQ spans cover, using the
  // callback's code mapping (alpha region 1; smooth shade 100/25/0).
  {
    GridHash2D g = MakeGrid();
    g.FillPath(Poly({{Pt{36, 36}, Pt{108, 36}, Pt{108, 108}, Pt{36, 108}}}),
               GridHash2D::MarkKind::kAlphaRegion);
    CheckCell(g, 1, 1, 1, "fillpath alpha: inside cell marked 1");
    CheckCell(g, 2, 2, 1, "fillpath alpha: inside cell marked 1 (2,2)");
    CheckCell(g, 0, 1, 0, "fillpath alpha: outside cell stays 0");
    CheckCell(g, 3, 2, 0, "fillpath alpha: right boundary cell stays 0");
  }
  {
    GridHash2D g = MakeGrid();
    const SdkPath square =
        Poly({{Pt{36, 36}, Pt{108, 36}, Pt{108, 108}, Pt{36, 108}}});
    g.FillPath(square, GridHash2D::MarkKind::kSmoothShade, /*shade_code=*/1);
    CheckCell(g, 1, 1, 25, "fillpath shade: code 1 maps to 25");
    GridHash2D g2 = MakeGrid();
    g2.FillPath(square, GridHash2D::MarkKind::kSmoothShade, /*shade_code=*/100);
    CheckCell(g2, 1, 1, 100, "fillpath shade: code 100 maps to 100");
    GridHash2D g3 = MakeGrid();
    g3.FillPath(square, GridHash2D::MarkKind::kSmoothShade, /*shade_code=*/7);
    CheckCell(g3, 1, 1, 0, "fillpath shade: unknown code maps to 0");
  }

  // Mode-3 intersect classification (intersectBlendModeCB +
  // checkLastIntersection): compares the path's covered cells with the
  // threshold and the path bounds with the grid rectangle.
  {
    GridHash2D g = MakeGrid();
    g.MarkRect(Rect{0, 0, 144, 144}, GridHash2D::kAlphaRegionCode);  // all 1
    const SdkPath square =
        Poly({{Pt{36, 36}, Pt{108, 36}, Pt{108, 108}, Pt{36, 108}}});
    // All covered cells are 1 > 0 and the bounds are inside the grid.
    Check(g.IntersectLeaf(square, /*threshold=*/0, Rect{36, 36, 108, 108}) ==
              GridHash2D::IntersectResult::kFully,
          "intersect: fully above threshold");
    // Threshold 1: covered cells are 1 <= 1 -> no above cell.
    Check(g.IntersectLeaf(square, /*threshold=*/1, Rect{36, 36, 108, 108}) ==
              GridHash2D::IntersectResult::kNone,
          "intersect: none above threshold");
    // Bounds outside the grid force "not above" -> partly even with above.
    Check(g.IntersectLeaf(square, /*threshold=*/0, Rect{-10, 36, 108, 108}) ==
              GridHash2D::IntersectResult::kPartly,
          "intersect: bounds outside grid -> partly");
  }
  {
    GridHash2D g = MakeGrid();
    g.MarkRect(Rect{0, 0, 144, 144}, 0);
    g.MarkRect(Rect{36, 36, 71, 71}, 5);  // cell (1,1) only = 5
    const SdkPath square =
        Poly({{Pt{36, 36}, Pt{108, 36}, Pt{108, 108}, Pt{36, 108}}});
    Check(g.IntersectLeaf(square, /*threshold=*/0, Rect{36, 36, 108, 108}) ==
              GridHash2D::IntersectResult::kPartly,
          "intersect: mixed cells -> partly");
    GridLeaf leaf;
    leaf.outline = square;
    std::vector<GridLeaf> leaves = {leaf};
    MarkIntersectSelection(&g, &leaves, /*threshold=*/0);
    Check(!(leaves[0].intersect_flags & 4), "intersect flags: not fully");
    Check((leaves[0].intersect_flags & 0x100) != 0,
          "intersect flags: partly 0x100 set");
  }

  // FillPath with active clip layers (AVHash2D::openPathClip port clip): a
  // clipped fill only writes cells inside every clip layer's DQ span.
  {
    GridHash2D g = MakeGrid();
    const SdkPath square =
        Poly({{Pt{36, 36}, Pt{108, 36}, Pt{108, 108}, Pt{36, 108}}});
    const GridHash2D::ClipPath clip = {
        Poly({{Pt{36, 36}, Pt{108, 36}, Pt{108, 108}, Pt{36, 108}}}), false};
    g.FillPath(square, GridHash2D::MarkKind::kAlphaRegion, 1, {clip});
    CheckCell(g, 1, 1, 1, "clipped fill: inside clip cell written");
    CheckCell(g, 2, 2, 1, "clipped fill: inside clip cell written (2,2)");
    CheckCell(g, 0, 0, 0, "clipped fill: outside clip cell untouched");
    // The full page fill under the same clip is also restricted.
    GridHash2D g2 = MakeGrid();
    g2.FillPath(Poly({{Pt{0, 0}, Pt{144, 0}, Pt{144, 144}, Pt{0, 144}}}),
                GridHash2D::MarkKind::kAlphaRegion, 1, {clip});
    CheckCell(g2, 1, 1, 1, "clipped page fill: inside clip cell written");
    CheckCell(g2, 3, 3, 0, "clipped page fill: outside clip cell untouched");
  }

  // GetNextTile / DetermineAdaptiveTileBoundaries (§2.2.2, §2.2.3).
  {
    GridHash2D g = MakeGrid();
    g.SetThreshold(0);
    g.MarkRect(Rect{36, 36, 108, 108}, GridHash2D::kAlphaRegionCode);
    Rect tile{0, 0, 0, 0};
    int count = 0;
    const bool got = g.GetNextTile(&tile, &count, /*max_cells=*/0xFFFFFFFFu);
    Check(got, "next tile: first tile returned");
    Check(tile.left == 36.0f && tile.bottom == 36.0f && tile.right == 108.0f &&
              tile.top == 108.0f,
          "next tile: rect covers the 2x2 complex block");
    Check(count == 4, "next tile: written cell count 4");
    Check(g.GetNumComplexCells() == 0, "next tile: tile cells cleared");
    Check(!g.GetNextTile(&tile, &count, 0xFFFFFFFFu),
          "next tile: exhausted grid returns false");
  }
  {
    GridHash2D g = MakeGrid();
    g.MarkRect(Rect{36, 36, 108, 108}, 5);
    const std::vector<Rect> tiles = g.DetermineAdaptiveTileBoundaries(4000);
    Check(!tiles.empty(), "adaptive tiles: boundary list non-empty");
    bool inside = true;
    for (const Rect& t : tiles) {
      if (t.left < 0.0f || t.bottom < 0.0f || t.right > 144.0f ||
          t.top > 144.0f || t.right <= t.left || t.top <= t.bottom) {
        inside = false;
      }
    }
    Check(inside, "adaptive tiles: every tile inside the page bounds");
  }

  // Form-overlap detector count test (intersectionCountBlendModeCB +
  // checkLastIntersection, §6.28): threshold 0 means "already marked".
  {
    GridHash2D g = MakeGrid();
    const SdkPath square =
        Poly({{Pt{36, 36}, Pt{108, 36}, Pt{108, 108}, Pt{36, 108}}});
    const auto c0 = g.CountIntersect(square, /*threshold=*/0,
                                     Rect{36, 36, 108, 108});
    Check(c0.above == 0 && c0.not_above == 4 && !c0.overlap && c0.not_overlap,
          "count intersect: empty grid -> not_overlap only");
    g.MarkRect(Rect{36, 36, 108, 108}, GridHash2D::kAlphaRegionCode);
    const auto c1 = g.CountIntersect(square, /*threshold=*/0,
                                     Rect{36, 36, 108, 108});
    Check(c1.above == 4 && c1.not_above == 0 && c1.overlap && !c1.not_overlap,
          "count intersect: marked grid -> overlap only");
    const auto c2 = g.CountIntersect(square, /*threshold=*/0,
                                     Rect{-10, 36, 108, 108});
    Check(c2.overlap && c2.not_overlap,
          "count intersect: bounds outside grid -> not_overlap added");
  }

  // AVHash2D heuristics (§6.4, §6.6, §6.28).
  {
    // SdkPathBounds / RectSdkPath.
    const SdkPath sq =
        Poly({{Pt{36, 36}, Pt{108, 36}, Pt{108, 108}, Pt{36, 108}}});
    const Rect b = SdkPathBounds(sq);
    Check(b.left == 36 && b.bottom == 36 && b.right == 108 && b.top == 108,
          "heuristics: SdkPathBounds of square");
    const auto mask = MakeGrid().PathMask(sq);
    Check(mask.size() == 16 && mask[1 * 4 + 1] == 1 && mask[2 * 4 + 2] == 1 &&
              mask[0] == 0 && mask[15] == 0,
          "heuristics: PathMask covers 36..108 square cells only");
    // RectSdkPath round-trips its bounds.
    const Rect rb = SdkPathBounds(RectSdkPath(Rect{1, 2, 3, 4}));
    Check(rb.left == 1 && rb.bottom == 2 && rb.right == 3 && rb.top == 4,
          "heuristics: RectSdkPath bounds");
  }
  {
    // AlphaRegionHeuristic::visitLeaf without flags bit 0: intersect probe at
    // threshold 0 sets bit 2 only when the leaf overlaps a marked cell.
    GridHash2D g = MakeGrid();
    GridLeaf leaf;
    leaf.outline =
        Poly({{Pt{36, 36}, Pt{108, 36}, Pt{108, 108}, Pt{36, 108}}});
    HeuristicLeafInfo info;
    Check(!AlphaRegionVisitLeaf(&g, leaf, &info) && info.flags == 0,
          "alpha visitLeaf: empty grid, no flags -> not above, no expand");
    g.MarkRect(Rect{0, 0, 144, 144}, GridHash2D::kAlphaRegionCode);
    Check(AlphaRegionVisitLeaf(&g, leaf, &info) && info.flags == 2,
          "alpha visitLeaf: marked grid -> above sets bit 2, expands");
    // Flags bit 0 set: marked unless colour server has no art tree and type 3.
    GridHash2D g2 = MakeGrid();
    HeuristicLeafInfo i1;
    i1.flags = 1;
    i1.color_has_art_tree = true;
    Check(AlphaRegionVisitLeaf(&g2, leaf, &i1) && (i1.flags & 2) != 0 &&
              g2.CellValue(1, 1) == 1,
          "alpha visitLeaf: flags&1 + art tree -> mark code 1, bit 2");
    GridHash2D g3 = MakeGrid();
    HeuristicLeafInfo i2;
    i2.flags = 1;
    i2.color_has_art_tree = false;
    i2.color_object_type = 3;
    Check(AlphaRegionVisitLeaf(&g3, leaf, &i2) && (i2.flags & 2) != 0 &&
              g3.CellValue(1, 1) == 0,
          "alpha visitLeaf: flags&1 + no art tree + type 3 -> no mark");
    GridHash2D g4 = MakeGrid();
    HeuristicLeafInfo i3;
    i3.flags = 1;
    i3.color_has_art_tree = false;
    i3.color_object_type = 2;
    Check(AlphaRegionVisitLeaf(&g4, leaf, &i3) && g4.CellValue(1, 1) == 1,
          "alpha visitLeaf: flags&1 + no art tree + type 2 -> mark code 1");
  }
  {
    // UnderneathObjectDetector::visitLeaf: no art tree -> mark code 1; descend
    // when either server owns an art tree.
    GridHash2D g = MakeGrid();
    GridLeaf leaf;
    leaf.outline =
        Poly({{Pt{36, 36}, Pt{108, 36}, Pt{108, 108}, Pt{36, 108}}});
    HeuristicLeafInfo no_tree;
    Check(!UnderneathObjectVisitLeaf(&g, leaf, no_tree) &&
              g.CellValue(1, 1) == 1,
          "underneath visitLeaf: no art tree -> mark code 1, no descend");
    GridHash2D g2 = MakeGrid();
    HeuristicLeafInfo color_tree;
    color_tree.color_has_art_tree = true;
    Check(UnderneathObjectVisitLeaf(&g2, leaf, color_tree) &&
              g2.CellValue(1, 1) == 0,
          "underneath visitLeaf: colour art tree -> descend, no mark");
    GridHash2D g3 = MakeGrid();
    HeuristicLeafInfo alpha_tree;
    alpha_tree.alpha_has_art_tree = true;
    Check(UnderneathObjectVisitLeaf(&g3, leaf, alpha_tree) &&
              g3.CellValue(1, 1) == 1,
          "underneath visitLeaf: alpha art tree only -> mark + descend");
    // visitDictGroup overlap probe (marked cell 1,1 lies inside bounds).
    GridHash2D g4 = MakeGrid();
    Check(!UnderneathDictGroupOverlaps(&g4, Rect{36, 36, 72, 72}),
          "underneath dictGroup: empty grid -> no overlap");
    g4.MarkRect(Rect{36, 36, 72, 72}, GridHash2D::kAlphaRegionCode);
    Check(UnderneathDictGroupOverlaps(&g4, Rect{36, 36, 72, 72}),
          "underneath dictGroup: marked cell -> overlap");
  }
  {
    // FormOverlapDetector: visitLeaf marks when flag bit 0 set; dictGroup
    // counts covered cells above/below threshold 0.
    GridHash2D g = MakeGrid();
    GridLeaf leaf;
    leaf.outline =
        Poly({{Pt{36, 36}, Pt{108, 36}, Pt{108, 108}, Pt{36, 108}}});
    HeuristicLeafInfo off;
    FormOverlapVisitLeaf(&g, leaf, off);
    Check(g.CellValue(1, 1) == 0, "formOverlap visitLeaf: flag unset -> no mark");
    HeuristicLeafInfo on;
    on.flags = 1;
    FormOverlapVisitLeaf(&g, leaf, on);
    Check(g.CellValue(1, 1) == 1, "formOverlap visitLeaf: flag set -> mark 1");
    const auto c = FormOverlapDictGroup(&g, Rect{36, 36, 108, 108});
    Check(c.above == 4 && c.not_above == 0 && c.overlap && !c.not_overlap,
          "formOverlap dictGroup: fully overlaps marked cells");
  }
  {
    // TextComplexityGrid: a text group covered by two distinct drawn objects
    // counts 2 (code 1 each); one object drawn twice counts once.
    GridHash2D g = MakeGrid();
    TextComplexityGrid tg(g);
    const SdkPath box =
        Poly({{Pt{36, 36}, Pt{108, 36}, Pt{108, 108}, Pt{36, 108}}});
    const int rec0 = tg.EnterTextGroup(box);
    const int rec1 = tg.EnterTextGroup(
        Poly({{Pt{108, 108}, Pt{144, 108}, Pt{144, 144}, Pt{108, 144}}}));
    Check(rec0 == 0 && rec1 == 1, "text complexity: record indices");
    tg.DrawObject(box, 1);  // object 1 covers rec0 cells
    tg.DrawObject(box, 1);  // object 2 same area -> rec0 counts 2
    tg.DrawObject(
        Poly({{Pt{0, 0}, Pt{144, 0}, Pt{144, 144}, Pt{0, 144}}}), 5);
    // rec0 = 1 + 1 + 5 = 7 (two distinct box objects + full-page object);
    // rec1 = 5 (only the full-page object).
    Check(tg.GetComplexTexts(0) == std::vector<int>({0, 1}),
          "text complexity: threshold 0 -> both texts");
    Check(tg.GetComplexTexts(5) == std::vector<int>({0}),
          "text complexity: threshold 5 -> only rec0 (7 > 5, 5 not > 5)");
    Check(tg.GetComplexTexts(7).empty(),
          "text complexity: threshold 7 -> none");
    // addCurTextToList semantics: cells in the first group each receive their
    // own 1-based list id (fresh grid words are 0); the second group reuses
    // those ids on overlapping cells and allocates new ids elsewhere.
    TextComplexityGrid tg2(g);
    const int r0 = tg2.EnterTextGroup(
        Poly({{Pt{36, 36}, Pt{108, 36}, Pt{108, 72}, Pt{36, 72}}}));
    const uint16_t id_a = tg2.CellListId(1, 1);
    const uint16_t id_b = tg2.CellListId(2, 1);
    Check(r0 == 0 && id_a == 1 && id_b == 2,
          "text complexity: fresh cells allocate distinct 1-based list ids");
    const int r1 = tg2.EnterTextGroup(
        Poly({{Pt{72, 36}, Pt{144, 36}, Pt{144, 72}, Pt{72, 72}}}));
    Check(r1 == 1 && tg2.CellListId(1, 1) == id_a &&
              tg2.CellListId(2, 1) == id_b &&
              tg2.CellListId(3, 1) == 3,
          "text complexity: overlapping cell reuses list id, new cell allocates");
    // Seeded cell word != 0 reuses that exact list id (binary addCurTextToList
    // treats the non-zero cell word as the 1-based list id).
    TextComplexityGrid tg3(g);
    tg3.SetCellListId(1, 1, 1);
    tg3.EnterTextGroup(
        Poly({{Pt{36, 36}, Pt{72, 36}, Pt{72, 72}, Pt{36, 72}}}));
    tg3.DrawObject(Poly({{Pt{36, 36}, Pt{72, 36}, Pt{72, 72}, Pt{36, 72}}}), 4);
    Check(tg3.CellListId(1, 1) == 1 &&
              tg3.GetComplexTexts(3) == std::vector<int>({0}),
          "text complexity: seeded cell word 1 reuses list 1");
  }

  // Path stroker (§8.4.3.3; AGM PathStroker / DQReduce3TStroke).
  {
    auto line = [](Pt a, Pt b) {
      return SdkPath{{SdkSeg{0, a}, SdkSeg{1, b}}};
    };
    // Butt cap: one quadrant x 0..10, y -1..1.
    const auto butt =
        StrokeOutline(line(Pt{0, 0}, Pt{10, 0}), StrokeStyle{2.0, 0, -1, 0});
    // The AGM QuickStrokeLine (0x5209e0) emits the left/right offset corners
    // in clockwise order (signed area < 0); PDF nonzero fill is orientation
    // independent.
    Check(butt.size() == 1 && SignedArea(butt[0]) < 0,
          "stroke: butt segment emits one AGM quad (clockwise)");
    const Rect bb = LoopsBounds(butt);
    Check(bb.left == 0 && bb.right == 10 && bb.bottom == -1 && bb.top == 1,
          "stroke: butt bounds");
    // Square caps extend 1 unit beyond both ends.
    StrokeStyle sq{2.0, 2, -1, 0};
    const auto square = StrokeOutline(line(Pt{0, 0}, Pt{10, 0}), sq);
    const Rect sb = LoopsBounds(square);
    Check(sb.left == -1 && sb.right == 11 && InLoops(square, Pt{-0.5, 0.5}) &&
              !InLoops(square, Pt{-1.1, 0.5}),
          "stroke: square cap extends half width past ends");
    // Round caps: circle ends, no square corner.
    StrokeStyle rd{2.0, 1, -1, 0};
    rd.flatness = 0.01;
    const auto round = StrokeOutline(line(Pt{0, 0}, Pt{10, 0}), rd);
    Check(InLoops(round, Pt{10.5, 0}) && InLoops(round, Pt{10.9, 0.3}) &&
              !InLoops(round, Pt{10.9, 0.9}),
          "stroke: round cap covers circle, not square corner");
    // Miter join reaches (11,-1); bevel stops at the corner diagonal; round
    // join covers the quarter disc but not the miter corner.
    const SdkPath corner = {
        {SdkSeg{0, Pt{0, 0}}, SdkSeg{1, Pt{10, 0}}, SdkSeg{1, Pt{10, 10}}}};
    StrokeStyle mit{2.0, 0, -1, 0, 10.0};
    StrokeStyle bev{2.0, 0, -1, 2, 10.0};
    StrokeStyle rj{2.0, 0, -1, 1, 10.0};
    const auto mloops = StrokeOutline(corner, mit);
    const auto bloops = StrokeOutline(corner, bev);
    const auto rloops = StrokeOutline(corner, rj);
    Check(InLoops(mloops, Pt{10.9, -0.9}) && !InLoops(bloops, Pt{10.9, -0.9}),
          "stroke: miter join reaches outer corner, bevel does not");
    Check(InLoops(rloops, Pt{10.7, -0.7}) && !InLoops(bloops, Pt{10.7, -0.7}),
          "stroke: round join covers outer quarter, bevel does not");
    // Miter limit 1 → falls back to bevel.
    StrokeStyle tight{2.0, 0, -1, 0, 1.0};
    const auto tloops = StrokeOutline(corner, tight);
    Check(!InLoops(tloops, Pt{10.9, -0.9}),
          "stroke: miter limit fallback to bevel");
    // Closed square: outline only, centre stays unpainted, outer miter at
    // (-1,-1) painted.
    const SdkPath cbox = {
        {SdkSeg{0, Pt{0, 0}}, SdkSeg{1, Pt{10, 0}}, SdkSeg{1, Pt{10, 10}},
         SdkSeg{1, Pt{0, 10}}, SdkSeg{3}}};
    const auto cloops = StrokeOutline(cbox, mit);
    Check(!InLoops(cloops, Pt{5, 5}) && InLoops(cloops, Pt{-0.5, -0.5}) &&
              InLoops(cloops, Pt{5, 0.5}),
          "stroke: closed square outline has no centre, mitered corners");
    // Dash pattern {2,2} on 0..10 → on spans 0..2, 4..6, 8..10.
    StrokeStyle dash{2.0, 0, -1, 0, 10.0, {2.0, 2.0}, 0.0};
    const auto dloops = StrokeOutline(line(Pt{0, 0}, Pt{10, 0}), dash);
    Check(dloops.size() == 3 && InLoops(dloops, Pt{1, 0}) &&
              !InLoops(dloops, Pt{3, 0}) && InLoops(dloops, Pt{5, 0}) &&
              InLoops(dloops, Pt{9, 0}),
          "stroke: dash {2,2} yields 3 on-spans");
    StrokeStyle dashp{2.0, 0, -1, 0, 10.0, {2.0, 2.0}, 1.0};
    const auto ploops = StrokeOutline(line(Pt{0, 0}, Pt{10, 0}), dashp);
    Check(InLoops(ploops, Pt{0.5, 0}) && !InLoops(ploops, Pt{1.5, 0}) &&
              InLoops(ploops, Pt{3.5, 0}),
          "stroke: dash phase 1 shifts spans (0..1, 3..5, ...)");
  }
  {
    // Grid stroke leaf marking (AVHash2D::stroke → port stroke → spans).
    GridHash2D g = MakeGrid();
    const SdkPath line = {{SdkSeg{0, Pt{10, 54}}, SdkSeg{1, Pt{134, 54}}}};
    StrokeStyle st;
    st.width = 18.0;  // half width 9pt = 0.25 cell around row 1 (y 45..63)
    g.StrokePath(line, st, GridHash2D::MarkKind::kAlphaRegion);
    bool ok = true;
    for (int x = 0; x < 4; ++x) {
      ok = ok && CheckCell(g, x, 1, 1, "stroke grid: row 1 marked");
      ok = ok && CheckCell(g, x, 0, 0, "stroke grid: row 0 unmarked");
      ok = ok && CheckCell(g, x, 2, 0, "stroke grid: row 2 unmarked");
    }
    Check(ok, "stroke grid: horizontal segment marks exactly row 1");
    // A stroke leaf goes through ComputeComplexityGrid's stroke path and has
    // no phase-2 outline crossing bumps (visitStrokeLeaf).
    GridHash2D g2 = MakeGrid();
    g2.SetThreshold(0);
    GridLeaf leaf;
    leaf.outline = line;
    leaf.stroked = true;
    leaf.stroke.width = 18.0;
    const int complex = ComputeComplexityGrid(&g2, {leaf});
    Check(complex == 4 && CheckCell(g2, 0, 1, 1, "stroke leaf cell value"),
          "stroke leaf: ComputeComplexityGrid marks stroke span without bumps");
    // Hairline (width 0) still paints one cell.
    GridHash2D g3 = MakeGrid();
    StrokeStyle hair;
    hair.width = 0.0;
    g3.StrokePath(line, hair, GridHash2D::MarkKind::kAlphaRegion);
    Check(g3.CellValue(0, 1) == 1 && g3.CellValue(3, 1) == 1,
          "stroke grid: hairline width paints cells");
  }
  // DQReduce3TStroke_T wide-span sub-pixel rule (0x4a1c70), stroke path only.
  // Cell-space polygons feed the rasterizer directly so the span x0/x1
  // fractions and the per-emitted-span parity can be controlled exactly.
  {
    const int gw = 8;
    const int gh = 8;
    // A tall rectangle x[0.5,3.0], y[1,4]: right edge lands exactly on cell 3.
    // The middle row (2) is interior to both vertical edges (+0x11 == 0), so
    // the wide span's start nudges 0 -> 1; rows 1 and 3 are the edges'
    // boundary rows (+0x11 != 0) and keep cell 0.
    const std::vector<std::vector<Pt>> tall = {
        {Pt{0.5, 1.0}, Pt{3.0, 1.0}, Pt{3.0, 4.0}, Pt{0.5, 4.0}}};
    const std::vector<uint8_t> ms = RasterizeCellLayer(tall, false, gw, gh,
                                                       /*stroke=*/true);
    const std::vector<uint8_t> mf = RasterizeCellLayer(tall, false, gw, gh,
                                                       /*stroke=*/false);
    auto at = [&](const std::vector<uint8_t>& m, int x, int y) {
      return m[y * gw + x] != 0;
    };
    bool ok = true;
    // Boundary rows keep the full [0,3) span.
    ok = ok && at(ms, 0, 1) && at(ms, 1, 1) && at(ms, 2, 1) && !at(ms, 3, 1);
    ok = ok && at(ms, 0, 3) && at(ms, 1, 3) && at(ms, 2, 3) && !at(ms, 3, 3);
    // Interior row: right edge on the boundary moves start 0 -> 1 ([1,3)).
    ok = ok && !at(ms, 0, 2) && at(ms, 1, 2) && at(ms, 2, 2) && !at(ms, 3, 2);
    // Fill rule is untouched: every covered row spans [0,3).
    ok = ok && at(mf, 0, 1) && at(mf, 0, 2) && at(mf, 0, 3);
    // Rows above/below the rectangle are empty.
    ok = ok && !at(ms, 1, 0) && !at(ms, 1, 4);
    Check(ok, "stroke span: boundary x1 nudges start on interior rows only");

    // Exactly cell-aligned left edge (x0 low16 == 0) on an interior row:
    // `cmp r14w,1; sbb r9w,0xffff` adds 0 (not -1), so the span starts at 1.
    const std::vector<std::vector<Pt>> aligned = {
        {Pt{1.0, 1.0}, Pt{3.0, 1.0}, Pt{3.0, 4.0}, Pt{1.0, 4.0}}};
    const std::vector<uint8_t> ma = RasterizeCellLayer(aligned, false, gw, gh,
                                                       /*stroke=*/true);
    Check(!at(ma, 0, 2) && at(ma, 1, 2) && at(ma, 2, 2) && !at(ma, 3, 2),
          "stroke span: aligned x0 keeps start on interior row");
  }
  {
    const int gw = 8;
    const int gh = 8;
    // Two tall rectangles: the second (x[3.5,6.2]) has a sub-pixel right edge
    // and is the second emitted span on the row (parity 1), so its wide span
    // shrinks end 7 -> 6; cell 6 must stay clear while cells 3..5 are marked.
    const std::vector<std::vector<Pt>> two = {
        {Pt{0.5, 1.0}, Pt{1.5, 1.0}, Pt{1.5, 4.0}, Pt{0.5, 4.0}},
        {Pt{3.5, 1.0}, Pt{6.2, 1.0}, Pt{6.2, 4.0}, Pt{3.5, 4.0}}};
    const std::vector<uint8_t> m = RasterizeCellLayer(two, false, gw, gh,
                                                      /*stroke=*/true);
    auto at = [&](int x, int y) { return m[y * gw + x] != 0; };
    Check(at(3, 2) && at(4, 2) && at(5, 2) && !at(6, 2),
          "stroke span: parity-1 sub-pixel x1 shrinks end by one");
  }
  {
    const int gw = 8;
    const int gh = 8;
    // Narrow span x[1.2,1.8] (< 1 cell): forced to exactly one cell, unchanged.
    const std::vector<std::vector<Pt>> narrow = {
        {Pt{1.2, 1.0}, Pt{1.8, 1.0}, Pt{1.8, 4.0}, Pt{1.2, 4.0}}};
    const std::vector<uint8_t> m = RasterizeCellLayer(narrow, false, gw, gh,
                                                      /*stroke=*/true);
    auto at = [&](int x, int y) { return m[y * gw + x] != 0; };
    Check(at(1, 2) && !at(0, 2) && !at(2, 2),
          "stroke span: narrow span stays exactly one cell");
  }
  // DQReduce3TStroke_T `+0x11` gate is a SINGLE per-span byte, NOT a per-side
  // pair: the reducer reads `[span+0x11]` once for the record it is emitting
  // (0x4a1fc3 / 0x4a2170) and uses it to suppress/allow the whole wide span's
  // nudge. The byte is the opening (left) crossing's edge first/last-band flag
  // (written 1 on a band, 0 on interior bands by ReduceLine_T<...,true>, e.g.
  // 0x49db1d / 0x49dc1d / 0x49dc7b). So the SAME boolean gates both sides. The
  // former per-side model (end nudge gated on the right crossing) gives the
  // opposite answer on these mismatched rows, which is why these tests fail it.
  {
    const int gw = 10;
    const int gh = 6;
    // A small rect on the left (rows 1..2) makes the right quad the SECOND
    // emitted span on row 1 (parity 1), so it reaches the end-nudge branch.
    const std::vector<Pt> a = {Pt{1.5, 1}, Pt{3.5, 1}, Pt{3.5, 3}, Pt{1.5, 3}};
    // Right quad #1: left edge spans rows 0..2 (INTERIOR on row 1 -> gate clear
    // would apply the nudge); right edge spans row 1 only (BAND). Per the single
    // gate the OPENING (left) crossing is interior, so the nudge IS applied and
    // the sub-pixel right edge (7.2) shrinks end 8 -> 7: span [4,7).
    const std::vector<Pt> b1 = {Pt{4.5, 0}, Pt{4.5, 3}, Pt{7.2, 2},
                                Pt{7.2, 1}};
    const std::vector<uint8_t> m1 =
        RasterizeCellLayer({a, b1}, false, gw, gh, /*stroke=*/true);
    auto at1 = [&](int x, int y) { return m1[y * gw + x] != 0; };
    bool ok = true;
    // A = [1,4) (opening band, no nudge); B1 = [4,7) (opening interior, nudge).
    ok = ok && at1(1, 1) && at1(2, 1) && at1(3, 1);
    ok = ok && at1(4, 1) && at1(5, 1) && at1(6, 1) && !at1(7, 1) && !at1(8, 1);
    ok = ok && !at1(0, 1);
    Check(ok,
          "stroke span: single gate, opening interior applies end nudge "
          "(right crossing band ignored)");
  }
  {
    const int gw = 10;
    const int gh = 6;
    const std::vector<Pt> a = {Pt{1.5, 1}, Pt{3.5, 1}, Pt{3.5, 3}, Pt{1.5, 3}};
    // Right quad #2: left edge spans rows 0..2 (INTERIOR); right edge spans row
    // 1 only (BAND). Mirror of #1: the opening (left) crossing is interior, so
    // the single gate applies the nudge -> end 8 -> 7: span [4,7).
    const std::vector<Pt> b2 = {Pt{4.5, 0}, Pt{4.5, 3}, Pt{7.2, 2},
                                Pt{7.2, 1}};
    const std::vector<uint8_t> m2 =
        RasterizeCellLayer({a, b2}, false, gw, gh, /*stroke=*/true);
    auto at2 = [&](int x, int y) { return m2[y * gw + x] != 0; };
    bool ok = true;
    ok = ok && at2(4, 1) && at2(5, 1) && at2(6, 1) && !at2(7, 1) && !at2(8, 1);
    Check(ok,
          "stroke span: single gate, opening interior applies end nudge "
          "(right crossing band ignored, mirror)");
  }
  {
    const int gw = 10;
    const int gh = 6;
    const std::vector<Pt> a = {Pt{1.5, 1}, Pt{3.5, 1}, Pt{3.5, 3}, Pt{1.5, 3}};
    // Right quad #3: left edge spans row 1 only (BAND); right edge spans rows
    // 0..2 (INTERIOR on row 1). The OPENING (left) crossing is a band, so the
    // single gate SUPPRESSES the whole span's nudge: end stays 8 -> [4,8).
    const std::vector<Pt> b3 = {Pt{4.5, 1}, Pt{4.5, 2}, Pt{7.2, 3},
                                Pt{7.2, 0}};
    const std::vector<uint8_t> m3 =
        RasterizeCellLayer({a, b3}, false, gw, gh, /*stroke=*/true);
    auto at3 = [&](int x, int y) { return m3[y * gw + x] != 0; };
    bool ok = true;
    ok = ok && at3(4, 1) && at3(5, 1) && at3(6, 1) && at3(7, 1) && !at3(8, 1);
    Check(ok,
          "stroke span: single gate, opening band suppresses nudge "
          "(right crossing interior ignored)");
  }

  // DQReduce3Fill winding rules and span merging (§6.36, ⑩).
  {
    using pdf_flatten::ClipLayer;
    const SdkPath full = RectSdkPath(Rect{0, 0, 144, 144});
    auto count_marked = [](const GridHash2D& g) {
      int n = 0;
      for (int y = 0; y < g.Height(); ++y)
        for (int x = 0; x < g.Width(); ++x)
          if (g.CellValue(x, y) != 0) ++n;
      return n;
    };
    // Two overlapping same-direction squares: non-zero fills the union (7
    // cells), even-odd removes the overlap (6 cells, (1,1) empty).
    const SdkPath overlap = Poly(
        {{Pt{0, 0}, Pt{72, 0}, Pt{72, 72}, Pt{0, 72}},
         {Pt{36, 36}, Pt{108, 36}, Pt{108, 108}, Pt{36, 108}}});
    GridHash2D gnz = MakeGrid();
    gnz.FillPath(full, GridHash2D::MarkKind::kAlphaRegion, 1,
                 {ClipLayer{overlap, /*even_odd=*/false}});
    Check(count_marked(gnz) == 7 && gnz.CellValue(1, 1) == 1,
          "winding: non-zero overlapping squares fill union");
    GridHash2D geo = MakeGrid();
    geo.FillPath(full, GridHash2D::MarkKind::kAlphaRegion, 1,
                 {ClipLayer{overlap, /*even_odd=*/true}});
    Check(count_marked(geo) == 6 && geo.CellValue(1, 1) == 0 &&
              geo.CellValue(0, 0) == 1 && geo.CellValue(2, 2) == 1,
          "winding: even-odd overlapping squares leave the overlap empty");
    // Nested same-direction squares: non-zero keeps the centre, even-odd
    // punches the hole.
    const SdkPath nested = Poly(
        {{Pt{0, 0}, Pt{144, 0}, Pt{144, 144}, Pt{0, 144}},
         {Pt{36, 36}, Pt{72, 36}, Pt{72, 72}, Pt{36, 72}}});
    GridHash2D nnz = MakeGrid();
    nnz.FillPath(full, GridHash2D::MarkKind::kAlphaRegion, 1,
                 {ClipLayer{nested, false}});
    Check(count_marked(nnz) == 16,
          "winding: non-zero nested same direction fills centre");
    GridHash2D neo = MakeGrid();
    neo.FillPath(full, GridHash2D::MarkKind::kAlphaRegion, 1,
                 {ClipLayer{nested, true}});
    Check(count_marked(neo) == 15 && neo.CellValue(1, 1) == 0,
          "winding: even-odd nested squares punch the hole");
    // Nested opposite-direction squares: both rules punch the hole.
    const SdkPath hole = Poly(
        {{Pt{0, 0}, Pt{144, 0}, Pt{144, 144}, Pt{0, 144}},
         {Pt{36, 36}, Pt{36, 72}, Pt{72, 72}, Pt{72, 36}}});
    GridHash2D hnz = MakeGrid();
    hnz.FillPath(full, GridHash2D::MarkKind::kAlphaRegion, 1,
                 {ClipLayer{hole, false}});
    Check(count_marked(hnz) == 15 && hnz.CellValue(1, 1) == 0,
          "winding: non-zero opposite direction cancels to hole");
    // Opposite duplicate cancels completely (winding 0).
    const SdkPath cancel = Poly(
        {{Pt{0, 0}, Pt{72, 0}, Pt{72, 72}, Pt{0, 72}},
         {Pt{0, 0}, Pt{0, 72}, Pt{72, 72}, Pt{72, 0}}});
    GridHash2D gc = MakeGrid();
    gc.FillPath(full, GridHash2D::MarkKind::kAlphaRegion, 1,
                {ClipLayer{cancel, false}});
    // Each cancelling crossing pair closes a zero-width span at x = 0 / 72;
    // the DQ min-width guard (`end == start → end + 1`) keeps one cell per
    // pair, so the interior cells stay empty.
    Check(count_marked(gc) == 4 && gc.CellValue(0, 0) == 1 &&
              gc.CellValue(2, 0) == 1 && gc.CellValue(1, 0) == 0 &&
              gc.CellValue(1, 1) == 0,
          "winding: cancelled duplicate closes zero-width spans only");
    // Adjacent cells (shared edge) and a sub-cell sliver (min-width guard).
    const SdkPath adjacent = Poly(
        {{Pt{0, 0}, Pt{36, 0}, Pt{36, 36}, Pt{0, 36}},
         {Pt{36, 0}, Pt{72, 0}, Pt{72, 36}, Pt{36, 36}}});
    GridHash2D ga = MakeGrid();
    ga.FillPath(adjacent, GridHash2D::MarkKind::kAlphaRegion);
    Check(ga.CellValue(0, 0) == 1 && ga.CellValue(1, 0) == 1 &&
              ga.CellValue(2, 0) == 0,
          "winding: adjacent squares merge across a shared edge");
    const SdkPath sliver = Poly(
        {{Pt{36, 36}, Pt{36.5, 36}, Pt{36.5, 37}, Pt{36, 37}}});
    GridHash2D gs = MakeGrid();
    gs.FillPath(sliver, GridHash2D::MarkKind::kAlphaRegion);
    Check(gs.CellValue(1, 1) == 1 && count_marked(gs) == 1,
          "winding: sub-cell sliver keeps one cell (min-width guard)");
    // Horizontal edge on a cell boundary: half-open band, no double crossing.
    const SdkPath col = Poly(
        {{Pt{0, 0}, Pt{36, 0}, Pt{36, 72}, Pt{0, 72}}});
    GridHash2D gb = MakeGrid();
    gb.FillPath(col, GridHash2D::MarkKind::kAlphaRegion);
    Check(count_marked(gb) == 2 && gb.CellValue(0, 0) == 1 &&
              gb.CellValue(0, 1) == 1 && gb.CellValue(0, 2) == 0,
          "winding: boundary-aligned edges use half-open bands");
  }

  // AGM PathStrokerParams width/arc rules (computeActualStrokeWidth 0x626d60,
  // actuallyDoThinStroke 0x626900, GetUserSpacePrecision 0x6278a0, §6.37).
  {
    double smax = 0.0, smin = 0.0;
    StrokeMatrixSingularValues(3, 4, 0, 0, &smax, &smin);
    Check(std::abs(smax - 5.0) < 1e-6 && std::abs(smin) < 1e-6,
          "width: singular values of (3,4;0,0) are 5 and 0");
    StrokeMatrixSingularValues(2, 0, 0, 7, &smax, &smin);
    Check(smax == 7 && smin == 2, "width: diagonal singular values");

    // Integer snapping: floor(w_dev + 0.5) - 1.
    double dev = 0.0;
    bool sn = false;
    Check(ComputeActualStrokeWidth(2.5, 1, 0, 0, 1, true, 0.0, false, &dev,
                                   &sn) == 2.0 && sn && dev == 2.5,
          "width: snap width 2.5 -> 2");
    Check(ComputeActualStrokeWidth(2.0, 1, 0, 0, 1, true) == 1.0,
          "width: snap width 2.0 -> 1");
    Check(ComputeActualStrokeWidth(2.6, 1, 0, 0, 1, true) == 2.0,
          "width: snap width 2.6 -> 2");
    Check(ComputeActualStrokeWidth(0.5, 1, 0, 0, 1, true) == 0.0,
          "width: snap width 0.5 -> 0 (hairline)");
    Check(ComputeActualStrokeWidth(2.5, 1, 0, 0, 1, true, 0.0, true) == 2.25,
          "width: alternate snap subtracts 0.25");
    Check(ComputeActualStrokeWidth(2.5, 1, 0, 0, 1, false) == 2.5,
          "width: thin=false disables snapping");
    Check(ComputeActualStrokeWidth(1001.0, 1, 0, 0, 1, true) == 1001.0,
          "width: w_dev > 1000 disables snapping");
    Check(ComputeActualStrokeWidth(2.5, 1, 0, 0, 2, true) == 2.5,
          "width: non-uniform matrix disables snapping");
    Check(std::abs(ComputeActualStrokeWidth(0.01, 4, 0, 0, 2, true, 0.2) -
                   0.1) < 1e-6,
          "width: precision / s_min lower bound");
    bool threw = false;
    try {
      ComputeActualStrokeWidth(1.0, 0, 0, 0, 0, true, 0.0);
    } catch (const std::runtime_error&) {
      threw = true;
    }
    Check(threw, "width: zero s_min throws unreasonable stroke width");
    Check(std::abs(GetUserSpacePrecision(4, 0, 0, 4) - 0.0625) < 1e-9,
          "width: GetUserSpacePrecision = 0.25 / s_max");
    // Thin-stroke policy thresholds (policy, width, flag).
    Check(!ActuallyDoThinStroke(ThinStrokePolicy::kNever, 0.1, true, 1, 0, 0,
                                1),
          "thin policy 0 is always false");
    Check(ActuallyDoThinStroke(ThinStrokePolicy::kBelowOne, 0.9, false, 1, 0,
                               0, 1) &&
              !ActuallyDoThinStroke(ThinStrokePolicy::kBelowOne, 1.2, false, 1,
                                    0, 0, 1) &&
              ActuallyDoThinStroke(ThinStrokePolicy::kBelowOne, 1.2, true, 1,
                                   0, 0, 1),
          "thin policy 1 thresholds 1.0 / 1.5");
    Check(ActuallyDoThinStroke(ThinStrokePolicy::kBelowHalf, 0.4, false, 1, 0,
                               0, 1) &&
              !ActuallyDoThinStroke(ThinStrokePolicy::kBelowHalf, 0.6, false,
                                    1, 0, 0, 1) &&
              ActuallyDoThinStroke(ThinStrokePolicy::kBelowHalf, 0.6, true, 1,
                                   0, 0, 1),
          "thin policy 2 thresholds 0.5 / 1.185");
    Check(ActuallyDoThinStroke(ThinStrokePolicy::kZeroOrBelowHalf, 0.0, false,
                               1, 0, 0, 1) &&
              !ActuallyDoThinStroke(ThinStrokePolicy::kZeroOrBelowHalf, 0.4,
                                    false, 1, 0, 0, 1) &&
              ActuallyDoThinStroke(ThinStrokePolicy::kZeroOrBelowHalf, 0.4,
                                   true, 1, 0, 0, 1),
          "thin policy 3 thresholds 0 / 0.5");
  }
  {
    // Round joins/caps are cubic Bezier arcs (AGM gLambdaTable factor), so the
    // outline path carries cubic segments and flattens with FlattenCurveSdk.
    const SdkPath line = {{SdkSeg{0, Pt{0, 0}}, SdkSeg{1, Pt{10, 0}}}};
    StrokeStyle rd{2.0, 1, -1, 1, 10.0};
    const SdkPath outline = StrokeOutlinePath(line, rd);
    int cubics = 0;
    for (const auto& sp : outline) {
      for (const SdkSeg& sg : sp) {
        if (sg.kind == 2) ++cubics;
      }
    }
    Check(cubics >= 2, "stroke: round caps emitted as cubic arcs");
  }
  {
    // Grid stroke adjust: snapping changes the device width by flatness
    // increments; stroke_adjust=false uses the exact width.
    // Cell 36pt, line at y=36.5 (row 1 boundary), width 72pt (2 cells):
    // snapped 2.0 -> 1.92 cells (rows 0..1), unsnapped 2 cells (rows 0..2).
    GridHash2D g_snap = MakeGrid();
    GridHash2D g_raw = MakeGrid();
    const SdkPath line = {{SdkSeg{0, Pt{18, 36.5}}, SdkSeg{1, Pt{126, 36.5}}}};
    StrokeStyle st;
    st.width = 72.0;
    g_snap.StrokePath(line, st, GridHash2D::MarkKind::kAlphaRegion);
    StrokeStyle raw = st;
    raw.stroke_adjust = false;
    g_raw.StrokePath(line, raw, GridHash2D::MarkKind::kAlphaRegion);
    Check(g_snap.CellValue(1, 0) == 1 && g_snap.CellValue(1, 1) == 1 &&
              g_snap.CellValue(1, 2) == 0,
          "stroke grid: snapped width covers rows 0..1 only");
    Check(g_raw.CellValue(1, 2) == 1,
          "stroke grid: stroke_adjust=false covers row 2 as well");
  }

  // AVServerShape predicates and PaintServer emission traits (§6.37).
  {
    // AVConstShape (non_const=false): all five predicates false.
    ServerShapeInfo c;
    c.paint = PatternPaintServerTraits(0xff);
    Check(!ShapeAlphaIsShape(c) && !ShapeHasAlpha(c) &&
              !ShapeHasBinaryAlpha(c) && !ShapeIsEPS(c) &&
              !ShapeIsBinaryOpaque(c),
          "server shape: AVConstShape returns false for all five");
    // AVNonConstServerShape with PaintServer base traits.
    ServerShapeInfo n;
    n.non_const = true;
    Check(!ShapeAlphaIsShape(n) && !ShapeHasAlpha(n) &&
              ShapeHasBinaryAlpha(n) && !ShapeIsEPS(n) &&
              !ShapeIsBinaryOpaque(n),
          "server shape: base PaintServer traits");
    n.alpha_is_shape_flag = true;
    Check(ShapeAlphaIsShape(n), "server shape: alphaIsShape flag bit");
    // ConstantPaintServer flags bit0/1/2.
    n.paint = ConstantPaintServerTraits(0x1);
    Check(ShapeHasAlpha(n) && ShapeHasBinaryAlpha(n) &&
              ShapeIsBinaryOpaque(n),
          "server shape: Constant emits alpha only (binary opaque, bit2 clear)");
    n.paint = ConstantPaintServerTraits(0x2);
    Check(!ShapeHasAlpha(n) && !ShapeHasBinaryAlpha(n),
          "server shape: Constant non-binary alpha");
    n.paint = ConstantPaintServerTraits(0x4);
    Check(!ShapeIsBinaryOpaque(n),
          "server shape: Constant non-binary colour");
    // ImagePaintServer fields +0x78/79/7a.
    n.paint = ImagePaintServerTraits(1, 1, 1);
    Check(ShapeHasAlpha(n) && !ShapeHasBinaryAlpha(n) &&
              !ShapeIsBinaryOpaque(n),
          "server shape: Image traits");
    // PatternPaintServer byte +0x108 bits 1/2/3/4.
    n.paint = PatternPaintServerTraits(0x10);
    Check(ShapeHasAlpha(n) && !ShapeHasBinaryAlpha(n),
          "server shape: Pattern HasBlendModes implies alpha, not binary");
    n.paint = PatternPaintServerTraits(0x02);
    Check(ShapeHasAlpha(n) && ShapeHasBinaryAlpha(n),
          "server shape: Pattern EmitsAlpha");
    // ShadingPaintServer byte +0x90.
    n.paint = ShadingPaintServerTraits(1);
    Check(ShapeHasAlpha(n) && ShapeHasBinaryAlpha(n) &&
              !ShapeIsBinaryOpaque(n),
          "server shape: Shading traits");
    // EPSPaintServer delegate flag +0xe0 and fallback traits.
    const auto del = ConstantPaintServerTraits(0x4);
    n.paint = EpsPaintServerTraits(1, del);
    Check(!ShapeHasAlpha(n) && !ShapeIsBinaryOpaque(n),
          "server shape: EPS delegates when flag == 1");
    n.paint = EpsPaintServerTraits(0, del);
    Check(ShapeHasAlpha(n) && ShapeHasBinaryAlpha(n) &&
              !ShapeIsBinaryOpaque(n),
          "server shape: EPS fallback emits alpha/non-binary colour");
    // AVPatternShape::isEPS checks PatternPaintServer+0x2c == 0xe.
    ServerShapeInfo p;
    p.non_const = true;
    p.pattern_shape = true;
    p.pattern_type = 0xe;
    Check(ShapeIsEPS(p), "server shape: pattern type 0xe is EPS");
    p.pattern_type = 0xd;
    Check(!ShapeIsEPS(p), "server shape: other pattern types are not EPS");
  }
  {
    // Arc quadrant splitting: a 180-degree cap has two cubics for start angle
    // 0 (quadrant boundaries pi/2), and a full circle has four.
    const SdkPath line = {{SdkSeg{0, Pt{0, 0}}, SdkSeg{1, Pt{10, 0}}}};
    StrokeStyle rd{2.0, 1, -1, 1, 10.0};
    const SdkPath outline = StrokeOutlinePath(line, rd);
    int cubics = 0;
    for (const auto& sp : outline)
      for (const SdkSeg& sg : sp)
        if (sg.kind == 2) ++cubics;
    // Two round caps (2 cubics each) + two round joins? open polyline: caps only
    // -> 4 cubics.
    Check(cubics == 4, "stroke: two 180-degree round caps = 4 cubics");
    const SdkPath dot = {{SdkSeg{0, Pt{5, 5}}, SdkSeg{1, Pt{5, 5}}}};
    const SdkPath dot_out = StrokeOutlinePath(dot, rd);
    int dot_cubics = 0;
    for (const auto& sp : dot_out)
      for (const SdkSeg& sg : sp)
        if (sg.kind == 2) ++dot_cubics;
    // handleNoOffsetContour (0x521240) calls CArcGenerator twice with exact
    // antipodal axis endpoints; each exact 180-degree exact-axis arc takes
    // the 4-cubic cross==0 branch (arc_generator_test), so the circle is 8
    // cubics, not the old ISO 4-quadrant approximation.
    Check(dot_cubics == 8, "stroke: round dot circle = two 4-cubic AGM arcs");
  }

  // ComputeLineIntersection (AGM 0x628570).
  {
    Pt p;
    Check(ComputeLineIntersection(&p, Pt{0, 0}, Pt{10, 0}, Pt{5, -5},
                                  Pt{5, 5}) &&
              std::abs(p.x - 5.0) < 1e-6 && std::abs(p.y) < 1e-6,
          "line intersection: crossing segments");
    Check(!ComputeLineIntersection(&p, Pt{0, 0}, Pt{10, 0}, Pt{0, 0},
                                   Pt{10, 0}),
          "line intersection: identical lines return false");
    Check(!ComputeLineIntersection(&p, Pt{0, 0}, Pt{10, 0}, Pt{0, 1},
                                   Pt{10, 1}),
          "line intersection: parallel lines return false");
    Check(!ComputeLineIntersection(&p, Pt{0, 0}, Pt{10, 0}, Pt{-5, -5},
                                   Pt{-5, 5}),
          "line intersection: behind start point returns false");
  }

  // PathStroker port stage 1: ContourSegment line/Bezier basics (0x51ad70..).
  {
    ContourSegment line;
    line.pts[0] = AimPoint{0.0f, 0.0f};
    line.pts[1] = AimPoint{10.0f, 0.0f};
    line.t_start = 0.0f;
    line.t_end = 1.0f;
    Check(line.LineGetPointAtParam(0.0f).x == 0.0f &&
              line.LineGetPointAtParam(1.0f).x == 10.0f &&
              line.LineGetPointAtParam(0.5f).x == 5.0f,
          "contour segment: LineGetPointAtParam");
    Check(!line.LineIsDegenerate(), "contour segment: line not degenerate");
    line.Reverse();
    Check(line.pts[0].x == 10.0f && line.pts[1].x == 0.0f &&
              line.t_start == 0.0f && line.t_end == 1.0f,
          "contour segment: Reverse swaps line points and t range");
    ContourSegment d;
    d.pts[0] = d.pts[1] = AimPoint{1.5f, 2.5f};
    Check(d.LineIsDegenerate(), "contour segment: degenerate line");
    // Bezier: control points, evaluation at t=0.5 (midpoint of cubic
    // x = 3t^2 ... use pts (0,0),(1,0),(1,0),(2,0): x(0.5)=0.75? Horner:
    // c1=3, c2=3*(1-2+0)= -3? wait p2=1,p1=1,p0=0 → c2=3*(1-2+0)=-3,
    // c3=2-3*(1-1)-0=2 → x=2*.125-3*.25+3*.5=0.25-0.75+1.5=1.0).
    ContourSegment bz;
    bz.pts[0] = AimPoint{0.0f, 0.0f};
    bz.pts[1] = AimPoint{1.0f, 0.0f};
    bz.pts[2] = AimPoint{1.0f, 0.0f};
    bz.pts[3] = AimPoint{2.0f, 0.0f};
    bz.t_start = 0.0f;
    bz.t_end = 1.0f;
    bz.flags = 1;  // Bezier
    Check(std::abs(bz.BezGetPointAtParam(0.5f).x - 1.0f) < 1e-6 &&
              bz.BezGetPointAtParam(0.0f).x == 0.0f &&
              bz.BezGetPointAtParam(1.0f).x == 2.0f,
          "contour segment: BezEvaluate Horner cubic");
    Check(!bz.BezIsDegenerate(), "contour segment: bezier not degenerate");
    ContourSegment bzr = bz;
    bzr.Reverse();
    Check(bzr.pts[0].x == 2.0f && bzr.pts[3].x == 0.0f &&
              bzr.flags == ((1u & ~6u) | ((1u & 2u) << 1) | ((1u >> 1) & 2u)),
          "contour segment: Reverse bezier points/flags");
    SdkPath path;
    line.LinePlayIntoPath(&path, /*reversed=*/true);
    Check(path.size() == 1 && path[0].size() == 2 &&
              path[0][0].kind == 0 && path[0][0].p0.x == 10.0f &&
              path[0][1].kind == 1 && path[0][1].p0.x == 0.0f,
          "contour segment: LinePlayIntoPath reversed move + line");
    SdkPath bpath;
    bz.BezPlayIntoPath(&bpath, false);
    Check(bpath.size() == 1 && bpath[0].size() == 1 &&
              bpath[0][0].kind == 2 && bpath[0][0].p0.x == 1.0f &&
              bpath[0][0].p2.x == 2.0f,
          "contour segment: BezPlayIntoPath full range cubic");
    Contour c;
    c.segments.push_back(line);
    c.segments.push_back(d);
    c.closed = true;
    SdkPath cpath;
    c.PlayIntoPath(&cpath, false);
    Check(cpath.size() == 2 && cpath[1].back().kind == 3,
          "contour: PlayIntoPath closed appends close op");
    c.Reverse();
    Check(c.segments[0].pts[0].x == 1.5f &&
              c.segments[1].pts[0].x == 0.0f,
          "contour: Reverse reverses segment order and each segment");
    c.AppendSubsection(bz, 0.25f, 0.75f);
    Check(c.segments.back().t_start == 0.25f &&
              c.segments.back().t_end == 0.75f &&
              c.segments.back().flags == 1u &&
              c.segments.back().pts[3].x == 2.0f,
          "contour: AppendSubsection sets parameters and copies segment");
    c.Reset();
    Check(c.segments.empty() && !c.closed, "contour: Reset clears state");
  }

  // ComputeBezSection (0x519790) partial-range cubic playback.
  {
    ContourSegment bz;
    bz.pts[0] = AimPoint{0.0f, 0.0f};
    bz.pts[1] = AimPoint{1.0f, 0.0f};
    bz.pts[2] = AimPoint{1.0f, 0.0f};
    bz.pts[3] = AimPoint{2.0f, 0.0f};
    bz.flags = 1;
    // x(t) = 3t - 3t^2 + 2t^3 -> x(0.25)=0.59375, x(0.75)=1.40625.
    AimPoint q[4];
    ContourSegment::ComputeBezSection(bz.pts, 0.25f, 0.75f, q);
    Check(std::abs(q[0].x - 0.59375f) < 1e-5f &&
              std::abs(q[3].x - 1.40625f) < 1e-5f,
          "bez section: endpoints match original cubic");
    const float mid = ContourSegment::BezEvaluate(q, 0.5f).x;
    Check(std::abs(mid - 1.0f) < 1e-5f,
          "bez section: reparameterized midpoint matches");
    SdkPath p;
    bz.t_start = 0.25f;
    bz.t_end = 0.75f;
    bz.BezPlayIntoPath(&p, true);
    Check(p.size() == 1 && p[0].size() == 2 && p[0][0].kind == 0 &&
              std::abs(p[0][0].p0.x - 0.59375f) < 1e-5f &&
              std::abs(p[0][1].p2.x - 1.40625f) < 1e-5f,
          "bez section: partial-range BezPlayIntoPath reversed");
  }

  // Contour::Close (0x51d150) without clip.
  {
    Contour c;
    ContourSegment s;
    s.pts[0] = AimPoint{0.0f, 0.0f};
    s.pts[1] = AimPoint{5.0f, 0.0f};
    c.segments.push_back(s);
    c.Close(AimPoint{5.0f, 0.0f}, AimPoint{8.0f, 0.0f});
    Check(c.closed && c.segments.size() == 2 &&
              c.segments[1].pts[0].x == 5.0f &&
              c.segments[1].pts[1].x == 8.0f &&
              c.segments[1].flags == 6 &&
              c.segments[1].t_start == 0.0f &&
              c.segments[1].t_end == 1.0f,
          "contour: Close appends line segment flags=6");
    c.Close(AimPoint{8.0f, 0.0f}, AimPoint{8.0f, 0.0f});
    Check(c.segments.size() == 2, "contour: Close same point no new segment");
  }

  // HandleSegmentClipping (0x51b700) region codes and Close clip path.
  {
    const Rect r{0, 0, 10, 10};
    Check(Contour::ClipRegionCode(AimPoint{-1, -1}, r) == 1 &&
              Contour::ClipRegionCode(AimPoint{-1, 5}, r) == 8,
          "clip region: left below code 1, left in band code 8");
    Check(Contour::ClipRegionCode(AimPoint{-1, 12}, r) == 7,
          "clip region: left above code 7");
    Check(Contour::ClipRegionCode(AimPoint{-1, 5}, Rect{0, 0, 10, 4}) == 7 ||
              Contour::ClipRegionCode(AimPoint{-1, 2}, Rect{0, 0, 10, 4}) == 8,
          "clip region: left in band code 8");
    Check(Contour::ClipRegionCode(AimPoint{5, 5}, r) == 0 &&
              Contour::ClipRegionCode(AimPoint{5, 12}, r) == 6 &&
              Contour::ClipRegionCode(AimPoint{12, 5}, r) == 4 &&
              Contour::ClipRegionCode(AimPoint{12, 12}, r) == 5 &&
              Contour::ClipRegionCode(AimPoint{5, -1}, r) == 2 &&
              Contour::ClipRegionCode(AimPoint{12, -1}, r) == 3,
          "clip region: all nine region codes");
    Contour c;
    ContourSegment s;
    s.pts[0] = AimPoint{0.0f, 0.0f};
    s.pts[1] = AimPoint{5.0f, 5.0f};
    c.segments.push_back(s);
    // End outside (12,5) = code 4; start (5,5) = code 0 → different regions:
    // HandleSegmentClipping first connects last point (5,5) to start (same
    // point → no connect) and Close then appends the line start->end.
    c.Close(AimPoint{5.0f, 5.0f}, AimPoint{12.0f, 5.0f}, &r);
    Check(!c.closed && c.segments.size() == 2 &&
              c.segments.back().pts[1].x == 12.0f,
          "contour: Close clipped different region appends line, closed=false");
    // Both outside in same region → HandleSegmentClipping returns true; no
    // segment appended.
    Contour c2;
    ContourSegment s2;
    s2.pts[0] = AimPoint{0.0f, 0.0f};
    s2.pts[1] = AimPoint{15.0f, 5.0f};
    c2.segments.push_back(s2);
    c2.Close(AimPoint{15.0f, 5.0f}, AimPoint{15.0f, 6.0f}, &r);
    Check(!c2.closed && c2.segments.size() == 1,
          "contour: Close clipped same region skips append");
  }

  // LineComputeEndForArclen (0x51af60) and Contour::ComputeEndForArclen.
  {
    ContourSegment line;
    line.pts[0] = AimPoint{0.0f, 0.0f};
    line.pts[1] = AimPoint{10.0f, 0.0f};
    line.t_start = 0.0f;
    line.t_end = 1.0f;
    float param = 0.0f;
    float rem = line.LineComputeEndForArclen(4.0f, 0.0f, 0.0f, &param, nullptr);
    Check(rem == 0.0f && std::abs(param - 0.4f) < 1e-5f,
          "line arclen: consumes 4 of 10 -> param 0.4, no leftover");
    rem = line.LineComputeEndForArclen(15.0f, 0.0f, 0.0f, &param, nullptr);
    Check(std::abs(rem - 5.0f) < 1e-5f && param == 1.0f,
          "line arclen: 15 exceeds length -> param t_end, leftover 5");
    rem = line.LineComputeEndForArclen(0.0f, 0.0f, 0.3f, &param, nullptr);
    Check(rem == 0.0f && param == 0.3f, "line arclen: zero arclen no-op");
    Contour c;
    c.segments.push_back(line);
    ContourSegment second;
    second.pts[0] = AimPoint{10.0f, 0.0f};
    second.pts[1] = AimPoint{10.0f, 10.0f};
    second.t_start = 0.0f;
    second.t_end = 1.0f;
    c.segments.push_back(second);
    Contour::Position start{0, 0.0f};
    Contour::Position end;
    bool ended = false;
    float out_rem = 0.0f;
    c.ComputeEndForArclen(4.0f, 0.0f, start, &end, &ended, &out_rem);
    Check(end.segment == 0 && std::abs(end.param - 0.4f) < 1e-5f &&
              out_rem == 0.0f && !ended,
          "contour arclen: ends within first segment");
    c.ComputeEndForArclen(15.0f, 0.0f, start, &end, &ended, &out_rem);
    Check(end.segment == 1 && std::abs(end.param - 0.5f) < 1e-5f &&
              out_rem == 0.0f && !ended,
          "contour arclen: crosses into second segment");
    c.ComputeEndForArclen(50.0f, 0.0f, start, &end, &ended, &out_rem);
    Check(end.segment == 1 && end.param == 1.0f &&
              std::abs(out_rem - 30.0f) < 1e-5f && ended,
          "contour arclen: exhausts contour -> ended, leftover 30");
  }

  // AppendLineSegment (0x51b990) and AppendUserLineSegment (0x51ba30).
  {
    Contour c;
    c.AppendLineSegment(AimPoint{1, 2}, AimPoint{3, 4}, 7u);
    Check(c.segments.size() == 1 && c.segments[0].flags == 6u &&
              c.segments[0].t_start == 0.0f && c.segments[0].t_end == 1.0f &&
              c.segments[0].pts[0].x == 1.0f &&
              c.segments[0].pts[1].x == 3.0f,
          "contour: AppendLineSegment clears flag bit 0 and sets t 0..1");
    const Rect clip{0, 0, 10, 10};
    c.AppendUserLineSegment(AimPoint{12, 5}, AimPoint{13, 5}, &clip);
    Check(c.segments.size() == 1,
          "contour: AppendUserLineSegment same outside region skipped");
    c.AppendUserLineSegment(AimPoint{5, 5}, AimPoint{12, 5}, &clip);
    // Different regions: HandleSegmentClipping appends the connect line
    // (3,4)->(5,5) (flags 0) then AppendUserLineSegment appends (5,5)->(12,5).
    Check(c.segments.size() == 3 && c.segments[1].flags == 0u &&
              c.segments[1].pts[0].x == 3.0f &&
              c.segments[2].flags == 6u &&
              c.segments[2].pts[1].x == 12.0f,
          "contour: AppendUserLineSegment connects last->a then appends");
  }

  // BezComputeEndForArclen (0x51b220): straight-line cubic (control points
  // collinear on x, all at y=0) x(t)=2t? Use p0=(0,0), p1=(0,0), p2=(0,0),
  // p3=(10,0): x(t)=10t^3, speed=30t^2. Small arclen from t=0.5.
  {
    ContourSegment bz;
    bz.pts[0] = AimPoint{0.0f, 0.0f};
    bz.pts[1] = AimPoint{0.0f, 0.0f};
    bz.pts[2] = AimPoint{0.0f, 0.0f};
    bz.pts[3] = AimPoint{10.0f, 0.0f};
    bz.flags = 1;
    bz.t_start = 0.0f;
    bz.t_end = 1.0f;
    AimPoint coeffs[4];
    ContourSegment::BezComputeCubicPolyCoeffs(coeffs, bz.pts);
    Check(coeffs[0].x == 0.0f && coeffs[1].x == 0.0f &&
              coeffs[2].x == 0.0f && coeffs[3].x == 10.0f,
          "bez poly coeffs: x(t)=10t^3");
    float param = 0.5f;
    // At t=0.5 speed=30*0.25=7.5. Step 0.01 → est ~0.075.
    const float rem =
        bz.BezComputeEndForArclen(0.05f, 0.01f, 0.5f, &param, nullptr);
    Check(rem == 0.0f && param > 0.5f && param < 0.52f,
          "bez arclen: small arclen advances parameter within segment");
    float p2 = 0.0f;
    const float rem2 = bz.BezComputeEndForArclen(100.0f, 0.1f, 0.0f, &p2,
                                                 nullptr);
    Check(p2 == 1.0f && rem2 > 0.0f,
          "bez arclen: huge arclen reaches t=1 and returns leftover");
  }

  // AppendBezierSegment (0x51c3f0) and AppendContourSegment (0x51c8f0).
  {
    Contour c;
    const AimPoint bp[4] = {AimPoint{0, 0}, AimPoint{1, 0}, AimPoint{2, 0},
                            AimPoint{3, 0}};
    c.AppendBezierSegment(bp, 2u);
    Check(c.segments.size() == 1 && c.segments[0].IsBezier() &&
              c.segments[0].flags == 3u && c.segments[0].t_start == 0.0f &&
              c.segments[0].t_end == 1.0f &&
              c.segments[0].pts[3].x == 3.0f,
          "contour: AppendBezierSegment forces bit0, copies 4 points, t 0..1");
    ContourSegment copy = c.segments[0];
    copy.t_start = 0.25f;
    copy.t_end = 0.5f;
    c.AppendContourSegment(copy);
    Check(c.segments.size() == 2 && c.segments[1].t_start == 0.25f &&
              c.segments[1].t_end == 0.5f &&
              c.segments[1].pts[2].x == 2.0f &&
              c.segments[1].flags == 3u,
          "contour: AppendContourSegment copies segment exactly");
  }

  // AppendContourSubsection (0x51c9f0).
  {
    Contour src;
    for (int i = 0; i < 3; ++i) {
      ContourSegment s;
      s.pts[0] = AimPoint{static_cast<float>(i), 0};
      s.pts[1] = AimPoint{static_cast<float>(i + 1), 0};
      s.t_start = 0.0f;
      s.t_end = 1.0f;
      if (i == 1) {
        s.flags = 1;
        s.pts[2] = AimPoint{static_cast<float>(i) + 0.5f, 1.0f};
        s.pts[3] = AimPoint{static_cast<float>(i + 1), 2.0f};
      }
      src.segments.push_back(s);
    }
    Contour same;
    same.AppendContourSubsection(src, Contour::Position{1, 0.25f},
                                 Contour::Position{1, 0.75f});
    Check(same.segments.size() == 1 && same.segments[0].t_start == 0.25f &&
              same.segments[0].t_end == 0.75f &&
              same.segments[0].IsBezier(),
          "contour subsection: same segment slice");
    Contour span;
    span.AppendContourSubsection(src, Contour::Position{0, 0.5f},
                                 Contour::Position{2, 0.25f});
    Check(span.segments.size() == 3 &&
              span.segments[0].t_start == 0.5f &&
              span.segments[0].t_end == 1.0f &&
              span.segments[1].t_start == 0.0f &&
              span.segments[1].t_end == 1.0f && span.segments[1].IsBezier() &&
              span.segments[2].t_start == 0.0f &&
              span.segments[2].t_end == 0.25f,
          "contour subsection: multi-segment slice with whole middle segments");
  }

  return g_failures == 0;
}

}  // namespace

/// Entry point for the GridHash2D unit test.
///
/// @returns 0 when all checks pass, 1 otherwise.
int main() {
  if (RunTests()) {
    std::printf("grid_heuristic_test: OK\n");
    return 0;
  }
  std::printf("grid_heuristic_test: %d failure(s)\n", g_failures);
  return 1;
}
