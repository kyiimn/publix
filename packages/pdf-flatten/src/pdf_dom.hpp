// libqpdf-based PDF DOM adapter (FU-05 / FU-06).
//
// Replaces fragile string-scanning PDF parsing and serialization for PDF 1.5+
// (/XRef streams, /ObjStm compressed objects), multi-level indirect references,
// DOM-level transparency scrubbing, and automatic unreferenced-object GC.

#ifndef PDF_FLATTEN_PDF_DOM_HPP_
#define PDF_FLATTEN_PDF_DOM_HPP_

#include "rect.hpp"

#include <qpdf/QPDF.hh>
#include <qpdf/QPDFObjectHandle.hh>

#include <cstdint>
#include <memory>
#include <string>
#include <vector>

namespace pdf_flatten {

/// Extracts the decoded ICC profile bytes from the first `/GTS_PDFX`
/// `/OutputIntents` entry's `/DestOutputProfile` stream. Returns an empty
/// vector when absent, unreadable, or the profile header is invalid.
std::vector<uint8_t> ExtractOutputIntentIccProfile(
    const std::vector<uint8_t>& pdf_bytes);

/// High-level wrapper around `libqpdf` for reading, modifying, scrubbing, and
/// serializing classic-xref PDF/X-1a-safe output.
class PdfDom {
 public:
  PdfDom();
  ~PdfDom();

  PdfDom(const PdfDom&) = delete;
  PdfDom& operator=(const PdfDom&) = delete;

  /// Loads a PDF from raw memory bytes.
  ///
  /// @param bytes PDF bytes.
  /// @param err   Optional error message receiver.
  /// @returns true on success.
  bool LoadFromMemory(const std::vector<uint8_t>& bytes,
                      std::string* err = nullptr);

  bool IsEncrypted() const;
  int PageCount() const;
  QPDFObjectHandle PageAt(int index);
  QPDFObjectHandle GetRoot();
  QPDFObjectHandle GetTrailer();

  /// Resolves inherited `/Resources` dictionary for `page_index`.
  QPDFObjectHandle ResolvePageResources(int page_index);

  /// Resolves inherited `/MediaBox` rectangle for `page_index`.
  bool ResolvePageMediaBox(int page_index, Rect* out);

  /// Concatenates decoded content stream bytes for `page_index`.
  std::string ReadPageContent(int page_index);

  /// Replaces `page_index` content streams with a single stream.
  void ReplacePageContent(int page_index, const std::string& content_ops,
                          bool compress = true);

  /// Adds an Image XObject stream to `page_index`'s `/Resources /XObject`
  /// map and returns the assigned resource name (without leading slash).
  std::string AddImageXObject(int page_index, QPDFObjectHandle img_stream,
                              const std::string& name_prefix = "ImFlat");

  /// Strips PDF 1.4 transparency keys across all reachable objects via the DOM
  /// (`/ca`, `/CA`, `/BM`, `/SMask`, `/HTP`, `/AIS`, `/TK`, `/Group`, `/Matte`,
  /// `/SMaskInData`).
  ///
  /// Before scrubbing, validates that every ExtGState `/TR`/`/TR2` transfer
  /// function is absent, `/Identity`, or `/TR2 /Default`. Non-identity transfer
  /// functions are rejected fail-closed (ISO 15930-1:2001 §6.5) instead of
  /// being silently deleted.
  ///
  /// @param err Optional error message receiver.
  /// @returns false when a non-identity transfer function is present; the DOM
  ///          is left unmodified in that case.
  bool ScrubTransparencyStructures(std::string* err = nullptr);

  /// True when the raw bytes contain `/ObjStm` or `/XRef` (PDF 1.5+ xref).
  static bool NeedsDomNormalization(const std::vector<uint8_t>& bytes);

  /// Extracts a single page (`page_index`, 0-based) into a standalone 1-page
  /// PDF while preserving document-level Catalog entries such as
  /// `/OutputIntents`. When `bbox` (`{llx, lly, urx, ury}`) is non-null,
  /// replaces the target page's `/CropBox` with `bbox`.
  ///
  /// Note: Mutates the loaded `PdfDom` in place by removing all other pages.
  ///
  /// @param page_index  0-based page index to retain.
  /// @param bbox        Optional 4-double CropBox rectangle, or nullptr.
  /// @param out         Destination byte vector.
  /// @param pdf_version Target PDF version header (default "1.4").
  /// @param err         Optional error message receiver.
  /// @returns true on success.
  bool ExtractSinglePage(int page_index, const double* bbox,
                         std::vector<uint8_t>* out,
                         const std::string& pdf_version = "1.4",
                         std::string* err = nullptr);

  /// Serializes to a classic xref PDF with unreferenced objects pruned.
  ///
  /// @param out         Destination byte vector.
  /// @param pdf_version Target header version (e.g. "1.3" for PDF/X-1a, "1.4").
  /// @param err         Optional error message receiver.
  /// @returns true on success.
  bool WriteToMemory(std::vector<uint8_t>* out,
                     const std::string& pdf_version = "1.4",
                     std::string* err = nullptr);

 private:
  std::unique_ptr<QPDF> qpdf_;
  bool encrypted_ = false;
  std::vector<QPDFObjectHandle> pages_;
};

}  // namespace pdf_flatten

#endif  // PDF_FLATTEN_PDF_DOM_HPP_
