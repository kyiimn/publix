// Planar-map flattening core — port of test/planar_map.py.
//
// Atomic-region decomposition with three correctness/perf fixes over the
// original: (1) adjacent faces of equal colour are merged so no artificial
// hairline seam is emitted at a shared edge; (2) proper crossings are found by
// a Bentley–Ottmann sweep instead of an O(n^2) all-pairs scan; (3) point
// deduplication uses a sub-print-resolution grid with an overflow guard.

#include "flatten_core.hpp"

#include <algorithm>
#include <cctype>
#include <cmath>
#include <cstdlib>
#include <map>
#include <set>
#include <string_view>
#include <utility>

namespace pdf_flatten {

std::string UnescapePdfName(std::string_view name) {
  std::string out;
  out.reserve(name.size());
  for (size_t i = 0; i < name.size(); ++i) {
    if (name[i] == '#' && i + 2 < name.size() &&
        std::isxdigit(static_cast<unsigned char>(name[i + 1])) &&
        std::isxdigit(static_cast<unsigned char>(name[i + 2]))) {
      const std::string hex(name.substr(i + 1, 2));
      out.push_back(static_cast<char>(std::strtol(hex.c_str(), nullptr, 16)));
      i += 2;
    } else {
      out.push_back(name[i]);
    }
  }
  return out;
}

void FlattenCurveSdk(const Pt &p0, const Pt &p1, const Pt &p2, const Pt &p3,
                     float tol, int depth, std::vector<Pt> *out) {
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

double Cross(const Pt &o, const Pt &a, const Pt &b) {
  return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
}

bool OnSegment(const Pt &a, const Pt &b, const Pt &p) {
  return std::min(a.x, b.x) - kEps <= p.x && p.x <= std::max(a.x, b.x) + kEps &&
         std::min(a.y, b.y) - kEps <= p.y && p.y <= std::max(a.y, b.y) + kEps &&
         std::fabs(Cross(a, b, p)) < 1e-7;
}

/// A point key on a 1e-7 grid: finer than print resolution (0.1 µm), so two
/// points that must be distinct are never collapsed, while true duplicates
/// still deduplicate. Clamped to keep `llround` inside `long long` range.
std::pair<long long, long long> Key(const Pt &p) {
  constexpr double kGridScale = 1e7;
  const double x = std::max(-2.0e11, std::min(2.0e11, p.x));
  const double y = std::max(-2.0e11, std::min(2.0e11, p.y));
  return {std::llround(x * kGridScale), std::llround(y * kGridScale)};
}

bool PointInTriangle(const Pt &p, const Pt &a, const Pt &b, const Pt &c) {
  const double d1 = Cross(a, b, p);
  const double d2 = Cross(b, c, p);
  const double d3 = Cross(c, a, p);
  const bool neg = (d1 < 0) || (d2 < 0) || (d3 < 0);
  const bool pos = (d1 > 0) || (d2 > 0) || (d3 > 0);
  return !(neg && pos);
}

bool PointInPoly(const Pt &p, const std::vector<std::vector<Pt>> &subpaths) {
  int winding = 0;
  for (const auto &poly : subpaths) {
    const size_t n = poly.size();
    for (size_t i = 0; i < n; ++i) {
      const Pt &a = poly[i];
      const Pt &b = poly[(i + 1) % n];
      if (a.y <= p.y) {
        if (b.y > p.y && Cross(a, b, p) > 0)
          ++winding;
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
bool ProperCross(const Seg &p, const Seg &q, Pt *out) {
  const double d1 = Cross(q.a, q.b, p.a);
  const double d2 = Cross(q.a, q.b, p.b);
  const double d3 = Cross(p.a, p.b, q.a);
  const double d4 = Cross(p.a, p.b, q.b);
  if (!(((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) &&
        ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0)))) {
    return false;
  }
  const double denom =
      (p.a.x - p.b.x) * (q.a.y - q.b.y) - (p.a.y - p.b.y) * (q.a.x - q.b.x);
  if (std::fabs(denom) < 1e-12)
    return false;
  const double t =
      ((p.a.x - q.a.x) * (q.a.y - q.b.y) - (p.a.y - q.a.y) * (q.a.x - q.b.x)) /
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
void FindCrossings(const std::vector<Seg> &segs, std::vector<Pt> *out) {
  const int n = static_cast<int>(segs.size());
  if (n < 2)
    return;

  double minx = segs[0].a.x, maxx = segs[0].a.x;
  double miny = segs[0].a.y, maxy = segs[0].a.y;
  for (const Seg &s : segs) {
    minx = std::min(minx, std::min(s.a.x, s.b.x));
    maxx = std::max(maxx, std::max(s.a.x, s.b.x));
    miny = std::min(miny, std::min(s.a.y, s.b.y));
    maxy = std::max(maxy, std::max(s.a.y, s.b.y));
  }
  if (maxx <= minx || maxy <= miny)
    return; // degenerate axis: no crossings

  const int g = std::max(
      1, static_cast<int>(std::ceil(std::sqrt(static_cast<double>(n)))));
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
  for (const auto &[cell, ids] : cells) {
    (void)cell;
    for (size_t a = 0; a < ids.size(); ++a) {
      for (size_t b = a + 1; b < ids.size(); ++b) {
        const int i = ids[a];
        const int j = ids[b];
        if (!checked.insert({i, j}).second)
          continue;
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
void BuildArrangement(const std::vector<PaintObj> &objects,
                      std::vector<Pt> *verts_out,
                      std::vector<std::pair<int, int>> *edges_out) {
  std::vector<Seg> segs;
  for (const PaintObj &o : objects) {
    for (const auto &sp : o.subpaths) {
      for (size_t i = 0; i < sp.size(); ++i) {
        segs.push_back({sp[i], sp[(i + 1) % sp.size()]});
      }
    }
    // Include active clip layer boundaries so faces split accurately along clips.
    for (const ClipLayer &layer : o.clips) {
      for (const auto &sp : layer.subpaths_poly) {
        for (size_t i = 0; i < sp.size(); ++i) {
          segs.push_back({sp[i], sp[(i + 1) % sp.size()]});
        }
      }
    }
  }

  std::map<std::pair<long long, long long>, Pt> point_set;
  for (const Seg &s : segs) {
    point_set[Key(s.a)] = s.a;
    point_set[Key(s.b)] = s.b;
  }
  std::vector<Pt> crossings;
  FindCrossings(segs, &crossings);
  for (const Pt &ip : crossings) {
    point_set[Key(ip)] = ip;
  }

  std::vector<Pt> verts;
  verts.reserve(point_set.size());
  for (const auto &[k, p] : point_set) {
    (void)k;
    verts.push_back(p);
  }
  std::map<std::pair<long long, long long>, int> vid;
  for (size_t i = 0; i < verts.size(); ++i) {
    vid[Key(verts[i])] = static_cast<int>(i);
  }

  std::set<std::pair<int, int>> edges;
  for (const Seg &s : segs) {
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
      const int u = on[k];
      const int v = on[k + 1];
      if (u != v) {
        edges.insert({std::min(u, v), std::max(u, v)});
      }
    }
  }

  verts_out->swap(verts);
  edges_out->assign(edges.begin(), edges.end());
}

std::vector<Pt> CycleToOpenPts(const std::vector<Pt> &verts,
                               const std::vector<int> &cycle) {
  std::vector<Pt> pts;
  const size_t n =
      (cycle.size() >= 2 && cycle.front() == cycle.back()) ? cycle.size() - 1
                                                           : cycle.size();
  pts.reserve(n);
  for (size_t i = 0; i < n; ++i) {
    pts.push_back(verts[cycle[i]]);
  }
  return pts;
}

double SignedArea2Open(const std::vector<Pt> &poly) {
  double area2 = 0.0;
  const size_t n = poly.size();
  for (size_t i = 0; i < n; ++i) {
    const Pt &a = poly[i];
    const Pt &b = poly[(i + 1) % n];
    area2 += a.x * b.y - a.y * b.x;
  }
  return area2;
}

bool PointInOpenPoly(const Pt &p, const std::vector<Pt> &poly) {
  int winding = 0;
  const size_t n = poly.size();
  for (size_t i = 0; i < n; ++i) {
    const Pt &a = poly[i];
    const Pt &b = poly[(i + 1) % n];
    if (a.y <= p.y) {
      if (b.y > p.y && Cross(a, b, p) > 0)
        ++winding;
    } else if (b.y <= p.y && Cross(a, b, p) < 0) {
      --winding;
    }
  }
  return winding != 0;
}

void CollectScanlineCrossings(const std::vector<Pt> &poly, double y,
                              std::vector<double> *xs) {
  const size_t n = poly.size();
  for (size_t i = 0; i < n; ++i) {
    const Pt &a = poly[i];
    const Pt &b = poly[(i + 1) % n];
    const bool crosses = (a.y <= y && b.y > y) || (b.y <= y && a.y > y);
    if (!crosses)
      continue;
    const double t = (y - a.y) / (b.y - a.y);
    xs->push_back(a.x + t * (b.x - a.x));
  }
}

/// Traces every face of the subdivision as a CCW vertex cycle, recording for
/// each directed edge which face lies on its left. Interior faces have positive
/// area; CW cycles with negative area are either the unbounded exterior or
/// inner holes of a strictly enclosing CCW face (linked in `holes`).
struct FaceDecomposition {
  std::vector<std::vector<int>> cycles;       // vertex cycles (closed)
  std::vector<bool> interior;                 // area > 0
  std::vector<double> area2;                  // signed 2 * area
  std::vector<std::vector<int>> holes;        // fid -> direct CW hole cycle ids
  std::map<std::pair<int, int>, int> face_of; // directed edge -> cycle index
};

FaceDecomposition ExtractFaces(const std::vector<Pt> &verts,
                               const std::vector<std::pair<int, int>> &edges) {
  std::map<int, std::vector<int>> adj;
  for (const auto &[u, v] : edges) {
    adj[u].push_back(v);
    adj[v].push_back(u);
  }

  std::map<std::pair<int, int>, int> next_vertex;
  for (const auto &[v, nbrs] : adj) {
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
  for (const auto &[u, nbrs] : adj) {
    for (const int v : nbrs) {
      if (used.count({u, v}))
        continue;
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
        const Pt &a = verts[face[i]];
        const Pt &b = verts[face[i + 1]];
        area += a.x * b.y - a.y * b.x;
      }
      const int fid = static_cast<int>(r.cycles.size());
      r.cycles.push_back(std::move(face));
      r.interior.push_back(area > kEps);
      r.area2.push_back(area);
      r.holes.emplace_back();
      // Tag every directed edge of this cycle with the cycle index.
      for (size_t i = 0; i + 1 < r.cycles[fid].size(); ++i) {
        r.face_of[{r.cycles[fid][i], r.cycles[fid][i + 1]}] = fid;
      }
    }
  }

  // Link every disconnected CW cycle (hole / inner component exterior) to the
  // smallest strictly enclosing CCW face so nested shapes preserve their outer
  // ring colour and punch out clean CW hole boundaries.
  const size_t ncycles = r.cycles.size();
  std::vector<std::vector<Pt>> open_polys(ncycles);
  for (size_t i = 0; i < ncycles; ++i) {
    open_polys[i] = CycleToOpenPts(verts, r.cycles[i]);
  }
  for (size_t hid = 0; hid < ncycles; ++hid) {
    if (r.area2[hid] >= -kEps)
      continue;
    const std::vector<Pt> &hpoly = open_polys[hid];
    if (hpoly.empty())
      continue;
    const double h_abs_area = -r.area2[hid];
    // Pick a sample vertex of the CW cycle (all vertices of a disconnected
    // hole share the same enclosing face).
    int best_parent = -1;
    double best_area = 0.0;
    for (size_t pid = 0; pid < ncycles; ++pid) {
      if (pid == hid || !r.interior[pid])
        continue;
      if (r.area2[pid] <= h_abs_area + kEps)
        continue;
      // Check if any vertex or edge midpoint of the hole lies strictly inside
      // the candidate CCW face.
      bool enclosed = false;
      for (size_t k = 0; k < hpoly.size() && !enclosed; ++k) {
        if (PointInOpenPoly(hpoly[k], open_polys[pid])) {
          enclosed = true;
          break;
        }
        const Pt &a = hpoly[k];
        const Pt &b = hpoly[(k + 1) % hpoly.size()];
        const Pt mid{(a.x + b.x) * 0.5, (a.y + b.y) * 0.5};
        if (PointInOpenPoly(mid, open_polys[pid])) {
          enclosed = true;
        }
      }
      if (!enclosed)
        continue;
      if (best_parent < 0 || r.area2[pid] < best_area) {
        best_parent = static_cast<int>(pid);
        best_area = r.area2[pid];
      }
    }
    if (best_parent >= 0) {
      r.holes[best_parent].push_back(static_cast<int>(hid));
    }
  }
  return r;
}

Pt FaceInterior(const std::vector<Pt> &verts, const FaceDecomposition &dec,
                size_t fid) {
  const std::vector<Pt> outer = CycleToOpenPts(verts, dec.cycles[fid]);
  const std::vector<int> &hole_ids = dec.holes[fid];

  // Fast path: hole-free simple CCW face — pick a guaranteed ear centroid.
  if (hole_ids.empty()) {
    const size_t n = outer.size();
    for (size_t i = 0; i < n; ++i) {
      const Pt &prev = outer[(i + n - 1) % n];
      const Pt &cur = outer[i];
      const Pt &nxt = outer[(i + 1) % n];
      if (Cross(prev, cur, nxt) <= 0)
        continue;
      bool ear = true;
      for (size_t j = 0; j < n; ++j) {
        if (j == (i + n - 1) % n || j == i || j == (i + 1) % n)
          continue;
        if (PointInTriangle(outer[j], prev, cur, nxt)) {
          ear = false;
          break;
        }
      }
      if (ear) {
        const Pt c{(prev.x + cur.x + nxt.x) / 3.0,
                   (prev.y + cur.y + nxt.y) / 3.0};
        if (PointInOpenPoly(c, outer)) {
          return c;
        }
      }
    }
  }

  // Exact horizontal scanline slab midpoint strictly inside `outer` and
  // strictly outside every hole cycle (handles arbitrary nested holes).
  std::vector<std::vector<Pt>> hole_polys;
  hole_polys.reserve(hole_ids.size());
  std::vector<double> ys;
  for (const Pt &p : outer)
    ys.push_back(p.y);
  for (const int hid : hole_ids) {
    std::vector<Pt> hp = CycleToOpenPts(verts, dec.cycles[hid]);
    for (const Pt &p : hp)
      ys.push_back(p.y);
    hole_polys.push_back(std::move(hp));
  }
  std::sort(ys.begin(), ys.end());

  Pt best{0.0, 0.0};
  double best_width = -1.0;
  for (size_t i = 0; i + 1 < ys.size(); ++i) {
    if (ys[i + 1] - ys[i] <= kEps)
      continue;
    const double mid_y = 0.5 * (ys[i] + ys[i + 1]);
    std::vector<double> xs;
    CollectScanlineCrossings(outer, mid_y, &xs);
    for (const auto &hp : hole_polys) {
      CollectScanlineCrossings(hp, mid_y, &xs);
    }
    std::sort(xs.begin(), xs.end());
    for (size_t k = 0; k + 1 < xs.size(); ++k) {
      const double width = xs[k + 1] - xs[k];
      if (width <= kEps || width <= best_width)
        continue;
      const Pt cand{0.5 * (xs[k] + xs[k + 1]), mid_y};
      if (!PointInOpenPoly(cand, outer))
        continue;
      bool in_hole = false;
      for (const auto &hp : hole_polys) {
        if (PointInOpenPoly(cand, hp)) {
          in_hole = true;
          break;
        }
      }
      if (!in_hole) {
        best_width = width;
        best = cand;
      }
    }
  }
  if (best_width > 0.0) {
    return best;
  }

  double sx = 0, sy = 0;
  for (const Pt &p : outer) {
    sx += p.x;
    sy += p.y;
  }
  return outer.empty() ? Pt{0.0, 0.0} : Pt{sx / outer.size(), sy / outer.size()};
}

std::vector<double> White(Space s) {
  switch (s) {
  case Space::kCMYK:
    return {0.0, 0.0, 0.0, 0.0};
  case Space::kGray:
    return {1.0};
  case Space::kDeviceN:
    return {0.0};
  default:
    return {1.0, 1.0, 1.0};
  }
}

// ISO 32000-1 Table 137 helpers (non-separable blend, §6.21).
double Lum(const std::vector<double> &c) {
  return 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2];
}

double Sat(const std::vector<double> &c) {
  return std::max({c[0], c[1], c[2]}) - std::min({c[0], c[1], c[2]});
}

std::vector<double> ClipColor(std::vector<double> c) {
  const double l = Lum(c);
  const double mn = std::min({c[0], c[1], c[2]});
  const double mx = std::max({c[0], c[1], c[2]});
  if (mn < 0.0) {
    const double denom = l - mn;
    if (denom <= 0.0) return std::vector<double>(c.size(), 0.0);
    for (double& v : c) v = l + ((v - l) / denom) * l;
  }
  if (mx > 1.0) {
    const double denom = mx - l;
    if (denom <= 0.0) return std::vector<double>(c.size(), 1.0);
    for (double& v : c) v = l + ((v - l) / denom) * (1.0 - l);
  }
  return c;
}

std::vector<double> SetLum(std::vector<double> c, double l) {
  const double d = l - Lum(c);
  for (double &v : c)
    v += d;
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

} // namespace

double BlendChannel(double cb, double cs, Blend mode) {
  switch (mode) {
  case Blend::kNormal:
    return cs;
  case Blend::kMultiply:
    return cb * cs;
  case Blend::kScreen:
    return cb + cs - cb * cs;
  case Blend::kDarken:
    return std::min(cb, cs);
  case Blend::kLighten:
    return std::max(cb, cs);
  case Blend::kDifference:
    return std::fabs(cb - cs);
  case Blend::kExclusion:
    return cb + cs - 2.0 * cb * cs;
  case Blend::kOverlay:
    return (cb <= 0.5) ? (2.0 * cb * cs)
                       : (1.0 - 2.0 * (1.0 - cb) * (1.0 - cs));
  case Blend::kHardLight:
    return (cs <= 0.5) ? (2.0 * cb * cs)
                       : (1.0 - 2.0 * (1.0 - cb) * (1.0 - cs));
  case Blend::kColorDodge:
    if (cs >= 1.0)
      return 1.0;
    if (cb <= 0.0)
      return 0.0;
    return std::min(1.0, cb / (1.0 - cs));
  case Blend::kColorBurn:
    if (cs <= 0.0)
      return 0.0;
    if (cb >= 1.0)
      return 1.0;
    return 1.0 - std::min(1.0, (1.0 - cb) / cs);
  case Blend::kSoftLight: {
    if (cs <= 0.5)
      return cb - (1.0 - 2.0 * cs) * cb * (1.0 - cb);
    const double d =
        (cb <= 0.25) ? ((16.0 * cb - 12.0) * cb + 4.0) * cb : std::sqrt(cb);
    return cb + (2.0 * cs - 1.0) * (d - cb);
  }
  default:
    return cs; // non-separable modes fall back to Normal
  }
}

std::vector<double> BlendColor(const std::vector<double> &cb,
                               const std::vector<double> &cs, Blend mode) {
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

bool IsNonSeparableBlend(Blend blend) {
  return blend == Blend::kHue || blend == Blend::kSaturation ||
         blend == Blend::kColor || blend == Blend::kLuminosity;
}

void CompositeNonSeparableColor(double *backdrop, const double *source,
                                size_t channels, double alpha, Blend blend,
                                bool is_cmyk) {
  if (backdrop == nullptr || source == nullptr || channels < 3) return;
  std::vector<double> cb3 = {backdrop[0], backdrop[1], backdrop[2]};
  std::vector<double> cs3 = {source[0], source[1], source[2]};
  if (is_cmyk) {
    for (size_t i = 0; i < 3; ++i) {
      cb3[i] = 1.0 - cb3[i];
      cs3[i] = 1.0 - cs3[i];
    }
  }
  std::vector<double> b3 = BlendColor(cb3, cs3, blend);
  if (is_cmyk) {
    for (size_t i = 0; i < 3; ++i) {
      b3[i] = 1.0 - b3[i];
    }
  }
  for (size_t i = 0; i < 3; ++i) {
    backdrop[i] = (1.0 - alpha) * backdrop[i] + alpha * b3[i];
  }
  if (is_cmyk && channels >= 4 && blend == Blend::kLuminosity) {
    backdrop[3] = (1.0 - alpha) * backdrop[3] + alpha * source[3];
  }
}

bool PointInPolyEvenOdd(const Pt &p,
                        const std::vector<std::vector<Pt>> &subpaths) {
  int crossings = 0;
  for (const auto &sp : subpaths) {
    const size_t n = sp.size();
    for (size_t i = 0; i < n; ++i) {
      const Pt &a = sp[i];
      const Pt &b = sp[(i + 1) % n];
      if ((a.y > p.y) != (b.y > p.y)) {
        const double x_int = a.x + (p.y - a.y) * (b.x - a.x) / (b.y - a.y);
        if (p.x < x_int) {
          ++crossings;
        }
      }
    }
  }
  return (crossings & 1) != 0;
}

bool PointInPaintObj(const Pt &p, const PaintObj &o) {
  const bool in_fill = o.even_odd ? PointInPolyEvenOdd(p, o.subpaths)
                                  : PointInPoly(p, o.subpaths);
  if (!in_fill)
    return false;
  for (const ClipLayer &layer : o.clips) {
    if (layer.subpaths_poly.empty())
      continue;
    const bool in_clip = layer.even_odd
                             ? PointInPolyEvenOdd(p, layer.subpaths_poly)
                             : PointInPoly(p, layer.subpaths_poly);
    if (!in_clip)
      return false;
  }
  return true;
}

bool PointInRegion(const Region &region, const Pt &p) {
  return PointInPoly(p, region.subpaths);
}

std::vector<Region> FlattenRegions(const std::vector<PaintObj> &objects,
                                   bool preserve_spots) {
  if (objects.empty()) {
    return {};
  }
  // ISO 32000-1 §8.6.6.4: `/None` marks no plate at all. Treat a pure
  // `/None` spot paint as a no-op rather than allowing it to allocate a
  // `/None` separation or alter backdrop_alpha.
  auto is_none_name = [](const std::string &name) {
    return UnescapePdfName(name) == "None";
  };
  auto is_pure_none_spot = [&](const PaintObj &o) {
    if (o.space != Space::kDeviceN || o.has_process) return false;
    if (o.spot_tints.empty()) return o.spot_name.empty() || is_none_name(o.spot_name);
    for (const auto &[sn, _] : o.spot_tints) {
      if (!sn.empty() && !is_none_name(sn)) return false;
    }
    return true;
  };
  bool has_cmyk = false;
  bool has_gray = false;
  bool has_rgb = false;
  bool has_devicen = false;
  bool has_devicen_process = false;
  bool has_non_white_preserving_spot_blend = false;
  std::set<std::string> spot_names;
  for (const PaintObj &o : objects) {
    switch (o.space) {
    case Space::kCMYK:
      has_cmyk = true;
      break;
    case Space::kGray:
      has_gray = true;
      break;
    case Space::kRGB:
      has_rgb = true;
      break;
    case Space::kDeviceN:
      has_devicen = true;
      if (o.has_process) has_devicen_process = true;
      if (o.blend == Blend::kDifference || o.blend == Blend::kExclusion) {
        has_non_white_preserving_spot_blend = true;
      }
      if (!o.spot_name.empty() && !is_none_name(o.spot_name)) {
        spot_names.insert(o.spot_name);
      }
      for (const auto &[sn, _] : o.spot_tints) {
        if (!sn.empty() && !is_none_name(sn)) spot_names.insert(sn);
      }
      break;
    }
  }
  const bool nchannel_mode =
      preserve_spots && has_devicen && !has_rgb &&
      (has_cmyk || has_gray || spot_names.size() > 1 || has_devicen_process ||
       has_non_white_preserving_spot_blend);

  // Without spot preservation, any DeviceN object that survived conversion to
  // process (e.g. a multi-colourant mixed-ink `/DeviceN` whose tint transform
  // cannot be evaluated in vector space) cannot be composited correctly; route
  // to the rasterizer instead of emitting a wrong vector colour.
  if (!preserve_spots && has_devicen) {
    return {};
  }
  Space space = objects[0].space;
  std::vector<PaintObj> promoted;
  const std::vector<PaintObj> *eff_objects = &objects;
  if (nchannel_mode) {
    space = Space::kDeviceN;
    promoted = objects;
    for (PaintObj &o : promoted) {
      if (o.space == Space::kGray) {
        const double v = o.color.empty() ? 0.0 : o.color[0];
        o.space = Space::kCMYK;
        o.color = {0.0, 0.0, 0.0, 1.0 - v};
      }
      if (o.space == Space::kCMYK) {
        for (size_t i = 0; i < 4 && i < o.color.size(); ++i) {
          o.cmyk[i] = o.color[i];
        }
      } else if (o.space == Space::kDeviceN && o.spot_tints.empty() &&
                 !o.spot_name.empty()) {
        o.spot_tints[o.spot_name] = o.color.empty() ? 0.0 : o.color[0];
      }
    }
    eff_objects = &promoted;
  } else if (has_cmyk && has_gray && !has_rgb && !has_devicen) {
    // Promote DeviceGray (additive 0=black, 1=white) into K-only DeviceCMYK
    // so mixed CMYK+Gray pages stay vector without emitting rg operators.
    space = Space::kCMYK;
    promoted = objects;
    for (PaintObj &o : promoted) {
      if (o.space == Space::kGray) {
        const double v = o.color.empty() ? 0.0 : o.color[0];
        o.space = Space::kCMYK;
        o.color = {0.0, 0.0, 0.0, 1.0 - v};
      }
    }
    eff_objects = &promoted;
  } else {
    for (const PaintObj &o : objects) {
      if (o.space != space) {
        return {}; // mixed colour spaces need conversion — caller rasterizes
      }
    }
  }
  for (const PaintObj &o : *eff_objects) {
    // ISO 32000-1 §11.7.4.2: overprint combined with a non-Normal blend mode
    // has component-wise compatibility rules that cannot be reproduced by the
    // simple per-channel vector compositor — fall back to Ghostscript raster.
    if (o.overprint && o.blend != Blend::kNormal) {
      return {};
    }
    if (o.space == Space::kDeviceN && IsNonSeparableBlend(o.blend)) {
      // Non-separable spot blends are intentionally delegated to the caller's
      // Ghostscript raster path; the visual compositor below also handles them
      // defensively if this guard is ever relaxed.
      return {};
    }
  }

  std::vector<Pt> verts;
  std::vector<std::pair<int, int>> edges;
  BuildArrangement(*eff_objects, &verts, &edges);

  const FaceDecomposition dec = ExtractFaces(verts, edges);

  // Composite each interior face's paint stack to an opaque colour.
  const size_t nfaces = dec.cycles.size();
  std::vector<std::vector<double>> face_colors(nfaces);
  std::vector<std::array<double, 4>> face_cmyk(nfaces);
  std::vector<std::map<std::string, double>> face_spots(nfaces);
  std::vector<bool> face_has_visual(nfaces, false);
  std::vector<std::array<double, 4>> face_visual_cmyk(nfaces);
  std::vector<bool> face_overprint(nfaces, false);
  std::vector<int> face_overprint_mode(nfaces, 0);
  std::vector<bool> face_empty(nfaces, true);
  for (size_t fid = 0; fid < nfaces; ++fid) {
    if (!dec.interior[fid])
      continue;
    const Pt interior = FaceInterior(verts, dec, fid);
    std::vector<PaintObj> stack;
    for (const PaintObj &o : *eff_objects) {
      if (PointInPaintObj(interior, o)) {
        stack.push_back(o);
      }
    }
    if (stack.empty())
      continue;
    face_empty[fid] = false;
    // Propagate overprint only from an opaque, non-composited topmost paint
    // object; alpha/blend composited regions are already baked and must not
    // leak overprint state into the output stream.
    const PaintObj* top = &stack.back();
    for (auto rit = stack.rbegin(); rit != stack.rend(); ++rit) {
      if (!is_pure_none_spot(*rit)) {
        top = &*rit;
        break;
      }
    }
    const bool overprint_region =
        top->overprint && top->alpha >= 1.0 - 1e-9 &&
        top->blend == Blend::kNormal;
    face_overprint[fid] = overprint_region;
    face_overprint_mode[fid] = overprint_region ? top->overprint_mode : 0;

    if (nchannel_mode) {
      std::array<double, 4> cmyk = {0.0, 0.0, 0.0, 0.0};
      std::map<std::string, double> spots;
      double backdrop_alpha = 0.0;
      for (const std::string &sn : spot_names) {
        spots[sn] = 0.0;
      }
      for (const PaintObj &o : stack) {
        if (is_pure_none_spot(o)) continue;
        const bool has_backdrop = backdrop_alpha > 1e-9;
        const bool is_spot_obj = (o.space == Space::kDeviceN);
        const bool devicen_has_process = is_spot_obj && o.has_process;
        // Process channels C, M, Y, K.
        const bool process_specified = !is_spot_obj || devicen_has_process;
        if (IsNonSeparableBlend(o.blend) && !o.overprint && process_specified &&
            has_backdrop) {
          CompositeNonSeparableColor(cmyk.data(), o.cmyk.data(), 4, o.alpha,
                                     o.blend, /*is_cmyk=*/true);
        } else {
          for (size_t i = 0; i < 4; ++i) {
            const bool specified = process_specified;
            if (o.overprint && !specified) {
              continue;
            }
            const double cs = specified ? o.cmyk[i] : 0.0;
            if (o.overprint && specified && o.overprint_mode == 1 && cs == 0.0) {
              continue;
            }
            const double cb = cmyk[i];
            const double b =
                (o.overprint || !has_backdrop)
                    ? cs
                    : (1.0 - BlendChannel(1.0 - cb, 1.0 - cs, o.blend));
            cmyk[i] = (1.0 - o.alpha) * cb + o.alpha * b;
          }
        }
        // Named spot channels (ISO 32000-1:2008 §11.7.4.2):
        // Only separable, white-preserving blend modes apply to spot colorants.
        // For Difference, Exclusion, and non-separable blend modes, Normal
        // shall be substituted on spot channels while process channels keep o.blend.
        const Blend spot_blend =
            (o.blend == Blend::kDifference || o.blend == Blend::kExclusion ||
             IsNonSeparableBlend(o.blend))
                ? Blend::kNormal
                : o.blend;
        for (const std::string &sn : spot_names) {
          const auto sit = o.spot_tints.find(sn);
          const bool specified = is_spot_obj && sit != o.spot_tints.end();
          if (o.overprint && !specified) {
            continue;
          }
          const double cs = specified ? sit->second : 0.0;
          const double cb = spots[sn];
          const double b =
              (o.overprint || !has_backdrop)
                  ? cs
                  : (1.0 - BlendChannel(1.0 - cb, 1.0 - cs, spot_blend));
          spots[sn] = (1.0 - o.alpha) * cb + o.alpha * b;
        }
        backdrop_alpha = backdrop_alpha + o.alpha - backdrop_alpha * o.alpha;
      }
      bool needs_visual_cmyk = false;
      for (size_t si = 1; si < stack.size(); ++si) {
        const PaintObj &o = stack[si];
        if (o.space == Space::kDeviceN &&
            (o.blend == Blend::kDifference || o.blend == Blend::kExclusion)) {
          needs_visual_cmyk = true;
          break;
        }
      }
      if (needs_visual_cmyk) {
        std::array<double, 4> visual = {0.0, 0.0, 0.0, 0.0};
        bool visual_ok = true;
        for (size_t si = 0; si < stack.size(); ++si) {
          const PaintObj &o = stack[si];
          if (is_pure_none_spot(o)) continue;
          std::array<double, 4> src = {0.0, 0.0, 0.0, 0.0};
          if (o.space == Space::kDeviceN) {
            if (o.has_process) src = o.cmyk;
            if (o.alt_space == Space::kCMYK && o.spot_tints.size() == 1 &&
                o.tint_c0.size() >= 4 && o.tint_c1.size() >= 4) {
              const double t = o.spot_tints.begin()->second;
              const double tn = (o.tint_n == 0.0) ? 1.0 : std::pow(t, o.tint_n);
              for (size_t i = 0; i < 4; ++i) {
                const double v =
                    o.tint_c0[i] + (o.tint_c1[i] - o.tint_c0[i]) * tn;
                src[i] = std::max(0.0, std::min(1.0, src[i] + v));
              }
            } else if (!o.has_process) {
              visual_ok = false;
              break;
            }
          } else {
            src = o.cmyk;
          }
          if (IsNonSeparableBlend(o.blend) && !o.overprint) {
            if (si == 0) {
              for (size_t i = 0; i < 4; ++i) visual[i] = o.alpha * src[i];
            } else {
              CompositeNonSeparableColor(visual.data(), src.data(), 4, o.alpha,
                                         o.blend, /*is_cmyk=*/true);
            }
            continue;
          }
          for (size_t i = 0; i < 4; ++i) {
            const double cs = src[i];
            if (o.overprint && o.overprint_mode == 1 && cs == 0.0) {
              continue;
            }
            const double cb = visual[i];
            const double b =
                o.overprint || si == 0
                    ? cs
                    : (1.0 - BlendChannel(1.0 - cb, 1.0 - cs, o.blend));
            visual[i] = (1.0 - o.alpha) * cb + o.alpha * b;
          }
        }
        if (visual_ok) {
          face_visual_cmyk[fid] = visual;
          face_has_visual[fid] = true;
        }
      }
      face_cmyk[fid] = cmyk;
      face_spots[fid] = std::move(spots);
      continue;
    }

    std::vector<double> c = White(space);
    for (const PaintObj &o : stack) {
      const size_t n = std::min(c.size(), o.color.size());
      const bool subtractive =
          (space == Space::kCMYK || space == Space::kDeviceN);
      if (IsNonSeparableBlend(o.blend) && !o.overprint && n >= 3) {
        CompositeNonSeparableColor(c.data(), o.color.data(), n, o.alpha,
                                   o.blend, space == Space::kCMYK);
        continue;
      }
      for (size_t i = 0; i < n; ++i) {
        const double cs = o.color[i];
        // ISO 32000-1 §8.6.7: In DeviceCMYK, /op true preserves backdrop
        // zero-ink channels ONLY when /OPM == 1 (non-zero overprint mode).
        if (o.overprint && space == Space::kCMYK &&
            o.overprint_mode == 1 && cs == 0.0) {
          continue;
        }
        const double cb = c[i];
        double b = cs;
        if (!o.overprint) {
          if (subtractive) {
            // ISO 32000-1 §11.3.5: Subtractive spaces blend in additive
            // complement (1 - c) and invert back.
            b = 1.0 - BlendChannel(1.0 - cb, 1.0 - cs, o.blend);
          } else {
            b = BlendChannel(cb, cs, o.blend);
          }
        }
        c[i] = (1.0 - o.alpha) * cb + o.alpha * b;
      }
    }
    face_colors[fid] = std::move(c);
  }

  // Merge adjacent interior faces of equal colour, so the shared edge is not
  // emitted (which would produce an anti-aliased hairline seam).
  auto same_color = [&](size_t a, size_t b) {
    if (face_empty[a] || face_empty[b])
      return false;
    if (face_overprint[a] != face_overprint[b] ||
        face_overprint_mode[a] != face_overprint_mode[b])
      return false;
    if (nchannel_mode) {
      if (face_has_visual[a] != face_has_visual[b])
        return false;
      if (face_has_visual[a]) {
        for (size_t i = 0; i < 4; ++i) {
          if (std::fabs(face_visual_cmyk[a][i] - face_visual_cmyk[b][i]) > 1e-9)
            return false;
        }
      }
      for (size_t i = 0; i < 4; ++i) {
        if (std::fabs(face_cmyk[a][i] - face_cmyk[b][i]) > 1e-9)
          return false;
      }
      if (face_spots[a].size() != face_spots[b].size())
        return false;
      for (const auto &[sn, val] : face_spots[a]) {
        const auto it = face_spots[b].find(sn);
        if (it == face_spots[b].end() || std::fabs(it->second - val) > 1e-9)
          return false;
      }
      return true;
    }
    if (face_colors[a].size() != face_colors[b].size())
      return false;
    for (size_t i = 0; i < face_colors[a].size(); ++i) {
      if (std::fabs(face_colors[a][i] - face_colors[b][i]) > 1e-9)
        return false;
    }
    return true;
  };

  std::vector<int> parent(nfaces);
  for (size_t i = 0; i < nfaces; ++i)
    parent[i] = static_cast<int>(i);
  auto find = [&](int x) {
    while (parent[x] != x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  };

  for (const auto &[u, v] : edges) {
    const auto it_uv = dec.face_of.find({u, v});
    const auto it_vu = dec.face_of.find({v, u});
    if (it_uv == dec.face_of.end() || it_vu == dec.face_of.end())
      continue;
    const int fa = it_uv->second;
    const int fb = it_vu->second;
    if (!dec.interior[fa] || !dec.interior[fb])
      continue;
    if (!same_color(fa, fb))
      continue;
    const int ra = find(fa);
    const int rb = find(fb);
    if (ra != rb)
      parent[ra] = rb;
  }

  // Reconstruct each merged component's boundary (outer loop + holes) by
  // tracing its boundary edges (edges whose other side is a different colour).
  std::vector<Region> regions;
  for (size_t fid = 0; fid < nfaces; ++fid) {
    if (!dec.interior[fid] || face_empty[fid])
      continue;
    const int root = find(static_cast<int>(fid));
    if (root != static_cast<int>(fid))
      continue; // emit once per component

    // Boundary directed edges of this component: (u->v) where the face on the
    // other side of the undirected edge is not in the component.
    std::set<std::pair<int, int>> boundary;
    for (size_t g = 0; g < nfaces; ++g) {
      if (!dec.interior[g] || face_empty[g])
        continue;
      if (find(static_cast<int>(g)) != root)
        continue;
      const std::vector<int> &cyc = dec.cycles[g];
      for (size_t i = 0; i + 1 < cyc.size(); ++i) {
        const int u = cyc[i];
        const int v = cyc[i + 1];
        const auto it = dec.face_of.find({v, u});
        const int other = (it != dec.face_of.end()) ? it->second : -1;
        if (other < 0 || !dec.interior[other] || find(other) != root) {
          boundary.insert({u, v});
        }
      }
      // Emit disconnected CW hole cycles enclosed inside this face so the
      // outer ring punches out its hole cleanly under non-zero winding.
      for (const int hid : dec.holes[g]) {
        const std::vector<int> &hcyc = dec.cycles[hid];
        for (size_t i = 0; i + 1 < hcyc.size(); ++i) {
          const int u = hcyc[i];
          const int v = hcyc[i + 1];
          const auto it = dec.face_of.find({v, u});
          const int inner = (it != dec.face_of.end()) ? it->second : -1;
          if (inner < 0 || !dec.interior[inner] || find(inner) != root) {
            boundary.insert({u, v});
          }
        }
      }
    }

    // Trace boundary loops with a left-turn rule restricted to boundary edges.
    // The neighbour set must be undirected: the trace arrives via an in-edge
    // but leaves via an out-edge, so both endpoints participate in the angular
    // "left turn" order.
    std::map<int, std::set<int>> boundary_adj;
    for (const auto &[u, v] : boundary) {
      boundary_adj[u].insert(v);
      boundary_adj[v].insert(u);
    }
    std::map<std::pair<int, int>, int> next_edge;
    for (const auto &[v, nbrs_set] : boundary_adj) {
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
    for (const auto &[u, v] : boundary) {
      if (used.count({u, v}))
        continue;
      std::vector<Pt> loop;
      std::pair<int, int> cur = {u, v};
      while (!used.count(cur)) {
        used.insert(cur);
        loop.push_back(verts[cur.first]);
        const auto next = next_edge.find({cur.second, cur.first});
        if (next == next_edge.end()) return {};
        cur = {cur.second, next->second};
      }
      if (cur != std::pair{u, v}) return {};
      double area = 0.0;
      for (size_t i = 0; i < loop.size(); ++i) {
        const Pt &a = loop[i];
        const Pt &b = loop[(i + 1) % loop.size()];
        area += a.x * b.y - a.y * b.x;
      }
      if (loop.size() >= 3 && std::fabs(area) > 1e-9) {
        loops.push_back(std::move(loop));
      }
    }
    if (loops.empty())
      continue;

    // Put the largest CCW loop first (outer boundary); the rest are holes.
    std::sort(loops.begin(), loops.end(), [](const auto &a, const auto &b) {
      double aa = 0, ab = 0;
      for (size_t i = 0; i < a.size(); ++i) {
        aa +=
            a[i].x * a[(i + 1) % a.size()].y - a[i].y * a[(i + 1) % a.size()].x;
      }
      for (size_t i = 0; i < b.size(); ++i) {
        ab +=
            b[i].x * b[(i + 1) % b.size()].y - b[i].y * b[(i + 1) % b.size()].x;
      }
      return std::fabs(aa) > std::fabs(ab);
    });

    Region r;
    r.subpaths = std::move(loops);
    r.overprint = face_overprint[fid];
    r.overprint_mode = face_overprint_mode[fid];
    if (nchannel_mode) {
      r.is_nchannel = true;
      r.cmyk = face_cmyk[fid];
      r.spot_tints = face_spots[fid];
      r.has_visual_cmyk = face_has_visual[fid];
      if (r.has_visual_cmyk) r.visual_cmyk = face_visual_cmyk[fid];
      r.space = Space::kDeviceN;
    } else {
      r.color = face_colors[fid];
      r.space = space;
      r.spot_name = objects[0].spot_name;
    }
    regions.push_back(std::move(r));
  }

  return regions;
}

} // namespace pdf_flatten
