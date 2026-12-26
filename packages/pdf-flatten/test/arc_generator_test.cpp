// Numeric checks for the AGM `CArcGenerator` port
// (CArcGenerator ctor 0x5243a0 with the inlined AddArc, addCWArc 0x524d90,
//  GetCWQuadrant 0x524f60, GetNumCWSpannedQuandrants 0x524d10,
//  FindArcMidpoint 0x524e50; gLambdaTable 0x66f950).
//
// Subdivision rule (verified at runtime against the shipped SDK over a full
// sweep table — see test/sdk_probe_test.cpp): a chunk is bisected while its
// chord spans >= 90° (dot(start,end) <= 0), so the arc is split into 1, 2 or 4
// *equal-angle* sub-arcs chosen from the cross/dot signs of the radius vectors:
//   dot >  0 && cross <  0 -> 1   (sweep in (0, 90°))
//   dot <= 0 && cross <  0 -> 2   (sweep in [90°, 180°))
//   otherwise              -> 4   (major arc, sweep in [180°, 360°))
// Exact 90°/180° endpoints (dot == 0 / cross == 0) land on the 2/4 branches;
// endpoints computed with cos/sin carry a tiny signed component that selects
// the smaller count.  This is NOT a split at 90° quadrant boundaries.
//
// Each sub-arc's control factor is gLambdaTable[floor(cos·128 + 0.5)] where
// gLambdaTable[0] = 0.55228478; `roundss …,9` is round-DOWN (imm8[1:0] = 01),
// verified in TestRoundingMode.
//
// Full turn (start == end): the SDK degenerates to a single zero-sweep cubic
// (and is excluded from the rule above); the port instead emits four quadrant
// arcs so the stroker/LoopBuilder can close a round dot.  That one intentional
// divergence is documented in TestFullCircle.

#include "stroke.hpp"

#include <cmath>
#include <cstdio>

