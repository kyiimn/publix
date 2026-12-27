/**
 * Pure TypeScript JP2/JPX container box parser for ISO 15930-7 §6.8/§6.27.
 *
 * Uses only `Uint8Array`/`DataView` (no native dependencies) and all binary
 * reads are bounds-checked with guarded box traversal.
 *
 * @module pdfx4/jpx-parser
 */

/** Parsed `colr` (colour specification) box. */
export type JpxColorSpec =
  | { meth: 1; enumCs: number; prec: number; approx: number }
  | { meth: 2 | 3; iccProfile: Uint8Array; prec: number; approx: number }
  | { meth: number; prec: number; approx: number };

/** Parsed channel definition from a `cdef` box. */
export type JpxChannelDef = {
  /** Channel index (`Cn`). */
  channelIndex: number;
  /** Channel type (`Typ`): 0=colour, 1=opacity, 2=premultiplied opacity, 65535=unspecified. */
  channelType: number;
  /** Channel association (`Asoc`). */
  association: number;
};

/** Parsed component mapping from a `cmap` box. */
export type JpxComponentMapping = {
  /** Source component index (`CMP`). */
  componentIndex: number;
  /** Mapping type (`MTYP`). */
  mappingType: number;
  /** Palette column index (`PCOL`). */
  paletteColumn: number;
};

/** Result of {@link parseJpxStream}. */
export type JpxParseResult =
  | {
      ok: true;
      /** `ftyp` major brand (e.g. `'jp2 '`, `'jpx '`). */
      brand: string;
      width: number;
      height: number;
      /** Number of image components (`ihdr` `NC`). */
      numComponents: number;
      /** Bits per component (`bpc`/`bpcc`), length === `numComponents`. */
      bitsPerComponent: number[];
      /** True when any component has the signed bit (0x80) set. */
      hasSignedComponent: boolean;
      /** `ihdr` compression type (`C`, standard is 7). */
      compressionType: number;
      /** Colour specifications from `colr` boxes inside `jp2h`. */
      colorSpecs: JpxColorSpec[];
      /** Channel definitions from `cdef` (empty when absent). */
      channelDefs: JpxChannelDef[];
      /** True when a `pclr` palette box exists. */
      hasPalette: boolean;
      /** Effective palette/output channel count (`pclr` NPC or `cmap` mapped channel count). */
      paletteChannelCount?: number;
      /** Number of palette entries (`pclr` NE). */
      paletteEntries?: number;
      /** Bits per palette channel (`pclr` descriptors). */
      paletteBitsPerChannel?: number[];
      /** True when any palette channel uses the signed bit. */
      paletteHasSignedChannel?: boolean;
      /** Component mappings from `cmap` (empty when absent). */
      componentMappings: JpxComponentMapping[];
    }
  | {
      ok: false;
      reason: string;
    };

const JP2_SIGNATURE = [
  0x00, 0x00, 0x00, 0x0c, 0x6a, 0x50, 0x20, 0x20, 0x0d, 0x0a, 0x87, 0x0a,
] as const;
const BOX_HEADER_BYTES = 8;
const XLBOX_HEADER_BYTES = 16;
const MAX_BOXES = 4096;
const SIGNATURE_BOX_LENGTH = 12;
const FTYP_MIN_PAYLOAD = 8;
const ALLOWED_FTYP_BRANDS: ReadonlySet<string> = new Set(['jp2 ', 'jpx ']);
const ALLOWED_CDEF_TYPES: ReadonlySet<number> = new Set([0, 1, 2, 0xffff]);
const IHDR_PAYLOAD_LENGTH = 14;
const CDEF_HEADER_BYTES = 2;
const CDEF_ENTRY_BYTES = 6;
const BPC_VARIABLE_MARKER = 0xff;
const BITS_MASK = 0x7f;
const SIGNED_BIT = 0x80;
const BYTES_PER_ASCII = 4;
const UINT32_BYTES = 4;
const UINT16_BYTES = 2;
const PCLR_HEADER_BYTES = 3;
const PCLR_MAX_ENTRIES = 1024;
const PCLR_MAX_CHANNELS = 255;
const CMAP_ENTRY_BYTES = 4;
const TRAILING_WS_TAB = 0x09;
const TRAILING_WS_LF = 0x0a;
const TRAILING_WS_CR = 0x0d;
const TRAILING_WS_SPACE = 0x20;

