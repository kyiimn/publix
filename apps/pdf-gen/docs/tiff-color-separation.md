# paper-gen TIFF Color Separation Technical Guide

> This document describes the complete pipeline in the `apps/pdf-gen` package of the `paper-gen` project that converts a press PDF into 1-bit halftoned TIFF plates (C, M, Y, K for CMYK pages, or a single B plate for GRAY pages).
>
> It is written in enough detail that a developer who reads it can rebuild the system from scratch.

---

## 1. Pipeline Overview

The TIFF separation branch processes jobs that enter the `TIFF` status from the print-control monitoring (PrintControl) system. It takes the print-ready PDF produced in the press-PDF stage as input and produces the separated TIFF plates used for newspaper printing plates (CTP plates).

The `tiff` operation (CapTrap mode) and the `tiff2` operation (custom trapping engine mode) share the same input status and output rules; they differ only in how trapping is performed (see §18). The color mode is selected per job by the `colorType` field of the PrintControl target:

- **CMYK mode** (`colorType` is `CMYK` or `RGB`): renders a CMYK composite with the `tiffscaled32` device, applies in-RIP trapping, then separates the channels into four plates (C/M/Y/K).
- **GRAY mode** (`colorType` is `GRAY`): renders a single grayscale plate with the `tiffgray` device (one B plate, no trapping).

The overall flow (CMYK mode) is as follows.

```
[PrintControl: TIFF] --(1)--> [status: TIFF_GEN]
                |
                v
[press-pdf/{companyUid}/{yyyy}/{MM}/{dd}/{uid}.pdf] --(2)--> [read PDF]
                |
                v
[Step 1: Contone rendering + in-RIP trapping] -- gs tiffscaled32, 1200 DPI, ICC profile
                |
                +--> temp_composite.tif (single CMYK composite)
                |
                v
[Step 1.5: Channel separation] -- ImageMagick -channel {C|M|Y|K} -separate
                |
                +--> temp_plate_Cyan.tif
                +--> temp_plate_Magenta.tif
                +--> temp_plate_Yellow.tif
                +--> temp_plate_Black.tif
                (temp_composite.tif is deleted after separation)
                |
                v
[Step 2: RAW extraction] -- @paper-gen/imaging tiffToGrayRaw(), 8-bit grayscale raw
                |
                +--> temp_plate_Cyan.gray
                +--> temp_plate_Magenta.gray
                +--> temp_plate_Yellow.gray
                +--> temp_plate_Black.gray
                |
                v
[Step 3: Halftoning / Screening] -- gs tiffg4, PostScript halftone
                |
                +--> output_Cyan.tif
                +--> output_Magenta.tif
                +--> output_Yellow.tif
                +--> output_Black.tif
                |
                v
[Output save] -- only when enableTiff + LOCAL
                |
                v
[status: COMPLETE, psAt timestamp recorded]
```

In GRAY mode, Step 1 renders `temp_composite.tif` as a single grayscale image with `tiffgray`, Step 1.5 is skipped, and the composite file itself is the B plate source (`temp_plate.tif`).

The purpose of each stage in one line:

| Stage | Tool | Purpose |
|-------|------|---------|
| Step 1 | Ghostscript `tiffscaled32` (CMYK) / `tiffgray` (GRAY) | Renders the press PDF into a contone composite TIFF with ICC-based color conversion, black overprint, and in-RIP trapping (CMYK only). |
| Step 1.5 | ImageMagick `magick -channel {C\|M\|Y\|K} -separate` | Splits the CMYK composite into four 8-bit grayscale plate TIFFs (CMYK mode only). |
| Step 2 | `@paper-gen/imaging` `tiffToGrayRaw()` (ImageMagick `magick`) | Extracts headerless 8-bit grayscale raw pixel data from each plate TIFF. |
| Step 3 | `@paper-gen/imaging` `getTiffDimensions()` + Ghostscript `tiffg4` + PostScript | Halftones each channel to 1-bit with per-plate optimized frequencies, rational-tangent angles, and an elliptical dot SpotFunction. |
| Output | `@paper-gen/storage` | When LOCAL is configured, saves as `output/{companyUid}/tiff/{filename}_{C/M/Y/K}.tif` (CMYK) or `{filename}_B.tif` (GRAY). |

---

## 2. Job Start and Status Management

### 2.1 PrintControl Query

`fetchPrintControl('TIFF')` queries the single oldest row with `status = 'TIFF'` from the Prisma `printControl` table, ordered by `pressedAt`.

The returned `PrintControlTarget` object contains the following fields.

| Field | Meaning |
|-------|---------|
| `uid` | Unique ID of the PrintControl row |
| `version` | Optimistic lock version |
| `companyUid` | Company UID (`publish → media → company`) |
| `pubDate` | Publish date (YYYYMMDD) |
| `output` | Output settings (enableTiff, tiffTarget, etc.) |
| `mediaId` | Media ID |
| `editionId` | Edition ID |
| `sectionCode` | Section code |
| `regionCode` | Region code |
| `adRegionCode` | Ad region code (null when absent) |
| `page` | Page number |
| `colorType` | Page color type (`plan.colorType`). Drives the CMYK/GRAY mode selection in Step 1: `GRAY` selects the single B plate mode, everything else selects the CMYK four-plate mode. |

### 2.2 Status Transition

```text
TIFF -> TIFF_GEN -> COMPLETE
           |
           +-> ERROR (on exception)
```

`updateStatus(uid, status, version, extra?)` updates with the `version` condition to prevent concurrency conflicts.
`psAt` is recorded when the pipeline finishes normally through Step 3.
On exception, `updateStatusWithError` records the `ERROR` status.

---

## 3. Input PDF Path

The press PDF is stored in storage under the following rule.

```text
press-pdf/{companyUid}/{yyyy}/{MM}/{dd}/{uid}.pdf
```

`buildStoragePath('press-pdf', target.companyUid, target.uid, 'pdf', { pubDate: target.pubDate })` builds this path, and `storage.getPath(...)` resolves the actual filesystem path.

The TIFF stage assumes the press PDF already exists.
The logic that generates the press PDF itself is outside the scope of this document.

---

## 4. Step 1: Contone Rendering + In-RIP Trapping

### 4.1 Executed Command (CMYK mode)

```bash
gs \
  -sDEVICE=tiffscaled32 \
  -dNOPAUSE -dBATCH -dNOSAFER \
  -r1200 \
  -dTextAlphaBits=1 \
  -dGraphicsAlphaBits=1 \
  -sCompression=lzw \
  -sDefaultCMYKProfile="/abs/path/to/WAN-IFRAnewspaper26v5.icc" \
  -sOutputICCProfile="/abs/path/to/WAN-IFRAnewspaper26v5.icc" \
  -dRenderIntent=1 \
  -dUseCIEColor=true \
  -dBlackText=true \
  -dKPreserve=2 \
  -dOverprint=/enable \
  -dOPM=1 \
  -dTrapX=7 -dTrapY=7 \
  -dDownScaleFactor=1 \
  -sOutputFile="temp_composite.tif" \
  -c "<< /TrapOrder [3 1 0 2] >> setpagedevice" \
  -f input.pdf
```

In GRAY mode the device is `tiffgray`, the output ICC profile is `WAN-IFRAnewspaper26v5_gr.icc`, and only `-dBlackText=true` is passed as the extra argument: the KPreserve/Overprint/OPM/TrapX/TrapY options only matter for CMYK four-plate separation, and the TrapOrder `setpagedevice` call is omitted (trapping is disabled).

> **Note**: `-dTrapX`/`-dTrapY` and the `-c` TrapOrder are the automatic trapping (CapTrap) activation options.
> They only work when Ghostscript is built with the `ENABLE_TRAPPING` flag.
> In a build without it, these options are silently ignored. See §4.5 for how to verify the build.

### 4.2 The `tiffscaled32` / `tiffgray` Devices

`-sDEVICE=tiffscaled32` renders the input PDF into a single CMYK composite TIFF (four channels in one file). Unlike `tiffsep`, which writes one file per channel, the composite is a single file, so the channels are separated in a follow-up step (Step 1.5).

`-sDEVICE=tiffgray` renders the input PDF into a single 8-bit grayscale TIFF. It is used for GRAY pages, where the output is one B plate.

For a one-page input, Step 1 produces the following files.

| File | Meaning |
|------|---------|
| `temp_composite.tif` | CMYK composite (CMYK mode) or grayscale plate image (GRAY mode, named `temp_composite.tif` at render time) |

### 4.3 Key Options Explained

#### `-r1200`

Sets the output resolution to 1200 DPI.
This is the standard resolution for newspaper CTP output.
At 1200 DPI with 100 LPI, each halftone cell uses a 12x12 pixel block, giving about 145 gray levels (1200 / 100 = 12).

#### `-dTextAlphaBits=1` / `-dGraphicsAlphaBits=1`

Turns off anti-aliasing.
With a value of 4, text and graphic edges get gray pixels, which later produce unwanted fringing dots around glyphs during 1-bit halftoning.
For a clean 1-bit TIFF, the input data must have sharp staircase edges.

#### `-sCompression=lzw`

Applies lossless LZW compression.
The temporary contone TIFF is large, so compression is required.
Lossy compression such as JPEG is not used because it adds noise to the halftone.

#### `-sDefaultCMYKProfile` / `-sOutputICCProfile`

