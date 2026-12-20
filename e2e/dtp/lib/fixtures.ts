import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';
import { createRequire } from 'node:module';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { deflateSync } from 'node:zlib';

const execFileAsync = promisify(execFile);

const CRC_TABLE: Uint32Array = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) === 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

const crc32 = (buffer: Buffer): number => {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    const tableValue = CRC_TABLE[(crc ^ byte) & 0xff];
    crc = tableValue === undefined ? crc : tableValue ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
};

const pngChunk = (type: string, data: Buffer): Buffer => {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const typeAndData = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(typeAndData), 0);
  return Buffer.concat([length, typeAndData, crc]);
};

/**
 * Builds a deterministic solid-color RGBA PNG without external image tools.
 *
 * @param width - Pixel width.
 * @param height - Pixel height.
 * @param rgba - Four 0–255 channel values.
 * @returns A valid PNG file buffer.
 * @throws {RangeError} When width/height are not positive integers.
 *
 * @example
 * ```ts
 * const v1 = makeSolidPng(8, 8, [255, 0, 0, 255]);
 * ```
 */
export const makeSolidPng = (
  width: number,
  height: number,
  rgba: readonly [number, number, number, number],
): Buffer => {
  if (!Number.isInteger(width) || width < 1 || !Number.isInteger(height) || height < 1) {
    throw new RangeError('PNG dimensions must be positive integers');
  }
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const row = Buffer.alloc(1 + width * 4);
  row[0] = 0;
  for (let x = 0; x < width; x += 1) {
    row[1 + x * 4] = rgba[0];
    row[2 + x * 4] = rgba[1];
    row[3 + x * 4] = rgba[2];
    row[4 + x * 4] = rgba[3];
  }
  const raw = Buffer.concat(Array.from({ length: height }, () => row));
  const idat = deflateSync(raw);
  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
};

export const FONT_PATHS = {
  myoungjo: 'packages/layout-element/examples/fonts/KMIBMyoungjo.ttf',
  pretendard: 'packages/layout-element/examples/fonts/PretendardVariable.ttf',
} as const;

export type FontKey = keyof typeof FONT_PATHS;

/**
 * Reads one of the repository's example TTF fonts for upload in E2E tests.
 *
 * @param workspaceRoot - Repository root path.
 * @param key - Which example font to load.
 * @returns Font file bytes.
 * @throws {Error} When the file cannot be read.
 *
 * @example
 * ```ts
 * const buf = await loadExampleFont(workspaceRoot, "myoungjo");
 * ```
 */
export const loadExampleFont = async (workspaceRoot: string, key: FontKey): Promise<Buffer> =>
  readFile(resolve(workspaceRoot, FONT_PATHS[key]));

type TextFrameChild = {
  type: 'text-frame';
  id: string;
  content: string;
  styleName?: string;
};

type FrameChild = {
  type: 'frame';
  id: string;
  position: 'absolute';
  left: number;
  top: number;
  width: number;
  height: number;
  zIndex: number;
  children: TextFrameChild | Record<string, unknown>;
};

type PageChild = FrameChild | Record<string, unknown>;

type PageDataLike = {
  id: string;
  width: number;
  height: number;
  columns: number;
  gap: number;
  paragraphStyle: Record<string, unknown>;
  textStyle: Record<string, unknown>;
  children: PageChild[];
};

export type DocumentDataFixture = {
  width: number;
  height: number;
  columns: number;
  gap: number;
  paragraphStyle: Record<string, unknown>;
  textStyle: Record<string, unknown>;
  pages: PageDataLike[];
  [key: string]: unknown;
};

export type SimpleDocumentOptions = {
  pageCount?: number;
  width?: number;
  height?: number;
  fontFamily: string;
  colorName: string;
  text?: string;
  fontSize?: number;
};

/**
 * Builds a renderable DocumentData fixture with simple text frames.
 *
 * @param options - Page count, dimensions, font/color names, and text content.
 * @returns A `DocumentData`-shaped object accepted by the DTP content API.
 * @throws {RangeError} When `pageCount` is less than 1.
 *
 * @example
 * ```ts
 * const doc = makeSimpleDocument({ pageCount: 3, fontFamily: "Myoungjo", colorName: "Body" });
 * ```
 */
