#!/usr/bin/env python3
"""3-way render harness: pdfium, Ghostscript, and the spec-literal model.

Renders one page of a PDF through three independent paths and returns each as
a float RGB [0, 1] numpy array at the same device resolution, so failures can
be cross-checked instead of trusting a single engine.

* pdfium      — `flatten-pdf render` (24-bit BMP, the flatten module's own
                substrate).
* Ghostscript — `gs -sDEVICE=ppmraw` (P6 PPM). Used as a *render oracle only*;
                no Ghostscript/MuPDF source is copied (AGPL — see DESIGN.md §6).
* spec model  — `reference_model.py`, ISO 32000-1 §11.3 literal transcription.

All three are called on the SAME page at the SAME dpi so their arrays are
comparable pixel-for-pixel.
"""
from __future__ import annotations

import importlib.util
import os
import re
import struct
import subprocess
import tempfile
from typing import Dict

import numpy as np

_HERE = os.path.dirname(os.path.abspath(__file__))


def _load_spec_model():
    spec = importlib.util.spec_from_file_location(
        "reference_model", os.path.join(_HERE, "reference_model.py"))
    mod = importlib.util.module_from_spec(spec)
    import sys
    sys.modules[spec.name] = mod
    spec.loader.exec_module(mod)
    return mod


_spec_model = _load_spec_model()


def read_bmp(path: str) -> np.ndarray:
    """Read a bottom-up 24-bit BMP (BGR rows) as float RGB [0, 1]."""
    with open(path, "rb") as f:
        data = f.read()
    pixel_offset = struct.unpack_from("<I", data, 10)[0]
    width, height = struct.unpack_from("<ii", data, 18)
    height = abs(height)
    row_size = (width * 3 + 3) & ~3
    out = np.zeros((height, width, 3), dtype=np.float64)
    for y in range(height):
        row = data[pixel_offset + y * row_size:
                   pixel_offset + y * row_size + width * 3]
        bgr = np.frombuffer(row, dtype=np.uint8).reshape(width, 3)
        out[height - 1 - y] = bgr[:, ::-1].astype(np.float64) / 255.0
    return out


def parse_ppm(data: bytes) -> np.ndarray:
    """Parse a binary P6 PPM (RGB) into float RGB [0, 1].

    Ghostscript may write a warning line to stdout before the raster; locate
    the P6 magic first rather than assuming it is byte 0."""
    magic = data.find(b"P6")
    assert magic >= 0, "no P6 PPM magic found"
    data = data[magic:]
    j = 2
    fields = []
    while len(fields) < 3:
        while j < len(data) and data[j] in b" \t\n\r":
            j += 1
        if j < len(data) and data[j] == ord("#"):
            while j < len(data) and data[j] != ord("\n"):
                j += 1
            continue
        start = j
        while j < len(data) and data[j] not in b" \t\n\r#":
            j += 1
        fields.append(int(data[start:j]))
    while j < len(data) and data[j] in b" \t\n\r":
        j += 1
    width, height, maxval = fields
    n = width * height * 3
    raw = data[j: j + n]
    rgb = np.frombuffer(raw, dtype=np.uint8).reshape(height, width, 3)
    if maxval != 255:
        rgb = (rgb.astype(np.float64) * 255.0 / maxval).astype(np.uint8)
    return rgb.astype(np.float64) / 255.0


def render_pdfium(pdf_path: str, dpi: int = 150, binary: str = None) -> np.ndarray:
    binary = binary or os.path.join(_HERE, "..", "build", "flatten-pdf")
    with tempfile.NamedTemporaryFile(suffix=".bmp", delete=False) as tmp:
        out = tmp.name
    try:
        result = subprocess.run([binary, "render", pdf_path, out],
                                capture_output=True, text=True)
        if result.returncode != 0:
            raise RuntimeError("flatten-pdf render failed: " + result.stderr)
        return read_bmp(out)
    finally:
        try:
            os.unlink(out)
        except OSError:
            pass


def render_gs(pdf_path: str, dpi: int = 150) -> np.ndarray:
    result = subprocess.run(
        ["gs", "-q", "-dNOPAUSE", "-dBATCH", "-sDEVICE=ppmraw",
         f"-r{dpi}", "-dFirstPage=1", "-dLastPage=1",
         "-sOutputFile=-", pdf_path],
        capture_output=True)
    if result.returncode != 0:
        raise RuntimeError("gs render failed: " + result.stderr.decode())
    return parse_ppm(result.stdout)


def render_spec(pdf_path: str, dpi: int = 150) -> np.ndarray:
    return _spec_model.render_reference(pdf_path, dpi=float(dpi))


def render_all(pdf_path: str, dpi: int = 150,
               binary: str = None) -> Dict[str, np.ndarray]:
    """Render one page through pdfium, gs, and the spec model."""
    return {
        "pdfium": render_pdfium(pdf_path, dpi, binary),
        "gs": render_gs(pdf_path, dpi),
        "spec": render_spec(pdf_path, dpi),
    }


if __name__ == "__main__":
    import sys
    if len(sys.argv) < 2:
        sys.exit("usage: render_harness.py <pdf> [dpi]")
    dpi = int(sys.argv[2]) if len(sys.argv) > 2 else 150
    renders = render_all(sys.argv[1], dpi)
    for name, arr in renders.items():
        print(f"{name}: {arr.shape[1]}x{arr.shape[0]}")