Applies the WAN-IFRA newspaper ICC profile to both the input PDF and the output TIFF.
CMYK mode uses `WAN-IFRAnewspaper26v5.icc` for both; GRAY mode uses `WAN-IFRAnewspaper26v5.icc` as the input CMYK profile and `WAN-IFRAnewspaper26v5_gr.icc` as the output profile.
Profile paths must be absolute.

#### `-dRenderIntent=1`

Sets the rendering intent to Relative Colorimetric.
It preserves hue relationships when converting wide gamuts such as RGB into the narrow newspaper CMYK gamut.

#### `-dUseCIEColor=true`

Uses CIE-based color spaces.
Color conversion and overprint computation are more stable even for PDFs containing spot colors or RGB data.

#### `-dBlackText=true`

Directs pure black text onto the K (Black) plate only.
This prevents RGB 0,0,0 text or K100% text from spreading onto the C, M, Y plates.
It is also essential in GRAY mode, rendering black text as pure black (255) without ICC conversion.

#### `-dKPreserve=2`

Black Preservation mode.
Black components are preserved in the K channel as much as possible instead of being decomposed into four-color rich black.

#### `-dOverprint=/enable` / `-dOPM=1`

Enables overprint and sets Overprint Mode to 1.
This makes a K100% object print on top of underlying objects instead of knocking them out, guaranteeing that black text does not punch white holes in color backgrounds.

#### `-dDownScaleFactor=1`

Disables the device's default downsampling so the composite is rendered at the full 1200 DPI raster.

#### `-dNOPAUSE -dBATCH -dNOSAFER`

- `-dNOPAUSE`: no interactive pause per page.
- `-dBATCH`: exits Ghostscript after processing.
- `-dNOSAFER`: lifts filesystem access restrictions. Needed to read the ICC profiles and the PDF file freely.

#### `-dTrapX=7` / `-dTrapY=7` (CapTrap automatic trapping)

**What is trapping?**

In offset printing, the CMYK plates are separated onto separate plates and printed in sequence. When the registration of the plates is not perfect, tiny misalignment occurs at the boundaries of adjacent colors. This misalignment causes **white gaps** or **visible color shifts (misregistration)**. On high-speed web offset presses (15,000 to 70,000 copies per hour), pin misalignment of about ±0.1 to 0.2mm always occurs due to paper shrinkage/expansion, machine vibration, and plate mounting tolerance.

Trapping compensates for this misalignment in advance by slightly expanding the **lighter ink toward the darker ink** at adjacent color boundaries so they overlap. Even if the pins slip slightly after printing, the overlap (trap) fills the white gap so it stays invisible.

```
Perfect registration          Pin misalignment (no trap)      After trapping
┌──────────┐                ┌──────────┐                  ┌──────────┐
│  Cyan    │                │  Cyan    │                  │  Cyan    │
│ ░░░░░░░░ │                │ ░░░░░░░░ │                  │ ░░░░░░░░ │
│          │                │          │ ← white gap      │ ░░░░░░░░ │ ← overlap (trap)
│          │                │          │                  │ Magenta  │
│ Magenta  │                │ Magenta  │                  │ ████     │
│ ████████ │                │ ████████ │                  │ ████████ │
└──────────┘                └──────────┘                  └──────────┘
Cyan and Magenta             Tiny misalignment              Cyan expands slightly
mesh exactly                  creates a white gap           at the boundary to overlap
```

Trap width depends on the printing method and paper:

| Printing method       | Standard trap width | Notes |
| --------------------- | ------------------- | ----- |
| Web offset newspaper  | 0.10~0.15mm         | High-speed printing, high newsprint absorbency |
| Sheet-fed commercial  | 0.05~0.08mm         | High precision, coated paper |
| Flexo                 | 0.15~0.25mm         | Large misalignment, needs high traps |

**Trapping in the current implementation**

`-dTrapX`/`-dTrapY` specify the maximum X/Y offset of Ghostscript's built-in bitmap trapping engine (CapTrap) in pixels. Available on the `tiffsep`, `tiffscaled32`, and `psdcmyk` devices, it inspects the `±TrapX` × `±TrapY` area around each pixel of the rendered bitmap and creates traps so the lighter ink spreads toward the darker ink.

- **Newspaper 100 LPI standard trap width**: 0.15mm (web offset newspaper)
- **1200 DPI conversion**: 0.15mm ≈ 7.1px. CapTrap's TrapX/TrapY correspond to the **full trap width**, so `TrapX=7 TrapY=7` gives an actual trap width of ≈ 0.15mm.
- **Verification thresholds (fixed)**: `shadow_here` = `min_v < 0.8 * v && min_v < v - 16`, `trap_here` = `v < 0.8 * max_v` (0~255 scale, fixed in the source code)

**Activation condition**: Ghostscript must be built with the `ENABLE_TRAPPING` macro.
Distribution packages often exclude this code to avoid trapping patent risk.
See §4.5 for how to check whether it is active.

**Limitations (weaknesses vs commercial RIPs)**

CapTrap only supports raster (bitmap) trapping. Concrete weaknesses compared to commercial RIPs (Harlequin TrapPro, Kodak Prinergy PDF Trapper, etc.) are as follows.

| Item | Commercial RIP | This implementation (CapTrap) |
| ---- | ------------- | ---------------------------- |
| Trap method | Vector + raster hybrid | Raster (bitmap) only |
| Trap width tuning | Tunable per press in 0.05~0.1mm steps | 0.15mm fixed (TrapX/Y=7px at 1200 DPI) |
| Thresholds | Configurable (per color pair, per press) | Fixed in source code (`0.8 × ratio`, `-16`) |
| Sliding traps | Supported (gradual traps at gradient boundaries) | Not supported |
| Trap color reduction | Configurable 0~100% (prevents excess inking) | Not supported |
| Vector trap precision | Computes object boundaries exactly at vector level | Judged only in rendered bitmap pixels (pixel boundary alignment) |
| Per-color-pair rules | Different trap settings per color combination (C-M, M-Y, etc.) | Same rule applied to all color boundaries |
| Ink spread simulation | Simulates press ink characteristics for optimal traps | Simple brightness comparison only |

The thresholds are fixed in the source code, so tuning to environmental characteristics such as the 26% dot gain of newsprint is impossible. However, K100 text/objects are already protected by `-dBlackText=true`/`-dKPreserve=2`/`-dOverprint=/enable`/`-dOPM=1`, so CapTrap only needs to cover C/M/Y boundaries, and the 26% dot gain of newsprint compensates for small gaps on its own, so excessive traps are unnecessary. It is far more effective than nothing.

#### `-c "<< /TrapOrder [3 1 0 2] >> setpagedevice"` (ink processing order)

Specifies the order in which CapTrap processes each CMYK channel. Index: `0=C, 1=M, 2=Y, 3=K`.
`[3 1 0 2]` = K → M → C → Y order (dark color → light color).
When creating traps so the lighter ink spreads toward the darker ink, the darker ink is processed first to serve as the reference.
If spot colors are present, their indices are appended after the array in light order.

### 4.4 Data Produced by Step 1

For a one-page input, Step 1 produces a single `temp_composite.tif` (CMYK composite in CMYK mode, grayscale image in GRAY mode). The composite is an intermediate file: in CMYK mode it is split into four plate files in Step 1.5 and then deleted; in GRAY mode it is renamed/used as the plate source (`temp_plate.tif`) and kept until after Step 2.

### 4.5 How to Verify CapTrap Build Activation

Ghostscript distribution packages are sometimes built without `ENABLE_TRAPPING` to avoid trapping patent risk.
Check activation in the following order.

#### 4.5.1 Symbol inspection (most decisive)

Check whether the `claptrap` symbols are compiled into `libgs.so`.

```bash
# The actual code lives in libgs.so, not /usr/bin/gs
strings /usr/lib/libgs.so.10 | grep -i -E "claptrap|trap_here|shadow_here"
```

If `ClapTrap`, `liner_claptrap`, `ClapTrap linebuf`, etc. are printed, the trapping code is compiled in.

#### 4.5.2 Inducing a parameter validation error

Pass a negative TrapX to check whether the validation logic is alive.

```bash
gs -sDEVICE=tiffscaled32 -dTrapX=-1 -dTrapY=-1 -o /tmp/test.tif -c "showpage"
```

- **Enabled build**: `Unrecoverable error: rangecheck in .putdeviceprops` error occurs
  (the `Trapping range must be >= 0` validation in `claptrap.c` runs)
- **Disabled build**: exits without error (the TrapX parameter is silently ignored as an unknown value)

#### 4.5.3 Patent risk

The warning stated in the official Artifex documentation:

> *"Trapping is a technology area encumbered by many patents. You bear full responsibility for choosing to build with ENABLE_TRAPPING."*

Most of the 1990s trapping patents (Xerox, Adobe, Scitex, etc.) have passed their 20-year expiration,
but applicability in your jurisdiction must be decided after legal review.

---

## 5. Step 1.5: Channel Separation (CMYK only)

The `tiffscaled32` device writes all four CMYK channels into one TIFF, so the channels are separated into individual files with ImageMagick.

