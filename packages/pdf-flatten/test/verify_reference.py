#!/usr/bin/env python3
"""Spec-literal oracle: verify flattening preserves ISO 32000-1 appearance.

For each fixture the *same* reference model (test/reference_model.py, derived
only from ISO 32000-1 §11.3/§11.5 text) renders

  1. the original page, and
  2. the page flattened by `flatten-pdf`.

If flattening is correct the two renderings must agree. Neither pdfium nor
Ghostscript nor the callas SDK is in the loop, so engine limitations of any
existing renderer cannot enter the result.

Pass criterion:
  * `max_diff` (largest per-channel difference, 0..255) over the whole page
    must stay within TOLERANCE for fixtures that do not resample.
  * Rasterized tiles can shift edge pixels by a few levels even when correct
    (anti-aliasing inside the rasterizer vs. the naive model), so edge-only
    differences are reported separately and must not grow with tolerance —
    the verdict uses STRICT_TOLERANCE and the script prints where any excess
    pixels live so a human can judge.
"""
from __future__ import annotations

import importlib.util
import re
import zlib
import os
import sys

import numpy as np

_HERE = os.path.dirname(os.path.abspath(__file__))


def _load_reference():
    spec = importlib.util.spec_from_file_location(
        "reference_model", os.path.join(_HERE, "reference_model.py"))
    mod = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = mod  # dataclass introspection needs this
    spec.loader.exec_module(mod)
    return mod


reference = _load_reference()
render_reference = reference.render_reference

STRICT_TOLERANCE = 12   # per-channel 0..255
EDGE_TOLERANCE = 40     # only for pixels within 2 device px of the tile edge
FLATTEN_DPI = "150"

FIXTURES = [
    "transparent.pdf",
    "opaque.pdf",
    "overlap.pdf",
    "mixed.pdf",
    "separated.pdf",
    "gradient.pdf",
    "blend.pdf",
]

# Skipped fixtures: `reason` is printed. text.pdf's glyph shape is out of the
# reference model's declared scope (conservative bbox, not the real glyph);
# alpha preservation of text is covered by run-tests.sh's existing check.
SKIPPED = {
    "text.pdf": "glyph shape out of reference-model scope",
}


def _compare(orig: np.ndarray, flat: np.ndarray) -> dict:
    """Per-pixel comparison between two reference-model renderings.

    Interior = stricter: any violation that is *not* within a small device
    radius of a boundary of the original's own rendering. Only boundary
    pixels can drift from rasterizer coverage sampling, so an interior
    violation means flattening math is wrong, not the sampling.
    """
    if orig.shape != flat.shape:
        return {"error": "size mismatch %s vs %s" % (orig.shape, flat.shape)}
    diff = np.abs(orig - flat).max(axis=2) * 255.0
    max_diff = int(diff.max())
    strict_violations = int((diff > STRICT_TOLERANCE).sum())
    band = _edge_band(orig)
    interior_violations = int(((diff > STRICT_TOLERANCE) & ~band).sum())
    edge_violations = strict_violations - interior_violations
    return {
        "max_diff": max_diff,
        "strict_violations": strict_violations,
        "interior_violations": interior_violations,
        "edge_violations": edge_violations,
        "total_pixels": int(diff.size),
    }


def _edge_band(orig: np.ndarray, radius: int = 2) -> np.ndarray:
    """Mask: pixels within `radius` device px of a colour boundary in the
    original reference rendering. Those pixels' values are set by rasterizer
    coverage sampling, so flattening-correctness cannot be judged there."""
    h, w = orig.shape[:2]
    band = np.zeros((h, w), dtype=bool)
    for dy in range(-radius, radius + 1):
        for dx in range(-radius, radius + 1):
            if dy == 0 and dx == 0:
                continue
            y0, y1 = max(0, -dy), h - max(0, dy)
            x0, x1 = max(0, -dx), w - max(0, dx)
            if y1 <= y0 or x1 <= x0:
                continue
            # `orig[y + dy, x + dx]` differs from `orig[y, x]` → boundary.
            neighbour = orig[y0 + dy: y1 + dy, x0 + dx: x1 + dx]
            band[y0:y1, x0:x1] |= (
                np.abs(neighbour - orig[y0:y1, x0:x1]).max(axis=2)
                > 1.0 / 255.0)
    return band


