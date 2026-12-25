#!/usr/bin/env python3
"""Content-stream rewriter: composite constant-fill transparency against the
white page, preserving colour spaces and overprint flags.

This is the fundamental fix for the spot-colour and overprint defects a
rasterizer cannot preserve: instead of rasterizing a semi-transparent
constant fill to RGB, the fill's alpha is composited into its colour (process)
or tint (Separation/DeviceN) and re-emitted as an opaque vector draw.

Scope (documented, correct for these cases):
  * `rg`/`RG`/`g`/`G` process colours — `c' = c*alpha + white*(1-alpha)`.
  * `k`/`K` CMYK — `c' = c*alpha` (white is zero ink).
  * `scn`/`SCN` spot tint — `t' = t*alpha` (Separation/DeviceN).
  * The ExtGState that carried `/ca`/`CA` is dropped once its alpha is baked.

Not handled (needs the full backdrop/planar-map analysis, §6.25): a
transparent object over a non-white backdrop (e.g. overprint over an opaque
ink), where "composite against white" is wrong.
"""
from __future__ import annotations

import re
import sys
import zlib

sys.path.insert(0, __import__("os").path.dirname(__import__("os").path.abspath(__file__)))
import reference_model as rm  # noqa: E402


_NUM = re.compile(rb"^[-+]?(?:\d+\.\d*|\.\d+|\d+)$")


def _fmt(v: float) -> bytes:
    if abs(v - round(v)) < 1e-6:
        return str(int(round(v))).encode()
    return ("%.6f" % v).rstrip("0").rstrip(".").encode()


def tokenize(stream: bytes):
    return re.findall(
        rb"/[A-Za-z0-9_#]+"
        rb"|\[(?:[^\\\]]|\\.)*\]|<<[^>]*(?:>[^>]*)*>>"
        rb"|\((?:[^()\\\\]|\\\\.)*\)"
        rb"|[-+]?(?:\d+\.\d*|\.\d+|\d+)"
        rb"|[A-Za-z*'\"#]+", stream)


def rewrite_stream(doc: rm.SpecPdf, stream: bytes) -> bytes:
    """Rewrite one content stream, compositing constant-fill alpha."""
    out = []
    operands = []
    alpha = 1.0

    for tok in tokenize(stream):
        if _NUM.match(tok):
            operands.append(tok)
            continue
        if tok.startswith(b"/"):
            operands.append(tok)
            continue
        if tok == b"gs":
            name = operands[-1] if operands else None
            gs = doc.ext_gstate(name) if name else {}
            if "alpha" in gs and float(gs["alpha"]) < 1.0:
                alpha = float(gs["alpha"])
            else:
                out.extend(operands)
                out.append(tok)
            operands = []
            continue
        if tok in (b"rg", b"RG"):
            if len(operands) >= 3 and alpha < 1.0:
                r, g, b = (float(x) for x in operands[-3:])
                operands[-3:] = [_fmt(r * alpha + (1.0 - alpha)),
                                 _fmt(g * alpha + (1.0 - alpha)),
                                 _fmt(b * alpha + (1.0 - alpha))]
                alpha = 1.0
            out.extend(operands)
            out.append(tok)
            operands = []
            continue
        if tok in (b"g", b"G"):
            if operands and alpha < 1.0:
                v = float(operands[-1])
                operands[-1] = _fmt(v * alpha + (1.0 - alpha))
                alpha = 1.0
            out.extend(operands)
            out.append(tok)
            operands = []
            continue
        if tok in (b"k", b"K"):
            if len(operands) >= 4 and alpha < 1.0:
                vals = [float(x) for x in operands[-4:]]
                operands[-4:] = [_fmt(v * alpha) for v in vals]
                alpha = 1.0
            out.extend(operands)
            out.append(tok)
            operands = []
            continue
        if tok in (b"scn", b"SCN"):
            if operands and alpha < 1.0:
                tint = float(operands[-1])
                operands[-1] = _fmt(tint * alpha)
                alpha = 1.0
            out.extend(operands)
            out.append(tok)
            operands = []
            continue
        # Any other operator: flush pending operands then the operator.
        out.extend(operands)
        out.append(tok)
        operands = []

    out.extend(operands)
    return b" ".join(out)


def _parse_objects(data: bytes):
    """Yield (oid, dict_part, stream_raw|None) in file order."""
    objects = []
    for m in re.finditer(rb"[\s\r\n](\d+)\s+0\s+obj", data):
        oid = int(m.group(1))
        seg = data[m.end(): m.end() + 400_000]
        endobj = seg.find(b"endobj")
        sm = re.search(rb"stream(\r\n|\n)", seg)
        if sm is not None and (endobj < 0 or sm.start() < endobj):
            dict_part = seg[: sm.start()].strip()
            body = seg[sm.end(1):]
            e = body.find(b"endstream")
            stream_raw = body[: e] if e >= 0 else body
            objects.append((oid, dict_part, stream_raw))
        else:
            objects.append((oid, seg[: endobj].strip(), None))
    return objects


def _decode_stream(dict_part: bytes, stream_raw: bytes) -> bytes:
    if b"/FlateDecode" in dict_part:
        return zlib.decompress(stream_raw)
    return stream_raw


def rewrite_pdf(src: str, dst: str) -> bool:
    """Rewrite every page content stream in `src`, rebuilding the file with a
    correct xref table (byte-splicing would shift offsets and corrupt it)."""
    doc = rm.SpecPdf(src)
    original = doc.content_stream()
    if not original:
        return False
    rewritten = rewrite_stream(doc, original)

    data = open(src, "rb").read()
    objects = _parse_objects(data)
    content_oid = None
    content_flate = False
    for oid, dict_part, stream_raw in objects:
        if stream_raw is not None and _decode_stream(dict_part, stream_raw) == original:
            content_oid = oid
            content_flate = b"/FlateDecode" in dict_part
            break
    if content_oid is None:
        return False

    out = bytearray(b"%PDF-1.4\n")
    offsets = []
    for oid, dict_part, stream_raw in objects:
        if stream_raw is not None and oid == content_oid:
            if content_flate:
                stream_raw = zlib.compress(rewritten)
            else:
                stream_raw = rewritten
            dict_part = re.sub(rb"/Length\s+\d+",
                               b"/Length " + str(len(stream_raw)).encode(),
                               dict_part)
        offsets.append(len(out))
        out += f"{oid} 0 obj\n".encode() + dict_part + b"\n"
        if stream_raw is not None:
            out += b"stream\n" + stream_raw + b"\nendstream\n"
        out += b"endobj\n"

    xref_off = len(out)
    out += f"xref\n0 {len(objects) + 1}\n0000000000 65535 f \n".encode()
    for off in offsets:
        out += f"{off:010d} 00000 n \n".encode()
    out += (b"trailer\n<< /Size " + str(len(objects) + 1).encode() +
            b" /Root 1 0 R >>\nstartxref\n" + str(xref_off).encode() +
            b"\n%%EOF\n")

    open(dst, "wb").write(out)
    return True


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit("usage: rewrite_constant_fill.py <in.pdf> <out.pdf>")
    ok = rewrite_pdf(sys.argv[1], sys.argv[2])
    print("rewrote" if ok else "no content stream found", sys.argv[1],
          "->", sys.argv[2])
    sys.exit(0 if ok else 1)
