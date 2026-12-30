import { readFileSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFRawStream,
  PDFRef,
  PDFStream,
  type PDFObject,
} from 'pdf-lib';
import { getIccProfileId } from '../color/icc-profile.js';
import * as iccTransform from '../color/icc-transform.js';
import { getStandardSrgbIccProfile } from '../icc/index.js';
import { encodePdfSpotName } from '../pdf/spot-color-space.js';
import { evaluateDuotoneCurve, type ParsedSpotRaster } from './psd-tiff-spot-parser.js';
import { convertImageToPdf } from './image-to-pdf.js';
import { convertSpotRasterToPdfToFile, emitSpotRasterPdf } from './spot-raster-to-pdf.js';

/* ------------------------------------------------------------------ */
/* Byte-encoding helpers (minimal copies from the parser test)          */
/* ------------------------------------------------------------------ */

type Bytes = number[];

const be16 = (v: number): Bytes => [(v >> 8) & 0xff, v & 0xff];
const be32 = (v: number): Bytes => [
  (v >>> 24) & 0xff,
  (v >>> 16) & 0xff,
  (v >>> 8) & 0xff,
  v & 0xff,
];
const le16 = (v: number): Bytes => [v & 0xff, (v >> 8) & 0xff];
const le32 = (v: number): Bytes => [
  v & 0xff,
  (v >> 8) & 0xff,
  (v >> 16) & 0xff,
  (v >>> 24) & 0xff,
];
const ascii = (s: string): Bytes => Array.from(s, (c) => c.charCodeAt(0));

