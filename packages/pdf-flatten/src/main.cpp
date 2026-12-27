// flatten-pdf — transparency flattening module (pdfium-based).
//
// CLI entry point. Subcommands:
//   render <input.pdf> [out.bmp]   Render page 0 to a 24-bit BMP (smoke test).
//   detect <input.pdf>             Detect transparency across all pages.

#ifdef PDF_FLATTEN_HAS_PDFIUM
#include "fpdfview.h"

#include "fpdf_edit.h"

#include "composite.hpp"
#include "flatten.hpp"
#include "transparency.hpp"
#endif
#include "pdf_rewriter.hpp"
#include "region.hpp"
#include "region_growing.hpp"
#include "tile_manager.hpp"

#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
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

#ifdef PDF_FLATTEN_HAS_PDFIUM
// Writes a packed RGBA8 buffer as a bottom-up 24-bit BMP file.
//
// @param path      Output file path.
// @param width     Bitmap width in pixels.
// @param height    Bitmap height in pixels.
// @param stride    Row stride in bytes (may exceed width * 4).
// @param pixels    Pointer to the first byte of the BGRA pixel data.
// @returns         true on success, false on any I/O failure.
bool writeBmp24(const std::string& path, int width, int height, int stride,
                const uint8_t* pixels) {
  const int row_size = width * 3;
  const int padded_row = (row_size + 3) & ~3;
  const int data_size = padded_row * height;
  const int file_size = 54 + data_size;

  std::vector<uint8_t> file(static_cast<size_t>(file_size), 0);

  file[0] = 'B';
  file[1] = 'M';
  uint32_t u32 = static_cast<uint32_t>(file_size);
  std::memcpy(&file[2], &u32, 4);
  u32 = 54;
  std::memcpy(&file[10], &u32, 4);

  u32 = 40;
  std::memcpy(&file[14], &u32, 4);
  int32_t i32 = width;
  std::memcpy(&file[18], &i32, 4);
  i32 = height;
  std::memcpy(&file[22], &i32, 4);
  uint16_t u16 = 1;
  std::memcpy(&file[26], &u16, 2);
  u16 = 24;
  std::memcpy(&file[28], &u16, 2);

  uint8_t* dst = file.data() + 54;
  for (int y = height - 1; y >= 0; --y) {
    const uint8_t* src_row = pixels + static_cast<size_t>(y) * stride;
    for (int x = 0; x < width; ++x) {
      const uint8_t* src = src_row + static_cast<size_t>(x) * 4;  // B,G,R,A
      *dst++ = src[0];
      *dst++ = src[1];
      *dst++ = src[2];
    }
    dst += padded_row - row_size;
  }

  FILE* f = std::fopen(path.c_str(), "wb");
  if (f == nullptr) {
    return false;
  }
  const size_t written = std::fwrite(file.data(), 1, file.size(), f);
  const bool ok = (written == file.size());
  std::fclose(f);
  return ok;
}

/// Renders page 0 of the document to a BMP.
///
/// @param doc    Loaded document.
/// @param output Output BMP path.
/// @returns      0 on success, non-zero on failure.
int cmdRender(FPDF_DOCUMENT doc, const std::string& output) {
  FPDF_PAGE page = FPDF_LoadPage(doc, 0);
  if (page == nullptr) {
    std::fprintf(stderr, "FPDF_LoadPage failed\n");
    return 1;
  }

  const double page_w = FPDF_GetPageWidth(page);
  const double page_h = FPDF_GetPageHeight(page);
  std::printf("page_size=%.2fx%.2fpt\n", page_w, page_h);

  const int px_w = static_cast<int>(page_w * 150.0 / 72.0 + 0.5);
  const int px_h = static_cast<int>(page_h * 150.0 / 72.0 + 0.5);

  FPDF_BITMAP bitmap = FPDFBitmap_Create(px_w, px_h, /*alpha=*/1);
  if (bitmap == nullptr) {
    std::fprintf(stderr, "FPDFBitmap_Create failed\n");
    FPDF_ClosePage(page);
    return 1;
  }

  FPDFBitmap_FillRect(bitmap, 0, 0, px_w, px_h, 0xFFFFFFFF);
  FPDF_RenderPageBitmap(bitmap, page, 0, 0, px_w, px_h, 0, 0);

  const int stride = FPDFBitmap_GetStride(bitmap);
  const uint8_t* buffer =
      static_cast<const uint8_t*>(FPDFBitmap_GetBuffer(bitmap));
  const bool wrote = writeBmp24(output, px_w, px_h, stride, buffer);

  FPDFBitmap_Destroy(bitmap);
  FPDF_ClosePage(page);
  return wrote ? 0 : 1;
}