namespace {

using pdf_flatten::AimPoint;
using pdf_flatten::CArcGenerator;
using pdf_flatten::CArcLambda;
using pdf_flatten::CArcLambdaIndex;

int g_failures = 0;

void Check(const char* name, bool ok) {
  if (!ok) {
    std::printf("FAIL: %s\n", name);
    ++g_failures;
  }
}

bool Close(const AimPoint& a, const AimPoint& b, float eps) {
  return std::fabs(a.x - b.x) <= eps && std::fabs(a.y - b.y) <= eps;
}

int Cubics(const CArcGenerator& g) {
  return static_cast<int>(g.points.size() / 3);
}

// gLambdaTable[0] = 0.55228478 (0x3f0d6289), the quarter-circle kappa.
constexpr float kLambda0 = 0.5522847771644592f;

// Constructs the degenerate generator the stroker uses (a == c == centre).
CArcGenerator MakeArc(float bx, float by, float dx, float dy) {
  return CArcGenerator(AimPoint{0, 0}, AimPoint{bx, by}, AimPoint{0, 0},
                       AimPoint{dx, dy}, 1.0f);
}

// A point on the unit circle at @p deg degrees (computed, like real callers).
AimPoint Circle(float deg) {
  const double a = deg * M_PI / 180.0;
  return AimPoint{static_cast<float>(std::cos(a)),
                  static_cast<float>(std::sin(a))};
}

// ---- 1. 90°, exact axis endpoints (+x -> -y): dot == 0 -> two 45° cubics. --
void TestQuarterArc() {
  CArcGenerator g = MakeArc(1, 0, 0, -1);
  Check("90: two cubics", Cubics(g) == 2);
  // Equal-angle split at -45° then the exact -y endpoint.
  Check("90: first split at -45°",
        Close(g.points[2], AimPoint{0.70710678f, -0.70710678f}, 1e-6f));
  Check("90: end (0,-1) exact", Close(g.points[5], AimPoint{0.0f, -1.0f}, 1e-6f));
  // First control point uses the 45° table entry: c1 = start + λ·perp_cw(start).
  const float cos45 = 0.70710678f;
  const float lam = CArcLambda(CArcLambdaIndex(cos45));
  Check("90: c1 = start + λ45·perp_cw(start)",
        Close(g.points[0], AimPoint{1.0f, -lam}, 1e-6f));
}

// ---- 2. 180° exact (+y -> -y): four 45° cubics. ---------------------------
void TestHalfArc() {
  CArcGenerator g = MakeArc(0, 1, 0, -1);
  Check("180: four cubics", Cubics(g) == 4);
  Check("180: split at +45°",
        Close(g.points[2], AimPoint{0.70710678f, 0.70710678f}, 1e-6f));
  Check("180: split at +x", Close(g.points[5], AimPoint{1.0f, 0.0f}, 1e-6f));
  Check("180: split at -45°",
        Close(g.points[8], AimPoint{0.70710678f, -0.70710678f}, 1e-6f));
  Check("180: endpoint -y exact", Close(g.points[11], AimPoint{0.0f, -1.0f}, 1e-6f));
}

// ---- 3. 270° exact (+y -> -x clockwise): four 67.5° cubics. ---------------
void TestThreeQuarterArc() {
  CArcGenerator g = MakeArc(0, 1, -1, 0);
  Check("270: four cubics", Cubics(g) == 4);
  Check("270: split at +22.5°",
        Close(g.points[2], AimPoint{0.92387953f, 0.38268343f}, 1e-6f));
  Check("270: split at -45°",
        Close(g.points[5], AimPoint{0.70710678f, -0.70710678f}, 1e-6f));
  Check("270: split at -112.5°",
        Close(g.points[8], AimPoint{-0.38268343f, -0.92387953f}, 1e-6f));
  Check("270: endpoint -x exact", Close(g.points[11], AimPoint{-1.0f, 0.0f}, 1e-6f));
}

// ---- 4. Full turn (a == b): the port emits four quadrant cubics for the ----
//         stroker's round-dot closure.  (The SDK ctor degenerates a coincident
//         endpoint pair to a single zero-sweep cubic; that case is excluded
//         from the SDK rule and from the runtime gate.)
void TestFullCircle() {
  CArcGenerator g = MakeArc(1, 0, 1, 0);
  Check("360: four cubics", Cubics(g) == 4);
  Check("360: closes on start", Close(g.points[11], AimPoint{1.0f, 0.0f}, 1e-6f));
  Check("360: first quarter control uses λ0",
        std::fabs(g.points[0].y + kLambda0) <= 1e-6f);
}

// ---- 5. Quadrant-boundary endpoints ---------------------------------------
void TestBoundaryEndpoints() {
  // (1,0) -> (0,-1): exact 90° => two 45° cubics.
  CArcGenerator a = MakeArc(1, 0, 0, -1);
  Check("boundary (1,0)->(0,-1): two cubics", Cubics(a) == 2);
  Check("boundary (1,0)->(0,-1): end exact",
        Close(a.points[5], AimPoint{0.0f, -1.0f}, 1e-6f));
  // (1,0) -> (-1,0): exact 180° => four 45° cubics.
  CArcGenerator b = MakeArc(1, 0, -1, 0);
  Check("boundary (1,0)->(-1,0): four cubics", Cubics(b) == 4);
  Check("boundary (1,0)->(-1,0): end exact",
        Close(b.points[11], AimPoint{-1.0f, 0.0f}, 1e-6f));
}

// ---- 6. Count rule across the sweep table (matches the SDK) ---------------
void TestSweepCounts() {
  // Computed endpoints: the tiny signed component picks the smaller count.
  Check("45° computed -> 1 cubic",
        Cubics(MakeArc(1, 0, Circle(-45).x, Circle(-45).y)) == 1);
  Check("90° computed -> 1 cubic",
        Cubics(MakeArc(1, 0, Circle(-90).x, Circle(-90).y)) == 1);
  Check("180° computed -> 2 cubics",
        Cubics(MakeArc(1, 0, Circle(-180).x, Circle(-180).y)) == 2);
  Check("270° computed -> 4 cubics",
        Cubics(MakeArc(1, 0, Circle(-270).x, Circle(-270).y)) == 4);
  Check("280° computed (major) -> 4 cubics",
        Cubics(MakeArc(1, 0, Circle(-280).x, Circle(-280).y)) == 4);
  Check("350° computed -> 4 cubics",
        Cubics(MakeArc(1, 0, Circle(-350).x, Circle(-350).y)) == 4);
  // Exact axis endpoints: dot == 0 / cross == 0 select the 2 / 4 branch.
  Check("90° exact -> 2 cubics", Cubics(MakeArc(1, 0, 0, -1)) == 2);
  Check("180° exact -> 4 cubics", Cubics(MakeArc(1, 0, -1, 0)) == 4);
  Check("270° exact -> 4 cubics", Cubics(MakeArc(0, 1, -1, 0)) == 4);
}

// ---- 7. Arc spanning the 0°/360° seam: -20° clockwise to +20° (320°). ------
//         Equal 80° chunks: split at -100°, -180°, +100°, then the endpoint.
void TestSeamArc() {
  const AimPoint s = Circle(-20.0f);
  const AimPoint e = Circle(20.0f);
  CArcGenerator g = MakeArc(s.x, s.y, e.x, e.y);
  Check("seam: four cubics", Cubics(g) == 4);
  Check("seam: split at -100°", Close(g.points[2], Circle(-100.0f), 1e-5f));
  Check("seam: split at -180°", Close(g.points[5], AimPoint{-1.0f, 0.0f}, 1e-5f));
  Check("seam: split at +100°", Close(g.points[8], Circle(100.0f), 1e-5f));
  Check("seam: end at +20°", Close(g.points[11], e, 1e-5f));
}

// ---- 8. FindArcMidpoint is the trig-free cross/dot bisector (0x524e50). ---
void TestFindArcMidpoint() {
  CArcGenerator g;
  g.radius = 1.0f;
  const float s = 0.70710678f;
  Check("midpoint (+x,-y) = -45°",
        Close(g.FindArcMidpoint(AimPoint{1, 0}, AimPoint{0, -1}),
              AimPoint{s, -s}, 1e-6f));
  // 270° clockwise +x -> +y: the major-arc bisector lies at -135°.
  Check("midpoint (+x,+y) = -135°",
        Close(g.FindArcMidpoint(AimPoint{1, 0}, AimPoint{0, 1}),
              AimPoint{-s, -s}, 1e-6f));
  // Antipodal (+x,-x) bisects at -90°.
  Check("midpoint (+x,-x) = -90°",
        Close(g.FindArcMidpoint(AimPoint{1, 0}, AimPoint{-1, 0}),
              AimPoint{0, -1}, 1e-6f));
}

// ---- 9. Binary index is floor(cos*128 + 0.5), not round-to-nearest ---------
void TestRoundingMode() {
  const float cos_value = 1.0f / 128.0f;
  const int idx = CArcLambdaIndex(cos_value);
  const int nearest = static_cast<int>(std::nearbyint(cos_value * 128.0f + 0.5f));
  Check("round: binary index = 1 (floor of 1.5)", idx == 1);
  Check("round: naive nearest would give 2", nearest == 2);
  Check("round: lambda uses table[1] not table[2]",
        std::fabs(CArcLambda(idx) - 0.5492362380027771f) <= 1e-7f &&
            std::fabs(CArcLambda(2) - 0.5461924076080322f) <= 1e-7f);
  Check("round: 1.51 floors to 1", CArcLambdaIndex(1.01f / 128.0f) == 1);
  CArcGenerator g;
  g.radius = 1.0f;
  g.addCWArc(AimPoint{0, 0}, AimPoint{1, 0}, AimPoint{0, 0},
             AimPoint{cos_value, 0});
  Check("round: addCWArc c1 uses table[1]",
        std::fabs(g.points[0].y + 0.5492362380027771f) <= 1e-7f);
}

// ---- 10. Quadrant helpers match the binary truth table (0x524f60/0x524d10) -
void TestQuadrantHelpers() {
  Check("quadrant +x = 1", CArcGenerator::GetCWQuadrant(1, 0) == 1);
  Check("quadrant -y = 2", CArcGenerator::GetCWQuadrant(0, -1) == 2);
  Check("quadrant -x = 3", CArcGenerator::GetCWQuadrant(-1, 0) == 3);
  Check("quadrant +y = 4", CArcGenerator::GetCWQuadrant(0, 1) == 4);
  Check("spanned +x->+y = 4",
        CArcGenerator::GetNumCWSpannedQuandrants(AimPoint{1, 0},
                                                 AimPoint{0, 1}) == 4);
  Check("spanned +y->+x = 2",
        CArcGenerator::GetNumCWSpannedQuandrants(AimPoint{0, 1},
                                                 AimPoint{1, 0}) == 2);
}

}  // namespace

int main() {
  TestQuarterArc();
  TestHalfArc();
  TestThreeQuarterArc();
  TestFullCircle();
  TestBoundaryEndpoints();
  TestSweepCounts();
  TestSeamArc();
  TestFindArcMidpoint();
  TestRoundingMode();
  TestQuadrantHelpers();
  if (g_failures != 0) {
    std::printf("%d check(s) FAILED\n", g_failures);
    return 1;
  }
  std::printf("arc_generator_test: all checks passed\n");
  return 0;
}
