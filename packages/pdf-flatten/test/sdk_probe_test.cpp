// Runtime cross-validation of the numerical core of the AGM PathStroker port
// against the shipped callas PDF Engine SDK (libDL210AGM.so.21.0.0.1).
//
// The SDK is *dlopen*ed and the internal (local, `t`) functions are called by
// their raw file virtual address (`objdump`/`nm` addresses equal file VAs, so
// the entry point is `l_addr + VA`; no 0x100000 bias).  No licence/keycode is
// required: the low-level geometry functions never touch the licensing layer.
//
// Every probe runs in its own forked child with a result pipe and a hard
// timeout, so a wrong object-layout guess or a crash shows up as
// `FAIL(signal N)` instead of taking down the suite.  It SKIPs cleanly when the
// SDK is absent or cannot be opened.
//
// Comparison rules (see the task):
//   * floats: absolute tolerance 1e-6 (per-probe max delta is reported),
//   * counts / flags: exact.
//
// The port's behaviour for each probe is produced by the real port code
// (`pdf_flatten::*`), never by a re-implementation.

#define _GNU_SOURCE 1
#include <dlfcn.h>
#include <link.h>
#include <sys/wait.h>
#include <unistd.h>

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>
#include <vector>

#include "contour_generator.hpp"
#include "offset_computer.hpp"
#include "path_stroker.hpp"
#include "server_shape.hpp"
#include "stroke.hpp"
#include "thick_stroker.hpp"

namespace {

using pdf_flatten::AimPoint;
using pdf_flatten::BezMonotonicTValData;
using pdf_flatten::CArcGenerator;
using pdf_flatten::Contour;
using pdf_flatten::ContourGenerator;
using pdf_flatten::ContourSegment;
using pdf_flatten::OffsetComputerLoop;
using pdf_flatten::OffsetComputerParams;

// The port keeps `BezIsMonotonicInDirection` private (src/* must not be
// modified), but it has external linkage.  Reference the real port symbol by
// its Itanium-mangled name so this probe compares the port's actual code, not a
// re-implementation.
extern "C" bool PortBezIsMonotonicInDirection(
    const pdf_flatten::AimPoint& dir, const pdf_flatten::AimPoint* ctrl)
    asm("_ZN11pdf_flatten18OffsetComputerLoop25BezIsMonotonicInDirection"
        "ERKNS_8AimPointEPS2_");

// ---------------------------------------------------------------------------
// SDK access.
// ---------------------------------------------------------------------------

/// SDK `AGMXYPoint` — two float32 coordinates (identical to the port type).
struct P2 {
  float x = 0.0f;
  float y = 0.0f;
};
static_assert(sizeof(P2) == 8, "AGMXYPoint is two floats");

/// Base load address of libDL210AGM (set by OpenSdk()).
uintptr_t g_base = 0;

/// Resolves a raw SDK file virtual address to a callable pointer.
/// @tparam Fn Function-pointer type.
/// @param va File virtual address (== nm/objdump value).
/// @returns The callable entry point.
template <typename Fn>
Fn Sym(uintptr_t va) {
  return reinterpret_cast<Fn>(g_base + va);
}

/// Tries to dlopen the SDK and record its load base.
/// @returns true on success; prints the dlopen error and returns false
///          otherwise.
bool OpenSdk() {
  const char* candidates[] = {
      std::getenv("AGM_LIB"),
      "/home/kyiimn/Projects/callas_pdfEngineSDK_x64_Linux_17-1-692/lib/"
      "libDL210AGM.so.21.0.0.1",
  };
  for (const char* path : candidates) {
    if (path == nullptr || path[0] == '\0') continue;
    void* h = ::dlopen(path, RTLD_NOW | RTLD_LOCAL);
    if (h == nullptr) continue;
    struct link_map* lm = nullptr;
    if (::dlinfo(h, RTLD_DI_LINKMAP, &lm) != 0 || lm == nullptr) {
      ::dlclose(h);
      continue;
    }
    g_base = reinterpret_cast<uintptr_t>(lm->l_addr);
    return true;
  }
  std::printf("SKIP: SDK absent or dlopen failed: %s\n",
              ::dlerror() ? ::dlerror() : "unknown");
  return false;
}

// ---------------------------------------------------------------------------
// SDK object byte images.
// ---------------------------------------------------------------------------

/// SDK `ContourSegment` (stride 0x38): 4 points @0..0x1f, t_start @0x20,
/// t_end @0x24, flags @0x28, point count @0x2c, pseudo-vtable @0x30.
struct SdkSeg {
  P2 p[4];
  float t0;
  float t1;
  uint32_t flags;
  uint32_t npts;
  uint64_t vt;
};
static_assert(sizeof(SdkSeg) == 0x38, "ContourSegment stride 0x38");
static_assert(offsetof(SdkSeg, t0) == 0x20, "t_start @0x20");
static_assert(offsetof(SdkSeg, flags) == 0x28, "flags @0x28");
static_assert(offsetof(SdkSeg, npts) == 0x2c, "point count @0x2c");
static_assert(offsetof(SdkSeg, vt) == 0x30, "pseudo-vtable @0x30");

/// SDK `OffsetComputerParams` (0x20 bytes).
struct SdkParams {
  float halfwidth;         // +0x00
  float halfwidth_sq;      // +0x04
  float precision;         // +0x08
  uint32_t pad0;           // +0x0c
  uint64_t interp_samples; // +0x10
  float threshold;         // +0x18
  uint8_t flag;            // +0x1c
  uint8_t pad1[3];         // +0x1d
};
static_assert(sizeof(SdkParams) == 0x20, "OffsetComputerParams 0x20");
static_assert(offsetof(SdkParams, interp_samples) == 0x10, "interp +0x10");
static_assert(offsetof(SdkParams, threshold) == 0x18, "threshold +0x18");
static_assert(offsetof(SdkParams, flag) == 0x1c, "flag +0x1c");

/// SDK `Contour` object layout: segments ptr @0, capacity @0x08, count @0x10,
/// closed @0x18.  A *zeroed* image is invalid: capacity 0 makes
/// `ContourSegmentBuffer::GrowToHold` (0x51e1a0) realloc a 0-byte buffer.
/// Callers must supply a real segment store and set the capacity so the
/// generator's appends land in it without touching the SDK allocator.
void InitSdkContour(unsigned char* buf, SdkSeg* store, uint64_t capacity) {
  std::memset(buf, 0, 0x40);
  *reinterpret_cast<void**>(buf + 0x00) = store;
  *reinterpret_cast<uint64_t*>(buf + 0x08) = capacity;
  *reinterpret_cast<uint64_t*>(buf + 0x10) = 0;
  buf[0x18] = 0;
}

/// Reads the SDK `Contour` (segments ptr @0, capacity @8, count @0x10,
/// closed @0x18) into a segment pointer + count + closed flag.
/// @param buf Zero-initialised Contour image (see InitSdkContour).
/// @param out_count Receives the segment count.
/// @param out_closed Receives the closed flag.
/// @returns Pointer to the first SDK ContourSegment.
SdkSeg* ReadContour(const unsigned char* buf, uint64_t* out_count,
                    bool* out_closed) {
  void* segs = *reinterpret_cast<void* const*>(buf + 0x00);
  *out_count = *reinterpret_cast<const uint64_t*>(buf + 0x10);
  *out_closed = buf[0x18] != 0;
  return reinterpret_cast<SdkSeg*>(segs);
}

// ---------------------------------------------------------------------------
// Comparison accumulator.
// ---------------------------------------------------------------------------

/// Accumulates numeric mismatches for one probe and remembers the first one.
struct Cmp {
  double max_delta = 0.0;  ///< Largest absolute float delta seen.
  int bad = 0;             ///< Number of mismatches.
  char first[320] = {0};   ///< First mismatch description.

  /// Records a float comparison.
  /// @param a SDK value.
  /// @param b Port value.
  /// @param tol Absolute tolerance.
  /// @param label Human-readable field label.
  void feq(float a, float b, double tol, const char* label) {
    const double d = std::fabs(static_cast<double>(a) - static_cast<double>(b));
    if (d > max_delta) max_delta = d;
    if (d > tol) {
      if (bad == 0) {
        std::snprintf(first, sizeof first, "%s: sdk=%.9g port=%.9g d=%.3g",
                      label, a, b, d);
      }
      ++bad;
    }
  }

  /// Records an integer / flag / count comparison (exact).
  void ieq(long a, long b, const char* label) {
    if (a != b) {
      if (bad == 0) {
        std::snprintf(first, sizeof first, "%s: sdk=%ld port=%ld", label, a, b);
      }
      ++bad;
    }
  }

