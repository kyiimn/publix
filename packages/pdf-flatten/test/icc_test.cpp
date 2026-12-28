// Unit test for the bundled default CMYK ICC profile resolver.
//
// Covers:
//   (a) DefaultCmykProfilePath resolves to an existing file,
//   (b) LoadDefaultCmykProfile returns ICC profile bytes ("acsp" signature),
//   (c) PDF_FLATTEN_ICC_CMYK override is honoured verbatim and a bogus path
//       makes LoadDefaultCmykProfile fail (no silent fallback),
//   (d) clearing the override restores the bundled default.

#include "cmyk.hpp"

#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <fstream>
#include <string>
#include <vector>

namespace {

bool IsReadableFile(const std::string& path) {
  if (path.empty()) return false;
  std::ifstream f(path, std::ios::binary);
  return f.good();
}

}  // namespace

int main() {
  int failures = 0;

  // (a) Resolver finds the bundled profile file.
  const std::string path = pdf_flatten::DefaultCmykProfilePath();
  std::printf("resolved ICC profile: %s\n", path.c_str());
  if (path.empty() || !IsReadableFile(path)) {
    std::fprintf(stderr,
                 "FAIL: resolver did not find an existing profile (got '%s')\n",
                 path.c_str());
    ++failures;
  }

  // (b) Load succeeds and has a valid ICC header signature ("acsp" at 36..39).
  std::vector<uint8_t> bytes;
  if (!pdf_flatten::LoadDefaultCmykProfile(&bytes)) {
    std::fprintf(stderr, "FAIL: LoadDefaultCmykProfile failed\n");
    ++failures;
  } else if (bytes.size() < 128 || bytes[36] != 'a' || bytes[37] != 'c' ||
             bytes[38] != 's' || bytes[39] != 'p') {
    std::fprintf(stderr,
                 "FAIL: loaded profile is not a valid ICC profile (size=%zu)\n",
                 bytes.size());
    ++failures;
  } else {
    std::printf("loaded ICC profile: %zu bytes (acsp ok)\n", bytes.size());
  }

  // (c) Override is honoured verbatim; a bogus path fails loudly.
  const std::string bad_path = "/nonexistent/override.icc";
  ::setenv("PDF_FLATTEN_ICC_CMYK", bad_path.c_str(), 1);
  const std::string overridden = pdf_flatten::DefaultCmykProfilePath();
  if (overridden != bad_path) {
    std::fprintf(stderr,
                 "FAIL: env override not honoured (expected '%s', got '%s')\n",
                 bad_path.c_str(), overridden.c_str());
    ++failures;
  }
  std::vector<uint8_t> bad_out;
  if (pdf_flatten::LoadDefaultCmykProfile(&bad_out)) {
    std::fprintf(stderr,
                 "FAIL: bogus override path did not fail LoadDefaultCmykProfile\n");
    ++failures;
  } else {
    std::printf("bogus override correctly rejected: %s\n", bad_path.c_str());
  }

  // (d) Restoring the environment restores the bundled default.
  ::unsetenv("PDF_FLATTEN_ICC_CMYK");
  std::vector<uint8_t> restored;
  if (!pdf_flatten::LoadDefaultCmykProfile(&restored) || restored.empty()) {
    std::fprintf(stderr,
                 "FAIL: default profile did not load after clearing override\n");
    ++failures;
  }

  if (failures == 0) {
    std::printf("icc_test: PASS\n");
    return 0;
  }
  std::fprintf(stderr, "icc_test: %d failure(s)\n", failures);
  return 1;
}