type BoxHeader = {
  type: string;
  payloadStart: number;
  boxEnd: number;
};

type BoxHeaderResult =
  | { ok: true; header: BoxHeader }
  | { ok: false; reason: string };

/**
 * Reads a 4-byte ASCII box type/signature from a byte array.
 *
 * @param bytes - Source bytes.
 * @param offset - Starting offset (pre-validated by caller).
 * @returns Four-character ASCII string.
 * @throws This function does not throw.
 */
const readAscii4 = (bytes: Uint8Array, offset: number): string => {
  let out = '';
  for (let i = 0; i < BYTES_PER_ASCII; i += 1) {
    out += String.fromCharCode(bytes[offset + i] ?? 0);
  }
  return out;
};

/**
 * Reads and validates a JP2/JPX box header at `offset`, supporting 32-bit
 * `lbox`, 64-bit `XLBox` (`lbox === 1`), and EOF-terminated `lbox === 0`.
 *
 * @param view - DataView over the complete byte buffer.
 * @param offset - Box start offset.
 * @param end - Exclusive upper bound for the containing range.
 * @returns Parsed box header or a malformed-box reason.
 * @throws This function does not throw.
 */
const readBoxHeader = (
  bytes: Uint8Array,
  view: DataView,
  offset: number,
  end: number,
  allowZeroLength: boolean,
): BoxHeaderResult => {
  if (offset + BOX_HEADER_BYTES > end) {
    return { ok: false, reason: `Truncated JP2/JPX box header at offset ${offset}` };
  }
  const lbox = view.getUint32(offset, false);
  const type = readAscii4(bytes, offset + 4);
  if (lbox === 0) {
    if (!allowZeroLength) {
      return { ok: false, reason: `Nested box ${type} at offset ${offset} cannot use lbox=0` };
    }
    return {
      ok: true,
      header: { type, payloadStart: offset + BOX_HEADER_BYTES, boxEnd: end },
    };
  }
  if (lbox === 1) {
    if (offset + XLBOX_HEADER_BYTES > end) {
      return { ok: false, reason: `Truncated 64-bit box length at offset ${offset}` };
    }
    const xlbox = Number(view.getBigUint64(offset + BOX_HEADER_BYTES, false));
    if (!Number.isSafeInteger(xlbox) || xlbox < XLBOX_HEADER_BYTES || offset + xlbox > end) {
      return { ok: false, reason: `Invalid 64-bit box length ${xlbox} at offset ${offset}` };
    }
    return {
      ok: true,
      header: {
        type,
        payloadStart: offset + XLBOX_HEADER_BYTES,
        boxEnd: offset + xlbox,
      },
    };
  }
  if (lbox < BOX_HEADER_BYTES) {
    return { ok: false, reason: `Invalid box length ${lbox} at offset ${offset}` };
  }
  if (offset + lbox > end) {
    return { ok: false, reason: `Box ${type} at offset ${offset} exceeds container bounds` };
  }
  return {
    ok: true,
    header: { type, payloadStart: offset + BOX_HEADER_BYTES, boxEnd: offset + lbox },
  };
};

