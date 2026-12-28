#!/usr/bin/env python3
"""WU-13: 10-scenario PDF/X-1a:2001 regression suite for flatten-pdf.

Exercises WU-01..WU-12 end to end in PDF/X-1a mode, qpdf --check,
pdftotext, transicc, and Ghostscript tiff32nc / tiffsep verification.
"""

from __future__ import annotations

import glob
import os
import re
import subprocess
import sys
import tempfile
import zlib

FORBIDDEN_TRANSP_KEYS = (
    b"/ca",
    b"/CA",
    b"/BM",
    b"/SMask",
    b"/Matte",
    b"/HTP",
    b"/AIS",
    b"/TK",
    b"/SMaskInData",
    b"/Group",
)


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
    extra_args: list[str] | None = None,
) -> tuple[subprocess.CompletedProcess[str], str]:
    inp = os.path.join(tmp, f"{name}.in.pdf")
    out = os.path.join(tmp, f"{name}.out.pdf")
    with open(inp, "wb") as f:
        f.write(pdf_bytes)
    cmd = [bin_path, "flatten", inp, out, "150", "100"] + (extra_args or [])
    r = subprocess.run(cmd, capture_output=True, text=True)
    return r, out


def check_x1a_clean(tmp: str, name: str, pdf_path: str, check_all_streams: bool = True) -> bytes:
    chk = subprocess.run(["qpdf", "--check", pdf_path], capture_output=True, text=True)
    assert chk.returncode in (0, 3), f"{name}: qpdf --check failed: {chk.stderr}"
    qp = os.path.join(tmp, f"{name}.qdf")
    subprocess.run(
        ["qpdf", "--qdf", "--object-streams=disable", pdf_path, qp],
        capture_output=True,
        check=True,
    )
    q = open(qp, "rb").read()
    for key in FORBIDDEN_TRANSP_KEYS:
        pat = re.escape(key) + rb"(?![A-Za-z0-9_])"
        assert not re.search(pat, q), f"{name}: leaked forbidden key {key.decode()}"
    if check_all_streams:
        assert not re.search(rb"(?<![A-Za-z0-9_])(rg|RG)(?![A-Za-z0-9_])", q), (
            f"{name}: leaked DeviceRGB operator (rg/RG)"
        )
    else:
        m = re.search(rb"%% Contents for page 1\n.*?stream\n(.*?)\nendstream", q, re.S)
        assert m, f"{name}: missing page 1 content stream"
        assert not re.search(rb"(?<![A-Za-z0-9_])(rg|RG)(?![A-Za-z0-9_])", m.group(1)), (
            f"{name}: page 1 leaked DeviceRGB operator (rg/RG)"
        )
    return q


