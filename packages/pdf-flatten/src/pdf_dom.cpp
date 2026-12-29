#include "pdf_dom.hpp"

#include "dict_tools.hpp"

#include <qpdf/Buffer.hh>
#include <qpdf/QPDFPageDocumentHelper.hh>
#include <qpdf/QPDFPageObjectHelper.hh>
#include <qpdf/QPDFWriter.hh>

#include <zlib.h>
#include <limits>

#include <algorithm>
#include <cstring>
#include <exception>
#include <set>
#include <stdexcept>
#include <string_view>

namespace pdf_flatten {

namespace {

bool IsPdfWhitespace(unsigned char c) {
  return c == 0x00 || c == 0x09 || c == 0x0A || c == 0x0C || c == 0x0D ||
         c == 0x20;
}

bool IsPdfDelimiter(unsigned char c) {
  switch (c) {
    case '(':
    case ')':
    case '<':
    case '>':
    case '[':
    case ']':
    case '{':
    case '}':
    case '/':
    case '%':
      return true;
    default:
      return false;
  }
}

bool HasTypeXRefToken(std::string_view sv) {
  size_t pos = 0;
  while ((pos = sv.find("/Type", pos)) != std::string_view::npos) {
    const size_t after = pos + 5;
    if (after < sv.size()) {
      const unsigned char next = static_cast<unsigned char>(sv[after]);
      if (!IsPdfWhitespace(next) && !IsPdfDelimiter(next)) {
        pos = after;
        continue;
      }
    }
    size_t p = after;
    while (p < sv.size() && IsPdfWhitespace(static_cast<unsigned char>(sv[p]))) {
      ++p;
    }
    if (sv.compare(p, 5, "/XRef") == 0) {
      const size_t xe = p + 5;
      if (xe >= sv.size() ||
          IsPdfWhitespace(static_cast<unsigned char>(sv[xe])) ||
          IsPdfDelimiter(static_cast<unsigned char>(sv[xe]))) {
        return true;
      }
    }
    pos = after;
  }
  return false;
}

bool KeyEqualsName(QPDFObjectHandle dict, const char* key, const char* name) {
  if (!dict.isDictionary() || !dict.hasKey(key)) return false;
  QPDFObjectHandle v = dict.getKey(key);
  return v.isName() && v.getName() == name;
}

bool IsAllowedTransferValue(QPDFObjectHandle v, bool allow_default) {
  if (!v.isInitialized() || v.isNull()) return true;
  if (!v.isName()) return false;
  const std::string name = v.getName();
  return name == "/Identity" || (allow_default && name == "/Default");
}

bool ValidateExtGStateTransfers(QPDFObjectHandle gs, std::string* err) {
  if (!gs.isDictionary()) return true;
  for (const char* key : {"/TR", "/TR2"}) {
    if (!gs.hasKey(key)) continue;
    QPDFObjectHandle v = gs.getKey(key);
    const bool allow_default = std::string_view(key) == "/TR2";
    if (!IsAllowedTransferValue(v, allow_default)) {
      if (err != nullptr) {
        *err = "PDF/X-1a forbids non-identity ExtGState " + std::string(key) +
               " transfer functions (ISO 15930-1:2001 §6.5)";
      }
      return false;
    }
  }
  return true;
}

void ScrubExtGStateHandle(QPDFObjectHandle gs) {
  if (!gs.isDictionary()) return;
  for (const char* key : kForbiddenExtGStateKeys) {
    if (gs.hasKey(key)) {
      gs.removeKey(key);
    }
  }
}

void ScrubResourcesInlineExtGState(QPDFObjectHandle res) {
  if (!res.isDictionary() || !res.hasKey("/ExtGState")) return;
  QPDFObjectHandle gs_map = res.getKey("/ExtGState");
  if (!gs_map.isDictionary()) return;
  for (const std::string& key : gs_map.getKeys()) {
    QPDFObjectHandle gs = gs_map.getKey(key);
    if (gs.isDictionary()) {
      ScrubExtGStateHandle(gs);
    }
  }
}

bool HasExtGStateKeys(QPDFObjectHandle dict) {
  if (!dict.isDictionary()) return false;
  bool saw_signature = false;
  for (const char* key : {"/BM", "/ca", "/CA", "/SMask", "/TR", "/TR2",
                          "/HT", "/RI", "/HTP", "/TK", "/AIS", "/OP", "/op",
                          "/OPM"}) {
    if (!dict.hasKey(key)) continue;
    QPDFObjectHandle v = dict.getKey(key);
    // A resource map (e.g. `/ExtGState << /ca 12 0 R >>`) has dictionary
    // children for keys that collide with ExtGState entry names; its value
    // types do not match the ExtGState key signatures.
    if (v.isDictionary()) {
      if (std::string(key) == "/SMask" || std::string(key) == "/TR" ||
          std::string(key) == "/TR2" || std::string(key) == "/HT") {
        saw_signature = true;
        continue;
      }
      return false;
    }
    bool matches = false;
    const std::string k(key);
    if (k == "/ca" || k == "/CA" || k == "/OPM") {
      matches = v.isNumber();
    } else if (k == "/BM") {
      matches = v.isName() || v.isArray();
    } else if (k == "/AIS" || k == "/TK" || k == "/op" || k == "/OP") {
      matches = v.isBool();
    } else if (k == "/SMask") {
      matches = v.isName() || v.isDictionary();
    } else if (k == "/TR" || k == "/TR2") {
      matches = v.isName() || v.isArray() || v.isDictionary();
    } else if (k == "/HT") {
      matches = v.isName() || v.isDictionary() || v.isStream();
    } else if (k == "/RI") {
      matches = v.isName();
    } else if (k == "/HTP") {
      matches = v.isArray();
    }
    if (!matches) return false;
    saw_signature = true;
  }
  return saw_signature;
}

void ScrubInlineExtGStateValueImpl(QPDFObjectHandle val,
                                   std::set<QPDFObjGen>* visited_oids,
                                   int depth) {
  if (!val.isInitialized() || depth > 32) return;
  if (val.isIndirect()) {
    const QPDFObjGen og = val.getObjGen();
    if (og.getObj() != 0 && !visited_oids->insert(og).second) return;
  }
  if (val.isDictionary()) {
    if (HasExtGStateKeys(val)) {
      ScrubExtGStateHandle(val);
    } else {
      for (const std::string& key : val.getKeys()) {
        QPDFObjectHandle child = val.getKey(key);
        if (child.isDictionary() || child.isIndirect()) {
          ScrubInlineExtGStateValueImpl(child, visited_oids, depth + 1);
        }
      }
    }
  } else if (val.isArray()) {
    const int n = val.getArrayNItems();
    for (int i = 0; i < n; ++i) {
      ScrubInlineExtGStateValueImpl(val.getArrayItem(i), visited_oids, depth + 1);
    }
  }
}

void ScrubInlineExtGStateValue(QPDFObjectHandle val) {
  std::set<QPDFObjGen> visited_oids;
  ScrubInlineExtGStateValueImpl(val, &visited_oids, 0);
}

bool ValidateExtGStateTransfersRecursive(QPDFObjectHandle obj,
                                          std::set<QPDFObjGen>* visited,
                                          std::string* err) {
  if (!obj.isInitialized()) return true;
  if (obj.isIndirect()) {
    const QPDFObjGen og = obj.getObjGen();
    if (og.getObj() != 0 && !visited->insert(og).second) return true;
  }
  if (obj.isStream()) {
    QPDFObjectHandle d = obj.getDict();
    if (HasExtGStateKeys(d) || KeyEqualsName(d, "/Type", "/ExtGState")) {
      if (!ValidateExtGStateTransfers(d, err)) return false;
    }
    for (const std::string& key : d.getKeys()) {
      if (!ValidateExtGStateTransfersRecursive(d.getKey(key), visited, err)) {
        return false;
      }
    }
    return true;
  }
  if (obj.isDictionary()) {
    if ((KeyEqualsName(obj, "/Type", "/ExtGState") || HasExtGStateKeys(obj)) &&
        !ValidateExtGStateTransfers(obj, err)) {
      return false;
    }
    for (const std::string& key : obj.getKeys()) {
      if (!ValidateExtGStateTransfersRecursive(obj.getKey(key), visited, err)) {
        return false;
      }
    }
    return true;
  }
  if (obj.isArray()) {
    const int n = obj.getArrayNItems();
    for (int i = 0; i < n; ++i) {
      if (!ValidateExtGStateTransfersRecursive(obj.getArrayItem(i), visited,
                                               err)) {
        return false;
      }
    }
  }
  return true;
}

void ScrubObjectRecursive(QPDFObjectHandle obj, std::set<QPDFObjGen>* visited) {
  if (!obj.isInitialized()) return;
  if (obj.isIndirect()) {
    if (!visited->insert(obj.getObjGen()).second) return;
  }
  if (obj.isStream()) {
    QPDFObjectHandle d = obj.getDict();
    const bool is_form = KeyEqualsName(d, "/Subtype", "/Form");
    const bool is_image = KeyEqualsName(d, "/Subtype", "/Image");
    const bool is_pattern =
        KeyEqualsName(d, "/Type", "/Pattern") || d.hasKey("/PatternType");
    if (is_form || is_image || is_pattern) {
      if (d.hasKey("/Group")) d.removeKey("/Group");
    }
    if (is_image) {
      for (const char* key : {"/SMask", "/Matte", "/SMaskInData"}) {
        if (d.hasKey(key)) d.removeKey(key);
      }
    }
    if (d.hasKey("/Resources")) {
      ScrubResourcesInlineExtGState(d.getKey("/Resources"));
    }
    ScrubObjectRecursive(d, visited);
    return;
  }
  if (obj.isDictionary()) {
    const bool is_extgstate = KeyEqualsName(obj, "/Type", "/ExtGState") ||
                              HasExtGStateKeys(obj);
    const bool is_page = KeyEqualsName(obj, "/Type", "/Page");
    const bool is_pattern =
        KeyEqualsName(obj, "/Type", "/Pattern") || obj.hasKey("/PatternType");
    if (is_extgstate) {
      ScrubExtGStateHandle(obj);
    }
    if (obj.hasKey("/ExtGState")) {
      ScrubInlineExtGStateValue(obj.getKey("/ExtGState"));
    }
    if (is_page || is_pattern) {
      if (obj.hasKey("/Group")) obj.removeKey("/Group");
    }
    if (obj.hasKey("/Resources")) {
      ScrubResourcesInlineExtGState(obj.getKey("/Resources"));
    }
    for (const std::string& key : obj.getKeys()) {
      ScrubObjectRecursive(obj.getKey(key), visited);
    }
    return;
  }
  if (obj.isArray()) {
    const int n = obj.getArrayNItems();
    for (int i = 0; i < n; ++i) {
      ScrubObjectRecursive(obj.getArrayItem(i), visited);
    }
  }
}

}  // namespace

PdfDom::PdfDom() = default;
PdfDom::~PdfDom() = default;

bool PdfDom::LoadFromMemory(const std::vector<uint8_t>& bytes,
                            std::string* err) {
  if (bytes.empty()) {
    if (err != nullptr) *err = "empty PDF input";
    return false;
  }
  try {
    qpdf_ = std::make_unique<QPDF>();
    qpdf_->processMemoryFile(
        "memory.pdf", reinterpret_cast<const char*>(bytes.data()),
        bytes.size(), "");
    encrypted_ = qpdf_->isEncrypted();
    pages_.clear();
    QPDFPageDocumentHelper dh(*qpdf_);
    for (QPDFPageObjectHelper& ph : dh.getAllPages()) {
      pages_.push_back(ph.getObjectHandle());
    }
    return true;
  } catch (const std::exception& e) {
    if (err != nullptr) *err = e.what();
    qpdf_.reset();
    pages_.clear();
    return false;
  }
}

bool PdfDom::IsEncrypted() const { return encrypted_; }

int PdfDom::PageCount() const { return static_cast<int>(pages_.size()); }

QPDFObjectHandle PdfDom::PageAt(int index) {
  if (index < 0 || index >= static_cast<int>(pages_.size())) {
    return QPDFObjectHandle::newNull();
  }
  return pages_[static_cast<size_t>(index)];
}

QPDFObjectHandle PdfDom::GetRoot() {
  return qpdf_ ? qpdf_->getRoot() : QPDFObjectHandle::newNull();
}

QPDFObjectHandle PdfDom::GetTrailer() {
  return qpdf_ ? qpdf_->getTrailer() : QPDFObjectHandle::newNull();
}

QPDFObjectHandle PdfDom::ResolvePageResources(int page_index) {
  if (page_index < 0 || page_index >= static_cast<int>(pages_.size())) {
    return QPDFObjectHandle::newNull();
  }
  QPDFPageObjectHelper ph(pages_[static_cast<size_t>(page_index)]);
  QPDFObjectHandle res = ph.getAttribute("/Resources", /*copy_if_shared=*/false);
  return res.isDictionary() ? res : QPDFObjectHandle::newNull();
}

bool PdfDom::ResolvePageMediaBox(int page_index, Rect* out) {
  if (out == nullptr || page_index < 0 ||
      page_index >= static_cast<int>(pages_.size())) {
    return false;
  }
  QPDFPageObjectHelper ph(pages_[static_cast<size_t>(page_index)]);
  QPDFObjectHandle mb = ph.getMediaBox(/*copy_if_shared=*/false);
  if (!mb.isArray() || mb.getArrayNItems() < 4) return false;
  const double x0 = mb.getArrayItem(0).getNumericValue();
  const double y0 = mb.getArrayItem(1).getNumericValue();
  const double x1 = mb.getArrayItem(2).getNumericValue();
  const double y1 = mb.getArrayItem(3).getNumericValue();
  out->left = static_cast<float>(std::min(x0, x1));
  out->bottom = static_cast<float>(std::min(y0, y1));
  out->right = static_cast<float>(std::max(x0, x1));
  out->top = static_cast<float>(std::max(y0, y1));
  return out->right > out->left && out->top > out->bottom;
}

std::string PdfDom::ReadPageContent(int page_index) {
  if (page_index < 0 || page_index >= static_cast<int>(pages_.size())) {
    return {};
  }
  QPDFPageObjectHelper ph(pages_[static_cast<size_t>(page_index)]);
  std::string out;
  for (QPDFObjectHandle& cs : ph.getPageContents()) {
    if (!cs.isStream()) continue;
    auto buf = cs.getStreamData(qpdf_dl_generalized);
    if (buf && buf->getSize() > 0) {
      if (!out.empty()) out += '\n';
      out.append(reinterpret_cast<const char*>(buf->getBuffer()),
                 buf->getSize());
    }
  }
  return out;
}

void PdfDom::ReplacePageContent(int page_index, const std::string& content_ops,
                                bool compress) {
  if (!qpdf_ || page_index < 0 ||
      page_index >= static_cast<int>(pages_.size())) {
    return;
  }
  QPDFObjectHandle s;
  if (compress) {
    if (content_ops.size() > static_cast<size_t>(std::numeric_limits<uLong>::max())) {
      return;
    }
    uLongf dest_len = compressBound(static_cast<uLong>(content_ops.size()));
    std::string compressed(static_cast<size_t>(dest_len), '\0');
    const int zrc = compress2(
        reinterpret_cast<Bytef*>(compressed.data()), &dest_len,
        reinterpret_cast<const Bytef*>(content_ops.data()),
        static_cast<uLong>(content_ops.size()), Z_BEST_COMPRESSION);
    if (zrc != Z_OK) {
      throw std::runtime_error("zlib compress2 failed");
    }
    compressed.resize(static_cast<size_t>(dest_len));
    s = qpdf_->newStream();
    s.replaceStreamData(compressed, QPDFObjectHandle::newName("/FlateDecode"),
                        QPDFObjectHandle::newNull());
  } else {
    s = qpdf_->newStream(content_ops);
  }
  pages_[static_cast<size_t>(page_index)].replaceKey("/Contents", s);
}

std::string PdfDom::AddImageXObject(int page_index,
                                    QPDFObjectHandle img_stream,
                                    const std::string& name_prefix) {
  if (!qpdf_ || page_index < 0 ||
      page_index >= static_cast<int>(pages_.size())) {
    return {};
  }
  QPDFObjectHandle page = pages_[static_cast<size_t>(page_index)];
  QPDFObjectHandle res;
  if (page.hasKey("/Resources") && page.getKey("/Resources").isDictionary()) {
    res = page.getKey("/Resources");
  } else {
    res = QPDFObjectHandle::newDictionary();
    page.replaceKey("/Resources", res);
  }
  QPDFObjectHandle xobjs;
  if (res.hasKey("/XObject") && res.getKey("/XObject").isDictionary()) {
    xobjs = res.getKey("/XObject");
  } else {
    xobjs = QPDFObjectHandle::newDictionary();
    res.replaceKey("/XObject", xobjs);
  }
  std::string name;
  for (int idx = 0;; ++idx) {
    name = name_prefix + std::to_string(idx);
    if (!xobjs.hasKey("/" + name)) break;
  }
  xobjs.replaceKey("/" + name, img_stream);
  return name;
}

bool PdfDom::ScrubTransparencyStructures(std::string* err) {
  if (!qpdf_) {
    if (err != nullptr) *err = "PdfDom not loaded";
    return false;
  }
  std::set<QPDFObjGen> visited;
  if (!ValidateExtGStateTransfersRecursive(qpdf_->getRoot(), &visited, err)) {
    return false;
  }
  visited.clear();
  ScrubObjectRecursive(qpdf_->getRoot(), &visited);
  return true;
}

std::vector<uint8_t> ExtractOutputIntentIccProfile(
    const std::vector<uint8_t>& pdf_bytes) {
  if (pdf_bytes.empty()) return {};
  try {
    QPDF qpdf;
    qpdf.processMemoryFile(
        "memory.pdf", reinterpret_cast<const char*>(pdf_bytes.data()),
        pdf_bytes.size(), "");
    if (qpdf.isEncrypted()) return {};
    QPDFObjectHandle root = qpdf.getRoot();
    if (!root.isDictionary() || !root.hasKey("/OutputIntents")) return {};
    QPDFObjectHandle intents = root.getKey("/OutputIntents");
    if (!intents.isArray()) return {};
    const int n = intents.getArrayNItems();
    for (int i = 0; i < n; ++i) {
      QPDFObjectHandle item = intents.getArrayItem(i);
      if (!item.isDictionary()) continue;
      QPDFObjectHandle s = item.getKey("/S");
      if (!s.isName() || s.getName() != "/GTS_PDFX") continue;
      if (!item.hasKey("/DestOutputProfile")) continue;
      QPDFObjectHandle profile = item.getKey("/DestOutputProfile");
      if (!profile.isStream()) continue;
      std::shared_ptr<Buffer> data = profile.getStreamData(qpdf_dl_all);
      if (!data || data->getSize() < 128) continue;
      std::vector<uint8_t> out(data->getBuffer(),
                               data->getBuffer() + data->getSize());
      if (out[36] != 'a' || out[37] != 'c' || out[38] != 's' ||
          out[39] != 'p') {
        continue;
      }
      return out;
    }
  } catch (...) {
    return {};
  }
  return {};
}

bool PdfDom::NeedsDomNormalization(const std::vector<uint8_t>& bytes) {
  const std::string_view sv(reinterpret_cast<const char*>(bytes.data()),
                            bytes.size());
  return sv.find("/ObjStm") != std::string_view::npos ||
         HasTypeXRefToken(sv);
}

bool PdfDom::ExtractSinglePage(int page_index, const double* bbox,
                               std::vector<uint8_t>* out,
                               const std::string& pdf_version,
                               std::string* err) {
  if (!qpdf_ || out == nullptr) {
    if (err != nullptr) *err = "PdfDom not loaded";
    return false;
  }
  if (page_index < 0 || static_cast<size_t>(page_index) >= pages_.size()) {
    if (err != nullptr) *err = "invalid page index for ExtractSinglePage";
    return false;
  }
  try {
    QPDFPageDocumentHelper dh(*qpdf_);
    dh.pushInheritedAttributesToPage();
    std::vector<QPDFPageObjectHelper> all_pages = dh.getAllPages();
    if (static_cast<size_t>(page_index) >= all_pages.size()) {
      if (err != nullptr) *err = "invalid page index for ExtractSinglePage";
      return false;
    }
    QPDFPageObjectHelper target = all_pages[static_cast<size_t>(page_index)];
    for (size_t i = all_pages.size(); i-- > 0;) {
      if (static_cast<int>(i) == page_index) continue;
      dh.removePage(all_pages[i]);
    }
    if (bbox != nullptr) {
      QPDFObjectHandle cb = QPDFObjectHandle::newArray();
      cb.appendItem(QPDFObjectHandle::newReal(bbox[0], 4));
      cb.appendItem(QPDFObjectHandle::newReal(bbox[1], 4));
      cb.appendItem(QPDFObjectHandle::newReal(bbox[2], 4));
      cb.appendItem(QPDFObjectHandle::newReal(bbox[3], 4));
      target.getObjectHandle().replaceKey("/CropBox", cb);
    }
    pages_.clear();
    pages_.push_back(target.getObjectHandle());
    return WriteToMemory(out, pdf_version, err);
  } catch (const std::exception& e) {
    if (err != nullptr) *err = e.what();
    return false;
  }
}

bool PdfDom::WriteToMemory(std::vector<uint8_t>* out,
                           const std::string& pdf_version,
                           std::string* err) {
  if (!qpdf_ || out == nullptr) {
    if (err != nullptr) *err = "PdfDom not loaded";
    return false;
  }
  try {
    QPDFWriter w(*qpdf_);
    w.setOutputMemory();
    w.setObjectStreamMode(qpdf_o_disable);     // Classic xref (PDF/X-1a required)
    w.setStreamDataMode(qpdf_s_preserve);      // Keep existing streams lossless
    w.setPreserveUnreferencedObjects(false);   // Automatic orphan GC (FU-04)
    w.forcePDFVersion(pdf_version);
    w.write();
    std::unique_ptr<Buffer> buf(w.getBuffer());
    out->assign(buf->getBuffer(), buf->getBuffer() + buf->getSize());
    return true;
  } catch (const std::exception& e) {
    if (err != nullptr) *err = e.what();
    return false;
  }
}

}  // namespace pdf_flatten
