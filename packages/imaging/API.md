# @paper-gen/imaging - API

Image processing library for print workflows. Provides clip path extraction, mask rendering, color conversion, PDF manipulation, image metadata lookup, and format conversion.

## Table of Contents

- [Module Structure](#module-structure)
- [EPS Module](#eps-module)
- [Image Module](#image-module)
- [TIFF Module](#tiff-module)
- [PDF Module](#pdf-module)
- [Dependencies](#dependencies)

---

## Module Structure

```
src/
├── color/              # Color conversion (CMYK ↔ RGB) - currently an empty module
├── eps/                # EPS clip path/mask extraction, SVG path data extraction
│   ├── extract-clip-mask.ts
│   ├── potrace-runner.ts
│   └── svg-path-data.ts
├── image/              # Image metadata lookup, format conversion, masked PNG rendering
│   ├── image-meta.ts
│   ├── image-meta-extended.ts
│   ├── image-to-pdf.ts
│   ├── masked-png.ts
│   └── thumbnail.ts
├── lib/                # Internal utilities (isFileValid, quietUnlink - private)
│   └── file-utils.ts
├── pdf/                # SVG→PDF operator conversion, border/background drawing, table border edges, cell diagonals
│   ├── svg-to-pdf-ops.ts
│   ├── draw-border.ts
│   ├── draw-background.ts
│   ├── draw-table-border.ts
│   └── draw-diagonal.ts
└── tiff/               # TIFF-specific operations (gray raw extraction, dimension lookup, composite CMYK trapping)
    ├── tiff-to-gray-raw.ts
    ├── get-tiff-dimensions.ts
    └── composite-trap.ts
```

All functions can be imported directly from the `@paper-gen/imaging` package.

```ts
import { extractClipPathAsSvg, drawBorder, getImageMeta } from '@paper-gen/imaging';
```

---

## EPS Module

### `extractClipPathAsSvg(sourceFilePath: string, strategy: ClipPathStrategy = 'inkscape-threshold'): Promise<string | null>`

Extracts the clipping path from an image file and saves it as a temporary SVG file.

**Extraction order:**
1. **ImageMagick 8BIM** - Extracts Photoshop clipping path metadata (TIFF, PSD, etc.)
2. **Inkscape vector conversion** - Vector path fallback for EPS/AI/PDF/SVG files

The resulting SVG has its `fill`, `stroke`, and `style` attributes removed, so it can be used as a pure opacity mask.

The `strategy` parameter controls the Inkscape fallback:
- `'8bim-only'` - Uses only Photoshop 8BIM metadata. Skips the Inkscape fallback entirely, avoiding the problem where Inkscape SVG conversion of an EPS extracts the whole illustration.
- `'inkscape-threshold'` (default) - Tries 8BIM first, then falls back to Inkscape for vector source files (`.eps`, `.ai`, `.pdf`, `.svg`). Raster formats are never passed to Inkscape.

With `'inkscape-threshold'`, the Inkscape output is validated before use:
- The SVG must contain at least one `<path>`, `<polygon>`, or `<polyline>` tag (otherwise it is treated as a raster wrapper and rejected).
- The `<path>` count must be within `CLIP_PATH_COUNT_THRESHOLD` (100). A higher count means the SVG is an illustration rather than a clip path, so it is rejected.

```ts
type ClipPathStrategy = '8bim-only' | 'inkscape-threshold';
```

**@param** `sourceFilePath` - Absolute path of the source image file
**@param** `strategy` - Clip path extraction strategy (default: `'inkscape-threshold'`)
**@returns** Path of the generated temporary SVG file. `null` if there is no clipping path. The caller must delete the file after use.
**@throws** None - all errors are caught and `null` is returned.

### `extractMaskChannelAsSvg(sourceFilePath: string): Promise<string | null>`

Extracts the extra mask channel from an image and converts it to SVG.

After identifying the colorspace and separating all channels, any channel beyond the standard count (CMYK=4, RGB=3, Grayscale=1) is used as a mask. Extra channels are thresholded and negated, then traced to SVG with Potrace (WASM backend by default, see `tracePbmToSvg`).

**@param** `sourceFilePath` - Absolute path of the source image file
**@returns** Path of the generated temporary SVG file. `null` if there is no extra channel. The caller must delete the file after use.
**@throws** None - all errors are caught and `null` is returned.

### `extractSvgPathData(svgFilePath: string): Promise<string | null>`

Extracts the `d` attribute value of the `<path>` element from an SVG file.

It looks for the `<path d="...">` pattern first, then falls back to a generic `d="..."` pattern if not found.

**@param** `svgFilePath` - Absolute path of the SVG file
**@returns** The `d` attribute value string, or `null` (if the file cannot be read or no match is found)

### `extractSvgPathDataEx(svgFilePath: string): Promise<SvgPathDataEx | null>`

Extracts all `<path>` elements from an SVG file, normalizes them into viewBox-space absolute coordinates, and merges them into a single `d` string.

When Inkscape converts an EPS to SVG, the path `d` coordinates remain in the original PostScript user space and the actual viewBox mapping lives in each `<path>`'s `transform="matrix(...)"` attribute. Potrace moves the coordinate system via the parent `<g>`'s `translate()` + `scale()`. This function parses both forms and normalizes the `d` coordinates to **absolute coordinates in viewBox space**.

Each `<path>` is parsed individually. Concatenating all `d` values at once would make subpaths drift, because per the SVG spec every `m` command after the first is a relative move from the end of the previous subpath.

Extraction steps:
1. Parse the SVG root's `viewBox="x y w h"` (or `width`/`height` fallback)
2. Parse `transform` attributes across the `<g>`/`<path>` hierarchy and compose them into a single affine matrix (supported functions: `matrix`, `translate`, `scale`, `rotate`, `skewX`, `skewY`; unsupported functions make the path be skipped)
3. Parse each `<path>` `d` individually, apply `makeAbsolute`, apply the matrix, and serialize to the M/L/C/Q/Z normal form (H/V become L; S/T are expanded from end points; elliptical arc (A) is skipped)

**@param** `svgFilePath` - Absolute path of the SVG file
**@returns** `{ d, viewBoxWidth, viewBoxHeight }`, or `null` (if the file cannot be read or no valid path is found)

```ts
type SvgPathDataEx = {
  d: string;             // merged path data in viewBox-space absolute coordinates
  viewBoxWidth: number;  // viewBox width (or width attribute fallback)
  viewBoxHeight: number; // viewBox height (or height attribute fallback)
};
```

### `tracePbmToSvg(pbmPath: string, destSvgPath: string): Promise<void>`

Traces a PBM file to an SVG file using the configured Potrace backend.

The backend is selected at runtime via the `POTRACE_BACKEND` environment variable:
- `wasm` (default) - Uses the `potrace-wasm` npm package, tracing in-process with no external binary
- `cli` - Shells out to the system-installed `potrace` binary (`potrace input.pbm -s -o output.svg`)

Both backends produce CLI-compatible SVG output. The caller owns `destSvgPath` and must delete it after use.

**@param** `pbmPath` - Absolute path of the input PBM file (P1/P4 format)
**@param** `destSvgPath` - Absolute path where the SVG output will be written
**@throws** `{Error}` If the underlying backend (exec or WASM) fails

### `resolvePotraceBackend(): PotraceBackend`

Resolves the active Potrace backend from the environment.

Reads `process.env.POTRACE_BACKEND` and falls back to `'wasm'` when unset or empty. Unknown values are treated as `'wasm'` with a warning.

**@returns** The active backend (`'cli'` or `'wasm'`)

```ts
type PotraceBackend = 'cli' | 'wasm';
```

---

## Image Module

### `getImageMeta(inputPath: string): Promise<ImageMeta>`

Reads image metadata (pixel dimensions + DPI) with ImageMagick `identify`.

Returns the width, height, and horizontal resolution of the first frame (`[0]`). If the resolution is in centimeters, it converts it to DPI (`× 2.54`). On lookup failure it returns `{ width: 0, height: 0, dpi: 72 }`.

**@param** `inputPath` - Absolute path of the image file
**@returns** `{ width, height, dpi }`

```ts
type ImageMeta = {
  width: number;   // pixels
  height: number;  // pixels
  dpi: number;     // DPI
};
```

### `getImageMetaExtended(inputPath: string): Promise<ImageMetaExtended>`

Extended version of `getImageMeta` that adds colorspace classification. Uses `magick identify -format "%w|%h|%x|%y|%[colorspace]"` to parse pipe-delimited output. On lookup failure it returns `{ width: 0, height: 0, dpi: 72, colorType: 'RGB' }`.

**@param** `inputPath` - Absolute path of the image file
**@returns** `{ width, height, dpi, colorType }`

```ts
type ColorType = "CMYK" | "GRAY" | "RGB";

type ImageMetaExtended = ImageMeta & {
  colorType: ColorType;
};
```

### `generateThumbnail(inputPath: string, outputPath: string, maxDimension?: number): Promise<string>`

Generates a downscaled thumbnail with ImageMagick `-resize '{max}x{max}>'`. The `>` suffix shrinks only and never enlarges. The output preserves the input's aspect ratio.

**@param** `inputPath` - Absolute path of the source image file
**@param** `outputPath` - Absolute path of the output thumbnail file
**@param** `maxDimension` - Maximum width/height (pixels, default: `512`)
**@returns** `outputPath` (on success)
**@throws** `{Error}` If the ImageMagick command fails

### `convertImageToPdf(inputPath: string, outputPath: string, originalDpi: number): Promise<void>`

Converts an image file (EPS/PDF/TIFF/JPG, etc.) into a single-page PDF.

- **EPS/PDF**: Converted with Ghostscript (`gs`) (`-dEPSCrop`, `-dPDFSETTINGS=/prepress`)
- **Others (TIFF/JPG/PNG)**: Converted with ImageMagick `magick` (CMYK, ZIP compression, trimbox)

**@param** `inputPath` - Absolute path of the source image file
**@param** `outputPath` - Path of the converted PDF file
**@param** `originalDpi` - DPI to use when rasterizing with ImageMagick
**@throws** `{Error}` If Ghostscript or ImageMagick fails to run

### `renderMaskedPng(inputPath: string, outputPath: string, options: RenderMaskedPngOptions = {}): Promise<string>`

Renders a source image (AI/PDF/EPS/SVG/TIFF, etc.) into a masked PNG.

**Mask extraction order:**
1. Clipping path (`extractClipPathAsSvg`)
2. Mask channel (`extractMaskChannelAsSvg`)

If a mask is found, it is composited with the ImageMagick `CopyOpacity` compose operator. Without a mask, the first frame is converted directly to PNG.

When `options.skipPathExtraction` is `true`, clip-path and mask-channel extraction is skipped entirely and a plain first-frame conversion to PNG is performed. Use this for images known to have no clipping path, or when path extraction should be deliberately excluded.

The output PNG uses maximum compression settings (`compression-filter=5`, `compression-level=9`, `compression-strategy=1`).

**@param** `inputPath` - Absolute path of the source image file
**@param** `outputPath` - Absolute path of the output PNG file (must be specified explicitly)
**@param** `options` - Rendering options
**@returns** `outputPath` (on success)
**@throws** `{Error}` If PNG generation fails

```ts
type RenderMaskedPngOptions = {
  /** Skip clip-path/mask extraction and convert the first frame directly (default: false) */
  skipPathExtraction?: boolean;
};
```

---

## TIFF Module

### `tiffToGrayRaw(src: string, dst: string): Promise<void>`

Extracts 8-bit grayscale raw pixel data from a TIFF file. ImageMagick strips the TIFF header and writes only the raw 8-bit gray pixel data. The output is raw bytes with no image format header, suitable for Ghostscript halftone processing.

**@param** `src` - Absolute path of the source TIFF file
**@param** `dst` - Path of the output `.gray` raw data file
**@throws** `{Error}` If the ImageMagick command fails

### `getTiffDimensions(inputPath: string): Promise<{ width: number; height: number }>`

Returns the pixel dimensions of the first frame of a TIFF file. Internally delegates to `getImageMeta`. Throws an error if a dimension is 0 - the TIFF plate workflow requires a fast fail rather than a silent failure.

**@param** `inputPath` - Absolute path of the TIFF file
**@returns** `{ width, height }` (pixels)
**@throws** `{Error}` If width or height is 0

### `trapCompositeCmyk(config: CompositeTrapConfig): Promise<{ C: string; M: string; Y: string; K: string }>`

Composite CMYK trapping engine for print workflows. Operates on a CMYK composite TIFF (from tiffscaled32) before channel separation, using ImageMagick morphology. Implements three features that Ghostscript CapTrap lacks:

1. **Step limit** - Skips trapping where the neutral density (ND) difference between adjacent pixels is below a threshold, preventing unnecessary traps between similar colors.
2. **Centerline trap** - When two adjacent colors have similar ND, both spread half the trap width toward the boundary (bilateral) instead of one side spreading the full width.
3. **K keepaway** - In near-black regions (K ≥ 90%), CMY support colors are choked (eroded) inward from the K edge to prevent visible color fringing on rich black boundaries.

**Pipeline:**
1. Separates the composite into C/M/Y/K 8-bit grayscale plates (`plate_Cyan.tif`, `plate_Magenta.tif`, `plate_Yellow.tif`, `plate_Black.tif` in `workDir`)
2. Computes the ND map: `ND = 0.61*C + 0.76*M + 0.16*Y + 1.70*K` (normalized 0-255)
3. Applies K keepaway (erodes CMY plates at near-black K boundaries)
4. Traps each lighter→darker ink pair (C→M, C→K, M→K, Y→C, Y→M, Y→K): the lighter ink spreads into the darker ink's boundary, with the trap zone gated by the step-limit mask and the centerline mask
5. Returns the four trapped plate paths

All intermediate masks are 1-bit TIFFs for minimal I/O.

**@param** `config` - Composite trap configuration
**@returns** Object with the C, M, Y, K trapped plate TIFF paths
**@throws** `{Error}` If any ImageMagick command fails

```ts
type CompositeTrapConfig = {
  compositePath: string;  // CMYK composite TIFF path (from tiffscaled32)
  workDir: string;         // directory for intermediate and output files
  trapWidth?: number;      // full trap width in pixels (default: 7, ≈0.15mm at 1200 DPI)
};
```

---

## PDF Module

### `transformSvgPathToPdfOps(d: string, transX: (x: number) => number, transY: (y: number) => number): PDFOperator[]`

Converts an SVG path `d` attribute into pdf-lib `PDFOperator[]`.

It parses with `svg-path-parser`, converts to absolute coordinates with `makeAbsolute`, and maps each command to the corresponding PDF operator. The `transX`/`transY` transform functions are applied immediately to handle the Y-axis flip and offset, so the resulting operators can be used on a page directly.

**Handled commands:**
- `M` (moveto), `L` (lineto), `H`/`V` (horizontal/vertical lineto, mapped to `L`), `Z` (closepath)
- `C` (cubic Bezier)
- `S` (smooth cubic) - the first control point is the reflection of the previous curve's second control point about the current point (SVG spec)
- `Q` (quadratic) - converted to cubic Bezier (`cp1 = cur + 2/3 * (cp - cur)`, `cp2 = end + 2/3 * (cp - end)`)
- `T` (smooth quadratic) - the control point is the reflection of the previous Q/T control point, then converted to cubic
- `A` (elliptical arc) - skipped, not converted

**@param** `d` - SVG path `d` attribute string
**@param** `transX` - X coordinate transform function (for coordinate system conversion)
**@param** `transY` - Y coordinate transform function (Y-axis flip + offset)
**@returns** pdf-lib `PDFOperator[]`. An empty array on parse failure or empty input.

### `drawBorder(page: PDFPage, config: DrawBorderConfig): void`

Draws a box border on a PDF page.

`rect` is the box position/size in **mm** (same shape as `PrintPostDataRect`), and `width` is the border thickness in mm. Each unit is converted to pt internally (`MM_TO_PT = 72 / 25.4`).

The border is drawn as four line segments (top/bottom/left/right) using `LineCapStyle.Butt`. If `style` is `'dashed'` or `'dotted'`, a `dashArray` is set.

**@param** `page` - The PDF page to draw the border on (`pdf-lib` `PDFPage`)
**@param** `config` - Border configuration

```ts
type CMYKColor = {
  c: number;  // 0-255
  m: number;
  y: number;
  k: number;
};

type BorderWidth = {
  top: number;     // mm
  bottom: number;  // mm
  left: number;    // mm
  right: number;   // mm
};

type BorderStyle = 'solid' | 'dashed' | 'dotted';

type DrawBorderConfig = {
  color: CMYKColor;              // { c, m, y, k } (0-255)
  rect: { x: number; y: number; width: number; height: number };  // mm
  style: BorderStyle;
  width: BorderWidth;            // mm
};
```

### `drawBackground(page: PDFPage, config: DrawBackgroundConfig): void`

Draws a (optionally semi-transparent) background rectangle on a PDF page.

`rect` is in mm and converted to pt internally, with the Y axis flipped for the PDF coordinate system (bottom-left origin). `opacity` is passed directly to pdf-lib `drawRectangle`, which applies it as a PDF `ExtGState` fill alpha (`ca`) constant.

Uses the same coordinate conversion as `drawBorder`, so calling `drawBackground` first and then `drawBorder` with the same `rect` fills the background inside the border.

**@param** `page` - The PDF page to draw the background on (`pdf-lib` `PDFPage`)
**@param** `config` - Background configuration

```ts
type DrawBackgroundConfig = {
  color: CMYKColor;                                                    // background color
  rect: { x: number; y: number; width: number; height: number };       // mm
  opacity?: number;  // 0-1 (1/undefined = opaque, 0 = fully transparent, 0.5 = semi-transparent)
};
```

### `drawTableBorderEdges(page: PDFPage, config: DrawTableBorderEdgesConfig): void`

Draws table border edges on a PDF page.

Each edge is a border line segment in absolute mm coordinates (same structure as `layout-element`'s `PrintPostBorderEdge`, produced by `TableBorderStore.toSegments()`). `x`/`y` are the border face's start coordinates (cell boundary). Outer/inner border alignment is computed from `lineIndex` together with `rowCount`/`colCount` (EDITING_TABLE.md rule 9.4):

- Outer top/left (`lineIndex === 0`): the border is drawn only toward the table interior (start coordinate kept, thickness expands inward)
- Outer bottom/right (`lineIndex === rowCount`/`colCount`): the border is drawn only toward the table interior (start coordinate pushed back by the thickness)
- Inner: the border is split evenly around the cell boundary (start coordinate pushed back by half the thickness)

Coordinates are converted with the same `MM_TO_PT` as `drawBorder`, with the Y axis flipped. Edges with `width <= 0` are skipped.

**@param** `page` - The PDF page to draw the edges on (`pdf-lib` `PDFPage`)
**@param** `config` - Edge drawing configuration

```ts
type TableBorderEdge = {
  direction: 'horizontal' | 'vertical';
  x: number;         // start X (mm, absolute)
  y: number;         // start Y (mm, absolute)
  length: number;    // edge length (mm)
  width: number;    // border thickness (mm)
  color: CMYKColor;
  style: 'solid' | 'dotted' | 'dashed';
  lineIndex: number; // grid line index (horizontal: 0~rowCount, vertical: 0~colCount)
};

type DrawTableBorderEdgesConfig = {
  edges: TableBorderEdge[];
  rowCount: number;  // table row count (for outer bottom border detection)
  colCount: number;  // table column count (for outer right border detection)
};
```

### `drawDiagonals(page: PDFPage, config: DrawDiagonalsConfig): void`

Draws cell diagonals on a PDF page.

Each diagonal is drawn inside a cell and is not shared with borders (same structure as `layout-element`'s `PrintPostDiagonal`). `direction` `'tl-br'` means top-left→bottom-right, `'tr-bl'` means top-right→bottom-left. `x1`/`y1`/`x2`/`y2` are absolute mm coordinates (document space), and `width` is also in mm.

Coordinates are converted with the same `MM_TO_PT` as `drawBorder`, with the Y axis flipped. Diagonals with `width <= 0` are skipped.

**@param** `page` - The PDF page to draw the diagonals on (`pdf-lib` `PDFPage`)
**@param** `config` - Diagonal drawing configuration

```ts
type TableDiagonal = {
  direction: 'tl-br' | 'tr-bl';
  x1: number;   // start X (mm, absolute)
  y1: number;   // start Y (mm, absolute)
  x2: number;   // end X (mm, absolute)
  y2: number;   // end Y (mm, absolute)
  width: number; // line thickness (mm)
  color: CMYKColor;
};

type DrawDiagonalsConfig = {
  diagonals: TableDiagonal[];
};
```

### `drawTextDecorations(page: PDFPage, config: DrawTextDecorationsConfig): void`

Draws text decoration line segments (underline/strikethrough) on a PDF page.

Each decoration is an opaque filled rectangle in absolute mm coordinates (same structure as `layout-element`'s `PrintPostDecoration`, produced by `ParagraphEngine._computeDecorations()`). `y` is the absolute top (mm, document space), so the segment's bottom edge maps to `pdfHeightPt - (y + height) × MM_TO_PT` — the same conversion convention as `drawBorder`/`drawBackground`. Segments with `height <= 0` or `width <= 0` are skipped.

**@param** `page` - The PDF page to draw the decorations on (`pdf-lib` `PDFPage`)
**@param** `config` - Decoration drawing configuration

```ts
type TextDecoration = {
  kind: 'underline' | 'breakline';
  x: number;     // segment start X (mm, absolute)
  y: number;     // segment top Y (mm, absolute)
  width: number; // segment length (mm)
  height: number; // line thickness (mm)
  color: CMYKColor;
};

type DrawTextDecorationsConfig = {
  decorations: TextDecoration[];
};
```

---

## Dependencies

### Runtime

| Package           | Purpose                                 |
| ----------------- | --------------------------------------- |
| `@paper-gen/core` | Logger (`createLogger`), temp dir (`getTempDir`) |
| `pdf-lib`         | PDF operator generation, border/background/diagonal drawing |
| `potrace-wasm`    | PBM → SVG tracing (default Potrace backend) |
| `svg-path-parser` | SVG path `d` attribute parsing          |

### External CLI tools

The functions in this package call the following CLI tools internally. They must be installed on the system.

| Tool        | Functions used                                                                                                                            |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| ImageMagick | `extractClipPathAsSvg`, `extractMaskChannelAsSvg`, `getImageMeta`, `getImageMetaExtended`, `generateThumbnail`, `convertImageToPdf`, `renderMaskedPng`, `tiffToGrayRaw`, `trapCompositeCmyk` |
| Ghostscript | `convertImageToPdf` (for EPS/PDF input)                                                                   |
| Inkscape    | `extractClipPathAsSvg` (vector fallback)                                                                  |
| Potrace     | `tracePbmToSvg` (PBM → SVG tracing, optional: only used when `POTRACE_BACKEND=cli`; the default WASM backend requires no external binary) |