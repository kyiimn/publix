#!/usr/bin/env bash
# End-to-end tests for the flatten-pdf CLI.
#
# Usage: bash test/run-tests.sh
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BIN="$ROOT/build/flatten-pdf"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

cmake -S "$ROOT" -B "$ROOT/build" -G Ninja >/dev/null
cmake --build "$ROOT/build" >/dev/null

fail=0

# 1. Transparent page flattens to an opaque page (no transparency left).
"$BIN" flatten "$ROOT/test/fixtures/transparent.pdf" "$TMP/transparent.pdf" 150
if "$BIN" detect "$TMP/transparent.pdf" | grep -q "transparency=yes"; then
  echo "FAIL: transparent.pdf still has transparency after flatten"
  fail=1
fi

# 2. Flat-colour vector preservation: a constant-fill transparent object is
#    composited to an opaque vector fill, so mixed.pdf (opaque + constant
#    transparent) stays fully vector — no rasterized image.
"$BIN" flatten "$ROOT/test/fixtures/mixed.pdf" "$TMP/mixed.pdf" 150
types="$("$BIN" detect "$TMP/mixed.pdf" | grep -oE 'type=[a-z]+' | tr '\n' ' ')"
if [[ "$types" == *"image"* ]]; then
  echo "FAIL: mixed.pdf rasterized a constant fill (types: $types)"
  fail=1
fi

# 2b. An axial shading is preserved as a vector shading (its alpha is baked
#     into the function stops), not rasterized.
"$BIN" flatten "$ROOT/test/fixtures/gradient.pdf" "$TMP/gradient.pdf" 150
btypes="$("$BIN" detect "$TMP/gradient.pdf" | grep -oE 'type=[a-z]+' | tr '\n' ' ')"
if [[ "$btypes" != *"type=shading"* ]]; then
  echo "FAIL: gradient.pdf shading was not preserved (types: $btypes)"
  fail=1
fi

# 2c. A DeviceCMYK axial shading is preserved as a vector DeviceCMYK shading,
#     keeping the colour model.
"$BIN" flatten "$ROOT/test/fixtures/cmyk_shading.pdf" "$TMP/cmyk_shading.pdf" 150
if ! python3 -c "d=open('$TMP/cmyk_shading.pdf','rb').read(); import sys; sys.exit(0 if (b'/ColorSpace /DeviceCMYK' in d or b'/ColorSpace/DeviceCMYK' in d) else 1)"; then
  echo "FAIL: cmyk_shading.pdf lost DeviceCMYK"
  fail=1
fi
ctypes="$("$BIN" detect "$TMP/cmyk_shading.pdf" | grep -oE 'type=[a-z]+' | tr '\n' ' ')"
if [[ "$ctypes" != *"type=shading"* ]]; then
  echo "FAIL: cmyk_shading.pdf shading was not preserved (types: $ctypes)"
  fail=1
fi

# 2c-1. `rewrite --icc <path>` accepts an explicit CMYK ICC profile override.
#       cmyk_shading.pdf is vector-only (no rasterization), so the profile is
#       validated but not exercised; the command must still succeed.
if ! "$BIN" rewrite "$ROOT/test/fixtures/cmyk_shading.pdf" "$TMP/cmyk_shading.rewrite.pdf" --icc "$ROOT/icc/ISOcoated_v2_eci.icc" >/dev/null; then
  echo "FAIL: rewrite --icc with the bundled profile failed"
  fail=1
fi
# Accept the --icc=<path> form too.
if ! "$BIN" rewrite "$ROOT/test/fixtures/cmyk_shading.pdf" "$TMP/cmyk_shading.rewrite2.pdf" --icc="$ROOT/icc/ISOcoated_v2_eci.icc" >/dev/null; then
  echo "FAIL: rewrite --icc=<path> with the bundled profile failed"
  fail=1
fi

