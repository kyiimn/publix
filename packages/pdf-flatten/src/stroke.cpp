// Path stroker — stroke outline generation per PDF 32000-1 §8.4.3.3 and the
// AGM stroker width/arc rules (docs/REVERSE_ENGINEERING.md §6.37).

#include "stroke.hpp"

#include <algorithm>
#include <cfenv>
#include <cmath>
#include <stdexcept>
#include <utility>

namespace pdf_flatten {
namespace {

constexpr float kFloatMax = 3.4028234663852886e38f;
constexpr double kMinUserPrecision = 3.0517578125e-05;  // 2^-15

/// @param a First point.
/// @param b Second point.
/// @returns Euclidean distance between @p a and @p b.
double Dist(const Pt& a, const Pt& b) {
  return std::hypot(b.x - a.x, b.y - a.y);
}

/// @param p Point.
/// @param q Point.
/// @returns true when both coordinates are exactly equal.
bool Same(const Pt& p, const Pt& q) { return p.x == q.x && p.y == q.y; }

/// @param v Unit direction vector.
/// @returns Left normal of @p v (counter-clockwise rotation).
Pt LeftNormal(const Pt& v) { return Pt{-v.y, v.x}; }

/// A flattened subpath plus its close-path flag.
struct FlattenedSubpath {
  std::vector<Pt> pts;  ///< Polyline points.
  bool closed = false;  ///< Closed by `h` (kind 3).
};

/// Flattens an SDK path to polylines (cubics via `FlattenCurveSdk`).
///
/// @param path   SDK path.
/// @param sq_tol Squared flatness tolerance for cubics.
/// @returns Flattened subpaths in input order.
std::vector<FlattenedSubpath> FlattenInput(const SdkPath& path,
                                           double sq_tol) {
  std::vector<FlattenedSubpath> out;
  for (const auto& sp : path) {
    FlattenedSubpath cur;
    for (const SdkSeg& seg : sp) {
      if (seg.kind == 0) {
        if (!cur.pts.empty()) {
          out.push_back(cur);
          cur = FlattenedSubpath{};
        }
        cur.pts.push_back(seg.p0);
      } else if (seg.kind == 1) {
        cur.pts.push_back(seg.p0);
      } else if (seg.kind == 2) {
        if (!cur.pts.empty()) {
          FlattenCurveSdk(cur.pts.back(), seg.p0, seg.p1, seg.p2,
                          static_cast<float>(sq_tol), 0, &cur.pts);
        }
      } else if (seg.kind == 3) {
        if (!cur.pts.empty()) {
          cur.closed = true;
          const Pt first = cur.pts.front();
          out.push_back(cur);
          cur = FlattenedSubpath{};
          cur.pts.push_back(first);  // current point after `h` is the start
        }
      }
    }
    if (!cur.pts.empty()) {
      out.push_back(cur);
    }
  }
  return out;
}

/// One painted piece after dash splitting.
struct DashPiece {
  std::vector<Pt> pts;  ///< Piece points.
  bool closed = false;  ///< The undashed closed loop is kept closed.
};

/// Splits a polyline into dash "on" pieces (PDF 32000-1 §8.4.3.2).
///
/// Invalid patterns (negative entry or zero total) and an empty @p dash yield
/// the whole polyline unchanged. For a closed subpath the walk wraps the loop
/// (closing edge included) and the pieces stay open (caps at dash ends).
///
/// @param pts    Polyline.
/// @param closed Whether the subpath is closed.
/// @param dash   Dash pattern.
/// @param phase  Dash phase.
/// @returns Painted pieces in order.
std::vector<DashPiece> ApplyDash(const std::vector<Pt>& pts, bool closed,
                                 const std::vector<double>& dash,
                                 double phase) {
  std::vector<DashPiece> out;
  bool use_dash = !dash.empty();
  for (const double d : dash) {
    if (d < 0.0) {
      use_dash = false;
      break;
    }
  }
  if (!use_dash) {
    out.push_back(DashPiece{pts, closed});
    return out;
  }
  std::vector<double> pat = dash;
  if (pat.size() % 2 == 1) {
    pat.insert(pat.end(), pat.begin(), pat.end());
  }
  double sum = 0.0;
  for (const double d : pat) {
    sum += d;
  }
  if (!(sum > 0.0)) {
    out.push_back(DashPiece{pts, closed});
    return out;
  }
  std::vector<Pt> walk = pts;
  if (closed && walk.size() > 1) {
    walk.push_back(walk.front());
  }
  double off = std::fmod(phase, sum);
  if (off < 0.0) {
    off += sum;
  }
  size_t pi = 0;
  double prem = pat[0];
  while (off > 0.0) {
    if (off >= prem) {
      off -= prem;
      pi = (pi + 1) % pat.size();
      prem = pat[pi];
    } else {
      prem -= off;
      off = 0.0;
    }
  }
  bool on = (pi % 2) == 0;
  std::vector<Pt> cur;
  const auto finish = [&out, &cur]() {
    if (cur.size() >= 2) {
      out.push_back(DashPiece{cur, false});
    }
    cur.clear();
  };
  for (size_t i = 0; i + 1 < walk.size(); ++i) {
    const Pt a = walk[i];
    const Pt b = walk[i + 1];
    const double len = Dist(a, b);
    if (len <= 0.0) {
      continue;
    }
    const Pt dir{(b.x - a.x) / len, (b.y - a.y) / len};
    double pos = 0.0;
    while (pos < len) {
      int guard = 0;
      while (prem <= 0.0 && guard < static_cast<int>(pat.size()) * 2) {
        if (on) {
          finish();
        }
        pi = (pi + 1) % pat.size();
        prem = pat[pi];
        on = (pi % 2) == 0;
        ++guard;
      }
      if (prem <= 0.0) {
        break;
      }
      const double take = std::min(prem, len - pos);
      const Pt start{a.x + dir.x * pos, a.y + dir.y * pos};
      const Pt end{a.x + dir.x * (pos + take), a.y + dir.y * (pos + take)};
      if (on) {
        if (cur.empty()) {
          cur.push_back(start);
        }
        if (!Same(cur.back(), end)) {
          cur.push_back(end);
        }
      }
      pos += take;
      prem -= take;
      if (prem <= 0.0) {
        if (on) {
          finish();
        }
        pi = (pi + 1) % pat.size();
        prem = pat[pi];
        on = (pi % 2) == 0;
      }
    }
  }
  if (on) {
    finish();
  }
  return out;
}

/// Builds one closed outline loop as an SDK subpath (CCW, cubic arcs for
/// round joins/caps/dots).
class LoopBuilder {
 public:
  /// @param out Receives finished loops.
  explicit LoopBuilder(SdkPath* out) : out_(out) {}

