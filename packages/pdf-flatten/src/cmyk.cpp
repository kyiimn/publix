// RGB → CMYK colour conversion via LittleCMS 2 (ISO Coated v2).

#include "cmyk.hpp"

#include <lcms2.h>
#include <unistd.h>

#include <cstdlib>
#include <cstring>
#include <fstream>
#include <iterator>
#include <string>

namespace pdf_flatten {
namespace {

/// Name of the bundled default profile inside an `icc/` directory.
constexpr const char kProfileFile[] = "ISOcoated_v2_eci.icc";

/// Directory containing the running executable (via /proc/self/exe).
///
/// @returns The executable directory, or an empty string when it cannot be
///          determined.
std::string ExeDirectory() {
  char buf[4096];
  const ssize_t n = ::readlink("/proc/self/exe", buf, sizeof(buf) - 1);
  if (n <= 0) {
    return {};
  }
  buf[n] = '\0';
  const std::string path(buf);
  const size_t slash = path.rfind('/');
  return slash == std::string::npos ? std::string() : path.substr(0, slash);
}

/// True when @p path names a readable regular file.
///
/// @param path Candidate profile path.
/// @returns true when the file can be opened for reading.
bool IsReadableFile(const std::string& path) {
  if (path.empty()) {
    return false;
  }
  std::ifstream f(path, std::ios::binary);
  return f.good();
}

}  // namespace

std::string DefaultCmykProfilePath() {
  // 1. Explicit runtime override: honoured verbatim, matching the historical
  //    PDF_FLATTEN_ICC_CMYK behaviour (a bad value fails later, not silently).
  const char* env = std::getenv("PDF_FLATTEN_ICC_CMYK");
  if (env != nullptr && env[0] != '\0') {
    return std::string(env);
  }

  // 2-4. Relative to the executable (the binary is built into build/).
  const std::string exe_dir = ExeDirectory();
  if (!exe_dir.empty()) {
    const std::string rel_candidates[] = {
        std::string("icc/") + kProfileFile,
        std::string("../icc/") + kProfileFile,
        std::string("../../icc/") + kProfileFile,
    };
    for (const std::string& rel : rel_candidates) {
      const std::string candidate = exe_dir + "/" + rel;
      if (IsReadableFile(candidate)) {
        return candidate;
      }
    }
  }

  // 5. Compile-time source directory (CMake sets PDF_FLATTEN_ICC_DIR).
#ifdef PDF_FLATTEN_ICC_DIR
  return std::string(PDF_FLATTEN_ICC_DIR) + "/" + kProfileFile;
#else
  return {};
#endif
}

bool LoadDefaultCmykProfile(std::vector<uint8_t>* out) {
  if (out == nullptr) {
    return false;
  }
  const std::string path = DefaultCmykProfilePath();
  if (!IsReadableFile(path)) {
    return false;
  }
  std::ifstream f(path, std::ios::binary);
  if (!f) {
    return false;
  }
  out->assign(std::istreambuf_iterator<char>(f),
              std::istreambuf_iterator<char>());
  return !out->empty();
}

bool ConvertBgraToCmyk(const uint8_t* bgra, int w, int h, int stride,
                       std::vector<uint8_t>* cmyk,
                       const std::vector<uint8_t>* icc,
                       const std::string* icc_path) {
  if (bgra == nullptr || cmyk == nullptr || w <= 0 || h <= 0) {
    return false;
  }
  cmsHPROFILE cmyk_p = nullptr;

  // 1. Explicit path override. A failure here is fatal: never fall back, so a
  //    mistyped --icc path surfaces instead of being silently ignored.
  if (icc_path != nullptr && !icc_path->empty()) {
    cmyk_p = cmsOpenProfileFromFile(icc_path->c_str(), "r");
    if (cmyk_p == nullptr) {
      return false;
    }
  }

  // 2. PDF /OutputIntent profile bytes.
  if (cmyk_p == nullptr && icc != nullptr && !icc->empty()) {
    cmyk_p = cmsOpenProfileFromMem(icc->data(),
                                   static_cast<cmsUInt32Number>(icc->size()));
  }

  // 3. Bundled default (env override, executable-relative, compile-time dir).
  if (cmyk_p == nullptr) {
    const std::string profile_path = DefaultCmykProfilePath();
    if (!profile_path.empty()) {
      cmyk_p = cmsOpenProfileFromFile(profile_path.c_str(), "r");
    }
  }
  if (cmyk_p == nullptr) {
    return false;
  }
  cmsHPROFILE srgb_p = cmsCreate_sRGBProfile();
  if (srgb_p == nullptr) {
    cmsCloseProfile(cmyk_p);
    return false;
  }
  cmsHTRANSFORM xform = cmsCreateTransform(
      srgb_p, TYPE_BGRA_8, cmyk_p, TYPE_CMYK_8,
      INTENT_RELATIVE_COLORIMETRIC, cmsFLAGS_BLACKPOINTCOMPENSATION);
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
