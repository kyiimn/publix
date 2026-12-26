// Path stroker — AGM PathStroker core types and helpers
// (docs/REVERSE_ENGINEERING.md §6.37).  Outline generation itself lives in
// `path_stroker_runner.{hpp,cpp}` (ContourGenerator -> OffsetComputerLoop ->
// ThickContourStroker/DashContourStroker), using the AGM width/arc rules
// ported here (`computeActualStrokeWidth` 0x626d60, `CArcGenerator` 0x5243a0).
//
// `AVHash2D::stroke` flattens the path in user space, the port strokes it and
// the non-AA DQ spans mark the grid.  The outline is built in user space and
// mapped to device (cell) space afterwards; anisotropic CTMs therefore vary
// thickness by orientation as ISO 32000-1 §8.4.3.2 requires.

#ifndef PDF_FLATTEN_STROKE_HPP_
#define PDF_FLATTEN_STROKE_HPP_

#include "flatten_core.hpp"
#include "path_stroker.hpp"

#include <vector>

namespace pdf_flatten {

/// `PathStrokerParams::ThinStrokePolicy` (AGM 0x626900). The grid port sets
/// options 0x400 and `SetupPathPaint` picks `kNever` for that bit
/// (`RasterPathPointsPaintServer::SetupPathPaint` 0x39b1e0).
enum class ThinStrokePolicy {
  kNever = 0,            ///< always false
  kBelowOne = 1,         ///< actual width < 1.0 (1.5 when the flag is set)
  kBelowHalf = 2,        ///< actual width < 0.5 (1.185 when the flag is set)
  kZeroOrBelowHalf = 3,  ///< actual width == 0 (or < 0.5 when the flag is set)
};

/// Stroke parameters in user (page) space (AGM `StrokeParams` fields).
struct StrokeStyle {
  /// Line width in user space. 0 is the PDF hairline (§8.4.3.2), mapped by
  /// the grid caller to one device pixel (one cell); `StrokeOutlinePath`
  /// itself returns no outline for a non-positive width.
  double width = 1.0;
  int cap = 0;               ///< start cap: 0 butt, 1 round, 2 square
  int end_cap = -1;          ///< end cap (-1 = same as `cap`, AGM +0xc)
  int join = 0;              ///< join: 0 miter, 1 round, 2 bevel
  double miter_limit = 10.0; ///< miter limit, clamped to >= 1 (SetMiterLimit)
  std::vector<double> dash;  ///< alternating on/off lengths in user space
  double dash_phase = 0.0;   ///< dash phase in user space
  /// Linear flattening tolerance (user units) used for cubic input curves in
  /// `StrokeOutlinePath` and for the `StrokeOutline` polygon convenience.
  double flatness = 0.125;
  /// AGM `StrokeParams+0x18` (`SetStrokeAdjust`, default 1): enables the
  /// device-space integer width snapping in `ComputeActualStrokeWidth`.
  bool stroke_adjust = true;
  /// `computeActualStrokeWidth` `param_5` (StrokePath passes false): the
  /// `-0.25` snapping variant instead of `floor(w + 0.5) - 1`.
  bool alternate_snap = false;
  /// `computeActualStrokeWidth` precision parameter; every AGM call site
  /// (`StrokeParams::StrokePath` 0x447720, `RasterPathPointsPaintServer::
  /// SetupPathPaint` 0x39b1e0) passes 0, so the `precision / s_min` lower
  /// bound is inactive by default.
  double precision = 0.0;
  /// Port `pathDPI` (session+0x20, default 150). `AVStrokeLeafNode::getOutline`
  /// derives `flatness = pathDPI != 0 ? 9.0 / pathDPI : 0.125` and
  /// `StrokeParams::StrokePath` scales the matrix linear part by 1/flatness.
  double path_dpi = 150.0;
  /// Port+0x124 minimum stroke width (`SetMinimumStrokePath`); `getOutline`
  /// raises a thinner width to `min / max_column_norm` when > 0.
  double min_stroke_width = 0.0;
  /// Thin-stroke policy; the grid port (options 0x400) selects `kNever`.
  ThinStrokePolicy thin_policy = ThinStrokePolicy::kNever;
};

/// Singular values of the 2x2 linear map `x' = m0 x + m2 y`,
/// `y' = m1 x + m3 y` (AGM `BRVCoordMatrix` field order), in float32.
///
/// @param m0,m1,m2,m3 Matrix fields ([0],[4],[8],[0xc]).
/// @param s_max Receives the larger singular value.
/// @param s_min Receives the smaller singular value.
void StrokeMatrixSingularValues(double m0, double m1, double m2, double m3,
                                double* s_max, double* s_min);

/// `PathStrokerParams::computeActualStrokeWidth` (AGM 0x626d60).
///
/// * `s_max`, `s_min` from `StrokeMatrixSingularValues`.
/// * `w_dev = width_user * s_max` (float32).
/// * Width snapping (stroke adjustment) happens when `thin && (s_max - s_min)
///   <= 0.01 * s_min && w_dev <= 1000.0 && s_max > 0`: with `alternate_snap`
///   the snapped device width is `max(0, w_dev - 0.25)`, otherwise
///   `max(0, floor(w_dev + 0.5) - 1)`; the user width becomes
///   `snapped / s_max`.
/// * Lower bound `precision / s_min` (`s_min < 1` also carries the binary's
///   `precision >= FLT_MAX * s_min` "unreasonable stroke width" check).
///
/// @param width_user      Line width in user space.
/// @param m0,m1,m2,m3     Matrix fields (BRVCoordMatrix order).
/// @param thin            Stroke-adjust flag (`StrokeParams+0x18`).
/// @param precision       Device precision lower bound; call sites pass 0.
/// @param alternate_snap  AGM `param_5` variant selector.
/// @param out_device_width Receives `width_user * s_max` when non-null.
/// @param out_snapped     Receives whether snapping applied when non-null.
/// @returns The user-space width the stroker receives.
/// @throws std::runtime_error on the binary's "unreasonable stroke width".
/// @example
///   // Diagonal 1:1 matrix (s = 1), width 2.5, snap: floor(3.0) - 1 = 2.
///   double w = ComputeActualStrokeWidth(2.5, 1, 0, 0, 1, true);
double ComputeActualStrokeWidth(double width_user, double m0, double m1,
                                double m2, double m3, bool thin = true,
                                double precision = 0.0,
                                bool alternate_snap = false,
                                double* out_device_width = nullptr,
                                bool* out_snapped = nullptr);

/// `PathStrokerParams::actuallyDoThinStroke` (AGM 0x626900): whether the
/// stroke is rendered as a hairline by a separate thin-line path.
///
/// @param policy      Thin-stroke policy.
/// @param width_user  Line width in user space.
/// @param flag        Binary bool argument (stroke-adjust related).
/// @param m0,m1,m2,m3 Matrix fields.
/// @returns true when the stroke is "thin".
/// @throws std::invalid_argument for a policy outside 0..3.
bool ActuallyDoThinStroke(ThinStrokePolicy policy, double width_user,
                          bool flag, double m0, double m1, double m2,
                          double m3);

/// `PathStrokerParams::GetUserSpacePrecision` (AGM 0x6278a0):
/// `max(2^-15, 0.25 / s_max)`.
///
/// @param m0,m1,m2,m3 Matrix fields.
/// @returns The user-space precision.
double GetUserSpacePrecision(double m0, double m1, double m2, double m3);

/// Builds the stroke outline as an SDK path in the same user (page)
/// coordinate space as @p path, through the SDK-verified AGM `PathStroker`
/// pipeline (`ContourGenerator` -> `OffsetComputerLoop` -> `ThickContourStroker`
/// / `DashContourStroker`; `PathStroker` 0x527a70).  There is no separate
/// ISO fallback stroker: caps, joins, dashes, cubic offset curves, thin
/// hairlines and width decisions all use the ported AGM implementation.
///
/// `style.width` is taken as the already-resolved user-space width; callers
/// that need device-width snapping or minimum-width adjustment compute it
/// before calling (as `GridHash2D::StrokePath` does).  `style.flatness` is
/// not used for stroking; `StrokeOutline` uses it only to flatten the emitted
/// cubic arcs into polygons.
///
/// @param path  Path in user space.
/// @param style Stroke parameters in the same space.
/// @returns Closed outline path (move, line/cubic segments, close per loop).
/// @example
///   // Square cap segment (0,0)-(10,0), width 2: one loop extending to x=11.
///   auto outline = StrokeOutlinePath(
///       {{SdkSeg{0, Pt{0, 0}}, SdkSeg{1, Pt{10, 0}}}},
///       StrokeStyle{2.0, 2, -1, 0});
SdkPath StrokeOutlinePath(const SdkPath& path, const StrokeStyle& style);

/// Polygon form of `StrokeOutlinePath`: flattens the emitted cubic arcs with
/// `FlattenCurveSdk` using the squared tolerance `style.flatness²`.
///
/// @param path  Path in user space.
/// @param style Stroke parameters.
/// @returns Closed outline loops as point lists.
std::vector<std::vector<Pt>> StrokeOutline(const SdkPath& path,
                                           const StrokeStyle& style);

/// `ComputeLineIntersection` (AGM 0x628570): intersection of the rays
/// `a + t*(b - a)` and `c + u*(d - c)` in float32.
///
/// Mirrors the binary exactly: identical lines (`a == c && b == d`),
/// parallel/disjoint lines and intersections with `t < 0` or `u < 0` return
/// false; otherwise @p out receives `a + t*(b - a)`.
///
/// @param out Receives the intersection point on success.
/// @param a   First line start point.
/// @param b   First line direction point.
/// @param c   Second line start point.
/// @param d   Second line direction point.
/// @returns true when the rays intersect ahead of both start points.
/// @example
///   // (0,0)-(10,0) and (5,-5)-(5,5) intersect at (5,0).
///   Pt p; ComputeLineIntersection(&p, Pt{0,0}, Pt{10,0}, Pt{5,-5}, Pt{5,5});
bool ComputeLineIntersection(Pt* out, const Pt& a, const Pt& b, const Pt& c,
                             const Pt& d);

/// Converts closed polygons to an SDK path (move + lines + close).
///
/// @param polys Closed polygons.
/// @returns SDK path.
SdkPath PolygonsToSdkPath(const std::vector<std::vector<Pt>>& polys);


// ---------------------------------------------------------------------------
// CArcGenerator — circular-arc cubic Bezier emitter (AGM `CArcGenerator`).
//
// Faithful float32 port of `CArcGenerator` from libDL210AGM.so.21.0.0.1
// (callas PDF Engine 17.1.692).  `addCWArc` (0x524d90), `GetCWQuadrant`
// (0x524f60), `GetNumCWSpannedQuandrants` (0x524d10) and `FindArcMidpoint`
// (0x524e50) are transliterations; the constructor (0x5243a0) is reproduced by
// `CArcGenerator(a, b, c, d, r)` = centre `mid(a, c)`, radius `r`, then a
// clockwise arc from `b` to `d`.
//
// Every emitted cubic is one `addCWArc` chunk: the control factor comes from
// `gLambdaTable` (0x66f950, 129 floats) indexed by
// `idx = round_nearest_even(cos * 128 + 0.5)` clamped to `[0, 128]`.  The
// binary performs that rounding under `FE_TONEAREST` via the
// `fegetround`/`fesetround` selector at 0x5243e5/0x5243ff followed by
// `roundss …, 9` + `cvttss2si` (0x524dc8–0x524dd1); `CArcLambdaIndex` below
// reproduces that sequence.  No step of the binary's arc path is evaluated in
// double — the residual this removes was the hand-written loop that split on
// `atan2` quarter angles and recomputed `(4/3)tan(acos(i/128)/4)` instead of
// indexing `gLambdaTable`.
//
// `AddArc` reproduces the constructor's subdivision rule (verified at runtime
// against the shipped SDK, see test/sdk_probe_test.cpp): a chunk is bisected
// while its chord spans >= 90 degrees (dot(start,end) <= 0), so a sweep becomes
// 1, 2 or 4 *equal-angle* sub-arcs chosen from the cross/dot signs of the radius
// vectors — dot>0 && cross<0 -> 1, dot<=0 && cross<0 -> 2, otherwise 4.  This
// is NOT a split at 90-degree quadrant boundaries.  A genuinely coincident
// endpoint pair (start == end) is emitted as four quadrant arcs so the stroker
// can close a round dot (the SDK degenerates it to a single zero-sweep cubic;
// that one case is intentionally different).
// ---------------------------------------------------------------------------

/// `gLambdaTable` entry (AGM 0x66f950): cubic control factor for the chunk
/// whose `cos(angle)` produced @p index (already clamped to 0..128).
///
/// @param index Table index in `[0, 128]`.
/// @returns `(4/3)tan(acos(index/128)/4)` as the binary stores it.
float CArcLambda(int index);

/// `gLambdaTable` index from a chord cosine (AGM 0x524db4–0x524dd1):
/// `idx = clamp(floor(cos * 128 + 0.5), 0, 128)`.
///
/// The binary evaluates `roundss …, 9` (0x524dc8, round-down) + `cvttss2si`
/// (0x524dd1).  This is round-half-up quantisation; it differs from a
/// round-to-nearest evaluation at the `.5` ties (verified against the binary:
/// `cos·128 = 1.0` → 1, `1.01` → 1).
///
/// @param cos_value `dot(start, end) / r²` for the chunk (the chord cosine).
/// @returns Table index clamped to `[0, 128]` (negative inputs clamp to 128).
int CArcLambdaIndex(float cos_value);

/// AGM `CArcGenerator` (0x5243a0 family): centre + radius + the emitted cubic
/// control points.
///
/// Binary layout: `+0x00` centre (two floats), `+0x08` radius, `+0x10` point
/// counter, `+0x18` point array `(c1, c2, end)` per cubic.  The port stores an
/// absolute `std::vector<AimPoint>` of `3 * cubics` points.
struct CArcGenerator {
  AimPoint centre = {};          ///< Arc centre (+0x00, `mid(a, c)`).
  float radius = 0.0f;           ///< Arc radius (+0x08).
  std::vector<AimPoint> points;  ///< (c1, c2, end) per emitted cubic.