export const makeSimpleDocument = (options: SimpleDocumentOptions): DocumentDataFixture => {
  const pageCount = options.pageCount ?? 1;
  if (pageCount < 1) throw new RangeError('pageCount must be at least 1');
  const width = options.width ?? 100;
  const height = options.height ?? 150;
  const text = options.text ?? 'PDF parity text';
  const fontSize = options.fontSize ?? 4;
  const pageTextStyle = {
    fontFamily: options.fontFamily,
    fontSize,
    color: options.colorName,
  };
  const pages: PageDataLike[] = [];
  for (let index = 0; index < pageCount; index += 1) {
    pages.push({
      id: `page-${index + 1}`,
      width,
      height,
      columns: 1,
      gap: 0,
      paragraphStyle: { lineGap: 1.25 },
      textStyle: pageTextStyle,
      children: [
        {
          type: 'frame',
          id: `frame-${index + 1}`,
          position: 'absolute',
          left: 10,
          top: 10,
          width: 80,
          height: 40,
          zIndex: 1,
          children: {
            type: 'text-frame',
            id: `tf-${index + 1}`,
            content: `${text} ${index + 1}`,
          },
        },
      ],
    });
  }
  return {
    width,
    height,
    columns: 1,
    gap: 0,
    paragraphStyle: { lineGap: 1.25 },
    textStyle: pageTextStyle,
    pages,
  };
};

/**
 * Adds a single image frame (with an asset URL) to the first page of a document.
 *
 * @param document - Base DocumentData fixture (mutated copy returned).
 * @param imageUrl - Contract asset URL (`dtp-asset/{assetUid}/{versionNo}`).
 * @returns A new DocumentData fixture containing one page with the image frame.
 * @throws {Error} When the base fixture has no pages.
 *
 * @example
 * ```ts
 * const doc = withAssetImageFrame(makeSimpleDocument(...), `dtp-asset/${assetUid}/1`);
 * ```
 */
export const withAssetImageFrame = (
  document: DocumentDataFixture,
  imageUrl: string,
): DocumentDataFixture => {
  const firstPage = document.pages[0];
  if (firstPage === undefined) throw new Error('Base document has no pages');
  const page: PageDataLike = {
    ...firstPage,
    children: [
      {
        type: 'frame',
        id: 'asset-image-frame',
        position: 'absolute',
        left: 10,
        top: 10,
        width: 40,
        height: 40,
        zIndex: 1,
        children: {
          type: 'image',
          id: 'asset-image-node',
          url: imageUrl,
          dpi: 72,
          x: 0,
          y: 0,
          width: 40,
          height: 40,
          objectFit: 'none',
        },
      },
    ],
  };
  return { ...document, pages: [page] };
};

export type BookFixtureIds = {
  prefaceDocUid: string;
  ch1DocUid: string;
  ch2DocUid: string;
  bookUid: string;
  bookName: string;
  fontFamily: string;
  colorName: string;
};

export type BookFixture = {
  book: {
    id: string;
    name: string;
    documents: Array<{
      id: string;
      title: string;
      sourceRef: string;
      numbering?: Record<string, unknown>;
    }>;
    styleSourceDocumentId: string;
    numberingOptions: Record<string, unknown>;
  };
  docsById: Map<string, Record<string, unknown>>;
};

type EngineModule = {
  generateOrUpdateBookToc: (
    book: unknown,
    docsById: ReadonlyMap<string, unknown>,
    tocStyleId: string,
    targetDocumentId: string,
    targetStoryOrFrameId?: string,
  ) => { documents: Map<string, unknown>; tocInstance: unknown } | null;
  refreshBookCrossReferences: (
    book: unknown,
    docsById: ReadonlyMap<string, unknown>,
  ) => Map<string, unknown>;
};

/**
 * Builds the 3-document book fixture with a book-wide TOC, cross-reference,
 * outlines and links (matching the `generate-book-pdf` integration fixture).
 *
 * @param workspaceRoot - Repository root (for the built layout-element engine).
 * @param ids - Document/book identifiers, font family, and color name.
 * @returns Book manifest and documents keyed by document UID with TOC/xrefs resolved.
 * @throws {Error} When the engine bundle fails to load or TOC generation returns null.
 *
 * @example
 * ```ts
 * const fixture = await buildBookFixture(workspaceRoot, ids);
 * ```
 */
