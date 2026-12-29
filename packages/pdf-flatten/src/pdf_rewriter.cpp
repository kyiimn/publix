// Content-stream rewriter: composite constant-fill transparency into opaque
// vector fills, preserving colour spaces and overprint flags.
//
// Port of test/rewrite_constant_fill.py + the object/stream layer of
// test/reference_model.py (SpecPdf), with the §7.1 alpha-rounding threshold:
// an alpha that rounds to 255 is treated as opaque.

#include "pdf_rewriter.hpp"

#include "color_manager.hpp"
#include "dict_tools.hpp"
#include "flatten_core.hpp"
#include "grid_heuristic.hpp"
#include "native_cmyk_raster.hpp"
#include "path_stroker_runner.hpp"
#include "pdf_dom.hpp"

#include <zlib.h>

#include <algorithm>
#include <array>
#include <cctype>
#include <cerrno>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <functional>
#include <limits>
#include <map>
#include <set>
#include <string>
#include <string_view>
#include <unordered_set>
#include <unistd.h>
#include <vector>

namespace pdf_flatten {

namespace {

/// One parsed indirect object.
struct Obj {
  int oid = 0;
  int gen = 0;
  std::string dict;        // dictionary bytes (no "stream…endstream")
  std::string raw_stream;  // raw (still-encoded) stream bytes
  bool is_stream = false;
  std::vector<std::string> filters;  // decode chain in application order
  bool filters_valid = true;
};

/// Graphics-state facts read from an ExtGState dictionary.
struct ExtGState {
  bool has_ca = false;
  double ca = 1.0;
  bool has_CA = false;
  double CA = 1.0;
  bool has_bm = false;
  bool has_blend = false;
  std::string blend_name;
  bool has_op = false;
  bool op = false;
  bool has_OP = false;
  bool OP = false;
  bool has_opm = false;
  int opm = 0;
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

/// True when a byte is PDF whitespace or a PDF delimiter (terminates a
/// keyword, name, or number token per PDF 1.3 §3.2.2).
bool IsPdfBoundary(unsigned char c) {
  return IsPdfSpace(c) || IsPdfDelim(c);
}

/// Skips PDF whitespace and `%...` comments (through CR, LF, or EOF).
size_t SkipPdfSpacesAndComments(std::string_view text, size_t pos) {
  while (pos < text.size()) {
    const auto c = static_cast<unsigned char>(text[pos]);
    if (IsPdfSpace(c)) {
      ++pos;
      continue;
    }
    if (c == '%') {
      while (pos < text.size() && text[pos] != '\r' && text[pos] != '\n') {
        ++pos;
      }
      continue;
    }
    break;
  }
  return pos;
}

/// Finds the value slice `[value_start, value_end)` of a top-level dictionary
/// entry `key` (including the leading `/`). Skips comments, literal/hex
/// strings, arrays and nested dictionaries. When `dict` starts with `<<`
/// (after optional whitespace/comments), that outer wrapper is skipped.
///
/// @param dict        Dictionary text (with or without outer `<<`/`>>`).
/// @param key         Entry name including leading `/` (e.g. `/ExtGState`).
/// @param value_start Receives the offset of the value's first byte.
/// @param value_end   Receives the offset just past the value.
/// @returns true when a top-level entry with a value was found.
bool FindTopLevelDictValue(std::string_view dict, std::string_view key,
                           size_t* value_start, size_t* value_end) {
  if (key.size() < 2 || key.front() != '/') {
    return false;
  }
  size_t pos = SkipPdfSpacesAndComments(dict, 0);
  if (pos + 1 < dict.size() && dict[pos] == '<' && dict[pos + 1] == '<') {
    pos += 2;
  } else {
    pos = 0;
  }
  bool found = false;
  while (pos < dict.size()) {
    pos = SkipPdfSpacesAndComments(dict, pos);
    if (pos >= dict.size()) break;
    if (pos + 1 < dict.size() && dict[pos] == '>' && dict[pos + 1] == '>') {
      break;
    }
    if (dict[pos] != '/') {
      const size_t next = SkipPdfValue(dict, pos);
      if (next <= pos) break;
      pos = next;
      continue;
    }
    const size_t name_start = pos;
    ++pos;
    while (pos < dict.size() &&
           !IsPdfBoundary(static_cast<unsigned char>(dict[pos]))) {
      ++pos;
    }
    const std::string_view name = dict.substr(name_start, pos - name_start);
    const size_t vs = SkipPdfSpacesAndComments(dict, pos);
    if (vs >= dict.size() ||
        (vs + 1 < dict.size() && dict[vs] == '>' && dict[vs + 1] == '>')) {
      break;
    }
    const size_t ve = SkipPdfValue(dict, vs);
    if (ve <= vs) break;
    if (UnescapePdfName(name) == key) {
      *value_start = vs;
      *value_end = ve;
      found = true;
    }
    pos = ve;
  }
  return found;
}

/// Visits every top-level `(unescaped_key, value_view)` entry in dictionary
/// occurrence order, including duplicate keys. When `dict` starts with `<<`
/// (after optional whitespace/comments), that outer wrapper is skipped.
///
/// @param dict Dictionary text (with or without outer `<<`/`>>`).
/// @param fn   Visitor returning false to stop traversal.
/// @returns True when traversal completed without the visitor stopping it.
/// @throws This function does not throw.
template <typename Fn>
bool VisitTopLevelDictEntries(std::string_view dict, Fn&& fn) {
  size_t pos = SkipPdfSpacesAndComments(dict, 0);
  if (pos + 1 < dict.size() && dict[pos] == '<' && dict[pos + 1] == '<') {
    pos += 2;
  } else {
    pos = 0;
  }
  while (pos < dict.size()) {
    pos = SkipPdfSpacesAndComments(dict, pos);
    if (pos >= dict.size()) break;
    if (pos + 1 < dict.size() && dict[pos] == '>' && dict[pos + 1] == '>') {
      break;
    }
    if (dict[pos] != '/') {
      const size_t next = SkipPdfValue(dict, pos);
      if (next <= pos) break;
      pos = next;
      continue;
    }
    const size_t name_start = pos;
    ++pos;
    while (pos < dict.size() &&
           !IsPdfBoundary(static_cast<unsigned char>(dict[pos]))) {
      ++pos;
    }
    const std::string key =
        UnescapePdfName(dict.substr(name_start, pos - name_start));
    const size_t vs = SkipPdfSpacesAndComments(dict, pos);
    if (vs >= dict.size() ||
        (vs + 1 < dict.size() && dict[vs] == '>' && dict[vs + 1] == '>')) {
      break;
    }
    const size_t ve = SkipPdfValue(dict, vs);
    if (ve <= vs) break;
    if (!fn(key, dict.substr(vs, ve - vs))) return false;
    pos = ve;
  }
  return true;
}

/// Extracts the inner body of a `trailer << ... >>` dictionary starting at the
/// `trailer` keyword, using token-aware `SkipPdfValue` so nested dicts/strings
/// and tight delimiters never truncate the trailer.
bool ExtractTrailerDict(std::string_view data, size_t trailer_kw,
                        std::string_view* out_body) {
  size_t tq = SkipPdfSpacesAndComments(data, trailer_kw + 7);
  if (tq + 1 >= data.size() || data[tq] != '<' || data[tq + 1] != '<') {
    return false;
  }
  const size_t t_end = SkipPdfValue(data, tq);
  if (t_end < tq + 4 || t_end > data.size()) {
    return false;
  }
  *out_body = data.substr(tq + 2, t_end - tq - 4);
  return true;
}

/// Reads a top-level numeric entry `/key <number>` from a dictionary.
bool TopLevelDictNumber(std::string_view dict, std::string_view key,
                        double* out) {
  size_t vs = 0, ve = 0;
  if (!FindTopLevelDictValue(dict, key, &vs, &ve)) return false;
  const std::string tmp(dict.substr(vs, ve - vs));
  char* end = nullptr;
  const double v = std::strtod(tmp.c_str(), &end);
  if (end == tmp.c_str() || end != tmp.c_str() + tmp.size()) return false;
  *out = v;
  return true;
}

/// Reads a top-level name entry `/key /Name` from a dictionary,
/// decoding PDF `#XX` hex escapes per ISO 32000-1 §7.3.5.
bool TopLevelDictName(std::string_view dict, std::string_view key,
                      std::string* out) {
  size_t vs = 0, ve = 0;
  if (!FindTopLevelDictValue(dict, key, &vs, &ve)) return false;
  const std::string_view val = dict.substr(vs, ve - vs);
  if (val.size() < 2 || val.front() != '/') return false;
  const std::string unescaped = UnescapePdfName(val);
  if (unescaped.size() < 2 || unescaped.front() != '/') return false;
  out->assign(unescaped.substr(1));
  return true;
}

/// Reads a top-level boolean entry `/key true|false` from a dictionary.
bool TopLevelDictBool(std::string_view dict, std::string_view key, bool* out) {
  size_t vs = 0, ve = 0;
  if (!FindTopLevelDictValue(dict, key, &vs, &ve)) return false;
  const std::string_view val = dict.substr(vs, ve - vs);
  if (val == "true") {
    *out = true;
    return true;
  }
  if (val == "false") {
    *out = false;
    return true;
  }
  return false;
}

bool ReadUnsigned(std::string_view data, size_t* pos, size_t* value);

/// Parses an indirect reference `N G R` value slice, returning `N` or -1.
int ParseRefToken(std::string_view val) {
  size_t p = SkipPdfSpacesAndComments(val, 0);
  size_t oid = 0;
  if (!ReadUnsigned(val, &p, &oid)) return -1;
  p = SkipPdfSpacesAndComments(val, p);
  size_t gen = 0;
  if (!ReadUnsigned(val, &p, &gen)) return -1;
  p = SkipPdfSpacesAndComments(val, p);
  if (p >= val.size() || val[p] != 'R') return -1;
  if (p + 1 < val.size() &&
      !IsPdfBoundary(static_cast<unsigned char>(val[p + 1]))) {
    return -1;
  }
  constexpr size_t max_int = static_cast<size_t>(std::numeric_limits<int>::max());
  if (oid == 0 || oid > max_int || gen > max_int) return -1;
  return static_cast<int>(oid);
}

/// Locates `kw` as a PDF keyword token (whitespace/delimiter-bounded) at or
/// after `from`, never matching the bytes inside a longer keyword or number.
///
/// @param data Search buffer.
/// @param from Start offset.
/// @param kw   Keyword to locate.
/// @returns The byte offset of the keyword, or npos.
size_t FindKeyword(std::string_view data, size_t from, std::string_view kw) {
  size_t p = from;
  while (true) {
    p = data.find(kw, p);
    if (p == std::string_view::npos) {
      return p;
    }
    const bool left_ok =
        p == 0 || IsPdfBoundary(static_cast<unsigned char>(data[p - 1]));
    const bool right_ok =
        p + kw.size() >= data.size() ||
        IsPdfBoundary(static_cast<unsigned char>(data[p + kw.size()]));
    if (left_ok && right_ok) {
      return p;
    }
    p += 1;
  }
}

/// Parses a base-10 integer without throwing, so malformed object numbers
/// cannot crash the parser.
///
/// @param s        Text to parse.
/// @param fallback Value to return on non-digit input or overflow.
/// @returns The parsed value, or `fallback`.
int ParseIntOr(std::string_view s, int fallback) {
  if (s.empty()) {
    return fallback;
  }
  long long v = 0;
  for (const char c : s) {
    if (c < '0' || c > '9') {
      return fallback;
    }
    v = v * 10 + (c - '0');
    if (v > 2147483647LL) {
      return fallback;
    }
  }
  return static_cast<int>(v);
}

/// Scans PDF object text for indirect references (`N G R`), skipping comments
/// and literal strings, and reports each referenced object number via `mark`.
void ScanIndirectRefs(std::string_view text,
                      const std::function<void(int)>& mark) {
  size_t p = 0;
  while (p < text.size()) {
    if (text[p] == '%') {
      while (p < text.size() && text[p] != '\n' && text[p] != '\r') ++p;
      continue;
    }
    if (text[p] == '(') {
      const size_t open_pos = p;
      ++p;
      int depth = 1;
      while (p < text.size() && depth > 0) {
        if (text[p] == '\\' && p + 1 < text.size()) {
          p += 2;
          continue;
        }
        if (text[p] == '(') ++depth;
        else if (text[p] == ')') --depth;
        ++p;
      }
      if (depth > 0) {
        p = open_pos + 1;
      }
      continue;
    }
    if (std::isdigit(static_cast<unsigned char>(text[p])) &&
        (p == 0 ||
         IsPdfBoundary(static_cast<unsigned char>(text[p - 1])))) {
      const size_t ns = p;
      while (p < text.size() &&
             std::isdigit(static_cast<unsigned char>(text[p]))) {
        ++p;
      }
      const size_t ne = p;
      p = SkipPdfSpacesAndComments(text, p);
      const size_t gs = p;
      while (p < text.size() &&
             std::isdigit(static_cast<unsigned char>(text[p]))) {
        ++p;
      }
      const size_t ge = p;
      p = SkipPdfSpacesAndComments(text, p);
      if (ge > gs && p < text.size() && text[p] == 'R' &&
          (p + 1 >= text.size() ||
           IsPdfBoundary(static_cast<unsigned char>(text[p + 1])))) {
        mark(ParseIntOr(text.substr(ns, ne - ns), -1));
        ++p;
        continue;
      }
      p = ne;
      continue;
    }
    ++p;
  }
}

/// Reads a non-negative base-10 integer at `pos`, advancing `pos` past it.
///
/// @param data  Buffer.
/// @param pos   Position, advanced past the integer.
/// @param value Receives the value.
/// @returns true when at least one digit was consumed.
bool ReadUnsigned(std::string_view data, size_t* pos, size_t* value) {
  const size_t start = *pos;
  size_t v = 0;
  while (*pos < data.size() &&
         std::isdigit(static_cast<unsigned char>(data[*pos]))) {
    const size_t digit = static_cast<size_t>(data[*pos] - '0');
    if (v > (std::numeric_limits<size_t>::max() - digit) / 10) return false;
    v = v * 10 + digit;
    ++*pos;
  }
  if (*pos == start) {
    return false;
  }
  *value = v;
  return true;
}

/// Advances `pos` past PDF whitespace bytes.
///
/// @param data Buffer.
/// @param pos  Position, advanced past whitespace.
void SkipSpaces(std::string_view data, size_t* pos) {
  while (*pos < data.size() &&
         IsPdfSpace(static_cast<unsigned char>(data[*pos]))) {
    ++*pos;
  }
}

/// Visits direct members of an array or the direct values of a dictionary.
template <typename Visitor>
bool VisitContainerValues(std::string_view container, Visitor visit) {
  size_t pos = SkipPdfSpacesAndComments(container, 0);
  const bool dict = container.substr(pos, 2) == "<<";
  if (!dict && container.substr(pos, 1) != "[") return false;
  pos += dict ? 2 : 1;
  const std::string_view close = dict ? ">>" : "]";
  while ((pos = SkipPdfSpacesAndComments(container, pos)) < container.size()) {
    if (container.substr(pos, close.size()) == close) return true;
    if (dict) {
      if (container[pos] != '/') return false;
      const size_t key_end = SkipPdfValue(container, pos);
      if (key_end <= pos) return false;
      pos = SkipPdfSpacesAndComments(container, key_end);
    }
    const size_t end = SkipPdfValue(container, pos);
    if (end <= pos || !visit(container.substr(pos, end - pos))) return false;
    pos = end;
  }
  return false;
}

bool ReadColorSpaceNameToken(std::string_view text, size_t* io_pos,
                             std::string* name);

/// Parses the stream's filter sequence without treating unsupported values as raw data.
bool ParseFilters(std::string_view dict, std::vector<std::string>* filters) {
  filters->clear();
  size_t start = 0, end = 0;
  if (!FindTopLevelDictValue(dict, "/Filter", &start, &end)) return true;
  const std::string_view value = dict.substr(start, end - start);
  if (value == "null") return true;
  const auto read_name = [&](std::string_view member) {
    std::string name;
    size_t pos = 0;
    if (!ReadColorSpaceNameToken(member, &pos, &name) || pos != member.size()) return false;
    filters->push_back(std::move(name));
    return true;
  };
  return value.starts_with('[') ? VisitContainerValues(value, read_name) : read_name(value);
}

/// Decodes the PDF ASCII85 filter, including its mandatory EOD marker.
bool Ascii85Decode(std::string_view in, std::string* out) {
  std::string decoded;
  uint64_t tuple = 0;
  size_t count = 0;
  const auto emit = [&](uint64_t value, size_t size) {
    if (value > UINT32_MAX) return false;
    for (size_t i = 0; i < size; ++i) {
      decoded.push_back(static_cast<char>((value >> (24 - 8 * i)) & 0xff));
    }
    return true;
  };
  for (size_t i = 0; i < in.size(); ++i) {
    const unsigned char c = static_cast<unsigned char>(in[i]);
    if (IsPdfSpace(c)) continue;
    if (c == '~') {
      if (i + 1 >= in.size() || in[i + 1] != '>' || count == 1) return false;
      if (count != 0) {
        for (size_t k = count; k < 5; ++k) tuple = tuple * 85 + 84;
        if (!emit(tuple, count - 1)) return false;
      }
      *out = std::move(decoded);
      return true;
    }
    if (c == 'z' && count == 0) {
      decoded.append(4, '\0');
      continue;
    }
    if (c < '!' || c > 'u') return false;
    tuple = tuple * 85 + (c - '!');
    if (++count == 5) {
      if (!emit(tuple, 4)) return false;
      tuple = 0;
      count = 0;
    }
  }
  return false;
}

/// Reads `/Length` when it is a direct integer.
///
/// @param dict Dictionary text.
/// @param len  Receives the length.
/// @returns true when `/Length` is a direct integer.
bool DirectLength(std::string_view dict, size_t* len) {
  const size_t p = FindKeyword(dict, 0, "/Length");
  if (p == std::string_view::npos) {
    return false;
  }
  size_t q = SkipPdfSpacesAndComments(dict, p + 7);
  size_t v = 0;
  if (!ReadUnsigned(dict, &q, &v)) {
    return false;
  }
  if (q < dict.size() && !IsPdfBoundary(static_cast<unsigned char>(dict[q]))) {
    return false;
  }
  // Reject an indirect reference `/Length N G R` so ResolveLength resolves the
  // target object. A whitespace boundary after `N` alone is not enough: the
  // following generation and `R` token belong to the same value.
  size_t look = SkipPdfSpacesAndComments(dict, q);
  size_t gen = 0;
  if (ReadUnsigned(dict, &look, &gen)) {
    look = SkipPdfSpacesAndComments(dict, look);
    if (look < dict.size() && dict[look] == 'R' &&
        (look + 1 >= dict.size() ||
         IsPdfBoundary(static_cast<unsigned char>(dict[look + 1])))) {
      return false;
    }
  }
  *len = v;
  return true;
}

struct XRefEntry {
  int gen = 0;
  size_t offset = 0;
  bool in_use = false;
};

/// Parses one classic xref table section (starting at the "xref" keyword) and
/// returns the byte offset of its `/Prev` section, or npos when there is none.
///
/// @param data      Buffer.
/// @param xref_kw   Offset of the "xref" keyword.
/// @param entries   Map updated in place (later sections win).
/// @param prev_out  Receives the /Prev offset, or npos.
/// @returns true on a well-formed section.
bool ParseXrefSection(std::string_view data, size_t xref_kw,
                      std::map<int, XRefEntry>* entries, size_t* prev_out) {
  size_t pos = xref_kw + 4;
  // Subsections: pairs of (start, count) followed by that many 20-byte rows.
  while (true) {
    SkipSpaces(data, &pos);
    if (FindKeyword(data, pos, "trailer") == pos) {
      break;
    }
    size_t start = 0, count = 0;
    if (!ReadUnsigned(data, &pos, &start)) {
      return false;
    }
    SkipSpaces(data, &pos);
    if (!ReadUnsigned(data, &pos, &count)) {
      return false;
    }
    for (size_t i = 0; i < count; ++i) {
      SkipSpaces(data, &pos);
      size_t off = 0, gen = 0;
      if (!ReadUnsigned(data, &pos, &off)) {
        return false;
      }
      SkipSpaces(data, &pos);
      if (!ReadUnsigned(data, &pos, &gen)) {
        return false;
      }
      SkipSpaces(data, &pos);
      if (pos >= data.size()) {
        return false;
      }
      const char type = data[pos];
      ++pos;
      while (pos < data.size() && data[pos] != '\n' && data[pos] != '\r') {
        ++pos;
      }
      if (pos < data.size() && data[pos] == '\r') {
        ++pos;
      }
      if (pos < data.size() && data[pos] == '\n') {
        ++pos;
      }
      if (type == 'n' || type == 'f') {
        constexpr size_t max_int = static_cast<size_t>(std::numeric_limits<int>::max());
        if (start > max_int || i > max_int - start || gen > max_int) return false;
        XRefEntry e;
        e.gen = static_cast<int>(gen);
        e.offset = off;
        e.in_use = (type == 'n');
        // ParsePdf walks newest -> oldest (/Prev); keep the first (newest) entry.
        entries->emplace(static_cast<int>(start + i), e);
      }
    }
  }
  // Trailer dictionary.
  size_t tp = FindKeyword(data, pos, "trailer");
  if (tp == std::string_view::npos) {
    return false;
  }
  std::string_view tdict;
  if (!ExtractTrailerDict(data, tp, &tdict)) {
    return false;
  }
  *prev_out = std::string_view::npos;
  size_t pvs = 0, pve = 0;
  if (FindTopLevelDictValue(tdict, "/Prev", &pvs, &pve)) {
    size_t pp = pvs;
    size_t prev_off = 0;
    if (!ReadUnsigned(tdict, &pp, &prev_off) || pp != pve ||
        prev_off == std::string_view::npos) return false;
    *prev_out = prev_off;
  }
  return true;
}

/// Parses a classic PDF file into indirect objects plus trailer metadata.
struct ParsedPdf {
  std::vector<Obj> objs;
  std::string info;   // raw trailer `/Info` value (e.g. "12 0 R")
  std::string id;     // raw trailer `/ID` value (e.g. "[<..> <..>]")
  std::string trailer_dict;  // raw root trailer dictionary including `<<` `>>`
  bool encrypted = false;
  bool unsupported = false;  // xref/object streams present
  bool ok = false;
};

/// Resolves a stream's `/Length` (direct integer or one-level indirect object).
///
/// @param data    Buffer.
/// @param entries Xref table.
/// @param dict    Stream dictionary text.
/// @param len     Receives the length.
/// @returns true when the length was resolved.
bool ResolveLength(std::string_view data, const std::map<int, XRefEntry>& entries,
                   std::string_view dict, size_t* len) {
  if (DirectLength(dict, len)) {
    return true;
  }
  const size_t p = FindKeyword(dict, 0, "/Length");
  if (p == std::string_view::npos) {
    return false;
  }
  size_t q = SkipPdfSpacesAndComments(dict, p + 7);
  size_t oid = 0;
  if (!ReadUnsigned(dict, &q, &oid) ||
      q >= dict.size() ||
      !IsPdfBoundary(static_cast<unsigned char>(dict[q]))) {
    return false;
  }
  q = SkipPdfSpacesAndComments(dict, q);
  size_t gen = 0;
  if (!ReadUnsigned(dict, &q, &gen) ||
      q >= dict.size() ||
      !IsPdfBoundary(static_cast<unsigned char>(dict[q]))) {
    return false;
  }
  q = SkipPdfSpacesAndComments(dict, q);
  if (q >= dict.size() || dict[q] != 'R' ||
      (q + 1 < dict.size() &&
       !IsPdfBoundary(static_cast<unsigned char>(dict[q + 1])))) {
    return false;
  }
  if (oid == 0 || gen > static_cast<size_t>(std::numeric_limits<int>::max())) {
    return false;
  }
  const auto it = entries.find(static_cast<int>(oid));
  if (it == entries.end() || !it->second.in_use ||
      it->second.gen != static_cast<int>(gen)) {
    return false;
  }
  // The length object must be a simple non-negative integer object
  // `N G obj <value> endobj`, with the header generation matching the
  // indirect reference and the xref entry.
  size_t pos = it->second.offset;
  size_t hdr_oid = 0, hdr_gen = 0;
  if (!ReadUnsigned(data, &pos, &hdr_oid)) {
    return false;
  }
  if (pos >= data.size() ||
      !IsPdfBoundary(static_cast<unsigned char>(data[pos]))) {
    return false;
  }
  pos = SkipPdfSpacesAndComments(data, pos);
  if (!ReadUnsigned(data, &pos, &hdr_gen)) {
    return false;
  }
  if (pos >= data.size() ||
      !IsPdfBoundary(static_cast<unsigned char>(data[pos]))) {
    return false;
  }
  pos = SkipPdfSpacesAndComments(data, pos);
  if (FindKeyword(data, pos, "obj") != pos) {
    return false;
  }
  pos += 3;
  pos = SkipPdfSpacesAndComments(data, pos);
  size_t v = 0;
  if (!ReadUnsigned(data, &pos, &v)) {
    return false;
  }
  if (pos < data.size() &&
      !IsPdfBoundary(static_cast<unsigned char>(data[pos]))) {
    return false;
  }
  pos = SkipPdfSpacesAndComments(data, pos);
  if (hdr_oid != oid || hdr_gen != gen ||
      FindKeyword(data, pos, "endobj") != pos) {
    return false;
  }
  *len = v;
  return true;
}

/// Parses one object body located at `off` (which points at "N G obj").
///
/// @param data    Buffer.
/// @param entries Xref table (for indirect /Length resolution).
/// @param off     Byte offset of the object header.
/// @param out     Receives the object.
/// @returns true on success.
bool ReadObjectBody(std::string_view data,
                    const std::map<int, XRefEntry>& entries, size_t off,
                    Obj* out) {
  size_t pos = off;
  size_t oid = 0, gen = 0;
  if (!ReadUnsigned(data, &pos, &oid)) {
    return false;
  }
  SkipSpaces(data, &pos);
  if (!ReadUnsigned(data, &pos, &gen)) {
    return false;
  }
  SkipSpaces(data, &pos);
  if (FindKeyword(data, pos, "obj") != pos) {
    return false;
  }
  pos += 3;
  out->oid = static_cast<int>(oid);
  out->gen = static_cast<int>(gen);

  const size_t stream_kw = FindKeyword(data, pos, "stream");
  const size_t endobj_kw = FindKeyword(data, pos, "endobj");
  if (stream_kw != std::string_view::npos && stream_kw < endobj_kw) {
    out->dict = Trim(data.substr(pos, stream_kw - pos));
    out->is_stream = true;
    out->filters_valid = ParseFilters(out->dict, &out->filters);
    size_t data_start = stream_kw + 6;
    if (data_start < data.size() && data[data_start] == '\r') {
      ++data_start;
    }
    if (data_start < data.size() && data[data_start] == '\n') {
      ++data_start;
    }
    size_t len = 0;
    if (ResolveLength(data, entries, out->dict, &len)) {
      out->raw_stream = std::string(data.substr(data_start, len));
    } else {
      const size_t es = FindKeyword(data, data_start, "endstream");
      if (es == std::string_view::npos) {
        return false;
      }
      out->raw_stream = std::string(data.substr(data_start, es - data_start));
    }
    return true;
  }
  if (endobj_kw == std::string_view::npos) {
    return false;
  }
  out->dict = Trim(data.substr(pos, endobj_kw - pos));
  out->is_stream = false;
  return true;
}

/// Parses a classic-xref PDF into its indirect objects and trailer metadata.
///
/// @param data Raw PDF bytes.
/// @returns The parsed document; `ok` is false on an unsupported or malformed
///          structure (xref streams, object streams, encryption, or corruption).
ParsedPdf ParsePdf(std::string_view data) {
  ParsedPdf r;
  const size_t sx = data.rfind("startxref");
  if (sx == std::string_view::npos) {
    return r;
  }
  size_t q = sx + 9;
  SkipSpaces(data, &q);
  size_t xref_off = 0;
  if (!ReadUnsigned(data, &q, &xref_off)) {
    return r;
  }

  // Reject xref streams (PDF 1.5+) — their objects live compressed in object
  // streams that this classic parser cannot resolve.
  if (FindKeyword(data, xref_off, "xref") != xref_off) {
    r.unsupported = true;
    return r;
  }

  std::map<int, XRefEntry> entries;
  size_t prev = xref_off;
  std::unordered_set<size_t> visited_xrefs;
  while (prev != std::string_view::npos) {
    if (!visited_xrefs.insert(prev).second) {
      r.unsupported = true;
      return r;
    }
    size_t next = std::string_view::npos;
    if (!ParseXrefSection(data, prev, &entries, &next)) {
      r.unsupported = true;
      return r;
    }
    if (next != std::string_view::npos &&
        FindKeyword(data, next, "xref") != next) {
      r.unsupported = true;  // /Prev points into an xref stream
      return r;
    }
    prev = next;
  }

  // Inspect the root trailer for /Encrypt and capture /Info and /ID using
  // token-aware dictionary scanning so tight delimiters like
  // `/Info 9 0 R/ID [<...> <...>]` are captured intact.
  {
    size_t tp = FindKeyword(data, xref_off, "trailer");
    std::string_view tdict;
    if (tp != std::string_view::npos && ExtractTrailerDict(data, tp, &tdict)) {
      r.trailer_dict.assign("<<");
      r.trailer_dict.append(tdict.data(), tdict.size());
      r.trailer_dict += ">>";
      size_t evs = 0, eve = 0;
      if (FindTopLevelDictValue(tdict, "/Encrypt", &evs, &eve)) {
        r.encrypted = true;
      }
      if (FindTopLevelDictValue(tdict, "/Info", &evs, &eve)) {
        r.info.assign(tdict.substr(evs, eve - evs));
      }
      if (FindTopLevelDictValue(tdict, "/ID", &evs, &eve)) {
        r.id.assign(tdict.substr(evs, eve - evs));
      }
    }
  }

  for (const auto& [oid, e] : entries) {
    if (!e.in_use) {
      continue;
    }
    Obj obj;
    if (!ReadObjectBody(data, entries, e.offset, &obj)) {
      r.unsupported = true;
      return r;
    }
    r.objs.push_back(std::move(obj));
  }
  std::sort(r.objs.begin(), r.objs.end(),
            [](const Obj& a, const Obj& b) { return a.oid < b.oid; });
  r.ok = true;
  return r;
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

bool DecodeStream(const Obj& o, std::string* out) {
  out->clear();
  if (!o.filters_valid) return false;
  size_t start = 0, end = 0;
  if (FindTopLevelDictValue(o.dict, "/DecodeParms", &start, &end)) {
    const std::string_view params = std::string_view(o.dict).substr(start, end - start);
    const auto no_predictor = [](std::string_view value) {
      if (value == "null") return true;
      if (!value.starts_with("<<")) return false;
      size_t vs = 0, ve = 0;
      if (!FindTopLevelDictValue(value, "/Predictor", &vs, &ve)) return true;
      double predictor = 0;
      return TopLevelDictNumber(value, "/Predictor", &predictor) && predictor == 1.0;
    };
    if (params.starts_with('[')) {
      size_t count = 0;
      if (!VisitContainerValues(params, [&](std::string_view entry) {
            ++count;
            return no_predictor(entry);
          }) || count != o.filters.size()) return false;
    } else if (!no_predictor(params)) {
      return false;
    }
  }
  std::string data = o.raw_stream;
  for (const std::string& filter : o.filters) {
    std::string decoded;
    if (filter == "FlateDecode" || filter == "Fl") {
      if (!ZlibInflate(data, &decoded)) return false;
    } else if (filter == "ASCII85Decode" || filter == "A85") {
      if (!Ascii85Decode(data, &decoded)) return false;
    } else {
      return false;
    }
    data = std::move(decoded);
  }
  *out = std::move(data);
  return true;
}

/// Finds the indirect reference stored at an exact dictionary key.
int FindRef(std::string_view dict, std::string_view key) {
  size_t start = 0, end = 0;
  if (!FindTopLevelDictValue(dict, key, &start, &end)) return -1;
  return ParseRefToken(dict.substr(start, end - start));
}

std::vector<int> ContainerRefs(std::string_view value) {
  std::vector<int> refs;
  if (!VisitContainerValues(value, [&](std::string_view member) {
        const int oid = ParseRefToken(member);
        if (oid > 0) refs.push_back(oid);
        return true;
      })) return {};
  return refs;
}

/// Returns indirect references among the immediate values of the keyed container.
std::vector<int> FindRefs(std::string_view dict, std::string_view key) {
  size_t start = 0, end = 0;
  if (!FindTopLevelDictValue(dict, key, &start, &end)) return {};
  return ContainerRefs(dict.substr(start, end - start));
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

/// Replaces `/Length` (direct number or `N 0 R` reference) with a direct
/// integer, so a rewritten stream carries the correct byte length.
///
/// @param dict    Dictionary text (mutated in place).
/// @param new_len New stream length in bytes.
/// @returns The updated dictionary.
std::string SetLength(std::string dict, size_t new_len) {
  const size_t pos = FindKeyword(dict, 0, "/Length");
  if (pos == std::string::npos) {
    return dict;
  }
  size_t after = pos + 7;
  while (after < dict.size() &&
         IsPdfSpace(static_cast<unsigned char>(dict[after]))) {
    ++after;
  }
  size_t end = after;
  if (end < dict.size() && std::isdigit(static_cast<unsigned char>(dict[end]))) {
    while (end < dict.size() &&
           std::isdigit(static_cast<unsigned char>(dict[end]))) {
      ++end;
    }
  } else {
    // Indirect reference "N G R": consume the object/generation numbers.
    size_t refs = 0;
    while (end < dict.size() && refs < 2) {
      while (end < dict.size() &&
             IsPdfSpace(static_cast<unsigned char>(dict[end]))) {
        ++end;
      }
      if (end < dict.size() &&
          std::isdigit(static_cast<unsigned char>(dict[end]))) {
        while (end < dict.size() &&
               std::isdigit(static_cast<unsigned char>(dict[end]))) {
          ++end;
        }
        ++refs;
      } else {
        break;
      }
    }
    while (end < dict.size() &&
           IsPdfSpace(static_cast<unsigned char>(dict[end]))) {
      ++end;
    }
    if (dict.substr(end, 1) == "R") {
      ++end;
    }
  }
  dict.replace(pos, end - pos, "/Length " + std::to_string(new_len));
  return dict;
}

/// Replaces the `/Filter` entry with `/Filter /FlateDecode` (when `flate` is
/// true) or removes it, so the re-encoded stream's dictionary matches its bytes.
///
/// @param dict  Dictionary text (mutated in place).
/// @param flate Whether the new stream is FlateDecode-compressed.
/// @returns The updated dictionary.
std::string SetFilter(std::string dict, bool flate) {
  dict = StripDictEntry(std::move(dict), "/Filter");
  dict = StripDictEntry(std::move(dict), "/DecodeParms");
  if (flate) {
    const size_t close = dict.rfind(">>");
    if (close != std::string::npos) {
      dict.insert(close, "/Filter /FlateDecode ");
    } else {
      dict += "/Filter /FlateDecode";
    }
  }
  return dict;
}

/// Re-encodes a content stream from decoded bytes, keeping `/Filter` and
/// `/Length` consistent with the actual encoding.
///
/// @param co      Content stream object (mutated in place).
/// @param decoded Decoded (uncompressed) content.
void SetContentStream(Obj* co, const std::string& decoded) {
  std::string enc;
  if (ZlibDeflate(decoded, &enc)) {
    co->raw_stream = enc;
    co->filters = {"FlateDecode"};
    co->dict = SetFilter(co->dict, /*flate=*/true);
  } else {
    co->raw_stream = decoded;
    co->filters.clear();
    co->dict = SetFilter(co->dict, /*flate=*/false);
  }
  co->dict = SetLength(co->dict, co->raw_stream.size());
  co->filters_valid = true;
  co->is_stream = true;
}

/// Replaces the XObject map with generated raster entries. Preserve the other
/// resources when the replacement stream also contains vector marks or text.
void ResetPageResourcesToRasterImages(Obj* page, std::string_view content,
                                      std::string_view preserve = {}) {
  if (page == nullptr) return;
  std::set<int> image_oids;
  size_t i = 0;
  while (i < content.size()) {
    if (content[i] != '/') {
      ++i;
      continue;
    }
    size_t p = i + 1;
    if (p + 1 >= content.size() || content[p] != 'I' || content[p + 1] != 'm') {
      ++i;
      continue;
    }
    p += 2;
    const size_t ds = p;
    while (p < content.size() &&
           std::isdigit(static_cast<unsigned char>(content[p]))) {
      ++p;
    }
    if (p == ds) {
      ++i;
      continue;
    }
    if (p < content.size() &&
        (std::isalnum(static_cast<unsigned char>(content[p])) ||
         content[p] == '_')) {
      i = p;
      continue;
    }
    const int oid = ParseIntOr(std::string(content.substr(ds, p - ds)), -1);
    size_t q = p;
    while (q < content.size() &&
           IsPdfSpace(static_cast<unsigned char>(content[q]))) {
      ++q;
    }
    if (oid > 0 && q + 2 <= content.size() &&
        content.substr(q, 2) == "Do" &&
        (q + 2 == content.size() ||
         IsPdfBoundary(static_cast<unsigned char>(content[q + 2])))) {
      image_oids.insert(oid);
    }
    i = p;
  }
  if (image_oids.empty()) return;
  std::string res = preserve.empty() ? "<< >>" : StripDictEntry(std::string(preserve), "/XObject");
  std::string xobjects = " /XObject <<";
  for (const int oid : image_oids) {
    xobjects += " /Im" + std::to_string(oid) + " " + std::to_string(oid) + " 0 R";
  }
  xobjects += " >> ";
  const size_t res_open = res.find("<<");
  if (res_open == std::string::npos) return;
  res.insert(res_open + 2, xobjects);
  page->dict = StripDictEntry(std::move(page->dict), "/Resources");
  const size_t open = page->dict.find("<<");
  if (open != std::string::npos) {
    page->dict.insert(open + 2, " /Resources " + res + " ");
  }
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

/// Decodes a PDF hex string token (`<...>`) into raw bytes (PDF §7.3.4.3).
/// Whitespace inside the brackets is ignored; each pair of hex digits yields
/// one byte. A trailing single digit is padded with a zero nibble, as the spec
/// prescribes.
///
/// @param token The `<...>` token (including the angle brackets).
/// @param out   Receives the decoded bytes (appended).
/// @returns false when the token is malformed (missing `>`, a non-hex
///          character, or no closing bracket), so the caller can rasterize.
bool DecodeHexString(std::string_view token, std::vector<uint8_t>* out) {
  if (token.size() < 2 || token.front() != '<' || token.back() != '>') {
    return false;
  }
  size_t i = 1;
  int hi = -1;  // pending high nibble (odd-length tail)
  while (i + 1 < token.size()) {
    const char c = token[i];
    if (std::isspace(static_cast<unsigned char>(c))) {
      ++i;
      continue;
    }
    int nib;
    if (c >= '0' && c <= '9') {
      nib = c - '0';
    } else if (c >= 'a' && c <= 'f') {
      nib = c - 'a' + 10;
    } else if (c >= 'A' && c <= 'F') {
      nib = c - 'A' + 10;
    } else {
      return false;
    }
    if (hi < 0) {
      hi = nib;
    } else {
      out->push_back(static_cast<uint8_t>((hi << 4) | nib));
      hi = -1;
    }
    ++i;
  }
  if (hi >= 0) {
    out->push_back(static_cast<uint8_t>(hi << 4));
  }
  return true;
}

/// Decodes a PDF literal string token (`(...)`) into raw bytes (PDF §7.3.4.2),
/// handling escapes (`\n`, `\r`, `\t`, `\b`, `\f`, `\(`, `\)`, `\\`), octal
/// escapes (`\ddd`), line continuations (`\\\n`, `\\\r`, `\\\r\n`), and EOL
/// normalization (`\r\n` and `\r` → `\n`).
///
/// @param token The `(...)` token (including surrounding parentheses).
/// @param out   Receives the decoded bytes (appended).
/// @returns false when the token is malformed (missing delimiters).
bool DecodeLiteralString(std::string_view token, std::vector<uint8_t>* out) {
  if (token.size() < 2 || token.front() != '(' || token.back() != ')') {
    return false;
  }
  const size_t end = token.size() - 1;
  for (size_t i = 1; i < end; ++i) {
    const char c = token[i];
    if (c == '\\') {
      if (i + 1 >= end) {
        break;
      }
      const char e = token[++i];
      if (e == 'n') {
        out->push_back(static_cast<uint8_t>('\n'));
      } else if (e == 'r') {
        out->push_back(static_cast<uint8_t>('\r'));
      } else if (e == 't') {
        out->push_back(static_cast<uint8_t>('\t'));
      } else if (e == 'b') {
        out->push_back(static_cast<uint8_t>('\b'));
      } else if (e == 'f') {
        out->push_back(static_cast<uint8_t>('\f'));
      } else if (e == '(' || e == ')' || e == '\\') {
        out->push_back(static_cast<uint8_t>(e));
      } else if (e == '\r') {
        if (i + 1 < end && token[i + 1] == '\n') {
          ++i;
        }
      } else if (e == '\n') {
        // Line continuation: emit nothing.
      } else if (e >= '0' && e <= '7') {
        int val = e - '0';
        for (int k = 0; k < 2 && i + 1 < end; ++k) {
          const char d = token[i + 1];
          if (d < '0' || d > '7') break;
          val = (val << 3) + (d - '0');
          ++i;
        }
        out->push_back(static_cast<uint8_t>(val & 0xFF));
      } else {
        out->push_back(static_cast<uint8_t>(e));
      }
    } else if (c == '\r') {
      if (i + 1 < end && token[i + 1] == '\n') {
        ++i;
      }
      out->push_back(static_cast<uint8_t>('\n'));
    } else {
      out->push_back(static_cast<uint8_t>(c));
    }
  }
  return true;
}

std::vector<std::string> Tokenize(std::string_view s) {
  std::vector<std::string> out;
  size_t i = 0;
  while (i < s.size()) {
    i = SkipPdfSpacesAndComments(s, i);
    if (i >= s.size()) {
      break;
    }
    const char c = s[i];
    if (c == '[') {
      size_t j = i + 1;
      int depth = 1;
      while (j < s.size() && depth > 0) {
        const char ch = s[j];
        if (ch == '%') {
          while (j < s.size() && s[j] != '\r' && s[j] != '\n') ++j;
          continue;
        }
        if (ch == '(') {
          ++j;
          int pdepth = 1;
          while (j < s.size() && pdepth > 0) {
            if (s[j] == '\\') {
              j += (j + 1 < s.size()) ? 2 : 1;
              continue;
            }
            if (s[j] == '(') ++pdepth;
            if (s[j] == ')') --pdepth;
            ++j;
          }
          continue;
        }
        if (ch == '<' && (j + 1 >= s.size() || s[j + 1] != '<')) {
          ++j;
          while (j < s.size() && s[j] != '>') ++j;
          if (j < s.size()) ++j;
          continue;
        }
        if (ch == '<' && j + 1 < s.size() && s[j + 1] == '<') {
          j += 2;
          continue;
        }
        if (ch == '[') {
          ++depth;
        } else if (ch == ']') {
          --depth;
        }
        ++j;
      }
      out.emplace_back(s.substr(i, j - i));
      i = j;
    } else if (c == '(') {
      size_t j = i + 1;
      int depth = 1;
      while (j < s.size() && depth > 0) {
        if (s[j] == '\\') {
          j += (j + 1 < s.size()) ? 2 : 1;
          continue;
        }
        if (s[j] == '(') ++depth;
        if (s[j] == ')') --depth;
        ++j;
      }
      out.emplace_back(s.substr(i, j - i));
      i = j;
    } else if (c == '<' && i + 1 < s.size() && s[i + 1] == '<') {
      out.emplace_back("<<");
      i += 2;
    } else if (c == '>' && i + 1 < s.size() && s[i + 1] == '>') {
      out.emplace_back(">>");
      i += 2;
    } else if (c == '<') {
      // Hex string (§7.3.4.3): read through the closing `>` (whitespace is
      // permitted inside).
      size_t j = i + 1;
      while (j < s.size() && s[j] != '>') ++j;
      if (j < s.size()) ++j;
      out.emplace_back(s.substr(i, j - i));
      i = j;
    } else if (c == '/') {
      size_t j = i + 1;
      while (j < s.size() &&
             !IsPdfBoundary(static_cast<unsigned char>(s[j]))) {
        ++j;
      }
      out.emplace_back(s.substr(i, j - i));
      i = j;
    } else {
      size_t j = i;
      while (j < s.size() &&
             !IsPdfBoundary(static_cast<unsigned char>(s[j]))) {
        ++j;
      }
      if (j == i) {
        ++j;
      }
      out.emplace_back(s.substr(i, j - i));
      i = j;
    }
  }
  return out;
}

/// Colour-space facts for an interpreter resource.
struct ColorSpaceInfo {
  Space space = Space::kRGB;
  std::string spot_name;
  Space alt_space = Space::kCMYK;
  std::vector<double> tint_c0;
  std::vector<double> tint_c1;
  double tint_n = 1.0;
  // Pattern colour space (`[/Pattern base]`) is not representable by the
  // constant-fill plane map; route pages using it to rasterization.
  bool is_pattern = false;
  // FU-03: `/Indexed base hival lookup` lookup table support.
  bool is_indexed = false;
  int indexed_hival = 0;
  std::vector<uint8_t> indexed_lookup;
  // Exact Separation tint function object id for Type 0/3/4 (avoids f(0)/f(1)
  // linear approximation on non-linear LUT/stitching/PS functions).
  int sep_fn_oid = -1;
  // DeviceN / NChannel (mixed-ink) model. `space == kDeviceN` for both a single
  // `/Separation` (spot_name set) and a multi-colourant `/DeviceN` array
  // (is_devicen true with an ordered colourant list).
  bool is_devicen = false;   // resource is a `/DeviceN` colour-space array
  bool is_nchannel = false;  // `/Attributes /Subtype /NChannel`
  bool has_process = false;  // DeviceN carries process CMYK components
  std::vector<std::string> colorant_names;   // ordered colourant names (PDF-escaped)
  std::vector<bool> colorant_is_process;     // per colourant: process vs spot
  std::vector<int> colorant_cmyk_index;      // process colourant -> C/M/Y/K (0..3)
  std::vector<std::string> spot_names;       // ordered spot colourant names (escaped)
  // Per-spot Separation facts, keyed by unescaped spot name (from
  // `/Attributes /Colorants`), for `/Colorants` emission and process conversion.
  std::map<std::string, ColorSpaceInfo> spot_colorants;
  // DeviceN tint-transform function object id (retained for completeness).
  int devicen_fn_oid = -1;
};

bool ParseDoubleStrict(std::string_view tok, double* out);

/// Result of a content-stream rewrite attempt.
struct RewriteResult {
  std::string content;
  int transparent_fills = 0;  // fills composited with a non-opaque alpha
  bool unsupported = false;
  bool has_nonconstant = false;  // sh / Do / BT present (needs the rasterizer)
};

/// Rewrites one content stream, compositing tracked constant-fill/stroke alpha.
/// `name_to_state` maps an ExtGState resource name (no slash) to its facts.
RewriteResult RewriteStream(
    std::string_view content,
    const std::map<std::string, ExtGState>& name_to_state,
    const std::map<std::string, ColorSpaceInfo>& name_to_cs) {
  const std::vector<std::string> tokens = Tokenize(content);
  std::vector<std::string> out;
  std::vector<std::string> operands;
  struct AlphaState {
    double fill_alpha = 1.0;
    double stroke_alpha = 1.0;
    bool has_blend = false;
    std::string fill_cs_name = "DeviceRGB";
    std::string stroke_cs_name = "DeviceRGB";
  };
  AlphaState cur;
  std::vector<AlphaState> gs_stack;
  RewriteResult result;

  auto flush = [&](std::string_view op) {
    out.insert(out.end(), operands.begin(), operands.end());
    out.emplace_back(op);
    operands.clear();
  };

  for (const std::string& tok : tokens) {
    if (IsNumber(tok) ||
        (!tok.empty() &&
         (tok[0] == '/' || tok[0] == '(' || tok[0] == '<' || tok[0] == '['))) {
      operands.push_back(tok);
      continue;
    }
    if (tok == "q") {
      gs_stack.push_back(cur);
      flush("q");
      continue;
    }
    if (tok == "Q") {
      if (!gs_stack.empty()) {
        cur = gs_stack.back();
        gs_stack.pop_back();
      }
      flush("Q");
      continue;
    }
    if (tok == "sh" || tok == "Do") {
      result.has_nonconstant = true;
    }
    if (tok == "gs") {
      // ISO 32000-1 §8.4.5: ExtGState only updates keys explicitly present;
      // omitted keys preserve the current graphics state.
      if (!operands.empty() && !operands.back().empty() &&
          operands.back()[0] == '/') {
        const std::string name =
            UnescapePdfName(operands.back().substr(1));
        const auto it = name_to_state.find(name);
        if (it != name_to_state.end()) {
          const ExtGState& gs = it->second;
          // ISO 32000-1 §8.4.5: omitted keys preserve the current graphics
          // state. Track non-normal blend across separate ExtGState calls so
          // /GS1 gs (/BM) + /GS2 gs (/ca) is not missed by a per-dictionary
          // check.
          if (gs.has_bm) cur.has_blend = gs.has_blend;
          if (gs.has_ca) {
            cur.fill_alpha =
                (gs.ca < 1.0 && !RoundsToOpaque(gs.ca)) ? gs.ca : 1.0;
          }
          if (gs.has_CA) {
            cur.stroke_alpha =
                (gs.CA < 1.0 && !RoundsToOpaque(gs.CA)) ? gs.CA : 1.0;
          }
          // Non-normal blend mode combined with alpha requires full
          // compositing, which this constant-alpha vector baker cannot do:
          // route the page to rasterization instead of silently dropping alpha.
          if (cur.has_blend &&
              (cur.fill_alpha < 1.0 - 1e-6 || cur.stroke_alpha < 1.0 - 1e-6)) {
            result.unsupported = true;
            return result;
          }
        }
      }
      flush("gs");
      continue;
    }
    if (tok == "cs" || tok == "CS") {
      std::string& selected = tok == "cs" ? cur.fill_cs_name : cur.stroke_cs_name;
      selected = operands.size() == 1 && operands.front().starts_with('/')
                   ? UnescapePdfName(operands.front().substr(1)) : "";
      flush(tok);
      continue;
    }

    // A paint operator executed while a non-normal blend mode is active must
    // go through the full rasterizing/compositing path, not the constant-alpha
    // vector baker.
    if (cur.has_blend &&
        (tok == "f" || tok == "F" || tok == "f*" || tok == "B" ||
         tok == "B*" || tok == "b" || tok == "b*" || tok == "S" ||
         tok == "s" || tok == "sh" || tok == "Do" || tok == "Tj" ||
         tok == "TJ" || tok == "'" || tok == "\"")) {
      result.unsupported = true;
      return result;
    }

    const bool fill_device = tok == "rg" || tok == "g" || tok == "k";
    const bool stroke_device = tok == "RG" || tok == "G" || tok == "K";
    const bool fill_named = tok == "sc" || tok == "scn";
    const bool stroke_named = tok == "SC" || tok == "SCN";
    if (fill_device || stroke_device || fill_named || stroke_named) {
      const bool stroke = stroke_device || stroke_named;
      const double alpha = stroke ? cur.stroke_alpha : cur.fill_alpha;
      std::string& name = stroke ? cur.stroke_cs_name : cur.fill_cs_name;
      if (fill_device || stroke_device) {
        name = (tok == "k" || tok == "K") ? "DeviceCMYK"
               : (tok == "g" || tok == "G") ? "DeviceGray" : "DeviceRGB";
      }
      if (alpha < 1.0) {
        size_t channels = 0;
        bool additive = false;
        if (name == "DeviceCMYK") {
          channels = 4;
        } else if (name == "DeviceGray" || name == "DeviceRGB") {
          channels = name == "DeviceGray" ? 1 : 3;
          additive = true;
        } else if (const auto it = name_to_cs.find(name); it != name_to_cs.end() &&
                   !it->second.is_indexed) {
          const ColorSpaceInfo& info = it->second;
          switch (info.space) {
            case Space::kDeviceN:
              channels = info.is_devicen ? info.colorant_names.size() : 1;
              break;
            case Space::kCMYK:
              channels = 4;
              break;
            case Space::kGray:
              channels = 1;
              additive = true;
              break;
            case Space::kRGB:
              channels = 3;
              additive = true;
              break;
          }
        }
        if (channels == 0 || channels != operands.size()) {
          result.unsupported = true;
          return result;
        }
        for (std::string& operand : operands) {
          double value = 0.0;
          if (!ParseDoubleStrict(operand, &value)) {
            result.unsupported = true;
            return result;
          }
          operand = Fmt(value * alpha + (additive ? 1.0 - alpha : 0.0));
        }
        ++result.transparent_fills;
      }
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

bool ParseDoubleStrict(std::string_view tok, double* out);
Obj* FindObj(std::vector<Obj>* objs, int oid);
bool ParseType2FunctionDict(std::string_view fn_dict, std::vector<Obj>* objs,
                            int n_out, std::vector<double>* c0,
                            std::vector<double>* c1, double* n);

bool ParseTopLevelNumberArray(std::string_view dict, std::string_view key,
                              std::vector<Obj>* objs, int default_len,
                              double default_val, std::vector<double>* out);

double SafeClamp(double value, double lo, double hi) {
  if (lo > hi) std::swap(lo, hi);
  return std::isfinite(value) ? std::clamp(value, lo, hi) : lo;
}

/// Evaluates a tiny subset of PDF Type 4 PostScript calculator functions
/// (ISO 32000-1 §7.10.5) for a single tint input `t` in [0, 1].
bool EvalType4Tint(std::string_view code, double t, int n_out,
                   std::vector<double>* out,
                   const std::vector<double>* domain = nullptr,
                   const std::vector<double>* range = nullptr) {
  if (n_out <= 0 || !std::isfinite(t)) return false;
  if (domain != nullptr && domain->size() < 2) return false;
  const double input = domain == nullptr ? t : SafeClamp(t, (*domain)[0], (*domain)[1]);
  const size_t start = SkipPdfSpacesAndComments(code, 0);
  if (start >= code.size() || code[start] != '{') return false;
  const size_t end = code.find_last_not_of(" \t\r\n\f");
  if (end <= start || code[end] != '}') return false;
  code = code.substr(start + 1, end - start - 1);
  std::vector<double> st{input};
  size_t i = 0;
  auto pop = [&](double* v) -> bool {
    if (st.empty()) return false;
    *v = st.back();
    st.pop_back();
    return true;
  };
  while (i < code.size()) {
    while (i < code.size() &&
           IsPdfSpace(static_cast<unsigned char>(code[i]))) {
      ++i;
    }
    if (i >= code.size()) break;
    if (code[i] == '%') {
      while (i < code.size() && code[i] != '\n' && code[i] != '\r') ++i;
      continue;
    }
    if (code[i] == '{' || code[i] == '}') return false;
    const size_t s = i;
    while (i < code.size() &&
           !IsPdfSpace(static_cast<unsigned char>(code[i])) &&
           code[i] != '{' && code[i] != '}' && code[i] != '%') {
      ++i;
    }
    const std::string tok(code.substr(s, i - s));
    char* endp = nullptr;
    const double num = std::strtod(tok.c_str(), &endp);
    if (endp != tok.c_str() && *endp == '\0') {
      if (!std::isfinite(num)) return false;
      st.push_back(num);
      continue;
    }
    if (tok == "dup") {
      if (st.empty()) return false;
      st.push_back(st.back());
    } else if (tok == "pop") {
      double tmp = 0.0;
      if (!pop(&tmp)) return false;
    } else if (tok == "exch") {
      if (st.size() < 2) return false;
      std::swap(st[st.size() - 1], st[st.size() - 2]);
    } else if (tok == "add" || tok == "sub" || tok == "mul" || tok == "div" ||
               tok == "min" || tok == "max") {
      double b = 0.0, a = 0.0;
      if (!pop(&b) || !pop(&a)) return false;
      if (tok == "add") st.push_back(a + b);
      else if (tok == "sub") st.push_back(a - b);
      else if (tok == "mul") st.push_back(a * b);
      else if (tok == "div") {
        if (b == 0.0) return false;
        st.push_back(a / b);
      } else if (tok == "min") st.push_back(std::min(a, b));
      else st.push_back(std::max(a, b));
      if (!std::isfinite(st.back())) return false;
    } else if (tok == "abs") {
      double a = 0.0;
      if (!pop(&a)) return false;
      st.push_back(std::fabs(a));
    } else if (tok == "neg") {
      double a = 0.0;
      if (!pop(&a)) return false;
      st.push_back(-a);
    } else if (tok == "cvr") {
      // Already represented as double.
    } else if (tok == "cvi") {
      double a = 0.0;
      if (!pop(&a)) return false;
      const double integer = std::trunc(a);
      if (integer < INT32_MIN || integer > INT32_MAX) return false;
      st.push_back(integer);
    } else if (tok == "index") {
      double n = 0.0;
      if (!pop(&n)) return false;
      if (!std::isfinite(n) || n < 0.0 || n >= st.size() || n != std::trunc(n)) return false;
      st.push_back(st[st.size() - 1 - static_cast<size_t>(n)]);
    } else if (tok == "roll") {
      double j = 0.0, n = 0.0;
      if (!pop(&j) || !pop(&n)) return false;
      if (!std::isfinite(n) || n < 0.0 || n > st.size() || n != std::trunc(n) ||
          !std::isfinite(j) || j < INT32_MIN || j > INT32_MAX || j != std::trunc(j)) return false;
      if (n > 0) {
        const auto count = static_cast<ptrdiff_t>(n);
        auto shift = static_cast<ptrdiff_t>(std::fmod(j, n));
        if (shift < 0) shift += count;
        std::rotate(st.end() - count, st.end() - shift, st.end());
      }
    } else {
      return false;
    }
  }
  if (st.size() < static_cast<size_t>(n_out)) return false;
  out->assign(st.end() - n_out, st.end());
  if (range != nullptr &&
      range->size() >= static_cast<size_t>(n_out) * 2) {
    for (int i = 0; i < n_out; ++i) {
      (*out)[i] = SafeClamp((*out)[i], (*range)[i * 2], (*range)[i * 2 + 1]);
    }
  } else {
    for (double& v : *out) {
      v = std::clamp(v, 0.0, 1.0);
    }
  }
  return true;
}

/// Evaluates a one-dimensional, linearly interpolated PDF sampled function.
bool EvalType0Tint(const Obj& fn, double t, int n_out,
                   std::vector<double>* out, std::vector<Obj>* objs = nullptr) {
  if (n_out <= 0 || !std::isfinite(t)) return false;
  size_t start = 0, end = 0;
  double order = 1.0, bps = 0.0;
  if (FindTopLevelDictValue(fn.dict, "/Order", &start, &end) &&
      (!TopLevelDictNumber(fn.dict, "/Order", &order) || order != 1.0)) return false;
  if (!TopLevelDictNumber(fn.dict, "/BitsPerSample", &bps) || (bps != 8.0 && bps != 16.0)) {
    return false;
  }
  const auto read_array = [&](std::string_view key, std::vector<double>* values) {
    return ParseTopLevelNumberArray(fn.dict, key, objs, 0, 0.0, values);
  };
  const size_t channels = static_cast<size_t>(n_out);
  std::vector<double> sizes, domain, range, decode, encode;
  if (!read_array("/Size", &sizes) || sizes.size() != 1 ||
      sizes[0] < 1.0 || sizes[0] > 65536.0 || sizes[0] != std::trunc(sizes[0]) ||
      !read_array("/Domain", &domain) || domain.size() != 2 ||
      !read_array("/Range", &range) || range.size() != channels * 2 ||
      !read_array("/Decode", &decode) ||
      !read_array("/Encode", &encode)) return false;
  if (decode.empty()) decode = range;
  if (decode.size() != range.size()) return false;

  const size_t n_samples = static_cast<size_t>(sizes[0]);
  const size_t bytes_per_sample = bps == 16.0 ? 2 : 1;
  if (n_samples > (std::numeric_limits<size_t>::max() / bytes_per_sample) / channels) return false;
  std::string raw;
  if (!DecodeStream(fn, &raw) || raw.size() < n_samples * channels * bytes_per_sample) return false;

  const double max_index = static_cast<double>(n_samples - 1);
  if (encode.empty()) encode = {0.0, max_index};
  if (encode.size() != 2) return false;
  if (domain[0] > domain[1]) std::swap(domain[0], domain[1]);
  const double span = domain[1] - domain[0];
  if (!std::isfinite(span)) return false;
  const double unit = span == 0.0 ? 0.0 : (SafeClamp(t, domain[0], domain[1]) - domain[0]) / span;
  const double encoded = std::lerp(encode[0], encode[1], unit);
  if (!std::isfinite(encoded)) return false;
  const double sample_index = SafeClamp(encoded, 0.0, max_index);
  const size_t i0 = static_cast<size_t>(sample_index);
  const size_t i1 = std::min(i0 + 1, n_samples - 1);
  const double fraction = sample_index - static_cast<double>(i0);
  const double max_sample = bytes_per_sample == 2 ? 65535.0 : 255.0;

  const auto sample = [&](size_t index, size_t channel) {
    const size_t offset = (index * channels + channel) * bytes_per_sample;
    unsigned int value = static_cast<unsigned char>(raw[offset]);
    if (bytes_per_sample == 2) {
      value = (value << 8) | static_cast<unsigned char>(raw[offset + 1]);
    }
    return value / max_sample;
  };
  out->resize(channels);
  for (size_t channel = 0; channel < channels; ++channel) {
    const double value = std::lerp(sample(i0, channel), sample(i1, channel), fraction);
    const double decoded = std::lerp(decode[channel * 2], decode[channel * 2 + 1], value);
    if (!std::isfinite(decoded)) return false;
    (*out)[channel] = SafeClamp(decoded, range[channel * 2], range[channel * 2 + 1]);
  }
  return true;
}

bool EvalFunctionDict(std::string_view dict, const Obj* stream_obj,
                      std::vector<Obj>* objs, double t, int n_out,
                      std::vector<double>* out, int depth) {
  if (depth > 8 || n_out <= 0 || !std::isfinite(t)) return false;
  double ftype = -1.0;
  if (!TopLevelDictNumber(dict, "/FunctionType", &ftype)) return false;
  if (ftype == 0.0) {
    return stream_obj != nullptr && stream_obj->is_stream &&
           EvalType0Tint(*stream_obj, t, n_out, out, objs);
  }
  const auto read_array = [&](std::string_view key, std::vector<double>* values) {
    return ParseTopLevelNumberArray(dict, key, objs, 0, 0.0, values);
  };
  std::vector<double> domain, range;
  if (!read_array("/Domain", &domain) || domain.size() != 2 ||
      !read_array("/Range", &range) ||
      (!range.empty() && range.size() != static_cast<size_t>(n_out) * 2)) return false;

  if (ftype == 2.0) {
    std::vector<double> c0, c1;
    double exponent = 0.0;
    if (!ParseType2FunctionDict(dict, objs, n_out, &c0, &c1, &exponent)) return false;
    const double factor = std::pow(SafeClamp(t, domain[0], domain[1]), exponent);
    if (!std::isfinite(factor)) return false;
    out->resize(c0.size());
    for (size_t i = 0; i < c0.size(); ++i) {
      (*out)[i] = std::lerp(c0[i], c1[i], factor);
    }
  } else if (ftype == 3.0) {
    size_t start = 0, end = 0;
    std::vector<double> bounds, encode;
    if (!FindTopLevelDictValue(dict, "/Functions", &start, &end) ||
        !read_array("/Bounds", &bounds) || !read_array("/Encode", &encode)) return false;
    std::string_view functions = dict.substr(start, end - start);
    if (const int oid = ParseRefToken(functions); oid > 0) {
      const Obj* obj = objs == nullptr ? nullptr : FindObj(objs, oid);
      if (obj == nullptr) return false;
      functions = obj->dict;
    }
    if (functions.substr(SkipPdfSpacesAndComments(functions, 0), 1) != "[") return false;
    std::vector<std::string_view> children;
    if (!VisitContainerValues(functions, [&](std::string_view child) {
          children.push_back(child);
          return true;
        }) || children.empty() || bounds.size() != children.size() - 1 ||
        encode.size() != children.size() * 2 || !std::is_sorted(bounds.begin(), bounds.end())) {
      return false;
    }
    if (domain[0] > domain[1]) std::swap(domain[0], domain[1]);
    if (!bounds.empty() && (bounds.front() < domain[0] || bounds.back() > domain[1])) return false;
    const double x = SafeClamp(t, domain[0], domain[1]);
    const size_t index = std::upper_bound(bounds.begin(), bounds.end(), x) - bounds.begin();
    const double lo = index == 0 ? domain[0] : bounds[index - 1];
    const double hi = index == bounds.size() ? domain[1] : bounds[index];
    const double span = hi - lo;
    if (!std::isfinite(span)) return false;
    const double unit = span == 0.0 ? 0.0 : (x - lo) / span;
    const double u = std::lerp(encode[index * 2], encode[index * 2 + 1], unit);
    std::string_view child = children[index];
    const Obj* child_obj = nullptr;
    if (const int oid = ParseRefToken(child); oid > 0) {
      if (objs == nullptr || (child_obj = FindObj(objs, oid)) == nullptr) return false;
      child = child_obj->dict;
    } else if (child.substr(0, 2) != "<<") {
      return false;
    }
    if (!EvalFunctionDict(child, child_obj, objs, u, n_out, out, depth + 1)) return false;
  } else if (ftype == 4.0) {
    std::string code;
    return stream_obj != nullptr && stream_obj->is_stream && !range.empty() &&
           DecodeStream(*stream_obj, &code) && EvalType4Tint(code, t, n_out, out, &domain, &range);
  } else {
    return false;
  }

  for (size_t i = 0; i < out->size(); ++i) {
    if (!std::isfinite((*out)[i])) return false;
    if (!range.empty()) (*out)[i] = SafeClamp((*out)[i], range[i * 2], range[i * 2 + 1]);
  }
  return true;
}

bool EvalFunctionByOid(int fn_oid, std::vector<Obj>* objs, double t, int n_out,
                       std::vector<double>* out) {
  const Obj* fn = objs == nullptr ? nullptr : FindObj(objs, fn_oid);
  return fn != nullptr && EvalFunctionDict(fn->dict, fn, objs, t, n_out, out, 0);
}

/// Parses a `/DeviceN` (or `/NChannel`) colour-space array into `info`'s
/// N-channel model: the ordered colourant names, the process/spot
/// classification (by `/Process /Components` or canonical CMYK names), the
/// per-spot Separation facts from `/Attributes /Colorants`, and the tint
/// function reference. Returns false when the array cannot be framed.
bool ReadColorSpaceNameToken(std::string_view text, size_t* io_pos,
                             std::string* name);
bool ReadLeadingColorSpaceName(std::string_view body, std::string* name,
                               size_t* out_end_pos = nullptr);
bool ParseSeparation(const std::string& dict, std::vector<Obj>* objs,
                     Space* alt, std::vector<double>* c0,
                     std::vector<double>* c1, double* n, int* out_fn_oid);

bool ParseDeviceNColorSpace(const std::string& dict, std::vector<Obj>* objs,
                            ColorSpaceInfo* info) {
  size_t start = 0;
  SkipSpaces(dict, &start);
  if (start >= dict.size() || dict[start] != '[') return false;
  size_t dn_end = start + 1;
  std::string dn_name;
  if (!ReadColorSpaceNameToken(dict, &dn_end, &dn_name) ||
      dn_name != "DeviceN") {
    return false;
  }

  auto resolve_value = [&](const std::string& src, size_t vs,
                           size_t ve) -> std::string {
    std::string value = src.substr(vs, ve - vs);
    for (int depth = 0; depth < 8; ++depth) {
      const int oid = ParseRefToken(value);
      if (oid < 0) break;
      const Obj* found = nullptr;
      for (const Obj& o : *objs) {
        if (o.oid == oid) {
          found = &o;
          break;
        }
      }
      if (found == nullptr) break;
      value = found->dict;
    }
    return value;
  };

  auto parse_name_array = [&](const std::string& src, size_t arr_start,
                              std::vector<std::string>* names) -> size_t {
    names->clear();
    const size_t arr_end = SkipPdfValue(src, arr_start);
    size_t p = arr_start + 1;
    while (p < arr_end) {
      SkipSpaces(src, &p);
      if (p >= arr_end || src[p] == ']') break;
      if (src[p] != '/') return 0;
      const size_t ns = p + 1;
      size_t ne = ns;
      while (ne < src.size() &&
             !IsPdfBoundary(static_cast<unsigned char>(src[ne]))) {
        ++ne;
      }
      names->push_back(src.substr(ns, ne - ns));
      p = ne;
    }
    return arr_end;
  };

  size_t pos = dn_end;
  SkipSpaces(dict, &pos);
  const size_t names_val_end = SkipPdfValue(dict, pos);
  if (names_val_end <= pos) return false;
  const std::string names_src = resolve_value(dict, pos, names_val_end);
  size_t names_arr = SkipPdfSpacesAndComments(names_src, 0);
  if (names_arr >= names_src.size() || names_src[names_arr] != '[') {
    return false;
  }
  std::vector<std::string> colorant_names;
  const size_t names_end =
      parse_name_array(names_src, names_arr, &colorant_names);
  if (names_end == 0 || colorant_names.empty()) return false;
  // ISO 32000-1 §8.6.6.5: no two names in `names` shall be the same, except
  // `/None` (which may repeat and marks no plate). Reject duplicates so a
  // tint transform cannot silently mismatch/duplicate spot channels.
  std::set<std::string> seen_colorants;
  for (const std::string& cn : colorant_names) {
    const std::string un = UnescapePdfName(cn);
    if (un == "None") continue;
    if (!seen_colorants.insert(un).second) return false;
  }
  pos = names_val_end;

  // Alternate colour space follows the names array. It may be a named device
  // space (`/DeviceCMYK`) or an array (`[/Lab <<...>>]`, `[/ICCBased ...]`).
  // The array alternate is normalized later by NormalizePdfx1aColorSpaces;
  // accepting it here lets duplicate colorant validation run on valid input.
  SkipSpaces(dict, &pos);
  std::string alt_name;
  if (pos < dict.size() && dict[pos] == '/') {
    const size_t as = pos + 1;
    size_t ae = as;
    while (ae < dict.size() &&
           !IsPdfBoundary(static_cast<unsigned char>(dict[ae]))) {
      ++ae;
    }
    alt_name = UnescapePdfName(
        std::string_view(dict).substr(as, ae - as));
    pos = ae;
  } else if (pos < dict.size() && dict[pos] == '[') {
    const size_t ae = SkipPdfValue(dict, pos);
    if (ae <= pos) return false;
    const std::string alt_expr = dict.substr(pos, ae - pos);
    ReadLeadingColorSpaceName(alt_expr, &alt_name);
    pos = ae;
  } else {
    return false;
  }
  info->alt_space = Space::kCMYK;
  if (alt_name == "DeviceGray") info->alt_space = Space::kGray;
  else if (alt_name == "DeviceRGB" || alt_name == "Lab" ||
           alt_name == "CalRGB" || alt_name == "ICCBased") {
    info->alt_space = Space::kRGB;
  }

  // Tint function reference (optional; process conversion is done by the
  // rasterizer, so this is only retained for completeness).
  SkipSpaces(dict, &pos);
  const size_t fs = pos;
  const size_t fe = SkipPdfValue(dict, pos);
  if (fe > fs) {
    const int fn_oid = ParseRefToken(std::string_view(dict).substr(fs, fe - fs));
    if (fn_oid >= 0) info->devicen_fn_oid = fn_oid;
    pos = fe;
  }

  // Attributes dictionary: the 5th element of the `/DeviceN` array, either an
  // inline `<< ... >>` dict or an indirect reference (possibly chained).
  SkipSpaces(dict, &pos);
  const size_t attrs_end = SkipPdfValue(dict, pos);
  const std::string attrs =
      attrs_end > pos ? resolve_value(dict, pos, attrs_end) : std::string();

  std::string subtype;
  if (TopLevelDictName(attrs, "/Subtype", &subtype) &&
      subtype == "NChannel") {
    info->is_nchannel = true;
  }

  // `/Process /Components` names the process colourants and their order.
  std::vector<std::string> process_components;
  size_t pvs = 0, pve = 0;
  if (FindTopLevelDictValue(attrs, "/Process", &pvs, &pve)) {
    const std::string process_dict = resolve_value(attrs, pvs, pve);
    size_t cvs = 0, cve = 0;
    if (FindTopLevelDictValue(process_dict, "/Components", &cvs, &cve)) {
      const std::string comp_value = resolve_value(process_dict, cvs, cve);
      const size_t comp_arr = SkipPdfSpacesAndComments(comp_value, 0);
      if (comp_arr < comp_value.size() && comp_value[comp_arr] == '[') {
        parse_name_array(comp_value, comp_arr, &process_components);
      }
    }
  }

  auto canonical_cmyk = [](const std::string& unescaped) -> int {
    if (unescaped == "Cyan") return 0;
    if (unescaped == "Magenta") return 1;
    if (unescaped == "Yellow") return 2;
    if (unescaped == "Black") return 3;
    return -1;
  };

  bool any_process = false;
  for (const std::string& cn : colorant_names) {
    const std::string un = UnescapePdfName(cn);
    bool listed_as_process = false;
    for (const std::string& pc : process_components) {
      if (UnescapePdfName(pc) == un) {
        listed_as_process = true;
        break;
      }
    }
    const int ci = canonical_cmyk(un);
    if (ci >= 0 && ci < 4 &&
        (process_components.empty() || listed_as_process)) {
      info->colorant_is_process.push_back(true);
      info->colorant_cmyk_index.push_back(ci);
      any_process = true;
    } else {
      info->colorant_is_process.push_back(false);
      info->colorant_cmyk_index.push_back(-1);
      info->spot_names.push_back(cn);
    }
    info->colorant_names.push_back(cn);
  }
  info->has_process = any_process;

  // Per-spot Separation definitions from `/Attributes /Colorants`.
  size_t col_vs = 0, col_ve = 0;
  if (FindTopLevelDictValue(attrs, "/Colorants", &col_vs, &col_ve)) {
    const std::string col = resolve_value(attrs, col_vs, col_ve);
    size_t cp = SkipPdfSpacesAndComments(col, 0);
    if (cp + 1 < col.size() && col[cp] == '<' && col[cp + 1] == '<') {
      cp += 2;
    }
    while (cp < col.size()) {
      cp = SkipPdfSpacesAndComments(col, cp);
      if (cp >= col.size()) break;
      if (cp + 1 < col.size() && col[cp] == '>' && col[cp + 1] == '>') break;
      if (col[cp] != '/') {
        const size_t next = SkipPdfValue(col, cp);
        if (next <= cp) break;
        cp = next;
        continue;
      }
      const size_t ns = cp + 1;
      size_t ne = ns;
      while (ne < col.size() &&
             !IsPdfBoundary(static_cast<unsigned char>(col[ne]))) {
        ++ne;
      }
      const std::string spot_name(col.substr(ns, ne - ns));
      const size_t vs = SkipPdfSpacesAndComments(col, ne);
      if (vs >= col.size()) break;
      const size_t ve = SkipPdfValue(col, vs);
      if (ve <= vs) break;
      const std::string sep_def = resolve_value(col, vs, ve);
      const std::string un = UnescapePdfName(spot_name);
      ColorSpaceInfo spot_info;
      spot_info.space = Space::kDeviceN;
      spot_info.spot_name = un;
      spot_info.alt_space = Space::kCMYK;
      ParseSeparation(sep_def, objs, &spot_info.alt_space, &spot_info.tint_c0,
                      &spot_info.tint_c1, &spot_info.tint_n,
                      &spot_info.sep_fn_oid);
      info->spot_colorants[un] = std::move(spot_info);
      cp = ve;
    }
  }

  info->is_devicen = true;
  info->space = Space::kDeviceN;
  return true;
}

/// Offsets of the elements of a `[ /Separation name alt tint ]` array.
struct SeparationElements {
  size_t array_start = 0;
  size_t array_end = 0;
  size_t name_start = 0;
  size_t name_end = 0;
  size_t alt_start = 0;
  size_t alt_end = 0;
  size_t fn_start = 0;
  size_t fn_end = 0;
};

/// Reads a PDF name token (`/Name`) after whitespace/comments.
///
/// @param text PDF text.
/// @param io_pos Start offset, advanced past the name on success.
/// @param name Receives the name without the leading slash.
/// @returns True when a non-empty name token was read.
bool ReadColorSpaceNameToken(std::string_view text, size_t* io_pos,
                             std::string* name);

/// Parses the array syntax of a Separation color space with PDF token
/// boundaries, allowing whitespace/comments around every element.
///
/// @param dict PDF array text.
/// @param out  Receives element offsets when non-null.
/// @returns True when `dict` is a well-formed Separation array.
bool ParseSeparationElements(const std::string& dict, SeparationElements* out) {
  const size_t start = SkipPdfSpacesAndComments(dict, 0);
  if (start >= dict.size() || dict[start] != '[') return false;
  const size_t end = SkipPdfValue(dict, start);
  if (end <= start) return false;
  size_t pos = start + 1;
  std::string header_name;
  if (!ReadColorSpaceNameToken(dict, &pos, &header_name) ||
      header_name != "Separation") {
    return false;
  }
  pos = SkipPdfSpacesAndComments(dict, pos);
  if (pos >= end || dict[pos] != '/') return false;
  const size_t name_start = pos;
  const size_t name_end = SkipPdfValue(dict, pos);
  if (name_end <= name_start || name_end > end) return false;
  pos = SkipPdfSpacesAndComments(dict, name_end);
  if (pos >= end) return false;
  const size_t alt_start = pos;
  const size_t alt_end = SkipPdfValue(dict, pos);
  if (alt_end <= alt_start || alt_end > end) return false;
  pos = SkipPdfSpacesAndComments(dict, alt_end);
  if (pos >= end) return false;
  const size_t fn_start = pos;
  const size_t fn_end = SkipPdfValue(dict, pos);
  if (fn_end <= fn_start || fn_end > end) return false;
  if (out != nullptr) {
    out->array_start = start;
    out->array_end = end;
    out->name_start = name_start;
    out->name_end = name_end;
    out->alt_start = alt_start;
    out->alt_end = alt_end;
    out->fn_start = fn_start;
    out->fn_end = fn_end;
  }
  return true;
}

/// Reads a PDF name token (`/Name`) after whitespace/comments.
///
/// @param text PDF text.
/// @param io_pos Start offset, advanced past the name on success.
/// @param name Receives the name without the leading slash.
/// @returns True when a non-empty name token was read.
bool ReadColorSpaceNameToken(std::string_view text, size_t* io_pos,
                             std::string* name) {
  const size_t pos = SkipPdfSpacesAndComments(text, *io_pos);
  if (pos >= text.size() || text[pos] != '/') return false;
  size_t end = pos + 1;
  while (end < text.size() &&
         !IsPdfBoundary(static_cast<unsigned char>(text[end]))) {
    ++end;
  }
  if (end == pos + 1) return false;
  const std::string raw_name = std::string(text.substr(pos + 1, end - pos - 1));
  *name = UnescapePdfName(raw_name);
  *io_pos = end;
  return true;
}

/// Reads the leading color-space keyword from `[ /Name ...]` or `/Name`.
/// When `out_end_pos` is non-null, receives the offset just past the name token.
bool ReadLeadingColorSpaceName(std::string_view body, std::string* name,
                               size_t* out_end_pos) {
  size_t p = SkipPdfSpacesAndComments(body, 0);
  if (p < body.size() && body[p] == '[') {
    p += 1;
  }
  if (!ReadColorSpaceNameToken(body, &p, name)) return false;
  if (out_end_pos != nullptr) *out_end_pos = p;
  return true;
}

/// Color spaces PDF/X-1a:2001 forbids outside Separation/DeviceN alternates.
bool IsForbiddenStandaloneColorSpaceName(std::string_view name) {
  return name == "DeviceRGB" || name == "RGB" || name == "Lab" ||
         name == "CalRGB" || name == "CalGray" ||
         name == "ICCBased";
}

/// Parses a strict finite numeric token (no trailing non-numeric bytes).
bool ParseDoubleStrict(std::string_view tok, double* out) {
  size_t b = 0;
  size_t e = tok.size();
  while (b < e && IsPdfSpace(static_cast<unsigned char>(tok[b]))) ++b;
  while (e > b && IsPdfSpace(static_cast<unsigned char>(tok[e - 1]))) --e;
  if (b >= e) return false;
  const std::string tmp(tok.substr(b, e - b));
  char* end = nullptr;
  const double v = std::strtod(tmp.c_str(), &end);
  if (end == tmp.c_str() || end != tmp.c_str() + tmp.size()) return false;
  if (!std::isfinite(v)) return false;
  *out = v;
  return true;
}

Obj* FindObj(std::vector<Obj>* objs, int oid);

/// Reads a top-level numeric array entry `/key [a b ...]` from a dictionary,
/// dereferencing an indirect array reference up to 8 hops.
/// When the key is absent, assigns `default_len` copies of `default_val`.
bool ParseTopLevelNumberArray(std::string_view dict, std::string_view key,
                              std::vector<Obj>* objs, int default_len,
                              double default_val, std::vector<double>* out) {
  size_t vs = 0, ve = 0;
  if (!FindTopLevelDictValue(dict, key, &vs, &ve)) {
    out->assign(static_cast<size_t>(std::max(0, default_len)), default_val);
    return true;
  }
  std::string_view val = dict.substr(vs, ve - vs);
  for (int depth = 0; depth < 8; ++depth) {
    const size_t p0 = SkipPdfSpacesAndComments(val, 0);
    if (p0 >= val.size() ||
        !std::isdigit(static_cast<unsigned char>(val[p0]))) {
      break;
    }
    const int oid = ParseRefToken(val.substr(p0));
    if (oid < 0 || objs == nullptr) return false;
    const Obj* target = FindObj(objs, oid);
    if (target == nullptr) return false;
    val = target->dict;
  }
  const size_t p = SkipPdfSpacesAndComments(val, 0);
  if (p >= val.size() || val[p] != '[') return false;
  const size_t end = SkipPdfValue(val, p);
  if (end <= p + 1 || val[end - 1] != ']') return false;
  out->clear();
  size_t cur = p + 1;
  while (cur < end - 1) {
    cur = SkipPdfSpacesAndComments(val, cur);
    if (cur >= end - 1) break;
    const size_t tok_end = SkipPdfValue(val, cur);
    if (tok_end <= cur) return false;
    double num = 0.0;
    if (!ParseDoubleStrict(val.substr(cur, tok_end - cur), &num)) return false;
    out->push_back(num);
    cur = tok_end;
  }
  return true;
}

/// Parses Type 2 function endpoints/exponent from a function dictionary.
/// `/N` is required; `/C0` and `/C1` default to `n_out` zeros/ones per
/// ISO 32000-1 Table 41.
bool ParseType2FunctionDict(std::string_view fn_dict, std::vector<Obj>* objs,
                            int n_out, std::vector<double>* c0,
                            std::vector<double>* c1, double* n) {
  std::vector<double> v0, v1;
  if (!ParseTopLevelNumberArray(fn_dict, "/C0", objs, n_out, 0.0, &v0) ||
      !ParseTopLevelNumberArray(fn_dict, "/C1", objs, n_out, 1.0, &v1)) {
    return false;
  }
  if (v0.size() != v1.size()) return false;
  if (n_out > 0 && v0.size() != static_cast<size_t>(n_out)) return false;
  double nn = 1.0;
  if (!TopLevelDictNumber(fn_dict, "/N", &nn)) return false;
  if (!std::isfinite(nn) || nn <= 0.0) return false;
  *c0 = std::move(v0);
  *c1 = std::move(v1);
  *n = nn;
  return true;
}

/// Resolves a tint function's endpoints and exponent from an inline Type 2
/// dictionary or an indirect function object.
///
/// @param fn_slice Tint function PDF value.
/// @param objs     Document objects for indirect functions.
/// @param n_out    Alternate colorant count used for function evaluation.
/// @param c0       Receives tint value at 0.
/// @param c1       Receives tint value at 1.
/// @param n        Receives Type 2 exponent (1 for other types).
/// @param out_fn_oid Receives indirect object number, or -1 for inline.
/// @param out_is_exact_type2 Receives true only for exact Type 2 functions.
/// @returns True when the tint function could be resolved.
bool ParseSeparationTint(std::string_view fn_slice, std::vector<Obj>* objs,
                         int n_out, std::vector<double>* c0,
                         std::vector<double>* c1, double* n,
                         int* out_fn_oid,
                         bool* out_is_exact_type2 = nullptr) {
  if (out_is_exact_type2 != nullptr) *out_is_exact_type2 = false;
  const size_t fp = SkipPdfSpacesAndComments(fn_slice, 0);
  if (fp >= fn_slice.size()) return false;
  if (fp + 1 < fn_slice.size() && fn_slice[fp] == '<' &&
      fn_slice[fp + 1] == '<') {
    const size_t fe = SkipPdfValue(fn_slice, fp);
    if (fe <= fp) return false;
    const std::string fn_dict(fn_slice.substr(fp, fe - fp));
    double ftype = -1.0;
    if (TopLevelDictNumber(fn_dict, "/FunctionType", &ftype) && ftype == 2.0) {
      std::vector<double> v0, v1;
      double nn = 1.0;
      if (!ParseType2FunctionDict(fn_dict, objs, n_out, &v0, &v1, &nn)) {
        return false;
      }
      *c0 = std::move(v0);
      *c1 = std::move(v1);
      *n = nn;
      if (out_fn_oid != nullptr) *out_fn_oid = -1;
      if (out_is_exact_type2 != nullptr) *out_is_exact_type2 = true;
      return true;
    }
    return false;
  }
  const int fn_oid = ParseRefToken(fn_slice);
  if (fn_oid < 0 || objs == nullptr) return false;
  Obj* fn = nullptr;
  for (Obj& o : *objs) {
    if (o.oid == fn_oid) {
      fn = &o;
      break;
    }
  }
  if (fn == nullptr) return false;
  // Preserve exact exponent for pure Type 2 functions.
  double ftype = -1.0;
  if (TopLevelDictNumber(fn->dict, "/FunctionType", &ftype) && ftype == 2.0) {
    std::vector<double> v0, v1;
    double nn = 1.0;
    if (!ParseType2FunctionDict(fn->dict, objs, n_out, &v0, &v1, &nn)) {
      return false;
    }
    *c0 = std::move(v0);
    *c1 = std::move(v1);
    *n = nn;
    if (out_fn_oid != nullptr) *out_fn_oid = fn_oid;
    if (out_is_exact_type2 != nullptr) *out_is_exact_type2 = true;
    return true;
  }
  std::vector<double> v0, v1;
  if (!EvalFunctionByOid(fn_oid, objs, 0.0, n_out, &v0) ||
      !EvalFunctionByOid(fn_oid, objs, 1.0, n_out, &v1)) {
    return false;
  }
  *c0 = std::move(v0);
  *c1 = std::move(v1);
  *n = 1.0;
  if (out_fn_oid != nullptr) *out_fn_oid = fn_oid;
  if (out_is_exact_type2 != nullptr) *out_is_exact_type2 = false;
  return true;
}

bool ParseSeparation(const std::string& dict, std::vector<Obj>* objs,
                     Space* alt, std::vector<double>* c0,
                     std::vector<double>* c1, double* n,
                     int* out_fn_oid = nullptr) {
  SeparationElements el;
  if (!ParseSeparationElements(dict, &el)) return false;
  std::string alt_text(dict.data() + el.alt_start,
                       el.alt_end - el.alt_start);
  for (int depth = 0; depth < 8; ++depth) {
    const size_t p = SkipPdfSpacesAndComments(alt_text, 0);
    if (p >= alt_text.size() ||
        !std::isdigit(static_cast<unsigned char>(alt_text[p]))) {
      break;
    }
    const int oid = ParseRefToken(std::string_view(alt_text).substr(p));
    if (oid < 0 || objs == nullptr) return false;
    Obj* target = FindObj(objs, oid);
    if (target == nullptr) return false;
    alt_text = target->dict;
  }
  size_t ap = 0;
  std::string aname;
  if (!ReadColorSpaceNameToken(alt_text, &ap, &aname)) return false;
  Space parsed_alt = Space::kCMYK;
  int n_out = 4;
  if (aname == "DeviceCMYK") {
    parsed_alt = Space::kCMYK;
    n_out = 4;
  } else if (aname == "DeviceRGB") {
    parsed_alt = Space::kRGB;
    n_out = 3;
  } else if (aname == "DeviceGray") {
    parsed_alt = Space::kGray;
    n_out = 1;
  } else {
    return false;
  }
  const std::string_view fn_slice(dict.data() + el.fn_start,
                                  el.fn_end - el.fn_start);
  std::vector<double> v0, v1;
  double nn = 1.0;
  int fn_oid = -1;
  if (!ParseSeparationTint(fn_slice, objs, n_out, &v0, &v1, &nn, &fn_oid)) {
    return false;
  }
  *alt = parsed_alt;
  *c0 = std::move(v0);
  *c1 = std::move(v1);
  *n = nn;
  if (out_fn_oid != nullptr) *out_fn_oid = fn_oid;
  return true;
}

/// Evaluates a Separation/DeviceN spot tint to its alternate process space.
/// Uses exact FunctionType 0/2/3/4 evaluation when `sep_fn_oid > 0`, falling
/// back to `C0 + (C1 - C0) * t^N`.
bool EvalSpotToProcess(int sep_fn_oid, Space alt_space,
                       const std::vector<double>& tint_c0,
                       const std::vector<double>& tint_c1, double tint_n,
                       double t, std::vector<Obj>* objs,
                       std::vector<double>* out) {
  out->clear();
  if (sep_fn_oid > 0) {
    const int n_out =
        (alt_space == Space::kCMYK) ? 4 : ((alt_space == Space::kRGB) ? 3 : 1);
    return EvalFunctionByOid(sep_fn_oid, objs, SafeClamp(t, 0.0, 1.0), n_out, out);
  }
  if (tint_c1.empty()) {
    return false;
  }
  const double tn = std::pow(SafeClamp(t, 0.0, 1.0), tint_n);
  if (!std::isfinite(tn)) return false;
  const size_t m = std::max(tint_c0.size(), tint_c1.size());
  for (size_t i = 0; i < m; ++i) {
    const double c0 = i < tint_c0.size() ? tint_c0[i] : 0.0;
    const double c1 = i < tint_c1.size() ? tint_c1[i] : 0.0;
    out->push_back(c0 + (c1 - c0) * tn);
  }
  return true;
}

/// Converts Separation/DeviceN spot objects to their alternate process space
/// when a page mixes spot and process colours, so the plane map composites in a
/// single space. Constant single-spot pages stay untouched (spot preserved).
///
/// @param objects Filled objects (in paint order), mutated in place.
bool ConvertMixedSpots(std::vector<PaintObj>* objects,
                       std::vector<Obj>* objs = nullptr,
                       bool force_all = false) {
  std::set<std::string> spot_names;
  bool has_process = false;
  for (const PaintObj& o : *objects) {
    if (o.space == Space::kDeviceN) {
      spot_names.insert(o.spot_name);
    } else {
      has_process = true;
    }
  }
  if (spot_names.empty() ||
      (!force_all && !has_process && spot_names.size() <= 1)) {
    return true;
  }
  for (PaintObj& o : *objects) {
    if (o.space != Space::kDeviceN) {
      continue;
    }
    const double t = o.color.empty() ? 0.0 : o.color[0];
    std::vector<double> proc;
    if (!EvalSpotToProcess(o.sep_fn_oid, o.alt_space, o.tint_c0, o.tint_c1,
                           o.tint_n, t, objs, &proc)) return false;
    o.space = o.alt_space;
    o.color = std::move(proc);
  }
  return true;
}

/// Emits PDF clip operators (`W n` / `W* n`) for every flattened ClipLayer
/// in page space so re-emitted vectors and text preserve their clip stacks.
std::string EmitClipLayers(const std::vector<ClipLayer>& clips) {
  std::string out;
  for (const ClipLayer& layer : clips) {
    bool emitted = false;
    for (const auto& poly : layer.subpaths_poly) {
      if (poly.size() < 3) continue;
      out += Fmt(poly[0].x) + " " + Fmt(poly[0].y) + " m\n";
      for (size_t i = 1; i < poly.size(); ++i) {
        out += Fmt(poly[i].x) + " " + Fmt(poly[i].y) + " l\n";
      }
      out += "h\n";
      emitted = true;
    }
    if (emitted) {
      out += layer.even_odd ? "W* n\n" : "W n\n";
    }
  }
  return out;
}

/// Appends flattened cubic-Bézier points (excluding the start) to `out`, so a
/// curve becomes a polygon the plane map can decompose.
///
/// @param p0 Start point (already in the path).
/// @param p1 First control point.
/// @param p2 Second control point.
/// @param p3 End point.
/// @param tol Maximum flatness deviation.
/// Parses a PDF dash-array operand such as `[3 2]` into numeric entries.
///
/// @param token Array token starting with `[`.
/// @param out   Receives the parsed dash lengths.
/// @returns true when at least one number was parsed.
bool ParseDashArray(std::string_view token, std::vector<double>* out) {
  out->clear();
  if (token.size() < 2 || token.front() != '[') {
    return false;
  }
  size_t i = 1;
  const size_t end = token.back() == ']' ? token.size() - 1 : token.size();
  while (i < end) {
    while (i < end && std::isspace(static_cast<unsigned char>(token[i]))) {
      ++i;
    }
    if (i >= end) {
      break;
    }
    const size_t start = i;
    while (i < end && !std::isspace(static_cast<unsigned char>(token[i]))) {
      ++i;
    }
    const std::string piece(token.substr(start, i - start));
    if (!IsNumber(piece)) {
      return false;
    }
    out->push_back(std::strtod(piece.c_str(), nullptr));
  }
  return true;
}

/// Converts a user-space SDK stroke outline to page-space polygons using the
/// float32 `AVITransformPathStreamAPI` point transform and the SDK curve
/// flattener.
///
/// @param outline  Stroke outline in user space.
/// @param ctm      Current transformation matrix (a b c d e f).
/// @param sq_tol   Squared flatness tolerance for cubic arcs.
/// @returns Closed polygon loops in page space.
std::vector<std::vector<Pt>> StrokeOutlineToPagePolygons(
    const SdkPath& outline, const double ctm[6], float sq_tol) {
  const float m0 = static_cast<float>(ctm[0]);
  const float m1 = static_cast<float>(ctm[1]);
  const float m2 = static_cast<float>(ctm[2]);
  const float m3 = static_cast<float>(ctm[3]);
  const float m4 = static_cast<float>(ctm[4]);
  const float m5 = static_cast<float>(ctm[5]);
  auto xf = [&](const Pt& p) {
    const float x = static_cast<float>(p.x);
    const float y = static_cast<float>(p.y);
    return Pt{static_cast<double>((m0 * x + m2 * y) + m4),
              static_cast<double>((m3 * y + m1 * x) + m5)};
  };
  std::vector<std::vector<Pt>> loops;
  for (const auto& sp : outline) {
    std::vector<Pt> pts;
    for (const SdkSeg& seg : sp) {
      if (seg.kind == 0) {
        pts.clear();
        pts.push_back(xf(seg.p0));
      } else if (seg.kind == 1) {
        if (!pts.empty()) {
          pts.push_back(xf(seg.p0));
        }
      } else if (seg.kind == 2 && !pts.empty()) {
        const Pt c1 = xf(seg.p0);
        const Pt c2 = xf(seg.p1);
        const Pt p3 = xf(seg.p2);
        FlattenCurveSdk(pts.back(), c1, c2, p3, sq_tol, 0, &pts);
      }
    }
    if (pts.size() >= 2) {
      loops.push_back(std::move(pts));
    }
  }
  return loops;
}

/// Pre-parsed bounding box and optional transform matrix for a Form XObject.
struct FormXObjectBounds {
  double bbox[4] = {0.0, 0.0, 1.0, 1.0};
  double matrix[6] = {1.0, 0.0, 0.0, 1.0, 0.0, 0.0};
};

struct InterpResult {
  std::vector<PaintObj> objects;
  bool vectorizable = true;
  bool has_path_fill = false;
  bool has_text_stroke = false;
  bool has_shading_image = false;
  bool has_cmyk = false;
  bool has_spot = false;
  bool has_overprint = false;
  bool has_stroke = false;
  bool has_curve = false;
  bool has_transparency = false;  // any alpha<1, blend!=Normal, or SMask
  struct ShadingUse {
    std::string name;
    double alpha = 1.0;
    Blend blend = Blend::kNormal;
    bool overprint = false;
    bool stroke_overprint = false;
    int overprint_mode = 0;
    std::vector<ClipLayer> clips;
  };
  std::vector<ShadingUse> shadings;
  // FU-09: Active clip polygons captured when transparent `Do` XObjects draw,
  // enabling precise `W n` partial-raster masking instead of bare AABB crops.
  std::vector<std::vector<Pt>> dirty_clip_polys;
  // True when any `Do` on the page drew without an active clip path (High 2:
  // prevents a clipped Do's mask from clipping away an unclipped sibling Do).
  bool has_unclipped_dirty_xobj = false;
  struct TextRun {
    std::string font_name;
    double font_size = 0.0;
    double tx = 0.0, ty = 0.0;
    double tm[6] = {1.0, 0.0, 0.0, 1.0, 0.0, 0.0};  // page-space text matrix
    int z_order = 0;
    std::string spot_name;
    std::vector<uint8_t> glyphs;
    std::string raw_show;    // raw `TJ` array operand; empty => use `glyphs`
    bool hex_glyphs = false; // emit `glyphs` as a hex string instead of literal
    Space space = Space::kRGB;
    std::vector<double> color;
    double alpha = 1.0;
    Blend blend = Blend::kNormal;
    bool fill_overprint = false;
    bool stroke_overprint = false;
    int overprint_mode = 0;
    int text_rendering_mode = 0;
    double word_space = 0.0;
    double char_space = 0.0;
    double line_width = 1.0;
    Space stroke_space = Space::kRGB;
    std::vector<double> stroke_color;
    std::string stroke_spot;
    std::string stroke_cs_res_name;
    std::string cs_res_name;  // resource key (e.g. "CS1") for DeviceN emission
    std::vector<ClipLayer> clips;
    Space alt_space = Space::kCMYK;
    std::vector<double> tint_c0;
    std::vector<double> tint_c1;
    double tint_n = 1.0;
    int sep_fn_oid = -1;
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
    const std::map<std::string, ColorSpaceInfo>& name_to_cs,
    float raster_dpi,
    const std::map<std::string, FormXObjectBounds>& form_bounds = {}) {
  const std::vector<std::string> tokens = Tokenize(content);
  std::vector<std::string> operands;
  InterpResult r;

  struct Gs {
    Space space = Space::kRGB;
    std::vector<double> color = {0, 0, 0};
    std::string spot;
    std::string cs_res_name;
    Space alt_space = Space::kCMYK;
    std::vector<double> tint_c0;
    std::vector<double> tint_c1;
    double tint_n = 1.0;
    int sep_fn_oid = -1;
    // DeviceN / NChannel fill model (multi-colourant `scn`/`SCN` operands).
    bool devicen_has_process = false;
    std::vector<std::string> devicen_colorant_names;
    std::vector<bool> devicen_is_process;
    std::vector<int> devicen_cmyk_index;
    std::vector<std::string> devicen_spot_names;
    std::map<std::string, ColorSpaceInfo> devicen_spot_colorants;
    std::array<double, 4> cmyk = {0.0, 0.0, 0.0, 0.0};
    std::map<std::string, double> spot_tints;
    bool is_indexed = false;
    int indexed_hival = 0;
    std::vector<uint8_t> indexed_lookup;
    double alpha = 1.0;         // fill alpha (/ca)
    double stroke_alpha = 1.0;  // stroke alpha (/CA)
    Blend blend = Blend::kNormal;
    bool overprint = false;
    bool stroke_overprint = false;
    int overprint_mode = 0;
    int text_rendering_mode = 0;
    // Stroke state (PDF §8.4.3): width, caps 0/1/2, join 0/1/2, miter limit,
    // dash pattern/phase and stroking colour (independent of the filling one).
    double line_width = 1.0;
    int line_cap = 0;
    int line_join = 0;
    double miter_limit = 10.0;
    std::vector<double> dash;
    double dash_phase = 0.0;
    Space stroke_space = Space::kRGB;
    std::vector<double> stroke_color = {0.0, 0.0, 0.0};
    std::string stroke_spot;
    std::string stroke_cs_res_name;
    Space stroke_alt_space = Space::kCMYK;
    std::vector<double> stroke_tint_c0;
    std::vector<double> stroke_tint_c1;
    double stroke_tint_n = 1.0;
    int stroke_sep_fn_oid = -1;
    bool stroke_is_indexed = false;
    int stroke_indexed_hival = 0;
    std::vector<uint8_t> stroke_indexed_lookup;
    double ctm[6] = {1, 0, 0, 1, 0, 0};
    std::vector<std::vector<Pt>> subpaths;
    // SDK-exact float32 pipeline (§6.36): APDFL parses numbers as float32,
    // composes `cm` with the float `Concat`, and `AVITransformPathStreamAPI`
    // transforms user points to page space in float32. This parallel path is
    // the geometry the grid heuristic sees (outlines and clip layers).
    float ctm_f[6] = {1.0f, 0.0f, 0.0f, 1.0f, 0.0f, 0.0f};
    SdkPath subpaths_f;
    // Untransformed user-space path (float32) for the AGM stroker; stroke
    // outlines are transformed by the CTM only after they are generated.
    SdkPath user_subpaths_f;
    // Clip state: each W/W* appends a clip layer (its subpaths and fill rule)
    // once the path is consumed; q/Q save and restore it (§6.35 clip mask).
    std::vector<ClipLayer> clips;
    bool has_pending_clip = false;
    bool pending_clip_eo = false;
    SdkPath pending_clip;
    std::vector<std::vector<Pt>> pending_clip_poly;
    bool in_text = false;
    std::string font_name;
    double font_size = 0.0;
    double tx = 0.0, ty = 0.0;
    double tlm_x = 0.0, tlm_y = 0.0;
    double tm[6] = {1.0, 0.0, 0.0, 1.0, 0.0, 0.0};
    double tlm[6] = {1.0, 0.0, 0.0, 1.0, 0.0, 0.0};
    double leading = 0.0;
    double word_space = 0.0;
    double char_space = 0.0;
    std::vector<uint8_t> glyphs;
    std::string raw_show;
    bool hex_glyphs = false;

    void ClearFillColorSpaceState() {
      spot.clear();
      cs_res_name.clear();
      alt_space = Space::kCMYK;
      tint_c0.clear();
      tint_c1.clear();
      tint_n = 1.0;
      sep_fn_oid = -1;
      devicen_has_process = false;
      devicen_colorant_names.clear();
      devicen_is_process.clear();
      devicen_cmyk_index.clear();
      devicen_spot_names.clear();
      devicen_spot_colorants.clear();
      cmyk = {0.0, 0.0, 0.0, 0.0};
      spot_tints.clear();
      is_indexed = false;
      indexed_hival = 0;
      indexed_lookup.clear();
    }

    void ClearStrokeColorSpaceState() {
      stroke_spot.clear();
      stroke_cs_res_name.clear();
      stroke_alt_space = Space::kCMYK;
      stroke_tint_c0.clear();
      stroke_tint_c1.clear();
      stroke_tint_n = 1.0;
      stroke_sep_fn_oid = -1;
      stroke_is_indexed = false;
      stroke_indexed_hival = 0;
      stroke_indexed_lookup.clear();
    }
  };
  Gs g;
  std::vector<Gs> stack;
  int next_z = 0;

  auto num = [&](size_t back) {
    return std::strtod(operands[operands.size() - 1 - back].c_str(), nullptr);
  };
  auto apply = [&](double x, double y) {
    return Pt{g.ctm[0] * x + g.ctm[2] * y + g.ctm[4],
              g.ctm[1] * x + g.ctm[3] * y + g.ctm[5]};
  };
  // SDK-exact float32 point transform (`AVITransformPathStreamAPI::moveTo`):
  // x' = (m0*x + m2*y) + m4, y' = (m3*y + m1*x) + m5 in single precision.
  auto apply_f = [&](float x, float y) {
    const float px = (g.ctm_f[0] * x + g.ctm_f[2] * y) + g.ctm_f[4];
    const float py = (g.ctm_f[3] * y + g.ctm_f[1] * x) + g.ctm_f[5];
    return Pt{static_cast<double>(px), static_cast<double>(py)};
  };
  auto apply_pending_clip = [&]() {
    if (g.has_pending_clip) {
      g.clips.push_back(
          ClipLayer{g.pending_clip, g.pending_clip_eo, g.pending_clip_poly});
      g.has_pending_clip = false;
      g.pending_clip_eo = false;
      g.pending_clip.clear();
      g.pending_clip_poly.clear();
    }
  };
  auto emit = [&](bool even_odd = false) {
    if (g.subpaths.empty()) return;
    r.has_path_fill = true;
    if (g.space == Space::kCMYK || g.space == Space::kDeviceN) {
      r.has_cmyk = true;
    }
    if (g.space == Space::kDeviceN) {
      r.has_spot = true;
    }
    if (g.overprint) {
      r.has_overprint = true;
    }
    if (g.alpha < 1.0 || g.blend != Blend::kNormal) {
      r.has_transparency = true;
    }
    PaintObj o;
    o.subpaths = g.subpaths;
    o.subpaths_f = g.subpaths_f;
    o.color = g.color;
    o.alpha = g.alpha;
    o.blend = g.blend;
    o.space = g.space;
    o.overprint = g.overprint;
    o.overprint_mode = g.overprint_mode;
    o.even_odd = even_odd;
    o.z_order = next_z++;
    o.spot_name = g.spot;
    o.cs_res_name = g.cs_res_name;
    o.clips = g.clips;
    if (g.space == Space::kDeviceN) {
      o.cmyk = g.cmyk;
      o.spot_tints = g.spot_tints;
      o.has_process = g.devicen_has_process;
      o.alt_space = g.alt_space;
      o.tint_c0 = g.tint_c0;
      o.tint_c1 = g.tint_c1;
      o.tint_n = g.tint_n;
      o.sep_fn_oid = g.sep_fn_oid;
    }
    r.objects.push_back(std::move(o));
    g.subpaths.clear();
    g.subpaths_f.clear();
    g.user_subpaths_f.clear();
  };

  // Converts the current stroke path to fill outlines through the
  // SDK-verified AGM PathStroker pipeline (strokeToFill / expandStroke ->
  // AVStrokeLeafNode::getOutline) and appends the resulting opaque fill object.
  auto emit_stroke = [&](const SdkPath& source_user_path, bool close_paths) {
    if (source_user_path.empty()) {
      return;
    }
    SdkPath user_path = source_user_path;
    if (close_paths) {
      for (auto& sp : user_path) {
        if (!sp.empty() && sp.back().kind != 3) {
          sp.push_back(SdkSeg{3, Pt{}, Pt{}, Pt{}});
        }
      }
    }
    double width = g.line_width;
    if (!(width > 0.0)) {
      // PDF zero-width hairline: the thinnest line at device resolution is
      // one device pixel (72/dpi page units), mapped through the CTM scale.
      double s_max = 0.0, s_min = 0.0;
      StrokeMatrixSingularValues(g.ctm[0], g.ctm[1], g.ctm[2], g.ctm[3],
                                 &s_max, &s_min);
      if (!(s_max > 0.0)) {
        return;
      }
      width = (72.0 / (raster_dpi > 0.0f ? raster_dpi : 150.0f)) / s_max;
    }
    try {
      PathStrokerInput in = PathStrokerInputFromSdkPath(user_path);
      in.line_width = static_cast<float>(width);
      in.start_cap = g.line_cap;
      in.end_cap = g.line_cap;
      in.join = g.line_join;
      in.miter_limit = static_cast<float>(g.miter_limit);
      in.dash.assign(g.dash.begin(), g.dash.end());
      in.dash_phase = static_cast<float>(g.dash_phase);
      in.interp_samples = 6;
      in.bez_step = 0.0625f;
      in.matrix[0] = g.ctm_f[0];
      in.matrix[1] = g.ctm_f[1];
      in.matrix[2] = g.ctm_f[2];
      in.matrix[3] = g.ctm_f[3];
      // AVStrokeLeafNode::getOutline forces SetStrokeAdjust(false); the
      // flattening path has no separate hairline (thin policy kNever).
      in.compute_width = true;
      in.stroke_adjust = false;
      in.thin_policy = ThinStrokePolicy::kNever;
      in.precision = 0.0;
      in.alternate_snap = false;
      const SdkPath outline = PathStrokerOutlineSdkPath(in);
      const std::vector<std::vector<Pt>> loops =
          StrokeOutlineToPagePolygons(outline, g.ctm, 0.01f);
      if (loops.empty()) {
        return;
      }
      PaintObj o;
      o.subpaths = loops;
      o.subpaths_f = PolygonsToSdkPath(loops);
      o.color = g.stroke_color;
      o.alpha = g.stroke_alpha;
      o.blend = g.blend;
      o.space = g.stroke_space;
      o.overprint = g.stroke_overprint;
      o.overprint_mode = g.overprint_mode;
      o.z_order = next_z++;
      o.spot_name = g.stroke_spot;
      o.cs_res_name = g.stroke_cs_res_name;
      o.clips = g.clips;
      if (g.stroke_space == Space::kDeviceN) {
        o.alt_space = g.stroke_alt_space;
        o.tint_c0 = g.stroke_tint_c0;
        o.tint_c1 = g.stroke_tint_c1;
        o.tint_n = g.stroke_tint_n;
        o.sep_fn_oid = g.stroke_sep_fn_oid;
      }
      r.has_path_fill = true;
      r.has_stroke = true;
      if (g.stroke_space == Space::kCMYK || g.stroke_space == Space::kDeviceN) {
        r.has_cmyk = true;
      }
      if (g.stroke_space == Space::kDeviceN) {
        r.has_spot = true;
      }
      if (g.stroke_overprint) {
        r.has_overprint = true;
      }
      if (g.stroke_alpha < 1.0 || g.blend != Blend::kNormal) {
        r.has_transparency = true;
      }
      r.objects.push_back(std::move(o));
    } catch (const std::exception&) {
      // An invalid stroke parameter (e.g. negative dash) must not silently
      // drop the stroke: route the page through the raster fallback.
      r.vectorizable = false;
    }
  };

  // Emits the pending glyphs (or raw `TJ` array) as one text run at the current
  // origin. Shared by ET and every text-origin movement operator, so a
  // multi-line run is not concatenated into a single run at the first line's
  // origin.
  auto flush_text_run = [&]() {
    if (!g.in_text || (g.glyphs.empty() && g.raw_show.empty()) ||
        g.font_name.empty()) {
      return;
    }
    // Compose text matrix with CTM: T_rm = Tm × CTM (row-vector convention).
    const double a = g.tm[0] * g.ctm[0] + g.tm[1] * g.ctm[2];
    const double b = g.tm[0] * g.ctm[1] + g.tm[1] * g.ctm[3];
    const double c = g.tm[2] * g.ctm[0] + g.tm[3] * g.ctm[2];
    const double d = g.tm[2] * g.ctm[1] + g.tm[3] * g.ctm[3];
    const double e = g.tm[4] * g.ctm[0] + g.tm[5] * g.ctm[2] + g.ctm[4];
    const double f = g.tm[4] * g.ctm[1] + g.tm[5] * g.ctm[3] + g.ctm[5];
    InterpResult::TextRun tr;
    tr.font_name = g.font_name;
    tr.font_size = g.font_size;
    tr.tx = e;
    tr.ty = f;
    tr.tm[0] = a;
    tr.tm[1] = b;
    tr.tm[2] = c;
    tr.tm[3] = d;
    tr.tm[4] = e;
    tr.tm[5] = f;
    tr.z_order = next_z++;
    tr.spot_name = g.spot;
    tr.blend = g.blend;
    tr.cs_res_name = g.cs_res_name;
    tr.clips = g.clips;
    if (g.space == Space::kDeviceN) {
      r.has_spot = true;
      tr.alt_space = g.alt_space;
      tr.tint_c0 = g.tint_c0;
      tr.tint_c1 = g.tint_c1;
      tr.tint_n = g.tint_n;
      tr.sep_fn_oid = g.sep_fn_oid;
    }
    tr.glyphs = g.glyphs;
    tr.raw_show = g.raw_show;
    tr.hex_glyphs = g.hex_glyphs;
    tr.space = g.space;
    tr.color = g.color;
    tr.alpha = g.alpha;
    const int trm = g.text_rendering_mode;
    const bool fills_text =
        (trm == 0 || trm == 2 || trm == 4 || trm == 6);
    const bool strokes_text =
        (trm == 1 || trm == 2 || trm == 5 || trm == 6);
    tr.text_rendering_mode = trm;
    tr.word_space = g.word_space;
    tr.char_space = g.char_space;
    // ISO 32000-1 §9.3.6 Table 106: modes 3 (neither) and 7 (clip only) cannot
    // be represented by the glyph-clip fill emitter; fail closed to raster.
    if (trm == 3 || trm == 7 || g.word_space != 0.0 ||
        g.char_space != 0.0) {
      r.vectorizable = false;
    }
    tr.fill_overprint = fills_text && g.overprint;
    tr.stroke_overprint = strokes_text && g.stroke_overprint;
    tr.overprint_mode = g.overprint_mode;
    if (strokes_text) {
      tr.line_width = g.line_width;
      tr.stroke_space = g.stroke_space;
      tr.stroke_color = g.stroke_color;
      tr.stroke_spot = g.stroke_spot;
      tr.stroke_cs_res_name = g.stroke_cs_res_name;
      if (g.stroke_space == Space::kDeviceN) {
        r.has_spot = true;
      }
    }
    if (tr.fill_overprint || tr.stroke_overprint) {
      r.has_overprint = true;
    }
    if (g.alpha < 1.0 || g.blend != Blend::kNormal) {
      r.has_transparency = true;
    }
    r.text_runs.push_back(std::move(tr));
    g.glyphs.clear();
    g.raw_show.clear();
    g.hex_glyphs = false;
  };

  // Decodes one show-string operand (a literal or hex string) into `g.glyphs`.
  // Returns false when the operand is not a valid string, so the caller can
  // rasterize instead of emitting wrong glyphs.
  auto show_operand_string = [&](const std::string& s) {
    if (s.empty()) {
      return false;
    }
    if (s[0] == '(') {
      return DecodeLiteralString(s, &g.glyphs);
    }
    if (s[0] == '<') {
      std::vector<uint8_t> tmp;
      if (!DecodeHexString(s, &tmp)) {
        return false;
      }
      g.glyphs.insert(g.glyphs.end(), tmp.begin(), tmp.end());
      g.hex_glyphs = true;
      return true;
    }
    return false;
  };

  for (const std::string& tok : tokens) {
    if (IsNumber(tok) ||
        (!tok.empty() &&
         (tok[0] == '/' || tok[0] == '(' || tok[0] == '[' || tok[0] == '<'))) {
      operands.push_back(tok);
      continue;
    }
    if (tok == "q") {
      flush_text_run();
      stack.push_back(g);
    } else if (tok == "Q") {
      flush_text_run();
      if (!stack.empty()) {
        const bool saved_in_text = g.in_text;
        const double saved_tx = g.tx;
        const double saved_ty = g.ty;
        const double saved_tlm_x = g.tlm_x;
        const double saved_tlm_y = g.tlm_y;
        double saved_tm[6], saved_tlm[6];
        std::copy(std::begin(g.tm), std::end(g.tm), saved_tm);
        std::copy(std::begin(g.tlm), std::end(g.tlm), saved_tlm);
        g = stack.back();
        stack.pop_back();
        // Per ISO 32000-1 §8.4.1 / §9.4.1, q/Q saves/restores graphics state,
        // not the text object flag, text matrix, or line matrix.
        g.in_text = saved_in_text;
        g.tx = saved_tx;
        g.ty = saved_ty;
        g.tlm_x = saved_tlm_x;
        g.tlm_y = saved_tlm_y;
        std::copy(std::begin(saved_tm), std::end(saved_tm), g.tm);
        std::copy(std::begin(saved_tlm), std::end(saved_tlm), g.tlm);
        g.glyphs.clear();
        g.raw_show.clear();
        g.hex_glyphs = false;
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
      // SDK-exact float32 `Concat(M, CTM)` (pdfl::Concat, §6.36):
      // out0 = M0*C0 + M1*C2 ... out4 = C4 + (M4*C0 + M5*C2).
      const float af = static_cast<float>(a), bf = static_cast<float>(b);
      const float cf = static_cast<float>(c), df = static_cast<float>(d);
      const float ef = static_cast<float>(e), ff = static_cast<float>(f);
      const float c0 = g.ctm_f[0], c1 = g.ctm_f[1], c2 = g.ctm_f[2],
                  c3 = g.ctm_f[3], c4 = g.ctm_f[4], c5 = g.ctm_f[5];
      g.ctm_f[0] = af * c0 + bf * c2;
      g.ctm_f[1] = af * c1 + bf * c3;
      g.ctm_f[2] = cf * c0 + df * c2;
      g.ctm_f[3] = cf * c1 + df * c3;
      g.ctm_f[4] = c4 + (ef * c0 + ff * c2);
      g.ctm_f[5] = c5 + (ef * c1 + ff * c3);
    } else if (tok == "rg" && operands.size() >= 3) {
      g.space = Space::kRGB;
      g.ClearFillColorSpaceState();
      g.color = {num(2), num(1), num(0)};
    } else if (tok == "g" && !operands.empty() && IsNumber(operands.back())) {
      const double v = num(0);
      g.space = Space::kGray;
      g.ClearFillColorSpaceState();
      g.color = {v};
    } else if (tok == "k" && operands.size() >= 4) {
      g.space = Space::kCMYK;
      g.ClearFillColorSpaceState();
      g.color = {num(3), num(2), num(1), num(0)};
    } else if (tok == "cs" && !operands.empty() && operands.back()[0] == '/') {
      g.ClearFillColorSpaceState();
      const std::string name =
          UnescapePdfName(operands.back().substr(1));
      const auto it = name_to_cs.find(name);
      if (it != name_to_cs.end()) {
        g.space = it->second.space;
        g.spot = it->second.spot_name;
        g.cs_res_name = name;
        g.alt_space = it->second.alt_space;
        g.tint_c0 = it->second.tint_c0;
        g.tint_c1 = it->second.tint_c1;
        g.tint_n = it->second.tint_n;
        g.sep_fn_oid = it->second.sep_fn_oid;
        g.devicen_has_process = it->second.has_process;
        g.devicen_colorant_names = it->second.colorant_names;
        g.devicen_is_process = it->second.colorant_is_process;
        g.devicen_cmyk_index = it->second.colorant_cmyk_index;
        g.devicen_spot_names = it->second.spot_names;
        g.devicen_spot_colorants = it->second.spot_colorants;
        g.is_indexed = it->second.is_indexed;
        g.indexed_hival = it->second.indexed_hival;
        g.indexed_lookup = it->second.indexed_lookup;
        if (it->second.is_pattern) r.vectorizable = false;
      } else {
        r.vectorizable = false;
      }
    } else if (tok == "gs" && !operands.empty() && operands.back()[0] == '/') {
      const std::string name =
          UnescapePdfName(operands.back().substr(1));
      const auto it = name_to_state.find(name);
      if (it != name_to_state.end()) {
        const ExtGState& gs = it->second;
        // ISO 32000-1 §8.4.5: ExtGState only updates keys explicitly present;
        // omitted keys preserve the current graphics state.
        if (gs.has_ca) {
          g.alpha = RoundsToOpaque(gs.ca) ? 1.0 : gs.ca;
        }
        if (gs.has_CA) {
          g.stroke_alpha = RoundsToOpaque(gs.CA) ? 1.0 : gs.CA;
        }
        if (gs.has_blend) {
          g.blend = BlendFromName(gs.blend_name);
        }
        if (gs.has_op) {
          g.overprint = gs.op;
        } else if (gs.has_OP) {
          g.overprint = gs.OP;
        }
        if (gs.has_OP) {
          g.stroke_overprint = gs.OP;
        }
        if (gs.has_opm) {
          g.overprint_mode = gs.opm;
        }
        if (gs.has_smask) {
          r.vectorizable = false;
          r.has_transparency = true;
        }
      } else {
        r.vectorizable = false;  // unknown ExtGState semantics → rasterize
      }
    } else if (tok == "re" && operands.size() >= 4) {
      const double x = num(3), y = num(2), w = num(1), h = num(0);
      const Pt p0 = apply(x, y);
      g.subpaths.push_back({p0, apply(x + w, y), apply(x + w, y + h),
                            apply(x, y + h), p0});
      const float xf = static_cast<float>(x), yf = static_cast<float>(y);
      const float wf = static_cast<float>(w), hf = static_cast<float>(h);
      const Pt f0 = apply_f(xf, yf), f1 = apply_f(xf + wf, yf);
      const Pt f2 = apply_f(xf + wf, yf + hf), f3 = apply_f(xf, yf + hf);
      g.subpaths_f.push_back({SdkSeg{0, f0, Pt{}, Pt{}},
                              SdkSeg{1, f1, Pt{}, Pt{}},
                              SdkSeg{1, f2, Pt{}, Pt{}},
                              SdkSeg{1, f3, Pt{}, Pt{}},
                              SdkSeg{3, Pt{}, Pt{}, Pt{}}});
      const Pt u0{static_cast<double>(xf), static_cast<double>(yf)};
      const Pt u1{static_cast<double>(xf + wf), static_cast<double>(yf)};
      const Pt u2{static_cast<double>(xf + wf), static_cast<double>(yf + hf)};
      const Pt u3{static_cast<double>(xf), static_cast<double>(yf + hf)};
      g.user_subpaths_f.push_back({SdkSeg{0, u0, Pt{}, Pt{}},
                                   SdkSeg{1, u1, Pt{}, Pt{}},
                                   SdkSeg{1, u2, Pt{}, Pt{}},
                                   SdkSeg{1, u3, Pt{}, Pt{}},
                                   SdkSeg{3, Pt{}, Pt{}, Pt{}}});
    } else if (tok == "m" && operands.size() >= 2) {
      const double x = num(1), y = num(0);
      g.subpaths.push_back({apply(x, y)});
      const Pt fp =
          apply_f(static_cast<float>(x), static_cast<float>(y));
      g.subpaths_f.push_back({SdkSeg{0, fp, Pt{}, Pt{}}});
      const Pt up{static_cast<double>(static_cast<float>(x)),
                  static_cast<double>(static_cast<float>(y))};
      g.user_subpaths_f.push_back({SdkSeg{0, up, Pt{}, Pt{}}});
    } else if (tok == "l" && operands.size() >= 2) {
      const double x = num(1), y = num(0);
      if (g.subpaths.empty()) g.subpaths.push_back({});
      g.subpaths.back().push_back(apply(x, y));
      if (g.subpaths_f.empty()) g.subpaths_f.push_back({});
      const Pt fp =
          apply_f(static_cast<float>(x), static_cast<float>(y));
      g.subpaths_f.back().push_back(SdkSeg{1, fp, Pt{}, Pt{}});
      if (g.user_subpaths_f.empty()) g.user_subpaths_f.push_back({});
      const Pt up{static_cast<double>(static_cast<float>(x)),
                  static_cast<double>(static_cast<float>(y))};
      g.user_subpaths_f.back().push_back(SdkSeg{1, up, Pt{}, Pt{}});
    } else if (tok == "h") {
      if (!g.subpaths.empty() && !g.subpaths.back().empty()) {
        g.subpaths.back().push_back(g.subpaths.back().front());
      }
      if (!g.subpaths_f.empty() && !g.subpaths_f.back().empty()) {
        g.subpaths_f.back().push_back(SdkSeg{3, Pt{}, Pt{}, Pt{}});
      }
      if (!g.user_subpaths_f.empty() && !g.user_subpaths_f.back().empty()) {
        g.user_subpaths_f.back().push_back(SdkSeg{3, Pt{}, Pt{}, Pt{}});
      }
    } else if (tok == "f" || tok == "F") {
      apply_pending_clip();
      emit();
    } else if (tok == "B" || tok == "b") {
      // B/b: fill (non-zero) and stroke the same path.  b closes the path
      // before both operations; the stroke goes through the AGM stroker.
      apply_pending_clip();
      if (tok == "b") {
        if (!g.subpaths.empty() && !g.subpaths.back().empty()) {
          g.subpaths.back().push_back(g.subpaths.back().front());
        }
        if (!g.subpaths_f.empty() && !g.subpaths_f.back().empty() &&
            g.subpaths_f.back().back().kind != 3) {
          g.subpaths_f.back().push_back(SdkSeg{3, Pt{}, Pt{}, Pt{}});
        }
      }
      SdkPath stroke_user = g.user_subpaths_f;
      if (tok == "b" && !stroke_user.empty() && !stroke_user.back().empty() &&
          stroke_user.back().back().kind != 3) {
        stroke_user.back().push_back(SdkSeg{3, Pt{}, Pt{}, Pt{}});
      }
      emit();
      emit_stroke(stroke_user, /*close_paths=*/false);
      g.subpaths.clear();
      g.subpaths_f.clear();
      g.user_subpaths_f.clear();
    } else if (tok == "f*" || tok == "B*" || tok == "b*") {
      // FU-02: Native even-odd fill support in planar map.
      apply_pending_clip();
      if (tok == "b*") {
        if (!g.subpaths.empty() && !g.subpaths.back().empty()) {
          g.subpaths.back().push_back(g.subpaths.back().front());
        }
        if (!g.subpaths_f.empty() && !g.subpaths_f.back().empty() &&
            g.subpaths_f.back().back().kind != 3) {
          g.subpaths_f.back().push_back(SdkSeg{3, Pt{}, Pt{}, Pt{}});
        }
      }
      SdkPath stroke_user = g.user_subpaths_f;
      if (tok == "b*" && !stroke_user.empty() && !stroke_user.back().empty() &&
          stroke_user.back().back().kind != 3) {
        stroke_user.back().push_back(SdkSeg{3, Pt{}, Pt{}, Pt{}});
      }
      emit(/*even_odd=*/true);
      if (tok == "B*" || tok == "b*") {
        emit_stroke(stroke_user, /*close_paths=*/false);
      }
      g.subpaths.clear();
      g.subpaths_f.clear();
      g.user_subpaths_f.clear();
    } else if (tok == "n") {
      apply_pending_clip();
      g.subpaths.clear();
      g.subpaths_f.clear();
      g.user_subpaths_f.clear();
    } else if (tok == "W" || tok == "W*") {
      // FU-02: Track flattened polygon clip layer for native planar map support.
      g.has_pending_clip = true;
      g.pending_clip_eo = (tok == "W*");
      g.pending_clip = g.subpaths_f;
      g.pending_clip_poly = g.subpaths;
    } else if (tok == "sh" && !operands.empty() && operands.back()[0] == '/') {
      // Record the shading; the caller bakes the alpha into a simple axial or
      // radial shading function, otherwise rasterizes the page.
      InterpResult::ShadingUse u;
      u.name = UnescapePdfName(operands.back().substr(1));
      u.alpha = g.alpha;
      u.blend = g.blend;
      u.overprint = g.overprint;
      u.stroke_overprint = g.stroke_overprint;
      u.overprint_mode = g.overprint_mode;
      u.clips = g.clips;
      if (g.alpha < 1.0 || g.blend != Blend::kNormal) {
        r.has_transparency = true;
      }
      r.shadings.push_back(u);
    } else if (tok == "Do") {
      r.vectorizable = false;
      r.has_shading_image = true;
      if (g.alpha < 1.0 || g.stroke_alpha < 1.0 || g.blend != Blend::kNormal) {
        r.has_transparency = true;
      }
      // FU-09: Record active clip polygons covering this XObject draw, or
      // flag unclipped draws so a sibling's clip never masks them out.
      bool drew_clipped = false;
      for (const ClipLayer& cl : g.clips) {
        for (const auto& sp : cl.subpaths_poly) {
          if (sp.size() >= 3) {
            r.dirty_clip_polys.push_back(sp);
            drew_clipped = true;
          }
        }
      }
      if (!drew_clipped) {
        r.has_unclipped_dirty_xobj = true;
      }
      // If the target is a Form XObject, transform its `/BBox` by its
      // `/Matrix` (if any) and then the CTM; otherwise transform the unit
      // square (Image XObject).
      double bx_l = 0.0, by_b = 0.0, bx_r = 1.0, by_t = 1.0;
      double fm[6] = {1.0, 0.0, 0.0, 1.0, 0.0, 0.0};
      if (!operands.empty() && !operands.back().empty() &&
          operands.back()[0] == '/') {
        const auto fit =
            form_bounds.find(UnescapePdfName(operands.back().substr(1)));
        if (fit != form_bounds.end()) {
          bx_l = fit->second.bbox[0];
          by_b = fit->second.bbox[1];
          bx_r = fit->second.bbox[2];
          by_t = fit->second.bbox[3];
          for (int k = 0; k < 6; ++k) fm[k] = fit->second.matrix[k];
        }
      }
      auto apply_form_and_ctm = [&](double x, double y) {
        const double fx = fm[0] * x + fm[2] * y + fm[4];
        const double fy = fm[1] * x + fm[3] * y + fm[5];
        return apply(fx, fy);
      };
      const Pt c0 = apply_form_and_ctm(bx_l, by_b);
      const Pt c1 = apply_form_and_ctm(bx_r, by_b);
      const Pt c2 = apply_form_and_ctm(bx_l, by_t);
      const Pt c3 = apply_form_and_ctm(bx_r, by_t);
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
      g.tlm_x = 0.0;
      g.tlm_y = 0.0;
      g.tm[0] = g.tm[3] = 1.0;
      g.tm[1] = g.tm[2] = g.tm[4] = g.tm[5] = 0.0;
      g.tlm[0] = g.tlm[3] = 1.0;
      g.tlm[1] = g.tlm[2] = g.tlm[4] = g.tlm[5] = 0.0;
      g.leading = 0.0;
      g.glyphs.clear();
      g.raw_show.clear();
      g.hex_glyphs = false;
    } else if (tok == "ET") {
      flush_text_run();
      g.in_text = false;
    } else if (tok == "Tf" && operands.size() >= 2) {
      if (operands[operands.size() - 2][0] == '/') {
        g.font_name = operands[operands.size() - 2].substr(1);
      }
      g.font_size = std::strtod(operands.back().c_str(), nullptr);
    } else if (tok == "Tw" && !operands.empty() && IsNumber(operands.back())) {
      g.word_space = num(0);
      if (g.word_space != 0.0) r.vectorizable = false;
    } else if (tok == "Tc" && !operands.empty() && IsNumber(operands.back())) {
      g.char_space = num(0);
      if (g.char_space != 0.0) r.vectorizable = false;
    } else if (tok == "Tr" && !operands.empty() &&
               IsNumber(operands.back())) {
      g.text_rendering_mode =
          static_cast<int>(std::strtod(operands.back().c_str(), nullptr));
    } else if (tok == "TL" && !operands.empty() && IsNumber(operands.back())) {
      g.leading = num(0);
    } else if (tok == "Td" && operands.size() >= 2) {
      flush_text_run();
      const double txd =
          std::strtod(operands[operands.size() - 2].c_str(), nullptr);
      const double tyd = std::strtod(operands.back().c_str(), nullptr);
      g.tlm[4] += txd * g.tlm[0] + tyd * g.tlm[2];
      g.tlm[5] += txd * g.tlm[1] + tyd * g.tlm[3];
      std::copy(std::begin(g.tlm), std::end(g.tlm), g.tm);
      g.tlm_x = g.tlm[4];
      g.tlm_y = g.tlm[5];
      g.tx = g.tm[4];
      g.ty = g.tm[5];
    } else if (tok == "TD" && operands.size() >= 2) {
      flush_text_run();
      const double txd =
          std::strtod(operands[operands.size() - 2].c_str(), nullptr);
      const double tyd = std::strtod(operands.back().c_str(), nullptr);
      g.tlm[4] += txd * g.tlm[0] + tyd * g.tlm[2];
      g.tlm[5] += txd * g.tlm[1] + tyd * g.tlm[3];
      std::copy(std::begin(g.tlm), std::end(g.tlm), g.tm);
      g.tlm_x = g.tlm[4];
      g.tlm_y = g.tlm[5];
      g.tx = g.tm[4];
      g.ty = g.tm[5];
      g.leading = -tyd;
    } else if (tok == "T*") {
      flush_text_run();
      g.tlm[4] += -g.leading * g.tlm[2];
      g.tlm[5] += -g.leading * g.tlm[3];
      std::copy(std::begin(g.tlm), std::end(g.tlm), g.tm);
      g.tlm_x = g.tlm[4];
      g.tlm_y = g.tlm[5];
      g.tx = g.tm[4];
      g.ty = g.tm[5];
    } else if (tok == "Tm" && operands.size() >= 6) {
      flush_text_run();
      g.tm[0] = g.tlm[0] = num(5);
      g.tm[1] = g.tlm[1] = num(4);
      g.tm[2] = g.tlm[2] = num(3);
      g.tm[3] = g.tlm[3] = num(2);
      g.tm[4] = g.tlm[4] = num(1);
      g.tm[5] = g.tlm[5] = num(0);
      g.tlm_x = g.tlm[4];
      g.tlm_y = g.tlm[5];
      g.tx = g.tm[4];
      g.ty = g.tm[5];
    } else if (tok == "Tj" && !operands.empty() &&
               (operands.back()[0] == '(' || operands.back()[0] == '<')) {
      if (!g.raw_show.empty()) {
        flush_text_run();
      }
      if (!show_operand_string(operands.back())) {
        r.vectorizable = false;
      }
    } else if (tok == "TJ" && !operands.empty() && operands.back()[0] == '[') {
      if (!g.glyphs.empty() || !g.raw_show.empty()) {
        flush_text_run();
      }
      const std::string& arr = operands.back();
      if (arr.size() < 2 || arr.back() != ']') {
        r.vectorizable = false;  // unbalanced array → rasterize
      } else {
        g.raw_show = arr;
      }
    } else if (tok == "'" && !operands.empty() &&
               (operands.back()[0] == '(' || operands.back()[0] == '<')) {
      flush_text_run();
      g.tlm[4] += -g.leading * g.tlm[2];
      g.tlm[5] += -g.leading * g.tlm[3];
      std::copy(std::begin(g.tlm), std::end(g.tlm), g.tm);
      g.tlm_x = g.tlm[4];
      g.tlm_y = g.tlm[5];
      g.tx = g.tm[4];
      g.ty = g.tm[5];
      if (!show_operand_string(operands.back())) {
        r.vectorizable = false;
      }
    } else if (tok == "\"" && operands.size() >= 3 &&
               (operands.back()[0] == '(' || operands.back()[0] == '<')) {
      // ISO 32000-1 §9.4.3 Table 109: `aw ac string "` sets word spacing
      // (`Tw`) and character spacing (`Tc`) before executing `'`. The
      // glyph-clip emitter cannot preserve per-glyph spacing, so fail closed
      // to rasterization rather than approximating or dropping the text.
      const double aw = num(2);
      const double ac = num(1);
      if (!std::isfinite(aw) || !std::isfinite(ac)) {
        r.vectorizable = false;
        operands.clear();
        continue;
      }
      r.vectorizable = false;
      flush_text_run();
      g.word_space = aw;
      g.char_space = ac;
      g.tlm[4] += -g.leading * g.tlm[2];
      g.tlm[5] += -g.leading * g.tlm[3];
      std::copy(std::begin(g.tlm), std::end(g.tlm), g.tm);
      g.tlm_x = g.tlm[4];
      g.tlm_y = g.tlm[5];
      g.tx = g.tm[4];
      g.ty = g.tm[5];
      if (!show_operand_string(operands.back())) {
        r.vectorizable = false;
      }
    } else if (tok == "S" || tok == "s") {
      apply_pending_clip();
      emit_stroke(g.user_subpaths_f, /*close_paths=*/tok == "s");
      g.subpaths.clear();
      g.subpaths_f.clear();
      g.user_subpaths_f.clear();
    } else if (tok == "w" && !operands.empty()) {
      g.line_width = num(0);
    } else if (tok == "J" && !operands.empty()) {
      g.line_cap = static_cast<int>(num(0));
    } else if (tok == "j" && !operands.empty()) {
      g.line_join = static_cast<int>(num(0));
    } else if (tok == "M" && !operands.empty()) {
      g.miter_limit = num(0);
    } else if (tok == "d" && operands.size() >= 2) {
      std::vector<double> dash;
      if (ParseDashArray(operands[operands.size() - 2], &dash) &&
          IsNumber(operands.back())) {
        g.dash = std::move(dash);
        g.dash_phase = num(0);
      }
    } else if (tok == "RG" && operands.size() >= 3) {
      g.stroke_space = Space::kRGB;
      g.ClearStrokeColorSpaceState();
      g.stroke_color = {num(2), num(1), num(0)};
    } else if (tok == "G" && !operands.empty() && IsNumber(operands.back())) {
      const double v = num(0);
      g.stroke_space = Space::kGray;
      g.ClearStrokeColorSpaceState();
      g.stroke_color = {v};
    } else if (tok == "K" && operands.size() >= 4) {
      g.stroke_space = Space::kCMYK;
      g.ClearStrokeColorSpaceState();
      g.stroke_color = {num(3), num(2), num(1), num(0)};
    } else if (tok == "CS" && !operands.empty() && operands.back()[0] == '/') {
      g.ClearStrokeColorSpaceState();
      const std::string name = operands.back().substr(1);
      const auto it = name_to_cs.find(name);
      if (it != name_to_cs.end()) {
        g.stroke_space = it->second.space;
        g.stroke_spot = it->second.spot_name;
        g.stroke_cs_res_name = name;
        g.stroke_alt_space = it->second.alt_space;
        g.stroke_tint_c0 = it->second.tint_c0;
        g.stroke_tint_c1 = it->second.tint_c1;
        g.stroke_tint_n = it->second.tint_n;
        g.stroke_sep_fn_oid = it->second.sep_fn_oid;
        g.stroke_is_indexed = it->second.is_indexed;
        g.stroke_indexed_hival = it->second.indexed_hival;
        g.stroke_indexed_lookup = it->second.indexed_lookup;
        if (it->second.is_pattern) r.vectorizable = false;
      } else {
        r.vectorizable = false;
      }
    } else if ((tok == "SC" || tok == "SCN") && !operands.empty()) {
      for (const auto& operand : operands) {
        if (!operand.empty() && operand[0] == '/') {
          r.vectorizable = false;
          break;
        }
      }
      if (g.stroke_is_indexed && IsNumber(operands.back())) {
        const int idx = std::clamp(static_cast<int>(num(0)), 0, g.stroke_indexed_hival);
        const size_t nch = (g.stroke_space == Space::kCMYK)
                               ? 4
                               : ((g.stroke_space == Space::kRGB) ? 3 : 1);
        const size_t off = static_cast<size_t>(idx) * nch;
        if (off + nch <= g.stroke_indexed_lookup.size()) {
          g.stroke_color.resize(nch);
          for (size_t c = 0; c < nch; ++c) {
            g.stroke_color[c] =
                static_cast<double>(g.stroke_indexed_lookup[off + c]) / 255.0;
          }
        }
      } else if (g.stroke_space == Space::kDeviceN) {
        std::vector<double> parsed;
        bool all_numbers = true;
        for (const auto& operand : operands) {
          if (!IsNumber(operand)) {
            all_numbers = false;
            break;
          }
          parsed.push_back(std::strtod(operand.c_str(), nullptr));
        }
        if (all_numbers) {
          g.stroke_color = std::move(parsed);
        } else if (IsNumber(operands.back())) {
          g.stroke_color = {num(0)};
        }
      } else if (g.stroke_space == Space::kCMYK && operands.size() >= 4) {
        g.stroke_color = {num(3), num(2), num(1), num(0)};
      } else if (operands.size() >= 3) {
        g.stroke_color = {num(2), num(1), num(0)};
      } else if (IsNumber(operands.back())) {
        g.stroke_color = {num(0)};
      }
    } else if ((tok == "sc" || tok == "scn") && !operands.empty()) {
      for (const auto& operand : operands) {
        if (!operand.empty() && operand[0] == '/') {
          r.vectorizable = false;
          break;
        }
      }
      if (g.is_indexed && IsNumber(operands.back())) {
        const int idx = std::clamp(static_cast<int>(num(0)), 0, g.indexed_hival);
        const size_t nch =
            (g.space == Space::kCMYK) ? 4 : ((g.space == Space::kRGB) ? 3 : 1);
        const size_t off = static_cast<size_t>(idx) * nch;
        if (off + nch <= g.indexed_lookup.size()) {
          g.color.resize(nch);
          for (size_t c = 0; c < nch; ++c) {
            g.color[c] = static_cast<double>(g.indexed_lookup[off + c]) / 255.0;
          }
        }
      } else if (g.space == Space::kDeviceN &&
                 !g.devicen_colorant_names.empty()) {
        // Mixed-ink `/DeviceN`/`/NChannel`: map the ordered `scn` operands into
        // process CMYK and named spot tints by colourant name/order.
        const size_t n = g.devicen_colorant_names.size();
        if (operands.size() >= n) {
          g.cmyk = {0.0, 0.0, 0.0, 0.0};
          g.spot_tints.clear();
          for (size_t k = 0; k < n; ++k) {
            const double v = num(n - 1 - k);
            if (g.devicen_is_process[k]) {
              const int ci = g.devicen_cmyk_index[k];
              if (ci >= 0 && ci < 4) g.cmyk[static_cast<size_t>(ci)] = v;
            } else {
              g.spot_tints[UnescapePdfName(g.devicen_colorant_names[k])] = v;
            }
          }
          g.color = {g.cmyk[0], g.cmyk[1], g.cmyk[2], g.cmyk[3]};
        }
      } else if (g.space == Space::kDeviceN) {
        if (IsNumber(operands.back())) g.color = {num(0)};
      } else if (g.space == Space::kCMYK && operands.size() >= 4) {
        g.color = {num(3), num(2), num(1), num(0)};
      } else if (operands.size() >= 3) {
        g.color = {num(2), num(1), num(0)};
      } else if (IsNumber(operands.back())) {
        g.color = {num(0)};
      }
    } else if (tok == "c" && operands.size() >= 6 && !g.subpaths.empty() &&
               !g.subpaths.back().empty()) {
      r.has_curve = true;
      const Pt p0 = g.subpaths.back().back();
      const Pt p1 = apply(num(5), num(4));
      const Pt p2 = apply(num(3), num(2));
      const Pt p3 = apply(num(1), num(0));
      FlattenCurveSdk(p0, p1, p2, p3, 0.0625f, 0, &g.subpaths.back());
      if (!g.subpaths_f.empty() && !g.subpaths_f.back().empty()) {
        const Pt f1 = apply_f(static_cast<float>(num(5)), static_cast<float>(num(4)));
        const Pt f2 = apply_f(static_cast<float>(num(3)), static_cast<float>(num(2)));
        const Pt f3 = apply_f(static_cast<float>(num(1)), static_cast<float>(num(0)));
        g.subpaths_f.back().push_back(SdkSeg{2, f1, f2, f3});
      }
      if (!g.user_subpaths_f.empty() && !g.user_subpaths_f.back().empty()) {
        const Pt u1{static_cast<double>(static_cast<float>(num(5))),
                    static_cast<double>(static_cast<float>(num(4)))};
        const Pt u2{static_cast<double>(static_cast<float>(num(3))),
                    static_cast<double>(static_cast<float>(num(2)))};
        const Pt u3{static_cast<double>(static_cast<float>(num(1))),
                    static_cast<double>(static_cast<float>(num(0)))};
        g.user_subpaths_f.back().push_back(SdkSeg{2, u1, u2, u3});
      }
    } else if (tok == "v" && operands.size() >= 4 && !g.subpaths.empty() &&
               !g.subpaths.back().empty()) {
      r.has_curve = true;
      const Pt p0 = g.subpaths.back().back();
      const Pt p1 = p0;
      const Pt p2 = apply(num(3), num(2));
      const Pt p3 = apply(num(1), num(0));
      FlattenCurveSdk(p0, p1, p2, p3, 0.0625f, 0, &g.subpaths.back());
      if (!g.subpaths_f.empty() && !g.subpaths_f.back().empty()) {
        const Pt start_f = g.subpaths_f.back().back().kind == 2
                               ? g.subpaths_f.back().back().p2
                               : g.subpaths_f.back().back().p0;
        const Pt f2 = apply_f(static_cast<float>(num(3)), static_cast<float>(num(2)));
        const Pt f3 = apply_f(static_cast<float>(num(1)), static_cast<float>(num(0)));
        g.subpaths_f.back().push_back(SdkSeg{2, start_f, f2, f3});
      }
      if (!g.user_subpaths_f.empty() && !g.user_subpaths_f.back().empty()) {
        const Pt start = g.user_subpaths_f.back().back().kind == 2
                             ? g.user_subpaths_f.back().back().p2
                             : g.user_subpaths_f.back().back().p0;
        const Pt u2{static_cast<double>(static_cast<float>(num(3))),
                    static_cast<double>(static_cast<float>(num(2)))};
        const Pt u3{static_cast<double>(static_cast<float>(num(1))),
                    static_cast<double>(static_cast<float>(num(0)))};
        g.user_subpaths_f.back().push_back(SdkSeg{2, start, u2, u3});
      }
    } else if (tok == "y" && operands.size() >= 4 && !g.subpaths.empty() &&
               !g.subpaths.back().empty()) {
      r.has_curve = true;
      const Pt p0 = g.subpaths.back().back();
      const Pt p1 = apply(num(3), num(2));
      const Pt p3 = apply(num(1), num(0));
      FlattenCurveSdk(p0, p1, p3, p3, 0.0625f, 0, &g.subpaths.back());
      if (!g.subpaths_f.empty() && !g.subpaths_f.back().empty()) {
        const Pt f1 = apply_f(static_cast<float>(num(3)), static_cast<float>(num(2)));
        const Pt f3 = apply_f(static_cast<float>(num(1)), static_cast<float>(num(0)));
        g.subpaths_f.back().push_back(SdkSeg{2, f1, f3, f3});
      }
      if (!g.user_subpaths_f.empty() && !g.user_subpaths_f.back().empty()) {
        const Pt u1{static_cast<double>(static_cast<float>(num(3))),
                    static_cast<double>(static_cast<float>(num(2)))};
        const Pt u3{static_cast<double>(static_cast<float>(num(1))),
                    static_cast<double>(static_cast<float>(num(0)))};
        g.user_subpaths_f.back().push_back(SdkSeg{2, u1, u3, u3});
      }
    }
    operands.clear();
  }
  return r;
}

/// Serializes composited regions as vector fills in their colour space. Each
/// region is emitted as one fill over its subpaths (outer boundary + holes),
/// so adjacent same-colour faces merged in the plane map carry no shared edge.
Obj* FindObj(std::vector<Obj>* objs, int oid);

/// Finds the nearest `/Resources` dictionary on a page or its `/Pages`
/// ancestors (ISO 32000-1 §7.7.3.4). Returns the resolved dictionary text and,
/// for an indirect `/Resources N 0 R`, its target object id; inline resources
/// report `out_res_oid = -1`.
bool FindInheritedPageResources(std::vector<Obj>* objs, const Obj* page,
                                std::string* out_res_dict,
                                int* out_res_oid) {
  if (out_res_dict != nullptr) out_res_dict->clear();
  if (out_res_oid != nullptr) *out_res_oid = -1;
  if (objs == nullptr || page == nullptr) return false;
  std::set<int> visited;
  const Obj* cur = page;
  for (int depth = 0; depth < 32 && cur != nullptr; ++depth) {
    if (cur->oid > 0 && !visited.insert(cur->oid).second) break;
    size_t rvs = 0, rve = 0;
    if (FindTopLevelDictValue(cur->dict, "/Resources", &rvs, &rve)) {
      const std::string_view rval =
          std::string_view(cur->dict).substr(rvs, rve - rvs);
      const size_t p = SkipPdfSpacesAndComments(rval, 0);
      if (p + 1 < rval.size() && rval[p] == '<' && rval[p + 1] == '<') {
        if (out_res_dict != nullptr) *out_res_dict = Trim(rval.substr(p));
        if (out_res_oid != nullptr) *out_res_oid = -1;
        return true;
      }
      const int roid = ParseRefToken(rval.substr(p));
      if (roid > 0) {
        if (Obj* ro = FindObj(objs, roid)) {
          if (out_res_dict != nullptr) *out_res_dict = Trim(ro->dict);
          if (out_res_oid != nullptr) *out_res_oid = roid;
          return true;
        }
      }
    }
    const int parent = FindRef(cur->dict, "/Parent");
    if (parent <= 0) break;
    cur = FindObj(objs, parent);
  }
  return false;
}

/// Registers a `/DeviceN` colour space (plus its `/FunctionType 4` tint
/// transform) in `page`'s `/Resources /ColorSpace` dictionary and returns the
/// assigned resource name (without leading slash).
/// Encodes spaces and PDF delimiters as `#XX` hex escapes per ISO 32000-1 §7.3.5.
std::string EscapePdfName(std::string_view raw) {
  std::string out;
  out.reserve(raw.size());
  for (unsigned char c : raw) {
    if (c <= 0x20 || c >= 0x7F || c == '#' || IsPdfDelim(c)) {
      char buf[4];
      std::snprintf(buf, sizeof(buf), "#%02X", c);
      out += buf;
    } else {
      out.push_back(static_cast<char>(c));
    }
  }
  return out;
}

/// Collects top-level keys of a PDF dictionary using token-aware parsing.
void CollectTopLevelDictKeys(std::string_view dict, std::set<std::string>* keys) {
  if (keys == nullptr) return;
  size_t pos = SkipPdfSpacesAndComments(dict, 0);
  if (pos + 1 < dict.size() && dict[pos] == '<' && dict[pos + 1] == '<') {
    pos += 2;
  } else {
    return;
  }
  while (pos < dict.size()) {
    pos = SkipPdfSpacesAndComments(dict, pos);
    if (pos >= dict.size()) break;
    if (pos + 1 < dict.size() && dict[pos] == '>' && dict[pos + 1] == '>') break;
    if (dict[pos] != '/') {
      const size_t next = SkipPdfValue(dict, pos);
      if (next <= pos) break;
      pos = next;
      continue;
    }
    const size_t key_end = SkipPdfValue(dict, pos);
    if (key_end <= pos) break;
    keys->insert(std::string(dict.substr(pos + 1, key_end - pos - 1)));
    const size_t vstart = SkipPdfSpacesAndComments(dict, key_end);
    const size_t vend = SkipPdfValue(dict, vstart);
    if (vend <= vstart) break;
    pos = vend;
  }
}

std::string RegisterDeviceNColorSpace(
    int page_oid, std::vector<Obj>* objs,
    const std::vector<std::string>& spots,
    const std::map<std::string, ColorSpaceInfo>& cs_by_spot,
    std::map<std::string, std::string>* cache,
    bool has_process = true,
    std::map<std::string, int>* oid_cache = nullptr,
    int* out_dn_oid = nullptr,
    const ColorManager* color_mgr = nullptr,
    std::string* error_out = nullptr,
    const std::array<double, 4>* fixed_cmyk = nullptr) {
  std::string key = has_process ? "P|" : "S|";
  for (const std::string& sn : spots) {
    key += UnescapePdfName(sn);
    key += '|';
  }
  if (fixed_cmyk != nullptr) {
    key += "F|";
    for (size_t k = 0; k < 4; ++k) {
      key += Fmt((*fixed_cmyk)[k]);
      key += ',';
    }
    key += '|';
  }
  const auto cit = cache->find(key);
  if (cit != cache->end()) {
    if (out_dn_oid != nullptr && oid_cache != nullptr) {
      const auto oit = oid_cache->find(key);
      if (oit != oid_cache->end()) *out_dn_oid = oit->second;
    }
    return cit->second;
  }

  int max_oid = 0;
  for (const Obj& o : *objs) max_oid = std::max(max_oid, o.oid);

  auto find_spot = [&](const std::string& sn) -> const ColorSpaceInfo* {
    auto it = cs_by_spot.find(sn);
    if (it == cs_by_spot.end()) it = cs_by_spot.find(UnescapePdfName(sn));
    if (it == cs_by_spot.end()) it = cs_by_spot.find(EscapePdfName(sn));
    return (it != cs_by_spot.end()) ? &it->second : nullptr;
  };

  if (out_dn_oid != nullptr) *out_dn_oid = -1;
  for (const std::string& spot : spots) {
    const ColorSpaceInfo* info = find_spot(spot);
    if (info == nullptr) {
      if (error_out != nullptr) *error_out = "Missing Separation definition for /" + spot;
      return "";
    }
    if (info->sep_fn_oid <= 0) continue;
    const Obj* function = FindObj(objs, info->sep_fn_oid);
    double type = -1.0;
    std::vector<double> domain, range;
    if (function == nullptr ||
        !TopLevelDictNumber(function->dict, "/FunctionType", &type) || type != 2.0 ||
        !ParseTopLevelNumberArray(function->dict, "/Domain", objs, 0, 0.0, &domain) ||
        domain != std::vector<double>{0.0, 1.0} ||
        !ParseTopLevelNumberArray(function->dict, "/Range", objs, 0, 0.0, &range)) {
      if (error_out != nullptr) {
        *error_out = "Cannot synthesize DeviceN without approximating the tint function for /" + spot;
      }
      return "";
    }
    if (!range.empty()) {
      const size_t channels = info->tint_c0.size();
      if (range.size() != channels * 2 || info->tint_c1.size() != channels) {
        if (error_out != nullptr) {
          *error_out =
              "Cannot synthesize DeviceN: invalid /Range or /C1 channel count for /" + spot;
        }
        return "";
      }
      for (size_t i = 0; i < channels; ++i) {
        if (std::min(info->tint_c0[i], info->tint_c1[i]) < range[2 * i] ||
            std::max(info->tint_c0[i], info->tint_c1[i]) > range[2 * i + 1]) {
          if (error_out != nullptr) {
            *error_out =
                "Cannot synthesize DeviceN without approximating clipped /Range for /" + spot;
          }
          return "";
        }
      }
    }
  }

  const int n_spots = static_cast<int>(spots.size());
  const int n_process = has_process ? 4 : 0;
  const int total_in = n_process + n_spots;

  auto clamp01 = [](double v) { return std::max(0.0, std::min(1.0, v)); };
  auto spot_cmyk_endpoints = [&](const ColorSpaceInfo* info,
                                 std::array<double, 4>* c0,
                                 std::array<double, 4>* c1) -> bool {
    *c0 = {0.0, 0.0, 0.0, 0.0};
    *c1 = {0.0, 0.0, 0.0, 0.0};
    if (info == nullptr) return true;
    if (info->alt_space == Space::kCMYK) {
      for (size_t k = 0; k < 4; ++k) {
        (*c0)[k] = k < info->tint_c0.size() ? info->tint_c0[k] : 0.0;
        (*c1)[k] = k < info->tint_c1.size() ? info->tint_c1[k] : 0.0;
      }
      return true;
    }
    if (info->alt_space == Space::kGray) {
      const double g0 = info->tint_c0.empty() ? 1.0 : info->tint_c0[0];
      const double g1 = info->tint_c1.empty() ? 0.0 : info->tint_c1[0];
      (*c0)[3] = clamp01(1.0 - g0);
      (*c1)[3] = clamp01(1.0 - g1);
      return true;
    }
    if (info->alt_space == Space::kRGB) {
      if (color_mgr == nullptr || !color_mgr->ok()) {
        if (error_out != nullptr) {
          *error_out =
              "RGB spot alternate requires a valid CMYK OutputIntent ICC "
              "profile";
        }
        return false;
      }
      auto comp = [](const std::vector<double>& v, size_t i) {
        return i < v.size() ? v[i] : 0.0;
      };
      if (!color_mgr->RgbToCmyk(comp(info->tint_c0, 0),
                                comp(info->tint_c0, 1),
                                comp(info->tint_c0, 2), c0) ||
          !color_mgr->RgbToCmyk(comp(info->tint_c1, 0),
                                comp(info->tint_c1, 1),
                                comp(info->tint_c1, 2), c1)) {
        if (error_out != nullptr) {
          *error_out =
              "RGB spot alternate ICC conversion failed (no approximate "
              "fallback)";
        }
        return false;
      }
      return true;
    }
    return true;
  };

  // Build Type 4 PostScript calculator mapping the DeviceN components to the
  // DeviceCMYK alternate (C M Y K). When a flattened Difference/Exclusion spot
  // region has a baked visual CMYK composite, emit a constant alternate so
  // CMYK renderers match the original composited appearance while separation
  // devices still receive the process + spot plates.
  std::string ps;
  if (fixed_cmyk != nullptr) {
    ps = "{ ";
    for (int k = 0; k < total_in; ++k) ps += "pop ";
    for (int ch = 0; ch < 4; ++ch) {
      const double v =
          std::max(0.0, std::min(1.0, (*fixed_cmyk)[static_cast<size_t>(ch)]));
      ps += Fmt(v) + " ";
    }
    ps += "}";
  } else {
    ps = "{ ";
    for (int ch = 0; ch < 4; ++ch) {
      if (n_process > 0) {
        ps += std::to_string(total_in - 1) + " index ";
      } else {
        ps += "0 ";
      }
      for (int si = 0; si < n_spots; ++si) {
        double c0 = 0.0;
        double c1 = 0.0;
        double n = 1.0;
        if (const ColorSpaceInfo* info = find_spot(spots[si])) {
          std::array<double, 4> endpoint0, endpoint1;
          if (!spot_cmyk_endpoints(info, &endpoint0, &endpoint1)) return "";
          c0 = endpoint0[static_cast<size_t>(ch)];
          c1 = endpoint1[static_cast<size_t>(ch)];
          n = info->tint_n;
        }
        if (c0 == 0.0 && c1 == 0.0) continue;
        const int idx = total_in - n_process - si + ch;
        if (c0 == 0.0 && n == 1.0) {
          ps += std::to_string(idx) + " index " + Fmt(c1) + " mul add ";
        } else if (c1 == c0) {
          ps += Fmt(c0) + " add ";
        } else {
          ps += std::to_string(idx) + " index ";
          if (n != 1.0) ps += Fmt(n) + " exp ";
          const double diff = c1 - c0;
          if (diff != 0.0) ps += Fmt(diff) + " mul ";
          if (c0 != 0.0) ps += Fmt(c0) + " add ";
          ps += "add ";
        }
      }
      ps += "dup 1 gt { pop 1 } if dup 0 lt { pop 0 } if ";
    }
    ps += std::to_string(total_in + 4) + " 4 roll ";
    for (int k = 0; k < total_in; ++k) ps += "pop ";
    ps += "}";
  }

  std::string domain = "[";
  for (int i = 0; i < total_in; ++i) {
    if (i) domain += ' ';
    domain += "0 1";
  }
  domain += "]";

  int next_oid = max_oid + 1;
  const int fn_oid = next_oid++;

  Obj fn_obj;
  fn_obj.oid = fn_oid;
  fn_obj.gen = 0;
  fn_obj.is_stream = true;
  fn_obj.raw_stream = ps;
  fn_obj.dict = "<< /FunctionType 4 /Domain " + domain +
                " /Range [0 1 0 1 0 1 0 1] /Length " +
                std::to_string(ps.size()) + " >>";
  objs->push_back(std::move(fn_obj));

  // Per-spot `/Separation` definitions for `/Attributes /Colorants`. Reuse the
  // original separation tint-function object (byte-consistent with any
  // standalone `/Separation` of the same name) when its alternate is
  // DeviceCMYK; otherwise construct a deterministic Type 2 function from the
  // parsed C0/C1/N so X-1a output always carries a DeviceCMYK alternate.
  std::string names = has_process ? "/Cyan /Magenta /Yellow /Black" : "";
  std::string colorants = "/Colorants << ";
  for (const std::string& sn : spots) {
    if (!names.empty()) names += ' ';
    names += "/" + EscapePdfName(UnescapePdfName(sn));
    const ColorSpaceInfo* info = find_spot(sn);
    int sep_oid = -1;
    if (info != nullptr && info->sep_fn_oid > 0 &&
        info->alt_space == Space::kCMYK &&
        FindObj(objs, info->sep_fn_oid) != nullptr) {
      sep_oid = info->sep_fn_oid;
    } else {
      std::array<double, 4> v0, v1;
      if (!spot_cmyk_endpoints(info, &v0, &v1)) return "";
      const double nn = (info != nullptr) ? info->tint_n : 1.0;
      sep_oid = next_oid++;
      Obj sep_fn;
      sep_fn.oid = sep_oid;
      sep_fn.gen = 0;
      std::string c0s = "[", c1s = "[";
      for (size_t k = 0; k < 4; ++k) {
        if (k) { c0s += ' '; c1s += ' '; }
        c0s += Fmt(v0[k]);
        c1s += Fmt(v1[k]);
      }
      c0s += "]";
      c1s += "]";
      sep_fn.dict = "<< /FunctionType 2 /Domain [0 1] /N " + Fmt(nn) +
                    " /C0 " + c0s + " /C1 " + c1s + " >>";
      objs->push_back(std::move(sep_fn));
    }
    colorants += "/" + EscapePdfName(UnescapePdfName(sn)) +
                 " [ /Separation /" + EscapePdfName(UnescapePdfName(sn)) +
                 " /DeviceCMYK " + std::to_string(sep_oid) + " 0 R ] ";
  }
  colorants += ">> ";

  // ISO 15930-1:2001 §2 (PDF 1.3 base) & ISO 32000-1:2008 §8.6.6.5 Table 71:
  // Omit PDF 1.6 /Subtype /NChannel and /Process keys in PDF/X-1a output.
  std::string attrs = " << " + colorants + ">>";

  names = "[" + names + "]";

  const int dn_oid = next_oid++;
  Obj dn_obj;
  dn_obj.oid = dn_oid;
  dn_obj.gen = 0;
  dn_obj.dict = "[/DeviceN " + names + " /DeviceCMYK " +
                std::to_string(fn_oid) + " 0 R " + attrs + "]";
  objs->push_back(std::move(dn_obj));

  // Re-fetch `page` after pushing new objects onto `objs` (may reallocate).
  Obj* page = FindObj(objs, page_oid);
  if (out_dn_oid != nullptr) *out_dn_oid = dn_oid;
  if (oid_cache != nullptr) (*oid_cache)[key] = dn_oid;
  if (page == nullptr) {
    const std::string cs_name = "DN" + std::to_string(cache->size() + 1);
    (*cache)[key] = cs_name;
    return cs_name;
  }

  bool has_resources = false;
  bool resources_inline = false;
  size_t rvs = 0, rve = 0;
  Obj* target_res = page;
  if (FindTopLevelDictValue(page->dict, "/Resources", &rvs, &rve)) {
    has_resources = true;
    const std::string_view rval =
        std::string_view(page->dict).substr(rvs, rve - rvs);
    if (rval.size() >= 2 && rval[0] == '<' && rval[1] == '<') {
      resources_inline = true;
    } else {
      const int roid = ParseRefToken(rval);
      if (roid >= 0) {
        if (Obj* ro = FindObj(objs, roid)) target_res = ro;
        else has_resources = false;
      } else {
        has_resources = false;
      }
    }
  }
  // Pick a guaranteed unused `/DN<k>` resource name inside the resolved
  // resources dictionary, checking actual parsed dictionary keys (not substring
  // `/DN1 ` which misses `/DN1[`, `/DN1<<` or indirect ColorSpace dictionaries).
  std::set<std::string> existing_keys;
  auto collect_color_space_keys = [&](std::string_view res_dict_view) {
    CollectTopLevelDictKeys(res_dict_view, &existing_keys);
    size_t color_vs = 0, color_ve = 0;
    if (!FindTopLevelDictValue(res_dict_view, "/ColorSpace", &color_vs,
                               &color_ve)) {
      return;
    }
    const std::string_view cval =
        res_dict_view.substr(color_vs, color_ve - color_vs);
    if (cval.size() >= 2 && cval[0] == '<' && cval[1] == '<') {
      CollectTopLevelDictKeys(cval, &existing_keys);
      return;
    }
    const int coid = ParseRefToken(cval);
    if (coid >= 0) {
      if (Obj* co = FindObj(objs, coid)) {
        CollectTopLevelDictKeys(co->dict, &existing_keys);
      }
    }
  };
  if (has_resources) {
    if (resources_inline) {
      collect_color_space_keys(
          std::string_view(page->dict).substr(rvs, rve - rvs));
    } else {
      collect_color_space_keys(target_res->dict);
    }
  }
  std::string inherited_res;
  int inherited_res_oid = -1;
  if (!has_resources &&
      FindInheritedPageResources(objs, page, &inherited_res,
                                 &inherited_res_oid) &&
      !inherited_res.empty()) {
    collect_color_space_keys(inherited_res);
  }
  std::string cs_name;
  for (size_t k = cache->size() + 1;; ++k) {
    cs_name = "DN" + std::to_string(k);
    if (existing_keys.count(cs_name) == 0) break;
  }
  const std::string entry = "/" + cs_name + " " + std::to_string(dn_oid) + " 0 R ";
  auto insert_entry_into_res_dict = [&](std::string* res_dict) -> bool {
    if (res_dict == nullptr) return false;
    size_t cvs = 0, cve = 0;
    if (FindTopLevelDictValue(*res_dict, "/ColorSpace", &cvs, &cve)) {
      const std::string_view cval =
          std::string_view(*res_dict).substr(cvs, cve - cvs);
      const size_t cp = SkipPdfSpacesAndComments(cval, 0);
      if (cp + 1 < cval.size() && cval[cp] == '<' && cval[cp + 1] == '<') {
        res_dict->insert(cvs + cp + 2, " " + entry);
        return true;
      }
      const int coid = ParseRefToken(cval.substr(cp));
      if (coid < 0) return false;
      Obj* co = FindObj(objs, coid);
      if (co == nullptr) return false;
      std::string cloned = co->dict;
      const size_t open = cloned.find("<<");
      if (open == std::string::npos) return false;
      cloned.insert(open + 2, " " + entry);
      const int new_co_oid = next_oid++;
      Obj new_co;
      new_co.oid = new_co_oid;
      new_co.gen = 0;
      new_co.dict = std::move(cloned);
      objs->push_back(std::move(new_co));
      res_dict->replace(cvs, cve - cvs,
                        " " + std::to_string(new_co_oid) + " 0 R ");
      return true;
    }
    const size_t open = res_dict->find("<<");
    if (open == std::string::npos) return false;
    res_dict->insert(open + 2, " /ColorSpace << " + entry + ">> ");
    return true;
  };
  if (resources_inline) {
    const std::string_view rval =
        std::string_view(page->dict).substr(rvs, rve - rvs);
    size_t cvs = 0, cve = 0;
    if (FindTopLevelDictValue(rval, "/ColorSpace", &cvs, &cve)) {
      const std::string_view cval = rval.substr(cvs, cve - cvs);
      if (cval.size() >= 2 && cval[0] == '<' && cval[1] == '<') {
        page->dict.insert(rvs + cvs + 2, " " + entry);
      } else {
        const int coid = ParseRefToken(cval);
        if (coid >= 0) {
          if (Obj* co = FindObj(objs, coid)) {
            const size_t p = co->dict.find("<<");
            if (p != std::string::npos) co->dict.insert(p + 2, " " + entry);
          }
        }
      }
    } else {
      page->dict.insert(rvs + 2, " /ColorSpace << " + entry + ">> ");
    }
  } else if (has_resources) {
    const size_t cs_pos = target_res->dict.find("/ColorSpace");
    if (cs_pos != std::string::npos) {
      size_t cvs = 0, cve = 0;
      if (FindTopLevelDictValue(target_res->dict, "/ColorSpace", &cvs, &cve)) {
        const std::string_view cval =
            std::string_view(target_res->dict).substr(cvs, cve - cvs);
        if (cval.size() >= 2 && cval[0] == '<' && cval[1] == '<') {
          target_res->dict.insert(cvs + 2, " " + entry);
        } else {
          const int coid = ParseRefToken(cval);
          if (coid >= 0) {
            if (Obj* co = FindObj(objs, coid)) {
              const size_t p = co->dict.find("<<");
              if (p != std::string::npos) co->dict.insert(p + 2, " " + entry);
            }
          }
        }
      } else {
        const size_t p = target_res->dict.find("<<", cs_pos);
        if (p != std::string::npos) target_res->dict.insert(p + 2, " " + entry);
      }
    } else {
      const size_t p = target_res->dict.find("<<");
      if (p != std::string::npos) {
        target_res->dict.insert(p + 2, " /ColorSpace << " + entry + ">> ");
      }
    }
  } else {
    if (!inherited_res.empty()) {
      std::string copied = inherited_res;
      if (!insert_entry_into_res_dict(&copied)) {
        if (error_out != nullptr) {
          *error_out =
              "Cannot attach DeviceN color space to inherited page resources";
        }
        return "";
      }
      const int new_res_oid = next_oid++;
      Obj new_res;
      new_res.oid = new_res_oid;
      new_res.gen = 0;
      new_res.dict = std::move(copied);
      objs->push_back(std::move(new_res));
      Obj* fresh_page = FindObj(objs, page_oid);
      if (fresh_page != nullptr) {
        const size_t open = fresh_page->dict.find("<<");
        if (open != std::string::npos) {
          fresh_page->dict.insert(
              open + 2,
              " /Resources " + std::to_string(new_res_oid) + " 0 R ");
        }
      }
      (*cache)[key] = cs_name;
      return cs_name;
    }
    const size_t p = page->dict.find("<<");
    if (p != std::string::npos) {
      page->dict.insert(p + 2,
                        " /Resources << /ColorSpace << " + entry + ">> >> ");
    }
  }

  (*cache)[key] = cs_name;
  return cs_name;
}

/// Strips PDF 1.6 DeviceN attribute keys from an attributes dictionary string.
void ScrubDeviceNAttributesDict(std::string* attrs) {
  *attrs = StripDictEntry(std::move(*attrs), "/Subtype");
  *attrs = StripDictEntry(std::move(*attrs), "/Process");
  *attrs = StripDictEntry(std::move(*attrs), "/MixingHints");
}

/// Classifies a Separation alternate space after resolving indirect objects.
enum class AlternateSpaceKind {
  kDeviceCMYK,
  kDeviceGray,
  kDeviceRGB,
  kLab,
  kCalGray,
  kCalRGB,
  kICCBased,
  kUnsupported,
};

/// Resolves an indirect reference chain and classifies the resulting alternate
/// color-space token (direct name, inline array, or indirect target).
///
/// @param alt  Alternate-space PDF value text.
/// @param objs Document objects for indirect references.
/// @param out  Receives the alternate-space kind.
/// @returns True when the alternate could be classified.
bool ClassifyAlternateSpace(std::string_view alt, std::vector<Obj>* objs,
                            AlternateSpaceKind* out) {
  std::string current(alt);
  for (int depth = 0; depth < 8; ++depth) {
    const size_t p = SkipPdfSpacesAndComments(current, 0);
    if (p >= current.size() || !std::isdigit(static_cast<unsigned char>(current[p]))) {
      break;
    }
    const int oid = ParseRefToken(current.substr(p));
    if (oid < 0) break;
    if (objs == nullptr) return false;
    const Obj* target = FindObj(objs, oid);
    if (target == nullptr) return false;
    current = target->dict;
  }
  size_t p = SkipPdfSpacesAndComments(current, 0);
  if (p >= current.size()) return false;
  if (current[p] == '[') {
    p = SkipPdfSpacesAndComments(current, p + 1);
  }
  std::string name;
  if (!ReadColorSpaceNameToken(current, &p, &name)) return false;
  if (name == "DeviceCMYK") {
    *out = AlternateSpaceKind::kDeviceCMYK;
  } else if (name == "DeviceGray") {
    *out = AlternateSpaceKind::kDeviceGray;
  } else if (name == "DeviceRGB") {
    *out = AlternateSpaceKind::kDeviceRGB;
  } else if (name == "Lab") {
    *out = AlternateSpaceKind::kLab;
  } else if (name == "CalGray") {
    *out = AlternateSpaceKind::kCalGray;
  } else if (name == "CalRGB") {
    *out = AlternateSpaceKind::kCalRGB;
  } else if (name == "ICCBased") {
    *out = AlternateSpaceKind::kICCBased;
  } else {
    *out = AlternateSpaceKind::kUnsupported;
  }
  return true;
}

/// Details of a Separation/DeviceN alternate colour space.
struct AlternateSpaceDetails {
  AlternateSpaceKind kind = AlternateSpaceKind::kUnsupported;
  std::string param_dict;
  std::string icc_bytes;
  int icc_channels = 0;
  std::string error;
};

/// Resolves and classifies an alternate colour-space token, including
/// CalGray/CalRGB parameter dictionaries and ICCBased profile streams.
bool ParseAlternateSpaceDetails(std::string_view alt, std::vector<Obj>* objs,
                                AlternateSpaceDetails* out) {
  if (out == nullptr) return false;
  out->kind = AlternateSpaceKind::kUnsupported;
  std::string current(alt);
  for (int depth = 0; depth < 8; ++depth) {
    const size_t p = SkipPdfSpacesAndComments(current, 0);
    if (p >= current.size() || !std::isdigit(static_cast<unsigned char>(current[p]))) {
      break;
    }
    const int oid = ParseRefToken(current.substr(p));
    if (oid < 0 || objs == nullptr) return false;
    const Obj* target = FindObj(objs, oid);
    if (target == nullptr) return false;
    current = target->dict;
  }
  size_t p = SkipPdfSpacesAndComments(current, 0);
  if (p >= current.size()) return false;
  if (current[p] == '[') p = SkipPdfSpacesAndComments(current, p + 1);
  size_t name_pos = p;
  std::string name;
  if (!ReadColorSpaceNameToken(current, &name_pos, &name)) return false;
  if (name == "DeviceCMYK") out->kind = AlternateSpaceKind::kDeviceCMYK;
  else if (name == "DeviceGray") out->kind = AlternateSpaceKind::kDeviceGray;
  else if (name == "DeviceRGB") out->kind = AlternateSpaceKind::kDeviceRGB;
  else if (name == "Lab") out->kind = AlternateSpaceKind::kLab;
  else if (name == "CalGray") out->kind = AlternateSpaceKind::kCalGray;
  else if (name == "CalRGB") out->kind = AlternateSpaceKind::kCalRGB;
  else if (name == "ICCBased") out->kind = AlternateSpaceKind::kICCBased;
  else out->kind = AlternateSpaceKind::kUnsupported;
  if (out->kind == AlternateSpaceKind::kCalGray ||
      out->kind == AlternateSpaceKind::kCalRGB ||
      out->kind == AlternateSpaceKind::kICCBased) {
    size_t vp = SkipPdfSpacesAndComments(current, name_pos);
    if (vp >= current.size()) return false;
    const size_t ve = SkipPdfValue(current, vp);
    if (ve <= vp) return false;
    const std::string_view val(current.data() + vp, ve - vp);
    std::string target_dict;
    const Obj* target_obj = nullptr;
    if (val.size() >= 2 && val[0] == '<' && val[1] == '<') {
      target_dict = std::string(val);
    } else {
      const int oid = ParseRefToken(val);
      if (oid >= 0 && objs != nullptr) target_obj = FindObj(objs, oid);
      if (target_obj != nullptr) target_dict = target_obj->dict;
    }
    if (out->kind == AlternateSpaceKind::kICCBased) {
      if (target_obj == nullptr || !target_obj->is_stream) {
        out->error = "ICCBased alternate profile stream is missing";
        return false;
      }
      if (!DecodeStream(*target_obj, &out->icc_bytes) || out->icc_bytes.empty()) {
        out->error = "ICCBased alternate profile stream cannot be decoded";
        return false;
      }
      double n = 0.0;
      if (!TopLevelDictNumber(target_dict, "/N", &n) || n < 1.0 ||
          n > 4.0 || std::floor(n) != n) {
        out->error = "ICCBased alternate profile has invalid /N";
        return false;
      }
      out->icc_channels = static_cast<int>(n);
    } else {
      if (target_dict.empty()) {
        out->error = "CalGray/CalRGB alternate parameter dictionary is missing";
        return false;
      }
      out->param_dict = std::move(target_dict);
    }
  }
  return true;
}

/// Converts Separation/DeviceN Type-2 tint endpoints in a non-CMYK alternate
/// space to exact DeviceCMYK endpoints through the OutputIntent ICC profile.
bool ConvertAlternateType2ToCmyk(const AlternateSpaceDetails& details,
                                 const std::string& fn_slice,
                                 std::vector<Obj>* objs,
                                 const ColorManager* color_mgr,
                                 std::vector<double>* out_c0,
                                 std::vector<double>* out_c1,
                                 double* out_n, std::string* error_out) {
  int channels = 0;
  switch (details.kind) {
    case AlternateSpaceKind::kDeviceRGB:
    case AlternateSpaceKind::kLab:
    case AlternateSpaceKind::kCalRGB:
      channels = 3;
      break;
    case AlternateSpaceKind::kCalGray:
      channels = 1;
      break;
    case AlternateSpaceKind::kICCBased:
      channels = details.icc_channels;
      break;
    default:
      return false;
  }
  if (color_mgr == nullptr || !color_mgr->ok()) {
    if (error_out != nullptr) {
      *error_out = "Alternate colour space conversion requires a valid CMYK OutputIntent ICC profile";
    }
    return false;
  }
  std::vector<double> tint_c0, tint_c1;
  double tint_n = 1.0;
  int sep_fn_oid = -1;
  bool is_exact_type2 = false;
  if (!ParseSeparationTint(fn_slice, objs, channels, &tint_c0, &tint_c1,
                           &tint_n, &sep_fn_oid, &is_exact_type2) ||
      !is_exact_type2) {
    if (error_out != nullptr) {
      *error_out = "Non-Type-2 alternate tint function cannot be losslessly converted to CMYK in PDF/X-1a";
    }
    return false;
  }
  auto comp = [](const std::vector<double>& v, size_t i) {
    return i < v.size() ? v[i] : 0.0;
  };
  auto convert = [&](const std::vector<double>& in,
                     std::array<double, 4>* out) -> bool {
    switch (details.kind) {
      case AlternateSpaceKind::kDeviceRGB:
        return color_mgr->RgbToCmyk(comp(in, 0), comp(in, 1), comp(in, 2), out);
      case AlternateSpaceKind::kLab:
        return color_mgr->LabToCmyk(comp(in, 0), comp(in, 1), comp(in, 2), out);
      case AlternateSpaceKind::kCalGray: {
        double gamma = 1.0;
        std::vector<double> gammas;
        std::vector<double> wp;
        if (ParseTopLevelNumberArray(details.param_dict, "/Gamma", objs, 1,
                                     1.0, &gammas) && !gammas.empty()) {
          gamma = gammas[0];
        }
        if (!ParseTopLevelNumberArray(details.param_dict, "/WhitePoint", objs, 3,
                                      1.0, &wp) || wp.size() < 3) {
          wp = {0.9505, 1.0, 1.089};
        }
        return color_mgr->CalGrayToCmyk(comp(in, 0), gamma, wp.data(), out);
      }
      case AlternateSpaceKind::kCalRGB: {
        std::vector<double> gammas, matrix, wp;
        if (!ParseTopLevelNumberArray(details.param_dict, "/Gamma", objs, 3,
                                      1.0, &gammas) || gammas.size() < 3) {
          gammas = {1.0, 1.0, 1.0};
        }
        if (!ParseTopLevelNumberArray(details.param_dict, "/Matrix", objs, 9,
                                      0.0, &matrix) || matrix.size() < 9) {
          matrix = {1,0,0, 0,1,0, 0,0,1};
        }
        if (!ParseTopLevelNumberArray(details.param_dict, "/WhitePoint", objs, 3,
                                      1.0, &wp) || wp.size() < 3) {
          wp = {0.9505, 1.0, 1.089};
        }
        const double rgb[3] = {comp(in, 0), comp(in, 1), comp(in, 2)};
        return color_mgr->CalRgbToCmyk(rgb, gammas.data(), matrix.data(), wp.data(), out);
      }
      case AlternateSpaceKind::kICCBased: {
        double vals[4] = {0.0, 0.0, 0.0, 0.0};
        for (int i = 0; i < channels && i < 4; ++i) vals[i] = comp(in, i);
        return color_mgr->IccBytesToCmyk(details.icc_bytes, channels, vals, out);
      }
      default:
        return false;
    }
  };
  std::array<double, 4> c0{}, c1{};
  if (!convert(tint_c0, &c0) || !convert(tint_c1, &c1)) {
    if (error_out != nullptr) {
      *error_out = "Alternate colour space ICC conversion failed (no approximate fallback)";
    }
    return false;
  }
  out_c0->assign(c0.begin(), c0.end());
  out_c1->assign(c1.begin(), c1.end());
  if (out_n != nullptr) *out_n = tint_n;
  return true;
}

/// Normalizes an inline or indirect DeviceN color-space array so its Attributes
/// dictionary is PDF 1.3 compatible (`/Colorants` only) and validates the
/// alternate space.
///
/// @param arr       Candidate DeviceN array text.
/// @param objs      Document objects for indirect Attributes dictionaries.
/// @param out_arr   Receives the normalized array text.
/// @param error_out Receives an explicit PDF/X-1a failure reason.
/// @returns True when normalization completed without error.
bool NormalizeDeviceNArrayString(const std::string& arr,
                                 std::vector<Obj>* objs,
                                 std::string* out_arr,
                                 std::string* error_out,
                                 const ColorManager* color_mgr = nullptr) {
  *out_arr = arr;
  if (objs == nullptr) return true;
  size_t pos = SkipPdfSpacesAndComments(arr, 0);
  if (pos >= arr.size() || arr[pos] != '[') return true;
  size_t name_pos = pos + 1;
  std::string header_name;
  if (!ReadColorSpaceNameToken(arr, &name_pos, &header_name) ||
      header_name != "DeviceN") {
    return true;
  }
  pos = name_pos;
  size_t item_start = 0, item_end = 0;
  auto next_item = [&](size_t* p) -> bool {
    *p = SkipPdfSpacesAndComments(arr, *p);
    if (*p >= arr.size() || arr[*p] == ']') return false;
    item_start = *p;
    item_end = SkipPdfValue(arr, *p);
    if (item_end <= *p) return false;
    *p = item_end;
    return true;
  };
  auto fail_malformed = [&]() -> bool {
    if (error_out != nullptr) {
      *error_out = "Malformed DeviceN color-space array in PDF/X-1a";
    }
    return false;
  };
  if (!next_item(&pos)) return fail_malformed();  // names array
  if (!next_item(&pos)) return fail_malformed();  // alternate space
  const size_t alt_start = item_start;
  const size_t alt_end = item_end;
  if (!next_item(&pos)) return fail_malformed();  // tint transform
  const std::string_view alt_slice(arr.data() + alt_start,
                                   alt_end - alt_start);
  AlternateSpaceDetails alt_details;
  if (!ParseAlternateSpaceDetails(alt_slice, objs, &alt_details) ||
      (alt_details.kind != AlternateSpaceKind::kDeviceCMYK &&
       alt_details.kind != AlternateSpaceKind::kDeviceGray)) {
    if (alt_details.kind == AlternateSpaceKind::kUnsupported ||
        alt_details.kind == AlternateSpaceKind::kDeviceCMYK ||
        alt_details.kind == AlternateSpaceKind::kDeviceGray) {
      if (error_out != nullptr) {
        *error_out = "Unsupported non-CMYK DeviceN alternate space in PDF/X-1a";
      }
      return false;
    }
    // Convert non-CMYK alternate (RGB/Lab/CalGray/CalRGB/ICCBased) to CMYK
    // by replacing the DeviceN alternate space with /DeviceCMYK and creating a
    // new Type-2 tint function from converted endpoints.
    const size_t fn_pos = SkipPdfSpacesAndComments(arr, alt_end);
    const size_t fn_end2 = SkipPdfValue(arr, fn_pos);
    if (fn_end2 <= fn_pos) return fail_malformed();
    const std::string fn_slice_for_conv(arr.data() + fn_pos, fn_end2 - fn_pos);
    std::vector<double> out_c0, out_c1;
    double out_n = 1.0;
    if (!ConvertAlternateType2ToCmyk(alt_details, fn_slice_for_conv, objs,
                                     color_mgr, &out_c0, &out_c1, &out_n,
                                     error_out)) {
      return false;
    }
    int max_oid = 0;
    for (const Obj& o : *objs) max_oid = std::max(max_oid, o.oid);
    const int fn_oid = max_oid + 1;
    Obj fn;
    fn.oid = fn_oid;
    fn.gen = 0;
    std::string c0s = "[", c1s = "[";
    for (size_t k = 0; k < 4; ++k) {
      if (k) { c0s += ' '; c1s += ' '; }
      c0s += Fmt(out_c0[k]);
      c1s += Fmt(out_c1[k]);
    }
    c0s += "]"; c1s += "]";
    fn.dict = "<< /FunctionType 2 /Domain [0 1] /N " + Fmt(out_n) +
              " /C0 " + c0s + " /C1 " + c1s + " >>";
    objs->push_back(std::move(fn));
    std::string converted(arr);
    converted.replace(fn_pos, fn_end2 - fn_pos, std::to_string(fn_oid) + " 0 R");
    converted.replace(alt_start, alt_end - alt_start, "/DeviceCMYK");
    // Recursively run the DeviceN normalizer on the converted array so its
    // Attributes dictionary (/Subtype /Process /MixingHints) is scrubbed too.
    return NormalizeDeviceNArrayString(converted, objs, out_arr, error_out,
                                       color_mgr);
  }
  if (!next_item(&pos)) return true;
  const size_t attrs_start = item_start;
  const size_t attrs_end = item_end;
  const std::string_view attrs_ref(arr.data() + attrs_start,
                                   attrs_end - attrs_start);
  if (attrs_ref.size() >= 2 && attrs_ref[0] == '<' &&
      attrs_ref[1] == '<') {
    std::string attrs(attrs_ref);
    ScrubDeviceNAttributesDict(&attrs);
    out_arr->replace(attrs_start, attrs_end - attrs_start, attrs);
    return true;
  }
  const int attrs_oid = ParseRefToken(attrs_ref);
  if (attrs_oid >= 0) {
    if (Obj* attrs_obj = FindObj(objs, attrs_oid)) {
      ScrubDeviceNAttributesDict(&attrs_obj->dict);
    }
  }
  return true;
}

/// Normalizes a Separation color-space array: DeviceRGB alternates are
/// converted to DeviceCMYK through the OutputIntent ICC profile, Lab and
/// unsupported non-CMYK alternates fail explicitly.
///
/// @param arr       Separation array text.
/// @param objs      Document objects for indirect values/functions.
/// @param color_mgr OutputIntent CMYK color manager.
/// @param out_arr   Receives unchanged or converted array text.
/// @param error_out Receives an explicit PDF/X-1a failure reason.
/// @returns True when the array is valid or was converted.
bool NormalizeSeparationArrayString(const std::string& arr,
                                    std::vector<Obj>* objs,
                                    const ColorManager* color_mgr,
                                    std::string* out_arr,
                                    std::string* error_out) {
  SeparationElements el;
  if (!ParseSeparationElements(arr, &el)) {
    std::string cs_name;
    if (ReadLeadingColorSpaceName(arr, &cs_name) && cs_name == "Separation") {
      if (error_out != nullptr) {
        *error_out = "Malformed Separation color-space array in PDF/X-1a";
      }
      return false;
    }
    *out_arr = arr;
    return true;
  }
  std::string alt_text(arr.data() + el.alt_start, el.alt_end - el.alt_start);
  size_t fn_start = el.fn_start;
  size_t fn_end = el.fn_end;
  const std::string_view raw_fn(arr.data() + fn_start, fn_end - fn_start);
  const size_t raw_fn_pos = SkipPdfSpacesAndComments(raw_fn, 0);
  // Accept the legacy/plan shorthand `/Lab <<...>> fn` as well as the standard
  // `[/Lab <<...>>] fn` alternate array.
  if (raw_fn_pos + 1 < raw_fn.size() && raw_fn[raw_fn_pos] == '<' &&
      raw_fn[raw_fn_pos + 1] == '<') {
    std::string alt_trim = Trim(alt_text);
    if (alt_trim == "/Lab" || alt_trim == "/CalGray" ||
        alt_trim == "/CalRGB" || alt_trim == "/ICCBased") {
      const size_t dict_end = SkipPdfValue(raw_fn, raw_fn_pos);
      if (dict_end > raw_fn_pos) {
        alt_text += " ";
        alt_text.append(raw_fn.data() + raw_fn_pos, dict_end - raw_fn_pos);
        fn_start = SkipPdfSpacesAndComments(arr, el.fn_end);
        fn_end = SkipPdfValue(arr, fn_start);
        if (fn_end <= fn_start) {
          if (error_out != nullptr) {
            *error_out = "Malformed Separation tint function in PDF/X-1a";
          }
          return false;
        }
      }
    }
  }
  AlternateSpaceDetails details;
  if (objs == nullptr || !ParseAlternateSpaceDetails(alt_text, objs, &details)) {
    if (error_out != nullptr) {
      *error_out = !details.error.empty()
                       ? details.error
                       : "Unsupported non-CMYK Separation alternate space in PDF/X-1a";
    }
    return false;
  }
  if (details.kind == AlternateSpaceKind::kDeviceCMYK ||
      details.kind == AlternateSpaceKind::kDeviceGray) {
    *out_arr = arr;
    return true;
  }
  if (details.kind == AlternateSpaceKind::kUnsupported) {
    if (error_out != nullptr) {
      *error_out = "Unsupported non-CMYK Separation alternate space in PDF/X-1a";
    }
    return false;
  }
  const std::string_view fn_slice(arr.data() + fn_start,
                                  fn_end - fn_start);
  std::vector<double> out_c0, out_c1;
  double out_n = 1.0;
  if (!ConvertAlternateType2ToCmyk(details, std::string(fn_slice), objs,
                                   color_mgr, &out_c0, &out_c1, &out_n,
                                   error_out)) {
    return false;
  }
  int max_oid = 0;
  for (const Obj& o : *objs) max_oid = std::max(max_oid, o.oid);
  const int fn_oid = max_oid + 1;
  Obj fn;
  fn.oid = fn_oid;
  fn.gen = 0;
  std::string c0s = "[", c1s = "[";
  for (size_t k = 0; k < 4; ++k) {
    if (k) { c0s += ' '; c1s += ' '; }
    c0s += Fmt(out_c0[k]);
    c1s += Fmt(out_c1[k]);
  }
  c0s += "]";
  c1s += "]";
  fn.dict = "<< /FunctionType 2 /Domain [0 1] /N " + Fmt(out_n) + " /C0 " +
            c0s + " /C1 " + c1s + " >>";
  const std::string name_token =
      arr.substr(el.name_start, el.name_end - el.name_start);
  *out_arr = "[/Separation " + name_token + " /DeviceCMYK " +
             std::to_string(fn_oid) + " 0 R]";
  objs->push_back(std::move(fn));
  return true;
}

/// Scans arbitrary PDF object text and normalizes inline DeviceN/Separation
/// color-space arrays, including nested arrays inside dictionaries and arrays.
///
/// @param text      PDF object text.
/// @param objs      Document objects for indirect resolution.
/// @param color_mgr OutputIntent CMYK color manager.
/// @param out       Receives normalized text.
/// @param error_out Receives an explicit PDF/X-1a failure reason.
/// @returns True when all inline color spaces are valid/normalized.
bool NormalizeInlineColorSpaces(std::string_view text, std::vector<Obj>* objs,
                                const ColorManager* color_mgr,
                                std::string* out, std::string* error_out,
                                int depth = 0,
                                std::set<int>* visited_oids = nullptr) {
  constexpr int kMaxColorSpaceNesting = 16;
  std::set<int> local_visited;
  if (visited_oids == nullptr) visited_oids = &local_visited;
  if (depth > kMaxColorSpaceNesting) {
    if (error_out != nullptr) {
      *error_out = "Color-space reference nesting too deep in PDF/X-1a";
    }
    return false;
  }
  const auto validate_name_or_ref = [&](std::string_view value) {
    std::vector<int> chain;
    while (true) {
      size_t pos = 0;
      std::string name;
      if (ReadColorSpaceNameToken(value, &pos, &name)) {
        if (!IsForbiddenStandaloneColorSpaceName(name)) return true;
        if (error_out != nullptr) {
          *error_out = "PDF/X-1a forbids standalone /" + name +
                       " color space (ISO 15930-1:2001 §6.3.1)";
        }
        return false;
      }
      const int oid = ParseRefToken(value);
      if (oid < 0 || objs == nullptr) return true;
      const Obj* target = FindObj(objs, oid);
      if (target == nullptr ||
          std::find(chain.begin(), chain.end(), oid) != chain.end() ||
          chain.size() >= kMaxColorSpaceNesting) {
        if (error_out != nullptr) *error_out = "Invalid PDF/X-1a color-space reference chain";
        return false;
      }
      chain.push_back(oid);
      value = target->dict;
    }
  };
  const auto validate_space = [&](std::string_view value) {
    std::vector<int> chain;
    while (true) {
      const int oid = ParseRefToken(value);
      if (oid < 0 || objs == nullptr) break;
      const Obj* target = FindObj(objs, oid);
      if (target == nullptr ||
          std::find(chain.begin(), chain.end(), oid) != chain.end() ||
          chain.size() >= kMaxColorSpaceNesting) {
        if (error_out != nullptr) *error_out = "Invalid PDF/X-1a color-space reference chain";
        return false;
      }
      chain.push_back(oid);
      value = target->dict;
    }
    size_t pos = SkipPdfSpacesAndComments(value, 0);
    if (value.substr(pos, 2) != "<<") return validate_name_or_ref(value);

    pos += 2;
    while ((pos = SkipPdfSpacesAndComments(value, pos)) < value.size() &&
           value[pos] == '/') {
      const size_t key_end = SkipPdfValue(value, pos);
      const size_t start = SkipPdfSpacesAndComments(value, key_end);
      const size_t end = SkipPdfValue(value, start);
      if (end <= start) break;
      if (!validate_name_or_ref(value.substr(start, end - start))) return false;
      pos = end;
    }
    return true;
  };
  out->clear();
  size_t i = 0;
  while (i < text.size()) {
    const char c = text[i];
    if (c == '%') {
      size_t end = i;
      while (end < text.size() && text[end] != '\r' && text[end] != '\n') {
        ++end;
      }
      out->append(text.substr(i, end - i));
      i = end;
      continue;
    }
    if (c == '(') {
      const size_t end = SkipPdfValue(text, i);
      if (end <= i) {
        out->push_back(c);
        ++i;
        continue;
      }
      out->append(text.substr(i, end - i));
      i = end;
      continue;
    }
    if (c == '<' && i + 1 < text.size() && text[i + 1] == '<') {
      const size_t dict_end = SkipPdfValue(text, i);
      const auto dict = text.substr(i, dict_end - i);
      for (const auto key : {"/ColorSpace", "/CS"}) {
        size_t start = 0, end = 0;
        if (FindTopLevelDictValue(dict, key, &start, &end) &&
            !validate_space(dict.substr(start, end - start))) return false;
      }
      out->append("<<");
      i += 2;
      continue;
    }
    if (c == '<') {
      const size_t end = SkipPdfValue(text, i);
      if (end <= i) {
        out->push_back(c);
        ++i;
        continue;
      }
      out->append(text.substr(i, end - i));
      i = end;
      continue;
    }
    if (c == '[') {
      const size_t end = SkipPdfValue(text, i);
      if (end <= i) {
        out->push_back(c);
        ++i;
        continue;
      }
      const std::string_view arr = text.substr(i, end - i);
      size_t header_pos = 1;
      std::string header_name;
      bool is_device_n = false;
      bool is_separation = false;
      if (ReadColorSpaceNameToken(arr, &header_pos, &header_name)) {
        if (IsForbiddenStandaloneColorSpaceName(header_name)) {
          if (error_out != nullptr) {
            *error_out = "PDF/X-1a forbids standalone /" + header_name +
                         " color space (ISO 15930-1:2001 §6.3.1)";
          }
          return false;
        }
        if (header_name == "Indexed") {
          const size_t base_pos =
              SkipPdfSpacesAndComments(arr, header_pos);
          if (base_pos < arr.size() && arr[base_pos] == '[') {
            const size_t base_end = SkipPdfValue(arr, base_pos);
            if (base_end <= base_pos) {
              out->append(arr);
              i = end;
              continue;
            }
            std::string base_out;
            if (!NormalizeInlineColorSpaces(
                    arr.substr(base_pos, base_end - base_pos), objs, color_mgr,
                    &base_out, error_out, depth + 1, visited_oids)) {
              return false;
            }
            std::string reconstructed(arr);
            const std::string base_segment(
                arr.substr(base_pos, base_end - base_pos));
            if (base_out != base_segment) {
              reconstructed.replace(base_pos, base_end - base_pos, base_out);
            }
            out->append(reconstructed);
            i = end;
            continue;
          } else {
            std::string base_name;
            size_t tmp_pos = base_pos;
            if (ReadColorSpaceNameToken(arr, &tmp_pos, &base_name)) {
              if (IsForbiddenStandaloneColorSpaceName(base_name)) {
                if (error_out != nullptr) {
                  *error_out =
                      "PDF/X-1a forbids /Indexed base color space /" +
                      base_name;
                }
                return false;
              }
            } else {
              if (!validate_name_or_ref(arr.substr(base_pos))) return false;
              const int base_oid = ParseRefToken(arr.substr(base_pos));
              if (base_oid >= 0 && objs != nullptr) {
                if (!visited_oids->insert(base_oid).second) {
                  if (error_out != nullptr) {
                    *error_out =
                        "Color-space reference nesting too deep in PDF/X-1a";
                  }
                  return false;
                }
                if (const Obj* base_obj = FindObj(objs, base_oid)) {
                  const std::string base_dict = base_obj->dict;
                  std::string resolved_out;
                  if (!NormalizeInlineColorSpaces(
                          base_dict, objs, color_mgr, &resolved_out,
                          error_out, depth + 1, visited_oids)) {
                    visited_oids->erase(base_oid);
                    return false;
                  }
                  if (resolved_out != base_dict) {
                    if (Obj* updated_base = FindObj(objs, base_oid)) {
                      updated_base->dict = std::move(resolved_out);
                    }
                  }
                }
                visited_oids->erase(base_oid);
              }
            }
          }
        }
        if (header_name == "Pattern") {
          size_t bp = SkipPdfSpacesAndComments(arr, header_pos);
          if (bp < arr.size() && arr[bp] != ']') {
            const size_t be = SkipPdfValue(arr, bp);
            if (be <= bp) {
              if (error_out != nullptr) *error_out = "Malformed Pattern colour-space array in PDF/X-1a";
              return false;
            }
            const std::string_view base = arr.substr(bp, be - bp);
            const size_t bt = SkipPdfSpacesAndComments(base, 0);
            std::string base_out;
            if (bt < base.size() && base[bt] == '[') {
              size_t hp = bt + 1;
              std::string base_header;
              if (ReadColorSpaceNameToken(base, &hp, &base_header) &&
                  IsForbiddenStandaloneColorSpaceName(base_header)) {
                if (error_out != nullptr) {
                  *error_out = "PDF/X-1a forbids /Pattern base color space /" +
                               base_header + " (ISO 15930-1:2001 §6.3.1)";
                }
                return false;
              }
              if (!NormalizeInlineColorSpaces(base, objs, color_mgr, &base_out,
                                              error_out, depth + 1, visited_oids)) {
                return false;
              }
            } else {
              if (!validate_name_or_ref(base)) return false;
              base_out.assign(base);
            }
            std::string reconstructed(arr);
            if (base_out != base) {
              reconstructed.replace(bp, be - bp, base_out);
            }
            out->append(reconstructed);
            i = end;
            continue;
          }
        }
        if (header_name == "DeviceN") is_device_n = true;
        else if (header_name == "Separation") is_separation = true;
      }
      if (is_device_n) {
        if (arr.size() < 2 || arr.front() != '[' || arr.back() != ']') {
          out->append(arr);
          i = end;
          continue;
        }
        // Normalize nested arrays in the optional /Attributes item only.
        // The alternate space is validated by NormalizeDeviceNArrayString so
        // a Lab/ICCBased alternate reports the DeviceN error rather than the
        // standalone-space error.
        size_t item_pos = header_pos;
        auto next_slice = [&]() -> std::string_view {
          item_pos = SkipPdfSpacesAndComments(arr, item_pos);
          if (item_pos >= arr.size() || arr[item_pos] == ']') return {};
          const size_t s = item_pos;
          const size_t e = SkipPdfValue(arr, item_pos);
          if (e <= item_pos) return {};
          item_pos = e;
          return arr.substr(s, e - s);
        };
        next_slice();  // names array
        next_slice();  // alternate space
        next_slice();  // tint transform
        const std::string_view attrs_item = next_slice();
        std::string reconstructed(arr);
        if (!attrs_item.empty()) {
          std::string attrs_out;
          if (!NormalizeInlineColorSpaces(attrs_item, objs, color_mgr,
                                          &attrs_out, error_out, depth + 1,
                                          visited_oids)) {
            return false;
          }
          if (attrs_out != attrs_item) {
            const size_t offset =
                static_cast<size_t>(attrs_item.data() - arr.data());
            reconstructed.replace(offset, attrs_item.size(), attrs_out);
          }
        }
        std::string dev_out;
        if (!NormalizeDeviceNArrayString(reconstructed, objs, &dev_out,
                                         error_out, color_mgr)) {
          return false;
        }
        out->append(dev_out);
        i = end;
        continue;
      }
      if (is_separation) {
        std::string sep_out;
        if (!NormalizeSeparationArrayString(std::string(arr), objs, color_mgr,
                                            &sep_out, error_out)) {
          return false;
        }
        out->append(sep_out);
        i = end;
        continue;
      }
      out->push_back('[');
      ++i;
      continue;
    }
    out->push_back(c);
    ++i;
  }
  return true;
}

/// Checks whether a PDF/X-1a inline-image colour-space name is allowed.
bool IsPdfx1aInlineImageColorSpaceAllowed(const std::string& name,
                                          std::string* error_out) {
  if (name == "G" || name == "DeviceGray" || name == "CMYK" ||
      name == "DeviceCMYK") {
    return true;
  }
  if (error_out != nullptr) {
    *error_out = "PDF/X-1a forbids inline image color space /" + name +
                 " (ISO 15930-1:2001 §6.3.1)";
  }
  return false;
}

/// Validates the /CS or /ColorSpace value of an inline image dictionary.
bool ValidateInlineImageColorSpaceValue(std::string_view value,
                                        std::string* error_out) {
  size_t p = SkipPdfSpacesAndComments(value, 0);
  if (p >= value.size()) {
    if (error_out != nullptr) {
      *error_out = "PDF/X-1a inline image color space value is missing";
    }
    return false;
  }
  auto read_name = [&](size_t* pos, std::string* out) -> bool {
    *pos = SkipPdfSpacesAndComments(value, *pos);
    if (*pos >= value.size() || value[*pos] != '/') return false;
    const size_t ns = *pos + 1;
    size_t ne = ns;
    while (ne < value.size() &&
           !IsPdfBoundary(static_cast<unsigned char>(value[ne]))) {
      ++ne;
    }
    if (ne == ns) return false;
    *out = UnescapePdfName(value.substr(ns, ne - ns));
    *pos = ne;
    return true;
  };
  if (value[p] == '/') {
    std::string name;
    if (!read_name(&p, &name)) {
      if (error_out != nullptr) {
        *error_out = "PDF/X-1a malformed inline image color space";
      }
      return false;
    }
    if (name == "I" || name == "Indexed") {
      if (error_out != nullptr) {
        *error_out = "PDF/X-1a forbids inline image /Indexed without an "
                     "allowed base color space";
      }
      return false;
    }
    return IsPdfx1aInlineImageColorSpaceAllowed(name, error_out);
  }
  if (value[p] == '[') {
    const size_t end = SkipPdfValue(value, p);
    if (end <= p + 1 || value[end - 1] != ']') {
      if (error_out != nullptr) {
        *error_out = "PDF/X-1a malformed inline image color space array";
      }
      return false;
    }
    size_t q = p + 1;
    std::string first;
    if (!read_name(&q, &first)) {
      if (error_out != nullptr) {
        *error_out = "PDF/X-1a forbids inline image array color space";
      }
      return false;
    }
    if (first == "I" || first == "Indexed") {
      std::string base;
      if (!read_name(&q, &base)) {
        if (error_out != nullptr) {
          *error_out = "PDF/X-1a forbids inline image /Indexed without an "
                       "allowed base color space";
        }
        return false;
      }
      if (base == "I" || base == "Indexed") {
        if (error_out != nullptr) {
          *error_out = "PDF/X-1a forbids inline image /Indexed base color "
                       "space /" + base;
        }
        return false;
      }
      return IsPdfx1aInlineImageColorSpaceAllowed(base, error_out);
    }
    return IsPdfx1aInlineImageColorSpaceAllowed(first, error_out);
  }
  if (error_out != nullptr) {
    *error_out = "PDF/X-1a forbids inline image color space";
  }
  return false;
}

/// Validates inline images (`BI ... ID ... EI`) in a decoded content stream
/// and rejects colour spaces forbidden by PDF/X-1a (ISO 15930-1:2001 §6.3.1).
///
/// @param stream    Decoded PDF content stream.
/// @param error_out Receives an explicit failure reason.
/// @returns True when all inline images use allowed colour spaces.
bool ValidateContentStreamInlineImages(std::string_view stream,
                                       std::string* error_out) {
  size_t i = 0;
  auto skip_ws_and_comments = [&](size_t* pos) {
    while (*pos < stream.size()) {
      if (IsPdfSpace(static_cast<unsigned char>(stream[*pos]))) {
        ++(*pos);
      } else if (stream[*pos] == '%') {
        while (*pos < stream.size() && stream[*pos] != '\r' &&
               stream[*pos] != '\n') {
          ++(*pos);
        }
      } else {
        break;
      }
    }
  };
  auto read_token = [&](size_t* pos) -> std::string {
    const size_t s = *pos;
    while (*pos < stream.size() &&
           !IsPdfBoundary(static_cast<unsigned char>(stream[*pos])) &&
           !IsPdfSpace(static_cast<unsigned char>(stream[*pos]))) {
      ++(*pos);
    }
    return std::string(stream.substr(s, *pos - s));
  };
  auto read_name_token = [&](size_t* pos) -> std::string {
    if (*pos >= stream.size() || stream[*pos] != '/') return {};
    const size_t ns = *pos + 1;
    size_t ne = ns;
    while (ne < stream.size() &&
           !IsPdfBoundary(static_cast<unsigned char>(stream[ne])) &&
           !IsPdfSpace(static_cast<unsigned char>(stream[ne]))) {
      ++ne;
    }
    *pos = ne;
    return UnescapePdfName(stream.substr(ns, ne - ns));
  };
  while (i < stream.size()) {
    skip_ws_and_comments(&i);
    if (i >= stream.size()) break;
    const char c = stream[i];
    if (c == '(' || c == '<' || c == '[') {
      const size_t end = SkipPdfValue(stream, i);
      i = (end > i) ? end : i + 1;
      continue;
    }
    if (c == '/') {
      read_name_token(&i);
      continue;
    }
    const std::string token = read_token(&i);
    if (token.empty()) {
      ++i;
      continue;
    }
    if (token == "BI") {
      size_t p = i;
      bool saw_id = false;
      bool has_cs = false;
      bool has_filter = false;
      bool has_ascii_filter = false;
      bool image_mask = false;
      std::string forbidden_filter;
      auto is_ascii_filter_value = [](const std::string& value) -> bool {
        size_t pos = 0;
        while (pos < value.size()) {
          const size_t slash = value.find('/', pos);
          if (slash == std::string::npos) break;
          size_t end = slash + 1;
          while (end < value.size() &&
                 !IsPdfBoundary(static_cast<unsigned char>(value[end]))) {
            ++end;
          }
          const std::string name =
              UnescapePdfName(value.substr(slash + 1, end - slash - 1));
          if (name == "AHx" || name == "ASCIIHexDecode" || name == "A85" ||
              name == "ASCII85Decode") {
            return true;
          }
          pos = end;
        }
        return false;
      };
      int64_t width = 0;
      int64_t height = 0;
      int64_t bpc = 0;
      std::string cs_value;
      auto parse_nonneg_i64 = [](const std::string& raw, int64_t* out) {
        if (raw.empty()) return;
        char* end = nullptr;
        errno = 0;
        const long long value = std::strtoll(raw.c_str(), &end, 10);
        if (errno == 0 && end != raw.c_str() && end != nullptr &&
            *end == '\0' && value >= 0) {
          *out = static_cast<int64_t>(value);
        }
      };
      while (p < stream.size()) {
        skip_ws_and_comments(&p);
        if (p >= stream.size()) break;
        if (stream[p] == '/') {
          const std::string key = read_name_token(&p);
          skip_ws_and_comments(&p);
          if (p >= stream.size()) break;
          const size_t vs = p;
          size_t ve = p;
          if (stream[p] == '/') {
            size_t tmp = p;
            read_name_token(&tmp);
            ve = tmp;
          } else if (stream[p] == '(' || stream[p] == '<' ||
                     stream[p] == '[') {
            ve = SkipPdfValue(stream, p);
          } else {
            size_t tmp = p;
            read_token(&tmp);
            ve = tmp;
          }
          if (ve <= vs) ve = std::min(stream.size(), vs + 1);
          p = ve;
          const std::string value(stream.substr(vs, ve - vs));
          if (key == "CS" || key == "ColorSpace") {
            cs_value = value;
            has_cs = true;
          } else if (key == "W" || key == "Width") {
            parse_nonneg_i64(value, &width);
          } else if (key == "H" || key == "Height") {
            parse_nonneg_i64(value, &height);
          } else if (key == "BPC" || key == "BitsPerComponent") {
            parse_nonneg_i64(value, &bpc);
          } else if (key == "IM" || key == "ImageMask") {
            image_mask = (Trim(value) == "true");
          } else if (key == "F" || key == "Filter") {
            has_filter = true;
            if (is_ascii_filter_value(value)) {
              has_ascii_filter = true;
            }
            auto check_filter_name = [&](std::string_view member) {
              const size_t mp = SkipPdfSpacesAndComments(member, 0);
              if (mp >= member.size() || member[mp] != '/') return;
              size_t me = mp + 1;
              while (me < member.size() &&
                     !IsPdfBoundary(
                         static_cast<unsigned char>(member[me]))) {
                ++me;
              }
              const std::string decoded =
                  UnescapePdfName(member.substr(mp, me - mp));
              for (const char* forbidden : {"/LZWDecode", "/LZW",
                                             "/JPXDecode", "/JBIG2Decode",
                                             "/Crypt"}) {
                if (decoded == forbidden && forbidden_filter.empty()) {
                  forbidden_filter = decoded;
                }
              }
            };
            const size_t vp = SkipPdfSpacesAndComments(value, 0);
            if (vp < value.size() && value[vp] == '[') {
              VisitContainerValues(
                  std::string_view(value).substr(vp),
                  [&](std::string_view member) {
                    check_filter_name(member);
                    return true;
                  });
            } else {
              check_filter_name(value);
            }
          }
          continue;
        }
        const std::string dict_token = read_token(&p);
        if (dict_token == "ID") {
          saw_id = true;
          break;
        }
        if (dict_token.empty()) ++p;
      }
      if (!saw_id) {
        if (error_out != nullptr) {
          *error_out = "PDF/X-1a malformed inline image (missing ID)";
        }
        return false;
      }
      if (!forbidden_filter.empty()) {
        if (error_out != nullptr) {
          *error_out = std::string("PDF/X-1a forbids stream filter ") +
                       forbidden_filter + " (ISO 15930-1:2001 §6.1.10)";
        }
        return false;
      }
      if (has_cs && !ValidateInlineImageColorSpaceValue(cs_value, error_out)) {
        return false;
      }
      if (p < stream.size() &&
          IsPdfSpace(static_cast<unsigned char>(stream[p]))) {
        const char first_ws = stream[p];
        ++p;
        // ISO 32000-1 §8.9.7: binary inline image data starts after one
        // whitespace byte. Only ASCII filters may absorb CRLF as a pair.
        if (has_ascii_filter && first_ws == '\r' && p < stream.size() &&
            stream[p] == '\n') {
          ++p;
        }
      }
      int comps = 0;
      if (image_mask) {
        comps = 1;
        bpc = 1;
      } else {
        const std::string cs_trimmed = Trim(cs_value);
        std::string cs_name;
        if (!cs_trimmed.empty() && cs_trimmed[0] == '/') {
          size_t cp = 0;
          ReadColorSpaceNameToken(cs_trimmed, &cp, &cs_name);
        } else if (!cs_trimmed.empty() && cs_trimmed[0] == '[') {
          size_t cp = SkipPdfSpacesAndComments(cs_trimmed, 1);
          ReadColorSpaceNameToken(cs_trimmed, &cp, &cs_name);
        }
        if (cs_name == "G" || cs_name == "DeviceGray" || cs_name == "I" ||
            cs_name == "Indexed") {
          comps = 1;
        } else if (cs_name == "CMYK" || cs_name == "DeviceCMYK") {
          comps = 4;
        }
        if (bpc <= 0) bpc = 8;
      }
      bool payload_pre_skipped = false;
      if (!has_filter && width > 0 && height > 0 && bpc > 0 && comps > 0 &&
          p <= stream.size()) {
        const uint64_t uw = static_cast<uint64_t>(width);
        const uint64_t uh = static_cast<uint64_t>(height);
        const uint64_t ub = static_cast<uint64_t>(bpc);
        const uint64_t uc = static_cast<uint64_t>(comps);
        if (uw <= UINT64_MAX / uc) {
          const uint64_t pixels_per_row = uw * uc;
          if (pixels_per_row <= UINT64_MAX / ub) {
            const uint64_t row_bits = pixels_per_row * ub;
            if (row_bits <= UINT64_MAX - 7ULL) {
              const uint64_t row_bytes = (row_bits + 7ULL) / 8ULL;
              if (uh == 0 || row_bytes <= UINT64_MAX / uh) {
                const uint64_t min_payload_bytes = row_bytes * uh;
                if (min_payload_bytes <= stream.size() - p) {
                  p += static_cast<size_t>(min_payload_bytes);
                  payload_pre_skipped = true;
                }
              }
            }
          }
        }
      }
      bool found_ei = false;
      auto is_ei_at = [&](size_t q) -> bool {
        return q + 1 < stream.size() && stream[q] == 'E' &&
               stream[q + 1] == 'I' &&
               (q + 2 == stream.size() ||
                IsPdfSpace(static_cast<unsigned char>(stream[q + 2])) ||
                IsPdfBoundary(static_cast<unsigned char>(stream[q + 2])));
      };
      if (payload_pre_skipped && is_ei_at(p)) {
        p += 2;
        found_ei = true;
      }
      while (!found_ei && p < stream.size()) {
        if (IsPdfSpace(static_cast<unsigned char>(stream[p]))) {
          size_t q = p;
          while (q < stream.size() &&
                 IsPdfSpace(static_cast<unsigned char>(stream[q]))) {
            ++q;
          }
          if (is_ei_at(q)) {
            p = q + 2;
            found_ei = true;
            break;
          }
        }
        ++p;
      }
      if (!found_ei) {
        if (error_out != nullptr) {
          *error_out = "PDF/X-1a unterminated inline image (missing EI)";
        }
        return false;
      }
      i = p;
    }
  }
  return true;
}

/// Recursive spot colour-space detector (handles /Indexed and /Pattern base
/// colour spaces and indirect references with cycle/depth guards).
bool ColorSpaceValueIsSpotImpl(std::string_view value, std::vector<Obj>* objs,
                               int depth, std::unordered_set<int>* visited) {
  if (depth >= 12) return false;
  const size_t p = SkipPdfSpacesAndComments(value, 0);
  if (p >= value.size()) return false;
  if (value[p] == '[') {
    size_t np = p + 1;
    std::string name;
    if (!ReadColorSpaceNameToken(value, &np, &name)) return false;
    if (name == "Separation" || name == "DeviceN") return true;
    if (name == "Indexed" || name == "Pattern") {
      np = SkipPdfSpacesAndComments(value, np);
      if (np >= value.size()) return false;
      const size_t base_end = SkipPdfValue(value, np);
      if (base_end <= np) return false;
      return ColorSpaceValueIsSpotImpl(value.substr(np, base_end - np), objs,
                                       depth + 1, visited);
    }
    return false;
  }
  const int oid = ParseRefToken(value.substr(p));
  if (oid < 0 || objs == nullptr) return false;
  if (!visited->insert(oid).second) return false;
  const Obj* target = FindObj(objs, oid);
  if (target == nullptr) return false;
  return ColorSpaceValueIsSpotImpl(target->dict, objs, depth + 1, visited);
}

/// True when a colour-space value (name/ref/array text) denotes /Separation or
/// /DeviceN, including direct/wrapped /Indexed and /Pattern base spaces.
bool ColorSpaceValueIsSpot(std::string_view value, std::vector<Obj>* objs) {
  std::unordered_set<int> visited;
  return ColorSpaceValueIsSpotImpl(value, objs, 0, &visited);
}

/// Resolves a direct PDF dictionary or an indirect dictionary/stream target.
std::string ResolvePdfDictValueCopy(std::string_view val,
                                    std::vector<Obj>* objs,
                                    int* out_oid = nullptr) {
  if (out_oid != nullptr) *out_oid = -1;
  const size_t p = SkipPdfSpacesAndComments(val, 0);
  if (p >= val.size()) return {};
  if (p + 1 < val.size() && val[p] == '<' && val[p + 1] == '<') {
    const size_t end = SkipPdfValue(val, p);
    if (end <= p) return {};
    return std::string(val.substr(p, end - p));
  }
  const int oid = ParseRefToken(val.substr(p));
  if (out_oid != nullptr) *out_oid = oid;
  if (oid >= 0 && objs != nullptr) {
    const Obj* target = FindObj(objs, oid);
    if (target != nullptr) return target->dict;
  }
  return {};
}


/// Returns true when a decoded content stream contains a DeviceRGB colour
/// operator (`rg`/`RG`, `/DeviceRGB cs|CS` including 16-hex-escaped names such
/// as `/Device#52GB`, or `/RGB` abbreviations), including inline-image headers.
/// String literals and comments are tokenized as single tokens, so payload text
/// such as `(1 0 0 rg)` cannot trigger a false positive.
///
/// @param decoded_stream Decoded PDF content stream bytes.
/// @returns True when any DeviceRGB colour operator is present.
/// @throws This function does not throw.
bool StreamContainsDeviceRgbOp(std::string_view decoded_stream) {
  const auto unescape_name = [](std::string_view t) -> std::string {
    return (!t.empty() && t[0] == '/') ? UnescapePdfName(t) : std::string(t);
  };
  const std::vector<std::string> tokens = Tokenize(decoded_stream);
  std::string prev_token;
  enum class InlineState { kNone, kHeader, kData };
  InlineState inline_state = InlineState::kNone;
  std::string inline_key;
  for (const std::string& tok : tokens) {
    if (inline_state == InlineState::kData) {
      if (tok == "EI") inline_state = InlineState::kNone;
      continue;
    }
    if (inline_state == InlineState::kHeader) {
      if (tok == "ID") {
        inline_state = InlineState::kData;
        inline_key.clear();
        continue;
      }
      const std::string uname = unescape_name(tok);
      if (uname == "/CS" || uname == "/ColorSpace") {
        inline_key = uname;
        continue;
      }
      if (!inline_key.empty() &&
          (uname == "/DeviceRGB" || uname == "/RGB")) {
        return true;
      }
      inline_key.clear();
      continue;
    }
    if (tok == "BI") {
      inline_state = InlineState::kHeader;
      inline_key.clear();
      prev_token.clear();
      continue;
    }
    if (tok == "rg" || tok == "RG") return true;
    if ((tok == "cs" || tok == "CS") && !prev_token.empty() &&
        prev_token[0] == '/') {
      const std::string prev_name = UnescapePdfName(prev_token);
      if (prev_name == "/DeviceRGB" || prev_name == "/RGB") return true;
    }
    prev_token = tok;
  }
  return false;
}

/// Collects raw annotation entries from a page `/Annots` array (inline or
/// indirect array object). Returns false when `/Annots` is absent; malformed
/// values simply yield no entries.
bool GetPageAnnotationEntries(std::string_view page_dict,
                              std::vector<Obj>* objs,
                              std::vector<std::string>* entries,
                              int* array_oid_out = nullptr) {
  if (entries == nullptr) return false;
  entries->clear();
  if (array_oid_out != nullptr) *array_oid_out = -1;
  size_t avs = 0, ave = 0;
  if (!FindTopLevelDictValue(page_dict, "/Annots", &avs, &ave)) return false;
  const std::string_view aval = page_dict.substr(avs, ave - avs);
  auto collect = [&](std::string_view arr) -> bool {
    const size_t p = SkipPdfSpacesAndComments(arr, 0);
    if (p >= arr.size() || arr[p] != '[') return false;
    return VisitContainerValues(arr.substr(p), [&](std::string_view v) {
      entries->emplace_back(v);
      return true;
    });
  };
  const size_t p0 = SkipPdfSpacesAndComments(aval, 0);
  if (p0 < aval.size() && aval[p0] == '[') {
    collect(aval.substr(p0));
    return true;
  }
  const int oid = ParseRefToken(aval.substr(p0));
  if (oid >= 0 && objs != nullptr) {
    const Obj* ao = FindObj(objs, oid);
    if (ao != nullptr) {
      if (array_oid_out != nullptr) *array_oid_out = oid;
      collect(ao->dict);
    }
  }
  return true;
}

/// Collects page `/Contents` stream object ids (single stream, inline array,
/// or indirect array object).
void CollectPageContentStreamOids(std::string_view page_dict,
                                  std::vector<Obj>* objs,
                                  std::set<int>* out) {
  if (objs == nullptr || out == nullptr) return;
  size_t cvs = 0, cve = 0;
  if (!FindTopLevelDictValue(page_dict, "/Contents", &cvs, &cve)) return;
  const std::string_view cval = page_dict.substr(cvs, cve - cvs);
  const size_t p0 = SkipPdfSpacesAndComments(cval, 0);
  auto add_refs = [&](std::string_view arr) {
    VisitContainerValues(arr, [&](std::string_view member) {
      const int oid = ParseRefToken(member);
      if (oid >= 0) out->insert(oid);
      return true;
    });
  };
  if (p0 < cval.size() && cval[p0] == '[') {
    add_refs(cval.substr(p0));
    return;
  }
  const int oid = ParseRefToken(cval.substr(p0));
  if (oid < 0) return;
  const Obj* co = FindObj(objs, oid);
  if (co == nullptr) return;
  const size_t cp = SkipPdfSpacesAndComments(co->dict, 0);
  if (cp < co->dict.size() && co->dict[cp] == '[') {
    add_refs(std::string_view(co->dict).substr(cp));
  } else {
    out->insert(oid);
  }
}

/// Adds a spot colour-space definition found in nested Form/Pattern/SMask
/// resources to the page's resource map so tiffsep output can register it.
bool AddNestedSpotColorSpaceDefinition(
    std::string_view val, std::vector<Obj>* objs,
    std::map<std::string, ColorSpaceInfo>* discovered, int depth,
    std::string* error_out = nullptr) {
  if (objs == nullptr || depth > 8) return true;
  size_t p = SkipPdfSpacesAndComments(val, 0);
  if (p >= val.size()) return true;
  std::string d;
  if (val[p] == '[') {
    const size_t end = SkipPdfValue(val, p);
    if (end <= p) return true;
    d.assign(val.substr(p, end - p));
  } else {
    const int oid = ParseRefToken(val.substr(p));
    if (oid < 0) return true;
    const Obj* target = FindObj(objs, oid);
    if (target == nullptr) return true;
    d = target->dict;
  }
  std::string leading;
  size_t after = 0;
  if (!ReadLeadingColorSpaceName(d, &leading, &after)) return true;
  if (leading == "Indexed" || leading == "Pattern") {
    size_t bp = SkipPdfSpacesAndComments(d, after);
    if (bp >= d.size()) return true;
    const size_t be = SkipPdfValue(d, bp);
    if (be <= bp) return true;
    return AddNestedSpotColorSpaceDefinition(
        std::string_view(d).substr(bp, be - bp), objs, discovered, depth + 1,
        error_out);
  }
  ColorSpaceInfo info;
  if (leading == "Separation") {
    info.space = Space::kDeviceN;
    SeparationElements el;
    if (ParseSeparationElements(d, &el)) {
      info.spot_name = d.substr(el.name_start + 1, el.name_end - el.name_start - 1);
      ParseSeparation(d, objs, &info.alt_space, &info.tint_c0, &info.tint_c1,
                      &info.tint_n, &info.sep_fn_oid);
    }
  } else if (leading == "DeviceN") {
    if (!ParseDeviceNColorSpace(d, objs, &info)) {
      if (error_out != nullptr) {
        *error_out =
            "Invalid or duplicate DeviceN colorant names in nested resource "
            "(ISO 32000-1 §8.6.6.5)";
      }
      return false;
    }
  } else {
    return true;
  }
  if (discovered == nullptr) return true;
  // Do not shadow an existing page resource key (e.g. CS_SPOT) when the same
  // spot definition was already parsed from the page-level /ColorSpace map.
  bool exists = false;
  for (const auto& [existing_key, existing] : *discovered) {
    (void)existing_key;
    if (!info.spot_name.empty() && existing.spot_name == info.spot_name) {
      exists = true;
      break;
    }
    for (const auto& [sn, unused] : info.spot_colorants) {
      (void)unused;
      if (existing.spot_name == sn || existing.spot_colorants.count(sn) > 0) {
        exists = true;
        break;
      }
    }
    if (exists) break;
  }
  if (exists) return true;
  const std::string key = "__nested_cs_" + std::to_string(discovered->size());
  (*discovered)[key] = std::move(info);
  return true;
}

/// Recursively inspects a page/Form resource tree for spot colour usage.
bool ScanResourceTreeForSpot(std::string_view res_raw, std::vector<Obj>* objs,
                             std::unordered_set<int>* visited, int depth,
                             std::map<std::string, ColorSpaceInfo>* discovered = nullptr,
                             std::string* error_out = nullptr) {
  if (depth > 16 || objs == nullptr) return false;
  const std::string res = ResolvePdfDictValueCopy(res_raw, objs);
  if (res.empty()) return false;
  bool any_found = false;
  auto map_for = [&](const char* key) -> std::string {
    size_t vs = 0, ve = 0;
    if (!FindTopLevelDictValue(res, key, &vs, &ve)) return {};
    return ResolvePdfDictValueCopy(std::string_view(res).substr(vs, ve - vs), objs);
  };
  const std::string cs_map = map_for("/ColorSpace");
  if (!cs_map.empty()) {
    bool found = false;
    VisitContainerValues(cs_map, [&](std::string_view val) {
      if (ColorSpaceValueIsSpot(val, objs)) {
        found = true;
        if (!AddNestedSpotColorSpaceDefinition(val, objs, discovered, 0,
                                               error_out)) {
          return false;
        }
      }
      return true;
    });
    any_found = any_found || found;
    if (error_out != nullptr && !error_out->empty()) return any_found;
  }
  const std::string xmap = map_for("/XObject");
  if (!xmap.empty()) {
    bool found = false;
    VisitContainerValues(xmap, [&](std::string_view val) {
      int xid = -1;
      const std::string xdict = ResolvePdfDictValueCopy(val, objs, &xid);
      if (xdict.empty()) return true;
      if (xid >= 0 && !visited->insert(xid).second) return true;
      std::string subtype;
      if (TopLevelDictName(xdict, "/Subtype", &subtype)) {
        if (subtype == "Image") {
          size_t cvs = 0, cve = 0;
          if (FindTopLevelDictValue(xdict, "/ColorSpace", &cvs, &cve)) {
            const std::string_view csv =
                std::string_view(xdict).substr(cvs, cve - cvs);
            if (ColorSpaceValueIsSpot(csv, objs)) {
              found = true;
              if (!AddNestedSpotColorSpaceDefinition(csv, objs, discovered, 0,
                                                     error_out)) {
                return false;
              }
            }
          }
        } else if (subtype == "Form") {
          size_t rvs = 0, rve = 0;
          if (FindTopLevelDictValue(xdict, "/Resources", &rvs, &rve) &&
              ScanResourceTreeForSpot(std::string_view(xdict).substr(rvs, rve - rvs),
                                      objs, visited, depth + 1, discovered,
                                      error_out)) {
            found = true;
          }
          if (error_out != nullptr && !error_out->empty()) return false;
        }
      }
      return true;
    });
    any_found = any_found || found;
    if (error_out != nullptr && !error_out->empty()) return any_found;
  }
  const std::string gsmap = map_for("/ExtGState");
  if (!gsmap.empty()) {
    bool found = false;
    VisitContainerValues(gsmap, [&](std::string_view val) {
      int gid = -1;
      const std::string gd = ResolvePdfDictValueCopy(val, objs, &gid);
      if (gd.empty()) return true;
      if (gid >= 0 && !visited->insert(gid).second) return true;
      size_t sms = 0, sme = 0;
      if (!FindTopLevelDictValue(gd, "/SMask", &sms, &sme)) return true;
      const std::string_view sm_raw = std::string_view(gd).substr(sms, sme - sms);
      const size_t smp = SkipPdfSpacesAndComments(sm_raw, 0);
      if (sm_raw.substr(smp, 5) == "/None") return true;
      int smid = -1;
      const std::string smd = ResolvePdfDictValueCopy(sm_raw, objs, &smid);
      if (smd.empty()) return true;
      if (smid >= 0 && !visited->insert(smid).second) return true;
      size_t gvs = 0, gve = 0;
      if (!FindTopLevelDictValue(smd, "/G", &gvs, &gve)) return true;
      const std::string_view g_raw = std::string_view(smd).substr(gvs, gve - gvs);
      int goid = -1;
      const std::string gd_group = ResolvePdfDictValueCopy(g_raw, objs, &goid);
      if (gd_group.empty()) return true;
      if (goid >= 0 && !visited->insert(goid).second) return true;
      size_t rvs = 0, rve = 0;
      if (FindTopLevelDictValue(gd_group, "/Resources", &rvs, &rve) &&
          ScanResourceTreeForSpot(std::string_view(gd_group).substr(rvs, rve - rvs),
                                  objs, visited, depth + 1, discovered,
                                  error_out)) {
        found = true;
      }
      if (error_out != nullptr && !error_out->empty()) return false;
      return true;
    });
    any_found = any_found || found;
    if (error_out != nullptr && !error_out->empty()) return any_found;
  }
  auto scan_shading_map = [&](const std::string& smap) -> bool {
    if (smap.empty()) return false;
    bool found = false;
    VisitContainerValues(smap, [&](std::string_view val) {
      int sid = -1;
      const std::string sd = ResolvePdfDictValueCopy(val, objs, &sid);
      if (sd.empty()) return true;
      if (sid >= 0 && !visited->insert(sid).second) return true;
      size_t cvs = 0, cve = 0;
      if (FindTopLevelDictValue(sd, "/ColorSpace", &cvs, &cve)) {
        const std::string_view csv = std::string_view(sd).substr(cvs, cve - cvs);
        if (ColorSpaceValueIsSpot(csv, objs)) {
          found = true;
          if (!AddNestedSpotColorSpaceDefinition(csv, objs, discovered, 0,
                                                 error_out)) {
            return false;
          }
        }
      }
      size_t rvs = 0, rve = 0;
      if (FindTopLevelDictValue(sd, "/Resources", &rvs, &rve) &&
          ScanResourceTreeForSpot(std::string_view(sd).substr(rvs, rve - rvs), objs,
                                  visited, depth + 1, discovered, error_out)) {
        found = true;
      }
      if (error_out != nullptr && !error_out->empty()) return false;
      return true;
    });
    return found;
  };
  if (scan_shading_map(map_for("/Shading"))) any_found = true;
  if (error_out != nullptr && !error_out->empty()) return any_found;
  const std::string pmap = map_for("/Pattern");
  if (!pmap.empty()) {
    bool found = false;
    VisitContainerValues(pmap, [&](std::string_view val) {
      int pid = -1;
      const std::string pd = ResolvePdfDictValueCopy(val, objs, &pid);
      if (pd.empty()) return true;
      if (pid >= 0 && !visited->insert(pid).second) return true;
      size_t rvs = 0, rve = 0;
      if (FindTopLevelDictValue(pd, "/Resources", &rvs, &rve) &&
          ScanResourceTreeForSpot(std::string_view(pd).substr(rvs, rve - rvs), objs,
                                  visited, depth + 1, discovered, error_out)) {
        found = true;
      }
      if (error_out != nullptr && !error_out->empty()) return false;
      size_t shs = 0, she = 0;
      if (FindTopLevelDictValue(pd, "/Shading", &shs, &she)) {
        const std::string_view shv = std::string_view(pd).substr(shs, she - shs);
        int shid = -1;
        const std::string shd = ResolvePdfDictValueCopy(shv, objs, &shid);
        if (!shd.empty()) {
          if (shid < 0 || visited->insert(shid).second) {
            size_t cvs = 0, cve = 0;
            if (FindTopLevelDictValue(shd, "/ColorSpace", &cvs, &cve)) {
              const std::string_view csv = std::string_view(shd).substr(cvs, cve - cvs);
              if (ColorSpaceValueIsSpot(csv, objs)) {
                found = true;
                if (!AddNestedSpotColorSpaceDefinition(csv, objs, discovered, 0,
                                                       error_out)) {
                  return false;
                }
              }
            }
          }
        }
      }
      return true;
    });
    any_found = any_found || found;
  }
  return any_found;
}


/// Recursively inspects an annotation appearance value (`/AP /N`, `/R`, `/D`,
/// state dictionaries) for spot colour spaces, including Form resources.
bool ScanAnnotAppearanceValueForSpot(
    std::string_view ap_val, std::vector<Obj>* objs,
    std::unordered_set<int>* visited, int depth,
    std::map<std::string, ColorSpaceInfo>* discovered = nullptr,
    std::string* error_out = nullptr) {
  if (depth > 8 || objs == nullptr || visited == nullptr) return false;
  const size_t p = SkipPdfSpacesAndComments(ap_val, 0);
  if (p >= ap_val.size()) return false;
  if (p + 1 < ap_val.size() && ap_val[p] == '<' && ap_val[p + 1] == '<') {
    bool found = false;
    VisitContainerValues(ap_val.substr(p), [&](std::string_view value) {
      if (ScanAnnotAppearanceValueForSpot(value, objs, visited, depth + 1,
                                          discovered, error_out)) {
        found = true;
      }
      if (error_out != nullptr && !error_out->empty()) return false;
      return true;
    });
    return found;
  }
  const int oid = ParseRefToken(ap_val.substr(p));
  if (oid <= 0) return false;
  if (!visited->insert(oid).second) return false;
  Obj* obj = FindObj(objs, oid);
  if (obj == nullptr) return false;
  std::string subtype;
  if (TopLevelDictName(obj->dict, "/Subtype", &subtype) &&
      subtype == "Form") {
    size_t rvs = 0, rve = 0;
    if (!FindTopLevelDictValue(obj->dict, "/Resources", &rvs, &rve)) {
      return false;
    }
    return ScanResourceTreeForSpot(
        std::string_view(obj->dict).substr(rvs, rve - rvs), objs, visited,
        depth + 1, discovered, error_out);
  }
  const size_t op = SkipPdfSpacesAndComments(obj->dict, 0);
  if (op + 1 < obj->dict.size() && obj->dict[op] == '<' &&
      obj->dict[op + 1] == '<') {
    bool found = false;
    VisitContainerValues(obj->dict, [&](std::string_view value) {
      if (ScanAnnotAppearanceValueForSpot(value, objs, visited, depth + 1,
                                          discovered, error_out)) {
        found = true;
      }
      if (error_out != nullptr && !error_out->empty()) return false;
      return true;
    });
    return found;
  }
  return false;
}

/// True when a page's (or inherited) resource tree recursively references any
/// spot colour space (Form/XObject/SMask/PaintType pattern/Shading).
bool PageResourcesContainSpot(int page_oid, std::vector<Obj>* objs,
                              std::map<std::string, ColorSpaceInfo>* discovered = nullptr,
                              std::string* error_out = nullptr) {
  if (objs == nullptr) return false;
  Obj* const page_obj = FindObj(objs, page_oid);
  if (page_obj == nullptr) return false;
  std::string res_raw;
  Obj* res_cur = page_obj;
  for (int depth = 0; depth < 32 && res_cur != nullptr; ++depth) {
    size_t rvs = 0, rve = 0;
    if (FindTopLevelDictValue(res_cur->dict, "/Resources", &rvs, &rve)) {
      res_raw = res_cur->dict.substr(rvs, rve - rvs);
      break;
    }
    const int parent = FindRef(res_cur->dict, "/Parent");
    if (parent < 0) break;
    res_cur = FindObj(objs, parent);
  }
  bool any_found = false;
  std::unordered_set<int> visited;
  if (!res_raw.empty()) {
    any_found = ScanResourceTreeForSpot(res_raw, objs, &visited, 0, discovered,
                                        error_out);
    if (error_out != nullptr && !error_out->empty()) return any_found;
  }
  std::vector<std::string> annots;
  if (GetPageAnnotationEntries(page_obj->dict, objs, &annots)) {
    for (const std::string& entry : annots) {
      int annot_oid = -1;
      const std::string annot_dict =
          ResolvePdfDictValueCopy(entry, objs, &annot_oid);
      if (annot_dict.empty()) continue;
      if (annot_oid >= 0 && !visited.insert(annot_oid).second) continue;
      size_t ap_vs = 0, ap_ve = 0;
      if (!FindTopLevelDictValue(annot_dict, "/AP", &ap_vs, &ap_ve)) continue;
      const std::string ap_dict = ResolvePdfDictValueCopy(
          std::string_view(annot_dict).substr(ap_vs, ap_ve - ap_vs), objs);
      if (ap_dict.empty()) continue;
      for (const char* key : {"/N", "/R", "/D"}) {
        size_t vvs = 0, vve = 0;
        if (!FindTopLevelDictValue(ap_dict, key, &vvs, &vve)) continue;
        if (ScanAnnotAppearanceValueForSpot(
                std::string_view(ap_dict).substr(vvs, vve - vvs), objs,
                &visited, 0, discovered, error_out)) {
          any_found = true;
        }
        if (error_out != nullptr && !error_out->empty()) return any_found;
      }
    }
  }
  return any_found;
}


/// Recursively inspects a page/Form/Pattern resource tree for DeviceRGB
/// content operators in Form XObjects and PaintType 1 tiling patterns.
bool ResourceTreeUsesDeviceRgb(std::string_view res_raw,
                               std::vector<Obj>* objs,
                               std::unordered_set<int>* visited, int depth) {
  if (depth > 16 || objs == nullptr || visited == nullptr) return false;
  const std::string res = ResolvePdfDictValueCopy(res_raw, objs);
  if (res.empty()) return false;
  auto map_for = [&](const char* key) -> std::string {
    size_t vs = 0, ve = 0;
    if (!FindTopLevelDictValue(res, key, &vs, &ve)) return {};
    return ResolvePdfDictValueCopy(
        std::string_view(res).substr(vs, ve - vs), objs);
  };
  const std::string xmap = map_for("/XObject");
  if (!xmap.empty()) {
    bool found = false;
    VisitContainerValues(xmap, [&](std::string_view val) {
      int xid = -1;
      const std::string xdict = ResolvePdfDictValueCopy(val, objs, &xid);
      if (xdict.empty()) return true;
      if (xid >= 0 && !visited->insert(xid).second) return true;
      std::string subtype;
      if (TopLevelDictName(xdict, "/Subtype", &subtype) &&
          subtype == "Form") {
        const Obj* target = xid >= 0 ? FindObj(objs, xid) : nullptr;
        if (target != nullptr) {
          std::string decoded;
          if (!DecodeStream(*target, &decoded) ||
              StreamContainsDeviceRgbOp(decoded)) {
            found = true;
            return true;
          }
        }
        size_t rvs = 0, rve = 0;
        if (FindTopLevelDictValue(xdict, "/Resources", &rvs, &rve) &&
            ResourceTreeUsesDeviceRgb(
                std::string_view(xdict).substr(rvs, rve - rvs), objs, visited,
                depth + 1)) {
          found = true;
        }
      }
      return true;
    });
    if (found) return true;
  }
  const std::string pmap = map_for("/Pattern");
  if (!pmap.empty()) {
    bool found = false;
    VisitContainerValues(pmap, [&](std::string_view val) {
      int pid = -1;
      const std::string pdict = ResolvePdfDictValueCopy(val, objs, &pid);
      if (pdict.empty()) return true;
      if (pid >= 0 && !visited->insert(pid).second) return true;
      double pattern_type = 0.0;
      if (TopLevelDictNumber(pdict, "/PatternType", &pattern_type) &&
          pattern_type == 1.0) {
        const Obj* target = pid >= 0 ? FindObj(objs, pid) : nullptr;
        if (target != nullptr) {
          std::string decoded;
          if (!DecodeStream(*target, &decoded) ||
              StreamContainsDeviceRgbOp(decoded)) {
            found = true;
            return true;
          }
        }
      }
      size_t rvs = 0, rve = 0;
      if (FindTopLevelDictValue(pdict, "/Resources", &rvs, &rve) &&
          ResourceTreeUsesDeviceRgb(
              std::string_view(pdict).substr(rvs, rve - rvs), objs, visited,
              depth + 1)) {
        found = true;
      }
      return true;
    });
    if (found) return true;
  }
  return false;
}

/// Recursively inspects annotation appearance values for DeviceRGB operators.
bool ScanAnnotAppearanceValueForDeviceRgb(std::string_view ap_val,
                                          std::vector<Obj>* objs,
                                          std::unordered_set<int>* visited,
                                          int depth) {
  if (depth > 8 || objs == nullptr || visited == nullptr) return false;
  const size_t p = SkipPdfSpacesAndComments(ap_val, 0);
  if (p >= ap_val.size()) return false;
  if (p + 1 < ap_val.size() && ap_val[p] == '<' && ap_val[p + 1] == '<') {
    bool found = false;
    VisitContainerValues(ap_val.substr(p), [&](std::string_view value) {
      if (ScanAnnotAppearanceValueForDeviceRgb(value, objs, visited,
                                               depth + 1)) {
        found = true;
      }
      return true;
    });
    return found;
  }
  const int oid = ParseRefToken(ap_val.substr(p));
  if (oid <= 0) return false;
  if (!visited->insert(oid).second) return false;
  Obj* obj = FindObj(objs, oid);
  if (obj == nullptr) return false;
  std::string subtype;
  if (TopLevelDictName(obj->dict, "/Subtype", &subtype) &&
      subtype == "Form") {
    std::string decoded;
    if (!DecodeStream(*obj, &decoded) ||
        StreamContainsDeviceRgbOp(decoded)) {
      return true;
    }
    size_t rvs = 0, rve = 0;
    if (FindTopLevelDictValue(obj->dict, "/Resources", &rvs, &rve)) {
      return ResourceTreeUsesDeviceRgb(
          std::string_view(obj->dict).substr(rvs, rve - rvs), objs, visited,
          depth + 1);
    }
    return false;
  }
  const size_t op = SkipPdfSpacesAndComments(obj->dict, 0);
  if (op + 1 < obj->dict.size() && obj->dict[op] == '<' &&
      obj->dict[op + 1] == '<') {
    bool found = false;
    VisitContainerValues(obj->dict, [&](std::string_view value) {
      if (ScanAnnotAppearanceValueForDeviceRgb(value, objs, visited,
                                               depth + 1)) {
        found = true;
      }
      return true;
    });
    return found;
  }
  return false;
}

/// True when a page's content stream, reachable Form/Pattern resources, or
/// annotation appearance streams contain DeviceRGB operators.
///
/// @param page_oid OID of the page object.
/// @param objs     Parsed document objects.
/// @returns True when any page content/resource/annotation stream uses DeviceRGB.
/// @throws This function does not throw.
bool PageUsesDeviceRgb(int page_oid, std::vector<Obj>* objs) {
  if (objs == nullptr) return false;
  Obj* const page_obj = FindObj(objs, page_oid);
  if (page_obj == nullptr) return false;
  std::set<int> content_oids;
  CollectPageContentStreamOids(page_obj->dict, objs, &content_oids);
  for (const int oid : content_oids) {
    Obj* co = FindObj(objs, oid);
    if (co == nullptr || !co->is_stream) continue;
    std::string decoded;
    if (!DecodeStream(*co, &decoded) ||
        StreamContainsDeviceRgbOp(decoded)) {
      return true;
    }
  }
  std::string res_raw;
  Obj* res_cur = page_obj;
  for (int depth = 0; depth < 32 && res_cur != nullptr; ++depth) {
    size_t rvs = 0, rve = 0;
    if (FindTopLevelDictValue(res_cur->dict, "/Resources", &rvs, &rve)) {
      res_raw = res_cur->dict.substr(rvs, rve - rvs);
      break;
    }
    const int parent = FindRef(res_cur->dict, "/Parent");
    if (parent < 0) break;
    res_cur = FindObj(objs, parent);
  }
  if (!res_raw.empty()) {
    std::unordered_set<int> visited;
    if (ResourceTreeUsesDeviceRgb(res_raw, objs, &visited, 0)) return true;
  }
  std::vector<std::string> annots;
  if (GetPageAnnotationEntries(page_obj->dict, objs, &annots)) {
    for (const std::string& entry : annots) {
      int annot_oid = -1;
      const std::string annot_dict =
          ResolvePdfDictValueCopy(entry, objs, &annot_oid);
      if (annot_dict.empty()) continue;
      size_t ap_vs = 0, ap_ve = 0;
      if (!FindTopLevelDictValue(annot_dict, "/AP", &ap_vs, &ap_ve)) continue;
      const std::string ap_dict = ResolvePdfDictValueCopy(
          std::string_view(annot_dict).substr(ap_vs, ap_ve - ap_vs), objs);
      if (ap_dict.empty()) continue;
      for (const char* key : {"/N", "/R", "/D"}) {
        size_t vvs = 0, vve = 0;
        if (!FindTopLevelDictValue(ap_dict, key, &vvs, &vve)) continue;
        std::unordered_set<int> visited;
        if (ScanAnnotAppearanceValueForDeviceRgb(
                std::string_view(ap_dict).substr(vvs, vve - vvs), objs,
                &visited, 0)) {
          return true;
        }
      }
    }
  }
  return false;
}

/// True when the document contains any /Separation or /DeviceN colour space
/// token anywhere in its object dictionaries (including unused resources).
bool DocumentContainsSpotColor(const std::vector<Obj>* objs) {
  if (objs == nullptr) return false;
  for (const Obj& o : *objs) {
    const std::string& d = o.dict;
    for (size_t i = 0; i < d.size(); ++i) {
      if (d[i] != '/') continue;
      size_t j = i + 1;
      while (j < d.size() &&
             !IsPdfBoundary(static_cast<unsigned char>(d[j]))) {
        ++j;
      }
      const std::string decoded = UnescapePdfName(d.substr(i, j - i));
      if (decoded == "/Separation" || decoded == "/DeviceN") return true;
      i = j > i ? j - 1 : i;
    }
  }
  return false;
}

/// Removes unused spot colour-space entries from a `/ColorSpace` resource map.
/// Returns the rewritten dictionary and sets `changed` when entries were removed.
std::string PruneSpotColorSpaceDict(std::string_view dict,
                                    std::vector<Obj>* objs, bool* changed) {
  const size_t start = SkipPdfSpacesAndComments(dict, 0);
  if (start + 1 >= dict.size() || dict[start] != '<' || dict[start + 1] != '<') {
    return std::string(dict);
  }
  const size_t end = SkipPdfValue(dict, start);
  if (end <= start) return std::string(dict);
  std::string out = "<<";
  size_t pos = start + 2;
  while (pos < end - 2) {
    pos = SkipPdfSpacesAndComments(dict, pos);
    if (pos >= end - 2) break;
    if (dict[pos] != '/') {
      const size_t next = SkipPdfValue(dict, pos);
      if (next <= pos) break;
      out.append(dict.substr(pos, next - pos));
      pos = next;
      continue;
    }
    const size_t key_end = SkipPdfValue(dict, pos);
    if (key_end <= pos) break;
    const std::string key(dict.substr(pos, key_end - pos));
    const size_t vstart = SkipPdfSpacesAndComments(dict, key_end);
    const size_t vend = SkipPdfValue(dict, vstart);
    if (vend <= vstart) break;
    const std::string_view val = dict.substr(vstart, vend - vstart);
    if (ColorSpaceValueIsSpot(val, objs)) {
      if (changed != nullptr) *changed = true;
    } else {
      out += ' ' + key + ' ' + std::string(val);
    }
    pos = vend;
  }
  out += " >>";
  return out;
}

/// Removes spot colour-space entries from every `/ColorSpace` dictionary in
/// the document (convert-to-process PDF/X-1a must retain zero spots).
bool PruneSpotColorSpacesForConvert(std::vector<Obj>* objs,
                                    std::string* error_out) {
  if (objs == nullptr) return true;
  auto prune_color_space_entry = [&](std::string* dict) -> bool {
    size_t cvs = 0, cve = 0;
    if (!FindTopLevelDictValue(*dict, "/ColorSpace", &cvs, &cve)) return true;
    const std::string_view val =
        std::string_view(*dict).substr(cvs, cve - cvs);
    const size_t vp = SkipPdfSpacesAndComments(val, 0);
    if (vp + 1 < val.size() && val[vp] == '<' && val[vp + 1] == '<') {
      bool changed = false;
      const std::string pruned = PruneSpotColorSpaceDict(val, objs, &changed);
      if (changed) dict->replace(cvs, cve - cvs, pruned);
      return true;
    }
    const int oid = ParseRefToken(val);
    if (oid >= 0) {
      if (Obj* target = FindObj(objs, oid)) {
        bool changed = false;
        const std::string pruned =
            PruneSpotColorSpaceDict(target->dict, objs, &changed);
        if (changed) target->dict = pruned;
      }
      return true;
    }
    // A top-level /ColorSpace array value (rare) is handled by the outer scan.
    return true;
  };
  // Resource dictionary objects (and any object with a top-level /ColorSpace).
  for (size_t i = 0; i < objs->size(); ++i) {
    prune_color_space_entry(&(*objs)[i].dict);
  }
  // Page/Form/Pattern dicts with a top-level /Resources dictionary.
  for (size_t i = 0; i < objs->size(); ++i) {
    Obj& o = (*objs)[i];
    size_t rvs = 0, rve = 0;
    if (!FindTopLevelDictValue(o.dict, "/Resources", &rvs, &rve)) continue;
    const std::string_view val =
        std::string_view(o.dict).substr(rvs, rve - rvs);
    const size_t vp = SkipPdfSpacesAndComments(val, 0);
    if (vp + 1 < val.size() && val[vp] == '<' && val[vp + 1] == '<') {
      std::string resources(val);
      if (prune_color_space_entry(&resources) && resources != val) {
        o.dict.replace(rvs, rve - rvs, resources);
      }
    } else {
      const int oid = ParseRefToken(val);
      if (oid >= 0) {
        if (Obj* target = FindObj(objs, oid)) {
          prune_color_space_entry(&target->dict);
        }
      }
    }
  }
  // Verify no `/ColorSpace` map, direct Shading/Image `/ColorSpace` array,
  // or inline `/Resources /Shading` entry still references a spot colour.
  auto dict_has_spot_entry = [&](const std::string& dict) -> bool {
    size_t cvs = 0, cve = 0;
    if (!FindTopLevelDictValue(dict, "/ColorSpace", &cvs, &cve)) return false;
    const std::string_view val =
        std::string_view(dict).substr(cvs, cve - cvs);
    const size_t vp = SkipPdfSpacesAndComments(val, 0);
    if (vp < val.size() && val[vp] == '[') {
      return ColorSpaceValueIsSpot(val, objs);
    }
    std::string_view map;
    if (vp + 1 < val.size() && val[vp] == '<' && val[vp + 1] == '<') {
      map = val;
    } else {
      const int oid = ParseRefToken(val);
      if (oid >= 0) {
        const Obj* target = FindObj(const_cast<std::vector<Obj>*>(objs), oid);
        if (target != nullptr) {
          const std::string_view target_val =
              std::string_view(target->dict);
          const size_t tp = SkipPdfSpacesAndComments(target_val, 0);
          if (tp < target_val.size() && target_val[tp] == '[') {
            return ColorSpaceValueIsSpot(target_val, objs);
          }
          map = target->dict;
        }
      }
    }
    if (map.empty()) return false;
    const size_t start = SkipPdfSpacesAndComments(map, 0);
    if (start + 1 >= map.size() || map[start] != '<' || map[start + 1] != '<') return false;
    const size_t end = SkipPdfValue(map, start);
    size_t pos = start + 2;
    while (pos < end - 2) {
      pos = SkipPdfSpacesAndComments(map, pos);
      if (pos >= end - 2) break;
      if (map[pos] != '/') {
        const size_t next = SkipPdfValue(map, pos);
        if (next <= pos) break;
        pos = next;
        continue;
      }
      const size_t key_end = SkipPdfValue(map, pos);
      if (key_end <= pos) break;
      const size_t vstart = SkipPdfSpacesAndComments(map, key_end);
      const size_t vend = SkipPdfValue(map, vstart);
      if (vend <= vstart) break;
      if (ColorSpaceValueIsSpot(map.substr(vstart, vend - vstart), objs)) return true;
      pos = vend;
    }
    return false;
  };
  for (const Obj& o : *objs) {
    if (dict_has_spot_entry(o.dict)) {
      if (error_out != nullptr) {
        *error_out = "Spot colour-space resource remains after convert-to-process normalization";
      }
      return false;
    }
    size_t rvs = 0, rve = 0;
    if (FindTopLevelDictValue(o.dict, "/Resources", &rvs, &rve)) {
      const std::string_view val =
          std::string_view(o.dict).substr(rvs, rve - rvs);
      const size_t vp = SkipPdfSpacesAndComments(val, 0);
      std::string_view res_dict;
      if (vp + 1 < val.size() && val[vp] == '<' && val[vp + 1] == '<') {
        res_dict = val;
      } else {
        const int oid = ParseRefToken(val);
        if (oid >= 0) {
          const Obj* target = FindObj(const_cast<std::vector<Obj>*>(objs), oid);
          if (target != nullptr) res_dict = target->dict;
        }
      }
      if (!res_dict.empty()) {
        if (dict_has_spot_entry(std::string(res_dict))) {
          if (error_out != nullptr) {
            *error_out = "Spot colour-space resource remains after convert-to-process normalization";
          }
          return false;
        }
        // Inline shading dictionaries directly inside /Resources /Shading
        // have their own /ColorSpace entry and bypass resource-map pruning.
        size_t svs = 0, sve = 0;
        if (FindTopLevelDictValue(res_dict, "/Shading", &svs, &sve)) {
          const std::string_view sval = res_dict.substr(svs, sve - svs);
          const size_t sp = SkipPdfSpacesAndComments(sval, 0);
          std::string_view smap;
          if (sp + 1 < sval.size() && sval[sp] == '<' && sval[sp + 1] == '<') {
            smap = sval;
          } else {
            const int soid = ParseRefToken(sval);
            if (soid >= 0) {
              const Obj* st = FindObj(const_cast<std::vector<Obj>*>(objs), soid);
              if (st != nullptr) smap = st->dict;
            }
          }
          size_t spos = smap.empty() ? 0 : SkipPdfSpacesAndComments(smap, 0);
          const size_t send = (spos < smap.size()) ? SkipPdfValue(smap, spos) : 0;
          if (spos + 1 < smap.size() && smap[spos] == '<' &&
              smap[spos + 1] == '<' && send >= spos + 4) {
            spos = SkipPdfSpacesAndComments(smap, spos + 2);
            while (spos + 2 <= send) {
              if (smap[spos] != '/') break;
              const size_t key_end = SkipPdfValue(smap, spos);
              if (key_end <= spos) break;
              const size_t sh_start = SkipPdfSpacesAndComments(smap, key_end);
              const size_t sh_end = SkipPdfValue(smap, sh_start);
              if (sh_end <= sh_start) break;
              const std::string_view sh_val = smap.substr(sh_start, sh_end - sh_start);
              const size_t shp = SkipPdfSpacesAndComments(sh_val, 0);
              std::string_view sh_dict;
              if (shp + 1 < sh_val.size() && sh_val[shp] == '<' && sh_val[shp + 1] == '<') {
                sh_dict = sh_val;
              } else {
                const int sh_oid = ParseRefToken(sh_val);
                if (sh_oid >= 0) {
                  const Obj* sh_obj = FindObj(const_cast<std::vector<Obj>*>(objs), sh_oid);
                  if (sh_obj != nullptr && dict_has_spot_entry(sh_obj->dict)) {
                    if (error_out != nullptr) {
                      *error_out = "Spot colour-space resource remains after convert-to-process normalization";
                    }
                    return false;
                  }
                }
              }
              if (!sh_dict.empty() && dict_has_spot_entry(std::string(sh_dict))) {
                if (error_out != nullptr) {
                  *error_out = "Spot colour-space resource remains after convert-to-process normalization";
                }
                return false;
              }
              spos = sh_end;
              spos = SkipPdfSpacesAndComments(smap, spos);
            }
          }
        }
      }
    }
  }
  return true;
}
/// Recursive PDF/X-1a /Filter validator (escaped names, indirect refs, arrays).
bool CheckPdfx1aFilterValue(std::string_view raw_val,
                            const std::vector<Obj>* objs, int depth,
                            std::unordered_set<int>* visited,
                            std::string* error_out) {
  constexpr int kMaxFilterDepth = 12;
  if (depth > kMaxFilterDepth) {
    if (error_out != nullptr) {
      *error_out = "Cyclic or overly nested /Filter reference in PDF/X-1a";
    }
    return false;
  }
  size_t p = SkipPdfSpacesAndComments(raw_val, 0);
  if (p >= raw_val.size()) return true;
  const std::string_view val = raw_val.substr(p);
  const size_t end = SkipPdfValue(val, 0);
  const std::string_view token = val.substr(0, end > 0 ? end : val.size());
  const size_t tp = SkipPdfSpacesAndComments(token, 0);
  if (tp >= token.size()) return true;
  if (token[tp] == '/') {
    size_t ne = tp + 1;
    while (ne < token.size() &&
           !IsPdfBoundary(static_cast<unsigned char>(token[ne]))) {
      ++ne;
    }
    const std::string decoded =
        UnescapePdfName(token.substr(tp, ne - tp));
    for (const char* forbidden : {"/LZWDecode", "/LZW", "/JPXDecode",
                                  "/JBIG2Decode", "/Crypt"}) {
      if (decoded == forbidden) {
        if (error_out != nullptr) {
          *error_out = std::string("PDF/X-1a forbids stream filter ") +
                       forbidden + " (ISO 15930-1:2001 §6.1.10)";
        }
        return false;
      }
    }
    return true;
  }
  if (token[tp] == '[') {
    bool ok = VisitContainerValues(token, [&](std::string_view entry) {
      return CheckPdfx1aFilterValue(entry, objs, depth + 1, visited, error_out);
    });
    if (!ok && error_out != nullptr && error_out->empty()) {
      *error_out = "Malformed /Filter array in PDF/X-1a";
    }
    return ok;
  }
  if (token.compare(0, 4, "null") == 0 &&
      (token.size() == 4 || IsPdfBoundary(static_cast<unsigned char>(token[4])))) {
    return true;
  }
  const int oid = ParseRefToken(token);
  if (oid > 0) {
    if (objs == nullptr || !visited->insert(oid).second) {
      if (error_out != nullptr) {
        *error_out = "Cyclic or overly nested /Filter reference in PDF/X-1a";
      }
      return false;
    }
    const Obj* target = FindObj(const_cast<std::vector<Obj>*>(objs), oid);
    if (target == nullptr) {
      if (error_out != nullptr) {
        *error_out = "Missing /Filter indirect reference in PDF/X-1a";
      }
      return false;
    }
    return CheckPdfx1aFilterValue(target->dict, objs, depth + 1, visited,
                                  error_out);
  }
  return true;
}

/// PDF/X-1a forbidden stream filters (ISO 15930-1:2001 §6.1.10).
bool ValidatePdfx1aFilters(const std::vector<Obj>* objs, std::string* error_out) {
  if (objs == nullptr) return true;
  for (const Obj& o : *objs) {
    if (!o.is_stream) continue;
    const std::string_view dict = o.dict;
    size_t pos = SkipPdfSpacesAndComments(dict, 0);
    if (pos + 1 < dict.size() && dict[pos] == '<' && dict[pos + 1] == '<') {
      pos += 2;
    } else {
      pos = 0;
    }
    while (pos < dict.size()) {
      pos = SkipPdfSpacesAndComments(dict, pos);
      if (pos >= dict.size()) break;
      if (pos + 1 < dict.size() && dict[pos] == '>' && dict[pos + 1] == '>') {
        break;
      }
      if (dict[pos] != '/') {
        const size_t next = SkipPdfValue(dict, pos);
        if (next <= pos) break;
        pos = next;
        continue;
      }
      const size_t name_start = pos;
      size_t name_end = pos + 1;
      while (name_end < dict.size() &&
             !IsPdfBoundary(static_cast<unsigned char>(dict[name_end]))) {
        ++name_end;
      }
      const size_t vs = SkipPdfSpacesAndComments(dict, name_end);
      if (vs >= dict.size() ||
          (vs + 1 < dict.size() && dict[vs] == '>' && dict[vs + 1] == '>')) {
        break;
      }
      const size_t ve = SkipPdfValue(dict, vs);
      if (ve <= vs) break;
      if (UnescapePdfName(dict.substr(name_start, name_end - name_start)) ==
          "/Filter") {
        std::unordered_set<int> visited;
        if (!CheckPdfx1aFilterValue(dict.substr(vs, ve - vs), objs, 0,
                                    &visited, error_out)) {
          return false;
        }
      }
      pos = ve;
    }
  }
  return true;
}


/// True when a resource dictionary's `/ColorSpace` map defines `name` (with
/// leading slash, already unescaped).
bool ResourceColorSpaceMapContainsName(std::string_view res_raw,
                                       std::string_view name,
                                       std::vector<Obj>* objs) {
  if (res_raw.empty() || name.empty()) return false;
  const std::string res = ResolvePdfDictValueCopy(res_raw, objs);
  if (res.empty()) return false;
  size_t cvs = 0, cve = 0;
  if (!FindTopLevelDictValue(res, "/ColorSpace", &cvs, &cve)) return false;
  const std::string map = ResolvePdfDictValueCopy(
      std::string_view(res).substr(cvs, cve - cvs), objs);
  if (map.empty()) return false;
  size_t pos = SkipPdfSpacesAndComments(map, 0);
  if (pos + 1 >= map.size() || map[pos] != '<' || map[pos + 1] != '<') {
    return false;
  }
  pos += 2;
  while (pos < map.size()) {
    pos = SkipPdfSpacesAndComments(map, pos);
    if (pos + 1 < map.size() && map[pos] == '>' && map[pos + 1] == '>') {
      break;
    }
    if (map[pos] != '/') break;
    const size_t key_end = SkipPdfValue(map, pos);
    if (key_end <= pos) break;
    const std::string key = map.substr(pos, key_end - pos);
    if (UnescapePdfName(key) == name) return true;
    const size_t vs = SkipPdfSpacesAndComments(map, key_end);
    if (vs >= map.size()) break;
    const size_t ve = SkipPdfValue(map, vs);
    if (ve <= vs) break;
    pos = ve;
  }
  return false;
}

/// Verifies every `/Name cs` / `/Name CS` operator in final output streams
/// resolves to a resource colour-space definition or a standard device space.
bool ValidateNoDanglingColorSpaceRefs(const std::vector<Obj>* objs,
                                      std::string* error_out) {
  if (objs == nullptr) return true;
  std::map<int, std::string> stream_res;
  for (const Obj& o : *objs) {
    std::string page_type;
    if (!TopLevelDictName(o.dict, "/Type", &page_type) ||
        page_type != "Page") {
      continue;
    }
    std::set<int> content_oids;
    CollectPageContentStreamOids(o.dict, const_cast<std::vector<Obj>*>(objs),
                                 &content_oids);
    if (content_oids.empty()) continue;
    std::string res_raw;
    const Obj* cur = &o;
    for (int depth = 0; depth < 32 && cur != nullptr; ++depth) {
      size_t rvs = 0, rve = 0;
      if (FindTopLevelDictValue(cur->dict, "/Resources", &rvs, &rve)) {
        res_raw = cur->dict.substr(rvs, rve - rvs);
        break;
      }
      const int parent = FindRef(cur->dict, "/Parent");
      if (parent < 0) break;
      cur = FindObj(const_cast<std::vector<Obj>*>(objs), parent);
    }
    const std::string res = ResolvePdfDictValueCopy(
        res_raw, const_cast<std::vector<Obj>*>(objs));
    for (const int oid : content_oids) stream_res[oid] = res;
  }
  for (const Obj& o : *objs) {
    if (!o.is_stream) continue;
    std::string subtype;
    const bool is_form =
        TopLevelDictName(o.dict, "/Subtype", &subtype) && subtype == "Form";
    double pattern_type = 0.0;
    const bool is_pattern =
        TopLevelDictNumber(o.dict, "/PatternType", &pattern_type) &&
        pattern_type == 1.0;
    if (!is_form && !is_pattern) continue;
    std::string res_raw;
    size_t rvs = 0, rve = 0;
    if (FindTopLevelDictValue(o.dict, "/Resources", &rvs, &rve)) {
      res_raw = o.dict.substr(rvs, rve - rvs);
    }
    stream_res[o.oid] = ResolvePdfDictValueCopy(
        res_raw, const_cast<std::vector<Obj>*>(objs));
  }
  for (const auto& [oid, res] : stream_res) {
    const Obj* co = FindObj(const_cast<std::vector<Obj>*>(objs), oid);
    if (co == nullptr || !co->is_stream) continue;
    std::string decoded;
    if (!DecodeStream(*co, &decoded)) {
      if (error_out != nullptr) {
        *error_out =
            "Cannot decode PDF/X-1a output stream for color-space reference "
            "validation";
      }
      return false;
    }
    const std::vector<std::string> tokens = Tokenize(decoded);
    std::string prev;
    for (const std::string& tok : tokens) {
      if ((tok == "cs" || tok == "CS") && !prev.empty() && prev[0] == '/') {
        const std::string name = UnescapePdfName(prev);
        const bool standard = name == "/DeviceGray" || name == "/DeviceCMYK" ||
                              name == "/Pattern" || name == "/G" ||
                              name == "/CMYK";
        if (!standard &&
            !ResourceColorSpaceMapContainsName(
                res, name, const_cast<std::vector<Obj>*>(objs))) {
          if (error_out != nullptr) {
            *error_out =
                "PDF/X-1a output contains dangling color-space reference " +
                prev;
          }
          return false;
        }
      }
      prev = tok;
    }
  }
  return true;
}

/// Final output gate: PDF/X-1a forbids DeviceRGB operators in page content,
/// reachable Form/Pattern streams, and annotation appearance streams.
bool ValidatePdfx1aNoDeviceRgbOps(const std::vector<Obj>& objs,
                                  std::string* error_out) {
  std::set<int> target_oids;
  for (const Obj& o : objs) {
    std::string page_type;
    if (TopLevelDictName(o.dict, "/Type", &page_type) && page_type == "Page") {
      CollectPageContentStreamOids(
          o.dict, const_cast<std::vector<Obj>*>(&objs), &target_oids);
    }
    if (!o.is_stream) continue;
    std::string subtype;
    const bool is_form =
        TopLevelDictName(o.dict, "/Subtype", &subtype) && subtype == "Form";
    double pattern_type = 0.0;
    const bool is_pattern =
        TopLevelDictNumber(o.dict, "/PatternType", &pattern_type) &&
        pattern_type == 1.0;
    if (is_form || is_pattern) target_oids.insert(o.oid);
  }
  for (const int oid : target_oids) {
    const Obj* co = FindObj(const_cast<std::vector<Obj>*>(&objs), oid);
    if (co == nullptr || !co->is_stream) continue;
    std::string decoded;
    if (!DecodeStream(*co, &decoded)) {
      if (error_out != nullptr) {
        *error_out = "Cannot decode PDF/X-1a output stream for DeviceRGB "
                     "operator validation";
      }
      return false;
    }
    if (StreamContainsDeviceRgbOp(decoded)) {
      if (error_out != nullptr) {
        *error_out =
            "PDF/X-1a forbids DeviceRGB operators (rg/RG/DeviceRGB) "
            "(ISO 15930-1:2001 §6.2.2)";
      }
      return false;
    }
  }
  return true;
}

/// Recursively checks a direct PDF dictionary/array value for PDF/X-1a
/// forbidden structure keys: `/OPI`, `/JS`, `/S /JavaScript` (including
/// 16-hex-escaped action names), and `/XFA`. Duplicate dictionary keys are
/// rejected fail-closed, and traversal fails closed when nesting depth exceeds
/// `kMaxForbiddenKeyScanDepth`.
///
/// @param val       Direct PDF value bytes (leading whitespace/comments allowed).
/// @param depth     Current recursion depth.
/// @param error_out Receives an explicit failure reason when validation fails.
/// @returns True when no forbidden/duplicate keys are present.
/// @throws This function does not throw.
bool ValidateDictOrArrayNoForbiddenKeys(std::string_view val, int depth,
                                        std::string* error_out) {
  constexpr int kMaxForbiddenKeyScanDepth = 64;
  if (depth > kMaxForbiddenKeyScanDepth) {
    if (error_out != nullptr) {
      *error_out =
          "PDF dictionary/array nesting depth exceeds PDF/X-1a validation limit";
    }
    return false;
  }
  const size_t p = SkipPdfSpacesAndComments(val, 0);
  if (p >= val.size()) return true;
  const std::string_view view = val.substr(p);
  if (view.size() >= 2 && view[0] == '<' && view[1] == '<') {
    bool forbidden_found = false;
    std::set<std::string> seen_keys;
    VisitTopLevelDictEntries(view, [&](std::string_view key,
                                       std::string_view entry_val) {
      if (key == "/OPI") {
        if (error_out != nullptr) {
          *error_out =
              "PDF/X-1a forbids /OPI entries (ISO 15930-1:2001 §6.1.12)";
        }
        forbidden_found = true;
        return false;
      }
      if (key == "/JS") {
        if (error_out != nullptr) {
          *error_out =
              "PDF/X-1a forbids /JavaScript actions (ISO 15930-1:2001)";
        }
        forbidden_found = true;
        return false;
      }
      if (key == "/XFA") {
        if (error_out != nullptr) {
          *error_out =
              "PDF/X-1a forbids /AcroForm /XFA (ISO 15930-1:2001)";
        }
        forbidden_found = true;
        return false;
      }
      if (key == "/S" && !entry_val.empty() && entry_val.front() == '/' &&
          UnescapePdfName(entry_val) == "/JavaScript") {
        if (error_out != nullptr) {
          *error_out =
              "PDF/X-1a forbids /JavaScript actions (ISO 15930-1:2001)";
        }
        forbidden_found = true;
        return false;
      }
      if (!seen_keys.insert(std::string(key)).second) {
        if (error_out != nullptr) {
          *error_out =
              "PDF/X-1a forbids duplicate dictionary key " + std::string(key) +
              " (ISO 15930-1:2001)";
        }
        forbidden_found = true;
        return false;
      }
      if (!ValidateDictOrArrayNoForbiddenKeys(entry_val, depth + 1,
                                              error_out)) {
        forbidden_found = true;
        return false;
      }
      return true;
    });
    return !forbidden_found;
  }
  if (view[0] == '[') {
    bool forbidden_found = false;
    VisitContainerValues(view, [&](std::string_view elem) {
      if (!ValidateDictOrArrayNoForbiddenKeys(elem, depth + 1, error_out)) {
        forbidden_found = true;
        return false;
      }
      return true;
    });
    return !forbidden_found;
  }
  return true;
}

/// Validates an ExtGState dictionary's transfer functions before any scrub
/// can silently remove them. ISO 15930-1:2001 §6.5 forbids non-identity
/// transfer functions; `/TR /Identity` and `/TR2 /Default` (or `/Identity`)
/// are the only accepted values.
bool ValidateExtGStateTransferDict(std::string_view dict,
                                   std::string* error_out) {
  for (const char* key : {"/TR", "/TR2"}) {
    size_t vs = 0, ve = 0;
    if (!FindTopLevelDictValue(dict, key, &vs, &ve)) continue;
    const std::string_view val = dict.substr(vs, ve - vs);
    const bool allow_default = std::string_view(key) == "/TR2";
    std::string tval;
    if (Trim(val) == "null") continue;
    if (val.size() >= 2 && val.front() == '/') {
      tval = UnescapePdfName(val);
      if (tval == "/Identity" || (allow_default && tval == "/Default")) continue;
    }
    if (error_out != nullptr) {
      *error_out =
          "PDF/X-1a forbids non-identity ExtGState " + std::string(key) +
          " transfer functions (ISO 15930-1:2001 §6.5)";
    }
    return false;
  }
  return true;
}

/// Scans all ExtGState objects (direct, resource-referenced, and inline)
/// before `ScrubTransparencyStructures` removes `/TR`/`/TR2`.
bool ValidateExtGStateTransfers(const std::vector<Obj>& objs,
                                std::string* error_out) {
  auto find_obj = [&](int oid) -> const Obj* {
    for (const Obj& o : objs) {
      if (o.oid == oid) return &o;
    }
    return nullptr;
  };
  std::set<int> extgstate_oids;
  bool scan_ok = true;
  auto parse_map = [&](std::string_view map_dict) {
    size_t pos = SkipPdfSpacesAndComments(map_dict, 0);
    if (pos + 1 < map_dict.size() && map_dict[pos] == '<' &&
        map_dict[pos + 1] == '<') {
      pos += 2;
    } else {
      pos = 0;
    }
    while (pos < map_dict.size()) {
      pos = SkipPdfSpacesAndComments(map_dict, pos);
      if (pos >= map_dict.size()) break;
      if (pos + 1 < map_dict.size() && map_dict[pos] == '>' &&
          map_dict[pos + 1] == '>') {
        break;
      }
      if (map_dict[pos] != '/') {
        const size_t next = SkipPdfValue(map_dict, pos);
        if (next <= pos) break;
        pos = next;
        continue;
      }
      const size_t ns = pos + 1;
      size_t ne = ns;
      while (ne < map_dict.size() &&
             !IsPdfBoundary(static_cast<unsigned char>(map_dict[ne]))) {
        ++ne;
      }
      const size_t vs = SkipPdfSpacesAndComments(map_dict, ne);
      if (vs >= map_dict.size() ||
          (vs + 1 < map_dict.size() && map_dict[vs] == '>' &&
           map_dict[vs + 1] == '>')) {
        break;
      }
      const size_t ve = SkipPdfValue(map_dict, vs);
      if (ve <= vs) break;
      const std::string_view val = map_dict.substr(vs, ve - vs);
      if (val.size() >= 2 && val[0] == '<' && val[1] == '<') {
        if (!ValidateExtGStateTransferDict(val, error_out)) {
          scan_ok = false;
          return;
        }
      } else {
        const int oid = ParseRefToken(val);
        if (oid > 0) extgstate_oids.insert(oid);
      }
      pos = ve;
    }
  };
  auto scan_extgstate_value = [&](std::string_view v) {
    const size_t p = SkipPdfSpacesAndComments(v, 0);
    if (p + 1 < v.size() && v[p] == '<' && v[p + 1] == '<') {
      parse_map(v.substr(p));
      return;
    }
    const int oid = ParseRefToken(v.substr(p));
    if (oid > 0) {
      if (const Obj* m = find_obj(oid)) parse_map(m->dict);
    }
  };
  auto scan_resources = [&](std::string_view res) {
    size_t gvs = 0, gve = 0;
    if (!FindTopLevelDictValue(res, "/ExtGState", &gvs, &gve)) return;
    scan_extgstate_value(res.substr(gvs, gve - gvs));
  };
  for (const Obj& o : objs) {
    if (!scan_ok) return false;
    size_t evs = 0, eve = 0;
    if (FindTopLevelDictValue(o.dict, "/ExtGState", &evs, &eve)) {
      scan_extgstate_value(
          std::string_view(o.dict).substr(evs, eve - evs));
    }
    size_t rvs = 0, rve = 0;
    if (FindTopLevelDictValue(o.dict, "/Resources", &rvs, &rve)) {
      const std::string_view rval =
          std::string_view(o.dict).substr(rvs, rve - rvs);
      const size_t p = SkipPdfSpacesAndComments(rval, 0);
      if (p + 1 < rval.size() && rval[p] == '<' && rval[p + 1] == '<') {
        scan_resources(rval.substr(p));
      } else {
        const int roid = ParseRefToken(rval.substr(p));
        if (roid > 0) {
          if (const Obj* ro = find_obj(roid)) scan_resources(ro->dict);
        }
      }
    }
  }
  if (!scan_ok) return false;
  for (const Obj& o : objs) {
    std::string obj_type;
    const bool is_ext =
        (TopLevelDictName(o.dict, "/Type", &obj_type) &&
         obj_type == "ExtGState") ||
        extgstate_oids.count(o.oid) > 0;
    if (is_ext && !ValidateExtGStateTransferDict(o.dict, error_out)) {
      return false;
    }
  }
  return true;
}

/// PDF/X-1a forbidden document structures (ISO 15930-1:2001).
bool ValidatePdfx1aForbiddenStructures(const std::vector<Obj>* objs,
                                       int catalog_oid,
                                       std::string* error_out) {
  if (objs == nullptr) return true;
  const Obj* catalog = nullptr;
  if (catalog_oid >= 0) {
    catalog = FindObj(const_cast<std::vector<Obj>*>(objs), catalog_oid);
  }
  if (catalog == nullptr) {
    for (const Obj& o : *objs) {
      std::string obj_type;
      if (TopLevelDictName(o.dict, "/Type", &obj_type) &&
          obj_type == "Catalog") {
        catalog = &o;
        break;
      }
    }
  }
  if (catalog != nullptr) {
    size_t vs = 0, ve = 0;
    if (FindTopLevelDictValue(catalog->dict, "/Encrypt", &vs, &ve)) {
      if (error_out != nullptr) {
        *error_out =
            "PDF/X-1a forbids /Encrypt entries (ISO 15930-1:2001 §6.17)";
      }
      return false;
    }
    if (FindTopLevelDictValue(catalog->dict, "/OCProperties", &vs, &ve)) {
      if (error_out != nullptr) {
        *error_out =
            "PDF/X-1a forbids /OCProperties (optional content layers) "
            "(ISO 15930-1:2001)";
      }
      return false;
    }
    if (FindTopLevelDictValue(catalog->dict, "/AcroForm", &vs, &ve)) {
      const std::string acro = ResolvePdfDictValueCopy(
          std::string_view(catalog->dict).substr(vs, ve - vs),
          const_cast<std::vector<Obj>*>(objs));
      size_t xvs = 0, xve = 0;
      if (!acro.empty() &&
          FindTopLevelDictValue(acro, "/XFA", &xvs, &xve)) {
        if (error_out != nullptr) {
          *error_out =
              "PDF/X-1a forbids /AcroForm /XFA (ISO 15930-1:2001)";
        }
        return false;
      }
    }
    if (FindTopLevelDictValue(catalog->dict, "/Names", &vs, &ve)) {
      const std::string names = ResolvePdfDictValueCopy(
          std::string_view(catalog->dict).substr(vs, ve - vs),
          const_cast<std::vector<Obj>*>(objs));
      size_t nvs = 0, nve = 0;
      if (!names.empty() &&
          (FindTopLevelDictValue(names, "/JavaScript", &nvs, &nve) ||
           FindTopLevelDictValue(names, "/EmbeddedFiles", &nvs, &nve))) {
        if (error_out != nullptr) {
          *error_out =
              "PDF/X-1a forbids Catalog /Names /JavaScript or /EmbeddedFiles "
              "(ISO 15930-1:2001)";
        }
        return false;
      }
    }
  }
  for (const Obj& o : *objs) {
    if (!ValidateDictOrArrayNoForbiddenKeys(o.dict, 0, error_out)) {
      return false;
    }
    std::string subtype;
    if (TopLevelDictName(o.dict, "/Subtype", &subtype) &&
        subtype == "Image") {
      double bpc = 0.0;
      bool has_bpc = TopLevelDictNumber(o.dict, "/BitsPerComponent", &bpc);
      if (!has_bpc) {
        size_t bvs = 0, bve = 0;
        if (FindTopLevelDictValue(o.dict, "/BitsPerComponent", &bvs, &bve)) {
          const std::string braw = ResolvePdfDictValueCopy(
              std::string_view(o.dict).substr(bvs, bve - bvs),
              const_cast<std::vector<Obj>*>(objs));
          if (!braw.empty()) {
            char* end = nullptr;
            const double parsed = std::strtod(braw.c_str(), &end);
            if (end != braw.c_str() && *end == '\0') {
              bpc = parsed;
              has_bpc = true;
            }
          }
        }
      }
      if (has_bpc && bpc > 8.0) {
        if (error_out != nullptr) {
          *error_out =
              "PDF/X-1a forbids Image /BitsPerComponent > 8 (PDF 1.3 limit)";
        }
        return false;
      }
    }
  }
  return true;
}

/// Normalizes every DeviceN/Separation color-space object and inline color-space
/// array in the document.
///
/// @param objs      Document objects, including stream dictionaries.
/// @param color_mgr OutputIntent CMYK color manager.
/// @param error_out Receives an explicit PDF/X-1a failure reason.
/// @returns True when all color spaces are valid/normalized.
bool NormalizePdfx1aColorSpaces(std::vector<Obj>* objs,
                                const ColorManager* color_mgr,
                                std::string* error_out,
                                SpotPolicy spot_policy = SpotPolicy::kConvertToProcess,
                                int catalog_oid = -1) {
  if (objs == nullptr) return true;
  for (size_t i = 0; i < objs->size(); ++i) {
    const std::string dict = (*objs)[i].dict;
    // A standalone alternate-space array object (e.g. the /Lab array formerly
    // referenced by a Separation) may become orphaned once the Separation is
    // normalized to DeviceCMYK; unreachable-object GC removes it afterwards.
    // Do not reject it as a standalone page colour space here.
    const size_t first_non_ws = SkipPdfSpacesAndComments(dict, 0);
    if (first_non_ws < dict.size() && dict[first_non_ws] == '[') {
      std::string leading_name;
      if (ReadLeadingColorSpaceName(dict, &leading_name) &&
          IsForbiddenStandaloneColorSpaceName(leading_name)) {
        continue;
      }
    }
    std::string normalized;
    if (!NormalizeInlineColorSpaces(dict, objs, color_mgr, &normalized,
                                    error_out)) {
      return false;
    }
    if (normalized != dict) (*objs)[i].dict = std::move(normalized);
  }
  // Collect page /Contents streams plus reachable Form XObject and tiling
  // Pattern content streams, then validate any inline images in their decoded
  // content (ISO 15930-1:2001 §6.3.1).
  std::set<int> content_stream_oids;
  for (const Obj& o : *objs) {
    size_t cvs = 0, cve = 0;
    if (FindTopLevelDictValue(o.dict, "/Contents", &cvs, &cve)) {
      const std::string_view cval =
          std::string_view(o.dict).substr(cvs, cve - cvs);
      if (!cval.empty() && cval.front() == '[') {
        for (const int oid : FindRefs(o.dict, "/Contents")) {
          content_stream_oids.insert(oid);
        }
      } else {
        const int oid = ParseRefToken(cval);
        if (oid >= 0) {
          if (Obj* co = FindObj(objs, oid)) {
            const size_t first_non_ws =
                SkipPdfSpacesAndComments(co->dict, 0);
            if (first_non_ws < co->dict.size() &&
                co->dict[first_non_ws] == '[') {
              for (const int ref_oid : ContainerRefs(co->dict)) {
                content_stream_oids.insert(ref_oid);
              }
            } else {
              content_stream_oids.insert(oid);
            }
          }
        }
      }
    }
    if (o.is_stream) {
      std::string subtype;
      if (TopLevelDictName(o.dict, "/Subtype", &subtype) &&
          subtype == "Form") {
        content_stream_oids.insert(o.oid);
      }
      double pattern_type = 0.0;
      if (TopLevelDictNumber(o.dict, "/PatternType", &pattern_type) &&
          pattern_type == 1.0) {
        content_stream_oids.insert(o.oid);
      }
    }
  }
  for (const int oid : content_stream_oids) {
    Obj* co = FindObj(objs, oid);
    if (co == nullptr || !co->is_stream) continue;
    std::string decoded;
    if (!DecodeStream(*co, &decoded)) {
      if (error_out != nullptr) *error_out = "Cannot decode PDF/X-1a content stream";
      return false;
    }
    if (!ValidateContentStreamInlineImages(decoded, error_out)) {
      return false;
    }
  }
  if (!ValidatePdfx1aFilters(objs, error_out)) return false;
  if (!ValidatePdfx1aForbiddenStructures(objs, catalog_oid, error_out)) {
    return false;
  }
  if (!ValidatePdfx1aNoDeviceRgbOps(*objs, error_out)) return false;
  if (spot_policy == SpotPolicy::kConvertToProcess) {
    if (!PruneSpotColorSpacesForConvert(objs, error_out)) return false;
  }
  if (!ValidateNoDanglingColorSpaceRefs(objs, error_out)) return false;
  return true;
}

std::string AddPageExtGStateEntry(int page_oid, std::vector<Obj>* objs,
                                  const std::string& preferred_name,
                                  const std::string& gs_dict_body);

std::string WriteVectorWithResources(
    const std::vector<Region>& regions, int page_oid, std::vector<Obj>* objs,
    const std::map<std::string, ColorSpaceInfo>& name_to_cs,
    const ColorManager* color_mgr = nullptr,
    std::string* error_out = nullptr) {
  std::map<std::string, ColorSpaceInfo> cs_by_spot;
  std::map<std::string, std::string> resname_by_spot;
  for (const auto& [rname, info] : name_to_cs) {
    if (info.space == Space::kDeviceN && !info.spot_name.empty()) {
      cs_by_spot[info.spot_name] = info;
      cs_by_spot[UnescapePdfName(info.spot_name)] = info;
      resname_by_spot[info.spot_name] = rname;
      resname_by_spot[UnescapePdfName(info.spot_name)] = rname;
    }
    // Merge per-spot colourant facts from input `/DeviceN` resources so the
    // output `/Colorants` can reuse each spot's Separation definition.
    if (info.space == Space::kDeviceN && info.is_devicen) {
      for (const auto& [sn, cinfo] : info.spot_colorants) {
        cs_by_spot[sn] = cinfo;
      }
    }
  }
  std::map<std::string, std::string> devicen_cache;
  std::string out;
  bool cur_overprint = false;
  for (const Region& r : regions) {
    if (r.subpaths.empty()) continue;
    if (r.overprint) {
      const bool opm1 = r.overprint_mode == 1;
      std::string gs_name = AddPageExtGStateEntry(
          page_oid, objs, opm1 ? "PF_OP1" : "PF_OP0",
          opm1 ? "<< /Type /ExtGState /op true /OP true /OPM 1 >>"
               : "<< /Type /ExtGState /op true /OP true /OPM 0 >>");
      if (gs_name.empty()) gs_name = opm1 ? "PF_OP1" : "PF_OP0";
      out += "/" + gs_name + " gs\n";
      cur_overprint = true;
    } else if (cur_overprint) {
      std::string gs_name = AddPageExtGStateEntry(
          page_oid, objs, "PF_OP_OFF",
          "<< /Type /ExtGState /op false /OP false /OPM 0 >>");
      if (gs_name.empty()) gs_name = "PF_OP_OFF";
      out += "/" + gs_name + " gs\n";
      cur_overprint = false;
    }
    if (r.is_nchannel) {
      std::vector<std::string> active_spots;
      for (const auto& [sn, val] : r.spot_tints) {
        if (UnescapePdfName(sn) == "None") continue;
        if (val > 1e-9) active_spots.push_back(sn);
      }
      const bool has_cmyk_ink =
          r.cmyk[0] > 1e-9 || r.cmyk[1] > 1e-9 || r.cmyk[2] > 1e-9 ||
          r.cmyk[3] > 1e-9;
      if (active_spots.empty()) {
        out += Fmt(r.cmyk[0]) + " " + Fmt(r.cmyk[1]) + " " + Fmt(r.cmyk[2]) +
               " " + Fmt(r.cmyk[3]) + " k\n";
      } else if (active_spots.size() == 1 && !has_cmyk_ink &&
                 resname_by_spot.find(active_spots[0]) !=
                     resname_by_spot.end()) {
        const std::string& sn = active_spots[0];
        const std::string& rname = resname_by_spot.at(sn);
        out += "/" + EscapePdfName(rname) + " cs\n";
        out += Fmt(r.spot_tints.at(sn)) + " scn\n";
      } else {
        const std::string dn_name = RegisterDeviceNColorSpace(
            page_oid, objs, active_spots, cs_by_spot, &devicen_cache,
            has_cmyk_ink, nullptr, nullptr, color_mgr, error_out,
            r.has_visual_cmyk ? &r.visual_cmyk : nullptr);
        if (dn_name.empty()) return "";
        out += "/" + dn_name + " cs\n";
        if (has_cmyk_ink) {
          out += Fmt(r.cmyk[0]) + " " + Fmt(r.cmyk[1]) + " " + Fmt(r.cmyk[2]) +
                 " " + Fmt(r.cmyk[3]);
        }
        for (const std::string& sn : active_spots) {
          out += " " + Fmt(r.spot_tints.at(sn));
        }
        out += " scn\n";
      }
    } else if (r.space == Space::kCMYK) {
      for (size_t i = 0; i < r.color.size(); ++i) {
        if (i) out += ' ';
        out += Fmt(r.color[i]);
      }
      out += " k\n";
    } else if (r.space == Space::kGray) {
      out += Fmt(r.color.empty() ? 0.0 : r.color[0]) + " g\n";
    } else if (r.space == Space::kDeviceN) {
      const auto rn_it = resname_by_spot.find(r.spot_name);
      const std::string rname =
          rn_it != resname_by_spot.end() ? EscapePdfName(rn_it->second)
                                         : r.spot_name;
      out += "/" + rname + " cs\n";
      out += Fmt(r.color.empty() ? 0.0 : r.color[0]) + " scn\n";
    } else {
      out += Fmt(r.color[0]) + " " + Fmt(r.color[1]) + " " + Fmt(r.color[2]) +
             " rg\n";
    }
    for (const auto& poly : r.subpaths) {
      if (poly.size() < 3) continue;
      out += Fmt(poly[0].x) + " " + Fmt(poly[0].y) + " m\n";
      for (size_t i = 1; i < poly.size(); ++i) {
        out += Fmt(poly[i].x) + " " + Fmt(poly[i].y) + " l\n";
      }
      out += "h\n";
    }
    out += "f\n";
  }
  if (cur_overprint) {
    std::string gs_name = AddPageExtGStateEntry(
        page_oid, objs, "PF_OP_OFF",
        "<< /Type /ExtGState /op false /OP false /OPM 0 >>");
    if (gs_name.empty()) gs_name = "PF_OP_OFF";
    out += "/" + gs_name + " gs\n";
  }
  return out;
}

std::string WriteVector(const std::vector<Region>& regions,
                        int page_oid = -1,
                        std::vector<Obj>* objs = nullptr) {
  std::string out;
  bool cur_overprint = false;
  for (const Region& r : regions) {
    if (r.subpaths.empty()) continue;
    if (r.overprint) {
      const bool opm1 = r.overprint_mode == 1;
      std::string gs_name;
      if (page_oid > 0 && objs != nullptr) {
        gs_name = AddPageExtGStateEntry(
            page_oid, objs, opm1 ? "PF_OP1" : "PF_OP0",
            opm1 ? "<< /Type /ExtGState /op true /OP true /OPM 1 >>"
                 : "<< /Type /ExtGState /op true /OP true /OPM 0 >>");
      }
      if (gs_name.empty()) gs_name = opm1 ? "PF_OP1" : "PF_OP0";
      out += "/" + gs_name + " gs\n";
      cur_overprint = true;
    } else if (cur_overprint) {
      std::string gs_name;
      if (page_oid > 0 && objs != nullptr) {
        gs_name = AddPageExtGStateEntry(
            page_oid, objs, "PF_OP_OFF",
            "<< /Type /ExtGState /op false /OP false /OPM 0 >>");
      }
      if (gs_name.empty()) gs_name = "PF_OP_OFF";
      out += "/" + gs_name + " gs\n";
      cur_overprint = false;
    }
    if (r.space == Space::kCMYK) {
      for (size_t i = 0; i < r.color.size(); ++i) {
        if (i) out += ' ';
        out += Fmt(r.color[i]);
      }
      out += " k\n";
    } else if (r.space == Space::kGray) {
      out += Fmt(r.color.empty() ? 0.0 : r.color[0]) + " g\n";
    } else if (r.space == Space::kDeviceN) {
      out += "/" + r.spot_name + " cs\n";
      out += Fmt(r.color.empty() ? 0.0 : r.color[0]) + " scn\n";
    } else {
      out += Fmt(r.color[0]) + " " + Fmt(r.color[1]) + " " + Fmt(r.color[2]) +
             " rg\n";
    }
    for (const auto& poly : r.subpaths) {
      if (poly.size() < 3) continue;
      out += Fmt(poly[0].x) + " " + Fmt(poly[0].y) + " m\n";
      for (size_t i = 1; i < poly.size(); ++i) {
        out += Fmt(poly[i].x) + " " + Fmt(poly[i].y) + " l\n";
      }
      out += "h\n";
    }
    out += "f\n";
  }
  if (cur_overprint) {
    std::string gs_name;
    if (page_oid > 0 && objs != nullptr) {
      gs_name = AddPageExtGStateEntry(
          page_oid, objs, "PF_OP_OFF",
          "<< /Type /ExtGState /op false /OP false /OPM 0 >>");
    }
    if (gs_name.empty()) gs_name = "PF_OP_OFF";
    out += "/" + gs_name + " gs\n";
  }
  return out;
}

Obj* FindObj(std::vector<Obj>* objs, int oid);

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
                                   double place_h, int page_oid,
                                   std::vector<Obj>* objs) {
  int new_oid = 1;
  for (const Obj& o : *objs) {
    new_oid = std::max(new_oid, o.oid + 1);
  }
  const std::string img_name = "Im" + std::to_string(new_oid);

  Obj img;
  img.oid = new_oid;
  img.is_stream = true;
  img.filters = {"FlateDecode"};
  img.raw_stream = enc;
  img.dict = std::string("<< /Type /XObject /Subtype /Image /ColorSpace ") +
             colorspace + " /BitsPerComponent 8 /Width " + std::to_string(w) +
             " /Height " + std::to_string(h) +
             " /Filter /FlateDecode /Length " + std::to_string(enc.size()) +
             " >>";
  objs->push_back(img);
  // `objs` may reallocate when the image is appended; never keep a raw Obj*
  // across the push.  Reacquire the page by its stable object id.
  Obj* page = FindObj(objs, page_oid);
  if (page == nullptr) {
    return "";
  }

  const std::string xo_entry =
      "/" + img_name + " " + std::to_string(new_oid) + " 0 R";
  // Resolve inline OR indirect `/Resources` (and indirect `/XObject`) properly.
  Obj* target_res = page;
  size_t r_vs = 0, r_ve = 0;
  if (FindTopLevelDictValue(page->dict, "/Resources", &r_vs, &r_ve)) {
    const std::string_view rval =
        std::string_view(page->dict).substr(r_vs, r_ve - r_vs);
    if (rval.size() < 2 || rval[0] != '<' || rval[1] != '<') {
      const int roid = ParseRefToken(rval);
      if (roid >= 0) {
        if (Obj* ro = FindObj(objs, roid)) target_res = ro;
      }
    }
  } else {
    // Inherited or missing `/Resources`: materialize a local dict on the page.
    std::string inherited;
    int parent_oid = FindRef(page->dict, "/Parent");
    for (int depth = 0; depth < 32 && parent_oid >= 0; ++depth) {
      Obj* po = FindObj(objs, parent_oid);
      if (po == nullptr) break;
      size_t p_vs = 0, p_ve = 0;
      if (FindTopLevelDictValue(po->dict, "/Resources", &p_vs, &p_ve)) {
        const std::string_view pv =
            std::string_view(po->dict).substr(p_vs, p_ve - p_vs);
        if (pv.size() >= 2 && pv[0] == '<' && pv[1] == '<') {
          inherited.assign(pv);
        } else {
          const int proid = ParseRefToken(pv);
          if (proid >= 0) {
            if (Obj* pro = FindObj(objs, proid)) inherited = pro->dict;
          }
        }
        break;
      }
      parent_oid = FindRef(po->dict, "/Parent");
    }
    const size_t open = page->dict.find("<<");
    if (open != std::string::npos) {
      if (!inherited.empty()) {
        page->dict.insert(open + 2, " /Resources " + inherited + " ");
      } else {
        page->dict.insert(open + 2, " /Resources << /XObject << " + xo_entry +
                                        " >> >> ");
        return "q " + Fmt(place_w) + " 0 0 " + Fmt(place_h) + " " +
               Fmt(place_x) + " " + Fmt(place_y) + " cm /" + img_name +
               " Do Q\n";
      }
    }
  }

  size_t res_vs = 0, res_ve = 0;
  std::string_view res_view = target_res->dict;
  if (target_res == page &&
      FindTopLevelDictValue(page->dict, "/Resources", &res_vs, &res_ve)) {
    res_view = std::string_view(page->dict).substr(res_vs, res_ve - res_vs);
  }
  size_t x_vs = 0, x_ve = 0;
  if (FindTopLevelDictValue(res_view, "/XObject", &x_vs, &x_ve)) {
    const std::string_view xval = res_view.substr(x_vs, x_ve - x_vs);
    if (xval.size() >= 2 && xval[0] == '<' && xval[1] == '<') {
      const size_t abs_pos =
          (target_res == page ? res_vs : 0) + x_vs + 2;
      target_res->dict.insert(abs_pos, " " + xo_entry + " ");
    } else {
      const int xoid = ParseRefToken(xval);
      if (xoid >= 0) {
        if (Obj* xo = FindObj(objs, xoid)) {
          const size_t xp = xo->dict.find("<<");
          if (xp != std::string::npos) {
            xo->dict.insert(xp + 2, " " + xo_entry + " ");
          }
        }
      }
    }
  } else {
    const size_t open =
        target_res->dict.find("<<", target_res == page ? res_vs : 0);
    if (open == std::string::npos) {
      return "";
    }
    target_res->dict.insert(open + 2, " /XObject << " + xo_entry + " >> ");
  }

  return "q " + Fmt(place_w) + " 0 0 " + Fmt(place_h) + " " + Fmt(place_x) +
         " " + Fmt(place_y) + " cm /" + img_name + " Do Q\n";
}

/// Adds an inline ExtGState entry to the page's `/Resources /ExtGState`
/// dictionary, choosing a unique key when `preferred_name` already exists.
/// Returns the assigned resource name (without slash), or "" on failure.
std::string AddPageExtGStateEntry(int page_oid, std::vector<Obj>* objs,
                                  const std::string& preferred_name,
                                  const std::string& gs_dict_body) {
  Obj* page = FindObj(objs, page_oid);
  if (page == nullptr) return {};
  Obj* target_res = page;
  size_t r_vs = 0, r_ve = 0;
  if (FindTopLevelDictValue(page->dict, "/Resources", &r_vs, &r_ve)) {
    const std::string_view rval =
        std::string_view(page->dict).substr(r_vs, r_ve - r_vs);
    if (rval.size() < 2 || rval[0] != '<' || rval[1] != '<') {
      const int roid = ParseRefToken(rval);
      if (roid >= 0) {
        if (Obj* ro = FindObj(objs, roid)) target_res = ro;
      }
    }
  } else {
    std::string inherited;
    int parent_oid = FindRef(page->dict, "/Parent");
    for (int depth = 0; depth < 32 && parent_oid >= 0; ++depth) {
      Obj* po = FindObj(objs, parent_oid);
      if (po == nullptr) break;
      size_t p_vs = 0, p_ve = 0;
      if (FindTopLevelDictValue(po->dict, "/Resources", &p_vs, &p_ve)) {
        const std::string_view pv =
            std::string_view(po->dict).substr(p_vs, p_ve - p_vs);
        if (pv.size() >= 2 && pv[0] == '<' && pv[1] == '<') {
          inherited.assign(pv);
        } else {
          const int proid = ParseRefToken(pv);
          if (proid >= 0) {
            if (Obj* pro = FindObj(objs, proid)) inherited = pro->dict;
          }
        }
        break;
      }
      parent_oid = FindRef(po->dict, "/Parent");
    }
    const size_t open = page->dict.find("<<");
    if (open != std::string::npos) {
      if (!inherited.empty()) {
        page->dict.insert(open + 2, " /Resources " + inherited + " ");
      } else {
        page->dict.insert(open + 2, " /Resources << /ExtGState << /" +
                                          preferred_name + " " + gs_dict_body +
                                          " >> >> ");
        return preferred_name;
      }
    }
  }
  size_t res_vs = 0, res_ve = 0;
  std::string_view res_view = target_res->dict;
  if (target_res == page &&
      FindTopLevelDictValue(page->dict, "/Resources", &res_vs, &res_ve)) {
    res_view = std::string_view(page->dict).substr(res_vs, res_ve - res_vs);
  }
  auto key_exists = [&](const std::string& candidate) -> bool {
    const std::string key = "/" + candidate;
    size_t g_vs = 0, g_ve = 0;
    if (!FindTopLevelDictValue(res_view, "/ExtGState", &g_vs, &g_ve)) {
      return false;
    }
    const std::string_view gval = res_view.substr(g_vs, g_ve - g_vs);
    size_t vs = 0, ve = 0;
    if (gval.size() >= 2 && gval[0] == '<' && gval[1] == '<') {
      return FindTopLevelDictValue(gval, key, &vs, &ve);
    }
    const int goid = ParseRefToken(gval);
    if (goid >= 0) {
      if (Obj* go = FindObj(objs, goid)) {
        return FindTopLevelDictValue(go->dict, key, &vs, &ve);
      }
    }
    return false;
  };
  std::string assigned = preferred_name;
  int suffix = 1;
  while (key_exists(assigned)) {
    assigned = preferred_name + "_" + std::to_string(suffix++);
    if (suffix > 10000) return {};
  }
  const std::string entry = "/" + assigned + " " + gs_dict_body;
  size_t g_vs = 0, g_ve = 0;
  if (FindTopLevelDictValue(res_view, "/ExtGState", &g_vs, &g_ve)) {
    const std::string_view gval = res_view.substr(g_vs, g_ve - g_vs);
    if (gval.size() >= 2 && gval[0] == '<' && gval[1] == '<') {
      const size_t abs_pos =
          (target_res == page ? res_vs : 0) + g_vs + 2;
      target_res->dict.insert(abs_pos, " " + entry + " ");
    } else {
      const int goid = ParseRefToken(gval);
      if (goid >= 0) {
        if (Obj* go = FindObj(objs, goid)) {
          const size_t gp = go->dict.find("<<");
          if (gp != std::string::npos) {
            go->dict.insert(gp + 2, " " + entry + " ");
          }
        }
      }
    }
  } else {
    const size_t open =
        target_res->dict.find("<<", target_res == page ? res_vs : 0);
    if (open == std::string::npos) return {};
    target_res->dict.insert(open + 2, " /ExtGState << " + entry + " >> ");
  }
  return assigned;
}

/// Rasterizes a page (optionally to a bbox) as a DeviceCMYK image using
/// Ghostscript `pamcmyk32`. `icc_override` (the CLI `--icc` path) takes
/// precedence over the PDF `/OutputIntent` profile and the bundled default.
/// An unreadable `icc_override` makes rasterization fail (returns ""), never
/// silently falling back.
///
/// @param pdf_bytes    Effective PDF bytes to render.
/// @param page_index   Zero-based page index.
/// @param page         Page object (receives the image XObject resource).
/// @param objs         Parsed objects.
/// @param bbox         Optional page-space clip rect (left,bottom,right,top).
/// @param dpi          Raster resolution.
/// @param icc_override Optional explicit ICC profile path (highest precedence).
/// @param page_bounds  Page bounds in PDF points.
/// @returns            The image-placement content stream, or "" on failure.
///
/// FU-07: Native DeviceCMYK rasterization via Ghostscript `pamcmyk32` (zero RGB
/// round-trip; K100 stays pure 0,0,0,255). Returns "" when Ghostscript fails so
/// the caller can fall back cleanly.
std::string RasterizeCmykNative(const std::vector<uint8_t>& pdf_bytes,
                                int page_index, Obj* page,
                                std::vector<Obj>* objs, const double* bbox,
                                float dpi, const std::string& icc_override,
                                const Rect& page_bounds) {
  if (page == nullptr || objs == nullptr) return "";
  const double pw = page_bounds.right - page_bounds.left;
  const double ph = page_bounds.top - page_bounds.bottom;
  if (pw <= 0.0 || ph <= 0.0) return "";
  const double place_x = bbox ? bbox[0] : page_bounds.left;
  const double place_y = bbox ? bbox[1] : page_bounds.bottom;
  const double place_w = bbox ? (bbox[2] - bbox[0]) : pw;
  const double place_h = bbox ? (bbox[3] - bbox[1]) : ph;
  if (place_w <= 0.0 || place_h <= 0.0) return "";

  // FU-10: 512MB single-raster memory guard — auto-tile large pages/sheets.
  const double px_w = std::ceil(place_w * static_cast<double>(dpi) / 72.0);
  const double px_h = std::ceil(place_h * static_cast<double>(dpi) / 72.0);
  constexpr double kMaxRasterBytes = 512.0 * 1024.0 * 1024.0;
  if (bbox == nullptr && px_w * px_h * 4.0 > kMaxRasterBytes) {
    const int n_tiles = static_cast<int>(
        std::ceil(std::sqrt((px_w * px_h * 4.0) / kMaxRasterBytes)));
    TilingOptions t_opts;
    t_opts.mode = TilingMode::kRegularGrid;
    t_opts.cols = std::max(2, n_tiles);
    t_opts.rows = std::max(2, n_tiles);
    TileManager mgr(page_bounds, t_opts);
    mgr.ComputeTileBoundaries();
    std::string combined;
    for (const Rect& t : mgr.GetTiles()) {
      const double tbox[4] = {t.left, t.bottom, t.right, t.top};
      const std::string tile_op =
          RasterizeCmykNative(pdf_bytes, page_index, FindObj(objs, page->oid),
                              objs, tbox, dpi, icc_override, page_bounds);
      if (tile_op.empty()) return "";
      combined += tile_op;
    }
    return combined;
  }

  const NativeRasterResult nr =
      RenderNativeCmykPam(pdf_bytes, page_index, dpi, bbox, icc_override);
  if (!nr.ok || nr.pixels.empty() || nr.width <= 0 || nr.height <= 0) {
    return "";
  }
  std::string enc;
  if (!ZlibDeflate(std::string_view(reinterpret_cast<const char*>(nr.pixels.data()),
                                    nr.pixels.size()),
                   &enc)) {
    return "";
  }
  return EmitRasterImage(enc, nr.width, nr.height, "/DeviceCMYK", place_x,
                         place_y, place_w, place_h, page->oid, objs);
}

/// FU-08: Native N-channel spot rasterization via Ghostscript `tiffsep`,
/// embedding active spot plates alongside CMYK as a `/DeviceN` Image XObject.
std::string RasterizeSpotNChannelNative(
    const std::vector<uint8_t>& pdf_bytes, int page_index, int page_oid,
    std::vector<Obj>* objs, const double* bbox, float dpi,
    const std::string& icc_override, const Rect& page_bounds,
    const std::map<std::string, ColorSpaceInfo>& name_to_cs,
    std::map<std::string, std::string>* devicen_cache = nullptr,
    std::map<std::string, int>* devicen_oid_cache = nullptr,
    const ColorManager* color_mgr = nullptr,
    std::string* error_out = nullptr) {
  const double pw = page_bounds.right - page_bounds.left;
  const double ph = page_bounds.top - page_bounds.bottom;
  if (objs == nullptr || pw <= 0.0 || ph <= 0.0) return "";
  const double place_x = bbox ? bbox[0] : page_bounds.left;
  const double place_y = bbox ? bbox[1] : page_bounds.bottom;
  const double place_w = bbox ? (bbox[2] - bbox[0]) : pw;
  const double place_h = bbox ? (bbox[3] - bbox[1]) : ph;
  if (place_w <= 0.0 || place_h <= 0.0) return "";

  // FU-10: 512MB single-raster memory guard — auto-tile large pages/sheets.
  std::set<std::string> guard_spots;
  for (const auto& [rname, info] : name_to_cs) {
    (void)rname;
    if (info.space == Space::kDeviceN && !info.spot_name.empty()) {
      guard_spots.insert(UnescapePdfName(info.spot_name));
    }
  }
  const double px_w = std::ceil(place_w * static_cast<double>(dpi) / 72.0);
  const double px_h = std::ceil(place_h * static_cast<double>(dpi) / 72.0);
  constexpr double kMaxRasterBytes = 512.0 * 1024.0 * 1024.0;
  const double bytes_per_pixel =
      4.0 + static_cast<double>(guard_spots.size());
  if (bbox == nullptr && px_w * px_h * bytes_per_pixel > kMaxRasterBytes) {
    const int n_tiles = static_cast<int>(std::ceil(
        std::sqrt((px_w * px_h * bytes_per_pixel) / kMaxRasterBytes)));
    TilingOptions t_opts;
    t_opts.mode = TilingMode::kRegularGrid;
    t_opts.cols = std::max(2, n_tiles);
    t_opts.rows = std::max(2, n_tiles);
    TileManager mgr(page_bounds, t_opts);
    mgr.ComputeTileBoundaries();
    std::string combined;
    for (const Rect& t : mgr.GetTiles()) {
      const double tbox[4] = {t.left, t.bottom, t.right, t.top};
      const std::string tile_op = RasterizeSpotNChannelNative(
          pdf_bytes, page_index, page_oid, objs, tbox, dpi, icc_override,
          page_bounds, name_to_cs, devicen_cache, devicen_oid_cache, color_mgr,
          error_out);
      if (tile_op.empty()) {
        if (error_out != nullptr && error_out->empty()) {
          *error_out = "Spot-preserving N-channel tiled rasterization failed";
        }
        return "";
      }
      combined += tile_op;
    }
    return combined;
  }

  const NativeRasterResult nr =
      RenderNativeSpotTiffSep(pdf_bytes, page_index, dpi, bbox, icc_override);
  if (!nr.ok || nr.pixels.empty() || nr.width <= 0 || nr.height <= 0) {
    if (error_out != nullptr) {
      *error_out = nr.error.empty()
                       ? "RenderNativeSpotTiffSep failed while preserving spot channels"
                       : "RenderNativeSpotTiffSep failed while preserving spot channels: " + nr.error;
    }
    return "";
  }
  std::string enc;
  if (!ZlibDeflate(std::string_view(reinterpret_cast<const char*>(nr.pixels.data()),
                                    nr.pixels.size()),
                   &enc)) {
    if (error_out != nullptr) {
      *error_out = "ZlibDeflate failed for N-channel spot raster stream";
    }
    return "";
  }
  if (nr.spot_names.empty()) {
    if (bbox == nullptr) {
      if (error_out != nullptr) {
        *error_out = "Ghostscript tiffsep produced no spot plates under preserve policy";
      }
      return "";
    }
    // Partial dirty-region raster: this bbox may legitimately contain no spot
    // ink while spot objects elsewhere stay vector/preserved.
    return EmitRasterImage(enc, nr.width, nr.height, "/DeviceCMYK", place_x,
                           place_y, place_w, place_h, page_oid, objs);
  }
  // Index by both raw and unescaped spot names so `tiffsep` filenames
  // (`PANTONE 185 C`) match PDF names (`PANTONE#20185#20C`).
  std::map<std::string, ColorSpaceInfo> cs_by_spot;
  for (const auto& [rname, info] : name_to_cs) {
    (void)rname;
    if (info.space == Space::kDeviceN && !info.spot_name.empty()) {
      cs_by_spot[info.spot_name] = info;
      cs_by_spot[UnescapePdfName(info.spot_name)] = info;
    }
    if (info.space == Space::kDeviceN && info.is_devicen) {
      for (const auto& [sn, cinfo] : info.spot_colorants) {
        cs_by_spot[sn] = cinfo;
      }
    }
  }
  std::map<std::string, std::string> local_cache;
  std::map<std::string, int> local_oid_cache;
  int dn_oid = -1;
  RegisterDeviceNColorSpace(
      page_oid, objs, nr.spot_names, cs_by_spot,
      devicen_cache != nullptr ? devicen_cache : &local_cache,
      /*has_process=*/true,
      devicen_oid_cache != nullptr ? devicen_oid_cache : &local_oid_cache,
      &dn_oid, color_mgr, error_out);
  // ISO 32000-1 Table 89: Image XObject /ColorSpace MUST be a device colour
  // space name or an indirect reference/array — never a /Resources key (/DN1).
  if (dn_oid <= 0) {
    // Never emit (4+k)-channel pixel data under a 4-channel /DeviceCMYK tag.
    if (error_out != nullptr && error_out->empty()) {
      *error_out = "Failed to build DeviceN color space for N-channel spot raster";
    }
    return "";
  }
  const std::string cs_ref = std::to_string(dn_oid) + " 0 R";
  return EmitRasterImage(enc, nr.width, nr.height, cs_ref.c_str(), place_x,
                         place_y, place_w, place_h, page_oid, objs);
}

Obj* FindObj(std::vector<Obj>* objs, int oid) {
  for (Obj& o : *objs) {
    if (o.oid == oid) return &o;
  }
  return nullptr;
}

/// Resolves a shading resource name to its object id via the page's /Shading
/// map (`/Shading << /ShName N 0 R >>`).
///
/// @param page The page object holding the /Shading resource map.
/// @param name The shading resource name (no leading slash).
/// @returns The shading object id, or -1 when not found.
int FindShadingOid(const Obj* page, std::vector<Obj>* objs,
                   const std::string& name) {
  auto resolve_sub = [&](std::string_view owner,
                         std::string_view key) -> std::string_view {
    size_t vs = 0, ve = 0;
    if (!FindTopLevelDictValue(owner, key, &vs, &ve)) return {};
    const std::string_view val = owner.substr(vs, ve - vs);
    if (val.size() >= 2 && val[0] == '<' && val[1] == '<') return val;
    const int oid = ParseRefToken(val);
    if (oid >= 0) {
      if (Obj* target = FindObj(objs, oid)) return target->dict;
    }
    return {};
  };
  const std::string_view res = resolve_sub(page->dict, "/Resources");
  if (res.empty()) return -1;
  const std::string_view smap = resolve_sub(res, "/Shading");
  if (smap.empty()) return -1;
  size_t svs = 0, sve = 0;
  if (!FindTopLevelDictValue(smap, "/" + name, &svs, &sve)) return -1;
  return ParseRefToken(smap.substr(svs, sve - svs));
}

/// Resolves a shading's `/Function` entry to all referenced function object ids.
/// PDF allows either a single function reference or an array of functions (one
/// per colour component).  Inline dictionaries cannot be rewritten safely here
/// and yield an empty list (the caller falls back to rasterization).
///
/// @param shading Shading dictionary object.
/// @returns Function object ids in declaration order, or empty when unsupported.
std::vector<int> FindShadingFunctionOids(const Obj* shading) {
  if (shading == nullptr) {
    return {};
  }
  size_t start = 0, end = 0;
  if (!FindTopLevelDictValue(shading->dict, "/Function", &start, &end)) return {};
  const std::string_view value = std::string_view(shading->dict).substr(start, end - start);
  const int oid = ParseRefToken(value);
  if (oid > 0) return {oid};
  if (!value.starts_with('[')) return {};
  std::vector<int> refs;
  if (!VisitContainerValues(value, [&](std::string_view member) {
        const int id = ParseRefToken(member);
        if (id <= 0) return false;
        refs.push_back(id);
        return true;
      })) return {};
  return refs;
}

bool ReadShadingColorSpace(const Obj& shading, std::vector<Obj>* objs,
                           std::string* name, size_t* channels = nullptr) {
  size_t start = 0, end = 0;
  if (!FindTopLevelDictValue(shading.dict, "/ColorSpace", &start, &end)) return false;
  std::string_view value = std::string_view(shading.dict).substr(start, end - start);
  for (int depth = 0; depth < 16; ++depth) {
    const int oid = ParseRefToken(value);
    if (oid < 0) break;
    const Obj* indirect = FindObj(objs, oid);
    if (indirect == nullptr) return false;
    value = indirect->dict;
  }
  size_t name_end = 0;
  if (!ReadLeadingColorSpaceName(value, name, &name_end)) return false;
  if (channels == nullptr) return true;
  if (*name == "DeviceCMYK") *channels = 4;
  else if (*name == "DeviceRGB") *channels = 3;
  else if (*name == "DeviceGray" || *name == "Separation") *channels = 1;
  else if (*name == "DeviceN") {
    const size_t first = SkipPdfSpacesAndComments(value, name_end);
    if (value.substr(first, 1) != "[") return false;
    *channels = 0;
    if (!VisitContainerValues(value.substr(first), [&](std::string_view member) {
          if (!member.starts_with('/')) return false;
          ++*channels;
          return true;
        }) || *channels == 0) return false;
  } else return false;
  return true;
}

/// Detects a provably constant smooth shading (FunctionType 2 with identical
/// endpoint arrays C0/C1).  Such a shading is exactly a constant vector fill
/// (`flattenSmoothShadedRegion` -> AVConstBlender::blend +
/// ConstantPaintServer::Create); no color approximation is involved.
///
/// @param page Page object (holds /Shading resources).
/// @param objs All objects.
/// @param name Shading resource name.
/// @param space Receives the shading colour space (RGB or CMYK).
/// @param color Receives the constant colour components.
/// @returns true when the shading function is provably constant.
bool DetectConstantShading(const Obj* page, std::vector<Obj>* objs,
                           const std::string& name, Space* space,
                           std::vector<double>* color) {
  const int shading_oid = FindShadingOid(page, objs, name);
  Obj* shading = (shading_oid >= 0) ? FindObj(objs, shading_oid) : nullptr;
  if (shading == nullptr) {
    return false;
  }
  const std::vector<int> fn_oids = FindShadingFunctionOids(shading);
  if (fn_oids.empty()) {
    return false;
  }
  std::string cs;
  size_t channels = 0;
  if (!ReadShadingColorSpace(*shading, objs, &cs, &channels)) return false;
  if (cs == "DeviceGray") *space = Space::kGray;
  else if (cs == "DeviceRGB") *space = Space::kRGB;
  else if (cs == "DeviceCMYK") *space = Space::kCMYK;
  else return false;

  if (fn_oids.size() != 1 && fn_oids.size() != channels) return false;
  const int fn_channels = fn_oids.size() == 1 ? static_cast<int>(channels) : 1;
  std::vector<double> result;
  for (const int fn_oid : fn_oids) {
    const Obj* fn = FindObj(objs, fn_oid);
    double type = -1.0, n = 0.0;
    std::vector<double> c0, c1, values;
    if (fn == nullptr || !TopLevelDictNumber(fn->dict, "/FunctionType", &type) || type != 2.0 ||
        !ParseType2FunctionDict(fn->dict, objs, fn_channels, &c0, &c1, &n) || c0 != c1 ||
        !EvalFunctionByOid(fn_oid, objs, 0.0, fn_channels, &values)) return false;
    result.insert(result.end(), values.begin(), values.end());
  }
  *color = std::move(result);
  return true;
}

/// True when the named shading resource uses a DeviceRGB colour space.
bool ShadingUsesRgb(const Obj* page, std::vector<Obj>* objs,
                    const std::string& name) {
  const int shading_oid = FindShadingOid(page, objs, name);
  const Obj* shading = (shading_oid >= 0) ? FindObj(objs, shading_oid) : nullptr;
  if (shading == nullptr) return false;
  std::string cs;
  return ReadShadingColorSpace(*shading, objs, &cs) && cs == "DeviceRGB";
}

/// Bakes a constant alpha into a simple axial/radial shading's function stops,
/// so the shading can be preserved as a vector instead of rasterized.
///
/// @param page    The page object (holds the /Shading resource map).
/// @param objs    All objects (holds the shading and function objects).
/// @param name    The shading resource name.
/// @param alpha   The constant alpha to bake in.
/// @param baked   Function object ids already baked, keyed by the alpha used.
///                A function mutated for one shading use is only reusable
///                verbatim when the alpha matches exactly.
/// @returns       true when the shading was baked (vectorizable), false when it
///                is too complex or already baked with a different alpha.
bool TryBakeShading(Obj* page, std::vector<Obj>* objs, const std::string& name,
                    double alpha, std::map<int, std::pair<double, double>>* baked) {
  const int shading_oid = FindShadingOid(page, objs, name);
  Obj* shading = (shading_oid >= 0) ? FindObj(objs, shading_oid) : nullptr;
  if (alpha >= 1.0) {
    return true;  // already opaque, nothing to bake
  }
  if (shading == nullptr) {
    return false;
  }
  double shading_type = -1.0;
  if (!std::isfinite(alpha) || alpha < 0.0 ||
      !TopLevelDictNumber(shading->dict, "/ShadingType", &shading_type) ||
      (shading_type != 2.0 && shading_type != 3.0)) return false;
  std::string cs;
  size_t channels = 0;
  if (!ReadShadingColorSpace(*shading, objs, &cs, &channels)) return false;
  const double paper = cs == "DeviceGray" || cs == "DeviceRGB" ? 1.0 : 0.0;
  const std::vector<int> fn_oids = FindShadingFunctionOids(shading);
  if (fn_oids.empty() || (fn_oids.size() != 1 && fn_oids.size() != channels)) return false;
  const int fn_channels = fn_oids.size() == 1 ? static_cast<int>(channels) : 1;
  std::map<int, std::string> replacements;
  for (const int fn_oid : fn_oids) {
    Obj* fn = FindObj(objs, fn_oid);
    double type = -1.0, exponent = 0.0;
    std::vector<double> c0, c1, range;
    if (fn == nullptr || !TopLevelDictNumber(fn->dict, "/FunctionType", &type) || type != 2.0 ||
        !ParseType2FunctionDict(fn->dict, objs, fn_channels, &c0, &c1, &exponent) ||
        !ParseTopLevelNumberArray(fn->dict, "/Range", objs, 0, 0.0, &range) ||
        (!range.empty() && range.size() != static_cast<size_t>(fn_channels) * 2)) return false;
    if (baked != nullptr) {
      const auto it = baked->find(fn_oid);
      if (it != baked->end()) {
        if (it->second != std::pair{alpha, paper}) return false;
        continue;
      }
    }
    std::string updated = fn->dict;
    const auto bake_array = [&](std::string_view key, const std::vector<double>& values) {
      if (values.empty()) return;
      updated = StripDictEntry(std::move(updated), key);
      const size_t close = updated.rfind(">>");
      std::string array = " " + std::string(key) + " [";
      for (const double value : values) array += Fmt(value * alpha + paper * (1.0 - alpha)) + " ";
      array += "] ";
      updated.insert(close, array);
    };
    if (!updated.ends_with(">>")) return false;
    bake_array("/C0", c0);
    bake_array("/C1", c1);
    bake_array("/Range", range);
    replacements.insert_or_assign(fn_oid, std::move(updated));
  }
  for (auto& [oid, replacement] : replacements) {
    FindObj(objs, oid)->dict = std::move(replacement);
    if (baked != nullptr) (*baked)[oid] = {alpha, paper};
  }
  return true;
}

/// Computes the axis-aligned bounding box of a filled object's subpaths.
///
/// @param o A filled object.
/// Builds a closed 4-corner polygon subpath for a rectangle.
///
/// @param r Page-space rectangle.
/// @returns A one-subpath polygon list.
std::vector<std::vector<Pt>> RectSubpath(const Rect& r) {
  return {{Pt{r.left, r.bottom}, Pt{r.right, r.bottom}, Pt{r.right, r.top},
           Pt{r.left, r.top}}};
}

/// Builds the SDK path (page-space float32) of a rectangle as one closed
/// subpath: move-to (left, bottom), three line-tos, closing line-to.
///
/// @param r Page-space rectangle.
/// @returns The rectangle's SDK path.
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
                   Rect* out, bool* has_bbox = nullptr) {
  if (has_bbox != nullptr) {
    *has_bbox = false;
  }
  const int oid = FindShadingOid(page, objs, name);
  if (oid < 0) {
    return false;
  }
  Obj* shading = FindObj(objs, oid);
  if (shading == nullptr) {
    return false;
  }
  std::vector<double> bbox, coords;
  if (ParseTopLevelNumberArray(shading->dict, "/BBox", objs, 0, 0.0, &bbox) &&
      bbox.size() == 4) {
    out->left = static_cast<float>(bbox[0]);
    out->bottom = static_cast<float>(bbox[1]);
    out->right = static_cast<float>(bbox[2]);
    out->top = static_cast<float>(bbox[3]);
    if (has_bbox != nullptr) {
      *has_bbox = true;
    }
    return true;
  }
  double shading_type = -1;
  if (!TopLevelDictNumber(shading->dict, "/ShadingType", &shading_type) ||
      !ParseTopLevelNumberArray(shading->dict, "/Coords", objs, 0, 0.0, &coords)) return false;
  if (shading_type == 2.0 && coords.size() == 4) {
    // ShadingType 2 (axial): [x0 y0 x1 y1].
    out->left = static_cast<float>(std::min(coords[0], coords[2]));
    out->bottom = static_cast<float>(std::min(coords[1], coords[3]));
    out->right = static_cast<float>(std::max(coords[0], coords[2]));
    out->top = static_cast<float>(std::max(coords[1], coords[3]));
    return true;
  }
  if (shading_type == 3.0 && coords.size() == 6 && coords[2] >= 0 && coords[5] >= 0) {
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
/// @param stroking  True to emit stroking operators (`K`/`G`/`CS SCN`/`RG`).
/// @returns The colour-setting operator ("r g b rg", "c m y k k", or
///          "/Spot cs t scn").
std::string EmitColor(Space space, const std::vector<double>& color,
                      const std::string& spot_name,
                      bool stroking = false) {
  std::string out;
  if (space == Space::kCMYK) {
    for (size_t i = 0; i < color.size(); ++i) {
      if (i) {
        out += ' ';
      }
      out += Fmt(color[i]);
    }
    out += stroking ? " K" : " k";
  } else if (space == Space::kGray) {
    out += Fmt(color.empty() ? 0.0 : color[0]) + (stroking ? " G" : " g");
  } else if (space == Space::kDeviceN) {
    out += "/" + spot_name + (stroking ? " CS " : " cs ");
    if (color.empty()) {
      out += "0";
    } else {
      for (size_t i = 0; i < color.size(); ++i) {
        if (i) {
          out += ' ';
        }
        out += Fmt(color[i]);
      }
    }
    out += stroking ? " SCN" : " scn";
  } else {
    const double r = color.size() > 0 ? color[0] : 0.0;
    const double g = color.size() > 1 ? color[1] : 0.0;
    const double b = color.size() > 2 ? color[2] : 0.0;
    out += Fmt(r) + " " + Fmt(g) + " " + Fmt(b) + (stroking ? " RG" : " rg");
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

/// Encodes raw glyph bytes as a PDF hex string, which is safe for arbitrary
/// bytes (no literal-string escaping, so `(`, `)`, `\` and non-printables need
/// no special handling).
///
/// @param glyphs Raw glyph bytes.
/// @returns A `<...>` hex string encoding the same bytes.
std::string GlyphHexString(const std::vector<uint8_t>& glyphs) {
  static const char* kHex = "0123456789ABCDEF";
  std::string out = "<";
  for (const uint8_t b : glyphs) {
    out += kHex[b >> 4];
    out += kHex[b & 0x0F];
  }
  out += '>';
  return out;
}

/// Computes the conservative horizontal span `[min_x, max_x]` relative to
/// `tr.tx` for a text run, handling both `Tj` (`tr.glyphs`) and `TJ`
/// (`tr.raw_show` arrays with literal strings, hex strings, and kerning
/// numbers in thousandths of a text-space unit). Because rendering mode 7 clips
/// the fill to the actual glyph outlines, slightly generous bounds never draw
/// outside the glyphs and never truncate wide `TJ` runs.
void EstimateTextRunXSpan(const InterpResult::TextRun& tr, double* min_x,
                          double* max_x) {
  const double fs = tr.font_size;
  if (tr.raw_show.empty()) {
    const size_t n = std::max<size_t>(1, tr.glyphs.size());
    *min_x = -0.5 * fs;
    *max_x = fs * static_cast<double>(n) + 0.5 * fs;
    return;
  }
  double cur = 0.0;
  double lo = 0.0;
  double hi = 0.0;
  size_t i = 0;
  if (tr.raw_show.front() == '[') ++i;
  const size_t end =
      (tr.raw_show.size() >= 2 && tr.raw_show.back() == ']')
          ? tr.raw_show.size() - 1
          : tr.raw_show.size();
  while (i < end) {
    i = SkipPdfSpacesAndComments(tr.raw_show, i);
    if (i >= end) break;
    const char c = tr.raw_show[i];
    if (c == '(') {
      const size_t next = SkipPdfValue(tr.raw_show, i);
      if (next <= i) break;
      std::vector<uint8_t> decoded;
      DecodeLiteralString(std::string_view(tr.raw_show).substr(i, next - i),
                          &decoded);
      cur += static_cast<double>(decoded.size());
      hi = std::max(hi, cur);
      i = next;
    } else if (c == '<') {
      const size_t next = SkipPdfValue(tr.raw_show, i);
      if (next <= i) break;
      std::vector<uint8_t> decoded;
      DecodeHexString(std::string_view(tr.raw_show).substr(i, next - i),
                      &decoded);
      cur += static_cast<double>(decoded.size());
      hi = std::max(hi, cur);
      i = next;
    } else {
      const size_t start = i;
      while (i < end &&
             !IsPdfBoundary(static_cast<unsigned char>(tr.raw_show[i]))) {
        ++i;
      }
      if (i == start) {
        ++i;
        continue;
      }
      const std::string tok = tr.raw_show.substr(start, i - start);
      if (IsNumber(tok)) {
        // Negative TJ adjustment advances right; positive moves left.
        const double adj = std::strtod(tok.c_str(), nullptr);
        cur -= adj / 1000.0;
        lo = std::min(lo, cur);
        hi = std::max(hi, cur);
      }
    }
  }
  if (hi <= lo) {
    hi = lo + 1.0;
  }
  *min_x = (lo - 0.5) * fs;
  *max_x = (hi + 0.5) * fs;
}

/// True when the object dictionary declares top-level `key` as the PDF name
/// `value` (token-aware: skips strings, hex strings, comments and nested
/// containers so `<< /Title (/Type /Page) >>` never matches `/Type /Page`).
///
/// @param dict  Object dictionary text.
/// @param key   Key name including the leading slash (e.g. `/Type`).
/// @param value Name value without the slash (e.g. `Page`).
/// @returns true when the top-level entry equals `/value`.
bool DictKeyIsName(std::string_view dict, std::string_view key,
                   std::string_view value) {
  std::string actual;
  return TopLevelDictName(dict, key, &actual) && actual == value;
}

/// Reads ExtGState facts from a dictionary body, whether an indirect ExtGState
/// object or an inline ExtGState dictionary nested in page resources.
///
/// @param dict ExtGState dictionary text (with or without outer `<<`/`>>`).
/// @returns The parsed facts.
ExtGState ReadExtGState(std::string_view dict) {
  ExtGState gs;
  if (TopLevelDictNumber(dict, "/ca", &gs.ca)) {
    gs.has_ca = true;
  }
  if (TopLevelDictNumber(dict, "/CA", &gs.CA)) {
    gs.has_CA = true;
  }
  // ISO 32000-1 §8.4.5 / §11.3.5: /BM /Normal and /Compatible are standard
  // default blend modes; only non-normal modes require special handling. /BM
  // may also be an array of names.
  size_t bm_vs = 0, bm_ve = 0;
  if (FindTopLevelDictValue(dict, "/BM", &bm_vs, &bm_ve)) {
    gs.has_bm = true;
    const std::string_view bm_val = dict.substr(bm_vs, bm_ve - bm_vs);
    std::string bm_name;
    bool non_normal = false;
    if (!bm_val.empty() && bm_val.front() == '/') {
      bm_name = UnescapePdfName(Trim(bm_val.substr(1)));
      non_normal = !bm_name.empty() && bm_name != "Normal" && bm_name != "Compatible";
    } else if (!bm_val.empty() && bm_val.front() == '[') {
      size_t p = 1;
      while (p < bm_val.size()) {
        p = SkipPdfSpacesAndComments(bm_val, p);
        if (p >= bm_val.size() || bm_val[p] == ']') break;
        if (bm_val[p] != '/') { ++p; continue; }
        const size_t ns = p + 1;
        const size_t ne = SkipPdfValue(bm_val, p);
        if (ne <= ns) break;
        const std::string token = UnescapePdfName(std::string(bm_val.substr(ns, ne - ns)));
        if (token != "Normal" && token != "Compatible") {
          non_normal = true;
          bm_name = bm_name.empty() ? token : bm_name;
        }
        p = ne;
      }
    }
    if (non_normal) {
      gs.has_blend = true;
      gs.blend_name = bm_name.empty() ? "ArrayNonNormal" : bm_name;
    }
  }
  bool op_val = false;
  gs.has_op = TopLevelDictBool(dict, "/op", &op_val);
  gs.op = op_val;
  bool OP_val = false;
  gs.has_OP = TopLevelDictBool(dict, "/OP", &OP_val);
  gs.OP = OP_val;
  double opm_val = 0.0;
  if (TopLevelDictNumber(dict, "/OPM", &opm_val)) {
    gs.has_opm = true;
    gs.opm = static_cast<int>(opm_val);
  }
  // ISO 32000-1 Table 58: default non-stroking /op is the value of /OP.
  gs.overprint = gs.has_op ? op_val : (gs.has_OP ? OP_val : false);

  size_t sm_vs = 0, sm_ve = 0;
  if (FindTopLevelDictValue(dict, "/SMask", &sm_vs, &sm_ve)) {
    const std::string_view val = dict.substr(sm_vs, sm_ve - sm_vs);
    if (val != "/None") {
      gs.has_smask = true;
    }
  }
  return gs;
}

/// True when an ExtGState carries active (non-default, non-near-opaque)
/// transparency parameters.
bool ExtGStateIsActive(const ExtGState& gs) {
  if (gs.has_ca && gs.ca < 1.0 && !RoundsToOpaque(gs.ca)) return true;
  if (gs.has_CA && gs.CA < 1.0 && !RoundsToOpaque(gs.CA)) return true;
  if (gs.has_blend && gs.blend_name != "Normal" &&
      gs.blend_name != "Compatible") {
    return true;
  }
  if (gs.has_smask) return true;
  return false;
}

/// Strips forbidden ExtGState keys from an ExtGState dictionary object.
std::string ScrubExtGStateDict(std::string dict) {
  for (const char* key : kForbiddenExtGStateKeys) {
    dict = StripDictEntry(std::move(dict), key);
  }
  return dict;
}

/// Strips transparency keys from inline ExtGState sub-dictionaries inside a
/// `/ExtGState` map dictionary (`<< /GS1 << ... >> /GS2 N 0 R >>`).
/// Indirect references are left untouched.
std::string StripExtGStateMapDict(std::string map_dict, bool scrub) {
  size_t pos = SkipPdfSpacesAndComments(map_dict, 0);
  if (pos + 1 < map_dict.size() && map_dict[pos] == '<' &&
      map_dict[pos + 1] == '<') {
    pos += 2;
  } else {
    pos = 0;
  }
  while (pos < map_dict.size()) {
    pos = SkipPdfSpacesAndComments(map_dict, pos);
    if (pos >= map_dict.size()) break;
    if (pos + 1 < map_dict.size() && map_dict[pos] == '>' &&
        map_dict[pos + 1] == '>') {
      break;
    }
    if (map_dict[pos] != '/') {
      const size_t next = SkipPdfValue(map_dict, pos);
      if (next <= pos) break;
      pos = next;
      continue;
    }
    ++pos;
    while (pos < map_dict.size() &&
           !IsPdfBoundary(static_cast<unsigned char>(map_dict[pos]))) {
      ++pos;
    }
    const size_t vs = SkipPdfSpacesAndComments(map_dict, pos);
    if (vs >= map_dict.size() ||
        (vs + 1 < map_dict.size() && map_dict[vs] == '>' &&
         map_dict[vs + 1] == '>')) {
      break;
    }
    const size_t ve = SkipPdfValue(map_dict, vs);
    if (ve <= vs) break;
    if (vs + 1 < map_dict.size() && map_dict[vs] == '<' &&
        map_dict[vs + 1] == '<') {
      const std::string inl = map_dict.substr(vs, ve - vs);
      std::string stripped = inl;
      if (scrub) {
        stripped = ScrubExtGStateDict(stripped);
      } else {
        double nv = 1.0;
        if (TopLevelDictNumber(inl, "/ca", &nv) && nv < 1.0) {
          stripped = StripDictEntry(stripped, "/ca");
        }
        if (TopLevelDictNumber(inl, "/CA", &nv) && nv < 1.0) {
          stripped = StripDictEntry(stripped, "/CA");
        }
      }
      if (stripped != inl) {
        map_dict.replace(vs, ve - vs, stripped);
        pos = vs + stripped.size();
        continue;
      }
    }
    pos = ve;
  }
  return map_dict;
}

/// Removes transparency keys from inline ExtGState dictionaries inside a
/// dictionary's structural `/Resources /ExtGState` (or direct top-level
/// `/ExtGState`) map, never scanning inside strings or comments.
///
/// @param dict  Dictionary text (mutated copy).
/// @param scrub When true, also strip blend/mask/HTP/AIS keys unconditionally.
/// @returns The dictionary with inline ExtGState entries stripped.
std::string StripInlineExtGState(std::string dict, bool scrub) {
  auto strip_extgstate_in_resources = [](std::string res_dict,
                                         bool is_scrub) -> std::string {
    size_t g_vs = 0, g_ve = 0;
    if (!FindTopLevelDictValue(res_dict, "/ExtGState", &g_vs, &g_ve)) {
      return res_dict;
    }
    if (g_vs + 1 >= res_dict.size() || res_dict[g_vs] != '<' ||
        res_dict[g_vs + 1] != '<' || g_ve < g_vs + 4) {
      return res_dict;
    }
    const std::string map_orig = res_dict.substr(g_vs, g_ve - g_vs);
    const std::string map_new = StripExtGStateMapDict(map_orig, is_scrub);
    if (map_new != map_orig) {
      res_dict.replace(g_vs, g_ve - g_vs, map_new);
    }
    return res_dict;
  };

  size_t r_vs = 0, r_ve = 0;
  if (FindTopLevelDictValue(dict, "/Resources", &r_vs, &r_ve)) {
    if (r_vs + 1 < dict.size() && dict[r_vs] == '<' && dict[r_vs + 1] == '<' &&
        r_ve >= r_vs + 4) {
      const std::string res_orig = dict.substr(r_vs, r_ve - r_vs);
      const std::string res_new = strip_extgstate_in_resources(res_orig, scrub);
      if (res_new != res_orig) {
        dict.replace(r_vs, r_ve - r_vs, res_new);
      }
    }
  }
  // Also handle standalone `/Resources` objects (whose top-level has
  // `/ExtGState << ... >>` directly).
  dict = strip_extgstate_in_resources(std::move(dict), scrub);
  return dict;
}

/// Collects indirect object ids from all entries of a map dictionary
/// (`<< /Name N G R ... >>`).
void CollectMapRefs(std::string_view map_dict, std::set<int>* out_oids) {
  size_t pos = SkipPdfSpacesAndComments(map_dict, 0);
  if (pos + 1 < map_dict.size() && map_dict[pos] == '<' &&
      map_dict[pos + 1] == '<') {
    pos += 2;
  } else {
    pos = 0;
  }
  while (pos < map_dict.size()) {
    pos = SkipPdfSpacesAndComments(map_dict, pos);
    if (pos >= map_dict.size()) break;
    if (pos + 1 < map_dict.size() && map_dict[pos] == '>' &&
        map_dict[pos + 1] == '>') {
      break;
    }
    if (map_dict[pos] != '/') {
      const size_t next = SkipPdfValue(map_dict, pos);
      if (next <= pos) break;
      pos = next;
      continue;
    }
    ++pos;
    while (pos < map_dict.size() &&
           !IsPdfBoundary(static_cast<unsigned char>(map_dict[pos]))) {
      ++pos;
    }
    const size_t vs = SkipPdfSpacesAndComments(map_dict, pos);
    if (vs >= map_dict.size() ||
        (vs + 1 < map_dict.size() && map_dict[vs] == '>' &&
         map_dict[vs + 1] == '>')) {
      break;
    }
    const size_t ve = SkipPdfValue(map_dict, vs);
    if (ve <= vs) break;
    const int ref = ParseRefToken(map_dict.substr(vs, ve - vs));
    if (ref >= 0) {
      out_oids->insert(ref);
    }
    pos = ve;
  }
}

/// Removes the PDF 1.4 transparency structures a flatten pass leaves behind,
/// so the output is safe for PDF/X-1a:2001 (PDF 1.3). Always called after
/// flattening.
///
/// Keys are removed by object kind:
///   * ExtGState (`/Type /ExtGState` OR referenced from any `/Resources
///     /ExtGState` map, including indirect `/Resources` and indirect
///     `/ExtGState` maps even when `/Type` is omitted): `/ca`, `/CA`, `/BM`,
///     `/SMask`, `/HTP`, `/AIS`, `/TK`.
///   * Page (`/Type /Page`): `/Group`.
///   * Form XObject (`/Subtype /Form`): `/Group`.
///   * Image XObject (`/Subtype /Image`): `/SMask`, `/Matte`, `/SMaskInData`.
///
/// `/op`, `/OP`, `/OPM`, `/LW`, fonts and colour entries are left untouched,
/// and no object or resource entry is deleted.
///
/// @param objs Parsed indirect objects (mutated in place).
void ScrubTransparencyStructures(std::vector<Obj>& objs) {
  std::map<int, size_t> index;
  for (size_t i = 0; i < objs.size(); ++i) {
    index[objs[i].oid] = i;
  }
  auto by_oid = [&](int oid) -> Obj* {
    const auto it = index.find(oid);
    return it == index.end() ? nullptr : &objs[it->second];
  };

  std::set<int> extgstate_map_oids;
  std::set<int> extgstate_oids;
  auto collect_from_res = [&](std::string_view res_dict) {
    size_t g_vs = 0, g_ve = 0;
    if (!FindTopLevelDictValue(res_dict, "/ExtGState", &g_vs, &g_ve)) {
      return;
    }
    const std::string_view gval = res_dict.substr(g_vs, g_ve - g_vs);
    if (gval.size() >= 2 && gval[0] == '<' && gval[1] == '<') {
      CollectMapRefs(gval, &extgstate_oids);
    } else {
      const int map_oid = ParseRefToken(gval);
      if (map_oid >= 0) {
        extgstate_map_oids.insert(map_oid);
        if (Obj* mobj = by_oid(map_oid)) {
          CollectMapRefs(mobj->dict, &extgstate_oids);
        }
      }
    }
  };

  for (const Obj& o : objs) {
    size_t r_vs = 0, r_ve = 0;
    if (FindTopLevelDictValue(o.dict, "/Resources", &r_vs, &r_ve)) {
      const std::string_view rval =
          std::string_view(o.dict).substr(r_vs, r_ve - r_vs);
      if (rval.size() >= 2 && rval[0] == '<' && rval[1] == '<') {
        collect_from_res(rval);
      } else {
        const int res_oid = ParseRefToken(rval);
        if (res_oid >= 0) {
          if (Obj* robj = by_oid(res_oid)) {
            collect_from_res(robj->dict);
          }
        }
      }
    }
    // Also collect directly from standalone `/Resources` objects.
    collect_from_res(o.dict);
  }

  for (Obj& o : objs) {
    // Nested inline ExtGState dictionaries inside `/Resources /ExtGState` or
    // standalone `/Resources` objects.
    o.dict = StripInlineExtGState(std::move(o.dict), /*scrub=*/true);
    // Indirect `/ExtGState M 0 R` map objects may also hold inline dicts.
    if (extgstate_map_oids.count(o.oid)) {
      o.dict = StripExtGStateMapDict(std::move(o.dict), /*scrub=*/true);
    }

    const bool is_extgstate =
        DictKeyIsName(o.dict, "/Type", "ExtGState") ||
        extgstate_oids.count(o.oid) > 0;
    const bool is_page = DictKeyIsName(o.dict, "/Type", "Page");
    const bool is_form = DictKeyIsName(o.dict, "/Subtype", "Form");
    const bool is_image = DictKeyIsName(o.dict, "/Subtype", "Image");
    size_t pt_vs = 0, pt_ve = 0;
    const bool is_pattern =
        DictKeyIsName(o.dict, "/Type", "Pattern") ||
        FindTopLevelDictValue(o.dict, "/PatternType", &pt_vs, &pt_ve);

    if (is_extgstate) {
      o.dict = ScrubExtGStateDict(std::move(o.dict));
    }
    if (is_page || is_form || is_image || is_pattern) {
      o.dict = StripDictEntry(std::move(o.dict), "/Group");
    }
    if (is_image) {
      o.dict = StripDictEntry(std::move(o.dict), "/SMask");
      o.dict = StripDictEntry(std::move(o.dict), "/Matte");
      o.dict = StripDictEntry(std::move(o.dict), "/SMaskInData");
    }
  }
}

/// Serializes `objs` with a classic xref table and trailer.
std::string SerializePdf(
    const std::vector<Obj>& objs, int catalog_oid, std::string_view info,
    std::string_view id) {
  std::string out = "%PDF-1.4\n";
  std::map<int, size_t> offsets;
  for (const Obj& o : objs) {
    offsets[o.oid] = out.size();
    out += std::to_string(o.oid) + " " + std::to_string(o.gen) + " obj\n";
    out += o.dict;
    out += "\n";
    if (o.is_stream) {
      out += "stream\n";
      out += o.raw_stream;
      out += "\nendstream\n";
    }
    out += "endobj\n";
  }
  const int max_oid = objs.empty() ? 0 : objs.back().oid;
  const size_t xref = out.size();
  out += "xref\n0 " + std::to_string(max_oid + 1) + "\n";
  out += "0000000000 65535 f \n";
  char line[32];
  size_t obj_idx = 0;
  for (int n = 1; n <= max_oid; ++n) {
    if (obj_idx < objs.size() && objs[obj_idx].oid == n) {
      std::snprintf(line, sizeof(line), "%010zu %05d n \n", offsets[n],
                    objs[obj_idx].gen);
      out += line;
      ++obj_idx;
      continue;
    }
    out += "0000000000 65535 f \n";
  }
  out += "trailer\n<< /Size " + std::to_string(max_oid + 1) + " /Root " +
         std::to_string(catalog_oid) + " 0 R";
  if (!info.empty()) {
    out += " /Info ";
    out.append(info.data(), info.size());
  }
  if (!id.empty()) {
    out += " /ID ";
    out.append(id.data(), id.size());
  }
  out += " >>\nstartxref\n" + std::to_string(xref) + "\n%%EOF\n";
  return out;
}

/// Outward miter-limited offset for closed polygons (used by `--clip-bleed-pt`
/// to prevent 1px anti-aliasing stitching hairlines on RIPs).
std::vector<std::vector<Pt>> InflatePolygonsMiterLimited(
    const std::vector<std::vector<Pt>>& polys, double bleed_pt) {
  if (bleed_pt <= 0.0) return polys;
  std::vector<std::vector<Pt>> out;
  out.reserve(polys.size());
  const double miter_cap = bleed_pt * 3.0;
  for (const auto& poly : polys) {
    if (poly.size() < 3) {
      out.push_back(poly);
      continue;
    }
    // Strip duplicated closing vertex if present.
    size_t n = poly.size();
    while (n > 2 && std::hypot(poly[n - 1].x - poly[0].x,
                               poly[n - 1].y - poly[0].y) < 1e-9) {
      --n;
    }
    if (n < 3) {
      out.push_back(poly);
      continue;
    }
    // Signed area determines winding (CCW > 0, CW < 0) so outward normal is right.
    double area2 = 0.0;
    for (size_t i = 0; i < n; ++i) {
      const Pt& a = poly[i];
      const Pt& b = poly[(i + 1) % n];
      area2 += a.x * b.y - b.x * a.y;
    }
    const double orient = (area2 >= 0.0) ? 1.0 : -1.0;

    std::vector<Pt> inflated;
    inflated.reserve(n);
    for (size_t i = 0; i < n; ++i) {
      const Pt& prev = poly[(i + n - 1) % n];
      const Pt& cur = poly[i];
      const Pt& next = poly[(i + 1) % n];
      const double e1x = cur.x - prev.x, e1y = cur.y - prev.y;
      const double e2x = next.x - cur.x, e2y = next.y - cur.y;
      const double l1 = std::hypot(e1x, e1y);
      const double l2 = std::hypot(e2x, e2y);
      if (l1 < 1e-9 || l2 < 1e-9) {
        inflated.push_back(cur);
        continue;
      }
      // Outward unit normals for edge1 and edge2.
      const double n1x = orient * (e1y / l1), n1y = orient * (-e1x / l1);
      const double n2x = orient * (e2y / l2), n2y = orient * (-e2x / l2);
      double bx = n1x + n2x, by = n1y + n2y;
      const double bl = std::hypot(bx, by);
      if (bl < 1e-9) {
        inflated.push_back({cur.x + n1x * bleed_pt, cur.y + n1y * bleed_pt});
        continue;
      }
      bx /= bl;
      by /= bl;
      const double denom = bx * n1x + by * n1y;
      const double dist =
          (denom > 1e-6) ? std::min(bleed_pt / denom, miter_cap) : bleed_pt;
      inflated.push_back({cur.x + bx * dist, cur.y + by * dist});
    }
    out.push_back(std::move(inflated));
  }
  return out;
}

/// RAII temporary file holding an extracted PDF OutputIntent ICC profile.
class ScopedTempIccFile {
 public:
  ScopedTempIccFile() = default;
  ~ScopedTempIccFile() { Reset(); }
  ScopedTempIccFile(const ScopedTempIccFile&) = delete;
  ScopedTempIccFile& operator=(const ScopedTempIccFile&) = delete;

  bool Write(const std::vector<uint8_t>& bytes) {
    Reset();
    char tmpl[] = "/tmp/pdf-flatten-icc-XXXXXX";
    const int fd = mkstemp(tmpl);
    if (fd < 0) return false;
    path_ = tmpl;
    size_t written = 0;
    while (written < bytes.size()) {
      const ssize_t n =
          write(fd, bytes.data() + written, bytes.size() - written);
      if (n < 0) {
        if (errno == EINTR) continue;
        close(fd);
        Reset();
        return false;
      }
      if (n == 0) {
        close(fd);
        Reset();
        return false;
      }
      written += static_cast<size_t>(n);
    }
    close(fd);
    return true;
  }

  const std::string& path() const { return path_; }

 private:
  void Reset() {
    if (!path_.empty()) {
      std::remove(path_.c_str());
      path_.clear();
    }
  }

  std::string path_;
};

}  // namespace

FlattenReport RewriteConstantFill(const std::vector<uint8_t>& pdf,
                                  const FlattenOptions& options) {
  float dpi = options.dpi;
  const double transparency_quality = options.transparency_quality;
  const TilingOptions& tiling = options.tiling;
  std::string effective_icc_path = options.icc_path;
  const SpotPolicy spot_policy = options.spot_policy;
  const double clip_bleed_pt =
      (std::isfinite(options.clip_bleed_pt) && options.clip_bleed_pt >= 0.0 &&
       options.clip_bleed_pt <= 5.0)
          ? options.clip_bleed_pt
          : 0.5;
  if (dpi <= 0.0f) {
    dpi = 150.0f;
  }
  // FU-05/FU-06: Normalize PDF 1.5+ (/XRef streams, /ObjStm) via libqpdf DOM.
  std::vector<uint8_t> normalized_pdf;
  const std::vector<uint8_t>* eff_pdf = &pdf;
  if (PdfDom::NeedsDomNormalization(pdf)) {
    PdfDom in_dom;
    std::string err;
    if (!in_dom.LoadFromMemory(pdf, &err) || in_dom.IsEncrypted()) {
      return FlattenReport{};
    }
    if (!in_dom.WriteToMemory(&normalized_pdf, "1.4", &err) ||
        normalized_pdf.empty()) {
      return FlattenReport{};
    }
    eff_pdf = &normalized_pdf;
  }

  const std::string data(reinterpret_cast<const char*>(eff_pdf->data()),
                         eff_pdf->size());
  ParsedPdf parsed = ParsePdf(data);
  if (!parsed.ok || parsed.encrypted || parsed.unsupported) {
    return FlattenReport{};
  }
  std::vector<Obj> objs = std::move(parsed.objs);
  if (objs.empty()) {
    return FlattenReport{};
  }

  std::map<int, size_t> index;
  for (size_t i = 0; i < objs.size(); ++i) {
    index[objs[i].oid] = i;
  }
  auto by_oid = [&](int oid) -> Obj* {
    const auto it = index.find(oid);
    return it == index.end() ? nullptr : &objs[it->second];
  };

  int catalog_oid = -1;
  for (const Obj& o : objs) {
    if (DictKeyIsName(o.dict, "/Type", "Catalog")) {
      catalog_oid = o.oid;
      break;
    }
  }
  if (catalog_oid < 0) {
    return FlattenReport{};
  }

  std::vector<int> page_oids;
  std::map<int, int> parent_of;
  std::unordered_set<int> visited_nodes;
  const int root_pages = FindRef(by_oid(catalog_oid)->dict, "/Pages");
  std::vector<std::pair<int, int>> stack{{root_pages, -1}};
  while (!stack.empty()) {
    const auto [oid, parent] = stack.back();
    stack.pop_back();
    const Obj* node = by_oid(oid);
    if (node == nullptr || !visited_nodes.insert(oid).second) {
      FlattenReport invalid;
      invalid.error = "Invalid or cyclic PDF page tree";
      return invalid;
    }
    if (parent >= 0) parent_of.emplace(oid, parent);
    if (parent >= 0 && DictKeyIsName(node->dict, "/Type", "Page")) {
      page_oids.push_back(oid);
    } else if (DictKeyIsName(node->dict, "/Type", "Pages")) {
      const std::vector<int> kids = FindRefs(node->dict, "/Kids");
      for (auto it = kids.rbegin(); it != kids.rend(); ++it) {
        stack.emplace_back(*it, oid);
      }
    } else {
      FlattenReport invalid;
      invalid.error = "Invalid PDF page tree node type";
      return invalid;
    }
  }
  if (page_oids.empty()) {
    return FlattenReport{};
  }
  FlattenReport report;
  report.pages_total = static_cast<int>(page_oids.size());
  auto fail_report = [&](const std::string& message) -> FlattenReport {
    report.ok = false;
    report.error = message;
    report.bytes.clear();
    if (report.pages_failed == 0) report.pages_failed = 1;
    return report;
  };
  std::string input_validation_error;
  if (!ValidateExtGStateTransfers(objs, &input_validation_error)) {
    return fail_report(input_validation_error);
  }
  if (!ValidatePdfx1aForbiddenStructures(&objs, catalog_oid,
                                        &input_validation_error)) {
    return fail_report(input_validation_error);
  }
  if (!parsed.trailer_dict.empty() &&
      !ValidateDictOrArrayNoForbiddenKeys(parsed.trailer_dict, 0,
                                          &input_validation_error)) {
    return fail_report(input_validation_error);
  }
  ScopedTempIccFile extracted_icc_guard;
  if (effective_icc_path.empty()) {
    const std::vector<uint8_t> embedded_icc =
        ExtractOutputIntentIccProfile(*eff_pdf);
    if (!embedded_icc.empty() &&
        extracted_icc_guard.Write(embedded_icc)) {
      effective_icc_path = extracted_icc_guard.path();
    }
  }
  ColorManager color_manager(effective_icc_path);
  if (!color_manager.ok()) {
    return fail_report("ColorManager ICC initialization failed: " + color_manager.error());
  }
  std::map<int, std::pair<double, double>> baked_functions;

  // Helper: resolve a dictionary entry `/key` that may be inline `<<...>>` or
  // an indirect reference `N 0 R` to its dictionary text.
  auto resolve_dict = [&](std::string_view owner_dict,
                          std::string_view key) -> std::string_view {
    size_t vs = 0, ve = 0;
    if (!FindTopLevelDictValue(owner_dict, key, &vs, &ve)) {
      return {};
    }
    const std::string_view val = owner_dict.substr(vs, ve - vs);
    if (val.size() >= 2 && val[0] == '<' && val[1] == '<') {
      return val;
    }
    const int oid = ParseRefToken(val);
    if (oid >= 0) {
      if (Obj* target = by_oid(oid)) {
        return target->dict;
      }
    }
    return {};
  };

  // Helper: resolve a page's or Form's `/Resources` dict (inline or indirect).
  auto resolve_resources = [&](std::string_view owner_dict) -> std::string_view {
    return resolve_dict(owner_dict, "/Resources");
  };
  // ISO 32000-1 §7.7.3.4: /Resources and /MediaBox are inheritable from /Pages.
  auto resolve_inherited_dict = [&](int start_oid,
                                    std::string_view key) -> std::string_view {
    int cur_oid = start_oid;
    for (int depth = 0; depth < 32 && cur_oid >= 0; ++depth) {
      Obj* o = by_oid(cur_oid);
      if (o == nullptr) break;
      const std::string_view d = resolve_dict(o->dict, key);
      if (!d.empty()) return d;
      const auto pit = parent_of.find(cur_oid);
      cur_oid = (pit != parent_of.end()) ? pit->second : -1;
    }
    return {};
  };
  auto resolve_inherited_mediabox = [&](int start_oid, Rect* out) -> bool {
    int cur_oid = start_oid;
    for (int depth = 0; depth < 32 && cur_oid >= 0; ++depth) {
      Obj* o = by_oid(cur_oid);
      if (o == nullptr) break;
      if (ParseMediaBox(o->dict, out)) return true;
      const auto pit = parent_of.find(cur_oid);
      cur_oid = (pit != parent_of.end()) ? pit->second : -1;
    }
    return false;
  };

  // Helper: true when a dict's `/Group` (inline or indirect) declares `/I true`
  // or `/K true` (isolated or knockout compositing changes rendering).
  auto group_has_iso_or_knockout = [&](std::string_view owner_dict) -> bool {
    const std::string_view grp = resolve_dict(owner_dict, "/Group");
    if (grp.empty()) return false;
    if (!DictKeyIsName(grp, "/S", "Transparency")) return false;
    bool iso = false, ko = false;
    if ((TopLevelDictBool(grp, "/I", &iso) && iso) ||
        (TopLevelDictBool(grp, "/K", &ko) && ko)) {
      return true;
    }
    size_t cs_vs = 0, cs_ve = 0;
    if (FindTopLevelDictValue(grp, "/CS", &cs_vs, &cs_ve)) {
      return true;
    }
    return false;
  };

  // Helper: collect all ExtGState entries (both indirect OIDs and inline dicts)
  // from a `/Resources` dictionary, handling indirect `/ExtGState M 0 R` maps.
  auto collect_extgstates = [&](std::string_view res_dict,
                                std::map<std::string, int>* ref_map,
                                std::map<std::string, ExtGState>* inline_map) {
    const std::string_view gmap = resolve_dict(res_dict, "/ExtGState");
    if (gmap.empty()) return;
    size_t pos = SkipPdfSpacesAndComments(gmap, 0);
    if (pos + 1 < gmap.size() && gmap[pos] == '<' && gmap[pos + 1] == '<') {
      pos += 2;
    } else {
      pos = 0;
    }
    while (pos < gmap.size()) {
      pos = SkipPdfSpacesAndComments(gmap, pos);
      if (pos >= gmap.size()) break;
      if (pos + 1 < gmap.size() && gmap[pos] == '>' && gmap[pos + 1] == '>') {
        break;
      }
      if (gmap[pos] != '/') {
        const size_t next = SkipPdfValue(gmap, pos);
        if (next <= pos) break;
        pos = next;
        continue;
      }
      const size_t ns = pos + 1;
      size_t ne = ns;
      while (ne < gmap.size() &&
             !IsPdfBoundary(static_cast<unsigned char>(gmap[ne]))) {
        ++ne;
      }
      const std::string name =
          UnescapePdfName(std::string_view(gmap).substr(ns, ne - ns));
      const size_t vs = SkipPdfSpacesAndComments(gmap, ne);
      if (vs >= gmap.size() ||
          (vs + 1 < gmap.size() && gmap[vs] == '>' && gmap[vs + 1] == '>')) {
        break;
      }
      const size_t ve = SkipPdfValue(gmap, vs);
      if (ve <= vs) break;
      const std::string_view val = gmap.substr(vs, ve - vs);
      if (val.size() >= 2 && val[0] == '<' && val[1] == '<') {
        if (inline_map != nullptr) {
          (*inline_map)[name] = ReadExtGState(val);
        }
      } else {
        const int gs_oid = ParseRefToken(val);
        if (gs_oid >= 0 && ref_map != nullptr) {
          (*ref_map)[name] = gs_oid;
        }
      }
      pos = ve;
    }
  };

  // Helper: parse a numeric array `[a b ...]` of exact length `n` from a dict.
  auto parse_top_num_array = [](std::string_view dict, std::string_view key,
                                double* out, int n) -> bool {
    size_t vs = 0, ve = 0;
    if (!FindTopLevelDictValue(dict, key, &vs, &ve)) return false;
    const std::string_view arr = dict.substr(vs, ve - vs);
    if (arr.size() < 2 || arr.front() != '[' || arr.back() != ']') {
      return false;
    }
    const std::string_view body = arr.substr(1, arr.size() - 2);
    size_t i = 0;
    int got = 0;
    while (i < body.size() && got < n) {
      i = SkipPdfSpacesAndComments(body, i);
      if (i >= body.size()) break;
      const size_t s = i;
      while (i < body.size() &&
             !IsPdfBoundary(static_cast<unsigned char>(body[i]))) {
        ++i;
      }
      if (i == s) break;
      const std::string tok(body.substr(s, i - s));
      if (!IsNumber(tok)) return false;
      out[got++] = std::strtod(tok.c_str(), nullptr);
    }
    return got == n;
  };

  // Helper: recursively check whether any XObject referenced from `res_dict`
  // introduces transparency (Form `/Group` `/I`|`/K`, active ExtGState in a
  // Form's `/Resources`, nested Form XObjects, or Image `/SMask` != `/None`
  // or `/Matte`). Protected against cycles by `visited`.
  std::function<bool(std::string_view, std::set<int>*)> res_xobj_has_transp;
  res_xobj_has_transp = [&](std::string_view res_dict,
                            std::set<int>* visited) -> bool {
    const std::string_view xmap = resolve_dict(res_dict, "/XObject");
    if (!xmap.empty()) {
      std::set<int> xids;
      CollectMapRefs(xmap, &xids);
      for (const int xid : xids) {
        if (!visited->insert(xid).second) continue;
        Obj* xo = by_oid(xid);
        if (xo == nullptr) continue;
        if (DictKeyIsName(xo->dict, "/Subtype", "Image")) {
          size_t sm_vs = 0, sm_ve = 0;
          if (FindTopLevelDictValue(xo->dict, "/SMask", &sm_vs, &sm_ve)) {
            if (xo->dict.substr(sm_vs, sm_ve - sm_vs) != "/None") {
              return true;
            }
          }
          if (FindTopLevelDictValue(xo->dict, "/Matte", &sm_vs, &sm_ve)) {
            return true;
          }
          if (FindTopLevelDictValue(xo->dict, "/Group", &sm_vs, &sm_ve)) {
            return true;
          }
          if (FindTopLevelDictValue(xo->dict, "/SMaskInData", &sm_vs, &sm_ve)) {
            const std::string smd = xo->dict.substr(sm_vs, sm_ve - sm_vs);
            if (smd != "0" && smd != "null") {
              return true;
            }
          }
        } else if (DictKeyIsName(xo->dict, "/Subtype", "Form")) {
          if (group_has_iso_or_knockout(xo->dict)) return true;
          const std::string_view fres = resolve_resources(xo->dict);
          if (!fres.empty()) {
            std::map<std::string, int> f_refs;
            std::map<std::string, ExtGState> f_inls;
            collect_extgstates(fres, &f_refs, &f_inls);
            for (const auto& [name, gs_oid] : f_refs) {
              (void)name;
              if (Obj* go = by_oid(gs_oid)) {
                if (ExtGStateIsActive(ReadExtGState(go->dict))) return true;
              }
            }
            for (const auto& [name, gs] : f_inls) {
              (void)name;
              if (ExtGStateIsActive(gs)) return true;
            }
            if (res_xobj_has_transp(fres, visited)) return true;
          }
        }
      }
    }
    const std::string_view pmap = resolve_dict(res_dict, "/Pattern");
    if (!pmap.empty()) {
      std::set<int> pids;
      CollectMapRefs(pmap, &pids);
      for (const int pid : pids) {
        if (!visited->insert(pid).second) continue;
        Obj* po = by_oid(pid);
        if (po == nullptr) continue;
        if (group_has_iso_or_knockout(po->dict)) return true;
        size_t g_vs = 0, g_ve = 0;
        if (FindTopLevelDictValue(po->dict, "/Group", &g_vs, &g_ve)) {
          return true;
        }
        double pattern_type = 0.0;
        if (TopLevelDictNumber(po->dict, "/PatternType", &pattern_type) &&
            pattern_type == 2.0) {
          size_t gs_vs = 0, gs_ve = 0;
          if (FindTopLevelDictValue(po->dict, "/ExtGState", &gs_vs,
                                    &gs_ve)) {
            const std::string_view gs_val =
                std::string_view(po->dict).substr(gs_vs, gs_ve - gs_vs);
            ExtGState gs;
            bool have_gs = false;
            if (gs_val.size() >= 2 && gs_val[0] == '<' && gs_val[1] == '<') {
              gs = ReadExtGState(gs_val);
              have_gs = true;
            } else {
              const int gs_oid = ParseRefToken(gs_val);
              if (gs_oid >= 0) {
                if (Obj* go = by_oid(gs_oid)) {
                  gs = ReadExtGState(go->dict);
                  have_gs = true;
                }
              }
            }
            if (have_gs && ExtGStateIsActive(gs)) return true;
          }
        }
        const std::string_view pres = resolve_resources(po->dict);
        if (!pres.empty()) {
          std::map<std::string, int> p_refs;
          std::map<std::string, ExtGState> p_inls;
          collect_extgstates(pres, &p_refs, &p_inls);
          for (const auto& [name, gs_oid] : p_refs) {
            (void)name;
            if (Obj* go = by_oid(gs_oid)) {
              if (ExtGStateIsActive(ReadExtGState(go->dict))) return true;
            }
          }
          for (const auto& [name, gs] : p_inls) {
            (void)name;
            if (ExtGStateIsActive(gs)) return true;
          }
          if (res_xobj_has_transp(pres, visited)) return true;
        }
      }
    }
    return false;
  };

  // Read each page's ExtGState name → oid map, and each ExtGState's facts.
  // ExtGState resources are either indirect (`/Name N G R`) or inline
  // (`/Name << ... >>`, as emitted by pdf-lib); both indirect `/Resources` and
  // indirect `/ExtGState` maps are resolved.
  std::map<int, ExtGState> gstate_by_oid;
  std::map<int, std::map<std::string, int>> page_extgstate;
  std::map<int, std::map<std::string, ExtGState>> page_inline_gstate;
  std::map<int, std::map<std::string, FormXObjectBounds>> page_form_bounds;
  for (const int page_oid : page_oids) {
    Obj* page = by_oid(page_oid);
    if (page == nullptr) {
      continue;
    }
    std::string inherited_res;
    int inherited_res_oid = -1;
    if (!FindInheritedPageResources(&objs, page, &inherited_res,
                                    &inherited_res_oid) ||
        inherited_res.empty()) {
      continue;
    }
    const std::string_view res = inherited_res;
    std::map<std::string, int> refs;
    std::map<std::string, ExtGState> inls;
    collect_extgstates(res, &refs, &inls);
    for (const auto& [name, gs_oid] : refs) {
      page_extgstate[page_oid][name] = gs_oid;
      if (Obj* go = by_oid(gs_oid)) {
        gstate_by_oid[gs_oid] = ReadExtGState(go->dict);
      }
    }
    if (!inls.empty()) {
      page_inline_gstate[page_oid] = std::move(inls);
    }
    // Pre-parse Form XObject bounds/matrices for `Do` bbox estimation.
    const std::string_view xmap = resolve_dict(res, "/XObject");
    if (!xmap.empty()) {
      size_t pos = SkipPdfSpacesAndComments(xmap, 0);
      if (pos + 1 < xmap.size() && xmap[pos] == '<' && xmap[pos + 1] == '<') {
        pos += 2;
      } else {
        pos = 0;
      }
      while (pos < xmap.size()) {
        pos = SkipPdfSpacesAndComments(xmap, pos);
        if (pos >= xmap.size()) break;
        if (pos + 1 < xmap.size() && xmap[pos] == '>' && xmap[pos + 1] == '>') {
          break;
        }
        if (xmap[pos] != '/') {
          const size_t next = SkipPdfValue(xmap, pos);
          if (next <= pos) break;
          pos = next;
          continue;
        }
        const size_t ns = pos + 1;
        size_t ne = ns;
        while (ne < xmap.size() &&
               !IsPdfBoundary(static_cast<unsigned char>(xmap[ne]))) {
          ++ne;
        }
        const std::string xname =
            UnescapePdfName(std::string_view(xmap).substr(ns, ne - ns));
        const size_t vs = SkipPdfSpacesAndComments(xmap, ne);
        if (vs >= xmap.size()) break;
        const size_t ve = SkipPdfValue(xmap, vs);
        if (ve <= vs) break;
        const int xoid = ParseRefToken(xmap.substr(vs, ve - vs));
        if (xoid >= 0) {
          if (Obj* xo = by_oid(xoid)) {
            if (DictKeyIsName(xo->dict, "/Subtype", "Form")) {
              FormXObjectBounds fb;
              if (parse_top_num_array(xo->dict, "/BBox", fb.bbox, 4)) {
                parse_top_num_array(xo->dict, "/Matrix", fb.matrix, 6);
                page_form_bounds[page_oid][xname] = fb;
              }
            }
          }
        }
        pos = ve;
      }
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
    const auto ig_it = page_inline_gstate.find(page_oid);
    if (ig_it != page_inline_gstate.end()) {
      for (const auto& [name, gs] : ig_it->second) {
        name_to_state[name] = gs;
      }
    }

    // Colour-space resources: support indirect /Resources, indirect /ColorSpace
    // dict, non-alphanumeric PDF names (e.g. /CS-1, /PANTONE#20186#20C), and
    // inline arrays `[/Separation ...]`.
    std::map<std::string, ColorSpaceInfo> name_to_cs;
    const std::string_view page_res =
        resolve_inherited_dict(page_oid, "/Resources");
    const std::string_view cs_dict =
        page_res.empty() ? std::string_view{} : resolve_dict(page_res, "/ColorSpace");
    if (!cs_dict.empty()) {
      size_t pos = 0;
      SkipSpaces(cs_dict, &pos);
      if (pos + 2 <= cs_dict.size() && cs_dict[pos] == '<' &&
          cs_dict[pos + 1] == '<') {
        pos += 2;
      }
      while (pos < cs_dict.size()) {
        SkipSpaces(cs_dict, &pos);
        if (pos + 2 <= cs_dict.size() && cs_dict[pos] == '>' &&
            cs_dict[pos + 1] == '>') {
          break;
        }
        if (cs_dict[pos] != '/') break;
        const size_t ns = pos + 1;
        size_t ne = ns;
        while (ne < cs_dict.size() &&
               !IsPdfBoundary(static_cast<unsigned char>(cs_dict[ne]))) {
          ++ne;
        }
        if (ne == ns) break;
        const std::string name =
            UnescapePdfName(std::string_view(cs_dict).substr(ns, ne - ns));
        pos = ne;
        SkipSpaces(cs_dict, &pos);
        const size_t vs = pos;
        const size_t ve = SkipPdfValue(cs_dict, pos);
        if (ve <= vs) break;
        pos = ve;
        const std::string_view val = cs_dict.substr(vs, ve - vs);
        std::string_view cs_body;
        if (!val.empty() && (val[0] == '[' || val[0] == '/')) {
          cs_body = val;
        } else {
          const int cs_oid = ParseRefToken(val);
          if (cs_oid >= 0) {
            if (Obj* cso = by_oid(cs_oid)) {
              cs_body = cso->dict;
            }
          }
        }
        if (!cs_body.empty()) {
          ColorSpaceInfo info;
          const std::string d(cs_body);
          std::string leading_name;
          size_t after_leading_name = 0;
          const bool has_leading_name =
              ReadLeadingColorSpaceName(d, &leading_name, &after_leading_name);
          if (has_leading_name &&
              IsForbiddenStandaloneColorSpaceName(leading_name)) {
            return fail_report("PDF/X-1a forbids standalone /" + leading_name +
                               " color space (ISO 15930-1:2001 §6.3.1)");
          }
          if (has_leading_name && leading_name == "Pattern") {
            info.is_pattern = true;
            info.space = Space::kRGB;
          } else if (has_leading_name && leading_name == "Indexed") {
            // FU-03: Parse `[/Indexed base hival lookup]`.
            info.is_indexed = true;
            size_t ip = after_leading_name;
            SkipSpaces(d, &ip);
            std::string base_desc;
            const size_t bs = ip;
            const size_t be = SkipPdfValue(d, ip);
            if (be > bs) {
              const std::string_view bv = std::string_view(d).substr(bs, be - bs);
              const int boid = ParseRefToken(bv);
              if (boid >= 0) {
                if (Obj* bo = by_oid(boid)) base_desc = bo->dict;
              } else {
                base_desc.assign(bv);
              }
              ip = be;
            }
            std::string base_name;
            ReadLeadingColorSpaceName(base_desc, &base_name);
            if (IsForbiddenStandaloneColorSpaceName(base_name)) {
              return fail_report("PDF/X-1a forbids /Indexed base color space /" +
                                 base_name);
            }
            if (base_name == "Separation") {
              info.space = Space::kDeviceN;
              SeparationElements sel;
              if (ParseSeparationElements(base_desc, &sel)) {
                info.spot_name = base_desc.substr(
                    sel.name_start + 1, sel.name_end - sel.name_start - 1);
              }
              ParseSeparation(base_desc, &objs, &info.alt_space, &info.tint_c0,
                              &info.tint_c1, &info.tint_n, &info.sep_fn_oid);
            } else if (base_name == "DeviceN") {
              info.space = Space::kDeviceN;
            } else if (base_name == "DeviceCMYK") {
              info.space = Space::kCMYK;
            } else if (base_name == "DeviceGray") {
              info.space = Space::kGray;
            } else {
              info.space = Space::kRGB;
            }
            SkipSpaces(d, &ip);
            const size_t hs = ip;
            while (ip < d.size() &&
                   std::isdigit(static_cast<unsigned char>(d[ip]))) {
              ++ip;
            }
            if (ip > hs) {
              info.indexed_hival = ParseIntOr(d.substr(hs, ip - hs), 0);
            }
            SkipSpaces(d, &ip);
            const size_t ls = ip;
            const size_t le = SkipPdfValue(d, ip);
            if (le > ls) {
              const std::string_view lv = std::string_view(d).substr(ls, le - ls);
              if (lv.front() == '<') {
                DecodeHexString(std::string(lv), &info.indexed_lookup);
              } else if (lv.front() == '(') {
                DecodeLiteralString(std::string(lv), &info.indexed_lookup);
              } else {
                const int loid = ParseRefToken(lv);
                if (loid >= 0) {
                  if (Obj* lo = by_oid(loid)) {
                    std::string dec;
                    if (!DecodeStream(*lo, &dec)) {
                      return fail_report("Cannot decode Indexed color-space lookup stream");
                    }
                    info.indexed_lookup.assign(dec.begin(), dec.end());
                  }
                }
              }
            }
          } else if (has_leading_name && leading_name == "DeviceN") {
            // Mixed-ink `/DeviceN`/`/NChannel` array. Detect before `/Separation`
            // because `/Attributes /Colorants` nests `/Separation` arrays.
            // Invalid/duplicate colorant names are fail-closed (no silent CMYK
            // fallback that changes separations/rendering).
            if (!ParseDeviceNColorSpace(d, &objs, &info)) {
              return fail_report(
                  "Invalid or duplicate DeviceN colorant names (ISO 32000-1 "
                  "§8.6.6.5)");
            }
          } else if (has_leading_name && leading_name == "Separation") {
            info.space = Space::kDeviceN;
            SeparationElements el;
            if (ParseSeparationElements(d, &el)) {
              info.spot_name = d.substr(el.name_start + 1,
                                        el.name_end - el.name_start - 1);
            }
            ParseSeparation(d, &objs, &info.alt_space, &info.tint_c0,
                            &info.tint_c1, &info.tint_n, &info.sep_fn_oid);
          } else if (has_leading_name && leading_name == "DeviceCMYK") {
            info.space = Space::kCMYK;
          } else if (has_leading_name && leading_name == "DeviceGray") {
            info.space = Space::kGray;
          } else {
            info.space = Space::kRGB;
          }
          name_to_cs[name] = info;
        }
      }
    }

    std::vector<int> content_oids;
    const int direct = FindRef(page->dict, "/Contents");
    if (direct >= 0) {
      content_oids.push_back(direct);
    } else {
      // Handle both inline `/Contents [10 0 R 11 0 R]` and indirect array ref.
      size_t c_vs = 0, c_ve = 0;
      if (FindTopLevelDictValue(page->dict, "/Contents", &c_vs, &c_ve)) {
        const std::string_view cval =
            std::string_view(page->dict).substr(c_vs, c_ve - c_vs);
        if (!cval.empty() && cval.front() == '[') {
          content_oids = FindRefs(page->dict, "/Contents");
        } else {
          const int arr_oid = ParseRefToken(cval);
          if (arr_oid >= 0) {
            if (Obj* aobj = by_oid(arr_oid)) {
              if (!aobj->dict.empty() && aobj->dict.front() == '[') {
                content_oids = ContainerRefs(aobj->dict);
              } else if (aobj->is_stream) {
                content_oids.push_back(arr_oid);
              }
            }
          }
        }
      }
    }

    // Interpret the page into filled objects and decide vectorizability.
    std::vector<PaintObj> all_objects;
    std::vector<InterpResult::TextRun> text_runs;
    std::vector<std::vector<Pt>> dirty_clip_polys;
    bool has_unclipped_dirty_xobj = false;
    std::map<std::string, std::string> page_devicen_cache;
    std::map<std::string, int> page_devicen_oid_cache;
    std::vector<InterpResult::ShadingUse> shadings;
    std::vector<InterpResult::ShadingUse> shading_leaves;
    Rect page_bounds;
    const bool has_page_bounds =
        resolve_inherited_mediabox(page_oid, &page_bounds);
    bool vectorizable = true;
    bool has_path_fill = false;
    bool has_text_stroke = false;
    bool has_shading_image = false;
    bool has_spot = false;
    bool has_overprint = false;
    bool has_stroke = false;
    bool has_curve = false;
    bool has_bounds = false;
    bool page_has_transparency = false;
    bool page_rewritten = false;
    auto record_page = [&]() {
      if (page_has_transparency) {
        report.pages_with_transparency++;
        if (page_rewritten) {
          report.pages_flattened++;
        } else {
          report.pages_failed++;
        }
      } else {
        report.pages_flattened++;
      }
    };
    double bx0 = 0, by0 = 0, bx1 = 0, by1 = 0;
    std::vector<Obj*> content_objs;
    auto refresh_content_objs = [&]() {
      content_objs.clear();
      for (const int id : content_oids) {
        Obj* co = by_oid(id);
        if (co != nullptr && co->is_stream) {
          content_objs.push_back(co);
        }
      }
    };
    const auto fb_it = page_form_bounds.find(page_oid);
    const std::map<std::string, FormXObjectBounds> empty_fb;
    const auto& form_bounds =
        (fb_it != page_form_bounds.end()) ? fb_it->second : empty_fb;
    for (const int content_oid : content_oids) {
      Obj* co = by_oid(content_oid);
      if (co == nullptr || !co->is_stream) {
        continue;
      }
      content_objs.push_back(co);
      std::string decoded;
      if (!DecodeStream(*co, &decoded)) {
        return fail_report("Cannot decode page content stream");
      }
      std::string inline_error;
      if (!ValidateContentStreamInlineImages(decoded, &inline_error)) {
        return fail_report(inline_error.empty()
                               ? "PDF/X-1a forbids invalid inline image"
                               : inline_error);
      }
      const InterpResult ir = InterpretContent(decoded, name_to_state,
                                               name_to_cs, dpi, form_bounds);
      if (!ir.vectorizable) {
        vectorizable = false;
      }
      page_has_transparency = page_has_transparency || ir.has_transparency;
      has_path_fill = has_path_fill || ir.has_path_fill;
      has_text_stroke = has_text_stroke || ir.has_text_stroke;
      has_shading_image = has_shading_image || ir.has_shading_image;
      has_spot = has_spot || ir.has_spot;
      has_overprint = has_overprint || ir.has_overprint;
      has_stroke = has_stroke || ir.has_stroke;
      has_curve = has_curve || ir.has_curve;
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
        shading_leaves.push_back(u);
        Space cspace = Space::kRGB;
        std::vector<double> ccolor;
        if (u.clips.empty() && has_page_bounds &&
            DetectConstantShading(page, &objs, u.name, &cspace, &ccolor)) {
          // flattenSmoothShadedRegion constant branch: a provably constant
          // shading becomes a constant vector fill, composited by the plane
          // map with any other objects/alpha/blend.
          Rect region = page_bounds;
          Rect sb;
          bool has_bbox = false;
          if (ShadingBounds(page, &objs, u.name, &sb, &has_bbox) && has_bbox) {
            region.left = std::max(region.left, sb.left);
            region.bottom = std::max(region.bottom, sb.bottom);
            region.right = std::min(region.right, sb.right);
            region.top = std::min(region.top, sb.top);
          }
          if (region.right > region.left && region.top > region.bottom) {
            PaintObj o;
            o.subpaths = RectSubpath(region);
            o.subpaths_f = RectSdkPath(region);
            o.color = ccolor;
            o.alpha = u.alpha;
            o.blend = u.blend;
            o.overprint = u.overprint;
            o.overprint_mode = u.overprint_mode;
            o.space = cspace;
            o.clips = u.clips;
            all_objects.push_back(std::move(o));
            has_path_fill = true;
            if (u.alpha < 1.0 || u.blend != Blend::kNormal) {
              page_has_transparency = true;
            }
            continue;
          }
        }
        shadings.push_back(u);
        if (u.blend != Blend::kNormal || u.overprint) {
          // Blend/overprint shading cannot be alpha-baked into its function
          // over an arbitrary backdrop; rasterize the region exactly.
          has_shading_image = true;
        } else if (ShadingUsesRgb(page, &objs, u.name) ||
                   !TryBakeShading(page, &objs, u.name, u.alpha,
                                   &baked_functions)) {
          has_shading_image = true;
        }
      }
      all_objects.insert(all_objects.end(), ir.objects.begin(),
                         ir.objects.end());
      text_runs.insert(text_runs.end(), ir.text_runs.begin(), ir.text_runs.end());
      dirty_clip_polys.insert(dirty_clip_polys.end(),
                              ir.dirty_clip_polys.begin(),
                              ir.dirty_clip_polys.end());
      has_unclipped_dirty_xobj =
          has_unclipped_dirty_xobj || ir.has_unclipped_dirty_xobj;
    }
    // Recursively inspect Form/SMask/Pattern/Shading resources so preserve
    // policy cannot silently fall back to CMYK for nested spot inks.
    std::string nested_cs_error;
    const bool resources_have_spot =
        PageResourcesContainSpot(page_oid, &objs, &name_to_cs, &nested_cs_error);
    if (!nested_cs_error.empty()) {
      return fail_report(nested_cs_error);
    }
    has_spot = has_spot || resources_have_spot;

    // Transparency-group isolation/knockout changes compositing (§6.17/§6.30);
    // route to the rasterizer, which implements it correctly.
    if (group_has_iso_or_knockout(page->dict)) {
      vectorizable = false;
      page_has_transparency = true;
    }

    // Recursively check reachable Form/Image XObjects for transparency
    // (Form `/Group` `/I`|`/K`, active ExtGState in nested Forms, Image
    // `/SMask` != `/None` or `/Matte`).
    {
      const std::string_view pres =
          resolve_inherited_dict(page_oid, "/Resources");
      if (!pres.empty()) {
        std::set<int> visited;
        if (res_xobj_has_transp(pres, &visited)) {
          vectorizable = false;
          page_has_transparency = true;
        }
      }
    }

    // Annotation appearance streams (`/Annots` → `/AP` `/N`/`/R`/`/D`) may
    // carry transparency, spot colours, or DeviceRGB operators. Inspect every
    // appearance stream; route transparent pages to the rasterizer and bake
    // printable N-only annotations before removing their /Annots entries.
    bool page_needs_annotation_raster = false;
    std::set<std::string> baked_annotation_entries;
    std::set<std::string> strip_now_annotation_entries;
    auto strip_page_annotations = [&](const std::set<std::string>& remove_entries) {
      if (remove_entries.empty()) return;
      Obj* cur_page = by_oid(page_oid);
      if (cur_page == nullptr) return;
      size_t avs = 0, ave = 0;
      if (!FindTopLevelDictValue(cur_page->dict, "/Annots", &avs, &ave)) return;
      const std::string_view aval =
          std::string_view(cur_page->dict).substr(avs, ave - avs);
      auto filter_array = [&](std::string_view arr, std::string* out) -> bool {
        const size_t p = SkipPdfSpacesAndComments(arr, 0);
        if (p >= arr.size() || arr[p] != '[') return false;
        std::string rebuilt = "[";
        VisitContainerValues(arr.substr(p), [&](std::string_view entry) {
          if (remove_entries.count(Trim(entry)) == 0) {
            rebuilt += " " + std::string(entry);
          }
          return true;
        });
        rebuilt += " ]";
        *out = std::move(rebuilt);
        return true;
      };
      const size_t ap0 = SkipPdfSpacesAndComments(aval, 0);
      if (ap0 < aval.size() && aval[ap0] == '[') {
        std::string rebuilt;
        if (filter_array(aval.substr(ap0), &rebuilt)) {
          cur_page->dict.replace(avs, ave - avs, rebuilt);
        }
        return;
      }
      const int arr_oid = ParseRefToken(aval.substr(ap0));
      if (arr_oid >= 0) {
        if (Obj* ao = by_oid(arr_oid)) {
          std::string rebuilt;
          if (filter_array(ao->dict, &rebuilt)) ao->dict = rebuilt;
        }
      }
    };
    {
      auto ap_form_has_transp = [&](Obj* form_obj) -> bool {
        if (form_obj == nullptr) return false;
        if (group_has_iso_or_knockout(form_obj->dict)) return true;
        const std::string_view fres = resolve_resources(form_obj->dict);
        if (fres.empty()) return false;
        std::map<std::string, int> f_refs;
        std::map<std::string, ExtGState> f_inls;
        collect_extgstates(fres, &f_refs, &f_inls);
        for (const auto& [name, gs_oid] : f_refs) {
          (void)name;
          if (Obj* go = by_oid(gs_oid)) {
            if (ExtGStateIsActive(ReadExtGState(go->dict))) return true;
          }
        }
        for (const auto& [name, gs] : f_inls) {
          (void)name;
          if (ExtGStateIsActive(gs)) return true;
        }
        std::set<int> visited;
        return res_xobj_has_transp(fres, &visited);
      };
      auto ap_form_has_active_transp = [&](Obj* form_obj) -> bool {
        if (form_obj == nullptr) return false;
        // A bare `/Group << /S /Transparency /I true >>` marker with no active
        // alpha/blend/SMask does not change opacity; do not reject it as
        // non-printable annotation transparency (WU-P8-22 fixture compat).
        const std::string_view fres = resolve_resources(form_obj->dict);
        if (fres.empty()) return false;
        std::map<std::string, int> f_refs;
        std::map<std::string, ExtGState> f_inls;
        collect_extgstates(fres, &f_refs, &f_inls);
        for (const auto& [name, gs_oid] : f_refs) {
          (void)name;
          if (Obj* go = by_oid(gs_oid)) {
            if (ExtGStateIsActive(ReadExtGState(go->dict))) return true;
          }
        }
        for (const auto& [name, gs] : f_inls) {
          (void)name;
          if (ExtGStateIsActive(gs)) return true;
        }
        std::set<int> visited;
        return res_xobj_has_transp(fres, &visited);
      };
      std::function<bool(std::string_view, int, std::set<int>*)>
          ap_value_has_any_transp;
      ap_value_has_any_transp = [&](std::string_view val, int depth,
                                    std::set<int>* visited) -> bool {
        if (depth > 8) return false;
        const size_t p = SkipPdfSpacesAndComments(val, 0);
        if (p >= val.size()) return false;
        if (p + 1 < val.size() && val[p] == '<' && val[p + 1] == '<') {
          bool found = false;
          VisitContainerValues(val.substr(p), [&](std::string_view v) {
            if (ap_value_has_any_transp(v, depth + 1, visited)) found = true;
            return !found;
          });
          return found;
        }
        const int oid = ParseRefToken(val.substr(p));
        if (oid < 0) return false;
        if (!visited->insert(oid).second) return false;
        Obj* obj = by_oid(oid);
        if (obj == nullptr) return false;
        if (DictKeyIsName(obj->dict, "/Subtype", "Form")) {
          return ap_form_has_transp(obj);
        }
        const size_t op = SkipPdfSpacesAndComments(obj->dict, 0);
        if (op + 1 < obj->dict.size() && obj->dict[op] == '<' &&
            obj->dict[op + 1] == '<') {
          bool found = false;
          VisitContainerValues(obj->dict, [&](std::string_view v) {
            if (ap_value_has_any_transp(v, depth + 1, visited)) found = true;
            return !found;
          });
          return found;
        }
        return false;
      };
      std::function<bool(std::string_view, int, std::set<int>*)>
          ap_value_has_active_transp;
      ap_value_has_active_transp = [&](std::string_view val, int depth,
                                       std::set<int>* visited) -> bool {
        if (depth > 8) return false;
        const size_t p = SkipPdfSpacesAndComments(val, 0);
        if (p >= val.size()) return false;
        if (p + 1 < val.size() && val[p] == '<' && val[p + 1] == '<') {
          bool found = false;
          VisitContainerValues(val.substr(p), [&](std::string_view v) {
            if (ap_value_has_active_transp(v, depth + 1, visited)) found = true;
            return !found;
          });
          return found;
        }
        const int oid = ParseRefToken(val.substr(p));
        if (oid < 0) return false;
        if (!visited->insert(oid).second) return false;
        Obj* obj = by_oid(oid);
        if (obj == nullptr) return false;
        if (DictKeyIsName(obj->dict, "/Subtype", "Form")) {
          return ap_form_has_active_transp(obj);
        }
        const size_t op = SkipPdfSpacesAndComments(obj->dict, 0);
        if (op + 1 < obj->dict.size() && obj->dict[op] == '<' &&
            obj->dict[op + 1] == '<') {
          bool found = false;
          VisitContainerValues(obj->dict, [&](std::string_view v) {
            if (ap_value_has_active_transp(v, depth + 1, visited)) found = true;
            return !found;
          });
          return found;
        }
        return false;
      };
      std::vector<std::string> annot_entries;
      if (GetPageAnnotationEntries(page->dict, &objs, &annot_entries)) {
        for (const std::string& entry : annot_entries) {
          int annot_oid = -1;
          const std::string annot_dict =
              ResolvePdfDictValueCopy(entry, &objs, &annot_oid);
          if (annot_dict.empty()) continue;
          size_t ap_vs = 0, ap_ve = 0;
          if (!FindTopLevelDictValue(annot_dict, "/AP", &ap_vs, &ap_ve)) {
            continue;
          }
          const std::string ap_dict = ResolvePdfDictValueCopy(
              std::string_view(annot_dict).substr(ap_vs, ap_ve - ap_vs),
              &objs);
          if (ap_dict.empty()) continue;
          bool has_spot = false;
          bool has_rgb = false;
          bool has_any_transp = false;
          bool has_active_transp = false;
          bool has_n = false, has_r = false, has_d = false;
          for (const char* key : {"/N", "/R", "/D"}) {
            size_t vvs = 0, vve = 0;
            if (!FindTopLevelDictValue(ap_dict, key, &vvs, &vve)) continue;
            const std::string_view val =
                std::string_view(ap_dict).substr(vvs, vve - vvs);
            if (std::string(key) == "/N") has_n = true;
            if (std::string(key) == "/R") has_r = true;
            if (std::string(key) == "/D") has_d = true;
            {
              std::unordered_set<int> visited;
              std::string nested_cs_error;
              if (ScanAnnotAppearanceValueForSpot(val, &objs, &visited, 0,
                                                  nullptr, &nested_cs_error)) {
                has_spot = true;
              }
              if (!nested_cs_error.empty()) {
                return fail_report(nested_cs_error);
              }
            }
            {
              std::unordered_set<int> visited;
              if (ScanAnnotAppearanceValueForDeviceRgb(val, &objs, &visited,
                                                       0)) {
                has_rgb = true;
              }
            }
            {
              std::set<int> visited;
              if (ap_value_has_any_transp(val, 0, &visited)) {
                has_any_transp = true;
              }
            }
            {
              std::set<int> visited;
              if (ap_value_has_active_transp(val, 0, &visited)) {
                has_active_transp = true;
              }
            }
          }
          if (has_any_transp) {
            vectorizable = false;
            page_has_transparency = true;
          }
          const bool convert_spot =
              spot_policy == SpotPolicy::kConvertToProcess && has_spot;
          const bool needs_bake =
              has_active_transp || convert_spot || has_rgb;
          if (!needs_bake) continue;
          double flags_num = 0.0;
          const bool has_flags =
              TopLevelDictNumber(annot_dict, "/F", &flags_num);
          const int flags = static_cast<int>(flags_num);
          const bool printable =
              has_flags && (flags & 4) != 0 && (flags & (1 | 2 | 32)) == 0;
          const bool safe_bake =
              printable && has_n && !has_r && !has_d;
          if (safe_bake) {
            baked_annotation_entries.insert(Trim(entry));
            page_needs_annotation_raster = true;
            vectorizable = false;
            continue;
          }
          const bool must_fail =
              has_active_transp || convert_spot;
          if (must_fail) {
            return fail_report(
                "PDF/X-1a cannot safely flatten annotation /AP stream "
                "containing spot/transparency (non-printing or /R /D "
                "appearance; ISO 15930-1:2001)");
          }
          // DeviceRGB-only annotation that is not printed cannot affect the
          // print stream; drop its /Annots entry instead of leaking rg/RG.
          if (!printable && has_rgb) {
            strip_now_annotation_entries.insert(Trim(entry));
            continue;
          }
          return fail_report(
              "PDF/X-1a cannot safely flatten annotation /AP stream "
              "containing DeviceRGB operators (ISO 15930-1:2001 §6.2.2)");
        }
      }
      if (!strip_now_annotation_entries.empty()) {
        strip_page_annotations(strip_now_annotation_entries);
      }
    }

    const bool page_uses_device_rgb = PageUsesDeviceRgb(page_oid, &objs);
    if (page_uses_device_rgb) {
      // Never re-emit parsed page objects while an unparsed Form/Pattern/Annot
      // stream still carries DeviceRGB; route the whole page through ICC
      // rasterization instead.
      vectorizable = false;
    }

    // Detect mixed colour spaces among parsed objects before opaque bypass.
    bool has_mixed_spaces = false;
    for (size_t i = 1; i < all_objects.size(); ++i) {
      if (all_objects[i].space != all_objects[0].space) {
        has_mixed_spaces = true;
        break;
      }
    }

    // Helper: strip near-opaque / baked constant alphas from a page's
    // ExtGState objects and inline ExtGState dicts.
    auto strip_baked_page_gstates = [&]() {
      if (gs_it != page_extgstate.end()) {
        for (const auto& [name, oid] : gs_it->second) {
          (void)name;
          Obj* o = by_oid(oid);
          const auto git = gstate_by_oid.find(oid);
          if (o == nullptr || git == gstate_by_oid.end()) {
            continue;
          }
          if (git->second.has_ca && git->second.ca < 1.0) {
            o->dict = StripDictEntry(std::move(o->dict), "/ca");
          }
          if (git->second.has_CA && git->second.CA < 1.0) {
            o->dict = StripDictEntry(std::move(o->dict), "/CA");
          }
        }
      }
      if (Obj* cur_page = by_oid(page_oid)) {
        cur_page->dict =
            StripInlineExtGState(std::move(cur_page->dict), /*scrub=*/false);
        // Also handle indirect `/Resources` and indirect `/ExtGState` maps.
        size_t r_vs = 0, r_ve = 0;
        if (FindTopLevelDictValue(cur_page->dict, "/Resources", &r_vs, &r_ve)) {
          const int res_oid =
              ParseRefToken(cur_page->dict.substr(r_vs, r_ve - r_vs));
          if (res_oid >= 0) {
            if (Obj* robj = by_oid(res_oid)) {
              robj->dict =
                  StripInlineExtGState(std::move(robj->dict), /*scrub=*/false);
              size_t g_vs = 0, g_ve = 0;
              if (FindTopLevelDictValue(robj->dict, "/ExtGState", &g_vs,
                                        &g_ve)) {
                const int map_oid =
                    ParseRefToken(robj->dict.substr(g_vs, g_ve - g_vs));
                if (map_oid >= 0) {
                  if (Obj* mobj = by_oid(map_oid)) {
                    mobj->dict = StripExtGStateMapDict(std::move(mobj->dict),
                                                       /*scrub=*/false);
                  }
                }
              }
            }
          } else {
            const std::string_view rval =
                std::string_view(cur_page->dict).substr(r_vs, r_ve - r_vs);
            size_t g_vs = 0, g_ve = 0;
            if (FindTopLevelDictValue(rval, "/ExtGState", &g_vs, &g_ve)) {
              const int map_oid = ParseRefToken(rval.substr(g_vs, g_ve - g_vs));
              if (map_oid >= 0) {
                if (Obj* mobj = by_oid(map_oid)) {
                  mobj->dict = StripExtGStateMapDict(std::move(mobj->dict),
                                                     /*scrub=*/false);
                }
              }
            }
          }
        }
      }
    };

    // Opaque page fast-path bypass: keep original content streams, spot colors,
    // overprint flags, images, Form XObjects, text, strokes, shadings, clips,
    // curves, and mixed colour spaces completely untouched when the page has no
    // active transparency (still stripping near-opaque `/ca`/`/CA` that rounded
    // to 255). Pure single-space flat-rect opaque pages still pass through the
    // plane map so face merging (`stitch.pdf`) and quality<100 complexity
    // tiling (`flat_mixed.pdf`) continue to work.
    const bool must_convert_spots =
        (spot_policy == SpotPolicy::kConvertToProcess) &&
        (has_spot || DocumentContainsSpotColor(&objs));
    if (!page_has_transparency && !must_convert_spots &&
        !page_uses_device_rgb && !page_needs_annotation_raster &&
        (!vectorizable || has_shading_image || !shadings.empty() ||
         !text_runs.empty() || has_overprint || has_spot || has_stroke ||
         has_curve || has_mixed_spaces || all_objects.empty())) {
      strip_baked_page_gstates();
      page_rewritten = true;
      record_page();
      continue;
    }

    // WU-10-16: Pre-convert RGB objects/text to exact CMYK before evaluating
    // preserve_nchannel, so one RGB object cannot force a whole page's
    // unrelated opaque spot objects to process CMYK.
    if (spot_policy == SpotPolicy::kPreserve) for (auto& o : all_objects) {
      if (o.space != Space::kRGB) continue;
      const double r = o.color.size() > 0 ? o.color[0] : 0.0;
      const double g = o.color.size() > 1 ? o.color[1] : 0.0;
      const double b = o.color.size() > 2 ? o.color[2] : 0.0;
      std::array<double, 4> cmyk{};
      if (!color_manager.RgbToCmyk(r, g, b, &cmyk)) {
        vectorizable = false;
      } else {
        o.space = Space::kCMYK;
        o.color.assign(cmyk.begin(), cmyk.end());
        o.cmyk = cmyk;
      }
    }
    if (spot_policy == SpotPolicy::kPreserve) for (auto& tr : text_runs) {
      if (tr.space != Space::kRGB) continue;
      const double r = tr.color.size() > 0 ? tr.color[0] : 0.0;
      const double g = tr.color.size() > 1 ? tr.color[1] : 0.0;
      const double b = tr.color.size() > 2 ? tr.color[2] : 0.0;
      std::array<double, 4> cmyk{};
      if (!color_manager.RgbToCmyk(r, g, b, &cmyk)) {
        vectorizable = false;
      } else {
        tr.space = Space::kCMYK;
        tr.color.assign(cmyk.begin(), cmyk.end());
      }
    }

    // Convert spot fills per `spot_policy`. Under `kPreserve`, keep spot
    // objects intact when all objects are CMYK/Gray/Spot so FlattenRegions can
    // composite in N-channel space and emit `/DeviceN` (§WU-12).
    const bool preserve_nchannel = (spot_policy == SpotPolicy::kPreserve && has_spot);
    bool preserve_force_full_raster = false;
    std::vector<bool> preserve_nonsep_skip(all_objects.size(), false);
    std::vector<std::array<double, 4>> preserve_nonsep_bboxes;
    if (spot_policy == SpotPolicy::kPreserve && has_spot) {
      auto paint_bbox = [](const PaintObj& o, std::array<double, 4>* bb) -> bool {
        bool has_pt = false;
        double x0 = 0.0, y0 = 0.0, x1 = 0.0, y1 = 0.0;
        for (const auto& sp : o.subpaths) {
          for (const Pt& p : sp) {
            if (!has_pt) {
              x0 = x1 = p.x; y0 = y1 = p.y; has_pt = true;
            } else {
              x0 = std::min(x0, p.x); y0 = std::min(y0, p.y);
              x1 = std::max(x1, p.x); y1 = std::max(y1, p.y);
            }
          }
        }
        if (!has_pt || x1 <= x0 || y1 <= y0) return false;
        *bb = {x0, y0, x1, y1};
        return true;
      };
      bool has_nonsep = false;
      double bx0 = 0.0, by0 = 0.0, bx1 = 0.0, by1 = 0.0;
      for (size_t i = 0; i < all_objects.size(); ++i) {
        const PaintObj& o = all_objects[i];
        if (o.space != Space::kDeviceN || !IsNonSeparableBlend(o.blend)) continue;
        std::array<double, 4> bb{};
        if (!paint_bbox(o, &bb)) {
          preserve_force_full_raster = true;
          break;
        }
        preserve_nonsep_skip[i] = true;
        if (!has_nonsep) {
          bx0 = bb[0]; by0 = bb[1]; bx1 = bb[2]; by1 = bb[3];
          has_nonsep = true;
        } else {
          bx0 = std::min(bx0, bb[0]); by0 = std::min(by0, bb[1]);
          bx1 = std::max(bx1, bb[2]); by1 = std::max(by1, bb[3]);
        }
      }
      for (const auto& tr : text_runs) {
        if (tr.space == Space::kDeviceN && IsNonSeparableBlend(tr.blend)) {
          preserve_force_full_raster = true;
          break;
        }
      }
      if (has_nonsep && !preserve_force_full_raster) {
        // Include every object geometrically overlapping the dirty bbox so the
        // local N-channel raster replaces them instead of double-painting.
        bool changed = true;
        while (changed) {
          changed = false;
          for (size_t i = 0; i < all_objects.size(); ++i) {
            if (preserve_nonsep_skip[i]) continue;
            std::array<double, 4> bb{};
            if (!paint_bbox(all_objects[i], &bb)) continue;
            if (bb[0] < bx1 && bb[2] > bx0 && bb[1] < by1 && bb[3] > by0) {
              preserve_nonsep_skip[i] = true;
              bx0 = std::min(bx0, bb[0]); by0 = std::min(by0, bb[1]);
              bx1 = std::max(bx1, bb[2]); by1 = std::max(by1, bb[3]);
              changed = true;
            }
          }
        }
        // Overlapping text runs cannot be removed from the vector pass
        // independently, so fall back to whole-page N-channel rasterization.
        for (const auto& tr : text_runs) {
          const double asc = tr.font_size;
          double dx0 = 0.0, dx1 = tr.font_size;
          EstimateTextRunXSpan(tr, &dx0, &dx1);
          auto xform = [&](double x, double y) -> Pt {
            return Pt{x * tr.tm[0] + y * tr.tm[2] + tr.tm[4],
                      x * tr.tm[1] + y * tr.tm[3] + tr.tm[5]};
          };
          const Pt c0 = xform(dx0, -asc), c1 = xform(dx1, -asc);
          const Pt c2 = xform(dx0, asc), c3 = xform(dx1, asc);
          const double tx0 = std::min(std::min(c0.x, c1.x), std::min(c2.x, c3.x));
          const double ty0 = std::min(std::min(c0.y, c1.y), std::min(c2.y, c3.y));
          const double tx1 = std::max(std::max(c0.x, c1.x), std::max(c2.x, c3.x));
          const double ty1 = std::max(std::max(c0.y, c1.y), std::max(c2.y, c3.y));
          if (tx0 < bx1 && tx1 > bx0 && ty0 < by1 && ty1 > by0) {
            preserve_force_full_raster = true;
            break;
          }
        }
        if (!has_page_bounds) {
          preserve_force_full_raster = true;
        } else if (!preserve_force_full_raster) {
          const double margin = 0.5;
          bx0 = std::max(static_cast<double>(page_bounds.left), bx0 - margin);
          by0 = std::max(static_cast<double>(page_bounds.bottom), by0 - margin);
          bx1 = std::min(static_cast<double>(page_bounds.right), bx1 + margin);
          by1 = std::min(static_cast<double>(page_bounds.top), by1 + margin);
          if (bx1 > bx0 && by1 > by0) {
            preserve_nonsep_bboxes.push_back({bx0, by0, bx1, by1});
          } else {
            preserve_force_full_raster = true;
          }
        }
      }
      if (preserve_force_full_raster) {
        preserve_nonsep_skip.assign(all_objects.size(), false);
        preserve_nonsep_bboxes.clear();
        vectorizable = false;
      }
    }
    auto convert_spot_text_runs = [&](bool force_all) {
      if (!force_all) {
        std::set<std::string> spot_names;
        bool has_process = false;
        for (const PaintObj& o : all_objects) {
          if (o.space == Space::kDeviceN) {
            spot_names.insert(o.spot_name);
          } else {
            has_process = true;
          }
        }
        for (const auto& tr : text_runs) {
          if (tr.space == Space::kDeviceN) {
            spot_names.insert(tr.spot_name);
          } else {
            has_process = true;
          }
        }
        if (spot_names.empty() || (!has_process && spot_names.size() <= 1)) {
          return;
        }
      }
      for (auto& tr : text_runs) {
        if (tr.space != Space::kDeviceN) {
          continue;
        }
        const double t = tr.color.empty() ? 0.0 : tr.color[0];
        std::vector<double> proc;
        if (EvalSpotToProcess(tr.sep_fn_oid, tr.alt_space, tr.tint_c0,
                              tr.tint_c1, tr.tint_n, t, &objs, &proc)) {
          tr.space = tr.alt_space;
          tr.color = std::move(proc);
          tr.spot_name.clear();
          tr.cs_res_name.clear();
        } else {
          vectorizable = false;
        }
      }
    };
    if (spot_policy == SpotPolicy::kConvertToProcess) {
      if (!ConvertMixedSpots(&all_objects, &objs, /*force_all=*/true)) vectorizable = false;
      convert_spot_text_runs(/*force_all=*/true);
    } else if (!preserve_nchannel) {
      if (!ConvertMixedSpots(&all_objects, &objs, /*force_all=*/false)) vectorizable = false;
      convert_spot_text_runs(/*force_all=*/false);
    }

    // Coarse complexity detection (§6.3, §6.9 path B step 4). Mark grid cells
    // covered by transparent path fills (alpha region, code 1) and smooth
    // shadings (code 100); cells above the complexity threshold are "complex"
    // (rasterized), the rest are "simple" (vector-preserved through the plane
    // map, §6.25). At best quality — the callas high-resolution preset,
    // quality = 100 — complex regions are disabled (§6.20), so nothing exceeds
    // the threshold and every vectorizable region stays vector.
    constexpr uint32_t kMaxGridCellsBytes = 4194304;  // §6.5 session+0x50
    // §6.20 quality → cell threshold: percent = q/100; q<50 → 5q;
    // 50–75 → 250+10(q−50); 75–99.9 → 500+20(q−75); ≥99.9 → off (0xFFFF).
    // The callas high-resolution preset uses quality 100 (off).
    const double kTransparencyQuality = transparency_quality;
    const auto threshold_from_quality = [](double q) -> uint16_t {
      if (q >= 99.9) return 0xFFFF;
      if (q < 50.0) return static_cast<uint16_t>(5.0 * q);
      if (q < 75.0) return static_cast<uint16_t>(250.0 + 10.0 * (q - 50.0));
      return static_cast<uint16_t>(500.0 + 20.0 * (q - 75.0));
    };
    const uint16_t kComplexityThreshold =
        threshold_from_quality(kTransparencyQuality);
    GridHash2D grid;
    bool has_complex_regions = false;
    if (has_page_bounds) {
      grid.Init(page_bounds, /*a=*/2.0, kMaxGridCellsBytes);
      grid.SetThreshold(kComplexityThreshold);
      // §6.3/§6.35: phase 0/1 marks the leaf (alpha region 1, smooth shade
      // 100); phase 2 draws the leaf's outline under its clip mask, adding
      // scanline-crossing counts — complex outlines (text, curves, overlapping
      // paths) accumulate values past 100, the scale of the quality-derived
      // threshold (0..~998, §6.20).
      std::vector<GridLeaf> leaves;
      // Mode 0 (`alphaRegDrawBlendModeCB`): AVHash2D::mark fills *every*
      // leaf's path with code 1 — no transparency filter (§6.3).
      for (const PaintObj& o : all_objects) {
        GridLeaf leaf;
        leaf.outline = o.subpaths_f;
        leaf.clips = o.clips;
        leaf.mark_kind = GridHash2D::MarkKind::kAlphaRegion;
        leaves.push_back(std::move(leaf));
      }
      for (const auto& u : shading_leaves) {
        Rect sb;
        bool has_bbox = false;
        if (!ShadingBounds(page, &objs, u.name, &sb, &has_bbox)) {
          continue;
        }
        GridLeaf leaf;
        leaf.mark_kind = GridHash2D::MarkKind::kSmoothShade;
        // Smooth-shade callback code: the drawn colour code 100/25 writes
        // 100; code 1 writes 25 (§6.3). Axial/radial smooth shadings draw
        // with code 100.
        leaf.shade_code = 100;
        leaf.clips = u.clips;
        // ISO 32000-1 §8.7.4.3: `sh` paints the current clipping region (the
        // page box when no clip is open) intersected with the shading's /BBox
        // when present. The leaf outline is that painted region's boundary.
        if (has_bbox) {
          leaf.clips.push_back(ClipLayer{RectSdkPath(sb), false});
        }
        if (!u.clips.empty()) {
          for (const auto& layer : u.clips) {
            leaf.outline.insert(leaf.outline.end(), layer.subpaths.begin(),
                                layer.subpaths.end());
          }
        } else {
          leaf.outline = RectSdkPath(page_bounds);
        }
        if (has_bbox) {
          for (const auto& sp : RectSdkPath(sb)) {
            leaf.outline.push_back(sp);
          }
        }
        leaves.push_back(std::move(leaf));
      }
      has_complex_regions = ComputeComplexityGrid(&grid, leaves) > 0;
    }

    std::string page_error;
    // Native PDF/X-1a rasterization: DeviceN/spot when preserving spots,
    // otherwise DeviceCMYK via Ghostscript pamcmyk32.
    auto rasterize_native = [&](const double* bbox_ptr) -> std::string {
      if (!has_page_bounds) return "";
      std::string op;
      if (spot_policy == SpotPolicy::kPreserve && has_spot) {
        std::string err;
        op = RasterizeSpotNChannelNative(
            *eff_pdf, static_cast<int>(page_idx), page_oid, &objs, bbox_ptr,
            dpi, effective_icc_path, page_bounds, name_to_cs, &page_devicen_cache,
            &page_devicen_oid_cache, &color_manager, &err);
        if (op.empty()) {
          page_error = !err.empty()
                           ? err
                           : "Spot-preserving N-channel rasterization failed; refusing CMYK fallback under preserve policy";
          return "";
        }
        return op;
      }
      page = by_oid(page_oid);
      op = RasterizeCmykNative(*eff_pdf, static_cast<int>(page_idx), page,
                               &objs, bbox_ptr, dpi, effective_icc_path, page_bounds);
      return op;
    };

    // Embedded tile-manager path (§6.10–§6.11): when explicitly selected,
    // compute the tile list (regular grid or adaptive complexity run) and emit
    // one clipped raster tile per tile in the page's colour model.  Mode 0
    // (default) never enters here, so the normal single-pass vector path is
    // unchanged.
    if (tiling.mode != TilingMode::kNone && page_has_transparency &&
        !content_objs.empty() && has_page_bounds) {
      TileManager manager(page_bounds, tiling);
      if (tiling.mode == TilingMode::kRegularGrid) {
        manager.ComputeTileBoundaries();
      } else if (tiling.mode == TilingMode::kAdaptive) {
        manager.AdaptiveTilePage(&grid, /*has_alpha_group=*/true, &page_bounds,
                                 tiling.adaptive_threshold);
      }
      std::string ops;
      bool tile_ok = manager.GetNumberOfTiles() > 0;
      if (tile_ok) {
        for (const Rect& t : manager.GetTiles()) {
          page = by_oid(page_oid);
          const double bbox[4] = {t.left, t.bottom, t.right, t.top};
          const std::string op = rasterize_native(bbox);
          if (!page_error.empty()) return fail_report(page_error);
          if (op.empty()) {
            tile_ok = false;
            break;
          }
          ops += op;
        }
        page = by_oid(page_oid);
        refresh_content_objs();
      }
      if (tile_ok) {
        page_rewritten = true;
        Obj* first = content_objs.front();
        SetContentStream(first, ops);
        if (Obj* cur_page = by_oid(page_oid)) {
          ResetPageResourcesToRasterImages(cur_page, ops);
        }
        for (size_t k = 1; k < content_objs.size(); ++k) {
          content_objs[k]->raw_stream.clear();
          content_objs[k]->filters.clear();
          content_objs[k]->dict =
              SetFilter(content_objs[k]->dict, /*flate=*/false);
          content_objs[k]->dict = SetLength(content_objs[k]->dict, 0);
        }
        strip_page_annotations(baked_annotation_entries);
        strip_baked_page_gstates();
        record_page();
        continue;
      }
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
    // A page that also carries a shading is routed to the rasterizer instead:
    // a transparent fill over a smooth shading is not a constant colour, so it
    // cannot be re-emitted as a flat face.
    // PDF/X-1a: forbid emitting DeviceRGB (rg/RG) from the vector plane-map
    // path; route those pages to DeviceCMYK rasterization.
    const bool rgb_blocked_for_x1a =
        std::any_of(all_objects.begin(), all_objects.end(),
                    [](const PaintObj& o) { return o.space == Space::kRGB; }) ||
        std::any_of(text_runs.begin(), text_runs.end(),
                    [](const InterpResult::TextRun& tr) {
                      return tr.space == Space::kRGB;
                    });
    if (vectorizable && !rgb_blocked_for_x1a && !all_objects.empty() &&
        !preserve_force_full_raster && shadings.empty() && !content_objs.empty()) {
      std::vector<PaintObj> plane_objects;
      const std::vector<PaintObj>* plane_objects_ptr = &all_objects;
      if (std::any_of(preserve_nonsep_skip.begin(), preserve_nonsep_skip.end(),
                      [](bool v) { return v; })) {
        for (size_t i = 0; i < all_objects.size(); ++i) {
          if (!preserve_nonsep_skip[i]) plane_objects.push_back(all_objects[i]);
        }
        plane_objects_ptr = &plane_objects;
      }
      const std::vector<Region> regions =
          FlattenRegions(*plane_objects_ptr, /*preserve_spots=*/preserve_nchannel);
      if (!regions.empty()) {
        std::string vec =
            preserve_nchannel
                ? WriteVectorWithResources(regions, page_oid, &objs, name_to_cs,
                                           &color_manager, &page_error)
                : WriteVector(regions, page_oid, &objs);
        if (!page_error.empty()) return fail_report(page_error);
        page = by_oid(page_oid);
        refresh_content_objs();
        bool plane_ok = !vec.empty();
        if (plane_ok && has_path_fill && !text_runs.empty()) {
          // Z-order guard (WU-10): emitting all text runs after WriteVector
          // is only valid when no later PaintObj overlaps any text run's bbox.
          // Also guard against single-channel non-separable blends (PF-03).
          const bool pre_regions_have_cmyk = std::any_of(
              regions.begin(), regions.end(), [](const Region& rg) {
                return rg.space == Space::kCMYK || rg.is_nchannel;
              });
          for (const auto& tr : text_runs) {
            const bool tr_nonsep = IsNonSeparableBlend(tr.blend);
            const bool tr_promoted_to_cmyk =
                (tr.space == Space::kGray && pre_regions_have_cmyk);
            if (tr_nonsep && !tr_promoted_to_cmyk &&
                (tr.space == Space::kGray || tr.space == Space::kDeviceN)) {
              plane_ok = false;
              break;
            }
            const bool tr_has_unsupported_mode =
                (tr.text_rendering_mode == 1 || tr.text_rendering_mode == 2 ||
                 tr.text_rendering_mode == 3 || tr.text_rendering_mode == 5 ||
                 tr.text_rendering_mode == 6 || tr.text_rendering_mode == 7);
            const bool tr_has_overprint =
                (tr.fill_overprint || tr.stroke_overprint);
            if (tr_has_unsupported_mode || tr_has_overprint ||
                tr.word_space != 0.0 || tr.char_space != 0.0) {
              // The 7 Tr clip-fill plane-map emitter cannot preserve text
              // stroke geometry, invisible/clip-only modes, spacing, overprint
              // or knockout; fail closed to the raster path.
              plane_ok = false;
              break;
            }
            const double asc = tr.font_size;
            double dx0 = 0.0, dx1 = tr.font_size;
            EstimateTextRunXSpan(tr, &dx0, &dx1);
            auto xform = [&](double x, double y) -> Pt {
              return Pt{x * tr.tm[0] + y * tr.tm[2] + tr.tm[4],
                        x * tr.tm[1] + y * tr.tm[3] + tr.tm[5]};
            };
            const Pt c0 = xform(dx0, -asc);
            const Pt c1 = xform(dx1, -asc);
            const Pt c2 = xform(dx0, asc);
            const Pt c3 = xform(dx1, asc);
            const double tx0 = std::min(std::min(c0.x, c1.x), std::min(c2.x, c3.x));
            const double ty0 = std::min(std::min(c0.y, c1.y), std::min(c2.y, c3.y));
            const double tx1 = std::max(std::max(c0.x, c1.x), std::max(c2.x, c3.x));
            const double ty1 = std::max(std::max(c0.y, c1.y), std::max(c2.y, c3.y));
            for (const PaintObj& po : all_objects) {
              if (po.z_order <= tr.z_order) continue;
              double ox0 = 0.0, oy0 = 0.0, ox1 = 0.0, oy1 = 0.0;
              bool has_pt = false;
              for (const auto& sp : po.subpaths) {
                for (const Pt& p : sp) {
                  if (!has_pt) {
                    ox0 = ox1 = p.x;
                    oy0 = oy1 = p.y;
                    has_pt = true;
                  } else {
                    ox0 = std::min(ox0, p.x);
                    oy0 = std::min(oy0, p.y);
                    ox1 = std::max(ox1, p.x);
                    oy1 = std::max(oy1, p.y);
                  }
                }
              }
              if (has_pt && ox0 < tx1 && ox1 > tx0 && oy0 < ty1 && oy1 > ty0) {
                plane_ok = false;
                break;
              }
            }
            if (!plane_ok) break;
          }
        }
        if (plane_ok && has_path_fill && !text_runs.empty()) {
          // FU-01 (High 4 hardened): Multi-region exact glyph-clip fill.
          // Handles `is_nchannel` region colours, `DeviceGray` text over CMYK
          // backdrops, actual `tr.blend`, and resource key (`tr.cs_res_name`)
          // for spot text.
          auto composite_text_over = [&](const std::vector<double>& bg,
                                         const std::vector<double>& fg,
                                         Space eff_space, double alpha,
                                         Blend blend) {
            std::vector<double> res = bg;
            const bool subtractive =
                (eff_space == Space::kCMYK || eff_space == Space::kDeviceN);
            if (IsNonSeparableBlend(blend) && res.size() >= 3) {
              const double src[4] = {
                  fg.size() > 0 ? fg[0] : 0.0,
                  fg.size() > 1 ? fg[1] : 0.0,
                  fg.size() > 2 ? fg[2] : 0.0,
                  fg.size() > 3 ? fg[3] : 0.0,
              };
              CompositeNonSeparableColor(res.data(), src, res.size(), alpha,
                                         blend, eff_space == Space::kCMYK);
              return res;
            }
            for (size_t i = 0; i < res.size(); ++i) {
              const double cb = bg[i];
              const double cs = i < fg.size() ? fg[i] : 0.0;
              const double b =
                  subtractive
                      ? (1.0 - BlendChannel(1.0 - cb, 1.0 - cs, blend))
                      : BlendChannel(cb, cs, blend);
              res[i] = (1.0 - alpha) * cb + alpha * b;
            }
            return res;
          };
          const bool regions_have_cmyk = std::any_of(
              regions.begin(), regions.end(), [](const Region& rg) {
                return rg.space == Space::kCMYK || rg.is_nchannel;
              });
          // Index spot definitions for text over process/n-channel backdrops.
          // A semi-transparent spot text over CMYK must composite BOTH the
          // process backdrop and the spot tint (ISO 32000-1 §11.3.4 /
          // §11.7.4.2); emitting only the spot channel knocks out the CMYK.
          std::map<std::string, ColorSpaceInfo> text_cs_by_spot;
          for (const auto& [rname, info] : name_to_cs) {
            (void)rname;
            if (info.space == Space::kDeviceN && !info.spot_name.empty()) {
              text_cs_by_spot[info.spot_name] = info;
              text_cs_by_spot[UnescapePdfName(info.spot_name)] = info;
            }
            if (info.space == Space::kDeviceN && info.is_devicen) {
              for (const auto& [sn, cinfo] : info.spot_colorants) {
                text_cs_by_spot[sn] = cinfo;
              }
            }
          }
          std::map<std::string, std::string> text_devicen_cache;
          for (const auto& tr : text_runs) {
            Space eff_space = tr.space;
            std::vector<double> eff_fg = tr.color;
            if (tr.space == Space::kGray && regions_have_cmyk) {
              // Promote DeviceGray text (1=white, 0=black) into K-only CMYK
              // so it composites accurately over CMYK/n-channel regions.
              const double gv = tr.color.empty() ? 0.0 : tr.color[0];
              eff_space = Space::kCMYK;
              eff_fg = {0.0, 0.0, 0.0, 1.0 - gv};
            }
            const std::string eff_spot_ref =
                !tr.cs_res_name.empty() ? EscapePdfName(tr.cs_res_name)
                                        : tr.spot_name;
            const double asc = tr.font_size;
            double dx0 = 0.0, dx1 = tr.font_size;
            EstimateTextRunXSpan(tr, &dx0, &dx1);
            auto xform = [&](double lx, double ly) -> Pt {
              return Pt{lx * tr.tm[0] + ly * tr.tm[2] + tr.tm[4],
                        lx * tr.tm[1] + ly * tr.tm[3] + tr.tm[5]};
            };
            const Pt c[4] = {xform(dx0, -asc), xform(dx1, -asc),
                             xform(dx1, asc), xform(dx0, asc)};
            double x0 = c[0].x, x1 = c[0].x, y0 = c[0].y, y1 = c[0].y;
            for (int i = 1; i < 4; ++i) {
              x0 = std::min(x0, c[i].x);
              x1 = std::max(x1, c[i].x);
              y0 = std::min(y0, c[i].y);
              y1 = std::max(y1, c[i].y);
            }
            const std::vector<double> white_bg =
                eff_space == Space::kCMYK
                    ? std::vector<double>{0.0, 0.0, 0.0, 0.0}
                    : (eff_space == Space::kDeviceN
                           ? std::vector<double>{0.0}
                           : (eff_space == Space::kGray
                                  ? std::vector<double>{1.0}
                                  : std::vector<double>{1.0, 1.0, 1.0}));
            vec += "q ";
            if (!tr.clips.empty()) {
              vec += EmitClipLayers(tr.clips);
            }
            vec += "BT /" + tr.font_name + " " + Fmt(tr.font_size) +
                   " Tf 7 Tr " + Fmt(tr.tm[0]) + " " + Fmt(tr.tm[1]) + " " +
                   Fmt(tr.tm[2]) + " " + Fmt(tr.tm[3]) + " " +
                   Fmt(tr.tm[4]) + " " + Fmt(tr.tm[5]) + " Tm ";
            if (!tr.raw_show.empty()) {
              vec += tr.raw_show + " TJ";
            } else if (tr.hex_glyphs) {
              vec += GlyphHexString(tr.glyphs) + " Tj";
            } else {
              vec += GlyphString(tr.glyphs) + " Tj";
            }
            vec += " ET\n";
            // Base fill over white for parts outside every Region.
            vec += EmitColor(eff_space,
                             composite_text_over(white_bg, eff_fg, eff_space,
                                                 tr.alpha, tr.blend),
                             eff_spot_ref) +
                   "\n";
            vec += Fmt(x0) + " " + Fmt(y0) + " " + Fmt(x1 - x0) + " " +
                   Fmt(y1 - y0) + " re f\n";
            // Individual exact fill for every overlapping atomic Region.
            for (const Region& rg : regions) {
              if (rg.subpaths.empty()) continue;
              double rx0 = 0.0, ry0 = 0.0, rx1 = 0.0, ry1 = 0.0;
              bool has_pt = false;
              for (const auto& sp : rg.subpaths) {
                for (const Pt& p : sp) {
                  if (!has_pt) {
                    rx0 = rx1 = p.x;
                    ry0 = ry1 = p.y;
                    has_pt = true;
                  } else {
                    rx0 = std::min(rx0, p.x);
                    ry0 = std::min(ry0, p.y);
                    rx1 = std::max(rx1, p.x);
                    ry1 = std::max(ry1, p.y);
                  }
                }
              }
              if (!has_pt || rx1 < x0 || rx0 > x1 || ry1 < y0 || ry0 > y1) {
                continue;
              }
              if (eff_space == Space::kDeviceN) {
                // Semi-transparent /DeviceN text over a process or n-channel
                // backdrop: emit an equivalent N-channel colour preserving the
                // process backdrop attenuated by (1 - alpha) and the text spot
                // tint. Complex multi-spot backgrounds are delegated to the
                // rasterizer rather than silently knocking out process ink.
                const std::string text_spot_unesc =
                    UnescapePdfName(tr.spot_name);
                if (tr.spot_name.empty() ||
                    tr.blend != Blend::kNormal) {
                  plane_ok = false;
                  break;
                }
                std::array<double, 4> bg_cmyk = {0.0, 0.0, 0.0, 0.0};
                std::map<std::string, double> bg_spots;
                bool bg_ok = true;
                if (rg.is_nchannel) {
                  bg_cmyk = rg.cmyk;
                  for (const auto& [sn, val] : rg.spot_tints) {
                    const std::string un = UnescapePdfName(sn);
                    if (un.empty() || un == "None") continue;
                    if (val > 1e-9 && un != text_spot_unesc) {
                      bg_ok = false;
                      break;
                    }
                    if (un == text_spot_unesc) bg_spots[un] = val;
                  }
                } else if (rg.space == Space::kDeviceN) {
                  if (rg.spot_name.empty() ||
                      UnescapePdfName(rg.spot_name) != text_spot_unesc) {
                    bg_ok = false;
                  } else {
                    bg_spots[text_spot_unesc] =
                        rg.color.empty() ? 0.0 : rg.color[0];
                  }
                } else if (rg.space == Space::kCMYK) {
                  for (size_t k = 0; k < 4 && k < rg.color.size(); ++k) {
                    bg_cmyk[k] = rg.color[k];
                  }
                } else if (rg.space == Space::kGray) {
                  const double gv = rg.color.empty() ? 0.0 : rg.color[0];
                  bg_cmyk[3] = 1.0 - gv;
                } else {
                  bg_ok = false;
                }
                if (!bg_ok) {
                  plane_ok = false;
                  break;
                }
                const double alpha = tr.alpha;
                std::array<double, 4> out_cmyk{};
                for (size_t k = 0; k < 4; ++k) {
                  out_cmyk[k] = (1.0 - alpha) * bg_cmyk[k];
                }
                const double src_spot =
                    tr.color.empty() ? 0.0 : tr.color[0];
                const auto bsit = bg_spots.find(text_spot_unesc);
                const double bg_spot =
                    (bsit != bg_spots.end()) ? bsit->second : 0.0;
                const double out_spot =
                    (1.0 - alpha) * bg_spot + alpha * src_spot;
                const std::vector<std::string> spots{tr.spot_name};
                const std::string dn_name = RegisterDeviceNColorSpace(
                    page_oid, &objs, spots, text_cs_by_spot,
                    &text_devicen_cache, /*has_process=*/true, nullptr,
                    nullptr, &color_manager, &page_error);
                if (dn_name.empty()) {
                  page_error.clear();
                  plane_ok = false;
                  break;
                }
                vec += "/" + dn_name + " cs\n";
                vec += Fmt(out_cmyk[0]) + " " + Fmt(out_cmyk[1]) + " " +
                       Fmt(out_cmyk[2]) + " " + Fmt(out_cmyk[3]) + " " +
                       Fmt(out_spot) + " scn\n";
              } else {
                std::vector<double> rg_bg;
                if (rg.is_nchannel) {
                  if (eff_space == Space::kCMYK) {
                    rg_bg.assign(rg.cmyk.begin(), rg.cmyk.end());
                  } else {
                    continue;
                  }
                } else {
                  if (rg.space != eff_space) continue;
                  rg_bg = rg.color;
                }
                vec += EmitColor(eff_space,
                                 composite_text_over(rg_bg, eff_fg, eff_space,
                                                     tr.alpha, tr.blend),
                                 eff_spot_ref) +
                       "\n";
              }
              for (const auto& poly : rg.subpaths) {
                if (poly.size() < 3) continue;
                vec += Fmt(poly[0].x) + " " + Fmt(poly[0].y) + " m\n";
                for (size_t i = 1; i < poly.size(); ++i) {
                  vec += Fmt(poly[i].x) + " " + Fmt(poly[i].y) + " l\n";
                }
                vec += "h\n";
              }
              vec += "f\n";
            }
            vec += "Q\n";
          }
          // RegisterDeviceNColorSpace (called for semi-transparent spot text
          // over CMYK/n-channel regions) appends objects and can reallocate
          // `objs`; refresh cached content-stream pointers before they are used.
          page = by_oid(page_oid);
          refresh_content_objs();
        }
        // WU-10.1-12: local N-channel raster for non-separable blend spot
        // objects (and any objects overlapping their dirty bbox). Unrelated
        // opaque spot objects outside the bbox remain vector.
        if (plane_ok && !preserve_nonsep_bboxes.empty()) {
          for (const auto& bb : preserve_nonsep_bboxes) {
            page = by_oid(page_oid);
            const double bbox[4] = {bb[0], bb[1], bb[2], bb[3]};
            const std::string op = rasterize_native(bbox);
            if (!page_error.empty() || op.empty()) {
              plane_ok = false;
              break;
            }
            vec += op;
            if (!vec.empty() && vec.back() != '\n') vec += '\n';
          }
          page = by_oid(page_oid);
          refresh_content_objs();
        }
        // Complex regions (§6.2.2 getNextTile, §2.4 path B step 8): enumerate
        // the complex tiles (cells above the quality threshold) and rasterize
        // each tile's page rectangle over the vector output.  A failed tile
        // rasterization (empty op) must never be silently dropped: the whole
        // plane-map result is abandoned and the page falls through to the
        // honest full-page fallback (or fails with pages_failed when no
        // renderer exists).
        if (has_complex_regions) {
          std::vector<Rect> tiles;
          Rect tile;
          int tile_cells = 0;
          while (grid.GetNextTile(&tile, &tile_cells, 0xFFFFFFFFu)) {
            tiles.push_back(tile);
          }
          for (const Rect& t : tiles) {
            page = by_oid(page_oid);
            const double bbox[4] = {t.left, t.bottom, t.right, t.top};
            const std::string op = rasterize_native(bbox);
            if (!page_error.empty()) return fail_report(page_error);
            if (op.empty()) {
              plane_ok = false;
              break;
            }
            vec += op;
          }
          page = by_oid(page_oid);
          refresh_content_objs();
        }
        if (!plane_ok) {
          // Fall through to the full-page fallback below; do not mutate the
          // content stream with a partial tile result.
        } else {
        page_rewritten = true;
        refresh_content_objs();
        Obj* first = content_objs.front();
        SetContentStream(first, vec);
        for (size_t k = 1; k < content_objs.size(); ++k) {
          content_objs[k]->raw_stream.clear();
          content_objs[k]->filters.clear();
          content_objs[k]->dict =
              SetFilter(content_objs[k]->dict, /*flate=*/false);
          content_objs[k]->dict = SetLength(content_objs[k]->dict, 0);
        }
        strip_baked_page_gstates();
        record_page();
        continue;
        }
      }
    }

    // WU-09 (Approx 1 broadened): Dirty-bbox partial rasterization for pages
    // combining bounded transparent XObjects (`Do`) with disjoint opaque
    // vector text and disjoint opaque fills/strokes (e.g. pdf-gen pages with
    // table borders, underlines, or background frames outside the dirty box).
    if (has_shading_image && has_bounds && has_page_bounds &&
        !page_uses_device_rgb && !page_needs_annotation_raster &&
        !text_runs.empty() && !has_text_stroke && shadings.empty() &&
        !group_has_iso_or_knockout(page->dict) &&
        !content_objs.empty()) {
      const double margin = 2.0;
      const double dbx0 =
          std::max(static_cast<double>(page_bounds.left), bx0 - margin);
      const double dby0 =
          std::max(static_cast<double>(page_bounds.bottom), by0 - margin);
      const double dbx1 =
          std::min(static_cast<double>(page_bounds.right), bx1 + margin);
      const double dby1 =
          std::min(static_cast<double>(page_bounds.top), by1 + margin);
      const double page_area = (page_bounds.right - page_bounds.left) *
                               (page_bounds.top - page_bounds.bottom);
      const double dirty_area =
          std::max(0.0, dbx1 - dbx0) * std::max(0.0, dby1 - dby0);
      bool all_text_clean = page_area > 0.0 && dirty_area > 0.0 &&
                            dirty_area <= page_area * 0.75;
      // Ensure any vector fills/strokes on the page are opaque and disjoint
      // from the dirty bbox so they can be re-emitted cleanly as vectors.
      if (all_text_clean) {
        for (const PaintObj& po : all_objects) {
          if ((po.alpha < 1.0 && !RoundsToOpaque(po.alpha)) ||
              po.blend != Blend::kNormal) {
            all_text_clean = false;
            break;
          }
          if (po.space == Space::kRGB) {
            all_text_clean = false;
            break;
          }
          double ox0 = 0.0, oy0 = 0.0, ox1 = 0.0, oy1 = 0.0;
          bool has_pt = false;
          for (const auto& sp : po.subpaths) {
            for (const Pt& p : sp) {
              if (!has_pt) {
                ox0 = ox1 = p.x;
                oy0 = oy1 = p.y;
                has_pt = true;
              } else {
                ox0 = std::min(ox0, p.x);
                oy0 = std::min(oy0, p.y);
                ox1 = std::max(ox1, p.x);
                oy1 = std::max(oy1, p.y);
              }
            }
          }
          if (has_pt && ox0 < dbx1 && ox1 > dbx0 && oy0 < dby1 && oy1 > dby0) {
            all_text_clean = false;
            break;
          }
        }
      }
      if (all_text_clean) {
        for (const auto& tr : text_runs) {
          if (tr.alpha < 1.0 && !RoundsToOpaque(tr.alpha)) {
            all_text_clean = false;
            break;
          }
          if (tr.space == Space::kRGB) {
            all_text_clean = false;
            break;
          }
          if (spot_policy == SpotPolicy::kConvertToProcess &&
              tr.space == Space::kDeviceN) {
            all_text_clean = false;
            break;
          }
          const double asc = tr.font_size;
          double dx0 = 0.0, dx1 = tr.font_size;
          EstimateTextRunXSpan(tr, &dx0, &dx1);
          auto xform = [&](double x, double y) -> Pt {
            return Pt{x * tr.tm[0] + y * tr.tm[2] + tr.tm[4],
                      x * tr.tm[1] + y * tr.tm[3] + tr.tm[5]};
          };
          const Pt c0 = xform(dx0, -asc);
          const Pt c1 = xform(dx1, -asc);
          const Pt c2 = xform(dx0, asc);
          const Pt c3 = xform(dx1, asc);
          const double tx0 = std::min(std::min(c0.x, c1.x), std::min(c2.x, c3.x));
          const double ty0 = std::min(std::min(c0.y, c1.y), std::min(c2.y, c3.y));
          const double tx1 = std::max(std::max(c0.x, c1.x), std::max(c2.x, c3.x));
          const double ty1 = std::max(std::max(c0.y, c1.y), std::max(c2.y, c3.y));
          if (tx0 < dbx1 && tx1 > dbx0 && ty0 < dby1 && ty1 > dby0) {
            all_text_clean = false;
            break;
          }
        }
      }
      if (all_text_clean) {
        // Synchronize raster /CropBox margin with clip_bleed_pt so inflated
        // clip polygons never fall outside the rendered raster.
        const double crop_x0 =
            std::max(static_cast<double>(page_bounds.left),
                     std::floor(dbx0 - clip_bleed_pt));
        const double crop_y0 =
            std::max(static_cast<double>(page_bounds.bottom),
                     std::floor(dby0 - clip_bleed_pt));
        const double crop_x1 =
            std::min(static_cast<double>(page_bounds.right),
                     std::ceil(dbx1 + clip_bleed_pt));
        const double crop_y1 =
            std::min(static_cast<double>(page_bounds.top),
                     std::ceil(dby1 + clip_bleed_pt));
        const double dirty_bbox[4] = {crop_x0, crop_y0, crop_x1, crop_y1};
        const std::string raster_op = rasterize_native(dirty_bbox);
        if (!page_error.empty()) return fail_report(page_error);
        page = by_oid(page_oid);
        refresh_content_objs();
        if (!raster_op.empty()) {
          // FU-09: Wrap partial raster with exact `W n` clip polygon mask
          // when active clip paths cover the dirty XObject draw.
          // FU-09 (High 2 fixed): only wrap the combined dirty raster in a
          // clip mask when EVERY dirty XObject draw was clipped.
          std::string out_stream;
          if (!dirty_clip_polys.empty() && !has_unclipped_dirty_xobj) {
            const auto clip_polys =
                (clip_bleed_pt > 0.0)
                    ? InflatePolygonsMiterLimited(dirty_clip_polys,
                                                  clip_bleed_pt)
                    : dirty_clip_polys;
            out_stream += "q\n";
            for (const auto& poly : clip_polys) {
              if (poly.size() < 3) continue;
              out_stream += Fmt(poly[0].x) + " " + Fmt(poly[0].y) + " m\n";
              for (size_t i = 1; i < poly.size(); ++i) {
                out_stream += Fmt(poly[i].x) + " " + Fmt(poly[i].y) + " l\n";
              }
              out_stream += "h\n";
            }
            out_stream += "W n\n" + raster_op;
            if (!out_stream.empty() && out_stream.back() != '\n') {
              out_stream += '\n';
            }
            out_stream += "Q\n";
          } else {
            out_stream = raster_op;
            if (!out_stream.empty() && out_stream.back() != '\n') {
              out_stream += '\n';
            }
          }
          // PF-01 & PF-02: Merge-emit all_objects and text_runs in exact
          // z_order while restoring each item's flattened ClipLayer stack.
          std::string op_gs0_name;
          std::string op_gs1_name;
          std::map<std::string, std::string> op_gs_cache;
          auto get_text_op_gs =
              [&](bool fill_op, bool stroke_op, int opm) -> std::string {
            const bool opm1 = opm == 1;
            const std::string key =
                std::string("PF_OP_f") + (fill_op ? "1" : "0") + "_s" +
                (stroke_op ? "1" : "0") + "_m" + (opm1 ? "1" : "0");
            const auto cit = op_gs_cache.find(key);
            if (cit != op_gs_cache.end()) return cit->second;
            const std::string dict =
                std::string("<< /Type /ExtGState /op ") +
                (fill_op ? "true" : "false") + " /OP " +
                (stroke_op ? "true" : "false") + " /OPM " +
                (opm1 ? "1" : "0") + " >>";
            const std::string name = AddPageExtGStateEntry(
                page_oid, &objs, opm1 ? "PF_OP1" : "PF_OP0", dict);
            if (!name.empty()) op_gs_cache[key] = name;
            return name;
          };
          size_t oi = 0;
          size_t ti = 0;
          while (oi < all_objects.size() || ti < text_runs.size()) {
            const bool emit_obj =
                oi < all_objects.size() &&
                (ti >= text_runs.size() ||
                 all_objects[oi].z_order <= text_runs[ti].z_order);
            if (emit_obj) {
              const PaintObj& po = all_objects[oi++];
              if (po.subpaths.empty()) continue;
              const std::string sp_name =
                  !po.cs_res_name.empty() ? EscapePdfName(po.cs_res_name)
                                          : po.spot_name;
              const bool has_clip = !po.clips.empty();
              const bool needs_gs = po.overprint;
              const bool needs_q = has_clip || needs_gs;
              if (needs_q) {
                out_stream += "q\n";
                if (has_clip) {
                  out_stream += EmitClipLayers(po.clips);
                }
                if (po.overprint) {
                  const bool opm1 = po.overprint_mode == 1;
                  std::string& gs_name = opm1 ? op_gs1_name : op_gs0_name;
                  if (gs_name.empty()) {
                    gs_name = AddPageExtGStateEntry(
                        page_oid, &objs, opm1 ? "PF_OP1" : "PF_OP0",
                        opm1
                            ? "<< /Type /ExtGState /op true /OP true /OPM 1 >>"
                            : "<< /Type /ExtGState /op true /OP true /OPM 0 >>");
                  }
                  if (!gs_name.empty()) {
                    out_stream += "/" + gs_name + " gs\n";
                  }
                }
              }
              out_stream += EmitColor(po.space, po.color, sp_name) + "\n";
              for (const auto& sp : po.subpaths) {
                if (sp.size() < 3) continue;
                out_stream += Fmt(sp[0].x) + " " + Fmt(sp[0].y) + " m\n";
                for (size_t i = 1; i < sp.size(); ++i) {
                  out_stream += Fmt(sp[i].x) + " " + Fmt(sp[i].y) + " l\n";
                }
                out_stream += "h\n";
              }
              out_stream += po.even_odd ? "f*\n" : "f\n";
              if (needs_q) {
                out_stream += "Q\n";
              }
            } else {
              const auto& tr = text_runs[ti++];
              const std::string tr_sp_ref =
                  !tr.cs_res_name.empty() ? EscapePdfName(tr.cs_res_name)
                                          : tr.spot_name;
              out_stream += "q ";
              if (!tr.clips.empty()) {
                out_stream += EmitClipLayers(tr.clips);
              }
              if (tr.fill_overprint || tr.stroke_overprint) {
                const std::string gs_name = get_text_op_gs(
                    tr.fill_overprint, tr.stroke_overprint,
                    tr.overprint_mode);
                if (!gs_name.empty()) {
                  out_stream += "/" + gs_name + " gs ";
                }
              }
              const bool strokes_text =
                  (tr.text_rendering_mode == 1 || tr.text_rendering_mode == 2 ||
                   tr.text_rendering_mode == 5 || tr.text_rendering_mode == 6);
              out_stream += EmitColor(tr.space, tr.color, tr_sp_ref);
              if (strokes_text) {
                const std::string tr_stroke_sp_ref =
                    !tr.stroke_cs_res_name.empty()
                        ? EscapePdfName(tr.stroke_cs_res_name)
                        : tr.stroke_spot;
                out_stream += " " + Fmt(tr.line_width) + " w " +
                              EmitColor(tr.stroke_space, tr.stroke_color,
                                        tr_stroke_sp_ref, true);
              }
              out_stream += " BT /" + tr.font_name + " " + Fmt(tr.font_size) +
                            " Tf " + Fmt(tr.tm[0]) + " " + Fmt(tr.tm[1]) + " " +
                            Fmt(tr.tm[2]) + " " + Fmt(tr.tm[3]) + " " +
                            Fmt(tr.tm[4]) + " " + Fmt(tr.tm[5]) + " Tm ";
              if (tr.text_rendering_mode != 0) {
                out_stream += std::to_string(tr.text_rendering_mode) + " Tr ";
              }
              if (!tr.raw_show.empty()) {
                out_stream += tr.raw_show + " TJ";
              } else if (tr.hex_glyphs) {
                out_stream += GlyphHexString(tr.glyphs) + " Tj";
              } else {
                out_stream += GlyphString(tr.glyphs) + " Tj";
              }
              out_stream += " ET Q\n";
            }
          }
          page_rewritten = true;
          Obj* first = content_objs.front();
          SetContentStream(first, out_stream);
          ResetPageResourcesToRasterImages(by_oid(page_oid), raster_op,
                                           resolve_inherited_dict(page_oid, "/Resources"));
          for (size_t k = 1; k < content_objs.size(); ++k) {
            content_objs[k]->raw_stream.clear();
            content_objs[k]->filters.clear();
            content_objs[k]->dict =
                SetFilter(content_objs[k]->dict, /*flate=*/false);
            content_objs[k]->dict = SetLength(content_objs[k]->dict, 0);
          }
          strip_baked_page_gstates();
          record_page();
          continue;
        }
      }
    }

    // Fallback: for text/stroke-only pages (no path fill to serve as a
    // non-white backdrop, no shading/image), bake the constant alpha into the
    // fill/stroke colours (over white).
    bool needs_raster = has_shading_image || has_path_fill ||
                        !shadings.empty() || preserve_force_full_raster ||
                        page_uses_device_rgb || page_needs_annotation_raster ||
                        (page_has_transparency && (!vectorizable || rgb_blocked_for_x1a));
    std::vector<RewriteResult> results;
    if (!needs_raster) {
      // A content array shares one graphics state across streams.
      needs_raster = content_objs.size() > 1;
      if (content_objs.size() == 1) {
        std::string decoded;
        if (!DecodeStream(*content_objs.front(), &decoded)) {
          return fail_report("Cannot decode page content stream for rewriting");
        }
        results.push_back(RewriteStream(decoded, name_to_state, name_to_cs));
        needs_raster = results.front().unsupported;
      }
    }
    if (needs_raster) {
      // Rasterize the whole page in DeviceCMYK (or DeviceN when preserving
      // spots) through native Ghostscript rasterization.
      if (!content_objs.empty()) {
        double bbox[4];
        const double* bp = nullptr;
        // Only crop to the Do/shading bounds when there are no other page
        // marks (text, strokes, path fills, or vector shadings) that would be
        // wiped out by replacing the entire content stream.
        const bool solo_bounded_xobj =
            has_bounds && !has_path_fill && text_runs.empty() &&
            !has_text_stroke && !has_stroke && shadings.empty();
        if (solo_bounded_xobj) {
          bbox[0] = bx0; bbox[1] = by0; bbox[2] = bx1; bbox[3] = by1;
          bp = bbox;
        }
        const std::string op = rasterize_native(bp);
        if (!page_error.empty()) return fail_report(page_error);
        page = by_oid(page_oid);
        refresh_content_objs();
        if (!op.empty()) {
          page_rewritten = true;
          Obj* first = content_objs.front();
          SetContentStream(first, op);
          ResetPageResourcesToRasterImages(by_oid(page_oid), op);
          for (size_t k = 1; k < content_objs.size(); ++k) {
            content_objs[k]->raw_stream.clear();
            content_objs[k]->filters.clear();
            content_objs[k]->dict =
                SetFilter(content_objs[k]->dict, /*flate=*/false);
            content_objs[k]->dict = SetLength(content_objs[k]->dict, 0);
          }
          strip_page_annotations(baked_annotation_entries);
          strip_baked_page_gstates();
          record_page();
          continue;
        }
        if (page_needs_annotation_raster || page_uses_device_rgb) {
          return fail_report(
              page_error.empty()
                  ? "Rasterization required for annotation appearance / "
                    "DeviceRGB conversion failed"
                  : page_error);
        }
      }
      record_page();
      continue;  // no renderer, or raster failed: page_rewritten stays false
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
      SetContentStream(co, results[ri].content);
      ++ri;
    }
    page_rewritten = true;

    strip_baked_page_gstates();
    record_page();
  }

  ScrubTransparencyStructures(objs);
  // FU-04: Reachability GC — drop orphaned SMask/Group/ExtGState objects no
  // longer reachable from the catalog (or trailer /Info). Run before and after
  // color-space normalization: the first pass removes unreachable legacy color
  // spaces before they can fail normalization; the second pass removes objects
  // orphaned by normalization replacements.
  auto prune_unreachable = [&]() {
    std::set<int> reachable;
    std::vector<int> q;
    auto mark = [&](int oid) {
      if (oid > 0 && reachable.insert(oid).second) q.push_back(oid);
    };
    mark(catalog_oid);
    auto scan_refs = [&](std::string_view text) {
      ScanIndirectRefs(text, mark);
    };
    if (!parsed.info.empty()) scan_refs(parsed.info);
    while (!q.empty()) {
      const int oid = q.back();
      q.pop_back();
      if (Obj* o = FindObj(&objs, oid)) {
        scan_refs(o->dict);
      }
    }
    objs.erase(std::remove_if(objs.begin(), objs.end(),
                              [&](const Obj& o) {
                                return reachable.count(o.oid) == 0;
                              }),
               objs.end());
  };
  prune_unreachable();
  std::string color_space_error;
  if (!NormalizePdfx1aColorSpaces(&objs, &color_manager, &color_space_error,
                                   spot_policy, catalog_oid)) {
    return fail_report(color_space_error);
  }
  prune_unreachable();

  // Rebuild the file with a correct xref table, preserving sparse object
  // numbers, generation numbers, and the trailer /Info and /ID.
  const std::string out =
      SerializePdf(objs, catalog_oid, parsed.info, parsed.id);

  // FU-05/FU-06: Finalize through libqpdf DOM for classic xref PDF 1.3,
  // guaranteed DOM-level transparency scrub, and automatic unreferenced-object
  // GC (`setPreserveUnreferencedObjects(false)`).
  std::vector<uint8_t> raw_out(out.begin(), out.end());
  PdfDom out_dom;
  std::string err;
  if (!out_dom.LoadFromMemory(raw_out, &err)) {
    report.ok = false;
    report.pages_failed += 1;
    report.bytes.clear();
    report.error = err;
    return report;
  }
  if (!out_dom.ScrubTransparencyStructures(&err)) {
    report.ok = false;
    report.pages_failed += 1;
    report.bytes.clear();
    report.error = err;
    return report;
  }
  std::vector<uint8_t> clean_out;
  if (!out_dom.WriteToMemory(&clean_out, "1.3", &err) || clean_out.empty()) {
    report.ok = false;
    report.pages_failed += 1;
    report.bytes.clear();
    report.error = err.empty() ? "PdfDom serialization produced no output" : err;
    return report;
  }
  report.bytes = std::move(clean_out);
  report.ok = report.pages_failed == 0;
  return report;
}

}  // namespace pdf_flatten
