#!/usr/bin/env python3
"""ISO 32000-1 spec-literal reference renderer for transparency fixtures.

This module implements the *specification text itself* — not any existing PDF
engine — as a slow, naive, per-pixel evaluation of what a page must look like.
It is deliberately independent of pdfium (`flatten-pdf`'s substrate),
Ghostscript, and the callas SDK: all three are binary engines whose own
behaviour this project must not inherit. Only ISO 32000-1:2008 is
authoritative here: `§11.3.3` basic compositing formula, `§11.3.5` Table 136
blend modes, `§11.3.6` alpha interpretation.

Verification strategy
---------------------
Rendering `original.pdf` and the corresponding flattened output through this
one reference model and comparing pixels answers "did flattening preserve the
*spec-defined* appearance" with no existing engine in the loop except the one
written from the standard. Engine limitations of gs/pdfium never enter the
comparison because nothing here renders through them.

Deliberate scope (documented, symmetric between before/after)
-------------------------------------------------------------
* Operators: `q Q cm w rg RG re m l f F S n gs sh Do BT Tf Td Tj ET`.
* Colour spaces: `DeviceRGB` stroking/non-stroking; `DeviceGray` soft masks
  and DeviceGray-only images. Other colour spaces are unsupported (the
  fixture set does not use them).
* Shading: `ShadingType 2` (axial) with `FunctionType 2` (exponential
  interpolation), `[true true]` extend.
* Images: image XObjects, `FlateDecode`, 8-bit per component, optional
  `DeviceGray` SMask, nearest-neighbour sampling.
* Text: rendered as a conservative bounding box painted at the current
  alpha — verifies *alpha preservation*, not glyph shape (shape is a
  rendering-engine concern, not flattening-math).
* Strokes: drawn as the rect swept along each segment with the current line
  width; fixture strokes are axis-aligned so this is exact for them.
"""
from __future__ import annotations

import re
import struct
import sys
import zlib
from dataclasses import dataclass
from typing import Dict, List, Optional, Tuple

import numpy as np

RGB = Tuple[float, float, float]
Pt = Tuple[float, float]


# --------------------------------------------------------------------------
# ISO 32000-1 Table 136 blend modes (separable). Literal transcription.
# --------------------------------------------------------------------------
def blend_normal(cb: float, cs: float) -> float:
    """Table 136: B(cb, cs) = cs."""
    return cs


def blend_multiply(cb: float, cs: float) -> float:
    """Table 136: B(cb, cs) = cb × cs."""
    return cb * cs


def blend_screen(cb: float, cs: float) -> float:
    """Table 136: B(cb, cs) = cb + cs − (cb × cs)."""
    return cb + cs - cb * cs


def blend_darken(cb: float, cs: float) -> float:
    """Table 136: B(cb, cs) = min(cb, cs)."""
    return min(cb, cs)


def blend_lighten(cb: float, cs: float) -> float:
    """Table 136: B(cb, cs) = max(cb, cs)."""
    return max(cb, cs)


BLEND_MODES = {
    "Normal": blend_normal,
    "Compatible": blend_normal,
    "Multiply": blend_multiply,
    "Screen": blend_screen,
    "Darken": blend_darken,
    "Lighten": blend_lighten,
}


@dataclass
class GfxState:
    """Graphics state subset (ISO §8.4) used by the fixture subset."""

    fill: RGB = (1.0, 1.0, 1.0)
    stroke: RGB = (0.0, 0.0, 0.0)
    alpha: float = 1.0                          # `ca`
    stroke_alpha: float = 1.0                   # `CA`
    blend: str = "Normal"                       # `BM`, Table 136 name
    line_width: float = 1.0                     # `w`, user-space points
    font_size: float = 0.0                      # `Tf` argument
    text_pos: Tuple[float, float] = (0.0, 0.0)  # `Td`
    ctm: Tuple[float, ...] = (1.0, 0.0, 0.0, 1.0, 0.0, 0.0)  # [a b c d e f]

    def clone(self) -> "GfxState":
        return GfxState(self.fill, self.stroke, self.alpha, self.stroke_alpha,
                        self.blend, self.line_width, self.font_size,
                        self.text_pos, self.ctm)


