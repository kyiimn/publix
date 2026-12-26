// RGB → CMYK colour conversion via LittleCMS 2, using the ISO Coated v2
// profile (the PDF/X-1 default output intent). This lets the rasterizer emit
// DeviceCMYK images instead of pdfium's DeviceRGB-only output.

#ifndef PDF_FLATTEN_CMYK_HPP_
#define PDF_FLATTEN_CMYK_HPP_

#include <cstdint>
#include <string>
#include <vector>

namespace pdf_flatten {

/// Resolves the path of the bundled default CMYK ICC profile
/// (ISO Coated v2, the PDF/X-1 default output intent). The candidates are
/// tried in precedence order:
///
///   1. `PDF_FLATTEN_ICC_CMYK` (runtime override; honoured verbatim when set),
///   2. `<exe_dir>/icc/ISOcoated_v2_eci.icc`,
///   3. `<exe_dir>/../icc/ISOcoated_v2_eci.icc` (the binary lives in build/),
///   4. `<exe_dir>/../../icc/ISOcoated_v2_eci.icc`,
///   5. `PDF_FLATTEN_ICC_DIR/ISOcoated_v2_eci.icc` (compile-time define; the
///      CMake build sets it to `packages/pdf-flatten/icc`).
///
/// No absolute path into another project/package is ever used.
///
/// @returns The first candidate that exists, a compile-time path when none of
///          the runtime candidates resolve, or an empty string when no
///          candidate is configured at all.
std::string DefaultCmykProfilePath();

/// Reads the profile at @ref DefaultCmykProfilePath into memory.
///
/// @param out Receives the raw ICC profile bytes.
/// @returns   true on success; false when no candidate resolves or the file
///            cannot be read.
bool LoadDefaultCmykProfile(std::vector<uint8_t>* out);

/// Converts a BGRA8 buffer (pdfium's render format, sRGB) to CMYK8 via an ICC
/// profile. The profile is chosen with this precedence:
///
///   1. `icc_path` (explicit CLI `--icc <path>` override),
///   2. `icc` (the PDF `/OutputIntent` profile bytes),
///   3. the bundled default from @ref DefaultCmykProfilePath.
///
/// An explicit `icc_path` that cannot be opened makes the call fail (returns
/// false) rather than silently falling back, so a mistyped path is never
/// hidden.
///
/// @param bgra     Input BGRA8 pixel data.
/// @param w        Width in pixels.
/// @param h        Height in pixels.
/// @param stride   Row stride in bytes (may exceed w * 4).
/// @param cmyk     Receives packed CMYK8 data (4 bytes per pixel, w*h*4).
/// @param icc      Optional PDF output-intent ICC profile bytes.
/// @param icc_path Optional explicit profile path (highest precedence).
/// @returns        true on success.
bool ConvertBgraToCmyk(const uint8_t* bgra, int w, int h, int stride,
                       std::vector<uint8_t>* cmyk,
                       const std::vector<uint8_t>* icc = nullptr,
                       const std::string* icc_path = nullptr);

}  // namespace pdf_flatten

#endif  // PDF_FLATTEN_CMYK_HPP_
