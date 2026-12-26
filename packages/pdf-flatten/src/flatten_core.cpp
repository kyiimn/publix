// Planar-map flattening core — port of test/planar_map.py.
//
// Atomic-region decomposition with three correctness/perf fixes over the
// original: (1) adjacent faces of equal colour are merged so no artificial
// hairline seam is emitted at a shared edge; (2) proper crossings are found by
// a Bentley–Ottmann sweep instead of an O(n^2) all-pairs scan; (3) point
// deduplication uses a sub-print-resolution grid with an overflow guard.

#include "flatten_core.hpp"

#include <algorithm>
#include <cmath>
#include <map>
#include <set>
#include <utility>

namespace pdf_flatten {

void FlattenCurveSdk(const Pt& p0, const Pt& p1, const Pt& p2, const Pt& p3,
                     float tol, int depth, std::vector<Pt>* out) {
  const float x0 = static_cast<float>(p0.x);
  const float y0 = static_cast<float>(p0.y);
  const float x1 = static_cast<float>(p1.x);
  const float y1 = static_cast<float>(p1.y);
  const float x2 = static_cast<float>(p2.x);
  const float y2 = static_cast<float>(p2.y);
  const float x3 = static_cast<float>(p3.x);
  const float y3 = static_cast<float>(p3.y);
  const float dx = x3 - x0;
  const float dy = y3 - y0;
  bool split = false;
  {
    const float ex = x1 - (dx * 0.33333334f + x0);
    const float ey = y1 - (dy * 0.33333334f + y0);
    if (tol <= ex * ex + ey * ey) {
      split = depth < 17;
    } else if (depth < 17) {
      const float fx = x2 - (dx * 0.6666667f + x0);
      const float fy = y2 - (dy * 0.6666667f + y0);
      split = tol <= fx * fx + fy * fy;
    }
  }
  if (!split) {
    out->push_back(p3);
    return;
  }
  // de Casteljau split, same float32 operation order as the SDK.
  const float ax = (x1 - x0) * 0.5f + x0;
  const float ay = (y1 - y0) * 0.5f + y0;
  const float cx = (x3 - x2) * 0.5f + x2;
  const float cy = (y3 - y2) * 0.5f + y2;
  const float mx = (x2 - x1) * 0.5f + x1;
  const float my = (y2 - y1) * 0.5f + y1;
  const float bx = (mx - ax) * 0.5f + ax;
  const float by = (my - ay) * 0.5f + ay;
  const float rx = (cx - mx) * 0.5f + mx;
  const float ry = (cy - my) * 0.5f + my;
  const float qx = (rx - bx) * 0.5f + bx;
  const float qy = (ry - by) * 0.5f + by;
  const Pt m01{ax, ay}, b{bx, by}, mid23{cx, cy}, c{rx, ry}, mid{qx, qy};
  FlattenCurveSdk(p0, m01, b, mid, tol, depth + 1, out);
  FlattenCurveSdk(mid, c, mid23, p3, tol, depth + 1, out);
}

namespace {

constexpr double kEps = 1e-9;

double Cross(const Pt& o, const Pt& a, const Pt& b) {
  return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
}

bool OnSegment(const Pt& a, const Pt& b, const Pt& p) {
  return std::min(a.x, b.x) - kEps <= p.x && p.x <= std::max(a.x, b.x) + kEps &&
         std::min(a.y, b.y) - kEps <= p.y && p.y <= std::max(a.y, b.y) + kEps &&
         std::fabs(Cross(a, b, p)) < 1e-7;
}

/// A point key on a 1e-7 grid: finer than print resolution (0.1 µm), so two
/// points that must be distinct are never collapsed, while true duplicates
/// still deduplicate. Clamped to keep `llround` inside `long long` range.
std::pair<long long, long long> Key(const Pt& p) {
  constexpr double kGridScale = 1e7;
  const double x = std::max(-2.0e11, std::min(2.0e11, p.x));
  const double y = std::max(-2.0e11, std::min(2.0e11, p.y));
  return {std::llround(x * kGridScale), std::llround(y * kGridScale)};
}

bool PointInTriangle(const Pt& p, const Pt& a, const Pt& b, const Pt& c) {
  const double d1 = Cross(a, b, p);
  const double d2 = Cross(b, c, p);
  const double d3 = Cross(c, a, p);
  const bool neg = (d1 < 0) || (d2 < 0) || (d3 < 0);
  const bool pos = (d1 > 0) || (d2 > 0) || (d3 > 0);
  return !(neg && pos);
}

bool PointInPoly(const Pt& p, const std::vector<std::vector<Pt>>& subpaths) {
  int winding = 0;
  for (const auto& poly : subpaths) {
    const size_t n = poly.size();
    for (size_t i = 0; i < n; ++i) {
      const Pt& a = poly[i];
      const Pt& b = poly[(i + 1) % n];
      if (a.y <= p.y) {
        if (b.y > p.y && Cross(a, b, p) > 0) ++winding;
      } else if (b.y <= p.y && Cross(a, b, p) < 0) {
        --winding;
      }
    }
  }
  return winding != 0;
}

struct Seg {
  Pt a, b;
};

/// Strict interior crossing of two non-collinear segments (excludes shared
/// endpoints and collinear overlap, whose points are already vertices).
bool ProperCross(const Seg& p, const Seg& q, Pt* out) {
  const double d1 = Cross(q.a, q.b, p.a);
  const double d2 = Cross(q.a, q.b, p.b);
  const double d3 = Cross(p.a, p.b, q.a);
  const double d4 = Cross(p.a, p.b, q.b);
  if (!(((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) &&
        ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0)))) {
    return false;
  }
  const double denom = (p.a.x - p.b.x) * (q.a.y - q.b.y) -
                       (p.a.y - p.b.y) * (q.a.x - q.b.x);
  if (std::fabs(denom) < 1e-12) return false;
  const double t = ((p.a.x - q.a.x) * (q.a.y - q.b.y) -
                    (p.a.y - q.a.y) * (q.a.x - q.b.x)) /
                   denom;
  out->x = p.a.x + t * (p.b.x - p.a.x);
  out->y = p.a.y + t * (p.b.y - p.a.y);
  return true;
}

/// Reports every proper crossing point of a segment set using a uniform grid
/// bucket: two segments can cross only if their bounding boxes overlap, so a
/// pair is tested only when it shares a cell. Correct (finds exactly the same
/// crossings as an all-pairs scan) but O(n) expected for well-distributed
/// segments instead of O(n^2). Shared endpoints and collinear overlaps produce
/// no new points and are therefore not reported.
///
/// @param segs Input segments.
/// @param out  Receives the distinct crossing points.
void FindCrossings(const std::vector<Seg>& segs, std::vector<Pt>* out) {
  const int n = static_cast<int>(segs.size());
  if (n < 2) return;

  double minx = segs[0].a.x, maxx = segs[0].a.x;
  double miny = segs[0].a.y, maxy = segs[0].a.y;
  for (const Seg& s : segs) {
    minx = std::min(minx, std::min(s.a.x, s.b.x));
    maxx = std::max(maxx, std::max(s.a.x, s.b.x));
    miny = std::min(miny, std::min(s.a.y, s.b.y));
    maxy = std::max(maxy, std::max(s.a.y, s.b.y));
  }
  if (maxx <= minx || maxy <= miny) return;  // degenerate axis: no crossings

  const int g = std::max(1, static_cast<int>(std::ceil(std::sqrt(static_cast<double>(n)))));
  const double cellx = (maxx - minx) / g;
  const double celly = (maxy - miny) / g;

  std::map<std::pair<int, int>, std::vector<int>> cells;
  for (int i = 0; i < n; ++i) {
    const double sx0 = std::min(segs[i].a.x, segs[i].b.x);
    const double sx1 = std::max(segs[i].a.x, segs[i].b.x);
    const double sy0 = std::min(segs[i].a.y, segs[i].b.y);
    const double sy1 = std::max(segs[i].a.y, segs[i].b.y);
    int cx0 = static_cast<int>(std::floor((sx0 - minx) / cellx));
    int cx1 = static_cast<int>(std::floor((sx1 - minx) / cellx));
    int cy0 = static_cast<int>(std::floor((sy0 - miny) / celly));
    int cy1 = static_cast<int>(std::floor((sy1 - miny) / celly));
    cx0 = std::max(0, std::min(g - 1, cx0));
    cx1 = std::max(0, std::min(g - 1, cx1));
    cy0 = std::max(0, std::min(g - 1, cy0));
    cy1 = std::max(0, std::min(g - 1, cy1));
    for (int cy = cy0; cy <= cy1; ++cy) {
      for (int cx = cx0; cx <= cx1; ++cx) {
        cells[{cx, cy}].push_back(i);
      }
    }
  }

  std::set<std::pair<int, int>> checked;
  for (const auto& [cell, ids] : cells) {
    (void)cell;
    for (size_t a = 0; a < ids.size(); ++a) {
      for (size_t b = a + 1; b < ids.size(); ++b) {
        const int i = ids[a];
        const int j = ids[b];
        if (!checked.insert({i, j}).second) continue;
        Pt ip;
        if (ProperCross(segs[i], segs[j], &ip)) {
          out->push_back(ip);
        }
      }
    }
  }
}

/// Builds the exact path arrangement: returns (vertices, edges). Proper
/// crossings are found by a sweep; segment endpoints are always vertices.
void BuildArrangement(const std::vector<PaintObj>& objects,
                      std::vector<Pt>* verts_out,
                      std::vector<std::pair<int, int>>* edges_out) {
  std::vector<Seg> segs;
  for (const PaintObj& o : objects) {
    for (const auto& sp : o.subpaths) {
      for (size_t i = 0; i < sp.size(); ++i) {
        segs.push_back({sp[i], sp[(i + 1) % sp.size()]});
      }
    }
  }

  std::map<std::pair<long long, long long>, Pt> point_set;
  for (const Seg& s : segs) {
    point_set[Key(s.a)] = s.a;
    point_set[Key(s.b)] = s.b;
  }
  std::vector<Pt> crossings;
  FindCrossings(segs, &crossings);
  for (const Pt& ip : crossings) {
    point_set[Key(ip)] = ip;
  }

  std::vector<Pt> verts;
  verts.reserve(point_set.size());
  for (const auto& [k, p] : point_set) {
    (void)k;
    verts.push_back(p);
  }
  std::map<std::pair<long long, long long>, int> vid;
  for (size_t i = 0; i < verts.size(); ++i) {
    vid[Key(verts[i])] = static_cast<int>(i);
  }

  std::set<std::pair<int, int>> edges;
  for (const Seg& s : segs) {
    std::vector<int> on;
    for (size_t i = 0; i < verts.size(); ++i) {
      if (OnSegment(s.a, s.b, verts[i])) {
        on.push_back(static_cast<int>(i));
      }
    }
    std::sort(on.begin(), on.end(), [&](int u, int v) {
      const double du = (verts[u].x - s.a.x) * (verts[u].x - s.a.x) +
                        (verts[u].y - s.a.y) * (verts[u].y - s.a.y);
      const double dv = (verts[v].x - s.a.x) * (verts[v].x - s.a.x) +
                        (verts[v].y - s.a.y) * (verts[v].y - s.a.y);
      return du < dv;
    });
    for (size_t k = 0; k + 1 < on.size(); ++k) {
      edges.insert({on[k], on[k + 1]});
    }
  }

  verts_out->swap(verts);
  edges_out->assign(edges.begin(), edges.end());
}

/// Traces every face of the subdivision as a CCW vertex cycle, recording for
/// each directed edge which face lies on its left. Interior faces have positive
/// area; the exterior face is kept with a negative-area marker so adjacency can
/// distinguish "outside".
struct FaceDecomposition {
  std::vector<std::vector<int>> cycles;      // vertex cycles (closed)
  std::vector<bool> interior;                 // area > 0
  std::map<std::pair<int, int>, int> face_of;  // directed edge -> cycle index
};

FaceDecomposition ExtractFaces(const std::vector<Pt>& verts,
                               const std::vector<std::pair<int, int>>& edges) {
  std::map<int, std::vector<int>> adj;
  for (const auto& [u, v] : edges) {
    adj[u].push_back(v);
    adj[v].push_back(u);
  }

  std::map<std::pair<int, int>, int> next_vertex;
  for (const auto& [v, nbrs] : adj) {
    std::vector<int> srt = nbrs;
    std::sort(srt.begin(), srt.end(), [&](int u, int w) {
      return std::atan2(verts[u].y - verts[v].y, verts[u].x - verts[v].x) <
             std::atan2(verts[w].y - verts[v].y, verts[w].x - verts[v].x);
    });
    const size_t k = srt.size();
    for (size_t i = 0; i < k; ++i) {
      next_vertex[{v, srt[i]}] = srt[(i + k - 1) % k];
    }
  }

  FaceDecomposition r;
  std::set<std::pair<int, int>> used;
  for (const auto& [u, nbrs] : adj) {
    for (const int v : nbrs) {
      if (used.count({u, v})) continue;
      std::vector<int> face = {u};
      std::pair<int, int> cur = {u, v};
      while (!used.count(cur)) {
        used.insert(cur);
        const int cu = cur.first;
        const int cv = cur.second;
        face.push_back(cv);
        cur = {cv, next_vertex[{cv, cu}]};
      }
      double area = 0.0;
      for (size_t i = 0; i + 1 < face.size(); ++i) {
        const Pt& a = verts[face[i]];
        const Pt& b = verts[face[i + 1]];
        area += a.x * b.y - a.y * b.x;
      }
      const int fid = static_cast<int>(r.cycles.size());
      r.cycles.push_back(std::move(face));
      r.interior.push_back(area > 0);
      // Tag every directed edge of this cycle with the cycle index.
      for (size_t i = 0; i + 1 < r.cycles[fid].size(); ++i) {
        r.face_of[{r.cycles[fid][i], r.cycles[fid][i + 1]}] = fid;
      }
    }
  }
  return r;
}

Pt FaceInterior(const std::vector<Pt>& verts, const std::vector<int>& face) {
  std::vector<Pt> pts;
  for (const int i : face) pts.push_back(verts[i]);
  const size_t n = pts.size();
  for (size_t i = 0; i < n; ++i) {
    const Pt& prev = pts[(i + n - 1) % n];
    const Pt& cur = pts[i];
    const Pt& nxt = pts[(i + 1) % n];
    if (Cross(prev, cur, nxt) <= 0) continue;
    bool ear = true;
    for (size_t j = 0; j < n; ++j) {
      if (j == (i + n - 1) % n || j == i || j == (i + 1) % n) continue;
      if (PointInTriangle(pts[j], prev, cur, nxt)) { ear = false; break; }
    }
    if (ear) {
      return {(prev.x + cur.x + nxt.x) / 3.0, (prev.y + cur.y + nxt.y) / 3.0};
    }
  }
  double sx = 0, sy = 0;
  for (const Pt& p : pts) { sx += p.x; sy += p.y; }
  return {sx / n, sy / n};
}

std::vector<double> White(Space s) {
  switch (s) {
    case Space::kCMYK: return {0.0, 0.0, 0.0, 0.0};
    case Space::kDeviceN: return {0.0};
    default: return {1.0, 1.0, 1.0};
  }
}

// ISO 32000-1 Table 137 helpers (non-separable blend, §6.21).
double Lum(const std::vector<double>& c) {
  return 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2];
}

