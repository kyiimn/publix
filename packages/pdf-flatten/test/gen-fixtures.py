#!/usr/bin/env python3
"""Generate transparency test fixtures for pdf-flatten.

Creates minimal PDFs with and without transparency (constant alpha via
ExtGState), used to verify transparency detection and, later, flattening.

Usage: python3 gen-fixtures.py [output_dir]
"""
import sys
import os


def build_pdf(objects, trailer_extra=b""):
    out = bytearray(b"%PDF-1.4\n")
    offsets = []
    for i, body in enumerate(objects, 1):
        offsets.append(len(out))
        out += f"{i} 0 obj\n".encode() + body + b"\nendobj\n"
    xref = len(out)
    out += f"xref\n0 {len(objects) + 1}\n0000000000 65535 f \n".encode()
    for off in offsets:
        out += f"{off:010d} 00000 n \n".encode()
    extra = (b" " + trailer_extra) if trailer_extra else b""
    out += (f"trailer\n<< /Size {len(objects) + 1} /Root 1 0 R".encode() +
            extra + b" >>\nstartxref\n" + f"{xref}\n%%EOF\n".encode())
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
        b"<< /Type /ExtGState /CA 0.999 /ca 0.999 >>",
        b"<< /ExtGState << /GS1 4 0 R >> >>", stream, [])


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


def blend_overprint_spot_pdf():
    # CMYK cyan rect + a Separation spot (PANTONE) rect painted with Multiply
    # blend, fill overprint, and 50% alpha — the R4 high-risk combination
    # blend x overprint x spot. The flattener must convert the spot to its
    # process CMYK and composite with overprint semantics (source-over, not the
    # blend mode), removing the transparency.
    stream = (b"1 0 0 0 k\n50 50 200 200 re\nf\n"
              b"/GS1 gs /GS2 gs\n/CS1 cs\n1 scn\n150 150 200 200 re\nf\n")
    return build_pdf([
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        (b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] "
         b"/Resources << /ColorSpace << /CS1 6 0 R >> "
         b"/ExtGState << /GS1 4 0 R /GS2 5 0 R >> >> /Contents 8 0 R >>"),
        b"<< /Type /ExtGState /BM /Multiply /op true /OP true /OPM 1 >>",
        b"<< /Type /ExtGState /CA 0.5 /ca 0.5 >>",
        b"[/Separation /PANTONE /DeviceCMYK 7 0 R]",
        b"<< /FunctionType 2 /Domain [0 1] /C0 [0 0 0 0] /C1 [0 1 0 0] /N 1 >>",
        b"<< /Length " + str(len(stream)).encode() + b" >>\nstream\n" +
        stream + b"endstream",
    ])