type Jp2hParseState = {
  width: number;
  height: number;
  numComponents: number;
  hasIhdr: boolean;
  bpcByte: number;
  bitsPerComponent: number[];
  hasSignedComponent: boolean;
  compressionType: number;
  colorSpecs: JpxColorSpec[];
  channelDefs: JpxChannelDef[];
  hasCdef: boolean;
  hasPalette: boolean;
  hasCmap: boolean;
  pclrChannelCount?: number;
  paletteChannelCount?: number;
  paletteEntries?: number;
  paletteBitsPerChannel?: number[];
  paletteHasSignedChannel?: boolean;
  componentMappings: JpxComponentMapping[];
  bpccBytes?: Uint8Array;
};

/**
 * Checks whether every remaining byte is PDF/JPX trailing whitespace.
 *
 * @param bytes - Complete JP2/JPX byte array.
 * @param offset - Start offset of the remaining tail.
 * @returns True when all remaining bytes are `0x09`, `0x0A`, `0x0D`, or `0x20`.
 * @throws This function does not throw.
 */
const isAllTrailingWhitespace = (bytes: Uint8Array, offset: number): boolean => {
  for (let i = offset; i < bytes.byteLength; i += 1) {
    const b = bytes[i] ?? 0;
    if (
      b !== TRAILING_WS_TAB
      && b !== TRAILING_WS_LF
      && b !== TRAILING_WS_CR
      && b !== TRAILING_WS_SPACE
    ) {
      return false;
    }
  }
  return true;
};

/**
 * Parses the nested boxes of a `jp2h` header superbox into mutable state.
 *
 * @param bytes - Complete JP2/JPX bytes.
 * @param view - DataView over complete bytes.
 * @param start - First inner box offset.
 * @param end - Exclusive end of the `jp2h` box.
 * @param boxCounter - Global box-count guard.
 * @returns Failure reason when malformed, else `undefined`.
 * @throws This function does not throw.
 */
