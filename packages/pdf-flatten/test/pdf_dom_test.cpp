// Unit test for PdfDom (FU-05): classic xref output, PDF 1.5+ normalization,
// inherited /Resources + /MediaBox, transparency scrubbing, and orphan GC.

#include "pdf_dom.hpp"

#include <cassert>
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

  std::printf("pdf_dom_test: PASS\n");
  return 0;
}
