// Bundled default CMYK ICC profile path resolver (ISO Coated v2) for
// PDF/X-1a Ghostscript rasterization.

#ifndef PDF_FLATTEN_CMYK_HPP_
#define PDF_FLATTEN_CMYK_HPP_

#include <cstdint>
#include <string>
#include <vector>

namespace pdf_flatten {

/// Resolves the path of the bundled default CMYK ICC profile
/// (ISO Coated v2, the PDF/X-1 default output intent). The candidates are
/// tried in precedence order:
///
///   1. `PDF_FLATTEN_ICC_CMYK` (runtime override; honoured verbatim when set),
///   2. `<exe_dir>/icc/ISOcoated_v2_eci.icc`,
///   3. `<exe_dir>/../icc/ISOcoated_v2_eci.icc` (the binary lives in build/),
///   4. `<exe_dir>/../../icc/ISOcoated_v2_eci.icc`,
///   5. `PDF_FLATTEN_ICC_DIR/ISOcoated_v2_eci.icc` (compile-time define; the
///      CMake build sets it to `packages/pdf-flatten/icc`).
///
/// No absolute path into another project/package is ever used.
///
/// @returns The first candidate that exists, a compile-time path when none of
///          the runtime candidates resolve, or an empty string when no
///          candidate is configured at all.
std::string DefaultCmykProfilePath();

/// Reads the profile at @ref DefaultCmykProfilePath into memory.
///
/// @param out Receives the raw ICC profile bytes.
/// @returns   true on success; false when no candidate resolves or the file
///            cannot be read.
bool LoadDefaultCmykProfile(std::vector<uint8_t>* out);

}  // namespace pdf_flatten

#endif  // PDF_FLATTEN_CMYK_HPP_
