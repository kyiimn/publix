#!/usr/bin/env bash
# End-to-end tests for the flatten-pdf CLI (PDF/X-1a single mode).
#
# Usage: bash test/run-tests.sh
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BIN="$ROOT/build/flatten-pdf"
ICC="$ROOT/icc/ISOcoated_v2_eci.icc"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

cmake -S "$ROOT" -B "$ROOT/build" -G Ninja >/dev/null
cmake --build "$ROOT/build" >/dev/null

fail=0

section() {
  echo
  echo "=== $* ==="
}

# ---------------------------------------------------------------------------
# Group A: CLI contract and error handling
# ---------------------------------------------------------------------------
section "Group A: CLI contract and error handling"

for sub in render detect rewrite foo; do
  rc=0
  "$BIN" "$sub" "$ROOT/test/fixtures/opaque.pdf" "$TMP/out.pdf" \
    >/dev/null 2>"$TMP/err" || rc=$?
  if [[ "$rc" != "2" ]]; then
    echo "FAIL: unknown subcommand '$sub' expected exit 2, got $rc"
    fail=1
  fi
done

for flag in --scrub-transparency --unknown-flag; do
  rc=0
  "$BIN" flatten "$ROOT/test/fixtures/opaque.pdf" "$TMP/out.pdf" "$flag" \
    >/dev/null 2>"$TMP/err" || rc=$?
  if [[ "$rc" != "2" ]]; then
    echo "FAIL: unknown option '$flag' expected exit 2, got $rc"
    fail=1
  fi
done

rc=0
"$BIN" flatten "$ROOT/test/fixtures/opaque.pdf" "$TMP/out.pdf" \
  --icc /nonexistent.icc >/dev/null 2>"$TMP/icc.err" || rc=$?
if [[ "$rc" == "0" ]]; then
  echo "FAIL: --icc /nonexistent.icc unexpectedly succeeded"
  fail=1
elif ! grep -q "/nonexistent.icc" "$TMP/icc.err"; then
  echo "FAIL: --icc error did not mention the path: $(cat "$TMP/icc.err")"
  fail=1
fi

rc=0
"$BIN" flatten "$ROOT/test/fixtures/encrypted.pdf" "$TMP/enc.pdf" 150 \
  >/dev/null 2>&1 || rc=$?
if [[ "$rc" == "0" ]]; then
  echo "FAIL: encrypted.pdf flattened (should refuse)"
  fail=1
fi

# ---------------------------------------------------------------------------
# Group B: C++ unit tests (11 binaries)
# ---------------------------------------------------------------------------
section "Group B: C++ unit tests"

UNIT_TESTS=(
  pdf_dom_test
  dict_tools_test
  grid_heuristic_test
  tile_manager_test
  icc_test
  color_manager_test
  contour_generator_test
  offset_computer_test
  thick_stroker_test
  arc_generator_test
  dash_stroker_test
  path_stroker_runner_test
)

for t in "${UNIT_TESTS[@]}"; do
  if [[ ! -x "$ROOT/build/$t" ]]; then
    echo "FAIL: missing unit test binary: $t"
    fail=1
    continue
  fi
  if ! "$ROOT/build/$t"; then
    echo "FAIL: unit test failed: $t"
    fail=1
  fi
done

# ---------------------------------------------------------------------------
# Group C: Fixture E2E PDF/X-1a invariants + Ghostscript CMYK visual check
# ---------------------------------------------------------------------------
section "Group C: Fixture E2E PDF/X-1a invariants and visual regression"

if ! python3 - "$BIN" "$ROOT" "$TMP" <<'PY'
import os
import re
import subprocess
import sys

BIN, ROOT, TMP = sys.argv[1], sys.argv[2], sys.argv[3]
ICC = os.path.join(ROOT, "icc", "ISOcoated_v2_eci.icc")