/// Detects and prints transparency facts for every page of the document.
///
/// @param doc Loaded document.
/// @returns  0 on success, non-zero on failure.
int cmdDetect(FPDF_DOCUMENT doc) {
  const int page_count = FPDF_GetPageCount(doc);
  std::printf("page_count=%d\n", page_count);

  for (int p = 0; p < page_count; ++p) {
    FPDF_PAGE page = FPDF_LoadPage(doc, p);
    if (page == nullptr) {
      std::fprintf(stderr, "page %d: FPDF_LoadPage failed\n", p);
      return 1;
    }

    const pdf_flatten::PageTransparency report =
        pdf_flatten::DetectPageTransparency(page, p);

    std::printf("page=%d has_transparency=%s objects=%zu\n", p,
                report.has_transparency ? "yes" : "no", report.objects.size());

    for (size_t i = 0; i < report.objects.size(); ++i) {
      const pdf_flatten::ObjectTransparency& o = report.objects[i];
      std::printf("  obj[%zu] type=%s transparency=%s fill_a=%u stroke_a=%u\n",
                  i, pdf_flatten::PageObjTypeName(o.type),
                  o.has_transparency ? "yes" : "no", o.fill_alpha,
                  o.stroke_alpha);
    }

    FPDF_ClosePage(page);
  }
  return 0;
}

/// Detects transparent objects and decomposes their bounds into atomic
/// flatten cells for every page of the document.
///
/// @param doc Loaded document.
/// @returns  0 on success, non-zero on failure.
int cmdRegions(FPDF_DOCUMENT doc) {
  const int page_count = FPDF_GetPageCount(doc);
  for (int p = 0; p < page_count; ++p) {
    FPDF_PAGE page = FPDF_LoadPage(doc, p);
    if (page == nullptr) {
      std::fprintf(stderr, "page %d: FPDF_LoadPage failed\n", p);
      return 1;
    }

    const pdf_flatten::PageTransparency report =
        pdf_flatten::DetectPageTransparency(page, p);

    std::vector<pdf_flatten::Rect> transparent_bounds;
    const int obj_count = FPDFPage_CountObjects(page);
    for (int i = 0; i < obj_count; ++i) {
      if (i >= static_cast<int>(report.objects.size())) {
        break;
      }
      if (!report.objects[static_cast<size_t>(i)].has_transparency) {
        continue;
      }
      FPDF_PAGEOBJECT obj = FPDFPage_GetObject(page, i);
      pdf_flatten::Rect b;
      if (pdf_flatten::GetObjectBounds(obj, &b)) {
        transparent_bounds.push_back(b);
      }
    }

    const std::vector<pdf_flatten::Rect> cells =
        pdf_flatten::DecomposeRegions(transparent_bounds);

    std::printf(
        "page=%d transparent_objects=%zu flatten_cells=%zu\n", p,
        transparent_bounds.size(), cells.size());
    for (const pdf_flatten::Rect& c : cells) {
      std::printf("  cell [%.1f %.1f %.1f %.1f] (w=%.1f h=%.1f)\n", c.left,
                  c.bottom, c.right, c.top, c.Width(), c.Height());
    }

    FPDF_ClosePage(page);
  }
  return 0;
}

