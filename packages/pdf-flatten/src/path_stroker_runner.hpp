// AGM `PathStroker` entry points (constructor 0x527a70, `downsizeAndStroke`
// 0x527e00) and the full stroke pipeline that wires the already-ported
// `ThickContourStroker`, `DashContourStroker`, `ContourGenerator` and the
// `PathStrokerParams` width/thin rules together.
//
// Faithful port from libDL210AGM.so.21.0.0.1 (callas PDF Engine 17.1.692).
// `objdump`/`nm` addresses equal the file virtual addresses (no 0x100000 bias —
// that bias applies only to Ghidra/REA).
//
// Dispatch (PathStroker::PathStroker 0x527a70):
//   1. `ActuallyDoThinStroke` is evaluated by the caller (`ARE_PathStrokerParams`
//      0x527200) and stored at +0x81; `ComputeActualStrokeWidth` stores the
//      device-snapped user width at +0x84.
//   2. thin (+0x81 == 1) and no dash array (+0x38 == 0): the binary leaves the
//      `CStrokePath` empty and sets its "thin" flag (+0x358); the caller's
//      raster loop then draws the zero-width centreline as one device pixel
//      (`ThinContourStroker::GenerateStroke` 0x51fa30 just plays the contour).
//   3. `width (+0x84) > 64.0` (@0x6407c8): `downsizeAndStroke` (0x527e00)
//      divides every coordinate, the dash array, the phase and the clip by the
//      width (`ScaledDownStrokerParams` 0x527480), strokes at width 1, then
//      multiplies the emitted outline back up (`CStrokePath::AppendScaledPoints`
//      0x528080).
//   4. Count == 2, types == {moveTo, lineTo}, no dash and equal caps:
//      `ThickContourStroker::QuickStrokeLine` (0x5209e0).
//   5. otherwise a `ContourGenerator` (0x51d310/0x51d590) feeds each contour to
//      a `DashContourStroker` (0x51f080) whose underlying stroker is the thick
//      `GenerateStroke` (0x520670) — or, in the binary, the thin
//      `ThinContourStroker` when +0x81 != 0.

#ifndef PDF_FLATTEN_PATH_STROKER_RUNNER_HPP_
#define PDF_FLATTEN_PATH_STROKER_RUNNER_HPP_

#include "flatten_core.hpp"
#include "path_stroker.hpp"
#include "stroke.hpp"
#include "thick_stroker.hpp"

#include <cstdint>
#include <vector>

namespace pdf_flatten {

/// Inputs that map one-to-one onto the binary's `PathStrokerParams` layout
/// (`ARE_PathStrokerParams` 0x527200 / `AGM4PathStrokerParams` 0x527370).
///
/// | field            | binary offset | note                                    |
/// | ---------------- | ------------- | --------------------------------------- |
/// | `points`/`types` | +0x08 / +0x10 | +0x00 is the point count                |
/// | `line_width`     | +0x18         | user-space width (pre width-adjust)     |
/// | `start_cap`      | +0x1c         | AIMLineCapType                          |
/// | `end_cap`        | +0x20         | -1 => same as `start_cap`               |
/// | `join`           | +0x24         | 0 miter, 1 round, 2 bevel               |
/// | `miter_limit`    | +0x28         |                                         |
/// | `dash_phase`     | +0x2c         |                                         |
/// | `dash`           | +0x30/+0x38   | count / `float*` array                  |
/// | `has_clip`/`clip`| +0x40 / +0x44 | `clip` is 4 floats (l,b,r,t)            |
/// | `interp_samples` | +0x58         | 0..6 (ARE sets 6)                       |
/// | `matrix`         | +0x60..+0x6c  | BRVCoordMatrix linear part m0,m1,m2,m3  |
/// | `bez_step`       | +0x7c         | Bezier arclen step (ARE sets 0.0625)    |
/// | `flag80`         | +0x80         | byte flag                               |
/// | `thin`           | +0x81         | `ActuallyDoThinStroke` result           |
/// | `width`          | +0x84         | `ComputeActualStrokeWidth` result        |
struct PathStrokerInput {
  std::vector<AimPoint> points;          ///< +0x08 point stream.
  std::vector<uint32_t> types;           ///< +0x10 AIMPointType per command.
  float line_width = 1.0f;               ///< +0x18 user-space width.
  int start_cap = 0;                     ///< +0x1c.
  int end_cap = -1;                      ///< +0x20 (-1 => `start_cap`).
  int join = 0;                          ///< +0x24.
  float miter_limit = 10.0f;             ///< +0x28.
  float dash_phase = 0.0f;               ///< +0x2c.
  std::vector<float> dash;               ///< +0x30/+0x38 (empty = solid).
  bool has_clip = false;                 ///< +0x40.
  float clip[4] = {0, 0, 0, 0};          ///< +0x44 left,bottom,right,top.
  uint64_t interp_samples = 6;           ///< +0x58.
  float matrix[4] = {1, 0, 0, 1};        ///< +0x60..+0x6c m0,m1,m2,m3.
  float bez_step = 0.0625f;              ///< +0x7c.
  bool flag80 = false;                   ///< +0x80.
  /// +0x81: when true the stroke is a thin hairline (see class comment). When
  /// `compute_width` is set this is recomputed from `thin_policy`.
  bool thin = false;
  /// +0x84: actual user width. When `compute_width` is set this is recomputed.
  float width = 1.0f;

