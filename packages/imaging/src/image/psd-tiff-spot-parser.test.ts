import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { srgbToLabD50 } from '../color/index.js';
import { getStandardSrgbIccProfile } from '../icc/index.js';
import {
  evaluateDuotoneCurve,
  isSpotRasterExtension,
  parsePsdSpotRaster,
  parsePsdSpotRasterBytes,
  parseSpotRaster,
  parseTiffSpotRaster,
  readSpotRasterMetadata,
  UnsupportedSpotColorSpaceError,
} from './psd-tiff-spot-parser.js';

/* ------------------------------------------------------------------ */
/* Byte-encoding helpers                                                */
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
  const dir = await mkdtemp(join(tmpdir(), 'psd-tiff-'));
  const p = join(dir, `${name}.${ext}`);
  try {
    await writeFile(p, bytes);
    await fn(p);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
};

/* ------------------------------------------------------------------ */
/* PSD fixture builders                                                 */
/* ------------------------------------------------------------------ */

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

const displayInfoV1 = (
  records: Array<{ colorSpace: number; c: [number, number, number, number]; opacity: number; kind: number }>,
): Bytes => {
  const out: Bytes = [];
  for (const rec of records) {
    out.push(
      ...be16(rec.colorSpace),
      ...be16(rec.c[0]),
      ...be16(rec.c[1]),
      ...be16(rec.c[2]),
      ...be16(rec.c[3]),
      ...be16(rec.opacity),
      rec.kind,
      0,
    );
  }
  return out;
};

const resolutionInfoBlock = (dpi: number): Bytes => [
  ...be32(Math.round(dpi * 65536)),
  ...be16(1), ...be16(1),
  ...be32(Math.round(dpi * 65536)),
  ...be16(1), ...be16(1),
];

