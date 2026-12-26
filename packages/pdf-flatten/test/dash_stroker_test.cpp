// Numeric geometry checks for the AGM DashContourStroker port
// (DashContourStroker 0x51ea40, allInternalGapsAreIgnorable 0x51edb0,
//  calcIgnoreGapThresholdLine 0x51ee10, calcIgnoreGapThresholdBezier 0x51ef50,
//  internalGapIsIgnorable 0x51f070, GenerateStroke 0x51f080).
//
// Every expectation is derived from the disassembly:
//  * a straight line of length 10 dashed with [3 2] (butt caps) yields dash
//    rectangles spanning s ∈ [0,3] and s ∈ [5,8] with the exact corners;
//  * a [0 2] pattern with round caps puts a full-circle dot of radius halfwidth
//    at each phase position s = 0,2,4,6,8,10;
//  * the gap thresholds follow the per-cap formulas decoded from 0x51ee10 /
//    0x51ef50 (including the Bezier square `width·0.207` double comparison);
//  * internalGapIsIgnorable / allInternalGapsAreIgnorable compare against the
//    decoded thresholds with the correct parity selection.

#include "dash_stroker.hpp"
#include "thick_stroker.hpp"

#include <cmath>
#include <cstdio>
#include <vector>

namespace {

using pdf_flatten::AimPoint;
using pdf_flatten::Contour;
using pdf_flatten::ContourSegment;
using pdf_flatten::DashContourStroker;
using pdf_flatten::DashStrokerParams;
using pdf_flatten::StrokePath;
using pdf_flatten::StrokeSeg;
using pdf_flatten::ThickContourStroker;
using pdf_flatten::ThickStrokerParams;

int g_failures = 0;

void Check(const char* name, bool ok) {
  if (!ok) {
    std::printf("FAIL: %s\n", name);
    ++g_failures;
  }
}

void CheckNear(const char* name, float got, float want, float eps) {
  if (!(std::fabs(got - want) <= eps)) {
    std::printf("FAIL: %s (got %.6f want %.6f)\n", name, got, want);
    ++g_failures;
  }
}

bool Close(const AimPoint& a, const AimPoint& b, float eps) {
  return std::fabs(a.x - b.x) <= eps && std::fabs(a.y - b.y) <= eps;
}

Contour MakeLine(const AimPoint& a, const AimPoint& b) {
  Contour c;
  c.closed = false;
  c.AppendLineSegment(a, b, 6);
  return c;
}

ThickStrokerParams MakeThick(int cap, float width) {
  ThickStrokerParams p;
  p.stroke_width_user = width;
  p.user_space_precision = 0.25f;
  p.interp_samples = 4;
  p.offset_flag = true;
  p.flag80 = false;
  p.start_cap = cap;
  p.end_cap = cap;
  p.join_type = 0;
  p.miter_limit = 10.0f;
  return p;
}

std::vector<AimPoint> Vertices(const StrokePath& path) {
  std::vector<AimPoint> v;
  for (const StrokeSeg& s : path.segs) {
    if (s.kind == 0 || s.kind == 1) v.push_back(s.p0);
    else if (s.kind == 2) v.push_back(s.p2);
  }
  return v;
}

bool HasPoint(const std::vector<AimPoint>& v, const AimPoint& p, float eps) {
  for (const AimPoint& q : v)
    if (Close(q, p, eps)) return true;
  return false;
}

std::vector<AimPoint> Moves(const StrokePath& path) {
  std::vector<AimPoint> m;
  for (const StrokeSeg& s : path.segs)
    if (s.kind == 0) m.push_back(s.p0);
  return m;
}

int CountKind(const StrokePath& path, int kind) {
  int n = 0;
  for (const StrokeSeg& s : path.segs)
    if (s.kind == kind) ++n;
  return n;
}

// ---- 1. [3 2] butt dashes on a length-10 line --------------------------
void TestDash32Butt() {
  Contour line = MakeLine({0.0f, 0.0f}, {10.0f, 0.0f});
  ThickContourStroker st(MakeThick(/*cap=*/0, /*width=*/2.0f));

  float dash[2] = {3.0f, 2.0f};
  DashStrokerParams dp;
  dp.line_width = 2.0f;
  dp.start_cap = 0;
  dp.dash_count = 2;
  dp.dash_array = dash;
  dp.dash_phase = 0.0f;
  dp.matrix_semi_major = 4.0f;  // 1/s_max = 0.25 -> butt threshold 0.25 < gap 2
  dp.threshold_mode = false;

  DashContourStroker dashStroker(dp, st);
  StrokePath path;
  dashStroker.GenerateStroke(line, &path);

  const std::vector<AimPoint> v = Vertices(path);
  const std::vector<AimPoint> mv = Moves(path);
  // Two separate dash rectangles.
  Check("dash32: two move-tos", mv.size() == 2);
  // First dash spans [0,3]; exact corners.
  Check("dash32: (0,+1)", HasPoint(v, AimPoint{0.0f, 1.0f}, 1e-4f));
  Check("dash32: (3,+1)", HasPoint(v, AimPoint{3.0f, 1.0f}, 1e-4f));
  Check("dash32: (3,-1)", HasPoint(v, AimPoint{3.0f, -1.0f}, 1e-4f));
  Check("dash32: (0,-1)", HasPoint(v, AimPoint{0.0f, -1.0f}, 1e-4f));
  // Second dash spans [5,8]; exact corners.
  Check("dash32: (5,+1)", HasPoint(v, AimPoint{5.0f, 1.0f}, 1e-4f));
  Check("dash32: (8,+1)", HasPoint(v, AimPoint{8.0f, 1.0f}, 1e-4f));
  Check("dash32: (8,-1)", HasPoint(v, AimPoint{8.0f, -1.0f}, 1e-4f));
  Check("dash32: (5,-1)", HasPoint(v, AimPoint{5.0f, -1.0f}, 1e-4f));
  // The gap [3,5] is not stroked.
  Check("dash32: no corner in gap (4,+1)",
        !HasPoint(v, AimPoint{4.0f, 1.0f}, 1e-4f));
  Check("dash32: no corner in gap (4,-1)",
        !HasPoint(v, AimPoint{4.0f, -1.0f}, 1e-4f));
  // Exact dash start x positions (move-to = ps + perp).
  Check("dash32: first move x=0", mv.size() == 2 && std::fabs(mv[0].x) < 1e-4f);
  Check("dash32: second move x=5", mv.size() == 2 && std::fabs(mv[1].x - 5.0f) < 1e-4f);
}

// ---- 2. [0 2] round-cap dots on a length-10 line -----------------------
void TestDash02Round() {
  Contour line = MakeLine({0.0f, 0.0f}, {10.0f, 0.0f});
  ThickContourStroker st(MakeThick(/*cap=*/1, /*width=*/2.0f));

  float dash[2] = {0.0f, 2.0f};
  DashStrokerParams dp;
  dp.line_width = 2.0f;
  dp.start_cap = 1;
  dp.dash_count = 2;
  dp.dash_array = dash;
  dp.dash_phase = 0.0f;
  dp.matrix_semi_major = 4.0f;  // round threshold ~1.323 < gap 2
  dp.threshold_mode = false;

  DashContourStroker dashStroker(dp, st);
  StrokePath path;
  dashStroker.GenerateStroke(line, &path);

  const std::vector<AimPoint> v = Vertices(path);
  // One full circle per on-dash (zero-length) at s = 0,2,4,6,8,10.
  Check("dash02: six dots", Moves(path).size() == 6);
  Check("dash02: 24 cap cubics", CountKind(path, 2) == 24);
  for (int i = 0; i <= 5; ++i) {
    const float cx = 2.0f * static_cast<float>(i);
    Check("dash02: dot top", HasPoint(v, AimPoint{cx, 1.0f}, 1e-3f));
    Check("dash02: dot bottom", HasPoint(v, AimPoint{cx, -1.0f}, 1e-3f));
  }
}

// ---- 3. calcIgnoreGapThresholdLine / Bezier numeric values -------------
void TestGapThresholds() {
  using pdf_flatten::DashContourStroker;
  const float p = 0.25f;
  const float w = 3.0f;

  // Line thresholds.
  CheckNear("line butt = precision",
            DashContourStroker::calcIgnoreGapThresholdLine(w, 0, p), 0.25f,
            1e-5f);
  CheckNear("line round = 2*sqrt((w-p)*p)",
            DashContourStroker::calcIgnoreGapThresholdLine(w, 1, p), 1.6583124f,
            1e-5f);
  CheckNear("line square = p + w",
            DashContourStroker::calcIgnoreGapThresholdLine(w, 2, p), 3.25f, 1e-5f);
  CheckNear("line 0x100 = precision",
            DashContourStroker::calcIgnoreGapThresholdLine(w, 0x100, p), 0.25f,
            1e-5f);
  // 0.5*w <= p branch returns p + w.
  CheckNear("line round small w = p + w",
            DashContourStroker::calcIgnoreGapThresholdLine(0.4f, 1, p), 0.65f,
            1e-5f);

  // Bezier thresholds.
  CheckNear("bez round = line round",
            DashContourStroker::calcIgnoreGapThresholdBezier(w, 1, p), 1.6583124f,
            1e-5f);
  CheckNear("bez square (w*0.207 > p) = 0",
            DashContourStroker::calcIgnoreGapThresholdBezier(w, 2, p), 0.0f, 1e-5f);
  CheckNear("bez butt (0.5w > p) = 0",
            DashContourStroker::calcIgnoreGapThresholdBezier(w, 0, p), 0.0f, 1e-5f);
  CheckNear("bez 0x100 = precision",
            DashContourStroker::calcIgnoreGapThresholdBezier(w, 0x100, p), 0.25f,
            1e-5f);
  CheckNear("bez butt small w = p - w",
            DashContourStroker::calcIgnoreGapThresholdBezier(0.4f, 0, p), -0.15f,
            1e-5f);
  CheckNear("bez square small w = p + w",
            DashContourStroker::calcIgnoreGapThresholdBezier(0.4f, 2, p), 0.65f,
            1e-5f);
}

// ---- 4. internalGapIsIgnorable / allInternalGapsAreIgnorable -----------
void TestIgnorability() {
  ThickContourStroker dummy(MakeThick(/*cap=*/1, /*width=*/2.0f));

  auto params = [](const std::vector<float>& arr) {
    DashStrokerParams dp;
    dp.line_width = 4.0f;
    dp.start_cap = 1;
    dp.dash_count = arr.size();
    dp.dash_array = arr.data();
    dp.dash_phase = 0.0f;
    dp.matrix_semi_major = 1.0f;  // 1/s_max = 1.0
    dp.threshold_mode = false;
    return dp;
  };

  // threshold = calcLine/Bez(width=4, cap=1, one_over_s=1) = 2*sqrt(3).
  std::vector<float> a12 = {1.0f, 2.0f};
  DashContourStroker d12(params(a12), dummy);
  Check("ignorable: gap 3.0 line true", d12.internalGapIsIgnorable(3.0f, false));
  Check("ignorable: gap 3.5 line false",
        !d12.internalGapIsIgnorable(3.5f, false));
  Check("ignorable: gap 3.0 bez true", d12.internalGapIsIgnorable(3.0f, true));
  Check("ignorable: gap 3.47 bez false",
        !d12.internalGapIsIgnorable(3.47f, true));
  Check("all gaps [1 2]: true", d12.allInternalGapsAreIgnorable(false));

  std::vector<float> a15 = {1.0f, 5.0f};
  DashContourStroker d15(params(a15), dummy);
  Check("all gaps [1 5]: false", !d15.allInternalGapsAreIgnorable(false));

  // Odd-length patterns check every entry.
  std::vector<float> a123 = {1.0f, 2.0f, 3.0f};
  DashContourStroker d123(params(a123), dummy);
  Check("all gaps [1 2 3] odd: true", d123.allInternalGapsAreIgnorable(false));

  std::vector<float> a151 = {1.0f, 5.0f, 1.0f};
  DashContourStroker d151(params(a151), dummy);
  Check("all gaps [1 5 1] odd: false", !d151.allInternalGapsAreIgnorable(false));
}

}  // namespace

int main() {
  TestDash32Butt();
  TestDash02Round();
  TestGapThresholds();
  TestIgnorability();
  if (g_failures != 0) {
    std::printf("%d check(s) FAILED\n", g_failures);
    return 1;
  }
  std::printf("dash_stroker_test: all checks passed\n");
  return 0;
}