/** Write bytes to a temp file, run the assertion, and clean up. */
const withFixture = async (
  name: string,
  ext: string,
  bytes: Uint8Array,
  fn: (p: string) => Promise<void>,
): Promise<void> => {
  const dir = await mkdtemp(join(tmpdir(), 'spot-raster-'));
  const p = join(dir, `${name}.${ext}`);
  try {
    await writeFile(p, bytes);
    await fn(p);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
};

const cmykToComponents = (
  cmyk: { c: number; m: number; y: number; k: number },
): [number, number, number, number] => [
  Math.round(((255 - cmyk.c) / 255) * 65535),
  Math.round(((255 - cmyk.m) / 255) * 65535),
  Math.round(((255 - cmyk.y) / 255) * 65535),
  Math.round(((255 - cmyk.k) / 255) * 65535),
];

const irbBlock = (id: number, data: Bytes): Bytes => {
  const padded = data.length % 2 === 0 ? data : [...data, 0];
  return [...ascii('8BIM'), ...be16(id), 0, 0, ...be32(data.length), ...padded];
};

const resolutionInfoBlock = (dpi: number): Bytes => [
  ...be32(Math.round(dpi * 65536)),
  ...be16(1),
  ...be16(1),
  ...be32(Math.round(dpi * 65536)),
  ...be16(1),
  ...be16(1),
];

const displayInfoV2 = (
  records: Array<{ colorSpace: number; c: [number, number, number, number]; opacity: number; kind: number }>,
): Bytes => {
  const out: Bytes = [...be32(1)];
  for (const rec of records) {
    out.push(
      ...be16(rec.colorSpace),
      ...be16(rec.c[0]),
      ...be16(rec.c[1]),
      ...be16(rec.c[2]),
      ...be16(rec.c[3]),
      ...be16(rec.opacity),
      rec.kind,
    );
  }
  return out;
};

const unicodeNames = (names: string[]): Bytes => {
  const out: Bytes = [];
  for (const n of names) {
    const units = Array.from(n, (c) => c.charCodeAt(0));
    out.push(...be32(units.length));
    for (const u of units) out.push(...be16(u));
  }
  return out;
};

/**
 * Build a complete PSD file.
 *
 * @param o - Header, section and image-data values.
 * @returns The assembled file bytes.
 */
const buildPsd = (o: {
  width: number;
  height: number;
  channels: number;
  depth: number;
  colorMode: number;
  colorModeData?: Bytes;
  irbBlocks?: Bytes;
  compression: number;
  imageData: Bytes;
  layerMask?: Bytes;
}): Uint8Array => {
  const header: Bytes = [
    ...ascii('8BPS'),
    ...be16(1),
    0, 0, 0, 0, 0, 0,
    ...be16(o.channels),
    ...be32(o.height),
    ...be32(o.width),
    ...be16(o.depth),
    ...be16(o.colorMode),
  ];
  const cmd = o.colorModeData ?? [];
  const irb = o.irbBlocks ?? [];
  const lm = o.layerMask ?? [];
  return Uint8Array.from([
    ...header,
    ...be32(cmd.length), ...cmd,
    ...be32(irb.length), ...irb,
    ...be32(lm.length), ...lm,
    ...be16(o.compression),
    ...o.imageData,
  ]);
};

const buildDuotoneBlock = (
  inks: Array<{ name: string; color: { c: number; m: number; y: number; k: number }; curve: number[] }>,
): Bytes => {
  const out: Bytes = [...be16(1), ...be16(inks.length)];
  for (let i = 0; i < 4; i += 1) {
    const ink = inks[i];
    if (ink !== undefined) {
      const comps = cmykToComponents(ink.color);
      out.push(...be16(2), ...be16(comps[0]), ...be16(comps[1]), ...be16(comps[2]), ...be16(comps[3]));
    } else {
      out.push(...be16(0xffff), 0, 0, 0, 0, 0, 0, 0, 0);
    }
  }
  for (let i = 0; i < 4; i += 1) {
    const name = inks[i]?.name ?? '';
    const nameBytes = ascii(name);
    out.push(nameBytes.length);
    out.push(...nameBytes);
    out.push(...Array(64 - 1 - nameBytes.length).fill(0));
  }
  for (let i = 0; i < 4; i += 1) {
    const curve = inks[i]?.curve ?? Array(13).fill(-1);
    for (const v of curve) out.push(...be16(v & 0xffff));
    out.push(...be16(0));
  }
  out.push(...be16(0)); // dot gain
  for (let i = 0; i < 11; i += 1) out.push(...Array(10).fill(0));
  return out;
};

type TiffEntrySpec = {
  tag: number;
  type: number;
  values?: number[];
  ascii?: string;
  bytes?: Bytes;
};

const tiffTypeSize = (type: number): number => {
  switch (type) {
    case 1: case 2: case 7: return 1;
    case 3: return 2;
    case 4: return 4;
    case 5: return 8;
    default: return 1;
  }
};

/**
 * Build a single-strip classic TIFF. StripOffsets (273) and StripByteCounts
 * (279) are appended automatically.
 */
const buildTiff = (
  littleEndian: boolean,
  entries: TiffEntrySpec[],
  stripData: Bytes,
): Uint8Array => {
  const u16 = littleEndian ? le16 : be16;
  const u32 = littleEndian ? le32 : be32;
  const ifdOffset = 8;
  const allEntries: TiffEntrySpec[] = [
    ...entries,
    { tag: 273, type: 4, values: [0] },
    { tag: 279, type: 4, values: [0] },
  ];
  const count = allEntries.length;
  const ifdSize = 2 + count * 12 + 4;

  const resolved: Array<{ tag: number; type: number; count: number; raw: Bytes; total: number }> = [];
  let outOfLineSize = 0;
  for (const e of allEntries) {
    const sz = tiffTypeSize(e.type);
    let countVal: number;
    let raw: Bytes;
    if (e.type === 2) {
      raw = [...ascii(e.ascii ?? ''), 0];
      countVal = raw.length;
    } else if (e.type === 1 || e.type === 7) {
      raw = e.bytes ?? [];
      countVal = raw.length;
    } else {
      const vals = e.values ?? [];
      raw = [];
      for (const v of vals) raw.push(...(e.type === 3 ? u16(v) : u32(v)));
      countVal = vals.length;
    }
    const total = sz * countVal;
    resolved.push({ tag: e.tag, type: e.type, count: countVal, raw, total });
    if (total > 4) outOfLineSize += total;
  }

  const stripOffset = ifdOffset + ifdSize + outOfLineSize;

  const ifd: Bytes = [...u16(count)];
  const outOfLine: Bytes = [];
  for (const r of resolved) {
    if (r.tag === 273) {
      ifd.push(...u16(273), ...u16(4), ...u32(1), ...u32(stripOffset));
      continue;
    }
    if (r.tag === 279) {
      ifd.push(...u16(279), ...u16(4), ...u32(1), ...u32(stripData.length));
      continue;
    }
    if (r.total <= 4) {
      const field = [...r.raw];
      while (field.length < 4) field.push(0);
      ifd.push(...u16(r.tag), ...u16(r.type), ...u32(r.count), ...field.slice(0, 4));
    } else {
      const off = ifdOffset + ifdSize + outOfLine.length;
      ifd.push(...u16(r.tag), ...u16(r.type), ...u32(r.count), ...u32(off));
      outOfLine.push(...r.raw);
    }
  }
  ifd.push(...u32(0));

  return Uint8Array.from([
    littleEndian ? 0x49 : 0x4d,
    littleEndian ? 0x49 : 0x4d,
    ...u16(42),
    ...u32(ifdOffset),
    ...ifd,
    ...outOfLine,
    ...stripData,
  ]);
};

/* ------------------------------------------------------------------ */
/* Shared spot constants                                               */
/* ------------------------------------------------------------------ */

const PANTONE_185_CMYK = { c: 0, m: 200, y: 200, k: 0 };
const PANTONE_300_CMYK = { c: 200, m: 100, y: 0, k: 0 };

const __dirname = dirname(fileURLToPath(import.meta.url));
const ICC_DIR = resolve(__dirname, '../../../../apps/cts/pdf-gen/icc');
const ICC_BYTES = new Uint8Array(readFileSync(resolve(ICC_DIR, 'ISOcoated_v2_eci.icc')));
const ICC_ID = getIccProfileId(ICC_BYTES);

let testOutDir: string;

beforeAll(async () => {
  testOutDir = await mkdtemp(join(tmpdir(), 'spot-raster-suite-'));
});

afterAll(async () => {
  await rm(testOutDir, { recursive: true, force: true });
});

/* ------------------------------------------------------------------ */
/* PDF inspection helpers                                              */
/* ------------------------------------------------------------------ */

const nameText = (name: PDFName): string => Buffer.from(name.asBytes()).toString('utf8');

/** Returns every `/Image` XObject reachable from page 0's `/Resources /XObject`. */
const getPageImageXObjects = (doc: PDFDocument): PDFRawStream[] => {
  const page = doc.getPage(0);
  const res = page.node.Resources();
  const xobjDict = doc.context.lookup(res?.get(PDFName.of('XObject')));
  if (!(xobjDict instanceof PDFDict)) return [];
  const images: PDFRawStream[] = [];
  for (const key of xobjDict.keys()) {
    const obj = doc.context.lookup(xobjDict.get(key));
    if (obj instanceof PDFRawStream && obj.dict.get(PDFName.of('Subtype'))?.toString() === '/Image') {
      images.push(obj);
    }
  }
  return images;
};

/** Resolves an image's `/ColorSpace` entry to a PDF object (array or name). */
const resolveImageColorSpace = (
  doc: PDFDocument,
  image: PDFRawStream,
): PDFObject | undefined =>
  doc.context.lookup(image.dict.get(PDFName.of('ColorSpace')));

/** Decodes an image XObject's sample stream (handling FlateDecode). */
const decodeImageSamples = (image: PDFRawStream): Buffer => {
  const filter = image.dict.get(PDFName.of('Filter'));
  const raw = image.getContents();
  if (filter instanceof PDFName && filter.asString() === '/FlateDecode') {
    return inflateSync(raw);
  }
  return Buffer.from(raw);
};

/** Collects every PDF name string reachable from a document's indirect objects. */
const collectNameStrings = (doc: PDFDocument): Set<string> => {
  const names = new Set<string>();
  const seen = new Set<object>();
  const visit = (node: unknown): void => {
    if (node === null || typeof node !== 'object' || seen.has(node)) return;
    seen.add(node);
    if (node instanceof PDFName) {
      names.add(node.asString());
      return;
    }
    if (node instanceof PDFRef) {
      visit(doc.context.lookup(node));
      return;
    }
    if (node instanceof PDFArray) {
      for (let i = 0; i < node.size(); i += 1) visit(node.get(i));
      return;
    }
    if (node instanceof PDFDict) {
      for (const key of node.keys()) {
        names.add(key.asString());
        visit(node.get(key));
      }
      return;
    }
    if (node instanceof PDFStream) {
      visit(node.dict);
    }
  };
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    visit(obj);
  }
  return names;
};

/* ------------------------------------------------------------------ */
/* Tests                                                               */
/* ------------------------------------------------------------------ */

