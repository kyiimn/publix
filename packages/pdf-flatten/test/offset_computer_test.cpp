// Numeric checks for the AGM OffsetComputerLoop port
// (OffsetComputerParams 0x522820, OffsetComputerLoop 0x522880 / 0x5229f0 /
//  0x522a90 / 0x522ae0 / 0x522c20 / 0x522f10 / 0x5231b0 / 0x5232a0 /
//  0x523390 / 0x523d80 / 0x524000 / 0x5242a0 / 0x524370).
//
// Every expectation is derived from the disassembly and from the perpendicular
// convention `(-tangent.y, tangent.x) * halfwidth / |tangent|` (getOffsetVector
// 0x523110): a straight line's offset endpoints are exactly halfwidth away on
// that perpendicular, a cubic's piece endpoints are exactly halfwidth from the
// on-curve endpoints, `between` is inclusive, and `computeOffsetVector` at a
// known tangent yields the expected scaled perpendicular.

#include "offset_computer.hpp"

#include <cmath>
#include <cstdio>

namespace {

int g_failures = 0;

/// Records one assertion result.
///
/// @param name Description of the check.
/// @param ok   Whether the check passed.
void Check(const char* name, bool ok) {
  if (!ok) {
    std::printf("FAIL: %s\n", name);
    ++g_failures;
  }
}

/// @param a Point.
/// @param b Point.
/// @param eps Coordinate tolerance.
/// @returns true when both coordinates agree within @p eps.
bool Close(const pdf_flatten::AimPoint& a, const pdf_flatten::AimPoint& b,
           float eps) {
  return std::fabs(a.x - b.x) <= eps && std::fabs(a.y - b.y) <= eps;
}

/// @param dx,dy Difference vector.
/// @returns Its length.
float Length(float dx, float dy) { return std::sqrt(dx * dx + dy * dy); }

/// @param loop Loop whose `off`/`piece` fields to inspect.
/// @param idx  Offset control point index.
/// @param x,y  Expected coordinates.
/// @param eps  Tolerance.
void CheckOff(const pdf_flatten::OffsetComputerLoop& loop, int idx, float x,
              float y, float eps, const char* name) {
  Check(name, Close(loop.off[idx], pdf_flatten::AimPoint{x, y}, eps));
}

pdf_flatten::OffsetComputerParams MakeParams(float halfwidth, uint64_t samples) {
  pdf_flatten::OffsetComputerParams p;
  p.halfwidth = halfwidth;
  p.halfwidth_sq = halfwidth * halfwidth;
  p.precision = 0.25f;
  p.interp_samples = samples;
  p.threshold = 0.0f;
  p.flag = true;
  return p;
}

pdf_flatten::ContourSegment MakeLine(float x0, float y0, float x1, float y1) {
  pdf_flatten::ContourSegment s;
  s.pts[0] = {x0, y0};
  s.pts[1] = {x1, y1};
  s.t_start = 0.0f;
  s.t_end = 1.0f;
  s.flags = 0u;
  return s;
}

pdf_flatten::ContourSegment MakeCubic(const pdf_flatten::AimPoint& p0,
                                      const pdf_flatten::AimPoint& p1,
                                      const pdf_flatten::AimPoint& p2,
                                      const pdf_flatten::AimPoint& p3) {
  pdf_flatten::ContourSegment s;
  s.pts[0] = p0;
  s.pts[1] = p1;
  s.pts[2] = p2;
  s.pts[3] = p3;
  s.t_start = 0.0f;
  s.t_end = 1.0f;
  s.flags = 1u;
  return s;
}

// gInterpConst @ 0x66f740 (row n base = n*24 bytes; n coefficients per row)
constexpr float kInterpConst[7][6] = {
    {},  // row0 @0x66f740
    {0x0.0p+0f},  // row1 @0x66f758
    {0x1.8000000000000p+1f, -0x1.8000000000000p+0f},  // row2 @0x66f770
    {0x1.1fca760000000p+1f, 0x1.4141420000000p-1f, -0x1.4ea3fa0000000p+0f},  // row3 @0x66f788
    {0x1.b59b5a0000000p+0f, 0x1.2cdace0000000p+0f, -0x1.b59b5a0000000p-3f, -0x1.1181180000000p+0f},  // row4 @0x66f7a0
    {0x1.5447d80000000p+0f, 0x1.3fab240000000p+0f, 0x1.aaff020000000p-2f, -0x1.03c8f00000000p-1f, -0x1.bb57580000000p-1f},  // row5 @0x66f7b8
    {0x1.0ea4c40000000p+0f, 0x1.2c82a20000000p+0f, 0x1.67dffa0000000p-1f, -0x1.7992dc0000000p-9f, -0x1.2e5a9a0000000p-1f, -0x1.6a16560000000p-1f},  // row6 @0x66f7d0
};

// gInterpTCubed @ 0x66f7f0 (row n base = n*24 bytes; n coefficients per row)
constexpr float kInterpTCubed[7][6] = {
    {},  // row0 @0x66f7f0
    {0x0.0p+0f},  // row1 @0x66f808
    {0x1.2f684c0000000p-5f, 0x1.2f684c0000000p-2f},  // row2 @0x66f820
    {0x1.0000000000000p-6f, 0x1.0000000000000p-3f, 0x1.b000000000000p-2f},  // row3 @0x66f838
    {0x1.0624de0000000p-7f, 0x1.0624de0000000p-4f, 0x1.ba5e360000000p-3f, 0x1.0624de0000000p-1f},  // row4 @0x66f850
    {0x1.2f684c0000000p-8f, 0x1.2f684c0000000p-5f, 0x1.0000000000000p-3f, 0x1.2f684c0000000p-2f, 0x1.284bda0000000p-1f},  // row5 @0x66f868
    {0x1.7e22560000000p-9f, 0x1.7e22560000000p-6f, 0x1.426cf80000000p-4f, 0x1.7e22560000000p-3f, 0x1.752d880000000p-2f, 0x1.426cf80000000p-1f},  // row6 @0x66f880
};

// gInterpOneMinusTCubed @ 0x66f8a0 (row n base = n*24 bytes; n coefficients per row)
constexpr float kInterpOneMinusTCubed[7][6] = {
    {},  // row0 @0x66f8a0
    {0x0.0p+0f},  // row1 @0x66f8b8
    {0x1.2f684c0000000p-2f, 0x1.2f684c0000000p-5f},  // row2 @0x66f8d0
    {0x1.b000000000000p-2f, 0x1.0000000000000p-3f, 0x1.0000000000000p-6f},  // row3 @0x66f8e8
    {0x1.0624de0000000p-1f, 0x1.ba5e360000000p-3f, 0x1.0624de0000000p-4f, 0x1.0624de0000000p-7f},  // row4 @0x66f900
    {0x1.284bda0000000p-1f, 0x1.2f684c0000000p-2f, 0x1.0000000000000p-3f, 0x1.2f684c0000000p-5f, 0x1.2f684c0000000p-8f},  // row5 @0x66f918
    {0x1.426cf80000000p-1f, 0x1.752d880000000p-2f, 0x1.7e22560000000p-3f, 0x1.426cf80000000p-4f, 0x1.7e22560000000p-6f, 0x1.7e22560000000p-9f},  // row6 @0x66f930
};

// Double-precision point used only to re-derive expected values.
struct FitPoint {
  double x = 0.0;
  double y = 0.0;
};

/// Cubic Bezier evaluation on the four segment control points (no recentring).
FitPoint FitBez(const FitPoint* p, double t) {
  const double mt = 1.0 - t;
  const double a = mt * mt * mt, b = 3.0 * mt * mt * t;
  const double c = 3.0 * mt * t * t, d = t * t * t;
  return {a * p[0].x + b * p[1].x + c * p[2].x + d * p[3].x,
          a * p[0].y + b * p[1].y + c * p[2].y + d * p[3].y};
}

/// First derivative of the cubic Bezier (translation-invariant).
FitPoint FitDeriv(const FitPoint* p, double t) {
  const double mt = 1.0 - t;
  return {3.0 * mt * mt * (p[1].x - p[0].x) + 6.0 * mt * t * (p[2].x - p[1].x) +
              3.0 * t * t * (p[3].x - p[2].x),
          3.0 * mt * mt * (p[1].y - p[0].y) + 6.0 * mt * t * (p[2].y - p[1].y) +
              3.0 * t * t * (p[3].y - p[2].y)};
}

/// The binary's axis-aligned hypot (Len2): y short-circuit, then x.
double FitLen2(double x, double y) {
  if (y == 0.0) return std::fabs(x);
  if (x == 0.0) return std::fabs(y);
  return std::sqrt(x * x + y * y);
}

/// Independent re-derivation of the interior-control-point least-squares fit
/// (0x5238a9..0x523939) in double, using the decoded tables above.  `divisor`
/// is the step divisor (the binary uses `n + 1`).
void ExpectedInterior(const FitPoint* seg, double hw, int n, double t0,
                      double t1, double divisor, FitPoint* off0, FitPoint* off3,
                      FitPoint* off1, FitPoint* off2) {
  const FitPoint center{(seg[0].x + seg[3].x) * 0.5, (seg[0].y + seg[3].y) * 0.5};
  auto recentered = [&](double t) {
    const FitPoint q = FitBez(seg, t);
    return FitPoint{q.x - center.x, q.y - center.y};
  };
  auto offvec = [&](double t) {
    const FitPoint d = FitDeriv(seg, t);
    const double len = FitLen2(d.x, d.y);
    const double k = hw / len;
    return FitPoint{-d.y * k, d.x * k};
  };
  const FitPoint pa = recentered(t0), va = offvec(t0);
  *off0 = FitPoint{pa.x + va.x, pa.y + va.y};
  const FitPoint pb = recentered(t1), vb = offvec(t1);
  *off3 = FitPoint{pb.x + vb.x, pb.y + vb.y};
  off1->x = off1->y = off2->x = off2->y = 0.0;
  const double step = (t1 - t0) / divisor;
  for (int i = 0; i < n; ++i) {
    const double ti = t0 + static_cast<double>(i + 1) * step;
    const FitPoint q = recentered(ti), v = offvec(ti);
    const FitPoint s{q.x + v.x, q.y + v.y};
    const double o = kInterpOneMinusTCubed[n][i];
    const double tc = kInterpTCubed[n][i];
    const double rx = s.x - o * off0->x - tc * off3->x;
    const double ry = s.y - o * off0->y - tc * off3->y;
    off1->x += kInterpConst[n][i] * rx;
    off1->y += kInterpConst[n][i] * ry;
    off2->x += kInterpConst[n][n - 1 - i] * rx;
    off2->y += kInterpConst[n][n - 1 - i] * ry;
  }
}

// Fit tolerance: the float32 port and the double re-derivation agree to about
// 2e-5 for these magnitudes; 1e-3 leaves margin while a wrong table row,
// wrong reverse index, or wrong step divisor all differ by >1.
constexpr double kFitTol = 1.0e-3;
/// Minimum separation from a wrongly-indexed / wrongly-divided result.
constexpr double kFitSep = 1.0;

// Curved asymmetric cubic: a straight line is reproduced exactly by any
// correct least-squares row, so it would not expose a wrong-row bug.
const pdf_flatten::AimPoint kFitCubic[4] = {
    {0.0f, 0.0f}, {20.0f, 80.0f}, {90.0f, 40.0f}, {100.0f, 0.0f}};

void FillFitSeg(FitPoint* out) {
  for (int i = 0; i < 4; ++i) {
    out[i] = FitPoint{kFitCubic[i].x, kFitCubic[i].y};
  }
}

bool FitClose(float ax, float ay, const FitPoint& e) {
  return std::fabs(static_cast<double>(ax) - e.x) <= kFitTol &&
         std::fabs(static_cast<double>(ay) - e.y) <= kFitTol;
}

/// For n = 1..6, the forced fit must reproduce the hand-computed interior
/// control points for the decoded gInterpConst/gInterpTCubed/
/// gInterpOneMinusTCubed rows (forward coefficient ci[i], reverse ci[n-1-i]).
void TestInteriorFitExact() {
  const auto seg = MakeCubic(kFitCubic[0], kFitCubic[1], kFitCubic[2],
                             kFitCubic[3]);
  const float hw = 4.0f;
  FitPoint p4[4];
  FillFitSeg(p4);
  for (uint64_t n = 1; n <= 6; ++n) {
    const auto params = MakeParams(hw, n);
    pdf_flatten::OffsetComputerLoop loop(params, seg, false);
    loop.piece_t0 = 0.0f;
    loop.piece_t1 = 1.0f;
    char tag[80];
    std::snprintf(tag, sizeof tag, "fit n=%llu: force returns true",
                  static_cast<unsigned long long>(n));
    Check(tag, loop.tryToComputeSingleOffsetBez(true));

    FitPoint e0, e3, e1, e2;
    ExpectedInterior(p4, hw, static_cast<int>(n), 0.0, 1.0,
                     static_cast<double>(n + 1), &e0, &e3, &e1, &e2);
    std::snprintf(tag, sizeof tag, "fit n=%llu: off0 = P(t0)+perp",
                  static_cast<unsigned long long>(n));
    Check(tag, FitClose(loop.off[0].x, loop.off[0].y, e0));
    std::snprintf(tag, sizeof tag, "fit n=%llu: off3 = P(t1)+perp",
                  static_cast<unsigned long long>(n));
    Check(tag, FitClose(loop.off[3].x, loop.off[3].y, e3));
    std::snprintf(tag, sizeof tag, "fit n=%llu: off1 (ci[i] row)",
                  static_cast<unsigned long long>(n));
    Check(tag, FitClose(loop.off[1].x, loop.off[1].y, e1));
    std::snprintf(tag, sizeof tag, "fit n=%llu: off2 (ci[n-1-i] row)",
                  static_cast<unsigned long long>(n));
    Check(tag, FitClose(loop.off[2].x, loop.off[2].y, e2));
    if (n >= 2) {
      std::snprintf(tag, sizeof tag, "fit n=%llu: off1 differs from off2",
                    static_cast<unsigned long long>(n));
      Check(tag, std::fabs(static_cast<double>(loop.off[1].x) - loop.off[2].x) >
                         kFitSep ||
                     std::fabs(static_cast<double>(loop.off[1].y) -
                               loop.off[2].y) > kFitSep);
    }
  }
}

/// The binary's step divisor is `n + 1` (0x5237e2..0x523810 normal path; the
/// `2*((x&1)|(x>>1))` block is only the n+1 >= 2^63 fallback).  For the max
/// representable n = 6 that is 7, not the misread idiom value 6.
void TestInteriorStepDivisor() {
  const auto seg = MakeCubic(kFitCubic[0], kFitCubic[1], kFitCubic[2],
                             kFitCubic[3]);
  const float hw = 4.0f;
  FitPoint p4[4];
  FillFitSeg(p4);
  const uint64_t n = 6;  // producers write the constant 6 into +0x58
  const auto params = MakeParams(hw, n);
  pdf_flatten::OffsetComputerLoop loop(params, seg, false);
  loop.piece_t0 = 0.0f;
  loop.piece_t1 = 1.0f;
  Check("divisor n=6: force returns true",
        loop.tryToComputeSingleOffsetBez(true));

  FitPoint d0, d3, c1, c2, w1, w2;
  ExpectedInterior(p4, hw, 6, 0.0, 1.0, 7.0, &d0, &d3, &c1, &c2);  // n+1
  ExpectedInterior(p4, hw, 6, 0.0, 1.0, 6.0, &d0, &d3, &w1, &w2);  // misread
  Check("divisor n=6: off1 matches /(n+1)=7",
        FitClose(loop.off[1].x, loop.off[1].y, c1));
  Check("divisor n=6: off2 matches /(n+1)=7",
        FitClose(loop.off[2].x, loop.off[2].y, c2));
  const double wrong1 = std::fmax(std::fabs(static_cast<double>(loop.off[1].x) - w1.x),
                                  std::fabs(static_cast<double>(loop.off[1].y) - w1.y));
  const double wrong2 = std::fmax(std::fabs(static_cast<double>(loop.off[2].x) - w2.x),
                                  std::fabs(static_cast<double>(loop.off[2].y) - w2.y));
  Check("divisor n=6: off1 rejects /6 (2*((n&1)|(n>>1)))", wrong1 > kFitSep);
  Check("divisor n=6: off2 rejects /6 (2*((n&1)|(n>>1)))", wrong2 > kFitSep);
}

/// `between` (0x524370) inclusive-range mask semantics.
void TestBetweenBoundaries() {
  using pdf_flatten::OffsetComputerLoop;
  Check("between middle -> nonzero", OffsetComputerLoop::between(5.0f, 0, 10) != 0u);
  Check("between low boundary -> nonzero", OffsetComputerLoop::between(0.0f, 0, 10) != 0u);
  Check("between high boundary -> nonzero", OffsetComputerLoop::between(10.0f, 0, 10) != 0u);
  Check("between below -> zero", OffsetComputerLoop::between(-1.0f, 0, 10) == 0u);
  Check("between above -> zero", OffsetComputerLoop::between(11.0f, 0, 10) == 0u);
  Check("between reversed middle -> nonzero", OffsetComputerLoop::between(5.0f, 10, 0) != 0u);
  Check("between reversed below -> zero", OffsetComputerLoop::between(-1.0f, 10, 0) == 0u);
  Check("between mask value", OffsetComputerLoop::between(5.0f, 0, 10) == 0xffffff01u);
}

/// Horizontal line (0,0)-(100,0): perpendicular is +y, endpoints exactly at
/// halfwidth.
void TestLineOffsetHorizontal() {
  const auto p = MakeParams(5.0f, 0);
  const auto seg = MakeLine(0.0f, 0.0f, 100.0f, 0.0f);
  pdf_flatten::OffsetComputerLoop loop(p, seg, false);

  Check("line horizontal: first GetNextOffset", loop.GetNextOffset());
  CheckOff(loop, 0, 0.0f, 5.0f, 1e-4f, "line horizontal: off0 = (0,5)");
  CheckOff(loop, 1, 100.0f, 5.0f, 1e-4f, "line horizontal: off1 = (100,5)");
  Check("line horizontal: piece_p0 at start",
        Close(loop.piece_p0, {0.0f, 0.0f}, 1e-4f));
  Check("line horizontal: piece_p1 at end",
        Close(loop.piece_p1, {100.0f, 0.0f}, 1e-4f));
  Check("line horizontal: off0 halfwidth from start",
        std::fabs(Length(loop.off[0].x - loop.piece_p0.x,
                         loop.off[0].y - loop.piece_p0.y) -
                  5.0f) <= 1e-4f);
  Check("line horizontal: second GetNextOffset false", !loop.GetNextOffset());
}

/// Vertical line (0,0)-(0,100): perpendicular is -x (sign check).
void TestLineOffsetVertical() {
  const auto p = MakeParams(5.0f, 0);
  const auto seg = MakeLine(0.0f, 0.0f, 0.0f, 100.0f);
  pdf_flatten::OffsetComputerLoop loop(p, seg, false);

  Check("line vertical: first GetNextOffset", loop.GetNextOffset());
  CheckOff(loop, 0, -5.0f, 0.0f, 1e-4f, "line vertical: off0 = (-5,0)");
  CheckOff(loop, 1, -5.0f, 100.0f, 1e-4f, "line vertical: off1 = (-5,100)");
}

/// Reversed line (0,0)-(100,0): control points and t-range are reversed, so the
/// perpendicular flips to -y and the endpoints swap.
void TestLineReversed() {
  const auto p = MakeParams(5.0f, 0);
  const auto seg = MakeLine(0.0f, 0.0f, 100.0f, 0.0f);
  pdf_flatten::OffsetComputerLoop loop(p, seg, true);

  Check("line reversed: first GetNextOffset", loop.GetNextOffset());
  CheckOff(loop, 0, 100.0f, -5.0f, 1e-4f, "line reversed: off0 = (100,-5)");
  CheckOff(loop, 1, 0.0f, -5.0f, 1e-4f, "line reversed: off1 = (0,-5)");
}

/// `computeOffsetVector` (0x5232a0) scales the perpendicular by halfwidth/|T|.
void TestComputeOffsetVector() {
  const auto p = MakeParams(5.0f, 0);

  {
    const auto seg = MakeLine(0.0f, 0.0f, 100.0f, 0.0f);
    pdf_flatten::OffsetComputerLoop loop(p, seg, false);
    pdf_flatten::AimPoint v;
    Check("computeOffsetVector horizontal returns true",
          loop.computeOffsetVector(&v, 0.5f));
    Check("computeOffsetVector horizontal = (0,5)", Close(v, {0.0f, 5.0f}, 1e-4f));
  }
  {
    // Delta (30,40): |.| = 50, perp = (-40,30)*5/50 = (-4,3).
    const auto seg = MakeLine(0.0f, 0.0f, 30.0f, 40.0f);
    pdf_flatten::OffsetComputerLoop loop(p, seg, false);
    pdf_flatten::AimPoint v;
    Check("computeOffsetVector diagonal returns true",
          loop.computeOffsetVector(&v, 0.5f));
    Check("computeOffsetVector diagonal = (-4,3)", Close(v, {-4.0f, 3.0f}, 1e-4f));
  }
}

/// Cubic arch (0,0)(0,50)(100,50)(100,0), halfwidth 4: every produced piece's
/// endpoint offset points are exactly halfwidth from the on-curve endpoints, and
/// the first piece's start offset is (-4, 0) from the start point.
void TestCubicOffsetHalfwidth() {
  const float hw = 4.0f;
  const auto p = MakeParams(hw, 4);
  const auto seg = MakeCubic({0.0f, 0.0f}, {0.0f, 50.0f}, {100.0f, 50.0f},
                             {100.0f, 0.0f});
  pdf_flatten::OffsetComputerLoop loop(p, seg, false);

  int pieces = 0;
  bool first = true;
  bool first_ok = false;
  bool distances_ok = true;
  bool monotone_t = true;
  float prev_t1 = 0.0f;
  float max_mid_err = 0.0f;
  while (loop.GetNextOffset()) {
    ++pieces;
    if (pieces > 100000) {
      break;
    }
    monotone_t = monotone_t && (loop.piece_t1 > prev_t1);
    prev_t1 = loop.piece_t1;

    const float d0 = Length(loop.off[0].x - loop.piece_p0.x,
                            loop.off[0].y - loop.piece_p0.y);
    const float d3 = Length(loop.off[3].x - loop.piece_p1.x,
                            loop.off[3].y - loop.piece_p1.y);
    if (std::fabs(d0 - hw) > 1e-2f || std::fabs(d3 - hw) > 1e-2f) {
      distances_ok = false;
    }

    // Independent geometric check: the fitted offset Bezier's midpoint must sit
    // near `sourcePoint + hw * (-T.y, T.x)/|T|` (translation back through the
    // recentre).  Catches wrong interior-fit signs/scaling.
    const float tmid = (loop.piece_t0 + loop.piece_t1) * 0.5f;
    const float mt = 1.0f - tmid;
    const pdf_flatten::AimPoint sm =
        pdf_flatten::ContourSegment::BezEvaluate(seg.pts, tmid);
    const float tx = 3.0f * mt * mt * (seg.pts[1].x - seg.pts[0].x) +
                     6.0f * mt * tmid * (seg.pts[2].x - seg.pts[1].x) +
                     3.0f * tmid * tmid * (seg.pts[3].x - seg.pts[2].x);
    const float ty = 3.0f * mt * mt * (seg.pts[1].y - seg.pts[0].y) +
                     6.0f * mt * tmid * (seg.pts[2].y - seg.pts[1].y) +
                     3.0f * tmid * tmid * (seg.pts[3].y - seg.pts[2].y);
    const float tl = Length(tx, ty);
    if (tl > 1e-3f) {
      const pdf_flatten::AimPoint om{
          ((loop.off[1].x + loop.off[2].x) * 3.0f + loop.off[0].x +
           loop.off[3].x) *
                  0.125f +
              loop.center.x,
          ((loop.off[1].y + loop.off[2].y) * 3.0f + loop.off[0].y +
           loop.off[3].y) *
                  0.125f +
              loop.center.y};
      const pdf_flatten::AimPoint expected{sm.x - ty * (hw / tl),
                                           sm.y + tx * (hw / tl)};
      const float err = Length(om.x - expected.x, om.y - expected.y);
      if (err > max_mid_err) {
        max_mid_err = err;
      }
    }

    if (first) {
      first = false;
      // tangent at t=0 is 3*(p1-p0) = (0,150); perpendicular = (-hw, 0).
      first_ok = Close(loop.off[0],
                       {loop.piece_p0.x - hw, loop.piece_p0.y}, 1e-2f);
    }
  }

  Check("cubic: at least one offset piece", pieces >= 1);
  Check("cubic: loop terminates below cap", pieces <= 100000);
  Check("cubic: piece params advance monotonically", monotone_t);
  Check("cubic: final piece reaches t=1", std::fabs(prev_t1 - 1.0f) <= 1e-3f);
  Check("cubic: every piece endpoint offset is halfwidth from the curve",
        distances_ok);
  Check("cubic: first start offset is (-hw,0) from the start point", first_ok);
  std::printf("cubic: max offset-midpoint deviation = %.5f (halfwidth %.1f)\n",
              max_mid_err, hw);
  Check("cubic: offset midpoint near expected halfwidth offset",
        max_mid_err <= 0.5f);
}


/// Interior-fit and step-divisor checks (residuals #2/#3 of the AGM port).
void TestInteriorFitAndDivisor() {
  TestInteriorFitExact();
  TestInteriorStepDivisor();
}

}  // namespace

/// Runs the OffsetComputerLoop numeric checks.
///
/// @returns 0 on success, non-zero when any check failed.
int main() {
  TestBetweenBoundaries();
  TestLineOffsetHorizontal();
  TestLineOffsetVertical();
  TestLineReversed();
  TestComputeOffsetVector();
  TestCubicOffsetHalfwidth();
  TestInteriorFitAndDivisor();
  if (g_failures != 0) {
    std::printf("offset_computer_test: %d failure(s)\n", g_failures);
    return 1;
  }
  std::printf("offset_computer_test: OK\n");
  return 0;
}