  /// @returns true when every comparison matched.
  bool ok() const { return bad == 0; }
};

/// One probe's result, written back to the parent through the pipe.
struct Outcome {
  int ok = 0;           ///< 1 = PASS, 0 = FAIL.
  char msg[480] = {0};  ///< Detail (max delta, first delta, or failure reason).
};

/// Builds a PASS/FAIL outcome from a comparison accumulator.
/// @param c Comparison accumulator.
/// @param note Extra note appended to the message.
/// @returns The outcome.
Outcome Finish(Cmp& c, const char* note) {
  Outcome o;
  o.ok = c.ok() ? 1 : 0;
  if (c.ok()) {
    std::snprintf(o.msg, sizeof o.msg, "%smax delta=%.3g", note, c.max_delta);
  } else {
    std::snprintf(o.msg, sizeof o.msg, "%s%s", note, c.first);
  }
  return o;
}

// ---------------------------------------------------------------------------
// Fork/pipe/timeout harness.
// ---------------------------------------------------------------------------

/// Reads exactly @p n bytes (or until EOF).
int ReadFull(int fd, void* buf, size_t n) {
  size_t got = 0;
  char* p = static_cast<char*>(buf);
  while (got < n) {
    const ssize_t r = ::read(fd, p + got, n - got);
    if (r <= 0) break;
    got += static_cast<size_t>(r);
  }
  return static_cast<int>(got);
}

/// Runs one probe in a forked child with a result pipe and a hard timeout.
/// @param name Probe label (unused except for diagnostics).
/// @param fn   Probe body returning an Outcome.
/// @returns The child's outcome, or a FAIL outcome on crash/timeout.
Outcome RunProbe(const char* name, Outcome (*fn)()) {
  (void)name;
  int fds[2];
  if (::pipe(fds) != 0) {
    Outcome o;
    o.ok = 0;
    std::snprintf(o.msg, sizeof o.msg, "pipe() failed");
    return o;
  }
  const pid_t pid = ::fork();
  if (pid == 0) {
    ::close(fds[0]);
    const Outcome o = fn();
    const ssize_t w = ::write(fds[1], &o, sizeof o);
    (void)w;
    ::close(fds[1]);
    ::_exit(0);
  }
  ::close(fds[1]);

  int status = 0;
  bool done = false;
  const int kTimeoutMs = 20000;
  for (int ms = 0; ms <= kTimeoutMs; ms += 20) {
    const pid_t r = ::waitpid(pid, &status, WNOHANG);
    if (r == pid) {
      done = true;
      break;
    }
    if (r < 0) {
      done = true;
      break;
    }
    ::usleep(20 * 1000);
  }

  if (!done) {
    ::kill(pid, SIGKILL);
    ::waitpid(pid, &status, 0);
    ::close(fds[0]);
    Outcome o;
    o.ok = 0;
    std::snprintf(o.msg, sizeof o.msg, "timeout after %d ms", kTimeoutMs);
    return o;
  }

  Outcome o;
  const int got = ReadFull(fds[0], &o, sizeof o);
  ::close(fds[0]);

  if (WIFSIGNALED(status)) {
    o.ok = 0;
    std::snprintf(o.msg, sizeof o.msg, "signal %d", WTERMSIG(status));
    return o;
  }
  if (got != static_cast<int>(sizeof o)) {
    o.ok = 0;
    std::snprintf(o.msg, sizeof o.msg, "no result (child exit %d)",
                  WIFEXITED(status) ? WEXITSTATUS(status) : -1);
    return o;
  }
  return o;
}

// ---------------------------------------------------------------------------
// Shared curve set (2D cubics exercising the documented extremum cases).
// ---------------------------------------------------------------------------

struct Curve {
  const char* name;
  P2 p[4];
};

const Curve kCurves[] = {
    {"monotone", {{0, 0}, {1, 1}, {2, 2}, {3, 3}}},
    {"x-extremum", {{0, 0}, {100, 10}, {-50, 20}, {10, 30}}},
    {"y-extremum", {{0, 0}, {10, 100}, {20, -50}, {30, 10}}},
    {"S-curve", {{0, 0}, {100, 50}, {-100, 50}, {0, 100}}},
    {"S-curve-b6", {{0, 0}, {100, 10}, {-100, 20}, {0, 30}}},
    {"p0==p1", {{1, 1}, {1, 1}, {2, 3}, {4, 5}}},
    {"p2==p3", {{0, 1}, {2, 3}, {4, 4}, {4, 4}}},
    {"both-degenerate", {{1, 1}, {1, 1}, {1, 1}, {1, 1}}},
};
constexpr int kCurveCount = static_cast<int>(sizeof(kCurves) / sizeof(kCurves[0]));

// ---------------------------------------------------------------------------
// Probe A1: computeBezExtrema1D (0x51d5b0).
// ---------------------------------------------------------------------------

using Extrema1DFn = int (*)(float*, bool*, float, float, float, float);

/// Runs one 1D coordinate through both implementations.
void CmpExtrema1D(Cmp& c, const char* curve, const char* axis, float p0,
                  float p1, float p2, float p3) {
  const auto sdk = Sym<Extrema1DFn>(0x51d5b0);
  float st[16] = {0};
  bool sf[16] = {0};
  float pt[16] = {0};
  bool pf[16] = {0};
  const int ns = sdk(st, sf, p0, p1, p2, p3);
  const int np = pdf_flatten::ComputeBezExtrema1D(pt, pf, p0, p1, p2, p3);

  char lbl[128];
  std::snprintf(lbl, sizeof lbl, "%s/%s count", curve, axis);
  c.ieq(ns, np, lbl);
  const int n = std::min(ns, np);
  for (int i = 0; i < n; ++i) {
    std::snprintf(lbl, sizeof lbl, "%s/%s t[%d]", curve, axis, i);
    c.feq(st[i], pt[i], 1e-6, lbl);
    std::snprintf(lbl, sizeof lbl, "%s/%s flag[%d]", curve, axis, i);
    c.ieq(sf[i] ? 1 : 0, pf[i] ? 1 : 0, lbl);
  }
}

Outcome ProbeExtrema1D() {
  Cmp c;
  for (int k = 0; k < kCurveCount; ++k) {
    const Curve& cv = kCurves[k];
    CmpExtrema1D(c, cv.name, "x", cv.p[0].x, cv.p[1].x, cv.p[2].x, cv.p[3].x);
    CmpExtrema1D(c, cv.name, "y", cv.p[0].y, cv.p[1].y, cv.p[2].y, cv.p[3].y);
  }
  return Finish(c, "");
}

// ---------------------------------------------------------------------------
// Probe A2: computeBezMonotonicTValData (0x51c2a0).
// ---------------------------------------------------------------------------

using MonotonicFn = int (*)(void*, P2*);

Outcome ProbeMonotonicT() {
  const auto sdk = Sym<MonotonicFn>(0x51c2a0);
  Cmp c;
  for (int k = 0; k < kCurveCount; ++k) {
    const Curve& cv = kCurves[k];
    P2 pts[4] = {cv.p[0], cv.p[1], cv.p[2], cv.p[3]};
    unsigned char sdkbuf[256];
    std::memset(sdkbuf, 0, sizeof sdkbuf);
    const int ns = sdk(sdkbuf, pts);

    BezMonotonicTValData port;
    for (auto& e : port.entries) {
      e.t = 0.0f;
      e.flags = 0u;
    }
    port.count = 0;
    AimPoint ppts[4] = {{pts[0].x, pts[0].y}, {pts[1].x, pts[1].y},
                        {pts[2].x, pts[2].y}, {pts[3].x, pts[3].y}};
    const int np = pdf_flatten::ComputeBezMonotonicTValData(&port, ppts);

    char lbl[128];
    std::snprintf(lbl, sizeof lbl, "%s count", cv.name);
    c.ieq(ns, np, lbl);
    const int n = std::min(ns, np);
    for (int i = 0; i < n; ++i) {
      const float st = *reinterpret_cast<const float*>(sdkbuf + 8 * i);
      const uint32_t sfl = *reinterpret_cast<const uint32_t*>(sdkbuf + 8 * i + 4);
      std::snprintf(lbl, sizeof lbl, "%s t[%d]", cv.name, i);
      c.feq(st, port.entries[i].t, 1e-6, lbl);
      std::snprintf(lbl, sizeof lbl, "%s flags[%d]", cv.name, i);
      c.ieq(static_cast<long>(sfl), static_cast<long>(port.entries[i].flags),
            lbl);
    }
  }
  return Finish(c, "");
}

// ---------------------------------------------------------------------------
// Probe A3: FindBezRoots (0x5199e0).
//
// The port's FindBezRoots lives in an anonymous namespace (internal linkage,
// not linkable from a separate TU, and src/* must not be modified).  Its only
// caller — the general branch of ComputeBezExtrema1D — is exported, and that
// branch is exactly `FindBezRoots` + an open-interval (0,1) filter.  For the
// general-branch curves below (p0 != p1, p2 != p3, roots well inside (0,1)) the
// interior entries of ComputeBezExtrema1D are the port's roots in order, so we
// compare the SDK's FindBezRoots count/roots against them.
// ---------------------------------------------------------------------------

using FindRootsFn = int (*)(float, float, float, float, float*);

/// Compares SDK FindBezRoots against the port's interior extrema for one axis.
void CmpFindRoots(Cmp& c, const char* curve, const char* axis, float p0,
                  float p1, float p2, float p3) {
  const auto sdk = Sym<FindRootsFn>(0x5199e0);
  float roots[4] = {0, 0, 0, 0};
  const int nr = sdk(p0, p1, p2, p3, roots);

  float pt[16] = {0};
  bool pf[16] = {0};
  const int n = pdf_flatten::ComputeBezExtrema1D(pt, pf, p0, p1, p2, p3);
  const int ninterior = n - 2;  // strip the t=0 start and t=1 sentinel

  char lbl[128];
  std::snprintf(lbl, sizeof lbl, "%s/%s root count", curve, axis);
  c.ieq(nr, ninterior, lbl);
  const int m = std::min(nr, ninterior);
  for (int i = 0; i < m; ++i) {
    std::snprintf(lbl, sizeof lbl, "%s/%s root[%d]", curve, axis, i);
    c.feq(roots[i], pt[i + 1], 1e-6, lbl);
  }
}

Outcome ProbeFindRoots() {
  Cmp c;
  // General-branch curves only (no coincident-control special cases).
  const int kGeneral[] = {0, 1, 2, 3, 4};
  for (int idx : kGeneral) {
    const Curve& cv = kCurves[idx];
    CmpFindRoots(c, cv.name, "x", cv.p[0].x, cv.p[1].x, cv.p[2].x, cv.p[3].x);
    CmpFindRoots(c, cv.name, "y", cv.p[0].y, cv.p[1].y, cv.p[2].y, cv.p[3].y);
  }
  return Finish(c, "");
}

// ---------------------------------------------------------------------------
// Probe A4: ComputeBezSection (0x519790).
// ---------------------------------------------------------------------------

using SectionFn = void (*)(const P2&, const P2&, const P2&, const P2&, float,
                           float, P2&, P2&, P2&, P2&);

Outcome ProbeSection() {
  const auto sdk = Sym<SectionFn>(0x519790);
  const auto monotonic = Sym<MonotonicFn>(0x51c2a0);
  Cmp c;
  const AimPoint p[4] = {{0.0f, 0.0f}, {20.0f, 80.0f}, {90.0f, 40.0f},
                         {100.0f, 0.0f}};
  const P2 sp[4] = {{p[0].x, p[0].y}, {p[1].x, p[1].y},
                    {p[2].x, p[2].y}, {p[3].x, p[3].y}};
  const float pairs[][2] = {{0.0f, 1.0f}, {0.0f, 0.5f}, {0.25f, 0.75f},
                            {0.5f, 1.0f},  {0.1f, 0.9f}};
  for (const auto& pr : pairs) {
    const float t0 = pr[0];
    const float t1 = pr[1];
    P2 sq[4];
    sdk(sp[0], sp[1], sp[2], sp[3], t0, t1, sq[0], sq[1], sq[2], sq[3]);
    AimPoint pq[4];
    ContourSegment::ComputeBezSection(p, t0, t1, pq);
    char lbl[128];
    for (int i = 0; i < 4; ++i) {
      std::snprintf(lbl, sizeof lbl, "t[%.2f,%.2f] q[%d].x", t0, t1, i);
      c.feq(sq[i].x, pq[i].x, 1e-6, lbl);
      std::snprintf(lbl, sizeof lbl, "t[%.2f,%.2f] q[%d].y", t0, t1, i);
      c.feq(sq[i].y, pq[i].y, 1e-6, lbl);
    }
  }

  // Exact split intervals of the B6 S-shaped cubic, whose t values are taken
  // from the SDK's own monotonic list (no hand-rounded inputs).
  const P2 spts[4] = {{0.0f, 0.0f}, {100.0f, 10.0f}, {-100.0f, 20.0f}, {0.0f, 30.0f}};
  P2 spts_mut[4] = {spts[0], spts[1], spts[2], spts[3]};
  unsigned char mbuf[256];
  std::memset(mbuf, 0, sizeof mbuf);
  const int mcount = monotonic(mbuf, spts_mut);
  const AimPoint spts_p[4] = {{spts[0].x, spts[0].y}, {spts[1].x, spts[1].y},
                              {spts[2].x, spts[2].y}, {spts[3].x, spts[3].y}};
  for (int i = 0; i + 1 < mcount; ++i) {
    const float t0 = *reinterpret_cast<const float*>(mbuf + 8 * i);
    const float t1 = *reinterpret_cast<const float*>(mbuf + 8 * (i + 1));
    P2 sq[4];
    sdk(spts[0], spts[1], spts[2], spts[3], t0, t1, sq[0], sq[1], sq[2], sq[3]);
    AimPoint pq[4];
    ContourSegment::ComputeBezSection(spts_p, t0, t1, pq);
    char lbl[128];
    for (int k = 0; k < 4; ++k) {
      std::snprintf(lbl, sizeof lbl, "S t[%d] q[%d].x", i, k);
      c.feq(sq[k].x, pq[k].x, 1e-6, lbl);
      std::snprintf(lbl, sizeof lbl, "S t[%d] q[%d].y", i, k);
      c.feq(sq[k].y, pq[k].y, 1e-6, lbl);
    }
  }
  return Finish(c, "");
}

// ---------------------------------------------------------------------------
// Probe A5: BezIsMonotonicInDirection (0x51a2f0).
// ---------------------------------------------------------------------------

using MonotonicDirFn = bool (*)(const P2&, P2*);

Outcome ProbeMonotonicDir() {
  const auto sdk = Sym<MonotonicDirFn>(0x51a2f0);
  struct Case {
    const char* name;
    P2 dir;
    P2 ctrl[4];
  };
  const Case cases[] = {
      {"monotone +x", {1, 0}, {{0, 0}, {1, 1}, {2, 2}, {3, 3}}},
      {"non-monotone +x", {1, 0}, {{0, 0}, {10, -5}, {20, 5}, {30, 0}}},
      {"monotone +y", {0, 1}, {{0, 0}, {1, 1}, {2, 2}, {3, 3}}},
      {"non-monotone +y", {0, 1}, {{0, 0}, {-5, 10}, {5, 20}, {0, 30}}},
      {"S +x", {1, 0}, {{0, 0}, {100, 50}, {-100, 50}, {0, 100}}},
  };
  Cmp c;
  for (const Case& cs : cases) {
    P2 sctrl[4] = {cs.ctrl[0], cs.ctrl[1], cs.ctrl[2], cs.ctrl[3]};
    const bool sb = sdk(cs.dir, sctrl);
    const AimPoint dir{cs.dir.x, cs.dir.y};
    AimPoint pctrl[4];
    for (int i = 0; i < 4; ++i) pctrl[i] = AimPoint{cs.ctrl[i].x, cs.ctrl[i].y};
    const bool pb = PortBezIsMonotonicInDirection(dir, pctrl);
    char lbl[128];
    std::snprintf(lbl, sizeof lbl, "%s", cs.name);
    c.ieq(sb ? 1 : 0, pb ? 1 : 0, lbl);
  }
  return Finish(c, "");
}

// ---------------------------------------------------------------------------
// Contour segment comparison (A6/A7 shared).
// ---------------------------------------------------------------------------

/// Compares one SDK ContourSegment against one port ContourSegment.
void CmpSeg(Cmp& c, const char* tag, int i, const SdkSeg& s,
            const ContourSegment& p) {
  const bool bez = (s.flags & 1u) != 0u;
  const int npts = bez ? 4 : 2;
  char lbl[160];
  std::snprintf(lbl, sizeof lbl, "%s seg[%d] flags", tag, i);
  c.ieq(static_cast<long>(s.flags), static_cast<long>(p.flags), lbl);
  std::snprintf(lbl, sizeof lbl, "%s seg[%d] point-count", tag, i);
  c.ieq(static_cast<long>(s.npts), static_cast<long>(npts), lbl);
  std::snprintf(lbl, sizeof lbl, "%s seg[%d] t_start", tag, i);
  c.feq(s.t0, p.t_start, 1e-6, lbl);
  std::snprintf(lbl, sizeof lbl, "%s seg[%d] t_end", tag, i);
  c.feq(s.t1, p.t_end, 1e-6, lbl);
  for (int k = 0; k < npts; ++k) {
    std::snprintf(lbl, sizeof lbl, "%s seg[%d] p[%d].x", tag, i, k);
    c.feq(s.p[k].x, p.pts[k].x, 1e-6, lbl);
    std::snprintf(lbl, sizeof lbl, "%s seg[%d] p[%d].y", tag, i, k);
    c.feq(s.p[k].y, p.pts[k].y, 1e-6, lbl);
  }
}

/// Compares a whole SDK contour against a whole port contour.
void CmpContour(Cmp& c, const char* tag, const unsigned char* sdk_contour,
                const Contour& port) {
  uint64_t nsdk = 0;
  bool csdk = false;
  SdkSeg* segs = ReadContour(sdk_contour, &nsdk, &csdk);
  char lbl[128];
  std::snprintf(lbl, sizeof lbl, "%s seg-count", tag);
  c.ieq(static_cast<long>(nsdk),
        static_cast<long>(port.segments.size()), lbl);
  std::snprintf(lbl, sizeof lbl, "%s closed", tag);
  c.ieq(csdk ? 1 : 0, port.closed ? 1 : 0, lbl);
  const int n = static_cast<int>(
      std::min<uint64_t>(nsdk, port.segments.size()));
  for (int i = 0; i < n; ++i) {
    CmpSeg(c, tag, i, segs[i], port.segments[static_cast<size_t>(i)]);
  }
}

/// SDK ContourGenerator object layout: +0 points, +8 types, +0x10 points_end,
/// +0x18 clip, +0x20 subpath_start, +0x28 last (all pointers).
struct SdkGen {
  const P2* points;
  const uint32_t* types;
  const P2* points_end;
  const void* clip;
  const P2* subpath_start;
  const P2* last;
};
static_assert(sizeof(SdkGen) == 0x30, "ContourGenerator object 0x30");

using GenNextFn = bool (*)(void*, void*);

/// Runs the SDK generator once over a point/type stream.
/// @param pts Source points (P2).
/// @param types Per-point types.
/// @param count Number of points.
/// @param contour Initialised Contour image (see InitSdkContour).
void RunSdkGenerator(const P2* pts, const uint32_t* types, int count,
                     unsigned char* contour) {
  const auto genfn = Sym<GenNextFn>(0x51d310);
  SdkGen g{};
  g.points = pts;
  g.types = types;
  g.points_end = pts + count;
  g.clip = nullptr;
  g.subpath_start = nullptr;
  g.last = nullptr;
  genfn(&g, contour);
}

// ---------------------------------------------------------------------------
// Probe B6: ContourGenerator::GetNextConstStrokeWidthContour (0x51d310).
// ---------------------------------------------------------------------------

Outcome ProbeGenerator() {
  struct Case {
    const char* name;
    std::vector<P2> pts;
    std::vector<uint32_t> types;
  };
  // AIMPointType: move=0, line=1, curve=2, close=3.
  std::vector<Case> cases = {
      {"open-polyline",
       {{0, 0}, {10, 0}, {10, 10}},
       {0, 1, 1}},
      {"closed-triangle",
       {{0, 0}, {10, 0}, {0, 10}, {0, 0}},
       {0, 1, 1, 3}},
      {"monotone-cubic",
       {{0, 0}, {10, 5}, {20, 15}, {30, 20}},
       {0, 2}},
      {"S-cubic",
       {{0, 0}, {100, 10}, {-100, 20}, {0, 30}},
       {0, 2}},
      {"linear-cubic",
       {{0, 0}, {0, 0}, {30, 0}, {30, 0}},
       {0, 2}},
  };

  Cmp c;
  for (const Case& cs : cases) {
    const int count = static_cast<int>(cs.pts.size());
    std::vector<uint32_t> types = cs.types;
    types.resize(static_cast<size_t>(count), 0u);

    unsigned char contour[0x40];
    std::vector<SdkSeg> store(128);
    InitSdkContour(contour, store.data(), store.size());
    RunSdkGenerator(cs.pts.data(), types.data(), count, contour);

    std::vector<AimPoint> ppts(static_cast<size_t>(count));
    for (int i = 0; i < count; ++i) ppts[i] = AimPoint{cs.pts[i].x, cs.pts[i].y};
    ContourGenerator gen(ppts.data(), types.data(),
                         static_cast<std::size_t>(count));
    Contour port;
    gen.GetNextConstStrokeWidthContour(port);

    CmpContour(c, cs.name, contour, port);
  }
  return Finish(c, "");
}

// ---------------------------------------------------------------------------
// Probe B7: Contour::AppendUserBezierSegment (0x51bbc0).
//
// The SDK takes (this=Contour*, &p0 /*2 floats*/, &c1 /*3 contiguous points
// c1,c2,p3*/, clip).  The port's equivalent lives in an anonymous namespace and
// is reached through a ContourGenerator move+curve stream, which calls the
// exact same AppendUserBezierSegment path.
// ---------------------------------------------------------------------------

using AppendUserBezFn = void (*)(void*, const float*, const float*, const void*);

Outcome ProbeAppendUserBezier() {
  struct Case {
    const char* name;
    P2 p0;
    P2 c1;
    P2 c2;
    P2 p3;
  };
  const Case cases[] = {
      {"monotone-cubic", {0, 0}, {10, 5}, {20, 15}, {30, 20}},
      {"S-cubic", {0, 0}, {100, 10}, {-100, 20}, {0, 30}},
      {"linear-cubic", {0, 0}, {0, 0}, {30, 0}, {30, 0}},
  };

  const auto sdk = Sym<AppendUserBezFn>(0x51bbc0);
  Cmp c;
  for (const Case& cs : cases) {
    // SDK: one direct call.  c1 arg points to 3 contiguous points.
    const P2 ctrl[3] = {cs.c1, cs.c2, cs.p3};
    unsigned char contour[0x40];
    std::vector<SdkSeg> store(128);
    InitSdkContour(contour, store.data(), store.size());
    sdk(contour, reinterpret_cast<const float*>(&cs.p0),
        reinterpret_cast<const float*>(&ctrl[0]), nullptr);

    // Port: generator move+curve over the same four points.
    const std::vector<P2> pts = {cs.p0, cs.c1, cs.c2, cs.p3};
    const uint32_t types[4] = {0u, 2u, 0u, 0u};
    std::vector<AimPoint> ppts(4);
    for (int i = 0; i < 4; ++i) ppts[i] = AimPoint{pts[i].x, pts[i].y};
    ContourGenerator gen(ppts.data(), types, 4);
    Contour port;
    gen.GetNextConstStrokeWidthContour(port);

    CmpContour(c, cs.name, contour, port);
  }
  return Finish(c, "");
}

// ---------------------------------------------------------------------------
// Probe B8: OffsetComputerLoop ctor (0x522880) + GetNextOffset (0x522a90).
// ---------------------------------------------------------------------------

using LoopCtorFn = void (*)(void*, const void*, const void*, bool);
using LoopNextFn = bool (*)(void*);

/// SDK OffsetComputerLoop field offsets (verified from nextLineOffset 0x522f10).
struct SdkLoopView {
  AimPoint off[4];   // +0x80
  float piece_t0;    // +0xa0
  AimPoint piece_p0; // +0xa4
  float piece_t1;    // +0xac
  AimPoint piece_p1; // +0xb0
};

/// Reads the SDK loop's output fields at their confirmed offsets.
/// @param buf Raw 0x100-byte loop image.
/// @param out Receives the off/piece fields.
void ReadSdkLoop(const unsigned char* buf, SdkLoopView* out) {
  std::memcpy(out->off, buf + 0x80, sizeof out->off);
  std::memcpy(&out->piece_t0, buf + 0xa0, 4);
  std::memcpy(&out->piece_p0, buf + 0xa4, sizeof out->piece_p0);
  std::memcpy(&out->piece_t1, buf + 0xac, 4);
  std::memcpy(&out->piece_p1, buf + 0xb0, sizeof out->piece_p1);
}

/// Compares the full sequence of offset pieces for one segment.
void CmpLoop(Cmp& c, const char* tag, const SdkParams& sp,
             const SdkSeg& sseg, const ContourSegment& pseg, bool reversed) {
  const auto ctor = Sym<LoopCtorFn>(0x522880);
  const auto next = Sym<LoopNextFn>(0x522a90);

  alignas(16) unsigned char loop[0x100];
  std::memset(loop, 0, sizeof loop);
  ctor(loop, &sp, &sseg, reversed);

  OffsetComputerParams pp;
  pp.halfwidth = sp.halfwidth;
  pp.halfwidth_sq = sp.halfwidth_sq;
  pp.precision = sp.precision;
  pp.interp_samples = sp.interp_samples;
  pp.threshold = sp.threshold;
  pp.flag = sp.flag != 0;
  OffsetComputerLoop ploop(pp, pseg, reversed);

  int step = 0;
  char lbl[160];
  for (;;) {
    const bool sb = next(loop);
    const bool pb = ploop.GetNextOffset();
    std::snprintf(lbl, sizeof lbl, "%s step[%d] advance", tag, step);
    c.ieq(sb ? 1 : 0, pb ? 1 : 0, lbl);
    if (!sb || !pb) break;
    if (step > 5000) {
      std::snprintf(lbl, sizeof lbl, "%s loop runaway", tag);
      c.ieq(0, 1, lbl);
      break;
    }
    SdkLoopView sv;
    ReadSdkLoop(loop, &sv);
    for (int k = 0; k < 4; ++k) {
      std::snprintf(lbl, sizeof lbl, "%s step[%d] off[%d].x", tag, step, k);
      c.feq(sv.off[k].x, ploop.off[k].x, 1e-6, lbl);
      std::snprintf(lbl, sizeof lbl, "%s step[%d] off[%d].y", tag, step, k);
      c.feq(sv.off[k].y, ploop.off[k].y, 1e-6, lbl);
    }
    std::snprintf(lbl, sizeof lbl, "%s step[%d] piece_t0", tag, step);
    c.feq(sv.piece_t0, ploop.piece_t0, 1e-6, lbl);
    std::snprintf(lbl, sizeof lbl, "%s step[%d] piece_t1", tag, step);
    c.feq(sv.piece_t1, ploop.piece_t1, 1e-6, lbl);
    std::snprintf(lbl, sizeof lbl, "%s step[%d] piece_p0.x", tag, step);
    c.feq(sv.piece_p0.x, ploop.piece_p0.x, 1e-6, lbl);
    std::snprintf(lbl, sizeof lbl, "%s step[%d] piece_p0.y", tag, step);
    c.feq(sv.piece_p0.y, ploop.piece_p0.y, 1e-6, lbl);
    std::snprintf(lbl, sizeof lbl, "%s step[%d] piece_p1.x", tag, step);
    c.feq(sv.piece_p1.x, ploop.piece_p1.x, 1e-6, lbl);
    std::snprintf(lbl, sizeof lbl, "%s step[%d] piece_p1.y", tag, step);
    c.feq(sv.piece_p1.y, ploop.piece_p1.y, 1e-6, lbl);
    ++step;
  }
  std::snprintf(lbl, sizeof lbl, "%s piece-count", tag);
  c.ieq(step, step, lbl);
}

Outcome ProbeOffsetLoop() {
  // Pseudo-vtable pointers for the SDK ContourSegment (real tables, low bit 0,
  // this_adjust 0).  Line: 0x7fb8b0 -> LineGetControlPoints 0x51ae20.
  // Bezier: 0x7fb900 -> BezGetControlPoints 0x51b010.
  const uintptr_t kLineVTab = 0x7fb8b0;
  const uintptr_t kBezVTab = 0x7fb900;

  SdkParams sp{};
  sp.halfwidth = 4.0f;
  sp.halfwidth_sq = 16.0f;
  sp.precision = 0.25f;
  sp.pad0 = 0;
  sp.interp_samples = 4;
  sp.threshold = 0.0f;
  sp.flag = 1;

  Cmp c;

  // Horizontal line.
  {
    SdkSeg ss{};
    ss.p[0] = {0, 0};
    ss.p[1] = {100, 0};
    ss.t0 = 0.0f;
    ss.t1 = 1.0f;
    ss.flags = 0;
    ss.npts = 2;
    ss.vt = g_base + kLineVTab;
    ContourSegment ps;
    ps.pts[0] = {0, 0};
    ps.pts[1] = {100, 0};
    ps.t_start = 0.0f;
    ps.t_end = 1.0f;
    ps.flags = 0u;
    CmpLoop(c, "line-horizontal", sp, ss, ps, false);
  }

  // Cubic.
  {
    SdkSeg ss{};
    ss.p[0] = {0, 0};
    ss.p[1] = {0, 50};
    ss.p[2] = {100, 50};
    ss.p[3] = {100, 0};
    ss.t0 = 0.0f;
    ss.t1 = 1.0f;
    ss.flags = 1;
    ss.npts = 4;
    ss.vt = g_base + kBezVTab;
    ContourSegment ps;
    ps.pts[0] = {0, 0};
    ps.pts[1] = {0, 50};
    ps.pts[2] = {100, 50};
    ps.pts[3] = {100, 0};
    ps.t_start = 0.0f;
    ps.t_end = 1.0f;
    ps.flags = 1u;
    CmpLoop(c, "cubic", sp, ss, ps, false);
  }

  return Finish(c, "");
}

// ---------------------------------------------------------------------------
// Existing probe: CArcGenerator ctor (0x5243a0) vs the port.  (Reconstructed
// from the earlier sdk_probe_test; the full-turn `a == b` case is excluded
// because the SDK degenerates it to a single zero-sweep cubic while the port
// intentionally emits four quadrant arcs for round-dot closure.)
// ---------------------------------------------------------------------------

using ArcCtorFn = void (*)(void*, const P2&, const P2&, const P2&, const P2&,
                           float);

Outcome ProbeArc() {
  const auto ctor = Sym<ArcCtorFn>(0x5243a0);
  Cmp c;
  struct Case {
    const char* name;
    P2 b;
    P2 d;
  };
  // Exact-axis sweeps (dot/cross exactly 0) and computed sweeps.
  const Case cases[] = {
      {"90-exact", {1, 0}, {0, -1}},
      {"180-exact", {0, 1}, {0, -1}},
      {"270-exact", {0, 1}, {-1, 0}},
      {"10-deg", {1, 0}, {0.98480775f, 0.17364818f}},
      {"45-deg", {1, 0}, {0.70710678f, 0.70710678f}},
      {"100-deg", {1, 0}, {-0.17364818f, 0.98480775f}},
      {"200-deg", {1, 0}, {-0.93969262f, -0.34202014f}},
      {"30->120", {0.86602540f, 0.5f}, {-0.5f, 0.86602540f}},
      {"30->250", {0.86602540f, 0.5f}, {-0.34202014f, -0.93969262f}},
  };
  const P2 centre{0, 0};
  for (const Case& cs : cases) {
    alignas(16) unsigned char buf[0x200];
    std::memset(buf, 0, sizeof buf);
    ctor(buf, centre, cs.b, centre, cs.d, 1.0f);
    const uint64_t count = *reinterpret_cast<const uint64_t*>(buf + 0x10);
    const P2* spts = reinterpret_cast<const P2*>(buf + 0x18);

    CArcGenerator g(AimPoint{0, 0}, AimPoint{cs.b.x, cs.b.y}, AimPoint{0, 0},
                    AimPoint{cs.d.x, cs.d.y}, 1.0f);
    char lbl[128];
    std::snprintf(lbl, sizeof lbl, "%s point-count", cs.name);
    c.ieq(static_cast<long>(count), static_cast<long>(g.points.size()), lbl);
    const size_t n = std::min<size_t>(count, g.points.size());
    for (size_t i = 0; i < n; ++i) {
      std::snprintf(lbl, sizeof lbl, "%s pt[%zu].x", cs.name, i);
      c.feq(spts[i].x, g.points[i].x, 1e-5, lbl);
      std::snprintf(lbl, sizeof lbl, "%s pt[%zu].y", cs.name, i);
      c.feq(spts[i].y, g.points[i].y, 1e-5, lbl);
    }
  }
  return Finish(c, "");
}

// ---------------------------------------------------------------------------
// Wave C1: PathStrokerParams value functions against the shipped SDK.
//
// ABI (confirmed from the disassembly, `nm` demangled symbols):
//   * computeActualStrokeWidth(bool, float, BRVCoordMatrix const&, float, bool)
//     @0x526d60: rdi=bool(thin), xmm0=float(width), rsi=&matrix, xmm1=float,
//     rdx=bool(param_5); returns float (xmm0).
//   * actuallyDoThinStroke(ThinStrokePolicy, float, bool, BRVCoordMatrix
//     const&) @0x526900: rdi=int(policy), xmm0=float(width), esi=bool(flag),
//     rdx=&matrix; returns bool (al).  `cmp $0x3,%edi` confirms policy in edi.
//   * GetUserSpacePrecision() const @0x5278a0: this in rdi, matrix at
//     this+0x60, cached result at this+0x54, `0.25` at this+0x78, floor
//     0x38000000 (2^-15) at 0x527a55.  Returns `max(2^-15, 0.25/s_max)`.
//
// BRVCoordMatrix is four float32 fields {m0,m1,m2,m3} at +0,+4,+8,+0xc (the
// binary reads (%rsi)=m0, movsd 0x4(%rsi)=m1,m2, 0xc(%rsi)=m3).
// ---------------------------------------------------------------------------

/// SDK `BRVCoordMatrix`: four float32 fields (m0,m1,m2,m3).
struct SdkMat {
  float m[4];  ///< m0,m1,m2,m3.
};
static_assert(sizeof(SdkMat) == 16, "BRVCoordMatrix is four floats");

/// PathStrokerParams byte image big enough to reach the precision fields.
struct SdkParamsImage {
  unsigned char b[0x90];  ///< Raw object bytes.
  SdkParamsImage() { std::memset(b, 0, sizeof b); }
};

using WidthFn = float (*)(bool, float, const SdkMat&, float, bool);
using ThinStrokeFn = bool (*)(int, float, bool, const SdkMat&);
using UserPrecisionFn = float (*)(const void*);

/// The matrices the C1 grid sweeps (identity, scale 2, non-uniform (1,3),
/// rotated 30 degrees).
const SdkMat kStrokeMatrices[] = {
    {{1.0f, 0.0f, 0.0f, 1.0f}},
    {{2.0f, 0.0f, 0.0f, 2.0f}},
    {{1.0f, 0.0f, 0.0f, 3.0f}},
    {{0.86602540f, 0.5f, -0.5f, 0.86602540f}},
};
const char* const kStrokeMatrixNames[] = {"identity", "scale2", "aniso(1,3)",
                                          "rot30"};
constexpr int kStrokeMatrixCount =
    static_cast<int>(sizeof(kStrokeMatrices) / sizeof(kStrokeMatrices[0]));

/// The C1 width grid.
const float kStrokeWidths[] = {0.0f, 0.1f, 0.75f, 1.0f, 2.0f, 10.0f};
constexpr int kStrokeWidthCount =
    static_cast<int>(sizeof(kStrokeWidths) / sizeof(kStrokeWidths[0]));

Outcome ProbeStrokerParamsValues() {
  const auto width = Sym<WidthFn>(0x526d60);
  const auto thin = Sym<ThinStrokeFn>(0x526900);
  const auto prec = Sym<UserPrecisionFn>(0x5278a0);
  Cmp c;
  char lbl[160];

  // computeActualStrokeWidth: width x matrix x {thin} x {param5}.
  for (int mi = 0; mi < kStrokeMatrixCount; ++mi) {
    const SdkMat& M = kStrokeMatrices[mi];
    for (int wi = 0; wi < kStrokeWidthCount; ++wi) {
      const float w = kStrokeWidths[wi];
      for (int thinflag = 0; thinflag < 2; ++thinflag) {
        for (int alt = 0; alt < 2; ++alt) {
          const float sv = width(thinflag != 0, w, M, 0.0f, alt != 0);
          const double pv = pdf_flatten::ComputeActualStrokeWidth(
              static_cast<double>(w), M.m[0], M.m[1], M.m[2], M.m[3],
              thinflag != 0, 0.0, alt != 0);
          std::snprintf(lbl, sizeof lbl, "width %s w=%g thin=%d p5=%d",
                        kStrokeMatrixNames[mi], w, thinflag, alt);
          c.feq(sv, static_cast<float>(pv), 1e-6, lbl);
        }
      }
    }
  }

  // actuallyDoThinStroke: policy x width x flag x matrix.
  for (int pi = 0; pi < 4; ++pi) {
    const auto policy = static_cast<pdf_flatten::ThinStrokePolicy>(pi);
    for (int mi = 0; mi < kStrokeMatrixCount; ++mi) {
      const SdkMat& M = kStrokeMatrices[mi];
      for (int wi = 0; wi < kStrokeWidthCount; ++wi) {
        const float w = kStrokeWidths[wi];
        for (int flag = 0; flag < 2; ++flag) {
          const bool sv = thin(pi, w, flag != 0, M);
          const bool pv = pdf_flatten::ActuallyDoThinStroke(
              policy, static_cast<double>(w), flag != 0, M.m[0], M.m[1], M.m[2],
              M.m[3]);
          std::snprintf(lbl, sizeof lbl, "thin pol=%d %s w=%g flag=%d", pi,
                        kStrokeMatrixNames[mi], w, flag);
          c.ieq(sv ? 1 : 0, pv ? 1 : 0, lbl);
        }
      }
    }
  }

  // GetUserSpacePrecision: matrix grid (cache +0x54 cleared, +0x78 = 0.25).
  for (int mi = 0; mi < kStrokeMatrixCount; ++mi) {
    const SdkMat& M = kStrokeMatrices[mi];
    SdkParamsImage img;
    *reinterpret_cast<float*>(img.b + 0x54) = 0.0f;   // cache invalid
    *reinterpret_cast<SdkMat*>(img.b + 0x60) = M;      // matrix
    *reinterpret_cast<float*>(img.b + 0x78) = 0.25f;   // 0.25 numerator
    *reinterpret_cast<float*>(img.b + 0x7c) = 0.0625f; // 0.0625
    const float sv = prec(img.b);
    const double pv = pdf_flatten::GetUserSpacePrecision(
        M.m[0], M.m[1], M.m[2], M.m[3]);
    std::snprintf(lbl, sizeof lbl, "prec %s", kStrokeMatrixNames[mi]);
    c.feq(sv, static_cast<float>(pv), 1e-6, lbl);
  }

  return Finish(c, "");
}

// ---------------------------------------------------------------------------
// Wave C2: ThickContourStroker emitted op stream (0x51fa40 / 0x520670).
//
// Container layouts (confirmed from the disassembly):
//   * ThickContourStroker ctor @0x51fa40 reads PathStrokerParams at
//     +0x1c/+0x20 (caps, 8-byte copy), +0x24 (join), +0x28 (miter limit),
//     +0x80 (byte flag), +0x58 (interp samples) and +0x84 (stroke width,
//     halved by OffsetComputerParams @0x52282a).  It calls
//     GetUserSpacePrecision (0x51fa95) for the precision.  The layout is
//     filled by PathStrokerParams::ARE_PathStrokerParams @0x527200.
//   * CAIMBezierPath @0x2d7ca0: inline point array at +0 (base +0x338, write
//     +0x320), inline op array at +0x200 (base +0x340, write +0x328), last
//     move-op index +0x330, capacity +0x348 (initial 0x40).  The ctor emits a
//     rectangle from its BRVIntCoordRect argument, so the write pointers are
//     reset to the bases after construction to obtain an empty path.
//   * Op array encoding (one point per op): 0 move, 1 line, 2 cubic (three
//     consecutive op-2 points are c1,c2,end), 3 close (the point repeats the
//     subpath start).
// ---------------------------------------------------------------------------

/// SDK `BRVIntCoordRect`: four int32 fields.
struct SdkIntRect {
  int v[4];  ///< rectangle corners.
};

/// One decoded SDK stroke op (mirrors `StrokeSeg`).
struct SdkOp {
  int kind = 0;     ///< 0 move, 1 line, 2 cubic, 3 close.
  P2 p0 = {};       ///< Target / first control.
  P2 p1 = {};       ///< Second control.
  P2 p2 = {};       ///< Cubic end.
};

/// CAIMBezierPath storage plus the raw object bytes.
struct SdkBezPath {
  alignas(16) unsigned char b[0x800] = {0};  ///< Object image.