describe('convertSpotRasterToPdfToFile — CMYK + N spot', () => {
  it('emits a 5-channel DeviceN/NChannel image for a CMYK + 1 spot PSD with exact samples', async () => {
    const spotComponents = cmykToComponents(PANTONE_185_CMYK);
    const irb = [
      ...irbBlock(0x0435, displayInfoV2([{ colorSpace: 2, c: spotComponents, opacity: 80, kind: 2 }])),
      ...irbBlock(0x0415, unicodeNames(['PANTONE 185 C'])),
    ];
    const psd = buildPsd({
      width: 2,
      height: 1,
      channels: 5,
      depth: 8,
      colorMode: 4,
      irbBlocks: irb,
      compression: 0,
      imageData: [204, 51, 153, 102, 102, 153, 51, 204, 0, 255],
    });

    await withFixture('cmyk-spot', 'psd', psd, async (inputPath) => {
      const outputPath = join(testOutDir, 'cmyk-spot.pdf');
      const wrote = await convertSpotRasterToPdfToFile(inputPath, outputPath, { dpi: 72 });
      expect(wrote).toBe(true);

      const doc = await PDFDocument.load(await readFile(outputPath), { updateMetadata: false });
      expect(doc.getPage(0).node.get(PDFName.of('Group'))).toBeUndefined();
      const images = getPageImageXObjects(doc);
      expect(images).toHaveLength(1);
      const image = images[0];
      expect(image).toBeDefined();

      const cs = resolveImageColorSpace(doc, image as PDFRawStream);
      expect(cs).toBeInstanceOf(PDFArray);
      const csArray = cs as PDFArray;
      expect(csArray.lookup(0, PDFName).decodeText()).toBe('DeviceN');
      expect(csArray.lookup(2, PDFName).decodeText()).toBe('DeviceCMYK');

      const names = csArray.lookup(1, PDFArray);
      expect(names.size()).toBe(5);
      expect(nameText(names.lookup(0, PDFName))).toBe('Cyan');
      expect(nameText(names.lookup(1, PDFName))).toBe('Magenta');
      expect(nameText(names.lookup(2, PDFName))).toBe('Yellow');
      expect(nameText(names.lookup(3, PDFName))).toBe('Black');
      expect(nameText(names.lookup(4, PDFName))).toBe('PANTONE 185 C');

      const tintStream = csArray.lookup(3, PDFStream);
      expect((tintStream.dict.get(PDFName.of('FunctionType')) as PDFNumber).asNumber()).toBe(4);
      expect((tintStream.dict.get(PDFName.of('Domain')) as PDFArray).size()).toBe(10);
      expect((tintStream.dict.get(PDFName.of('Range')) as PDFArray).size()).toBe(8);

      const attributes = csArray.lookup(4, PDFDict);
      expect(attributes.lookup(PDFName.of('Subtype'), PDFName).decodeText()).toBe('NChannel');
      const process = attributes.lookup(PDFName.of('Process'), PDFDict);
      expect(process.lookup(PDFName.of('ColorSpace'), PDFName).decodeText()).toBe('DeviceCMYK');
      const components = process.lookup(PDFName.of('Components'), PDFArray);
      expect(components.size()).toBe(4);
      expect(nameText(components.lookup(0, PDFName))).toBe('Cyan');
      expect(nameText(components.lookup(3, PDFName))).toBe('Black');

      const colorants = attributes.lookup(PDFName.of('Colorants'), PDFDict);
      const spotRef = colorants.get(PDFName.of(encodePdfSpotName('PANTONE 185 C')));
      expect(spotRef).toBeInstanceOf(PDFRef);
      const sepArray = doc.context.lookup(spotRef as PDFRef, PDFArray);
      expect(sepArray.lookup(0, PDFName).decodeText()).toBe('Separation');
      expect(sepArray.lookup(2, PDFName).decodeText()).toBe('DeviceCMYK');

      // Solidities are known (PSD display opacity), but no explicit printing
      // order exists. ISO 32000-1 Table 73 requires /PrintingOrder whenever
      // /Solidities is present, so this emitter omits /MixingHints entirely.
      expect(attributes.has(PDFName.of('MixingHints'))).toBe(false);

      // Interleaved samples: pixel0 = [C51 M102 Y153 K204 Spot255], pixel1 = [204 153 102 51 0].
      expect([...decodeImageSamples(image as PDFRawStream)]).toEqual([
        51, 102, 153, 204, 255,
        204, 153, 102, 51, 0,
      ]);
    });
  });

  it('emits a 6-channel DeviceN image for a CMYK + 2 spot TIFF and routes via convertImageToPdf', async () => {
    const s1 = cmykToComponents(PANTONE_185_CMYK);
    const s2 = cmykToComponents(PANTONE_300_CMYK);
    const irb = [
      ...irbBlock(0x0435, displayInfoV2([
        { colorSpace: 2, c: s1, opacity: 80, kind: 2 },
        { colorSpace: 2, c: s2, opacity: 100, kind: 2 },
      ])),
      ...irbBlock(0x0415, unicodeNames(['PANTONE 185 C', 'PANTONE 300 C'])),
    ];
    const strip = [51, 102, 153, 204, 0, 0, 204, 153, 102, 51, 127, 255];
    const tif = buildTiff(
      true,
      [
        { tag: 256, type: 4, values: [2] },
        { tag: 257, type: 4, values: [1] },
        { tag: 258, type: 3, values: [8] },
        { tag: 259, type: 3, values: [1] },
        { tag: 262, type: 3, values: [5] },
        { tag: 277, type: 3, values: [6] },
        { tag: 278, type: 4, values: [1] },
        { tag: 284, type: 3, values: [1] },
        { tag: 332, type: 3, values: [1] },
        { tag: 317, type: 3, values: [1] },
        { tag: 34377, type: 7, bytes: irb },
      ],
      strip,
    );

    await withFixture('cmyk-2spot', 'tif', tif, async (inputPath) => {
      const outputPath = join(testOutDir, 'cmyk-2spot-routed.pdf');
      await convertImageToPdf(inputPath, outputPath, 300, {
        pdfx4: {
          outputIntentProfileId: ICC_ID,
          outputIntentIccProfile: ICC_BYTES,
          spotColorPolicy: 'preserve',
        },
      });

      const doc = await PDFDocument.load(await readFile(outputPath), { updateMetadata: false });
      const images = getPageImageXObjects(doc);
      expect(images).toHaveLength(1);
      const cs = resolveImageColorSpace(doc, images[0] as PDFRawStream);
      expect(cs).toBeInstanceOf(PDFArray);
      const csArray = cs as PDFArray;
      expect(csArray.lookup(0, PDFName).decodeText()).toBe('DeviceN');
      const names = csArray.lookup(1, PDFArray);
      expect(names.size()).toBe(6);
      expect(nameText(names.lookup(4, PDFName))).toBe('PANTONE 185 C');
      expect(nameText(names.lookup(5, PDFName))).toBe('PANTONE 300 C');
      expect(collectNameStrings(doc).has('/DeviceN')).toBe(true);

      expect([...decodeImageSamples(images[0] as PDFRawStream)]).toEqual([
        51, 102, 153, 204, 255, 255,
        204, 153, 102, 51, 128, 0,
      ]);
    });
  });
});

