// AGM PathStroker subsystem port — DashContourStroker.
//
// Faithful float32 port of `DashContourStroker` from
// libDL210AGM.so.21.0.0.1 (callas PDF Engine 17.1.692).  Every function cites
// the binary virtual address; `objdump`/`nm` addresses equal the file virtual
// addresses (no 0x100000 bias — that bias applies only to Ghidra/REA).
//
// `DashContourStroker` walks a dash pattern over a `Contour` by arclength
// (`Contour::ComputeEndForArclen`), splits the contour into dash sub-contours
// (`Contour::AppendContourSubsection`) and re-enters the underlying
// `ThickContourStroker` for each dash piece, so caps are applied per dash end
// exactly as the thick stroker emits them.  When every dash gap is short enough
// to ignore it delegates the whole contour to the stroke for a solid outline.
//
// Object layout (binary size 0x48 used here):
//   +0x08 byte  `threshold_mode` (PathStrokerParams +0x81)
//   +0x0c float `dash_phase`     (PathStrokerParams +0x2c, normalised to [0,sum))
//   +0x10 uint64 `dash_count`    (PathStrokerParams +0x30)
//   +0x18 ptr   `dash_array`     (PathStrokerParams +0x38, `float*`)
//   +0x20 float `bez_step`       (PathStrokerParams +0x7c, Bezier arclen step)
//   +0x28 ptr   underlying `ContourStroker&`
//   +0x30 ptr   optional clip rect (PathStrokerParams +0x44 when +0x40 != 0)
//   +0x38 float line gap threshold
//   +0x3c float Bezier gap threshold
//   +0x40 bool  cached "all internal gaps ignorable"
//
// All arithmetic is float32 in the binary's operand order; the only `double`
// steps are the phase-bounds check (`cvtss2sd`, DBL_EPSILON·16) and the
// Bezier-square threshold (`cvtss2sd` width·0.207 versus precision), which the
// binary performs in double.

#ifndef PDF_FLATTEN_DASH_STROKER_HPP_
#define PDF_FLATTEN_DASH_STROKER_HPP_

#include "path_stroker.hpp"
#include "thick_stroker.hpp"

#include <cstdint>

