// AGM `PathStroker` entry points and full stroke-pipeline wiring.
// See path_stroker_runner.hpp for the address map and dispatch table.

#include "path_stroker_runner.hpp"

#include "contour_generator.hpp"
#include "dash_stroker.hpp"
#include "offset_computer.hpp"

#include <cmath>
#include <stdexcept>
#include <cstring>
#include <stdexcept>
#include <utility>

namespace pdf_flatten {
namespace {

constexpr float kFloatMax = 3.4028234663852886e38f;  ///< FLT_MAX @0x640654.
constexpr float kDownsizeWidth = 64.0f;              ///< 64.0 @0x6407c8.
constexpr float kHalf = 0.5f;                        ///< 0.5 @0x64053c.

/// A fully-resolved parameter copy the dispatcher can freely mutate during
/// `downsizeAndStroke` (the binary's `ScaledDownStrokerParams` is a copy).
struct Params {
  std::vector<AimPoint> points;
  std::vector<uint32_t> types;
  float line_width = 1.0f;   ///< +0x18 raw width (dash gap thresholds).
  int start_cap = 0;         ///< +0x1c.
  int end_cap = 0;           ///< +0x20 (already resolved from -1).
  int join = 0;              ///< +0x24.
  float miter_limit = 10.0f; ///< +0x28.
  float dash_phase = 0.0f;   ///< +0x2c.
  std::vector<float> dash;   ///< +0x30/+0x38.
  bool has_clip = false;     ///< +0x40.
  float clip[4] = {0, 0, 0, 0};  ///< +0x44.
  uint64_t interp_samples = 6;   ///< +0x58.
  float matrix[4] = {1, 0, 0, 1};///< +0x60.
  float bez_step = 0.0625f;      ///< +0x7c.
  bool flag80 = false;           ///< +0x80.
  bool thin = false;             ///< +0x81.
  float width = 1.0f;            ///< +0x84.
};

/// `MatrixFindSemiMajorAxisOfMappedUnitCircle` (0x526bd0): the larger of the
/// two singular values (equal to `GetUserSpacePrecision`'s divisor). The
/// `DashContourStroker` constructor divides 1.0 by it (`one_over_s`).
///
/// @param matrix Linear part m0,m1,m2,m3.
/// @returns The semi-major axis (0 when the matrix is singular).
float SemiMajorAxis(const float matrix[4]) {
  double smax = 0.0;
  double smin = 0.0;
  StrokeMatrixSingularValues(matrix[0], matrix[1], matrix[2], matrix[3], &smax,
                             &smin);
  return static_cast<float>(smax);
}

/// `PathStroker::downsizeAndStroke(PathStrokerParams const&)` (0x527e00).
///
/// * Rejects a width above FLT_MAX (0x640654).
/// * Builds the `ScaledDownStrokerParams` copy (0x527480): every source point,
///   the raw width, the dash phase, the dash array and the clip rect are
///   divided by the width; the matrix linear part is multiplied by it; the thin
///   flag (+0x81) is cleared; the actual width (+0x84) becomes 1.0.
/// * Re-enters the constructor on the scaled params.
/// * Scales the emitted outline points back up by the width, mirroring
///   `CStrokePath::AppendScaledPoints` (0x528080).
///
/// @param p   Resolved params whose `width` is the downsize factor.
/// @param res Receives the scaled-back outline.
void DownsizeAndStroke(const Params& p, PathStrokerResult* res);

/// Runs the constructor's dispatch on already-resolved params (helper so
/// `DownsizeAndStroke` can re-enter without recomputing the width).
///
/// @param p   Resolved params (width and thin already set).
/// @param res Receives the emitted outline and decisions.
void RunResolved(const Params& p, PathStrokerResult* res) {
  res->path = StrokePath{};
  res->thin = p.thin;
  res->downsized = false;
  res->width = p.width;
  res->user_space_precision =
      static_cast<float>(GetUserSpacePrecision(p.matrix[0], p.matrix[1],
                                               p.matrix[2], p.matrix[3]));

  // 0x527a95 / 0x527b86: thin (+0x81 == 1) and no dash array -> empty path,
  // thin flag set (+0x358). The caller paints the hairline separately.
  if (p.thin && p.dash.empty()) {
    return;
  }
  // 0x527ba1: width > 64.0 (@0x6407c8) -> ScaledDownStrokerParams path.
  if (p.width > kDownsizeWidth) {
    DownsizeAndStroke(p, res);
    res->downsized = true;
    return;
  }

  ThickStrokerParams tp;
  tp.stroke_width_user = p.width;                       // +0x84
  tp.user_space_precision = res->user_space_precision;  // GetUserSpacePrecision
  tp.interp_samples = p.interp_samples;                 // +0x58
  tp.offset_flag = !p.dash.empty();                     // +0x30 != 0
  tp.flag80 = p.flag80;                                 // +0x80
  tp.start_cap = p.start_cap;                           // +0x1c
  tp.end_cap = p.end_cap;                               // +0x20
  tp.join_type = p.join;                                // +0x24
  tp.miter_limit = p.miter_limit;                       // +0x28
  ThickContourStroker thick(tp);

  // 0x527bba..0x527c61: exactly two points (move, line), equal caps and no
  // dash -> ThickContourStroker::QuickStrokeLine (0x5209e0) with
  // halfwidth = width/2.  The binary's `xor rdx,2` tests the point count for
  // equality with 2, not >=2; multi-segment paths must go through
  // ContourGenerator/thick/dash.
  if (p.dash.empty() && p.start_cap == p.end_cap && p.points.size() == 2 &&
      p.types.size() >= 2 && p.types[0] == 0u && p.types[1] == 1u) {
    ContourSegment seg;
    seg.pts[0] = p.points[0];
    seg.pts[1] = p.points[1];
    seg.t_start = 0.0f;   // 0.0 stored from the {0.0,1.0} double @0x5fb3d0.
    seg.t_end = 1.0f;
    seg.flags = 6u;       // 0x200000006: flags=6, point count=2.
    const float halfwidth = p.width * kHalf;  // 0x527c43 mulss 0.5
    thick.QuickStrokeLine(seg, halfwidth, p.start_cap, &res->path);
    return;
  }

  // 0x527c6b..0x527d4b: ContourGenerator + DashContourStroker (thin stroker in
  // the binary when +0x81 != 0; the port's DashContourStroker drives a
  // ThickContourStroker, so a thin+dash stroke is materialised with the thin
  // width below rather than the zero-width ThinContourStroker).
  Rect clip_rect;
  const Rect* clip = nullptr;
  if (p.has_clip) {
    clip_rect.left = p.clip[0];
    clip_rect.bottom = p.clip[1];
    clip_rect.right = p.clip[2];
    clip_rect.top = p.clip[3];
    clip = &clip_rect;
  }

  // The ContourGenerator indexes `types` only at command positions; padding to
  // the point count keeps the C-array style access safe for short type arrays
  // (a curve command consumes the following points without reading their type).
  std::vector<uint32_t> types = p.types;
  if (types.size() < p.points.size()) {
    const uint32_t pad = types.empty() ? 0u : types.back();
    types.resize(p.points.size(), pad);
  }

  ContourGenerator gen(p.points.data(), types.data(), p.points.size(), clip);

  const float semi_major = SemiMajorAxis(p.matrix);
  DashStrokerParams dp;
  dp.line_width = p.line_width;             // +0x18
  dp.start_cap = p.start_cap;               // +0x1c
  dp.dash_phase = p.dash_phase;             // +0x2c
  dp.dash_count = p.dash.size();            // +0x30
  dp.dash_array = p.dash.empty() ? nullptr : p.dash.data();  // +0x38
  dp.has_clip = p.has_clip;                 // +0x40
  for (int i = 0; i < 4; ++i) dp.clip[i] = p.clip[i];
  dp.matrix_semi_major = (semi_major > 0.0f) ? semi_major : 1.0f;  // 0x51eace
  dp.bez_step = p.bez_step;                 // +0x7c
  dp.threshold_mode = p.thin;               // +0x81

  DashContourStroker dash(dp, thick);
  Contour contour;
  while (gen.GetNextContour(contour)) {
    dash.GenerateStroke(contour, &res->path);
  }
}

void DownsizeAndStroke(const Params& p, PathStrokerResult* res) {
  const float scale = p.width;
  if (!(scale <= kFloatMax)) {  // 0x527e35: ucomiss FLT_MAX / jbe
    throw std::runtime_error("unreasonable stroke width");
  }
  Params s = p;
  // ScaledDownStrokerParams (0x527480): divide geometry by the width.
  for (AimPoint& pt : s.points) {
    pt.x = pt.x / scale;
    pt.y = pt.y / scale;
  }
  for (float& d : s.dash) {
    d = d / scale;
  }
  s.dash_phase = s.dash_phase / scale;
  s.line_width = s.line_width / scale;
  for (int i = 0; i < 4; ++i) {
    s.clip[i] = s.clip[i] / scale;
  }
  for (int i = 0; i < 4; ++i) {
    s.matrix[i] = s.matrix[i] * scale;  // 0x5276b1 mulps
  }
  s.thin = false;      // 0x5276cc mov byte +0x81, 0
  s.width = 1.0f;      // 0x5276db divss +0x84 by scale (== 1.0)

  StrokePath inner;
  PathStrokerResult tmp;
  tmp.path = StrokePath{};
  RunResolved(s, &tmp);
  inner = std::move(tmp.path);

  // CStrokePath::AppendScaledPoints (0x528080): replay the inner outline with
  // every point multiplied by the original width.
  for (StrokeSeg& seg : inner.segs) {
    if (seg.kind == 0 || seg.kind == 1) {
      seg.p0.x = seg.p0.x * scale;
      seg.p0.y = seg.p0.y * scale;
    } else if (seg.kind == 2) {
      seg.p0.x = seg.p0.x * scale;
      seg.p0.y = seg.p0.y * scale;
      seg.p1.x = seg.p1.x * scale;
      seg.p1.y = seg.p1.y * scale;
      seg.p2.x = seg.p2.x * scale;
      seg.p2.y = seg.p2.y * scale;
    }
  }
  inner.current.x = inner.current.x * scale;
  inner.current.y = inner.current.y * scale;
  inner.subpath_start.x = inner.subpath_start.x * scale;
  inner.subpath_start.y = inner.subpath_start.y * scale;
  res->path = std::move(inner);
  res->user_space_precision =
      static_cast<float>(GetUserSpacePrecision(s.matrix[0], s.matrix[1],
                                               s.matrix[2], s.matrix[3]));
}

/// Resolves a `PathStrokerInput` to the dispatcher's `Params`, optionally
/// running the ARE width/thin computation.
///
/// @param in Source input.
/// @returns Resolved params (width and thin set).
Params Resolve(const PathStrokerInput& in) {
  Params p;
  p.points = in.points;
  p.types = in.types;
  p.line_width = in.line_width;
  p.start_cap = in.start_cap;
  p.end_cap = (in.end_cap >= 0) ? in.end_cap : in.start_cap;
  p.join = in.join;
  p.miter_limit = in.miter_limit;
  p.dash_phase = in.dash_phase;
  p.dash = in.dash;
  p.has_clip = in.has_clip;
  for (int i = 0; i < 4; ++i) p.clip[i] = in.clip[i];
  p.interp_samples = in.interp_samples;
  for (int i = 0; i < 4; ++i) p.matrix[i] = in.matrix[i];
  p.bez_step = in.bez_step;
  p.flag80 = in.flag80;
  p.thin = in.thin;
  p.width = in.width;

  if (in.compute_width) {
    // ARE_PathStrokerParams (0x527200): ActuallyDoThinStroke uses the raw
    // device width, then ComputeActualStrokeWidth replaces +0x84.
    p.thin = ActuallyDoThinStroke(in.thin_policy, in.line_width, in.thin_flag,
                                  in.matrix[0], in.matrix[1], in.matrix[2],
                                  in.matrix[3]);
    const double w = ComputeActualStrokeWidth(
        in.line_width, in.matrix[0], in.matrix[1], in.matrix[2], in.matrix[3],
        in.stroke_adjust, in.precision, in.alternate_snap);
    p.width = static_cast<float>(w);
  }
  return p;
}

}  // namespace

PathStrokerResult RunPathStroker(const PathStrokerInput& in) {
  Params p = Resolve(in);
  PathStrokerResult res;
  RunResolved(p, &res);
  return res;
}

PathStrokerInput PathStrokerInputFromStyle(const StrokeStyle& style, float m0,
                                           float m1, float m2, float m3) {
  PathStrokerInput in;
  in.line_width = static_cast<float>(style.width);
  in.start_cap = style.cap;
  in.end_cap = style.end_cap;
  in.join = style.join;
  in.miter_limit = static_cast<float>(style.miter_limit);
  in.dash.assign(style.dash.begin(), style.dash.end());
  in.dash_phase = static_cast<float>(style.dash_phase);
  in.interp_samples = 6;         // ARE sets +0x58 = 6 (@0x5272db).
  in.bez_step = 0.0625f;         // ARE sets +0x7c = 0.0625 (@0x5272e3).
  in.matrix[0] = m0;
  in.matrix[1] = m1;
  in.matrix[2] = m2;
  in.matrix[3] = m3;
  in.compute_width = true;
  in.thin_policy = style.thin_policy;
  in.stroke_adjust = style.stroke_adjust;
  in.precision = style.precision;
  in.alternate_snap = style.alternate_snap;
  return in;
}

PathStrokerInput PathStrokerInputFromSdkPath(const SdkPath& path) {
  PathStrokerInput in;
  for (const auto& sp : path) {
    for (const SdkSeg& seg : sp) {
      if (seg.kind == 0) {
        in.points.push_back(AimPoint{static_cast<float>(seg.p0.x),
                                     static_cast<float>(seg.p0.y)});
        in.types.push_back(static_cast<uint32_t>(AimPointType::kMoveTo));
      } else if (seg.kind == 1) {
        in.points.push_back(AimPoint{static_cast<float>(seg.p0.x),
                                     static_cast<float>(seg.p0.y)});
        in.types.push_back(static_cast<uint32_t>(AimPointType::kLineTo));
      } else if (seg.kind == 2) {
        in.points.push_back(AimPoint{static_cast<float>(seg.p0.x),
                                     static_cast<float>(seg.p0.y)});
        in.types.push_back(static_cast<uint32_t>(AimPointType::kCurveTo));
        in.points.push_back(AimPoint{static_cast<float>(seg.p1.x),
                                     static_cast<float>(seg.p1.y)});
        in.types.push_back(static_cast<uint32_t>(AimPointType::kMoveTo));
        in.points.push_back(AimPoint{static_cast<float>(seg.p2.x),
                                     static_cast<float>(seg.p2.y)});
        in.types.push_back(static_cast<uint32_t>(AimPointType::kMoveTo));
      } else if (seg.kind == 3) {
        in.points.push_back(AimPoint{0.0f, 0.0f});
        in.types.push_back(static_cast<uint32_t>(AimPointType::kClosePath));
      }
    }
  }
  return in;
}

SdkPath StrokePathToSdkPath(const StrokePath& path) {
  SdkPath out;
  std::vector<SdkSeg> cur;
  for (const StrokeSeg& seg : path.segs) {
    if (seg.kind == 0) {
      if (!cur.empty()) {
        out.push_back(std::move(cur));
        cur.clear();
      }
      SdkSeg s;
      s.kind = 0;
      s.p0 = Pt{seg.p0.x, seg.p0.y};
      cur.push_back(s);
    } else if (seg.kind == 1) {
      SdkSeg s;
      s.kind = 1;
      s.p0 = Pt{seg.p0.x, seg.p0.y};
      cur.push_back(s);
    } else if (seg.kind == 2) {
      SdkSeg s;
      s.kind = 2;
      s.p0 = Pt{seg.p0.x, seg.p0.y};
      s.p1 = Pt{seg.p1.x, seg.p1.y};
      s.p2 = Pt{seg.p2.x, seg.p2.y};
      cur.push_back(s);
    } else if (seg.kind == 3) {
      SdkSeg s;
      s.kind = 3;
      cur.push_back(s);
    }
  }
  if (!cur.empty()) {
    out.push_back(std::move(cur));
  }
  return out;
}

std::vector<std::vector<Pt>> StrokePathToPolygons(const StrokePath& path,
                                                  float curve_flatness) {
  const float sq = curve_flatness * curve_flatness;
  std::vector<std::vector<Pt>> loops;
  std::vector<Pt> pts;
  for (const StrokeSeg& seg : path.segs) {
    if (seg.kind == 0) {
      if (!pts.empty()) loops.push_back(std::move(pts));
      pts.clear();
      pts.push_back(Pt{seg.p0.x, seg.p0.y});
    } else if (seg.kind == 1) {
      pts.push_back(Pt{seg.p0.x, seg.p0.y});
    } else if (seg.kind == 2 && !pts.empty()) {
      FlattenCurveSdk(pts.back(), Pt{seg.p0.x, seg.p0.y},
                      Pt{seg.p1.x, seg.p1.y}, Pt{seg.p2.x, seg.p2.y}, sq, 0,
                      &pts);
    }
  }
  if (!pts.empty()) loops.push_back(std::move(pts));
  return loops;
}

SdkPath PathStrokerOutlineSdkPath(const PathStrokerInput& in,
                                  float hairline_device_width) {
  PathStrokerResult r = RunPathStroker(in);
  if (!r.thin) {
    return StrokePathToSdkPath(r.path);
  }
  // The binary leaves the outline empty for a thin stroke and the raster loop
  // paints the zero-width centreline as one device pixel. Materialise that
  // pixel: user width = device width / s_max, stroked through the thick path.
  const float semi_major = SemiMajorAxis(in.matrix);
  Params p = Resolve(in);
  p.thin = false;
  p.width = (semi_major > 0.0f) ? (hairline_device_width / semi_major)
                                : hairline_device_width;
  PathStrokerResult hr;
  RunResolved(p, &hr);
  return StrokePathToSdkPath(hr.path);
}

SdkPath StrokeOutlinePath(const SdkPath& path, const StrokeStyle& style) {
  if (!(style.width > 0.0)) {
    return {};
  }
  // One stroking implementation only: the SDK-verified AGM PathStroker
  // pipeline (ContourGenerator -> OffsetComputerLoop -> Thick/Dash stroker).
  // Width/device adjustments are the caller's responsibility here; the caller
  // has already resolved the user-space width it wants stroked.
  PathStrokerInput in = PathStrokerInputFromSdkPath(path);
  in.line_width = static_cast<float>(style.width);
  in.start_cap = style.cap;
  in.end_cap = style.end_cap;
  in.join = style.join;
  in.miter_limit = static_cast<float>(style.miter_limit);
  in.dash.assign(style.dash.begin(), style.dash.end());
  in.dash_phase = static_cast<float>(style.dash_phase);
  in.interp_samples = 6;
  in.bez_step = 0.0625f;
  in.compute_width = false;
  in.width = static_cast<float>(style.width);
  in.thin = false;
  in.thin_policy = ThinStrokePolicy::kNever;
  PathStrokerResult result = RunPathStroker(in);
  return StrokePathToSdkPath(result.path);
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

}  // namespace pdf_flatten
