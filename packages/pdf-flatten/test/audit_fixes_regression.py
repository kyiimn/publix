#!/usr/bin/env python3
"""Regression tests for all verification-agent defect fixes (Critical 1-2,
High 1-4, Approx 1-2).

Each test is designed to FAIL on the pre-fix implementation and PASS only with
the principled fix in place.
"""

from __future__ import annotations

import os
import re
import subprocess
import sys
import tempfile
import zlib

from PIL import Image


def build_pdf(objs: list[bytes]) -> bytes:
    out = bytearray(b"%PDF-1.4\n")
    offs = [0]
    for obj in objs:
        offs.append(len(out))
        out += f"{len(offs) - 1} 0 obj\n".encode() + obj + b"\nendobj\n"
    xref = len(out)
    out += f"xref\n0 {len(offs)}\n0000000000 65535 f \n".encode()
    for o in offs[1:]:
        out += f"{o:010d} 00000 n \n".encode()
    out += (
        f"trailer\n<< /Size {len(offs)} /Root 1 0 R >>\n"
        f"startxref\n{xref}\n%%EOF\n"
    ).encode("latin1")
    return bytes(out)


def stream_obj(data: bytes, extra: bytes = b"") -> bytes:
    return (
        b"<< "
        + extra
        + b" /Length "
        + str(len(data)).encode()
        + b" >>\nstream\n"
        + data
        + b"\nendstream"
    )


def run_flatten(
    bin_path: str,
    tmp: str,
    name: str,
    pdf_bytes: bytes,
    quality: str = "100",
    extra_args: list[str] | None = None,
) -> tuple[subprocess.CompletedProcess[str], str]:
    inp = os.path.join(tmp, f"{name}.in.pdf")
    out = os.path.join(tmp, f"{name}.out.pdf")
    with open(inp, "wb") as f:
        f.write(pdf_bytes)
    cmd = [bin_path, "flatten", inp, out, "150", quality] + (extra_args or [])
    r = subprocess.run(cmd, capture_output=True, text=True)
    return r, out


def to_qdf(tmp: str, name: str, pdf_path: str) -> bytes:
    chk = subprocess.run(["qpdf", "--check", pdf_path], capture_output=True, text=True)
    assert chk.returncode in (0, 3), f"{name}: qpdf --check failed: {chk.stderr}"
    qp = os.path.join(tmp, f"{name}.qdf")
    subprocess.run(
        ["qpdf", "--qdf", "--object-streams=disable", pdf_path, qp],
        capture_output=True,
        check=True,
    )
    return open(qp, "rb").read()


def render_tiff32nc(tmp: str, name: str, pdf_path: str, dpi: int = 72) -> Image.Image:
    tif = os.path.join(tmp, f"{name}.tif")
    r = subprocess.run(
        ["gs", "-q", "-dNOPAUSE", "-dBATCH", "-sDEVICE=tiff32nc", f"-r{dpi}", f"-sOutputFile={tif}", pdf_path],
        capture_output=True,
        text=True,
    )
    assert r.returncode == 0 and os.path.exists(tif), f"{name}: gs tiff32nc failed: {r.stderr}"
    return Image.open(tif)


