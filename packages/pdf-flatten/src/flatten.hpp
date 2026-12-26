// PDF document saving helper for the flatten pipeline (pdf_rewriter.cpp).

#ifndef PDF_FLATTEN_FLATTEN_HPP_
#define PDF_FLATTEN_FLATTEN_HPP_

#include "fpdfview.h"

#include <string>

namespace pdf_flatten {

/// Saves a document to a file via FPDF_SaveAsCopy.
///
/// @param doc  Loaded document.
/// @param path Output file path.
/// @returns true on success, false on failure.
bool SaveDocument(FPDF_DOCUMENT doc, const std::string& path);

}  // namespace pdf_flatten

#endif  // PDF_FLATTEN_FLATTEN_HPP_