/// Detects, decomposes, and composites every flatten cell on page 0, reporting
/// each cell's dimensions and center pixel (BGRA) to verify correct blending.
///
/// @param doc Loaded document.
/// @returns  0 on success, non-zero on failure.
int cmdComposite(FPDF_DOCUMENT doc) {
  FPDF_PAGE page = FPDF_LoadPage(doc, 0);
  if (page == nullptr) {
    std::fprintf(stderr, "FPDF_LoadPage failed\n");
    return 1;
  }

  const pdf_flatten::PageTransparency report =
      pdf_flatten::DetectPageTransparency(page, 0);

  std::vector<pdf_flatten::Rect> transparent_bounds;
  const int obj_count = FPDFPage_CountObjects(page);
  for (int i = 0; i < obj_count; ++i) {
    if (i >= static_cast<int>(report.objects.size())) {
      break;
    }
    if (!report.objects[static_cast<size_t>(i)].has_transparency) {
      continue;
    }
    FPDF_PAGEOBJECT obj = FPDFPage_GetObject(page, i);
    pdf_flatten::Rect b;
    if (pdf_flatten::GetObjectBounds(obj, &b)) {
      transparent_bounds.push_back(b);
    }
  }

  const std::vector<pdf_flatten::Rect> cells =
      pdf_flatten::DecomposeRegions(transparent_bounds);

  for (size_t ci = 0; ci < cells.size(); ++ci) {
    pdf_flatten::CompositedRegion region;
    if (!pdf_flatten::CompositeRegion(page, cells[ci], /*dpi=*/72.0f, &region)) {
      std::printf("cell[%zu] composite failed\n", ci);
      continue;
    }
    const int cx = region.width / 2;
    const int cy = region.height / 2;
    const uint8_t* p =
        region.bgra.data() + static_cast<size_t>(cy * region.width + cx) * 4;
    std::printf("cell[%zu] %dx%dpx center BGRA=(%u,%u,%u,%u)\n", ci,
                region.width, region.height, p[0], p[1], p[2], p[3]);
  }

  FPDF_ClosePage(page);
  return 0;
}

/// Flattens every transparent page (full-page raster replacement) and saves
/// the result to a new PDF.
///
/// @param doc    Loaded document.
/// @param output Output PDF path.
/// @param dpi    Raster resolution in dots per inch.
/// Decomposes transparent objects into adaptive (connected-region) tiles and
/// prints them, demonstrating the R3 refinement over the bounding-box union.
///
/// @param doc Loaded document.
/// @returns  0 on success, non-zero on failure.
int cmdTiles(FPDF_DOCUMENT doc, float threshold) {
  const int page_count = FPDF_GetPageCount(doc);
  for (int p = 0; p < page_count; ++p) {
    FPDF_PAGE page = FPDF_LoadPage(doc, p);
    if (page == nullptr) {
      std::fprintf(stderr, "page %d: FPDF_LoadPage failed\n", p);
      return 1;
    }

    const pdf_flatten::PageTransparency report =
        pdf_flatten::DetectPageTransparency(page, p);

    std::vector<pdf_flatten::Rect> transparent_bounds;
    const int obj_count = FPDFPage_CountObjects(page);
    for (int i = 0; i < obj_count; ++i) {
      if (i >= static_cast<int>(report.objects.size())) {
        break;
      }
      if (!report.objects[static_cast<size_t>(i)].has_transparency) {
        continue;
      }
      FPDF_PAGEOBJECT obj = FPDFPage_GetObject(page, i);
      pdf_flatten::Rect b;
      if (pdf_flatten::GetObjectBounds(obj, &b)) {
        transparent_bounds.push_back(b);
      }
    }

    const pdf_flatten::Rect page_bounds{
        0.0f, 0.0f, static_cast<float>(FPDF_GetPageWidth(page)),
        static_cast<float>(FPDF_GetPageHeight(page))};
    const std::vector<pdf_flatten::Rect> tiles =
        pdf_flatten::DecomposeAdaptiveRegions(transparent_bounds, page_bounds,
                                              /*cell_size=*/5.0f, threshold);

    std::printf("page=%d transparent_objects=%zu adaptive_tiles=%zu\n", p,
                transparent_bounds.size(), tiles.size());
    for (const pdf_flatten::Rect& t : tiles) {
      std::printf("  tile [%.1f %.1f %.1f %.1f] (w=%.1f h=%.1f)\n", t.left,
                  t.bottom, t.right, t.top, t.Width(), t.Height());
    }

    FPDF_ClosePage(page);
  }
  return 0;
}
#endif  // PDF_FLATTEN_HAS_PDFIUM

}  // namespace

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