def main() -> int:
    if len(sys.argv) < 2:
        print("usage: audit_fixes_regression.py <flatten-pdf-bin>", file=sys.stderr)
        return 2
    bin_path = sys.argv[1]

    with tempfile.TemporaryDirectory() as tmp:
        # 1. Critical 1 + 2: tiffsep polarity, /DeviceN indirect ref, space-escaped spot name
        rgb_img = zlib.compress(bytes([255, 0, 0] * 4))
        smask_img = zlib.compress(bytes([128] * 4))
        s_spot = (
            b"q 60 0 0 60 20 20 cm /Im1 Do Q\n"
            b"q /CS1 cs 1 scn 100 20 60 60 re f Q\n"
            b"q 0 0 0 1 k BT /F1 12 Tf 1 0 0 1 20 140 Tm (KEEP) Tj ET Q\n"
        )
        pdf_spot = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] "
            b"/Resources << /XObject << /Im1 5 0 R >> /Font << /F1 7 0 R >> "
            b"/ColorSpace << /CS1 8 0 R >> >> /Contents 4 0 R >>",
            stream_obj(s_spot),
            stream_obj(rgb_img, b"/Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /SMask 6 0 R"),
            stream_obj(smask_img, b"/Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode"),
            b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
            b"[/Separation /PANTONE#20185#20C /DeviceCMYK 9 0 R]",
            b"<< /FunctionType 2 /Domain [0 1] /C0 [0 0 0 0] /C1 [0 1 0.8 0] /N 1 >>",
        ])
        r, out_spot = run_flatten(
            bin_path, tmp, "c12_spot_space", pdf_spot,
            extra_args=["--scrub-transparency", "--spot-policy", "preserve"],
        )
        assert r.returncode == 0, f"C1/C2 failed: {r.stderr}"
        q_spot = to_qdf(tmp, "c12_spot_space", out_spot)
        assert b"/ColorSpace /DN1" not in q_spot, "C2: Image XObject still uses forbidden /ColorSpace /DN1"
        if b"/DeviceN" in q_spot:
            assert b"/PANTONE#20185#20C" in q_spot, "C2: space-escaped spot name missing from /DeviceN"
        im_spot = render_tiff32nc(tmp, "c12_spot_space", out_spot)
        # Top-right white corner (180, 20 in image coords -> near page (180, 180))
        corner = list(im_spot.getpixel((180, 20)))
        assert max(corner) <= 5, f"C1: white corner inverted/polluted: {corner}"
        # Spot rect area at page (130, 50) -> image (130, 150)
        spot_px = list(im_spot.getpixel((130, 150)))
        assert spot_px[1] > 180 and spot_px[2] > 140, f"C1/C2: spot area wrong CMYK: {spot_px}"
        # Verify tiffsep plate exists for space-named spot
        sep_dir = os.path.join(tmp, "c12_sep")
        os.makedirs(sep_dir, exist_ok=True)
        subprocess.run(
            ["gs", "-q", "-dNOPAUSE", "-dBATCH", "-sDEVICE=tiffsep", "-r72",
             f"-sOutputFile={os.path.join(sep_dir, 'out.tif')}", out_spot],
            check=True,
        )
        plates = sorted(os.listdir(sep_dir))
        assert any("PANTONE 185 C" in p for p in plates), f"C1/C2: missing tiffsep plate: {plates}"
        print(f"PASS [1/8] Critical 1+2: tiffsep polarity clean corner={corner} spot={spot_px} plates={len(plates)}")

        # 2. Critical 1b: 100% full-page solid spot under preserve raster
        s_fullspot = (
            b"q /CS1 cs 1 scn 0 0 200 200 re f Q\n"
            b"q 60 0 0 60 70 70 cm /Im1 Do Q\n"
        )
        pdf_fullspot = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] "
            b"/Resources << /XObject << /Im1 5 0 R >> /ColorSpace << /CS1 7 0 R >> >> /Contents 4 0 R >>",
            stream_obj(s_fullspot),
            stream_obj(rgb_img, b"/Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /SMask 6 0 R"),
            stream_obj(smask_img, b"/Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode"),
            b"[/Separation /PANTONE#20185#20C /DeviceCMYK 8 0 R]",
            b"<< /FunctionType 2 /Domain [0 1] /C0 [0 0 0 0] /C1 [0 1 0.8 0] /N 1 >>",
        ])
        r, out_fs = run_flatten(
            bin_path, tmp, "c1b_fullspot", pdf_fullspot,
            extra_args=["--scrub-transparency", "--spot-policy", "preserve"],
        )
        assert r.returncode == 0, f"C1b failed: {r.stderr}"
        q_fs = to_qdf(tmp, "c1b_fullspot", out_fs)
        assert b"/ColorSpace /DN1" not in q_fs, "C1b: forbidden /ColorSpace /DN1"
        assert b"/DeviceN" in q_fs and b"/PANTONE#20185#20C" in q_fs, "C1b: solid 100% spot dropped!"
        # Verify indirect ref on image /ColorSpace
        m_cs = re.search(rb"/Subtype /Image.*?/ColorSpace (\d+ 0 R|/DeviceCMYK)", q_fs, re.S)
        assert m_cs and b"0 R" in m_cs.group(1), f"C1b: image /ColorSpace is not indirect ref: {m_cs}"
        im_fs = render_tiff32nc(tmp, "c1b_fullspot", out_fs)
        fs_px = list(im_fs.getpixel((20, 20)))
        assert fs_px[1] > 180 and fs_px[2] > 140 and fs_px[0] < 30, f"C1b: solid spot wrong CMYK: {fs_px}"
        print(f"PASS [2/8] Critical 1b: 100% solid spot retained (indirect ref, corner={fs_px})")

        # 3. High 1: Indirect /Resources N 0 R and indirect /XObject M 0 R
        s_ind = b"q 80 0 0 80 20 20 cm /Im1 Do Q\n"
        pdf_ind = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Resources 5 0 R /Contents 4 0 R >>",
            stream_obj(s_ind),
            b"<< /XObject 6 0 R >>",
            b"<< /Im1 7 0 R >>",
            stream_obj(rgb_img, b"/Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /SMask 8 0 R"),
            stream_obj(smask_img, b"/Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode"),
        ])
        r, out_ind = run_flatten(bin_path, tmp, "h1_indirect", pdf_ind, extra_args=["--scrub-transparency"])
        assert r.returncode == 0, f"H1 failed: {r.stderr}"
        q_ind = to_qdf(tmp, "h1_indirect", out_ind)
        m_im = re.search(rb"/(Im\d+) Do", q_ind)
        assert m_im and re.search(rb"/" + m_im.group(1) + rb" \d+ 0 R", q_ind), (
            f"H1: dangling raster XObject ref! m={m_im}"
        )
        im_ind = render_tiff32nc(tmp, "h1_indirect", out_ind)
        px_ind = list(im_ind.getpixel((60, 140)))
        assert max(px_ind) > 40, f"H1: rasterized image not visible: {px_ind}"
        print(f"PASS [3/8] High 1: indirect /Resources + indirect /XObject resolved (px={px_ind})")

        # 4. High 2: Mixed clipped + unclipped dirty XObjects on the same page
        s_mix = (
            b"q 10 10 60 60 re W n 60 0 0 60 10 10 cm /Im1 Do Q\n"
            b"q 60 0 0 60 120 120 cm /Im1 Do Q\n"
            b"q 0 0 0 1 k BT /F1 12 Tf 1 0 0 1 10 180 Tm (MIX) Tj ET Q\n"
        )
        pdf_mix = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 220 220] "
            b"/Resources << /XObject << /Im1 5 0 R >> /Font << /F1 7 0 R >> >> /Contents 4 0 R >>",
            stream_obj(s_mix),
            stream_obj(rgb_img, b"/Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /SMask 6 0 R"),
            stream_obj(smask_img, b"/Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode"),
            b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
        ])
        r, out_mix = run_flatten(bin_path, tmp, "h2_mixclip", pdf_mix, extra_args=["--scrub-transparency"])
        assert r.returncode == 0, f"H2 failed: {r.stderr}"
        to_qdf(tmp, "h2_mixclip", out_mix)
        im_mix = render_tiff32nc(tmp, "h2_mixclip", out_mix)
        # First image center: page (40, 40) -> img (40, 180)
        # Second image center: page (150, 150) -> img (150, 70)
        p1 = list(im_mix.getpixel((40, 180)))
        p2 = list(im_mix.getpixel((150, 70)))
        assert max(p1) > 40 and max(p2) > 40, f"H2: lost clipped or unclipped image: p1={p1} p2={p2}"
        print(f"PASS [4/8] High 2: mixed clipped+unclipped dirty XObjects both visible (p1={p1}, p2={p2})")

        # 5. High 3: --scrub-transparency with quality=50 and tiling mode 1 2 2
        s_tile = (
            b"1 0 0 0 k 0 0 100 100 re f\n"
            b"q 60 0 0 60 20 20 cm /Im1 Do Q\n"
        )
        pdf_tile = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] "
            b"/Resources << /XObject << /Im1 5 0 R >> >> /Contents 4 0 R >>",
            stream_obj(s_tile),
            stream_obj(rgb_img, b"/Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /SMask 6 0 R"),
            stream_obj(smask_img, b"/Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode"),
        ])
        r_q, out_q = run_flatten(bin_path, tmp, "h3_q50", pdf_tile, quality="50", extra_args=["--scrub-transparency"])
        assert r_q.returncode == 0, f"H3 quality=50 failed: {r_q.stderr}"
        to_qdf(tmp, "h3_q50", out_q)
        inp_t = os.path.join(tmp, "h3_tile.in.pdf")
        out_t = os.path.join(tmp, "h3_tile.out.pdf")
        with open(inp_t, "wb") as f:
            f.write(pdf_tile)
        r_t = subprocess.run(
            [bin_path, "flatten", inp_t, out_t, "150", "100", "1", "2", "2", "--scrub-transparency"],
            capture_output=True, text=True,
        )
        assert r_t.returncode == 0, f"H3 tiling failed: {r_t.stderr}"
        q_t = to_qdf(tmp, "h3_tile", out_t)
        tile_refs = re.findall(rb"/Im\d+ Do", q_t)
        assert len(set(tile_refs)) >= 2, f"H3: tiling mode did not emit multiple tiles: {tile_refs}"
        print("PASS [5/8] High 3: --scrub-transparency quality=50 & tiling mode 1 2 2")

        # 6. High 4: DeviceGray text over CMYK backdrop + Multiply blend + spot text cs_res_name
        s_txt = (
            b"1 0 0 0 k 0 0 200 100 re f\n"
            b"q /GS1 gs 0 g BT /F1 36 Tf 1 0 0 1 20 30 Tm (ABC) Tj ET Q\n"
            b"q /GS2 gs /CS1 cs 1 scn BT /F1 24 Tf 1 0 0 1 20 70 Tm (SPOT) Tj ET Q\n"
        )
        pdf_txt = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 120] "
            b"/Resources << /ExtGState << /GS1 5 0 R /GS2 6 0 R >> "
            b"/Font << /F1 7 0 R >> /ColorSpace << /CS1 8 0 R >> >> /Contents 4 0 R >>",
            stream_obj(s_txt),
            b"<< /Type /ExtGState /ca 0.5 /BM /Multiply >>",
            b"<< /Type /ExtGState /ca 0.5 >>",
            b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
            b"[/Separation /PANTONE_186C /DeviceCMYK 9 0 R]",
            b"<< /FunctionType 2 /Domain [0 1] /C0 [0 0 0 0] /C1 [0 1 0.8 0] /N 1 >>",
        ])
        r, out_txt = run_flatten(
            bin_path, tmp, "h4_textclip", pdf_txt,
            extra_args=["--scrub-transparency", "--spot-policy", "preserve"],
        )
        assert r.returncode == 0, f"H4 failed: {r.stderr}"
        q_txt = to_qdf(tmp, "h4_textclip", out_txt)
        assert b"/PANTONE_186C cs" not in q_txt, "H4: leaked ink name instead of /CS1 resource key"
        assert b"0.5 0 0 0.5 k" in q_txt or b"1 0 0 0.5 k" in q_txt or b"0.5 0 0" in q_txt, (
            "H4: DeviceGray text did not composite onto CMYK backdrop"
        )
        print("PASS [6/8] High 4: DeviceGray/Multiply/spot cs_res_name text clip")

        # 7. Approx 1: WU-09 broadened entry condition (disjoint opaque border/frame + K100 text)
        s_wu09 = (
            b"q 0 0 0 1 k 10 10 180 20 re f Q\n"
            b"q 60 0 0 60 20 200 cm /Im1 Do Q\n"
            b"q 0 0 0 1 k BT /F1 12 Tf 1 0 0 1 20 50 Tm (BORDEROK) Tj ET Q\n"
        )
        pdf_wu09 = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] "
            b"/Resources << /XObject << /Im1 5 0 R >> /Font << /F1 7 0 R >> >> /Contents 4 0 R >>",
            stream_obj(s_wu09),
            stream_obj(rgb_img, b"/Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /SMask 6 0 R"),
            stream_obj(smask_img, b"/Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode"),
            b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
        ])
        r, out_wu09 = run_flatten(bin_path, tmp, "a1_wu09", pdf_wu09, extra_args=["--scrub-transparency"])
        assert r.returncode == 0, f"A1 failed: {r.stderr}"
        q_wu09 = to_qdf(tmp, "a1_wu09", out_wu09)
        txt_wu09 = subprocess.run(["pdftotext", out_wu09, "-"], capture_output=True, text=True).stdout
        assert "BORDEROK" in txt_wu09, f"A1: K100 text was rasterized! txt={txt_wu09!r}"
        assert b"0 0 0 1 k" in q_wu09, "A1: K100 color lost"
        im_wu09 = render_tiff32nc(tmp, "a1_wu09", out_wu09)
        bar_px = list(im_wu09.getpixel((100, 280)))
        assert bar_px[3] > 230, f"A1: disjoint opaque rect lost: {bar_px}"
        print(f"PASS [7/8] Approx 1: WU-09 keeps K100 text vector + opaque frame (bar_px={bar_px})")

        # 8. Approx 2: Non-linear FunctionType 0 LUT at t=0.5 (exact vs linear)
        # 3 samples: t=0 -> (0,0,0,0), t=0.5 -> (0,0.8,0.2,0), t=1 -> (0,1,1,0)
        lut3 = bytes([0, 0, 0, 0, 0, 204, 51, 0, 0, 255, 255, 0])
        s_lut = (
            b"1 0 0 0 k 0 0 100 100 re f\n"
            b"/GS1 gs /CS0 cs 0.5 scn 0 0 100 100 re f\n"
        )
        pdf_lut = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] "
            b"/Resources << /ExtGState << /GS1 5 0 R >> /ColorSpace << /CS0 6 0 R >> >> /Contents 4 0 R >>",
            stream_obj(s_lut),
            b"<< /Type /ExtGState /ca 0.5 >>",
            b"[/Separation /NonLinSpot /DeviceCMYK 7 0 R]",
            stream_obj(lut3, b"/FunctionType 0 /Domain [0 1] /Range [0 1 0 1 0 1 0 1] /Size [3] /BitsPerSample 8"),
        ])
        r, out_lut = run_flatten(
            bin_path, tmp, "a2_lut", pdf_lut,
            extra_args=["--scrub-transparency", "--spot-policy", "convert-to-process"],
        )
        assert r.returncode == 0, f"A2 failed: {r.stderr}"
        q_lut = to_qdf(tmp, "a2_lut", out_lut)
        # Exact LUT at t=0.5 is (0, 0.8, 0.2, 0); composited at alpha=0.5 over
        # (1, 0, 0, 0) gives (0.5, 0.4, 0.1, 0). Linear approx would give
        # (0.5, 0.25, 0.25, 0).
        assert b"0.5 0.4 0.1 0 k" in q_lut, (
            f"A2: FunctionType 0 midpoint fell back to linear approx! q={q_lut.decode('latin1')}"
        )
        print("PASS [8/8] Approx 2: FunctionType 0 exact non-linear midpoint (0.5 0.4 0.1 0 k)")

    print("ALL 8 AUDIT-FIX REGRESSION CHECKS PASSED")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