describe('convertSpotRasterToPdfToFile — duotone / monotone', () => {
  const LINEAR_CURVE = [0, 50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950, 1000];

  it('emits a 2-ink DeviceN duotone with tint samples per curve', async () => {
    const duotone = buildDuotoneBlock([
      { name: 'Black', color: { c: 0, m: 0, y: 0, k: 255 }, curve: LINEAR_CURVE },
      { name: 'PANTONE 185 C', color: PANTONE_185_CMYK, curve: Array(13).fill(500) },
    ]);
    const psd = buildPsd({
      width: 2,
      height: 1,
      channels: 1,
      depth: 8,
      colorMode: 8,
      colorModeData: duotone,
      compression: 0,
      imageData: [0, 255],
    });

    await withFixture('duotone', 'psd', psd, async (inputPath) => {
      const outputPath = join(testOutDir, 'duotone.pdf');
      const wrote = await convertSpotRasterToPdfToFile(inputPath, outputPath, { dpi: 72 });
      expect(wrote).toBe(true);

      const doc = await PDFDocument.load(await readFile(outputPath), { updateMetadata: false });
      const images = getPageImageXObjects(doc);
      const cs = resolveImageColorSpace(doc, images[0] as PDFRawStream);
      const csArray = cs as PDFArray;
      expect(csArray.lookup(0, PDFName).decodeText()).toBe('DeviceN');
      const names = csArray.lookup(1, PDFArray);
      expect(names.size()).toBe(2);
      expect(nameText(names.lookup(0, PDFName))).toBe('Black');
      expect(nameText(names.lookup(1, PDFName))).toBe('PANTONE 185 C');
      expect((csArray.lookup(3, PDFStream).dict.get(PDFName.of('FunctionType')) as PDFNumber).asNumber()).toBe(4);
      const attributes = csArray.lookup(4, PDFDict);
      const process = attributes.lookup(PDFName.of('Process'), PDFDict);
      const components = process.lookup(PDFName.of('Components'), PDFArray);
      // ISO 32000-1:2008 Table 72: /Process /Components must list all canonical
      // components of /Process /ColorSpace (/DeviceCMYK) in order, even when
      // /DeviceN /Names only contains a subset such as ['Black', 'PANTONE 185 C'].
      expect([...components.asArray()].map((name) => nameText(name as PDFName))).toEqual([
        'Cyan',
        'Magenta',
        'Yellow',
        'Black',
      ]);
      expect(attributes.has(PDFName.of('Colorants'))).toBe(true);

      // density d = [1.0, 0.0]; Black (linear) → 255,0 ; PANTONE (flat 0.5) → 128,128.
      expect([...decodeImageSamples(images[0] as PDFRawStream)]).toEqual([255, 128, 0, 128]);
      expect(evaluateDuotoneCurve({ points: LINEAR_CURVE.map((v) => v / 1000) }, 1)).toBe(1);
    });
  });

  it('emits a /Separation image for a 1-ink monotone PSD', async () => {
    const duotone = buildDuotoneBlock([
      { name: 'Black', color: { c: 0, m: 0, y: 0, k: 255 }, curve: LINEAR_CURVE },
    ]);
    const psd = buildPsd({
      width: 2,
      height: 1,
      channels: 1,
      depth: 8,
      colorMode: 8,
      colorModeData: duotone,
      compression: 0,
      imageData: [0, 255],
    });

    await withFixture('monotone', 'psd', psd, async (inputPath) => {
      const outputPath = join(testOutDir, 'monotone.pdf');
      const wrote = await convertSpotRasterToPdfToFile(inputPath, outputPath, { dpi: 72 });
      expect(wrote).toBe(true);

      const doc = await PDFDocument.load(await readFile(outputPath), { updateMetadata: false });
      const images = getPageImageXObjects(doc);
      const cs = resolveImageColorSpace(doc, images[0] as PDFRawStream);
      expect(cs).toBeInstanceOf(PDFArray);
      const csArray = cs as PDFArray;
      expect(csArray.lookup(0, PDFName).decodeText()).toBe('Separation');
      expect(nameText(csArray.lookup(1, PDFName))).toBe('Black');
      expect(csArray.lookup(2, PDFName).decodeText()).toBe('DeviceCMYK');

      // single channel: tint = d (linear curve) → [255, 0].
      expect([...decodeImageSamples(images[0] as PDFRawStream)]).toEqual([255, 0]);
    });
  });
});

