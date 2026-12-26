// AGM PathStroker subsystem port — ContourSegment/Contour basics.

#include "path_stroker.hpp"

#include <algorithm>
#include <cmath>
#include <stdexcept>
#include <stdexcept>

namespace pdf_flatten {

void ContourSegment::Reverse() {
  const int n = IsBezier() ? 4 : 2;
  for (int i = 0; i < n / 2; ++i) {
    std::swap(pts[i], pts[n - 1 - i]);
  }
  const float t0 = t_start;
  const float t1 = t_end;
  t_start = 1.0f - t1;
  t_end = 1.0f - t0;
  // Swap flag bits 1 and 2: (flags & ~6) | ((flags & 2) << 1) |
  // ((flags >> 1) & 2) (0x51adc5..0x51add9).
  const uint32_t f = flags;
  flags = (f & ~6u) | ((f & 2u) << 1) | ((f >> 1) & 2u);
}

void ContourSegment::GetControlPoints(AimPoint* out, bool reversed) const {
  const int n = IsBezier() ? 4 : 2;
  for (int i = 0; i < n; ++i) {
    out[i] = reversed ? pts[n - 1 - i] : pts[i];
  }
}

AimPoint ContourSegment::LineGetPointAtParam(float t) const {
  if (t == 0.0f) {
    return pts[0];
  }
  if (t == 1.0f) {
    return pts[1];
  }
  const float dx = pts[1].x - pts[0].x;
  const float dy = pts[1].y - pts[0].y;
  return AimPoint{pts[0].x + t * dx, pts[0].y + t * dy};
}

AimPoint ContourSegment::BezEvaluate(const AimPoint* p, float t) {
  // BezEvaluate 0x519d10: cubic Hermite-power coefficients in float32 with
  // 3.0f (0x5fcf20): c3 = p3 - 3*(p2-p1) - p0, c2 = 3*(p2 - 2*p1 + p0),
  // c1 = 3*(p1 - p0), Horner c3*t+c2, *t+c1, *t+p0.
  const float c1x = (p[1].x - p[0].x) * 3.0f;
  const float c1y = (p[1].y - p[0].y) * 3.0f;
  const float c2x = (p[2].x - (p[1].x + p[1].x) + p[0].x) * 3.0f;
  const float c2y = (p[2].y - (p[1].y + p[1].y) + p[0].y) * 3.0f;
  const float c3x = (p[3].x - (p[2].x - p[1].x) * 3.0f) - p[0].x;
  const float c3y = (p[3].y - (p[2].y - p[1].y) * 3.0f) - p[0].y;
  float x = c3x * t + c2x;
  float y = c3y * t + c2y;
  x = x * t + c1x;
  y = y * t + c1y;
  x = x * t + p[0].x;
  y = y * t + p[0].y;
  return AimPoint{x, y};
}

namespace {

/// `ComputeBezSection1D` (0x519670): one-coordinate section transform.
/// Float32 operation order follows the binary (constants 3.0 at 0x6405b8 and
/// 1/3 at 0x640614).
///
/// @param p0,p1,p2,p3 Cubic power-basis source values.
/// @param t0,t1        Section interval.
/// @param q0,q1,q2,q3  Receives the section control values.
void BezSection1D(float p0, float p1, float p2, float p3, float t0, float t1,
                  float* q0, float* q1, float* q2, float* q3) {
  const float dt = t1 - t0;
  const float dt2 = dt * dt;
  float c2 = (p2 - p1) * 3.0f;
  float c3 = p3 - c2;
  const float c1 = (p1 - p0) * 3.0f;
  c2 = c2 - c1;
  float a = t0 * c2;
  a = a + a;
  a = a + c1;
  const float b = c1 * t0;
  c3 = c3 - p0;
  float e = t0 * c3;
  e = e * 3.0f;
  e = e + c2;
  e = e * dt2;
  const float t0sq = t0 * t0;
  const float d = c2 * t0sq;
  float f = t0sq * c3;
  f = f * 3.0f;
  f = f + a;
  const float g = (t0sq * t0) * c3;
  const float h = b + p0 + d;
  const float t0val = g + h;
  *q0 = (t0 == 0.0f) ? p0 : t0val;
  const float fdt = f * dt;
  const float k = 1.0f / 3.0f;
  const float q1v = fdt * k + t0val;
  const float q2v = (fdt + e) * k + q1v;
  *q1 = q1v;
  *q2 = q2v;
  if (t1 == 1.0f) {
    *q3 = p3;
    return;
  }
  const float dt3 = dt * dt2;
  const float c3dt3 = c3 * dt3;
  float v = t0val + fdt;
  v = e + v;
  v = v + c3dt3;
  *q3 = v;
}

}  // namespace

void ContourSegment::ComputeBezSection(const AimPoint* p, float t0, float t1,
                                       AimPoint* q) {
  BezSection1D(p[0].x, p[1].x, p[2].x, p[3].x, t0, t1, &q[0].x, &q[1].x,
               &q[2].x, &q[3].x);
  BezSection1D(p[0].y, p[1].y, p[2].y, p[3].y, t0, t1, &q[0].y, &q[1].y,
               &q[2].y, &q[3].y);
}

AimPoint ContourSegment::BezGetPointAtParam(float t) const {
  if (t == 0.0f) {
    return pts[0];
  }
  if (t == 1.0f) {
    return pts[3];
  }
  return BezEvaluate(pts, t);
}

bool ContourSegment::LineIsDegenerate() const {
  return pts[0].x == pts[1].x && pts[0].y == pts[1].y;
}

bool ContourSegment::BezIsDegenerate() const {
  return pts[0].x == pts[1].x && pts[0].y == pts[1].y &&
         pts[0].x == pts[2].x && pts[0].y == pts[2].y &&
         pts[0].x == pts[3].x && pts[0].y == pts[3].y;
}

void ContourSegment::LinePlayIntoPath(SdkPath* out, bool reversed) const {
  std::vector<SdkSeg> sp;
  if (reversed) {
    const AimPoint m = LineGetPointAtParam(t_start);
    SdkSeg s;
    s.kind = 0;
    s.p0 = Pt{m.x, m.y};
    sp.push_back(s);
  }
  const AimPoint e = LineGetPointAtParam(t_end);
  SdkSeg l;
  l.kind = 1;
  l.p0 = Pt{e.x, e.y};
  sp.push_back(l);
  out->push_back(std::move(sp));
}

float ContourSegment::LineComputeEndForArclen(float arclen, float unused,
                                              float t_cur, float* out_param,
                                              float* out_unused) const {
  (void)unused;
  (void)out_unused;
  if (arclen == 0.0f) {
    *out_param = t_cur;
    return 0.0f;
  }
  const float dx = pts[1].x - pts[0].x;
  const float dy = pts[1].y - pts[0].y;
  float len;
  if (dx == 0.0f) {
    len = std::fabs(dy);
  } else if (dy == 0.0f) {
    len = std::fabs(dx);
  } else {
    len = std::sqrt(dx * dx + dy * dy);
  }
  const float t_end_saved = t_end;
  const float remain = (t_end_saved - t_cur) * len;
  if (arclen < remain) {
    const float t = t_cur + arclen / len;
    *out_param = t;
    return 0.0f;
  }
  const float leftover = arclen - remain;
  if (static_cast<double>(leftover) > 0.0001) {
    *out_param = t_end_saved;
    return leftover;
  }
  const float t = t_cur + arclen / len;
  *out_param = t;
  if (t > t_end_saved) {
    *out_param = t_end_saved;
    return leftover;
  }
  return 0.0f;
}

void ContourSegment::BezComputeCubicPolyCoeffs(AimPoint* out,
                                               const AimPoint* p) {
  for (int k = 0; k < 2; ++k) {
    const float p0 = k == 0 ? p[0].x : p[0].y;
    const float p1 = k == 0 ? p[1].x : p[1].y;
    const float p2 = k == 0 ? p[2].x : p[2].y;
    const float p3 = k == 0 ? p[3].x : p[3].y;
    const float c0 = p0;
    const float c1 = (p1 - p0) * 3.0f;
    const float c2 = (p2 - (p1 + p1) + p0) * 3.0f;
    const float c3 = (p3 - (p2 - p1) * 3.0f) - p0;
    if (k == 0) {
      out[0].x = c0;
      out[1].x = c1;
      out[2].x = c2;
      out[3].x = c3;
    } else {
      out[0].y = c0;
      out[1].y = c1;
      out[2].y = c2;
      out[3].y = c3;
    }
  }
}

namespace {

/// 2D speed |B'(t)| of a cubic with power coefficients, float32, including
/// the binary's axis-aligned absolute-value shortcuts.
///
/// @param c1x,c1y,c2x,c2y,c3x,c3y Power coefficients (already scaled 3x for
///                                  c3).
/// @param t Parameter.
/// @returns Speed magnitude.
float BezSpeedAt(float c1x, float c1y, float c2x, float c2y, float c3x,
                 float c3y, float t) {
  const float dx = (c3x * t + c2x) * t + c1x;
  const float dy = (c3y * t + c2y) * t + c1y;
  if (dx == 0.0f) {
    return std::fabs(dy);
  }
  if (dy == 0.0f) {
    return std::fabs(dx);
  }
  return std::sqrt(dx * dx + dy * dy);
}

}  // namespace

float ContourSegment::BezComputeEndForArclen(float arclen, float step,
                                             float t_cur, float* out_param,
                                             float* out_unused) const {
  (void)out_unused;
  if (arclen == 0.0f) {
    *out_param = t_cur;
    return 0.0f;
  }
  AimPoint coeffs[4];
  BezComputeCubicPolyCoeffs(coeffs, pts);
  const float c1x = coeffs[1].x;
  const float c1y = coeffs[1].y;
  const float c2x = coeffs[2].x * 2.0f;
  const float c2y = coeffs[2].y * 2.0f;
  const float c3x = coeffs[3].x * 3.0f;
  const float c3y = coeffs[3].y * 3.0f;
  float speed0 = BezSpeedAt(c1x, c1y, c2x, c2y, c3x, c3y, t_cur);
  float t = t_cur;
  const float t_end_saved = t_end;
  if (t_end_saved <= t_cur) {
    *out_param = t_end_saved;
    return arclen;
  }
  float step_cur = step;
  while (true) {
    const float t_raw = t + step_cur;
    const bool clamped = t_end_saved < t_raw;
    const float t_next = std::min(t_end_saved, t_raw);
    if (clamped) {
      step_cur = step_cur - (t_raw - t_end_saved);
    }
    const float speed1 = BezSpeedAt(c1x, c1y, c2x, c2y, c3x, c3y, t_next);
    const float est = (speed0 + speed1) * step_cur * 0.5f;
    if (est >= arclen) {
      const float diff = speed1 - speed0;
      float delta;
      if (speed0 > std::fabs(diff) * 100.0f) {
        delta = arclen * step_cur / est;
      } else {
        const float a1 = speed0 * step_cur;
        const float sd = step_cur * diff;
        float val = arclen * sd;
        val = val + val;
        val = a1 * a1 + val;
        const float root = val < 0.0f ? std::sqrt(val) : std::sqrt(val);
        delta = (root - a1) / diff;  // binary divides by diff (0x51b4c8)
        if (delta < 0.0f) {
          delta = 0.0f;
        }
      }
      t += delta;
      *out_param = std::min(1.0f, t);
      return 0.0f;
    }
    arclen -= est;
    if (t_end_saved > t_next) {
      speed0 = speed1;
      t = t_next;
    } else {
      *out_param = t_end_saved;
      return arclen;
    }
  }
}

void ContourSegment::BezPlayIntoPath(SdkPath* out, bool reversed) const {
  // 0x51b0fb..0x51b1fb: full-range playback when t_start==0 && t_end==1,
  // otherwise the section control points from ComputeBezSection.
  AimPoint q[4];
  if (t_start == 0.0f && t_end == 1.0f) {
    q[0] = pts[0];
    q[1] = pts[1];
    q[2] = pts[2];
    q[3] = pts[3];
  } else {
    ComputeBezSection(pts, t_start, t_end, q);
  }
  std::vector<SdkSeg> sp;
  if (reversed) {
    SdkSeg m;
    m.kind = 0;
    m.p0 = Pt{q[0].x, q[0].y};
    sp.push_back(m);
  }
  SdkSeg c;
  c.kind = 2;
  c.p0 = Pt{q[1].x, q[1].y};
  c.p1 = Pt{q[2].x, q[2].y};
  c.p2 = Pt{q[3].x, q[3].y};
  sp.push_back(c);
  out->push_back(std::move(sp));
}

void Contour::PlayIntoPath(SdkPath* out, bool reversed) const {
  if (segments.empty()) {
    return;
  }
  segments[0].IsBezier()
      ? segments[0].BezPlayIntoPath(out, reversed)
      : segments[0].LinePlayIntoPath(out, reversed);
  for (size_t i = 1; i < segments.size(); ++i) {
    segments[i].IsBezier() ? segments[i].BezPlayIntoPath(out, false)
                           : segments[i].LinePlayIntoPath(out, false);
  }
  if (closed && !out->empty() && !out->back().empty() &&
      out->back().back().kind != 3 && !out->front().empty()) {
    const Pt start = out->front().front().p0;
    SdkSeg l;
    l.kind = 1;
    l.p0 = start;
    out->back().push_back(l);
    SdkSeg c;
    c.kind = 3;
    out->back().push_back(c);
  }
}

void Contour::Reverse() {
  std::reverse(segments.begin(), segments.end());
  for (ContourSegment& s : segments) {
    s.Reverse();
  }
}

void Contour::Reset() {
  segments.clear();
  closed = false;
}

int Contour::ClipRegionCode(const AimPoint& p, const Rect& r) {
  if (r.left > p.x) {
    if (r.bottom > p.y) {
      return 1;
    }
    return (p.y <= r.top) ? 8 : 7;
  }
  if (p.x > r.right) {
    if (r.bottom > p.y) {
      return 3;
    }
    return (p.y > r.top) ? 5 : 4;
  }
  if (r.bottom > p.y) {
    return 2;
  }
  return (p.y <= r.top) ? 0 : 6;
}

bool Contour::HandleSegmentClipping(const AimPoint& a, const AimPoint& b,
                                    const Rect& clip, bool check_pts,
                                    const AimPoint* c1, const AimPoint* c2) {
  const int code_a = ClipRegionCode(a, clip);
  const int code_b = ClipRegionCode(b, clip);
  if (code_a == code_b) {
    if (!check_pts) {
      return true;
    }
    if (c1 != nullptr && ClipRegionCode(*c1, clip) != code_a) {
      // fall through to connect/append
    } else if (c2 != nullptr && ClipRegionCode(*c2, clip) != code_a) {
      // fall through to connect/append
    } else {
      return true;
    }
  }
  if (!segments.empty()) {
    const ContourSegment& last = segments.back();
    const AimPoint p = last.IsBezier()
                           ? last.BezGetPointAtParam(last.t_end)
                           : last.LineGetPointAtParam(last.t_end);
    if (p.x == a.x && p.y == a.y) {
      return false;
    }
    ContourSegment s;
    s.pts[0] = p;
    s.pts[1] = a;
    s.t_start = 0.0f;
    s.t_end = 1.0f;
    s.flags = 0;
    segments.push_back(s);
  }
  return false;
}

void Contour::Close(const AimPoint& start, const AimPoint& end,
                    const Rect* clip) {
  bool inside = true;
  if (clip != nullptr) {
    inside = !(clip->left > end.x) && !(end.x > clip->right) &&
             !(clip->bottom > end.y) && !(end.y > clip->top);
  }
  if (!inside) {
    closed = false;
    if (HandleSegmentClipping(start, end, *clip, false)) {
      return;
    }
  } else {
    closed = true;
    if (!segments.empty()) {
      ContourSegment& last = segments.back();
      const AimPoint p = last.IsBezier()
                             ? last.BezGetPointAtParam(last.t_end)
                             : last.LineGetPointAtParam(last.t_end);
      const float diff_x = std::fabs(p.x - end.x);
      const float diff_y = std::fabs(p.y - end.y);
      const float tol_x = std::fabs(p.x) * 1.1920929e-7f * 16.0f;
      const float tol_y = std::fabs(p.y) * 1.1920929e-7f * 16.0f;
      if (diff_x <= tol_x && diff_y <= tol_y) {
        last.pts[last.IsBezier() ? 3 : 1] = end;
        return;
      }
    }
    if (clip != nullptr &&
        HandleSegmentClipping(start, end, *clip, false)) {
      return;
    }
  }
  ContourSegment s;
  s.pts[0] = start;
  s.pts[1] = end;
  s.t_start = 0.0f;
  s.t_end = 1.0f;
  s.flags = 6;
  segments.push_back(s);
}

void Contour::ComputeEndForArclen(float arclen, float unused,
                                  const Position& pos, Position* out,
                                  bool* ended, float* out_remaining) const {
  *out = pos;
  float remaining = arclen;
  while (true) {
    if (out->segment >= segments.size()) {
      *ended = false;
      *out_remaining = remaining;
      return;
    }
    const ContourSegment& seg = segments[out->segment];
    float new_param = out->param;
    if (seg.IsBezier()) {
      remaining = seg.BezComputeEndForArclen(remaining, unused, out->param,
                                             &new_param, nullptr);
    } else {
      remaining = seg.LineComputeEndForArclen(remaining, unused, out->param,
                                              &new_param, nullptr);
    }
    out->param = new_param;
    if (remaining == 0.0f) {
      break;
    }
    if (out->segment + 1 >= segments.size()) {
      break;
    }
    ++out->segment;
    out->param = segments[out->segment].t_start;
    *out_remaining = remaining;
  }
  *out_remaining = remaining;
  if (remaining == 0.0f) {
    *ended = false;
    return;
  }
  const ContourSegment& last_seg = segments.back();
  *ended = (out->segment == segments.size() - 1) &&
           (out->param == last_seg.t_end);
}

void Contour::AppendLineSegment(const AimPoint& a, const AimPoint& b,
                                uint32_t flags) {
  ContourSegment s;
  s.pts[0] = a;
  s.pts[1] = b;
  s.t_start = 0.0f;
  s.t_end = 1.0f;
  s.flags = flags & ~1u;
  segments.push_back(s);
}

void Contour::AppendBezierSegment(const AimPoint* pts, uint32_t flags) {
  ContourSegment s;
  for (int i = 0; i < 4; ++i) {
    s.pts[i] = pts[i];
  }
  s.t_start = 0.0f;
  s.t_end = 1.0f;
  s.flags = flags | 1u;
  segments.push_back(s);
}

void Contour::AppendContourSubsection(const Contour& src,
                                      const Position& start,
                                      const Position& end) {
  if (src.segments.empty()) {
    return;
  }
  if (start.segment == end.segment) {
    ContourSegment s = src.segments[start.segment];
    s.t_start = start.param;
    s.t_end = end.param;
    segments.push_back(std::move(s));
    return;
  }
  {
    ContourSegment s = src.segments[start.segment];
    s.t_start = start.param;
    s.t_end = 1.0f;
    segments.push_back(std::move(s));
  }
  for (uint64_t i = start.segment + 1; i < end.segment; ++i) {
    ContourSegment s = src.segments[i];
    s.t_start = 0.0f;
    s.t_end = 1.0f;
    segments.push_back(std::move(s));
  }
  {
    ContourSegment s = src.segments[end.segment];
    s.t_start = 0.0f;
    s.t_end = end.param;
    segments.push_back(std::move(s));
  }
}

void Contour::AppendContourSegment(const ContourSegment& seg) {
  segments.push_back(seg);
}

void Contour::AppendUserLineSegment(const AimPoint& a, const AimPoint& b,
                                    const Rect* clip) {
  if (clip != nullptr &&
      HandleSegmentClipping(a, b, *clip, /*check_pts=*/false)) {
    return;
  }
  AppendLineSegment(a, b, 6u);
}

void Contour::AppendSubsection(const ContourSegment& seg, float t0,
                               float t1) {
  ContourSegment s = seg;
  s.t_start = t0;
  s.t_end = t1;
  segments.push_back(std::move(s));
}

namespace {

// Constants read from the SDK .rodata (addresses are binary VAs).
constexpr float kBezEps = 1.1920928955078125e-07f;   // 0x64055c FLT_EPSILON
constexpr float kBezSixteen = 16.0f;                 // 0x6405b0
constexpr float kBezRootLow = 1.9073486328125e-06f;  // 0x64067c 2^-19
constexpr float kBezRootHigh = 0.9999980926513672f;  // 0x6407a8 1 - 2^-19

/// `FindBezRoots` (0x5199e0): the roots of `B'(t) = A t^2 + B t + C` that lie
/// strictly inside `(2^-19, 1 - 2^-19)`, returned in ascending order.
///
/// `A = 3*(p3 - 3*(p2-p1) - p0)`, `B = 2*3*(p2 - 2*p1 + p0)`, `C = 3*(p1-p0)`.
/// When `|A|` is below the binary tolerance the quadratic collapses to the
/// linear `B t + C = 0` and the single root is accepted when `0 < t < 1`
/// (float32 order follows the listing).
///
/// @param p0 First control value.
/// @param p1 Second control value.
/// @param p2 Third control value.
/// @param p3 Fourth control value.
/// @param roots Receives the accepted roots (capacity 2).
/// @returns Number of roots written (0..2).
int FindBezRoots(float p0, float p1, float p2, float p3, float* roots) {
  const float c3 = (p3 - (p2 - p1) * 3.0f) - p0;
  const float c1 = (p1 - p0) * 3.0f;
  const float c2 = (p2 - p1) * 3.0f - c1;
  const float a = c3 * 3.0f;
  const float b = c2 + c2;
  const float c = c1;
  float m = std::fabs(a);
  m = std::fmax(m, std::fabs(b));
  m = std::fmax(m, std::fabs(c));
  const float tol = (m * kBezEps) * kBezSixteen;
  if (tol >= std::fabs(a)) {
    if (tol >= std::fabs(b) || b == 0.0f) {
      return 0;
    }
    const float root = -c / b;
    roots[0] = root;
    return (root > 0.0f && root < 1.0f) ? 1 : 0;
  }
  const float disc = (b * b) + (c * a) * -4.0f;
  if (disc < 0.0f) {
    return 0;
  }
  const float sq = std::sqrt(disc);
  const float two_a = a + a;
  const float s = (two_a < 0.0f) ? -sq : sq;
  const float r1 = ((-b) - s) / two_a;
  int count = 0;
  if (r1 > kBezRootLow && r1 < kBezRootHigh) {
    roots[count++] = r1;
  }
  const float r2 = (s - b) / two_a;
  if (r2 > kBezRootLow && r2 < kBezRootHigh) {
    roots[count++] = r2;
  }
  return count;
}

}  // namespace

int ComputeBezExtrema1D(float* tOut, bool* flagOut, float p0, float p1,
                        float p2, float p3) {
  tOut[0] = 0.0f;
  if (p0 == p1) {
    flagOut[0] = true;
    if (p2 == p3) {
      tOut[1] = 1.0f;
      flagOut[1] = true;
      return 2;
    }
    // p0 == p1, p2 != p3 (0x51d695): t = 0 is an extremum; add the other root.
    float a = (p3 + (p2 - p1) * -3.0f) - p0;
    float b = (p2 - (p1 + p1)) + p0;
    b = b + b;
    const float signed_b = (a < 0.0f) ? -b : b;
    int eax = 1;
    if (signed_b < 0.0f) {
      const float abs_a = std::fmax(-a, a);
      const float neg = -signed_b;
      if (abs_a > neg) {
        tOut[1] = neg / abs_a;
        flagOut[1] = true;
        eax = 2;
      }
    }
    tOut[eax] = 1.0f;
    flagOut[eax] = false;
    return eax + 1;
  }
  if (p2 == p3) {
    // p0 != p1, p2 == p3 (0x51d60b): t = 1 is an extremum; add the other root.
    flagOut[0] = false;
    float a = (p3 + (p2 - p1) * -3.0f) - p0;
    float b = (p2 - (p1 + p1)) + p0;
    b = b + b;
    const float signed_b = (a < 0.0f) ? -b : b;
    int eax = 1;
    const float abs_a = std::fmax(-a, a);
    const float q = signed_b + abs_a;
    if (q < 0.0f) {
      const float neg = -q;
      if (abs_a > neg) {
        tOut[1] = neg / abs_a;
        flagOut[1] = true;
        eax = 2;
      }
    }
    tOut[eax] = 1.0f;
    flagOut[eax] = true;
    return eax + 1;
  }
  // General case (0x51d714): t = 0, the interior roots, then the t = 1
  // sentinel.
  flagOut[0] = false;
  float roots[2];
  const int nr = FindBezRoots(p0, p1, p2, p3, roots);
  int eax = 1;
  // The binary re-checks each root against the open interval (0, 1) before
  // storing it (0x51d7bd / 0x51d76b for roots[0], 0x51d770 for roots[1]):
  // `ucomiss root, 0` then `jbe` (skip) and `ucomiss 1.0, root` then `jbe`
  // (skip). `FindBezRoots` already rejects roots outside (2^-19, 1-2^-19), so
  // this only matters for roots within 2^-19 of an endpoint.
  for (int i = 0; i < nr; ++i) {
    const float r = roots[i];
    if (!(r > 0.0f) || !(r < 1.0f)) {
      continue;
    }
    tOut[eax] = r;
    flagOut[eax] = true;
    ++eax;
  }
  tOut[eax] = 1.0f;
  flagOut[eax] = false;
  return eax + 1;
}

int ComputeBezMonotonicTValData(BezMonotonicTValData* out,
                                const AimPoint* pts) {
  float xT[4];
  bool xF[4];
  float yT[4];
  bool yF[4];
  const int nx =
      ComputeBezExtrema1D(xT, xF, pts[0].x, pts[1].x, pts[2].x, pts[3].x);
  const int ny =
      ComputeBezExtrema1D(yT, yF, pts[0].y, pts[1].y, pts[2].y, pts[3].y);

  out->entries[0].t = 0.0f;
  out->entries[0].flags = 0u;
  int count = 0;
  int xi = 0;
  int yi = 0;
  while (xi < nx || yi < ny) {
    bool take_y;
    if (xi >= nx) {
      take_y = true;
    } else if (yi >= ny) {
      take_y = false;
    } else {
      take_y = yT[yi] < xT[xi];
    }
    if (!take_y) {
      const float xv = xT[xi];
      if (xv == out->entries[count].t) {
        if (xF[xi]) {
          out->entries[count].flags |= 1u;
        }
      } else {
        out->entries[count + 1].t = xv;
        out->entries[count + 1].flags = xF[xi] ? 1u : 0u;
        ++count;
      }
      ++xi;
    } else {
      const float yv = yT[yi];
      if (yv == out->entries[count].t) {
        if (yF[yi]) {
          out->entries[count].flags |= 2u;
        }
      } else {
        out->entries[count + 1].t = yv;
        out->entries[count + 1].flags = yF[yi] ? 2u : 0u;
        ++count;
      }
      ++yi;
    }
  }
  out->count = count + 1;
  return count + 1;
}

}  // namespace pdf_flatten
