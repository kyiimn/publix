import { describe, expect, it } from 'vitest';
import { parseJpxStream } from './jpx-parser.js';

/**
 * Encodes a 4-character ASCII signature as a box type string.
 *
 * @param value - Four-character box type.
 * @returns Length-prefixed ASCII bytes as a Buffer.
 * @throws This function does not throw.
 */
const ascii = (value: string): Buffer => Buffer.from(value, 'latin1');

/**
 * Builds a JP2 box with 32-bit, 64-bit (`xlbox`), or EOF (`lbox=0`) length.
 *
 * @param type - Four-character box type.
 * @param payload - Box payload bytes.
 * @param options - Optional length encoding mode.
 * @returns Complete box bytes.
 * @throws This function does not throw.
 */
const buildBox = (
  type: string,
  payload: Uint8Array,
  options: { xlbox?: boolean; eof?: boolean } = {},
): Buffer => {
  const payloadBuf = Buffer.from(payload);
  if (options.eof === true) {
    const header = Buffer.alloc(8);
    header.writeUInt32BE(0, 0);
    ascii(type).copy(header, 4);
    return Buffer.concat([header, payloadBuf]);
  }
  if (options.xlbox === true) {
    const header = Buffer.alloc(16);
    header.writeUInt32BE(1, 0);
    ascii(type).copy(header, 4);
    header.writeBigUInt64BE(BigInt(16 + payloadBuf.length), 8);
    return Buffer.concat([header, payloadBuf]);
  }
  const header = Buffer.alloc(8);
  header.writeUInt32BE(8 + payloadBuf.length, 0);
  ascii(type).copy(header, 4);
  return Buffer.concat([header, payloadBuf]);
};

/**
 * Builds an `ihdr` box payload.
 *
 * @param options - Image header fields.
 * @returns `ihdr` box bytes.
 * @throws This function does not throw.
 */
const buildIhdr = (options: {
  width: number;
  height: number;
  numComponents: number;
  bpcByte: number;
  compressionType?: number;
}): Buffer => {
  const payload = Buffer.alloc(14);
  payload.writeUInt32BE(options.height, 0);
  payload.writeUInt32BE(options.width, 4);
  payload.writeUInt16BE(options.numComponents, 8);
  payload[10] = options.bpcByte;
  payload[11] = options.compressionType ?? 7;
  payload[12] = 0;
  payload[13] = 0;
  return buildBox('ihdr', payload);
};

/**
 * Builds a `colr` box with either enumerated or ICC method.
 *
 * @param options - Colour specification fields.
 * @returns `colr` box bytes.
 * @throws This function does not throw.
 */
const buildColr = (options: {
  meth: number;
  prec?: number;
  approx?: number;
  enumCs?: number;
  icc?: Uint8Array;
}): Buffer => {
  const head = Buffer.from([options.meth, options.prec ?? 7, options.approx ?? 0]);
  if (options.meth === 1) {
    const enumBuf = Buffer.alloc(4);
    enumBuf.writeUInt32BE(options.enumCs ?? 16, 0);
    return buildBox('colr', Buffer.concat([head, enumBuf]));
  }
  return buildBox('colr', Buffer.concat([head, Buffer.from(options.icc ?? [])]));
};

/**
 * Builds a `cdef` box from channel definitions.
 *
 * @param entries - Channel definition triples.
 * @returns `cdef` box bytes.
 * @throws This function does not throw.
 */
const buildCdef = (
  entries: ReadonlyArray<{ cn: number; typ: number; asoc: number }>,
): Buffer => {
  const payload = Buffer.alloc(2 + entries.length * 6);
  payload.writeUInt16BE(entries.length, 0);
  entries.forEach((entry, index) => {
    const offset = 2 + index * 6;
    payload.writeUInt16BE(entry.cn, offset);
    payload.writeUInt16BE(entry.typ, offset + 2);
    payload.writeUInt16BE(entry.asoc, offset + 4);
  });
  return buildBox('cdef', payload);
};