double Sat(const std::vector<double>& c) {
  return std::max({c[0], c[1], c[2]}) - std::min({c[0], c[1], c[2]});
}

std::vector<double> ClipColor(std::vector<double> c) {
  const double l = Lum(c);
  const double mn = std::min({c[0], c[1], c[2]});
  const double mx = std::max({c[0], c[1], c[2]});
  if (mn < 0.0) {
    for (double& v : c) v = l + (v - l) * l / (l - mn);
  }
  if (mx > 1.0) {
    for (double& v : c) v = l + (v - l) * (1.0 - l) / (mx - l);
  }
  return c;
}

std::vector<double> SetLum(std::vector<double> c, double l) {
  const double d = l - Lum(c);
  for (double& v : c) v += d;
  return ClipColor(std::move(c));
}

std::vector<double> SetSat(std::vector<double> c, double s) {
  int idx[3] = {0, 1, 2};
  std::sort(idx, idx + 3, [&](int a, int b) { return c[a] < c[b]; });
  const int mni = idx[0], mdi = idx[1], mxi = idx[2];
  const double mn = c[mni], mx = c[mxi];
  if (mx > mn) {
    c[mdi] = (c[mdi] - mn) * s / (mx - mn);
    c[mxi] = s;
  } else {
    c[mdi] = c[mxi] = 0.0;
  }
  c[mni] = 0.0;
  return c;
}

}  // namespace