describe('convertSpotRasterToPdfToFile — alpha / SMask', () => {
  it.each([
    ['pdfx1a', false, 8],
    ['pdfx1a', true, 8],
    ['pdfx4', true, 16],
  ] as const)('emits %s with alpha=%s and %i-bit samples', async (profile, alpha, depth) => {
    const spotComponents = cmykToComponents(PANTONE_185_CMYK);
    const psd = buildPsd({
      width: 2,
      height: 1,
      channels: alpha ? 6 : 5,
      depth: 16,
      colorMode: 4,
      irbBlocks: [
        ...irbBlock(0x0435, displayInfoV2([{ colorSpace: 2, c: spotComponents, opacity: 80, kind: 2 }])),
        ...irbBlock(0x0415, unicodeNames(['PANTONE 185 C'])),
      ],
      compression: 0,
      imageData: [
        65535, 65277, 65535, 65535, 65535, 65535, 65535, 65535,
        ...(alpha ? [0, 32768] : []), 0, 0,
      ].flatMap(be16),
      ...(alpha ? { layerMask: [0, 0, 0, 2, 0xff, 0xff] } : {}),
    });
    const outputPath = join(testOutDir, `spot-${profile}-${alpha}.pdf`);
    expect(await convertSpotRasterToPdfToFile(psd, outputPath, { profile })).toBe(true);
    const doc = await PDFDocument.load(await readFile(outputPath), { updateMetadata: false });
    const image = getPageImageXObjects(doc)[0] as PDFRawStream;
    expect(image.dict.lookup(PDFName.of('BitsPerComponent'), PDFNumber).asNumber()).toBe(depth);
    const mask = image.dict.get(PDFName.of('SMask'));
    const samples = decodeImageSamples(image);
    const pageGroup = doc.getPage(0).node.get(PDFName.of('Group'));
    if (profile === 'pdfx4' && alpha) {
      const group = doc.getPage(0).node.lookup(PDFName.of('Group'), PDFDict);
      expect(group.lookup(PDFName.of('Type'), PDFName).decodeText()).toBe('Group');
      expect(group.lookup(PDFName.of('S'), PDFName).decodeText()).toBe('Transparency');
      expect(group.lookup(PDFName.of('CS'), PDFName).decodeText()).toBe('DeviceCMYK');
    } else {
      expect(pageGroup).toBeUndefined();
    }
    if (profile === 'pdfx1a') {
      expect(mask).toBeUndefined();
      expect([...samples]).toEqual(alpha
        ? [0, 0, 0, 0, 0, 1, 0, 0, 0, 128]
        : [0, 0, 0, 0, 255, 1, 0, 0, 0, 255]);
    } else {
      expect(mask).toBeInstanceOf(PDFRef);
      const maskStream = doc.context.lookup(mask);
      if (!(maskStream instanceof PDFRawStream)) throw new Error('Expected soft mask stream');
      expect([...decodeImageSamples(maskStream)]).toEqual([0, 0, 128, 0]);
      expect([...samples.slice(10, 12)]).toEqual(be16(258));
      expect([...samples.slice(-2)]).toEqual(be16(65535));
    }
  });

  it('flattens associated 16-bit TIFF ink against paper through convertImageToPdf', async () => {
    const spot = cmykToComponents(PANTONE_185_CMYK);
    const tif = buildTiff(true, [
      { tag: 256, type: 4, values: [2] },
      { tag: 257, type: 4, values: [1] },
      { tag: 258, type: 3, values: [16] },
      { tag: 259, type: 3, values: [1] },
      { tag: 262, type: 3, values: [5] },
      { tag: 277, type: 3, values: [6] },
      { tag: 278, type: 4, values: [1] },
      { tag: 284, type: 3, values: [1] },
      { tag: 332, type: 3, values: [1] },
      { tag: 338, type: 3, values: [1, 0] },
      { tag: 34377, type: 7, bytes: irbBlock(0x0435, displayInfoV2([
        { colorSpace: 2, c: [0, 0, 0, 0], opacity: 100, kind: 0 },
        { colorSpace: 2, c: spot, opacity: 80, kind: 2 },
      ])) },
    ], [0, 0, 0, 0, 0, 65535, 32768, 16384, 0, 258, 32768, 32767].flatMap(le16));
    await withFixture('associated', 'tif', tif, async (inputPath) => {
      const outputPath = join(testOutDir, 'associated-pdfx1a.pdf');
      await convertImageToPdf(inputPath, outputPath, 72, {
        pdfx4: {
          outputIntentProfileId: ICC_ID,
          outputIntentIccProfile: ICC_BYTES,
          spotColorPolicy: 'preserve',
          profile: 'pdfx1a',
        },
      });
      const doc = await PDFDocument.load(await readFile(outputPath), { updateMetadata: false });
      const image = getPageImageXObjects(doc)[0] as PDFRawStream;
      expect(image.dict.lookup(PDFName.of('BitsPerComponent'), PDFNumber).asNumber()).toBe(8);
      expect(image.dict.get(PDFName.of('SMask'))).toBeUndefined();
      const samples = decodeImageSamples(image);
      expect([...samples]).toEqual([0, 0, 0, 0, 0, 128, 64, 0, 1, 128]);
    });
  });

  it.each(['rgb', 'lab'] as const)(
    'flattens associated-alpha %s base + spot raster to paper for PDF/X-1a',
    async (mode) => {
      const raster: ParsedSpotRaster = {
        format: 'psd',
        width: 2,
        height: 1,
        dpi: 72,
        bitsPerComponent: 8,
        mode,
        planes: [
          new Uint8Array([0, 128]),
          new Uint8Array([0, 128]),
          new Uint8Array([0, 128]),
          new Uint8Array([0, 128]),
        ],
        spots: [
          {
            spotName: 'PANTONE 185 C',
            alternate: { model: 'cmyk', cmyk: PANTONE_185_CMYK },
            planeIndex: 3,
          },
        ],
        alphaChannels: [
          {
            data: new Uint8Array([0, 128]),
            isTransparency: true,
            associated: true,
          },
        ],
      };
      const outputPath = join(testOutDir, `associated-${mode}-pdfx1a.pdf`);
      expect(
        await emitSpotRasterPdf(raster, outputPath, outputPath, {
          dpi: 72,
          profile: 'pdfx1a',
          pdfx4: {
            outputIntentProfileId: ICC_ID,
            outputIntentIccProfile: ICC_BYTES,
            spotColorPolicy: 'preserve',
            profile: 'pdfx1a',
            assumeSrgbForUntaggedRgb: mode === 'rgb',
          },
        }),
      ).toBe(true);
      const doc = await PDFDocument.load(await readFile(outputPath), {
        updateMetadata: false,
      });
      const image = getPageImageXObjects(doc)[0] as PDFRawStream;
      expect(image.dict.get(PDFName.of('SMask'))).toBeUndefined();
      expect(image.dict.lookup(PDFName.of('BitsPerComponent'), PDFNumber).asNumber()).toBe(8);
      expect([...decodeImageSamples(image)]).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0, 128]);
    },
  );

  it('separates a transparency alpha into a grayscale /SMask XObject', async () => {
    const spotComponents = cmykToComponents(PANTONE_185_CMYK);
    const irb = [
      ...irbBlock(0x0435, displayInfoV2([{ colorSpace: 2, c: spotComponents, opacity: 80, kind: 2 }])),
      ...irbBlock(0x0415, unicodeNames(['PANTONE 185 C'])),
    ];
    const psd = buildPsd({
      width: 2,
      height: 1,
      channels: 6,
      depth: 8,
      colorMode: 4,
      irbBlocks: irb,
      compression: 0,
      // planes: C, M, Y, K, transparency (straight), spot (inverted).
      imageData: [204, 51, 153, 102, 102, 153, 51, 204, 200, 100, 0, 255],
      layerMask: [0, 0, 0, 2, 0xff, 0xff],
    });

    await withFixture('cmyk-spot-alpha', 'psd', psd, async (inputPath) => {
      const outputPath = join(testOutDir, 'cmyk-spot-alpha.pdf');
      const wrote = await convertSpotRasterToPdfToFile(inputPath, outputPath, { dpi: 72 });
      expect(wrote).toBe(true);

      const doc = await PDFDocument.load(await readFile(outputPath), { updateMetadata: false });
      const group = doc.getPage(0).node.lookup(PDFName.of('Group'), PDFDict);
      expect(group.lookup(PDFName.of('Type'), PDFName).decodeText()).toBe('Group');
      expect(group.lookup(PDFName.of('S'), PDFName).decodeText()).toBe('Transparency');
      expect(group.lookup(PDFName.of('CS'), PDFName).decodeText()).toBe('DeviceCMYK');
      const images = getPageImageXObjects(doc);
      expect(images).toHaveLength(1);
      const image = images[0] as PDFRawStream;
      const smask = image.dict.get(PDFName.of('SMask'));
      expect(smask).toBeInstanceOf(PDFRef);
      const smaskStream = doc.context.lookup(smask as PDFRef);
      expect(smaskStream).toBeInstanceOf(PDFRawStream);
      const smaskRaw = smaskStream as PDFRawStream;
      expect(smaskRaw.dict.get(PDFName.of('Subtype'))?.toString()).toBe('/Image');
      expect((smaskRaw.dict.get(PDFName.of('ColorSpace')) as PDFName).decodeText()).toBe('DeviceGray');
      expect([...decodeImageSamples(smaskRaw)]).toEqual([200, 100]);
    });
  });
});

