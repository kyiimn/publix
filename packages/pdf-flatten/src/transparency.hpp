// Transparency detection for a PDF page via pdfium's object model.
//
// This is milestone M1: identify whether a page (and which of its objects)
// uses transparency, so the flattening pipeline knows where it must composite.

#ifndef PDF_FLATTEN_TRANSPARENCY_HPP_
#define PDF_FLATTEN_TRANSPARENCY_HPP_

#include "fpdfview.h"

#include <string>
#include <vector>

namespace pdf_flatten {

/// Human-readable name for a page object type (FPDF_PAGEOBJ_*).
///
/// @param type Object type constant from FPDFPageObj_GetType().
/// @returns The object type name, or "unknown" for unrecognized values.
const char* PageObjTypeName(int type);

/// Per-object transparency facts.
struct ObjectTransparency {
  /// Object type (one of FPDF_PAGEOBJ_*).
  int type = FPDF_OBJECT_UNKNOWN;
  /// True if pdfium reports this object uses transparency.
  bool has_transparency = false;
  /// Fill alpha (0-255). 255 = opaque. UINT32_MAX when unavailable.
  unsigned int fill_alpha = 0xFFFFFFFFu;
  /// Stroke alpha (0-255). 255 = opaque. UINT32_MAX when unavailable.
  unsigned int stroke_alpha = 0xFFFFFFFFu;
};

/// Transparency facts for a single loaded page.
struct PageTransparency {
  /// 0-based page index.
  int page_index = 0;
  /// True if the page (any object) uses transparency.
  bool has_transparency = false;
  /// Per-object facts, in object order.
  std::vector<ObjectTransparency> objects;
};

/// Detects transparency on a single loaded page.
///
/// @param page       Handle to a loaded page (FPDF_LoadPage).
/// @param page_index 0-based page index, for reporting.
/// @returns The page-level and per-object transparency facts.
/// @throws std::runtime_error if page is null.
PageTransparency DetectPageTransparency(FPDF_PAGE page, int page_index);

}  // namespace pdf_flatten

#endif  // PDF_FLATTEN_TRANSPARENCY_HPP_