/**
 * Builds a `pclr` palette box.
 *
 * @param options - Palette entry count, channel count, and bit-depth descriptors.
 * @returns `pclr` box bytes.
 * @throws This function does not throw.
 */
const buildPclr = (options: {
  entries?: number;
  channelCount?: number;
  bitDepths?: number[];
} = {}): Buffer => {
  const entries = options.entries ?? 16;
  const channelCount = options.channelCount ?? 3;
  const providedBitDepths = options.bitDepths ?? Array.from({ length: channelCount }, () => 7);
  const bitDepths = Array.from({ length: channelCount }, (_, index) => providedBitDepths[index] ?? 7);
  const bytesPerEntry = bitDepths.reduce(
    (sum, descriptor) => sum + Math.ceil((((descriptor & 0x7f) + 1)) / 8),
    0,
  );
  const payload = Buffer.alloc(3 + channelCount + entries * bytesPerEntry);
  payload.writeUInt16BE(entries, 0);
  payload[2] = channelCount;
  bitDepths.forEach((value, index) => {
    payload[3 + index] = value;
  });
  return buildBox('pclr', payload);
};

/**
 * Builds a `cmap` component mapping box.
 *
 * @param entries - Component mapping entries.
 * @returns `cmap` box bytes.
 * @throws This function does not throw.
 */
const buildCmap = (
  entries: ReadonlyArray<{ cmp: number; mtyp: number; pcol: number }>,
): Buffer => {
  const payload = Buffer.alloc(entries.length * 4);
  entries.forEach((entry, index) => {
    const offset = index * 4;
    payload.writeUInt16BE(entry.cmp, offset);
    payload[offset + 2] = entry.mtyp;
    payload[offset + 3] = entry.pcol;
  });
  return buildBox('cmap', payload);
};

/**
 * Builds a synthetic JP2/JPX container for parser tests.
 *
 * @param options - Container header, colour, channel, and box framing options.
 * @returns Complete synthetic container bytes.
 * @throws This function does not throw.
 */
const buildSyntheticJp2 = (options: {
  brand?: string;
  width?: number;
  height?: number;
  numComponents?: number;
  bpcByte?: number;
  bpcc?: number[];
  colr?: Buffer[];
  cdef?: Buffer;
  pclr?: boolean | Buffer;
  cmap?: Buffer;
  xlboxFtyp?: boolean;
  eofJp2c?: boolean;
  omitIhdr?: boolean;
  omitJp2c?: boolean;
  jp2c?: Buffer;
} = {}): Uint8Array => {
  const ftypPayload = Buffer.alloc(8);
  ascii(options.brand ?? 'jp2 ').copy(ftypPayload, 0);
  ftypPayload.writeUInt32BE(0, 4);
  const ftyp = buildBox('ftyp', ftypPayload, { xlbox: options.xlboxFtyp === true });
  const numComponents = options.numComponents ?? 3;
  const inner: Buffer[] = [];
  if (options.omitIhdr !== true) {
    inner.push(buildIhdr({
      width: options.width ?? 64,
      height: options.height ?? 32,
      numComponents,
      bpcByte: options.bpcByte ?? 7,
    }));
  }
  if (options.bpcc !== undefined) inner.push(buildBox('bpcc', Buffer.from(options.bpcc)));
  for (const colr of options.colr ?? [buildColr({ meth: 1, enumCs: 16 })]) inner.push(colr);
  if (options.cdef !== undefined) inner.push(options.cdef);
  if (options.pclr === true) inner.push(buildPclr());
  else if (Buffer.isBuffer(options.pclr)) inner.push(options.pclr);
  if (options.cmap !== undefined) inner.push(options.cmap);
  const jp2h = buildBox('jp2h', Buffer.concat(inner));
  const defaultJp2c = buildBox(
    'jp2c',
    Buffer.from([0xff, 0x4f, 0xff, 0xd9]),
    { eof: options.eofJp2c === true },
  );
  const jp2c = options.jp2c ?? defaultJp2c;
  return Buffer.concat([
    Buffer.from([0, 0, 0, 12, 0x6a, 0x50, 0x20, 0x20, 0x0d, 0x0a, 0x87, 0x0a]),
    ftyp,
    jp2h,
    ...(options.omitJp2c === true ? [] : [jp2c]),
  ]);
};