```typescript
const separateChannels = async (compositePath, workDir, plates) => {
  const channelMap = { Cyan: 'C', Magenta: 'M', Yellow: 'Y', Black: 'K' };
  for (const plate of plates) {
    const ch = channelMap[plate.name] ?? 'C';
    const outPath = join(workDir, `temp_plate_${plate.name}.tif`);
    await execAsync(`magick "${compositePath}" -channel ${ch} -separate +channel "${outPath}"`);
  }
};
```

Equivalent CLI command:

```bash
magick "temp_composite.tif" -channel C -separate +channel "temp_plate_Cyan.tif"
magick "temp_composite.tif" -channel M -separate +channel "temp_plate_Magenta.tif"
magick "temp_composite.tif" -channel Y -separate +channel "temp_plate_Yellow.tif"
magick "temp_composite.tif" -channel K -separate +channel "temp_plate_Black.tif"
```

Each output is an 8-bit grayscale TIFF. After separation, the composite `temp_composite.tif` is deleted to save disk space. GRAY mode skips this step entirely.

---

## 6. Step 2: RAW Data Extraction

### 6.1 ImageMagick Conversion

Each plate TIFF is converted into headerless 8-bit grayscale raw data.
The `tiffToGrayRaw()` function of the `@paper-gen/imaging` package is used.

```typescript
import { tiffToGrayRaw } from '@paper-gen/imaging';

await tiffToGrayRaw(src, dst);
// internally runs `magick "${src}" -depth 8 gray:"${dst}"`
```

`-depth 8` makes each pixel one byte (0~255) of grayscale.
The `gray:` prefix outputs pure pixel data without a TIFF header.

### 6.2 Processing Logic

```typescript
import { tiffToGrayRaw } from '@paper-gen/imaging';

for (const plate of mode.plates) {
  const src = mode.getPlateSrc(workDir, plate);
  const dst = join(workDir, `temp_plate_${plate.name}.gray`);
  try {
    await tiffToGrayRaw(src, dst);
    if (mode.deleteSrcAfterExtract) {
      await unlink(src).catch(() => {});
    }
  } catch {
    await execAsync(`touch "${dst}"`);
  }
}
```

In CMYK mode (`deleteSrcAfterExtract: true`) the source plate TIFF is deleted after extraction to save disk space. In GRAY mode (`deleteSrcAfterExtract: false`) the source is kept because `getTiffDimensions()` must measure its size in Step 3.

If a plate file does not exist because the color is absent from the PDF, the exception is caught and a zero-byte file is created.
This prevents the pipeline from stopping at the screening stage due to a missing color plate.

### 6.3 RAW Data Format

| Item | Value |
|------|-------|
| File extension | `.gray` |
| Header | None |
| Channels | 1 (grayscale) |
| Bit depth | 8-bit |
| Pixel value | 0 = white paper, 255 = maximum ink |
| Scan direction | top-down (from top-left to bottom-right) |

---

## 7. Step 3: Halftoning / Screening

### 7.1 Measuring Image Dimensions

The pixel size of the final output is measured from a plate TIFF.
In CMYK mode the measurement is taken from `temp_plate_Cyan.tif`, the first plate produced by Step 1.5 (the composite was deleted in Step 1.5). In GRAY mode it is taken from `temp_plate.tif`, the plate source kept by Step 2.

The `getTiffDimensions()` function of the `@paper-gen/imaging` package is used.

```typescript
import { getTiffDimensions } from '@paper-gen/imaging';

const dimPath = mode === CMYK_MODE
  ? join(workDir, `temp_plate_${CMYK_PLATES[0].name}.tif`)   // temp_plate_Cyan.tif
  : join(workDir, 'temp_plate.tif');
const { width, height } = await getTiffDimensions(dimPath);
// internally runs `magick identify -format "%w %h" "<file>"`
```

The measured `width` and `height` are used for the Ghostscript argument `-g${width}x${height}` and for the PostScript `ImageMatrix`.

### 7.2 Executed Command

Taking the Cyan plate as an example (rational-tangent mode, 74.74° / 105.2 LPI):

```bash
gs \
  -sDEVICE=tiffg4 \
  -sOutputFile="output_Cyan.tif" \
  -dNOPAUSE -dBATCH -dNOSAFER \
  -r1200 \
  -g${WIDTH}x${HEIGHT} \
  -c "<</HalftoneType 1 /Frequency 105.2 /Angle 74.74 /SpotFunction { ... } >> sethalftone

      /ViewImage {
         /f exch (r) file def
         /imgWidth ${WIDTH} def
         /imgHeight ${HEIGHT} def

         currentpagedevice /PageSize get aload pop scale

         10 dict begin
           /ImageType 1 def
           /Width imgWidth def
           /Height imgHeight def
           /BitsPerComponent 8 def

           /Decode [0 1] def

           /ImageMatrix [ imgWidth 0 0 imgHeight neg 0 imgHeight ] def

           /DataSource f def
           currentdict
         end

         image
         f closefile
         showpage
      } def" \
  -c "(temp_plate_Cyan.gray) ViewImage"
```

### 7.3 The `tiffg4` Device

`-sDEVICE=tiffg4` is a 1-bit TIFF device using CCITT Group 4 Fax Encoding compression.
It is suited to line art and halftoned images, with small file size and high output compatibility.

### 7.4 `-g${WIDTH}x${HEIGHT}`

Fixes the pixel size of the output page.
This must equal the contone image size measured with `magick identify`.
The physical page size is computed automatically from `-r1200`.

### 7.5 Full PostScript Halftone Code

```postscript
<</HalftoneType 1 /Frequency 105.2 /Angle 74.74 /SpotFunction
  { abs exch abs 2 copy add 1 gt
    { 1 sub dup mul exch 1 sub dup mul 0.8 mul add 1 sub }
    { dup mul exch dup mul 0.8 mul add 1 exch sub }
    ifelse } >> sethalftone

/ViewImage {
   /f exch (r) file def
   /imgWidth WIDTH def
   /imgHeight HEIGHT def

   currentpagedevice /PageSize get aload pop scale

   10 dict begin
     /ImageType 1 def
     /Width imgWidth def
     /Height imgHeight def
     /BitsPerComponent 8 def

     /Decode [0 1] def

     /ImageMatrix [ imgWidth 0 0 imgHeight neg 0 imgHeight ] def

     /DataSource f def
     currentdict
   end

   image
   f closefile
   showpage
} def
```

This code must be used as-is.
It has been verified through many rounds of experiments and debugging; changing individual arguments can cause critical quality problems such as halftone inversion, scale errors, or moiré.

### 7.6 PostScript Code Line by Line

#### `<< /HalftoneType 1 /Frequency 105.2 /Angle 74.74 /SpotFunction { ... } >> sethalftone`

Sets the halftone in the current graphics state (rational-tangent mode, Cyan plate values).

- `HalftoneType 1`: AM (Amplitude Modulated) screening. Traditional halftone screening.
- `Frequency 105.2`: 105.2 LPI (Lines Per Inch). The frequency when using an 11×3 cell at 1200 DPI. Optimized per plate (see §7.8.2).
- `Angle 74.74`: The halftone angle of the Cyan plate. atan(11/3) = 74.74°, an exact rational-tangent angle. In fixed mode 75° is used, but Ghostscript rounding error occurs.
- `SpotFunction { ... }`: The function that determines the dot shape.

#### SpotFunction Breakdown

```postscript
{ abs exch abs 2 copy add 1 gt
  { 1 sub dup mul exch 1 sub dup mul 0.8 mul add 1 sub }
  { dup mul exch dup mul 0.8 mul add 1 exch sub }
  ifelse }
```

This function is an **elliptical dot** function. Both branches apply a 0.8 weight factor to one of the squared terms, which delays the cross-shaped linking of dots at mid tones so the dot connects in an ellipse shape instead.

1. `abs exch abs`: takes the absolute value of both x and y on the stack.
2. `2 copy add 1 gt`: checks whether x + y is greater than 1.
3. `1 sub dup mul exch 1 sub dup mul 0.8 mul add 1 sub`: when x + y > 1, computes (1-x)² + 0.8·(1-y)² - 1.
4. `dup mul exch dup mul 0.8 mul add 1 exch sub`: when x + y <= 1, computes 1 - (x² + 0.8·y²).

As a result, the dot grows from a small circle at 0% coverage, links into an elliptical shape at 50% coverage (rather than a cross), and becomes an inverted circle at 100% coverage.
This shape delays the onset of moiré at mid tones and improves midtone smoothness, and is the dot shape commercial RIPs recommend for newspaper web offset.

#### `/ViewImage { ... } def`

Defines a user-defined PostScript function named `ViewImage`.
This function takes a file path from the stack, reads the raw image data, draws it, and saves it with `showpage`.

#### `/f exch (r) file def`

Opens the string on top of the stack (the file path) as a file object.
`(r)` means read mode.

#### `/imgWidth WIDTH def` / `/imgHeight HEIGHT def`

Stores the image width and height as PostScript variables.
In the actual code, the `${WIDTH}` and `${HEIGHT}` values are template-substituted.

#### `currentpagedevice /PageSize get aload pop scale`

Spreads the PageSize (physical size, in points) of the current page device onto the stack and scales the coordinate system by that size.
This makes the image drawn afterwards fill the entire page.

#### `10 dict begin ... end`

Creates the image dictionary.
It contains all the attributes the `image` operator requires.

#### `/ImageType 1 def`

Declares the use of a PostScript Type 1 sampled image.

