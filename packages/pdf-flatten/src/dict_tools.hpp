// Dictionary text helpers shared by the transparency flattener.
//
// PDF dictionary values can be names, numbers, indirect references, booleans,
// nulls, literal/hex strings, arrays or nested dictionaries. `StripDictEntry`
// removes one top-level entry and its value without touching look-alike keys
// inside strings or nested dictionaries.

#ifndef PDF_FLATTEN_DICT_TOOLS_HPP_
#define PDF_FLATTEN_DICT_TOOLS_HPP_

#include <array>
#include <string>
#include <string_view>

namespace pdf_flatten {

/// ExtGState keys forbidden in PDF/X-1a (transparency, transfer/rendering intent).
inline constexpr std::array<const char*, 11> kForbiddenExtGStateKeys = {
    "/ca", "/CA", "/BM", "/SMask", "/HTP", "/AIS",
    "/TK", "/TR", "/TR2", "/HT", "/RI",
};

/// True for the PDF whitespace code points (PDF 1.3 §3.2.2):
/// NUL, HT, LF, FF, CR, SP.
///
/// @param c Byte to test.
/// @returns true when `c` is PDF whitespace.
bool IsPdfSpace(unsigned char c);

/// True for the PDF delimiter characters (PDF 1.3 §3.2.2):
/// `( ) < > [ ] { } / %`.
///
/// @param c Byte to test.
/// @returns true when `c` is a PDF delimiter.
bool IsPdfDelim(unsigned char c);

/// Removes `key` and its value from the top-level of a dictionary string.
///
/// Only top-level entries are considered: keys inside literal/hex strings or
/// nested dictionaries are left untouched, and `/ca` never matches `/CA`.
/// Whitespace after the removed value is consumed so the remaining text stays
/// a valid dictionary. A missing key returns the input unchanged.
///
/// @param dict Dictionary text, optionally including the surrounding `<<`/`>>`.
/// @param key  Entry name including the leading slash (e.g. `/SMask`).
/// @returns The dictionary text with the entry removed.
std::string StripDictEntry(std::string dict, std::string_view key);

/// Returns the offset just past one PDF value starting at `pos`.
///
/// Handles names, numbers, indirect references, booleans, nulls, literal and
/// hex strings, arrays and nested dictionaries. Unbalanced input returns the
/// text size so callers fail closed instead of mis-parsing. This is the
/// token-aware value skipper behind `StripDictEntry`; a caller can use it to
/// find the matching `>>` for a `<<` (dictionary) or the extent of any value.
///
/// @param text Dictionary text.
/// @param pos  Offset of the value's first byte (leading whitespace allowed).
/// @returns Offset just past the value.
size_t SkipPdfValue(std::string_view text, size_t pos);

}  // namespace pdf_flatten

#endif  // PDF_FLATTEN_DICT_TOOLS_HPP_
