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
#include "path_stroker_runner.hpp"

#include "fpdf_edit.h"

#include <zlib.h>

#include <algorithm>
#include <cctype>
#include <cmath>
#include <cstdio>
#include <cstring>
#include <map>
#include <set>
#include <string>
#include <string_view>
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
};

/// True when the object's stream is FlateDecode-compressed.
///
/// @param o Object.
/// @returns true when `/Filter` includes FlateDecode.
bool ObjIsFlate(const Obj& o) {
  for (const std::string& f : o.filters) {
    if (f == "FlateDecode" || f == "Fl") {
      return true;
    }
  }
  return false;
}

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

/// True when a PDF byte is whitespace (null, tab, LF, FF, CR, space).
bool IsPdfSpace(unsigned char c) {
  return c == 0x00 || c == 0x09 || c == 0x0a || c == 0x0c || c == 0x0d ||
         c == 0x20;
}

/// True when a byte is a PDF delimiter token (whitespace or one of the
/// delimiters that terminate a keyword/name/number).
bool IsPdfDelim(unsigned char c) {
  return IsPdfSpace(c) || c == '/' || c == '<' || c == '>' || c == '[' ||
         c == ']' || c == '(' || c == ')' || c == '{' || c == '}' || c == '%';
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
        p == 0 || IsPdfDelim(static_cast<unsigned char>(data[p - 1]));
    const bool right_ok = p + kw.size() >= data.size() ||
                          IsPdfDelim(static_cast<unsigned char>(data[p + kw.size()]));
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
    v = v * 10 + static_cast<size_t>(data[*pos] - '0');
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

/// Parses the `/Filter` dictionary entry (a name or an array of names).
///
/// @param dict Dictionary text.
/// @returns The filter names in application order.
std::vector<std::string> ParseFilters(std::string_view dict) {
  std::vector<std::string> out;
  const size_t p = FindKeyword(dict, 0, "/Filter");
  if (p == std::string_view::npos) {
    return out;
  }
  size_t q = p + 7;
  while (q < dict.size() && IsPdfSpace(static_cast<unsigned char>(dict[q]))) {
    ++q;
  }
  auto read_name = [&](size_t s) {
    size_t e = s;
    while (e < dict.size() &&
           (std::isalnum(static_cast<unsigned char>(dict[e])) ||
            dict[e] == '_' || dict[e] == '.')) {
      ++e;
    }
    if (e > s) {
      out.push_back(std::string(dict.substr(s, e - s)));
    }
    return e;
  };
  if (q < dict.size() && dict[q] == '[') {
    size_t close = dict.find(']', q);
    if (close == std::string_view::npos) {
      return out;
    }
    size_t i = q + 1;
    while (i < close) {
      if (dict[i] == '/') {
        i = read_name(i + 1);
      } else {
        ++i;
      }
    }
  } else if (q < dict.size() && dict[q] == '/') {
    read_name(q + 1);
  }
  return out;
}

/// Decodes a PDF ASCII85 byte string (the `/ASCII85Decode` filter).
///
/// @param in Encoded bytes.
/// @returns The decoded bytes.
std::string Ascii85Decode(std::string_view in) {
  std::string out;
  uint32_t tuple = 0;
  int count = 0;
  for (size_t i = 0; i < in.size(); ++i) {
    const char c = in[i];
    if (c == '~') {
      if (i + 1 < in.size() && in[i + 1] == '>') {
        break;
      }
      continue;
    }
    if (IsPdfSpace(static_cast<unsigned char>(c))) {
      continue;
    }
    if (c == 'z' && count == 0) {
      out.append(4, '\0');
      continue;
    }
    if (static_cast<unsigned char>(c) < '!' ||
        static_cast<unsigned char>(c) > 'u') {
      continue;
    }
    tuple = tuple * 85 + static_cast<uint32_t>(c - '!');
    ++count;
    if (count == 5) {
      char b[4] = {static_cast<char>(tuple >> 24),
                   static_cast<char>(tuple >> 16),
                   static_cast<char>(tuple >> 8), static_cast<char>(tuple)};
      out.append(b, 4);
      tuple = 0;
      count = 0;
    }
  }
  if (count > 0) {
    for (int k = count; k < 5; ++k) {
      tuple = tuple * 85 + 84;
    }
    char b[4] = {static_cast<char>(tuple >> 24),
                 static_cast<char>(tuple >> 16),
                 static_cast<char>(tuple >> 8), static_cast<char>(tuple)};
    out.append(b, static_cast<size_t>(count - 1));
  }
  return out;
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
  size_t q = p + 7;
  while (q < dict.size() && IsPdfSpace(static_cast<unsigned char>(dict[q]))) {
    ++q;
  }
  size_t v = 0;
  if (!ReadUnsigned(dict, &q, &v)) {
    return false;
  }
  if (q < dict.size() && !IsPdfDelim(static_cast<unsigned char>(dict[q]))) {
    return false;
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
        XRefEntry e;
        e.gen = static_cast<int>(gen);
        e.offset = off;
        e.in_use = (type == 'n');
        (*entries)[static_cast<int>(start + i)] = e;
      }
    }
  }
  // Trailer dictionary.
  size_t tp = FindKeyword(data, pos, "trailer");
  if (tp == std::string_view::npos) {
    return false;
  }
  size_t q = tp + 7;
  SkipSpaces(data, &q);
  if (q >= data.size() || data[q] != '<') {
    return false;
  }
  const size_t dict_open = (q + 1 < data.size() && data[q + 1] == '<') ? q + 2 : q + 1;
  const size_t dict_close =
      (q + 1 < data.size() && data[q + 1] == '<') ? data.find(">>", dict_open)
                                                  : data.find('>', dict_open);
  if (dict_close == std::string_view::npos) {
    return false;
  }
  const std::string_view tdict = data.substr(dict_open, dict_close - dict_open);
  const size_t prev = FindKeyword(tdict, 0, "/Prev");
  *prev_out = std::string_view::npos;
  if (prev != std::string_view::npos) {
    size_t pp = prev + 5;
    size_t prev_off = 0;
    if (ReadUnsigned(tdict, &pp, &prev_off)) {
      *prev_out = prev_off;
    }
  }
  return true;
}

