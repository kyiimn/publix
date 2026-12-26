#!/usr/bin/env python3
"""R4 matrix verification: combinations of transparency features.

Generates a matrix of combination fixtures (alpha x blend x shading x image x
SMask x text x stroke x overprint x spot x group x clip), flattens each and
verifies:

  * the `flatten` command succeeds;
  * the output has no transparency left (`detect` reports has_transparency=no);
  * appearance is preserved:
      - `ref`: the spec-literal reference model (test/reference_model.py)
        renders original and flattened; interior pixels must match
        (independent of any PDF engine);
      - `pdfium`: original and flattened rendered by pdfium and compared
        (changed pixels below the threshold), for combinations outside the
        reference model's declared scope.

Usage: python3 test/verify_matrix.py <flatten-pdf-binary>
"""
from __future__ import annotations

import importlib.util
import os
import re
import subprocess
import sys
import tempfile
import zlib

HERE = os.path.dirname(os.path.abspath(__file__))
DPI = "150"
CHANGED_LIMIT = 5000
EXPECTED_PIXELS = 2103750  # 612 x 792 pt at 150 dpi


def _load(name: str, path: str):
    spec = importlib.util.spec_from_file_location(name, path)
    mod = importlib.util.module_from_spec(spec)
    sys.modules[name] = mod
    spec.loader.exec_module(mod)
    return mod


gen = _load("gen_fixtures", os.path.join(HERE, "gen-fixtures.py"))
reference = _load("reference_model", os.path.join(HERE, "reference_model.py"))
verify_ref = _load("verify_reference", os.path.join(HERE, "verify_reference.py"))
compare = _load("compare_render", os.path.join(HERE, "compare_render.py"))
build_pdf = gen.build_pdf


def page_pdf(content: bytes, resources: bytes, objs: list,
             page_extra: bytes = b"") -> bytes:
    """Builds a single-page PDF whose resource objects are ids 4.."""
    contents_oid = 4 + len(objs)
    page = (b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792]"
            + page_extra + b" /Resources " + resources + b" /Contents "
            + str(contents_oid).encode() + b" 0 R >>")
    all_objs = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        page,
    ] + list(objs) + [
        b"<< /Length " + str(len(content)).encode() + b" >>\nstream\n"
        + content + b"\nendstream",
    ]
    return build_pdf(all_objs)


def gs_dict(ca=None, bm=None, op=False, smask=None) -> bytes:
    parts = [b"<< /Type /ExtGState"]
    if ca is not None:
        parts.append(f" /ca {ca} /CA {ca}".encode())
    if bm:
        parts.append(f" /BM /{bm}".encode())
    if op:
        parts.append(b" /op true /OP true /OPM 1")
    if smask:
        parts.append(b" /SMask " + smask)
    parts.append(b" >>")
    return b"".join(parts)


def image_obj(w: int, h: int, rgb, smask_oid=None) -> bytes:
    data = bytes(rgb) * (w * h)
    z = zlib.compress(data)
    sm = f" /SMask {smask_oid} 0 R".encode() if smask_oid else b""
    return (b"<< /Type /XObject /Subtype /Image /ColorSpace /DeviceRGB /Width "
            + str(w).encode() + b" /Height " + str(h).encode()
            + b" /BitsPerComponent 8 /Filter /FlateDecode" + sm
            + b" /Length " + str(len(z)).encode() + b" >>\nstream\n" + z
            + b"\nendstream")


def mask_obj(w: int, h: int, val: int) -> bytes:
    data = bytes([val]) * (w * h)
    z = zlib.compress(data)
    return (b"<< /Type /XObject /Subtype /Image /ColorSpace /DeviceGray /Width "
            + str(w).encode() + b" /Height " + str(h).encode()
            + b" /BitsPerComponent 8 /Filter /FlateDecode /Length "
            + str(len(z)).encode() + b" >>\nstream\n" + z + b"\nendstream")


SHADING = (b"<< /ShadingType 2 /ColorSpace /DeviceRGB /Coords [100 100 400 300] "
           b"/Function 6 0 R /Extend [true true] >>")
SHADING_FN = b"<< /FunctionType 2 /Domain [0 1] /C0 [1 0 0] /C1 [0 0 1] /N 1 >>"


