// AGM PathStroker subsystem port — ThickContourStroker + join/cap builders.
//
// Faithful float32 port of `ThickContourStroker` from
// libDL210AGM.so.21.0.0.1 (callas PDF Engine 17.1.692).  Every function cites
// the binary virtual address; `objdump`/`nm` addresses equal the file virtual
// addresses (no 0x100000 bias — that bias applies only to Ghidra/REA).
//
// Container mapping.  The binary emits into `CStrokePath` (a `BIB_T_MT::
// CAIMBezierPath`): a flat op array (+0x328 write / +0x340 base) of 0=move,
// 1=line, 2=cubic, 3=close, and a flat AGMXYPoint point array (+0x320 write /
// +0x338 base).  This port replaces those MSVC container internals with the
// smallest local equivalent: `StrokePath` — one continuous subpath of
// `StrokeSeg` records (kind + up to three float32 points) plus the current
// point and the subpath start used to close the outline.  The `CStrokePath`
// "current point" is `StrokePath::current`; its "last op" is
// `StrokePath::last_op()`; the closing-line target `points_base[index]` is
// `StrokePath::subpath_start`.  No MSVC buffer/realloc semantics are modelled.
//
// All arithmetic is float32 with the binary's operand order.  Round caps, round
// joins and the degenerate dot now route through the faithful `CArcGenerator`
// port in `stroke.*` (`addCWArc` 0x524d90 / constructor 0x5243a0); that port
// reproduces the binary's `FE_TONEAREST` + `roundss …, 9` λ-table indexing, so
// no double-valued arc step remains.  The `addJoin` interior test is the one
// step the binary performs after `cvtss2sd`.  The `(-T.y, T.x) * halfwidth /
// |T|` perpendicular convention from `OffsetComputerLoop::getOffsetVector` is
// reused unchanged.

#ifndef PDF_FLATTEN_THICK_STROKER_HPP_
#define PDF_FLATTEN_THICK_STROKER_HPP_

#include "offset_computer.hpp"
#include "path_stroker.hpp"

#include <cstdint>
#include <vector>

namespace pdf_flatten {

/// One emitted stroke-outline record.  Mirrors `CStrokePath`'s op stream:
/// `kind == 0` move-to (p0), `kind == 1` line-to (p0), `kind == 2` cubic
/// (p0 = first control, p1 = second control, p2 = end point), `kind == 3`
/// close.
struct StrokeSeg {
  int kind = 0;       ///< 0 move, 1 line, 2 cubic, 3 close.
  AimPoint p0 = {};   ///< Move/line target or first cubic control.
  AimPoint p1 = {};   ///< Second cubic control.
  AimPoint p2 = {};   ///< Cubic end point.
};

/// `CStrokePath` local equivalent: the emitted op/point stream plus the
/// current point, subpath start and last-op access the stroker needs.
struct StrokePath {
  std::vector<StrokeSeg> segs;  ///< Op stream (one continuous outline).
  AimPoint current = {};        ///< Binary `CStrokePath` current point.
  AimPoint subpath_start = {};  ///< Point of the most recent move-to.
  bool has_current = false;     ///< Whether a point has been emitted.

  /// Appends a move-to and updates the current point / subpath start.
  ///
  /// @param p Target point.
  void MoveTo(const AimPoint& p);

  /// Appends a line-to and updates the current point.
  ///
  /// @param p Target point.
  void LineTo(const AimPoint& p);

  /// Appends a cubic and updates the current point.
  ///
  /// @param c1 First control point.
  /// @param c2 Second control point.
  /// @param p  End point.
  void CurveTo(const AimPoint& c1, const AimPoint& c2, const AimPoint& p);

  /// Appends a close op (does not move the current point).
  void Close();

  /// Overwrites the end point of the last move/line/cubic record (the binary's
  /// `points[index] = ...` edit used by the square-cap builder).
  ///
  /// @param p Replacement end point.
  void OverwriteLastPoint(const AimPoint& p);

  /// @returns The kind of the last record, or -1 when empty.
  int last_op() const;