/// Parses a classic PDF file into indirect objects plus trailer metadata.
struct ParsedPdf {
  std::vector<Obj> objs;
  std::string info;   // raw trailer `/Info` value (e.g. "12 0 R")
  std::string id;     // raw trailer `/ID` value (e.g. "[<..> <..>]")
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
  size_t q = p + 7;
  SkipSpaces(dict, &q);
  size_t oid = 0;
  if (!ReadUnsigned(dict, &q, &oid)) {
    return false;
  }
  const auto it = entries.find(static_cast<int>(oid));
  if (it == entries.end() || !it->second.in_use) {
    return false;
  }
  // The length object is a simple integer object: "N 0 obj\n<value>\nendobj".
  size_t pos = it->second.offset;
  size_t hdr_oid = 0, hdr_gen = 0;
  if (!ReadUnsigned(data, &pos, &hdr_oid)) {
    return false;
  }
  SkipSpaces(data, &pos);
  if (!ReadUnsigned(data, &pos, &hdr_gen)) {
    return false;
  }
  SkipSpaces(data, &pos);
  if (FindKeyword(data, pos, "obj") != pos) {
    return false;
  }
  pos += 3;
  SkipSpaces(data, &pos);
  size_t v = 0;
  return ReadUnsigned(data, &pos, &v) && (*len = v, true);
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
    out->filters = ParseFilters(out->dict);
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
  while (prev != std::string_view::npos) {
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

  // Inspect the root trailer for /Encrypt and capture /Info and /ID.
  {
    size_t tp = FindKeyword(data, xref_off, "trailer");
    if (tp != std::string_view::npos) {
      size_t tq = tp + 7;
      SkipSpaces(data, &tq);
      if (tq < data.size() && data[tq] == '<') {
        const size_t dict_open =
            (tq + 1 < data.size() && data[tq + 1] == '<') ? tq + 2 : tq + 1;
        const size_t dict_close =
            (tq + 1 < data.size() && data[tq + 1] == '<')
                ? data.find(">>", dict_open)
                : data.find('>', dict_open);
        if (dict_close != std::string_view::npos) {
          const std::string_view tdict =
              data.substr(dict_open, dict_close - dict_open);
          if (FindKeyword(tdict, 0, "/Encrypt") != std::string_view::npos) {
            r.encrypted = true;
          }
          auto capture = [&](std::string_view key, std::string* slot) {
            const size_t kp = FindKeyword(tdict, 0, key);
            if (kp == std::string_view::npos) {
              return;
            }
            size_t vp = kp + key.size();
            SkipSpaces(tdict, &vp);
            size_t ve = vp;
            if (ve < tdict.size() && tdict[ve] == '[') {
              const size_t close = tdict.find(']', ve);
              ve = (close == std::string_view::npos) ? tdict.size() : close + 1;
            } else {
              while (ve < tdict.size() &&
                     !IsPdfDelim(static_cast<unsigned char>(tdict[ve]))) {
                ++ve;
              }
            }
            *slot = std::string(tdict.substr(vp, ve - vp));
          };
          capture("/Info", &r.info);
          capture("/ID", &r.id);
        }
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

std::string DecodeStream(const Obj& o) {
  std::string data = o.raw_stream;
  for (auto it = o.filters.rbegin(); it != o.filters.rend(); ++it) {
    const std::string& f = *it;
    if (f == "FlateDecode" || f == "Fl") {
      std::string out;
      if (!ZlibInflate(data, &out)) {
        return o.raw_stream;
      }
      data = std::move(out);
    } else if (f == "ASCII85Decode" || f == "A85") {
      data = Ascii85Decode(data);
    } else {
      return o.raw_stream;  // unknown filter: leave the stream untouched
    }
  }
  return data;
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
  return ParseIntOr(dict.substr(start, p - start), -1);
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
      out.push_back(ParseIntOr(body.substr(i, j - i), -1));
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
  const size_t p = FindKeyword(dict, 0, "/Filter");
  if (p != std::string::npos) {
    size_t q = p + 7;
    while (q < dict.size() && IsPdfSpace(static_cast<unsigned char>(dict[q]))) {
      ++q;
    }
    if (q < dict.size() && dict[q] == '[') {
      const size_t close = dict.find(']', q);
      if (close != std::string::npos) {
        dict.erase(p, close - p + 1);
      } else {
        dict.erase(p);
      }
    } else if (q < dict.size() && dict[q] == '/') {
      size_t e = q + 1;
      while (e < dict.size() &&
             (std::isalnum(static_cast<unsigned char>(dict[e])) ||
              dict[e] == '_' || dict[e] == '.')) {
        ++e;
      }
      dict.erase(p, e - p);
    } else {
      dict.erase(p, q - p);
    }
  }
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
  co->is_stream = true;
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
  const int fn_oid = ParseIntOr(dict.substr(rs, r - rs), -1);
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
  std::set<std::string> spot_names;
  bool has_process = false;
  for (const PaintObj& o : *objects) {
    if (o.space == Space::kDeviceN) {
      spot_names.insert(o.spot_name);
    } else {
      has_process = true;
    }
  }
  // A page with more than one distinct spot colour, or a spot mixed with a
  // process colour, cannot be composited in a single spot channel: convert all
  // spot fills to their alternate process space. A single spot alone stays spot.
  if (spot_names.empty() || (!has_process && spot_names.size() <= 1)) {
    return;
  }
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

struct InterpResult {
  std::vector<PaintObj> objects;
  bool vectorizable = true;
  bool has_path_fill = false;
  bool has_text_stroke = false;
  bool has_shading_image = false;
  bool has_cmyk = false;
  bool has_transparency = false;  // any alpha<1, blend!=Normal, or SMask
  struct ShadingUse {
    std::string name;
    double alpha = 1.0;
    Blend blend = Blend::kNormal;
    bool overprint = false;
    std::vector<ClipLayer> clips;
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
    const std::map<std::string, ColorSpaceInfo>& name_to_cs,
    float raster_dpi) {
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
    double alpha = 1.0;         // fill alpha (/ca)
    double stroke_alpha = 1.0;  // stroke alpha (/CA)
    Blend blend = Blend::kNormal;
    bool overprint = false;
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
    Space stroke_alt_space = Space::kCMYK;
    std::vector<double> stroke_tint_c0;
    std::vector<double> stroke_tint_c1;
    double stroke_tint_n = 1.0;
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
  // SDK-exact float32 point transform (`AVITransformPathStreamAPI::moveTo`):
  // x' = (m0*x + m2*y) + m4, y' = (m3*y + m1*x) + m5 in single precision.
  auto apply_f = [&](float x, float y) {
    const float px = (g.ctm_f[0] * x + g.ctm_f[2] * y) + g.ctm_f[4];
    const float py = (g.ctm_f[3] * y + g.ctm_f[1] * x) + g.ctm_f[5];
    return Pt{static_cast<double>(px), static_cast<double>(py)};
  };
  auto apply_pending_clip = [&]() {
    if (g.has_pending_clip) {
      g.clips.push_back(ClipLayer{g.pending_clip, g.pending_clip_eo});
      g.has_pending_clip = false;
      g.pending_clip_eo = false;
      g.pending_clip.clear();
    }
  };
  auto emit = [&]() {
    if (g.subpaths.empty()) return;
    r.has_path_fill = true;
    if (g.space == Space::kCMYK || g.space == Space::kDeviceN) {
      r.has_cmyk = true;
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
    o.spot_name = g.spot;
    o.clips = g.clips;
    if (g.space == Space::kDeviceN) {
      o.alt_space = g.alt_space;
      o.tint_c0 = g.tint_c0;
      o.tint_c1 = g.tint_c1;
      o.tint_n = g.tint_n;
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
      o.overprint = g.overprint;
      o.spot_name = g.stroke_spot;
      o.clips = g.clips;
      if (g.stroke_space == Space::kDeviceN) {
        o.alt_space = g.stroke_alt_space;
        o.tint_c0 = g.stroke_tint_c0;
        o.tint_c1 = g.stroke_tint_c1;
        o.tint_n = g.stroke_tint_n;
      }
      r.has_path_fill = true;
      if (g.stroke_space == Space::kCMYK || g.stroke_space == Space::kDeviceN) {
        r.has_cmyk = true;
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

  for (const std::string& tok : tokens) {
    if (IsNumber(tok) ||
        (!tok.empty() && (tok[0] == '/' || tok[0] == '(' || tok[0] == '['))) {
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
    } else if (tok == "gs" && !operands.empty() && operands.back()[0] == '/') {
      const std::string name = operands.back().substr(1);
      const auto it = name_to_state.find(name);
      if (it != name_to_state.end()) {
        const ExtGState& gs = it->second;
        // An ExtGState application resets every parameter it does not carry to
        // its initial value (§8.4.5): absent /ca, /CA, /BM, /op all revert.
        g.alpha = (gs.has_ca && !RoundsToOpaque(gs.ca)) ? gs.ca : 1.0;
        g.stroke_alpha = (gs.has_CA && !RoundsToOpaque(gs.CA)) ? gs.CA : 1.0;
        g.blend = gs.has_blend ? BlendFromName(gs.blend_name) : Blend::kNormal;
        g.overprint = gs.overprint;
        if (gs.has_smask) {
          r.vectorizable = false;
          r.has_transparency = true;
        }
      } else {
        r.vectorizable = false;  // unknown ExtGState semantics → rasterize
      }
    } else if (tok == "re" && operands.size() >= 4) {
      const double x = num(3), y = num(2), w = num(1), h = num(0);
      g.subpaths.clear();
      g.subpaths.push_back({apply(x, y), apply(x + w, y), apply(x + w, y + h),
                            apply(x, y + h)});
      g.subpaths_f.clear();
      g.user_subpaths_f.clear();
      const float xf = static_cast<float>(x), yf = static_cast<float>(y);
      const float wf = static_cast<float>(w), hf = static_cast<float>(h);
      const Pt f0 = apply_f(xf, yf), f1 = apply_f(xf + wf, yf);
      const Pt f2 = apply_f(xf + wf, yf + hf), f3 = apply_f(xf, yf + hf);
      g.subpaths_f.push_back({SdkSeg{0, f0, Pt{}, Pt{}},
                              SdkSeg{1, f1, Pt{}, Pt{}},
                              SdkSeg{1, f2, Pt{}, Pt{}},
                              SdkSeg{1, f3, Pt{}, Pt{}}});
      const Pt u0{static_cast<double>(xf), static_cast<double>(yf)};
      const Pt u1{static_cast<double>(xf + wf), static_cast<double>(yf)};
      const Pt u2{static_cast<double>(xf + wf), static_cast<double>(yf + hf)};
      const Pt u3{static_cast<double>(xf), static_cast<double>(yf + hf)};
      g.user_subpaths_f.push_back({SdkSeg{0, u0, Pt{}, Pt{}},
                                   SdkSeg{1, u1, Pt{}, Pt{}},
                                   SdkSeg{1, u2, Pt{}, Pt{}},
                                   SdkSeg{1, u3, Pt{}, Pt{}}});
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
      // even-odd fill (f*) and even-odd fill+stroke (B*/b*) are not
      // representable through the non-zero plane map: rasterize them.
      r.vectorizable = false;
      r.has_path_fill = true;
      apply_pending_clip();
      g.subpaths.clear();
      g.subpaths_f.clear();
      g.user_subpaths_f.clear();
    } else if (tok == "n") {
      apply_pending_clip();
      g.subpaths.clear();
      g.subpaths_f.clear();
      g.user_subpaths_f.clear();
    } else if (tok == "W" || tok == "W*") {
      // Clipping cannot be vectorized here (the plane map has no clip), but
      // the clip path is tracked for the complexity grid's clip mask (§6.35).
      r.vectorizable = false;
      g.has_pending_clip = true;
      g.pending_clip_eo = (tok == "W*");
      g.pending_clip = g.subpaths_f;
    } else if (tok == "sh" && !operands.empty() && operands.back()[0] == '/') {
      // Record the shading; the caller bakes the alpha into a simple axial or
      // radial shading function, otherwise rasterizes the page.
      InterpResult::ShadingUse u;
      u.name = operands.back().substr(1);
      u.alpha = g.alpha;
      u.blend = g.blend;
      u.overprint = g.overprint;
      u.clips = g.clips;
      if (g.alpha < 1.0 || g.blend != Blend::kNormal) {
        r.has_transparency = true;
      }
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
        // The glyph-clip re-emission draws in a fresh identity CTM, so only a
        // translation-only CTM can be folded into the origin. Any rotation,
        // shear or scale is rendered exactly by the rasterizer instead.
        const bool translation_only = g.ctm[1] == 0.0 && g.ctm[2] == 0.0 &&
                                      g.ctm[0] == 1.0 && g.ctm[3] == 1.0;
        if (!translation_only) {
          r.vectorizable = false;
        }
        InterpResult::TextRun tr;
        tr.font_name = g.font_name;
        tr.font_size = g.font_size;
        tr.tx = g.tx + g.ctm[4];
        tr.ty = g.ty + g.ctm[5];
        tr.glyphs = g.glyphs;
        tr.space = g.space;
        tr.color = g.color;
        tr.alpha = g.alpha;
        if (g.alpha < 1.0) {
          r.has_transparency = true;
        }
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
    } else if (tok == "Tm" && operands.size() >= 6) {
      // a b c d e f: the e,f translation becomes the new text origin; a
      // non-identity a/b/c/d sub-matrix means rotation/scaling we do not model.
      const double a = num(5), b = num(4), c = num(3), d = num(2);
      if (a != 1.0 || b != 0.0 || c != 0.0 || d != 1.0) {
        r.vectorizable = false;
      }
      g.tx = num(1);
      g.ty = num(0);
      g.glyphs.clear();
    } else if (tok == "Tj" && !operands.empty() && operands.back()[0] == '(') {
      const std::string& s = operands.back();
      for (size_t i = 1; i + 1 < s.size(); ++i) {
        g.glyphs.push_back(static_cast<uint8_t>(s[i]));
      }
    } else if (tok == "Tj" && !operands.empty() && operands.back()[0] == '<') {
      r.vectorizable = false;  // hex-string (CJK/Type0) text → rasterizer
    } else if (tok == "TJ" || tok == "TD" || tok == "T*" || tok == "\"" ||
               tok == "'") {
      r.vectorizable = false;  // kerning/leading text positioning → rasterizer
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
      g.stroke_spot.clear();
      g.stroke_color = {num(2), num(1), num(0)};
    } else if (tok == "G" && !operands.empty() && IsNumber(operands.back())) {
      const double v = num(0);
      g.stroke_space = Space::kRGB;
      g.stroke_spot.clear();
      g.stroke_color = {v, v, v};
    } else if (tok == "K" && operands.size() >= 4) {
      g.stroke_space = Space::kCMYK;
      g.stroke_spot.clear();
      g.stroke_color = {num(3), num(2), num(1), num(0)};
    } else if (tok == "CS" && !operands.empty() && operands.back()[0] == '/') {
      const std::string name = operands.back().substr(1);
      const auto it = name_to_cs.find(name);
      if (it != name_to_cs.end()) {
        g.stroke_space = it->second.space;
        g.stroke_spot = it->second.spot_name;
        g.stroke_alt_space = it->second.alt_space;
        g.stroke_tint_c0 = it->second.tint_c0;
        g.stroke_tint_c1 = it->second.tint_c1;
        g.stroke_tint_n = it->second.tint_n;
      } else {
        r.vectorizable = false;
      }
    } else if ((tok == "SC" || tok == "SCN") && !operands.empty()) {
      if (g.stroke_space == Space::kDeviceN) {
        if (IsNumber(operands.back())) g.stroke_color = {num(0)};
      } else if (g.stroke_space == Space::kCMYK && operands.size() >= 4) {
        g.stroke_color = {num(3), num(2), num(1), num(0)};
      } else if (operands.size() >= 3) {
        g.stroke_color = {num(2), num(1), num(0)};
      } else if (IsNumber(operands.back())) {
        g.stroke_color = {num(0)};
      }
    } else if ((tok == "sc" || tok == "scn") && !operands.empty()) {
      if (g.space == Space::kDeviceN) {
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
      const Pt p0 = g.subpaths.back().back();
      const Pt p1 = p0;
      const Pt p2 = apply(num(3), num(2));
      const Pt p3 = apply(num(1), num(0));
      FlattenCurveSdk(p0, p1, p2, p3, 0.0625f, 0, &g.subpaths.back());
      if (!g.subpaths_f.empty() && !g.subpaths_f.back().empty()) {
        const Pt f2 = apply_f(static_cast<float>(num(3)), static_cast<float>(num(2)));
        const Pt f3 = apply_f(static_cast<float>(num(1)), static_cast<float>(num(0)));
        g.subpaths_f.back().push_back(SdkSeg{2, f2, f2, f3});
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
std::string WriteVector(const std::vector<Region>& regions) {
  std::string out;
  for (const Region& r : regions) {
    if (r.subpaths.empty()) continue;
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
/// Rasterizes a page (optionally to a bbox) as a DeviceCMYK image, converting
/// pdfium's BGRA output through an ICC profile. Precedence for that profile is
/// `icc_override` (the CLI `--icc` path) > the PDF `/OutputIntent` profile >
/// the bundled default. An unreadable `icc_override` makes the whole
/// rasterization fail (returns ""), never silently falling back.
///
/// @param doc          pdfium document to render.
/// @param page_index   Zero-based page index.
/// @param page         Page object (receives the image XObject resource).
/// @param objs         Parsed objects (supplies the /OutputIntent profile).
/// @param bbox         Optional page-space clip rect (left,bottom,right,top).
/// @param dpi          Raster resolution.
/// @param icc_override Optional explicit ICC profile path (highest precedence).
/// @returns            The image-placement content stream, or "" on failure.
std::string RasterizeCmyk(FPDF_DOCUMENT doc, int page_index, Obj* page,
                          std::vector<Obj>* objs, const double* bbox,
                          float dpi, const std::string& icc_override) {
  if (doc == nullptr || page == nullptr || objs == nullptr) {
    return "";
  }
  const int page_oid = page->oid;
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
    const bool converted = ConvertBgraToCmyk(
        buf, cw, sh, stride, &cmyk, icc.empty() ? nullptr : &icc,
        icc_override.empty() ? nullptr : &icc_override);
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
                               page_oid, objs);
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
  const int page_oid = page->oid;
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
                               page_oid, objs);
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
  const int oid = ParseIntOr(catalog->dict.substr(start, p - start), -1);
  const Obj* prof = FindObj(const_cast<std::vector<Obj>*>(objs), oid);
  if (prof == nullptr || !prof->is_stream) {
    return {};
  }
  std::string decoded;
  if (ObjIsFlate(*prof) && ZlibInflate(prof->raw_stream, &decoded)) {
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
  return ParseIntOr(body.substr(start, p - start), -1);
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
  const size_t pos = shading->dict.find("/Function");
  if (pos == std::string::npos) {
    return {};
  }
  size_t p = pos + std::string("/Function").size();
  while (p < shading->dict.size() &&
         std::isspace(static_cast<unsigned char>(shading->dict[p]))) {
    ++p;
  }
  if (p < shading->dict.size() && shading->dict[p] == '[') {
    return FindRefs(shading->dict, "/Function");
  }
  const int id = FindRef(shading->dict, "/Function");
  if (id >= 0) {
    return {id};
  }
  return {};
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
  const int shading_oid = FindShadingOid(page, name);
  Obj* shading = (shading_oid >= 0) ? FindObj(objs, shading_oid) : nullptr;
  if (shading == nullptr) {
    return false;
  }
  const std::vector<int> fn_oids = FindShadingFunctionOids(shading);
  if (fn_oids.empty()) {
    return false;
  }
  std::vector<double> c0;
  std::vector<double> c1;
  for (const int fn_oid : fn_oids) {
    Obj* fn = FindObj(objs, fn_oid);
    if (fn == nullptr ||
        (fn->dict.find("/FunctionType 2") == std::string::npos &&
         fn->dict.find("/FunctionType2") == std::string::npos)) {
      return false;
    }
    std::vector<double> f0, f1;
    if (!ParseArray(fn->dict, "/C0", &f0) ||
        !ParseArray(fn->dict, "/C1", &f1) || f0.empty() ||
        f0.size() != f1.size()) {
      return false;
    }
    for (size_t i = 0; i < f0.size(); ++i) {
      if (f0[i] != f1[i]) {
        return false;
      }
    }
    if (fn_oids.size() == 1) {
      c0 = std::move(f0);
    } else {
      if (f0.size() != 1) {
        return false;  // multi-component function in an array is ambiguous
      }
      c0.push_back(f0[0]);
    }
    c1 = c0;
  }
  if (shading->dict.find("/DeviceCMYK") != std::string::npos) {
    if (c0.size() != 4) return false;
    *space = Space::kCMYK;
  } else if (shading->dict.find("/DeviceRGB") != std::string::npos ||
             shading->dict.find("/DeviceGray") != std::string::npos) {
    if (c0.size() == 1) {
      c0 = {c0[0], c0[0], c0[0]};
    }
    if (c0.size() != 3) return false;
    *space = Space::kRGB;
  } else {
    return false;
  }
  *color = std::move(c0);
  return true;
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
                    double alpha, std::map<int, double>* baked) {
  const int shading_oid = FindShadingOid(page, name);
  Obj* shading = (shading_oid >= 0) ? FindObj(objs, shading_oid) : nullptr;
  if (alpha >= 1.0) {
    return true;  // already opaque, nothing to bake
  }
  if (shading == nullptr) {
    return false;
  }
  const int shading_type_2 =
      shading->dict.find("/ShadingType 2") != std::string::npos ? 1 : 0;
  const int shading_type_3 =
      shading->dict.find("/ShadingType 3") != std::string::npos ? 1 : 0;
  if (!shading_type_2 && !shading_type_3) {
    return false;  // freeform mesh or unsupported
  }
  if (shading->dict.find("/Function") == std::string::npos) {
    return false;
  }
  const std::vector<int> fn_oids = FindShadingFunctionOids(shading);
  if (fn_oids.empty()) {
    return false;
  }
  std::vector<std::pair<int, Obj*>> fns_to_bake;
  for (const int fn_oid : fn_oids) {
    Obj* fn = FindObj(objs, fn_oid);
    if (fn == nullptr ||
        (fn->dict.find("/FunctionType 2") == std::string::npos &&
         fn->dict.find("/FunctionType2") == std::string::npos)) {
      return false;  // only exponential-interpolation stops are baked
    }
    if (baked != nullptr) {
      const auto it = baked->find(fn_oid);
      if (it != baked->end()) {
        if (it->second != alpha) {
          return false;
        }
        continue;  // already baked with the same alpha
      }
    }
    fns_to_bake.emplace_back(fn_oid, fn);
  }
  const bool cmyk = shading->dict.find("/DeviceCMYK") != std::string::npos ||
                    shading->dict.find("/Separation") != std::string::npos ||
                    shading->dict.find("/DeviceN") != std::string::npos;
  // Validate all functions first, then mutate, so a failure cannot leave a
  // partially-baked shading behind.  BakeArray requires explicit C0/C1 arrays;
  // a missing array must fail rather than silently skip alpha compositing.
  for (const auto& [fn_oid, fn] : fns_to_bake) {
    (void)fn_oid;
    std::vector<double> c0, c1;
    if (!ParseArray(fn->dict, "/C0", &c0) ||
        !ParseArray(fn->dict, "/C1", &c1)) {
      return false;
    }
  }
  for (const auto& [fn_oid, fn] : fns_to_bake) {
    BakeArray(&fn->dict, "/C0", alpha, cmyk);
    BakeArray(&fn->dict, "/C1", alpha, cmyk);
    if (baked != nullptr) {
      (*baked)[fn_oid] = alpha;
    }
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
    if (has_bbox != nullptr) {
      *has_bbox = true;
    }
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

/// True when a dictionary names a CMYK or spot colour space.
///
/// @param dict Dictionary text.
/// @returns true when `/DeviceCMYK`, `/Separation`, or `/DeviceN` is present.
bool ObjectDictIsCmyk(const std::string& dict) {
  return FindKeyword(dict, 0, "/DeviceCMYK") != std::string_view::npos ||
         FindKeyword(dict, 0, "/Separation") != std::string_view::npos ||
         FindKeyword(dict, 0, "/DeviceN") != std::string_view::npos;
}

}  // namespace

FlattenReport RewriteConstantFill(const std::vector<uint8_t>& pdf,
                                  FPDF_DOCUMENT render_doc, float dpi,
                                  double transparency_quality,
                                  TilingOptions tiling,
                                  const std::string& icc_path) {
  if (dpi <= 0.0f) {
    dpi = 150.0f;
  }
  const std::string data(reinterpret_cast<const char*>(pdf.data()), pdf.size());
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
    if (o.dict.find("/Type/Catalog") != std::string::npos ||
        o.dict.find("/Type /Catalog") != std::string::npos) {
      catalog_oid = o.oid;
      break;
    }
  }
  if (catalog_oid < 0) {
    return FlattenReport{};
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
    return FlattenReport{};
  }
  FlattenReport report;
  report.pages_total = static_cast<int>(page_oids.size());
  std::map<int, double> baked_functions;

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
      const int gs_oid = ParseIntOr(body.substr(nstart, p - nstart), -1);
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
          const int cs_oid = ParseIntOr(csb.substr(nstart, p - nstart), -1);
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
                  ParseIntOr(arr.substr(i, j - i), -1));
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
    std::vector<InterpResult::ShadingUse> shading_leaves;
    Rect page_bounds;
    const bool has_page_bounds = ParseMediaBox(page->dict, &page_bounds);
    bool vectorizable = true;
    bool has_path_fill = false;
    bool has_text_stroke = false;
    bool has_shading_image = false;
    bool has_cmyk = false;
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
    for (const int content_oid : content_oids) {
      Obj* co = by_oid(content_oid);
      if (co == nullptr || !co->is_stream) {
        continue;
      }
      content_objs.push_back(co);
      const InterpResult ir = InterpretContent(DecodeStream(*co), name_to_state,
                                               name_to_cs, dpi);
      if (!ir.vectorizable) {
        vectorizable = false;
      }
      page_has_transparency = page_has_transparency || ir.has_transparency;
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
            o.space = cspace;
            o.clips = u.clips;
            all_objects.push_back(std::move(o));
            has_path_fill = true;
            if (cspace == Space::kCMYK || cspace == Space::kDeviceN) {
              has_cmyk = true;
            }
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
        } else if (!TryBakeShading(page, &objs, u.name, u.alpha,
                                   &baked_functions)) {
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
      page_has_transparency = true;
    }

    // Convert mixed spot/process fills to a single process space so the plane
    // map can composite them (§6.30 spot→process).
    ConvertMixedSpots(&all_objects);

    // Per-page colour model: DeviceCMYK for CMYK/spot pages, DeviceRGB
    // otherwise (§ page colour model).
    const auto page_uses_cmyk = [&]() -> bool {
      if (has_cmyk) {
        return true;
      }
      std::string res = page->dict;
      const size_t rp = FindKeyword(page->dict, 0, "/Resources");
      if (rp != std::string::npos) {
        size_t q = rp + 10;
        while (q < page->dict.size() &&
               IsPdfSpace(static_cast<unsigned char>(page->dict[q]))) {
          ++q;
        }
        if (q < page->dict.size() &&
            std::isdigit(static_cast<unsigned char>(page->dict[q]))) {
          size_t rid = 0;
          if (ReadUnsigned(page->dict, &q, &rid)) {
            if (Obj* robj = by_oid(static_cast<int>(rid))) {
              res = robj->dict;
            }
          }
        }
      }
      std::set<int> ids;
      for (const char* key : {"/XObject", "/Shading", "/ColorSpace"}) {
        const size_t kp = FindKeyword(res, 0, key);
        if (kp == std::string::npos) {
          continue;
        }
        const size_t open = res.find("<<", kp);
        if (open == std::string::npos) {
          continue;
        }
        const size_t close = res.find(">>", open);
        if (close == std::string::npos) {
          continue;
        }
        const std::string_view body(res.data() + open + 2,
                                    close - open - 2);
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
                 IsPdfSpace(static_cast<unsigned char>(body[k]))) {
            ++k;
          }
          if (body.substr(k, 3) == "0 R") {
            ids.insert(ParseIntOr(body.substr(i, j - i), -1));
            i = k + 3;
          } else {
            i = j;
          }
        }
      }
      for (const int id : ids) {
        if (Obj* o = by_oid(id)) {
          if (ObjectDictIsCmyk(o->dict)) {
            return true;
          }
        }
      }
      return false;
    };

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

    // Embedded tile-manager path (§6.10–§6.11): when explicitly selected,
    // compute the tile list (regular grid or adaptive complexity run) and emit
    // one clipped raster tile per tile in the page's colour model.  Mode 0
    // (default) never enters here, so the normal single-pass vector path is
    // unchanged.
    if (tiling.mode != TilingMode::kNone && page_has_transparency &&
        render_doc != nullptr && !content_objs.empty() && has_page_bounds) {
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
        const bool page_is_cmyk = page_uses_cmyk();
        for (const Rect& t : manager.GetTiles()) {
          page = by_oid(page_oid);
          const double bbox[4] = {t.left, t.bottom, t.right, t.top};
          const std::string op =
              page_is_cmyk
                  ? RasterizeCmyk(render_doc, static_cast<int>(page_idx), page,
                                  &objs, bbox, dpi, icc_path)
                  : RasterizeRgb(render_doc, static_cast<int>(page_idx), page,
                                 &objs, bbox, dpi);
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
        for (size_t k = 1; k < content_objs.size(); ++k) {
          content_objs[k]->raw_stream.clear();
          content_objs[k]->filters.clear();
          content_objs[k]->dict =
              SetFilter(content_objs[k]->dict, /*flate=*/false);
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
    if (vectorizable && !all_objects.empty() && shadings.empty() &&
        !content_objs.empty()) {
      const std::vector<Region> regions = FlattenRegions(all_objects);
      if (!regions.empty()) {
        bool plane_ok = true;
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
        // Complex regions (§6.2.2 getNextTile, §2.4 path B step 8): enumerate
        // the complex tiles (cells above the quality threshold) and rasterize
        // each tile's page rectangle over the vector output.  A failed tile
        // rasterization (empty op) must never be silently dropped: the whole
        // plane-map result is abandoned and the page falls through to the
        // honest full-page fallback (or fails with pages_failed when no
        // renderer exists).
        if (has_complex_regions) {
          if (render_doc == nullptr) {
            plane_ok = false;
          } else {
            std::vector<Rect> tiles;
            Rect tile;
            int tile_cells = 0;
            while (grid.GetNextTile(&tile, &tile_cells, 0xFFFFFFFFu)) {
              tiles.push_back(tile);
            }
            const bool page_is_cmyk = page_uses_cmyk();
            for (const Rect& t : tiles) {
              page = by_oid(page_oid);
              const double bbox[4] = {t.left, t.bottom, t.right, t.top};
              const std::string op =
                  page_is_cmyk
                      ? RasterizeCmyk(render_doc, static_cast<int>(page_idx),
                                      page, &objs, bbox, dpi, icc_path)
                      : RasterizeRgb(render_doc, static_cast<int>(page_idx),
                                     page, &objs, bbox, dpi);
              if (op.empty()) {
                plane_ok = false;
                break;
              }
              vec += op;
            }
            page = by_oid(page_oid);
            refresh_content_objs();
          }
        }
        if (!plane_ok) {
          // Fall through to the full-page fallback below; do not mutate the
          // content stream with a partial tile result.
        } else {
        page_rewritten = true;
        Obj* first = content_objs.front();
        SetContentStream(first, vec);
        for (size_t k = 1; k < content_objs.size(); ++k) {
          content_objs[k]->raw_stream.clear();
          content_objs[k]->filters.clear();
          content_objs[k]->dict =
              SetFilter(content_objs[k]->dict, /*flate=*/false);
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
        record_page();
        continue;
        }
      }
    }

    // Fallback: for text/stroke-only pages (no path fill to serve as a
    // non-white backdrop, no shading/image), bake the constant alpha into the
    // fill/stroke colours (over white).
    if (has_shading_image || has_path_fill) {
      // Rasterize the whole page via pdfium, preserving the page's colour
      // model: DeviceCMYK for CMYK/spot pages, DeviceRGB otherwise. The colour
      // model is decided per page from its own content and resources only.
      if (render_doc != nullptr && !content_objs.empty()) {
        const bool page_is_cmyk = page_uses_cmyk();
        double bbox[4];
        const double* bp = nullptr;
        if (has_bounds && !has_path_fill) {
          bbox[0] = bx0; bbox[1] = by0; bbox[2] = bx1; bbox[3] = by1;
          bp = bbox;
        }
        page = by_oid(page_oid);
        const std::string op =
            page_is_cmyk
                ? RasterizeCmyk(render_doc, static_cast<int>(page_idx), page,
                                &objs, bp, dpi, icc_path)
                : RasterizeRgb(render_doc, static_cast<int>(page_idx), page,
                               &objs, bp, dpi);
        page = by_oid(page_oid);
        refresh_content_objs();
        if (!op.empty()) {
          page_rewritten = true;
          Obj* first = content_objs.front();
          SetContentStream(first, op);
          for (size_t k = 1; k < content_objs.size(); ++k) {
            content_objs[k]->raw_stream.clear();
            content_objs[k]->filters.clear();
            content_objs[k]->dict =
                SetFilter(content_objs[k]->dict, /*flate=*/false);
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
          record_page();
          continue;
        }
      }
      record_page();
      continue;  // no renderer, or raster failed: page_rewritten stays false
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
      SetContentStream(co, results[ri].content);
      ++ri;
    }
    page_rewritten = true;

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
    record_page();
  }

  // Rebuild the file with a correct xref table, preserving sparse object
  // numbers, generation numbers, and the trailer /Info and /ID.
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
  if (!parsed.info.empty()) {
    out += " /Info " + parsed.info;
  }
  if (!parsed.id.empty()) {
    out += " /ID " + parsed.id;
  }
  out += " >>\nstartxref\n" + std::to_string(xref) + "\n%%EOF\n";

  report.bytes = std::vector<uint8_t>(out.begin(), out.end());
  report.ok = report.pages_failed == 0;
  return report;
}

}  // namespace pdf_flatten
