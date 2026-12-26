// AGM PathStroker subsystem port — ContourGenerator.
//
// Faithful port of the two AGM `ContourGenerator` entry points (binary file
// virtual addresses 0x51d310 and 0x51d590). The generator walks a source point
// stream (an `AimPoint` array plus a per-point `AIMPointType` array) and turns
// each subpath into a `Contour` of `ContourSegment`s.
//
// The object layout mirrors the binary exactly:
//
//   +0x00  const AimPoint*  base point pointer      (`points_`)
//   +0x08  const uint32_t*  base point-type pointer (`types_`)
//   +0x10  const AimPoint*  one-past-end point      (derived from `count_`)
//   +0x18  const Rect*      optional clip rectangle (`clip_`)
//   +0x20  const AimPoint*  current subpath start   (`subpath_start_`)
//   +0x28  const AimPoint*  previous point          (`last_`)
//
// In this port the three moving pointers are expressed as indices into the
// source array (`index_`, `subpath_start_`, `last_`), with `kNoIndex` standing
// for a null binary pointer.

#ifndef PDF_FLATTEN_CONTOUR_GENERATOR_HPP_
#define PDF_FLATTEN_CONTOUR_GENERATOR_HPP_

#include "path_stroker.hpp"

#include <cstddef>
#include <cstdint>

namespace pdf_flatten {

/// Per-point source command (`AIMPointType`). A `kCurveTo` point is the first
/// cubic control point and consumes the next two points (second control point
/// and end point); a `kClosePath` point is a skipped placeholder — the closing
/// line is drawn back to the current subpath start.
enum class AimPointType : uint32_t {
  kMoveTo = 0,     ///< Starts a subpath at this point.
  kLineTo = 1,     ///< Line from the previous point to this point.
  kCurveTo = 2,    ///< Cubic Bezier spanning this and the next two points.
  kClosePath = 3,  ///< Closes the current subpath back to its start.
};

/// `ContourGenerator` (AGM `ContourGenerator`, 0x51d310 / 0x51d590).
///
/// Walks a source point/type stream and emits one `Contour` per subpath.
class ContourGenerator {
 public:
  /// Sentinel stored in `subpath_start_` / `last_` to mean a null binary
  /// pointer (before any `kMoveTo` has been seen).
  static constexpr std::size_t kNoIndex = static_cast<std::size_t>(-1);

  /// Builds a generator over a source point/type stream.
  ///
  /// @param points Base of the `AimPoint` array (binary `+0x00`).
  /// @param types  Base of the per-point `AIMPointType` array (binary `+0x08`).
  /// @param count  Number of points in the stream (binary `points_end`).
  /// @param clip   Optional clip rectangle (binary `+0x18`), or nullptr.
  ContourGenerator(const AimPoint* points, const uint32_t* types,
                   std::size_t count, const Rect* clip = nullptr);

  /// `ContourGenerator::GetNextConstStrokeWidthContour` (0x51d310): emits the
  /// next subpath into @p out and returns whether anything was emitted.
  ///
  /// The state machine walks the source stream one point at a time:
  ///
  /// * `kMoveTo` records the subpath start and previous point, advances, and —
  ///   if @p out already holds segments — stops (the previous subpath is the
  ///   result).
  /// * `kLineTo` appends a line segment previous→current with flags `6`
  ///   (subject to clip via `Contour::HandleSegmentClipping`).
  /// * `kCurveTo` appends the cubic from the previous point through the next
  ///   three points (see `AppendUserBezierSegment`), then advances three
  ///   points and sets the previous point to the curve end.
  /// * `kClosePath` closes @p out back to the subpath start (`Contour::Close`)
  ///   when a subpath is active and stops once @p out is non-empty; a close
  ///   point with no active subpath is skipped.
  ///
  /// @param out Receives the emitted contour (appended in place).
  /// @returns true when @p out contains at least one segment.
  bool GetNextConstStrokeWidthContour(Contour& out);

  /// `ContourGenerator::GetNextContour` (0x51d590): clears @p out (segments
  /// and closed flag) and then runs `GetNextConstStrokeWidthContour`.
  ///
  /// @param out Receives the emitted contour.
  /// @returns true when @p out contains at least one segment.
  bool GetNextContour(Contour& out);

 private:
  /// Source point array base (binary `+0x00`).
  const AimPoint* points_;

  /// Per-point type array base (binary `+0x08`).
  const uint32_t* types_;

  /// Number of source points (binary `points_end` = base + count * 8).
  std::size_t count_;

  /// Optional clip rectangle (binary `+0x18`), or nullptr.
  const Rect* clip_;

  /// Current point index (binary current point pointer `+0x00`).
  std::size_t index_;

  /// Current subpath start index (binary `+0x20`), or `kNoIndex` when unset.
  std::size_t subpath_start_;

  /// Previous point index (binary `+0x28`), or `kNoIndex` when unset.
  std::size_t last_;
};

}  // namespace pdf_flatten

#endif  // PDF_FLATTEN_CONTOUR_GENERATOR_HPP_
