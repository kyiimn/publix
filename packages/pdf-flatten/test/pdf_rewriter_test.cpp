#include "../src/pdf_rewriter.cpp"
#include "../src/native_cmyk_raster.cpp"

#include <qpdf/QPDF.hh>

#include <fstream>
#include <cmath>
#include <iostream>
#include <iterator>
#include <string>
#include <vector>

using namespace pdf_flatten;

namespace {

int fail(const char* message) {
  std::cerr << "pdf_rewriter_test: " << message << "\n";
  return 1;
}

std::vector<uint8_t> BuildIccPdf(const std::vector<uint8_t>& icc,
                                 bool include_intent = true,
                                 bool gts_pdfx = true,
                                 bool corrupt_first_intent = false) {
  std::string out = "%PDF-1.4\n";
  std::vector<size_t> offs = {0};
  auto add_obj = [&](const std::string& body) {
    offs.push_back(out.size());
    out += std::to_string(offs.size() - 1) + " 0 obj\n" + body + "\nendobj\n";
  };
  const std::string content =
      "q /CS_RGB cs 0.5 scn 0 0 100 100 re f Q\n";
  const std::string page_res =
      "<< /ColorSpace << /CS_RGB 7 0 R >> >>";
  add_obj("<< /Type /Catalog /Pages 2 0 R" +
          std::string(include_intent
                          ? (corrupt_first_intent
                                 ? " /OutputIntents [9 0 R 5 0 R]"
                                 : " /OutputIntents [5 0 R]")
                          : "") +
          " >>");
  add_obj("<< /Type /Pages /Kids [3 0 R] /Count 1 >>");
  add_obj("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] "
          "/Resources " + page_res + " /Contents 4 0 R >>");
  add_obj("<< /Length " + std::to_string(content.size()) + " >>\nstream\n" +
          content + "endstream");
  add_obj("<< /Type /OutputIntent /S /" +
          std::string(gts_pdfx ? "GTS_PDFX" : "GTS_PDFA") +
          " /DestOutputProfile 6 0 R >>");
  if (include_intent) {
    std::string stream_body = "<< /N 4 /Length " +
                              std::to_string(icc.size()) + " >>\nstream\n";
    stream_body.append(reinterpret_cast<const char*>(icc.data()), icc.size());
    stream_body += "\nendstream";
    add_obj(stream_body);
  } else {
    add_obj("<< /Length 0 >>\nstream\nendstream");
  }
  add_obj("[/Separation /RgbSpot /DeviceRGB 8 0 R]");
  add_obj("<< /FunctionType 2 /Domain [0 1] /C0 [0 0 0] /C1 [1 0 0] /N 1 >>");
  if (corrupt_first_intent) {
    add_obj("<< /Type /OutputIntent /S /GTS_PDFX /DestOutputProfile 10 0 R >>");
    const std::string bad_icc(128, '\0');
    add_obj("<< /N 4 /Length " + std::to_string(bad_icc.size()) +
            " >>\nstream\n" + bad_icc + "\nendstream");
  }
  const size_t xref = out.size();
  out += "xref\n0 " + std::to_string(offs.size()) + "\n";
  out += "0000000000 65535 f \n";
  for (size_t i = 1; i < offs.size(); ++i) {
    char buf[32];
    std::snprintf(buf, sizeof(buf), "%010zu 00000 n \n", offs[i]);
    out += buf;
  }
  out += "trailer\n<< /Size " + std::to_string(offs.size()) +
         " /Root 1 0 R >>\nstartxref\n" + std::to_string(xref) +
         "\n%%EOF\n";
  return std::vector<uint8_t>(out.begin(), out.end());
}

}  // namespace

