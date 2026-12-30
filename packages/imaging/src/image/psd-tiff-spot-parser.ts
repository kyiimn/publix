/**
 * Lossless binary parsers for PSD/PSB and TIFF files that carry spot-color
 * channels (Spot Channels) or duotone ink definitions.
 *
 * This module is the "parser half" of WU-SC03-07. It reads the Photoshop
 * container formats directly (no ImageMagick) and returns planar channel
 * data with PDF ink polarity, so the downstream raster-to-PDF work unit can
 * embed `/DeviceN` / `/Separation` Image XObjects without colour loss.
 *
 * Polarity conventions are documented per-channel and are deliberate:
 *  - PSD/PSB colour planes (CMYK) are stored inverted (255 = no ink) and are
 *    flipped to PDF polarity (`max - raw`) on output.
 *  - PSD/PSB spot-channel planes are stored inverted (0 = solid) and are
 *    flipped to PDF tint polarity (`max - raw`) on output.
 *  - PSD/PSB alpha/transparency planes are stored straight (max = selected)
 *    and are returned verbatim.
 *  - Grayscale/duotone tone planes are stored 0 = black and are flipped to a
 *    density plane (0 = white, max = black).
 *  - TIFF separated CMYK planes use TIFF polarity (0 = no ink) and are
 *    returned verbatim; TIFF spot extra samples are inverted like PSD spots.
 *
 * @module image/psd-tiff-spot-parser
 */

import {
  createLogger,
  type CMYKColor,
  type InkType,
  type LabColor,
  type PlacedSpotInkInfo,
  type SpotAlternateSpec,
} from '@publix/core';
import { srgbToLabD50, transformRgbToLabWithIccSync } from '../color/index.js';

const logger = createLogger('psd-tiff-spot-parser');

/* ------------------------------------------------------------------ */
/* Exported constants                                                  */
/* ------------------------------------------------------------------ */

/** Adobe Photoshop colour-space identifiers used inside 10-byte colour records. */
export const PhotoshopColorSpace = {
  RGB: 0,
  HSB: 1,
  CMYK: 2,
  LAB: 7,
  GRAYSCALE: 8,
} as const;

/** Adobe Image Resource Block (8BIM) ids relevant to spot/alpha channel parsing. */
const IRB_ID = {
  RESOLUTION_INFO: 0x03ed,
  ALPHA_CHANNEL_NAMES: 0x03ee,
  DISPLAY_INFO_V1: 0x03ef,
  ALPHA_IDENTIFIERS: 0x041d,
  UNICODE_ALPHA_NAMES: 0x0415,
  ICC_PROFILE: 0x040f,
  ALTERNATE_DUOTONE_COLORS: 0x042a,
  ALTERNATE_SPOT_COLORS: 0x042b,
  DISPLAY_INFO_V2: 0x0435,
} as const;

/** TIFF tag numbers used by the parser. */
const TIFF_TAG = {
  IMAGE_WIDTH: 256,
  IMAGE_LENGTH: 257,
  BITS_PER_SAMPLE: 258,
  COMPRESSION: 259,
  PHOTOMETRIC: 262,
  STRIP_OFFSETS: 273,
  SAMPLES_PER_PIXEL: 277,
  ROWS_PER_STRIP: 278,
  STRIP_BYTE_COUNTS: 279,
  X_RESOLUTION: 282,
  Y_RESOLUTION: 283,
  PLANAR_CONFIGURATION: 284,
  RESOLUTION_UNIT: 296,
  PREDICTOR: 317,
  TILE_WIDTH: 322,
  TILE_LENGTH: 323,
  TILE_OFFSETS: 324,
  TILE_BYTE_COUNTS: 325,
  INK_SET: 332,
  INK_NAMES: 333,
  NUMBER_OF_INKS: 334,
  EXTRA_SAMPLES: 338,
  PHOTOSHOP_IRB: 34377,
  IMAGE_SOURCE_DATA: 37724,
  ICC_PROFILE: 34675,
} as const;

/** TIFF compression codes supported by this parser. */
const TIFF_COMPRESSION = {
  NONE: 1,
  LZW: 5,
  DEFLATE: 8,
  DEFLATE_OLD: 32946,
  PACK_BITS: 32773,
} as const;

/** TIFF PhotometricInterpretation values. */
const TIFF_PHOTOMETRIC = {
  WHITE_IS_ZERO: 0,
  BLACK_IS_ZERO: 1,
  SEPARATED: 5,
} as const;

/** PSD/PSB header colour modes. */
const PSD_COLOR_MODE = {
  BITMAP: 0,
  GRAYSCALE: 1,
  RGB: 3,
  CMYK: 4,
  MULTICHANNEL: 7,
  DUOTONE: 8,
  LAB: 9,
} as const;

/** PSD/PSB image-data compression codes. */
const PSD_COMPRESSION = {
  RAW: 0,
  RLE: 1,
} as const;

/**
 * Gray density abscissae (fractions of 0..1) of the 13 points in a Photoshop
 * duotone transfer curve.
 */
const DUOTONE_DENSITY_STEPS: readonly number[] = [
  0, 0.05, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 0.95, 1,
];

/** Size in bytes of the Photoshop Duotone Options color-mode-data block. */
const DUOTONE_BLOCK_SIZE = 524;

/* ------------------------------------------------------------------ */
/* Exported types                                                      */
/* ------------------------------------------------------------------ */

/** A Photoshop duotone transfer curve: 13 points at gray densities 0..100%. */
export type DuotoneTransferCurve = {
  /**
   * 13 ink-density values (0..1) at gray densities 0,5,10,20,…,90,95,100%.
   * `null` marks an omitted point (stored as -1); omitted points are skipped
   * by {@link evaluateDuotoneCurve}.
   */
  points: ReadonlyArray<number | null>;
};

/** A spot channel decoded from a PSD/PSB or TIFF extra channel. */
export type ParsedSpotChannel = {
  spotName: string;
  alternate: SpotAlternateSpec;
  solidity?: number;
  inkType?: InkType;
  /**
   * Index into {@link ParsedSpotRaster.planes} of this spot's tint plane
   * (PDF polarity: 0 = no ink, max = full ink).
   */
  planeIndex: number;
};

/** An alpha (selection / transparency) channel decoded from the raster. */
export type ParsedAlphaChannel = {
  /** Alpha plane (0 = empty, max = opaque/selected). */
  data: Uint8Array | Uint16Array;
  name?: string;
  /** True when this is the PSD composite transparency channel (not just a named alpha). */
  isTransparency: boolean;
  /** TIFF ExtraSamples == 1 means associated (premultiplied) alpha. */
  associated?: boolean;
};

/** A duotone ink with its name, alternate colour and transfer curve. */
export type ParsedDuotoneInk = {
  spotName: string;
  alternate: SpotAlternateSpec;
  curve: DuotoneTransferCurve;
  solidity?: number;
};

/** Lossless planar raster decoded from a PSD/PSB or TIFF spot-color file. */
export type ParsedSpotRaster = {
  format: 'psd' | 'tiff';
  width: number;
  height: number;
  /** Source resolution in pixels/inch when declared by the container. */
  dpi?: number;
  /** Embedded ICC profile bytes (PSD IRB 0x040F or TIFF tag 34675), when present. */
  iccProfile?: Uint8Array;
  /** Bits per component of the source raster: 1, 8, or 16. */
  bitsPerComponent: 1 | 8 | 16;
  /** `'cmyk'` (planes 0..3 CMYK then spots), `'rgb'`/`'lab'` (planes 0..2 base then spots), `'duotone'`, or `'grayscale'` (one tone plane). */
  mode: 'cmyk' | 'rgb' | 'lab' | 'duotone' | 'grayscale';
  /**
   * Planar channel data (length = width*height).
   * CMYK mode: first 4 planes are CMYK in PDF ink polarity (0 = no ink,
   * max = full ink); following planes are spot tint planes in PDF tint
   * polarity. RGB/Lab mode: first 3 planes are source RGB/Lab samples,
   * following planes are spot tint planes in PDF tint polarity. Duotone/grayscale:
   * one tone/density plane (0 = white/no density, max = black/full density).
   */
  planes: Array<Uint8Array | Uint16Array>;
  spots: ParsedSpotChannel[];
  duotone?: { inks: ParsedDuotoneInk[] };
  alphaChannels: ParsedAlphaChannel[];
};

/** Metadata-only summary of a spot-color raster (no pixel decoding). */
export type SpotRasterMetadata = {
  spotChannels: PlacedSpotInkInfo[];
  isDuotone: boolean;
  isGrayscaleOrBitmap: boolean;
};

/** Structured fail-closed diagnostic for unsupported Photoshop color-space ids. */
export type UnsupportedSpotColorSpaceDiagnostic = {
  code: 'unsupported-color-space-id';
  unsupportedColorSpaceId: number;
  channelName?: string;
  message: string;
};

/**
 * Explicit error raised when a PSD/TIFF spot alternate uses an unsupported
 * Photoshop color-space id (including Book Color ids >= 10). Carries structured
 * diagnostic fields so callers can surface the failure without silent data loss.
 */
export class UnsupportedSpotColorSpaceError extends Error {
  readonly diagnostic: UnsupportedSpotColorSpaceDiagnostic;
  get unsupportedColorSpaceId(): number {
    return this.diagnostic.unsupportedColorSpaceId;
  }
  get channelName(): string | undefined {
    return this.diagnostic.channelName;
  }
  constructor(colorSpace: number, channelName?: string) {
    const nameSuffix = channelName !== undefined && channelName !== '' ? ` for channel "${channelName}"` : '';
    const message = `Unsupported Adobe colour space ${colorSpace}${nameSuffix}`;
    super(message);
    this.name = 'UnsupportedSpotColorSpaceError';
    this.diagnostic = {
      code: 'unsupported-color-space-id',
      unsupportedColorSpaceId: colorSpace,
      ...(channelName !== undefined ? { channelName } : {}),
      message,
    };
  }
}

/**
 * Explicit error raised when an untagged RGB/HSB/Grayscale spot alternate
 * colour would otherwise require the unprofiled `srgbToLabD50` approximation.
 */
export class UntaggedSpotAlternateError extends Error {
  readonly colorSpace: number;
  readonly channelName?: string;
  constructor(colorSpace: number, channelName?: string) {
    const name =
      colorSpace === PhotoshopColorSpace.RGB
        ? 'RGB'
        : colorSpace === PhotoshopColorSpace.HSB
          ? 'HSB'
          : colorSpace === PhotoshopColorSpace.GRAYSCALE
            ? 'Grayscale'
            : `colour space ${colorSpace}`;
    const nameSuffix =
      channelName !== undefined && channelName !== ''
        ? ` for channel "${channelName}"`
        : '';
    super(
      `Untagged ${name} spot alternate colour${nameSuffix} requires an embedded ICC profile or assumeSrgbForUntaggedRgb: true`,
    );
    this.name = 'UntaggedSpotAlternateError';
    this.colorSpace = colorSpace;
    if (channelName !== undefined) this.channelName = channelName;
  }
}

/** Options shared by the PSD/TIFF spot-raster parser entry points. */
export type ParseSpotRasterOptions = {
  /**
   * Explicitly opt into interpreting untagged RGB/HSB/Grayscale spot alternate
   * colours as sRGB before converting to D50 Lab. Defaults to false
   * (fail-closed: an embedded ICC profile is required).
   */
  assumeSrgbForUntaggedRgb?: boolean;
};

/* ------------------------------------------------------------------ */
/* Internal types                                                      */
/* ------------------------------------------------------------------ */

/** A parsed DisplayInfo record (resource 1007 v1 or 1077 v2). */
type DisplayInfoRecord = {
  colorSpace: number;
  components: readonly [number, number, number, number];
  /** 0..100 (mapped to PDF /Solidities 0..1). */
  opacity: number;
  /** 0 = selected, 1 = protected, 2 = spot. */
  kind: number;
};

/** Structured result of parsing an 8BIM Image Resource Block section. */
type IrbResources = {
  /** Embedded ICC profile resource (PSD 0x040F) when present. */
  iccProfile?: Uint8Array;
  /** Pascal-string alpha channel names (resource 1006). */
  alphaNames: string[];
  /** UTF-16BE alpha channel names (resource 1045). */
  unicodeAlphaNames: string[];
  /** Legacy DisplayInfo records (resource 1007). */
  displayInfoV1: DisplayInfoRecord[];
  /** Current DisplayInfo records (resource 1077). */
  displayInfoV2: DisplayInfoRecord[];
  /** Lab alternates for duotone inks (resource 1066), parsed per the Adobe contract. */
  alternateDuotoneColors: LabColor[];
  /** Raw 10-byte duotone alternate colour records from resource 1066. */
  alternateDuotoneColorSpecs: Array<SpotAlternateSpec | undefined>;
  /** channelId → alternate colour (resource 1067). */
  alternateSpotColors: Array<{ channelId: number; color: SpotAlternateSpec }>;
  /** uint32 channel id per extra channel (resource 1053). */
  alphaIdentifiers: number[];
  /** Horizontal resolution from ResolutionInfo (resource 1005), pixels/inch. */
  resolutionDpi?: number;
};

/** A spot channel classified from extra channels (before plane assembly). */
type ClassifiedSpot = {
  spotName: string;
  alternate: SpotAlternateSpec;
  solidity?: number;
  /** Index within the extra-channel list (not the plane index). */
  extraIndex: number;
};

/** An alpha channel classified from extra channels (before plane assembly). */
type ClassifiedAlpha = {
  name?: string;
  isTransparency: boolean;
  associated?: boolean;
  /** Index within the extra-channel list. */
  extraIndex: number;
};

/** Result of classifying extra channels. */
type ChannelClassification = {
  spots: ClassifiedSpot[];
  alphas: ClassifiedAlpha[];
};

/** A parsed 10-byte colour payload plus its colour-space id. */
type RawColor10 = {
  colorSpace: number;
  c0: number;
  c1: number;
  c2: number;
  c3: number;
};

/* ------------------------------------------------------------------ */
/* Bounds-checked binary cursor                                        */
/* ------------------------------------------------------------------ */

/** A bounds-checked binary cursor over a byte array, with selectable endianness. */
class BinaryReader {
  private readonly view: DataView;
  private pos: number;

  constructor(
    private readonly data: Uint8Array,
    readonly littleEndian: boolean,
    offset = 0,
  ) {
    this.view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    this.pos = offset;
  }

  get position(): number {
    return this.pos;
  }

  get length(): number {
    return this.data.length;
  }

  available(): number {
    return this.data.length - this.pos;
  }

  assertAvailable(n: number, label: string): void {
    if (this.pos < 0 || this.pos + n > this.data.length) {
      throw new Error(
        `Truncated ${label}: need ${n} byte(s) at offset ${this.pos}, only ${this.data.length - this.pos} available`,
      );
    }
  }

