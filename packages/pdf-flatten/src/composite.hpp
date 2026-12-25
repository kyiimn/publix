// Region compositing (milestone M3).
//
// pdfium's renderer is already a correct transparency compositor (blend
// modes, soft masks, transparency groups, overprint). This module renders a
// page and crops a specific flatten region, producing the correctly-composited
// flat pixels for that region. Reimplementing blend modes is unnecessary.

#ifndef PDF_FLATTEN_COMPOSITE_HPP_
#define PDF_FLATTEN_COMPOSITE_HPP_

#include "fpdfview.h"

#include "region.hpp"

#include <cstdint>
#include <vector>

namespace pdf_flatten {

/// A composited (flattened) region as packed BGRA8 pixels.
struct CompositedRegion {
  int width = 0;
  int height = 0;
  /// width * height * 4 bytes, BGRA order (pdfium FPDFBitmap_BGRA).
  std::vector<uint8_t> bgra;
};

/// Renders `region` of `page` to a correctly-composited bitmap at `dpi`.
///
/// The full page is rendered once through pdfium's compositor, then the region
/// is cropped out. Page coordinates are bottom-up; the returned pixels are
/// top-down BGRA.
///
/// @param page   Loaded page handle.
/// @param region Region in page coordinates.
/// @param dpi    Render resolution in dots per inch.
/// @param out    Receives the composited pixels on success.
/// @returns true on success, false on failure (null handles, empty region).
bool CompositeRegion(FPDF_PAGE page, const Rect& region, float dpi,
                     CompositedRegion* out);

}  // namespace pdf_flatten

#endif  // PDF_FLATTEN_COMPOSITE_HPP_
