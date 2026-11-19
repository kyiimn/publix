# pdf-gen - ARCHITECTURE.md

> Describes the structural and technical foundations of this project.
> Read this before starting any implementation work.

## PURPOSE

A CLI tool that renders data sent by the print-control monitoring system into actual PDF, TIFF, etc. files and transfers them to the configured target (`LOCAL`, `FTP`).

- **Input**: rendering job data sent by the print-control system (DB `PrintControl` rows)
- **Output**: Press PDF / Screen PDF / TIFF color separation files
- **Transfer targets**:
  - `LOCAL` - local filesystem path
  - `FTP` - remote FTP server (not implemented yet, logs only)

Five independent branches run in polling loops:

| Branch | Entry point | Input status | Output |
|--------|-------------|--------------|--------|
| `press` | `runPress()` | `INIT` | Press CMYK PDF → `press-pdf/` storage |
| `pdf` | `runPdf()` | `PDF` | Screen/deployment PDF (Ghostscript conversion) → `output/` |
| `tiff` | `runTiff()` | `TIFF` | 1-bit halftoned TIFF separations → `output/` (C/M/Y/K plates for CMYK colorType, single B plate for GRAY colorType) |
| `tiff2` | `runTiff2()` | `TIFF` | 1-bit halftoned TIFF separations → `output/` (same input status as `tiff`; replaces Ghostscript CapTrap with the custom composite trapping engine `trapCompositeCmyk` from `@publix/imaging`) |
| `proof` | `runProof()` | `INIT` (ProofPrintControl) | Proof PDF → CUPS printer transfer |

## STACK

| Layer | Choice |
|-------|--------|
| Language | TypeScript 7 (`strict`) |
| Entry point | `src/app.ts` - direct argument parsing (no CLI framework) |
| Runtime executor | vite-node |
| Bundler | Vite 8 |
| Test framework | Vitest 3 |
| Linter | ESLint excluded (TypeScript 7 unsupported) - type checking via `tsc --noEmit` |
| Module system | ESM (`"type": "module"`) |
| Logger | `@publix/core` (shared) |
| PDF library | pdf-lib + @pdf-lib/fontkit |
| Imaging | `@publix/imaging` (clip path, mask, color conversion) |
| Layout engine | `layout-element` (PageEngine + DocumentEngine, run directly in Node.js) - `extractPostData()` extracts printPostData via adopted page engines |
| External tools | Ghostscript (`gs`), ImageMagick (`magick`), Inkscape, Potrace |
| Database | `@publix/cts-db` (Prisma) |

## PROJECT STRUCTURE

```
pdf-gen/
├── src/
│   ├── app.ts                  # Entry point - argument parsing + branch dispatch
│   ├── app.test.ts             # Smoke test
│   ├── document-pdf/           # Shared module - page JSON → PDF generation pipeline
│   │   ├── index.ts            # barrel export
│   │   ├── generate-document-pdf.ts # generateDocumentPdf() - single pipeline entry point
│   │   ├── extract-post-data.ts # Extracts printPostData via DocumentEngine + adopted PageEngines (layout-element) in Node.js — stories cross-page threading included, per-page streaming with page-by-page engine/base64 release
│   │   ├── render-pdf.ts       # Builds PDF with pdf-lib (text/image/border)
│   │   ├── load-fonts.ts       # Loads fonts from DB + base64 conversion
│   │   ├── load-colors.ts      # Loads CMYK colors from DB
│   │   ├── inline-images.ts    # Walks PageData → inline image URLs + collect real paths
│   │   └── types.ts            # Common types (FontEntry, etc.)
│   ├── press/                  # Press PDF branch (consumes document-pdf)
│   │   ├── index.ts            # barrel export
│   │   └── press.ts            # runPress() - polling loop + storage write / status transitions
│   ├── pdf/                    # Screen PDF branch
│   │   ├── index.ts            # barrel export
│   │   └── pdf.ts              # runPdf() - converts press PDF to PC PDF via Ghostscript
│   ├── tiff/                   # TIFF separation branch
│   │   ├── index.ts            # barrel export
│   │   ├── tiff.ts             # runTiff() - tiffscaled32/tiffgray → channel separation → halftone pipeline (Ghostscript CapTrap)
│   │   └── tiff2.ts            # runTiff2() - same pipeline with the custom composite trapping engine (trapCompositeCmyk)
│   ├── proof/                  # Proof print branch (consumes document-pdf)
│   │   ├── index.ts            # barrel export
│   │   ├── proof.ts            # runProof() - polling loop + snapshot read + status transitions + printer transfer
│   │   └── print-proof.ts      # CUPS temporary queue registration/printing (lpadmin/lp/lpstat)
│   └── lib/                    # Shared library
│       ├── index.ts            # barrel export
│       ├── print-control.ts    # PrintControl DB queries + file reads
│       ├── output-target.ts    # OutputTarget parsing, filename templates, status updates
│       ├── storage.ts          # LocalStorageProvider instance
│       ├── overlay-image.ts    # Composites image snippets onto the PDF
│       ├── image-to-pdf-snippet.ts # Image → PDF snippet (clip path + crop)
│       ├── sleep.ts            # Promise-based sleep
│       └── utils.ts            # isFileValid, quietUnlink
├── scripts/
│   ├── measure-render-peak-memory.ts # Peak-memory benchmark (chunked vs single-document rendering, phase-separated)
│   └── verify-render-integrity.ts # Real-data image integrity verification (single-chunk vs chunked+xref merge: raster/text/inkcov diff)
├── icc/
│   ├── WAN-IFRAnewspaper26v5.icc     # ICC profile for newspaper printing (CMYK output)
│   └── WAN-IFRAnewspaper26v5_gr.icc  # ICC profile for newspaper printing (GRAY output, single B plate)
├── docs/
│   ├── press-pdf-generation.md # Press PDF generation detailed guide
│   └── tiff-color-separation.md # TIFF separation detailed guide
├── AGENTS.md
├── ARCHITECTURE.md
├── RULES.md
├── package.json
├── tsconfig.json
└── vitest.config.ts
```

