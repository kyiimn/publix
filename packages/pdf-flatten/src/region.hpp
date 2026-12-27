// Region decomposition (milestone M2).
//
// Legacy v1 bounding-box cell decomposition kept for the diagnostic `regions`
// command.  The production path uses the planar map (`flatten_core`) and the
// AVHash2D grid heuristic (`grid_heuristic`); this file only defines the shared
// Rect type and the diagnostic cell helper.

#ifndef PDF_FLATTEN_REGION_HPP_
#define PDF_FLATTEN_REGION_HPP_

#ifdef PDF_FLATTEN_HAS_PDFIUM
#include "fpdfview.h"
#endif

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

#ifdef PDF_FLATTEN_HAS_PDFIUM
/// Gets the page-coordinate bounding box of a page object.
///
/// @param obj Page object handle.
/// @param out Receives the bounding box on success.
/// @returns true on success, false on failure (null handles or empty bounds).
bool GetObjectBounds(FPDF_PAGEOBJECT obj, Rect* out);
#endif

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