#### `/Width imgWidth def` / `/Height imgHeight def`

Specifies the pixel dimensions of the image.

#### `/BitsPerComponent 8 def`

States that the raw source data is 8 bits per pixel.

#### `/Decode [0 1] def`

Maps input value 0 to 0 (white/paper) and 255 to 1 (black/ink).

This mapping matches the fact that the separated plate data represents 0 = white paper and 255 = ink coverage.
Past experiments showed that changing to `Decode [1 0]` inverts black and white or outputs only blank pages.
Therefore this value is fixed to `[0 1]`.

#### `/ImageMatrix [ imgWidth 0 0 imgHeight neg 0 imgHeight ] def`

A 3x3 matrix converting the image coordinate system to the output coordinate system.

```text
[  imgWidth   0        0  ]
[  0          -imgHeight imgHeight  ]
```

The PostScript image coordinate system has its origin at the bottom-left with the y axis pointing up.
But raw data is usually stored top-down, so the y axis must be flipped for correct output.
The `0 imgHeight neg 0 imgHeight` part performs this flip.

#### `/DataSource f def`

Sets the source of the image data to the raw file `f` opened earlier.

#### `currentdict`

Pushes the current dictionary onto the stack.
This dictionary becomes the argument of the `image` operator.

#### `image`

Renders a Type 1 sampled image according to the current coordinate system.
The configured halftone is applied, converting it to 1-bit.

#### `f closefile`

Closes the raw file.

#### `showpage`

Writes the current page to the output device (tiffg4).
The actual 1-bit TIFF file is created at this point.

### 7.7 CMYK Screening Angles

**What is moiré?**

When the halftone dots of the four CMYK colors are printed on top of each other in offset printing, interference between the screen angles of the plates produces **undesirable patterns such as waves or checks**. This is called moiré. It is a spatial aliasing phenomenon that occurs when two or more regular patterns overlap, and is especially severe when the angle difference is too small or the frequencies are equal.

```
Normal screening (30° apart)      Moiré (15° or less apart)
┌──────────────┐                   ┌──────────────┐
│  ░░  ░░  ░░  │                   │  ◊◊◊◊◊◊◊◊◊  │
│  ░░  ░░  ░░  │                   │  ◊◊◊◊◊◊◊◊◊  │ ← wave
│  ░░  ░░  ░░  │                   │  ◊◊◊◊◊◊◊◊◊  │   pattern
│  4-color dots evenly spread      │  angles too close, dots overlap │
└──────────────┘                   └──────────────┘
```

Core principles for suppressing moiré:

1. **Angle dispersion**: spread the screen angles of the four plates 30° apart (C=75°, M=45°, Y=0°, K=15°). Larger angle differences push the visible moiré frequency higher, making it less visible.
2. **Frequency dispersion**: yellow is visually insensitive, so its frequency is offset (+14%) to differ from the other plates.
3. **Rosette pattern**: when the angles are exactly 30° apart, the dots form a beautiful rosette pattern that suppresses moiré the most. Inexact angles break the rosette and make the moiré visible.

**AM screening vs FM screening**:

- **AM (Amplitude Modulated)**: only the dot size (darkness) varies while spacing stays constant. The traditional method. Has moiré risk, but it can be suppressed with dot shape and angle control. The method this system uses.
- **FM (Frequency Modulated)**: dot size stays constant while spacing (position) varies randomly. Moiré cannot occur in principle, but dot gain control is hard, and on newsprint with high absorbency small dots clump together causing tone loss. Used mainly by commercial RIPs.

**Moiré suppression in the current implementation**

This system supports two screening modes, switched by the `SCREENING_MODE` constant in `tiff.ts`.
The default is `rational-tangent` (optimized for moiré suppression).

#### 7.7.1 Fixed mode (fixed angles + single frequency)

Traditional AM screening. The same 100 LPI frequency is applied to all plates.

| Color | Angle | Frequency | Notes |
| ----- | ----- | --------- | ----- |
| C | 75° | 100 LPI | |
| M | 45° | 100 LPI | |
| Y | 0° | 100 LPI | Yellow is visually insensitive so moiré is rarely visible. |
| K | 15° | 100 LPI | The text-heavy black plate uses a low angle to minimize moiré. |

**Limitation**: 15° and 75° have irrational tangents (tan 15° = 2−√3), so Ghostscript rounds them to the nearest rational fraction (e.g. 15° → 18.435° = atan 1/3). Up to 3.4° of error occurs, destabilizing the rosette pattern and increasing visible moiré.

#### 7.7.2 Rational-tangent mode (exact rational-tangent angles + per-plate optimized frequencies)

Uses angles that can be implemented exactly on the digital grid without rounding, via `atan(h/w)`. At 1200 DPI:

| Color | Angle | Frequency | Cell size | Tone levels | Notes |
| ----- | ----- | ---------- | --------- | ----------- | ----- |
| C | 74.74° (atan 11/3) | 105.2 LPI | 11×3 | 130 | |
| M | 45.0° (atan 1/1) | 106.07 LPI | 8×8 | 128 | 45° is an exact rational tangent |
| Y | 0.0° | 120.0 LPI | 12×1 | 145 | Frequency +14% offset (yellow moiré suppression) |
| K | 15.26° (atan 3/11) | 105.2 LPI | 11×3 | 130 | |

**Moiré suppression principles**:
1. **Rounding error removal**: 15° → 15.26° (error 0.26°), 75° → 74.74° (error 0.26°). A 13x reduction from the up-to-3.4° error of fixed mode.
2. **Yellow frequency offset**: Y at 120 LPI is dispersed from C/M/K (105.2). Pushes the visible frequency of yellow moiré outside the visible range.
3. **Rosette stabilization**: all angles are implemented exactly on the digital grid, so the rosette pattern is stable.

This is the ISO 12647-3 recommended screening method for newspapers.

**Limitations (weaknesses vs commercial RIPs)**

Rational-tangent mode minimizes but does not fundamentally eliminate the limitations of AM screening. Concrete weaknesses compared to commercial RIPs:

| Item | Commercial RIP | This implementation (rational-tangent) |
| ---- | -------------- | -------------------------------------- |
| Screening method | FM/hybrid screening supported (moiré eliminated at the source) | AM only (rosette pattern remains) |
| Dot shape control | Proprietary algorithms (HPS, HDS, etc.) minimize midtone dot gain | Elliptical dot fixed (single shape for all plates) |
| Variable screening | Different LPI/angle per region possible | Per-plate optimized frequencies only (105.2~120 LPI), no per-region variation |
| Dot gain correction | Built-in correction curves (Dot Gain Curve) | No separate correction (relies on ICC profile TRC) |
| Residual moiré | FM screening eliminates moiré at the source | AM's fundamental limitation: rosette remains, only visibility reduced by angle precision |

This system supports AM screening only, so **the rosette pattern itself remains**. Rational-tangent mode prevents the rosette from breaking by implementing angles exactly and reduces moiré visibility, but it cannot eliminate moiré at the source like the FM (Frequency Modulated) screening of commercial RIPs. However, on newsprint the small dots of FM screening clump together due to ink absorption and cause tone loss, so AM screening is the more suitable choice for newspaper printing.

> **Note**: The SpotFunction is an elliptical dot with 0.8 weight factors (see §7.6), which is the ISO 12647-3 recommended dot shape that softens the 50% tone jump. It is already implemented, not a future plan.

### 7.8 Screening Mode Switch

Switch with a single constant in `tiff.ts`:

```typescript
const SCREENING_MODE: ScreeningMode = 'rational-tangent'; // default (moiré suppression)
const SCREENING_MODE: ScreeningMode = 'fixed';            // fixed angles (legacy compatibility)
```

`processPlate` selects each plate's `angle`/`rtAngle` and `TIFF_LPI`/`rtFrequency` according to `SCREENING_MODE` and injects them into the PostScript `/Angle` and `/Frequency`. The `screeningMode` is recorded in the Step 3 log.

---

## 8. ICC Profiles and Color Management

### 8.1 WAN-IFRAnewspaper26v5.icc / WAN-IFRAnewspaper26v5_gr.icc

The ICC profiles are located in `apps/pdf-gen/icc/`:

- `WAN-IFRAnewspaper26v5.icc`: the CMYK output profile, the newspaper printing standard provided by WAN-IFRA (World Association of News Publishers). Used for both the input CMYK interpretation and the output in CMYK mode.
- `WAN-IFRAnewspaper26v5_gr.icc`: the GRAY output profile, used as the output profile in GRAY mode (the input CMYK data is still interpreted with `WAN-IFRAnewspaper26v5.icc`).

Newsprint has high ink absorbency and severe dot gain, so using a general commercial printing ICC profile (e.g. ISO Coated v2) causes excessive total ink and muddy colors.
The WAN-IFRA newspaper profile automatically limits total ink coverage (TAC) to about 240~260%, which newsprint can withstand.

### 8.2 Where the Profiles Are Applied

```bash
# CMYK mode
-sDefaultCMYKProfile="/abs/path/to/WAN-IFRAnewspaper26v5.icc"
-sOutputICCProfile="/abs/path/to/WAN-IFRAnewspaper26v5.icc"

# GRAY mode
-sDefaultCMYKProfile="/abs/path/to/WAN-IFRAnewspaper26v5.icc"
-sOutputICCProfile="/abs/path/to/WAN-IFRAnewspaper26v5_gr.icc"
```

