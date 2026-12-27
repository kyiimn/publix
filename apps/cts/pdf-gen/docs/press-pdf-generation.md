# Press PDF Generation Guide

This document explains the entire process by which the **press** branch of the `apps/cts/pdf-gen` CLI in the `publix` project produces a print-ready CMYK PDF from `PageData` (layout JSON). It contains enough detail to reimplement the system from scratch using this document alone, covering code, commands, coordinate conversions, and data flow.

---

## 1. Overview

The `pdf-gen` CLI has five branches.

- `press`: generates high-quality print-ready CMYK PDFs from `PageData`
- `pdf`: generates screen/distribution PDFs (not covered in this document)
- `tiff`: generates separated TIFFs from the press PDF via Ghostscript CapTrap (not covered in this document)
- `tiff2`: generates separated TIFFs from the press PDF via the custom composite trapping engine (not covered in this document)
- `proof`: generates proof prints from proof-print snapshots and sends them to a CUPS printer (not covered in this document)

The core goals of the `press` branch are as follows.

1. Query the `PrintControl` rows targeted for printing from the DB.
2. Load the layout JSON, fonts, colors, and images.
3. Run the `layout-element` engines directly in Node.js — one `PageEngine` per page, all adopted into a `DocumentEngine` — to extract rendering coordinates (mm) per character/image/frame, with cross-page story (text-threading) distribution applied at the document level.
4. Using the extracted coordinates, draw the CMYK PDF directly with `pdf-lib` and external imaging tools.
5. Save the finished PDF to storage and to the output target (LOCAL/FTP).
6. Transition the status to the next step (PDF/TIFF/COMPLETE).

Below is a flow diagram showing the whole pipeline at a glance.

```
┌─────────────────┐
│  fetchPrintControl('INIT')  │  Query the oldest INIT-status row from the DB
└────────┬────────┘
         │
         ▼
┌─────────────────┐
│ updateStatus(PRESS_PDF_GEN) │  Change status to press PDF generating
└────────┬────────┘
         │
         ▼
┌─────────────────┐
│ readPrintControlFile()      │  Read layout JSON from storage
└────────┬────────┘
         │
         ▼
┌─────────────────┐     ┌──────────────┐     ┌──────────────┐
│ loadFonts()     │     │ loadColors() │     │ inlineImages │
└────────┬────────┘     └──────┬───────┘     └──────┬───────┘
         │                    │                    │
         └────────────────────┼────────────────────┘
                              ▼
              ┌───────────────────────────────┐
               │ extractPostData()              │
               │ (DocumentEngine + PageEngines,│
               │  Node.js)                     │
               │  └─ extract printPostData (mm) │
              └───────────────┬───────────────┘
                              │
                              ▼
               ┌───────────────────────────────┐
               │ renderPdf()                    │
               │ (pdf-lib + @publix/imaging) │
               │  ├─ normal: single render      │
               │  ├─ PDF/X-4: single validated  │
               │  │   X-4 render (press-pdf +   │
               │  │   press delivery)            │
               │  └─ PDF/X-1a: render → flatten │
               │      → stamp → validate (same  │
               │      press-pdf + delivery)     │
               └───────────────┬───────────────┘
                              │
                              ▼
              ┌───────────────────────────────┐
               │ storage.copyRaw()             │
              │ press-pdf/{companyUid}/{yyyy}/{MM}/{dd}/{uid}.pdf
              └───────────────┬───────────────┘
                              │
              ┌───────────────┴───────────────┐
              │ output.enablePressPdf === true │
              │   AND pressPdfTarget.type === LOCAL
              │ (on delivery copy failure:     │
              │  roll back saved press-pdf)    │
              ▼
   ┌────────────────────────────────┐
   │ output/{companyUid}/press/{filename}.pdf
   └────────────────────────────────┘
                              │
                              ▼
              ┌───────────────────────────────┐
              │ updateStatus(PDF|TIFF|COMPLETE)
              │ enablePdf → PDF, enableTiff → TIFF, else COMPLETE
              │ (on non-P2025 error: roll back │
              │  saved artifacts; on P2025:    │
              │  keep artifacts for newer ver.)│
              └───────────────────────────────┘
```

The overall entry point is `runPress()` in `apps/cts/pdf-gen/src/press/press.ts`. This function repeatedly calls `fetchPrintControl('INIT')` in an infinite loop and runs `generatePressPdf()` when a target exists.

```typescript
// apps/cts/pdf-gen/src/press/press.ts
export const runPress = async (): Promise<void> => {
  for (;;) {
    const target = await fetchPrintControl('INIT');
    if (target === null) {
      logger.log('No pending press work. Waiting 30s...');
      await sleep(30_000);
      continue;
    }

    try {
      await generatePressPdf(target);
    } catch (error) {
      logger.error('Press PDF generation failed', { uid: target.uid, error });
      if (!isPrismaNotFoundError(error)) {
        await updateStatusWithError(target.uid, target.version);
      }
    }
  }
};
```

---

## 2. Step-by-Step Details

### 2.1 PrintControl Query

`fetchPrintControl(status)` in `apps/cts/pdf-gen/src/lib/print-control.ts` uses `prisma.printControl.findFirst()` to fetch the oldest target. The sort key is `pressedAt ASC`, and it queries only one row at a time. On query, it `select`s all of the following relations.

- `publish` → `pubDate`, `media` → `companyUid`, `mediaId`
- `edition` → `id` (`editionId`)
- `plan` → `page`, `colorType`, `section` → `code`, `region` → `code`
- `adRegion` → `code`
- `output` → `enablePdf`, `enablePressPdf`, `enableTiff`, `enableCropMarks`, `enableBleedMarks`, `pdfTarget`, `pressPdfTarget`, `tiffTarget`, `pdfStandard`, `pdfx4OutputIntent`

The return type `PrintControlTarget` includes the following fields.

```typescript
export type PrintControlTarget = {
  uid: string;
  version: number;
  companyUid: string;
  pubDate: string;          // YYYYMMDD
  output: PrintControlOutput | null;
  mediaId: number;
  editionId: number;
  sectionCode: string;
  regionCode: string;
  adRegionCode: string | null;
  page: number;
  colorType: ColorType;     // page color type (plan.colorType), used for TIFF separation CMYK/GRAY branching
};
```

`version` is used as an optimistic lock. `updateStatus()` must update with `where: { uid, version }`. If `version` does not match, Prisma raises a `P2025` error (record not found). `isPrismaNotFoundError()` uses `isPrismaError(error) && error.code === 'P2025'` from `@publix/cts-db`. In `generatePressPdf()`, a `P2025` error logs a warning and **keeps** saved artifacts (protecting any newer version sharing the deterministic storage path), while non-`P2025` errors roll back saved artifacts before rethrowing. `runPress()` then catches the error and marks the job `ERROR` via `updateStatusWithError()` only when `!isPrismaNotFoundError(error)`, so a version mismatch is not silently ignored.

### 2.2 Status Update

When `generatePressPdf()` starts, it immediately calls `updateStatus(target.uid, 'PRESS_PDF_GEN', target.version)`. At the end, it decides the next status based on the `enablePdf` and `enableTiff` flags.

```typescript
const nextStatus: PrintStatus =
  target.output?.enablePdf === true ? 'PDF'
    : target.output?.enableTiff === true ? 'TIFF'
      : 'COMPLETE';
```

On error, `updateStatusWithError()` sets `status: 'ERROR'` with the same `where: { uid, version }` condition as `updateStatus()`. However, if this function itself fails, it only logs and does not rethrow the exception.

### 2.3 Reading the PrintControl File

`readPrintControlFile(target)` reads the file at the `print-control/{companyUid}/{yyyy}/{MM}/{dd}/{uid}.{version}.json` path from storage, parses it with `JSON.parse()`, and validates the shape via `isValidDocumentData(parsed, { requireNonEmptyPages: true })`.

```typescript
const dir = buildStorageDir('print-control', target.companyUid, { pubDate: target.pubDate });
const fileName = `${target.uid}.${target.version}.json`;
const relativePath = join(dir, fileName);
const buffer = await storage.read(relativePath);
const parsed: unknown = JSON.parse(buffer.toString('utf-8'));
if (!isValidDocumentData(parsed, { requireNonEmptyPages: true })) {
  throw new Error(`Print-control file is not valid DocumentData (uid=${target.uid}, version=${target.version})`);
}
return parsed;
```

### 2.4 Loading Fonts/Colors/Images

The three resources are loaded sequentially.

#### 2.4.1 Font Loading

`loadFonts(companyUid)` fetches rows with `isUse = true` from the `FontInfo` table, ordered by `sort ASC`. Each font file is read from the `buildStoragePath('font', companyUid, fontInfo.uid, fontInfo.extension)` path and converted to a `base64` string.

```typescript
const fonts: FontEntry[] = [];
for (const fontInfo of fontInfos) {
  const relativePath = buildStoragePath('font', companyUid, fontInfo.uid, fontInfo.extension);
  const buffer = await storage.read(relativePath);
  fonts.push({
    family: fontInfo.name,
    base64Data: buffer.toString('base64'),
  });
}
```

`FontEntry` is defined as follows.

```typescript
export type FontEntry = {
  family: string;
  base64Data: string;
};
```

One TTF file is loaded per family, with no weight/style file variants. Weight, style, and italic are style-layer concerns: they live in `TextStyle` (and per-run inline styles) in the layout data, and `printPostData` carries them per character as `fontWeight`/`fontStyle`. The PDF renderer then synthesizes bold and italic at draw time (see §4.3), so no separate font file per weight/style is needed.

#### 2.4.2 Color Loading

`loadColors(companyUid)` queries rows with `isUse = true` from the `ColorInfo` table and builds a `Record<string, CMYKColor>` keyed by `name`. The value range is `0 ~ 255`.

```typescript
const colorSet: ColorSet = {};
for (const color of colorInfos) {
  colorSet[color.name] = {
    c: color.cyan,
    m: color.magenta,
    y: color.yellow,
    k: color.black,
  };
}
```

색 해석 우선순위는 **문서 임베드 스냅샷 우선**이다 (`generate-document-pdf.ts` `resolveColorSet`):

1. `pageData.colors` — 저장 시점 색 스냅샷 (T6 시점 고정).
2. `input.colorSet` — 사전 로드(배치 워커 재사용 편의).
3. `loadColors(companyUid)` — DB (레거시 문서(`colors` 없음) 전용 폴백).

문서 스냅샷이 있으면 DB를 읽지 않는다 — 저장 후 DB 색이 바뀌어도 PDF는 저장 시점 값을 낸다. 스타일은 로더를 두지 않고 엔진이 `pageData.styles`를 해석한다 (명명 스타일: `packages/layout-element/docs/NAMED_STYLE.md`).

#### 2.4.3 Image Inlining

`inlineImages(pageData, companyUid)` traverses the `PageData` and finds nodes whose `ImageData.url` is in the `IMAGE/{uid}` or `AD/{uid}` form. It processes these URLs in two ways.

1. **base64 substitution for engine rendering**
   - Queries the metadata (extension, version, owning company) for the UID from the `Image` or `Ad` table.
   - Ignores it if the company UID does not match.
   - Reads the `{uid}.work.{version}.png` file under `buildStorageDir('image' | 'ad', companyUid, { createdAt })` and converts it to base64.
   - Replaces `image.url` with `data:image/png;base64,...`.
   - Sets `image.id` to the original URL string (so that `printPostData` can obtain the original identifier via `data.id`).

2. **Collecting real image paths for print post-processing**
    - Uses the same UID to look up the relative storage path of the `{uid}.{version}.{extension}` file.
    - Stores it in the `realImages` map as `originalUrl → { uid, type, storagePath, skipPathExtraction }`. Ads always get `skipPathExtraction: true`; images follow the DB flag (see §5.0).

```typescript
export type RealImageInfo = {
  uid: string;
  type: 'image' | 'ad';
  storagePath: string;
  skipPathExtraction: boolean;
};
```

`inlineImages()` mutates the `PageData` in place and returns both the modified `pageData` and the `realImages` map.

```typescript
const { pageData: inlinedDoc, realImages } = await inlineImages(pageData, target.companyUid);
```

---

## 3. printPostData Extraction (DocumentEngine + PageEngine, Node.js)

This step is the most important part of the whole pipeline. It runs the `layout-element` engines directly in a Node.js environment to compute the layout — a `PageEngine` per page, all adopted into a `DocumentEngine` — then extracts each element's rendering coordinates (mm), per-character coordinates, fonts, character width ratios, and CMYK colors. The document-level pass distributes story (text-threading) chains across pages before extraction, so continued text frames (stored without `content`) print their share of the story.

The implementation generates printPostData using only the engine layer. All coordinate units are **mm**, and the engine's grid/metric calculations are the source of truth.

### 3.1 Engine Initialization

`extractPostData()` in `packages/pdf-renderer/src/document-pdf/extract-post-data.ts` runs in pure Node.js. It imports the Node.js-compatible engine implementations from `layout-element` (`FontLoaderEngineImpl`, `ColorRegistryEngineImpl`) and injects resources.

```typescript
import {
  PageEngine,
  DocumentEngine,
  FontLoaderEngineImpl,
  ColorRegistryEngineImpl,
  normalizeDocumentData,
  type DocumentData,
  type PageData,
  type PrintPostData,
  type CMYKColorSet,
  type Font,
} from 'layout-element/engine';

const colorRegistry = ColorRegistryEngineImpl.create();
colorRegistry.init(colorSet);            // inject CMYKColorSet (0~255)

const fontLoader = FontLoaderEngineImpl.create();
const fontInputs: Font[] = fonts.map((f) => ({
  family: f.family,
  base64Data: f.base64Data,              // base64 font data
}));
await fontLoader.init(fontInputs);       // parse fonts with opentype.js
```

- `ColorRegistryEngineImpl` is a lightweight registry that only provides color name → CMYK value lookups. It does not fetch `color.json` and uses only the injected `colorSet`.
- `FontLoaderEngineImpl` removes the `FontFace`/`document.fonts` dependency and only performs opentype.js parsing. `init()` decodes base64 and prepares glyph metrics with `opentype.parse()`; a failure to parse an individual font quietly skips only that font.

### 3.2 Page Engine Build and Document-Level Thread Pass

The extraction runs in two stages, then returns a **per-page lazy stream** (`AsyncIterable`) so that only one page's print data is alive at a time while the renderer consumes it.

**Stage 1 — per-page build (PageEngine).** One engine per `pages[i]`, preserving page boundaries and dimensions. Extraction always reads from the page engines because the flat `DocumentEngine.printPostData` array loses page boundaries:

```typescript
const doc = normalizeDocumentData(documentData); // legacy children-root input wraps into pages[0]; stories are preserved
const builtPages: { page: PageData; engine: PageEngine }[] = [];
for (const page of doc.pages ?? []) {
  const engine = PageEngine.create(page, fontLoader, colorRegistry, undefined);
  // Required in ESM environments: pre-load pngjs before layout()
  engine.childrenData = page.children ?? [];
  await engine.prepareImageDecoder();
  engine.layout();
  releaseInlinedImageUris(page); // base64 data URIs are already decoded to RGBA — drop the strings now
  builtPages.push({ page, engine });
}
```

