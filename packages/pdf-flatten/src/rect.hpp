// Shared axis-aligned rectangle in page coordinates (PDF origin bottom-left).

#ifndef PDF_FLATTEN_RECT_HPP_
#define PDF_FLATTEN_RECT_HPP_

namespace pdf_flatten {

/// Axis-aligned rectangle in page coordinates (PDF origin bottom-left).
struct Rect {
  float left = 0;
  float bottom = 0;
  float right = 0;
  float top = 0;

  /// @returns The rectangle width, or 0 if degenerate.
  float Width() const { return right - left; }

  /// @returns The rectangle height, or 0 if degenerate.
  float Height() const { return top - bottom; }
};

}  // namespace pdf_flatten

#endif  // PDF_FLATTEN_RECT_HPP_