  /** Return a new reader sharing the same bytes/endianness at an absolute offset. */
  at(offset: number): BinaryReader {
    return new BinaryReader(this.data, this.littleEndian, offset);
  }

  u8(label = 'byte'): number {
    this.assertAvailable(1, label);
    const v = this.view.getUint8(this.pos);
    this.pos += 1;
    return v;
  }

  i8(label = 'int8'): number {
    this.assertAvailable(1, label);
    const v = this.view.getInt8(this.pos);
    this.pos += 1;
    return v;
  }

  u16(label = 'uint16'): number {
    this.assertAvailable(2, label);
    const v = this.view.getUint16(this.pos, this.littleEndian);
    this.pos += 2;
    return v;
  }

  i16(label = 'int16'): number {
    this.assertAvailable(2, label);
    const v = this.view.getInt16(this.pos, this.littleEndian);
    this.pos += 2;
    return v;
  }

  u32(label = 'uint32'): number {
    this.assertAvailable(4, label);
    const v = this.view.getUint32(this.pos, this.littleEndian);
    this.pos += 4;
    return v;
  }

  u64(label = 'uint64'): bigint {
    this.assertAvailable(8, label);
    const v = this.view.getBigUint64(this.pos, this.littleEndian);
    this.pos += 8;
    return v;
  }

  bytes(n: number, label = 'bytes'): Uint8Array {
    this.assertAvailable(n, label);
    const v = this.data.slice(this.pos, this.pos + n);
    this.pos += n;
    return v;
  }

  skip(n: number, label = 'bytes'): void {
    this.assertAvailable(n, label);
    this.pos += n;
  }
}

/* ------------------------------------------------------------------ */
/* Small decode helpers                                                */
/* ------------------------------------------------------------------ */

/** Decode a byte array as Latin-1/ASCII text. */
const decodeAscii = (bytes: Uint8Array): string => {
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += String.fromCharCode(bytes[i] as number);
  }
  return out;
};

/** Official Apple MacRoman high-byte (0x80..0xFF) to Unicode mapping table. */
const MAC_ROMAN_HIGH_TABLE: readonly string[] = [
  // 0x80..0x8F
  '\u00c4', '\u00c5', '\u00c7', '\u00c9', '\u00d1', '\u00d6', '\u00dc', '\u00e1',
  '\u00e0', '\u00e2', '\u00e4', '\u00e3', '\u00e5', '\u00e7', '\u00e9', '\u00e8',
  // 0x90..0x9F
  '\u00ea', '\u00eb', '\u00ed', '\u00ec', '\u00ee', '\u00ef', '\u00f1', '\u00f3',
  '\u00f2', '\u00f4', '\u00f6', '\u00f5', '\u00fa', '\u00f9', '\u00fb', '\u00fc',
  // 0xA0..0xAF
  '\u2020', '\u00b0', '\u00a2', '\u00a3', '\u00a7', '\u2022', '\u00b6', '\u00df',
  '\u00ae', '\u00a9', '\u2122', '\u00b4', '\u00a8', '\u2260', '\u00c6', '\u00d8',
  // 0xB0..0xBF
  '\u221e', '\u00b1', '\u2264', '\u2265', '\u00a5', '\u00b5', '\u2202', '\u2211',
  '\u220f', '\u03c0', '\u222b', '\u00aa', '\u00ba', '\u03a9', '\u00e6', '\u00f8',
  // 0xC0..0xCF
  '\u00bf', '\u00a1', '\u00ac', '\u221a', '\u0192', '\u2248', '\u2206', '\u00ab',
  '\u00bb', '\u2026', '\u00a0', '\u00c0', '\u00c3', '\u00d5', '\u0152', '\u0153',
  // 0xD0..0xDF
  '\u2013', '\u2014', '\u201c', '\u201d', '\u2018', '\u2019', '\u00f7', '\u25ca',
  '\u00ff', '\u0178', '\u2044', '\u20ac', '\u2039', '\u203a', '\ufb01', '\ufb02',
  // 0xE0..0xEF
  '\u2021', '\u00b7', '\u201a', '\u201e', '\u2030', '\u00c2', '\u00ca', '\u00c1',
  '\u00cb', '\u00c8', '\u00cd', '\u00ce', '\u00cf', '\u00cc', '\u00d3', '\u00d4',
  // 0xF0..0xFF
  '\uf8ff', '\u00d2', '\u00da', '\u00db', '\u00d9', '\u0131', '\u02c6', '\u02dc',
  '\u00af', '\u02d8', '\u02d9', '\u02da', '\u00b8', '\u02dd', '\u02db', '\u02c7',
];

/** Decode a MacRoman byte array (Photoshop IRB 1006 legacy channel names). */
const decodeMacRoman = (bytes: Uint8Array): string => {
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    const b = bytes[i] as number;
    out += b < 0x80 ? String.fromCharCode(b) : (MAC_ROMAN_HIGH_TABLE[b - 0x80] ?? '');
  }
  return out;
};

/** Interpret a uint16 value as a signed int16. */
const toInt16 = (v: number): number => (v > 0x7fff ? v - 0x10000 : v);

/** Read a PSD file's full byte contents. */
const readFileBytes = async (inputPath: string): Promise<Uint8Array> => {
  const { readFile } = await import('node:fs/promises');
  const buf = await readFile(inputPath);
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
};

/** True when the path has a `.psd` or `.psb` extension. */
const isPsdPath = (inputPath: string): boolean => /\.ps[bd]$/i.test(inputPath);

/** True when the path has a `.tif` or `.tiff` extension. */
const isTiffPath = (inputPath: string): boolean => /\.tiff?$/i.test(inputPath);

/** Clamp a number to [0, 1]. */
const clamp01 = (value: number): number => Math.max(0, Math.min(1, value));

/**
 * Decode a 10-byte Adobe colour record into a {@link SpotAlternateSpec}.
 *
 * @param colorSpace - Adobe colour-space id (see {@link PhotoshopColorSpace}).
 * @param c0 - First colour component.
 * @param c1 - Second colour component.
 * @param c2 - Third colour component.
 * @param c3 - Fourth colour component.
 * @returns A CMYK alternate for CMYK space, or a Lab alternate for Lab/RGB/HSB/gray.
 * @throws {Error} When the colour space is not one of RGB/HSB/CMYK/Lab/Grayscale.
 */
const decodeColorComponents = (
  colorSpace: number,
  c0: number,
  c1: number,
  c2: number,
  c3: number,
  iccProfile?: Uint8Array,
  channelName?: string,
  assumeSrgbForUntaggedRgb = false,
): SpotAlternateSpec => {
  switch (colorSpace) {
    case PhotoshopColorSpace.CMYK: {
      // CMYK: 0 = 100% ink, 65535 = 0% ink (inverted); convert to 0..255 byte scale.
      const cmyk: CMYKColor = {
        c: Math.round(((65535 - c0) / 65535) * 255),
        m: Math.round(((65535 - c1) / 65535) * 255),
        y: Math.round(((65535 - c2) / 65535) * 255),
        k: Math.round(((65535 - c3) / 65535) * 255),
      };
      return { model: 'cmyk', cmyk };
    }
    case PhotoshopColorSpace.LAB: {
      // L: 0..10000 → 0..100; a,b: signed -12800..12700 → /100.
      const lab: LabColor = { l: c0 / 100, a: toInt16(c1) / 100, b: toInt16(c2) / 100 };
      return { model: 'lab', lab };
    }
    case PhotoshopColorSpace.RGB: {
      const rgb = {
        r: Math.round((c0 / 65535) * 255),
        g: Math.round((c1 / 65535) * 255),
        b: Math.round((c2 / 65535) * 255),
      };
      if (iccProfile === undefined && !assumeSrgbForUntaggedRgb) {
        throw new UntaggedSpotAlternateError(colorSpace, channelName);
      }
      return {
        model: 'lab',
        lab: iccProfile !== undefined ? transformRgbToLabWithIccSync(rgb, iccProfile) : srgbToLabD50(rgb),
      };
    }
    case PhotoshopColorSpace.HSB: {
      const h = ((c0 / 65535) * 360) % 360;
      const s = clamp01(c1 / 65535);
      const v = clamp01(c2 / 65535);
      const chroma = v * s;
      const sector = h / 60;
      const x = chroma * (1 - Math.abs((sector % 2) - 1));
      let r1 = 0;
      let g1 = 0;
      let b1 = 0;
      if (sector < 1) {
        r1 = chroma; g1 = x;
      } else if (sector < 2) {
        r1 = x; g1 = chroma;
      } else if (sector < 3) {
        g1 = chroma; b1 = x;
      } else if (sector < 4) {
        g1 = x; b1 = chroma;
      } else if (sector < 5) {
        r1 = x; b1 = chroma;
      } else {
        r1 = chroma; b1 = x;
      }
      const m = v - chroma;
      const rgb = {
        r: Math.round((r1 + m) * 255),
        g: Math.round((g1 + m) * 255),
        b: Math.round((b1 + m) * 255),
      };
      if (iccProfile === undefined && !assumeSrgbForUntaggedRgb) {
        throw new UntaggedSpotAlternateError(colorSpace, channelName);
      }
      return {
        model: 'lab',
        lab: iccProfile !== undefined ? transformRgbToLabWithIccSync(rgb, iccProfile) : srgbToLabD50(rgb),
      };
    }
    case PhotoshopColorSpace.GRAYSCALE: {
      // 0..10000 → 8-bit gray, then D50 Lab.
      const g = Math.round((c0 / 10000) * 255);
      if (iccProfile === undefined && !assumeSrgbForUntaggedRgb) {
        throw new UntaggedSpotAlternateError(colorSpace, channelName);
      }
      const lab = iccProfile !== undefined
        ? transformRgbToLabWithIccSync({ r: g, g, b: g }, iccProfile, g)
        : srgbToLabD50({ r: g, g, b: g });
      return { model: 'lab', lab };
    }
    default:
      throw new UnsupportedSpotColorSpaceError(colorSpace, channelName);
  }
};

/**
 * Read a 10-byte colour record (u16 colour space + 4×u16 components).
 *
 * @param r - Cursor positioned at the record start.
 * @param label - Human-readable label for truncation errors.
 * @returns The decoded alternate colour spec.
 * @throws {Error} On truncation or unsupported colour space.
 */
const readColor10 = (
  r: BinaryReader,
  label: string,
  iccProfile?: Uint8Array,
  channelName?: string,
  assumeSrgbForUntaggedRgb = false,
): SpotAlternateSpec => {
  const colorSpace = r.u16(`${label} colour space`);
  const c0 = r.u16(`${label} c0`);
  const c1 = r.u16(`${label} c1`);
  const c2 = r.u16(`${label} c2`);
  const c3 = r.u16(`${label} c3`);
  return decodeColorComponents(colorSpace, c0, c1, c2, c3, iccProfile, channelName, assumeSrgbForUntaggedRgb);
};

/**
 * Read a 10-byte colour record and return it without decoding.
 *
 * @param r - Cursor positioned at the record start.
 * @param label - Human-readable label for truncation errors.
 * @returns Raw colour components.
 * @throws {Error} On truncation.
 */
const readRawColor10 = (r: BinaryReader, label: string): RawColor10 => {
  const colorSpace = r.u16(`${label} colour space`);
  const c0 = r.u16(`${label} c0`);
  const c1 = r.u16(`${label} c1`);
  const c2 = r.u16(`${label} c2`);
  const c3 = r.u16(`${label} c3`);
  return { colorSpace, c0, c1, c2, c3 };
};

/* ------------------------------------------------------------------ */
/* PackBits / LZW / predictor decoding                                 */
/* ------------------------------------------------------------------ */

/**
 * Decode a PackBits-compressed byte run.
 *
 * @param src - PackBits-encoded bytes.
 * @param expectedLength - Exact decoded length.
 * @returns Decoded bytes.
 * @throws {Error} When the decoded length differs from `expectedLength`.
 *
 * @example
 * ```ts
 * decodePackBits(new Uint8Array([0xfe, 0xaa]), 3); // [0xaa, 0xaa, 0xaa]
 * ```
 */
const decodePackBits = (src: Uint8Array, expectedLength: number): Uint8Array => {
  const out = new Uint8Array(expectedLength);
  let si = 0;
  let oi = 0;
  while (oi < expectedLength && si < src.length) {
    const raw = src[si] as number;
    si += 1;
    const n = raw > 127 ? raw - 256 : raw;
    if (n >= 0 && n <= 127) {
      const count = n + 1;
      for (let i = 0; i < count && oi < expectedLength; i += 1) {
        if (si >= src.length) {
          throw new Error('PSD PackBits stream truncated');
        }
        out[oi] = src[si] as number;
        oi += 1;
        si += 1;
      }
    } else if (n >= -127 && n <= -1) {
      const count = 1 - n;
      if (si >= src.length) {
        throw new Error('PSD PackBits stream truncated');
      }
      const b = src[si] as number;
      si += 1;
      for (let i = 0; i < count && oi < expectedLength; i += 1) {
        out[oi] = b;
        oi += 1;
      }
    }
    // n === -128 is a no-op.
  }
  if (oi !== expectedLength) {
    throw new Error(`PackBits decode produced ${oi} bytes, expected ${expectedLength}`);
  }
  return out;
};

/**
 * Decode a TIFF LZW-compressed stream (MSB-first bit packing, clear code 256,
 * EOI 257, initial code width 9, early width growth per the TIFF 6.0 spec).
 *
 * @param data - LZW-compressed bytes.
 * @param expectedLength - Exact decoded length.
 * @returns Decoded bytes.
 * @throws {Error} On an invalid code or short output.
 */
const decodeTiffLzw = (data: Uint8Array, expectedLength: number): Uint8Array => {
  const out = new Uint8Array(expectedLength);
  let outLen = 0;
  const dict: Uint8Array[] = [];
  for (let i = 0; i < 256; i += 1) dict.push(new Uint8Array([i]));
  let width = 9;
  let nextCode = 258;
  let prev: Uint8Array | null = null;
  let bitPos = 0;

  const readCode = (w: number): number => {
    let code = 0;
    for (let i = 0; i < w; i += 1) {
      const byteIndex = bitPos >> 3;
      if (byteIndex >= data.length) {
        throw new Error('TIFF LZW: unexpected end of compressed data');
      }
      const bit = (data[byteIndex] as number >> (7 - (bitPos & 7))) & 1;
      code = (code << 1) | bit;
      bitPos += 1;
    }
    return code;
  };

  while (outLen < expectedLength) {
    const code = readCode(width);
    if (code === 256) {
      dict.length = 0;
      for (let i = 0; i < 256; i += 1) dict.push(new Uint8Array([i]));
      width = 9;
      nextCode = 258;
      prev = null;
      continue;
    }
    if (code === 257) break;

    let entry: Uint8Array;
    if (code < dict.length) {
      entry = dict[code] as Uint8Array;
    } else if (code === nextCode && prev !== null) {
      entry = new Uint8Array(prev.length + 1);
      entry.set(prev);
      entry[entry.length - 1] = prev[0] as number;
    } else {
      throw new Error(`TIFF LZW: invalid code ${code}`);
    }

    for (let i = 0; i < entry.length && outLen < expectedLength; i += 1) {
      out[outLen] = entry[i] as number;
      outLen += 1;
    }

    if (prev !== null && nextCode < 4096) {
      const added = new Uint8Array(prev.length + 1);
      added.set(prev);
      added[added.length - 1] = entry[0] as number;
      dict[nextCode] = added;
      nextCode += 1;
      if (nextCode >= (1 << width) - 1 && width < 12) width += 1;
    }
    prev = entry;
  }

  if (outLen !== expectedLength) {
    throw new Error(`TIFF LZW decode produced ${outLen} bytes, expected ${expectedLength}`);
  }
  return out;
};

