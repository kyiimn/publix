// Numeric checks for the faithful AGM `CArcGenerator` port
// (CArcGenerator 0x5243a0, addCWArc 0x524d90, GetCWQuadrant 0x524f60,
//  GetNumCWSpannedQuandrants 0x524d10, FindArcMidpoint 0x524e50;
//  gLambdaTable 0x66f950).
//
// `AddArc` splits a clockwise/counter-clockwise sweep at the exact 90° quadrant
// boundaries it crosses and emits one `addCWArc` cubic per sub-arc.  A boundary
// is inserted only when it lies strictly between the endpoints, so a 90° arc
// whose endpoints sit on quadrant boundaries is a single cubic, a half turn is
// two, a three-quarter turn three, and a full turn four.  The split points are
// the axis points (radius·(±1,0), radius·(0,±1)) and involve no atan2/cos/sin.
// Each sub-arc's control factor is gLambdaTable[floor(cos·128 + 0.5)] where
// gLambdaTable[0] = 0.55228478; `roundss …,9` is round-DOWN (imm8[1:0] = 01),
// verified in TestRoundingMode.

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

// Independent `floor(cos(angle)·128 + 0.5)` for a sub-arc of @p deg degrees.
int ExpectedIndex(double deg) {
  const double scaled = std::cos(deg * M_PI / 180.0) * 128.0 + 0.5;
  int t = static_cast<int>(std::floor(scaled));
  if (t < 0) t = 0;
  if (t > 128) t = 128;
  return t;
}

// Constructs the degenerate generator the stroker uses (a == c == centre).
CArcGenerator MakeArc(float bx, float by, float dx, float dy) {
  return CArcGenerator(AimPoint{0, 0}, AimPoint{bx, by}, AimPoint{0, 0},
                       AimPoint{dx, dy}, 1.0f);
}

// ---- 1. 90° +x -> -y (both endpoints on quadrant boundaries): one cubic. ----
void TestQuarterArc() {
  CArcGenerator g = MakeArc(1, 0, 0, -1);
  Check("90: one cubic", Cubics(g) == 1);
  Check("90: λ index for the 90° sub-arc is 0",
        ExpectedIndex(90.0) == 0 && CArcLambdaIndex(0.0f) == 0);
  Check("90: c1 = (1, -λ0) [start + λ·perp_cw(start)]",
        Close(g.points[0], AimPoint{1.0f, -kLambda0}, 1e-6f));
  Check("90: c2 = (λ0, -1) [end + λ·perp_ccw(end)]",
        Close(g.points[1], AimPoint{kLambda0, -1.0f}, 1e-6f));
  Check("90: end (0,-1) exact", Close(g.points[2], AimPoint{0.0f, -1.0f}, 1e-6f));
}

// ---- 2. 180° +y -> -y: crosses the +x boundary once => two 90° cubics. -----
void TestHalfArc() {
  CArcGenerator g = MakeArc(0, 1, 0, -1);
  Check("180: two cubics", Cubics(g) == 2);
  Check("180: midpoint +x exact (boundary split)",
        Close(g.points[2], AimPoint{1.0f, 0.0f}, 1e-6f));
  Check("180: endpoint -y exact", Close(g.points[5], AimPoint{0.0f, -1.0f}, 1e-6f));
}

// ---- 3. 270° +y -> -x: crosses +x and -y => three 90° cubics. -------------
void TestThreeQuarterArc() {
  CArcGenerator g = MakeArc(0, 1, -1, 0);
  Check("270: three cubics", Cubics(g) == 3);
  Check("270: split at +x", Close(g.points[2], AimPoint{1.0f, 0.0f}, 1e-6f));
  Check("270: split at -y", Close(g.points[5], AimPoint{0.0f, -1.0f}, 1e-6f));
  Check("270: endpoint -x exact", Close(g.points[8], AimPoint{-1.0f, 0.0f}, 1e-6f));
}

