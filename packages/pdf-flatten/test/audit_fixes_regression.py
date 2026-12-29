#!/usr/bin/env python3
"""Regression tests for all verification-agent defect fixes (Critical 1-2,
High 1-4, Approx 1-2).

Each test is designed to FAIL on the pre-fix implementation and PASS only with
the principled fix in place.
"""

from __future__ import annotations

import glob
import os
import re
import subprocess
import sys
import tempfile
import zlib

from PIL import Image


def build_pdf(objs: list[bytes], extra_trailer: bytes = b"") -> bytes:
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
        f"trailer\n<< /Size {len(offs)} /Root 1 0 R".encode("latin1")
        + extra_trailer
        + b" >>\n"
        + f"startxref\n{xref}\n%%EOF\n".encode("latin1")
    )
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


FORBIDDEN_TRANSP_KEYS = (b"/BM", b"/SMask", b"/Group", b"/ca", b"/CA", b"/AIS", b"/TR", b"/TR2", b"/HT", b"/RI", b"/HTP")


def assert_x1a_clean(name: str, q: bytes) -> None:
    for key in FORBIDDEN_TRANSP_KEYS:
        pat = re.escape(key) + rb"(?![A-Za-z0-9_])"
        assert not re.search(pat, q), f"{name}: leaked forbidden key {key.decode()}"
    assert not re.search(rb"(?<![A-Za-z0-9_])(rg|RG)(?![A-Za-z0-9_])", q), (
        f"{name}: leaked DeviceRGB operator (rg/RG)"
    )


def render_tiff32nc(tmp: str, name: str, pdf_path: str, dpi: int = 72) -> Image.Image:
    tif = os.path.join(tmp, f"{name}.tif")
    r = subprocess.run(
        ["gs", "-q", "-dNOPAUSE", "-dBATCH", "-sDEVICE=tiff32nc", f"-r{dpi}", f"-sOutputFile={tif}", pdf_path],
        capture_output=True,
        text=True,
    )
    assert r.returncode == 0 and os.path.exists(tif), f"{name}: gs tiff32nc failed: {r.stderr}"
    return Image.open(tif)


def render_inkcov(pdf_path: str) -> tuple[float, float, float, float]:
    r = subprocess.run(
        ["gs", "-q", "-dNOPAUSE", "-dBATCH", "-sDEVICE=inkcov", "-o", "-", pdf_path],
        capture_output=True,
        text=True,
    )
    assert r.returncode == 0, f"gs inkcov failed: {r.stderr}"
    lines = [ln for ln in r.stdout.splitlines() if "CMYK" in ln]
    assert lines, f"gs inkcov produced no CMYK line: {r.stdout!r} {r.stderr!r}"
    m = re.match(r"\s*([0-9.]+)\s+([0-9.]+)\s+([0-9.]+)\s+([0-9.]+)\s+CMYK", lines[-1])
    assert m, f"unexpected inkcov line: {lines[-1]!r}"
    return (float(m.group(1)), float(m.group(2)), float(m.group(3)), float(m.group(4)))


