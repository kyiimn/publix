// AGM AVServerShape predicates and PaintServer emission traits
// (docs/REVERSE_ENGINEERING.md §6.6, §6.37).
//
// The five `AVServerShape` virtuals are statically resolved:
//   * `AVConstShape` (base) returns false for all five.
//   * `AVNonConstServerShape` (used by the colour/alpha server shapes, whose
//     shape subobject is at server+0x10 with a PaintServer* at shape+0x28)
//     delegates to the PaintServer vtable slots and to the shape flag byte.
//   * `AVPatternShape` additionally overrides `isEPS()` (PatternPaintServer
//     type field +0x2c == 0xe).
// The wrapped PaintServer's traits come from its vtable overrides
// (`EmitsAlpha`, `EmitsNonBinaryAlpha`, `EmitsNonBinaryColor`,
// `HasBlendModes`), decoded from the concrete paint server classes.

#ifndef PDF_FLATTEN_SERVER_SHAPE_HPP_
#define PDF_FLATTEN_SERVER_SHAPE_HPP_

#include <cstdint>

namespace pdf_flatten {

/// PaintServer emission traits (PaintServer vtable slots, object vptr+0x50,
/// +0x58, +0x60, +0x70).
struct PaintServerTraits {
  bool emits_alpha = false;             ///< PaintServer::EmitsAlpha (default 0)
  bool emits_non_binary_alpha = false;  ///< EmitsNonBinaryAlpha (default 0)
  bool emits_non_binary_color = true;   ///< EmitsNonBinaryColor (default 1)
  bool has_blend_modes = false;         ///< HasBlendModes (default 0)
};

/// ConstantPaintServer traits: byte +0x60 bits 0/1/2 (0x3b0720/0x3b0730/
/// 0x3b0740); HasBlendModes inherits base (false).
///
/// @param flags Byte at ConstantPaintServer+0x60.
/// @returns The traits.
PaintServerTraits ConstantPaintServerTraits(uint8_t flags);

/// ImagePaintServer traits: bytes +0x78/+0x79/+0x7a (0x274970/0x274980/
/// 0x274990); HasBlendModes inherits base (false).
///
/// @param emits_alpha            Byte +0x78.
/// @param emits_non_binary_alpha Byte +0x79.
/// @param emits_non_binary_color Byte +0x7a.
/// @returns The traits.
PaintServerTraits ImagePaintServerTraits(uint8_t emits_alpha,
                                         uint8_t emits_non_binary_alpha,
                                         uint8_t emits_non_binary_color);

/// PatternPaintServer traits after `ValidateAttributes()`: byte at +0x108
/// bits 1/2/3/4 (0x41de40..0x41dea0).
///
/// @param flags Byte at PatternPaintServer+0x108.
/// @returns The traits.
PaintServerTraits PatternPaintServerTraits(uint8_t flags);

/// ShadingPaintServer traits: EmitsAlpha = byte +0x90 (0x4b36e0); the other
/// three inherit PaintServer base (non-binary alpha false, non-binary colour
/// true, blend modes false).
///
/// @param emits_alpha Byte at ShadingPaintServer+0x90.
/// @returns The traits.
PaintServerTraits ShadingPaintServerTraits(uint8_t emits_alpha);

/// EPSPaintServer traits (0x254560..0x2545d8): when the delegate flag at +0xe0
/// equals 1 the four trait queries tail-call the wrapped paint server at
/// +0xa8; otherwise EmitsAlpha = true, EmitsNonBinaryAlpha = false,
/// EmitsNonBinaryColor = true, HasBlendModes = false.
///
/// @param delegate_flag  Byte at EPSPaintServer+0xe0.
/// @param delegate       Traits of the wrapped paint server (+0xa8).
/// @returns The traits.
PaintServerTraits EpsPaintServerTraits(uint8_t delegate_flag,
                                       const PaintServerTraits& delegate);

/// One `AVServerShape` instance (shape subobject of a colour/alpha server).
struct ServerShapeInfo {
  /// false for `AVConstShape` (all five predicates are false), true for
  /// `AVNonConstServerShape` / `AVPatternShape`.
  bool non_const = false;
  /// true for `AVPatternShape` (overrides `isEPS`).
  bool pattern_shape = false;
  /// Shape subobject byte +8 bit 1 (`(flags & 2) >> 1`); set from the owner
  /// server constructor's `isShape` argument (`param_3 * 2` at server+0x18).
  bool alpha_is_shape_flag = false;
  /// PatternPaintServer type field at +0x2c (0xe = EPS pattern).
  int pattern_type = 0;
  /// Traits of the wrapped PaintServer (`*(shape+0x28)`).
  PaintServerTraits paint;
};

/// `AVServerShape::alphaIsShape()` / `AVNonConstServerShape::alphaIsShape()`
/// (`(byte[shape+8] & 2) >> 1`, 0x175d80; base returns 0).
///
/// @param s Server shape info.
/// @returns Whether alpha is interpreted as shape opacity.
bool ShapeAlphaIsShape(const ServerShapeInfo& s);

/// `AVServerShape::hasAlpha()` / `AVNonConstServerShape::hasAlpha()`
/// (0x287eb0): `paint.EmitsAlpha() || paint.HasBlendModes()`.
///
/// @param s Server shape info.
/// @returns Whether the shape has alpha.
bool ShapeHasAlpha(const ServerShapeInfo& s);

/// `AVServerShape::hasBinaryAlpha()` / `AVNonConstServerShape::hasBinaryAlpha()`
/// (0x287ee0): `!paint.EmitsNonBinaryAlpha() && !paint.HasBlendModes()`.
///
/// @param s Server shape info.
/// @returns Whether the shape has binary alpha only.
bool ShapeHasBinaryAlpha(const ServerShapeInfo& s);

/// `AVServerShape::isEPS()` / `AVPatternShape::isEPS()` (0x274f60):
/// pattern shape with `pattern_type == 0xe` (PatternPaintServer+0x2c).
///
/// @param s Server shape info.
/// @returns Whether the shape is an EPS pattern.
bool ShapeIsEPS(const ServerShapeInfo& s);

/// `AVServerShape::isBinaryOpaque()` / `AVNonConstServerShape::isBinaryOpaque()`
/// (0x175d90): `!paint.EmitsNonBinaryColor()`.
///
/// @param s Server shape info.
/// @returns Whether the shape is binary opaque.
bool ShapeIsBinaryOpaque(const ServerShapeInfo& s);

}  // namespace pdf_flatten

#endif  // PDF_FLATTEN_SERVER_SHAPE_HPP_
