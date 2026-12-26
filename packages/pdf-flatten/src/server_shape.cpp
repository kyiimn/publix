// AGM AVServerShape predicates and PaintServer emission traits.

#include "server_shape.hpp"

namespace pdf_flatten {

PaintServerTraits ConstantPaintServerTraits(uint8_t flags) {
  PaintServerTraits t;
  t.emits_alpha = (flags & 0x1) != 0;
  t.emits_non_binary_alpha = (flags & 0x2) != 0;
  t.emits_non_binary_color = (flags & 0x4) != 0;
  t.has_blend_modes = false;
  return t;
}

PaintServerTraits ImagePaintServerTraits(uint8_t emits_alpha,
                                         uint8_t emits_non_binary_alpha,
                                         uint8_t emits_non_binary_color) {
  PaintServerTraits t;
  t.emits_alpha = emits_alpha != 0;
  t.emits_non_binary_alpha = emits_non_binary_alpha != 0;
  t.emits_non_binary_color = emits_non_binary_color != 0;
  t.has_blend_modes = false;
  return t;
}

PaintServerTraits PatternPaintServerTraits(uint8_t flags) {
  PaintServerTraits t;
  t.emits_alpha = (flags & 0x02) != 0;
  t.emits_non_binary_alpha = (flags & 0x04) != 0;
  t.emits_non_binary_color = (flags & 0x08) != 0;
  t.has_blend_modes = (flags & 0x10) != 0;
  return t;
}

PaintServerTraits ShadingPaintServerTraits(uint8_t emits_alpha) {
  PaintServerTraits t;
  t.emits_alpha = emits_alpha != 0;
  t.emits_non_binary_alpha = false;
  t.emits_non_binary_color = true;
  t.has_blend_modes = false;
  return t;
}

PaintServerTraits EpsPaintServerTraits(uint8_t delegate_flag,
                                       const PaintServerTraits& delegate) {
  if (delegate_flag == 1) {
    return delegate;
  }
  PaintServerTraits t;
  t.emits_alpha = true;
  t.emits_non_binary_alpha = false;
  t.emits_non_binary_color = true;
  t.has_blend_modes = false;
  return t;
}

bool ShapeAlphaIsShape(const ServerShapeInfo& s) {
  return s.non_const && s.alpha_is_shape_flag;
}

bool ShapeHasAlpha(const ServerShapeInfo& s) {
  if (!s.non_const) {
    return false;
  }
  return s.paint.emits_alpha || s.paint.has_blend_modes;
}

bool ShapeHasBinaryAlpha(const ServerShapeInfo& s) {
  if (!s.non_const) {
    return false;
  }
  return !s.paint.emits_non_binary_alpha && !s.paint.has_blend_modes;
}

bool ShapeIsEPS(const ServerShapeInfo& s) {
  if (!s.pattern_shape) {
    return false;
  }
  return s.pattern_type == 0xe;
}

bool ShapeIsBinaryOpaque(const ServerShapeInfo& s) {
  if (!s.non_const) {
    return false;
  }
  return !s.paint.emits_non_binary_color;
}

}  // namespace pdf_flatten
