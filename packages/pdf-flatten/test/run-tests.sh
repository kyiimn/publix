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

# 6. Flattening keeps appearance. A lost or recoloured region would change at
# least about 48000 pixels (one 105pt square at 150 dpi), so raster-edge noise
# must stay below 5000. total guards against misreading the BMP header.
# gradient.pdf and blend.pdf are the fixtures added after the binary analysis;
# blend_hue.pdf covers the non-separable blend (Hue) vectorization; text.pdf
# stays out because its glyph-edge noise (4806) is near the limit.
for name in transparent overlap mixed separated gradient blend blend_hue; do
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

if [[ "$fail" == "0" ]]; then
  echo "ALL TESTS PASSED"
else
  echo "TESTS FAILED"
  exit 1
fi
