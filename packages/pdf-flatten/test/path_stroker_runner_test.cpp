// Numeric checks for the AGM `PathStroker` entry-point port
// (PathStroker::PathStroker 0x527a70, PathStroker::downsizeAndStroke 0x527e00,
//  ARE_PathStrokerParams 0x527200, ScaledDownStrokerParams 0x527480,
//  CStrokePath::AppendScaledPoints 0x528080).
//
// Expectations are derived from the disassembly:
//  * a straight line of length 10 at width 2 with butt caps is the exact
//    4-corner rectangle (0,±1)..(10,±1) (QuickStrokeLine 0x5209e0);
//  * the same line at width 0.1 with a thin policy that fires produces the
//    1-device-pixel hairline (the binary emits an empty outline and the raster
//    loop paints the zero-width centreline as one pixel);
//  * a length-10 line dashed [3 2] (butt) yields the two dash rectangles
//    [0,3] and [5,8] (DashContourStroker 0x51f080);
//  * a quarter-circle cubic at width 2 yields a band whose polygon area is at
//    least 0.8·width·arclength and whose bounding box is [0,11]².

#include "path_stroker_runner.hpp"

#include <algorithm>
#include <cmath>
#include <cstdio>
#include <vector>

namespace {

using pdf_flatten::AimPoint;
using pdf_flatten::PathStrokerInput;
using pdf_flatten::PathStrokerResult;
using pdf_flatten::Pt;
using pdf_flatten::SdkPath;
using pdf_flatten::StrokePath;
using pdf_flatten::StrokeSeg;
using pdf_flatten::ThinStrokePolicy;

int g_failures = 0;

void Check(const char* name, bool ok) {
  if (!ok) {
    std::printf("FAIL: %s\n", name);
    ++g_failures;
  }
}

void CheckNear(const char* name, double got, double want, double eps) {
  if (!(std::fabs(got - want) <= eps)) {
    std::printf("FAIL: %s (got %.6f want %.6f)\n", name, got, want);
    ++g_failures;
  }
}

bool Close(const Pt& a, const Pt& b, double eps) {
  return std::fabs(a.x - b.x) <= eps && std::fabs(a.y - b.y) <= eps;
}

bool HasPoint(const std::vector<std::vector<Pt>>& loops, double x, double y,
              double eps) {
  const Pt want{x, y};
  for (const std::vector<Pt>& loop : loops) {
    for (const Pt& p : loop) {
      if (Close(p, want, eps)) return true;
    }
  }
  return false;
}

int CountMove(StrokePath path) {
  int n = 0;
  for (const StrokeSeg& s : path.segs) {
    if (s.kind == 0) ++n;
  }
  return n;
}

std::vector<Pt> AllPoints(const std::vector<std::vector<Pt>>& loops) {
  std::vector<Pt> v;
  for (const std::vector<Pt>& loop : loops) {
    v.insert(v.end(), loop.begin(), loop.end());
  }
  return v;
}

double PolygonArea(const std::vector<Pt>& p) {
  if (p.size() < 3) return 0.0;
  double a = 0.0;
  for (size_t i = 0; i < p.size(); ++i) {
    const Pt& u = p[i];
    const Pt& v = p[(i + 1) % p.size()];
    a += u.x * v.y - v.x * u.y;
  }
  return std::fabs(0.5 * a);
}

PathStrokerInput LineInput(float width, float m0 = 1, float m1 = 0,
                           float m2 = 0, float m3 = 1) {
  PathStrokerInput in;
  in.points = {{0.0f, 0.0f}, {10.0f, 0.0f}};
  in.types = {0u, 1u};
  in.line_width = width;
  in.start_cap = 0;  // butt
  in.end_cap = 0;
  in.join = 0;
  in.miter_limit = 10.0f;
  in.interp_samples = 6;
  in.matrix[0] = m0;
  in.matrix[1] = m1;
  in.matrix[2] = m2;
  in.matrix[3] = m3;
  in.compute_width = true;
  in.stroke_adjust = false;  // exact widths (no integer snapping)
  return in;
}

// ---- 1. 10-unit line at width 2, butt caps: exact rectangle --------------
void TestButtRectangle() {
  PathStrokerInput in = LineInput(2.0f);
  PathStrokerResult r = pdf_flatten::RunPathStroker(in);
  Check("butt: not thin", !r.thin);
  CheckNear("butt: width 2", r.width, 2.0, 1e-5);
  Check("butt: one move", CountMove(r.path) == 1);
  // QuickStrokeLine (0x5209e0) emits move + three lines; the fill closes the
  // subpath implicitly (the constructor does not append an explicit close).
  int lines = 0;
  for (const StrokeSeg& s : r.path.segs) {
    if (s.kind == 1) ++lines;
  }
  Check("butt: three lines", lines == 3);

  const std::vector<std::vector<Pt>> loops =
      pdf_flatten::StrokePathToPolygons(r.path);
  Check("butt: one loop", loops.size() == 1);
  Check("butt: (0,+1)", HasPoint(loops, 0.0, 1.0, 1e-3));
  Check("butt: (10,+1)", HasPoint(loops, 10.0, 1.0, 1e-3));
  Check("butt: (10,-1)", HasPoint(loops, 10.0, -1.0, 1e-3));
  Check("butt: (0,-1)", HasPoint(loops, 0.0, -1.0, 1e-3));
  // Exact area: 10 * 2 = 20.
  if (loops.size() == 1) {
    CheckNear("butt: area 20", PolygonArea(loops[0]), 20.0, 1e-2);
  }
}

// ---- 2. Width 0.1 with a thin policy: 1-pixel hairline ------------------
void TestHairline() {
  PathStrokerInput in = LineInput(0.1f);
  in.thin_policy = ThinStrokePolicy::kBelowOne;  // device width 0.1 < 1
  PathStrokerResult r = pdf_flatten::RunPathStroker(in);
  Check("hairline: thin", r.thin);
  // The binary's constructor leaves the outline empty for a plain thin stroke.
  Check("hairline: binary outline empty", r.path.segs.empty());

  const SdkPath outline = pdf_flatten::PathStrokerOutlineSdkPath(in);

  // The materialised hairline is a rectangle; its outline vertices give the
  // device extents directly.
  double miny = 1e9, maxy = -1e9, minx = 1e9, maxx = -1e9;
  for (const auto& sp : outline) {
    for (const pdf_flatten::SdkSeg& s : sp) {
      if (s.kind == 0 || s.kind == 1) {
        minx = std::min(minx, s.p0.x);
        maxx = std::max(maxx, s.p0.x);
        miny = std::min(miny, s.p0.y);
        maxy = std::max(maxy, s.p0.y);
      }
    }
  }
  // One device pixel wide: y in [-0.5, 0.5] (a width-0.1 rectangle would be
  // [-0.05, 0.05]).
  CheckNear("hairline: x span 0..10", minx, 0.0, 1e-3);
  CheckNear("hairline: x end 10", maxx, 10.0, 1e-3);
  CheckNear("hairline: y bottom -0.5", miny, -0.5, 1e-3);
  CheckNear("hairline: y top 0.5", maxy, 0.5, 1e-3);
  CheckNear("hairline: total width 1.0", maxy - miny, 1.0, 1e-3);
}

// ---- 3. Dashed line: two dash rectangles --------------------------------
void TestDashes() {
  PathStrokerInput in = LineInput(2.0f);
  in.dash = {3.0f, 2.0f};
  in.dash_phase = 0.0f;
  PathStrokerResult r = pdf_flatten::RunPathStroker(in);
  Check("dash: not thin", !r.thin);
  Check("dash: two move-tos", CountMove(r.path) == 2);

  const std::vector<std::vector<Pt>> loops =
      pdf_flatten::StrokePathToPolygons(r.path);
  Check("dash: two loops", loops.size() == 2);
  // First dash [0,3].
  Check("dash: (0,+1)", HasPoint(loops, 0.0, 1.0, 1e-3));
  Check("dash: (3,+1)", HasPoint(loops, 3.0, 1.0, 1e-3));
  Check("dash: (3,-1)", HasPoint(loops, 3.0, -1.0, 1e-3));
  Check("dash: (0,-1)", HasPoint(loops, 0.0, -1.0, 1e-3));
  // Second dash [5,8].
  Check("dash: (5,+1)", HasPoint(loops, 5.0, 1.0, 1e-3));
  Check("dash: (8,+1)", HasPoint(loops, 8.0, 1.0, 1e-3));
  Check("dash: (8,-1)", HasPoint(loops, 8.0, -1.0, 1e-3));
  Check("dash: (5,-1)", HasPoint(loops, 5.0, -1.0, 1e-3));
  // The gap [3,5] is unpainted.
  Check("dash: gap empty (4,+1)", !HasPoint(loops, 4.0, 1.0, 1e-3));
  Check("dash: gap empty (4,-1)", !HasPoint(loops, 4.0, -1.0, 1e-3));
}

// ---- 4. Quarter-circle cubic at width 2: band area + bbox ---------------
void TestBezierBand() {
  // Quarter circle of radius 10 about the origin from (10,0) to (0,10),
  // kappa control points (5.522847 = kappa * 10).
  const float k = 5.522847f;
  PathStrokerInput in;
  in.points = {{10.0f, 0.0f}, {10.0f, k}, {k, 10.0f}, {0.0f, 10.0f}};
  in.types = {0u, 2u};
  in.line_width = 2.0f;
  in.start_cap = 0;
  in.end_cap = 0;
  in.join = 0;
  in.miter_limit = 10.0f;
  in.interp_samples = 6;
  in.compute_width = true;
  in.stroke_adjust = false;

  PathStrokerResult r = pdf_flatten::RunPathStroker(in);
  Check("bez: not thin", !r.thin);
  Check("bez: width 2", std::fabs(r.width - 2.0f) < 1e-5f);

  const std::vector<std::vector<Pt>> loops =
      pdf_flatten::StrokePathToPolygons(r.path);
  Check("bez: one loop", loops.size() == 1);
  if (loops.size() != 1) return;

  const std::vector<Pt> all = AllPoints(loops);
  double minx = 1e9, maxx = -1e9, miny = 1e9, maxy = -1e9;
  for (const Pt& p : all) {
    minx = std::min(minx, p.x);
    maxx = std::max(maxx, p.x);
    miny = std::min(miny, p.y);
    maxy = std::max(maxy, p.y);
  }
  // Outer radius 11 and inner radius 9 give a bbox of [0,11]^2.
  CheckNear("bez: minx 0", minx, 0.0, 0.3);
  CheckNear("bez: miny 0", miny, 0.0, 0.3);
  CheckNear("bez: maxx 11", maxx, 11.0, 0.3);
  CheckNear("bez: maxy 11", maxy, 11.0, 0.3);

  // Ribbon area ~= width * arclength. The quarter-circle arclength is
  // pi/2 * 10 ~= 15.708, so width 2 gives ~31.4.
  const double area = PolygonArea(loops[0]);
  const double arclen = 0.5 * 3.14159265358979323846 * 10.0;
  CheckNear("bez: area ~ width*arclen", area, 2.0 * arclen, 0.2 * 2.0 * arclen);
  Check("bez: area >= 0.8*width*arclen", area >= 0.8 * 2.0 * arclen);
}

// ---- 5. downsizeAndStroke (> 64): still a correct rectangle -------------
void TestDownsize() {
  PathStrokerInput in = LineInput(100.0f);
  PathStrokerResult r = pdf_flatten::RunPathStroker(in);
  Check("downsize: flag set", r.downsized);
  CheckNear("downsize: width 100", r.width, 100.0, 1e-3);
  const std::vector<std::vector<Pt>> loops =
      pdf_flatten::StrokePathToPolygons(r.path);
  Check("downsize: one loop", loops.size() == 1);
  Check("downsize: (0,+50)", HasPoint(loops, 0.0, 50.0, 1e-2));
  Check("downsize: (10,+50)", HasPoint(loops, 10.0, 50.0, 1e-2));
  Check("downsize: (10,-50)", HasPoint(loops, 10.0, -50.0, 1e-2));
  Check("downsize: (0,-50)", HasPoint(loops, 0.0, -50.0, 1e-2));
}

}  // namespace

int main() {
  TestButtRectangle();
  TestHairline();
  TestDashes();
  TestBezierBand();
  TestDownsize();
  if (g_failures != 0) {
    std::printf("%d check(s) FAILED\n", g_failures);
    return 1;
  }
  std::printf("path_stroker_runner_test: all checks passed\n");
  return 0;
}