def _apply_ctm(ctm: Tuple[float, ...], x: float, y: float) -> Pt:
    a, b, c, d, e, f = ctm
    return (a * x + c * y + e, b * x + d * y + f)


class ReferenceModel:
    """Per-pixel evaluation of the ISO 32000-1 painting model.

    Frame buffer: float RGB in [0, 1]. We start on an opaque white page, so
    for every paint op the §11.3.3 simplified formula with an opaque backdrop
    (αb = 1) applies:

        Cr = (1 − αs) × Cb + αs × B(Cb, Cs)
    """

    def __init__(self, width_pt: float, height_pt: float, dpi: float = 150.0):
        if width_pt <= 0 or height_pt <= 0:
            raise ValueError("MediaBox must be positive")
        self.width_pt = float(width_pt)
        self.height_pt = float(height_pt)
        self.dpi = float(dpi)
        self.px_w = max(1, int(round(width_pt * dpi / 72.0)))
        self.px_h = max(1, int(round(height_pt * dpi / 72.0)))
        self.scale = self.px_w / self.width_pt
        self.rgb = np.ones((self.px_h, self.px_w, 3), dtype=np.float64)

    # ------------------------------------------------------------------
    # Coverage: §11.3.7.2 — shape is 1 inside the object, 0 outside.
    # ------------------------------------------------------------------
    def _rect_mask(self, rect: Tuple[float, float, float, float]):
        """Device-pixel slices covered by an axis-aligned rect in page coords."""
        x0, y0, x1, y1 = rect
        lo = max(x0, 0.0)
        hi = min(x1, self.width_pt)
        by0 = max(y0, 0.0)
        by1 = min(y1, self.height_pt)
        if hi <= lo or by1 <= by0:
            return None
        xi0 = int(round(lo * self.scale))
        xi1 = int(round(hi * self.scale))
        yi0 = int(round((self.height_pt - by1) * self.scale))
        yi1 = int(round((self.height_pt - by0) * self.scale))
        return (slice(yi0, yi1), slice(xi0, xi1))

    def paint_region(self, mask, color: RGB, alpha: float,
                     blend: str = "Normal") -> None:
        """§11.3.3 compositing on an opaque backdrop, over a device region."""
        if mask is None:
            return
        ys, xs = mask
        if ys.stop <= ys.start or xs.stop <= xs.start:
            return
        region = self.rgb[ys, xs]
        fn = BLEND_MODES.get(blend, blend_normal)
        blended = np.clip(fn(region, np.array(color, dtype=np.float64)),
                          0.0, 1.0)
        self.rgb[ys, xs] = (1.0 - alpha) * region + alpha * blended

    def paint_rect_fill(self, rect, state: GfxState) -> None:
        """Filled axis-aligned rect (`re` + `f`)."""
        self.paint_region(self._rect_mask(rect), state.fill, state.alpha,
                          state.blend)

    def paint_path_fill(self, sub_paths: List[List[Pt]], state: GfxState) -> None:
        """Non-zero winding fill (§8.5.3.2) of one or more closed sub-paths.

        Fast path for the axis-aligned rectangle the `re` operator produces
        (4 points, axis-aligned): the cover set is exactly the rect so
        `paint_region` is used instead of the per-pixel winding scan.
        """
        if not sub_paths:
            return
        if len(sub_paths) == 1 and self._is_axis_aligned_rect(sub_paths[0]):
            xs = [p[0] for p in sub_paths[0]]
            ys = [p[1] for p in sub_paths[0]]
            self.paint_region(self._rect_mask((min(xs), min(ys), max(xs),
                                               max(ys))), state.fill,
                              state.alpha, state.blend)
            return
        xs = [p[0] for path in sub_paths for p in path]
        ys = [p[1] for path in sub_paths for p in path]
        bbox = (min(xs), min(ys), max(xs), max(ys))
        mask = self._rect_mask(bbox)
        if mask is None:
            return
        y_rng, x_rng = mask
        for py in range(y_rng.start, y_rng.stop):
            y = self.height_pt - (py + 0.5) / self.scale
            for qx in range(x_rng.start, x_rng.stop):
                x = (qx + 0.5) / self.scale
                if not self._point_in_polygon(x, y, sub_paths):
                    continue
                dst = self.rgb[py, qx]
                fn = BLEND_MODES.get(state.blend, blend_normal)
                blended = np.array(
                    [fn(float(dst[c]), state.fill[c]) for c in range(3)],
                    dtype=np.float64)
                self.rgb[py, qx] = (1.0 - state.alpha) * dst + \
                    state.alpha * blended

    @staticmethod
    def _is_axis_aligned_rect(path: List[Pt]) -> bool:
        if len(path) != 4:
            return False
        (ax, ay), (bx, by), (cx, cy), (dx, dy) = path
        return (ax == dx and ay == by and bx == cx and cy == dy)

    def paint_stroke(self, sub_paths: List[List[Pt]], state: GfxState) -> None:
        """Stroke as a rect swept along each segment.

        ISO §8.4.4 line width applies in user space; fixture strokes are
        axis-aligned so this is exact.
        """
        half_w = state.line_width / 2.0
        for path in sub_paths:
            for (x0, y0), (x1, y1) in zip(path, path[1:]):
                lox, hix = min(x0, x1), max(x0, x1)
                loy, hiy = min(y0, y1), max(y0, y1)
                if lox == hix:
                    lox -= half_w
                    hix += half_w
                if loy == hiy:
                    loy -= half_w
                    hiy += half_w
                self.paint_region(self._rect_mask((lox, loy, hix, hiy)),
                                  state.stroke, state.stroke_alpha,
                                  state.blend)

    def paint_shading(self, shading: "AxialShading", state: GfxState) -> None:
        """Axial shading, §8.7.4.5 + Table 46: t along the gradient axis;
        the colour comes from `FunctionType 2` exponential interpolation
        (§7.10.4)."""
        h_px, w_px = self.rgb.shape[0], self.rgb.shape[1]
        xdev = (np.arange(w_px) + 0.5) / self.scale
        ydev = self.height_pt - (np.arange(h_px) + 0.5) / self.scale
        ax0, ay0 = _apply_ctm(state.ctm, *shading.coords[0])
        ax1, ay1 = _apply_ctm(state.ctm, *shading.coords[1])
        dx, dy = ax1 - ax0, ay1 - ay0
        denom = dx * dx + dy * dy
        if denom <= 1e-12:
            denom = 1e-12
        gx, gy = np.meshgrid(xdev, ydev)
        t = ((gx - ax0) * dx + (gy - ay0) * dy) / denom
        if shading.extend:
            t = np.clip(t, 0.0, 1.0)
        c0 = np.array(shading.c0, dtype=np.float64)
        c1 = np.array(shading.c1, dtype=np.float64)
        colour = c0[None, None, :] + (c1 - c0)[None, None, :] * \
            (t[..., None] ** shading.exponent)
        fn = BLEND_MODES.get(state.blend, blend_normal)
        region = self.rgb
        for c in range(3):
            b = np.clip(fn(region[..., c], colour[..., c]), 0.0, 1.0)
            region[..., c] = (1.0 - state.alpha) * region[..., c] + \
                state.alpha * b
        self.rgb = region

    def paint_image(self, rgb: np.ndarray, smask: Optional[np.ndarray],
                    ctm) -> None:
        """Draw an image XObject. SMask supplies the source alpha (§11.5.4);
        the flattened image is drawn `BM/Normal ca 1` so B = cs and the
        composite collapses to source-over on white.

        Vectorized: for every device pixel in the placement rectangle, the
        inverse of the placement matrix maps back to (u, v) in the unit
        image; nearest-neighbour sample and composite.
        """
        a, b_, c_, d_, e_, f_ = ctm
        det = a * d_ - b_ * c_
        if abs(det) < 1e-12:
            return
        # Forward: page point of unit-square corners
        corners = [_apply_ctm(ctm, x, y) for x in (0.0, 1.0)
                   for y in (0.0, 1.0)]
        xs = [p[0] for p in corners]
        ys = [p[1] for p in corners]
        x0p, x1p = min(xs), max(xs)
        y0p, y1p = min(ys), max(ys)
        mask = self._rect_mask((x0p, y0p, x1p, y1p))
        if mask is None:
            return
        y_rng, x_rng = mask
        ih, iw = rgb.shape[0], rgb.shape[1]
        # Page coords of every device pixel in the covered band.
        page_x = (np.arange(x_rng.start, x_rng.stop) + 0.5) / self.scale
        page_y = self.height_pt - (np.arange(y_rng.start, y_rng.stop) + 0.5) \
            / self.scale
        gx, gy = np.meshgrid(page_x, page_y)
        # page → unit square (inverse of the placement matrix)
        u = (d_ * (gx - e_) - c_ * (gy - f_)) / det
        v = (-b_ * (gx - e_) + a * (gy - f_)) / det
        # Device-pixel mask covers a rectangle but the placed image may not;
        # only inside the unit square is the sample valid.
        inside = (u >= 0.0) & (u < 1.0) & (v >= 0.0) & (v < 1.0)
        if not inside.any():
            return
        ix = np.clip((u * iw).astype(np.int64), 0, iw - 1)
        # Image data row 0 is the unit-square TOP (v = 1, §8.9.3.1), so the
        # row index is 1 − v, not v.
        iy = np.clip(((1.0 - v) * ih).astype(np.int64), 0, ih - 1)
        src = rgb[iy, ix]
        alpha = (smask[iy, ix] if smask is not None
                 else np.ones(iy.shape, dtype=np.float64))
        alpha = np.where(inside, alpha, 0.0)[..., None]
        # Normal blend: B = cs (§11.3.5 Table 136)
        sub = self.rgb[y_rng.start:y_rng.stop, x_rng.start:x_rng.stop]
        self.rgb[y_rng.start:y_rng.stop, x_rng.start:x_rng.stop] = \
            (1.0 - alpha) * sub + alpha * src

    @staticmethod
    def _point_in_polygon(x: float, y: float,
                          sub_paths: List[List[Pt]]) -> bool:
        """Non-zero winding rule, §8.5.3.2."""
        winding = 0
        for path in sub_paths:
            pts = path + [path[0]] if path[0] != path[-1] else path
            for (xa, ya), (xb, yb) in zip(pts, pts[1:]):
                if ya <= y:
                    if yb > y and (
                        (xb - xa) * (y - ya) - (x - xa) * (yb - ya)) > 0:
                        winding += 1
                elif yb <= y and (
                    (xb - xa) * (y - ya) - (x - xa) * (yb - ya)) < 0:
                    winding -= 1
        return winding != 0