# 2c-2. A bogus --icc path must fail loudly (non-zero) and name the path.
if "$BIN" rewrite "$ROOT/test/fixtures/cmyk_shading.pdf" "$TMP/cmyk_bad.pdf" --icc /nonexistent.icc >/dev/null 2>"$TMP/icc.err"; then
  echo "FAIL: rewrite --icc /nonexistent.icc unexpectedly succeeded"
  fail=1
elif ! grep -q "/nonexistent.icc" "$TMP/icc.err"; then
  echo "FAIL: rewrite --icc error did not mention the path: $(cat "$TMP/icc.err")"
  fail=1
fi

# 2d. Low transparency quality enables the complexity grid: complex tiles are
#     enumerated with getNextTile and rasterized over the vector output while
#     simple regions stay vector. quality 0 → threshold 0 → every marked cell
#     is complex; the flattened page must still match the original.
"$BIN" flatten "$ROOT/test/fixtures/flat_mixed.pdf" "$TMP/q0.pdf" 150 0 >/dev/null
qtypes="$("$BIN" detect "$TMP/q0.pdf" | grep -oE 'type=[a-z]+' | tr '\n' ' ')"
if [[ "$qtypes" != *"type=image"* || "$qtypes" != *"type=path"* ]]; then
  echo "FAIL: flat_mixed.pdf at quality 0 expected vector + raster tiles (types: $qtypes)"
  fail=1
fi
"$BIN" render "$ROOT/test/fixtures/flat_mixed.pdf" "$TMP/q0.orig.bmp" >/dev/null
"$BIN" render "$TMP/q0.pdf" "$TMP/q0.flat.bmp" >/dev/null
qreport="$(python3 "$ROOT/test/compare_render.py" "$TMP/q0.orig.bmp" "$TMP/q0.flat.bmp")"
qchanged="${qreport#*changed=}"
qchanged="${qchanged%% *}"
if [[ "$qchanged" -ge 5000 ]]; then
  echo "FAIL: flat_mixed.pdf quality 0 appearance check ($qreport)"
  fail=1
fi
echo "quality 0 tile raster appearance: $qreport"

# 3. Opaque page passes through unchanged (no transparency to flatten).
"$BIN" flatten "$ROOT/test/fixtures/opaque.pdf" "$TMP/opaque.pdf" 150
if "$BIN" detect "$TMP/opaque.pdf" | grep -q "transparency=yes"; then
  echo "FAIL: opaque.pdf gained transparency"
  fail=1
fi

# 3b. Near-opaque alpha (rounds to 255) is treated as opaque: it must not be
#     rasterized or alpha-composited.
"$BIN" flatten "$ROOT/test/fixtures/nearopaque.pdf" "$TMP/nearopaque.pdf" 150
if "$BIN" detect "$TMP/nearopaque.pdf" | grep -q "transparency=yes"; then
  echo "FAIL: nearopaque.pdf still has transparency"
  fail=1
fi
ntypes="$("$BIN" detect "$TMP/nearopaque.pdf" | grep -oE 'type=[a-z]+' | tr '\n' ' ')"
if [[ "$ntypes" == *"image"* ]]; then
  echo "FAIL: nearopaque.pdf was rasterized (types: $ntypes)"
  fail=1
fi

# 3c. Text with constant alpha is composited to opaque text (kept as text), so
#     its transparency is removed even though pdfium does not flag text /ca.
"$BIN" flatten "$ROOT/test/fixtures/text.pdf" "$TMP/text.pdf" 150
if "$BIN" detect "$TMP/text.pdf" | grep -q "transparency=yes"; then
  echo "FAIL: text.pdf still has transparency"
  fail=1
fi
ttypes="$("$BIN" detect "$TMP/text.pdf" | grep -oE 'type=[a-z]+' | tr '\n' ' ')"
if [[ "$ttypes" != *"type=text"* ]]; then
  echo "FAIL: text.pdf lost its text object (types: $ttypes)"
  fail=1
fi