describe('convertSpotRasterToPdfToFile — Lab alternates', () => {
  const LAB_SPOT_IRB = (): Bytes => {
    const labComponents: [number, number, number, number] = [5000, 2000, 62536, 0];
    return [
      ...irbBlock(0x0435, displayInfoV2([{ colorSpace: 7, c: labComponents, opacity: 100, kind: 2 }])),
      ...irbBlock(0x0415, unicodeNames(['LabSpot'])),
    ];
  };

  const buildLabSpotPsd = (): Uint8Array =>
    buildPsd({
      width: 1,
      height: 1,
      channels: 5,
      depth: 8,
      colorMode: 4,
      irbBlocks: LAB_SPOT_IRB(),
      compression: 0,
      imageData: [0, 0, 0, 0, 0],
    });

  it('keeps the Lab alternate in Colorants for PDF/X-4 while resolving CMYK via ICC', async () => {
    const psd = buildLabSpotPsd();
    await withFixture('lab-spot-x4', 'psd', psd, async (inputPath) => {
      const outputPath = join(testOutDir, 'lab-spot-x4.pdf');
      const wrote = await convertSpotRasterToPdfToFile(inputPath, outputPath, {
        dpi: 72,
        pdfx4: {
          outputIntentProfileId: ICC_ID,
          outputIntentIccProfile: ICC_BYTES,
          spotColorPolicy: 'preserve',
          profile: 'pdfx4',
        },
      });
      expect(wrote).toBe(true);

      const doc = await PDFDocument.load(await readFile(outputPath), { updateMetadata: false });
      const images = getPageImageXObjects(doc);
      const cs = resolveImageColorSpace(doc, images[0] as PDFRawStream) as PDFArray;
      const attributes = cs.lookup(4, PDFDict);
      const colorants = attributes.lookup(PDFName.of('Colorants'), PDFDict);
      const sepRef = colorants.get(PDFName.of(encodePdfSpotName('LabSpot')));
      expect(sepRef).toBeInstanceOf(PDFRef);
      const sepArray = doc.context.lookup(sepRef as PDFRef, PDFArray);
      // Alternate space is Lab (not forced to DeviceCMYK) for PDF/X-4.
      expect(sepArray.lookup(2, PDFArray).lookup(0, PDFName).decodeText()).toBe('Lab');
    });
  });

  it('replaces the Lab alternate with DeviceCMYK for PDF/X-1a', async () => {
    const psd = buildLabSpotPsd();
    await withFixture('lab-spot-x1a', 'psd', psd, async (inputPath) => {
      const outputPath = join(testOutDir, 'lab-spot-x1a.pdf');
      const wrote = await convertSpotRasterToPdfToFile(inputPath, outputPath, {
        dpi: 72,
        pdfx4: {
          outputIntentProfileId: ICC_ID,
          outputIntentIccProfile: ICC_BYTES,
          spotColorPolicy: 'preserve',
          profile: 'pdfx1a',
        },
      });
      expect(wrote).toBe(true);

      const doc = await PDFDocument.load(await readFile(outputPath), { updateMetadata: false });
      expect(collectNameStrings(doc).has('/Lab')).toBe(false);
      const images = getPageImageXObjects(doc);
      const cs = resolveImageColorSpace(doc, images[0] as PDFRawStream) as PDFArray;
      const attributes = cs.lookup(4, PDFDict);
      const colorants = attributes.lookup(PDFName.of('Colorants'), PDFDict);
      const sepRef = colorants.get(PDFName.of(encodePdfSpotName('LabSpot')));
      const sepArray = doc.context.lookup(sepRef as PDFRef, PDFArray);
      expect(sepArray.lookup(2, PDFName).decodeText()).toBe('DeviceCMYK');
    });
  });

  it('throws when a Lab alternate has no OutputIntent ICC profile', async () => {
    const psd = buildLabSpotPsd();
    await withFixture('lab-spot-noicc', 'psd', psd, async (inputPath) => {
      await expect(
        convertSpotRasterToPdfToFile(inputPath, join(testOutDir, 'lab-noicc.pdf'), { dpi: 72 }),
      ).rejects.toThrow(/OutputIntent ICC profile/);
    });
  });
});

