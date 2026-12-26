// Numeric checks for the AGM ContourGenerator port (0x51d310 / 0x51d590).
//
// Every expectation below is derived from the disassembly: the source point
// stream is (points, AIMPointType-per-point); a kMoveTo opens a subpath, a
// kLineTo appends a flags-6 line from the previous point, a kCurveTo appends a
// flags-7 cubic over the next three points (or a flags-6 line when the cubic is
// linear), and a kClosePath closes back to the subpath start.

#include "contour_generator.hpp"

#include <cmath>
#include <cstdio>
#include <stdexcept>
#include <vector>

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
/// @returns true when both coordinates are exactly equal.
bool Same(const pdf_flatten::AimPoint& a, const pdf_flatten::AimPoint& b) {
  return a.x == b.x && a.y == b.y;
}

/// @param a Point.
/// @param b Point.
/// @param eps Coordinate tolerance.
/// @returns true when both coordinates agree within @p eps.
bool Close(const pdf_flatten::AimPoint& a, const pdf_flatten::AimPoint& b,
           float eps) {
  return std::fabs(a.x - b.x) <= eps && std::fabs(a.y - b.y) <= eps;
}

/// @param seg Segment.
/// @param x0,y0 First point.
/// @param x1,y1 Second point.
/// @returns true when the segment is a line (flags 6, t 0..1) from (x0,y0) to
///          (x1,y1).
bool IsLine(const pdf_flatten::ContourSegment& seg, float x0, float y0, float x1,
            float y1) {
  return !seg.IsBezier() && seg.flags == 6u && seg.t_start == 0.0f &&
         seg.t_end == 1.0f && Same(seg.pts[0], {x0, y0}) &&
         Same(seg.pts[1], {x1, y1});
}

/// Checks an open move+line+line stream yields one 2-line contour.
void TestOpenPolyline() {
  using namespace pdf_flatten;
  const AimPoint points[] = {{0, 0}, {10, 0}, {10, 10}};
  const uint32_t types[] = {0, 1, 1};
  ContourGenerator gen(points, types, 3);
  Contour out;
  const bool produced = gen.GetNextConstStrokeWidthContour(out);
  Check("open polyline produced", produced);
  Check("open polyline segment count", out.segments.size() == 2);
  Check("open polyline not closed", !out.closed);
  if (out.segments.size() == 2) {
    Check("open polyline seg0", IsLine(out.segments[0], 0, 0, 10, 0));
    Check("open polyline seg1", IsLine(out.segments[1], 10, 0, 10, 10));
  }
  Contour extra;
  Check("open polyline exhausted",
        !gen.GetNextConstStrokeWidthContour(extra) && extra.segments.empty());
}

/// Checks a move+line+line+close stream closes back to the subpath start.
void TestClosedTriangle() {
  using namespace pdf_flatten;
  const AimPoint points[] = {{0, 0}, {10, 0}, {10, 10}, {0, 0}};
  const uint32_t types[] = {0, 1, 1, 3};
  ContourGenerator gen(points, types, 4);
  Contour out;
  const bool produced = gen.GetNextContour(out);
  Check("triangle produced", produced);
  Check("triangle segment count", out.segments.size() == 3);
  Check("triangle closed", out.closed);
  if (out.segments.size() == 3) {
    Check("triangle seg0", IsLine(out.segments[0], 0, 0, 10, 0));
    Check("triangle seg1", IsLine(out.segments[1], 10, 0, 10, 10));
    Check("triangle closing line", IsLine(out.segments[2], 10, 10, 0, 0));
  }
}

/// Checks a move+curve stream with a monotone cubic yields one flags-7 cubic.
///
/// The control points are strictly increasing in both coordinates, so
/// `computeBezMonotonicTValData` (0x51c2a0) reports only the two endpoints and
/// the curve stays a single full-range cubic.
void TestCubic() {
  using namespace pdf_flatten;
  const AimPoint points[] = {{0, 0}, {1, 1}, {2, 3}, {4, 4}};
  const uint32_t types[] = {0, 2};
  ContourGenerator gen(points, types, 4);
  Contour out;
  Check("cubic produced", gen.GetNextContour(out));
  Check("cubic segment count", out.segments.size() == 1);
  if (out.segments.size() == 1) {
    const ContourSegment& s = out.segments[0];
    Check("cubic is bezier", s.IsBezier());
    Check("cubic flags", s.flags == 7u && s.t_start == 0.0f && s.t_end == 1.0f);
    Check("cubic p0", Same(s.pts[0], {0, 0}));
    Check("cubic p1", Same(s.pts[1], {1, 1}));
    Check("cubic p2", Same(s.pts[2], {2, 3}));
    Check("cubic p3", Same(s.pts[3], {4, 4}));
  }
}

