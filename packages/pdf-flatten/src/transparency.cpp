// Implementation of transparency detection (milestone M1).

#include "transparency.hpp"

#include "fpdf_edit.h"

#include <stdexcept>

namespace pdf_flatten {

const char* PageObjTypeName(int type) {
  switch (type) {
    case FPDF_PAGEOBJ_TEXT:
      return "text";
    case FPDF_PAGEOBJ_PATH:
      return "path";
    case FPDF_PAGEOBJ_IMAGE:
      return "image";
    case FPDF_PAGEOBJ_SHADING:
      return "shading";
    case FPDF_PAGEOBJ_FORM:
      return "form";
    default:
      return "unknown";
  }
}

PageTransparency DetectPageTransparency(FPDF_PAGE page, int page_index) {
  if (page == nullptr) {
    throw std::runtime_error("DetectPageTransparency: null page");
  }

  PageTransparency result;
  result.page_index = page_index;
  result.has_transparency = (FPDFPage_HasTransparency(page) != 0);

  const int count = FPDFPage_CountObjects(page);
  result.objects.reserve(static_cast<size_t>(count));

  for (int i = 0; i < count; ++i) {
    FPDF_PAGEOBJECT obj = FPDFPage_GetObject(page, i);
    if (obj == nullptr) {
      continue;
    }

    ObjectTransparency info;
    info.type = FPDFPageObj_GetType(obj);
    info.has_transparency = (FPDFPageObj_HasTransparency(obj) != 0);

    unsigned int r = 0, g = 0, b = 0, a = 0;
    if (FPDFPageObj_GetFillColor(obj, &r, &g, &b, &a)) {
      info.fill_alpha = a;
    }
    if (FPDFPageObj_GetStrokeColor(obj, &r, &g, &b, &a)) {
      info.stroke_alpha = a;
    }

    // FPDFPage_HasTransparency() ignores constant alpha set through an
    // ExtGState (/ca, /CA), so any transparent object makes the page
    // transparent.
    result.has_transparency = result.has_transparency || info.has_transparency;
    result.objects.push_back(info);
  }

  return result;
}

}  // namespace pdf_flatten
