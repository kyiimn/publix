// Implementation of vector-preserving flattening (milestone M4/M5).

#include "flatten.hpp"

#include "region.hpp"
#include "region_growing.hpp"
#include "transparency.hpp"

#include "fpdf_edit.h"
#include "fpdf_save.h"

#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstring>
#include <vector>

namespace pdf_flatten {

namespace {

/// @returns true if two axis-aligned rects overlap (touching edges count).
bool RectsIntersect(const Rect& a, const Rect& b) {
  return !(a.right < b.left || b.right < a.left || a.top < b.bottom ||
           b.top < a.bottom);
}

/// @returns the bounding box containing both rects.
Rect UnionRects(const Rect& a, const Rect& b) {
  Rect r;
  r.left = std::min(a.left, b.left);
  r.bottom = std::min(a.bottom, b.bottom);
  r.right = std::max(a.right, b.right);
  r.top = std::max(a.top, b.top);
  return r;
}

/// Crops each tile out of a full-page BGRA buffer, inserts the crop as a page
/// image, and keeps the source bitmaps alive until content generation.
///
/// @param page       Page to insert the images into.
/// @param doc        Document owning the image objects.
/// @param tiles      Page-space rectangles to crop.
/// @param scale      Device-pixels-per-page-point factor.
/// @param full_h     Full-page bitmap height in pixels.
/// @param full_buf   Full-page bitmap buffer (BGRA, top-down).
/// @param full_stride Full-page bitmap row stride in bytes.
/// @param crops      Receives the crop bitmaps (caller destroys them later).
void CropTiles(FPDF_PAGE page, FPDF_DOCUMENT doc, const std::vector<Rect>& tiles,
               float scale, int full_h, const uint8_t* full_buf,
               int full_stride, std::vector<FPDF_BITMAP>* crops) {
  for (const Rect& tile : tiles) {
    // Pixel-aligned raster rect: floor(min), ceil(max), then widen each side by
    // one pixel (§6.18/§6.12/§6.15). This keeps the crop grid and the placement
    // grid identical, so the first row/column no longer samples the wrong edge
    // pixel. Page y is bottom-up; the pdfium bitmap is top-down.
    const int px0 = static_cast<int>(std::floor(tile.left * scale)) - 1;
    const int px1 = static_cast<int>(std::ceil(tile.right * scale)) + 1;
    const int py0 = static_cast<int>(std::floor(tile.bottom * scale)) - 1;
    const int py1 = static_cast<int>(std::ceil(tile.top * scale)) + 1;
    const int py_top0 = full_h - py1;
    const int py_top1 = full_h - py0;
    const int crop_w = px1 - px0;
    const int crop_h = py_top1 - py_top0;
    if (crop_w <= 0 || crop_h <= 0) {
      continue;
    }

    FPDF_BITMAP crop = FPDFBitmap_Create(crop_w, crop_h, /*alpha=*/1);
    if (crop == nullptr) {
      continue;
    }
    const int crop_stride = FPDFBitmap_GetStride(crop);
    uint8_t* crop_buf = static_cast<uint8_t*>(FPDFBitmap_GetBuffer(crop));
    for (int y = 0; y < crop_h; ++y) {
      const uint8_t* src =
          full_buf + static_cast<size_t>(py_top0 + y) * full_stride +
          static_cast<size_t>(px0) * 4;
      std::memcpy(crop_buf + static_cast<size_t>(y) * crop_stride, src,
                  static_cast<size_t>(crop_w) * 4);
    }

    FPDF_PAGEOBJECT image = FPDFPageObj_NewImageObj(doc);
    if (image == nullptr) {
      FPDFBitmap_Destroy(crop);
      continue;
    }
    FPDF_PAGE pages[1] = {page};
    if (!FPDFImageObj_SetBitmap(pages, 1, image, crop)) {
      FPDFPageObj_Destroy(image);
      FPDFBitmap_Destroy(crop);
      continue;
    }
    const double scale_d = static_cast<double>(scale);
    const double px_left = px0 / scale_d;
    const double px_bottom = py0 / scale_d;
    const double px_w = static_cast<double>(crop_w) / scale_d;
    const double px_h = static_cast<double>(crop_h) / scale_d;
    FPDFPageObj_Transform(image, px_w, 0.0, 0.0, px_h, px_left, px_bottom);
    FPDFPage_InsertObject(page, image);

    crops->push_back(crop);
  }
}

}  // namespace

bool FlattenPage(FPDF_DOCUMENT doc, FPDF_PAGE page, float dpi) {
  if (doc == nullptr || page == nullptr) {
    return false;
  }

  const PageTransparency report = DetectPageTransparency(page, 0);
  const int count = FPDFPage_CountObjects(page);

  // Separate the page into objects to rasterize (those that use transparency)
  // and objects to keep as vector (opaque). Adobe's flattener only rasterizes
  // the transparent atomic regions; opaque content — thin strokes included —
  // stays vector, so its weight and sharpness survive (§6.20 SetMinimumStrokePath,
  // §6.25 planar-map atomic regions).
  std::vector<FPDF_PAGEOBJECT> opaque_objs;
  std::vector<FPDF_PAGEOBJECT> transparent_objs;
  std::vector<Rect> opaque_bounds;
  std::vector<Rect> transparent_bounds;
  opaque_objs.reserve(static_cast<size_t>(count));
  transparent_objs.reserve(static_cast<size_t>(count));

  for (int i = 0; i < count; ++i) {
    FPDF_PAGEOBJECT obj = FPDFPage_GetObject(page, i);
    Rect b;
    if (obj == nullptr || !GetObjectBounds(obj, &b)) {
      continue;
    }
    const bool transparent =
        i < static_cast<int>(report.objects.size()) &&
        report.objects[static_cast<size_t>(i)].has_transparency;
    if (transparent) {
      transparent_objs.push_back(obj);
      transparent_bounds.push_back(b);
    } else {
      opaque_objs.push_back(obj);
      opaque_bounds.push_back(b);
    }
  }

  if (transparent_objs.empty()) {
    return true;  // Nothing to flatten.
  }

  const double page_w = FPDF_GetPageWidth(page);
  const double page_h = FPDF_GetPageHeight(page);
  const Rect page_bounds{0.0f, 0.0f, static_cast<float>(page_w),
                         static_cast<float>(page_h)};

  // Adaptive region decomposition over the transparent bounds only.
  std::vector<Rect> tiles =
      DecomposeAdaptiveRegions(transparent_bounds, page_bounds,
                               /*cell_size=*/5.0f);
  if (tiles.empty()) {
    return true;
  }

  // Merge tiles that overlap (avoids double-draw of shared regions).
  for (size_t i = 0; i < tiles.size(); ++i) {
    for (size_t j = i + 1; j < tiles.size();) {
      if (RectsIntersect(tiles[i], tiles[j])) {
        tiles[i] = UnionRects(tiles[i], tiles[j]);
        tiles.erase(tiles.begin() + static_cast<std::ptrdiff_t>(j));
      } else {
        ++j;
      }
    }
  }

  const float scale = dpi / 72.0f;
  const int full_w = static_cast<int>(page_w * scale + 0.5f);
  const int full_h = static_cast<int>(page_h * scale + 0.5f);

  // A blend mode or soft mask needs its backdrop to composite, so the opaque
  // objects underneath must stay in the raster (they cannot be left as vector).
  // Pure constant alpha (`ca`/`CA`) does not: the raster can carry the alpha as
  // a soft mask and let the opaque backdrop stay vector (§6.17 compositor,
  // §6.27 BlendOne* kernels).
  bool needs_backdrop = false;
  for (const ObjectTransparency& o : report.objects) {
    if (o.has_transparency && o.fill_alpha == 255u &&
        o.stroke_alpha == 255u) {
      needs_backdrop = true;
      break;
    }
  }

  // When the backdrop must be composited into the raster, each tile must cover
  // the full extent of every opaque object it overlaps, otherwise removing that
  // object drops its part outside the crop.
  if (needs_backdrop) {
    for (Rect& tile : tiles) {
      bool changed = true;
      while (changed) {
        changed = false;
        for (const Rect& b : opaque_bounds) {
          if (RectsIntersect(b, tile)) {
            const Rect merged = UnionRects(tile, b);
            if (merged.left != tile.left || merged.bottom != tile.bottom ||
                merged.right != tile.right || merged.top != tile.top) {
              tile = merged;
              changed = true;
            }
          }
        }
      }
    }
  }

  std::vector<FPDF_BITMAP> crops;
  crops.reserve(tiles.size());

  if (needs_backdrop) {
    // Composite the whole region (backdrop included) against white, exactly
    // the pre-existing full-page raster path.
    FPDF_BITMAP full = FPDFBitmap_Create(full_w, full_h, /*alpha=*/1);
    if (full == nullptr) {
      return false;
    }
    FPDFBitmap_FillRect(full, 0, 0, full_w, full_h, 0xFFFFFFFF);
    FPDF_RenderPageBitmap(full, page, 0, 0, full_w, full_h, 0, 0);
    const int full_stride = FPDFBitmap_GetStride(full);
    const uint8_t* full_buf =
        static_cast<const uint8_t*>(FPDFBitmap_GetBuffer(full));
    CropTiles(page, doc, tiles, scale, full_h, full_buf, full_stride, &crops);
    FPDFBitmap_Destroy(full);

    // Remove every object the raster now covers (opaque backdrop included).
    for (size_t i = opaque_objs.size(); i-- > 0;) {
      Rect b;
      if (!GetObjectBounds(opaque_objs[i], &b)) {
        continue;
      }
      for (const Rect& tile : tiles) {
        if (RectsIntersect(b, tile)) {
          FPDFPage_RemoveObject(page, opaque_objs[i]);
          break;
        }
      }
    }
    for (FPDF_PAGEOBJECT obj : transparent_objs) {
      FPDFPage_RemoveObject(page, obj);
    }
  } else {
    // Preserve opaque objects as vector and rasterize only the transparent
    // objects, keeping their alpha as the soft mask.
    for (FPDF_PAGEOBJECT obj : opaque_objs) {
      FPDFPage_RemoveObject(page, obj);
    }
    FPDF_BITMAP full = FPDFBitmap_Create(full_w, full_h, /*alpha=*/1);
    if (full == nullptr) {
      return false;
    }
    FPDFBitmap_FillRect(full, 0, 0, full_w, full_h, 0x00000000);  // transparent
    FPDF_RenderPageBitmap(full, page, 0, 0, full_w, full_h, 0, 0);
    const int full_stride = FPDFBitmap_GetStride(full);
    const uint8_t* full_buf =
        static_cast<const uint8_t*>(FPDFBitmap_GetBuffer(full));
    CropTiles(page, doc, tiles, scale, full_h, full_buf, full_stride, &crops);
    FPDFBitmap_Destroy(full);

    for (FPDF_PAGEOBJECT obj : transparent_objs) {
      FPDFPage_RemoveObject(page, obj);
    }
    for (FPDF_PAGEOBJECT obj : opaque_objs) {
      FPDFPage_InsertObject(page, obj);
    }
  }

  const bool generated = (FPDFPage_GenerateContent(page) != 0);
  for (FPDF_BITMAP crop : crops) {
    FPDFBitmap_Destroy(crop);
  }
  return generated;
}

namespace {

/// File-write context. `base` must be the first member so that the pointer
/// passed to the callback (`&base`) is also the address of the context.
struct FileWriterContext {
  FPDF_FILEWRITE base;
  FILE* file = nullptr;
};

/// @param self The FPDF_FILEWRITE (first member of a FileWriterContext).
/// @param data Bytes to write.
/// @param size Number of bytes.
/// @returns Non-zero on success, zero on failure.
int WriteBlock(FPDF_FILEWRITE* self, const void* data, unsigned long size) {
  FileWriterContext* ctx = reinterpret_cast<FileWriterContext*>(self);
  const size_t written = std::fwrite(data, 1, size, ctx->file);
  return written == size ? 1 : 0;
}

}  // namespace

bool SaveDocument(FPDF_DOCUMENT doc, const std::string& path) {
  if (doc == nullptr) {
    return false;
  }
  FileWriterContext ctx;
  ctx.file = std::fopen(path.c_str(), "wb");
  if (ctx.file == nullptr) {
    return false;
  }
  ctx.base.version = 1;
  ctx.base.WriteBlock = WriteBlock;

  const FPDF_BOOL saved = FPDF_SaveAsCopy(doc, &ctx.base, /*flags=*/0);
  std::fclose(ctx.file);

  if (!saved) {
    std::remove(path.c_str());
    return false;
  }
  return true;
}

}  // namespace pdf_flatten