def text_over_color_pdf():
    # Semi-transparent red text over an opaque blue rect (a non-white backdrop).
    # The flattener must keep the glyphs as a text clip and composite them.
    stream = (b"0 0 1 rg\n100 100 300 300 re\nf\n"
              b"/GS1 gs BT /F1 72 Tf 1 0 0 rg 150 250 Td (PDF) Tj ET\n")
    return page_objects(
        SEMI_TRANSPARENT,
        b"<< /ExtGState << /GS1 4 0 R >> /Font << /F1 5 0 R >> >>", stream,
        [b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"])


def blend_hue_pdf():
    # Two opaque rects, the second painted with the non-separable /Hue blend.
    # Non-separable blends cannot be vectorized by the plane map, so the page
    # must rasterize (correctly, via pdfium) rather than leave transparency.
    stream = (b"1 0 0 rg\n100 100 200 200 re\nf\n"
              b"/GS1 gs\n0 0 1 rg\n200 100 200 200 re\nf\n")
    return page_objects(
        b"<< /Type /ExtGState /BM /Hue >>",
        b"<< /ExtGState << /GS1 4 0 R >> >>", stream, [])


def group_knockout_pdf():
    # A knockout transparency group (/Group /S /Transparency /K true) with an
    # opaque blue rect and a semi-transparent red rect. Knockout means the red
    # erases the blue (not composited), so the overlap is red over white, not
    # blue+red. The flattener must rasterize the group rather than composite it.
    stream = (b"0 0 1 rg\n150 150 300 200 re\nf\n"
              b"/GS1 gs\n1 0 0 rg\n250 250 300 200 re\nf\n")
    return build_pdf([
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        (b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] "
         b"/Group << /S /Transparency /CS /DeviceRGB /K true >> "
         b"/Resources << /ExtGState << /GS1 4 0 R >> >> /Contents 5 0 R >>"),
        b"<< /Type /ExtGState /CA 0.5 /ca 0.5 >>",
        b"<< /Length " + str(len(stream)).encode() + b" >>\nstream\n" +
        stream + b"endstream",
    ])


def clip_pdf():
    # A clip path (W n) with a semi-transparent red fill. The flattener cannot
    # vectorize the clip, so it must rasterize (preserving the clip) rather than
    # drop the clip or leave transparency.
    stream = (b"150 150 300 200 re W n\n"
              b"/GS1 gs\n1 0 0 rg\n100 100 400 300 re\nf\n")
    return page_objects(
        SEMI_TRANSPARENT,
        b"<< /ExtGState << /GS1 4 0 R >> >>", stream, [])


def smask_path_pdf():
    # A soft mask (/SMask) applied to a red fill via ExtGState. The flattener
    # must detect the soft mask and rasterize it (applying the alpha), rather
    # than silently dropping it and emitting an opaque red.
    stream = b"/GS1 gs\n1 0 0 rg\n150 150 300 200 re\nf\n"
    return page_objects(
        b"<< /Type /ExtGState /SMask << /S /Alpha /G 5 0 R >> >>",
        b"<< /ExtGState << /GS1 4 0 R >> >>", stream,
        [b"<< /FunctionType 2 /Domain [0 1] /C0 [0.5] /C1 [0.5] /N 1 >>"])


def gsreset_pdf():
    # GS1 applies /ca 0.5, then GS2 explicitly sets /ca 1 per ISO 32000-1 §8.4.5
    # (omitted ExtGState keys preserve the current graphics state). A stale-alpha
    # bug would composite the second (red) rect at 50% instead of opaque.
    stream = (b"/GS1 gs\n0 0 0 rg\n50 50 100 100 re\nf\n"
              b"/GS2 gs\n1 0 0 rg\n100 100 50 50 re\nf\n")
    return page_objects(
        b"<< /Type /ExtGState /ca 0.5 >>",
        b"<< /ExtGState << /GS1 4 0 R /GS2 5 0 R >> >>", stream,
        [b"<< /Type /ExtGState /ca 1 >>"])


def shading_plus_fill_pdf():
    # A semi-transparent fill over a smooth shading: the composite is not a
    # constant colour, so the page must rasterize (never drop the shading).
    resources = b"<< /ExtGState << /GS1 4 0 R >> /Shading << /Sh1 5 0 R >> >>"
    stream = b"q /GS1 gs\n0 0 0 rg\n50 50 100 100 re\nf\nQ\nq\n/Sh1 sh\nQ\n"
    return page_objects(SEMI_TRANSPARENT, resources, stream, [
        (b"<< /ShadingType 2 /ColorSpace /DeviceRGB /Coords [0 0 200 0] "
         b"/Function 6 0 R /Extend [true true] >>"),
        b"<< /FunctionType 2 /Domain [0 1] /C0 [1 0 0] /C1 [0 0 1] /N 1 >>",
    ])


def stitch_pdf():
    # Two overlapping opaque red rectangles of identical colour: the flattener
    # must merge them into a single region so no hairline seam is emitted at
    # the shared (internal) boundary.
    stream = b"1 0 0 rg\n0 0 100 100 re f\n1 0 0 rg\n50 0 100 100 re f\n"
    return build_pdf([
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Resources << >> /Contents 4 0 R >>",
        b"<< /Length " + str(len(stream)).encode() + b" >>\nstream\n" + stream + b"endstream",
    ])


def encrypted_pdf():
    # A document whose trailer carries /Encrypt. The flattener must refuse it
    # cleanly (non-zero exit) rather than emit a corrupt, un-decrypted PDF.
    return build_pdf([
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] "
        b"/Resources << >> /Contents 4 0 R >>",
        b"<< /Length 29 >>\nstream\n1 0 0 rg\n50 50 100 100 re\nf\nendstream",
    ], trailer_extra=b"/Encrypt 9 0 R")