const parseJp2hBoxes = (
  bytes: Uint8Array,
  view: DataView,
  start: number,
  end: number,
  boxCounter: { count: number },
  state: Jp2hParseState,
): string | undefined => {
  let offset = start;
  while (offset < end) {
    const result = readBoxHeader(bytes, view, offset, end, false);
    if (!result.ok) return result.reason;
    const header = result.header;
    boxCounter.count += 1;
    if (boxCounter.count > MAX_BOXES) {
      return `JP2/JPX contains more than ${MAX_BOXES} boxes`;
    }
    const payloadLen = header.boxEnd - header.payloadStart;
    if (header.type === 'ihdr') {
      if (state.hasIhdr) return 'Duplicate ihdr box in jp2h';
      if (payloadLen !== IHDR_PAYLOAD_LENGTH) {
        return `Invalid ihdr box length ${payloadLen} (expected ${IHDR_PAYLOAD_LENGTH})`;
      }
      const p = header.payloadStart;
      state.height = view.getUint32(p, false);
      state.width = view.getUint32(p + UINT32_BYTES, false);
      state.numComponents = view.getUint16(p + UINT32_BYTES * 2, false);
      state.bpcByte = bytes[p + UINT32_BYTES * 2 + UINT16_BYTES] ?? 0;
      state.compressionType = bytes[p + UINT32_BYTES * 2 + UINT16_BYTES + 1] ?? 0;
      state.hasIhdr = true;
    } else if (header.type === 'bpcc') {
      if (state.bpccBytes !== undefined) return 'Duplicate bpcc box in jp2h';
      state.bpccBytes = bytes.subarray(header.payloadStart, header.boxEnd);
    } else if (header.type === 'colr') {
      if (payloadLen < 3) return 'Truncated colr box';
      const p = header.payloadStart;
      const meth = bytes[p] ?? 0;
      const prec = bytes[p + 1] ?? 0;
      const approx = bytes[p + 2] ?? 0;
      if (meth === 1) {
        if (payloadLen < 7) return 'Truncated enumerated colr box';
        const enumCs = view.getUint32(p + 3, false);
        state.colorSpecs.push({ meth: 1, enumCs, prec, approx });
      } else if (meth === 2 || meth === 3) {
        if (payloadLen <= 3) return 'Truncated ICC colr box';
        state.colorSpecs.push({
          meth,
          iccProfile: bytes.subarray(p + 3, header.boxEnd),
          prec,
          approx,
        });
      } else {
        state.colorSpecs.push({ meth, prec, approx });
      }
    } else if (header.type === 'cdef') {
      if (state.hasCdef) return 'Duplicate cdef box';
      if (payloadLen < CDEF_HEADER_BYTES) return 'Truncated cdef box';
      state.hasCdef = true;
      const p = header.payloadStart;
      const count = view.getUint16(p, false);
      if (payloadLen < CDEF_HEADER_BYTES + count * CDEF_ENTRY_BYTES) {
        return `Truncated cdef channel entries (${count} declared)`;
      }
      const seenChannels = new Set<number>();
      let cursor = p + CDEF_HEADER_BYTES;
      for (let i = 0; i < count; i += 1) {
        const channelIndex = view.getUint16(cursor, false);
        const channelType = view.getUint16(cursor + UINT16_BYTES, false);
        const association = view.getUint16(cursor + UINT16_BYTES * 2, false);
        if (!ALLOWED_CDEF_TYPES.has(channelType)) {
          return `Invalid cdef channelType ${channelType}`;
        }
        if (seenChannels.has(channelIndex)) {
          return `Duplicate cdef channelIndex ${channelIndex}`;
        }
        seenChannels.add(channelIndex);
        state.channelDefs.push({ channelIndex, channelType, association });
        cursor += CDEF_ENTRY_BYTES;
      }
    } else if (header.type === 'pclr') {
      if (state.hasPalette) return 'Duplicate pclr box';
      if (payloadLen < PCLR_HEADER_BYTES) return 'Truncated pclr box';
      const p = header.payloadStart;
      const entries = view.getUint16(p, false);
      const channelCount = bytes[p + UINT16_BYTES] ?? 0;
      if (entries < 1 || entries > PCLR_MAX_ENTRIES) {
        return `Invalid pclr entry count ${entries}`;
      }
      if (channelCount < 1 || channelCount > PCLR_MAX_CHANNELS) {
        return `Invalid pclr channel count ${channelCount}`;
      }
      if (payloadLen < PCLR_HEADER_BYTES + channelCount) {
        return 'Truncated pclr bit-depth descriptors';
      }
      const paletteBitsPerChannel: number[] = [];
      let paletteHasSignedChannel = false;
      let bytesPerEntry = 0;
      for (let i = 0; i < channelCount; i += 1) {
        const b = bytes[p + PCLR_HEADER_BYTES + i] ?? 0;
        const signed = (b & SIGNED_BIT) !== 0;
        if (signed) paletteHasSignedChannel = true;
        const bits = (b & BITS_MASK) + 1;
        paletteBitsPerChannel.push(bits);
        bytesPerEntry += Math.ceil(bits / 8);
      }
      const minPayloadLen = PCLR_HEADER_BYTES + channelCount + entries * bytesPerEntry;
      if (payloadLen < minPayloadLen) {
        return `Truncated pclr palette table (expected at least ${minPayloadLen} bytes, got ${payloadLen})`;
      }
      state.hasPalette = true;
      state.pclrChannelCount = channelCount;
      state.paletteEntries = entries;
      state.paletteBitsPerChannel = paletteBitsPerChannel;
      state.paletteHasSignedChannel = paletteHasSignedChannel;
    } else if (header.type === 'cmap') {
      if (state.hasCmap) return 'Duplicate cmap box';
      if (payloadLen === 0 || payloadLen % CMAP_ENTRY_BYTES !== 0) {
        return 'Truncated or empty cmap box';
      }
      state.hasCmap = true;
      let cursor = header.payloadStart;
      const mappingCount = payloadLen / CMAP_ENTRY_BYTES;
      for (let i = 0; i < mappingCount; i += 1) {
        const mappingType = bytes[cursor + UINT16_BYTES] ?? 0;
        if (mappingType !== 0 && mappingType !== 1) {
          return `Invalid cmap mappingType ${mappingType}`;
        }
        state.componentMappings.push({
          componentIndex: view.getUint16(cursor, false),
          mappingType,
          paletteColumn: bytes[cursor + UINT16_BYTES + 1] ?? 0,
        });
        cursor += CMAP_ENTRY_BYTES;
      }
    }
    offset = header.boxEnd;
  }
  return undefined;
};

