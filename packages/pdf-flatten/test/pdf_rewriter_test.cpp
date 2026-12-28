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

  std::cout << "pdf_rewriter_test: PASS\n";
  return 0;
}
