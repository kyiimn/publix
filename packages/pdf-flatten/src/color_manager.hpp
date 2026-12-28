// LittleCMS2-backed color conversion helper for PDF/X-1a flattening.
//
// Converts RGB / Lab alternate colors to the CMYK OutputIntent profile so
// spot-colour DeviceN tint transforms never fall back to approximate formulas.

#ifndef PDF_FLATTEN_COLOR_MANAGER_HPP_
#define PDF_FLATTEN_COLOR_MANAGER_HPP_

#include <lcms2.h>

#include <array>
#include <string>

namespace pdf_flatten {

/// ICC transform wrapper from sRGB to the CMYK OutputIntent profile.
class ColorManager {
 public:
  /// Loads the CMYK profile at @p icc_path (or the bundled default when empty).
  explicit ColorManager(const std::string& icc_path);

  ~ColorManager();

  ColorManager(const ColorManager&) = delete;
  ColorManager& operator=(const ColorManager&) = delete;

  /// True when a valid sRGB→CMYK ICC transform is available.
  bool ok() const { return color_transform_ != nullptr; }

  /// Diagnostic message when construction/conversion fails.
  const std::string& error() const { return error_; }

  /// Converts one sRGB color (0..1 channels) to CMYK ink values (0..1).
  bool RgbToCmyk(double r, double g, double b,
                 std::array<double, 4>* out) const;

 private:
  cmsHPROFILE cmyk_profile_ = nullptr;
  cmsHTRANSFORM color_transform_ = nullptr;
  std::string error_;
};

}  // namespace pdf_flatten

#endif  // PDF_FLATTEN_COLOR_MANAGER_HPP_