def build_combos():
    combos = []

    def add(name, pdf, mode, extra=None):
        combos.append((name, pdf, mode, extra))

    # --- alpha on a rect over white (reference-model scope) ---
    for a in (0.3, 0.5, 0.8):
        add(f"alpha_rect_{a}",
            page_pdf(f"/GS1 gs\n1 0 0 rg\n200 200 300 250 re f\n".encode(),
                     b"<< /ExtGState << /GS1 4 0 R >> >>", [gs_dict(ca=a)]),
            "ref")

    # --- alpha x separable blend over an opaque backdrop (reference) ---
    for blend in ("Normal", "Multiply", "Screen", "Darken", "Lighten"):
        for a in (0.3, 0.5, 0.8):
            add(f"blend_{blend}_{a}",
                page_pdf(b"0 0 1 rg\n100 100 300 400 re f\n"
                         b"/GS1 gs\n1 0 0 rg\n200 200 300 250 re f\n",
                         b"<< /ExtGState << /GS1 4 0 R >> >>",
                         [gs_dict(ca=a, bm=blend)]),
                "ref")

    # --- three-layer stack: blend1(alpha) + blend2(alpha) ---
    add("triple_layers",
        page_pdf(b"0 0 1 rg\n100 100 400 500 re f\n"
                 b"/GS1 gs\n1 0 0 rg\n150 150 250 250 re f\n"
                 b"/GS2 gs\n0 1 0 rg\n250 250 250 250 re f\n",
                 b"<< /ExtGState << /GS1 4 0 R /GS2 5 0 R >> >>",
                 [gs_dict(ca=0.5, bm="Multiply"),
                  gs_dict(ca=0.6, bm="Screen")]),
        "ref")

    # --- shading (axial) with alpha ---
    shade_res = b"<< /ExtGState << /GS1 4 0 R >> /Shading << /Sh1 5 0 R >> >>"
    shade_objs = [gs_dict(ca=0.5), SHADING, SHADING_FN]
    add("shading_alpha_white",
        page_pdf(b"/GS1 gs\n/Sh1 sh\n", shade_res, shade_objs), "ref")
    add("shading_alpha_over_rect",
        page_pdf(b"0 0 1 rg\n100 100 350 400 re f\n/GS1 gs\n/Sh1 sh\n",
                 shade_res, shade_objs), "ref")
    add("shading_multiply_alpha_over_rect",
        page_pdf(b"0 0 1 rg\n100 100 350 400 re f\n/GS1 gs\n/Sh1 sh\n",
                 shade_res,
                 [gs_dict(ca=0.5, bm="Multiply"), SHADING, SHADING_FN]),
        "ref")

    # --- image x SMask (reference-model scope) ---
    add("image_smask_over_rect",
        page_pdf(b"0 0 1 rg\n100 100 300 400 re f\n"
                 b"q 200 0 0 200 200 200 cm /Im1 Do Q\n",
                 b"<< /XObject << /Im1 4 0 R >> >>",
                 [image_obj(12, 12, (255, 0, 0), smask_oid=5),
                  mask_obj(12, 12, 128)]),
        "ref")
    add("image_smask_over_white",
        page_pdf(b"q 200 0 0 200 200 200 cm /Im1 Do Q\n",
                 b"<< /XObject << /Im1 4 0 R >> >>",
                 [image_obj(12, 12, (255, 0, 0), smask_oid=5),
                  mask_obj(12, 12, 128)]),
        "ref")

    # --- image with constant alpha (outside reference-model image scope) ---
    add("image_alpha_white",
        page_pdf(b"/GS1 gs\nq 200 0 0 200 200 200 cm /Im1 Do Q\n",
                 b"<< /XObject << /Im1 4 0 R >> /ExtGState << /GS1 5 0 R >> >>",
                 [image_obj(12, 12, (255, 0, 0)), gs_dict(ca=0.5)]),
        "pdfium")
    add("image_alpha_over_rect",
        page_pdf(b"0 0 1 rg\n100 100 300 400 re f\n"
                 b"/GS1 gs\nq 200 0 0 200 200 200 cm /Im1 Do Q\n",
                 b"<< /XObject << /Im1 4 0 R >> /ExtGState << /GS1 5 0 R >> >>",
                 [image_obj(12, 12, (255, 0, 0)), gs_dict(ca=0.5)]),
        "pdfium")
    add("image_smask_alpha_over_rect",
        page_pdf(b"0 0 1 rg\n100 100 300 400 re f\n"
                 b"/GS1 gs\nq 200 0 0 200 200 200 cm /Im1 Do Q\n",
                 b"<< /XObject << /Im1 4 0 R >> /ExtGState << /GS1 6 0 R >> >>",
                 [image_obj(12, 12, (255, 0, 0), smask_oid=5),
                  mask_obj(12, 12, 128), gs_dict(ca=0.5)]),
        "pdfium")

    # --- stroke with alpha ---
    add("stroke_alpha_white",
        page_pdf(b"/GS1 gs\n0 0 1 RG 8 w\n100 400 m 500 400 l S\n",
                 b"<< /ExtGState << /GS1 4 0 R >> >>", [gs_dict(ca=0.5)]),
        "ref")
    add("stroke_alpha_over_rect",
        page_pdf(b"0 0 1 rg\n100 100 300 400 re f\n"
                 b"/GS1 gs\n1 0 0 RG 10 w\n150 250 m 400 250 l S\n",
                 b"<< /ExtGState << /GS1 4 0 R >> >>", [gs_dict(ca=0.5)]),
        "ref")

    # --- text with alpha ---
    font_obj = b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"
    add("text_alpha_white",
        page_pdf(b"/GS1 gs BT /F1 72 Tf 1 0 0 rg 150 250 Td (PDF) Tj ET\n",
                 b"<< /ExtGState << /GS1 4 0 R >> /Font << /F1 5 0 R >> >>",
                 [gs_dict(ca=0.5), font_obj]),
        "ref")
    add("text_alpha_over_color",
        page_pdf(b"0 0 1 rg\n100 100 300 300 re f\n"
                 b"/GS1 gs BT /F1 72 Tf 1 0 0 rg 150 250 Td (PDF) Tj ET\n",
                 b"<< /ExtGState << /GS1 4 0 R >> /Font << /F1 5 0 R >> >>",
                 [gs_dict(ca=0.5), font_obj]),
        "pdfium")

    # --- ExtGState re-application resets alpha (§8.4.5) ---
    add("gs_reset",
        page_pdf(b"/GS1 gs\n0 0 0 rg\n50 50 100 100 re f\n"
                 b"/GS2 gs\n1 0 0 rg\n100 100 50 50 re f\n",
                 b"<< /ExtGState << /GS1 4 0 R /GS2 5 0 R >> >>",
                 [gs_dict(ca=0.5), b"<< /Type /ExtGState >>"]),
        "ref")

    # --- non-separable blend modes (pdfium compare) ---
    for blend in ("Hue", "Saturation", "Color", "Luminosity"):
        add(f"blend_{blend}_alpha",
            page_pdf(b"0 0 1 rg\n100 100 300 400 re f\n"
                     b"/GS1 gs\n1 0 0 rg\n200 200 300 250 re f\n",
                     b"<< /ExtGState << /GS1 4 0 R >> >>",
                     [gs_dict(ca=0.5, bm=blend)]),
            "pdfium")

    # --- overprint combinations (CMYK) ---
    add("overprint_alpha",
        page_pdf(b"1 0 0 0 k\n50 50 200 200 re f\n"
                 b"/GS1 gs\n0 1 0 0 k\n100 100 200 200 re f\n",
                 b"<< /ExtGState << /GS1 4 0 R >> >>",
                 [gs_dict(ca=0.5, op=True)]),
        "detect", ("must", [b"1 0.5 0 0 k", b"0 0.5 0 0 k"]))
    spot_cs = b"[/Separation /PANTONE /DeviceCMYK 7 0 R]"
    spot_fn = b"<< /FunctionType 2 /Domain [0 1] /C0 [0 0 0 0] /C1 [0 1 0 0] /N 1 >>"
    add("overprint_blend_spot_alpha",
        page_pdf(b"1 0 0 0 k\n50 50 200 200 re f\n"
                 b"/GS1 gs /GS2 gs\n/CS1 cs\n1 scn\n150 150 200 200 re f\n",
                 b"<< /ColorSpace << /CS1 6 0 R >> "
                 b"/ExtGState << /GS1 4 0 R /GS2 5 0 R >> >>",
                 [gs_dict(bm="Multiply", op=True), gs_dict(ca=0.5),
                  b"<< >>", spot_cs, spot_fn]),
        "detect")
    add("spot_alpha",
        page_pdf(b"/GS1 gs\n/CS1 cs\n1 scn\n150 150 300 200 re f\n",
                 b"<< /ColorSpace << /CS1 6 0 R >> "
                 b"/ExtGState << /GS1 4 0 R >> >>",
                 [gs_dict(ca=0.5), b"<< >>", spot_cs, spot_fn]),
        "detect", ("must", [b"/CS1 cs", b"0.5 scn"]))
    add("spot_blend_alpha",
        page_pdf(b"1 0 0 0 k\n50 50 250 250 re f\n"
                 b"/GS1 gs\n/CS1 cs\n1 scn\n150 150 200 200 re f\n",
                 b"<< /ColorSpace << /CS1 6 0 R >> "
                 b"/ExtGState << /GS1 4 0 R >> >>",
                 [gs_dict(ca=0.5, bm="Multiply"), b"<< >>", spot_cs, spot_fn]),
        "detect", ("must", [b"1 0.5 0 0 k"]))

    # --- transparency groups ---
    group_k = b" /Group << /S /Transparency /CS /DeviceRGB /K true >>"
    group_i = b" /Group << /S /Transparency /CS /DeviceRGB /I true >>"
    add("group_knockout_alpha",
        page_pdf(b"0 0 1 rg\n150 150 300 200 re f\n"
                 b"/GS1 gs\n1 0 0 rg\n250 250 300 200 re f\n",
                 b"<< /ExtGState << /GS1 4 0 R >> >>", [gs_dict(ca=0.5)],
                 page_extra=group_k),
        "pdfium")
    add("group_isolation_alpha",
        page_pdf(b"0 0 1 rg\n150 150 300 200 re f\n"
                 b"/GS1 gs\n1 0 0 rg\n250 250 300 200 re f\n",
                 b"<< /ExtGState << /GS1 4 0 R >> >>", [gs_dict(ca=0.5)],
                 page_extra=group_i),
        "pdfium")
    form = (b"<< /Type /XObject /Subtype /Form /BBox [0 0 300 300] "
            b"/Group << /S /Transparency /CS /DeviceRGB /I true >> "
            b"/Resources << /ExtGState << /GS2 6 0 R >> >> /Length "
            + str(len(b"/GS2 gs\n1 0 0 rg\n0 0 300 300 re f\n")).encode()
            + b" >>\nstream\n/GS2 gs\n1 0 0 rg\n0 0 300 300 re f\nendstream")
    add("nested_group_isolation",
        page_pdf(b"0 0 1 rg\n100 100 300 300 re f\n"
                 b"/GS1 gs\nq 1 0 0 1 100 100 cm /Fm1 Do Q\n",
                 b"<< /XObject << /Fm1 4 0 R >> /ExtGState << /GS1 5 0 R >> >>",
                 [form, gs_dict(ca=0.5), gs_dict(ca=0.5)]),
        "pdfium")

    # --- clip path with alpha ---
    add("clip_alpha",
        page_pdf(b"150 150 300 200 re W n\n/GS1 gs\n1 0 0 rg\n100 100 400 300 re f\n",
                 b"<< /ExtGState << /GS1 4 0 R >> >>", [gs_dict(ca=0.5)]),
        "pdfium")

    # --- ExtGState soft mask ---
    add("smask_path_alpha",
        page_pdf(b"/GS1 gs\n1 0 0 rg\n150 150 300 200 re f\n",
                 b"<< /ExtGState << /GS1 4 0 R >> >>",
                 [gs_dict(smask=b"<< /S /Alpha /G 5 0 R >>"),
                  b"<< /FunctionType 2 /Domain [0 1] /C0 [0.5] /C1 [0.5] /N 1 >>"]),
        "pdfium")

    # --- CJK hex-string text with alpha ---
    cjk_objs = [
        gs_dict(ca=0.5),
        (b"<< /Type /Font /Subtype /Type0 /BaseFont /AdobeSongStd-Light "
         b"/Encoding /UniGB-UCS2-H /DescendantFonts [6 0 R] >>"),
        b"<< /Type /Font /Subtype /CIDFontType0 /BaseFont /AdobeSongStd-Light "
        b"/CIDSystemInfo << /Registry (Adobe) /Ordering (GB1) /Supplement 4 >> "
        b"/FontDescriptor 7 0 R >>",
        b"<< /Type /FontDescriptor /FontName /AdobeSongStd-Light /Flags 4 "
        b"/FontBBox [0 -200 1000 800] /ItalicAngle 0 /Ascent 800 "
        b"/Descent -200 /CapHeight 700 /StemV 80 >>",
    ]
    add("cjk_text_alpha",
        page_pdf(b"/GS1 gs BT /F1 36 Tf 1 0 0 rg 100 400 Td <D55C> Tj ET\n",
                 b"<< /ExtGState << /GS1 4 0 R >> /Font << /F1 5 0 R >> >>",
                 cjk_objs),
        "pdfium")

    # --- CMYK shading with alpha ---
    cmyk_sh = (b"<< /ShadingType 2 /ColorSpace /DeviceCMYK "
               b"/Coords [100 100 400 300] /Function 6 0 R /Extend [true true] >>")
    add("cmyk_shading_alpha",
        page_pdf(b"/GS1 gs\n/Sh1 sh\n",
                 b"<< /ExtGState << /GS1 4 0 R >> /Shading << /Sh1 5 0 R >> >>",
                 [gs_dict(ca=0.5), cmyk_sh,
                  b"<< /FunctionType 2 /Domain [0 1] /C0 [1 0 0 0] /C1 [0 0 1 0] /N 1 >>"]),
        "detect", ("must", [b"/ColorSpace /DeviceCMYK", b"/C0 [0.5 0 0 0]"]))

    # --- CMYK separable blends: exact fill colours per ISO 32000-1 §11.3.4 ---
    # Blending happens on complemented components, then complemented back.
    def cmyk_blend_expected(cb, cs, blend, alpha):
        def blendf(a_, s_):
            if blend == "Normal": return s_
            if blend == "Multiply": return a_ * s_
            if blend == "Screen": return a_ + s_ - a_ * s_
            if blend == "Darken": return min(a_, s_)
            if blend == "Lighten": return max(a_, s_)
            raise ValueError(blend)
        out = []
        for i in range(4):
            b = 1.0 - blendf(1.0 - cb[i], 1.0 - cs[i])
            out.append((1.0 - alpha) * cb[i] + alpha * b)
        return tuple(out)

    for blend in ("Normal", "Multiply", "Screen", "Darken", "Lighten"):
        for a in (0.5, 1.0):
            add(f"cmyk_blend_{blend}_{a}",
                page_pdf(b"1 0 0 0 k\n0 0 612 792 re f\n"
                         b"/GS1 gs\n0 1 0 0 k\n0 0 612 792 re f\n",
                         b"<< /ExtGState << /GS1 4 0 R >> >>",
                         [gs_dict(ca=a, bm=blend)]),
                "color",
                ("k_color", cmyk_blend_expected(
                    (1.0, 0.0, 0.0, 0.0), (0.0, 1.0, 0.0, 0.0), blend, a)))

    # --- curve / thin line / shading+fill ---
    add("curve_alpha",
        page_pdf(b"/GS1 gs\n1 0 0 rg\n100 100 m\n200 400 300 400 400 100 c\nh\nf\n",
                 b"<< /ExtGState << /GS1 4 0 R >> >>", [gs_dict(ca=0.5)]),
        "pdfium")
    add("thin_line_over_alpha_rect",
        page_pdf(b"0 0 0 RG 0.25 w\n100 400 m 500 400 l S\n"
                 b"/GS1 gs\n1 0 0 rg\n200 300 200 200 re f\n",
                 b"<< /ExtGState << /GS1 4 0 R >> >>", [gs_dict(ca=0.5)]),
        "pdfium")
    add("shading_plus_fill_alpha",
        page_pdf(b"q /GS1 gs\n0 0 0 rg\n50 50 100 100 re f\nQ\nq /Sh1 sh\nQ\n",
                 b"<< /ExtGState << /GS1 4 0 R >> /Shading << /Sh1 5 0 R >> >>",
                 [gs_dict(ca=0.5), SHADING, SHADING_FN]),
        "pdfium")

    return combos


