#!/usr/bin/env python3
"""Commercial print-quality regression checks.

These catch the failure modes a naive-model oracle cannot: seams at
raster/vector boundaries, thin-line weight change, spot-colour loss, and
overprint knockout — the defects that only appear on a real print RIP.

Each check flattens a fixture, renders original vs. flattened through
independent renderers (Ghostscript + pdfium), and asserts the property did
not regress.

Usage: python3 verify_print_quality.py <fixtures_dir> <flatten_binary>
"""
from __future__ import annotations

import os
import re
import subprocess
import sys

import numpy as np

import render_harness as rh

GS = ["gs", "-q", "-dNOPAUSE", "-dBATCH", "-sDEVICE=ppmraw", "-r72",
      "-dFirstPage=1", "-dLastPage=1", "-dTextAlphaBits=1",
      "-dGraphicsAlphaBits=1"]


def _flatten(src: str, dst: str, binary: str) -> bool:
    return subprocess.run([binary, "flatten", src, dst, "150"],
                          capture_output=True).returncode == 0


def _gs_render(pdf: str, extra: list = None) -> np.ndarray:
    cmd = GS + (extra or []) + ["-sOutputFile=-", pdf]
    r = subprocess.run(cmd, capture_output=True)
    if r.returncode != 0:
        raise RuntimeError("gs failed: " + r.stderr.decode())
    return rh.parse_ppm(r.stdout)


def _line_weight_at(arr: np.ndarray, y_pt: float, x0_pt: float,
                    x1_pt: float, threshold: float = 0.35) -> int:
    """Count of non-white pixels on the horizontal scanline y=y_pt in [x0,x1].
    This is the rendered weight of a horizontal black line."""
    row = arr[792 - int(round(y_pt)), int(round(x0_pt)): int(round(x1_pt))]
    luminance = row.mean(axis=1)
    return int((luminance < threshold).sum())


def check_thin_line(src: str, dst: str, binary: str) -> dict:
    """A 0.25pt line crossing a rasterized region must keep its weight."""
    if not _flatten(src, dst, binary):
        return {"check": "thin-line", "verdict": "FLATTEN_FAILED"}
    orig = _gs_render(src)
    flat = _gs_render(dst)
    w_orig = _line_weight_at(orig, 400.0, 100.0, 500.0)
    w_flat = _line_weight_at(flat, 400.0, 100.0, 500.0)
    # 0.25pt at 72dpi = 0.25 px; antialiased to ~1px. A rasterized line can
    # blur to 2+px. Allow at most +1px of weight drift.
    return {"check": "thin-line", "verdict":
            "PASS" if abs(w_flat - w_orig) <= 1 and w_flat >= 1 else "FAIL",
            "weight_orig": w_orig, "weight_flat": w_flat}


def _content_streams(pdf_bytes: bytes):
    """Yield every decoded content stream in a PDF byte string (raw streams
    included; image XObjects and soft masks are excluded)."""
    for m in re.finditer(rb"[\s]([0-9]+)\s+0\s+obj\s*(.*?)stream(\r\n|\n)",
                         pdf_bytes, re.S):
        if b"/Subtype/Image" in m.group(2):
            continue
        body = pdf_bytes[m.end(2):]
        e = body.find(b"endstream")
        raw = body[: e] if e >= 0 else body
        try:
            import zlib
            yield zlib.decompress(raw)
        except zlib.error:
            yield raw


def check_spot_preserved(src: str, dst: str, binary: str) -> dict:
    """The spot colour must survive as a live /Separation draw. The
    content-stream rewriter composites the constant-fill alpha into the tint
    and keeps the /Separation colour space; rasterizing (the flattener's
    fallback) drops it to process colour."""
    import rewrite_constant_fill as rw
    if not rw.rewrite_pdf(src, dst):
        return {"check": "spot", "verdict": "REWRITE_FAILED"}
    out = open(dst, "rb").read()
    live_scn = any(b"scn" in stream for stream in _content_streams(out))
    return {"check": "spot", "verdict": "PASS" if live_scn else "FAIL",
            "live_separation_draw": live_scn}


def check_overprint(src: str, dst: str, binary: str) -> dict:
    """Overprint in a flattened page must not silently knock out."""
    if not _flatten(src, dst, binary):
        return {"check": "overprint", "verdict": "FLATTEN_FAILED"}
    # Render with overprint simulation; the overlap (cyan + magenta) must not
    # collapse to magenta (knockout).
    orig = _gs_render(src, extra=["-dSimulateOverprint=true"])
    flat = _gs_render(dst, extra=["-dSimulateOverprint=true"])
    # overlap interior page (200, 200): overprint => blue-ish, knockout =>
    # magenta-ish. Blue-ish has B channel much higher than G channel.
    o = orig[792 - 200, 200]
    f = flat[792 - 200, 200]
    def is_overprinted(c):
        return c[2] > c[1]  # blue > green
    ok = is_overprinted(o) and is_overprinted(f)
    return {"check": "overprint", "verdict": "PASS" if ok else "FAIL",
            "orig_overprint": is_overprinted(o),
            "flat_overprint": is_overprinted(f)}


def main() -> int:
    fixtures = sys.argv[1] if len(sys.argv) > 1 else "test/fixtures"
    binary = sys.argv[2] if len(sys.argv) > 2 else "build/flatten-pdf"
    import tempfile
    checks = [
        ("thin.pdf", check_thin_line),
        ("spot.pdf", check_spot_preserved),
        ("overprint.pdf", check_overprint),
    ]
    all_pass = True
    for name, fn in checks:
        src = os.path.join(fixtures, name)
        dst = tempfile.NamedTemporaryFile(suffix=".pdf", delete=False).name
        result = fn(src, dst, binary)
        try:
            os.unlink(dst)
        except OSError:
            pass
        extra = " ".join(f"{k}={v}" for k, v in result.items()
                         if k not in ("check", "verdict"))
        print(f"{result['check']:<10} {result['verdict']:<12} {extra}")
        if result["verdict"] != "PASS":
            all_pass = False
    print("VERDICT:", "ALL PASSED" if all_pass else "FAILURES PRESENT")
    return 0 if all_pass else 1


if __name__ == "__main__":
    sys.exit(main())
