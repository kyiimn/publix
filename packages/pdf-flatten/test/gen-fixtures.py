#!/usr/bin/env python3
"""Generate transparency test fixtures for pdf-flatten.

Creates minimal PDFs with and without transparency (constant alpha via
ExtGState), used to verify transparency detection and, later, flattening.

Usage: python3 gen-fixtures.py [output_dir]
"""
import sys
import os


def build_pdf(objects):
    out = bytearray(b"%PDF-1.4\n")
    offsets = []
    for i, body in enumerate(objects, 1):
        offsets.append(len(out))
        out += f"{i} 0 obj\n".encode() + body + b"\nendobj\n"
    xref = len(out)
    out += f"xref\n0 {len(objects) + 1}\n0000000000 65535 f \n".encode()
    for off in offsets:
        out += f"{off:010d} 00000 n \n".encode()
    out += f"trailer\n<< /Size {len(objects) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n".encode()
    return out


def transparent_pdf():
    # Page with a red rectangle filled at 50% constant alpha (ExtGState ca/CA).
    stream = b"/GS1 gs\n1 0 0 rg\n150 150 300 200 re\nf\n"
    return build_pdf([
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        (b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] "
         b"/Resources << /ExtGState << /GS1 4 0 R >> >> /Contents 5 0 R >>"),
        b"<< /Type /ExtGState /CA 0.5 /ca 0.5 >>",
        b"<< /Length " + str(len(stream)).encode() + b" >>\nstream\n" + stream + b"endstream",
    ])


def opaque_pdf():
    # Same rectangle, no transparency.
    stream = b"1 0 0 rg\n150 150 300 200 re\nf\n"
    return build_pdf([
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << >> /Contents 4 0 R >>",
        b"<< /Length " + str(len(stream)).encode() + b" >>\nstream\n" + stream + b"endstream",
    ])


def overlap_pdf():
    # Two overlapping semi-transparent rects (100,100,300,300) and (200,200,400,400).
    stream = (b"/GS1 gs\n1 0 0 rg\n100 100 200 200 re\nf\n"
              b"0 1 0 rg\n200 200 200 200 re\nf\n")
    return build_pdf([
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        (b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] "
         b"/Resources << /ExtGState << /GS1 4 0 R >> >> /Contents 5 0 R >>"),
        b"<< /Type /ExtGState /CA 0.5 /ca 0.5 >>",
        b"<< /Length " + str(len(stream)).encode() + b" >>\nstream\n" + stream + b"endstream",
    ])


def mixed_pdf():
    # Opaque blue rect (bottom-left) + semi-transparent red rect (top-right).
    # After flattening, the blue rect must stay vector while the red region is
    # rasterized.
    stream = (b"0 0 1 rg\n50 50 150 150 re\nf\n"
              b"/GS1 gs\n1 0 0 rg\n400 400 150 150 re\nf\n")
    return build_pdf([
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        (b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] "
         b"/Resources << /ExtGState << /GS1 4 0 R >> >> /Contents 5 0 R >>"),
        b"<< /Type /ExtGState /CA 0.5 /ca 0.5 >>",
        b"<< /Length " + str(len(stream)).encode() + b" >>\nstream\n" + stream + b"endstream",
    ])


def separated_pdf():
    # Two semi-transparent rects far apart: (50,50,150,150) and (450,450,550,550).
    # The adaptive decomposition must produce two separate tiles, not one big box.
    stream = (b"/GS1 gs\n1 0 0 rg\n50 50 100 100 re\nf\n"
              b"0 1 0 rg\n450 450 100 100 re\nf\n")
    return build_pdf([
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        (b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] "
         b"/Resources << /ExtGState << /GS1 4 0 R >> >> /Contents 5 0 R >>"),
        b"<< /Type /ExtGState /CA 0.5 /ca 0.5 >>",
        b"<< /Length " + str(len(stream)).encode() + b" >>\nstream\n" + stream + b"endstream",
    ])


def page_objects(ext_gstate, resources, stream, extra_objects):
    """Build the common catalog/pages/page prefix plus page-only resources.

    Args:
        ext_gstate: object 4, the page /ExtGState entry (bytes).
        resources: value of the page /Resources dictionary (bytes).
        stream: page content stream (bytes).
        extra_objects: resource objects placed after the ExtGState object.

    Returns:
        A PDF document byte string.
    """
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        (b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources "
         + resources + b" /Contents " + str(4 + len(extra_objects) + 1).encode() + b" 0 R >>"),
        ext_gstate,
    ]
    objects.extend(extra_objects)
    objects.append(
        b"<< /Length " + str(len(stream)).encode() + b" >>\nstream\n" + stream + b"endstream")
    return build_pdf(objects)


