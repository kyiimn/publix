// Unit test for the CMYK ICC profile resolver and ConvertBgraToCmyk.
//
// Covers:
//   (a) the default-profile resolver finds the bundled ISO Coated v2 profile
//       from the build directory (executable-relative or compile-time dir),
//   (b) ConvertBgraToCmyk succeeds with the bundled default and maps white
//       near 0,0,0,0,
//   (c) an explicit bogus --icc path makes the conversion fail (no silent
//       fallback).

#include "cmyk.hpp"

#include <cstdio>
#include <cstdint>
#include <string>
#include <vector>

int main() {
  using pdf_flatten::ConvertBgraToCmyk;
  using pdf_flatten::DefaultCmykProfilePath;

  int failures = 0;

  // (a) Resolver finds the bundled profile.
  const std::string path = DefaultCmykProfilePath();
  std::printf("resolved ICC profile: %s\n", path.c_str());
  if (path.empty() ||
      path.find("ISOcoated_v2_eci.icc") == std::string::npos) {
    std::fprintf(stderr,
                 "FAIL: resolver did not find the bundled profile (got '%s')\n",
                 path.c_str());
    ++failures;
  }

  // (b) Conversion through the bundled default: white -> near 0,0,0,0.
  const int w = 16;
  const int h = 16;
  std::vector<uint8_t> bgra(static_cast<size_t>(w) * h * 4, 0xFF);
  std::vector<uint8_t> cmyk;
  if (!ConvertBgraToCmyk(bgra.data(), w, h, w * 4, &cmyk)) {
    std::fprintf(stderr,
                 "FAIL: ConvertBgraToCmyk failed with the bundled profile\n");
    ++failures;
  } else if (cmyk.size() != static_cast<size_t>(w) * h * 4) {
    std::fprintf(stderr, "FAIL: unexpected CMYK size %zu (expected %d)\n",
                 cmyk.size(), w * h * 4);
    ++failures;
  } else {
    int max_c = 0, max_m = 0, max_y = 0, max_k = 0;
    for (size_t i = 0; i + 3 < cmyk.size(); i += 4) {
      if (cmyk[i + 0] > max_c) max_c = cmyk[i + 0];
      if (cmyk[i + 1] > max_m) max_m = cmyk[i + 1];
      if (cmyk[i + 2] > max_y) max_y = cmyk[i + 2];
      if (cmyk[i + 3] > max_k) max_k = cmyk[i + 3];
    }
    std::printf("white -> CMYK max per channel = (%d,%d,%d,%d)\n", max_c,
                max_m, max_y, max_k);
    // Perceptual rendering can leave a small ink floor on paper white; 16/255
    // is well below a visible tint while still catching a wrong profile.
    const int kWhiteTolerance = 16;
    if (max_c > kWhiteTolerance || max_m > kWhiteTolerance ||
        max_y > kWhiteTolerance || max_k > kWhiteTolerance) {
      std::fprintf(stderr,
                   "FAIL: white did not map near 0,0,0,0 (tolerance %d)\n",
                   kWhiteTolerance);
      ++failures;
    }
  }

  // (c) A bogus explicit path must fail, not silently fall back.
  const std::string bad_path = "/nonexistent/does-not-exist.icc";
  std::vector<uint8_t> out_bad;
  if (ConvertBgraToCmyk(bgra.data(), w, h, w * 4, &out_bad, nullptr,
                        &bad_path)) {
    std::fprintf(stderr,
                 "FAIL: bogus --icc path did not fail the conversion\n");
    ++failures;
  } else {
    std::printf("bogus ICC path correctly rejected: %s\n", bad_path.c_str());
  }

  if (failures == 0) {
    std::printf("icc_test: PASS\n");
    return 0;
  }
  std::fprintf(stderr, "icc_test: %d failure(s)\n", failures);
  return 1;
}
