// Content-stream rewriter: composite constant-fill transparency against the
// white page, preserving colour spaces and overprint flags.
//
// This is the fundamental fix for the spot-colour and overprint defects a
// rasterizer cannot preserve: instead of rasterizing a semi-transparent
// constant fill to RGB, the fill's alpha is composited into its colour
// (process) or tint (Separation/DeviceN) and re-emitted as an opaque vector
// draw. Near-opaque alpha (rounds to 255) is treated as opaque and left
// unchanged.
//
// Scope (matches test/rewrite_constant_fill.py):
//   * rg/RG/g/G process colours  — c' = c*alpha + white*(1-alpha).
//   * k/K CMYK                    — c' = c*alpha (white is zero ink).
//   * scn/SCN spot tint           — t' = t*alpha (Separation/DeviceN).
//   * The ExtGState that carried /ca is dropped once its alpha is baked.

#ifndef PDF_FLATTEN_PDF_REWRITER_HPP_
#define PDF_FLATTEN_PDF_REWRITER_HPP_

#include "fpdfview.h"

#include <cstdint>
#include <vector>

namespace pdf_flatten {

/// Rewrites a raw PDF, compositing constant-fill transparency into opaque
/// vector fills and treating near-opaque alpha as opaque. Regions that cannot
/// be vectorized (shading/image/mixed/curves) are rasterized through
/// `render_doc` at `dpi` and emitted as DeviceCMYK/DeviceRGB images (when
/// `render_doc` is set).
///
/// @param pdf        Raw PDF file bytes (as read from disk).
/// @param render_doc A pdfium document loaded from the same bytes, used to
///                   render raster regions; may be null to skip rasterization.
/// @param dpi        Raster resolution in dots per inch (defaults to 150).
/// @returns The rewritten PDF bytes, or an empty vector on failure.
std::vector<uint8_t> RewriteConstantFill(const std::vector<uint8_t>& pdf,
                                         FPDF_DOCUMENT render_doc, float dpi);

}  // namespace pdf_flatten

#endif  // PDF_FLATTEN_PDF_REWRITER_HPP_