FIXTURES = [
    "transparent", "opaque", "nearopaque", "mixed", "overlap", "blend",
    "blend_hue", "blend_overprint_spot", "smask", "smask_path",
    "group_knockout", "gradient", "cmyk_shading", "constant_shading",
    "stroke_vector", "text", "text_over_color", "inline_extgstate",
    "pdflib_text", "gsreset", "shading_plus_fill", "curve", "clip", "spot",
    "overprint", "thin",
]
FORBIDDEN_KEYS = (
    b"/BM", b"/SMask", b"/SMaskInData", b"/Group", b"/ca", b"/CA",
    b"/HTP", b"/Matte", b"/AIS", b"/TK",
)
VISUAL_FIXTURES = [
    "transparent", "overlap", "blend", "stroke_vector", "constant_shading",
    "mixed",
]

failures = 0


def fail(message: str) -> None:
    global failures
    print(f"FAIL: {message}")
    failures += 1


def check_x1a(name: str, output_path: str) -> None:
    chk = subprocess.run(["qpdf", "--check", output_path],
                         capture_output=True, text=True)
    if chk.returncode not in (0, 3):
        fail(f"{name}: qpdf --check failed: {chk.stderr}")
        return
    q = subprocess.run(
        ["qpdf", "--qdf", "--object-streams=disable", output_path, "-"],
        capture_output=True, check=True,
    ).stdout
    for key in FORBIDDEN_KEYS:
        if re.search(re.escape(key) + rb"(?![A-Za-z0-9_])", q):
            fail(f"{name}: leaked forbidden transparency key {key.decode()}")
    if re.search(rb"(?<![A-Za-z0-9_])(rg|RG)(?![A-Za-z0-9_])", q):
        fail(f"{name}: leaked DeviceRGB operator (rg/RG)")
    if b"/DeviceRGB" in q:
        fail(f"{name}: leaked /DeviceRGB")
    with open(output_path, "rb") as f:
        header = f.read(8)
    if header != b"%PDF-1.3":
        fail(f"{name}: expected %PDF-1.3 header, got {header!r}")


def flatten(inp: str, out: str, *extra: str) -> bool:
    r = subprocess.run(
        [BIN, "flatten", inp, out, *extra],
        capture_output=True, text=True,
    )
    if r.returncode != 0:
        fail(f"flatten failed for {os.path.basename(inp)}: {r.stderr.strip()}")
        return False
    return True


for name in FIXTURES:
    inp = os.path.join(ROOT, "test", "fixtures", f"{name}.pdf")
    out = os.path.join(TMP, f"{name}.x1a.pdf")
    if flatten(inp, out, "150"):
        check_x1a(name, out)

# Tiling mode (regular 2x2 grid), low-quality complexity tiles, explicit ICC.
for tag, fixture, extra in (
    ("tiling", "transparent", ("150", "100", "1", "2", "2")),
    ("quality0", "flat_mixed", ("150", "0")),
    ("explicit_icc", "cmyk_shading", ("150", "100", "--icc", ICC)),
):
    inp = os.path.join(ROOT, "test", "fixtures", f"{fixture}.pdf")
    out = os.path.join(TMP, f"{tag}.x1a.pdf")
    if flatten(inp, out, *extra):
        check_x1a(tag, out)


def render_pam(pdf_path: str, pam_path: str):
    r = subprocess.run(
        ["gs", "-q", "-dNOPAUSE", "-dBATCH", "-sDEVICE=pamcmyk32", "-r150",
         f"-sOutputFile={pam_path}", pdf_path],
        capture_output=True, text=True,
    )
    if r.returncode != 0:
        raise RuntimeError(f"gs pamcmyk32 failed for {pdf_path}: {r.stderr}")
    data = open(pam_path, "rb").read()
    marker = b"ENDHDR\n"
    end = data.index(marker) + len(marker)
    vals = {}
    for line in data[:end].decode("latin1").splitlines():
        if " " in line:
            key, value = line.split(" ", 1)
            vals[key] = value
    return (
        int(vals["WIDTH"]),
        int(vals["HEIGHT"]),
        int(vals["DEPTH"]),
        data[end:],
    )


