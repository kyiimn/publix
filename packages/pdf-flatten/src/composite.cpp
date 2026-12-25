// Implementation of region compositing (milestone M3).

#include "composite.hpp"

#include <cmath>
#include <cstring>

namespace pdf_flatten {

bool CompositeRegion(FPDF_PAGE page, const Rect& region, float dpi,
                     CompositedRegion* out) {
  if (page == nullptr || out == nullptr) {
    return false;
  }
  const double page_w = FPDF_GetPageWidth(page);
  const double page_h = FPDF_GetPageHeight(page);
  const float scale = dpi / 72.0f;

  const int full_w = static_cast<int>(page_w * scale + 0.5f);
  const int full_h = static_cast<int>(page_h * scale + 0.5f);
  if (full_w <= 0 || full_h <= 0) {
    return false;
  }

  FPDF_BITMAP bitmap = FPDFBitmap_Create(full_w, full_h, /*alpha=*/1);
  if (bitmap == nullptr) {
    return false;
  }
  FPDFBitmap_FillRect(bitmap, 0, 0, full_w, full_h, 0xFFFFFFFF);
  FPDF_RenderPageBitmap(bitmap, page, 0, 0, full_w, full_h, 0, 0);

  const int stride = FPDFBitmap_GetStride(bitmap);
  const uint8_t* buffer =
      static_cast<const uint8_t*>(FPDFBitmap_GetBuffer(bitmap));

  // Page y is bottom-up; the pdfium bitmap is top-down.
  const int x0 = static_cast<int>(region.left * scale + 0.5f);
  const int x1 = static_cast<int>(region.right * scale + 0.5f);
  const int y_top0 = full_h - static_cast<int>(region.top * scale + 0.5f);
  const int y_top1 = full_h - static_cast<int>(region.bottom * scale + 0.5f);

  const int w = x1 - x0;
  const int h = y_top1 - y_top0;
  if (w <= 0 || h <= 0) {
    FPDFBitmap_Destroy(bitmap);
    return false;
  }

  out->width = w;
  out->height = h;
  out->bgra.resize(static_cast<size_t>(w) * h * 4);

  for (int y = 0; y < h; ++y) {
    const uint8_t* src =
        buffer + static_cast<size_t>(y_top0 + y) * stride + x0 * 4;
    std::memcpy(out->bgra.data() + static_cast<size_t>(y) * w * 4, src,
                static_cast<size_t>(w) * 4);
  }

  FPDFBitmap_Destroy(bitmap);
  return true;
}

}  // namespace pdf_flatten