def flat_content_blob(pdf_bytes: bytes) -> bytes:
    blob = b""
    for m in re.finditer(rb"(\d+) 0 obj(.*?)endobj", pdf_bytes, re.S):
        body = m.group(2)
        if b"/Subtype /Image" in body:
            continue
        sm = re.search(rb"stream\r?\n(.*?)endstream", body, re.S)
        if not sm:
            continue
        raw = sm.group(1)
        try:
            blob += zlib.decompress(raw) + b"\n"
        except Exception:
            blob += raw + b"\n"
    return blob


def flat_k_colors(pdf_bytes: bytes):
    fills = []
    for line in flat_content_blob(pdf_bytes).split(b"\n"):
        parts = line.strip().split()
        if len(parts) == 5 and parts[4] == b"k":
            try:
                fills.append(tuple(float(x) for x in parts[:4]))
            except ValueError:
                pass
    return fills


def render_pdfium(binary, pdf_path, bmp_path):
    r = subprocess.run([binary, "render", pdf_path, bmp_path],
                       capture_output=True)
    return r.returncode == 0 and os.path.exists(bmp_path)


def compare_bmps(a_path, b_path):
    wa, ha, rows_a = compare.read_bmp(a_path)
    wb, hb, rows_b = compare.read_bmp(b_path)
    if (wa, ha) != (wb, hb):
        return None
    changed = 0
    for ra, rb in zip(rows_a, rows_b):
        if ra == rb:
            continue
        for x in range(0, wa * 3, 3):
            if max(abs(ra[x] - rb[x]), abs(ra[x + 1] - rb[x + 1]),
                   abs(ra[x + 2] - rb[x + 2])) > 16:
                changed += 1
    return changed


