import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { IMAGING_EXEC_OPTIONS } from '../lib/index.js';

type ExecFileCall = { command: string; args: readonly string[]; options: unknown };

const mocks = vi.hoisted(() => ({
  calls: [] as ExecFileCall[],
  impl: async (_cmd: string, _args: readonly string[], _opts?: unknown): Promise<{ stdout: string; stderr: string }> => ({ stdout: '', stderr: '' }),
}));

vi.mock('node:child_process', async () => {
  const { promisify } = await import('node:util');
  const execFile = (): void => {
    throw new Error('callback form not expected in tests');
  };
  const execFileCustom = async (cmd: string, args: readonly string[], opts?: unknown): Promise<{ stdout: string; stderr: string }> => {
    mocks.calls.push({ command: cmd, args, options: opts });
    return mocks.impl(cmd, args, opts);
  };
  (execFile as unknown as Record<symbol, unknown>)[promisify.custom] = execFileCustom;
  return { execFile };
});

const { getImageMetaExtended } = await import('./image-meta-extended.js');

beforeEach(() => {
  mocks.calls.length = 0;
  mocks.impl = async () => ({ stdout: '', stderr: '' });
});

describe('getImageMetaExtended', () => {
  it('classifies CMYK, Gray and sRGB colorspaces via execFile with timeout and maxBuffer', async () => {
    mocks.impl = async () => ({ stdout: '847|448|300|300|CMYK', stderr: '' });
    await expect(getImageMetaExtended('/in.eps')).resolves.toEqual({
      width: 847, height: 448, dpi: 300, colorType: 'CMYK',
    });
    expect(mocks.calls[0]).toEqual({
      command: 'magick',
      args: ['identify', '-format', '%w|%h|%x|%y|%[colorspace]', '/in.eps[0]'],
      options: IMAGING_EXEC_OPTIONS,
    });

    mocks.impl = async () => ({ stdout: '100|200|72|72|Gray', stderr: '' });
    await expect(getImageMetaExtended('/in.eps')).resolves.toEqual({
      width: 100, height: 200, dpi: 72, colorType: 'GRAY',
    });

    mocks.impl = async () => ({ stdout: '100|200|72|72|sRGB', stderr: '' });
    await expect(getImageMetaExtended('/in.eps')).resolves.toEqual({
      width: 100, height: 200, dpi: 72, colorType: 'RGB',
    });
  });

  it('classifies GrayScale as GRAY', async () => {
    mocks.impl = async () => ({ stdout: '100|200|72|72|GrayScale', stderr: '' });
    await expect(getImageMetaExtended('/in.eps')).resolves.toEqual({
      width: 100, height: 200, dpi: 72, colorType: 'GRAY',
    });
  });

  it('defaults to RGB when the colorspace part is missing', async () => {
    mocks.impl = async () => ({ stdout: '847|448|300|300', stderr: '' });
    await expect(getImageMetaExtended('/in.eps')).resolves.toEqual({
      width: 847, height: 448, dpi: 300, colorType: 'RGB',
    });
  });

  it('converts centimeter resolution to dpi', async () => {
    mocks.impl = async () => ({ stdout: '100|200|118.11centimeter|118.11centimeter|CMYK', stderr: '' });
    await expect(getImageMetaExtended('/in.eps')).resolves.toEqual({
      width: 100, height: 200, dpi: 300, colorType: 'CMYK',
    });
  });

  it('passes paths with spaces and shell metacharacters literally', async () => {
    mocks.impl = async () => ({ stdout: '10|20|72|72|CMYK', stderr: '' });
    const tricky = '/tmp/dir $(id)/file `uname`.eps';
    await expect(getImageMetaExtended(tricky)).resolves.toEqual({
      width: 10, height: 20, dpi: 72, colorType: 'CMYK',
    });
    expect(mocks.calls[0]?.args[3]).toBe(`${tricky}[0]`);
  });

  it('returns 0 for negative or non-numeric dimensions', async () => {
    mocks.impl = async () => ({ stdout: '-10|-20|72|72|CMYK', stderr: '' });
    await expect(getImageMetaExtended('/in.eps')).resolves.toEqual({
      width: 0, height: 0, dpi: 72, colorType: 'CMYK',
    });
  });

  it('returns safe defaults on failure or unsafe path', async () => {
    mocks.impl = async () => {
      throw new Error('magick failed');
    };
    await expect(getImageMetaExtended('/in.eps')).resolves.toEqual({
      width: 0, height: 0, dpi: 72, colorType: 'RGB',
    });
    await expect(getImageMetaExtended('/bad\nin.eps')).resolves.toEqual({
      width: 0, height: 0, dpi: 72, colorType: 'RGB',
    });
  });
});

/* ------------------------------------------------------------------ */
/* Spot-raster metadata fixtures                                       */
/* ------------------------------------------------------------------ */

type Bytes = number[];