/// Composites constant-fill transparency into opaque vector fills and writes
/// the rewritten PDF (the flat-colour vector-preservation stage, without
/// rasterization).
///
/// @param input  Input PDF path.
/// @param output Output PDF path.
/// @returns      0 on success, non-zero on failure.
bool ParseClipBleedPt(const std::string& raw, double* out) {
  if (raw.empty()) return false;
  char* end = nullptr;
  const double v = std::strtod(raw.c_str(), &end);
  if (end == raw.c_str() || *end != '\0') return false;
  if (!std::isfinite(v) || v < 0.0 || v > 5.0) return false;
  *out = v;
  return true;
}

int cmdRewrite(const std::string& input, const std::string& output,
               float dpi = 150.0f, double quality = 100.0,
               const std::string& icc_path = "",
               bool scrub_transparency = false,
               pdf_flatten::SpotPolicy spot_policy =
                   pdf_flatten::SpotPolicy::kConvertToProcess,
               double clip_bleed_pt = 0.5) {
  const std::vector<uint8_t> raw = ReadFile(input);
  if (raw.empty()) {
    std::fprintf(stderr, "read failed: %s\n", input.c_str());
    return 1;
  }
  pdf_flatten::FlattenOptions options;
  options.dpi = dpi;
  options.transparency_quality = quality;
  options.icc_path = icc_path;
  options.scrub_transparency = scrub_transparency;
  options.spot_policy = spot_policy;
  options.clip_bleed_pt = clip_bleed_pt;
  const pdf_flatten::FlattenReport report =
      pdf_flatten::RewriteConstantFill(raw, nullptr, options);
  if (!report.ok || report.bytes.empty()) {
    if (!report.error.empty()) {
      std::fprintf(stderr, "rewrite failed: %s\n", report.error.c_str());
    } else if (report.pages_failed > 0) {
      std::fprintf(stderr, "rewrite failed: %d page(s) require rasterization "
                           "(complex regions) but no render document was loaded\n",
                   report.pages_failed);
    } else {
      std::fprintf(stderr, "rewrite failed: %s\n", input.c_str());
    }
    return 1;
  }
  if (!WriteFile(output, report.bytes)) {
    std::fprintf(stderr, "write failed: %s\n", output.c_str());
    return 1;
  }
  std::printf("rewrote=%s %s\n", input.c_str(), output.c_str());
  return 0;
}