def main() -> int:
    if len(sys.argv) < 2:
        print("usage: pdfx1a_regression.py <flatten-pdf-bin> [icc-path]", file=sys.stderr)
        return 2
    bin_path = sys.argv[1]
    icc_path = (
        sys.argv[2]
        if len(sys.argv) >= 3
        else os.path.join(os.path.dirname(bin_path), "..", "icc", "ISOcoated_v2_eci.icc")
    )

    with tempfile.TemporaryDirectory() as tmp:
        # Scenario 1: Opaque CMYK + K100 hex Tj + vector line preserved untouched
        cmyk_img = zlib.compress(bytes([255, 0, 0, 0] * 4))
        s1 = (
            b"q 40 0 0 40 20 20 cm /Im1 Do Q\n"
            b"0 0 0 1 k 10 100 m 200 100 l S\n"
            b"BT /F1 12 Tf 1 0 0 1 20 140 Tm <414243> Tj ET\n"
        )
        pdf1 = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] "
            b"/Resources << /XObject << /Im1 5 0 R >> /Font << /F1 6 0 R >> >> "
            b"/Contents 4 0 R >>",
            stream_obj(s1),
            stream_obj(cmyk_img, b"/Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceCMYK /BitsPerComponent 8 /Filter /FlateDecode"),
            b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
        ])
        r, out1 = run_flatten(bin_path, tmp, "s1_opaque", pdf1, [])
        assert r.returncode == 0, f"S1 failed: {r.stderr}"
        q1 = check_x1a_clean(tmp, "s1_opaque", out1)
        assert (b"<414243> Tj" in q1 or b"(ABC) Tj" in q1) and b"0 0 0 1 k" in q1
        print("PASS [1/13]: opaque K100 hex Tj + CMYK image + vector preserved")

        # Scenario 2: Background-less transparent PNG (/SMask) + disjoint K100 text (WU-01/WU-09)
        rgb_img = zlib.compress(bytes([255, 0, 0] * 4))
        smask_img = zlib.compress(bytes([128] * 4))
        s2 = (
            b"q 60 0 0 60 20 500 cm /Im1 Do Q\n"
            b"q 0 0 0 1 k BT /F1 12 Tf 1 0 0 1 100 100 Tm (HELLO) Tj ET Q\n"
        )
        pdf2 = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 600] "
            b"/Resources << /XObject << /Im1 5 0 R >> /Font << /F1 7 0 R >> >> "
            b"/Contents 4 0 R >>",
            stream_obj(s2),
            stream_obj(rgb_img, b"/Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /SMask 6 0 R"),
            stream_obj(smask_img, b"/Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode"),
            b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
        ])
        r, out2 = run_flatten(bin_path, tmp, "s2_partial", pdf2, [])
        assert r.returncode == 0, f"S2 failed: {r.stderr}"
        q2 = check_x1a_clean(tmp, "s2_partial", out2)
        assert b"0 0 0 1 k" in q2
        txt2 = subprocess.run(["pdftotext", out2, "-"], capture_output=True, text=True).stdout
        assert "HELLO" in txt2, f"S2 lost text: {txt2!r}"
        print("PASS [2/13]: transparent /SMask + disjoint K100 text partial raster")

        # Scenario 3: Image /Group + Tiling Pattern transparency (WU-02)
        img1 = zlib.compress(bytes([0, 200, 0]))
        pat = b"/GS1 gs 1 0 0 rg 0 0 10 10 re f\n"
        s3 = b"q 20 0 0 20 10 10 cm /Im1 Do Q\n/Pattern cs /P1 scn 100 100 50 50 re f\n"
        pdf3 = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] "
            b"/Resources << /XObject << /Im1 5 0 R >> /Pattern << /P1 6 0 R >> >> "
            b"/Contents 4 0 R >>",
            stream_obj(s3),
            stream_obj(img1, b"/Type /XObject /Subtype /Image /Width 1 /Height 1 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /Group << /S /Transparency /I true >>"),
            stream_obj(pat, b"/Type /Pattern /PatternType 1 /PaintType 1 /TilingType 1 /BBox [0 0 10 10] /XStep 10 /YStep 10 /Resources << /ExtGState << /GS1 7 0 R >> >> /Group << /S /Transparency >>"),
            b"<< /Type /ExtGState /ca 0.5 >>",
        ])
        r, out3 = run_flatten(bin_path, tmp, "s3_group_pat", pdf3, [])
        assert r.returncode == 0, f"S3 failed: {r.stderr}"
        check_x1a_clean(tmp, "s3_group_pat", out3, check_all_streams=False)
        print("PASS [3/13]: Image /Group + Tiling Pattern transparency scrubbed")

        # Scenario 4: Incremental /Prev xref + /Contents [4 0 R 5 0 R] (WU-03)
        base = bytearray(build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] "
            b"/Resources << /ExtGState << /GS1 6 0 R >> >> /Contents [4 0 R 5 0 R] >>",
            stream_obj(b"1 0 0 0 k 0 0 50 50 re f\n"),
            stream_obj(b"/GS1 gs 0 1 0 0 k 0 0 50 50 re f\n"),
            b"<< /Type /ExtGState /ca 0.5 >>",
        ]))
        prev_off = int(re.search(rb"startxref\n(\d+)", base).group(1))
        upd_off = len(base)
        upd_obj = b"4 0 obj\n" + stream_obj(b"0 0 1 0 k 0 0 50 50 re f\n") + b"\nendobj\n"
        base += upd_obj
        xref2 = len(base)
        base += (
            f"xref\n4 1\n{upd_off:010d} 00000 n \n"
            f"trailer\n<< /Size 7 /Root 1 0 R /Prev {prev_off} >>\n"
            f"startxref\n{xref2}\n%%EOF\n"
        ).encode("latin1")
        r, out4 = run_flatten(bin_path, tmp, "s4_prev", bytes(base), [])
        assert r.returncode == 0, f"S4 failed: {r.stderr}"
        q4 = check_x1a_clean(tmp, "s4_prev", out4)
        assert b"0 0.5 0.5 0 k" in q4, f"S4 did not use latest /Prev stream: {q4.decode('latin1')}"
        print("PASS [4/13]: incremental /Prev xref + /Contents array")

        # Scenario 5: Indirect /Resources, /ColorSpace, /Shading + inherited /MediaBox (WU-04)
        pdf5 = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 /MediaBox [0 0 100 100] >>",
            b"<< /Type /Page /Parent 2 0 R /Resources 5 0 R /Contents 4 0 R >>",
            stream_obj(b"/GS1 gs /Sh1 sh\n"),
            b"<< /ExtGState << /GS1 6 0 R >> /Shading 7 0 R /ColorSpace 10 0 R >>",
            b"<< /Type /ExtGState /ca 0.5 >>",
            b"<< /Sh1 8 0 R >>",
            b"<< /ShadingType 2 /ColorSpace /DeviceCMYK /Coords [0 0 100 0] /Extend [true true] /Function 9 0 R >>",
            b"<< /FunctionType 2 /Domain [0 1] /C0 [1 0 0 0] /C1 [1 0 0 0] /N 1 >>",
            b"<< /Spot1 [/Separation /BrandBlue /DeviceCMYK 9 0 R] >>",
        ])
        r, out5 = run_flatten(bin_path, tmp, "s5_indirect", pdf5, [])
        assert r.returncode == 0, f"S5 failed: {r.stderr}"
        q5 = check_x1a_clean(tmp, "s5_indirect", out5)
        assert b"0.5 0 0 0 k" in q5, f"S5 constant shading not resolved: {q5.decode('latin1')}"
        print("PASS [5/13]: indirect /Resources /ColorSpace /Shading + inherited /MediaBox")

        # Scenario 6: Consecutive gs (omitted keys preserved) + compound re + q/Q (WU-05)
        s6 = b"/GS1 gs /GS2 gs 0 0 0 1 k 10 10 30 30 re 50 10 30 30 re f\n"
        pdf6 = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] "
            b"/Resources << /ExtGState << /GS1 5 0 R /GS2 6 0 R >> >> /Contents 4 0 R >>",
            stream_obj(s6),
            b"<< /Type /ExtGState /ca 0.5 >>",
            b"<< /Type /ExtGState /op true /TK true >>",
        ])
        r, out6 = run_flatten(bin_path, tmp, "s6_gs", pdf6, [])
        assert r.returncode == 0, f"S6 failed: {r.stderr}"
        q6 = check_x1a_clean(tmp, "s6_gs", out6)
        assert b"0 0 0 0.5 k" in q6 and q6.count(b" m\n") >= 2
        print("PASS [6/13]: consecutive gs preserves /ca + compound re")

        # Scenario 7: CMYK Multiply/Screen + /OPM 0 vs /OPM 1 + GS tiff32nc check (WU-06)
        for opm, expected in [(0, b"0.5 0.5 0 0 k"), (1, b"1 0.5 0 0 k")]:
            pdf7 = build_pdf([
                b"<< /Type /Catalog /Pages 2 0 R >>",
                b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
                b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] "
                b"/Resources << /ExtGState << /GS1 5 0 R >> >> /Contents 4 0 R >>",
                stream_obj(b"1 0 0 0 k 0 0 100 100 re f\n/GS1 gs 0 1 0 0 k 0 0 100 100 re f\n"),
                f"<< /Type /ExtGState /op true /OPM {opm} /ca 0.5 >>".encode(),
            ])
            r, out7 = run_flatten(bin_path, tmp, f"s7_opm{opm}", pdf7, [])
            assert r.returncode == 0, f"S7 OPM {opm} failed: {r.stderr}"
            q7 = check_x1a_clean(tmp, f"s7_opm{opm}", out7)
            assert expected in q7
        tif7 = os.path.join(tmp, "s7.tif")
        gs7 = subprocess.run(
            ["gs", "-q", "-dNOPAUSE", "-dBATCH", "-sDEVICE=tiff32nc", "-r72", f"-sOutputFile={tif7}", out7],
            capture_output=True, text=True,
        )
        assert gs7.returncode == 0 and os.path.exists(tif7), f"S7 gs tiff32nc failed: {gs7.stderr}"
        print("PASS [7/13]: CMYK /OPM 0 vs 1 + Ghostscript tiff32nc")

        # Scenario 8: ICC accuracy vs transicc -t 1 -b (WU-07)
        ti = subprocess.run(
            ["transicc", "-t", "1", "-b", "-i", "*sRGB", "-o", icc_path],
            input="0 0 0\n255 0 0\n",
            capture_output=True,
            text=True,
            check=True,
        )
        nums = [float(x) for x in re.findall(r"[CMYK]=([0-9.]+)", ti.stdout)]
        assert len(nums) == 8, f"S8 unexpected transicc output: {ti.stdout}"
        exp_blk = [round(v * 255 / 100) for v in nums[:4]]
        pdf8 = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 60 60] "
            b"/Resources << /ExtGState << /GS1 5 0 R >> >> /Contents 4 0 R >>",
            stream_obj(b"/GS1 gs 0 0 0 rg 0 0 60 60 re f\n"),
            b"<< /Type /ExtGState /ca 1 /BM /Multiply >>",
        ])
        r, out8 = run_flatten(bin_path, tmp, "s8_icc", pdf8, ["--icc", icc_path])
        assert r.returncode == 0, f"S8 failed: {r.stderr}"
        check_x1a_clean(tmp, "s8_icc", out8)
        tif8 = os.path.join(tmp, "s8.tif")
        subprocess.run(
            ["gs", "-q", "-dNOPAUSE", "-dBATCH", "-sDEVICE=tiff32nc", "-r72", f"-sOutputFile={tif8}", out8],
            check=True,
        )
        from PIL import Image
        px = list(Image.open(tif8).getpixel((30, 30)))
        max_d = max(abs(px[i] - exp_blk[i]) for i in range(4))
        assert max_d <= 2, f"S8 ICC delta={max_d} px={px} exp={exp_blk}"
        print(f"PASS [8/13]: ICC accuracy vs transicc -t 1 -b (max_diff={max_d}/255)")

        # Scenario 9: DeviceGray (g) + DeviceCMYK overlap -> 0 rg/RG (WU-08)
        pdf9 = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] "
            b"/Resources << /ExtGState << /GS1 5 0 R >> >> /Contents 4 0 R >>",
            stream_obj(b"1 0 0 0 k 0 0 100 100 re f\n/GS1 gs 0.2 g 0 0 100 100 re f\n"),
            b"<< /Type /ExtGState /ca 0.5 >>",
        ])
        r, out9 = run_flatten(bin_path, tmp, "s9_gray", pdf9, [])
        assert r.returncode == 0, f"S9 failed: {r.stderr}"
        q9 = check_x1a_clean(tmp, "s9_gray", out9)
        assert b"0.5 0 0 0.4 k" in q9
        print("PASS [9/13]: DeviceGray + DeviceCMYK overlap (0 rg/RG)")

        # Scenario 10: Spot Separation (Type 2, 0, 4) + CMYK transparent overlap
        # under --spot-policy preserve vs convert-to-process + GS tiffsep plate check (WU-11/WU-12)
        lut = bytes([0, 0, 0, 0, 0, 255, 255, 0])  # t=0 -> 0,0,0,0; t=1 -> 0,1,1,0
        ps4 = b"{ dup 0.9 mul exch 0.8 mul 0 exch 0 exch pop }"  # fallback replaced below
        ps4 = b"{ 0 exch dup 0.8 mul exch 0.5 mul 0 }"  # (t) -> (0, 0.8t, 0.5t, 0)
        s10 = (
            b"1 0 0 0 k 0 0 100 100 re f\n"
            b"/GS1 gs /CS1 cs 1 scn 20 20 60 60 re f\n"
            b"/CS0 cs 0.5 scn 0 0 30 30 re f\n"
            b"/CS4 cs 0.5 scn 70 70 30 30 re f\n"
        )
        pdf10 = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] "
            b"/Resources << /ExtGState << /GS1 5 0 R >> "
            b"/ColorSpace << /CS1 6 0 R /CS0 8 0 R /CS4 10 0 R >> >> "
            b"/Contents 4 0 R >>",
            stream_obj(s10),
            b"<< /Type /ExtGState /ca 0.5 >>",
            b"[/Separation /PANTONE_186C /DeviceCMYK 7 0 R]",
            b"<< /FunctionType 2 /Domain [0 1] /C0 [0 0 0 0] /C1 [0 1 0.8 0] /N 1 >>",
            b"[/Separation /SpotType0 /DeviceCMYK 9 0 R]",
            stream_obj(lut, b"/FunctionType 0 /Domain [0 1] /Range [0 1 0 1 0 1 0 1] /Size [2] /BitsPerSample 8"),
            b"[/Separation /SpotType4 /DeviceCMYK 11 0 R]",
            stream_obj(ps4, b"/FunctionType 4 /Domain [0 1] /Range [0 1 0 1 0 1 0 1]"),
        ])
        r_p, out10_p = run_flatten(bin_path, tmp, "s10_preserve", pdf10, ["--spot-policy", "preserve"])
        assert r_p.returncode == 0, f"S10 preserve failed: {r_p.stderr}"
        q10_p = check_x1a_clean(tmp, "s10_preserve", out10_p)
        assert b"/DeviceN" in q10_p, f"S10 preserve did not emit /DeviceN: {q10_p.decode('latin1')}"

        sep_dir = os.path.join(tmp, "sep")
        os.makedirs(sep_dir, exist_ok=True)
        sep_out = os.path.join(sep_dir, "s10p.tif")
        subprocess.run(
            ["gs", "-q", "-dNOPAUSE", "-dBATCH", "-sDEVICE=tiffsep", "-r72", f"-sOutputFile={sep_out}", out10_p],
            check=True,
        )
        plates = sorted(os.listdir(sep_dir))
        assert any("PANTONE_186C" in p for p in plates), f"S10 tiffsep missing spot plate: {plates}"

        r_c, out10_c = run_flatten(bin_path, tmp, "s10_convert", pdf10, ["--spot-policy", "convert-to-process"])
        assert r_c.returncode == 0, f"S10 convert failed: {r_c.stderr}"
        q10_c = check_x1a_clean(tmp, "s10_convert", out10_c)
        assert b"/DeviceN" not in q10_c and b" scn" not in q10_c, "S10 convert-to-process leaked spot scn"
        print(f"PASS [10/13]: Spot Type 0/2/4 /DeviceN preserve (tiffsep plates={len(plates)}) vs convert-to-process")

        # Scenario 11: WU-10/H05 — spot text clip uses /Resources/ColorSpace key
        s11 = (
            b"q /GS2 gs /CS_SPOT cs 1 scn "
            b"BT /F1 24 Tf 1 0 0 1 20 40 Tm (SPOT) Tj ET Q\n"
        )
        pdf11 = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 100] "
            b"/Resources << /ExtGState << /GS2 5 0 R >> /Font << /F1 6 0 R >> "
            b"/ColorSpace << /CS_SPOT 7 0 R >> >> /Contents 4 0 R >>",
            stream_obj(s11),
            b"<< /Type /ExtGState /ca 0.5 >>",
            b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
            b"[/Separation /PANTONE#20185#20C /DeviceCMYK 8 0 R]",
            b"<< /FunctionType 2 /Domain [0 1] /C0 [0 0 0 0] /C1 [0 1 0.8 0] /N 1 >>",
        ])
        r, out11 = run_flatten(
            bin_path, tmp, "s11_spot_text_key", pdf11,
            ["--spot-policy", "preserve"],
        )
        assert r.returncode == 0, f"S11 failed: {r.stderr}"
        q11 = check_x1a_clean(tmp, "s11_spot_text_key", out11)
        m11 = re.search(rb"%% Contents for page 1\n.*?stream\n(.*?)\nendstream", q11, re.S)
        assert m11, "S11: missing page 1 content stream"
        content11 = m11.group(1)
        assert b"/CS_SPOT cs" in content11, f"S11: expected /CS_SPOT cs: {content11!r}"
        assert b"/PANTONE" not in content11, (
            f"S11: escaped ink name used as operator resource: {content11!r}"
        )
        print("PASS [11/13]: WU-10/H05 spot text uses /CS_SPOT resource key")

        # Scenario 12: WU-12/H10 — DeviceN tint function honors C0 and exponent N
        s12 = (
            b"1 0 0 0 k 0 0 100 100 re f\n"
            b"/GS1 gs /CS1 cs 0.5 scn 20 20 60 60 re f\n"
            b"/GS2 gs /CS2 cs 0.5 scn 30 30 40 40 re f\n"
        )
        pdf12 = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] "
            b"/Resources << /ExtGState << /GS1 5 0 R /GS2 6 0 R >> "
            b"/ColorSpace << /CS1 7 0 R /CS2 9 0 R >> >> /Contents 4 0 R >>",
            stream_obj(s12),
            b"<< /Type /ExtGState /ca 0.5 >>",
            b"<< /Type /ExtGState /ca 0.5 >>",
            b"[/Separation /SpotOne /DeviceCMYK 8 0 R]",
            b"<< /FunctionType 2 /Domain [0 1] /C0 [0.1 0 0 0] /C1 [0.5 0 0 0] /N 2 >>",
            b"[/Separation /SpotTwo /DeviceCMYK 10 0 R]",
            b"<< /FunctionType 2 /Domain [0 1] /C0 [0 0.2 0 0] /C1 [0 0.6 0 0] /N 1 >>",
        ])
        r, out12 = run_flatten(
            bin_path, tmp, "s12_devicen_tint", pdf12,
            ["--spot-policy", "preserve"],
        )
        assert r.returncode == 0, f"S12 failed: {r.stderr}"
        q12 = check_x1a_clean(tmp, "s12_devicen_tint", out12)
        assert b"/DeviceN" in q12, "S12: missing /DeviceN"
        ps12_streams = re.findall(rb"/FunctionType 4.*?stream\n(.*?)\nendstream", q12, re.S)
        assert ps12_streams, "S12: missing FunctionType 4 tint transform"
        assert any(
            b"2 exp" in p and b"0.1 add" in p and b"0.2 add" in p
            for p in ps12_streams
        ), f"S12: C0/N tint formula missing from Type 4 functions: {ps12_streams!r}"
        s12_tif = os.path.join(tmp, "s12.tif")
        subprocess.run(
            ["gs", "-q", "-dNOPAUSE", "-dBATCH", "-sDEVICE=tiff32nc", "-r72",
             f"-sOutputFile={s12_tif}", out12],
            check=True,
        )
        print("PASS [12/13]: WU-12/H10 DeviceN tint C0/N in Type 4 function")

        # Scenario 13: X1A-I01/I02 — DeviceGray Separation fallback must not
        # emit bogus `1 add` on K when unparsed, and must honor C0/C1/N when valid.
        s13a = (
            b"1 0 0 0 k 0 0 100 100 re f\n"
            b"/GS1 gs /CS1 cs 0.5 scn 20 20 60 60 re f\n"
        )
        pdf13a = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] "
            b"/Resources << /ExtGState << /GS1 5 0 R >> "
            b"/ColorSpace << /CS1 6 0 R >> >> /Contents 4 0 R >>",
            stream_obj(s13a),
            b"<< /Type /ExtGState /ca 0.5 >>",
            b"[/Separation /GrayInline /DeviceGray "
            b"<< /FunctionType 2 /Domain [0 1] /C0 [1] /C1 [0] /N 1 >>]",
        ])
        r, out13a = run_flatten(
            bin_path, tmp, "s13a_gray_inline", pdf13a,
            ["--spot-policy", "preserve"],
        )
        assert r.returncode == 0, f"S13a failed: {r.stderr}"
        q13a = check_x1a_clean(tmp, "s13a_gray_inline", out13a)
        ps13a_streams = re.findall(rb"/FunctionType 4.*?stream\n(.*?)\nendstream", q13a, re.S)
        for p in ps13a_streams:
            assert b" 1 add " not in p, f"S13a: bogus constant K=1 add in Type 4: {p!r}"
        s13a_tif = os.path.join(tmp, "s13a.tif")
        subprocess.run(
            ["gs", "-q", "-dNOPAUSE", "-dBATCH", "-sDEVICE=tiff32nc", "-r72",
             f"-sOutputFile={s13a_tif}", out13a],
            check=True,
        )
        from PIL import Image
        im13a = Image.open(s13a_tif)
        px13a = list(im13a.getpixel((5, 5)))
        assert px13a[0] > 200 and px13a[3] < 10, (
            f"S13a: background pixel corrupted by DeviceGray fallback: {px13a}"
        )

        s13b = (
            b"1 0 0 0 k 0 0 100 100 re f\n"
            b"/GS1 gs /CS1 cs 0.5 scn 20 20 60 60 re f\n"
        )
        pdf13b = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] "
            b"/Resources << /ExtGState << /GS1 5 0 R >> "
            b"/ColorSpace << /CS1 6 0 R >> >> /Contents 4 0 R >>",
            stream_obj(s13b),
            b"<< /Type /ExtGState /ca 0.5 >>",
            b"[/Separation /WarmGray /DeviceGray 7 0 R]",
            b"<< /FunctionType 2 /Domain [0 1] /C0 [0.9] /C1 [0.1] /N 2 >>",
        ])
        r, out13b = run_flatten(
            bin_path, tmp, "s13b_gray_c0n", pdf13b,
            ["--spot-policy", "preserve"],
        )
        assert r.returncode == 0, f"S13b failed: {r.stderr}"
        q13b = check_x1a_clean(tmp, "s13b_gray_c0n", out13b)
        assert b"/DeviceN" in q13b, "S13b: missing /DeviceN"
        ps13b_streams = re.findall(rb"/FunctionType 4.*?stream\n(.*?)\nendstream", q13b, re.S)
        assert ps13b_streams, "S13b: missing FunctionType 4 tint transform"
        assert any(
            b"2 exp" in p and b"0.8 mul" in p and b"0.1 add" in p
            for p in ps13b_streams
        ), f"S13b: DeviceGray C0/C1/N formula missing from Type 4: {ps13b_streams!r}"
        s13b_tif = os.path.join(tmp, "s13b.tif")
        subprocess.run(
            ["gs", "-q", "-dNOPAUSE", "-dBATCH", "-sDEVICE=tiff32nc", "-r72",
             f"-sOutputFile={s13b_tif}", out13b],
            check=True,
        )
        print("PASS [13/13]: X1A-I01/I02 DeviceGray Separation fallback & C0/C1/N verified")

        # --- WU-SC03-05: renderPdf spot / DeviceN / overprint / transparency ---

        def tiffsep_plates(pdf_path: str, tag: str) -> list[str]:
            d = os.path.join(tmp, f"{tag}_sep")
            os.makedirs(d, exist_ok=True)
            subprocess.run(
                ["gs", "-q", "-dNOPAUSE", "-dBATCH", "-sDEVICE=tiffsep", "-r72",
                 f"-sOutputFile={os.path.join(d, 'p.tif')}", pdf_path],
                check=True,
            )
            return sorted(os.listdir(d)), d

        # Scenario 14: input DeviceN/NChannel (process + spot) Type 4 tint +
        # transparency -> preserved output with valid /Attributes.
        tint4_dn = (
            b"{ 8 index 8 index 8 index 8 index "
            b"4 index 1 mul add 3 index 0.8 mul add }"
        )
        s14 = (
            b"/CS_DN cs 0.1 0.2 0.3 0.4 0.5 scn 0 0 100 100 re f\n"
            b"/GS1 gs 0 1 0 0 k 20 20 60 60 re f\n"
        )
        pdf14 = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] "
            b"/Resources << /ColorSpace << /CS_DN 5 0 R >> /ExtGState << /GS1 8 0 R >> >> "
            b"/Contents 4 0 R >>",
            stream_obj(s14),
            b"[/DeviceN [/Cyan /Magenta /Yellow /Black /PANTONE#20185#20C] "
            b"/DeviceCMYK 6 0 R << /Subtype /NChannel "
            b"/Colorants << /PANTONE#20185#20C [/Separation /PANTONE#20185#20C /DeviceCMYK 7 0 R] >> "
            b"/Process << /ColorSpace /DeviceCMYK /Components [/Cyan /Magenta /Yellow /Black] >> >>]",
            stream_obj(tint4_dn, b"/FunctionType 4 /Domain [0 1 0 1 0 1 0 1 0 1] /Range [0 1 0 1 0 1 0 1]"),
            b"<< /FunctionType 2 /Domain [0 1] /C0 [0 0 0 0] /C1 [0 1 0.8 0] /N 1 >>",
            b"<< /Type /ExtGState /ca 0.5 >>",
        ])
        r, out14 = run_flatten(bin_path, tmp, "s14_devicen_nchannel", pdf14, ["--spot-policy", "preserve"])
        assert r.returncode == 0, f"S14 failed: {r.stderr}"
        q14 = check_x1a_clean(tmp, "s14_devicen_nchannel", out14)
        assert b"/Subtype /NChannel" not in q14, "S14: leaked PDF 1.6 /Subtype /NChannel"
        assert b"/Process" not in q14, "S14: leaked PDF 1.6 /Process"
        assert b"/Colorants" in q14, "S14: missing /Colorants"
        m14 = re.search(rb"%% Contents for page 1\n.*?stream\n(.*?)\nendstream", q14, re.S)
        assert m14 and re.search(
            rb"/[A-Za-z0-9]+ cs\s+[\d.]+\s+[\d.]+\s+[\d.]+\s+[\d.]+\s+[\d.]+\s+scn",
            m14.group(1),
        ), f"S14: expected 5-operand scn in content: {m14.group(1) if m14 else b''!r}"
        plates14, _ = tiffsep_plates(out14, "s14")
        assert any("PANTONE 185 C" in p for p in plates14), f"S14 missing spot plate: {plates14}"
        for c in ("Cyan", "Magenta", "Yellow", "Black"):
            assert any(c in p and not p.startswith("p.") for p in plates14), f"S14 missing {c} plate"
        print("PASS [14/18]: DeviceN/NChannel process+spot Type 4 preserve + /Attributes")

        # Scenario 15: spot-only DeviceN [/SpotGold /SpotSilver] + transparency.
        tint4_so = b"{ 1 index 0.8 mul exch 1 index 0.6 mul exch 0 }"
        s15 = (
            b"/CS_DN cs 0.6 0.4 scn 0 0 100 100 re f\n"
            b"/GS1 gs 0 1 0 0 k 20 20 60 60 re f\n"
        )
        pdf15 = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] "
            b"/Resources << /ColorSpace << /CS_DN 5 0 R >> /ExtGState << /GS1 9 0 R >> >> "
            b"/Contents 4 0 R >>",
            stream_obj(s15),
            b"[/DeviceN [/SpotGold /SpotSilver] /DeviceCMYK 6 0 R << /Subtype /DeviceN "
            b"/Colorants << /SpotGold [/Separation /SpotGold /DeviceCMYK 7 0 R] "
            b"/SpotSilver [/Separation /SpotSilver /DeviceCMYK 8 0 R] >> >>]",
            stream_obj(tint4_so, b"/FunctionType 4 /Domain [0 1 0 1] /Range [0 1 0 1 0 1 0 1]"),
            b"<< /FunctionType 2 /Domain [0 1] /C0 [0 0 0 0] /C1 [0 0.8 0.6 0] /N 1 >>",
            b"<< /FunctionType 2 /Domain [0 1] /C0 [0 0 0 0] /C1 [0 0 0 0.9] /N 1 >>",
            b"<< /Type /ExtGState /ca 0.5 >>",
        ])
        r, out15 = run_flatten(bin_path, tmp, "s15_devicen_spotonly", pdf15, ["--spot-policy", "preserve"])
        assert r.returncode == 0, f"S15 failed: {r.stderr}"
        q15 = check_x1a_clean(tmp, "s15_devicen_spotonly", out15)
        assert b"/Subtype /NChannel" not in q15, "S15: leaked PDF 1.6 /Subtype /NChannel"
        assert re.search(
            rb"\[\s*/DeviceN\s*\[\s*/SpotGold\s*/SpotSilver\s*\]", q15
        ), "S15: spot-only DeviceN [/SpotGold /SpotSilver] not emitted"
        assert b"/Colorants" in q15, "S15: missing /Colorants"
        plates15, _ = tiffsep_plates(out15, "s15")
        assert any("SpotGold" in p for p in plates15), f"S15 missing SpotGold: {plates15}"
        assert any("SpotSilver" in p for p in plates15), f"S15 missing SpotSilver: {plates15}"
        print("PASS [15/18]: spot-only DeviceN [/SpotGold /SpotSilver] /Subtype /DeviceN")

        # Scenario 16: overprint /op true /OP true /OPM 1 survives scrub with spot.
        s16 = (
            b"1 0 0 0 k 0 0 100 100 re f\n"
            b"/GS1 gs /CS1 cs 1 scn 0 0 100 100 re f\n"
        )
        pdf16 = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] "
            b"/Resources << /ColorSpace << /CS1 5 0 R >> /ExtGState << /GS1 6 0 R >> >> "
            b"/Contents 4 0 R >>",
            stream_obj(s16),
            b"[/Separation /PANTONE#20185#20C /DeviceCMYK 7 0 R]",
            b"<< /Type /ExtGState /op true /OP true /OPM 1 >>",
            b"<< /FunctionType 2 /Domain [0 1] /C0 [0 0 0 0] /C1 [0 1 0.8 0] /N 1 >>",
        ])
        r, out16 = run_flatten(bin_path, tmp, "s16_overprint_spot", pdf16, ["--spot-policy", "preserve"])
        assert r.returncode == 0, f"S16 failed: {r.stderr}"
        q16 = check_x1a_clean(tmp, "s16_overprint_spot", out16)
        assert b"/op true" in q16 and b"/OP true" in q16 and b"/OPM 1" in q16, \
            "S16: overprint keys not preserved"
        plates16, _ = tiffsep_plates(out16, "s16")
        assert any("PANTONE 185 C" in p for p in plates16), f"S16 missing spot plate: {plates16}"
        print("PASS [16/18]: overprint /op /OP /OPM 1 survives with spot")

        # Scenario 17: renderPdf canonical inline `/Separation` Type 2 shape +
        # tiffsep spot plate density.
        s17 = (
            b"1 0 0 0 k 0 0 100 100 re f\n"
            b"/GS1 gs /CS1 cs 0.5 scn 0 0 100 100 re f\n"
        )
        pdf17 = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] "
            b"/Resources << /ColorSpace << /CS1 5 0 R >> /ExtGState << /GS1 6 0 R >> >> "
            b"/Contents 4 0 R >>",
            stream_obj(s17),
            b"[/Separation /PANTONE#20185#20C /DeviceCMYK "
            b"<< /FunctionType 2 /Domain [0 1] /N 1 /C0 [0 0 0 0] /C1 [0 1 0.8 0] >>]",
            b"<< /Type /ExtGState /ca 0.5 >>",
        ])
        r, out17 = run_flatten(bin_path, tmp, "s17_canonical_sep", pdf17, ["--spot-policy", "preserve"])
        assert r.returncode == 0, f"S17 failed: {r.stderr}"
        q17 = check_x1a_clean(tmp, "s17_canonical_sep", out17)
        assert b"/DeviceN" in q17, "S17: canonical inline Separation not preserved as /DeviceN"
        plates17, d17 = tiffsep_plates(out17, "s17")
        spot_file = next((p for p in plates17 if "PANTONE 185 C" in p), None)
        assert spot_file is not None, f"S17 missing spot plate: {plates17}"
        from PIL import Image
        spot_img = Image.open(os.path.join(d17, spot_file)).convert("L")
        mx = max(spot_img.getdata())
        assert mx > 0, f"S17 spot plate empty (spot lost): max={mx}"
        print(f"PASS [17/18]: canonical inline /Separation Type 2 (spot plate max={mx}/255)")

        # Scenario 18: spot text (translucent) + a translucent shape on the same
        # page — transparency flattening preserves the spot text.
        s18 = (
            b"1 0 0 0 k 0 0 200 100 re f\n"
            b"/GS2 gs /CS_SPOT cs 1 scn BT /F1 24 Tf 1 0 0 1 20 40 Tm (SPOT) Tj ET\n"
            b"/GS1 gs 0 1 0 0 k 150 10 40 80 re f\n"
        )
        pdf18 = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 100] "
            b"/Resources << /ExtGState << /GS1 5 0 R /GS2 6 0 R >> /Font << /F1 7 0 R >> "
            b"/ColorSpace << /CS_SPOT 8 0 R >> >> /Contents 4 0 R >>",
            stream_obj(s18),
            b"<< /Type /ExtGState /ca 0.5 >>",
            b"<< /Type /ExtGState /ca 0.7 >>",
            b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
            b"[/Separation /PANTONE#20185#20C /DeviceCMYK 9 0 R]",
            b"<< /FunctionType 2 /Domain [0 1] /C0 [0 0 0 0] /C1 [0 1 0.8 0] /N 1 >>",
        ])
        r, out18 = run_flatten(bin_path, tmp, "s18_spot_text_transp", pdf18, ["--spot-policy", "preserve"])
        assert r.returncode == 0, f"S18 failed: {r.stderr}"
        q18 = check_x1a_clean(tmp, "s18_spot_text_transp", out18)
        m18 = re.search(rb"%% Contents for page 1\n.*?stream\n(.*?)\nendstream", q18, re.S)
        assert m18, "S18: missing page 1 content stream"
        c18 = m18.group(1)
        assert b" scn" in c18 and b" Tj" in c18, f"S18: spot text lost: {c18!r}"
        assert b"/Separation" in q18, "S18: spot Separation resource lost"
        print("PASS [18/18]: spot text under translucent shape (transparency flattened)")

        # Scenario 19: indirect /DeviceN colourant array, /Attributes, /Process,
        # /Colorants, and non-standard colourant order [/Black /SpotA].
        s19 = b"/GS1 gs /CS_DN cs 0.5 1 scn 0 0 100 100 re f\n"
        pdf19 = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] "
            b"/Resources << /ColorSpace << /CS_DN 5 0 R >> /ExtGState << /GS1 14 0 R >> >> "
            b"/Contents 4 0 R >>",
            stream_obj(s19),
            b"[/DeviceN 7 0 R /DeviceCMYK 6 0 R 8 0 R]",
            stream_obj(b"{ pop pop 0 0 0 0 }", b"/FunctionType 4 /Domain [0 1 0 1] /Range [0 1 0 1 0 1 0 1]"),
            b"[/Black /SpotA]",
            b"<< /Subtype /NChannel /Colorants 9 0 R /Process 10 0 R >>",
            b"<< /SpotA 11 0 R >>",
            b"<< /ColorSpace /DeviceCMYK /Components 12 0 R >>",
            b"[/Separation /SpotA /DeviceCMYK 13 0 R]",
            b"[/Black]",
            b"<< /FunctionType 2 /Domain [0 1] /C0 [0 0 0 0] /C1 [0 1 1 0] /N 1 >>",
            b"<< /Type /ExtGState /ca 0.5 >>",
        ])
        r, out19 = run_flatten(bin_path, tmp, "s19_indirect_devicen", pdf19, ["--spot-policy", "preserve"])
        assert r.returncode == 0, f"S19 failed: {r.stderr}"
        q19 = check_x1a_clean(tmp, "s19_indirect_devicen", out19)
        assert b"/Subtype /NChannel" not in q19, "S19: leaked PDF 1.6 /Subtype /NChannel"
        assert b"/Process" not in q19, "S19: leaked PDF 1.6 /Process"
        assert b"/Colorants" in q19 and b"/DeviceN" in q19, \
            "S19: missing indirect DeviceN/Attributes"
        assert re.search(rb"/DeviceN\s*\[\s*/Cyan\s*/Magenta\s*/Yellow\s*/Black\s*/SpotA\s*\]", q19), \
            "S19: indirect DeviceN colorants / [/Black /SpotA] order not normalized to CMYK+SpotA"
        plates19, d19 = tiffsep_plates(out19, "s19")
        spot19 = next((p for p in plates19 if "SpotA" in p), None)
        black19 = next((p for p in plates19 if "Black" in p), None)
        cyan19 = next((p for p in plates19 if "Cyan" in p), None)
        assert spot19 is not None and black19 is not None and cyan19 is not None, \
            f"S19 missing plates: {plates19}"
        from PIL import Image
        spot19_img = Image.open(os.path.join(d19, spot19)).convert("L")
        black19_img = Image.open(os.path.join(d19, black19)).convert("L")
        cyan19_img = Image.open(os.path.join(d19, cyan19)).convert("L")
        spot19_ink = sum(255 - v for v in spot19_img.getdata()) / (spot19_img.width * spot19_img.height * 255)
        black19_ink = sum(255 - v for v in black19_img.getdata()) / (black19_img.width * black19_img.height * 255)
        cyan19_max_ink = max(255 - v for v in cyan19_img.getdata()) / 255
        assert 0.45 <= spot19_ink <= 0.55, f"S19 SpotA plate expected ~50% after 0.5 alpha: {spot19_ink}"
        assert 0.2 <= black19_ink <= 0.3, f"S19 Black plate expected ~25% after 0.5 alpha: {black19_ink}"
        assert cyan19_max_ink < 0.05, f"S19 Cyan plate expected 0%: {cyan19_max_ink}"
        print("PASS [19/20]: indirect DeviceN array/Attributes/Process/Colorants + [/Black /SpotA] order")

        # Scenario 20: DeviceGray alternate spot in DeviceN; output /Colorants
        # Separation fallback must convert C0/C1 to 4-component CMYK.
        s20 = (
            b"0 0 0 0 k 0 0 100 100 re f\n"
            b"/GS1 gs /CS_GRAY cs 0.5 scn 20 20 60 60 re f\n"
        )
        pdf20 = build_pdf([
            b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] "
            b"/Resources << /ColorSpace << /CS_GRAY 5 0 R >> /ExtGState << /GS1 8 0 R >> >> "
            b"/Contents 4 0 R >>",
            stream_obj(s20),
            b"[/DeviceN [/GraySpot] /DeviceCMYK 6 0 R << /Subtype /DeviceN "
            b"/Colorants << /GraySpot [/Separation /GraySpot /DeviceGray 7 0 R] >> >>]",
            stream_obj(b"{ pop 0 0 0 0.5 }", b"/FunctionType 4 /Domain [0 1] /Range [0 1 0 1 0 1 0 1]"),
            b"<< /FunctionType 2 /Domain [0 1] /C0 [1] /C1 [0.3] /N 1 >>",
            b"<< /Type /ExtGState /ca 0.5 >>",
        ])
        r, out20 = run_flatten(bin_path, tmp, "s20_gray_alt_devicen", pdf20, ["--spot-policy", "preserve"])
        assert r.returncode == 0, f"S20 failed: {r.stderr}"
        q20 = check_x1a_clean(tmp, "s20_gray_alt_devicen", out20)
        assert re.search(rb"/Separation\s*/GraySpot\s*/DeviceCMYK\s+\d+\s+0\s+R", q20), \
            "S20: Colorants Separation not emitted as DeviceCMYK fallback"
        assert re.search(rb"/C0\s*\[\s*0\s+0\s+0\s+0\s*\]", q20), \
            "S20: C0 must convert DeviceGray 1.0 to CMYK [0 0 0 0]"
        assert re.search(rb"/C1\s*\[\s*0\s+0\s+0\s+0\.7\s*\]", q20), \
            "S20: C1 must convert DeviceGray 0.3 to CMYK [0 0 0 0.7]"
        plates20, _ = tiffsep_plates(out20, "s20")
        assert any("GraySpot" in p for p in plates20), f"S20 missing GraySpot plate: {plates20}"
        print("PASS [20/20]: DeviceGray alternate Colorants fallback C0/C1 CMYK conversion")

    print("WU-13 PDF/X-1a 20-SCENARIO REGRESSION: ALL PASSED")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
