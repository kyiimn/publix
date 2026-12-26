// AGM DashContourStroker port.  See dash_stroker.hpp for the object layout and
// the state-machine description.  All addresses are file virtual addresses.

#include "dash_stroker.hpp"

#include <cmath>
#include <stdexcept>
#include <vector>

namespace pdf_flatten {
namespace {

/// `InOneOctantOutsideOfRect(float,float,float,float, BRVRealCoordRect const*)`
/// (0x51b600): returns true only when the two endpoints lie inside the raw
/// `BRVRealCoordRect` (`rect[0]`,`rect[4]`,`rect[8]`,`rect[0xc]`).  A null rect
/// returns false, so the culling is inert without a clip (0x51b602).
///
/// @param r  Four-float raw rect in memory order, or null.
/// @param p0x First endpoint x.
/// @param p0y First endpoint y.
/// @param p1x Second endpoint x.
/// @param p1y Second endpoint y.
/// @returns true when the segment is culled.
bool InOneOctantOutsideOfRect(const float* r, float p0x, float p0y, float p1x,
                              float p1y) {
  if (r == nullptr) return false;
  const float L = r[0];
  const float T = r[1];
  const float R = r[2];
  const float B = r[3];
  if (L > p0x) return false;
  if (p0x > R) return false;
  if (T > p0y) return false;
  if (L > p1x) return false;
  if (p0y > B) return false;
  const bool a = !(p1y > B);  // setbe (includes unordered, like the binary)
  const bool bb = (p1y >= T);
  const bool cc = (R >= p1x);
  return a && bb && cc;
}

/// `InOneOctantOutsideOfRect(float×8, BRVRealCoordRect const*)` (0x51b660): the
/// four-control-point variant; returns true only when all four points lie
/// inside the raw `BRVRealCoordRect`.  A null rect returns false (0x51b662).
///
/// @param r Four-float raw rect in memory order, or null.
/// @param c Four control points.
/// @returns true when the Bezier is culled.
bool InOneOctantOutsideOfRect(const float* r, const AimPoint* c) {
  if (r == nullptr) return false;
  const float L = r[0];
  const float T = r[1];
  const float R = r[2];
  const float B = r[3];
  if (L > c[0].x) return false;
  if (c[0].x > R) return false;
  if (T > c[0].y) return false;
  if (L > c[1].x) return false;
  if (c[0].y > B) return false;
  if (c[1].x > R) return false;
  if (T > c[1].y) return false;
  if (L > c[2].x) return false;
  if (c[1].y > B) return false;
  if (c[2].x > R) return false;
  if (T > c[2].y) return false;
  if (L > c[3].x) return false;
  if (c[2].y > B) return false;
  const bool a = !(c[3].y > B);
  const bool bb = (c[3].y >= T);
  const bool cc = (R >= c[3].x);
  return a && bb && cc;
}

/// Point on a segment at parameter @p t (the binary's virtual slot +0x10).
///
/// @param seg Segment.
/// @param t Parameter.
/// @returns Point at parameter.
AimPoint SegPointAtParam(const ContourSegment& seg, float t) {
  return seg.IsBezier() ? seg.BezGetPointAtParam(t) : seg.LineGetPointAtParam(t);
}

}  // namespace

// ---------------------------------------------------------------------------
// Constructor
// ---------------------------------------------------------------------------

DashContourStroker::DashContourStroker(const DashStrokerParams& params,
                                       ThickContourStroker& stroker) {
  stroker_ = &stroker;                       // 0x51ea69 (+0x28)
  threshold_mode_ = params.threshold_mode;   // 0x51eaac (+0x08)
  all_ignorable_ = false;                    // 0x51ea8a

  // 0x51ea6d..0x51eb64: no dash array or no entries -> solid (delegate).
  if (params.dash_count == 0 || params.dash_array == nullptr) {
    all_ignorable_ = true;
    return;
  }

  dash_phase_ = params.dash_phase;           // 0x51ea8e (+0x0c)
  dash_count_ = params.dash_count;           // 0x51ea99 (+0x10)
  dash_array_ = params.dash_array;           // 0x51ea9d (+0x18)
  bez_step_ = params.bez_step;               // 0x51eaa1 (+0x20)
  clip_ = params.has_clip ? params.clip : nullptr;  // 0x51eab7 (+0x30)

  // 0x51eaca..0x51eadb: divss 1.0 by the matrix semi-major axis.
  const float one_over_s = 1.0f / params.matrix_semi_major;

  if (threshold_mode_) {                     // 0x51eadf cmp byte +0x8,1
    // Both thresholds collapse to one_over_s; cache the ignorable flag.
    line_threshold_ = one_over_s;            // 0x51eaee
    bezier_threshold_ = one_over_s;          // 0x51eae9
    all_ignorable_ = allInternalGapsAreIgnorable(false);  // 0x51eaf3 loop
    return;
  }

  // 0x51eb81..0x51ebb0: per-cap thresholds.
  line_threshold_ =
      calcIgnoreGapThresholdLine(params.line_width, params.start_cap, one_over_s);
  bezier_threshold_ = calcIgnoreGapThresholdBezier(params.line_width,
                                                   params.start_cap, one_over_s);

  // 0x51ebb5..0x51ec72: pattern sum for phase normalisation.
  float sum = 0.0f;
  for (uint64_t i = 0; i < dash_count_; ++i) {
    const float d = dash_array_[i];
    if (d < 0.0f) {
      throw std::invalid_argument("DashContourStroker: negative dash length");
    }
    sum = sum + d;
  }
  if ((dash_count_ & 1u) != 0u) {
    sum = sum + sum;  // odd-length pattern repeats (0x51ec5c..0x51ec66)
  }

  // 0x51ec77..0x51ecf0: phase magnitude bound |phase|·DBL_EPSILON·16 < sum.
  const double bound =
      static_cast<double>(std::fabs(dash_phase_)) * 2.220446049250313e-16 * 16.0;
  if (!(bound < static_cast<double>(sum))) {
    throw std::runtime_error(
        "DashContourStroker: dash phase out of range for pattern");
  }

  // 0x51ecf0..0x51ed34: phase -= (int)floor(phase / sum) * sum.
  const float ratio = dash_phase_ / sum;
  const int q = static_cast<int>(std::floor(ratio));
  dash_phase_ = dash_phase_ - static_cast<float>(q) * sum;
}

// ---------------------------------------------------------------------------
// Gap thresholds / ignorability
// ---------------------------------------------------------------------------

float DashContourStroker::calcIgnoreGapThresholdLine(float width, int cap,
                                                     float precision) {
  // 0x51ee10.
  if (cap <= 1) {
    if (cap == 0) {
      return precision;  // 0x51eeee (butt)
    }
    if (cap == 1) {
      // 0x51ee38: 0.5·width <= precision -> precision + width, else
      // 2·sqrt((width − precision)·precision).
      const float half = 0.5f * width;
      if (!(half > precision)) {
        return precision + width;  // 0x51ee8e
      }
      const float prod = (width - precision) * precision;
      const float root = std::sqrt(prod);  // 0x51ee60 sqrtss / sqrtf
      return root + root;
    }
    return 0.0f;  // invalid cap (< 0)
  }
  if (cap == 0x100) {
    return precision;  // 0x51eeee
  }
  if (cap == 2) {
    return precision + width;  // 0x51ee8e
  }
  return 0.0f;  // invalid cap
}

float DashContourStroker::calcIgnoreGapThresholdBezier(float width, int cap,
                                                       float precision) {
  // 0x51ef50.
  if (cap <= 1) {
    if (cap == 0) {
      // 0x51efe8: 0.5·width > precision -> 0, else precision − width.
      const float half = 0.5f * width;
      if (half > precision) return 0.0f;
      return precision - width;
    }
    if (cap == 1) {
      return calcIgnoreGapThresholdLine(width, cap, precision);  // 0x51efe3
    }
    return 0.0f;  // invalid cap (< 0)
  }
  if (cap == 2) {
    // 0x51f005: (double)width·0.207 > (double)precision -> 0, else
    // width + precision.
    const double wp = static_cast<double>(width) * 0.207;
    const double p = static_cast<double>(precision);
    if (wp > p) return 0.0f;
    return width + precision;
  }
  if (cap == 0x100) {
    return calcIgnoreGapThresholdLine(width, cap, precision);  // 0x51efe3
  }
  return 0.0f;  // invalid cap
}

bool DashContourStroker::allInternalGapsAreIgnorable(bool bezier) const {
  // 0x51edb0.
  const uint64_t count = dash_count_;
  uint64_t idx = (count & 1u) ^ 1u;  // r8: even -> 1, odd -> 0
  if (idx >= count) return true;     // 0x51eb/0x51ee07 with al = 1
  const float thr = bezier ? bezier_threshold_ : line_threshold_;
  const uint64_t parity = count & 1u;  // edx
  const uint64_t step = 2u - parity;   // index stride (2 even, 1 odd)
  const float* p = dash_array_ + idx;
  while (true) {
    // ucomiss thr, *p; setae -> thr >= *p (ordered).
    if (!(thr >= *p)) return false;
    idx += step;
    p += step;
    if (idx >= count) return true;
  }
}

bool DashContourStroker::internalGapIsIgnorable(float gap, bool bezier) const {
  // 0x51f070.
  const float thr = bezier ? bezier_threshold_ : line_threshold_;
  return thr >= gap;
}

// ---------------------------------------------------------------------------
// EmitPiece
// ---------------------------------------------------------------------------

void DashContourStroker::EmitPiece(const Contour& contour,
                                   const Contour::Position& start,
                                   const Contour::Position& end,
                                   StrokePath* path) {
  // 0x51f3b0: same-segment clip culling, then stroke the subsection.
  if (start.segment == end.segment) {
    const ContourSegment& seg = contour.segments[start.segment];
    AimPoint ctrl[4] = {};
    seg.GetControlPoints(ctrl, false);
    if (!seg.IsBezier()) {
      // 0x51f424: full segment endpoints, then the actual piece endpoints.
      if (InOneOctantOutsideOfRect(clip_, ctrl[0].x, ctrl[0].y, ctrl[1].x,
                                   ctrl[1].y)) {
        return;
      }
      const AimPoint a = seg.LineGetPointAtParam(start.param);
      const AimPoint b = seg.LineGetPointAtParam(end.param);
      if (InOneOctantOutsideOfRect(clip_, a.x, a.y, b.x, b.y)) return;
    } else {
      // 0x51f4ab: full control polygon, then the section control polygon.
      if (InOneOctantOutsideOfRect(clip_, ctrl)) return;
      AimPoint q[4] = {};
      ContourSegment::ComputeBezSection(ctrl, start.param, end.param, q);
      if (InOneOctantOutsideOfRect(clip_, q)) return;
    }
  }
  // 0x51f59d: append the subsection and stroke it.
  Contour sub;
  sub.AppendContourSubsection(contour, start, end);
  stroker_->GenerateStroke(sub, path);
}

// ---------------------------------------------------------------------------
// GenerateStroke
// ---------------------------------------------------------------------------

void DashContourStroker::GenerateStroke(const Contour& contour,
                                        StrokePath* path) {
  // 0x51f080.
  if (contour.segments.empty()) return;  // 0x51f0a2..0x51f0a9

  // 0x51f0b5: cached "all internal gaps ignorable" -> solid.
  if (all_ignorable_) {
    stroker_->GenerateStroke(contour, path);
    return;
  }

  // 0x51f0e6..0x51f0f6: per-contour ignorable check for a single segment or
  // when threshold_mode is set.
  if (contour.segments.size() == 1 || threshold_mode_) {
    bool any_bezier = false;
    for (const ContourSegment& s : contour.segments) {
      if (s.IsBezier()) {
        any_bezier = true;
        break;
      }
    }
    if (allInternalGapsAreIgnorable(any_bezier)) {
      stroker_->GenerateStroke(contour, path);
      return;
    }
  }

  // 0x51f0fc..0x51f1ac: consume the dash phase.
  uint64_t di = 0;                 // r13
  bool gap = false;                // bl (false = on/draw)
  float rem = dash_phase_;         // xmm4
  if (dash_phase_ > 0.0f) {
    while (true) {
      const float dv = dash_array_[di];
      if (rem < dv) break;                     // 0x51f189 jb
      di = (di == dash_count_ - 1u) ? 0u : di + 1u;  // advance + wrap
      rem = rem - dv;                          // 0x51f1a0
      gap = !gap;                              // 0x51f1a4
      if (!(rem > 0.0f)) break;                // 0x51f1a7 ja
    }
  }
  // 0x51f28b: first piece length = dash[di] − remaining phase.
  float rem_len = dash_array_[di] - rem;

  Contour::Position P0{0u, contour.segments[0].t_start};   // +0x80
  Contour::Position P1{~0ull, -1.0f};                      // +0x70
  Contour::Position seg_start{~0ull, -1.0f};               // +0x60
  Contour::Position seg_end{~0ull, -1.0f};                 // +0x50
  float guard_param = -1.0f;                               // +0x14
  uint64_t guard_seg = 0xFFFFFFFFu;                        // r12
  int64_t iter = 0;                                        // rbp

  while (true) {
    bool ended = false;       // +0x4b
    float leftover = 0.0f;    // +0x4c
    // 0x51f357: advance along the contour by the current piece length.
    contour.ComputeEndForArclen(rem_len, bez_step_, P0, &P1, &ended, &leftover);

    if (ended) {  // 0x51f35c -> 0x51f738
      bool seg_start_valid = false;
      if (seg_start.segment < contour.segments.size()) {
        const ContourSegment& s = contour.segments[seg_start.segment];
        if (seg_start.param >= s.t_start && s.t_end >= seg_start.param) {
          seg_start_valid = true;
        }
      }
      if (!seg_start_valid) {  // 0x51f768
        if (gap) return;       // 0x51f76b: ended on a gap -> nothing more.
        // 0x51f771: emit the final partial piece.
        Contour sub;
        sub.AppendContourSubsection(contour, P0, P1);
        if (iter == 0 && contour.closed) {  // 0x51f7c7
          const ContourSegment& last = sub.segments.back();
          const AimPoint p_end = SegPointAtParam(last, last.t_end);
          const ContourSegment& first = sub.segments.front();
          const AimPoint p_start = SegPointAtParam(first, first.t_start);
          sub.Close(p_end, p_start, nullptr);  // 0x51f862
        }
        // 0x51f867: stroke unless the piece is a single point.
        if (!(P0.segment == P1.segment && P0.param == P1.param)) {
          stroker_->GenerateStroke(sub, path);
        }
        return;
      }
      // 0x51f8bd: merge the current final piece with the recorded seam piece.
      Contour sub;
      if (!gap) sub.AppendContourSubsection(contour, P0, P1);  // 0x51f905
      sub.AppendContourSubsection(contour, seg_start, seg_end);  // 0x51f922
      stroker_->GenerateStroke(sub, path);                       // 0x51f94e
      return;
    }

    // 0x51f367: gap pieces are skipped.
    if (!gap) {
      // 0x51f370..0x51f37a: emit unless (first iteration on a closed contour),
      // which records the seam piece instead.
      if (iter != 0 || !contour.closed) {
        EmitPiece(contour, P0, P1, path);  // 0x51f3b0
      } else {
        seg_start = P0;  // 0x51f37c..
        seg_end = P1;
      }
    }

    // 0x51f630: advance the dash index and the contour position.
    di = (di == dash_count_ - 1u) ? 0u : di + 1u;
    rem_len = dash_array_[di];
    P0 = P1;

    if (di == 0u) {
      // 0x51f67e..0x51f733: full-cycle non-progress guard.
      bool skip_check = false;
      if (P0.segment >= contour.segments.size()) {
        skip_check = true;
      } else {
        const ContourSegment& s = contour.segments[P0.segment];
        if (!(guard_param >= s.t_start)) {
          skip_check = true;
        } else if (!(s.t_end >= guard_param)) {
          skip_check = true;
        } else if (P0.segment != guard_seg) {
          skip_check = true;
        } else {
          const float bumped = guard_param + 1.9073486328125e-06f;  // 2⁻¹⁹
          if (!(bumped <= P0.param)) {
            throw std::runtime_error(
                "DashContourStroker: dash pattern does not advance");
          }
          skip_check = true;
        }
      }
      if (skip_check) {  // 0x51f300
        guard_seg = P0.segment;
        guard_param = P0.param;
      }
    }

    // 0x51f317: toggle parity and continue.
    gap = !gap;
    iter -= 1;
  }
}

}  // namespace pdf_flatten