- `sDefaultCMYKProfile`: the default profile applied to the CMYK data of the input PDF.
- `sOutputICCProfile`: defines the color space of the final output device.

Setting both input and output to the same profile family keeps input and output in the same color space, reducing unintended color distortion during conversion.

### 8.3 Rendering Intent

`-dRenderIntent=1` means Relative Colorimetric.
It maps into the CMYK gamut while preserving the relative lightness and saturation relationships of the original colors as much as possible.

| RenderIntent value | Meaning |
|--------------------|---------|
| 0 | Perceptual |
| 1 | Relative Colorimetric |
| 2 | Saturation |
| 3 | Absolute Colorimetric |

Relative Colorimetric is the safest choice for newspaper printing.

---

## 9. GRAY Mode (Single B Plate)

When `PrintControlTarget.colorType` is `GRAY`, the pipeline switches to GRAY mode via `selectColorMode()`:

```typescript
const selectColorMode = (colorType: PrintControlTarget['colorType']): ColorMode =>
  colorType === 'GRAY' ? GRAY_MODE : CMYK_MODE;
```

GRAY mode differences from CMYK mode:

| Item | CMYK mode | GRAY mode |
|------|-----------|-----------|
| Step 1 device | `tiffscaled32` | `tiffgray` |
| Output ICC profile | `WAN-IFRAnewspaper26v5.icc` | `WAN-IFRAnewspaper26v5_gr.icc` |
| Plates | C, M, Y, K (4 plates) | B (1 plate) |
| Step 1.5 channel separation | Yes | Skipped |
| Trapping (TrapX/TrapY, TrapOrder) | Enabled (CapTrap) | Disabled (`trapOrder: null`) |
| Extra Step 1 args | BlackText, KPreserve, Overprint, OPM, TrapX/Y, DownScaleFactor | BlackText only |
| `deleteSrcAfterExtract` | `true` (plate TIFFs deleted after RAW extraction) | `false` (kept for dimension measurement) |
| Output filename suffix | `_C`, `_M`, `_Y`, `_K` | `_B` |

The single B plate uses the same screening values as the K plate (fixed: 15°, rational-tangent: 15.26° / 105.2 LPI).

---

## 10. Output File Naming and Storage Rules

### 10.1 OutputTarget Parsing

`tiffTarget` is a JSON object of the following form.

```json
{
  "type": "LOCAL",
  "filename": "..."
}
```

The `parseOutputTarget` function validates this object and returns it as `{ type, filename }`.
Only LOCAL is currently implemented; FTP is logged and skipped.

### 10.2 Filename Template

The `buildFilename` function substitutes magic keys in the template string.

| Key | Substituted value |
|-----|-------------------|
| `%YYYY` | Publish year (4 digits) |
| `%MM` | Publish month (2 digits) |
| `%DD` | Publish day (2 digits) |
| `%M` | Media ID (2 digits) |
| `%P` | Page number (2 digits) |
| `%A` | Ad region code |
| `%R` | Region code |
| `%E` | Edition ID (2 digits) |
| `%S` | Section code |

Example:

```text
Template: %YYYY%MM%DD_%E%S%R%M_%P
Result:   20250801_01A01SE_05
```

### 10.3 Final Filenames and Paths

Each plate gets its short color code appended.

```text
CMYK mode: {baseFilename}_{C|M|Y|K}.tif
GRAY mode: {baseFilename}_B.tif
```

The storage path is as follows.

```text
output/{companyUid}/tiff/{filename}_{C}.tif
```

The actual save is performed through the `writeRaw` method of `@paper-gen/storage`.

### 10.4 Temporary File Cleanup

When the job finishes, the following temporary files are deleted.

- The entire `workDir` directory
- The per-plate temporary output TIFF files

When `enableTiff` is false or the output target is FTP, the final save is not performed, but temporary file cleanup still runs.

---

## 11. Error Handling Strategy

### 11.1 Per-Stage Errors

| Stage | Possible error | Handling |
|--------|---------------|----------|
| PrintControl query | None | When `null`, wait 30s and retry |
| Status update | Optimistic lock conflict | Exception raised, handled as `ERROR` in the surrounding catch |
| press-PDF read | File missing | Exception raised, `ERROR` handling |
| Step 1: contone render | Ghostscript error | Exception raised, `ERROR` handling |
| Step 1.5: channel separation | ImageMagick error | Exception raised, `ERROR` handling |
| Step 2: RAW extraction | Missing color plate | Empty `.gray` file created, continue |
| Step 3: tiffg4 | Ghostscript error | Bound with `Promise.all`, whole job fails, `ERROR` handling |
| Dimension measurement | 0x0 result | Explicit `throw` |
| Output save | storage error | Exception raised, `ERROR` handling |

### 11.2 Status Transition Failure

`updateStatusWithError` attempts the `ERROR` status update.
If the status update itself fails due to an optimistic lock conflict, it only logs inside its own `try/catch` and the loop continues.

### 11.3 Retry Policy

The current `runTiff` loop marks a failed job immediately as `ERROR` and moves on to the next job.
There is no separate automatic retry logic.
An operator must manually reset the `ERROR` status or retry through a separate reprocessing queue.

---

## 12. Performance Considerations

### 12.1 Parallel Plate Processing

The plates in Step 3 are processed simultaneously via `Promise.all`.
Each plate's angle and frequency are selected according to `SCREENING_MODE` and passed to `processPlate`.

```typescript
await Promise.all(
  mode.plates.map((p) => {
    const angle = SCREENING_MODE === 'rational-tangent' ? p.rtAngle : p.angle;
    const frequency = SCREENING_MODE === 'rational-tangent' ? p.rtFrequency : TIFF_LPI;
    return processPlate(p.name, angle, frequency, workDir, width, height, tempOutputPrefix);
  }),
);
```

`processPlate` receives the `frequency` parameter and injects it into the PostScript `/Frequency`.
In `fixed` mode all plates use the same `TIFF_LPI` (100 LPI),
and in `rational-tangent` mode each plate uses its optimized frequency (`rtFrequency`).

### 12.2 I/O and Memory

- At 1200 DPI and A2 size, a contone TIFF is tens to hundreds of MB per page.
- The working directory is created under the system temporary directory obtained via `getTempDir()`.
- During parallel processing, four Ghostscript processes use memory simultaneously, so several GB of free RAM is recommended.

### 12.3 Disk Space

Temporary contone TIFFs and raw files all exist during the job.
When throughput is high, monitor the disk space of the temporary directory.

### 12.4 Compression Choice

Step 1 uses LZW compression.
It is lossless and greatly reduces the size of the contone TIFF.
Step 2 extracts to raw, removing both header and compression, so the input to Step 3 is uncompressed pure pixel data.

### 12.5 ImageMagick vs Direct Ghostscript Loading

Early experiments used a `magick ... ps:- | gs ...` pipe approach.
That method converts high-resolution images of 1GB or more into a PostScript text stream, which is CPU-heavy and slow.

The current implementation extracts only the raw from the TIFF via `tiffToGrayRaw()` of the `@paper-gen/imaging` package and lets Ghostscript read the raw file directly.
`tiffToGrayRaw()` internally uses the ImageMagick `magick` CLI, but it only strips the TIFF header, so it is much faster and more stable than the pipe approach.
Image dimension measurement is also handled consistently through the `getTiffDimensions()` function.

---

## 13. Data Flow Diagram

```
+----------------------------------------------------+
|                PrintControl (status: TIFF)        |
+----------------------------------------------------+
                          |
                          v
+----------------------------------------------------+
|  fetchPrintControl('TIFF')                         |
|  -> oldest row by pressedAt                         |
+----------------------------------------------------+
                          |
                          v
+----------------------------------------------------+
|  updateStatus(uid, 'TIFF_GEN', version)            |
+----------------------------------------------------+
                          |
                          v
+----------------------------------------------------+
|  press-pdf/{companyUid}/{yyyy}/{MM}/{dd}/{uid}.pdf |
|  (read via storage.getPath)                         |
+----------------------------------------------------+
                          |
                          v
+----------------------------------------------------+
|  Step 1: gs tiffscaled32 (CMYK) / tiffgray (GRAY)  |
|  - 1200 DPI                                         |
|  - WAN-IFRAnewspaper26v5.icc / _gr.icc              |
|  - Black overprint / OPM=1 (CMYK)                   |
|  - Anti-aliasing OFF                                |
+----------------------------------------------------+
                          |
                          v
+----------------------------------------------------+
|  Step 1.5: magick -channel {C|M|Y|K} -separate     |
|  (CMYK only; composite deleted afterwards)         |
+----------------------------------------------------+
                          |
            +-------------+-------------+-------------+
            |             |             |             |
            v             v             v             v
      +----------+ +----------+ +----------+ +----------+
      | _Cyan.tif| |_Magenta  | |_Yellow   | |_Black    |
      |          | | .tif     | | .tif     | | .tif     |
      +----------+ +----------+ +----------+ +----------+
            |             |             |             |
            v             v             v             v
       +----------+ +----------+ +----------+ +----------+
       | _C.gray  | | _M.gray  | | _Y.gray  | | _K.gray  |
       +----------+ +----------+ +----------+ +----------+
             |             |             |             |
             +-------------+-------------+-------------+
                           |
                           v
+----------------------------------------------------+
|  Step 3: gs tiffg4 (parallel via Promise.all)      |
|  - getTiffDimensions() for pixel size               |
|  - rational-tangent angles + optimized frequencies  |
|  - Elliptical dot spot function                     |
|  - 1-bit G4 TIFF                                    |
+----------------------------------------------------+
                          |
            +-------------+-------------+-------------+
            |             |             |             |
            v             v             v             v
      +----------+ +----------+ +----------+ +----------+
      | _C.tif   | | _M.tif   | | _Y.tif   | | _K.tif   |
      +----------+ +----------+ +----------+ +----------+
            |             |             |             |
            +-------------+-------------+-------------+
                          |
                          v
+----------------------------------------------------+
|  if enableTiff && LOCAL                             |
|  -> output/{companyUid}/tiff/{filename}_{C/M/Y/K}.tif|
+----------------------------------------------------+
                          |
                          v
+----------------------------------------------------+
|  updateStatus(uid, 'COMPLETE', version, { psAt })  |
+----------------------------------------------------+
```