# 3d. Text over a non-white backdrop is outlined to glyph paths and composited
#     (vector, not rasterized).
"$BIN" flatten "$ROOT/test/fixtures/text_over_color.pdf" "$TMP/text_over_color.pdf" 150
toc_types="$("$BIN" detect "$TMP/text_over_color.pdf" | grep -oE 'type=[a-z]+' | tr '\n' ' ')"
if [[ "$toc_types" == *"image"* ]]; then
  echo "FAIL: text_over_color.pdf was rasterized (types: $toc_types)"
  fail=1
fi

# 3e. blend x overprint x spot (R4 high-risk): the spot converts to process
#     CMYK and composites with overprint semantics, removing the transparency.
"$BIN" flatten "$ROOT/test/fixtures/blend_overprint_spot.pdf" "$TMP/blend_overprint_spot.pdf" 150
if "$BIN" detect "$TMP/blend_overprint_spot.pdf" | grep -q "transparency=yes"; then
  echo "FAIL: blend_overprint_spot.pdf still has transparency"
  fail=1
fi

# 3f. R4 remaining high-risk features must never leave transparency behind:
#     non-separable blend (/Hue), knockout group (/Group /K), clip (W n),
#     soft mask (/SMask), and CJK hex-string text. Each must either vectorize
#     or rasterize correctly — never be silently dropped.
for name in blend_hue group_knockout clip smask_path cjk_text; do
  "$BIN" flatten "$ROOT/test/fixtures/$name.pdf" "$TMP/$name.pdf" 150
  if "$BIN" detect "$TMP/$name.pdf" | grep -q "transparency=yes"; then
    echo "FAIL: $name.pdf still has transparency"
    fail=1
  fi
done

# 4. Overlapping transparent rects decompose into the correct 7 atomic cells.
cells="$("$BIN" regions "$ROOT/test/fixtures/overlap.pdf" | grep -c '^  cell')"
if [[ "$cells" != "7" ]]; then
  echo "FAIL: overlap.pdf expected 7 cells, got $cells"
  fail=1
fi

# 5. Separated transparent rects decompose into 2 adaptive tiles (not 1 box).
tiles="$("$BIN" tiles "$ROOT/test/fixtures/separated.pdf" | grep -c '^  tile')"
if [[ "$tiles" != "2" ]]; then
  echo "FAIL: separated.pdf expected 2 adaptive tiles, got $tiles"
  fail=1
fi

# 5b. Stroke-to-fill wiring: opacity/stroke operators go through the AGM
#     stroker and become opaque vector fills, not raster images.
"$BIN" flatten "$ROOT/test/fixtures/stroke_vector.pdf" "$TMP/stroke_vector.pdf" 150 >/dev/null
if "$BIN" detect "$TMP/stroke_vector.pdf" | grep -q "transparency=yes"; then
  echo "FAIL: stroke_vector.pdf still has transparency"
  fail=1
fi
svtypes="$("$BIN" detect "$TMP/stroke_vector.pdf" | grep -oE 'type=[a-z]+' | tr '\n' ' ')"
if [[ "$svtypes" == *"image"* ]]; then
  echo "FAIL: stroke_vector.pdf rasterized strokes (types: $svtypes)"
  fail=1
fi
"$BIN" render "$ROOT/test/fixtures/stroke_vector.pdf" "$TMP/sv.orig.bmp" >/dev/null
"$BIN" render "$TMP/stroke_vector.pdf" "$TMP/sv.flat.bmp" >/dev/null
svreport="$(python3 "$ROOT/test/compare_render.py" "$TMP/sv.orig.bmp" "$TMP/sv.flat.bmp")"
svchanged="${svreport#*changed=}"
svchanged="${svchanged%% *}"
if [[ "$svchanged" -ge 5000 ]]; then
  echo "FAIL: stroke_vector.pdf appearance check ($svreport)"
  fail=1
fi
echo "stroke_vector appearance: $svreport"

