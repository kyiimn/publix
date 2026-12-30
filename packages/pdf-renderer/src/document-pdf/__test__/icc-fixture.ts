/**
 * Shared minimal ICC profile fixture for PDF/X-4 unit tests.
 *
 * @module document-pdf/__test__/icc-fixture
 */

import { getIccColorSpaceChannelCount } from '@publix/imaging';

/**
 * Builds a minimal valid class-matched ICC profile buffer for unit tests.
 *
 * @param deviceClass - Four-character ICC device class signature (e.g. `'prtr'`, `'mntr'`, `'spac'`).
 * @param colorSpace - Four-character ICC data colour-space signature (e.g. `'CMYK'`, `'RGB '`, `'Lab '`).
 * @returns Minimal ICC profile bytes accepted by `inspectIccProfile`.
 * @throws This function does not throw.
 */
export const makeMinimalIcc = (deviceClass: string, colorSpace: string): Buffer => {
  const isRgbMatrix = deviceClass === 'mntr' && colorSpace === 'RGB ';
  const dataCh = getIccColorSpaceChannelCount(colorSpace) ?? 0;
  const pcsCh = 3; // XYZ
  const align4 = (n: number): number => (n + 3) & ~3;
  const mft1Len = (inCh: number, outCh: number): number =>
    align4(48 + 256 * inCh + Math.pow(2, inCh) * outCh + 256 * outCh);
  const tags: Array<{ sig: string; typeSig: string; length: number }> = [
    { sig: 'desc', typeSig: 'desc', length: 16 },
    { sig: 'cprt', typeSig: 'text', length: 16 },
    { sig: 'wtpt', typeSig: 'XYZ ', length: 20 },
    ...(isRgbMatrix
      ? [
          { sig: 'rXYZ', typeSig: 'XYZ ', length: 20 },
          { sig: 'gXYZ', typeSig: 'XYZ ', length: 20 },
          { sig: 'bXYZ', typeSig: 'XYZ ', length: 20 },
          { sig: 'rTRC', typeSig: 'curv', length: 16 },
          { sig: 'gTRC', typeSig: 'curv', length: 16 },
          { sig: 'bTRC', typeSig: 'curv', length: 16 },
        ]
      : [
          { sig: 'A2B0', typeSig: 'mft1', length: mft1Len(dataCh, pcsCh) },
          { sig: 'B2A0', typeSig: 'mft1', length: mft1Len(pcsCh, dataCh) },
        ]),
  ];
  const headerAndTable = 128 + 4 + tags.length * 12;
  const total = headerAndTable + tags.reduce((sum, t) => sum + t.length, 0);
  const bytes = Buffer.alloc(total);
  bytes.writeUInt32BE(total, 0);
  bytes[8] = 2;
  bytes[9] = 0x40;
  bytes.write(`${deviceClass}${colorSpace}XYZ `, 12, 'latin1');
  bytes.write('acsp', 36, 'latin1');
  bytes.writeInt32BE(0x0000f6d6, 68);
  bytes.writeInt32BE(0x00010000, 72);
  bytes.writeInt32BE(0x0000d32d, 76);
  bytes.writeUInt32BE(tags.length, 128);
  let cursor = headerAndTable;
  tags.forEach((tag, index) => {
    const rec = 132 + index * 12;
    bytes.write(tag.sig, rec, 'latin1');
    bytes.writeUInt32BE(cursor, rec + 4);
    bytes.writeUInt32BE(tag.length, rec + 8);
    bytes.write(tag.typeSig, cursor, 'latin1');
    if (tag.typeSig === 'desc') {
      bytes.writeUInt32BE(1, cursor + 8);
    }
    if (tag.typeSig === 'mft1' && (tag.sig === 'A2B0' || tag.sig === 'B2A0')) {
      const dataCh = getIccColorSpaceChannelCount(colorSpace) ?? 0;
      const pcsCh = 3; // XYZ
      bytes[cursor + 8] = tag.sig === 'A2B0' ? dataCh : pcsCh;
      bytes[cursor + 9] = tag.sig === 'A2B0' ? pcsCh : dataCh;
      bytes[cursor + 10] = 2;
    }
    cursor += tag.length;
  });
  return bytes;
};