/**
 * Parses a JPEG 2000 (`JP2`/`JPX`) container stream into header/colour/channel
 * metadata for PDF/X-4 validation.
 *
 * @param bytes - Complete decoded PDF stream bytes.
 * @returns Parsed JPX facts or a failure reason.
 * @throws This function does not throw.
 *
 * @example
 * ```ts
 * const parsed = parseJpxStream(jp2Bytes);
 * if (!parsed.ok) throw new Error(parsed.reason);
 * console.log(parsed.brand, parsed.width, parsed.colorSpecs);
 * ```
 */
export const parseJpxStream = (bytes: Uint8Array): JpxParseResult => {
  if (bytes.byteLength < SIGNATURE_BOX_LENGTH) {
    return { ok: false, reason: 'Truncated JP2/JPX stream' };
  }
  for (let i = 0; i < SIGNATURE_BOX_LENGTH; i += 1) {
    if (bytes[i] !== JP2_SIGNATURE[i]) {
      return { ok: false, reason: 'Missing JP2/JPX signature box (raw J2K codestream is not allowed)' };
    }
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const state: Jp2hParseState = {
    width: 0,
    height: 0,
    numComponents: 0,
    hasIhdr: false,
    bpcByte: 0,
    bitsPerComponent: [],
    hasSignedComponent: false,
    compressionType: 0,
    colorSpecs: [],
    channelDefs: [],
    hasCdef: false,
    hasPalette: false,
    hasCmap: false,
    componentMappings: [],
  };
  let brand: string | undefined;
  let hasFtyp = false;
  let hasJp2h = false;
  let hasJp2c = false;
  let bpccLengthOk = true;
  const boxCounter = { count: 0 };
  let offset = SIGNATURE_BOX_LENGTH;
  while (offset < bytes.byteLength) {
    if (isAllTrailingWhitespace(bytes, offset)) break;
    const result = readBoxHeader(bytes, view, offset, bytes.byteLength, true);
    if (!result.ok) return { ok: false, reason: result.reason };
    const header = result.header;
    boxCounter.count += 1;
    if (boxCounter.count > MAX_BOXES) {
      return { ok: false, reason: `JP2/JPX contains more than ${MAX_BOXES} boxes` };
    }
    const payloadLen = header.boxEnd - header.payloadStart;
    if (header.type === 'ftyp') {
      if (hasFtyp) return { ok: false, reason: 'Duplicate ftyp box' };
      if (payloadLen < FTYP_MIN_PAYLOAD) return { ok: false, reason: 'Truncated ftyp box' };
      brand = readAscii4(bytes, header.payloadStart);
      if (!ALLOWED_FTYP_BRANDS.has(brand)) {
        return { ok: false, reason: `Unsupported JP2/JPX ftyp brand "${brand}"` };
      }
      hasFtyp = true;
    } else if (header.type === 'jp2h') {
      if (hasJp2h) return { ok: false, reason: 'Duplicate jp2h box' };
      hasJp2h = true;
      const error = parseJp2hBoxes(
        bytes,
        view,
        header.payloadStart,
        header.boxEnd,
        boxCounter,
        state,
      );
      if (error !== undefined) return { ok: false, reason: error };
    } else if (header.type === 'jp2c') {
      if (payloadLen === 0) {
        return { ok: false, reason: 'Empty jp2c codestream box' };
      }
      hasJp2c = true;
    }
    offset = header.boxEnd;
  }
  if (!state.hasIhdr) {
    return { ok: false, reason: 'Missing ihdr box in jp2h' };
  }
  if (brand === undefined) {
    return { ok: false, reason: 'Missing ftyp box' };
  }
  if (!hasJp2c) {
    return { ok: false, reason: 'Missing jp2c codestream box' };
  }
  if (state.numComponents === 0) {
    return { ok: false, reason: 'Invalid ihdr numComponents 0' };
  }
  const pclrColumnCount = state.pclrChannelCount;
  if (state.hasCmap) {
    for (const mapping of state.componentMappings) {
      if (mapping.componentIndex >= state.numComponents) {
        return {
          ok: false,
          reason: `cmap componentIndex ${mapping.componentIndex} out of range (numComponents ${state.numComponents})`,
        };
      }
      if (mapping.mappingType === 1) {
        if (!state.hasPalette || pclrColumnCount === undefined) {
          return { ok: false, reason: 'cmap palette mapping (MTYP=1) requires a pclr box' };
        }
        if (mapping.paletteColumn >= pclrColumnCount) {
          return {
            ok: false,
            reason: `cmap paletteColumn ${mapping.paletteColumn} out of range (pclr channels ${pclrColumnCount})`,
          };
        }
      }
    }
    state.paletteChannelCount = state.componentMappings.length;
  } else if (state.hasPalette && pclrColumnCount !== undefined) {
    state.paletteChannelCount = pclrColumnCount;
  }
  const effectiveChannelCount = state.paletteChannelCount ?? state.numComponents;
  for (const def of state.channelDefs) {
    if (def.channelIndex >= effectiveChannelCount) {
      return { ok: false, reason: `cdef channelIndex ${def.channelIndex} out of range` };
    }
  }
  if (state.bpcByte === BPC_VARIABLE_MARKER) {
    if (state.bpccBytes === undefined) {
      return { ok: false, reason: 'Missing bpcc box for variable bits per component' };
    }
    if (state.bpccBytes.length !== state.numComponents) {
      bpccLengthOk = false;
    } else {
      state.bitsPerComponent = [];
      for (const b of state.bpccBytes) {
        const signed = (b & SIGNED_BIT) !== 0;
        if (signed) state.hasSignedComponent = true;
        state.bitsPerComponent.push((b & BITS_MASK) + 1);
      }
    }
    if (!bpccLengthOk) {
      return {
        ok: false,
        reason: `BPCC box length ${state.bpccBytes.length} does not match ihdr numComponents ${state.numComponents}`,
      };
    }
  } else {
    const signed = (state.bpcByte & SIGNED_BIT) !== 0;
    if (signed) state.hasSignedComponent = true;
    const bits = (state.bpcByte & BITS_MASK) + 1;
    state.bitsPerComponent = Array.from({ length: state.numComponents }, () => bits);
  }
  return {
    ok: true,
    brand,
    width: state.width,
    height: state.height,
    numComponents: state.numComponents,
    bitsPerComponent: state.bitsPerComponent,
    hasSignedComponent: state.hasSignedComponent,
    compressionType: state.compressionType,
    colorSpecs: state.colorSpecs,
    channelDefs: state.channelDefs,
    hasPalette: state.hasPalette,
    ...(state.paletteChannelCount !== undefined && { paletteChannelCount: state.paletteChannelCount }),
    ...(state.paletteEntries !== undefined && { paletteEntries: state.paletteEntries }),
    ...(state.paletteBitsPerChannel !== undefined && { paletteBitsPerChannel: state.paletteBitsPerChannel }),
    ...(state.paletteHasSignedChannel !== undefined && { paletteHasSignedChannel: state.paletteHasSignedChannel }),
    componentMappings: state.componentMappings,
  };
};