## EXECUTION MODEL {#execution-model}

| Mode | Command | Notes |
|------|---------|-------|
| Development | `vite-node src/app.ts` | Runs TypeScript directly, no compile step |
| Production build | `vite build` | Outputs to `dist/`; entry registered in `package.json#bin` |
| Type check | `tsc --noEmit` | Type check only - never used as build tool |
| Press branch | `vite-node src/app.ts press` | Polling loop: `fetchPrintControl('INIT')` → generate press PDF |
| PDF branch | `vite-node src/app.ts pdf` | Polling loop: `fetchPrintControl('PDF')` → Ghostscript PC PDF conversion |
| TIFF branch | `vite-node src/app.ts tiff` | Polling loop: `fetchPrintControl('TIFF')` → generate separated TIFF (Ghostscript CapTrap) |
| TIFF branch (tiff2) | `vite-node src/app.ts tiff2` | Polling loop: `fetchPrintControl('TIFF')` → generate separated TIFF (custom composite trapping engine) |
| Proof branch | `vite-node src/app.ts proof` | Polling loop: `fetchProofPrintControl()` (status `INIT`) → generate proof PDF → transfer to printer |

### Prohibited tools
`ts-node`, `tsx`, `esbuild` (direct), `webpack` - do not introduce these.

## DATA FLOW

### Press branch

```
PrintControl (status=INIT)
  → fetchPrintControl('INIT')
  → updateStatus(PRESS_PDF_GEN)
  → readPrintControlFile()       # read layout JSON
  → generateDocumentPdf()       # document-pdf shared module (see below)
  → storage.copyRaw()            # store press-pdf (streaming copy from pdfPath)
  → output copy (enablePressPdf)
  → updateStatus(PDF|TIFF|COMPLETE)
```

`generateDocumentPdf()` (`src/document-pdf/`) is the single entry point of the page JSON (PageData) → PDF generation pipeline, shared by all document→PDF consumers including the press branch and proof printing.

```
generateDocumentPdf({ companyUid, pageData })
  → loadFonts() + loadColors()   # load resources from DB (injectable for preloading)
  → inlineImages()               # image URLs → base64 + collect real paths
  → extractPostData()            # DocumentEngine + adopted PageEngines (Node.js) → per-page printPostData stream (mm) — engines/base64 released page-by-page
  → renderPdf()                  # build CMYK PDF with pdf-lib (consumes the stream one page at a time; chunks of PDF_RENDER_CHUNK_PAGES merged in-process by the pure-Node xref merge — no external tool)
  → { pdfPath }                  # on-disk PDF (temp dir) — the caller stream-copies it (storage.copyRaw / fs.copyFile)
```

### PDF branch

```
PrintControl (status=PDF)
  → fetchPrintControl('PDF')
  → updateStatus(PDF_GEN)
  → Ghostscript (gs) converts press-pdf → screen PDF
  → output copy (enablePdf)
  → updateStatus(TIFF|COMPLETE, pdfAt)
```

### TIFF branch

```
PrintControl (status=TIFF)
  → fetchPrintControl('TIFF')
  → updateStatus(TIFF_GEN)
  → Ghostscript renders contone composite (Step 1)
      CMYK colorType: tiffscaled32 device (CMYK composite, in-RIP CapTrap trapping)
      GRAY colorType: tiffgray device (single grayscale plate, no trapping)
  → ImageMagick channel separation (Step 1.5, CMYK only)
      temp_composite.tif → temp_plate_{Cyan|Magenta|Yellow|Black}.tif, composite deleted
  → ImageMagick extracts RAW (Step 2)
  → Ghostscript tiffg4 halftones (Step 3, parallel)
  → output copy (enableTiff)
  → updateStatus(COMPLETE, psAt)
```

### Proof branch

