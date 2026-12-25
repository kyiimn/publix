cmake_minimum_required(VERSION 3.16)
project(pdf-flatten LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

if(NOT CMAKE_BUILD_TYPE)
  set(CMAKE_BUILD_TYPE Release)
endif()

# --- Vendored pdfium (downloaded by scripts/setup-pdfium.sh) ---
set(PDFIUM_ROOT "${CMAKE_CURRENT_SOURCE_DIR}/vendor")

if(NOT EXISTS "${PDFIUM_ROOT}/lib/libpdfium.so")
  message(FATAL_ERROR
    "pdfium not found at ${PDFIUM_ROOT}. Run: bash scripts/setup-pdfium.sh")
endif()

add_library(pdfium SHARED IMPORTED)
set_target_properties(pdfium PROPERTIES
  IMPORTED_LOCATION "${PDFIUM_ROOT}/lib/libpdfium.so"
  INTERFACE_INCLUDE_DIRECTORIES "${PDFIUM_ROOT}/include;${PDFIUM_ROOT}/include/cpp")

# --- flatten-pdf CLI ---
add_executable(flatten-pdf
  src/main.cpp
  src/transparency.cpp
  src/region.cpp
  src/region_growing.cpp
  src/composite.cpp
  src/flatten.cpp
  src/pdf_rewriter.cpp
  src/flatten_core.cpp
  src/grid_heuristic.cpp
  src/cmyk.cpp)
target_link_libraries(flatten-pdf PRIVATE pdfium z lcms2)
target_include_directories(flatten-pdf PRIVATE "${PDFIUM_ROOT}/include" src)

# Locate the shared library at runtime without touching the system loader config.
set_target_properties(flatten-pdf PROPERTIES
  BUILD_RPATH "${PDFIUM_ROOT}/lib"
  INSTALL_RPATH "${PDFIUM_ROOT}/lib")