const be16 = (v: number): Bytes => [(v >> 8) & 0xff, v & 0xff];
const be32 = (v: number): Bytes => [(v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff];
const le16 = (v: number): Bytes => [v & 0xff, (v >> 8) & 0xff];
const le32 = (v: number): Bytes => [v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, (v >>> 24) & 0xff];
const ascii = (s: string): Bytes => Array.from(s, (c) => c.charCodeAt(0));

/** Build a 1-ink (monotone) 524-byte Photoshop duotone block. */
const buildDuotoneBlock = (name: string): Bytes => {
  const out: Bytes = [...be16(1), ...be16(1)];
  // ink 0: black CMYK (k=255 -> inverted u16: 65535,65535,65535,0).
  out.push(...be16(2), ...be16(65535), ...be16(65535), ...be16(65535), ...be16(0));
  for (let i = 1; i < 4; i += 1) out.push(...be16(0xffff), 0, 0, 0, 0, 0, 0, 0, 0);
  // ink names.
  const nameBytes = ascii(name);
  out.push(nameBytes.length, ...nameBytes, ...Array(64 - 1 - nameBytes.length).fill(0));
  for (let i = 1; i < 4; i += 1) out.push(0, ...Array(63).fill(0));
  // ink curves (28 bytes each).
  for (let i = 0; i < 4; i += 1) {
    for (let p = 0; p < 13; p += 1) out.push(...be16(500));
    out.push(...be16(0));
  }
  out.push(...be16(0));
  for (let i = 0; i < 11; i += 1) out.push(...Array(10).fill(0));
  return out;
};

/** Build a minimal duotone PSD (header + colour-mode data + empty IRB). */
const buildDuotonePsd = (): Uint8Array => {
  const duotone = buildDuotoneBlock('PANTONE 185 C');
  const header: Bytes = [
    ...ascii('8BPS'),
    ...be16(1),
    0, 0, 0, 0, 0, 0,
    ...be16(1), ...be32(1), ...be32(1), ...be16(8), ...be16(8),
  ];
  return Uint8Array.from([...header, ...be32(duotone.length), ...duotone, ...be32(0)]);
};

/** Build a minimal 1x1 8-bit grayscale TIFF (BlackIsZero, single strip). */
const buildGrayTiff = (): Uint8Array => {
  const entries: Array<[number, number, number, number[]]> = [
    [256, 4, 1, [1]],
    [257, 4, 1, [1]],
    [258, 3, 1, [8]],
    [259, 3, 1, [1]],
    [262, 3, 1, [1]],
    [277, 3, 1, [1]],
    [278, 4, 1, [1]],
    [273, 4, 1, [0]],
    [279, 4, 1, [1]],
  ];
  const count = entries.length;
  const stripOffset = 8 + 2 + count * 12 + 4;
  entries[7]![3] = [stripOffset];
  const ifd: Bytes = [...le16(count)];
  for (const [tag, type, cnt, vals] of entries) {
    const raw: Bytes = [];
    for (const v of vals) raw.push(...(type === 3 ? le16(v) : le32(v)));
    const field = [...raw];
    while (field.length < 4) field.push(0);
    ifd.push(...le16(tag), ...le16(type), ...le32(cnt), ...field.slice(0, 4));
  }
  ifd.push(...le32(0));
  return Uint8Array.from([0x49, 0x49, ...le16(42), ...le32(8), ...ifd, 128]);
};

/** Write bytes to a temp file, run the assertion, and clean up. */
const withFixture = async (
  name: string,
  ext: string,
  bytes: Uint8Array,
  fn: (p: string) => Promise<void>,
): Promise<void> => {
  const dir = await mkdtemp(join(tmpdir(), 'meta-'));
  const p = join(dir, `${name}.${ext}`);
  try {
    await writeFile(p, bytes);
    await fn(p);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
};

describe('getImageMetaExtended spot-raster metadata', () => {
  it('attaches isDuotone and spotChannels for a duotone PSD', async () => {
    mocks.impl = async () => ({ stdout: '100|200|300|300|Gray', stderr: '' });
    await withFixture('duotone', 'psd', buildDuotonePsd(), async (p) => {
      const meta = await getImageMetaExtended(p);
      expect(meta.colorType).toBe('GRAY');
      expect(meta.isDuotone).toBe(true);
      expect(meta.spotChannels).toHaveLength(1);
      expect(meta.spotChannels?.[0]?.spotName).toBe('PANTONE 185 C');
      expect(meta.spotChannels?.[0]?.sourceFormat).toBe('psd');
    });
  });

  it('attaches isGrayscaleOrBitmap for an 8-bit grayscale TIFF', async () => {
    mocks.impl = async () => ({ stdout: '1|1|72|72|Gray', stderr: '' });
    await withFixture('gray', 'tif', buildGrayTiff(), async (p) => {
      const meta = await getImageMetaExtended(p);
      expect(meta.isGrayscaleOrBitmap).toBe(true);
      expect(meta.spotChannels).toBeUndefined();
      expect(meta.isDuotone).toBeUndefined();
    });
  });

  it('omits spot fields for non-spot formats', async () => {
    mocks.impl = async () => ({ stdout: '100|200|72|72|sRGB', stderr: '' });
    const meta = await getImageMetaExtended('/in.eps');
    expect(meta).toEqual({ width: 100, height: 200, dpi: 72, colorType: 'RGB' });
    expect(meta.spotChannels).toBeUndefined();
    expect(meta.isDuotone).toBeUndefined();
    expect(meta.isGrayscaleOrBitmap).toBeUndefined();
  });
});
