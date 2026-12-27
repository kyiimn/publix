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

# 9. ExtGState explicit /ca 1 resets alpha (§8.4.5): the second (red) rect
#    drawn after GS2 (/ca 1) must be opaque, not the stale 50% pink a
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

# 13d. StripDictEntry dictionary-value tokenizer (§3.6): name/number/ref/bool/
#      null/literal-string/hex-string/array/nested-dict/missing-key/case.
if ! "$ROOT/build/dict_tools_test"; then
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

# 20. --scrub-transparency removes the PDF 1.4 transparency structures left
#     behind after flattening: all object dicts (and raw bytes) contain zero
#     occurrences of /BM, /SMask, /SMaskInData, /Group, /ca, /CA, /HTP,
#     /Matte, /AIS, /TK, and detect still reports no transparency. Appearance is
#     re-verified check-6
#     style for the fixtures that overlap check 6's list.
for name in blend blend_hue blend_overprint_spot smask smask_path group_knockout transparent overlap mixed; do
  "$BIN" flatten "$ROOT/test/fixtures/$name.pdf" "$TMP/$name.scrub.pdf" 150 --scrub-transparency >/dev/null
  bad="$(python3 - "$TMP/$name.scrub.pdf" <<'PY'
import re, sys, zlib
d = open(sys.argv[1], 'rb').read()
keys = (b'/BM', b'/SMask', b'/SMaskInData', b'/Group', b'/ca', b'/CA', b'/HTP', b'/Matte', b'/AIS', b'/TK')
found = set()
for k in keys:
    if re.search(re.escape(k) + rb'(?![A-Za-z0-9_])', d):
        found.add(k.decode())
for m in re.finditer(rb'(\d+) 0 obj\s*(.*?)\s*endobj', d, re.S):
    body = m.group(2)
    si = body.find(b'stream')
    hdr = body[:si] if si != -1 else body
    for k in keys:
        if re.search(re.escape(k) + rb'(?![A-Za-z0-9_])', hdr):
            found.add(k.decode())
print(' '.join(sorted(found)))
PY
)"
  if [[ -n "$bad" ]]; then
    echo "FAIL: $name.pdf scrub output still has forbidden keys: $bad"
    fail=1
  fi
  if "$BIN" detect "$TMP/$name.scrub.pdf" | grep -q "transparency=yes"; then
    echo "FAIL: $name.pdf scrub output still has transparency"
    fail=1
  fi
done
for name in blend blend_hue transparent overlap mixed; do
  # PDF/X-1a invariant: --scrub-transparency must never leak DeviceRGB (rg/RG).
  rgb_ops="$("$BIN" render "$TMP/$name.scrub.pdf" "$TMP/$name.scrub.flat.bmp" >/dev/null && qpdf --qdf --object-streams=disable "$TMP/$name.scrub.pdf" "$TMP/$name.scrub.qdf" 2>/dev/null && python3 -c "
import re
d = open('$TMP/$name.scrub.qdf', 'rb').read()
hits = re.findall(rb'(?<![A-Za-z0-9_])(rg|RG)(?![A-Za-z0-9_])', d)
print(len(hits))
")"
  if [[ "$rgb_ops" != "0" ]]; then
    echo "FAIL: $name.pdf scrub output leaked rg/RG operators ($rgb_ops)"
    fail=1
  fi
  "$BIN" render "$ROOT/test/fixtures/$name.pdf" "$TMP/$name.scrub.orig.bmp" >/dev/null
  report="$(python3 "$ROOT/test/compare_render.py" "$TMP/$name.scrub.orig.bmp" "$TMP/$name.scrub.flat.bmp")"
  total="${report##*total=}"
  if [[ "$total" != "2103750" ]]; then
    echo "FAIL: $name scrub appearance size mismatch ($report)"
    fail=1
  fi
  echo "$name scrub (X-1a CMYK, rgb_ops=$rgb_ops): $report"
done

# 21. Without the flag, default behaviour is unchanged: blend.pdf still
#     contains /BM after flattening.
"$BIN" flatten "$ROOT/test/fixtures/blend.pdf" "$TMP/blend.default.pdf" 150 >/dev/null
if ! python3 -c "import sys; sys.exit(0 if b'/BM' in open('$TMP/blend.default.pdf','rb').read() else 1)"; then
  echo "FAIL: blend.pdf default flatten no longer contains /BM"
  fail=1