  /// @returns true when the last record is a close op.
  bool last_is_close() const;
};

/// Inputs to `ThickContourStroker::ThickContourStroker(PathStrokerParams const&)`
/// (0x51fa40).  The repo has no `PathStrokerParams`; the fields this stroker
/// reads are carried explicitly.  The binary layout the constructor copies:
///
///   +0x1c/+0x20 start/end cap       -> `start_cap` / `end_cap`
///   +0x24       join type           -> `join_type`
///   +0x28       miter limit         -> `miter_limit`
///   +0x30       flag pointer        -> `offset_flag` (`!= 0`)
///   +0x58       interp samples      -> `interp_samples`
///   +0x80       byte flag           -> `flag80`
///   +0x84       stroke width        -> `stroke_width_user` (halfwidth = *0.5)
///
/// `user_space_precision` is the value `PathStrokerParams::GetUserSpacePrecision`
/// (AGM 0x6278a0) returns for the caller's stroke matrix; this port takes it
/// precomputed because it has no matrix.
struct ThickStrokerParams {
  float stroke_width_user = 1.0f;    ///< PathStrokerParams +0x84.
  float user_space_precision = 0.25f;///< GetUserSpacePrecision() result.
  uint64_t interp_samples = 0;       ///< PathStrokerParams +0x58.
  bool offset_flag = false;          ///< PathStrokerParams +0x30 != 0.
  bool flag80 = false;               ///< PathStrokerParams +0x80.
  int start_cap = 0;                 ///< PathStrokerParams +0x1c (AIMLineCapType).
  int end_cap = 0;                   ///< PathStrokerParams +0x20.
  int join_type = 0;                 ///< PathStrokerParams +0x24: 0 miter, 1 round, 2 bevel.
  float miter_limit = 10.0f;         ///< PathStrokerParams +0x28.
};

/// `ThickContourStroker` (object layout, size 0x58 used here).
///
/// Binary field map:
///   +0x08 start cap, +0x0c end cap, +0x10 join type, +0x14 miter limit,
///   +0x18 output point counter, +0x20 last written offset point,
///   +0x28 last on-curve point, +0x30 need-join flag, +0x31 new-offset flag,
///   +0x32 byte flag (PathStrokerParams +0x80), +0x34 tolerance,
///   +0x38 `OffsetComputerParams` (halfwidth, halfwidth², precision,
///   interp samples, threshold, flag).
///
/// The public methods mirror the binary's member functions so tests can drive
/// the join/cap builders directly.  A caller builds a `Contour` (see
/// `ContourGenerator`), fills `ThickStrokerParams`, and calls `GenerateStroke`.
class ThickContourStroker {
 public:
  /// `OffsetStartType` (binary enum passed to `addOffsetCurve`): 0 = move-to
  /// the first offset point, 1 = line-to it, 2 = leave the path untouched.
  enum OffsetStartType { kMoveTo = 0, kLineTo = 1, kNone = 2 };

  /// `ThickContourStroker::ThickContourStroker(PathStrokerParams const&)`
  /// (0x51fa40).
  ///
  /// Copies the cap/join/miter parameters, zeroes the output state, builds the
  /// `OffsetComputerParams` sub-object, and precomputes
  /// `tolerance = 2·precision² − 4·halfwidth·precision + halfwidth²`
  /// (0x51fa9a–0x51fabc, constant −4.0 @0x640700).
  ///
  /// @param params Stroke parameters.
  explicit ThickContourStroker(const ThickStrokerParams& params);

  /// Trivial destructor (`~ThickContourStroker` 0x522810 is `ret`).
  ~ThickContourStroker() = default;

  /// `GenerateOffset(Contour const&, CStrokePath&, bool, bool)` (0x51fad0).
  ///
  /// Fast-paths a single non-Bezier segment with equal caps through
  /// `QuickOffsetLine`; otherwise resets the join state and runs
  /// `addOffsetCurve`, then closes the path back to the start (the binary's
  /// `points_base[index]` edit + close op 3) when the contour is closed.
  ///
  /// @param contour Source contour.
  /// @param path    Receives the offset outline.
  /// @param param_4 Binary's 3rd bool (passed inverted to `addOffsetCurve`).
  /// @param param_5 Binary's 4th bool (selects forward/reversed quick line).
  void GenerateOffset(const Contour& contour, StrokePath* path, bool param_4,
                      bool param_5) const;