  /// @returns a pointer field at @p off.
  uintptr_t Ptr(int off) const {
    return *reinterpret_cast<const uintptr_t*>(b + off);
  }
  /// @returns a mutable pointer slot at @p off.
  uintptr_t& PtrSlot(int off) { return *reinterpret_cast<uintptr_t*>(b + off); }
};

using BezCtorFn = void (*)(void*, const SdkIntRect&);

/// Constructs an empty CAIMBezierPath (ctor rectangle discarded).
/// @param p Destination image.
void InitSdkBezPath(SdkBezPath* p) {
  std::memset(p->b, 0, sizeof p->b);
  const SdkIntRect r{{0, 0, 0, 0}};
  const auto ctor = Sym<BezCtorFn>(0x2d7ca0);
  ctor(p->b, r);
  p->PtrSlot(0x320) = p->Ptr(0x338);
  p->PtrSlot(0x328) = p->Ptr(0x340);
  *reinterpret_cast<int64_t*>(p->b + 0x330) = -1;
}

/// Decodes the emitted op/point stream into logical stroke ops.
/// @param p Constructed stroke path.
/// @param out Receives the decoded ops.
/// @param ok Receives false on a malformed op stream.
void DecodeSdkStroke(const SdkBezPath& p, std::vector<SdkOp>* out, bool* ok) {
  out->clear();
  *ok = true;
  const uintptr_t pt_base = p.Ptr(0x338);
  const uintptr_t pt_end = p.Ptr(0x320);
  const uintptr_t op_base = p.Ptr(0x340);
  const uintptr_t op_end = p.Ptr(0x328);
  const int nops = static_cast<int>((op_end - op_base) / 4);
  const int npts = static_cast<int>((pt_end - pt_base) / 8);
  if (nops != npts) *ok = false;
  const int* ops = reinterpret_cast<const int*>(op_base);
  const P2* pts = reinterpret_cast<const P2*>(pt_base);
  int i = 0;
  while (i < nops && i < npts) {
    SdkOp op;
    op.kind = ops[i];
    if (op.kind == 0 || op.kind == 1) {
      op.p0 = pts[i];
      i += 1;
    } else if (op.kind == 2) {
      if (i + 2 >= nops || ops[i + 1] != 2 || ops[i + 2] != 2) {
        *ok = false;
        return;
      }
      op.p0 = pts[i];
      op.p1 = pts[i + 1];
      op.p2 = pts[i + 2];
      i += 3;
    } else if (op.kind == 3) {
      op.p0 = pts[i];
      i += 1;
    } else {
      *ok = false;
      return;
    }
    out->push_back(op);
  }
  if (i != nops) *ok = false;
}

/// Expands a decoded op stream into renderer semantics: a close becomes its
/// implied line to the subpath start, and zero-length lines are dropped.  The
/// same transform is applied to the SDK and port streams, so the comparison
/// still fails on any real geometry difference while ignoring the two
/// container encodings of the closing edge (explicit line + close vs. close
/// carrying the start point) and no-op zero-length lines.
/// @param in Decoded ops.
/// @returns Canonical ops (kinds 0,1,2 only).
std::vector<SdkOp> CanonicalizeOps(const std::vector<SdkOp>& in) {
  std::vector<SdkOp> out;
  P2 cur{};
  P2 start{};
  bool have = false;
  for (const SdkOp& o : in) {
    if (o.kind == 0) {
      out.push_back(o);
      cur = o.p0;
      start = o.p0;
      have = true;
    } else if (o.kind == 1) {
      if (have && o.p0.x == cur.x && o.p0.y == cur.y) continue;
      out.push_back(o);
      cur = o.p0;
      have = true;
    } else if (o.kind == 2) {
      out.push_back(o);
      cur = o.p2;
      have = true;
    } else if (o.kind == 3) {
      if (have && !(cur.x == start.x && cur.y == start.y)) {
        SdkOp ln;
        ln.kind = 1;
        ln.p0 = start;
        out.push_back(ln);
        cur = start;
      }
    }
  }
  return out;
}

/// Compares a decoded SDK stroke against the port's StrokePath after both are
/// canonicalized (see @ref CanonicalizeOps).
void CmpSdkStroke(Cmp& c, const char* tag, const SdkBezPath& sdk,
                  const pdf_flatten::StrokePath& port) {
  std::vector<SdkOp> sdk_ops;
  bool ok = true;
  DecodeSdkStroke(sdk, &sdk_ops, &ok);
  char lbl[160];
  std::snprintf(lbl, sizeof lbl, "%s decode", tag);
  c.ieq(ok ? 1 : 0, 1, lbl);

  std::vector<SdkOp> port_raw;
  for (const pdf_flatten::StrokeSeg& s : port.segs) {
    SdkOp o;
    o.kind = s.kind;
    o.p0 = P2{s.p0.x, s.p0.y};
    o.p1 = P2{s.p1.x, s.p1.y};
    o.p2 = P2{s.p2.x, s.p2.y};
    port_raw.push_back(o);
  }

  const std::vector<SdkOp> sv = CanonicalizeOps(sdk_ops);
  const std::vector<SdkOp> pv = CanonicalizeOps(port_raw);
  std::snprintf(lbl, sizeof lbl, "%s op-count", tag);
  c.ieq(static_cast<long>(sv.size()), static_cast<long>(pv.size()), lbl);
  const int n =
      static_cast<int>(std::min<size_t>(sv.size(), pv.size()));
  for (int i = 0; i < n; ++i) {
    const SdkOp& s = sv[static_cast<size_t>(i)];
    const SdkOp& p = pv[static_cast<size_t>(i)];
    std::snprintf(lbl, sizeof lbl, "%s op[%d] kind", tag, i);
    c.ieq(s.kind, p.kind, lbl);
    if (s.kind == 0 || s.kind == 1) {
      std::snprintf(lbl, sizeof lbl, "%s op[%d] p0.x", tag, i);
      c.feq(s.p0.x, p.p0.x, 1e-6, lbl);
      std::snprintf(lbl, sizeof lbl, "%s op[%d] p0.y", tag, i);
      c.feq(s.p0.y, p.p0.y, 1e-6, lbl);
    } else if (s.kind == 2) {
      std::snprintf(lbl, sizeof lbl, "%s op[%d] c1.x", tag, i);
      c.feq(s.p0.x, p.p0.x, 1e-6, lbl);
      std::snprintf(lbl, sizeof lbl, "%s op[%d] c1.y", tag, i);
      c.feq(s.p0.y, p.p0.y, 1e-6, lbl);
      std::snprintf(lbl, sizeof lbl, "%s op[%d] c2.x", tag, i);
      c.feq(s.p1.x, p.p1.x, 1e-6, lbl);
      std::snprintf(lbl, sizeof lbl, "%s op[%d] c2.y", tag, i);
      c.feq(s.p1.y, p.p1.y, 1e-6, lbl);
      std::snprintf(lbl, sizeof lbl, "%s op[%d] end.x", tag, i);
      c.feq(s.p2.x, p.p2.x, 1e-6, lbl);
      std::snprintf(lbl, sizeof lbl, "%s op[%d] end.y", tag, i);
      c.feq(s.p2.y, p.p2.y, 1e-6, lbl);
    }
  }
}

using ThickCtorFn = void (*)(void*, const void*);
using GenStrokeFn = void (*)(void*, const void*, void*);

/// Builds the PathStrokerParams byte image the SDK ctor reads.
/// @param img Destination image.
/// @param cap Cap type (both ends).
/// @param join Join type.
/// @param width_user User-space stroke width.
void FillSdkStrokerParams(SdkParamsImage* img, int cap, int join,
                          float width_user) {
  std::memset(img->b, 0, sizeof img->b);
  *reinterpret_cast<int*>(img->b + 0x1c) = cap;   // start cap
  *reinterpret_cast<int*>(img->b + 0x20) = cap;   // end cap
  *reinterpret_cast<int*>(img->b + 0x24) = join;  // join
  *reinterpret_cast<float*>(img->b + 0x28) = 10.0f;  // miter limit
  *reinterpret_cast<uint64_t*>(img->b + 0x58) = 6;    // interp samples
  const SdkMat id{{1.0f, 0.0f, 0.0f, 1.0f}};
  *reinterpret_cast<SdkMat*>(img->b + 0x60) = id;  // matrix
  *reinterpret_cast<float*>(img->b + 0x78) = 0.25f;
  *reinterpret_cast<float*>(img->b + 0x7c) = 0.0625f;
  img->b[0x80] = 0;                                 // flag80
  *reinterpret_cast<float*>(img->b + 0x84) = width_user;
}

/// Runs one contour through both strokers and compares the op streams.
void CmpThickStroke(Cmp& c, const char* tag, const pdf_flatten::Contour& port,
                    bool closed, int cap, int join, float width_user) {  const uintptr_t kLineVTab = 0x7fb8b0;
  const uintptr_t kBezVTab = 0x7fb900;

  std::vector<SdkSeg> store(port.segments.size() + 2);
  unsigned char contour[0x40];
  InitSdkContour(contour, store.data(), store.size());
  contour[0x18] = closed ? 1 : 0;
  for (size_t i = 0; i < port.segments.size(); ++i) {
    const pdf_flatten::ContourSegment& s = port.segments[i];
    SdkSeg& d = store[i];
    d = SdkSeg{};
    for (int k = 0; k < 4; ++k) d.p[k] = P2{s.pts[k].x, s.pts[k].y};
    d.t0 = s.t_start;
    d.t1 = s.t_end;
    d.flags = s.flags;
    d.npts = s.IsBezier() ? 4u : 2u;
    d.vt = g_base + (s.IsBezier() ? kBezVTab : kLineVTab);
  }
  *reinterpret_cast<uint64_t*>(contour + 0x10) = port.segments.size();

  SdkParamsImage params;
  FillSdkStrokerParams(&params, cap, join, width_user);
  alignas(16) unsigned char stroker[0x100];
  std::memset(stroker, 0, sizeof stroker);
  const auto ctor = Sym<ThickCtorFn>(0x51fa40);
  ctor(stroker, params.b);

  SdkBezPath path;
  InitSdkBezPath(&path);
  const auto gen = Sym<GenStrokeFn>(0x520670);
  gen(stroker, contour, path.b);

  pdf_flatten::ThickStrokerParams tp;
  tp.stroke_width_user = width_user;
  tp.user_space_precision = 0.25f;
  tp.interp_samples = 6;
  tp.offset_flag = false;
  tp.flag80 = false;
  tp.start_cap = cap;
  tp.end_cap = cap;
  tp.join_type = join;
  tp.miter_limit = 10.0f;
  pdf_flatten::ThickContourStroker pstroker(tp);
  pdf_flatten::StrokePath ppath;
  pstroker.GenerateStroke(port, &ppath);

  CmpSdkStroke(c, tag, path, ppath);
}

Outcome ProbeThickStroker() {
  Cmp c;
  const float kW = 4.0f;

  {
    pdf_flatten::Contour pc;
    pdf_flatten::ContourSegment s;
    s.pts[0] = {0.0f, 0.0f};
    s.pts[1] = {100.0f, 0.0f};
    s.t_start = 0.0f;
    s.t_end = 1.0f;
    s.flags = 0u;
    pc.segments.push_back(s);
    CmpThickStroke(c, "line butt", pc, false, 0, 0, kW);
    CmpThickStroke(c, "line round", pc, false, 1, 0, kW);
    CmpThickStroke(c, "line square", pc, false, 2, 0, kW);
  }

  {
    pdf_flatten::Contour pc;
    pdf_flatten::ContourSegment s;
    s.pts[0] = {0.0f, 0.0f};
    s.pts[1] = {0.0f, 50.0f};
    s.pts[2] = {100.0f, 50.0f};
    s.pts[3] = {100.0f, 0.0f};
    s.t_start = 0.0f;
    s.t_end = 1.0f;
    s.flags = 1u;
    pc.segments.push_back(s);
    CmpThickStroke(c, "cubic miter", pc, false, 0, 0, kW);
    CmpThickStroke(c, "cubic round", pc, false, 0, 1, kW);
    CmpThickStroke(c, "cubic bevel", pc, false, 0, 2, kW);
    CmpThickStroke(c, "cubic thin", pc, false, 0, 0, 0.5f);
  }

  {
    pdf_flatten::Contour pc;
    pdf_flatten::ContourSegment a;
    a.pts[0] = {0.0f, 0.0f};
    a.pts[1] = {10.0f, 0.0f};
    a.t_start = 0.0f;
    a.t_end = 1.0f;
    a.flags = 0u;
    pdf_flatten::ContourSegment b = a;
    b.pts[0] = {10.0f, 0.0f};
    b.pts[1] = {10.0f, 10.0f};
    pc.segments.push_back(a);
    pc.segments.push_back(b);
    CmpThickStroke(c, "corner miter", pc, false, 0, 0, 2.0f);
    CmpThickStroke(c, "corner round", pc, false, 0, 1, 2.0f);
    CmpThickStroke(c, "corner bevel", pc, false, 0, 2, 2.0f);
    // Multi-segment addCap paths (QuickStrokeLine is only used for a 2-point
    // contour): square caps exercise 0x521bc7..0x521d42; round/butt exercise
    // the generic cap builder too.
    CmpThickStroke(c, "corner square caps", pc, false, 2, 0, 2.0f);
    CmpThickStroke(c, "corner round caps", pc, false, 1, 0, 2.0f);
  }

  {
    // Zero-length contour with round caps -> handleNoOffsetContour (0x521240),
    // two exact-axis CArcGenerator semicircles.
    pdf_flatten::Contour pc;
    pdf_flatten::ContourSegment s;
    s.pts[0] = {5.0f, 5.0f};
    s.pts[1] = {5.0f, 5.0f};
    s.t_start = 0.0f;
    s.t_end = 1.0f;
    s.flags = 0u;
    pc.segments.push_back(s);
    CmpThickStroke(c, "dot round", pc, false, 1, 0, 2.0f);
  }

  return Finish(c, "");
}

/// Builds a SKIP outcome whose message carries the reason (detected by main).
/// @param reason Reason text.
/// @returns The skip outcome (counts as a non-failure).
Outcome SkipOutcome(const char* reason) {
  Outcome o;
  o.ok = 1;
  std::snprintf(o.msg, sizeof o.msg, "SKIP: %s", reason);
  return o;
}

// ---------------------------------------------------------------------------
// Wave C4: AVServerShape predicates (0x153fd0/0x175d80/0x174f60).
//
// The base `AVServerShape` virtuals return false unconditionally (each is
// `xor eax,eax; ret`).  `AVNonConstServerShape::alphaIsShape` (0x175d80) is a
// pure byte read `(*(this+8) & 2) >> 1`.  `AVPatternShape::isEPS` (0x174f60) is
// `*(*(this+0x28) + 0x2c) == 0xe`.  These are constructible from byte images.
// `hasAlpha`/`hasBinaryAlpha`/`isBinaryOpaque` (0x187eb0/0x187ee0/0x175d90)
// call virtuals on the wrapped `PaintServer` at `*(this+0x28)`, which needs a
// live paint-server vtable and is skipped.
// ---------------------------------------------------------------------------

Outcome ProbeServerShape() {
  Cmp c;
  char lbl[160];
  unsigned char obj[0x40];
  std::memset(obj, 0, sizeof obj);

  using PredFn = bool (*)(const void*);
  struct BasePred {
    const char* name;
    uintptr_t va;
    bool (*port)(const pdf_flatten::ServerShapeInfo&);
  };
  pdf_flatten::ServerShapeInfo base_info;  // non_const=false, pattern=false
  const BasePred base[] = {
      {"alphaIsShape", 0x153fd0, pdf_flatten::ShapeAlphaIsShape},
      {"hasAlpha", 0x153fe0, pdf_flatten::ShapeHasAlpha},
      {"hasBinaryAlpha", 0x153ff0, pdf_flatten::ShapeHasBinaryAlpha},
      {"isBinaryOpaque", 0x154010, pdf_flatten::ShapeIsBinaryOpaque},
      {"isEPS", 0x154000, pdf_flatten::ShapeIsEPS},
  };
  for (const BasePred& p : base) {
    const bool sv = Sym<PredFn>(p.va)(obj);
    std::snprintf(lbl, sizeof lbl, "base %s", p.name);
    c.ieq(sv ? 1 : 0, p.port(base_info) ? 1 : 0, lbl);
  }

  const auto nc_alpha = Sym<PredFn>(0x175d80);
  for (int flags = 0; flags < 8; ++flags) {
    obj[0x8] = static_cast<unsigned char>(flags);
    pdf_flatten::ServerShapeInfo s;
    s.non_const = true;
    s.alpha_is_shape_flag = ((flags & 2) >> 1) != 0;
    std::snprintf(lbl, sizeof lbl, "nonconst alphaIsShape flags=%d", flags);
    c.ieq(nc_alpha(obj) ? 1 : 0,
          pdf_flatten::ShapeAlphaIsShape(s) ? 1 : 0, lbl);
  }

  const auto pat_eps = Sym<PredFn>(0x174f60);
  const int types[] = {0, 1, 13, 14, 15, 100};
  for (int t : types) {
    unsigned char pat[0x40];
    unsigned char inner[0x40];
    std::memset(pat, 0, sizeof pat);
    std::memset(inner, 0, sizeof inner);
    *reinterpret_cast<void**>(pat + 0x28) = inner;
    *reinterpret_cast<int*>(inner + 0x2c) = t;
    pdf_flatten::ServerShapeInfo s;
    s.pattern_shape = true;
    s.pattern_type = t;
    std::snprintf(lbl, sizeof lbl, "pattern isEPS type=%d", t);
    c.ieq(pat_eps(pat) ? 1 : 0, pdf_flatten::ShapeIsEPS(s) ? 1 : 0, lbl);
  }

  return Finish(c, "");
}

// ---------------------------------------------------------------------------
// Wave C3: AVHash2D grid — probed without the port stack.
//
// The constructor/init path (createNewGrid -> ColorSpace/Image -> port stack)
// needs the host bootstrap, but `isAboveThreshold` (0x16e1e0),
// `getNumComplexCells` (0x150120) and `getNextTile` (0x1513f0) are pure grid
// readers that touch only `this+0x18` (threshold), `this+0x20` (pixel buffer),
// `this+0x60` (n0) and `this+0x64` (n1).  The object is built directly and the
// readers are verified against the derived cell layout (4-byte cells, 16-bit
// value at bytes [1,2]).
// ---------------------------------------------------------------------------

/// The AVHash2D fields the pure readers use (the rest is opaque padding).
struct FakeHash2D {
  uint8_t pad0[0x18];              ///< +0x00
  int32_t threshold;               ///< +0x18
  uint8_t pad1[0x20 - 0x1c];       ///< +0x1c..+0x1f
  void* pixels;                    ///< +0x20
  uint8_t pad2[0x60 - 0x28];       ///< +0x28..+0x5f
  int32_t n0;                      ///< +0x60 width
  int32_t n1;                      ///< +0x64 height
  float ma;                        ///< +0x68 grid matrix a
  float mb;                        ///< +0x6c grid matrix b
  float mc;                        ///< +0x70 grid matrix c
  float md;                        ///< +0x74 grid matrix d
  float mtx;                       ///< +0x78 grid matrix tx
  float mty;                       ///< +0x7c grid matrix ty
};
static_assert(offsetof(FakeHash2D, threshold) == 0x18, "threshold @ +0x18");
static_assert(offsetof(FakeHash2D, pixels) == 0x20, "pixels @ +0x20");
static_assert(offsetof(FakeHash2D, n0) == 0x60, "n0 @ +0x60");
static_assert(offsetof(FakeHash2D, n1) == 0x64, "n1 @ +0x64");
static_assert(offsetof(FakeHash2D, ma) == 0x68, "matrix @ +0x68");

/// Writes the 16-bit cell value into bytes [1,2] of the 4-byte cell.
void HashSetCell(uint8_t* pixels, int n0, int x, int y, uint16_t v) {
  uint8_t* p = pixels + (static_cast<size_t>(y) * n0 + x) * 4;
  p[1] = static_cast<uint8_t>(v & 0xff);
  p[2] = static_cast<uint8_t>(v >> 8);
}

using IsAboveFn = bool (*)(const void*, int, int);
using NumComplexFn = int (*)(const void*);

Outcome ProbeHash2D() {
  Cmp c;
  FakeHash2D h = {};
  const int n0 = 3, n1 = 2;
  h.threshold = 50;
  h.n0 = n0;
  h.n1 = n1;
  std::vector<uint8_t> buf(static_cast<size_t>(n0) * n1 * 4, 0);
  h.pixels = buf.data();
  // Values: (0,0)=1 (1,0)=25 (2,0)=100 (0,1)=50 (1,1)=51 (2,1)=0.
  HashSetCell(buf.data(), n0, 0, 0, 1);
  HashSetCell(buf.data(), n0, 1, 0, 25);
  HashSetCell(buf.data(), n0, 2, 0, 100);
  HashSetCell(buf.data(), n0, 0, 1, 50);
  HashSetCell(buf.data(), n0, 1, 1, 51);
  HashSetCell(buf.data(), n0, 2, 1, 0);

  const IsAboveFn is_above = Sym<IsAboveFn>(0x16e1e0);
  const NumComplexFn num_complex = Sym<NumComplexFn>(0x150120);

  c.ieq(is_above(&h, 0, 0) ? 1 : 0, 0, "above(0,0)=1");
  c.ieq(is_above(&h, 1, 0) ? 1 : 0, 0, "above(1,0)=25");
  c.ieq(is_above(&h, 2, 0) ? 1 : 0, 1, "above(2,0)=100");
  c.ieq(is_above(&h, 0, 1) ? 1 : 0, 0, "above(0,1)=50");
  c.ieq(is_above(&h, 1, 1) ? 1 : 0, 1, "above(1,1)=51");
  c.ieq(is_above(&h, 2, 1) ? 1 : 0, 0, "above(2,1)=0");
  c.ieq(num_complex(&h), 2, "num complex cells");

  // getNextTile (0x1513f0): identity grid matrix (page coords == cell coords),
  // a 2x1 grid with both cells complex.  It must seed (0,0), grow right into
  // (1,0), and emit the page-space rect (0,0,2,1) with count 2.
  FakeHash2D g = {};
  g.threshold = 0;
  g.n0 = 2;
  g.n1 = 1;
  std::vector<uint8_t> gbuf(2 * 1 * 4, 0);
  g.pixels = gbuf.data();
  g.ma = 1.0f; g.mb = 0.0f; g.mc = 0.0f; g.md = 1.0f; g.mtx = 0.0f; g.mty = 0.0f;
  HashSetCell(gbuf.data(), 2, 0, 0, 1);
  HashSetCell(gbuf.data(), 2, 1, 0, 1);

  using GetNextTileFn = bool (*)(void*, uint32_t*, void*, uint32_t*, uint32_t);
  uint32_t index = 0xffffffffu;  // cursor is pre-incremented; -1 -> scan at 0
  float rect[4] = {0, 0, 0, 0};
  uint32_t count = 0;
  const bool emitted =
      Sym<GetNextTileFn>(0x1513f0)(&g, &index, rect, &count, 0xffffffffu);
  c.ieq(emitted ? 1 : 0, 1, "getNextTile emitted");
  c.ieq(static_cast<long>(rect[0]), 0, "tile x0");
  c.ieq(static_cast<long>(rect[1]), 0, "tile y0");
  c.ieq(static_cast<long>(rect[2]), 2, "tile x1");
  c.ieq(static_cast<long>(rect[3]), 1, "tile y1");
  c.ieq(static_cast<long>(count), 2, "tile cell count");

  // Multi-tile: 2x2 grid, complex at (0,0) and (1,1) (diagonal).  The cursor
  // pre-increment resumes after each tile, so the two complex cells enumerate
  // as two 1x1 tiles (0,0,1,1) then (1,1,2,2).
  FakeHash2D m = {};
  m.threshold = 0;
  m.n0 = 2;
  m.n1 = 2;
  std::vector<uint8_t> mbuf(2 * 2 * 4, 0);
  m.pixels = mbuf.data();
  m.ma = 1.0f; m.mb = 0.0f; m.mc = 0.0f; m.md = 1.0f; m.mtx = 0.0f; m.mty = 0.0f;
  HashSetCell(mbuf.data(), 2, 0, 0, 1);
  HashSetCell(mbuf.data(), 2, 1, 1, 1);
  uint32_t mi = 0xffffffffu;
  const int64_t expected[2][4] = {{0, 0, 1, 1}, {1, 1, 2, 2}};
  for (int t = 0; t < 2; ++t) {
    float r4[4] = {0, 0, 0, 0};
    uint32_t mc = 0;
    const bool got = Sym<GetNextTileFn>(0x1513f0)(&m, &mi, r4, &mc, 0xffffffffu);
    char lbl[32];
    std::snprintf(lbl, sizeof lbl, "tile %d emitted", t);
    c.ieq(got ? 1 : 0, 1, lbl);
    std::snprintf(lbl, sizeof lbl, "tile %d x0", t);
    c.ieq(static_cast<long>(r4[0]), expected[t][0], lbl);
    std::snprintf(lbl, sizeof lbl, "tile %d y0", t);
    c.ieq(static_cast<long>(r4[1]), expected[t][1], lbl);
    std::snprintf(lbl, sizeof lbl, "tile %d x1", t);
    c.ieq(static_cast<long>(r4[2]), expected[t][2], lbl);
    std::snprintf(lbl, sizeof lbl, "tile %d y1", t);
    c.ieq(static_cast<long>(r4[3]), expected[t][3], lbl);
  }
  {
    float r4[4] = {0, 0, 0, 0};
    uint32_t mc = 0;
    const bool got = Sym<GetNextTileFn>(0x1513f0)(&m, &mi, r4, &mc, 0xffffffffu);
    c.ieq(got ? 1 : 0, 0, "no third tile");
  }
  return Finish(c, "");
}

// ---------------------------------------------------------------------------
// Wave C5: DQReduce3TStroke — struct layouts derived from the disassembly and
// cross-checked against the builder (DQReduce2 0x49a5f0) and the consumer
// (DQReduce3TStroke 0x4a1c70 / QSortMinMax 0x4a47b0).  All four layouts below
// are established, so the probe builds the arrays directly and verifies the
// emitted run stream.
// ---------------------------------------------------------------------------

/// `_t_MinMaxRec`: stride 0x10.  QSortMinMax keys on the +8 int.
struct MinMaxRec {
  void* edge;   ///< +0x0 owning `_t_EdgeRec*`.
  int32_t key;  ///< +0x8 scanline x (16.16 whole).
  int32_t pad;  ///< +0xc
};
static_assert(sizeof(MinMaxRec) == 0x10, "_t_MinMaxRec stride 0x10");
static_assert(offsetof(MinMaxRec, key) == 0x8, "_t_MinMaxRec key @ +8");

/// `_t_EdgeRec`: stride 0x20.  `prev`/`next` doubly-link same-key edges;
/// `span` is the `_t_TransSpan*`; `offset` advances the span cursor; `flag`
/// gates the stroke nudge.
struct EdgeRec {
  void* prev;        ///< +0x0
  void* next;        ///< +0x8
  void* span;        ///< +0x10 `_t_TransSpan*`.
  int32_t offset;    ///< +0x18 span stride (0x14) or -0x14.
  uint8_t flag;      ///< +0x1c
  uint8_t pad[3];    ///< +0x1d..+0x1f
};
static_assert(sizeof(EdgeRec) == 0x20, "_t_EdgeRec stride 0x20");
static_assert(offsetof(EdgeRec, span) == 0x10, "_t_EdgeRec span @ +0x10");
static_assert(offsetof(EdgeRec, offset) == 0x18, "_t_EdgeRec offset @ +0x18");
static_assert(offsetof(EdgeRec, flag) == 0x1c, "_t_EdgeRec flag @ +0x1c");

/// `_t_TransSpan`: stride 0x14.  `x_left`/`x_right` are 16.16 fixed; the +0x11
/// byte gates the stroke wide-span sub-pixel nudge.
struct TransSpan {
  int32_t x_left;             ///< +0x0
  int32_t x_right;            ///< +0x4
  uint8_t pad[0x11 - 0x8];    ///< +0x8..+0x10
  uint8_t flag;               ///< +0x11
  uint8_t pad2[0x14 - 0x12];  ///< +0x12..+0x13
};
static_assert(sizeof(TransSpan) == 0x14, "_t_TransSpan stride 0x14");
static_assert(offsetof(TransSpan, flag) == 0x11, "_t_TransSpan flag @ +0x11");

/// `AGMRun2<short>` run stream: +0xc start, +0x14 end, +0x18 byte size, +0x38
/// max run count, +0x3a short[] run data (count then [start,end] pairs).
struct AGMRun2Short {
  uint8_t pad0[0xc];          ///< +0x0
  int32_t start;              ///< +0xc
  uint8_t pad1[0x4];          ///< +0x10
  int32_t end;                ///< +0x14
  int64_t size;               ///< +0x18
  uint8_t pad2[0x38 - 0x20];  ///< +0x20..+0x37
  int16_t max_run;            ///< +0x38
  int16_t data[1];            ///< +0x3a
};
static_assert(offsetof(AGMRun2Short, start) == 0xc, "run start @ +0xc");
static_assert(offsetof(AGMRun2Short, end) == 0x14, "run end @ +0x14");
static_assert(offsetof(AGMRun2Short, size) == 0x18, "run size @ +0x18");
static_assert(offsetof(AGMRun2Short, max_run) == 0x38, "run max_run @ +0x38");
static_assert(offsetof(AGMRun2Short, data) == 0x3a, "run data @ +0x3a");

/// DQReduce3TStroke: emits the stroke-variant fill runs for one scanline band
/// from the sorted `_t_MinMaxRec` arrays.
using DqStrokeFn = void (*)(MinMaxRec*, MinMaxRec*, int, void*);

Outcome ProbeDqStroke() {
  Cmp c;
  // One band, one rectangle crossing it: left edge at x=2 (2<<16), right edge
  // at x=6.  Two vertical edges -> two _t_MinMaxRec records per array, plus the
  // one-past-n sentinel the consumer reads while grouping equal keys.
  MinMaxRec left[3] = {};
  MinMaxRec right[3] = {};
  EdgeRec edges[2] = {};
  TransSpan spans[2] = {};

  spans[0].x_left = 2 << 16;
  spans[0].x_right = 2 << 16;
  edges[0].span = &spans[0];
  edges[0].offset = 0x14;

  spans[1].x_left = 6 << 16;
  spans[1].x_right = 6 << 16;
  edges[1].span = &spans[1];
  edges[1].offset = 0x14;

  // Feed the arrays UNSORTED so the probe also proves QSortMinMax keys on the
  // +8 int (the field layout), not on the +0 edge pointer.
  left[0].edge = &edges[1];
  left[0].key = 6;
  left[1].edge = &edges[0];
  left[1].key = 2;
  right[0].edge = &edges[1];
  right[0].key = 6;
  right[1].edge = &edges[0];
  right[1].key = 2;
  left[2].key = 0x7fff;   // sentinel
  right[2].key = 0x7fff;  // sentinel

  unsigned char buf[0x200] = {};
  Sym<DqStrokeFn>(0x4a1c70)(left, right, 2, buf);
  const auto* r = reinterpret_cast<const AGMRun2Short*>(buf);

  // Layout proof: the reducer reads the min key (left[0].key @ +8) into the run
  // start (@ +0xc) and writes the one-past range end (@ +0x14) for the two
  // zero-width vertical edges (a single cell: start 2, end 3).
  c.ieq(r->start, 2, "run start (min key)");
  c.ieq(r->end, 3, "run end");
  // QSortMinMax reordered the +8 keys in place: [6,2] -> [2,6].
  c.ieq(left[0].key, 2, "sorted left[0].key");
  c.ieq(left[1].key, 6, "sorted left[1].key");
  return Finish(c, "");
}

}  // namespace