/// Parses the global `--icc <path>` / `--icc=<path>` option, then dispatches
/// the subcommand on the remaining positional arguments.
///
/// `--icc` overrides the CMYK ICC profile used when rasterizing transparent
/// regions (precedence: `--icc` > PDF `/OutputIntent` > bundled default). A
/// missing value or an unreadable file is reported to stderr and fails.
///
/// @param argc Argument count.
/// @param argv argv[1] is the subcommand, argv[2] the input PDF path.
/// @returns 0 on success, non-zero on failure.
int main(int argc, char** argv) {
  // Split out the global --icc option so the rest stay positional.
  std::vector<std::string> pos;
  std::string icc_path;
  bool scrub_transparency = false;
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
    } else if (arg == "--scrub-transparency") {
      scrub_transparency = true;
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
    } else {
      pos.push_back(arg);
    }
  }
  if (!icc_path.empty() && !FileReadable(icc_path)) {
    std::fprintf(stderr, "error: cannot read ICC profile: %s\n",
                 icc_path.c_str());
    return 1;
  }
  if (pos.size() < 2) {
    std::fprintf(stderr,
                 "usage: flatten-pdf <render|detect|regions|composite|flatten|"
                 "tiles|rewrite> <input.pdf> [output] [dpi] [quality] "
                 "[tiling_mode cols rows] [--icc <path>] "
                 "[--scrub-transparency] "
                 "[--spot-policy <convert-to-process|preserve>] "
                 "[--clip-bleed-pt <0..5>]\n");
    return 2;
  }
  const std::string cmd = pos[0];
  const std::string input = pos[1];

  // `rewrite` operates on the raw file bytes and needs no pdfium document.
  if (cmd == "rewrite") {
    const std::string output = pos.size() >= 3 ? pos[2] : "rewritten.pdf";
    const float dpi = (pos.size() >= 4) ? std::strtof(pos[3].c_str(), nullptr)
                                       : 150.0f;
    const double quality =
        (pos.size() >= 5) ? std::strtod(pos[4].c_str(), nullptr) : 100.0;
    return cmdRewrite(input, output, dpi, quality, icc_path,
                      scrub_transparency, spot_policy, clip_bleed_pt);
  }

  // `flatten` rewrites the raw bytes directly (vector via the plane map, raster
  // via Ghostscript native pamcmyk32/tiffsep on the PDF/X-1a --scrub-transparency
  // path — zero PDFium initialization needed for production X-1a flattening).
  if (cmd == "flatten") {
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
    FPDF_DOCUMENT render_doc = nullptr;
#ifdef PDF_FLATTEN_HAS_PDFIUM
    if (!scrub_transparency) {
      FPDF_InitLibrary();
      render_doc = FPDF_LoadMemDocument(
          raw.data(), static_cast<int>(raw.size()), nullptr);
    }
#endif
    pdf_flatten::FlattenOptions options;
    options.dpi = dpi;
    options.transparency_quality = quality;
    options.tiling = tiling;
    options.icc_path = icc_path;
    options.scrub_transparency = scrub_transparency;
    options.spot_policy = spot_policy;
    options.clip_bleed_pt = clip_bleed_pt;
    const pdf_flatten::FlattenReport report =
        pdf_flatten::RewriteConstantFill(raw, render_doc, options);
#ifdef PDF_FLATTEN_HAS_PDFIUM
    if (!scrub_transparency) {
      if (render_doc != nullptr) {
        FPDF_CloseDocument(render_doc);
      }
      FPDF_DestroyLibrary();
    }
#endif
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

#ifdef PDF_FLATTEN_HAS_PDFIUM
  FPDF_InitLibrary();
  FPDF_DOCUMENT doc = FPDF_LoadDocument(input.c_str(), nullptr);
  if (doc == nullptr) {
    std::fprintf(stderr, "FPDF_LoadDocument failed: %lu\n", FPDF_GetLastError());
    FPDF_DestroyLibrary();
    return 1;
  }

  int result = 1;
  if (cmd == "render") {
    result = cmdRender(doc, pos.size() >= 3 ? pos[2] : "out.bmp");
  } else if (cmd == "detect") {
    result = cmdDetect(doc);
  } else if (cmd == "regions") {
    result = cmdRegions(doc);
  } else if (cmd == "composite") {
    result = cmdComposite(doc);
  } else if (cmd == "tiles") {
    const float threshold = (pos.size() >= 3)
                                ? std::strtof(pos[2].c_str(), nullptr)
                                : 4000.0f;
    result = cmdTiles(doc, threshold);
  } else {
    std::fprintf(stderr, "unknown subcommand: %s\n", cmd.c_str());
    result = 2;
  }

  FPDF_CloseDocument(doc);
  FPDF_DestroyLibrary();
  return result;
#else
  std::fprintf(stderr,
               "error: subcommand '%s' requires PDFium support; rebuild with "
               "-DPDF_FLATTEN_WITH_PDFIUM=ON\n",
               cmd.c_str());
  return 2;
#endif
}
