// AGM PathStroker subsystem port — starting with ContourSegment/Contour
// basics (docs/REVERSE_ENGINEERING.md §6.37).
//
// Points are stored as float32 pairs (AGMXYPoint) and every arithmetic step
// mirrors the binary instruction order (float32).

#ifndef PDF_FLATTEN_PATH_STROKER_HPP_
#define PDF_FLATTEN_PATH_STROKER_HPP_

#include "flatten_core.hpp"
#include "region.hpp"

#include <cstdint>
#include <vector>

namespace pdf_flatten {

/// AGM `AGMXYPoint` — two float32 coordinates.
struct AimPoint {
  float x = 0.0f;  ///< X coordinate.
  float y = 0.0f;  ///< Y coordinate.
};

/// `ContourSegment` (object layout: 4 points at +0..+0x1f, parameters
/// `t_start`/`t_end` at +0x20/+0x24, flags at +0x28).
struct ContourSegment {
  AimPoint pts[4];          ///< Line: pts[0..1]; Bezier: pts[0..3].
  float t_start = 0.0f;     ///< Start parameter (+0x20).
  float t_end = 1.0f;       ///< End parameter (+0x24).
  /// Flags (+0x28): bit0 = Bezier segment; bits 1/2 are swapped by Reverse.
  uint32_t flags = 0;

  /// @returns true when this is a Bezier segment (flags bit 0).
  bool IsBezier() const { return (flags & 1u) != 0; }

  /// `ContourSegment::Reverse` (0x51ad70): reverses the control point list
  /// (2 points for a line, 4 for a Bezier), flips [t_start,t_end] to
  /// [1-t_end, 1-t_start], and swaps flag bits 1 and 2.
  void Reverse();

  /// `ContourSegment::LineGetControlPoints` / `BezGetControlPoints`
  /// (0x51ae20/0x51b010).
  ///
  /// @param out      Receives the control points (2 for line, 4 for Bezier).
  /// @param reversed When true the point order is reversed.
  void GetControlPoints(AimPoint* out, bool reversed) const;

  /// `ContourSegment::LineGetPointAtParam` (0x51ae50): t==0 -> pts[0],
  /// t==1 -> pts[1], else pts[0] + t*(pts[1]-pts[0]) in float32.
  ///
  /// @param t Line parameter.
  /// @returns Point on the line.
  AimPoint LineGetPointAtParam(float t) const;

  /// `ContourSegment::BezGetPointAtParam` (0x51b060): t==0 -> pts[0],
  /// t==1 -> pts[3], else `BezEvaluate(pts, t)` (0x519d10).
  ///
  /// @param t Bezier parameter.
  /// @returns Point on the cubic.
  AimPoint BezGetPointAtParam(float t) const;

  /// `ComputeBezSection` (0x519790): control points of the cubic restricted
  /// to parameter interval [@p t0, @p t1] (per-coordinate power-basis
  /// transformation of `ComputeBezSection1D` 0x519670, float32 order).
  ///
  /// @param p  Source cubic control points (4).
  /// @param t0 Interval start parameter.
  /// @param t1 Interval end parameter.
  /// @param q  Receives the 4 control points of the section.
  static void ComputeBezSection(const AimPoint* p, float t0, float t1,
                                AimPoint* q);

  /// `BezEvaluate` (0x519d10) cubic evaluation in the binary's float32
  /// Horner form: `((a*t + 3*(b-a))*t + 3*(c - 2b + a))*t + d` style.
  ///
  /// @param p Control points (4).
  /// @param t Parameter.
  /// @returns Evaluated point.
  static AimPoint BezEvaluate(const AimPoint* p, float t);

  /// `ContourSegment::LineIsDegenerate` (0x51ae90): pts[0] == pts[1].
  ///
  /// @returns true when both coordinates are equal.
  bool LineIsDegenerate() const;

  /// `ContourSegment::BezIsDegenerate` (0x51b090): all four control points
  /// equal.
  ///
  /// @returns true when all four points are equal.
  bool BezIsDegenerate() const;

