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
├── pdf/                # SVG→PDF operator conversion, border drawing
│   ├── svg-to-pdf-ops.ts
│   └── draw-border.ts
└── tiff/               # TIFF-specific operations (gray raw extraction, dimension lookup)
    ├── tiff-to-gray-raw.ts
    └── get-tiff-dimensions.ts
```

All functions can be imported directly from the `@paper-gen/imaging` package.

```ts
import { extractClipPathAsSvg, drawBorder, getImageMeta } from '@paper-gen/imaging';
```

---

## EPS Module

### `extractClipPathAsSvg(sourceFilePath: string): Promise<string | null>`

Extracts the clipping path from an image file and saves it as a temporary SVG file.

**Extraction order:**
1. **ImageMagick 8BIM** - Extracts Photoshop clipping path metadata (TIFF, PSD, etc.)
2. **Inkscape vector conversion** - Vector path fallback for EPS/AI/PDF/SVG files

The resulting SVG has its `fill`, `stroke`, and `style` attributes removed, so it can be used as a pure opacity mask.

**@param** `sourceFilePath` - Absolute path of the source image file
**@returns** Path of the generated temporary SVG file. `null` if there is no clipping path. The caller must delete the file after use.
**@throws** None - all errors are caught and `null` is returned.

### `extractMaskChannelAsSvg(sourceFilePath: string): Promise<string | null>`

Extracts the extra mask channel from an image and converts it to SVG.

After identifying the colorspace and separating all channels, any channel beyond the standard count (CMYK=4, RGB=3, Grayscale=1) is used as a mask. Extra channels are thresholded and negated, then traced to SVG with Potrace.

**@param** `sourceFilePath` - Absolute path of the source image file
**@returns** Path of the generated temporary SVG file. `null` if there is no extra channel. The caller must delete the file after use.
**@throws** None - all errors are caught and `null` is returned.

### `extractSvgPathData(svgFilePath: string): Promise<string | null>`

Extracts the `d` attribute value of the `<path>` element from an SVG file.

It looks for the `<path d="...">` pattern first, then falls back to a generic `d="..."` pattern if not found.

**@param** `svgFilePath` - Absolute path of the SVG file
**@returns** The `d` attribute value string, or `null` (if the file cannot be read or no match is found)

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

### `renderMaskedPng(inputPath: string, outputPath: string): Promise<string>`

Renders a source image (AI/PDF/EPS/SVG/TIFF, etc.) into a masked PNG.

**Mask extraction order:**
1. Clipping path (`extractClipPathAsSvg`)
2. Mask channel (`extractMaskChannelAsSvg`)

If a mask is found, it is composited with the ImageMagick `CopyOpacity` compose operator. Without a mask, the first frame is converted directly to PNG.

The output PNG uses maximum compression settings (`compression-filter=5`, `compression-level=9`, `compression-strategy=1`).

**@param** `inputPath` - Absolute path of the source image file
**@param** `outputPath` - Absolute path of the output PNG file (must be specified explicitly)
**@returns** `outputPath` (on success)
**@throws** `{Error}` If PNG generation fails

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

---

## PDF Module

### `transformSvgPathToPdfOps(d: string, transX: (x: number) => number, transY: (y: number) => number): PDFOperator[]`

Converts an SVG path `d` attribute into pdf-lib `PDFOperator[]`.

It parses with `svg-path-parser`, converts to absolute coordinates with `makeAbsolute`, and maps each command (M/L/C/Q/Z) to the corresponding PDF operator. The `transX`/`transY` transform functions are applied immediately to handle the Y-axis flip and offset, so the resulting operators can be used on a page directly.

Quadratic Bezier (Q) is converted to Cubic Bezier (C).

**@param** `d` - SVG path `d` attribute string
**@param** `transX` - X coordinate transform function (for coordinate system conversion)
**@param** `transY` - Y coordinate transform function (Y-axis flip + offset)
**@returns** pdf-lib `PDFOperator[]`. An empty array on parse failure or empty input.

### `drawBorder(page: PDFPage, config: DrawBorderConfig): void`

Draws a box border on a PDF page.

`rect` is the box position/size in CSS pixels, and `width` is the border thickness in mm. Each unit is converted to pt internally.

The border is drawn as four line segments (top/bottom/left/right) using `LineCapStyle.Butt`. If `style` is `'dashed'` or `'dotted'`, a `dashArray` is set.

**@param** `page` - The PDF page to draw the border on (`pdf-lib` `PDFPage`)
**@param** `config` - Border configuration

```ts
type DrawBorderConfig = {
  color: CMYKColor;              // { c, m, y, k } (0-255)
  rect: { x: number; y: number; width: number; height: number };  // CSS px
  style: 'solid' | 'dashed' | 'dotted';
  width: { top: number; bottom: number; left: number; right: number };  // mm
};
```

---

## Dependencies

### Runtime

| Package           | Purpose                                 |
| ----------------- | --------------------------------------- |
| `@paper-gen/core` | Logger (`createLogger`)                 |
| `pdf-lib`         | PDF operator generation, border drawing |
| `svg-path-parser` | SVG path `d` attribute parsing          |

### External CLI tools

The functions in this package call the following CLI tools internally. They must be installed on the system.

| Tool        | Functions used                                                                                            |
| ----------- | --------------------------------------------------------------------------------------------------------- |
| ImageMagick | `extractClipPathAsSvg`, `extractMaskChannelAsSvg`, `getImageMeta`, `convertImageToPdf`, `renderMaskedPng` |
| Ghostscript | `convertImageToPdf` (for EPS/PDF input)                                                                   |
| Inkscape    | `extractClipPathAsSvg` (vector fallback)                                                                  |
| Potrace     | `extractMaskChannelAsSvg` (PBM → SVG tracing)                                                             |