```
Worker startup
  → removeOrphanedQueues()        # delete leftover tmp_* CUPS queues from a killed previous process
ProofPrintControl (status=INIT)
  → fetchProofPrintControl()     # oldest INIT row + PrinterInfo join
  → updateStatus(PRESS_PDF_GEN)
  → readProofSnapshot()          # read proof-print/{companyUid}/{yyyy}/{MM}/{dd}/{uid}.json
  → generateDocumentPdf()        # generate proof PDF via the document-pdf shared module
  → updateStatus(PRINTING)
  → printProof()                 # register CUPS temp queue → lp submit → poll spool completion → verify final status → delete queue
  → updateStatus(SUCCESS|ERROR)
```

`printProof()` (`src/proof/print-proof.ts`) registers a one-off CUPS queue per print with `lpadmin -p tmp_{uuid} -v {device-uri} -E -m {driver}`, submits the PDF with `lp -o fit-to-page`, polls spool departure with `lpstat -o`, verifies the final status (completed/canceled/aborted) with `lpstat -W completed`, then cleans up the queue with `lpadmin -x`. The device URI is composed as `socket://` (JetDirect), `ipp://`, or `lpd://` depending on the printer protocol.

## DEPENDENCY POLICY

- New **runtime** dependencies require user approval before install (`pnpm add`)
- `@types/*` dev dependencies may be added autonomously
- Prefer built-in Node.js APIs over external packages where feasible
- Shared logger is provided by `@publix/core` - do not introduce a separate logger package
- `@publix/imaging` provides clip path extraction, mask rendering, color conversion, and image-to-PDF conversion - do not re-implement these
- `layout-element` is the Web Component layout engine - import only its Node.js engine layer (`PageEngine` + `DocumentEngine` + `FontLoaderEngineImpl`/`ColorRegistryEngineImpl`) in `extractPostData()`. The custom elements / IIFE bundle are browser-only artifacts and must not be imported in Node.js code.

## LINT POLICY

ESLint is intentionally excluded because `typescript-eslint` does not yet support TypeScript 7.
Type safety is enforced via `tsc --noEmit` with `strict: true` in the monorepo's shared tsconfig.
Revisit ESLint integration once `typescript-eslint` ships TS7 support.

## EXTERNAL TOOL DEPENDENCIES

| Tool | Used by | Purpose |
|------|---------|---------|
| Ghostscript (`gs`) | `pdf.ts`, `tiff.ts`, `tiff2.ts`, `@publix/imaging` | PDF conversion, contone rendering + separation, halftone |
| ImageMagick (`magick`) | `tiff.ts`, `tiff2.ts`, `@publix/imaging` | Image metadata lookup, CMYK conversion, channel separation, composite trapping (tiff2) |
| Inkscape | `@publix/imaging` | Vector clipping path extraction fallback |
| Potrace | `@publix/imaging` | Mask channel → SVG conversion |
| CUPS (`lpadmin`, `lp`, `lpstat`) | `src/proof/print-proof.ts` | Proof print - one-off queue registration/printing/spool wait/cleanup |

### CUPS deployment prerequisites {#cups-prerequisites}

The host running the proof branch must satisfy the following. Otherwise all proof prints fail:

| Condition | Reason |
|-----------|--------|
| CUPS daemon (`cupsd`) running | `lp`/`lpstat`/`lpadmin` all communicate with the local cupsd (localhost:631) |
| The pdf-gen execution account is a member of a CUPS administration group | `lpadmin` queue registration/deletion requires membership in the `SystemGroup` of `cups-files.conf` (e.g. `sys root wheel`, `lpadmin` on Debian) |
| cups-filters installed (verify `lpinfo -m` works) | Provides the PDF → printer format filter chain (`universal`, `gstoraster`, etc.). `PrinterDriver` sync (`lpinfo -m`) has the same dependency |

`PrinterDriver` has no creation API - it is registered only via `POST /system/printer-driver/sync` (upsert based on `lpinfo -m`), and the UI only allows selecting from the synced list, so there is no path for an invalid driverId to reach `lpadmin -m`.

## ENVIRONMENT VARIABLES

| Variable | Description | Default |
|----------|-------------|---------|
| `DATABASE_URL` | Prisma/PostgreSQL connection string | - |
| `STORAGE_BASE_DIR` | Storage root path | `../../../../storage` (relative path) |
| `PUBLIX_TEMP_DIR` | Temporary working directory | System temp directory |
| `POTRACE_BACKEND` | Potrace execution backend (`wasm` or `cli`) | `wasm` |
| `PDF_RENDER_CHUNK_PAGES` | PDF rendering chunk size — pages per pdf-lib chunk before a merge (memory bound for very large documents) | `50` |
| `MEASURE_VARIANT` | Peak-memory benchmark variant — `single` (single-chunk render), `chunked` (chunked + xref merge), or `both` (default). Dev/benchmark only (`scripts/measure-render-peak-memory.ts`), not read at runtime. | `both` |