**Stage 2 — document adoption and thread distribution (DocumentEngine).** The page engines are adopted into a `DocumentEngine` (by reference — no engine duplication) and a document-level `layout()` pass distributes story chains. This mirrors the editor's DOM path (`LayoutDocumentElement.layout()` → `adoptPageEngines`), keeping print output consistent with what the editor renders:

```typescript
const docEngine = DocumentEngine.create(doc, fontLoader, colorRegistry, undefined);
docEngine.adoptPageEngines(builtPages.map((built) => built.engine));
docEngine.layout();          // story (text-threading) chain distribution — no-op when no chains exist
docEngine.ensureCommitted(); // commit pending setter changes before reading printPostData

// Overlap computation is now final for the whole document (no further layout) —
// release every page's image pixels via the consumption-only contract API
// (geometry: displayRect / overlap results / printPostData stay intact).
for (const built of builtPages) built.engine.releaseImagePixels();

// Per-page lazy stream — each page's engine is released right before it is
// yielded, so only one page's printPostData is alive while the consumer draws.
return { pages: createPageStream(builtPages) };
```

- The last `ppm` argument of `PageEngine.create(data, fontLoader, colorRegistry, ppm?)` is optional and is not used in engine computations.
- `prepareImageDecoder()` pre-loads the `pngjs` module that decodes base64 data URIs (`data:image/png;base64,...`) into RGBA pixels in Node.js. In ESM/bundled environments a synchronous `require` fails, so it falls back through `module.createRequire` → dynamic import. It must be called before `layout()` for `ImageEngine` to obtain image pixel data.
- `engine.layout()` recursively computes the frame tree of the `PageData` and builds the `FrameEngine`/`TextFrameEngine`/`ImageEngine`/`TableEngine` tree.
- `DocumentEngine.layout()` = `_ensureAutoThreads()` + `_layoutThreads()`. Explicit `stories` chains are distributed sequentially across pages — a continued frame is stored without `content`, so only this document-level pass fills it. When no explicit stories exist, group-article detection (audit §6.7.5 option B) can form per-article auto chains from `contentUid`-grouped body frames; documents with no chain candidates are a no-op, so thread-less documents print byte-identically to the pre-adoption pipeline.
- `printPostData` getters throw `createDirtyError` on dirty engines — `ensureCommitted()` is the explicit commit boundary between the thread pass and extraction.
- **Memory bounding (stage 1)**: after a page's `layout()`, its base64 data URIs are dropped (already decoded to RGBA in the engine — the input `documentData` is consumed, not reused). The returned stream yields pages one by one and releases each page's engine right before yielding, so the concurrent working set is the (base64-free) engines + one page's `printPostData`.
- **Memory bounding (stage 2 — image pixels)**: right after the document-level thread pass and `ensureCommitted()`, `PageEngine.releaseImagePixels()` drops every page's `rgbaData` (overlap computation is final; geometry stays intact). The extraction/render window therefore holds no image pixels at all.
- **Memory bounding (stage 2 — renderer)**: `renderPdf` renders in chunks of `PDF_RENDER_CHUNK_PAGES` (default 50) — each chunk is flushed to a temp file, its pdf-lib document dropped, and the chunks are merged at the end by the in-process pure-Node xref merge (see §4.7, no external tool). A single-chunk render never merges and is byte-identical to the legacy single-document path.
- The final PDF is returned as an on-disk path (`pdfPath`) — never buffered whole; callers stream-copy it via `storage.copyRaw()` / `fs.copyFile`.

### 3.3 Structure of the printPostData Array

`engine.printPostData` is a flat array whose elements are sorted by z-index **ascending**. Since PDF renders later-drawn items on top, drawing in this order as-is makes later elements cover earlier ones. This is why the 2-pass processing in §4.2 is needed.

All coordinate and size units are **mm**. The pt conversion happens in render-pdf.ts.

The `PrintPostData` type is defined in `packages/layout-element/src/types/print/post-data.type.ts`.

```typescript
export type PrintPostDataRect = {
  x: number;        // mm (absolute, document-based)
  y: number;        // mm (absolute, document-based)
  width: number;    // mm
  height: number;   // mm
};

export type PrintPostDataChar = {
  char: string;
  rect: PrintPostDataRect;
  fontFamily: string;    // family name registered in FontLoader
  fontSize: number;      // mm
  fontWeight: number;    // e.g. 400, 700
  fontStyle: 'normal' | 'italic';  // resolved from TextStyle.fontStyle → inheritStyle.fontStyle → 'normal'
  widthRatio: number;    // character width ratio, e.g. 0.9
  letterSpacing: number; // letter spacing (em)
  spaceRatio: number;     // space width ratio (em)
  color: CMYKColor;      // value looked up from ColorRegistry
};

export type PrintPostBorderEdge = {
  direction: 'horizontal' | 'vertical';
  x: number;          // mm (absolute)
  y: number;          // mm (absolute)
  length: number;     // mm
  width: number;      // mm (border thickness)
  color: CMYKColor;
  style: 'solid' | 'dotted' | 'dashed';
  lineIndex: number;  // grid line index, for outer/inner border alignment
};

export type PrintPostDiagonal = {
  direction: 'tl-br' | 'tr-bl';
  x1: number;  // mm (absolute)
  y1: number;  // mm (absolute)
  x2: number;  // mm (absolute)
  y2: number;  // mm (absolute)
  width: number; // mm (line thickness)
  color: CMYKColor;
};

export type PrintPostData<T = FrameData | ImageData | TextFrameData | TableData | TableRowData | TableCellData> = {
  color?: CMYKColor;
  backgroundColor?: CMYKColor;       // frame / td background color
  backgroundOpacity?: number;         // frame / td background opacity (0~1)
  data: T;
  rect: PrintPostDataRect;
  chars?: PrintPostDataChar[];        // used by textFrame only
  borderEdges?: PrintPostBorderEdge[]; // used by table only
  tableRowCount?: number;             // used by table only, for outer border detection
  tableColCount?: number;             // used by table only, for outer border detection
  diagonals?: PrintPostDiagonal[];     // used by td only
};
```

Type notes: `fontSize` is a number in mm, `fontWeight` is a number, `fontStyle` is `'normal' | 'italic'`, and the `letterSpacing`, `spaceRatio`, `lineIndex`, `tableRowCount`, and `tableColCount` fields are provided as well.

### 3.4 How Each Engine Generates printPostData

Each engine class implements its own `printPostData` getter and generates coordinates from engine data alone, without the DOM.

#### 3.4.1 PageEngine

`PageEngine.printPostData` sorts its child FrameEngines by z-index ascending, traverses them, and flattens each frame's `printPostData`.

```typescript
get printPostData(): PrintPostData[] {
  if (this._dirty) throw createDirtyError('PageEngine');
  const data: PrintPostData[] = [];
  const sorted = [...this._childFrameEngines].sort((a, b) => a.zIndex - b.zIndex);
  for (const frameEngine of sorted) {
    data.push(...frameEngine.printPostData);
  }
  return data;
}
```

If data changed after the `layout()` call (`_dirty`), it throws `createDirtyError`. Every engine getter performs the same dirty check.

#### 3.4.2 FrameEngine

`FrameEngine.printPostData` first pushes its own item (border color `color`, background color `backgroundColor`/`backgroundOpacity`, rect), then sorts child engines by z-index ascending and recursively flattens them. It branches to `FrameEngine`/`TextFrameEngine`/`ImageEngine`/`TableEngine` depending on the child type.

```typescript
get printPostData(): PrintPostData[] {
  if (this._dirty) throw createDirtyError('FrameEngine');
  const data: PrintPostData[] = [];

  const doc = this._findDocumentEngine();
  const colorRegistry = doc?._colorRegistry;

  const rect = this.absRect;
  data.push({
    color: this._data.borderColor && colorRegistry
      ? colorRegistry.get(this._data.borderColor)
      : undefined,
    backgroundColor: this._data.backgroundColor && colorRegistry
      ? colorRegistry.get(this._data.backgroundColor)
      : undefined,
    backgroundOpacity: this._data.backgroundOpacity ?? 1,
    data: this.extractData,
    rect: {
      x: rect.absLeft,
      y: rect.absTop,
      width: rect.absWidth,
      height: rect.absHeight,
    },
  });

  const sorted = [...this._childEngines].sort((a, b) => {
    const az = a instanceof FrameEngine ? a.zIndex : 0;
    const bz = b instanceof FrameEngine ? b.zIndex : 0;
    return az - bz;
  });
  for (const child of sorted) {
    if (child instanceof FrameEngine) data.push(...child.printPostData);
    else if (child instanceof TextFrameEngine) data.push(...child.printPostData);
    else if (child instanceof ImageEngine) {
      data.push(...child.buildPrintPostData(this.contentAbsRect));
    }
    else if (child instanceof TableEngine) {
      data.push(...child.printPostData);
    }
  }

  return data;
}
```

The rect comes from `absRect` (absolute mm coordinates relative to the document). Note that the coordinates are mm, not px.

#### 3.4.3 TextFrameEngine

`TextFrameEngine.printPostData` calls `buildTextFramePrintPostData()` to generate the rect for the whole textFrame and the `chars` array for each character. Since there is no DOM, it directly traverses `columnContents` (the column/line/part structure computed by the engine).

```typescript
get printPostData(): PrintPostData[] {
  if (this._dirty) throw createDirtyError('TextFrameEngine');
  const cr = this._resources.colorRegistry;
  const fl = this._resources.fontLoader;
  const parentAbsRect = this._data.parentAbsRect;
  return buildTextFramePrintPostData(
    this, cr, fl,
    this.extractData,
    parentAbsRect.absLeft, parentAbsRect.absTop,
    this._inheritStyle?.parentWidth ?? 0,
    this._inheritStyle?.parentHeight ?? 0,
  );
}
```

The core logic of `buildTextFramePrintPostData()` is as follows.

```typescript
for (let colIdx = 0; colIdx < columnContents.length; colIdx++) {
  const col = columnContents[colIdx];
  // Compute the column's left offset (accumulate columnWidths/gaps)
  for (let li = 0; li < col.length; li++) {
    const lineData = col[li];
    // Lines exceeding the column height (overflow) are excluded via break
    if (effectiveColumnHeightMm > 0 && visibleLineIndex * lineHeightMm >= effectiveColumnHeightMm) break;

    const { textBlockStyle } = lineData;

    // Line top y = textFrame absolute y + alignment offset + line index × line height
    const lineTopMm = absTopMm + alignOffsetMm + cumulativeTopMm;

    for (const part of lineData.parts) {
      // charOffsets: x offset of each character within the line (mm)
      for (let j = stripStart; j < stripEnd; j++) {
        const inlineStyle = inlineStyles?.[j];   // per-run inline style (highest priority)
        const charOffsetMm = charOffsets !== undefined && (j - stripStart) < charOffsets.length
          ? (charOffsets[j - stripStart] ?? 0)
          : 0;
        const charXMm = colLeftMm + partAbsLeftMm + charOffsetMm;

        const { swidth } = engine.getCharWidths(char, inlineStyle);

        const colorName = inlineStyle?.color
          ?? textStyle?.color
          ?? inheritStyle?.color;
        const cmyk = colorName !== undefined
          ? colorRegistry.get(colorName)
          : { c: 0, m: 0, y: 0, k: 255 };   // K100 black when unspecified

        chars.push({
          char,
          rect: { x: charXMm, y: lineTopMm, width: charWidthMm, height: charHeightMm },
          fontFamily: fontLoader.getFontFamily(charFontFamilyName),
          fontSize: charFontSize,
          fontWeight: inlineStyle?.fontWeight ?? textStyle?.fontWeight ?? inheritStyle?.fontWeight ?? 400,
          fontStyle: inlineStyle?.fontStyle ?? textStyle?.fontStyle ?? inheritStyle?.fontStyle ?? 'normal',
          widthRatio: inlineStyle?.widthRatio ?? engine.widthRatio,
          letterSpacing: inlineStyle?.letterSpacing ?? engine.effectiveTextStyle.letterSpacing!,
          spaceRatio: inlineStyle?.spaceRatio ?? engine.spaceRatio,
          color: cmyk,
        });
      }
    }
    visibleLineIndex++;
  }
}
```

The key points are as follows.

- Overflow lines (exceeding the column height) are excluded via `break`.
- Every per-character style is resolved with the **per-run inline style first**: `inlineStyle?.color ?? textStyle?.color ?? inheritStyle?.color`, falling back to K100 black when all are absent. The same priority (inline run → textFrame `textStyle` → inherited `inheritStyle` → default) applies to `fontWeight`, `fontStyle`, `widthRatio`, `letterSpacing`, and `spaceRatio`.
- Each character's x coordinate is determined by `charOffsets` (per-character offsets computed by the engine, in mm).
- The character width ratio (`widthRatio`) is resolved per run (`inlineStyle?.widthRatio ?? engine.widthRatio`), and character widths are computed from font metrics by `getCharWidths()`.
- `fontFamily` is converted to the internally mapped name via `FontLoader.getFontFamily()`.

#### 3.4.4 ImageEngine

`ImageEngine` has no `printPostData` getter, only a `buildPrintPostData(absRect)` method. The parent FrameEngine passes in its content area (`contentAbsRect`). It converts the display rect into `ImageData.x/y/width/height` (relative coordinates inside the frame, in mm) and includes them.

```typescript
buildPrintPostData(absRect: AbsRect): PrintPostData[] {
  const display = this.displayRect;
  const x = display.absLeft - absRect.absLeft;
  const y = display.absTop - absRect.absTop;
  const width = display.absWidth;
  const height = display.absHeight;

  const base = this.extractData;
  const data: ImageData = {
    ...base,
    x, y, width, height,
  };

  return [{
    data,
    rect: { x: absRect.absLeft, y: absRect.absTop, width: absRect.absWidth, height: absRect.absHeight },
  }];
}
```

In the PDF generation step, `data.x/y/width/height` is used to compute the region (mm) to crop from the original image.

#### 3.4.5 TableEngine

`TableEngine.printPostData` generates, in order: (1) the table-wide item + `borderEdges`, (2) each cell's td item (background/diagonals), and (3) the frames inside cells. `borderEdges` is the result of converting the segments interpreted by `TableBorderStore.toSegments()` under border-collapse rules into absolute mm coordinates relative to the parent rect.