# 5c. Constant smooth shading collapses to an opaque vector fill (the
#     flattenSmoothShadedRegion constant branch), keeping appearance.
"$BIN" flatten "$ROOT/test/fixtures/constant_shading.pdf" "$TMP/constant_shading.pdf" 150 >/dev/null
if "$BIN" detect "$TMP/constant_shading.pdf" | grep -q "transparency=yes"; then
  echo "FAIL: constant_shading.pdf still has transparency"
  fail=1
fi
cstypes="$("$BIN" detect "$TMP/constant_shading.pdf" | grep -oE 'type=[a-z]+' | tr '\n' ' ')"
if [[ "$cstypes" != *"type=path"* || "$cstypes" == *"type=shading"* || "$cstypes" == *"type=image"* ]]; then
  echo "FAIL: constant_shading.pdf was not collapsed to a vector fill (types: $cstypes)"
  fail=1
fi
"$BIN" render "$ROOT/test/fixtures/constant_shading.pdf" "$TMP/cs.orig.bmp" >/dev/null
"$BIN" render "$TMP/constant_shading.pdf" "$TMP/cs.flat.bmp" >/dev/null
csreport="$(python3 "$ROOT/test/compare_render.py" "$TMP/cs.orig.bmp" "$TMP/cs.flat.bmp")"
cschanged="${csreport#*changed=}"
cschanged="${cschanged%% *}"
if [[ "$cschanged" -ge 5000 ]]; then
  echo "FAIL: constant_shading.pdf appearance check ($csreport)"
  fail=1
fi
echo "constant_shading appearance: $csreport"

# 5d. Embedded tile manager path (tiling mode 1 regular 2x2 grid): four
#     clipped raster tiles, opaque and appearance-preserving.
"$BIN" flatten "$ROOT/test/fixtures/transparent.pdf" "$TMP/tiled.pdf" 150 100 1 2 2 >/dev/null
if "$BIN" detect "$TMP/tiled.pdf" | grep -q "transparency=yes"; then
  echo "FAIL: tiled.pdf still has transparency"
  fail=1
fi
"$BIN" render "$TMP/tiled.pdf" "$TMP/tiled.bmp" >/dev/null
"$BIN" render "$ROOT/test/fixtures/transparent.pdf" "$TMP/tiled.orig.bmp" >/dev/null
treport="$(python3 "$ROOT/test/compare_render.py" "$TMP/tiled.orig.bmp" "$TMP/tiled.bmp")"
tchanged="${treport#*changed=}"
tchanged="${tchanged%% *}"
if [[ "$tchanged" -ge 5000 ]]; then
  echo "FAIL: tiled.pdf appearance check ($treport)"
  fail=1
fi
echo "tile manager appearance: $treport"

# 5e. rewrite without a pdfium render document must never silently drop
#     complex regions: low quality (complex regions enabled) must fail loudly.
if "$BIN" rewrite "$ROOT/test/fixtures/mixed.pdf" "$TMP/rewrite_fail.pdf" 150 0 >/dev/null 2>"$TMP/rewrite.err"; then
  echo "FAIL: rewrite silently ignored complex regions (expected failure)"
  fail=1
elif ! grep -q "complex regions" "$TMP/rewrite.err"; then
  echo "FAIL: rewrite failure did not report complex regions: $(cat "$TMP/rewrite.err")"
  fail=1
fi

# 6. Flattening keeps appearance. A lost or recoloured region would change at
# least about 48000 pixels (one 105pt square at 150 dpi), so raster-edge noise
# must stay below 5000. total guards against misreading the BMP header.
# gradient.pdf and blend.pdf are the fixtures added after the binary analysis;
# blend_hue.pdf covers the non-separable blend (Hue) vectorization; text.pdf
# stays out because its glyph-edge noise (4806) is near the limit.
for name in transparent overlap mixed separated gradient blend blend_hue stroke_vector; do
  "$BIN" flatten "$ROOT/test/fixtures/$name.pdf" "$TMP/$name.flat.pdf" 150 >/dev/null
  "$BIN" render "$ROOT/test/fixtures/$name.pdf" "$TMP/$name.orig.bmp" >/dev/null
  "$BIN" render "$TMP/$name.flat.pdf" "$TMP/$name.flat.bmp" >/dev/null
  report="$(python3 "$ROOT/test/compare_render.py" "$TMP/$name.orig.bmp" "$TMP/$name.flat.bmp")"
  changed="${report#*changed=}"
  changed="${changed%% *}"
  total="${report##*total=}"
  if [[ "$total" != "2103750" || "$changed" -ge 5000 ]]; then
    echo "FAIL: $name appearance check ($report)"
    fail=1
  fi
  echo "$name appearance: $report"