def render_spot_plates(tmp: str, name: str, pdf_path: str) -> list[str]:
    out_dir = os.path.join(tmp, f"{name}-sep")
    os.makedirs(out_dir, exist_ok=True)
    out_tif = os.path.join(out_dir, "o.tif")
    r = subprocess.run(
        ["gs", "-q", "-dNOPAUSE", "-dBATCH", "-sDEVICE=tiffsep", "-r72",
         f"-sOutputFile={out_tif}", pdf_path],
        capture_output=True,
        text=True,
    )
    assert r.returncode == 0, f"{name}: gs tiffsep failed: {r.stderr}"
    return sorted(os.path.basename(p) for p in __import__("glob").glob(os.path.join(out_dir, "o(*).tif")))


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
            extra_args=["--spot-policy", "preserve"],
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
            extra_args=["--spot-policy", "preserve"],
        )
        assert r.returncode == 0, f"C1b failed: {r.stderr}"
        q_fs = to_qdf(tmp, "c1b_fullspot", out_fs)
        assert b"/ColorSpace /DN1" not in q_fs, "C1b: forbidden /ColorSpace /DN1"
        assert b"/DeviceN" in q_fs and b"/PANTONE#20185#20C" in q_fs, "C1b: solid 100% spot dropped!"
        # Verify indirect ref on image /ColorSpace (QDF sorts dictionary keys,
        # so do not assume /ColorSpace follows /Subtype /Image).
        img_dict = re.search(
            rb"<<(?:(?!>>).)*?/Subtype /Image(?:(?!>>).)*?>>", q_fs, re.S
        )
        assert img_dict is not None, "C1b: image XObject dictionary missing"
        m_cs = re.search(rb"/ColorSpace (\d+ 0 R|/DeviceCMYK)", img_dict.group(0))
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
        r, out_ind = run_flatten(bin_path, tmp, "h1_indirect", pdf_ind, extra_args=[])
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
        r, out_mix = run_flatten(bin_path, tmp, "h2_mixclip", pdf_mix, extra_args=[])
        assert r.returncode == 0, f"H2 failed: {r.stderr}"
        to_qdf(tmp, "h2_mixclip", out_mix)
        im_mix = render_tiff32nc(tmp, "h2_mixclip", out_mix)
        # First image center: page (40, 40) -> img (40, 180)
        # Second image center: page (150, 150) -> img (150, 70)
        p1 = list(im_mix.getpixel((40, 180)))
        p2 = list(im_mix.getpixel((150, 70)))
        assert max(p1) > 40 and max(p2) > 40, f"H2: lost clipped or unclipped image: p1={p1} p2={p2}"
        print(f"PASS [4/8] High 2: mixed clipped+unclipped dirty XObjects both visible (p1={p1}, p2={p2})")

        # 5. High 3: quality=50 and tiling mode 1 2 2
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
        r_q, out_q = run_flatten(bin_path, tmp, "h3_q50", pdf_tile, quality="50", extra_args=[])
        assert r_q.returncode == 0, f"H3 quality=50 failed: {r_q.stderr}"
        to_qdf(tmp, "h3_q50", out_q)
        inp_t = os.path.join(tmp, "h3_tile.in.pdf")
        out_t = os.path.join(tmp, "h3_tile.out.pdf")
        with open(inp_t, "wb") as f:
            f.write(pdf_tile)
        r_t = subprocess.run(
            [bin_path, "flatten", inp_t, out_t, "150", "100", "1", "2", "2"],
            capture_output=True, text=True,
        )
        assert r_t.returncode == 0, f"H3 tiling failed: {r_t.stderr}"
        q_t = to_qdf(tmp, "h3_tile", out_t)
        tile_refs = re.findall(rb"/Im\d+ Do", q_t)
        assert len(set(tile_refs)) >= 2, f"H3: tiling mode did not emit multiple tiles: {tile_refs}"
        print("PASS [5/8] High 3: quality=50 & tiling mode 1 2 2")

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
            extra_args=["--spot-policy", "preserve"],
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
        r, out_wu09 = run_flatten(bin_path, tmp, "a1_wu09", pdf_wu09, extra_args=[])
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
            extra_args=["--spot-policy", "convert-to-process"],
        )
        assert r.returncode == 0, f"A2 failed: {r.stderr}"
        q_lut = to_qdf(tmp, "a2_lut", out_lut)
        # Exact LUT at t=0.5 is (0, 0.8, 0.2, 0); composited at alpha=0.5 over
        # (1, 0, 0, 0) gives (0.5, 0.4, 0.1, 0). Linear approx would give
        # (0.5, 0.25, 0.25, 0).
        assert b"0.5 0.4 0.1 0 k" in q_lut, (
            f"A2: FunctionType 0 midpoint fell back to linear approx! q={q_lut.decode('latin1')}"
        )
        print("PASS [8/13] Approx 2: FunctionType 0 exact non-linear midpoint (0.5 0.4 0.1 0 k)")

        # 9. Check 9 (PF-01): WU-09 preserves ClipLayer (W n and W* n) for both
        #    PaintObj and TextRun.
        s_pf01 = (
            b"q 60 0 0 60 20 200 cm /Im1 Do Q\n"
            b"q 100 20 40 40 re W n 0 1 0 0 k 100 20 120 40 re f Q\n"
            b"q 100 80 60 40 re 120 90 20 20 re W* n 1 0 0 0 k 100 80 60 40 re f Q\n"
            b"q 20 20 25 20 re W n 0 0 0 1 k BT /F1 24 Tf 1 0 0 1 20 22 Tm (CLIPTXT) Tj ET Q\n"
        )
        pdf_pf01 = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] "
            b"/Resources << /XObject << /Im1 5 0 R >> /Font << /F1 7 0 R >> >> /Contents 4 0 R >>",
            stream_obj(s_pf01),
            stream_obj(rgb_img, b"/Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /SMask 6 0 R"),
            stream_obj(smask_img, b"/Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode"),
            b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
        ])
        r, out_pf01 = run_flatten(bin_path, tmp, "pf01_clips", pdf_pf01, extra_args=[])
        assert r.returncode == 0, f"PF-01 failed: {r.stderr}"
        q_pf01 = to_qdf(tmp, "pf01_clips", out_pf01)
        assert_x1a_clean("pf01_clips", q_pf01)
        assert b"W n" in q_pf01 and b"W* n" in q_pf01, "PF-01: W n / W* n clip operators dropped"
        im_pf01 = render_tiff32nc(tmp, "pf01_clips", out_pf01)
        # Inside W n clip: page (120, 40) -> img (120, 260) should be Magenta
        # Outside W n clip: page (180, 40) -> img (180, 260) must stay white
        in_m = list(im_pf01.getpixel((120, 260)))
        out_m = list(im_pf01.getpixel((180, 260)))
        assert in_m[1] > 200 and max(out_m) <= 5, f"PF-01: W n clip leak in={in_m} out={out_m}"
        # Inside W* n hole: page (130, 100) -> img (130, 200) must stay white
        # Outside hole (ring): page (108, 100) -> img (108, 200) should be Cyan
        hole_px = list(im_pf01.getpixel((130, 200)))
        ring_px = list(im_pf01.getpixel((108, 200)))
        assert ring_px[0] > 200 and max(hole_px) <= 5, f"PF-01: W* n hole leak ring={ring_px} hole={hole_px}"
        # Clipped text outside clip box at page (70, 30) -> img (70, 270) must stay white
        txt_out = list(im_pf01.getpixel((70, 270)))
        assert max(txt_out) <= 5, f"PF-01: clipped text leaked outside clip: {txt_out}"
        print(f"PASS [9/13] PF-01: WU-09 W n / W* n clips preserved (ring={ring_px}, hole={hole_px}, txt_out={txt_out})")

        # 10. Check 10 (PF-02): WU-09 z_order merge preserves opaque rect over text.
        s_pf02 = (
            b"q 60 0 0 60 20 200 cm /Im1 Do Q\n"
            b"q 0 0 0 1 k BT /F1 36 Tf 1 0 0 1 20 30 Tm (MMMM) Tj ET Q\n"
            b"q 1 0 0 0 k 10 20 180 50 re f Q\n"
        )
        pdf_pf02 = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] "
            b"/Resources << /XObject << /Im1 5 0 R >> /Font << /F1 7 0 R >> >> /Contents 4 0 R >>",
            stream_obj(s_pf02),
            stream_obj(rgb_img, b"/Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /SMask 6 0 R"),
            stream_obj(smask_img, b"/Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode"),
            b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
        ])
        r, out_pf02 = run_flatten(bin_path, tmp, "pf02_zorder", pdf_pf02, extra_args=[])
        assert r.returncode == 0, f"PF-02 failed: {r.stderr}"
        q_pf02 = to_qdf(tmp, "pf02_zorder", out_pf02)
        assert_x1a_clean("pf02_zorder", q_pf02)
        im_pf02 = render_tiff32nc(tmp, "pf02_zorder", out_pf02)
        # Entire covered box page (20..180, 25..60) -> img (20..180, 240..275) must be pure Cyan
        crop = im_pf02.crop((20, 240, 180, 275))
        max_k = max(px[3] for px in crop.getdata())
        min_c = min(px[0] for px in crop.getdata())
        assert max_k <= 5 and min_c >= 250, f"PF-02: text drew on top of covering rect (min_c={min_c}, max_k={max_k})"
        print(f"PASS [10/13] PF-02: WU-09 z_order merge keeps covering rect above text (min_c={min_c}, max_k={max_k})")

        # 11. Check 11 (PF-03): FU-01 ISO 32000-1 Table 137 non-separable blend
        #     (/BM /Hue and /BM /Luminosity) on CMYK backdrop.
        # Backdrop: C=0.2 M=0.8 Y=0.1 K=0.1 -> complement rgb=(0.8, 0.2, 0.9)
        # Source:   C=0.9 M=0.1 Y=0.5 K=0.6 -> complement rgb=(0.1, 0.9, 0.5)
        # Expected Lum(bg) = 0.3*0.8 + 0.59*0.2 + 0.11*0.9 = 0.457
        # Expected Lum(src) = 0.3*0.1 + 0.59*0.9 + 0.11*0.5 = 0.616
        # For /BM /Luminosity at alpha=1.0: C,M,Y = 1 - SetLum(cb, Lum(src)), K = 0.6
        def lum(c):
            return 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2]

        def clip_color(c):
            l = lum(c)
            n = min(c)
            x = max(c)
            out = list(c)
            if n < 0.0:
                out = [l + (((v - l) * l) / (l - n)) for v in out]
            if x > 1.0:
                out = [l + (((v - l) * (1.0 - l)) / (x - l)) for v in out]
            return out

        def set_lum(c, l_target):
            d = l_target - lum(c)
            return clip_color([v + d for v in c])

        def sat(c):
            return max(c) - min(c)

        def set_sat(c, s_target):
            idx = sorted(range(3), key=lambda i: c[i])
            out = [0.0, 0.0, 0.0]
            c_min, c_mid, c_max = c[idx[0]], c[idx[1]], c[idx[2]]
            if c_max > c_min:
                out[idx[1]] = ((c_mid - c_min) * s_target) / (c_max - c_min)
                out[idx[2]] = s_target
            return out

        cb3 = [1.0 - 0.2, 1.0 - 0.8, 1.0 - 0.1]
        cs3 = [1.0 - 0.9, 1.0 - 0.1, 1.0 - 0.5]
        exp_lum_b3 = [1.0 - v for v in set_lum(cb3, lum(cs3))]
        exp_lum_cmyk = [exp_lum_b3[0], exp_lum_b3[1], exp_lum_b3[2], 0.6]
        exp_hue_b3 = [1.0 - v for v in set_lum(set_sat(cs3, sat(cb3)), lum(cb3))]
        exp_hue_cmyk = [exp_hue_b3[0], exp_hue_b3[1], exp_hue_b3[2], 0.1]
        s_pf03 = (
            b"0.2 0.8 0.1 0.1 k 0 0 240 120 re f\n"
            b"q /GS_LUM gs 0.9 0.1 0.5 0.6 k BT /F1 36 Tf 1 0 0 1 20 20 Tm (II) Tj ET Q\n"
            b"q /GS_HUE gs 0.9 0.1 0.5 0.6 k BT /F1 36 Tf 1 0 0 1 120 20 Tm (II) Tj ET Q\n"
        )
        pdf_pf03 = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 240 120] "
            b"/Resources << /ExtGState << /GS_LUM 5 0 R /GS_HUE 6 0 R >> "
            b"/Font << /F1 7 0 R >> >> /Contents 4 0 R >>",
            stream_obj(s_pf03),
            b"<< /Type /ExtGState /ca 1 /BM /Luminosity >>",
            b"<< /Type /ExtGState /ca 1 /BM /Hue >>",
            b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
        ])
        r, out_pf03 = run_flatten(bin_path, tmp, "pf03_nonsep", pdf_pf03, extra_args=[])
        assert r.returncode == 0, f"PF-03 failed: {r.stderr}"
        q_pf03 = to_qdf(tmp, "pf03_nonsep", out_pf03)
        assert_x1a_clean("pf03_nonsep", q_pf03)
        # Check emitted CMYK operator for Luminosity matches Table 137 within 0.01
        cmyk_ops = [
            [float(x) for x in m.groups()]
            for m in re.finditer(rb"([0-9.]+)\s+([0-9.]+)\s+([0-9.]+)\s+([0-9.]+)\s+k", q_pf03)
        ]
        assert any(
            max(abs(op[i] - exp_lum_cmyk[i]) for i in range(4)) <= 0.01
            for op in cmyk_ops
        ), f"PF-03: missing Table 137 Luminosity CMYK {exp_lum_cmyk} in {cmyk_ops}"
        assert any(
            max(abs(op[i] - exp_hue_cmyk[i]) for i in range(4)) <= 0.01
            for op in cmyk_ops
        ), f"PF-03: missing Table 137 Hue CMYK {exp_hue_cmyk} in {cmyk_ops}"
        print(
            "PASS [11/13] PF-03: FU-01 Table 137 non-separable Hue/Luminosity "
            f"(lum={[round(x,3) for x in exp_lum_cmyk]}, hue={[round(x,3) for x in exp_hue_cmyk]})"
        )

        # 12. Check 12 (PF-04): --spot-policy convert-to-process converts WU-09
        #     Type 0 & Type 4 Separation TextRun using exact function evaluation.
        lut_t0 = bytes([0, 0, 0, 0, 0, 204, 51, 0, 0, 255, 255, 0])  # t=0.5 -> (0, 0.8, 0.2, 0)
        ps_t4 = b"{ 0 exch dup 0.8 mul exch 0.5 mul 0 }"  # t=0.5 -> (0, 0.4, 0.25, 0)
        s_pf04 = (
            b"q 60 0 0 60 20 200 cm /Im1 Do Q\n"
            b"q /CS0 cs 0.5 scn BT /F1 14 Tf 1 0 0 1 20 40 Tm (SPOTZERO) Tj ET Q\n"
            b"q /CS4 cs 0.5 scn BT /F1 14 Tf 1 0 0 1 20 80 Tm (SPOTFOUR) Tj ET Q\n"
        )
        pdf_pf04 = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] "
            b"/Resources << /XObject << /Im1 5 0 R >> /Font << /F1 7 0 R >> "
            b"/ColorSpace << /CS0 8 0 R /CS4 10 0 R >> >> /Contents 4 0 R >>",
            stream_obj(s_pf04),
            stream_obj(rgb_img, b"/Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /SMask 6 0 R"),
            stream_obj(smask_img, b"/Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode"),
            b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
            b"[/Separation /SpotT0 /DeviceCMYK 9 0 R]",
            stream_obj(lut_t0, b"/FunctionType 0 /Domain [0 1] /Range [0 1 0 1 0 1 0 1] /Size [3] /BitsPerSample 8"),
            b"[/Separation /SpotT4 /DeviceCMYK 11 0 R]",
            stream_obj(ps_t4, b"/FunctionType 4 /Domain [0 1] /Range [0 1 0 1 0 1 0 1]"),
        ])
        r, out_pf04 = run_flatten(
            bin_path, tmp, "pf04_spot_text", pdf_pf04,
            extra_args=["--spot-policy", "convert-to-process"],
        )
        assert r.returncode == 0, f"PF-04 failed: {r.stderr}"
        q_pf04 = to_qdf(tmp, "pf04_spot_text", out_pf04)
        assert_x1a_clean("pf04_spot_text", q_pf04)
        m_stream = re.search(rb"%% Contents for page 1\n.*?stream\n(.*?)\nendstream", q_pf04, re.S)
        assert m_stream, "PF-04: missing page 1 content stream"
        st_pf04 = m_stream.group(1)
        assert b" scn" not in st_pf04 and b" cs" not in st_pf04, f"PF-04: spot operator remained: {st_pf04!r}"
        assert b"0 0.8 0.2 0 k" in st_pf04 and b"0 0.4 0.25 0 k" in st_pf04, (
            f"PF-04: exact Type 0/4 CMYK missing from text stream: {st_pf04!r}"
        )
        txt_pf04 = subprocess.run(["pdftotext", out_pf04, "-"], capture_output=True, text=True).stdout
        assert "SPOTZERO" in txt_pf04 and "SPOTFOUR" in txt_pf04, f"PF-04: text rasterized: {txt_pf04!r}"
        print("PASS [12/13] PF-04: WU-09 spot TextRun Type 0/4 converted to exact DeviceCMYK vectors")

        # 13. Check 13 (PF-05): Indirect /Resources with leading whitespace/newline
        #     and no /XObject dict must insert /XObject cleanly after "<<".
        #     Pass quality=0 to FORCE EmitRasterImage execution.
        s_pf05 = b"/GS1 gs 1 0 0 0 k 0 0 80 80 re f\n"
        pdf_pf05 = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 120 120] /Resources 5 0 R /Contents 4 0 R >>",
            stream_obj(s_pf05),
            b"  \n<< /ExtGState << /GS1 6 0 R >> >>",
            b"<< /Type /ExtGState /ca 0.5 /BM /Multiply >>",
        ])
        r, out_pf05 = run_flatten(
            bin_path, tmp, "pf05_ws_res", pdf_pf05,
            quality="0", extra_args=[],
        )
        assert r.returncode == 0, f"PF-05 failed: {r.stderr}"
        q_pf05 = to_qdf(tmp, "pf05_ws_res", out_pf05)
        assert_x1a_clean("pf05_ws_res", q_pf05)
        assert b"/XObject" in q_pf05 and b"/Subtype /Image" in q_pf05, (
            "PF-05: EmitRasterImage did not run (missing /XObject /Subtype /Image)"
        )
        m_im05 = re.search(rb"/(Im\d+) Do", q_pf05)
        assert m_im05 and re.search(rb"/" + m_im05.group(1) + rb" \d+ 0 R", q_pf05), (
            f"PF-05: dangling raster XObject ref! m={m_im05}"
        )
        im_pf05 = render_tiff32nc(tmp, "pf05_ws_res", out_pf05)
        px_pf05 = list(im_pf05.getpixel((40, 80)))
        assert px_pf05[0] > 100, f"PF-05: rendered output missing expected cyan ink: {px_pf05}"
        print(f"PASS [13/13] PF-05: indirect /Resources with leading whitespace + forced raster (px={px_pf05})")

        # 14. WU-02/H08: Image /SMaskInData 1 alone is detected as transparency
        img14 = zlib.compress(bytes([0, 0, 0, 255]))
        s14 = b"q 80 0 0 80 20 20 cm /Im1 Do Q\n"
        pdf14 = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 120 120] "
            b"/Resources << /XObject << /Im1 5 0 R >> >> /Contents 4 0 R >>",
            stream_obj(s14),
            stream_obj(img14, b"/Type /XObject /Subtype /Image /Width 1 /Height 1 /ColorSpace /DeviceCMYK /BitsPerComponent 8 /Filter /FlateDecode /SMaskInData 1"),
        ])
        r, out14 = run_flatten(
            bin_path, tmp, "h8_smaskindata", pdf14,
            extra_args=[],
        )
        assert r.returncode == 0, f"H8 failed: {r.stderr}"
        assert "transparent=1" in r.stdout, (
            f"H8: /SMaskInData image not detected as transparency: {r.stdout!r}"
        )
        q14 = to_qdf(tmp, "h8_smaskindata", out14)
        assert b"/SMaskInData" not in q14, "H8: /SMaskInData leaked"
        print("PASS [14/17] WU-02/H08: Image /SMaskInData detected as transparency and scrubbed")

        # 15. ISO 15930-1:2001 §6.15: /TR and /TR2 must be scrubbed and PDF/X-1a
        #     DeviceN attributes must not emit PDF 1.6 /NChannel or /Process.
        s15 = (
            b"/GS1 gs /CS_SPOT cs 0.5 1 scn 0 0 100 100 re f\n"
            b"q /GS2 gs 0 1 0 0 k 20 20 60 60 re f Q\n"
        )
        pdf15 = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] "
            b"/Resources << /ExtGState << /GS1 5 0 R /GS2 6 0 R >> "
            b"/ColorSpace << /CS_SPOT 8 0 R >> >> /Contents 4 0 R >>",
            stream_obj(s15),
            b"<< /Type /ExtGState /ca 0.5 /TR /Identity /TR2 /Default >>",
            b"<< /Type /ExtGState /ca 0.5 >>",
            b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
            b"[/Separation /SpotA /DeviceCMYK 9 0 R]",
            b"<< /FunctionType 2 /Domain [0 1] /C0 [0 0 0 0] /C1 [0 1 0 0] /N 1 >>",
        ])
        r, out15 = run_flatten(
            bin_path, tmp, "iso_x1a_scrub_attrs", pdf15,
            extra_args=["--spot-policy", "preserve"],
        )
        assert r.returncode == 0, f"WU-11 failed: {r.stderr}"
        q15 = to_qdf(tmp, "iso_x1a_scrub_attrs", out15)
        assert_x1a_clean("iso_x1a_scrub_attrs", q15)
        assert not re.search(rb"/Subtype /NChannel\b", q15), "WU-11: /Subtype /NChannel leaked"
        assert not re.search(rb"/Process\b", q15), "WU-11: /Process leaked"
        assert b"/Colorants" in q15, "WU-11: missing /Colorants"
        print("PASS [15/17] WU-11: /TR,/TR2 scrubbed and PDF 1.3 DeviceN Attributes emitted")

        # 16. RGB alternate spot conversion uses the LittleCMS OutputIntent ICC
        #     (not the naive 1-r approximation).
        s16 = (
            b"q /CS_RGB cs 1 scn 0 0 100 100 re f Q\n"
            b"q /GS1 gs 0 1 0 0 k 20 20 60 60 re f Q\n"
        )
        pdf16 = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] "
            b"/Resources << /ColorSpace << /CS_RGB 5 0 R >> /ExtGState << /GS1 7 0 R >> >> "
            b"/Contents 4 0 R >>",
            stream_obj(s16),
            b"[/Separation /RgbSpot /DeviceRGB 6 0 R]",
            b"<< /FunctionType 2 /Domain [0 1] /C0 [1 0 0] /C1 [0 0 1] /N 1 >>",
            b"<< /Type /ExtGState /ca 0.5 >>",
        ])
        r, out16 = run_flatten(
            bin_path, tmp, "wu12_rgb_icc", pdf16,
            extra_args=["--spot-policy", "preserve"],
        )
        assert r.returncode == 0, f"WU-12 RGB ICC failed: {r.stderr}"
        q16 = to_qdf(tmp, "wu12_rgb_icc", out16)
        assert_x1a_clean("wu12_rgb_icc", q16)
        m_c0 = re.search(rb"/C0\s*\[\s*([^\]]+)\]", q16)
        m_c1 = re.search(rb"/C1\s*\[\s*([^\]]+)\]", q16)
        assert m_c0 and m_c1, "WU-12: missing Colorants C0/C1"
        c0 = [float(x) for x in m_c0.group(1).split()]
        c1 = [float(x) for x in m_c1.group(1).split()]
        assert len(c0) == 4 and len(c1) == 4, f"WU-12: bad C0/C1 arity: {c0} {c1}"
        assert abs(c0[0] - 0.0) < 0.01 and abs(c0[1] - 0.9478) < 0.01 and abs(c0[2] - 0.9911) < 0.01 and abs(c0[3]) < 0.01, f"WU-12: red ICC C0 wrong: {c0}"
        assert abs(c1[0] - 0.9503) < 0.01 and abs(c1[1] - 1.0) < 0.01 and abs(c1[2]) < 0.01 and abs(c1[3]) < 0.01, f"WU-12: blue ICC C1 wrong: {c1}"
        assert not (abs(c1[0] - 1.0) < 0.001 and abs(c1[1] - 1.0) < 0.001), "WU-12: naive 1-r fallback used"
        print(f"PASS [16/17] WU-12: RGB alternate converted via lcms2 OutputIntent ICC (C0={c0}, C1={c1})")

        # 17. Missing ICC must fail closed for RGB alternate conversion.
        env = dict(os.environ)
        env["PDF_FLATTEN_ICC_CMYK"] = "/nonexistent/profile.icc"
        inp17 = os.path.join(tmp, "wu12_missing_icc.in.pdf")
        out17 = os.path.join(tmp, "wu12_missing_icc.out.pdf")
        with open(inp17, "wb") as f:
            f.write(pdf16)
        r17 = subprocess.run(
            [bin_path, "flatten", inp17, out17, "150", "100", "--spot-policy", "preserve"],
            capture_output=True, text=True, env=env,
        )
        assert r17.returncode != 0, "WU-12: missing ICC unexpectedly succeeded"
        assert "ICC" in r17.stderr or "profile" in r17.stderr, f"WU-12: missing ICC error unclear: {r17.stderr!r}"
        print("PASS [17/17] WU-12: missing RGB alternate ICC fails closed without approximation")

        # 18. WU-XP2-02: /Label and /LabBlue are valid CMYK spot names (not /Lab alternate).
        s18 = b"q /CS_LABEL cs 0.5 scn 0 0 100 100 re f Q\n"
        pdf18 = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] "
            b"/Resources << /ColorSpace << /CS_LABEL 5 0 R >> >> /Contents 4 0 R >>",
            stream_obj(s18),
            b"[/Separation /Label /DeviceCMYK 6 0 R]",
            b"<< /FunctionType 2 /Domain [0 1] /C0 [0 0 0 0] /C1 [0 1 0 0] /N 1 >>",
        ])
        r18, out18 = run_flatten(
            bin_path, tmp, "wu_xp2_label_spot", pdf18,
            extra_args=["--spot-policy", "preserve"],
        )
        assert r18.returncode == 0, f"WU-XP2-02 /Label failed: {r18.stderr}"
        q18 = to_qdf(tmp, "wu_xp2_label_spot", out18)
        assert re.search(rb"/Separation\s+/Label\s+/DeviceCMYK", q18), (
            "WU-XP2-02: /Label Separation was not preserved"
        )
        print("PASS [18/19] WU-XP2-02: /Label CMYK Separation is not misdetected as /Lab")

        # 19. WU-10-19: inline and indirect /Lab alternates convert to exact
        # DeviceCMYK via the OutputIntent ICC profile (no /Lab remains).
        lab_alt = b"[/Lab << /WhitePoint [0.96422 1 0.82521] /Range [-128 127 -128 127] >>]"
        for name_suffix, sep_objs in (
            ("inline", [
                b"[/Separation /BrandGold " + lab_alt + b" 6 0 R]",
                b"<< /FunctionType 2 /Domain [0 1] /C0 [50 0 0] /C1 [0 0 0] /N 1 >>",
            ]),
            ("indirect", [
                b"[/Separation /BrandGold 7 0 R 6 0 R]",
                b"<< /FunctionType 2 /Domain [0 1] /C0 [50 0 0] /C1 [0 0 0] /N 1 >>",
                lab_alt,
            ]),
        ):
            s19 = b"q /CS_LAB cs 0.5 scn 0 0 100 100 re f Q\n"
            pdf19 = build_pdf([
                b"<< /Type /Catalog /Pages 2 0 R >>",
                b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
                b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] "
                b"/Resources << /ColorSpace << /CS_LAB 5 0 R >> >> /Contents 4 0 R >>",
                stream_obj(s19),
                *sep_objs,
            ])
            r19, out19 = run_flatten(
                bin_path, tmp, f"wu_xp2_lab_{name_suffix}", pdf19,
                extra_args=["--spot-policy", "preserve"],
            )
            assert r19.returncode == 0, f"WU-10-19 {name_suffix}/Lab failed: {r19.stderr!r}"
            q19 = to_qdf(tmp, f"wu_xp2_lab_{name_suffix}", out19)
            assert b"/DeviceCMYK" in q19 and b"/Lab" not in q19, (
                f"WU-10-19 {name_suffix}/Lab did not convert to DeviceCMYK"
            )
        print("PASS [19/19] WU-10-19: inline and indirect /Lab alternates convert to DeviceCMYK")

        s20 = b"/GS1 gs /GS2 gs 0 1 0 0 k 10 10 80 80 re f\n"
        pdf20 = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] "
            b"/Resources << /ExtGState << /GS1 5 0 R /GS2 << /Type /ExtGState "
            b"/ca 0.5 /TR /Identity /TR2 /Default /HT /Default "
            b"/RI /RelativeColorimetric >> >> >> /Contents 4 0 R >>",
            stream_obj(s20),
            b"<< /Type /ExtGState /ca 0.5 /TR /Identity /TR2 /Default "
            b"/HT /Default /RI /RelativeColorimetric >>",
        ])
        r20, out20 = run_flatten(
            bin_path, tmp, "wu_xp3_extgstate_scrub", pdf20,
            extra_args=[],
        )
        assert r20.returncode == 0, f"WU-XP3-07 failed: {r20.stderr}"
        q20 = to_qdf(tmp, "wu_xp3_extgstate_scrub", out20)
        assert_x1a_clean("wu_xp3_extgstate_scrub", q20)
        assert not re.search(rb"/(?:TR2?|HT|RI)(?![A-Za-z0-9_])", q20), (
            "WU-XP3-07: transfer/halftone/rendering-intent keys leaked"
        )
        print("PASS [20/20] WU-XP3-07: /TR,/TR2,/HT,/RI scrubbed from indirect and inline ExtGState")

        s21 = b"q /CS_INLINE cs 1 scn 0 0 100 100 re f Q\n"
        pdf21 = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] "
            b"/Resources << /ColorSpace << /CS_INLINE "
            b"[/Separation /SpotInline /DeviceRGB 5 0 R] >> >> /Contents 4 0 R >>",
            stream_obj(s21),
            b"<< /FunctionType 2 /Domain [0 1] /C0 [1 0 0] /C1 [0 0 1] /N 1 >>",
        ])
        r21, out21 = run_flatten(
            bin_path, tmp, "wu_xp3_inline_rgb_sep", pdf21,
            extra_args=["--spot-policy", "preserve"],
        )
        assert r21.returncode == 0, f"WU-XP3-08 inline RGB failed: {r21.stderr}"
        q21 = to_qdf(tmp, "wu_xp3_inline_rgb_sep", out21)
        assert re.search(rb"/Separation\s+/SpotInline\s+/DeviceCMYK", q21), (
            "WU-XP3-08: inline RGB Separation was not normalized to DeviceCMYK"
        )
        assert_x1a_clean("wu_xp3_inline_rgb_sep", q21)
        m_c0_21 = re.search(rb"/C0\s*\[\s*([^\]]+)\]", q21)
        m_c1_21 = re.search(rb"/C1\s*\[\s*([^\]]+)\]", q21)
        assert m_c0_21 and m_c1_21, "WU-XP3-08: missing converted inline RGB endpoints"
        assert len(m_c0_21.group(1).split()) == 4 and len(m_c1_21.group(1).split()) == 4, (
            "WU-XP3-08: converted inline RGB Separation is not CMYK"
        )
        print("PASS [21/23] WU-XP3-08: inline RGB Separation normalized through ICC")

        lab_alt_inline = (
            b"[/Lab << /WhitePoint [0.96422 1 0.82521] "
            b"/Range [-128 127 -128 127] >>]"
        )
        s22 = b"q /CS_DEV cs 0.5 scn 0 0 100 100 re f Q\n"
        devicen_inline = (
            b"[/DeviceN [/SpotA] /DeviceCMYK 5 0 R "
            b"<< /Colorants << /SpotA [/Separation /SpotA "
            + lab_alt_inline
            + b" 6 0 R] >> >>]"
        )
        pdf22 = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] "
            b"/Resources << /ColorSpace << /CS_DEV " + devicen_inline
            + b" >> >> /Contents 4 0 R >>",
            stream_obj(s22),
            b"<< /FunctionType 2 /Domain [0 1] /C0 [0 0 0 0] /C1 [0 0 0 0] /N 1 >>",
            b"<< /FunctionType 2 /Domain [0 1] /C0 [50 0 0] /C1 [0 0 0] /N 1 >>",
        ])
        r22, out22 = run_flatten(
            bin_path, tmp, "wu_xp3_inline_devicen_lab", pdf22,
            extra_args=["--spot-policy", "preserve"],
        )
        assert r22.returncode == 0, f"WU-10-19 nested Lab failed: {r22.stderr!r}"
        q22 = to_qdf(tmp, "wu_xp3_inline_devicen_lab", out22)
        assert b"/DeviceCMYK" in q22 and b"/Lab" not in q22, (
            "WU-10-19: nested inline Lab Separation inside DeviceN Colorants did not convert"
        )
        print("PASS [22/23] WU-10-19: inline Lab Separation inside DeviceN Colorants converts")

        s23 = b"q /CS_BAD cs 0.5 scn 0 0 100 100 re f Q\n"
        pdf23_bad = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] "
            b"/Resources << /ColorSpace << /CS_BAD 5 0 R >> >> /Contents 4 0 R >>",
            stream_obj(s23),
            b"[/Separation /BadAlt 6 0 R 7 0 R]",
            b"[/ICCBased << /N 3 >>]",
            b"<< /FunctionType 2 /Domain [0 1] /C0 [0 0 0] /C1 [0 0 0] /N 1 >>",
        ])
        r23_bad, _ = run_flatten(bin_path, tmp, "wu_xp3_indirect_icc_bad", pdf23_bad,
                                 extra_args=["--spot-policy", "preserve"])
        assert r23_bad.returncode != 0 and "ICCBased" in r23_bad.stderr, (
            f"WU-10-19: malformed ICCBased alternate did not fail closed: {r23_bad.stderr!r}"
        )
        pdf23_cal = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] "
            b"/Resources << /ColorSpace << /CS_BAD 5 0 R >> >> /Contents 4 0 R >>",
            stream_obj(s23),
            b"[/Separation /BadAlt 6 0 R 7 0 R]",
            b"[/CalRGB << /WhitePoint [0.9505 1 1.089] >>]",
            b"<< /FunctionType 2 /Domain [0 1] /C0 [1 0 0] /C1 [0 0 1] /N 1 >>",
        ])
        r23_cal, out23 = run_flatten(bin_path, tmp, "wu_xp3_indirect_calrgb", pdf23_cal,
                                     extra_args=["--spot-policy", "preserve"])
        assert r23_cal.returncode == 0, f"WU-10-19: CalRGB alternate failed: {r23_cal.stderr!r}"
        q23 = to_qdf(tmp, "wu_xp3_indirect_calrgb", out23)
        assert b"/DeviceCMYK" in q23 and b"/CalRGB" not in q23, (
            "WU-10-19: CalRGB alternate did not convert to DeviceCMYK"
        )
        print("PASS [23/23] WU-10-19: malformed ICCBased fails closed and CalRGB converts")

        for label, fn_obj in (
            ("ft20", b"<< /FunctionType 20 /Domain [0 1] /C0 [1 0 0] /C1 [0 0 1] /N 1 >>"),
            ("ft3-note", b"<< /FunctionType 3 /Note (/FunctionType 2) /Domain [0 1] /C0 [1 0 0] /C1 [0 0 1] /N 1 >>"),
        ):
            s24 = b"q /CS_FN cs 1 scn 0 0 100 100 re f Q\n"
            sep_fn = b"[/Separation /BadFn /DeviceRGB " + fn_obj + b"]"
            pdf24 = build_pdf([
                b"<< /Type /Catalog /Pages 2 0 R >>",
                b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
                b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] "
                b"/Resources << /ColorSpace << /CS_FN " + sep_fn
                + b" >> >> /Contents 4 0 R >>",
                stream_obj(s24),
            ])
            r24, _out24 = run_flatten(
                bin_path, tmp, f"wu_xp4_fntype_{label}", pdf24,
                extra_args=["--spot-policy", "preserve"],
            )
            assert r24.returncode != 0, (
                f"WU-XP4-09 {label}: non-Type2 inline tint transform was accepted"
            )
        print("PASS [24/26] WU-XP4-09: inline FunctionType substring fallback removed")

        lab_alt_25 = b"[/Lab << /WhitePoint [0.96422 1 0.82521] /Range [-128 127 -128 127] >>]"
        s25 = b"q /CS_OK cs 0.5 scn 0 0 100 100 re f Q\n"
        pdf25 = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] "
            b"/Resources << /ColorSpace << /CS_OK 5 0 R >> >> /Contents 4 0 R >>",
            stream_obj(s25),
            b"[/Separation /SpotOK /DeviceCMYK 6 0 R]",
            b"<< /FunctionType 2 /Domain [0 1] /C0 [0 0 0 0] /C1 [0 1 0 0] /N 1 >>",
            b"[/Separation /DeadSpot " + lab_alt_25 + b" 6 0 R]",
        ])
        r25, out25 = run_flatten(
            bin_path, tmp, "wu_xp4_orphan_lab", pdf25,
            extra_args=["--spot-policy", "preserve"],
        )
        assert r25.returncode == 0, f"WU-XP4-10 orphan Lab failed flatten: {r25.stderr}"
        q25 = to_qdf(tmp, "wu_xp4_orphan_lab", out25)
        assert b"DeadSpot" not in q25, "WU-XP4-10: orphan object remained in output"
        assert b"SpotOK" in q25, "WU-XP4-10: reachable spot missing from output"

        s25b = b"q /CS_DEAD cs 0.5 scn 0 0 100 100 re f Q\n"
        pdf25b = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] "
            b"/Resources << /ColorSpace << /CS_DEAD 7 0 R >> >> /Contents 4 0 R >>",
            stream_obj(s25b),
            b"[/Separation /SpotOK /DeviceCMYK 6 0 R]",
            b"<< /FunctionType 2 /Domain [0 1] /C0 [0 0 0 0] /C1 [0 1 0 0] /N 1 >>",
            b"[/Separation /DeadSpot " + lab_alt_25 + b" 6 0 R]",
        ])
        # Referenced Lab alternate is converted to DeviceCMYK by WU-10-19.
        pdf25b_obj = bytearray(pdf25b)
        # Rebuild with a proper 3-component Lab tint function.
        pdf25b = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] "
            b"/Resources << /ColorSpace << /CS_DEAD 7 0 R >> >> /Contents 4 0 R >>",
            stream_obj(s25b),
            b"[/Separation /SpotOK /DeviceCMYK 6 0 R]",
            b"<< /FunctionType 2 /Domain [0 1] /C0 [0 0 0 0] /C1 [0 1 0 0] /N 1 >>",
            b"[/Separation /DeadSpot " + lab_alt_25 + b" 8 0 R]",
            b"<< /FunctionType 2 /Domain [0 1] /C0 [50 0 0] /C1 [0 0 0] /N 1 >>",
        ])
        r25b, out25b = run_flatten(
            bin_path, tmp, "wu_xp4_referenced_lab", pdf25b,
            extra_args=["--spot-policy", "preserve"],
        )
        assert r25b.returncode == 0, f"WU-10-19 referenced Lab failed: {r25b.stderr!r}"
        q25b = to_qdf(tmp, "wu_xp4_referenced_lab", out25b)
        assert b"/Lab" not in q25b, "WU-10-19: referenced Lab alternate remained"
        print("PASS [25/26] WU-10-19: referenced Lab alternate converts to DeviceCMYK")

        s26 = b"q /CS_ESC cs 0.5 scn 0 0 100 100 re f Q\n"
        pdf26 = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] "
            b"/Resources << /ColorSpace << /CS_ESC 5 0 R >> >> /Contents 4 0 R >>",
            stream_obj(s26),
            b"[/Separation /SpotEsc /Device#43MYK 6 0 R]",
            b"<< /FunctionType 2 /Domain [0 1] /C0 [0 0 0 0] /C1 [0 1 0 0] /N 1 >>",
        ])
        r26, out26 = run_flatten(
            bin_path, tmp, "wu_xp4_escaped_cmyk", pdf26,
            extra_args=["--spot-policy", "preserve"],
        )
        assert r26.returncode == 0, f"WU-XP4-12 escaped DeviceCMYK failed: {r26.stderr}"
        q26 = to_qdf(tmp, "wu_xp4_escaped_cmyk", out26)
        assert b"SpotEsc" in q26, "WU-XP4-12: escaped DeviceCMYK spot was not preserved"

        s26b = b"q /CS_LABESC cs 0.5 scn 0 0 100 100 re f Q\n"
        pdf26b = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] "
            b"/Resources << /ColorSpace << /CS_LABESC 5 0 R >> >> /Contents 4 0 R >>",
            stream_obj(s26b),
            b"[/Separation /SpotLabEsc /#4Cab 6 0 R]",
            b"<< /FunctionType 2 /Domain [0 1] /C0 [50 0 0] /C1 [0 0 0] /N 1 >>",
        ])
        r26b, out26b = run_flatten(
            bin_path, tmp, "wu_xp4_escaped_lab", pdf26b,
            extra_args=["--spot-policy", "preserve"],
        )
        assert r26b.returncode == 0, f"WU-10-19 escaped Lab failed: {r26b.stderr!r}"
        q26b = to_qdf(tmp, "wu_xp4_escaped_lab", out26b)
        assert b"/DeviceCMYK" in q26b and b"/Lab" not in q26b, (
            "WU-10-19: escaped Lab alternate did not convert to DeviceCMYK"
        )
        print("PASS [26/26] WU-10-19: PDF name escapes decoded before color-space classification")

        # 27. WU-10-19: non-CMYK/Gray DeviceN alternates convert to exact CMYK.
        s27 = b"q /CS_DEV cs 0.5 scn 0 0 100 100 re f Q\n"
        for suffix, alt_token in (
            ("rgb", b"/DeviceRGB"),
            ("lab", b"[/Lab << /WhitePoint [0.96422 1 0.82521] >>]"),
        ):
            devicen_inline = (
                b"[/DeviceN [/SpotA] " + alt_token + b" 5 0 R]"
            )
            pdf27 = build_pdf([
                b"<< /Type /Catalog /Pages 2 0 R >>",
                b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
                b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] "
                b"/Resources << /ColorSpace << /CS_DEV " + devicen_inline
                + b" >> >> /Contents 4 0 R >>",
                stream_obj(s27),
                b"<< /FunctionType 2 /Domain [0 1] /C0 [0 0 0] /C1 [0 0 0] /N 1 >>",
            ])
            r27, out27 = run_flatten(
                bin_path, tmp, f"wu_xp5_devicen_{suffix}", pdf27,
                extra_args=["--spot-policy", "preserve"],
            )
            assert r27.returncode == 0, f"WU-10-19 {suffix} DeviceN alt failed: {r27.stderr!r}"
            q27 = to_qdf(tmp, f"wu_xp5_devicen_{suffix}", out27)
            assert b"/DeviceCMYK" in q27, (
                f"WU-10-19 {suffix}: DeviceN alternate did not convert"
            )
        print("PASS [27/42] WU-10-19: RGB/Lab DeviceN alternates convert to DeviceCMYK")

        # 28. WU-XP5-08: DeviceCMYK/DeviceGray DeviceN alternates remain valid.
        for suffix, alt_token, c0, c1 in (
            ("cmyk", b"/DeviceCMYK", b"[0 0 0 0]", b"[0 0 0 0]"),
            ("gray", b"/DeviceGray", b"[0]", b"[0]"),
        ):
            devicen_inline = (
                b"[/DeviceN [/SpotA] " + alt_token + b" 5 0 R]"
            )
            pdf28 = build_pdf([
                b"<< /Type /Catalog /Pages 2 0 R >>",
                b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
                b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] "
                b"/Resources << /ColorSpace << /CS_DEV " + devicen_inline
                + b" >> >> /Contents 4 0 R >>",
                stream_obj(s27),
                b"<< /FunctionType 2 /Domain [0 1] /C0 " + c0 + b" /C1 " + c1 + b" /N 1 >>",
            ])
            r28, out28 = run_flatten(
                bin_path, tmp, f"wu_xp5_devicen_ok_{suffix}", pdf28,
                extra_args=["--spot-policy", "preserve"],
            )
            assert r28.returncode == 0, (
                f"WU-XP5-08 {suffix}: valid DeviceN alternate failed: {r28.stderr}"
            )
            q28 = to_qdf(tmp, f"wu_xp5_devicen_ok_{suffix}", out28)
            assert_x1a_clean(f"wu_xp5_devicen_ok_{suffix}", q28)
        print("PASS [28/42] WU-XP5-08: DeviceCMYK/DeviceGray DeviceN alternates are accepted")

        # 29. WU-XP5-07: escaped /Separation header cannot bypass PDF/X-1a checks.
        s29 = b"q /CS_LABESC2 cs 0.5 scn 0 0 100 100 re f Q\n"
        pdf29 = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] "
            b"/Resources << /ColorSpace << /CS_LABESC2 5 0 R >> >> /Contents 4 0 R >>",
            stream_obj(s29),
            b"[/#53eparation /SpotEscLab /#4Cab 6 0 R]",
            b"<< /FunctionType 2 /Domain [0 1] /C0 [0 0 0 0] /C1 [0 0 0 0] /N 1 >>",
        ])
        # Rebuild with a 3-component Lab tint function for conversion.
        pdf29 = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] "
            b"/Resources << /ColorSpace << /CS_LABESC2 5 0 R >> >> /Contents 4 0 R >>",
            stream_obj(s29),
            b"[/#53eparation /SpotEscLab /#4Cab 6 0 R]",
            b"<< /FunctionType 2 /Domain [0 1] /C0 [50 0 0] /C1 [0 0 0] /N 1 >>",
        ])
        r29, out29 = run_flatten(
            bin_path, tmp, "wu_xp5_escaped_sep", pdf29,
            extra_args=["--spot-policy", "preserve"],
        )
        assert r29.returncode == 0, f"WU-10-19 escaped Separation Lab failed: {r29.stderr!r}"
        q29 = to_qdf(tmp, "wu_xp5_escaped_sep", out29)
        assert b"/DeviceCMYK" in q29 and b"/Lab" not in q29, (
            "WU-10-19: escaped Lab Separation did not convert"
        )
        print("PASS [29/42] WU-10-19: escaped Separation Lab converts to DeviceCMYK")

        # 30. Escaped /Indexed must use the token parser's end offset (not a
        #     literal d.find("/Indexed") rescan) so its Separation base is kept.
        s30 = b"q /CS_IDX cs 1 scn 0 0 50 50 re f Q\n"
        pdf30 = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] "
            b"/Resources << /ColorSpace << /CS_IDX [ /#49ndexed "
            b"[/Separation /SpotIdx /DeviceCMYK 5 0 R] 1 "
            b"<FF 00 00 00 00 FF 00 00> ] >> >> /Contents 4 0 R >>",
            stream_obj(s30),
            b"<< /FunctionType 2 /Domain [0 1] /C0 [0 0 0 0] /C1 [1 0 0 0] /N 1 >>",
        ])
        r30, out30 = run_flatten(
            bin_path, tmp, "wu_xp5_escaped_indexed", pdf30,
            extra_args=["--spot-policy", "preserve"],
        )
        assert r30.returncode == 0, (
            f"WU-XP5-07 indexed offset: flatten failed: {r30.stderr}"
        )
        q30 = to_qdf(tmp, "wu_xp5_escaped_indexed", out30)
        assert b"/CS_IDX cs" in q30 and b"/SpotIdx" in q30, (
            "escaped /Indexed base offset was misparsed (Separation base lost)"
        )
        print("PASS [30/42] WU-XP5-07 indexed offset: escaped /Indexed reports the true base offset")

        # 31. WU-P7-11: standalone forbidden color spaces and forbidden Indexed
        #     bases fail closed with explicit errors.
        s31 = b"q /CS_BAD cs 0.5 scn 0 0 100 100 re f Q\n"
        for name_suffix, cs_obj, expected in (
            ("standalone_icc", b"[/ICCBased 6 0 R]", "forbids standalone /ICCBased"),
            ("indexed_lab", b"[/Indexed [/Lab << /WhitePoint [1 1 1] >>] 255 <00000000>]", "forbids /Indexed base color space /Lab"),
        ):
            pdf31 = build_pdf([
                b"<< /Type /Catalog /Pages 2 0 R >>",
                b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
                b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] "
                b"/Resources << /ColorSpace << /CS_BAD 5 0 R >> >> /Contents 4 0 R >>",
                stream_obj(s31),
                cs_obj,
                b"<< /N 4 >>",
            ])
            r31, _out31 = run_flatten(
                bin_path, tmp, f"wu_p7_{name_suffix}", pdf31,
                extra_args=[],
            )
            assert r31.returncode != 0, (
                f"WU-P7-11 {name_suffix}: forbidden color space was accepted"
            )
            assert expected in r31.stderr, (
                f"WU-P7-11 {name_suffix}: error unclear: {r31.stderr!r}"
            )
        print("PASS [31/42] WU-P7-11: standalone forbidden spaces and forbidden Indexed bases fail closed")

        # 32. WU-P7-13: partial-raster re-emit restores overprint ExtGState for
        #     opaque vectors while rasterizing the dirty transparent XObject.
        rgb_img = zlib.compress(bytes([255, 0, 0] * 4))
        smask_img = zlib.compress(bytes([128] * 4))
        s32 = (
            b"/GSOP1 gs 0 0 0 1 k 20 20 60 60 re f\n"
            b"/GSOP0 gs 0 1 0 0 k 110 20 60 60 re f\n"
            b"0 0 0 1 k BT /F1 24 Tf 20 300 Td (KEEP) Tj ET\n"
            b"q 60 0 0 60 200 200 cm /Im1 Do Q\n"
        )
        pdf32 = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 400] "
            b"/Resources << /ExtGState << /GSOP1 5 0 R /GSOP0 6 0 R >> "
            b"/XObject << /Im1 7 0 R >> /Font << /F1 9 0 R >> >> /Contents 4 0 R >>",
            stream_obj(s32),
            b"<< /Type /ExtGState /op true /OP true /OPM 1 >>",
            b"<< /Type /ExtGState /op true /OP true /OPM 0 >>",
            stream_obj(rgb_img, b"/Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /SMask 8 0 R"),
            stream_obj(smask_img, b"/Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode"),
            b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
        ])
        r32, out32 = run_flatten(bin_path, tmp, "wu_p7_partial_raster_overprint", pdf32)
        assert r32.returncode == 0, f"WU-P7-13 partial raster failed: {r32.stderr}"
        q32 = to_qdf(tmp, "wu_p7_partial_raster_overprint", out32)
        assert_x1a_clean("wu_p7_partial_raster_overprint", q32)
        assert b"/PF_OP1 gs" in q32 and b"/PF_OP0 gs" in q32, (
            "WU-P7-13 partial-raster re-emit lost overprint gs operators"
        )
        assert b"/PF_OP1" in q32 and b"/PF_OP0" in q32, (
            "WU-P7-13 partial-raster resources missing overprint ExtGState entries"
        )
        assert b"/op true" in q32 and b"/OPM 1" in q32 and b"/OPM 0" in q32
        assert b"KEEP" in q32, "WU-P7-13 text run was dropped"
        print("PASS [32/42] WU-P7-13: partial-raster vector re-emit restores overprint ExtGState")

        # 33. WU-P7-16: PDF/X-1a identity keys, page boxes, OutputIntents and
        #     trailer /ID are preserved by flattening.
        s33 = b"0 0 0 1 k 20 20 100 100 re f\n"
        dummy_icc = bytearray(128)
        dummy_icc[36:40] = b"acsp"
        pdf33 = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R /OutputIntents [7 0 R] >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] "
            b"/TrimBox [10 10 190 190] /ArtBox [15 15 185 185] "
            b"/Resources << >> /Contents 4 0 R >>",
            stream_obj(s33),
            b"<< /Title (Preserve Me) /CreationDate (D:20260101000000Z) "
            b"/ModDate (D:20260102000000Z) /GTS_PDFXVersion (PDF/X-1:2001) "
            b"/GTS_PDFXConformance (PDF/X-1a:2001) >>",
            stream_obj(bytes(dummy_icc), b"/N 4"),
            b"<< /Type /OutputIntent /S /GTS_PDFX /DestOutputProfile 6 0 R >>",
        ], extra_trailer=b" /Info 5 0 R /ID [<00112233445566778899AABBCCDDEEFF> <FFEEDDCCBBAA99887766554433221100>]")
        r33, out33 = run_flatten(
            bin_path, tmp, "wu_p7_x1a_identity_preserve", pdf33,
            extra_args=["--icc", os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "icc", "ISOcoated_v2_eci.icc")],
        )
        assert r33.returncode == 0, f"WU-P7-16 identity flatten failed: {r33.stderr}"
        q33 = to_qdf(tmp, "wu_p7_x1a_identity_preserve", out33)
        for token in (
            b"/GTS_PDFXVersion", b"(PDF/X-1:2001)", b"/GTS_PDFXConformance",
            b"(PDF/X-1a:2001)", b"(Preserve Me)", b"/CreationDate", b"/ModDate",
            b"/OutputIntents", b"/DestOutputProfile", b"/TrimBox", b"/ArtBox",
        ):
            assert token in q33, f"WU-P7-16 identity token dropped: {token!r}"
        # libqpdf preserves the permanent first /ID half; the second changing
        # half is regenerated for the rewritten file (ISO 32000-1 §14.4).
        id_match = re.search(rb"/ID\s*\[\s*<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*\]", q33)
        assert id_match is not None, "WU-P7-16 trailer /ID missing"
        assert id_match.group(1).lower() == b"00112233445566778899aabbccddeeff", (
            "WU-P7-16 permanent /ID half was not preserved"
        )
        assert len(id_match.group(2)) == 32, "WU-P7-16 changing /ID half malformed"
        print("PASS [33/42] WU-P7-16: /Info, /OutputIntents, page boxes and trailer /ID preserved")

        # 34. ExtGState resource name collisions in partial-raster pages must not
        #     overwrite pre-existing /PF_OP0 or /PF_OP1 entries.
        s34 = (
            b"/GSOP1 gs 0 0 0 1 k 20 20 60 60 re f\n"
            b"/GSOP0 gs 0 1 0 0 k 110 20 60 60 re f\n"
            b"0 0 0 1 k BT /F1 24 Tf 20 300 Td (KEEP) Tj ET\n"
            b"q 60 0 0 60 200 200 cm /Im1 Do Q\n"
        )
        pdf34 = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 400] "
            b"/Resources << /ExtGState << /GSOP1 5 0 R /GSOP0 6 0 R "
            b"/PF_OP1 << /Type /ExtGState /op false /OP false /OPM 1 >> "
            b"/PF_OP0 << /Type /ExtGState /op false /OP false /OPM 0 >> >> "
            b"/XObject << /Im1 7 0 R >> /Font << /F1 9 0 R >> >> /Contents 4 0 R >>",
            stream_obj(s34),
            b"<< /Type /ExtGState /op true /OP true /OPM 1 >>",
            b"<< /Type /ExtGState /op true /OP true /OPM 0 >>",
            stream_obj(rgb_img, b"/Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /SMask 8 0 R"),
            stream_obj(smask_img, b"/Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode"),
            b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
        ])
        r34, out34 = run_flatten(bin_path, tmp, "wu_p7_extgstate_collision", pdf34)
        assert r34.returncode == 0, f"ExtGState collision flatten failed: {r34.stderr}"
        q34 = to_qdf(tmp, "wu_p7_extgstate_collision", out34)
        assert b"/PF_OP1_1 gs" in q34 and b"/PF_OP0_1 gs" in q34, (
            "partial-raster did not use collision-free ExtGState names"
        )
        assert b"/PF_OP1_1 <<" in q34 and b"/PF_OP0_1 <<" in q34
        assert b"/op false" in q34, "pre-existing ExtGState entry was overwritten"
        assert b"KEEP" in q34
        print("PASS [34/42] harden: pre-existing /PF_OP0//PF_OP1 entries are preserved via unique names")

        # 35. WU-P8-17: TextRun overprint is restored in partial-raster re-emit.
        s35 = (
            b"/GSOP1 gs 0 0 0 1 k BT /F1 24 Tf 20 300 Td (OVERPRINTTEXT) Tj ET\n"
            b"q 60 0 0 60 200 200 cm /Im1 Do Q\n"
        )
        pdf35 = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 400] "
            b"/Resources << /ExtGState << /GSOP1 5 0 R >> "
            b"/XObject << /Im1 6 0 R >> /Font << /F1 8 0 R >> >> /Contents 4 0 R >>",
            stream_obj(s35),
            b"<< /Type /ExtGState /op true /OP true /OPM 1 >>",
            stream_obj(rgb_img, b"/Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /SMask 7 0 R"),
            stream_obj(smask_img, b"/Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode"),
            b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
        ])
        r35, out35 = run_flatten(bin_path, tmp, "wu_p8_textrun_overprint", pdf35)
        assert r35.returncode == 0, f"WU-P8-17 text overprint flatten failed: {r35.stderr}"
        q35 = to_qdf(tmp, "wu_p8_textrun_overprint", out35)
        assert_x1a_clean("wu_p8_textrun_overprint", q35)
        assert b"/PF_OP1 gs" in q35 or b"/PF_OP0 gs" in q35, (
            "WU-P8-17 partial-raster text re-emit lost overprint gs operator"
        )
        assert b"OVERPRINTTEXT" in q35, "WU-P8-17 overprint text run was dropped"
        print("PASS [35/42] WU-P8-17: partial-raster TextRun overprint is restored")

        # 36. WU-P8-18: inline image BI..ID..EI color space validation.
        inline_rgb = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] "
            b"/Resources << >> /Contents 4 0 R >>",
            stream_obj(b"q BI /W 1 /H 1 /CS /RGB /BPC 8 ID \xff\x01\x02 EI Q\n"),
        ])
        r36_bad, _ = run_flatten(bin_path, tmp, "wu_p8_inline_rgb", inline_rgb)
        assert r36_bad.returncode != 0, "WU-P8-18 RGB inline image was accepted"
        assert "inline image" in r36_bad.stderr, (
            f"WU-P8-18 inline image error was unclear: {r36_bad.stderr!r}"
        )
        inline_cmyk = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] "
            b"/Resources << >> /Contents 4 0 R >>",
            stream_obj(b"q BI /W 1 /H 1 /CS /CMYK /BPC 8 ID \x01\x02\x03\x04 EI Q\n"),
        ])
        r36_ok, out36 = run_flatten(bin_path, tmp, "wu_p8_inline_cmyk", inline_cmyk)
        assert r36_ok.returncode == 0, (
            f"WU-P8-18 CMYK inline image failed: {r36_ok.stderr}"
        )
        to_qdf(tmp, "wu_p8_inline_cmyk", out36)
        print("PASS [36/42] WU-P8-18: inline image color spaces are validated")

        # 37. WU-P8-19: Indexed [/DeviceN ...] is classified as DeviceN, not RGB.
        s37 = b"q /CS_IDX cs 0.5 scn 10 10 50 50 re f Q\n"
        pdf37 = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] "
            b"/Resources << /ColorSpace << /CS_IDX [ /Indexed "
            b"[/DeviceN [/Cyan /SpotA] /DeviceCMYK 5 0 R "
            b"<< /Colorants << /SpotA 6 0 R >> "
            b"/Process << /ColorSpace /DeviceCMYK /Components [/Cyan] >> >>] "
            b"1 <0000FFFF> ] >> >> /Contents 4 0 R >>",
            stream_obj(s37),
            stream_obj(b"{ 4 1 roll pop pop pop 0 0 0 exch }",
                       b"/FunctionType 4 /Domain [0 1 0 1] /Range [0 1 0 1 0 1 0 1]"),
            b"[/Separation /SpotA /DeviceCMYK 7 0 R]",
            b"<< /FunctionType 2 /Domain [0 1] /C0 [0 0 0 0] /C1 [0 1 0.8 0] /N 1 >>",
        ])
        r37, out37 = run_flatten(
            bin_path, tmp, "wu_p8_indexed_devicen", pdf37,
            extra_args=["--spot-policy", "preserve"],
        )
        assert r37.returncode == 0, f"WU-P8-19 indexed DeviceN failed: {r37.stderr}"
        q37 = to_qdf(tmp, "wu_p8_indexed_devicen", out37)
        m37 = re.search(rb"%% Contents for page 1\n.*?stream\n(.*?)\nendstream", q37, re.S)
        assert m37 and b"/CS_IDX cs" in m37.group(1), (
            "WU-P8-19 Indexed DeviceN was misclassified as RGB and rasterized"
        )
        print("PASS [37/42] WU-P8-19: Indexed DeviceN is not misclassified as RGB")

        # 38. WU-P8-22: Form /Group /CS, PatternType 2 /ExtGState and /Annots /AP
        #     transparency are detected and routed to rasterization.
        def make_transparency_variant(kind: str) -> bytes:
            content = b"0 0 0 1 k 20 20 40 40 re f\n"
            if kind == "group_cs":
                page_extra = b"/Group << /S /Transparency /CS /DeviceRGB >>"
                resources = b"<< >>"
                extra = []
            elif kind == "pattern_extgstate":
                page_extra = b""
                resources = b"<< /Pattern << /P1 5 0 R >> /ExtGState << /GS1 6 0 R >> >>"
                extra = [
                    b"<< /Type /Pattern /PatternType 2 /ShadingType 2 /ColorSpace /DeviceCMYK /Coords [0 0 10 10] /ExtGState 6 0 R >>",
                    b"<< /Type /ExtGState /ca 0.5 >>",
                ]
            else:
                page_extra = b"/Annots [5 0 R]"
                resources = b"<< >>"
                extra = [
                    b"<< /Type /Annot /Subtype /Widget /Rect [0 0 20 20] /AP << /N 6 0 R >> >>",
                    stream_obj(b"q 0 0 0 1 k 0 0 10 10 re f Q",
                               b"/Type /XObject /Subtype /Form /BBox [0 0 20 20] /Group << /S /Transparency /I true >>"),
                ]
            return build_pdf([
                b"<< /Type /Catalog /Pages 2 0 R >>",
                b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
                b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] " + page_extra +
                b" /Resources " + resources + b" /Contents 4 0 R >>",
                stream_obj(content),
            ] + extra)

        for variant in ("group_cs", "pattern_extgstate", "annot_ap"):
            name38 = f"wu_p8_transp_{variant}"
            r38, out38 = run_flatten(
                bin_path, tmp, name38, make_transparency_variant(variant),
            )
            assert r38.returncode == 0, f"WU-P8-22 {variant} failed: {r38.stderr}"
            q38 = to_qdf(tmp, name38, out38)
            assert_x1a_clean(name38, q38)
            m38 = re.search(rb"%% Contents for page 1\n.*?stream\n(.*?)\nendstream", q38, re.S)
            assert m38 and b" Do" in m38.group(1), (
                f"WU-P8-22 {variant}: transparent page did not route to rasterization"
            )
        print("PASS [38/42] WU-P8-22: annotation AP / Pattern ExtGState / Group CS transparency detected")

        # 39. WU-P8-26: non-nchannel DeviceN vector emission uses the resource
        #     key (`/CS_SPOT cs`), never the raw ink name.
        s39 = b"/GS1 gs /CS_SPOT cs 0.5 scn 10 10 40 40 re f\n"
        pdf39 = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] "
            b"/Resources << /ExtGState << /GS1 5 0 R >> "
            b"/ColorSpace << /CS_SPOT 6 0 R >> >> /Contents 4 0 R >>",
            stream_obj(s39),
            b"<< /Type /ExtGState /ca 0.5 >>",
            b"[/Separation /PANTONE#20185#20C /DeviceCMYK 7 0 R]",
            b"<< /FunctionType 2 /Domain [0 1] /C0 [0 0 0 0] /C1 [0 1 0.8 0] /N 1 >>",
        ])
        r39, out39 = run_flatten(
            bin_path, tmp, "wu_p8_non_nchannel_resource_key", pdf39,
            extra_args=["--spot-policy", "preserve"],
        )
        assert r39.returncode == 0, f"WU-P8-26 non-nchannel spot failed: {r39.stderr}"
        q39 = to_qdf(tmp, "wu_p8_non_nchannel_resource_key", out39)
        m39 = re.search(rb"%% Contents for page 1\n.*?stream\n(.*?)\nendstream", q39, re.S)
        assert m39, "WU-P8-26 missing page content"
        assert b"/CS_SPOT cs" in m39.group(1), (
            "WU-P8-26 non-nchannel DeviceN did not use /CS_SPOT resource key"
        )
        assert b"PANTONE" not in m39.group(1), (
            "WU-P8-26 non-nchannel DeviceN leaked the raw ink name into content"
        )
        print("PASS [39/42] WU-P8-26: non-nchannel DeviceN uses resource key")

        # 40. WU-P8.1-05 / WU-P8.2-04 / WU-P8.2-06: Tr 2/5 fill/stroke
        #     overprint, stroke colour, line width and emitted resource
        #     object must survive partial-raster text re-emission.
        s40 = (
            b"q /GS1 gs 0 0 0 1 k 1.5 w 0 1 0 0 K BT /F1 24 Tf 20 300 Td 2 Tr (TR2) Tj ET Q\n"
            b"q /GS1 gs 0 0 0 1 k 1.5 w 0 1 0 0 K BT /F1 24 Tf 20 200 Td 5 Tr (TR5) Tj ET Q\n"
            b"q 60 0 0 60 300 300 cm /Im1 Do Q\n"
        )
        pdf40 = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 400] "
            b"/Resources << /ExtGState << /GS1 5 0 R >> /XObject << /Im1 6 0 R >> "
            b"/Font << /F1 8 0 R >> >> /Contents 4 0 R >>",
            stream_obj(s40),
            b"<< /Type /ExtGState /op false /OP true /OPM 1 >>",
            stream_obj(rgb_img, b"/Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /SMask 7 0 R"),
            stream_obj(smask_img, b"/Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode"),
            b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
        ])
        r40, out40 = run_flatten(bin_path, tmp, "wu_p81_tr_overprint", pdf40)
        assert r40.returncode == 0, f"WU-P8.1-05 Tr overprint failed: {r40.stderr}"
        q40 = to_qdf(tmp, "wu_p81_tr_overprint", out40)
        assert_x1a_clean("wu_p81_tr_overprint", q40)
        m40 = re.search(rb"%% Contents for page 1\n.*?stream\n(.*?)\nendstream", q40, re.S)
        assert m40, "WU-P8.1-05 missing page content"
        c40 = m40.group(1)
        m_tr2 = re.search(
            rb"q /([A-Za-z0-9_]+) gs[^\n]*2 Tr[^\n]*\(TR2\) Tj", c40
        )
        m_tr5 = re.search(
            rb"q /([A-Za-z0-9_]+) gs[^\n]*5 Tr[^\n]*\(TR5\) Tj", c40
        )
        assert m_tr2, f"WU-P8.1-05/P8.2-04 Tr 2 gs/Tr lost: {c40!r}"
        assert m_tr5, f"WU-P8.1-05/P8.2-04 Tr 5 gs/Tr lost: {c40!r}"
        for tr_num, tr_text in ((b"2", b"TR2"), (b"5", b"TR5")):
            assert re.search(
                rb"q /\S+ gs 0 0 0 1 k 1\.5 w 0 1 0 0 K[^\n]*"
                + tr_num
                + rb" Tr[^\n]*\("
                + tr_text
                + rb"\) Tj",
                c40,
            ), f"WU-P8.2-04 Tr {tr_num.decode()} stroke width/colour lost: {c40!r}"

        def extract_pdf_dict_at(data: bytes, start: int) -> bytes:
            assert data[start : start + 2] == b"<<", "expected PDF dictionary"
            depth = 0
            i = start
            while i + 1 < len(data):
                pair = data[i : i + 2]
                if pair == b"<<":
                    depth += 1
                    i += 2
                    continue
                if pair == b">>":
                    depth -= 1
                    i += 2
                    if depth == 0:
                        return data[start:i]
                    continue
                i += 1
            raise AssertionError("unbalanced PDF dictionary")

        def object_body(qdf: bytes, oid: int) -> bytes:
            mo = re.search(
                rb"(?ms)^" + str(oid).encode() + rb" 0 obj\n(.*?)\nendobj\n", qdf
            )
            assert mo, f"WU-P8.2-06 missing QDF object {oid}"
            return mo.group(1)

        page_body = None
        for mo in re.finditer(rb"(?ms)^(\d+) 0 obj\n(.*?)\nendobj\n", q40):
            if re.search(rb"/Type\s*/Page(?![A-Za-z])", mo.group(2)):
                page_body = mo.group(2)
                break
        assert page_body is not None, "WU-P8.2-06 missing page object"

        res_match = re.search(rb"/Resources\s+(<<|\d+\s+0\s+R)", page_body)
        assert res_match, "WU-P8.2-06 missing page /Resources"
        if res_match.group(1) == b"<<":
            res_body = extract_pdf_dict_at(page_body, res_match.start(1))
        else:
            res_body = object_body(q40, int(res_match.group(1).split()[0]))

        eg_match = re.search(rb"/ExtGState\s+(<<|\d+\s+0\s+R)", res_body)
        assert eg_match, "WU-P8.2-06 missing page /ExtGState"
        if eg_match.group(1) == b"<<":
            ext_body = extract_pdf_dict_at(res_body, eg_match.start(1))
        else:
            ext_body = object_body(q40, int(eg_match.group(1).split()[0]))

        for label, gs_name in ((b"TR2", m_tr2.group(1)), (b"TR5", m_tr5.group(1))):
            entry = re.search(
                rb"/" + re.escape(gs_name) + rb"(?![A-Za-z0-9_])\s+(<<|\d+\s+0\s+R)",
                ext_body,
            )
            assert entry, (
                f"WU-P8.2-06 {label.decode()} gs /{gs_name.decode()} "
                f"not found in page /Resources /ExtGState: {ext_body!r}"
            )
            if entry.group(1) == b"<<":
                gs_body = extract_pdf_dict_at(ext_body, entry.start(1))
            else:
                gs_body = object_body(q40, int(entry.group(1).split()[0]))
            assert (
                b"/op false" in gs_body
                and b"/OP true" in gs_body
                and b"/OPM 1" in gs_body
            ), (
                f"WU-P8.2-06 gs /{gs_name.decode()} did not preserve "
                f"/op false /OP true /OPM 1: {gs_body!r}"
            )
        print(
            "PASS [40/42] WU-P8.1-05/P8.2-04/P8.2-06: Tr 2/5 overprint, "
            "stroke colour/width and resource object verified"
        )

        # 41. WU-P8.1-03: malformed annotation /AP dictionaries fail safely
        #     without unsigned underflow/OOB in inspect_ap_value.
        for tag, broken_ap in (
            ("unclosed", b"<< /N <<"),
            ("tiny", b"<< /N <<> >>"),
        ):
            pdf41 = build_pdf([
                b"<< /Type /Catalog /Pages 2 0 R >>",
                b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
                b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] "
                b"/Annots [5 0 R] /Resources << >> /Contents 4 0 R >>",
                stream_obj(b"0 0 0 1 k 20 20 40 40 re f\n"),
                b"<< /Type /Annot /Subtype /Widget /Rect [0 0 20 20] /AP " + broken_ap + b" >>",
            ])
            name41 = f"wu_p81_broken_ap_{tag}"
            r41, out41 = run_flatten(bin_path, tmp, name41, pdf41)
            assert r41.returncode == 0, (
                f"WU-P8.1-03 broken AP {tag} failed: {r41.stderr}"
            )
            to_qdf(tmp, name41, out41)
        print("PASS [41/42] WU-P8.1-03: malformed annotation AP dictionaries are handled safely")

        # 42. DEF-9.2-01: multi-page PDF page 2 full solid spot + SMask
        #     rasterization must preserve the spot plate after single-page
        #     extraction (no Ghostscript tiffsep page-range flags).
        s42_p1 = b"0 0 0 1 k 10 10 180 180 re f\n"
        s42_p2 = (
            b"q /CS1 cs 1 scn 0 0 200 200 re f Q\n"
            b"q 60 0 0 60 70 70 cm /Im1 Do Q\n"
        )
        pdf42 = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 /MediaBox [0 0 200 200] >>",
            b"<< /Type /Page /Parent 2 0 R /Resources << >> /Contents 5 0 R >>",
            b"<< /Type /Page /Parent 2 0 R /Resources << /XObject << /Im1 7 0 R >> "
            b"/ColorSpace << /CS1 9 0 R >> >> /Contents 6 0 R >>",
            stream_obj(s42_p1),
            stream_obj(s42_p2),
            stream_obj(rgb_img, b"/Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /SMask 8 0 R"),
            stream_obj(smask_img, b"/Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode"),
            b"[/Separation /PANTONE#20185#20C /DeviceCMYK 10 0 R]",
            b"<< /FunctionType 2 /Domain [0 1] /C0 [0 0 0 0] /C1 [0 1 0.8 0] /N 1 >>",
        ])
        r42, out42 = run_flatten(
            bin_path, tmp, "p92_multipage_solid_spot", pdf42,
            extra_args=["--spot-policy", "preserve"],
        )
        assert r42.returncode == 0, f"DEF-9.2-01 multi-page spot flatten failed: {r42.stderr}"
        q42 = to_qdf(tmp, "p92_multipage_solid_spot", out42)
        assert_x1a_clean("p92_multipage_solid_spot", q42)
        assert b"/DeviceN" in q42 and b"/PANTONE#20185#20C" in q42, (
            "DEF-9.2-01: page 2 solid spot disappeared from DeviceN output"
        )
        tif_pattern = os.path.join(tmp, "p92_page-%d.tif")
        r42_tif = subprocess.run(
            ["gs", "-q", "-dNOPAUSE", "-dBATCH", "-sDEVICE=tiff32nc", "-r72",
             f"-sOutputFile={tif_pattern}", out42],
            capture_output=True, text=True,
        )
        assert r42_tif.returncode == 0, f"DEF-9.2-01 tiff32nc failed: {r42_tif.stderr}"
        page2 = Image.open(os.path.join(tmp, "p92_page-2.tif"))
        page2_px = list(page2.getpixel((20, 20)))
        assert (page2_px[1] > 180 and page2_px[2] > 140 and page2_px[0] < 30), (
            f"DEF-9.2-01: page 2 solid spot wrong CMYK: {page2_px}"
        )
        sep42_dir = os.path.join(tmp, "p92_sep")
        os.makedirs(sep42_dir, exist_ok=True)
        r42_sep = subprocess.run(
            ["gs", "-q", "-dNOPAUSE", "-dBATCH", "-sDEVICE=tiffsep", "-r72",
             f"-sOutputFile={os.path.join(sep42_dir, 'out-%d.tif')}", out42],
            capture_output=True, text=True,
        )
        assert r42_sep.returncode == 0, f"DEF-9.2-01 tiffsep failed: {r42_sep.stderr}"
        sep42_files = sorted(os.listdir(sep42_dir))
        spot42 = [f for f in sep42_files if f.startswith("out-2(") and "PANTONE 185 C" in f]
        assert spot42, f"DEF-9.2-01: page 2 PANTONE plate missing: {sep42_files}"
        plate42 = Image.open(os.path.join(sep42_dir, spot42[0])).convert("L")
        extrema42 = plate42.getextrema()
        assert extrema42 != (255, 255) and extrema42[0] < 64, (
            f"DEF-9.2-01: page 2 spot plate is blank: extrema={extrema42}"
        )
        print(
            "PASS [42/42] DEF-9.2-01: multi-page page 2 solid spot preserved "
            f"(px={page2_px}, plate_extrema={extrema42})"
        )

        # 43. WU-10.1-07/08 (DEF-10.1-C1/C2): convert-to-process must rasterize
        #     opaque spot Shading and leave no /Separation or spot name behind.
        pdf43 = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] "
            b"/Resources << /Shading << /Sh1 5 0 R >> >> /Contents 4 0 R >>",
            stream_obj(b"/Sh1 sh"),
            b"<< /ShadingType 2 /ColorSpace [/Separation /SpotSh /DeviceCMYK 6 0 R] "
            b"/Coords [0 0 200 200] /Function 7 0 R >>",
            b"<< /FunctionType 2 /Domain [0 1] /C0 [0 0 0 0] /C1 [0 1 0.8 0] /N 1 >>",
            b"<< /FunctionType 2 /Domain [0 1] /C0 [0 0 0 0] /C1 [1 0 0 0] /N 1 >>",
        ])
        r43, out43 = run_flatten(
            bin_path, tmp, "p101_shading_spot_convert", pdf43,
            extra_args=["--spot-policy", "convert-to-process"],
        )
        assert r43.returncode == 0, f"WU-10.1-07 Shading spot flatten failed: {r43.stderr}"
        q43 = to_qdf(tmp, "p101_shading_spot_convert", out43)
        assert b"/Separation" not in q43 and b"SpotSh" not in q43, (
            "WU-10.1-07: Shading spot remained after convert-to-process"
        )
        assert_x1a_clean("p101_shading_spot_convert", q43)
        print("PASS [43/46] WU-10.1-07: spot Shading convert-to-process rasterized cleanly")

        # 44. WU-10.1-08: /Indexed wrapping a /Separation resource entry.
        pdf44 = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] "
            b"/Resources << /ColorSpace << /CS1 [/Indexed [/Separation /SpotIdx /DeviceCMYK 5 0 R] 1 <00FF>] >> >> "
            b"/Contents 4 0 R >>",
            stream_obj(b"/CS1 cs 0 scn 20 20 60 60 re f"),
            b"<< /FunctionType 2 /Domain [0 1] /C0 [0 0 0 0] /C1 [0 1 0.8 0] /N 1 >>",
        ])
        r44, out44 = run_flatten(
            bin_path, tmp, "p101_indexed_spot_convert", pdf44,
            extra_args=["--spot-policy", "convert-to-process"],
        )
        assert r44.returncode == 0, f"WU-10.1-08 Indexed spot flatten failed: {r44.stderr}"
        q44 = to_qdf(tmp, "p101_indexed_spot_convert", out44)
        assert b"/Separation" not in q44 and b"SpotIdx" not in q44, (
            "WU-10.1-08: /Indexed-wrapped spot remained after convert-to-process"
        )
        assert_x1a_clean("p101_indexed_spot_convert", q44)
        print("PASS [44/46] WU-10.1-08: /Indexed-wrapped spot removed under convert-to-process")

        # 45. WU-10.1-08: /Pattern wrapping a /Separation resource entry.
        pdf45 = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] "
            b"/Resources << /ColorSpace << /CS1 [/Pattern [/Separation /SpotPat /DeviceCMYK 5 0 R]] >> >> "
            b"/Contents 4 0 R >>",
            stream_obj(b"/CS1 cs 0.5 scn 20 20 60 60 re f"),
            b"<< /FunctionType 2 /Domain [0 1] /C0 [0 0 0 0] /C1 [0 1 0.8 0] /N 1 >>",
        ])
        r45, out45 = run_flatten(
            bin_path, tmp, "p101_pattern_spot_convert", pdf45,
            extra_args=["--spot-policy", "convert-to-process"],
        )
        assert r45.returncode == 0, f"WU-10.1-08 Pattern spot flatten failed: {r45.stderr}"
        q45 = to_qdf(tmp, "p101_pattern_spot_convert", out45)
        assert b"/Separation" not in q45 and b"SpotPat" not in q45, (
            "WU-10.1-08: /Pattern-wrapped spot remained after convert-to-process"
        )
        assert_x1a_clean("p101_pattern_spot_convert", q45)
        print("PASS [45/46] WU-10.1-08: /Pattern-wrapped spot removed under convert-to-process")

        # 46. WU-10.1-12 (DEF-10.1-M4): preserve-mode non-separable blend spot
        #     object is locally N-channel rasterized while disjoint opaque spot
        #     stays vector; both spot names remain in the output.
        s46 = (
            b"q /CS1 cs 1 scn 20 20 60 60 re f Q\n"
            b"q /GS2 gs /CS2 cs 1 scn 120 20 60 60 re f Q\n"
        )
        pdf46 = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] "
            b"/Resources << /ColorSpace << /CS1 5 0 R /CS2 6 0 R >> "
            b"/ExtGState << /GS2 7 0 R >> >> /Contents 4 0 R >>",
            stream_obj(s46),
            b"[/Separation /PANTONE#20185#20C /DeviceCMYK 8 0 R]",
            b"[/Separation /PANTONE#20300#20C /DeviceCMYK 9 0 R]",
            b"<< /Type /ExtGState /BM /Hue >>",
            b"<< /FunctionType 2 /Domain [0 1] /C0 [0 0 0 0] /C1 [0 1 0.8 0] /N 1 >>",
            b"<< /FunctionType 2 /Domain [0 1] /C0 [0 0 0 0] /C1 [1 0 0 0] /N 1 >>",
        ])
        r46, out46 = run_flatten(
            bin_path, tmp, "p101_preserve_nonsep_spot", pdf46,
            extra_args=["--spot-policy", "preserve"],
        )
        assert r46.returncode == 0, f"WU-10.1-12 nonsep preserve flatten failed: {r46.stderr}"
        q46 = to_qdf(tmp, "p101_preserve_nonsep_spot", out46)
        assert b"/PANTONE#20185#20C" in q46 and b"/PANTONE#20300#20C" in q46, (
            "WU-10.1-12: one or both spot plates were downgraded under preserve"
        )
        assert b"/DeviceN" in q46 and b"/Separation" in q46, (
            "WU-10.1-12: expected local N-channel raster + vector spot preservation"
        )
        print("PASS [46/46] WU-10.1-12: preserve-mode non-separable spot locally isolated")

        # 47. WU-11-13 (D11-01): Form XObject + /SMask group carrying a spot
        #     colour must preserve spot plates under preserve policy.
        s47_page = b"q 1 0 0 1 0 0 cm /Fm1 Do Q\n"
        s47_form = b"q /GS1 gs /CS1 cs 1 scn 0 0 100 100 re f Q\n"
        s47_mask = b"q /CS1 cs 1 scn 0 0 100 100 re f Q\n"
        pdf47 = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] "
            b"/Resources << /XObject << /Fm1 5 0 R >> /ExtGState << /GS1 7 0 R >> >> "
            b"/Contents 4 0 R >>",
            stream_obj(s47_page),
            stream_obj(s47_form, b"/Type /XObject /Subtype /Form /BBox [0 0 100 100] "
                       b"/Resources << /ColorSpace << /CS1 8 0 R >> /ExtGState << /GS1 7 0 R >> >>"),
            stream_obj(s47_mask, b"/Type /XObject /Subtype /Form /BBox [0 0 100 100] "
                       b"/Group << /S /Transparency /CS /DeviceGray >> "
                       b"/Resources << /ColorSpace << /CS1 8 0 R >> >>"),
            b"<< /Type /ExtGState /ca 0.5 /SMask << /S /Alpha /G 6 0 R >> >>",
            b"[/Separation /PANTONE#20185#20C /DeviceCMYK 9 0 R]",
            b"<< /FunctionType 2 /Domain [0 1] /C0 [0 0 0 0] /C1 [0 1 0.8 0] /N 1 >>",
        ])
        r47, out47 = run_flatten(
            bin_path, tmp, "p11_form_smask_spot", pdf47,
            extra_args=["--spot-policy", "preserve"],
        )
        assert r47.returncode == 0, f"WU-11-13 Form/SMask spot failed: {r47.stderr}"
        q47 = to_qdf(tmp, "p11_form_smask_spot", out47)
        assert (b"/Separation" in q47 or b"/DeviceN" in q47) and b"PANTONE#20185#20C" in q47, (
            "WU-11-13: Form/SMask spot plate disappeared (silent CMYK fallback)"
        )
        print("PASS [47/58] WU-11-13: Form/SMask nested spot preserved")

        # 48. WU-11-13: PaintType 1 Tiling Pattern spot + transparency preserve.
        s48_page = b"q /GS1 gs /Pattern cs /P1 scn 0 0 200 200 re f Q\n"
        s48_pat = b"q /CS1 cs 1 scn 0 0 20 20 re f Q\n"
        pdf48 = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] "
            b"/Resources << /Pattern << /P1 5 0 R >> /ExtGState << /GS1 7 0 R >> >> "
            b"/Contents 4 0 R >>",
            stream_obj(s48_page),
            stream_obj(s48_pat, b"/Type /Pattern /PatternType 1 /PaintType 1 /TilingType 1 "
                       b"/BBox [0 0 20 20] /XStep 20 /YStep 20 "
                       b"/Resources << /ColorSpace << /CS1 6 0 R >> >>"),
            b"[/Separation /PANTONE#20185#20C /DeviceCMYK 8 0 R]",
            b"<< /Type /ExtGState /ca 0.5 >>",
            b"<< /FunctionType 2 /Domain [0 1] /C0 [0 0 0 0] /C1 [0 1 0.8 0] /N 1 >>",
        ])
        r48, out48 = run_flatten(
            bin_path, tmp, "p11_pattern_pt1_spot", pdf48,
            extra_args=["--spot-policy", "preserve"],
        )
        assert r48.returncode == 0, f"WU-11-13 PaintType 1 pattern failed: {r48.stderr}"
        q48 = to_qdf(tmp, "p11_pattern_pt1_spot", out48)
        assert (b"/Separation" in q48 or b"/DeviceN" in q48) and b"PANTONE#20185#20C" in q48, (
            "WU-11-13: PaintType 1 tiling pattern spot disappeared"
        )
        print("PASS [48/58] WU-11-13: PaintType 1 tiling pattern spot preserved")

        # 49. WU-11-13 (D11-09): PaintType 2 uncolored tiling pattern with
        #     /Pattern [/Separation] base must preserve pattern geometry + spot.
        s49_page = b"q /GS1 gs /CS1 cs 1 /P1 scn 0 0 200 200 re f Q\n"
        s49_pat = b"q 0 0 20 20 re f Q\n"
        pdf49 = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] "
            b"/Resources << /Pattern << /P1 5 0 R >> "
            b"/ColorSpace << /CS1 [/Pattern [/Separation /PANTONE#20185#20C /DeviceCMYK 6 0 R]] >> "
            b"/ExtGState << /GS1 7 0 R >> >> /Contents 4 0 R >>",
            stream_obj(s49_page),
            stream_obj(s49_pat, b"/Type /Pattern /PatternType 1 /PaintType 2 /TilingType 1 "
                       b"/BBox [0 0 20 20] /XStep 20 /YStep 20 /Resources << >>"),
            b"<< /FunctionType 2 /Domain [0 1] /C0 [0 0 0 0] /C1 [0 1 0.8 0] /N 1 >>",
            b"<< /Type /ExtGState /ca 0.5 >>",
        ])
        r49, out49 = run_flatten(
            bin_path, tmp, "p11_pattern_pt2_spot", pdf49,
            extra_args=["--spot-policy", "preserve"],
        )
        assert r49.returncode == 0, f"WU-11-13 PaintType 2 pattern failed: {r49.stderr}"
        q49 = to_qdf(tmp, "p11_pattern_pt2_spot", out49)
        assert (b"/Separation" in q49 or b"/DeviceN" in q49) and b"PANTONE#20185#20C" in q49, (
            "WU-11-13: PaintType 2 pattern spot was flattened to CMYK"
        )
        print("PASS [49/58] WU-11-13: PaintType 2 pattern spot preserved")

        # 50-54. WU-11-14: forbidden /Filter validation (indirect, escaped value,
        # escaped key, LZW, page content stream escaped key) must fail closed.
        def make_filter_pdf(filter_dict: bytes, content_extra: bytes = b"") -> bytes:
            return build_pdf([
                b"<< /Type /Catalog /Pages 2 0 R >>",
                b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
                b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] "
                b"/Resources << /XObject << /Im1 5 0 R >> >> /Contents 4 0 R >>",
                stream_obj(b"q 1 0 0 1 0 0 cm /Im1 Do Q\n", content_extra),
                stream_obj(b"not-real-image-data", b"/Type /XObject /Subtype /Image /Width 1 /Height 1 "
                           b"/ColorSpace /DeviceRGB /BitsPerComponent 8 " + filter_dict),
                b"/JPXDecode",
            ])
        filter_cases = [
            ("indirect", b"/Filter 6 0 R"),
            ("escaped-value", b"/Filter /JPX#44ecode"),
            ("escaped-key", b"/F#69lter /JPXDecode"),
            ("lzw", b"/Filter /LZWDecode"),
        ]
        for idx, (tag, fdict) in enumerate(filter_cases, start=50):
            pdff = make_filter_pdf(fdict)
            rf, _ = run_flatten(bin_path, tmp, f"p11_filter_{tag}", pdff)
            assert rf.returncode != 0, (
                f"WU-11-14: forbidden filter case {tag} unexpectedly succeeded"
            )
        pdf58 = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] "
            b"/Resources << >> /Contents 4 0 R >>",
            stream_obj(b"q Q\n", b"/F#69lter /JPXDecode"),
        ])
        rf58, _ = run_flatten(bin_path, tmp, "p11_filter_page_content_escaped", pdf58)
        assert rf58.returncode != 0, "WU-11-14: escaped key on page content stream succeeded"
        print("PASS [50-54/58] WU-11-14: forbidden stream filter variants fail closed")

        # 55. WU-11-15: 1 Tr spot stroke + alpha + preserve must not use 7 Tr
        #     clip-fill plane-map replacement and must preserve spot coverage.
        s55 = (
            b"q 0 0 0 1 k 10 10 180 180 re f Q\n"
            b"q /GS1 gs /CS1 CS 3 w BT /F1 24 Tf 1 Tr 20 80 Td (STR) Tj ET Q\n"
        )
        pdf55 = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] "
            b"/Resources << /ColorSpace << /CS1 5 0 R >> /ExtGState << /GS1 6 0 R >> "
            b"/Font << /F1 7 0 R >> >> /Contents 4 0 R >>",
            stream_obj(s55),
            b"[/Separation /PANTONE#20185#20C /DeviceCMYK 8 0 R]",
            b"<< /Type /ExtGState /ca 0.5 /CA 0.5 >>",
            b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
            b"<< /FunctionType 2 /Domain [0 1] /C0 [0 0 0 0] /C1 [0 1 0.8 0] /N 1 >>",
        ])
        r55, out55 = run_flatten(
            bin_path, tmp, "p11_text_tr1_spot", pdf55,
            extra_args=["--spot-policy", "preserve"],
        )
        assert r55.returncode == 0, f"WU-11-15 Tr1 spot text failed: {r55.stderr}"
        q55 = to_qdf(tmp, "p11_text_tr1_spot", out55)
        assert b"7 Tr" not in q55, "WU-11-15: 1 Tr spot stroke was replaced by 7 Tr fill clip"
        assert (b"/Separation" in q55 or b"/DeviceN" in q55) and b"PANTONE#20185#20C" in q55, (
            "WU-11-15: 1 Tr spot stroke spot plate disappeared"
        )
        print("PASS [55/58] WU-11-15: 1 Tr spot stroke preserved without 7 Tr replacement")

        # 56. WU-11-15: 2 Tr stroke+fill overprint + alpha must preserve ink.
        s56 = (
            b"q 0 0 0 1 k 10 10 180 100 re f Q\n"
            b"q /GS1 gs /GS2 gs BT /F1 24 Tf 2 Tr 2 w 0 1 0 0 k 0 1 1 0 K "
            b"20 80 Td (OV) Tj ET Q\n"
        )
        pdf56 = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] "
            b"/Resources << /ExtGState << /GS1 5 0 R /GS2 6 0 R >> "
            b"/Font << /F1 7 0 R >> >> /Contents 4 0 R >>",
            stream_obj(s56),
            b"<< /Type /ExtGState /ca 0.5 /CA 0.5 >>",
            b"<< /Type /ExtGState /op true /OP true /OPM 1 >>",
            b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
        ])
        r56, out56 = run_flatten(
            bin_path, tmp, "p11_text_tr2_overprint", pdf56,
            extra_args=["--spot-policy", "preserve"],
        )
        assert r56.returncode == 0, f"WU-11-15 Tr2 overprint failed: {r56.stderr}"
        q56 = to_qdf(tmp, "p11_text_tr2_overprint", out56)
        assert b"7 Tr" not in q56, "WU-11-15: 2 Tr text was replaced by 7 Tr fill clip"
        in56 = os.path.join(tmp, "p11_text_tr2_overprint.in.pdf")
        tif56_in = os.path.join(tmp, "p11_text_tr2_overprint_in.tif")
        tif56_out = os.path.join(tmp, "p11_text_tr2_overprint_out.tif")
        for src, dst in ((in56, tif56_in), (out56, tif56_out)):
            subprocess.run(
                ["gs", "-q", "-dNOPAUSE", "-dBATCH", "-sDEVICE=tiff32nc", "-r72",
                 f"-sOutputFile={dst}", src],
                check=True,
            )
        im_in = Image.open(tif56_in)
        im_out = Image.open(tif56_out)
        in_m, in_y = max(im_in.getdata(band=1)), max(im_in.getdata(band=2))
        out_m, out_y = max(im_out.getdata(band=1)), max(im_out.getdata(band=2))
        assert in_m > 0, (
            f"WU-11-15: input fixture has no Magenta coverage (M={in_m}, Y={in_y})"
        )
        if in_m > 0:
            assert out_m > 0, (
                f"WU-11-15: 2 Tr stroke overprint lost Magenta ink (input M={in_m} -> output M={out_m})"
            )
        if in_y > 0:
            assert out_y > 0, (
                f"WU-11-15: 2 Tr stroke overprint lost Yellow ink (input Y={in_y} -> output Y={out_y})"
            )
        print("PASS [56/60] WU-11-15: 2 Tr stroke overprint ink preserved")

        # 57. WU-11-16: escaped /Sep#61ration is detected by DocumentContainsSpotColor
        #     and converted to process without leaving a spot.
        s57 = b"q /CS1 cs 1 scn 20 20 60 60 re f Q\n"
        pdf57 = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] "
            b"/Resources << /ColorSpace << /CS1 5 0 R >> >> /Contents 4 0 R >>",
            stream_obj(s57),
            b"[/Sep#61ration /SpotEsc /DeviceCMYK 6 0 R]",
            b"<< /FunctionType 2 /Domain [0 1] /C0 [0 0 0 0] /C1 [0 1 0.8 0] /N 1 >>",
        ])
        r57, out57 = run_flatten(
            bin_path, tmp, "p11_escaped_separation", pdf57,
            extra_args=["--spot-policy", "convert-to-process"],
        )
        assert r57.returncode == 0, f"WU-11-16 escaped Separation failed: {r57.stderr}"
        q57 = to_qdf(tmp, "p11_escaped_separation", out57)
        assert b"/Separation" not in q57 and b"SpotEsc" not in q57, (
            "WU-11-16: escaped /Sep#61ration spot remained after convert-to-process"
        )
        print("PASS [57/60] WU-11-16: escaped /Sep#61ration detected and converted")

        # 58. WU-11-16: cyclic /ColorSpace indirect chain must fail closed (rc != 0).
        pdf58_cycle = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] "
            b"/Resources << /ColorSpace 5 0 R >> /Contents 4 0 R >>",
            stream_obj(b"q Q\n"),
            b"6 0 R",
            b"5 0 R",
        ])
        r58c, _ = run_flatten(
            bin_path, tmp, "p11_cyclic_colorspace", pdf58_cycle,
            extra_args=["--spot-policy", "convert-to-process"],
        )
        assert r58c.returncode != 0, "WU-11-16: cyclic /ColorSpace chain unexpectedly succeeded"
        print("PASS [58/60] WU-11-16: cyclic /ColorSpace fails closed")

        # 59. WU-11.1-08: duplicate /Filter keys must fail closed even when a
        #     later allowed filter hides an earlier forbidden one.
        pdf59 = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] "
            b"/Resources << /XObject << /Im1 5 0 R >> >> /Contents 4 0 R >>",
            stream_obj(b"q 1 0 0 1 0 0 cm /Im1 Do Q\n"),
            stream_obj(b"not-real-image-data", b"/Type /XObject /Subtype /Image /Width 1 /Height 1 "
                       b"/ColorSpace /DeviceRGB /BitsPerComponent 8 "
                       b"/Filter /JPXDecode /Filter /FlateDecode"),
        ])
        r59, _ = run_flatten(bin_path, tmp, "p111_duplicate_filter", pdf59)
        assert r59.returncode != 0, "WU-11.1-08: duplicate /Filter hid forbidden JPXDecode"
        print("PASS [59/60] WU-11.1-08: duplicate /Filter key rejected fail-closed")

        # 60. WU-11.1-08: page-direct SpotA and Form-nested SpotB must both be
        #     discovered and preserved (no early return from ScanResourceTree).
        s60 = (
            b"q /GS1 gs /CS1 cs 1 scn 20 20 50 50 re f Q\n"
            b"q 1 0 0 1 80 20 cm /Fm1 Do Q\n"
        )
        s60_form = b"q /CS2 cs 1 scn 0 0 50 50 re f Q\n"
        pdf60 = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] "
            b"/Resources << /XObject << /Fm1 5 0 R >> /ColorSpace << /CS1 6 0 R >> "
            b"/ExtGState << /GS1 7 0 R >> >> /Contents 4 0 R >>",
            stream_obj(s60),
            stream_obj(s60_form, b"/Type /XObject /Subtype /Form /BBox [0 0 50 50] "
                       b"/Resources << /ColorSpace << /CS2 8 0 R >> >>"),
            b"[/Separation /PANTONE#20185#20C /DeviceCMYK 9 0 R]",
            b"<< /Type /ExtGState /ca 0.5 >>",
            b"[/Separation /PANTONE#20300#20C /DeviceCMYK 10 0 R]",
            b"<< /FunctionType 2 /Domain [0 1] /C0 [0 0 0 0] /C1 [0 1 0.8 0] /N 1 >>",
            b"<< /FunctionType 2 /Domain [0 1] /C0 [0 0 0 0] /C1 [1 0 0 0] /N 1 >>",
        ])
        r60, out60 = run_flatten(
            bin_path, tmp, "p111_page_and_form_spots", pdf60,
            extra_args=["--spot-policy", "preserve"],
        )
        assert r60.returncode == 0, f"WU-11.1-08 page+Form spots failed: {r60.stderr}"
        q60 = to_qdf(tmp, "p111_page_and_form_spots", out60)
        assert b"PANTONE#20185#20C" in q60 and b"PANTONE#20300#20C" in q60, (
            "WU-11.1-08: page/Form spot discovery stopped early (missing one spot)"
        )
        print("PASS [60/60] WU-11.1-08: page-direct + Form-nested spots both preserved")

        # ============================================================
        # Patch 12 regression checks (WU-12-01 ~ WU-12-08 / WU-12-12)
        # ============================================================
        def make_ap_annotation_pdf(
            *,
            transparent: bool,
            print_flag: bytes = b" /F 4",
            ap_key: bytes = b"N",
            opaque_rgb: bool = False,
        ) -> bytes:
            if opaque_rgb:
                ap_content = b"q 1 0 0 rg 20 20 60 60 re f Q\n"
                ap_extra = b"/Type /XObject /Subtype /Form /BBox [0 0 200 200] /Resources << >>"
            else:
                ap_content = (
                    b"q " + (b"/GS1 gs " if transparent else b"")
                    + b"/CS1 cs 1 scn 20 20 60 60 re f Q\n"
                )
                ap_extra = (
                    b"/Type /XObject /Subtype /Form /BBox [0 0 200 200] /Resources << "
                    b"/ColorSpace << /CS1 6 0 R >>"
                    + (b" /ExtGState << /GS1 9 0 R >>" if transparent else b"")
                    + b" >>"
                )
            objs = [
                b"<< /Type /Catalog /Pages 2 0 R >>",
                b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
                b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] "
                b"/Annots [8 0 R] /Resources << >> /Contents 4 0 R >>",
                stream_obj(b"q 0 0 0 0 k 0 0 1 1 re f Q\n"),
                stream_obj(ap_content, ap_extra),
                b"[/Separation /SpotA /DeviceCMYK 7 0 R]",
                b"<< /FunctionType 2 /Domain [0 1] /C0 [0 0 0 0] /C1 [0 1 0 0] /N 1 >>",
                b"<< /Type /Annot /Subtype /Square /Rect [20 20 80 80]" + print_flag
                + b" /AP << /" + ap_key + b" 5 0 R >> >>",
            ]
            if transparent:
                objs.append(b"<< /Type /ExtGState /ca 0.5 /CA 0.5 >>")
            return build_pdf(objs)

        def make_rgb_form_pdf() -> bytes:
            return build_pdf([
                b"<< /Type /Catalog /Pages 2 0 R >>",
                b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
                b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] "
                b"/Resources << /XObject << /Fm1 5 0 R >> >> /Contents 4 0 R >>",
                stream_obj(b"q 1 0 0 1 0 0 cm /Fm1 Do Q\n"),
                stream_obj(b"1 0 0 rg 10 10 60 60 re f\n",
                           b"/Type /XObject /Subtype /Form /BBox [0 0 100 100] /Resources << >>"),
            ])

        def make_rgb_pattern_pdf() -> bytes:
            return build_pdf([
                b"<< /Type /Catalog /Pages 2 0 R >>",
                b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
                b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] "
                b"/Resources << /Pattern << /P1 5 0 R >> >> /Contents 4 0 R >>",
                stream_obj(b"/Pattern cs /P1 scn 10 10 60 60 re f\n"),
                stream_obj(b"1 0 0 rg 0 0 10 10 re f\n",
                           b"/Type /Pattern /PatternType 1 /PaintType 1 /TilingType 1 /BBox [0 0 10 10] "
                           b"/XStep 10 /YStep 10 /Resources << >>"),
            ])

        # 61. WU-12-01/02: printable /AP /N spot + alpha under preserve is baked
        #     and removed; spot plate and inkcov remain identical.
        pdf61 = make_ap_annotation_pdf(transparent=True)
        r61, out61 = run_flatten(
            bin_path, tmp, "p12_annot_preserve", pdf61,
            extra_args=["--spot-policy", "preserve"],
        )
        assert r61.returncode == 0, f"WU-12-02 preserve annotation failed: {r61.stderr}"
        q61 = to_qdf(tmp, "p12_annot_preserve", out61)
        assert b"/Annots [ ]" not in q61 or b"/AP" not in q61, "WU-12-02: baked annotation AP remained"
        in61_path = os.path.join(tmp, "p12_annot_preserve.in.pdf")
        plates61_in = render_spot_plates(tmp, "p12_in", in61_path)
        plates61_out = render_spot_plates(tmp, "p12_out", out61)
        assert any("SpotA" in p for p in plates61_in), f"WU-12-01 input plate missing: {plates61_in}"
        assert any("SpotA" in p for p in plates61_out), f"WU-12-01/02 output spot plate missing: {plates61_out}"
        cov61_in = render_inkcov(in61_path)
        cov61_out = render_inkcov(out61)
        assert all(abs(a - b) <= 0.001 for a, b in zip(cov61_in, cov61_out)), (
            f"WU-12-02 preserve inkcov mismatch: {cov61_in} vs {cov61_out}"
        )
        print("PASS [P12-1] WU-12-01/02: printable /AP spot+alpha preserve bakes, removes AP, matches plate/inkcov")

        # 62. WU-12-02: convert-to-process annotation spot+alpha clean output.
        pdf62 = make_ap_annotation_pdf(transparent=True)
        r62, out62 = run_flatten(
            bin_path, tmp, "p12_annot_convert", pdf62,
            extra_args=["--spot-policy", "convert-to-process"],
        )
        assert r62.returncode == 0, f"WU-12-02 convert annotation failed: {r62.stderr}"
        q62 = to_qdf(tmp, "p12_annot_convert", out62)
        assert b"/Separation" not in q62 and b"/DeviceN" not in q62, (
            "WU-12-02: spot remained after convert-to-process annotation bake"
        )
        assert b"/CS1 cs" not in q62, "WU-12-02: dangling /CS1 cs remained in output"
        gs62 = subprocess.run(
            ["gs", "-q", "-dNOPAUSE", "-dBATCH", "-sDEVICE=tiff32nc", "-r72",
             f"-sOutputFile={os.path.join(tmp, 'p12_annot_convert.tif')}", out62],
            capture_output=True, text=True,
        )
        assert gs62.returncode == 0, f"WU-12-02: output render failed: {gs62.stderr}"
        assert "error executing PDF token" not in gs62.stderr, (
            f"WU-12-02: dangling color-space error during render: {gs62.stderr}"
        )
        in62_path = os.path.join(tmp, "p12_annot_convert.in.pdf")
        cov62_in = render_inkcov(in62_path)
        cov62_out = render_inkcov(out62)
        assert all(abs(a - b) <= 0.001 for a, b in zip(cov62_in, cov62_out)), (
            f"WU-12-02 convert inkcov mismatch: {cov62_in} vs {cov62_out}"
        )
        print("PASS [P12-2] WU-12-02: printable /AP spot+alpha convert-to-process clean, inkcov preserved")

        # 63. WU-12-02: opaque printable /AP /N spot convert-to-process.
        pdf63 = make_ap_annotation_pdf(transparent=False)
        r63, out63 = run_flatten(
            bin_path, tmp, "p12_annot_opaque", pdf63,
            extra_args=["--spot-policy", "convert-to-process"],
        )
        assert r63.returncode == 0, f"WU-12-02 opaque annotation failed: {r63.stderr}"
        q63 = to_qdf(tmp, "p12_annot_opaque", out63)
        assert b"/Separation" not in q63 and b"/CS1 cs" not in q63, (
            "WU-12-02: opaque annotation left spot or dangling /CS1"
        )
        in63_path = os.path.join(tmp, "p12_annot_opaque.in.pdf")
        cov63_in = render_inkcov(in63_path)
        cov63_out = render_inkcov(out63)
        assert all(abs(a - b) <= 0.001 for a, b in zip(cov63_in, cov63_out)), (
            f"WU-12-02 opaque annotation inkcov mismatch: {cov63_in} vs {cov63_out}"
        )
        print("PASS [P12-3] WU-12-02: opaque /AP spot convert-to-process clean, inkcov preserved")

        # 64. WU-12-02: non-printing / rollover /AP /R spot must fail closed.
        pdf64 = make_ap_annotation_pdf(
            transparent=False, print_flag=b" /F 0", ap_key=b"R",
        )
        r64, _ = run_flatten(
            bin_path, tmp, "p12_annot_nonprint_rollover", pdf64,
            extra_args=["--spot-policy", "convert-to-process"],
        )
        assert r64.returncode != 0, "WU-12-02: unsafe non-print/rollover /AP spot was accepted"
        assert "cannot safely flatten annotation" in r64.stderr, (
            f"WU-12-02: unclear unsafe annotation rejection: {r64.stderr}"
        )
        print("PASS [P12-4] WU-12-02: non-print/rollover /AP spot fails closed")

        # 65. WU-12-03: opaque page-level DeviceRGB stroke is converted.
        pdf65 = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] "
            b"/Resources << >> /Contents 4 0 R >>",
            stream_obj(b"q 1 0 0 RG 3 w 10 10 m 80 80 l S Q\n"),
        ])
        r65, out65 = run_flatten(bin_path, tmp, "p12_rgb_stroke", pdf65)
        assert r65.returncode == 0, f"WU-12-03 page RG failed: {r65.stderr}"
        q65 = to_qdf(tmp, "p12_rgb_stroke", out65)
        assert_x1a_clean("p12_rgb_stroke", q65)
        assert b"/DeviceCMYK" in q65, "WU-12-03: RGB stroke not rasterized to DeviceCMYK"
        print("PASS [P12-5] WU-12-03: opaque page-level DeviceRGB stroke converted")

        # 66. WU-12-03: opaque Form XObject DeviceRGB fill converted.
        r66, out66 = run_flatten(bin_path, tmp, "p12_rgb_form", make_rgb_form_pdf())
        assert r66.returncode == 0, f"WU-12-03 Form RGB failed: {r66.stderr}"
        q66 = to_qdf(tmp, "p12_rgb_form", out66)
        assert_x1a_clean("p12_rgb_form", q66)
        print("PASS [P12-6] WU-12-03: opaque Form XObject DeviceRGB converted")

        # 67. WU-12-03: opaque PaintType 1 Pattern DeviceRGB fill converted.
        r67, out67 = run_flatten(bin_path, tmp, "p12_rgb_pattern", make_rgb_pattern_pdf())
        assert r67.returncode == 0, f"WU-12-03 Pattern RGB failed: {r67.stderr}"
        q67 = to_qdf(tmp, "p12_rgb_pattern", out67)
        assert_x1a_clean("p12_rgb_pattern", q67)
        print("PASS [P12-7] WU-12-03: opaque PaintType 1 Pattern DeviceRGB converted")

        # 68. WU-12-03: opaque annotation /AP /N DeviceRGB fill converted.
        pdf68 = make_ap_annotation_pdf(transparent=False, opaque_rgb=True)
        r68, out68 = run_flatten(bin_path, tmp, "p12_rgb_annot", pdf68)
        assert r68.returncode == 0, f"WU-12-03 annotation RGB failed: {r68.stderr}"
        q68 = to_qdf(tmp, "p12_rgb_annot", out68)
        assert_x1a_clean("p12_rgb_annot", q68)
        print("PASS [P12-8] WU-12-03: opaque annotation /AP DeviceRGB converted")

        # 69. WU-12-04: /Filter /LZW abbreviation fails closed.
        pdf69 = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] "
            b"/Resources << /XObject << /Im1 5 0 R >> >> /Contents 4 0 R >>",
            stream_obj(b"q 1 0 0 1 0 0 cm /Im1 Do Q\n"),
            stream_obj(b"not-lzw-data",
                       b"/Type /XObject /Subtype /Image /Width 1 /Height 1 "
                       b"/ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /LZW"),
        ])
        r69, _ = run_flatten(bin_path, tmp, "p12_lzw", pdf69)
        assert r69.returncode != 0, "WU-12-04: /Filter /LZW was accepted"
        assert "ISO 15930-1:2001 §6.1.10" in r69.stderr, (
            f"WU-12-04: missing ISO filter error message: {r69.stderr}"
        )
        print("PASS [P12-9] WU-12-04: /Filter /LZW rejected with §6.1.10")

        # 70. WU-12-05: six forbidden PDF/X-1a document structures fail closed.
        def forbidden_structure_pdf(kind: str) -> tuple[bytes, str]:
            base_page = (
                b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] "
                b"/Resources << >> /Contents 4 0 R >>"
            )
            if kind == "ocproperties":
                return build_pdf([
                    b"<< /Type /Catalog /Pages 2 0 R /OCProperties << /OCGs [] >> >>",
                    b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
                    base_page,
                    stream_obj(b"q 0 0 0 1 k 10 10 20 20 re f Q\n"),
                ]), "PDF/X-1a forbids /OCProperties"
            if kind == "bpc16":
                return build_pdf([
                    b"<< /Type /Catalog /Pages 2 0 R >>",
                    b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
                    b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] "
                    b"/Resources << /XObject << /Im1 5 0 R >> >> /Contents 4 0 R >>",
                    stream_obj(b"q 1 0 0 1 0 0 cm /Im1 Do Q\n"),
                    stream_obj(b"\x00\x00", b"/Type /XObject /Subtype /Image /Width 1 /Height 1 "
                               b"/ColorSpace /DeviceGray /BitsPerComponent 16"),
                ]), "PDF/X-1a forbids Image /BitsPerComponent > 8"
            if kind == "opi":
                return build_pdf([
                    b"<< /Type /Catalog /Pages 2 0 R >>",
                    b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
                    b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] "
                    b"/Resources << /XObject << /Im1 5 0 R >> >> /Contents 4 0 R >>",
                    stream_obj(b"q 1 0 0 1 0 0 cm /Im1 Do Q\n"),
                    stream_obj(b"\x00", b"/Type /XObject /Subtype /Image /Width 1 /Height 1 "
                               b"/ColorSpace /DeviceGray /BitsPerComponent 8 /OPI << /1.3 6 0 R >>"),
                    b"<< /Dict << >> >>",
                ]), "PDF/X-1a forbids /OPI entries"
            if kind == "xfa":
                return build_pdf([
                    b"<< /Type /Catalog /Pages 2 0 R /AcroForm << /XFA 5 0 R >> >>",
                    b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
                    b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] "
                    b"/Resources << >> /Contents 4 0 R >>",
                    stream_obj(b"q 0 0 0 1 k 10 10 20 20 re f Q\n"),
                    stream_obj(b"<xdp:xdp/>", b"/Type /EmbeddedFile"),
                ]), "PDF/X-1a forbids /AcroForm /XFA"
            if kind == "javascript":
                return build_pdf([
                    b"<< /Type /Catalog /Pages 2 0 R /Names << /JavaScript << /Names [] >> >> >>",
                    b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
                    base_page,
                    stream_obj(b"q 0 0 0 1 k 10 10 20 20 re f Q\n"),
                ]), "PDF/X-1a forbids Catalog /Names /JavaScript or /EmbeddedFiles"
            return build_pdf([
                b"<< /Type /Catalog /Pages 2 0 R /Names << /EmbeddedFiles << /Names [] >> >> >>",
                b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
                base_page,
                stream_obj(b"q 0 0 0 1 k 10 10 20 20 re f Q\n"),
            ]), "PDF/X-1a forbids Catalog /Names /JavaScript or /EmbeddedFiles"

        for kind, expected in [
            ("ocproperties", "PDF/X-1a forbids /OCProperties"),
            ("bpc16", "PDF/X-1a forbids Image /BitsPerComponent > 8"),
            ("opi", "PDF/X-1a forbids /OPI entries"),
            ("xfa", "PDF/X-1a forbids /AcroForm /XFA"),
            ("javascript", "PDF/X-1a forbids Catalog /Names /JavaScript or /EmbeddedFiles"),
            ("embeddedfiles", "PDF/X-1a forbids Catalog /Names /JavaScript or /EmbeddedFiles"),
        ]:
            pdf_k, expected_msg = forbidden_structure_pdf(kind)
            assert expected_msg == expected
            rk, _ = run_flatten(bin_path, tmp, f"p12_forbidden_{kind}", pdf_k)
            assert rk.returncode != 0, f"WU-12-05: forbidden structure {kind} was accepted"
            assert expected in rk.stderr, (
                f"WU-12-05 {kind}: expected {expected!r} in stderr, got {rk.stderr!r}"
            )
        print("PASS [P12-10] WU-12-05: all six forbidden PDF/X-1a structures rejected")

        # 71. WU-12-06: inline ExtGState with only /HT, /RI, or /HTP is scrubbed.
        for tag, gs_body in [
            ("HT", b"/HT /Default"),
            ("RI", b"/RI /Perceptual"),
            ("HTP", b"/HTP [0 0]"),
        ]:
            pdf71 = build_pdf([
                b"<< /Type /Catalog /Pages 2 0 R >>",
                b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
                b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] "
                b"/Resources << /ExtGState << /GS1 << " + gs_body + b" >> >> >> /Contents 4 0 R >>",
                stream_obj(b"q /GS1 gs 0 0 0 1 k 10 10 20 20 re f Q\n"),
            ])
            name71 = f"p12_inline_gs_{tag}"
            r71, out71 = run_flatten(bin_path, tmp, name71, pdf71)
            assert r71.returncode == 0, f"WU-12-06 {tag} failed: {r71.stderr}"
            q71 = to_qdf(tmp, name71, out71)
            assert_x1a_clean(name71, q71)
            assert f"/{tag}".encode() not in q71, f"WU-12-06: inline /{tag} was not removed"
        print("PASS [P12-11] WU-12-06: inline ExtGState /HT /RI /HTP scrubbed")

        # ============================================================
        # Patch 12.1 hotfix regression checks (WU-12.1-01 ~ WU-12.1-04)
        # ============================================================

        # 72. WU-12.1-01: 16-hex-escaped DeviceRGB name in `cs` is detected
        #     and converted to CMYK instead of taking the opaque fast path.
        pdf72 = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] "
            b"/Resources << >> /Contents 4 0 R >>",
            stream_obj(b"q /Device#52GB cs 1 0 0 sc 10 10 80 80 re f Q\n"),
        ])
        r72, out72 = run_flatten(bin_path, tmp, "p121_escaped_device_rgb_cs", pdf72)
        assert r72.returncode == 0, f"P12.1-1 escaped /DeviceRGB cs failed: {r72.stderr}"
        q72 = to_qdf(tmp, "p121_escaped_device_rgb_cs", out72)
        assert_x1a_clean("P12.1-1", q72)
        assert b"/DeviceRGB" not in q72, "P12.1-1: /DeviceRGB remained in output"
        assert b"/Device#52GB" not in q72, "P12.1-1: escaped /Device#52GB remained in output"
        assert b"/DeviceCMYK" in q72, "P12.1-1: escaped DeviceRGB page was not converted to DeviceCMYK"
        im72 = render_tiff32nc(tmp, "p121_escaped_device_rgb_cs", out72)
        px72 = list(im72.getpixel((50, 50)))
        assert px72[1] > 50 and px72[2] > 50, (
            f"P12.1-1: RGB red was not converted to CMYK magenta/yellow: {px72}"
        )
        print("PASS [P12.1-1] WU-12.1-01: escaped /Device#52GB cs converted to CMYK")

        # 73. WU-12.1-01: escaped inline-image CS/DeviceRGB is detected/rejected.
        pdf73 = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] "
            b"/Resources << >> /Contents 4 0 R >>",
            stream_obj(b"q BI /W 1 /H 1 /C#53 /Device#52GB /BPC 8 ID \xff\x01\x02 EI Q\n"),
        ])
        r73, _ = run_flatten(bin_path, tmp, "p121_inline_escaped_rgb", pdf73)
        assert r73.returncode != 0, "P12.1-2: escaped inline image DeviceRGB was accepted"
        assert "inline image" in r73.stderr, (
            f"P12.1-2: expected inline image rejection, got: {r73.stderr!r}"
        )
        print("PASS [P12.1-2] WU-12.1-01: escaped inline image /C#53 /Device#52GB rejected")

        # 74. WU-12.1-02: nested inline annotation /A JavaScript action is rejected.
        pdf74 = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] "
            b"/Annots [5 0 R] /Resources << >> /Contents 4 0 R >>",
            stream_obj(b"q 0 0 0 1 k 10 10 20 20 re f Q\n"),
            b"<< /Type /Annot /Subtype /Square /Rect [20 20 80 80] "
            b"/A << /S /JavaScript /JS (app.alert(1)) >> >>",
        ])
        r74, _ = run_flatten(bin_path, tmp, "p121_annot_inline_action", pdf74)
        assert r74.returncode != 0, "P12.1-3: inline annotation /A JavaScript was accepted"
        assert "JavaScript" in r74.stderr, (
            f"P12.1-3: expected JavaScript rejection, got: {r74.stderr!r}"
        )
        print("PASS [P12.1-3] WU-12.1-02: annotation inline /A JavaScript rejected")

        # 75. WU-12.1-02: page inline /AA with escaped /S /Java#53cript is rejected.
        pdf75 = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] "
            b"/AA << /O << /S /Java#53cript /JS (1) >> >> "
            b"/Resources << >> /Contents 4 0 R >>",
            stream_obj(b"q 0 0 0 1 k 10 10 20 20 re f Q\n"),
        ])
        r75, _ = run_flatten(bin_path, tmp, "p121_page_inline_aa", pdf75)
        assert r75.returncode != 0, "P12.1-4: page inline /AA JavaScript was accepted"
        assert "JavaScript" in r75.stderr, (
            f"P12.1-4: expected JavaScript rejection, got: {r75.stderr!r}"
        )
        print("PASS [P12.1-4] WU-12.1-02: page inline /AA escaped /S /Java#53cript rejected")

        # 76. WU-12.1-03: page inheriting /Resources from parent /Pages still has
        #     its /Annots /AP /N DeviceRGB checked and converted to CMYK.
        pdf76 = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 /Resources << >> >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] "
            b"/Annots [5 0 R] /Contents 4 0 R >>",
            stream_obj(b"q 0 0 0 1 k 10 10 20 20 re f Q\n"),
            b"<< /Type /Annot /Subtype /Square /Rect [20 20 80 80] /F 4 "
            b"/AP << /N 6 0 R >> >>",
            stream_obj(b"q 1 0 0 rg 20 20 60 60 re f Q\n",
                       b"/Type /XObject /Subtype /Form /BBox [0 0 200 200] /Resources << >>"),
        ])
        r76, out76 = run_flatten(bin_path, tmp, "p121_inherited_res_annot_rgb", pdf76)
        assert r76.returncode == 0, f"P12.1-5 inherited resources annot RGB failed: {r76.stderr}"
        q76 = to_qdf(tmp, "p121_inherited_res_annot_rgb", out76)
        assert_x1a_clean("P12.1-5", q76)
        assert b"/DeviceRGB" not in q76, "P12.1-5: /DeviceRGB remained in output"
        assert b"/DeviceCMYK" in q76, "P12.1-5: annotation DeviceRGB was not converted to DeviceCMYK"
        print("PASS [P12.1-5] WU-12.1-03: inherited /Resources page /Annots AP RGB converted to CMYK")

        # ============================================================
        # Patch 13 regression checks (WU-13-01 ~ WU-13-05)
        # ============================================================

        # 77. WU-13-01: escaped /Subtype /Im#61ge + /BitsPerComponent 16 is
        #     recognized as an Image and rejected.
        pdf77 = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] "
            b"/Resources << /XObject << /Im1 5 0 R >> >> /Contents 4 0 R >>",
            stream_obj(b"q 1 0 0 1 0 0 cm /Im1 Do Q\n"),
            stream_obj(b"\x00\x00",
                       b"/Type /XObject /Subtype /Im#61ge /Width 1 /Height 1 "
                       b"/ColorSpace /DeviceGray /BitsPerComponent 16"),
        ])
        r77, _ = run_flatten(bin_path, tmp, "p13_escaped_image_bpc16", pdf77)
        assert r77.returncode != 0, "P13-1: escaped /Subtype /Im#61ge 16-bit image was accepted"
        assert "BitsPerComponent" in r77.stderr, (
            f"P13-1: expected /BitsPerComponent rejection, got: {r77.stderr!r}"
        )
        print("PASS [P13-1] WU-13-01: escaped /Subtype /Im#61ge BPC16 rejected")

        # 78. WU-13-01: escaped /Subtype /F#6frm DeviceRGB content is flattened.
        pdf78 = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] "
            b"/Resources << /XObject << /Fm1 5 0 R >> >> /Contents 4 0 R >>",
            stream_obj(b"q 1 0 0 1 0 0 cm /Fm1 Do Q\n"),
            stream_obj(b"q 1 0 0 rg 10 10 60 60 re f Q\n",
                       b"/Type /XObject /Subtype /F#6frm /BBox [0 0 100 100] "
                       b"/Resources << >>"),
        ])
        r78, out78 = run_flatten(bin_path, tmp, "p13_escaped_form_rgb", pdf78)
        assert r78.returncode == 0, f"P13-2: escaped /Subtype /F#6frm failed: {r78.stderr}"
        q78 = to_qdf(tmp, "p13_escaped_form_rgb", out78)
        assert_x1a_clean("P13-2", q78)
        assert b"1 0 0 rg" not in q78, "P13-2: escaped Form DeviceRGB content remained"
        assert b"/DeviceCMYK" in q78, "P13-2: escaped Form DeviceRGB was not converted to CMYK"
        print("PASS [P13-2] WU-13-01: escaped /Subtype /F#6frm DeviceRGB converted")

        # 79. WU-13-01: escaped Image/Form subtypes and escaped Group /S
        #     Transparency are all detected as transparent and flattened.
        smask78 = zlib.compress(bytes([128]))
        rgb78 = zlib.compress(bytes([255, 0, 0]))
        pdf79a = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] "
            b"/Resources << /XObject << /Im1 5 0 R >> >> /Contents 4 0 R >>",
            stream_obj(b"q 60 0 0 60 20 20 cm /Im1 Do Q\n"),
            stream_obj(rgb78,
                       b"/Type /XObject /Subtype /Im#61ge /Width 1 /Height 1 "
                       b"/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /SMask 6 0 R"),
            stream_obj(smask78,
                       b"/Type /XObject /Subtype /Image /Width 1 /Height 1 "
                       b"/ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode"),
        ])
        r79a, out79a = run_flatten(bin_path, tmp, "p13_escaped_image_smask", pdf79a)
        assert r79a.returncode == 0, f"P13-3a escaped image SMask failed: {r79a.stderr}"
        assert "transparent=1" in r79a.stdout, (
            f"P13-3a: escaped Image /SMask not detected as transparency: {r79a.stdout!r}"
        )
        q79a = to_qdf(tmp, "p13_escaped_image_smask", out79a)
        assert_x1a_clean("P13-3a", q79a)
        assert b"/SMask" not in q79a, "P13-3a: escaped Image /SMask remained"

        pdf79b = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] "
            b"/Resources << /XObject << /Fm1 5 0 R >> /ExtGState << /GS1 7 0 R >> >> "
            b"/Contents 4 0 R >>",
            stream_obj(b"q /GS1 gs /Fm1 Do Q\n"),
            stream_obj(b"q 0 0 0 1 k 10 10 60 60 re f Q\n",
                       b"/Type /XObject /Subtype /F#6frm /BBox [0 0 100 100] "
                       b"/Group << /S /Transparency /CS /DeviceGray /I true >> /Resources << >>"),
            b"<< /Type /ExtGState /ca 0.5 >>",
        ])
        r79b, out79b = run_flatten(bin_path, tmp, "p13_escaped_form_group_ca", pdf79b)
        assert r79b.returncode == 0, f"P13-3b escaped Form Group/ca failed: {r79b.stderr}"
        assert "transparent=1" in r79b.stdout, (
            f"P13-3b: escaped Form Group/ca not detected as transparency: {r79b.stdout!r}"
        )
        q79b = to_qdf(tmp, "p13_escaped_form_group_ca", out79b)
        assert_x1a_clean("P13-3b", q79b)

        pdf79c = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] /Resources << >> "
            b"/Group << /S /Tr#61nsparency /I true >> /Contents 4 0 R >>",
            stream_obj(b"q 0 0 0 1 k 10 10 60 60 re f Q\n"),
        ])
        r79c, out79c = run_flatten(bin_path, tmp, "p13_escaped_group_s", pdf79c)
        assert r79c.returncode == 0, f"P13-3c escaped Group /S failed: {r79c.stderr}"
        assert "transparent=1" in r79c.stdout, (
            f"P13-3c: escaped Group /S Transparency not detected: {r79c.stdout!r}"
        )
        q79c = to_qdf(tmp, "p13_escaped_group_s", out79c)
        assert_x1a_clean("P13-3c", q79c)
        print("PASS [P13-3] WU-13-01: escaped Image/Form/Group transparency detected and flattened")

        # 80. WU-13-02: nested /JS at 20 levels is rejected; 70-level nesting
        #     exceeds the depth limit and fails closed.
        for depth, expected_msg in ((20, "JavaScript"), (70, "nesting depth")):
            nested = b"<< /JS (app.alert(1)) >>"
            for _ in range(depth):
                nested = b"<< /A " + nested + b" >>"
            pdf80 = build_pdf([
                b"<< /Type /Catalog /Pages 2 0 R >>",
                b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
                b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] "
                b"/Resources << >> /Foo " + nested + b" /Contents 4 0 R >>",
                stream_obj(b"q 0 0 0 1 k 10 10 20 20 re f Q\n"),
            ])
            r80, _ = run_flatten(bin_path, tmp, f"p13_nested_js_{depth}", pdf80)
            assert r80.returncode != 0, f"P13-4: nested /JS depth {depth} was accepted"
            assert expected_msg in r80.stderr, (
                f"P13-4 depth {depth}: expected {expected_msg!r}, got: {r80.stderr!r}"
            )
        print("PASS [P13-4] WU-13-02: 20-level /JS rejected and 70-level nesting fail-closed")

        # 81. WU-13-03: preserve-mode Difference/Exclusion spot plates survive
        #     and both tiffsep and tiff32nc match the original GS rendering.
        def blend_spot_pdf(bm_name: bytes) -> bytes:
            return build_pdf([
                b"<< /Type /Catalog /Pages 2 0 R >>",
                b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
                b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] "
                b"/Resources << /ColorSpace << /CS1 5 0 R >> /ExtGState << /GS1 6 0 R >> >> "
                b"/Contents 4 0 R >>",
                stream_obj(
                    b"q 0.5 0 0 0 k 0 0 200 200 re f Q\n"
                    b"q /GS1 gs /CS1 cs 1 scn 0 0 200 200 re f Q\n"
                ),
                b"[/Separation /PANTONE#20485#20C /DeviceCMYK 7 0 R]",
                b"<< /Type /ExtGState /BM /" + bm_name + b" >>",
                b"<< /FunctionType 2 /Domain [0 1] /C0 [0 0 0 0] /C1 [0 0.95 1 0] /N 1 >>",
            ])

        for bm_name in (b"Difference", b"Exclusion"):
            tag = f"p13_blend_{bm_name.decode().lower()}"
            pdf81 = blend_spot_pdf(bm_name)
            r81, out81 = run_flatten(
                bin_path, tmp, tag, pdf81, extra_args=["--spot-policy", "preserve"],
            )
            assert r81.returncode == 0, f"P13-5 {bm_name.decode()} failed: {r81.stderr}"
            q81 = to_qdf(tmp, tag, out81)
            assert b"0.5 1 1 1 1 scn" in q81, (
                f"P13-5 {bm_name.decode()}: process C=.5,M=1,Y=1,K=1 + spot 100% missing"
            )
            in81_path = os.path.join(tmp, f"{tag}.in.pdf")
            # tiffsep separation plates: process C=.5/M=Y=K=1 and PANTONE 100%.
            plate_dirs = {}
            for label, path in (("in", in81_path), ("out", out81)):
                d = os.path.join(tmp, f"{tag}_{label}_sep")
                os.makedirs(d, exist_ok=True)
                subprocess.run(
                    ["gs", "-q", "-dNOPAUSE", "-dBATCH", "-sDEVICE=tiffsep", "-r72",
                     f"-sOutputFile={os.path.join(d, 'o.tif')}", path],
                    check=True,
                )
                plate_dirs[label] = d
            in_files = sorted(__import__("glob").glob(os.path.join(plate_dirs["in"], "o(*).tif")))
            out_files = sorted(__import__("glob").glob(os.path.join(plate_dirs["out"], "o(*).tif")))
            assert [os.path.basename(f) for f in in_files] == [os.path.basename(f) for f in out_files], (
                f"P13-5 {bm_name.decode()}: separation plate set changed"
            )
            for in_f, out_f in zip(in_files, out_files):
                im_in = Image.open(in_f).convert("L")
                im_out = Image.open(out_f).convert("L")
                max_delta = max(abs(a - b) for a, b in zip(im_in.getdata(), im_out.getdata()))
                assert max_delta <= 1, (
                    f"P13-5 {bm_name.decode()}: plate {os.path.basename(in_f)} delta {max_delta} > 1/255"
                )
            spot_plate = next(
                f for f in out_files if "PANTONE 485 C" in os.path.basename(f)
            )
            spot_px = Image.open(spot_plate).convert("L").getpixel((100, 100))
            assert spot_px == 0, (
                f"P13-5 {bm_name.decode()}: PANTONE 485 C plate is not 100% ink: {spot_px}"
            )
            # tiff32nc composite must match original GS rendering within 1/255.
            for label, path in (("in", in81_path), ("out", out81)):
                tif = os.path.join(tmp, f"{tag}_{label}_32.tif")
                subprocess.run(
                    ["gs", "-q", "-dNOPAUSE", "-dBATCH", "-sDEVICE=tiff32nc", "-r72",
                     f"-sOutputFile={tif}", path],
                    check=True,
                )
            im_in32 = Image.open(os.path.join(tmp, f"{tag}_in_32.tif")).convert("CMYK")
            im_out32 = Image.open(os.path.join(tmp, f"{tag}_out_32.tif")).convert("CMYK")
            max_delta32 = max(
                abs(a - b)
                for pa, pb in zip(im_in32.getdata(), im_out32.getdata())
                for a, b in zip(pa, pb)
            )
            assert max_delta32 <= 1, (
                f"P13-5 {bm_name.decode()}: tiff32nc composite delta {max_delta32} > 1/255"
            )
        print("PASS [P13-5] WU-13-03: Difference/Exclusion spot plates preserved and composites match GS")

        # 82. WU-13-05: Catalog /Encrypt and duplicate /S keys fail closed.
        pdf82a = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R /Encrypt 5 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] /Resources << >> /Contents 4 0 R >>",
            stream_obj(b"q 0 0 0 1 k 10 10 20 20 re f Q\n"),
            b"<< >>",
        ])
        r82a, _ = run_flatten(bin_path, tmp, "p13_catalog_encrypt", pdf82a)
        assert r82a.returncode != 0, "P13-6: Catalog /Encrypt was accepted"
        assert "forbids /Encrypt" in r82a.stderr, (
            f"P13-6: expected /Encrypt rejection, got: {r82a.stderr!r}"
        )
        for tag, open_action in (
            ("js_uri", b"<< /S /JavaScript /S /URI >>"),
            ("uri_js", b"<< /S /URI /S /JavaScript >>"),
        ):
            pdf82b = build_pdf([
                b"<< /Type /Catalog /Pages 2 0 R /OpenAction " + open_action + b" >>",
                b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
                b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] /Resources << >> /Contents 4 0 R >>",
                stream_obj(b"q 0 0 0 1 k 10 10 20 20 re f Q\n"),
            ])
            r82b, _ = run_flatten(bin_path, tmp, f"p13_duplicate_s_{tag}", pdf82b)
            assert r82b.returncode != 0, f"P13-6: duplicate /S ({tag}) was accepted"
            assert "JavaScript" in r82b.stderr, (
                f"P13-6 duplicate /S ({tag}): expected JavaScript rejection, got: {r82b.stderr!r}"
            )
        print("PASS [P13-6] WU-13-05: Catalog /Encrypt and duplicate /S keys rejected")

        # 83. WU-13-04: inline /Resources without /ColorSpace receives /DN1
        #     inside /Resources (not at Page top level).
        img83 = zlib.compress(bytes([0, 255]))
        smask83 = zlib.compress(bytes([128, 128]))
        pdf83 = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 100] "
            b"/Resources << /ExtGState << /GS1 9 0 R >> /XObject << /Im1 5 0 R >> "
            b"/Font << /F1 8 0 R >> >> /Contents 4 0 R >>",
            stream_obj(
                b"q 0 0 0 1 k BT /F1 12 Tf 1 0 0 1 200 40 Tm (KEEP) Tj ET Q\n"
                b"q 20 0 0 20 10 10 cm /Im1 Do Q\n"
            ),
            stream_obj(img83,
                       b"/Type /XObject /Subtype /Image /Width 2 /Height 1 "
                       b"/ColorSpace [/Separation /PANTONE#20485#20C /DeviceCMYK 6 0 R] "
                       b"/BitsPerComponent 8 /Filter /FlateDecode /SMask 7 0 R"),
            b"<< /FunctionType 2 /Domain [0 1] /C0 [0 0 0 0] /C1 [0 0.95 1 0] /N 1 >>",
            stream_obj(smask83,
                       b"/Type /XObject /Subtype /Image /Width 2 /Height 1 "
                       b"/ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode"),
            b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
            b"<< /Type /ExtGState /ca 1 >>",
        ])
        r83, out83 = run_flatten(
            bin_path, tmp, "p13_inline_resources_dn1", pdf83,
            extra_args=["--spot-policy", "preserve"],
        )
        assert r83.returncode == 0, f"P13-7 inline Resources DN1 failed: {r83.stderr}"
        q83 = to_qdf(tmp, "p13_inline_resources_dn1", out83)
        page_match = re.search(rb"3 0 obj\n(.*?)\nendobj", q83, re.S)
        assert page_match is not None, "P13-7: page object missing"
        page_body = page_match.group(1)
        res_match = re.search(rb"/Resources <<", page_body)
        assert res_match is not None, "P13-7: page /Resources missing"
        res_start = page_body.find(b"<<", res_match.start())
        res_body = extract_pdf_dict_at(page_body, res_start)
        depth = 0
        res_end = res_start
        while res_end + 1 < len(page_body):
            if page_body[res_end : res_end + 2] == b"<<":
                depth += 1
                res_end += 2
            elif page_body[res_end : res_end + 2] == b">>":
                depth -= 1
                res_end += 2
                if depth == 0:
                    break
            else:
                res_end += 1
        assert re.search(rb"/ColorSpace <<(?:(?!>>).)*?/DN\d+ \d+ 0 R", res_body, re.S), (
            f"P13-7: /DN1 was not inserted inside inline /Resources: {res_body!r}"
        )
        page_without_res = page_body[:res_start] + page_body[res_end:]
        assert b"/ColorSpace" not in page_without_res, (
            "P13-7: /ColorSpace leaked to Page top level"
        )
        print("PASS [P13-7] WU-13-04: inline /Resources receives /DN1 inside /ColorSpace")

        # ============================================================
        # Patch 13.1 regression checks (WU-13.1-01 ~ WU-13.1-05)
        # ============================================================

        def render_gs_plates(label: str, pdf_path: str) -> dict[str, Image.Image]:
            sep_dir = os.path.join(tmp, f"p131_{label}_sep")
            os.makedirs(sep_dir, exist_ok=True)
            subprocess.run(
                ["gs", "-q", "-dNOPAUSE", "-dBATCH", "-sDEVICE=tiffsep", "-r72",
                 f"-sOutputFile={os.path.join(sep_dir, 'o.tif')}", pdf_path],
                check=True,
                capture_output=True,
            )
            plate_files = sorted(
                __import__("glob").glob(os.path.join(sep_dir, "o(*).tif"))
            )
            return {
                os.path.basename(path): Image.open(path).convert("L").copy()
                for path in plate_files
            }

        def compare_gs_plates(label: str, in_pdf: str, out_pdf: str) -> dict[str, Image.Image]:
            in_plates = render_gs_plates(f"{label}_in", in_pdf)
            out_plates = render_gs_plates(f"{label}_out", out_pdf)
            assert sorted(in_plates) == sorted(out_plates), (
                f"P13.1 {label}: separation plate set changed: {sorted(in_plates)} != {sorted(out_plates)}"
            )
            for name in sorted(in_plates):
                im_in = in_plates[name]
                im_out = out_plates[name]
                assert im_in.size == im_out.size, (
                    f"P13.1 {label}: plate {name} size mismatch"
                )
                max_delta = max(
                    abs(a - b) for a, b in zip(im_in.getdata(), im_out.getdata())
                )
                assert max_delta <= 1, (
                    f"P13.1 {label}: plate {name} delta {max_delta} > 1/255"
                )
            return out_plates

        def compare_gs_tiff32(label: str, in_pdf: str, out_pdf: str) -> Image.Image:
            out_im = None
            for tag, path in (("in", in_pdf), ("out", out_pdf)):
                tif = os.path.join(tmp, f"p131_{label}_{tag}_32.tif")
                subprocess.run(
                    ["gs", "-q", "-dNOPAUSE", "-dBATCH", "-sDEVICE=tiff32nc", "-r72",
                     f"-sOutputFile={tif}", path],
                    check=True,
                    capture_output=True,
                )
                im = Image.open(tif).convert("CMYK")
                if tag == "in":
                    in_im = im
                else:
                    out_im = im
            assert in_im.size == out_im.size
            max_delta = max(
                abs(a - b)
                for pa, pb in zip(in_im.getdata(), out_im.getdata())
                for a, b in zip(pa, pb)
            )
            assert max_delta <= 1, (
                f"P13.1 {label}: tiff32nc composite delta {max_delta} > 1/255"
            )
            return out_im

        # [P13.1-1] Same-spot Difference/Exclusion must enter n-channel mode and
        # preserve the 50% spot plate and GS visual composite.
        for bm_name in (b"Difference", b"Exclusion"):
            tag = f"p131_same_spot_{bm_name.decode().lower()}"
            pdf_same = build_pdf([
                b"<< /Type /Catalog /Pages 2 0 R >>",
                b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
                b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] "
                b"/Resources << /ColorSpace << /CS1 5 0 R >> /ExtGState << /GS1 6 0 R >> >> "
                b"/Contents 4 0 R >>",
                stream_obj(
                    b"q /CS1 cs 0.5 scn 0 0 200 200 re f Q\n"
                    b"q /GS1 gs /CS1 cs 0.5 scn 0 0 200 200 re f Q\n"
                ),
                b"[/Separation /PANTONE#20485#20C /DeviceCMYK 7 0 R]",
                b"<< /Type /ExtGState /BM /" + bm_name + b" >>",
                b"<< /FunctionType 2 /Domain [0 1] /C0 [0 0 0 0] /C1 [0 0.95 1 0] /N 1 >>",
            ])
            r_same, out_same = run_flatten(
                bin_path, tmp, tag, pdf_same,
                extra_args=["--spot-policy", "preserve"],
            )
            assert r_same.returncode == 0, (
                f"P13.1-1 {bm_name.decode()}: flatten failed: {r_same.stderr}"
            )
            q_same = to_qdf(tmp, tag, out_same)
            assert_x1a_clean(f"P13.1-1 {bm_name.decode()}", q_same)
            in_same = os.path.join(tmp, f"{tag}.in.pdf")
            out_plates_same = compare_gs_plates(tag, in_same, out_same)
            spot_plate_name = next(
                name for name in out_plates_same if "PANTONE 485 C" in name
            )
            spot_val = out_plates_same[spot_plate_name].getpixel((100, 100))
            assert abs(spot_val - 128) <= 1, (
                f"P13.1-1 {bm_name.decode()}: expected 50% PANTONE 485 C plate, got {spot_val}"
            )
            compare_gs_tiff32(tag, in_same, out_same)
        print("PASS [P13.1-1] WU-13.1-01: same-spot Difference/Exclusion preserves 50% plate and matches GS")

        # [P13.1-2] Two-spot Difference/Exclusion: overlap, top_only, and
        # bottom_only regions match GS (including zero process ink in top_only).
        for bm_name in (b"Difference", b"Exclusion"):
            tag = f"p131_two_spot_{bm_name.decode().lower()}"
            pdf_two = build_pdf([
                b"<< /Type /Catalog /Pages 2 0 R >>",
                b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
                b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] "
                b"/Resources << /ColorSpace << /CS1 5 0 R /CS2 8 0 R >> "
                b"/ExtGState << /GS1 6 0 R >> >> /Contents 4 0 R >>",
                stream_obj(
                    b"q /CS2 cs 1 scn 0 0 120 120 re f Q\n"
                    b"q /GS1 gs /CS1 cs 1 scn 60 60 140 140 re f Q\n"
                ),
                b"[/Separation /PANTONE#20485#20C /DeviceCMYK 7 0 R]",
                b"<< /Type /ExtGState /BM /" + bm_name + b" >>",
                b"<< /FunctionType 2 /Domain [0 1] /C0 [0 0 0 0] /C1 [0 0.95 1 0] /N 1 >>",
                b"[/Separation /PANTONE#20300#20C /DeviceCMYK 9 0 R]",
                b"<< /FunctionType 2 /Domain [0 1] /C0 [0 0 0 0] /C1 [1 0 0 0] /N 1 >>",
            ])
            r_two, out_two = run_flatten(
                bin_path, tmp, tag, pdf_two,
                extra_args=["--spot-policy", "preserve"],
            )
            assert r_two.returncode == 0, (
                f"P13.1-2 {bm_name.decode()}: flatten failed: {r_two.stderr}"
            )
            q_two = to_qdf(tmp, tag, out_two)
            assert_x1a_clean(f"P13.1-2 {bm_name.decode()}", q_two)
            in_two = os.path.join(tmp, f"{tag}.in.pdf")
            out_plates_two = compare_gs_plates(tag, in_two, out_two)
            compare_gs_tiff32(tag, in_two, out_two)
            spot485 = next(img for name, img in out_plates_two.items() if "PANTONE 485 C" in name)
            spot300 = next(img for name, img in out_plates_two.items() if "PANTONE 300 C" in name)
            overlap_pt = (90, 110)
            top_only_pt = (160, 69)
            bottom_only_pt = (30, 170)
            assert spot485.getpixel(top_only_pt) <= 1
            assert spot485.getpixel(overlap_pt) <= 1
            assert spot300.getpixel(bottom_only_pt) <= 1
            assert spot300.getpixel(overlap_pt) >= 254
            for process_name in ("Cyan", "Magenta", "Yellow", "Black"):
                process_plate = out_plates_two[f"o({process_name}).tif"]
                assert process_plate.getpixel(top_only_pt) >= 254, (
                    f"P13.1-2 {bm_name.decode()}: top_only {process_name} process ink polluted"
                )
        print("PASS [P13.1-2] WU-13.1-02: two-spot Difference/Exclusion regions match GS with clean top_only process")

        # [P13.1-3] /Pages-inherited /Resources: transparency detection must see
        # inherited /ExtGState, and DeviceN resource insertion must preserve
        # inherited /Font and /ColorSpace in a page-private resources object.
        font_obj = b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"
        pdf_inh = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 "
            b"/Resources << /Font << /F1 8 0 R >> /ColorSpace << /CS1 5 0 R >> "
            b"/ExtGState << /GS1 6 0 R >> >> >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 100] /Contents 4 0 R >>",
            stream_obj(
                b"q 0.5 0 0 0 k 0 0 100 100 re f Q\n"
                b"q /GS1 gs /CS1 cs 1 scn 50 0 100 100 re f Q\n"
                b"BT /F1 12 Tf 1 0 0 1 120 40 Tm (KEEP) Tj ET\n"
            ),
            b"[/Separation /PANTONE#20485#20C /DeviceCMYK 7 0 R]",
            b"<< /Type /ExtGState /BM /Difference >>",
            b"<< /FunctionType 2 /Domain [0 1] /C0 [0 0 0 0] /C1 [0 0.95 1 0] /N 1 >>",
            font_obj,
        ])
        r_inh, out_inh = run_flatten(
            bin_path, tmp, "p131_inherited_resources", pdf_inh,
            extra_args=["--spot-policy", "preserve"],
        )
        assert r_inh.returncode == 0, (
            f"P13.1-3 inherited resources failed: {r_inh.stderr}"
        )
        assert "transparent=1" in r_inh.stdout, (
            f"P13.1-3: inherited /ExtGState transparency not detected: {r_inh.stdout!r}"
        )
        q_inh = to_qdf(tmp, "p131_inherited_resources", out_inh)
        assert_x1a_clean("P13.1-3", q_inh)
        page_inh = object_body(q_inh, 3)
        res_ref = re.search(rb"/Resources\s+(\d+)\s+0\s+R", page_inh)
        assert res_ref is not None, (
            "P13.1-3: page did not receive a page-private indirect /Resources object"
        )
        res_body_inh = object_body(q_inh, int(res_ref.group(1)))
        assert b"/F1" in res_body_inh, (
            f"P13.1-3: inherited /Font /F1 was shadowed: {res_body_inh!r}"
        )
        assert re.search(rb"/DN\d+\s+\d+\s+0\s+R", res_body_inh), (
            f"P13.1-3: /DN resource missing from page /ColorSpace: {res_body_inh!r}"
        )
        assert b"/ExtGState" in res_body_inh, (
            f"P13.1-3: inherited /ExtGState was not copied: {res_body_inh!r}"
        )
        gs_tif = os.path.join(tmp, "p131_inherited_resources.tif")
        gs_inh = subprocess.run(
            ["gs", "-q", "-dNOPAUSE", "-dBATCH", "-sDEVICE=tiff32nc", "-r72",
             f"-sOutputFile={gs_tif}", out_inh],
            capture_output=True,
            text=True,
        )
        assert gs_inh.returncode == 0, (
            f"P13.1-3: Ghostscript render failed: {gs_inh.stderr}"
        )
        assert "Couldn't find named resource" not in gs_inh.stderr, (
            f"P13.1-3: Ghostscript missing-resource warning: {gs_inh.stderr}"
        )
        print("PASS [P13.1-3] WU-13.1-03: inherited Resources transparency detection and page-private copy preserve /F1+/DN")

        # [P13.1-4] Duplicate keys inside ExtGState must fail before scrub/rewrite.
        for tag, gs_body, key_name in (
            ("dup_ca", b"<< /Type /ExtGState /ca 1 /ca 0.5 >>", b"/ca"),
            ("dup_bm", b"<< /Type /ExtGState /BM /Difference /BM /Normal >>", b"/BM"),
        ):
            pdf_dup_gs = build_pdf([
                b"<< /Type /Catalog /Pages 2 0 R >>",
                b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
                b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] "
                b"/Resources << /ExtGState << /GS1 5 0 R >> >> /Contents 4 0 R >>",
                stream_obj(b"q /GS1 gs 0 0 0 1 k 10 10 20 20 re f Q\n"),
                gs_body,
            ])
            r_dup_gs, _ = run_flatten(bin_path, tmp, f"p131_{tag}", pdf_dup_gs)
            assert r_dup_gs.returncode != 0, (
                f"P13.1-4: duplicate ExtGState key {key_name.decode()} was accepted"
            )
            assert "duplicate dictionary key" in r_dup_gs.stderr, (
                f"P13.1-4 {tag}: expected duplicate-key rejection, got: {r_dup_gs.stderr!r}"
            )
        print("PASS [P13.1-4] WU-13.1-04: duplicate ExtGState keys rejected before scrub")

        # [P13.1-5] Trailer dictionaries with /JS or duplicate /Info keys fail closed.
        trailer_pdf = lambda extra: build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] /Resources << >> /Contents 4 0 R >>",
            stream_obj(b"q 0 0 0 1 k 10 10 20 20 re f Q\n"),
            b"(info-a)",
            b"(info-b)",
        ], extra_trailer=extra)
        r_tr_js, _ = run_flatten(
            bin_path, tmp, "p131_trailer_js",
            trailer_pdf(b" /JS (app.alert(1))"),
        )
        assert r_tr_js.returncode != 0, "P13.1-5: trailer /JS was accepted"
        assert "JavaScript" in r_tr_js.stderr, (
            f"P13.1-5 trailer /JS: expected JavaScript rejection, got: {r_tr_js.stderr!r}"
        )
        r_tr_dup, _ = run_flatten(
            bin_path, tmp, "p131_trailer_duplicate_info",
            trailer_pdf(b" /Info 5 0 R /Info 6 0 R"),
        )
        assert r_tr_dup.returncode != 0, "P13.1-5: duplicate trailer /Info was accepted"
        assert "duplicate dictionary key" in r_tr_dup.stderr, (
            f"P13.1-5 trailer duplicate /Info: expected duplicate-key rejection, got: {r_tr_dup.stderr!r}"
        )
        print("PASS [P13.1-5] WU-13.1-04: trailer /JS and duplicate /Info rejected")

        # ============================================================
        # Patch 14 regression checks (WU-14-01 ~ WU-14-09)
        # ============================================================

        # [P14-1] Indirect /Length 5 0 R content stream must resolve the length
        # object rather than truncating the stream to the object number.
        p14_content = b"q 0 1 1 0 k 10 10 80 80 re f Q\n"
        pdf_p141 = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] "
            b"/Resources << >> /Contents 4 0 R >>",
            b"<< /Length 5 0 R >>\nstream\n" + p14_content + b"\nendstream",
            str(len(p14_content)).encode(),
        ])
        r_p141, out_p141 = run_flatten(bin_path, tmp, "p14_indirect_length", pdf_p141)
        assert r_p141.returncode == 0, f"P14-1 indirect /Length failed: {r_p141.stderr}"
        in_p141 = os.path.join(tmp, "p14_indirect_length.in.pdf")
        compare_gs_tiff32("p14_1", in_p141, out_p141)
        print("PASS [P14-1] WU-14-01: indirect /Length content stream resolved")

        # [P14-2] `re` must close the path for stroke operators; all six
        # stroke/fill+stroke variants retain the left edge.
        p142_ops = [b"S", b"s", b"B", b"b", b"B*", b"b*"]
        p142_content = bytearray()
        for idx, op in enumerate(p142_ops):
            x = 10 + (idx % 3) * 60
            y = 10 + (idx // 3) * 60
            p142_content += (
                b"q /GS1 gs 0 0 0 1 k 0 0 0 1 K 12 w "
                + f"{x} {y} 40 30 re ".encode()
                + op + b" Q\n"
            )
        pdf_p142 = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 140] "
            b"/Resources << /ExtGState << /GS1 5 0 R >> >> /Contents 4 0 R >>",
            stream_obj(bytes(p142_content)),
            b"<< /Type /ExtGState /ca 0.5 /CA 0.5 >>",
        ])
        r_p142, out_p142 = run_flatten(bin_path, tmp, "p14_re_close", pdf_p142)
        assert r_p142.returncode == 0, f"P14-2 re stroke failed: {r_p142.stderr}"
        assert_x1a_clean("P14-2", to_qdf(tmp, "p14_re_close", out_p142))
        in_im142 = render_tiff32nc(tmp, "p14_2_in", os.path.join(tmp, "p14_re_close.in.pdf"))
        out_im142 = render_tiff32nc(tmp, "p14_2_out", out_p142)
        # Sample interior points of the left/top/bottom stroke bands and the
        # unfilled hole; exact boundary pixels are rasterizer edge-rule
        # dependent, but every closed edge and the hollow interior must match.
        for idx, op in enumerate(p142_ops):
            x = 10 + (idx % 3) * 60
            y = 10 + (idx // 3) * 60
            for px, py in ((x - 3, y + 15), (x + 20, y - 3), (x + 20, y + 33),
                           (x + 20, y + 15)):
                iy = out_im142.height - py
                a = in_im142.getpixel((px, iy))
                b = out_im142.getpixel((px, iy))
                assert max(abs(u - v) for u, v in zip(a, b)) <= 1, (
                    f"P14-2 {op.decode()} at {(px, py)}: input {a} != output {b}"
                )
            # The hollow interior (center) must not be filled.
            hole = out_im142.getpixel((x + 20, out_im142.height - (y + 15)))
            if op in (b"S", b"s"):
                assert max(hole) <= 1, f"P14-2 {op.decode()}: stroke filled the hole"
        print("PASS [P14-2] WU-14-02: re close path preserves all stroke edges")

        # [P14-3] Escaped resource names /G#531, /GS#31, /CS#31 resolve in both
        # the resource maps and content stream lookups. Both encodings of GS1
        # are tested separately (they are the same decoded PDF name and cannot
        # coexist as duplicate keys in one resource dictionary).
        for gs_key in (b"G#531", b"GS#31"):
            tag = f"p14_escaped_resource_{gs_key.decode().replace('#', '_')}"
            pdf_p143 = build_pdf([
                b"<< /Type /Catalog /Pages 2 0 R >>",
                b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
                b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] "
                b"/Resources << /ExtGState << /" + gs_key + b" 5 0 R >> "
                b"/ColorSpace << /CS#31 6 0 R >> >> /Contents 4 0 R >>",
                stream_obj(b"q /" + gs_key + b" gs /CS#31 cs 0.5 scn 20 20 60 60 re f Q\n"),
                b"<< /Type /ExtGState /ca 0.5 >>",
                b"[/Separation /PANTONE#20485#20C /DeviceCMYK 7 0 R]",
                b"<< /FunctionType 2 /Domain [0 1] /C0 [0 0 0 0] /C1 [0 0.95 1 0] /N 1 >>",
            ])
            r_p143, out_p143 = run_flatten(
                bin_path, tmp, tag, pdf_p143,
                extra_args=["--spot-policy", "preserve"],
            )
            assert r_p143.returncode == 0, f"P14-3 escaped resources failed: {r_p143.stderr}"
            q_p143 = to_qdf(tmp, tag, out_p143)
            assert_x1a_clean("P14-3", q_p143)
            compare_gs_tiff32(f"p14_3_{tag}", os.path.join(tmp, f"{tag}.in.pdf"), out_p143)
        print("PASS [P14-3] WU-14-03: escaped ExtGState/XObject/ColorSpace names resolved")

        # [P14-4] 3 Tr (invisible) and 7 Tr (clip-only) must not produce
        # phantom glyphs in the 7 Tr glyph-clip plane emitter.
        for trm in (b"3", b"7"):
            tag = f"p14_tr{trm.decode()}_no_phantom"
            pdf_p144 = build_pdf([
                b"<< /Type /Catalog /Pages 2 0 R >>",
                b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
                b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 100] "
                b"/Resources << /Font << /F1 5 0 R >> /ColorSpace << /CS1 6 0 R >> >> "
                b"/Contents 4 0 R >>",
                stream_obj(
                    b"q 0 0.5 0 0 k 0 0 200 100 re f Q\n"
                    b"q /CS1 cs 1 scn BT /F1 36 Tf 1 0 0 1 20 30 Tm "
                    + trm + b" Tr (PHANTOM) Tj ET Q\n"
                ),
                b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
                b"[/Separation /PANTONE#20485#20C /DeviceCMYK 7 0 R]",
                b"<< /FunctionType 2 /Domain [0 1] /C0 [0 0 0 0] /C1 [0 0.95 1 0] /N 1 >>",
            ])
            r_p144, out_p144 = run_flatten(
                bin_path, tmp, tag, pdf_p144,
                extra_args=["--spot-policy", "preserve"],
            )
            assert r_p144.returncode == 0, f"P14-4 {trm.decode()} Tr failed: {r_p144.stderr}"
            assert_x1a_clean(f"P14-4 {trm.decode()} Tr", to_qdf(tmp, tag, out_p144))
            compare_gs_tiff32(f"p14_4_{trm.decode()}", os.path.join(tmp, f"{tag}.in.pdf"), out_p144)
        print("PASS [P14-4] WU-14-04: 3 Tr and 7 Tr produce no phantom glyphs")

        # [P14-5] /Separation /None + ca=0.5 over Magenta must not knock out
        # the underlying Magenta plate or emit a /None colorant.
        pdf_p145 = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] "
            b"/Resources << /ExtGState << /GS1 6 0 R >> /ColorSpace << /CS1 5 0 R >> >> "
            b"/Contents 4 0 R >>",
            stream_obj(
                b"q 0 1 0 0 k 0 0 100 100 re f Q\n"
                b"q /GS1 gs /CS1 cs 1 scn 20 20 60 60 re f Q\n"
            ),
            b"[/Separation /None /DeviceCMYK 7 0 R]",
            b"<< /Type /ExtGState /ca 0.5 >>",
            b"<< /FunctionType 2 /Domain [0 1] /C0 [0 0 0 0] /C1 [0 1 0 0] /N 1 >>",
        ])
        r_p145, out_p145 = run_flatten(
            bin_path, tmp, "p14_none_separation", pdf_p145,
            extra_args=["--spot-policy", "preserve"],
        )
        assert r_p145.returncode == 0, f"P14-5 /None separation failed: {r_p145.stderr}"
        q_p145 = to_qdf(tmp, "p14_none_separation", out_p145)
        assert not re.search(rb"/DeviceN(?:(?!\]\]).){0,300}/None", q_p145, re.S), (
            "P14-5: /None leaked into an output /DeviceN colorant list"
        )
        content145 = re.search(rb"stream\n(.*?)\nendstream", q_p145, re.S)
        assert content145 is not None and b"/None" not in content145.group(1), (
            "P14-5: /None colorant emitted in content stream"
        )
        compare_gs_tiff32("p14_5", os.path.join(tmp, "p14_none_separation.in.pdf"), out_p145)
        out_p145_im = render_tiff32nc(tmp, "p14_none_separation_out", out_p145)
        magenta_px = list(out_p145_im.getpixel((50, 50)))
        assert magenta_px[1] >= 250, f"P14-5: Magenta was knocked out by /None: {magenta_px}"
        print("PASS [P14-5] WU-14-05: /Separation /None skipped and no /None output")

        # [P14-6] Non-identity /TR and /TR2 transfer functions must fail closed.
        for tr_key in (b"/TR", b"/TR2"):
            tag = f"p14_nonidentity_{tr_key.decode()[1:].lower()}"
            pdf_p146 = build_pdf([
                b"<< /Type /Catalog /Pages 2 0 R >>",
                b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
                b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] "
                b"/Resources << /ExtGState << /GS1 5 0 R >> >> /Contents 4 0 R >>",
                stream_obj(b"q /GS1 gs 0 0 0 1 k 10 10 20 20 re f Q\n"),
                b"<< /Type /ExtGState " + tr_key + b" 6 0 R >>",
                stream_obj(b"{ 1 exch sub }",
                           b"/Type /Function /FunctionType 4 /Domain [0 1] /Range [0 1]"),
            ])
            r_p146, _ = run_flatten(bin_path, tmp, tag, pdf_p146)
            assert r_p146.returncode != 0, (
                f"P14-6: non-identity {tr_key.decode()} was accepted"
            )
            assert "transfer" in r_p146.stderr and tr_key.decode() in r_p146.stderr, (
                f"P14-6 {tr_key.decode()}: expected fail-closed transfer error, got: {r_p146.stderr!r}"
            )
        print("PASS [P14-6] WU-14-06: non-identity /TR and /TR2 rejected fail-closed")

        # [P14-7] Semi-transparent spot text over 100% Cyan preserves the
        # 50% composited Cyan process channel (no knockout).
        pdf_p147 = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 100] "
            b"/Resources << /Font << /F1 5 0 R >> /ExtGState << /GS1 6 0 R >> "
            b"/ColorSpace << /CS1 7 0 R >> >> /Contents 4 0 R >>",
            stream_obj(
                b"q 1 0 0 0 k 0 0 200 100 re f Q\n"
                b"q /GS1 gs /CS1 cs 1 scn BT /F1 36 Tf 1 0 0 1 20 30 Tm (SPOT) Tj ET Q\n"
            ),
            b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
            b"<< /Type /ExtGState /ca 0.5 >>",
            b"[/Separation /PANTONE#20485#20C /DeviceCMYK 8 0 R]",
            b"<< /FunctionType 2 /Domain [0 1] /C0 [0 0 0 0] /C1 [0 0.95 1 0] /N 1 >>",
        ])
        r_p147, out_p147 = run_flatten(
            bin_path, tmp, "p14_spot_text_over_cyan", pdf_p147,
            extra_args=["--spot-policy", "preserve"],
        )
        assert r_p147.returncode == 0, f"P14-7 spot text over Cyan failed: {r_p147.stderr}"
        q_p147 = to_qdf(tmp, "p14_spot_text_over_cyan", out_p147)
        assert_x1a_clean("P14-7", q_p147)
        assert b"/DeviceN" in q_p147, "P14-7: expected N-channel DeviceN output for spot text over Cyan"
        in_plates147 = render_gs_plates(
            "p14_7_in", os.path.join(tmp, "p14_spot_text_over_cyan.in.pdf")
        )
        out_plates147 = render_gs_plates("p14_7_out", out_p147)
        assert sorted(in_plates147) == sorted(out_plates147), (
            f"P14-7: plate set changed: {sorted(in_plates147)} != {sorted(out_plates147)}"
        )
        in_cyan = in_plates147["o(Cyan).tif"]
        out_cyan = out_plates147["o(Cyan).tif"]
        in_spot = in_plates147["o(PANTONE 485 C).tif"]
        out_spot = out_plates147["o(PANTONE 485 C).tif"]
        # tiffsep process/spot plates use 0=full ink, 255=no ink here. Find an
        # interior glyph pixel with ~50% Cyan and verify the output preserves
        # both the 50% process Cyan and the 50% spot plate there.
        interior = None
        for y in range(in_cyan.height):
            for x in range(in_cyan.width):
                if 118 <= in_cyan.getpixel((x, y)) <= 138 and 118 <= in_spot.getpixel((x, y)) <= 138:
                    interior = (x, y)
                    break
            if interior is not None:
                break
        assert interior is not None, "P14-7: no semi-transparent glyph interior found in GS input"
        ic = in_cyan.getpixel(interior)
        oc = out_cyan.getpixel(interior)
        isp = in_spot.getpixel(interior)
        osp = out_spot.getpixel(interior)
        assert abs(ic - oc) <= 1, (
            f"P14-7: Cyan at glyph interior changed ({ic} -> {oc}) at {interior}"
        )
        assert abs(isp - osp) <= 1, (
            f"P14-7: spot plate at glyph interior changed ({isp} -> {osp}) at {interior}"
        )
        assert 118 <= oc <= 138, f"P14-7: Cyan knockout not fixed, got {oc} at {interior}"
        assert out_cyan.getpixel((10, 10)) == in_cyan.getpixel((10, 10)) == 0, (
            "P14-7: 100% Cyan backdrop was altered"
        )
        print("PASS [P14-7] WU-14-07: semi-transparent spot text over Cyan preserves 50% process channel")

        # [P14-8] The `"` operator sets Tw/Tc; fail closed to raster so the
        # Ghostscript rendering (including line/word spacing) matches exactly.
        pdf_p148 = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 100] "
            b"/Resources << /Font << /F1 5 0 R >> /ExtGState << /GS1 6 0 R >> >> "
            b"/Contents 4 0 R >>",
            stream_obj(
                b"q /GS1 gs BT /F1 24 Tf 1 0 0 1 20 30 Tm 1 2 (EF) \" ET Q\n"
            ),
            b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
            b"<< /Type /ExtGState /ca 0.5 >>",
        ])
        r_p148, out_p148 = run_flatten(bin_path, tmp, "p14_quote_operator", pdf_p148)
        assert r_p148.returncode == 0, f"P14-8 quote operator failed: {r_p148.stderr}"
        # The fail-closed path rasterizes at the flatten DPI (150), so compare
        # both input and output at that same DPI for exact glyph alignment.
        ims148 = {}
        for tag, path in (("in", os.path.join(tmp, "p14_quote_operator.in.pdf")),
                          ("out", out_p148)):
            tif = os.path.join(tmp, f"p14_8_{tag}_150.tif")
            subprocess.run(
                ["gs", "-q", "-dNOPAUSE", "-dBATCH", "-sDEVICE=tiff32nc",
                 "-r150", f"-sOutputFile={tif}", path],
                check=True,
                capture_output=True,
            )
            ims148[tag] = Image.open(tif).convert("CMYK")
        max_delta148 = max(
            abs(a - b)
            for pa, pb in zip(ims148["in"].getdata(), ims148["out"].getdata())
            for a, b in zip(pa, pb)
        )
        assert max_delta148 <= 1, (
            f"P14-8: quote operator flatten delta {max_delta148} > 1/255"
        )
        print("PASS [P14-8] WU-14-08: quote operator spacing preserved via raster path")

        # [P14-9] Duplicate DeviceN colorant names must fail closed (rc=1).
        pdf_p149 = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] "
            b"/Resources << /ColorSpace << /CS1 5 0 R >> >> /Contents 4 0 R >>",
            stream_obj(b"q /CS1 cs 0.5 scn 10 10 50 50 re f Q\n"),
            b"[/DeviceN [/SpotA /SpotA] /DeviceCMYK 6 0 R]",
            b"<< /FunctionType 2 /Domain [0 1] /C0 [0 0 0 0] /C1 [1 0 0 0] /N 1 >>",
        ])
        r_p149, _ = run_flatten(
            bin_path, tmp, "p14_duplicate_devicen", pdf_p149,
            extra_args=["--spot-policy", "preserve"],
        )
        assert r_p149.returncode != 0, "P14-9: duplicate DeviceN colorant names were accepted"
        assert "DeviceN" in r_p149.stderr and "duplicate" in r_p149.stderr.lower(), (
            f"P14-9: expected duplicate DeviceN error, got: {r_p149.stderr!r}"
        )
        print("PASS [P14-9] WU-14-09: duplicate DeviceN colorants rejected fail-closed")

        # [P14.1-1] Hex-escaped `/Separation /#4eone` and `/N#6fn#65` must be
        # recognized as `/None` no-op plates without knocking out backdrop CMYK.
        for label, escaped_name in (("hex_4eone", b"/#4eone"), ("hex_N6fn65", b"/N#6fn#65")):
            pdf_p141_1 = build_pdf([
                b"<< /Type /Catalog /Pages 2 0 R >>",
                b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
                b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] "
                b"/Resources << /ColorSpace << /CSN 5 0 R >> "
                b"/ExtGState << /GS1 6 0 R >> >> /Contents 4 0 R >>",
                stream_obj(
                    b"0 1 0 0 k 0 0 100 100 re f\n"
                    b"q /GS1 gs /CSN cs 1 scn 20 20 60 60 re f Q\n"
                ),
                b"[/Separation " + escaped_name + b" /DeviceCMYK 7 0 R]",
                b"<< /Type /ExtGState /ca 0.5 >>",
                b"<< /FunctionType 2 /Domain [0 1] /C0 [0 0 0 0] /C1 [1 0 0 0] /N 1 >>",
            ])
            r_p141_1, out_p141_1 = run_flatten(
                bin_path, tmp, f"p141_{label}", pdf_p141_1,
                extra_args=["--spot-policy", "preserve"],
            )
            assert r_p141_1.returncode == 0, f"P14.1-1 {label} failed: {r_p141_1.stderr}"
            q_p141_1 = to_qdf(tmp, f"p141_{label}", out_p141_1)
            assert b"/Separation /None" not in q_p141_1, (
                f"P14.1-1 {label}: emitted /Separation /None plate"
            )
            tif_p141_1 = os.path.join(tmp, f"p141_{label}.tif")
            subprocess.run(
                ["gs", "-q", "-dNOPAUSE", "-dBATCH", "-sDEVICE=tiff32nc",
                 "-r72", f"-sOutputFile={tif_p141_1}", out_p141_1],
                check=True,
                capture_output=True,
            )
            im_p141_1 = Image.open(tif_p141_1).convert("CMYK")
            cx, cy = im_p141_1.size[0] // 2, im_p141_1.size[1] // 2
            cmyk_center = im_p141_1.getpixel((cx, cy))
            assert cmyk_center[1] == 255, (
                f"P14.1-1 {label}: backdrop Magenta knocked out at center: {cmyk_center}"
            )
        print("PASS [P14.1-1] WU-14.1-05: hex-escaped /Separation /None does not knock out backdrop")

        # [P14.1-2] Duplicate /DeviceN inside a Form XObject /Resources must fail closed.
        for label, names in (("dup", b"[/SpotA /SpotA]"), ("esc_dup", b"[/SpotA /Spot#41]")):
            form_stream = stream_obj(
                b"q /CS1 cs 0.5 scn 10 10 50 50 re f Q\n",
                b"/Type /XObject /Subtype /Form /BBox [0 0 100 100] "
                b"/Resources << /ColorSpace << /CS1 6 0 R >> >>",
            )
            pdf_p141_2 = build_pdf([
                b"<< /Type /Catalog /Pages 2 0 R >>",
                b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
                b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] "
                b"/Resources << /XObject << /Fm1 5 0 R >> >> /Contents 4 0 R >>",
                stream_obj(b"q /Fm1 Do Q\n"),
                form_stream,
                b"[/DeviceN " + names + b" /DeviceCMYK 7 0 R]",
                b"<< /FunctionType 2 /Domain [0 1] /C0 [0 0 0 0] /C1 [1 0 0 0] /N 1 >>",
            ])
            r_p141_2, _ = run_flatten(
                bin_path, tmp, f"p141_form_devicen_{label}", pdf_p141_2,
                extra_args=["--spot-policy", "preserve"],
            )
            assert r_p141_2.returncode != 0, (
                f"P14.1-2 {label}: Form XObject duplicate DeviceN was accepted"
            )
            assert "DeviceN" in r_p141_2.stderr and "duplicate" in r_p141_2.stderr.lower(), (
                f"P14.1-2 {label}: unexpected error: {r_p141_2.stderr!r}"
            )
        print("PASS [P14.1-2] WU-14.1-06: Form XObject duplicate DeviceN rejected fail-closed")

        # [P14.1-3] ISO 32000-1 Table 58: /TR /Default is rejected; /TR /Identity /TR2 /Default is accepted.
        pdf_p141_3_bad = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] "
            b"/Resources << /ExtGState << /GS1 5 0 R >> >> /Contents 4 0 R >>",
            stream_obj(b"q /GS1 gs 0 1 0 0 k 10 10 50 50 re f Q\n"),
            b"<< /Type /ExtGState /TR /Default >>",
        ])
        r_p141_3_bad, _ = run_flatten(bin_path, tmp, "p141_tr_default_bad", pdf_p141_3_bad)
        assert r_p141_3_bad.returncode != 0, "P14.1-3: /TR /Default was accepted"
        pdf_p141_3_ok = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] "
            b"/Resources << /ExtGState << /GS1 5 0 R >> >> /Contents 4 0 R >>",
            stream_obj(b"q /GS1 gs 0 1 0 0 k 10 10 50 50 re f Q\n"),
            b"<< /Type /ExtGState /TR /Identity /TR2 /Default >>",
        ])
        r_p141_3_ok, _ = run_flatten(bin_path, tmp, "p141_tr2_default_ok", pdf_p141_3_ok)
        assert r_p141_3_ok.returncode == 0, (
            f"P14.1-3: /TR /Identity /TR2 /Default was rejected: {r_p141_3_ok.stderr!r}"
        )
        print("PASS [P14.1-3] WU-14.1-07: /TR /Default rejected while /TR2 /Default accepted")

        print("ALL 60 AUDIT-FIX REGRESSION CHECKS + PATCH 12 / 12.1 / 13 / 13.1 / 14 / 14.1 REGRESSION CHECKS PASSED")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