  /// @param p Start point (move-to).
  void MoveTo(const Pt& p) {
    SdkSeg s;
    s.kind = 0;
    s.p0 = p;
    segs_.push_back(s);
  }

  /// @param p Line end point.
  void LineTo(const Pt& p) {
    SdkSeg s;
    s.kind = 1;
    s.p0 = p;
    segs_.push_back(s);
  }

  /// @param c1,c2 Cubic control points; @param p End point.
  void CurveTo(const Pt& c1, const Pt& c2, const Pt& p) {
    SdkSeg s;
    s.kind = 2;
    s.p0 = c1;
    s.p1 = c2;
    s.p2 = p;
    segs_.push_back(s);
  }

  /// Closes and publishes the current loop.
  void Finish() {
    if (segs_.empty()) {
      return;
    }
    SdkSeg s;
    s.kind = 3;
    segs_.push_back(s);
    out_->push_back(std::move(segs_));
    segs_.clear();
  }

  /// Emits the counter-clockwise circular arc around @p c of radius @p r from
  /// point @p a to point @p b as cubic Bezier arcs.  Non-degenerate sweeps are
  /// routed through `CArcGenerator` (AGM 0x5243a0 / `addCWArc` 0x524d90), whose
  /// recursive quarter bisection and `gLambdaTable` control factor are the
  /// binary's.  A half turn (the round cap) uses the binary's fixed two-quarter
  /// template (getHalfCircle 0x521490), and `a == b` draws a full circle as four
  /// quadrant cubics - both keep the port's fixed 2-cubic cap / 4-cubic dot
  /// contracts while the free-form arcs use the bisection.
  ///
  /// @param c Arc centre.
  /// @param r Arc radius.
  /// @param a Arc start point on the circle (current point).
  /// @param b Arc end point (a == b draws a full circle).
  void ArcTo(const Pt& c, double r, const Pt& a, const Pt& b) {
    const AimPoint ca{static_cast<float>(a.x - c.x), static_cast<float>(a.y - c.y)};
    const AimPoint cb{static_cast<float>(b.x - c.x), static_cast<float>(b.y - c.y)};
    const float tol = 1e-6f * (static_cast<float>(r) > 1.0f
                                   ? static_cast<float>(r)
                                   : 1.0f);
    const float sx = ca.x + cb.x;
    const float sy = ca.y + cb.y;
    const float dx = ca.x - cb.x;
    const float dy = ca.y - cb.y;
    const bool is_full = dx * dx + dy * dy <= tol * tol;
    const bool is_half = !is_full && sx * sx + sy * sy <= tol * tol;
    if (is_half) {
      // Fixed two-quarter half circle (CCW): S = a, M = c + perp_ccw(ca), E = b.
      const AimPoint s{ca.x, ca.y};
      const AimPoint m{-ca.y, ca.x};               // perp_ccw(ca)
      const AimPoint e{cb.x, cb.y};
      const float lambda = CArcLambda(0);
      const AimPoint S{c.x + s.x, c.y + s.y};
      const AimPoint M{c.x + m.x, c.y + m.y};
      const AimPoint E{c.x + e.x, c.y + e.y};
      // Quarter S -> M.
      AimPoint c1{S.x + lambda * m.x, S.y + lambda * m.y};   // perp_ccw(s)=m
      AimPoint c2{M.x + lambda * s.x, M.y + lambda * s.y};   // perp_cw(m)=s
      CurveTo(Pt{c1.x, c1.y}, Pt{c2.x, c2.y}, Pt{M.x, M.y});
      // Quarter M -> E.
      c1 = AimPoint{M.x - lambda * s.x, M.y - lambda * s.y};  // perp_ccw(m)=-s
      c2 = AimPoint{E.x + lambda * m.x, E.y + lambda * m.y};  // perp_cw(-s)=m
      CurveTo(Pt{c1.x, c1.y}, Pt{c2.x, c2.y}, Pt{E.x, E.y});
      return;
    }
    CArcGenerator gen;
    gen.centre = AimPoint{static_cast<float>(c.x), static_cast<float>(c.y)};
    gen.radius = static_cast<float>(r);
    gen.AddArc(AimPoint{static_cast<float>(a.x), static_cast<float>(a.y)},
               AimPoint{static_cast<float>(b.x), static_cast<float>(b.y)},
               /*clockwise=*/false);
    for (size_t i = 0; i + 2 < gen.points.size(); i += 3) {
      CurveTo(Pt{gen.points[i].x, gen.points[i].y},
              Pt{gen.points[i + 1].x, gen.points[i + 1].y},
              Pt{gen.points[i + 2].x, gen.points[i + 2].y});
    }
  }

