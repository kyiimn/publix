// Bundled default CMYK ICC profile path resolver (ISO Coated v2).

#include "cmyk.hpp"

#include <unistd.h>

#include <cstdlib>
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
  // 1. Explicit runtime override: honoured verbatim (a bad value fails later,
  //    not silently).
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

}  // namespace pdf_flatten