  /// `ContourSegment::LinePlayIntoPath` (0x51aeb0) into an SDK path: when
  /// @p reversed the move-to is at `LineGetPointAtParam(t_start)`, then a
  /// line-to at `LineGetPointAtParam(t_end)`.
  ///
  /// @param out      Receives the path (move/line segments appended).
  /// @param reversed Whether the segment is played reversed.
  void LinePlayIntoPath(SdkPath* out, bool reversed) const;

  /// `ContourSegment::LineComputeEndForArclen` (0x51af60): advances @p t_cur
  /// by @p arclen along the line (up to t_end). Writes the new parameter to
  /// @p out_param and returns the leftover arclen (0 when consumed; when the
  /// leftover exceeds 0.0001 the parameter is clamped to t_end and the
  /// leftover returned, else re-clamped via t = t_cur + arclen/len).
  ///
  /// @param arclen       Arclen to consume.
  /// @param unused       Binary second float argument (not referenced).
  /// @param t_cur        Current parameter.
  /// @param out_param    Receives the new parameter.
  /// @param out_unused   Binary second pointer argument (not referenced).
  /// @returns Remaining arclen after the segment is exhausted.
  float LineComputeEndForArclen(float arclen, float unused, float t_cur,
                                float* out_param, float* out_unused) const;

  /// `BezComputeCubicPolyCoeffs` (0x519d90): power-basis coefficients for
  /// each coordinate: out[0]=p0, out[1]=3(p1-p0), out[2]=3(p2-2p1+p0),
  /// out[3]=p3-3(p2-p1)-p0.
  ///
  /// @param out Receives 4 interleaved coefficients (8 floats: x,y pairs).
  /// @param p   Cubic control points.
  static void BezComputeCubicPolyCoeffs(AimPoint* out, const AimPoint* p);

  /// `ContourSegment::BezComputeEndForArclen` (0x51b220): walks the cubic in
  /// parameter steps of @p step using trapezoid speed estimates, with the
  /// inverse arc-length step linear or quadratic (constant acceleration) as
  /// in the binary (speed0 <= |diff|*100 uses quadratic).
  ///
  /// @param arclen     Arclen to consume.
  /// @param step       Parameter step (xmm1 / xmm13 in the binary).
  /// @param t_cur      Current parameter.
  /// @param out_param  Receives the new parameter (clamped to 1.0f).
  /// @param out_unused Binary second pointer argument (not referenced).
  /// @returns Leftover arclen (0 consumed inside; arclen when t_end<=t_cur).
  float BezComputeEndForArclen(float arclen, float step, float t_cur,
                               float* out_param, float* out_unused) const;

  /// `ContourSegment::BezPlayIntoPath` (0x51b0e0): plays the cubic section
  /// [t_start, t_end] (full range when 0..1, otherwise `ComputeBezSection`);
  /// move-to the section start when reversed, then one cubic (c1, c2, end).
  ///
  /// @param out      Receives the path.
  /// @param reversed Whether the segment is played reversed.
  void BezPlayIntoPath(SdkPath* out, bool reversed) const;
};

/// `BezMonotonicTValData` — the local breakpoint buffer written by
/// `computeBezMonotonicTValData` (0x51c2a0).
///
/// Entry 0 is the implicit parameter `t = 0` (its `t`/`flags` occupy the
/// binary's `+0`/`+4`); the remaining entries follow at an 8-byte stride with
/// `t` at `+8` and the per-axis source flags at `+0xc` (x-axis extrema set
/// bit 0 = `1`, y-axis extrema set bit 1 = `2`, OR-ed when both axes name the
/// same `t`). `count` matches the binary's return value.
struct BezMonotonicTValData {
  /// One breakpoint: parameter value plus the axes that place an extremum
  /// there.
  struct Entry {
    float t = 0.0f;      ///< Parameter value (binary `+0`/`+8`).
    uint32_t flags = 0;  ///< Axis flags (binary `+4`): `1` = x, `2` = y.
  };

  /// Maximum entries: the two endpoints plus up to two extrema per axis.
  static constexpr int kMaxEntries = 8;