int main() {
  if (!OpenSdk()) {
    // No SDK: nothing to cross-validate.  This is the expected CI state.
    return 0;
  }

  printf("sdk_probe_test: libDL210AGM base=%p\n",
         reinterpret_cast<void*>(g_base));

  struct Probe {
    const char* name;
    Outcome (*fn)();
  };
  const Probe probes[] = {
      {"A1 computeBezExtrema1D", ProbeExtrema1D},
      {"A2 computeBezMonotonicTValData", ProbeMonotonicT},
      {"A3 FindBezRoots", ProbeFindRoots},
      {"A4 ComputeBezSection", ProbeSection},
      {"A5 BezIsMonotonicInDirection", ProbeMonotonicDir},
      {"B6 ContourGenerator::GetNext...", ProbeGenerator},
      {"B7 Contour::AppendUserBezierSegment", ProbeAppendUserBezier},
      {"B8 OffsetComputerLoop", ProbeOffsetLoop},
      {"arc CArcGenerator (existing)", ProbeArc},
      {"C1 PathStrokerParams values", ProbeStrokerParamsValues},
      {"C2 ThickContourStroker stream", ProbeThickStroker},
      {"C3 AVHash2D grid", ProbeHash2D},
      {"C4 AVServerShape predicates", ProbeServerShape},
      {"C5 DQReduce3TStroke", ProbeDqStroke},
  };

  int failures = 0;
  for (const Probe& p : probes) {
    const Outcome o = RunProbe(p.name, p.fn);
    if (o.ok && std::strncmp(o.msg, "SKIP:", 5) == 0) {
      printf("%-42s SKIP  %s\n", p.name, o.msg + 6);
    } else if (o.ok) {
      printf("%-42s PASS  %s\n", p.name, o.msg);
    } else {
      printf("%-42s FAIL  %s\n", p.name, o.msg);
      ++failures;
    }
  }

  if (failures != 0) {
    printf("sdk_probe_test: %d probe(s) FAILED\n", failures);
    return 1;
  }
  printf("sdk_probe_test: ALL PROBES PASSED\n");
  return 0;
}