/**
 * Undo TIFF predictor 2 (horizontal differencing) for one row of a single plane.
 *
 * The predictor resets at the start of every row (and every sample plane);
 * `rowBytes` is the byte width of one row of one plane.
 *
 * @param row - Row bytes (possibly sharing a larger buffer).
 * @param rowBytes - Byte width of the row.
 * @param bytesPerSample - 1 or 2.
 * @param littleEndian - Sample byte order (TIFF endianness).
 * @throws This function does not throw.
 */
const undoHorizontalDifferencing = (
  row: Uint8Array,
  rowBytes: number,
  bytesPerSample: 1 | 2,
  littleEndian: boolean,
): void => {
  const view = new DataView(row.buffer, row.byteOffset, row.byteLength);
  const sampleCount = rowBytes / bytesPerSample;
  let prevValue = 0;
  for (let i = 0; i < sampleCount; i += 1) {
    const off = i * bytesPerSample;
    const stored = bytesPerSample === 2 ? view.getUint16(off, littleEndian) : row[off] as number;
    const value = stored + (i === 0 ? 0 : prevValue);
    const mod = bytesPerSample === 2 ? 0x10000 : 0x100;
    prevValue = value % mod;
    if (bytesPerSample === 2) {
      view.setUint16(off, prevValue, littleEndian);
    } else {
      row[off] = prevValue;
    }
  }
};

/** Maximum sample value for a given bit depth (1 → 1, 8 → 255, 16 → 65535). */
const maxSample = (bitsPerComponent: 1 | 8 | 16): number =>
  bitsPerComponent === 16 ? 0xffff : bitsPerComponent === 8 ? 0xff : 1;

/**
 * Invert a planar buffer (PDF polarity normalisation: `max - raw`).
 *
 * @param plane - Input plane (not mutated).
 * @param bitsPerComponent - Sample depth used to select the maximum value.
 * @returns A new inverted plane of the same width.
 * @throws This function does not throw.
 */
const invertPlane = (
  plane: Uint8Array | Uint16Array,
  bitsPerComponent: 1 | 8 | 16 = plane instanceof Uint16Array ? 16 : 8,
): Uint8Array | Uint16Array => {
  if (plane instanceof Uint16Array) {
    const out = new Uint16Array(plane.length);
    for (let i = 0; i < plane.length; i += 1) out[i] = 0xffff - (plane[i] as number);
    return out;
  }
  const max = bitsPerComponent === 1 ? 1 : 0xff;
  const out = new Uint8Array(plane.length);
  for (let i = 0; i < plane.length; i += 1) out[i] = max - (plane[i] as number);
  return out;
};

/**
 * Unpremultiplies a premultiplied (associated-alpha) sample against its alpha.
 *
 * @param sample - Premultiplied sample value.
 * @param alpha - Associated alpha value.
 * @param max - Maximum sample value.
 * @returns `round(sample * max / alpha)` when `alpha > 0`, else `0`.
 * @throws This function does not throw.
 */
export const unpremultiplySample = (sample: number, alpha: number, max: number): number =>
  alpha > 0 ? Math.min(max, Math.round((sample * max) / alpha)) : 0;

/**
 * Byte width of one packed row for a given component depth.
 *
 * @param width - Pixel width.
 * @param bitsPerComponent - 1, 8, or 16 bits per component.
 * @returns Row byte count (1-bit rows are padded to a byte boundary).
 * @throws This function does not throw.
 */
const packedRowBytes = (width: number, bitsPerComponent: 1 | 8 | 16): number =>
  bitsPerComponent === 1 ? Math.ceil(width / 8) : width * (bitsPerComponent === 16 ? 2 : 1);

/**
 * Unpack MSB-first 1-bit packed scanlines (each row padded to byte boundary)
 * into one byte per pixel (`0` or `1`).
 *
 * @param packed - Packed 1-bit rows.
 * @param width - Pixel width.
 * @param height - Pixel height.
 * @returns Unpacked plane of length `width * height`.
 * @throws {Error} When the packed data is shorter than `ceil(width / 8) * height`.
 */
const unpack1BitPlane = (packed: Uint8Array, width: number, height: number): Uint8Array => {
  const rowStride = Math.ceil(width / 8);
  const expected = rowStride * height;
  if (packed.length < expected) {
    throw new Error(`1-bit plane truncated: got ${packed.length} bytes, expected ${expected}`);
  }
  const out = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    const rowBase = y * rowStride;
    const outBase = y * width;
    for (let x = 0; x < width; x += 1) {
      const byte = packed[rowBase + (x >> 3)] as number;
      out[outBase + x] = (byte >> (7 - (x & 7))) & 1;
    }
  }
  return out;
};

/**
 * Convert a decoded byte plane into a typed sample plane.
 *
 * @param bytes - Raw decoded bytes for one channel.
 * @param depth - 1, 8, or 16 bits per component.
 * @param littleEndian - True when 16-bit samples are little-endian (TIFF `II`).
 * @returns A typed plane (Uint16Array for 16-bit, else Uint8Array).
 * @throws {Error} When the byte count is not a whole number of 16-bit samples.
 */
const bytesToPlane = (
  bytes: Uint8Array,
  depth: 1 | 8 | 16,
  littleEndian = false,
): Uint8Array | Uint16Array => {
  if (depth === 16) {
    if (bytes.length % 2 !== 0) {
      throw new Error(`Odd byte count ${bytes.length} for 16-bit plane`);
    }
    const n = bytes.length / 2;
    const out = new Uint16Array(n);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    for (let i = 0; i < n; i += 1) out[i] = view.getUint16(i * 2, littleEndian);
    return out;
  }
  return bytes;
};

/* ------------------------------------------------------------------ */
/* IRB (8BIM) parsing                                                  */
/* ------------------------------------------------------------------ */

/**
 * Parse a Pascal string padded to an even total length (1-byte length + data).
 *
 * @param r - Cursor positioned at the length byte.
 * @param label - Human-readable label for truncation errors.
 * @returns The decoded Latin-1 string.
 * @throws {Error} On truncation.
 */
const readPascalStringPadded = (r: BinaryReader, label: string): string => {
  const len = r.u8(`${label} length`);
  const bytes = r.bytes(len, `${label} data`);
  if ((1 + len) % 2 !== 0) r.skip(1, `${label} pad`);
  return decodeAscii(bytes);
};

/**
 * Split an IRB section into its 8BIM blocks (big-endian).
 *
 * @param bytes - The whole Image Resources section payload.
 * @returns Parsed blocks with id, name, and raw data.
 * @throws {Error} On truncation of a well-formed block header.
 */
const parseIrbBlocks = (
  bytes: Uint8Array,
): Array<{ id: number; name: string; data: Uint8Array }> => {
  const r = new BinaryReader(bytes, false);
  const blocks: Array<{ id: number; name: string; data: Uint8Array }> = [];
  while (r.available() >= 4) {
    const signature = decodeAscii(r.bytes(4, 'IRB signature'));
    if (signature !== '8BIM') break; // stop at trailing padding / unknown signature
    if (r.available() < 8) {
      throw new Error('Truncated 8BIM block header');
    }
    const id = r.u16('IRB id');
    const name = readPascalStringPadded(r, 'IRB name');
    const size = r.u32('IRB data size');
    const data = r.bytes(size, 'IRB data');
    if (size % 2 !== 0) r.skip(1, 'IRB data pad');
    blocks.push({ id, name, data });
  }
  return blocks;
};

/**
 * Parse a series of unpadded Pascal strings (resource 1006 AlphaChannelNames).
 *
 * Unlike IRB header names, Photoshop stores resource 1006 entries back-to-back
 * as `[u8 len][len ASCII/MacRoman bytes]` with no per-string even-length padding.
 *
 * @param data - Resource payload.
 * @returns Channel names.
 * @throws {Error} On truncation.
 */
const parsePascalNameSeries = (data: Uint8Array): string[] => {
  const r = new BinaryReader(data, false);
  const names: string[] = [];
  while (r.available() > 0) {
    const len = r.u8('alpha name length');
    const bytes = r.bytes(len, 'alpha name');
    names.push(decodeMacRoman(bytes));
  }
  return names;
};

const UNICODE_DECODE_CHUNK_SIZE = 4096;

/**
 * Decode UTF-16 code units without hitting V8 spread argument stack limits.
 */
const decodeUtf16Units = (units: readonly number[]): string => {
  if (units.length <= UNICODE_DECODE_CHUNK_SIZE) {
    return String.fromCharCode(...units);
  }
  const chunks: string[] = [];
  for (let i = 0; i < units.length; i += UNICODE_DECODE_CHUNK_SIZE) {
    chunks.push(String.fromCharCode(...units.slice(i, i + UNICODE_DECODE_CHUNK_SIZE)));
  }
  return chunks.join('');
};

/**
 * Parse a series of UTF-16BE Unicode strings (resource 1045 UnicodeAlphaNames).
 *
 * @param data - Resource payload.
 * @returns Channel names with trailing NULs stripped.
 * @throws {Error} On truncation.
 */
const parseUnicodeNameSeries = (data: Uint8Array): string[] => {
  const r = new BinaryReader(data, false);
  const names: string[] = [];
  while (r.available() >= 4) {
    const count = r.u32('unicode name length');
    if (count > r.available() / 2) {
      throw new Error('Truncated unicode alpha name');
    }
    const units: number[] = [];
    for (let i = 0; i < count; i += 1) units.push(r.u16('unicode name unit'));
    while (units.length > 0 && units[units.length - 1] === 0) units.pop();
    names.push(decodeUtf16Units(units));
  }
  return names;
};

/**
 * Parse DisplayInfo v1 records (resource 1007, no version, 14 bytes each).
 *
 * @param data - Resource payload.
 * @returns DisplayInfo records.
 * @throws {Error} On truncation.
 */
const parseDisplayInfoV1 = (data: Uint8Array): DisplayInfoRecord[] => {
  const r = new BinaryReader(data, false);
  const records: DisplayInfoRecord[] = [];
  while (r.available() >= 14) {
    const colorSpace = r.u16('DisplayInfo v1 colour space');
    const c0 = r.u16('DisplayInfo v1 c0');
    const c1 = r.u16('DisplayInfo v1 c1');
    const c2 = r.u16('DisplayInfo v1 c2');
    const c3 = r.u16('DisplayInfo v1 c3');
    const opacity = r.u16('DisplayInfo v1 opacity');
    const kind = r.u8('DisplayInfo v1 kind');
    r.skip(1, 'DisplayInfo v1 padding');
    records.push({ colorSpace, components: [c0, c1, c2, c3], opacity, kind });
  }
  return records;
};

/**
 * Parse DisplayInfo v2 records (resource 1077: uint32 version=1 then 13-byte records).
 *
 * @param data - Resource payload.
 * @returns DisplayInfo records.
 * @throws {Error} On an unsupported version or truncation.
 */
const parseDisplayInfoV2 = (data: Uint8Array): DisplayInfoRecord[] => {
  const r = new BinaryReader(data, false);
  const version = r.u32('DisplayInfo v2 version');
  if (version !== 1) {
    throw new Error(`Unsupported DisplayInfo v2 version ${version}`);
  }
  const records: DisplayInfoRecord[] = [];
  while (r.available() >= 13) {
    const colorSpace = r.u16('DisplayInfo v2 colour space');
    const c0 = r.u16('DisplayInfo v2 c0');
    const c1 = r.u16('DisplayInfo v2 c1');
    const c2 = r.u16('DisplayInfo v2 c2');
    const c3 = r.u16('DisplayInfo v2 c3');
    const opacity = r.u16('DisplayInfo v2 opacity');
    const kind = r.u8('DisplayInfo v2 kind');
    records.push({ colorSpace, components: [c0, c1, c2, c3], opacity, kind });
  }
  return records;
};

/**
 * Parse uint32 alpha channel identifiers (resource 1053 AlphaIdentifiers).
 *
 * @param data - Resource payload.
 * @returns Channel ids.
 * @throws {Error} On truncation.
 */
const parseAlphaIdentifiers = (data: Uint8Array): number[] => {
  const r = new BinaryReader(data, false);
  const ids: number[] = [];
  while (r.available() >= 4) ids.push(r.u32('alpha identifier'));
  return ids;
};

/**
 * Parse Alternate Spot Colors (resource 1067): version, count, then
 * count×(uint32 channelId + 10-byte colour).
 *
 * @param data - Resource payload.
 * @returns channelId → alternate colour pairs.
 * @throws {Error} On truncation or unsupported colour space.
 */
const parseAlternateSpotColors = (
  data: Uint8Array,
  iccProfile?: Uint8Array,
  assumeSrgbForUntaggedRgb = false,
): Array<{ channelId: number; color: SpotAlternateSpec }> => {
  const r = new BinaryReader(data, false);
  r.u16('alternate spot colours version');
  const count = r.u16('alternate spot colours count');
  const list: Array<{ channelId: number; color: SpotAlternateSpec }> = [];
  for (let i = 0; i < count; i += 1) {
    const channelId = r.u32('alternate spot channel id');
    const color = readColor10(r, 'alternate spot colour', iccProfile, `channel ${channelId}`, assumeSrgbForUntaggedRgb);
    list.push({ channelId, color });
  }
  return list;
};

/**
 * Parse Alternate Duotone Colors (resource 1066): version, count, count×10-byte
 * colours, then an optional u16 Lab count + count×3-byte Lab triplets.
 *
 * The leading 10-byte colour records are decoded when they carry a supported
 * colour space; the Lab triplets (L 0..100, a/b signed bytes) are the exact Lab
 * alternates and take priority downstream.
 *
 * @param data - Resource payload.
 * @returns Lab alternates and 10-byte colour specs (may be empty).
 * @throws {Error} On truncation.
 */
