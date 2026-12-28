#include "../src/pdf_rewriter.cpp"

#include <iostream>
#include <string>
#include <vector>

using namespace pdf_flatten;

namespace {

int fail(const char* message) {
  std::cerr << "pdf_rewriter_test: " << message << "\n";
  return 1;
}

}  // namespace

int main() {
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

  std::cout << "pdf_rewriter_test: PASS\n";
  return 0;
}