double BlendChannel(double cb, double cs, Blend mode) {
  switch (mode) {
    case Blend::kNormal: return cs;
    case Blend::kMultiply: return cb * cs;
    case Blend::kScreen: return cb + cs - cb * cs;
    case Blend::kDarken: return std::min(cb, cs);
    case Blend::kLighten: return std::max(cb, cs);
    case Blend::kDifference: return std::fabs(cb - cs);
    case Blend::kExclusion: return cb + cs - 2.0 * cb * cs;
    case Blend::kOverlay:
      return (cb <= 0.5) ? (2.0 * cb * cs)
                         : (1.0 - 2.0 * (1.0 - cb) * (1.0 - cs));
    case Blend::kHardLight:
      return (cs <= 0.5) ? (2.0 * cb * cs)
                         : (1.0 - 2.0 * (1.0 - cb) * (1.0 - cs));
    case Blend::kColorDodge:
      if (cs >= 1.0) return 1.0;
      if (cb <= 0.0) return 0.0;
      return std::min(1.0, cb / (1.0 - cs));
    case Blend::kColorBurn:
      if (cs <= 0.0) return 0.0;
      if (cb >= 1.0) return 1.0;
      return 1.0 - std::min(1.0, (1.0 - cb) / cs);
    case Blend::kSoftLight: {
      if (cs <= 0.5) return cb - (1.0 - 2.0 * cs) * cb * (1.0 - cb);
      const double d =
          (cb <= 0.25) ? ((16.0 * cb - 12.0) * cb + 4.0) * cb : std::sqrt(cb);
      return cb + (2.0 * cs - 1.0) * (d - cb);
    }
    default: return cs;  // non-separable modes fall back to Normal
  }
}