def main() -> int:
    binary = sys.argv[1] if len(sys.argv) > 1 else "build/flatten-pdf"
    combos = build_combos()
    failures = 0
    print(f"{'combination':<36} {'mode':<6} {'verdict':<8} detail")
    print("-" * 90)
    with tempfile.TemporaryDirectory() as tmp:
        for name, pdf, mode, extra in combos:
            src = os.path.join(tmp, name + ".pdf")
            flat = os.path.join(tmp, name + ".flat.pdf")
            with open(src, "wb") as f:
                f.write(pdf)
            r = subprocess.run([binary, "flatten", src, flat, DPI],
                               capture_output=True, text=True)
            if r.returncode != 0:
                print(f"{name:<36} {mode:<6} FAIL     flatten exit {r.returncode}")
                failures += 1
                continue
            det = subprocess.run([binary, "detect", flat],
                                 capture_output=True, text=True)
            if "has_transparency=yes" in det.stdout:
                print(f"{name:<36} {mode:<6} FAIL     transparency remains")
                failures += 1
                continue

            if mode == "ref":
                try:
                    orig = reference.render_reference(
                        src, dpi=float(DPI))
                    fimg = reference.render_reference(
                        flat, dpi=float(DPI))
                    stats = verify_ref._compare(orig, fimg)
                except Exception as exc:  # noqa: BLE001
                    print(f"{name:<36} {mode:<6} FAIL     ref error: {exc}")
                    failures += 1
                    continue
                ok = ("error" not in stats
                      and stats["interior_violations"] == 0)
                detail = (f"interior={stats.get('interior_violations')} "
                          f"max_diff={stats.get('max_diff')}")
            elif mode == "color":
                with open(flat, "rb") as fh:
                    got = flat_k_colors(fh.read())
                want = extra[1]
                ok = (len(got) == 1
                      and all(abs(got[0][i] - want[i]) < 1e-4
                              for i in range(4)))
                detail = f"got={got} want=[{', '.join(f'{v:.3f}' for v in want)}]"
            elif mode == "pdfium":
                o_bmp = os.path.join(tmp, name + ".orig.bmp")
                f_bmp = os.path.join(tmp, name + ".flat.bmp")
                if not (render_pdfium(binary, src, o_bmp)
                        and render_pdfium(binary, flat, f_bmp)):
                    print(f"{name:<36} {mode:<6} FAIL     render error")
                    failures += 1
                    continue
                changed = compare_bmps(o_bmp, f_bmp)
                if changed is None:
                    print(f"{name:<36} {mode:<6} FAIL     bmp size mismatch")
                    failures += 1
                    continue
                ok = changed < CHANGED_LIMIT
                detail = f"changed={changed} limit={CHANGED_LIMIT}"
            else:  # detect (+ optional structural assertions)
                ok = True
                detail = "transparency removed"
                if extra is not None and extra[0] == "must":
                    with open(flat, "rb") as fh:
                        raw = fh.read()
                    blob = raw + b"\n" + flat_content_blob(raw)
                    missing = [m for m in extra[1] if m not in blob]
                    if missing:
                        ok = False
                        detail = f"missing {missing}"

            if not ok:
                failures += 1
            print(f"{name:<36} {mode:<6} {'PASS' if ok else 'FAIL':<8} {detail}")
    print("-" * 90)
    print(f"combinations: {len(combos)}, failed: {failures}")
    print("VERDICT:", "ALL PASSED" if failures == 0 else "FAILURES PRESENT")
    return 0 if failures == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