/// Checks an S-shaped cubic — one x-axis and one y-axis interior extremum —
/// splits into three monotone sub-segments, each stored as a *materialised*
/// section.
///
/// `AppendUserBezierSegment` (0x51bbc0) asks `computeBezMonotonicTValData`
/// (0x51c2a0) for the merged extrema list and, because the count is >= 3,
/// materialises one sub-curve per adjacent t pair: `ComputeBezSection`
/// (0x519790) produces that interval's own four control points, the handles
/// are snapped at extremum entries as `AppendSnappedBezierSegment` (0x51c460)
/// does, and each section is stored with `t_start == 0 && t_end == 1` and the
/// flags `1 | (t0==0?2:0) | (t1==1?4:0)`. The stored `pts[0]`/`pts[3]` are thus
/// the geometric section endpoints (not the original curve endpoints), and the
/// played sub-curves meet at their shared endpoints.
void TestSShapedCubicSplitsIntoThree() {
  using namespace pdf_flatten;
  const AimPoint points[] = {{0, 0}, {-1, -1}, {0, -1}, {4, 0}};
  const uint32_t types[] = {0, 2};
  ContourGenerator gen(points, types, 4);
  Contour out;
  Check("S cubic produced", gen.GetNextContour(out));

  // Drive the split and the snap expectations from the same breakpoint list.
  BezMonotonicTValData mono;
  const int count = ComputeBezMonotonicTValData(&mono, points);
  Check("S cubic has >= 3 breakpoints", count >= 3);
  Check("S cubic segment count",
        out.segments.size() == static_cast<std::size_t>(count - 1));
  if (out.segments.size() != static_cast<std::size_t>(count - 1)) {
    return;
  }

  bool all_bezier = true;
  bool all_full_range = true;
  bool all_section_endpoints = true;
  bool all_handles_snapped = true;
  bool all_joins_closed = true;
  for (int i = 0; i + 1 < count; ++i) {
    const ContourSegment& s = out.segments[static_cast<std::size_t>(i)];
    all_bezier = all_bezier && s.IsBezier();
    all_full_range = all_full_range && s.t_start == 0.0f && s.t_end == 1.0f;

    // The stored points must be this interval's section, not the original
    // curve: pts[0]/pts[3] equal ComputeBezSection's section endpoints.
    AimPoint q[4];
    ContourSegment::ComputeBezSection(points, mono.entries[i].t,
                                      mono.entries[i + 1].t, q);
    all_section_endpoints = all_section_endpoints &&
                            Close(s.pts[0], q[0], 1e-4f) &&
                            Close(s.pts[3], q[3], 1e-4f);

    // Handle snapping: an x-/y-extremum at the interval start snaps the start
    // handle (q1) to the start point (q0); one at the interval end snaps the
    // end handle (q2) to the end point (q3).
    bool snapped = true;
    if ((mono.entries[i].flags & 1u) != 0u) {
      snapped = snapped && s.pts[1].x == s.pts[0].x;
    }
    if ((mono.entries[i].flags & 2u) != 0u) {
      snapped = snapped && s.pts[1].y == s.pts[0].y;
    }
    if ((mono.entries[i + 1].flags & 1u) != 0u) {
      snapped = snapped && s.pts[2].x == s.pts[3].x;
    }
    if ((mono.entries[i + 1].flags & 2u) != 0u) {
      snapped = snapped && s.pts[2].y == s.pts[3].y;
    }
    all_handles_snapped = all_handles_snapped && snapped;

    if (i + 2 < count) {
      const ContourSegment& next = out.segments[static_cast<std::size_t>(i + 1)];
      all_joins_closed = all_joins_closed && Close(s.pts[3], next.pts[0], 1e-4f);
    }
  }
  Check("S cubic all bezier", all_bezier);
  Check("S cubic all t 0..1", all_full_range);
  Check("S cubic sections materialised", all_section_endpoints);
  Check("S cubic handles snapped", all_handles_snapped);
  Check("S cubic joins closed", all_joins_closed);

  // Known flag formula for this S-shape: 3, 1, 5.
  Check("S cubic flags", out.segments[0].flags == 3u &&
                             out.segments[1].flags == 1u &&
                             out.segments[2].flags == 5u);
  // The curve endpoints are preserved exactly at the section boundaries.
  Check("S cubic start at curve start", Same(out.segments[0].pts[0], points[0]));
  Check("S cubic end at curve end", Same(out.segments[2].pts[3], points[3]));
  // The middle section's start is the materialised section start, not the
  // curve start — this is exactly what distinguishes the new representation
  // from the old "original points + [t_start, t_end]" form.
  Check("S cubic interior start is materialised",
        !Same(out.segments[1].pts[0], points[0]));
}

