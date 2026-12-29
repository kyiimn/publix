// LittleCMS2-backed color conversion helper for PDF/X-1a flattening.
//
// Converts RGB / Lab / CalGray / CalRGB / ICCBased alternate colors to the
// CMYK OutputIntent profile so spot-colour DeviceN tint transforms never fall
// back to approximate formulas.

#ifndef PDF_FLATTEN_COLOR_MANAGER_HPP_
#define PDF_FLATTEN_COLOR_MANAGER_HPP_

#include <lcms2.h>

#include <array>
#include <string>

namespace pdf_flatten {

/// ICC transform wrapper for PDF/X-1a alternate colour spaces -> CMYK.
class ColorManager {
 public:
  /// Loads the CMYK profile at @p icc_path (or the bundled default when empty).
  explicit ColorManager(const std::string& icc_path);

  ~ColorManager();

  ColorManager(const ColorManager&) = delete;
  ColorManager& operator=(const ColorManager&) = delete;

  /// True when valid ICC transforms are available.
  bool ok() const {
    return cmyk_profile_ != nullptr && color_transform_ != nullptr &&
           lab_transform_ != nullptr;
  }

  /// Diagnostic message when construction/conversion fails.
  const std::string& error() const { return error_; }

  /// Converts one sRGB color (0..1 channels) to CMYK ink values (0..1).
  bool RgbToCmyk(double r, double g, double b,
                 std::array<double, 4>* out) const;

  /// Converts one CIE Lab (D50, L 0..100, a/b -128..127) color to CMYK (0..1).
  bool LabToCmyk(double L, double a, double b,
                 std::array<double, 4>* out) const;

  /// Converts one CalGray component (0..1) to CMYK (0..1).
  bool CalGrayToCmyk(double gray, double gamma, const double wp[3],
                     std::array<double, 4>* out) const;

  /// Converts one CalRGB component triple (0..1) to CMYK (0..1).
  /// matrix is PDF CalRGB's 9-element RGB->XYZ matrix (column-major by vector).
  bool CalRgbToCmyk(const double rgb[3], const double gamma[3],
                    const double matrix[9], const double wp[3],
                    std::array<double, 4>* out) const;

  /// Converts one ICCBased sample (1/3/4 channels, 0..1) to CMYK (0..1).
  bool IccBytesToCmyk(const std::string& icc_bytes, int n_channels,
                      const double* in_vals,
                      std::array<double, 4>* out) const;

 private:
  cmsHPROFILE cmyk_profile_ = nullptr;
  cmsHTRANSFORM color_transform_ = nullptr;
  cmsHTRANSFORM lab_transform_ = nullptr;
  std::string error_;
};

}  // namespace pdf_flatten

#endif  // PDF_FLATTEN_COLOR_MANAGER_HPP_