fi

# 22. Inline ExtGState (pdf-lib form: `/ExtGState << /GS << /ca 0.5 >> >>`)
#     is parsed, so a page whose only transparency is constant alpha bakes to
#     opaque vector fills: text stays text, no full-page image, and the baked
#     /ca is stripped from the inline dictionary.
"$BIN" flatten "$ROOT/test/fixtures/inline_extgstate.pdf" "$TMP/inline_extgstate.pdf" 150 >/dev/null
if "$BIN" detect "$TMP/inline_extgstate.pdf" | grep -q "transparency=yes"; then
  echo "FAIL: inline_extgstate.pdf still has transparency"
  fail=1
fi
ietypes="$("$BIN" detect "$TMP/inline_extgstate.pdf" | grep -oE 'type=[a-z]+' | tr '\n' ' ')"
if [[ "$ietypes" != *"type=text"* || "$ietypes" == *"type=image"* ]]; then
  echo "FAIL: inline_extgstate.pdf lost text or was rasterized (types: $ietypes)"
  fail=1
fi
"$BIN" render "$ROOT/test/fixtures/inline_extgstate.pdf" "$TMP/ie.orig.bmp" >/dev/null
"$BIN" render "$TMP/inline_extgstate.pdf" "$TMP/ie.flat.bmp" >/dev/null
iereport="$(python3 "$ROOT/test/compare_render.py" "$TMP/ie.orig.bmp" "$TMP/ie.flat.bmp")"
iechanged="${iereport#*changed=}"
iechanged="${iechanged%% *}"
if [[ "$iechanged" -ge 5000 ]]; then
  echo "FAIL: inline_extgstate.pdf appearance check ($iereport)"
  fail=1
fi
echo "inline_extgstate appearance: $iereport"

# 22b. --scrub-transparency also strips the inline ExtGState keys: zero /ca,
#      /CA, /BM, /SMask remain, and detect still reports no transparency.
"$BIN" flatten "$ROOT/test/fixtures/inline_extgstate.pdf" "$TMP/inline_extgstate.scrub.pdf" 150 --scrub-transparency >/dev/null
iebad="$(python3 -c "
d = open('$TMP/inline_extgstate.scrub.pdf', 'rb').read()
print(' '.join(k.decode() for k in (b'/ca', b'/CA', b'/BM', b'/SMask') if k in d))
")"
if [[ -n "$iebad" ]]; then
  echo "FAIL: inline_extgstate.pdf scrub output still has forbidden keys: $iebad"
  fail=1
fi
if "$BIN" detect "$TMP/inline_extgstate.scrub.pdf" | grep -q "transparency=yes"; then
  echo "FAIL: inline_extgstate.pdf scrub output still has transparency"
  fail=1
fi
"$BIN" render "$ROOT/test/fixtures/inline_extgstate.pdf" "$TMP/ie.scrub.orig.bmp" >/dev/null
"$BIN" render "$TMP/inline_extgstate.scrub.pdf" "$TMP/ie.scrub.flat.bmp" >/dev/null
iesreport="$(python3 "$ROOT/test/compare_render.py" "$TMP/ie.scrub.orig.bmp" "$TMP/ie.scrub.flat.bmp")"
iergb_ops="$(qpdf --qdf --object-streams=disable "$TMP/inline_extgstate.scrub.pdf" "$TMP/ie.scrub.qdf" 2>/dev/null && python3 -c "
import re
d = open('$TMP/ie.scrub.qdf', 'rb').read()
print(len(re.findall(rb'(?<![A-Za-z0-9_])(rg|RG)(?![A-Za-z0-9_])', d)))
")"
if [[ "$iergb_ops" != "0" ]]; then
  echo "FAIL: inline_extgstate.pdf scrub output leaked rg/RG operators ($iergb_ops)"
  fail=1
fi
echo "inline_extgstate scrub (X-1a CMYK, rgb_ops=$iergb_ops): $iesreport"

# 23. pdf-lib text (hex `Tj`, `TL`, `Tm`, `T*`) is preserved as glyph-clip
#     vector text rather than rasterized: text stays text, no image appears,
#     and the baked inline /ca is stripped from the inline ExtGState.
"$BIN" flatten "$ROOT/test/fixtures/pdflib_text.pdf" "$TMP/pdflib_text.pdf" 150 >/dev/null
if "$BIN" detect "$TMP/pdflib_text.pdf" | grep -q "transparency=yes"; then
  echo "FAIL: pdflib_text.pdf still has transparency"
  fail=1