def cjk_text_pdf():
    # CJK text (Type0 CIDFont, hex string) at 50% alpha. The flattener must
    # detect the hex-string text and rasterize it (or keep it as text), rather
    # than silently dropping the glyphs.
    stream = b"/GS1 gs BT /F1 36 Tf 1 0 0 rg 100 400 Td <D55C> Tj ET\n"
    return page_objects(
        SEMI_TRANSPARENT,
        b"<< /ExtGState << /GS1 4 0 R >> /Font << /F1 5 0 R >> >>", stream,
        [b"<< /Type /Font /Subtype /Type0 /BaseFont /AdobeSongStd-Light "
          b"/Encoding /UniGB-UCS2-H /DescendantFonts [6 0 R] >>",
         b"<< /Type /Font /Subtype /CIDFontType0 /BaseFont /AdobeSongStd-Light "
          b"/CIDSystemInfo << /Registry (Adobe) /Ordering (GB1) /Supplement 4 >> "
          b"/FontDescriptor 7 0 R >>",
         b"<< /Type /FontDescriptor /FontName /AdobeSongStd-Light /Flags 4 "
          b"/FontBBox [0 -200 1000 800] /ItalicAngle 0 /Ascent 800 "
          b"/Descent -200 /CapHeight 700 /StemV 80 >>"])


def stroke_vector_pdf():
    # A semi-transparent red fill plus opaque stroked paths (solid and dashed
    # round-cap). The stroke operators must be converted to opaque vector fills
    # through the AGM stroker (never left transparent or silently rasterized).
    resources = b"<< /ExtGState << /GS1 4 0 R >> >>"
    stream = (b"q /GS1 gs 1 0 0 rg 150 150 200 200 re f Q\n"
              b"0 0 0 RG 4 w 100 400 m 400 400 l S\n"
              b"0 0 1 RG 3 w 1 J [12 8] 0 d 300 100 m 300 500 l S\n")
    return page_objects(SEMI_TRANSPARENT, resources, stream, [])


def constant_shading_pdf():
    # A provably constant smooth shading (FunctionType 2 C0 == C1). The
    # flattenSmoothShadedRegion constant branch must collapse it to an opaque
    # vector fill (composited with alpha), not leave transparency or rasterize.
    resources = b"<< /ExtGState << /GS1 4 0 R >> /Shading << /Sh1 5 0 R >> >>"
    stream = b"/GS1 gs\n/Sh1 sh\n"
    return page_objects(SEMI_TRANSPARENT, resources, stream, [
        (b"<< /ShadingType 2 /ColorSpace /DeviceRGB /Coords [100 100 400 300] "
         b"/Function 6 0 R /Extend [true true] >>"),
        b"<< /FunctionType 2 /Domain [0 1] /C0 [1 0 0] /C1 [1 0 0] /N 1 >>",
    ])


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
        "blend_overprint_spot.pdf": blend_overprint_spot_pdf(),
        "blend_hue.pdf": blend_hue_pdf(),
        "group_knockout.pdf": group_knockout_pdf(),
        "clip.pdf": clip_pdf(),
        "smask_path.pdf": smask_path_pdf(),
        "cjk_text.pdf": cjk_text_pdf(),
        "gsreset.pdf": gsreset_pdf(),
        "shading_plus_fill.pdf": shading_plus_fill_pdf(),
        "encrypted.pdf": encrypted_pdf(),
        "stitch.pdf": stitch_pdf(),
        "stroke_vector.pdf": stroke_vector_pdf(),
        "constant_shading.pdf": constant_shading_pdf(),
    }
    for name, data in fixtures.items():
        path = os.path.join(out_dir, name)
        with open(path, "wb") as f:
            f.write(data)
        print(f"wrote {path} ({len(data)} bytes)")


if __name__ == "__main__":
    main()
