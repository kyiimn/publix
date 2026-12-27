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

#ifdef PDF_FLATTEN_HAS_PDFIUM
#include "fpdfview.h"
#else
typedef void* FPDF_DOCUMENT;
#endif
#include "tile_manager.hpp"

#include <cstdint>
#include <string>
#include <vector>

namespace pdf_flatten {

/// Outcome of a flattening rewrite, separating the produced bytes from whether
/// every transparent page was actually flattened. Callers must treat
/// `ok == false` as a hard failure: the bytes may still contain transparency.
struct FlattenReport {
  std::vector<uint8_t> bytes;
  bool ok = false;              // false => parse failed or transparency remains
  int pages_total = 0;
  int pages_with_transparency = 0;
  int pages_flattened = 0;      // transparency removed (or none present)
  int pages_failed = 0;         // had transparency but could not be flattened
  std::string error;            // explicit diagnostic when ok == false
};

/// Rewrites a raw PDF, compositing constant-fill transparency into opaque
/// vector fills and treating near-opaque alpha as opaque. Regions that cannot
/// be vectorized (shading/image/mixed/curves) are rasterized through
/// `render_doc` at `dpi` and emitted as DeviceCMYK/DeviceRGB images (when
/// `render_doc` is set).
///
/// Unlike the previous void-returning contract, the result distinguishes a
/// valid flattened file from one where a transparent page could not be
/// flattened (e.g. the rasterizer failed or no render document was supplied).
/// A transparent page that was left untouched is reported as a failure, never
/// silently folded into a "success" result.
///
/// @param pdf        Raw PDF file bytes (as read from disk).
/// @param render_doc A pdfium document loaded from the same bytes, used to
///                   render raster regions; may be null to skip rasterization.
/// @param dpi        Raster resolution in dots per inch (defaults to 150).
/// @returns The rewritten bytes plus a per-page flattening report. On parse or
///          I/O failure `ok` is false and `bytes` is empty.
/// @param transparency_quality Transparency quality percent (0–100); the grid
///        threshold follows §6.20 (100 = off / 0xFFFF).
/// @param tiling Optional embedded tile-manager mode (§6.10–§6.11); mode 0
///        (default) uses the normal single-pass path, modes 1/2 emit tiled
///        clipped raster output in the page's colour model.
/// @param icc_path Optional explicit CMYK ICC profile path for rasterized
///        regions (the CLI `--icc <path>` override). Precedence for the
///        rasterization profile is: `icc_path` > the PDF `/OutputIntent`
///        profile > the bundled default. An unreadable path makes any page
///        that needs CMYK rasterization fail rather than fall back silently.
/// @param scrub_transparency When true, remove PDF 1.4 transparency structures
///        left behind after flattening (`/BM`, `/SMask`, `/ca`, `/CA`, `/HTP`,
///        page/form `/Group`, image `/SMask`/`/Matte`) so the output is safe
///        for PDF/X-1a:2001 (PDF 1.3). Default false preserves current output.
/// Policy for handling Separation / DeviceN spot colours during flattening.
enum class SpotPolicy {
  kConvertToProcess,
  kPreserve,
};

/// Options controlling {@link RewriteConstantFill}.
struct FlattenOptions {
  float dpi = 150.0f;
  double transparency_quality = 100.0;
  TilingOptions tiling = {};
  std::string icc_path;
  bool scrub_transparency = false;
  SpotPolicy spot_policy = SpotPolicy::kConvertToProcess;
  /// Clip-mask outward bleed (in PDF points) applied around partial raster
  /// dirty polygons to prevent 1px anti-aliasing stitching hairlines on RIPs.
  /// Valid range: [0.0, 5.0]. Default 0.5 matches existing FU-09 behavior.
  double clip_bleed_pt = 0.5;
};

FlattenReport RewriteConstantFill(const std::vector<uint8_t>& pdf,
                                  FPDF_DOCUMENT render_doc,
                                  const FlattenOptions& options);

FlattenReport RewriteConstantFill(const std::vector<uint8_t>& pdf,
                                   FPDF_DOCUMENT render_doc, float dpi,
                                   double transparency_quality = 100.0,
                                   TilingOptions tiling = {},
                                   const std::string& icc_path = "",
                                   bool scrub_transparency = false);

}  // namespace pdf_flatten

#endif  // PDF_FLATTEN_PDF_REWRITER_HPP_

