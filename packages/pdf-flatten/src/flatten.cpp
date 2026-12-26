// PDF document saving helper (FPDF_SaveAsCopy wrapper). The flattening
// pipeline itself lives in pdf_rewriter.cpp (RewriteConstantFill).

#include "flatten.hpp"

#include "fpdf_edit.h"
#include "fpdf_save.h"

#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstring>
#include <vector>

namespace pdf_flatten {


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
