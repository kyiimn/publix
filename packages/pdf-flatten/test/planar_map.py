#!/usr/bin/env python3
"""Planar map: decompose a page into atomic regions (faces of the path
arrangement) with per-face paint stacks, then composite each face's stack to
an opaque colour (§6.25 Bentley-Ottmann sweep, §6.26 compositing).

This removes the "rasterize every transparent region" approximation: each
atomic region is composited to a single opaque colour and can be re-emitted as
a vector fill, preserving colour spaces the way Adobe's flattener does.

Exactness: segment intersections are computed exactly (all pairs — the same
result as a sweep-line, just O(n²) instead of O(n log n)); faces are traced
with a half-edge structure; paint stacks are assigned by interior sampling
with the non-zero winding rule.
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import List, Optional, Tuple

Pt = Tuple[float, float]


def _cross(o: Pt, a: Pt, b: Pt) -> float:
    return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])


def _on_segment(a: Pt, b: Pt, p: Pt) -> bool:
    return (min(a[0], b[0]) - 1e-9 <= p[0] <= max(a[0], b[0]) + 1e-9 and
            min(a[1], b[1]) - 1e-9 <= p[1] <= max(a[1], b[1]) + 1e-9 and
            abs(_cross(a, b, p)) < 1e-7)


def _seg_intersect(a1: Pt, a2: Pt, b1: Pt, b2: Pt) -> Optional[Pt]:
    d1 = _cross(b1, b2, a1)
    d2 = _cross(b1, b2, a2)
    d3 = _cross(a1, a2, b1)
    d4 = _cross(a1, a2, b2)
    if ((d1 > 0 and d2 < 0) or (d1 < 0 and d2 > 0)) and \
       ((d3 > 0 and d4 < 0) or (d3 < 0 and d4 > 0)):
        denom = (a1[0] - a2[0]) * (b1[1] - b2[1]) - \
                (a1[1] - a2[1]) * (b1[0] - b2[0])
        if abs(denom) < 1e-12:
            return None
        t = ((a1[0] - b1[0]) * (b1[1] - b2[1]) -
             (a1[1] - b1[1]) * (b1[0] - b2[0])) / denom
        return (a1[0] + t * (a2[0] - a1[0]), a1[1] + t * (a2[1] - a1[1]))
    # Collinear overlap: return the shared endpoint if any.
    if _on_segment(b1, b2, a1):
        return a1
    if _on_segment(b1, b2, a2):
        return a2
    if _on_segment(a1, a2, b1):
        return b1
    if _on_segment(a1, a2, b2):
        return b2
    return None


@dataclass
class Obj:
    """A painted page object (axis-aligned rect or polyline)."""
    poly: List[Pt]
    color: Tuple[float, ...]
    alpha: float = 1.0
    blend: str = "Normal"
    space: str = "RGB"      # "RGB" (3), "CMYK" (4), "DeviceN" (1 tint)
    overprint: bool = False
    spot_name: str = ""     # colour-space name for DeviceN emission


def _white(space: str) -> Tuple[float, ...]:
    if space == "CMYK":
        return (0.0, 0.0, 0.0, 0.0)
    if space == "DeviceN":
        return (0.0,)
    return (1.0, 1.0, 1.0)


def _edges(obj: Obj) -> List[Tuple[Pt, Pt]]:
    pts = obj.poly + [obj.poly[0]]
    return [(pts[i], pts[i + 1]) for i in range(len(obj.poly))]


def _key(p: Pt) -> Tuple[int, int]:
    return (round(p[0], 4), round(p[1], 4))


def build_arrangement(objects: List[Obj]):
    """Return (vertices, segments) of the exact path arrangement.

    vertices: dict pt -> index. segments: list of (vi, vj) edges.
    """
    segments = []
    for obj in objects:
        for (a, b) in _edges(obj):
            segments.append((a, b))

    # Collect every unique point: segment endpoints plus all pairwise
    # intersections.
    point_set: dict = {}
    for (a, b) in segments:
        point_set[_key(a)] = a
        point_set[_key(b)] = b
        for (c, d) in segments:
            if (a, b) == (c, d):
                continue
            ip = _seg_intersect(a, b, c, d)
            if ip is not None:
                point_set[_key(ip)] = ip

    verts = list(point_set.values())
    vid = {_key(p): i for i, p in enumerate(verts)}

    edges = set()
    for (a, b) in segments:
        on = sorted([p for p in verts if _on_segment(a, b, p)],
                    key=lambda p: (p[0] - a[0]) ** 2 + (p[1] - a[1]) ** 2)
        for p, q in zip(on, on[1:]):
            edges.add((vid[_key(p)], vid[_key(q)]))

    return verts, list(edges)


def extract_faces(verts: List[Pt], edges: List[Tuple[int, int]]):
    """Trace the bounded faces of a planar subdivision with a half-edge walk.

    Each undirected edge is two directed half-edges. For a half-edge (u → v),
    its successor on the face is the twin of the edge (v → w) that is the
    clockwise neighbour of (v → u) at vertex v. The walk then traces each face
    counter-clockwise (positive signed area); the single unbounded outer face
    traces clockwise and is dropped.
    """
    import math

    adj: dict = {}
    for (u, v) in edges:
        adj.setdefault(u, []).append(v)
        adj.setdefault(v, []).append(u)

    # next_vertex[(v, u)] = w, where (v → w) is the clockwise neighbour of
    # (v → u) around vertex v.
    next_vertex: dict = {}
    for v, nbrs in adj.items():
        srt = sorted(nbrs, key=lambda u: math.atan2(
            verts[u][1] - verts[v][1], verts[u][0] - verts[v][0]))
        k = len(srt)
        for i, u in enumerate(srt):
            next_vertex[(v, u)] = srt[(i - 1) % k]

    used: set = set()
    faces = []
    for u in adj:
        for v in adj[u]:
            if (u, v) in used:
                continue
            face = [u]
            cur = (u, v)
            while cur not in used:
                used.add(cur)
                cu, cv = cur
                face.append(cv)
                cur = (cv, next_vertex[(cv, cu)])
            if len(face) >= 4:
                # Signed area: keep counter-clockwise (bounded) faces only.
                area = 0.0
                for i in range(len(face) - 1):
                    a, b = verts[face[i]], verts[face[i + 1]]
                    area += a[0] * b[1] - a[1] * b[0]
                if area > 0:
                    faces.append(face)
    return faces


def point_in_poly(pt: Pt, poly: List[Pt]) -> bool:
    winding = 0
    pts = poly + [poly[0]]
    for (xa, ya), (xb, yb) in zip(pts, pts[1:]):
        if ya <= pt[1]:
            if yb > pt[1] and _cross((xa, ya), (xb, yb), pt) > 0:
                winding += 1
        elif yb <= pt[1] and _cross((xa, ya), (xb, yb), pt) < 0:
            winding -= 1
    return winding != 0


def face_interior(verts: List[Pt], face: List[int]) -> Pt:
    """A point strictly inside a (possibly concave) polygon, via ear clipping."""
    pts = [verts[i] for i in face]
    n = len(pts)
    for i in range(n):
        prev, cur, nxt = pts[(i - 1) % n], pts[i], pts[(i + 1) % n]
        if _cross(prev, cur, nxt) <= 0:
            continue  # reflex vertex, not an ear
        ear = True
        for j, q in enumerate(pts):
            if j in ((i - 1) % n, i, (i + 1) % n):
                continue
            if _point_in_triangle(q, prev, cur, nxt):
                ear = False
                break
        if ear:
            return ((prev[0] + cur[0] + nxt[0]) / 3.0,
                    (prev[1] + cur[1] + nxt[1]) / 3.0)
    xs = [p[0] for p in pts]
    ys = [p[1] for p in pts]
    return (sum(xs) / n, sum(ys) / n)


def _point_in_triangle(p: Pt, a: Pt, b: Pt, c: Pt) -> bool:
    d1 = _cross(a, b, p)
    d2 = _cross(b, c, p)
    d3 = _cross(c, a, p)
    neg = (d1 < 0) or (d2 < 0) or (d3 < 0)
    pos = (d1 > 0) or (d2 > 0) or (d3 > 0)
    return not (neg and pos)


def paint_stack(pt: Pt, objects: List[Obj]) -> List[Obj]:
    return [o for o in objects if point_in_poly(pt, o.poly)]


def blend(cb: float, cs: float, mode: str) -> float:
    if mode in ("Normal", "Compatible"):
        return cs
    if mode == "Multiply":
        return cb * cs
    if mode == "Screen":
        return cb + cs - cb * cs
    if mode == "Darken":
        return min(cb, cs)
    if mode == "Lighten":
        return max(cb, cs)
    return cs


def composite_stack(stack: List[Obj]) -> Optional[Tuple[float, ...]]:
    """Composite a paint stack bottom-to-top, in the stack's colour space.

    RGB composites against white (1,1,1); CMYK against white (0,0,0,0) — its
    zero ink — so a constant-alpha CMYK fill reduces to `c * alpha`; DeviceN
    (spot) tints reduce to `tint * alpha` (ISO §11.3.4 per-component blend).
    """
    if not stack:
        return None
    space = stack[0].space
    c = list(_white(space))
    for o in stack:
        for i, cs in enumerate(o.color):
            cb = c[i]
            if o.overprint and cs == 0.0:
                continue  # overprint: zero source components preserve backdrop
            c[i] = (1.0 - o.alpha) * cb + o.alpha * blend(cb, cs, o.blend)
    return tuple(c)


def flatten_regions(objects: List[Obj]):
    """Return a list of (polygon_points, opaque_rgb) atomic regions.

    Uses the half-edge face extraction (exact for arbitrary polygons, not just
    axis-aligned rects). Each face's paint stack is sampled at its centroid
    (correct for convex faces) and composited.
    """
    verts, edges = build_arrangement(objects)
    faces = extract_faces(verts, edges)
    regions = []
    for face in faces:
        pts = [verts[i] for i in face[:-1]]  # drop the closing duplicate
        if len(pts) < 3:
            continue
        cx, cy = face_interior(verts, face)
        stack = paint_stack((cx, cy), objects)
        if not stack:
            continue
        color = composite_stack(stack)
        regions.append((pts, color, stack[0].space, stack[0].spot_name))
    return regions


if __name__ == "__main__":
    import sys
    # Smoke test: red + green semi-transparent overlapping rects.
    red = Obj([(100, 100), (300, 100), (300, 300), (100, 300)],
              (1.0, 0.0, 0.0), 0.5)
    green = Obj([(200, 100), (400, 100), (400, 300), (200, 300)],
                (0.0, 1.0, 0.0), 0.5)
    regions = flatten_regions([red, green])
    for poly, color, space, spot_name in regions:
        cx = sum(p[0] for p in poly) / len(poly)
        cy = sum(p[1] for p in poly) / len(poly)
        rgb = tuple(round(c * 255) for c in color)
        print(f"region center=({cx:.0f},{cy:.0f}) space={space} color={rgb}")
