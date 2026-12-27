// Unit test for StripDictEntry (transparency-structure dictionary scrubbing).
//
// Covers top-level-only entry removal with token-aware value skipping:
// name / number / indirect-reference / boolean / null values, literal strings
// that contain `>>` / `[` / `(`, hex strings, arrays, nested dictionaries,
// missing keys, `/ca` vs `/CA`, and a key with no value.

#include "dict_tools.hpp"

#include <cstdio>
#include <string>

namespace {

int failures = 0;

/// Asserts `StripDictEntry(input, key)` equals `expected` exactly.
void Check(const std::string& input, std::string_view key,
           const std::string& expected, const char* what) {
  const std::string got = pdf_flatten::StripDictEntry(input, key);
  if (got != expected) {
    std::fprintf(stderr,
                 "FAIL: %s\n  input:    %s\n  expected: %s\n  got:      %s\n",
                 what, input.c_str(), expected.c_str(), got.c_str());
    ++failures;
  }
}

}  // namespace

int main() {
  // Value kinds: name, number, indirect reference, boolean, null.
  Check("<< /ca /Multiply >>", "/ca", "<< >>", "name value");
  Check("<< /ca 0.5 >>", "/ca", "<< >>", "number value");
  Check("<< /ca 5 0 R >>", "/ca", "<< >>", "indirect reference value");
  Check("<< /ca true >>", "/ca", "<< >>", "boolean value");
  Check("<< /ca null >>", "/ca", "<< >>", "null value");

  // String values, including delimiters that would otherwise look like
  // dictionary boundaries.
  Check("<< /Foo (a >> b [ c (d)]) >>", "/Foo", "<< >>",
        "literal string with >> [ (");
  Check("<< /Foo <414243> >>", "/Foo", "<< >>", "hex string value");

  // Container values: arrays and nested dictionaries.
  Check("<< /ca [1 2 3] >>", "/ca", "<< >>", "array value");
  Check("<< /Foo << /ca 0.5 >> >>", "/Foo", "<< >>", "nested dict value");

  // Keys inside strings / arrays / nested dicts are never touched.
  Check("<< /Foo (not /ca) /ca 0.5 >>", "/ca", "<< /Foo (not /ca) >>",
        "/ca inside literal string preserved");
  Check("<< /Foo [1 2 /ca 0.5] >>", "/ca", "<< /Foo [1 2 /ca 0.5] >>",
        "/ca inside array preserved");
  Check("<< /Foo << /ca 0.5 >> >>", "/ca", "<< /Foo << /ca 0.5 >> >>",
        "/ca inside nested dict preserved");

  // A missing key returns the input unchanged.
  Check("<< /Type /ExtGState /BM /Multiply >>", "/ca",
        "<< /Type /ExtGState /BM /Multiply >>", "missing key unchanged");

  // Case-sensitive: /ca and /CA are distinct keys.
  Check("<< /CA 0.5 /ca 0.4 >>", "/ca", "<< /CA 0.5 >>",
        "/ca does not match /CA");
  Check("<< /CA 0.5 /ca 0.4 >>", "/CA", "<< /ca 0.4 >>",
        "/CA does not match /ca");

  // A key immediately before `>>` has no value; it is removed cleanly.
  Check("<< /Foo >>", "/Foo", "<< >>", "key with no value");

  // --- Tight delimiters (no whitespace between tokens) ---
  Check("<</ca 0.5/BM/Multiply>>", "/ca", "<</BM/Multiply>>",
        "tight outer <<>> strip /ca");
  Check("<</ca 0.5/BM/Multiply>>", "/BM", "<</ca 0.5>>",
        "tight outer <<>> strip /BM");
  Check("<</SMask 5 0 R/ca 0.5>>", "/SMask", "<</ca 0.5>>",
        "tight indirect ref before /");
  Check("<</SMask 5 0 R/ca 0.5>>", "/ca", "<</SMask 5 0 R>>",
        "tight value before >>");
  Check("<</ca 0.5>>", "/ca", "<<>>", "single tight entry");
  Check("<</ca/Multiply/BM/Screen>>", "/ca", "<</BM/Screen>>",
        "tight name value before /");
  Check("<</ca 0.5(hello)>>", "/ca", "<<(hello)>>",
        "number terminated by (");
  Check("<</ca 0.5<4142>>>", "/ca", "<<<4142>>>",
        "number terminated by <");
  Check("<</ca 0.5[1 2]>>", "/ca", "<<[1 2]>>", "number terminated by [");
  Check("<</ca true/BM/Multiply>>", "/ca", "<</BM/Multiply>>",
        "boolean terminated by /");
  Check("<</ca null/BM/Multiply>>", "/ca", "<</BM/Multiply>>",
        "null terminated by /");
  Check("<</SMask 5 0 R(str)>>", "/SMask", "<<(str)>>",
        "indirect ref terminated by (");
  Check("<</SMask 5 0 R<41>>>", "/SMask", "<<<41>>>",
        "indirect ref terminated by <");
  Check("<</SMask 5 0 R[1]>>", "/SMask", "<<[1]>>",
        "indirect ref terminated by [");
  Check("<</SMask 5 0 R>>", "/SMask", "<<>>",
        "indirect ref terminated by >>");
  Check("<</ca 0.5%comment\n/BM/Multiply>>", "/ca", "<<%comment\n/BM/Multiply>>",
        "number terminated by comment");
  Check("<</SMask 5 0 R%comment\n/BM/Multiply>>", "/SMask",
        "<<%comment\n/BM/Multiply>>", "indirect ref terminated by comment");

  // --- Comments containing target keys, >>, ], or fake delimiters ---
  Check("<< % /ca 0.5\n/BM /Multiply >>", "/ca",
        "<< % /ca 0.5\n/BM /Multiply >>", "comment containing key untouched");
  Check("<< /Foo 1 % /ca 0.5 >>\n/ca 0.3 >>", "/ca",
        "<< /Foo 1 % /ca 0.5 >>\n>>", "comment with key and >> skipped");
  Check("<< /A [1 % ]\n 2] /ca 0.5 >>", "/ca",
        "<< /A [1 % ]\n 2] >>", "comment with ] inside array skipped");
  Check("<< /A << /B 1 % >>\n >> /ca 0.5 >>", "/ca",
        "<< /A << /B 1 % >>\n >> >>", "comment with >> inside nested dict");
  Check("<< /ca 0.5 % keep\n/BM /Normal >>", "/ca",
        "<< % keep\n/BM /Normal >>", "trailing comment preserved on strip");
  Check("<< /ca % comment\n0.5 /BM /Normal >>", "/ca",
        "<< /BM /Normal >>", "comment between key and value");
  Check("<< /SMask 5 % c\n0 % c\nR /BM /Normal >>", "/SMask",
        "<< /BM /Normal >>", "comments inside indirect reference");

  // --- Outer-delimiter-less dict with nested dict ---
  Check("/ca 0.5 /Foo << /ca 0.3 >>", "/ca", "/Foo << /ca 0.3 >>",
        "no outer <<>> strips top-level only");
  Check("/Foo << /ca 0.3 >>", "/ca", "/Foo << /ca 0.3 >>",
        "no outer <<>> does not jump into nested dict");
  Check("/Foo << /ca 0.3 >> /ca 0.5", "/ca", "/Foo << /ca 0.3 >> ",
        "no outer <<>> strips trailing top-level key");
  Check("  % leading comment\n<< /ca 0.5 /BM /Normal >>", "/ca",
        "  % leading comment\n<< /BM /Normal >>",
        "leading whitespace and comment before outer <<");

  // --- Bare key at EOF and truncated inputs ---
  Check("/ca", "/ca", "", "bare key only at EOF");
  Check("<< /ca", "/ca", "<< ", "bare key in truncated dict");
  Check("<< /BM /Normal /ca", "/ca", "<< /BM /Normal ",
        "trailing bare key in truncated dict");
  Check("<< /Foo (unterminated /ca 0.5", "/ca",
        "<< /Foo (unterminated /ca 0.5", "unterminated literal string fails closed");
  Check("<< /Foo <4142 /ca 0.5", "/ca",
        "<< /Foo <4142 /ca 0.5", "unterminated hex string fails closed");
  Check("<< /Foo [1 2 /ca 0.5", "/ca",
        "<< /Foo [1 2 /ca 0.5", "unterminated array fails closed");
  Check("<< /Foo << /ca 0.5", "/ca",
        "<< /Foo << /ca 0.5", "unterminated nested dict fails closed");

  // --- Prefix collisions, repeated keys, escaped/nested parens, hex ---
  Check("<< /ca2 0.5 /ca 0.4 >>", "/ca", "<< /ca2 0.5 >>",
        "prefix collision /ca2 preserved");
  Check("<< /ca_old 0.5 /ca 0.4 >>", "/ca", "<< /ca_old 0.5 >>",
        "prefix collision /ca_old preserved");
  Check("<< /ca 0.5 /BM /Normal /ca 0.2 >>", "/ca", "<< /BM /Normal >>",
        "repeated keys all removed");
  Check("<< /ca 0.5 /ca 0.2 >>", "/ca", "<< >>", "adjacent repeated keys");
  Check("<< /Foo (a \\) \\( (nested) \\\\) /ca 0.5 >>", "/ca",
        "<< /Foo (a \\) \\( (nested) \\\\) >>",
        "escaped and nested parens in string");
  Check("<< /Foo (\\)/ca 0.5) /BM /Normal >>", "/ca",
        "<< /Foo (\\)/ca 0.5) /BM /Normal >>",
        "escaped paren before fake key in string");
  Check("<< /Foo <2F636120302E35> /ca 0.5 >>", "/ca",
        "<< /Foo <2F636120302E35> >>", "hex string before target key");
  Check("<< /Foo [(>>) % ] \n /ca 0.5] /ca 0.2 >>", "/ca",
        "<< /Foo [(>>) % ] \n /ca 0.5] >>",
        "array with string >> and comment containing ] and key");
  Check("<< /Foo << /Bar (>>) /Baz <41> >> /ca 0.5 >>", "/ca",
        "<< /Foo << /Bar (>>) /Baz <41> >> >>",
        "nested dict containing string >> and hex string");
  Check("<< /Foo 123 /Bar 456 >>", "/Foo", "<< /Bar 456 >>",
        "non-digit-ref plain integer followed by /");
  Check("<< /Foo 5 0 R2 /ca 0.5 >>", "/ca", "<< /Foo 5 0 R2 >>",
        "R2 is not an indirect ref terminator");
  Check("<< /ca 0.5 /BM /Normal >>", "ca", "<< /ca 0.5 /BM /Normal >>",
        "key without leading slash ignored");
  Check("<< /ca 0.5 >>", "/", "<< /ca 0.5 >>", "bare slash key ignored");
  Check("<< /ca {1 2} >>", "/ca", "<< /ca {1 2} >>",
        "brace delimiter stops bare token safely");
  Check("<< /Foo (bar) >>", "/Foo", "<< >>", "strip simple literal string");
  Check("<< /A (x) /B 1 2 R /C [<< /A 9 >>] /D /E >>", "/A",
        "<< /B 1 2 R /C [<< /A 9 >>] /D /E >>",
        "complex mixed dict strips only top-level /A");
  Check("<< /A 1 /B /C /ca 0.5\r\n/D 2 >>", "/ca",
        "<< /A 1 /B /C /D 2 >>", "CRLF whitespace consumed cleanly");
  Check("<< /ca 0.5 >>", "/ca", "<< >>", "final sanity check");

  if (failures == 0) {
    std::printf("dict_tools_test: PASS\n");
    return 0;
  }
  std::fprintf(stderr, "dict_tools_test: %d failure(s)\n", failures);
  return 1;
}
