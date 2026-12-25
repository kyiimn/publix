// RGB → CMYK colour conversion via LittleCMS 2, using the ISO Coated v2
// profile (the PDF/X-1 default output intent). This lets the rasterizer emit
// DeviceCMYK images instead of pdfium's DeviceRGB-only output.

#ifndef PDF_FLATTEN_CMYK_HPP_
#define PDF_FLATTEN_CMYK_HPP_

#include <cstdint>
#include <vector>

namespace pdf_flatten {

/// Converts a BGRA8 buffer (pdfium's render format, sRGB) to CMYK8 via the ISO
/// Coated v2 ICC profile (or an explicit output-intent profile).
///
/// @param bgra   Input BGRA8 pixel data.
/// @param w      Width in pixels.
/// @param h      Height in pixels.
/// @param stride Row stride in bytes (may exceed w * 4).
/// @param cmyk   Receives packed CMYK8 data (4 bytes per pixel, w*h*4).
/// @param icc    Optional output-intent ICC profile bytes (overrides the
///               default ISO Coated profile).
/// @returns      true on success.
bool ConvertBgraToCmyk(const uint8_t* bgra, int w, int h, int stride,
                       std::vector<uint8_t>* cmyk,
                       const std::vector<uint8_t>* icc = nullptr);

}  // namespace pdf_flatten

#endif  // PDF_FLATTEN_CMYK_HPP_