export const buildBookFixture = async (
  workspaceRoot: string,
  ids: BookFixtureIds,
): Promise<BookFixture> => {
  const enginePath = resolve(
    workspaceRoot,
    'packages/layout-element/dist/layout-element-engine.mjs',
  );
  const engine = (await import(pathToFileURL(enginePath).href)) as unknown as EngineModule;

  const width = 100;
  const height = 150;
  const baseTextStyle = { fontFamily: ids.fontFamily, fontSize: 4, color: ids.colorName };

  const makePage = (id: string, children: PageChild[]): PageDataLike => ({
    id,
    width,
    height,
    columns: 1,
    gap: 0,
    paragraphStyle: { lineGap: 1.25 },
    textStyle: baseTextStyle,
    children,
  });

  const textFrame = (frameId: string, textFrameId: string, styleName?: string): FrameChild => ({
    type: 'frame',
    id: frameId,
    position: 'absolute',
    left: 10,
    top: 10,
    width: 80,
    height: 30,
    zIndex: 1,
    children: {
      type: 'text-frame',
      id: textFrameId,
      content: '',
      ...(styleName !== undefined ? { styleName } : {}),
    },
  });

  const headingStory = (
    id: string,
    heading: string,
    textFrameId: string,
  ): Record<string, unknown> => ({
    id,
    role: 'body',
    textFrameIds: [textFrameId],
    content: heading,
    paragraphs: [{ styleName: 'H1' }],
  });

  const toTocStyle = {
    id: 'toc-book',
    name: '북 목차',
    title: '목차',
    titleStyleName: 'H1',
    includeBookDocuments: true,
    createPdfBookmarks: true,
    entries: [
      {
        sourceStyleName: 'H1',
        level: 1,
        pageNumberPosition: 'after',
        betweenEntryAndNumber: '\t',
      },
    ],
  };

  const styles = [{ name: 'H1', type: 'paragraph', textStyle: { fontSize: 6, fontWeight: 700 } }];

  const prefaceId = ids.prefaceDocUid;
  const ch1Id = ids.ch1DocUid;
  const ch2Id = ids.ch2DocUid;

  const preface: Record<string, unknown> = {
    id: prefaceId,
    width,
    height,
    columns: 1,
    gap: 0,
    paragraphStyle: { lineGap: 1.25 },
    textStyle: baseTextStyle,
    styles,
    tocStyles: [toTocStyle],
    stories: [headingStory('s-preface', '서문', 'tf-preface-head')],
    pages: [
      makePage('preface-p0', [
        textFrame('f-preface-head', 'tf-preface-head'),
        textFrame('f-toc', 'tf-toc'),
      ]),
      makePage('preface-p1', []),
    ],
  };

  const ch1: Record<string, unknown> = {
    id: ch1Id,
    width,
    height,
    columns: 1,
    gap: 0,
    paragraphStyle: { lineGap: 1.25 },
    textStyle: baseTextStyle,
    styles,
    stories: [headingStory('s-ch1', '제1장', 'tf-ch1-head')],
    crossReferenceFormats: [
      { id: 'fmt-page', name: '페이지', buildingBlocks: [{ type: 'pageNum' }] },
    ],
    crossReferences: [
      {
        id: 'xref-1',
        destinationType: 'paragraph',
        targetDocumentId: ch2Id,
        targetStoryId: 's-ch2',
        targetParagraphIndex: 0,
        formatId: 'fmt-page',
        lastResolvedText: 'REF',
      },
    ],
    pages: [
      makePage('ch1-p0', [
        textFrame('f-ch1-head', 'tf-ch1-head'),
        {
          type: 'frame',
          id: 'f-ch1-ref',
          position: 'absolute',
          left: 10,
          top: 50,
          width: 80,
          height: 30,
          zIndex: 1,
          children: {
            type: 'text-frame',
            id: 'tf-ch1-ref',
            content: ['참조 ', { content: 'REF', crossReferenceId: 'xref-1' }],
          },
        },
      ]),
      makePage('ch1-p1', []),
      makePage('ch1-p2', []),
    ],
  };

  const ch2: Record<string, unknown> = {
    id: ch2Id,
    width,
    height,
    columns: 1,
    gap: 0,
    paragraphStyle: { lineGap: 1.25 },
    textStyle: baseTextStyle,
    styles,
    stories: [headingStory('s-ch2', '제2장', 'tf-ch2-head')],
    pages: [
      makePage('ch2-p0', [textFrame('f-ch2-head', 'tf-ch2-head')]),
      makePage('ch2-p1', []),
      makePage('ch2-p2', []),
    ],
  };

  const book = {
    id: ids.bookUid,
    name: ids.bookName,
    documents: [
      {
        id: prefaceId,
        title: '서문',
        sourceRef: prefaceId,
        numbering: { pageMode: 'start-at', startPageNumber: 1, pageNumberFormat: 'lower-roman' },
      },
      {
        id: ch1Id,
        title: '제1장',
        sourceRef: ch1Id,
        numbering: { pageMode: 'start-at', startPageNumber: 1 },
      },
      { id: ch2Id, title: '제2장', sourceRef: ch2Id },
    ],
    styleSourceDocumentId: ch1Id,
    numberingOptions: { pageOrder: 'continue-on-next-odd', insertBlankPage: true },
  };

  const docsById = new Map<string, Record<string, unknown>>([
    [prefaceId, preface],
    [ch1Id, ch1],
    [ch2Id, ch2],
  ]);

  const tocGenerated = engine.generateOrUpdateBookToc(book, docsById, 'toc-book', prefaceId, 'tf-toc');
  if (tocGenerated === null) throw new Error('Book TOC generation failed');
  for (const [id, doc] of tocGenerated.documents) {
    docsById.set(id, doc as Record<string, unknown>);
  }
  const refreshed = engine.refreshBookCrossReferences(book, docsById);
  for (const [id, doc] of refreshed) {
    docsById.set(id, doc as Record<string, unknown>);
  }

  return { book, docsById };
};