describe('convertSpotRasterToPdfToFile — RGB/Lab base PSD with spots', () => {
  const rgbLabIrb = (iccProfile?: Uint8Array): Bytes => {
    const spotComponents = cmykToComponents(PANTONE_185_CMYK);
    return [
      ...(iccProfile !== undefined ? irbBlock(0x040f, Array.from(iccProfile)) : []),
      ...irbBlock(0x0435, displayInfoV2([{ colorSpace: 2, c: spotComponents, opacity: 100, kind: 2 }])),
      ...irbBlock(0x0415, unicodeNames(['PANTONE 185 C'])),
    ];
  };

  it('converts untagged RGB + spot PSD into a native 5-channel DeviceN image with explicit sRGB opt-in', async () => {
    const psd = buildPsd({
      width: 1,
      height: 1,
      channels: 4,
      depth: 8,
      colorMode: 3,
      irbBlocks: rgbLabIrb(),
      compression: 0,
      imageData: [255, 0, 0, 0],
    });
    const outputPath = join(testOutDir, 'rgb-spot.pdf');
    const wrote = await convertSpotRasterToPdfToFile(psd, outputPath, {
      dpi: 72,
      pdfx4: {
        outputIntentProfileId: ICC_ID,
        outputIntentIccProfile: ICC_BYTES,
        spotColorPolicy: 'preserve',
        profile: 'pdfx4',
        assumeSrgbForUntaggedRgb: true,
      },
    });
    expect(wrote).toBe(true);
    const doc = await PDFDocument.load(await readFile(outputPath), { updateMetadata: false });
    const images = getPageImageXObjects(doc);
    expect(images).toHaveLength(1);
    const image = images[0] as PDFRawStream;
    const cs = resolveImageColorSpace(doc, image) as PDFArray;
    const names = cs.lookup(1, PDFArray).asArray().map((n) => nameText(n as PDFName));
    expect(names).toEqual(['Cyan', 'Magenta', 'Yellow', 'Black', 'PANTONE 185 C']);
    const samples = decodeImageSamples(image);
    expect(samples.length).toBe(5);
    expect(samples[4]).toBe(255);
    expect(samples[1] as number).toBeGreaterThan(100);
    expect(samples[2] as number).toBeGreaterThan(100);
  });

  it('uses embedded PSD IRB 0x040F ICC for RGB base conversion without assumeSrgbForUntaggedRgb', async () => {
    const psd = buildPsd({
      width: 1,
      height: 1,
      channels: 4,
      depth: 8,
      colorMode: 3,
      irbBlocks: rgbLabIrb(getStandardSrgbIccProfile()),
      compression: 0,
      imageData: [255, 0, 0, 0],
    });
    const outputPath = join(testOutDir, 'rgb-spot-embedded-icc.pdf');
    const wrote = await convertSpotRasterToPdfToFile(psd, outputPath, {
      dpi: 72,
      pdfx4: {
        outputIntentProfileId: ICC_ID,
        outputIntentIccProfile: ICC_BYTES,
        spotColorPolicy: 'preserve',
        profile: 'pdfx4',
      },
    });
    expect(wrote).toBe(true);
    const doc = await PDFDocument.load(await readFile(outputPath), { updateMetadata: false });
    const image = getPageImageXObjects(doc)[0] as PDFRawStream;
    const cs = resolveImageColorSpace(doc, image) as PDFArray;
    const names = cs.lookup(1, PDFArray).asArray().map((n) => nameText(n as PDFName));
    expect(names).toEqual(['Cyan', 'Magenta', 'Yellow', 'Black', 'PANTONE 185 C']);
    const samples = decodeImageSamples(image);
    expect(samples.length).toBe(5);
    expect(samples[4]).toBe(255);
    expect(samples[1] as number).toBeGreaterThan(100);
    expect(samples[2] as number).toBeGreaterThan(100);
  });

  it('fails closed for untagged RGB + spot PSD with OutputIntent but without assumeSrgbForUntaggedRgb', async () => {
    const psd = buildPsd({
      width: 1,
      height: 1,
      channels: 4,
      depth: 8,
      colorMode: 3,
      irbBlocks: rgbLabIrb(),
      compression: 0,
      imageData: [255, 0, 0, 0],
    });
    await expect(
      convertSpotRasterToPdfToFile(psd, join(testOutDir, 'rgb-spot-untagged.pdf'), {
        dpi: 72,
        pdfx4: {
          outputIntentProfileId: ICC_ID,
          outputIntentIccProfile: ICC_BYTES,
          spotColorPolicy: 'preserve',
          profile: 'pdfx4',
        },
      }),
    ).rejects.toThrow(
      'Untagged RGB PSD/TIFF with spot channels has no embedded ICC profile; embed an RGB ICC profile or explicitly enable assumeSrgbForUntaggedRgb (ISO 15930-7:2010 / ISO 15930-1:2001)',
    );
  });

  it('converts Lab + spot PSD into a native 5-channel DeviceN image via ICC', async () => {
    const psd = buildPsd({
      width: 1,
      height: 1,
      channels: 4,
      depth: 8,
      colorMode: 9,
      irbBlocks: rgbLabIrb(),
      compression: 0,
      imageData: [128, 128, 128, 0],
    });
    const outputPath = join(testOutDir, 'lab-base-spot.pdf');
    const wrote = await convertSpotRasterToPdfToFile(psd, outputPath, {
      dpi: 72,
      pdfx4: {
        outputIntentProfileId: ICC_ID,
        outputIntentIccProfile: ICC_BYTES,
        spotColorPolicy: 'preserve',
        profile: 'pdfx4',
      },
    });
    expect(wrote).toBe(true);
    const doc = await PDFDocument.load(await readFile(outputPath), { updateMetadata: false });
    const image = getPageImageXObjects(doc)[0] as PDFRawStream;
    const cs = resolveImageColorSpace(doc, image) as PDFArray;
    const names = cs.lookup(1, PDFArray).asArray().map((n) => nameText(n as PDFName));
    expect(names).toEqual(['Cyan', 'Magenta', 'Yellow', 'Black', 'PANTONE 185 C']);
    const samples = decodeImageSamples(image);
    expect(samples.length).toBe(5);
    expect(samples[4]).toBe(255);
  });

  it('preserves true 16-bit Lab base gradation in native 16-bit DeviceN embedding', async () => {
    const spotComponents = cmykToComponents(PANTONE_185_CMYK);
    const irb = [
      ...irbBlock(0x0435, displayInfoV2([{ colorSpace: 2, c: spotComponents, opacity: 100, kind: 2 }])),
      ...irbBlock(0x0415, unicodeNames(['PANTONE 185 C'])),
    ];
    const psd = buildPsd({
      width: 2,
      height: 1,
      channels: 4,
      depth: 16,
      colorMode: 9,
      irbBlocks: irb,
      compression: 0,
      imageData: [
        ...be16(30000), ...be16(30001),
        ...be16(32768), ...be16(32770),
        ...be16(32768), ...be16(32766),
        ...be16(0), ...be16(65535),
      ],
    });
    const outputPath = join(testOutDir, 'lab-base-spot-16bit.pdf');
    const wrote = await convertSpotRasterToPdfToFile(psd, outputPath, {
      pdfx4: {
        outputIntentProfileId: ICC_ID,
        outputIntentIccProfile: ICC_BYTES,
        spotColorPolicy: 'preserve',
        profile: 'pdfx4',
      },
    });
    expect(wrote).toBe(true);
    const doc = await PDFDocument.load(await readFile(outputPath), { updateMetadata: false });
    const image = getPageImageXObjects(doc)[0] as PDFRawStream;
    expect((image.dict.lookup(PDFName.of('BitsPerComponent')) as PDFNumber).asNumber()).toBe(16);
    const cs = resolveImageColorSpace(doc, image) as PDFArray;
    expect(cs.lookup(1, PDFArray).size()).toBe(5);
    const samples = decodeImageSamples(image);
    expect(samples.length).toBe(2 * 5 * 2);
    const values: number[] = [];
    for (let offset = 0; offset < samples.length; offset += 2) {
      values.push(samples.readUInt16BE(offset));
    }
    expect(values[4]).toBe(65535);
    expect(values[9]).toBe(0);
    const cmykValues = values.filter((_, index) => index % 5 !== 4);
    expect(cmykValues.some((value) => value % 257 !== 0)).toBe(true);
  });

  it('uses PSD IRB 0x03ED 300 DPI for Uint8Array buffer input without options.dpi', async () => {
    const spotComponents = cmykToComponents(PANTONE_185_CMYK);
    const irb = [
      ...irbBlock(0x03ed, resolutionInfoBlock(300)),
      ...irbBlock(0x0435, displayInfoV2([{ colorSpace: 2, c: spotComponents, opacity: 100, kind: 2 }])),
      ...irbBlock(0x0415, unicodeNames(['PANTONE 185 C'])),
    ];
    const width = 10;
    const height = 5;
    const psd = buildPsd({
      width,
      height,
      channels: 5,
      depth: 8,
      colorMode: 4,
      irbBlocks: irb,
      compression: 0,
      imageData: new Array(width * height * 5).fill(0),
    });
    const outputPath = join(testOutDir, 'dpi-300-buffer.pdf');
    const wrote = await convertSpotRasterToPdfToFile(psd, outputPath, {
      pdfx4: {
        outputIntentProfileId: ICC_ID,
        outputIntentIccProfile: ICC_BYTES,
        spotColorPolicy: 'preserve',
        profile: 'pdfx4',
      },
    });
    expect(wrote).toBe(true);
    const doc = await PDFDocument.load(await readFile(outputPath), { updateMetadata: false });
    const size = doc.getPage(0).getSize();
    expect(size.width).toBeCloseTo((width / 300) * 72, 5);
    expect(size.height).toBeCloseTo((height / 300) * 72, 5);
  });

  it('throws for RGB/Lab base PSD without an OutputIntent ICC profile', async () => {
    const psd = buildPsd({
      width: 1,
      height: 1,
      channels: 4,
      depth: 8,
      colorMode: 3,
      irbBlocks: rgbLabIrb(),
      compression: 0,
      imageData: [255, 0, 0, 0],
    });
    await expect(
      convertSpotRasterToPdfToFile(psd, join(testOutDir, 'rgb-spot-noicc.pdf'), { dpi: 72 }),
    ).rejects.toThrow(/OutputIntent ICC profile/);
  });
});