namespace pdf_flatten {

/// Inputs to `DashContourStroker::DashContourStroker(PathStrokerParams const&,
/// ContourStroker&)` (0x51ea40).  The repo has no `PathStrokerParams`; the
/// fields this stroker reads are carried explicitly with their binary offsets.
///
/// The underlying `ThickContourStroker` is constructed separately by the caller
/// from the same parameters (it owns the caps/join/width); this struct only
/// carries what the dash logic itself reads.
///
///   +0x18 `line_width`          gap-threshold width
///   +0x1c `start_cap`           AIMLineCapType used for both gap thresholds
///   +0x2c `dash_phase`          dash offset in user units
///   +0x30 `dash_count`          number of entries in `dash_array`
///   +0x38 `dash_array`          alternating on/off lengths (float32)
///   +0x40 `has_clip`            whether `clip` is present
///   +0x44 `clip`                optional raw `BRVRealCoordRect` (4 floats)
///   +0x60 matrix                 semi-major axis is precomputed below
///   +0x7c `bez_step`            passed as `ComputeEndForArclen`'s step float
///   +0x81 `threshold_mode`      selects the thin-stroke threshold path
struct DashStrokerParams {
  float line_width = 1.0f;      ///< Threshold width (PathStrokerParams +0x18).
  int start_cap = 0;            ///< AIMLineCapType for gap thresholds (+0x1c).
  float dash_phase = 0.0f;      ///< Dash offset (+0x2c).
  uint64_t dash_count = 0;      ///< Dash array length (+0x30).
  const float* dash_array = nullptr;  ///< Dash lengths (+0x38).
  bool has_clip = false;        ///< Whether `clip` is valid (+0x40).
  float clip[4] = {0, 0, 0, 0}; ///< Raw BRVRealCoordRect: +0x44,+0x48,+0x4c,+0x50.
  float matrix_semi_major = 1.0f;  ///< `MatrixFindSemiMajorAxisOfMappedUnitCircle`
                                   ///< (`+0x60`); the binary divides 1.0 by it.
  float bez_step = 0.0f;        ///< Bezier arclen step (+0x7c).
  bool threshold_mode = false;  ///< Thin-stroke threshold path (+0x81).
};

/// `DashContourStroker` — emits a dashed stroke by splitting the contour into
/// dash sub-contours and re-entering the underlying `ThickContourStroker`.
class DashContourStroker {
 public:
  /// `DashContourStroker::DashContourStroker(PathStrokerParams const&,
  /// ContourStroker&)` (0x51ea40).
  ///
  /// With no dash array (or a zero count) it marks every gap ignorable so
  /// `GenerateStroke` delegates to the underlying stroker.  Otherwise it copies
  /// the dash array/count/phase/step, stores the optional clip rect, computes
  /// `one_over_s = 1.0 / matrix_semi_major` and the two gap thresholds:
  ///
  ///  * `threshold_mode` (PathStrokerParams +0x81 == 1): both thresholds become
  ///    `one_over_s` and the cached "all gaps ignorable" flag is computed from
  ///    them (0x51eaf3), skipping the per-cap formulas.
  ///  * otherwise `line_threshold = calcIgnoreGapThresholdLine(line_width,
  ///    start_cap, one_over_s)` and `bezier_threshold =
  ///    calcIgnoreGapThresholdBezier(...)` (0x51eb81–0x51ebb0).
  ///
  /// Finally it normalises `dash_phase` into `[0, pattern_length)` by
  /// `phase -= (int)floor(phase / sum) * sum` (0x51ecf0–0x51ed34), doubling
  /// `sum` first for an odd-length pattern, after rejecting a phase whose
  /// magnitude exceeds `sum / (DBL_EPSILON·16)` (0x51ec77–0x51ecf0) or a
  /// negative dash length (0x51ec11).
  ///
  /// @param params Dash parameters (see @ref DashStrokerParams).
  /// @param stroker Underlying stroker re-entered per dash sub-contour.
  DashContourStroker(const DashStrokerParams& params, ThickContourStroker& stroker);

  /// Trivial destructor (`~DashContourStroker` 0x5227f0 is `ret`).
  ~DashContourStroker() = default;

  /// `DashContourStroker::allInternalGapsAreIgnorable(bool) const` (0x51edb0).
  ///
  /// Scans the gap entries of the dash array against the threshold selected by
  /// @p bezier (+0x38 line / +0x3c Bezier).  For an even-length pattern the odd
  /// indices (1, 3, …) are the gaps; for an odd-length pattern every entry is a
  /// gap (the pattern repeats, toggling parity each cycle).
  ///
  /// @param bezier Selects the Bezier threshold when true, the line one else.
  /// @returns true when every gap entry is `<= threshold`.
  bool allInternalGapsAreIgnorable(bool bezier) const;

  /// `DashContourStroker::calcIgnoreGapThresholdLine(float, AIMLineCapType,
  /// float)` (0x51ee10).
  ///
  /// * butt 0: @p precision.
  /// * round 1: `0.5·width <= precision ? precision + width :
  ///   2·sqrt((width − precision)·precision)`.
  /// * square 2: `precision + width`.
  /// * 0x100: @p precision.
  /// * otherwise: 0 (the binary's invalid-cap error path returns 0).
  ///
  /// @param width Stroke width (PathStrokerParams +0x18).
  /// @param cap AIMLineCapType.
  /// @param precision `1.0 / matrix_semi_major`.
  /// @returns The line gap-ignore threshold.
  static float calcIgnoreGapThresholdLine(float width, int cap, float precision);

