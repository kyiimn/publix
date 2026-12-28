#include "color_manager.hpp"

#include "cmyk.hpp"

#include <algorithm>
#include <cmath>
#include <cstdint>

namespace pdf_flatten {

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
}

ColorManager::~ColorManager() {
  if (color_transform_ != nullptr) cmsDeleteTransform(color_transform_);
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

}  // namespace pdf_flatten
