// AGM ThickContourStroker port.  See thick_stroker.hpp for the container
// mapping and object layout.  All addresses are file virtual addresses.

#include "thick_stroker.hpp"
#include "stroke.hpp"

#include <algorithm>
#include <cmath>
#include <stdexcept>
#include <vector>

namespace pdf_flatten {
namespace {

constexpr float kFloatEps = 1.1920929e-07f;  ///< FLT_EPSILON @0x64055c.

/// @param p Point.
/// @param q Point.
/// @returns A + B coordinate-wise.
inline AimPoint Add(const AimPoint& a, const AimPoint& b) {
  return AimPoint{a.x + b.x, a.y + b.y};
}

/// @param a Point.
/// @param b Point.
/// @returns a == b in both coordinates (NaN-safe like the binary `ucomiss`).
inline bool Equal(const AimPoint& a, const AimPoint& b) {
  return a.x == b.x && a.y == b.y;
}

/// Binary `ContourSegment` virtual `GetPointAtParam` (slot +0x10): line or
/// cubic evaluation depending on the segment's Bezier flag.
///
/// @param seg Segment.
/// @param t   Parameter.
/// @returns Point at parameter.
AimPoint SegPointAtParam(const ContourSegment& seg, float t) {
  return seg.IsBezier() ? seg.BezGetPointAtParam(t) : seg.LineGetPointAtParam(t);
}

/// Binary `ContourSegment` virtual (slot +0x20): whether the segment is
/// degenerate (line endpoints equal / all four cubic control points equal).
///
/// @param seg Segment.
/// @returns true when degenerate.
bool SegIsDegenerate(const ContourSegment& seg) {
  return seg.IsBezier() ? seg.BezIsDegenerate() : seg.LineIsDegenerate();
}

/// `ComputeLineIntersection` (0x528570): ray/ray intersection of
/// `a + t·(b−a)` with `c + u·(d−c)`.  Mirrors the binary's two parameter signs
/// (`t = h/(h−i)`, `u = e18/(e18−e19b)`, both must be >= 0) and `a + t·(b−a)`.
///
/// @param out Receives the intersection.
/// @param a   Line 1 start.
/// @param b   Line 1 direction point.
/// @param c   Line 2 start.
/// @param d   Line 2 direction point.
/// @returns true on a forward intersection.
bool ComputeLineIntersection(AimPoint* out, const AimPoint& a, const AimPoint& b,
                             const AimPoint& c, const AimPoint& d) {
  if (a.x == c.x && a.y == c.y && b.x == d.x && b.y == d.y) return false;
  const float dabx = b.x - a.x;
  const float daby = b.y - a.y;
  const float cross = a.y * dabx - a.x * daby;                    // fVar11
  const float e18 = (dabx * c.y - c.x * daby) - cross;            // fVar18
  const float e19 = (dabx * d.y - daby * d.x) - cross;            // fVar19b
  if (e18 == e19) return false;
  const float ex = d.x - c.x;
  const float ey = d.y - c.y;
  const float g = c.y * ex - c.x * ey;                            // xmm3
  const float h = (a.y * ex - a.x * ey) - g;                      // xmm1
  const float i = (b.y * ex - b.x * ey) - g;                      // xmm7
  if (h == i) return false;
  const float t = h / (h - i);
  const float u = e18 / (e18 - e19);
  if (t < 0.0f || u < 0.0f) return false;
  *out = AimPoint{a.x + dabx * t, a.y + daby * t};
  return true;
}

/// `ComputeLineSegmentIntersection` (0x528410): segment/segment intersection
/// with the binary's endpoint-touch relaxation (`param_6`).
///
/// @param out     Receives the intersection.
/// @param a       Segment 1 start.
/// @param b       Segment 1 end.
/// @param c       Segment 2 start.
/// @param d       Segment 2 end.
/// @param relaxed Accept a degenerate first parameter when `e12 == 0`.
/// @returns true on intersection.
bool ComputeLineSegmentIntersection(AimPoint* out, const AimPoint& a,
                                    const AimPoint& b, const AimPoint& c,
                                    const AimPoint& d, bool relaxed) {
  if (a.x == c.x && a.y == c.y && b.x == d.x && b.y == d.y) return false;
  const float abx = b.x - a.x;
  const float aby = b.y - a.y;
  const float cross = a.y * abx - a.x * aby;
  const float e12 = (abx * c.y - c.x * aby) - cross;
  const float e13 = (abx * d.y - aby * d.x) - cross;
  if ((e12 < 0.0f) == (e13 < 0.0f)) {
    if (e12 != 0.0f) return false;
    if (e12 != e12) return false;  // NaN
    if (!relaxed) return false;
    if (e13 <= 0.0f) return false;
  }
  const float ex = d.x - c.x;
  const float ey = d.y - c.y;
  const float g = c.y * ex - c.x * ey;
  const float h = (a.y * ex - a.x * ey) - g;
  const float i = (b.y * ex - b.x * ey) - g;
  if (h == i || (i < 0.0f) == (h < 0.0f)) return false;
  const float t = h / (h - i);
  *out = AimPoint{a.x + abx * t, a.y + aby * t};
  return true;
}

/// Emits one `CArcGenerator` arc (AGM 0x5243a0) as `CurveTo` records.
///
/// The generator is fed the five values the binary's constructor (0x5243a0)
/// takes: the two diameter endpoints @p a / @p c (centre = their midpoint), the
/// arc start @p b and end @p d, and the radius @p r.  The stroker always uses
/// `a == c == centre` and `r == halfwidth`, so each call is a clockwise sweep
/// from @p b to @p d split into `ceil(sweep / 90°)` `addCWArc` cubics.
///
/// @param path Receives the cubic control points.
/// @param a    Diameter endpoint 1 = centre.
/// @param b    Arc start point.
/// @param c    Diameter endpoint 2 = centre.
/// @param d    Arc end point.
/// @param r    Arc radius (halfwidth).
void EmitArc(StrokePath* path, const AimPoint& a, const AimPoint& b,
             const AimPoint& c, const AimPoint& d, float r) {
  CArcGenerator gen(a, b, c, d, r);
  for (size_t i = 0; i + 2 < gen.points.size(); i += 3) {
    path->CurveTo(gen.points[i], gen.points[i + 1], gen.points[i + 2]);
  }
}

}  // namespace

// ---------------------------------------------------------------------------
// StrokePath
// ---------------------------------------------------------------------------

void StrokePath::MoveTo(const AimPoint& p) {
  StrokeSeg s;
  s.kind = 0;
  s.p0 = p;
  segs.push_back(s);
  current = p;
  subpath_start = p;
  has_current = true;
}

void StrokePath::LineTo(const AimPoint& p) {
  StrokeSeg s;
  s.kind = 1;
  s.p0 = p;
  segs.push_back(s);
  current = p;
  has_current = true;
}

void StrokePath::CurveTo(const AimPoint& c1, const AimPoint& c2,
                         const AimPoint& p) {
  StrokeSeg s;
  s.kind = 2;
  s.p0 = c1;
  s.p1 = c2;
  s.p2 = p;
  segs.push_back(s);
  current = p;
  has_current = true;
}

void StrokePath::Close() {
  StrokeSeg s;
  s.kind = 3;
  segs.push_back(s);
}

void StrokePath::OverwriteLastPoint(const AimPoint& p) {
  for (auto it = segs.rbegin(); it != segs.rend(); ++it) {
    if (it->kind == 0 || it->kind == 1) {
      it->p0 = p;
      current = p;
      return;
    }
    if (it->kind == 2) {
      it->p2 = p;
      current = p;
      return;
    }
  }
}

int StrokePath::last_op() const {
  return segs.empty() ? -1 : segs.back().kind;
}

bool StrokePath::last_is_close() const { return !segs.empty() && segs.back().kind == 3; }

// ---------------------------------------------------------------------------
// ThickContourStroker constructor
// ---------------------------------------------------------------------------

ThickContourStroker::ThickContourStroker(const ThickStrokerParams& params) {
  start_cap_ = params.start_cap;                       // 0x51fa54 (params+0x1c)
  end_cap_ = params.end_cap;                          // params+0x20
  join_type_ = params.join_type;                      // 0x51fa5c (params+0x24)
  miter_limit_ = params.miter_limit;                  // 0x51fa62 (params+0x28)
  count_ = 0;                                         // 0x51fa70..0x51fa77
  last_offset_ = AimPoint{0.0f, 0.0f};
  last_oncurve_ = AimPoint{0.0f, 0.0f};
  need_join_ = false;
  new_offset_ = false;
  flag80_ = params.flag80;                            // 0x51fa7f (params+0x80)
  offset_ = OffsetComputerParams(params.stroke_width_user,
                                 params.user_space_precision,
                                 params.interp_samples, params.offset_flag);
  // 0x51fa9a–0x51fabc: 2·precision² − 4·halfwidth·precision + halfwidth².
  const float prec = offset_.precision;
  const float hw = offset_.halfwidth;
  const float hw2 = offset_.halfwidth_sq;
  const float t1 = hw * prec * -4.0f;                  // -4.0 @0x640700
  tolerance_ = prec * prec + prec * prec + (t1 + hw2);
}

// ---------------------------------------------------------------------------
// getHalfCircle
// ---------------------------------------------------------------------------

void ThickContourStroker::getHalfCircle(AimPoint out[6], const AimPoint& center,
                                        const AimPoint& dir) {
  // 0x521490.  The binary does NOT call `CArcGenerator` here: it applies a fixed
  // two-quarter template `gHalfCircle` (kappa = gLambdaTable[0] = 0.5522848 to
  // the `dir` basis).  Start = centre + dir, end = centre - dir, sweeping
  // clockwise through the midpoint M = centre + perp_cw(dir) = (dir.y, -dir.x),
  // so every direction yields exactly TWO quarter cubics (matching the fixed
  // 6-point output).  u = dir, v = perp_cw(dir).
  if (!(dir.x * dir.x + dir.y * dir.y > 0.0f)) {
    for (int i = 0; i < 6; ++i) out[i] = center;
    return;
  }
  const AimPoint u = dir;
  const AimPoint v{dir.y, -dir.x};            // perp_cw(dir)
  const float lambda = CArcLambda(0);         // gLambdaTable[0]
  const AimPoint S{center.x + u.x, center.y + u.y};
  const AimPoint M{center.x + v.x, center.y + v.y};
  const AimPoint E{center.x - u.x, center.y - u.y};
  // Quarter 1: S -> M.  c1 = S + λ·perp_cw(u) = S + λ·v,
  //                     c2 = M + λ·perp_ccw(v) = M + λ·u.
  out[0] = AimPoint{S.x + lambda * v.x, S.y + lambda * v.y};
  out[1] = AimPoint{M.x + lambda * u.x, M.y + lambda * u.y};
  out[2] = M;
  // Quarter 2: M -> E.  c1 = M + λ·perp_cw(v) = M - λ·u,
  //                     c2 = E + λ·perp_ccw(-u) = E + λ·v.
  out[3] = AimPoint{M.x - lambda * u.x, M.y - lambda * u.y};
  out[4] = AimPoint{E.x + lambda * v.x, E.y + lambda * v.y};
  out[5] = E;
}

// ---------------------------------------------------------------------------
// QuickOffsetLine
// ---------------------------------------------------------------------------

int ThickContourStroker::QuickOffsetLine(const ContourSegment& seg,
                                         const float& halfwidth,
                                         StrokePath* path) const {
  const AimPoint ps = SegPointAtParam(seg, seg.t_start);  // 0x51fc12
  const AimPoint pe = SegPointAtParam(seg, seg.t_end);    // 0x51fc39
  const AimPoint p1 = SegPointAtParam(seg, 1.0f);         // 0x51fc61
  const AimPoint p0 = SegPointAtParam(seg, 0.0f);         // 0x51fc86
  const float dx = p1.x - p0.x;
  const float dy = p1.y - p0.y;
  float ox = 0.0f, oy = 0.0f;
  if (dx != 0.0f) {
    if (dy != 0.0f) {
      const float f = halfwidth / std::sqrt(dx * dx + dy * dy);
      ox = dx * f;
      oy = dy * f;
    } else {
      // Axis-aligned horizontal: (sign(dx) * halfwidth, 0) (0x51fcf0..0x51fd11).
      ox = (dx > 0.0f) ? halfwidth : -halfwidth;
      oy = 0.0f;
    }
  } else {
    if (dy == 0.0f) return 1;  // degenerate: nothing emitted.
    // Axis-aligned vertical: (0, sign(dy) * halfwidth) (0x51fcca..0x51fce3).
    oy = (dy > 0.0f) ? halfwidth : -halfwidth;
    ox = 0.0f;
  }
  path->MoveTo(AimPoint{ps.x - oy, ps.y + ox});
  path->LineTo(AimPoint{pe.x - oy, pe.y + ox});
  return 1;
}

// ---------------------------------------------------------------------------
// QuickStrokeLine
// ---------------------------------------------------------------------------

int ThickContourStroker::QuickStrokeLine(const ContourSegment& seg,
                                         const float& halfwidth, int cap,
                                         StrokePath* path) const {
  const AimPoint ps = SegPointAtParam(seg, seg.t_start);  // uVar10
  const AimPoint pe = SegPointAtParam(seg, seg.t_end);    // uVar11
  const AimPoint p1 = SegPointAtParam(seg, 1.0f);         // uVar12
  const AimPoint p0 = SegPointAtParam(seg, 0.0f);         // uVar13
  const float dx = p1.x - p0.x;
  const float dy = p1.y - p0.y;
  float ox = 0.0f, oy = 0.0f;
  if (dx != 0.0f) {
    if (dy != 0.0f) {
      const float f = halfwidth / std::sqrt(dx * dx + dy * dy);
      ox = dx * f;
      oy = dy * f;
    } else {
      ox = (dx > 0.0f) ? halfwidth : -halfwidth;
      oy = 0.0f;
    }
  } else {
    if (dy == 0.0f) {
      // Zero-length line: dot handling (0x520a90 tail) -> handleNoOffsetContour.
      AimPoint pt{p0.x, p0.y};
      const float hw = halfwidth;
      handleNoOffsetContour(pt, hw, cap, path);
      return 1;
    }
    oy = (dy > 0.0f) ? halfwidth : -halfwidth;
    ox = 0.0f;
  }
  // local_70 = +perp = (-off.y, off.x); local_78 = -perp = (off.y, -off.x).
  const AimPoint dir_plus_perp{-oy, ox};   // local_70
  const AimPoint dir_minus_perp{oy, -ox};  // local_78

  // ps + perp, pe + perp on the first side.
  const AimPoint ps_p{ps.x - oy, ps.y + ox};
  const AimPoint pe_p{pe.x - oy, pe.y + ox};
  const AimPoint pe_m{pe.x + oy, pe.y - ox};
  const AimPoint ps_m{ps.x + oy, ps.y - ox};

  switch (cap) {
    case 0:  // butt
      path->MoveTo(ps_p);
      path->LineTo(pe_p);
      path->LineTo(pe_m);
      path->LineTo(ps_m);
      return 1;
    case 1: {  // round
      path->MoveTo(ps_p);
      path->LineTo(pe_p);
      AimPoint hc[6];
      getHalfCircle(hc, pe, dir_plus_perp);
      path->CurveTo(hc[0], hc[1], hc[2]);
      path->CurveTo(hc[3], hc[4], hc[5]);
      // Binary lines to ps_m (start of the near cap), forming the base edge.
      path->LineTo(ps_m);
      getHalfCircle(hc, ps, dir_minus_perp);
      path->CurveTo(hc[0], hc[1], hc[2]);
      path->CurveTo(hc[3], hc[4], hc[5]);
      return 1;
    }
    case 2:    // square (variant A)
    case 0x100:  // square (variant B)
      // Extend each side's offset corners by halfwidth along the segment
      // direction (ox,oy == unit_direction * halfwidth), giving the
      // halfwidth-extended rectangle (SDK 0x5209e0 square cap).
      path->MoveTo(AimPoint{ps_p.x - ox, ps_p.y - oy});
      path->LineTo(AimPoint{pe_p.x + ox, pe_p.y + oy});
      path->LineTo(AimPoint{pe_m.x + ox, pe_m.y + oy});
      path->LineTo(AimPoint{ps_m.x - ox, ps_m.y - oy});
      return 1;
    default:
      return 0;
  }
}

// ---------------------------------------------------------------------------
// handleNoOffsetContour
// ---------------------------------------------------------------------------

void ThickContourStroker::handleNoOffsetContour(const AimPoint& point,
                                                const float& halfwidth, int cap,
                                                StrokePath* path) const {
  if (cap != 1) return;  // only round produces a dot (0x521240)
  const AimPoint top{point.x, point.y + halfwidth};
  const AimPoint bot{point.x, point.y - halfwidth};
  path->MoveTo(top);
  // Two CArcGenerator semicircles (0x5212e2 / 0x5213cb), top→bottom then
  // bottom→top, completing the dot circle.
  EmitArc(path, point, top, point, bot, halfwidth);
  EmitArc(path, point, bot, point, top, halfwidth);
}

// ---------------------------------------------------------------------------
// addBevelJoin
// ---------------------------------------------------------------------------

void ThickContourStroker::addBevelJoin(StrokePath* path, const AimPoint& p2,
                                       const AimPoint& p3) {
  // 0x522730: append the chord to p3, then update state.
  path->LineTo(p3);
  ++count_;
  last_oncurve_ = p2;   // +0x28
  last_offset_ = p3;    // +0x20
  need_join_ = false;
  new_offset_ = false;
}

// ---------------------------------------------------------------------------
// addRoundJoin
// ---------------------------------------------------------------------------

void ThickContourStroker::addRoundJoin(StrokePath* path, const AimPoint& p2,
                                       const AimPoint& p3, const AimPoint& p4,
                                       const AimPoint& p5) {
  // 0x5223d0.  Near-straight short-circuit when flag80_ == 0.
  if (!flag80_) {
    const float dot = (p5.y - p4.y) * (p3.y - p2.y) +
                      (p5.x - p4.x) * (p3.x - p2.x);
    if (dot >= tolerance_ && dot != tolerance_) {
      path->LineTo(p5);
      ++count_;
      last_oncurve_ = p4;
      last_offset_ = p5;
      need_join_ = false;
      new_offset_ = false;
      return;
    }
  }
  // 0x5224cc: CArcGenerator(p2, p3, p4, p5, halfwidth), then the flag-0x32
  // double-arc re-emission CArcGenerator(p4, p5, p2, p3, halfwidth) followed by
  // the first arc again (0x52259e / 0x522650).
  CArcGenerator arc(p2, p3, p4, p5, offset_.halfwidth);
  for (size_t i = 0; i + 2 < arc.points.size(); i += 3)
    path->CurveTo(arc.points[i], arc.points[i + 1], arc.points[i + 2]);
  if (flag80_) {
    CArcGenerator arc2(p4, p5, p2, p3, offset_.halfwidth);
    for (size_t i = 0; i + 2 < arc2.points.size(); i += 3)
      path->CurveTo(arc2.points[i], arc2.points[i + 1], arc2.points[i + 2]);
    for (size_t i = 0; i + 2 < arc.points.size(); i += 3)
      path->CurveTo(arc.points[i], arc.points[i + 1], arc.points[i + 2]);
  }
  ++count_;
  last_oncurve_ = p4;
  last_offset_ = p5;
  need_join_ = false;
  new_offset_ = false;
}

// ---------------------------------------------------------------------------
// addMiterJoin
// ---------------------------------------------------------------------------

void ThickContourStroker::addMiterJoin(StrokePath* path, const AimPoint& p2,
                                       const AimPoint& p3, const AimPoint& p4,
                                       const AimPoint& p5,
                                       const OffsetComputerLoop& loop,
                                       bool param7) {
  // 0x522020.
  const float v1x = p3.x - p2.x;
  const float v1y = p3.y - p2.y;
  const float v2x = p5.x - p4.x;
  const float v2y = p5.y - p4.y;
  if (std::fabs(v2y * v1x - v1y * v2x) >= 1.9073486e-06f) {  // 6 @0x64067c
    // 0x5220cf..0x5220e7: l48 = p3 + (v1.y, -v1.x) = p3 - perp_ccw(v1);
    //                    l50 = p5 + (-v2.y, v2.x) = p5 + perp_ccw(v2).
    const AimPoint l48{p3.x + v1y, p3.y - v1x};
    const AimPoint l50{p5.x - v2y, p5.y + v2x};
    AimPoint tip;
    if (ComputeLineIntersection(&tip, p3, l48, p5, l50)) {
      const float dx = tip.x - p4.x;
      const float dy = tip.y - p4.y;
      float dist;
      if (dx != 0.0f || dy != 0.0f)
        dist = std::sqrt(dx * dx + dy * dy);
      else
        dist = std::fabs(dx) + std::fabs(dy);
      const float over = dist - offset_.halfwidth * miter_limit_;
      bool accept;
      if (over <= 0.0f) {
        accept = true;
      } else if (over >= 7.0f) {           // 7.0 @0x6407b4
        accept = (over == 7.0f);
      } else {
        accept = std::fabs(dx) >= 15.0f;   // 15.0 @0x64071c
      }
      if (accept) {
        // Draw to the miter tip (0x5221ba..0x5222d0).  Extend the previous line
        // when possible, else append a fresh line-to.
        AimPoint target{tip.x, tip.y};
        bool extendable = false;
        if (path->segs.size() >= 1 && path->last_op() == 1) {
          // Previous edge from the point before the last line to the last one.
          AimPoint prev{};
          bool have_prev = false;
          // Find the end point of the segment before the last record.
          for (size_t i = path->segs.size(); i-- > 0;) {
            const StrokeSeg& s = path->segs[i];
            if (&s == &path->segs.back()) continue;
            if (s.kind == 0 || s.kind == 1) { prev = s.p0; have_prev = true; break; }
            if (s.kind == 2) { prev = s.p2; have_prev = true; break; }
          }
          if (have_prev) {
            const AimPoint last = path->segs.back().p0;
            const float ex = last.x - prev.x;
            const float ey = last.y - prev.y;
            const float len = (std::fabs(ey) + std::fabs(ex)) * 0.75f;  // 0.75 @0x640628
            if (len > 1.0f) {
              const float d = std::fabs((target.y - last.y) * (ex / len) -
                                        (target.x - last.x) * (ey / len));
              if (d < offset_.precision) {
                path->OverwriteLastPoint(target);
                extendable = true;
              }
            }
          }
        }
        if (!extendable) path->LineTo(target);
        if (param7 && !loop.is_bezier) {
          // state update only
        }
      } else {
        path->LineTo(p5);  // bevel fallback
      }
    } else {
      path->LineTo(p5);
    }
  } else {
    path->LineTo(p5);
  }
  ++count_;
  last_oncurve_ = p4;   // +0x28
  last_offset_ = p5;    // +0x20
  need_join_ = false;
  new_offset_ = false;
}

// ---------------------------------------------------------------------------
// addInteriorJoin
// ---------------------------------------------------------------------------

void ThickContourStroker::addInteriorJoin(StrokePath* path, const AimPoint& p2,
                                          const AimPoint& p3, const AimPoint& p4,
                                          const OffsetComputerLoop& loop,
                                          bool param6) {
  // 0x521dc0.
  if (param6) {
    // Trim the previous line to its intersection with the new piece.
    if (path->last_op() == 1 && !loop.is_bezier && path->segs.size() >= 2) {
      const AimPoint prev1 = path->segs.back().p0;
      const AimPoint prev2 = path->segs[path->segs.size() - 2].p0;
      const AimPoint n0 = Add(loop.off[0], loop.center);
      const AimPoint n1 = Add(loop.off[1], loop.center);
      AimPoint hit;
      if (ComputeLineSegmentIntersection(&hit, prev2, prev1, n0, n1, false)) {
        path->OverwriteLastPoint(hit);
        return;
      }
    }
  }
  path->LineTo(p2);
  if (!Equal(p3, p2)) path->LineTo(p3);
  path->LineTo(p4);
  ++count_;
  last_oncurve_ = p3;   // +0x28
  last_offset_ = p4;    // +0x20
  need_join_ = false;
  new_offset_ = false;
}

// ---------------------------------------------------------------------------
// addJoin
// ---------------------------------------------------------------------------

void ThickContourStroker::addJoin(StrokePath* path,
                                  const OffsetComputerLoop& loop, bool param3) {
  // 0x521630.
  if (count_ == 0) return;
  AimPoint q;
  if (new_offset_) {
    q = Add(loop.piece_p0, loop.center);
  } else {
    q = last_oncurve_;
  }
  const AimPoint s = Add(loop.off[0], loop.center);

  // t = piece_t0 (or 1-t if reversed); need_join from the segment flag bits.
  float t = loop.piece_t0;
  if (loop.reversed) t = 1.0f - t;
  uint32_t mask = 0;
  if (t == 0.0f) mask = 2u;
  else if (t == 1.0f) mask = 4u;
  const bool flag_join = (loop.segment != nullptr) &&
                         ((loop.segment->flags & mask) != 0u);

  // Near-coincident test against the newly emitted offset point `s`
  // (0x5216df..0x521741): 2 * 16 * FLT_EPSILON * |last_offset| per axis, then
  // the L1 distance is compared with `offset_.precision`; a coincident join is
  // skipped entirely when it falls inside the precision floor.
  float ex = std::fabs(last_offset_.x) * kFloatEps * 16.0f;
  bool nearly_equal;
  if (ex + ex < std::fabs(last_offset_.x - s.x)) {
    nearly_equal = false;
  } else {
    ex = std::fabs(last_offset_.y) * kFloatEps * 16.0f;
    if (ex + ex < std::fabs(last_offset_.y - s.y)) {
      nearly_equal = false;
    } else {
      const float l1 = std::fabs(last_offset_.x - s.x) + std::fabs(last_offset_.y - s.y);
      if (l1 <= offset_.precision) return;
      nearly_equal = true;
    }
  }

  // Interior/exterior join test in double (0x52174a..0x521796).
  const float cross = (s.y - q.y) * (last_offset_.x - last_oncurve_.x) -
                      (s.x - q.x) * (last_offset_.y - last_oncurve_.y);
  if (static_cast<double>(cross) >=
      static_cast<double>(offset_.halfwidth_sq) * 0.01) {
    addInteriorJoin(path, last_oncurve_, q, s, loop, param3);
    return;
  }

  int join = 1;  // sentinel -> round when no explicit need
  if (flag_join || need_join_) join = join_type_;
  int choice;
  if (nearly_equal)
    choice = 2;  // coincident: plain line
  else
    choice = join;

  if (choice == 2) {
    path->LineTo(s);
    ++count_;
    last_oncurve_ = q;
    last_offset_ = s;
    need_join_ = false;
    new_offset_ = false;
  } else if (choice == 1) {
    addRoundJoin(path, last_oncurve_, last_offset_, q, s);
  } else if (choice == 0) {
    addMiterJoin(path, last_oncurve_, last_offset_, q, s, loop, param3);
  } else {
    // 0x5218d8: the binary throws CBIBError("invalid line join type").
    throw std::runtime_error("invalid line join type");
  }
}

// ---------------------------------------------------------------------------
// addCap
// ---------------------------------------------------------------------------

void ThickContourStroker::addCap(StrokePath* path, bool reversed) {
  // 0x521960.
  const AimPoint q = last_oncurve_;             // this+0x28
  const AimPoint prev = last_offset_;           // this+0x20
  const float vx = prev.x - q.x;
  const float vy = prev.y - q.y;
  const AimPoint v{vx, vy};                     // local_68 = last offset vector
  const AimPoint mirror{q.x - vx, q.y - vy};    // 2q - prev
  const int cap = reversed ? start_cap_ : end_cap_;
  switch (cap) {
    case 0:  // butt: straight across to the mirrored offset point
      path->LineTo(mirror);
      ++count_;
      last_oncurve_ = q;
      last_offset_ = mirror;
      break;
    case 1: {  // round: half circle about q from prev to mirror
      AimPoint hc[6];
      getHalfCircle(hc, q, v);
      path->CurveTo(hc[0], hc[1], hc[2]);
      path->CurveTo(hc[3], hc[4], hc[5]);
      ++count_;
      last_oncurve_ = q;
      last_offset_ = mirror;
      break;
    }
    case 0x100: {  // square variant B (0x521ac2..0x521b23)
      // q + perp_cw(v), then mirror.
      const AimPoint ext{vy, -vx};
      path->LineTo(AimPoint{q.x + ext.x, q.y + ext.y});
      path->LineTo(mirror);
      ++count_;
      last_oncurve_ = q;
      last_offset_ = mirror;
      break;
    }
    case 2: {  // square (0x521bc7..0x521d62)
      // The binary extrudes from the *previous offset point*, not from q:
      // ext = perp_cw(v) = (v.y, -v.x), prev_ext = prev + ext,
      // mirror = q - v = 2q - prev, mirror_ext = mirror + ext.
      // When the previous op is a line it overwrites that endpoint with
      // prev_ext and appends only mirror_ext; otherwise it appends prev_ext,
      // mirror_ext and mirror.  State always stores last_offset_ = mirror.
      const AimPoint ext{vy, -vx};
      const AimPoint prev_ext{prev.x + ext.x, prev.y + ext.y};
      const AimPoint mirror_ext{mirror.x + ext.x, mirror.y + ext.y};
      if (path->last_op() == 1) {
        path->OverwriteLastPoint(prev_ext);
        path->LineTo(mirror_ext);
      } else {
        path->LineTo(prev_ext);
        path->LineTo(mirror_ext);
        path->LineTo(mirror);
      }
      ++count_;
      last_oncurve_ = q;
      last_offset_ = mirror;
      break;
    }
    default:
      // 0x521b75: the binary throws CBIBError("invalid line cap type").
      throw std::runtime_error("invalid line cap type");
  }
  need_join_ = false;
  new_offset_ = false;
}

// ---------------------------------------------------------------------------
// addOffsetCurve
// ---------------------------------------------------------------------------

bool ThickContourStroker::addOffsetCurve(const Contour& contour,
                                         StrokePath* path, bool reversed,
                                         OffsetStartType start_type,
                                         bool emit_start_join) {
  // 0x51fdc0.
  const size_t n = contour.segments.size();
  if (n == 0) return false;
  const size_t stop = reversed ? 0u : n - 1u;
  size_t i = reversed ? n - 1u : 0u;
  const int step = reversed ? -1 : 1;

  bool first = true;

  if (emit_start_join) {
    // Single start-piece + join path (binary param_6 != 0).
    while (true) {
      const ContourSegment& seg = contour.segments[i];
      if (!SegIsDegenerate(seg)) {
        OffsetComputerLoop loop(offset_, seg, reversed);
        bool got = loop.GetNextOffset();
        if (got) {
          while (!loop.done) {
            new_offset_ = true;
            got = loop.GetNextOffset();
            if (!got) break;
          }
          if (got) {
            if (first) {
              if (start_type == kMoveTo)
                path->MoveTo(Add(loop.off[0], loop.center));
              else if (start_type == kLineTo)
                path->LineTo(Add(loop.off[0], loop.center));
            }
            first = false;
            addJoin(path, loop, false);
            break;  // single piece then finish
          }
        }
      }
      if (i == stop) break;
      i = static_cast<size_t>(static_cast<long>(i) + step);
    }
    // Binary's single-start loop returns without a cap (0x51ffde).
    return count_ != 0;
  }

  // Full generation (binary param_6 == 0).
  while (true) {
    const ContourSegment& seg = contour.segments[i];
    if (!SegIsDegenerate(seg)) {
      OffsetComputerLoop loop(offset_, seg, reversed);
      bool got = loop.GetNextOffset();
      while (got) {
        while (!loop.done) {
          new_offset_ = true;
          got = loop.GetNextOffset();
          if (!got) break;
        }
        if (!got) break;
        if (first) {
          if (start_type == kMoveTo)
            path->MoveTo(Add(loop.off[0], loop.center));
          else if (start_type == kLineTo)
            path->LineTo(Add(loop.off[0], loop.center));
        }
        addJoin(path, loop, true);

        if (loop.is_bezier) {
          // Cubic offset piece: trim against the previous line, then emit.
          const AimPoint pp0 = Add(loop.piece_p0, loop.center);
          const AimPoint o0 = Add(loop.off[0], loop.center);
          const AimPoint pp1 = Add(loop.piece_p1, loop.center);
          const AimPoint o3 = Add(loop.off[3], loop.center);
          AimPoint hit;
          const bool intersect =
              ComputeLineSegmentIntersection(&hit, pp0, o0, pp1, o3, true);
          if (!intersect) {
            path->CurveTo(Add(loop.off[1], loop.center),
                          Add(loop.off[2], loop.center), o3);
          } else {
            path->LineTo(hit);
            path->LineTo(o3);
            path->CurveTo(Add(loop.off[2], loop.center),
                          Add(loop.off[1], loop.center), o0);
            path->LineTo(hit);
            path->LineTo(o3);
          }
          float tt = loop.piece_t1;
          if (loop.reversed) tt = 1.0f - tt;
          uint32_t m = 0;
          if (tt == 0.0f) m = 2u;
          else if (tt == 1.0f) m = 4u;
          need_join_ = (loop.segment->flags & m) != 0u;
          ++count_;
          last_offset_ = o3;
          last_oncurve_ = pp1;
          new_offset_ = false;
        } else {
          // Line offset piece.
          const AimPoint o1 = Add(loop.off[1], loop.center);
          path->LineTo(o1);
          float tt = loop.piece_t1;
          if (loop.reversed) tt = 1.0f - tt;
          uint32_t m = 0;
          if (tt == 0.0f) m = 2u;
          else if (tt == 1.0f) m = 4u;
          need_join_ = (loop.segment->flags & m) != 0u;
          ++count_;
          last_offset_ = o1;
          last_oncurve_ = Add(loop.piece_p1, loop.center);
          new_offset_ = false;
        }
        first = false;
        got = loop.GetNextOffset();
      }
    }
    if (i == stop) break;
    i = static_cast<size_t>(static_cast<long>(i) + step);
  }

  if (count_ == 0) return false;
  if (!contour.closed) addCap(path, reversed);
  return true;
}

// ---------------------------------------------------------------------------
// GenerateOffset
// ---------------------------------------------------------------------------

void ThickContourStroker::GenerateOffset(const Contour& contour,
                                         StrokePath* path, bool param_4,
                                         bool param_5) const {
  // 0x51fad0.
  if (contour.segments.empty()) return;
  const ContourSegment& seg0 = contour.segments[0];
  if (contour.segments.size() == 1 && !seg0.IsBezier() &&
      start_cap_ == end_cap_) {
    float halfwidth = offset_.halfwidth;
    if (!param_5) halfwidth = -halfwidth;
    QuickOffsetLine(seg0, halfwidth, path);
    return;
  }
  ThickContourStroker* self = const_cast<ThickContourStroker*>(this);
  self->count_ = 0;
  self->need_join_ = false;
  self->new_offset_ = false;
  // 0x51fb46..0x51fb62: reversed = !bool4, startType = 2*(!bool3)
  // (0 -> kMoveTo when bool3, 2 -> kNone otherwise).
  const bool rev = !param_5;
  const OffsetStartType st = param_4 ? OffsetStartType::kMoveTo
                                     : OffsetStartType::kNone;
  const bool ok = self->addOffsetCurve(contour, path, rev, st, false);
  // Close back to the path start (0x51fb6b..0x51fbdd).
  if (ok && contour.closed && !path->segs.empty() && !path->last_is_close()) {
    if (path->has_current) path->LineTo(path->subpath_start);
    path->Close();
  }
}

// ---------------------------------------------------------------------------
// GenerateStroke
// ---------------------------------------------------------------------------

void ThickContourStroker::GenerateStroke(const Contour& contour,
                                         StrokePath* path) {
  // 0x520670.
  if (contour.segments.empty()) return;

  if (contour.segments.size() == 1 && !contour.segments[0].IsBezier() &&
      start_cap_ == end_cap_) {
    float halfwidth = offset_.halfwidth;
    const int ok = QuickStrokeLine(contour.segments[0], halfwidth, start_cap_,
                                   path);
    if (ok) {
      if (!path->segs.empty() && !path->last_is_close()) {
        path->LineTo(path->subpath_start);
        path->Close();
      }
      return;
    }
    // fall through to degenerate handling
    handleNoOffsetContour(SegPointAtParam(contour.segments[0],
                                          contour.segments[0].t_start),
                          offset_.halfwidth, start_cap_, path);
    return;
  }

  const bool closed = contour.closed;
  const ContourSegment& seg0 = contour.segments[0];
  const AimPoint start = SegPointAtParam(seg0, seg0.t_start);

  count_ = 0;
  need_join_ = false;
  new_offset_ = false;

  if (closed) {
    path->MoveTo(start);
    bool ok = addOffsetCurve(contour, path, false, kLineTo, false);
    bool ok2 = false;
    if (ok) ok2 = addOffsetCurve(contour, path, false, kNone, true);
    path->LineTo(start);
    count_ = 0;
    need_join_ = false;
    new_offset_ = false;
    if (ok2) {
      ok = addOffsetCurve(contour, path, true, kLineTo, false);
      if (ok) {
        ok2 = addOffsetCurve(contour, path, true, kNone, true);
        path->LineTo(start);
        if (ok2) goto close_outline;
      }
    }
    path->LineTo(start);
  } else {
    const bool a = addOffsetCurve(contour, path, false, kMoveTo, false);
    if (a) {
      const bool b = addOffsetCurve(contour, path, true, kNone, false);
      if (b) {
        const bool c = addOffsetCurve(contour, path, false, kNone, true);
        if (c) goto close_outline;
      }
    }
  }
  handleNoOffsetContour(SegPointAtParam(seg0, seg0.t_start), offset_.halfwidth,
                        start_cap_, path);
  return;

close_outline:
  if (!path->segs.empty() && !path->last_is_close()) {
    path->Close();
  }
}

}  // namespace pdf_flatten