/// Checks a strictly monotone cubic stays a single full-range cubic.
void TestMonotoneCubicSingleSegment() {
  using namespace pdf_flatten;
  const AimPoint points[] = {{0, 0}, {1, 2}, {2, 4}, {5, 5}};
  const uint32_t types[] = {0, 2};
  ContourGenerator gen(points, types, 4);
  Contour out;
  Check("monotone cubic produced", gen.GetNextContour(out));
  Check("monotone cubic segment count", out.segments.size() == 1);
  if (out.segments.size() == 1) {
    const ContourSegment& s = out.segments[0];
    Check("monotone cubic single full-range bezier",
          s.IsBezier() && s.flags == 7u && s.t_start == 0.0f &&
              s.t_end == 1.0f);
    Check("monotone cubic control points",
          Same(s.pts[0], points[0]) && Same(s.pts[1], points[1]) &&
              Same(s.pts[2], points[2]) && Same(s.pts[3], points[3]));
  }
}

/// Checks a cubic whose control points collapse onto the endpoints becomes a line.
void TestLinearCubicBecomesLine() {
  using namespace pdf_flatten;
  // Control points 1 and 2 coincide with the endpoints -> emitted as a line.
  const AimPoint points[] = {{5, 5}, {5, 5}, {9, 9}, {9, 9}};
  const uint32_t types[] = {0, 2};
  ContourGenerator gen(points, types, 4);
  Contour out;
  Check("linear cubic produced", gen.GetNextContour(out));
  Check("linear cubic segment count", out.segments.size() == 1);
  if (out.segments.size() == 1) {
    Check("linear cubic is line", IsLine(out.segments[0], 5, 5, 9, 9));
  }
}

/// Checks a second move begins a new contour.
void TestTwoSubpaths() {
  using namespace pdf_flatten;
  const AimPoint points[] = {{0, 0}, {1, 0}, {5, 5}, {6, 5}};
  const uint32_t types[] = {0, 1, 0, 1};
  ContourGenerator gen(points, types, 4);
  Contour first;
  Check("subpath1 produced", gen.GetNextContour(first));
  Check("subpath1 segment count", first.segments.size() == 1);
  if (first.segments.size() == 1) {
    Check("subpath1 line", IsLine(first.segments[0], 0, 0, 1, 0));
  }
  Contour second;
  Check("subpath2 produced", gen.GetNextContour(second));
  Check("subpath2 segment count", second.segments.size() == 1);
  if (second.segments.size() == 1) {
    Check("subpath2 line", IsLine(second.segments[0], 5, 5, 6, 5));
  }
  Contour none;
  Check("subpaths exhausted", !gen.GetNextContour(none));
}

/// Checks an out-of-range AIMPointType throws.
void TestInvalidTypeThrows() {
  using namespace pdf_flatten;
  const AimPoint points[] = {{0, 0}, {1, 0}};
  const uint32_t types[] = {0, 7};
  ContourGenerator gen(points, types, 2);
  Contour out;
  bool threw = false;
  try {
    gen.GetNextConstStrokeWidthContour(out);
  } catch (const std::runtime_error&) {
    threw = true;
  }
  Check("invalid type throws", threw);
}

}  // namespace

/// Runs the ContourGenerator numeric checks.
///
/// @returns 0 on success, non-zero when any check failed.
int main() {
  TestOpenPolyline();
  TestClosedTriangle();
  TestCubic();
  TestSShapedCubicSplitsIntoThree();
  TestMonotoneCubicSingleSegment();
  TestLinearCubicBecomesLine();
  TestTwoSubpaths();
  TestInvalidTypeThrows();
  if (g_failures != 0) {
    std::printf("contour_generator_test: %d failure(s)\n", g_failures);
    return 1;
  }
  std::printf("contour_generator_test: OK\n");
  return 0;
}