@dataclass
class AxialShading:
    """Table 46 shading entry (axial) with a FunctionType 2 colour function."""

    coords: Tuple[Pt, Pt]
    c0: RGB
    c1: RGB
    exponent: float = 1.0
    extend: bool = False


@dataclass
class ImageXObject:
    """An /XObject /Subtype /Image stream after decode."""

    width: int
    height: int
    rgb: np.ndarray                     # [h, w, 3] floats in [0, 1]
    smask: Optional[np.ndarray] = None  # [h, w] floats in [0, 1]


class _UnsupportedOperator(Exception):
    """Encountered an operator outside the reference model's declared scope."""


class SpecPdf:
    """Parser + renderer for the fixture subset of PDF, independent of pdfium.

    Handles the object/stream layout that both `gen-fixtures.py` and the
    pdfium-saved flattened output use: numeric object headers, `FlateDecode`
    streams, no cross-reference-stream PDFs, DeviceRGB/DeviceGray.
    """

    def __init__(self, path: str, dpi: float = 150.0):
        self.data = open(path, "rb").read()
        self.objects: Dict[int, bytes] = {}
        self.streams: Dict[int, bytes] = {}
        self._parse_objects()
        self._locate_catalog_and_page()
        self.dpi = dpi

    # -- object layer ---------------------------------------------------
    def _parse_objects(self) -> None:
        header = re.compile(rb'(?<![0-9])([0-9]+)\s+0\s+obj')
        for m in header.finditer(self.data):
            oid = int(m.group(1))
            body_start = m.end()
            seg = self.data[body_start: min(body_start + 400_000, len(self.data))]
            endobj = seg.find(b"endobj")
            sm = re.search(rb'stream(\r\n|\n)', seg)
            if sm is not None and (endobj < 0 or sm.start() < endobj):
                dict_part = seg[: sm.start()].strip()
                stream_raw = seg[sm.end(1):]
                e = stream_raw.find(b"endstream")
                raw = stream_raw[: e] if e >= 0 else stream_raw
                filter_match = re.search(rb"/Filter\s*/(\w+)", dict_part)
                try:
                    decoded = (zlib.decompress(raw)
                               if filter_match and
                               filter_match.group(1) == b"FlateDecode"
                               else raw)
                except zlib.error:
                    decoded = raw
                self.objects[oid] = dict_part
                self.streams[oid] = decoded
            else:
                self.objects[oid] = (seg[: endobj] if endobj >= 0
                                     else seg).strip()

    def _locate_catalog_and_page(self) -> None:
        """catalog → pages → page; extract /MediaBox [x0 y0 x1 y1]."""
        catalog = None
        for body in self.objects.values():
            if b"/Type/Catalog" in body or b"/Type /Catalog" in body:
                catalog = body
                break
        if catalog is None:
            raise ValueError("no /Type /Catalog")
        pages = self.objects.get(self._dict_ref(catalog, b"/Pages"), b"")
        kids_ref = re.search(rb"/Kids\s*\[\s*([0-9]+)\s+0\s+R", pages)
        if kids_ref is None:
            raise ValueError("no /Kids")
        page = self.objects.get(int(kids_ref.group(1)), b"")
        mb = re.search(
            rb"/MediaBox\s*\[\s*([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s*\]",
            page)
        if mb is None:
            raise ValueError("first page has no /MediaBox")
        self.width_pt = float(mb.group(3)) - float(mb.group(1))
        self.height_pt = float(mb.group(4)) - float(mb.group(2))
        self.page_oid = int(kids_ref.group(1))

    @staticmethod
    def _dict_ref(obj: bytes, key: bytes) -> int:
        m = re.search(re.escape(key) + rb"\s+([0-9]+)\s+0\s+R", obj)
        if m is None:
            raise ValueError(f"missing reference {key!r}")
        return int(m.group(1))

    @staticmethod
    def _named_entry(obj: bytes, container_key: bytes,
                     name: bytes) -> Optional[int]:
        """Resolve `/Container << /Name N 0 R … >>` to an object number."""
        if container_key:
            m = re.search(re.escape(container_key) + rb"\s*<<(.*?)>>", obj,
                          re.S)
            if m is None:
                return None
            search_in = m.group(1)
        else:
            search_in = obj
        m2 = re.search(re.escape(name.lstrip(b"/")) + rb"\s+([0-9]+)\s+0\s+R",
                       search_in)
        return int(m2.group(1)) if m2 else None

    # -- resources -------------------------------------------------------
    def ext_gstate(self, name: bytes) -> Dict[str, object]:
        page = self.objects.get(self.page_oid, b"")
        oid = self._named_entry(page, b"/ExtGState", name)
        if oid is None:
            return {}
        body = self.objects.get(oid, b"")
        out: Dict[str, object] = {}
        m = re.search(rb"/ca\s+([-\d.]+)", body)
        if m:
            out["alpha"] = float(m.group(1))
        m = re.search(rb"/CA\s+([-\d.]+)", body)
        if m:
            out["stroke_alpha"] = float(m.group(1))
        m = re.search(rb"/BM\s*/(\w+)", body)
        if m:
            out["blend"] = m.group(1).decode("ascii")
        m = re.search(rb"/op\s+(true|false)", body)
        if m and m.group(1) == b"true":
            out["overprint"] = True
        return out

    def shading(self, name: bytes) -> Optional[AxialShading]:
        page = self.objects.get(self.page_oid, b"")
        oid = self._named_entry(page, b"/Shading", name)
        if oid is None:
            return None
        body = self.objects.get(oid, b"")
        stype = re.search(rb"/ShadingType\s+(\d+)", body)
        if stype is None or stype.group(1) != b"2":
            raise _UnsupportedOperator(
                f"shading type {stype.group(1).decode() if stype else '?'}")
        coords_m = re.search(rb"/Coords\s*\[\s*([-\d.]+)[\s,]+([-\d.]+)[\s,]+"
                             rb"([-\d.]+)[\s,]+([-\d.]+)\s*\]", body)
        if coords_m is None:
            raise _UnsupportedOperator("/Coords not in [x0 y0 x1 y1] form")
        c = [float(coords_m.group(i)) for i in (1, 2, 3, 4)]
        fm = re.search(rb"/Function\s+([0-9]+)\s+0\s+R", body)
        if fm is None:
            raise _UnsupportedOperator("/Function not a reference")
        fn_body = self.objects.get(int(fm.group(1)), b"")
        ft = re.search(rb"/FunctionType\s+(\d+)", fn_body)
        if ft is None or ft.group(1) != b"2":
            raise _UnsupportedOperator(
                f"function type {ft.group(1).decode() if ft else '?'}")
        c0m = re.search(rb"/C0\s*\[\s*([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s*\]",
                        fn_body)
        c1m = re.search(rb"/C1\s*\[\s*([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s*\]",
                        fn_body)
        nm = re.search(rb"/N\s+([-\d.]+)", fn_body)
        c0 = (float(c0m.group(1)), float(c0m.group(2)),
              float(c0m.group(3))) if c0m else (0.0, 0.0, 0.0)
        c1 = (float(c1m.group(1)), float(c1m.group(2)),
              float(c1m.group(3))) if c1m else (1.0, 1.0, 1.0)
        exponent = float(nm.group(1)) if nm else 1.0
        extend = b"/Extend[truetrue]" in body.replace(b" ", b"")
        return AxialShading(((c[0], c[1]), (c[2], c[3])), c0, c1, exponent,
                            extend)

    def xobject(self, name: bytes) -> Optional[ImageXObject]:
        page = self.objects.get(self.page_oid, b"")
        oid = self._named_entry(page, b"/XObject", name)
        if oid is None:
            return None
        body = self.objects.get(oid, b"")
        if b"/Subtype/Image" not in body.replace(b" ", b""):
            return None
        w = int(re.search(rb"/Width\s+(\d+)", body).group(1))
        h = int(re.search(rb"/Height\s+(\d+)", body).group(1))
        csm = re.search(rb"/ColorSpace\s*/(\w+)", body)
        if csm is None or int(csm.group(1) ==
                              b"DeviceRGB") + int(csm.group(1) ==
                                                  b"DeviceGray") == 0:
            raise _UnsupportedOperator(
                "image colour space " + str(csm.group(1)))
        stream = self.streams.get(oid, b"")
        smask = None
        sm = re.search(rb"/SMask\s+([0-9]+)\s+0\s+R", body)
        if sm is not None:
            sm_oid = int(sm.group(1))
            sm_stream = self.streams.get(sm_oid, b"")
            if len(sm_stream) == w * h:
                smask = np.frombuffer(sm_stream,
                                      dtype=np.uint8).reshape(h, w). \
                    astype(np.float64) / 255.0
        if csm.group(1) == b"DeviceRGB":
            if len(stream) < w * h * 3:
                return None
            rgb = np.frombuffer(stream[: w * h * 3],
                                dtype=np.uint8).reshape(h, w, 3)
        else:
            if len(stream) < w * h:
                return None
            gray = np.frombuffer(stream[: w * h],
                                 dtype=np.uint8).reshape(h, w)
            rgb = np.stack([gray, gray, gray], axis=-1)
        return ImageXObject(w, h, rgb.astype(np.float64) / 255.0, smask)

    # -- content stream interpreter --------------------------------------
    def content_stream(self) -> bytes:
        """Page /Contents can be `N 0 R`, an array `[ N 0 R … ]`, or a
        *reference to* such an array (what pdfium writes). Concatenate parts
        in order."""
        page = self.objects.get(self.page_oid, b"")
        direct = re.search(rb"/Contents\s+([0-9]+)\s+0\s+R", page)
        if direct is not None:
            body = self.objects.get(int(direct.group(1)), b"")
            inner = re.match(rb"\s*\[([^\]]*)\]", body)
            if inner is not None:
                oids = [int(m.group(1)) for m in
                        re.finditer(rb"([0-9]+)\s+0\s+R", inner.group(1))]
            else:
                oids = [int(direct.group(1))]
            return b"\n".join(self.streams.get(o, b"") for o in oids)
        array = re.search(rb"/Contents\s*\[([^\]]*)\]", page)
        if array is None:
            raise ValueError("page has no /Contents")
        oids = [int(m.group(1)) for m in
                re.finditer(rb"([0-9]+)\s+0\s+R", array.group(1))]
        return b"\n".join(self.streams.get(o, b"") for o in oids)

    def render(self) -> np.ndarray:
        """Render page 1 with the spec-literal model."""
        model = ReferenceModel(self.width_pt, self.height_pt, self.dpi)
        state = GfxState()
        state_stack: List[GfxState] = []
        current_path: List[List[Pt]] = []
        in_text = False
        stream = self.content_stream()
        tokens = re.findall(
            rb"/[A-Za-z0-9_#]+"
            rb"|\[(?:[^\\\]]|\\.)*\]|<<[^>]*(?:>[^>]*)*>>"
            rb"|\((?:[^()\\\\]|\\\\.)*\)"
            rb"|[-+]?(?:\d+\.\d*|\.\d+|\d+)"
            rb"|[A-Za-z*'\"#]+", stream)
        operands: List[object] = []
        for tok in tokens:
            if re.match(rb"^[-+]?[0-9.]+$", tok):
                operands.append(float(tok))
                continue
            if tok.startswith(b"/"):
                operands.append(tok.lstrip(b"/"))
                continue
            if tok.startswith(b"("):
                operands.append(tok)
                continue
            if tok == b"q":
                state_stack.append(state.clone())
            elif tok == b"Q":
                if state_stack:
                    state = state_stack.pop()
            elif tok == b"cm" and len(operands) >= 6:
                a, b_, c_, d_, e_, f_ = [float(v) for v in operands[-6:]]
                ca_, cb_, cc, cd, ce, cf = state.ctm
                state.ctm = (a * ca_ + b_ * cc, a * cb_ + b_ * cd,
                             c_ * ca_ + d_ * cc, c_ * cb_ + d_ * cd,
                             e_ * ca_ + f_ * cc + ce,
                             e_ * cb_ + f_ * cd + cf)
            elif tok == b"rg" and len(operands) >= 3:
                state.fill = tuple(float(v) for v in operands[-3:])
            elif tok == b"RG" and len(operands) >= 3:
                state.stroke = tuple(float(v) for v in operands[-3:])
            elif tok in (b"k", b"K"):
                raise _UnsupportedOperator("DeviceCMYK colour")
            elif tok == b"g" and operands:
                v = float(operands[-1])
                state.fill = (v, v, v)
            elif tok == b"G" and operands:
                v = float(operands[-1])
                state.stroke = (v, v, v)
            elif tok == b"gs" and operands:
                gs = self.ext_gstate(b"/" + bytes(operands[-1]))
                state.alpha = float(gs.get("alpha", state.alpha))
                state.stroke_alpha = float(
                    gs.get("stroke_alpha", state.stroke_alpha))
                state.blend = str(gs.get("blend", state.blend))
            elif tok == b"re" and len(operands) >= 4:
                x, y, w_, h_ = [float(v) for v in operands[-4:]]
                p0 = _apply_ctm(state.ctm, x, y)
                p1 = _apply_ctm(state.ctm, x + w_, y + h_)
                current_path = [[p0, (p1[0], p0[1]), p1, (p0[0], p1[1])]]
            elif tok == b"m" and len(operands) >= 2:
                x, y = float(operands[-2]), float(operands[-1])
                current_path.append([_apply_ctm(state.ctm, x, y)])
            elif tok == b"l" and len(operands) >= 2 and current_path:
                x, y = float(operands[-2]), float(operands[-1])
                current_path[-1].append(_apply_ctm(state.ctm, x, y))
            elif tok in (b"f", b"F", b"f*", b"B", b"B*"):
                model.paint_path_fill(current_path, state)
                current_path = []
            elif tok == b"S":
                model.paint_stroke(current_path, state)
                current_path = []
            elif tok == b"n":
                current_path = []
            elif tok == b"w" and operands:
                state.line_width = float(operands[-1])
            elif tok == b"sh" and operands:
                sh = self.shading(b"/" + bytes(operands[-1]))
                if sh is not None:
                    model.paint_shading(sh, state)
            elif tok == b"Do" and operands:
                img = self.xobject(b"/" + bytes(operands[-1]))
                if img is not None:
                    model.paint_image(img.rgb, img.smask, state.ctm)
            elif tok == b"BT":
                in_text = True
                state.text_pos = (0.0, 0.0)
            elif tok == b"ET":
                in_text = False
            elif tok == b"Tf" and len(operands) >= 2:
                state.font_size = float(operands[-1])
            elif tok == b"Td" and len(operands) >= 2:
                x, y = float(operands[-2]), float(operands[-1])
                state.text_pos = (x, y)
            elif tok == b"Tj" and operands and in_text:
                tok_bytes = bytes(operands[-1]) if isinstance(
                    operands[-1], bytes) else str(operands[-1]).encode()
                text_m = re.search(rb"\((.*)\)", tok_bytes, re.S)
                text_len = len(text_m.group(1)) if text_m else 1
                if state.font_size <= 0.0:
                    state.font_size = 10.0
                est_w = 0.65 * state.font_size * max(1, text_len)
                tx, ty = _apply_ctm(state.ctm, *state.text_pos)
                model.paint_rect_fill((tx, ty, tx + est_w,
                                       ty + state.font_size), state)
            elif tok in (b"CS", b"SCN", b"cs", b"scn"):
                raise _UnsupportedOperator("non-DeviceRGB colour operator")
            operands.clear()
        return model.rgb


