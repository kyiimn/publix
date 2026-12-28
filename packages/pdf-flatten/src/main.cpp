// flatten-pdf — PDF/X-1a transparency flattening native CLI.
//
// Single subcommand:
//   flatten <input.pdf> [output] [dpi] [quality] [tiling_mode cols rows]
//           [--icc <path>] [--spot-policy <convert-to-process|preserve>]
//           [--clip-bleed-pt <0..5>]

#include "pdf_rewriter.hpp"
#include "tile_manager.hpp"

#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <string>
#include <vector>

namespace {

/// Reads a whole file into a byte vector.
///
/// @param path Input file path.
/// @returns The file bytes, or an empty vector on failure.
std::vector<uint8_t> ReadFile(const std::string& path) {
  FILE* f = std::fopen(path.c_str(), "rb");
  if (f == nullptr) {
    return {};
  }
  std::fseek(f, 0, SEEK_END);
  const long n = std::ftell(f);
  std::fseek(f, 0, SEEK_SET);
  std::vector<uint8_t> buf(n > 0 ? static_cast<size_t>(n) : 0);
  if (n > 0) {
    std::fread(buf.data(), 1, static_cast<size_t>(n), f);
  }
  std::fclose(f);
  return buf;
}

/// Writes bytes to a file.
///
/// @param path Output file path.
/// @param data Bytes to write.
/// @returns true on success.
bool WriteFile(const std::string& path, const std::vector<uint8_t>& data) {
  FILE* f = std::fopen(path.c_str(), "wb");
  if (f == nullptr) {
    return false;
  }
  const size_t written = std::fwrite(data.data(), 1, data.size(), f);
  std::fclose(f);
  return written == data.size();
}

/// True when @p path can be opened for reading.
///
/// @param path Candidate file path.
/// @returns true when the file exists and is readable.
bool FileReadable(const std::string& path) {
  FILE* f = std::fopen(path.c_str(), "rb");
  if (f == nullptr) {
    return false;
  }
  std::fclose(f);
  return true;
}

/// Parses the `--clip-bleed-pt` value (finite number in [0, 5]).
///
/// @param raw Raw argument text.
/// @param out Receives the parsed value.
/// @returns true when valid.
bool ParseClipBleedPt(const std::string& raw, double* out) {
  if (raw.empty()) return false;
  char* end = nullptr;
  const double v = std::strtod(raw.c_str(), &end);
  if (end == raw.c_str() || *end != '\0') return false;
  if (!std::isfinite(v) || v < 0.0 || v > 5.0) return false;
  *out = v;
  return true;
}

}  // namespace

