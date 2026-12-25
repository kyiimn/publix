// Planar-map flattening core — port of test/planar_map.py.

#include "flatten_core.hpp"

#include <algorithm>
#include <cmath>
#include <map>
#include <set>
#include <utility>

namespace pdf_flatten {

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

bool SegIntersect(const Pt& a1, const Pt& a2, const Pt& b1, const Pt& b2,
                  Pt* out) {
  const double d1 = Cross(b1, b2, a1);
  const double d2 = Cross(b1, b2, a2);
  const double d3 = Cross(a1, a2, b1);
  const double d4 = Cross(a1, a2, b2);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) &&
      ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) {
    const double denom = (a1.x - a2.x) * (b1.y - b2.y) -
                         (a1.y - a2.y) * (b1.x - b2.x);
    if (std::fabs(denom) < 1e-12) {
      return false;
    }
    const double t = ((a1.x - b1.x) * (b1.y - b2.y) -
                      (a1.y - b1.y) * (b1.x - b2.x)) /
                     denom;
    out->x = a1.x + t * (a2.x - a1.x);
    out->y = a1.y + t * (a2.y - a1.y);
    return true;
  }
  if (OnSegment(b1, b2, a1)) { *out = a1; return true; }
  if (OnSegment(b1, b2, a2)) { *out = a2; return true; }
  if (OnSegment(a1, a2, b1)) { *out = b1; return true; }
  if (OnSegment(a1, a2, b2)) { *out = b2; return true; }
  return false;
}

std::pair<long long, long long> Key(const Pt& p) {
  return {std::llround(p.x * 10000.0), std::llround(p.y * 10000.0)};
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

/// Builds the exact path arrangement: returns (vertices, edges).
void BuildArrangement(const std::vector<PaintObj>& objects,
                      std::vector<Pt>* verts_out,
                      std::vector<std::pair<int, int>>* edges_out) {
  struct Seg { Pt a; Pt b; };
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
  for (size_t i = 0; i < segs.size(); ++i) {
    for (size_t j = i + 1; j < segs.size(); ++j) {
      Pt ip;
      if (SegIntersect(segs[i].a, segs[i].b, segs[j].a, segs[j].b, &ip)) {
        point_set[Key(ip)] = ip;
      }
    }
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

/// Traces the bounded faces (counter-clockwise) of the subdivision.
std::vector<std::vector<int>> ExtractFaces(
    const std::vector<Pt>& verts,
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

  std::set<std::pair<int, int>> used;
  std::vector<std::vector<int>> faces;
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
      if (face.size() >= 4) {
        double area = 0.0;
        for (size_t i = 0; i + 1 < face.size(); ++i) {
          const Pt& a = verts[face[i]];
          const Pt& b = verts[face[i + 1]];
          area += a.x * b.y - a.y * b.x;
        }
        if (area > 0) {
          faces.push_back(std::move(face));
        }
      }
    }
  }
  return faces;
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
  return PointInPoly(p, {region.poly});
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
  const std::vector<std::vector<int>> faces = ExtractFaces(verts, edges);

  std::vector<Region> regions;
  for (const std::vector<int>& face : faces) {
    std::vector<Pt> pts;
    for (const int i : face) pts.push_back(verts[i]);
    if (pts.size() < 4) continue;  // drop the closing duplicate
    pts.pop_back();                // face repeats the first vertex at the end
    if (pts.size() < 3) continue;

    const Pt interior = FaceInterior(verts, face);
    std::vector<PaintObj> stack;
    for (const PaintObj& o : objects) {
      if (PointInPoly(interior, o.subpaths)) {
        stack.push_back(o);
      }
    }
    if (stack.empty()) continue;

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
        // Overprint composites source-over (ignoring the blend mode, §6.27
        // BlendOneOverprint); otherwise apply the blend mode (BlendOneColor).
        const double b = o.overprint ? cs : BlendChannel(cb, cs, o.blend);
        c[i] = (1.0 - o.alpha) * cb + o.alpha * b;
      }
    }
    Region r;
    r.poly = pts;
    r.color = c;
    r.space = space;
    r.spot_name = stack[0].spot_name;
    regions.push_back(std::move(r));
  }
  return regions;
}

}  // namespace pdf_flatten
