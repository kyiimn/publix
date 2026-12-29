// Unit test for PdfDom (FU-05): classic xref output, PDF 1.5+ normalization,
// inherited /Resources + /MediaBox, transparency scrubbing, and orphan GC.

#include "pdf_dom.hpp"

#include <cassert>
#include <cmath>
#include <cstdio>
#include <string>
#include <vector>

namespace {

std::vector<uint8_t> BuildSimplePdfWithOrphanSMask() {
  std::string out = "%PDF-1.4\n";
  auto add = [&](int oid, const std::string& body) {
    out += std::to_string(oid) + " 0 obj\n" + body + "\nendobj\n";
  };
  std::vector<size_t> offs(7, 0);
  offs[1] = out.size();
  add(1, "<< /Type /Catalog /Pages 2 0 R >>");
  offs[2] = out.size();
  add(2, "<< /Type /Pages /Kids [3 0 R] /Count 1 /MediaBox [0 0 200 200] /Resources << /ExtGState << /GS1 5 0 R >> >> >>");
  offs[3] = out.size();
  add(3, "<< /Type /Page /Parent 2 0 R /Contents 4 0 R >>");
  const std::string cs = "1 0 0 0 k 0 0 50 50 re f\n";
  offs[4] = out.size();
  add(4, "<< /Length " + std::to_string(cs.size()) + " >>\nstream\n" + cs + "\nendstream");
  offs[5] = out.size();
  add(5, "<< /Type /ExtGState /ca 0.5 /SMask 6 0 R /AIS true /TK true >>");
  const std::string sm = "abcd";
  offs[6] = out.size();
  add(6, "<< /Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceGray /BitsPerComponent 8 /Length 4 >>\nstream\n" + sm + "\nendstream");
  const size_t xref = out.size();
  out += "xref\n0 7\n0000000000 65535 f \n";
  for (int i = 1; i <= 6; ++i) {
    char buf[32];
    std::snprintf(buf, sizeof(buf), "%010zu 00000 n \n", offs[i]);
    out += buf;
  }
  out += "trailer\n<< /Size 7 /Root 1 0 R >>\nstartxref\n" +
         std::to_string(xref) + "\n%%EOF\n";
  return std::vector<uint8_t>(out.begin(), out.end());
}

std::vector<uint8_t> BuildTwoPagePdf() {
  std::string out = "%PDF-1.4\n";
  auto add = [&](int oid, const std::string& body) {
    out += std::to_string(oid) + " 0 obj\n" + body + "\nendobj\n";
  };
  std::vector<size_t> offs(7, 0);
  offs[1] = out.size();
  add(1, "<< /Type /Catalog /Pages 2 0 R /OutputIntents [<< /Type /OutputIntent /S /GTS_PDFX >>] >>");
  offs[2] = out.size();
  add(2, "<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 /MediaBox [0 0 200 200] /Resources << >> >>");
  offs[3] = out.size();
  add(3, "<< /Type /Page /Parent 2 0 R /Contents 5 0 R >>");
  offs[4] = out.size();
  add(4, "<< /Type /Page /Parent 2 0 R /Contents 6 0 R >>");
  const std::string page1 = "BT (PAGE1) Tj ET\n";
  const std::string page2 = "BT (PAGE2) Tj ET\n";
  offs[5] = out.size();
  add(5, "<< /Length " + std::to_string(page1.size()) + " >>\nstream\n" + page1 + "\nendstream");
  offs[6] = out.size();
  add(6, "<< /Length " + std::to_string(page2.size()) + " >>\nstream\n" + page2 + "\nendstream");
  const size_t xref = out.size();
  out += "xref\n0 7\n0000000000 65535 f \n";
  for (int i = 1; i <= 6; ++i) {
    char buf[32];
    std::snprintf(buf, sizeof(buf), "%010zu 00000 n \n", offs[i]);
    out += buf;
  }
  out += "trailer\n<< /Size 7 /Root 1 0 R >>\nstartxref\n" +
         std::to_string(xref) + "\n%%EOF\n";
  return std::vector<uint8_t>(out.begin(), out.end());
}

std::vector<uint8_t> BuildInlineExtGStatePdf() {
  std::string out = "%PDF-1.3\n";
  auto add = [&](int oid, const std::string& body) {
    out += std::to_string(oid) + " 0 obj\n" + body + "\nendobj\n";
  };
  std::vector<size_t> offs(5, 0);
  offs[1] = out.size();
  add(1, "<< /Type /Catalog /Pages 2 0 R >>");
  offs[2] = out.size();
  add(2, "<< /Type /Pages /Kids [3 0 R] /Count 1 /MediaBox [0 0 100 100] >>");
  offs[3] = out.size();
  add(3, "<< /Type /Page /Parent 2 0 R /Resources << /ExtGState << /GS1 << /Type /ExtGState /op true /OP true /ca 0.5 /BM /Multiply >> >> >> /Contents 4 0 R >>");
  const std::string cs = "1 0 0 0 k 0 0 10 10 re f\n";
  offs[4] = out.size();
  add(4, "<< /Length " + std::to_string(cs.size()) + " >>\nstream\n" + cs + "\nendstream");
  const size_t xref = out.size();
  out += "xref\n0 5\n0000000000 65535 f \n";
  for (int i = 1; i <= 4; ++i) {
    char buf[32];
    std::snprintf(buf, sizeof(buf), "%010zu 00000 n \n", offs[i]);
    out += buf;
  }
  out += "trailer\n<< /Size 5 /Root 1 0 R >>\nstartxref\n" +
         std::to_string(xref) + "\n%%EOF\n";
  return std::vector<uint8_t>(out.begin(), out.end());
}

bool Check(bool condition, const char* message) {
  if (!condition) {
    std::fprintf(stderr, "pdf_dom_test: %s\n", message);
  }
  return condition;
}

bool TestExtractSinglePage() {
  const auto bytes = BuildTwoPagePdf();
  pdf_flatten::PdfDom dom;
  std::string err;
  if (!Check(dom.LoadFromMemory(bytes, &err), "load two-page PDF") ||
      !Check(dom.PageCount() == 2, "two-page count")) {
    return false;
  }
  const double bbox[4] = {10.0, 20.0, 190.0, 180.0};
  std::vector<uint8_t> out;
  err.clear();
  if (!Check(!dom.ExtractSinglePage(-1, bbox, &out, "1.4", &err),
             "negative page index accepted") ||
      !Check(!err.empty(), "negative page error empty")) {
    return false;
  }
  err.clear();
  if (!Check(!dom.ExtractSinglePage(2, bbox, &out, "1.4", &err),
             "out-of-range page index accepted") ||
      !Check(!err.empty(), "out-of-range page error empty")) {
    return false;
  }
  err.clear();
  if (!Check(dom.ExtractSinglePage(1, bbox, &out, "1.4", &err),
             "extract page 2 failed")) {
    return false;
  }

  pdf_flatten::PdfDom extracted;
  if (!Check(extracted.LoadFromMemory(out, &err), "reload extracted PDF") ||
      !Check(extracted.PageCount() == 1, "extracted page count")) {
    return false;
  }
  const std::string content = extracted.ReadPageContent(0);
  if (!Check(content.find("PAGE2") != std::string::npos, "PAGE2 missing") ||
      !Check(content.find("PAGE1") == std::string::npos, "PAGE1 leaked")) {
    return false;
  }
  QPDFObjectHandle page = extracted.PageAt(0);
  if (!Check(page.isDictionary(), "extracted page not a dictionary") ||
      !Check(page.hasKey("/CropBox"), "/CropBox missing")) {
    return false;
  }
  QPDFObjectHandle crop = page.getKey("/CropBox");
  if (!Check(crop.isArray() && crop.getArrayNItems() == 4, "invalid /CropBox") ||
      !Check(std::fabs(crop.getArrayItem(0).getNumericValue() - bbox[0]) < 1e-6,
             "/CropBox llx") ||
      !Check(std::fabs(crop.getArrayItem(1).getNumericValue() - bbox[1]) < 1e-6,
             "/CropBox lly") ||
      !Check(std::fabs(crop.getArrayItem(2).getNumericValue() - bbox[2]) < 1e-6,
             "/CropBox urx") ||
      !Check(std::fabs(crop.getArrayItem(3).getNumericValue() - bbox[3]) < 1e-6,
             "/CropBox ury")) {
    return false;
  }
  if (!Check(extracted.GetRoot().hasKey("/OutputIntents"),
             "/OutputIntents missing")) {
    return false;
  }
  pdf_flatten::Rect mb{};
  if (!Check(extracted.ResolvePageMediaBox(0, &mb), "inherited MediaBox lost") ||
      !Check(mb.left == 0.0f && mb.right == 200.0f, "MediaBox mismatch")) {
    return false;
  }
  return true;
}

}  // namespace