for name in VISUAL_FIXTURES:
    orig_pdf = os.path.join(ROOT, "test", "fixtures", f"{name}.pdf")
    flat_pdf = os.path.join(TMP, f"{name}.x1a.pdf")
    if not os.path.exists(flat_pdf):
        continue
    try:
        w1, h1, d1, p1 = render_pam(orig_pdf, os.path.join(TMP, f"{name}.orig.pam"))
        w2, h2, d2, p2 = render_pam(flat_pdf, os.path.join(TMP, f"{name}.flat.pam"))
    except RuntimeError as error:
        fail(str(error))
        continue
    if (w1, h1, d1) != (w2, h2, d2):
        fail(f"{name}: render geometry mismatch")
        continue
    total = w1 * h1
    changed = 0
    for i in range(0, len(p1), d1):
        if max(abs(p1[i + j] - p2[i + j]) for j in range(d1)) > 64:
            changed += 1
    ratio = changed / total if total else 0.0
    if ratio > 0.01:
        fail(f"{name}: visual CMYK mismatch {changed}/{total} ({ratio:.2%})")
    else:
        print(f"visual {name}: changed={changed}/{total} ({ratio:.3%})")

if failures:
    raise SystemExit(1)
print("Group C: PASS")
PY
then
  fail=1
fi

# ---------------------------------------------------------------------------
# Group D: Inline audit regression blocks (legacy flag removed)
# ---------------------------------------------------------------------------
section "Group D: Inline audit and clip-bleed regression blocks"

# 24. Audit regression suite (TJ clip width, nested bracket in TJ, Q inside
#     BT..ET, Td+T*, escaped literal strings, /Type-less & indirect /ExtGState,
#     tight trailer /Info+/ID, inline ExtGState string safety, nested
#     translucent rect inside colored backdrop, opaque image preservation,
#     /AIS scrub, nested Form XObject double-alpha, empty --icc, CMYK-only
#     raster).
if ! python3 - "$BIN" "$TMP" <<'PY'
import os, re, subprocess, sys, zlib
from PIL import Image

BIN, TMP = sys.argv[1], sys.argv[2]

def build_pdf(objs, extra_trailer=b""):
    out = bytearray(b"%PDF-1.4\n")
    offs = [0]
    for obj in objs:
        offs.append(len(out))
        out += f"{len(offs)-1} 0 obj\n".encode() + obj + b"\nendobj\n"
    xref = len(out)
    out += f"xref\n0 {len(offs)}\n0000000000 65535 f \n".encode()
    for o in offs[1:]:
        out += f"{o:010d} 00000 n \n".encode()
    out += f"trailer\n<< /Size {len(offs)} /Root 1 0 R{extra_trailer.decode('latin1')} >>\nstartxref\n{xref}\n%%EOF\n".encode("latin1")
    return bytes(out)

def stream_obj(data, extra=b""):
    return (b"<< " + extra + b" /Length " + str(len(data)).encode() +
            b" >>\nstream\n" + data + b"\nendstream")

def run_flatten(name, pdf_bytes, dpi=150):
    inp = os.path.join(TMP, f"{name}.in.pdf")
    out = os.path.join(TMP, f"{name}.out.pdf")
    open(inp, "wb").write(pdf_bytes)
    cmd = [BIN, "flatten", inp, out, str(dpi)]
    r = subprocess.run(cmd, capture_output=True, text=True)
    assert r.returncode == 0, f"{name}: flatten failed: {r.stderr}"
    return inp, out, open(out, "rb").read()

def qdf_bytes(pdf_path):
    return subprocess.run(
        ["qpdf", "--qdf", "--object-streams=disable", pdf_path, "-"],
        capture_output=True, check=True,
    ).stdout