  /// `DashContourStroker::calcIgnoreGapThresholdBezier(float, AIMLineCapType,
  /// float)` (0x51ef50).
  ///
  /// * butt 0: `0.5·width > precision ? 0 : precision − width`.
  /// * round 1: the line round formula (`calcIgnoreGapThresholdLine`).
  /// * square 2: `(double)width·0.207 > (double)precision ? 0 : width +
  ///   precision` (the binary's `cvtss2sd`/`mulsd`/`cvtss2sd` steps).
  /// * 0x100: `calcIgnoreGapThresholdLine` with the same cap (= precision).
  /// * otherwise: 0.
  ///
  /// @param width Stroke width (PathStrokerParams +0x18).
  /// @param cap AIMLineCapType.
  /// @param precision `1.0 / matrix_semi_major`.
  /// @returns The Bezier gap-ignore threshold.
  static float calcIgnoreGapThresholdBezier(float width, int cap, float precision);

  /// `DashContourStroker::internalGapIsIgnorable(float, bool) const` (0x51f070).
  ///
  /// @param gap Gap length.
  /// @param bezier Selects the Bezier threshold when true.
  /// @returns true when the selected threshold is `>= gap`.
  bool internalGapIsIgnorable(float gap, bool bezier) const;

  /// `DashContourStroker::GenerateStroke(Contour const&, CStrokePath&)`
  /// (0x51f080).
  ///
  /// Delegates to the underlying stroker when every gap is ignorable; otherwise
  /// walks the dash pattern:
  ///
  ///  * Consume `dash_phase` against the dash array, advancing the index and
  ///    toggling the on/gap parity until the remaining phase is shorter than the
  ///    current dash (0x51f15e–0x51f1ac); the first piece length is
  ///    `dash[index] − remaining_phase`.
  ///  * Repeatedly advance along the contour by the current piece length with
  ///    `Contour::ComputeEndForArclen` (0x51f357).  "On" pieces are emitted as
  ///    `AppendContourSubsection` sub-contours stroked by the underlying
  ///    stroker (0x51f59d–0x51f62d); "gap" pieces are skipped.
  ///  * A piece that reaches the contour end is handled by 0x51f738: an open
  ///    contour emits the final partial dash; a closed contour merges the seam
  ///    piece recorded on the first iteration (0x51f37c) with the final piece
  ///    so a dash that straddles the start/end seam is drawn as one sub-path.
  ///  * A same-segment piece is culled only when an optional clip rect is
  ///    present and the piece lies fully inside it (`InOneOctantOutsideOfRect`
  ///    0x51b600 / 0x51b660).
  ///  * A full pattern cycle that does not advance the position by at least
  ///    2⁻¹⁹ within the same segment throws (the binary's 0x51f6dd error).
  ///
  /// @param contour Source contour (open or closed).
  /// @param path Receives every dash piece stroked in order.
  /// @throws std::runtime_error on a non-advancing pattern or zero pattern sum.
  /// @throws std::invalid_argument on a negative dash length.
  void GenerateStroke(const Contour& contour, StrokePath* path);

 private:
  /// Emits one "on" piece `[start, end]` through the underlying stroker, with
  /// the binary's same-segment clip culling (0x51f3b0–0x51f62d).
  ///
  /// @param contour Source contour.
  /// @param start Piece start position.
  /// @param end Piece end position.
  /// @param path Receives the stroked piece.
  void EmitPiece(const Contour& contour, const Contour::Position& start,
                 const Contour::Position& end, StrokePath* path);

  bool threshold_mode_ = false;          ///< +0x08.
  float dash_phase_ = 0.0f;              ///< +0x0c.
  uint64_t dash_count_ = 0;              ///< +0x10.
  const float* dash_array_ = nullptr;    ///< +0x18.
  float bez_step_ = 0.0f;                ///< +0x20.
  ThickContourStroker* stroker_ = nullptr;  ///< +0x28.
  const float* clip_ = nullptr;          ///< +0x30 (4 floats) or null.
  float line_threshold_ = 0.0f;          ///< +0x38.
  float bezier_threshold_ = 0.0f;        ///< +0x3c.
  bool all_ignorable_ = false;           ///< +0x40.
};

}  // namespace pdf_flatten

#endif  // PDF_FLATTEN_DASH_STROKER_HPP_