  Entry entries[kMaxEntries];  ///< Entry list; index 0 is the `t = 0` start.
  int count = 0;               ///< Number of valid entries (binary return).
};

/// `computeBezExtrema1DPf` (0x51d5b0): the monotonic-extremum parameters of a
/// single cubic coordinate.
///
/// The output list always begins with `t = 0` and ends with a `t = 1`
/// sentinel, with the genuine interior extrema in between. Endpoints are
/// flagged as extrema only when a control point is coincident with them
/// (`p0 == p1` flags `t = 0`, `p2 == p3` flags `t = 1`). The general branch
/// uses `FindBezRoots` (0x5199e0); the coincident-control branches use the
/// closed forms at 0x51d60b / 0x51d695.
///
/// @param tOut    Receives the t values (index 0 is `0.0f`).
/// @param flagOut Receives the per-entry "genuine extremum" flag.
/// @param p0..p3  One coordinate of the four cubic control points.
/// @returns Number of t values written (including the trailing `1.0f`).
int ComputeBezExtrema1D(float* tOut, bool* flagOut, float p0, float p1,
                        float p2, float p3);

/// `computeBezMonotonicTValData` (0x51c2a0): the merged list of cubic
/// monotonic-breakpoint parameters.
///
/// Computes the x and y extrema lists (each via `ComputeBezExtrema1D`), merges
/// them in ascending order, de-duplicates entries whose `t` is exactly equal
/// (the `ucomiss`/`jne`/`jp` test at 0x51c33d / 0x51c366, i.e. `a == b`), and
/// OR-s the source flags when both axes name the same `t`.
///
/// @param out Receives the entry list (entry 0 is the `t = 0` start).
/// @param pts Four cubic control points.
/// @returns Number of distinct t values (the binary's `entryCount + 1`).
int ComputeBezMonotonicTValData(BezMonotonicTValData* out, const AimPoint* pts);

/// `Contour` (object layout: segment array at +0, count at +0x10, closed at
/// +0x18).
struct Contour {
  std::vector<ContourSegment> segments;  ///< Segments in order.
  bool closed = false;                   ///< Closed contour flag (+0x18).

  /// `Contour::PlayIntoPath` (0x51cef0): plays the first segment (using the
  /// reversed flag), then remaining segments forward; when @p closed is set
  /// and the path does not end with a close op, appends a line back to the
  /// path start and a close op (3).
  ///
  /// @param out      Receives the path.
  /// @param reversed Reversal flag for the first segment only (binary).
  void PlayIntoPath(SdkPath* out, bool reversed) const;

  /// `Contour::Reverse` (0x51cc40): reverses segment order and reverses each
  /// segment.
  void Reverse();

  /// `Contour::Reset` (0x51d300): clears segments and the closed flag.
  void Reset();

  /// `Contour::Close` (0x51d100/0x51d150): closes the contour at segment
  /// `end`. With @p clip, an @p end outside the clip clears `closed` and
  /// runs `handleSegmentClipping`; inside sets `closed` and dedups the last
  /// segment's end point within `|coord| * FLT_EPSILON * 16` (replacing its
  /// control point), then appends a line segment start->end with flags 6
  /// (t 0..1) unless `handleSegmentClipping` reports the segment as merged.
  ///
  /// @param start Segment start point.
  /// @param end   Segment end point.
  /// @param clip  Optional clip rectangle.
  void Close(const AimPoint& start, const AimPoint& end,
             const Rect* clip = nullptr);

  /// 3x3-region classification used by `handleSegmentClipping` (0x51b700):
  /// x band (left/mid/right) 1/2/3 for the below-bottom case, with the
  /// in/above-top codes 8/7 (left), 0/6 (mid), 4/5 (right).
  ///
  /// @param p Point.
  /// @param r Clip rectangle.
  /// @returns Region code.
  static int ClipRegionCode(const AimPoint& p, const Rect& r);