def render_rgb(pdf_path, tag, dpi=150):
    png = os.path.join(TMP, f"{tag}.png")
    r = subprocess.run(
        ["gs", "-q", "-dNOPAUSE", "-dBATCH", "-sDEVICE=png16m", f"-r{dpi}",
         f"-sOutputFile={png}", pdf_path],
        capture_output=True, text=True,
    )
    assert r.returncode == 0, f"gs png16m failed: {r.stderr}"
    return Image.open(png).convert("RGB")

def pixel_rgb(img, x, y):
    return img.getpixel((int(x), int(y)))

def decoded_streams(pdf_bytes):
    out = []
    for m in re.finditer(rb"stream\r?\n(.*?)\r?\nendstream", pdf_bytes, re.S):
        raw = m.group(1)
        try:
            out.append(zlib.decompress(raw))
        except Exception:
            out.append(raw)
    return out

def count_dark_pixels(img, x0, y0, x1, y1):
    w, h = img.size
    dark = 0
    for y in range(max(0, int(y0)), min(h, int(y1))):
        for x in range(max(0, int(x0)), min(w, int(x1))):
            r, g, b = img.getpixel((x, y))
            if r < 100 and g < 100 and b < 100:
                dark += 1
    return dark

# (1) TJ on colored backdrop: all glyphs (not just first char!) must survive.
cs = b"0 0 1 0 k 0 0 400 100 re f\n0 0 0 1 k BT /F1 30 Tf 20 35 Td [(H) -40 (ELLO WORLD)] TJ ET\n"
_, out_tj, data_tj = run_flatten("tj_bg", build_pdf([
    b"<< /Type /Catalog /Pages 2 0 R >>",
    b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 100] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    stream_obj(cs),
]))
# Force through transparency path too (with /GS1 ca=0.8 over backdrop):
cs2 = b"0 0 1 0 k 0 0 400 100 re f\n/GS1 gs 0 0 0 1 k BT /F1 30 Tf 20 35 Td [(H) -40 (ELLO WORLD)] TJ ET\n"
inp_tj2, out_tj2, _ = run_flatten("tj_bg_tr", build_pdf([
    b"<< /Type /Catalog /Pages 2 0 R >>",
    b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 100] /Resources << /Font << /F1 4 0 R >> /ExtGState << /GS1 6 0 R >> >> /Contents 5 0 R >>",
    b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    stream_obj(cs2),
    b"<< /Type /ExtGState /ca 0.8 >>",
]))
img_tj = render_rgb(out_tj2, "tj")
right_dark = count_dark_pixels(img_tj, img_tj.size[0] // 2, 0,
                               img_tj.size[0], img_tj.size[1])
assert right_dark > 50, f"TJ right-side glyphs erased (dark={right_dark})"

# (2) [(a]b) -20 (c)] TJ must not truncate at `]` inside literal string.
cs3 = b"0 0 1 0 k 0 0 300 100 re f\n/GS1 gs 0 0 0 1 k BT /F1 24 Tf 20 35 Td [(a]b) -20 (c)] TJ ET\n"
_, out_br, data_br = run_flatten("tj_bracket", build_pdf([
    b"<< /Type /Catalog /Pages 2 0 R >>",
    b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 100] /Resources << /Font << /F1 4 0 R >> /ExtGState << /GS1 6 0 R >> >> /Contents 5 0 R >>",
    b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    stream_obj(cs3),
    b"<< /Type /ExtGState /ca 0.8 >>",
]))
joined_br = qdf_bytes(out_br)
assert b"[(a]b) -20 (c)] TJ" in joined_br, f"TJ bracket lost: {joined_br!r}"

