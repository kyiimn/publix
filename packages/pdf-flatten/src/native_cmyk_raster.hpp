// Native CMYK & N-channel spot rasterization backend via Ghostscript (FU-07,
// FU-08, FU-10).
//
// Eliminates PDFium's RGB round-trip: `pamcmyk32` renders DeviceCMYK directly
// (preserving K100 pure black as 0,0,0,255), and `tiffsep` produces exact
// N-channel separations for `/DeviceN` Image XObjects under `--spot-policy
// preserve`. All Ghostscript invocations use `posix_spawn` with `-dSAFER` (no
// shell) and RAII temporary directories (`ScopedTempDir`).

#ifndef PDF_FLATTEN_NATIVE_CMYK_RASTER_HPP_
#define PDF_FLATTEN_NATIVE_CMYK_RASTER_HPP_

#include <cstdint>
#include <string>
#include <vector>

namespace pdf_flatten {

struct NativeRasterResult {
  bool ok = false;
  int width = 0;
  int height = 0;
  /// Interleaved 8-bit pixels: `[C, M, Y, K]` (4 channels) for `pamcmyk32`,
  /// or `[C, M, Y, K, S1, ..., Sk]` (`4 + spot_names.size()` channels) for
  /// `tiffsep`.
  std::vector<uint8_t> pixels;
  /// Active non-zero spot plate names in channel order after CMYK.
  std::vector<std::string> spot_names;
  std::string error;
};

/// Renders one page (or optional page-space crop box `[x0, y0, x1, y1]`) of
/// `pdf_bytes` directly to 8-bit DeviceCMYK using Ghostscript `pamcmyk32`.
NativeRasterResult RenderNativeCmykPam(const std::vector<uint8_t>& pdf_bytes,
                                       int page_index, float dpi,
                                       const double* bbox,
                                       const std::string& icc_path);

/// Parses a tiffsep spot plate filename `out(<SpotName>).tif`.
/// Rejects the empty-name `out().tif` form and unrelated files.
bool ParseSpotPlateTiffFilename(const std::string& filename,
                                std::string* spot_name);

/// Validates that a tiffsep plate matches the base page dimensions.
/// On mismatch sets `error_out` and returns false (fail-closed).
bool ValidateTiffsepPlateDimensions(int plate_width, int plate_height,
                                    int base_width, int base_height,
                                    std::string* error_out);

/// Renders one page (or optional page-space crop box `[x0, y0, x1, y1]`) of
/// `pdf_bytes` to interleaved CMYK + active spot plates using Ghostscript
/// `tiffsep` + `libtiff`.
NativeRasterResult RenderNativeSpotTiffSep(
    const std::vector<uint8_t>& pdf_bytes, int page_index, float dpi,
    const double* bbox, const std::string& icc_path);

}  // namespace pdf_flatten

#endif  // PDF_FLATTEN_NATIVE_CMYK_RASTER_HPP_
