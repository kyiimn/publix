// Planar-map flattening core: decompose a page's filled objects into atomic
// regions and composite each to an opaque colour, then re-emit as vector fills.
//
// This is the port of test/planar_map.py (§6.25 arrangement + half-edge faces,
// §6.26 per-face compositing) — the general solution that replaces the
// "single constant fill over white" approximation with the exact atomic-region
// decomposition the SDK uses.

#ifndef PDF_FLATTEN_FLATTEN_CORE_HPP_
#define PDF_FLATTEN_FLATTEN_CORE_HPP_

#include <string>
#include <vector>

namespace pdf_flatten {

struct Pt {
  double x = 0.0;
  double y = 0.0;
};

enum class Space { kRGB, kCMYK, kDeviceN };

enum class Blend {
  kNormal = 0, kMultiply, kScreen, kDifference, kDarken, kLighten, kColorDodge,
  kColorBurn, kExclusion, kOverlay, kHardLight, kSoftLight, kHue, kSaturation,
  kColor, kLuminosity,
};

/// A filled page object (one or more closed subpaths) with its paint. Multiple
/// subpaths use the non-zero winding rule, so a counter-clockwise subpath
/// inside a clockwise one is a hole.
struct PaintObj {
  std::vector<std::vector<Pt>> subpaths;
  std::vector<double> color;
  double alpha = 1.0;
  Blend blend = Blend::kNormal;
  Space space = Space::kRGB;
  bool overprint = false;
  std::string spot_name;  // colour-space name for DeviceN emission
};

/// One composited atomic region.
struct Region {
  std::vector<Pt> poly;         // face polygon (no closing duplicate)
  std::vector<double> color;    // opaque composited colour
  Space space = Space::kRGB;
  std::string spot_name;
};

/// Decomposes filled objects into atomic regions, compositing each face's
/// paint stack to an opaque colour.
///
/// @param objects Filled objects in paint (z) order.
/// @returns Atomic regions, or empty when the input cannot be decomposed.
std::vector<Region> FlattenRegions(const std::vector<PaintObj>& objects);

/// Blends two channel values (both in 0..1) per ISO 32000-1 Table 136.
///
/// @param cb Backdrop channel.
/// @param cs Source channel.
/// @param mode Blend mode.
/// @returns The blended channel.
double BlendChannel(double cb, double cs, Blend mode);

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