const parseAlternateDuotoneColors = (
  data: Uint8Array,
  iccProfile?: Uint8Array,
  assumeSrgbForUntaggedRgb = false,
): { labs: LabColor[]; specs: Array<SpotAlternateSpec | undefined> } => {
  const r = new BinaryReader(data, false);
  r.u16('alternate duotone colours version');
  const colorCount = r.u16('alternate duotone colour count');
  const specs: Array<SpotAlternateSpec | undefined> = [];
  for (let i = 0; i < colorCount; i += 1) {
    const raw = readRawColor10(r, 'alternate duotone colour');
    specs.push(
      raw.colorSpace === 0xffff
        ? undefined
        : decodeColorComponents(raw.colorSpace, raw.c0, raw.c1, raw.c2, raw.c3, iccProfile, `duotone ${i}`, assumeSrgbForUntaggedRgb),
    );
  }
  const labs: LabColor[] = [];
  if (r.available() >= 2) {
    const labCount = r.u16('alternate duotone Lab count');
    for (let i = 0; i < labCount; i += 1) {
      const l = r.u8('alternate duotone Lab L');
      const a = r.i8('alternate duotone Lab a');
      const b = r.i8('alternate duotone Lab b');
      labs.push({ l, a, b });
    }
  }
  return { labs, specs };
};

/**
 * Parse Photoshop ResolutionInfo (resource 1005, 16 bytes, big-endian) and
 * return horizontal resolution in pixels/inch when positive and finite.
 *
 * @param data - Resource payload.
 * @returns Rounded pixels/inch resolution, or `undefined` when invalid/zero.
 * @throws {Error} When the 16-byte resolution block is truncated.
 */
const parseResolutionInfo = (data: Uint8Array): number | undefined => {
  if (data.length < 16) {
    throw new Error(`ResolutionInfo too short: ${data.length} bytes, expected 16`);
  }
  const r = new BinaryReader(data, false);
  const hResRaw = r.u32('resolution hRes');
  const hRes = hResRaw / 65536;
  return hRes > 0 && Number.isFinite(hRes) ? Math.round(hRes * 100) / 100 : undefined;
};

/**
 * Parse an entire Image Resources section into structured resources.
 *
 * @param bytes - The Image Resources section payload.
 * @returns Structured {@link IrbResources}.
 * @throws {Error} On truncation of any parsed block.
 */
const parseIrb = (
  bytes: Uint8Array,
  fallbackIccProfile?: Uint8Array,
  assumeSrgbForUntaggedRgb = false,
): IrbResources => {
  const blocks = parseIrbBlocks(bytes);
  const result: IrbResources = {
    alphaNames: [],
    unicodeAlphaNames: [],
    displayInfoV1: [],
    displayInfoV2: [],
    alternateDuotoneColors: [],
    alternateDuotoneColorSpecs: [],
    alternateSpotColors: [],
    alphaIdentifiers: [],
  };
  const iccBlock = blocks.find((block) => block.id === IRB_ID.ICC_PROFILE);
  const iccProfile = iccBlock !== undefined && iccBlock.data.length > 0
    ? iccBlock.data.slice()
    : fallbackIccProfile;
  if (iccProfile !== undefined && iccProfile.length > 0) {
    result.iccProfile = iccProfile;
  }
  for (const block of blocks) {
    switch (block.id) {
      case IRB_ID.RESOLUTION_INFO: {
        const dpi = parseResolutionInfo(block.data);
        if (dpi !== undefined) result.resolutionDpi = dpi;
        break;
      }
      case IRB_ID.ALPHA_CHANNEL_NAMES:
        result.alphaNames = parsePascalNameSeries(block.data);
        break;
      case IRB_ID.UNICODE_ALPHA_NAMES:
        result.unicodeAlphaNames = parseUnicodeNameSeries(block.data);
        break;
      case IRB_ID.DISPLAY_INFO_V1:
        result.displayInfoV1 = parseDisplayInfoV1(block.data);
        break;
      case IRB_ID.DISPLAY_INFO_V2:
        result.displayInfoV2 = parseDisplayInfoV2(block.data);
        break;
      case IRB_ID.ALPHA_IDENTIFIERS:
        result.alphaIdentifiers = parseAlphaIdentifiers(block.data);
        break;
      case IRB_ID.ALTERNATE_SPOT_COLORS:
        result.alternateSpotColors = parseAlternateSpotColors(block.data, result.iccProfile, assumeSrgbForUntaggedRgb);
        break;
      case IRB_ID.ALTERNATE_DUOTONE_COLORS: {
        const parsed = parseAlternateDuotoneColors(block.data, result.iccProfile, assumeSrgbForUntaggedRgb);
        result.alternateDuotoneColors = parsed.labs;
        result.alternateDuotoneColorSpecs = parsed.specs;
        break;
      }
      default:
        break; // skip unknown ids safely
    }
  }
  return result;
};

/* ------------------------------------------------------------------ */
/* Duotone color-mode-data parsing                                      */
/* ------------------------------------------------------------------ */

/**
 * Parse the 524-byte Photoshop Duotone Options block.
 *
 * @param data - Color Mode Data payload (mode 8).
 * @returns Parsed duotone inks (name, alternate, curve).
 * @throws {Error} On truncation or an unsupported version/ink count.
 */
const parseDuotoneBlock = (
  data: Uint8Array,
  iccProfile?: Uint8Array,
  assumeSrgbForUntaggedRgb = false,
): ParsedDuotoneInk[] => {
  if (data.length < DUOTONE_BLOCK_SIZE) {
    throw new Error(
      `Duotone color mode data too short: ${data.length} bytes, expected ${DUOTONE_BLOCK_SIZE}`,
    );
  }
  const r = new BinaryReader(data, false);
  const version = r.u16('duotone version');
  if (version !== 1) {
    throw new Error(`Unsupported duotone version ${version}`);
  }
  const inkCount = r.u16('duotone ink count');
  if (inkCount < 1 || inkCount > 4) {
    throw new Error(`Invalid duotone ink count ${inkCount}`);
  }

  // 4..43: four 10-byte ink colours (colour space 0xFFFF = no ink).
  const inkColors: Array<SpotAlternateSpec | undefined> = [];
  for (let i = 0; i < 4; i += 1) {
    const colorSpace = r.u16(`duotone ink ${i} colour space`);
    const c0 = r.u16(`duotone ink ${i} c0`);
    const c1 = r.u16(`duotone ink ${i} c1`);
    const c2 = r.u16(`duotone ink ${i} c2`);
    const c3 = r.u16(`duotone ink ${i} c3`);
    inkColors.push(
      colorSpace === 0xffff
        ? undefined
        : decodeColorComponents(colorSpace, c0, c1, c2, c3, iccProfile, `duotone ink ${i}`, assumeSrgbForUntaggedRgb),
    );
  }

  // 44..299: four 64-byte Pascal-string ink names (length byte + Latin-1, pad to 64).
  const inkNames: string[] = [];
  for (let i = 0; i < 4; i += 1) {
    const len = r.u8(`duotone ink ${i} name length`);
    if (len > 63) {
      throw new Error(`Invalid duotone ink name length ${len}`);
    }
    const nameBytes = r.bytes(len, `duotone ink ${i} name`);
    r.skip(64 - 1 - len, `duotone ink ${i} name padding`);
    inkNames.push(decodeAscii(nameBytes));
  }

  // 300..411: four 28-byte ink curves (13 signed int16 0..1000 (-1 = omitted) + u16 override).
  const inkCurves: DuotoneTransferCurve[] = [];
  for (let i = 0; i < 4; i += 1) {
    const points: Array<number | null> = [];
    for (let p = 0; p < 13; p += 1) {
      const raw = r.i16(`duotone ink ${i} curve point ${p}`);
      points.push(raw < 0 ? null : raw / 1000);
    }
    r.u16(`duotone ink ${i} curve override`);
    inkCurves.push({ points });
  }

  // 412: dot gain; 414..523: eleven 10-byte overprint colours (unused for output).
  r.u16('duotone dot gain');
  for (let i = 0; i < 11; i += 1) {
    readRawColor10(r, 'duotone overprint colour');
  }

  const inks: ParsedDuotoneInk[] = [];
  for (let i = 0; i < inkCount; i += 1) {
    const alternate = inkColors[i];
    if (alternate === undefined) {
      throw new Error(`Duotone ink ${i} has no colour definition`);
    }
    inks.push({
      spotName: inkNames[i] as string,
      alternate,
      curve: inkCurves[i] as DuotoneTransferCurve,
    });
  }
  return inks;
};

/**
 * Merges IRB resource 1066 alternates into Color Mode Data duotone inks.
 * Lab triplets are exact and take priority; 10-byte CMYK records provide the
 * fallback CMYK weights, else the original duotone ink alternate is kept.
 *
 * @param inks - Parsed duotone inks in channel order.
 * @param irb - Parsed image resources.
 * @returns Duotone inks with merged alternates.
 * @throws This function does not throw.
 */
const applyAlternateDuotoneColors = (
  inks: ParsedDuotoneInk[],
  irb: IrbResources,
): ParsedDuotoneInk[] =>
  inks.map((ink, index) => {
    const lab = irb.alternateDuotoneColors[index];
    const spec = irb.alternateDuotoneColorSpecs[index];
    if (lab !== undefined) {
      const fallbackCmyk =
        spec?.model === 'cmyk'
          ? spec.cmyk
          : ink.alternate.model === 'cmyk'
            ? ink.alternate.cmyk
            : undefined;
      return {
        ...ink,
        alternate: {
          model: 'lab',
          lab,
          ...(fallbackCmyk !== undefined && { fallbackCmyk }),
        },
      };
    }
    if (spec !== undefined && ink.alternate.model !== 'cmyk') {
      return { ...ink, alternate: spec };
    }
    return ink;
  });

/* ------------------------------------------------------------------ */
/* Channel classification (shared by PSD and TIFF)                      */
/* ------------------------------------------------------------------ */

/**
 * Align a per-channel list (names, DisplayInfo records, channel ids) onto the
 * extra-channel indices, supporting legacy lists that also include the
 * leading colour-channel entries and an omitted transparency entry.
 *
 * @param list - Per-channel values.
 * @param extraCount - Number of extra channels.
 * @param hasTransparency - Whether the first extra channel is transparency.
 * @param colorChannels - Number of leading colour channels in legacy lists.
 * @returns An array of length `extraCount` with `undefined` for unmatched slots.
 * @throws This function does not throw.
 */
const alignToExtraChannels = <T>(
  list: readonly T[],
  extraCount: number,
  hasTransparency: boolean,
  colorChannels = 0,
): ReadonlyArray<T | undefined> => {
  const result: Array<T | undefined> = new Array<T | undefined>(extraCount);
  if (list.length === colorChannels + extraCount) {
    for (let i = 0; i < extraCount; i += 1) result[i] = list[colorChannels + i];
  } else if (hasTransparency && list.length === colorChannels + extraCount - 1) {
    for (let i = 0; i < extraCount - 1; i += 1) result[i + 1] = list[colorChannels + i];
  } else if (list.length === extraCount) {
    for (let i = 0; i < extraCount; i += 1) result[i] = list[i];
  } else if (hasTransparency && list.length === extraCount - 1) {
    for (let i = 0; i < list.length; i += 1) result[i + 1] = list[i];
  } else {
    const n = Math.min(list.length, extraCount);
    for (let i = 0; i < n; i += 1) result[i] = list[i];
  }
  return result;
};

/**
 * Number of colour (non-extra) channels for a PSD colour mode.
 *
 * @param colorMode - PSD header colour mode.
 * @returns Channel count.
 * @throws {Error} On an unsupported colour mode.
 */
const psdColorChannelCount = (colorMode: number): number => {
  switch (colorMode) {
    case PSD_COLOR_MODE.BITMAP:
    case PSD_COLOR_MODE.GRAYSCALE:
    case PSD_COLOR_MODE.DUOTONE:
      return 1;
    case PSD_COLOR_MODE.RGB:
    case PSD_COLOR_MODE.LAB:
      return 3;
    case PSD_COLOR_MODE.CMYK:
      return 4;
    default:
      throw new Error(`Unsupported PSD colour mode ${colorMode}`);
  }
};

/**
 * Resolve a spot channel's alternate colour, preferring an exact CMYK entry
 * (resource 1067) over a Lab/RGB/gray DisplayInfo colour.
 *
 * @param display - The channel's DisplayInfo record (if any).
 * @param channelId - The channel's id (from resource 1053, if any).
 * @param altSpotMap - channelId → alternate colour from resource 1067.
 * @returns The resolved alternate spec.
 * @throws {Error} When no colour metadata exists.
 */
const resolveSpotAlternate = (
  display: DisplayInfoRecord | undefined,
  channelId: number | undefined,
  altSpotMap: ReadonlyMap<number, SpotAlternateSpec>,
  iccProfile?: Uint8Array,
  channelName?: string,
  assumeSrgbForUntaggedRgb = false,
): SpotAlternateSpec => {
  if (channelId !== undefined) {
    const alt = altSpotMap.get(channelId);
    if (alt !== undefined) return alt;
  }
  if (display !== undefined) {
    return decodeColorComponents(
      display.colorSpace,
      display.components[0] as number,
      display.components[1] as number,
      display.components[2] as number,
      display.components[3] as number,
      iccProfile,
      channelName,
      assumeSrgbForUntaggedRgb,
    );
  }
  throw new Error('Spot channel has no alternate colour metadata');
};

/**
 * Classify extra channels into spots and alphas from IRB resources.
 *
 * @param extraCount - Number of extra channels.
 * @param hasTransparency - Whether the first extra channel is transparency.
 * @param irb - Parsed IRB resources.
 * @param colorChannels - Number of leading colour channels in legacy IRB lists.
 * @returns Classified spots and alphas.
 * @throws {Error} When a spot channel lacks colour metadata.
 */
const classifyExtraChannels = (
  extraCount: number,
  hasTransparency: boolean,
  irb: IrbResources,
  colorChannels = 0,
  assumeSrgbForUntaggedRgb = false,
): ChannelClassification => {
  const displayInfo = irb.displayInfoV2.length > 0 ? irb.displayInfoV2 : irb.displayInfoV1;
  const names = irb.unicodeAlphaNames.length > 0 ? irb.unicodeAlphaNames : irb.alphaNames;
  const alignedNames = alignToExtraChannels(names, extraCount, hasTransparency, colorChannels);
  const alignedDisplay = alignToExtraChannels(displayInfo, extraCount, hasTransparency, colorChannels);
  const alignedIds = alignToExtraChannels(irb.alphaIdentifiers, extraCount, hasTransparency, colorChannels);
  const altSpotMap: ReadonlyMap<number, SpotAlternateSpec> = new Map(
    irb.alternateSpotColors.map((s) => [s.channelId, s.color]),
  );

  const spots: ClassifiedSpot[] = [];
  const alphas: ClassifiedAlpha[] = [];
  for (let i = 0; i < extraCount; i += 1) {
    const isTransparency = hasTransparency && i === 0;
    const display = alignedDisplay[i];
    const name = alignedNames[i];
    const channelId = alignedIds[i];
    if (!isTransparency && display !== undefined && display.kind === 2) {
      const spotName = name ?? `Spot ${spots.length + 1}`;
      spots.push({
        spotName,
        alternate: resolveSpotAlternate(display, channelId, altSpotMap, irb.iccProfile, spotName, assumeSrgbForUntaggedRgb),
        solidity: display.opacity / 100,
        extraIndex: i,
      });
    } else {
      alphas.push({
        ...(!isTransparency && { name: name ?? `Alpha ${alphas.length + 1}` }),
        isTransparency,
        extraIndex: i,
      });
    }
  }
  return { spots, alphas };
};

