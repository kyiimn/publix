// AGM PathStroker subsystem port — ContourGenerator (0x51d310 / 0x51d590).

#include "contour_generator.hpp"

#include <cmath>
#include <stdexcept>

namespace pdf_flatten {
namespace {

/// `Contour::AppendUserBezierSegment` (0x51bbc0): appends the cubic made of
/// @p p0..@p p3 to @p out, applying the binary's clip and degeneracy rules.
///
/// * When @p clip is set, `HandleSegmentClipping(p0, c1, clip, check_pts=true)`
///   is consulted with the section's remaining control points (@p c2 and
///   @p p3) as the extra points the binary reads at `ctrl+8` and `ctrl+0x10`;
///   when it reports the segment as handled, nothing is appended.
/// * A "linear" cubic — control points 1 and 2 coincident with the endpoints
///   (`|p0-c1| <= |p0|·ε·16` and `|c2-p3| <= |c2|·ε·16`, ε = FLT_EPSILON) — is
///   emitted as a straight line (`AppendUserLineSegment`, flags `6`).
/// * Otherwise the cubic is split at every monotonic extremum. The breakpoint
///   list comes from `computeBezMonotonicTValData` (0x51c2a0); when it reports
///   fewer than three entries (only the `t = 0` and `t = 1` endpoints) the
///   whole cubic is appended as one flags-`7` segment over `[0, 1]`. With three
///   or more entries the binary appends one segment per adjacent t pair (the
///   loop feeding `ComputeBezSection` 0x519790 / `AppendSnappedBezierSegment`
///   0x51c460), so an S-shaped cubic yields one sub-segment per monotonic
///   interval.
///
/// Each sub-segment is *materialised* as its own cubic: `ComputeBezSection`
/// (0x519790) turns the source cubic restricted to `[t_i, t_{i+1}]` into four
/// section control points, which are stored with the full `[0, 1]` parameter
/// range (the binary's convention, matching `BezPlayIntoPath` 0x51b0e0). The
/// handles are snapped at extremum entries exactly as `AppendSnappedBezierSegment`
/// (0x51c460) does: an x-/y-extremum at the interval start forces the start
/// handle (`q1`) to share that coordinate with the start point (`q0`) — x at
/// 0x51c640 / y at 0x51c654; an extremum at the interval end forces the end
/// handle (`q2`) to share that coordinate with the end point (`q3`) — x at
/// 0x51c51f / y at 0x51c53a. Flags are `1` (Bezier) with bit 1 set when
/// `t_i == 0` and bit 2 set when `t_{i+1} == 1`, mirroring the binary's
/// per-interval flag logic (0x51c546–0x51c566 `cmovne`/`cmovp`).
///
/// @param out Receives the appended segment.
/// @param p0  Curve start point (previous source point).
/// @param c1  First control point.
/// @param c2  Second control point.
/// @param p3  Curve end point.
/// @param clip Optional clip rectangle, or nullptr.
void AppendUserBezierSegment(Contour& out, const AimPoint& p0,
                             const AimPoint& c1, const AimPoint& c2,
                             const AimPoint& p3, const Rect* clip) {
  if (clip != nullptr &&
      out.HandleSegmentClipping(p0, c1, *clip, /*check_pts=*/true, &c2, &p3)) {
    return;
  }
  // Binary order: (|p| * FLT_EPSILON) * 16, both constants read from .rodata
  // (0x64055c = FLT_EPSILON, 0x6405b0 = 16.0).
  const float kEps = 1.1920928955078125e-07f;
  const auto tol = [kEps](float v) { return (std::fabs(v) * kEps) * 16.0f; };
  const bool linear =
      std::fabs(p0.x - c1.x) <= tol(p0.x) &&
      std::fabs(p0.y - c1.y) <= tol(p0.y) &&
      std::fabs(c2.x - p3.x) <= tol(c2.x) &&
      std::fabs(c2.y - p3.y) <= tol(c2.y);
  if (linear) {
    out.AppendUserLineSegment(p0, p3, clip);
    return;
  }
  const AimPoint pts[4] = {p0, c1, c2, p3};
  BezMonotonicTValData monotonic;
  const int count = ComputeBezMonotonicTValData(&monotonic, pts);
  // Binary: `cmp rax, 2` / `jne` (0x51bd1c) sends an exactly-two-entry list to
  // the single-cubic append; the split path starts with `dec rax` / `je
  // return` (0x51bd8a), so a one-entry list appends nothing.
  if (count == 2) {
    out.AppendBezierSegment(pts, 7u);
    return;
  }
  if (count < 2) {
    return;
  }
  // One segment per monotonic interval. The binary materialises each interval
  // into its own cubic (`ComputeBezSection` 0x519790), snaps the handles at
  // the extreme entries, and stores the section control points with the full
  // `[0, 1]` parameter range and flags `1 | (t0==0?2:0) | (t1==1?4:0)`.
  //
  // The binary chains the sub-segments: every segment after the first takes the
  // previous segment's end point as its start (0x51c7de `mov %r15,0x30(%rsp)`,
  // r15 = the previous q3).  This keeps the pieces exactly continuous even when
  // the fresh `ComputeBezSection` q0 rounds a few ULP away from the previous
  // q3 — a difference amplified by cancellation on high-curvature intervals.
  AimPoint prev_end{};
  for (int i = 0; i + 1 < count; ++i) {
    const float t0 = monotonic.entries[i].t;
    const float t1 = monotonic.entries[i + 1].t;
    AimPoint q[4];
    ContourSegment::ComputeBezSection(pts, t0, t1, q);
    if (i > 0) {
      q[0] = prev_end;
    }
    // Snap the start handle q1 to the start point q0 when the entry at the
    // interval start carries an extremum (0x51c640 / 0x51c654).
    if ((monotonic.entries[i].flags & 1u) != 0u) {
      q[1].x = q[0].x;
    }
    if ((monotonic.entries[i].flags & 2u) != 0u) {
      q[1].y = q[0].y;
    }
    // Snap the end handle q2 to the end point q3 when the next entry carries
    // an extremum (0x51c51f / 0x51c53a).
    if ((monotonic.entries[i + 1].flags & 1u) != 0u) {
      q[2].x = q[3].x;
    }
    if ((monotonic.entries[i + 1].flags & 2u) != 0u) {
      q[2].y = q[3].y;
    }
    uint32_t flags = 1u;
    if (t0 == 0.0f) {
      flags |= 2u;
    }
    if (t1 == 1.0f) {
      flags |= 4u;
    }
    prev_end = q[3];
    // AppendBezierSegment stores the four points, t 0..1 and flags | 1.
    out.AppendBezierSegment(q, flags);
  }
}

}  // namespace

ContourGenerator::ContourGenerator(const AimPoint* points,
                                   const uint32_t* types, std::size_t count,
                                   const Rect* clip)
    : points_(points),
      types_(types),
      count_(count),
      clip_(clip),
      index_(0),
      subpath_start_(kNoIndex),
      last_(kNoIndex) {}

bool ContourGenerator::GetNextConstStrokeWidthContour(Contour& out) {
  while (index_ < count_) {
    const uint32_t type = types_[index_];
    if (type > static_cast<uint32_t>(AimPointType::kClosePath)) {
      throw std::runtime_error(
          "ContourGenerator: invalid AIMPointType in source stream");
    }
    switch (static_cast<AimPointType>(type)) {
      case AimPointType::kMoveTo:
        subpath_start_ = index_;
        last_ = index_;
        ++index_;
        if (!out.segments.empty()) {
          return true;
        }
        break;

      case AimPointType::kLineTo: {
        bool handled = false;
        if (clip_ != nullptr) {
          handled = out.HandleSegmentClipping(points_[last_],
                                              points_[index_], *clip_,
                                              /*check_pts=*/false);
        }
        if (!handled) {
          out.AppendLineSegment(points_[last_], points_[index_], 6u);
        }
        last_ = index_;
        ++index_;
        break;
      }

      case AimPointType::kCurveTo: {
        AppendUserBezierSegment(out, points_[last_], points_[index_],
                                points_[index_ + 1], points_[index_ + 2],
                                clip_);
        last_ = index_ + 2;
        index_ += 3;
        break;
      }

      case AimPointType::kClosePath: {
        if (subpath_start_ != kNoIndex) {
          out.Close(points_[last_], points_[subpath_start_], clip_);
          last_ = subpath_start_;
          ++index_;
          if (!out.segments.empty()) {
            return true;
          }
        } else {
          ++index_;
        }
        break;
      }
    }
  }
  return !out.segments.empty();
}

bool ContourGenerator::GetNextContour(Contour& out) {
  out.segments.clear();
  out.closed = false;
  return GetNextConstStrokeWidthContour(out);
}

}  // namespace pdf_flatten