  /// `QuickOffsetLine(ContourSegment const&, float const&, CStrokePath&)`
  /// (0x51fc00): the two-point offset line `P(t_start)`→`P(t_end)` on the
  /// `(-T.y, T.x)` side scaled by halfwidth, with the binary's axis-aligned
  /// degenerate handling.  Emits move + line and returns 1, or 0 for a
  /// zero-length line.
  ///
  /// @param seg       Source line segment.
  /// @param halfwidth Half stroke width.
  /// @param path      Receives move/line.
  /// @return 1 when emitted, 0 for a degenerate line.
  int QuickOffsetLine(const ContourSegment& seg, const float& halfwidth,
                      StrokePath* path) const;

  /// `addOffsetCurve(Contour const&, CStrokePath&, bool, OffsetStartType,
  /// bool)` (0x51fdc0).
  ///
  /// Iterates the contour's segments (reversed when @p reversed), runs an
  /// `OffsetComputerLoop` per segment, calls `addJoin` between pieces, emits
  /// each offset piece (line or cubic + intersection trim), and — for an open
  /// contour — appends the trail cap.  When @p emit_start_join is true it takes
  /// the binary's "single start piece + join" path (used to close an open
  /// outline back onto its first side).
  ///
  /// @param contour         Source contour.
  /// @param path            Receives the outline.
  /// @param reversed        Traverse segments backwards and reverse each.
  /// @param start_type      How to begin (@ref OffsetStartType).
  /// @param emit_start_join Binary `param_6`; selects the single-start loop.
  /// @return true when at least one point was emitted.
  bool addOffsetCurve(const Contour& contour, StrokePath* path, bool reversed,
                      OffsetStartType start_type, bool emit_start_join);

  /// `GenerateStroke(Contour const&, CStrokePath&)` (0x520670).
  ///
  /// Single-line fast path (`QuickStrokeLine`), else closed/open two-sided
  /// generation with the appropriate `addOffsetCurve` calls, closing the loop
  /// and falling back to `handleNoOffsetContour` for degenerate contours.
  ///
  /// @param contour Source contour.
  /// @param path    Receives the closed stroke outline.
  void GenerateStroke(const Contour& contour, StrokePath* path);

  /// `QuickStrokeLine(ContourSegment const&, float const&, AIMLineCapType,
  /// CStrokePath&)` (0x5209e0): emits a single segment's stroked rectangle with
  /// the given cap type (butt 0 → 4 corners, round 1 → two `getHalfCircle`
  /// caps, square 2/0x100 → extended caps).
  ///
  /// @param seg       Source line.
  /// @param halfwidth Half stroke width.
  /// @param cap       Cap type.
  /// @param path      Receives the outline.
  /// @return 1 on success, 0 when the segment is degenerate (dot).
  int QuickStrokeLine(const ContourSegment& seg, const float& halfwidth,
                      int cap, StrokePath* path) const;

  /// `handleNoOffsetContour(AGMXYPoint const&, float const&, AIMLineCapType,
  /// CStrokePath&)` (0x521240): for a zero-length contour with round caps,
  /// emits a full circle (two `CArcGenerator` semicircles) at @p point.
  ///
  /// @param point     Dot centre.
  /// @param halfwidth Half stroke width.
  /// @param cap       Cap type (only 1 emits).
  /// @param path      Receives the circle.
  void handleNoOffsetContour(const AimPoint& point, const float& halfwidth,
                             int cap, StrokePath* path) const;

  /// `getHalfCircle(AGMXYPoint*, AGMXYPoint const&, AGMXYPoint const&)`
  /// (0x521490): writes six control points (two cubic Beziers) for the half
  /// circle of radius |dir| centred at @p center, starting at center+dir.
  /// The binary's fixed `gHalfCircle` kappa (±0.5522848 = `gLambdaTable[0]`) is
  /// exactly one `CArcGenerator` semicircle, so this delegates to the port.
  ///
  /// @param out    Receives points[0..5].
  /// @param center Apex (arc centre).
  /// @param dir    Half-diameter vector (start = centre + dir).
  static void getHalfCircle(AimPoint out[6], const AimPoint& center,
                            const AimPoint& dir);

  /// `addJoin(CStrokePath&, OffsetComputerLoop const&, bool)` (0x521630):
  /// joins the previously emitted offset piece (state +0x20/+0x28) to the
  /// current loop piece (loop.off[0]) using an interior join, miter, round or
  /// plain line depending on geometry and join type.
  ///
  /// @param path  Receives join geometry.
  /// @param loop  Current offset loop (piece at `off[0]`).
  /// @param param3 Binary's bool (forwarded to the join builders).
  void addJoin(StrokePath* path, const OffsetComputerLoop& loop, bool param3);