```typescript
get printPostData(): PrintPostData[] {
  if (this._dirty) throw createDirtyError('TableEngine');
  const data: PrintPostData[] = [];
  const colorRegistry = this._getColorRegistry();
  const parentAbsRect = this._parentFrame.absRect;

  // 1. table item + borderEdges
  const borderEdges: PrintPostBorderEdge[] = [];
  if (this._gridResolution && this._borderStore) {
    const segments = this._borderStore.toSegments(
      this._gridResolution.rowHeights,
      this._gridResolution.colWidths,
    );
    for (const seg of segments) {
      borderEdges.push({
        direction: seg.direction,
        x: parentAbsRect.absLeft + seg.x,
        y: parentAbsRect.absTop + seg.y,
        length: seg.length,
        width: seg.width,
        color: colorRegistry ? colorRegistry.get(seg.color) : { c: 0, m: 0, y: 0, k: 255 },
        style: seg.style,
        lineIndex: seg.lineIndex,
      });
    }
  }

  data.push({
    data: this._data,
    rect: { x: parentAbsRect.absLeft, y: parentAbsRect.absTop, width: parentAbsRect.absWidth, height: parentAbsRect.absHeight },
    borderEdges: borderEdges.length > 0 ? borderEdges : undefined,
    tableRowCount: this._gridResolution?.rowCount,
    tableColCount: this._gridResolution?.colCount,
  });

  // 2. td item per cell + inner frame printPostData
  for (const rowEngine of this._rowEngines) {
    for (const cellEngine of rowEngine.cellEngines) {
      // td item: backgroundColor, backgroundOpacity, diagonals
      // Diagonal endpoints are adjusted to just inside the border (EDITING_TABLE.md 9.4 rule)
      // ...
      data.push({
        backgroundColor: cellData?.backgroundColor && colorRegistry
          ? colorRegistry.get(cellData.backgroundColor)
          : undefined,
        backgroundOpacity: cellData?.backgroundOpacity,
        data: cellData ?? { type: 'td', children: [] },
        rect: { x: cellAbsRect.absLeft, y: cellAbsRect.absTop, width: cellAbsRect.absWidth, height: cellAbsRect.absHeight },
        diagonals: diagonals.length > 0 ? diagonals : undefined,
      });

      const frameEngine = cellEngine.frameEngine;
      if (frameEngine) {
        data.push(...frameEngine.printPostData);
      }
    }
  }

  return data;
}
```

- Each edge in `borderEdges` has a `direction` (horizontal/vertical), start coordinates (x/y, mm), length (mm), thickness (width, mm), color, style, and `lineIndex` (grid line index).
- Diagonal endpoints are adjusted inward from the cell boundary by the border thickness (outer edges use the full thickness, inner edges half. EDITING_TABLE.md 9.4 alignment rule).
- The td item includes `diagonals`; `'tl-br'` means top-left → bottom-right and `'tr-bl'` means top-right → bottom-left. Multiple diagonals are allowed (X marks).

TR (TableRow) has no rendering items (background/border/content), so no separate entry is added to the `PrintPostData` array.

### 3.5 End of extractPostData

The extraction step has no separate cleanup. At the time `engine.printPostData` is accessed, all engines must be in a clean state — the pipeline calls `DocumentEngine.ensureCommitted()` right after the document-level thread pass (if dirty, `createDirtyError` is thrown).

---

## 4. PDF Rendering (pdf-lib)

`renderPdf()` in `packages/pdf-renderer/src/document-pdf/render-pdf.ts` receives a per-page `printPostData` stream (`AsyncIterable`) and generates a CMYK PDF with `pdf-lib`, drawing one page at a time.

### 4.1 Page Creation and Font Embedding

```typescript
const pdfDoc = await PDFDocument.create();
pdfDoc.registerFontkit(fontkit);

const page = pdfDoc.addPage([widthMm * MM_TO_PT, heightMm * MM_TO_PT]);
```

The unit conversion constant is as follows.

```typescript
const MM_TO_PT = 72 / 25.4;    // 1 mm = 2.834645... pt
```

Since all coordinates in printPostData are in mm, there is no px conversion constant (`PX_TO_PT = 72/96`).

Fonts are embedded once per `family` while iterating over the `fonts` array. The cache key is the family name alone (`buildFontKey = (family) => family`), because there is exactly one font file per family (see §2.4.1).

```typescript
const buildFontKey = (family: string): FontKey => family;

const embedFonts = async (pdfDoc: PDFDocument, fonts: FontEntry[]): Promise<FontCache> => {
  const cache: FontCache = new Map();
  for (const entry of fonts) {
    const key = buildFontKey(entry.family);
    if (cache.has(key)) continue;
    const buffer = Buffer.from(entry.base64Data, 'base64');
    const font = await pdfDoc.embedFont(buffer, { subset: true });
    cache.set(key, font);
  }
  return cache;
};
```

`subset: true` includes only the glyphs that are needed, reducing file size.

### 4.2 Processing postData (2-pass)

`renderPdf()` processes the `postData` array by **iterating over it twice**. This resolves the mismatch between the push order of `postData` and the PDF rendering order (z-index).

`postData` is pushed from the layout-element engines in the order `table → td → frames inside cells → textFrame/image` (the table item comes before the cell items). Since PDF renders later-drawn items on top, a single loop would cause **the TD background to cover the table border**. To fix this:

1. **Pass 1 (backgrounds)**: Draw the `backgroundColor` of `td` and `frame` first. These must sit under borders/content, so they are processed first.
2. **Pass 2 (borders + diagonals + content)**: Draw the `table`'s `borderEdges`, the `td`'s `diagonals`, the `frame`'s border, the `textFrame`'s `chars`, and `image`.

```typescript
// Pass 1: background colors (td, frame)
for (const postItem of postData) {
  const type = postItem.data.type;

  if (type === 'td') {
    const { backgroundColor, backgroundOpacity, rect } = postItem as PrintPostData<TableCellData>;
    if (backgroundColor !== undefined) {
      drawBackground(page, {
        color: backgroundColor,
        rect,
        ...(backgroundOpacity !== undefined && { opacity: backgroundOpacity }),
      });
    }
  } else if (type === 'frame') {
    const { data, rect, backgroundColor, backgroundOpacity } = postItem as PrintPostData<FrameData>;
    if (backgroundColor !== undefined) {
      drawBackground(page, {
        color: backgroundColor,
        rect,
        ...(backgroundOpacity !== undefined && { opacity: backgroundOpacity }),
      });
    }
  }
}

// Pass 2: borders + diagonals + content
for (const postItem of postData) {
  const type = postItem.data.type;

  if (type === 'table') {
    const tablePost = postItem as PrintPostData<TableData>;
    const { borderEdges, tableRowCount, tableColCount } = tablePost;
    if (borderEdges !== undefined && borderEdges.length > 0) {
      drawTableBorderEdges(page, {
        edges: borderEdges,
        rowCount: tableRowCount ?? 0,
        colCount: tableColCount ?? 0,
      });
    }
  } else if (type === 'td') {
    const { diagonals } = postItem as PrintPostData<TableCellData>;
    if (diagonals !== undefined && diagonals.length > 0) {
      drawDiagonals(page, { diagonals });
    }
  } else if (type === 'text-frame') {
    // → §4.3 drawing characters
  } else if (type === 'image') {
    // → §4.4 drawing images
  } else if (type === 'frame') {
    // → §4.5 drawing borders
  }
}
```

The `tr` type is not added to the `printPostData` array as an item (TableEngine generates cell items directly), so there is no branch for it.

### 4.3 Drawing Characters

Items in `printPostData` with `data.type === 'text-frame'` draw characters by iterating over the `chars` array. The key is converting each character's `rect` to the PDF coordinate system, and applying transforms when the character width ratio (`widthRatio`) is not 1 or when synthetic bold/italic is needed.

```typescript
const drawTextFrameChars = (
  page: ReturnType<PDFDocument['addPage']>,
  cache: FontCache,
  chars: PrintPostDataChar[],
): void => {
  const { height: pdfHeightPt } = page.getSize();
  for (const c of chars) {
    const font = resolveFont(cache, c.fontFamily);
    const fontSizePt = c.fontSize * MM_TO_PT;
    const ascent = font.heightAtSize(fontSizePt, { descender: false });
    const color = cmyk(c.color.c / 255, c.color.m / 255, c.color.y / 255, c.color.k / 255);

    const xPt = c.rect.x * MM_TO_PT;
    const yTopPt = c.rect.y * MM_TO_PT;
    const yPt = pdfHeightPt - yTopPt - ascent;

    // Synthetic bold: stroke thickness scales linearly with weight (400 and below stay untouched)
    const strokePt = (c.fontWeight - 400) * (fontSizePt / SYNTHETIC_BOLD_DENOMINATOR_PER_UNIT);
    const isBold = strokePt > 0;
    const isItalic = c.fontStyle === 'italic';
    const hasWidthRatio = c.widthRatio !== 1;

    if (hasWidthRatio || isBold || isItalic) {
      page.pushOperators(
        pushGraphicsState(),
        translate(xPt, yPt),
        ...hasWidthRatio ? [scale(c.widthRatio * 0.95, 1)] : [],
        ...isItalic ? [skewDegrees(SYNTHETIC_ITALIC_SKEW_DEGREES, 0)] : [],
      );
      if (isBold) {
        page.pushOperators(
          setLineWidth(strokePt),
          setStrokingCmykColor(c.color.c / 255, c.color.m / 255, c.color.y / 255, c.color.k / 255),
          setTextRenderingMode(TextRenderingMode.FillAndOutline),
        );
      }
      page.drawText(c.char, { x: 0, y: 0, size: fontSizePt, font, color });
      page.pushOperators(popGraphicsState());
    } else {
      page.drawText(c.char, {
        x: xPt,
        y: yPt,
        size: fontSizePt,
        font,
        color,
      });
    }
  }
};
```

Coordinate conversion explained.

- `xPt = rect.x * MM_TO_PT`: converts the absolute document-based mm x to PDF pt. PDF is also left-based, so it is used as-is.
- `yTopPt = rect.y * MM_TO_PT`: converts the absolute document-based mm y to PDF pt.
- `yPt = pdfHeightPt - yTopPt - ascent`: PDF's origin is the bottom-left, so the Y axis is flipped. Here `ascent` is the height above the character's baseline, computed with `font.heightAtSize(fontSizePt, { descender: false })`. This makes the character's baseline the PDF y coordinate.

`fontSizePt = c.fontSize * MM_TO_PT`. `c.fontSize` is the character size (mm) computed by the engine.

#### 4.3.1 Synthetic Bold and Italic

Because only one font file per family is embedded (§2.4.1), bold and italic are synthesized at draw time from the per-character `fontWeight`/`fontStyle` values carried in `printPostData`:

- **Faux bold (stroke)**: `strokePt = (fontWeight - 400) × (fontSizePt / 12000)`. The stroke thickness grows linearly with weight: weight 500 → 1/60 of the font size, 600 → 1/40, 700 → 1/30, 800 → 1/24, 900 → 1/18. Weights of 400 and below produce no stroke. The stroke is enabled with `setLineWidth(strokePt)`, `setStrokingCmykColor(...)` (same CMYK values as the fill), and `setTextRenderingMode(TextRenderingMode.FillAndOutline)`, so the glyph is filled and outlined in one pass.
- **Faux italic (skew)**: `skewDegrees(14, 0)` approximates the roughly 14-degree slant of browser faux italic (oblique).
- **Branch condition**: the graphics-state path is taken when `hasWidthRatio || isBold || isItalic`. All three transforms compose inside one `pushGraphicsState()`/`popGraphicsState()` pair: `translate` → `scale(widthRatio × 0.95, 1)` (width ratio only) → `skewDegrees(14, 0)` (italic only), then the bold stroke operators, then `drawText(0, 0)`.

#### 4.3.2 The `widthRatio * 0.95` Correction Factor (never remove)

In `c.widthRatio * 0.95` passed to `scale()`, the `0.95` is **not just a magic number.** It compensates for a systematic discrepancy between opentype.js's glyph width computation and pdf-lib's actual PDF rendering, and it was derived through experimentation. **Do not remove it or replace it with another value without understanding why it exists.** The rationale is documented in this document only; there is no corresponding comment at the `scale()` call site in `render-pdf.ts`.

**Why this correction is needed:**

1. The `layout-element` engine computes textFrames as a column/line/part structure and produces per-character x offsets (`charOffsets`) reflecting the character width ratio (`widthRatio`) and character widths (`swidth` from `getCharWidths()`). These computed values are the "ground truth". Line break positions and textFrame alignment are both decided based on these values.

2. In the PDF rendering step, `pdf-lib` draws glyphs with `drawText()`. `pdf-lib` reads glyph metrics from the font file using the opentype.js parser to compute glyph widths, and this computation differs from the engine's font metric computation by **about 5%**. The difference stems from opentype.js's hinting/rounding handling and differences in the engine's metric computation pipeline.

3. When the width ratio is not involved (`widthRatio === 1`), this 5% error is not noticeable. But when `widthRatio !== 1`, PDF's `scale()` operator multiplies the ratio by the glyph's *original* width. Since the original width itself is already 5% larger than the engine's computed value, multiplying the ratio as-is makes the drawn character width about 5% larger than the engine-computed character width. When this drift accumulates across a textFrame, line break positions shift, letter spacing spreads, or text overflows the text frame.

4. Multiplying by `0.95` makes `scale(widthRatio * 0.95, 1)`, so that PDF original glyph width × widthRatio × 0.95 ≈ engine-computed character width × widthRatio holds. In other words, the PDF rendering width is aligned to the engine-computed value.

**How to verify:**

- Render a textFrame with a width ratio applied in both the engine computation and the PDF, then compare the start and end x coordinates of the same text line.
- Removing `0.95` causes overflow, and setting it too small (e.g. 0.90) makes characters overlap.
- The current `0.95` has been confirmed experimentally as the value with the least error. Re-verify this value when changing fonts or upgrading opentype.js/pdf-lib versions.

**Cautions when changing:**

- Changing the font set can change the glyph width error ratio. This value is font-dependent and must be re-verified when introducing a new font.
- Re-verification is also needed on major version upgrades of `pdf-lib` or `opentype.js`.
- The rationale for this correction value is documented in this document only (§4.3.2). If it is ever added to the code as a comment, update both sides.

Colors are passed to `pdf-lib`'s `cmyk()` function as `0~1` range values. `layout-element`'s `CMYKColor` is in the `0~255` range, so each component is divided by 255.

```typescript
const color = cmyk(c.color.c / 255, c.color.m / 255, c.color.y / 255, c.color.k / 255);
```

### 4.4 Drawing Images

Items with `data.type === 'image'` are handled by calling `overlayImageOnPdf()`. This function looks up the original image path from the `realImages` map, converts it to a PDF snippet with `imageToPdfSnippet()`, and then overlays it onto the main PDF with `drawPage()`.

```typescript
} else if (type === 'image') {
  const { data, rect } = postItem as PrintPostData<ImageData>;
  if (data.id === undefined) continue;
  const realInfo = realImages.get(data.id);
  if (realInfo === undefined) continue;
  const absolutePath = storage.getPath(realInfo.storagePath);

   await overlayImageOnPdf({
     mainPdfDoc: pdfDoc,
     targetPage: page, // 오버레이 대상 페이지 객체 — 청크 문서에서 인덱스 조회 결함 클래스를 원천 제거
     imagePath: absolutePath,
    rect,
    image: {
      x: data.x ?? 0,
      y: data.y ?? 0,
      width: data.width ?? 0,
      height: data.height ?? 0,
    },
    skipPathExtraction: realInfo.skipPathExtraction,
  });
}
```

`data.id` is the value set to `originalUrl` in `inlineImages()`. Therefore `realImages.get(data.id)` finds the original image file path.

The behavior of `overlayImageOnPdf()` is in `packages/pdf-renderer/src/document-pdf/overlay-image.ts`.