describe('emitSpotRasterPdf — 1-bit MSB-first packing', () => {
  it('packs a 1-bit two-ink duotone with padded row bytes', async () => {
    const outputPath = join(testOutDir, 'duotone-1bit.pdf');
    const tone = Uint8Array.from(new Array(10).fill(1));
    const wrote = await emitSpotRasterPdf(
      {
        format: 'psd',
        width: 10,
        height: 1,
        dpi: 72,
        bitsPerComponent: 1,
        mode: 'duotone',
        planes: [tone],
        spots: [],
        duotone: {
          inks: [
            {
              spotName: 'InkA',
              alternate: { model: 'cmyk', cmyk: PANTONE_185_CMYK },
              curve: { points: new Array(13).fill(0) },
            },
            {
              spotName: 'InkB',
              alternate: { model: 'cmyk', cmyk: PANTONE_300_CMYK },
              curve: { points: new Array(13).fill(1) },
            },
          ],
        },
        alphaChannels: [],
      },
      'duotone-1bit.psd',
      outputPath,
      { dpi: 72, profile: 'pdfx4' },
    );
    expect(wrote).toBe(true);
    const doc = await PDFDocument.load(await readFile(outputPath), { updateMetadata: false });
    const image = getPageImageXObjects(doc)[0] as PDFRawStream;
    expect((image.dict.lookup(PDFName.of('BitsPerComponent')) as PDFNumber).asNumber()).toBe(1);
    // Per pixel bits are [InkA=0, InkB=1]; 10 pixels = 20 bits = 2 bytes 0x55 + padded 0x50.
    expect([...decodeImageSamples(image)]).toEqual([0x55, 0x55, 0x50]);
  });

  it('packs a 1-bit SMask row MSB-first with zero padding', async () => {
    const outputPath = join(testOutDir, 'cmyk-spot-1bit-smask.pdf');
    const width = 10;
    const zeros = new Uint8Array(width);
    const wrote = await emitSpotRasterPdf(
      {
        format: 'psd',
        width,
        height: 1,
        dpi: 72,
        bitsPerComponent: 1,
        mode: 'cmyk',
        planes: [zeros, zeros, zeros, zeros, Uint8Array.from(new Array(width).fill(1))],
        spots: [{
          spotName: 'Spot1',
          alternate: { model: 'cmyk', cmyk: PANTONE_185_CMYK },
          planeIndex: 4,
        }],
        alphaChannels: [{
          data: Uint8Array.from([1, 0, 1, 0, 1, 0, 1, 0, 1, 0]),
          isTransparency: true,
        }],
      },
      'cmyk-1bit.psd',
      outputPath,
      { dpi: 72, profile: 'pdfx4' },
    );
    expect(wrote).toBe(true);
    const doc = await PDFDocument.load(await readFile(outputPath), { updateMetadata: false });
    const image = getPageImageXObjects(doc)[0] as PDFRawStream;
    expect((image.dict.lookup(PDFName.of('BitsPerComponent')) as PDFNumber).asNumber()).toBe(1);
    const smaskRef = image.dict.get(PDFName.of('SMask')) as PDFRef;
    const smask = doc.context.lookup(smaskRef) as PDFRawStream;
    expect((smask.dict.lookup(PDFName.of('BitsPerComponent')) as PDFNumber).asNumber()).toBe(1);
    expect([...decodeImageSamples(smask)]).toEqual([0xaa, 0x80]);
    // Main image has 5 channels × 10 pixels = 50 bits -> 7 padded bytes.
    expect(decodeImageSamples(image).length).toBe(7);
  });
});

describe('convertSpotRasterToPdfToFile — legacy fallback', () => {
  it('returns false for a grayscale non-duotone PSD', async () => {
    const psd = buildPsd({ width: 1, height: 1, channels: 1, depth: 8, colorMode: 1, compression: 0, imageData: [128] });
    await withFixture('gray', 'psd', psd, async (inputPath) => {
      await expect(
        convertSpotRasterToPdfToFile(inputPath, join(testOutDir, 'gray.pdf'), { dpi: 72 }),
      ).resolves.toBe(false);
    });
  });

  it('returns false for a CMYK PSD without spot channels', async () => {
    const psd = buildPsd({ width: 1, height: 1, channels: 4, depth: 8, colorMode: 4, compression: 0, imageData: [0, 0, 0, 0] });
    await withFixture('cmyk-nospot', 'psd', psd, async (inputPath) => {
      await expect(
        convertSpotRasterToPdfToFile(inputPath, join(testOutDir, 'cmyk-nospot.pdf'), { dpi: 72 }),
      ).resolves.toBe(false);
    });
  });

  it('emits %PDF-1.3 header for pdfx1a and %PDF-1.6 header for pdfx4 (P35-T16)', async () => {
    const linear13 = Array.from({ length: 13 }, (_, i) => Math.round((i / 12) * 1000));
    const duotone = buildDuotoneBlock([
      { name: 'Black', color: { c: 0, m: 0, y: 0, k: 255 }, curve: linear13 },
    ]);
    const psd = buildPsd({
      width: 2,
      height: 1,
      channels: 1,
      depth: 8,
      colorMode: 8,
      colorModeData: duotone,
      compression: 0,
      imageData: [0, 255],
    });
    await withFixture('ver', 'psd', psd, async (inputPath) => {
      const out1a = join(testOutDir, 'ver-1a.pdf');
      const out4 = join(testOutDir, 'ver-4.pdf');
      expect(await convertSpotRasterToPdfToFile(inputPath, out1a, { profile: 'pdfx1a' })).toBe(true);
      expect(await convertSpotRasterToPdfToFile(inputPath, out4, { profile: 'pdfx4' })).toBe(true);

      const bytes1a = await readFile(out1a);
      const bytes4 = await readFile(out4);
      expect(bytes1a.subarray(0, 8).toString('latin1')).toBe('%PDF-1.3');
      expect(bytes4.subarray(0, 8).toString('latin1')).toBe('%PDF-1.6');
      await expect(PDFDocument.load(bytes1a, { updateMetadata: false })).resolves.toBeDefined();
      await expect(PDFDocument.load(bytes4, { updateMetadata: false })).resolves.toBeDefined();
    });
  });

  it('forwards pdfx4.srgbIccProfile bytes for untagged RGB + spot PSD when assumeSrgbForUntaggedRgb is true (P38-T10)', async () => {
    const customRgbProfile = new Uint8Array(getStandardSrgbIccProfile());
    const spotIrb = [
      ...irbBlock(0x0435, displayInfoV2([{ colorSpace: 2, c: cmykToComponents(PANTONE_185_CMYK), opacity: 100, kind: 2 }])),
      ...irbBlock(0x0415, unicodeNames(['PANTONE 185 C'])),
    ];
    const psd = buildPsd({
      width: 1,
      height: 1,
      channels: 4,
      depth: 8,
      colorMode: 3,
      irbBlocks: spotIrb,
      compression: 0,
      imageData: [255, 0, 0, 0],
    });
    const spy = vi.spyOn(iccTransform, 'transformRgbPlanesToCmykWithIcc').mockResolvedValue({
      c: new Uint8Array([0]),
      m: new Uint8Array([255]),
      y: new Uint8Array([255]),
      k: new Uint8Array([0]),
    });
    try {
      const wrote = await convertSpotRasterToPdfToFile(psd, join(testOutDir, 'rgb-custom-srgb.pdf'), {
        dpi: 72,
        pdfx4: {
          outputIntentProfileId: ICC_ID,
          outputIntentIccProfile: ICC_BYTES,
          spotColorPolicy: 'preserve',
          profile: 'pdfx4',
          assumeSrgbForUntaggedRgb: true,
          srgbIccProfile: customRgbProfile,
        },
      });
      expect(wrote).toBe(true);
      expect(spy).toHaveBeenCalledTimes(1);
      const passedOpts = spy.mock.calls[0]?.[4] as { sourceIccProfile?: Uint8Array } | undefined;
      expect(passedOpts?.sourceIccProfile).toBe(customRgbProfile);
    } finally {
      spy.mockRestore();
    }
  });
});