def render_reference(pdf_path: str, dpi: float = 150.0) -> np.ndarray:
    """Render `pdf_path` with the spec-literal model; float RGB [0, 1]."""
    doc = SpecPdf(pdf_path, dpi=dpi)
    return doc.render()


def save_array_as_bmp(path: str, rgb01: np.ndarray) -> None:
    """Write a float RGB [0, 1] array as a bottom-up 24-bit BMP."""
    h, w = rgb01.shape[0], rgb01.shape[1]
    row_bytes = w * 3
    padded = (row_bytes + 3) & ~3
    total = 54 + padded * h
    out = bytearray(total)
    out[0:2] = b"BM"
    struct.pack_into("<I", out, 2, total)
    struct.pack_into("<I", out, 10, 54)
    struct.pack_into("<I", out, 14, 40)
    struct.pack_into("<i", out, 18, w)
    struct.pack_into("<i", out, 22, h)
    struct.pack_into("<H", out, 26, 1)
    struct.pack_into("<H", out, 28, 24)
    row = bytearray(row_bytes)
    for y in range(h - 1, -1, -1):
        idx = 54 + (h - 1 - y) * padded
        vals = rgb01[y]
        for x in range(w):
            row[x * 3 + 0] = int(np.clip(float(vals[x, 2]), 0, 1) * 255 + 0.5)
            row[x * 3 + 1] = int(np.clip(float(vals[x, 1]), 0, 1) * 255 + 0.5)
            row[x * 3 + 2] = int(np.clip(float(vals[x, 0]), 0, 1) * 255 + 0.5)
        out[idx:idx + row_bytes] = row
    with open(path, "wb") as f:
        f.write(out)


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit("usage: reference_model.py <file.pdf> <out.bmp>")
    image = render_reference(sys.argv[1])
    save_array_as_bmp(sys.argv[2], image)
    print(f"rendered {image.shape[1]}x{image.shape[0]} -> {sys.argv[2]}")