const alternateDuotoneColorsIrb = (
  labs: Array<{ l: number; a: number; b: number }>,
  colors: Array<{ colorSpace: number; c: [number, number, number, number] }> = [],
): Bytes => {
  const out: Bytes = [...be16(1), ...be16(colors.length)];
  for (const color of colors) {
    out.push(
      ...be16(color.colorSpace),
      ...be16(color.c[0]),
      ...be16(color.c[1]),
      ...be16(color.c[2]),
      ...be16(color.c[3]),
    );
  }
  out.push(...be16(labs.length));
  for (const lab of labs) {
    out.push(lab.l & 0xff, lab.a & 0xff, lab.b & 0xff);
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
 * Build a complete PSD/PSB file.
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
  inks: Array<{
    name: string;
    color: { c: number; m: number; y: number; k: number };
    rgb?: { r: number; g: number; b: number };
    curve: number[];
  }>,
): Bytes => {
  const out: Bytes = [...be16(1), ...be16(inks.length)];
  for (let i = 0; i < 4; i += 1) {
    const ink = inks[i];
    if (ink !== undefined) {
      if (ink.rgb !== undefined) {
        out.push(
          ...be16(0),
          ...be16(Math.round((ink.rgb.r / 255) * 65535)),
          ...be16(Math.round((ink.rgb.g / 255) * 65535)),
          ...be16(Math.round((ink.rgb.b / 255) * 65535)),
          0, 0,
        );
      } else {
        const comps = cmykToComponents(ink.color);
        out.push(...be16(2), ...be16(comps[0]), ...be16(comps[1]), ...be16(comps[2]), ...be16(comps[3]));
      }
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

/* ------------------------------------------------------------------ */
/* TIFF fixture builder                                                 */
/* ------------------------------------------------------------------ */

type TiffEntrySpec = {
  tag: number;
  type: number;
  values?: number[];
  ascii?: string;
  bytes?: Bytes;
};

const tiffTypeSize = (type: number): number => {
  switch (type) {
    case 1: case 2: case 6: case 7: return 1;
    case 3: case 8: return 2;
    case 4: case 9: case 11: case 13: return 4;
    case 5: case 10: case 12: return 8;
    default: return 1;
  }
};

/**
 * Build a single-strip classic TIFF. StripOffsets (273) and StripByteCounts
 * (279) are appended automatically.
 *
 * @param littleEndian - Whether to emit little-endian ("II") TIFF.
 * @param entries - IFD entries excluding strip offset/byte-count tags.
 * @param stripData - The (possibly compressed) strip bytes.
 * @returns The assembled TIFF file.
 */
const buildTiff = (
  littleEndian: boolean,
  entries: TiffEntrySpec[],
  stripData: Bytes,
  overrides?: { stripByteCounts?: number[]; stripChunks?: Bytes[] },
): Uint8Array => {
  const u16 = littleEndian ? le16 : be16;
  const u32 = littleEndian ? le32 : be32;
  const ifdOffset = 8;
  const stripChunks = overrides?.stripChunks ?? [stripData];
  const stripPayload = stripChunks.flat();
  const byteCounts = overrides?.stripByteCounts ?? stripChunks.map((chunk) => chunk.length);
  const allEntries: TiffEntrySpec[] = [
    ...entries,
    { tag: 273, type: 4, values: stripChunks.map(() => 0) },
    { tag: 279, type: 4, values: byteCounts },
  ];
  const count = allEntries.length;
  const ifdSize = 2 + count * 12 + 4;

  // Resolve entries and compute out-of-line area size.
  const resolved: Array<{ tag: number; type: number; count: number; raw: Bytes; total: number }> = [];
  let outOfLineSize = 0;
  for (const e of allEntries) {
    const sz = tiffTypeSize(e.type);
    let countVal: number;
    let raw: Bytes;
    if (e.type === 2) {
      raw = [...ascii(e.ascii ?? ''), 0];
      countVal = raw.length;
    } else if (e.type === 1 || e.type === 7 || e.type === 11 || e.type === 12) {
      raw = e.bytes ?? [];
      countVal = raw.length / sz;
    } else if (e.type === 5 || e.type === 10) {
      const vals = e.values ?? [];
      raw = [];
      for (let i = 0; i + 1 < vals.length; i += 2) {
        raw.push(...u32(vals[i] as number), ...u32(vals[i + 1] as number));
      }
      countVal = Math.floor(vals.length / 2);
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
  const offsets: number[] = [];
  let cursor = stripOffset;
  for (const chunk of stripChunks) {
    offsets.push(cursor);
    cursor += chunk.length;
  }
  for (const r of resolved) {
    if (r.tag === 273) {
      r.raw = offsets.flatMap((off) => u32(off));
    }
  }

  // Emit IFD + out-of-line data.
  const ifd: Bytes = [...u16(count)];
  const outOfLine: Bytes = [];
  for (const r of resolved) {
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
    ...stripPayload,
  ]);
};

/* ------------------------------------------------------------------ */
/* PackBits encoder (row-wise, per TIFF spec)                           */
/* ------------------------------------------------------------------ */

const packBitsEncode = (data: Uint8Array): Bytes => {
  const out: Bytes = [];
  let i = 0;
  while (i < data.length) {
    let run = 1;
    while (i + run < data.length && data[i + run] === data[i] && run < 128) run += 1;
    if (run >= 3) {
      out.push(257 - run, data[i] as number);
      i += run;
    } else {
      let lit = 0;
      while (i + lit < data.length && lit < 128) {
        if (
          i + lit + 2 < data.length &&
          data[i + lit] === data[i + lit + 1] &&
          data[i + lit] === data[i + lit + 2]
        ) {
          break;
        }
        lit += 1;
      }
      out.push(lit - 1);
      for (let k = 0; k < lit; k += 1) out.push(data[i + k] as number);
      i += lit;
    }
  }
  return out;
};

const packBitsEncodeRows = (data: Uint8Array, rowBytes: number): Bytes => {
  const out: Bytes = [];
  for (let off = 0; off < data.length; off += rowBytes) {
    out.push(...packBitsEncode(data.slice(off, off + rowBytes)));
  }
  return out;
};

const lzwEncodeTiff = (input: Uint8Array): { bytes: Bytes; maxNextCode: number } => {
  const out: Bytes = [];
  let bitBuffer = 0;
  let bitCount = 0;
  const writeCode = (code: number, width: number): void => {
    for (let bit = width - 1; bit >= 0; bit -= 1) {
      bitBuffer = (bitBuffer << 1) | ((code >> bit) & 1);
      bitCount += 1;
      if (bitCount === 8) {
        out.push(bitBuffer);
        bitBuffer = 0;
        bitCount = 0;
      }
    }
  };
  const makeDict = (): Map<string, number> => {
    const dict = new Map<string, number>();
    for (let i = 0; i < 256; i += 1) dict.set(String(i), i);
    return dict;
  };
  let dict = makeDict();
  let width = 9;
  let nextCode = 258;
  let maxNextCode = nextCode;
  writeCode(256, width);
  let current: number[] = [input[0] as number];
  for (let i = 1; i < input.length; i += 1) {
    const next = input[i] as number;
    const candidate = [...current, next];
    const candidateKey = candidate.join(',');
    if (dict.has(candidateKey)) {
      current = candidate;
      continue;
    }
    writeCode(dict.get(current.join(',')) as number, width);
    dict.set(candidateKey, nextCode);
    nextCode += 1;
    if (nextCode > maxNextCode) maxNextCode = nextCode;
    if (nextCode > (1 << width) - 1 && width < 12) width += 1;
    if (nextCode >= 4096) {
      writeCode(256, width);
      dict = makeDict();
      width = 9;
      nextCode = 258;
    }
    current = [next];
  }
  writeCode(dict.get(current.join(',')) as number, width);
  writeCode(257, width);
  if (bitCount > 0) out.push(bitBuffer << (8 - bitCount));
  return { bytes: out, maxNextCode };
};

/* ------------------------------------------------------------------ */
/* Shared spot test constants                                          */
/* ------------------------------------------------------------------ */

const PANTONE_185_CMYK = { c: 0, m: 200, y: 200, k: 0 };
const PANTONE_300_CMYK = { c: 200, m: 100, y: 0, k: 0 };

describe('evaluateDuotoneCurve', () => {
  it('interpolates a fully-defined linear curve', () => {
    const curve = { points: [0, 0.05, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 0.95, 1] };
    expect(evaluateDuotoneCurve(curve, 0)).toBe(0);
    expect(evaluateDuotoneCurve(curve, 0.5)).toBe(0.5);
    expect(evaluateDuotoneCurve(curve, 0.25)).toBeCloseTo(0.25, 5);
    expect(evaluateDuotoneCurve(curve, 1)).toBe(1);
  });

  it('skips null points and interpolates between defined neighbours', () => {
    const curve = { points: [0, null, 0.2, 0.4, null, 0.8, 1, 1, 1, 1, 1, 1, 1] };
    expect(evaluateDuotoneCurve(curve, 0.05)).toBeCloseTo(0.1, 5);
    expect(evaluateDuotoneCurve(curve, 0.3)).toBeCloseTo(0.6, 5);
  });

  it('clamps out-of-range densities to the endpoint values', () => {
    const curve = { points: [0.2, 0.3, 0.5, 0.6, 0.7, 0.8, 0.9, 0.95, 1, 1, 1, 1, 1] };
    expect(evaluateDuotoneCurve(curve, -1)).toBe(0.2);
    expect(evaluateDuotoneCurve(curve, 2)).toBe(1);
  });
});

describe('isSpotRasterExtension', () => {
  it('recognises psd/psb/tif/tiff and rejects others', () => {
    expect(isSpotRasterExtension('a.psd')).toBe(true);
    expect(isSpotRasterExtension('a.PSB')).toBe(true);
    expect(isSpotRasterExtension('a.tif')).toBe(true);
    expect(isSpotRasterExtension('a.tiff')).toBe(true);
    expect(isSpotRasterExtension('a.eps')).toBe(false);
    expect(isSpotRasterExtension('a.pdf')).toBe(false);
  });
});

describe('parsePsdSpotRaster', () => {
  it('parses a CMYK + 1 spot PSD (raw) with correct polarity', async () => {
    const spotComponents = cmykToComponents(PANTONE_185_CMYK);
    const irb = [
      ...irbBlock(0x0435, displayInfoV2([{ colorSpace: 2, c: spotComponents, opacity: 80, kind: 2 }])),
      ...irbBlock(0x0415, unicodeNames(['PANTONE 185 C'])),
    ];
    // 2x1, 5 channels, 8-bit, raw. CMYK raw is inverted; spot raw is inverted.
    const imageData = [
      204, 51, 153, 102, 102, 153, 51, 204, 0, 255,
    ];
    const psd = buildPsd({
      width: 2,
      height: 1,
      channels: 5,
      depth: 8,
      colorMode: 4,
      irbBlocks: irb,
      compression: 0,
      imageData,
    });

    await withFixture('cmyk-spot', 'psd', psd, async (p) => {
      const raster = await parsePsdSpotRaster(p);
      expect(raster.format).toBe('psd');
      expect(raster.width).toBe(2);
      expect(raster.height).toBe(1);
      expect(raster.bitsPerComponent).toBe(8);
      expect(raster.mode).toBe('cmyk');
      expect(raster.planes.length).toBe(5);
      expect(Array.from(raster.planes[0] as Uint8Array)).toEqual([51, 204]);
      expect(Array.from(raster.planes[1] as Uint8Array)).toEqual([102, 153]);
      expect(Array.from(raster.planes[2] as Uint8Array)).toEqual([153, 102]);
      expect(Array.from(raster.planes[3] as Uint8Array)).toEqual([204, 51]);
      expect(Array.from(raster.planes[4] as Uint8Array)).toEqual([255, 0]);
      expect(raster.spots.length).toBe(1);
      expect(raster.spots[0]?.spotName).toBe('PANTONE 185 C');
      expect(raster.spots[0]?.alternate).toEqual({ model: 'cmyk', cmyk: PANTONE_185_CMYK });
      expect(raster.spots[0]?.solidity).toBeCloseTo(0.8, 5);
      expect(raster.spots[0]?.planeIndex).toBe(4);
      expect(raster.alphaChannels).toEqual([]);
    });
  });

  it('parses a CMYK + 1 spot PSD with PackBits RLE', async () => {
    const spotComponents = cmykToComponents(PANTONE_185_CMYK);
    const irb = [
      ...irbBlock(0x0435, displayInfoV2([{ colorSpace: 2, c: spotComponents, opacity: 80, kind: 2 }])),
      ...irbBlock(0x0415, unicodeNames(['PANTONE 185 C'])),
    ];
    const raw = Uint8Array.from([204, 51, 153, 102, 102, 153, 51, 204, 0, 255]);
    // 5 channels × 1 row: 5 byte-count entries (u16), then PackBits rows of 2 bytes each.
    const counts = [raw.slice(0, 2), raw.slice(2, 4), raw.slice(4, 6), raw.slice(6, 8), raw.slice(8, 10)];
    const countsBytes: Bytes = [];
    const scanlineBytes: Bytes = [];
    for (const row of counts) {
      const packed = packBitsEncode(row);
      countsBytes.push(...be16(packed.length));
      scanlineBytes.push(...packed);
    }
    const psd = buildPsd({
      width: 2,
      height: 1,
      channels: 5,
      depth: 8,
      colorMode: 4,
      irbBlocks: irb,
      compression: 1,
      imageData: [...countsBytes, ...scanlineBytes],
    });

    await withFixture('cmyk-spot-rle', 'psd', psd, async (p) => {
      const raster = await parsePsdSpotRaster(p);
      expect(raster.mode).toBe('cmyk');
      expect(Array.from(raster.planes[4] as Uint8Array)).toEqual([255, 0]);
      expect(raster.spots[0]?.spotName).toBe('PANTONE 185 C');
    });
  });

  it('parses a 2-ink duotone PSD with names, alternates and curves', async () => {
    const black = { c: 0, m: 0, y: 0, k: 255 };
    const ink0Curve = [0, 50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950, 1000];
    const ink1Curve = [0, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950, 975, 1000];
    const duotone = buildDuotoneBlock([
      { name: 'Black', color: black, curve: ink0Curve },
      { name: 'PANTONE 185 C', color: PANTONE_185_CMYK, curve: ink1Curve },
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

    await withFixture('duotone', 'psd', psd, async (p) => {
      const raster = await parsePsdSpotRaster(p);
      expect(raster.mode).toBe('duotone');
      expect(raster.spots).toEqual([]);
      expect(raster.duotone?.inks.length).toBe(2);
      const ink0 = raster.duotone?.inks[0];
      const ink1 = raster.duotone?.inks[1];
      expect(ink0?.spotName).toBe('Black');
      expect(ink0?.alternate).toEqual({ model: 'cmyk', cmyk: black });
      expect(ink1?.spotName).toBe('PANTONE 185 C');
      expect(ink1?.alternate).toEqual({ model: 'cmyk', cmyk: PANTONE_185_CMYK });
      // Tone plane: raw 0=black -> density max-raw.
      expect(Array.from(raster.planes[0] as Uint8Array)).toEqual([255, 0]);
      expect(evaluateDuotoneCurve(ink0?.curve as { points: ReadonlyArray<number | null> }, 0.5)).toBe(0.5);
      expect(evaluateDuotoneCurve(ink0?.curve as { points: ReadonlyArray<number | null> }, 0.25)).toBeCloseTo(0.25, 5);
      expect(evaluateDuotoneCurve(ink1?.curve as { points: ReadonlyArray<number | null> }, 0.5)).toBeCloseTo(0.6, 5);
    });
  });

  it('parses RGB + 1 spot PSD and exposes spot metadata', async () => {
    const spotComponents = cmykToComponents(PANTONE_185_CMYK);
    const irb = [
      ...irbBlock(0x0435, displayInfoV2([{ colorSpace: 2, c: spotComponents, opacity: 100, kind: 2 }])),
      ...irbBlock(0x0415, unicodeNames(['PANTONE 185 C'])),
    ];
    const psd = buildPsd({
      width: 2,
      height: 1,
      channels: 4,
      depth: 8,
      colorMode: 3,
      irbBlocks: irb,
      compression: 0,
      imageData: [255, 0, 0, 255, 0, 0, 0, 255],
    });
    await withFixture('rgb-spot', 'psd', psd, async (p) => {
      const raster = await parsePsdSpotRaster(p);
      expect(raster.mode).toBe('rgb');
      expect(raster.planes.length).toBe(4);
      expect(Array.from(raster.planes[0] as Uint8Array)).toEqual([255, 0]);
      expect(Array.from(raster.planes[1] as Uint8Array)).toEqual([0, 255]);
      expect(Array.from(raster.planes[2] as Uint8Array)).toEqual([0, 0]);
      expect(Array.from(raster.planes[3] as Uint8Array)).toEqual([255, 0]);
      expect(raster.spots[0]?.spotName).toBe('PANTONE 185 C');
      const meta = await readSpotRasterMetadata(psd, { strict: true });
      expect(meta?.spotChannels.length).toBe(1);
      expect(meta?.spotChannels[0]?.spotName).toBe('PANTONE 185 C');
    });
  });

  it('parses Lab + 1 spot PSD and exposes spot metadata', async () => {
    const spotComponents = cmykToComponents(PANTONE_185_CMYK);
    const irb = [
      ...irbBlock(0x0435, displayInfoV2([{ colorSpace: 2, c: spotComponents, opacity: 100, kind: 2 }])),
      ...irbBlock(0x0415, unicodeNames(['PANTONE 185 C'])),
    ];
    const psd = buildPsd({
      width: 2,
      height: 1,
      channels: 4,
      depth: 8,
      colorMode: 9,
      irbBlocks: irb,
      compression: 0,
      imageData: [128, 64, 128, 160, 128, 96, 0, 255],
    });
    await withFixture('lab-spot', 'psd', psd, async (p) => {
      const raster = await parsePsdSpotRaster(p);
      expect(raster.mode).toBe('lab');
      expect(raster.planes.length).toBe(4);
      expect(Array.from(raster.planes[0] as Uint8Array)).toEqual([128, 64]);
      expect(Array.from(raster.planes[3] as Uint8Array)).toEqual([255, 0]);
      const meta = await readSpotRasterMetadata(psd, { strict: true });
      expect(meta?.spotChannels.length).toBe(1);
    });
  });

  it('decodes 13x5 1-bit bitmap PSD with row padding', async () => {
    const width = 13;
    const height = 5;
    const rowStride = Math.ceil(width / 8);
    const packed: Bytes = [];
    const expected: number[] = [];
    for (let y = 0; y < height; y += 1) {
      const row = new Array<number>(rowStride).fill(0);
      for (let x = 0; x < width; x += 1) {
        const bit = (x * 3 + y * 5) % 2;
        expected.push(bit);
        if (bit === 1) row[x >> 3] = (row[x >> 3] as number) | (1 << (7 - (x & 7)));
      }
      packed.push(...row);
    }
    const psd = buildPsd({
      width,
      height,
      channels: 1,
      depth: 1,
      colorMode: 0,
      compression: 0,
      imageData: packed,
    });
    await withFixture('bitmap-13x5', 'psd', psd, async (p) => {
      const raster = await parsePsdSpotRaster(p);
      expect(raster.mode).toBe('grayscale');
      expect(raster.bitsPerComponent).toBe(1);
      expect(Array.from(raster.planes[0] as Uint8Array)).toEqual(expected);
    });
  });

  it('throws when PackBits literal or repeat runs are truncated', async () => {
    for (const [name, packed] of [
      ['literal', [3, 0x41]],
      ['repeat', [0xfe]],
    ] as const) {
      const psd = buildPsd({
        width: 4,
        height: 1,
        channels: 1,
        depth: 8,
        colorMode: 1,
        compression: 1,
        imageData: [0, packed.length, ...packed],
      });
      await withFixture(`truncated-packbits-${name}`, 'psd', psd, async (p) => {
        await expect(parsePsdSpotRaster(p)).rejects.toThrow('PSD PackBits stream truncated');
      });
    }
  });

  it('decodes HSB colour records to D50 Lab', async () => {
    const irb = [
      ...irbBlock(0x0435, displayInfoV2([{
        colorSpace: 1,
        c: [0, 65535, 65535, 0],
        opacity: 100,
        kind: 2,
      }])),
      ...irbBlock(0x0415, unicodeNames(['HSBSpot'])),
    ];
    const psd = buildPsd({
      width: 1,
      height: 1,
      channels: 4,
      depth: 8,
      colorMode: 3,
      irbBlocks: irb,
      compression: 0,
      imageData: [0, 0, 0, 0],
    });
    await withFixture('hsb-spot', 'psd', psd, async (p) => {
      const raster = await parsePsdSpotRaster(p, { assumeSrgbForUntaggedRgb: true });
      expect(raster.spots[0]?.alternate).toEqual({
        model: 'lab',
        lab: srgbToLabD50({ r: 255, g: 0, b: 0 }),
      });
      expect(raster.spots[0]?.alternate).not.toHaveProperty('fallbackCmyk');
    });
  });

  it('applies IRB 1066 Lab alternates to duotone inks', async () => {
    const black = { c: 0, m: 0, y: 0, k: 255 };
    const duotone = buildDuotoneBlock([
      { name: 'Black', color: black, curve: Array(13).fill(500) },
      { name: 'PANTONE 185 C', color: PANTONE_185_CMYK, curve: Array(13).fill(600) },
    ]);
    const irb1066 = alternateDuotoneColorsIrb(
      [{ l: 20, a: 0, b: 0 }, { l: 15, a: -10, b: 25 }],
      [
        { colorSpace: 2, c: cmykToComponents(black) },
        { colorSpace: 2, c: cmykToComponents(PANTONE_185_CMYK) },
      ],
    );
    const psd = buildPsd({
      width: 1,
      height: 1,
      channels: 1,
      depth: 8,
      colorMode: 8,
      colorModeData: duotone,
      irbBlocks: irbBlock(0x042a, irb1066),
      compression: 0,
      imageData: [0],
    });
    await withFixture('duotone-1066', 'psd', psd, async (p) => {
      const raster = await parsePsdSpotRaster(p);
      expect(raster.duotone?.inks[1]?.alternate).toEqual({
        model: 'lab',
        lab: { l: 15, a: -10, b: 25 },
        fallbackCmyk: PANTONE_185_CMYK,
      });
      const meta = await readSpotRasterMetadata(psd, { strict: true });
      expect(meta?.spotChannels[1]?.alternate.model).toBe('lab');
      if (meta?.spotChannels[1]?.alternate.model === 'lab') {
        expect(meta.spotChannels[1].alternate.lab).toEqual({ l: 15, a: -10, b: 25 });
      }
    });
  });

  it('aligns legacy DisplayInfo v1 / names lists that include colour channels', async () => {
    const spotComponents = cmykToComponents(PANTONE_185_CMYK);
    const processComponents = cmykToComponents({ c: 0, m: 0, y: 0, k: 0 });
    const v1 = displayInfoV1([
      { colorSpace: 2, c: processComponents, opacity: 100, kind: 0 },
      { colorSpace: 2, c: processComponents, opacity: 100, kind: 0 },
      { colorSpace: 2, c: processComponents, opacity: 100, kind: 0 },
      { colorSpace: 2, c: processComponents, opacity: 100, kind: 0 },
      { colorSpace: 2, c: spotComponents, opacity: 80, kind: 2 },
    ]);
    const irb = [
      ...irbBlock(0x03ef, v1),
      ...irbBlock(0x0415, unicodeNames(['C', 'M', 'Y', 'K', 'LegacySpot'])),
    ];
    const psd = buildPsd({
      width: 1,
      height: 1,
      channels: 5,
      depth: 8,
      colorMode: 4,
      irbBlocks: irb,
      compression: 0,
      imageData: [0, 0, 0, 0, 0],
    });
    await withFixture('legacy-align', 'psd', psd, async (p) => {
      const raster = await parsePsdSpotRaster(p);
      expect(raster.spots.length).toBe(1);
      expect(raster.spots[0]?.spotName).toBe('LegacySpot');
      expect(raster.spots[0]?.alternate).toEqual({ model: 'cmyk', cmyk: PANTONE_185_CMYK });
      const meta = await readSpotRasterMetadata(psd, { strict: true });
      expect(meta?.spotChannels[0]?.spotName).toBe('LegacySpot');
    });
  });

  it('extracts PSD ResolutionInfo (0x03ED) pixels/inch DPI', async () => {
    const psd = buildPsd({
      width: 1,
      height: 1,
      channels: 1,
      depth: 8,
      colorMode: 1,
      irbBlocks: irbBlock(0x03ed, resolutionInfoBlock(300)),
      compression: 0,
      imageData: [128],
    });
    const raster = await parsePsdSpotRasterBytes(psd);
    expect(raster.dpi).toBe(300);
  });

  it('throws on a truncated or bad-signature file', async () => {
    await withFixture('bad', 'psd', Uint8Array.from([0x00, 0x01, 0x02]), async (p) => {
      await expect(parsePsdSpotRaster(p)).rejects.toThrow();
    });
    await withFixture('bad-sig', 'psd', Uint8Array.from(ascii('NOTPSD')), async (p) => {
      await expect(parsePsdSpotRaster(p)).rejects.toThrow(/signature/);
    });
  });
});

describe('parseTiffSpotRaster', () => {
  it('applies TIFF Tag 333 InkNames process-channel offset without IRB names (WU-11-09)', async () => {
    const inkNames = 'Cyan\0Magenta\0Yellow\0Black\0PANTONE 185 C\0';
    const tif = buildTiff(
      true,
      [
        { tag: 256, type: 4, values: [2] },
        { tag: 257, type: 4, values: [1] },
        { tag: 258, type: 3, values: [8] },
        { tag: 259, type: 3, values: [1] },
        { tag: 262, type: 3, values: [5] },
        { tag: 277, type: 3, values: [5] },
        { tag: 278, type: 4, values: [1] },
        { tag: 284, type: 3, values: [1] },
        { tag: 332, type: 3, values: [1] },
        { tag: 333, type: 2, ascii: inkNames },
        { tag: 34377, type: 7, bytes: irbBlock(0x0435, displayInfoV2([
          { colorSpace: 2, c: cmykToComponents(PANTONE_185_CMYK), opacity: 100, kind: 2 },
        ])) },
      ],
      [10, 20, 30, 40, 50, 60, 70, 80, 90, 100],
    );
    await withFixture('inknames-offset', 'tif', tif, async (p) => {
      const raster = await parseTiffSpotRaster(p);
      expect(raster.spots).toHaveLength(1);
      expect(raster.spots[0]?.spotName).toBe('PANTONE 185 C');
      const meta = await readSpotRasterMetadata(tif, { strict: true });
      expect(meta?.spotChannels).toHaveLength(1);
      expect(meta?.spotChannels[0]?.spotName).toBe('PANTONE 185 C');
    });
  });

  it('classifies TIFF ExtraSamples=0 as unspecified ink, not alpha', async () => {
    const tif = buildTiff(
      true,
      [
        { tag: 256, type: 4, values: [1] },
        { tag: 257, type: 4, values: [1] },
        { tag: 258, type: 3, values: [8, 8, 8, 8, 8] },
        { tag: 259, type: 3, values: [1] },
        { tag: 262, type: 3, values: [5] },
        { tag: 277, type: 3, values: [5] },
        { tag: 278, type: 4, values: [1] },
        { tag: 284, type: 3, values: [1] },
        { tag: 332, type: 3, values: [1] },
        { tag: 338, type: 3, values: [0] },
      ],
      [0, 0, 0, 0, 0],
    );
    await withFixture('extra-samples-unspecified', 'tif', tif, async (p) => {
      // Without DisplayInfo metadata, the extra channel is a spot (not alpha)
      // and must fail closed on missing alternate colour metadata.
      await expect(parseTiffSpotRaster(p)).rejects.toThrow(/alternate colour metadata/);
      await expect(readSpotRasterMetadata(tif, { strict: true })).rejects.toThrow(/alternate colour metadata/);
    });
  });

  it('preserves interior empty TIFF InkNames slots so later spot names keep their channel index', async () => {
    const s1 = cmykToComponents(PANTONE_185_CMYK);
    const s2 = cmykToComponents(PANTONE_300_CMYK);
    const tif = buildTiff(
      true,
      [
        { tag: 256, type: 4, values: [1] },
        { tag: 257, type: 4, values: [1] },
        { tag: 258, type: 3, values: [8, 8] },
        { tag: 259, type: 3, values: [1] },
        { tag: 262, type: 3, values: [5] },
        { tag: 277, type: 3, values: [2] },
        { tag: 278, type: 4, values: [1] },
        { tag: 284, type: 3, values: [1] },
        { tag: 332, type: 3, values: [2] },
        { tag: 333, type: 2, ascii: '\0Second\0' },
        { tag: 34377, type: 7, bytes: irbBlock(0x0435, displayInfoV2([
          { colorSpace: 2, c: s1, opacity: 100, kind: 2 },
          { colorSpace: 2, c: s2, opacity: 100, kind: 2 },
        ])) },
      ],
      [0, 0],
    );
    await withFixture('inknames-interior-empty', 'tif', tif, async (p) => {
      const raster = await parseTiffSpotRaster(p);
      expect(raster.spots.map((spot) => spot.spotName)).toEqual(['Spot 1', 'Second']);
      const meta = await readSpotRasterMetadata(tif, { strict: true });
      expect(meta?.spotChannels.map((spot) => spot.spotName)).toEqual(['Spot 1', 'Second']);
    });
  });

  it('parses an uncompressed CMYK + 2 spot TIFF (little-endian)', async () => {
    const s1 = cmykToComponents(PANTONE_185_CMYK);
    const s2 = cmykToComponents(PANTONE_300_CMYK);
    const irb = [
      ...irbBlock(
        0x0435,
        displayInfoV2([
          { colorSpace: 2, c: s1, opacity: 80, kind: 2 },
          { colorSpace: 2, c: s2, opacity: 100, kind: 2 },
        ]),
      ),
      ...irbBlock(0x0415, unicodeNames(['PANTONE 185 C', 'PANTONE 300 C'])),
    ];
    const strip = [
      51, 102, 153, 204, 0, 0,
      204, 153, 102, 51, 127, 255,
    ];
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

    await withFixture('cmyk-2spot', 'tif', tif, async (p) => {
      const raster = await parseTiffSpotRaster(p);
      expect(raster.format).toBe('tiff');
      expect(raster.mode).toBe('cmyk');
      expect(raster.planes.length).toBe(6);
      expect(Array.from(raster.planes[0] as Uint8Array)).toEqual([51, 204]);
      expect(Array.from(raster.planes[1] as Uint8Array)).toEqual([102, 153]);
      expect(Array.from(raster.planes[2] as Uint8Array)).toEqual([153, 102]);
      expect(Array.from(raster.planes[3] as Uint8Array)).toEqual([204, 51]);
      expect(Array.from(raster.planes[4] as Uint8Array)).toEqual([255, 128]);
      expect(Array.from(raster.planes[5] as Uint8Array)).toEqual([255, 0]);
      expect(raster.spots.length).toBe(2);
      expect(raster.spots[0]?.spotName).toBe('PANTONE 185 C');
      expect(raster.spots[0]?.alternate).toEqual({ model: 'cmyk', cmyk: PANTONE_185_CMYK });
      expect(raster.spots[0]?.solidity).toBeCloseTo(0.8, 5);
      expect(raster.spots[0]?.planeIndex).toBe(4);
      expect(raster.spots[1]?.spotName).toBe('PANTONE 300 C');
      expect(raster.spots[1]?.alternate).toEqual({ model: 'cmyk', cmyk: PANTONE_300_CMYK });
      expect(raster.spots[1]?.solidity).toBe(1);
      expect(raster.spots[1]?.planeIndex).toBe(5);
    });
  });

  it('parses the same CMYK + 2 spot TIFF in big-endian form', async () => {
    const s1 = cmykToComponents(PANTONE_185_CMYK);
    const s2 = cmykToComponents(PANTONE_300_CMYK);
    const irb = [
      ...irbBlock(
        0x0435,
        displayInfoV2([
          { colorSpace: 2, c: s1, opacity: 80, kind: 2 },
          { colorSpace: 2, c: s2, opacity: 100, kind: 2 },
        ]),
      ),
      ...irbBlock(0x0415, unicodeNames(['PANTONE 185 C', 'PANTONE 300 C'])),
    ];
    const strip = [
      51, 102, 153, 204, 0, 0,
      204, 153, 102, 51, 127, 255,
    ];
    const tif = buildTiff(
      false,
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

    await withFixture('cmyk-2spot-be', 'tif', tif, async (p) => {
      const raster = await parseTiffSpotRaster(p);
      expect(Array.from(raster.planes[4] as Uint8Array)).toEqual([255, 128]);
      expect(raster.spots[0]?.spotName).toBe('PANTONE 185 C');
    });
  });

  it('decodes PackBits and Deflate-compressed strips', async () => {
    const s1 = cmykToComponents(PANTONE_185_CMYK);
    const s2 = cmykToComponents(PANTONE_300_CMYK);
    const irb = [
      ...irbBlock(
        0x0435,
        displayInfoV2([
          { colorSpace: 2, c: s1, opacity: 80, kind: 2 },
          { colorSpace: 2, c: s2, opacity: 100, kind: 2 },
        ]),
      ),
      ...irbBlock(0x0415, unicodeNames(['PANTONE 185 C', 'PANTONE 300 C'])),
    ];
    const raw = Uint8Array.from([
      51, 102, 153, 204, 0, 0,
      204, 153, 102, 51, 127, 255,
    ]);

    // PackBits (compression 32773), 1 row of 12 bytes.
    const packBitsStrip = packBitsEncodeRows(raw, 12);
    const packBitsTif = buildTiff(
      true,
      [
        { tag: 256, type: 4, values: [2] },
        { tag: 257, type: 4, values: [1] },
        { tag: 258, type: 3, values: [8] },
        { tag: 259, type: 3, values: [32773] },
        { tag: 262, type: 3, values: [5] },
        { tag: 277, type: 3, values: [6] },
        { tag: 278, type: 4, values: [1] },
        { tag: 284, type: 3, values: [1] },
        { tag: 332, type: 3, values: [1] },
        { tag: 317, type: 3, values: [1] },
        { tag: 34377, type: 7, bytes: irb },
      ],
      packBitsStrip,
    );
    await withFixture('cmyk-packbits', 'tif', packBitsTif, async (p) => {
      const raster = await parseTiffSpotRaster(p);
      expect(Array.from(raster.planes[4] as Uint8Array)).toEqual([255, 128]);
      expect(raster.spots[0]?.spotName).toBe('PANTONE 185 C');
    });

    // Deflate (compression 8).
    const deflateStrip = Array.from(deflateSync(raw));
    const deflateTif = buildTiff(
      true,
      [
        { tag: 256, type: 4, values: [2] },
        { tag: 257, type: 4, values: [1] },
        { tag: 258, type: 3, values: [8] },
        { tag: 259, type: 3, values: [8] },
        { tag: 262, type: 3, values: [5] },
        { tag: 277, type: 3, values: [6] },
        { tag: 278, type: 4, values: [1] },
        { tag: 284, type: 3, values: [1] },
        { tag: 332, type: 3, values: [1] },
        { tag: 317, type: 3, values: [1] },
        { tag: 34377, type: 7, bytes: irb },
      ],
      deflateStrip,
    );
    await withFixture('cmyk-deflate', 'tif', deflateTif, async (p) => {
      const raster = await parseTiffSpotRaster(p);
      expect(Array.from(raster.planes[5] as Uint8Array)).toEqual([255, 0]);
      expect(raster.spots[1]?.spotName).toBe('PANTONE 300 C');
    });
  });

  it('decodes an LZW-compressed grayscale strip (verified against ImageMagick)', async () => {
    // 4x4 grayscale, BlackIsZero, predictor 2. Strip is ImageMagick-generated LZW.
    const lzwStrip = [0x80, 0x00, 0x00, 0x30, 0x30, 0x24, 0x0c, 0x02, 0x08, 0x83, 0x03, 0x20, 0xd0, 0x10];
    const tif = buildTiff(
      true,
      [
        { tag: 256, type: 4, values: [4] },
        { tag: 257, type: 4, values: [4] },
        { tag: 258, type: 3, values: [8] },
        { tag: 259, type: 3, values: [5] },
        { tag: 262, type: 3, values: [1] },
        { tag: 277, type: 3, values: [1] },
        { tag: 278, type: 4, values: [4] },
        { tag: 284, type: 3, values: [1] },
        { tag: 317, type: 3, values: [2] },
      ],
      lzwStrip,
    );

    await withFixture('gray-lzw', 'tif', tif, async (p) => {
      const raster = await parseTiffSpotRaster(p);
      expect(raster.mode).toBe('grayscale');
      // Raw 0..15 (BlackIsZero) -> density 255..240.
      const expected = Array.from({ length: 16 }, (_, i) => 255 - i);
      expect(Array.from(raster.planes[0] as Uint8Array)).toEqual(expected);
    });
  });

  it('decodes 16-bit little-endian CMYK+spot TIFF in chunky/planar and predictor-2 layouts', async () => {
    const spotComponents = cmykToComponents(PANTONE_185_CMYK);
    const irb = [
      ...irbBlock(0x0435, displayInfoV2([{ colorSpace: 2, c: spotComponents, opacity: 100, kind: 2 }])),
      ...irbBlock(0x0415, unicodeNames(['PANTONE 185 C'])),
    ];
    const planesRaw: number[][] = [
      [0x1234, 0xabcd],
      [0x0102, 0x0304],
      [0x0506, 0x0708],
      [0x090a, 0x0b0c],
      [0x1234, 0xabcd],
    ];
    for (const planar of [1, 2]) {
      for (const predictor of [1, 2]) {
        const stored = predictor === 2
          ? planesRaw.map((p) => [p[0] as number, ((p[1] as number) - (p[0] as number)) & 0xffff])
          : planesRaw;
        const stripChunks: Bytes[] = planar === 2
          ? stored.map((p) => p.flatMap((v) => le16(v)))
          : [[0, 1].flatMap((px) => stored.flatMap((p) => le16(p[px] as number)))];
        const tif = buildTiff(
          true,
          [
            { tag: 256, type: 4, values: [2] },
            { tag: 257, type: 4, values: [1] },
            { tag: 258, type: 3, values: [16, 16, 16, 16, 16] },
            { tag: 259, type: 3, values: [1] },
            { tag: 262, type: 3, values: [5] },
            { tag: 277, type: 3, values: [5] },
            { tag: 278, type: 4, values: [1] },
            { tag: 284, type: 3, values: [planar] },
            { tag: 332, type: 3, values: [1] },
            { tag: 317, type: 3, values: [predictor] },
            { tag: 34377, type: 7, bytes: irb },
          ],
          [],
          { stripChunks },
        );
        await withFixture(`tiff16-p${planar}-pred${predictor}`, 'tif', tif, async (p) => {
          const raster = await parseTiffSpotRaster(p);
          expect(raster.bitsPerComponent).toBe(16);
          for (let i = 0; i < 4; i += 1) {
            expect(Array.from(raster.planes[i] as Uint16Array)).toEqual(planesRaw[i]);
          }
          expect(Array.from(raster.planes[4] as Uint16Array)).toEqual([0xedcb, 0x5432]);
        });
      }
    }
  });

  it('decodes TIFF LZW streams beyond dictionary code 511 and 1023', async () => {
    const raw = new Uint8Array(64 * 64);
    for (let i = 0; i < raw.length; i += 1) {
      raw[i] = (i * 37 + Math.floor((i * i) / 3) + (i % 17) * 11) & 0xff;
    }
    const encoded = lzwEncodeTiff(raw);
    expect(encoded.maxNextCode).toBeGreaterThan(1023);
    const tif = buildTiff(
      true,
      [
        { tag: 256, type: 4, values: [64] },
        { tag: 257, type: 4, values: [64] },
        { tag: 258, type: 3, values: [8] },
        { tag: 259, type: 3, values: [5] },
        { tag: 262, type: 3, values: [1] },
        { tag: 277, type: 3, values: [1] },
        { tag: 278, type: 4, values: [64] },
        { tag: 284, type: 3, values: [1] },
        { tag: 317, type: 3, values: [1] },
      ],
      encoded.bytes,
    );
    await withFixture('lzw-64x64', 'tif', tif, async (p) => {
      const raster = await parseTiffSpotRaster(p);
      const expected = Array.from(raw, (v) => 255 - v);
      expect(Array.from(raster.planes[0] as Uint8Array)).toEqual(expected);
    });
  });

  it('rejects mismatched StripByteCounts and StripOffsets lengths', async () => {
    const tif = buildTiff(
      true,
      [
        { tag: 256, type: 4, values: [1] },
        { tag: 257, type: 4, values: [1] },
        { tag: 258, type: 3, values: [8] },
        { tag: 259, type: 3, values: [1] },
        { tag: 262, type: 3, values: [1] },
        { tag: 277, type: 3, values: [1] },
        { tag: 278, type: 4, values: [1] },
        { tag: 284, type: 3, values: [1] },
        { tag: 317, type: 3, values: [1] },
      ],
      [128],
      { stripByteCounts: [1, 1] },
    );
    await withFixture('strip-count-mismatch', 'tif', tif, async (p) => {
      await expect(parseTiffSpotRaster(p)).rejects.toThrow(/StripByteCounts length/);
    });
  });

  it('unpacks 13x5 1-bit TIFF rows for WhiteIsZero and BlackIsZero', async () => {
    const width = 13;
    const height = 5;
    const rowStride = Math.ceil(width / 8);
    const packed: Bytes = [];
    const bits: number[] = [];
    for (let y = 0; y < height; y += 1) {
      const row = new Array<number>(rowStride).fill(0);
      for (let x = 0; x < width; x += 1) {
        const bit = (x + y * 2) % 2;
        bits.push(bit);
        if (bit === 1) row[x >> 3] = (row[x >> 3] as number) | (1 << (7 - (x & 7)));
      }
      packed.push(...row);
    }
    for (const photometric of [0, 1]) {
      const tif = buildTiff(
        true,
        [
          { tag: 256, type: 4, values: [width] },
          { tag: 257, type: 4, values: [height] },
          { tag: 258, type: 3, values: [1] },
          { tag: 259, type: 3, values: [1] },
          { tag: 262, type: 3, values: [photometric] },
          { tag: 277, type: 3, values: [1] },
          { tag: 278, type: 4, values: [height] },
          { tag: 284, type: 3, values: [1] },
          { tag: 317, type: 3, values: [1] },
        ],
        packed,
      );
      await withFixture(`bitmap-13x5-${photometric}`, 'tif', tif, async (p) => {
        const raster = await parseTiffSpotRaster(p);
        expect(raster.bitsPerComponent).toBe(1);
        const expected = photometric === 0 ? bits : bits.map((b) => 1 - b);
        expect(Array.from(raster.planes[0] as Uint8Array)).toEqual(expected);
      });
    }
  });

  it('unpremultiplies BlackIsZero associated alpha before density inversion', async () => {
    const tif = buildTiff(
      true,
      [
        { tag: 256, type: 4, values: [1] },
        { tag: 257, type: 4, values: [1] },
        { tag: 258, type: 3, values: [8, 8] },
        { tag: 259, type: 3, values: [1] },
        { tag: 262, type: 3, values: [1] },
        { tag: 277, type: 3, values: [2] },
        { tag: 278, type: 4, values: [1] },
        { tag: 284, type: 3, values: [1] },
        { tag: 317, type: 3, values: [1] },
        { tag: 338, type: 3, values: [1] },
      ],
      [128, 128],
    );
    await withFixture('black-is-zero-associated', 'tif', tif, async (p) => {
      const raster = await parseTiffSpotRaster(p);
      expect(Array.from(raster.planes[0] as Uint8Array)).toEqual([0]);
      expect(raster.alphaChannels[0]?.associated).toBe(false);
      expect(Array.from(raster.alphaChannels[0]?.data as Uint8Array)).toEqual([128]);
    });
  });

  it('extracts TIFF XResolution/ResolutionUnit DPI in inch and centimetre units', async () => {
    const makeRaster = async (num: number, den: number, unit: number) => {
      const tif = buildTiff(
        true,
        [
          { tag: 256, type: 4, values: [1] },
          { tag: 257, type: 4, values: [1] },
          { tag: 258, type: 3, values: [8] },
          { tag: 259, type: 3, values: [1] },
          { tag: 262, type: 3, values: [1] },
          { tag: 277, type: 3, values: [1] },
          { tag: 278, type: 4, values: [1] },
          { tag: 282, type: 5, values: [num, den] },
          { tag: 283, type: 5, values: [num, den] },
          { tag: 284, type: 3, values: [1] },
          { tag: 296, type: 3, values: [unit] },
          { tag: 317, type: 3, values: [1] },
        ],
        [128],
      );
      const dir = await mkdtemp(join(tmpdir(), 'psd-tiff-dpi-'));
      const p = join(dir, `dpi-${num}-${den}-${unit}.tif`);
      try {
        await writeFile(p, tif);
        return await parseTiffSpotRaster(p);
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    };
    expect((await makeRaster(300, 1, 2)).dpi).toBe(300);
    expect((await makeRaster(11811, 100, 3)).dpi).toBeCloseTo(300, 2);
    expect((await makeRaster(300, 1, 1)).dpi).toBeUndefined();
  });

  it('throws on BigTIFF and on a separated image with no colour metadata', async () => {
    const bigTiff = Uint8Array.from([0x49, 0x49, 0x2b, 0x00, 0x08, 0x00, 0x00, 0x00]);
    await withFixture('big', 'tif', bigTiff, async (p) => {
      await expect(parseTiffSpotRaster(p)).rejects.toThrow(/magic|BigTIFF/);
    });

    // Separated CMYK with an extra unlabelled sample and no DisplayInfo/InkNames.
    const strip = [0, 0, 0, 0, 0, 0];
    const noColor = buildTiff(
      true,
      [
        { tag: 256, type: 4, values: [1] },
        { tag: 257, type: 4, values: [1] },
        { tag: 258, type: 3, values: [8, 8, 8, 8, 8, 8] },
        { tag: 259, type: 3, values: [1] },
        { tag: 262, type: 3, values: [5] },
        { tag: 277, type: 3, values: [6] },
        { tag: 278, type: 4, values: [1] },
        { tag: 284, type: 3, values: [1] },
        { tag: 332, type: 3, values: [1] },
        { tag: 317, type: 3, values: [1] },
      ],
      strip,
    );
    await withFixture('no-color', 'tif', noColor, async (p) => {
      await expect(parseTiffSpotRaster(p)).rejects.toThrow(/alternate colour/);
    });
  });
});

describe('parseTiffSpotRaster', () => {
  it('does not reuse leading alpha InkName for a spot when InkNames is truncated under InkSet=2 (WU-11.1-03)', async () => {
    const tif = buildTiff(
      true,
      [
        { tag: 256, type: 4, values: [1] },
        { tag: 257, type: 4, values: [1] },
        { tag: 258, type: 3, values: [8, 8] },
        { tag: 259, type: 3, values: [1] },
        { tag: 262, type: 3, values: [5] },
        { tag: 277, type: 3, values: [2] },
        { tag: 278, type: 4, values: [1] },
        { tag: 284, type: 3, values: [1] },
        { tag: 332, type: 3, values: [2] },
        { tag: 333, type: 2, ascii: 'AlphaChannel\0' },
        { tag: 338, type: 3, values: [2] },
        { tag: 34377, type: 7, bytes: irbBlock(0x0435, displayInfoV2([
          { colorSpace: 2, c: [0, 0, 0, 0], opacity: 100, kind: 0 },
          { colorSpace: 2, c: cmykToComponents(PANTONE_185_CMYK), opacity: 100, kind: 2 },
        ])) },
      ],
      [10, 20],
    );
    await withFixture('inkset2-truncated', 'tif', tif, async (p) => {
      const raster = await parseTiffSpotRaster(p);
      expect(raster.spots).toHaveLength(1);
      expect(raster.spots[0]?.spotName).toBe('Spot 1');
      expect(raster.spots[0]?.spotName).not.toBe('AlphaChannel');
      const meta = await readSpotRasterMetadata(tif, { strict: true });
      expect(meta?.spotChannels[0]?.spotName).toBe('Spot 1');
    });
  });
});

describe('parseSpotRaster', () => {
  it('dispatches on extension and rejects unknown extensions', async () => {
    await expect(parseSpotRaster('/tmp/whatever.eps')).rejects.toThrow(/extension/);
  });
});

describe('readSpotRasterMetadata', () => {
  it('returns null for a non-spot extension', async () => {
    await expect(readSpotRasterMetadata('/tmp/art.eps')).resolves.toBeNull();
  });

  it('returns isGrayscaleOrBitmap for 8-bit grayscale and 1-bit bitmap PSD', async () => {
    const grayPsd = buildPsd({ width: 1, height: 1, channels: 1, depth: 8, colorMode: 1, compression: 0, imageData: [128] });
    await withFixture('gray', 'psd', grayPsd, async (p) => {
      const meta = await readSpotRasterMetadata(p);
      expect(meta?.isGrayscaleOrBitmap).toBe(true);
      expect(meta?.isDuotone).toBe(false);
      expect(meta?.spotChannels).toEqual([]);
    });

    const bitmapPsd = buildPsd({ width: 1, height: 1, channels: 1, depth: 1, colorMode: 0, compression: 0, imageData: [0] });
    await withFixture('bitmap', 'psd', bitmapPsd, async (p) => {
      const meta = await readSpotRasterMetadata(p);
      expect(meta?.isGrayscaleOrBitmap).toBe(true);
    });
  });

  it('returns isDuotone and spotChannels for a duotone PSD', async () => {
    const duotone = buildDuotoneBlock([
      { name: 'Black', color: { c: 0, m: 0, y: 0, k: 255 }, curve: Array(13).fill(500) },
      { name: 'PANTONE 185 C', color: PANTONE_185_CMYK, curve: Array(13).fill(600) },
    ]);
    const psd = buildPsd({ width: 1, height: 1, channels: 1, depth: 8, colorMode: 8, colorModeData: duotone, compression: 0, imageData: [0] });
    await withFixture('duotone', 'psd', psd, async (p) => {
      const meta = await readSpotRasterMetadata(p);
      expect(meta?.isDuotone).toBe(true);
      expect(meta?.isGrayscaleOrBitmap).toBe(false);
      expect(meta?.spotChannels.length).toBe(2);
      expect(meta?.spotChannels[0]?.spotName).toBe('Black');
      expect(meta?.spotChannels[0]?.sourceFormat).toBe('psd');
      expect(meta?.spotChannels[1]?.spotName).toBe('PANTONE 185 C');
      expect(meta?.spotChannels[1]?.sourceFormat).toBe('psd');
    });
  });

  it('returns spotChannels with sourceFormat "psd" for a CMYK + spot PSD', async () => {
    const comps = cmykToComponents(PANTONE_185_CMYK);
    const irb = [
      ...irbBlock(0x0435, displayInfoV2([{ colorSpace: 2, c: comps, opacity: 80, kind: 2 }])),
      ...irbBlock(0x0415, unicodeNames(['PANTONE 185 C'])),
    ];
    const psd = buildPsd({ width: 1, height: 1, channels: 5, depth: 8, colorMode: 4, irbBlocks: irb, compression: 0, imageData: [0, 0, 0, 0, 0] });
    await withFixture('cmyk-spot', 'psd', psd, async (p) => {
      const meta = await readSpotRasterMetadata(p);
      expect(meta?.spotChannels.length).toBe(1);
      expect(meta?.spotChannels[0]?.spotName).toBe('PANTONE 185 C');
      expect(meta?.spotChannels[0]?.sourceFormat).toBe('psd');
      expect(meta?.spotChannels[0]?.alternate).toEqual({ model: 'cmyk', cmyk: PANTONE_185_CMYK });
    });
  });

  it('returns sourceFormat "tiff" and grayscale detection for TIFF', async () => {
    const comps = cmykToComponents(PANTONE_185_CMYK);
    const irb = [
      ...irbBlock(0x0435, displayInfoV2([{ colorSpace: 2, c: comps, opacity: 80, kind: 2 }])),
      ...irbBlock(0x0415, unicodeNames(['PANTONE 185 C'])),
    ];
    const tif = buildTiff(
      true,
      [
        { tag: 256, type: 4, values: [1] },
        { tag: 257, type: 4, values: [1] },
        { tag: 258, type: 3, values: [8] },
        { tag: 259, type: 3, values: [1] },
        { tag: 262, type: 3, values: [5] },
        { tag: 277, type: 3, values: [5] },
        { tag: 278, type: 4, values: [1] },
        { tag: 284, type: 3, values: [1] },
        { tag: 332, type: 3, values: [1] },
        { tag: 317, type: 3, values: [1] },
        { tag: 34377, type: 7, bytes: irb },
      ],
      [0, 0, 0, 0, 0],
    );
    await withFixture('cmyk-spot', 'tif', tif, async (p) => {
      const meta = await readSpotRasterMetadata(p);
      expect(meta?.spotChannels[0]?.sourceFormat).toBe('tiff');
      expect(meta?.spotChannels[0]?.spotName).toBe('PANTONE 185 C');
    });

    const grayTif = buildTiff(
      true,
      [
        { tag: 256, type: 4, values: [1] },
        { tag: 257, type: 4, values: [1] },
        { tag: 258, type: 3, values: [8] },
        { tag: 259, type: 3, values: [1] },
        { tag: 262, type: 3, values: [1] },
        { tag: 277, type: 3, values: [1] },
        { tag: 278, type: 4, values: [1] },
        { tag: 284, type: 3, values: [1] },
        { tag: 317, type: 3, values: [1] },
      ],
      [128],
    );
    await withFixture('gray', 'tif', grayTif, async (p) => {
      const meta = await readSpotRasterMetadata(p);
      expect(meta?.isGrayscaleOrBitmap).toBe(true);
      expect(meta?.spotChannels).toEqual([]);
    });
  });

  it('returns null for a malformed recognised file', async () => {
    await withFixture('bad', 'psd', Uint8Array.from([0x01, 0x02]), async (p) => {
      await expect(readSpotRasterMetadata(p)).resolves.toBeNull();
    });
  });

  it('strict mode rethrows corrupt duotone and IRB parse errors', async () => {
    const corruptDuotone = buildPsd({
      width: 1,
      height: 1,
      channels: 1,
      depth: 8,
      colorMode: 8,
      colorModeData: [0, 1, 0],
      compression: 0,
      imageData: [0],
    });
    await expect(readSpotRasterMetadata(corruptDuotone, { strict: true })).rejects.toThrow(/Duotone/);

    const corruptIrb = buildPsd({
      width: 1,
      height: 1,
      channels: 4,
      depth: 8,
      colorMode: 4,
      irbBlocks: [...ascii('8BIM'), ...be16(0x0435), 0, 0, ...be32(100), 0],
      compression: 0,
      imageData: [0, 0, 0, 0],
    });
    await expect(readSpotRasterMetadata(corruptIrb, { strict: true })).rejects.toThrow();
  });
});

describe('PSD/TIFF embedded ICC and Book Color diagnostics (WU-10-10)', () => {
  it('uses embedded ICC for RGB spot alternates (sRGB embedded profile path)', async () => {
    const irb = [
      ...irbBlock(0x040f, Array.from(getStandardSrgbIccProfile())),
      ...irbBlock(0x0435, displayInfoV2([{
        colorSpace: 0,
        c: [Math.round((255 / 255) * 65535), 0, 0, 0],
        opacity: 100,
        kind: 2,
      }])),
      ...irbBlock(0x0415, unicodeNames(['IccRGBSpot'])),
    ];
    const psd = buildPsd({
      width: 1,
      height: 1,
      channels: 4,
      depth: 8,
      colorMode: 3,
      irbBlocks: irb,
      compression: 0,
      imageData: [0, 0, 0, 0],
    });
    await withFixture('embedded-icc', 'psd', psd, async (p) => {
      const raster = await parsePsdSpotRaster(p);
      expect(raster.iccProfile).toBeDefined();
      expect(Buffer.from(raster.iccProfile as Uint8Array).equals(getStandardSrgbIccProfile())).toBe(true);
      const alternate = raster.spots[0]?.alternate;
      expect(alternate?.model).toBe('lab');
      if (alternate?.model === 'lab') {
        const pure = srgbToLabD50({ r: 255, g: 0, b: 0 });
        expect(Math.abs(alternate.lab.l - pure.l)).toBeLessThan(0.5);
        expect(Math.abs(alternate.lab.a - pure.a)).toBeLessThan(0.5);
        expect(Math.abs(alternate.lab.b - pure.b)).toBeLessThan(0.5);
      }
    });
  });

  it('passes embedded ICC to duotone parsing so metadata and raster alternates match', async () => {
    const duotone = buildDuotoneBlock([
      {
        name: 'RGBSpot',
        color: { c: 0, m: 0, y: 0, k: 0 },
        rgb: { r: 255, g: 0, b: 0 },
        curve: Array(13).fill(500),
      },
    ]);
    const psd = buildPsd({
      width: 1,
      height: 1,
      channels: 1,
      depth: 8,
      colorMode: 8,
      colorModeData: duotone,
      irbBlocks: irbBlock(0x040f, Array.from(getStandardSrgbIccProfile())),
      compression: 0,
      imageData: [0],
    });
    const raster = parsePsdSpotRasterBytes(psd);
    expect(raster.iccProfile).toBeDefined();
    expect(Buffer.from(raster.iccProfile as Uint8Array).equals(getStandardSrgbIccProfile())).toBe(true);
    const rasterAlternate = raster.duotone?.inks[0]?.alternate;
    const meta = await readSpotRasterMetadata(psd, { strict: true });
    const metadataAlternate = meta?.spotChannels[0]?.alternate;
    expect(rasterAlternate).toEqual(metadataAlternate);
    // Exact ICC conversion result (not the unprofiled srgbToLabD50 fallback).
    const pure = srgbToLabD50({ r: 255, g: 0, b: 0 });
    expect(rasterAlternate?.model).toBe('lab');
    if (rasterAlternate?.model !== 'lab') throw new Error('Expected Lab alternate');
    const differsFromFallback = Math.abs(rasterAlternate.lab.l - pure.l) > 1e-6
      || Math.abs(rasterAlternate.lab.a - pure.a) > 1e-6
      || Math.abs(rasterAlternate.lab.b - pure.b) > 1e-6;
    expect(differsFromFallback).toBe(true);
  });

  it('exposes TIFF tag 34675 ICC profile on the parsed raster', async () => {
    const profile = getStandardSrgbIccProfile();
    const spotComponents = cmykToComponents({ c: 0, m: 200, y: 200, k: 0 });
    const tif = buildTiff(
      true,
      [
        { tag: 256, type: 4, values: [1] },
        { tag: 257, type: 4, values: [1] },
        { tag: 258, type: 3, values: [8] },
        { tag: 259, type: 3, values: [1] },
        { tag: 262, type: 3, values: [5] },
        { tag: 277, type: 3, values: [5] },
        { tag: 278, type: 4, values: [1] },
        { tag: 284, type: 3, values: [1] },
        { tag: 332, type: 3, values: [1] },
        { tag: 34377, type: 7, bytes: irbBlock(0x0435, displayInfoV2([
          { colorSpace: 2, c: spotComponents, opacity: 100, kind: 2 },
        ])) },
        { tag: 34675, type: 7, bytes: Array.from(profile) },
      ],
      [0, 0, 0, 0, 0],
    );
    await withFixture('tiff-icc', 'tif', tif, async (p) => {
      const raster = await parseTiffSpotRaster(p);
      expect(raster.spots).toHaveLength(1);
      expect(raster.iccProfile).toBeDefined();
      expect(Buffer.from(raster.iccProfile as Uint8Array).equals(profile)).toBe(true);
    });
  });

  it('rejects Book Color (id >= 10) with structured unsupportedColorSpaceId/channelName diagnostics', async () => {
    const irb = [
      ...irbBlock(0x0435, displayInfoV2([{
        colorSpace: 10,
        c: [100, 200, 300, 400],
        opacity: 100,
        kind: 2,
      }])),
      ...irbBlock(0x0415, unicodeNames(['PANTONE 185 C'])),
    ];
    const psd = buildPsd({
      width: 1,
      height: 1,
      channels: 4,
      depth: 8,
      colorMode: 3,
      irbBlocks: irb,
      compression: 0,
      imageData: [0, 0, 0, 0],
    });
    await withFixture('book-color', 'psd', psd, async (p) => {
      await expect(parsePsdSpotRaster(p)).rejects.toMatchObject({
        name: 'UnsupportedSpotColorSpaceError',
        unsupportedColorSpaceId: 10,
        channelName: 'PANTONE 185 C',
      });
      try {
        parsePsdSpotRasterBytes(psd);
      } catch (error) {
        expect(error).toBeInstanceOf(UnsupportedSpotColorSpaceError);
        const diagnostic = (error as UnsupportedSpotColorSpaceError).diagnostic;
        expect(diagnostic.code).toBe('unsupported-color-space-id');
        expect(diagnostic.unsupportedColorSpaceId).toBe(10);
        expect(diagnostic.channelName).toBe('PANTONE 185 C');
      }
    });
  });
});

describe('WU-12-10 untagged spot alternate fail-closed policy', () => {
  const buildUntaggedSpotPsd = (
    colorSpace: number,
    components: [number, number, number, number],
  ): Uint8Array => buildPsd({
    width: 1,
    height: 1,
    channels: 4,
    depth: 8,
    colorMode: 3,
    irbBlocks: [
      ...irbBlock(0x0435, displayInfoV2([{
        colorSpace,
        c: components,
        opacity: 100,
        kind: 2,
      }])),
      ...irbBlock(0x0415, unicodeNames(['UntaggedSpot'])),
    ],
    compression: 0,
    imageData: [0, 0, 0, 0],
  });

  it.each([
    ['RGB', 0, [65535, 0, 0, 0] as [number, number, number, number], { r: 255, g: 0, b: 0 }],
    ['HSB', 1, [0, 65535, 65535, 0] as [number, number, number, number], { r: 255, g: 0, b: 0 }],
    ['Grayscale', 8, [10000, 0, 0, 0] as [number, number, number, number], { r: 255, g: 255, b: 255 }],
  ])(
    'rejects untagged %s alternate by default and converts only with explicit opt-in',
    async (_label, colorSpace, components, rgb) => {
      const psd = buildUntaggedSpotPsd(colorSpace, components);
      expect(() => parsePsdSpotRasterBytes(psd)).toThrow(/assumeSrgbForUntaggedRgb|embedded ICC/);
      expect(() => parsePsdSpotRasterBytes(psd, '<memory>', { assumeSrgbForUntaggedRgb: true }))
        .not.toThrow();
      const raster = parsePsdSpotRasterBytes(psd, '<memory>', { assumeSrgbForUntaggedRgb: true });
      expect(raster.spots[0]?.alternate).toEqual({
        model: 'lab',
        lab: srgbToLabD50(rgb),
      });
      await withFixture(`untagged-${colorSpace}`, 'psd', psd, async (p) => {
        await expect(parsePsdSpotRaster(p)).rejects.toThrow(/assumeSrgbForUntaggedRgb|embedded ICC/);
        const viaOptIn = await parsePsdSpotRaster(p, { assumeSrgbForUntaggedRgb: true });
        expect(viaOptIn.spots[0]?.alternate).toEqual({ model: 'lab', lab: srgbToLabD50(rgb) });
      });
    },
  );

  it('rejects unsupported TIFF PhotometricInterpretation, 0x0 PSD, truncated TIFF strip, fixes 1-bit CMYK invert, and keeps IRB 1067 Lab (P35-T06, T07, T09..T12)', async () => {
    // P35-T06 & T07: unsupported TIFF PhotometricInterpretation (RGB=2, CIELab=8)
    for (const badPhoto of [2, 8]) {
      const tif = buildTiff(
        false,
        [
          { tag: 256, type: 3, values: [1] },
          { tag: 257, type: 3, values: [1] },
          { tag: 258, type: 3, values: [8, 8, 8] },
          { tag: 259, type: 3, values: [1] },
          { tag: 262, type: 3, values: [badPhoto] },
          { tag: 277, type: 3, values: [3] },
          { tag: 278, type: 3, values: [1] },
        ],
        [0, 0, 0],
      );
      await withFixture(`bad-photo-${badPhoto}`, 'tif', tif, async (p) => {
        await expect(parseTiffSpotRaster(p)).rejects.toThrow(
          new RegExp(`Unsupported TIFF PhotometricInterpretation ${badPhoto}`),
        );
      });
    }

    // P35-T09: IRB 0x042B (1067) Lab alternate takes priority over DisplayInfo CMYK
    const irb1067Lab = [
      ...irbBlock(0x0415, unicodeNames(['LabSpot'])),
      ...irbBlock(0x0435, displayInfoV2([{
        colorSpace: 2, // CMYK in DisplayInfo
        c: [0, 65535, 0, 0],
        opacity: 100,
        kind: 2, // spot channel
      }])),
      ...irbBlock(0x041d, [...be32(42)]),
      ...irbBlock(0x042b, [
        ...be16(1), // version
        ...be16(1), // count
        ...be32(42), // channelId
        ...be16(7), // Lab colorSpace
        ...be16(5000),
        ...be16(4000),
        ...be16(3000),
        ...be16(0),
      ]),
    ];
    const psd1067 = buildPsd({
      width: 1,
      height: 1,
      channels: 5,
      depth: 8,
      colorMode: 4,
      irbBlocks: irb1067Lab,
      compression: 0,
      imageData: [0, 0, 0, 0, 128],
    });
    const parsed1067 = parsePsdSpotRasterBytes(psd1067);
    expect(parsed1067.spots[0]?.alternate.model).toBe('lab');

    // P35-T10: 0x0 PSD rejected
    const zeroPsd = buildPsd({
      width: 0,
      height: 1,
      channels: 1,
      depth: 8,
      colorMode: 1,
      compression: 0,
      imageData: [],
    });
    expect(() => parsePsdSpotRasterBytes(zeroPsd)).toThrow(/Invalid PSD dimensions/);

    // P35-T11: 1-bit CMYK PSD inverts within 0..1 range, not 255/254
    const cmyk1Bit = buildPsd({
      width: 1,
      height: 1,
      channels: 4,
      depth: 1,
      colorMode: 4,
      compression: 0,
      imageData: [0x00, 0x80, 0x00, 0x80],
    });
    const parsed1Bit = parsePsdSpotRasterBytes(cmyk1Bit);
    expect((parsed1Bit.planes[0] as Uint8Array)[0]).toBe(1);
    expect((parsed1Bit.planes[1] as Uint8Array)[0]).toBe(0);

    // P35-T12: truncated TIFF strip range rejected
    const truncTiff = buildTiff(
      false,
      [
        { tag: 256, type: 3, values: [1] },
        { tag: 257, type: 3, values: [1] },
        { tag: 258, type: 3, values: [8] },
        { tag: 259, type: 3, values: [1] },
        { tag: 262, type: 3, values: [1] },
        { tag: 277, type: 3, values: [1] },
        { tag: 278, type: 3, values: [1] },
      ],
      [0],
      { stripByteCounts: [9999] },
    );
    await withFixture('trunc-strip', 'tif', truncTiff, async (p) => {
      await expect(parseTiffSpotRaster(p)).rejects.toThrow(/exceeds file size/);
    });
  });

  it('guards PSD/PSB layerInfoLen=0/1, large layer section skip, TIFF Predictor/Planar/Photometric, and metadata parity (P36-T14..T20)', async () => {
    const spotIrb = [
      ...irbBlock(
        0x0435,
        displayInfoV2([{ colorSpace: 2, c: cmykToComponents(PANTONE_185_CMYK), opacity: 100, kind: 2 }]),
      ),
      ...irbBlock(0x0415, unicodeNames(['Spot1'])),
    ];

    // P36-T14: PSD with layerInfoLen = 0 followed by 0xffff must NOT detect transparency
    const psdZeroLayerInfo = buildPsd({
      width: 2,
      height: 2,
      channels: 5,
      depth: 8,
      colorMode: 4,
      irbBlocks: spotIrb,
      layerMask: [0x00, 0x00, 0x00, 0x00, 0xff, 0xff, 0x00, 0x00],
      compression: 0,
      imageData: new Array(2 * 2 * 5).fill(0),
    });
    const parsedZero = parsePsdSpotRasterBytes(psdZeroLayerInfo);
    expect(parsedZero.spots).toHaveLength(1);
    expect(parsedZero.alphaChannels).toHaveLength(0);

    // P36-T14b: PSD with layerInfoLen = 1 followed by 0xffff must NOT detect transparency
    const psdOneLayerInfo = buildPsd({
      width: 2,
      height: 2,
      channels: 5,
      depth: 8,
      colorMode: 4,
      irbBlocks: spotIrb,
      layerMask: [0x00, 0x00, 0x00, 0x01, 0xff, 0xff, 0x00, 0x00],
      compression: 0,
      imageData: new Array(2 * 2 * 5).fill(0),
    });
    const parsedOne = parsePsdSpotRasterBytes(psdOneLayerInfo);
    expect(parsedOne.spots).toHaveLength(1);
    expect(parsedOne.alphaChannels).toHaveLength(0);

    // P36-T14c: PSB (version 2) with layerInfoLen = 0n followed by 0xffff must NOT detect transparency
    const psbLayerSection = [0, 0, 0, 0, 0, 0, 0, 0, 0xff, 0xff, 0, 0];
    const psbZeroLayerInfo = Uint8Array.from([
      ...ascii('8BPS'),
      ...be16(2),
      0, 0, 0, 0, 0, 0,
      ...be16(5),
      ...be32(1),
      ...be32(1),
      ...be16(8),
      ...be16(4),
      ...be32(0),
      ...be32(spotIrb.length), ...spotIrb,
      0, 0, 0, 0, ...be32(psbLayerSection.length), ...psbLayerSection,
      ...be16(0),
      0, 0, 0, 0, 0,
    ]);
    const parsedPsbZero = parsePsdSpotRasterBytes(psbZeroLayerInfo);
    expect(parsedPsbZero.spots).toHaveLength(1);
    expect(parsedPsbZero.alphaChannels).toHaveLength(0);

    // P36-T15: large layer/mask section (256 KiB) skips remainder cleanly in both parse & metadata
    const largeLayerSection = new Array<number>(256 * 1024).fill(0);
    const largePsd = buildPsd({
      width: 1,
      height: 1,
      channels: 5,
      depth: 8,
      colorMode: 4,
      irbBlocks: spotIrb,
      layerMask: largeLayerSection,
      compression: 0,
      imageData: [0, 0, 0, 0, 128],
    });
    expect(parsePsdSpotRasterBytes(largePsd).spots).toHaveLength(1);
    const largeMeta = await readSpotRasterMetadata(largePsd, { strict: true });
    expect(largeMeta?.spotChannels).toHaveLength(1);

    // P36-T16: unsupported TIFF Predictor (3, 99) rejected
    for (const badPredictor of [3, 99]) {
      const tif = buildTiff(
        false,
        [
          { tag: 256, type: 3, values: [1] },
          { tag: 257, type: 3, values: [1] },
          { tag: 258, type: 3, values: [8] },
          { tag: 259, type: 3, values: [1] },
          { tag: 262, type: 3, values: [1] },
          { tag: 277, type: 3, values: [1] },
          { tag: 278, type: 3, values: [1] },
          { tag: 317, type: 3, values: [badPredictor] },
        ],
        [0],
      );
      await withFixture(`bad-pred-${badPredictor}`, 'tif', tif, async (p) => {
        await expect(parseTiffSpotRaster(p)).rejects.toThrow(/Unsupported TIFF Predictor/);
      });
    }

    // P36-T17: unsupported TIFF PlanarConfiguration (0, 3) rejected
    for (const badPlanar of [0, 3]) {
      const tif = buildTiff(
        false,
        [
          { tag: 256, type: 3, values: [1] },
          { tag: 257, type: 3, values: [1] },
          { tag: 258, type: 3, values: [8] },
          { tag: 259, type: 3, values: [1] },
          { tag: 262, type: 3, values: [1] },
          { tag: 277, type: 3, values: [1] },
          { tag: 278, type: 3, values: [1] },
          { tag: 284, type: 3, values: [badPlanar] },
        ],
        [0],
      );
      await withFixture(`bad-planar-${badPlanar}`, 'tif', tif, async (p) => {
        await expect(parseTiffSpotRaster(p)).rejects.toThrow(/Unsupported TIFF PlanarConfiguration/);
      });
    }

    // P36-T18: readSpotRasterMetadata rejects RGB TIFF (Photometric=2) in strict mode
    const rgbTiff = buildTiff(
      false,
      [
        { tag: 256, type: 3, values: [1] },
        { tag: 257, type: 3, values: [1] },
        { tag: 258, type: 3, values: [8, 8, 8] },
        { tag: 259, type: 3, values: [1] },
        { tag: 262, type: 3, values: [2] },
        { tag: 277, type: 3, values: [3] },
        { tag: 278, type: 3, values: [1] },
      ],
      [0, 0, 0],
    );
    await expect(readSpotRasterMetadata(rgbTiff, { strict: true })).rejects.toThrow(
      /Unsupported TIFF PhotometricInterpretation 2/,
    );
    expect(await readSpotRasterMetadata(rgbTiff)).toBeNull();

    // P36-T19: readSpotRasterMetadata rejects 0x0 / 0x4 / 4x0 PSD in strict mode
    for (const [w, h] of [
      [0, 0],
      [0, 4],
      [4, 0],
    ] as const) {
      const zeroMetaPsd = buildPsd({
        width: w,
        height: h,
        channels: 1,
        depth: 8,
        colorMode: 1,
        compression: 0,
        imageData: [],
      });
      await expect(readSpotRasterMetadata(zeroMetaPsd, { strict: true })).rejects.toThrow(
        /Invalid PSD dimensions/,
      );
      expect(await readSpotRasterMetadata(zeroMetaPsd)).toBeNull();
    }

    // P36-T20a: readSpotRasterMetadata rejects Grayscale+Spot PSD in strict mode
    const graySpotPsd = buildPsd({
      width: 1,
      height: 1,
      channels: 2,
      depth: 8,
      colorMode: 1,
      irbBlocks: spotIrb,
      compression: 0,
      imageData: [0, 128],
    });
    await expect(readSpotRasterMetadata(graySpotPsd, { strict: true })).rejects.toThrow(
      /Grayscale PSD with spot channels is not supported/,
    );
    expect(await readSpotRasterMetadata(graySpotPsd)).toBeNull();

    // P36-T20b: readSpotRasterMetadata rejects truncated PSD layer section in strict mode
    const truncLayerPsd = buildPsd({
      width: 1,
      height: 1,
      channels: 4,
      depth: 8,
      colorMode: 4,
      compression: 0,
      imageData: [0, 0, 0, 0],
    });
    // Overwrite PSD layer/mask length (offset: 26 + 4 + 4 = 34) with 99999
    const tv = new DataView(truncLayerPsd.buffer);
    tv.setUint32(34, 99999, false);
    await expect(readSpotRasterMetadata(truncLayerPsd, { strict: true })).rejects.toThrow(
      /exceeds file/,
    );
    expect(await readSpotRasterMetadata(truncLayerPsd)).toBeNull();
  });

  it('shares PSD and TIFF header validation between full parsers and metadata readers (P37-T14, P37-T15)', async () => {
    // P37-T14: PSD depth=32, colorMode=7 (Multichannel), channel count < colorChannels
    const badDepthPsd = buildPsd({
      width: 1,
      height: 1,
      channels: 1,
      depth: 32,
      colorMode: 1,
      compression: 0,
      imageData: [],
    });
    await expect(readSpotRasterMetadata(badDepthPsd, { strict: true })).rejects.toThrow(
      /Unsupported PSD depth 32/,
    );
    expect(await readSpotRasterMetadata(badDepthPsd)).toBeNull();

    const badModePsd = buildPsd({
      width: 1,
      height: 1,
      channels: 1,
      depth: 8,
      colorMode: 7,
      compression: 0,
      imageData: [],
    });
    await expect(readSpotRasterMetadata(badModePsd, { strict: true })).rejects.toThrow(
      /Unsupported PSD colour mode 7/,
    );
    expect(await readSpotRasterMetadata(badModePsd)).toBeNull();

    const badChPsd = buildPsd({
      width: 1,
      height: 1,
      channels: 2,
      depth: 8,
      colorMode: 4,
      compression: 0,
      imageData: [],
    });
    await expect(readSpotRasterMetadata(badChPsd, { strict: true })).rejects.toThrow(
      /PSD channel count 2 < colour channels 4/,
    );
    expect(await readSpotRasterMetadata(badChPsd)).toBeNull();

    // P37-T15: TIFF PlanarConfiguration=3, Predictor=3, BitsPerSample=32, SEPARATED samples<4
    const makeTiffMeta = (entries: Array<{ tag: number; type: number; values: number[] }>): Uint8Array =>
      buildTiff(
        false,
        [
          { tag: 256, type: 3, values: [1] },
          { tag: 257, type: 3, values: [1] },
          { tag: 259, type: 3, values: [1] },
          { tag: 278, type: 3, values: [1] },
          ...entries,
        ],
        [0],
      );

    const badPlanarTiff = makeTiffMeta([
      { tag: 258, type: 3, values: [8] },
      { tag: 262, type: 3, values: [1] },
      { tag: 277, type: 3, values: [1] },
      { tag: 284, type: 3, values: [3] },
    ]);
    await expect(readSpotRasterMetadata(badPlanarTiff, { strict: true })).rejects.toThrow(
      /Unsupported TIFF PlanarConfiguration 3/,
    );
    expect(await readSpotRasterMetadata(badPlanarTiff)).toBeNull();

    const badPredTiff = makeTiffMeta([
      { tag: 258, type: 3, values: [8] },
      { tag: 262, type: 3, values: [1] },
      { tag: 277, type: 3, values: [1] },
      { tag: 317, type: 3, values: [3] },
    ]);
    await expect(readSpotRasterMetadata(badPredTiff, { strict: true })).rejects.toThrow(
      /Unsupported TIFF Predictor 3/,
    );
    expect(await readSpotRasterMetadata(badPredTiff)).toBeNull();

    const badBpcTiff = makeTiffMeta([
      { tag: 258, type: 3, values: [32] },
      { tag: 262, type: 3, values: [1] },
      { tag: 277, type: 3, values: [1] },
    ]);
    await expect(readSpotRasterMetadata(badBpcTiff, { strict: true })).rejects.toThrow(
      /Unsupported TIFF bits-per-sample 32/,
    );
    expect(await readSpotRasterMetadata(badBpcTiff)).toBeNull();

    const badSamplesTiff = makeTiffMeta([
      { tag: 258, type: 3, values: [8, 8] },
      { tag: 262, type: 3, values: [5] },
      { tag: 277, type: 3, values: [2] },
    ]);
    await expect(readSpotRasterMetadata(badSamplesTiff, { strict: true })).rejects.toThrow(
      /TIFF samples-per-pixel 2 < process channels 4/,
    );
    expect(await readSpotRasterMetadata(badSamplesTiff)).toBeNull();
  });

  it('parses unpadded IRB 1006 Pascal channel names including trailing empty name and keeps IRB 1045 priority (P39-T02)', () => {
    const pascalSeries = (names: string[]): Bytes => {
      const out: Bytes = [];
      for (const n of names) {
        const bytes = ascii(n);
        out.push(bytes.length, ...bytes);
      }
      return out;
    };

    // 1. Even + odd lengths back-to-back without per-string padding
    const expectedNames = ['Spot', 'Gold', 'Red', 'PANTONE 185 C'];
    const irb1006Only = [
      ...irbBlock(
        0x0435,
        displayInfoV2(
          expectedNames.map(() => ({
            colorSpace: 2,
            c: cmykToComponents(PANTONE_185_CMYK),
            opacity: 100,
            kind: 2,
          })),
        ),
      ),
      ...irbBlock(0x03ee, pascalSeries(expectedNames)),
    ];
    const psd1006 = buildPsd({
      width: 1,
      height: 1,
      channels: 4 + expectedNames.length,
      depth: 8,
      colorMode: 4,
      irbBlocks: irb1006Only,
      compression: 0,
      imageData: new Array(4 + expectedNames.length).fill(0),
    });
    const parsed1006 = parsePsdSpotRasterBytes(psd1006);
    expect(parsed1006.spots.map((s) => s.spotName)).toEqual(expectedNames);

    // 2. Trailing empty name (0x00) preserves channel count / alignment
    const irbWithEmpty = [
      ...irbBlock(
        0x0435,
        displayInfoV2([
          { colorSpace: 2, c: cmykToComponents(PANTONE_185_CMYK), opacity: 100, kind: 2 },
          { colorSpace: 2, c: cmykToComponents(PANTONE_185_CMYK), opacity: 100, kind: 2 },
        ]),
      ),
      ...irbBlock(0x03ee, pascalSeries(['Spot', ''])),
    ];
    const psdEmpty = buildPsd({
      width: 1,
      height: 1,
      channels: 6,
      depth: 8,
      colorMode: 4,
      irbBlocks: irbWithEmpty,
      compression: 0,
      imageData: new Array(6).fill(0),
    });
    const parsedEmpty = parsePsdSpotRasterBytes(psdEmpty);
    expect(parsedEmpty.spots).toHaveLength(2);
    expect(parsedEmpty.spots[0]?.spotName).toBe('Spot');

    // 3. Truncated IRB 1006 payload throws
    const psdTrunc1006 = buildPsd({
      width: 1,
      height: 1,
      channels: 5,
      depth: 8,
      colorMode: 4,
      irbBlocks: irbBlock(0x03ee, [10, 0x41, 0x42]),
      compression: 0,
      imageData: new Array(5).fill(0),
    });
    expect(() => parsePsdSpotRasterBytes(psdTrunc1006)).toThrow(/truncated|Unexpected end|exceeds/i);

    // 4. IRB 1045 (UnicodeAlphaNames) takes priority over IRB 1006
    const irbBoth = [
      ...irbBlock(
        0x0435,
        displayInfoV2([
          { colorSpace: 2, c: cmykToComponents(PANTONE_185_CMYK), opacity: 100, kind: 2 },
        ]),
      ),
      ...irbBlock(0x03ee, pascalSeries(['LegacyName'])),
      ...irbBlock(0x0415, unicodeNames(['UnicodePriority'])),
    ];
    const psdBoth = buildPsd({
      width: 1,
      height: 1,
      channels: 5,
      depth: 8,
      colorMode: 4,
      irbBlocks: irbBoth,
      compression: 0,
      imageData: new Array(5).fill(0),
    });
    const parsedBoth = parsePsdSpotRasterBytes(psdBoth);
    expect(parsedBoth.spots.map((s) => s.spotName)).toEqual(['UnicodePriority']);
  });

  it('decodes multi-row TIFF PackBits with literal, repeat, and no-op runs (P40-T01)', async () => {
    // 8-bit grayscale, 4x3: row0=literal, row1=repeat, row2=no-op + literal
    const width = 4;
    const height = 3;
    const row0Exact = [3, 10, 20, 30, 40]; // header 3 -> 4 literal bytes
    const row1 = [0xfe, 77, 0, 88]; // repeat 77x3 (header -2), literal 88 (header 0)
    const row2 = [0x80, 0xfe, 5, 0x80, 0, 9]; // no-op, repeat 5x3, no-op, literal 9
    const tiff8Exact = buildTiff(
      true,
      [
        { tag: 256, type: 4, values: [width] },
        { tag: 257, type: 4, values: [height] },
        { tag: 258, type: 3, values: [8] },
        { tag: 259, type: 3, values: [32773] },
        { tag: 262, type: 3, values: [0] }, // WhiteIsZero: raw value = ink density
        { tag: 277, type: 3, values: [1] },
        { tag: 278, type: 4, values: [height] },
      ],
      [...row0Exact, ...row1, ...row2],
    );
    await withFixture('packbits-multirow-8-exact', 'tif', tiff8Exact, async (p) => {
      const parsed = await parseTiffSpotRaster(p);
      expect(Array.from(parsed.planes[0] as Uint8Array)).toEqual([
        10, 20, 30, 40,
        77, 77, 77, 88,
        5, 5, 5, 9,
      ]);
    });

    // 16-bit grayscale, 2x3 (rowBytes = 4)
    const raw16 = new Uint8Array([
      0x11, 0x22, 0x33, 0x44,
      0xaa, 0xaa, 0xaa, 0x55,
      0x00, 0x01, 0x00, 0x02,
    ]);
    const packed16 = packBitsEncodeRows(raw16, 4);
    const tiff16 = buildTiff(
      false,
      [
        { tag: 256, type: 4, values: [2] },
        { tag: 257, type: 4, values: [3] },
        { tag: 258, type: 3, values: [16] },
        { tag: 259, type: 3, values: [32773] },
        { tag: 262, type: 3, values: [0] }, // WhiteIsZero: raw value = ink density
        { tag: 277, type: 3, values: [1] },
        { tag: 278, type: 4, values: [3] },
      ],
      packed16,
    );
    await withFixture('packbits-multirow-16', 'tif', tiff16, async (p) => {
      const parsed = await parseTiffSpotRaster(p);
      expect(Array.from(parsed.planes[0] as Uint16Array)).toEqual([
        0x1122, 0x3344,
        0xaaaa, 0xaa55,
        0x0001, 0x0002,
      ]);
    });
  });

  it('decodes PSD IRB 1006 Pascal strings using MacRoman encoding (P40-T02)', () => {
    // 0xA8 -> ®, 0xAA -> ™, 0x8E -> é
    const irb1006Bytes = [
      9, 0x42, 0x72, 0x61, 0x6e, 0x64, 0xa8, 0xaa, 0x20, 0x8e, // "Brand®™ é"
    ];
    const psd = buildPsd({
      width: 1,
      height: 1,
      channels: 5,
      depth: 8,
      colorMode: 4,
      irbBlocks: [
        ...irbBlock(
          0x0435,
          displayInfoV2([
            { colorSpace: 2, c: cmykToComponents(PANTONE_185_CMYK), opacity: 100, kind: 2 },
          ]),
        ),
        ...irbBlock(0x03ee, irb1006Bytes),
      ],
      compression: 0,
      imageData: new Array(5).fill(0),
    });
    const parsed = parsePsdSpotRasterBytes(psd);
    expect(parsed.spots[0]?.spotName).toBe('Brand®™ é');
  });

  it('decodes large IRB 1045 UnicodeAlphaNames without stack overflow (P41 / IMG-A1)', () => {
    const unitCount = 200_000;
    const payload = new Uint8Array(4 + unitCount * 2);
    const dv = new DataView(payload.buffer);
    dv.setUint32(0, unitCount, false);
    for (let i = 0; i < unitCount; i += 1) {
      dv.setUint16(4 + i * 2, 0x0041, false); // 'A'
    }
    const psd = buildPsd({
      width: 1,
      height: 1,
      channels: 5,
      depth: 8,
      colorMode: 4,
      irbBlocks: [
        ...irbBlock(
          0x0435,
          displayInfoV2([
            { colorSpace: 2, c: cmykToComponents(PANTONE_185_CMYK), opacity: 100, kind: 2 },
          ]),
        ),
        ...irbBlock(0x0415, Array.from(payload)),
      ],
      compression: 0,
      imageData: new Array(5).fill(0),
    });
    const parsed = parsePsdSpotRasterBytes(psd);
    expect(parsed.spots[0]?.spotName.length).toBe(unitCount);
    expect(parsed.spots[0]?.spotName.startsWith('AAAA')).toBe(true);
  });

  it('parses TIFF 6.0 signed/float/IFD metadata tags and skips unknown extension types (P41 / IMG-A2)', async () => {
    const floatBytes = new Uint8Array(4);
    new DataView(floatBytes.buffer).setFloat32(0, 1.5, true);
    const doubleBytes = new Uint8Array(8);
    new DataView(doubleBytes.buffer).setFloat64(0, 2.25, true);
    const tiff = buildTiff(
      true,
      [
        { tag: 256, type: 4, values: [2] },
        { tag: 257, type: 4, values: [1] },
        { tag: 258, type: 3, values: [8, 8, 8, 8, 8] },
        { tag: 259, type: 3, values: [1] },
        { tag: 262, type: 3, values: [5] },
        { tag: 277, type: 3, values: [5] },
        { tag: 278, type: 4, values: [1] },
        { tag: 333, type: 2, ascii: 'Cyan\0Magenta\0Yellow\0Black\0SpotOne' },
        { tag: 338, type: 3, values: [0] },
        { tag: 339, type: 3, values: [1, 1, 1, 1, 1] },
        { tag: 332, type: 3, values: [1] },
        { tag: 50001, type: 8, values: [0xfffe] }, // SSHORT -2
        { tag: 50002, type: 9, values: [0xfffffffc] }, // SLONG -4
        { tag: 50003, type: 10, values: [0xffffffff, 2] }, // SRATIONAL -1/2
        { tag: 50004, type: 11, bytes: Array.from(floatBytes) }, // FLOAT
        { tag: 50005, type: 12, bytes: Array.from(doubleBytes) }, // DOUBLE
        { tag: 50006, type: 13, values: [8] }, // IFD offset
        { tag: 50007, type: 99, values: [1234] }, // unknown extension type -> skip
        { tag: 34377, type: 7, bytes: irbBlock(0x0435, displayInfoV2([{ colorSpace: 2, c: cmykToComponents(PANTONE_185_CMYK), opacity: 100, kind: 2 }])) },
      ],
      new Array(10).fill(0),
    );
    await withFixture('tiff-ext-types', 'tif', tiff, async (p) => {
      const parsed = await parseTiffSpotRaster(p);
      expect(parsed.spots).toHaveLength(1);
      expect(parsed.spots[0]?.spotName).toBe('SpotOne');
    });
  });
});
