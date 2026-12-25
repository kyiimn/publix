#!/usr/bin/env python3
"""Flatten via planar map: decompose a page into atomic regions and emit each
as an opaque vector fill (§6.25 planar map, §6.26 compositing).

Replaces the "rasterize every transparent region" approximation with the
correct decomposition: overlapping transparent/opaque paths are split into
atomic regions, each region's paint stack is composited to one opaque colour,
and the result is written back as vector fills.

Scope: RGB fills (rect `re` and polyline `m`/`l`) with constant alpha and
blend modes. Spot/Separation colours are preserved by rewrite_constant_fill.py
(runs first); this tool handles the overlapping-region compositing.
"""
from __future__ import annotations

import re
import sys
import zlib

sys.path.insert(0, __import__("os").path.dirname(__import__("os").path.abspath(__file__)))
import planar_map as pm  # noqa: E402
import reference_model as rm  # noqa: E402
import rewrite_constant_fill as rw  # noqa: E402


def _tokenize(stream: bytes):
    return re.findall(
        rb"/[A-Za-z0-9_#]+|[-+]?(?:\d+\.\d*|\.\d+|\d+)|[A-Za-z*'\"#]+", stream)


def extract_objects(doc: rm.SpecPdf):
    """Collect fill objects (poly + color + alpha + blend + space) in z-order.

    Handles RGB (`rg`), CMYK (`k`), and DeviceN spot (`cs` + `scn`) fills.
    """
    objects = []
    fill = (1.0, 1.0, 1.0)
    alpha = 1.0
    blend = "Normal"
    space = "RGB"
    spot_name = ""
    overprint = False
    current: list = []
    operands: list = []

    for tok in _tokenize(doc.content_stream()):
        if re.match(rb"^[-+]?[0-9.]+$", tok):
            operands.append(float(tok))
            continue
        if tok.startswith(b"/"):
            operands.append(tok.lstrip(b"/"))
            continue
        if tok == b"gs" and operands:
            gs = doc.ext_gstate(b"/" + bytes(operands[-1]))
            alpha = float(gs.get("alpha", alpha))
            blend = str(gs.get("blend", blend))
            overprint = bool(gs.get("overprint", overprint))
        elif tok == b"rg" and len(operands) >= 3:
            fill = tuple(float(x) for x in operands[-3:])
            space = "RGB"
        elif tok == b"k" and len(operands) >= 4:
            fill = tuple(float(x) for x in operands[-4:])
            space = "CMYK"
        elif tok == b"cs" and operands:
            spot_name = bytes(operands[-1]).decode("ascii", "ignore")
            space = "DeviceN"
        elif tok == b"scn" and len(operands) >= 1 and space == "DeviceN":
            fill = (float(operands[-1]),)
        elif tok == b"re" and len(operands) >= 4:
            x, y, w, h = [float(v) for v in operands[-4:]]
            current = [(x, y), (x + w, y), (x + w, y + h), (x, y + h)]
        elif tok == b"m" and len(operands) >= 2:
            x, y = float(operands[-2]), float(operands[-1])
            current = [(x, y)]
        elif tok == b"l" and len(operands) >= 2 and current:
            x, y = float(operands[-2]), float(operands[-1])
            current.append((x, y))
        elif tok in (b"f", b"F", b"f*"):
            if len(current) >= 3:
                objects.append(pm.Obj(current[:], fill, alpha, blend, space,
                                     overprint, spot_name))
            current = []
        operands = []
    return objects


def _emit(regions) -> bytes:
    parts = []
    for poly, color, space, spot_name in regions:
        if space == "RGB":
            parts.append(b"%g %g %g rg" % color)
        elif space == "CMYK":
            parts.append(b"%g %g %g %g k" % color)
        elif space == "DeviceN":
            parts.append(b"/%s cs %g scn" % (spot_name.encode(), color[0]))
        x0, y0 = poly[0]
        parts.append(b"%g %g m" % (x0, y0))
        for (x, y) in poly[1:]:
            parts.append(b"%g %g l" % (x, y))
        parts.append(b"f")
    return b"\n".join(parts) + b"\n"


def flatten_pdf(src: str, dst: str) -> bool:
    doc = rm.SpecPdf(src)
    objects = extract_objects(doc)
    regions = pm.flatten_regions(objects)
    if not regions:
        return False
    new_stream = _emit(regions)

    data = open(src, "rb").read()
    parsed = rw._parse_objects(data)
    original = doc.content_stream()
    content_oid = None
    content_flate = False
    for oid, dict_part, stream_raw in parsed:
        if stream_raw is not None and rw._decode_stream(dict_part, stream_raw) == original:
            content_oid = oid
            content_flate = b"/FlateDecode" in dict_part
            break
    if content_oid is None:
        return False

    out = bytearray(b"%PDF-1.4\n")
    offsets = []
    for oid, dict_part, stream_raw in parsed:
        if stream_raw is not None and oid == content_oid:
            stream_raw = zlib.compress(new_stream) if content_flate else new_stream
            dict_part = re.sub(rb"/Length\s+\d+",
                               b"/Length " + str(len(stream_raw)).encode(),
                               dict_part)
        offsets.append(len(out))
        out += f"{oid} 0 obj\n".encode() + dict_part + b"\n"
        if stream_raw is not None:
            out += b"stream\n" + stream_raw + b"\nendstream\n"
        out += b"endobj\n"

    xref_off = len(out)
    out += f"xref\n0 {len(parsed) + 1}\n0000000000 65535 f \n".encode()
    for off in offsets:
        out += f"{off:010d} 00000 n \n".encode()
    out += (b"trailer\n<< /Size " + str(len(parsed) + 1).encode() +
            b" /Root 1 0 R >>\nstartxref\n" + str(xref_off).encode() +
            b"\n%%EOF\n")

    open(dst, "wb").write(out)
    return True


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit("usage: flatten_planar.py <in.pdf> <out.pdf>")
    ok = flatten_pdf(sys.argv[1], sys.argv[2])
    print("flattened" if ok else "no regions", sys.argv[1], "->", sys.argv[2])
    sys.exit(0 if ok else 1)