In GRAY mode the diagram collapses to a single B plate: Step 1 (tiffgray) → Step 2 (RAW extraction) → Step 3 (halftone) → `{filename}_B.tif`.

---

## 14. Reproducible Minimal Command Examples

These are commands a developer can run directly in a terminal to experiment.

### 14.1 Step 1: Contone Rendering + Trapping (CMYK mode)

```bash
INPUT=input.pdf
PROFILE=/abs/path/to/WAN-IFRAnewspaper26v5.icc
WORK_DIR=./tiff_work
mkdir -p "$WORK_DIR"

gs \
  -sDEVICE=tiffscaled32 \
  -dNOPAUSE -dBATCH -dNOSAFER \
  -r1200 \
  -dTextAlphaBits=1 \
  -dGraphicsAlphaBits=1 \
  -sCompression=lzw \
  -sDefaultCMYKProfile="$PROFILE" \
  -sOutputICCProfile="$PROFILE" \
  -dRenderIntent=1 \
  -dUseCIEColor=true \
  -dBlackText=true \
  -dKPreserve=2 \
  -dOverprint=/enable \
  -dOPM=1 \
  -dTrapX=7 -dTrapY=7 \
  -dDownScaleFactor=1 \
  -sOutputFile="${WORK_DIR}/temp_composite.tif" \
  -c "<< /TrapOrder [3 1 0 2] >> setpagedevice" \
  -f "$INPUT"
```

> CapTrap (`-dTrapX`/`-dTrapY`) only works in an `ENABLE_TRAPPING`-enabled build. It is ignored in a disabled build (see §4.5).

### 14.2 Step 1.5: Channel Separation

```bash
for COLOR in Cyan Magenta Yellow Black; do
  case "$COLOR" in
    Cyan) CH=C;; Magenta) CH=M;; Yellow) CH=Y;; Black) CH=K;;
  esac
  magick "${WORK_DIR}/temp_composite.tif" -channel "$CH" -separate +channel "${WORK_DIR}/temp_plate_${COLOR}.tif"
done
rm "${WORK_DIR}/temp_composite.tif"
```

### 14.3 Step 2: RAW Extraction

> The code uses the `tiffToGrayRaw()` function of `@paper-gen/imaging`.
> The following is the equivalent CLI command.

```bash
for COLOR in Cyan Magenta Yellow Black; do
  SRC="${WORK_DIR}/temp_plate_${COLOR}.tif"
  DST="${WORK_DIR}/temp_plate_${COLOR}.gray"
  if [ -f "$SRC" ]; then
    magick "$SRC" -depth 8 gray:"$DST"
    rm "$SRC"
  else
    touch "$DST"
  fi
done
```

### 14.4 Step 3: Halftoning (Cyan example, rational-tangent mode)

> The code measures the pixel size with the `getTiffDimensions()` function of `@paper-gen/imaging`.
> The following is the equivalent CLI command.

```bash
DIMENSIONS=$(magick identify -format "%w %h" "${WORK_DIR}/temp_plate_Cyan.tif")
WIDTH=$(echo $DIMENSIONS | cut -d' ' -f1)
HEIGHT=$(echo $DIMENSIONS | cut -d' ' -f2)

DOT_SHAPE='{ abs exch abs 2 copy add 1 gt { 1 sub dup mul exch 1 sub dup mul 0.8 mul add 1 sub } { dup mul exch dup mul 0.8 mul add 1 exch sub } ifelse }'

# rational-tangent mode: Cyan = 74.74° (atan 11/3), 105.2 LPI
# to switch to fixed mode, change to /Frequency 100 /Angle 75
gs \
  -sDEVICE=tiffg4 \
  -sOutputFile="output_Cyan.tif" \
  -dNOPAUSE -dBATCH -dNOSAFER \
  -r1200 \
  -g${WIDTH}x${HEIGHT} \
  -c "<</HalftoneType 1 /Frequency 105.2 /Angle 74.74 /SpotFunction ${DOT_SHAPE} >> sethalftone

      /ViewImage {
         /f exch (r) file def
         /imgWidth ${WIDTH} def
         /imgHeight ${HEIGHT} def

         currentpagedevice /PageSize get aload pop scale

         10 dict begin
           /ImageType 1 def
           /Width imgWidth def
           /Height imgHeight def
           /BitsPerComponent 8 def
           /Decode [0 1] def
           /ImageMatrix [ imgWidth 0 0 imgHeight neg 0 imgHeight ] def
           /DataSource f def
           currentdict
         end

         image
         f closefile
         showpage
      } def" \
  -c "(${WORK_DIR}/temp_plate_Cyan.gray) ViewImage"
```

---

## 15. Inspection Checklist

Check the following items before sending the generated TIFFs to the print shop.

1. **Black text check**: black text should appear only in `filename_K.tif`, and the text positions should be empty in `filename_C.tif`, `filename_M.tif`, and `filename_Y.tif`.
2. **Halftone check**: when zooming the TIFF past 100%, it should appear as a collection of black dots, not gray.
3. **Angle check**: when opening the Cyan and Magenta files side by side and zooming in, the dot grid angles should differ.
4. **Resolution check**: the file DPI should be 1200 and the pixel size should match the intended print size.
5. **File size check**: a 1200 DPI G4 TIFF is several MB to tens of MB per page. An abnormally small file may indicate something was lost during generation.

---

## 16. Limitations and Cautions

- **Spot colors**: with the `tiffscaled32`/`tiffgray` devices, spot colors are converted into the rendered composite during Step 1 (they are folded into the CMYK or grayscale output via the ICC conversion). Unlike `tiffsep`, no separate spot-color plates are produced, so spot-color data is reproduced only as its converted process-color equivalent. If a job requires dedicated spot-color plates, it must be handled outside this pipeline.
- **Transparency**: for PDFs containing complex transparency, Ghostscript's black overprint handling may not be as perfect as a commercial RIP.
- **Trapping**: Ghostscript CapTrap applies raster automatic trapping, but there is no vector trapping, sliding traps, or per-color-pair rules. The raster trapping thresholds are fixed in the source code, so tuning to newsprint characteristics is impossible. If CapTrap results are insufficient, apply vector trapping in advance at the PDF creation stage (e.g. Acrobat Pro Trap Presets), or use the `tiff2` operation with the custom composite trapping engine (§18).
- **FTP transfer**: only LOCAL saving is currently implemented. FTP targets are logged and skipped.

---

## 17. Verifying Separated TIFFs (vips Composite)