/* ------------------------------------------------------------------ */
/* PSD / PSB parsing                                                   */
/* ------------------------------------------------------------------ */

/**
 * Detect whether a PSD/PSB has a merged transparency channel via a negative
 * layer count at the start of the layer info sub-section.
 *
 * @param section - Layer and Mask Information section payload.
 * @param version - PSD version (1 or 2).
 * @returns True when the layer count is negative.
 * @throws This function does not throw.
 */
const detectPsdTransparency = (
  headerPrefix: Uint8Array,
  version: 1 | 2,
  totalSectionLen: bigint = BigInt(headerPrefix.length),
): boolean => {
  const lenFieldBytes = version === 2 ? 8 : 4;
  const headerBytes = lenFieldBytes + 2;
  if (headerPrefix.length < headerBytes || totalSectionLen < BigInt(headerBytes)) {
    return false;
  }
  const r = new BinaryReader(headerPrefix, false);
  const layerInfoLen =
    version === 2 ? r.u64('PSB layer info length') : BigInt(r.u32('layer info length'));
  if (layerInfoLen < 2n || layerInfoLen > totalSectionLen - BigInt(lenFieldBytes)) {
    return false;
  }
  return r.i16('layer count') < 0;
};

/**
 * Reads the PSD/PSB Layer and Mask Information length prefix, peeks only the
 * 6- or 10-byte transparency header, and skips the remainder without copying
 * the full section onto the heap.
 *
 * @param r - Reader positioned at the layer/mask length field.
 * @param version - PSD version (1 or 2).
 * @returns True when the layer count is negative.
 * @throws {Error} When the declared section length exceeds the remaining bytes.
 */
const readPsdLayerTransparency = (r: BinaryReader, version: 1 | 2): boolean => {
  const lenFieldBytes = version === 2 ? 8 : 4;
  const layerLenRaw =
    version === 2 ? r.u64('PSB layer/mask length') : BigInt(r.u32('PSD layer/mask length'));
  if (layerLenRaw === 0n) return false;
  if (layerLenRaw > BigInt(r.available())) {
    throw new Error(`PSD layer/mask section length ${layerLenRaw} exceeds file`);
  }
  const headerBytes = lenFieldBytes + 2;
  const peekLen = Number(layerLenRaw < BigInt(headerBytes) ? layerLenRaw : BigInt(headerBytes));
  const headerPrefix = r.bytes(peekLen, 'PSD layer/mask header');
  const hasTransparency = detectPsdTransparency(headerPrefix, version, layerLenRaw);
  const remaining = Number(layerLenRaw) - peekLen;
  if (remaining > 0) {
    r.skip(remaining, 'PSD layer/mask remainder');
  }
  return hasTransparency;
};

/**
 * Decode PSD/PSB image data into raw planar channels (file order, pre-polarity).
 *
 * @param compression - Image data compression code (0 raw, 1 RLE).
 * @param imageData - Image data bytes (after the compression word).
 * @param width - Pixel width.
 * @param height - Pixel height.
 * @param channelCount - Total channel count.
 * @param depth - Bits per component (1, 8, or 16).
 * @param version - PSD version (1 or 2) for RLE count width.
 * @returns Raw planes in file order.
 * @throws {Error} On unsupported compression or truncation.
 */
const decodePsdImageData = (
  compression: number,
  imageData: Uint8Array,
  width: number,
  height: number,
  channelCount: number,
  depth: 1 | 8 | 16,
  version: 1 | 2,
): Array<Uint8Array | Uint16Array> => {
  const bytesPerSample = depth === 16 ? 2 : 1;
  const samplesPerPlane = width * height;
  const rowBytes = packedRowBytes(width, depth);
  const planeByteCount = rowBytes * height;

  if (compression === PSD_COMPRESSION.RAW) {
    const planes: Array<Uint8Array | Uint16Array> = [];
    for (let c = 0; c < channelCount; c += 1) {
      if ((c + 1) * planeByteCount > imageData.length) {
        throw new Error(`PSD image data too short for ${channelCount} channels`);
      }
      const planeBytes = imageData.slice(c * planeByteCount, (c + 1) * planeByteCount);
      planes.push(depth === 1 ? unpack1BitPlane(planeBytes, width, height) : bytesToPlane(planeBytes, depth));
    }
    return planes;
  }

  if (compression === PSD_COMPRESSION.RLE) {
    const r = new BinaryReader(imageData, false);
    const counts: number[] = [];
    for (let i = 0; i < height * channelCount; i += 1) {
      counts.push(version === 2 ? r.u32('PSB RLE row count') : r.u16('PSD RLE row count'));
    }
    const planes: Array<Uint8Array | Uint16Array> = [];
    for (let c = 0; c < channelCount; c += 1) {
      if (depth === 1) {
        const packedPlane = new Uint8Array(planeByteCount);
        for (let row = 0; row < height; row += 1) {
          const count = counts[c * height + row] as number;
          const packed = r.bytes(count, 'PSD RLE scanline');
          const decoded = decodePackBits(packed, rowBytes);
          packedPlane.set(decoded, row * rowBytes);
        }
        planes.push(unpack1BitPlane(packedPlane, width, height));
      } else {
        const planeBytes = new Uint8Array(samplesPerPlane * bytesPerSample);
        for (let row = 0; row < height; row += 1) {
          const count = counts[c * height + row] as number;
          const packed = r.bytes(count, 'PSD RLE scanline');
          const decoded = decodePackBits(packed, rowBytes);
          planeBytes.set(decoded, row * rowBytes);
        }
        planes.push(bytesToPlane(planeBytes, depth));
      }
    }
    return planes;
  }

  throw new Error(`Unsupported PSD image data compression ${compression}`);
};

/**
 * Assemble a {@link ParsedSpotRaster} from decoded PSD planes and classification.
 *
 * @param width - Pixel width.
 * @param height - Pixel height.
 * @param depth - Bits per component.
 * @param colorMode - PSD header colour mode.
 * @param colorChannels - Number of colour channels.
 * @param planes - Raw decoded planes in file order.
 * @param classification - Classified spots and alphas.
 * @param duotoneInks - Parsed duotone inks (mode 8 only).
 * @param dpi - Resolved source resolution from IRB 1005, when present.
 * @returns The assembled raster with PDF polarity.
 * @throws {Error} On grayscale mode with spot channels, or unsupported mode.
 */
const assemblePsdRaster = (
  width: number,
  height: number,
  depth: 1 | 8 | 16,
  colorMode: number,
  colorChannels: number,
  planes: Array<Uint8Array | Uint16Array>,
  classification: ChannelClassification,
  duotoneInks: ParsedDuotoneInk[] | undefined,
  dpi?: number,
  iccProfile?: Uint8Array,
): ParsedSpotRaster => {
  const mode: ParsedSpotRaster['mode'] =
    colorMode === PSD_COLOR_MODE.DUOTONE
      ? 'duotone'
      : colorMode === PSD_COLOR_MODE.CMYK
        ? 'cmyk'
        : colorMode === PSD_COLOR_MODE.RGB
          ? 'rgb'
          : colorMode === PSD_COLOR_MODE.LAB
            ? 'lab'
            : 'grayscale';
  const bitsPerComponent: 1 | 8 | 16 = depth === 16 ? 16 : depth === 8 ? 8 : 1;

  const rasterPlanes: Array<Uint8Array | Uint16Array> = [];
  const spots: ParsedSpotChannel[] = [];
  const alphaChannels: ParsedAlphaChannel[] = [];

  if (mode === 'cmyk') {
    for (let i = 0; i < 4; i += 1) {
      rasterPlanes.push(invertPlane(planes[i] as Uint8Array | Uint16Array, depth));
    }
  } else if (mode === 'rgb' || mode === 'lab') {
    for (let i = 0; i < 3; i += 1) {
      rasterPlanes.push(planes[i] as Uint8Array | Uint16Array);
    }
  } else {
    const tone = planes[0] as Uint8Array | Uint16Array;
    // 1-bit bitmap: density is already 0 = white / 1 = black.
    rasterPlanes.push(depth === 1 ? tone : invertPlane(tone, depth));
  }

  if (mode === 'grayscale' && classification.spots.length > 0) {
    throw new Error('Grayscale PSD with spot channels is not supported');
  }

  for (const spot of classification.spots) {
    const raw = planes[colorChannels + spot.extraIndex] as Uint8Array | Uint16Array;
    const plane = invertPlane(raw, depth);
    const planeIndex = rasterPlanes.length;
    rasterPlanes.push(plane);
    spots.push({
      spotName: spot.spotName,
      alternate: spot.alternate,
      ...(spot.solidity !== undefined && { solidity: spot.solidity }),
      planeIndex,
    });
  }

  for (const alpha of classification.alphas) {
    const raw = planes[colorChannels + alpha.extraIndex] as Uint8Array | Uint16Array;
    alphaChannels.push({
      data: raw,
      ...(alpha.name !== undefined && { name: alpha.name }),
      isTransparency: alpha.isTransparency,
    });
  }

  return {
    format: 'psd',
    width,
    height,
    ...(dpi !== undefined && { dpi }),
    ...(iccProfile !== undefined && { iccProfile }),
    bitsPerComponent,
    mode,
    planes: rasterPlanes,
    spots,
    ...(duotoneInks !== undefined && { duotone: { inks: duotoneInks } }),
    alphaChannels,
  };
};

/**
 * Parse a PSD or PSB file into a {@link ParsedSpotRaster}.
 *
 * @param inputPath - Absolute path to the `.psd`/`.psb` file.
 * @returns The lossless planar raster.
 * @throws {Error} On a bad signature, unsupported version/depth/mode/compression,
 *   or truncation.
 *
 * @example
 * ```typescript
 * const raster = await parsePsdSpotRaster('/data/artwork.psd');
 * // raster.spots[0].spotName === 'PANTONE 185 C'
 * ```
 */
export const parsePsdSpotRaster = async (
  inputPath: string,
  options?: ParseSpotRasterOptions,
): Promise<ParsedSpotRaster> =>
  parsePsdSpotRasterBytes(await readFileBytes(inputPath), inputPath, options);

/**
 * Parse in-memory PSD/PSB bytes into a {@link ParsedSpotRaster}.
 *
 * @param data - Complete PSD/PSB file bytes.
 * @param inputLabel - Human-readable source label for errors.
 * @returns The lossless planar raster.
 * @throws {Error} On a bad signature, unsupported version/depth/mode/compression,
 *   or truncation.
 */
const validatePsdHeaderFields = (
  width: number,
  height: number,
  depthRaw: number,
  colorMode: number,
  channelCount: number,
): { depth: 1 | 8 | 16; colorChannels: number } => {
  if (width === 0 || height === 0) {
    throw new Error(`Invalid PSD dimensions ${width}x${height}`);
  }
  if (depthRaw !== 1 && depthRaw !== 8 && depthRaw !== 16) {
    throw new Error(`Unsupported PSD depth ${depthRaw}`);
  }
  if (
    colorMode !== PSD_COLOR_MODE.BITMAP &&
    colorMode !== PSD_COLOR_MODE.GRAYSCALE &&
    colorMode !== PSD_COLOR_MODE.RGB &&
    colorMode !== PSD_COLOR_MODE.LAB &&
    colorMode !== PSD_COLOR_MODE.CMYK &&
    colorMode !== PSD_COLOR_MODE.DUOTONE
  ) {
    throw new Error(`Unsupported PSD colour mode ${colorMode}`);
  }
  const colorChannels = psdColorChannelCount(colorMode);
  if (channelCount < colorChannels) {
    throw new Error(`PSD channel count ${channelCount} < colour channels ${colorChannels}`);
  }
  return { depth: depthRaw as 1 | 8 | 16, colorChannels };
};

const validateTiffHeaderFields = (ifd: Map<number, TiffTagValue>): {
  width: number;
  height: number;
  samplesPerPixel: number;
  compression: number;
  photometric: number;
  planar: number;
  predictor: number;
  rowsPerStrip: number;
  inkSet: number;
  bitsPerComponent: 1 | 8 | 16;
  mode: ParsedSpotRaster['mode'];
  processChannels: number;
  extraCount: number;
} => {
  const width = getScalar(ifd, TIFF_TAG.IMAGE_WIDTH, 0);
  const height = getScalar(ifd, TIFF_TAG.IMAGE_LENGTH, 0);
  if (width <= 0 || height <= 0) {
    throw new Error(`Invalid TIFF dimensions ${width}x${height}`);
  }
  const bitsPerSampleArr = getArray(ifd, TIFF_TAG.BITS_PER_SAMPLE);
  const samplesPerPixel = getScalar(ifd, TIFF_TAG.SAMPLES_PER_PIXEL, 1);
  const compression = getScalar(ifd, TIFF_TAG.COMPRESSION, TIFF_COMPRESSION.NONE);
  const photometric = getScalar(ifd, TIFF_TAG.PHOTOMETRIC, TIFF_PHOTOMETRIC.BLACK_IS_ZERO);
  if (
    photometric !== TIFF_PHOTOMETRIC.WHITE_IS_ZERO &&
    photometric !== TIFF_PHOTOMETRIC.BLACK_IS_ZERO &&
    photometric !== TIFF_PHOTOMETRIC.SEPARATED
  ) {
    throw new Error(`Unsupported TIFF PhotometricInterpretation ${photometric}`);
  }
  const planar = getScalar(ifd, TIFF_TAG.PLANAR_CONFIGURATION, 1);
  if (planar !== 1 && planar !== 2) {
    throw new Error(`Unsupported TIFF PlanarConfiguration ${planar} (only 1 and 2 are supported)`);
  }
  const predictor = getScalar(ifd, TIFF_TAG.PREDICTOR, 1);
  if (predictor !== 1 && predictor !== 2) {
    throw new Error(`Unsupported TIFF Predictor ${predictor} (only 1 and 2 are supported)`);
  }
  const rowsPerStrip = getScalar(ifd, TIFF_TAG.ROWS_PER_STRIP, height);
  const inkSet = getScalar(ifd, TIFF_TAG.INK_SET, 1);

  // Normalise bits-per-sample to a uniform value; reject mixed bpc.
  const bpcValues = bitsPerSampleArr.length > 0 ? bitsPerSampleArr : [8];
  const firstBpc = bpcValues[0] as number;
  if (bpcValues.some((v) => v !== firstBpc)) {
    throw new Error('TIFF mixed bits-per-sample is not supported');
  }
  let bitsPerComponent: 1 | 8 | 16;
  if (firstBpc === 1) bitsPerComponent = 1;
  else if (firstBpc === 8) bitsPerComponent = 8;
  else if (firstBpc === 16) bitsPerComponent = 16;
  else throw new Error(`Unsupported TIFF bits-per-sample ${firstBpc}`);

  let mode: ParsedSpotRaster['mode'];
  let processChannels: number;
  if (photometric === TIFF_PHOTOMETRIC.SEPARATED) {
    if (inkSet === 1) {
      mode = 'cmyk';
      processChannels = 4;
    } else {
      mode = 'cmyk';
      processChannels = 0; // all samples are named inks
    }
  } else {
    mode = 'grayscale';
    processChannels = 1;
  }

  const extraCount = samplesPerPixel - processChannels;
  if (extraCount < 0) {
    throw new Error(`TIFF samples-per-pixel ${samplesPerPixel} < process channels ${processChannels}`);
  }
  return {
    width,
    height,
    samplesPerPixel,
    compression,
    photometric,
    planar,
    predictor,
    rowsPerStrip,
    inkSet,
    bitsPerComponent,
    mode,
    processChannels,
    extraCount,
  };
};

