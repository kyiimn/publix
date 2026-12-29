// Planar-map flattening core: decompose a page's filled objects into atomic
// regions and composite each to an opaque colour, then re-emit as vector fills.
//
// This is the port of test/planar_map.py (§6.25 arrangement + half-edge faces,
// §6.26 per-face compositing) — the general solution that replaces the
// "single constant fill over white" approximation with the exact atomic-region
// decomposition the SDK uses.

#ifndef PDF_FLATTEN_FLATTEN_CORE_HPP_
#define PDF_FLATTEN_FLATTEN_CORE_HPP_

#include <array>
#include <map>
#include <string>
#include <string_view>
#include <vector>

namespace pdf_flatten {

/// Decodes `#XX` hex escapes in a PDF name (e.g. `PANTONE#20185#20C` -> `PANTONE 185 C`).
std::string UnescapePdfName(std::string_view name);

struct Pt {
  double x = 0.0;
  double y = 0.0;
};

enum class Space { kRGB, kCMYK, kGray, kDeviceN };

enum class Blend {
  kNormal = 0, kMultiply, kScreen, kDifference, kDarken, kLighten, kColorDodge,
  kColorBurn, kExclusion, kOverlay, kHardLight, kSoftLight, kHue, kSaturation,
  kColor, kLuminosity,
};

/// SDK `AVFlattenCurvePathStreamAPI::flattenCurve` (AGM 0x26ceb0) in float32:
/// splits a cubic while control point 1 deviates from the linear 1/3 point by
/// squared distance >= @p tol (or control point 2 from the 2/3 point, checked
/// second) and depth < 17; flat pieces append the chord end point p3 (the
/// start point is implicit).
///
/// @param p0,p1,p2,p3 Cubic control points.
/// @param tol Squared-distance tolerance (`this+0x30`).
/// @param depth Recursion depth (17 = limit).
/// @param out Receives the flattened end points.
/// @example
///   // A collinear cubic is flat: one chord point (p3) is appended.
///   std::vector<Pt> pts; FlattenCurveSdk(a, b, c, d, 0.0625f, 0, &pts);
void FlattenCurveSdk(const Pt& p0, const Pt& p1, const Pt& p2, const Pt& p3,
                     float tol, int depth, std::vector<Pt>* out);

/// One segment in the SDK page-space float32 path (§6.36).
/// `kind == 0`: move-to `p0` (starts a subpath); `kind == 1`: line-to `p0`;
/// `kind == 2`: cubic bezier with controls `p0`, `p1` and end point `p2`
/// (the start point is the previous point of the subpath); `kind == 3`:
/// close-path (line back to the subpath start, like the marker's
/// `closePath`).
struct SdkSeg {
  int kind = 0;
  Pt p0;
  Pt p1;
  Pt p2;
};

/// An SDK path: subpaths of move/line/cubic segments in page-space float32
/// coordinates (curves are kept so the grid can flatten them with the SDK's
/// `AVFlattenCurvePathStreamAPI::flattenCurve`, §6.36).
using SdkPath = std::vector<std::vector<SdkSeg>>;

/// One clip layer: a clip path in page space plus its fill rule.
/// `W` (non-zero winding) leaves `even_odd` false; `W*` sets it true (§6.36).
struct ClipLayer {
  SdkPath subpaths;
  bool even_odd = false;
  std::vector<std::vector<Pt>> subpaths_poly = {};  // flattened page-space polygons (FU-02)
};

/// A filled page object (one or more closed subpaths) with its paint. Multiple
/// subpaths use the non-zero winding rule, so a counter-clockwise subpath
/// inside a clockwise one is a hole.
struct PaintObj {
  std::vector<std::vector<Pt>> subpaths;
  // Same path through the SDK's float32 pipeline (number → float32, float CTM
  // `Concat`, float page-space transform; §6.36); curves stay cubic until the
  // grid flattens them with the SDK's curve flattener. Feeds the grid outline.
  SdkPath subpaths_f;
  std::vector<double> color;
  double alpha = 1.0;
  Blend blend = Blend::kNormal;
  Space space = Space::kRGB;
  bool overprint = false;
  int overprint_mode = 0;  // ISO 32000-1 §8.6.7 (/OPM: 0 or 1)
  bool even_odd = false;   // true for f* / B* / b* fill rule (FU-02)
  int z_order = 0;         // paint sequence order in content stream
  std::string spot_name;   // colour-space name for DeviceN emission
  std::string cs_res_name; // /Resources/ColorSpace key (e.g. "CS1")
  // N-channel colourant model (WU-12): CMYK + named spot tints (0..1).
  std::array<double, 4> cmyk = {0.0, 0.0, 0.0, 0.0};
  std::map<std::string, double> spot_tints;
  // True when a DeviceN object also carries process CMYK components (a mixed
  // `/DeviceN`/`/NChannel` colour space, not a pure single-Separation spot).
  bool has_process = false;
  // Separation → process conversion (FunctionType 2 tint: C0 + (C1-C0)·t^N).
  Space alt_space = Space::kCMYK;
  std::vector<double> tint_c0;
  std::vector<double> tint_c1;
  double tint_n = 1.0;
  // Exact Separation tint transform function object ID for Type 0/3/4
  // evaluation at intermediate tints (0 < t < 1).
  int sep_fn_oid = -1;
  // Clip paths in effect when the object was painted (one layer per W/W*),
  // each a list of subpaths plus its fill rule; feeds the complexity grid's
  // clip mask (§6.35/§6.36).
  std::vector<ClipLayer> clips;
};

/// One composited atomic region: an outer boundary plus optional holes.
/// The subpaths use the non-zero winding rule (outer CCW, holes CW).
struct Region {
  std::vector<std::vector<Pt>> subpaths;  // outer boundary + hole loops
  std::vector<double> color;              // opaque composited colour
  Space space = Space::kRGB;
  std::string spot_name;
  // N-channel composited colourant values when `is_nchannel` is true.
  bool is_nchannel = false;
  std::array<double, 4> cmyk = {0.0, 0.0, 0.0, 0.0};
  std::map<std::string, double> spot_tints;
  // Baked visual CMYK composite when a non-white-preserving spot blend
  // (Difference/Exclusion) requires an explicit DeviceN alternate transform.
  bool has_visual_cmyk = false;
  std::array<double, 4> visual_cmyk = {0.0, 0.0, 0.0, 0.0};
  // Overprint state of the opaque topmost source object (WU-10-17).
  bool overprint = false;
  int overprint_mode = 0;
};

/// Decomposes filled objects into atomic regions, compositing each face's
/// paint stack to an opaque colour.
///
/// @param objects Filled objects in paint (z) order.
/// @param preserve_spots When true and spot colours are mixed with CMYK/Gray or
///                       multiple spots, composite in N-channel space
///                       ({C,M,Y,K} ∪ {spots}) preserving spot plates.
/// @returns Atomic regions, or empty when the input cannot be decomposed.
std::vector<Region> FlattenRegions(const std::vector<PaintObj>& objects,
                                   bool preserve_spots = false);

/// Blends two channel values (both in 0..1) per ISO 32000-1 Table 136.
///
/// @param cb Backdrop channel.
/// @param cs Source channel.
/// @param mode Blend mode.
/// @returns The blended channel.
double BlendChannel(double cb, double cs, Blend mode);

/// Blends two 3-channel colours per ISO 32000-1 Table 137 (non-separable modes
/// Hue/Saturation/Color/Luminosity).
///
/// @param cb   Backdrop colour (3 channels, 0..1).
/// @param cs   Source colour (3 channels, 0..1).
/// @param mode Blend mode (a non-separable mode).
/// @returns The blended 3-channel colour.
std::vector<double> BlendColor(const std::vector<double>& cb,
                               const std::vector<double>& cs, Blend mode);

/// True for ISO 32000-1 Table 137 non-separable blend modes
/// (Hue/Saturation/Color/Luminosity).
bool IsNonSeparableBlend(Blend blend);

/// Composites a non-separable blend colour onto `backdrop` in place.
///
/// For subtractive CMYK backdrops (`is_cmyk` true), the first three channels
/// are complemented to additive RGB before blending and inverted back. Alpha
/// interpolation is applied to the three colour channels; for CMYK Luminosity
/// the K channel is also interpolated from `source[3]`.
///
/// @param backdrop Backdrop channels (3 for RGB, 4 for CMYK), mutated in place.
/// @param source   Source channels (at least 3; 4 when CMYK).
/// @param channels Number of backdrop channels.
/// @param alpha    0..1 source alpha.
/// @param blend    Non-separable blend mode.
/// @param is_cmyk  True when channels are DeviceCMYK.
void CompositeNonSeparableColor(double* backdrop, const double* source,
                                size_t channels, double alpha, Blend blend,
                                bool is_cmyk);

/// Tests whether a point lies inside an atomic region's polygon.
///
/// Uses the non-zero winding rule, matching `PointInPoly`.
///
/// @param region An atomic region (from `FlattenRegions`).
/// @param p      The point to test (page coordinates).
/// @returns true when the point is inside the region.
bool PointInRegion(const Region& region, const Pt& p);

}  // namespace pdf_flatten

#endif  // PDF_FLATTEN_FLATTEN_CORE_HPP_
