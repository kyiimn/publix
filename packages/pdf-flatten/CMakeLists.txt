cmake_minimum_required(VERSION 3.16)
project(pdf-flatten LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

if(NOT CMAKE_BUILD_TYPE)
  set(CMAKE_BUILD_TYPE Release)
endif()

find_package(PkgConfig REQUIRED)
pkg_check_modules(QPDF REQUIRED IMPORTED_TARGET libqpdf>=11.0)
pkg_check_modules(TIFF REQUIRED IMPORTED_TARGET libtiff-4)
pkg_check_modules(LCMS2 REQUIRED IMPORTED_TARGET lcms2)

# --- flatten-pdf CLI ---
set(FLATTEN_PDF_SOURCES
  src/main.cpp
  src/pdf_rewriter.cpp
  src/pdf_dom.cpp
  src/native_cmyk_raster.cpp
  src/flatten_core.cpp
  src/grid_heuristic.cpp
  src/stroke.cpp
  src/server_shape.cpp
  src/path_stroker.cpp
  src/offset_computer.cpp
  src/contour_generator.cpp
  src/thick_stroker.cpp
  src/dash_stroker.cpp
  src/path_stroker_runner.cpp
  src/tile_manager.cpp
  src/cmyk.cpp
  src/color_manager.cpp
  src/dict_tools.cpp)

add_executable(flatten-pdf ${FLATTEN_PDF_SOURCES})
target_link_libraries(flatten-pdf PRIVATE z PkgConfig::QPDF PkgConfig::TIFF PkgConfig::LCMS2)
target_include_directories(flatten-pdf PRIVATE src)
# Compile-time location of the bundled CMYK ICC profile.
target_compile_definitions(flatten-pdf PRIVATE
  PDF_FLATTEN_ICC_DIR="${CMAKE_CURRENT_SOURCE_DIR}/icc")

# --- Unit test: PdfDom (libqpdf DOM adapter, FU-05) ---
add_executable(pdf_dom_test
  test/pdf_dom_test.cpp
  src/pdf_dom.cpp)
target_include_directories(pdf_dom_test PRIVATE src)
target_link_libraries(pdf_dom_test PRIVATE PkgConfig::QPDF z)

# --- Unit test: StripDictEntry dictionary-value tokenizer (§3.6) ---
add_executable(dict_tools_test
  test/dict_tools_test.cpp
  src/dict_tools.cpp)
target_include_directories(dict_tools_test PRIVATE src)

# --- Unit test: embedded tile manager (§6.10-6.11) ---
add_executable(tile_manager_test
  test/tile_manager_test.cpp
  src/tile_manager.cpp
  src/grid_heuristic.cpp
  src/flatten_core.cpp
  src/stroke.cpp
  src/server_shape.cpp
  src/path_stroker.cpp
  src/offset_computer.cpp
  src/contour_generator.cpp
  src/thick_stroker.cpp
  src/dash_stroker.cpp
  src/path_stroker_runner.cpp)
target_include_directories(tile_manager_test PRIVATE src)

# --- Unit test: GridHash2D phase-2 outline-crossing accumulation (§6.35) ---
add_executable(grid_heuristic_test
  test/grid_heuristic_test.cpp
  src/grid_heuristic.cpp
  src/flatten_core.cpp
  src/stroke.cpp
  src/server_shape.cpp
  src/path_stroker.cpp
  src/offset_computer.cpp
  src/contour_generator.cpp
  src/thick_stroker.cpp
  src/dash_stroker.cpp
  src/path_stroker_runner.cpp)
target_include_directories(grid_heuristic_test PRIVATE src)

# --- Unit test: ContourGenerator (0x51d310 / 0x51d590) ---
add_executable(contour_generator_test
  test/contour_generator_test.cpp
  src/contour_generator.cpp
  src/path_stroker.cpp)
target_include_directories(contour_generator_test PRIVATE src)

# --- Unit test: OffsetComputerLoop (0x522880 / 0x522c20 / 0x522f10) ---
add_executable(offset_computer_test
  test/offset_computer_test.cpp
  src/offset_computer.cpp
  src/path_stroker.cpp)
target_include_directories(offset_computer_test PRIVATE src)

# --- Unit test: ThickContourStroker + join/cap builders (0x51fa40..0x522810) ---
add_executable(thick_stroker_test
  test/thick_stroker_test.cpp
  src/thick_stroker.cpp
  src/offset_computer.cpp
  src/path_stroker.cpp
  src/stroke.cpp
  src/flatten_core.cpp)
target_include_directories(thick_stroker_test PRIVATE src)

# --- Unit test: CArcGenerator arc primitive (0x5243a0 / 0x524d90 / 0x66f950) ---
add_executable(arc_generator_test
  test/arc_generator_test.cpp
  src/stroke.cpp
  src/flatten_core.cpp)
target_include_directories(arc_generator_test PRIVATE src)

# --- Unit test: DashContourStroker (0x51ea40..0x5227f0) ---
add_executable(dash_stroker_test
  test/dash_stroker_test.cpp
  src/dash_stroker.cpp
  src/thick_stroker.cpp
  src/offset_computer.cpp
  src/path_stroker.cpp
  src/stroke.cpp
  src/flatten_core.cpp)
target_include_directories(dash_stroker_test PRIVATE src)

# --- Unit test: PathStroker entry points + full stroke pipeline (0x527a70 / 0x527e00) ---
add_executable(path_stroker_runner_test
  test/path_stroker_runner_test.cpp
  src/path_stroker_runner.cpp
  src/stroke.cpp
  src/dash_stroker.cpp
  src/thick_stroker.cpp
  src/offset_computer.cpp
  src/contour_generator.cpp
  src/path_stroker.cpp
  src/flatten_core.cpp)
target_include_directories(path_stroker_runner_test PRIVATE src)

# --- Unit test: CMYK ICC profile resolver ---
add_executable(icc_test
  test/icc_test.cpp
  src/cmyk.cpp)
target_include_directories(icc_test PRIVATE src)
target_compile_definitions(icc_test PRIVATE
  PDF_FLATTEN_ICC_DIR="${CMAKE_CURRENT_SOURCE_DIR}/icc")

# --- Unit test: LittleCMS RGB→CMYK OutputIntent converter ---
add_executable(color_manager_test
  test/color_manager_test.cpp
  src/color_manager.cpp
  src/cmyk.cpp)
target_include_directories(color_manager_test PRIVATE src)
target_link_libraries(color_manager_test PRIVATE PkgConfig::LCMS2)
target_compile_definitions(color_manager_test PRIVATE
  PDF_FLATTEN_ICC_DIR="${CMAKE_CURRENT_SOURCE_DIR}/icc")

# --- Unit test: pdf_rewriter helpers (M-1/L-1/L-2) ---
set(FLATTEN_PDF_TEST_SOURCES ${FLATTEN_PDF_SOURCES})
list(REMOVE_ITEM FLATTEN_PDF_TEST_SOURCES
  src/main.cpp src/pdf_rewriter.cpp src/native_cmyk_raster.cpp)
add_executable(pdf_rewriter_test
  test/pdf_rewriter_test.cpp
  ${FLATTEN_PDF_TEST_SOURCES})
target_include_directories(pdf_rewriter_test PRIVATE src)
target_link_libraries(pdf_rewriter_test PRIVATE z PkgConfig::QPDF PkgConfig::TIFF PkgConfig::LCMS2)
target_compile_definitions(pdf_rewriter_test PRIVATE
  PDF_FLATTEN_ICC_DIR="${CMAKE_CURRENT_SOURCE_DIR}/icc")

enable_testing()
foreach(test_target IN ITEMS
  pdf_dom_test
  dict_tools_test
  tile_manager_test
  grid_heuristic_test
  contour_generator_test
  offset_computer_test
  thick_stroker_test
  arc_generator_test
  dash_stroker_test
  path_stroker_runner_test
  icc_test
  color_manager_test
  pdf_rewriter_test)
  add_test(NAME ${test_target} COMMAND ${test_target})
endforeach()
