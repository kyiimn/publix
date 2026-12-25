// Region decomposition (milestone M2).
//
// The planar-map approximation used for the first flattening version: the
// bounding boxes of transparent objects are overlaid and split into atomic,
// non-overlapping cells. Each cell is a region where transparency may interact
// and therefore must be composited (rasterized). Cells outside all transparent
// bounds remain opaque vector content.

#ifndef PDF_FLATTEN_REGION_HPP_
#define PDF_FLATTEN_REGION_HPP_

#include "fpdfview.h"

#include <vector>

namespace pdf_flatten {

/// Axis-aligned rectangle in page coordinates (PDF origin bottom-left).
struct Rect {
  float left = 0;
  float bottom = 0;
  float right = 0;
  float top = 0;

  /// @returns The rectangle width, or 0 if degenerate.
  float Width() const { return right - left; }

  /// @returns The rectangle height, or 0 if degenerate.
  float Height() const { return top - bottom; }
};

/// Gets the page-coordinate bounding box of a page object.
///
/// @param obj Page object handle.
/// @param out Receives the bounding box on success.
/// @returns true on success, false on failure (null handles or empty bounds).
bool GetObjectBounds(FPDF_PAGEOBJECT obj, Rect* out);

/// Decomposes the union of transparent bounding rects into atomic cells.
///
/// All cells are aligned to the x/y coordinates of the input rects, so a cell
/// is either fully inside or fully outside each input rect. A cell is returned
/// only when it is contained in at least one transparent rect.
///
/// @param transparent Bounding rects of objects that use transparency.
/// @returns Non-overlapping atomic flatten cells (empty when `transparent` is
///          empty).
std::vector<Rect> DecomposeRegions(const std::vector<Rect>& transparent);

}  // namespace pdf_flatten

#endif  // PDF_FLATTEN_REGION_HPP_