# (3) Q inside BT...ET must not erase text!
cs4 = b"0 0 1 0 k 0 0 300 100 re f\nBT /F1 24 Tf 20 35 Td q /GS1 gs 0 0 0 1 k (KEEP) Tj Q ET\n"
_, out_q, data_q = run_flatten("q_in_bt", build_pdf([
    b"<< /Type /Catalog /Pages 2 0 R >>",
    b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 100] /Resources << /Font << /F1 4 0 R >> /ExtGState << /GS1 6 0 R >> >> /Contents 5 0 R >>",
    b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    stream_obj(cs4),
    b"<< /Type /ExtGState /ca 0.8 >>",
]))
joined_q = qdf_bytes(out_q)
assert b"(KEEP) Tj" in joined_q, f"Q inside BT..ET erased text: {joined_q!r}"

# (4) Escaped literal string `(a\(b\)c)` must not be double-escaped!
cs5 = b"0 0 1 0 k 0 0 300 100 re f\n/GS1 gs 0 0 0 1 k BT /F1 24 Tf 20 35 Td (a\\(b\\)c) Tj ET\n"
_, out_esc, data_esc = run_flatten("esc_lit", build_pdf([
    b"<< /Type /Catalog /Pages 2 0 R >>",
    b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 100] /Resources << /Font << /F1 4 0 R >> /ExtGState << /GS1 6 0 R >> >> /Contents 5 0 R >>",
    b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    stream_obj(cs5),
    b"<< /Type /ExtGState /ca 0.8 >>",
]))
joined_esc = qdf_bytes(out_esc)
assert b"(a\\(b\\)c) Tj" in joined_esc, f"Literal string double-escaped: {joined_esc!r}"

# (5) /Type-less ExtGState, indirect /ExtGState map, /TK and /AIS scrubbed!
_, out_ind, data_ind = run_flatten("indirect_gs", build_pdf([
    b"<< /Type /Catalog /Pages 2 0 R >>",
    b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Resources << /ExtGState 4 0 R >> /Contents 6 0 R >>",
    b"<< /GS1 5 0 R /GS2 << /ca 1 /AIS false /BM /Normal /TK true >> >>",
    b"<< /ca 0.5 /CA 0.5 /BM /Multiply /AIS false /SMask /None /TK false >>",
    stream_obj(b"/GS1 gs 1 0 0 0 k 20 20 80 80 re f\n"),
]))
for k in (b"/ca", b"/CA", b"/BM", b"/SMask", b"/AIS", b"/TK"):
    assert k not in data_ind, f"indirect_gs still has {k!r}: {data_ind!r}"

# (6) Tight trailer `/Info ... /ID [...]` preserved semantically.
_, out_tr, data_tr = run_flatten("tight_trailer", build_pdf([
    b"<< /Type /Catalog /Pages 2 0 R >>",
    b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Resources << >> /Contents 4 0 R >>",
    stream_obj(b"0 0 0 1 k 10 10 50 50 re f\n"),
    b"<< /Title (Test) >>",
], extra_trailer=b" /Info 5 0 R/ID [<00112233445566778899AABBCCDDEEFF> <FFEEDDCCBBAA99887766554433221100>]"))
q_tr = qdf_bytes(out_tr).lower()
assert b"/title (test)" in q_tr, "Tight trailer dropped /Info /Title"
assert b"/id [" in q_tr, "Tight trailer dropped /ID"
assert b"00112233445566778899aabbccddeeff" in q_tr, "Tight trailer dropped /ID[0]"

# (7) Inline ExtGState string safety: literal string containing /ExtGState must
#     not be modified; top-level /ca is scrubbed in PDF/X-1a output.
_, out_str, data_str = run_flatten("inline_str_safe", build_pdf([
    b"<< /Type /Catalog /Pages 2 0 R >>",
    b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Note (/ExtGState << /GS1 << /ca 0.5 >> >>) /Resources << /ExtGState << /GS1 << /ca 1 /Meta << /ca 0.5 >> >> >> >> /Contents 4 0 R >>",
    stream_obj(b"/GS1 gs 0 0 0 1 k 10 10 50 50 re f\n"),
]))
assert b"/Note (/ExtGState << /GS1 << /ca 0.5 >> >>)" in data_str, \
    "StripInlineExtGState corrupted /Note literal string!"
