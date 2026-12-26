// AGM OffsetComputerLoop subsystem port (docs/REVERSE_ENGINEERING.md §6.37).
//
// Faithful float32 port of `OffsetComputerLoop` from
// libDL210AGM.so.21.0.0.1 (callas PDF Engine 17.1.692).  Every function cites
// the binary virtual address; `objdump`/`nm` addresses equal the file virtual
// addresses (no 0x100000 bias — that bias applies only to Ghidra).
//
// The loop turns one `ContourSegment` into a sequence of offset (stroke side)
// Bezier/line control points.  `GetNextOffset` advances the loop; after each
// successful call the produced piece is exposed through `off[0..3]` (the four
// offset control points, binary +0x80..+0x98), `piece_p0`/`piece_p1` (the
// on-curve start/end points, binary +0xa4/+0xb0) and the parameter interval
// `piece_t0`/`piece_t1` (binary +0xa0/+0xac).
//
// All arithmetic is float32 and follows the binary's operand order, including
// its axis-aligned hypot shortcuts and the `-y, x` perpendicular convention.

#ifndef PDF_FLATTEN_OFFSET_COMPUTER_HPP_
#define PDF_FLATTEN_OFFSET_COMPUTER_HPP_

#include "path_stroker.hpp"

#include <cstdint>

namespace pdf_flatten {

/// `OffsetComputerParams` (object layout 0x20 bytes):
///   +0x00 float halfwidth           = PathStrokerParams[+0x84] * 0.5
///   +0x04 float halfwidth_sq        = halfwidth * halfwidth
///   +0x08 float precision           = PathStrokerParams::GetUserSpacePrecision()
///   +0x10 uint64 interp_samples     = *(uint64*)(PathStrokerParams + 0x58)
///   +0x18 float threshold           = 0 (default; per-loop tangent-length floor)
///   +0x1c bool  flag                = (*(void**)(PathStrokerParams + 0x30) != 0)
///
/// The binary constructor is `OffsetComputerParams::OffsetComputerParams(
/// PathStrokerParams const&)` (0x522820).  This repo's nearest stroke params
/// type is `StrokeStyle` (stroke.hpp); it has the user-space width
/// (`StrokeStyle::width`) but no counterpart for the two opaque slots
/// `PathStrokerParams +0x58` (interp sample count) and `+0x30` (flag pointer),
/// nor a cached user-space precision.  `PathStrokerParamsView` therefore
/// carries those four inputs explicitly; callers that have the stroke matrix
/// should precompute `user_space_precision` with `GetUserSpacePrecision`
/// (stroke.hpp, AGM 0x6278a0).
struct OffsetComputerParams {
  float halfwidth = 0.0f;        ///< +0x00 half of the user-space stroke width.
  float halfwidth_sq = 0.0f;     ///< +0x04 halfwidth².
  float precision = 0.0f;        ///< +0x08 user-space precision.
  /// +0x10 interpolation sample count. The real producers write the constant
  /// 6 (`ARE_PathStrokerParams` 0x5272db, `AGM4PathStrokerParams` 0x52743d);
  /// the shipped tables only have rows 0..6. The binary does not clamp.
  uint64_t interp_samples = 0;
  float threshold = 0.0f;        ///< +0x18 minimum segment length / floor.
  bool flag = false;             ///< +0x1c `PathStrokerParams+0x30 != 0`.

  /// Default (uninitialised-but-zeroed) params; tests fill fields directly.
  OffsetComputerParams() = default;

