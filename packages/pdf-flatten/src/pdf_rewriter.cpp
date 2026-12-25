// Content-stream rewriter: composite constant-fill transparency into opaque
// vector fills, preserving colour spaces and overprint flags.
//
// Port of test/rewrite_constant_fill.py + the object/stream layer of
// test/reference_model.py (SpecPdf), with the §7.1 alpha-rounding threshold:
// an alpha that rounds to 255 is treated as opaque.

#include "pdf_rewriter.hpp"

#include "cmyk.hpp"
#include "flatten_core.hpp"
#include "grid_heuristic.hpp"

#include "fpdf_edit.h"

#include <zlib.h>

#include <cctype>
#include <cmath>
#include <cstdio>
#include <cstring>
#include <map>
#include <string>
#include <string_view>
#include <vector>

namespace pdf_flatten {

namespace {

/// One parsed indirect object in file order.
struct Obj {
  int oid = 0;
  std::string dict;        // dictionary bytes (no "stream…endstream")
  std::string raw_stream;  // raw (still-encoded) stream bytes
  bool is_stream = false;
  bool flate = false;
};

/// Graphics-state facts read from an ExtGState dictionary.
struct ExtGState {
  bool has_ca = false;
  double ca = 1.0;
  bool has_CA = false;
  double CA = 1.0;
  bool has_blend = false;
  std::string blend_name;
  bool overprint = false;
  bool has_smask = false;
};

std::string Trim(std::string_view s) {
  size_t b = 0;
  size_t e = s.size();
  while (b < e && std::isspace(static_cast<unsigned char>(s[b]))) ++b;
  while (e > b && std::isspace(static_cast<unsigned char>(s[e - 1]))) --e;
  return std::string(s.substr(b, e - b));
}

/// Parses "N 0 obj … endobj" into objects in file order.
std::vector<Obj> ParseObjects(std::string_view data) {
  std::vector<Obj> out;
  size_t i = 0;
  while ((i = data.find(" 0 obj", i)) != std::string_view::npos) {
    size_t num_end = i;
    size_t num_start = num_end;
    while (num_start > 0 &&
           std::isdigit(static_cast<unsigned char>(data[num_start - 1]))) {
      --num_start;
    }
    if (num_start == num_end) {
      i += 6;
      continue;
    }
    const int oid =
        std::stoi(std::string(data.substr(num_start, num_end - num_start)));
    const size_t body_start = i + 6;
    const size_t endobj = data.find("endobj", body_start);
    if (endobj == std::string_view::npos) {
      break;
    }
    std::string_view body = data.substr(body_start, endobj - body_start);

    Obj obj;
    obj.oid = oid;
    size_t stream_kw = std::string_view::npos;
    size_t stream_body = std::string_view::npos;
    if ((stream_kw = body.find("stream\r\n")) != std::string_view::npos) {
      stream_body = stream_kw + 8;
    } else if ((stream_kw = body.find("stream\n")) != std::string_view::npos) {
      stream_body = stream_kw + 7;
    }
    if (stream_kw != std::string_view::npos) {
      obj.dict = Trim(body.substr(0, stream_kw));
      const size_t es = body.find("endstream", stream_body);
      if (es != std::string_view::npos) {
        obj.raw_stream = std::string(body.substr(stream_body, es - stream_body));
      }
      obj.is_stream = true;
      obj.flate = obj.dict.find("/FlateDecode") != std::string::npos;
    } else {
      obj.dict = Trim(body);
    }
    out.push_back(std::move(obj));
    i = endobj + 6;
  }
  return out;
}

bool ZlibInflate(std::string_view in, std::string* out) {
  z_stream zs{};
  if (inflateInit(&zs) != Z_OK) {
    return false;
  }
  zs.next_in = reinterpret_cast<Bytef*>(const_cast<char*>(in.data()));
  zs.avail_in = static_cast<uInt>(in.size());
  char buf[65536];
  int ret;
  do {
    zs.next_out = reinterpret_cast<Bytef*>(buf);
    zs.avail_out = sizeof(buf);
    ret = inflate(&zs, Z_NO_FLUSH);
    if (ret != Z_OK && ret != Z_STREAM_END) {
      inflateEnd(&zs);
      return false;
    }
    out->append(buf, sizeof(buf) - zs.avail_out);
  } while (ret != Z_STREAM_END);
  inflateEnd(&zs);
  return true;
}

bool ZlibDeflate(std::string_view in, std::string* out) {
  z_stream zs{};
  if (deflateInit(&zs, Z_DEFAULT_COMPRESSION) != Z_OK) {
    return false;
  }
  zs.next_in = reinterpret_cast<Bytef*>(const_cast<char*>(in.data()));
  zs.avail_in = static_cast<uInt>(in.size());
  char buf[65536];
  int ret;
  do {
    zs.next_out = reinterpret_cast<Bytef*>(buf);
    zs.avail_out = sizeof(buf);
    ret = deflate(&zs, Z_FINISH);
    if (ret != Z_OK && ret != Z_STREAM_END) {
      deflateEnd(&zs);
      return false;
    }
    out->append(buf, sizeof(buf) - zs.avail_out);
  } while (ret != Z_STREAM_END);
  deflateEnd(&zs);
  return true;
}

std::string DecodeStream(const Obj& o) {
  if (o.flate) {
    std::string out;
    if (ZlibInflate(o.raw_stream, &out)) {
      return out;
    }
  }
  return o.raw_stream;
}

/// Finds "key <N> 0 R" and returns N, or -1.
int FindRef(std::string_view dict, std::string_view key) {
  const size_t pos = dict.find(key);
  if (pos == std::string_view::npos) {
    return -1;
  }
  size_t p = pos + key.size();
  while (p < dict.size() && std::isspace(static_cast<unsigned char>(dict[p]))) {
    ++p;
  }
  const size_t start = p;
  while (p < dict.size() && std::isdigit(static_cast<unsigned char>(dict[p]))) {
    ++p;
  }
  if (p == start) {
    return -1;
  }
  size_t q = p;
  while (q < dict.size() && std::isspace(static_cast<unsigned char>(dict[q]))) {
    ++q;
  }
  if (dict.substr(q, 3) != "0 R") {
    return -1;
  }
  return std::stoi(std::string(dict.substr(start, p - start)));
}

/// Finds all "N 0 R" refs inside the "key [ … ]" array or "key << … >>"
/// dictionary.
std::vector<int> FindRefs(std::string_view dict, std::string_view key) {
  std::vector<int> out;
  const size_t pos = dict.find(key);
  if (pos == std::string_view::npos) {
    return out;
  }
  size_t open = pos + key.size();
  while (open < dict.size() &&
         std::isspace(static_cast<unsigned char>(dict[open]))) {
    ++open;
  }
  if (open >= dict.size()) {
    return out;
  }
  size_t body_start;
  size_t body_end;
  if (dict[open] == '[') {
    body_start = open + 1;
    body_end = dict.find(']', body_start);
    if (body_end == std::string_view::npos) {
      return out;
    }
  } else if (dict[open] == '<') {
    body_start = (open + 1 < dict.size() && dict[open + 1] == '<') ? open + 2
                                                                    : open + 1;
    body_end = dict.find(">>", body_start);
    if (body_end == std::string_view::npos) {
      return out;
    }
  } else {
    return out;
  }
  std::string_view body = dict.substr(body_start, body_end - body_start);
  for (size_t i = 0; i < body.size();) {
    if (!std::isdigit(static_cast<unsigned char>(body[i]))) {
      ++i;
      continue;
    }
    size_t j = i;
    while (j < body.size() &&
           std::isdigit(static_cast<unsigned char>(body[j]))) {
      ++j;
    }
    size_t k = j;
    while (k < body.size() &&
           std::isspace(static_cast<unsigned char>(body[k]))) {
      ++k;
    }
    if (body.substr(k, 3) == "0 R") {
      out.push_back(std::stoi(std::string(body.substr(i, j - i))));
      i = k + 3;
    } else {
      i = j;
    }
  }
  return out;
}

/// Extracts "/key <number>" from a dictionary.
bool DictNumber(std::string_view dict, std::string_view key, double* out) {
  const size_t pos = dict.find(key);
  if (pos == std::string_view::npos) {
    return false;
  }
  size_t p = pos + key.size();
  while (p < dict.size() && std::isspace(static_cast<unsigned char>(dict[p]))) {
    ++p;
  }
  const char* start = dict.data() + p;
  char* end = nullptr;
  const double v = std::strtod(start, &end);
  if (end == start) {
    return false;
  }
  *out = v;
  return true;
}

/// Extracts "/key /Name" from a dictionary.
bool DictName(std::string_view dict, std::string_view key, std::string* out) {
  const size_t pos = dict.find(key);
  if (pos == std::string_view::npos) {
    return false;
  }
  size_t p = pos + key.size();
  while (p < dict.size() && std::isspace(static_cast<unsigned char>(dict[p]))) {
    ++p;
  }
  if (p >= dict.size() || dict[p] != '/') {
    return false;
  }
  size_t e = p + 1;
  while (e < dict.size() &&
         (std::isalnum(static_cast<unsigned char>(dict[e])) || dict[e] == '_')) {
    ++e;
  }
  if (e == p + 1) {
    return false;
  }
  out->assign(dict.substr(p + 1, e - p - 1));
  return true;
}

/// Removes "/key <number>" occurrences from a dictionary.
std::string StripDictNumber(std::string dict, std::string_view key) {
  const std::string k(key);
  size_t pos = 0;
  while ((pos = dict.find(k, pos)) != std::string::npos) {
    if (pos > 0 &&
        (std::isalnum(static_cast<unsigned char>(dict[pos - 1])) ||
         dict[pos - 1] == '#')) {
      pos += k.size();
      continue;
    }
    size_t after = pos + k.size();
    while (after < dict.size() &&
           std::isspace(static_cast<unsigned char>(dict[after]))) {
      ++after;
    }
    if (after < dict.size() &&
        (std::isdigit(static_cast<unsigned char>(dict[after])) ||
         dict[after] == '-' || dict[after] == '+' || dict[after] == '.')) {
      while (after < dict.size() &&
             (std::isdigit(static_cast<unsigned char>(dict[after])) ||
              dict[after] == '-' || dict[after] == '+' || dict[after] == '.')) {
        ++after;
      }
    }
    dict.erase(pos, after - pos);
  }
  return dict;
}

/// Replaces "/Length <number>" with "/Length <new>".
std::string SetLength(std::string dict, size_t new_len) {
  const size_t pos = dict.find("/Length");
  if (pos == std::string::npos) {
    return dict;
  }
  size_t after = pos + 7;
  while (after < dict.size() &&
         std::isspace(static_cast<unsigned char>(dict[after]))) {
    ++after;
  }
  size_t num_end = after;
  while (num_end < dict.size() &&
         std::isdigit(static_cast<unsigned char>(dict[num_end]))) {
    ++num_end;
  }
  dict.replace(pos, num_end - pos, "/Length " + std::to_string(new_len));
  return dict;
}

bool IsNumber(std::string_view tok) {
  if (tok.empty()) {
    return false;
  }
  const char* start = tok.data();
  char* end = nullptr;
  std::strtod(start, &end);
  return end != start && end == start + tok.size();
}

std::string Fmt(double v) {
  if (std::fabs(v - std::round(v)) < 1e-6) {
    return std::to_string(static_cast<long long>(std::round(v)));
  }
  char buf[64];
  std::snprintf(buf, sizeof(buf), "%.6f", v);
  std::string s(buf);
  s.erase(s.find_last_not_of('0') + 1);
  if (!s.empty() && s.back() == '.') {
    s.pop_back();
  }
  return s;
}

/// §7.1 opacity threshold: alpha rounds to 255.
bool RoundsToOpaque(double alpha) { return alpha * 255.0 >= 254.5; }

std::vector<std::string> Tokenize(std::string_view s) {
  std::vector<std::string> out;
  size_t i = 0;
  while (i < s.size()) {
    while (i < s.size() && std::isspace(static_cast<unsigned char>(s[i]))) ++i;
    if (i >= s.size()) {
      break;
    }
    const char c = s[i];
    if (c == '[') {
      size_t j = i + 1;
      while (j < s.size() && s[j] != ']') ++j;
      out.emplace_back(s.substr(i, j - i + 1));
      i = j + 1;
    } else if (c == '(') {
      size_t j = i + 1;
      int depth = 1;
      while (j < s.size() && depth > 0) {
        if (s[j] == '\\') {
          j += 2;
          continue;
        }
        if (s[j] == '(') ++depth;
        if (s[j] == ')') --depth;
        ++j;
      }
      out.emplace_back(s.substr(i, j - i));
      i = j;
    } else {
      size_t j = i;
      while (j < s.size() &&
             !std::isspace(static_cast<unsigned char>(s[j]))) {
        ++j;
      }
      out.emplace_back(s.substr(i, j - i));
      i = j;
    }
  }
  return out;
}

/// Result of a content-stream rewrite attempt.
struct RewriteResult {
  std::string content;
  int transparent_fills = 0;  // fills composited with a non-opaque alpha
  bool has_nonconstant = false;  // sh / Do / BT present (needs the rasterizer)
};

/// Rewrites one content stream, compositing tracked constant-fill/stroke alpha.
/// `name_to_state` maps an ExtGState resource name (no slash) to its facts.
RewriteResult RewriteStream(
    std::string_view content,
    const std::map<std::string, ExtGState>& name_to_state) {
  const std::vector<std::string> tokens = Tokenize(content);
  std::vector<std::string> out;
  std::vector<std::string> operands;
  double fill_alpha = 1.0;
  double stroke_alpha = 1.0;
  RewriteResult result;

  auto flush = [&](std::string_view op) {
    out.insert(out.end(), operands.begin(), operands.end());
    out.emplace_back(op);
    operands.clear();
  };

  for (const std::string& tok : tokens) {
    if (IsNumber(tok) ||
        (!tok.empty() && (tok[0] == '/' || tok[0] == '('))) {
      operands.push_back(tok);
      continue;
    }
    if (tok == "sh" || tok == "Do") {
      result.has_nonconstant = true;
    }
    if (tok == "gs") {
      // An ExtGState's /ca and /CA persist until the next `gs`, so the tracked
      // alphas are set (or reset to opaque) here and never reset per fill.
      fill_alpha = 1.0;
      stroke_alpha = 1.0;
      if (!operands.empty() && !operands.back().empty() &&
          operands.back()[0] == '/') {
        const std::string name = operands.back().substr(1);
        const auto it = name_to_state.find(name);
        if (it != name_to_state.end()) {
          const ExtGState& gs = it->second;
          if (!gs.has_blend && gs.has_ca && gs.ca < 1.0 &&
              !RoundsToOpaque(gs.ca)) {
            fill_alpha = gs.ca;
          }
          if (!gs.has_blend && gs.has_CA && gs.CA < 1.0 &&
              !RoundsToOpaque(gs.CA)) {
            stroke_alpha = gs.CA;
          }
        }
      }
      flush("gs");
      continue;
    }
    if ((tok == "rg") && operands.size() >= 3 && fill_alpha < 1.0) {
      for (int c = 0; c < 3; ++c) {
        const double x =
            std::strtod(operands[operands.size() - 3 + c].c_str(), nullptr);
        operands[operands.size() - 3 + c] =
            Fmt(x * fill_alpha + (1.0 - fill_alpha));
      }
      ++result.transparent_fills;
      flush(tok);
      continue;
    }
    if ((tok == "RG") && operands.size() >= 3 && stroke_alpha < 1.0) {
      for (int c = 0; c < 3; ++c) {
        const double x =
            std::strtod(operands[operands.size() - 3 + c].c_str(), nullptr);
        operands[operands.size() - 3 + c] =
            Fmt(x * stroke_alpha + (1.0 - stroke_alpha));
      }
      ++result.transparent_fills;
      flush(tok);
      continue;
    }
    if ((tok == "g") && !operands.empty() && IsNumber(operands.back()) &&
        fill_alpha < 1.0) {
      const double x = std::strtod(operands.back().c_str(), nullptr);
      operands.back() = Fmt(x * fill_alpha + (1.0 - fill_alpha));
      ++result.transparent_fills;
      flush(tok);
      continue;
    }
    if ((tok == "G") && !operands.empty() && IsNumber(operands.back()) &&
        stroke_alpha < 1.0) {
      const double x = std::strtod(operands.back().c_str(), nullptr);
      operands.back() = Fmt(x * stroke_alpha + (1.0 - stroke_alpha));
      ++result.transparent_fills;
      flush(tok);
      continue;
    }
    if ((tok == "k") && operands.size() >= 4 && fill_alpha < 1.0) {
      for (int c = 0; c < 4; ++c) {
        const double x =
            std::strtod(operands[operands.size() - 4 + c].c_str(), nullptr);
        operands[operands.size() - 4 + c] = Fmt(x * fill_alpha);
      }
      ++result.transparent_fills;
      flush(tok);
      continue;
    }
    if ((tok == "K") && operands.size() >= 4 && stroke_alpha < 1.0) {
      for (int c = 0; c < 4; ++c) {
        const double x =
            std::strtod(operands[operands.size() - 4 + c].c_str(), nullptr);
        operands[operands.size() - 4 + c] = Fmt(x * stroke_alpha);
      }
      ++result.transparent_fills;
      flush(tok);
      continue;
    }
    if ((tok == "scn") && !operands.empty() && IsNumber(operands.back()) &&
        fill_alpha < 1.0) {
      const double t = std::strtod(operands.back().c_str(), nullptr);
      operands.back() = Fmt(t * fill_alpha);
      ++result.transparent_fills;
      flush(tok);
      continue;
    }
    if ((tok == "SCN") && !operands.empty() && IsNumber(operands.back()) &&
        stroke_alpha < 1.0) {
      const double t = std::strtod(operands.back().c_str(), nullptr);
      operands.back() = Fmt(t * stroke_alpha);
      ++result.transparent_fills;
      flush(tok);
      continue;
    }
    flush(tok);
  }
  out.insert(out.end(), operands.begin(), operands.end());

  for (size_t i = 0; i < out.size(); ++i) {
    if (i) {
      result.content += ' ';
    }
    result.content += out[i];
  }
  return result;
}

/// Colour-space facts for an interpreter resource.
struct ColorSpaceInfo {
  Space space = Space::kRGB;
  std::string spot_name;
  Space alt_space = Space::kCMYK;
  std::vector<double> tint_c0;
  std::vector<double> tint_c1;
  double tint_n = 1.0;
};

Blend BlendFromName(const std::string& n) {
  if (n == "Multiply") return Blend::kMultiply;
  if (n == "Screen") return Blend::kScreen;
  if (n == "Overlay") return Blend::kOverlay;
  if (n == "Darken") return Blend::kDarken;
  if (n == "Lighten") return Blend::kLighten;
  if (n == "ColorDodge") return Blend::kColorDodge;
  if (n == "ColorBurn") return Blend::kColorBurn;
  if (n == "HardLight") return Blend::kHardLight;
  if (n == "SoftLight") return Blend::kSoftLight;
  if (n == "Difference") return Blend::kDifference;
  if (n == "Exclusion") return Blend::kExclusion;
  if (n == "Hue") return Blend::kHue;
  if (n == "Saturation") return Blend::kSaturation;
  if (n == "Color") return Blend::kColor;
  if (n == "Luminosity") return Blend::kLuminosity;
  return Blend::kNormal;
}

/// Parses a PDF number array such as `/C0 [a b c d]` into doubles.
///
/// @param dict Object dictionary text.
/// @param key  Dictionary key (e.g. "/C0").
/// @param out  Receives the array values.
/// @returns true when the array was found and parsed.
bool ParseArray(const std::string& dict, const std::string& key,
                std::vector<double>* out) {
  const size_t kp = dict.find(key);
  if (kp == std::string::npos) return false;
  const size_t ob = dict.find('[', kp);
  const size_t cb = dict.find(']', ob);
  if (ob == std::string::npos || cb == std::string::npos || cb < ob) {
    return false;
  }
  std::string_view body(dict.data() + ob + 1, cb - ob - 1);
  size_t i = 0;
  while (i < body.size()) {
    while (i < body.size() &&
           std::isspace(static_cast<unsigned char>(body[i]))) {
      ++i;
    }
    const size_t s = i;
    while (i < body.size() &&
           !std::isspace(static_cast<unsigned char>(body[i]))) {
      ++i;
    }
    if (i > s) {
      out->push_back(std::strtod(std::string(body.substr(s, i - s)).c_str(),
                                 nullptr));
    }
  }
  return true;
}

/// Parses a `/Separation` array into its alternate device space and a
/// FunctionType-2 tint function (C0, C1, N). Returns false when the alternate
/// is not a simple device space or the tint is not exponential interpolation.
///
/// @param dict Colour-space array text (e.g. `[/Separation /PANTONE /DeviceCMYK
///             7 0 R]`).
/// @param objs Object list (to resolve the tint-function reference).
/// @param alt  Receives the alternate device space.
/// @param c0   Receives the tint C0 array.
/// @param c1   Receives the tint C1 array.
/// @param n    Receives the tint exponent.
/// @returns true when the spot can be converted to its alternate process space.
bool ParseSeparation(const std::string& dict, std::vector<Obj>* objs,
                     Space* alt, std::vector<double>* c0,
                     std::vector<double>* c1, double* n) {
  const size_t sep = dict.find("/Separation");
  if (sep == std::string::npos) return false;
  const size_t name = dict.find('/', sep + 11);
  if (name == std::string::npos) return false;
  const size_t altp = dict.find('/', name + 1);
  if (altp == std::string::npos) return false;
  size_t ae = altp + 1;
  while (ae < dict.size() &&
         (std::isalnum(static_cast<unsigned char>(dict[ae])) ||
          dict[ae] == '_')) {
    ++ae;
  }
  const std::string aname = dict.substr(altp + 1, ae - altp - 1);
  if (aname == "DeviceCMYK" || aname == "DeviceN") {
    *alt = Space::kCMYK;
  } else if (aname == "DeviceRGB") {
    *alt = Space::kRGB;
  } else if (aname == "DeviceGray") {
    *alt = Space::kRGB;
  } else {
    return false;
  }
  size_t r = ae;
  while (r < dict.size() && !std::isdigit(static_cast<unsigned char>(dict[r]))) {
    ++r;
  }
  const size_t rs = r;
  while (r < dict.size() && std::isdigit(static_cast<unsigned char>(dict[r]))) {
    ++r;
  }
  if (r == rs) return false;
  const int fn_oid = std::stoi(dict.substr(rs, r - rs));
  Obj* fn = nullptr;
  for (Obj& o : *objs) {
    if (o.oid == fn_oid) {
      fn = &o;
      break;
    }
  }
  if (fn == nullptr) return false;
  if (fn->dict.find("/FunctionType 2") == std::string::npos &&
      fn->dict.find("/FunctionType2") == std::string::npos) {
    return false;
  }
  std::vector<double> v0, v1;
  if (!ParseArray(fn->dict, "/C0", &v0) || !ParseArray(fn->dict, "/C1", &v1)) {
    return false;
  }
  double nn = 1.0;
  DictNumber(fn->dict, "/N", &nn);
  *c0 = std::move(v0);
  *c1 = std::move(v1);
  *n = nn;
  return true;
}

/// Converts Separation/DeviceN spot objects to their alternate process space
/// when a page mixes spot and process colours, so the plane map composites in a
/// single space. Constant single-spot pages stay untouched (spot preserved).
///
/// @param objects Filled objects (in paint order), mutated in place.
void ConvertMixedSpots(std::vector<PaintObj>* objects) {
  bool has_spot = false;
  bool has_process = false;
  for (const PaintObj& o : *objects) {
    if (o.space == Space::kDeviceN) {
      has_spot = true;
    } else {
      has_process = true;
    }
  }
  if (!has_spot || !has_process) return;
  for (PaintObj& o : *objects) {
    if (o.space != Space::kDeviceN || o.tint_c1.empty()) continue;
    const double t = o.color.empty() ? 0.0 : o.color[0];
    const double tn = std::pow(t, o.tint_n);
    std::vector<double> proc;
    const size_t m = std::max(o.tint_c0.size(), o.tint_c1.size());
    for (size_t i = 0; i < m; ++i) {
      const double c0 = i < o.tint_c0.size() ? o.tint_c0[i] : 0.0;
      const double c1 = i < o.tint_c1.size() ? o.tint_c1[i] : 0.0;
      proc.push_back(c0 + (c1 - c0) * tn);
    }
    o.space = o.alt_space;
    o.color = std::move(proc);
  }
}

/// Appends flattened cubic-Bézier points (excluding the start) to `out`, so a
/// curve becomes a polygon the plane map can decompose.
///
/// @param p0 Start point (already in the path).
/// @param p1 First control point.
/// @param p2 Second control point.
/// @param p3 End point.
/// @param tol Maximum flatness deviation.
/// @param out Receives the flattened segment endpoints.
void FlattenBezier(const Pt& p0, const Pt& p1, const Pt& p2, const Pt& p3,
                   double tol, std::vector<Pt>* out) {
  auto dist_to_chord = [&](const Pt& p) {
    const double dx = p3.x - p0.x;
    const double dy = p3.y - p0.y;
    const double len2 = dx * dx + dy * dy;
    if (len2 < 1e-12) {
      return std::hypot(p.x - p0.x, p.y - p0.y);
    }
    const double t = ((p.x - p0.x) * dx + (p.y - p0.y) * dy) / len2;
    const double cx = p0.x + t * dx;
    const double cy = p0.y + t * dy;
    return std::hypot(p.x - cx, p.y - cy);
  };
  if (dist_to_chord(p1) < tol && dist_to_chord(p2) < tol) {
    out->push_back(p3);
    return;
  }
  const Pt p01 = {(p0.x + p1.x) / 2, (p0.y + p1.y) / 2};
  const Pt p12 = {(p1.x + p2.x) / 2, (p1.y + p2.y) / 2};
  const Pt p23 = {(p2.x + p3.x) / 2, (p2.y + p3.y) / 2};
  const Pt p012 = {(p01.x + p12.x) / 2, (p01.y + p12.y) / 2};
  const Pt p123 = {(p12.x + p23.x) / 2, (p12.y + p23.y) / 2};
  const Pt p0123 = {(p012.x + p123.x) / 2, (p012.y + p123.y) / 2};
  FlattenBezier(p0, p01, p012, p0123, tol, out);
  FlattenBezier(p0123, p123, p23, p3, tol, out);
}

struct InterpResult {
  std::vector<PaintObj> objects;
  bool vectorizable = true;
  bool has_path_fill = false;
  bool has_text_stroke = false;
  bool has_shading_image = false;
  bool has_cmyk = false;
  struct ShadingUse {
    std::string name;
    double alpha;
  };
  std::vector<ShadingUse> shadings;
  struct TextRun {
    std::string font_name;
    double font_size = 0.0;
    double tx = 0.0, ty = 0.0;
    std::vector<uint8_t> glyphs;
    Space space = Space::kRGB;
    std::vector<double> color;
    double alpha = 1.0;
  };
  std::vector<TextRun> text_runs;
  bool has_bounds = false;
  double bx0 = 0, by0 = 0, bx1 = 0, by1 = 0;
};

/// Interprets a content stream into filled objects (rects/polylines) with
/// colour, alpha, blend, overprint and colour space. Non-vectorizable
/// operators (strokes, curves, shading, images, text, non-separable blend)
/// mark the page for the rasterizer.
InterpResult InterpretContent(
    std::string_view content,
    const std::map<std::string, ExtGState>& name_to_state,
    const std::map<std::string, ColorSpaceInfo>& name_to_cs) {
  const std::vector<std::string> tokens = Tokenize(content);
  std::vector<std::string> operands;
  InterpResult r;

  struct Gs {
    Space space = Space::kRGB;
    std::vector<double> color = {0, 0, 0};
    std::string spot;
    Space alt_space = Space::kCMYK;
    std::vector<double> tint_c0;
    std::vector<double> tint_c1;
    double tint_n = 1.0;
    double alpha = 1.0;
    Blend blend = Blend::kNormal;
    bool overprint = false;
    double ctm[6] = {1, 0, 0, 1, 0, 0};
    std::vector<Pt> path;
    bool in_text = false;
    std::string font_name;
    double font_size = 0.0;
    double tx = 0.0, ty = 0.0;
    std::vector<uint8_t> glyphs;
  };
  Gs g;
  std::vector<Gs> stack;

  auto num = [&](size_t back) {
    return std::strtod(operands[operands.size() - 1 - back].c_str(), nullptr);
  };
  auto apply = [&](double x, double y) {
    return Pt{g.ctm[0] * x + g.ctm[2] * y + g.ctm[4],
              g.ctm[1] * x + g.ctm[3] * y + g.ctm[5]};
  };
  auto emit = [&]() {
    if (g.path.empty()) return;
    r.has_path_fill = true;
    if (g.space == Space::kCMYK || g.space == Space::kDeviceN) {
      r.has_cmyk = true;
    }
    PaintObj o;
    o.subpaths = {g.path};
    o.color = g.color;
    o.alpha = g.alpha;
    o.blend = g.blend;
    o.space = g.space;
    o.overprint = g.overprint;
    o.spot_name = g.spot;
    if (g.space == Space::kDeviceN) {
      o.alt_space = g.alt_space;
      o.tint_c0 = g.tint_c0;
      o.tint_c1 = g.tint_c1;
      o.tint_n = g.tint_n;
    }
    r.objects.push_back(std::move(o));
    g.path.clear();
  };

  for (const std::string& tok : tokens) {
    if (IsNumber(tok) ||
        (!tok.empty() && (tok[0] == '/' || tok[0] == '('))) {
      operands.push_back(tok);
      continue;
    }
    if (tok == "q") {
      stack.push_back(g);
    } else if (tok == "Q") {
      if (!stack.empty()) {
        g = stack.back();
        stack.pop_back();
      }
    } else if (tok == "cm" && operands.size() >= 6) {
      const double a = num(5), b = num(4), c = num(3), d = num(2), e = num(1),
                   f = num(0);
      const double na = g.ctm[0] * a + g.ctm[2] * b;
      const double nb = g.ctm[1] * a + g.ctm[3] * b;
      const double nc = g.ctm[0] * c + g.ctm[2] * d;
      const double nd = g.ctm[1] * c + g.ctm[3] * d;
      const double ne = g.ctm[0] * e + g.ctm[2] * f + g.ctm[4];
      const double nf = g.ctm[1] * e + g.ctm[3] * f + g.ctm[5];
      g.ctm[0] = na; g.ctm[1] = nb; g.ctm[2] = nc; g.ctm[3] = nd;
      g.ctm[4] = ne; g.ctm[5] = nf;
    } else if (tok == "rg" && operands.size() >= 3) {
      g.space = Space::kRGB;
      g.spot.clear();
      g.color = {num(2), num(1), num(0)};
    } else if (tok == "g" && !operands.empty() && IsNumber(operands.back())) {
      const double v = num(0);
      g.space = Space::kRGB;
      g.spot.clear();
      g.color = {v, v, v};
    } else if (tok == "k" && operands.size() >= 4) {
      g.space = Space::kCMYK;
      g.spot.clear();
      g.color = {num(3), num(2), num(1), num(0)};
    } else if (tok == "cs" && !operands.empty() && operands.back()[0] == '/') {
      const std::string name = operands.back().substr(1);
      const auto it = name_to_cs.find(name);
      if (it != name_to_cs.end()) {
        g.space = it->second.space;
        g.spot = it->second.spot_name;
        g.alt_space = it->second.alt_space;
        g.tint_c0 = it->second.tint_c0;
        g.tint_c1 = it->second.tint_c1;
        g.tint_n = it->second.tint_n;
      } else {
        r.vectorizable = false;
      }
    } else if (tok == "scn" && !operands.empty() && IsNumber(operands.back())) {
      g.color = {num(0)};
    } else if (tok == "gs" && !operands.empty() && operands.back()[0] == '/') {
      const std::string name = operands.back().substr(1);
      const auto it = name_to_state.find(name);
      if (it != name_to_state.end()) {
        const ExtGState& gs = it->second;
        if (gs.has_ca) g.alpha = gs.ca;
        if (gs.has_blend) {
          g.blend = BlendFromName(gs.blend_name);
        }
        if (gs.overprint) g.overprint = true;
        if (gs.has_smask) r.vectorizable = false;
      }
    } else if (tok == "re" && operands.size() >= 4) {
      const double x = num(3), y = num(2), w = num(1), h = num(0);
      g.path.clear();
      g.path.push_back(apply(x, y));
      g.path.push_back(apply(x + w, y));
      g.path.push_back(apply(x + w, y + h));
      g.path.push_back(apply(x, y + h));
    } else if (tok == "m" && operands.size() >= 2) {
      g.path.clear();
      g.path.push_back(apply(num(1), num(0)));
    } else if (tok == "l" && operands.size() >= 2) {
      g.path.push_back(apply(num(1), num(0)));
    } else if (tok == "h") {
      if (!g.path.empty()) g.path.push_back(g.path.front());
    } else if (tok == "f" || tok == "F" || tok == "f*" || tok == "B" ||
               tok == "B*" || tok == "b" || tok == "b*") {
      emit();
    } else if (tok == "n") {
      g.path.clear();
    } else if (tok == "sh" && !operands.empty() && operands.back()[0] == '/') {
      // Record the shading; the caller bakes the alpha into a simple axial or
      // radial shading function, otherwise rasterizes the page.
      InterpResult::ShadingUse u;
      u.name = operands.back().substr(1);
      u.alpha = g.alpha;
      r.shadings.push_back(u);
    } else if (tok == "Do") {
      r.vectorizable = false;
      r.has_shading_image = true;
      // The image fills the CTM-transformed unit square, so its page-space
      // bounds are the CTM image of the unit square's corners.
      const Pt c0 = apply(0, 0);
      const Pt c1 = apply(1, 0);
      const Pt c2 = apply(0, 1);
      const Pt c3 = apply(1, 1);
      const double x0 = std::min(std::min(c0.x, c1.x), std::min(c2.x, c3.x));
      const double y0 = std::min(std::min(c0.y, c1.y), std::min(c2.y, c3.y));
      const double x1 = std::max(std::max(c0.x, c1.x), std::max(c2.x, c3.x));
      const double y1 = std::max(std::max(c0.y, c1.y), std::max(c2.y, c3.y));
      if (!r.has_bounds) {
        r.bx0 = x0; r.by0 = y0; r.bx1 = x1; r.by1 = y1;
        r.has_bounds = true;
      } else {
        r.bx0 = std::min(r.bx0, x0); r.by0 = std::min(r.by0, y0);
        r.bx1 = std::max(r.bx1, x1); r.by1 = std::max(r.by1, y1);
      }
    } else if (tok == "BT") {
      g.in_text = true;
      g.tx = 0.0;
      g.ty = 0.0;
      g.glyphs.clear();
    } else if (tok == "ET") {
      if (g.in_text && !g.glyphs.empty() && !g.font_name.empty()) {
        InterpResult::TextRun tr;
        tr.font_name = g.font_name;
        tr.font_size = g.font_size;
        tr.tx = g.tx;
        tr.ty = g.ty;
        tr.glyphs = g.glyphs;
        tr.space = g.space;
        tr.color = g.color;
        tr.alpha = g.alpha;
        r.text_runs.push_back(std::move(tr));
      }
      g.in_text = false;
    } else if (tok == "Tf" && operands.size() >= 2) {
      if (operands[operands.size() - 2][0] == '/') {
        g.font_name = operands[operands.size() - 2].substr(1);
      }
      g.font_size = std::strtod(operands.back().c_str(), nullptr);
    } else if (tok == "Td" && operands.size() >= 2) {
      g.tx += std::strtod(operands[operands.size() - 2].c_str(), nullptr);
      g.ty += std::strtod(operands.back().c_str(), nullptr);
    } else if (tok == "Tj" && !operands.empty() && operands.back()[0] == '(') {
      const std::string& s = operands.back();
      for (size_t i = 1; i + 1 < s.size(); ++i) {
        g.glyphs.push_back(static_cast<uint8_t>(s[i]));
      }
    } else if (tok == "Tj" && !operands.empty() && operands.back()[0] == '<') {
      r.vectorizable = false;  // hex-string (CJK/Type0) text → rasterizer
    } else if (tok == "S" || tok == "s") {
      r.vectorizable = false;
      r.has_text_stroke = true;
    } else if (tok == "c" && operands.size() >= 6 && !g.path.empty()) {
      const Pt p0 = g.path.back();
      const Pt p1 = apply(num(5), num(4));
      const Pt p2 = apply(num(3), num(2));
      const Pt p3 = apply(num(1), num(0));
      FlattenBezier(p0, p1, p2, p3, 0.5, &g.path);
    } else if (tok == "v" && operands.size() >= 4 && !g.path.empty()) {
      const Pt p0 = g.path.back();
      const Pt p1 = p0;
      const Pt p2 = apply(num(3), num(2));
      const Pt p3 = apply(num(1), num(0));
      FlattenBezier(p0, p1, p2, p3, 0.5, &g.path);
    } else if (tok == "y" && operands.size() >= 4 && !g.path.empty()) {
      const Pt p0 = g.path.back();
      const Pt p1 = apply(num(3), num(2));
      const Pt p3 = apply(num(1), num(0));
      FlattenBezier(p0, p1, p3, p3, 0.5, &g.path);
    } else if (tok == "W" || tok == "W*" || tok == "SCN" || tok == "CS" ||
               tok == "RG" || tok == "G" || tok == "K") {
      r.vectorizable = false;
    }
    operands.clear();
  }
  return r;
}

/// Serializes composited regions as vector fills in their colour space.
std::string WriteVector(const std::vector<Region>& regions) {
  std::string out;
  for (const Region& r : regions) {
    if (r.poly.size() < 3) continue;
    if (r.space == Space::kCMYK) {
      for (size_t i = 0; i < r.color.size(); ++i) {
        if (i) out += ' ';
        out += Fmt(r.color[i]);
      }
      out += " k\n";
    } else if (r.space == Space::kDeviceN) {
      out += "/" + r.spot_name + " cs\n";
      out += Fmt(r.color.empty() ? 0.0 : r.color[0]) + " scn\n";
    } else {
      out += Fmt(r.color[0]) + " " + Fmt(r.color[1]) + " " + Fmt(r.color[2]) +
             " rg\n";
    }
    out += Fmt(r.poly[0].x) + " " + Fmt(r.poly[0].y) + " m\n";
    for (size_t i = 1; i < r.poly.size(); ++i) {
      out += Fmt(r.poly[i].x) + " " + Fmt(r.poly[i].y) + " l\n";
    }
    out += "h\nf\n";
  }
  return out;
}

Obj* FindObj(std::vector<Obj>* objs, int oid);
std::vector<uint8_t> ExtractIccProfile(const std::vector<Obj>* objs);

/// Rasterizes a page via pdfium to a DeviceCMYK image (the page's colour
/// model), appending the image object and registering it in /XObject. When
/// `bbox` is non-null (x0,y0,x1,y1 in page space) only that region is cropped
/// and placed, preserving the rest as vector.
/// Appends a raster strip as an image XObject, registers it in the page's
/// /XObject resource, and returns the content fragment that draws it.
///
/// @param enc       Flate-encoded pixel bytes.
/// @param w,h       Image dimensions in pixels.
/// @param colorspace "/DeviceCMYK" or "/DeviceRGB".
/// @param place_x,place_y,place_w,place_h Placement in page coordinates.
/// @param page      Page object (its /Resources is updated).
/// @param objs      Object list (the image object is appended).
/// @returns The content fragment "q w 0 0 h x y cm /Im Do Q".
static std::string EmitRasterImage(const std::string& enc, int w, int h,
                                   const char* colorspace, double place_x,
                                   double place_y, double place_w,
                                   double place_h, Obj* page,
                                   std::vector<Obj>* objs) {
  int new_oid = 1;
  for (const Obj& o : *objs) {
    new_oid = std::max(new_oid, o.oid + 1);
  }
  const std::string img_name = "Im" + std::to_string(new_oid);

  Obj img;
  img.oid = new_oid;
  img.is_stream = true;
  img.flate = true;
  img.raw_stream = enc;
  img.dict = std::string("<< /Type /XObject /Subtype /Image /ColorSpace ") +
             colorspace + " /BitsPerComponent 8 /Width " + std::to_string(w) +
             " /Height " + std::to_string(h) +
             " /Filter /FlateDecode /Length " + std::to_string(enc.size()) +
             " >>";
  objs->push_back(img);

  const std::string xo_entry =
      "/" + img_name + " " + std::to_string(new_oid) + " 0 R";
  const size_t rpos = page->dict.find("/Resources");
  if (rpos != std::string::npos) {
    const size_t inner = page->dict.find("<<", rpos);
    // Match the /Resources dict's own closing ">>" across nested sub-dicts.
    size_t inner_end = std::string::npos;
    if (inner != std::string::npos) {
      size_t depth = 1;
      size_t i = inner + 2;
      while (i + 1 < page->dict.size() && depth > 0) {
        if (page->dict.compare(i, 2, "<<") == 0) {
          depth++;
          i += 2;
        } else if (page->dict.compare(i, 2, ">>") == 0) {
          depth--;
          i += 2;
        } else {
          i++;
        }
      }
      if (depth == 0) {
        inner_end = i - 2;
      }
    }
    if (inner != std::string::npos && inner_end != std::string::npos) {
      std::string res = page->dict.substr(inner + 2, inner_end - inner - 2);
      const size_t xpos = res.find("/XObject");
      if (xpos != std::string::npos) {
        const size_t xi = res.find("<<", xpos);
        if (xi != std::string::npos) {
          res.insert(xi + 2, " " + xo_entry);
        }
      } else {
        res += " /XObject << " + xo_entry + " >>";
      }
      page->dict.replace(inner + 2, inner_end - inner - 2, res);
    }
  }

  return "q " + Fmt(place_w) + " 0 0 " + Fmt(place_h) + " " + Fmt(place_x) +
         " " + Fmt(place_y) + " cm /" + img_name + " Do Q\n";
}
std::string RasterizeCmyk(FPDF_DOCUMENT doc, int page_index, Obj* page,
                          std::vector<Obj>* objs, const double* bbox,
                          float dpi) {
  if (doc == nullptr || page == nullptr || objs == nullptr) {
    return "";
  }
  if (dpi <= 0.0f) {
    dpi = 150.0f;
  }
  FPDF_PAGE p = FPDF_LoadPage(doc, page_index);
  if (p == nullptr) {
    return "";
  }
  const double pw = FPDF_GetPageWidth(p);
  const double ph = FPDF_GetPageHeight(p);
  const double scale = dpi / 72.0;
  const int w = static_cast<int>(pw * scale + 0.5);
  const int h = static_cast<int>(ph * scale + 0.5);
  if (w <= 0 || h <= 0) {
    FPDF_ClosePage(p);
    return "";
  }

  int px0 = 0, py0 = 0, px1 = w, py1 = h;
  if (bbox != nullptr) {
    px0 = std::max(0, static_cast<int>(std::floor(bbox[0] * scale)) - 1);
    px1 = std::min(w, static_cast<int>(std::ceil(bbox[2] * scale)) + 1);
    py0 = std::max(0, static_cast<int>(std::floor(bbox[1] * scale)) - 1);
    py1 = std::min(h, static_cast<int>(std::ceil(bbox[3] * scale)) + 1);
    if (px1 <= px0 || py1 <= py0) {
      FPDF_ClosePage(p);
      return "";
    }
  }

  const std::vector<uint8_t> icc = ExtractIccProfile(objs);
  const int cw = px1 - px0;
  constexpr int kMaxRasterPixels = 4000000;
  int strip_h = py1 - py0;
  if (static_cast<long long>(cw) * (py1 - py0) > kMaxRasterPixels) {
    strip_h = std::max(1, kMaxRasterPixels / cw);
  }

  std::string content;
  for (int y0 = py0; y0 < py1; y0 += strip_h) {
    const int y1 = std::min(y0 + strip_h, py1);
    const int sh = y1 - y0;
    FPDF_BITMAP bmp = FPDFBitmap_Create(cw, sh, 1);
    if (bmp == nullptr) {
      FPDF_ClosePage(p);
      return "";
    }
    FPDFBitmap_FillRect(bmp, 0, 0, cw, sh, 0xFFFFFFFF);
    FPDF_RenderPageBitmap(bmp, p, -px0, -y0, w, h, 0, 0);
    const int stride = FPDFBitmap_GetStride(bmp);
    const uint8_t* buf = static_cast<const uint8_t*>(FPDFBitmap_GetBuffer(bmp));
    std::vector<uint8_t> cmyk;
    const bool converted = ConvertBgraToCmyk(buf, cw, sh, stride, &cmyk,
                                             icc.empty() ? nullptr : &icc);
    FPDFBitmap_Destroy(bmp);
    if (!converted) {
      FPDF_ClosePage(p);
      return "";
    }
    std::string enc;
    ZlibDeflate(std::string(cmyk.begin(), cmyk.end()), &enc);
    content += EmitRasterImage(enc, cw, sh, "/DeviceCMYK", px0 / scale,
                               ph - static_cast<double>(y1) / scale,
                               cw / scale, static_cast<double>(sh) / scale,
                               page, objs);
  }
  FPDF_ClosePage(p);
  return content;
}

std::string RasterizeRgb(FPDF_DOCUMENT doc, int page_index, Obj* page,
                         std::vector<Obj>* objs, const double* bbox,
                         float dpi) {
  if (doc == nullptr || page == nullptr || objs == nullptr) {
    return "";
  }
  if (dpi <= 0.0f) {
    dpi = 150.0f;
  }
  FPDF_PAGE p = FPDF_LoadPage(doc, page_index);
  if (p == nullptr) {
    return "";
  }
  const double pw = FPDF_GetPageWidth(p);
  const double ph = FPDF_GetPageHeight(p);
  const double scale = dpi / 72.0;
  const int w = static_cast<int>(pw * scale + 0.5);
  const int h = static_cast<int>(ph * scale + 0.5);
  if (w <= 0 || h <= 0) {
    FPDF_ClosePage(p);
    return "";
  }

  int px0 = 0, py0 = 0, px1 = w, py1 = h;
  if (bbox != nullptr) {
    px0 = std::max(0, static_cast<int>(std::floor(bbox[0] * scale)) - 1);
    px1 = std::min(w, static_cast<int>(std::ceil(bbox[2] * scale)) + 1);
    py0 = std::max(0, static_cast<int>(std::floor(bbox[1] * scale)) - 1);
    py1 = std::min(h, static_cast<int>(std::ceil(bbox[3] * scale)) + 1);
    if (px1 <= px0 || py1 <= py0) {
      FPDF_ClosePage(p);
      return "";
    }
  }

  const int cw = px1 - px0;
  constexpr int kMaxRasterPixels = 4000000;
  int strip_h = py1 - py0;
  if (static_cast<long long>(cw) * (py1 - py0) > kMaxRasterPixels) {
    strip_h = std::max(1, kMaxRasterPixels / cw);
  }

  std::string content;
  for (int y0 = py0; y0 < py1; y0 += strip_h) {
    const int y1 = std::min(y0 + strip_h, py1);
    const int sh = y1 - y0;
    FPDF_BITMAP bmp = FPDFBitmap_Create(cw, sh, 1);
    if (bmp == nullptr) {
      FPDF_ClosePage(p);
      return "";
    }
    FPDFBitmap_FillRect(bmp, 0, 0, cw, sh, 0xFFFFFFFF);
    FPDF_RenderPageBitmap(bmp, p, -px0, -y0, w, h, 0, 0);
    const int stride = FPDFBitmap_GetStride(bmp);
    const uint8_t* buf = static_cast<const uint8_t*>(FPDFBitmap_GetBuffer(bmp));
    std::vector<uint8_t> rgb(static_cast<size_t>(cw) * sh * 3);
    size_t o = 0;
    for (int y = 0; y < sh; ++y) {
      const uint8_t* row = buf + static_cast<size_t>(y) * stride;
      for (int x = 0; x < cw; ++x) {
        rgb[o++] = row[x * 4 + 2];  // R
        rgb[o++] = row[x * 4 + 1];  // G
        rgb[o++] = row[x * 4 + 0];  // B
      }
    }
    FPDFBitmap_Destroy(bmp);
    std::string enc;
    ZlibDeflate(std::string(rgb.begin(), rgb.end()), &enc);
    content += EmitRasterImage(enc, cw, sh, "/DeviceRGB", px0 / scale,
                               ph - static_cast<double>(y1) / scale,
                               cw / scale, static_cast<double>(sh) / scale,
                               page, objs);
  }
  FPDF_ClosePage(p);
  return content;
}

Obj* FindObj(std::vector<Obj>* objs, int oid) {
  for (Obj& o : *objs) {
    if (o.oid == oid) return &o;
  }
  return nullptr;
}

/// Extracts the document's /OutputIntent /DestOutputProfile ICC profile bytes.
///
/// @param objs All parsed objects.
/// @returns    The decoded ICC profile, or empty when absent.
std::vector<uint8_t> ExtractIccProfile(const std::vector<Obj>* objs) {
  const Obj* catalog = nullptr;
  for (const Obj& o : *objs) {
    if (o.dict.find("/Type /Catalog") != std::string::npos ||
        o.dict.find("/Type/Catalog") != std::string::npos) {
      catalog = &o;
      break;
    }
  }
  if (catalog == nullptr) {
    return {};
  }
  const size_t dop = catalog->dict.find("/DestOutputProfile");
  if (dop == std::string::npos) {
    return {};
  }
  size_t p = dop + 18;
  while (p < catalog->dict.size() &&
         std::isspace(static_cast<unsigned char>(catalog->dict[p]))) {
    ++p;
  }
  const size_t start = p;
  while (p < catalog->dict.size() &&
         std::isdigit(static_cast<unsigned char>(catalog->dict[p]))) {
    ++p;
  }
  if (p == start) {
    return {};
  }
  const int oid = std::stoi(catalog->dict.substr(start, p - start));
  const Obj* prof = FindObj(const_cast<std::vector<Obj>*>(objs), oid);
  if (prof == nullptr || !prof->is_stream) {
    return {};
  }
  std::string decoded;
  if (prof->flate && ZlibInflate(prof->raw_stream, &decoded)) {
    return std::vector<uint8_t>(decoded.begin(), decoded.end());
  }
  return std::vector<uint8_t>(prof->raw_stream.begin(), prof->raw_stream.end());
}

/// Bakes a constant alpha into a "/C0 [a b c …]" array in a function object.
/// For a subtractive (CMYK/DeviceN) space the white is zero ink, so c' = c·α;
/// for RGB the white is one, so c' = c·α + (1−α).
void BakeArray(std::string* dict, const char* key, double alpha, bool cmyk) {
  const size_t pos = dict->find(key);
  if (pos == std::string::npos) return;
  const size_t lb = dict->find('[', pos);
  const size_t rb = dict->find(']', lb);
  if (lb == std::string::npos || rb == std::string::npos) return;
  std::vector<double> vals;
  const char* p = dict->data() + lb + 1;
  const char* end = dict->data() + rb;
  while (p < end) {
    while (p < end && std::isspace(static_cast<unsigned char>(*p))) ++p;
    if (p >= end) break;
    char* e = nullptr;
    const double v = std::strtod(p, &e);
    if (e == p) break;
    vals.push_back(v);
    p = e;
  }
  std::string out = "[";
  for (size_t i = 0; i < vals.size(); ++i) {
    if (i) out += ' ';
    out += Fmt(cmyk ? vals[i] * alpha : vals[i] * alpha + (1.0 - alpha));
  }
  out += "]";
  dict->replace(lb, rb - lb + 1, out);
}

/// Resolves a shading resource name to its object id via the page's /Shading
/// map (`/Shading << /ShName N 0 R >>`).
///
/// @param page The page object holding the /Shading resource map.
/// @param name The shading resource name (no leading slash).
/// @returns The shading object id, or -1 when not found.
int FindShadingOid(const Obj* page, const std::string& name) {
  const size_t spos = page->dict.find("/Shading");
  if (spos == std::string::npos) {
    return -1;
  }
  const size_t inner = page->dict.find("<<", spos);
  const size_t inner_end = page->dict.find(">>", inner);
  if (inner == std::string::npos || inner_end == std::string::npos) {
    return -1;
  }
  const std::string_view body(page->dict.data() + inner + 2,
                              inner_end - inner - 2);
  const std::string key = "/" + name;
  const size_t npos = body.find(key);
  if (npos == std::string_view::npos) {
    return -1;
  }
  size_t p = npos + key.size();
  while (p < body.size() && std::isspace(static_cast<unsigned char>(body[p]))) {
    ++p;
  }
  const size_t start = p;
  while (p < body.size() && std::isdigit(static_cast<unsigned char>(body[p]))) {
    ++p;
  }
  if (p == start) {
    return -1;
  }
  return std::stoi(std::string(body.substr(start, p - start)));
}

/// Bakes a constant alpha into a simple axial/radial shading's function stops,
/// so the shading can be preserved as a vector instead of rasterized.
///
/// @param page    The page object (holds the /Shading resource map).
/// @param objs    All objects (holds the shading and function objects).
/// @param name    The shading resource name.
/// @param alpha   The constant alpha to bake in.
/// @returns       true when the shading was baked (vectorizable), false when it
///                is too complex and must be rasterized.
bool TryBakeShading(Obj* page, std::vector<Obj>* objs, const std::string& name,
                    double alpha) {
  if (alpha >= 1.0) {
    return true;  // already opaque, nothing to bake
  }
  const int shading_oid = FindShadingOid(page, name);
  if (shading_oid < 0) {
    return false;
  }
  Obj* shading = FindObj(objs, shading_oid);
  if (shading == nullptr) {
    return false;
  }
  if (shading->dict.find("/ShadingType 2") == std::string::npos &&
      shading->dict.find("/ShadingType 3") == std::string::npos) {
    return false;  // freeform mesh or unsupported
  }
  const bool cmyk = shading->dict.find("/DeviceCMYK") != std::string::npos ||
                    shading->dict.find("/Separation") != std::string::npos ||
                    shading->dict.find("/DeviceN") != std::string::npos;
  const int fn_oid = FindRef(shading->dict, "/Function");
  if (fn_oid < 0) {
    return false;
  }
  Obj* fn = FindObj(objs, fn_oid);
  if (fn == nullptr) {
    return false;
  }
  if (fn->dict.find("/FunctionType 2") == std::string::npos) {
    return false;  // only exponential-interpolation stops are baked
  }
  BakeArray(&fn->dict, "/C0", alpha, cmyk);
  BakeArray(&fn->dict, "/C1", alpha, cmyk);
  return true;
}


/// Computes the axis-aligned bounding box of a filled object's subpaths.
///
/// @param o A filled object.
/// @returns The bounding box (empty when the object has no points).
Rect BoundsOfPaintObj(const PaintObj& o) {
  Rect r{};
  bool first = true;
  for (const auto& sp : o.subpaths) {
    for (const Pt& p : sp) {
      if (first) {
        r.left = r.right = static_cast<float>(p.x);
        r.bottom = r.top = static_cast<float>(p.y);
        first = false;
      } else {
        r.left = std::min(r.left, static_cast<float>(p.x));
        r.right = std::max(r.right, static_cast<float>(p.x));
        r.bottom = std::min(r.bottom, static_cast<float>(p.y));
        r.top = std::max(r.top, static_cast<float>(p.y));
      }
    }
  }
  return r;
}

/// Parses "/MediaBox [x0 y0 x1 y1]" from a page dictionary.
///
/// @param dict A page dictionary string.
/// @param out  Receives the media box.
/// @returns true when four coordinates were parsed.
bool ParseMediaBox(std::string_view dict, Rect* out) {
  const size_t pos = dict.find("/MediaBox");
  if (pos == std::string_view::npos) {
    return false;
  }
  const size_t lb = dict.find('[', pos);
  const size_t rb = dict.find(']', lb);
  if (lb == std::string_view::npos || rb == std::string_view::npos) {
    return false;
  }
  double v[4];
  const char* p = dict.data() + lb + 1;
  const char* end = dict.data() + rb;
  int i = 0;
  while (p < end && i < 4) {
    while (p < end && std::isspace(static_cast<unsigned char>(*p))) {
      ++p;
    }
    if (p >= end) {
      break;
    }
    char* e = nullptr;
    v[i++] = std::strtod(p, &e);
    if (e == p) {
      break;
    }
    p = e;
  }
  if (i < 4) {
    return false;
  }
  out->left = static_cast<float>(v[0]);
  out->bottom = static_cast<float>(v[1]);
  out->right = static_cast<float>(v[2]);
  out->top = static_cast<float>(v[3]);
  return true;
}

/// Extracts a smooth shading's page-space bounds from /BBox or /Coords.
///
/// @param page The page object (holds the /Shading resource map).
/// @param objs All objects (holds the shading object).
/// @param name The shading resource name.
/// @param out  Receives the shading bounds.
/// @returns true when bounds were recovered.
bool ShadingBounds(Obj* page, std::vector<Obj>* objs, const std::string& name,
                   Rect* out) {
  const int oid = FindShadingOid(page, name);
  if (oid < 0) {
    return false;
  }
  Obj* shading = FindObj(objs, oid);
  if (shading == nullptr) {
    return false;
  }
  auto parse_array = [](std::string_view dict, const char* key, double* vals,
                        int n) -> bool {
    const size_t pos = dict.find(key);
    if (pos == std::string_view::npos) {
      return false;
    }
    const size_t lb = dict.find('[', pos);
    const size_t rb = dict.find(']', lb);
    if (lb == std::string_view::npos || rb == std::string_view::npos) {
      return false;
    }
    const char* p = dict.data() + lb + 1;
    const char* end = dict.data() + rb;
    int i = 0;
    while (p < end && i < n) {
      while (p < end && std::isspace(static_cast<unsigned char>(*p))) {
        ++p;
      }
      if (p >= end) {
        break;
      }
      char* e = nullptr;
      vals[i++] = std::strtod(p, &e);
      if (e == p) {
        break;
      }
      p = e;
    }
    return i == n;
  };

  double bbox[4];
  if (parse_array(shading->dict, "/BBox", bbox, 4)) {
    out->left = static_cast<float>(bbox[0]);
    out->bottom = static_cast<float>(bbox[1]);
    out->right = static_cast<float>(bbox[2]);
    out->top = static_cast<float>(bbox[3]);
    return true;
  }
  double coords[6];
  if (parse_array(shading->dict, "/Coords", coords, 4)) {
    // ShadingType 2 (axial): [x0 y0 x1 y1].
    out->left = static_cast<float>(std::min(coords[0], coords[2]));
    out->bottom = static_cast<float>(std::min(coords[1], coords[3]));
    out->right = static_cast<float>(std::max(coords[0], coords[2]));
    out->top = static_cast<float>(std::max(coords[1], coords[3]));
    return true;
  }
  if (parse_array(shading->dict, "/Coords", coords, 6)) {
    // ShadingType 3 (radial): [x0 y0 r0 x1 y1 r1].
    out->left = static_cast<float>(std::min(coords[0] - coords[2],
                                            coords[3] - coords[5]));
    out->bottom = static_cast<float>(std::min(coords[1] - coords[2],
                                              coords[4] - coords[5]));
    out->right = static_cast<float>(std::max(coords[0] + coords[2],
                                             coords[3] + coords[5]));
    out->top = static_cast<float>(std::max(coords[1] + coords[2],
                                           coords[4] + coords[5]));
    return true;
  }
  return false;
}

/// Serializes a composited opaque colour in its colour space.
///
/// @param space     Colour space.
/// @param color     Channel values.
/// @param spot_name Spot-colour name (DeviceN only).
/// @returns The colour-setting operator ("r g b rg", "c m y k k", or
///          "/Spot cs t scn").
std::string EmitColor(Space space, const std::vector<double>& color,
                      const std::string& spot_name) {
  std::string out;
  if (space == Space::kCMYK) {
    for (size_t i = 0; i < color.size(); ++i) {
      if (i) {
        out += ' ';
      }
      out += Fmt(color[i]);
    }
    out += " k";
  } else if (space == Space::kDeviceN) {
    out += "/" + spot_name + " cs " + Fmt(color.empty() ? 0.0 : color[0]) +
           " scn";
  } else {
    out += Fmt(color[0]) + " " + Fmt(color[1]) + " " + Fmt(color[2]) + " rg";
  }
  return out;
}

/// Reconstructs a PDF literal string from raw glyph bytes (with escaping).
///
/// @param glyphs Raw glyph bytes from a `Tj` literal string.
/// @returns A PDF literal string encoding the same bytes.
std::string GlyphString(const std::vector<uint8_t>& glyphs) {
  std::string out = "(";
  for (const uint8_t b : glyphs) {
    if (b == '(' || b == ')' || b == '\\') {
      out += '\\';
      out += static_cast<char>(b);
    } else if (b == '\n') {
      out += "\\n";
    } else if (b == '\r') {
      out += "\\r";
    } else if (b == '\t') {
      out += "\\t";
    } else if (b < 0x20 || b > 0x7e) {
      char buf[8];
      std::snprintf(buf, sizeof(buf), "\\%03o", b);
      out += buf;
    } else {
      out += static_cast<char>(b);
    }
  }
  out += ')';
  return out;
}

/// Emits a glyph-clip group for one text run (§6.12 flattenTextRegion, §6.13
/// openTextClipGroup): the glyph shapes are drawn as a clip (rendering mode 7)
/// and their bounding box is filled with the already-composited opaque colour,
/// keeping the text as text rather than outlining or rasterizing it.
///
/// @param tr    The text run.
/// @param color The composited opaque colour (same space as `tr`).
/// @returns A content-stream fragment (clip group).
std::string WriteTextClip(const InterpResult::TextRun& tr,
                          const std::vector<double>& color) {
  const size_t n = std::max<size_t>(1, tr.glyphs.size());
  const double asc = tr.font_size;
  const double x0 = tr.tx;
  const double y0 = tr.ty - asc;
  const double x1 = tr.tx + tr.font_size * static_cast<double>(n);
  const double y1 = tr.ty + asc;
  std::string out = "q BT /" + tr.font_name + " " + Fmt(tr.font_size) +
                    " Tf 7 Tr " + Fmt(tr.tx) + " " + Fmt(tr.ty) + " Td " +
                    GlyphString(tr.glyphs) + " Tj ET\n";
  out += EmitColor(tr.space, color, /*spot_name=*/"") + "\n";
  out += Fmt(x0) + " " + Fmt(y0) + " " + Fmt(x1 - x0) + " " + Fmt(y1 - y0) +
         " re f\nQ\n";
  return out;
}

}  // namespace

std::vector<uint8_t> RewriteConstantFill(const std::vector<uint8_t>& pdf,
                                         FPDF_DOCUMENT render_doc, float dpi) {
  if (dpi <= 0.0f) {
    dpi = 150.0f;
  }
  const std::string data(reinterpret_cast<const char*>(pdf.data()), pdf.size());
  std::vector<Obj> objs = ParseObjects(data);
  if (objs.empty()) {
    return {};
  }

  std::map<int, size_t> index;
  for (size_t i = 0; i < objs.size(); ++i) {
    if (index.find(objs[i].oid) == index.end()) {
      index[objs[i].oid] = i;
    }
  }
  auto by_oid = [&](int oid) -> Obj* {
    const auto it = index.find(oid);
    return it == index.end() ? nullptr : &objs[it->second];
  };

  int catalog_oid = -1;
  for (const Obj& o : objs) {
    if (o.dict.find("/Type/Catalog") != std::string::npos ||
        o.dict.find("/Type /Catalog") != std::string::npos) {
      catalog_oid = o.oid;
      break;
    }
  }
  if (catalog_oid < 0) {
    return {};
  }

  std::vector<int> page_oids;
  std::vector<int> stack;
  if (Obj* cat = by_oid(catalog_oid)) {
    stack.push_back(FindRef(cat->dict, "/Pages"));
  }
  while (!stack.empty()) {
    const int pages_oid = stack.back();
    stack.pop_back();
    Obj* pages = by_oid(pages_oid);
    if (pages == nullptr) {
      continue;
    }
    for (const int kid : FindRefs(pages->dict, "/Kids")) {
      Obj* kid_obj = by_oid(kid);
      if (kid_obj == nullptr) {
        continue;
      }
      if (kid_obj->dict.find("/Type /Page") != std::string::npos ||
          kid_obj->dict.find("/Type/Page") != std::string::npos) {
        page_oids.push_back(kid);
      } else {
        stack.push_back(kid);
      }
    }
  }
  if (page_oids.empty()) {
    return {};
  }

  // Read each page's ExtGState name → oid map, and each ExtGState's facts.
  std::map<int, ExtGState> gstate_by_oid;
  std::map<int, std::map<std::string, int>> page_extgstate;
  for (const int page_oid : page_oids) {
    Obj* page = by_oid(page_oid);
    if (page == nullptr) {
      continue;
    }
    const size_t rpos = page->dict.find("/Resources");
    if (rpos == std::string::npos) {
      continue;
    }
    const size_t gpos = page->dict.find("/ExtGState", rpos);
    if (gpos == std::string::npos) {
      continue;
    }
    const size_t inner = page->dict.find("<<", gpos);
    if (inner == std::string::npos) {
      continue;
    }
    const size_t inner_end = page->dict.find(">>", inner);
    if (inner_end == std::string::npos) {
      continue;
    }
    const std::string_view body(page->dict.data() + inner + 2,
                                inner_end - inner - 2);
    for (size_t i = 0; i < body.size();) {
      if (body[i] != '/') {
        ++i;
        continue;
      }
      size_t ns = i + 1;
      size_t ne = ns;
      while (ne < body.size() &&
             (std::isalnum(static_cast<unsigned char>(body[ne])) ||
              body[ne] == '_' || body[ne] == '#')) {
        ++ne;
      }
      if (ne == ns) {
        ++i;
        continue;
      }
      const std::string name(body.substr(ns, ne - ns));
      size_t p = ne;
      while (p < body.size() &&
             std::isspace(static_cast<unsigned char>(body[p]))) {
        ++p;
      }
      const size_t nstart = p;
      while (p < body.size() &&
             std::isdigit(static_cast<unsigned char>(body[p]))) {
        ++p;
      }
      if (p == nstart) {
        i = ne;
        continue;
      }
      size_t q = p;
      while (q < body.size() &&
             std::isspace(static_cast<unsigned char>(body[q]))) {
        ++q;
      }
      if (body.substr(q, 3) != "0 R") {
        i = ne;
        continue;
      }
      const int gs_oid = std::stoi(std::string(body.substr(nstart, p - nstart)));
      page_extgstate[page_oid][name] = gs_oid;
      ExtGState gs;
      if (Obj* go = by_oid(gs_oid)) {
        if (DictNumber(go->dict, "/ca", &gs.ca)) {
          gs.has_ca = true;
        }
        if (DictNumber(go->dict, "/CA", &gs.CA)) {
          gs.has_CA = true;
        }
        std::string bm;
        if (DictName(go->dict, "/BM", &bm)) {
          gs.has_blend = true;
          gs.blend_name = bm;
        }
        if (go->dict.find("/op true") != std::string::npos) {
          gs.overprint = true;
        }
        if (go->dict.find("/SMask") != std::string::npos) {
          gs.has_smask = true;
        }
      }
      gstate_by_oid[gs_oid] = gs;
      i = q + 3;
    }
  }

  // Rewrite each page's content stream(s), stripping /ca only when the page is
  // safely a single constant-fill over white (one transparent fill, no
  // shading/image/text). Everything else is left untouched for the rasterizer.
  for (size_t page_idx = 0; page_idx < page_oids.size(); ++page_idx) {
    const int page_oid = page_oids[page_idx];
    Obj* page = by_oid(page_oid);
    if (page == nullptr) {
      continue;
    }
    const auto gs_it = page_extgstate.find(page_oid);
    std::map<std::string, ExtGState> name_to_state;
    if (gs_it != page_extgstate.end()) {
      for (const auto& [name, oid] : gs_it->second) {
        const auto it = gstate_by_oid.find(oid);
        if (it != gstate_by_oid.end()) {
          name_to_state[name] = it->second;
        }
      }
    }

    // Colour-space resources: /ColorSpace << /Name N 0 R >>.
    std::map<std::string, ColorSpaceInfo> name_to_cs;
    const size_t cspos = page->dict.find("/ColorSpace");
    if (cspos != std::string::npos) {
      const size_t csin = page->dict.find("<<", cspos);
      const size_t csout = page->dict.find(">>", csin);
      if (csin != std::string::npos && csout != std::string::npos) {
        const std::string_view csb(page->dict.data() + csin + 2,
                                   csout - csin - 2);
        for (size_t i = 0; i < csb.size();) {
          if (csb[i] != '/') { ++i; continue; }
          size_t ns = i + 1, ne = ns;
          while (ne < csb.size() &&
                 (std::isalnum(static_cast<unsigned char>(csb[ne])) ||
                  csb[ne] == '_')) {
            ++ne;
          }
          if (ne == ns) { ++i; continue; }
          const std::string name(csb.substr(ns, ne - ns));
          size_t p = ne;
          while (p < csb.size() &&
                 std::isspace(static_cast<unsigned char>(csb[p]))) {
            ++p;
          }
          const size_t nstart = p;
          while (p < csb.size() &&
                 std::isdigit(static_cast<unsigned char>(csb[p]))) {
            ++p;
          }
          if (p == nstart) { i = ne; continue; }
          size_t q = p;
          while (q < csb.size() &&
                 std::isspace(static_cast<unsigned char>(csb[q]))) {
            ++q;
          }
          if (csb.substr(q, 3) != "0 R") { i = ne; continue; }
          const int cs_oid =
              std::stoi(std::string(csb.substr(nstart, p - nstart)));
          ColorSpaceInfo info;
          if (Obj* cso = by_oid(cs_oid)) {
            const std::string& d = cso->dict;
            const size_t sep = d.find("/Separation");
            if (sep != std::string::npos) {
              info.space = Space::kDeviceN;
              const size_t np = d.find('/', sep + 11);
              if (np != std::string::npos) {
                size_t ne2 = np + 1;
                while (ne2 < d.size() &&
                       (std::isalnum(static_cast<unsigned char>(d[ne2])) ||
                        d[ne2] == '_')) {
                  ++ne2;
                }
                info.spot_name = d.substr(np + 1, ne2 - np - 1);
              }
              ParseSeparation(d, &objs, &info.alt_space, &info.tint_c0,
                              &info.tint_c1, &info.tint_n);
            } else if (d.find("/DeviceCMYK") != std::string::npos) {
              info.space = Space::kCMYK;
            } else {
              info.space = Space::kRGB;
            }
          }
          name_to_cs[name] = info;
          i = q + 3;
        }
      }
    }

    std::vector<int> content_oids;
    const int direct = FindRef(page->dict, "/Contents");
    if (direct >= 0) {
      content_oids.push_back(direct);
    } else {
      const size_t cpos = page->dict.find("/Contents");
      if (cpos != std::string::npos) {
        const size_t ob = page->dict.find('[', cpos);
        const size_t cb = page->dict.find(']', ob);
        if (ob != std::string::npos && cb != std::string::npos) {
          const std::string_view arr(page->dict.data() + ob + 1, cb - ob - 1);
          for (size_t i = 0; i < arr.size();) {
            while (i < arr.size() &&
                   !std::isdigit(static_cast<unsigned char>(arr[i]))) {
              ++i;
            }
            size_t j = i;
            while (j < arr.size() &&
                   std::isdigit(static_cast<unsigned char>(arr[j]))) {
              ++j;
            }
            if (j > i) {
              content_oids.push_back(
                  std::stoi(std::string(arr.substr(i, j - i))));
            }
            i = j;
          }
        }
      }
    }

    // Interpret the page into filled objects and decide vectorizability.
    std::vector<PaintObj> all_objects;
    std::vector<InterpResult::TextRun> text_runs;
    std::vector<InterpResult::ShadingUse> shadings;
    bool vectorizable = true;
    bool has_path_fill = false;
    bool has_text_stroke = false;
    bool has_shading_image = false;
    bool has_cmyk = false;
    bool has_bounds = false;
    double bx0 = 0, by0 = 0, bx1 = 0, by1 = 0;
    std::vector<Obj*> content_objs;
    for (const int content_oid : content_oids) {
      Obj* co = by_oid(content_oid);
      if (co == nullptr || !co->is_stream) {
        continue;
      }
      content_objs.push_back(co);
      const InterpResult ir =
          InterpretContent(DecodeStream(*co), name_to_state, name_to_cs);
      if (!ir.vectorizable) {
        vectorizable = false;
      }
      has_path_fill = has_path_fill || ir.has_path_fill;
      has_text_stroke = has_text_stroke || ir.has_text_stroke;
      has_shading_image = has_shading_image || ir.has_shading_image;
      has_cmyk = has_cmyk || ir.has_cmyk;
      if (ir.has_bounds) {
        if (!has_bounds) {
          has_bounds = true;
          bx0 = ir.bx0; by0 = ir.by0; bx1 = ir.bx1; by1 = ir.by1;
        } else {
          bx0 = std::min(bx0, ir.bx0); by0 = std::min(by0, ir.by0);
          bx1 = std::max(bx1, ir.bx1); by1 = std::max(by1, ir.by1);
        }
      }
      for (const auto& u : ir.shadings) {
        shadings.push_back(u);
        if (!TryBakeShading(page, &objs, u.name, u.alpha)) {
          has_shading_image = true;
        }
      }
      all_objects.insert(all_objects.end(), ir.objects.begin(),
                         ir.objects.end());
      text_runs.insert(text_runs.end(), ir.text_runs.begin(), ir.text_runs.end());
    }

    // Transparency-group isolation/knockout changes compositing (§6.17/§6.30);
    // route to the rasterizer, which implements it correctly.
    if (page->dict.find("/Group") != std::string::npos &&
        (page->dict.find("/I true") != std::string::npos ||
         page->dict.find("/K true") != std::string::npos)) {
      vectorizable = false;
    }

    // Convert mixed spot/process fills to a single process space so the plane
    // map can composite them (§6.30 spot→process).
    ConvertMixedSpots(&all_objects);

    // Coarse complexity detection (§6.3, §6.9 path B step 4). Mark grid cells
    // covered by transparent path fills (alpha region, code 1) and smooth
    // shadings (code 100); cells above the complexity threshold are "complex"
    // (rasterized), the rest are "simple" (vector-preserved through the plane
    // map, §6.25). At best quality — the callas high-resolution preset,
    // quality = 100 — complex regions are disabled (§6.20), so nothing exceeds
    // the threshold and every vectorizable region stays vector.
    constexpr uint32_t kMaxGridCellsBytes = 4194304;  // §6.5 session+0x50
    constexpr uint16_t kComplexityThreshold = 0xFFFF;  // quality 100 → off
    GridHash2D grid;
    Rect page_bounds;
    bool has_complex_regions = false;
    if (ParseMediaBox(page->dict, &page_bounds)) {
      grid.Init(page_bounds, /*a=*/2.0, kMaxGridCellsBytes);
      grid.SetThreshold(kComplexityThreshold);
      for (const PaintObj& o : all_objects) {
        if (o.alpha < 1.0 || o.blend != Blend::kNormal) {
          grid.MarkRect(BoundsOfPaintObj(o), GridHash2D::kAlphaRegionCode);
        }
      }
      for (const auto& u : shadings) {
        Rect sb;
        if (ShadingBounds(page, &objs, u.name, &sb)) {
          grid.MarkRect(sb, GridHash2D::kSmoothShadeHigh);
        }
      }
      has_complex_regions = grid.GetNumComplexCells() > 0;
    }

    // Text over a non-white backdrop is preserved as a glyph clip (§6.12
    // flattenTextRegion, §6.13 openTextClipGroup): the text stays as text in a
    // clip group filled with the composited colour — never outlined, never
    // rasterized. Text over white stays on the baked-vector fast path below.
    if (has_path_fill && !text_runs.empty()) {
      has_text_stroke = false;
    }

    // Plane-map path: decompose into atomic regions and composite each to an
    // opaque colour, then re-emit as vector fills. Text over a non-white
    // backdrop is appended as glyph-clip groups over the composited backdrop.
    if (vectorizable && !all_objects.empty() && !has_complex_regions &&
        !content_objs.empty()) {
      const std::vector<Region> regions = FlattenRegions(all_objects);
      if (!regions.empty()) {
        std::string vec = WriteVector(regions);
        if (has_path_fill && !text_runs.empty()) {
          for (const auto& tr : text_runs) {
            // Composited colour at the text origin: the backdrop atomic-region
            // colour blended with the text colour at its alpha.
            std::vector<double> backdrop;
            bool found = false;
            for (const Region& r : regions) {
              if (r.space == tr.space &&
                  PointInRegion(r, Pt{tr.tx, tr.ty})) {
                backdrop = r.color;
                found = true;
                break;
              }
            }
            if (!found) {
              backdrop = tr.space == Space::kCMYK
                             ? std::vector<double>{0.0, 0.0, 0.0, 0.0}
                             : (tr.space == Space::kDeviceN
                                    ? std::vector<double>{0.0}
                                    : std::vector<double>{1.0, 1.0, 1.0});
            }
            std::vector<double> final = backdrop;
            for (size_t i = 0; i < final.size(); ++i) {
              const double cs = i < tr.color.size() ? tr.color[i] : 0.0;
              final[i] = (1.0 - tr.alpha) * backdrop[i] +
                         tr.alpha * BlendChannel(backdrop[i], cs, Blend::kNormal);
            }
            vec += WriteTextClip(tr, final);
          }
        }
        Obj* first = content_objs.front();
        if (first->flate) {
          std::string enc;
          if (ZlibDeflate(vec, &enc)) {
            first->raw_stream = enc;
          } else {
            first->raw_stream = vec;
          }
        } else {
          first->raw_stream = vec;
        }
        first->dict = SetLength(first->dict, first->raw_stream.size());
        for (size_t k = 1; k < content_objs.size(); ++k) {
          content_objs[k]->raw_stream.clear();
          content_objs[k]->dict = SetLength(content_objs[k]->dict, 0);
        }
        if (gs_it != page_extgstate.end()) {
          for (const auto& [name, oid] : gs_it->second) {
            (void)name;
            Obj* o = by_oid(oid);
            const auto git = gstate_by_oid.find(oid);
            if (o == nullptr || git == gstate_by_oid.end()) {
              continue;
            }
            if (git->second.has_ca && git->second.ca < 1.0) {
              o->dict = StripDictNumber(o->dict, "/ca");
            }
            if (git->second.has_CA && git->second.CA < 1.0) {
              o->dict = StripDictNumber(o->dict, "/CA");
            }
          }
        }
        continue;
      }
    }

    // Fallback: for text/stroke-only pages (no path fill to serve as a
    // non-white backdrop, no shading/image), bake the constant alpha into the
    // fill/stroke colours (over white).
    if (has_shading_image || has_path_fill) {
      // Rasterize the whole page via pdfium, preserving the page's colour
      // model: DeviceCMYK for CMYK/spot pages, DeviceRGB otherwise.
      if (render_doc != nullptr && !content_objs.empty()) {
        bool page_is_cmyk = has_cmyk;
        if (!page_is_cmyk) {
          for (const Obj& o : objs) {
            if (o.dict.find("/DeviceCMYK") != std::string::npos ||
                o.dict.find("/Separation") != std::string::npos ||
                o.dict.find("/DeviceN") != std::string::npos) {
              page_is_cmyk = true;
              break;
            }
          }
        }
        double bbox[4];
        const double* bp = nullptr;
        if (has_bounds && !has_path_fill) {
          bbox[0] = bx0; bbox[1] = by0; bbox[2] = bx1; bbox[3] = by1;
          bp = bbox;
        }
        const std::string op =
            page_is_cmyk
                ? RasterizeCmyk(render_doc, static_cast<int>(page_idx), page,
                                &objs, bp, dpi)
                : RasterizeRgb(render_doc, static_cast<int>(page_idx), page,
                               &objs, bp, dpi);
        if (!op.empty()) {
          Obj* first = content_objs.front();
          if (first->flate) {
            std::string enc;
            if (ZlibDeflate(op, &enc)) {
              first->raw_stream = enc;
            } else {
              first->raw_stream = op;
            }
          } else {
            first->raw_stream = op;
          }
          first->dict = SetLength(first->dict, first->raw_stream.size());
          for (size_t k = 1; k < content_objs.size(); ++k) {
            content_objs[k]->raw_stream.clear();
            content_objs[k]->dict = SetLength(content_objs[k]->dict, 0);
          }
          if (gs_it != page_extgstate.end()) {
            for (const auto& [name, oid] : gs_it->second) {
              (void)name;
              Obj* o = by_oid(oid);
              const auto git = gstate_by_oid.find(oid);
              if (o == nullptr || git == gstate_by_oid.end()) {
                continue;
              }
              if (git->second.has_ca && git->second.ca < 1.0) {
                o->dict = StripDictNumber(o->dict, "/ca");
              }
              if (git->second.has_CA && git->second.CA < 1.0) {
                o->dict = StripDictNumber(o->dict, "/CA");
              }
            }
          }
          continue;
        }
      }
      continue;  // no renderer, or raster failed: leave for flatten.cpp
    }
    std::vector<RewriteResult> results;
    for (const int content_oid : content_oids) {
      Obj* co = by_oid(content_oid);
      if (co == nullptr || !co->is_stream) {
        continue;
      }
      results.push_back(RewriteStream(DecodeStream(*co), name_to_state));
    }

    size_t ri = 0;
    for (const int content_oid : content_oids) {
      Obj* co = by_oid(content_oid);
      if (co == nullptr || !co->is_stream) {
        continue;
      }
      if (ri >= results.size()) {
        break;
      }
      if (co->flate) {
        std::string encoded;
        if (ZlibDeflate(results[ri].content, &encoded)) {
          co->raw_stream = encoded;
        } else {
          co->raw_stream = results[ri].content;
        }
      } else {
        co->raw_stream = results[ri].content;
      }
      co->dict = SetLength(co->dict, co->raw_stream.size());
      ++ri;
    }

    if (gs_it != page_extgstate.end()) {
      for (const auto& [name, oid] : gs_it->second) {
        (void)name;
        Obj* o = by_oid(oid);
        const auto git = gstate_by_oid.find(oid);
        if (o == nullptr || git == gstate_by_oid.end()) {
          continue;
        }
        if (git->second.has_ca && git->second.ca < 1.0) {
          o->dict = StripDictNumber(o->dict, "/ca");
        }
        if (git->second.has_CA && git->second.CA < 1.0) {
          o->dict = StripDictNumber(o->dict, "/CA");
        }
      }
    }
  }

  // Rebuild the file with a correct xref table.
  std::string out = "%PDF-1.4\n";
  std::vector<size_t> offsets;
  for (const Obj& o : objs) {
    offsets.push_back(out.size());
    out += std::to_string(o.oid) + " 0 obj\n";
    out += o.dict;
    out += "\n";
    if (o.is_stream) {
      out += "stream\n";
      out += o.raw_stream;
      out += "\nendstream\n";
    }
    out += "endobj\n";
  }
  const size_t xref = out.size();
  out += "xref\n0 " + std::to_string(objs.size() + 1) +
         "\n0000000000 65535 f \n";
  char line[32];
  for (const size_t off : offsets) {
    std::snprintf(line, sizeof(line), "%010zu 00000 n \n", off);
    out += line;
  }
  out += "trailer\n<< /Size " + std::to_string(objs.size() + 1) +
         " /Root " + std::to_string(catalog_oid) +
         " 0 R >>\nstartxref\n" + std::to_string(xref) + "\n%%EOF\n";

  return std::vector<uint8_t>(out.begin(), out.end());
}

}  // namespace pdf_flatten