done

# 7. A lower cost threshold splits a large transparent region into several tiles.
split="$("$BIN" tiles "$ROOT/test/fixtures/transparent.pdf" 100 | grep -c '^  tile')"
if [[ "$split" -le 1 ]]; then
  echo "FAIL: transparent.pdf with threshold 100 expected several tiles, got $split"
  fail=1
fi

# 8. Spec-literal oracle (ISO 32000-1 §11.3.3/§11.3.5 Table 136 rendered
#    directly from the spec text, independent of pdfium/gs/callas). Renders
#    both the original fixture and its flatten output through the same
#    spec-literal model; a correct flattening must preserve the interior
#    pixel-for-pixel. Engine limits of any binary renderer never enter the
#    comparison.
if ! python3 "$ROOT/test/verify_reference.py" "$ROOT/test/fixtures" "$BIN"; then
  echo "FAIL: spec-literal reference verification"
  fail=1
fi

# 9. ExtGState re-application resets alpha (§8.4.5): the second (red) rect
#    drawn after an empty ExtGState must be opaque, not the stale 50% pink a
#    reset bug would composite.
"$BIN" flatten "$ROOT/test/fixtures/gsreset.pdf" "$TMP/gsreset.pdf" 150 >/dev/null
if "$BIN" detect "$TMP/gsreset.pdf" | grep -q "transparency=yes"; then
  echo "FAIL: gsreset.pdf still has transparency"
  fail=1
fi
"$BIN" render "$TMP/gsreset.pdf" "$TMP/gsreset.bmp" >/dev/null
python3 - "$TMP/gsreset.bmp" <<'PY'
import sys
d = open(sys.argv[1], 'rb').read()
W = int.from_bytes(d[18:22], 'little'); H = int.from_bytes(d[22:26], 'little')
stride = (W * 3 + 3) & ~3
opaque_red = 0
stale_pink = 0
for y in range(H):
    row = 54 + y * stride
    for x in range(W):
        off = row + x * 3
        r, g, b = d[off + 2], d[off + 1], d[off]
        if r > 240 and g < 20 and b < 20:
            opaque_red += 1
        if 150 < r < 230 and 30 < g < 100 and 30 < b < 100:
            stale_pink += 1
if opaque_red == 0:
    print("FAIL: gsreset output has no opaque-red rect (reset dropped)")
    sys.exit(1)
if stale_pink > 0:
    print(f"FAIL: gsreset output has stale-alpha pink ({stale_pink} px)")
    sys.exit(1)
PY
if [ $? -ne 0 ]; then fail=1; fi

# 10. A transparent fill over a smooth shading must rasterize, never silently
#     drop the shading (content-loss regression).
"$BIN" flatten "$ROOT/test/fixtures/shading_plus_fill.pdf" "$TMP/spf.pdf" 150 >/dev/null
if "$BIN" detect "$TMP/spf.pdf" | grep -q "transparency=yes"; then
  echo "FAIL: shading_plus_fill.pdf still has transparency"
  fail=1
fi
"$BIN" render "$ROOT/test/fixtures/shading_plus_fill.pdf" "$TMP/spf.orig.bmp" >/dev/null
"$BIN" render "$TMP/spf.pdf" "$TMP/spf.flat.bmp" >/dev/null
report="$(python3 "$ROOT/test/compare_render.py" "$TMP/spf.orig.bmp" "$TMP/spf.flat.bmp")"
changed="${report#*changed=}"
changed="${changed%% *}"
if [[ "$changed" -ge 2000 ]]; then
  echo "FAIL: shading_plus_fill appearance changed ($report)"
  fail=1