  /// Faithful port of `OffsetComputerParams::OffsetComputerParams(
  /// PathStrokerParams const&)` (0x522820) with the PathStrokerParams fields
  /// supplied explicitly.
  ///
  /// @param stroke_width_user Stroke width in user space (`+0x84`).
  /// @param user_space_precision `GetUserSpacePrecision()` value.
  /// @param interp_samples `*(uint64*)(+0x58)`.
  /// @param flag `*(void**)(+0x30) != 0`.
  /// @example
  ///   // width 4 -> halfwidth 2; 4 samples; precision 0.25.
  ///   OffsetComputerParams p(4.0f, 0.25f, 4, true);
  OffsetComputerParams(float stroke_width_user, float user_space_precision,
                       uint64_t interp_samples, bool flag);
};

/// `OffsetComputerLoop` (object layout, size 0xb8):
///   +0x00 const OffsetComputerParams* params
///   +0x08 bool reversed
///   +0x10 const ContourSegment* segment
///   +0x18 AimPoint ctrl[4]              (control points, reversed if requested)
///   +0x38 AimPoint center               (recenter offset for Bezier; else 0)
///   +0x40 bool is_bezier
///   +0x44 float t_start                 (segment start param, 1-t if reversed)
///   +0x48 float t_end                   (segment end param, 1-t if reversed)
///   +0x4c float t_cur                   (current start param)
///   +0x50 uint64 counter
///   +0x58 float unreliable_tangent_length
///   +0x5c AimPoint coeffs[4]            (recentered cubic power-basis coeffs)
///   +0x7c bool done
///   +0x80 AimPoint off[4]               (output offset control points)
///   +0xa0 float piece_t0
///   +0xa4 AimPoint piece_p0             (on-curve start point)
///   +0xac float piece_t1
///   +0xb0 AimPoint piece_p1             (on-curve end point)
struct OffsetComputerLoop {
  const OffsetComputerParams* params = nullptr;  ///< +0x00
  bool reversed = false;                          ///< +0x08
  const ContourSegment* segment = nullptr;        ///< +0x10
  AimPoint ctrl[4] = {};                          ///< +0x18
  AimPoint center = {};                           ///< +0x38
  bool is_bezier = false;                         ///< +0x40
  float t_start = 0.0f;                           ///< +0x44
  float t_end = 0.0f;                             ///< +0x48
  float t_cur = 0.0f;                             ///< +0x4c
  uint64_t counter = 0;                           ///< +0x50
  float unreliable_tangent_length = 0.0f;         ///< +0x58
  AimPoint coeffs[4] = {};                        ///< +0x5c
  bool done = false;                              ///< +0x7c
  AimPoint off[4] = {};                           ///< +0x80
  float piece_t0 = 0.0f;                          ///< +0xa0
  AimPoint piece_p0 = {};                         ///< +0xa4
  float piece_t1 = 0.0f;                          ///< +0xac
  AimPoint piece_p1 = {};                         ///< +0xb0

  /// `OffsetComputerLoop::OffsetComputerLoop(OffsetComputerParams const&,
  /// ContourSegment const&, bool)` (0x522880).
  ///
  /// Copies the segment control points (reversed when @p reversed), remaps
  /// [t_start,t_end] to [1-t_end,1-t_start] when reversed, and for a Bezier
  /// recenters the curve on `(p0+p3)/2` (stored in `center`), fills `coeffs`
  /// via `ContourSegment::BezComputeCubicPolyCoeffs` and computes
  /// `unreliable_tangent_length` (via `computeUnreliableTangentLength`).
  ///
  /// @param p     Offset-computer params.
  /// @param seg   Source segment (line or cubic).
  /// @param rev   Whether the segment is traversed reversed.
  OffsetComputerLoop(const OffsetComputerParams& p, const ContourSegment& seg,
                     bool rev);

  /// `OffsetComputerLoop::computeUnreliableTangentLength()` (0x5229f0).
  ///
  /// For a Bezier, `(Σ 3^(k-1)*? ...)`-style control-polygon estimate:
  /// `(|c1|₁ + 2|c2|₁ + 3|c3|₁) * (1/6) * FLT_EPSILON * 16 * halfwidth /
  /// precision`; 0 for a line.  (Returns the value; the binary computes the
  /// same expression inline in the constructor and this function on demand.)
  ///
  /// @returns The unreliable tangent length.
  float computeUnreliableTangentLength() const;

