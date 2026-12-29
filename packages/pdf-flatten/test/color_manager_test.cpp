// Unit test for the LittleCMS2 OutputIntent RGB→CMYK converter.

#include "color_manager.hpp"

#include <array>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <limits>
#include <fstream>
#include <string>
#include <vector>

namespace {

bool Near(double actual, double expected, double tol = 0.005) {
  return std::fabs(actual - expected) <= tol;
}

}  // namespace

int main() {
  int failures = 0;

  pdf_flatten::ColorManager manager("");
  if (!manager.ok()) {
    std::fprintf(stderr, "FAIL: default profile manager not ok: %s\n",
                 manager.error().c_str());
    return 1;
  }

  // Pure red under ISO Coated v2 (relative colorimetric + BPC),
  // cross-checked against LittleCMS transicc -b: C 0%, M 94.7768%,
  // Y 99.1119%, K 0%.
  std::array<double, 4> red{};
  if (!manager.RgbToCmyk(1.0, 0.0, 0.0, &red)) {
    std::fprintf(stderr, "FAIL: RgbToCmyk(red) failed\n");
    ++failures;
  } else if (!Near(red[0], 0.0) || !Near(red[1], 0.947768) ||
             !Near(red[2], 0.991119) || !Near(red[3], 0.0)) {
    std::fprintf(stderr, "FAIL: red CMYK = %.4f %.4f %.4f %.4f\n", red[0],
                 red[1], red[2], red[3]);
    ++failures;
  }

  // Pure blue with transicc -b: C 95.0271%, M 100%, Y 0%, K 0%; the naive
  // 1-r formula would yield C 100%, M 100%, Y 0%, K 0%.
  std::array<double, 4> blue{};
  if (!manager.RgbToCmyk(0.0, 0.0, 1.0, &blue)) {
    std::fprintf(stderr, "FAIL: RgbToCmyk(blue) failed\n");
    ++failures;
  } else if (!Near(blue[0], 0.950271) || !Near(blue[1], 1.0) ||
             !Near(blue[2], 0.0) || !Near(blue[3], 0.0)) {
    std::fprintf(stderr, "FAIL: blue CMYK = %.4f %.4f %.4f %.4f\n", blue[0],
                 blue[1], blue[2], blue[3]);
    ++failures;
  }

  // A missing profile must fail closed (no approximation fallback).
  ::setenv("PDF_FLATTEN_ICC_CMYK", "/nonexistent/profile.icc", 1);
  pdf_flatten::ColorManager bad("/nonexistent/profile.icc");
  std::array<double, 4> out{};
  if (bad.ok() || bad.RgbToCmyk(1.0, 0.0, 0.0, &out)) {
    std::fprintf(stderr, "FAIL: invalid ICC path did not fail closed\n");
    ++failures;
  }
  ::unsetenv("PDF_FLATTEN_ICC_CMYK");

  // Non-finite RGB inputs must be rejected instead of silently becoming 65535.
  const double nan = std::numeric_limits<double>::quiet_NaN();
  const double inf = std::numeric_limits<double>::infinity();
  for (const std::array<double, 3>& input : {
           std::array<double, 3>{nan, 0.0, 0.0},
           std::array<double, 3>{0.0, inf, 0.0},
           std::array<double, 3>{0.0, 0.0, -inf}}) {
    std::array<double, 4> rejected{};
    if (manager.RgbToCmyk(input[0], input[1], input[2], &rejected)) {
      std::fprintf(stderr, "FAIL: non-finite RGB input unexpectedly succeeded\n");
      ++failures;
    }
  }

  {
    std::array<double, 4> lab{};
    if (!manager.LabToCmyk(50.0, 0.0, 0.0, &lab) ||
        !Near(lab[0], 0.494072) || !Near(lab[1], 0.401053) ||
        !Near(lab[2], 0.393576) || !Near(lab[3], 0.266239)) {
      std::fprintf(stderr, "FAIL: Lab(50,0,0) CMYK = %.4f %.4f %.4f %.4f\n",
                   lab[0], lab[1], lab[2], lab[3]);
      ++failures;
    }
    std::array<double, 4> bad_lab{};
    if (manager.LabToCmyk(nan, 0.0, 0.0, &bad_lab) ||
        manager.LabToCmyk(0.0, inf, 0.0, &bad_lab)) {
      std::fprintf(stderr, "FAIL: non-finite Lab input accepted\n");
      ++failures;
    }
    double wp[3] = {0.9505, 1.0, 1.089};
    std::array<double, 4> gray{};
    if (!manager.CalGrayToCmyk(0.5, 1.0, wp, &gray)) {
      std::fprintf(stderr, "FAIL: CalGrayToCmyk failed\n");
      ++failures;
    } else {
      for (double v : gray) {
        if (!std::isfinite(v) || v < 0.0 || v > 1.0) {
          std::fprintf(stderr, "FAIL: CalGrayToCmyk out of range\n");
          ++failures;
          break;
        }
      }
    }
    double rgb[3] = {1.0, 0.0, 0.0};
    double gamma[3] = {1.0, 1.0, 1.0};
    double matrix[9] = {1, 0, 0, 0, 1, 0, 0, 0, 1};
    std::array<double, 4> calrgb{};
    if (!manager.CalRgbToCmyk(rgb, gamma, matrix, wp, &calrgb)) {
      std::fprintf(stderr, "FAIL: CalRgbToCmyk failed\n");
      ++failures;
    }
    // ICCBased with the OutputIntent CMYK profile itself must preserve values.
    std::ifstream ifs("/home/kyiimn/Projects/publix/packages/pdf-flatten/icc/ISOcoated_v2_eci.icc",
                      std::ios::binary);
    std::string icc_bytes((std::istreambuf_iterator<char>(ifs)),
                          std::istreambuf_iterator<char>());
    const double in_cmyk[4] = {0.494072, 0.401053, 0.393576, 0.266239};
    std::array<double, 4> icc_out{};
    if (icc_bytes.empty() ||
        !manager.IccBytesToCmyk(icc_bytes, 4, in_cmyk, &icc_out) ||
        !Near(icc_out[0], in_cmyk[0], 0.02) ||
        !Near(icc_out[1], in_cmyk[1], 0.02) ||
        !Near(icc_out[2], in_cmyk[2], 0.02) ||
        !Near(icc_out[3], in_cmyk[3], 0.02)) {
      std::fprintf(stderr, "FAIL: IccBytesToCmyk identity CMYK check failed\n");
      ++failures;
    }
    if (manager.IccBytesToCmyk(icc_bytes, 3, in_cmyk, &icc_out)) {
      std::fprintf(stderr, "FAIL: IccBytesToCmyk accepted channel count mismatch\n");
      ++failures;
    }
  }

  if (failures == 0) {
    std::printf("color_manager_test: PASS\n");
    return 0;
  }
  std::fprintf(stderr, "color_manager_test: %d failure(s)\n", failures);
  return 1;
}