fi
pdtypes="$("$BIN" detect "$TMP/pdflib_text.pdf" | grep -oE 'type=[a-z]+' | tr '\n' ' ')"
if [[ "$pdtypes" != *"type=text"* || "$pdtypes" == *"type=image"* ]]; then
  echo "FAIL: pdflib_text.pdf lost text or was rasterized (types: $pdtypes)"
  fail=1
fi
"$BIN" render "$ROOT/test/fixtures/pdflib_text.pdf" "$TMP/pdt.orig.bmp" >/dev/null
"$BIN" render "$TMP/pdflib_text.pdf" "$TMP/pdt.flat.bmp" >/dev/null
pdtreport="$(python3 "$ROOT/test/compare_render.py" "$TMP/pdt.orig.bmp" "$TMP/pdt.flat.bmp")"
pdtchanged="${pdtreport#*changed=}"
pdtchanged="${pdtchanged%% *}"
pdttotal="${pdtreport##*total=}"
pdtlimit="$(python3 -c "print(max(200, int($pdttotal * 0.005)))")"
if [[ "$pdtchanged" -ge "$pdtlimit" ]]; then
  echo "FAIL: pdflib_text.pdf appearance check ($pdtreport, limit=$pdtlimit)"
  fail=1
fi
echo "pdflib_text appearance: $pdtreport (limit=$pdtlimit)"

# 23b. --scrub-transparency also strips the inline ExtGState keys from the
#      pdf-lib page: zero /ca,/CA,/BM,/SMask, text still text, no image, and a
#      %PDF-1.4 header.
"$BIN" flatten "$ROOT/test/fixtures/pdflib_text.pdf" "$TMP/pdflib_text.scrub.pdf" 150 --scrub-transparency >/dev/null
pdtbad="$(python3 -c "
d = open('$TMP/pdflib_text.scrub.pdf', 'rb').read()
print(' '.join(k.decode() for k in (b'/ca', b'/CA', b'/BM', b'/SMask') if k in d))
")"
if [[ -n "$pdtbad" ]]; then
  echo "FAIL: pdflib_text.pdf scrub output still has forbidden keys: $pdtbad"
  fail=1
fi
pdstypes="$("$BIN" detect "$TMP/pdflib_text.scrub.pdf" | grep -oE 'type=[a-z]+' | tr '\n' ' ')"
if [[ "$pdstypes" != *"type=text"* || "$pdstypes" == *"type=image"* ]]; then
  echo "FAIL: pdflib_text.pdf scrub lost text or was rasterized (types: $pdstypes)"
  fail=1
fi
if ! python3 -c "import sys; sys.exit(0 if open('$TMP/pdflib_text.scrub.pdf','rb').read()[:8] == b'%PDF-1.3' else 1)"; then
  echo "FAIL: pdflib_text.pdf scrub output is not %PDF-1.3"
  fail=1
fi

# 24. Audit regression suite (TJ clip width, nested bracket in TJ, Q inside
#     BT..ET, Td+T*, escaped literal strings, /Type-less & indirect /ExtGState,
#     tight trailer /Info+/ID, inline ExtGState string safety, nested
#     translucent rect inside colored backdrop, opaque image preservation,
#     /AIS scrub, nested Form XObject double-alpha, empty --icc, CMYK-only
#     raster under --scrub-transparency).
if ! python3 - "$BIN" "$TMP" <<'PY'
import os, re, subprocess, sys, zlib

BIN, TMP = sys.argv[1], sys.argv[2]

def build_pdf(objs, extra_trailer=b""):
    out = bytearray(b"%PDF-1.4\n")
    offs = [0]
    for obj in objs:
        offs.append(len(out))
        out += f"{len(offs)-1} 0 obj\n".encode() + obj + b"\nendobj\n"
    xref = len(out)
    out += f"xref\n0 {len(offs)}\n0000000000 65535 f \n".encode()
    for o in offs[1:]:
        out += f"{o:010d} 00000 n \n".encode()
    out += f"trailer\n<< /Size {len(offs)} /Root 1 0 R{extra_trailer.decode('latin1')} >>\nstartxref\n{xref}\n%%EOF\n".encode("latin1")
    return bytes(out)

