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
// Single behaviour contract (always PDF/X-1a mode):
//   * Every page is processed in DeviceCMYK (or Separation/DeviceN under
//     `SpotPolicy::kPreserve`) — DeviceRGB (`rg`/`RG`) vector output is never
//     emitted; those regions are converted through native Ghostscript CMYK
//     rasterization.
//   * After flattening, PDF 1.4 transparency structures are always scrubbed,
//     unreachable objects are garbage-collected, and the result is finalized
//     through the libqpdf DOM as PDF 1.3 with a classic xref table.
//
// Scope:
//   * rg/RG/g/G process colours  — c' = c*alpha + white*(1-alpha).
//   * k/K CMYK                    — c' = c*alpha (white is zero ink).
//   * scn/SCN spot tint           — t' = t*alpha (Separation/DeviceN).
//   * The ExtGState that carried /ca is dropped once its alpha is baked.

#ifndef PDF_FLATTEN_PDF_REWRITER_HPP_
#define PDF_FLATTEN_PDF_REWRITER_HPP_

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
  SpotPolicy spot_policy = SpotPolicy::kConvertToProcess;
  /// Clip-mask outward bleed (in PDF points) applied around partial raster
  /// dirty polygons to prevent 1px anti-aliasing stitching hairlines on RIPs.
  /// Valid range: [0.0, 5.0]. Default 0.5 matches existing FU-09 behavior.
  double clip_bleed_pt = 0.5;
};

/// Rewrites a raw PDF into a PDF/X-1a-safe opaque document.
///
/// Content is always flattened in DeviceCMYK (or Separation/DeviceN when
/// `spot_policy == SpotPolicy::kPreserve`): DeviceRGB vector output is blocked
/// and vectorized regions that cannot be emitted as CMYK are rasterized
/// through Ghostscript's native CMYK rasterizer (`pamcmyk32` / `tiffsep`).
/// After flattening, transparency structures are scrubbed, unreachable objects
/// are garbage-collected, and the output is finalized through libqpdf as
/// PDF 1.3 with a classic xref table.
///
/// The result distinguishes a valid flattened file from one where a
/// transparent page could not be flattened (e.g. the rasterizer failed).
/// A transparent page that was left untouched is reported as a failure, never
/// silently folded into a "success" result.
///
/// Identity / preservation boundary (ISO 15930-1:2001 §6.13-§6.14): existing
/// `/Info` entries (`/GTS_PDFXVersion`, `/GTS_PDFXConformance`, `/Title`,
/// `/CreationDate`, `/ModDate`), `/OutputIntents`, page `/MediaBox` and
/// `/TrimBox`/`/ArtBox`, and the permanent trailer `/ID` half are preserved.
/// This module does not add new PDF/X-1a identity keys or preflight checks;
/// stamping missing keys and final conformance validation are owned by the
/// caller (`stamp-pdfx1a.ts` and `pdfx1a/rules.ts`).
///
/// @param pdf     Raw PDF file bytes (as read from disk).
/// @param options Flattening options.
/// @returns The rewritten bytes plus a per-page flattening report. On parse or
///          I/O failure `ok` is false and `bytes` is empty.
FlattenReport RewriteConstantFill(const std::vector<uint8_t>& pdf,
                                  const FlattenOptions& options = {});

}  // namespace pdf_flatten

#endif  // PDF_FLATTEN_PDF_REWRITER_HPP_