int main() {
  {
    for (const double gray : {-0.5, 1.5}) {
      const std::vector<double> rgb(3, gray);
      const auto clipped = BlendColor(rgb, rgb, Blend::kColor);
      if (clipped != std::vector<double>(3, gray < 0.0 ? 0.0 : 1.0)) {
        return fail("WU-P9-23: degenerate ClipColor produced an invalid channel");
      }
    }
    ScopedTempDir tmp;
    if (!tmp.valid()) return fail("WU-P9-23: temporary PAM fixture directory");
    const auto path = tmp.path() + "/large.pam";
    std::ofstream(path) << "P7\nWIDTH 100000\nHEIGHT 100000\nDEPTH 4\nMAXVAL 255\nENDHDR\n";
    int width = 0, height = 0;
    std::vector<uint8_t> pixels;
    std::string error;
    if (ParsePamCmyk(path, &width, &height, &pixels, &error) || !pixels.empty() ||
        error.find("safe memory limit") == std::string::npos) {
      return fail("WU-P9-23: oversized PAM reached allocation");
    }
  }
  {
    Obj curve;
    curve.oid = 7;
    curve.is_stream = true;
    curve.dict = "<< /FunctionType 4 /Domain [0 1] /Range [0 1 0 1 0 1 0 1] >>";
    curve.raw_stream = "{ dup mul 0 0 0 }";
    ColorSpaceInfo info;
    info.sep_fn_oid = curve.oid;
    info.tint_c0 = {0, 0, 0, 0};
    info.tint_c1 = {1, 0, 0, 0};
    std::vector<Obj> objs{curve};
    std::map<std::string, ColorSpaceInfo> inks{{"Spot", info}};
    std::map<std::string, std::string> cache;
    if (!RegisterDeviceNColorSpace(1, &objs, {"Spot"}, inks, &cache).empty() ||
        objs.size() != 1 || !cache.empty()) {
      return fail("WU-P9-22: calculator curve was replaced with endpoint interpolation");
    }
    std::vector<double> out;
    if (!EvalSpotToProcess(7, Space::kCMYK, info.tint_c0, info.tint_c1, 1, 0.5, &objs, &out) ||
        out != std::vector<double>{0.25, 0, 0, 0}) {
      return fail("WU-P9-22: exact evaluation after DeviceN synthesis rejection");
    }
    objs.front().is_stream = false;
    objs.front().dict = "<< /FunctionType 2 /Domain [0 1] /N 1 /C0 [0 0 0 0] /C1 [1 0 0 0] >>";
    int oid = -1;
    if (RegisterDeviceNColorSpace(1, &objs, {"Spot"}, inks, &cache, true, nullptr, &oid).empty() ||
        oid < 0 || FindObj(&objs, oid)->dict.find("/Black /Spot") == std::string::npos) {
      return fail("WU-P9-22: process and spot names lack a separator");
    }
  }
  {
    Obj page;
    page.dict = "<< /Resources << /Shading << /Sh 2 0 R >> >> >>";
    Obj shading;
    shading.oid = 2;
    shading.dict = "<< /ShadingType 3 /Coords [50 50 10 50 50 40] "
                   "/ColorSpace 3 0 R /Function 4 0 R >>";
    Obj cs;
    cs.oid = 3;
    cs.dict = "/DeviceRGB";
    Obj fn;
    fn.oid = 4;
    fn.dict = "<< /FunctionType 2 /Domain [0 1] /N 1 /C0 [0 0.5 1] /C1 [1 0.5 0] >>";
    std::vector<Obj> objs{shading, cs, fn};
    Rect bounds;
    if (!ShadingBounds(&page, &objs, "Sh", &bounds) || bounds.left != 10 ||
        bounds.bottom != 10 || bounds.right != 90 || bounds.top != 90) {
      return fail("WU-P9-21: radial shading fell through the axial branch");
    }
    if (!TryBakeShading(&page, &objs, "Sh", 0.5, nullptr)) {
      return fail("WU-P9-21: indirect RGB shading was not baked");
    }
    std::vector<double> color;
    if (!EvalFunctionByOid(4, &objs, 0, 3, &color) || color != std::vector<double>{0.5, 0.75, 1}) {
      return fail("WU-P9-21: indirect RGB shading used subtractive compositing");
    }
    objs[1].dict = "/DeviceGray";
    objs[2].dict = "<< /FunctionType 2 /Domain [0 1] /N 1 /C0 [0.25] /C1 [0.25] >>";
    Space space = Space::kRGB;
    if (!DetectConstantShading(&page, &objs, "Sh", &space, &color) ||
        space != Space::kGray || color != std::vector<double>{0.25}) {
      return fail("WU-P9-21: constant gray shading was promoted to RGB");
    }
  }
  {
    ExtGState transparency;
    transparency.has_ca = transparency.has_CA = true;
    transparency.ca = transparency.CA = 0.5;
    const std::map<std::string, ExtGState> states{{"GS", transparency}};
    ColorSpaceInfo inks;
    inks.space = Space::kDeviceN;
    inks.is_devicen = true;
    inks.colorant_names = {"SpotA", "SpotB"};
    ColorSpaceInfo indexed;
    indexed.is_indexed = true;
    const std::map<std::string, ColorSpaceInfo> spaces{{"Inks", inks}, {"Palette", indexed}};
    const auto rewritten = RewriteStream(
        "/GS gs /Inks cs 0.8 0.6 scn q /Inks CS 0.2 1 SCN Q "
        "0.2 g 0.6 sc", states, spaces);
    if (rewritten.unsupported || rewritten.content !=
        "/GS gs /Inks cs 0.4 0.3 scn q /Inks CS 0.1 0.5 SCN Q 0.6 g 0.8 sc") {
      return fail("WU-P9-20: multichannel, device or stroke alpha was baked incorrectly");
    }
    for (const auto& content : {"/GS gs /Palette cs 1 scn", "/GS gs /Inks CS 1 SCN",
                                "/GS gs /Missing cs 0.5 scn"}) {
      const auto unsupported = RewriteStream(content, states, spaces);
      if (!unsupported.unsupported || !unsupported.content.empty()) {
        return fail("WU-P9-20: unsupported colour operation was modified");
      }
    }
  }
  {
    std::vector<double> out;
    for (const auto& code : {"{ nan }", "{ inf }", "{ 1e300 index }", "{ 1 1e300 roll }",
                             "{ 1e300 1e300 mul }", "{ { 0 } }"}) {
      if (EvalType4Tint(code, 0.5, 1, &out)) return fail("WU-P9-19: invalid calculator operation");
    }
    Obj sampled;
    sampled.oid = 1;
    sampled.is_stream = true;
    sampled.dict = "<< /FunctionType 0 /Domain [0 1] /Range [0 1] "
                   "/Size [2] /BitsPerSample 8 /Order 3 >>";
    sampled.raw_stream = std::string("\0\xff", 2);
    if (EvalType0Tint(sampled, 0.5, 1, &out)) return fail("WU-P9-19: cubic sampling approximated");
    sampled.dict = "<< /FunctionType 0 /Domain [0 1] /Range [0 1] "
                   "/Size [2] /BitsPerSample 8 /Encode [1 0] >>";
    if (!EvalType0Tint(sampled, 0.25, 1, &out) || out != std::vector<double>{0.75}) {
      return fail("WU-P9-19: Type 0 Encode and linear interpolation");
    }
    sampled.filters = {"FlateDecode"};
    if (EvalType0Tint(sampled, 0.5, 1, &out)) return fail("WU-P9-19: decoded corrupt sample data");
    Obj stitched;
    stitched.oid = 2;
    stitched.dict = "<< /FunctionType 3 /Domain [1 0] /Range [0.2 0.8] "
                    "/Bounds [0.5] /Encode [0 1 0 1] "
                    "/Functions [<< /FunctionType 2 /Domain [0 1] /N 2 >> "
                    "<< /FunctionType 2 /Domain [0 1] /N 1 >>] >>";
    std::vector<Obj> objs{sampled, stitched};
    if (!EvalFunctionByOid(2, &objs, 0.25, 1, &out) || out != std::vector<double>{0.25}) {
      return fail("WU-P9-19: stitching inline functions or reversed domain failed");
    }
    if (EvalSpotToProcess(1, Space::kGray, {0}, {1}, 1.0, 0.5, &objs, &out)) {
      return fail("WU-P9-19: malformed indirect function replaced with endpoint approximation");
    }
    if (!EvalSpotToProcess(-1, Space::kGray, {0}, {1}, 0.5, -0.1, nullptr, &out) ||
        out != std::vector<double>{0.0}) {
      return fail("WU-P9-19: negative tint raised to a fractional power");
    }
    objs[1].dict = "<< /Comment (/FunctionType 2) /Domain [0 1] /N 1 >>";
    if (EvalFunctionByOid(2, &objs, 0.5, 1, &out)) return fail("WU-P9-19: substring function type");
  }
  {
    Space space = Space::kGray;
    std::vector<double> c0, c1;
    double n = 0;
    if (ParseSeparation("[/Separation /SpotA /DeviceN "
                        "<< /FunctionType 2 /Domain [0 1] /N 1 "
                        "/C0 [0 0 0 0] /C1 [1 0 0 0] >>]",
                        nullptr, &space, &c0, &c1, &n) || space != Space::kGray) {
      return fail("WU-P9-18: DeviceN misread as a CMYK alternate");
    }
  }
  {
    Obj function;
    function.oid = 7;
    function.dict = "<< /FunctionType 4 /Domain [0 1] /Range [0 1 0 1 0 1 0 1] >>";
    function.raw_stream = "{ dup mul 0 0 0 }";
    function.is_stream = true;
    std::vector<Obj> objs{function};
    ColorSpaceInfo spot;
    spot.space = Space::kDeviceN;
    spot.spot_name = "Ink";
    if (!ParseSeparation("[/Separation /Ink /DeviceCMYK 7 0 R]", &objs,
                         &spot.alt_space, &spot.tint_c0, &spot.tint_c1,
                         &spot.tint_n, &spot.sep_fn_oid)) {
      return fail("WU-P9-17: could not parse calculator tint function");
    }
    ExtGState transparent;
    transparent.has_ca = true;
    transparent.ca = 0.5;
    auto result = InterpretContent("/CS1 CS 0.5 SCN 0 0 m 10 0 l S "
                                   "/GS gs 0 0 0 1 k 0 0 10 10 re f",
                                   {{"GS", transparent}}, {{"CS1", spot}}, 150);
    if (!result.has_transparency || result.objects.size() != 2 ||
        result.objects.front().cs_res_name != "CS1" ||
        result.objects.front().sep_fn_oid != 7) {
      return fail("WU-P9-17: missing stroke colour-space metadata");
    }
    ConvertMixedSpots(&result.objects, &objs, true);
    if (result.objects.front().color != std::vector<double>{0.25, 0, 0, 0}) {
      return fail("WU-P9-17: stroke calculator tint evaluated inexactly");
    }
  }
  {
    ColorSpaceInfo indexed;
    indexed.space = Space::kCMYK;
    indexed.is_indexed = true;
    indexed.indexed_hival = 1;
    indexed.indexed_lookup = {0, 0, 0, 0, 0, 0, 255, 0};
    ColorSpaceInfo spot;
    spot.space = Space::kDeviceN;
    spot.spot_name = "Spot";
    spot.sep_fn_oid = 17;
    const auto result = InterpretContent(
        "/Idx cs 1 scn 1 0 0 0 k 0 1 0 0 scn 0 0 10 10 re f "
        "/Spot cs 0.5 scn 0 0 0 1 k 20 0 10 10 re f "
        "/Idx CS 1 SCN 1 0 0 0 K 0 1 0 0 SCN 0 20 m 10 20 l S",
        {}, {{"Idx", indexed}, {"Spot", spot}}, 150);
    if (result.objects.size() != 3 ||
        result.objects[0].color != std::vector<double>{0, 1, 0, 0} ||
        result.objects[1].sep_fn_oid != -1 || !result.objects[1].spot_tints.empty() ||
        result.objects[2].color != std::vector<double>{0, 1, 0, 0}) {
      return fail("WU-P9-16: stale fill or stroke colour-space state");
    }
  }
  {
    const std::string dict = "<< /KidsExtra 99 0 R /Label (/Kids [98 0 R]) "
                             "/Kids [5 0 R << /Nested [97 0 R] >> 6 2 R] "
                             "/PagesTree 99 0 R /Pages 12 2 R "
                             "/Resources << /Nested << /A 96 0 R >> /B 7 3 R >> >>";
    if (FindRef(dict, "/Pages") != 12 || FindRefs(dict, "/Kids") != std::vector<int>{5, 6} ||
        FindRefs(dict, "/Resources") != std::vector<int>{7} ||
        ParseRefToken("2147483648 0 R") != -1) {
      return fail("WU-P9-15: dictionary reference token boundaries");
    }
  }
  {
    size_t pos = 0, value = 0;
    if (ReadUnsigned("9999999999999999999999999", &pos, &value)) {
      return fail("WU-P9-14: unsigned token overflow");
    }
    const std::string xref = "%PDF-1.4\nxref\n0 1\n0000000000 65535 f \n"
                             "trailer\n<< /Size 1 /Prev 9 >>\nstartxref\n9\n%%EOF\n";
    if (!ParsePdf(xref).unsupported) return fail("WU-P9-14: cyclic xref");
    const std::string overflowing = "xref\n2147483647 2\n0000000000 00000 n \n"
                                    "0000000000 00000 n \ntrailer\n<< /Size 1 >>";
    std::map<int, XRefEntry> entries;
    size_t prev = 0;
    if (ParseXrefSection(overflowing, 0, &entries, &prev)) {
      return fail("WU-P9-14: xref object number overflow");
    }
  }
  {
    Obj stream;
    stream.raw_stream = "GapQd0E=F,Kkp_oG6+f~>";
    stream.filters = {"ASCII85Decode", "FlateDecode"};
    std::string decoded;
    if (!DecodeStream(stream, &decoded) || decoded != "0 0 0 1 k") {
      return fail("WU-P9-13: filter decode order");
    }
    const auto ordered = std::vector<std::string>{"ASCII85Decode", "FlateDecode"};
    if (!ParseFilters("<< /FilterExtra /LZWDecode /Filter [ /ASCII85Decode /Flate#44ecode ] >>",
                      &stream.filters) || stream.filters != ordered ||
        ParseFilters("<< /Filter 8 0 R >>", &stream.filters)) {
      return fail("WU-P9-13: unsupported Filter dictionary syntax treated as raw data");
    }
    for (const auto& [filter, raw] : {
             std::pair{"FlateDecode", "invalid compressed data"},
             std::pair{"LZWDecode", "unsupported filter"},
             std::pair{"ASCII85Decode", "!~>"},
             std::pair{"ASCII85Decode", "uuuuu~>"},
             std::pair{"ASCII85Decode", "!!!!!"}}) {
      stream.filters = {filter};
      stream.raw_stream = raw;
      if (DecodeStream(stream, &decoded) || !decoded.empty()) {
        return fail("WU-P9-13: invalid filter stream returned data");
      }
    }
  }
  {
    std::vector<Obj> objs(7);
    for (size_t i = 0; i < objs.size(); ++i) objs[i].oid = static_cast<int>(i + 1);
    objs[0].dict = "<< /Type /Catalog /Pages 2 0 R >>";
    objs[1].dict = "<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 3 >>";
    objs[2].dict = "<< /Type /Pages /Parent 2 0 R /Kids [5 0 R 6 0 R] /Count 2 >>";
    objs[3].dict = "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 30 30] >>";
    objs[4].dict = "<< /Type /Page /Parent 3 0 R /MediaBox [0 0 10 10] >>";
    objs[5].dict = "<< /Type /Pages /Parent 3 0 R /Kids [7 0 R] /Count 1 >>";
    objs[6].dict = "<< /Type /Page /Parent 6 0 R /MediaBox [0 0 20 20] >>";
    const auto flatten = [&]() {
      const std::string pdf = SerializePdf(objs, 1, "", "");
      return RewriteConstantFill(std::vector<uint8_t>(pdf.begin(), pdf.end()), FlattenOptions{});
    };
    const auto report = flatten();
    if (!report.ok || report.pages_total != 3 || report.pages_flattened != 3) {
      return fail("WU-P9-12: nested page tree omitted a leaf");
    }
    QPDF out;
    out.processMemoryFile("nested pages", reinterpret_cast<const char*>(report.bytes.data()),
                          report.bytes.size());
    const auto& pages = out.getAllPages();
    if (pages.size() != 3) return fail("WU-P9-12: wrong output page count");
    for (size_t i = 0; i < pages.size(); ++i) {
      auto page = pages[i];
      if (page.getKey("/MediaBox").getArrayItem(2).getNumericValue() != 10 * (i + 1)) {
        return fail("WU-P9-12: nested and sibling leaves were reordered");
      }
    }
    objs[5].dict = "<< /Type /Pages /Parent 3 0 R /Kids [2 0 R] /Count 1 >>";
    const auto invalid = flatten();
    if (invalid.ok || invalid.error.find("cyclic PDF page tree") == std::string::npos) {
      return fail("WU-P9-12: cyclic page tree was not rejected");
    }
  }
  {
    const auto flatten_image = [](const std::string& color_space) {
      std::vector<Obj> objs(5);
      for (size_t i = 0; i < objs.size(); ++i) objs[i].oid = static_cast<int>(i + 1);
      objs[0].dict = "<< /Type /Catalog /Pages 2 0 R >>";
      objs[1].dict = "<< /Type /Pages /Kids [3 0 R] /Count 1 >>";
      objs[2].dict = "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 10 10] "
                     "/Resources << /XObject << /Im 5 0 R >> >> /Contents 4 0 R >>";
      objs[3].dict = "<< >>";
      objs[3].is_stream = true;
      objs[3].raw_stream = "q 10 0 0 10 0 0 cm /Im Do Q";
      objs[4].dict = "<< /Type /XObject /Subtype /Image /Width 1 /Height 1 "
                     "/BitsPerComponent 8 /ColorSpace " + color_space + " >>";
      objs[4].is_stream = true;
      objs[4].raw_stream = std::string(color_space == "/DeviceCMYK" ? 4 :
                                       color_space == "/DeviceRGB" ? 3 : 1, '\0');
      const std::string pdf = SerializePdf(objs, 1, "", "");
      return RewriteConstantFill(std::vector<uint8_t>(pdf.begin(), pdf.end()), FlattenOptions{});
    };
    for (const auto& cs : {"/DeviceRGB", "[/Indexed /DeviceRGB 0 <000000>]"}) {
      const auto report = flatten_image(cs);
      if (report.ok || report.error.find("DeviceRGB") == std::string::npos) {
        return fail("WU-P9-11: opaque image RGB was not explicitly rejected");
      }
    }
    for (const auto& cs : {"/DeviceGray", "/DeviceCMYK",
                           "[/Separation /Spot /DeviceCMYK "
                           "<< /FunctionType 2 /Domain [0 1] /N 1 "
                           "/C0 [0 0 0 0] /C1 [1 0 0 0] >>]"}) {
      if (!flatten_image(cs).ok) return fail("WU-P9-11: compliant opaque image failed");
    }
  }
  {
    const std::string malformed = "[ /DeviceN";
    std::vector<Obj> objs;
    std::string out;
    std::string err;
    if (!NormalizeInlineColorSpaces(malformed, &objs, nullptr, &out, &err)) {
      return fail("unclosed DeviceN normalization failed");
    }
    if (out != malformed) {
      return fail("unclosed DeviceN input was modified");
    }
    const std::string malformed_long = "[ /DeviceN [ /SpotA ] /Device#43MYK";
    out.clear();
    if (!NormalizeInlineColorSpaces(malformed_long, &objs, nullptr, &out, &err)) {
      return fail("long unclosed DeviceN normalization failed");
    }
    if (out != malformed_long) {
      return fail("long unclosed DeviceN input was modified");
    }
  }

  {
    std::vector<double> c0;
    std::vector<double> c1;
    double n = 1.0;
    int fn_oid = -1;
    const std::string ft20 =
        "<< /FunctionType 20 /C0 [0 0 0] /C1 [1 0 0] /N 1 >>";
    if (ParseSeparationTint(ft20, nullptr, 3, &c0, &c1, &n, &fn_oid)) {
      return fail("FunctionType 20 was accepted as Type 2");
    }
    const std::string ft3_note =
        "<< /FunctionType 3 /Note (/FunctionType 2) /C0 [0 0 0] /C1 [1 0 0] /N 1 >>";
    if (ParseSeparationTint(ft3_note, nullptr, 3, &c0, &c1, &n, &fn_oid)) {
      return fail("FunctionType 3 note substring was accepted as Type 2");
    }
    const std::string ft2 =
        "<< /FunctionType 2 /Domain [0 1] /C0 [0 0 0] /C1 [1 0 0] /N 1 >>";
    if (!ParseSeparationTint(ft2, nullptr, 3, &c0, &c1, &n, &fn_oid)) {
      return fail("valid FunctionType 2 was rejected");
    }
  }

  {
    std::string name;
    size_t pos = 0;
    if (!ReadColorSpaceNameToken("/Device#43MYK", &pos, &name) ||
        name != "DeviceCMYK") {
      return fail("escaped DeviceCMYK name was not decoded");
    }
    std::vector<Obj> objs;
    AlternateSpaceKind kind = AlternateSpaceKind::kUnsupported;
    if (!ClassifyAlternateSpace("/Device#43MYK", &objs, &kind) ||
        kind != AlternateSpaceKind::kDeviceCMYK) {
      return fail("escaped DeviceCMYK alternate was misclassified");
    }
    if (!ClassifyAlternateSpace("/#4Cab", &objs, &kind) ||
        kind != AlternateSpaceKind::kLab) {
      return fail("escaped Lab alternate was misclassified");
    }
  }

  {
    // WU-XP5-07 (C-1): escaped color-space header names must be decoded.
    std::vector<Obj> objs;
    std::string out;
    std::string err;
    const std::string escaped_sep =
        "[/#53eparation /Spot /Lab << /WhitePoint [0.9505 1 1.089] >> 5 0 R]";
    if (NormalizeInlineColorSpaces(escaped_sep, &objs, nullptr, &out, &err)) {
      return fail("escaped Separation header was not rejected in PDF/X-1a");
    }
    if (err.empty()) {
      return fail("escaped Separation rejection had an empty error");
    }
    const std::string escaped_devicen =
        "[/Device#4E [/SpotA] /DeviceCMYK 5 0 R "
        "<< /Subtype /NChannel /Colorants << >> >>]";
    out.clear();
    err.clear();
    if (!NormalizeInlineColorSpaces(escaped_devicen, &objs, nullptr, &out,
                                    &err)) {
      return fail("escaped DeviceN normalization failed");
    }
    if (out.find("/NChannel") != std::string::npos) {
      return fail("escaped DeviceN /Subtype /NChannel was not scrubbed");
    }
  }

  {
    // WU-XP5-08 (C-2): non-CMYK DeviceN alternate spaces must fail explicitly.
    std::vector<Obj> objs;
    std::string out;
    std::string err;
    for (const std::string& bad_alt :
         {std::string("[/DeviceN [/SpotA /SpotB] /DeviceRGB 12 0 R]"),
          std::string("[/DeviceN [/SpotA] /Lab << /WhitePoint [0.9505 1 1.089] >> 12 0 R]")}) {
      out.clear();
      err.clear();
      if (NormalizeDeviceNArrayString(bad_alt, &objs, &out, &err)) {
        return fail("non-CMYK DeviceN alternate was accepted in PDF/X-1a");
      }
      if (err.empty()) {
        return fail("DeviceN alternate rejection had an empty error");
      }
    }
    for (const std::string& ok_alt :
         {std::string("[/DeviceN [/SpotA /SpotB] /DeviceCMYK 12 0 R]"),
          std::string("[/DeviceN [/SpotA /SpotB] /DeviceGray 12 0 R]")}) {
      out.clear();
      err.clear();
      if (!NormalizeDeviceNArrayString(ok_alt, &objs, &out, &err)) {
        return fail("DeviceCMYK/DeviceGray DeviceN alternate was rejected");
      }
    }
  }

  {
    // WU-XP5-09 (C-3): non-Type-2 indirect RGB Separation tints must not be
    // silently linearized; exact Type 2 indirect tints still convert.
    ColorManager color_mgr("");
    if (!color_mgr.ok()) {
      return fail("bundled CMYK profile failed to load for separation tests");
    }
    std::vector<Obj> objs;
    Obj fn3;
    fn3.oid = 7;
    fn3.gen = 0;
    fn3.dict =
        "<< /FunctionType 3 /Domain [0 1] /Functions [8 0 R] /Bounds [] "
        "/Encode [0 1] >>";
    Obj fn2_sub;
    fn2_sub.oid = 8;
    fn2_sub.gen = 0;
    fn2_sub.dict =
        "<< /FunctionType 2 /Domain [0 1] /C0 [0 0 0] /C1 [1 0 0] /N 1 >>";
    Obj fn4;
    fn4.oid = 9;
    fn4.gen = 0;
    fn4.dict =
        "<< /FunctionType 4 /Domain [0 1] /Range [0 1 0 1 0 1] >>";
    fn4.raw_stream = "dup dup";
    Obj fn2_indirect;
    fn2_indirect.oid = 10;
    fn2_indirect.gen = 0;
    fn2_indirect.dict =
        "<< /FunctionType 2 /Domain [0 1] /C0 [0 0 0] /C1 [1 0 0] /N 1 >>";
    objs.push_back(fn3);
    objs.push_back(fn2_sub);
    objs.push_back(fn4);
    objs.push_back(fn2_indirect);

    std::string out;
    std::string err;
    for (const std::string& sep :
         {std::string("[/Separation /SpotRgb /DeviceRGB 7 0 R]"),
          std::string("[/Separation /SpotRgb /DeviceRGB 9 0 R]")}) {
      out.clear();
      err.clear();
      if (NormalizeSeparationArrayString(sep, &objs, &color_mgr, &out,
                                         &err)) {
        return fail("non-Type-2 indirect RGB Separation tint was linearized");
      }
      if (err.find("Non-Type-2") == std::string::npos) {
        return fail("non-Type-2 RGB Separation error message was unclear");
      }
    }
    out.clear();
    err.clear();
    if (!NormalizeSeparationArrayString(
            "[/Separation /SpotRgb2 /DeviceRGB 10 0 R]", &objs, &color_mgr,
            &out, &err)) {
      return fail("indirect FunctionType 2 RGB Separation was rejected");
    }
    if (out.find("/DeviceCMYK") == std::string::npos) {
      return fail("indirect FunctionType 2 RGB Separation was not converted");
    }
  }

  {
    // WU-XP5-10/11 (C-4/C-5): structural /C0, /C1, /N parsing and ISO defaults.
    std::vector<double> c0;
    std::vector<double> c1;
    double n = 1.0;
    int fn_oid = -1;
    const std::string indirect_c0 =
        "<< /FunctionType 2 /Domain [0 1] /C0 10 0 R /C1 [1 0 0] /N 1 >>";
    if (ParseSeparationTint(indirect_c0, nullptr, 3, &c0, &c1, &n,
                            &fn_oid)) {
      return fail("indirect /C0 reference was misparsed as an array");
    }
    const std::string note_keys =
        "<< /FunctionType 2 /Note (/N 5 /C0 [0.9 0.9 0.9]) "
        "/C0 [0 0 0] /C1 [1 0 0] /N 2 >>";
    c0.clear();
    c1.clear();
    n = 0.0;
    if (!ParseSeparationTint(note_keys, nullptr, 3, &c0, &c1, &n, &fn_oid)) {
      return fail("Type 2 with /Note containing /N and /C0 was rejected");
    }
    if (c0 != std::vector<double>{0, 0, 0} ||
        c1 != std::vector<double>{1, 0, 0} || n != 2.0) {
      return fail("Type 2 keys were shadowed by /Note string contents");
    }
    const std::string defaults =
        "<< /FunctionType 2 /Domain [0 1] /N 1 >>";
    c0.clear();
    c1.clear();
    n = 0.0;
    if (!ParseSeparationTint(defaults, nullptr, 3, &c0, &c1, &n, &fn_oid)) {
      return fail("Type 2 without /C0 and /C1 was rejected");
    }
    if (c0 != std::vector<double>{0, 0, 0} ||
        c1 != std::vector<double>{1, 1, 1} || n != 1.0) {
      return fail("Type 2 default /C0 or /C1 did not match ISO defaults");
    }
    const std::string missing_n =
        "<< /FunctionType 2 /Domain [0 1] /C0 [0 0 0] /C1 [1 0 0] >>";
    if (ParseSeparationTint(missing_n, nullptr, 3, &c0, &c1, &n, &fn_oid)) {
      return fail("Type 2 without /N was accepted");
    }
  }

  {
    // Escaped /Indexed must report the true end offset for base-space parsing.
    std::string name;
    size_t end = 0;
    const std::string indexed =
        "[/#49ndexed [/Separation /SpotIdx /DeviceCMYK 9 0 R] 1 <00>]";
    if (!ReadLeadingColorSpaceName(indexed, &name, &end) ||
        name != "Indexed") {
      return fail("escaped Indexed color-space name was not decoded");
    }
    const size_t p = SkipPdfSpacesAndComments(indexed, end);
    if (p >= indexed.size() || indexed[p] != '[' ||
        indexed.compare(p, 12, "[/Separation") != 0) {
      return fail("escaped Indexed base start offset was not reported");
    }
    size_t exact_end = 0;
    if (!ReadLeadingColorSpaceName("[/#49ndexed /DeviceCMYK 255 <00>]", &name,
                                   &exact_end) ||
        name != "Indexed" || exact_end != 11) {
      return fail("escaped Indexed end offset was not 11");
    }
    size_t plain_end = 0;
    if (!ReadLeadingColorSpaceName("[/Indexed /DeviceCMYK 1 <00>]x", &name,
                                   &plain_end) ||
        name != "Indexed" || plain_end != 9) {
      return fail("plain Indexed end offset was not reported");
    }
  }

  {
    // WU-XP6-04: truncated DeviceN/Separation arrays fail explicitly.
    std::vector<Obj> objs;
    std::string out;
    std::string err;
    for (const std::string& malformed :
         {std::string("[/DeviceN [/Spot1] /DeviceRGB]"),
          std::string("[/DeviceN [/Spot1] /Lab]")}) {
      out.clear();
      err.clear();
      if (NormalizeDeviceNArrayString(malformed, &objs, &out, &err)) {
        return fail("truncated DeviceN array was accepted");
      }
      if (err.empty()) {
        return fail("truncated DeviceN rejection had an empty error");
      }
    }
    const std::string malformed_sep = "[/Separation /Spot1 /DeviceRGB]";
    out.clear();
    err.clear();
    if (NormalizeSeparationArrayString(malformed_sep, &objs, nullptr, &out,
                                       &err)) {
      return fail("truncated Separation array was accepted");
    }
    if (err.empty()) {
      return fail("truncated Separation rejection had an empty error");
    }
    const std::string non_sep = "[/DeviceRGB]";
    out.clear();
    err.clear();
    if (!NormalizeSeparationArrayString(non_sep, &objs, nullptr, &out, &err) ||
        out != non_sep) {
      return fail("non-Separation array was not passed through");
    }
  }

  {
    // WU-XP6-05/06: Type 2 length/N validation and indirect C0/C1 arrays.
    std::vector<double> c0;
    std::vector<double> c1;
    double n = 1.0;
    int fn_oid = -1;
    for (const std::string& bad :
         {std::string("<< /FunctionType 2 /Domain [0 1] /C0 [1 0] /C1 [1 0 0] /N 1 >>"),
          std::string("<< /FunctionType 2 /Domain [0 1] /C0 [1 0 0 0] /C1 [1 0 0] /N 1 >>"),
          std::string("<< /FunctionType 2 /Domain [0 1] /C0 [1 0 0] /C1 [1 0 0] /N 0 >>"),
          std::string("<< /FunctionType 2 /Domain [0 1] /C0 [1 0 0] /C1 [1 0 0] /N -1 >>")}) {
      c0.clear();
      c1.clear();
      n = 1.0;
      if (ParseSeparationTint(bad, nullptr, 3, &c0, &c1, &n, &fn_oid)) {
        return fail("Type 2 mismatched length or non-positive N was accepted");
      }
    }
    std::vector<Obj> objs;
    Obj c0_obj;
    c0_obj.oid = 25;
    c0_obj.gen = 0;
    c0_obj.dict = "[0 0 0]";
    Obj c1_obj;
    c1_obj.oid = 26;
    c1_obj.gen = 0;
    c1_obj.dict = "[1 0 0]";
    objs.push_back(c0_obj);
    objs.push_back(c1_obj);
    c0.clear();
    c1.clear();
    n = 0.0;
    if (!ParseSeparationTint(
            "<< /FunctionType 2 /Domain [0 1] /C0 25 0 R /C1 26 0 R /N 1 >>",
            &objs, 3, &c0, &c1, &n, &fn_oid)) {
      return fail("indirect /C0 and /C1 arrays were rejected");
    }
    if (c0 != std::vector<double>{0, 0, 0} ||
        c1 != std::vector<double>{1, 0, 0} || n != 1.0) {
      return fail("indirect /C0 or /C1 arrays were misparsed");
    }
    c0.clear();
    c1.clear();
    if (ParseSeparationTint(
            "<< /FunctionType 2 /Domain [0 1] /C0 999 0 R /C1 26 0 R /N 1 >>",
            &objs, 3, &c0, &c1, &n, &fn_oid)) {
      return fail("missing indirect /C0 target was accepted");
    }
  }

  {
    // WU-XP5-12 (C-6): comment skipping and unclosed literal string defense.
    std::vector<int> marked;
    auto mark = [&marked](int oid) { marked.push_back(oid); };
    ScanIndirectRefs("12 % comment\n 0 R", mark);
    if (marked != std::vector<int>{12}) {
      return fail("ScanIndirectRefs skipped a reference across a comment");
    }
    marked.clear();
    ScanIndirectRefs("<< /Title (unclosed /Resources 15 0 R >>", mark);
    if (marked != std::vector<int>{15}) {
      return fail("ScanIndirectRefs lost references after an unclosed string");
    }
    marked.clear();
    ScanIndirectRefs("<< /Title (foo 99 0 R) /Resources 21 0 R >>", mark);
    if (marked != std::vector<int>{21}) {
      return fail("ScanIndirectRefs did not ignore references inside a string");
    }
    marked.clear();
    ScanIndirectRefs("[/Name12 0 R 15 0 R]", mark);
    if (marked != std::vector<int>{15}) {
      return fail("ScanIndirectRefs matched digits inside a name token");
    }
    marked.clear();
    ScanIndirectRefs("12 0 R", mark);
    if (marked != std::vector<int>{12}) {
      return fail("ScanIndirectRefs rejected a leading reference");
    }
    marked.clear();
    ScanIndirectRefs("[12 0 R]", mark);
    if (marked != std::vector<int>{12}) {
      return fail("ScanIndirectRefs rejected a bracketed reference");
    }
  }

  {
    // WU-P7-11: standalone forbidden color spaces and forbidden Indexed bases
    // fail closed; allowed PDF/X-1a spaces pass through unchanged.
    std::vector<Obj> objs;
    std::string out;
    std::string err;
    for (const std::string& forbidden :
         {std::string("[/ICCBased 5 0 R]"),
          std::string("[/Lab << /WhitePoint [1 1 1] >>]"),
          std::string("[/CalRGB << /WhitePoint [1 1 1] >>]"),
          std::string("[/CalGray << /WhitePoint [1 1 1] >>]"),
          std::string("[/Indexed [/ICCBased 5 0 R] 255 <00>]"),
          std::string("[/Indexed /Lab 255 <00>]")}) {
      out.clear();
      err.clear();
      if (NormalizeInlineColorSpaces(forbidden, &objs, nullptr, &out, &err)) {
        return fail("standalone forbidden color space was accepted");
      }
      if (err.empty()) {
        return fail("standalone forbidden color-space error was empty");
      }
    }
    for (const std::string& allowed :
         {std::string("[/DeviceCMYK]"),
          std::string("[/DeviceGray]"),
          std::string("[/Indexed /DeviceCMYK 1 <00000000000000FF>]"),
          std::string("[/Separation /Spot /DeviceCMYK 5 0 R]")}) {
      out.clear();
      err.clear();
      if (!NormalizeInlineColorSpaces(allowed, &objs, nullptr, &out, &err)) {
        return fail("allowed color space was rejected");
      }
      if (out != allowed) {
        return fail("allowed color space was modified");
      }
    }
    Obj base_obj;
    base_obj.oid = 30;
    base_obj.gen = 0;
    base_obj.dict = "[/CalRGB << /WhitePoint [1 1 1] >>]";
    objs.push_back(base_obj);
    out.clear();
    err.clear();
    if (NormalizeInlineColorSpaces("[/Indexed 30 0 R 255 <00>]", &objs,
                                   nullptr, &out, &err)) {
      return fail("indirect Indexed forbidden base was accepted");
    }
  }

  {
    // Cyclic indirect /Indexed base must fail with a bounded nesting error.
    std::vector<Obj> objs;
    Obj cyc;
    cyc.oid = 40;
    cyc.gen = 0;
    cyc.dict = "[/Indexed 40 0 R 1 <00>]";
    objs.push_back(cyc);
    std::string out;
    std::string err;
    if (NormalizeInlineColorSpaces(cyc.dict, &objs, nullptr, &out, &err)) {
      return fail("cyclic Indexed reference was accepted");
    }
    if (err.find("nesting too deep") == std::string::npos) {
      return fail("cyclic Indexed error was unclear");
    }
  }

  {
    // ExtGState resource name collisions are avoided without overwriting
    // existing entries.
    std::vector<Obj> objs;
    Obj page;
    page.oid = 1;
    page.gen = 0;
    page.dict =
        "<< /Type /Page /Resources << /ExtGState << "
        "/PF_OP0 << /Type /ExtGState /op false /OP false /OPM 0 >> "
        "/PF_OP1 << /Type /ExtGState /op false /OP false /OPM 1 >> "
        ">> >> >>";
    objs.push_back(page);
    const std::string n0 = AddPageExtGStateEntry(
        1, &objs, "PF_OP0",
        "<< /Type /ExtGState /op true /OP true /OPM 0 >>");
    const std::string n1 = AddPageExtGStateEntry(
        1, &objs, "PF_OP1",
        "<< /Type /ExtGState /op true /OP true /OPM 1 >>");
    if (n0.empty() || n0 == "PF_OP0" || n1.empty() || n1 == "PF_OP1" ||
        n0 == n1) {
      return fail("ExtGState name collision was not avoided");
    }
    if (objs[0].dict.find("/PF_OP0 << /Type /ExtGState /op false") ==
            std::string::npos ||
        objs[0].dict.find("/PF_OP1 << /Type /ExtGState /op false") ==
            std::string::npos) {
      return fail("existing ExtGState entry was overwritten");
    }
    if (objs[0].dict.find("/" + n0 + " << /Type /ExtGState /op true") ==
            std::string::npos ||
        objs[0].dict.find("/" + n1 + " << /Type /ExtGState /op true") ==
            std::string::npos) {
      return fail("unique ExtGState entry was not inserted");
    }
  }

  {
    // WU-P7-14/15: nchannel_mode composites non-separable CMYK process blends
    // exactly and rasterizes non-separable spot objects.
    auto mk_rect = [](double x0, double y0, double x1, double y1) {
      PaintObj o;
      o.subpaths = {{{x0, y0}, {x1, y0}, {x1, y1}, {x0, y1}}};
      return o;
    };
    std::vector<PaintObj> objs;
    PaintObj backdrop = mk_rect(0, 0, 100, 100);
    backdrop.space = Space::kCMYK;
    backdrop.color = {0, 1, 1, 0};
    backdrop.cmyk = {0, 1, 1, 0};
    PaintObj source = mk_rect(50, 0, 150, 100);
    source.space = Space::kCMYK;
    source.color = {1, 0, 0, 0};
    source.cmyk = {1, 0, 0, 0};
    source.blend = Blend::kLuminosity;
    PaintObj spot = mk_rect(200, 0, 210, 10);
    spot.space = Space::kDeviceN;
    spot.spot_name = "SpotX";
    spot.color = {1};
    spot.spot_tints["SpotX"] = 1;
    objs.push_back(backdrop);
    objs.push_back(source);
    objs.push_back(spot);

    const std::vector<Region> regions = FlattenRegions(objs, true);
    const Region* overlap = nullptr;
    for (const Region& r : regions) {
      if (PointInRegion(r, Pt{75, 50})) {
        overlap = &r;
        break;
      }
    }
    if (overlap == nullptr || !overlap->is_nchannel) {
      return fail("nchannel face missing for non-separable CMYK blend");
    }
    const double expected_my = 3.0 / 7.0;
    if (std::fabs(overlap->cmyk[0]) > 1e-9 ||
        std::fabs(overlap->cmyk[1] - expected_my) > 1e-9 ||
        std::fabs(overlap->cmyk[2] - expected_my) > 1e-9 ||
        std::fabs(overlap->cmyk[3]) > 1e-9) {
      return fail("nchannel non-separable CMYK blend was degraded to Normal");
    }

    for (PaintObj& o : objs) {
      if (o.space == Space::kDeviceN) o.blend = Blend::kHue;
    }
    if (!FlattenRegions(objs, true).empty()) {
      return fail("non-separable spot object was not rejected for raster fallback");
    }
    if (!IsNonSeparableBlend(Blend::kLuminosity) ||
        IsNonSeparableBlend(Blend::kMultiply)) {
      return fail("IsNonSeparableBlend classified modes incorrectly");
    }
  }

  {
    // WU-P7-12: embedded OutputIntent ICC extraction and --icc priority.
    std::ifstream f(std::string(PDF_FLATTEN_ICC_DIR) + "/ISOcoated_v2_eci.icc",
                    std::ios::binary);
    std::vector<uint8_t> icc((std::istreambuf_iterator<char>(f)),
                             std::istreambuf_iterator<char>());
    if (icc.size() < 128) {
      return fail("failed to read bundled ICC for OutputIntent test");
    }
    const std::vector<uint8_t> pdf_with_icc = BuildIccPdf(icc);
    if (ExtractOutputIntentIccProfile(pdf_with_icc) != icc) {
      return fail("embedded OutputIntent ICC was not extracted");
    }
    if (!ExtractOutputIntentIccProfile(BuildIccPdf(icc, false)).empty()) {
      return fail("missing OutputIntent returned an ICC profile");
    }
    if (!ExtractOutputIntentIccProfile(BuildIccPdf(icc, true, false)).empty()) {
      return fail("non-GTS_PDFX OutputIntent ICC was extracted");
    }
    if (ExtractOutputIntentIccProfile(BuildIccPdf(icc, true, true, true)) !=
        icc) {
      return fail("valid GTS_PDFX after corrupt first intent was not extracted");
    }
    std::vector<uint8_t> bad_icc = icc;
    bad_icc[36] = 'x';
    if (!ExtractOutputIntentIccProfile(BuildIccPdf(bad_icc)).empty()) {
      return fail("invalid ICC header was extracted");
    }

    FlattenOptions opts;
    opts.dpi = 72.0f;
    const FlattenReport embedded = RewriteConstantFill(pdf_with_icc, opts);
    if (!embedded.ok || embedded.bytes.empty()) {
      return fail("embedded OutputIntent ICC flatten failed");
    }
    FlattenOptions bad_override = opts;
    bad_override.icc_path = "/nonexistent/publix-icc.icc";
    const FlattenReport explicit_bad =
        RewriteConstantFill(pdf_with_icc, bad_override);
    if (explicit_bad.ok) {
      return fail("explicit invalid --icc fell back to embedded OutputIntent");
    }
    const FlattenReport bundled =
        RewriteConstantFill(BuildIccPdf(icc, false), opts);
    if (!bundled.ok || bundled.bytes.empty()) {
      return fail("bundled ICC fallback failed");
    }
    // Explicit valid ICC takes precedence over a different embedded profile.
    const std::string other_icc_path =
        std::string(PDF_FLATTEN_ICC_DIR) +
        "/../../apps/cts/pdf-gen/icc/JapanColor2001Coated.icc";
    std::ifstream of(other_icc_path, std::ios::binary);
    std::vector<uint8_t> other_icc((std::istreambuf_iterator<char>(of)),
                                   std::istreambuf_iterator<char>());
    if (other_icc.size() >= 128) {
      const std::vector<uint8_t> pdf_other = BuildIccPdf(other_icc);
      const FlattenReport embedded_other =
          RewriteConstantFill(pdf_other, opts);
      FlattenOptions explicit_valid = opts;
      explicit_valid.icc_path =
          std::string(PDF_FLATTEN_ICC_DIR) + "/ISOcoated_v2_eci.icc";
      const FlattenReport explicit_result =
          RewriteConstantFill(pdf_other, explicit_valid);
      if (!embedded_other.ok || !explicit_result.ok ||
          embedded_other.bytes == explicit_result.bytes) {
        return fail("explicit valid ICC did not override embedded OutputIntent");
      }
    }
  }

  {
    // WU-P8-18: PDF/X-1a inline-image colour space validation.
    std::string err;
    if (ValidateContentStreamInlineImages(
            "BI /W 1 /H 1 /CS /RGB /BPC 8 ID \xff\x01\x02 EI", &err)) {
      return fail("WU-P8-18: inline image /RGB was accepted");
    }
    if (err.find("inline image") == std::string::npos) {
      return fail("WU-P8-18: inline image /RGB error was unclear");
    }
    if (!ValidateContentStreamInlineImages(
            "BI /W 1 /H 1 /CS /CMYK /BPC 8 ID \x01\x02\x03\xff EI", &err)) {
      return fail("WU-P8-18: inline image /CMYK was rejected");
    }
    if (!ValidateContentStreamInlineImages(
            "BI /W 1 /H 1 /CS [/I /G 1 <00FF>] /BPC 8 ID \x01 EI", &err)) {
      return fail("WU-P8-18: indexed inline image with /G base was rejected");
    }
    if (ValidateContentStreamInlineImages(
            "BI /W 1 /H 1 /CS [/Indexed /RGB 1 <00FF>] /BPC 8 ID \x01 EI",
            &err)) {
      return fail("WU-P8-18: indexed inline image with /RGB base was accepted");
    }
    if (ValidateContentStreamInlineImages(
            "BI /W 1 /H 1 /CS /DeviceRGB /BPC 8 ID \x01 EI", &err)) {
      return fail("WU-P8-18: inline image /DeviceRGB was accepted");
    }
  }

  {
    // WU-P8-20: inline Indexed base normalization substitutes the normalized
    // base and does not double-normalize the resulting Separation.
    Obj fn;
    fn.oid = 8;
    fn.gen = 0;
    fn.dict =
        "<< /FunctionType 2 /Domain [0 1] /N 1 /C0 [0 0 0] /C1 [1 0 0] >>";
    std::vector<Obj> objs{fn};
    ColorManager color_mgr("");
    std::string out, err;
    const std::string indexed =
        "[/Indexed [/Separation /SpotRgb /DeviceRGB 8 0 R] 1 <00FF>]";
    if (!NormalizeInlineColorSpaces(indexed, &objs, &color_mgr, &out, &err)) {
      return fail("WU-P8-20: inline Indexed RGB base normalization failed");
    }
    if (out.find("/DeviceCMYK") == std::string::npos) {
      return fail("WU-P8-20: inline Indexed base was not converted to DeviceCMYK");
    }
    if (objs.size() != 2) {
      return fail("WU-P8-20: inline Indexed base was normalized more than once");
    }
  }

  {
    // WU-P8-21: ParseSeparation resolves an indirect alternate space object.
    Obj alt;
    alt.oid = 12;
    alt.gen = 0;
    alt.dict = "/DeviceCMYK";
    Obj fn;
    fn.oid = 13;
    fn.gen = 0;
    fn.dict =
        "<< /FunctionType 2 /Domain [0 1] /N 1 /C0 [0 0 0 0] /C1 [1 0 0 0] >>";
    std::vector<Obj> objs{alt, fn};
    Space alt_space = Space::kRGB;
    std::vector<double> c0, c1;
    double n = 0.0;
    int fn_oid = -1;
    if (!ParseSeparation("[/Separation /SpotInd 12 0 R 13 0 R]", &objs,
                         &alt_space, &c0, &c1, &n, &fn_oid)) {
      return fail("WU-P8-21: indirect Separation alternate was not parsed");
    }
    if (alt_space != Space::kCMYK || c0.size() != 4 || c1.size() != 4 ||
        fn_oid != 13) {
      return fail("WU-P8-21: indirect Separation alternate result was wrong");
    }
  }

  {
    // WU-P8-23: overprint + non-Normal blend must fall back (empty regions).
    PaintObj o;
    o.subpaths = {{{0, 0}, {10, 0}, {10, 10}, {0, 10}}};
    o.space = Space::kCMYK;
    o.color = {0, 1, 1, 0};
    o.cmyk = {0, 1, 1, 0};
    o.overprint = true;
    o.blend = Blend::kMultiply;
    if (!FlattenRegions({o}, true).empty()) {
      return fail("WU-P8-23: overprint+non-Normal blend was not rejected");
    }
  }

  {
    // WU-P8-24: Type-2 defaults (/C0=0,/C1=1) and /Range clamping; Type-4
    // /Domain input clamping and /Range output clamping.
    Obj fn_default;
    fn_default.oid = 20;
    fn_default.gen = 0;
    fn_default.dict = "<< /FunctionType 2 /Domain [0 1] /N 1 >>";
    Obj fn_range;
    fn_range.oid = 21;
    fn_range.gen = 0;
    fn_range.dict =
        "<< /FunctionType 2 /Domain [0 1] /N 1 /C0 [0 0 0 0] /C1 [2 2 2 2] "
        "/Range [0 0.25 0 0.25 0 0.25 0 0.25] >>";
    Obj fn4;
    fn4.oid = 22;
    fn4.gen = 0;
    fn4.is_stream = true;
    fn4.dict = "<< /FunctionType 4 /Domain [0 0.5] /Range [0 0.25] >>";
    fn4.raw_stream = "{ dup 0.5 mul }";
    std::vector<Obj> objs{fn_default, fn_range, fn4};
    std::vector<double> out;
    if (!EvalFunctionByOid(20, &objs, 0.25, 4, &out) || out.size() != 4 ||
        std::fabs(out[0] - 0.25) > 1e-9 || std::fabs(out[3] - 0.25) > 1e-9) {
      return fail("WU-P8-24: Type-2 default /C0//C1 evaluation failed");
    }
    if (!EvalFunctionByOid(21, &objs, 1.0, 4, &out) || out.size() != 4 ||
        std::fabs(out[0] - 0.25) > 1e-9) {
      return fail("WU-P8-24: Type-2 /Range clamping failed");
    }
    if (!EvalFunctionByOid(22, &objs, 1.0, 1, &out) || out.size() != 1 ||
        std::fabs(out[0] - 0.25) > 1e-9) {
      return fail("WU-P8-24: Type-4 /Domain//Range clamping failed");
    }
  }

  {
    // WU-P8-25: stroke-only /OP true /op false reports has_overprint.
    std::map<std::string, ExtGState> states;
    ExtGState gs;
    gs.has_op = true;
    gs.op = false;
    gs.has_OP = true;
    gs.OP = true;
    states["GS1"] = gs;
    const InterpResult r = InterpretContent(
        "/GS1 gs 0 0 m 10 10 l S", states, {}, 72.0f);
    if (!r.has_overprint) {
      return fail("WU-P8-25: stroke-only overprint did not set has_overprint");
    }
  }

  {
    // WU-P8-25/WU-P8-26: tiffsep plate dimension mismatch fails closed and
    // `out().tif` (empty spot name) is rejected.
    std::string spot_name;
    if (ParseSpotPlateTiffFilename("out().tif", &spot_name)) {
      return fail("WU-P8-26: empty spot plate filename was accepted");
    }
    if (!ParseSpotPlateTiffFilename("out(PANTONE 185 C).tif", &spot_name) ||
        spot_name != "PANTONE 185 C") {
      return fail("WU-P8-26: valid spot plate filename was rejected");
    }
    std::string dim_error;
    if (ValidateTiffsepPlateDimensions(2, 2, 1, 1, &dim_error)) {
      return fail("WU-P8-25: mismatched tiffsep spot plate dimensions accepted");
    }
    if (dim_error.find("mismatched") == std::string::npos) {
      return fail("WU-P8-25: dimension mismatch error was unclear");
    }
    if (!ValidateTiffsepPlateDimensions(4, 4, 4, 4, &dim_error)) {
      return fail("WU-P8-25: matching tiffsep plate dimensions rejected");
    }
  }

  {
    // WU-P8.1-02: isolated delimiters must not cause an infinite loop.
    std::string err;
    if (!ValidateContentStreamInlineImages(
            "q ] > ) { } 1 0 0 0 k 0 0 10 10 re f Q", &err)) {
      return fail("WU-P8.1-02: isolated delimiters were rejected");
    }
    if (ValidateContentStreamInlineImages(
            "q ] > ) { } BI /CS /RGB ID \xff EI", &err)) {
      return fail("WU-P8.1-02: illegal inline image after delimiters passed");
    }
  }

  {
    // WU-P8.1-04: uncompressed payload containing ` EI ` does not terminate
    // the inline image early; a following illegal inline image is still found.
    std::string err;
    const std::string only_image =
        std::string("BI /W 4 /H 1 /BPC 8 /CS /G ID ") +
        "\040EI\040 \nEI";
    if (!ValidateContentStreamInlineImages(only_image, &err)) {
      return fail("WU-P8.1-04: payload containing EI was rejected");
    }
    const std::string with_illegal =
        only_image +
        " BI /W 1 /H 1 /BPC 8 /CS /RGB ID \001\002\003 EI";
    if (ValidateContentStreamInlineImages(with_illegal, &err)) {
      return fail("WU-P8.1-04: illegal inline image after EI payload passed");
    }
    if (err.find("inline image") == std::string::npos) {
      return fail("WU-P8.1-04: illegal inline image error was unclear");
    }
  }

  {
    // WU-P8.2-04: stroke geometry/colour and Tr mode are captured for partial
    // raster text replay, and EmitColor emits stroking operators.
    std::map<std::string, ExtGState> states;
    const InterpResult r = InterpretContent(
        "1.5 w 0 1 0 0 K 0 0 0 1 k "
        "BT /F1 12 Tf 10 20 Td 1 Tr (A) Tj ET "
        "BT /F1 12 Tf 10 30 Td 2 Tr (B) Tj ET "
        "BT /F1 12 Tf 10 40 Td 5 Tr (C) Tj ET "
        "BT /F1 12 Tf 10 50 Td 6 Tr (D) Tj ET",
        states, {}, 72.0f);
    if (r.text_runs.size() != 4) {
      return fail("WU-P8.2-04: expected four text runs");
    }
    const int expected_modes[4] = {1, 2, 5, 6};
    for (size_t i = 0; i < 4; ++i) {
      const InterpResult::TextRun& tr = r.text_runs[i];
      if (tr.text_rendering_mode != expected_modes[i] ||
          std::fabs(tr.line_width - 1.5) > 1e-9 ||
          tr.stroke_space != Space::kCMYK ||
          tr.stroke_color.size() != 4 || std::fabs(tr.stroke_color[1] - 1.0) > 1e-9) {
        return fail("WU-P8.2-04: Tr/stroke state was not captured");
      }
    }
    if (EmitColor(Space::kCMYK, {0, 1, 0, 0}, "", true) != "0 1 0 0 K" ||
        EmitColor(Space::kGray, {0.5}, "", true) != "0.5 G" ||
        EmitColor(Space::kDeviceN, {0.1, 0.2, 0.3}, "CS1", true) !=
            "/CS1 CS 0.1 0.2 0.3 SCN") {
      return fail("WU-P8.2-04: stroking EmitColor operator mismatch");
    }
  }

  {
    ColorSpaceInfo device_n;
    device_n.space = Space::kDeviceN;
    device_n.spot_name = "SpotA";
    const std::map<std::string, ColorSpaceInfo> spaces{{"CS1", device_n}};
    const InterpResult r = InterpretContent(
        "/CS1 cs 0.5 scn /CS1 CS 0.75 SCN "
        "1 0 0 rg 0 0.5 1 RG "
        "BT /F1 12 Tf 10 20 Td 1 Tr (A) Tj ET "
        "BT /F1 12 Tf 10 30 Td (B) Tj ET",
        {}, spaces, 72.0f);
    if (r.text_runs.size() != 2) {
      return fail("color-state reset: expected two text runs");
    }
    const InterpResult::TextRun& stroke_tr = r.text_runs[0];
    if (stroke_tr.space != Space::kRGB || !stroke_tr.cs_res_name.empty() ||
        !stroke_tr.spot_name.empty() || stroke_tr.stroke_space != Space::kRGB ||
        !stroke_tr.stroke_cs_res_name.empty() || !stroke_tr.stroke_spot.empty()) {
      return fail("color-state reset: stale DeviceN resource key survived");
    }
    const InterpResult::TextRun& fill_tr = r.text_runs[1];
    if (fill_tr.space != Space::kRGB || !fill_tr.cs_res_name.empty() ||
        !fill_tr.spot_name.empty()) {
      return fail("color-state reset: stale fill resource key survived");
    }
  }

  {
    // WU-P8.2-05: only one whitespace byte follows ID for binary inline data;
    // a leading 0x0A pixel byte is data, not part of a CRLF pair.
    std::string err;
    const std::string binary_cr_lf =
        std::string("BI /W 2 /H 1 /BPC 8 /CS /G ID\r\n") + "\xFF" + "EI";
    if (!ValidateContentStreamInlineImages(binary_cr_lf, &err)) {
      return fail("WU-P8.2-05: binary inline image after ID CR was rejected");
    }
    const std::string binary_cr_lf_with_illegal =
        binary_cr_lf + " BI /W 1 /H 1 /BPC 8 /CS /RGB ID \001\002\003 EI";
    if (ValidateContentStreamInlineImages(binary_cr_lf_with_illegal, &err)) {
      return fail("WU-P8.2-05: illegal inline image after binary CRLF passed");
    }
    const std::string spaced_binary_cr_lf =
        std::string("BI /W 2 /H 1 /BPC 8 /CS /G ID\r\n") + "\xFF" + " EI";
    if (!ValidateContentStreamInlineImages(spaced_binary_cr_lf, &err)) {
      return fail("WU-P8.2-05: spaced binary inline image was rejected");
    }
    const std::string spaced_binary_cr_lf_with_illegal =
        spaced_binary_cr_lf +
        " BI /W 1 /H 1 /BPC 8 /CS /RGB ID \001\002\003 EI";
    if (ValidateContentStreamInlineImages(spaced_binary_cr_lf_with_illegal,
                                          &err)) {
      return fail("WU-P8.2-05: illegal inline image after spaced binary passed");
    }
    const std::string uncompressed_inline =
        "BI /W 4 /H 1 /BPC 8 /CS /G ID \040EI\040 \nEI";
    if (!ValidateContentStreamInlineImages(uncompressed_inline, &err)) {
      return fail("WU-P8.2-05: standard uncompressed inline image regressed");
    }
    const std::string ascii_hex_crlf =
        "BI /W 1 /H 1 /BPC 8 /CS /G /F /AHx ID\r\n00> EI";
    if (!ValidateContentStreamInlineImages(ascii_hex_crlf, &err)) {
      return fail("WU-P8.2-05: ASCIIHexDecode inline image CRLF was rejected");
    }
  }

  {
    // WU-P8.1-01: indirect Indexed base normalization survives vector
    // reallocation when objs is at capacity (ASan/UBSan catches UAF).
    Obj root;
    root.oid = 1;
    root.gen = 0;
    root.dict = "[ /Indexed 20 0 R 1 <00FF> ]";
    Obj sep;
    sep.oid = 20;
    sep.gen = 0;
    sep.dict = "[/Separation /BrandRed /DeviceRGB 21 0 R]";
    Obj fn;
    fn.oid = 21;
    fn.gen = 0;
    fn.dict =
        "<< /FunctionType 2 /Domain [0 1] /N 1 /C0 [0 0 0] /C1 [1 0 0] >>";
    std::vector<Obj> objs;
    objs.push_back(root);
    objs.push_back(sep);
    objs.push_back(fn);
    objs.shrink_to_fit();
    if (objs.size() != objs.capacity()) {
      return fail("WU-P8.1-01: failed to force vector capacity");
    }
    ColorManager color_mgr("");
    std::string err;
    if (!NormalizePdfx1aColorSpaces(&objs, &color_mgr, &err)) {
      return fail("WU-P8.1-01: indirect Indexed RGB base normalization failed");
    }
    Obj* updated = FindObj(&objs, 20);
    if (updated == nullptr ||
        updated->dict.find("/DeviceCMYK") == std::string::npos ||
        updated->dict.find("/DeviceRGB") != std::string::npos) {
      return fail("WU-P8.1-01: indirect base was not normalized to DeviceCMYK");
    }
  }

  {
    // WU-P9.1-04: multi-hop indirect /ColorSpace dictionary references are
    // traversed to the final dictionary instead of stopping after one hop.
    std::vector<Obj> objs;
    Obj root;
    root.oid = 1;
    root.dict = "<< /Resources << /ColorSpace 10 0 R >> >>";
    Obj hop;
    hop.oid = 10;
    hop.dict = "11 0 R";
    Obj bad_space;
    bad_space.oid = 11;
    bad_space.dict = "<< /CS1 /DeviceRGB >>";
    objs = {root, hop, bad_space};
    std::string out;
    std::string err;
    if (NormalizeInlineColorSpaces(root.dict, &objs, nullptr, &out, &err)) {
      return fail("WU-P9.1-04: multi-hop indirect /DeviceRGB dictionary was accepted");
    }
    if (err.find("DeviceRGB") == std::string::npos) {
      return fail("WU-P9.1-04: multi-hop color-space diagnostic was unclear");
    }
    objs[2].dict = "<< /CS1 /DeviceCMYK >>";
    out.clear();
    err.clear();
    if (!NormalizeInlineColorSpaces(root.dict, &objs, nullptr, &out, &err)) {
      return fail("WU-P9.1-04: valid multi-hop /DeviceCMYK dictionary was rejected");
    }
  }

  {
    // WU-P9.1-05: DeviceN tint-function /Range clipping rejection must set a
    // non-empty diagnostic on the error output.
    Obj function;
    function.oid = 7;
    function.dict =
        "<< /FunctionType 2 /Domain [0 1] /N 1 /C0 [0 0 0 0] "
        "/C1 [1 0 0 0] /Range [0 0.5 0 1 0 1 0 1] >>";
    ColorSpaceInfo info;
    info.sep_fn_oid = function.oid;
    info.tint_c0 = {0, 0, 0, 0};
    info.tint_c1 = {1, 0, 0, 0};
    std::vector<Obj> objs{function};
    std::map<std::string, ColorSpaceInfo> inks{{"Spot", info}};
    std::map<std::string, std::string> cache;
    std::string err;
    const std::string result = RegisterDeviceNColorSpace(
        1, &objs, {"Spot"}, inks, &cache, true, nullptr, nullptr, nullptr, &err);
    if (!result.empty() || err.empty() ||
        err.find("/Range") == std::string::npos) {
      return fail("WU-P9.1-05: clipped /Range rejection lacked a diagnostic");
    }
  }

  {
    // WU-P9.1-06: EvalType4Tint rejects an undersized domain vector without OOB.
    std::vector<double> out;
    const std::vector<double> one_domain{0.0};
    if (EvalType4Tint("{ 0 }", 0.5, 1, &out, &one_domain)) {
      return fail("WU-P9.1-06: one-element domain was accepted");
    }
    const std::vector<double> empty_domain;
    if (EvalType4Tint("{ 0 }", 0.5, 1, &out, &empty_domain)) {
      return fail("WU-P9.1-06: empty domain was accepted");
    }
  }

  {
    // WU-P8.1-06: indirect /Contents array objects with leading whitespace are
    // still traversed for inline-image validation.
    Obj page;
    page.oid = 3;
    page.gen = 0;
    page.dict = "<< /Type /Page /Contents 5 0 R >>";
    Obj contents_arr;
    contents_arr.oid = 5;
    contents_arr.gen = 0;
    contents_arr.dict = "  [ 4 0 R ]";
    Obj content;
    content.oid = 4;
    content.gen = 0;
    content.is_stream = true;
    content.dict = "<< /Length 40 >>";
    content.raw_stream = "BI /W 1 /H 1 /CS /RGB ID \001 EI";
    std::vector<Obj> objs{page, contents_arr, content};
    ColorManager color_mgr("");
    std::string err;
    if (NormalizePdfx1aColorSpaces(&objs, &color_mgr, &err)) {
      return fail("WU-P8.1-06: leading-whitespace Contents array bypassed check");
    }
    if (err.find("inline image") == std::string::npos) {
      return fail("WU-P8.1-06: inline image error was unclear");
    }
  }

  {
    // WU-10-19: Lab Separation alternate is normalized to DeviceCMYK through
    // the OutputIntent ICC profile (ISO 32000-1 / PDF/X-1a §6.3.1).
    Obj fn;
    fn.oid = 7;
    fn.gen = 0;
    fn.dict = "<< /FunctionType 2 /Domain [0 1] /N 1 /C0 [50 0 0] /C1 [0 0 0] >>";
    std::vector<Obj> objs{fn};
    ColorManager mgr("");
    std::string out;
    std::string err;
    const std::string sep = "[/Separation /SpotLab /Lab << /WhitePoint [0.9505 1 1.089] >> 7 0 R]";
    if (!NormalizeSeparationArrayString(sep, &objs, &mgr, &out, &err)) {
      return fail(("WU-10-19: Lab Separation normalization failed: " + err).c_str());
    }
    if (out.find("/DeviceCMYK") == std::string::npos ||
        out.find("/Lab") != std::string::npos) {
      return fail("WU-10-19: Lab Separation did not convert to DeviceCMYK");
    }
  }
  {
    // WU-10-18: Pattern base colour spaces must be PDF/X-1a-safe.
    std::string out;
    std::string err;
    Obj icc;
    icc.oid = 7;
    icc.is_stream = true;
    icc.dict = "<< /N 3 >>";
    icc.raw_stream = "dummy";
    std::vector<Obj> objs{icc};
    for (const std::string bad : {
             "[/Pattern /DeviceRGB]",
             "[/Pattern /Lab << /WhitePoint [0.9505 1 1.089] >>]",
             "[/Pattern [/ICCBased 7 0 R]]"}) {
      if (NormalizeInlineColorSpaces(bad, &objs, nullptr, &out, &err)) {
        return fail(("WU-10-18: forbidden Pattern base accepted: " + bad).c_str());
      }
    }
    if (!NormalizeInlineColorSpaces("[/Pattern /DeviceCMYK]", &objs, nullptr, &out, &err) ||
        out.find("/DeviceCMYK") == std::string::npos) {
      return fail("WU-10-18: valid Pattern /DeviceCMYK was rejected");
    }
  }
  {
    // WU-10-14: /BM /Normal with ca<1 must be alpha-baked (not skipped), while
    // /BM /Multiply with ca<1 must route to rasterization.
    ExtGState normal = ReadExtGState("<< /Type /ExtGState /BM /Normal /ca 0.4 /CA 0.4 >>");
    ExtGState multiply = ReadExtGState("<< /Type /ExtGState /BM /Multiply /ca 0.5 >>");
    ExtGState arr = ReadExtGState("<< /BM [ /Normal /Compatible ] /ca 0.5 >>");
    ExtGState nonnormal_arr = ReadExtGState("<< /BM [ /Normal /Multiply ] /ca 0.5 >>");
    if (normal.has_blend || !multiply.has_blend || arr.has_blend || !nonnormal_arr.has_blend) {
      return fail("WU-10-14: blend-mode classification failed");
    }
    std::map<std::string, ExtGState> states{{"GS1", normal}};
    std::map<std::string, ColorSpaceInfo> cs;
    auto res = RewriteStream("q /GS1 gs 0 0 0 1 k 0 0 10 10 re f Q", states, cs);
    if (res.unsupported || res.transparent_fills == 0) {
      return fail("WU-10-14: /BM /Normal + ca<1 did not bake alpha");
    }
    states["GS1"] = multiply;
    auto res2 = RewriteStream("q /GS1 gs 0 0 0 1 k 0 0 10 10 re f Q", states, cs);
    if (!res2.unsupported) {
      return fail("WU-10-14: /BM /Multiply + ca<1 did not require rasterization");
    }
    // WU-10.1-11: split /BM and /ca ExtGState calls must still detect blend+alpha.
    ExtGState blend_only = ReadExtGState("<< /Type /ExtGState /BM /Multiply >>");
    ExtGState alpha_only = ReadExtGState("<< /Type /ExtGState /ca 0.5 >>");
    ExtGState normal_only = ReadExtGState("<< /Type /ExtGState /BM /Normal >>");
    std::map<std::string, ExtGState> split{{"GS1", blend_only}, {"GS2", alpha_only}};
    auto split_res = RewriteStream("q /GS1 gs /GS2 gs 0 0 0 1 k 0 0 10 10 re f Q", split, cs);
    if (!split_res.unsupported || !split_res.content.empty()) {
      return fail("WU-10.1-11: split /BM + /ca did not require rasterization");
    }
    auto reset_res = RewriteStream("q /GS1 gs /GS3 gs 0 0 0 1 k 0 0 10 10 re f Q",
                                   {{"GS1", blend_only}, {"GS3", normal_only}}, cs);
    if (reset_res.unsupported) {
      return fail("WU-10.1-11: /BM /Normal did not reset blend state");
    }
    // WU-10.2-04: a Do paint operator under a non-normal blend state must also
    // route to rasterization even without an explicit alpha value.
    auto do_blend = RewriteStream("q /GS1 gs /Im1 Do Q", {{"GS1", blend_only}}, cs);
    if (!do_blend.unsupported || !do_blend.content.empty()) {
      return fail("WU-10.2-04: Do under active non-normal blend was not rejected");
    }
  }
  {
    // WU-10-17: FlattenRegions propagates opaque topmost overprint + OPM.
    PaintObj a;
    a.subpaths = {{{0, 0}, {10, 0}, {10, 10}, {0, 10}}};
    a.color = {0.0, 1.0, 0.0, 0.0};
    a.space = Space::kCMYK;
    a.alpha = 1.0;
    a.overprint = true;
    a.overprint_mode = 1;
    auto regions = FlattenRegions({a}, false);
    if (regions.size() != 1 || !regions[0].overprint || regions[0].overprint_mode != 1) {
      return fail("WU-10-17: Region lost overprint/OPM");
    }
    const std::string vec = WriteVector(regions, 1, nullptr);
    if (vec.find("/PF_OP1 gs") == std::string::npos) {
      return fail("WU-10-17: WriteVector did not emit overprint ExtGState");
    }
    PaintObj b = a;
    b.subpaths = {{{0, 0}, {10, 0}, {10, 5}, {0, 5}}};
    b.overprint = false;
    b.overprint_mode = 0;
    auto regions2 = FlattenRegions({a, b}, false);
    const std::string vec2 = WriteVector(regions2, 1, nullptr);
    if (vec2.find("/PF_OP_OFF gs") == std::string::npos) {
      return fail("WU-10-17: WriteVector did not emit knockout reset");
    }
  }
  {
    // WU-10.1-07/08: recursive wrapped spot detection (/Indexed, /Pattern,
    // indirect refs) and cycle safety.
    std::vector<Obj> objs;
    if (!ColorSpaceValueIsSpot("[/Separation /Spot /DeviceCMYK 5 0 R]", &objs) ||
        !ColorSpaceValueIsSpot("[/DeviceN [/Spot] /DeviceCMYK 5 0 R]", &objs) ||
        !ColorSpaceValueIsSpot("[/Indexed [/Separation /SpotIdx /DeviceCMYK 5 0 R] 1 <00FF>]", &objs) ||
        !ColorSpaceValueIsSpot("[/Pattern [/Separation /SpotPat /DeviceCMYK 5 0 R]]", &objs) ||
        ColorSpaceValueIsSpot("[/Pattern /DeviceCMYK]", &objs) ||
        ColorSpaceValueIsSpot("[/Indexed /DeviceRGB 1 <00FF>]", &objs)) {
      return fail("WU-10.1-07/08: recursive wrapped spot detection failed");
    }
    Obj sep;
    sep.oid = 10;
    sep.dict = "[/Separation /IndirectSpot /DeviceCMYK 11 0 R]";
    Obj cyc1;
    cyc1.oid = 12;
    cyc1.dict = "13 0 R";
    Obj cyc2;
    cyc2.oid = 13;
    cyc2.dict = "12 0 R";
    objs = {sep, cyc1, cyc2};
    if (!ColorSpaceValueIsSpot("[/Pattern 10 0 R]", &objs) ||
        ColorSpaceValueIsSpot("12 0 R", &objs)) {
      return fail("WU-10.1-07/08: indirect ref or cycle guard failed");
    }
    // Direct /ColorSpace array on a Shading/Image must fail closed in the
    // final convert-to-process prune verification (never rc=0 with spot left).
    Obj shading;
    shading.oid = 20;
    shading.dict = "<< /ShadingType 2 /ColorSpace [/Separation /SpotSh /DeviceCMYK 11 0 R] >>";
    std::vector<Obj> prune_objs{shading};
    std::string prune_err;
    if (PruneSpotColorSpacesForConvert(&prune_objs, &prune_err) ||
        prune_err.find("Spot colour-space resource remains") == std::string::npos) {
      return fail("WU-10.1-07: direct spot /ColorSpace array was not fail-closed");
    }
    Obj wrapped;
    wrapped.oid = 21;
    wrapped.dict = "<< /ColorSpace << /CS1 [/Indexed [/Separation /SpotIdx /DeviceCMYK 11 0 R] 1 <00FF>] >> >>";
    std::vector<Obj> prune_wrapped{wrapped};
    std::string prune_wrapped_err;
    if (!PruneSpotColorSpacesForConvert(&prune_wrapped, &prune_wrapped_err) ||
        prune_wrapped[0].dict.find("/Separation") != std::string::npos) {
      return fail("WU-10.1-08: wrapped spot resource was not pruned");
    }
  }
  {
    // WU-12.1-01: escaped PDF names and /RGB abbreviations in cs/CS and
    // inline-image headers must be detected as DeviceRGB operators.
    if (!StreamContainsDeviceRgbOp("q /Device#52GB cs 1 0 0 sc 0 0 10 10 re f Q") ||
        !StreamContainsDeviceRgbOp("q /RGB cs 1 0 0 sc 0 0 10 10 re f Q") ||
        !StreamContainsDeviceRgbOp("q /Device#52GB CS 1 0 0 SC 0 0 10 10 re S Q") ||
        !StreamContainsDeviceRgbOp("BI /W 1 /H 1 /C#53 /Device#52GB /BPC 8 ID \x01\x02\x03 EI") ||
        !StreamContainsDeviceRgbOp("BI /W 1 /H 1 /CS /RGB /BPC 8 ID \x01\x02\x03 EI") ||
        StreamContainsDeviceRgbOp("q 0 0 0 1 k (1 0 0 rg) Tj Q")) {
      return fail("WU-12.1-01: escaped/abbreviated DeviceRGB detection failed");
    }
  }
  {
    // WU-12.1-02: forbidden structure keys nested in dictionaries/arrays must
    // be rejected; malformed containers remain safe (no false rejection).
    std::vector<Obj> objs;
    Obj annot;
    annot.oid = 1;
    annot.dict =
        "<< /Type /Annot /A << /S /JavaScript /JS (app.alert(1)) >> >>";
    objs = {annot};
    std::string err;
    if (ValidatePdfx1aForbiddenStructures(&objs, -1, &err) ||
        err.find("JavaScript") == std::string::npos) {
      return fail("WU-12.1-02: nested /A JavaScript was not rejected");
    }
    Obj page;
    page.oid = 2;
    page.dict = "<< /Type /Page /AA << /O << /S /Java#53cript >> >> >>";
    objs = {page};
    err.clear();
    if (ValidatePdfx1aForbiddenStructures(&objs, -1, &err) ||
        err.find("JavaScript") == std::string::npos) {
      return fail("WU-12.1-02: nested /AA escaped /S was not rejected");
    }
    Obj opi;
    opi.oid = 3;
    opi.dict = "<< /Foo [ << /Bar << /OPI << /1.3 << >> >> >> >> ] >>";
    objs = {opi};
    err.clear();
    if (ValidatePdfx1aForbiddenStructures(&objs, -1, &err) ||
        err.find("/OPI") == std::string::npos) {
      return fail("WU-12.1-02: nested /OPI array entry was not rejected");
    }
    Obj bad_ap;
    bad_ap.oid = 4;
    bad_ap.dict = "<< /Type /Annot /AP << /N << >>";
    objs = {bad_ap};
    err.clear();
    if (!ValidatePdfx1aForbiddenStructures(&objs, -1, &err)) {
      return fail("WU-12.1-02: malformed annotation AP was wrongly rejected");
    }
  }
  {
    // WU-12.1-03: inherited /Resources must not lose the original page /Annots.
    Obj pages;
    pages.oid = 2;
    pages.dict = "<< /Type /Pages /Kids [3 0 R] /Count 1 /Resources << >> >>";
    Obj page;
    page.oid = 3;
    page.dict =
        "<< /Type /Page /Parent 2 0 R /Annots [5 0 R] /Contents 4 0 R >>";
    Obj content;
    content.oid = 4;
    content.is_stream = true;
    content.dict = "<< /Length 16 >>";
    content.raw_stream = "q 0 0 0 1 k Q\n";
    Obj annot;
    annot.oid = 5;
    annot.dict = "<< /Type /Annot /AP << /N 6 0 R >> >>";
    Obj form;
    form.oid = 6;
    form.is_stream = true;
    form.dict =
        "<< /Type /XObject /Subtype /Form /BBox [0 0 100 100] /Length 29 >>";
    form.raw_stream = "q 1 0 0 rg 0 0 10 10 re f Q\n";
    std::vector<Obj> objs{pages, page, content, annot, form};
    if (!PageUsesDeviceRgb(3, &objs)) {
      return fail("WU-12.1-03: inherited-resources page annotation RGB missed");
    }
  }
  std::cout << "pdf_rewriter_test: PASS\n";
  return 0;
}