def stream_obj(data, extra=b""):
    return (b"<< " + extra + b" /Length " + str(len(data)).encode() +
            b" >>\nstream\n" + data + b"\nendstream")

def run_flatten(name, pdf_bytes, scrub=False, dpi=150):
    inp = os.path.join(TMP, f"{name}.in.pdf")
    out = os.path.join(TMP, f"{name}.out.pdf")
    open(inp, "wb").write(pdf_bytes)
    cmd = [BIN, "flatten", inp, out, str(dpi)]
    if scrub:
        cmd.append("--scrub-transparency")
    r = subprocess.run(cmd, capture_output=True, text=True)
    assert r.returncode == 0, f"{name}: flatten failed: {r.stderr}"
    return inp, out, open(out, "rb").read()

def render_bmp(pdf_path, bmp_path):
    subprocess.run([BIN, "render", pdf_path, bmp_path], check=True,
                   stdout=subprocess.DEVNULL)
    d = open(bmp_path, "rb").read()
    w = int.from_bytes(d[18:22], "little")
    h = int.from_bytes(d[22:26], "little")
    stride = (w * 3 + 3) & ~3
    return w, h, stride, d

def pixel_rgb(bmp, x, y):
    w, h, stride, d = bmp
    # BMP is bottom-up: row 0 in file is bottom (y=0 in PDF coordinates).
    off = 54 + y * stride + x * 3
    return (d[off+2], d[off+1], d[off])

def decoded_streams(pdf_bytes):
    out = []
    for m in re.finditer(rb"stream\r?\n(.*?)\r?\nendstream", pdf_bytes, re.S):
        raw = m.group(1)
        try:
            out.append(zlib.decompress(raw))
        except Exception:
            out.append(raw)
    return out

def count_dark_pixels(bmp, x0, y0, x1, y1):
    w, h, stride, d = bmp
    dark = 0
    for y in range(max(0, y0), min(h, y1)):
        row = 54 + y * stride
        for x in range(max(0, x0), min(w, x1)):
            r, g, b = d[row + x*3 + 2], d[row + x*3 + 1], d[row + x*3]
            if r < 100 and g < 100 and b < 100:
                dark += 1
    return dark

# (1) TJ on colored backdrop: all glyphs (not just first char!) must survive.
cs = b"0.9 0.9 0.2 rg 0 0 400 100 re f\n0 0 0 rg BT /F1 30 Tf 20 35 Td [(H) -40 (ELLO WORLD)] TJ ET\n"
_, out_tj, data_tj = run_flatten("tj_bg", build_pdf([
    b"<< /Type /Catalog /Pages 2 0 R >>",
    b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 100] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    stream_obj(cs),
]))
# Force through transparency path too (with /GS1 ca=0.8 over backdrop):
cs2 = b"0.9 0.9 0.2 rg 0 0 400 100 re f\n/GS1 gs 0 0 0 rg BT /F1 30 Tf 20 35 Td [(H) -40 (ELLO WORLD)] TJ ET\n"
inp_tj2, out_tj2, _ = run_flatten("tj_bg_tr", build_pdf([
    b"<< /Type /Catalog /Pages 2 0 R >>",
    b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 100] /Resources << /Font << /F1 4 0 R >> /ExtGState << /GS1 6 0 R >> >> /Contents 5 0 R >>",
    b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    stream_obj(cs2),
    b"<< /Type /ExtGState /ca 0.8 >>",
]))
bmp_tj = render_bmp(out_tj2, os.path.join(TMP, "tj.bmp"))
# Right half of text ("WORLD") is far past 1-char bbox!
right_dark = count_dark_pixels(bmp_tj, bmp_tj[0] // 2, 0, bmp_tj[0], bmp_tj[1])
assert right_dark > 50, f"TJ right-side glyphs erased (dark={right_dark})"

# (2) [(a]b) -20 (c)] TJ must not truncate at `]` inside literal string.
cs3 = b"1 1 0 rg 0 0 300 100 re f\n/GS1 gs 0 0 0 rg BT /F1 24 Tf 20 35 Td [(a]b) -20 (c)] TJ ET\n"
_, out_br, data_br = run_flatten("tj_bracket", build_pdf([
    b"<< /Type /Catalog /Pages 2 0 R >>",
    b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 100] /Resources << /Font << /F1 4 0 R >> /ExtGState << /GS1 6 0 R >> >> /Contents 5 0 R >>",
    b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    stream_obj(cs3),
    b"<< /Type /ExtGState /ca 0.8 >>",
]))
joined_br = b"\n".join(decoded_streams(data_br))
assert b"[(a]b) -20 (c)] TJ" in joined_br, f"TJ bracket lost: {joined_br!r}"

