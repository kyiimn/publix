#include "color_manager.hpp"

#include "cmyk.hpp"

#include <algorithm>
#include <cmath>
#include <cstdint>

namespace pdf_flatten {

namespace {
constexpr double kCmykDoubleMax = 100.0;

bool NormalizeCmykDouble(const double in[4], std::array<double, 4>* out) {
  if (out == nullptr) return false;
  for (size_t i = 0; i < 4; ++i) {
    if (!std::isfinite(in[i])) return false;
    (*out)[i] = std::max(0.0, std::min(1.0, in[i] / kCmykDoubleMax));
  }
  return true;
}

cmsCIEXYZ PdfWhitePointToXyz(const double wp[3]) {
  cmsCIEXYZ xyz{};
  if (wp != nullptr && std::isfinite(wp[0]) && std::isfinite(wp[1]) &&
      std::isfinite(wp[2]) && wp[0] > 0.0 && wp[1] > 0.0 && wp[2] > 0.0) {
    xyz.X = wp[0];
    xyz.Y = wp[1];
    xyz.Z = wp[2];
  } else {
    xyz.X = 0.9642;
    xyz.Y = 1.0;
    xyz.Z = 0.8249;  // D50 default (PDF CalGray/CalRGB default white point)
  }
  return xyz;
}

cmsToneCurve* BuildGammaCurve(double gamma) {
  if (!std::isfinite(gamma) || gamma <= 0.0) gamma = 1.0;
  return cmsBuildGamma(nullptr, gamma);
}
}  // namespace

ColorManager::ColorManager(const std::string& icc_path) {
  const std::string effective_path =
      !icc_path.empty() ? icc_path : DefaultCmykProfilePath();
  if (effective_path.empty()) {
    error_ = "CMYK OutputIntent ICC profile path is empty";
    return;
  }
  cmyk_profile_ = cmsOpenProfileFromFile(effective_path.c_str(), "r");
  if (cmyk_profile_ == nullptr) {
    error_ = "failed to open CMYK OutputIntent ICC profile: " + effective_path;
    return;
  }
  if (cmsGetColorSpace(cmyk_profile_) != cmsSigCmykData ||
      cmsGetDeviceClass(cmyk_profile_) != cmsSigOutputClass) {
    error_ = "OutputIntent ICC profile must be a CMYK output (prtr) profile: " +
             effective_path;
    cmsCloseProfile(cmyk_profile_);
    cmyk_profile_ = nullptr;
    return;
  }
  cmsHPROFILE srgb_profile = cmsCreate_sRGBProfile();
  if (srgb_profile == nullptr) {
    error_ = "failed to create sRGB profile for ICC conversion";
    cmsCloseProfile(cmyk_profile_);
    cmyk_profile_ = nullptr;
    return;
  }
  color_transform_ = cmsCreateTransform(
      srgb_profile, TYPE_RGB_16, cmyk_profile_, TYPE_CMYK_16,
      INTENT_RELATIVE_COLORIMETRIC, cmsFLAGS_BLACKPOINTCOMPENSATION);
  cmsCloseProfile(srgb_profile);
  if (color_transform_ == nullptr) {
    error_ = "failed to create sRGB->CMYK ICC transform for " + effective_path;
    cmsCloseProfile(cmyk_profile_);
    cmyk_profile_ = nullptr;
    return;
  }
  cmsHPROFILE lab_profile = cmsCreateLab4Profile(nullptr);
  if (lab_profile == nullptr) {
    error_ = "failed to create Lab profile for ICC conversion";
    cmsDeleteTransform(color_transform_);
    color_transform_ = nullptr;
    cmsCloseProfile(cmyk_profile_);
    cmyk_profile_ = nullptr;
    return;
  }
  lab_transform_ = cmsCreateTransform(
      lab_profile, TYPE_Lab_DBL, cmyk_profile_, TYPE_CMYK_DBL,
      INTENT_RELATIVE_COLORIMETRIC, cmsFLAGS_BLACKPOINTCOMPENSATION);
  cmsCloseProfile(lab_profile);
  if (lab_transform_ == nullptr) {
    error_ = "failed to create Lab->CMYK ICC transform for " + effective_path;
    cmsDeleteTransform(color_transform_);
    color_transform_ = nullptr;
    cmsCloseProfile(cmyk_profile_);
    cmyk_profile_ = nullptr;
    return;
  }
}

ColorManager::~ColorManager() {
  if (color_transform_ != nullptr) cmsDeleteTransform(color_transform_);
  if (lab_transform_ != nullptr) cmsDeleteTransform(lab_transform_);
  if (cmyk_profile_ != nullptr) cmsCloseProfile(cmyk_profile_);
}

bool ColorManager::RgbToCmyk(double r, double g, double b,
                             std::array<double, 4>* out) const {
  if (out == nullptr || color_transform_ == nullptr) return false;
  if (!std::isfinite(r) || !std::isfinite(g) || !std::isfinite(b)) return false;
  auto clamp01 = [](double v) { return std::max(0.0, std::min(1.0, v)); };
  const auto to16 = [&clamp01](double v) -> uint16_t {
    return static_cast<uint16_t>(std::lround(clamp01(v) * 65535.0));
  };
  uint16_t in[3] = {to16(r), to16(g), to16(b)};
  uint16_t cmyk[4] = {0, 0, 0, 0};
  cmsDoTransform(color_transform_, in, cmyk, 1);
  for (size_t k = 0; k < 4; ++k) {
    (*out)[k] = static_cast<double>(cmyk[k]) / 65535.0;
  }
  return true;
}

bool ColorManager::LabToCmyk(double L, double a, double b,
                             std::array<double, 4>* out) const {
  if (out == nullptr || lab_transform_ == nullptr) return false;
  if (!std::isfinite(L) || !std::isfinite(a) || !std::isfinite(b)) return false;
  const double in[3] = {std::max(0.0, std::min(100.0, L)), a, b};
  double cmyk[4] = {0.0, 0.0, 0.0, 0.0};
  cmsDoTransform(lab_transform_, in, cmyk, 1);
  return NormalizeCmykDouble(cmyk, out);
}

bool ColorManager::CalGrayToCmyk(double gray, double gamma, const double wp[3],
                                 std::array<double, 4>* out) const {
  if (out == nullptr || cmyk_profile_ == nullptr) return false;
  if (!std::isfinite(gray)) return false;
  cmsCIEXYZ white = PdfWhitePointToXyz(wp);
  cmsCIExyY white_xy{};
  cmsXYZ2xyY(&white_xy, &white);
  cmsToneCurve* curve = BuildGammaCurve(gamma);
  if (curve == nullptr) return false;
  cmsHPROFILE gray_profile = cmsCreateGrayProfile(&white_xy, curve);
  cmsFreeToneCurve(curve);
  if (gray_profile == nullptr) return false;
  cmsHTRANSFORM transform = cmsCreateTransform(
      gray_profile, TYPE_GRAY_DBL, cmyk_profile_, TYPE_CMYK_DBL,
      INTENT_RELATIVE_COLORIMETRIC, cmsFLAGS_BLACKPOINTCOMPENSATION);
  cmsCloseProfile(gray_profile);
  if (transform == nullptr) return false;
  const double in = std::max(0.0, std::min(1.0, gray));
  double cmyk[4] = {0.0, 0.0, 0.0, 0.0};
  cmsDoTransform(transform, &in, cmyk, 1);
  cmsDeleteTransform(transform);
  return NormalizeCmykDouble(cmyk, out);
}

bool ColorManager::CalRgbToCmyk(const double rgb[3], const double gamma[3],
                                const double matrix[9], const double wp[3],
                                std::array<double, 4>* out) const {
  if (out == nullptr || cmyk_profile_ == nullptr || rgb == nullptr ||
      gamma == nullptr || matrix == nullptr) {
    return false;
  }
  if (!std::isfinite(rgb[0]) || !std::isfinite(rgb[1]) || !std::isfinite(rgb[2])) {
    return false;
  }
  auto clamp01 = [](double v) { return std::max(0.0, std::min(1.0, v)); };
  double linear[3];
  for (int i = 0; i < 3; ++i) {
    double g = (gamma[i] > 0.0 && std::isfinite(gamma[i])) ? gamma[i] : 1.0;
    linear[i] = std::pow(clamp01(rgb[i]), g);
  }
  // PDF CalRGB /Matrix is [XA YA ZA XB YB ZB XC YC ZC] with X = XA*A + XB*B +
  // XC*C (the first three entries are the A/red column). ISO 32000-1 §8.6.5.3
  // XYZ values are relative to /WhitePoint (D65 Z may exceed 1.0), so only
  // negative excursions are clamped — never truncate the upper range.
  cmsCIEXYZ src_xyz{
      std::max(0.0, matrix[0] * linear[0] + matrix[3] * linear[1] + matrix[6] * linear[2]),
      std::max(0.0, matrix[1] * linear[0] + matrix[4] * linear[1] + matrix[7] * linear[2]),
      std::max(0.0, matrix[2] * linear[0] + matrix[5] * linear[1] + matrix[8] * linear[2]),
  };
  const cmsCIEXYZ src_wp = PdfWhitePointToXyz(wp);
  cmsCIEXYZ d50_xyz{};
  if (!cmsAdaptToIlluminant(&d50_xyz, &src_wp, cmsD50_XYZ(), &src_xyz)) {
    return false;
  }
  const double xyz_d50[3] = {d50_xyz.X, d50_xyz.Y, d50_xyz.Z};
  cmsHPROFILE xyz_profile = cmsCreateXYZProfile();
  if (xyz_profile == nullptr) return false;
  cmsHTRANSFORM transform = cmsCreateTransform(
      xyz_profile, TYPE_XYZ_DBL, cmyk_profile_, TYPE_CMYK_DBL,
      INTENT_RELATIVE_COLORIMETRIC, cmsFLAGS_BLACKPOINTCOMPENSATION);
  cmsCloseProfile(xyz_profile);
  if (transform == nullptr) return false;
  double cmyk[4] = {0.0, 0.0, 0.0, 0.0};
  cmsDoTransform(transform, xyz_d50, cmyk, 1);
  cmsDeleteTransform(transform);
  return NormalizeCmykDouble(cmyk, out);
}
bool ColorManager::IccBytesToCmyk(const std::string& icc_bytes, int n_channels,
                                  const double* in_vals,
                                  std::array<double, 4>* out) const {
  if (out == nullptr || cmyk_profile_ == nullptr || in_vals == nullptr ||
      icc_bytes.empty()) {
    return false;
  }
  if (n_channels != 1 && n_channels != 3 && n_channels != 4) return false;
  cmsHPROFILE profile = cmsOpenProfileFromMem(icc_bytes.data(),
                                              static_cast<cmsUInt32Number>(
                                                  icc_bytes.size()));
  if (profile == nullptr) return false;
  const cmsColorSpaceSignature cs = cmsGetColorSpace(profile);
  const bool matches =
      (n_channels == 1 && cs == cmsSigGrayData) ||
      (n_channels == 3 && cs == cmsSigRgbData) ||
      (n_channels == 4 && cs == cmsSigCmykData);
  if (!matches) {
    cmsCloseProfile(profile);
    return false;
  }
  const cmsUInt32Number in_type = n_channels == 1
                                      ? TYPE_GRAY_DBL
                                      : (n_channels == 3 ? TYPE_RGB_DBL
                                                         : TYPE_CMYK_DBL);
  cmsHTRANSFORM transform = cmsCreateTransform(
      profile, in_type, cmyk_profile_, TYPE_CMYK_DBL,
      INTENT_RELATIVE_COLORIMETRIC, cmsFLAGS_BLACKPOINTCOMPENSATION);
  cmsCloseProfile(profile);
  if (transform == nullptr) return false;
  double in[4] = {0.0, 0.0, 0.0, 0.0};
  for (int i = 0; i < n_channels; ++i) {
    if (!std::isfinite(in_vals[i])) {
      cmsDeleteTransform(transform);
      return false;
    }
    const double v = std::max(0.0, std::min(1.0, in_vals[i]));
    // LittleCMS CMYK double encoding is 0..100, while RGB/GRAY double is 0..1.
    in[i] = (n_channels == 4) ? v * kCmykDoubleMax : v;
  }
  double cmyk[4] = {0.0, 0.0, 0.0, 0.0};
  cmsDoTransform(transform, in, cmyk, 1);
  cmsDeleteTransform(transform);
  return NormalizeCmykDouble(cmyk, out);
}

}  // namespace pdf_flatten