SEMI_TRANSPARENT = b"<< /Type /ExtGState /CA 0.5 /ca 0.5 >>"


def text_pdf():
    # Semi-transparent text drawn with a standard Type 1 font. The glyphs are
    # text, not paths, so the flattener must keep the text as a clip or raster.
    resources = b"<< /ExtGState << /GS1 4 0 R >> /Font << /F1 5 0 R >> >>"
    stream = (b"/GS1 gs BT /F1 72 Tf 1 0 0 rg 100 500 Td (PDF) Tj ET\n"
              b"0 0 1 RG 2 w 100 400 m 400 400 l S\n")
    return page_objects(
        SEMI_TRANSPARENT, resources, stream,
        [b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"])


def gradient_pdf():
    # Semi-transparent axial shading from red to blue. Smooth shading is a
    # gradient, so the flattener must raster it instead of emitting a flat fill.
    resources = b"<< /ExtGState << /GS1 4 0 R >> /Shading << /Sh1 5 0 R >> >>"
    stream = b"/GS1 gs\n/Sh1 sh\n"
    return page_objects(SEMI_TRANSPARENT, resources, stream, [
        (b"<< /ShadingType 2 /ColorSpace /DeviceRGB /Coords [100 100 400 300] "
         b"/Function 6 0 R /Extend [true true] >>"),
        b"<< /FunctionType 2 /Domain [0 1] /C0 [1 0 0] /C1 [0 0 1] /N 1 >>",
    ])


def blend_pdf():
    # Two opaque rectangles, the second painted with the Multiply blend mode.
    # A blend mode forces compositing, so the overlap must be rasterized even
    # though no object is semi-transparent.
    stream = (b"1 0 0 rg\n100 100 200 200 re\nf\n"
              b"/GS2 gs\n0 0 1 rg\n200 100 200 200 re\nf\n")
    return page_objects(
        b"<< /Type /ExtGState /BM /Multiply >>",
        b"<< /ExtGState << /GS2 4 0 R >> >>", stream, [])


def overprint_pdf():
    # CMYK overprint with transparency: a cyan rect, then a magenta rect with
    # fill overprint (/op true, /OPM 1) drawn at 50% alpha. Flattening must
    # rasterize the transparent region yet keep the overprint (the overlap
    # must overprint cyan+magenta, not knock out to magenta).
    resources = b"<< /ExtGState << /OP1 4 0 R /GS1 5 0 R >> >>"
    stream = (b"1 0 0 0 k\n50 50 200 200 re\nf\n"
              b"/OP1 gs\n/GS1 gs\n0 1 0 0 k\n100 100 200 200 re\nf\n")
    return page_objects(
        b"<< /Type /ExtGState /op true /OP true /OPM 1 >>",
        resources, stream,
        [b"<< /Type /ExtGState /CA 0.5 /ca 0.5 >>"])


def spot_pdf():
    # A semi-transparent rect in a Separation spot colour ("PANTONE") whose
    # alternate is CMYK magenta (C1 = [0 1 0 0]), tint 1.0, alpha 0.5.
    # Flattening must preserve the spot colour through the raster, not drop
    # it to a process colour or lose the tint.
    resources = b"<< /ColorSpace << /CS1 6 0 R >> /ExtGState << /GS1 4 0 R >> >>"
    stream = b"/GS1 gs\n/CS1 cs\n1 scn\n150 150 300 200 re\nf\n"
    return page_objects(
        SEMI_TRANSPARENT, resources, stream,
        [b"<< >>",
         b"[/Separation /PANTONE /DeviceCMYK 7 0 R]",
         b"<< /FunctionType 2 /Domain [0 1] /C0 [0 0 0 0] /C1 [0 1 0 0] /N 1 >>"])


def thin_pdf():
    # A 0.25pt opaque black line crossing a semi-transparent red rect. The
    # line is vector and must keep its exact weight after the transparent
    # region is rasterized (a rasterized line would blur or shift weight).
    resources = b"<< /ExtGState << /GS1 4 0 R >> >>"
    stream = (b"0 0 0 RG 0.25 w\n100 400 m 500 400 l S\n"
              b"/GS1 gs\n1 0 0 rg\n200 300 200 200 re\nf\n")
    return page_objects(SEMI_TRANSPARENT, resources, stream, [])


def nearopaque_pdf():
    # A red rect at /ca 0.999: pdfium flags it transparent (float alpha != 1.0)
    # but its byte alpha rounds to 255, so the §7.1 threshold treats it as
    # opaque and it must NOT be rasterized or alpha-composited.
    stream = b"/GS1 gs\n1 0 0 rg\n150 150 300 200 re\nf\n"
    return page_objects(
        b"<< /Type /ExtGState /CA 0.999 /ca 0.999 >>", b"<< >>", stream, [])


def smask_pdf():
    # A DeviceRGB image with a DeviceGray soft mask (semi-transparent red), so
    # the reference model can exercise its SMask sensitivity path directly.
    import zlib
    w, h = 12, 12
    img = bytes([255, 0, 0]) * (w * h)
    mask = bytes([128]) * (w * h)
    imgz = zlib.compress(img)
    maskz = zlib.compress(mask)
    resources = b"<< /XObject << /Im1 4 0 R >> >>"
    stream = b"q 100 0 0 100 150 150 cm /Im1 Do Q\n"
    return build_pdf([
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        (b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources "
         + resources + b" /Contents 6 0 R >>"),
        (b"<< /Type /XObject /Subtype /Image /ColorSpace /DeviceRGB /Width "
         + str(w).encode() + b" /Height " + str(h).encode()
         + b" /BitsPerComponent 8 /Filter /FlateDecode /SMask 5 0 R /Length "
         + str(len(imgz)).encode() + b" >>\nstream\n" + imgz + b"endstream"),
        (b"<< /Type /XObject /Subtype /Image /ColorSpace /DeviceGray /Width "
         + str(w).encode() + b" /Height " + str(h).encode()
         + b" /BitsPerComponent 8 /Filter /FlateDecode /Length "
         + str(len(maskz)).encode() + b" >>\nstream\n" + maskz + b"endstream"),
        (b"<< /Length " + str(len(stream)).encode() + b" >>\nstream\n" +
         stream + b"endstream"),
    ])


def cmyk_shading_pdf():
    # A DeviceCMYK axial shading at 50% alpha, so the flattener must rasterize
    # it to DeviceCMYK (not DeviceRGB) to preserve the colour model.
    stream = b"/GS1 gs\n/Sh1 sh\n"
    return page_objects(
        SEMI_TRANSPARENT,
        b"<< /ExtGState << /GS1 4 0 R >> /Shading << /Sh1 5 0 R >> >>", stream,
        [b"<< /ShadingType 2 /ColorSpace /DeviceCMYK /Coords [100 100 400 300] "
          b"/Function 6 0 R /Extend [true true] >>",
         b"<< /FunctionType 2 /Domain [0 1] /C0 [1 0 0 0] /C1 [0 0 1 0] /N 1 >>"])


def curve_pdf():
    # A filled cubic Bézier curve (a "bump" shape) at 50% alpha; the flattener
    # must flatten the curve to a polygon and composite it to a vector fill.
    stream = (b"/GS1 gs\n1 0 0 rg\n"
              b"100 100 m\n200 400 300 400 400 100 c\nh\nf\n")
    return page_objects(
        SEMI_TRANSPARENT, b"<< /ExtGState << /GS1 4 0 R >> >>", stream, [])


def text_over_color_pdf():
    # Semi-transparent red text over an opaque blue rect (a non-white backdrop).
    # The flattener must outline the glyphs and composite them over the blue.
    stream = (b"0 0 1 rg\n100 100 300 300 re\nf\n"
              b"/GS1 gs BT /F1 72 Tf 1 0 0 rg 150 250 Td (PDF) Tj ET\n")
    return page_objects(
        SEMI_TRANSPARENT,
        b"<< /ExtGState << /GS1 4 0 R >> /Font << /F1 5 0 R >> >>", stream,
        [b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"])


def main():
    out_dir = sys.argv[1] if len(sys.argv) > 1 else "fixtures"
    os.makedirs(out_dir, exist_ok=True)
    fixtures = {
        "transparent.pdf": transparent_pdf(),
        "opaque.pdf": opaque_pdf(),
        "overlap.pdf": overlap_pdf(),
        "mixed.pdf": mixed_pdf(),
        "separated.pdf": separated_pdf(),
        "text.pdf": text_pdf(),
        "gradient.pdf": gradient_pdf(),
        "blend.pdf": blend_pdf(),
        "overprint.pdf": overprint_pdf(),
        "spot.pdf": spot_pdf(),
        "thin.pdf": thin_pdf(),
        "nearopaque.pdf": nearopaque_pdf(),
        "smask.pdf": smask_pdf(),
        "cmyk_shading.pdf": cmyk_shading_pdf(),
        "curve.pdf": curve_pdf(),
        "text_over_color.pdf": text_over_color_pdf(),
    }
    for name, data in fixtures.items():
        path = os.path.join(out_dir, name)
        with open(path, "wb") as f:
            f.write(data)
        print(f"wrote {path} ({len(data)} bytes)")


if __name__ == "__main__":
    main()