The generated 1-bit TIFF plates can be merged back into a CMYK TIFF for visual verification.
Use [vips](https://github.com/libvips/libvips) (libvips CLI).

### Command Sequence

```bash
# 1. Join the 4 separated TIFFs as channels (bandjoin)
vips bandjoin \
  "Newspaper_Plate_Cyan.tif \
   Newspaper_Plate_Magenta.tif \
   Newspaper_Plate_Yellow.tif \
   Newspaper_Plate_Black.tif" \
  Newspaper_Plate.tif

# 2. Set the interpretation mode to CMYK
vips copy Newspaper_Plate.tif NN.tif --interpretation cmyk

# 3. Invert colors (print 1-bit data is black=ink, so inversion is needed for on-screen viewing)
vips invert NN.tif NNN.tif

# 4. (Optional) shrink to 50% to reduce preview size
vips resize NNN.tif NNNN.tif 0.5
```

### Stage-by-Stage Explanation

| Stage | Command | Explanation |
| ----- | ------- | ----------- |
| 1 | `vips bandjoin` | Joins the four 1-bit C/M/Y/K TIFFs into a single 4-channel TIFF |
| 2 | `vips copy --interpretation cmyk` | Keeps the pixel data as-is and only sets the interpretation mode to CMYK |
| 3 | `vips invert` | 1-bit halftone data is 0=ink (black), 1=blank (white), so inverting shows normal colors on screen |
| 4 | `vips resize 0.5` | 1200 DPI originals are very large, so shrink for preview (optional) |

### Verification Points

- **Color accuracy**: open the composite TIFF in a CMYK-capable viewer (Photoshop, GIMP with CMYK plugin) and compare with the original PDF
- **Halftone pattern**: when zooming, confirm the screen angles of C/M/Y/K cross differently. Rational-tangent mode (default): C=74.74°, M=45°, Y=0°, K=15.26°. Fixed mode: C=75°, M=45°, Y=0°, K=15°
- **Text sharpness**: confirm text areas appear cleanly in black after inversion
- **Overprint**: confirm black text stays completely black over other colors

---

## 18. The `tiff2` Operation (Custom Composite Trapping Engine)

The CLI exposes a second TIFF operation, `tiff2` (`runTiff2()` in `src/tiff/tiff2.ts`). It consumes the same `TIFF`-status rows and produces the same output files as `tiff`; the difference is that Ghostscript CapTrap is replaced by a custom composite trapping engine, `trapCompositeCmyk()` from `@paper-gen/imaging` (`packages/imaging/src/tiff/composite-trap.ts`).

Pipeline differences from `tiff`:

```
Step 1:   gs tiffscaled32 with TrapX/TrapY omitted (CapTrap disabled)
          -> temp_composite.tif (CMYK composite, no in-RIP trapping)
Step 1.5: trapCompositeCmyk({ compositePath, workDir, trapWidth: 7 })
          -> plate_Cyan.tif / plate_Magenta.tif / plate_Yellow.tif / plate_Black.tif
          (4x 8-bit grayscale TIFFs; composite deleted afterwards)
Step 2:   tiffToGrayRaw -> raw 8-bit
Step 3:   Ghostscript halftone -> 1-bit TIFF (identical to tiff)
```

GRAY mode in `tiff2` is identical to `tiff` (tiffgray, single B plate, no trapping).

The custom engine implements three features that CapTrap lacks, operating on the CMYK composite before channel separation:

1. **Step limit**: boundaries where the neutral density (ND) difference between adjacent pixels is below a threshold (`STEP_LIMIT_THRESHOLD = 10` on a 0-255 scale) are not trapped. Prevents unnecessary traps between similar colors.
2. **Centerline trap**: when two adjacent colors have similar ND (`CENTERLINE_THRESHOLD = 30`), both sides spread half the trap width toward the boundary (bilateral) instead of one side spreading the full width.
3. **K keepaway**: in near-black regions (K ≥ 90%, `NEAR_BLACK_THRESHOLD = 230`), CMY support colors are choked (eroded) inward from the K edge to prevent visible color fringing on rich black boundaries.

The ND map is computed as `0.61·C + 0.76·M + 0.16·Y + 1.70·K` (normalized 0-255), and all trap masks are built with ImageMagick morphology operations (Dilate/Erode Diamond:N). The full trap width is `TRAP_WIDTH = 7` pixels (≈ 0.15mm at 1200 DPI), the same target width as CapTrap's TrapX/TrapY in `tiff`. Trapping runs per lighter-darker ink pair (C→M, C→K, M→K, Y→C, Y→M, Y→K), with the lighter ink spreading into the darker one.

---

## 19. Comparison with Commercial RIP Solutions

This system is a self-built Ghostscript-based TIFF separation pipeline. In the newspaper printing industry, commercial RIP solutions such as Global Graphics Harlequin (Express RIP), EskoFlexo, Heidelberg Prinergy, and AGFA Apogee are widely used. This chapter analyzes the technical differences, strengths, and limitations between the current implementation and commercial RIPs.

### 19.1 Screening Technology

> See §7.7 for the concept of moiré and the current implementation details.

| Item | Commercial RIP (Harlequin HPS etc.) | This implementation (Ghostscript PostScript Halftone) |
| ----- | ----------------------------------- | ------------------------------------------------------ |
| Screening method | FM/hybrid screening supported (moiré eliminated at the source) | AM only (rosette remains, visibility reduced by angle precision) |
| Dot shape control | Proprietary algorithms (HPS, HDS, etc.) minimize midtone dot gain | Elliptical dot (`abs exch abs 2 copy add ... 0.8 mul ...`) PostScript SpotFunction |
| Moiré suppression | Mathematically perfect dot generation matched to resolution, eliminates rosette breaking | Rational-tangent mode removes rounding error (0.26°) + yellow frequency offset. AM's fundamental limitation keeps the rosette |
| Variable screening | Different LPI/angle per region possible (Frequency Modulated Screening) | Per-plate optimized frequencies (105.2~120 LPI). No per-region variation. Angle selectable between rational-tangent and fixed |
| Dot gain correction | Built-in correction curves (Dot Gain Curve) | No separate correction (relies on the ICC profile Tone Reproduction Curve) |

**Analysis**: The elliptical dot links in an ellipse shape rather than a cross at the 50% midtone, delaying the ink-filling phenomenon where dots clump in the high dot gain environment of newsprint. This is a suitable choice for newspaper printing. Rational-tangent mode reduces Ghostscript rounding error to 0.26° with exact rational-tangent angles and reduces moiré visibility with the yellow +14% frequency offset, but the rosette pattern itself remains due to the fundamental limitation of AM screening. The HPS (Harlequin Precision Screening) of commercial RIPs combines more sophisticated dot shape control with fine screen angle error correction to eliminate moiré at the source.

**Key weakness vs commercial RIPs**: This system supports AM screening only, so the rosette pattern from dot interference remains. Commercial RIPs eliminate moiré at the source by randomizing dot positions with FM (Frequency Modulated) screening, but FM causes tone loss on newsprint with high ink absorbency because small dots clump together, so AM is more suitable for newspapers. The dot shape is fixed to the elliptical dot, so midtone quality is somewhat lower than commercial RIPs that can tune dot shapes per job. Per-region variable screening (different settings for photo and text areas) is also impossible.

### 19.2 Transparency Handling (Transparency Flattening)

| Item | Commercial RIP | This implementation (Ghostscript) |
| ---- | -------------- | -------------------------------- |
| PDF transparency flattening | Proprietary Flattening Engine handles complex transparency objects accurately | `-dOverprint=/enable` + `-dOPM=1` for overprint handling; complex transparency falls back to rasterization |
| Gradients/blends | Exact color interpolation in vector state | Ghostscript converts vectors to raster before processing, so banding is possible |
| Transparency over K100 text | Renders correctly even when transparency and overprint overlap | Depending on the Ghostscript version, K100 text may break or turn gray |

**Analysis**: The PDFs in this system are generated directly with pdf-lib, so HTML/CSS-based transparency (opacity, rgba) is not included. Text is drawn as vector text with pdf-lib's `drawText` and images are composited as snippet PDFs, so the "transparency + overprint overlap" scenarios that cause problems in commercial RIPs are unlikely. However, when an externally supplied advertiser PDF is included as EPS, the transparency inside that EPS depends on Ghostscript.

### 19.3 Overprint and Black Preservation

| Item | Commercial RIP | This implementation |
| ---- | -------------- | ------------------- |
| Black Overprint | Handled exactly by the RIP itself | Enabled with `-dOverprint=/enable -dOPM=1` |
| KPreserve mode | Various Black Preservation algorithms | `-dKPreserve=2` (Black Source Overprint) |
| BlackText | Forces text black to 100% K | Enabled with `-dBlackText=true` |
| Stability | Consistent results across all PDF versions/compositions | The overprint behavior of the device may differ slightly between Ghostscript versions |

**Analysis**: `-dOverprint=/enable` and `-dOPM=1` are the standard settings that enable Black Overprint in Ghostscript, guaranteeing that K100 text in newspaper printing does not leak onto the C/M/Y plates. `-dKPreserve=2` is Black Source Overprint mode, which removes the C/M/Y components of black areas and keeps only K. This matches the default behavior of commercial RIPs. However, Ghostscript's overprint interpretation can differ slightly between versions, so regression testing is needed when upgrading Ghostscript.

### 19.4 Trapping

> See §4.3 for the trapping concept and the current CapTrap implementation, and §18 for the `tiff2` custom engine.

| Item | Commercial RIP | This implementation (Ghostscript CapTrap) |
| ---- | -------------- | ----------------------------------------- |
| Automatic trapping | Proprietary trapping engines create overlaps between adjacent colors automatically | CapTrap bitmap trapping (`-dTrapX=7 -dTrapY=7`, TrapOrder) |
| Trap method | Vector + raster hybrid | Raster (bitmap) only |
| Trap width | Tunable per press in 0.05~0.1mm steps | 0.15mm fixed (TrapX/Y=7px at 1200 DPI) |
| Thresholds | Configurable (per color pair, per press) | Fixed in source code (0.8× ratio, -16) |
| Sliding traps | Supported | Not supported |
| Trap color reduction | Configurable 0~100% | Not supported |
| Vector trap precision | Computes object boundaries exactly at vector level | Judged in pixel units (pixel boundary alignment) |
| Pin misalignment | Trapping prevents white gaps | CapTrap covers white gaps at C/M/Y boundaries (K plate protected by BlackText/Overprint) |
| Build condition | - | Requires an `ENABLE_TRAPPING`-enabled build (patent risk review required) |

**Analysis**: Newspaper web presses print at high speed (15,000 to 70,000 copies per hour), so pin (registration) precision is relatively low. Commercial RIPs automatically create overlaps (traps) of about 0.05 to 0.1mm between adjacent colors with their own trapping engines to prevent white gaps. This system enables Ghostscript's built-in CapTrap engine to apply raster-level automatic trapping. It targets the newspaper 100 LPI standard trap width of 0.15mm with `TrapX=7 TrapY=7` (≈ 0.15mm) at 1200 DPI, and processes dark inks first with TrapOrder `[3 1 0 2]` (K→M→C→Y).

**Key weakness vs commercial RIPs**: CapTrap supports raster trapping only, so precision is lower than the hybrid/vector trapping of commercial RIPs that compute object boundaries exactly. The trap width (0.15mm) and thresholds are fixed, so tuning to press/paper characteristics is impossible. There are also no sliding traps, per-color-pair rules, or trap color reduction. However, K100 text/objects are already protected by `-dBlackText=true`/`-dKPreserve=2`/`-dOverprint=/enable`/`-dOPM=1`, so CapTrap only needs to cover C/M/Y boundaries. The 26% dot gain of newsprint compensates for small gaps on its own, so excessive traps are unnecessary, and the 0.15mm trap width is effective within the ISO 12647-3:2013 newspaper register tolerance of 200µm.

Enabling CapTrap requires Ghostscript built with the `ENABLE_TRAPPING` macro, which conflicts with the default-disabled policy aimed at avoiding 1990s trapping patents. See §4.5 for build verification. If CapTrap results are insufficient, consider Acrobat Pro Trap Presets (vector trapping) or the `tiff2` operation with the custom composite trapping engine (§18), which adds step limit, centerline traps, and K keepaway on top of a fixed 7px trap width.

### 19.5 Color Calibration

| Item | Commercial RIP | This implementation |
| ---- | -------------- | ------------------- |
| ICC profiles | Various ICC profiles supported, real-time profile switching possible | Fixed to `WAN-IFRAnewspaper26v5.icc` (CMYK) / `WAN-IFRAnewspaper26v5_gr.icc` (GRAY) |
| Dot gain correction | Correction curves matched to press characteristics | Relies on the ICC profile TRC (Tone Reproduction Curve) |
| Ink limiting | Built-in Total Ink Coverage (TIC) limiting | No separate limiting |
| Gradient matching | Automatic calibration to G7/SWOP/WAN-IFRA and other standards | Single standard applied with the WAN-IFRA newspaper 26v5 profile |

**Analysis**: The WAN-IFRA newspaper 26v5 ICC profile is the international standard for newspaper printing and reflects the newsprint characteristics defined by WAN-IFRA (World Association of Newspapers and News Publishers). Using this profile for both `-sDefaultCMYKProfile` and `-sOutputICCProfile` converts source CMYK to the WAN-IFRA standard while separating. Commercial RIPs can apply separate calibration curves per press, but this system is fixed to a single profile, so profile replacement is needed when changing or tuning presses.

### 19.6 Performance and Cost

| Item | Commercial RIP | This implementation (Ghostscript) |
| ---- | -------------- | -------------------------------- |
| License | Tens of millions of won per year (site license, maintenance included) | Free (AGPL v3) or commercial license (Artifex) |
| Processing speed | High-speed processing with dedicated hardware/optimized engines | Ghostscript on general servers, relatively slower |
| Scalability | Limited concurrent processing via license servers | Unlimited parallel processing (within server resources) |
| Automation | Built-in workflow engines (Hot Folder, JDF integration) | Self-built with Node.js CLI (PrintControl status-based loop) |
| Maintenance | Vendor support, regular updates | Open source community + in-house team |

**Analysis**: The biggest advantages of this system are cost and automation flexibility. Commercial RIPs incur annual license costs and offer limited workflow customization, while a Ghostscript-based system is free and can build its own workflow with the PrintControl state machine. The four plates (C/M/Y/K) are processed in parallel with `Promise.all`, so processing speed is also about 4x faster than a single core.

### 19.7 Overall Evaluation

#### Strengths of this system (vs commercial RIPs)

1. **Cost efficiency**: runs free without license costs
2. **Automation flexibility**: self-built workflow with the PrintControl DB state machine, freely integrated with external systems (API, webhooks)
3. **Parallel processing**: simultaneous 4-plate halftoning with Node.js async I/O + `Promise.all`
4. **Transparent configuration**: all Ghostscript options are explicit in the source code, so every setting affecting print output is traceable
5. **WAN-IFRA standard compliance**: international standard newspaper ICC profiles applied (CMYK and GRAY)
6. **Text quality**: text anti-aliasing disabled with `-dTextAlphaBits=1` and pure black text guaranteed with `-dBlackText=true`, keeping text sharp after halftoning
7. **Elliptical dot**: dot shape chosen for the dot gain characteristics of newsprint (0.8 weight factors, ISO 12647-3 recommended)
8. **Automatic trapping**: raster automatic trapping with Ghostscript CapTrap (TrapX/Y=7px, ≈ 0.15mm). The K plate is protected by BlackText/Overprint, and C/M/Y boundaries are covered by CapTrap. The `tiff2` operation additionally offers the custom composite trapping engine with step limit, centerline traps, and K keepaway
9. **Moiré suppression**: rational-tangent mode reduces moiré visibility with exact rational-tangent angles (0.26° rounding error vs 3.4° in fixed mode) and the yellow +14% frequency offset. The ISO 12647-3 recommended screening method for newspapers

#### Limitations of this system (vs commercial RIPs)

1. **Trapping, raster only (concept in §4.3, custom engine in §18)**: CapTrap supports bitmap trapping only. Commercial RIP vector trapping computes object boundaries exactly at vector level, while CapTrap judges only in rendered pixels, so precision is lower. The trap width (0.15mm) and thresholds are fixed in the source code, so tuning to press/paper characteristics is impossible. There are no sliding traps, per-color-pair rules, or trap color reduction. The 26% dot gain of newsprint compensates for small gaps so it is effective in practice, but limitations can appear in precision color printing. If CapTrap results are insufficient, consider vector trapping via Acrobat Pro Trap Presets or the `tiff2` custom engine.

2. **Moiré, the fundamental limitation of AM screening (concept in §7.7)**: rational-tangent mode reduces rational-tangent angle rounding error to 0.26° and suppresses moiré with the yellow +14% frequency offset, but **the rosette pattern itself remains** due to the fundamental limitation of AM screening. Commercial RIPs eliminate moiré at the source by randomizing dot positions with FM (Frequency Modulated) screening, but FM causes tone loss on newsprint because small dots clump together due to high ink absorbency, so AM is more suitable for newspapers. The dot shape is fixed to the elliptical dot, so a 50% midtone tone jump can occur compared to commercial RIPs with tunable dot shapes. Per-region variable screening (different for photo/text areas) is also impossible.

3. **Complex transparency handling**: when transparency objects exist inside external ad EPS files, quality may degrade through the Ghostscript rasterization fallback
4. **Single ICC profile family**: per-press calibration is impossible, and profile replacement is manual work
5. **Dot gain correction curves**: no RIP-side correction, so fine adjustment to press characteristics is limited
6. **Version dependency**: the overprint behavior of the rendering device can change slightly on Ghostscript upgrades, so regression testing is needed

#### Recommendations

| Scenario | Recommendation |
| -------- | -------------- |
| Self-produced pages (text-centered) | This system is suitable (cost-effective, good text quality) |
| Pages containing external advertiser PDFs | Process after preflight verification; consider a commercial RIP for complex transparency |
| Pages where color quality matters | Verify CapTrap / tiff2 trapping results; if insufficient, consider commercial RIP dot gain correction curves and vector trapping |
| Pages with visible moiré | Apply rational-tangent mode (default) and verify. If residual, consider commercial RIP FM/hybrid screening |
| High-volume automated processing | This system is suitable (parallel processing, free, flexible workflow) |
| After press replacement/tuning | ICC profile replacement needed, calibration testing recommended |

---

## 20. References

- `apps/pdf-gen/src/tiff/tiff.ts`: the core implementation file of this document (CapTrap mode)
- `apps/pdf-gen/src/tiff/tiff2.ts`: the custom composite trapping engine mode (`runTiff2`)
- `apps/pdf-gen/src/lib/output-target.ts`: output target parsing, filename generation, status updates
- `apps/pdf-gen/src/lib/print-control.ts`: PrintControl queries
- `apps/pdf-gen/icc/WAN-IFRAnewspaper26v5.icc`: ICC profile for newspaper printing (CMYK output)
- `apps/pdf-gen/icc/WAN-IFRAnewspaper26v5_gr.icc`: ICC profile for newspaper printing (GRAY output)
- `apps/pdf-gen/ARCHITECTURE.md`: overall structure of the pdf-gen package
- `paper-gen/RULES.md`: root coding standards
- `packages/imaging/src/tiff/tiff-to-gray-raw.ts`: `tiffToGrayRaw()` - Step 2 RAW extraction
- `packages/imaging/src/tiff/get-tiff-dimensions.ts`: `getTiffDimensions()` - Step 3 dimension measurement
- `packages/imaging/src/tiff/composite-trap.ts`: `trapCompositeCmyk()` - the custom composite trapping engine used by `tiff2`
- `packages/imaging/src/image/image-meta.ts`: `getImageMeta()` - the base function of `getTiffDimensions`
- `packages/imaging/src/image/image-meta-extended.ts`: `getImageMetaExtended()` - metadata including colorspace classification
- `packages/imaging/src/image/thumbnail.ts`: `generateThumbnail()` - thumbnail generation
- `packages/imaging/src/eps/potrace-runner.ts`: Potrace backend abstraction (WASM/CLI, `POTRACE_BACKEND` environment variable)
