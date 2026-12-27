// Dictionary text helpers shared by the transparency flattener.

#include "dict_tools.hpp"

#include <cctype>

namespace pdf_flatten {

bool IsPdfSpace(unsigned char c) {
  return c == 0x00 || c == 0x09 || c == 0x0A || c == 0x0C || c == 0x0D ||
         c == 0x20;
}

bool IsPdfDelim(unsigned char c) {
  return c == '(' || c == ')' || c == '<' || c == '>' || c == '[' ||
         c == ']' || c == '{' || c == '}' || c == '/' || c == '%';
}

namespace {

/// True for characters that end a bare PDF name or token.
bool EndsName(unsigned char c) { return IsPdfSpace(c) || IsPdfDelim(c); }

/// Skips PDF whitespace and `%...` comments (through CR, LF, or EOF).
///
/// @param text Dictionary text.
/// @param pos  Start offset.
/// @returns Offset of the first non-whitespace, non-comment byte (or size).
size_t SkipSpace(const std::string_view text, size_t pos) {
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

}  // namespace

size_t SkipPdfValue(const std::string_view text, size_t pos) {
  pos = SkipSpace(text, pos);
  if (pos >= text.size()) return pos;
  const char c = text[pos];
  if (c == '/') {
    ++pos;
    while (pos < text.size() &&
           !EndsName(static_cast<unsigned char>(text[pos]))) {
      ++pos;
    }
    return pos;
  }
  if (c == '(') {
    int depth = 0;
    while (pos < text.size()) {
      if (text[pos] == '\\') {
        pos += (pos + 1 < text.size()) ? 2 : 1;
        continue;
      }
      if (text[pos] == '(') {
        ++depth;
      } else if (text[pos] == ')') {
        --depth;
        if (depth == 0) return pos + 1;
      }
      ++pos;
    }
    return pos;
  }
  if (c == '<' && pos + 1 < text.size() && text[pos + 1] == '<') {
    int depth = 0;
    while (pos < text.size()) {
      pos = SkipSpace(text, pos);
      if (pos >= text.size()) return pos;
      if (text[pos] == '(' || text[pos] == '[') {
        const size_t next = SkipPdfValue(text, pos);
        if (next <= pos) return text.size();
        pos = next;
        continue;
      }
      if (text[pos] == '<' && pos + 1 < text.size() && text[pos + 1] == '<') {
        ++depth;
        pos += 2;
        continue;
      }
      if (text[pos] == '<') {
        pos = SkipPdfValue(text, pos);
        continue;
      }
      if (text[pos] == '>' && pos + 1 < text.size() && text[pos + 1] == '>') {
        --depth;
        pos += 2;
        if (depth == 0) return pos;
        continue;
      }
      ++pos;
    }
    return pos;
  }
  if (c == '<') {
    ++pos;
    while (pos < text.size() && text[pos] != '>') ++pos;
    return pos < text.size() ? pos + 1 : pos;
  }
  if (c == '[') {
    int depth = 0;
    while (pos < text.size()) {
      pos = SkipSpace(text, pos);
      if (pos >= text.size()) return pos;
      if (text[pos] == '[') {
        ++depth;
        ++pos;
        continue;
      }
      if (text[pos] == ']') {
        --depth;
        ++pos;
        if (depth == 0) return pos;
        continue;
      }
      const size_t next = SkipPdfValue(text, pos);
      if (next <= pos) return text.size();
      pos = next;
    }
    return pos;
  }

  // Bare token: number, indirect reference, boolean or null.
  const size_t start = pos;
  while (pos < text.size()) {
    const auto ch = static_cast<unsigned char>(text[pos]);
    if (IsPdfSpace(ch) || IsPdfDelim(ch)) {
      break;
    }
    ++pos;
  }
  bool allDigits = pos > start;
  for (size_t i = start; i < pos; ++i) {
    if (!std::isdigit(static_cast<unsigned char>(text[i]))) {
      allDigits = false;
      break;
    }
  }
  if (allDigits) {
    // Possible indirect reference "N G R".
    size_t second = SkipSpace(text, pos);
    const size_t secondStart = second;
    while (second < text.size() &&
           std::isdigit(static_cast<unsigned char>(text[second]))) {
      ++second;
    }
    if (second > secondStart) {
      const size_t r = SkipSpace(text, second);
      if (r < text.size() && text[r] == 'R' &&
          (r + 1 >= text.size() ||
           EndsName(static_cast<unsigned char>(text[r + 1])))) {
        return r + 1;
      }
    }
  }
  return pos;
}

std::string StripDictEntry(std::string dict, std::string_view key) {
  if (key.size() < 2 || key.front() != '/') return dict;
  size_t pos = SkipSpace(dict, 0);
  if (pos + 1 < dict.size() && dict[pos] == '<' && dict[pos + 1] == '<') {
    pos += 2;
  } else {
    pos = 0;
  }
  while (pos < dict.size()) {
    pos = SkipSpace(dict, pos);
    if (pos >= dict.size()) break;
    if (pos + 1 < dict.size() && dict[pos] == '>' && dict[pos + 1] == '>') break;
    if (dict[pos] != '/') {
      const size_t next = SkipPdfValue(dict, pos);
      if (next <= pos) break;
      pos = next;
      continue;
    }
    const size_t nameStart = pos;
    ++pos;
    while (pos < dict.size() &&
           !EndsName(static_cast<unsigned char>(dict[pos]))) {
      ++pos;
    }
    const std::string_view name(dict.data() + nameStart, pos - nameStart);
    const size_t valueStart = SkipSpace(dict, pos);
    if (valueStart >= dict.size() ||
        (valueStart + 1 < dict.size() && dict[valueStart] == '>' &&
         dict[valueStart + 1] == '>')) {
      if (name == key) {
        size_t eraseEnd = pos;
        while (eraseEnd < dict.size() &&
               IsPdfSpace(static_cast<unsigned char>(dict[eraseEnd]))) {
          ++eraseEnd;
        }
        dict.erase(nameStart, eraseEnd - nameStart);
      }
      break;
    }
    const size_t valueEnd = SkipPdfValue(dict, valueStart);
    if (valueEnd <= valueStart) break;
    if (name == key) {
      size_t eraseEnd = valueEnd;
      while (eraseEnd < dict.size() &&
             IsPdfSpace(static_cast<unsigned char>(dict[eraseEnd]))) {
        ++eraseEnd;
      }
      dict.erase(nameStart, eraseEnd - nameStart);
      pos = nameStart;
    } else {
      pos = valueEnd;
    }
  }
  return dict;
}

}  // namespace pdf_flatten