  /// `Contour::handleSegmentClipping` (0x51b700): compares the 3x3 region
  /// codes of @p a and @p b. Same region: returns true unless @p check_pts
  /// and the optional control points @p c1/@p c2 leave the region. Different
  /// region: if the last segment's end point differs from @p a appends a
  /// line segment last->a (flags 0, t 0..1), then returns false.
  ///
  /// @param a         Segment start point.
  /// @param b         Segment end point.
  /// @param clip      Clip rectangle.
  /// @param check_pts When true, also classify @p c1 and @p c2.
  /// @param c1,c2     Optional extra control points.
  /// @returns true when the segment must not be appended by the caller.
  bool HandleSegmentClipping(const AimPoint& a, const AimPoint& b,
                             const Rect& clip, bool check_pts,
                             const AimPoint* c1 = nullptr,
                             const AimPoint* c2 = nullptr);

  /// `Contour::Position`: segment index (+0) and parameter (+8).
  struct Position {
    uint64_t segment = 0;  ///< Segment index.
    float param = 0.0f;    ///< Parameter within the segment.
  };

  /// `Contour::ComputeEndForArclen` (0x51d000): starts from @p pos and walks
  /// segments consuming @p arclen via each segment's ComputeEndForArclen
  /// (`LineComputeEndForArclen` ported; Bezier path throws until
  /// `BezComputeEndForArclen` 0x51b220 is ported).
  ///
  /// @param arclen        Arclen to consume.
  /// @param unused        Binary second float argument forwarded to segments.
  /// @param pos           Starting position.
  /// @param out           Receives the final position.
  /// @param ended         Receives whether the contour end was reached
  ///                      (index == count-1 and param == last segment t_end).
  /// @param out_remaining Receives the leftover arclen.
  void ComputeEndForArclen(float arclen, float unused, const Position& pos,
                           Position* out, bool* ended,
                           float* out_remaining) const;

  /// `Contour::AppendLineSegment` (0x51b990): appends a line segment a->b
  /// with flags = @p flags & ~1 (bit0 cleared), t 0..1, point count 2.
  ///
  /// @param a     Start point.
  /// @param b     End point.
  /// @param flags Segment flags (bit 0 masked off).
  void AppendLineSegment(const AimPoint& a, const AimPoint& b,
                         uint32_t flags);

  /// `Contour::AppendBezierSegment` (0x51c3f0): appends a Bezier segment
  /// from 4 control points with flags | 1, t 0..1, point count 4.
  ///
  /// @param pts   Four control points.
  /// @param flags Segment flags (bit 0 forced on).
  void AppendBezierSegment(const AimPoint* pts, uint32_t flags);

  /// `Contour::AppendContourSubsection` (0x51c9f0): appends the portion of
  /// @p src between @p start and @p end. Same segment: one segment with
  /// [start.param, end.param]; otherwise start segment cut to
  /// [start.param, 1], all intermediate segments copied whole (t 0..1), and
  /// the end segment cut to [0, end.param].
  ///
  /// @param src   Source contour.
  /// @param start Start position.
  /// @param end   End position.
  void AppendContourSubsection(const Contour& src, const Position& start,
                               const Position& end);

  /// `Contour::AppendContourSegment` (0x51c8f0): appends an exact copy of
  /// @p seg (control points, parameters, flags, pseudo-vtable).
  ///
  /// @param seg Segment to copy.
  void AppendContourSegment(const ContourSegment& seg);

  /// `Contour::AppendUserLineSegment` (0x51ba30/0x51bae0): with @p clip,
  /// runs `HandleSegmentClipping` and returns without appending when it
  /// reports true; otherwise appends a line segment a->b with flags 6.
  ///
  /// @param a    Start point.
  /// @param b    End point.
  /// @param clip Optional clip rectangle.
  void AppendUserLineSegment(const AimPoint& a, const AimPoint& b,
                             const Rect* clip = nullptr);

  /// `Contour::AppendContourSegmentSubsection` (0x51c950): appends a copy of
  /// @p seg with parameters set to [@p t0, @p t1] (flags and control points
  /// copied; the Bezier/line pseudo-vtable is selected from flags bit 0).
  ///
  /// @param seg Source segment.
  /// @param t0  New start parameter.
  /// @param t1  New end parameter.
  void AppendSubsection(const ContourSegment& seg, float t0, float t1);
};

}  // namespace pdf_flatten

#endif  // PDF_FLATTEN_PATH_STROKER_HPP_
