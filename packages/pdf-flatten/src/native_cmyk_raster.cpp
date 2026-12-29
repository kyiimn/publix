#include "native_cmyk_raster.hpp"

#include "cmyk.hpp"
#include "pdf_dom.hpp"

#include <tiffio.h>

#include <signal.h>
#include <spawn.h>
#include <sys/wait.h>
#include <unistd.h>

#include <algorithm>
#include <cerrno>
#include <chrono>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <sstream>
#include <thread>

extern char** environ;

namespace pdf_flatten {

namespace {

namespace fs = std::filesystem;

/// RAII temporary directory ensuring zero leftover files on every exit path.
class ScopedTempDir {
 public:
  ScopedTempDir() {
    char tmpl[] = "/tmp/pdf-flatten-gs-XXXXXX";
    char* created = mkdtemp(tmpl);
    if (created != nullptr) {
      path_ = created;
    }
  }
  ~ScopedTempDir() {
    if (!path_.empty()) {
      std::error_code ec;
      fs::remove_all(path_, ec);
    }
  }
  ScopedTempDir(const ScopedTempDir&) = delete;
  ScopedTempDir& operator=(const ScopedTempDir&) = delete;
  const std::string& path() const { return path_; }
  bool valid() const { return !path_.empty(); }

 private:
  std::string path_;
};

std::string ResolveGsBin() {
  const char* env = std::getenv("GS_BIN");
  if (env != nullptr && env[0] != '\0') {
    return env;
  }
  return "gs";
}

long ResolveGsTimeoutSeconds() {
  constexpr long kDefaultTimeoutSeconds = 180;
  const char* env = std::getenv("PDF_FLATTEN_GS_TIMEOUT_SEC");
  if (env == nullptr || env[0] == '\0') {
    return kDefaultTimeoutSeconds;
  }
  errno = 0;
  char* end = nullptr;
  const long parsed = std::strtol(env, &end, 10);
  if (errno != 0 || end == env || *end != '\0' || parsed <= 0) {
    return kDefaultTimeoutSeconds;
  }
  return parsed;
}

bool WriteBinaryFile(const std::string& path,
                     const std::vector<uint8_t>& bytes) {
  std::ofstream ofs(path, std::ios::binary);
  if (!ofs) return false;
  ofs.write(reinterpret_cast<const char*>(bytes.data()),
            static_cast<std::streamsize>(bytes.size()));
  return ofs.good();
}

bool RunProcessNoShell(const std::vector<std::string>& args,
                       std::string* err) {
  if (args.empty()) return false;
  std::vector<char*> argv;
  argv.reserve(args.size() + 1);
  for (const std::string& a : args) {
    argv.push_back(const_cast<char*>(a.c_str()));
  }
  argv.push_back(nullptr);

  pid_t pid = -1;
  const int rc = posix_spawnp(&pid, argv[0], nullptr, nullptr, argv.data(),
                              environ);
  if (rc != 0) {
    if (err != nullptr) {
      *err = "posix_spawnp failed: " + std::string(std::strerror(rc));
    }
    return false;
  }
  int status = 0;
  const auto deadline = std::chrono::steady_clock::now() +
                        std::chrono::seconds(ResolveGsTimeoutSeconds());
  for (;;) {
    const pid_t waited = waitpid(pid, &status, WNOHANG);
    if (waited == pid) break;
    if (waited < 0) {
      if (errno == EINTR) continue;
      if (err != nullptr) *err = "waitpid failed";
      return false;
    }
    if (std::chrono::steady_clock::now() >= deadline) {
      kill(pid, SIGKILL);
      while (waitpid(pid, &status, 0) < 0 && errno == EINTR) {
      }
      if (err != nullptr) *err = "Ghostscript timed out";
      return false;
    }
    std::this_thread::sleep_for(std::chrono::milliseconds(10));
  }
  if (!WIFEXITED(status) || WEXITSTATUS(status) != 0) {
    if (err != nullptr) {
      *err = "gs exited non-zero (status=" +
             std::to_string(WIFEXITED(status) ? WEXITSTATUS(status) : -1) + ")";
    }
    return false;
  }
  return true;
}

/// Writes a standalone 1-page PDF for `page_index` (with `/CropBox` set to
/// `bbox` when non-null) to `out_path`. Always emitting a 1-page PDF allows
/// Ghostscript to run without `-dFirstPage`/`-dLastPage`/`-sPageList`,
/// avoiding a Ghostscript 10.00.0 `tiffsep` bug that blanks solid spot plates
/// when page-range filters are active.
bool PrepareInputPdf(const std::vector<uint8_t>& pdf_bytes, int page_index,
                     const double* bbox, const std::string& out_path,
                     std::string* err) {
  PdfDom dom;
  if (!dom.LoadFromMemory(pdf_bytes, err)) return false;
  const int page_count = dom.PageCount();
  if (page_index < 0 || page_index >= page_count) {
    if (err != nullptr) *err = "invalid page index for rasterization";
    return false;
  }
  if (page_count == 1 && bbox == nullptr) {
    return WriteBinaryFile(out_path, pdf_bytes);
  }
  std::vector<uint8_t> single_page;
  if (!dom.ExtractSinglePage(page_index, bbox, &single_page, "1.4", err)) {
    return false;
  }
  return WriteBinaryFile(out_path, single_page);
}

bool ParsePamCmyk(const std::string& pam_path, int* w, int* h,
                  std::vector<uint8_t>* pixels, std::string* err) {
  std::ifstream ifs(pam_path, std::ios::binary);
  if (!ifs) {
    if (err != nullptr) *err = "failed to open PAM output";
    return false;
  }
  std::string line;
  if (!std::getline(ifs, line) || line.rfind("P7", 0) != 0) {
    if (err != nullptr) *err = "invalid PAM header";
    return false;
  }
  int width = 0, height = 0, depth = 0, maxval = 0;
  bool got_endhdr = false;
  while (std::getline(ifs, line)) {
    if (!line.empty() && line.back() == '\r') line.pop_back();
    if (line == "ENDHDR") {
      got_endhdr = true;
      break;
    }
    std::istringstream iss(line);
    std::string key;
    iss >> key;
    int* field = nullptr;
    if (key == "WIDTH") field = &width;
    else if (key == "HEIGHT") field = &height;
    else if (key == "DEPTH") field = &depth;
    else if (key == "MAXVAL") field = &maxval;
    if (field != nullptr && !(iss >> *field)) {
      if (err != nullptr) *err = "invalid PAM size field";
      return false;
    }
  }
  if (!got_endhdr || width <= 0 || height <= 0 || depth != 4 || maxval != 255) {
    if (err != nullptr) *err = "unsupported PAM dimensions/depth";
    return false;
  }
  constexpr size_t kMaxPamBytes = 512ULL * 1024ULL * 1024ULL;
  const size_t w_sz = static_cast<size_t>(width);
  const size_t h_sz = static_cast<size_t>(height);
  if (w_sz > kMaxPamBytes / 4 || h_sz > (kMaxPamBytes / 4) / w_sz) {
    if (err != nullptr) *err = "PAM image dimensions exceed safe memory limit";
    return false;
  }
  const size_t nbytes = w_sz * h_sz * 4;
  const auto data_start = ifs.tellg();
  ifs.seekg(0, std::ios::end);
  const auto data_end = ifs.tellg();
  if (data_start < 0 || data_end < data_start ||
      data_end - data_start < static_cast<std::streamoff>(nbytes)) {
    if (err != nullptr) *err = "truncated PAM pixel data";
    return false;
  }
  ifs.seekg(data_start);
  std::vector<uint8_t> samples(nbytes);
  if (!ifs.read(reinterpret_cast<char*>(samples.data()), static_cast<std::streamsize>(nbytes))) {
    if (err != nullptr) *err = "truncated PAM pixel data";
    return false;
  }
  *pixels = std::move(samples);
  *w = width;
  *h = height;
  return true;
}

bool ReadTiffGray8(const std::string& path, int* w, int* h,
                   std::vector<uint8_t>* plane, std::string* err) {
  TIFF* tif = TIFFOpen(path.c_str(), "r");
  if (tif == nullptr) {
    if (err != nullptr) *err = "TIFFOpen failed: " + path;
    return false;
  }
  uint32_t width = 0, height = 0;
  uint16_t bps = 0, spp = 0, photometric = PHOTOMETRIC_MINISWHITE;
  TIFFGetField(tif, TIFFTAG_IMAGEWIDTH, &width);
  TIFFGetField(tif, TIFFTAG_IMAGELENGTH, &height);
  TIFFGetField(tif, TIFFTAG_BITSPERSAMPLE, &bps);
  TIFFGetField(tif, TIFFTAG_SAMPLESPERPIXEL, &spp);
  TIFFGetFieldDefaulted(tif, TIFFTAG_PHOTOMETRIC, &photometric);
  if (width == 0 || height == 0 || bps != 8 || spp != 1) {
    TIFFClose(tif);
    if (err != nullptr) *err = "unsupported tiffsep plate format";
    return false;
  }
  constexpr uint64_t kMaxPlatePixels = 268435456ULL;
  const uint64_t pixel_count =
      static_cast<uint64_t>(width) * static_cast<uint64_t>(height);
  if (pixel_count == 0 || pixel_count > kMaxPlatePixels) {
    TIFFClose(tif);
    if (err != nullptr) *err = "tiffsep plate dimensions exceed safety limit";
    return false;
  }
  plane->resize(static_cast<size_t>(pixel_count));
  for (uint32_t y = 0; y < height; ++y) {
    uint8_t* row = plane->data() + static_cast<size_t>(y) * width;
    if (TIFFReadScanline(tif, row, y) < 0) {
      TIFFClose(tif);
      if (err != nullptr) *err = "TIFFReadScanline failed";
      return false;
    }
    // Ghostscript tiffsep writes plates with PhotometricInterpretation = 1
    // (BlackIsZero): 255 = white paper (0% ink), 0 = 100% solid ink.
    // Invert to ink-density convention (0 = 0% ink, 255 = 100% ink) so PDF
    // Image XObject default /Decode [0 1 ...] and `has_ink` (v != 0) are exact.
    if (photometric == PHOTOMETRIC_MINISBLACK) {
      for (uint32_t x = 0; x < width; ++x) {
        row[x] = static_cast<uint8_t>(255 - row[x]);
      }
    }
  }
  TIFFClose(tif);
  *w = static_cast<int>(width);
  *h = static_cast<int>(height);
  return true;
}

std::string FmtDpi(float dpi) {
  char buf[32];
  std::snprintf(buf, sizeof(buf), "%.2f", static_cast<double>(dpi));
  return buf;
}

std::string EffectiveIccPath(const std::string& icc_path) {
  if (!icc_path.empty()) return icc_path;
  return DefaultCmykProfilePath();
}

}  // namespace

bool ParseSpotPlateTiffFilename(const std::string& filename,
                                std::string* spot_name) {
  if (filename.rfind("out(", 0) != 0 || filename.size() < 10 ||
      filename.substr(filename.size() - 5) != ").tif") {
    return false;
  }
  if (spot_name != nullptr) {
    *spot_name = filename.substr(4, filename.size() - 9);
  }
  return true;
}

bool ValidateTiffsepPlateDimensions(int plate_width, int plate_height,
                                    int base_width, int base_height,
                                    std::string* error_out) {
  if (plate_width != base_width || plate_height != base_height) {
    if (error_out != nullptr) {
      *error_out = "mismatched tiffsep spot plate dimensions";
    }
    return false;
  }
  return true;
}

NativeRasterResult RenderNativeCmykPam(const std::vector<uint8_t>& pdf_bytes,
                                       int page_index, float dpi,
                                       const double* bbox,
                                       const std::string& icc_path) {
  NativeRasterResult res;
  ScopedTempDir tmp;
  if (!tmp.valid()) {
    res.error = "failed to create temp directory";
    return res;
  }
  const std::string in_pdf = tmp.path() + "/in.pdf";
  const std::string out_pam = tmp.path() + "/out.pam";
  if (!PrepareInputPdf(pdf_bytes, page_index, bbox, in_pdf, &res.error)) {
    return res;
  }
  const std::string eff_icc = EffectiveIccPath(icc_path);
  if (eff_icc.empty()) {
    res.error = "Missing CMYK ICC profile for PDF/X-1a rasterization";
    return res;
  }
  // PrepareInputPdf guarantees a 1-page PDF; omit -dFirstPage/-dLastPage
  // (GS 10.00.0 tiffsep blanks solid spot plates when page filters are set).
  std::vector<std::string> args = {
      ResolveGsBin(),
      "-dSAFER",
      "-dNOPAUSE",
      "-dBATCH",
      "-dQUIET",
      "-sDEVICE=pamcmyk32",
      "-r" + FmtDpi(dpi),
      "-dUseCropBox",
      "-sOverprint=simulate",
      "-dOverrideICC=false",
      "-dRenderIntent=1",
      "-dBlackPtComp=1",
      "-dTextAlphaBits=1",
  };
  if (!eff_icc.empty()) {
    args.push_back("-sDefaultCMYKProfile=" + eff_icc);
    args.push_back("-sOutputICCProfile=" + eff_icc);
  }
  args.push_back("-sOutputFile=" + out_pam);
  args.push_back(in_pdf);

  if (!RunProcessNoShell(args, &res.error)) return res;
  if (!ParsePamCmyk(out_pam, &res.width, &res.height, &res.pixels,
                    &res.error)) {
    return res;
  }
  res.ok = true;
  return res;
}

NativeRasterResult RenderNativeSpotTiffSep(
    const std::vector<uint8_t>& pdf_bytes, int page_index, float dpi,
    const double* bbox, const std::string& icc_path) {
  NativeRasterResult res;
  ScopedTempDir tmp;
  if (!tmp.valid()) {
    res.error = "failed to create temp directory";
    return res;
  }
  const std::string in_pdf = tmp.path() + "/in.pdf";
  const std::string out_tif = tmp.path() + "/out.tif";
  if (!PrepareInputPdf(pdf_bytes, page_index, bbox, in_pdf, &res.error)) {
    return res;
  }
  const std::string eff_icc = EffectiveIccPath(icc_path);
  if (eff_icc.empty()) {
    res.error = "Missing CMYK ICC profile for PDF/X-1a rasterization";
    return res;
  }
  // PrepareInputPdf guarantees a 1-page PDF; omit -dFirstPage/-dLastPage
  // (GS 10.00.0 tiffsep blanks solid spot plates when page filters are set).
  std::vector<std::string> args = {
      ResolveGsBin(),
      "-dSAFER",
      "-dNOPAUSE",
      "-dBATCH",
      "-dQUIET",
      "-sDEVICE=tiffsep",
      "-r" + FmtDpi(dpi),
      "-dUseCropBox",
      "-sOverprint=simulate",
      "-dOverrideICC=false",
      "-dRenderIntent=1",
      "-dBlackPtComp=1",
      "-dTextAlphaBits=1",
  };
  if (!eff_icc.empty()) {
    args.push_back("-sDefaultCMYKProfile=" + eff_icc);
    args.push_back("-sOutputICCProfile=" + eff_icc);
  }
  args.push_back("-sOutputFile=" + out_tif);
  args.push_back(in_pdf);

  if (!RunProcessNoShell(args, &res.error)) return res;

  // Read the 4 process plates (Cyan, Magenta, Yellow, Black).
  const std::string base_names[4] = {"Cyan", "Magenta", "Yellow", "Black"};
  std::vector<std::vector<uint8_t>> planes(4);
  int w = 0, h = 0;
  for (int i = 0; i < 4; ++i) {
    int pw = 0, ph = 0;
    const std::string ppath = tmp.path() + "/out(" + base_names[i] + ").tif";
    if (!ReadTiffGray8(ppath, &pw, &ph, &planes[i], &res.error)) return res;
    if (i == 0) {
      w = pw;
      h = ph;
    } else if (pw != w || ph != h) {
      res.error = "mismatched tiffsep plate dimensions";
      return res;
    }
  }

  // Collect active non-zero spot plates `out(<SpotName>).tif`.
  std::vector<std::string> spot_files;
  for (const auto& entry : fs::directory_iterator(tmp.path())) {
    const std::string fn = entry.path().filename().string();
    std::string sname;
    if (!ParseSpotPlateTiffFilename(fn, &sname)) continue;
    if (sname == "Cyan" || sname == "Magenta" || sname == "Yellow" ||
        sname == "Black" || sname == "All" || sname == "None") {
      continue;
    }
    spot_files.push_back(sname);
  }
  std::sort(spot_files.begin(), spot_files.end());

  for (const std::string& sname : spot_files) {
    int pw = 0, ph = 0;
    std::vector<uint8_t> sp;
    const std::string ppath = tmp.path() + "/out(" + sname + ").tif";
    if (!ReadTiffGray8(ppath, &pw, &ph, &sp, &res.error)) return res;
    if (!ValidateTiffsepPlateDimensions(pw, ph, w, h, &res.error)) {
      return res;
    }
    bool has_ink = false;
    for (uint8_t v : sp) {
      if (v != 0) {
        has_ink = true;
        break;
      }
    }
    if (!has_ink) continue;
    res.spot_names.push_back(sname);
    planes.push_back(std::move(sp));
  }

  const size_t n_ch = planes.size();
  const size_t npix = static_cast<size_t>(w) * static_cast<size_t>(h);
  res.width = w;
  res.height = h;
  res.pixels.resize(npix * n_ch);
  for (size_t i = 0; i < npix; ++i) {
    for (size_t c = 0; c < n_ch; ++c) {
      res.pixels[i * n_ch + c] = planes[c][i];
    }
  }
  res.ok = true;
  return res;
}

}  // namespace pdf_flatten