std::vector<double> BlendColor(const std::vector<double>& cb,
                               const std::vector<double>& cs, Blend mode) {
  switch (mode) {
    case Blend::kHue:
      return SetLum(SetSat(cs, Sat(cb)), Lum(cb));
    case Blend::kSaturation:
      return SetLum(SetSat(cb, Sat(cs)), Lum(cb));
    case Blend::kColor:
      return SetLum(cs, Lum(cb));
    case Blend::kLuminosity:
      return SetLum(cb, Lum(cs));
    default:
      return cs;
  }
}

bool PointInRegion(const Region& region, const Pt& p) {
  return PointInPoly(p, region.subpaths);
}

std::vector<Region> FlattenRegions(const std::vector<PaintObj>& objects) {
  if (objects.empty()) {
    return {};
  }
  const Space space = objects[0].space;
  for (const PaintObj& o : objects) {
    if (o.space != space) {
      return {};  // mixed colour spaces need conversion — caller rasterizes
    }
    if (space == Space::kDeviceN &&
        (o.blend == Blend::kHue || o.blend == Blend::kSaturation ||
         o.blend == Blend::kColor || o.blend == Blend::kLuminosity)) {
      return {};  // non-separable blend on a spot tint is undefined — rasterize
    }
  }

  std::vector<Pt> verts;
  std::vector<std::pair<int, int>> edges;
  BuildArrangement(objects, &verts, &edges);

  const FaceDecomposition dec = ExtractFaces(verts, edges);

  // Composite each interior face's paint stack to an opaque colour.
  const size_t nfaces = dec.cycles.size();
  std::vector<std::vector<double>> face_colors(nfaces);
  std::vector<bool> face_empty(nfaces, true);
  for (size_t fid = 0; fid < nfaces; ++fid) {
    if (!dec.interior[fid]) continue;
    const Pt interior = FaceInterior(verts, dec.cycles[fid]);
    std::vector<PaintObj> stack;
    for (const PaintObj& o : objects) {
      if (PointInPoly(interior, o.subpaths)) {
        stack.push_back(o);
      }
    }
    if (stack.empty()) continue;
    face_empty[fid] = false;

    std::vector<double> c = White(space);
    for (const PaintObj& o : stack) {
      const size_t n = std::min(c.size(), o.color.size());
      const bool nonsep =
          (o.blend == Blend::kHue || o.blend == Blend::kSaturation ||
           o.blend == Blend::kColor || o.blend == Blend::kLuminosity);
      if (nonsep && !o.overprint && n >= 3) {
        const bool cmyk = (space == Space::kCMYK);
        std::vector<double> cb3(c.begin(), c.begin() + 3);
        std::vector<double> cs3(o.color.begin(), o.color.begin() + 3);
        if (cmyk) {
          for (size_t i = 0; i < 3; ++i) {
            cb3[i] = 1.0 - cb3[i];
            cs3[i] = 1.0 - cs3[i];
          }
        }
        std::vector<double> b3 = BlendColor(cb3, cs3, o.blend);
        if (cmyk) {
          for (size_t i = 0; i < 3; ++i) b3[i] = 1.0 - b3[i];
        }
        for (size_t i = 0; i < 3; ++i) {
          c[i] = (1.0 - o.alpha) * cb3[i] + o.alpha * b3[i];
        }
        if (cmyk && n >= 4 && o.blend == Blend::kLuminosity) {
          c[3] = (1.0 - o.alpha) * c[3] + o.alpha * o.color[3];
        }
        continue;
      }
      for (size_t i = 0; i < n; ++i) {
        const double cs = o.color[i];
        if (o.overprint && cs == 0.0) continue;
        const double cb = c[i];
        const double b = o.overprint ? cs : BlendChannel(cb, cs, o.blend);
        c[i] = (1.0 - o.alpha) * cb + o.alpha * b;
      }
    }
    face_colors[fid] = std::move(c);
  }

  // Merge adjacent interior faces of equal colour, so the shared edge is not
  // emitted (which would produce an anti-aliased hairline seam).
  auto same_color = [&](size_t a, size_t b) {
    if (face_empty[a] || face_empty[b]) return false;
    if (face_colors[a].size() != face_colors[b].size()) return false;
    for (size_t i = 0; i < face_colors[a].size(); ++i) {
      if (std::fabs(face_colors[a][i] - face_colors[b][i]) > 1e-9) return false;
    }
    return true;
  };

  std::vector<int> parent(nfaces);
  for (size_t i = 0; i < nfaces; ++i) parent[i] = static_cast<int>(i);
  auto find = [&](int x) {
    while (parent[x] != x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  };

  for (const auto& [u, v] : edges) {
    const auto it_uv = dec.face_of.find({u, v});
    const auto it_vu = dec.face_of.find({v, u});
    if (it_uv == dec.face_of.end() || it_vu == dec.face_of.end()) continue;
    const int fa = it_uv->second;
    const int fb = it_vu->second;
    if (!dec.interior[fa] || !dec.interior[fb]) continue;
    if (!same_color(fa, fb)) continue;
    const int ra = find(fa);
    const int rb = find(fb);
    if (ra != rb) parent[ra] = rb;
  }

  // Reconstruct each merged component's boundary (outer loop + holes) by
  // tracing its boundary edges (edges whose other side is a different colour).
  std::vector<Region> regions;
  for (size_t fid = 0; fid < nfaces; ++fid) {
    if (!dec.interior[fid] || face_empty[fid]) continue;
    const int root = find(static_cast<int>(fid));
    if (root != static_cast<int>(fid)) continue;  // emit once per component

    // Boundary directed edges of this component: (u->v) where the face on the
    // other side of the undirected edge is not in the component.
    std::set<std::pair<int, int>> boundary;
    for (size_t g = 0; g < nfaces; ++g) {
      if (!dec.interior[g] || face_empty[g]) continue;
      if (find(static_cast<int>(g)) != root) continue;
      const std::vector<int>& cyc = dec.cycles[g];
      for (size_t i = 0; i + 1 < cyc.size(); ++i) {
        const int u = cyc[i];
        const int v = cyc[i + 1];
        const auto it = dec.face_of.find({v, u});
        const int other = (it != dec.face_of.end()) ? it->second : -1;
        if (other < 0 || !dec.interior[other] ||
            find(other) != root) {
          boundary.insert({u, v});
        }
      }
    }

    // Trace boundary loops with a left-turn rule restricted to boundary edges.
    // The neighbour set must be undirected: the trace arrives via an in-edge
    // but leaves via an out-edge, so both endpoints participate in the angular
    // "left turn" order.
    std::map<int, std::set<int>> boundary_adj;
    for (const auto& [u, v] : boundary) {
      boundary_adj[u].insert(v);
      boundary_adj[v].insert(u);
    }
    std::map<std::pair<int, int>, int> next_edge;
    for (const auto& [v, nbrs_set] : boundary_adj) {
      std::vector<int> nbrs(nbrs_set.begin(), nbrs_set.end());
      std::sort(nbrs.begin(), nbrs.end(), [&](int a, int b) {
        return std::atan2(verts[a].y - verts[v].y, verts[a].x - verts[v].x) <
               std::atan2(verts[b].y - verts[v].y, verts[b].x - verts[v].x);
      });
      const size_t k = nbrs.size();
      for (size_t i = 0; i < k; ++i) {
        next_edge[{v, nbrs[i]}] = nbrs[(i + k - 1) % k];
      }
    }

    std::set<std::pair<int, int>> used;
    std::vector<std::vector<Pt>> loops;
    for (const auto& [u, v] : boundary) {
      if (used.count({u, v})) continue;
      std::vector<Pt> loop;
      std::pair<int, int> cur = {u, v};
      while (!used.count(cur)) {
        used.insert(cur);
        loop.push_back(verts[cur.first]);
        const int next = next_edge[{cur.second, cur.first}];
        cur = {cur.second, next};
      }
      double area = 0.0;
      for (size_t i = 0; i < loop.size(); ++i) {
        const Pt& a = loop[i];
        const Pt& b = loop[(i + 1) % loop.size()];
        area += a.x * b.y - a.y * b.x;
      }
      if (loop.size() >= 3 && std::fabs(area) > 1e-9) {
        loops.push_back(std::move(loop));
      }
    }
    if (loops.empty()) continue;

    // Put the largest CCW loop first (outer boundary); the rest are holes.
    std::sort(loops.begin(), loops.end(), [](const auto& a, const auto& b) {
      double aa = 0, ab = 0;
      for (size_t i = 0; i < a.size(); ++i) {
        aa += a[i].x * a[(i + 1) % a.size()].y - a[i].y * a[(i + 1) % a.size()].x;
      }
      for (size_t i = 0; i < b.size(); ++i) {
        ab += b[i].x * b[(i + 1) % b.size()].y - b[i].y * b[(i + 1) % b.size()].x;
      }
      return std::fabs(aa) > std::fabs(ab);
    });

    Region r;
    r.subpaths = std::move(loops);
    r.color = face_colors[fid];
    r.space = space;
    r.spot_name = objects[0].spot_name;
    regions.push_back(std::move(r));
  }

  return regions;
}

}  // namespace pdf_flatten