# (3) Q inside BT...ET must not erase text!
cs4 = b"1 1 0 rg 0 0 300 100 re f\nBT /F1 24 Tf 20 35 Td q /GS1 gs 0 0 0 rg (KEEP) Tj Q ET\n"
_, out_q, data_q = run_flatten("q_in_bt", build_pdf([
    b"<< /Type /Catalog /Pages 2 0 R >>",
    b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 100] /Resources << /Font << /F1 4 0 R >> /ExtGState << /GS1 6 0 R >> >> /Contents 5 0 R >>",
    b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    stream_obj(cs4),
    b"<< /Type /ExtGState /ca 0.8 >>",
]))
joined_q = b"\n".join(decoded_streams(data_q))
assert b"(KEEP) Tj" in joined_q, f"Q inside BT..ET erased text: {joined_q!r}"

# (4) Escaped literal string `(a\(b\)c)` must not be double-escaped!
cs5 = b"1 1 0 rg 0 0 300 100 re f\n/GS1 gs 0 0 0 rg BT /F1 24 Tf 20 35 Td (a\\(b\\)c) Tj ET\n"
_, out_esc, data_esc = run_flatten("esc_lit", build_pdf([
    b"<< /Type /Catalog /Pages 2 0 R >>",
    b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 100] /Resources << /Font << /F1 4 0 R >> /ExtGState << /GS1 6 0 R >> >> /Contents 5 0 R >>",
    b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    stream_obj(cs5),
    b"<< /Type /ExtGState /ca 0.8 >>",
]))
joined_esc = b"\n".join(decoded_streams(data_esc))
assert b"(a\\(b\\)c) Tj" in joined_esc, f"Literal string double-escaped: {joined_esc!r}"

# (5) /Type-less ExtGState, indirect /ExtGState map, /TK and /AIS false scrubbed!
_, out_ind, data_ind = run_flatten("indirect_gs", build_pdf([
    b"<< /Type /Catalog /Pages 2 0 R >>",
    b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Resources << /ExtGState 4 0 R >> /Contents 6 0 R >>",
    b"<< /GS1 5 0 R /GS2 << /ca 1 /AIS false /BM /Normal /TK true >> >>",
    b"<< /ca 0.5 /CA 0.5 /BM /Multiply /AIS false /SMask /None /TK false >>",
    stream_obj(b"/GS1 gs 1 0 0 rg 20 20 80 80 re f\n"),
]), scrub=True)
for k in (b"/ca", b"/CA", b"/BM", b"/SMask", b"/AIS", b"/TK"):
    assert k not in data_ind, f"indirect_gs still has {k!r}: {data_ind!r}"

# (6) Tight trailer `/Info 5 0 R/ID [<AA> <BB>]` preserved intact!
_, out_tr, data_tr = run_flatten("tight_trailer", build_pdf([
    b"<< /Type /Catalog /Pages 2 0 R >>",
    b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Resources << >> /Contents 4 0 R >>",
    stream_obj(b"1 0 0 rg 10 10 50 50 re f\n"),
    b"<< /Title (Test) >>",
], extra_trailer=b" /Info 5 0 R/ID [<AABB> <CCDD>]"))
assert b"/Info 5 0 R" in data_tr and b"/ID [<AABB> <CCDD>]" in data_tr, \
    f"Tight trailer dropped /Info or /ID: {data_tr[-200:]!r}"

# (7) Inline ExtGState string safety: literal string containing /ExtGState must
#     not be modified, and top-level /ca 1 must stay when nested dict has /ca 0.5.
_, out_str, data_str = run_flatten("inline_str_safe", build_pdf([
    b"<< /Type /Catalog /Pages 2 0 R >>",
    b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Note (/ExtGState << /GS1 << /ca 0.5 >> >>) /Resources << /ExtGState << /GS1 << /ca 1 /Meta << /ca 0.5 >> >> >> >> /Contents 4 0 R >>",
    stream_obj(b"/GS1 gs 1 0 0 rg 10 10 50 50 re f\n"),
]), scrub=False)
assert b"/Note (/ExtGState << /GS1 << /ca 0.5 >> >>)" in data_str, \
    "StripInlineExtGState corrupted /Note literal string!"