  /// When true, `RunPathStroker` performs the `ARE_PathStrokerParams` width
  /// computation before dispatching: `GetUserSpacePrecision` (0x5278a0),
  /// `ActuallyDoThinStroke` (0x526900) and `ComputeActualStrokeWidth`
  /// (0x526d60) overwrite `width` and `thin` from `line_width` + `matrix`.
  bool compute_width = false;
  /// `actuallyDoThinStroke` `flag` argument (ARE: bool58 & !bool68).
  bool thin_flag = false;
  /// `ThinStrokePolicy` fed to `actuallyDoThinStroke`.
  ThinStrokePolicy thin_policy = ThinStrokePolicy::kNever;
  /// `computeActualStrokeWidth` `thin` parameter (StrokeParams stroke-adjust).
  bool stroke_adjust = false;
  /// `computeActualStrokeWidth` precision parameter (call sites pass 0).
  double precision = 0.0;
  /// `computeActualStrokeWidth` `param_5` snapping variant.
  bool alternate_snap = false;
};

/// Result of one `PathStroker` run.
struct PathStrokerResult {
  StrokePath path;             ///< Emitted op stream (0 move, 1 line, 2 cubic, 3 close).
  bool thin = false;           ///< Actual thin-hairline decision (binary +0x358 flag).
  bool downsized = false;      ///< Took the `downsizeAndStroke` path (width > 64).
  float width = 0.0f;          ///< User-space width actually stroked (binary +0x84).
  float user_space_precision = 0.0f;  ///< `GetUserSpacePrecision` (0x5278a0).
};

/// `PathStroker::PathStroker(PathStrokerParams const&)` (0x527a70) plus the
/// `ARE` width/thin computation (0x527200).
///
/// Runs the binary's dispatch and returns the emitted `StrokePath` op stream.
/// For a plain (undashed) thin stroke the stream is empty (the binary sets its
/// thin flag and leaves the outline to the caller); use
/// `PathStrokerOutlineSdkPath` to materialise the one-device-pixel hairline.
///
/// @param in Stroke parameters (see @ref PathStrokerInput).
/// @returns The emitted op stream plus the thin/downsize/width decisions.
/// @throws std::runtime_error on "unreasonable stroke width" (binary
///         `downsizeAndStroke` 0x527e00, FLT_MAX @0x640654).
PathStrokerResult RunPathStroker(const PathStrokerInput& in);

/// Builds a `PathStrokerInput` from the repo's `StrokeStyle` and a linear
/// matrix (BRVCoordMatrix order). Mirrors `ARE_PathStrokerParams` (0x527200):
/// `width = style.width`, caps from `style.cap`/`style.end_cap`, join, miter,
/// dash/phase, the thin policy and the width-computation switches, with
/// `interp_samples = 6` and `bez_step = 0.0625` as the ARE constructor sets.
///
/// @param style Stroke parameters (user space).
/// @param m0,m1,m2,m3 Matrix linear part.
/// @returns A filled input with `compute_width = true`.
PathStrokerInput PathStrokerInputFromStyle(const StrokeStyle& style, float m0,
                                           float m1, float m2, float m3);

/// Builds a `PathStrokerInput` from an SDK path (move/line/cubic/close),
/// preserving subpath closure and converting cubic controls to the AGM
/// `AIMPointType` stream consumed by `ContourGenerator`.
///
/// @param path SDK path in the stroker's coordinate space.
/// @returns An input carrying `points`/`types`; width/caps/join remain at
///          their defaults until the caller fills them.
PathStrokerInput PathStrokerInputFromSdkPath(const SdkPath& path);

/// Converts an emitted `StrokePath` op stream to the repo's `SdkPath`
/// (move/line/cubic/close per subpath) in the same space the stroker ran in.
///
/// @param path Emitted stroke op stream.
/// @returns SDK path; each move-to starts a new subpath.
SdkPath StrokePathToSdkPath(const StrokePath& path);

/// Flattens an emitted `StrokePath` to closed polygons (cubic arcs are
/// flattened with `FlattenCurveSdk` at the squared tolerance `flatness²`).
///
/// @param path           Emitted stroke op stream.
/// @param curve_flatness Linear flattening tolerance for cubic arcs.
/// @returns One point list per move-to subpath.
std::vector<std::vector<Pt>> StrokePathToPolygons(const StrokePath& path,
                                                  float curve_flatness = 0.0625f);

/// Runs the pipeline and returns the outline as an `SdkPath` ready for
/// `grid_heuristic`'s `StrokePath`/`FillPath`.
///
/// For a thin (hairline) stroke the binary leaves the outline empty and the
/// raster loop paints the zero-width centreline as one device pixel; this
/// function materialises that pixel as a thin outline of device width
/// @p hairline_device_width (user width `hairline_device_width / s_max`).
///
/// @param in Stroke parameters.
/// @param hairline_device_width Device-pixel width for the thin hairline.
/// @returns Outline SDK path.
SdkPath PathStrokerOutlineSdkPath(const PathStrokerInput& in,
                                  float hairline_device_width = 1.0f);

}  // namespace pdf_flatten

#endif  // PDF_FLATTEN_PATH_STROKER_RUNNER_HPP_