describe('parseJpxStream — pure TS JP2/JPX box parser', () => {
  it('parses an enumerated sRGB JP2 (enumCs=16, 8-bit, 3 channels)', () => {
    const parsed = parseJpxStream(buildSyntheticJp2({ width: 120, height: 90 }));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.brand).toBe('jp2 ');
    expect(parsed.width).toBe(120);
    expect(parsed.height).toBe(90);
    expect(parsed.numComponents).toBe(3);
    expect(parsed.bitsPerComponent).toEqual([8, 8, 8]);
    expect(parsed.hasSignedComponent).toBe(false);
    expect(parsed.compressionType).toBe(7);
    expect(parsed.colorSpecs).toEqual([{ meth: 1, enumCs: 16, prec: 7, approx: 0 }]);
    expect(parsed.channelDefs).toEqual([]);
    expect(parsed.hasPalette).toBe(false);
  });

  it('extracts restricted ICC (meth=2) and full ICC (meth=3) profile bytes', () => {
    const restricted = new Uint8Array([1, 2, 3, 4, 5]);
    const full = new Uint8Array([9, 8, 7]);
    const parsed = parseJpxStream(buildSyntheticJp2({
      colr: [
        buildColr({ meth: 2, prec: 16, approx: 1, icc: restricted }),
        buildColr({ meth: 3, prec: 16, approx: 0, icc: full }),
      ],
    }));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.colorSpecs).toHaveLength(2);
    const first = parsed.colorSpecs[0];
    const second = parsed.colorSpecs[1];
    expect(first?.meth).toBe(2);
    expect(second?.meth).toBe(3);
    if (first !== undefined && 'iccProfile' in first && first.iccProfile instanceof Uint8Array) {
      expect([...first.iccProfile]).toEqual([...restricted]);
    }
    if (second !== undefined && 'iccProfile' in second && second.iccProfile instanceof Uint8Array) {
      expect([...second.iccProfile]).toEqual([...full]);
    }
  });

  it('parses bpcc variable bit depths (8/8/8/16) and signed component flags', () => {
    const parsed = parseJpxStream(buildSyntheticJp2({
      numComponents: 4,
      bpcByte: 0xff,
      bpcc: [7, 7, 7, 0x8f],
      colr: [buildColr({ meth: 1, enumCs: 12 })],
    }));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.numComponents).toBe(4);
    expect(parsed.bitsPerComponent).toEqual([8, 8, 8, 16]);
    expect(parsed.hasSignedComponent).toBe(true);
  });

  it('parses cdef opacity (type=1) and premultiplied opacity (type=2) channels', () => {
    const parsed = parseJpxStream(buildSyntheticJp2({
      numComponents: 5,
      cdef: buildCdef([
        { cn: 0, typ: 0, asoc: 1 },
        { cn: 1, typ: 0, asoc: 2 },
        { cn: 2, typ: 0, asoc: 3 },
        { cn: 3, typ: 2, asoc: 0 },
        { cn: 4, typ: 1, asoc: 0 },
      ]),
    }));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.channelDefs).toEqual([
      { channelIndex: 0, channelType: 0, association: 1 },
      { channelIndex: 1, channelType: 0, association: 2 },
      { channelIndex: 2, channelType: 0, association: 3 },
      { channelIndex: 3, channelType: 2, association: 0 },
      { channelIndex: 4, channelType: 1, association: 0 },
    ]);
    expect(parsed.hasPalette).toBe(false);
  });

  it('parses pclr (NE/NPC/bit depth descriptors) and cmap component mappings', () => {
    const parsed = parseJpxStream(buildSyntheticJp2({
      numComponents: 1,
      pclr: buildPclr({ entries: 16, channelCount: 3, bitDepths: [7, 7, 0x8f] }),
      cmap: buildCmap([
        { cmp: 0, mtyp: 1, pcol: 0 },
        { cmp: 0, mtyp: 1, pcol: 1 },
        { cmp: 0, mtyp: 1, pcol: 2 },
      ]),
    }));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.hasPalette).toBe(true);
    expect(parsed.paletteEntries).toBe(16);
    expect(parsed.paletteChannelCount).toBe(3);
    expect(parsed.paletteBitsPerChannel).toEqual([8, 8, 16]);
    expect(parsed.paletteHasSignedChannel).toBe(true);
    expect(parsed.componentMappings).toEqual([
      { componentIndex: 0, mappingType: 1, paletteColumn: 0 },
      { componentIndex: 0, mappingType: 1, paletteColumn: 1 },
      { componentIndex: 0, mappingType: 1, paletteColumn: 2 },
    ]);

    const pclrOnly = parseJpxStream(buildSyntheticJp2({
      numComponents: 1,
      pclr: buildPclr({ entries: 4, channelCount: 3, bitDepths: [7, 7, 7] }),
    }));
    expect(pclrOnly.ok).toBe(true);
    if (pclrOnly.ok) expect(pclrOnly.paletteChannelCount).toBe(3);
    const badCmap = parseJpxStream(buildSyntheticJp2({ cmap: buildBox('cmap', Buffer.from([0, 0, 1])) }));
    expect(badCmap.ok).toBe(false);
    if (!badCmap.ok) expect(badCmap.reason).toBe('Truncated or empty cmap box');
  });

  it('rejects truncated pclr palette LUT and duplicate pclr/jp2h boxes (EX-G04)', () => {
    const truncatedLut = parseJpxStream(buildSyntheticJp2({
      pclr: buildBox('pclr', Buffer.from([1, 0, 3, 7, 7, 7])),
    }));
    expect(truncatedLut.ok).toBe(false);
    if (!truncatedLut.ok) expect(truncatedLut.reason).toContain('Truncated pclr palette table');

    const signature = Buffer.from([0, 0, 0, 12, 0x6a, 0x50, 0x20, 0x20, 0x0d, 0x0a, 0x87, 0x0a]);
    const ftyp = buildBox('ftyp', Buffer.concat([Buffer.from('jp2 '), Buffer.alloc(4)]));
    const ihdr = buildIhdr({ width: 1, height: 1, numComponents: 1, bpcByte: 7 });
    const colr = buildColr({ meth: 1, enumCs: 16 });
    const duplicatePclr = parseJpxStream(Buffer.concat([
      signature,
      ftyp,
      buildBox('jp2h', Buffer.concat([ihdr, buildPclr({ entries: 1 }), buildPclr({ entries: 1 }), colr])),
    ]));
    expect(duplicatePclr.ok).toBe(false);
    if (!duplicatePclr.ok) expect(duplicatePclr.reason).toBe('Duplicate pclr box');

    const duplicateJp2h = parseJpxStream(Buffer.concat([
      signature,
      ftyp,
      buildBox('jp2h', Buffer.concat([ihdr, colr])),
      buildBox('jp2h', Buffer.concat([ihdr, colr])),
    ]));
    expect(duplicateJp2h.ok).toBe(false);
    if (!duplicateJp2h.ok) expect(duplicateJp2h.reason).toBe('Duplicate jp2h box');
  });

  it('rejects cdef channelIndex out of range and duplicate ihdr/bpcc/ftyp boxes', () => {
    const outOfRange = parseJpxStream(buildSyntheticJp2({
      numComponents: 4,
      cdef: buildCdef([{ cn: 4, typ: 1, asoc: 0 }]),
    }));
    expect(outOfRange.ok).toBe(false);
    if (!outOfRange.ok) expect(outOfRange.reason).toContain('cdef channelIndex 4 out of range');

    const signature = Buffer.from([0, 0, 0, 12, 0x6a, 0x50, 0x20, 0x20, 0x0d, 0x0a, 0x87, 0x0a]);
    const ftyp = buildBox('ftyp', Buffer.concat([Buffer.from('jp2 '), Buffer.alloc(4)]));
    const ihdr = buildIhdr({ width: 1, height: 1, numComponents: 3, bpcByte: 7 });
    const colr = buildColr({ meth: 1, enumCs: 16 });
    const dupFtyp = parseJpxStream(Buffer.concat([signature, ftyp, ftyp, buildBox('jp2h', Buffer.concat([ihdr, colr]))]));
    expect(dupFtyp.ok).toBe(false);
    if (!dupFtyp.ok) expect(dupFtyp.reason).toContain('Duplicate ftyp');
    const dupIhdr = parseJpxStream(Buffer.concat([signature, ftyp, buildBox('jp2h', Buffer.concat([ihdr, ihdr, colr]))]));
    expect(dupIhdr.ok).toBe(false);
    if (!dupIhdr.ok) expect(dupIhdr.reason).toContain('Duplicate ihdr');
    const dupBpcc = parseJpxStream(Buffer.concat([
      signature,
      ftyp,
      buildBox('jp2h', Buffer.concat([ihdr, buildBox('bpcc', Buffer.alloc(3)), buildBox('bpcc', Buffer.alloc(3)), colr])),
    ]));
    expect(dupBpcc.ok).toBe(false);
    if (!dupBpcc.ok) expect(dupBpcc.reason).toContain('Duplicate bpcc');
  });

  it('rejects malformed cmap boxes and keeps direct cmap channel count consistent (EX-G05)', () => {
    const emptyCmap = parseJpxStream(buildSyntheticJp2({ cmap: buildBox('cmap', Buffer.alloc(0)) }));
    expect(emptyCmap.ok).toBe(false);
    if (!emptyCmap.ok) expect(emptyCmap.reason).toBe('Truncated or empty cmap box');

    const signature = Buffer.from([0, 0, 0, 12, 0x6a, 0x50, 0x20, 0x20, 0x0d, 0x0a, 0x87, 0x0a]);
    const ftyp = buildBox('ftyp', Buffer.concat([Buffer.from('jp2 '), Buffer.alloc(4)]));
    const ihdr = buildIhdr({ width: 1, height: 1, numComponents: 1, bpcByte: 7 });
    const colr = buildColr({ meth: 1, enumCs: 16 });
    const palette = buildPclr({ entries: 1, channelCount: 1, bitDepths: [7] });
    const cmap = buildCmap([{ cmp: 0, mtyp: 1, pcol: 0 }]);
    const duplicateCmap = parseJpxStream(Buffer.concat([
      signature,
      ftyp,
      buildBox('jp2h', Buffer.concat([ihdr, colr, palette, cmap, cmap])),
    ]));
    expect(duplicateCmap.ok).toBe(false);
    if (!duplicateCmap.ok) expect(duplicateCmap.reason).toBe('Duplicate cmap box');

    const cmpOutOfRange = parseJpxStream(buildSyntheticJp2({
      numComponents: 1,
      cmap: buildCmap([{ cmp: 1, mtyp: 0, pcol: 0 }]),
    }));
    expect(cmpOutOfRange.ok).toBe(false);
    if (!cmpOutOfRange.ok) expect(cmpOutOfRange.reason).toContain('cmap componentIndex 1 out of range');

    const invalidMtyp = parseJpxStream(buildSyntheticJp2({
      cmap: buildCmap([{ cmp: 0, mtyp: 2, pcol: 0 }]),
    }));
    expect(invalidMtyp.ok).toBe(false);
    if (!invalidMtyp.ok) expect(invalidMtyp.reason).toBe('Invalid cmap mappingType 2');

    const paletteMappingWithoutPclr = parseJpxStream(buildSyntheticJp2({
      numComponents: 1,
      cmap: buildCmap([{ cmp: 0, mtyp: 1, pcol: 0 }]),
    }));
    expect(paletteMappingWithoutPclr.ok).toBe(false);
    if (!paletteMappingWithoutPclr.ok) {
      expect(paletteMappingWithoutPclr.reason).toBe('cmap palette mapping (MTYP=1) requires a pclr box');
    }

    const pcolOutOfRange = parseJpxStream(buildSyntheticJp2({
      numComponents: 1,
      pclr: buildPclr({ entries: 1, channelCount: 1, bitDepths: [7] }),
      cmap: buildCmap([{ cmp: 0, mtyp: 1, pcol: 1 }]),
    }));
    expect(pcolOutOfRange.ok).toBe(false);
    if (!pcolOutOfRange.ok) expect(pcolOutOfRange.reason).toContain('cmap paletteColumn 1 out of range');

    const directCmapNoPclr = parseJpxStream(buildSyntheticJp2({
      numComponents: 1,
      cmap: buildCmap([
        { cmp: 0, mtyp: 0, pcol: 0 },
        { cmp: 0, mtyp: 0, pcol: 0 },
        { cmp: 0, mtyp: 0, pcol: 0 },
      ]),
      cdef: buildCdef([{ cn: 2, typ: 0, asoc: 1 }]),
    }));
    expect(directCmapNoPclr.ok).toBe(true);
    if (directCmapNoPclr.ok) {
      expect(directCmapNoPclr.paletteChannelCount).toBe(3);
      expect(directCmapNoPclr.channelDefs).toEqual([{ channelIndex: 2, channelType: 0, association: 1 }]);
    }

    const cmapBeforePclr = parseJpxStream(Buffer.concat([
      signature,
      ftyp,
      buildBox('jp2h', Buffer.concat([
        buildIhdr({ width: 1, height: 1, numComponents: 1, bpcByte: 7 }),
        colr,
        buildBox('cmap', Buffer.from([0, 0, 1, 0])),
        buildPclr({ entries: 1, channelCount: 1, bitDepths: [7] }),
      ])),
      buildBox('jp2c', Buffer.from([0xff, 0x4f, 0xff, 0xd9])),
    ]));
    expect(cmapBeforePclr.ok).toBe(true);
    if (cmapBeforePclr.ok) expect(cmapBeforePclr.paletteChannelCount).toBe(1);
  });

  it('handles 64-bit XLBox ftyp and EOF-terminated lbox=0 jp2c', () => {
    const parsed = parseJpxStream(buildSyntheticJp2({
      brand: 'jpx ',
      xlboxFtyp: true,
      eofJp2c: true,
    }));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.brand).toBe('jpx ');
    expect(parsed.width).toBe(64);
  });

  it('rejects duplicate/invalid cdef, nested lbox=0, and unsupported ftyp brands (EX-H03)', () => {
    const signature = Buffer.from([0, 0, 0, 12, 0x6a, 0x50, 0x20, 0x20, 0x0d, 0x0a, 0x87, 0x0a]);
    const ftyp = buildBox('ftyp', Buffer.concat([Buffer.from('jp2 '), Buffer.alloc(4)]));
    const jp2c = buildBox('jp2c', Buffer.from([0xff, 0x4f, 0xff, 0xd9]));
    const ihdr = buildIhdr({ width: 1, height: 1, numComponents: 3, bpcByte: 7 });
    const colr = buildColr({ meth: 1, enumCs: 16 });

    const duplicateCdef = parseJpxStream(Buffer.concat([
      signature,
      ftyp,
      buildBox('jp2h', Buffer.concat([
        ihdr,
        colr,
        buildCdef([{ cn: 0, typ: 0, asoc: 0 }]),
        buildCdef([{ cn: 1, typ: 0, asoc: 0 }]),
      ])),
      jp2c,
    ]));
    expect(duplicateCdef.ok).toBe(false);
    if (!duplicateCdef.ok) expect(duplicateCdef.reason).toBe('Duplicate cdef box');

    const invalidType = parseJpxStream(buildSyntheticJp2({
      cdef: buildCdef([{ cn: 0, typ: 3, asoc: 0 }]),
    }));
    expect(invalidType.ok).toBe(false);
    if (!invalidType.ok) expect(invalidType.reason).toBe('Invalid cdef channelType 3');

    const duplicateChannel = parseJpxStream(buildSyntheticJp2({
      cdef: buildCdef([{ cn: 1, typ: 0, asoc: 1 }, { cn: 1, typ: 0, asoc: 2 }]),
    }));
    expect(duplicateChannel.ok).toBe(false);
    if (!duplicateChannel.ok) expect(duplicateChannel.reason).toBe('Duplicate cdef channelIndex 1');

    const nestedZeroLength = parseJpxStream(Buffer.concat([
      signature,
      ftyp,
      buildBox('jp2h', Buffer.concat([
        ihdr,
        buildBox('colr', Buffer.from([1, 7, 0, 0, 0, 0, 16]), { eof: true }),
      ])),
      jp2c,
    ]));
    expect(nestedZeroLength.ok).toBe(false);
    if (!nestedZeroLength.ok) expect(nestedZeroLength.reason).toContain('cannot use lbox=0');

    const unsupportedBrand = parseJpxStream(buildSyntheticJp2({ brand: 'jpm ' }));
    expect(unsupportedBrand.ok).toBe(false);
    if (!unsupportedBrand.ok) expect(unsupportedBrand.reason).toContain('Unsupported JP2/JPX ftyp brand');
  });

  it('requires a non-empty jp2c codestream box (EX-H02)', () => {
    const missingJp2c = parseJpxStream(buildSyntheticJp2({ omitJp2c: true }));
    expect(missingJp2c).toEqual({ ok: false, reason: 'Missing jp2c codestream box' });
    const emptyJp2c = parseJpxStream(buildSyntheticJp2({
      jp2c: buildBox('jp2c', Buffer.alloc(0)),
    }));
    expect(emptyJp2c).toEqual({ ok: false, reason: 'Empty jp2c codestream box' });
  });

  it('rejects raw J2K codestreams (0xFF 0x4F)', () => {
    const parsed = parseJpxStream(Uint8Array.from([0xff, 0x4f, 0x00, 0x10, 0, 0, 0, 0, 0, 0, 0, 0]));
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.reason).toContain('raw J2K codestream');
  });

  it('rejects lbox=4 and out-of-bounds/truncated boxes', () => {
    const valid = buildSyntheticJp2();
    const invalidSmall = Buffer.from(valid);
    invalidSmall.writeUInt32BE(4, 12 + 8 + 8 + 8);
    const smallResult = parseJpxStream(invalidSmall);
    expect(smallResult.ok).toBe(false);

    const truncated = valid.subarray(0, valid.byteLength - 4);
    const truncatedResult = parseJpxStream(truncated);
    expect(truncatedResult.ok).toBe(false);

    const overrun = Buffer.from(valid);
    overrun.writeUInt32BE(0xffffffff, 12 + 8 + 8 + 8);
    const overrunResult = parseJpxStream(overrun);
    expect(overrunResult.ok).toBe(false);

    expect(parseJpxStream(Uint8Array.from([0, 0, 0, 12])).ok).toBe(false);
  });

  it('tolerates trailing PDF whitespace padding of any length from encoder streams', () => {
    const base = buildSyntheticJp2();
    const parsed = parseJpxStream(Buffer.concat([Buffer.from(base), Buffer.from('\n', 'latin1')]));
    expect(parsed.ok).toBe(true);
    const longPad = parseJpxStream(Buffer.concat([Buffer.from(base), Buffer.from(' \t\r\n \t\r\n \t\r\n', 'latin1')]));
    expect(longPad.ok).toBe(true);
  });

  it('rejects a jp2h superbox without ihdr and a container without ftyp', () => {
    const noIhdr = parseJpxStream(buildSyntheticJp2({ omitIhdr: true }));
    expect(noIhdr.ok).toBe(false);
    if (!noIhdr.ok) expect(noIhdr.reason).toContain('Missing ihdr');

    const signatureOnly = Buffer.from([0, 0, 0, 12, 0x6a, 0x50, 0x20, 0x20, 0x0d, 0x0a, 0x87, 0x0a]);
    const noFtyp = parseJpxStream(Buffer.concat([
      signatureOnly,
      buildBox('jp2h', buildIhdr({ width: 1, height: 1, numComponents: 3, bpcByte: 7 })),
    ]));
    expect(noFtyp.ok).toBe(false);
    if (!noFtyp.ok) expect(noFtyp.reason).toContain('Missing ftyp');
  });
});