/// Parses global options and dispatches the single `flatten` subcommand.
///
/// `--icc` overrides the CMYK ICC profile used when rasterizing transparent
/// regions (precedence: `--icc` > PDF `/OutputIntent` > bundled default). A
/// missing value or an unreadable file is reported to stderr and fails.
///
/// @param argc Argument count.
/// @param argv argv[1] is the subcommand (`flatten`), argv[2] the input PDF.
/// @returns 0 on success, non-zero on failure (2 for usage errors).
int main(int argc, char** argv) {
  std::vector<std::string> pos;
  std::string icc_path;
  double clip_bleed_pt = 0.5;
  pdf_flatten::SpotPolicy spot_policy =
      pdf_flatten::SpotPolicy::kConvertToProcess;
  auto parse_spot_policy = [](const std::string& v,
                              pdf_flatten::SpotPolicy* out) -> bool {
    if (v == "convert-to-process") {
      *out = pdf_flatten::SpotPolicy::kConvertToProcess;
      return true;
    }
    if (v == "preserve") {
      *out = pdf_flatten::SpotPolicy::kPreserve;
      return true;
    }
    return false;
  };
  for (int i = 1; i < argc; ++i) {
    const std::string arg = argv[i];
    if (arg == "--icc") {
      if (i + 1 >= argc || argv[i + 1][0] == '\0') {
        std::fprintf(stderr, "error: --icc requires a profile path\n");
        return 2;
      }
      icc_path = argv[++i];
    } else if (arg.rfind("--icc=", 0) == 0) {
      icc_path = arg.substr(6);
      if (icc_path.empty()) {
        std::fprintf(stderr, "error: --icc requires a profile path\n");
        return 2;
      }
    } else if (arg == "--spot-policy") {
      if (i + 1 >= argc || !parse_spot_policy(argv[i + 1], &spot_policy)) {
        std::fprintf(stderr,
                     "error: --spot-policy must be convert-to-process or "
                     "preserve\n");
        return 2;
      }
      ++i;
    } else if (arg.rfind("--spot-policy=", 0) == 0) {
      if (!parse_spot_policy(arg.substr(14), &spot_policy)) {
        std::fprintf(stderr,
                     "error: --spot-policy must be convert-to-process or "
                     "preserve\n");
        return 2;
      }
    } else if (arg == "--clip-bleed-pt") {
      if (i + 1 >= argc || !ParseClipBleedPt(argv[i + 1], &clip_bleed_pt)) {
        std::fprintf(
            stderr,
            "error: --clip-bleed-pt requires a finite number in 0..5\n");
        return 2;
      }
      ++i;
    } else if (arg.rfind("--clip-bleed-pt=", 0) == 0) {
      if (!ParseClipBleedPt(arg.substr(16), &clip_bleed_pt)) {
        std::fprintf(
            stderr,
            "error: --clip-bleed-pt requires a finite number in 0..5\n");
        return 2;
      }
    } else if (arg.rfind("--", 0) == 0) {
      std::fprintf(stderr, "error: unknown option: %s\n", arg.c_str());
      return 2;
    } else {
      pos.push_back(arg);
    }
  }
  if (!icc_path.empty() && !FileReadable(icc_path)) {
    std::fprintf(stderr, "error: cannot read ICC profile: %s\n",
                 icc_path.c_str());
    return 1;
  }
  if (pos.size() < 2 || pos[0] != "flatten") {
    std::fprintf(
        stderr,
        "usage: flatten-pdf flatten <input.pdf> [output] [dpi] [quality] "
        "[tiling_mode cols rows] [--icc <path>] "
        "[--spot-policy <convert-to-process|preserve>] "
        "[--clip-bleed-pt <0..5>]\n");
    return 2;
  }

  const std::string input = pos[1];
  const std::string output = pos.size() >= 3 ? pos[2] : "flat.pdf";
  const float dpi = (pos.size() >= 4) ? std::strtof(pos[3].c_str(), nullptr)
                                     : 150.0f;
  const double quality =
      (pos.size() >= 5) ? std::strtod(pos[4].c_str(), nullptr) : 100.0;
  pdf_flatten::TilingOptions tiling;
  if (pos.size() >= 6) {
    tiling.mode =
        static_cast<pdf_flatten::TilingMode>(std::atoi(pos[5].c_str()));
  }
  if (pos.size() >= 7) {
    tiling.cols = std::atoi(pos[6].c_str());
  }
  if (pos.size() >= 8) {
    tiling.rows = std::atoi(pos[7].c_str());
  }

  const std::vector<uint8_t> raw = ReadFile(input);
  if (raw.empty()) {
    std::fprintf(stderr, "read failed: %s\n", input.c_str());
    return 1;
  }
  pdf_flatten::FlattenOptions options;
  options.dpi = dpi;
  options.transparency_quality = quality;
  options.tiling = tiling;
  options.icc_path = icc_path;
  options.spot_policy = spot_policy;
  options.clip_bleed_pt = clip_bleed_pt;
  const pdf_flatten::FlattenReport report =
      pdf_flatten::RewriteConstantFill(raw, options);
  if (!report.ok || report.bytes.empty()) {
    if (!report.error.empty()) {
      std::fprintf(stderr, "flatten failed: %s\n", report.error.c_str());
    } else if (report.pages_failed > 0) {
      std::fprintf(stderr,
                   "flatten failed: %d page(s) still contain transparency\n",
                   report.pages_failed);
    } else {
      std::fprintf(stderr,
                   "flatten failed: unsupported or malformed input\n");
    }
    return 1;
  }
  const bool ok = WriteFile(output, report.bytes);
  std::printf("flattened=%s %s (pages=%d transparent=%d)\n",
              ok ? "ok" : "FAILED", output.c_str(), report.pages_total,
              report.pages_with_transparency);
  return ok ? 0 : 1;
}
