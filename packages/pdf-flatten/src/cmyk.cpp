// RGB → CMYK colour conversion via LittleCMS 2 (ISO Coated v2).

#include "cmyk.hpp"

#include <lcms2.h>

#include <cstdlib>
#include <cstring>
#include <string>

namespace pdf_flatten {

bool ConvertBgraToCmyk(const uint8_t* bgra, int w, int h, int stride,
                       std::vector<uint8_t>* cmyk,
                       const std::vector<uint8_t>* icc) {
  if (bgra == nullptr || cmyk == nullptr || w <= 0 || h <= 0) {
    return false;
  }
  cmsHPROFILE cmyk_p = nullptr;
  if (icc != nullptr && !icc->empty()) {
    cmyk_p = cmsOpenProfileFromMem(icc->data(),
                                   static_cast<cmsUInt32Number>(icc->size()));
  }
  if (cmyk_p == nullptr) {
    // Output-intent ICC profile; overridable via PDF_FLATTEN_ICC_CMYK.
    const char* profile_path =
        std::getenv("PDF_FLATTEN_ICC_CMYK") != nullptr
            ? std::getenv("PDF_FLATTEN_ICC_CMYK")
            : "/home/kyiimn/Projects/publix/apps/cts/pdf-gen/icc/"
              "ISOcoated_v2_eci.icc";
    cmyk_p = cmsOpenProfileFromFile(profile_path, "r");
  }
  if (cmyk_p == nullptr) {
    return false;
  }
  cmsHPROFILE srgb_p = cmsCreate_sRGBProfile();
  if (srgb_p == nullptr) {
    cmsCloseProfile(cmyk_p);
    return false;
  }
  cmsHTRANSFORM xform = cmsCreateTransform(srgb_p, TYPE_BGRA_8, cmyk_p,
                                           TYPE_CMYK_8, INTENT_PERCEPTUAL, 0);
  cmsCloseProfile(srgb_p);
  cmsCloseProfile(cmyk_p);
  if (xform == nullptr) {
    return false;
  }

  const size_t npixels = static_cast<size_t>(w) * static_cast<size_t>(h);
  cmyk->resize(npixels * 4);

  // lcms2 transforms BGRA rows contiguously; pdfium rows are strided.
  std::vector<uint8_t> packed;
  if (stride == w * 4) {
    cmsDoTransform(xform, bgra, cmyk->data(), static_cast<cmsUInt32Number>(npixels));
  } else {
    packed.resize(npixels * 4);
    for (int y = 0; y < h; ++y) {
      std::memcpy(packed.data() + static_cast<size_t>(y) * w * 4,
                  bgra + static_cast<size_t>(y) * stride,
                  static_cast<size_t>(w) * 4);
    }
    cmsDoTransform(xform, packed.data(), cmyk->data(),
                   static_cast<cmsUInt32Number>(npixels));
  }
  cmsDeleteTransform(xform);
  return true;
}

}  // namespace pdf_flatten