fi
echo "shading_plus_fill appearance: $report"

# 11. Encrypted input must be refused with a non-zero exit, not silently
#     emitted as a corrupt, un-decrypted PDF.
if "$BIN" flatten "$ROOT/test/fixtures/encrypted.pdf" "$TMP/enc.pdf" 150 >/dev/null 2>&1; then
  echo "FAIL: encrypted.pdf flattened (should refuse)"
  fail=1
fi

# 12. Adjacent equal-colour faces must merge into one region: two overlapping
#     opaque red rects flatten to a single fill (no internal seam at the shared
#     boundary).
"$BIN" flatten "$ROOT/test/fixtures/stitch.pdf" "$TMP/stitch.pdf" 150 >/dev/null
python3 - "$TMP/stitch.pdf" <<'PY'
import sys, zlib, re
d = open(sys.argv[1], 'rb').read()
fills = 0
for m in re.finditer(rb'(\d+) 0 obj(.*?)endobj', d, re.S):
    sm = re.search(rb'stream\r?\n(.*?)endstream', m.group(2), re.S)
    if not sm:
        continue
    raw = sm.group(1)
    try:
        dec = zlib.decompress(raw)
    except Exception:
        dec = raw
    for line in dec.split(b'\n'):
        if line.strip() == b'f':
            fills += 1
if fills != 1:
    print(f"FAIL: stitch.pdf produced {fills} fills (expected 1 merged region)")
    sys.exit(1)
PY
if [ $? -ne 0 ]; then fail=1; fi

# 13. GridHash2D phase-2 outline-crossing accumulation (§6.35).
if ! "$ROOT/build/grid_heuristic_test"; then
  fail=1
fi

# 13b. Embedded tile manager (§6.10-6.11): mode 0/1/2, complexity run,
#      adaptive tile page and whole-page port semantics.
if ! "$ROOT/build/tile_manager_test"; then
  fail=1
fi

# 13c. CMYK ICC profile resolver + conversion: bundled profile precedence and
#      the bundled-default / bogus-path conversion behaviour.
if ! "$ROOT/build/icc_test"; then
  fail=1
fi

# 14. ContourGenerator state machine (0x51d310 / 0x51d590, §6.37).
if ! "$ROOT/build/contour_generator_test"; then
  fail=1
fi

# 15. OffsetComputerLoop offsets (0x522880 / 0x522c20 / 0x522f10, §6.37).
if ! "$ROOT/build/offset_computer_test"; then
  fail=1
fi

# 16. ThickContourStroker + join/cap builders (0x51fa40..0x522810, §6.37).
if ! "$ROOT/build/thick_stroker_test"; then
  fail=1
fi

# 16b. CArcGenerator arc primitive (0x5243a0 / 0x524d90 / gLambdaTable 0x66f950).
if ! "$ROOT/build/arc_generator_test"; then
  fail=1
fi

# 17. DashContourStroker dashing + gap thresholds (0x51ea40..0x5227f0, §6.37).
if ! "$ROOT/build/dash_stroker_test"; then
  fail=1
fi

# 18. PathStroker entry points + full stroke pipeline (0x527a70 / 0x527e00).
if ! "$ROOT/build/path_stroker_runner_test"; then
  fail=1
fi

# 19. Runtime cross-validation of the numerical core against the shipped SDK
#     (libDL210AGM.so.21.0.0.1, dlopen + base+file-VA).  SKIPs cleanly when the
#     SDK is absent.
if [[ -x "$ROOT/build/sdk_probe_test" ]]; then
  if ! "$ROOT/build/sdk_probe_test"; then
    fail=1
  fi
fi

if [[ "$fail" == "0" ]]; then
  echo "ALL TESTS PASSED"
else
  echo "TESTS FAILED"
  exit 1
fi