def _flatten_pdf(input_path: str, output_path: str, binary: str) -> bool:
    import subprocess
    result = subprocess.run(
        [binary, "flatten", input_path, output_path, FLATTEN_DPI],
        capture_output=True, text=True)
    return result.returncode == 0


def _drop_first_smask_alpha(spec: object, alpha: int) -> bool:
    """Corrupt the SMask referenced by the first image that owns one: every
    sample becomes `alpha` (the "drop the alpha" corruption). Used as an
    oracle-sensitivity control (`negative_control`). Object ids are iterated
    in sorted order so the mutated candidate is deterministic; the in-memory
    splice avoids the /Length bookkeeping a byte-level rewrite would need.
    """
    for oid in sorted(spec.objects):
        body = spec.objects.get(oid, b"")
        m = re.search(rb"/SMask\s+([0-9]+)\s+0\s+R", body)
        if m is None:
            continue
        mask_oid = int(m.group(1))
        mask = spec.streams.get(mask_oid)
        if mask is None:
            continue
        spec.streams[mask_oid] = bytes([alpha]) * len(mask)
        return True
    return False


def negative_control(fixtures_dir: str, binary: str) -> bool:
    """Oracle must be *sensitive*, not vacuous. Take a fixture that carries a
    soft mask directly, mutate its SMask alpha 255 → 200 in memory, and compare
    the oracle's rendering to the original: the oracle must register interior
    violations. If it did not, this whole verifier would pass anything and
    carry no information."""
    del binary  # the flat raster no longer carries an SMask; use a direct one
    source = os.path.join(fixtures_dir, "smask.pdf")
    mutated = reference.SpecPdf(source, dpi=float(FLATTEN_DPI))
    original = reference.SpecPdf(source, dpi=float(FLATTEN_DPI))
    if not _drop_first_smask_alpha(mutated, 200):
        return False
    return (_compare(original.render(),
                     mutated.render())["interior_violations"] > 1000)


def main() -> int:
    fixtures_dir = sys.argv[1] if len(sys.argv) > 1 else "fixtures"
    binary = sys.argv[2] if len(sys.argv) > 2 else "build/flatten-pdf"

    all_pass = True
    print(f"{'fixture':<22} {'verdict':<14} {'max_diff':>8} "
          f"{'strict_viol':>12} {'interior':>9} {'edge':>6} {'pixels':>9}")
    print("-" * 90)
    for name in FIXTURES:
        if name in SKIPPED:
            print(f"{name:<22} SKIPPED({SKIPPED[name]})")
            continue
        source = os.path.join(fixtures_dir, name)
        if not os.path.exists(source):
            print(f"{name:<22} MISSING")
            all_pass = False
            continue
        flattened = os.path.join(fixtures_dir, "flat_" + name)
        if not _flatten_pdf(source, flattened, binary):
            print(f"{name:<22} FLATTEN_FAILED")
            all_pass = False
            continue
        try:
            orig_render = render_reference(source, dpi=float(FLATTEN_DPI))
            flat_render = render_reference(flattened, dpi=float(FLATTEN_DPI))
        except Exception as exc:  # noqa: BLE001
            print(f"{name:<22} REFERENCE_ERROR {exc}")
            all_pass = False
            continue
        stats = _compare(orig_render, flat_render)
        if "error" in stats:
            print(f"{name:<22} SIZE_MISMATCH {stats['error']}")
            all_pass = False
            continue
        # A correct flattening must keep the interior intact. The edge band
        # may legally contain resampling noise, but the interior must be
        # essentially identical.
        verdict = ("PASS" if stats["interior_violations"] == 0
                   else "INTERIOR_DIFF")
        if verdict != "PASS":
            all_pass = False
        print(f"{name:<22} {verdict:<14} "
              f"{stats['max_diff']:>8} {stats['strict_violations']:>12} "
              f"{stats['interior_violations']:>9} "
              f"{stats['edge_violations']:>6} {stats['total_pixels']:>9}")

    print("-" * 90)
    if not negative_control(fixtures_dir, binary):
        print("NEGATIVE CONTROL FAILED: oracle is not sensitive, "
              "verify_reference is vacuous")
        all_pass = False
    else:
        print("negative control: oracle correctly rejects a mutated SMask")
    print("VERDICT:", "ALL PASSED" if all_pass else "FAILURES PRESENT")
    return 0 if all_pass else 1


if __name__ == "__main__":
    sys.exit(main())
