// PDF rewriter (milestone M5/M4: vector-preserving flattening).
//
// Only the transparent region (expanded to cover intersecting objects) is
// rasterized and replaced; opaque objects outside it stay vector. This is the
// refinement over full-page rasterization that minimizes rasterized area.

#ifndef PDF_FLATTEN_FLATTEN_HPP_
#define PDF_FLATTEN_FLATTEN_HPP_

#include "fpdfview.h"

#include <string>

namespace pdf_flatten {

/// Flattens a page, rasterizing only the transparent region and preserving
/// opaque vector objects outside it.
///
/// @param doc  Loaded document.
/// @param page Loaded page handle.
/// @param dpi  Raster resolution in dots per inch.
/// @returns true on success, false on failure.
bool FlattenPage(FPDF_DOCUMENT doc, FPDF_PAGE page, float dpi);

/// Saves a document to a file via FPDF_SaveAsCopy.
///
/// @param doc  Loaded document.
/// @param path Output file path.
/// @returns true on success, false on failure.
bool SaveDocument(FPDF_DOCUMENT doc, const std::string& path);

}  // namespace pdf_flatten

#endif  // PDF_FLATTEN_FLATTEN_HPP_