int main() {
  const auto bytes = BuildSimplePdfWithOrphanSMask();
  pdf_flatten::PdfDom dom;
  std::string err;
  assert(dom.LoadFromMemory(bytes, &err));
  assert(!dom.IsEncrypted());
  assert(dom.PageCount() == 1);

  pdf_flatten::Rect mb{};
  assert(dom.ResolvePageMediaBox(0, &mb));
  assert(mb.left == 0.0f && mb.right == 200.0f && mb.top == 200.0f);

  QPDFObjectHandle res = dom.ResolvePageResources(0);
  assert(res.isDictionary() && res.hasKey("/ExtGState"));

  const std::string content = dom.ReadPageContent(0);
  assert(content.find("1 0 0 0 k") != std::string::npos);

  dom.ScrubTransparencyStructures();

  std::vector<uint8_t> out;
  assert(dom.WriteToMemory(&out, "1.3", &err));
  const std::string s(out.begin(), out.end());
  assert(s.rfind("%PDF-1.3", 0) == 0);
  assert(s.find("/ca") == std::string::npos);
  assert(s.find("/SMask") == std::string::npos);
  assert(s.find("/AIS") == std::string::npos);
  assert(s.find("/TK") == std::string::npos);
  assert(s.find("abcd") == std::string::npos);  // orphan SMask stream GC'd
  assert(s.find("/ObjStm") == std::string::npos);

  auto to_bytes = [](const std::string& text) {
    return std::vector<uint8_t>(text.begin(), text.end());
  };
  assert(pdf_flatten::PdfDom::NeedsDomNormalization(
      to_bytes("%PDF-1.5\n1 0 obj\n<< /Type\n/XRef >>\n")));
  assert(pdf_flatten::PdfDom::NeedsDomNormalization(
      to_bytes("%PDF-1.5\n1 0 obj\n<< /Type\t/XRef >>\n")));
  assert(pdf_flatten::PdfDom::NeedsDomNormalization(
      to_bytes("%PDF-1.5\n1 0 obj\n<< /Type /XRef >>\n")));
  assert(pdf_flatten::PdfDom::NeedsDomNormalization(
      to_bytes("%PDF-1.5\n1 0 obj\n<< /ObjStm 3 0 R >>\n")));
  assert(!pdf_flatten::PdfDom::NeedsDomNormalization(bytes));

  const std::string new_content = "1 0 0 0 k 0 0 10 10 re f\n";
  {
    pdf_flatten::PdfDom dom_flate;
    std::string err2;
    assert(dom_flate.LoadFromMemory(bytes, &err2));
    dom_flate.ReplacePageContent(0, new_content, true);
    std::vector<uint8_t> out_flate;
    assert(dom_flate.WriteToMemory(&out_flate, "1.4", &err2));
    const std::string text(out_flate.begin(), out_flate.end());
    assert(text.find("/FlateDecode") != std::string::npos);
    pdf_flatten::PdfDom roundtrip;
    assert(roundtrip.LoadFromMemory(out_flate, &err2));
    assert(roundtrip.ReadPageContent(0).find(new_content) != std::string::npos);
  }
  {
    pdf_flatten::PdfDom dom_plain;
    std::string err2;
    assert(dom_plain.LoadFromMemory(bytes, &err2));
    dom_plain.ReplacePageContent(0, new_content, false);
    std::vector<uint8_t> out_plain;
    assert(dom_plain.WriteToMemory(&out_plain, "1.4", &err2));
    const std::string text(out_plain.begin(), out_plain.end());
    assert(text.find(new_content) != std::string::npos);
    assert(text.find("/FlateDecode") == std::string::npos);
  }

  {
    pdf_flatten::PdfDom dom_inline;
    std::string err_inline;
    assert(dom_inline.LoadFromMemory(BuildInlineExtGStatePdf(), &err_inline));
    dom_inline.ScrubTransparencyStructures();
    std::vector<uint8_t> out_inline;
    assert(dom_inline.WriteToMemory(&out_inline, "1.3", &err_inline));
    const std::string text_inline(out_inline.begin(), out_inline.end());
    assert(text_inline.find("/op true") != std::string::npos);
    assert(text_inline.find("/OP true") != std::string::npos);
    assert(text_inline.find("/ca") == std::string::npos);
    assert(text_inline.find("/BM") == std::string::npos);
  }

  if (!TestExtractSinglePage()) return 1;

  std::printf("pdf_dom_test: PASS\n");
  return 0;
}