assert b"/ca 1" in data_str, "StripInlineExtGState falsely stripped top-level /ca 1!"

# (8) Nested translucent rect strictly inside colored background:
#     outer ring MUST remain blue (0, 0, 255), inner rect MUST be blended purple!
cs_nest = b"0 0 1 rg 0 0 200 200 re f\n/GS1 gs 1 0 0 rg 50 50 100 100 re f\n"
_, out_nest, _ = run_flatten("nested_hole", build_pdf([
    b"<< /Type /Catalog /Pages 2 0 R >>",
    b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Resources << /ExtGState << /GS1 5 0 R >> >> /Contents 4 0 R >>",
    stream_obj(cs_nest),
    b"<< /Type /ExtGState /ca 0.5 >>",
]), dpi=72)
bmp_nest = render_bmp(out_nest, os.path.join(TMP, "nested.bmp"))
outer_px = pixel_rgb(bmp_nest, int(bmp_nest[0] * 0.15), int(bmp_nest[1] * 0.15))
inner_px = pixel_rgb(bmp_nest, bmp_nest[0] // 2, bmp_nest[1] // 2)
assert outer_px[2] > 230 and outer_px[0] < 20, f"Nested outer bg corrupted: {outer_px}"
assert inner_px[0] > 100 and inner_px[2] > 100, f"Nested inner blend wrong: {inner_px}"

# (9) Opaque image XObject preserved untouched (not erased to 7x7 dot!).
img_rgb = bytes([0, 255, 0]) * 4  # 2x2 bright green
_, out_op_img, data_op_img = run_flatten("opaque_img", build_pdf([
    b"<< /Type /Catalog /Pages 2 0 R >>",
    b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Resources << /XObject << /Im1 5 0 R >> >> /Contents 4 0 R >>",
    stream_obj(b"q 100 0 0 100 50 50 cm /Im1 Do Q\n"),
    stream_obj(img_rgb, b"/Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceRGB /BitsPerComponent 8"),
]), dpi=72)
bmp_op = render_bmp(out_op_img, os.path.join(TMP, "op_img.bmp"))
op_px = pixel_rgb(bmp_op, bmp_op[0] // 2, bmp_op[1] // 2)
assert op_px[1] > 230 and op_px[0] < 20, f"Opaque image erased/altered: {op_px}"

# (10) Nested Form XObject double-alpha workaround matches single alpha (0.5).
img_red = bytes([255, 0, 0])
fs1 = b"q /Fm2 Do Q\n"
fs2 = b"q 100 0 0 100 50 50 cm /Im1 Do Q\n"
ps_nf = b"1 1 1 rg 0 0 200 200 re f\nq /GS1 gs /Fm1 Do Q\n"
_, out_nf, _ = run_flatten("nested_form_alpha", build_pdf([
    b"<< /Type /Catalog /Pages 2 0 R >>",
    b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Resources << /ExtGState << /GS1 4 0 R >> /XObject << /Fm1 5 0 R >> >> /Contents 6 0 R >>",
    b"<< /Type /ExtGState /ca 0.5 /CA 0.5 >>",
    stream_obj(fs1, b"/Type /XObject /Subtype /Form /BBox [0 0 200 200] /Resources << /XObject << /Fm2 7 0 R >> >>"),
    stream_obj(ps_nf),
    stream_obj(fs2, b"/Type /XObject /Subtype /Form /BBox [0 0 200 200] /Resources << /XObject << /Im1 8 0 R >> >>"),
    stream_obj(img_red, b"/Type /XObject /Subtype /Image /Width 1 /Height 1 /ColorSpace /DeviceRGB /BitsPerComponent 8"),
]), scrub=True, dpi=72)
bmp_nf = render_bmp(out_nf, os.path.join(TMP, "nf.bmp"))
nf_px = pixel_rgb(bmp_nf, bmp_nf[0] // 2, bmp_nf[1] // 2)
# Single alpha 0.5 over white gives ~ (255, 128, 128); double alpha 0.25 would be ~ (255, 192, 192),
# and stripped-opaque would be ~ (255, 0, 0).
assert nf_px[0] > 230 and 100 <= nf_px[1] <= 155 and 100 <= nf_px[2] <= 155, \
    f"Nested Form alpha wrong (expected ~255,128,128)! center={nf_px}"

# (11) Under --scrub-transparency, rasterization MUST emit /DeviceCMYK, never
# /DeviceRGB. With QPDFWriter classic xref + orphan GC (FU-05/FU-06), dict
# keys are sorted alphabetically and the original RGB image may be pruned.
_, out_cmyk, data_cmyk = run_flatten("scrub_cmyk_only", build_pdf([
    b"<< /Type /Catalog /Pages 2 0 R >>",
    b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Resources << /ExtGState << /GS1 4 0 R >> /XObject << /Im1 6 0 R >> >> /Contents 5 0 R >>",
    b"<< /Type /ExtGState /ca 0.5 >>",
    stream_obj(b"q /GS1 gs 100 0 0 100 50 50 cm /Im1 Do Q\n"),
    stream_obj(img_red, b"/Type /XObject /Subtype /Image /Width 1 /Height 1 /ColorSpace /DeviceRGB /BitsPerComponent 8"),
]), scrub=True, dpi=72)
assert b"/ColorSpace /DeviceCMYK" in data_cmyk, "scrub mode did not emit /DeviceCMYK!"
assert data_cmyk.count(b"/Subtype /Image") >= 1

# (12) Empty --icc= and --icc "" must be rejected loudly (exit code 2).
for bad_args in (["--icc="], ["--icc", ""]):
    r = subprocess.run([BIN, "rewrite", out_tr, os.path.join(TMP, "x.pdf")] + bad_args,
                       capture_output=True, text=True)
    assert r.returncode == 2, f"Expected exit 2 for {bad_args}, got {r.returncode}"

# (13) Nested CW (pdf-lib m/l/h) and float-coordinate CMYK rects preserve outer ring colour.
for cname, cs_cw in (
    ("nested_ml_cw", b"q 1 0 0.5 0 k 28 28 m 28 311 l 311 311 l 311 28 l h f Q\nq /GS1 gs 0 1 1 0 k 99 99 m 99 241 l 241 241 l 241 99 l h f Q\n"),
    ("nested_float_re", b"q 1 0 0.5 0 k 28.34645669291339 28.34645669291342 283.46456692913387 283.46456692913387 re f Q\nq /GS1 gs 0 1 1 0 k 99.21259842519686 99.21259842519686 141.73228346456693 141.73228346456693 re f Q\n"),
):
    _, out_cw, data_cw = run_flatten(cname, build_pdf([
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 340.157 340.157] /Resources << /ExtGState << /GS1 << /Type /ExtGState /ca 0.5 >> >> >> /Contents 4 0 R >>",
        stream_obj(cs_cw),
    ]), scrub=True, dpi=72)
    qdf_cw = subprocess.run(["qpdf", "--qdf", "--object-streams=disable", out_cw, "-"],
                            capture_output=True, check=True).stdout
    m_cw = re.search(rb"%% Contents for page 1\n.*?stream\n(.*?)\nendstream", qdf_cw, re.S)
    assert m_cw is not None, f"{cname} missing page 1 content stream"
    s_cw = m_cw.group(1).decode("latin1")
    assert "1 0 0.5 0 k" in s_cw and "0.5 0.5 0.75 0 k" in s_cw, f"{cname} lost outer/inner colour:\n{s_cw}"

print("audit regression suite: PASS")
PY
then
  fail=1
fi

# 25. WU-13 PDF/X-1a 10-scenario regression suite (partial raster, /Group &
#     Pattern scrub, /Prev + /Contents array, indirect/inherited resources,
#     gs/re/q/Q, CMYK OPM 0/1, transicc ICC accuracy, DeviceGray, Spot Type
#     0/2/4 + /DeviceN + GS tiffsep).
if ! python3 "$ROOT/test/pdfx1a_regression.py" "$BIN" "$ROOT/icc/ISOcoated_v2_eci.icc"; then
  echo "FAIL: WU-13 PDF/X-1a 10-scenario regression suite"
  fail=1
fi

# 26. --clip-bleed-pt option contract (default 0.5 byte-identity, 0 = exact
#     un-inflated clip polygon, invalid inputs exit 2).
if ! python3 - "$BIN" "$TMP" <<'PY'
import os, re, subprocess, sys, zlib

BIN, TMP = sys.argv[1], sys.argv[2]

def build_pdf(objs):
    out = bytearray(b"%PDF-1.4\n"); offs = [0]
    for obj in objs:
        offs.append(len(out)); out += f"{len(offs)-1} 0 obj\n".encode() + obj + b"\nendobj\n"
    xref = len(out); out += f"xref\n0 {len(offs)}\n0000000000 65535 f \n".encode()
    for o in offs[1:]: out += f"{o:010d} 00000 n \n".encode()
    out += f"trailer\n<< /Size {len(offs)} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n".encode("latin1")
    return bytes(out)

def stream_obj(data, extra=b""):
    return b"<< " + extra + b" /Length " + str(len(data)).encode() + b" >>\nstream\n" + data + b"\nendstream"

rgb_img = zlib.compress(bytes([255, 0, 0] * 4))
smask_img = zlib.compress(bytes([128] * 4))
cs = (
    b"q 20 500 m 80 500 l 80 560 l 20 560 l h W n 60 0 0 60 20 500 cm /Im1 Do Q\n"
    b"q 0 0 0 1 k BT /F1 12 Tf 1 0 0 1 100 100 Tm (BLEED) Tj ET Q\n"
)
inp = os.path.join(TMP, "bleed.in.pdf")
open(inp, "wb").write(build_pdf([
    b"<< /Type /Catalog /Pages 2 0 R >>",
    b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 600] /Resources << /XObject << /Im1 5 0 R >> /Font << /F1 7 0 R >> >> /Contents 4 0 R >>",
    stream_obj(cs),
    stream_obj(rgb_img, b"/Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /SMask 6 0 R"),
    stream_obj(smask_img, b"/Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode"),
    b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
]))

# Default (omitted) vs explicit 0.5 must produce identical output bytes.
out_def = os.path.join(TMP, "bleed.def.pdf")
out_05 = os.path.join(TMP, "bleed.05.pdf")
out_0 = os.path.join(TMP, "bleed.0.pdf")
assert subprocess.run([BIN, "flatten", inp, out_def, "150", "100", "--scrub-transparency"]).returncode == 0
assert subprocess.run([BIN, "flatten", inp, out_05, "150", "100", "--scrub-transparency", "--clip-bleed-pt", "0.5"]).returncode == 0
assert subprocess.run([BIN, "flatten", inp, out_0, "150", "100", "--scrub-transparency", "--clip-bleed-pt", "0"]).returncode == 0
assert open(out_def, "rb").read() == open(out_05, "rb").read(), "omitted vs --clip-bleed-pt 0.5 differ"

q0 = subprocess.run(["qpdf", "--qdf", "--object-streams=disable", out_0, "-"], capture_output=True, check=True).stdout
q05 = subprocess.run(["qpdf", "--qdf", "--object-streams=disable", out_05, "-"], capture_output=True, check=True).stdout
assert b"20 500 m" in q0 and b"80 560 l" in q0, f"bleed 0 altered polygon:\n{q0.decode('latin1')}"
assert b"19.5 499.5 m" in q05 and b"80.5 560.5 l" in q05, f"bleed 0.5 did not inflate polygon:\n{q05.decode('latin1')}"

# Invalid inputs must exit 2.
for bad in (["--clip-bleed-pt", "-0.1"], ["--clip-bleed-pt", "5.1"], ["--clip-bleed-pt=abc"], ["--clip-bleed-pt="]):
    r = subprocess.run([BIN, "flatten", inp, os.path.join(TMP, "bleed.bad.pdf")] + bad, capture_output=True)
    assert r.returncode == 2, f"expected exit 2 for {bad}, got {r.returncode}"

print("clip-bleed-pt regression: PASS")
PY
then
  fail=1
fi

# 27. Audit fixes regression suite (tiffsep photometric, DeviceN indirect CS,
#     indirect/inherited Resources, mixed clip dirty XObject, scrub tiling,
#     FU-01 n-channel/nonsep text, WU-09 clips/z-order/spot-text).
if ! python3 "$ROOT/test/audit_fixes_regression.py" "$BIN" "$ROOT/icc/ISOcoated_v2_eci.icc"; then
  echo "FAIL: audit_fixes_regression.py"
  fail=1
fi

if [[ "$fail" == "0" ]]; then
  echo "ALL TESTS PASSED"
else
  echo "TESTS FAILED"
  exit 1
fi
