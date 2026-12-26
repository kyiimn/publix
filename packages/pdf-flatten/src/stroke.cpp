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

  // A full turn (start == end) has no interior split point (the binary
  // degenerates to a zero-sweep arc).  The stroker's round-dot closure still
  // needs a closed circle, so emit four quarter arcs, rotating the start
  // direction by ±90° (no trig).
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

  // The SDK constructor (`CArcGenerator` 0x5243a0) chooses the number of cubics
  // from the signs of cross(s,e) and dot(s,e) of the radius vectors (measured
  // against the shipped binary over a full sweep table):
  //   dot >  0 && cross <  0 -> 1   (sweep in (0, 90°))
  //   dot <= 0 && cross <  0 -> 2   (sweep in [90°, 180°))
  //   otherwise              -> 4   (major arc, sweep in [180°, 360°))
  // A chunk is bisected while its chord spans >= 90° (dot <= 0), so the counts
  // are the powers of two 1/2/4.  Exact 90°/180° endpoints (dot == 0 / cross == 0)
  // fall on the 2/4 branches; endpoints computed with cos/sin carry a tiny
  // signed component that selects the smaller count, matching the binary's
  // float compares.  Unlike the previous implementation this does NOT split at
  // 90° quadrant boundaries: the sub-arc boundaries are the *equal-angle*
  // split points (chunk k ends at a0 - sweep*k/n for a clockwise arc), which is
  // what 0x5243a0 emits (verified for 270° -> 4×67.5° etc.).
  const float crs = s.x * e.y - s.y * e.x;
  const float dt = s.x * e.x + s.y * e.y;
  const float signed_cross = clockwise ? crs : -crs;  // mirror for CCW
  int n;
  if (dt > 0.0f && signed_cross < 0.0f) {
    n = 1;
  } else if (dt <= 0.0f && signed_cross < 0.0f) {
    n = 2;
  } else {
    n = 4;
  }

  std::vector<AimPoint> boundaries;
  boundaries.reserve(static_cast<size_t>(n) + 1);
  boundaries.push_back(s);
  if (n > 1) {
    const double a0 =
        std::atan2(static_cast<double>(s.y), static_cast<double>(s.x));
    double sweep = clockwise
                       ? std::atan2(-static_cast<double>(crs),
                                    static_cast<double>(dt))
                       : std::atan2(static_cast<double>(crs),
                                    static_cast<double>(dt));
    if (sweep <= 0.0) sweep += 2.0 * M_PI;  // (0, 2π]
    const double step = sweep / static_cast<double>(n);
    const double dir = clockwise ? -1.0 : 1.0;
    for (int k = 1; k < n; ++k) {
      const double ang = a0 + dir * step * static_cast<double>(k);
      boundaries.push_back(AimPoint{
          static_cast<float>(radius * std::cos(ang)),
          static_cast<float>(radius * std::sin(ang))});
    }
  }
  boundaries.push_back(e);

  for (int i = 0; i < n; ++i) emit(boundaries[i], boundaries[i + 1]);
  return n;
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