```typescript
export const overlayImageOnPdf = async (config: OverlayConfig): Promise<void> => {
  let snippetPath: string | null = null;

  try {
    const page = config.mainPdfDoc.getPages()[0];
    if (page === undefined) {
      throw new Error('PDF document has no pages');
    }
    const { height: pdfHeightPt } = page.getSize();

    const rectXPt = config.rect.x * MM_TO_PT;
    const rectYPt = config.rect.y * MM_TO_PT;
    const rectWPt = config.rect.width * MM_TO_PT;
    const rectHPt = config.rect.height * MM_TO_PT;
    const overlayYpt = pdfHeightPt - rectYPt - rectHPt;

    const pageWidthMm = config.rect.width;
    const pageHeightMm = config.rect.height;

    snippetPath = await imageToPdfSnippet(config.imagePath, {
      pageWidthMm,
      pageHeightMm,
      imageX: config.image.x,
      imageY: config.image.y,
      imageWidth: config.image.width,
      imageHeight: config.image.height,
    }, { skipPathExtraction: config.skipPathExtraction ?? false });

    const snippetBuffer = fs.readFileSync(snippetPath);
    const snippetDoc = await PDFDocument.load(snippetBuffer);
    const embeddedPages = await config.mainPdfDoc.embedPages(snippetDoc.getPages());
    const embeddedPage = embeddedPages[0];
    if (embeddedPage === undefined) throw new Error('Failed to embed PDF page');

    page.drawPage(embeddedPage, {
      x: rectXPt,
      y: overlayYpt,
      width: rectWPt,
      height: rectHPt,
    });
  } catch (error) {
    throw error;
  } finally {
    if (snippetPath && fs.existsSync(snippetPath)) fs.unlinkSync(snippetPath);
  }
};
```

Coordinate conversion summary.

- `rectXPt`, `rectYPt`, `rectWPt`, `rectHPt` convert the mm rect to PDF pt (`MM_TO_PT`).
- `overlayYpt = pdfHeightPt - rectYPt - rectHPt`: computes the y relative to PDF's bottom-left origin.
- The snippet page size uses the rect's mm values as-is. `pageWidthMm = rect.width`.
- Inside the snippet, the image is cropped and drawn by `imageX`, `imageY`, `imageWidth`, `imageHeight` (mm).
- The finished snippet PDF page is overlaid onto the main PDF with `drawPage()`.

Details on image handling are covered in section 5.

### 4.5 Drawing Borders

Borders processed in Pass 2 come in three types: frame borders, table border edges, and td diagonals.

#### 4.5.1 Frame Border (drawBorder)

When `data.type === 'frame'`, at least one `border*Width` exists, and `color` is defined, `drawBorder()` is called. The frame background color was already handled in Pass 1.

```typescript
} else if (type === 'frame') {
  const { data, rect, color } = postItem as PrintPostData<FrameData>;

  const hasBorder = color !== undefined
    && (data.borderTopWidth || data.borderBottomWidth || data.borderLeftWidth || data.borderRightWidth);
  if (hasBorder) {
    drawBorder(page, {
      color,
      rect,
      style: data.borderStyle ?? DEFAULT_BORDER_STYLE,
      width: {
        top: data.borderTopWidth ?? 0,
        right: data.borderRightWidth ?? 0,
        bottom: data.borderBottomWidth ?? 0,
        left: data.borderLeftWidth ?? 0,
      },
    });
  }
}
```

`drawBorder()` is in `packages/imaging/src/pdf/draw-border.ts` and draws four line segments: top/bottom/left/right.

```typescript
const drawBorder = (page: PDFPage, config: DrawBorderConfig): void => {
  const { height: pdfHeightPt } = page.getSize();

  const baseW = config.rect.width * MM_TO_PT;
  const baseH = config.rect.height * MM_TO_PT;
  const baseX = config.rect.x * MM_TO_PT;
  const baseY = pdfHeightPt - (config.rect.y * MM_TO_PT) - baseH;

  const tTop = config.width.top * MM_TO_PT;
  const tBottom = config.width.bottom * MM_TO_PT;
  const tLeft = config.width.left * MM_TO_PT;
  const tRight = config.width.right * MM_TO_PT;

  const borderColor = cmyk(
    config.color.c / 255,
    config.color.m / 255,
    config.color.y / 255,
    config.color.k / 255,
  );

  const getDash = (thick: number): number[] => {
    if (config.style === 'dashed') return [thick * 3, thick * 1.5];
    if (config.style === 'dotted') return [thick, thick];
    return [];
  };

  const drawLine = (start: { x: number; y: number }, end: { x: number; y: number }, thick: number): void => {
    if (thick <= 0) return;
    const dash = getDash(thick);
    const drawOptions: Parameters<typeof page.drawLine>[0] = {
      start,
      end,
      thickness: thick,
      color: borderColor,
      lineCap: LineCapStyle.Butt,
    };
    if (dash.length > 0) {
      drawOptions.dashArray = dash;
    }
    page.drawLine(drawOptions);
  };

  drawLine(
    { x: baseX, y: baseY + baseH - (tTop / 2) },
    { x: baseX + baseW, y: baseY + baseH - (tTop / 2) },
    tTop,
  );

  drawLine(
    { x: baseX, y: baseY + (tBottom / 2) },
    { x: baseX + baseW, y: baseY + (tBottom / 2) },
    tBottom,
  );

  drawLine(
    { x: baseX + (tLeft / 2), y: baseY + tBottom },
    { x: baseX + (tLeft / 2), y: baseY + baseH - tTop },
    tLeft,
  );

  drawLine(
    { x: baseX + baseW - (tRight / 2), y: baseY + tBottom },
    { x: baseX + baseW - (tRight / 2), y: baseY + baseH - tTop },
    tRight,
  );
};
```

Key points.

- Both the `rect` and the thicknesses are in mm and use the same `MM_TO_PT` constant.
- `LineCapStyle.Butt` is used to trim the ends of line segments so they do not stick out at corners.
- `dashed` and `dotted` set `dashArray`.

#### 4.5.2 Table Border Edges (drawTableBorderEdges)

When `data.type === 'table'` and `borderEdges` is defined, `drawTableBorderEdges()` is called. `borderEdges` is a set of edges interpreted by `TableBorderStore.toSegments()` under border-collapse rules: single segments with duplicates removed from adjacent cells' border declarations.

```typescript
if (type === 'table') {
  const tablePost = postItem as PrintPostData<TableData>;
  const { borderEdges, tableRowCount, tableColCount } = tablePost;
  if (borderEdges !== undefined && borderEdges.length > 0) {
    drawTableBorderEdges(page, {
      edges: borderEdges,
      rowCount: tableRowCount ?? 0,
      colCount: tableColCount ?? 0,
    });
  }
}
```

`drawTableBorderEdges()` is in `packages/imaging/src/pdf/draw-table-border.ts` and converts each edge from absolute mm coordinates to pt and draws it as a line segment. It uses `lineIndex` and `rowCount`/`colCount` to compute outer/inner border alignment (EDITING_TABLE.md 9.4 rule).

```typescript
export const drawTableBorderEdges = (
  page: PDFPage,
  config: DrawTableBorderEdgesConfig,
): void => {
  const { height: pdfHeightPt } = page.getSize();
  const { edges, rowCount, colCount } = config;

  for (const edge of edges) {
    if (edge.width <= 0) continue;

    const color = cmyk(
      edge.color.c / 255, edge.color.m / 255,
      edge.color.y / 255, edge.color.k / 255,
    );

    const isOuterTopOrLeft = edge.lineIndex === 0;
    const isOuterBottom = edge.direction === 'horizontal' && edge.lineIndex === rowCount;
    const isOuterRight = edge.direction === 'vertical' && edge.lineIndex === colCount;
    const isOuterBottomOrRight = isOuterBottom || isOuterRight;

    // pdf-lib drawLine uses the line's center axis as the start/end coordinates
    // (the thickness is split ±width/2 on both sides).
    // Per the 9.4 rule, the border center is computed in screen coordinates and
    // then converted to PDF coordinates.
    //   - Inner: border center = cell boundary (offset 0)
    //   - Outer top/left: border extends only inward → center = boundary + width/2
    //   - Outer bottom/right: border extends only inward → center = boundary - width/2
    const centerShiftMm = isOuterTopOrLeft
      ? edge.width / 2
      : isOuterBottomOrRight
        ? -edge.width / 2
        : 0;

    const thicknessPt = edge.width * MM_TO_PT;
    const lengthPt = edge.length * MM_TO_PT;

    const getDash = (): number[] => {
      if (edge.style === 'dashed') return [thicknessPt * 3, thicknessPt * 1.5];
      if (edge.style === 'dotted') return [thicknessPt, thicknessPt];
      return [];
    };

    const start = edge.direction === 'horizontal'
      ? { x: edge.x * MM_TO_PT, y: pdfHeightPt - (edge.y + centerShiftMm) * MM_TO_PT }
      : { x: (edge.x + centerShiftMm) * MM_TO_PT, y: pdfHeightPt - (edge.y * MM_TO_PT) };
    const end = edge.direction === 'horizontal'
      ? { x: (edge.x + edge.length) * MM_TO_PT, y: pdfHeightPt - (edge.y + centerShiftMm) * MM_TO_PT }
      : { x: (edge.x + centerShiftMm) * MM_TO_PT, y: pdfHeightPt - (edge.y + edge.length) * MM_TO_PT };

    const dash = getDash();
    page.drawLine({
      start,
      end,
      thickness: thicknessPt,
      color,
      lineCap: LineCapStyle.Butt,
      ...(dash.length > 0 && { dashArray: dash }),
    });
  }
};
```

Differences from the frame `drawBorder`:

- `drawBorder` computes four top/bottom/left/right segments from the frame rect, while `drawTableBorderEdges` draws already-computed absolute-coordinate edges as-is.
- `drawTableBorderEdges` performs outer/inner detection using `lineIndex`/`rowCount`/`colCount` and adjusts the line center with `centerShiftMm` so outer borders are drawn only inside the table.
- Both coordinates and thicknesses are in mm and use `MM_TO_PT`, and the PDF bottom-left origin conversion is the same.

#### 4.5.3 Cell Diagonals (drawDiagonals)

When `data.type === 'td'` and `diagonals` is defined, `drawDiagonals()` is called. Diagonals are drawn inside the cell and are not subject to border sharing.

```typescript
} else if (type === 'td') {
  const { diagonals } = postItem as PrintPostData<TableCellData>;
  if (diagonals !== undefined && diagonals.length > 0) {
    drawDiagonals(page, { diagonals });
  }
}
```

`drawDiagonals()` is in `packages/imaging/src/pdf/draw-diagonal.ts` and converts each diagonal from absolute mm coordinates to pt and draws it.

```typescript
export const drawDiagonals = (
  page: PDFPage,
  config: DrawDiagonalsConfig,
): void => {
  const { height: pdfHeightPt } = page.getSize();

  for (const diag of config.diagonals) {
    if (diag.width <= 0) continue;

    const color = cmyk(
      diag.color.c / 255, diag.color.m / 255,
      diag.color.y / 255, diag.color.k / 255,
    );

    const thicknessPt = diag.width * MM_TO_PT;

    page.drawLine({
      start: { x: diag.x1 * MM_TO_PT, y: pdfHeightPt - (diag.y1 * MM_TO_PT) },
      end: { x: diag.x2 * MM_TO_PT, y: pdfHeightPt - (diag.y2 * MM_TO_PT) },
      thickness: thicknessPt,
      color,
      lineCap: LineCapStyle.Butt,
    });
  }
};
```

`direction` of `'tl-br'` means a top-left → bottom-right diagonal, and `'tr-bl'` means top-right → bottom-left. Multiple diagonals are allowed (X marks), and since `PrintPostDiagonal`'s `x1/y1/x2/y2` are already aligned by direction, the `direction` field is informational.

#### 4.5.4 Background Color (drawBackground)

`drawBackground()` is in `packages/imaging/src/pdf/draw-background.ts` and draws the td and frame background colors in Pass 1. It uses the same coordinate conversion logic as `drawBorder`, so calling `drawBackground` first and then `drawBorder` with the same `rect` lays the background inside the border.

```typescript
const drawBackground = (page: PDFPage, config: DrawBackgroundConfig): void => {
  const { height: pdfHeightPt } = page.getSize();

  const w = config.rect.width * MM_TO_PT;
  const h = config.rect.height * MM_TO_PT;
  const x = config.rect.x * MM_TO_PT;
  const y = pdfHeightPt - (config.rect.y * MM_TO_PT) - h;

  const color = cmyk(
    config.color.c / 255, config.color.m / 255,
    config.color.y / 255, config.color.k / 255,
  );

  page.drawRectangle({
    x, y, width: w, height: h, color,
    ...(config.opacity !== undefined && { opacity: config.opacity }),
  });
};
```

`opacity` is passed directly to pdf-lib `drawRectangle`'s `opacity` parameter, and pdf-lib handles it as the fill alpha (`ca`) constant of PDF `ExtGState`.

### 4.6 Final Save (chunked)

After the page stream is exhausted, the current chunk document is saved. Rendering runs in **chunks of `chunkPages`** (default 50, configurable via `PDF_RENDER_CHUNK_PAGES`): whenever a chunk fills up, it is flushed to a temp file (`step4-chunk-N.pdf`), its pdf-lib document becomes garbage, and a fresh document is created.