type JsZipEntry = {
  name: string;
  dir: boolean;
  async(type: 'nodebuffer'): Promise<Buffer>;
};

type JsZipInstance = { files: Record<string, JsZipEntry> };

type JsZipModule = { loadAsync(data: Buffer): Promise<JsZipInstance> };

const workspaceRequire = createRequire(
  resolve(
    dirname(fileURLToPath(import.meta.url)),
    '../../..',
    'apps/dtp/pdf-gen/package.json',
  ),
);
const JSZipModule = workspaceRequire('jszip') as JsZipModule;

/**
 * Extracts a zip buffer into a directory, rejecting path traversal entries.
 *
 * @param zipBuffer - Zip archive bytes.
 * @param outputDir - Destination directory (created if missing).
 * @returns Extracted absolute file paths keyed by relative entry name.
 * @throws {Error} When an entry escapes the destination directory.
 *
 * @example
 * ```ts
 * const files = await extractZip(zipBuffer, "/tmp/pkg");
 * ```
 */
export const extractZip = async (
  zipBuffer: Buffer,
  outputDir: string,
): Promise<Map<string, string>> => {
  const zip = await JSZipModule.loadAsync(zipBuffer);
  const root = resolve(outputDir);
  const extracted = new Map<string, string>();
  for (const entry of Object.values(zip.files)) {
    const target = resolve(root, ...entry.name.split('/'));
    if (target !== root && !target.startsWith(root + sep)) {
      throw new Error(`Zip entry escapes output directory: ${entry.name}`);
    }
    if (entry.dir) {
      await mkdir(target, { recursive: true });
      continue;
    }
    await mkdir(dirname(target), { recursive: true });
    const bytes = await entry.async('nodebuffer');
    await writeFile(target, bytes);
    extracted.set(entry.name, target);
  }
  return extracted;
};

/**
 * Runs the DTP PDF-gen CLI against a `.pubxbook` manifest and returns the parsed result.
 *
 * @param workspaceRoot - Repository root (CLI cwd).
 * @param input - Manifest path, output PDF path, and resource owner identifiers.
 * @returns Parsed CLI JSON result.
 * @throws {Error} When the CLI exits non-zero or reports `ok: false`.
 *
 * @example
 * ```ts
 * const result = await runPubxbookCli(workspaceRoot, { bookPath, outPath, companyUid, titleUid });
 * ```
 */
export const runPubxbookCli = async (
  workspaceRoot: string,
  input: { bookPath: string; outPath: string; companyUid: string; titleUid?: string | null },
): Promise<{ pdfPath: string; totalPdfPages: number; bytes: number }> => {
  const args = [
    '--filter',
    '@publix/dtp-pdf-gen',
    'exec',
    'vite-node',
    'src/scripts/render-pubxbook-cli.ts',
    '--book',
    input.bookPath,
    '--out',
    input.outPath,
    '--company',
    input.companyUid,
    ...(input.titleUid !== undefined && input.titleUid !== null
      ? ['--title', input.titleUid]
      : []),
  ];
  const { stdout, stderr } = await execFileAsync('pnpm', args, {
    cwd: workspaceRoot,
    maxBuffer: 16 * 1024 * 1024,
    timeout: 120_000,
  });
  const lines = stdout.split('\n').map((line) => line.trim()).filter((line) => line.length > 0);
  const jsonLine = [...lines].reverse().find((line) => line.startsWith('{') && line.endsWith('}'));
  if (jsonLine === undefined) {
    throw new Error(`render-pubxbook-cli produced no JSON output. stdout=${stdout} stderr=${stderr}`);
  }
  const parsed = JSON.parse(jsonLine) as {
    ok?: boolean;
    data?: { pdfPath: string; totalPdfPages: number; bytes: number };
    message?: string;
  };
  if (parsed.ok !== true || parsed.data === undefined) {
    throw new Error(`render-pubxbook-cli failed: ${parsed.message ?? jsonLine}`);
  }
  return parsed.data;
};