  /// `CArcGenerator(AGMXYPoint const&, … , float)` (0x5243a0): centre = `mid(a,
  /// c)`; radius `r`; then a clockwise arc from `b` to `d`.
  CArcGenerator() = default;
  CArcGenerator(const AimPoint& a, const AimPoint& b, const AimPoint& c,
                const AimPoint& d, float r);

  /// `addCWArc(AGMXYPoint const&, AGMXYPoint const&, AGMXYPoint const&,
  /// AGMXYPoint const&)` (0x524d90): appends one clockwise cubic from @p b to
  /// @p d, with the start tangent taken from `b - a` and the end tangent from
  /// `d - c`, and the control factor indexed by `dot(b, d) / radius²`.
  void addCWArc(const AimPoint& a, const AimPoint& b, const AimPoint& c,
                const AimPoint& d);

  /// Quadrant split of the arc about #centre from @p start to @p end: the
  /// sweep is divided at every exact 90° quadrant boundary it crosses and one
  /// `addCWArc` cubic is appended per sub-arc.  The split points are the axis
  /// points `radius·(±1,0)`, `radius·(0,±1)` (no atan2/cos/sin); a boundary is
  /// inserted only when it lies strictly between the endpoints, so a 90° arc
  /// whose endpoints are on boundaries is one cubic, a half turn two, three
  /// quarters three, and a full turn four.
  ///
  /// @param start     Absolute arc start point.
  /// @param end       Absolute arc end point (`start == end` = full circle).
  /// @param clockwise Sweep direction; `false` emits counter-clockwise cubics.
  /// @returns Number of cubics emitted.
  int AddArc(const AimPoint& start, const AimPoint& end, bool clockwise);

  /// `GetCWQuadrant(float, float)` (0x524f60): clockwise quadrant index 1..4
  /// for a direction vector (`+x`=1, `+y`=4, `-x`=3, `-y`=2).
  static int GetCWQuadrant(float x, float y);

  /// `GetNumCWSpannedQuandrants(AGMXYPoint const&, AGMXYPoint const&)`
  /// (0x524d10): number of clockwise quadrant cells from @p p to @p q, from the
  /// signs of `cross(p,q)` and `dot(p,q)` (binary form; 1..4).
  static int GetNumCWSpannedQuandrants(const AimPoint& p, const AimPoint& q);

  /// `FindArcMidpoint(AGMXYPoint const&, AGMXYPoint const&) const` (0x524e50):
  /// the clockwise arc midpoint direction (relative to the centre) scaled to
  /// #radius, from the cross/dot signs (no atan2).
  AimPoint FindArcMidpoint(const AimPoint& p, const AimPoint& q) const;
};

}  // namespace pdf_flatten

#endif  // PDF_FLATTEN_STROKE_HPP_