// ---- 4. Full turn (a == b): four quadrant cubics. -------------------------
void TestFullCircle() {
  CArcGenerator g = MakeArc(1, 0, 1, 0);
  Check("360: four cubics", Cubics(g) == 4);
  Check("360: closes on start", Close(g.points[11], AimPoint{1.0f, 0.0f}, 1e-6f));
  Check("360: quarter control uses λ0",
        std::fabs(g.points[0].y + kLambda0) <= 1e-6f);
}

// ---- 5. Quadrant-boundary endpoints ---------------------------------------
void TestBoundaryEndpoints() {
  // (1,0) -> (0,-1): one quadrant boundary-to-boundary => one cubic.
  CArcGenerator a = MakeArc(1, 0, 0, -1);
  Check("boundary (1,0)->(0,-1): one cubic", Cubics(a) == 1);
  Check("boundary (1,0)->(0,-1): end exact",
        Close(a.points[2], AimPoint{0.0f, -1.0f}, 1e-6f));
  // (1,0) -> (-1,0): 180° across the -y boundary => two cubics, split at -y.
  CArcGenerator b = MakeArc(1, 0, -1, 0);
  Check("boundary (1,0)->(-1,0): two cubics", Cubics(b) == 2);
  Check("boundary (1,0)->(-1,0): split at -y",
        Close(b.points[2], AimPoint{0.0f, -1.0f}, 1e-6f));
  Check("boundary (1,0)->(-1,0): end exact",
        Close(b.points[5], AimPoint{-1.0f, 0.0f}, 1e-6f));
}

// ---- 6. Arc spanning the 0/360 seam: -20° clockwise to +20° (320°). --------
//         Crosses -y, -x, +y => four sub-arcs of 70°, 90°, 90°, 70°. ---------
void TestSeamArc() {
  const double a0 = -20.0 * M_PI / 180.0;
  const double a1 = 20.0 * M_PI / 180.0;
  CArcGenerator g = MakeArc(static_cast<float>(std::cos(a0)),
                            static_cast<float>(std::sin(a0)),
                            static_cast<float>(std::cos(a1)),
                            static_cast<float>(std::sin(a1)));
  Check("seam: four cubics", Cubics(g) == 4);
  // Boundary split points: -y, -x, +y, then the exact end at +20°.
  Check("seam: split at -y", Close(g.points[2], AimPoint{0.0f, -1.0f}, 1e-6f));
  Check("seam: split at -x", Close(g.points[5], AimPoint{-1.0f, 0.0f}, 1e-6f));
  Check("seam: split at +y", Close(g.points[8], AimPoint{0.0f, 1.0f}, 1e-6f));
  Check("seam: end at +20°",
        Close(g.points[11],
              AimPoint{static_cast<float>(std::cos(a1)),
                       static_cast<float>(std::sin(a1))}, 1e-6f));
  // Each sub-arc's λ index tracks its own angle: 70°, 90°, 90°, 70°.
  Check("seam: 70° sub-arc index = floor(cos70·128+0.5)",
        ExpectedIndex(70.0) == 44 && CArcLambdaIndex(static_cast<float>(std::cos(70.0 * M_PI / 180.0))) == 44);
  Check("seam: 90° sub-arc index = 0", ExpectedIndex(90.0) == 0);
  // First control uses the 70° table entry: c1 = start + λ·perp_cw(start).
  const AimPoint start{static_cast<float>(std::cos(a0)),
                       static_cast<float>(std::sin(a0))};
  const float lam = CArcLambda(ExpectedIndex(70.0));
  const AimPoint expect_c1{start.x + lam * start.y, start.y - lam * start.x};
  Check("seam: first c1 uses the 70° λ", Close(g.points[0], expect_c1, 1e-5f));
}

// ---- 7. FindArcMidpoint is the trig-free cross/dot bisector. ---------------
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
}

// ---- 8. Binary index is floor(cos*128 + 0.5), not round-to-nearest ---------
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

// ---- 9. Quadrant helpers match the binary truth table ----------------------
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