q_str = qdf_bytes(out_str)
assert b"/ca 1" not in q_str, "StripInlineExtGState left top-level /ca 1!"

# (8) Nested translucent rect strictly inside colored background:
#     outer ring MUST remain blue, inner rect MUST be blended purple!
cs_nest = b"1 1 0 0 k 0 0 200 200 re f\n/GS1 gs 0 1 1 0 k 50 50 100 100 re f\n"
_, out_nest, _ = run_flatten("nested_hole", build_pdf([
    b"<< /Type /Catalog /Pages 2 0 R >>",
    b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Resources << /ExtGState << /GS1 5 0 R >> >> /Contents 4 0 R >>",
    stream_obj(cs_nest),
    b"<< /Type /ExtGState /ca 0.5 >>",
]), dpi=72)
img_nest = render_rgb(out_nest, "nested")
outer_px = pixel_rgb(img_nest, img_nest.size[0] * 0.15, img_nest.size[1] * 0.85)
inner_px = pixel_rgb(img_nest, img_nest.size[0] // 2, img_nest.size[1] // 2)
assert outer_px[2] > outer_px[0] + 50 and outer_px[0] < 80, f"Nested outer bg corrupted: {outer_px}"
assert inner_px[0] > outer_px[0] + 50 and inner_px[2] > 60, f"Nested inner blend wrong: {inner_px}"

# (9) Opaque image XObject preserved untouched (not erased to 7x7 dot!).
opaque_cmyk = bytes([255, 0, 255, 0]) * 4  # 2x2 CMYK green
_, out_op_img, data_op_img = run_flatten("opaque_img", build_pdf([
    b"<< /Type /Catalog /Pages 2 0 R >>",
    b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Resources << /XObject << /Im1 5 0 R >> >> /Contents 4 0 R >>",
    stream_obj(b"q 100 0 0 100 50 50 cm /Im1 Do Q\n"),
    stream_obj(opaque_cmyk, b"/Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceCMYK /BitsPerComponent 8"),
]), dpi=72)
img_op = render_rgb(out_op_img, "op_img")
op_px = pixel_rgb(img_op, img_op.size[0] // 2, img_op.size[1] // 2)
assert op_px[1] > op_px[0] + 70 and op_px[1] > op_px[2] + 40, f"Opaque image erased/altered: {op_px}"

# (10) Nested Form XObject double-alpha matches single alpha (0.5).
img_red = bytes([255, 0, 0])
fs1 = b"q /Fm2 Do Q\n"
fs2 = b"q 100 0 0 100 50 50 cm /Im1 Do Q\n"
ps_nf = b"1 1 1 g 0 0 200 200 re f\nq /GS1 gs /Fm1 Do Q\n"
_, out_nf, _ = run_flatten("nested_form_alpha", build_pdf([
    b"<< /Type /Catalog /Pages 2 0 R >>",
    b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Resources << /ExtGState << /GS1 4 0 R >> /XObject << /Fm1 5 0 R >> >> /Contents 6 0 R >>",
    b"<< /Type /ExtGState /ca 0.5 /CA 0.5 >>",
    stream_obj(fs1, b"/Type /XObject /Subtype /Form /BBox [0 0 200 200] /Resources << /XObject << /Fm2 7 0 R >> >>"),
    stream_obj(ps_nf),
    stream_obj(fs2, b"/Type /XObject /Subtype /Form /BBox [0 0 200 200] /Resources << /XObject << /Im1 8 0 R >> >>"),
    stream_obj(img_red, b"/Type /XObject /Subtype /Image /Width 1 /Height 1 /ColorSpace /DeviceRGB /BitsPerComponent 8"),
]), dpi=72)
img_nf = render_rgb(out_nf, "nf")
nf_px = pixel_rgb(img_nf, img_nf.size[0] // 2, img_nf.size[1] // 2)
assert nf_px[0] > 230 and 80 <= nf_px[1] <= 160 and 80 <= nf_px[2] <= 160, \
    f"Nested Form alpha wrong (expected ~255,128,128)! center={nf_px}"

# (11) Rasterization MUST emit /DeviceCMYK, never /DeviceRGB.
_, out_cmyk, data_cmyk = run_flatten("scrub_cmyk_only", build_pdf([
    b"<< /Type /Catalog /Pages 2 0 R >>",
    b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Resources << /ExtGState << /GS1 4 0 R >> /XObject << /Im1 6 0 R >> >> /Contents 5 0 R >>",
    b"<< /Type /ExtGState /ca 0.5 >>",
    stream_obj(b"q /GS1 gs 100 0 0 100 50 50 cm /Im1 Do Q\n"),
    stream_obj(img_red, b"/Type /XObject /Subtype /Image /Width 1 /Height 1 /ColorSpace /DeviceRGB /BitsPerComponent 8"),
]), dpi=72)
q_cmyk = qdf_bytes(out_cmyk)
assert b"/ColorSpace /DeviceCMYK" in q_cmyk, "raster path did not emit /DeviceCMYK!"
assert q_cmyk.count(b"/Subtype /Image") >= 1

# (12) Empty --icc= and --icc "" must be rejected loudly (exit code 2).
for bad_args in (["--icc="], ["--icc", ""]):
    r = subprocess.run([BIN, "flatten", out_tr, os.path.join(TMP, "x.pdf")] + bad_args,
                       capture_output=True, text=True)
    assert r.returncode == 2, f"Expected exit 2 for {bad_args}, got {r.returncode}"

# (13) Nested CW (pdf-lib m/l/h) and float-coordinate CMYK rects preserve outer ring colour.
for cname, cs_cw in (
    ("nested_ml_cw", b"q 1 0 0.5 0 k 28 28 m 28 311 l 311 311 l 311 28 l h f Q\nq /GS1 gs 0 1 1 0 k 99 99 m 99 241 l 241 241 l 241 99 l h f Q\n"),
    ("nested_float_re", b"q 1 0 0.5 0 k 28.34645669291339 28.34645669291342 283.46456692913387 283.46456692913387 re f Q\nq /GS1 gs 0 1 1 0 k 99.21259842519686 99.21259842519686 141.73228346456693 141.73228346456693 re f Q\n"),
):
    _, out_cw, data_cw = run_flatten(cname, build_pdf([
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 340.157 340.157] /Resources << /ExtGState << /GS1 << /Type /ExtGState /ca 0.5 >> >> >> /Contents 4 0 R >>",
        stream_obj(cs_cw),
    ]), dpi=72)
    qdf_cw = qdf_bytes(out_cw)
    m_cw = re.search(rb"%% Contents for page 1\n.*?stream\n(.*?)\nendstream", qdf_cw, re.S)
    assert m_cw is not None, f"{cname} missing page 1 content stream"
    s_cw = m_cw.group(1).decode("latin1")
    assert "1 0 0.5 0 k" in s_cw and "0.5 0.5 0.75 0 k" in s_cw, f"{cname} lost outer/inner colour:\n{s_cw}"

print("audit regression suite: PASS")
PY
then
  fail=1
fi

# 26. --clip-bleed-pt option contract (default 0.5 byte-identity, 0 = exact
#     un-inflated clip polygon, invalid inputs exit 2).
if ! python3 - "$BIN" "$TMP" <<'PY'
import os, re, subprocess, sys, zlib

BIN, TMP = sys.argv[1], sys.argv[2]

def build_pdf(objs):
    out = bytearray(b"%PDF-1.4\n"); offs = [0]
    for obj in objs:
        offs.append(len(out)); out += f"{len(offs)-1} 0 obj\n".encode() + obj + b"\nendobj\n"
    xref = len(out); out += f"xref\n0 {len(offs)}\n0000000000 65535 f \n".encode()
    for o in offs[1:]: out += f"{o:010d} 00000 n \n".encode()
    out += f"trailer\n<< /Size {len(offs)} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n".encode("latin1")
    return bytes(out)

def stream_obj(data, extra=b""):
    return b"<< " + extra + b" /Length " + str(len(data)).encode() + b" >>\nstream\n" + data + b"\nendstream"

rgb_img = zlib.compress(bytes([255, 0, 0] * 4))
smask_img = zlib.compress(bytes([128] * 4))
cs = (
    b"q 20 500 m 80 500 l 80 560 l 20 560 l h W n 60 0 0 60 20 500 cm /Im1 Do Q\n"
    b"q 0 0 0 1 k BT /F1 12 Tf 1 0 0 1 100 100 Tm (BLEED) Tj ET Q\n"
)
inp = os.path.join(TMP, "bleed.in.pdf")
open(inp, "wb").write(build_pdf([
    b"<< /Type /Catalog /Pages 2 0 R >>",
    b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 600] /Resources << /XObject << /Im1 5 0 R >> /Font << /F1 7 0 R >> >> /Contents 4 0 R >>",
    stream_obj(cs),
    stream_obj(rgb_img, b"/Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /SMask 6 0 R"),
    stream_obj(smask_img, b"/Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode"),
    b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
]))

# Default (omitted) vs explicit 0.5 must produce identical output bytes.
out_def = os.path.join(TMP, "bleed.def.pdf")
out_05 = os.path.join(TMP, "bleed.05.pdf")
out_0 = os.path.join(TMP, "bleed.0.pdf")
assert subprocess.run([BIN, "flatten", inp, out_def, "150", "100"]).returncode == 0
assert subprocess.run([BIN, "flatten", inp, out_05, "150", "100", "--clip-bleed-pt", "0.5"]).returncode == 0
assert subprocess.run([BIN, "flatten", inp, out_0, "150", "100", "--clip-bleed-pt", "0"]).returncode == 0

def norm_qdf(pdf_path):
    q = subprocess.run(["qpdf", "--qdf", "--object-streams=disable", pdf_path, "-"], capture_output=True, check=True).stdout
    return re.sub(rb"/ID\s*\[[^\]]*\]", b"/ID []", q)

assert norm_qdf(out_def) == norm_qdf(out_05), "omitted vs --clip-bleed-pt 0.5 differ"

q0 = norm_qdf(out_0)
q05 = norm_qdf(out_05)
assert b"20 500 m" in q0 and b"80 560 l" in q0, f"bleed 0 altered polygon:\n{q0.decode('latin1')}"
assert b"19.5 499.5 m" in q05 and b"80.5 560.5 l" in q05, f"bleed 0.5 did not inflate polygon:\n{q05.decode('latin1')}"

# Invalid inputs must exit 2.
for bad in (["--clip-bleed-pt", "-0.1"], ["--clip-bleed-pt", "5.1"], ["--clip-bleed-pt=abc"], ["--clip-bleed-pt="]):
    r = subprocess.run([BIN, "flatten", inp, os.path.join(TMP, "bleed.bad.pdf")] + bad, capture_output=True)
    assert r.returncode == 2, f"expected exit 2 for {bad}, got {r.returncode}"

print("clip-bleed-pt regression: PASS")
PY
then
  fail=1
fi

# ---------------------------------------------------------------------------
# Group E: Python PDF/X-1a regression suites
# ---------------------------------------------------------------------------
section "Group E: Python PDF/X-1a regression suites"

if ! python3 "$ROOT/test/pdfx1a_regression.py" "$BIN" "$ICC"; then
  echo "FAIL: pdfx1a_regression.py"
  fail=1
fi

if ! python3 "$ROOT/test/audit_fixes_regression.py" "$BIN" "$ICC"; then
  echo "FAIL: audit_fixes_regression.py"
  fail=1
fi

if [[ "$fail" == "0" ]]; then
  echo
  echo "ALL TESTS PASSED"
else
  echo
  echo "TESTS FAILED"
  exit 1
fi