- **Single chunk** (all documents ≤ `chunkPages` — today's single-면 production): the chunk file is renamed to the final name. No merge involved — byte-identical to the legacy single-document save.
- **Multiple chunks**: the chunks are merged into the final file by the in-process pure-Node xref merge (`mergePdfs` — see §4.7) and the chunk files are removed.

```typescript
await flushChunk(); // saves the last chunk (step4-chunk-N.pdf, useObjectStreams: false)

const outputPath = path.join(outputDir, 'step4-final-lib.pdf');
if (chunkPaths.length === 1) {
  fs.renameSync(chunkPaths[0], outputPath); // single chunk — legacy path, no merge
} else {
  await mergePdfs({ inputPaths: chunkPaths, outputPath }); // in-process xref merge
  // ...remove chunk temp files...
}
return { finalPdfPath: outputPath };
```

This file is later used for storage saving and the output copy.

### 4.7 Chunked Rendering and the In-Process Xref Merge — memory bounding

pdf-lib holds the entire document as an in-memory object graph until `save()` — for hundreds of pages this is the dominant renderer peak. Chunking bounds it: the pdf-lib working set is proportional to `chunkPages`, not to the document.

Chunks are saved with pdf-lib `save({ useObjectStreams: false })` — the merge contract: a **classic xref table** with every object at top level (gen-0 references, direct `/Length`), which is exactly what the in-process merger parses. The merge itself (`merge-pdfs.ts` + `xref-tokenizer.ts`) is pure Node.js — **no external tool**:

1. Each chunk's classic xref + trailer is parsed into an object-offset map.
2. The chunk catalog and `/Info` are discarded; every remaining object gets a global number. The chunk's page-tree root is kept as an intermediate node under the new root, so each page's `/Parent` reference stays valid.
3. Objects are streamed to the output: new header + dictionary with renumbered `N 0 R` references + **stream bytes copied verbatim**. Only one chunk is held in memory at a time.
4. A new catalog, a new root `/Pages`, a classic xref table, and a trailer are written at the end.

**Fidelity by construction** — because every stream (content, ToUnicode CMap, images, ExtGState) is copied byte-for-byte and only dictionary references are renumbered, the merged output is pixel- and text-identical to its chunks. Measured on a real production 지면 (contour-wrapped image + 1,938-char article, 3-page replication, chunkPages=1): text extraction identical (4,488 chars), 150dpi raster **100.000% identical (diff 0 bytes)**, DeviceCMYK images + `k` operators only (zero RGB), inkcov Δ0.0000.

Why not the alternatives (measured on the same 지면):

| Alternative | Verdict |
| ----------- | ------- |
| `gs` pdfwrite re-distill | rejected — re-generated ToUnicode breaks complex Hangul syllables (text-search layer), glyph re-hinting shifts raster to 99.957%; file 0.61 MB vs 1.51 MB was the only upside |
| qpdf object merge | equivalent fidelity (also stream-preserving) — retired to eliminate the external runtime dependency; the in-process merge reproduces its behavior |
| pdf-lib `copyPages` | rejected — loads all chunks into the heap simultaneously, defeating the memory bound |

Trade-off (same as qpdf): per-chunk font subsets are **not** consolidated, so the merged file carries duplicated subsets. Chunked subsetting is per-chunk — each page's CID codes reference the font embedded alongside it, which keeps every page valid.

Reproduce/extend the measurement: `pnpm vite-node scripts/verify-render-integrity.ts <layout.json> --replicate 3` (compares single-chunk vs per-page-chunk merged output: structure, txtwrite text, ppmraw rasters, inkcov, image color spaces, color-operator value sets).

Renderer memory bound itself (synthetic 300-page text document, per-process phase-separated sampling):

| Variant | render-phase peak heap |
| ------- | ---------------------- |
| single document (legacy) | 492.4 MB |
| chunked (30 pages/chunk) + merge | **275.6–276.1 MB (−44%)** |

(Reproduce: `MEASURE_VARIANT=single|chunked pnpm vite-node scripts/measure-render-peak-memory.ts 300 30`. Image-heavy documents benefit further — images only exist in the current chunk's document.)

### 4.8 Print Marks (Crop & Bleed Marks)

The press PDF can optionally draw **crop marks (재단선)** and **bleed marks (도련선)** to press-industry standard (InDesign / ISO prepress). Two independent `OutputInfo` booleans — `enableCropMarks` and `enableBleedMarks` — flow through `print-control.ts` → `press.ts` → `generateDocumentPdf` → `renderPdf` as a single `PrintMarksOptions`:

```typescript
export type PrintMarksOptions = {
  cropMarks?: boolean;   // TrimBox-based crop marks (default false)
  bleedMarks?: boolean;  // BleedBox-based bleed marks, only where bleed > 0 (default false)
};
```

The renderer (`render-pdf.ts`) is decoupled from `OutputInfo`/DB types: `press.ts` maps the two flags into `printMarks` only when at least one is true (conditional spread, `exactOptionalPropertyTypes`), so existing callers (`proof`, `verify-render-integrity`, `measure-render-peak-memory`) keep the legacy behavior unchanged.

**Constants** (all in pt; the mark margin is `6 + 15 + 3 = 24 pt` ≈ 8.467 mm per side):

```typescript
export const PRINT_MARK_LINE_WIDTH_PT = 0.25;   // standard hairline ≈ 0.088 mm
export const PRINT_MARK_OFFSET_PT = 6;           // mark start distance from the BleedBox ≈ 2.117 mm
export const PRINT_MARK_LENGTH_PT = 15;           // mark line length ≈ 5.292 mm
export const PRINT_MARK_OUTER_PADDING_PT = 3;    // padding from mark end to the MediaBox ≈ 1.058 mm
export const PRINT_MARK_MARGIN_PT = 24;           // = OFFSET + LENGTH + OUTER_PADDING
export const PRINT_MARK_MARGIN_MM = PRINT_MARK_MARGIN_PT / MM_TO_PT;
```

Every mark is stroked in **Registration CMYK (`1 1 1 1 K`, `setStrokingCmykColor(1, 1, 1, 1)`)** — never K100-only (`0 0 0 1 K`) — so the marks appear on all four C/M/Y/K separation plates and survive Ghostscript RGB conversion.

**Activation** — a zero-bleed page with `bleedMarks: true` alone produces no marks and no margin expansion:

```typescript
const hasBleed = bleed.left > 0 || bleed.top > 0 || bleed.right > 0 || bleed.bottom > 0;
const wantCropMarks = options.printMarks?.cropMarks === true;
const wantBleedMarks = options.printMarks?.bleedMarks === true && hasBleed;
const hasPrintMarks = wantCropMarks || wantBleedMarks;
const markMarginPt = hasPrintMarks ? PRINT_MARK_MARGIN_PT : 0;
```

**PDF box metadata** (device space, origin bottom-left, y-up, pt) for a page of `trimW × trimH` with bleed `{left, top, right, bottom}`:

- `hasPrintMarks === false && !hasBleed`: `MediaBox = [0, 0, trimW, trimH]`, no `TrimBox`/`BleedBox` metadata (byte-identical legacy).
- `hasPrintMarks === false && hasBleed`: `MediaBox = BleedBox = bleed + trim`, `TrimBox` offset by the bleed (legacy).
- `hasPrintMarks === true`: `MediaBox = [bleedBoxW + 48, bleedBoxH + 48]`, `BleedBox = (24, 24, bleedBoxW, bleedBoxH)`, `TrimBox = (24 + bleedLeftPt, 24 + bleedBottomPt, trimW, trimH)`.

**Content offset + BleedBox clipping**: content is translated by `oxMm = markMarginMm + bleed.left`, `oyMm = markMarginMm + bleed.top`, then `drawPageContent`/`drawSpreadContent` run inside a `BleedBox` clip path (`moveTo/lineTo/closePath/clip/endPath`). This guarantees a background frame or cross-page snippet drawn past the bleed can never extend into the 24 pt slug area and cover the marks. `drawPrintMarks` runs immediately after the clip state is `popGraphicsState()`'d.

**`drawPrintMarks` segments** (all stroked at `0.25 pt` in Registration CMYK within one `push/pop` block):

- **Crop marks** (`wantCropMarks`): 8 segments at the four `TrimBox` corners — 4 horizontal (at `trimBottomY` / `trimTopY`) and 4 vertical (at `trimLeftX` / `trimRightX`), each starting 6 pt outside the `BleedBox` and extending 15 pt outward.
- **Bleed marks** (`wantBleedMarks`): 2 segments per side **only where `bleed.{side} > 0`** (a `bleed === 0` side coincides with the `TrimBox`, so its marks are skipped to prevent double-drawn lines).
- **Spreads internal seam marks**: when `wantCropMarks` is true and the spread row has >1 page, each interior boundary `seamX = trimLeftX + originXMm * MM_TO_PT` gets a top + bottom vertical seam (접지/분할) mark, in the 6–21 pt band outside the `BleedBox`.

The `pages` and `spreads` paths share the same `drawPrintMarks`; the spread path additionally passes `internalSeamXMmList = pages.slice(1).map(p => p.originXMm)` and parameterizes `drawSpreadContent` with `oxMm`/`oyMm`.

**DO NOT**:

1. Do not draw marks inside the page without expanding `MediaBox` — that would print crop marks over the artwork/bleed.
2. Do not use single-K (`0 0 0 1 K`) or RGB black — marks must be `1 1 1 1 K` Registration.
3. Do not skip the `BleedBox` content clip when `hasPrintMarks` is true.
4. Do not draw bleed marks on `bleed === 0` sides (duplicate lines).
5. Do not omit `oxMm`/`oyMm` or internal seam marks in `spreads` mode.
6. Do not touch `packages/layout-element` — the feature is completed in `OutputInfo` + the `pdf-gen` renderer.

Verification: `packages/pdf-renderer/src/document-pdf/print-marks.test.ts` (PM-1…PM-8) decodes box metadata and asserts numeric/operator presence (`0.25 w`, `1 1 1 1 K`, `W n`, `cm`) for `pages` and `spreads` cases, plus byte-identity for `printMarks` absent vs `{ cropMarks: false, bleedMarks: false }`.

### 4.9 DTP Print Extension Operators (opacity · column rule · list marker)

> 구 `docs/DTP_PREVIEW_OPACITY_COLUMN_RULE_IMPLEMENTATION_PLAN.md`·`docs/BULLETS_AND_NUMBERING_DESIGN.md`·`docs/INDESIGN_LISTS_AND_NEXT_STYLE_DESIGN.md`의 PDF 파트는 구현·검증 완료 후 이 섹션과 `layout-element` 엔진 계약(`ENGINE.md` §24, `TEXT_ENGINE.md` §29·§31)으로 흡수·제거되었다. PDF 렌더러는 `PrintPostData`를 그대로 소비하므로 이들은 전부 엔진에서 산출된 `PrintPostData` 필드를 벡터/폰트로 그리는 계약이다.

- **객체 전체 투명도(`PrintPostData.opacity`)**: `@publix/imaging` 공용 헬퍼 `buildOpacityGraphicsStateOperator(page, fillAlpha, strokeAlpha)`가 `ExtGState`(`/ca` fill alpha, `/CA` stroke alpha)를 등록하고 `setGraphicsState(key)`를 반환한다. `fillAlpha >= 1 && strokeAlpha >= 1`이면 `null`(기존 무투명 스트림 **byte-identical**). `drawBackground`/`drawBorder`/`drawLine`/`drawTextDecoration`/`drawTableBorderEdges`/`drawDiagonals`/`overlayImageOnPdf`/`drawTextFrameChars`에 `opacity?: number` 옵셔널 파라미터로 일관 적용(`(backgroundOpacity ?? 1) * (postItem.opacity ?? 1)` 곱연산). `merge-pdfs.ts`는 페이지 리소스(`ExtGState`)를 병합 시 byte-for-byte 보존한다(§4.7).
- **다단 구분선(`PrintPostData.columnRules`)**: `drawBorderTextItems`의 `type === 'text-frame'` 분기에서 `columnRules` 각 항목을 `drawLine`(`@publix/imaging`)으로 그린다(수직선 좌표, `strokeWidth: rule.width`, `strokeStyle: rule.style`, `color: rule.color`, `rotation`, `opacity`).
- **목록 마커(`PrintPostDataChar`)**: `buildTextFramePrintPostData`가 글머리/번호 마커 글자를 `chars[]`에 일반 글자와 동일하게 push하므로(`charXMm = colLeftMm + marker.x + Σ charWidths`), `render-pdf.ts`는 추가 분기 없이 마커도 CMYK 벡터/폰트로 그린다. `listName` 시퀀스(`DocumentData.lists`)도 마커 문자열이 `PrintPostDataChar`로 정규화되어 PDF 스트림에서 연속 출력된다.

**DO NOT**:

1. `opacity`/`columnRule`/`listMarker` 미설정 문서의 PDF 스트림에 신규 오퍼레이터(`/ca`/`/CA`/`ExtGState`)를 유입 금지(byte-identity).
2. `opacity >= 1`인 프레임에 `ExtGState` 방출 금지.
3. PDF 렌더러가 마커 문자열을 직접 재계산 금지 — `PrintPostDataChar`를 그대로 소비한다(엔진 단일 소스).

Verification: `packages/pdf-renderer/src/document-pdf/frame-opacity.test.ts` · `column-rule.test.ts` · `list-style.test.ts` · `list-define-lists.test.ts`.

---

## 5. Image Processing Pipeline

### 5.0 Why Images Must Be Converted to PDF

publix's image processing works on a **two-stage strategy**. Understanding why this structure is needed is the key to the whole pipeline.

#### Background: quality mismatch between engine rendering and print output

When the `layout-element` engine computes images, it does not use the original EPS/TIFF files directly. Instead, `inlineImages()` loads each image's **work variant** PNG file as a base64 data URI. This PNG is generated at low resolution for preview purposes and is used for the engine's objectFit computation and rgbaData injection.

However, the print PDF must use the original high-resolution file (EPS/TIFF/PDF, tens of MB) as-is. Putting the PNG into the PDF causes resolution loss, and in particular converting EPS vector data to a raster PNG greatly degrades print quality.

#### Solution: snippet PDF composition

To solve this problem, an intermediary called a **snippet PDF** is used.

```
Original image (EPS/TIFF/PDF)
  ↓ findRgbInArtworkFile() / AD-7 RGB check (always on for all output modes)
  ↓ convertImageToPdf(): Ghostscript/ImageMagick
Source PDF (single page, original quality preserved)
  ↓ imageToPdfSnippet(): apply clip path with pdf-lib + place cropped region
Snippet PDF (frame-sized page, clipped)
  ↓ overlayImageOnPdf(): embedPage + drawPage onto the main PDF
Final Press PDF
```

**Why the snippet PDF is needed:**

1. **Clipping path preservation**: The Photoshop clipping path (8BIM) embedded in EPS files defines the image's transparent regions. pdf-lib's `drawPage` can only draw an image and cannot directly apply complex vector clipping paths. Inside the snippet PDF, the clipping path is applied first with PostScript/PDF clip operators, and then the finished snippet is composited into the main PDF.

2. **Reproducing objectFit cropping**: `ImageData`'s `x/y/width/height` (mm) is the display region produced by the engine's objectFit computation. When drawing the entire original image onto the snippet page (frame-sized), the crop ratio is forced via `drawPage`'s `width/height` and the position is adjusted with `x/y`. Since clipping happens automatically at the snippet page boundary, separate crop logic is unnecessary.

3. **Unifying various formats**: Various original formats such as EPS, TIFF, JPG, PNG, AI, and PDF are all normalized into a "single-page PDF" before processing, so the subsequent compositing logic does not need to branch per format.

4. **Vector quality preservation**: EPS is a vector format, so converting it to PDF with Ghostscript `pdfwrite` preserves the vector data as-is. Since it is composited into the PDF without rasterizing, it maintains infinite resolution in print.

#### Full path processing flow

```
1. inlineImages(): traverse PageData
   ├── find IMAGE/{uid} or AD/{uid} URL
   ├── read {uid}.work.{version}.png (work variant) from storage
   ├── image.url = data:image/png;base64,... (for engine rendering)
   ├── image.id = "IMAGE/{uid}" (identifier for later steps)
   └── realImages.set("IMAGE/{uid}", { uid, type, storagePath, skipPathExtraction })
       storagePath = image|ad/{companyUid}/{yyyy}/{MM}/{dd}/{uid}.{version}.{extension}
       skipPathExtraction: ads always true, images follow the DB flag

2. extractPostData(): extract printPostData from DocumentEngine + adopted PageEngines (mm units)
   └── PrintPostData<ImageData>.data.id = "IMAGE/{uid}"

3. renderPdf(): generate PDF with pdf-lib
   ├── branch on postItem.data.type === 'image'
   ├── realImages.get(data.id) → RealImageInfo { uid, type, storagePath, skipPathExtraction }
   ├── storage.getPath(storagePath) → absolute file path
   └── overlayImageOnPdf({ imagePath: absolute path, rect, image, skipPathExtraction })

4. overlayImageOnPdf(): snippet composition
   ├── rectXPt/rectWPt etc. = rect mm → pt (MM_TO_PT)
   ├── overlayYpt = pdfHeightPt - rectYPt - rectHPt
   ├── pageWidthMm = rect.width (mm as-is)
   ├── pageHeightMm = rect.height (mm as-is)
   ├── imageToPdfSnippet(imagePath, { pageWidthMm, pageHeightMm, imageX, imageY, imageWidth, imageHeight }, { skipPathExtraction })
   │   ├── getImageMeta(imagePath) → { pixelWidth, pixelHeight, dpi }
   │   ├── convertImageToPdf(imagePath, tempSrcPdf, dpi)
   │   │   ├── EPS/PDF: gs -dEPSCrop -sDEVICE=pdfwrite ... (lossless, vector preserved)
   │   │   └── TIFF/JPG: magick -density {dpi} -colorspace CMYK -compress zip ...
   │   ├── if skipPathExtraction: skip clip-path and mask extraction entirely
   │   ├── else: extractClipPathAsSvg(imagePath) → SVG clipping path
   │   │   ├── 1st: magick identify -format "%[8BIM:1999,2998]" (Photoshop 8BIM)
   │   │   ├── 2nd: inkscape --export-type=svg (vector conversion fallback, path-count threshold)
   │   │   └── 3rd: extractMaskChannelAsSvg (alpha mask channel → Potrace)
   │   ├── extractSvgPathDataEx(svgPathFile) → viewBox-based path data (fallback: extractSvgPathData)
   │   ├── pdfDoc.embedPdf(srcPdfBytes, [0]) → embed the source PDF page
   │   ├── srcSize = embeddedLayout.size() → source PDF page size (pt)
   │   ├── snippetPage = pdfDoc.addPage([pageWidthPt, pageHeightPt])
   │   ├── if a clipping path exists:
   │   │   ├── refWidth = viewBoxWidth > 0 ? viewBoxWidth : pixelWidth (same for height)
   │   │   ├── displayScaleX = imageWidthPt / refWidth
   │   │   ├── displayScaleY = imageHeightPt / refHeight
   │   │   ├── transX(x) = x * displayScaleX + imageXPt
   │   │   ├── transY(y) = pageHeightPt - imageYPt - (y * displayScaleY)
   │   │   ├── transformSvgPathToPdfOps(dValue, transX, transY) → PDFOperator[]
   │   │   └── page.pushOperators(...pathOps, clip(), endPath())
   │   ├── page.drawPage(embeddedLayout, {
   │   │     x: imageXPt,
   │   │     y: pageHeightPt - imageYPt - imageHeightPt,
   │   │     width: imageWidthPt,
   │   │     height: imageHeightPt,
   │   │   })
   │   └── return snippet PDF path
   ├── snippetDoc = PDFDocument.load(snippetBuffer)
   ├── embeddedPage = mainPdfDoc.embedPages(snippetDoc.getPages())[0]
   └── page.drawPage(embeddedPage, { x: rectXPt, y: overlayYpt, width: rectWPt, height: rectHPt })
```

#### Coordinate system conversion summary

| Stage               | Unit     | Origin   | Notes                                           |
| ------------------- | -------- | -------- | ----------------------------------------------- |
| `PrintPostDataRect` | mm       | top-left | Absolute document-based coordinates computed by PageEngine |
| `overlayImageOnPdf` rect → pt | pt | - | `mm * 72/25.4` (MM_TO_PT) |
| `overlayImageOnPdf` snippet page | mm | - | rect mm values as-is |
| `ImageData.x/y/w/h` | mm       | top-left   | Produced by the engine's objectFit computation (relative coordinates inside the frame) |
| Image placement inside snippet | pt | bottom-left | mm → pt conversion: `mm * 72/25.4` (MM_TO_PT) |
| snippet → main PDF composition | pt | bottom-left | rect mm → pt: `mm * 72/25.4` (MM_TO_PT) |
| Clipping path (SVG)   | px (original image pixels) | top-left | Converted to pt via displayScale, then placed inside the snippet |

### 5.1 Overview

`imageToPdfSnippet(inputPath, input, options)` does the following. The third parameter `options: SnippetOptions = {}` carries `skipPathExtraction` (default `false`); when `true`, clip-path and mask extraction are skipped entirely and the image is embedded without any clipping path.

1. Queries the image's pixel size and DPI with `getImageMeta()`.
2. Converts the vector/raster image to a single-page PDF with `convertImageToPdf()`.
3. Unless `skipPathExtraction` is set, extracts the clipping path or alpha mask.
4. Creates the snippet PDF with `pdf-lib`, applies the extracted clip path, and places the image.

```typescript
export const imageToPdfSnippet = async (
  inputPath: string,
  input: SnippetInput,
  options: SnippetOptions = {},
): Promise<string> => {
  const { skipPathExtraction = false } = options;
  const uniqueId = randomUUID();
  const tempDir = getTempDir();
  const finalPdfPath = join(tempDir, `snippet_${uniqueId}.pdf`);
  const tempSrcPdf = join(tempDir, `temp_src_${uniqueId}.pdf`);
  let svgPathFile: string | null = null;

  const { width: pixelWidth, height: pixelHeight, dpi } = await getImageMeta(inputPath);
  await convertImageToPdf(inputPath, tempSrcPdf, dpi);

  if (skipPathExtraction) {
    // Path extraction explicitly skipped - embed image without clipping path
  } else {
    svgPathFile = await extractClipPathAsSvg(inputPath);
    if (!svgPathFile) {
      svgPathFile = await extractMaskChannelAsSvg(inputPath);
    }
  }

  // viewBox-based path data (Layer 1), legacy pixel-based fallback
  let svgDataEx: SvgPathDataEx | null = null;
  let dValue: string | null = null;
  if (svgPathFile) {
    svgDataEx = await extractSvgPathDataEx(svgPathFile);
    dValue = svgDataEx ? svgDataEx.d : await extractSvgPathData(svgPathFile);
  }

  // ... generate the PDF snippet
};
```

### 5.2 Image Metadata Query

`getImageMeta()` in `packages/imaging/src/image/image-meta.ts` uses ImageMagick `identify`.

```typescript
const { stdout } = await execAsync(
  `magick identify -format "%w|%h|%x" "${inputPath}[0]"`,
);
const [wStr, hStr, dpiStr] = stdout.trim().split('|');
```

`[0]` makes it read only the first frame. Even for multi-page formats like TIFF or PDF, processing is based on the first frame. If DPI is in cm units it is converted with `× 2.54`, and if it is 0 or less it falls back to 72.

### 5.3 Image → PDF Conversion

`convertImageToPdf()` in `packages/imaging/src/image/image-to-pdf.ts` converts in one of two ways depending on the extension.

#### 5.3.1 EPS/PDF Vector Input

Ghostscript converts EPS/PDF to a single-page PDF. `-dEPSCrop` uses the EPS's BoundingBox, and the `-r` flag is not used. The resolution uses the source's intrinsic resolution as-is.

```bash
gs \
  -dEPSCrop \
  -sDEVICE=pdfwrite \
  -dNOPAUSE -dBATCH \
  -dPDFSETTINGS=/prepress \
  -dDownsampleColorImages=false \
  -dDownsampleGrayImages=false \
  -dDownsampleMonoImages=false \
  -dAutoFilterColorImages=false \
  -dAutoFilterGrayImages=false \
  -dColorImageFilter=/FlateEncode \
  -dGrayImageFilter=/FlateEncode \
  -sOutputFile="{output}" \
  "{input}"
```

Option explanations.

- `-dPDFSETTINGS=/prepress`: high-quality print settings
- `-dDownsample*Images=false`: no downsampling
- `-dAutoFilter*Images=false`: no automatic filter selection
- `-dColorImageFilter=/FlateEncode`, `-dGrayImageFilter=/FlateEncode`: force lossless FlateEncode

This command converts EPS/PDF input to PDF in vector form or as high-resolution raster, preserving color information as much as possible. For PDF/X-4 mode Ghostscript options (`-sDefaultCMYKProfile`, `--permit-file-read=<icc>`, font embedding, and halftone/transfer/OPI removal), see §12.4.

#### 5.3.2 Raster Input (TIFF/JPG/PNG)

ImageMagick `magick` converts to PDF.

```bash
magick \
  -density {originalDpi} \
  "{input}[0]" \
  -colorspace CMYK \
  -compress zip \
  -define pdf:use-trimbox=true \
  "{output}"
```

`-colorspace CMYK` forces the color space, and `-compress zip` applies lossless ZIP compression. For PDF/X-4 embedded-artwork linting and ICC colour-management handling of raster inputs, see §12.4.

### 5.4 Clipping Path/Mask Extraction

`packages/imaging/src/eps/extract-clip-mask.ts` extracts clipping information with three strategies. The clip-path stage takes a `strategy` parameter: `'8bim-only'` (skip the Inkscape fallback entirely) or `'inkscape-threshold'` (default).

#### 5.4.1 Photoshop 8BIM Clipping Path

ImageMagick's `identify` converts the `%[8BIM:1999,2998]` metadata into SVG. This stage runs first under both strategies.

```bash
magick identify -quiet -format "%[8BIM:1999,2998]" "{source}" > "{dest.svg}"
```

#### 5.4.2 Inkscape Vector Conversion Fallback

When there is no 8BIM path and the input is one of `.eps`, `.ai`, `.pdf`, `.svg`, Inkscape exports an SVG. Raster formats are never passed to Inkscape. Under the `'8bim-only'` strategy this fallback is skipped entirely.

```bash
inkscape "{source}" --export-type=svg --export-plain-svg --export-filename="{dest.svg}"
```

The exported SVG is validated with a path-count threshold (`CLIP_PATH_COUNT_THRESHOLD = 100`): an SVG containing more than 100 `<path>` elements is judged to be a full illustration rather than a clip path and is discarded. An SVG with no `<path>`, `<polygon>`, or `<polyline>` at all is treated as a raster wrapper and also discarded. On success, the `fill`, `stroke`, and `style` attributes are removed to make it a pure mask.

#### 5.4.3 Mask Channel Fallback

If both 8BIM and Inkscape fail, it checks for extra channels.

```typescript
const splitCommand = `magick "${sourceFilePath}[0]" -separate "${path.join(tempDir, 'ch_%d.pbm')}"`;
```

If the channel count exceeds the standard channel count (CMYK is 4, RGB is 3, Grayscale is 1), the last channel is treated as the mask. This channel is converted to SVG with Potrace after threshold + negate. The Potrace backend is selected at runtime by the `POTRACE_BACKEND` environment variable: `wasm` (default, in-process `potrace-wasm`) or `cli` (system `potrace` binary). Both produce CLI-compatible SVG output.

```bash
magick "{lastChannel}" -threshold 50% -negate "{processed.pbm}"
potrace "{processed.pbm}" -s -o "{mask.svg}"    # cli backend; wasm backend traces in-process
```

### 5.5 SVG Path → PDF Clip Operators

The `d` attribute of the extracted SVG path is converted to pdf-lib `PDFOperator[]`.

```typescript
const pathOps = transformSvgPathToPdfOps(dValue, transX, transY);
if (pathOps.length > 0) {
  page.pushOperators(...pathOps);
  page.pushOperators(clip(), endPath());
}
```

`transformSvgPathToPdfOps()` in `packages/imaging/src/pdf/svg-to-pdf-ops.ts` parses with `svg-path-parser` and then converts to absolute coordinates with `makeAbsolute()`. It then maps each command as follows.

- `M` → `moveTo`
- `L`, `H`, `V` → `lineTo` (H and V carry only one coordinate; the other is the current position)
- `C` → cubic bezier `AppendBezierCurve`
- `S` → cubic bezier, first control point reflected from the previous `C`/`S` control point (SVG spec reflection rule)
- `Q` → converted to cubic bezier (`Q` is a quadratic bezier and PDF only supports cubic, so control points are recomputed)
- `T` → converted to cubic bezier, control point reflected from the previous `Q`/`T` control point (reflected quadratic)
- `Z` → `closePath`
- `A` (elliptical arc) → not converted, skipped

Coordinate conversion functions. When the SVG carries viewBox metadata (`extractSvgPathDataEx` succeeded), the reference width/height are the viewBox dimensions; otherwise they fall back to the pixel dimensions of the original image.

```typescript
const refWidth = svgDataEx?.viewBoxWidth && svgDataEx.viewBoxWidth > 0
  ? svgDataEx.viewBoxWidth
  : pixelWidth;
const refHeight = svgDataEx?.viewBoxHeight && svgDataEx.viewBoxHeight > 0
  ? svgDataEx.viewBoxHeight
  : pixelHeight;

const displayScaleX = imageWidthPt / refWidth;
const displayScaleY = imageHeightPt / refHeight;
const transX = (x: number): number => x * displayScaleX + imageXPt;
const transY = (y: number): number => pageHeightPt - imageYPt - (y * displayScaleY);
```

`transY` flips the SVG's top-left basis to PDF's bottom-left basis. `displayScaleX/Y` are the scale factors converting the SVG's coordinate units (viewBox units when available, otherwise original image pixels) to display coordinates (pt) inside the snippet.

### 5.6 Finishing the Snippet PDF

The snippet PDF's page size equals the frame size (mm → pt). The clip path is set first, and the converted source PDF page is drawn with `drawPage()`.

```typescript
const page = pdfDoc.addPage([pageWidthPt, pageHeightPt]);

page.pushOperators(pushGraphicsState());

if (dValue) {
  // ... clip operators ...
  page.pushOperators(clip(), endPath());
}

page.drawPage(embeddedLayout, {
  x: imageXPt,
  y: pageHeightPt - imageYPt - imageHeightPt,
  width: imageWidthPt,
  height: imageHeightPt,
});

page.pushOperators(popGraphicsState());
```

`imageXPt` and `imageYPt` are `ImageData.x`/`ImageData.y` (mm) converted to pt. `drawPage`'s `y` argument is relative to PDF's bottom-left origin, so the top-based `imageYPt` is converted to a bottom-based one.

### 5.7 Compositing into the Main PDF

The snippet PDF page is embedded into the main PDF with `embedPages()` and overlaid with `drawPage()` in `overlayImageOnPdf()`. This approach places the image to fit the "image area frame" size while preserving the original image's clipping/mask as-is.

---

## 6. Storage Path Rules

### 6.1 press-pdf Saving

The finished press PDF is saved at the following path.

```
press-pdf/{companyUid}/{yyyy}/{MM}/{dd}/{uid}.pdf
```

It is split into year/month/day based on `pubDate`.

```typescript
const pressPdfPath = buildStoragePath('press-pdf', target.companyUid, target.uid, 'pdf', { pubDate: target.pubDate });
await storage.copyRaw(pressPdfPath, rendered.pdfPath); // streaming copy — the PDF is never buffered whole
```

### 6.2 Output Copy

If `OutputInfo.enablePressPdf === true` and `pressPdfTarget.type === 'LOCAL'`, the same PDF is copied to the output path.

```typescript
const rawPressTarget = target.output?.enablePressPdf === true
  ? target.output.pressPdfTarget
  : null;
const parsedPressTarget = target.output?.enablePressPdf === true
  ? parseOutputTarget(rawPressTarget)
  : null;
const hasLocalPressDelivery = parsedPressTarget !== null && parsedPressTarget.type === 'LOCAL';

if (
  target.output?.enablePressPdf === true &&
  rawPressTarget !== null &&
  rawPressTarget !== undefined &&
  parsedPressTarget === null
) {
  throw new Error(`Invalid pressPdfTarget configuration (uid=${target.uid})`);
}

let resolvedDeliveryOutputPath: { outputPath: string; filename: string } | null = null;
if (hasLocalPressDelivery) {
  const filename = `${buildFilename(target, parsedPressTarget.filename)}.pdf`;
  const baseRelativeDir = join(buildStorageDir('output', target.companyUid), 'press');
  const resolvedBaseDir = resolve(baseRelativeDir);
  const resolvedOutputPath = resolve(baseRelativeDir, filename);
  const rel = relative(resolvedBaseDir, resolvedOutputPath);
  if (rel === '' || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
    throw new Error(`Resolved press delivery path escapes output directory (uid=${target.uid}, filename=${filename})`);
  }
  resolvedDeliveryOutputPath = { outputPath: join(baseRelativeDir, filename), filename };
}

// Single render: PDF/X-4 (when configured) produces the validated PDF/X-4, and that
// same file is stored to press-pdf and copied to the press output target.
const rendered = await generateDocumentPdf({
  companyUid: target.companyUid,
  pageData,
  ...printMarksOption,
  ...(pdfx !== undefined && { pdfx }),
});
tempPaths.push(rendered.pdfPath);

const savedPaths: string[] = [];
const pressPdfPath = buildStoragePath('press-pdf', target.companyUid, target.uid, 'pdf', { pubDate: target.pubDate });
await storage.copyRaw(pressPdfPath, rendered.pdfPath);
savedPaths.push(pressPdfPath);
logger.log('Press PDF saved to storage', { path: pressPdfPath });

if (target.output?.enablePressPdf === true) {
  if (resolvedDeliveryOutputPath !== null) {
    const { outputPath, filename } = resolvedDeliveryOutputPath;
    try {
      await storage.copyRaw(outputPath, rendered.pdfPath);
      savedPaths.push(outputPath);
    } catch (deliveryError) {
      await storage.delete(pressPdfPath).catch((deleteError: unknown) => {
        logger.warn('Failed to roll back press PDF after delivery copy failure', {
          path: pressPdfPath,
          error: formatErrorMessage(deleteError),
        });
      });
      throw deliveryError;
    }
    logger.log('Press PDF copied to output', { path: outputPath, filename });
  } else if (parsedPressTarget !== null && parsedPressTarget.type === 'FTP') {
    logger.warn(
      'FTP target not yet implemented; skipping delivery copy',
      { uid: target.uid, enablePdf: target.output.enablePdf, pdfStandard },
    );
  } else {
    logger.warn('Press PDF enabled without pressPdfTarget; skipping delivery copy', {
      uid: target.uid,
    });
  }
}

try {
  await updateStatus(target.uid, nextStatus, target.version);
} catch (statusError) {
  if (isPrismaNotFoundError(statusError)) {
    logger.warn('PrintControl version mismatch during status update; keeping saved artifacts', {
      uid: target.uid,
      version: target.version,
      savedPaths,
    });
  } else {
    await Promise.all(savedPaths.map((savedPath) =>
      storage.delete(savedPath).catch((deleteError: unknown) => {
        logger.warn('Failed to roll back saved press artifact after status update failure', {
          path: savedPath,
          error: formatErrorMessage(deleteError),
        });
      }),
    ));
  }
  throw statusError;
}
```

The output path is as follows.

```
output/{companyUid}/press/{filename}.pdf
```

`filename` is the value substituted from the template by `buildFilename()`. The substitution rules are as follows.

| Template | Value |
| --- | --- |
| `%YYYY` | pubDate year, 4 digits |
| `%MM` | pubDate month, 2 digits |
| `%DD` | pubDate day, 2 digits |
| `%M` | mediaId, 2 digits |
| `%P` | page, 2 digits |
| `%A` | adRegionCode or `__` |
| `%R` | regionCode |
| `%E` | editionId, 2 digits |
| `%S` | sectionCode |

For example, if the template is `%YYYY%MM%DD_%E_%S_%P` and the target has `pubDate=20250801`, `editionId=1`, `sectionCode=A`, `page=3`, the filename becomes `20250801_01_A_03.pdf`.

> **Important:** `filename` templates must omit the `.pdf` extension because `press.ts` appends `.pdf` automatically (`${buildFilename(target, parsedPressTarget.filename)}.pdf`).

---

## 7. Configuration (Environment Variables, ICC Profiles)

### 7.1 Environment Variables

The variables defined in `apps/cts/pdf-gen/.env.example` are as follows.

```env
DATABASE_URL="postgresql://user:password@localhost:5432/publix"
STORAGE_BASE_DIR="/path/to/storage"
PUBLIX_TEMP_DIR=""
POTRACE_BACKEND="wasm"
PDFX4_ICC_DIR=""
PDFX4_QPDF_CHECK="false"
PDFX1A_FLATTEN_DPI="300"
PDFX1A_FLATTEN_QUALITY="100"
PDFX1A_QPDF_CHECK="false"
```

- `DATABASE_URL`: Prisma/PostgreSQL connection string
- `STORAGE_BASE_DIR`: storage root path. When unset, `src/lib/storage.ts` resolves `../../../../../storage` relative to itself (i.e., `<repo>/storage`).
- `PUBLIX_TEMP_DIR`: temporary working directory. Used by `getTempDir()` from `@publix/core`.
- `POTRACE_BACKEND`: Potrace execution backend, `wasm` (default, in-process potrace-wasm) or `cli` (system `potrace` binary). Used by the mask-channel tracing fallback (§5.4.3).
- `PDFX4_ICC_DIR`: directory containing PDF/X-4 OutputIntent ICC profiles (defaults to `apps/cts/pdf-gen/icc/`).
- `PDFX4_QPDF_CHECK`: when `true`, runs optional `qpdf --check` structural verification inside `validatePdfx4` (skipped with a warning if `qpdf` is not installed).
- `PDFX4_JPX_POLICY`: JPEG2000 artwork policy (`reencode` default or `preserve`); OutputInfo runtime override wins over env.
- `PDFX1A_FLATTEN_DPI`: PDF/X-1a flatten rasterization DPI default (300; range 72~2400).
- `PDFX1A_FLATTEN_QUALITY`: PDF/X-1a flatten quality default (100; range 0~100, 100 preserves vectors maximally).
- `PDFX1A_QPDF_CHECK`: when `true`, runs optional `qpdf --check` inside `validatePdfx1a` (skipped with a warning if `qpdf` is not installed).

`apps/cts/pdf-gen/src/lib/storage.ts` reads `process.env.STORAGE_BASE_DIR`.

```typescript
import { fileURLToPath } from 'node:url';

const DEFAULT_BASE_DIR = fileURLToPath(new URL('../../../../../storage', import.meta.url));
export const storage = new LocalStorageProvider(
  process.env.STORAGE_BASE_DIR || DEFAULT_BASE_DIR,
);
```

### 7.2 ICC Profiles

The `apps/cts/pdf-gen/icc/` directory contains the following ICC profiles (plus accompanying license files `LICENSE-*.txt`).

- `WAN-IFRAnewspaper26v5.icc` (CMYK output, `wan-ifra-newspaper26v5` preset)
- `ISOcoated_v2_eci.icc` (CMYK output, `fogra39` preset)
- `JapanColor2001Coated.icc` (CMYK output, `japan-color-2001-coated` preset)
- `WAN-IFRAnewspaper26v5_gr.icc` (GRAY output — `tiffgray` 및 `wan-ifra-newspaper26v5-gray` PDF/X-4 OutputIntent 프리셋)
- `srgb-iec61966-2-1` 프리셋은 `icc/`에 ICC 파일이 없으면 `@publix/imaging`의 결정적 표준 sRGB v2.1 프로파일로 폴백한다.

When `OutputInfo.pdfStandard === 'PDFX4'`, `renderPdf()` passes the selected profile through `deduplicateIccStreams()` → `stampPdfx4()` → `validatePdfx4()` (§12) so the final PDF contains `/OutputIntents` with `/S /GTS_PDFX` and `/DestOutputProfile` (`/N` = 1/3/4 for Gray/RGB/CMYK). The `tiff` branch continues to use `WAN-IFRAnewspaper26v5.icc` / `WAN-IFRAnewspaper26v5_gr.icc` with Ghostscript contone rendering. In non-PDF/X-4 mode, `pdf-lib` writes internal CMYK colour values (`cmyk()`) as-is.

### 7.3 External Dependencies

The `press` branch depends on the following system tools.

- **Node.js + pnpm**: CLI execution environment
- **PostgreSQL**: stores `PrintControl`, `OutputInfo`, `Image`, `Ad`, `FontInfo`, `ColorInfo`, etc.
- **Ghostscript (`gs`)**: EPS/PDF → PDF conversion, later TIFF separation
- **ImageMagick (`magick`)**: raster image → PDF conversion, metadata queries, channel separation
- **Inkscape**: vector clipping path extraction fallback
- **Potrace**: mask channel → SVG conversion

---

## 8. Error Handling Strategy

### 8.1 Top-Level Loop

`runPress()` wraps each job in `try/catch`, calls `updateStatusWithError()` on failure, and continues the loop.

```typescript
try {
  await generatePressPdf(target);
} catch (error) {
  logger.error('Press PDF generation failed', { uid: target.uid, error });
  if (!isPrismaNotFoundError(error)) {
    await updateStatusWithError(target.uid, target.version);
  }
}
```

Therefore a single failure does not stop the whole queue processing.

### 8.2 Status Update Failure

`updateStatusWithError()` changes the status to `ERROR` using the same `where: { uid, version }` condition as `updateStatus()`, but this itself can also fail.

```typescript
export const updateStatusWithError = async (uid: string, version: number): Promise<void> => {
  try {
    await prisma.printControl.update({
      where: { uid, version },
      data: { status: 'ERROR' },
    });
  } catch (err) {
    logger.error('Failed to set ERROR status', { uid, error: err });
  }
};
```

This function does not rethrow even if it fails internally. A status update failure is logged, but queue processing continues.

### 8.3 Resource Load Failure

`loadFonts()` and `inlineImages()` log a `warn` for individual file load failures and skip only that item. For example, even if one font is missing, the remaining fonts keep loading, and even if one image is missing, other images are processed. However, if all fonts needed for text rendering are missing, `resolveFont()` raises a `No fonts embedded in PDF document` error.

### 8.4 Image Processing Failure

`overlayImageOnPdf()` calls `imageToPdfSnippet()` internally and re-propagates all exceptions via `catch` then `throw`. The parent `renderPdf()` does not wrap `await overlayImageOnPdf(...)` in a `try`, so an error during image processing aborts the entire PDF generation. In the current implementation, a single image failure fails the whole PDF generation job.

### 8.5 Character Drawing Failure

`drawTextFrameChars()` has no per-character exception handling. If `resolveFont()` cannot find the requested family, it falls back to the first embedded font (no error). Only when the font cache is empty does it throw `No fonts embedded in PDF document`, which propagates up to `generatePressPdf()` and the whole job is marked ERROR. Therefore it must be guaranteed in advance that at least one font is registered in the DB, and that the font names referenced by the page JSON match the fonts registered in the DB (a mismatch silently renders in the wrong font rather than failing).

### 8.6 Clipping Path Extraction Failure

If clipping path or mask extraction fails in `imageToPdfSnippet()`, `dValue` becomes `null` and the image is drawn over its full area without clipping. This is treated as a fallback, not an error.

### 8.7 Temporary File Cleanup

`imageToPdfSnippet()` deletes `tempSrcPdf` and `svgPathFile` in its `finally` block. `overlayImageOnPdf()` also deletes the snippet PDF in `finally`. However, if an exception occurs while snippet files are being created under `getTempDir()`, some temporary files may remain.

---

## 9. Implementation Cautions

### 9.1 Coordinate System Summary

The press PDF pipeline works by moving between two coordinate systems.

| Coordinate system | Unit | Origin | Used by |
| --- | --- | --- | --- |
| Layout/engine | mm | top-left | `printPostData.rect`, `printPostDataChar.rect`, `ImageData.x/y/width/height` |
| PDF | pt | bottom-left | `pdf-lib` drawText/drawPage/drawLine |

Conversion formulas.

- `pt = mm * 72 / 25.4` (MM_TO_PT)
- PDF Y conversion: `yPt = pageHeightPt - (yMm * MM_TO_PT) - heightPt`

### 9.2 Engine Mode and Resource Injection

`layout-element` provides Node.js-compatible engine implementations (`FontLoaderEngineImpl`, `ColorRegistryEngineImpl`), and pdf-gen uses them.

- The engine implementations do not fetch resources with `fetch()`. Data (font base64, CMYKColorSet) must be injected directly into `init()`.
- Images arrive substituted as base64 data URIs, and for RGBA decoding in Node.js, `prepareImageDecoder()` (pngjs loading) must be called before `layout()`.
- Editing features (`editableLayout`, `editableText`) do not exist in the engine layer, so there is no related handling.
- `PageEngine` runs in the order `create()` → `childrenData` injection → `layout()`. The page engines are then adopted into a `DocumentEngine` (`adoptPageEngines` → `layout()` → `ensureCommitted()`) so story chains distribute at the document level, and results are read via each page engine's `printPostData` getter. If data changed, the getter throws `createDirtyError`.

### 9.3 Font Mapping Limits

When generating `TextFrameEngine`'s `printPostData` (`buildTextFramePrintPostData()`), `FontLoader.getFontFamily()` is called. This function returns the registered font family for the requested name, but falls back to the first font when not found. Therefore, if a font name referenced by a textFrame differs from a font name registered in the DB, an unintended font may be selected. `resolveFont()` in `render-pdf.ts` resolves the family the same way: exact `family` cache match → first embedded font → `No fonts embedded in PDF document` error when the cache is empty. There is no prefix matching. Font name consistency is guaranteed by keeping `FontInfo.name` in the DB and `textStyle.fontFamily` in the page JSON using the same value.

### 9.4 Image ID Dependency

The image `url` in `printPostData` is substituted with `data:image/png;base64,...`, so the original `IMAGE/{uid}` or `AD/{uid}` identifier is not preserved. To handle this, `inlineImages()` sets `image.id = originalUrl`. In the PDF generation step, `data.id` is used as the key to look up the `realImages` map and obtain the original file path. If `data.id` is missing, the image cannot be composited.

---

## 10. References

This document was written with reference to the following source files.

### Core Sources

- `apps/cts/pdf-gen/src/press/press.ts`: main pipeline
- `packages/pdf-renderer/src/document-pdf/extract-post-data.ts`: printPostData extraction via DocumentEngine + adopted PageEngines (Node.js)
- `packages/pdf-renderer/src/document-pdf/render-pdf.ts`: pdf-lib PDF generation (2-pass processing)
- `packages/pdf-renderer/src/document-pdf/inline-images.ts`: image inlining + real path collection
- `packages/pdf-renderer/src/document-pdf/types.ts`: FontEntry type
- `packages/pdf-renderer/src/document-pdf/image-to-pdf-snippet.ts`: image → PDF snippet
- `packages/pdf-renderer/src/document-pdf/overlay-image.ts`: snippet composition
- `apps/cts/pdf-gen/src/lib/output-target.ts`: output target/filename/status updates
- `apps/cts/pdf-gen/src/lib/print-control.ts`: PrintControl DB queries
- `packages/layout-element/src/types/print/post-data.type.ts`: type definitions (PrintPostData, PrintPostBorderEdge, PrintPostDiagonal)
- `packages/layout-element/src/engine/{document,frame,textFrame,image,table}-engine.ts`: `printPostData` getter / `buildPrintPostData()`
- `packages/layout-element/src/engine/border-store.ts`: table border edge interpretation (`TableBorderStore.toSegments()`)
- `packages/layout-element/src/engine/{font-loader-engine,color-registry-engine,image-decoder}.ts`: Node.js resource engines
- `packages/imaging/src/image/image-to-pdf.ts`: Ghostscript/ImageMagick conversion
- `packages/imaging/src/pdf/draw-border.ts`: frame border drawing
- `packages/imaging/src/pdf/draw-background.ts`: background color drawing
- `packages/imaging/src/pdf/draw-table-border.ts`: table border edges drawing
- `packages/imaging/src/pdf/draw-diagonal.ts`: cell diagonal drawing
- `packages/imaging/src/eps/extract-clip-mask.ts`: clipping/mask extraction

---

## 11. Summary

press PDF generation in `publix` is a two-stage approach: "compute the layout in the engine to extract coordinates, then redraw with pdf-lib".

1. **DocumentEngine + PageEngine (layout-element, Node.js)** compute the layout tree — page engines adopted into a document engine so cross-page story threading is distributed before extraction — and return mm coordinates, fonts, character width ratios, CMYK colors, border edges, and diagonals for characters/images/frames/tables as `printPostData`.
2. **pdf-lib + @publix/imaging** builds the page in 2 passes based on `printPostData`. Pass 1 draws td/frame background colors, and Pass 2 draws table border edges, td diagonals, frame borders, characters, and images.
3. **Ghostscript/ImageMagick/Inkscape/Potrace** convert images to PDF and extract clipping paths and masks to preserve transparency and cropping.
4. **Storage + output copy** saves the results, and the `PrintControl` status transitions to the next step.

The key advantage of this structure is that it can reuse the layout engine's complex text wrapping and character width ratio calculations while still producing a CMYK PDF suited to the print shop. It runs in pure Node.js, so the execution environment is lightweight. The drawbacks are the dependence on external imaging tools and the need for precise tuning in coordinate conversion and clipping path handling.
---

## 12. PDF/X-4 Output Mode (ISO 15930-7:2010)

### 12.1 Selection and configuration

- `OutputInfo.pdfStandard` (`NONE` | `PDFX4`) and `OutputInfo.pdfx4OutputIntent` (OutputIntent preset ID) are selected in the CTS admin output settings dialog ("PDF 표준", "ICC 프로파일").
- `PDFX4` requires `enablePressPdf=true`, `enableTiff=false`, and a known preset ID. The API rejects invalid combined states; legacy `NULL` values are treated as `NONE`.
- `print-control.ts` selects both fields into `PrintControlOutput`. `press.ts` loads the ICC through `loadPdfx4OutputIntent` and passes `Pdfx4Options` (`documentTitle = uid`, `documentKey = uid@version`) to `@publix/pdf-renderer`.

### 12.2 Presets

| Preset ID | OutputConditionIdentifier | RegistryName | ICC file |
| --- | --- | --- | --- |
| `wan-ifra-newspaper26v5` | `WAN-IFRAnewspaper26v5` | — (`Info` used) | `WAN-IFRAnewspaper26v5.icc` |
| `wan-ifra-newspaper26v5-gray` | `WAN-IFRAnewspaper26v5_gr` | `http://www.color.org` | `WAN-IFRAnewspaper26v5_gr.icc` |
| `fogra39` | `FOGRA39` | `http://www.color.org` | `ISOcoated_v2_eci.icc` |
| `japan-color-2001-coated` | `JC200103` | `http://www.color.org` | `JapanColor2001Coated.icc` |
| `srgb-iec61966-2-1` | `sRGB IEC61966-2.1` | `http://www.color.org` | `sRGB_IEC61966-2-1.icc` (fallback: standard sRGB v2.1) |

- ICC files live in `apps/cts/pdf-gen/icc/` by default, or `PDFX4_ICC_DIR` when set. The loader also verifies each preset's expected ICC Profile ID to catch misplacement.
- ICC redistribution licences were reviewed and confirmed on 2026-12-25 (plan §9 #5 & §11.15, `docs/plan/2026122405_PDFX4_ICC_LICENSE_REVIEW.md`): `ISOcoated_v2_eci` and `JapanColor2001Coated` allow conditional redistribution with bundled `LICENSE-*.txt`, and `WAN-IFRAnewspaper26v5` permits free use, redistribution, and commercial use per `https://wan-ifra.org/wpf/icc/`. All three `LICENSE-*.txt` files are bundled alongside the profiles.

### 12.3 Environment variables

- `PDFX4_ICC_DIR` — ICC preset directory (defaults to the app `icc/` directory, resolved from the package root so source and bundled runs agree).
- `PDFX4_QPDF_CHECK` — `true` runs `qpdf --check` as an auxiliary structural check inside `validatePdfx4`. If `qpdf` is not installed (`ENOENT`), a warning is logged and the check is skipped. This is not a PDF/X-4 compliance rule.

### 12.4 Pipeline and delivery contract

1. Chunks are drawn with `renderPdf`: PDF/X-4 sets `TrimBox` on every page even with zero bleed, omits link annotations while preserving outlines, checks glyph coverage (`missingGlyphPolicy: error | skip`), assigns unique `ABCDEF+PostScriptName` subset tags and reuses one Font resource entry per font per page.
2. Artwork (EPS/PDF/TIFF/etc.) runs AD-7 RGB detection for **all** output modes before conversion. EPS/PDF with RGB (DeviceRGB/CalRGB/RGB ICC, RGB inline image/pattern/shading/Separation alternate/group) fail with `R-RGB-SOURCE`; undetermined ICC/content fails with `R-ARTWORK-COLOR-UNDETERMINED`. In PDF/X-4 mode Ghostscript normalizes EPS/PDF to the selected output ICC via `-sDefaultCMYKProfile` (with `--permit-file-read=<icc>` under SAFER), embeds fonts, removes halftone/transfer/OPI and enforces CMYK; raster images with embedded ICC are either stripped (same Profile ID) or colour-managed to the OutputIntent (different Profile ID, profiles stripped).
3. Embedded artwork is linted (`lintPdfx4ArtworkDocument`) before `embedPdf`; page transparency `/Group` (including indirect `/CS`) is copied into the internal Form. Duplicate ICCBased streams are deduplicated by Profile ID (`deduplicateIccStreams`), never merging `DestOutputProfile`.
4. `stampPdfx4` rewrites the classic-xref PDF with `%PDF-1.6`, catalog `/OutputIntents` + `/Metadata`, Info (`Producer`, dates, `/Trapped /False`, `/GTS_PDFXVersion (PDF/X-4)` or `(PDF/X-4p)`), embedded ICC (`/DestOutputProfile /N` 1/3/4) or Annex A `/DestOutputProfileRef`, uncompressed XMP packet and trailer `/ID`.
5. `validatePdfx4` verifies header/xref/ID, OutputIntent/ICC (CMYK/Gray/RGB and PDF/X-4p Annex A profile references), XMP, Info crosswalk, boxes, actions, resources/content (including §6.16 Image `/Alternates`, §6.8/§6.27 JPXDecode box validation, dynamic `Device*` device-colour matrix, §6.20 page transparency group `/Group /CS`) and spot consistency without loading the whole file. Only validated output is returned; temporary files are cleaned on success or failure.
6. Delivery: when `pdfStandard='PDFX4'`, a single validated PDF/X-4 render is used for both `press-pdf/...` and the press output target (regardless of `enablePdf`, so the PC PDF branch converts the PDF/X-4 file). When `pressPdfTarget.type === 'FTP'` or `pressPdfTarget=null` (with `enablePressPdf=true`), the PDF/X-4 is still rendered, validated, and stored to `press-pdf/...` (so compliance violations fail the job), a `warn` log is emitted, and the delivery copy is skipped because FTP delivery is not yet implemented. `enablePdf=false` only changes the next status (`COMPLETE`, `TIFF`, or `PDF`). Failed PDF/X-4 rendering never falls back to a general PDF. TIFF output stays in general mode (PDF/X-4 forbids TIFF). Proof output uses the general render path plus AD-7.

### 12.5 Known limitations (honest scope)

- Korean print shops that require PDF/X-1a:2001 with flattened transparency are covered by §13. Flattening quality limits (rotated/skewed text on colour backgrounds, nested transparency groups) remain documented in the plan (§8.1).
- EPS fonts missing on the machine are silently substituted by Ghostscript (same as before).
- Lab alternate-colour spot colours may be converted to process by Ghostscript; if a Separation/DeviceN remains in `convert-to-process` mode, lint fails with `R-CS-SPOT`. `preserve` mode is available for PDF workflows but not for CTS four-plate TIFF.
- PDF-compatible `.ai` files go through ImageMagick (not Ghostscript) and are a known AD-7 limitation pending operational scan results.
- `%PDF-1.6` is used for the header; the spec does not use the header version for conformance identification.
- External commercial preflight (Acrobat Pro Preflight / callas pdfToolbox) is a manual one-time gate (A12/D3), not wired into runtime or CI. The 2026-12-28 EX-01~EX-16 verification ran in a Linux environment without Adobe Acrobat; automated validation/E2E coverage passed, but the Acrobat Preflight manual gate remains pending.
- FTP delivery is not yet implemented in `press.ts`: for `FTP` targets with `pdfStandard='PDFX4'`, the PDF/X-4 file is rendered, validated, and stored to `press-pdf/...`, a `warn` log is emitted, and the FTP delivery copy is skipped.
- 2026-12-28 (EX-01~EX-16): Image `/Alternates` §6.16 precision validation, JPXDecode §6.8/§6.27 validation + `jpxPolicy`, Gray/RGB OutputIntent §6.4.1, and PDF/X-4p Annex A (`/DestOutputProfileRef` + promotion utility) are fully supported; the prior "out of scope" exclusions no longer apply.

---

## 13. PDF/X-1a:2001 Output Mode (ISO 15930-1:2001)

PDF/X-1a:2001(ISO 15930-1:2001, PDF 1.3 기반)은 투명도가 없는 평탄화된 CMYK 파일을 요구한다. CTS press 출력은 `OutputInfo.pdfStandard === 'PDFX1A'`일 때 이 모드를 선택한다. 렌더 제약·아트워크 정규화·린트는 PDF/X-4(§12.4)와 공유하고, 완성 단계(평탄화 → 스탬프 → 검증)만 다르다.

### 13.1 Selection and configuration

- `OutputInfo.pdfStandard` (`NONE` | `PDFX4` | `PDFX1A`)와 `OutputInfo.pdfx4OutputIntent`(PDFX4·PDFX1A 공용 ICC 프리셋), `OutputInfo.pdfx1aFlattenDpi`/`pdfx1aFlattenQuality`(평탄화 해상도·품질)를 CTS 관리자 출력 설정에서 선택한다.
- `PDFX1A`는 `enablePressPdf=true`, `enableTiff=false`, 알려진 ICC 프리셋을 요구한다. 평탄화 두 값은 NULL이면 환경변수(`PDFX1A_FLATTEN_DPI`/`PDFX1A_FLATTEN_QUALITY`)를 거쳐 서버 기본값(dpi 300 / quality 100)을 사용한다(§13.4). API는 유효하지 않은 결합 상태를 거부한다.

### 13.2 Pipeline (render → flatten → stamp → validate)

1. `renderPdf`가 PDF/X-4와 같은 렌더 제약으로 청크를 그린다(TrimBox 항상, 링크 주석 생략, 글리프 검사, 서브셋 태그, 아트워크 정규화·린트).
2. `flattenPdf`가 `@publix/pdf-flatten`(`flatten-pdf`)으로 투명도를 평탄화하고 잔여 투명도 구조를 제거한다. 선택한 OutputIntent ICC를 `--icc`로 넘겨 래스터 색 변환을 맞춘다.
3. `stampPdfx1a`가 클래식 xref 파일을 `%PDF-1.3`으로 다시 쓰고 Info 식별(`/GTS_PDFXVersion (PDF/X-1:2001)`, `/GTS_PDFXConformance (PDF/X-1a:2001)`), OutputIntent, ICC, 트레일러 `/ID`를 넣는다.
4. `validatePdfx1a`가 헤더/xref/ID, OutputIntent/ICC(A2B1), Info, 박스, 액션, 리소스·콘텐츠, 투명도 구조를 검사한다. 검증을 통과한 파일만 반환된다.

어느 단계든 실패하면 작업이 실패하고 일반 PDF나 PDF/X-4로 대체하지 않는다.

### 13.3 Identification and delivery

- 식별은 Info 사전으로 한다. PDF/X-4와 달리 `/GTS_PDFXConformance`가 필수이고 XMP `/Metadata` 스트림은 넣지 않는다(이 규격은 XMP를 요구하지 않는다).
- 납품: `press-pdf/...` 저장과 press 대상 납품은 같은 PDF/X-1a 파일이다(§6). `pressPdfTarget.type === 'FTP'` 또는 `pressPdfTarget=null`(`enablePressPdf=true`)인 경우에도 PDF/X-1a를 렌더링·검증해 `press-pdf/...`에 저장하고 경고 로그를 남긴 뒤 납품 복사만 건너뛴다(FTP 납품 미구현, §12.4.6과 동일). `enablePdf=false`는 다음 상태(`COMPLETE`/`TIFF`/`PDF`)만 바꾼다. TIFF 출력은 일반 모드를 유지한다.

### 13.4 Environment variables and flatten defaults

| 변수 | 뜻 | 기본값 |
| --- | --- | --- |
| `PDFX4_ICC_DIR` | ICC 프리셋 디렉터리(재사용) | 앱 `icc/` |
| `PDFX1A_FLATTEN_DPI` | 평탄화 해상도 기본값 | 300 |
| `PDFX1A_FLATTEN_QUALITY` | 평탄화 품질 기본값 | 100 |
| `PDFX1A_QPDF_CHECK` | 정확히 `'true'`일 때만 `qpdf --check` 보조 검사 실행 | false |
| `PDF_FLATTEN_BIN` | `flatten-pdf` 바이너리 경로 | `packages/pdf-flatten/build/flatten-pdf` |

- 평탄화 값 우선순위: 저장 설정(`OutputInfo`) → 환경변수 → 기본값. 해상도 72~2400, 품질 0~100(100이 벡터를 최대한 보존).