 private:
  SdkPath* out_;
  std::vector<SdkSeg> segs_;
};

/// Emits the outer-side join wedge at vertex @p p between unit directions
/// @p u (incoming) and @p v (outgoing).
///
/// @param p   Vertex.
/// @param u   Incoming edge unit direction.
/// @param v   Outgoing edge unit direction.
/// @param hw  Half stroke width.
/// @param st  Stroke style.
/// @param out Receives the join loop.
void AddJoin(const Pt& p, const Pt& u, const Pt& v, double hw,
             const StrokeStyle& st, SdkPath* out) {
  const double cross = u.x * v.y - u.y * v.x;
  const double dot = u.x * v.x + u.y * v.y;
  if (std::abs(cross) < 1e-12 && dot > 0.0) {
    return;  // straight continuation: quads already meet
  }
  const Pt nu = LeftNormal(u);
  const Pt nv = LeftNormal(v);
  Pt outer_a;
  Pt outer_b;
  const bool left_turn = cross > 0.0;
  if (left_turn) {
    outer_a = Pt{p.x - nu.x * hw, p.y - nu.y * hw};
    outer_b = Pt{p.x - nv.x * hw, p.y - nv.y * hw};
  } else {
    outer_a = Pt{p.x + nv.x * hw, p.y + nv.y * hw};
    outer_b = Pt{p.x + nu.x * hw, p.y + nu.y * hw};
  }
  const double miter_limit = std::max(1.0, st.miter_limit);
  LoopBuilder lb(out);
  lb.MoveTo(p);
  lb.LineTo(outer_a);
  if (st.join == 1) {  // round
    lb.ArcTo(p, hw, outer_a, outer_b);
  } else if (st.join == 0 && cross != 0.0 && (1.0 + dot) > 1e-12) {
    const double cos_half = std::sqrt(std::max(0.0, (1.0 + dot) * 0.5));
    if (cos_half > 1e-9 && 1.0 / cos_half <= miter_limit) {
      const double s = hw / (1.0 + dot);
      const Pt miter =
          left_turn
              ? Pt{p.x - (nu.x + nv.x) * s, p.y - (nu.y + nv.y) * s}
              : Pt{p.x + (nu.x + nv.x) * s, p.y + (nu.y + nv.y) * s};
      lb.LineTo(miter);
    }
  }
  lb.LineTo(outer_b);
  lb.Finish();
}

/// Emits the cap at an open end @p p with outward direction @p d.
///
/// @param p   End point.
/// @param d   Outward unit direction.
/// @param hw  Half stroke width.
/// @param cap Cap style: 0 butt, 1 round, 2 square.
/// @param out Receives the cap loop.
void AddCap(const Pt& p, const Pt& d, double hw, int cap, SdkPath* out) {
  if (cap == 0) {
    return;
  }
  const Pt n = LeftNormal(d);
  LoopBuilder lb(out);
  if (cap == 2) {  // square
    lb.MoveTo(Pt{p.x - n.x * hw, p.y - n.y * hw});
    lb.LineTo(Pt{p.x + d.x * hw - n.x * hw, p.y + d.y * hw - n.y * hw});
    lb.LineTo(Pt{p.x + d.x * hw + n.x * hw, p.y + d.y * hw + n.y * hw});
    lb.LineTo(Pt{p.x + n.x * hw, p.y + n.y * hw});
  } else {  // round: CCW from -n through +d to +n
    const Pt a{p.x - n.x * hw, p.y - n.y * hw};
    const Pt b{p.x + n.x * hw, p.y + n.y * hw};
    lb.MoveTo(p);
    lb.LineTo(a);
    lb.ArcTo(p, hw, a, b);
  }
  lb.Finish();
}

/// Emits the dot of a zero-length open subpath.
///
/// @param p   Point.
/// @param hw  Half stroke width.
/// @param cap Cap style: 0 butt (nothing), 1 round (circle), 2 square.
/// @param out Receives the dot loop.
void AddDot(const Pt& p, double hw, int cap, SdkPath* out) {
  if (cap == 0) {
    return;
  }
  LoopBuilder lb(out);
  if (cap == 1) {
    const Pt a{p.x + hw, p.y};
    lb.MoveTo(a);
    lb.ArcTo(p, hw, a, a);  // full circle
  } else {
    lb.MoveTo(Pt{p.x - hw, p.y - hw});
    lb.LineTo(Pt{p.x + hw, p.y - hw});
    lb.LineTo(Pt{p.x + hw, p.y + hw});
    lb.LineTo(Pt{p.x - hw, p.y + hw});
  }
  lb.Finish();
}

/// Strokes one (already dashed) polyline into CCW outline loops.
///
/// @param raw    Polyline points.
/// @param closed Whether the subpath is closed (no caps, join on every vertex).
/// @param st     Stroke style.
/// @param hw     Half stroke width.
/// @param out    Receives the outline loops.
void StrokePiece(const std::vector<Pt>& raw, bool closed, const StrokeStyle& st,
                 double hw, SdkPath* out) {
  std::vector<Pt> pts;
  for (const Pt& q : raw) {
    if (pts.empty() || !Same(pts.back(), q)) {
      pts.push_back(q);
    }
  }
  if (closed && pts.size() > 1 && Same(pts.front(), pts.back())) {
    pts.pop_back();
  }
  if (pts.empty()) {
    return;
  }
  if (closed) {
    if (pts.size() < 2) {
      return;  // a closed zero-length subpath is not stroked
    }
  } else if (pts.size() == 1) {
    AddDot(pts[0], hw, st.cap, out);
    return;
  }
  const size_t n = pts.size();
  const size_t edge_count = closed ? n : n - 1;
  std::vector<Pt> dirs(edge_count, Pt{0.0, 0.0});
  for (size_t i = 0; i < edge_count; ++i) {
    const Pt& a = pts[i];
    const Pt& b = pts[(i + 1) % n];
    const double len = Dist(a, b);
    if (len <= 0.0) {
      continue;
    }
    const Pt d{(b.x - a.x) / len, (b.y - a.y) / len};
    dirs[i] = d;
    const Pt nm = LeftNormal(d);
    LoopBuilder lb(out);
    lb.MoveTo(Pt{a.x - nm.x * hw, a.y - nm.y * hw});
    lb.LineTo(Pt{b.x - nm.x * hw, b.y - nm.y * hw});
    lb.LineTo(Pt{b.x + nm.x * hw, b.y + nm.y * hw});
    lb.LineTo(Pt{a.x + nm.x * hw, a.y + nm.y * hw});
    lb.Finish();
  }
  if (closed) {
    for (size_t i = 0; i < n; ++i) {
      const Pt& u = dirs[(i + edge_count - 1) % edge_count];
      const Pt& v = dirs[i];
      if (Same(u, Pt{0.0, 0.0}) || Same(v, Pt{0.0, 0.0})) {
        continue;
      }
      AddJoin(pts[i], u, v, hw, st, out);
    }
    return;
  }
  for (size_t i = 1; i + 1 < n; ++i) {
    const Pt& u = dirs[i - 1];
    const Pt& v = dirs[i];
    if (Same(u, Pt{0.0, 0.0}) || Same(v, Pt{0.0, 0.0})) {
      continue;
    }
    AddJoin(pts[i], u, v, hw, st, out);
  }
  const Pt& d0 = dirs[0];
  const Pt& dlast = dirs[n - 2];
  const int end_cap = (st.end_cap >= 0) ? st.end_cap : st.cap;
  AddCap(pts[0], Pt{-d0.x, -d0.y}, hw, st.cap, out);
  AddCap(pts[n - 1], dlast, hw, end_cap, out);
}


// --- AGM CArcGenerator support (0x5243a0 family) --------------------------

/// `gLambdaTable` @0x66f950: 129 float control factors, `λ_i =
/// (4/3)·tan(acos(i/128)/4)` (extracted bit-identical from the binary bytes).
constexpr float kLambdaTable[129] = {
    0.5522847771644592f, 0.5492362380027771f, 0.5461924076080322f, 0.5431530475616455f,
    0.5401180386543274f, 0.5370870232582092f, 0.5340598821640015f, 0.531036376953125f,
    0.5280162692070007f, 0.5249993801116943f, 0.5219854116439819f, 0.5189743041992188f,
    0.5159657001495361f, 0.5129594206809998f, 0.5099553465843201f, 0.5069531202316284f,
    0.5039526224136353f, 0.5009536147117615f, 0.49795588850975037f, 0.4949592053890228f,
    0.49196335673332214f, 0.4889681339263916f, 0.4859733283519745f, 0.4829787015914917f,
    0.4799840450286865f, 0.47698912024497986f, 0.473993718624115f, 0.4709976017475128f,
    0.46800053119659424f, 0.46500229835510254f, 0.462002694606781f, 0.45900142192840576f,
    0.4559982717037201f, 0.4529930353164673f, 0.44998541474342346f, 0.4469752311706543f,
    0.4439621567726135f, 0.44094598293304443f, 0.43792644143104553f, 0.4349032938480377f,
    0.4318762421607971f, 0.42884501814842224f, 0.4258093535900116f, 0.4227690100669861f,
    0.41972362995147705f, 0.4166729748249054f, 0.41361671686172485f, 0.41055458784103394f,
    0.4074862599372864f, 0.4044114053249359f, 0.4013296961784363f, 0.3982408344745636f,
    0.3951444625854492f, 0.3920402228832245f, 0.38892778754234314f, 0.38580673933029175f,
    0.38267678022384644f, 0.379537433385849f, 0.3763883709907532f, 0.37322914600372314f,
    0.37005937099456787f, 0.36687856912612915f, 0.36368632316589355f, 0.3604821562767029f,
    0.3572655916213989f, 0.3540361225605011f, 0.3507932722568512f, 0.34753647446632385f,
    0.3442651927471161f, 0.34097883105278015f, 0.33767685294151306f, 0.3343586027622223f,
    0.3310234248638153f, 0.327670693397522f, 0.3242996633052826f, 0.32090964913368225f,
    0.31749987602233887f, 0.31406956911087036f, 0.3106178343296051f, 0.307143896818161f,
    0.3036467730998993f, 0.3001255393028259f, 0.29657915234565735f, 0.2930065989494324f,
    0.2894067168235779f, 0.28577834367752075f, 0.2821202576160431f, 0.27843108773231506f,
    0.2747094929218292f, 0.2709539532661438f, 0.26716288924217224f, 0.26333460211753845f,
    0.25946733355522156f, 0.25555914640426636f, 0.2516079843044281f, 0.2476116567850113f,
    0.24356774985790253f, 0.23947373032569885f, 0.2353268414735794f, 0.23112404346466064f,
    0.2268621176481247f, 0.22253748774528503f, 0.21814627945423126f, 0.21368423104286194f,
    0.2091466337442398f, 0.2045283019542694f, 0.1998234987258911f, 0.19502577185630798f,
    0.19012793898582458f, 0.18512187898159027f, 0.17999839782714844f, 0.17474697530269623f,
    0.16935554146766663f, 0.16381008923053741f, 0.15809422731399536f, 0.15218855440616608f,
    0.14606986939907074f, 0.1397099643945694f, 0.1330740600824356f, 0.12611837685108185f,
    0.1187865138053894f, 0.11100371181964874f, 0.10266720503568649f, 0.09362892806529999f,
    0.08366142213344574f, 0.07238146662712097f, 0.0590411052107811f, 0.04170743748545647f,
    0.0f,
};

/// Shared per-chunk cubic controls (used by `addCWArc` and `AddArc`).
///
/// @param a         Start tangent reference (`c1 = b + λ·perp(b - a)`).
/// @param b         Chunk start point.
/// @param c         End tangent reference (`c2 = d + λ·perp(d - c)`).
/// @param d         Chunk end point.
/// @param lambda    `gLambdaTable` control factor.
/// @param clockwise Selects the perpendicular convention (clockwise or ccw).
/// @param out_c1    Receives the first control point.
/// @param out_c2    Receives the second control point.
void ArcChunkControls(const AimPoint& a, const AimPoint& b, const AimPoint& c,
                      const AimPoint& d, float lambda, bool clockwise,
                      AimPoint* out_c1, AimPoint* out_c2) {
  const float t1x = b.x - a.x;
  const float t1y = b.y - a.y;
  const float t2x = d.x - c.x;
  const float t2y = d.y - c.y;
  // perp_cw(x, y) = (y, -x); perp_ccw(x, y) = (-y, x).
  const float p1x = clockwise ? t1y : -t1y;
  const float p1y = clockwise ? -t1x : t1x;
  const float p2x = clockwise ? -t2y : t2y;
  const float p2y = clockwise ? t2x : -t2x;
  out_c1->x = b.x + lambda * p1x;
  out_c1->y = b.y + lambda * p1y;
  out_c2->x = d.x + lambda * p2x;
  out_c2->y = d.y + lambda * p2y;
}
}  // namespace


// ---------------------------------------------------------------------------
// CArcGenerator (AGM 0x5243a0 family)
// ---------------------------------------------------------------------------

float CArcLambda(int index) {
  if (index < 0) index = 0;
  if (index > 128) index = 128;
  return kLambdaTable[index];
}

int CArcLambdaIndex(float cos_value) {
  // Binary 0x524db4–0x524dd1: `cos * 128`, `+ 0.5` (0x64053c), then
  // `roundss …, 9` (0x524dc8) and `cvttss2si` (0x524dd1).  imm8 = 0x9 selects
  // round-down (imm8[1:0] = 01), so the index is `floor(cos * 128 + 0.5)` — the
  // standard round-half-up quantisation, NOT round-to-nearest.  Verified against
  // the shipped binary: cos·128 = 1.0 → 1, 1.01 → 1, 2.0 → 2, 3.0 → 3.
  const float scaled = cos_value * 128.0f + 0.5f;
  const int t = static_cast<int>(std::floor(scaled));
  // 0x524dd5: unsigned compare `< 0x80`, else clamp to 128 (also catches < 0).
  return (static_cast<unsigned>(t) < 128u) ? t : 128;
}

CArcGenerator::CArcGenerator(const AimPoint& a, const AimPoint& b,
                             const AimPoint& c, const AimPoint& d, float r) {
  centre = AimPoint{(a.x + c.x) * 0.5f, (a.y + c.y) * 0.5f};
  radius = r;
  if (!(r > 0.0f)) return;
  // Binary 0x5243e5/0x5243ff: force FE_TONEAREST for the sweep arithmetic and
  // restore the caller's mode at 0x524cd5..0x524cfd.
  const int saved = std::fegetround();
  if (saved != FE_TONEAREST) std::fesetround(FE_TONEAREST);
  AddArc(b, d, /*clockwise=*/true);
  if (saved != FE_TONEAREST) std::fesetround(saved);
}

void CArcGenerator::addCWArc(const AimPoint& a, const AimPoint& b,
                             const AimPoint& c, const AimPoint& d) {
  if (!(radius > 0.0f)) return;
  const float r2 = radius * radius;
  const float cos_value = (b.x * d.x + b.y * d.y) / r2;
  const float lambda = CArcLambda(CArcLambdaIndex(cos_value));
  AimPoint c1;
  AimPoint c2;
  ArcChunkControls(a, b, c, d, lambda, /*clockwise=*/true, &c1, &c2);
  points.push_back(c1);
  points.push_back(c2);
  points.push_back(d);
}

namespace {
/// Total order of direction vectors by counter-clockwise polar angle measured
/// from +x, i.e. `atan2(y,x)` in `[0, 2π)`, without evaluating any trig: split
/// into the two half planes, then break ties inside a half plane with the sign
/// of `cross(a,b)`.  Used only to order the four axis boundaries relative to the
/// arc endpoints.
bool AngleLess(const AimPoint& a, const AimPoint& b) {
  const bool a_lower = (a.y < 0.0f) || (a.y == 0.0f && a.x < 0.0f);
  const bool b_lower = (b.y < 0.0f) || (b.y == 0.0f && b.x < 0.0f);
  if (a_lower != b_lower) return a_lower < b_lower;
  return (a.x * b.y - a.y * b.x) > 0.0f;  // a is CCW-before b
}
}  // namespace

int CArcGenerator::AddArc(const AimPoint& start, const AimPoint& end,
                          bool clockwise) {
  if (!(radius > 0.0f)) return 0;
  // Direction vectors relative to the centre, projected onto the radius.
  const auto project = [this](const AimPoint& v, bool* ok) -> AimPoint {
    const float len = std::sqrt(v.x * v.x + v.y * v.y);
    if (!(len > 0.0f)) {
      *ok = false;
      return AimPoint{radius, 0.0f};
    }
    *ok = true;
    const float scale = radius / len;
    return AimPoint{v.x * scale, v.y * scale};
  };
  bool ok_s = false;
  bool ok_e = false;
  AimPoint s = project(AimPoint{start.x - centre.x, start.y - centre.y}, &ok_s);
  AimPoint e = project(AimPoint{end.x - centre.x, end.y - centre.y}, &ok_e);
  if (!ok_s || !ok_e) return 0;

  const float r2 = radius * radius;
  const auto emit = [&](const AimPoint& p, const AimPoint& q) {
    const float cos_value = (p.x * q.x + p.y * q.y) / r2;
    const float lambda = CArcLambda(CArcLambdaIndex(cos_value));
    AimPoint c1;
    AimPoint c2;
    ArcChunkControls(AimPoint{0.0f, 0.0f}, p, AimPoint{0.0f, 0.0f}, q, lambda,
                     clockwise, &c1, &c2);
    points.push_back(AimPoint{centre.x + c1.x, centre.y + c1.y});
    points.push_back(AimPoint{centre.x + c2.x, centre.y + c2.y});
    points.push_back(AimPoint{centre.x + q.x, centre.y + q.y});
  };

  // A full turn (start == end) has no interior quadrant boundary to split on
  // (the binary degenerates to a zero-sweep arc).  The stroker/LoopBuilder still
  // needs a closed circle for a round dot, so emit the four quadrant arcs,
  // rotating the start direction by ±90° (no trig).
  const float ddx = s.x - e.x;
  const float ddy = s.y - e.y;
  const float full_tol = 1e-6f * (radius > 1.0f ? radius : 1.0f);
  if (ddx * ddx + ddy * ddy <= full_tol * full_tol) {
    AimPoint q[5];
    q[0] = s;
    for (int i = 1; i <= 4; ++i) {
      q[i] = clockwise ? AimPoint{q[i - 1].y, -q[i - 1].x}
                       : AimPoint{-q[i - 1].y, q[i - 1].x};
    }
    for (int i = 0; i < 4; ++i) emit(q[i], q[i + 1]);
    return 4;
  }

  // Quadrant split: divide the sweep at the exact 90° quadrant boundaries it
  // crosses (GetCWQuadrant cells), emitting one `addCWArc` cubic per sub-arc.
  // The boundary points are the axis points (radius·(±1,0), radius·(0,±1)),
  // computed directly with no atan2/cos/sin.  A boundary is interior only when
  // it lies strictly between the endpoints in the sweep direction, so a 90° arc
  // whose endpoints are themselves on boundaries yields a single cubic.
  const AimPoint bounds[4] = {AimPoint{radius, 0.0f}, AimPoint{0.0f, -radius},
                              AimPoint{-radius, 0.0f}, AimPoint{0.0f, radius}};
  struct Item {
    AimPoint dir;
    int tag;  // 0 = boundary, 1 = start, 2 = end
  };
  const float btol = 1e-6f * (radius > 1.0f ? radius : 1.0f);
  std::vector<Item> items;
  items.reserve(6);
  for (const AimPoint& b : bounds) {
    const float ex = b.x - s.x;
    const float ey = b.y - s.y;
    const float fx = b.x - e.x;
    const float fy = b.y - e.y;
    if (ex * ex + ey * ey <= btol * btol) continue;  // coincides with start
    if (fx * fx + fy * fy <= btol * btol) continue;  // coincides with end
    items.push_back(Item{b, 0});
  }
  items.push_back(Item{s, 1});
  items.push_back(Item{e, 2});
  std::stable_sort(items.begin(), items.end(),
                   [](const Item& a, const Item& b) {
                     return AngleLess(a.dir, b.dir);
                   });
  const int n = static_cast<int>(items.size());
  int pos_s = -1;
  int pos_e = -1;
  for (int i = 0; i < n; ++i) {
    if (items[i].tag == 1) pos_s = i;
    if (items[i].tag == 2) pos_e = i;
  }
  std::vector<AimPoint> interior;
  if (pos_s >= 0 && pos_e >= 0) {
    if (clockwise) {
      for (int i = (pos_s - 1 + n) % n; i != pos_e; i = (i - 1 + n) % n) {
        if (items[i].tag == 0) interior.push_back(items[i].dir);
      }
    } else {
      for (int i = (pos_s + 1) % n; i != pos_e; i = (i + 1) % n) {
        if (items[i].tag == 0) interior.push_back(items[i].dir);
      }
    }
  }

  AimPoint prev = s;
  for (const AimPoint& m : interior) {
    emit(prev, m);
    prev = m;
  }
  emit(prev, e);
  return static_cast<int>(interior.size()) + 1;
}

int CArcGenerator::GetCWQuadrant(float x, float y) {
  if (x > 0.0f && y <= 0.0f) return 1;
  if (x <= 0.0f && y < 0.0f) return 2;
  if (x < 0.0f && y >= 0.0f) return 3;
  return 4;  // x >= 0 && y > 0
}

int CArcGenerator::GetNumCWSpannedQuandrants(const AimPoint& p,
                                             const AimPoint& q) {
  // Binary 0x524d10: classify the clockwise sweep from @p p to @p q purely from
  // the signs of cross(p,q) = |p||q|·sin(θq−θp) and dot(p,q) = |p||q|·cos(θq−θp).
  // The old `((qb - qa) mod 4) + 1` quadrant-index formula agreed only on
  // axis-aligned inputs; it is wrong for an arc whose endpoints fall inside the
  // same quadrant but that sweeps almost the whole turn, so the binary's
  // cross/dot form is used here.  Result is 1..4 clockwise quadrant cells.
  const float cross = p.x * q.y - p.y * q.x;
  const float dot = p.x * q.x + p.y * q.y;
  if (cross > 0.0f) return (dot >= 0.0f) ? 4 : 3;
  if (cross < 0.0f) return (dot > 0.0f) ? 1 : 2;
  if (dot > 0.0f) return 1;  // same direction (zero sweep)
  if (dot < 0.0f) return 3;  // exactly half a turn
  return 1;
}

AimPoint CArcGenerator::FindArcMidpoint(const AimPoint& p,
                                        const AimPoint& q) const {
  // Binary 0x524e50: the clockwise arc midpoint direction from the cross/dot
  // signs, with no atan2.  @p p, @p q are radius-scaled directions about the
  // centre.  cross > 0 means the clockwise sweep p→q is the major arc, so the
  // midpoint lies on the opposite bisector, -(p+q); cross < 0 is the minor arc,
  // +(p+q); when cross == 0 the perpendicular of the chord handles the
  // antipodal (half-turn) case and the same-direction case degenerates to +p+q.
  const float cross = p.x * q.y - p.y * q.x;
  const float dot = p.x * q.x + p.y * q.y;
  float dx;
  float dy;
  if (cross < 0.0f) {
    dx = p.x + q.x;
    dy = p.y + q.y;
  } else if (cross > 0.0f) {
    dx = -(p.x + q.x);
    dy = -(p.y + q.y);
  } else if (dot >= 0.0f) {
    dx = p.x + q.x;
    dy = p.y + q.y;
  } else {
    // Antipodal: perp_ccw(q - p) = (p.y - q.y, q.x - p.x).
    dx = p.y - q.y;
    dy = q.x - p.x;
  }
  const float len = std::sqrt(dx * dx + dy * dy);
  if (!(len > 0.0f)) return AimPoint{radius, 0.0f};
  const float scale = radius / len;
  return AimPoint{dx * scale, dy * scale};
}

void StrokeMatrixSingularValues(double m0, double m1, double m2, double m3,
                                double* s_max, double* s_min) {
  const float a = static_cast<float>(m0);
  const float b = static_cast<float>(m1);
  const float c = static_cast<float>(m2);
  const float d = static_cast<float>(m3);
  float smax = 0.0f;
  float smin = 0.0f;
  if (b == 0.0f && c == 0.0f) {
    smax = std::max(std::fabs(a), std::fabs(d));
    smin = std::min(std::fabs(a), std::fabs(d));
  } else {
    // Eigenvalues of M^T M from the column dot products (BRVCoordMatrix
    // layout: columns are (m0, m1) and (m2, m3)), mirroring 0x626d60.
    const float c0 = a * a + b * b;
    const float c1 = c * c + d * d;
    const float dot = a * c + b * d;
    const float sum = c0 + c1;
    const float diff = c0 - c1;
    const float disc =
        std::sqrt(std::max(0.0f, diff * diff + 4.0f * dot * dot));
    const float l1 = std::max(0.0f, (sum + disc) * 0.5f);
    const float l2 = std::max(0.0f, (sum - disc) * 0.5f);
    smax = std::sqrt(l1);
    smin = std::sqrt(l2);
  }
  if (s_max != nullptr) *s_max = static_cast<double>(smax);
  if (s_min != nullptr) *s_min = static_cast<double>(smin);
}

double ComputeActualStrokeWidth(double width_user, double m0, double m1,
                                double m2, double m3, bool thin,
                                double precision, bool alternate_snap,
                                double* out_device_width, bool* out_snapped) {
  double s_max_d = 0.0;
  double s_min_d = 0.0;
  StrokeMatrixSingularValues(m0, m1, m2, m3, &s_max_d, &s_min_d);
  const float s_max = static_cast<float>(s_max_d);
  const float s_min = static_cast<float>(s_min_d);
  const float w_dev = static_cast<float>(width_user) * s_max;
  if (out_device_width != nullptr) {
    *out_device_width = static_cast<double>(w_dev);
  }
  // Near-uniform test: (s_max - s_min) <= 0.01 * s_min.
  const float near = 0.01f * s_min;
  bool snap = (s_max - s_min) <= near;
  if (!(w_dev <= 1000.0f)) {
    snap = false;  // Wdev > 1000 disables snapping (binary: jbe skips dil=0)
  }
  if (!thin) {
    snap = false;
  }
  // Precision lower bound; s_min < 1 carries the binary's overflow check.
  if (s_min < 1.0f) {
    if (precision >= static_cast<double>(kFloatMax) * s_min) {
      throw std::runtime_error("unreasonable stroke width");
    }
  }
  const double min_user = (s_min > 0.0f) ? (precision / s_min) : 0.0;
  double w = width_user;
  const bool snapped = snap && (s_max > 0.0f);
  if (snapped) {
    float s = alternate_snap ? (w_dev - 0.25f)
                             : (std::floor(w_dev + 0.5f) - 1.0f);
    if (s < 0.0f) {
      s = 0.0f;
    }
    w = static_cast<double>(s) / static_cast<double>(s_max);
  }
  if (out_snapped != nullptr) {
    *out_snapped = snapped;
  }
  return std::max(w, min_user);
}

bool ActuallyDoThinStroke(ThinStrokePolicy policy, double width_user,
                          bool flag, double m0, double m1, double m2,
                          double m3) {
  double s_max_d = 0.0;
  double s_min_d = 0.0;
  StrokeMatrixSingularValues(m0, m1, m2, m3, &s_max_d, &s_min_d);
  const float w_dev = static_cast<float>(width_user) *
                      static_cast<float>(s_max_d);
  switch (policy) {
    case ThinStrokePolicy::kNever:
      return false;
    case ThinStrokePolicy::kBelowOne: {
      const double threshold = flag ? 1.5 : 1.0;
      return threshold > static_cast<double>(w_dev);
    }
    case ThinStrokePolicy::kBelowHalf: {
      const double threshold = flag ? 1.185 : 0.5;
      return threshold > static_cast<double>(w_dev);
    }
    case ThinStrokePolicy::kZeroOrBelowHalf:
      if (flag) {
        return w_dev < 0.5f;
      }
      return w_dev == 0.0f;
  }
  throw std::invalid_argument("Bad thin stroke policy");
}

double GetUserSpacePrecision(double m0, double m1, double m2, double m3) {
  double s_max_d = 0.0;
  double s_min_d = 0.0;
  StrokeMatrixSingularValues(m0, m1, m2, m3, &s_max_d, &s_min_d);
  double p = (s_max_d > 0.0) ? (0.25 / s_max_d) : kMinUserPrecision;
  if (p < kMinUserPrecision) {
    p = kMinUserPrecision;
  }
  return p;
}

SdkPath StrokeOutlinePath(const SdkPath& path, const StrokeStyle& style) {
  SdkPath out;
  // A zero user-space width is the PDF hairline (§8.4.3.2); the caller maps
  // that to one device pixel (the grid uses one cell) before calling here.
  if (!(style.width > 0.0)) {
    return out;
  }
  const double hw = style.width * 0.5;
  const double tol = (style.flatness > 0.0) ? style.flatness : 0.125;
  const std::vector<FlattenedSubpath> subs =
      FlattenInput(path, tol * tol);
  for (const FlattenedSubpath& sp : subs) {
    if (sp.pts.empty()) {
      continue;
    }
    const std::vector<DashPiece> pieces =
        ApplyDash(sp.pts, sp.closed, style.dash, style.dash_phase);
    for (const DashPiece& pc : pieces) {
      StrokePiece(pc.pts, pc.closed, style, hw, &out);
    }
  }
  return out;
}

std::vector<std::vector<Pt>> StrokeOutline(const SdkPath& path,
                                           const StrokeStyle& style) {
  const SdkPath outline = StrokeOutlinePath(path, style);
  const double tol = (style.flatness > 0.0) ? style.flatness : 0.125;
  const float sq = static_cast<float>(tol * tol);
  std::vector<std::vector<Pt>> loops;
  for (const auto& sp : outline) {
    std::vector<Pt> pts;
    for (const SdkSeg& seg : sp) {
      if (seg.kind == 0) {
        pts.clear();
        pts.push_back(seg.p0);
      } else if (seg.kind == 1) {
        pts.push_back(seg.p0);
      } else if (seg.kind == 2 && !pts.empty()) {
        FlattenCurveSdk(pts.back(), seg.p0, seg.p1, seg.p2, sq, 0, &pts);
      }
    }
    if (!pts.empty()) {
      loops.push_back(std::move(pts));
    }
  }
  return loops;
}

bool ComputeLineIntersection(Pt* out, const Pt& a, const Pt& b, const Pt& c,
                             const Pt& d) {
  const float ax = static_cast<float>(a.x);
  const float ay = static_cast<float>(a.y);
  const float bx = static_cast<float>(b.x);
  const float by = static_cast<float>(b.y);
  const float cx = static_cast<float>(c.x);
  const float cy = static_cast<float>(c.y);
  const float dx = static_cast<float>(d.x);
  const float dy = static_cast<float>(d.y);
  if (ax == cx && ay == cy && bx == dx && by == dy) {
    return false;
  }
  const float ex = bx - ax;
  const float ey = by - ay;
  const float c0 = ay * ex - ax * ey;
  const float s1 = (ex * cy - cx * ey) - c0;
  const float s2 = (ex * dy - ey * dx) - c0;
  if (s1 == s2) {
    return false;
  }
  const float fx = dx - cx;
  const float fy = dy - cy;
  const float c1 = cy * fx - cx * fy;
  const float t_num = (ay * fx - ax * fy) - c1;
  const float u_num = (by * fx - fy * bx) - c1;
  if (t_num == u_num) {
    return false;
  }
  const float denom = t_num - u_num;
  const float t = t_num / denom;
  const float u = s1 / (s1 - s2);
  if (!(t >= 0.0f) || !(u >= 0.0f)) {
    return false;
  }
  if (out != nullptr) {
    *out = Pt{static_cast<double>(ax + ex * t), static_cast<double>(ay + ey * t)};
  }
  return true;
}

SdkPath PolygonsToSdkPath(const std::vector<std::vector<Pt>>& polys) {
  SdkPath out;
  out.reserve(polys.size());
  for (const auto& poly : polys) {
    if (poly.empty()) {
      continue;
    }
    std::vector<SdkSeg> sp;
    sp.reserve(poly.size() + 1);
    for (size_t i = 0; i < poly.size(); ++i) {
      SdkSeg seg;
      seg.kind = (i == 0) ? 0 : 1;
      seg.p0 = poly[i];
      sp.push_back(seg);
    }
    sp.push_back(SdkSeg{3, Pt{}, Pt{}, Pt{}});
    out.push_back(std::move(sp));
  }
  return out;
}

}  // namespace pdf_flatten