  /// `addCap(CStrokePath&, bool)` (0x521960): appends the trail cap for the
  /// side selected by @p reversed (false → end cap, true → start cap).  Butt
  /// 0 mirrors the last offset point across the on-curve point; round 1 uses
  /// `getHalfCircle`; square 2/0x100 extrudes the end.
  ///
  /// @param path     Receives the cap.
  /// @param reversed Side selector (`OffsetComputerLoop::reversed`).
  void addCap(StrokePath* path, bool reversed);

  /// `addInteriorJoin(CStrokePath&, AGMXYPoint const&, AGMXYPoint const&,
  /// AGMXYPoint const&, OffsetComputerLoop const&, bool)` (0x521dc0): trims the
  /// previous line to its intersection with the new piece and emits the
  /// interior (overlap) join.
  ///
  /// @param path   Receives join geometry.
  /// @param p2     Previous on-curve point.
  /// @param p3     Previous written offset point.
  /// @param p4     New on-curve point.
  /// @param loop   Current offset loop.
  /// @param param6 Binary's bool.
  void addInteriorJoin(StrokePath* path, const AimPoint& p2, const AimPoint& p3,
                       const AimPoint& p4, const OffsetComputerLoop& loop,
                       bool param6);

  /// `addMiterJoin(CStrokePath&, AGMXYPoint const&, AGMXYPoint const&,
  /// AGMXYPoint const&, AGMXYPoint const&, OffsetComputerLoop const&, bool)`
  /// (0x522020): intersects the two offset edge tangents; when the miter
  /// length is within `halfwidth·miter_limit` draws the tip, else falls back to
  /// the bevel chord.
  ///
  /// @param path   Receives join geometry.
  /// @param p2     Previous on-curve point.
  /// @param p3     Previous written offset point.
  /// @param p4     New on-curve point.
  /// @param p5     New written offset point (loop.off[0]).
  /// @param loop   Current offset loop.
  /// @param param7 Binary's bool.
  void addMiterJoin(StrokePath* path, const AimPoint& p2, const AimPoint& p3,
                    const AimPoint& p4, const AimPoint& p5,
                    const OffsetComputerLoop& loop, bool param7);

  /// `addRoundJoin(CStrokePath&, AGMXYPoint const&, AGMXYPoint const&,
  /// AGMXYPoint const&, AGMXYPoint const&)` (0x5223d0): emits a circular arc of
  /// radius `halfwidth` about the vertex, with the flag-0x32 near-straight
  /// short-circuit and the flag-0x32==1 double-arc re-emission.
  ///
  /// @param path Receives join geometry.
  /// @param p2   Previous on-curve point.
  /// @param p3   Previous written offset point.
  /// @param p4   New on-curve point.
  /// @param p5   New written offset point (loop.off[0]).
  void addRoundJoin(StrokePath* path, const AimPoint& p2, const AimPoint& p3,
                    const AimPoint& p4, const AimPoint& p5);

  /// `addBevelJoin(CStrokePath&, AGMXYPoint const&, AGMXYPoint const&)`
  /// (0x522730): appends a single line-to @p p3 and updates the join state.
  ///
  /// @param path Receives the bevel edge.
  /// @param p2   Previous on-curve point (stored as +0x28).
  /// @param p3   New offset point (drawn, stored as +0x20).
  void addBevelJoin(StrokePath* path, const AimPoint& p2, const AimPoint& p3);

 private:
  int start_cap_ = 0;             ///< +0x08.
  int end_cap_ = 0;               ///< +0x0c.
  int join_type_ = 0;             ///< +0x10.
  float miter_limit_ = 10.0f;     ///< +0x14.
  uint64_t count_ = 0;            ///< +0x18.
  AimPoint last_offset_ = {};     ///< +0x20.
  AimPoint last_oncurve_ = {};    ///< +0x28.
  bool need_join_ = false;        ///< +0x30.
  bool new_offset_ = false;       ///< +0x31.
  bool flag80_ = false;           ///< +0x32.
  float tolerance_ = 0.0f;        ///< +0x34.
  OffsetComputerParams offset_;   ///< +0x38.
};

}  // namespace pdf_flatten

#endif  // PDF_FLATTEN_THICK_STROKER_HPP_