  /// `OffsetComputerLoop::GetNextOffset()` (0x522a90).
  ///
  /// Advances the loop by one output piece.  Returns false (and clears
  /// `done`) once the parameter range is exhausted or 0x3fff outputs have been
  /// produced; otherwise calls `getNextOffset` and returns true.
  ///
  /// @returns true when a new offset piece was produced.
  bool GetNextOffset();

  /// `OffsetComputerLoop::getNextOffset()` (0x522ae0): dispatch to
  /// `nextBezierOffset` or the inline line path, then advance `t_cur`.
  void getNextOffset();

  /// `OffsetComputerLoop::nextBezierOffset()` (0x522c20).
  ///
  /// Produces one offset Bezier piece for the current [t0,t1].  When the
  /// remaining interval is >= 2^-11 it repeatedly halves the interval and
  /// calls `tryToComputeSingleOffsetBez(false)` until a piece is accepted;
  /// tiny intervals may fall back to a linear offset when `params->flag`.
  ///
  /// @returns true when a piece was produced.
  bool nextBezierOffset();

  /// `OffsetComputerLoop::nextLineOffset()` (0x522f10): line offset for the
  /// segment control points at [t_cur,t_end].
  ///
  /// Sets `piece_p0`/`piece_p1` and `off[0]`/`off[1]`; `off[2]`/`off[3]` are
  /// untouched (callers that need a 4-point piece shift them explicitly).
  ///
  /// @returns true when the line is long enough to offset.
  bool nextLineOffset();

  /// `OffsetComputerLoop::nextLineOffset(const AGMXYPoint&,
  /// const AGMXYPoint&, float, float)` (0x5231b0).
  ///
  /// @param a  Start endpoint.
  /// @param b  End endpoint.
  /// @param ta Parameter of the on-curve start point.
  /// @param tb Parameter of the on-curve end point.
  /// @returns true when the line is long enough to offset.
  bool nextLineOffset(const AimPoint& a, const AimPoint& b, float ta,
                      float tb);

  /// `OffsetComputerLoop::nextLineOffsetInner(const AGMXYPoint&,
  /// const AGMXYPoint&, float, float)` (0x523010).  Identical body to the
  /// 4-float `nextLineOffset` above (the binary carries both symbols).
  ///
  /// @param a  Start endpoint.
  /// @param b  End endpoint.
  /// @param ta Parameter of the on-curve start point.
  /// @param tb Parameter of the on-curve end point.
  /// @returns true when the line is long enough to offset.
  bool nextLineOffsetInner(const AimPoint& a, const AimPoint& b, float ta,
                           float tb);

  /// `OffsetComputerLoop::getOffsetVector(AGMXYPoint*, AGMXYPoint const&)
  /// const` (0x523110): perpendicular offset vector `(-y,x)*halfwidth/|t|`
  /// for tangent @p tangent.  Returns (threshold < |tangent|); on failure the
  /// (unnormalised) `(-y,x)` is still written.
  ///
  /// @param out     Receives the offset vector.
  /// @param tangent Tangent direction.
  /// @returns true when the tangent length exceeds `params->threshold`.
  bool getOffsetVector(AimPoint* out, const AimPoint& tangent) const;

  /// `OffsetComputerLoop::computeOffsetVector(AGMXYPoint*, float) const`
  /// (0x5232a0): tangent at @p t (via `computeTangent`) then `getOffsetVector`
  /// semantics.  Returns false when the tangent is unreliable or too short.
  ///
  /// @param out Receives the offset vector.
  /// @param t   Curve parameter.
  /// @returns true on success.
  bool computeOffsetVector(AimPoint* out, float t) const;

  /// `OffsetComputerLoop::tryToComputeSingleOffsetBez(bool)` (0x523390):
  /// attempt to build the four offset control points for the current
  /// [piece_t0,piece_t1] in one shot.  Endpoint offsets are exact
  /// `P(t) + perp*tangent/|tangent|*halfwidth`; interior control points are a
  /// least-squares cubic fit to sampled offset points using the binary's
  /// interpolation tables, validated by monotonicity and sampling checks.
  ///
  /// @param force When true, unreliable tangents are forced and the monotonic
  ///              validation is skipped (binary `param_1`).
  /// @returns true when the piece is accepted.
  bool tryToComputeSingleOffsetBez(bool force);

