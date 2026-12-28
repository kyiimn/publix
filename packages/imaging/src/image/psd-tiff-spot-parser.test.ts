import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  evaluateDuotoneCurve,
  isSpotRasterExtension,
  parsePsdSpotRaster,
  parseSpotRaster,
  parseTiffSpotRaster,
  readSpotRasterMetadata,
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
): Uint8Array => {
  const u16 = littleEndian ? le16 : be16;
  const u32 = littleEndian ? le32 : be32;
  const ifdOffset = 8;
  const allEntries: TiffEntrySpec[] = [
    ...entries,
    { tag: 273, type: 4, values: [0] }, // StripOffsets (patched below)
    { tag: 279, type: 4, values: [0] }, // StripByteCounts (patched below)
  ];
  const count = allEntries.length;
  const ifdSize = 2 + count * 12 + 4;

  // Resolve entries and compute out-of-line area size.
  const resolved: Array<{ tag: number; type: number; count: number; raw: Bytes; total: number }> = [];
  let outOfLineSize = 0;
  for (const e of allEntries) {
    const sz = tiffTypeSize(e.type);
    let count: number;
    let raw: Bytes;
    if (e.type === 2) {
      raw = [...ascii(e.ascii ?? ''), 0];
      count = raw.length;
    } else if (e.type === 1 || e.type === 7) {
      raw = e.bytes ?? [];
      count = raw.length;
    } else {
      const vals = e.values ?? [];
      raw = [];
      for (const v of vals) raw.push(...(e.type === 3 ? u16(v) : u32(v)));
      count = vals.length;
    }
    const total = sz * count;
    resolved.push({ tag: e.tag, type: e.type, count, raw, total });
    if (total > 4) outOfLineSize += total;
  }

  const stripOffset = ifdOffset + ifdSize + outOfLineSize;

  // Emit IFD + out-of-line data.
  const ifd: Bytes = [...u16(count)];
  const outOfLine: Bytes = [];
  for (const r of resolved) {
    const isStripOffset = r.tag === 273;
    const isStripCount = r.tag === 279;
    if (isStripOffset) {
      ifd.push(...u16(273), ...u16(4), ...u32(1), ...u32(stripOffset));
      continue;
    }
    if (isStripCount) {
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
});
