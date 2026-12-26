/**
 * Shared minimal TrueType SFNT fixture builders for PDF/X-4 unit tests.
 *
 * @module document-pdf/__test__/ttf-fixture
 */

/** Record describing a `cmap` encoding subtable for {@link buildMinimalTtf}. */
export type TtfCmapRecordFixture = {
  platformId: number;
  encodingId: number;
  subtableOffset?: number;
  declaredLength?: number;
};

/** Options for {@link buildMinimalTtf}. */
export type MinimalTtfOptions = {
  sfntVersion?: number;
  cmapVersion?: number;
  cmapRecords?: TtfCmapRecordFixture[];
  numGlyphs?: number;
  maxpVersion?: number;
  tableLengthOverflow?: boolean;
};

const SFNT_VERSION_TRUETYPE = 0x00010000;
const MAXP_VERSION_05 = 0x00005000;
const SFNT_HEADER_SIZE = 12;
const SFNT_TABLE_RECORD_SIZE = 16;
const CMAP_HEADER_SIZE = 4;
const CMAP_RECORD_SIZE = 8;
const CMAP_FORMAT0_MIN_LENGTH = 262;

/**
 * Builds a minimal valid SFNT TrueType buffer with optional `cmap` and `maxp` tables.
 *
 * @param options - SFNT, `cmap`, and `maxp` table configuration.
 * @returns Minimal TrueType font bytes suitable for unit tests.
 * @throws This function does not throw.
 */
export const buildMinimalTtf = (options: MinimalTtfOptions): Uint8Array => {
  const tables: Array<{ tag: string; data: Uint8Array }> = [];
  if (options.cmapRecords !== undefined) {
    const records = options.cmapRecords;
    const subtablesSize = records.length * CMAP_FORMAT0_MIN_LENGTH;
    const cmap = new Uint8Array(CMAP_HEADER_SIZE + records.length * CMAP_RECORD_SIZE + subtablesSize);
    const cv = new DataView(cmap.buffer);
    cv.setUint16(0, options.cmapVersion ?? 0, false);
    cv.setUint16(2, records.length, false);
    records.forEach((rec, i) => {
      const base = CMAP_HEADER_SIZE + i * CMAP_RECORD_SIZE;
      const subOffset = rec.subtableOffset ?? (CMAP_HEADER_SIZE + records.length * CMAP_RECORD_SIZE + i * CMAP_FORMAT0_MIN_LENGTH);
      cv.setUint16(base, rec.platformId, false);
      cv.setUint16(base + 2, rec.encodingId, false);
      cv.setUint32(base + 4, subOffset, false);
      if (subOffset + CMAP_FORMAT0_MIN_LENGTH <= cmap.byteLength) {
        cv.setUint16(subOffset, 0, false); // format 0
        cv.setUint16(subOffset + 2, rec.declaredLength ?? CMAP_FORMAT0_MIN_LENGTH, false);
      }
    });
    tables.push({ tag: 'cmap', data: cmap });
  }
  if (options.numGlyphs !== undefined) {
    const maxp = new Uint8Array(6);
    const mv = new DataView(maxp.buffer);
    mv.setUint32(0, options.maxpVersion ?? MAXP_VERSION_05, false);
    mv.setUint16(4, options.numGlyphs, false);
    tables.push({ tag: 'maxp', data: maxp });
  }
  const headerSize = SFNT_HEADER_SIZE + tables.length * SFNT_TABLE_RECORD_SIZE;
  const totalSize = headerSize + tables.reduce((sum, t) => sum + t.data.byteLength, 0);
  const buf = new Uint8Array(totalSize);
  const view = new DataView(buf.buffer);
  view.setUint32(0, options.sfntVersion ?? SFNT_VERSION_TRUETYPE, false);
  view.setUint16(4, tables.length, false);
  let dataOffset = headerSize;
  tables.forEach((table, i) => {
    const recOffset = SFNT_HEADER_SIZE + i * SFNT_TABLE_RECORD_SIZE;
    for (let c = 0; c < 4; c++) buf[recOffset + c] = table.tag.charCodeAt(c);
    view.setUint32(recOffset + 8, dataOffset, false);
    view.setUint32(recOffset + 12, options.tableLengthOverflow ? table.data.byteLength + 100 : table.data.byteLength, false);
    buf.set(table.data, dataOffset);
    dataOffset += table.data.byteLength;
  });
  return buf;
};

/**
 * Builds a minimal structurally valid Type 1 PFB (Printer Font Binary) stream
 * with an ASCII header segment and EOF marker (`0x80 0x03`).
 *
 * @returns Minimal valid PFB byte buffer.
 * @throws This function does not throw.
 */
export const buildMinimalPfb = (): Buffer => {
  const payload = Buffer.from('%!PS-AdobeFont-1.0: Test 001.000\ncleartomark\n', 'latin1');
  const header = Buffer.alloc(6);
  header[0] = 0x80;
  header[1] = 0x01;
  header.writeUInt32LE(payload.byteLength, 2);
  const eof = Buffer.from([0x80, 0x03]);
  return Buffer.concat([header, payload, eof]);
};

/**
 * Builds a minimal structurally valid Type 1 PFA (Printer Font ASCII) font stream.
 *
 * @returns Minimal PFA byte buffer starting with `%!PS-AdobeFont-1.0` and ending with `cleartomark`.
 * @throws This function does not throw.
 */
export const buildMinimalPfa = (): Buffer =>
  Buffer.from('%!PS-AdobeFont-1.0: Test 001.000\ncurrentfile eexec\ncleartomark\n', 'latin1');

/**
 * Builds a minimal structurally valid CFF 1.0 font program with:
 * - 1-entry Name INDEX (`"T"`)
 * - 1-entry Top DICT INDEX (1 byte)
 * - empty String INDEX
 * - empty Global Subr INDEX
 *
 * @returns Structurally valid CFF 1.0 buffer.
 * @throws This function does not throw.
 */
export const buildMinimalCff = (): Buffer =>
  Buffer.from([
    // Header: major=1, minor=0, hdrSize=4, offSize=1
    1, 0, 4, 1,
    // Name INDEX: count=1, offSize=1, offsets=[1,2], data='T'
    0, 1, 1, 1, 2, 0x54,
    // Top DICT INDEX: count=1, offSize=1, offsets=[1,2], data=0x00
    0, 1, 1, 1, 2, 0x00,
    // String INDEX: count=0
    0, 0,
    // Global Subr INDEX: count=0
    0, 0,
  ]);