  /// `OffsetComputerLoop::computeTangent(AGMXYPoint*, float, bool) const`
  /// (0x523d80): tangent at @p t with the binary's fallbacks (`2c2+6c3 t`,
  /// then `6 c3`) when the derivative is shorter than the reliability
  /// threshold, keeping orientation aligned to the chord.  For a line the
  /// tangent is `ctrl[1]-ctrl[0]`.
  ///
  /// @param out   Receives the tangent.
  /// @param t     Curve parameter.
  /// @param force Ignore the reliability threshold (binary `param_3`).
  /// @returns true when a reliable tangent was produced.
  bool computeTangent(AimPoint* out, float t, bool force) const;

  /// `OffsetComputerLoop::justComputeAnOffsetVectorAnyway(AGMXYPoint*, float)
  /// const` (0x523f20): unconditional offset vector from the forced tangent.
  ///
  /// @param out Receives the offset vector.
  /// @param t   Curve parameter.
  void justComputeAnOffsetVectorAnyway(AimPoint* out, float t) const;

  /// `OffsetComputerLoop::offsetCannotBeMadeMonotonicInDirection(
  /// AGMXYPoint const&, AGMXYPoint*) const` (0x524000).
  ///
  /// Normalises @p dir, snaps `ctrl[1]`/`ctrl[2]` projections into the
  /// `ctrl[0]`/`ctrl[3]` projection range, and reports whether the result is
  /// still non-monotonic in @p dir (true == cannot be made monotonic).
  ///
  /// @param dir  Direction to test.
  /// @param ctrl Four control points (mutated by snapping).
  /// @returns true when the curve remains non-monotonic in @p dir.
  bool offsetCannotBeMadeMonotonicInDirection(const AimPoint& dir,
                                              AimPoint* ctrl) const;

  /// `OffsetComputerLoop::snapPointToBetweenInDir(AGMXYPoint*,
  /// AGMXYPoint const&, AGMXYPoint const&, AGMXYPoint const&) const`
  /// (0x5242a0): if the projection of @p point onto @p dir falls outside the
  /// projection range of @p p..@p q, move it onto the nearer endpoint with a
  /// `0.001*span` nudge (binary's `0.001` at 0x640520).
  ///
  /// @param point Point to snap (mutated).
  /// @param dir   Direction.
  /// @param p     Range endpoint A.
  /// @param q     Range endpoint B.
  void snapPointToBetweenInDir(AimPoint* point, const AimPoint& dir,
                               const AimPoint& p, const AimPoint& q) const;

  /// `OffsetComputerLoop::between(float, float, float)` (0x524370): returns
  /// the binary's `0xffffff01` mask when @p value lies in
  /// `[min(a,b), max(a,b)]` (inclusive), else 0.
  ///
  /// @param value Value to test.
  /// @param a     Range endpoint.
  /// @param b     Range endpoint.
  /// @returns `0xffffff01` when inside the inclusive range, else 0.
  static uint32_t between(float value, float a, float b);

 private:
  /// Shared body of the three line-offset functions above.
  bool LineOffsetCore(const AimPoint& a, const AimPoint& b, float ta, float tb);

  /// `CubicPolyEvaluate` (0x519ce0): power-basis cubic evaluation.
  static AimPoint CubicPolyEvaluate(const AimPoint* coeffs, float t);

  /// `ComputeBezHalf` (0x519cb0): cubic value at t = 0.5.
  static AimPoint ComputeBezHalf(const AimPoint* ctrl);

  /// `BezIsMonotonicInDirection` (0x51a2f0).
  static bool BezIsMonotonicInDirection(const AimPoint& dir,
                                        const AimPoint* ctrl);
};

}  // namespace pdf_flatten

#endif  // PDF_FLATTEN_OFFSET_COMPUTER_HPP_