export const parsePsdSpotRasterBytes = (
  data: Uint8Array,
  inputLabel = '<memory>',
  options?: ParseSpotRasterOptions,
): ParsedSpotRaster => {
  const assumeSrgbForUntaggedRgb = options?.assumeSrgbForUntaggedRgb === true;
  const r = new BinaryReader(data, false);
  const signature = decodeAscii(r.bytes(4, 'PSD signature'));
  if (signature !== '8BPS') {
    throw new Error(`Not a PSD/PSB file (bad signature "${signature}"): ${inputLabel}`);
  }
  const versionRaw = r.u16('PSD version');
  if (versionRaw !== 1 && versionRaw !== 2) {
    throw new Error(`Unsupported PSD version ${versionRaw}`);
  }
  const version = versionRaw as 1 | 2;
  r.skip(6, 'PSD reserved');
  const channelCount = r.u16('PSD channel count');
  const height = r.u32('PSD height');
  const width = r.u32('PSD width');
  const depthRaw = r.u16('PSD depth');
  const colorMode = r.u16('PSD colour mode');
  const { depth, colorChannels } = validatePsdHeaderFields(
    width,
    height,
    depthRaw,
    colorMode,
    channelCount,
  );

  // Colour mode data (duotone block for mode 8).
  const colorModeDataLen = r.u32('PSD colour mode data length');
  const colorModeData = r.bytes(colorModeDataLen, 'PSD colour mode data');

  // Image resources (parsed before duotone so the embedded ICC profile is available).
  const irbLen = r.u32('PSD image resources length');
  const irbBytes = r.bytes(irbLen, 'PSD image resources');
  const irb = parseIrb(irbBytes, undefined, assumeSrgbForUntaggedRgb);
  const rawDuotoneInks =
    colorMode === PSD_COLOR_MODE.DUOTONE
      ? parseDuotoneBlock(colorModeData, irb.iccProfile, assumeSrgbForUntaggedRgb)
      : undefined;
  const duotoneInks =
    rawDuotoneInks !== undefined ? applyAlternateDuotoneColors(rawDuotoneInks, irb) : undefined;

  // Layer and mask information (to detect merged transparency).
  const hasTransparency = readPsdLayerTransparency(r, version);

  // Image data.
  const compression = r.u16('PSD compression');
  const imageData = r.bytes(r.available(), 'PSD image data');

  const extraCount = channelCount - colorChannels;
  const classification = classifyExtraChannels(
    extraCount,
    hasTransparency,
    irb,
    colorChannels,
    assumeSrgbForUntaggedRgb,
  );

  const planes = decodePsdImageData(
    compression,
    imageData,
    width,
    height,
    channelCount,
    depth,
    version,
  );

  return assemblePsdRaster(
    width,
    height,
    depth,
    colorMode,
    colorChannels,
    planes,
    classification,
    duotoneInks,
    irb.resolutionDpi,
    irb.iccProfile,
  );
};

/* ------------------------------------------------------------------ */
/* TIFF parsing                                                        */
/* ------------------------------------------------------------------ */

/** A raw TIFF IFD entry value. */
type TiffTagValue = {
  type: number;
  count: number;
  values: number[];
  ascii?: string;
  bytes?: Uint8Array;
};

/** Size in bytes of a TIFF field type (0 for unknown extension types). */
const tiffTypeSize = (type: number): number => {
  switch (type) {
    case 1: case 2: case 6: case 7:
      return 1;
    case 3: case 8:
      return 2;
    case 4: case 9: case 11: case 13:
      return 4;
    case 5: case 10: case 12:
      return 8;
    default:
      return 0;
  }
};

/**
 * Parse the first IFD of a TIFF file.
 *
 * @param file - The whole-file reader.
 * @param offset - Absolute offset of the IFD.
 * @returns A tag → value map.
 * @throws {Error} On truncation.
 */
const parseTiffIfd = (file: BinaryReader, offset: number): Map<number, TiffTagValue> => {
  const r = file.at(offset);
  const count = r.u16('IFD entry count');
  const result = new Map<number, TiffTagValue>();
  for (let i = 0; i < count; i += 1) {
    const tag = r.u16('IFD tag');
    const type = r.u16('IFD type');
    const n = r.u32('IFD count');
    const valueField = r.bytes(4, 'IFD value field');
    const unitSize = tiffTypeSize(type);
    if (unitSize === 0) {
      // Unknown vendor/extension TIFF field type: skip safely per TIFF 6.0 §2.2.
      continue;
    }
    const size = unitSize * n;
    if (!Number.isSafeInteger(size)) {
      throw new Error(`TIFF IFD field size overflow for tag ${tag}`);
    }

    let dataReader: BinaryReader;
    if (size <= 4) {
      dataReader = new BinaryReader(valueField, file.littleEndian, 0);
    } else {
      const off = new BinaryReader(valueField, file.littleEndian, 0).u32('IFD offset');
      dataReader = file.at(off);
    }

    if (type === 2) {
      const bytes = dataReader.bytes(n, 'TIFF ASCII');
      result.set(tag, { type, count: n, values: [], ascii: decodeAscii(bytes).replace(/\0+$/, '') });
    } else if (type === 1 || type === 7) {
      const bytes = dataReader.bytes(n, 'TIFF bytes');
      result.set(tag, { type, count: n, values: [], bytes });
    } else {
      const payload = dataReader.bytes(size, 'TIFF field payload');
      const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
      const values: number[] = [];
      for (let j = 0; j < n; j += 1) {
        if (type === 3) {
          values.push(view.getUint16(j * 2, file.littleEndian));
        } else if (type === 4 || type === 13) {
          values.push(view.getUint32(j * 4, file.littleEndian));
        } else if (type === 5) {
          const num = view.getUint32(j * 8, file.littleEndian);
          const den = view.getUint32(j * 8 + 4, file.littleEndian);
          values.push(den === 0 ? 0 : num / den);
        } else if (type === 6) {
          values.push(view.getInt8(j));
        } else if (type === 8) {
          values.push(view.getInt16(j * 2, file.littleEndian));
        } else if (type === 9) {
          values.push(view.getInt32(j * 4, file.littleEndian));
        } else if (type === 10) {
          const num = view.getInt32(j * 8, file.littleEndian);
          const den = view.getInt32(j * 8 + 4, file.littleEndian);
          values.push(den === 0 ? 0 : num / den);
        } else if (type === 11) {
          values.push(view.getFloat32(j * 4, file.littleEndian));
        } else if (type === 12) {
          values.push(view.getFloat64(j * 8, file.littleEndian));
        }
      }
      result.set(tag, { type, count: n, values });
    }
  }
  return result;
};

/**
 * Read a scalar numeric tag value.
 *
 * @param ifd - Parsed IFD.
 * @param tag - Tag number.
 * @param fallback - Value when the tag is absent.
 * @returns The scalar value.
 * @throws This function does not throw.
 */
const getScalar = (ifd: ReadonlyMap<number, TiffTagValue>, tag: number, fallback: number): number =>
  ifd.get(tag)?.values[0] ?? fallback;

/**
 * Read an array tag value.
 *
 * @param ifd - Parsed IFD.
 * @param tag - Tag number.
 * @returns The value array (empty when absent).
 * @throws This function does not throw.
 */
const getArray = (ifd: ReadonlyMap<number, TiffTagValue>, tag: number): number[] =>
  ifd.get(tag)?.values ?? [];

/**
 * Read a byte-array tag value.
 *
 * @param ifd - Parsed IFD.
 * @param tag - Tag number.
 * @returns The bytes (empty when absent).
 * @throws This function does not throw.
 */
const getBytes = (ifd: ReadonlyMap<number, TiffTagValue>, tag: number): Uint8Array =>
  ifd.get(tag)?.bytes ?? new Uint8Array(0);

/**
 * Read a single strip/tile and decompress it to its expected byte length.
 *
 * @param compressed - Compressed strip bytes.
 * @param expectedBytes - Expected uncompressed byte count.
 * @param compression - TIFF compression code.
 * @param rowBytes - Byte width of one row (one plane for planar, whole pixel for chunky).
 * @param rowsInChunk - Number of rows in this strip/tile.
 * @returns Decompressed bytes.
 * @throws {Error} On unsupported compression, short output, or a decode error.
 */
const decodeTiffChunk = async (
  compressed: Uint8Array,
  expectedBytes: number,
  compression: number,
  rowBytes: number,
  rowsInChunk: number,
): Promise<Uint8Array> => {
  if (compression === TIFF_COMPRESSION.NONE) {
    if (compressed.length !== expectedBytes) {
      throw new Error(`TIFF uncompressed chunk is ${compressed.length} bytes, expected ${expectedBytes}`);
    }
    return compressed;
  }
  if (compression === TIFF_COMPRESSION.PACK_BITS) {
    const out = new Uint8Array(expectedBytes);
    let srcOffset = 0;
    let outOffset = 0;
    for (let row = 0; row < rowsInChunk; row += 1) {
      const remaining = compressed.length - srcOffset;
      if (remaining <= 0) break;
      // PackBits runs are self-describing; decode greedily up to rowBytes output.
      const decoded = decodePackBitsRow(compressed, srcOffset, rowBytes);
      out.set(decoded.bytes, outOffset);
      outOffset += rowBytes;
      srcOffset += decoded.consumed;
    }
    if (outOffset !== expectedBytes) {
      throw new Error(`TIFF PackBits chunk decoded ${outOffset} bytes, expected ${expectedBytes}`);
    }
    return out;
  }
  if (compression === TIFF_COMPRESSION.DEFLATE || compression === TIFF_COMPRESSION.DEFLATE_OLD) {
    const { inflateSync } = await import('node:zlib');
    const out = inflateSync(compressed);
    if (out.length !== expectedBytes) {
      throw new Error(`TIFF Deflate chunk is ${out.length} bytes, expected ${expectedBytes}`);
    }
    return new Uint8Array(out.buffer, out.byteOffset, out.byteLength);
  }
  if (compression === TIFF_COMPRESSION.LZW) {
    return decodeTiffLzw(compressed, expectedBytes);
  }
  throw new Error(`Unsupported TIFF compression ${compression}`);
};

/** Result of decoding one PackBits row. */
type PackBitsRowResult = { bytes: Uint8Array; consumed: number };

/**
 * Decode a single PackBits-compressed row starting at a byte offset.
 *
 * @param src - The compressed buffer.
 * @param start - Starting byte offset.
 * @param rowBytes - Exact decoded row length.
 * @returns Decoded row bytes and the number of source bytes consumed.
 * @throws {Error} When the row is malformed.
 */
const decodePackBitsRow = (src: Uint8Array, start: number, rowBytes: number): PackBitsRowResult => {
  const out = new Uint8Array(rowBytes);
  let si = start;
  let oi = 0;
  while (oi < rowBytes) {
    if (si >= src.length) {
      throw new Error('TIFF PackBits row truncated');
    }
    const raw = src[si] as number;
    si += 1;
    const n = raw > 127 ? raw - 256 : raw;
    if (n >= 0 && n <= 127) {
      const count = n + 1;
      for (let i = 0; i < count && oi < rowBytes; i += 1) {
        if (si >= src.length) throw new Error('TIFF PackBits row truncated');
        out[oi] = src[si] as number;
        oi += 1;
        si += 1;
      }
    } else if (n >= -127 && n <= -1) {
      const count = 1 - n;
      if (si >= src.length) throw new Error('TIFF PackBits row truncated');
      const b = src[si] as number;
      si += 1;
      for (let i = 0; i < count && oi < rowBytes; i += 1) {
        out[oi] = b;
        oi += 1;
      }
    }
    // n === -128 is a no-op.
  }
  return { bytes: out, consumed: si - start };
};

/**
 * Parse a TIFF file into a {@link ParsedSpotRaster}.
 *
 * Supports little- and big-endian classic TIFF (magic 42), chunky or planar
 * configuration, and none/PackBits/Deflate/LZW compression with predictor 1 or 2.
 *
 * @param inputPath - Absolute path to the `.tif`/`.tiff` file.
 * @returns The lossless planar raster.
 * @throws {Error} On BigTIFF, unsupported compression/tiles, a separated image
 *   with no colour metadata, or truncation.
 *
 * @example
 * ```typescript
 * const raster = await parseTiffSpotRaster('/data/plate.tif');
 * ```
 */
export const parseTiffSpotRaster = async (
  inputPath: string,
  options?: ParseSpotRasterOptions,
): Promise<ParsedSpotRaster> =>
  parseTiffSpotRasterBytes(await readFileBytes(inputPath), inputPath, options);

/**
 * Parse in-memory TIFF bytes into a {@link ParsedSpotRaster}.
 *
 * @param data - Complete TIFF file bytes.
 * @param inputLabel - Human-readable source label for errors.
 * @returns The lossless planar raster.
 * @throws {Error} On invalid TIFF structure, unsupported compression, or truncation.
 */
/**
 * Resolves a TIFF extra ink name from Tag 333 /InkNames.
 *
 * TIFF 6.0 stores all ink names in channel order (process inks first when
 * InkSet=1); some nonstandard files store only extra names (InkSet=2 / partial).
 */
const splitTiffInkNames = (ascii: string | undefined): string[] => {
  if (ascii === undefined) return [];
  const names = ascii.split('\0');
  // TIFF Tag 333 is NUL-delimited. Strip only trailing empty terminators so
  // interior empty placeholders keep later ink names at their channel index.
  while (names.length > 0 && names[names.length - 1] === '') names.pop();
  return names;
};

