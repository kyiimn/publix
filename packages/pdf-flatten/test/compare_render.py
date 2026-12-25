#!/usr/bin/env python3
"""Pixel-compare two same-size 24-bit BMPs written by `flatten-pdf render`.

Prints `max_diff` (largest per-channel difference), `changed` (pixels whose
largest channel difference exceeds 16), `bbox` (pixel range of those pixels) and
`total` (pixel count). 16 ignores
resampling noise at raster edges; test/run-tests.sh asserts on `changed`.

Usage: python3 test/compare_render.py A.bmp B.bmp
"""
import struct
import sys

CHANNEL_IGNORE = 16


def read_bmp(path):
    with open(path, "rb") as f:
        data = f.read()
    pixel_offset = struct.unpack_from("<I", data, 10)[0]
    width, height = struct.unpack_from("<ii", data, 18)
    row_size = (width * 3 + 3) & ~3
    row_bytes = width * 3
    rows = [
        data[pixel_offset + y * row_size: pixel_offset + y * row_size + row_bytes]
        for y in range(abs(height))
    ]
    return width, abs(height), rows


def main():
    if len(sys.argv) != 3:
        sys.exit("usage: compare_render.py A.bmp B.bmp")
    width_a, height_a, rows_a = read_bmp(sys.argv[1])
    width_b, height_b, rows_b = read_bmp(sys.argv[2])
    if (width_a, height_a) != (width_b, height_b):
        sys.exit("size mismatch: %dx%d vs %dx%d" % (width_a, height_a, width_b, height_b))

    max_diff = 0
    changed = 0
    bbox = None
    for y, (row_a, row_b) in enumerate(zip(rows_a, rows_b)):
        if row_a == row_b:
            continue
        for x in range(0, width_a * 3, 3):
            diff = max(
                abs(row_a[x] - row_b[x]),
                abs(row_a[x + 1] - row_b[x + 1]),
                abs(row_a[x + 2] - row_b[x + 2]),
            )
            if diff > max_diff:
                max_diff = diff
            if diff > CHANNEL_IGNORE:
                changed += 1
                px, py = x // 3, y
                if bbox is None:
                    bbox = [px, py, px, py]
                else:
                    bbox = [min(bbox[0], px), min(bbox[1], py), max(bbox[2], px), max(bbox[3], py)]
    bbox_text = "none" if bbox is None else "%d,%d-%d,%d" % tuple(bbox)
    print("max_diff=%d changed=%d bbox=%s total=%d" % (max_diff, changed, bbox_text, width_a * height_a))


if __name__ == "__main__":
    main()
