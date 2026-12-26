// Numeric geometry checks for the AGM ThickContourStroker port
// (ThickContourStroker 0x51fa40, GenerateOffset 0x51fad0, QuickOffsetLine
//  0x51fc00, addOffsetCurve 0x51fdc0, GenerateStroke 0x520670, QuickStrokeLine
//  0x5209e0, handleNoOffsetContour 0x521240, getHalfCircle 0x521490, addJoin
//  0x521630, addCap 0x521960, addInteriorJoin 0x521dc0, addMiterJoin 0x522020,
//  addRoundJoin 0x5223d0, addBevelJoin 0x522730).
//
// Every expectation is derived from the disassembly: a straight segment with
// butt caps is exactly the 4-corner rectangle offset by halfwidth on the
// `(-T.y, T.x)` side; round caps are two `getHalfCircle` kappa Beziers that lie
// on a circle of radius halfwidth about the endpoints; a 90° miter join
// intersects the two offset tangents at the exact tip; a bevel join is the
// straight chord between the two offset endpoints; and `GenerateStroke` on an
// open polyline yields one closed outline whose vertices include the exact
// inner-corner (interior join) and outer-corner (miter) points.

#include "thick_stroker.hpp"

#include <cmath>
#include <cstdio>
#include <vector>

namespace {

using pdf_flatten::AimPoint;
using pdf_flatten::Contour;
using pdf_flatten::ContourSegment;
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

bool Close(const AimPoint& a, const AimPoint& b, float eps) {
  return std::fabs(a.x - b.x) <= eps && std::fabs(a.y - b.y) <= eps;
}

// Collects every emitted vertex (move/line end points and cubic end points).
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

int CountKind(const StrokePath& path, int kind) {
  int n = 0;
  for (const StrokeSeg& s : path.segs)
    if (s.kind == kind) ++n;
  return n;
}

Contour MakePolyline(std::initializer_list<AimPoint> pts, bool closed) {
  Contour c;
  c.closed = closed;
  const AimPoint* prev = nullptr;
  for (const AimPoint& p : pts) {
    if (prev) c.AppendLineSegment(*prev, p, 6);
    prev = &p;
  }
  return c;
}

ThickStrokerParams MakeParams(int cap, int join, float width) {
  ThickStrokerParams p;
  p.stroke_width_user = width;
  p.user_space_precision = 0.25f;
  p.interp_samples = 4;
  p.offset_flag = true;
  p.flag80 = false;
  p.start_cap = cap;
  p.end_cap = cap;
  p.join_type = join;
  p.miter_limit = 10.0f;
  return p;
}

// ---- 1. Butt cap: exact 4-corner rectangle ------------------------------
void TestButtRectangle() {
  Contour c = MakePolyline({{0.0f, 0.0f}, {10.0f, 0.0f}}, false);
  ThickContourStroker st(MakeParams(/*cap=*/0, /*join=*/0, /*width=*/2.0f));
  StrokePath path;
  st.GenerateStroke(c, &path);

  const std::vector<AimPoint> v = Vertices(path);
  std::vector<AimPoint> distinct;
  for (const AimPoint& p : v)
    if (!HasPoint(distinct, p, 1e-4f)) distinct.push_back(p);
  Check("butt: 4 distinct corners", distinct.size() == 4);
  Check("butt: (0,+1)", HasPoint(v, AimPoint{0.0f, 1.0f}, 1e-4f));
  Check("butt: (10,+1)", HasPoint(v, AimPoint{10.0f, 1.0f}, 1e-4f));
  Check("butt: (10,-1)", HasPoint(v, AimPoint{10.0f, -1.0f}, 1e-4f));
  Check("butt: (0,-1)", HasPoint(v, AimPoint{0.0f, -1.0f}, 1e-4f));
  Check("butt: closed", path.last_is_close());
}

// ---- 2. Round cap: semicircles of radius halfwidth ----------------------
void TestRoundCap() {
  Contour c = MakePolyline({{0.0f, 0.0f}, {10.0f, 0.0f}}, false);
  ThickContourStroker st(MakeParams(/*cap=*/1, /*join=*/0, /*width=*/2.0f));
  StrokePath path;
  st.GenerateStroke(c, &path);

  const float hw = 1.0f;
  // Four cubic cap segments: two about pe=(10,0), two about ps=(0,0).
  int cubic_index = 0;
  int cap_cubics = 0;
  float max_err = 0.0f;
  for (size_t i = 0; i < path.segs.size(); ++i) {
    const StrokeSeg& s = path.segs[i];
    if (s.kind != 2) continue;
    const AimPoint centre = (cubic_index < 2) ? AimPoint{10.0f, 0.0f}
                                              : AimPoint{0.0f, 0.0f};
    // Implicit start of the cubic = end point of the previous vertex record.
    AimPoint start = centre;
    for (size_t j = i; j-- > 0;) {
      const StrokeSeg& q = path.segs[j];
      if (q.kind == 0 || q.kind == 1) { start = q.p0; break; }
      if (q.kind == 2) { start = q.p2; break; }
    }
    for (int t = 0; t <= 8; ++t) {
      const float u = static_cast<float>(t) / 8.0f;
      const float mu = 1.0f - u;
      const float b0 = mu * mu * mu, b1 = 3 * mu * mu * u, b2 = 3 * mu * u * u,
                  b3 = u * u * u;
      const float x = b0 * start.x + b1 * s.p0.x + b2 * s.p1.x + b3 * s.p2.x;
      const float y = b0 * start.y + b1 * s.p0.y + b2 * s.p1.y + b3 * s.p2.y;
      const float r = std::sqrt((x - centre.x) * (x - centre.x) +
                                (y - centre.y) * (y - centre.y));
      max_err = std::max(max_err, std::fabs(r - hw));
    }
    ++cubic_index;
    ++cap_cubics;
  }
  Check("round: four cap cubics", cap_cubics == 4);
  Check("round: samples on radius halfwidth", max_err < 0.02f);
  const std::vector<AimPoint> v = Vertices(path);
  Check("round: reaches (10,+1)", HasPoint(v, AimPoint{10.0f, 1.0f}, 1e-4f));
  Check("round: reaches (10,-1)", HasPoint(v, AimPoint{10.0f, -1.0f}, 1e-4f));
}

// ---- 3. 90° miter join: exact outer tip ----------------------------------
void TestMiterJoin() {
  Contour c = MakePolyline({{0.0f, 0.0f}, {10.0f, 0.0f}, {10.0f, 10.0f}}, false);
  ThickContourStroker st(MakeParams(/*cap=*/0, /*join=*/0, /*width=*/2.0f));
  StrokePath path;
  st.GenerateStroke(c, &path);

  const std::vector<AimPoint> v = Vertices(path);
  Check("miter: outer miter tip (11,-1)", HasPoint(v, AimPoint{11.0f, -1.0f}, 1e-3f));
  Check("miter: inner interior corner (9,1)", HasPoint(v, AimPoint{9.0f, 1.0f}, 1e-3f));
  Check("miter: closed", path.last_is_close());
}

// ---- 4. Bevel join: outer corner chord, no miter spike ------------------
void TestBevelJoin() {
  Contour c = MakePolyline({{0.0f, 0.0f}, {10.0f, 0.0f}, {10.0f, 10.0f}}, false);
  ThickContourStroker st(MakeParams(/*cap=*/0, /*join=*/2, /*width=*/2.0f));
  StrokePath path;
  st.GenerateStroke(c, &path);

  const std::vector<AimPoint> v = Vertices(path);
  Check("bevel: outer offset end (10,-1)", HasPoint(v, AimPoint{10.0f, -1.0f}, 1e-3f));
  Check("bevel: outer offset start (11,0)", HasPoint(v, AimPoint{11.0f, 0.0f}, 1e-3f));
  Check("bevel: no miter spike (11,-1)", !HasPoint(v, AimPoint{11.0f, -1.0f}, 1e-3f));
}

// ---- 5. GenerateStroke on a 2-segment polyline --------------------------
void TestGenerateStrokeOutline() {
  Contour c = MakePolyline({{0.0f, 0.0f}, {10.0f, 0.0f}, {10.0f, 10.0f}}, false);
  ThickContourStroker st(MakeParams(/*cap=*/0, /*join=*/0, /*width=*/2.0f));
  StrokePath path;
  st.GenerateStroke(c, &path);

  Check("stroke: single closed loop", CountKind(path, 3) == 1 && path.last_is_close());
  Check("stroke: exactly one move-to", CountKind(path, 0) == 1);
  // Bounding box of the miter stroke: x in [0,11], y in [-1,10].
  float minx = 1e9f, maxx = -1e9f, miny = 1e9f, maxy = -1e9f;
  for (const AimPoint& p : Vertices(path)) {
    minx = std::min(minx, p.x); maxx = std::max(maxx, p.x);
    miny = std::min(miny, p.y); maxy = std::max(maxy, p.y);
  }
  Check("stroke: bbox x [0,11]", std::fabs(minx) < 1e-3f && std::fabs(maxx - 11.0f) < 1e-3f);
  Check("stroke: bbox y [-1,10]", std::fabs(miny + 1.0f) < 1e-3f && std::fabs(maxy - 10.0f) < 1e-3f);
}

// ---- 6. getHalfCircle: endpoints and radius -----------------------------
void TestGetHalfCircle() {
  AimPoint out[6];
  const AimPoint center{3.0f, 4.0f};
  const AimPoint dir{0.0f, 2.0f};  // radius 2, start = centre + dir
  ThickContourStroker::getHalfCircle(out, center, dir);
  // Implicit start S = center + dir. First cubic S,out0,out1,out2; second
  // out2,out3,out4,out5. End must be center - dir.
  Check("halfcircle: end = center - dir",
        Close(out[5], AimPoint{3.0f, 2.0f}, 1e-4f));
  // Every control point should be near the radius-2 circle.
  float max_err = 0.0f;
  for (int i = 0; i < 6; ++i) {
    const float r = std::sqrt((out[i].x - center.x) * (out[i].x - center.x) +
                              (out[i].y - center.y) * (out[i].y - center.y));
    max_err = std::max(max_err, std::fabs(r - 2.0f));
  }
  Check("halfcircle: controls on radius", max_err < 0.9f);
}

}  // namespace

int main() {
  TestButtRectangle();
  TestRoundCap();
  TestMiterJoin();
  TestBevelJoin();
  TestGenerateStrokeOutline();
  TestGetHalfCircle();
  if (g_failures != 0) {
    std::printf("%d check(s) FAILED\n", g_failures);
    return 1;
  }
  std::printf("thick_stroker_test: all checks passed\n");
  return 0;
}