const resolveTiffExtraInkName = (
  inkNames: readonly string[],
  processChannels: number,
  extraIndex: number,
): string | undefined => {
  if (inkNames.length === 0) return undefined;
  const name = inkNames[processChannels + extraIndex];
  return name !== undefined && name.length > 0 ? name : undefined;
};

export const parseTiffSpotRasterBytes = async (
  data: Uint8Array,
  inputLabel = '<memory>',
  options?: ParseSpotRasterOptions,
): Promise<ParsedSpotRaster> => {
  const assumeSrgbForUntaggedRgb = options?.assumeSrgbForUntaggedRgb === true;
  if (data.length < 8) {
    throw new Error(`TIFF file too short: ${inputLabel}`);
  }
  const byteOrderByte = data[0] as number;
  let littleEndian: boolean;
  if (byteOrderByte === 0x49) littleEndian = true;
  else if (byteOrderByte === 0x4d) littleEndian = false;
  else throw new Error(`Invalid TIFF byte order marker 0x${byteOrderByte.toString(16)}`);

  const file = new BinaryReader(data, littleEndian);
  file.skip(2, 'TIFF byte-order marker');
  const magic = file.u16('TIFF magic');
  if (magic !== 42) {
    throw new Error(`Unsupported TIFF magic ${magic} (BigTIFF is not supported)`);
  }
  const ifdOffset = file.u32('IFD offset');
  const ifd = parseTiffIfd(file, ifdOffset);

  const {
    width,
    height,
    samplesPerPixel,
    compression,
    photometric,
    planar,
    predictor,
    rowsPerStrip,
    inkSet,
    bitsPerComponent,
    mode,
    processChannels,
    extraCount,
  } = validateTiffHeaderFields(ifd);
  const inkNamesValue = ifd.get(TIFF_TAG.INK_NAMES);
  const extraSamples = getArray(ifd, TIFF_TAG.EXTRA_SAMPLES);
  const irbBytes = getBytes(ifd, TIFF_TAG.PHOTOSHOP_IRB);
  const tiffIccBytes = getBytes(ifd, TIFF_TAG.ICC_PROFILE);
  const tiffIccProfile = tiffIccBytes.length > 0 ? tiffIccBytes : undefined;
  const xResolution = getArray(ifd, TIFF_TAG.X_RESOLUTION)[0];
  const yResolution = getArray(ifd, TIFF_TAG.Y_RESOLUTION)[0];
  const resolutionUnit = getScalar(ifd, TIFF_TAG.RESOLUTION_UNIT, 2);
  const rawResolution = xResolution ?? yResolution;
  let dpi: number | undefined;
  if (rawResolution !== undefined && Number.isFinite(rawResolution) && rawResolution > 0) {
    if (resolutionUnit === 2) dpi = rawResolution;
    else if (resolutionUnit === 3) dpi = rawResolution * 2.54;
  }

  // Tiles are not supported.
  if (ifd.has(TIFF_TAG.TILE_WIDTH) && !ifd.has(TIFF_TAG.STRIP_OFFSETS)) {
    throw new Error('TIFF tile-based images are not supported');
  }

  const stripOffsets = getArray(ifd, TIFF_TAG.STRIP_OFFSETS);
  const stripByteCounts = getArray(ifd, TIFF_TAG.STRIP_BYTE_COUNTS);
  if (stripOffsets.length === 0 || stripByteCounts.length === 0) {
    throw new Error('TIFF missing strip offsets or byte counts');
  }
  if (stripByteCounts.length !== stripOffsets.length) {
    throw new Error(
      `TIFF StripByteCounts length (${stripByteCounts.length}) does not match StripOffsets length (${stripOffsets.length})`,
    );
  }

  const bytesPerSample = bitsPerComponent === 16 ? 2 : 1;

  const irb = parseIrb(irbBytes, tiffIccProfile, assumeSrgbForUntaggedRgb);

  // Build extra-channel names from IRB, fall back to InkNames.
  const irbNames = irb.unicodeAlphaNames.length > 0 ? irb.unicodeAlphaNames : irb.alphaNames;
  const inkNames = splitTiffInkNames(inkNamesValue?.ascii);
  const alignedIrbNames = alignToExtraChannels(irbNames, extraCount, false);
  const displayInfo = irb.displayInfoV2.length > 0 ? irb.displayInfoV2 : irb.displayInfoV1;
  const alignedDisplay = alignToExtraChannels(displayInfo, extraCount, false);
  const alignedIds = alignToExtraChannels(irb.alphaIdentifiers, extraCount, false);
  const altSpotMap: ReadonlyMap<number, SpotAlternateSpec> = new Map(
    irb.alternateSpotColors.map((s) => [s.channelId, s.color]),
  );

  // Classify extra samples.
  const spots: ClassifiedSpot[] = [];
  const alphas: ClassifiedAlpha[] = [];
  let spotOrdinal = 0;
  for (let i = 0; i < extraCount; i += 1) {
    const display = alignedDisplay[i];
    const extraSample = extraSamples[i];
    // TIFF ExtraSamples=0 means "unspecified" (not alpha); with no DisplayInfo
    // it is an extra ink channel, matching the absent-ExtraSamples policy.
    const isSpot = display?.kind === 2
      || (display === undefined && (extraSample === undefined || extraSample === 0));
    if (isSpot) {
      // Spot channel.
      const name =
        alignedIrbNames[i] ??
        resolveTiffExtraInkName(inkNames, processChannels, i) ??
        `Spot ${spotOrdinal + 1}`;
      const alternate = resolveSpotAlternate(
        display,
        alignedIds[i],
        altSpotMap,
        irb.iccProfile,
        name,
        assumeSrgbForUntaggedRgb,
      );
      spots.push({
        spotName: name,
        alternate,
        ...(display !== undefined && { solidity: display.opacity / 100 }),
        extraIndex: i,
      });
      spotOrdinal += 1;
    } else {
      const name =
        alignedIrbNames[i] ??
        resolveTiffExtraInkName(inkNames, processChannels, i) ??
        `Alpha ${alphas.length + 1}`;
      alphas.push({
        ...(name !== undefined && { name }),
        isTransparency: false,
        ...(extraSample === 1 && { associated: true }),
        extraIndex: i,
      });
    }
  }

  // Decode strips into a full (chunky or planar) sample buffer.
  if (bitsPerComponent === 1 && samplesPerPixel > 1 && planar !== 2) {
    throw new Error('1-bit chunky TIFF with multiple samples per pixel is not supported');
  }
  const oneBitRowBytes = Math.ceil(width / 8);
  const rowSampleBytes = bitsPerComponent === 1
    ? oneBitRowBytes
    : planar === 2
      ? width * bytesPerSample
      : width * samplesPerPixel * bytesPerSample;
  const rowsPerStripSafe = rowsPerStrip > 0 ? rowsPerStrip : height;
  const stripsPerPlane = Math.ceil(height / rowsPerStripSafe);
  const totalExpected = bitsPerComponent === 1
    ? height * oneBitRowBytes * (planar === 2 ? samplesPerPixel : 1)
    : height * width * samplesPerPixel * bytesPerSample;

  let decodedLength = 0;
  const strips: Uint8Array[] = [];
  for (let s = 0; s < stripOffsets.length; s += 1) {
    const off = stripOffsets[s] as number;
    const len = stripByteCounts[s] as number;
    if (len <= 0) {
      throw new Error(`TIFF strip ${s} has invalid byte count ${len}`);
    }
    if (off < 0 || off + len > data.length) {
      throw new Error(
        `TIFF strip ${s} range [${off}, ${off + len}) exceeds file size ${data.length}`,
      );
    }
    const stripIndexInPlane = s % stripsPerPlane;
    const rowsInThis = Math.min(rowsPerStripSafe, height - stripIndexInPlane * rowsPerStripSafe);
    const expected = rowsInThis * rowSampleBytes;
    const compressed = data.slice(off, off + len);
    const strip = await decodeTiffChunk(compressed, expected, compression, rowSampleBytes, rowsInThis);
    strips.push(strip);
    decodedLength += strip.length;
  }
  if (decodedLength !== totalExpected) {
    throw new Error(`TIFF decoded ${decodedLength} bytes, expected ${totalExpected}`);
  }

  // Concatenate decoded strips.
  const full = new Uint8Array(decodedLength);
  let fullOffset = 0;
  for (const s of strips) {
    full.set(s, fullOffset);
    fullOffset += s.length;
  }

  // Undo predictor per row (per plane).
  if (predictor === 2) {
    if (bitsPerComponent !== 8 && bitsPerComponent !== 16) {
      throw new Error(`TIFF predictor 2 unsupported for ${bitsPerComponent}-bit data`);
    }
    if (planar === 2) {
      // Each plane occupies height rows of width*bytesPerSample.
      const planeRowBytes = width * bytesPerSample;
      for (let p = 0; p < samplesPerPixel; p += 1) {
        const planeStart = p * height * planeRowBytes;
        for (let row = 0; row < height; row += 1) {
          const rowStart = planeStart + row * planeRowBytes;
          undoHorizontalDifferencing(full.subarray(rowStart, rowStart + planeRowBytes), planeRowBytes, bytesPerSample as 1 | 2, littleEndian);
        }
      }
    } else {
      // Chunky: deinterleave handled below; predictor must be undone per plane per row,
      // which requires deinterleaving first. Defer by deinterleaving then undoing.
      // (Handled after deinterleave below.)
    }
  }

  // Deinterleave / assemble planes.
  const planes: Array<Uint8Array | Uint16Array> = [];
  if (bitsPerComponent === 1) {
    const planePackedBytes = height * oneBitRowBytes;
    const planeCount = planar === 2 ? samplesPerPixel : 1;
    for (let p = 0; p < planeCount; p += 1) {
      const start = p * planePackedBytes;
      planes.push(unpack1BitPlane(full.slice(start, start + planePackedBytes), width, height));
    }
  } else if (planar === 2) {
    const planeBytes = height * width * bytesPerSample;
    for (let p = 0; p < samplesPerPixel; p += 1) {
      planes.push(bytesToPlane(
        full.slice(p * planeBytes, (p + 1) * planeBytes),
        bitsPerComponent,
        littleEndian,
      ));
    }
  } else {
    // Chunky: deinterleave into per-plane byte arrays.
    const planeBytes = height * width * bytesPerSample;
    const rawPlanes: Uint8Array[] = [];
    for (let p = 0; p < samplesPerPixel; p += 1) rawPlanes.push(new Uint8Array(planeBytes));
    let sampleIdx = 0;
    for (let px = 0; px < width * height; px += 1) {
      for (let p = 0; p < samplesPerPixel; p += 1) {
        const off = px * bytesPerSample;
        for (let b = 0; b < bytesPerSample; b += 1) {
          (rawPlanes[p] as Uint8Array)[off + b] = full[sampleIdx] as number;
          sampleIdx += 1;
        }
      }
    }
    if (predictor === 2) {
      for (const raw of rawPlanes) {
        for (let row = 0; row < height; row += 1) {
          const rowStart = row * width * bytesPerSample;
          undoHorizontalDifferencing(raw.subarray(rowStart, rowStart + width * bytesPerSample), width * bytesPerSample, bytesPerSample as 1 | 2, littleEndian);
        }
      }
    }
    for (const raw of rawPlanes) planes.push(bytesToPlane(raw, bitsPerComponent, littleEndian));
  }

  // Apply polarity and assemble.
  const rasterPlanes: Array<Uint8Array | Uint16Array> = [];
  const parsedSpots: ParsedSpotChannel[] = [];
  const alphaChannels: ParsedAlphaChannel[] = [];

  if (photometric === TIFF_PHOTOMETRIC.SEPARATED) {
    if (inkSet === 1) {
      // CMYK colour planes: TIFF standard polarity, output directly.
      for (let i = 0; i < 4; i += 1) {
        rasterPlanes.push(planes[i] as Uint8Array | Uint16Array);
      }
    }
    // Spot extra planes: inverted.
    for (const spot of spots) {
      const raw = planes[processChannels + spot.extraIndex] as Uint8Array | Uint16Array;
      const plane = invertPlane(raw, bitsPerComponent);
      const planeIndex = rasterPlanes.length;
      rasterPlanes.push(plane);
      parsedSpots.push({
        spotName: spot.spotName,
        alternate: spot.alternate,
        ...(spot.solidity !== undefined && { solidity: spot.solidity }),
        planeIndex,
      });
    }
    for (const alpha of alphas) {
      const raw = planes[processChannels + alpha.extraIndex] as Uint8Array | Uint16Array;
      alphaChannels.push({ data: raw, ...(alpha.name !== undefined && { name: alpha.name }), ...(alpha.associated !== undefined && { associated: alpha.associated }), isTransparency: false });
    }
  } else {
    // Grayscale tone plane.
    for (const alpha of alphas) {
      const raw = planes[processChannels + alpha.extraIndex] as Uint8Array | Uint16Array;
      alphaChannels.push({ data: raw, ...(alpha.name !== undefined && { name: alpha.name }), ...(alpha.associated !== undefined && { associated: alpha.associated }), isTransparency: false });
    }
    let tone = planes[0] as Uint8Array | Uint16Array;
    if (photometric === TIFF_PHOTOMETRIC.BLACK_IS_ZERO) {
      const associated = alphaChannels.find((alpha) => alpha.associated === true);
      if (associated !== undefined) {
        const max = maxSample(bitsPerComponent);
        if (tone instanceof Uint16Array) {
          const straight = new Uint16Array(tone.length);
          for (let i = 0; i < tone.length; i += 1) {
            straight[i] = unpremultiplySample(tone[i] as number, associated.data[i] as number, max);
          }
          tone = straight;
        } else {
          const straight = new Uint8Array(tone.length);
          for (let i = 0; i < tone.length; i += 1) {
            straight[i] = unpremultiplySample(tone[i] as number, associated.data[i] as number, max);
          }
          tone = straight;
        }
        associated.associated = false;
      }
      tone = invertPlane(tone, bitsPerComponent);
    }
    rasterPlanes.push(tone);
    if (spots.length > 0) {
      throw new Error('Grayscale TIFF with spot channels is not supported');
    }
  }

  const embeddedIcc = irb.iccProfile ?? tiffIccProfile;
  return {
    format: 'tiff',
    width,
    height,
    ...(dpi !== undefined && { dpi }),
    ...(embeddedIcc !== undefined && { iccProfile: embeddedIcc }),
    bitsPerComponent,
    mode,
    planes: rasterPlanes,
    spots: parsedSpots,
    alphaChannels,
  };
};

/* ------------------------------------------------------------------ */
/* Public API                                                          */
/* ------------------------------------------------------------------ */

