// AGM OffsetComputerLoop subsystem port — implementation.
//
// Every float expression is written in float32 and in the binary's operand
// order.  Binary virtual addresses are cited per function.  Object field
// offsets are documented in offset_computer.hpp.

#include "offset_computer.hpp"

#include <cmath>
#include <cstddef>
#include <cstring>

namespace pdf_flatten {

namespace {

// Scalar constants decoded from .rodata (objdump addresses).
constexpr float kHalf = 0.5f;             // 0x64053c
constexpr float kEps = 1.1920929e-07f;    // 0x64055c FLT_EPSILON
constexpr float kThree = 3.0f;            // 0x6405b8
constexpr float kSixteen = 16.0f;         // 0x6405b0
constexpr float kOneSixth = 0.1666666716337204f;  // 0x6407b8
constexpr float kSix = 6.0f;              // 0x5fcf90
constexpr float kTwoPow11 = 0.00048828125f;       // 0x6407bc 2^-11
constexpr float kTwoPow15 = 3.0517578125e-05f;    // 0x6407c0 2^-15
constexpr float kNudge = 0.0010000000474974513f;  // 0x640520
constexpr float kOneEighth = 0.125f;

// Interpolation tables (gInterpConst 0x66f740, gInterpTCubed 0x66f7f0,
// gInterpOneMinusTCubed 0x66f8a0).  Each is stored as its exact float32 bit
// pattern; row n (sample count) starts at float index 6*n and holds n values.
// Rows only exist for n in 0..6 (the shipped tables' usable extent).
constexpr uint32_t kInterpConstBits[44] = {
    0x00000000, 0x00000000, 0x00000000, 0x00000000, 0x00000000, 0x00000000,
    0x00000000, 0x00000000, 0x00000000, 0x00000000, 0x00000000, 0x00000000,
    0x40400000, 0xbfc00000, 0x00000000, 0x00000000, 0x00000000, 0x00000000,
    0x400fe53b, 0x3f20a0a1, 0xbfa751fd, 0x00000000, 0x00000000, 0x00000000,
    0x3fdacdad, 0x3f966d67, 0xbe5acdad, 0xbf88c08c, 0x00000000, 0x00000000,
    0x3faa23ec, 0x3f9fd592, 0x3ed57f81, 0xbf01e478, 0xbf5dabac, 0x00000000,
    0x3f875262, 0x3f964151, 0x3f33effd, 0xbb3cc96e, 0xbf172d4d, 0xbf350b2b,
    0x00000000, 0x00000000};

constexpr uint32_t kInterpTCubedBits[44] = {
    0x00000000, 0x00000000, 0x00000000, 0x00000000, 0x00000000, 0x00000000,
    0x00000000, 0x00000000, 0x00000000, 0x00000000, 0x00000000, 0x00000000,
    0x3d17b426, 0x3e97b426, 0x00000000, 0x00000000, 0x00000000, 0x00000000,
    0x3c800000, 0x3e000000, 0x3ed80000, 0x00000000, 0x00000000, 0x00000000,
    0x3c03126f, 0x3d83126f, 0x3e5d2f1b, 0x3f03126f, 0x00000000, 0x00000000,
    0x3b97b426, 0x3d17b426, 0x3e000000, 0x3e97b426, 0x3f1425ed, 0x00000000,
    0x3b3f112b, 0x3cbf112b, 0x3da1367c, 0x3e3f112b, 0x3eba96c4, 0x3f21367c,
    0x00000000, 0x00000000};

constexpr uint32_t kInterpOneMinusTCubedBits[44] = {
    0x00000000, 0x00000000, 0x00000000, 0x00000000, 0x00000000, 0x00000000,
    0x00000000, 0x00000000, 0x00000000, 0x00000000, 0x00000000, 0x00000000,
    0x3e97b426, 0x3d17b426, 0x00000000, 0x00000000, 0x00000000, 0x00000000,
    0x3ed80000, 0x3e000000, 0x3c800000, 0x00000000, 0x00000000, 0x00000000,
    0x3f03126f, 0x3e5d2f1b, 0x3d83126f, 0x3c03126f, 0x00000000, 0x00000000,
    0x3f1425ed, 0x3e97b426, 0x3e000000, 0x3d17b426, 0x3b97b426, 0x00000000,
    0x3f21367c, 0x3eba96c4, 0x3e3f112b, 0x3da1367c, 0x3cbf112b, 0x3b3f112b,
    0x00000000, 0x00000000};

/// Reinterprets a float32 bit pattern as a float (exact table decode).
///
/// @param bits IEEE-754 binary32 bit pattern.
/// @returns The float value.
float FromBits(uint32_t bits) {
  float f;
  std::memcpy(&f, &bits, sizeof(f));
  return f;
}

/// The binary's axis-aligned hypot: checks the y component first, then x.
///
/// @param x First component.
/// @param y Second component (tested first, matching `movshdup`/`-y`).
/// @returns `|x|`, `|y|` or `sqrt(x²+y²)`.
float Len2(float x, float y) {
  if (y == 0.0f) {
    return std::fabs(x);
  }
  if (x == 0.0f) {
    return std::fabs(y);
  }
  return std::sqrt(x * x + y * y);
}

}  // namespace

// ---------------------------------------------------------------------------
// OffsetComputerParams
// ---------------------------------------------------------------------------

OffsetComputerParams::OffsetComputerParams(float stroke_width_user,
                                           float user_space_precision,
                                           uint64_t interp_sample_count,
                                           bool flag_in) {
  halfwidth = stroke_width_user * kHalf;              // 0x52282a
  halfwidth_sq = halfwidth * halfwidth;               // 0x52285c
  precision = user_space_precision;                   // 0x522846
  interp_samples = interp_sample_count;               // 0x52284b
  threshold = 0.0f;                                   // 0x522869
  flag = flag_in;                                     // 0x522858
}

// ---------------------------------------------------------------------------
// OffsetComputerLoop
// ---------------------------------------------------------------------------

// Static layout assertions mirror the disassembly-derived offsets.
static_assert(offsetof(OffsetComputerLoop, params) == 0x00, "params +0x00");
static_assert(offsetof(OffsetComputerLoop, reversed) == 0x08, "reversed +0x08");
static_assert(offsetof(OffsetComputerLoop, segment) == 0x10, "segment +0x10");
static_assert(offsetof(OffsetComputerLoop, ctrl) == 0x18, "ctrl +0x18");
static_assert(offsetof(OffsetComputerLoop, center) == 0x38, "center +0x38");
static_assert(offsetof(OffsetComputerLoop, is_bezier) == 0x40, "is_bezier +0x40");
static_assert(offsetof(OffsetComputerLoop, t_start) == 0x44, "t_start +0x44");
static_assert(offsetof(OffsetComputerLoop, t_end) == 0x48, "t_end +0x48");
static_assert(offsetof(OffsetComputerLoop, t_cur) == 0x4c, "t_cur +0x4c");
static_assert(offsetof(OffsetComputerLoop, counter) == 0x50, "counter +0x50");
static_assert(offsetof(OffsetComputerLoop, unreliable_tangent_length) == 0x58,
              "unreliable +0x58");
static_assert(offsetof(OffsetComputerLoop, coeffs) == 0x5c, "coeffs +0x5c");
static_assert(offsetof(OffsetComputerLoop, done) == 0x7c, "done +0x7c");
static_assert(offsetof(OffsetComputerLoop, off) == 0x80, "off +0x80");
static_assert(offsetof(OffsetComputerLoop, piece_t0) == 0xa0, "piece_t0 +0xa0");
static_assert(offsetof(OffsetComputerLoop, piece_p0) == 0xa4, "piece_p0 +0xa4");
static_assert(offsetof(OffsetComputerLoop, piece_t1) == 0xac, "piece_t1 +0xac");
static_assert(offsetof(OffsetComputerLoop, piece_p1) == 0xb0, "piece_p1 +0xb0");

AimPoint OffsetComputerLoop::CubicPolyEvaluate(const AimPoint* coeffs, float t) {
  // CubicPolyEvaluate 0x519ce0: Horner ((c3 t + c2) t + c1) t + c0.
  AimPoint r;
  r.x = ((coeffs[3].x * t + coeffs[2].x) * t + coeffs[1].x) * t + coeffs[0].x;
  r.y = ((coeffs[3].y * t + coeffs[2].y) * t + coeffs[1].y) * t + coeffs[0].y;
  return r;
}

AimPoint OffsetComputerLoop::ComputeBezHalf(const AimPoint* ctrl) {
  // ComputeBezHalf 0x519cb0: 0.125 * ((P1 + P2) * 3 + P0 + P3).
  AimPoint r;
  r.x = ((ctrl[1].x + ctrl[2].x) * kThree + ctrl[0].x + ctrl[3].x) * kOneEighth;
  r.y = ((ctrl[1].y + ctrl[2].y) * kThree + ctrl[0].y + ctrl[3].y) * kOneEighth;
  return r;
}

bool OffsetComputerLoop::BezIsMonotonicInDirection(const AimPoint& dir,
                                                   const AimPoint* ctrl) {
  // BezIsMonotonicInDirection 0x51a2f0.
  const float c1x = (ctrl[1].x - ctrl[0].x) * kThree;
  const float c1y = (ctrl[1].y - ctrl[0].y) * kThree;
  const float c2x = (ctrl[2].x - (ctrl[1].x + ctrl[1].x) + ctrl[0].x) * kThree;
  const float c2y = (ctrl[2].y - (ctrl[1].y + ctrl[1].y) + ctrl[0].y) * kThree;
  const float c3x = (ctrl[3].x - (ctrl[2].x - ctrl[1].x) * kThree) - ctrl[0].x;
  const float c3y = (ctrl[3].y - (ctrl[2].y - ctrl[1].y) * kThree) - ctrl[0].y;

  const float a1 = c1x * dir.x + c1y * dir.y;
  const float a2 = c2x * dir.x + c2y * dir.y;
  const float a3 = (c3x * dir.x + c3y * dir.y) * kThree;

  // disc = (2*a2)^2 + a1*a3*(-4); if disc < 0 -> monotonic (true).
  const float two_a2 = a2 + a2;
  const float disc = two_a2 * two_a2 + a1 * a3 * (-4.0f);
  if (0.0f > disc) {
    return true;
  }
  if ((a3 + two_a2 + a1) * a1 <= 0.0f) {
    return false;
  }
  const bool neg3 = a3 < 0.0f;
  const float t = neg3 ? -a1 : a1;
  if (0.0f > t) {
    return true;
  }
  const float u = neg3 ? -two_a2 : two_a2;
  const float abs_a3 = std::fabs(a3);
  const bool mask = (abs_a3 < t) || (0.0f < u);
  return (-2.0f * abs_a3 > u) || mask;
}

uint32_t OffsetComputerLoop::between(float value, float a, float b) {
  // between 0x524370: 0xffffff01 when value in the inclusive range, else 0.
  if (a < b) {
    return (a <= value && value <= b) ? 0xffffff01u : 0u;
  }
  return (b <= value && value <= a) ? 0xffffff01u : 0u;
}

void OffsetComputerLoop::snapPointToBetweenInDir(AimPoint* point,
                                                 const AimPoint& dir,
                                                 const AimPoint& p,
                                                 const AimPoint& q) const {
  // snapPointToBetweenInDir 0x5242a0.
  const float s = point->x * dir.x + point->y * dir.y;
  const float a = p.x * dir.x + p.y * dir.y;
  const float b = q.x * dir.x + q.y * dir.y;
  const float lo = a < b ? a : b;
  const float hi = a < b ? b : a;
  if (lo <= s && s <= hi) {
    return;
  }
  const float da = a - s;
  const float db = b - s;
  const float dnear = (std::fabs(da) < std::fabs(db)) ? da : db;
  const float span = a - b;
  const float nud = (0.0f < dnear) ? std::fabs(span) : -span;
  const float delta = nud * kNudge + dnear;
  point->x += dir.x * delta;
  point->y += dir.y * delta;
}

bool OffsetComputerLoop::offsetCannotBeMadeMonotonicInDirection(
    const AimPoint& dir, AimPoint* ctrl) const {
  // offsetCannotBeMadeMonotonicInDirection 0x524000.
  const float len = Len2(dir.x, dir.y);
  if (len == 0.0f) {
    return false;
  }
  const AimPoint d{dir.x / len, dir.y / len};
  snapPointToBetweenInDir(&ctrl[1], d, ctrl[0], ctrl[3]);
  snapPointToBetweenInDir(&ctrl[2], d, ctrl[0], ctrl[3]);
  return !BezIsMonotonicInDirection(d, ctrl);
}

float OffsetComputerLoop::computeUnreliableTangentLength() const {
  // computeUnreliableTangentLength 0x5229f0 (returns float32 in xmm0).
  if (!is_bezier) {
    return 0.0f;
  }
  const float sum = std::fabs(coeffs[1].x) + std::fabs(coeffs[1].y) +
                    (std::fabs(coeffs[2].x) + std::fabs(coeffs[2].y)) * 2.0f +
                    (std::fabs(coeffs[3].x) + std::fabs(coeffs[3].y)) * kThree;
  float v = std::fabs(sum * kOneSixth);
  v = v * kEps * kSixteen * params->halfwidth / params->precision;
  return v;
}

OffsetComputerLoop::OffsetComputerLoop(const OffsetComputerParams& p,
                                       const ContourSegment& seg, bool rev)
    : params(&p), reversed(rev), segment(&seg) {
  // OffsetComputerLoop ctor 0x522880.
  float ts = seg.t_start;
  float te = seg.t_end;
  if (rev) {
    const float a = 1.0f - te;
    const float b = 1.0f - ts;
    ts = a;
    te = b;
  }
  t_start = ts;   // +0x44
  t_end = te;     // +0x48
  t_cur = ts;     // +0x4c
  counter = 0;    // +0x50
  done = false;   // +0x7c
  is_bezier = (seg.flags & 1u) != 0;  // +0x40

  // The binary dispatches a virtual GetControlPoints(out, reversed); the port
  // calls the ContourSegment method directly.
  seg.GetControlPoints(ctrl, rev);  // writes 2 or 4 points at +0x18

  if (is_bezier) {
    // Recenter on (ctrl[3] + ctrl[0]) / 2, storing the offset at +0x38.
    center.x = (ctrl[3].x + ctrl[0].x) * kHalf;
    center.y = (ctrl[3].y + ctrl[0].y) * kHalf;
    for (int i = 0; i < 4; ++i) {
      ctrl[i].x = ctrl[i].x - center.x;
      ctrl[i].y = ctrl[i].y - center.y;
    }
    ContourSegment::BezComputeCubicPolyCoeffs(coeffs, ctrl);  // +0x5c
    unreliable_tangent_length = computeUnreliableTangentLength();  // +0x58
  } else {
    center = AimPoint{0.0f, 0.0f};
    unreliable_tangent_length = 0.0f;
  }
}

bool OffsetComputerLoop::GetNextOffset() {
  // GetNextOffset 0x522a90.
  const uint64_t old = counter;
  const uint64_t c = ++counter;
  if (c <= 0x3fffull) {
    if (t_start != t_end) {
      if (t_cur != t_end) {
        getNextOffset();
        return true;
      }
    } else if (old == 0) {
      getNextOffset();
      return true;
    }
    done = false;
  }
  return false;
}

void OffsetComputerLoop::getNextOffset() {
  // getNextOffset 0x522ae0.
  if (is_bezier) {
    done = nextBezierOffset();      // +0x7c
    t_cur = piece_t1;               // [0x4c] = [0xac]
    return;
  }
  // Inline line path.
  piece_t0 = t_cur;                 // +0xa0
  piece_t1 = t_end;                 // +0xac
  const bool r = LineOffsetCore(ctrl[0], ctrl[1], t_cur, t_end);
  done = r;
  t_cur = t_end;
}

bool OffsetComputerLoop::LineOffsetCore(const AimPoint& a, const AimPoint& b,
                                        float ta, float tb) {
  // 0x522f10 / 0x523010 / 0x5231b0 shared line body.
  const float dx = b.x - a.x;
  const float dy = b.y - a.y;
  const float len = Len2(dx, dy);
  if (len <= params->threshold) {
    return false;
  }
  const float k = params->halfwidth / len;
  const float perp_x = -dy * k;
  const float perp_y = dx * k;

  piece_p0.x = a.x + ta * dx;
  piece_p0.y = a.y + ta * dy;
  piece_p1.x = a.x + tb * dx;
  piece_p1.y = a.y + tb * dy;

  off[0].x = piece_p0.x + perp_x;
  off[0].y = piece_p0.y + perp_y;
  off[1].x = piece_p1.x + perp_x;
  off[1].y = piece_p1.y + perp_y;
  return true;
}

bool OffsetComputerLoop::nextLineOffset() {
  // nextLineOffset 0x522f10.
  piece_t0 = t_cur;
  piece_t1 = t_end;
  return LineOffsetCore(ctrl[0], ctrl[1], t_cur, t_end);
}

bool OffsetComputerLoop::nextLineOffset(const AimPoint& a, const AimPoint& b,
                                        float ta, float tb) {
  // nextLineOffset 0x5231b0.
  return LineOffsetCore(a, b, ta, tb);
}

bool OffsetComputerLoop::nextLineOffsetInner(const AimPoint& a,
                                             const AimPoint& b, float ta,
                                             float tb) {
  // nextLineOffsetInner 0x523010 (identical body to the 4-float overload).
  return LineOffsetCore(a, b, ta, tb);
}

bool OffsetComputerLoop::getOffsetVector(AimPoint* out,
                                         const AimPoint& tangent) const {
  // getOffsetVector 0x523110.
  const float tx = tangent.x;
  const float ty = tangent.y;
  const float len = Len2(tx, ty);
  out->x = -ty;  // unnormalised perpendicular, written before the length test
  out->y = tx;
  if (len <= params->threshold) {
    return false;
  }
  const float k = params->halfwidth / len;
  out->x = -ty * k;
  out->y = tx * k;
  return true;
}

bool OffsetComputerLoop::computeOffsetVector(AimPoint* out, float t) const {
  // computeOffsetVector 0x5232a0.
  AimPoint tan;
  if (!computeTangent(&tan, t, false)) {
    return false;
  }
  return getOffsetVector(out, tan);
}

bool OffsetComputerLoop::computeTangent(AimPoint* out, float t,
                                        bool force) const {
  // computeTangent 0x523d80.
  float thr = 0.0f;
  if (!force) {
    thr = params->threshold;                       // params +0x18
    if (params->threshold < unreliable_tangent_length) {
      thr = unreliable_tangent_length;             // this +0x58
    }
  }

  if (is_bezier) {
    // First candidate: derivative c1 + 2 c2 t + 3 c3 t^2.
    float tx = (coeffs[2].x + coeffs[2].x + coeffs[3].x * kThree * t) * t +
               coeffs[1].x;
    float ty = (coeffs[2].y + coeffs[2].y + coeffs[3].y * kThree * t) * t +
               coeffs[1].y;
    out->x = tx;
    out->y = ty;
    if (thr < std::fabs(ty) + std::fabs(tx)) {
      return true;
    }

    // Reference direction: piece chord, or c1 + c2 + c3 when the chord is 0.
    float rx = piece_p1.x - piece_p0.x;
    float ry = piece_p1.y - piece_p0.y;
    if (std::fabs(ry) + std::fabs(rx) == 0.0f) {
      rx = coeffs[1].x + coeffs[2].x + coeffs[3].x;
      ry = coeffs[1].y + coeffs[2].y + coeffs[3].y;
      if (std::fabs(ry) + std::fabs(rx) == 0.0f) {
        return false;
      }
    }

    // Second candidate: 2 c2 + 6 c3 t.
    float d2x = t * coeffs[3].x * kSix + coeffs[2].x + coeffs[2].x;
    float d2y = t * coeffs[3].y * kSix + coeffs[2].y + coeffs[2].y;
    out->x = d2x;
    out->y = d2y;
    if (std::fabs(d2y) + std::fabs(d2x) <= thr) {
      d2x = coeffs[3].x * kSix;
      d2y = coeffs[3].y * kSix;
      out->x = d2x;
      out->y = d2y;
      if (std::fabs(d2y) + std::fabs(d2x) <= thr) {
        return false;
      }
    }

    // Orientation: 2|dot| < |cross| -> reject; flip when dot < 0.
    const float dot = d2x * rx + ry * d2y;
    const float abs_dot = std::fabs(dot);
    if (abs_dot + abs_dot < std::fabs(d2x * ry - d2y * rx)) {
      return false;
    }
    if (dot < 0.0f) {
      out->x = -d2x;
      out->y = -d2y;
    }
    return true;
  }

  // Line: tangent is the segment delta.
  const float dx = ctrl[1].x - ctrl[0].x;
  const float dy = ctrl[1].y - ctrl[0].y;
  out->x = dx;
  out->y = dy;
  return thr < std::fabs(dy) + std::fabs(dx);
}

void OffsetComputerLoop::justComputeAnOffsetVectorAnyway(AimPoint* out,
                                                         float t) const {
  // justComputeAnOffsetVectorAnyway 0x523f20.
  AimPoint tan;
  computeTangent(&tan, t, true);
  const float len = Len2(tan.x, tan.y);
  const float k = params->halfwidth / len;
  if (0.0f < len) {
    out->x = -tan.y * k;
    out->y = tan.x * k;
  } else {
    out->x = params->halfwidth;
    out->y = 0.0f;
  }
}

bool OffsetComputerLoop::tryToComputeSingleOffsetBez(bool force) {
  // tryToComputeSingleOffsetBez 0x523390.
  piece_p0 = CubicPolyEvaluate(coeffs, piece_t0);  // +0xa4
  piece_p1 = CubicPolyEvaluate(coeffs, piece_t1);  // +0xb0

  // --- start offset vector (local_c8) ---
  AimPoint c8;
  {
    bool got = false;
    AimPoint tan;
    if (computeTangent(&tan, piece_t0, false)) {
      const float len = Len2(tan.x, tan.y);
      if (len > params->threshold) {
        const float k = params->halfwidth / len;
        c8.x = -tan.y * k;
        c8.y = tan.x * k;
        got = true;
      }
    }
    if (!got) {
      if (!force) {
        return false;
      }
      computeTangent(&tan, piece_t0, true);
      const float len = Len2(tan.x, tan.y);
      const float k = params->halfwidth / len;
      if (0.0f < len) {
        c8.x = -tan.y * k;
        c8.y = tan.x * k;
      } else {
        c8.x = params->halfwidth;
        c8.y = 0.0f;
      }
    }
  }

  off[0].x = piece_p0.x + c8.x;  // +0x80
  off[0].y = piece_p0.y + c8.y;
  off[1] = AimPoint{0.0f, 0.0f};  // +0x88
  off[2] = AimPoint{0.0f, 0.0f};  // +0x90

  // --- end offset vector (local_d8) ---
  AimPoint d8;
  {
    bool got = false;
    AimPoint tan;
    if (computeTangent(&tan, piece_t1, false)) {
      const float len = Len2(tan.x, tan.y);
      if (len > params->threshold) {
        const float k = params->halfwidth / len;
        d8.x = -tan.y * k;
        d8.y = tan.x * k;
        got = true;
      }
    }
    if (!got) {
      if (!force) {
        return false;
      }
      computeTangent(&tan, piece_t1, true);
      const float len = Len2(tan.x, tan.y);
      const float k = params->halfwidth / len;
      if (0.0f < len) {
        d8.x = -tan.y * k;
        d8.y = tan.x * k;
      } else {
        d8.x = params->halfwidth;
        d8.y = 0.0f;
      }
    }
  }
  off[3].x = piece_p1.x + d8.x;  // +0x98
  off[3].y = piece_p1.y + d8.y;

  // Tolerance: precision + 16*eps*(|off[0]|₁ + |off[3]|₁).
  const float tol = std::fabs(off[3].y) * kEps * kSixteen +
                    std::fabs(off[0].y) * kEps * kSixteen +
                    std::fabs(off[0].x) * kEps * kSixteen + 0.0f +
                    std::fabs(off[3].x) * kEps * kSixteen + params->precision;

  // Endpoint offsets nearly equal -> a degenerate straight fit.
  if (std::fabs(off[0].y - off[3].y) + std::fabs(off[0].x - off[3].x) < tol) {
    off[1] = off[0];
    off[2] = off[3];
    return true;
  }

  // --- least-squares fit of the interior control points ---
  // `interp_samples` is written as the constant 6 by both real producers:
  // `ARE_PathStrokerParams` (0x5272db) and `AGM4PathStrokerParams` (0x52743d)
  // both store the qword `6` into `PathStrokerParams+0x58`, and
  // `ScaledDownStrokerParams` (0x52749b) memcpy-preserves the field.  Rows
  // 0..6 of the shipped tables are therefore the only reachable ones; the
  // binary does not clamp `n`, so neither does this port (no invented clamp).
  const uint64_t n = params->interp_samples;
  AimPoint samples[6];
  if (n != 0) {
    const uint32_t* ci = &kInterpConstBits[6 * n];
    const uint32_t* t3 = &kInterpTCubedBits[6 * n];
    const uint32_t* o3 = &kInterpOneMinusTCubedBits[6 * n];
    // The step divisor is `cvtsi2ss` of `n+1` (0x5237e2..0x523810; the
    // `2*((x&1)|(x>>1))` block is only the unsigned-64->float fallback taken
    // when `n+1 >= 2^63`, unreachable here) and `step = (t1 - t0) / (n+1)` is
    // a true `divss` (0x52384c..0x523850), not a reciprocal multiply.
    const float step = (piece_t1 - piece_t0) / static_cast<float>(n + 1);

    float t = piece_t0;
    for (uint64_t i = 0; i < n; ++i) {
      t = t + step;

      AimPoint v;
      {
        bool ok = false;
        AimPoint tan;
        if (computeTangent(&tan, t, false)) {
          const float len = Len2(tan.x, tan.y);
          if (len > params->threshold) {
            const float k = params->halfwidth / len;
            v.x = -tan.y * k;
            v.y = tan.x * k;
            ok = true;
          }
        }
        if (!ok) {
          if (!force) {
            return false;
          }
          computeTangent(&tan, t, true);
          const float len = Len2(tan.x, tan.y);
          const float k = params->halfwidth / len;
          if (0.0f < len) {
            v.x = -tan.y * k;
            v.y = tan.x * k;
          } else {
            v.x = params->halfwidth;
            v.y = 0.0f;
          }
        }
      }

      const AimPoint p = CubicPolyEvaluate(coeffs, t);
      const AimPoint pt{p.x + v.x, p.y + v.y};
      samples[i] = pt;

      const float o = FromBits(o3[i]);
      const float q = FromBits(t3[i]);
      const float rx = pt.x - o * off[0].x - q * off[3].x;
      const float ry = pt.y - o * off[0].y - q * off[3].y;
      const float ca = FromBits(ci[i]);
      const float cb = FromBits(ci[n - 1 - i]);
      off[1].x += ca * rx;
      off[1].y += ca * ry;
      off[2].x += cb * rx;
      off[2].y += cb * ry;
    }
  }

  if (force) {
    return true;
  }

  // --- monotonicity / sampling validation ---
  const AimPoint dirS{-c8.y, c8.x};
  const bool monoS = BezIsMonotonicInDirection(dirS, off);
  if (!monoS) {
    if (offsetCannotBeMadeMonotonicInDirection(dirS, off)) {
      return false;
    }
  }

  const AimPoint dirE{-d8.y, d8.x};
  bool skip_poly = false;
  if (!BezIsMonotonicInDirection(dirE, off)) {
    if (offsetCannotBeMadeMonotonicInDirection(dirE, off)) {
      return false;
    }
  } else if (monoS && n < 3) {
    skip_poly = true;
  }

  if (!skip_poly) {
    AimPoint poly[4];
    ContourSegment::BezComputeCubicPolyCoeffs(poly, off);
    if (n != 0) {
      const float step = 1.0f / static_cast<float>(n + 1);
      float t = step;
      for (uint64_t i = 0; i < n; ++i) {
        const AimPoint q = CubicPolyEvaluate(poly, t);
        if (tol < std::fabs(samples[i].y - q.y) + std::fabs(samples[i].x - q.x)) {
          return false;
        }
        t = t + step;
      }
    }
  }

  if (n != 2) {
    return true;
  }

  // Special 2-sample midpoint check.
  const float tmid = (piece_t0 + piece_t1) * kHalf;
  AimPoint tan;
  if (!computeTangent(&tan, tmid, false)) {
    return false;
  }
  const float len = Len2(tan.x, tan.y);
  if (params->threshold >= len) {
    return false;
  }
  const float f = params->halfwidth / len;
  const AimPoint half = ComputeBezHalf(off);
  const AimPoint src = CubicPolyEvaluate(coeffs, tmid);
  const float ex = src.x - f * tan.y;
  const float ey = src.y + f * tan.x;
  const float diff = std::fabs(half.y - ey) + std::fabs(half.x - ex);
  return diff <= tol;
}

bool OffsetComputerLoop::nextBezierOffset() {
  // nextBezierOffset 0x522c20.
  piece_t0 = t_cur;   // +0xa0
  piece_t1 = t_end;   // +0xac

  if (t_cur != t_end) {
    if (params->halfwidth != 0.0f) {
      float start = piece_t0;
      float remain = piece_t1 - piece_t0;
      float mid = piece_t1;
      if (kTwoPow11 <= remain) {
        do {
          if (tryToComputeSingleOffsetBez(false)) {
            return true;  // LAB_00622ec7
          }
          start = piece_t0;
          mid = (piece_t1 + start) * kHalf;
          piece_t1 = mid;
          remain = mid - start;
        } while (kTwoPow11 <= remain);
      }
      // Tiny leftover fallback when the residual interval is representable.
      if (t_end == mid && kTwoPow15 <= remain && params->flag) {
        AimPoint a = CubicPolyEvaluate(coeffs, start);
        AimPoint b = CubicPolyEvaluate(coeffs, piece_t1);
        if (nextLineOffset(a, b, 0.0f, 1.0f)) {
          // {off[0], off[1], off[2], off[3]} <- {off0, off0, off1, off1}
          const AimPoint old1 = off[1];
          off[3] = old1;
          off[1] = off[0];
          off[2] = old1;
          return true;
        }
      }
      return false;
    }

    // Zero halfwidth: the offset equals the curve subsection.
    ContourSegment::ComputeBezSection(ctrl, piece_t0, piece_t1, off);
    piece_p0 = off[0];   // +0xa4
    piece_p1 = off[3];   // +0xb0
    return true;
  }

  // Degenerate point (t_cur == t_end).
  const AimPoint p = CubicPolyEvaluate(coeffs, piece_t0);
  piece_p0 = p;
  piece_p1 = p;

  AimPoint tan;
  if (computeTangent(&tan, piece_t0, false)) {
    off[0].x = -tan.y;  // unnormalised perpendicular (written first)
    off[0].y = tan.x;
    const float len = Len2(tan.x, tan.y);
    if (params->threshold < len) {
      const float k = params->halfwidth / len;
      off[0].x = p.x - tan.y * k;
      off[0].y = tan.x * k + p.y;
      off[1] = off[0];
      off[2] = off[0];
      off[3] = off[0];
      return true;
    }
  }
  return false;
}

}  // namespace pdf_flatten