/**
 * Evaluate a duotone transfer curve at a given gray density by piecewise-linear
 * interpolation between defined points.
 *
 * @param curve - The duotone transfer curve.
 * @param density - Input gray density in 0..1 (0 = white, 1 = black).
 * @returns Ink density in 0..1.
 * @throws This function does not throw.
 *
 * @example
 * ```typescript
 * evaluateDuotoneCurve({ points: [0, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1] }, 0.5); // 1
 * ```
 */
export const evaluateDuotoneCurve = (
  curve: DuotoneTransferCurve,
  density: number,
): number => {
  const defined: Array<{ x: number; y: number }> = [];
  const points = curve.points;
  for (let i = 0; i < points.length && i < DUOTONE_DENSITY_STEPS.length; i += 1) {
    const y = points[i];
    if (y !== null && y !== undefined) {
      defined.push({ x: DUOTONE_DENSITY_STEPS[i] as number, y });
    }
  }
  if (defined.length === 0) return 0;
  const x = clamp01(density);
  const first = defined[0] as { x: number; y: number };
  const last = defined[defined.length - 1] as { x: number; y: number };
  if (x <= first.x) return clamp01(first.y);
  if (x >= last.x) return clamp01(last.y);
  for (let i = 1; i < defined.length; i += 1) {
    const a = defined[i - 1] as { x: number; y: number };
    const b = defined[i] as { x: number; y: number };
    if (x <= b.x) {
      const t = (x - a.x) / (b.x - a.x);
      return clamp01(a.y + t * (b.y - a.y));
    }
  }
  return clamp01(last.y);
};

/**
 * True when the path has a spot-raster extension (`.psd`/`.psb`/`.tif`/`.tiff`).
 *
 * @param inputPath - File path.
 * @returns Whether the extension is a supported spot-raster container.
 * @throws This function does not throw.
 */
export const isSpotRasterExtension = (inputPath: string): boolean =>
  isPsdPath(inputPath) || isTiffPath(inputPath);

/**
 * Parse a spot-raster file, dispatching on extension.
 *
 * @param inputPath - Absolute path to the file.
 * @returns The lossless planar raster.
 * @throws {Error} When the extension is not `.psd`/`.psb`/`.tif`/`.tiff`.
 */
export const parseSpotRaster = async (
  input: string | Uint8Array,
  options?: ParseSpotRasterOptions,
): Promise<ParsedSpotRaster> => {
  if (typeof input === 'string') {
    if (isPsdPath(input)) return parsePsdSpotRaster(input, options);
    if (isTiffPath(input)) return parseTiffSpotRaster(input, options);
    throw new Error(`Unsupported spot-raster extension: ${input}`);
  }
  const format = detectSpotRasterFormat(input);
  if (format === 'psd') return parsePsdSpotRasterBytes(input, '<memory>', options);
  if (format === 'tiff') return parseTiffSpotRasterBytes(input, '<memory>', options);
  throw new Error('Unrecognized spot-raster buffer signature (expected PSD/PSB or TIFF)');
};

/**
 * Detects the raster container format from magic bytes.
 *
 * @param data - File bytes.
 * @returns `'psd'`, `'tiff'`, or `null` when unrecognized.
 * @throws This function does not throw.
 */
const detectSpotRasterFormat = (data: Uint8Array): 'psd' | 'tiff' | null => {
  if (data.length >= 4 && decodeAscii(data.slice(0, 4)) === '8BPS') return 'psd';
  if (data.length >= 4) {
    const b0 = data[0] as number;
    const b1 = data[1] as number;
    if ((b0 === 0x49 && b1 === 0x49) || (b0 === 0x4d && b1 === 0x4d)) {
      const magic = new BinaryReader(data, b0 === 0x49).at(2).u16('TIFF magic');
      if (magic === 42) return 'tiff';
    }
  }
  return null;
};

/**
 * Convert classified spot/duotone inks into {@link PlacedSpotInkInfo} records.
 *
 * @param inks - Spot name/alternate/solidity records.
 * @param format - `'psd'` or `'tiff'`.
 * @returns Placed spot ink info records.
 * @throws This function does not throw.
 */
const toPlacedSpotInkInfo = (
  inks: Array<{ spotName: string; alternate: SpotAlternateSpec; solidity?: number }>,
  format: 'psd' | 'tiff',
): PlacedSpotInkInfo[] =>
  inks.map((ink) => ({
    spotName: ink.spotName,
    alternate: ink.alternate,
    ...(ink.solidity !== undefined && { solidity: ink.solidity }),
    sourceFormat: format,
  }));

/**
 * Read header/IRB/duotone metadata for a PSD/PSB file without decoding pixels.
 *
 * @param data - Full file bytes.
 * @returns Metadata summary, or `null` if the header cannot be parsed.
 * @throws This function does not throw (returns `null` on any parse failure).
 */
const readPsdMetadata = (
  data: Uint8Array,
  strict = false,
  assumeSrgbForUntaggedRgb = false,
): SpotRasterMetadata | null => {
  try {
    const r = new BinaryReader(data, false);
    if (decodeAscii(r.bytes(4, 'PSD signature')) !== '8BPS') {
      if (strict) throw new Error('Not a PSD/PSB file (bad signature)');
      return null;
    }
    const versionRaw = r.u16('PSD version');
    if (versionRaw !== 1 && versionRaw !== 2) {
      if (strict) throw new Error(`Unsupported PSD version ${versionRaw}`);
      return null;
    }
    r.skip(6, 'PSD reserved');
    const channelCount = r.u16('PSD channel count');
    const height = r.u32('PSD height');
    const width = r.u32('PSD width');
    const depthRaw = r.u16('PSD depth');
    const colorMode = r.u16('PSD colour mode');
    validatePsdHeaderFields(width, height, depthRaw, colorMode, channelCount);
    const colorModeDataLen = r.u32('PSD colour mode data length');
    const colorModeData = r.bytes(colorModeDataLen, 'PSD colour mode data');
    const irbLen = r.u32('PSD image resources length');
    const irbBytes = r.bytes(irbLen, 'PSD image resources');
    const irb = parseIrb(irbBytes, undefined, assumeSrgbForUntaggedRgb);

    const isDuotone = colorMode === PSD_COLOR_MODE.DUOTONE;
    const isGrayscaleOrBitmap =
      (colorMode === PSD_COLOR_MODE.GRAYSCALE && depthRaw === 8) ||
      (colorMode === PSD_COLOR_MODE.BITMAP && depthRaw === 1);
    let hasTransparency = false;
    const layerLengthBytes = versionRaw === 2 ? 8 : 4;
    if (r.available() >= layerLengthBytes) {
      hasTransparency = readPsdLayerTransparency(r, versionRaw);
    }

    if (isDuotone) {
      const inks = applyAlternateDuotoneColors(
        parseDuotoneBlock(colorModeData, irb.iccProfile, assumeSrgbForUntaggedRgb),
        irb,
      );
      return {
        spotChannels: toPlacedSpotInkInfo(
          inks.map((ink) => ({ spotName: ink.spotName, alternate: ink.alternate })),
          'psd',
        ),
        isDuotone,
        isGrayscaleOrBitmap: false,
      };
    }

    let spotChannels: PlacedSpotInkInfo[] = [];
    if (
      colorMode === PSD_COLOR_MODE.CMYK
      || colorMode === PSD_COLOR_MODE.RGB
      || colorMode === PSD_COLOR_MODE.LAB
      || colorMode === PSD_COLOR_MODE.GRAYSCALE
    ) {
      const colorChannels = psdColorChannelCount(colorMode);
      const extraCount = channelCount - colorChannels;
      if (extraCount >= 0) {
        const classification = classifyExtraChannels(
          extraCount,
          hasTransparency,
          irb,
          colorChannels,
          assumeSrgbForUntaggedRgb,
        );
        if (colorMode === PSD_COLOR_MODE.GRAYSCALE && classification.spots.length > 0) {
          throw new Error('Grayscale PSD with spot channels is not supported');
        }
        spotChannels = toPlacedSpotInkInfo(
          classification.spots.map((s) => ({
            spotName: s.spotName,
            alternate: s.alternate,
            ...(s.solidity !== undefined && { solidity: s.solidity }),
          })),
          'psd',
        );
      }
    }

    return { spotChannels, isDuotone, isGrayscaleOrBitmap };
  } catch (error) {
    logger.debug('Failed to parse PSD spot metadata', { error });
    if (strict) throw error;
    return null;
  }
};

/**
 * Read header/IRB metadata for a TIFF file without decoding pixel strips.
 *
 * @param data - Full file bytes.
 * @returns Metadata summary, or `null` if the header cannot be parsed.
 * @throws This function does not throw (returns `null` on any parse failure).
 */
const readTiffMetadata = (
  data: Uint8Array,
  strict = false,
  assumeSrgbForUntaggedRgb = false,
): SpotRasterMetadata | null => {
  try {
    if (data.length < 8) {
      if (strict) throw new Error('TIFF file too short');
      return null;
    }
    const b0 = data[0] as number;
    let littleEndian: boolean;
    if (b0 === 0x49) littleEndian = true;
    else if (b0 === 0x4d) littleEndian = false;
    else {
      if (strict) throw new Error(`Invalid TIFF byte order marker 0x${b0.toString(16)}`);
      return null;
    }
    const file = new BinaryReader(data, littleEndian);
    file.skip(2, 'TIFF byte-order marker');
    const magic = file.u16('TIFF magic');
    if (magic !== 42) {
      if (strict) throw new Error(`Unsupported TIFF magic ${magic} (BigTIFF is not supported)`);
      return null;
    }
    const ifdOffset = file.u32('IFD offset');
    const ifd = parseTiffIfd(file, ifdOffset);

    const {
      photometric,
      bitsPerComponent: bpc,
      processChannels,
      extraCount,
    } = validateTiffHeaderFields(ifd);
    const inkNamesValue = ifd.get(TIFF_TAG.INK_NAMES);
    const irbBytes = getBytes(ifd, TIFF_TAG.PHOTOSHOP_IRB);

    const isGrayscaleOrBitmap =
      (photometric === TIFF_PHOTOMETRIC.WHITE_IS_ZERO ||
        photometric === TIFF_PHOTOMETRIC.BLACK_IS_ZERO) &&
      (bpc === 1 || bpc === 8);

    let spotChannels: PlacedSpotInkInfo[] = [];
    if (photometric === TIFF_PHOTOMETRIC.SEPARATED) {
      const metadataIcc = getBytes(ifd, TIFF_TAG.ICC_PROFILE);
      const irb = parseIrb(
        irbBytes,
        metadataIcc.length > 0 ? metadataIcc : undefined,
        assumeSrgbForUntaggedRgb,
      );
      if (extraCount >= 0) {
        const displayInfo = irb.displayInfoV2.length > 0 ? irb.displayInfoV2 : irb.displayInfoV1;
        const irbNames = irb.unicodeAlphaNames.length > 0 ? irb.unicodeAlphaNames : irb.alphaNames;
        const inkNames = splitTiffInkNames(inkNamesValue?.ascii);
        const alignedDisplay = alignToExtraChannels(displayInfo, extraCount, false);
        const alignedNames = alignToExtraChannels(irbNames, extraCount, false);
        const alignedIds = alignToExtraChannels(irb.alphaIdentifiers, extraCount, false);
        const altSpotMap: ReadonlyMap<number, SpotAlternateSpec> = new Map(
          irb.alternateSpotColors.map((s) => [s.channelId, s.color]),
        );
        const extraSamples = getArray(ifd, TIFF_TAG.EXTRA_SAMPLES);
        const spots: Array<{ spotName: string; alternate: SpotAlternateSpec; solidity?: number }> = [];
        let spotOrdinal = 0;
        for (let i = 0; i < extraCount; i += 1) {
          const display = alignedDisplay[i];
          const extraSample = extraSamples[i];
          // ExtraSamples=0 is unspecified, not alpha; classify as extra ink.
          const isSpot = display?.kind === 2
            || (display === undefined && (extraSample === undefined || extraSample === 0));
          if (isSpot) {
            const name =
              alignedNames[i] ??
              resolveTiffExtraInkName(inkNames, processChannels, i) ??
              `Spot ${spotOrdinal + 1}`;
            const alternate = resolveSpotAlternate(
              display,
              alignedIds[i],
              altSpotMap,
              irb.iccProfile,
              name,
              assumeSrgbForUntaggedRgb,
            );
            spots.push({ spotName: name, alternate, ...(display !== undefined && { solidity: display.opacity / 100 }) });
            spotOrdinal += 1;
          }
        }
        spotChannels = toPlacedSpotInkInfo(spots, 'tiff');
      }
    }

    // TIFF duotone ink/curve extraction is intentionally not implemented: a
    // grayscale TIFF that encodes a duotone intent is reported as grayscale.
    return { spotChannels, isDuotone: false, isGrayscaleOrBitmap };
  } catch (error) {
    logger.debug('Failed to parse TIFF spot metadata', { error });
    if (strict) throw error;
    return null;
  }
};

/**
 * Read spot-raster metadata (spot channels, duotone, grayscale/bitmap) without
 * decoding pixel planes.
 *
 * @param input - File path or complete PSD/TIFF bytes.
 * @param options - `strict: true` rethrows parse errors instead of returning `null`.
 * @returns Metadata, or `null` for an unsupported file/format.
 * @throws {Error} When `strict` is true and parsing the recognized container fails.
 *
 * @example
 * ```typescript
 * const meta = await readSpotRasterMetadata('/data/artwork.psd');
 * // { spotChannels: [{ spotName: 'PANTONE 185 C', ... }], isDuotone: false, isGrayscaleOrBitmap: false }
 * ```
 */
export const readSpotRasterMetadata = async (
  input: string | Uint8Array,
  options?: { strict?: boolean; assumeSrgbForUntaggedRgb?: boolean },
): Promise<SpotRasterMetadata | null> => {
  const strict = options?.strict === true;
  const assumeSrgbForUntaggedRgb = options?.assumeSrgbForUntaggedRgb === true;
  if (typeof input === 'string') {
    if (!isSpotRasterExtension(input)) return null;
    let data: Uint8Array;
    try {
      data = await readFileBytes(input);
    } catch (error) {
      logger.debug('Failed to read spot-raster file for metadata', { inputPath: input, error });
      if (strict) throw error;
      return null;
    }
    if (isPsdPath(input)) return readPsdMetadata(data, strict, assumeSrgbForUntaggedRgb);
    return readTiffMetadata(data, strict, assumeSrgbForUntaggedRgb);
  }
  const format = detectSpotRasterFormat(input);
  if (format === 'psd') return readPsdMetadata(input, strict, assumeSrgbForUntaggedRgb);
  if (format === 'tiff') return readTiffMetadata(input, strict, assumeSrgbForUntaggedRgb);
  if (strict) throw new Error('Unrecognized spot-raster buffer signature (expected PSD/PSB or TIFF)');
  return null;
};
